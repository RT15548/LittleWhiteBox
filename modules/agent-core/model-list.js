import { getDefaultApiPrefix, hasExplicitApiVersion, joinApiUrl, normalizeApiBaseUrl, resolveApiBaseUrl, resolveOpenAIRequestBaseUrl } from '../../shared/common/openai-url-utils.js';
import { extractModelListIds } from '../../shared/common/model-list.js';
import {
 HOST_CHAT_COMPLETIONS_SOURCE_CLAUDE, HOST_CHAT_COMPLETIONS_SOURCE_MAKERSUITE,
 HOST_CHAT_COMPLETIONS_SOURCE_OPENAI, HOST_CHAT_COMPLETIONS_DEFAULT_REVERSE_PROXY,
 fetchHostChatCompletionsModels,
} from '../../shared/host-llm/chat-completions/client.js';
import { isSillyTavernProvider } from './provider-resolution.js';
import { resolveAgentAuth } from './provider-auth.js';
import { normalizeModelListAuth } from './model-list-auth.js';
import { VERTEX_PROVIDER } from './vertex-config.js';

const MODEL_FILTERS = {
    chat: {
        exclude: [
            'embedding', 'embed', 'rerank', 'reranker', 'tts', 'speech', 'audio',
            'whisper', 'transcription', 'stt', 'image', 'sdxl', 'flux', 'moderation',
        ],
    },
};
const SILLYTAVERN_CLAUDE_FALLBACK_MODELS = Object.freeze([
    'claude-opus-4-7',
    'claude-opus-4-6',
    'claude-opus-4-5',
    'claude-opus-4-5-20251101',
    'claude-sonnet-4-6',
    'claude-sonnet-4-5',
    'claude-sonnet-4-5-20250929',
    'claude-opus-4-1',
    'claude-opus-4-1-20250805',
    'claude-opus-4-0',
    'claude-opus-4-20250514',
    'claude-sonnet-4-0',
    'claude-sonnet-4-20250514',
]);


function filterModels(models = [], filter = 'chat') {
    const normalized = [...new Set(models.filter(Boolean).map((model) => String(model).trim()).filter(Boolean))];
    if (filter === 'all') return normalized;
    const rule = MODEL_FILTERS.chat;
    const filtered = normalized.filter((modelId) => {
        const lower = modelId.toLowerCase();
        return !rule.exclude.some((keyword) => lower.includes(keyword));
    });
    return filtered.length ? filtered : normalized;
}
function getSillyTavernChatCompletionSource(provider = '') {
    if (provider === 'sillytavern-claude') return HOST_CHAT_COMPLETIONS_SOURCE_CLAUDE;
    if (provider === 'sillytavern-google') return HOST_CHAT_COMPLETIONS_SOURCE_MAKERSUITE;
    return HOST_CHAT_COMPLETIONS_SOURCE_OPENAI;
}

function uniqueUrls(urls = []) {
    return [...new Set(urls.filter(Boolean).map((url) => String(url).trim()).filter(Boolean))];
}

function buildVersionedCandidateUrls(baseUrl, prefix, exact) {
    const normalized = normalizeApiBaseUrl(baseUrl);
    if (!normalized) return [];
    if (exact || hasExplicitApiVersion(normalized)) return [`${normalized}/models`];
    return uniqueUrls([`${normalized}${prefix}/models`, `${normalized}/models`]);
}

// Discovery defaults are independent of generation. Explicit versions and
// caller-resolved custom prefixes remain authoritative at the URL boundary.
export function getModelListApiPrefix(providerConfig) {
    const nativeGoogle = ['google', 'sillytavern-google'].includes(providerConfig.provider)
        && normalizeModelListAuth(providerConfig.modelListAuth, providerConfig.provider) !== 'bearer';
    return getDefaultApiPrefix(nativeGoogle ? 'google' : 'openai');
}

function extractErrorSnippet(payload, rawText) {
    const candidates = [
        payload?.error?.message,
        payload?.message,
        payload?.detail,
        payload?.details,
        payload?.error,
    ];
    const found = candidates.find((item) => typeof item === 'string' && item.trim());
    if (found) return found.trim();
    return String(rawText || '').trim().slice(0, 160);
}

async function fetchJsonWithDiagnostics(url, options = {}) {
    const response = await fetch(url, options);
    const rawText = await response.text();
    let data = null;
    let parseError = null;

    try {
        data = rawText ? JSON.parse(rawText) : {};
    } catch (error) {
        parseError = error;
    }

    return {
        ok: response.ok,
        status: response.status,
        url,
        data,
        rawText,
        parseError,
        errorSnippet: extractErrorSnippet(data, rawText),
    };
}

function extractDataIds(data) {
    return (data?.data || []).map((item) => item?.id);
}

const ANTHROPIC_MODEL_PAGES = {
    catalog: data => data?.data,
    parameter: 'after_id',
    next: data => data?.has_more === true ? data.last_id || data.data?.at(-1)?.id || '' : null,
};
const GOOGLE_MODEL_PAGES = {
    catalog: data => data?.models ?? data?.data,
    parameter: 'pageToken',
    next: data => data?.nextPageToken === '' ? null : data?.nextPageToken ?? null,
};

class ModelPageError extends Error {}

async function collectModelPages(first, requestOptions, extractModels, pagination, providerLabel) {
    const models = extractModels(first.data);
    const seen = new Set();
    let next = pagination.next(first.data);
    while (next !== null) {
        if (typeof next !== 'string' || !next.trim() || seen.has(next)) {
            throw new ModelPageError(`${providerLabel} 拉取模型失败：分页游标无效或重复。`);
        }
        seen.add(next);
        // Keep the original discovery route, including a relative path or a Gemini key.
        const cursor = new URLSearchParams({ [pagination.parameter]: next });
        const pageUrl = first.url + (first.url.includes('?') ? '&' : '?') + cursor;
        let page;
        try {
            page = await fetchJsonWithDiagnostics(pageUrl, requestOptions);
        } catch (cause) {
            if (cause?.name === 'AbortError') throw cause;
            throw new ModelPageError(`${providerLabel} 拉取后续模型失败：${cause.message}`, { cause });
        }
        if (!page.ok || page.parseError || !Array.isArray(pagination.catalog(page.data))) {
            // Don't fall back to a different endpoint or return a partial list
            // once discovery has accepted the first page.
            throw Object.assign(new ModelPageError(`${providerLabel} 拉取后续模型失败（HTTP ${page.status}）。`), { status: page.status });
        }
        models.push(...extractModels(page.data));
        next = pagination.next(page.data);
    }
    return models;
}

async function tryCandidateFetches({ urls, requestOptionsList, extractModels, pagination, providerLabel, filter }) {
    let lastFailure = null;

    candidates: for (const url of urls) {
        for (const requestOptions of requestOptionsList) {
            const result = await fetchJsonWithDiagnostics(url, requestOptions);
            if (!result.ok) {
                lastFailure = result;
                if (result.status === 401 || result.status === 403) break candidates;
                continue;
            }
            if (result.parseError) {
                lastFailure = {
                    ...result,
                    errorSnippet: '返回的不是 JSON',
                };
                continue;
            }
            const ids = pagination
                ? await collectModelPages(result, requestOptions, extractModels, pagination, providerLabel)
                : extractModels(result.data);
            const models = filterModels(ids, filter);
            if (models.length) {
                return models;
            }
            lastFailure = {
                ...result,
                errorSnippet: '返回成功，但模型列表为空',
            };
        }
    }

    if (lastFailure) {
        if (filter === 'all' && lastFailure.ok && !lastFailure.parseError) {
            const catalog = lastFailure.data?.data ?? lastFailure.data?.models;
            if (Array.isArray(catalog) && catalog.length === 0) return [];
        }
        const safeUrl = lastFailure.url?.replace(/([?&]key=)[^&]*/g, '$1[redacted]');
        const suffix = safeUrl ? ` (${safeUrl})` : '';
        const detail = lastFailure.errorSnippet ? `：${lastFailure.errorSnippet}` : '';
        throw Object.assign(new Error(`${providerLabel} 拉取模型失败：${lastFailure.status || 'unknown'}${detail}${suffix}`), {
            status: lastFailure.status,
        });
    }
    throw new Error(`${providerLabel} 拉取模型失败：未获取到模型列表。`);
}

async function pullAnthropicModels(baseUrl, providerConfig, options = {}) {
    const authProvider = normalizeModelListAuth(providerConfig.modelListAuth) === 'bearer' ? 'openai-compatible' : 'anthropic';
    const direct = providerConfig.provider === 'anthropic';
    const urls = buildVersionedCandidateUrls(baseUrl, '/v1', options.baseUrlResolved).map(value => {
        // Keep existing relays' first request unchanged: some serve OpenAI
        // lists under this address and do not accept Anthropic's limit.
        if (!direct || !value.startsWith('https://api.anthropic.com/')) return value;
        const url = new URL(value);
        url.searchParams.set('limit', '1000');
        return url.href;
    });
    return await tryCandidateFetches({
        urls,
        requestOptionsList: [{
            headers: {
                ...resolveAgentAuth(authProvider, providerConfig.apiKey).headers,
                'anthropic-version': '2023-06-01',
                Accept: 'application/json',
            },
            signal: options.signal,
        }],
        extractModels: extractDataIds,
        filter: options.filter,
        pagination: ANTHROPIC_MODEL_PAGES,
        providerLabel: 'Anthropic',
    });
}

async function pullSillyTavernClaudeModels(providerConfig, options = {}) {
    const auth = resolveAgentAuth('anthropic', providerConfig.apiKey);
    const customBaseUrl = normalizeApiBaseUrl(providerConfig.baseUrl || '');
    const baseUrl = normalizeApiBaseUrl(
        customBaseUrl || HOST_CHAT_COMPLETIONS_DEFAULT_REVERSE_PROXY[HOST_CHAT_COMPLETIONS_SOURCE_CLAUDE],
    );

    if (baseUrl && (auth.apiKey || customBaseUrl)) {
        try {
            return await pullAnthropicModels(baseUrl, providerConfig, options);
        } catch (error) {
            if (error instanceof ModelPageError || options.signal?.aborted || error?.name === 'AbortError') throw error;
            if (customBaseUrl) {
                // Some relays expose model discovery only through their OpenAI
                // endpoint. Keep discovery behind the host proxy; generation
                // continues to use the selected Claude adapter and credentials.
                if (error instanceof TypeError || [404, 405, 501].includes(error?.status)) {
                    return await fetchHostChatCompletionsModels(
                        {
                            ...providerConfig,
                            baseUrl: options.baseUrlResolved ? customBaseUrl : resolveApiBaseUrl(customBaseUrl, '/v1'),
                        },
                        HOST_CHAT_COMPLETIONS_SOURCE_OPENAI,
                        { signal: options.signal },
                    );
                }
                throw error;
            }
            // Only legacy chat suggestions can use built-ins when the browser blocks discovery.
            if (options.filter === 'all' || !(error instanceof TypeError)) throw error;
        }
    }

    if (options.filter === 'all') throw new Error('获取 Claude 官方列表需要填写 API Key，也可以手动添加模型。');
    return [...SILLYTAVERN_CLAUDE_FALLBACK_MODELS];
}

export async function pullModelsForProvider(providerConfig, options = {}) {
    const provider = providerConfig.provider;
    if (provider === VERTEX_PROVIDER) {
        const { pullVertexModels } = await import('./adapters/google-vertex.js');
        return pullVertexModels(providerConfig, options);
    }
    const baseUrl = normalizeApiBaseUrl(providerConfig.baseUrl || '');
    const openAIBaseUrl = options.baseUrlResolved ? baseUrl
        : providerConfig.resolvedBaseUrl ?? resolveOpenAIRequestBaseUrl(baseUrl);
    const auth = resolveAgentAuth(provider, providerConfig.apiKey);

    if (provider === 'sillytavern-claude') {
        return filterModels(await pullSillyTavernClaudeModels(providerConfig, options), options.filter);
    }

    const googleBearer = provider === 'sillytavern-google'
        && normalizeModelListAuth(providerConfig.modelListAuth, provider) === 'bearer';
    if (!baseUrl && (!isSillyTavernProvider(provider) || googleBearer)) {
        throw new Error('请先填写 Base URL。');
    }

    if (isSillyTavernProvider(provider)) {
        return filterModels(await fetchHostChatCompletionsModels(
            googleBearer ? {
                ...providerConfig,
                baseUrl: options.baseUrlResolved ? baseUrl : resolveApiBaseUrl(baseUrl, getModelListApiPrefix(providerConfig)),
            } : provider === 'sillytavern-openai-compatible' ? { ...providerConfig, baseUrl: openAIBaseUrl } : providerConfig,
            googleBearer ? HOST_CHAT_COMPLETIONS_SOURCE_OPENAI : getSillyTavernChatCompletionSource(provider),
            { signal: options.signal },
        ), options.filter);
    }

    if (provider === 'google') {
        const bearer = normalizeModelListAuth(providerConfig.modelListAuth, provider) === 'bearer';
        const listAuth = bearer ? resolveAgentAuth('openai-compatible', providerConfig.apiKey) : auth;
        return await tryCandidateFetches({
            urls: buildVersionedCandidateUrls(baseUrl, getModelListApiPrefix(providerConfig), options.baseUrlResolved)
                .map(url => !bearer && auth.apiKey ? `${url}?key=${encodeURIComponent(auth.apiKey)}` : url),
            requestOptionsList: [
                {
                    headers: {
                        Accept: 'application/json',
                        ...listAuth.headers,
                    },
                    signal: options.signal,
                },
            ],
            extractModels: extractModelListIds,
            pagination: GOOGLE_MODEL_PAGES,
            filter: options.filter,
            providerLabel: 'Google AI',
        });
    }

    if (provider === 'anthropic') {
        return await pullAnthropicModels(baseUrl, providerConfig, options);
    }

    if (provider === 'openai-responses' && options.viaHost) {
        return filterModels(await fetchHostChatCompletionsModels({
            ...providerConfig, baseUrl: openAIBaseUrl,
        }, HOST_CHAT_COMPLETIONS_SOURCE_OPENAI, { signal: options.signal }), options.filter);
    }

    return await tryCandidateFetches({
        urls: [joinApiUrl(openAIBaseUrl, '/models')],
        requestOptionsList: [{
            headers: {
                ...auth.headers,
                Accept: 'application/json',
            },
            signal: options.signal,
        }],
        extractModels: extractDataIds,
        filter: options.filter,
        providerLabel: provider === 'openai-responses' ? 'OpenAI Responses' : 'OpenAI-Compatible',
    });
}

// A shared service catalogue lists the provider's actual IDs, including
// aliases and non-chat models. Text-only discovery retains its own filtering.
export function pullServiceModels(providerConfig, { signal } = {}) {
    return pullModelsForProvider(providerConfig, { signal, filter: 'all' });
}
