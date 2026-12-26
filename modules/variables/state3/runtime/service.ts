import { compileDefinition } from '../definition/compile.js';
import { clone, equal } from '../engine/data.js';
import { mergeAbortSignals } from '../../../../shared/common/abort-utils.js';
import { difference } from '../engine/difference.js';
import { displayChanges } from '../engine/delta-view.js';
import { initializeRoots, settle } from '../engine/settle.js';
import { variableRoots } from './variables.js';
import { reject, diagnostic } from '../engine/diagnostics.js';
import { assertOwnedRoots, validateState, validationFailures } from '../engine/validation.js';
import { canReview, checkpoint, digest, undoScope, makeReceipt, rebase, recordOpeningSeedChanges, restoreOpeningSeeds, reviewEntries, rewind,
    OPENING_SOURCE, PANEL_SOURCE, FOLLOW_UP_SOURCE, REVIEW_SOURCE, isOpeningReceipt, isPanelReceipt, updateScope, type UpdateScope } from './history.js';
import { editCandidate, type PanelEdit } from './panel-edit.js';
import { openingInput, openingSeedFields } from '../definition/openings.js';
import type { BeforeUpdate, Compiled, History, HostAdapter, Json, JsonObject, Receipt, Result, RunOptions, Snapshot, Success, SwipeRecord } from '../types.js';
import { modelSource } from '../definition/stages.js';
import { createExtensionRun, type ExtensionHost, type ExtensionBasis } from '../extensions/runtime.js';
import { inspectInput, type CheckItem } from '../engine/input.js';
import { savedBefore } from './before-result.js';

interface StageOptions extends RunOptions { index?: number; replace?: boolean }
interface ApplyOptions extends StageOptions { preview?: boolean; source?: string; beforeUpdate?: BeforeUpdate }
const success = (state: Json): Success => ({ ok: true, state, changes: [], provenance: [], actions: [], diagnostics: [] });

export function createSettlementService<S extends Snapshot>(adapter: HostAdapter<S>, extensionHost?: ExtensionHost) {
    const definitions = new WeakMap<object, Compiled>();
    const assertCurrent = (snapshot: S) => { if (!adapter.isCurrent(snapshot)) {reject('stale-target');} };
    async function authorize({ signal, stage }: RunOptions = {}) {
        await (extensionHost?.requestAuthorization ?? extensionHost?.authorize)?.(adapter.bundle(), signal, stage);
        signal?.throwIfAborted();
    }
    async function checkRestoration(state: Json, signal?: AbortSignal) {
        try {
            const compiled = compileDefinition(adapter.bundle());
            return await validateState(compiled, { bundle: compiled.bundle, state: clone(state), params: {}, signal });
        } catch (error) { return [diagnostic(error)]; }
    }
    async function checkPublicRoots(compiled: Compiled, state: JsonObject, addedRoots: string[], signal?: AbortSignal) {
        const baseline = Object.fromEntries(Object.entries(state).filter(([root]) => !addedRoots.includes(root)));
        compiled.validate(baseline);
        const baselineErrors = clone(compiled.validate.errors ?? []);
        // The public state may lack fields supplied only by a greeting. Keep
        // those existing schema failures out of this step, then validate C in full.
        const publicSchema = ((value: Json) => {
            compiled.validate(value);
            publicSchema.errors = (compiled.validate.errors ?? []).filter(error =>
                !baselineErrors.some(previous => equal(previous, error)));
            return !publicSchema.errors.length;
        }) as Compiled['validate'];
        const failures = await validationFailures({ ...compiled, validate: publicSchema }, { bundle: compiled.bundle, state, params: {}, signal });
        return failures.filter(({ issue, reads }) => {
            if (issue.code === 'state-schema') {return true;}
            const target = issue.target as string[] | undefined;
            return target && addedRoots.includes(target[0]) || reads.some(({ path }) => addedRoots.includes(path[0]));
        }).map(failure => failure.issue);
    }
    async function publish(snapshot: S, history: History, records: SwipeRecord[], result: Success, notify: boolean, hostSaves = false, invalidateFrom?: number, native?: Record<string, Json | undefined>): Promise<Success> {
        assertCurrent(snapshot);
        // Validation and publication are synchronous. Only persistence may wait;
        // another selection must be able to restore this state while it waits.
        history.revision++;
        const save = adapter.publish(snapshot, { state: result.state, history, records, native, ...(invalidateFrom === undefined ? {} : { invalidateFrom }) });
        let persistence: Success['persistence'];
        try { if (!hostSaves) {await save();} }
        catch (error) { const cause = diagnostic(error); persistence = cause.code === 'save-unconfirmed' ? cause : { code: 'save-unconfirmed', cause }; }
        const published = { ...result, committed: true, ...(hostSaves ? {} : { saved: !persistence }), ...(persistence ? { persistence } : {}) };
        if (notify) {
            try { adapter.committed?.(published); }
            catch (error) { published.diagnostics.push({ code: 'notification-failed', cause: diagnostic(error) }); }
        }
        return published;
    }
    function append(snapshot: S, result: Success, source: string, version: string, beforeUpdate?: BeforeUpdate, native?: Record<string, Json | undefined>) {
        const { history, index } = snapshot;
        if (!history) {reject('not-enabled');}
        if (snapshot.records.slice(index + 1).some(record => record.entries.length)) {reject('stale-target');}
        const records = clone(snapshot.records);
        // A failed before attempt is a status marker, not a state change. Replace
        // that marker atomically with the new outcome, keeping any intervening edits.
        if (beforeUpdate) {
            records[index].entries = records[index].entries.filter(entry => entry.beforeUpdate?.outcome !== 'failed');
        }
        const entries = records[index].entries;
        const receipt = makeReceipt({ before: snapshot.state, result, source, revision: history.revision + 1,
            retainParams: entries.some(entry => entry.beforeUpdate) });
        if (isPanelReceipt(receipt)) {result.changes = displayChanges(receipt.delta);}
        if (beforeUpdate) {receipt.beforeUpdate = savedBefore(beforeUpdate);}
        const latest = index === records.length - 1;
        const updated = { ...clone(history), version };
        if (!latest) {updated.checkpoints = [];}
        recordOpeningSeedChanges(updated, receipt, records, result.displaced);
        entries.push(receipt);
        if (latest) {checkpoint(updated, result.state, index, receipt.revision);}
        const hostSaves = latest && beforeUpdate !== undefined && ['applied', 'rejected', 'skipped'].includes(beforeUpdate.outcome);
        return publish(snapshot, updated, records, { ...result, version, receipt }, true, hostSaves, undefined, native);
    }
    async function rollback({ index, signal }: RunOptions & { index?: number } = {},
        { queuedReply = false, scope = 'suffix', plan }: { queuedReply?: boolean; scope?: Exclude<UpdateScope, 'append'>; plan?: Snapshot['rollback'] } = {}): Promise<Success> {
        const snapshot = adapter.capture(index), history = snapshot.history;
        adapter.assertMutable(snapshot, queuedReply); assertCurrent(snapshot); signal?.throwIfAborted();
        plan?.assertCurrent();
        if (!history) {reject('not-enabled');}
        const local = scope === 'swipe';
        if (local && snapshot.records.slice(snapshot.index + 1).some(record => record.entries.length)) {reject('stale-target');}
        const records = clone(snapshot.records), affected = local ? [records[snapshot.index]] : records.slice(snapshot.index);
        const suffix = affected.flatMap(record => record.entries.filter(entry => !isOpeningReceipt(entry)));
        if (local ? !suffix.length : snapshot.lastReceiptIndex < snapshot.index) {return { ...success(clone(snapshot.state)), saved: true };}
        const state = rewind(history, snapshot.state, suffix);
        affected.forEach(record => {record.entries = record.entries.filter(isOpeningReceipt);});
        // Persist the real rollback before any model call or new rule execution.
        // Failure/cancellation after this point leaves the rolled-back state intact.
        const updated = { ...clone(history), checkpoints: [] };
        restoreOpeningSeeds(updated, suffix);
        const publication = publish(snapshot, updated, records,
            { ...success(state), rolledBack: true, changes: displayChanges(difference(snapshot.state, state)), version: history.version }, true, false, local ? undefined : snapshot.index);
        const rolledBack = adapter.capture(snapshot.index);
        const result = await publication;
        assertCurrent(rolledBack); adapter.assertMutable(rolledBack, queuedReply);
        return result;
    }
    async function stage({ index, replace, signal, stage: preparedStage }: StageOptions = {},
        { runCommitted = true, queuedReply = false, onScript, forModel = false, review = false, onPublished }: {
            runCommitted?: boolean; queuedReply?: boolean; onScript?: ExtensionBasis['onScript']; forModel?: boolean; review?: boolean;
            onPublished?(): void;
        } = {}) {
        const snapshot = adapter.capture(index, [], replace || forModel ? 'replace' : undefined), history = snapshot.history;
        if (forModel) {replace = updateScope(snapshot.records, snapshot.index) === 'suffix';}
        const compiled = compileDefinition(adapter.bundle());
        if (!history) {reject('not-enabled');}
        const records = snapshot.records, target = records[snapshot.index];
        if (!target) {reject('target-missing');}
        if (review && !canReview(snapshot, snapshot.index)) {reject('stale-target');}
        adapter.assertMutable(snapshot, queuedReply);
        // Replacement always means the whole floor and its suffix, not one source
        // merged back into already-confirmed later effects. Preview remains read-only.
        const suffix = replace ? records.slice(snapshot.index).flatMap(record => record.entries.filter(entry => !isOpeningReceipt(entry))) : [];
        const start = replace ? rewind(history, snapshot.state, suffix) : clone(snapshot.state);
        assertCurrent(snapshot);
        let consumed = false;
        let executionSnapshot = snapshot;
        let assertExecutionCurrent = () => assertCurrent(executionSnapshot);
        const extensions = createExtensionRun(compiled.bundle, { state: clone(start), target: snapshot.target, signal, onScript,
            assertCurrent: () => assertExecutionCurrent() }, extensionHost, undefined, compiled.tools);
        let candidate: { input: unknown; stage: RunOptions['stage']; prepared?: Json; result: Success } | undefined;
        async function commit(result: Success, source: string, beforeUpdate?: BeforeUpdate): Promise<Success> {
            if (consumed) {reject('stage-consumed');}
            assertCurrent(snapshot); adapter.assertMutable(snapshot, queuedReply); signal?.throwIfAborted();
            if (replace) {snapshot.rollback?.assertCurrent();}
            consumed = true;
            const publication = append(snapshot, result, source, digest(compiled.bundle), beforeUpdate);
            onPublished?.();
            executionSnapshot = adapter.capture(snapshot.index);
            return publication;
        }
        const staged = {
            reviewEntries: review ? reviewEntries(target) : undefined,
            ok: true as const, snapshot: clone(start), bundle: clone(compiled.bundle), roots: clone(history.roots), target: snapshot.target,
            assertCurrent: () => assertExecutionCurrent(), extensions,
            async prepare(input: unknown, stage?: RunOptions['stage'], activeSignal?: AbortSignal, checkItem?: CheckItem) {
                const checked = inspectInput(clone(input), compiled, stage, checkItem);
                if (!checked.ok) {return checked;}
                try {
                    const prepared = await extensions.prepare(checked.input, stage, mergeAbortSignals(signal, activeSignal) ?? undefined);
                    return { ok: true as const, prepared };
                } catch (error) {
                    return { ok: false as const, diagnostics: [signal?.aborted || activeSignal?.aborted ? { code: 'cancelled' } : diagnostic(error)], extensions: { calls: clone(extensions.calls) } };
                }
            },
            async recordBefore(outcome: BeforeUpdate): Promise<Success> {
                if (replace && snapshot.lastReceiptIndex >= snapshot.index) {
                    assertCurrent(snapshot); consumed = true;
                    const rolledBack = await rollback({ index: snapshot.index, signal }, { plan: snapshot.rollback });
                    if (rolledBack.saved === false) {return rolledBack;}
                    signal?.throwIfAborted();
                    const recorded = await (await stage({ index: snapshot.index, signal })).recordBefore(outcome);
                    // The before marker has no effects of its own. Show the undo diff
                    // only in live feedback; replaying the marker must not undo twice.
                    return outcome.outcome === 'undone' ? { ...recorded, changes: rolledBack.changes } : recorded;
                }
                return commit(success(clone(start)), modelSource('before'), outcome);
            },
            async run(input: unknown, { preview = true, source = 'api', signal: runSignal, stage: updateStage = preparedStage, beforeUpdate, prepared }: ApplyOptions = {}): Promise<Result> {
                if (consumed) {reject('stage-consumed');}
                if ([OPENING_SOURCE, PANEL_SOURCE, REVIEW_SOURCE, FOLLOW_UP_SOURCE].includes(source)) {reject('source-reserved', { source });}
                assertCurrent(snapshot); adapter.assertMutable(snapshot, queuedReply);
                const activeSignal = mergeAbortSignals(signal, runSignal) ?? undefined;
                if (!preview && prepared !== undefined) {reject('prepared-preview-only');}
                if (!preview) {await authorize({ signal: activeSignal, stage: updateStage }); assertCurrent(snapshot);}
                if (!preview && replace && snapshot.lastReceiptIndex >= snapshot.index) {
                    consumed = true;
                    const rolledBack = await rollback({ index: snapshot.index, signal: activeSignal }, { plan: snapshot.rollback });
                    if (rolledBack.saved === false) {return rolledBack;}
                    activeSignal?.throwIfAborted();
                    return (await stage({ index: snapshot.index, signal: activeSignal }, { runCommitted })).run(input,
                        { preview: false, source, stage: updateStage, signal: activeSignal, beforeUpdate });
                }
                if (!preview) {
                    const checked = inspectInput(clone(input), compiled, updateStage);
                    if (!checked.ok) {return checked;}
                    try {prepared = await extensions.prepare(checked.input, updateStage, activeSignal);}
                    catch (error) {return { ok: false, diagnostics: [diagnostic(error)], extensions: { calls: clone(extensions.calls) } };}
                }
                const matched = candidate && candidate.stage === updateStage && equal(candidate.input as Json, input as Json)
                    && equal(candidate.prepared as Json, prepared as Json) ? candidate : undefined;
                if (review && !preview && !matched) {reject('stale-target');}
                const result = matched ? clone(matched.result) : await settle(compiled, start, input,
                    { signal: activeSignal, stage: updateStage, prepared });
                const liveDetails = { calls: [...extensions.calls, ...(result.extensions?.calls || [])] };
                if (!result.ok) {return { ...result, ...(liveDetails.calls.length ? { extensions: liveDetails } : {}) };}
                assertOwnedRoots(result.state, history.roots);
                assertCurrent(snapshot); activeSignal?.throwIfAborted();
                candidate = { input: clone(input), stage: updateStage, prepared: clone(prepared), result: clone(result) };
                if (preview) {return { ...result, ...(liveDetails.calls.length ? { extensions: liveDetails } : {}), version: digest(compiled.bundle), committed: false };}
                const precedingCalls = extensions.calls.length;
                const published = await commit(result, review ? REVIEW_SOURCE : runCommitted ? source : FOLLOW_UP_SOURCE, beforeUpdate);
                try { if (runCommitted) {await extensions.committed(published, updateStage, activeSignal, async input => {
                    assertExecutionCurrent(); activeSignal?.throwIfAborted();
                    const next = await stage({ index: snapshot.index, signal: activeSignal }, { runCommitted: false, queuedReply });
                    const result = await next.run(input, { preview: false, stage: updateStage, signal: activeSignal });
                    assertExecutionCurrent = next.assertCurrent;
                    assertExecutionCurrent();
                    if (result.ok && result.committed) {
                        published.state = clone(result.state);
                        published.changes = displayChanges(difference(start, published.state));
                        published.actions.push(...clone(result.actions));
                        published.receipt = { ...published.receipt!, revision: result.receipt!.revision, delta: difference(start, published.state), actions: clone(published.actions) };
                        published.provenance.push(...clone(result.provenance));
                        published.diagnostics.push(...clone(result.diagnostics));
                        if (result.saved === undefined) {delete published.saved;} else {published.saved = result.saved;}
                        if (result.persistence) {published.persistence = result.persistence;} else {delete published.persistence;}
                    }
                    return result;
                });} }
                catch (error) { published.diagnostics.push({ ...diagnostic(error), code: 'extension-after-failed' }); }
                const calls = [...extensions.calls.slice(0, precedingCalls), ...(result.extensions?.calls || []), ...extensions.calls.slice(precedingCalls)];
                if (calls.length) {published.extensions = { calls };}
                return published;
            },
        };
        definitions.set(staged, compiled);
        return staged;
    }
    return {
        stage: (options?: StageOptions) => stage(options), rollback, authorize, updateScope, undoScope, canReview,
        async editPanel(index: number, edits: PanelEdit[]) {
            const snapshot = adapter.capture(index);
            if (!snapshot.history) {reject('not-enabled');}
            adapter.assertMutable(snapshot); assertCurrent(snapshot);
            const { state, displaced, native } = editCandidate(snapshot, edits);
            const result = { ...success(state), displaced };
            return append(snapshot, result, PANEL_SOURCE, snapshot.history.version, undefined, native);
        },
        modelStage: (options: StageOptions, context: { queuedReply: boolean; onScript: ExtensionBasis['onScript'];
            forModel: boolean; review: boolean; onPublished?: () => void }) => stage(options, context),
        compiled: (staged: object) => definitions.get(staged)!,
        async recordBefore(index: number, outcome: BeforeUpdate, options: RunOptions = {}) {
            const staged = await stage({ index, replace: outcome.outcome === 'undone', ...options }, { forModel: outcome.outcome === 'skipped' });
            return staged.recordBefore(outcome);
        },
        async inspect() {
            const snapshot = adapter.capture();
            if (!snapshot.history) {return { ok: false as const, diagnostics: [{ code: 'not-enabled' }] };}
            const bundle = adapter.bundle();
            return { ...success(clone(snapshot.state)), version: digest(bundle), bundle: clone(bundle),
                receipt: snapshot.records[snapshot.index]?.entries.at(-1) };
        },
        async enable({ signal }: RunOptions = {}): Promise<Result> {
            let snapshot = adapter.capture(undefined, [], 'initialize');
            if (snapshot.history) {reject('already-enabled');}
            const compiled = compileDefinition(adapter.bundle());
            if (compiled.definition.openings) {
                const greeting = adapter.capture(0, [], 'initialize');
                if (!greeting.opening) {reject('opening-start-required');}
                snapshot = greeting;
            }
            await authorize({ signal }); assertCurrent(snapshot);
            const existing = snapshot.state as JsonObject;
            const roots = variableRoots(compiled.definition);
            const owned = Object.fromEntries(roots.filter(root => Object.hasOwn(existing, root)).map(root => [root, existing[root]]));
            const opening = Boolean(compiled.definition.openings && snapshot.opening);
            const base = { ...compiled.definition.initial, ...owned };
            const { state, replaced } = opening ? openingInput(compiled.definition, snapshot.openingIndex ?? snapshot.target.swipeId, base) : { state: base, replaced: [] };
            const result = await settle(compiled, state, [], { signal, initialize: true, existing: owned, replaced });
            if (!result.ok) {return result;}
            assertCurrent(snapshot); signal?.throwIfAborted();
            assertOwnedRoots(result.state, roots);
            const seedFields = opening ? openingSeedFields(compiled, base, owned, roots) : [];
            const history: History = { format: 3, roots, version: digest(compiled.bundle), revision: 0, checkpoints: [],
                openingMode: opening ? 'per-swipe' : 'common', ...(seedFields.length ? { openingSeedFields: seedFields } : {}) };
            const records = clone(snapshot.records);
            const receipt = opening ? makeReceipt({ before: base, result, source: OPENING_SOURCE, revision: 1 }) : undefined;
            if (receipt) {
                recordOpeningSeedChanges(history, receipt, records, [...replaced, ...result.displaced ?? []]);
                records[0].entries.push(receipt);
            }
            return publish(snapshot, history, records, { ...result, version: history.version, ...(receipt ? { receipt } : {}) }, false);
        },
        async initializeOpening({ signal }: RunOptions = {}): Promise<Result | undefined> {
            let snapshot = adapter.capture(0, [], 'initialize');
            const history = snapshot.history;
            if (history?.openingMode !== 'per-swipe' || !snapshot.opening || snapshot.records[0]?.entries.some(isOpeningReceipt)) {return;}
            const compiled = compileDefinition(adapter.bundle());
            const addedRoots = variableRoots(compiled.definition).filter(root => !history.roots.includes(root));
            const roots = [...history.roots, ...addedRoots];
            if (addedRoots.length) {snapshot = adapter.capture(0, addedRoots, 'initialize');}
            await authorize({ signal }); assertCurrent(snapshot);
            const publicStart = snapshot.state as JsonObject;
            let publicState = publicStart;
            if (addedRoots.length) {
                const fresh = addedRoots.filter(root => !Object.hasOwn(publicStart, root));
                if (fresh.length) {
                    const input = { ...publicStart, ...Object.fromEntries(fresh.map(root => [root, compiled.definition.initial[root]])) };
                    const prepared = await initializeRoots(compiled, input, fresh, signal);
                    if (!prepared.ok) {return prepared;}
                    publicState = prepared.state as JsonObject;
                    for (const root of new Set([...Object.keys(publicStart), ...Object.keys(publicState)])) {
                        if (!fresh.includes(root) && !equal(publicStart[root], publicState[root])) {
                            reject('unowned-root', { path: [root] });
                        }
                    }
                }
                const diagnostics = await checkPublicRoots(compiled, publicState, addedRoots, signal);
                if (diagnostics.length) {return { ok: false, diagnostics };}
                assertCurrent(snapshot);
            }
            const { state, replaced } = openingInput(compiled.definition, snapshot.openingIndex ?? snapshot.target.swipeId, publicState);
            const result = await settle(compiled, state, [], { signal, initialize: true, existing: publicState, replaced, seedFields: history.openingSeedFields });
            if (!result.ok) {return result;}
            assertCurrent(snapshot); signal?.throwIfAborted();
            assertOwnedRoots(result.state, roots);
            const records = clone(snapshot.records), updated = { ...clone(history), roots, version: digest(compiled.bundle), checkpoints: [] };
            const receipt = makeReceipt({ before: publicState, result, source: OPENING_SOURCE, revision: history.revision + 1 });
            recordOpeningSeedChanges(updated, receipt, records, [...replaced, ...result.displaced ?? []]);
            records[0].entries.push(receipt);
            return publish(snapshot, updated, records, { ...result, changes: displayChanges(difference(publicStart, result.state)), version: updated.version, receipt }, true);
        },
        async apply(input: unknown, options: ApplyOptions = {}) {
            const staged = await stage(options);
            return staged.run(input, { ...options, preview: false });
        },
        async preview(input: unknown, options: ApplyOptions = {}) {
            const staged = await stage(options);
            return staged.run(input, { ...options, preview: true });
        },
        async undo({ index, signal, all = false }: RunOptions & { index?: number; all?: boolean } = {}): Promise<Result> {
            const snapshot = adapter.capture(index), history = snapshot.history;
            adapter.assertMutable(snapshot);
            if (!history || !snapshot.records[snapshot.index]?.entries.some(entry => !isOpeningReceipt(entry))) {reject('nothing-to-undo');}
            if (all) {return rollback({ index: snapshot.index, signal });}
            const { single } = undoScope(snapshot, snapshot.index);
            if (!single) {reject('stale-target');}
            signal?.throwIfAborted();
            const records = clone(snapshot.records);
            const removed = records[snapshot.index].entries.splice(single.start);
            const state = rewind(history, snapshot.state, removed);
            const updated = { ...clone(history), checkpoints: [] };
            restoreOpeningSeeds(updated, removed);
            return publish(snapshot, updated, records,
                { ...success(state), changes: displayChanges(difference(snapshot.state, state)), version: history.version }, true);
        },
        async restoreSelection(previous: Receipt[], next: Receipt[] = [], { check = false, signal }: RunOptions & { check?: boolean } = {}): Promise<Result | undefined> {
            const snapshot = adapter.capture(), history = snapshot.history;
            if (!history || (!previous.length && !next.length)) {return;}
            const entries = clone(next);
            const updated = { ...clone(history), checkpoints: [] };
            restoreOpeningSeeds(updated, previous);
            const state = rebase(rewind(history, snapshot.state, previous), entries, updated);
            const rebased = new Map(entries.map(entry => [entry.id, entry]));
            const records = snapshot.records.map(record => ({ entries: record.entries.map(entry => rebased.get(entry.id) || entry) }));
            // Publish synchronously: validation warns about the restored state; it never vetoes a native swipe.
            const publication = publish(snapshot, updated, records,
                { ...success(state), changes: displayChanges(difference(snapshot.state, state)), version: history.version }, true);
            const validation = check ? checkRestoration(state, signal) : Promise.resolve([]);
            const [result, restoration] = await Promise.all([publication, validation]);
            return { ...result, restoration };
        },
    };
}
export type SettlementService = ReturnType<typeof createSettlementService>;
