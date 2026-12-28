export const RELATION_TRENDS = Object.freeze(['破裂', '厌恶', '反感', '陌生', '投缘', '亲密', '交融']);
export const FACTS_LIMIT_PER_SUBJECT = 10;

export const factKey = fact => `${fact.s}::${fact.p}`;

// Only a new collision belongs to this edit. An unrelated duplicate already
// present in an imported chat must not block other additions or corrections.
export function factKeyConflicts(before, after) {
    const original = new Map(before.filter(fact => !fact.retracted).map(fact => [fact.id, factKey(fact)]));
    const seen = new Map(), conflicts = [];
    for (const fact of after) {
        if (fact.retracted) continue;
        const key = factKey(fact), previous = seen.get(key);
        if (previous && (original.get(previous.id) !== key || original.get(fact.id) !== key)) {
            conflicts.push([previous, fact]);
        }
        seen.set(key, fact);
    }
    return conflicts;
}

export const relationPredicate = target => `对${target}的看法`;

export function parseRelationTarget(predicate) {
    const match = String(predicate || '').trim().match(/^对(.+)的/);
    return match?.[1]?.trim() || null;
}

export function isRelationFact(fact) {
    return !!parseRelationTarget(fact?.p);
}
