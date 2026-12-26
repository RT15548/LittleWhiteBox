import type { Change, Definition, Json, Path } from '../types.js';
import { getAt } from '../engine/data.js';
import { fieldDeclarations, fieldTitle } from '../definition/schema-fields.js';
import { COPY } from './copy.js';

export function fieldLabel(path: Path, state: Json, definition?: Definition, depth = 0) {
    return path.slice(depth).map((key, offset) => {
        const parent = path.slice(0, depth + offset);
        const array = Array.isArray(getAt(state, parent))
            || definition && fieldDeclarations(definition.schema, parent).some(node => node.type === 'array');
        if (array && /^\d+$/.test(key)) {return COPY.position(Number(key));}
        return offset + depth === path.length - 1 && definition ? fieldTitle(definition.schema, path) || key : key;
    }).join(' › ');
}

// One level at a time: a collapsed list never builds DOM for its members.
// Never assume an array slot identifies a person, or infer moves from text.
export function changeTree<T extends { change: Change }>(items: T[], depth = 0) {
    const groups = new Map<string, T[]>();
    for (const item of items) {
        const key = item.change.path[depth];
        const group = groups.get(key);
        if (group) {group.push(item);} else {groups.set(key, [item]);}
    }
    return [...groups.values()].map(group => {
        const path = group[0].change.path;
        let length = depth + 1;
        // Omit a shared namespace. Keep the first real list/object as a branch.
        if (!depth && groups.size === 1 && path.length > 2 && group.every(item => item.change.path.length > 2)) {
            return { items: group, depth: 1, root: true };
        }
        while (length < path.length && group.every(item => item.change.path[length] === path[length])) {length++;}
        return { items: group, depth: length, root: false };
    });
}
