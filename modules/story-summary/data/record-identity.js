const series = {
    events: { field: 'lastEventNumber', prefix: 'evt-', pattern: /^evt-(\d+)$/ },
    facts: { field: 'lastFactNumber', prefix: 'f-', pattern: /^f-(\d+)$/ },
};

export function highestRecordNumber(collection, records, last = 0) {
    const { pattern } = series[collection];
    for (const item of records) {
        const match = pattern.exec(String(item.id || '').trim());
        if (match) last = Math.max(last, Number(match[1]));
    }
    return last;
}

// The counters belong to the chat, outside the reversible summary JSON.
// Only a private write draft may advance them; parsing uses a disposable owner.
export function createRecordIdAllocator(collection, records = [], store = {}) {
    const { field, prefix } = series[collection];
    store[field] = highestRecordNumber(collection, records, store[field]);
    return () => {
        const next = store[field] + 1;
        if (!Number.isSafeInteger(next)) throw new RangeError('summary_id_exhausted');
        store[field] = next;
        return prefix + next;
    };
}

// Imported records can have blank or duplicate IDs. Keep all unique IDs and
// allocate replacements above both the imported and the chat's existing range.
export function assignRecordIds(collection, records, store) {
    const allocate = createRecordIdAllocator(collection, records, store);
    const used = new Set();
    return records.map(item => {
        let id = String(item.id || '').trim();
        if (!id || used.has(id)) id = allocate();
        used.add(id);
        return id === item.id ? item : { ...item, id };
    });
}

// Upgrade chats saved before per-chat numbering. Deleted records may only
// survive in undo entries or maintenance receipts. Retire with those formats.
export function initializeRecordNumbers(store, batchChanges) {
    if (!store.json || Object.values(series).every(({ field }) => Object.hasOwn(store, field))) return false;
    const observe = change => {
        if (!Object.hasOwn(series, change.collection)) return;
        const { field } = series[change.collection];
        for (const rows of [change.before, change.after]) {
            if (rows) store[field] = highestRecordNumber(change.collection, Array.isArray(rows) ? rows : [rows], store[field]);
        }
    };
    for (const batch of store.summaryHistory || []) {
        for (const change of batchChanges(batch.undo)) observe(change);
        for (const receipt of batch.maintenance || []) {
            for (const operation of receipt.operations) operation.changes.forEach(observe);
        }
    }
    // Initializing the two counters alone does not change the content date.
    let changed = false;
    for (const collection of Object.keys(series)) {
        const previous = store.json[collection];
        const rows = assignRecordIds(collection, previous, store);
        if (rows.some((item, index) => item !== previous[index])) {
            store.json[collection] = rows;
            changed = true;
        }
    }
    return changed;
}
