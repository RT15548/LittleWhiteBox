import type { Json, JsonObject, Path, Snapshot } from '../types.js';
import { clone, getAt, setAt } from '../engine/data.js';
import { shiftedPaths } from '../engine/effects.js';
import { reject } from '../engine/diagnostics.js';

export type PanelEdit = { path: (string | number)[] } & ({ remove: true } | { value: Json });

/** Player edits are data changes, not gameplay inputs. Only owned roots enter the receipt. */
export function editCandidate(snapshot: Snapshot, edits: PanelEdit[]) {
    const state = clone(snapshot.state), displaced: Path[] = [];
    const native: Record<string, Json | undefined> = Object.create(null);
    for (const edit of edits) {
        const path = edit.path.map(String), remove = 'remove' in edit;
        if (!snapshot.history?.roots.includes(path[0])) {
            // Mixed local import/clear: keep native values outside the history, publish together.
            if (path.length !== 1) {reject('unowned-root', { path });}
            native[path[0]] = remove ? undefined : edit.value;
            continue;
        }
        const previous = getAt(state, path);
        const shifted = remove ? shiftedPaths(state, { path, structural: 'remove' }) : [];
        const value = remove ? undefined : edit.value;
        setAt(state, path, value, remove);
        if (shifted.length) {displaced.push(...shifted);}
        else if (remove || previous && typeof previous === 'object' || value && typeof value === 'object') {
            displaced.push(path);
        }
    }
    return { state: state as JsonObject, displaced, native };
}
