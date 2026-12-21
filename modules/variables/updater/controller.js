import { prefixDigests, readRecords } from '../state2/records.js';
import { captureReplyVersion } from '../shared/reply-version.js';
import { latestReply, hasBodyUpdate } from './context.js';
import { COPY } from './copy.js';
import { saveUpdate } from './persistence.js';
import { StateInputError } from '../state2/json-input.js';
import { SubmissionError } from './transport.js';
import { correctionTask } from './correction.js';
import { presentResult } from './result.js';
import { hasUpdateRecord, readUpdateResult } from './history-result.js';

export function createUpdateController({ context, stateApi, assemble, request, settings, assertAvailable, changed }) {
    let active = null;
    let last = null;
    const identity = ctx => JSON.stringify([ctx.chatId, ctx.characterId, ctx.groupId]);
    function current(run) {
        const ctx = context();
        return ctx.chat === run.ctx.chat && ctx.chatMetadata === run.ctx.chatMetadata && identity(ctx) === run.identity
            && ctx.chat[run.target.floor] === run.target.message
            && ctx.chat.slice(run.target.floor + 1).every(message => message.is_user === true && !message.is_system)
            && run.sameVersion()
            && (run.history === undefined || run.history === prefixDigests(readRecords(ctx.chat)).at(-1));
    }
    function change(run, phase, error = '') { Object.assign(run, { phase, error }); changed(); }
    const cancel = () => { active?.abort.abort(); };
    const invalidate = () => { cancel(); last = null; };
    async function update() {
        if (active) throw new Error(COPY.busy);
        assertAvailable(true);
        const ctx = context(), target = latestReply(ctx);
        const run = { ctx, target, sameVersion: captureReplyVersion(target.message), identity: identity(ctx), phase: 'preparing', abort: new AbortController() };
        active = last = run;
        changed();
        try {
            const turn = stateApi.beginUpdate(target);
            run.turn = turn;
            if (turn.rolledBack) {
                run.saveFailed = true;
                await saveUpdate(ctx, target, run.abort.signal);
                run.saveFailed = false;
            }
            const config = await settings();
            run.abort.signal.throwIfAborted(); turn.assertCurrent();
            run.task = await assemble(ctx, target, run.abort.signal);
            run.abort.signal.throwIfAborted(); turn.assertCurrent();
            let task = run.task;
            for (let attempt = 0; attempt < 2; attempt++) {
                run.abort.signal.throwIfAborted(); turn.assertCurrent(); assertAvailable();
                delete run.input; delete run.result;
                change(run, attempt ? 'correcting' : 'requesting');
                let errors, reply;
                try {
                    run.input = await request(task, config.modelId, run.abort.signal, response => { reply = response; });
                    run.abort.signal.throwIfAborted(); turn.assertCurrent(); assertAvailable();
                    run.result = turn.commit(run.input);
                    if (!run.result.errors.length) break;
                    errors = run.result.errors.map(error => error.message);
                } catch (error) {
                    if (!(error instanceof StateInputError) && !(error instanceof SubmissionError)) throw error;
                    errors = [error.message];
                }
                if (attempt === 1) throw new Error(errors.join('\n'));
                task = correctionTask(run.task, reply ?? { state: run.input }, errors);
            }
            change(run, 'saving');
            try { await saveUpdate(ctx, target, run.abort.signal); }
            catch (error) { run.saveFailed = true; throw new Error(`${COPY.failedSave}\n${error.message}`); }
            change(run, run.result.changes.length ? 'success' : 'noop');
        } catch (error) {
            change(run, run.abort.signal.aborted ? 'cancelled' : 'failed', run.abort.signal.aborted ? '' : error.message);
        } finally {
            try {
                if (run.turn?.finish()) {
                    run.saveFailed = true;
                    await saveUpdate(ctx, target);
                    run.saveFailed = false;
                }
            } catch (error) {
                change(run, 'failed', `${COPY.failedSave}\n${error.message}`);
            } finally {
                if (current(run)) run.history = prefixDigests(readRecords(ctx.chat)).at(-1);
                // Requests and rollback closures are needed only while updating.
                delete run.task; delete run.turn;
                if (active === run) active = null;
                changed();
            }
        }
    }
    async function retrySave() {
        if (!last?.saveFailed || !current(last)) throw new Error(COPY.stale);
        await saveUpdate(context(), last.target);
        last.saveFailed = false;
        change(last, last.result && !last.result.errors.length ? (last.result.changes.length ? 'success' : 'noop') : 'ready');
    }
    function status() {
        if (last && current(last)) return { phase: last.phase, error: last.error, result: last.result, input: last.input,
            busy: active === last, saveFailed: last.saveFailed };
        last = null;
        let target;
        try { target = latestReply(context()); } catch { return { phase: 'ready' }; }
        return { phase: hasUpdateRecord(target) ? 'recorded' : hasBodyUpdate(target.message) ? 'body' : 'ready' };
    }
    function result() {
        const value = status();
        if (value.result) return { ...value, batches: [presentResult(value.result, value.input)] };
        if (value.phase !== 'recorded') return { ...value, batches: [] };
        return { ...value, batches: readUpdateResult(context(), latestReply(context())) };
    }
    return { update, cancel, invalidate, retrySave, status, result, dispose: invalidate,
        activeTarget: () => active?.target.message, stillSelected: () => !active || current(active) };
}
