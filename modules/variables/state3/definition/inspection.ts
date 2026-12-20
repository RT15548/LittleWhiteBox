import type { Expression, Path, Pattern, Schema } from '../types.js';
import { collectFindings } from './findings.js';
import { matches } from './creation-payloads.js';
import { compileDefinition } from './compile.js';
import { excluded, project, schemaFacts, type Fact } from './value-facts.js';
import { analyzeWrites, type Targets } from './write-analysis.js';
import { intersects } from './references.js';
import { activeScript } from '../extensions/definition.js';

interface Supply { path: Pattern; value?: Expression; parameters?: Schema }

// A parent replacement can only provide a descendant present in its payload.
// Dynamic payloads stay possible unless a checked parameter explicitly excludes it.
function supplies(source: Supply, path: Pattern) {
    if (source.path.length > path.length || !intersects(source.path, path)) {return false;}
    const suffix = path.slice(source.path.length);
    const value = source.value;
    if (!suffix.length || !value) {return true;}
    if (Object.hasOwn(value, 'literal')) {return !matches(value.literal, suffix).next().done;}
    if (value.param && source.parameters) {
        return !excluded(project(schemaFacts(source.parameters), [...value.param, ...suffix]));
    }
    return true;
}

/** Collect at compile time; diagnose only after all possible writers and targets are available. */
export function inspectDefinition(bundle: unknown, declare?: (expr: Expression, at: Path) => void) {
    const declared = new Set<string>();
    const targets: Targets = new Map();
    const sources: Supply[] = [];
    const compiled = compileDefinition(bundle, {
        expression(expression, _env, at) {
            const key = JSON.stringify(at);
            if (declared.has(key)) {return;}
            declared.add(key);
            if (at.at(-2) !== 'of') {declare?.(expression, at);}
        },
        effect(effect, paths, env) {
            if (!targets.has(effect)) {targets.set(effect, new Map());}
            targets.get(effect)!.set(env.scope, paths);
            if ('remove' in effect) {return;}
            const key = 'create' in effect ? effect.create.key?.literal : undefined;
            for (const path of paths) {
                sources.push({ path: typeof key === 'string' ? [...path.slice(0, -1), key] : path,
                    value: effect.value, parameters: env.parameters });
            }
        },
    });
    const { definition, plan } = compiled;
    const starts = [definition.initial, ...definition.openings ?? []];
    for (const c of plan.computations) {sources.push({ path: c.path, value: c.item.value });}
    for (const entry of plan.access) {if (entry.direct) {sources.push({ path: entry.path });}}
    // calculate runs after all actions and their triggers. A rule that can run
    // again after calculate can still see a temporary field supplied by it.
    const script = activeScript(compiled.bundle, 'calculate');
    const schema = schemaFacts(definition.schema);
    const { record: warn, warnings } = collectFindings(definition);
    const reads = new Map<string, { at: Path; fields: Pattern[]; excluded: boolean; candidates: Set<string>; from: string }>();

    function reference(at: Path, from: string, path: Pattern, evidence: Fact, canReadScript = false) {
        const key = JSON.stringify([at, from]);
        const entry = reads.get(key) ?? { at, from, fields: [] as Pattern[], excluded: true, candidates: new Set<string>() };
        reads.set(key, entry);
        entry.fields.push(path);
        if (!excluded(evidence) || from !== 'param' && (starts.some(start => !matches(start, path).next().done) ||
            from !== 'before' && (canReadScript || sources.some(source => supplies(source, path))))) {
            entry.excluded = false;
        } else {for (const name of evidence.flatMap(v => v.excluded ?? [])) {entry.candidates.add(name);}}
    }
    analyzeWrites(compiled, targets, schema, reference, warn);
    for (const [id, view] of Object.entries(definition.views)) {
        view.paths.forEach((path, i) => reference(['views', id, 'paths', String(i)], 'view', path, project(schema, path), script));
    }
    for (const entry of reads.values()) {
        if (entry.excluded && entry.fields.length) {
            warn('unresolved-field', entry.at, { from: entry.from, path: entry.fields[0], candidates: [...entry.candidates].slice(0, 8) });
        }
    }
    return { compiled, warnings: warnings() };
}
