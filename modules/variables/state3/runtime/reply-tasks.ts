import type { ChatMessage, Context } from './host.js';
import type { Diagnostic, Failure, Path, Result, Success, UpdateStage } from '../types.js';
import { overlaps } from '../engine/data.js';
import type { RetryProgress } from '../model/retry.js';
import type { Submission } from '../model/updater.js';
import { captureReplyVersion } from '../../shared/reply-version.js';
import { diagnostic } from '../engine/diagnostics.js';
import { digest } from '../definition/digest.js';
import { passageText } from '../../shared/passage.js';
import { stripDrawImageSlots } from '../../../draw/shared/image-marker-syntax.js';

const storyDigest = (message: ChatMessage) => digest(passageText(stripDrawImageSlots(message.mes)).replace(/\s+/g, ' ').trim());

export interface Step { phase: string; at: number; progress?: RetryProgress; issue?: Diagnostic; reason?: string; status?: number; submitted?: number; withdrawn?: boolean; resubmitted?: boolean }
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
    unsaved?: Success;
    revision?: number;
    noChangeReason?: string;
    requests?: number;
    corrections?: number;
    local?: boolean;
    edited?: boolean;
    unchanged?: Unchanged;
}
interface ReplyView extends Timeline {
    story?: string;
    checkedText?: string;
    current: () => boolean;
}
interface Task extends ReplyView {
    intent: 'settle' | 'continue';
    submission?: Submission;
    message: ChatMessage;
    controller: AbortController;
}
interface Generation {
    chat: ChatMessage[]; chatId: string; length: number; type: string; tail?: ChatMessage; text?: string; swipe?: number; versions: number;
    finishedAt?: ChatMessage['gen_finished'];
    manual?: { task: Task; story: string };
}
interface Owner {
    context(): Context;
    enabled(intent: Task['intent']): boolean;
    busy(): boolean;
    retryIndex(): number | undefined;
    idle(signal: AbortSignal): Promise<boolean>;
    run(index: number, signal: AbortSignal, intent: Task['intent']): Promise<Result>;
    refresh(): void;
    observe(promise: Promise<void>): void;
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

/** The running update owns its request. Only the next reply needs a waiting slot. */
export function createReplyTasks(owner: Owner) {
    const tasks = new Map<ChatMessage, Task>();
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
    function trim() {
        if (tasks.size <= RECENT_TASKS) {return;}
        const completed = [...tasks.values()].filter(task => task.finished && !task.unsaved);
        for (const task of completed.slice(0, -RECENT_TASKS)) {
            const message = task.message;
            const { stage, story, current, revision, requests, corrections, local, steps, failure } = task;
            const last = steps.at(-1)!;
            const diagnostics = failure?.diagnostics.map(({ code, reason, cause, extension, api }) => {
                if (code === 'extension-execution') {return { code, extension };}
                if (code !== 'model-request' && code !== 'model-delivery-unknown') {return { code, reason };}
                const provider = cause as Diagnostic;
                return { code, api, cause: { code: provider.code, status: provider.status } };
            });
            history.set(message, {
                stage, story, current, revision, requests, corrections, local, finished: true,
                // A zero delta alone cannot distinguish an empty submission from a rule correction.
                unchanged: task.unchanged && { kind: task.unchanged.kind, paths: [], same: [] },
                steps: [{ phase: steps[0].phase, at: steps[0].at }, { phase: last.phase, at: last.at }],
                failure: diagnostics && { ok: false, diagnostics },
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
            task.failure = result;
            record(task, result.diagnostics[0]?.code === 'cancelled' ? 'cancelled' : 'failed', undefined, result.diagnostics[0]);
        }
        trim();
    }
    function stop(task: Task, code: string) {
        task.controller.abort();
        finish(task, { ok: false, diagnostics: [{ code }] });
    }
    function prune() {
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
            if (existing && existing.current() && (!existing.finished || existing === turn.manual?.task && turn.manual.story === storyDigest(message))) {return;}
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
    return {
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
            if (task && !task.finished) {task.requests = requests; task.corrections = corrections;}
        },
        track(index: number, stage: UpdateStage, phase: string, progress?: RetryProgress, issue?: Diagnostic, submission?: Submission) {
            const message = owner.context().chat[index];
            if (!message) {return;}
            let task = tasks.get(message);
            if (phase === 'preparing' && (!task || task.finished)) {
                const previous = task?.stage === stage && task.current() && owner.retryIndex() === index ? task : undefined;
                task = start(message, stage);
                if (previous) {
                    // A local retry uses the original model input, even after a prose edit.
                    task.story = previous.story;
                    task.requests = previous.requests;
                    task.corrections = previous.corrections;
                    // Claim the current text for late host events independently of the paid input.
                    if (stage === 'after' && generation) {generation.manual = { task, story: storyDigest(message) };}
                }
            }
            if (!task || task.finished || ['success', 'failed', 'cancelled', 'unsaved'].includes(phase)) {return;}
            if (stage === 'after' && phase === 'capturing') {
                task.story = storyDigest(message);
                task.checkedText = message.mes;
                task.edited = false;
                if (generation && task !== active) {generation.manual = { task, story: task.story };}
            }
            if (submission) {
                task.submission = submission;
                if (submission.local) {task.local = true; record(task, phase); return;}
                const submitted = submission.state.length;
                const withdrawn = !submitted && task.steps.some(step => step.submitted);
                task.steps.push({ phase, at: Date.now(), submitted, withdrawn, resubmitted: Boolean(task.corrections) });
            } else {record(task, phase, progress, issue);}
        },
        complete(index: number, result: Result) {
            const task = tasks.get(owner.context().chat[index]);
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
            active = next = undefined; tasks.clear(); history = new WeakMap();
            wake();
        },
    };
}
