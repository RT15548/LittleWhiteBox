import { xbLog } from '../../../core/debug-core.js';
import {
    beginDrawScenePlannerDiagnostic,
    callDrawScenePlannerAgent,
    resolveDrawAgentProviderConfig,
} from './draw-agent.js';
import {
    ScenePlannerError,
} from './scene-plan-contract.js';
import {
    createPreparedScenePlannerTask,
    executePreparedScenePlanner,
} from './scene-planner-executor.js';
import { createSceneSource, stripScenePointMarkers } from './scene-source.js';
import { createSubmitScenePlanTool } from './scene-plan-tool.js';
import { parseFieldDescriptions } from './scene-plan-descriptions.js';
import {
    buildEasterEggSection,
    buildScenePlannerContentBlock,
    buildScenePlannerFrameText,
    buildScenePlannerGuideSection,
    buildScenePlannerRulesSection,
    buildScenePlannerWorldInfoBlock,
} from './scene-planner-frame.js';
import { planScenePlannerMessages } from './scene-planner-assembly.js';
import { createScenePlannerHandoffTools, renderScenePlannerMessage } from './scene-planner-handoff.js';
import { normalizeLayout } from './scene-planner-layout.js';
import { TOOL_PROTOCOL_MARKER, markToolProtocolMessages, stripToolProtocolMarker } from '../../agent-core/adapters/tool-protocol-marker.js';
import { resolveCustomToolDefinitions, snapshotCustomToolSources } from './custom-tools.js';
import { normalizeScenePlannerProfile } from './scene-planner-profile.js';
import { normalizePlannerRetry } from './planner-retry.js';
import { normalizeScenePlanRefine } from './scene-plan-refine.js';
import { isNamedTagEnabled } from './named-tag-items.js';
import { FORM_EXCLUSIVE_NOTE } from './character-forms.js';
import {
    applyPromptSlots,
    createPromptSlots,
    emitScenePromptReady,
    expandScenePromptText,
    loadScenePromptRuntime,
    wrapPromptExpansionError,
} from './scene-prompt-expansion.js';

/** User-editable prompt preset. Everything else in the request is rendered by code. */
const EMPTY_PROMPT_CONFIG = {
    topSystem: '',
    tagGuideContent: '',
    sceneRules: '',
    // submit_scene_plan 字段描述覆写（JSON 字符串：{ 字段路径: 文案 }），空串 = 全部用内置文案
    fieldDescriptions: '',
};

function createSerializableSnapshot(value) {
    try {
        const serialized = JSON.stringify(value);
        if (serialized === undefined) throw new TypeError('结果为空');
        return JSON.parse(serialized);
    } catch (error) {
        throw new ScenePlannerError(
            `Scene Planner 预处理结果无法序列化：${error?.message || '未知错误'}`,
            'PREPARED_INPUT_INVALID',
            null,
            { cause: error },
        );
    }
}

export { ScenePlannerError };
export { executePreparedScenePlanner };

/** Missing fields use defaults; explicit empty strings disable that editable section. */
export function getEffectivePromptConfig(custom, defaults = EMPTY_PROMPT_CONFIG) {
    const base = defaults && typeof defaults === 'object'
        ? { ...EMPTY_PROMPT_CONFIG, ...defaults }
        : { ...EMPTY_PROMPT_CONFIG };
    if (!custom) return base;
    const merged = { ...base };
    for (const key of Object.keys(base)) {
        if (typeof custom[key] === 'string') merged[key] = custom[key];
    }
    return merged;
}

export function getEffectiveTagGuide(customGuide) {
    return typeof customGuide === 'string' && customGuide.trim() ? customGuide : '';
}

function formatReferenceList(items, fallbackLabel) {
    return (Array.isArray(items) ? items : [])
        // 停用的条目不给 AI 看（detectPresentCharacters 已剔除；这里兜底，直接传库里条目进来的路径同样不会泄漏）。
        .filter((item) => isNamedTagEnabled(item) && (item?.name || item?.tags))
        .map((item) => `${item.name || fallbackLabel}=${item.tags || '未填写tag'}`)
        .join('； ');
}

/** 动态标签的使用规则只在角色清单开头写一次，各角色行里只列条目。 */
const DYNAMIC_TAG_LEGEND = '（动态标签参考：可叠加的额外外观，按画面选用若干条；非瞬时的写进 costume，瞬时的写进 action）';

/**
 * 本次请求带了【前文画面中的角色】（只有 NovelAI 的沿用着装会带）时，多形态角色的说明改成“先沿用上次形态”；
 * 没带（SD / ComfyUI、文本配图、关掉沿用）仍用共用句子“未提及用第一个”，因为那时没有可沿用的前文画面。
 * 清单是客户端拼的，所以不必动 character-forms.js 里的共用常量。
 */
export const FORM_ROSTER_NOTE ='有多个形态：form 写其中一个，同一画面只出现一个；正文没提形态时沿用前文画面里的形态，前文没有就用第一个';

/** 有别名时在角色清单开头写一次：name、form 照抄，别名只用来认人。 */
const NAME_LEGEND = '（name、form 照抄下面的值；别名只是正文里的叫法，不要写进 name）';

/** Registered characters as plain facts; what to do with them is defined by the Tool schema. */
export function buildCharacterInfoForLLM(presentCharacters, { hasContinuity = false, includeExclusions = false } = {}) {
    if (!presentCharacters?.length) {
        return '【已录入角色】: 无';
    }
    const formNote = hasContinuity ? FORM_ROSTER_NOTE : FORM_EXCLUSIVE_NOTE;

    let hasDynamicTags = false;
    let hasAliases = false;
    const lines = [];
    for (const character of presentCharacters) {
        // 多形态角色（展开后相邻排列）合成一条：角色名只写一次，各形态嵌套在下面；单形态角色保持平铺。
        const multi = character.formCount > 1;
        const type = `[${character.type || 'girl'}]`;
        const danbooru = character.danbooruTag ? ` | danbooru: ${character.danbooruTag}` : '';
        const dynamicStates = formatReferenceList(character.dynamicStates, '动态标签');
        hasDynamicTags ||= Boolean(dynamicStates);
        if (!multi || character.formIndex === 0) {
            // 名字、别名、形态各占一行：名字那一行只有正式名称，模型没有可以整段抄走的“名称（别名）”。
            lines.push(`- name: ${character.baseName ?? character.name}${multi ? '' : ` ${type}${danbooru}`}`);
            if (character.aliases?.length) {
                hasAliases = true;
                lines.push(`  别名: ${character.aliases.join(', ')}`);
            }
            if (multi) lines.push(`  ${formNote}`);
        }
        if (multi) lines.push(`  form: ${character.formName} ${type}${danbooru}`);
        const pad = multi ? '    ' : '  ';
        const outfits = formatReferenceList(character.outfits, '服装');
        if (character.appearance) lines.push(`${pad}固定外貌: ${character.appearance}`);
        if (includeExclusions && character.negativeTags) lines.push(`${pad}排除项: ${character.negativeTags}`);
        if (outfits) lines.push(`${pad}服装参考: ${outfits}`);
        if (dynamicStates) lines.push(`${pad}动态标签: ${dynamicStates}`);
    }

    const legends = [hasDynamicTags && DYNAMIC_TAG_LEGEND, hasAliases && NAME_LEGEND].filter(Boolean);
    return `【已录入角色】\n${legends.map(legend => `${legend}\n`).join('')}${lines.join('\n')}`;
}

function collectWorldInfoSections(result) {
    const sections = [];
    const pushText = (title, text) => {
        const content = String(text || '').trim();
        if (content) sections.push(`【${title}】\n${content}`);
    };
    pushText('酒馆世界书-前置', result?.worldInfoBefore);
    if (Array.isArray(result?.worldInfoDepth)) {
        const depthText = result.worldInfoDepth
            .flatMap((item) => (Array.isArray(item?.entries) ? item.entries : []))
            .map((entry) => String(entry || '').trim())
            .filter(Boolean)
            .join('\n');
        pushText('酒馆世界书-深度', depthText);
    }
    pushText('酒馆世界书-后置', result?.worldInfoAfter);
    return sections;
}

async function buildNativeWorldInfoForDraw(messageText, presentCharacters, resolver) {
    try {
        let getWorldInfoPrompt = resolver;
        if (typeof getWorldInfoPrompt !== 'function') {
            ({ getWorldInfoPrompt } = await import('../../../../../../../scripts/world-info.js'));
        }
        const charNames = (presentCharacters || []).map((character) => character?.name).filter(Boolean).join(' ');
        const scanChat = [messageText, charNames].map((value) => String(value || '').trim()).filter(Boolean);
        if (!scanChat.length) return '';
        const result = await getWorldInfoPrompt(scanChat, 8192, true, { trigger: 'normal' });
        return collectWorldInfoSections(result).join('\n\n').trim();
    } catch (error) {
        console.warn('[Draw Scene Planner] 酒馆世界书扫描失败:', error);
        return '';
    }
}

function combineWorldInfoEntries({ uploadedEntries = '', nativeEntries = '' } = {}) {
    const sections = [];
    const uploaded = String(uploadedEntries || '').trim();
    const native = String(nativeEntries || '').trim();
    if (native) sections.push(`### 酒馆当前世界书\n${native}`);
    if (uploaded) sections.push(`### 画图上传世界书\n${uploaded}`);
    return sections.join('\n\n').trim();
}

function buildSessionLimitsLine(maxImages, maxCharactersPerImage, insertPointCount, maxPlanImages, easterEgg = false) {
    const imageLimit = Number(maxImages) > 0 ? Math.floor(Number(maxImages)) : 0;
    const characterLimit = Number(maxCharactersPerImage) > 0
        ? Math.floor(Number(maxCharactersPerImage))
        : 0;
    const clauses = [];
    if (insertPointCount > 0) clauses.push(`本次正文共有 ${insertPointCount} 个可用插图点，编号范围为 1～${insertPointCount}`);
    if (imageLimit) {
        clauses.push(easterEgg
            ? `images 必须恰好包含 ${imageLimit} 项（正文插图 ${imageLimit - 1} 张 + 彩蛋 1 张，彩蛋固定为数组最后一项）`
            : `images 必须恰好包含 ${imageLimit} 项`);
    } else if (maxPlanImages > 0) {
        clauses.push(easterEgg
            ? `images 最多包含 ${maxPlanImages} 项（若提交彩蛋，彩蛋固定为数组最后一项）`
            : `images 最多包含 ${maxPlanImages} 项`);
    }
    if (characterLimit) clauses.push(`每项 characters 最多 ${characterLimit} 人`);
    return clauses.length ? `本次提交数量约束：${clauses.join('；')}。` : '';
}

function resolveRequestedMaxImages(maxImages) {
    const requested = Number(maxImages) > 0 ? Math.floor(Number(maxImages)) : 0;
    return Math.max(0, requested);
}

function resolveEffectiveMaxCharacters(requestedLimit, absoluteLimit) {
    const requested = Number(requestedLimit) > 0 ? Math.floor(Number(requestedLimit)) : 0;
    const absolute = Number(absoluteLimit) > 0 ? Math.floor(Number(absoluteLimit)) : 0;
    if (!absolute) return requested;
    return requested ? Math.min(requested, absolute) : absolute;
}

async function resolveExpansionRuntime(expansionOptions = {}) {
    try {
        return expansionOptions.runtime || await loadScenePromptRuntime();
    } catch (error) {
        throw wrapPromptExpansionError(error);
    }
}

async function buildScenePlannerRequest(options = {}) {
    const {
        messageText,
        sceneSource: providedSceneSource,
        presentCharacters = [],
        useWorldInfo = false,
        customPrompts = null,
        promptDefaults = EMPTY_PROMPT_CONFIG,
        worldbookEntries = null,
        maxImages = 0,
        maxPlanImages = 0,
        maxCharactersPerImage = 0,
        absoluteMaxCharactersPerImage = 0,
        modelGuide = null,
        plannerProfile = null,
        continuityText = '',
        easterEgg = false,
    } = options;
    const easterEggOn = easterEgg === true;
    const profile = normalizeScenePlannerProfile(plannerProfile);
    const centerMode = profile.promptStyle === 'natural' ? 'none' : profile.centerMode === 'normalized' ? 'normalized' : 'grid';
    const sceneSource = providedSceneSource || createSceneSource(messageText);
    if (!String(sceneSource.content || '').trim()) {
        throw new ScenePlannerError('消息内容为空。', 'EMPTY_MESSAGE');
    }
    const insertPointCount = Array.isArray(sceneSource.points) ? sceneSource.points.length : 0;
    if (!insertPointCount) {
        throw new ScenePlannerError('正文中没有可用的插图位置。', 'NO_INSERT_POINTS');
    }
    const requestedMaxImages = resolveRequestedMaxImages(maxImages);
    // 彩蛋在用户要求的张数之外额外加一张；总张数（含彩蛋）一并受后台单批容量约束。
    const effectiveMaxImages = requestedMaxImages + (easterEggOn && requestedMaxImages > 0 ? 1 : 0);
    const requestedPlanCapacity = resolveRequestedMaxImages(maxPlanImages);
    if (requestedPlanCapacity && effectiveMaxImages > requestedPlanCapacity) {
        throw new ScenePlannerError(
            `后台画图单批最多支持 ${requestedPlanCapacity} 张${easterEggOn ? '（已含彩蛋 1 张）' : ''}；请把本次图片数调低后重试。`,
            'IMAGE_LIMIT_EXCEEDED',
        );
    }
    // 未指定张数时彩蛋占用自由规划预算的一部分（总项数仍受容量约束，末项为彩蛋）
    const effectiveMaxPlanImages = effectiveMaxImages || requestedPlanCapacity;
    const effectiveMaxCharactersPerImage = resolveEffectiveMaxCharacters(
        maxCharactersPerImage,
        absoluteMaxCharactersPerImage,
    );
    const promptConfig = getEffectivePromptConfig(customPrompts, promptDefaults);
    const fieldDescriptions = parseFieldDescriptions(promptConfig.fieldDescriptions);
    // A template preview neither executes host macros nor initializes user tools.
    const preview = options.preview === true;
    const runtime = preview ? {} : await resolveExpansionRuntime(options.expansionOptions);
    const slots = createPromptSlots(['worldInfo', 'characterInfo', 'continuity', 'lastMessage']);

    try {
        // Every dynamic value is expanded exactly once, then spliced literally into the
        // already-expanded template. Narrative text never passes through a macro pass twice
        // and never acts as a `String.replace` replacement string. The numbered content is
        // expanded as a whole so every model-visible macro resolves before placement numbering
        // is locked, while the placement map stays anchored to the unexpanded source snapshot.
        const expandedMessageText = await expandScenePromptText(sceneSource.numberedContent, runtime);
        const expandedContent = stripScenePointMarkers(expandedMessageText);
        const nativeWorldInfo = useWorldInfo && !preview
            ? await buildNativeWorldInfoForDraw(expandedContent, presentCharacters, options.worldInfoResolver)
            : '';
        const expandedWorldInfo = await expandScenePromptText(
            combineWorldInfoEntries({
                uploadedEntries: worldbookEntries,
                nativeEntries: nativeWorldInfo,
            }),
            runtime,
        );
        const continuityBlock = String(continuityText || '').trim();
        const expandedCharacterInfo = await expandScenePromptText(
            buildCharacterInfoForLLM(presentCharacters, { hasContinuity: Boolean(continuityBlock), includeExclusions: profile.promptStyle === 'natural' }),
            runtime,
        );
        const expandedContinuity = continuityBlock
            ? await expandScenePromptText(continuityBlock, runtime)
            : '';
        const tagGuide = typeof modelGuide === 'string'
            ? modelGuide
            : getEffectiveTagGuide(promptConfig.tagGuideContent);

        // Existing layout data still owns custom messages and the order inside each document.
        const { layout } = normalizeLayout(customPrompts?.layout);
        // 后台只捕获源码；工具初始化由实际执行任务的沙盒负责。
        const customToolSources = options.executionTarget === 'server' ? snapshotCustomToolSources(layout) : [];
        const customTools = options.executionTarget === 'server' || preview ? []
            : await resolveCustomToolDefinitions(layout, options.customToolHost, { signal: options.signal });
        const plan = planScenePlannerMessages({
            layout,
            builtinTexts: {
                opening: promptConfig.topSystem,
                frame: buildScenePlannerFrameText(profile),
                guide: buildScenePlannerGuideSection(tagGuide, profile),
                rules: [
                    buildScenePlannerRulesSection(promptConfig.sceneRules),
                    easterEggOn
                        ? buildEasterEggSection(Array.isArray(easterEggHistory)
                            ? easterEggHistory.filter(t => typeof t === 'string' && t.trim()).slice(0, 10)
                            : [])
                        : '',
                ].filter(Boolean).join('\n\n'),
                worldInfo: buildScenePlannerWorldInfoBlock(slots.worldInfo),
                // 无锚点时槽位传空串，{{continuity}} 行整体移除，请求结构与上游完全一致。
                content: buildScenePlannerContentBlock(slots.characterInfo, slots.lastMessage, continuityBlock ? slots.continuity : ''),
                limits: buildSessionLimitsLine(
                    effectiveMaxImages,
                    effectiveMaxCharactersPerImage,
                    insertPointCount,
                    effectiveMaxPlanImages,
                    easterEggOn,
                ),
            },
        });

        // 槽位值是叙事文本，不能带工具说明标记，否则适配器会把协议文本塞进用户消息。
        const withoutMarker = (text) => String(text ?? '').split(TOOL_PROTOCOL_MARKER).join('');
        const slotValues = {
            [slots.worldInfo]: withoutMarker(expandedWorldInfo),
            [slots.characterInfo]: withoutMarker(expandedCharacterInfo),
            [slots.continuity]: withoutMarker(expandedContinuity),
            [slots.lastMessage]: withoutMarker(expandedMessageText),
        };
        // Expand documents at their original layout positions, then insert narrative slots
        // literally. Moving data to descriptions must not reorder stateful macro evaluation.
        const documents = {};
        const documentByStage = new Map(plan.documents.map(item => [item.kind, item]));
        const messages = [];
        for (const item of plan.templates) {
            const document = item.role === 'tool' ? documentByStage.get(item.stageId) : null;
            if (document) {
                for (const block of document.blocks) {
                    documents[block.id] = applyPromptSlots(
                        await expandScenePromptText(block.template, runtime), slotValues,
                    ).trim();
                }
            }
            const expanded = applyPromptSlots(
                await expandScenePromptText(item.template, runtime),
                slotValues,
            ).trim();
            if (!expanded && item.role !== 'tool') continue;
            messages.push(renderScenePlannerMessage(item, expanded));
        }
        const handoffTools = createScenePlannerHandoffTools({ documents });
        const prompt = { systemPrompt: String(options.systemInstruction || ''), messages };
        const readyMessages = stripToolProtocolMarker(markToolProtocolMessages(messages));
        if (!preview) await emitScenePromptReady(runtime, readyMessages);
        return {
            prompt,
            handoffTools,
            tool: createSubmitScenePlanTool({
                maxImages: effectiveMaxImages,
                maxPlanImages: effectiveMaxPlanImages,
                maxCharactersPerImage: effectiveMaxCharactersPerImage,
                insertPointCount: sceneSource.points.length,
                easterEgg: easterEggOn,
                profile,
                descriptions: fieldDescriptions,
            }),
            validationContext: {
                sceneSource,
                effectiveMaxImages,
                maxPlanImages: effectiveMaxPlanImages,
                effectiveMaxCharactersPerImage,
                centerMode,
                ...(profile.promptStyle === 'natural' ? { promptStyle: 'natural' } : {}),
                easterEgg: easterEggOn,
            },
            customTools,
            customToolSources,
        };
    } catch (error) {
        if (error instanceof ScenePlannerError) throw error;
        if (error?.name === 'AbortError') throw error;
        throw wrapPromptExpansionError(error);
    }
}

export async function buildScenePlannerTask(options = {}) {
    const request = await buildScenePlannerRequest(options);
    return createPreparedScenePlannerTask({
        version: 1,
        planner: {
            prompt: request.prompt,
            tool: request.tool,
            handoffTools: request.handoffTools,
            validationContext: request.validationContext,
            presentCharacters: Array.isArray(options.presentCharacters) ? options.presentCharacters : [],
            ...(request.customTools.length ? { customTools: request.customTools } : {}),
            ...(request.customToolSources.length ? { customToolSources: request.customToolSources } : {}),
        },
        agent: { channel: '', providerConfig: null },
    });
}

export async function prepareScenePlannerInput(options = {}) {
    const diagnostic = options.diagnostic;
    let request;
    try {
        request = await buildScenePlannerRequest(options);
    } catch (error) {
        options.customToolHost?.dispose?.();
        diagnostic?.fail(error, { stage: 'prompt' });
        throw error;
    }
    // 快照准备完成后释放浏览器宿主；浏览器连续执行的调用方自行保留。
    if (options.keepCustomToolHost !== true) options.customToolHost?.dispose?.();

    let providerConfig = options.agentOptions?.providerConfig || null;
    if (!providerConfig && !options.agentCaller) {
        try {
            ({ providerConfig } = await resolveDrawAgentProviderConfig({
                timeout: options.timeout,
                ...(options.agentOptions || {}),
            }));
        } catch (error) {
            diagnostic?.fail(error, { stage: 'config' });
            throw error;
        }
    }

    const refine = normalizeScenePlanRefine(options.refine);
    return createSerializableSnapshot({
        version: 1,
        planner: {
            prompt: request.prompt,
            tool: request.tool,
            handoffTools: request.handoffTools,
            validationContext: request.validationContext,
            presentCharacters: Array.isArray(options.presentCharacters) ? options.presentCharacters : [],
            ...(request.customTools.length ? { customTools: request.customTools } : {}),
            ...(request.customToolSources.length ? { customToolSources: request.customToolSources } : {}),
            // 重试设置随快照冻结：后台 Draw Run 只能读到这里，与浏览器流程行为一致。
            ...(options.plannerRetry ? { retry: normalizePlannerRetry(options.plannerRetry) } : {}),
            // 规划解析完之后的收尾设置（补没写的衣着、去重）：随快照冻结，后台 Draw Run 也按它做。
            ...(refine ? { refine } : {}),
        },
        agent: {
            channel: String(providerConfig?.provider || ''),
            providerConfig,
        },
    });
}

export async function generateAndParseScenePlan(options = {}) {
    const diagnostic = options.diagnostic
        || beginDrawScenePlannerDiagnostic({}, options.onDiagnosticUpdate);
    try {
        const prepared = await prepareScenePlannerInput({ ...options, diagnostic, keepCustomToolHost: true });
        return await executePreparedScenePlanner(prepared, {
            customToolHost: options.customToolHost,
            timeout: options.timeout,
            signal: options.signal,
            diagnostic,
            onDiagnosticUpdate: options.onDiagnosticUpdate,
            onAgentRequest: options.onAgentRequest,
            agentCaller: options.agentCaller || callDrawScenePlannerAgent,
            agentOptions: options.agentOptions,
            agentCore: options.agentCore,
            logger: options.logger || xbLog,
            ...(Object.hasOwn(options, 'hostClient') ? { hostClient: options.hostClient } : {}),
        });
    } finally {
        options.customToolHost?.dispose?.();
    }
}
