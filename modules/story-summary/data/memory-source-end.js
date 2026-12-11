import { getSummaryPanelConfig } from './config.js';
import { normalizeSummaryDelayFloors } from './summary-delay.js';
import { getSummarySourceEnd } from '../generate/source-boundary.js';

// The tail remains available to conversation and recall. This limit is only
// for creating new long-term memory, never for trimming existing records.
export function getMemorySourceEnd(chat) {
    return getSummarySourceEnd(chat, chat.length - 1,
        normalizeSummaryDelayFloors(getSummaryPanelConfig().trigger.delayFloors));
}
