export const DEFAULT_PERMISSION_MODE = 'default';
export const AGENT_PERMISSION_MODE_LABEL = '执行权限';
export const DEFAULT_MAX_TOKENS = 32000;
export const DEFAULT_CONTEXT_WINDOW = 256000;
// A request shares the model window between input and the reserved reply.
/** @param {{ contextWindow?: number, maxTokens?: number | null }} [config] */
export function modelInputLimit({ contextWindow = DEFAULT_CONTEXT_WINDOW, maxTokens = 0 } = {}) {
    return Math.max(0, Math.floor(contextWindow - (maxTokens ?? 0)));
}
export const COMPACTION_PERCENTAGES = [70, 80, 90, 0];
export const AGENT_PERMISSION_MODE_OPTIONS = Object.freeze([
    { value: 'default', label: '默认权限' },
    { value: 'full', label: '完全权限' },
]);
const IMAGE_INPUT_LABEL = '模型支持识图';
export const AGENT_IMAGE_INPUT_COPY = Object.freeze({
    label: IMAGE_INPUT_LABEL,
    requestFailed: `可在 模型设置里关闭「${IMAGE_INPUT_LABEL}」。`,
});
export function normalizePermissionMode(value) {
    return value === 'full' ? 'full' : DEFAULT_PERMISSION_MODE;
}

export function normalizeMaxTokens(value, fallback = DEFAULT_MAX_TOKENS) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric) || numeric <= 0) {
        const fallbackNumeric = Number(fallback);
        return Number.isFinite(fallbackNumeric) && fallbackNumeric > 0
            ? Math.floor(fallbackNumeric)
            : DEFAULT_MAX_TOKENS;
    }
    return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(numeric));
}
