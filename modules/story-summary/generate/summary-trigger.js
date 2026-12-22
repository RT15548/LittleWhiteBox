import { getSummarySourceEnd } from './source-boundary.js';
import { getSummarySourceStart } from '../data/summary-opening.js';

// Automatic scheduling and chronological replay use the same stable suffix.
export function getAutoSummaryPlan(chat, lastSummarized, trigger, reason, chatMetadata) {
    const target = getSummarySourceEnd(chat, chat.length - 1, trigger.delayFloors);
    const pending = Math.max(0, target + 1 - getSummarySourceStart(lastSummarized, chatMetadata));
    const interval = trigger.interval || 1;
    const triggered = !!trigger.enabled
        && trigger.timing === reason
        && pending >= interval;
    return { target, pending, interval, triggered };
}
