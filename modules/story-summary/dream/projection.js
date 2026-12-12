import { DREAM_EVENT_SOURCE_KEY, readDreamEventSource } from './event-source.js';
import { dreamMessageSourceIds, readDreamMessageExcerpt } from './message-source.js';
import { dreamSentenceCandidates } from './inscription.js';
import { readDreamAnchorSource } from './anchor-source.js';

const RECALL_PAGE_SIZE = 32;
const keyOf = source => `${source.kind}:${source.id}`;
const excerptKey = source => `${source.id}:${source.digest}:${source.index}:${source.excerptDigest}`;
const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));
const countAt = (entries, floor) => {
    let lo = 0, hi = entries.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (entries[mid][0] <= floor) lo = mid + 1;
        else hi = mid;
    }
    return lo;
};

export async function indexDream({ chat, events, atoms = [], read, chunkAt, isCurrent, yieldTurn = nextTurn }) {
    const messages = new Map(), records = new Map(), memories = new Map();
    const anchors = new Map(atoms.map(atom => [atom.atomId, atom]));
    const cards = new Map();
    for (const card of events) {
        if (card[DREAM_EVENT_SOURCE_KEY]) cards.set(card[DREAM_EVENT_SOURCE_KEY], card);
    }
    const last = chat.length - 1;
    const writes = new Set();
    for (let floor = 0; floor <= last; floor++) {
        if (floor && floor % 512 === 0) {
            await yieldTurn();
            if (!isCurrent()) return null;
        }
        const message = chat[floor];
        if (!message) continue;
        // Native copies in older saves follow their original and inherited both IDs.
        for (const id of dreamMessageSourceIds(message)) if (!messages.has(id)) messages.set(id, [floor, message]);
        if (message.is_user) continue;
        const receipt = read(message);
        if (!Array.isArray(receipt?.sources)) continue;
        if (receipt.writeId && writes.has(receipt.writeId)) continue;
        if (receipt.writeId) writes.add(receipt.writeId);
        const byId = new Map();
        for (const source of receipt.sources) {
            if (!source?.id || (source.kind !== 'event' && source.kind !== 'message')) continue;
            const id = keyOf(source);
            if (!byId.has(id)) byId.set(id, []);
            byId.get(id).push(source);
        }
        records.set(floor, byId);
        for (const [id, sources] of byId) {
            if (!memories.has(id)) memories.set(id, []);
            memories.get(id).push([floor, sources]);
        }
    }

    const captions = new Map();
    function excerpt(source) {
        const match = messages.get(source.id);
        if (!match) return { status: 'removed' };
        const [floor, message] = match;
        const text = readDreamMessageExcerpt(message, source, chunkAt);
        return text == null ? { status: 'changed' } : { text, author: message.name, floor };
    }
    function card(source) {
        const found = cards.get(source.id);
        const value = readDreamEventSource(found, source);
        return value ? { title: value.title, text: value.summary } : { status: found ? 'changed' : 'removed' };
    }
    function detail(id, floor, preview = false) {
        const entries = memories.get(id);
        const count = entries ? countAt(entries, floor) : 0;
        if (!count) return null;
        const kind = entries[0][1][0].kind;
        const parts = new Map(), seen = new Set(), lines = new Set();
        const versions = new Set();
        let event;
        for (let i = count - 1; i >= 0; i--) {
            for (const source of entries[i][1]) {
                if (kind === 'event' && !event?.title && !event?.text && !versions.has(source.digest)) {
                    versions.add(source.digest);
                    event = card(source);
                }
                const evidence = kind === 'event' ? source.evidence : [source];
                for (const ref of Array.isArray(evidence) ? evidence : []) {
                    if (!ref?.id) continue;
                    const key = excerptKey(ref);
                    if (seen.has(key)) continue;
                    seen.add(key);
                    const part = excerpt(ref);
                    if (!preview) parts.set(key, part);
                    if (preview && part.text) {
                        for (const sentence of dreamSentenceCandidates(part.text)) lines.add(sentence);
                    }
                    if (preview && seen.size >= 12) break;
                }
                if (!preview && kind === 'event' && Array.isArray(source.anchors)) {
                    for (const ref of source.anchors) {
                        if (typeof ref !== 'object' || !ref?.digest) continue;
                        const key = `anchor:${ref.id}:${ref.digest}`;
                        if (!parts.has(key)) parts.set(key, readDreamAnchorSource(anchors.get(ref.id), ref));
                    }
                }
                if (preview && seen.size >= 12) break;
            }
            if (preview && seen.size >= 12) break;
        }
        const caption = { lines: [...lines], title: event?.title };
        return preview ? caption : { id, kind, event, parts: [...parts.values()], count };
    }
    function caption(id, floor) {
        const entries = memories.get(id);
        const count = entries ? countAt(entries, floor) : 0;
        if (!count) return null;
        const latest = entries[count - 1][0];
        const cached = captions.get(id);
        if (cached?.latest === latest) return cached.value;
        const value = detail(id, floor, true);
        if (captions.size >= 256) captions.delete(captions.keys().next().value);
        captions.set(id, { latest, value });
        return value;
    }

    const ordered = [...memories.keys()];
    const highlights = floor => records.get(floor);
    return {
        last,
        detail,
        caption,
        recalls(id, floor, offset) {
            const entries = memories.get(id);
            const count = entries ? countAt(entries, floor) : 0;
            const end = Math.max(0, count - offset);
            const start = Math.max(0, end - RECALL_PAGE_SIZE);
            return { floors: entries?.slice(start, end).reverse().map(entry => entry[0]) ?? [],
                next: start > 0 ? offset + RECALL_PAGE_SIZE : null,
                previous: offset > 0 ? Math.max(0, offset - RECALL_PAGE_SIZE) : null };
        },
        view(floor, offset) {
            const active = floor == null ? null : highlights(floor);
            const until = floor ?? last;
            const next = Math.min(ordered.length, offset + 400);
            const rows = [];
            for (let i = offset; i < next; i++) {
                const id = ordered[i], count = countAt(memories.get(id), until);
                // Insertion order is the first recall floor. All subsequent rows are also in the future.
                if (!count) return { rows, next: null };
                rows.push({ id, count, slot: i, marked: active?.has(id) === true, caption: i < 16 ? caption(id, until) : null });
            }
            return { rows, next: next < ordered.length ? next : null };
        },
        history(floor) {
            if (!Number.isInteger(floor) || floor < 0 || floor > last) return null;
            const active = highlights(floor);
            return {
                floor,
                recorded: !!active,
                members: active ? [...active.keys()].map(id => ({ id, caption: caption(id, floor) })) : [],
                excerpt: String(chat[floor]?.mes ?? '').trim().slice(0, 220),
            };
        },
    };
}
