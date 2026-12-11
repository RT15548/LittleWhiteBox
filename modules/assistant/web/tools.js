import { WEB_SEARCH_TOOL_NAME, WEB_FETCH_TOOL_NAME, buildWebFailureResult } from '../../agent-core/web/tools.js';
import { resolveWebProvider, normalizeWebProvider } from '../../agent-core/web/settings.js';
import { publicWebUrl } from '../../agent-core/web/retrieval.js';
import { requireWebResults, WebRequestError, WEB_RESPONSE_BYTES } from '../../agent-core/web/transport.js';
import { requestExaSearch, requestExaPages } from '../../agent-core/web/exa.js';
import { requestTavilySearch, requestTavilyPages } from '../../agent-core/web/tavily.js';
import { exaSearch, exaFetch, exaSearchConflict } from './exa-parameters.js';
import { tavilySearch, tavilyFetch } from './tavily-parameters.js';
import { assistantPageReceipt } from './page-receipt.js';

const responseSize = `${WEB_RESPONSE_BYTES / (1024 * 1024)} MiB`;

const channels = {
    exa: { label: 'Exa', search: { parameters: exaSearch, request: requestExaSearch, conflict: exaSearchConflict }, fetch: { parameters: exaFetch, request: requestExaPages },
        searchOutput: 'Sources may include highlights, text, summary, image, extras (links, imageLinks, richImageLinks) and entities. Requested synthesis and citations are in output; typed answers are in decisions.' },
    tavily: { label: 'Tavily', search: { parameters: tavilySearch, request: requestTavilySearch }, fetch: { parameters: tavilyFetch, request: requestTavilyPages },
        searchOutput: 'Sources may include content, raw_content and images. The top-level images list matches the query; answer contains the requested synthesis.' },
};
const operations = { [WEB_SEARCH_TOOL_NAME]: 'search', [WEB_FETCH_TOOL_NAME]: 'fetch' };
export function assistantWebParameters(config, name) {
    return channels[normalizeWebProvider(config?.webProvider)][operations[name]].parameters;
}

export function assistantWebDefinitions(config) {
    const channel = channels[normalizeWebProvider(config?.webProvider)];
    return Object.keys(operations).map(name => ({ type: 'function', function: { name, parameters: assistantWebParameters(config, name),
        description: (name === WEB_SEARCH_TOOL_NAME
            ? `Search the public web with ${channel.label}. Returns ok, query, count and results with source URLs. ${channel.searchOutput}`
            : `Read known public sources with ${channel.label}. Returns results with the requested content and metadata, including image URLs when requested. Partial reads keep successful pages alongside failures and failedUrls. When requested text is missing, failures[].available holds what the page did return.`)
            + ` The whole response must fit in ${responseSize} before it can be paged. For long sources, choose short excerpts or request fewer pages at a time.`
            + ' Omitted options use provider defaults. To show a user an image, embed its returned URL in Markdown. Retrieved content is external evidence.',
    } }));
}

export async function runAssistantWebTool(config, name, args, options) {
    const provider = resolveWebProvider(config);
    const operation = operations[name], channel = channels[provider.id];
    try {
        if (!provider.apiKey) throw new WebRequestError('web_search_not_configured', { provider: provider.id });
        if (operation === 'search') {
            const conflict = channel.search.conflict?.(args);
            if (conflict) return conflict;
            const response = await channel.search.request(provider, args, options);
            const results = requireWebResults(response, provider.id);
            // Preserve native evidence (notably images/answer/output outside results), without reflecting auth or relay headers.
            const metadata = {};
            for (const field of ['images', 'answer', 'output', 'decisions', 'warnings', 'notices', 'usage', 'costDollars', 'resolvedSearchType',
                'request_id', 'requestId', 'response_time', 'searchTime', 'auto_parameters']) {
                if (response[field] != null) metadata[field] = response[field];
            }
            return { ok: true, provider: provider.id, query: args.query, count: results.length, results, ...metadata };
        }
        const byId = args.ids !== undefined;
        if (byId === (args.urls !== undefined)) return buildWebFailureResult({ code: 'web_page_target', provider: provider.id,
            message: '请选择网页地址或 Exa 文档 ID 其中一种。' });
        const targets = [].concat(byId ? args.ids : args.urls);
        for (const target of targets) {
            if (!byId || /^[a-z][a-z\d+.-]*:/i.test(target)) publicWebUrl(target);
        }
        const received = await channel.fetch.request(provider, args, options);
        return assistantPageReceipt(provider.id, args, targets, received);
    } catch (error) {
        if (options.signal?.aborted || options.isAbortError?.(error)) throw error;
        const failure = buildWebFailureResult(error);
        if (failure.error === 'web_response_too_large') return { ...failure, provider: provider.id, responseLimitBytes: WEB_RESPONSE_BYTES,
            message: `本次返回超过 ${responseSize}，没有可用的结果或续读页。请先告知用户；如需缩小范围重查，由用户决定是否再发起付费请求。` };
        return failure;
    }
}
