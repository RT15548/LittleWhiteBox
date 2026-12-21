import { ACTIVITY_COPY as C } from './activity-copy.js';
import { formatTokenCount } from '../../../agent-core/ui/model-usage.js';

export function compactionRow(index, record) {
    return {
        key: 'compaction:' + index,
        signature: record,
        build() {
            const complete = record?.before !== undefined;
            const row = document.createElement(complete && record.summary ? 'details' : 'div');
            row.className = 'xb-assistant-compaction';
            if (complete) {
                const label = C.compacted(formatTokenCount(record.before), formatTokenCount(record.after));
                if (!record.summary) row.textContent = label;
                else {
                    const heading = document.createElement('summary');
                    heading.textContent = label;
                    const body = document.createElement('div');
                    body.textContent = record.summary;
                    row.append(heading, body);
                }
            } else {
                row.setAttribute('role', record?.error ? 'alert' : 'status');
                row.textContent = record?.skipped ? C.compactionSkipped : record?.error || C.compacting;
            }
            return row;
        },
    };
}
