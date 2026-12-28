import { requireMemory } from './errors.js';
import { applyTextFilterRules } from '../data/text-filter-rules.js';
import { isUserHidden } from '../data/message-visibility.js';

export const SOURCE_PAGE_CHARS = 10000;
const sourceRecord = (message, index) => ({
    floor: index + 1, name: String(message?.name || ''), role: message?.is_user ? 'user' : 'assistant',
    text: String(message?.mes || ''),
});

/** Read live dialogue inside the fixed summary boundary, never an opening snapshot. */
export function createEvidenceReader(readChat, cutoff, filterRules = []) {
    requireMemory(Number.isInteger(cutoff) && cutoff >= 0, 'source_boundary');
    const prepared = [];
    // A tool result becomes evidence for a decision on the next model request.
    // A second tool in the same response still acts on the previous version.
    const readSources = new Map(), outgoing = [];
    let supplied = 0;
    const story = record => record.story ??= applyTextFilterRules(record.text, filterRules);
    const matches = (a, b, view) => !a.hidden && a.role === b.role && a.name === b.name
        && (a.text === b.text || view === 'story' && story(a) === story(b));
    function receive({ record, view, start, end }) {
        const old = readSources.get(record.floor);
        const accept = () => readSources.set(record.floor, { record, view, firstSeen: old?.firstSeen ?? supplied });
        if (!old || record.hidden) return accept();
        // Search excerpts establish an observation, never a replacement.
        if (start === undefined || old.view === 'raw' && view !== 'raw') return;
        if (matches(old.record, record, old.view)) return accept();
        // Only a changed floor requires a complete reread. Never join pages
        // from two different versions, or offsets from two different views.
        const page = old.review;
        const offset = page?.view === view && matches(page.record, record, view) ? page.offset : 0;
        old.review = { record, view, offset: start <= offset ? Math.max(offset, end) : offset };
        if (old.review.offset === (view === 'raw' ? record.text : story(record)).length) accept();
    }
    return {
        cutoff,
        inputProvided() {
            supplied = prepared.length;
            for (const page of outgoing) receive(page);
            outgoing.length = 0;
        },
        ranges: () => structuredClone(prepared.slice(0, supplied)),
        get hasSources() { return readSources.size > 0; },
        get suppliedCount() { return supplied; },
        seenBy: (floor, count) => readSources.get(floor)?.firstSeen <= count,
        rawRequired: floor => readSources.get(floor)?.view === 'raw',
        changedFloors() {
            const chat = readChat(), changed = [];
            for (const [floor, old] of readSources) {
                const message = chat[floor - 1];
                if (!message) { changed.push(floor); continue; }
                if (isUserHidden(message)) {
                    if (!old.record.hidden) changed.push(floor);
                    continue;
                }
                const current = sourceRecord(message, floor - 1);
                if (!matches(old.record, current, old.view)) changed.push(floor);
                else if (old.record.text !== current.text) old.record = current;
            }
            return changed;
        },
        read({ floor, to = floor, offset = 0, view = 'story', limit = SOURCE_PAGE_CHARS } = {}) {
            requireMemory(Number.isInteger(floor) && floor >= 1 && Number.isInteger(to) && to >= floor && to <= cutoff + 1, 'source_boundary', '', 'floor');
            requireMemory(Number.isInteger(offset) && offset >= 0 && ['story', 'raw'].includes(view)
                && Number.isInteger(limit) && limit >= 0, 'invalid_arguments', '', 'offset');
            const chat = readChat(), items = [], ranges = [], sources = [];
            let budget = limit, next = null;
            for (let current = floor; current <= to; current++) {
                requireMemory(chat[current - 1], 'source_missing', '', 'floor');
                if (isUserHidden(chat[current - 1])) {
                    // A reread can report the absence of a previously visible floor.
                    // Do not expose its text or count it as supplied coverage.
                    if (readSources.has(current)) sources.push({ record: { floor: current, hidden: true }, view });
                    continue;
                }
                const record = sourceRecord(chat[current - 1], current - 1);
                const text = view === 'raw' ? record.text : story(record), start = current === floor ? offset : 0;
                requireMemory(start <= text.length, 'invalid_arguments', '', 'offset');
                const end = Math.min(text.length, start + budget);
                const following = end < text.length ? { floor: current, offset: end, view }
                    : current < Math.min(cutoff + 1, chat.length) ? { floor: current + 1, offset: 0, view } : null;
                items.push({ floor: current, name: record.name, role: record.role, view, text: text.slice(start, end),
                    excludedCharacters: record.text.length - story(record).length, next: following, complete: end === text.length });
                ranges.push({ floor: current, start, end, view });
                if (end > start || !text.length) sources.push({ record, view, start, end });
                budget -= end - start;
                if (end < text.length || budget <= 0) {
                    next = following && following.floor <= to ? { ...following, to } : null;
                    break;
                }
            }
            // A failed range returns only its error, not earlier pages from the same call.
            prepared.push(...ranges);
            outgoing.push(...sources);
            return { items, next };
        },
        search({ query, from = 1, limit = 20 } = {}) {
            requireMemory(typeof query === 'string' && query.trim(), 'invalid_arguments', '', 'query');
            requireMemory(Number.isInteger(from) && from >= 1 && from <= cutoff + 1, 'source_boundary', '', 'from');
            requireMemory(Number.isInteger(limit) && limit >= 1 && limit <= 20, 'invalid_arguments', '', 'limit');
            const chat = readChat(), lastFloor = Math.min(cutoff + 1, chat.length);
            const hits = [];
            let floor = from;
            for (; floor <= lastFloor; floor++) {
                if (isUserHidden(chat[floor - 1])) continue;
                const record = sourceRecord(chat[floor - 1], floor - 1), text = story(record);
                const at = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
                if (at >= 0) {
                    const start = Math.max(0, at - 80), end = Math.min(text.length, at + 240);
                    hits.push({ floor, name: record.name, role: record.role, excerpt: text.slice(start, end) });
                    // A search hit is an excerpt, not a reread of changed evidence.
                    if (!readSources.has(floor)) outgoing.push({ record, view: 'story' });
                    prepared.push({ floor, start, end, view: 'story' });
                }
                if (hits.length >= limit) { floor++; break; }
            }
            return { hits, next: floor <= lastFloor ? floor : null };
        },
    };
}
