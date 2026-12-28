// Story Summary - Store
// 大总结以一份 JSON 保存 events、characters、arcs、facts 等；L3 Facts 是召回时的投影名称，不是另一份总结存储。

import { getContext } from './memory-context.js';
import { chat_metadata } from "../../../../../../../script.js";
import { EXT_ID } from "../../../core/constants.js";
import { xbLog } from "../../../core/debug-core.js";
import { clearEventVectors, deleteEventVectorsByIds, deleteChunksFromFloor } from "../vector/storage/chunk-store.js";
import {
    applyCharacterAliasUpdates,
    canonicalizeIncrementalSummaryData,
    normalizeCharacterAliases,
} from "./character-aliases.js";
import {
    applyExactSummaryHistoryUndo,
    buildSummaryUndo,
    summaryBatchChanges,
} from "./summary-undo.js";
import { isRelationFact, parseRelationTarget, factKey, FACTS_LIMIT_PER_SUBJECT } from "./fact-predicates.js";
import { createRecordIdAllocator, initializeRecordNumbers } from './record-identity.js';
import { projectSummaryEvent, normalizeEventStringArray } from "./events.js";
import { upgradeStoredEventMemoryRoles } from "./migrations/event-memory-role.js";
import { upgradeSummaryHistory, createSummaryBatch } from './summary-history.js';
export { getRollbackOnceTargetEndMesId } from './summary-history.js';
import { getRollbackOnceTargetEndMesId } from './summary-history.js';
import { maintenanceImpact, sameMemory, restoreMaintenance } from '../maintenance/domain.js';
import { deleteStateVectorsByIds, deleteStateVectorsFromFloor, deleteStateVectorsAtFloors } from '../vector/storage/state-store.js';
import { readSummaryMemory, getPublishedSummaryMemory, commitSummaryMemory, getMemoryCommitState, assertMemoryWritable, rememberLoadedMemory,
    getRuntimeInvalidSourceFloor, getRuntimeSourceRollbackFloor, noteInvalidMemorySource, waitForMemoryCommit,
    publishSummaryMemory, retireSummaryMemorySources, hasUnconfirmedAnchorRetirement } from './memory-commit.js';
import { invalidateMemoryAnchors, updateMaintainedAnchorIndex } from './anchor-invalidation.js';

const MODULE_ID = 'summaryStore';
const loadedEventStores = new WeakSet();

function isPlainObject(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

function normalizeSummaryHistory(history) {
    return upgradeSummaryHistory(history);
}

function normalizeSummaryJson(json) {
    if (json == null) {
        return { value: null, changed: false };
    }

    if (!isPlainObject(json)) {
        return {
            value: {
                keywords: [],
                events: [],
                characters: { main: [] },
                arcs: [],
                facts: [],
            },
            changed: true,
        };
    }

    let changed = false;
    const next = json;

    const normalizedKeywords = Array.isArray(next.keywords)
        ? next.keywords.filter(isPlainObject)
        : [];
    if (!Array.isArray(next.keywords) || normalizedKeywords.length !== next.keywords.length) {
        next.keywords = normalizedKeywords;
        changed = true;
    }

    if (!Array.isArray(next.events)) {
        next.events = [];
        changed = true;
    } else {
        const events = [];
        for (const event of next.events) {
            if (!isPlainObject(event)) {
                changed = true;
                continue;
            }

            let normalizedEvent = event;

            const participants = normalizeEventStringArray(event.participants);
            if (participants.changed) {
                normalizedEvent = normalizedEvent === event ? { ...event } : normalizedEvent;
                normalizedEvent.participants = participants.value;
                changed = true;
            }

            const causedBy = normalizeEventStringArray(event.causedBy);
            if (causedBy.changed) {
                normalizedEvent = normalizedEvent === event ? { ...event } : normalizedEvent;
                normalizedEvent.causedBy = causedBy.value;
                changed = true;
            }

            events.push(normalizedEvent);
        }

        if (events.length !== next.events.length) {
            changed = true;
        }
        if (changed) {
            next.events = events;
        }
    }

    if (!isPlainObject(next.characters)) {
        next.characters = { main: [] };
        changed = true;
    } else if (!Array.isArray(next.characters.main)) {
        next.characters.main = [];
        changed = true;
    } else {
        const main = next.characters.main.filter(item => typeof item === 'string' || isPlainObject(item));
        if (main.length !== next.characters.main.length) {
            next.characters.main = main;
            changed = true;
        }
    }

    if (!Array.isArray(next.arcs)) {
        next.arcs = [];
        changed = true;
    } else {
        const arcs = [];
        for (const arc of next.arcs) {
            if (!isPlainObject(arc)) {
                changed = true;
                continue;
            }

            const moments = Array.isArray(arc.moments)
                ? arc.moments.filter(item => typeof item === 'string' || isPlainObject(item))
                : [];

            if (!Array.isArray(arc.moments) || moments.length !== arc.moments.length) {
                arcs.push({ ...arc, moments });
                changed = true;
                continue;
            }

            arcs.push(arc);
        }

        if (arcs.length !== next.arcs.length) {
            changed = true;
        }
        if (changed) {
            next.arcs = arcs;
        }
    }

    const normalizedAliases = normalizeCharacterAliases(next.characterAliases);
    if (next.characterAliases == null) {
        // Keep the optional alias table absent until it is actually needed.
    } else if (!Array.isArray(next.characterAliases)) {
        next.characterAliases = normalizedAliases;
        changed = true;
    } else if (JSON.stringify(normalizedAliases) !== JSON.stringify(next.characterAliases)) {
        next.characterAliases = normalizedAliases;
        changed = true;
    }

    if (!Array.isArray(next.facts)) {
        const hasOldData = next.world?.length || next.characters?.relationships?.length;
        if (hasOldData) {
            next.facts = migrateToFacts(next);
            delete next.world;
            delete next.characters.relationships;
        } else {
            next.facts = [];
        }
        changed = true;
    } else {
        const facts = next.facts.filter(isPlainObject);
        if (facts.length !== next.facts.length) {
            next.facts = facts;
            changed = true;
        }
    }

    return { value: next, changed };
}

function normalizeSummaryStore(store) {
    if (!store || !isPlainObject(store)) {
        return false;
    }

    let changed = false;

    if (store.lastSummarizedMesId != null) {
        const lastSummarizedMesId = Number(store.lastSummarizedMesId);
        if (!Number.isFinite(lastSummarizedMesId)) {
            if (store.lastSummarizedMesId !== -1) {
                store.lastSummarizedMesId = -1;
                changed = true;
            }
        } else {
            const normalizedMesId = Math.trunc(lastSummarizedMesId);
            if (store.lastSummarizedMesId !== normalizedMesId) {
                store.lastSummarizedMesId = normalizedMesId;
                changed = true;
            }
        }
    }

    const history = normalizeSummaryHistory(store.summaryHistory);
    if (history.changed) {
        store.summaryHistory = history.value;
        changed = true;
    }

    const pendingImportBoundary = store.pendingImportBoundary;
    if (pendingImportBoundary == null || pendingImportBoundary === false) {
        if ('pendingImportBoundary' in store) {
            delete store.pendingImportBoundary;
            changed = true;
        }
    } else if (pendingImportBoundary !== true) {
        store.pendingImportBoundary = true;
        changed = true;
    }

    // Persistent integrity state: a failed rollback must remain blocked after reload
    // until a successful rollback, clear, or import establishes a new canonical base.
    if (store.summaryInvalid !== true && 'summaryInvalid' in store) {
        delete store.summaryInvalid;
        changed = true;
    }

    const json = normalizeSummaryJson(store.json);
    if (json.changed) {
        store.json = json.value;
        changed = true;
    }
    if (initializeRecordNumbers(store, summaryBatchChanges)) changed = true;

    // Alias mappings are identity vocabulary, not summary-history state.
    // Old versions persisted rollback-only migration snapshots; they no
    // longer describe any live behavior and are discarded at the upgrade edge.
    if (Object.hasOwn(store, 'aliasMigrations')) {
        delete store.aliasMigrations;
        changed = true;
    }

    return changed;
}

// ═══════════════════════════════════════════════════════════════════════════
// 基础存取
// ═══════════════════════════════════════════════════════════════════════════

export function getSummaryStore() {
    const { chatId } = getContext();
    if (!chatId) return null;
    chat_metadata.extensions ||= {};
    chat_metadata.extensions[EXT_ID] ||= {};
    rememberLoadedMemory();
    chat_metadata.extensions[EXT_ID].storySummary ||= {};

    const store = chat_metadata.extensions[EXT_ID].storySummary;
    let changed = false;
    if (!loadedEventStores.has(store)) {
        try { changed = normalizeSummaryStore(store); }
        catch (error) {
            if (!['summary_history_invalid', 'invalid_history'].includes(error.code)) throw error;
            // Malformed history stays available for export, never becomes a baseline.
            // This is real structural damage, unlike runtime-only save uncertainty.
            store.summaryInvalid = true;
            xbLog.error(MODULE_ID, 'summary_history_invalid', error);
        }
        changed = upgradeStoredEventMemoryRoles(store) || changed;
        loadedEventStores.add(store);
    }

    // One-time migration: v3.0.4 and earlier persisted this derived Ena cache.
    // Canonical story-summary data is now the only source, so the old cache is discarded.
    if (Object.hasOwn(chat_metadata, 'ena_cached_story_summary')) {
        delete chat_metadata.ena_cached_story_summary;
        changed = true;
    }

    if (changed) {
        store.updatedAt = Date.now();
        // Load conversion stays in memory until the next atomic commit. Never start an
        // unconfirmed background write while merely reading or switching chats.
        xbLog.info(MODULE_ID, '已自动修正总结存储中的旧结构或异常字段');
    }

    return store;
}

export function getPublishedSummaryStore() {
    if (!getSummaryStore()) return null;
    return getPublishedSummaryMemory().storySummary;
}

export function addSummarySnapshot(store, previousEndMesId, endMesId, undo, policy) {
    store.summaryHistory ||= [];
    const batch = createSummaryBatch(previousEndMesId, endMesId, undo, policy);
    store.summaryHistory.push(batch);
}

export function isSummaryRollbackRequired(store, currentLength) {
    const lastSummarized = Number(store?.lastSummarizedMesId);
    if (!Number.isInteger(lastSummarized) || lastSummarized < 0) return false;
    const length = Math.max(0, Math.trunc(Number(currentLength) || 0));
    return length <= lastSummarized && lastSummarized + 1 - length >= 1;
}

export function isSummarySourceValid(store, currentLength) {
    return getRuntimeInvalidSourceFloor() == null && getRuntimeSourceRollbackFloor() == null && store?.summaryInvalid !== true
        && store?.sourceInvalidFromFloor == null && store?.sourceRollbackFromFloor == null
        && !isSummaryRollbackRequired(store, currentLength);
}

export function isSummaryConsumable(store, currentLength) {
    return getMemoryCommitState() === 'ready' && isSummarySourceValid(store, currentLength);
}

// ═══════════════════════════════════════════════════════════════════════════
// 从 facts 提取关系（供关系图 UI 使用）
// ═══════════════════════════════════════════════════════════════════════════

export function extractRelationshipsFromFacts(facts) {
    return (facts || [])
        .filter(f => !f.retracted && isRelationFact(f))
        .map(f => {
            const to = parseRelationTarget(f.p);
            if (!to) return null;
            return {
                id: f.id, from: f.s,
                to,
                label: f.o,
                trend: f.trend || '',
            };
        })
        .filter(Boolean);
}

// ═══════════════════════════════════════════════════════════════════════════
// Facts 合并（KV 覆盖模型）
// ═══════════════════════════════════════════════════════════════════════════

export function mergeFacts(existingFacts, updates, floor, store) {
    const map = new Map();
    const keysById = new Map();

    for (const f of existingFacts || []) {
        if (!f.retracted) {
            const key = factKey(f);
            map.set(key, f);
            keysById.set(f.id, key);
        }
    }

    const allocateFactId = createRecordIdAllocator('facts', existingFacts, store);

    for (const u of updates || []) {
        if (!u.s || !u.p) continue;

        const key = u.id ? keysById.get(u.id) : factKey(u);
        const existing = map.get(key);
        // A deleted fact's old labels may already belong to a different row.
        if (u.id && existing?.id !== u.id) continue;

        if (u.retracted === true) {
            // A later update through another alias can still target this same ID.
            if (existing) map.set(key, { ...existing, retracted: true });
            continue;
        }

        if (!u.o || !String(u.o).trim()) continue;

        const newFact = {
            id: existing?.id || allocateFactId(),
            s: existing?.s ?? u.s.trim(),
            p: existing?.p ?? u.p.trim(),
            o: String(u.o).trim(),
            since: floor,
            _isState: existing?._isState ?? !!u.isState,
        };

        const trend = u.trend === undefined ? existing?.trend : u.trend;
        if (isRelationFact(newFact) && trend) {
            newFact.trend = trend;
        }

        if (existing?._addedAt != null) {
            newFact._addedAt = existing._addedAt;
        } else {
            newFact._addedAt = floor;
        }

        map.set(key, newFact);
    }

    const active = [...map.values()].filter(f => !f.retracted);
    const factsBySubject = new Map();
    for (const f of active) {
        if (f._isState) continue;
        const arr = factsBySubject.get(f.s) || [];
        arr.push(f);
        factsBySubject.set(f.s, arr);
    }

    const toRemove = new Set();
    for (const arr of factsBySubject.values()) {
        if (arr.length > FACTS_LIMIT_PER_SUBJECT) {
            arr.sort((a, b) => (a._addedAt || 0) - (b._addedAt || 0));
            for (let i = 0; i < arr.length - FACTS_LIMIT_PER_SUBJECT; i++) {
                toRemove.add(factKey(arr[i]));
            }
        }
    }

    return active.filter(f => !toRemove.has(factKey(f)));
}


// ═══════════════════════════════════════════════════════════════════════════
// 旧数据迁移
// ═══════════════════════════════════════════════════════════════════════════

export function migrateToFacts(json) {
    if (!json) return [];

    // 已有 facts 则跳过迁移
    if (json.facts?.length) return json.facts;

    const facts = [];
    const allocateFactId = createRecordIdAllocator('facts');

    // 迁移 world（worldUpdate 的持久化结果）
    for (const w of json.world || []) {
        if (!w.category || !w.topic || !w.content) continue;

        let s, p;

        // 解析 topic 格式：status/knowledge/relation 用 "::" 分隔
        if (w.topic.includes('::')) {
            [s, p] = w.topic.split('::').map(x => x.trim());
        } else {
            // inventory/rule 类
            s = w.topic.trim();
            p = w.category;
        }

        if (!s || !p) continue;

        facts.push({
            id: allocateFactId(),
            s,
            p,
            o: w.content.trim(),
            since: w.floor ?? w._addedAt ?? 0,
            _addedAt: w._addedAt ?? w.floor ?? 0,
        });
    }

    // 迁移 relationships
    for (const r of json.characters?.relationships || []) {
        if (!r.from || !r.to) continue;

        facts.push({
            id: allocateFactId(),
            s: r.from,
            p: `对${r.to}的看法`,
            o: r.label || '未知',
            trend: r.trend,
            since: r._addedAt ?? 0,
            _addedAt: r._addedAt ?? 0,
        });
    }

    return facts;
}

function normalizeCharacterNameKey(name) {
    return String(name || '').trim().toLowerCase();
}

function normalizeArcProgress(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(1, n));
}

// ═══════════════════════════════════════════════════════════════════════════
// 大总结数据合并
// ═══════════════════════════════════════════════════════════════════════════

export function mergeNewData(oldJson, parsed, endMesId, options = {}) {
    const beforeJson = structuredClone(oldJson || {});
    const merged = structuredClone(oldJson || {});
    // Resolve this batch's names once, using any identity corrections it carries.
    const { aliasChanged, mergedFactIds } = applyCharacterAliasUpdates(merged, parsed?.characterAliasUpdates || [], endMesId);
    const incoming = canonicalizeIncrementalSummaryData(parsed || {}, merged.characterAliases || [], mergedFactIds);

    // 初始化大总结的各部分
    merged.keywords ||= [];
    merged.events ||= [];
    merged.characters ||= {};
    merged.characters.main ||= [];
    merged.arcs ||= [];

    merged.facts ||= [];

    if (incoming.keywords?.length) {
        merged.keywords = incoming.keywords.map(k => ({ ...k, _addedAt: endMesId }));
    }

    (incoming.events || []).forEach(e => {
        merged.events.push(projectSummaryEvent({ ...e, _addedAt: endMesId }));
    });

    // newCharacters
    const existingMain = new Set(
        (merged.characters.main || [])
            .map(m => normalizeCharacterNameKey(typeof m === 'string' ? m : m.name))
            .filter(Boolean)
    );
    (incoming.newCharacters || []).forEach(rawName => {
        const name = String(typeof rawName === 'string' ? rawName : rawName?.name || '').trim();
        const key = normalizeCharacterNameKey(name);
        if (!key) return;
        if (!existingMain.has(key)) {
            merged.characters.main.push({ name, _addedAt: endMesId });
            existingMain.add(key);
        }
    });

    // arcUpdates
    const arcMap = new Map(
        (merged.arcs || [])
            .map(a => [normalizeCharacterNameKey(a.name), a])
            .filter(([key]) => key)
    );
    (incoming.arcUpdates || []).forEach(update => {
        const name = String(update?.name || '').trim();
        if (!name) return;
        const key = normalizeCharacterNameKey(name);
        const existing = arcMap.get(key);
        const progress = normalizeArcProgress(update.progress ?? existing?.progress ?? 0);
        if (existing) {
            existing.trajectory = update.trajectory;
            existing.progress = progress;
            if (update.newMoment) {
                existing.moments = existing.moments || [];
                existing.moments.push({ text: update.newMoment, _addedAt: endMesId });
            }
        } else {
            arcMap.set(key, {
                name,
                trajectory: update.trajectory,
                progress,
                moments: update.newMoment ? [{ text: update.newMoment, _addedAt: endMesId }] : [],
                _addedAt: endMesId,
            });
        }
    });
    merged.arcs = Array.from(arcMap.values());

    // facts 与其他大总结字段参与同一次合并及撤销差量。
    merged.facts = mergeFacts(merged.facts, incoming.factUpdates || [], endMesId, options?.store);

    if (options?.returnMeta) return { json: merged, aliasChanged, undo: buildSummaryUndo(beforeJson, merged, { aliasChanged }) };
    return merged;
}

// ═══════════════════════════════════════════════════════════════════════════
// 回滚
// ═══════════════════════════════════════════════════════════════════════════

// The source tracker owns both the cache retirement and the summary undo boundary.
export async function rollbackSummaryIfNeeded({ changedFromFloor = null, invalidateFromFloor = null, invalidateFloors = null,
    invalidateSourceCache = null, sourceChange = null, isCurrent = () => true } = {}) {
    const { chatId } = getContext();
    if (sourceChange) {
        changedFromFloor = sourceChange.rollbackFromFloor;
        invalidateFromFloor = sourceChange.fromFloor;
        invalidateFloors = sourceChange.anchorFloors;
        if (changedFromFloor == null && invalidateFromFloor == null && !invalidateFloors.length
            && !sourceChange.bodyFloors.length) return { status: 'not_needed' };
    }
    const ownerStore = getSummaryStore();
    const stillOwns = () => isCurrent() && getContext().chatId === chatId && getSummaryStore() === ownerStore;
    // Retire synchronously, including the rollback view of an in-flight manual save.
    if (!sourceChange && (invalidateFloors !== null || invalidateFromFloor !== null || changedFromFloor !== null)) {
        retireSummaryMemorySources(chatId, invalidateFloors !== null && changedFromFloor === null
            ? { floors: invalidateFloors } : { fromFloor: invalidateFromFloor ?? changedFromFloor });
    }
    const needsUndo = isSummaryRollbackRequired(ownerStore, Math.min(changedFromFloor ?? Infinity,
        ownerStore?.sourceRollbackFromFloor ?? Infinity, getRuntimeSourceRollbackFloor() ?? Infinity));
    if (!await waitForMemoryCommit(undefined, { recover: needsUndo })) return { status: 'deferred' };
    if (!stillOwns()) return { status: 'stale' };
    assertMemoryWritable(chatId);
    const store = getSummaryStore();
    // Cache cleanup failures never imply an L2 undo. Only observed deletion/swipe
    // or an explicitly retained rollback boundary can shorten valid L2 source.
    const validPrefixLength = Math.min(changedFromFloor ?? Infinity,
        store?.sourceRollbackFromFloor ?? Infinity, getRuntimeSourceRollbackFloor() ?? Infinity);
    const pendingCacheFloor = sourceChange ? Infinity
        : Math.min(store?.sourceInvalidFromFloor ?? Infinity, getRuntimeInvalidSourceFloor() ?? Infinity);
    // Retire before undo, including operations whose anchors were already deleted by the Agent.
    const rollbackRequired = store && isSummaryRollbackRequired(store, validPrefixLength);
    const localEdit = invalidateFloors !== null && pendingCacheFloor === Infinity
        && validPrefixLength === Infinity && changedFromFloor === null && !rollbackRequired;
    const invalidFrom = Math.min(pendingCacheFloor, invalidateFromFloor ?? changedFromFloor ?? Infinity, ...(invalidateFloors || []));
    if (!rollbackRequired && !Number.isFinite(invalidFrom)) return { status: 'not_needed' };
    if (sourceChange) {
        if (invalidateFromFloor != null) retireSummaryMemorySources(chatId, { fromFloor: invalidateFromFloor });
        if (invalidateFloors.length) retireSummaryMemorySources(chatId, { floors: invalidateFloors, previousBody: sourceChange.previousBody });
    } else if (localEdit) retireSummaryMemorySources(chatId, { floors: invalidateFloors });
    else retireSummaryMemorySources(chatId, { fromFloor: invalidFrom });
    const previous = readSummaryMemory();
    let next = previous;
    const invalidate = async () => {
        if (sourceChange) {
            if (invalidateFromFloor != null) await deleteStateVectorsFromFloor(chatId, invalidateFromFloor);
            if (invalidateFloors.length) await deleteStateVectorsAtFloors(chatId, invalidateFloors);
        } else if (localEdit) await deleteStateVectorsAtFloors(chatId, invalidateFloors);
        else await deleteStateVectorsFromFloor(chatId, invalidFrom);
        // A reloaded page has no tracker callback. A retained cache boundary may
        // also predate this page's narrower observation; retire that whole suffix.
        if (Number.isFinite(pendingCacheFloor) || (!localEdit && !invalidateSourceCache)) await deleteChunksFromFloor(chatId, invalidFrom);
        else await invalidateSourceCache?.();
    };
    if (!rollbackRequired) {
        try {
            await invalidate();
            if (!stillOwns()) return { status: 'stale' };
            if (sourceChange?.deletion && hasUnconfirmedAnchorRetirement()) {
                const retired = readSummaryMemory();
                await commitSummaryMemory(chatId, retired, { previous: retired, validate: assertSourceOwner });
            }
            if (sourceChange && changedFromFloor === null) return { status: 'not_needed' };
            if (ownerStore.sourceInvalidFromFloor == null && ownerStore.sourceRollbackFromFloor == null
                && getRuntimeInvalidSourceFloor() == null && getRuntimeSourceRollbackFloor() == null) return { status: 'not_needed' };
            if (!await waitForMemoryCommit(undefined, { recover: false })) return { status: 'deferred' };
            if (!stillOwns()) return { status: 'stale' };
            const latest = readSummaryMemory();
            const remainingCacheFloor = Math.min(latest.storySummary.sourceInvalidFromFloor ?? Infinity, getRuntimeInvalidSourceFloor() ?? Infinity);
            const remainingRollbackFloor = Math.min(latest.storySummary.sourceRollbackFromFloor ?? Infinity, getRuntimeSourceRollbackFloor() ?? Infinity);
            // This cleanup cannot release a newer obligation outside the range it handled.
            if ((localEdit && Number.isFinite(remainingCacheFloor)) || remainingCacheFloor < invalidFrom
                || remainingRollbackFloor < validPrefixLength) return { status: 'deferred' };
            const storySummary = { ...latest.storySummary };
            delete storySummary.sourceInvalidFromFloor;
            delete storySummary.sourceRollbackFromFloor;
            publishSummaryMemory(chatId, { ...latest, storySummary }, { previous: latest, resolvesSourceInvalidity: true });
        } catch (error) {
            error.code ||= 'memory_cache_invalidation_failed';
            // The host has already edited/deleted the source. A failed cleanup must not
            // leave its old anchors consumable, even when no L2 rollback was required.
            if (!sourceChange && stillOwns()) {
                noteInvalidMemorySource(invalidFrom);
                if (getMemoryCommitState() === 'source_invalid') {
                    const latest = readSummaryMemory();
                    const blocked = structuredClone(latest);
                    blocked.storySummary.sourceInvalidFromFloor = invalidFrom;
                    publishSummaryMemory(chatId, blocked, { previous: latest });
                }
            }
            throw error;
        }
        // L0/L1 cleanup succeeded without an L2 undo. L2 history validity is
        // checked by its own consumers, not by the raw-source maintenance gate.
        return { status: 'not_needed' };
    }
    function assertSourceOwner() {
        if (!stillOwns()) throw Object.assign(new Error('summary_chat_changed_before_save'), { code: 'summary_chat_changed_before_save' });
    }
    noteInvalidMemorySource(sourceChange ? null : invalidFrom, validPrefixLength);
    // Real L2 undo mutates its draft; never let it change the detached baseline.
    next = structuredClone(next);
    const history = next.storySummary.summaryHistory || [];
    const target = [...history].reverse().find(entry => entry.endMesId < validPrefixLength)?.endMesId ?? -1;
    const baseline = history.find(entry => entry.kind === 'baseline');
    if (baseline && target < baseline.endMesId) {
        delete next.storySummary.sourceInvalidFromFloor;
        next.storySummary.sourceRollbackFromFloor = validPrefixLength;
        await commitSummaryMemory(chatId, next, { previous, invalidate, validate: assertSourceOwner, resolvesSourceInvalidity: true });
        return { status: 'failed', reason: 'source_boundary_invalid', targetEndMesId: target };
    }
    const rollback = await executeRollback(chatId, store, target, {
        previous, next, invalidate, resolvesSourceInvalidity: true, preserveAnchors: !!sourceChange,
        validate: assertSourceOwner, sourceOperationId: sourceChange?.operationId,
    });
    if (rollback.status === 'failed' && stillOwns() && getMemoryCommitState() !== 'unconfirmed') {
        const blocked = structuredClone(previous);
        if (rollback.reason === 'history_discontinuous') blocked.storySummary.summaryInvalid = true;
        if (!sourceChange) blocked.storySummary.sourceInvalidFromFloor = invalidFrom;
        blocked.storySummary.sourceRollbackFromFloor = validPrefixLength;
        // Cache cleanup failed or undo conflicted: preserve memory, persist only the source/integrity block.
        await commitSummaryMemory(chatId, blocked, { previous });
    }
    return rollback;
}

export async function invalidateSummaryAnchors(chatId, fromFloor = 0, reason = 'source_changed', { persistence = 'confirmed' } = {}) {
    getSummaryStore();
    if (persistence === 'host') {
        const { atomIds, retired } = retireSummaryMemorySources(chatId, { fromFloor, reason });
        await deleteStateVectorsFromFloor(chatId, fromFloor);
        return { atomIds, retired };
    }
    const previous = readSummaryMemory();
    const { next, ...impact } = invalidateMemoryAnchors(previous, fromFloor, reason);
    await commitSummaryMemory(chatId, next, { previous,
        invalidate: () => deleteStateVectorsFromFloor(chatId, fromFloor) });
    return impact;
}

function hasSummaryContent(json) {
    if (!json) return false;
    const hasKnownContent = (
        (json.keywords || []).length > 0
        || (json.events || []).length > 0
        || (json.characters?.main || []).length > 0
        || (json.arcs || []).length > 0
        || (json.facts || []).length > 0
        || (json.characterAliases || []).length > 0
    );
    if (hasKnownContent) return true;

    const knownFields = new Set(['keywords', 'events', 'characters', 'arcs', 'facts', 'characterAliases']);
    if (Object.keys(json).some(field => !knownFields.has(field))) return true;
    return isPlainObject(json.characters)
        && Object.keys(json.characters).some(field => field !== 'main');
}

export async function executeRollback(chatId, store, targetEndMesId, options = {}) {
    if (getSummaryStore() !== store) throw new Error('summary_store_changed');
    assertMemoryWritable(chatId);
    const previous = options.previous || readSummaryMemory();
    const next = options.next || structuredClone(previous);
    const draft = next.storySummary;
    const currentBatch = draft.summaryHistory?.find(entry => entry.endMesId === draft.lastSummarizedMesId);
    const maintenanceOnly = targetEndMesId === draft.lastSummarizedMesId && currentBatch?.kind === 'baseline';
    const maintenance = (draft.summaryHistory || []).filter(entry => entry.endMesId > targetEndMesId || (maintenanceOnly && entry === currentBatch))
        .flatMap(entry => entry.maintenance || []);
    const impact = maintenanceImpact(maintenance.flatMap(receipt => receipt.operations));
    let restored;
    try {
        restored = maintenanceOnly
            ? restoreMaintenance({ json: draft.json, atoms: next.stateAtoms }, maintenance)
            : applyExactSummaryHistoryUndo(draft.json, draft.summaryHistory, targetEndMesId, draft.lastSummarizedMesId, next.stateAtoms);
    } catch {
        return { status: 'failed', reason: 'history_discontinuous', targetEndMesId };
    }
    if (restored.historyDiscontinuous) return { status: 'failed',
        reason: restored.baselineCrossed ? 'source_boundary_invalid' : 'history_discontinuous', targetEndMesId };
    const oldEvents = draft.json?.events || [];
    const retainedEvents = new Map((restored.json.events || []).map(event => [event.id, event]));
    const deletedEventIds = oldEvents.filter(event => !sameMemory(event, retainedEvents.get(event.id))).map(event => event.id);
    draft.json = hasSummaryContent(restored.json) ? restored.json : null;
    if (!options.preserveAnchors) {
        next.stateAtoms = restored.atoms;
        updateMaintainedAnchorIndex(next, impact.floors);
    }
    draft.lastSummarizedMesId = targetEndMesId;
    draft.summaryHistory = (draft.summaryHistory || []).filter(entry => entry.endMesId <= targetEndMesId);
    if (maintenanceOnly) draft.summaryHistory.find(entry => entry.endMesId === targetEndMesId).maintenance = [];
    delete draft.summaryInvalid;
    const invalidSourceFloor = Math.min(draft.sourceInvalidFromFloor ?? Infinity, getRuntimeInvalidSourceFloor() ?? Infinity);
    const rollbackSourceFloor = Math.min(draft.sourceRollbackFromFloor ?? Infinity, getRuntimeSourceRollbackFloor() ?? Infinity);
    // Undoing L2 alone does not prove that stale raw-source caches were retired.
    if (options.resolvesSourceInvalidity || !Number.isFinite(invalidSourceFloor)) delete draft.sourceInvalidFromFloor;
    else draft.sourceInvalidFromFloor = invalidSourceFloor;
    if (targetEndMesId < rollbackSourceFloor) delete draft.sourceRollbackFromFloor;
    else draft.sourceRollbackFromFloor = rollbackSourceFloor;
    if (targetEndMesId < 0) {
        draft.hideSummarizedHistory = false;
        if (draft.json) draft.pendingImportBoundary = true;
        else delete draft.pendingImportBoundary;
    } else delete draft.pendingImportBoundary;
    draft.updatedAt = Date.now();
    const receipt = options.sourceOperationId && draft.sourceOperations?.find(op => op.id === options.sourceOperationId);
    if (receipt) {
        // Commit the L2 undo and its exact cache work in the same host save.
        // The cache transaction consumes this even following a crash.
        if (targetEndMesId < 0 && !draft.json) receipt.retiredEvents = 'all';
        else if (deletedEventIds.length) receipt.retiredEvents = deletedEventIds;
    }
    try {
        // Both runtime boundaries are now either resolved or represented in draft.
        await commitSummaryMemory(chatId, next, { previous, validate: options.validate, resolvesSourceInvalidity: true, invalidate: async () => {
            await options.invalidate?.();
            if (!receipt) {
                if (targetEndMesId < 0 && !draft.json) await clearEventVectors(chatId);
                else if (deletedEventIds.length) await deleteEventVectorsByIds(chatId, deletedEventIds);
            }
            if (!options.preserveAnchors && impact.atomIds.length) await deleteStateVectorsByIds(chatId, impact.atomIds);
        } });
    } catch (error) {
        xbLog.error(MODULE_ID, '总结回滚未提交', error);
        return { status: 'failed', reason: error.code || 'metadata_persistence_failed', targetEndMesId };
    }
    return { status: 'rolled_back', targetEndMesId };
}

export async function rollbackSummaryOnce(chatId) {
    const store = getSummaryStore();
    if (!store) {
        return { success: false, reason: 'store_unavailable', targetEndMesId: null, clearedAll: false, clearedBoundary: false };
    }

    const targetEndMesId = getRollbackOnceTargetEndMesId(store);
    if (targetEndMesId == null) {
        return { success: false, reason: 'rollback_unavailable', targetEndMesId: null, clearedAll: false, clearedBoundary: false };
    }

    let rollback;
    try {
        rollback = await executeRollback(chatId, store, targetEndMesId);
    } catch (error) {
        xbLog.error(MODULE_ID, '手动总结回滚发生未处理异常', error);
        rollback = { status: 'failed', reason: 'rollback_exception', targetEndMesId };
    }
    if (rollback.status !== 'rolled_back') {
        return { success: false, reason: rollback.reason || 'rollback_failed', targetEndMesId, clearedAll: false, clearedBoundary: false };
    }
    return {
        success: true,
        targetEndMesId,
        clearedAll: targetEndMesId < 0 && !hasSummaryContent(store.json),
        clearedBoundary: targetEndMesId < 0,
    };
}

export async function clearSummaryData(chatId) {
    getSummaryStore();
    const previous = readSummaryMemory();
    const invalidSourceFloor = Math.min(previous.storySummary.sourceInvalidFromFloor ?? Infinity, getRuntimeInvalidSourceFloor() ?? Infinity);
    const retired = Number.isFinite(invalidSourceFloor) ? invalidateMemoryAnchors(previous, invalidSourceFloor).next : previous;
    const next = structuredClone(retired);
    const store = next.storySummary;
    delete store.json;
    delete store.removedGraphPeople;
    store.lastSummarizedMesId = -1;
    store.summaryHistory = [];
    delete store.pendingImportBoundary;
    delete store.summaryInvalid;
    delete store.sourceInvalidFromFloor;
    delete store.sourceRollbackFromFloor;
    store.hideSummarizedHistory = false;
    store.updatedAt = Date.now();
    await commitSummaryMemory(chatId, next, { previous, resolvesSourceInvalidity: true, invalidate: async () => {
        if (Number.isFinite(invalidSourceFloor)) {
            await deleteStateVectorsFromFloor(chatId, invalidSourceFloor);
            await deleteChunksFromFloor(chatId, invalidSourceFloor);
        }
        await clearEventVectors(chatId);
    } });
}

// ═══════════════════════════════════════════════════════════════════════════
// facts 数据读取（供提示词装配和召回使用）
// ═══════════════════════════════════════════════════════════════════════════

export function getFacts(store = getPublishedSummaryStore()) {
    return (store?.json?.facts || []).filter(f => !f.retracted);
}

export function getNewCharacters() {
    const store = getSummaryStore();
    return (store?.json?.characters?.main || []).map(m =>
        typeof m === 'string' ? m : m.name
    );
}
