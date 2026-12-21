import type { Compiled, CompiledAction, Field, Json, Path, Pattern, Scope, Write } from '../types.js';
import { activeScript } from '../extensions/definition.js';
import { initialState } from './openings.js';
import { bind, containsAddress, join, read, refine, start, subject, transfer, type Address, type Change, type Member, type Slot } from './local-state.js';
import { changedFields, consumedConflict, emitConflicts, validateParameters, type Consumed, type Pending } from './write-facts.js';
import type { RecordFinding, Report } from './findings.js';
import { position, replace } from './structure.js';
import { actionBoundary, affected, afterRound, changesAt, expire, type Dependency, type Turn } from './timing.js';
import { covers, intersects, patterns, writesOf, functionRead, type Environment } from './references.js';
import { conversionValues, decide, infer, requireValue, type Analysis } from './expression-analysis.js';
import { allows, constant, excluded, kinds, known, literal, missing, present, project, schemaFacts, sources, unknown, type Fact } from './value-facts.js';

export type Targets = Map<Write, Map<Scope, Pattern[]>>;
type Reference = (at: Path, from: string, path: Pattern, evidence: Fact, late: boolean) => void;
const sourced = (fact: Fact, origin: Path, parameter?: Path): Fact =>
    fact.map(item => ({ ...item, origin: item.origin ?? origin, ...(parameter ? { parameter } : {}) }));

export function analyzeWrites(compiled: Compiled, targets: Targets, schema: Fact, reference: Reference, warn: RecordFinding) {
    const { definition, plan } = compiled;
    const script = activeScript(compiled.bundle, 'calculate');
    const parameters = new Map([...compiled.actions.values()].map(action => [action, schemaFacts(action.parameters)]));
    const root = { plan, scope: plan.root };
    const starts = [literal(definition.initial), ...definition.openings?.map((_, i) => literal(initialState(definition, i))) ?? []];
    const boundary = actionBoundary(plan);

    function route(action?: CompiledAction, home?: Scope, collect = false) {
        let window: CompiledAction | undefined;
        let late = !action && script;
        const params = action ? parameters.get(action)! : missing;
        // A future output is not a guarantee about its original input. Keep
        // untouched fields, and hide replaced subtrees until their own step.
        const raw = action?.input.steps.reduce((data, step) => replace(data, step.path, unknown), params);
        let state = start(schema, raw);
        let conflicts: Pending = new Map();
        let dependencies: Dependency[] = [];
        let changes: Pattern[] = [];
        let failed = false;
        function apply(edits: Change[]) {
            const previous = state.values;
            state = transfer(state, edits);
            changes.push(...changesAt(previous, state.values, edits));
            if (!collect) {changedFields(conflicts, state.values, schema, edits);}
        }
        function candidates(ctx: Analysis) {
            const selected = new Map<string, Scope[]>();
            for (const target of action?.targets ?? []) {
                const path = [target.name, 'scope'];
                const tag = read(ctx.state, { space: 'param', path });
                selected.set(target.name, target.choices.filter(scope =>
                    (target.name !== 'self' || scope === home) &&
                    (!target.under || selected.get(target.under)!.includes(scope.parent!)) &&
                    (excluded(tag) || tag.some(item => item.kind === 'missing' || allows(item, scope.name)))));
            }
            return selected;
        }
        // A wildcard describes a schema position. Distinct roles get distinct
        // keys in the current tree until a concrete selector identifies them.
        const identities = new Map<string, Pattern[number]>();
        function locate(path: Pattern, name: string | undefined, ctx: Analysis, key?: Json): Pattern {
            if (!name) {return path;}
            const target = action?.targets.find(t => t.name === name);
            if (target?.under) {path = locate(path, target.under, ctx);}
            const scope = target?.choices.find(s => covers(s.pattern, path));
            if (scope?.kind === 'at') {return path;}
            const i = scope ? scope.pattern.length - 1 : path.findIndex(p => typeof p !== 'string');
            const pattern = path[i];
            if (!pattern || typeof pattern === 'string') {return path;}
            if (target) {
                const selector = action!.input.selectors.get(name)!.at(-1)!;
                key = constant(read(ctx.state, { space: 'param', path: selector }));
            }
            const id = JSON.stringify([name, pattern]);
            if (!identities.has(id)) {identities.set(id, { ...pattern });}
            const result = path.slice();
            result[i] = typeof key === 'number' || typeof key === 'string' ? String(key) : identities.get(id)!;
            return result;
        }
        function narrowed(env: Environment, ctx: Analysis) {
            if (!env.targets?.length) {return env;}
            const selected = candidates(ctx);
            return { ...env, targets: env.targets.map(t => ({ ...t, choices: selected.get(t.name)! })) };
        }
        let consumed: Consumed = new Map();
        const report: Report = (code, at, details, rejected) => {
            if (collect) {return;}
            const conditions = details.conditions ?? state.conditions;
            const conflict = rejected && consumedConflict(conflicts, rejected, consumed, conditions);
            if (!details.conditions && conditions.length) {details = { ...details, conditions };}
            warn(code, at, details, conflict);
        };

        function context(env: Environment, mode: 'convert' | 'action' | 'compute' | 'trigger' | 'constraint',
            member?: Member, resolve?: (address: Address, length: boolean) => void, review = false,
            dependency?: Pick<Dependency, 'reads' | 'window'>): Analysis {
            const hasParams = mode === 'action' || mode === 'convert' || mode === 'compute' && window;
            const localReport: Report = (code, at, details, rejected) => report(code, at, {
                ...details, ...(review ? { phase: 'correction-review' } : {}),
                ...(window ? { action: window.id } : {}), ...(env.scope.parent ? { binding: bind(env.scope.pattern, member).path } : {}),
            }, rejected);
            return { state, report: localReport,
                emptyParameters: mode === 'trigger' || mode === 'constraint', read(expr, at, ctx, length = false) {
                if (dependency && (expr.during || expr.param)) {dependency.window = true;}
                if (expr.during) {
                    if (expr.during !== window?.id) {return { fact: literal(false) };}
                    if (!expr.role) {return { fact: literal(true) };}
                    const subject = expr.of === 'parent' ? env.scope.parent : env.scope;
                    const choices = candidates(ctx).get(expr.role)!;
                    if (!subject || !choices.some(scope => intersects(subject.pattern, scope.pattern) &&
                        subject.pattern.length === scope.pattern.length)) {return { fact: literal(false) };}
                    return { fact: choices.length === 1 && subject.pattern.every(p => typeof p === 'string')
                        ? literal(true) : known('boolean') };
                }
                if (expr.prepared) {
                    const slot: Slot = { space: 'prepared', path: expr.prepared };
                    return { slot, fact: read(ctx.state, slot) };
                }
                if (expr.param) {
                    if (!hasParams || !action) {return { fact: missing };}
                    const path = expr.param;
                    const slot = { space: 'param' as const, path };
                    const data = read(ctx.state, slot);
                    // An absent optional field of a converted literal is not
                    // a misspelling. Only the declaration can exclude its name.
                    const names = excluded(data) ? project(params, path) : data;
                    if (!collect) {reference([...at, 'param'], 'param', path, names, false);}
                    return { slot, fact: excluded(names) ? unknown : sourced(data, [...action.origin, 'parameters'], path) };
                }
                function fieldValue(field: Field, from: string, origin: Path) {
                    const key = checkKey(field, origin, ctx);
                    const name = subject(field) ?? (mode === 'action' && env.scope.parent ? 'self' : undefined);
                    const paths = patterns(narrowed(env, ctx), field);
                    const slots: Slot[] = paths.map(path => ({
                        ...bind(locate(path, name, ctx, key), member, name), space: from === 'before' ? 'before' : 'get',
                    }));
                    const fact = slots.flatMap(slot => {
                        const { path } = slot;
                        // Resolve the authored name even when a current value
                        // shadows its declaration. A condition cannot declare a
                        // missing key, and a later script cannot supply it early.
                        const declaration = project(schema, path);
                        if (!collect) {reference(origin, from, path, declaration, late);}
                        if (slot.space === 'get') {resolve?.(slot, length);}
                        // Resolving an upstream computation can advance the
                        // current snapshot, but keeps this expression's guards.
                        const snapshot = resolve ? { ...ctx.state, values: state.values } : ctx.state;
                        const live = from === 'get' && !Array.isArray(field) && typeof field.of === 'object';
                        const data = read(snapshot, slot, live ?
                            [{ path: path.slice(0, path.length - field.path.length), narrow: present }] : []);
                        if (dependency && slot.space === 'get') {
                            dependency.reads.push(length && data.every(v => v.kind === 'array') ? [...path, 'length'] : path);
                        }
                        return excluded(data) && !data.some(v => v.sourcePath) ? unknown : data;
                    });
                    return { fact, slot: slots.length === 1 ? slots[0] : undefined };
                }
                if (expr.call) {
                    definition.functions[expr.call].reads.forEach((field, i) =>
                        fieldValue(functionRead(field), 'function', ['functions', expr.call!, 'reads', String(i)]));
                    return { fact: unknown };
                }
                const from = expr.before ? 'before' : 'get';
                return fieldValue(expr[from]!, from, [...at, from]);
            } };
        }
        function checkKey(field: Field, at: Path, ctx: Analysis) {
            if (Array.isArray(field) || typeof field.of !== 'object') {return;}
            const { key, in: name } = field.of;
            const address = [...at, 'of', 'key'];
            const array = plan.scopes.some(s => s.parent === plan.root && s.name === name && s.kind === 'items');
            return constant(requireValue(ctx, infer(key, address, ctx), key, address, [array ? 'integer' : 'string']));
        }

        function effects(items: Write[], env: Environment, at: Path, local: Analysis, conditional: boolean, member?: Member) {
            const edits: Change[] = [];
            for (const [index, item] of items.entries()) {
                const origin = [...at, 'effects', String(index)];
                const paths = env.targets?.some(t => t.choices.length > 1)
                    ? writesOf(narrowed(env, local), item) : targets.get(item)!.get(env.scope)!;
                const key = 'path' in item ? checkKey(item.path, [...origin, 'path'], local) : undefined;
                let createdKey: Json | undefined;
                if ('create' in item && item.create.key) {
                    const keyAt = [...origin, 'create', 'key'], key = item.create.key;
                    createdKey = constant(requireValue(local, infer(key, keyAt, local), key, keyAt, ['string']));
                }
                const valueAt = [...origin, 'value'];
                const fact = item.value ? requireValue(local, infer(item.value, valueAt, local), item.value, valueAt,
                    'create' in item ? ['object'] : []) : missing;
                for (const pattern of paths) {
                    const owner = 'path' in item ? subject(item.path) ?? (env.targets && env.scope.parent ? 'self' : undefined)
                        : 'remove' in item ? item.remove.of : item.create.under;
                    const path = locate(pattern, owner, local, key);
                    const last = path.at(-1)!;
                    let create: Member | undefined;
                    if ('create' in item && typeof last !== 'string') {
                        const base = path.slice(0, -1);
                        if (last.index) {
                            createdKey = constant(read(local.state, { space: 'get', path: [...base, 'length'] }));
                        }
                        const id = createdKey === undefined ? { ...last } : String(createdKey);
                        create = { pattern, path: [...base, id] };
                    }
                    const address = create ? { path: create.path, member: create } : bind(path, member, owner);
                    edits.push({ ...address, at: 'remove' in item ? origin : valueAt, remove: 'remove' in item, create, fact,
                        conditional: conditional || paths.length > 1 });
                }
            }
            return edits;
        }

        // All positions are checked against the group input, never against
        // the earlier siblings' prospective edits.
        function positions(edits: Change[]) {
            let valid = true;
            for (const edit of edits) {
                const key = edit.path.at(-1)!;
                const container = read(state, { space: 'get', path: edit.path.slice(0, -1) });
                if (!container.length) {continue;}
                const gap = container.every(item => position(item, key) === 'gap');
                const missingParent = !edit.create && container.every(item => item.sourcePath &&
                    item.kind !== 'object' && item.kind !== 'array' && item.kind !== 'unknown');
                if (!gap && !missingParent) {continue;}
                const origin = edit.remove ? edit.at : edit.at.slice(0, -1);
                report(gap ? 'array-index' : 'missing-parent', origin, { path: edit.path, finding: 'error',
                    evidence: [{ origin, types: kinds(container), sources: sources(container) }] });
                valid = false;
            }
            return valid;
        }

        // Only materialized keys need their own jobs. A moved member keeps
        // its current subtree; only this group's explicit creates may seed.
        function bindings(scope: Scope, created: Member[] = []): (Member | undefined)[] {
            if (!scope.parent) {return [undefined];}
            const parents = bindings(scope.parent, created);
            if (scope.kind === 'at') {return parents;}
            const result: (Member | undefined)[] = [];
            for (const owner of parents) {
                result.push(owner);
                const base = bind(scope.pattern.slice(0, -1), owner).path;
                const keys = new Set(project(state.values, base).flatMap(v => [...v.entries?.keys() ?? []]));
                for (const key of keys) {
                    if (key === scope.pattern.at(-1) || scope.kind === 'items' && key === 'length') {continue;}
                    const path = [...base, key];
                    if (!present(project(state.values, path)).length) {continue;}
                    const born = created.find(m => m.path.length === path.length && containsAddress(m.path, path));
                    result.push(born ?? { pattern: scope.pattern, path });
                }
            }
            return result;
        }

        // Query only upstream values of a computation. In-progress queries
        // cannot supply their own output. Never advance a trigger to a fixed point.
        function stabilize(edits: Change[], windowChanged = false) {
            const created = edits.flatMap(edit => edit.create ?? []);
            const input = state.values;
            const jobs = plan.computations.flatMap(node => bindings(node.scope, created).map(member =>
                ({ node, ...bind(node.path, member) })));
            const dirty = affected(changes, dependencies, windowChanged);
            const current: Dependency[] = [];
            type Job = typeof jobs[number];
            const done = new Set<Job>(), pending = new Set<Job>();
            const reviews: Job[] = [];
            function resolve(address: Address, length: boolean) {
                const path = address.path;
                const base = path.at(-1) === 'length' ? path.slice(0, -1) : length ? path : undefined;
                const arrays = base && project(input, base).filter(v => v.kind === 'array');
                for (const job of jobs) {
                    if (pending.has(job)) {continue;}
                    // Array length observes replacements and potential appends,
                    // never an unrelated update inside an existing element.
                    if (base && arrays?.length) {
                        if (containsAddress(job.path, base) || !job.node.init && job.path.length === base.length + 1 &&
                            containsAddress(base, job.path) && arrays.some(item => position(item, job.path.at(-1)!) === 'can-append')) {
                            compute(job);
                        }
                    } else if (containsAddress(job.path, path) || containsAddress(path, job.path)) {compute(job);}
                }
            }
            function compute(job: Job, review = false) {
                if (!review && done.has(job)) {return;}
                const { path, member, node: { init, scope, item, origin } } = job;
                const correct = 'kind' in item && item.kind === 'correct';
                if (!review) {
                    done.add(job);
                    if (init && action && (!member || !created.includes(member))) {return;}
                    const previous = dependencies.find(edge => edge.path.length === path.length && containsAddress(edge.path, path));
                    if (previous && !created.length && !dirty.some(change => intersects(change, path))) {
                        current.push(previous);
                        return;
                    }
                    if (correct) {
                        for (const other of jobs) {
                            if (other.node.init && other.path.length === path.length && containsAddress(other.path, path)) {compute(other);}
                        }
                    }
                }
                const prior = !init ? missing : member ? read(state, { ...job, space: 'get' }) :
                    starts.flatMap(start => project(start, path));
                if (init && !prior.some(v => v.kind === 'missing' || v.kind === 'unknown')) {return;}
                pending.add(job);
                const dependency = { path, reads: [], window: false };
                const ctx = context({ plan, scope }, 'compute', member, resolve, review, dependency);
                const at = [...origin, 'value'];
                const value = requireValue(ctx, infer(item.value, at, ctx), item.value, at);
                pending.delete(job);
                if (!value.length) {failed = true;}
                if (!init && (!correct || review)) {current.push(dependency);}
                if (!review) {
                    const fact = init ? present(prior).concat(value) : value;
                    apply([{ path, at, fact, member }]);
                    if (correct && value.length) {reviews.push(job);}
                }
            }
            for (const job of jobs) {compute(job);}
            for (const job of reviews) {compute(job, true);}
            dependencies = current;
        }

        stabilize([]);
        if (action && home) {
            if (!collect) {state = { ...state, values: boundary.enter(action, state.values) };}
            const entryDependencies = dependencies, entryFailed = failed;
            let routes = [state];
            for (const step of action.input.steps) {
                const env = context(root, 'convert');
                const at = [...step.origin, 'value'];
                routes = join(routes.flatMap(route => conversionValues(step.value, at, { ...env, state: route })
                    .map(result => transfer(result.state, [{ path: step.path, at, fact: result.fact }], 'param'))));
            }
            if (action.input.steps.length) {
                routes = validateParameters(routes, params, [...action.origin, 'parameters'], report);
            }
            window = action;
            const location = { plan, scope: home, targets: action.targets, parameters: action.parameters };
            const ctx = context(location, 'action');
            const entryConsumed = consumed, entryPending = conflicts;
            const yes = routes.flatMap(route => {
                const local = { ...ctx, state: route };
                for (const target of action.targets) {
                    const choices = candidates(local).get(target.name)!;
                    if (!choices.length) {return [];}
                    if (choices.length === target.choices.length) {continue;}
                    const path = [target.name, 'scope'];
                    local.state = refine(local.state, { space: 'param', path }, values =>
                        values.filter(v => v.kind === 'missing' || choices.some(scope => allows(v, scope.name))));
                }
                return decide(action.requires, [...action.origin, 'requires'], local, true).yes;
            });
            for (const edge of join(yes)) {
                state = edge;
                dependencies = entryDependencies;
                failed = entryFailed;
                changes = [];
                consumed = new Map(entryConsumed);
                conflicts = new Map(entryPending);
                window = action;
                late = false;
                const edits = effects(action.effects, location, action.origin, { ...ctx, state }, false);
                if (!edits.length || !positions(edits)) {continue;}
                if (edits.some(edit => !edit.fact.length)) {
                    apply(edits.filter(edit => edit.fact.length));
                    emitConflicts(conflicts, report, consumed, state.conditions);
                    continue;
                }
                apply(edits);
                stabilize(edits, true);
                finish();
            }
        } else {finish();}

        function triggers(timing: 'batch' | 'action') {
            const turns: Turn[] = [];
            for (const { item, scope, origin, writes } of plan.triggers) {
                if ((item.timing ?? 'batch') !== timing) {continue;}
                for (const member of bindings(scope)) {
                    const env = { plan, scope };
                    const dependency = { reads: [], window: false };
                    const ctx = context(env, 'trigger', member, undefined, false, dependency);
                    const { yes, no, later } = decide(item.when, [...origin, 'when'], ctx, true);
                    const turn: Turn = { reads: dependency.reads, changed: [], writes: writes.map((path, i) =>
                        ({ path: bind(path, member).path, fixed: item.effects[i].value?.literal })) };
                    turns.push(turn);
                    if (later.length) {
                        state = { ...state, values: expire(state.values, turn.writes.map(w => w.path), dependencies) };
                        if (!yes.length) {continue;}
                    }
                    const edits = yes.flatMap(edge =>
                        effects(item.effects, env, origin, { ...ctx, state: edge }, !!no.length || !!later.length || yes.length > 1, member));
                    if (!edits.length || edits.some(edit => !edit.fact.length)) {
                        if (!no.length && !later.length) {failed = true; return [];}
                        continue;
                    }
                    if (!positions(edits)) {failed = true; return [];}
                    changes = turn.changed;
                    apply(edits);
                    stabilize(edits);
                    if (failed) {return [];}
                }
            }
            state = { ...state, values: afterRound(state.values, turns, dependencies) };
            return turns.flatMap(turn => turn.changed);
        }

        function finish() {
            if (window && !failed) {
                const writes = changes;
                const triggered = triggers('action');
                window = undefined;
                changes = [];
                if (!failed) {stabilize([], true);}
                if (collect && !failed) {
                    boundary.publish(action!, state.values, [...writes, ...triggered, ...changes]);
                }
            }
            if (collect) {return;}
            if (!failed) {batch();}
            emitConflicts(conflicts, report, consumed, state.conditions);
        }

        function batch() {
            if (script) {
                late = true;
                state = { ...state, values: state.values.concat(schema) };
            }
            triggers('batch');
            if (failed) {return;}
            for (const { item, scope, origin } of plan.constraints) {
                for (const member of bindings(scope)) {
                    infer(item.test, [...origin, 'test'], context({ plan, scope }, 'constraint', member));
                }
            }
        }
    }
    route();
    // One summary per definition, then one inspection using the shared
    // frontier. No action lists, recursive publication or trigger replay.
    for (const collect of [true, false]) {
        for (const action of compiled.actions.values()) {
            const homes = action.targets.find(t => t.name === 'self')?.choices ?? [action.home];
            for (const scope of homes) {route(action, scope, collect);}
        }
    }
}
