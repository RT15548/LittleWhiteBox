// https://exa.ai/docs/reference/search and /get-contents
import { choice, either, flag, integer, list, obj, query, str, urls } from './parameters.js';
import { WEB_TIMEOUT_MS } from '../../agent-core/web/http.js';

const strings = (description, limits) => list({ type: 'string' }, description, limits);
const sections = list(choice('header navigation banner body sidebar footer metadata', 'Page section.'), 'Page sections.');
const jsonSchema = { type: 'object', description: 'A JSON Schema describing the desired output.' };
const contentOptions = maxText => ({
    text: either('Return page text, optionally controlling its length and layout.', { type: 'boolean' }, obj({
        maxCharacters: integer(1, maxText, 'Maximum text characters per page.'), includeHtmlTags: flag('Keep HTML tags.'),
        linkStyle: choice('full citation', 'Link representation.'), verbosity: choice('compact standard full', 'Amount of page detail.'),
        includeSections: sections, excludeSections: sections,
    })),
    highlights: either('Return relevant passages.', { type: 'boolean' }, obj({
        query: str('What the passages should cover.'), maxCharacters: integer(1, 1000000, 'Maximum highlight characters per page.'),
    })),
    summary: obj({ query: str('Focus of the generated summary.'), schema: jsonSchema }),
    extras: obj({
        links: integer(0, 1000, 'Page links per result.'), imageLinks: integer(0, 1000, 'Image URLs per result.'),
        richImageLinks: integer(0, 1000, 'Image URLs with their alt text per result.'),
    }),
    maxAgeHours: integer(-1, 720, 'Maximum cache age in hours; 0 requests live content, -1 reads only the cache.'),
    livecrawlTimeout: integer(1, 90000, `Per-page crawl timeout in milliseconds. The official Exa connection through SillyTavern allows ${WEB_TIMEOUT_MS / 1000} seconds for the whole request.`),
    snapshotAsOf: str('Read the latest stored page as of this ISO date or time.'),
});
const compliance = choice('hipaa', 'Enterprise HIPAA mode with cache-only retrieval.');
// Exa lite serves indexed content only. Other search modes accept a wider set of content options.
const liteContents = ['text', 'highlights', 'snapshotAsOf'];
export function exaSearchConflict(args) {
    if (args.type !== 'lite') return;
    const fields = ['systemPrompt', 'outputSchema'].filter(key => key in args);
    fields.push(...Object.keys(args.contents ?? {}).filter(key => !liteContents.includes(key)).map(key => `contents.${key}`));
    if (fields.length) return { ok: false, error: 'web_search_mode_conflict', executed: false, provider: 'exa', fields,
        message: `Exa 快速搜索（lite）不支持 ${fields.join('、')}。要使用这些选项，请选择普通搜索（auto）。` };
}
export const exaSearch = obj({
    query, numResults: integer(1, 100, 'Number of results; availability depends on search type.'),
    type: choice('auto lite instant fast', `Default auto balances quality and speed. Choose auto for image links or a synthesized answer. Lite serves indexed pages; its contents options are ${liteContents.join(', ')}.`),
    contents: obj(contentOptions(1000000)),
    includeDomains: strings('Restrict sources to these domains.'), excludeDomains: strings('Exclude these domains.'),
    startPublishedDate: str('Earliest publication date (ISO 8601).'), endPublishedDate: str('Latest publication date (ISO 8601).'),
    category: str('Source category, e.g. news, publication, company, people, personal site or financial report.'),
    userLocation: either('Location relevant to the query.', str('Two-letter country code.'), obj({ country: str('Two-letter country code.'),
        latitude: { type: 'number' }, longitude: { type: 'number' } })),
    moderation: flag('Filter unsafe results.'), compliance,
    objective: str('Broader goal of this search.'), systemPrompt: str('Instructions for the generated output.'),
    outputSchema: { ...jsonSchema, description: 'Shape of a synthesized answer: type text, or type object with properties. Returned with grounding.' },
    decisions: obj({ questions: { type: 'object', description: 'Named questions, each with type (noul, choice, score), instructions, and criteria for choices or scores.' },
        decisionPrompt: str('Shared instructions for these questions.') }, ['questions']),
}, ['query']);

export const exaFetch = obj({
    urls: urls(100), ids: strings('Document IDs from Exa search results. Supply either ids or urls.', { minItems: 1, maxItems: 100 }),
    ...contentOptions(5000000), compliance,
    subpages: integer(0, 100, 'Number of linked subpages to retrieve.'),
    subpageTarget: either('Focus subpage selection on these topics.', { type: 'string' }, strings('Target topics.')),
});
