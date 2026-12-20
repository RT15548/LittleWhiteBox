import type { Binding, Json, Path } from '../types.js';
import { contains, getAt } from './data.js';

/** Opening overlays and existing chat roots can coexist. Only a new object receives seeds. */
export interface Creation {
    opening?: { existing?: Json; replaced?: Path[]; seedFields?: ReadonlySet<string> };
    added?: Path[];
}

export function needsInitialValue(creation: Creation, state: Json, binding: Binding, path: Path) {
    if (getAt(state, path) !== undefined) {return false;}
    if (creation.opening) {
        const { existing, replaced, seedFields } = creation.opening;
        return getAt(existing, binding.path) === undefined || Boolean(seedFields?.has(JSON.stringify(path))
            || replaced?.some(root => contains(root, binding.path)));
    }
    return creation.added?.some(root => contains(root, binding.path)) ?? false;
}
