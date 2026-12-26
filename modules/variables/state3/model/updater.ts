import { TOOL_ARGUMENTS_INVALID } from '../../../agent-core/runtime/tool-arguments.js';
import type { PublicAgentSession, AgentChatResult } from '../../../agent-core/public-api.js';
import { correctionTask } from '../../updater/correction.js';
import { rejectedSubmission, revise, revisionTask, type Draft } from './revision.js';
import { handoffReceipt } from '../../updater/handoff.js';
import type { Diagnostic, Failure, Result, RunOptions, UpdateStage, Json, JsonObject, Success } from '../types.js';
import { createUpdateRetries, type RetryProgress } from './retry.js';
import type { SettlementService } from '../runtime/service.js';
import { state3Context as getContext, latestUserIndex, type createHostAdapter } from '../runtime/host.js';
import { exposeVariableReads } from '../../var-commands.js';
import { captureContext } from '../../shared/context-capture.js';
import { passageText } from '../../shared/passage.js';
import { buildUpdateTask } from './prompts.js';
import { SUBMIT_TOOL, checkOperands, needsModel } from './tools.js';
import { variableModel } from '../../shared/model-selection.js';
import { reject, diagnostic } from '../engine/diagnostics.js';
import { diagnosticFacts } from '../engine/diagnostic-facts.js';
import { modelSource } from '../definition/stages.js';
import { compileDefinition } from '../definition/compile.js';
import { digest } from '../definition/digest.js';
import { beforeFloorOutcome } from '../runtime/before-result.js';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import { activeTools, TOOL_CALL_LIMIT } from '../extensions/definition.js';
import type { ObserveUpdate, AttemptPhase } from '../runtime/failure-record.js';

export interface Submission { state: unknown[]; findings?: string; noChangeReason?: string; local?: boolean }
export interface Review {
    request: string;
    confirm(preview: Success, findings: string, signal: AbortSignal, hasProposal: boolean): Promise<boolean>;
}

function writeArguments(response: AgentChatResult) {
    if (response.truncated || response.completion !== 'complete') {reject('model-submission', { reason: 'truncated', completion: response.completion, truncated: response.truncated, response: response.text });}
    if (!response.toolCalls?.length && !response.text?.trim()) {reject('model-submission', { reason: 'empty-response' });}
    const calls = (response.toolCalls ?? []).filter(call => !handoffReceipt(call.name));
    if (calls.length !== 1 || calls[0].name !== SUBMIT_TOOL) {reject('model-submission', {
        reason: !calls.length && response.toolCalls?.length ? 'repeated-handoff' : 'missing-write' });}
    return calls[0].arguments;
}

function parseWrite(args: Record<string, unknown>, draft: Draft | undefined, review: boolean): Submission {
    const allowed = review ? ['findings', 'state'] : ['state', 'noChangeReason'];
    if (draft) {allowed.push('patch');}
    if (!Array.isArray(args?.state) || Object.keys(args).some(key => !allowed.includes(key))
        || (Object.hasOwn(args, 'noChangeReason') && typeof args.noChangeReason !== 'string')) {
        reject('model-submission', { reason: 'invalid-shape', actual: args, allowed });
    }
    const state = draft && Object.hasOwn(args, 'patch') ? revise(draft, args.patch as JsonObject, args.state) : args.state;
    return review ? { findings: typeof args.findings === 'string' ? args.findings.trim() : undefined, state }
        : { state, noChangeReason: typeof args.noChangeReason === 'string' ? args.noChangeReason.trim() : undefined };
}

function correctionGuidance(issue: Diagnostic) {
    if (issue.reason === 'invalid-json') {
        return [
            'The previous write failed JSON parsing before any rules ran. errors[0].arguments is the malformed text.',
            'Rebuild the full argument object as valid JSON. Check quoting, escapes, commas and matching brackets around the zero-based syntax.offset.',
            issue.syntax?.field === 'input_json' && 'The error is inside input_json. Serialize the corrected object once as the string value of that field.',
            issue.syntax?.repeat && 'This syntax error recurred. Reconstruct the affected value from the task before serializing it.',
        ].filter(Boolean).join(' ');
    }
    if (issue.reason === 'missing-findings') {return 'Include your comparison in findings before state, even when no correction is needed.';}
    if (issue.reason === 'repeated-handoff') {return 'The four handoff steps are complete. Submit write now.';}
    if (issue.reason === 'missing-no-change-reason') {return 'Recheck all events and update conditions. If nothing changes, explain why in noChangeReason.';}
    if (issue.reason === 'invalid-arguments') {return 'The tool arguments could not be decoded or validated. Recreate the full submission using the declared tool format.';}
    return 'Recheck the submission against the original task, including costs and effects already handled by actions.';
}

// The Agent API has already redacted credentials. Keep provider diagnostics as a
// cause, never as settlement codes: a provider may use a code like "constraint".
async function modelRequest<T>(request: () => Promise<T>): Promise<T> {
    try { return await request(); }
    catch (error) { reject('model-request', { cause: diagnostic(error) }); }
}

function correctionErrors(result: Failure): unknown[] {
    const project = (issue: Diagnostic) => {
        const { actionTitle: _title, operation: _operation, origin: _origin, blame: _blame, ...detail } = diagnosticFacts(issue);
        return detail;
    };
    if (!result.items) {return result.diagnostics.map(project);}
    const diagnostics = result.diagnostics.filter(issue => issue.operation === undefined).map(project);
    return [{ items: result.items.map(({ item, status, diagnostics }, index) => ({ index, item, status,
        ...(diagnostics ? { diagnostics: diagnostics.map(project) } : {}) })),
    ...(diagnostics.length ? { diagnostics } : {}) }];
}

type Origin = 'manual' | 'reply' | 'turn' | 'review';
interface UpdateTask {
    origin: Origin; index?: number; stage: UpdateStage;
    controller: AbortController; finished: Promise<void>; published: boolean;
}

export function createState3Updater({ service, adapter, available, idle, changed, rewound, track, sent, observe }: { service: SettlementService; adapter: ReturnType<typeof createHostAdapter>; available(capturing?: boolean): void; changed?(): void; rewound?(): Promise<void>;
    observe?: ObserveUpdate;
    idle?(chatId: string, signal: AbortSignal): Promise<boolean>;
    sent?(index: number, requests: number, corrections: number): void;
    track?(index: number, stage: UpdateStage, phase: string, progress?: RetryProgress, issue?: Diagnostic, submission?: Submission): void }) {
    let active: UpdateTask | undefined, phase = 'ready';
    // An interrupted calculation keeps its current run, including already acquired
    // facts. Cancel, context changes and a new update release this in-memory slot.
    type Staged = Awaited<ReturnType<SettlementService['stage']>>;
    let pending: { submission: Submission; stage: UpdateStage; index: number; inputDigest: string; staged: Staged; requests: number } | undefined;
    const correctable = (result: Result) => !result.ok && result.diagnostics.length > 0 && result.diagnostics.every(issue => {
        if (issue.blame !== undefined) {return issue.blame === 'input';}
        return [
            'model-submission', 'input-shape', 'input-number', 'path', 'missing-parent', 'array-index', 'action-missing', 'action-parameters',
            'action-precondition', 'direct-other-stage', 'action-other-stage', 'direct-not-allowed', 'derived-write',
            'increment-target', 'increment-overflow',
        ].includes(issue.code);
    });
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
    const setPhase = (value: string, retry?: RetryProgress, issue?: Diagnostic) => {
        phase = value; progress = retry;
        if (active?.index !== undefined && active.origin !== 'review') {track?.(active.index, active.stage, phase, progress, issue);}
        changed?.();
    };
    const cancel = () => { pending = undefined; active?.controller.abort(); };
    const usesModel = (stage: UpdateStage) => needsModel(compileDefinition(adapter.bundle()), stage);
    const published = () => {if (active) {active.published = true;}};
    function generationStarted(continuing: boolean, resumeIndex?: number) {
        if (!continuing && pending?.index !== resumeIndex) {pending = undefined;}
        if (!active || active.published) {return;}
        if (active.origin === 'review' || !continuing && active.origin === 'turn') {active.controller.abort();}
    }
    async function prepare(stage: UpdateStage, index?: number, signal?: AbortSignal, origin?: Origin, review?: Review) {
        const queued = origin === 'reply', preview = !origin, manual = origin === 'manual';
        if (!manual) {available(queued);}
        const staged = await service.modelStage({ index, signal }, { queuedReply: queued, onScript: setPhase,
            forModel: preview && !review, review: !!review, onPublished: preview ? undefined : published });
        const ctx = getContext(), message = ctx.chat[staged.target.floor];
        if (!message || Boolean(message.is_user) !== (stage === 'before') || message.is_system || !message.mes?.trim()) {reject('target-missing');}
        const snapshot = adapter.capture(staged.target.floor);
        const compiled = service.compiled(staged);
        if (!compiled.definition.updates.includes(stage)) {reject('stage-disabled', { stage });}
        const inputDigest = digest(message.mes);
        const userIndex = latestUserIndex(ctx.chat, staged.target.floor);
        const prior = stage === 'after' ? beforeFloorOutcome(snapshot, userIndex) : undefined;
        const preceding = prior ? { beforeUpdate: prior } : {};
        if (!preview && !review && !needsModel(compiled, stage)) {return { staged, inputDigest };}
        const material = review && staged.reviewEntries ? { request: review.request, entries: staged.reviewEntries } : undefined;
        const build = (context: object) => buildUpdateTask(compiled, staged.snapshot, { ...context, ...preceding }, stage, material);
        const reservation = build({ target: staged.target, messages: [] });
        // A new turn can briefly own Generate while it hands off to us. Only
        // repeat the unpaid capture, never the rewind, scripts or model call.
        const capture = () => {
            available(queued || manual);
            return captureContext(ctx, { ...staged.target, message, throughFloor: queued || manual }, reservation,
                passageText, signal, () => exposeVariableReads(staged.snapshot, staged.roots));
        };
        for (;;) {
            let context;
            try {context = await capture();}
            catch (error) {
                if (!manual || !idle || !signal || diagnostic(error).code !== 'context-busy') {throw error;}
                signal.throwIfAborted();
                setPhase('interrupted');
                if (!await idle(ctx.chatId, signal)) {reject('stale-target');}
                signal.throwIfAborted(); staged.assertCurrent(); adapter.assertMutable(snapshot);
                setPhase('capturing');
                continue;
            }
            staged.assertCurrent();
            if (!adapter.isCurrent(snapshot)) {reject('stale-target');}
            return { staged, inputDigest, task: build(context) };
        }
    }
    return {
        cancel, generationStarted, usesModel,
        cancelTask(index: number) {
            if (active?.index === index && active.origin !== 'reply') {active.controller.abort();}
        },
        released: () => active?.finished,
        settling: (index: number) => active?.index === index && active.origin !== 'review' || retryIndex() === index,
        status: () => ({ phase, progress, stage: active?.stage, busy: !!active, index: active?.index, retryIndex: retryIndex() }),
        async previewRequest({ signal, stage = 'after', index }: RunOptions & { index?: number } = {}) {
            if (stage === 'before' && index === undefined) {index = latestUserIndex(getContext().chat);}
            const { modelId } = await variableModel('variables3');
            const { task: request } = await prepare(stage, index, signal);
            if (!request) {reject('stage-disabled');}
            const wireTools = await window.xiaobaixAgent?.previewWireTools?.(request, { modelId, signal });
            const { simpleNative: _simpleNative, ...task } = request;
            return { ...task, ...(wireTools ? { wireTools } : {}) };
        },
        async update({ stage = 'after', index, signal: outerSignal, origin = 'manual', intent = 'settle', review, owner: bound, localOnly }: RunOptions & {
            localOnly?: boolean;
            owner?: ReturnType<typeof adapter.capture>;
            index?: number; origin?: Exclude<Origin, 'review'>; intent?: 'settle' | 'continue'; review?: Review;
        } = {}): Promise<Result> {
            if (active) {reject('commit-busy');}
            let release!: () => void;
            const finished = new Promise<void>(resolve => {release = resolve;});
            const own: UpdateTask = { origin: review ? 'review' : origin, controller: new AbortController(), index, stage, finished, published: false };
            active = own;
            const queued = own.origin === 'reply';
            const signal = mergeAbortSignals(own.controller.signal, outerSignal)!;
            const retries = createUpdateRetries(signal, setPhase, (requests, corrections) => {
                if (!review && own.index !== undefined && !signal.aborted) {sent?.(own.index, requests, corrections);}
            });
            let session: PublicAgentSession | undefined;
            let api: string | undefined;
            let details: ((result: Result) => Result) = result => result;
            try {
                available(queued);
                const target = index ?? (stage === 'before' ? latestUserIndex(getContext().chat) : adapter.capture().index);
                own.index = target;
                setPhase('preparing');
                const message = getContext().chat[target];
                if (!message || Boolean(message.is_user) !== (stage === 'before') || message.is_system || !message.mes?.trim()) {reject('target-missing');}
                const owner = bound ?? adapter.capture(target, [], !review && intent === 'settle' ? 'replace' : undefined);
                if (bound && !adapter.isCurrent(owner)) {reject('stale-target');}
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
                if (review && (stage !== 'after' || retryIndex() !== undefined)) {reject('commit-busy');}
                const retry = !review && intent !== 'continue' && retryIndex() === target && pending?.stage === stage ? pending : undefined;
                if (localOnly && !retry && usesModel(stage)) {reject('stale-target');}
                pending = undefined;
                if (!retry) {
                    const scope = review ? 'append' : service.updateScope(owner.records, target, intent);
                    if (scope !== 'append') {
                        setPhase('rewinding');
                        const rolledBack = await confirmSave(await service.rollback({ index: target, signal }, { queuedReply: queued, scope, plan: owner.rollback }));
                        if (rolledBack.committed) {
                            track?.(target, stage, 'rewound');
                            await rewound?.();
                        }
                        if (rolledBack.saved === false) {setPhase('unsaved'); return rolledBack;}
                    }
                    signal.throwIfAborted(); setPhase('capturing');
                }
                if (getContext().chat[target] !== message || owner.sameVersion && !owner.sameVersion()) {reject('stale-target');}
                const submitted = (submission: Submission) => {
                    if (!review) {track?.(target, stage, submission.local ? 'local' : 'submitted', undefined, undefined, submission);}
                };
                let point: AttemptPhase = 'submission';
                const checked = (result: Result) => {
                    if (!review && !result.ok && !signal.aborted) {observe?.(target, { point, result });}
                    return result;
                };
                const isRefusal = (result: Failure) => stage === 'before' && result.diagnostics.length > 0
                    && result.diagnostics.every(issue => issue.code === 'action-precondition');
                const complete = async (result: Result, { staged, inputDigest }: { staged: Staged; inputDigest: string }) => {
                    // No correction remains on a local retry. A gameplay refusal
                    // still belongs to the USER receipt and can continue prose.
                    if (!result.ok && isRefusal(result)) {
                        signal.throwIfAborted(); setPhase('saving');
                        const recorded = await confirmSave(await staged.recordBefore({ inputDigest, outcome: 'rejected', diagnostics: result.diagnostics }));
                        if (result.extensions) {recorded.extensions = result.extensions;}
                        result = recorded;
                    }
                    setPhase(result.ok ? result.saved === false ? 'unsaved' : 'success' : 'failed');
                    return details(result);
                };
                const finish = async (staged: Staged, submission: Submission, inputDigest: string): Promise<Result> => {
                    const input = submission.state;
                    const assertReviewed = () => {
                        signal.throwIfAborted(); staged.assertCurrent();
                        if (digest(message.mes) !== inputDigest) {reject('stale-target');}
                    };
                    if (review && !input.length) {
                        assertReviewed();
                        const unchanged: Success = { ok: true, committed: false, state: staged.snapshot, changes: [], actions: [], provenance: [], diagnostics: [] };
                        await review.confirm(unchanged, submission.findings!, signal, false);
                        return unchanged;
                    }
                    const preparation = await staged.prepare(input, stage, signal, checkOperands);
                    if (!preparation.ok) {
                        point = 'items' in preparation ? 'input' : 'prepare';
                        return preparation;
                    }
                    point = 'settlement';
                    let preview: Result;
                    setPhase('calculating');
                    for (let execution = 1; ; execution++) {
                        signal.throwIfAborted();
                        preview = await staged.run(input, { preview: true, stage, signal, prepared: preparation.prepared });
                        signal.throwIfAborted(); staged.assertCurrent();
                        if (!retries.environmentFailure(preview) || !retries.calculate(execution, preview.diagnostics[0])) {break;}
                    }
                    if (retries.environmentFailure(preview)) {
                        if (!review) {pending = { submission: structuredClone(submission), stage, index: target, inputDigest, staged,
                            requests: retry?.requests ?? retries.sends };}
                        return preview;
                    }
                    if (!preview.ok) {return preview;}
                    point = 'submission';
                    if (!review && input.length && !preview.actions.length && !preview.provenance.length && !preview.changes.length
                        && !submission.noChangeReason) {reject('model-submission', { reason: 'missing-no-change-reason' });}
                    if (review) {
                        assertReviewed();
                        // An action can have a zero net delta and still own committed effects.
                        setPhase('confirming');
                        const confirmed = await review.confirm(preview, submission.findings!, signal, true);
                        signal.throwIfAborted();
                        if (!confirmed) {return preview;}
                        assertReviewed(); available();
                    }
                    setPhase('saving');
                    point = 'publish';
                    const result = await staged.run(input, { preview: false, source: modelSource(stage), stage, signal,
                        ...(stage === 'before' ? { beforeUpdate: { inputDigest, outcome: 'applied' as const, diagnostics: [] } } : {}) });
                    return result.ok ? confirmSave(result) : result;
                };
                if (retry) {
                    const staged = retry.staged;
                    observe?.(target, { staged });
                    submitted(retry.submission);
                    const result = checked(await finish(staged, retry.submission, retry.inputDigest));
                    if (result.extensions) {result.extensions.modelRequests = retry.requests;}
                    return await complete(result, retry);
                }
                const prepared = await prepare(stage, target, signal, own.origin, review);
                if (!review) {observe?.(target, { staged: prepared.staged });}
                if (!prepared.task) {
                    const submission = { state: [], local: true };
                    submitted(submission);
                    return await complete(checked(await finish(prepared.staged, submission, prepared.inputDigest)), prepared);
                }
                // A local retry must never fall through to a paid session if its input expired.
                if (localOnly) {reject('stale-target');}
                if (!window.xiaobaixAgent?.openSession) {reject('agent-unavailable');}
                const { modelId, label } = await variableModel('variables3');
                api = label;
                session = await modelRequest(() => window.xiaobaixAgent!.openSession({ modelId, signal }));
                let base = prepared.task, task = base;
                let draft: Draft | undefined, draftNumber = 0;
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
                        // A lookup belongs to the request that prompted it. Carry its
                        // full exchange forward, but not that draft's patch schema.
                        base = { ...base, messages: task.messages };
                        setPhase('requesting');
                        continue;
                    }
                    let preview: Result, submission: Submission | undefined;
                    point = 'submission';
                    const rejected = !response ? retries.rejectedCall : undefined;
                    const previous = draft;
                    draft = undefined;
                    const decoded = rejected && 'args' in rejected ? rejected : undefined;
                    let validate = decoded?.validate;
                    // Parser messages can quote private values. Both the message
                    // and the original text belong only to the next correction.
                    let invalid: { arguments: string; cause: { errorName: unknown; message?: string } } | undefined;
                    try {
                        let args: Record<string, unknown>;
                        if (decoded?.name === SUBMIT_TOOL) {args = decoded.args;}
                        else {
                            const raw = response ? writeArguments(response) : rejected?.name === SUBMIT_TOOL ? rejected.malformed?.raw : undefined;
                            if (raw === undefined) {reject('model-submission', { reason: 'invalid-arguments' });}
                            try {args = JSON.parse(raw);}
                            catch (error) {
                                const { errorName, message } = diagnostic(error);
                                invalid = { arguments: raw, cause: { errorName, message } };
                                reject('model-submission', { reason: 'invalid-json', syntax: retries.syntax(raw, rejected?.malformed?.field) });
                            }
                        }
                        submission = parseWrite(args, previous, !!review);
                        // Include decoded writes rejected by the tool schema before calculation.
                        submitted(submission);
                        if (review && !submission.findings) {reject('model-submission', { reason: 'missing-findings' });}
                        if (!review && !submission.state.length && !submission.noChangeReason) {reject('model-submission', { reason: 'missing-no-change-reason' });}
                        if (decoded && !decoded.validate({ ...args, state: [] })) {reject('model-submission', { reason: 'invalid-arguments' });}
                        if (Object.hasOwn(args, 'patch')) {validate ??= previous?.validate;}
                        if (validate && (decoded || !validate(submission))) {
                            const refusal = rejectedSubmission(submission, validate, service.compiled(prepared.staged), stage);
                            point = refusal.point;
                            preview = refusal.result;
                        } else {preview = await finish(prepared.staged, submission, prepared.inputDigest);}
                    } catch (error) { signal.throwIfAborted(); preview = { ok: false, diagnostics: [diagnostic(error)] }; }
                    if (preview.ok) {return await complete(preview, prepared);}
                    checked(preview);
                    const precondition = isRefusal(preview);
                    if (!correctable(preview) || precondition && preconditionRetried || !retries.correct(preview.diagnostics[0])) {
                        return await complete(preview, prepared);
                    }
                    preconditionRetried ||= precondition;
                    const issue = preview.diagnostics[0];
                    const errors = invalid ? [{ ...issue, ...invalid }] : correctionErrors(preview);
                    // Only an invalid edit instruction leaves its target intact.
                    // A decoded replacement or merge owns its explanation errors too.
                    if (previous && !submission && issue.reason === 'invalid-patch') {
                        draft = previous;
                        task = revisionTask(base, draft, !!review, errors);
                    } else if (preview.items?.length) {
                        draft = { id: ++draftNumber, items: preview.items.map(item => item.item), errors, validate };
                        task = revisionTask(base, draft, !!review);
                    } else {
                        const raw = submission ?? (response && !invalid && !Object.hasOwn(issue, 'actual')
                            ? { text: response.text, toolCalls: response.toolCalls, completion: response.completion } : undefined);
                        task = correctionTask(base, raw, errors, 'state', correctionGuidance(issue));
                    }
                }
            } catch (error) {
                setPhase(signal.aborted ? 'cancelled' : 'failed');
                const issue: Diagnostic = signal.aborted ? { code: 'cancelled' } : diagnostic(error);
                // The player may switch APIs before inspecting this attempt.
                if (api && (issue.code === 'model-request' || issue.code === 'model-delivery-unknown')) {issue.api = api;}
                return details({ ok: false, diagnostics: [issue] });
            } finally {
                try {session?.dispose();}
                finally {active = undefined; release(); changed?.();}
            }
        },
    };
}
