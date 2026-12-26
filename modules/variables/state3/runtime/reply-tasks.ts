import type { ChatMessage, Context } from './host.js';
import type { Bundle, Diagnostic, Failure, Path, Result, Success, UpdateStage } from '../types.js';
import { overlaps } from '../engine/data.js';
import type { RetryProgress } from '../model/retry.js';
import type { Submission } from '../model/updater.js';
import { captureReplyVersion } from '../../shared/reply-version.js';
import { calculationCause, diagnostic } from '../engine/diagnostics.js';
import { digest } from '../definition/digest.js';
import { passageText } from '../../shared/passage.js';
import { stripDrawImageSlots } from '../../../draw/shared/image-marker-syntax.js';
import { attemptCheck, checkedBatch, failureRecord, lastAttempt, shareAttempts, type AttemptCheck, type Basis, type ObserveUpdate } from './failure-record.js';
import { createFailureSlot } from './failure-slot.js';

const storyDigest = (message: ChatMessage) => digest(passageText(stripDrawImageSlots(message.mes)).replace(/\s+/g, ' ').trim());

export interface Step {
    phase: string; at: number; progress?: RetryProgress; issue?: Diagnostic; reason?: string; status?: number;
    request?: number;
    submission?: Submission; check?: AttemptCheck; withdrawn?: boolean; resubmitted?: boolean;
}
export interface Unchanged {
    kind: 'same' | 'offset' | 'corrected' | 'empty';
    paths: Success['provenance'][];
    same: Path[];
}
export interface Timeline {
    steps: Step[];
    stage: UpdateStage;
    finished: boolean;
    failure?: Failure;
    /** A completed before action can be refused without a technical failure. */
    rejection?: Failure;
    unsaved?: Success;
    /** null binds a failed attempt to a floor with no receipts. */
    revision?: number | null;
    rewound?: boolean;
    noChangeReason?: string;
    requests?: number;
    corrections?: number;
    local?: boolean;
    resumed?: boolean;
    archived?: boolean;
    failureId?: string;
    edited?: boolean;
    unchanged?: Unchanged;
}
interface ReplyView extends Timeline {
    story?: string;
    checkedText?: string;
    current: () => boolean;
}
interface Task extends ReplyView {
    basis?: Basis;
    bytes?: number;
    traceBytes?: number;
    intent: 'settle' | 'continue';
    submission?: Submission;
    message: ChatMessage;
    controller: AbortController;
}
interface Generation {
    chat: ChatMessage[]; chatId: string; length: number; type: string; tail?: ChatMessage; text?: string; swipe?: number; versions: number;
    finishedAt?: ChatMessage['gen_finished'];
    // A late host event must not buy the same reply again after its details expire.
    manual?: { message: ChatMessage; current(): boolean; story: string };
}
interface Owner {
    context(): Context;
    bundle(): Bundle;
    floorRevision?(message: ChatMessage): number | null;
    enabled(intent: Task['intent']): boolean;
    busy(): boolean;
    retryIndex(): number | undefined;
    idle(signal: AbortSignal): Promise<boolean>;
    run(index: number, signal: AbortSignal, intent: Task['intent']): Promise<Result>;
    refresh(): void;
    observe(promise: Promise<void>): void;
    captureFailed?(error: unknown): void;
}

function record(task: Timeline, phase: string, progress?: RetryProgress, issue?: Diagnostic) {
    const cause = issue?.code === 'model-request' ? issue.cause as Diagnostic : issue;
    const reason = cause?.code === 'model-submission' && typeof cause.reason === 'string' ? cause.reason : cause?.code;
    task.steps.push({ phase, at: Date.now(), progress, reason, issue: phase === 'correcting' ? issue : undefined,
        status: typeof cause?.status === 'number' ? cause.status : undefined });
}

// Only the final, committed calculation can explain a zero delta. A rejected
// preview or a correction followed by another edit is not the final cause.
function unchanged(result: Success, submission?: Submission): Unchanged | undefined {
    if (!result.committed || result.changes.length || !submission
        || result.receipt?.beforeUpdate && result.receipt.beforeUpdate.outcome !== 'applied') {return;}
    const groups = new Map<string, Success['provenance']>();
    for (const item of result.provenance) {
        const key = JSON.stringify(item.path);
        if (!groups.has(key)) {groups.set(key, []);}
        groups.get(key)!.push(item);
    }
    const paths = [...groups.values()];
    // Only committed items have passed inspectInput. Actions can carry arbitrary
    // annotations, including a field named path, so only use direct operations.
    const same = new Map<string, Path>();
    for (const item of submission.state as { action?: string; path: Path }[]) {
        if (!item.action && !paths.some(group => overlaps(group[0].path, item.path))) {
            same.set(JSON.stringify(item.path), item.path);
        }
    }
    const corrected = paths.some(path => path.at(-1)!.source.kind === 'correct');
    const kind = corrected ? 'corrected' : paths.length ? 'offset' : same.size ? 'same' : 'empty';
    return { kind, paths, same: [...same.values()] };
}

// Older floors get their changes from the chat receipt. Keep only the status
// and edit tracking once the live diagnostics fall outside the recent window.
const RECENT_TASKS = 32;
// Only auxiliary traces and older timelines compete for space. The latest
// failure has one live slot and never needs a file download to inspect it.
export const DIAGNOSTIC_BUDGET = 4 * 1024 * 1024;
const encoder = new TextEncoder();

function briefFailure(failure: Failure): Failure {
    const diagnostics = failure.diagnostics.slice(0, 1).map(({ code, reason, cause, extension, api }) => {
        if (code === 'extension-execution') {return { code, extension };}
        if (code !== 'model-request' && code !== 'model-delivery-unknown') {return { code, reason };}
        const provider = cause as Diagnostic | undefined;
        return { code, api, cause: { code: provider?.code, status: provider?.status } };
    });
    return { ok: false, diagnostics };
}

/** The running update owns its request. Only the next reply needs a waiting slot. */
export function createReplyTasks(owner: Owner) {
    const tasks = new Map<ChatMessage, Task>();
    const failures = createFailureSlot(owner.context, owner.bundle, () => {trim(); owner.refresh();});
    const reduced = new WeakMap<Diagnostic[], Failure>();
    const publicViews = new WeakMap<Failure, Failure>();
    // Manual updates finish before retain(); queued ones finish after it.
    // A captured batch can subsequently lose its trace or be archived.
    function retained(result: Failure): Failure {
        const shared = reduced.get(result.diagnostics) ?? result;
        return reduced.get(shared.diagnostics) ?? shared;
    }
    function publicFailure(result: Failure) {
        const shared = retained(result);
        const cached = publicViews.get(shared);
        if (cached) {return cached;}
        if ((!shared.items && !shared.diagnostics[0]?.syntax) || !failures.owns(shared)) {return shared;}
        // Keep a stable API identity without exposing the replay evidence
        // or permanently pinning a second copy of the submission.
        const view: Failure = { ...shared, get items() {return structuredClone(shared.items);},
            get diagnostics() {return structuredClone(shared.diagnostics);} };
        publicViews.set(shared, view);
        failures.bind(failures.currentId, view);
        return view;
    }
    let history = new WeakMap<ChatMessage, ReplyView>();
    let generation: Generation | undefined, active: Task | undefined, next: Task | undefined;
    let checking: AbortController | undefined;
    const waiting = new Set<() => void>();
    function start(message: ChatMessage, stage: UpdateStage, intent: Task['intent'] = 'settle') {
        const task: Task = { message, stage, intent, current: captureReplyVersion(message), controller: new AbortController(), steps: [], finished: false };
        history.delete(message);
        tasks.delete(message);
        tasks.set(message, task);
        return task;
    }
    function measured(value: unknown) {
        try {return encoder.encode(JSON.stringify(value)).byteLength;}
        catch (error) {owner.captureFailed?.(error); return Infinity;}
    }
    function trim() {
        const completed = [...tasks.values()].filter(task => task.finished && !task.unsaved);
        let remaining = DIAGNOSTIC_BUDGET;
        const pinned = failures.currentId && completed.find(task => task.failureId === failures.currentId);
        if (pinned) {
            // The detached record already pays for submissions and checks. Reserve
            // only timing and non-replayable feedback before considering older floors.
            const timingBytes = () => measured(pinned.steps.map(({ submission: _submission, check: _check, issue: _issue, ...step }) => step));
            let cost = timingBytes();
            if (cost > remaining) {
                // Keep only request markers and borrowed evidence at the boundary.
                pinned.steps = pinned.steps.filter((step, index, steps) => index === 0 || index === steps.length - 1
                    || step.phase === 'sent' || step.submission || step.check || step.issue || step.progress || step.phase === 'resuming');
                cost = timingBytes();
            }
            remaining = Math.max(0, remaining - cost);
            // A raw provider response is deliberately excluded from the export.
            // It still consumes space when retained for the live result dialog.
            const feedback = pinned.failure;
            if (feedback && !feedback.items) {
                const bytes = measured(feedback.diagnostics);
                if (bytes <= remaining) {remaining -= bytes;}
                else {
                    pinned.failure = briefFailure(feedback);
                    reduced.set(feedback.diagnostics, pinned.failure);
                    failures.bind(pinned.failureId, pinned.failure);
                }
            }
            if ((pinned.traceBytes ?? 0) > remaining) {
                pinned.traceBytes = 0;
                if (pinned.failure) {
                    reduced.set(pinned.failure.diagnostics, pinned.failure);
                    failures.bind(pinned.failureId, pinned.failure);
                }
            }
            remaining -= pinned.traceBytes ?? 0;
        }
        for (const [rank, task] of completed.reverse().entries()) {
            if (task === pinned) {continue;}
            task.bytes ??= measured({ steps: task.steps, failure: task.failureId && task.failure?.items ? undefined : task.failure,
                unchanged: task.unchanged, reason: task.noChangeReason }) + (task.traceBytes ?? 0);
            if (rank < RECENT_TASKS && task.bytes <= remaining) {remaining -= task.bytes; continue;}
            const message = task.message;
            const { stage, story, current, revision, requests, corrections, local, resumed, steps, failure, rewound } = task;
            const last = steps.at(-1)!;
            const brief = failure && briefFailure(failure);
            // If a paid submission is still waiting for local recovery, retain
            // its dispatch and receipt times, not the discarded batch itself.
            const markers: Step[] = [{ phase: steps[0].phase, at: steps[0].at }];
            if (requests && failure && owner.context().chat[owner.retryIndex() ?? -1] === message) {
                const sent = steps.findIndex(step => step.phase === 'sent' && step.request === requests);
                if (sent >= 0) {
                    markers.push({ phase: 'sent', at: steps[sent].at, request: requests });
                    const received = steps.slice(sent).find(step => step.phase === 'processing');
                    if (received) {markers.push({ phase: 'processing', at: received.at });}
                }
            }
            markers.push({ phase: last.phase, at: last.at });
            if (failure && brief) {
                reduced.set(failure.diagnostics, brief);
                failures.bind(task.failureId, brief);
            }
            history.set(message, {
                stage, story, current, revision, requests, corrections, local, resumed, rewound, finished: true, archived: true, failureId: task.failureId,
                // A zero delta alone cannot distinguish an empty submission from a rule correction.
                unchanged: task.unchanged && { kind: task.unchanged.kind, paths: [], same: [] },
                steps: markers,
                failure: brief,
            });
            tasks.delete(message);
        }
    }
    function finish(task: Task, result: Result) {
        if (task.finished) {return;}
        task.finished = true;
        const submission = task.submission;
        delete task.submission;
        if (result.ok) {
            task.revision = result.receipt?.revision;
            task.unchanged = unchanged(result, submission);
            if (task.unchanged?.kind === 'same' || task.unchanged?.kind === 'empty') {task.noChangeReason = submission?.noChangeReason;}
            if (result.saved === false) {task.unsaved = result;}
            const failed = result.receipt?.beforeUpdate;
            if (failed?.outcome === 'failed') {record(task, 'failed', undefined, failed.diagnostics[0]);}
            else {record(task, result.saved === false ? 'unsaved' : 'success', undefined, result.persistence);}
        } else {
            // Author-only extension traces include the passage and stage snapshots.
            // The live result owns them; never retain one such copy per floor.
            task.failure = { ok: false, diagnostics: result.diagnostics, items: result.items };
            task.revision = owner.floorRevision?.(task.message);
            record(task, result.diagnostics[0]?.code === 'cancelled' ? 'cancelled' : 'failed', undefined, result.diagnostics[0]);
        }
        const marker = result.ok ? result.receipt?.beforeUpdate : undefined;
        const rejected = marker?.outcome === 'rejected';
        const refusal = rejected ? lastAttempt(task)?.check : undefined;
        const issues = result.ok ? rejected ? refusal?.diagnostics ?? marker.diagnostics : undefined : result.diagnostics;
        const basis = task.basis;
        delete task.basis;
        if (basis && issues?.length && !['cancelled', 'stale-target', 'context-busy'].includes(issues[0].code)
            && tasks.get(task.message) === task && task.current()) {
            try {
                const record = failureRecord(task, basis, issues, rejected);
                const saved = failures.capture(record, task.message, task.current);
                task.failureId = saved.id;
                shareAttempts(task, saved.attempts);
                const batch = checkedBatch(saved.attempts.at(-1));
                if (rejected) {task.rejection = batch;}
                if (!result.ok && batch && (result.items && batch.items || batch.diagnostics[0]?.syntax)) {
                    task.failure = batch;
                    const shared = result.extensions ? { ...batch, extensions: result.extensions } : batch;
                    reduced.set(result.diagnostics, shared);
                    failures.bind(saved.id, shared);
                }
                failures.bind(saved.id, result);
            } catch (error) {
                task.bytes = Infinity;
                owner.captureFailed?.(error);
            }
        }
        if (issues && result.extensions) {task.traceBytes = measured(result.extensions);}
        trim();
    }
    function stop(task: Task, code: string) {
        task.controller.abort();
        finish(task, { ok: false, diagnostics: [{ code }] });
    }
    function prune() {
        failures.prune();
        const chat = new Set(owner.context().chat);
        for (const [message, task] of tasks) {
            if (chat.has(message) && task.current()) {continue;}
            if (!task.finished) {stop(task, 'stale-target');}
            tasks.delete(message);
        }
    }
    function wake() {
        if (active) {return;}
        if (next?.finished) {next = undefined;}
        if (!next) {
            for (const resolve of waiting) {resolve();}
            waiting.clear(); return;
        }
        if (owner.busy()) {return;}
        active = next; next = undefined;
        owner.observe(execute(active));
    }
    async function execute(task: Task) {
        const signal = task.controller.signal;
        try {
            while (!task.finished) {
                record(task, 'waiting'); owner.refresh();
                if (!await owner.idle(signal) || signal.aborted) {stop(task, 'cancelled'); break;}
                const index = owner.context().chat.indexOf(task.message);
                if (index < 0 || !task.current()) {stop(task, 'stale-target'); break;}
                if (!owner.enabled(task.intent)) {stop(task, 'cancelled'); break;}
                const result = await owner.run(index, signal, task.intent);
                if (!result.ok && result.diagnostics[0]?.code === 'context-busy' && !signal.aborted) {
                    record(task, 'interrupted');
                    continue;
                }
                finish(task, result);
            }
        } catch (error) {
            finish(task, { ok: false, diagnostics: [diagnostic(error)] });
        } finally {
            if (active === task) {
                active = undefined;
                try {owner.refresh();} finally {wake();}
            }
        }
    }
    function probe(source?: string) {
        const turn = generation;
        if (!turn || turn.chat !== owner.context().chat || turn.chatId !== owner.context().chatId) {return;}
        if (source === 'command' || source === 'first_message') {return;}
        const { chat, type, tail, length } = turn;
        const from = type === 'normal' ? length : Math.max(0, length - 1);
        for (let i = from; i < chat.length; i++) {
            const message = chat[i];
            const text = message.mes?.trim();
            // ST inserts a streaming placeholder before the first token and
            // emits normal message events for manual /sendas and stream errors.
            if (message.is_user || message.is_system || message.extra?.api === 'manual' || !text || text === '...') {continue;}
            if (message.swipes && message.swipe_id === message.swipes.length) {continue;}
            if (type === 'continue') {
                if (message !== tail || message.gen_finished === turn.finishedAt) {continue;}
                // A stream can refresh its timestamp without appending prose.
                // An image edit later must not reuse that empty completion.
                turn.finishedAt = message.gen_finished;
            }
            if (message === tail) {
                // Aborting an overswipe restores an existing branch, not a new reply.
                if (type === 'swipe') {
                    if ((message.swipe_id ?? 0) < turn.versions) {continue;}
                } else if (message.mes === turn.text || message.swipe_id !== turn.swipe) {continue;}
            }
            generation = undefined;
            checking?.abort(); checking = undefined;
            const intent = type === 'continue' ? 'continue' : 'settle';
            if (!owner.enabled(intent)) {return;}
            const existing = tasks.get(message);
            if (existing && !existing.finished && existing.current()) {return;}
            const manual = turn.manual;
            if (manual?.message === message && manual.current() && manual.story === storyDigest(message)) {return;}
            const task = start(message, 'after', intent);
            record(task, 'received');
            if (active || owner.busy()) {record(task, 'queued');}
            if (next && !next.finished) {stop(next, 'stale-target');}
            next = task;
            wake();
            if (task !== active) {owner.refresh();}
            return;
        }
    }
    function checkIdle() {
        if (!generation || checking) {return;}
        const own = checking = new AbortController();
        owner.observe((async () => {
            // An idle notification can precede the actual reply. Only a valid
            // reply consumes the turn; the next generation replaces it.
            try {if (await owner.idle(own.signal) && !own.signal.aborted) {probe();}}
            finally {if (checking === own) {checking = undefined;}}
        })());
    }
    function cancel(index?: number) {
        if (index === undefined) {generation = undefined; checking?.abort(); checking = undefined;}
        const chat = owner.context().chat;
        if (active && (index === undefined || active.message === chat[index])) {
            // Once published, only the actual save result can close this timeline.
            active.controller.abort();
        }
        if (next && (index === undefined || next.message === chat[index])) {stop(next, 'cancelled');}
        wake();
    }
    const observeUpdate: ObserveUpdate = (index, event) => {
        const task = tasks.get(owner.context().chat[index]);
        if (!task || task.finished) {return;}
        if ('staged' in event) {task.basis = event.staged; return;}
        // Invalid tool arguments have a request but no decoded operation list.
        const step = lastAttempt(task);
        if (step) {step.check = attemptCheck(event.point, event.result);}
    };
    return {
        failures, observeUpdate,
        retained, publicFailure,
        retainedBefore(result: Success) {
            const receipt = result.receipt, outcome = receipt?.beforeUpdate?.outcome;
            if (!result.extensions || !receipt || outcome !== 'failed' && outcome !== 'rejected') {return result;}
            // The saved marker survives its timeline, but the author-only copy
            // of host calls belongs to that timeline's diagnostic budget.
            for (const task of tasks.values()) {
                if (task.stage === 'before' && task.revision === receipt.revision && task.traceBytes !== 0) {return result;}
            }
            const { extensions: _released, ...brief } = result;
            return brief;
        },
        begin(type: string) {
            probe();
            checking?.abort(); checking = undefined;
            const { chat, chatId } = owner.context(), tail = chat.at(-1);
            generation = { chat, chatId, type: type || 'normal', length: chat.length, tail, text: tail?.mes, swipe: tail?.swipe_id,
                finishedAt: tail?.gen_finished, versions: tail?.swipes?.length ?? 0 };
        },
        probe, checkIdle, prune, wake, cancel,
        get running() {return Boolean(active || next);},
        get executing() {return Boolean(active);},
        async drain() {
            probe();
            if (active || next) {await new Promise<void>(resolve => waiting.add(resolve));}
        },
        sent(index: number, requests: number, corrections: number) {
            const task = tasks.get(owner.context().chat[index]);
            if (task && !task.finished) {
                task.requests = requests; task.corrections = corrections;
                task.steps.push({ phase: 'sent', at: Date.now(), request: requests });
            }
        },
        track(index: number, stage: UpdateStage, phase: string, progress?: RetryProgress, issue?: Diagnostic, submission?: Submission) {
            const message = owner.context().chat[index];
            if (!message) {return;}
            let task = tasks.get(message);
            if (phase === 'preparing' && (!task || task.finished)) {
                const prior = task ?? history.get(message);
                const previous = prior?.stage === stage && prior.current() && owner.retryIndex() === index ? prior : undefined;
                task = start(message, stage);
                if (previous) {
                    // A local retry uses the original model input, even after a prose edit.
                    task.story = previous.story;
                    task.requests = previous.requests;
                    task.corrections = previous.corrections;
                    task.resumed = true;
                    task.rewound = previous.rewound;
                    task.local = previous.local;
                    task.steps = previous.steps.map(step => ({ ...step }));
                    const write = lastAttempt(task);
                    const cause = write?.check?.diagnostics[0] ?? previous.failure?.diagnostics[0];
                    record(task, 'resuming', undefined, cause && calculationCause(cause));
                    if (write?.submission) {
                        // The latest calculation owns this request's verdict. Do not
                        // label the previous failed calculation as a new AI write.
                        delete write.check;
                    }
                    // Claim the current text for late host events independently of the paid input.
                    if (stage === 'after' && generation) {generation.manual = { message, current: task.current, story: storyDigest(message) };}
                }
            }
            if (!task || task.finished || ['success', 'failed', 'cancelled', 'unsaved'].includes(phase)) {return;}
            if (phase === 'rewound') {task.rewound = true;}
            if (stage === 'after' && phase === 'capturing') {
                task.story = storyDigest(message);
                task.checkedText = message.mes;
                task.edited = false;
                if (generation && task !== active) {generation.manual = { message, current: task.current, story: task.story };}
            }
            if (submission) {
                task.submission = submission;
                if (task.resumed && task.steps.some(step => step.submission)) {return;}
                if (submission.local) {task.local = true; task.steps.push({ phase, at: Date.now(), submission }); return;}
                const withdrawn = !submission.state.length && task.steps.some(step => step.submission?.state.length);
                task.steps.push({ phase, at: Date.now(), submission, withdrawn, resubmitted: Boolean(task.corrections) });
            } else {record(task, phase, progress, issue);}
        },
        complete(index: number, result: Result) {
            const task = tasks.get(owner.context().chat[index]);
            // A failed before update publishes only its marker after the actual attempt.
            const attempt = task ?? history.get(owner.context().chat[index]);
            if (attempt?.failure && attempt.stage === 'before' && result.ok && result.receipt?.beforeUpdate?.outcome === 'failed') {
                attempt.revision = result.receipt.revision;
                failures.bind(attempt.failureId, result);
            }
            if (task && task !== active && task !== next) {finish(task, result);}
        },
        confirmed() {
            for (const task of tasks.values()) {
                if (!task.unsaved) {continue;}
                delete task.unsaved;
                record(task, 'success');
            }
            trim();
        },
        views() {
            const chat = owner.context().chat, views = new Map<number, Timeline>();
            chat.forEach((message, index) => {
                const task = tasks.get(message) ?? history.get(message);
                if (task?.current()) {
                    if (task.finished && task.story && task.checkedText !== message.mes) {
                        task.checkedText = message.mes;
                        task.edited = task.story !== storyDigest(message);
                    }
                    views.set(index, task);
                }
            });
            return views;
        },
        clear() {
            cancel();
            failures.clear();
            active = next = undefined; tasks.clear(); history = new WeakMap();
            wake();
        },
    };
}
