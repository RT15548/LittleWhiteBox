import { DREAM_EVENT_SOURCE_KEY, readDreamEventSource } from './event-source.js';
import { dreamMessageSourceIds, readDreamMessageExcerpt } from './message-source.js';
import { dreamPassage } from './inscription.js';
import { readDreamAnchorSource } from './anchor-source.js';
import { stripEventSourceMarkers } from '../data/events.js';

const nextTurn = () => new Promise(resolve => setTimeout(resolve, 0));
function countAt(floors, floor) {
    let lo = 0, hi = floors.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (floors[mid] <= floor) lo = mid + 1;
        else hi = mid;
    }
    return lo;
}

export async function indexDream({ chat, events, atoms = [], read, chunkAt, isCurrent, yieldTurn = nextTurn }) {
    const messages = new Map(), receipts = new Map(), memories = new Map();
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
        receipts.set(floor, receipt.sources);
    }

    // A receipt can refer to the same chunk directly and through several cards.
    // Validate it once for the overview, keeping only the short inscription.
    const rejected = new Set();
    function include(ids, id, resolve) {
        if (rejected.has(id)) return false;
        if (!memories.has(id)) {
            const passage = resolve();
            if (!passage) {
                rejected.add(id);
                return false;
            }
            memories.set(id, { caption: passage.caption, resolve, floors: [] });
        }
        ids.add(id);
        return true;
    }
    function includeExcerpt(ids, ref) {
        if (!ref?.id || !ref.digest || !ref.excerptDigest || !Number.isSafeInteger(ref.index) || ref.index < 0) return false;
        const id = `message:${ref.id}:${ref.digest}:${ref.index}:${ref.excerptDigest}`;
        return include(ids, id, () => {
            const match = messages.get(ref.id);
            if (!match) return null;
            const [floor, message] = match;
            const passage = dreamPassage(readDreamMessageExcerpt(message, ref, chunkAt));
            return passage && { ...passage, author: message.name, floor };
        });
    }
    function includeEvent(ids, source) {
        let found = false;
        for (const ref of Array.isArray(source.evidence) ? source.evidence : []) {
            if (includeExcerpt(ids, ref)) found = true;
        }
        if (found) return;
        // A summary or scene can stand alone when there was no usable dialogue.
        // Never attach the rest of the evidence to a bubble as extra pages.
        if (source.digest && include(ids, `event:${source.id}:${source.digest}`, () => {
            const card = readDreamEventSource(cards.get(source.id), source);
            if (!card) return null;
            const prose = typeof card.summary === 'string' ? stripEventSourceMarkers(card.summary) : '';
            return dreamPassage(prose) ?? dreamPassage(card.title);
        })) return;
        for (const ref of Array.isArray(source.anchors) ? source.anchors : []) {
            if (ref?.id && ref.digest && include(ids, `anchor:${ref.id}:${ref.digest}`,
                () => dreamPassage(readDreamAnchorSource(anchors.get(ref.id), ref).text))) return;
        }
    }

    const records = new Map(), remembered = [];
    let work = 0;
    for (const [floor, sources] of receipts) {
        const ids = new Set();
        for (const source of sources) {
            if (!source?.id) continue;
            if (source.kind === 'message') includeExcerpt(ids, source);
            if (source.kind === 'event') includeEvent(ids, source);
            if (++work % 256 === 0) {
                await yieldTurn();
                if (!isCurrent()) return null;
            }
        }
        if (ids.size) remembered.push(floor);
        records.set(floor, ids);
        for (const id of ids) memories.get(id).floors.push(floor);
    }
    const ordered = [...memories.keys()];
    return {
        last,
        latest: remembered.at(-1) ?? null,
        detail(id, floor) {
            const memory = memories.get(id);
            const count = memory && countAt(memory.floors, floor);
            if (!count) return null;
            const passage = memory.resolve();
            return passage && { id, ...passage, count };
        },
        view(floor, offset) {
            const active = records.get(floor);
            const until = floor ?? last;
            const next = Math.min(ordered.length, offset + 400);
            const rows = [];
            for (let i = offset; i < next; i++) {
                const id = ordered[i], memory = memories.get(id);
                const count = countAt(memory.floors, until);
                // Insertion order follows first recall, so all later rows are in the future too.
                if (!count) return { rows, next: null };
                rows.push({ id, count, slot: i, marked: active?.has(id) === true, caption: memory.caption });
            }
            return { rows, next: next < ordered.length ? next : null };
        },
        history(floor) {
            if (!Number.isInteger(floor) || floor < 0 || floor > last) return null;
            const active = records.get(floor);
            return {
                floor,
                recorded: !!active,
                previous: remembered[countAt(remembered, floor - 1) - 1] ?? null,
                next: remembered[countAt(remembered, floor)] ?? null,
                members: active ? [...active].map(id => ({ id, caption: memories.get(id).caption })) : [],
                excerpt: String(chat[floor]?.mes ?? '').trim().slice(0, 220),
            };
        },
    };
}
