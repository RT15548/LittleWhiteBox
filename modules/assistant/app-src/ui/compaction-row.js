import { ACTIVITY_COPY as C } from './activity-copy.js';
import { archivedPlans } from '../state/task-plan.js';
import { historicalPlan } from './task-plan-strip.js';
import { formatTokenCount } from '../../../agent-core/ui/model-usage.js';

export function compactionRow(index, record) {
    return {
        key: 'compaction:' + index,
        signature: record,
        build() {
            const complete = record?.before !== undefined;
            const plans = complete ? archivedPlans(record) : [];
            const expandable = complete && (record.summary || plans.length);
            const row = document.createElement(expandable ? 'details' : 'div');
            row.className = 'xb-assistant-compaction';
            if (complete) {
                const label = C.compacted(formatTokenCount(record.before), formatTokenCount(record.after));
                if (!expandable) row.textContent = label;
                else {
                    const heading = document.createElement('summary');
                    heading.textContent = label;
                    row.append(heading);
                    for (const plan of plans) row.append(historicalPlan(document, plan, C.planUpdated));
                    if (record.summary) {
                        const body = document.createElement('div');
                        body.textContent = record.summary;
                        row.append(body);
                    }
                }
            } else {
                row.setAttribute('role', record?.error ? 'alert' : 'status');
                row.textContent = record?.skipped ? C.compactionSkipped : record?.error || C.compacting;
            }
            return row;
        },
    };
}
