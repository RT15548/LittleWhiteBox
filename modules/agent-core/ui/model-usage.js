export const formatTokenCount = new Intl.NumberFormat('zh-CN').format;
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 });
const percent = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

export function formatCacheUsage(usage, format = formatTokenCount) {
    if (usage?.cachedInputTokens === undefined) return null;
    const base = usage.reportedInputTokens ?? usage.inputTokens;
    const rate = base > 0 ? percent.format(usage.cachedInputTokens / base) : '—';
    const cached = format(usage.cachedInputTokens);
    return { cached, counts: `${cached} / ${format(base)}`, rate, partial: base !== usage.inputTokens };
}

export function formatTurnUsage(usage) {
    if (!usage) return '';
    const input = `输入 ${formatTokenCount(usage.inputTokens)}`;
    const output = usage.outputTokens === undefined ? '' : `输出 ${formatTokenCount(usage.outputTokens)}`;
    const cache = formatCacheUsage(usage);
    const hit = cache ? `缓存命中 ${cache.partial ? cache.counts : cache.cached}（${cache.rate}）` : '';
    return [input, hit, output].filter(Boolean).join(' · ');
}

export function formatSessionUsage(usage) {
    const row = (request, label) => {
        const cache = formatCacheUsage(request, value => compact.format(value).replace('K', 'k'));
        return cache ? `${label}  ${cache.counts}  ${cache.rate}` : `${label}  —`;
    };
    return [row(usage?.last, '上次命中'), row(usage?.total, '累计命中')].join('\n');
}
