import { factKeyConflicts, relationPredicate } from './fact-predicates.js';

// The graph is a projection. Converting BOTH sides of the form back to facts
// makes a changed endpoint a field edit and preserves unedited stored wording.
export function factsFromRelationships(relationships) {
    return relationships.map(({ id, from, to, label, trend }) => ({
        id, s: from, p: relationPredicate(to), o: label || '未知', ...(trend ? { trend } : {}),
    }));
}

export function validateEditedFacts(before, after) {
    if (factKeyConflicts(before, after).length) {
        throw Object.assign(new Error('summary_duplicate_fact'), { code: 'summary_duplicate_fact' });
    }
}
