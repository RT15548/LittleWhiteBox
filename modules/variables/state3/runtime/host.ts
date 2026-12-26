import { getContext } from '../../../../../../../extensions.js';
import { getRequestHeaders } from '../../../../../../../../script.js';
import { CHAT_KEY, CARD_EXTENSION } from '../definition/format.js';
import { clone, equal } from '../engine/data.js';
import { readVariables, writeVariables } from './variables.js';
import { reject } from '../engine/diagnostics.js';
import { createSaveQueue } from './persistence.js';
import { decodeBundle } from '../definition/card-files.js';
import { captureReplyVersion, leaveReplyVersion } from '../../shared/reply-version.js';
import { isOpeningReceipt } from './history.js';
import { migrateHistoryV2, type HistoryV2 } from './history-format.js';
import type { History, HostAdapter, JsonObject, Receipt, Snapshot, Success, SwipeRecord } from '../types.js';
import type { CaptureContext } from '../../shared/context-capture.js';

interface Holder { extra?: Record<string, unknown> }
interface SaveRequest { run(): Promise<void>; failedRevision?: number }
export interface RollbackTarget { index: number; current: boolean; alternatives: boolean }
export interface RollbackPlan { targets: RollbackTarget[]; assertCurrent(): void }
export interface ChatMessage extends Holder {
    name?: string; send_date?: string; gen_finished?: string | number | Date;
    swipe_id?: number; swipe_info?: (Holder & { lwbState3Opening?: number })[]; swipes?: string[]; mes?: string; is_user?: boolean; is_system?: boolean;
}
export interface Context extends CaptureContext {
    chat: ChatMessage[]; chatMetadata: Record<string, unknown>; chatId: string; characterId: number; groupId?: string | null;
    characters: { name: string; chat: string; avatar: string; data?: { extensions?: Record<string, unknown> } }[]; saveChat(): Promise<void>;
}
interface HostSnapshot extends Snapshot {
    initializing: boolean; rollback?: RollbackPlan;
    chat: ChatMessage[]; messages: ChatMessage[]; metadata: Record<string, unknown>; chatId: string; characterId: number;
    message?: ChatMessage; user: boolean; sameVersion?: () => boolean; revision?: number; rules: unknown; capturedRoots?: string[];
    destination: { ch_name: string; file_name: string; avatar_url: string };
}
export const state3Context = () => getContext() as unknown as Context;
export const inGroup = (ctx: Context) => ctx.groupId !== null && ctx.groupId !== undefined;
function selected(message: ChatMessage): Holder | undefined {
    const swipe = message.swipe_id ?? 0;
    return message.swipe_info?.[swipe] ?? (swipe === 0 && (message.swipes?.length || 0) <= 1 ? message : undefined);
}
function record(message: ChatMessage): SwipeRecord {
    return (selected(message)?.extra?.[CHAT_KEY] as SwipeRecord | undefined) ?? { entries: [] };
}
const holders = (message: ChatMessage) => [message, ...(message.swipe_info || [])];

// message.extra mirrors the selected swipe. Count each version once, including
// empty-effect receipts: a warning may omit them, but a rewind still removes them.
function rollbackRange(chat: ChatMessage[], index: number) {
    const versions: { floor: number; message: ChatMessage; branch: Holder; current: boolean; ids: string[] }[] = [];
    const targets: RollbackTarget[] = [];
    for (let floor = index; floor < chat.length; floor++) {
        const message = chat[floor], active = selected(message);
        const target = { index: floor, current: false, alternatives: false };
        for (const holder of holders(message)) {
            if (holder === message && active !== message) {continue;}
            const entries = (holder?.extra?.[CHAT_KEY] as SwipeRecord | undefined)?.entries.filter(entry => !isOpeningReceipt(entry));
            if (!entries?.length) {continue;}
            const current = holder === active;
            versions.push({ floor, message, branch: current ? message : holder, current, ids: entries.map(entry => entry.id) });
            if (entries.some(entry => entry.delta !== null || entry.actions.length || entry.openingSeeds?.displaced.length)) {
                target[current ? 'current' : 'alternatives'] = true;
            }
        }
        if (target.current || target.alternatives) {targets.push(target);}
    }
    return { versions, targets };
}

function planRollback(chat: ChatMessage[], index: number): RollbackPlan {
    const { versions, targets } = rollbackRange(chat, index);
    return { targets, assertCurrent() {
        const now = rollbackRange(state3Context().chat, index).versions;
        if (now.length !== versions.length || versions.some(({ floor, message, branch, current, ids }, i) =>
            now[i].floor !== floor || now[i].message !== message || now[i].branch !== branch || now[i].current !== current || !equal(ids, now[i].ids))) {
            reject('stale-target', { reason: 'rollback-range' });
        }
    } };
}
// Later progress can belong to an unselected reply.
function lastReceiptIndex(chat: ChatMessage[]) {
    for (let index = chat.length - 1; index >= 0; index--) {
        if (holders(chat[index]).some(holder =>
            (holder?.extra?.[CHAT_KEY] as SwipeRecord | undefined)?.entries.some(entry => !isOpeningReceipt(entry)))) {return index;}
    }
    return -1;
}
export function selectedRecords(chat: ChatMessage[]): SwipeRecord[] { return chat.map(message => clone(record(message))); }
export function latestUserIndex(chat: ChatMessage[], end = chat.length): number {
    for (let index = end - 1; index >= 0; index--) {if (chat[index].is_user && !chat[index].is_system) {return index;}}
    return -1;
}
function latestReply(ctx: Context): number {
    for (let index = ctx.chat.length - 1; index >= 0; index--) {if (!ctx.chat[index].is_user && !ctx.chat[index].is_system) {return index;}}
    return ctx.chat.length - 1;
}

/** The topology cache only lives while this chat is open. Prose and visibility never enter it. */
export function createHostAdapter({ committed, confirmed }: { committed?: (result: Success) => void; confirmed?: () => void } = {}) {
    const enqueueSave = createSaveQueue();
    let retry: SaveRequest | undefined;
    let observedChat: ChatMessage[] | undefined;
    let observed: { message: ChatMessage; entries: Receipt[] }[] = [];
    let receiptChat: ChatMessage[] | undefined;
    let receiptMetadata: Context['chatMetadata'] | undefined;
    // Only live receipt IDs are needed to identify an inserted copy. Never
    // retain a deleted message (and all its swipes) through a receipt ID.
    let ownedIds = new Set<string>();
    let knownMessages = new WeakSet<ChatMessage>();
    function reconcileReceipts(rebuild = false) {
        const { chat, chatMetadata } = state3Context(), opening = receiptChat !== chat || receiptMetadata !== chatMetadata;
        // The host reuses its chat array on reload; fresh metadata marks the new load.
        if (opening) {
            retry = undefined;
            const history = chatMetadata[CHAT_KEY] as History | HistoryV2 | undefined;
            if (history?.format === 2) {
                chatMetadata[CHAT_KEY] = migrateHistoryV2(history, Boolean(chat[0] && holders(chat[0]).some(holder =>
                    (holder.extra?.[CHAT_KEY] as SwipeRecord | undefined)?.entries.some(isOpeningReceipt))));
            }
            receiptChat = chat; receiptMetadata = chatMetadata; ownedIds.clear(); knownMessages = new WeakSet();
        }
        const live = rebuild ? new Set<string>() : ownedIds;
        for (const message of chat) {
            const known = knownMessages.has(message);
            if (!rebuild && known) {continue;}
            const sources = holders(message);
            // Check every swipe against the previous owners before registering
            // this message: message.extra can mirror its selected swipe.
            if (!opening && !known) {
                for (const holder of sources) {
                    const stored = holder.extra?.[CHAT_KEY] as SwipeRecord | undefined;
                    if (!stored) {continue;}
                    stored.entries = stored.entries.filter(entry => !ownedIds.has(entry.id) && !live.has(entry.id));
                    if (!stored.entries.length) {delete holder.extra![CHAT_KEY];}
                }
            }
            for (const holder of sources) {
                const stored = holder.extra?.[CHAT_KEY] as SwipeRecord | undefined;
                if (stored) {for (const entry of stored.entries) {live.add(entry.id);}}
            }
            knownMessages.add(message);
        }
        ownedIds = live;
    }
    // Publishing replaces receipts. Keep the previous selection for undo
    // without duplicating every delta and action payload in the chat.
    const observe = (message: ChatMessage) => ({ message, entries: record(message).entries.slice() });
    const remember = () => {
        reconcileReceipts(true);
        const ctx = state3Context();
        observedChat = ctx.chat;
        observed = ctx.chat.map(observe);
    };
    const adapter: HostAdapter<HostSnapshot> & {
        view(): { index: number; records: SwipeRecord[]; state: JsonObject; lastReceiptIndex: number; failedRevision?: number; revision: number } | undefined;
        floorRevision(message: ChatMessage): number | null;
        openingReady(): boolean;
        openingIndex(): number | undefined;
        openingDeleted(removed: number): boolean;
        remember(): void;
        rememberOrder(): boolean;
        selectionChange(kind: 'delete' | 'swipe', index?: number): { previous: Receipt[]; next: Receipt[]; historical: boolean };
        retrySave(): Promise<{ ok: true; saved: true }>;
    } = {
        bundle() {
            const ctx = state3Context();
            const rules = ctx.characters?.[ctx.characterId]?.data?.extensions?.[CARD_EXTENSION];
            if (!rules) {reject('definition-missing');}
            return decodeBundle(rules);
        },
        openingIndex() {
            const first = state3Context().chat[0];
            if (!first || first.is_user || first.is_system) {return;}
            const slot = first.swipe_id ?? 0;
            return first.swipe_info?.[slot]?.lwbState3Opening ?? slot;
        },
        openingDeleted(removed) {
            // ST has already spliced swipe_info. Keep the original position on
            // each shifted candidate, including those never initialized yet.
            const ctx = state3Context(), first = ctx.chat[0];
            if (!first?.swipe_info || first.is_user || first.is_system || inGroup(ctx) || !Number.isInteger(removed) || removed < 0) {return false;}
            const history = ctx.chatMetadata[CHAT_KEY] as History | undefined;
            if (history && history.openingMode !== 'per-swipe') {return false;}
            if (!history && (!ctx.characters[ctx.characterId]?.data?.extensions?.[CARD_EXTENSION] || !adapter.bundle().definition.openings)) {return false;}
            first.swipe_info.forEach((info, slot) => {
                if (info && slot >= removed) {info.lwbState3Opening ??= slot + 1;}
            });
            // 1.14 synchronizes the message before this event and then reloads.
            // 1.19 emits MESSAGE_SWIPED after copying the new selection instead.
            return ctx.chat.length === 1 && history?.openingMode === 'per-swipe'
                && equal(first.extra?.[CHAT_KEY], selected(first)?.extra?.[CHAT_KEY]);
        },
        openingReady() {
            reconcileReceipts();
            const { chat, chatMetadata } = state3Context();
            const history = chatMetadata[CHAT_KEY] as History | undefined;
            if (!history) {return !adapter.bundle().definition.openings;}
            if (history.format !== 3) {reject('history-format');}
            return history.openingMode === 'common' || Boolean(chat[0] && record(chat[0]).entries.some(isOpeningReceipt));
        },
        // Rendering reads the current receipt objects synchronously. Mutating
        // operations still take an isolated snapshot through capture().
        floorRevision: message => record(message).entries.at(-1)?.revision ?? null,
        view() {
            reconcileReceipts();
            const ctx = state3Context();
            const history = ctx.chatMetadata[CHAT_KEY] as History | undefined;
            if (!history || !ctx.chatId || !ctx.characters?.[ctx.characterId]) {return;}
            if (history.format !== 3) {reject('history-format');}
            return { index: latestReply(ctx), records: ctx.chat.map(record), lastReceiptIndex: lastReceiptIndex(ctx.chat),
                revision: history.revision, failedRevision: retry?.failedRevision,
                state: readVariables((ctx.chatMetadata.variables || {}) as Record<string, unknown>, history.roots) };
        },
        capture(index, additionalRoots = [], purpose) {
            reconcileReceipts();
            const ctx = state3Context();
            if (!ctx.chatId || !Array.isArray(ctx.chat)) {reject('chat-missing');}
            if (inGroup(ctx)) {reject('character-missing');}
            const character = ctx.characters?.[ctx.characterId];
            if (!character) {reject('character-missing');}
            index ??= latestReply(ctx);
            const history = ctx.chatMetadata[CHAT_KEY] as History | undefined, message = ctx.chat[index];
            if (history && history.format !== 3) {reject('history-format');}
            const capturedRoots = history && [...new Set([...history.roots, ...additionalRoots])];
            return { chat: ctx.chat, messages: [...ctx.chat], metadata: ctx.chatMetadata, chatId: ctx.chatId, characterId: ctx.characterId,
                history: clone(history), state: readVariables((ctx.chatMetadata.variables || {}) as Record<string, unknown>, capturedRoots), capturedRoots,
                records: selectedRecords(ctx.chat), index, message, user: Boolean(message?.is_user), sameVersion: message && captureReplyVersion(message),
                initializing: purpose === 'initialize', rollback: purpose === 'replace' ? planRollback(ctx.chat, index) : undefined,
                opening: index === 0 && ctx.chat.length === 1 && !message?.is_user && !message?.is_system && Boolean(message && selected(message)),
                openingIndex: index === 0 ? adapter.openingIndex() : undefined,
                lastReceiptIndex: lastReceiptIndex(ctx.chat),
                rules: clone(character.data?.extensions?.[CARD_EXTENSION]), revision: history?.revision, target: { floor: index, swipeId: message?.swipe_id ?? 0 },
                destination: { ch_name: character.name, file_name: character.chat, avatar_url: character.avatar } };
        },
        isCurrent(snapshot) {
            const ctx = state3Context(), history = ctx.chatMetadata[CHAT_KEY] as History | undefined;
            return ctx.chat === snapshot.chat && ctx.chatMetadata === snapshot.metadata && ctx.chatId === snapshot.chatId
                && ctx.characterId === snapshot.characterId && equal(snapshot.rules, ctx.characters?.[ctx.characterId]?.data?.extensions?.[CARD_EXTENSION]) && !inGroup(ctx) && history?.revision === snapshot.revision
                && equal(snapshot.state, readVariables((ctx.chatMetadata.variables || {}) as Record<string, unknown>, snapshot.capturedRoots))
                && (!snapshot.initializing || !snapshot.opening || (ctx.chat.length === snapshot.messages.length && !ctx.chat[0]?.is_user && !ctx.chat[0]?.is_system
                    && snapshot.openingIndex === adapter.openingIndex()
                    && ctx.chat.every((message, index) => message === snapshot.messages[index])))
                && (!snapshot.message || (ctx.chat[snapshot.index] === snapshot.message && Boolean(snapshot.message.is_user) === snapshot.user && snapshot.sameVersion!()));
        },
        assertMutable(snapshot, queuedReply) {
            const ctx = state3Context(), message = ctx.chat[snapshot.index];
            if (message !== snapshot.message) {reject('stale-target');}
            if (queuedReply && message && !message.is_user && !message.is_system) {
                if (snapshot.records.slice(snapshot.index + 1).some(record => record.entries.length)) {reject('stale-target');}
                return;
            }
            const latest = message?.is_user ? latestUserIndex(ctx.chat) : latestReply(ctx);
            if (!message || message.is_system || snapshot.index !== latest) {reject('target-missing');}
        },
        publish(snapshot, { state, history, records, invalidateFrom, native }) {
            if (!adapter.isCurrent(snapshot)) {reject('stale-target');}
            // A rewind invalidates every alternative in its suffix too. Switching
            // an old AI swipe must not resurrect effects based on the discarded USER.
            if (invalidateFrom !== undefined) {
                snapshot.messages.slice(invalidateFrom).forEach((message, offset) => {
                    holders(message).forEach(holder => {
                        if (!holder.extra) {return;}
                        const stored = holder.extra[CHAT_KEY] as SwipeRecord | undefined;
                        const initial = invalidateFrom + offset === 0 ? stored?.entries.filter(isOpeningReceipt) : undefined;
                        if (initial?.length) {holder.extra[CHAT_KEY] = { entries: clone(initial) };}
                        else {delete holder.extra[CHAT_KEY];}
                    });
                });
            }
            const roots = history.roots;
            snapshot.metadata.variables ??= {};
            writeVariables(snapshot.metadata.variables as Record<string, unknown>, state as JsonObject, roots);
            if (native) {
                const variables = snapshot.metadata.variables as Record<string, unknown>;
                for (const [key, value] of Object.entries(native)) {
                    if (value === undefined) {delete variables[key];}
                    else {Object.defineProperty(variables, key, { value, configurable: true, enumerable: true, writable: true });}
                }
            }
            snapshot.metadata[CHAT_KEY] = clone(history);
            records.forEach((value, index) => {
                const message = snapshot.messages[index];
                if (!message) {return;}
                for (const holder of new Set([message, selected(message)].filter((item): item is Holder => Boolean(item)))) {
                    holder.extra ||= {};
                    if (value.entries.length) {holder.extra[CHAT_KEY] = clone(value);}
                    else {delete holder.extra[CHAT_KEY];}
                }
            });
            remember();
            const save = async () => {
                const ctx = state3Context();
                if (ctx.chat !== snapshot.chat || ctx.chatMetadata !== snapshot.metadata
                    || (ctx.chatMetadata[CHAT_KEY] as History | undefined)?.revision !== history.revision) {reject('stale-target');}
                // Join the host's save queue so its older writes finish first.
                await ctx.saveChat();
                const response = await fetch('/api/chats/get', { method: 'POST', headers: getRequestHeaders(),
                    body: JSON.stringify(snapshot.destination), cache: 'no-store' });
                if (!response.ok) {reject('save-unconfirmed', { status: response.status });}
                const saved: unknown = await response.json();
                const metadata = Array.isArray(saved) ? saved[0]?.chat_metadata?.[CHAT_KEY] : undefined;
                // Native chat saves may already have persisted a later publication.
                if (typeof metadata?.revision !== 'number' || metadata.revision < history.revision) {reject('save-unconfirmed');}
                if (retry === request) {retry = undefined; confirmed?.();}
            };
            // A panel edit has no model task to track its failed save. Keep that revision
            // until a whole-chat save is confirmed, including when the host saves the next turn.
            const request: SaveRequest = {
                failedRevision: retry?.failedRevision,
                async run() {
                    retry = request;
                    try {await enqueueSave(snapshot.metadata, save);}
                    catch (error) {request.failedRevision = history.revision; throw error;}
                },
            };
            // A pending save always writes the whole current chat, including a
            // later player turn whose first save was delegated to the host.
            if (retry) {retry = request;}
            return request.run;
        },
        committed,
        remember,
        rememberOrder() {
            const ctx = state3Context();
            if (ctx.chat !== observedChat || ctx.chat.length < observed.length) {return false;}
            if (ctx.chatMetadata === receiptMetadata && observed.every((item, index) => ctx.chat[index] === item.message)) {
                if (ctx.chat.length === observed.length) {return false;}
                reconcileReceipts();
                for (let i = observed.length; i < ctx.chat.length; i++) {observed.push(observe(ctx.chat[i]));}
                return true;
            }
            reconcileReceipts();
            const prior = new Map(observed.map(item => [item.message, item]));
            const current = new Set(ctx.chat);
            if (observed.some(item => !current.has(item.message))) {return false;}
            // UI movement only updates this transient order; no variable reads,
            // writes, settlement, or persistence are caused by editing the chat.
            observed = ctx.chat.map(message => prior.get(message) || observe(message));
            return true;
        },
        selectionChange(kind, index) {
            const ctx = state3Context();
            reconcileReceipts();
            let previous: Receipt[] = [], next: Receipt[] = [];
            let historical = false;
            if (ctx.chat === observedChat) {
                if (kind === 'delete') {
                    // Only a strict suffix deletion restores state. Middle deletions and reordering do nothing.
                    const prefix = ctx.chat.every((message, position) => observed[position]?.message === message);
                    if (prefix && ctx.chat.length < observed.length) {previous = observed.slice(ctx.chat.length).flatMap(item => item.entries);}
                } else if (index !== undefined && ctx.chat[index]) {
                    const message = ctx.chat[index], old = observed.find(item => item.message === message);
                    leaveReplyVersion(message);
                    const current = record(message).entries;
                    if (old && old.entries.map(item => item.id).join() !== current.map(item => item.id).join()) {
                        const later = ctx.chat.slice(index + 1);
                        const prior = new Map(observed.map(item => [item.message, item.entries]));
                        previous = [...old.entries, ...later.flatMap(item => prior.get(item) || [])];
                        next = [...clone(current), ...later.flatMap(item => clone(record(item).entries))];
                        historical = later.some(item => record(item).entries.length > 0);
                    }
                }
            }
            remember();
            return { previous, next, historical };
        },
        async retrySave() { if (!retry) {reject('nothing-to-save');} await retry.run(); return { ok: true, saved: true }; },
    };
    remember();
    return adapter;
}
