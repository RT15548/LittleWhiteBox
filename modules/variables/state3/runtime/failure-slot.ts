import type { ChatMessage, Context } from './host.js';
import { detachFailure, itemChecks, parseFailureFile, preparedFor, type FailureFile, type FailureRecord } from './failure-record.js';
import type { Bundle, Json, Path, Result } from '../types.js';
import { getAt } from '../engine/data.js';
import { reject } from '../engine/diagnostics.js';
import { replayRecord, regressionCase, hasCheckCandidate, type ReplayOptions } from '../verification/replay.js';
import { variableBundleFromFiles } from '../definition/card-files.js';
import { digest } from '../definition/digest.js';
import type { Draft } from '../definition/authoring.js';

type ReadOptions = { part?: 'state' | 'bundle' | 'prepared' | 'tools' | 'diagnostics'; path?: Path; attempt?: number; operation?: number };
const identity = (result: Result) => result.ok && result.receipt ? result.receipt : result;

function summary(record: FailureRecord, id: string, imported: boolean) {
    const { stage, target, time, version, rejected } = record;
    return { id, imported, stage, target: { floor: target.floor, swipeId: target.swipeId }, time, version, rejected,
        code: record.diagnostics[0].code, checkCandidate: hasCheckCandidate(record),
        attempts: record.attempts.map(({ request, submission, tool, check, transport, calculations }, index) => ({
            index, request, tool, transport, count: submission?.state.length, point: check?.point,
            ...(calculations?.length && { localRetries: calculations.length }),
            issueCount: check?.diagnostics.length, issues: check?.diagnostics.slice(0, 4).map(({ code, reason, syntax, operation, action, rule }) =>
                ({ code, reason: typeof reason === 'string' ? reason : undefined, syntax, operation: typeof operation === 'number' ? operation : undefined,
                    action: typeof action === 'string' ? action.slice(0, 96) : undefined, rule: typeof rule === 'string' ? rule.slice(0, 96) : undefined })),
        })) };
}

// One detached payload. Timelines share its attempts. Public reads copy
// only the requested slice; simulations isolate their own inputs.
export function createFailureSlot(context: () => Context, currentBundle: () => Bundle, changed: () => void) {
    let slot: { record: FailureRecord; info: ReturnType<typeof summary>; avatar: string; results: WeakSet<object>; current(): boolean } | undefined;
    function prune() {if (slot && !slot.current()) {slot = undefined;}}
    function requireSlot(id: string) {
        prune();
        if (!slot || slot.info.id !== id) {reject('failure-expired');}
        return slot;
    }
    function matchingBundle(record: FailureRecord) {
        const bundle = currentBundle();
        if (digest(bundle) !== record.version) {reject('failure-rules-changed');}
        return bundle;
    }
    function capture(record: FailureRecord, message?: ChatMessage, sameVersion?: () => boolean) {
        const { chat, chatId, characters, characterId } = context();
        const avatar = characters[characterId]?.avatar;
        const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
        const snapshot = detachFailure(record);
        slot = { record: snapshot, avatar, info: summary(snapshot, id, !message), results: new WeakSet(), current() {
            const now = context();
            return now.chat === chat && now.chatId === chatId && now.characters[now.characterId]?.avatar === avatar
                && (!message || now.chat.includes(message) && !!sameVersion?.());
        } };
        return { id, attempts: snapshot.attempts };
    }
    async function replay(id: string, options: ReplayOptions = {}, draft?: Draft) {
        const entry = requireSlot(id);
        if (draft && draft.avatar !== entry.avatar) {reject('stale-target');}
        const source = draft ? () => variableBundleFromFiles(draft.root, draft.files) : currentBundle;
        const report = await replayRecord(entry.record, source, options, !!draft);
        requireSlot(id);
        if (!draft && report.mode !== 'diagnose' && digest(currentBundle()) !== report.version) {reject('stale-target');}
        return report;
    }
    return {
        capture, prune, clear() {slot = undefined;},
        bind(id: string | undefined, result: Result) {
            if (slot && slot.info.id === id) {slot.results.add(identity(result));}
        },
        owns(result: Result) {return slot?.results.has(identity(result));},
        get currentId() {return slot?.info.id;},
        listFailures() {prune(); return slot ? [structuredClone(slot.info)] : [];},
        getFailure(id: string, options: ReadOptions = {}) {
            const { part, path, attempt, operation } = options;
            if (part === undefined && attempt === undefined) {return structuredClone(requireSlot(id).info);}
            const record = requireSlot(id).record;
            if (part !== undefined) {
                if (!['state', 'bundle', 'prepared', 'tools', 'diagnostics'].includes(part)) {reject('failure-part');}
                if (part === 'prepared' && attempt !== undefined && !record.attempts[attempt]) {reject('failure-attempt');}
                const source = part === 'prepared' ? preparedFor(record, attempt) : part === 'bundle' ? matchingBundle(record) : record[part];
                return structuredClone(getAt(source as Json | undefined, path ?? []));
            }
            const turn = record.attempts[attempt!];
            if (!turn) {reject('failure-attempt');}
            if (operation === undefined) {return structuredClone(turn);}
            const state = turn.submission?.state;
            if (!state || !Object.hasOwn(state, operation)) {reject('failure-operation');}
            const check = turn.check && itemChecks(turn.check)?.[operation];
            return structuredClone({ item: state[operation], ...check });
        },
        replayFailure: (id: string, options?: ReplayOptions) => replay(id, options),
        verifyFailure: (id: string, draft: Draft, options?: ReplayOptions) => replay(id, options, draft),
        exportFile(id: string) {
            const { record } = requireSlot(id);
            const file: FailureFile = { format: 'state3-failure-1', ...record, bundle: matchingBundle(record) };
            return JSON.stringify(file);
        },
        async exportCheck(id: string) {
            const candidate = await regressionCase(requireSlot(id).record, currentBundle());
            matchingBundle(requireSlot(id).record);
            return JSON.stringify(candidate, null, 2);
        },
        importFile(json: string) {
            const { id } = capture(parseFailureFile(json));
            changed();
            return id;
        },
    };
}
export type FailureSlot = ReturnType<typeof createFailureSlot>;
