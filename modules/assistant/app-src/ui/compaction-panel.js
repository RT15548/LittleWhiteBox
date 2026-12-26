import { findModel, selectedModelId, MODEL_COPY } from '../../../agent-core/models.js';
import { choiceLabel, openModelChooser } from '../../../agent-core/ui/model-chooser.js';
import { COMPACTION_PERCENTAGES } from '../../../agent-core/config.js';
import { chromeIcon } from './chrome-icons.js';
import { COMPOSER_COPY as C } from './composer-copy.js';

const COPY = Object.freeze({
    warning: '压缩模型的上下文小于主模型，超出时将自动分块压缩，可能增加耗时并影响总结质量，建议更换压缩模型。',
    auto: '自动压缩',
    recommended: '推荐',
    off: '关闭',
    cancel: '取消',
});

export function compactionPanelMarkup() {
    return `<div class="xb-assistant-compaction-options">
        <div class="xb-assistant-compaction-field">${MODEL_COPY.compaction}
            <button id="xb-assistant-compaction-api" type="button"></button>
        </div>
        <small data-model-warning role="status" hidden></small>
        <label class="xb-assistant-compaction-field">${COPY.auto}
            <select id="xb-assistant-compaction-percent">
                <option value="">${COPY.recommended}</option>
                ${COMPACTION_PERCENTAGES.map(n => `<option value="${n}">${n ? n + '%' : COPY.off}</option>`).join('')}
            </select>
        </label>
        <button type="button" id="xb-assistant-compact">${chromeIcon('compress')}${C.compact}</button>
    </div>
    <div class="xb-assistant-compaction-confirm" hidden>
        <p id="xb-assistant-compact-question" role="status"></p>
        <div>
            <button type="button" data-compact-accept aria-describedby="xb-assistant-compact-question">${C.confirmCompactAction}</button>
            <button type="button" data-compact-cancel class="secondary">${COPY.cancel}</button>
        </div>
    </div>`;
}

export function bindCompactionPanel(root, { getConfig, choose, openApi, disabled, compact: run }) {
    const context = root.querySelector('#xb-assistant-context');
    const options = root.querySelector('.xb-assistant-compaction-options');
    const confirmation = root.querySelector('.xb-assistant-compaction-confirm');
    const cancel = confirmation.querySelector('[data-compact-cancel]');
    const select = root.querySelector('#xb-assistant-compaction-api');
    const percent = root.querySelector('#xb-assistant-compaction-percent');
    const compact = root.querySelector('#xb-assistant-compact');
    const warning = root.querySelector('[data-model-warning]');
    let pending;
    function reset() {
        pending = undefined;
        options.hidden = false;
        confirmation.hidden = true;
    }
    // Keep the disclosure open through confirmation. Never stack a modal over
    // a collapsing details element or hand focus to its summary in between.
    compact.addEventListener('click', event => {
        if (!context.open || compact.disabled || disabled() || pending) return;
        pending = getConfig();
        confirmation.querySelector('p').textContent = C.confirmCompact(choiceLabel(pending, 'compaction'));
        options.hidden = true;
        confirmation.hidden = false;
        if (event.detail === 0) cancel.focus();
    });
    cancel.addEventListener('click', event => {
        reset();
        if (event.detail === 0) compact.focus();
    });
    // Fast close/reopen can coalesce two native toggle events into one.
    context.querySelector('summary').addEventListener('click', reset);
    context.addEventListener('toggle', () => { if (!context.open) reset(); });
    confirmation.querySelector('[data-compact-accept]').addEventListener('click', () => {
        const accepted = pending && context.open && pending === getConfig() && !disabled();
        reset();
        if (!accepted) return;
        context.open = false;
        void run();
    });
    function refresh() {
        const config = getConfig();
        const main = findModel(config, config?.mainModelId);
        const target = findModel(config, selectedModelId(config, 'compaction'));
        select.textContent = choiceLabel(config, 'compaction');
        warning.hidden = !(target && main && target.model.contextWindow < main.model.contextWindow);
        warning.textContent = warning.hidden ? '' : COPY.warning;
        percent.value = String(config?.compactionPercent ?? '');
        select.disabled = percent.disabled = disabled();
        compact.disabled = select.disabled || !target || !main;
        if (pending && (compact.disabled || pending !== config)) reset();
    }
    function manage() {
        context.open = false;
        openApi();
    }
    select.addEventListener('click', () => openModelChooser(select, getConfig(), 'compaction', { choose, manage }));
    percent.addEventListener('change', () => choose({ compactionPercent: percent.value === '' ? null : Number(percent.value) }));
    return { refresh };
}
