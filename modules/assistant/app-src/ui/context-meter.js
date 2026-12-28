import { ACTIVITY_COPY as C } from './activity-copy.js';
import { compactionPanelMarkup } from './compaction-panel.js';
import { formatCacheUsage, formatTokenCount } from '../../../agent-core/ui/model-usage.js';

export function contextMeterMarkup() {
    return `<details class="xb-assistant-context" id="xb-assistant-context">
        <summary id="xb-assistant-context-meter" aria-label="${C.context}" title="${C.context}" aria-expanded="false">
            <svg viewBox="0 0 32 32" aria-hidden="true" focusable="false">
                <circle class="xb-assistant-context-track" cx="16" cy="16" r="13"/>
                <circle class="xb-assistant-context-fill" cx="16" cy="16" r="13" pathLength="100"/>
            </svg>
        </summary>
        <section class="xb-assistant-context-popover" aria-labelledby="xb-assistant-context-title">
            <header><strong id="xb-assistant-context-title">${C.context}</strong>
                <span id="xb-assistant-context-total"></span>
            </header>
            <p id="xb-assistant-context-policy"></p>
            <table class="xb-assistant-model-usage" aria-label="${C.cacheStats}" hidden>
                <thead><tr><th scope="col">${C.cacheStats}</th><th scope="col">${C.cacheCounts}</th><th scope="col">${C.cacheRate}</th></tr></thead>
                <tbody><tr><th scope="row">${C.sessionTotal}</th><td></td><td></td></tr></tbody>
            </table>
            ${compactionPanelMarkup()}
        </section>
    </details>`;
}

function setText(node, text) {
    if (node.textContent !== text) node.textContent = text;
}

export function renderContextMeter(root, state, { summaryTriggerTokens }) {
    const meter = root.querySelector('#xb-assistant-context-meter');
    const { budgetTokens, usedTokens, source } = state.contextStats;
    const percent = budgetTokens > 0 ? Math.min(100, Math.max(0, usedTokens / budgetTokens * 100)) : 100;
    if (meter.style.getPropertyValue('--context-fill') !== String(percent)) meter.style.setProperty('--context-fill', String(percent));
    meter.classList.toggle('is-warning', usedTokens >= budgetTokens || (summaryTriggerTokens !== null && usedTokens > summaryTriggerTokens));
    const usage = C.contextUsage(formatTokenCount(usedTokens), formatTokenCount(budgetTokens), source !== 'reported');
    const label = `${C.context}：${usage}`;
    if (meter.getAttribute('aria-label') !== label) meter.setAttribute('aria-label', label);
    setText(root.querySelector('#xb-assistant-context-total'), usage);
    const table = root.querySelector('.xb-assistant-model-usage');
    const cache = formatCacheUsage(state.modelUsage?.total);
    if (table.hidden !== !cache) table.hidden = !cache;
    if (cache) {
        const cells = table.tBodies[0].rows[0].cells;
        setText(cells[1], cache.counts);
        setText(cells[2], cache.rate);
    }
    setText(root.querySelector('#xb-assistant-context-policy'), summaryTriggerTokens === null
        ? C.autoCompactionOff : C.contextPolicy(formatTokenCount(summaryTriggerTokens)));
}

export function bindContextMeter(root) {
    const details = root.querySelector('#xb-assistant-context');
    const meter = root.querySelector('#xb-assistant-context-meter');
    const close = (focus = false) => {
        details.open = false;
        meter.setAttribute('aria-expanded', 'false');
        if (focus) meter.focus();
    };
    details.addEventListener('toggle', () => meter.setAttribute('aria-expanded', String(details.open)));
    root.addEventListener('pointerdown', event => {
        if (details.open && !details.contains(event.target)) close();
    });
    root.addEventListener('keydown', event => {
        if (event.key === 'Escape' && details.open) {
            event.preventDefault();
            event.stopPropagation();
            close(true);
        }
    });
}
