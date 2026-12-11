import { createIdentifier } from '../../../shared/common/identifier.js';
import { getChatIdentity } from './chat-identity.js';

const read = message => ({ message, mes: message.mes, name: message.name, is_user: message.is_user });
const sameText = (source, message) => source && message && source.mes === message.mes
    && source.name === message.name && source.is_user === message.is_user;
const samePositions = (before, chat) => before.every((s, i) => s.message === chat[i]);
const earliest = (a, b) => a == null ? b : b == null ? a : Math.min(a, b);

// A delete notification reports a count, not an index. Only the same live
// message objects, in the same order, identify the deleted positions.
function matchDeletion(before, chat, remaining) {
    if (!Number.isInteger(remaining) || remaining !== chat.length || remaining >= before.length) return null;
    const removed = [];
    let j = 0;
    for (let i = 0; i < before.length; i++) {
        if (before[i].message !== chat[j]) { removed.push(i); continue; }
        j++;
    }
    return j === remaining ? { removed, length: before.length } : null;
}

export function createMessageSourceTracker() {
    let owner, metadata, baseline = [], generation = 0, completed = new WeakMap(), continuing;
    let emptyNotice;
    const pending = new Map();
    const sameOwner = ctx => !!owner && getChatIdentity(ctx) === owner && ctx.chatMetadata === metadata && Array.isArray(ctx.chat);
    function swappedPair(chat, floor) {
        if (!baseline[floor] || baseline[floor].message === chat[floor]) return null;
        for (const other of [floor - 1, floor + 1]) {
            if (baseline[other]?.message === chat[floor] && baseline[floor].message === chat[other]) {
                return [Math.min(floor, other), Math.max(floor, other)];
            }
        }
        return null;
    }
    function isLoaded(ctx) {
        if (!sameOwner(ctx) || ctx.chat.length < baseline.length || baseline.length && !completed.has(ctx.chat[0])) return false;
        return true;
    }
    const capture = ctx => ({ owner: getChatIdentity(ctx), generation, sources: ctx.chat.map(read) });
    const isCurrent = (s, ctx) => sameOwner(ctx) && s?.owner === owner && s.generation === generation
        && s.sources.length === ctx.chat.length && s.sources.every((v, i) => v.message === ctx.chat[i] && sameText(v, ctx.chat[i]));
    const inspect = ctx => sameOwner(ctx) ? pending.get(owner)?.change || null : null;
    function reset(ctx = {}) {
        owner = getChatIdentity(ctx);
        metadata = ctx.chatMetadata;
        baseline = (ctx.chat || []).map(read);
        continuing = null;
        emptyNotice = null;
        completed = new WeakMap(baseline.map(s => [s.message, s]));
        generation++;
    }
    function appendObservations(chat) {
        for (let i = baseline.length; i < chat.length; i++) {
            const source = read(chat[i]);
            baseline.push(source);
            if (!completed.has(source.message)) completed.set(source.message, null);
        }
    }
    function emptyCandidate(ctx) {
        if (!sameOwner(ctx) || ctx.chat.length || !baseline.length) return null;
        const epoch = generation, target = metadata, notice = { first: null };
        emptyNotice = notice;
        return current => sameOwner(current) && current.chatMetadata === target && generation === epoch
            && emptyNotice === notice && (!current.chat.length || current.chat[0] === notice.first);
    }
    function retain(ctx, { kind = 'observed', floor, remaining, reloading, before, confirmedEmpty, commandMove } = {}) {
        if (getChatIdentity(ctx) === owner && ctx.chatMetadata !== metadata && baseline.length && samePositions(baseline, ctx.chat)) metadata = ctx.chatMetadata;
        if (!sameOwner(ctx)) return null;
        const chat = ctx.chat;
        const old = pending.get(owner)?.change;
        let move = null, swap = null, replaced = null;
        if (kind === 'command-delete') {
            if (!(move = commandMove?.(ctx))) return null;
        } else if (kind === 'delete') {
            if (reloading || (remaining === 0 && !confirmedEmpty?.(ctx)) || !(move = matchDeletion(baseline, remaining === 0 ? [] : chat, remaining))) return null;
        } else {
            if (!isLoaded(ctx)) return null;
            if (kind === 'move') swap = swappedPair(chat, floor);
            if (swap) {
                const [a, b] = swap;
                [baseline[a], baseline[b]] = [baseline[b], baseline[a]];
            }
            const prior = before || baseline[floor];
            if (['continue', 'swipe'].includes(kind) && prior?.message === chat[floor] && !sameText(prior, chat[floor])) replaced = floor;
        }
        if (!move && !swap && replaced === null) {
            // Edits only refresh the observation point. In particular, a later
            // append never inherits the cost of an earlier punctuation change.
            // Keep the pre-swipe text until the delayed host notification.
            if (kind === 'edit' && baseline[floor]?.message === chat[floor]) {
                baseline[floor] = read(chat[floor]);
            }
            appendObservations(chat);
            return old || null;
        }
        const op = { id: createIdentifier(), at: Date.now(), ...(move ? { move } : swap ? { swap } : { floor: replaced }) };
        const queue = [...(old?.operations || []), op];
        const start = move ? move.removed[0] : swap ? swap[0] : replaced;
        const change = {
            operations: queue, newest: queue.at(-1), fromFloor: earliest(old?.fromFloor, move?.removed[0] ?? null),
            historyFromFloor: earliest(old?.historyFromFloor, start), rollbackFromFloor: earliest(old?.rollbackFromFloor, swap ? null : start),
            structural: !!(move || swap) || !!old?.structural, deletion: !!move || !!old?.deletion,
            anchorFloors: replaced === null ? [] : [replaced], bodyFloors: replaced === null ? [] : [replaced],
            editedFloors: [start],
        };
        if (move && kind !== 'command-delete') {
            // matchDeletion already proved which references survived. Carry their
            // existing observations to the new positions without reading any prose.
            let from = move.removed[0], to = from;
            for (const deleted of move.removed) {
                if (deleted > from) baseline.copyWithin(to, from, deleted);
                to += deleted - from;
                from = deleted + 1;
            }
            if (from < baseline.length) baseline.copyWithin(to, from);
            baseline.length = remaining;
        } else if (replaced !== null) {
            baseline[replaced] = read(chat[replaced]);
        }
        appendObservations(chat);
        emptyNotice = null;
        pending.set(owner, { chatId: ctx.chatId, change });
        generation++;
        return change;
    }
    return {
        capture, isCurrent, isLoaded, inspect, retain, reset, emptyCandidate,
        observeFirstSent(ctx, floor) {
            if (floor === 0 && emptyNotice && sameOwner(ctx) && ctx.chat.length === 1 && ctx.chat[0].is_user && !completed.has(ctx.chat[0])) {
                emptyNotice.first = ctx.chat[0];
            }
        },
        branchParent(ctx) {
            const parent = ctx.chatMetadata?.main_chat;
            if (!parent || !owner || owner !== getChatIdentity({ ...ctx, hostChatId: parent })) return null;
            return { messages: baseline.map(s => s.message), metadata };
        },
        watchCommandDelete(ctx) {
            if (!isLoaded(ctx) || !samePositions(baseline, ctx.chat)) return null;
            appendObservations(ctx.chat);
            const old = baseline.slice(), key = owner, epoch = generation, originalMetadata = metadata;
            return after => {
                if (generation !== epoch || !sameOwner(after)) return null;
                const move = matchDeletion(old, after.chat, after.chat.length);
                if (!move) return null;
                const survivors = after.chat.map(read);
                // The native command saves and reloads. Only a fresh loaded
                // copy of exactly those survivors confirms the operation.
                return current => key === owner && sameOwner(current) && generation !== epoch
                    && (current.chatMetadata !== originalMetadata || survivors.length && current.chat[0] !== survivors[0].message)
                    && (!originalMetadata?.integrity || current.chatMetadata?.integrity === originalMetadata.integrity)
                    && current.chat.length === survivors.length && survivors.every((s, i) => sameText(s, current.chat[i])) ? move : null;
            };
        },
        captureRead(ctx) {
            const epoch = generation, tail = ctx.chat.at(-1), length = ctx.chat.length;
            return current => isLoaded(current) && generation === epoch && current.chat.length === length && current.chat.at(-1) === tail;
        },
        beginGeneration(ctx, type) {
            const message = ctx.chat?.at(-1);
            continuing = type === 'continue' && sameOwner(ctx) && message && !message.is_user ? read(message) : null;
        },
        takeContinuation(ctx, floor) {
            const before = continuing;
            continuing = null;
            return sameOwner(ctx) && before?.message === ctx.chat[floor] && !sameText(before, ctx.chat[floor]) ? before : null;
        },
        forget(id) { for (const [key, entry] of pending) if (entry.chatId === id) pending.delete(key); },
        resolveRollback(snapshot, ctx) {
            const change = inspect(ctx);
            if (change && isCurrent(snapshot, ctx)) change.rollbackFromFloor = null;
        },
        switchChat(ctx) { const same = !!owner && owner === getChatIdentity(ctx); reset(ctx); return same; },
        observeCompletion(ctx, floor) {
            const msg = ctx.chat[floor];
            if (!isLoaded(ctx) || !msg || msg.is_user || sameText(completed.get(msg), msg)) return false;
            completed.set(msg, read(msg)); return true;
        },
        async synchronize(ctx, apply, readCurrent = () => ctx, { retained = false } = {}) {
            if (!sameOwner(ctx) || !readCurrent()) return { status: 'stale' };
            if (!retained) retain(ctx);
            if (!isLoaded(ctx)) return { status: 'deferred' };
            const entry = pending.get(owner);
            if (!entry) return { status: 'unchanged' };
            const { change } = entry;
            const key = owner;
            const result = await apply(change);
            if (!['not_needed', 'rolled_back'].includes(result?.status)) return { status: result?.status || 'failed', change, result };
            const next = pending.get(key);
            if (next === entry) pending.delete(key);
            else if (next && next.change.operations[0] === change.operations[0]) {
                next.change.operations = next.change.operations.slice(change.operations.length);
            }
            return { status: readCurrent() && key === owner ? 'synced' : 'stale', change, result };
        },
    };
}
