import { memoryFailureCode, requireMemory } from './errors.js';
import { memoryRunError } from './run-feedback.js';

/** One in-memory execution slot. Automatic triggers coalesce; an explicit question has priority. */
export function createMemoryScheduler({ enabled, run, changed = () => {} }) {
    let active = null;
    let pending = null;
    let interaction = null;
    let last = null;
    let drainPromise = null;
    const seen = new WeakSet();
    const notify = () => changed();
    const cancelled = () => ({ status: 'cancelled', code: 'cancelled' });
    const stoppedTask = (task, code) => ({ task, status: 'cancelled', code });
    const owns = (task, chatId, identity) => !!task && task.chatId === chatId && (identity === undefined || task.identity === identity);
    function interrupt(code) {
        if (!active || active.controller.signal.aborted) return;
        active.controller.abort(Object.assign(new DOMException(code, 'AbortError'), { maintenanceCode: code }));
    }

    async function drain() {
        while (interaction || pending) {
            const manual = interaction;
            const task = manual ? manual.task : pending;
            if (manual) interaction = null;
            else pending = null;
            if (!manual && !enabled()) { notify(); continue; }
            const controller = new AbortController();
            active = { task, kind: manual ? 'chat' : 'auto', controller, phase: 'running' };
            notify();
            try {
                const result = await (manual ? manual.execute : run)(task, controller.signal, (phase, progress) => {
                    active.phase = phase;
                    if (progress) active.progress = progress;
                    notify();
                });
                if (manual) {
                    if (owns(last?.task, task.chatId, task.identity) && result?.receipts?.length && result.ranges?.pending.length === 0) last = null;
                    manual.resolve(result);
                } else if (!active.retired) {
                    last = { task, status: result.status || 'completed',
                        code: result.status === 'cancelled' ? controller.signal.reason?.maintenanceCode || result.code
                            : result.error ? memoryFailureCode(result.error) : result.code,
                        receiptId: result.error?.receiptId || result.receipt?.id, index: result.index, progress: active.progress, saved: result.saved,
                        ...(result.deferredAnchors?.length && { deferredAnchors: result.deferredAnchors }),
                        ...(result.error ? { error: memoryRunError(result.error) } : {}) };
                    if (last.code === 'conflict') last.scope = task;
                }
            } catch (error) {
                if (manual && controller.signal.aborted && !error.uncertain) manual.resolve(cancelled());
                else if (manual) manual.reject(error);
                else if (!active.retired) {
                    last = { task, status: error.uncertain ? 'unconfirmed' : controller.signal.aborted ? 'cancelled' : 'failed',
                        code: !error.uncertain && controller.signal.reason?.maintenanceCode || memoryFailureCode(error),
                        receiptId: error.receiptId, progress: active.progress,
                        error: memoryRunError(error) };
                    if (last.status === 'failed' && last.code === 'conflict') last.scope = task;
                }
            } finally {
                active = null;
                notify();
            }
        }
        drainPromise = null;
    }
    function kick() {
        if (!drainPromise) drainPromise = Promise.resolve().then(drain);
        notify();
    }
    function cancelInteraction(code = 'cancelled') {
        interaction?.resolve(cancelled());
        interaction = null;
        if (active?.kind === 'chat') interrupt(code);
    }
    function cancelAutomatic(code = 'cancelled') {
        const running = active?.kind === 'auto' && !active.controller.signal.aborted;
        const stopped = !!pending || running;
        if (code === 'summary_replaced') {
            // The replaced history no longer owns counts, failures or late callbacks.
            if (active?.kind === 'auto') active.retired = true;
            last = stopped ? stoppedTask(running ? active.task : pending, code) : null;
        } else if (pending && active?.kind !== 'auto') last = stoppedTask(pending, code);
        pending = null;
        if (active?.kind === 'auto') interrupt(code);
        if (last?.scope) delete last.scope;
        return stopped;
    }
    return {
        submitted(batch) {
            const { identity } = batch;
            if (seen.has(batch)) return;
            seen.add(batch);
            if (!enabled()) return;
            if (active && !owns(active.task, batch.chatId, identity)) interrupt('chat_changed');
            const queued = owns(pending, batch.chatId, identity) ? pending : null;
            const abandoned = owns(last?.task, batch.chatId, identity) && batch.cutoff > last.scope?.cutoff ? last.scope : null;
            pending = { ...batch, identity, start: Math.min(batch.start, queued?.start ?? batch.start, abandoned?.start ?? batch.start) };
            kick();
        },
        interact(task, execute) {
            requireMemory(!interaction && (active?.kind !== 'chat' || active.controller.signal.aborted), 'memory_chat_busy');
            const result = new Promise((resolve, reject) => { interaction = { task: { ...task }, execute, resolve, reject }; });
            kick();
            return result;
        },
        cancel(code) { const stopped = cancelAutomatic(code); cancelInteraction(code); notify(); return stopped; },
        settingsChanged() {
            if (!enabled()) pending = null;
            notify();
        },
        retireFrom(chatId, identity, floor, code) {
            const affected = task => owns(task, chatId, identity) && floor <= task.cutoff;
            const retireActive = affected(active?.task);
            const stopActive = retireActive && !active.controller.signal.aborted;
            const stopped = affected(pending) || stopActive;
            const clearLast = affected(last?.task);
            if (clearLast) last = null;
            if (retireActive && active.kind === 'auto') {
                active.retired = true;
                if (stopActive) last = stoppedTask(active.task, code);
            }
            if (affected(pending)) {
                if (active?.kind !== 'auto') last = stoppedTask(pending, code);
                pending = null;
            }
            if (stopActive) interrupt(code);
            if (stopped || clearLast) notify();
            return stopped;
        },
        cancelInteraction() { cancelInteraction(); notify(); },
        snapshot(chatId, identity) {
            const outcome = { ...last, chatId };
            delete outcome.scope;
            delete outcome.task;
            return active?.kind === 'auto' && !active.retired && owns(active.task, chatId, identity)
                ? { status: active.phase, cutoff: active.task.cutoff + 1, progress: active.progress,
                    ...(owns(pending, chatId, identity) ? { queuedThrough: pending.cutoff + 1 } : {}) }
                : owns(pending, chatId, identity) ? { status: 'queued' } : owns(last?.task, chatId, identity) ? outcome : { status: 'idle' };
        },
        settled: () => drainPromise || Promise.resolve(),
    };
}
