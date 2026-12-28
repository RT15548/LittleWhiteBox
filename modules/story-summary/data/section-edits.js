import { EDITABLE_FIELDS, memoryKey, sameMemory } from '../maintenance/domain.js';
import { createRecordIdAllocator } from './record-identity.js';
import { factsFromRelationships, validateEditedFacts } from './fact-edits.js';
import { normalizeAliasNameKey, validateAliasGraph } from './character-aliases.js';

// The editor owns only changes from its opening snapshot. Background additions,
// removals and untouched fields retain their latest values; explicit user edits win.
function applyRecordEdits(before, edited, current, keyOf, fields, create) {
    const original = new Map(before.map(item => [keyOf(item), item]));
    const submitted = new Set(edited.map(keyOf));
    const result = new Map(current.map(item => [keyOf(item), structuredClone(item)]));
    for (const key of original.keys()) if (!submitted.has(key)) result.delete(key);
    for (const item of edited) {
        const key = keyOf(item);
        const previous = original.get(key);
        if (!previous) {
            const added = create ? create(item) : { ...result.get(key), ...structuredClone(item) };
            result.set(keyOf(added), added);
            continue;
        }
        const changed = fields.filter(field => !sameMemory(previous[field], item[field]));
        if (!changed.length) continue;
        if (create && (!result.has(key) || result.get(key).retracted)) {
            throw Object.assign(new Error('summary_record_removed'), { code: 'summary_record_removed' });
        }
        const next = result.get(key) || structuredClone(item);
        for (const field of changed) {
            if (Object.hasOwn(item, field)) next[field] = structuredClone(item[field]);
            else delete next[field];
        }
        result.set(key, next);
    }
    return [...result.values()];
}

export function applySummarySectionEdit(section, before, edited, current, store = {}, floor = 0) {
    if (section === 'characterAliases') {
        // Check duplicate sources before the keyed merge collapses them.
        validateAliasGraph(edited);
        return applyRecordEdits(before, edited, current, alias => normalizeAliasNameKey(alias.from), EDITABLE_FIELDS.characterAliases);
    }
    if (section === 'relationships') {
        return applySummarySectionEdit('facts', factsFromRelationships(before), factsFromRelationships(edited), current, store, floor);
    }
    const keyOf = item => memoryKey(section, item);
    const fields = EDITABLE_FIELDS[section].filter(field => field !== '_isState');
    if (section !== 'facts' && section !== 'events') return applyRecordEdits(before, edited, current, keyOf, fields);
    const allocate = createRecordIdAllocator(section, current, store);
    const result = applyRecordEdits(before, edited, current, keyOf, fields, item => {
        const record = { id: allocate(), _addedAt: floor };
        for (const field of fields) if (Object.hasOwn(item, field)) record[field] = structuredClone(item[field]);
        if (section === 'facts') record.since = floor;
        return record;
    });
    if (section === 'facts') validateEditedFacts(current, result);
    return result;
}
