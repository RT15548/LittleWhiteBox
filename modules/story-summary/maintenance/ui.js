import { MEMORY_COPY as copy } from './copy.js';
import { comparisonRows, memoryLabel, maintenanceReason, receiptHeadline } from './presentation.js';
import { element, button, disclosure } from './ui-elements.js';
import { createOperationList } from './operation-list.js';
import { reportMarkdown } from './report-markdown.js';
import { createMemoryChatDialog } from './chat-ui.js';
import { createMaintenanceRangeView } from './range-view.js';
import { rangeSize, subtractRanges } from './ranges.js';

export function createMemoryMaintenancePage(root, send, { openApi } = {}) {
    let chatId = null;
    let next = null;
    let runIds = [];
    let requestSequence = 0;
    let sourceRequest = null;
    const chat = createMemoryChatDialog({ send });
    const authorization = element('section', 'memory-settings');
    const label = element('label', 'memory-authorization');
    const toggle = element('input');
    toggle.type = 'checkbox';
    toggle.id = 'memory-maintenance-enabled';
    toggle.setAttribute('role', 'switch');
    label.append(element('span', 'memory-authorization-title', copy.toggle), element('small', '', copy.scope), toggle);
    const api = button(copy.apiHeading, () => openApi(), 'memory-button memory-api');
    const settingsState = element('p', 'memory-settings-state');
    settingsState.setAttribute('role', 'status');
    authorization.append(label, element('p', 'memory-hint', copy.behavior), api, settingsState);
    const resume = button(copy.resume, () => {
        resume.disabled = true;
        send('MEMORY_MAINTENANCE_RESUME', { chatId });
    });
    resume.dataset.action = 'resume-maintenance';
    const cost = element('small', 'memory-hint', copy.resumeCost);
    cost.id = 'memory-resume-cost';
    resume.setAttribute('aria-describedby', cost.id);
    const recordsHeading = element('div', 'memory-records-heading');
    recordsHeading.append(element('h3', '', copy.current), resume);
    const live = element('div', 'memory-live');
    const totals = element('span');
    const assignment = element('span');
    const queued = element('span');
    const meter = element('progress');
    meter.setAttribute('aria-label', copy.current);
    live.append(assignment, meter, totals, queued);
    const state = element('p', 'memory-state');
    state.setAttribute('role', 'status');
    state.setAttribute('aria-live', 'polite');
    const rangeView = createMaintenanceRangeView();
    const ranges = rangeView.element;
    ranges.hidden = true;
    const index = element('div', 'memory-index-state');
    index.setAttribute('role', 'status');
    index.setAttribute('aria-live', 'polite');
    const indexDetails = element('span');
    const indexMessage = element('span', 'memory-index-message');
    const repairHint = element('small', 'memory-hint', copy.repairHint);
    repairHint.id = 'memory-index-retry-hint';
    indexDetails.append(indexMessage, element('br'), repairHint);
    const repair = button(copy.repair, () => { repair.disabled = true; send('MEMORY_MAINTENANCE_REPAIR'); });
    repair.dataset.action = 'repair-retrieval';
    repair.setAttribute('aria-describedby', repairHint.id);
    index.append(indexDetails, repair);
    const list = element('div', 'memory-results');
    const loaded = new Map();
    const inactive = disclosure('', 'memory-inactive');
    const inactiveList = element('div');
    inactive.append(inactiveList);
    inactive.hidden = true;
    const empty = element('div', 'memory-empty');
    const emptyHint = element('p');
    empty.append(element('p', 'memory-empty-title', copy.empty), emptyHint);
    const more = button(copy.more, () => { more.disabled = true; send('MEMORY_MAINTENANCE_QUERY', { offset: next }); });
    more.classList.add('memory-more');
    root.append(authorization, recordsHeading, state, live, ranges, cost, index, element('h3', 'memory-history-heading', copy.heading), list, inactive, empty, more);
    resume.hidden = cost.hidden = live.hidden = index.hidden = more.hidden = true;
    const updateEmpty = () => { emptyHint.textContent = toggle.checked ? copy.emptyEnabled : copy.emptyDisabled; };
    toggle.onchange = () => { settingsState.textContent = ''; updateEmpty(); };
    updateEmpty();

    const reader = element('dialog', 'memory-reader');
    reader.setAttribute('aria-labelledby', 'memory-source-title');
    const readerHeader = element('header');
    const readerTitle = element('h3', '', copy.source.heading);
    readerTitle.id = 'memory-source-title';
    const close = button(copy.source.close, () => reader.close());
    readerHeader.append(readerTitle, close);
    const readerStatus = element('p', 'memory-hint');
    readerStatus.setAttribute('role', 'status');
    const sourceText = element('div', 'memory-source-text');
    const sourceMore = button(copy.source.more, () => requestSource(sourceRequest.floor, sourceRequest.nextOffset, true));
    const retry = button(copy.source.retry, () => requestSource(sourceRequest.floor, sourceRequest.offset));
    const previous = button(copy.source.previous, () => requestSource(sourceRequest.previousFloor));
    const following = button(copy.source.next, () => requestSource(sourceRequest.nextFloor));
    const readerBody = element('div', 'memory-reader-body');
    readerBody.append(readerStatus, sourceText, sourceMore, retry);
    const readerFooter = element('footer');
    readerFooter.append(previous, following);
    reader.append(readerHeader, element('p', 'memory-source-note', copy.source.note), readerBody, readerFooter);
    root.append(reader);
    reader.addEventListener('close', () => { sourceRequest = null; });

    function setChat(nextChatId) {
        if (nextChatId === chatId) return;
        chatId = nextChatId;
        chat.setChat(nextChatId);
        clearReceipts();
        inactive.hidden = true;
        inactive.open = false;
        next = null;
        runIds = [];
        more.hidden = true;
        resume.hidden = cost.hidden = live.hidden = index.hidden = empty.hidden = true;
        indexMessage.textContent = '';
        state.textContent = copy.loading;
        ranges.hidden = true;
        ranges.open = false;
        if (reader.open) reader.close();
    }

    function requestSource(floor, offset = 0, append = false) {
        const receiptId = sourceRequest.receiptId;
        sourceRequest = { chatId, receiptId, floor, offset, append, requestId: ++requestSequence };
        if (!append) sourceText.replaceChildren();
        readerTitle.textContent = `${copy.source.heading} · ${copy.floor(floor)}`;
        readerStatus.textContent = copy.source.loading;
        previous.disabled = following.disabled = true;
        sourceMore.hidden = retry.hidden = true;
        send('MEMORY_MAINTENANCE_SOURCE', { chatId, receiptId, floor, offset, requestId: sourceRequest.requestId });
    }

    function evidenceLinks(receipt, evidence) {
        const links = element('div', 'memory-evidence');
        links.append(element('span', '', copy.evidence));
        for (const floor of [...new Set(evidence.map(item => item.floor))]) {
            links.append(button(copy.floor(floor), () => {
                sourceRequest = { receiptId: receipt.receiptId };
                reader.showModal();
                requestSource(floor);
            }, 'memory-source-link'));
        }
        return links;
    }

    function compare(changes, eventNames, full = false) {
        const comparison = element('div', 'memory-comparison');
        for (const side of ['before', 'after']) {
            const column = element('section', `memory-version memory-version-${side}`);
            column.append(element('h5', '', copy[side]));
            for (const change of changes) {
                // Merged fragments belong on the before side, not as empty after cards.
                if (full && change[side] == null) continue;
                const record = element('div', 'memory-record');
                if (change[side] == null) record.append(element('p', '', copy.absent));
                else {
                    const rows = comparisonRows(change, eventNames, full);
                    if (change.collection === 'events' && (full || change.before == null || change.after == null)) {
                        const values = Object.fromEntries(rows.map(row => [row.field, row[side]]));
                        record.append(element('h6', 'memory-event-title', values.title), element('p', 'memory-event-story', values.summary),
                            element('p', 'memory-hint', [values.timeLabel, values.participants, values.memoryRole].filter(value => value && value !== copy.notSet).join(' · ')));
                        if (change[side].causedBy?.length) record.append(element('p', 'memory-hint', `${copy.fields.causedBy}：${values.causedBy}`));
                    } else {
                        const fields = element('dl');
                        for (const row of rows) fields.append(element('dt', '', row.label), element('dd', '', row[side]));
                        record.append(fields);
                    }
                }
                column.append(record);
            }
            comparison.append(column);
        }
        return comparison;
    }

    function renderOperation(operation, receipt) {
        const block = element('div', 'memory-operation-body');
        for (const reason of new Set(operation.changes.filter(change => change.retired).map(change => change.retired.reason))) {
            block.append(element('p', 'memory-retired', copy.retired[reason]));
        }
        if (operation.kind === 'merge') {
            const parts = operation.changes.filter(change => change.key === operation.key || change.after == null);
            block.append(compare(parts, receipt.eventNames, true));
            const related = operation.changes.filter(change => !parts.includes(change));
            if (related.length) {
                const details = disclosure(copy.count(copy.related, related.length), 'memory-related');
                for (const change of related) details.append(element('p', 'memory-related-title', memoryLabel(change.collection, change.after)), compare([change], receipt.eventNames));
                block.append(details);
            }
        } else {
            for (const change of operation.changes) block.append(compare([change], receipt.eventNames));
        }
        return block;
    }

    function renderReceipt(receipt) {
        const details = element('details', 'memory-receipt');
        details.dataset.receiptId = receipt.id;
        const summary = element('summary');
        const content = element('div', 'memory-receipt-body');
        const completedView = createMaintenanceRangeView({ showPending: false });
        const completed = completedView.element;
        const report = element('section', 'memory-report');
        const reportViewport = element('div', 'memory-report-viewport');
        const reportContent = element('div', 'memory-outcome');
        reportViewport.append(reportContent);
        let expandedReport = false;
        const expandReport = button(copy.expandReport, () => {
            expandedReport = !expandedReport;
            report.classList.toggle('is-expanded', expandedReport);
            expandReport.textContent = expandedReport ? copy.collapseReport : copy.expandReport;
            expandReport.setAttribute('aria-expanded', String(expandedReport));
        }, 'memory-report-toggle');
        expandReport.hidden = true;
        expandReport.setAttribute('aria-expanded', 'false');
        report.append(element('h4', '', copy.report), reportViewport, expandReport);
        const measureReport = () => {
            if (!details.open || report.hidden || expandedReport) return;
            const clipped = reportContent.getBoundingClientRect().height > reportViewport.clientHeight + 1;
            expandReport.hidden = !clipped;
            report.classList.toggle('is-clipped', clipped);
        };
        const observer = new ResizeObserver(measureReport);
        observer.observe(reportContent);
        details.addEventListener('toggle', measureReport);
        const operations = createOperationList(renderOperation);
        const coverageDetails = disclosure(copy.coverage, 'memory-coverage');
        const failure = element('p', 'memory-maintenance-failure');
        failure.setAttribute('role', 'status');
        content.append(completed, failure, report, operations.element, coverageDetails);
        details.append(summary, content);
        let previousReport;
        let previousCoverage;
        details.update = receipt => {
            summary.replaceChildren();
            const meta = element('span', 'memory-receipt-meta');
            const time = element('time', '', new Date(receipt.createdAt).toLocaleString());
            time.dateTime = new Date(receipt.createdAt).toISOString();
            const headline = receiptHeadline(receipt);
            details.inactive = headline.inactive;
            details.outcome = receipt.outcome;
            meta.append(element('span', 'memory-receipt-range', headline.details), time);
            details.classList.toggle('is-quiet', !receipt.operations.length);
            summary.append(element('strong', 'memory-receipt-title', headline.title), meta);
            if (headline.note) summary.append(element('span', 'memory-hint', headline.note));
            if (receipt.operations.length && receipt.summary && receipt.outcome?.status === 'completed') {
                summary.append(element('span', 'memory-receipt-preview', receipt.summary));
            }
            const coverage = receipt.coverage;
            failure.textContent = headline.reason;
            failure.hidden = !failure.textContent;
            completed.hidden = !receipt.completed?.length;
            completedView.update({ completed: receipt.completed });
            report.hidden = !receipt.summary;
            if (previousReport !== receipt.summary) {
                previousReport = receipt.summary;
                reportContent.replaceChildren(reportMarkdown(receipt.summary));
            }
            operations.update(receipt);
            const coverageSignature = JSON.stringify([receipt.receiptId, coverage]);
            if (previousCoverage === coverageSignature) return;
            previousCoverage = coverageSignature;
            while (coverageDetails.children.length > 1) coverageDetails.lastElementChild.remove();
            if (coverage.supplied.length) coverageDetails.append(evidenceLinks(receipt, coverage.supplied));
            for (const [key, items] of Object.entries({ missingAnchors: coverage.missingAnchors })) {
                if (!items.length) continue;
                const section = element('section');
                section.append(element('h4', '', copy.count(copy[key === 'missingAnchors' ? 'missing' : key], items.length)));
                const entries = element('ul');
                for (const item of items) {
                    const entry = element('li');
                    const floors = item.ranges?.map(range => range.floor);
                    entry.append(element('span', '', floors?.length ? copy.sourceRange(Math.min(...floors), Math.max(...floors)) : copy.floor(item.floor)));
                    if (key === 'missingAnchors' && copy.anchorStates[item.status]) entry.append(element('span', 'memory-hint', ` · ${copy.anchorStates[item.status]}`));
                    entries.append(entry);
                }
                section.append(entries);
                coverageDetails.append(section);
            }
        };
        details.dispose = () => observer.disconnect();
        details.update(receipt);
        return details;
    }

    function updateProgress(current, saved, running) {
        const { progress, status, cutoff, queuedThrough } = current;
        const tracking = running && progress?.assigned?.length && status !== 'indexing';
        live.hidden = !tracking;
        if (tracking) {
            const remaining = subtractRanges(progress.assigned, progress.registered);
            const total = rangeSize(progress.assigned), done = total - rangeSize(remaining);
            assignment.textContent = copy.assigned(copy.ranges(progress.assigned));
            meter.max = total;
            meter.value = done;
            totals.textContent = done ? copy.registered(done, total) : '';
            queued.textContent = queuedThrough > cutoff ? copy.queued(copy.sourceRange(cutoff + 1, queuedThrough)) : '';
        }
        const reason = maintenanceReason(current);
        let message = reason || copy.states[status] || '';
        if (running && progress && status !== 'indexing') message = copy.progress(progress) || message;
        else if (saved?.cutoff > 0 && ['idle', 'completed'].includes(status)) {
            message = saved.pending.length ? '' : copy.upToDate;
        }
        if (current.finishing) message = [message, copy.finishing].filter(Boolean).join('\n');
        if (!running && !['history_invalid', 'unconfirmed'].includes(status) && saved?.pending.length) {
            const latest = status === 'idle' && loaded.get(runIds[0])?.outcome;
            if (latest) message = maintenanceReason(latest) || message;
            const onlyNewAnchors = status === 'completed' && current.deferredAnchors?.length
                && !subtractRanges(saved.pending, current.deferredAnchors).length;
            message = [message, current.saved && copy.saved(current.saved),
                (onlyNewAnchors ? copy.deferredAnchors : copy.remaining)(rangeSize(saved.pending))].filter(Boolean).join(' · ');
        }
        state.textContent = message;
        state.dataset.status = status;
        resume.hidden = cost.hidden = !current.canResume;
        resume.disabled = !current.canResume;
    }

    function clearReceipts(keep = new Set()) {
        for (const [id, node] of loaded) if (!keep.has(id)) {
            node.dispose();
            node.remove();
            loaded.delete(id);
        }
    }

    return {
        setChat,
        setEnabled(enabled) { toggle.checked = enabled === true; updateEmpty(); },
        getEnabled: () => toggle.checked,
        settingsSaved(success) { settingsState.textContent = success ? copy.settingsSaved : copy.settingsFailed; },
        open() { state.textContent = copy.loading; send('MEMORY_MAINTENANCE_QUERY'); },
        openChat() { chat.open(); },
        close() { if (reader.open) reader.close(); chat.close(); },
        renderChat(data) { chat.render(data); },
        dispose() { clearReceipts(); chat.dispose(); reader.remove(); },
        renderSource(data) {
            if (!sourceRequest || data.requestId !== sourceRequest.requestId) return;
            if (data.chatId !== chatId) { reader.close(); return; }
            const append = sourceRequest.append;
            sourceRequest = { ...sourceRequest, ...data };
            if (data.status !== 'ready') {
                readerStatus.textContent = copy.source.unavailable;
                retry.hidden = false;
                return;
            }
            readerStatus.textContent = '';
            readerTitle.textContent = `${copy.floor(data.floor)} · ${data.name || copy.source.roles[data.role]}`;
            if (!append) sourceText.replaceChildren();
            sourceText.append(element('span', '', data.text));
            previous.disabled = data.previousFloor == null;
            following.disabled = data.nextFloor == null;
            sourceMore.hidden = data.nextOffset == null;
        },
        render(data) {
            if (data.chatId != null) setChat(data.chatId);
            if (data.ranges) {
                ranges.hidden = data.ranges.cutoff < 1;
                rangeView.update(data.ranges, !!data.state?.progress?.assigned && ['running', 'saving'].includes(data.state.status));
            } else if (data.ranges === null) ranges.hidden = true;
            const running = ['running', 'queued', 'saving', 'indexing'].includes(data.state?.status);
            const blocked = ['unconfirmed', 'source_invalid', 'history_invalid'].includes(data.state?.status);
            updateEmpty();
            if (running) empty.hidden = true;
            repair.disabled = running || blocked;
            if (data.stateOnly) return updateProgress(data.state, data.ranges, running);
            index.hidden = blocked || data.index?.status !== 'pending';
            indexMessage.textContent = data.index?.status === 'pending' ? copy.indexPending(data.index) : '';
            if (data.total != null) {
                runIds = data.runIds;
                clearReceipts(new Set(runIds));
            }
            for (const receipt of data.items || []) {
                const existing = loaded.get(receipt.id);
                const signature = JSON.stringify(receipt);
                const node = existing || renderReceipt(receipt);
                if (existing && existing._receipt !== signature) existing.update(receipt);
                node._receipt = signature;
                if (!existing) loaded.set(receipt.id, node);
            }
            let shown = 0, folded = 0;
            for (const id of runIds) {
                const node = loaded.get(id);
                if (!node) continue;
                const fold = node.inactive;
                const target = fold ? inactiveList : list, position = fold ? folded++ : shown++;
                if (target.children[position] !== node) target.insertBefore(node, target.children[position] || null);
            }
            inactive.hidden = !folded;
            inactive.firstElementChild.textContent = copy.noProgressHistory(folded);
            updateProgress(data.state || { status: 'idle' }, data.ranges, running);
            empty.hidden = loaded.size > 0 || running || blocked || !!data.state?.code;
            // New runs may arrive while older pages are open. Query the first gap,
            // not the number of mounted cards, so an unseen middle page is not skipped.
            const missing = runIds.findIndex(id => !loaded.has(id));
            next = missing >= 0 ? missing : null;
            more.disabled = false;
            more.hidden = next == null;
        },
    };
}
