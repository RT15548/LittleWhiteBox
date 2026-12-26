import type { Action, Bundle, Compiled, CompiledAction, Expression, Field, Pattern, Schema, Write } from '../types.js';
import Ajv from 'ajv';
import { FUNCTION_DIRECTORY, definitionSchema, validArity } from './format.js';
import { getLineInfo, parse } from 'acorn';
import { assertJson, clone, pathOf } from '../engine/data.js';
import { diagnostic, reject } from '../engine/diagnostics.js';
import { checkDependencies } from '../engine/dependencies.js';
import { compileTargets, makePlan } from './scopes.js';
import { covers, fieldsOf, patterns, requiredReads, writesOf, type Environment } from './references.js';
import { checkCreationPayload } from './creation-payloads.js';
import { compileInputs } from './action-input.js';
import { checkStages } from './stages.js';
import { activeScript, checkExtensions, checkPreparedScope, usesPrepared, extensionPath } from '../extensions/definition.js';

const createValidator = () => new Ajv({ allErrors: true, strict: true, ownProperties: true });
const validateDefinition = createValidator().compile(definitionSchema);
function compileSchema(ajv: Ajv, schema: Schema) {
    const validate = ajv.compile(schema);
    if ('$async' in validate && validate.$async) {reject('async-schema');}
    return validate;
}

function unique(items: { id: string }[]) {
    const ids = new Set();
    for (const item of items) {
        if (ids.has(item.id)) {reject('duplicate-id', { rule: item.id });}
        ids.add(item.id);
    }
}
function checkExpression(expression: Expression, env: Environment) {
    if (expression.param) {pathOf(expression.param);}
    if (expression.prepared) {pathOf(expression.prepared);}
    for (const ref of [expression.get, expression.before]) {
        if (ref) {checkReference(ref, env);}
    }
    if (expression.op && !validArity(expression.op, expression.args?.length ?? 0)) {reject('expression-arity', { operation: expression.op });}
    for (const item of expression.args || []) {checkExpression(item, env);}
}

function checkReference(ref: Field, env: Environment) {
    patterns(env, ref);
    if (!Array.isArray(ref) && typeof ref.of === 'object') {checkExpression(ref.of.key, env);}
}

// Repeated previews and settlements recompile the same bundle. Keep only the
// last set of valid sources, never ASTs, execution results or per-card history.
let checkedSources = new Set<string>();
function checkFunctionSources(functions: Bundle['functions']) {
    const checked = new Set<string>();
    for (const [functionId, source] of Object.entries(functions)) {
        if (!checkedSources.has(source) && !checked.has(source)) {
            const path = `${FUNCTION_DIRECTORY}${functionId}.js`;
            let program;
            try {
                // Match the expression wrapper in functions-vm without evaluating it.
                program = parse(`(${source}\n)`, { ecmaVersion: 'latest' });
            } catch (error) {
                const message = error instanceof Error ? error.message : String(error);
                if (error instanceof SyntaxError && 'pos' in error && typeof error.pos === 'number') {
                    // Exclude the wrapper and point missing closing tokens at the original EOF.
                    const offset = Math.max(0, Math.min(source.length, error.pos - 1));
                    const { line, column } = getLineInfo(source, offset);
                    reject('function-syntax', { path, functionId, line, column: column + 1,
                        message: message.replace(/ \(\d+:\d+\)$/, '') });
                }
                reject('function-syntax', { path, functionId, message });
            }
            const statement = program.body[0];
            const fn = statement?.type === 'ExpressionStatement' ? statement.expression : undefined;
            if (program.body.length !== 1 || (fn?.type !== 'ArrowFunctionExpression' && fn?.type !== 'FunctionExpression')
                || fn.async || fn.generator) {
                const { line, column } = getLineInfo(source, Math.max(0, (fn?.start ?? 1) - 1));
                reject('function-shape', { path, functionId, line, column: column + 1 });
            }
        }
        checked.add(source);
    }
    checkedSources = checked;
}

interface Inspection {
    expression(expression: Expression, env: Environment, origin: string[]): void;
    effect(effect: Write, paths: Pattern[], env: Environment): void;
}
export function compileDefinition(input: unknown, inspection?: Inspection): Compiled {
    assertJson(input);
    const bundle = clone(input) as unknown as Bundle, { definition, functions } = bundle;
    if (Object.keys(bundle).some(key => !['definition', 'functions', 'tools', 'scripts'].includes(key))) {reject('definition-shape');}
    if (!definition || !functions || typeof functions !== 'object' || Array.isArray(functions)) {reject('definition-shape');}
    if (!validateDefinition(definition)) {reject('definition-schema', { errors: clone(validateDefinition.errors) });}
    for (const [opening, values] of (definition.openings || []).entries()) {
        for (const root of Object.keys(values)) {
            if (!Object.hasOwn(definition.initial, root)) {reject('unowned-root', { path: ['openings', String(opening), root], opening });}
        }
    }
    checkExtensions(bundle);
    const plan = makePlan(definition);
    for (const [name, fn] of Object.entries(definition.functions)) {
        if (!/^[a-zA-Z0-9_-]+$/.test(name) || typeof functions[name] !== 'string' || !functions[name].trim()) {reject('function-missing', { rule: name });}
        for (const field of fn.reads) {if (Array.isArray(field)) {pathOf(field);} else if (field.path.length) {pathOf(field.path);}}
    }
    for (const name of Object.keys(functions)) {if (!Object.hasOwn(definition.functions, name)) {reject('function-undeclared', { rule: name });}}
    checkFunctionSources(functions);
    for (const view of Object.values(definition.views)) {view.paths.forEach(pathOf);}
    const actions = new Map<string, CompiledAction>();
    // Ajv caches by schema object identity. A card is cloned for isolation on
    // each compilation, so keeping this instance globally retains every turn.
    const schemas = createValidator();
    const tools = new Map(Object.entries(definition.extensions?.tools || {}).map(([name, tool]) => [name, compileSchema(schemas, tool.parameters)]));
    const ids = new Map<string, object>();
    const declaredActions = new Set<Action>();
    const roles: { expression: Expression; origin: string[] }[] = [];
    function inspectWindow(expression: Expression, env: Environment, origin: string[], window?: Set<string> | 'conversion') {
        inspection?.expression(expression, env, origin);
        if (expression.during) {
            if (window === 'conversion' || (expression.of === 'parent' && !env.scope.parent)) {
                reject('scope-target', { path: origin, action: expression.during, role: expression.role });
            }
            roles.push({ expression, origin });
            window?.add(expression.during);
            return;
        }
        for (const [index, child] of (expression.args ?? []).entries()) {
            inspectWindow(child, env, [...origin, 'args', String(index)], window);
        }
    }
    const reads = (env: Environment, expression: Expression) => {
        checkExpression(expression, env);
        const refs = fieldsOf(expression, definition, true);
        for (const ref of refs) {checkReference(ref, env);}
        return refs.flatMap(ref => patterns(env, ref));
    };
    const writeKey = (env: Environment, field: Field, origin: string[]) => {
        if (Array.isArray(field) || typeof field.of === 'string') {return [];}
        inspection?.expression(field.of.key, env, [...origin, 'path', 'of', 'key']);
        return reads(env, field.of.key);
    };
    for (const scope of plan.scopes) {
        const local = scope.body;
        if (!local) {continue;}
        const env: Environment = { plan, scope };
        const declarations = [...local.rules ?? [], ...local.actions ?? [], ...local.constraints ?? [], ...local.triggers ?? []];
        unique(declarations);
        for (const item of declarations) {
            if (ids.has(item.id) && ids.get(item.id) !== item) {reject('duplicate-id', { rule: item.id });}
            ids.set(item.id, item);
        }
        for (const entry of local.access ?? []) {
            plan.access.push({ ...entry, path: [...scope.pattern, ...pathOf(entry.path)] });
        }
        for (const section of ['init', 'rules'] as const) {
            for (const [index, item] of (local[section] ?? []).entries()) {
                const origin = [...scope.origin, section, String(index)];
                const path = [...scope.pattern, ...pathOf(item.path)];
                checkPreparedScope(item.value);
                const sources = requiredReads(item.value, definition);
                const during = new Set<string>();
                inspectWindow(item.value, env, [...origin, 'value'], during);
                plan.computations.push({ scope, origin, item, path, sources, during, init: section === 'init', reads: reads(env, item.value) });
                if (section === 'rules') {
                    const rule = local.rules![index];
                    plan.rules.push({ path, id: rule.id, kind: rule.kind });
                }
            }
        }
        for (const [index, item] of (local.constraints ?? []).entries()) {
            inspectWindow(item.test, env, [...scope.origin, 'constraints', String(index), 'test']);
            checkPreparedScope(item.test);
            plan.constraints.push({ item, scope, reads: reads(env, item.test), origin: [...scope.origin, 'constraints', String(index)] });
        }
        for (const [index, item] of (local.triggers ?? []).entries()) {
            const triggerOrigin = [...scope.origin, 'triggers', String(index)];
            const during = new Set<string>();
            inspectWindow(item.when, env, [...triggerOrigin, 'when'], during);
            checkPreparedScope(item.when);
            const accessed = reads(env, item.when), writes: Pattern[] = [];
            for (const [i, effect] of item.effects.entries()) {
                const at = [...triggerOrigin, 'effects', String(i)];
                if (effect.value) {inspectWindow(effect.value, env, [...at, 'value'], during);}
                if (!('path' in effect)) {reject('scope-structure', { rule: item.id });}
                const paths = writesOf(env, effect);
                inspection?.effect(effect, paths, env);
                writes.push(...paths);
                accessed.push(...writeKey(env, effect.path, at), ...reads(env, effect.value)); checkPreparedScope(effect.value);
            }
            plan.triggers.push({ item, scope, reads: accessed, writes, during, origin: triggerOrigin });
        }
        for (const [index, action] of (local.actions ?? []).entries()) {
            if (declaredActions.has(action)) {continue;}
            declaredActions.add(action);
            const origin = [...scope.origin, 'actions', String(index)];
            const { targets, parameters } = compileTargets(plan, action, scope);
            const homes = targets.find(target => target.name === 'self')?.choices ?? [scope];
            const accessed: Pattern[] = [], writes: Pattern[] = [];
            const inspect = (env: Environment, expression: Expression) => {
                if (!activeScript(bundle, 'prepare') && usesPrepared(expression)) {
                    reject('prepared-unavailable', { rule: action.id, path: extensionPath('prepare') });
                }
                accessed.push(...reads(env, expression));
            };
            for (const [i, conversion] of action.conversions.entries()) {
                inspectWindow(conversion.value, { plan, scope: plan.root }, [...origin, 'conversions', String(i), 'value'], 'conversion');
                pathOf(conversion.path);
                inspect({ plan, scope: plan.root }, conversion.value);
            }
            for (const home of homes) {
                const location = { plan, scope: home, targets, parameters };
                inspectWindow(action.requires, location, [...origin, 'requires']);
                inspect(location, action.requires);
                for (const [i, effect] of action.effects.entries()) {
                    const at = [...origin, 'effects', String(i)];
                    if (effect.value) {inspectWindow(effect.value, location, [...at, 'value']);}
                    if ('create' in effect && effect.create.key) {inspectWindow(effect.create.key, location, [...at, 'create', 'key']);}
                    const paths = writesOf(location, effect);
                    inspection?.effect(effect, paths, location);
                    writes.push(...paths);
                    checkCreationPayload(plan, effect, paths, action.id, at);
                    if ('path' in effect) {accessed.push(...writeKey(location, effect.path, at));}
                    if ('create' in effect && effect.create.key) {inspect(location, effect.create.key);}
                    if (effect.value) {inspect(location, effect.value);}
                }
            }
            actions.set(action.id, { ...action, origin, home: scope, parameters, targets, writes, reads: accessed,
                input: compileInputs(action, definition, targets, origin),
                validate: compileSchema(schemas, parameters) });
        }
    }
    for (const { expression, origin } of roles) {
        const action = actions.get(expression.during!);
        if (!action || expression.role && !action.targets.some(t => t.name === expression.role)) {
            reject(action ? 'scope-target' : 'action-missing', { action: expression.during, role: expression.role, path: origin, blame: 'definition' });
        }
    }
    checkStages({ ...plan, actions: [...actions.values()] });
    for (const { item, writes } of plan.triggers) {
        for (const path of writes) {
            // A dynamic target may be outside a fixed writer's address. Protect
            // that writer at execution rather than rejecting every possible target.
            const derived = plan.rules.find(rule => rule.kind === 'derive' && (covers(rule.path, path) || covers(path, rule.path) &&
                path.every(part => typeof part === 'string') && rule.path.every(part => typeof part === 'string')));
            if (derived) {reject('derived-write', { rule: item.id, path, derived: derived.id });}
        }
    }
    checkDependencies(plan);
    return { bundle, definition, plan, actions, tools, validate: compileSchema(schemas, definition.schema) };
}

export function checkDefinition(bundle: unknown) {
    try { compileDefinition(bundle); return { ok: true, diagnostics: [] }; }
    catch (error) { return { ok: false, diagnostics: [diagnostic(error)] }; }
}
