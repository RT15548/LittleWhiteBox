import { create, type ArrayDelta, type Delta, type DiffContext, type Filter, type Options, type ReverseContext } from 'jsondiffpatch';
import { clone } from './data.js';
import { encodeDeltaValue, decodeDeltaValue } from './delta-data.js';
import { digest } from '../definition/digest.js';
import type { Json } from '../types.js';

// Keep literal strings and reversible old values. No text patches or move records.
const options: Options = { arrays: { detectMove: false }, cloneDiffValues: true };
const anchors = create({ ...options, objectHash: digest });
const patcher = create(options);

function removedIndices(delta: NonNullable<Delta>) {
    return Object.keys(delta).filter(key => key.startsWith('_') && key !== '_t').map(key => Number(key.slice(1)));
}

/**
 * Array identity is content-based, not an invented id/name field. The library
 * finds unchanged anchors; unmatched containers between two anchors pair in
 * order so an edited object remains a field edit rather than remove + add.
 * All delta generation and index application still belong to jsondiffpatch.
 */
const matchContainers: Filter<DiffContext> = context => {
    if (!context.leftIsArray || !context.rightIsArray) {return;}
    const left = context.left as Json[], right = context.right as Json[];
    const aligned = anchors.diff(left, right);
    if (!aligned) {context.setResult(undefined).exit(); return;}
    const removed = new Set(removedIndices(aligned));
    const added = new Set(Object.entries(aligned).filter(([key, delta]) => key !== '_t' && !key.startsWith('_') && Array.isArray(delta) && delta.length === 1).map(([key]) => Number(key)));
    const identities = new WeakMap<object, string>();
    let a = 0, b = 0;
    while (a < left.length || b < right.length) {
        const oldGap: number[] = [], newGap: number[] = [];
        while (removed.has(a)) {oldGap.push(a++);}
        while (added.has(b)) {newGap.push(b++);}
        for (let offset = 0; offset < Math.min(oldGap.length, newGap.length); offset++) {
            const oldIndex = oldGap[offset], newIndex = newGap[offset];
            const oldValue = left[oldIndex], newValue = right[newIndex];
            if (oldValue && newValue && typeof oldValue === 'object' && typeof newValue === 'object'
                && Array.isArray(oldValue) === Array.isArray(newValue)) {
                const identity = `edit:${oldIndex}:${newIndex}`;
                identities.set(oldValue, identity); identities.set(newValue, identity);
            }
        }
        if (a < left.length) {a++;}
        if (b < right.length) {b++;}
    }
    context.options = { ...options, objectHash: value => identities.get(value) ?? digest(value) };
};
matchContainers.filterName = 'state3ArrayIdentity';
patcher.processor.pipes.diff.before('arrays', matchContainers);

// jsondiffpatch 0.7.7 compares insertion positions with an already shifted
// index during reverse. Map edits by their rank among the surviving entries
// instead. Numeric child keys arrive in final index order, removals use old indices.
const reverseArrayEdits: Filter<ReverseContext> = context => {
    const { delta, children } = context;
    if (!children || !delta || Array.isArray(delta) || delta._t !== 'a') {return;}
    const removed = removedIndices(delta).sort((a, b) => a - b);
    const reversed: ArrayDelta = { _t: 'a' };
    let inserted = 0, skipped = 0;
    for (const child of children) {
        const key = String(child.childName);
        if (key.startsWith('_')) {
            reversed[Number(key.slice(1))] = child.result;
            continue;
        }
        const index = Number(key);
        if (Array.isArray(child.result) && child.result.length === 3 && child.result[2] === 0) {
            reversed[`_${index}`] = child.result;
            inserted++;
            continue;
        }
        const rank = index - inserted;
        while (skipped < removed.length && removed[skipped] <= rank + skipped) {skipped++;}
        reversed[rank + skipped] = child.result;
    }
    context.setResult(reversed).exit();
};
reverseArrayEdits.filterName = 'state3ReverseArrayEdits';
patcher.processor.pipes.reverse.before('arraysCollectChildren', reverseArrayEdits);

/** Persist the library format directly. null is a JSON-safe no-change delta. */
export type StoredDelta = Exclude<Delta, undefined> | null;
export const difference = (before: Json | undefined, after: Json | undefined): StoredDelta => patcher.diff(encodeDeltaValue(before), encodeDeltaValue(after)) ?? null;
export function applyDifference(state: Json, delta: StoredDelta, reverse = false): Json {
    const encoded = encodeDeltaValue(state), saved = clone(delta) ?? undefined;
    return decodeDeltaValue((reverse ? patcher.unpatch(encoded, saved) : patcher.patch(encoded, saved)) as Json) as Json;
}
