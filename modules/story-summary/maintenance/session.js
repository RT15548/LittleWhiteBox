import { iterateMemoryRecords, sameMemory, MEMORY_COLLECTIONS } from './domain.js';
import { applyEdits, partitionDraft, projectDraft } from './draft.js';
import { createEvidenceReader } from './evidence.js';
import { isUserHidden } from '../data/message-visibility.js';
import { stripEventSourceMarkers } from '../data/events.js';
import { MemoryMaintenanceError, requireMemory } from './errors.js';
import { compareCards, compareHandles, eventSourceRange, projectEventCard, projectMemoryRecord, memoryPolicy, recordHandle } from './records.js';
import { maintenanceTask, memoryOwnership, subtractRanges, unionRanges, overlaps } from './ranges.js';
import { buildMemoryOpening } from './opening.js';
import { ARC_PROGRESS_MAX } from '../generate/arc-progress.js';
import { MEMORY_TOOLS } from './tools.js';
import { normalizeToolArguments, validateToolArguments } from './arguments.js';
import { MEMORY_PAGE_CHARS, MEMORY_PAGE_SIZE, OPENING_TOKENS } from './limits.js';
import { projectMaintenanceResult } from './result.js';

export { projectMemoryRecord } from './records.js';
export { MEMORY_PAGE_CHARS, MEMORY_PAGE_SIZE, OPENING_TOKENS } from './limits.js';

const generation = ({ maintenance: _receipts, source: _sourceProof, ...batch }) => batch;
export function createMemorySession({ chatId, chat, json, atoms, l0Index, cutoff, start = 0, store,
    filterRules = [], openingTokens = OPENING_TOKENS }) {
    let source = { json: json || {}, atoms }, history = store?.summaryHistory || [];
    const originalBatches = history.filter(batch => batch.endMesId <= cutoff).map(generation);
    // An assignment lasts one run. Only confirmed receipts survive it.
    const assignment = maintenanceTask(history, cutoff);
    // Extraction reuses positional keys after a clear. The floor's extraction
    // stamp distinguishes the new contents even if the key is identical.
    const openingIndex = l0Index?.byFloor;
    const openingAnchors = new Map(atoms.map(atom => [atom.atomId, openingIndex?.[atom.floor]?.updatedAt]));
    let activeAnchors = new Set(openingAnchors.keys());
    const policy = memoryPolicy(filterRules), evidence = createEvidenceReader(() => chat, cutoff, filterRules);
    const excerpts = new Map();
    const confirmedOperations = [], acknowledged = new Set();
    let pending = null, lastMemoryPage;
    let latestBatch = history.at(-1), owner = memoryOwnership(history, cutoff);
    const ensurePending = () => pending ||= { steps: [], completions: [], note: '' };
    const task = ({ includeStaged = false } = {}) => {
        if (!includeStaged || acknowledged.size) return maintenanceTask(history, cutoff);
        if (!pending?.completions.length) return { ...assignment };
        const remaining = subtractRanges(assignment.pending, pending.completions);
        return { ...assignment, pending: remaining, completed: unionRanges([...assignment.completed, ...pending.completions]),
            stagedCompletions: pending.completions };
    };
    function affectedBySource(change, floor, supplied) {
        const values = [change.before, change.after].filter(Boolean);
        if (change.collection === 'anchors') return values.some(value => value.floor + 1 === floor);
        if (change.collection === 'events') {
            const spans = values.map(eventSourceRange);
            if (spans.every(Boolean)) return spans.some(span => span.from <= floor && floor <= span.to);
        }
        return evidence.seenBy(floor, supplied);
    }
    function recheckSources(current) {
        refresh(current);
        const floors = evidence.changedFloors();
        const review = { floors, withdrawn: [], rawFloors: floors.filter(evidence.rawRequired) };
        if (!floors.length || !pending) return review;
        pending.completions = subtractRanges(pending.completions, floors.map(floor => ({ from: floor, to: floor })));
        const affected = new Set();
        for (const { operation, supplied } of pending.steps) {
            for (const change of operation.changes) {
                if (floors.some(floor => affectedBySource(change, floor, supplied))) affected.add(recordHandle(change));
            }
        }
        if (affected.size) {
            const { retained, removed } = partitionDraft(pending.steps, affected);
            pending.steps = retained;
            pending.note = '';
            review.withdrawn = removed.map(({ operation: { collection, key } }) => ({ collection, key }));
        }
        return review;
    }

    function ownsHistory(current) {
        const batches = current.store?.summaryHistory || [];
        return current.cutoff >= cutoff && (originalBatches.length
            ? originalBatches.every((batch, index) => batches[index] && sameMemory(batch, generation(batches[index])))
            : current.cutoff === cutoff);
    }
    function assertBoundary(current) { requireMemory(current.chatId === chatId && ownsHistory(current), 'conflict'); }
    function refresh(current) {
        if (!current) return;
        assertBoundary(current);
        const anchorsChanged = source.atoms !== current.atoms || l0Index !== current.l0Index;
        source = { json: current.json || {}, atoms: current.atoms };
        history = current.store?.summaryHistory || history;
        if (history.at(-1) !== latestBatch) {
            latestBatch = history.at(-1);
            owner = memoryOwnership(history, cutoff);
        }
        chat = current.chat; l0Index = current.l0Index;
        // Published lists are replaced, not edited in place. Reading several
        // tools against one publication should not rescan the whole anchor set.
        if (!anchorsChanged || !activeAnchors.size) return;
        const retained = new Set();
        for (const atom of source.atoms) {
            if (activeAnchors.has(atom.atomId) && openingAnchors.get(atom.atomId) === l0Index?.byFloor?.[atom.floor]?.updatedAt) {
                retained.add(atom.atomId);
            }
        }
        if (pending && retained.size !== activeAnchors.size) {
            // Anchor edits have no cross-record dependencies. A cleared row
            // no longer needs a correction, even if its slot has been reused.
            pending.steps = pending.steps.filter(({ command }) => command.collection !== 'anchors' || retained.has(command.key));
        }
        activeAnchors = retained;
    }
    function workingDraft() {
        return projectDraft(source, pending?.steps || [], cutoff, owner);
    }
    function prepareSave(current, automatic) {
        refresh(current);
        const review = automatic ? recheckSources() : null;
        const { memory, operations, skipped } = workingDraft();
        const unavailable = skipped.flatMap(({ operation }) => operation.changes.map(change => {
            const value = change.before ?? change.after;
            return (change.collection === 'events' && eventSourceRange(value)) || owner({ ...change, value }).range;
        }));
        const later = source.atoms.filter(atom => atom.floor <= cutoff && !activeAnchors.has(atom.atomId))
            .map(atom => ({ from: atom.floor + 1, to: atom.floor + 1 }));
        const completions = subtractRanges(pending.completions, [...unavailable, ...later]);
        if (review) review.remaining = task({ includeStaged: true }).pending;
        return { memory, operations, completions, review, deferredAnchors: unionRanges(later), skipped: skipped.length,
            note: skipped.length ? '' : pending.note, outcome: pending.outcome };
    }

    /** Keep at most one page of references; project only records that can be returned. */
    function readMemory({ collection, key, query = '', ranges, cursor, limit = MEMORY_PAGE_SIZE, textOffset = 0, view = 'full' } = {}, current) {
        refresh(current);
        requireMemory(view !== 'cards' || collection === 'events', 'invalid_arguments', '', 'view');
        ranges?.forEach((range, index) => {
            requireMemory(range.to >= range.from, 'invalid_arguments', '', `ranges[${index}].to`);
            requireMemory(range.from >= 1 && range.to <= cutoff + 1, 'source_boundary', '', `ranges[${index}].to`);
        });
        const selected = [], needle = query.toLocaleLowerCase();
        const compare = view === 'cards' ? compareCards : compareHandles;
        let total = 0, eligible = 0;
        for (const record of iterateMemoryRecords(workingDraft().memory, collection ? [collection] : MEMORY_COLLECTIONS)) {
            if (record.collection === 'anchors' && (record.value.floor > cutoff || !activeAnchors.has(record.key))) continue;
            if (key && record.key !== key) continue;
            const responsibility = owner(record);
            if (ranges && !ranges.some(range => overlaps(responsibility.range, range))) continue;
            const handle = recordHandle(record);
            if (needle && !JSON.stringify(projectMemoryRecord(record, history, responsibility).value).toLocaleLowerCase().includes(needle)) continue;
            total++;
            if (!limit) continue;
            if (cursor) {
                const position = compare(handle, cursor);
                if (position < 0 || (position === 0 && !textOffset)) continue;
            }
            eligible++;
            if (selected.length > limit && compare(handle, recordHandle(selected.at(-1).record)) > 0) continue;
            let at = selected.findIndex(item => compare(recordHandle(item.record), handle) > 0);
            if (at < 0) at = selected.length;
            if (at <= limit) selected.splice(at, 0, { record, responsibility });
            if (selected.length > limit + 1) selected.pop();
        }
        if (!limit) return { items: [], total, next: null };
        if (key && !total) throw new MemoryMaintenanceError('record_missing', '', 'key');
        if (cursor && textOffset) requireMemory(selected.length && recordHandle(selected[0].record) === cursor, 'record_missing', '', 'cursor');
        const items = [];
        let budget = MEMORY_PAGE_CHARS, next = null, restarted = false;
        for (const { record, responsibility } of selected.slice(0, limit)) {
            const handle = recordHandle(record);
            const projected = view === 'cards' ? projectEventCard(record) : projectMemoryRecord(record, history, responsibility);
            const text = JSON.stringify(projected);
            let begin = items.length ? 0 : textOffset;
            if (begin) {
                const previous = excerpts.get(handle);
                requireMemory(previous?.offset === begin, 'invalid_arguments', '', 'textOffset');
                if (previous.text !== text) { begin = 0; restarted = true; }
            }
            if (items.length && text.length > budget) { next = { cursor: recordHandle(items.at(-1)) }; break; }
            if (begin || text.length > budget) {
                const end = Math.min(text.length, begin + Math.max(1, budget - 300));
                if (end < text.length) excerpts.set(handle, { text, offset: end });
                else excerpts.delete(handle);
                items.push({ collection: record.collection, key: record.key, excerpt: text.slice(begin, end), nextTextOffset: end < text.length ? end : null });
                next = end < text.length ? { cursor: handle, textOffset: end } : eligible > items.length ? { cursor: handle } : null;
                break;
            }
            excerpts.delete(handle);
            items.push(projected); budget -= text.length;
        }
        if (!next && eligible > items.length && items.length && !items.at(-1).nextTextOffset) next = { cursor: recordHandle(items.at(-1)) };
        if (next) next = { ...(collection ? { collection } : {}), ...(key ? { key } : {}), ...(query ? { query } : {}),
            ...(ranges ? { ranges } : {}), ...(view === 'cards' ? { view } : {}), limit, ...next };
        return { items, total, next, ...(restarted ? { restarted } : {}) };
    }
    function initial(tokenBudget = openingTokens) {
        return buildMemoryOpening({ task: assignment, read: readMemory,
            maxTokens: Math.min(tokenBudget, openingTokens, OPENING_TOKENS) });
    }
    function complete({ from, to }) {
        requireMemory(from >= 1 && to >= from && to <= cutoff + 1, 'source_boundary', '', 'to');
        const taskWithDraft = task({ includeStaged: true });
        const requested = subtractRanges([{ from, to }], taskWithDraft.completed);
        if (!requested.length) return { status: 'unchanged', task: taskWithDraft };
        const draft = ensurePending();
        draft.completions = unionRanges([...draft.completions, ...requested]);
        return { status: 'staged', changed: 0, task: task({ includeStaged: true }) };
    }
    function submit(args, review) {
        try {
            validateToolArguments(args, MEMORY_TOOLS.find(tool => tool.function.name === 'EditMemory').function.parameters);
            if (!args.edits.length) {
                if (pending && args.note) pending.note = args.note;
                return { status: 'unchanged', changed: 0 };
            }
            const errors = [];
            const commands = args.edits.flatMap((operation, index) => {
                try {
                    const { kind, collection, key, removeIds } = operation;
                    if (collection === 'anchors' && !activeAnchors.has(key)) {
                        if (openingAnchors.has(key)) return [];
                        throw new MemoryMaintenanceError('record_missing', '', 'key');
                    }
                    if (kind === 'delete') {
                        requireMemory(operation.patch === undefined && removeIds === undefined, 'invalid_operation');
                    } else requireMemory(operation.patch, 'invalid_arguments', '', 'patch');
                    if (kind !== 'merge') requireMemory(removeIds === undefined, 'invalid_arguments', '', 'removeIds');
                    const patch = structuredClone(operation.patch || {});
                    // A copied marker would override the span inherited from all joined cards.
                    if (review?.view === 'cards' && patch.summary) patch.summary = stripEventSourceMarkers(patch.summary);
                    if (collection === 'facts' && Object.hasOwn(patch, 'isState')) { patch._isState = patch.isState; delete patch.isState; }
                    if (collection === 'arcs' && Object.hasOwn(patch, 'progress')) patch.progress /= ARC_PROGRESS_MAX;
                    return [{ kind, collection, key, ...(removeIds ? { removeIds } : {}), ...(operation.patch ? { patch } : {}),
                        ...(kind === 'merge' && review?.view === 'cards' ? { adjacentOnly: true } : {}) }];
                } catch (error) {
                    if (!(error instanceof MemoryMaintenanceError)) throw error;
                    error.entry = `edits[${index}]`; error.field ||= 'patch'; errors.push(error);
                    return [];
                }
            });
            if (errors.length) throw MemoryMaintenanceError.batch(errors, ['records', 'references']);
            const { steps } = applyEdits(workingDraft().memory, commands, cutoff, owner, evidence.suppliedCount);
            const changed = steps.length;
            if (changed) ensurePending().steps.push(...steps);
            if (pending && args.note) pending.note = args.note;
            return { status: changed ? 'staged' : 'unchanged', changed };
        } catch (error) {
            if (!(error instanceof MemoryMaintenanceError)) throw error;
            return { status: 'needs_fix', rejected: error.rejected || [{ entry: error.entry || error.field?.match(/^edits\[\d+\]/u)?.[0] || 'arguments',
                field: error.field || 'arguments', code: error.code, message: error.message,
                ...(error.expected ? { expected: error.expected } : {}) }], unchecked: error.unchecked || [] };
        }
    }
    function runTool(name, args = {}, current, review) {
        const tool = MEMORY_TOOLS.find(item => item.function.name === name);
        if (!tool) throw new MemoryMaintenanceError('unknown_tool', name, 'name');
        refresh(current);
        args = normalizeToolArguments(args, tool.function.parameters);
        if (name === 'EditMemory') return submit(args, review);
        validateToolArguments(args, tool.function.parameters);
        if (name === 'CompleteMaintenance') return complete(args);
        if (name === 'ReadMemory') {
            const page = readMemory(args);
            // Keep a collection scan's position across targeted lookups and context compaction.
            // A read receipt says nothing about which records the agent finished processing.
            if (args.collection && !args.key && !args.query && !args.ranges && args.limit !== 0 && (page.next || args.cursor)) {
                lastMemoryPage = { collection: args.collection, view: args.view || 'full',
                    firstKey: page.items[0]?.key, lastKey: page.items.at(-1)?.key, next: page.next };
            }
            return page;
        }
        if (name === 'SearchSource') return evidence.search(args);
        if (name === 'ReadSource') return evidence.read(args);
    }
    function coverage() {
        const indexed = new Set(atoms.filter(atom => openingAnchors.has(atom.atomId)).map(atom => atom.floor));
        const missingAnchors = [];
        for (let floor = start; floor <= Math.min(cutoff, chat.length - 1); floor++) {
            const status = openingIndex?.[floor]?.status;
            if (chat[floor]?.is_user || isUserHidden(chat[floor]) || indexed.has(floor) || ['ok', 'empty'].includes(status)) continue;
            missingAnchors.push({ floor: floor + 1, status: status || 'missing' });
        }
        return { supplied: evidence.ranges(), missingAnchors };
    }
    return { chatId, cutoff, start, evidence, policy,
        get lastMemoryPage() { return lastMemoryPage; },
        get operations() { return confirmedOperations; },
        get hasPending() { return !!pending && !!(pending.steps.length || pending.completions.length || pending.outcome); },
        get stagedCount() { return pending?.steps.length || 0; }, get savedCount() { return confirmedOperations.length; },
        get stagedCompletions() { return pending?.completions || []; },
        coverage, runTool, initial, task, ownsHistory, assertBoundary, prepareSave, recheckSources,
        inputProvided: evidence.inputProvided,
        discard() { pending = null; excerpts.clear(); },
        acknowledge(saved) {
            const { current, receipt } = saved, id = receipt.id;
            if (acknowledged.has(id)) return;
            if (!pending) return;
            confirmedOperations.push(...projectMaintenanceResult(saved.receipts).operations);
            acknowledged.add(id);
            refresh(current); pending = null; excerpts.clear();
        },
        conclude(outcome) {
            const draft = ensurePending();
            draft.note = outcome.summary || draft.note;
            draft.outcome = { status: outcome.status, ...(outcome.code ? { code: outcome.code } : {}),
                ...(outcome.error ? { error: structuredClone(outcome.error) } : {}) };
        },
    };
}
