import type { ActionWindow, Compiled, Diagnostic, EvaluatedValue, Expression, Json, JsonObject, Path, Result, RunOptions, EvaluationContext, Success, SubmissionItem } from '../types.js';
import { clone, assertJson, equal, pathOf, setAt } from './data.js';
import { evaluate, explainCondition } from './expressions.js';
import { reject, diagnostic } from './diagnostics.js';
import { difference } from './difference.js';
import { displayChanges } from './delta-view.js';
import { digest } from '../definition/digest.js';
import { EvaluationReads, observeState, type StateRead } from './evaluation-reads.js';
import { inputFields, inspectInput, validateActionParameters, type CheckItem } from './input.js';
import { contributors, ValueOrigins } from './value-origins.js';
import { assertOwnedRoots, validationFailures } from './validation.js';
import { advanceRoles, bindAction, instances } from './bindings.js';
import { createStabilizer } from './stabilization.js';
import { createWriter } from './effects.js';
import { checkFunctionCompatibility, createFunctionRunner } from './functions.js';
import { initialState } from '../definition/openings.js';
import { activeScript, extensionPath } from '../extensions/definition.js';

// A runaway, non-repeating trigger chain must also return control to the player.
export const TRIGGER_ROUND_LIMIT = 1024;

type Point = 'flush' | 'action' | 'trigger' | 'exit' | 'script';
interface DraftOptions extends RunOptions {
    checkItem?: CheckItem;
}
interface SettlementOptions extends DraftOptions {
    existing?: Json; replaced?: Path[]; seedFields?: Path[];
    /** Internal differential tests reuse the evaluator, varying only task selection. */
    full?: boolean;
    observe?: (point: Point, state: Json, provenance: Success['provenance'], evaluated: number) => void;
}

// No storage, host events, or publication here. The returned candidate belongs to
// the caller; every path (including preview) executes this same settlement.
export async function settle(compiled: Compiled, start: Json, input: unknown, { signal, stage, prepared, initialize: initializing, existing, replaced, seedFields, full, observe, checkItem }: SettlementOptions = {}, watch?: EvaluationContext['watch']): Promise<Result> {
    const provenance: Success['provenance'] = [], actions: Success['actions'] = [];
    let operationIndex: number | undefined;
    let ruleId: string | undefined, actionId: string | undefined;
    let attribution: Record<string, unknown> = {};
    let items: SubmissionItem[] | undefined;
    let extensions: Success['extensions'];
    let calculating = false;
    let changedByScript: ((read: StateRead) => boolean) | undefined;
    const scriptIssue = (cause: ReturnType<typeof diagnostic>) => ({ code: 'extension-calculation', path: extensionPath('calculate'), cause });
    const functions = createFunctionRunner();
    try {
        signal?.throwIfAborted();
        if (stage && !compiled.definition.updates.includes(stage)) {reject('stage-disabled', { stage });}
        assertJson(start);
        const checked = inspectInput(clone(input), compiled, stage, checkItem);
        if (!checked.ok) {return checked;}
        const operations = checked.input;
        items = operations.map(item => ({ item, status: 'unchecked' }));
        const before = clone(start), state = clone(start);
        const origins = new ValueOrigins();
        const context: EvaluationContext = { bundle: compiled.bundle, plan: compiled.plan, before, state, params: {}, stage, signal, functions, prepared, origins, watch };
        const displaced: Path[] = [];
        const compute = createStabilizer(compiled.plan, context, provenance, full, origins);
        const writer = createWriter(compiled, state, provenance, stage, displaced, origins, compute.refreshOrigins, watch);
        const stabilize = async (point: Point, ...args: Parameters<typeof compute>) => {
            const evaluated = await compute(...args);
            observe?.(point, state, provenance, evaluated);
        };
        const trigger = async (timing: 'action' | 'batch', window?: ActionWindow) => {
            const selected = compiled.plan.triggers.filter(({ item }) => (item.timing || 'batch') === timing);
            if (!selected.length) {return;}
            const visited = new Set<string>(), chain = new Set<string>();
            let rounds = 0;
            while (true) {
                signal?.throwIfAborted();
                const key = digest(state);
                if (visited.has(key)) {reject('trigger-cycle', { rules: [...chain], timing });}
                if (rounds >= TRIGGER_ROUND_LIMIT) {reject('trigger-limit', { rules: [...chain], timing, rounds });}
                visited.add(key);
                watch?.point(timing + '-trigger', operationIndex, rounds);
                let changed = false;
                for (const { item: rule, scope, origin, writes } of selected) {
                    ruleId = rule.id;
                    const members = instances(state, scope);
                    if (!members.length) {watch?.empty(origin);}
                    for (const binding of members) {
                        attribution = { source: 'trigger', origin, member: binding.path, blame: 'definition' };
                        const local = { ...context, binding, window, trace: new EvaluationReads(context) };
                        if (await evaluate(rule.when, local, [...origin, 'when']) !== true) {
                            if (contributors(local.trace.value(rule.when)).length) {origins.skipped(writes);}
                            continue;
                        }
                        const edits = await writer.effects(rule.effects, local,
                            { kind: 'trigger', id: rule.id, description: rule.description }, [...origin, 'effects']);
                        if (!edits.changed.length) {continue;}
                        changed = true; chain.add(rule.id);
                        await stabilize('trigger', edits.changed, {}, window);
                    }
                }
                ruleId = undefined;
                attribution = {};
                if (!changed) {return;}
                // Let cancellation and the browser paint run between long chains.
                if (++rounds % 16 === 0) {await new Promise<void>(resolve => setTimeout(resolve, 0));}
            }
        };
        // Stored derived values may predate the current rules; actions read the recalculated state.
        let pendingDirect = true;
        const directPaths: Path[] = [];
        const opening = initializing ? { existing, replaced, seedFields: seedFields && new Set(seedFields.map(path => JSON.stringify(path))) } : undefined;
        const flush = async () => {
            watch?.point('flush');
            attribution = {};
            await stabilize('flush', directPaths, opening ? { opening } : {});
            directPaths.length = 0; pendingDirect = false;
        };
        for (const [index, operation] of operations.entries()) {
            operationIndex = index;
            ruleId = actionId = undefined;
            attribution = { source: 'input' };
            signal?.throwIfAborted();
            if (!operation.action) {
                watch?.point('input', index);
                directPaths.push(...writer.direct([operation], { kind: 'input' }, index).changed);
                pendingDirect = true;
                items[index].status = 'passed';
                continue;
            }
            if (pendingDirect) {
                operationIndex = undefined;
                await flush();
                operationIndex = index;
            }
            const action = compiled.actions.get(String(operation.action))!;
            watch?.point('action', index);
            ruleId = actionId = action.id;
            const origin = action.origin;
            attribution = { source: 'action', origin, blame: 'definition' };
            const parameters = new ValueOrigins();
            parameters.write([], { input: { operation: index, action, path: [] } });
            const conversionContext = { ...context, params: clone(operation.params as JsonObject), parameters };
            for (const step of action.input.steps) {
                const trace = new EvaluationReads(conversionContext);
                try {
                    const value = await evaluate(step.value, { ...conversionContext, trace }, [...step.origin, 'value']);
                    assertJson(value);
                    setAt(conversionContext.params, step.path, value);
                    parameters.write(step.path, { ...trace.value(step.value), origin: step.origin });
                } catch (error) {
                    const issue = diagnostic(error);
                    const cause = issue.blame ? {} : trace.failure(issue);
                    reject(issue.code, { ...cause, ...issue, origin: step.origin });
                }
            }
            if (action.input.steps.length) {validateActionParameters(action, conversionContext.params, parameters);}
            const local = bindAction(action, conversionContext, compiled.plan);
            attribution.member = local.binding?.path;
            const condition = { ...local, trace: new EvaluationReads(local), evaluated: new Map<Expression, EvaluatedValue>() };
            watch?.condition?.(index, state, local.params);
            if (await evaluate(action.requires, condition, [...origin, 'requires']) !== true) {
                // This identifies the blocked action. The state it observed may
                // have been changed by a previous action or trigger in the batch.
                delete attribution.blame;
                reject('action-precondition', { actionTitle: action.title,
                    condition: explainCondition(action.requires, condition, action.parameters) });
            }
            const edits = await writer.effects(action.effects, local,
                { kind: 'action', id: action.id, title: action.title, description: action.description }, [...origin, 'effects']);
            actions.push({ id: action.id, params: clone(local.params) });
            advanceRoles(local, edits.removed);
            await stabilize('action', edits.changed, { added: edits.added }, local.window);
            await trigger('action', local.window);
            watch?.point('exit', index);
            ruleId = actionId = undefined;
            attribution = {};
            await stabilize('exit', []);
            items[index].status = 'passed';
        }
        operationIndex = undefined;
        await flush();
        if (!initializing && activeScript(compiled.bundle, 'calculate')) {
            watch?.point('calculate');
            calculating = true;
            ruleId = 'calculate';
            const scriptInput: Json = { submission: operations, prepared: prepared ?? null };
            const previous = clone(state);
            extensions = { calls: [{ kind: 'calculate', name: 'calculate', path: extensionPath('calculate'), input: scriptInput,
                context: { state: previous, beforeState: clone(before), ...(stage ? { stage } : {}) } }] };
            const edits = await functions.run({ id: 'calculate', source: compiled.bundle.scripts!.calculate!, input: scriptInput,
                reads: Object.keys(compiled.definition.initial).map(key => [key]), state, beforeState: before, signal });
            extensions.calls[0].output = edits;
            if (!Array.isArray(edits) || edits.some(item => item && typeof item === 'object' && 'action' in item)) {reject('extension-result', { path: extensionPath('calculate') });}
            const checkedEdits = inspectInput(edits, compiled);
            if (!checkedEdits.ok) {const { code, ...detail } = checkedEdits.diagnostics[0]; reject(code, detail);}
            for (const edit of checkedEdits.input) {
                if (!Object.hasOwn(compiled.definition.initial, pathOf(edit.path)[0])) {reject('unowned-root');}
            }
            const applied = writer.direct(checkedEdits.input, { kind: 'script', id: 'calculate', ...compiled.definition.extensions!.scripts!.calculate! });
            await stabilize('script', applied.changed);
            // Batch triggers may still write. Compare only failed reads across
            // the script boundary, excluding history and later trigger effects.
            const calculated = compiled.plan.triggers.some(({ item }) => item.timing !== 'action') ? clone(state) : state;
            changedByScript = read => !read.before && !equal(observeState(previous, read), observeState(calculated, read));
            calculating = false;
            ruleId = undefined;
        }
        await trigger('batch');
        watch?.point('validation');
        const errors = await validationFailures(compiled, context);
        if (errors.length) {
            const diagnostics = errors.map(({ issue: error, reads }) => {
                const issue: Diagnostic = { ...(stage ? { stage } : {}), ...error };
                if (!changedByScript || !reads.some(changedByScript)) {return issue;}
                extensions!.calls[0].error = issue.code;
                return scriptIssue(issue);
            });
            return { ok: false, diagnostics, items, ...(extensions ? {extensions} : {}) };
        }
        signal?.throwIfAborted();
        const annotations = operations.flatMap((operation, index) => {
            const fields = Object.entries(operation).filter(([name]) => !inputFields(operation).includes(name));
            return fields.length ? [{ index, ...(operation.action ? { action: String(operation.action) } : { path: pathOf(operation.path) }), fields }] : [];
        });
        return { ok: true, state, changes: displayChanges(difference(start, state)), provenance, actions, diagnostics: [], ...(displaced.length ? { displaced } : {}), ...(annotations.length ? { annotations } : {}), ...(extensions ? { extensions } : {}) };
    } catch (error) {
        const detail = diagnostic(error);
        const issue = signal?.aborted ? { code: 'cancelled' } : calculating ? scriptIssue(detail) : { ...(stage ? { stage } : {}), ...(actionId ? { action: actionId } : {}), ...attribution, ...detail,
            ...(ruleId === 'calculate' ? { path: extensionPath('calculate') } : {}),
            ...(ruleId && !detail.rule ? { rule: ruleId } : {}),
            ...(operationIndex === undefined ? {} : { operation: operationIndex, path: detail.path ?? (items?.[operationIndex].item as JsonObject)?.path }),
        };
        if (items && operationIndex !== undefined) {items[operationIndex] = { ...items[operationIndex], status: 'rejected', diagnostics: [issue] };}
        if (extensions && calculating) {extensions.calls[0].error = String(detail.message || detail.code);}
        return { ok: false, diagnostics: [issue], ...(items ? { items } : {}), ...(extensions ? {extensions} : {}) };
    } finally { functions.dispose(); }
}

/** Establish only newly owned public roots. No opening data, triggers or writes to past progress. */
export async function initializeRoots(compiled: Compiled, start: JsonObject, fresh: string[], signal?: AbortSignal): Promise<Result> {
    const state = clone(start), provenance: Success['provenance'] = [];
    const functions = createFunctionRunner();
    try {
        signal?.throwIfAborted();
        const plan = { ...compiled.plan, computations: compiled.plan.computations.filter(node => fresh.includes(String(node.path[0]))) };
        const context: EvaluationContext = { bundle: compiled.bundle, plan, before: start, state, params: {}, signal, functions };
        await createStabilizer(plan, context, provenance)([], { opening: {} });
        return { ok: true, state, changes: displayChanges(difference(start, state)), provenance, actions: [], diagnostics: [] };
    } catch (error) {
        return { ok: false, diagnostics: [signal?.aborted ? { code: 'cancelled' } : diagnostic(error)] };
    } finally { functions.dispose(); }
}

// A draft models a new chat. A supplied continuation state can omit an owned
// root, so the starting values of the definition determine the allowed roots.
export async function settleDraft(compiled: Compiled, state: Json, input: unknown, options: DraftOptions, watch?: EvaluationContext['watch']): Promise<Result> {
    const result = await settle(compiled, state, input, options, watch);
    if (!result.ok) {return result;}
    try {assertOwnedRoots(result.state, Object.keys(compiled.definition.initial));}
    catch (error) {return { ok: false, diagnostics: [diagnostic(error)] };}
    return result;
}

export const initialize = (compiled: Compiled, options: RunOptions & { opening?: number } = {}, watch?: EvaluationContext['watch']) =>
    settleDraft(compiled, initialState(compiled.definition, options.opening), [], { ...options, initialize: true }, watch);

export async function trySettlement(compiled: Compiled, input: unknown, { state, opening, signal, stage, prepared }: RunOptions & { state?: Json; opening?: number } = {}): Promise<Result> {
    const failure = await checkFunctionCompatibility(compiled.bundle.functions, signal);
    if (failure) {return failure;}
    if (state === undefined) {
        const initial = await initialize(compiled, { signal, opening });
        if (!initial.ok) {return initial;}
        state = initial.state;
    }
    return settleDraft(compiled, state, input, { signal, stage, prepared });
}

/** Check every configured start without publishing state or running host scripts. */
export async function checkOpenings(compiled: Compiled, options: RunOptions = {}): Promise<Result> {
    const failure = await checkFunctionCompatibility(compiled.bundle.functions, options.signal);
    if (failure) {return failure;}
    let first: Result | undefined;
    for (let opening = 0; opening < Math.max(1, compiled.definition.openings?.length || 0); opening++) {
        const result = await initialize(compiled, { ...options, opening });
        if (!result.ok) {return { ...result, diagnostics: result.diagnostics.map(issue => ({ ...issue, opening })) };}
        first ??= result;
    }
    if (compiled.definition.openings?.length) {
        const baseline = await settleDraft(compiled, compiled.definition.initial, [], { ...options, initialize: true });
        if (!baseline.ok) {return { ...baseline, diagnostics: baseline.diagnostics.map(issue => ({ ...issue, path: ['initial'] })) };}
    }
    return first!;
}
