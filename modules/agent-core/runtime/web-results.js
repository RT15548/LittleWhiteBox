import { createToolResultPages } from './tool-result-pages.js';
import { WEB_RESPONSE_BYTES } from '../web/http.js';

/** A run owns its paged results; small failure receipts need no storage. */
export function createWebResults(createRequestId) {
    const pages = createToolResultPages({ budgetChars: WEB_RESPONSE_BYTES });
    const pagedReceipts = new WeakSet();
    const prefix = createRequestId('web-result');
    let sequence = 0;
    return {
        project(result) {
            const status = result.ok ? 'read' : result.results?.length ? 'partial' : 'failed';
            const projected = pages.project(`${prefix}:${++sequence}`, { ...result, status }, { boundedSource: true });
            if (!projected.data) return result;
            const receipt = { ...projected, ...(result.error ? { error: String(result.error).slice(0, 160), message: String(result.message || '').slice(0, 160) } : {}) };
            pagedReceipts.add(receipt);
            return receipt;
        },
        pageLarge(result) {
            return pagedReceipts.has(result) ? result : pages.project(`${prefix}:${++sequence}`, result, { onlyLarge: true });
        },
        read({ reference, offset }) {
            return { ok: true, data: { reference, ...pages.read(reference, offset) } };
        },
        clear() { pages.clear(); },
    };
}
