import { createModelRequestRetry, isModelRefusal } from './runtime/model-retry.js';
import { ACTIVITY_COPY } from './ui/activity-copy.js';
import { createEncodedCopyCache, createImageMeasurements, createRequestImageProjection, encodeModelImage, hasImageParts, hasImageToolMessages, needsImageReplay } from './runtime/request-images.js';
import { PAGE_VIEW_COPY } from '../../live-page-inspection/page-view-copy.js';
import { readWorkspaceImageById } from '../shared/workspace-images.js';
import { createDelegateDrawingResults } from '../../draw/assistant/delegate-results.js';
import { currentCheckpoint, currentHistorySummary, compactionPosition } from './state/compaction-history.js';
import { taskPlanCheckpointText } from './state/task-plan.js';
import { PLAN_WRITE, handedBack } from '../shared/plan-contract.js';
import { createGoalReview } from './runtime/goal-review.js';
import { pluginAsset } from '../../../core/build-assets.js';
import { analyzeJavaScriptApiRequest } from '../runtime-src/jsapi-runtime.js';
import { withAssistantJsApiManifest } from '../shared/extension-jsapi-manifest.ts';
import { createDelegateRunner } from '../../agent-core/runtime/delegate-runner.js';
import { parseToolCallArguments } from '../../agent-core/runtime/tool-arguments.js';
import { continuationPrompt, createSuccessReminder, createToolBatchFeedback } from './runtime/tool-batch-feedback.js';
import { agentErrorGuidance } from '../../agent-core/runtime/error-guidance.js';
import { chatWithUsage } from '../../agent-core/runtime/prompt-cache-usage.js';
import { assistantWebParameters, runAssistantWebTool } from '../web/tools.js';
import { isWebTool } from './tooling.js';
import { createWebResults } from '../../agent-core/runtime/web-results.js';
import {
    buildProviderMessagesFromHistory,
    filterThoughtsForTurn,
    hasVisibleText,
} from '../../agent-core/runtime/protocol.js';
import { createApprovalController } from './runtime/approvals.js';
import { createContextStatsController, measureContextInput, recordMainUsage } from './runtime/context-stats.js';
import { createHostToolRequestController } from './runtime/host-tool-requests.js';
import { assistantToolInputFailure } from './runtime/tool-input.js';
import { projectDelegateHandoff, projectToolFailure } from './runtime/tool-failure.js';
import { createHistoryCompactionController, splitMessagesIntoTurns } from './runtime/history-compaction.js';
import { projectModelHistory } from './state/message-history.js';
import { createStreamingMessageController } from './runtime/streaming-messages.js';
import { settleAssistantRunFailure } from './runtime/run-failure.js';
import { describeModelRequestFailure, streamInterruption } from './runtime/model-request-error.js';
import { callReadableWorkspaceTool } from '../shared/workspace-tool-paths.js';
import { filterSkillTools, isSkillTool, loadedSkillIds } from '../shared/skill-tools.js';
import { createResponseDelivery, DELIVERY_FINAL_STEP, isDeliveryTool, TOOL_DELIVER } from '../plugins/delivery/protocol.js';
import { DELIVERY_PRELUDE_ID_PREFIX } from '../plugins/delivery/history.js';
import { loadCardIntoConversation } from './runtime/card-load.js';
import { COMPOSER_COPY } from './ui/composer-copy.js';

const JSAPI_MANIFEST_URL = pluginAsset('modules/assistant/st-jsapi-manifest.json');
let jsApiManifestPromise = null;

function normalizeJsApiRequestKind(value) {
    return ['inspect', 'read', 'effect', 'unknown'].includes(value) ? value : 'unknown';
}

function shouldRequireJsApiApproval(requestKind = 'unknown', permissionMode = 'default') {
    return permissionMode !== 'full' && ['effect', 'unknown'].includes(normalizeJsApiRequestKind(requestKind));
}

function buildJsApiAnalysisFallback(error) {
    const message = error instanceof Error ? error.message : String(error || 'jsapi_analysis_failed');
    return {
        requestKind: 'unknown',
        usedApis: [],
        calledApis: [],
        validationErrors: [`jsapi_analysis_failed:${message}`],
        analysisError: message,
    };
}

async function loadJsApiManifest() {
    if (!jsApiManifestPromise) {
        jsApiManifestPromise = fetch(JSAPI_MANIFEST_URL, {
            cache: 'no-cache',
        }).then(async (response) => {
            if (!response.ok) {
                throw new Error(`jsapi_manifest_load_failed:${response.status}`);
            }
            return withAssistantJsApiManifest(await response.json());
        }).catch((error) => {
            jsApiManifestPromise = null;
            throw error;
        });
    }
    return await jsApiManifestPromise;
}

export function createAssistantRuntime(deps) {
    const {
        state,
        pendingToolCalls,
        pendingApprovals,
        persistSession,
        render,
        showToast,
        post,
        createRequestId,
        describeError,
        formatToolResultDisplay,
        buildTextWithAttachmentSummary,
        buildUserContentParts,
        normalizeAttachments,
        normalizeThoughtBlocks,
        normalizeSlashCommand,
        normalizeSlashSkillTrigger,
        shouldRequireSlashCommandApproval,
        buildSlashApprovalResult,
        buildJsApiApprovalResult,
        isAbortError,
        createAdapter,
        getToolDefinitions,
        getActiveProviderConfig,
        getDelegateProviderConfig,
        getCompactionProviderConfig,
        getSystemPrompt,
        isImageInputEnabled,
        SYSTEM_PROMPT,
        HISTORY_SUMMARY_PREFIX,
        MAX_CONTEXT_TOKENS,
        SUMMARY_TRIGGER_TOKENS,
        REQUEST_TIMEOUT_MS,
        TOOL_DEFINITIONS,
        TOOL_NAMES,
    } = deps;

    function createRequestRetry(run = state.activeRun) {
        let current, previous;
        return createModelRequestRetry({
            wait: deps.waitForModelRetry,
            onRetry: progress => {
                if (!run) return;
                // Compaction can have its own retry while preparing a retried main request.
                if (!current) previous = run.modelRetry;
                current = run.modelRetry = progress;
                render();
            },
            onReset: () => {
                if (current && run.modelRetry === current) {
                    if (previous) run.modelRetry = previous;
                    else delete run.modelRetry;
                    render();
                }
                current = previous = undefined;
            },
        });
    }

    const toolActivity = new WeakMap();
    function setToolActivity(call, run, phase) {
        toolActivity.set(call, { run, phase });
    }
    function getToolActivity(call) {
        const activity = toolActivity.get(call);
        if (!activity) return null;
        if (state.activeRun === activity.run && !activity.run.controller.signal.aborted) return activity.phase;
        if (activity.phase !== 'running') return 'not-executed';
        return call.name === TOOL_NAMES.GREP || isWebTool(call.name) || call.name === TOOL_NAMES.TOOL_RESULT_READ ? 'stopped' : 'unconfirmed';
    }
    function advanceToolActivity(call, run, phase) {
        if (toolActivity.has(call)) {
            setToolActivity(call, run, phase);
            render();
        }
    }

    function resolveToolDefinitions(options = {}) {
        const role = options.role === 'delegate' ? 'delegate' : 'main';
        const skillIds = loadedSkillIds(options.messages || (role === 'main' ? state.messages : []), role === 'main' ? state.archivedSkillIds : []);
        const definitions = typeof getToolDefinitions === 'function'
            ? getToolDefinitions({ ...options, role, skillIds })
            : TOOL_DEFINITIONS;
        return filterSkillTools(definitions, skillIds, { role });
    }

    function resolveSystemPrompt(options = {}) {
        const prompt = typeof getSystemPrompt === 'function' ? getSystemPrompt(options) : SYSTEM_PROMPT;
        return String(prompt || SYSTEM_PROMPT).trim() || SYSTEM_PROMPT;
    }

    function imageInputEnabled(role = 'main') {
        return typeof isImageInputEnabled === 'function' ? isImageInputEnabled({ role }) !== false : true;
    }
    const bindImages = role => deps.bindImageInput?.({ role }) ?? { enabled: () => imageInputEnabled(role) };
    const imageMeasurements = createImageMeasurements();
    const encodedImageCopies = createEncodedCopyCache();
    const meterImages = createRequestImageProjection({ measurements: imageMeasurements, readScreenshot: id => state.activeRun?.screenshots?.get(id) });
    const mainProvider = () => state.activeRun?.providerConfig ?? getActiveProviderConfig();

    // One run-level cache serves both roles; each role projects only when its own preset accepts images.
    function runImageProjection(run) {
        return run.imageProjection ??= createRequestImageProjection({ readBlob: readWorkspaceImageById, measurements: imageMeasurements,
            copies: encodedImageCopies, readScreenshot: id => run.screenshots?.get(id) });
    }

    // One in-memory Anthropic breakpoint for the main conversation, shared across runs.
    let anthropicPromptCache = {};

    function resetCompactionState() {
        anthropicPromptCache = {};
        state.compactions = [];
        state.compactionPending = false;
        state.archivedSkillIds = [];
        state.contextStats = {
            usedTokens: 0,
            budgetTokens: MAX_CONTEXT_TOKENS,
            summaryActive: false,
        };
    }

    function dropStreamingAssistantMessage(message) {
        if (!message) return;
        const index = state.messages.indexOf(message);
        if (index === -1) return;
        state.messages.splice(index, 1);
        persistSession();
        render();
    }

    function buildToolResultMessage({ toolCallId, toolName, toolResult }) {
        return {
            role: 'tool',
            toolCallId,
            toolName,
            content: JSON.stringify(toolResult, null, toolResult?.ok === false ? undefined : 2),
        };
    }

    function getCurrentTurnMessages() {
        const turns = splitMessagesIntoTurns();
        return turns.length ? turns[turns.length - 1] : [];
    }

    function filterThoughtsForCurrentTurn(thoughts = [], currentMessage = null) {
        return filterThoughtsForTurn(thoughts, getCurrentTurnMessages(), {
            currentMessage,
        });
    }
    const {
        compactionThreshold,
        requestInputLimit,
        updateContextStats,
    } = createContextStatsController({
        state,
        getActiveProviderConfig: mainProvider,
        getToolDefinitions: resolveToolDefinitions,
        TOOL_DEFINITIONS,
        MAX_CONTEXT_TOKENS,
        SUMMARY_TRIGGER_TOKENS,
    });

    function prepareMessage(message) {
        return {
            ...compactionPosition(state),
            ...message,
            attachments: normalizeAttachments(message.attachments),
            thoughts: message?.role === 'assistant'
                ? filterThoughtsForCurrentTurn(message.thoughts)
                : normalizeThoughtBlocks(message.thoughts),
        };
    }

    function appendMessage(message) {
        state.messages.push(prepareMessage(message));
    }

    function pushMessage(message, files) {
        appendMessage(message);
        return persistSession(undefined, files);
    }

    const {
        createStreamingAssistantMessage,
        finalizeStreamingAssistantMessage,
        scheduleStreamRender,
        updateStreamingAssistantMessage,
    } = createStreamingMessageController({
        state,
        render,
        persistSession,
        createRequestId,
        filterThoughtsForCurrentTurn,
        minRenderIntervalMs: 100,
    });

    const {
        clearPendingApprovals,
        requestJsApiApproval,
        requestSkillGenerationApproval,
        requestSlashCommandApproval,
    } = createApprovalController({
        state,
        render,
        pendingApprovals,
        createRequestId,
        normalizeJsApiRequestKind,
    });

    const {
        buildToolFailureResult,
        callHostTool,
        clearPendingToolCalls,
        recordToolErrorForLightBrake,
        resetToolErrorLightBrake,
    } = createHostToolRequestController({
        state,
        post,
        pendingToolCalls,
        createRequestId,
        REQUEST_TIMEOUT_MS,
        describeError,
        flushBeforeToolCall: deps.flushPendingWorkspaceChanges,
    });

    // A user stop is not a failure: it leaves no notice, so the turn stays rerollable.
    function cancelActiveRun() {
        const run = state.activeRun;
        if (!run) return;
        state.progressLabel = '终止中';
        run.controller.abort();
        clearPendingToolCalls(run.id, new Error('tool_aborted'));
        clearPendingApprovals(run.id, new Error('tool_aborted'));
        render();
    }

    // Request layout and its cache rules: ARCHITECTURE.md, "请求前缀与缓存".
    function toProviderMessages(baseMessages = state.messages, options = {}) {
        const imageInput = options.imageInput ?? imageInputEnabled('main');
        const systemPrompt = [options.delivery?.systemPrefix, resolveSystemPrompt({ imageInput })].filter(Boolean).join('\n\n');
        const messages = [{ role: 'system', content: systemPrompt }];
        if (options.delivery) messages.push({ role: 'system', content: options.delivery.instructions });
        const summary = options.historySummary ?? currentHistorySummary(state);
        const checkpoint = options.historyCheckpoint ?? (options.historySummary === '' ? null : currentCheckpoint(state));
        const memory = [summary, taskPlanCheckpointText(checkpoint?.plan)].filter(Boolean).join('\n\n');
        const summaryText = memory ? `${HISTORY_SUMMARY_PREFIX}\n${memory}` : '';
        const history = projectModelHistory(baseMessages);
        // The summary opens the conversation: inside its first user message, or alone when history starts elsewhere.
        const summaryCarrier = summaryText && history[0]?.role === 'user' ? history[0] : null;
        if (summaryText && !summaryCarrier) messages.push({ role: 'user', content: summaryText });
        messages.push(...buildProviderMessagesFromHistory(history, {
            buildUserContent: (message) => buildUserContentParts({
                ...message,
                content: [message === summaryCarrier ? summaryText : '', message.handoff, message.content].filter(Boolean).join('\n\n'),
            }, { imageInput }),
        }));
        const finalAnswerReminder = String(options.finalAnswerReminderText || '').trim();
        if (finalAnswerReminder) messages.push({ role: 'user', content: finalAnswerReminder });
        if (imageInput && options.estimateImages) {
            const available = new Set((state.localSources ?? []).flatMap(source => source.files?.filter(file => file.kind === 'image').map(file => file.blobId) ?? []));
            return meterImages.project(messages, { estimate: true, available });
        }
        const projection = imageInput && options.projectImages !== false ? state.activeRun?.imageProjection : null;
        return projection ? projection.project(messages) : messages;
    }

    const {
        ensureContextBudget,
        getActiveContextMessages,
    } = createHistoryCompactionController({
        createRequestRetry,
        state,
        render,
        persistSession,
        getToolDefinitions: resolveToolDefinitions,
        getActiveProviderConfig: mainProvider,
        formatToolResultDisplay,
        getCompactionProviderConfig,
        createAdapter,
        buildTextWithAttachmentSummary,
        compactionThreshold,
        requestInputLimit,
        updateContextStats,
        toProviderMessages,
        prepareRetained: async (context, options, signal) => {
            if (options.imageInput && !options.estimateImages) await runImageProjection(state.activeRun).load(toProviderMessages(context, { ...options, projectImages: false }), signal);
            return toProviderMessages(context, options);
        },
        mapMessageCosts: (messages, costs) => state.activeRun?.imageProjection?.collapseCosts(messages, costs) ?? costs,
    });

    function getLatestUserMessage(messages = state.messages) {
        for (let index = (messages || []).length - 1; index >= 0; index -= 1) {
            const message = messages[index];
            if (message?.approvalRequest) continue;
            if (message?.role === 'user') {
                return message;
            }
        }
        return null;
    }

    function buildEnabledSlashSkillMatches(slashTrigger) {
        const normalizedTrigger = normalizeSlashSkillTrigger(slashTrigger);
        if (!normalizedTrigger) {
            return {
                normalizedTrigger: '',
                matches: [],
            };
        }

        const skills = Array.isArray(state.runtime?.skillsCatalog?.skills)
            ? state.runtime.skillsCatalog.skills
            : [];
        const matches = skills.filter((skill) => (
            skill
            && skill.enabled !== false
            && Array.isArray(skill.slashTriggers)
            && skill.slashTriggers.includes(normalizedTrigger)
        ));

        return {
            normalizedTrigger,
            matches,
        };
    }

    async function maybeAutoReadSlashSkill(run, webResults) {
        const latestUserMessage = getLatestUserMessage();
        if (!latestUserMessage) return null;
        const rawContent = String(latestUserMessage.content || '').trim();
        if (!rawContent.startsWith('/')) return null;

        const normalizedTrigger = normalizeSlashSkillTrigger(rawContent);
        if (!normalizedTrigger) return null;

        const { matches } = buildEnabledSlashSkillMatches(normalizedTrigger);
        if (!matches.length) return null;

        if (matches.length > 1) {
            showToast(`命令 ${normalizedTrigger} 对应了多条已启用 skill，本轮已跳过自动读取。`);
            return null;
        }

        const matchedSkill = matches[0];
        const toolCallId = createRequestId('auto-read-skill');
        pushMessage({
            role: 'assistant',
            content: '',
            toolCalls: [{
                id: toolCallId,
                name: TOOL_NAMES.READ_SKILL,
                arguments: JSON.stringify({ id: matchedSkill.id }),
            }],
        });
        const toolCall = state.messages.at(-1).toolCalls[0];
        setToolActivity(toolCall, run, 'preparing');
        state.progressLabel = '工具中';
        render();

        let toolResult;
        try {
            toolResult = await callHostTool(TOOL_NAMES.READ_SKILL, { id: matchedSkill.id }, {
                runId: run.id,
                signal: run.controller.signal,
                onDispatched: () => advanceToolActivity(toolCall, run, 'running'),
            });
        } catch (error) {
            if (isAbortError(error)) throw error;
            toolResult = buildToolFailureResult(TOOL_NAMES.READ_SKILL, { id: matchedSkill.id }, error);
        }

        toolResult = projectToolFailure(webResults, toolResult);
        pushMessage(buildToolResultMessage({
            toolCallId,
            toolName: TOOL_NAMES.READ_SKILL,
            toolResult,
        }));
        render();

        if (toolResult?.ok === false) {
            showToast(`自动读取 skill 失败：${toolResult.message || toolResult.error || matchedSkill.id}`);
            return null;
        }

        return toolResult;
    }

    function createAssistantDelegateRunner(webResults, policy, drawings, retry) {
        return createDelegateRunner({
            createToolBatchFeedback,
            createRequestRetry: () => retry,
            createAdapter,
            getActiveProviderConfig,
            getDelegateProviderConfig,
            getRequestContext: () => ({ imageInput: policy.enabled() }),
            getSystemPrompt: options => resolveSystemPrompt({ ...options, role: 'delegate' }),
            async prepareRequest(task, messages, run, { imageInput }) {
                if (!imageInput || (!task.messages && !hasImageParts(messages) && !hasImageToolMessages(messages))) return task;
                const projection = runImageProjection(run);
                const replay = task.messages || (task.finalAnswerReminderText ? [...messages, { role: 'user', content: task.finalAnswerReminderText }] : messages);
                try {
                    await projection.load(replay, run.controller.signal, policy.enabled);
                    if (imageInput !== policy.enabled()) return null;
                    const request = { ...task, messages: projection.project(replay) };
                    if (!task.messages && !needsImageReplay(request.messages, task.toolResponses)) return task;
                    delete request.toolResponses;
                    delete request.finalAnswerReminderText;
                    if (hasImageParts(request.messages)) request.retainSession = false;
                    return request;
                } finally {
                    projection.release();
                }
            },
            resolveToolDefinitions: context => resolveToolDefinitions({ ...context, role: 'delegate' }),
            isAbortError,
            TOOL_NAMES,
            projectToolResult: result => projectToolFailure(webResults, result),
            executeToolCall: async (toolCall, parsedArguments, run, context = {}) => {
                const result = await executeAssistantToolCall(toolCall, parsedArguments, run, {
                    allowDelegate: false,
                    trackToolErrors: false,
                    role: 'delegate',
                    ...context,
                    webResults,
                });
                drawings.observe(toolCall.name, parsedArguments, result);
                return result;
            },
        });
    }

    async function runDelegateTool(args, run, parentResults) {
        const policy = bindImages('delegate'), drawings = createDelegateDrawingResults();
        const retry = createRequestRetry(run);
        try {
            const result = await createAssistantDelegateRunner(createWebResults(createRequestId), policy, drawings, retry).runDelegate(args, run);
            return projectDelegateHandoff(parentResults, drawings.finish(result));
        } finally {
            retry.reset();
            policy.release?.();
        }
    }

    async function executeAssistantToolCall(toolCall, parsedArguments, run, options = {}) {
        if (isDeliveryTool(toolCall.name)) {
            if (!options.delivery || !options.allowedToolNames?.has(toolCall.name)) {
                return { ok: false, error: 'response_delivery_unavailable' };
            }
            if (toolCall.name !== TOOL_DELIVER && !options.toolCallsAreNative) return { ok: false, error: 'response_delivery_requires_native_tool_call' };
            return options.delivery.execute(toolCall.name, parsedArguments);
        }
        const isJsApiRun = toolCall.name === TOOL_NAMES.RUN_JAVASCRIPT_API;
        const trackToolErrors = options.trackToolErrors !== false;
        let jsApiAnalysis = null;
        let jsApiApproved = false;
        let toolResult = null;

        try {
            if (isSkillTool(toolCall.name)) {
                const available = options.allowedToolNames || new Set(resolveToolDefinitions(options).map(definition => definition.function.name));
                if (!available.has(toolCall.name)) {
                    return { ok: false, error: 'skill_tool_not_available', toolName: toolCall.name };
                }
            }

            const webConfig = isWebTool(toolCall.name) ? options.providerConfig : undefined;
            const invalid = assistantToolInputFailure(toolCall.name, parsedArguments,
                webConfig ? assistantWebParameters(webConfig, toolCall.name) : undefined);
            const screenshot = toolCall.name === TOOL_NAMES.INSPECT_PAGE && parsedArguments?.action === 'screenshot';
            if (screenshot && !imageInputEnabled(options.role)) return { ok: false, error: 'image_input_off', message: PAGE_VIEW_COPY.noVision };
            if (invalid) {
                const reminder = trackToolErrors && recordToolErrorForLightBrake(run, toolCall.name, invalid.message);
                return reminder ? { ...invalid, reminder } : invalid;
            }
            const slashCommand = toolCall.name === TOOL_NAMES.RUN_SLASH_COMMAND
                ? normalizeSlashCommand(parsedArguments.command) : '';

            if (toolCall.name === TOOL_NAMES.RUN_SLASH_COMMAND && shouldRequireSlashCommandApproval(slashCommand)) {
                state.progressLabel = '确认中';
                advanceToolActivity(toolCall, run, 'approval');
                const approved = await requestSlashCommandApproval(slashCommand, {
                    runId: run.id,
                    signal: run.controller.signal,
                });
                if (!approved) {
                    toolResult = buildSlashApprovalResult(slashCommand, false);
                }
            }

            if (isJsApiRun && !toolResult) {
                try {
                    const manifest = await loadJsApiManifest();
                    jsApiAnalysis = analyzeJavaScriptApiRequest({
                        code: parsedArguments.code,
                        manifest,
                    });
                } catch (error) {
                    console.warn('[Assistant] JS API 请求预分析失败:', error);
                    jsApiAnalysis = buildJsApiAnalysisFallback(error);
                }

                const jsApiNeedsApproval = !(
                    jsApiAnalysis
                    && !jsApiAnalysis.analysisError
                    && Array.isArray(jsApiAnalysis.validationErrors)
                    && jsApiAnalysis.validationErrors.length > 0
                ) && shouldRequireJsApiApproval(jsApiAnalysis?.requestKind || 'unknown', state.permissionMode);

                if (jsApiNeedsApproval) {
                    state.progressLabel = '确认中';
                    advanceToolActivity(toolCall, run, 'approval');
                    const approved = await requestJsApiApproval(parsedArguments, jsApiAnalysis || {}, {
                        runId: run.id,
                        signal: run.controller.signal,
                    });
                    jsApiApproved = approved;
                    if (!approved) {
                        toolResult = buildJsApiApprovalResult(
                            parsedArguments,
                            false,
                            jsApiAnalysis?.requestKind || 'unknown',
                        );
                    }
                }
            }

            if (toolCall.name === TOOL_NAMES.GENERATE_SKILL && String(parsedArguments.action || '').trim() === 'propose') {
                state.progressLabel = '确认中';
                advanceToolActivity(toolCall, run, 'approval');
                const approved = await requestSkillGenerationApproval(parsedArguments, {
                    runId: run.id,
                    signal: run.controller.signal,
                });
                if (!approved) {
                    toolResult = {
                        ok: true,
                        action: 'propose',
                        approved: false,
                        skipped: true,
                        title: String(parsedArguments.title || '').trim(),
                        note: '用户未同意生成 skill，本次已跳过。',
                    };
                }
            }

            if (!toolResult) {
                state.progressLabel = '工具中';
                advanceToolActivity(toolCall, run, 'preparing');
                if (toolCall.name === TOOL_NAMES.DELEGATE_RUN) {
                    if (options.allowDelegate === false) {
                        toolResult = {
                            ok: false,
                            error: 'delegate_recursion_disabled',
                            message: '子任务不能继续调用 DelegateRun。',
                        };
                    } else {
                        advanceToolActivity(toolCall, run, 'running');
                        toolResult = await runDelegateTool(parsedArguments, run, options.webResults);
                    }
                } else if (toolCall.name === PLAN_WRITE) {
                    toolResult = options.role === 'delegate'
                        ? { ok: false, error: 'plan_not_available' }
                        : { ok: true };
                } else if (toolCall.name === TOOL_NAMES.TOOL_RESULT_READ) {
                    run.controller.signal.throwIfAborted();
                    toolResult = options.webResults.read(parsedArguments);
                } else if (isWebTool(toolCall.name)) {
                    advanceToolActivity(toolCall, run, 'running');
                    toolResult = await runAssistantWebTool(webConfig, toolCall.name, parsedArguments, {
                        signal: run.controller.signal,
                        isAbortError,
                    });
                    run.controller.signal.throwIfAborted();
                    toolResult = options.webResults.project(toolResult);
                } else {
                    const drawing = toolCall.name === TOOL_NAMES.DRAW_IMAGE && run.goalReview;
                    const rejected = drawing && drawing.beforeDrawing(parsedArguments);
                    if (rejected) return rejected;
                    toolResult = await callReadableWorkspaceTool(toolCall.name, parsedArguments, hostArguments =>
                        callHostTool(toolCall.name, hostArguments, {
                            runId: run.id,
                            signal: run.controller.signal,
                            onDispatched: () => advanceToolActivity(toolCall, run, 'running'),
                        }));
                    if (drawing) drawing.afterDrawing(parsedArguments, toolResult);
                    if (screenshot && toolResult?.ok) {
                        const { blob, label, ...receipt } = toolResult;
                        const copy = await encodeModelImage(blob);
                        run.controller.signal.throwIfAborted();
                        if (!copy.url) throw Error(PAGE_VIEW_COPY.noFrame);
                        const id = createRequestId('screenshot');
                        (run.screenshots ??= createEncodedCopyCache()).set(id, { url: copy.url, length: copy.url.length });
                        toolResult = { ...receipt, screenshot: { id, label } };
                    }
                    if (toolCall.name === TOOL_NAMES.READ_LOGS) {
                        run.controller.signal.throwIfAborted();
                        toolResult = options.webResults.project(toolResult);
                    }
                }
            }

            if (toolCall.name === TOOL_NAMES.RUN_SLASH_COMMAND && slashCommand && toolResult?.ok !== false && shouldRequireSlashCommandApproval(slashCommand)) {
                toolResult = {
                    ...toolResult,
                    approval: buildSlashApprovalResult(slashCommand, true),
                };
            }

            if (
                jsApiApproved
                && toolResult?.ok !== false
            ) {
                toolResult = {
                    ...toolResult,
                    approval: buildJsApiApprovalResult(
                        parsedArguments,
                        true,
                        jsApiAnalysis?.requestKind || toolResult?.requestKind || 'unknown',
                    ),
                };
            }

            if (isJsApiRun && jsApiAnalysis?.analysisError) {
                toolResult = {
                    ...toolResult,
                    preflightWarning: `JS API 请求预分析失败：${jsApiAnalysis.analysisError}`,
                };
            }

            if (trackToolErrors) {
                if (toolResult?.ok === false && toolResult?.skipped !== true) {
                    const slashExecutionError = toolResult?.execution && typeof toolResult.execution === 'object'
                        ? String(toolResult.execution.errorMessage || toolResult.execution.abortReason || '').trim()
                        : '';
                    const reminder = recordToolErrorForLightBrake(run, toolCall.name, slashExecutionError || toolResult.error || 'tool_failed');
                    if (reminder) toolResult = { ...toolResult, reminder };
                } else {
                    resetToolErrorLightBrake(run);
                }
            }
            return toolResult;
        } catch (error) {
            if (isAbortError(error)) {
                throw error;
            }
            const failure = buildToolFailureResult(toolCall.name, parsedArguments, error);
            if (toolCall.name === TOOL_NAMES.DRAW_IMAGE) run.goalReview?.afterDrawing(parsedArguments, failure);
            const reminder = trackToolErrors && recordToolErrorForLightBrake(run, toolCall.name, failure.error);
            return reminder ? { ...failure, reminder } : failure;
        }
    }

    function recordDeliveryPrelude(delivery, signal) {
        signal.throwIfAborted();
        const start = state.messages.length;
        for (const { name, content } of delivery.createPrelude()) {
            const id = createRequestId(DELIVERY_PRELUDE_ID_PREFIX);
            const toolResult = delivery.execute(name);
            appendMessage({ role: 'assistant', content, toolCalls: [{ name, id, arguments: '{}' }] });
            appendMessage(buildToolResultMessage({ toolCallId: id, toolName: name, toolResult }));
        }
        persistSession();
        return state.messages.slice(start);
    }

    function mainRequestContext(delivery, options = {}) {
        const imageInput = state.activeRun?.imagePolicy?.enabled() ?? imageInputEnabled('main');
        const tools = handedBack(state.activeRun?.taskPlan) ? []
            : resolveToolDefinitions({ role: 'main', imageInput, providerConfig: mainProvider() });
        return { ...options, imageInput, delivery, requestTools: delivery ? [...tools, ...delivery.definitions] : tools,
            ...(mainProvider().provider === 'anthropic' && { anthropicPromptCache }) };
    }

    function updateDisplayContextStats(savedSettings, draft) {
        const run = state.activeRun;
        const options = mainRequestContext(run?.requestContext?.delivery ?? createResponseDelivery(run?.deliverySettings ?? savedSettings, mainProvider()), run?.requestContext);
        const messages = getActiveContextMessages();
        if (draft) messages.push(draft);
        return updateContextStats(toProviderMessages(messages, { ...options, estimateImages: true }), options.requestTools);
    }

    async function runAssistantLoop(run, retry, waitForReconnect) {
        let deliveredMessage;
        const webResults = createWebResults(createRequestId);
        run.imagePolicy ??= bindImages('main');
        const providerConfig = run.providerConfig ??= getActiveProviderConfig();
        const nativeAnthropic = providerConfig.provider === 'anthropic';
        if (!nativeAnthropic) anthropicPromptCache = {};
        const adapter = createAdapter(providerConfig);
        const batchFeedback = createToolBatchFeedback();
        const goal = createGoalReview(run);
        run.goalReview = goal;
        const delivery = createResponseDelivery(run.deliverySettings, providerConfig);
        const pinnedMessages = delivery?.createPrelude ? recordDeliveryPrelude(delivery, run.controller.signal) : [];
        let rounds = 0;
        let pendingToolResponses = null;
        const withSuccessReminder = createSuccessReminder();
        let pendingContinuation = '';
        let sawToolExecution = false;
        let continuationSent = false;
        let interrupted;
        let previousRequestSignature = '';
        let lastRequestCompactions;

        // The automatic call and its receipt are also unread until a main request succeeds.
        // Count rows, not call IDs (reusable) or references (replaced during compaction).
        const beforeAutoRead = state.messages.length;
        await maybeAutoReadSlashSkill(run, webResults);
        let unseenBatchSize = state.messages.length - beforeAutoRead;

        // The user's stop button ends a run; the loop itself sets no round cap.
        while (true) {
            if (run.controller.signal.aborted) {
                throw new Error('assistant_aborted');
            }

            if (!retry.retrying) rounds += 1;
            state.currentRound = rounds;
            state.progressLabel = '生成中';
            render();

            let streamingAssistantMessage = null;
            let streamActive = true;
            let planDraft = false;
            const handleStreamProgress = (snapshot = {}) => {
                if (!streamActive || run.controller.signal.aborted || goal.pending()) return;
                if (snapshot.toolCalls?.some(call => call.name === PLAN_WRITE)) {
                    planDraft = true;
                    if (streamingAssistantMessage) {
                        updateStreamingAssistantMessage(streamingAssistantMessage, { content: '' });
                        scheduleStreamRender();
                    }
                }
                const hasText = typeof snapshot.text === 'string';
                const hasThoughts = Array.isArray(snapshot.thoughts);
                if (!hasText && !hasThoughts) return;
                if (!streamingAssistantMessage) {
                    if (!hasVisibleText(snapshot.text) && !snapshot.thoughts?.length) return;
                    streamingAssistantMessage = createStreamingAssistantMessage(compactionPosition(state));
                }
                updateStreamingAssistantMessage(streamingAssistantMessage, {
                    ...(hasText ? { content: planDraft ? '' : snapshot.text } : {}),
                    ...(hasThoughts ? { thoughts: snapshot.thoughts } : {}),
                });
                scheduleStreamRender();
            };

            const options = mainRequestContext(delivery, {
                pinnedMessages,
                unseenBatchSize,
                onUnseenArchived() {
                    unseenBatchSize = 0;
                    pendingToolResponses = null;
                },
                finalAnswerReminderText: batchFeedback.pending || pendingContinuation,
            });
            run.requestContext = options;
            const { requestTools } = options;
            const allowedToolNames = new Set(requestTools.map(definition => definition.function.name));
            let requestSignature = '';
            let result;
            let resolvedToolCalls;
            try {
                const requestTask = {
                    promptCacheKey: state.assistantSessionId,
                    tools: requestTools,
                    toolChoice: 'auto',
                    temperature: providerConfig.temperature,
                    maxTokens: providerConfig.maxTokens,
                    reasoning: providerConfig.reasoning,
                    ...(nativeAnthropic ? { anthropicPromptCache } : {}),
                    signal: run.controller.signal,
                    onStreamProgress: handleStreamProgress,
                };

                const imageInput = options.imageInput;
                const projection = imageInput ? runImageProjection(run) : null;
                let budgetMessages;
                try {
                    if (projection) {
                        await projection.load(toProviderMessages(getActiveContextMessages(), { ...options, projectImages: false }),
                            run.controller.signal, run.imagePolicy.enabled);
                        if (!run.imagePolicy.enabled()) continue;
                    }
                    budgetMessages = await ensureContextBudget(adapter, run.controller.signal, options);
                } finally {
                    projection?.release();
                }
                run.controller.signal.throwIfAborted();
                // Compaction and persistence can await while the user changes the preset.
                // Rebuild the request before dispatch so its tools and images use the current setting.
                if (imageInput !== run.imagePolicy.enabled()) continue;
                // Use the budgeted prompt so adapters merge it with history only once.
                requestTask.systemPrompt = budgetMessages[0].content;
                // Provider sessions retain their initial system prompt and tools; a changed identity or permission must replay.
                requestSignature = JSON.stringify({ systemPrompt: requestTask.systemPrompt, tools: [...allowedToolNames].sort(), imageInput });
                // Provider sessions retain their initial tools, so both history and tools must still match.
                // Projected images live only in full replays, so they cannot ride on a session continuation.
                // Compare with the last main dispatch: a discarded preparation may already have compacted.
                const requestCompactions = state.compactions;
                const continueSession = adapter?.supportsSessionToolLoop
                    && lastRequestCompactions === requestCompactions
                    && previousRequestSignature === requestSignature
                    && !(imageInput && needsImageReplay(budgetMessages, pendingToolResponses));
                if (Array.isArray(pendingToolResponses) && pendingToolResponses.length && continueSession) {
                    requestTask.toolResponses = pendingToolResponses;
                } else if (pendingContinuation && continueSession) {
                    requestTask.finalAnswerReminderText = pendingContinuation;
                } else {
                    requestTask.messages = budgetMessages;
                }

                console.info('[Assistant][ModelRequest] round:start', {
                    round: rounds,
                    provider: String(providerConfig?.provider || ''),
                    model: String(providerConfig?.model || ''),
                    toolMode: String(providerConfig?.toolMode || ''),
                    reasoningMode: String(providerConfig?.reasoning?.mode || 'inherit'),
                    reasoningProfileId: String(providerConfig?.reasoning?.profileId || 'unsupported'),
                    reasoningEffort: String(providerConfig?.reasoning?.effort || ''),
                    usesSessionToolLoop: !!adapter?.supportsSessionToolLoop,
                    usesToolResponses: Array.isArray(requestTask.toolResponses) && requestTask.toolResponses.length > 0,
                    toolResponseCount: Array.isArray(requestTask.toolResponses) ? requestTask.toolResponses.length : 0,
                    usesFinalAnswerReminder: !!requestTask.finalAnswerReminderText,
                    messageCount: Array.isArray(requestTask.messages) ? requestTask.messages.length : 0,
                });
                // A failure of this exact request may come from a model that cannot read images.
                run.requestHadImages = hasImageParts(requestTask.messages);
                // A request carrying images is never continued as a session, so the
                // provider need not retain its image bytes until the next request.
                if (run.requestHadImages) requestTask.retainSession = false;
                // The adapter may await before dispatch; it must not send a request built for an old image setting.
                requestTask.isCurrent = () => imageInput === run.imagePolicy.enabled();
                // Streaming renders may already include part of the answer by the time usage arrives.
                const measurement = measureContextInput(budgetMessages, requestTools, providerConfig);
                let promptCache;
                try {
                    result = await chatWithUsage(adapter, requestTask, usage => {
                        promptCache = recordMainUsage(state, run, usage, measurement);
                    }, retry.transport);
                    run.controller.signal.throwIfAborted();
                    const interruption = streamInterruption(result, providerConfig);
                    if (interruption) {
                        if (!streamingAssistantMessage) handleStreamProgress(result);
                        throw interruption;
                    }
                } catch (error) {
                    if (error?.code === 'AGENT_REQUEST_STALE') {
                        streamActive = false;
                        run.requestHadImages = false;
                        dropStreamingAssistantMessage(streamingAssistantMessage);
                        previousRequestSignature = '';
                        continue;
                    }
                    streamActive = false;
                    // Refusal prose is not a usable answer, including the final exhausted attempt.
                    if (isModelRefusal(error)) {
                        dropStreamingAssistantMessage(streamingAssistantMessage);
                        streamingAssistantMessage = null;
                    }
                    // A second failed draft cannot replace the first saved prose.
                    if (waitForReconnect && !hasVisibleText(interrupted?.content)
                        && (hasVisibleText(streamingAssistantMessage?.content) || streamingAssistantMessage?.thoughts?.length)) {
                        interrupted = streamingAssistantMessage;
                    }
                    // Only the run's own signal cancels a request. An upstream abort
                    // (even an AbortError) is still recoverable by the user.
                    const reconnect = waitForReconnect && (async failure => {
                        delete run.reconnectTail;
                        if (streamingAssistantMessage) state.messages.pop();
                        const start = state.messages.length;
                        if (interrupted) {
                            interrupted.streaming = false;
                            interrupted.error = true;
                            state.messages.push(interrupted);
                        }
                        const reason = isAbortError(failure) ? ACTIVITY_COPY.streamInterrupted : describeError(failure);
                        const notice = prepareMessage({ role: 'notice', content: describeModelRequestFailure(reason, failure, run) });
                        state.messages.push(notice);
                        persistSession();
                        if (!await waitForReconnect(run, notice)) return false;
                        // Keep this committed tail for autosaves, out of model input.
                        run.reconnectTail = state.messages.splice(start);
                        run.requestHadImages = false;
                        return true;
                    });
                    if (!await retry.wait(error, run.controller.signal, () => {
                        dropStreamingAssistantMessage(streamingAssistantMessage);
                        streamingAssistantMessage = null;
                        run.requestHadImages = false;
                    }, reconnect)) {
                        if (reconnect) return;
                        throw error;
                    }
                    // A retained provider session may have consumed the failed attempt.
                    // Re-prepare from committed history, never re-execute its tools.
                    previousRequestSignature = '';
                    continue;
                }
                streamActive = false;
                retry.reset();
                unseenBatchSize = 0;
                run.requestHadImages = false;
                previousRequestSignature = requestTask.retainSession === false ? '' : requestSignature;
                lastRequestCompactions = requestCompactions;
                console.info('[Assistant][ModelRequest] round:result', {
                    round: rounds,
                    provider: String(providerConfig?.provider || ''),
                    finishReason: String(result?.finishReason || ''),
                    ...(promptCache ? { promptCache } : {}),
                    textLength: typeof result?.text === 'string' ? result.text.length : 0,
                    toolCallCount: Array.isArray(result?.toolCalls) ? result.toolCalls.length : 0,
                    hasProviderPayload: !!(result?.providerPayload && typeof result.providerPayload === 'object'),
                    providerPayloadKeys: result?.providerPayload && typeof result.providerPayload === 'object'
                        ? Object.keys(result.providerPayload).sort()
                        : [],
                });
            } catch (error) {
                delete run.reconnectTail;
                console.error('[Assistant][ModelRequest] round:error', {
                    round: rounds,
                    provider: String(providerConfig?.provider || ''),
                    model: String(providerConfig?.model || ''),
                    message: error instanceof Error ? error.message : String(error || ''),
                    ...(agentErrorGuidance(error) ? { parser: error.cause?.message } : {}),
                });
                if (streamingAssistantMessage) {
                    finalizeStreamingAssistantMessage(streamingAssistantMessage);
                }
                if (interrupted && interrupted !== streamingAssistantMessage && !hasVisibleText(streamingAssistantMessage?.content)) {
                    state.messages.push(interrupted);
                }
                throw error;
            }

            pendingContinuation = '';
            try {
                resolvedToolCalls = batchFeedback.resolve(result, providerConfig);
            } finally {
                // A thought-only stop may still lead to a follow-up request. Its
                // autosave must not erase the last visible answer in the meantime.
                if (resolvedToolCalls?.length || hasVisibleText(result.text)) {
                    delete run.reconnectTail;
                    interrupted = null;
                }
                // A rejected reply can still contain genuine progress, even on the final attempt.
                if (!resolvedToolCalls) {
                    if (!goal.pending() && (hasVisibleText(result.text) || result.thoughts?.length)) {
                        const progress = { content: result.text || '', thoughts: result.thoughts };
                        if (streamingAssistantMessage) finalizeStreamingAssistantMessage(streamingAssistantMessage, progress);
                        else pushMessage({ role: 'assistant', ...progress });
                    } else dropStreamingAssistantMessage(streamingAssistantMessage);
                }
            }
            if (!resolvedToolCalls) {
                previousRequestSignature = '';
                pendingToolResponses = null;
                continue;
            }
            // A premature answer is neither a chat message nor a completed tool.
            // Replay the accepted history, not the provider session containing the discarded answer.
            if (goal.pending() && resolvedToolCalls.every(call => call.name === TOOL_DELIVER)) {
                pendingToolResponses = null;
                previousRequestSignature = '';
                pendingContinuation = goal.review();
                continue;
            }
            if (handedBack(run.taskPlan) && resolvedToolCalls.some(call => !isDeliveryTool(call.name))) {
                dropStreamingAssistantMessage(streamingAssistantMessage);
                throw new Error(run.taskPlan.reason);
            }
            if (resolvedToolCalls.length) {
                // Receipt IDs may repeat across batches, never inside one batch.
                if (new Set(resolvedToolCalls.map(call => call.id)).size !== resolvedToolCalls.length) {
                    dropStreamingAssistantMessage(streamingAssistantMessage);
                    throw new Error(ACTIVITY_COPY.ambiguousTools);
                }
                pendingToolResponses = null;
                sawToolExecution = true;
                const inputs = resolvedToolCalls.map(call => ({ name: call.name, ...parseToolCallArguments(call) }));
                const batch = goal.batch(inputs);
                const content = batch.holdText ? '' : result.text || '';
                if (streamingAssistantMessage) {
                    finalizeStreamingAssistantMessage(streamingAssistantMessage, {
                        content,
                        thoughts: result.thoughts,
                        toolCalls: resolvedToolCalls,
                        providerPayload: result.providerPayload,
                    });
                } else {
                    pushMessage({
                        role: 'assistant',
                        content,
                        toolCalls: resolvedToolCalls,
                        thoughts: result.thoughts,
                        providerPayload: result.providerPayload,
                    });
                }
                const calls = (streamingAssistantMessage || state.messages.at(-1)).toolCalls;
                for (const call of calls) setToolActivity(call, run, 'queued');
                render();

                const toolResponses = [];
                for (const [index, toolCall] of calls.entries()) {
                    if (run.controller.signal.aborted) {
                        throw new Error('assistant_aborted');
                    }
                    const input = inputs[index];
                    const parsedArguments = input.args;
                    const failure = input.failure ?? batch.before(index);
                    state.progressLabel = '工具中';
                    advanceToolActivity(toolCall, run, 'preparing');
                    // Only the adapter knows how this batch arrived; call arguments and replay payloads cannot prove provenance.
                    const reminder = failure && recordToolErrorForLightBrake(run, toolCall.name, failure.error);
                    let toolResult = projectToolFailure(webResults, failure ? { ...failure, ...(reminder ? { reminder } : {}) }
                        : await executeAssistantToolCall(toolCall, parsedArguments, run, {
                            webResults, allowedToolNames, providerConfig, delivery, toolCallsAreNative: result.toolCallsAreNative === true,
                        }));
                    toolResult = withSuccessReminder(toolCall.name, parsedArguments, toolResult);
                    const receipt = result => buildToolResultMessage({ toolCallId: toolCall.id, toolName: toolCall.name, toolResult: result });
                    if (toolCall.name === PLAN_WRITE && toolResult.ok === true) {
                        // Publish only after the conversation and its successful receipt commit together.
                        const item = prepareMessage(receipt(toolResult));
                        const saved = await persistSession(item);
                        if (saved?.ok === false) {
                            toolResult = withSuccessReminder(toolCall.name, parsedArguments, { ok: false, error: 'plan_save_failed', message: saved.error });
                            pushMessage(receipt(toolResult));
                        } else {
                            state.messages.push(item);
                        }
                    } else if (toolCall.name === TOOL_DELIVER && toolResult.ok === true) {
                        deliveredMessage = prepareMessage(receipt(toolResult));
                        deliveredMessage.turnUsage = run.turnUsage;
                        state.messages.push(deliveredMessage);
                        persistSession();
                    } else {
                        pushMessage(receipt(toolResult));
                    }
                    batch.recorded(input, toolResult);
                    toolResponses.push({
                        id: toolCall.id,
                        name: toolCall.name,
                        response: toolResult,
                        ...(Object.prototype.hasOwnProperty.call(toolCall, 'providerId')
                            ? { providerId: toolCall.providerId }
                            : {}),
                    });
                    render();
                }
                if (deliveredMessage) {
                    state.progressLabel = '';
                    render();
                    return;
                }
                unseenBatchSize = 1 + toolResponses.length;
                if (batch.deferred && goal.pending()) {
                    previousRequestSignature = '';
                    pendingContinuation = goal.review();
                } else if (adapter?.supportsSessionToolLoop) {
                    pendingToolResponses = toolResponses;
                }
                continue;
            }

            pendingToolResponses = null;
            if (result.truncated || !hasVisibleText(result.text)) {
                const thoughts = result.thoughts?.length ? result.thoughts : streamingAssistantMessage?.thoughts;
                if (thoughts?.length || hasVisibleText(result.text)) {
                    const progress = { content: result.text || '', thoughts };
                    if (streamingAssistantMessage) finalizeStreamingAssistantMessage(streamingAssistantMessage, progress);
                    else pushMessage({ role: 'assistant', ...progress });
                } else {
                    dropStreamingAssistantMessage(streamingAssistantMessage);
                }
                // One extra request per run. A cut-off answer can precede the first tool call.
                if (!continuationSent && (result.truncated || sawToolExecution)) {
                    continuationSent = true;
                    pendingContinuation = continuationPrompt(result.truncated, delivery && DELIVERY_FINAL_STEP);
                    continue;
                }
                const notice = result.truncated ? ACTIVITY_COPY.outputLimit
                    : sawToolExecution ? ACTIVITY_COPY.noFinalAnswer : ACTIVITY_COPY.noAnswer;
                delete run.reconnectTail;
                if (interrupted) state.messages.push(interrupted);
                settleAssistantRunFailure({ messages: state.messages, notice, pushMessage, persistSession });
            } else if (streamingAssistantMessage) {
                finalizeStreamingAssistantMessage(streamingAssistantMessage, {
                    content: result.text,
                    turnUsage: run.turnUsage,
                    thoughts: result.thoughts,
                    providerPayload: result.providerPayload,
                });
            } else {
                pushMessage({
                    role: 'assistant',
                    content: result.text,
                    turnUsage: run.turnUsage,
                    thoughts: result.thoughts,
                    providerPayload: result.providerPayload,
                });
            }
            state.progressLabel = '';
            render();
            return;
        }
    }

    return {
        loadCurrentCard: (run, openCard) => loadCardIntoConversation(run, { state, appendMessage, callHostTool, openCard, buildToolFailureResult, createRequestId, persistSession, render, setToolActivity }),
        async compactConversation(run) {
            run.providerConfig = getActiveProviderConfig();
            try {
                const previousCount = state.compactions?.length || 0;
                await ensureContextBudget(null, run.controller.signal,
                    { ...mainRequestContext(createResponseDelivery(run.deliverySettings, run.providerConfig)), manual: true, estimateImages: true });
                if ((state.compactions?.length || 0) === previousCount) showToast(COMPOSER_COPY.noHistory);
                else if (!state.messages.length) showToast(ACTIVITY_COPY.contextSummarized);
            } finally {
                delete run.providerConfig;
                delete run.imageProjection;
            }
        },
        getToolActivity,
        resetCompactionState,
        compactionThreshold,
        requestInputLimit,
        updateDisplayContextStats,
        pushMessage,
        cancelActiveRun,
        toProviderMessages,
        getActiveContextMessages,
        async runAssistantLoop(run, waitForReconnect) {
            const retry = createRequestRetry(run);
            try { return await runAssistantLoop(run, retry, waitForReconnect); }
            finally {
                // A terminal error outside the transport (e.g. a rejected tool
                // correction) gets its own notice, but keeps the original prose.
                if (run.reconnectTail) {
                    const [partial] = run.reconnectTail;
                    if (partial.role === 'assistant') state.messages.push(partial);
                    delete run.reconnectTail;
                }
                retry.reset();
                run.imagePolicy?.release?.();
                delete run.goalReview;
                delete run.imagePolicy;
                delete run.screenshots;
                delete run.providerConfig;
                delete run.imageProjection;
            }
        },
        callHostTool,
    };
}
