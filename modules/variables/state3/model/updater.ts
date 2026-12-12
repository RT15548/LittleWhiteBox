import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';
import type { PublicAgentSession, AgentChatResult } from '../../../agent-core/public-api.js';
import { correctionTask } from '../../updater/correction.js';
import { handoffReceipt } from '../../updater/handoff.js';
import type { Diagnostic, Failure, Result, RunOptions, UpdateStage, Json, Success } from '../types.js';
import { createUpdateRetries, type RetryProgress } from './retry.js';
import type { SettlementService } from '../runtime/service.js';
import { state3Context as getContext, latestUserIndex, type createHostAdapter } from '../runtime/host.js';
import { exposeVariableReads } from '../../var-commands.js';
import { captureContext } from '../../shared/context-capture.js';
import { passageText } from '../../shared/passage.js';
import { buildUpdateTask } from './prompts.js';
import { SUBMIT_TOOL, checkOperands, needsModel } from './tools.js';
import { readSettings } from '../runtime/settings.js';
import { reject, diagnostic } from '../engine/diagnostics.js';
import { modelSource } from '../definition/stages.js';
import { digest } from '../definition/digest.js';
import { beforeFloorOutcome } from '../runtime/before-result.js';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import { activeTools, TOOL_CALL_LIMIT } from '../extensions/definition.js';

export interface Submission { state: unknown[]; noChangeReason?: string; local?: boolean }

export function parseSubmission(response: AgentChatResult): Submission {
    if (response.truncated || response.completion !== 'complete') {reject('model-submission', { reason: 'truncated', completion: response.completion, truncated: response.truncated, response: response.text });}
    if (!response.toolCalls?.length && !response.text?.trim()) {reject('model-submission', { reason: 'empty-response' });}
    const calls = (response.toolCalls ?? []).filter(call => !handoffReceipt(call.name));
    if (calls.length !== 1 || calls[0].name !== SUBMIT_TOOL) {reject('model-submission', {
        reason: !calls.length && response.toolCalls?.length ? 'repeated-handoff' : 'missing-write' });}
    let args;
    try { args = JSON.parse(calls[0].arguments); }
    catch (error) { reject('model-submission', { reason: 'invalid-json', arguments: calls[0].arguments, cause: diagnostic(error) }); }
    const allowed = ['state', 'noChangeReason'];
    if (!Array.isArray(args?.state) || Object.keys(args).some(key => !allowed.includes(key))
        || (Object.hasOwn(args, 'noChangeReason') && typeof args.noChangeReason !== 'string')) {
        reject('model-submission', { reason: 'invalid-shape', actual: args, allowed });
    }
    const noChangeReason = args.noChangeReason?.trim();
    if (!args.state.length && !noChangeReason) {reject('model-submission', { reason: 'missing-no-change-reason' });}
    return { state: args.state, noChangeReason };
}

function correctionGuidance(issue: Diagnostic) {
    if (issue.reason === 'repeated-handoff') {return 'The four handoff steps are complete. Submit write now.';}
    if (issue.reason === 'missing-no-change-reason') {return 'Recheck all events and update conditions. If nothing changes, explain why in noChangeReason.';}
    if (issue.reason === 'invalid-arguments') {return 'The tool arguments could not be decoded or validated. Recreate the full submission using the declared tool format.';}
    return 'Reconsider the whole passage under the card rules, including costs, consequences and effects already handled by actions. Submit the complete result, not just the items that failed.';
}

// The Agent API has already redacted credentials. Keep provider diagnostics as a
// cause, never as settlement codes: a provider may use a code like "constraint".
async function modelRequest<T>(request: () => Promise<T>): Promise<T> {
    try { return await request(); }
    catch (error) { reject('model-request', { cause: diagnostic(error) }); }
}

function correctionErrors(result: Failure): unknown[] {
    const project = (issue: Diagnostic) => {
        const detail = { ...issue }; delete detail.actionTitle; delete detail.operation; return detail;
    };
    if (!result.items) {return result.diagnostics;}
    const diagnostics = result.diagnostics.filter(issue => issue.operation === undefined).map(project);
    return [{ items: result.items.map(({ item, status, diagnostics }) => ({ item, status,
        ...(diagnostics ? { diagnostics: diagnostics.map(project) } : {}) })),
    ...(diagnostics.length ? { diagnostics } : {}) }];
}

export function createState3Updater({ service, adapter, available, changed, rewound, track, sent }: { service: SettlementService; adapter: ReturnType<typeof createHostAdapter>; available(queued?: boolean): void; changed?(): void; rewound?(): Promise<void>;
    sent?(index: number, requests: number, corrections: number): void;
    track?(index: number, stage: UpdateStage, phase: string, progress?: RetryProgress, issue?: Diagnostic, submission?: Submission): void }) {
    let controller: AbortController | undefined, phase = 'ready', activeIndex: number | undefined;
    // An interrupted calculation keeps its current run, including already acquired
    // facts. Cancel, context changes and a new update release this in-memory slot.
    let pending: { submission: Submission; stage: UpdateStage; index: number; inputDigest: string; staged: Awaited<ReturnType<SettlementService['stage']>> } | undefined;
    const environmentFailure = (result: Result) => !result.ok && result.diagnostics.length > 0 && result.diagnostics.every(issue =>
        ['function_startup_failed', 'function_worker_error', 'function_worker_unresponsive', 'function_message_error'].includes(issue.code === 'extension-calculation' ? (issue.cause as Diagnostic).code : issue.code));
    const correctable = (result: Result) => !result.ok && result.diagnostics.every(issue => [
        'model-submission', 'input-shape', 'input-number', 'path', 'missing-parent', 'array-index', 'action-missing', 'action-parameters',
        'action-precondition', 'direct-other-stage', 'action-other-stage', 'direct-not-allowed', 'derived-write', 'state-schema', 'constraint', 'increment-target', 'increment-overflow',
    ].includes(issue.code));
    function retryIndex() {
        if (pending) {
            try { pending.staged.assertCurrent(); }
            catch (error) {
                if (diagnostic(error).code !== 'stale-target') {throw error;}
                pending = undefined;
            }
        }
        return pending?.index;
    }
    let progress: RetryProgress | undefined;
    let activeStage: UpdateStage | undefined;
    const setPhase = (value: string, retry?: RetryProgress, issue?: Diagnostic) => {
        phase = value; progress = retry;
        if (activeIndex !== undefined && activeStage) {track?.(activeIndex, activeStage, phase, progress, issue);}
        changed?.();
    };
    const interrupt = () => { controller?.abort(); };
    const cancel = () => { pending = undefined; interrupt(); };
    async function prepare(stage: UpdateStage, index?: number, signal?: AbortSignal, queued = false, preview = false) {
        available(queued);
        const staged = await service.modelStage(index, signal, queued, setPhase);
        const ctx = getContext(), message = ctx.chat[staged.target.floor];
        if (!message || Boolean(message.is_user) !== (stage === 'before') || message.is_system || !message.mes?.trim()) {reject('target-missing');}
        const snapshot = adapter.capture(staged.target.floor);
        const compiled = service.compiled(staged);
        if (!compiled.definition.updates.includes(stage)) {reject('stage-disabled', { stage });}
        const inputDigest = digest(message.mes);
        const userIndex = latestUserIndex(ctx.chat, staged.target.floor);
        const prior = stage === 'after' ? beforeFloorOutcome(snapshot, userIndex) : undefined;
        const preceding = prior ? { beforeUpdate: prior } : {};
        if (!preview && !needsModel(compiled, stage)) {return { staged, inputDigest };}
        const reservation = buildUpdateTask(compiled, staged.snapshot, { target: staged.target, messages: [], ...preceding }, stage);
        const context = await captureContext(ctx, { ...staged.target, message, throughFloor: queued }, reservation,
            passageText, signal,
            () => exposeVariableReads(staged.snapshot, staged.roots));
        staged.assertCurrent();
        if (!adapter.isCurrent(snapshot)) {reject('stale-target');}
        return { staged, inputDigest, task: buildUpdateTask(compiled, staged.snapshot, { ...context, ...preceding }, stage) };
    }
    return {
        cancel, interrupt,
        status: () => ({ phase, progress, stage: activeStage, busy: Boolean(controller), index: activeIndex, retryIndex: retryIndex() }),
        async previewRequest({ signal, stage = 'after', index }: RunOptions & { index?: number } = {}) {
            if (stage === 'before' && index === undefined) {index = latestUserIndex(getContext().chat);}
            const api = readSettings().source;
            const { task: request } = await prepare(stage, index, signal, false, true);
            if (!request) {reject('stage-disabled');}
            const wireTools = await window.xiaobaixAgent?.previewWireTools?.(request, { api, signal });
            const { simpleNative: _simpleNative, ...task } = request;
            return { ...task, ...(wireTools ? { wireTools } : {}) };
        },
        async update({ stage = 'after', index, signal: outerSignal, queued = false }: RunOptions & { index?: number; queued?: boolean } = {}): Promise<Result> {
            if (controller) {reject('commit-busy');}
            const own = new AbortController(); controller = own; activeIndex = index; activeStage = stage;
            const signal = mergeAbortSignals(own.signal, outerSignal)!;
            const retries = createUpdateRetries(signal, setPhase, (requests, corrections) => {
                if (activeIndex !== undefined && !signal.aborted) {sent?.(activeIndex, requests, corrections);}
            });
            let session: PublicAgentSession | undefined;
            let details: ((result: Result) => Result) = result => result;
            try {
                available(queued);
                const target = index ?? (stage === 'before' ? latestUserIndex(getContext().chat) : adapter.capture().index);
                activeIndex = target;
                setPhase('preparing');
                const message = getContext().chat[target];
                if (!message || Boolean(message.is_user) !== (stage === 'before') || message.is_system || !message.mes?.trim()) {reject('target-missing');}
                const owner = adapter.capture(target);
                adapter.assertMutable(owner, queued);
                const confirmSave = async (result: Success) => {
                    if (result.saved !== false || signal.aborted) {return result;}
                    const published = adapter.capture(target);
                    if (published.message !== message || result.receipt && published.revision !== result.receipt.revision) {return result;}
                    return retries.save(result, async () => {
                        if (!adapter.isCurrent(published)) {reject('stale-target');}
                        await adapter.retrySave();
                    });
                };
                if (!adapter.bundle().definition.updates.includes(stage)) {reject('stage-disabled', { stage });}
                await service.authorize({ signal, stage });
                if (!adapter.isCurrent(owner)) {reject('stale-target');}
                const retry = retryIndex() === target && pending?.stage === stage ? pending : undefined;
                pending = undefined;
                if (!retry) {
                    if (owner.records[target].entries.length) {setPhase('rewinding');}
                    const rolledBack = await confirmSave(await service.rollback({ index: target, signal }, queued));
                    if (rolledBack.committed) {await rewound?.();}
                    if (rolledBack.saved === false) {setPhase('unsaved'); return rolledBack;}
                    signal.throwIfAborted(); setPhase('capturing');
                }
                if (getContext().chat[target] !== message || owner.sameVersion && !owner.sameVersion()) {reject('stale-target');}
                const finish = async (staged: Awaited<ReturnType<SettlementService['stage']>>, submission: Submission, inputDigest: string): Promise<Result> => {
                    const input = submission.state;
                    track?.(target, stage, submission.local ? 'local' : 'submitted', undefined, undefined, submission);
                    const preparation = await staged.prepare(input, stage, signal, checkOperands);
                    if (!preparation.ok) {return preparation;}
                    let preview: Result;
                    setPhase('calculating');
                    for (let execution = 1; ; execution++) {
                        signal.throwIfAborted();
                        preview = await staged.run(input, { preview: true, stage, signal, prepared: preparation.prepared });
                        signal.throwIfAborted(); staged.assertCurrent();
                        if (!environmentFailure(preview) || !retries.calculate(execution, preview.diagnostics[0])) {break;}
                    }
                    if (environmentFailure(preview)) {
                        pending = { submission: structuredClone(submission), stage, index: target, inputDigest, staged };
                        return preview;
                    }
                    if (!preview.ok) {return preview;}
                    if (input.length && !preview.actions.length && !preview.provenance.length && !preview.changes.length
                        && !submission.noChangeReason) {reject('model-submission', { reason: 'missing-no-change-reason' });}
                    setPhase('saving');
                    const result = await staged.run(input, { preview: false, source: modelSource(stage), stage, signal,
                        ...(stage === 'before' ? { beforeUpdate: { inputDigest, outcome: 'applied' as const, diagnostics: [] } } : {}) });
                    return result.ok ? confirmSave(result) : result;
                };
                if (retry) {
                    activeIndex = target;
                    const staged = retry.staged;
                    const result = await finish(staged, retry.submission, retry.inputDigest);
                    setPhase(result.ok ? result.saved === false ? 'unsaved' : 'success' : 'failed');
                    return result;
                }
                const prepared = await prepare(stage, target, signal, queued);
                if (!prepared.task) {
                    const result = await finish(prepared.staged, { state: [], local: true }, prepared.inputDigest);
                    setPhase(result.ok ? result.saved === false ? 'unsaved' : 'success' : 'failed');
                    return result;
                }
                if (!window.xiaobaixAgent?.openSession) {reject('agent-unavailable');}
                session = await modelRequest(() => window.xiaobaixAgent!.openSession({ api: readSettings().source, signal }));
                let base = prepared.task, task = base;
                const customNames = new Set(activeTools(prepared.staged.bundle, stage).map(([name]) => name));
                let toolCalls = 0, preconditionRetried = false;
                const detailed = details = (result: Result): Result => {
                    const calls = result.extensions?.calls || prepared.staged.extensions.calls;
                    if (calls.length || customNames.size) {result.extensions = { calls: structuredClone(calls), modelRequests: retries.sends };}
                    return result;
                };
                setPhase('requesting');
                while (true) {
                    signal.throwIfAborted(); prepared.staged.assertCurrent();
                    let response: AgentChatResult | undefined;
                    try {
                        response = await session.chat(retries.bind({ ...task, signal }));
                        retries.received();
                    } catch (error) {
                        signal.throwIfAborted(); prepared.staged.assertCurrent();
                        if (diagnostic(error).code === TOOL_ARGUMENTS_INVALID) {retries.received();}
                        else {
                            if (await retries.request(error)) {continue;}
                            reject('model-request', { cause: diagnostic(error) });
                        }
                    }
                    prepared.staged.assertCurrent(); signal.throwIfAborted();
                    setPhase('processing');
                    const calls = response?.toolCalls || [];
                    const toolBatch = calls.length > 0 && calls.every(call => customNames.has(call.name) || handoffReceipt(call.name));
                    const customCount = calls.filter(call => customNames.has(call.name)).length;
                    if (response && !response.truncated && response.completion === 'complete' && toolBatch && customCount) {
                        if (toolCalls + customCount > TOOL_CALL_LIMIT) {setPhase('failed'); return detailed({ ok: false, diagnostics: [{ code: 'extension-limit' }] });}
                        task = { ...task, messages: [...task.messages, response.reply] };
                        for (const call of calls) {
                            const receipt = handoffReceipt(call.name);
                            if (receipt) { task.messages.push(session.toolResult(call, receipt)); continue; }
                            toolCalls++;
                            let output: Json;
                            try {
                                const args = JSON.parse(call.arguments) as Json;
                                setPhase('tool');
                                output = await prepared.staged.extensions.tool(call.name, args, stage, signal);
                            } catch (error) {
                                signal.throwIfAborted();
                                const issue = diagnostic(error);
                                if (!['extension-parameters', 'extension-execution'].includes(issue.code) && !(error instanceof SyntaxError)) {
                                    setPhase('failed'); return detailed({ ok: false, diagnostics: [issue] });
                                }
                                output = { ok: false, error: error instanceof SyntaxError ? error.message : JSON.stringify(issue) };
                            }
                            prepared.staged.assertCurrent(); signal.throwIfAborted();
                            task.messages.push(session.toolResult(call, output));
                        }
                        base = { ...base, messages: [...base.messages, ...task.messages.slice(-calls.length - 1)] };
                        setPhase('requesting');
                        continue;
                    }
                    let preview: Result;
                    try {
                        if (!response) {reject('model-submission', { reason: 'invalid-arguments' });}
                        const parsed = parseSubmission(response);
                        preview = await finish(prepared.staged, parsed, prepared.inputDigest);
                    } catch (error) { signal.throwIfAborted(); preview = { ok: false, diagnostics: [diagnostic(error)] }; }
                    if (preview.ok) {
                        setPhase(preview.saved === false ? 'unsaved' : 'success');
                        return detailed(preview);
                    }
                    if (!correctable(preview)) { setPhase('failed'); return detailed(preview); }
                    const precondition = stage === 'before' && preview.diagnostics.every(issue => issue.code === 'action-precondition');
                    const rejectedAction = precondition && preconditionRetried;
                    if (rejectedAction || !retries.correct(preview.diagnostics[0])) {
                        if (rejectedAction) {
                            signal.throwIfAborted(); setPhase('saving');
                            const result = await confirmSave(await prepared.staged.recordBefore({ inputDigest: prepared.inputDigest, outcome: 'rejected', diagnostics: preview.diagnostics }));
                            setPhase(result.saved === false ? 'unsaved' : 'success'); return detailed(result);
                        }
                        setPhase('failed'); return detailed(preview);
                    }
                    preconditionRetried ||= precondition;
                    const issue = preview.diagnostics[0];
                    const raw = response && !preview.items && !Object.hasOwn(issue, 'actual') && !Object.hasOwn(issue, 'arguments')
                        ? { text: response.text, toolCalls: response.toolCalls, completion: response.completion } : undefined;
                    task = correctionTask(base, raw, correctionErrors(preview), 'state', correctionGuidance(issue));
                }
            } catch (error) {
                setPhase(signal.aborted ? 'cancelled' : 'failed');
                return details({ ok: false, diagnostics: [signal.aborted ? { code: 'cancelled' } : diagnostic(error)] });
            } finally { session?.dispose(); controller = undefined; activeIndex = undefined; activeStage = undefined; changed?.(); }
        },
    };
}
