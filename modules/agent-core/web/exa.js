import { requestWebJson, requireWebResults, WebRequestError, redactWebDiagnostic } from './transport.js';

export function requestExaSearch(provider, body, options) {
    return requestWebJson(provider, '/search', body, { 'x-api-key': provider.apiKey }, options);
}

export async function searchExa(provider, query, maxResults, options) {
    const payload = await requestExaSearch(provider, { query, numResults: maxResults, contents: { highlights: true } }, options);
    return requireWebResults(payload, provider.id).map(item => ({
        title: String(item.title || '').trim(), url: String(item.url || '').trim(),
        content: Array.isArray(item.highlights) ? item.highlights.join('\n\n') : '', score: Number(item.score || 0),
    }));
}

export async function requestExaPages(provider, body, options) {
    const payload = await requestWebJson(provider, '/contents', body,
        { 'x-api-key': provider.apiKey }, options);
    const results = requireWebResults(payload, provider.id);
    if (!Array.isArray(payload.statuses)) { throw new WebRequestError('web_invalid_response', { provider: provider.id }); }
    const canonicalUrl = value => {
        if (body.ids) return value;
        try { return new URL(value).href; }
        catch { throw new WebRequestError('web_invalid_response', { provider: provider.id }); }
    };
    // A status identifies the requested target: match it against the same kind of result identifier.
    const succeeded = new Set(payload.statuses.filter(item => item.status === 'success').map(item => canonicalUrl(item.id)));
    return {
        results: results.filter(item => succeeded.has(canonicalUrl(body.ids ? item.id : item.url))),
        failures: payload.statuses.filter(item => item.status === 'error').map(item => ({
            url: String(item.id), code: redactWebDiagnostic(item.error?.tag || 'web_source_unavailable', provider.apiKey),
            ...(item.error?.httpStatusCode != null ? { httpStatus: item.error.httpStatusCode } : {}),
        })),
        requestId: redactWebDiagnostic(payload.requestId, provider.apiKey),
        ...(payload.costDollars && { costDollars: payload.costDollars }),
    };
}

export async function contentsExa(provider, urls, options) {
    const response = await requestExaPages(provider, { urls, text: true }, options);
    return { ...response, results: response.results.map(item => ({
        url: String(item.url), title: String(item.title || ''), text: String(item.text || ''),
    })) };
}
