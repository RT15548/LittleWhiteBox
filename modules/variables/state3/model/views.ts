import type { Compiled, Definition, Json, Path, Pattern, UpdateStage } from '../types.js';
import { allowsStage, directWriteScopes } from '../definition/stages.js';
import { reject } from '../engine/diagnostics.js';
import { clone } from '../engine/data.js';
import { covers, intersects } from '../definition/references.js';

const authoredScripts = (definition: Definition) => Object.entries(definition.extensions?.scripts || {})
    .filter(([, entry]) => entry.enabled).map(([phase, { description }]) => ({ phase, description }));

// How the world works around the selected fields: the RP model narrates with
// these facts, while submission instructions stay in the update view.
function worldFacts({ definition, actions, plan }: Compiled, paths: Path[]) {
    const touches = (items: Pattern[]) => items.some(item => paths.some(path => intersects(path, item)));
    const unique = (items: string[]) => [...new Set(items)];
    return {
        rules: unique(plan.computations.flatMap(({ item, path, reads }) =>
            'description' in item && touches([path, ...reads]) ? [item.description] : [])),
        actions: [...actions.values()].filter(action => touches([...action.reads, ...action.writes])).map(({ description }) => description),
        triggers: unique(plan.triggers.filter(({ reads, writes }) => touches([...reads, ...writes])).map(({ item }) => item.description)),
        constraints: unique(plan.constraints.filter(({ reads }) => touches(reads)).map(({ item }) => item.description)),
        ...(authoredScripts(definition).length ? { scripts: authoredScripts(definition) } : {}),
    };
}

export function buildDescriptionView(compiled: Compiled, sections = Object.keys(compiled.definition.views)) {
    const definition = compiled.definition;
    if (sections.some(id => !Object.hasOwn(definition.views, id))) {reject('view-selection');}
    const paths = sections.flatMap(id => definition.views[id].paths);
    return { name: definition.name,
        sections: sections.map(id => ({ id, description: definition.views[id].description, paths: clone(definition.views[id].paths) })),
        fields: compiled.plan.access.filter(entry => paths.some(path => intersects(path, entry.path)))
            .map(({ path, description }) => ({ path: clone(path), description })),
        ...worldFacts(compiled, paths),
    };
}

export function buildUpdateView(compiled: Compiled, state: Json, stage?: UpdateStage) {
    const { definition, plan } = compiled, scopes = directWriteScopes(plan, stage);
    const actions = [...compiled.actions.values()].filter(action => allowsStage(plan, action, stage));
    return { name: definition.name, state: clone(state), schema: clone(definition.schema),
        writable: clone(scopes),
        ...(plan.scopes.length > 1 ? { scopes: plan.scopes.slice(1).map(scope => ({ name: scope.name, kind: scope.kind, path: scope.pattern, managed: !!scope.body })) } : {}),
        actions: actions.map(({ id, description, targets, input }) => ({ id, description,
            ...(input.steps.some(step => step.supplied) ? { supplied: input.steps.filter(step => step.supplied).map(step => step.path) } : {}),
            ...(targets.length ? {
            targets: targets.map(({ name, under, choices }) => ({ name, ...(under ? { under } : {}), scopes: [...new Set(choices.map(scope => scope.name))] })),
        } : {}) })),
        fields: plan.access.map(entry => {
            // One member can be excluded without blocking the whole field pattern.
            const direct = scopes.some(scope => covers(scope.path, entry.path) &&
                !scope.excluded.some(path => covers(path.slice(0, entry.path.length), entry.path)));
            const write = [
                ...(direct ? ['direct'] : []),
                ...actions.filter(action => action.writes.some(path => intersects(path, entry.path))).map(action => action.id),
            ];
            return { path: clone(entry.path), write, description: entry.description, ...((write.length || scopes.some(scope => intersects(scope.path, entry.path))) && entry.update ? { update: entry.update } : {}) };
        }),
        triggers: plan.triggers.map(({ item: { id, description, timing }, scope }) => ({ id, description, timing: timing || 'batch', ...(scope.name ? { scope: scope.name } : {}) })),
        rules: plan.computations.flatMap(({ item, path }) => 'id' in item ? [{ id: item.id, kind: item.kind, path: clone(path), description: item.description }] : []),
        constraints: plan.constraints.map(({ item: { id, description }, scope }) => ({ id, description, ...(scope.name ? { scope: scope.name } : {}) })),
        functions: Object.entries(definition.functions).map(([id, fn]) => ({ id, description: fn.description })),
        ...(authoredScripts(definition).length ? { scripts: authoredScripts(definition) } : {}),
    };
}
