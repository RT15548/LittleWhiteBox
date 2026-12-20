import { AGENT_PERMISSION_MODE_OPTIONS, AGENT_PERMISSION_MODE_LABEL, DEFAULT_PERMISSION_MODE } from '../../../agent-core/config.js';
import { COMPOSER_COPY as C } from './composer-copy.js';
import { updateChromeIcon } from './chrome-icons.js';

export function composerActionsMarkup() {
    return `<label class="xb-assistant-compose-permission">
        <span aria-hidden="true"></span>
        <select id="xb-assistant-compose-permission" class="xb-assistant-compose-control" aria-label="${AGENT_PERMISSION_MODE_LABEL}">
            ${AGENT_PERMISSION_MODE_OPTIONS.map(({value,label}) => `<option value="${value}">${label}</option>`).join('')}
        </select>
    </label>`;
}

export function composerBusy(state) {
    return !!(state.isBusy || state.isPreparingRun || state.isClearingConversation || state.isClosingAssistant || state.configSave?.status === 'saving');
}

export function bindComposerActions(root, { state, loadCard, compact, changePermission, confirm, closeMenu }) {
    root.querySelector('#xb-assistant-load-card').addEventListener('click', () => {
        closeMenu();
        if (!composerBusy(state)) void loadCard();
    });
    root.querySelector('#xb-assistant-compact').addEventListener('click', async () => {
        if (composerBusy(state)) return;
        const select = root.querySelector('#xb-assistant-compaction-api');
        const target = select.textContent;
        root.querySelector('#xb-assistant-context').open = false;
        root.querySelector('#xb-assistant-context-meter').focus();
        if (await confirm({ title: C.confirmCompact(target), confirm: C.confirmCompactAction }) && !composerBusy(state)) void compact();
    });
    root.querySelector('#xb-assistant-compose-permission').addEventListener('change', event => { void changePermission(event.target.value); });
}

export function renderComposerActions(root, state) {
    root.querySelector('#xb-assistant-load-card').disabled = composerBusy(state);
    const permission = root.querySelector('#xb-assistant-compose-permission');
    permission.value = state.permissionMode ?? DEFAULT_PERMISSION_MODE;
    const mode = AGENT_PERMISSION_MODE_OPTIONS.find(item => item.value === permission.value);
    permission.title = mode.label;
    updateChromeIcon(permission.parentElement.firstElementChild, permission.value === 'full' ? 'bolt' : 'shield');
}

export function confirmCardReload(confirm, { name, loaded, drafts }, signal) {
    return confirm({
        title: loaded ? C.reloadTitle(name) : C.loadTitle(name),
        listLabel: C.discardedDrafts,
        items: drafts.map(file => file.book ? `${file.book} · ${file.name}` : file.name),
        ...(drafts.length ? { cancel: C.keepDrafts } : {}),
        confirm: drafts.length ? C.confirmDiscard : loaded ? C.confirmReload : C.confirmLoad,
    }, signal);
}
