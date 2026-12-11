import { requestDirectWebJson, WEB_TIMEOUT_MS } from './http.js';
import { createExaBackendFetch } from './browser-backend.js';
import { WEB_PROVIDERS } from './settings.js';

export { WEB_RESPONSE_BYTES, WEB_TIMEOUT_MS, WebRequestError, redactWebDiagnostic, requireWebResults } from './http.js';

export function requestWebJson(provider, path, body, headers, options = {}) {
    // Native Node consumers already run server-side. Explicit custom relays retain their own CORS contract.
    const useBackend = typeof window !== 'undefined' && provider.id === 'exa'
        && provider.baseUrl === WEB_PROVIDERS.find(item => item.id === 'exa').baseUrl;
    if (useBackend) return requestDirectWebJson(provider, path, body, headers,
        { ...options, fetch: createExaBackendFetch(provider, path, options.fetch ?? globalThis.fetch) });

    // Direct connections can honor the provider's crawl budget plus time for the response transfer.
    const crawlMs = provider.id === 'exa' ? (path === '/search' ? body.contents?.livecrawlTimeout : body.livecrawlTimeout)
        : path === '/extract' ? body.timeout * 1000 : 0;
    return requestDirectWebJson(provider, path, body, headers, Number.isFinite(crawlMs) && crawlMs > 0
        ? { ...options, timeoutMs: options.timeoutMs ?? Math.max(WEB_TIMEOUT_MS, crawlMs + 10_000) } : options);
}
