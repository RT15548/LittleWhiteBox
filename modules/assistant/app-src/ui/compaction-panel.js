import { chromeIcon } from './chrome-icons.js';
import { SETTINGS_COPY as S } from './settings-menu.js';
import { AGENT_API_LABELS, AGENT_API_COPY, rolePreset } from '../../../agent-core/api-roles.js';
import { agentApiOptionsMarkup } from '../../../agent-core/ui/settings-markup.js';

const COPY = Object.freeze({
    title: '压缩设置',
    role: '压缩使用的 API',
    setup: AGENT_API_COPY.configure,
    missing: '尚未配置',
});

export function compactionPanelMarkup() {
    return `<div class="xb-assistant-compaction-entry">
        <button id="xb-assistant-compaction-summary" type="button" class="xb-assistant-api-summary" aria-controls="xb-assistant-compaction-settings" aria-expanded="false">
            <span class="xb-assistant-api-summary-icon">${chromeIcon('compress')}</span>
            <span class="xb-assistant-api-summary-text"><strong>${COPY.title}</strong><small data-compaction-status></small></span>
        </button>
        <section id="xb-assistant-compaction-settings" class="xb-assistant-settings-page" aria-label="${COPY.title}" hidden>
            <header class="xb-assistant-api-popover-header"><strong>${COPY.title}</strong><button data-compaction-back type="button" class="xb-assistant-text-button">${S.back}</button></header>
            <div class="xb-assistant-api-popover-body xb-assistant-compaction-options">
                <label class="xb-assistant-compaction-field"><span>${COPY.role}</span><select id="xb-assistant-compaction-api">
                    ${agentApiOptionsMarkup()}
                </select></label>
                <button type="button" data-logistics-settings class="xb-assistant-text-button">${COPY.setup}</button>
            </div>
        </section>
    </div>`;
}

export function bindCompactionPanel(root, { bindPage, getConfig, getChoice, choose, openApi }) {
    const entry = root.querySelector('.xb-assistant-compaction-entry');
    const trigger = entry.querySelector('#xb-assistant-compaction-summary');
    const panel = entry.querySelector('#xb-assistant-compaction-settings');
    const select = panel.querySelector('select');
    const status = trigger.querySelector('[data-compaction-status]');
    function refresh() {
        const config = getConfig();
        const role = getChoice();
        const model = rolePreset(config, role)?.model || COPY.missing;
        select.value = role;
        status.textContent = [AGENT_API_LABELS[role], model].join(' · ');
        trigger.title = status.textContent;
    }
    bindPage({ entry, trigger, panel, closeButton: panel.querySelector('[data-compaction-back]'),
        beforeOpen: refresh, focusOnOpen: () => select });
    select.addEventListener('change', () => {
        const role = select.value;
        choose(role);
        refresh();
        if (!rolePreset(getConfig(), role)?.model) openApi(role);
    });
    panel.querySelector('[data-logistics-settings]').addEventListener('click', () => openApi(select.value));
    return { refresh };
}
