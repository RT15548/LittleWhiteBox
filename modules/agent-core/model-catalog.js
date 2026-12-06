export function normalizeSavedModels(values) {
    return Array.isArray(values) ? [...new Set(values.filter(value => typeof value === 'string').map(value => value.trim()).filter(Boolean))] : [];
}
