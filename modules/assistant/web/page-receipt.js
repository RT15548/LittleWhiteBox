import { collectWebPages } from '../../agent-core/web/retrieval.js';
import { webPagesReceipt } from '../../agent-core/web/tools.js';

const EMPTY_TEXT_MESSAGE = '网页没有返回所请求的正文。';

export function assistantPageReceipt(provider, args, targets, received) {
    const byId = args.ids !== undefined;
    // Tavily extracts text by default; callers may also ask just for images or metadata.
    // Exa has a separate opt-in for full text alongside metadata, highlights and other outputs.
    const wantsText = provider === 'exa' ? Boolean(args.text)
        : args.format || args.query || !(args.include_images || args.include_favicon || args.include_published_date);
    const empty = wantsText ? received.results.filter(page => typeof page.text !== 'string' || !page.text.trim()) : [];
    const failures = empty.map(page => ({ url: byId ? page.id : page.url, code: 'web_empty_text',
        message: EMPTY_TEXT_MESSAGE, available: page }));
    const pages = collectWebPages(provider, targets, { ...received, failures: [...failures, ...received.failures] }, byId);
    const receipt = webPagesReceipt({ ...pages, ...(received.usage && { usage: received.usage }),
        ...(received.costDollars && { costDollars: received.costDollars }) });
    return pages.failures.length && pages.failures.every(item => item.code === 'web_empty_text')
        ? { ...receipt, message: EMPTY_TEXT_MESSAGE } : receipt;
}
