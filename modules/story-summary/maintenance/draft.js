import { editMemoryBatch } from './domain.js';
import { MemoryMaintenanceError } from './errors.js';
import { recordHandle } from './records.js';
import { factKey } from '../data/fact-predicates.js';

// New lists are atomic. A step keeps the instruction, not a replacement row.
// Its original changes identify related steps if a target disappears.
export function applyEdits(memory, commands, cutoff, owner, supplied) {
    const result = editMemoryBatch(memory, commands, cutoff);
    const steps = [];
    for (const [index, { changes, key }] of result.results.entries()) {
        if (!changes.length) continue;
        const command = commands[index];
        // A merge may also redirect a cause on a card in a later batch.
        if (changes.some(change => owner({ ...change, value: change.before ?? change.after }).range.to > cutoff + 1)) {
            const error = new MemoryMaintenanceError('later_batch', '', 'key');
            error.entry = `edits[${index}]`;
            error.affected = [command];
            throw error;
        }
        steps.push({ command, supplied, operation: { kind: command.kind, collection: command.collection, key, changes } });
    }
    return { memory: result.memory, steps };
}

// A rename, merge, or removal of a causal link may span several instructions.
// Follow both directions regardless of the order in which they were submitted.
export function partitionDraft(steps, affected) {
    const byHandle = new Map(), removed = new Set();
    const deleted = new Set(steps.flatMap(({ operation }) => operation.changes
        .filter(change => change.collection === 'events' && change.after === null).map(change => change.key)));
    const dependencies = steps.map(({ command, operation }, index) => {
        const handles = new Set([recordHandle(command), ...operation.changes.map(recordHandle)]);
        for (const key of command.removeIds || []) handles.add(recordHandle({ collection: 'events', key }));
        for (const change of operation.changes) {
            // Changing a fact's subject/predicate and removing the former
            // occupant of that pair must succeed or be withdrawn together.
            if (change.collection === 'facts') {
                for (const value of [change.before, change.after]) if (value) handles.add('factPair:' + factKey(value));
            }
            if (change.collection !== 'events') continue;
            for (const key of change.before?.causedBy || []) {
                if (deleted.has(key) && !change.after?.causedBy?.includes(key)) handles.add(recordHandle({ collection: 'events', key }));
            }
        }
        for (const handle of handles) {
            if (!byHandle.has(handle)) byHandle.set(handle, []);
            byHandle.get(handle).push(index);
        }
        return handles;
    });
    for (const handle of affected) for (const index of byHandle.get(handle) || []) {
        if (removed.has(index)) continue;
        removed.add(index);
        for (const key of dependencies[index]) affected.add(key);
    }
    return { retained: steps.filter((_, index) => !removed.has(index)), removed: steps.filter((_, index) => removed.has(index)) };
}

// Project reads and the final save through the same domain rules. Only a
// structural rejection can remove work. Every retry shrinks the local list;
// no model request or persistence operation happens here.
export function projectDraft(memory, steps, cutoff, owner) {
    const skipped = [];
    while (steps.length) {
        try {
            const result = applyEdits(memory, steps.map(step => step.command), cutoff, owner);
            return { memory: result.memory, operations: result.steps.map(step => step.operation), skipped };
        } catch (error) {
            if (!(error instanceof MemoryMaintenanceError) || !error.affected) throw error;
            const { retained, removed } = partitionDraft(steps, new Set(error.affected.map(recordHandle)));
            if (!removed.length) throw error;
            skipped.push(...removed);
            steps = retained;
        }
    }
    return { memory, operations: [], skipped };
}
