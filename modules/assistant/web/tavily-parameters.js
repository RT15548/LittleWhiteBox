// https://docs.tavily.com/documentation/api-reference/endpoint/search and /extract
import { choice, either, flag, integer, list, obj, query, str, urls } from './parameters.js';

const metadata = {
    include_published_date: flag('Return the publication date when known.'),
    include_favicon: flag('Return the site icon URL.'),
    include_usage: flag('Return credits used.'),
};
const domains = description => list({ type: 'string' }, description);
export const tavilySearch = obj({
    query, max_results: integer(0, 20, 'Number of sources to return.'),
    search_depth: choice('basic advanced fast ultra-fast', 'Default basic. Basic, fast and ultra-fast cost 1 credit per search; advanced costs 2.'),
    chunks_per_source: integer(1, 3, 'Maximum relevant snippets per source in basic, fast or advanced search. Ultra-fast returns one summary per source.'),
    topic: choice('general news finance', 'Source category.'),
    time_range: choice('day week month year d w m y', 'Publication period relative to today.'),
    start_date: str('Earliest publication date, YYYY-MM-DD.'), end_date: str('Latest publication date, YYYY-MM-DD.'),
    filter_by_published_date: flag('Also exclude undated pages from the specified publication window.'),
    max_age_hours: integer(-1, 720, 'Cache freshness in hours; 0 fetches live, -1 uses cache only.'),
    include_domains: domains('Sites to include.'), exclude_domains: domains('Sites to exclude.'),
    include_domains_mode: choice('restrict prefer', 'Require the listed sites or only prefer them.'),
    country: str('Country name to prioritize in general search.'), language: str('Preferred language code or English name.'),
    filter_by_language: flag('Restrict results to the specified language.'),
    exact_match: flag('Require quoted phrases from the query.'),
    auto_parameters: flag('Let Tavily choose suitable search settings, including depth. Explicit options take precedence.'),
    safe_search: flag('Filter unsafe results in basic or advanced search.'),
    include_images: flag('Return query-related images and images from individual sources.'),
    include_image_descriptions: flag('Add descriptions with include_images.'),
    include_answer: either('Include a synthesized answer.', { type: 'boolean' }, choice('basic advanced', 'Answer depth.')),
    include_raw_content: either('Include the source pages themselves.', { type: 'boolean' }, choice('markdown text', 'Content format.')),
    ...metadata,
}, ['query']);

export const tavilyFetch = obj({
    urls: either('One public URL or an array of up to 20.', { type: 'string', minLength: 1 }, urls(20)),
    query: str('Rank extracted chunks by this question.'),
    chunks_per_source: integer(1, 5, 'Number of relevant chunks per source when query is supplied.'),
    extract_depth: choice('basic advanced', 'Extraction depth.'),
    include_images: flag('Return image URLs from each page.'), ...metadata,
    format: choice('markdown text', 'Page content format.'),
    timeout: { type: 'number', minimum: 1, maximum: 60, description: 'Tavily extraction timeout in seconds.' },
}, ['urls']);
