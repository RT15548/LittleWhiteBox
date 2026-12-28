// Model output boundary. No store mutation; temporary references live only here.
import { tryParseJson } from '../../../shared/common/json-candidate.js';
import { sanitizeCharacterAliasUpdates } from '../data/character-aliases.js';
import { normalizeEventMemoryRole, stripEventSourceMarkers } from '../data/events.js';
import { KEYWORD_WEIGHTS, DEFAULT_KEYWORD_WEIGHT } from '../data/keywords.js';
import { highestRecordNumber } from '../data/record-identity.js';
import { factKey, isRelationFact, RELATION_TRENDS } from '../data/fact-predicates.js';
import { parseModelArcProgress } from './arc-progress.js';

const FACT_PREDICATE_ALIASES = new Map([
    ['当前位置', '位置'], ['当前所在地', '位置'], ['所在位置', '位置'],
    ['所在地', '位置'], ['当前状态', '状态'],
]);
const SOURCE_ERRORS = {
    source_missing: '缺少来源楼层标注',
    source_ambiguous: '来源楼层标注不唯一',
    source_format: '来源楼层须为 (#X)、(#X-Y) 或 (#X、#Y)',
    source_body_empty: '事件须有正文，不能只有楼层标注',
    source_range: '来源楼层须按顺序落在本批范围内',
};

// Only code-owned paths and requirements go back to the model, never received values.
export class SummaryFieldError extends Error {
    constructor(path, reason, code = 'invalid_summary_field') {
        super(`${path}：${reason}`);
        this.code = code;
        this.path = path;
        this.reason = reason;
    }
}

function invalid(path, reason) {
    throw new SummaryFieldError(path, reason);
}

function invalidSource(path, code) {
    throw new SummaryFieldError(path, SOURCE_ERRORS[code], code);
}

function object(value, path) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) invalid(path, '须为对象');
    return value;
}

function optionalText(value) {
    return typeof value === 'string' ? value.trim() : '';
}

function text(value, path) {
    const result = optionalText(value);
    if (!result) invalid(path, '须为非空文本');
    return result;
}

function array(value, path) {
    if (!Array.isArray(value)) invalid(path, '须为数组');
    return value;
}

function optionalArray(value, path) {
    return value == null ? [] : array(value, path);
}

function stringList(value) {
    let items = value;
    const item = optionalText(value);
    // A stringified list such as "[]" must not become a character name.
    if (item.startsWith('[') || item.startsWith('{')) {
        const decoded = tryParseJson(item);
        if (decoded.ok) items = decoded.value;
    }
    return (Array.isArray(items) ? items : [items]).map(optionalText).filter(Boolean);
}

function parseSourceMarkerBody(value) {
    // Normalize only source notation, never narrative text or other numerals.
    const body = value
        .replace(/[＃０-９－，]/gu, character => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
        .replace(/[−–—~～至到]/gu, '-')
        .trim();
    const range = body.match(/^(\d+)(?:\s*-\s*#?\s*(\d+))?$/u);
    if (range) return { list: false, floors: [Number(range[1]), Number(range[2] ?? range[1])] };
    if (/^\d+(?:\s*[,、]\s*#?\s*\d+)+$/u.test(body)) {
        return { list: true, floors: body.split(/\s*[,、]\s*#?\s*/u).map(Number) };
    }
    return null;
}

function eventSummary(value, path, startFloor, endFloor) {
    const summary = text(value, path);
    // Require the explicit # prefix so ordinary numeric parentheses stay prose.
    // Count malformed markers too: never silently drop an ambiguous source.
    const markers = [...summary.matchAll(/[（(]\s*[#＃]([^（）()]*)[）)]/gu)];
    if (!markers.length) invalidSource(path, 'source_missing');
    if (markers.length !== 1) invalidSource(path, 'source_ambiguous');
    const marker = markers[0];
    const parsed = parseSourceMarkerBody(marker[1]);
    if (!parsed) invalidSource(path, 'source_format');
    const { list, floors } = parsed;
    if (floors.some(floor => !Number.isSafeInteger(floor) || floor < startFloor || floor > endFloor)
        || (!list && floors[0] > floors[1])) {
        invalidSource(path, 'source_range');
    }
    // Project explicit sources to the runtime's continuous envelope once, at input.
    const start = floors.reduce((min, floor) => Math.min(min, floor));
    const end = floors.reduce((max, floor) => Math.max(max, floor));
    const canonicalMarker = `(#${start}${start === end ? '' : `-${end}`})`;
    const prefix = summary.slice(0, marker.index);
    const suffix = summary.slice(marker.index + marker[0].length);
    const prose = (prefix + suffix).trim();
    if (!prose) invalidSource(path, 'source_body_empty');
    // Retrieval still receives exactly one standard suffix, regardless of layout.
    return suffix ? `${prose} ${canonicalMarker}` : `${prefix}${canonicalMarker}`;
}

function resolveCauses(value, selfId, eventIds, newIds) {
    const resolved = new Set();
    for (const ref of stringList(value)) {
        const position = ref.match(/^new-([1-9]\d*)$/);
        const id = position ? newIds[Number(position[1]) - 1]
            : /^evt-\d+$/.test(ref) && eventIds.has(ref) ? ref : undefined;
        if (id && id !== selfId) resolved.add(id);
    }
    return [...resolved];
}

function prepareArc(update, path) {
    object(update, path);
    const name = text(update.name, `${path}.name`);
    const trajectory = text(update.trajectory, `${path}.trajectory`);
    const progress = parseModelArcProgress(update.progress);
    const newMoment = optionalText(update.newMoment);
    return {
        name, trajectory,
        ...(progress === null ? {} : { progress }),
        ...(newMoment ? { newMoment } : {}),
    };
}

function prepareFact(update, path, ids) {
    object(update, path);
    const s = text(update.s, `${path}.s`);
    const predicate = text(update.p, `${path}.p`);
    const p = FACT_PREDICATE_ALIASES.get(predicate) || predicate;
    // The model identifies a fact by the labels it received. Bind that pair
    // before a concurrent rename or this batch's aliases can change its meaning.
    const id = ids.get(factKey({ s, p: predicate })) || ids.get(factKey({ s, p }));
    const target = id ? { id, s, p } : { s, p };
    if (update.retracted !== undefined && typeof update.retracted !== 'boolean') {
        invalid(`${path}.retracted`, '撤回事实时填布尔值 true，更新时省略');
    }
    if (update.retracted === true) return { ...target, retracted: true };
    const fact = { ...target, o: text(update.o, `${path}.o`) };
    // mergeFacts owns existing classifications. A new fact needs an explicit choice.
    const state = typeof update.isState === 'string' ? update.isState.trim() : update.isState;
    if (state === true || state === 'true') fact.isState = true;
    else if (state === false || state === 'false') fact.isState = false;
    else if (!id) invalid(`${path}.isState`, '新增事实须用 true 或 false 标明是否为核心事实');
    if (isRelationFact(fact) && update.trend !== undefined) {
        // Omission keeps the saved label. An explicit invalid label clears it.
        const trend = optionalText(update.trend);
        fact.trend = RELATION_TRENDS.includes(trend) ? trend : null;
    }
    return fact;
}

function prepareKeywords(value) {
    // Keywords replace the entire set. A partial set would silently remove old ones.
    if (!Array.isArray(value)) return [];
    const keywords = [];
    for (const keyword of value) {
        const label = optionalText(keyword?.text);
        if (!label) return [];
        const weight = optionalText(keyword.weight);
        keywords.push({ text: label, weight: KEYWORD_WEIGHTS.includes(weight) ? weight : DEFAULT_KEYWORD_WEIGHT });
    }
    return keywords;
}

function titleFromSummary(summary) {
    const prose = stripEventSourceMarkers(summary);
    const first = prose.split(/[。！？!?\n]/u, 1)[0] || prose;
    return Array.from(first).slice(0, 24).join('').trim();
}

/** Validate and project one generated batch before any merge or persistence. */
export function prepareSummaryResult(parsed, { existingEvents = [], existingFacts = [], startFloor, endFloor }) {
    object(parsed, 'summary');
    const rawEvents = array(parsed.events, 'events');
    const nextId = highestRecordNumber('events', existingEvents) + 1;
    if (rawEvents.length && (!Number.isSafeInteger(nextId)
        || rawEvents.length - 1 > Number.MAX_SAFE_INTEGER - nextId)) {
        throw new RangeError('事件编号超出安全整数范围');
    }
    const newIds = rawEvents.map((_, i) => `evt-${nextId + i}`);
    // Bind against the complete batch before any event is merged or saved.
    const eventIds = new Set([...existingEvents.map(event => event.id), ...newIds]);
    const events = rawEvents.map((event, i) => {
        const path = `events[${i}]`;
        object(event, path);
        const summary = eventSummary(event.summary, `${path}.summary`, startFloor, endFloor);
        const timeLabel = Number.isFinite(event.timeLabel) ? String(event.timeLabel) : optionalText(event.timeLabel);
        return {
            id: newIds[i],
            title: optionalText(event.title) || titleFromSummary(summary),
            summary,
            ...(timeLabel ? { timeLabel } : {}),
            participants: stringList(event.participants),
            memoryRole: normalizeEventMemoryRole(event.memoryRole),
            causedBy: resolveCauses(event.causedBy, newIds[i], eventIds, newIds),
        };
    });
    const arcUpdates = optionalArray(parsed.arcUpdates, 'arcUpdates').map((update, i) => prepareArc(update, `arcUpdates[${i}]`));
    const factIds = new Map(existingFacts.map(fact => [factKey(fact), fact.id]));
    const factUpdates = optionalArray(parsed.factUpdates, 'factUpdates').map((update, i) => prepareFact(update, `factUpdates[${i}]`, factIds));
    return {
        events, arcUpdates, factUpdates,
        keywords: prepareKeywords(parsed.keywords),
        newCharacters: stringList(parsed.newCharacters),
        characterAliasUpdates: sanitizeCharacterAliasUpdates(parsed.characterAliasUpdates),
    };
}
