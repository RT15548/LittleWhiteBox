import { buildSummaryRequest as buildRequest } from '../../../agent-core/runtime/summary-request.js';
import { SUMMARY_REQUIREMENTS } from '../prompts/summary-prompt.js';

export { SUMMARY_TOOLS, readSubmittedSummary } from '../../../agent-core/runtime/summary-request.js';

export function buildSummaryRequest(source, providerConfig, signal) {
    return buildRequest(source, providerConfig, signal, SUMMARY_REQUIREMENTS);
}
