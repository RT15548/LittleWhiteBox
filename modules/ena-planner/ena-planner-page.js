import { mountTextApiSettings } from '../text-api/settings-ui.js';
import { createIdentifier } from '../../shared/common/identifier.js';
import { mountPromptEditor } from './ena-planner-editor.js';

const origin = new URL(document.referrer || location.href).origin;
const post = (type, payload) => parent.postMessage({ type, payload }, origin);
const byId = id => document.getElementById(id);
const copy = {
    saving: '保存中…', saved: '已保存', draft: '草稿已保存', failed: '保存失败', timeout: '保存超时',
    testing: '测试中…', passed: '连接成功', testFailed: '测试失败', reading: '读取中…',
    clear: '清空所有日志？', noLogs: '暂无日志', ok: '成功', error: '失败',
    discard: '保存失败。放弃未保存的修改并关闭？',
    request: '请求消息', original: '原始回复', filtered: '过滤后回复',
};
const apiRoot = byId('planner-text-api');
const editor = mountTextApiSettings(apiRoot, { feature: 'planner', namespace: 'LittleWhiteBox-EnaFrame' });
const manage = byId('ep_manage');
manage.onclick = () => manage.setAttribute('aria-expanded', String(!apiRoot.classList.toggle('compact')));
let config;
let prompts;
let logs = [];

function ask(title, accept, { naming = false } = {}) {
    const dialog = byId('ep_confirm');
    const input = dialog.querySelector('input');
    dialog.querySelector('h2').textContent = title;
    input.hidden = input.disabled = !naming;
    input.value = '';
    dialog.returnValue = '';
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclose = () => {
        if (dialog.returnValue === 'ok' && (!naming || input.value.trim())) accept(input.value.trim());
    };
    dialog.showModal();
    if (naming) input.focus();
}

function readTags() {
    return [...new Set(byId('ep_keep_tags').value.split(/[,，]/)
        .map(value => value.trim().replace(/^<+|>+$/g, '').toLowerCase())
        .filter(tag => /^[a-z][a-z0-9_-]*$/.test(tag)))];
}

function collectPatch() {
    return {
        enabled: byId('ep_enabled').checked,
        mergeConsecutiveSystemMessages: byId('ep_merge_system_msgs').checked,
        responseKeepTags: readTags(),
        logsPersist: byId('ep_logs_persist').checked,
        logsMax: Math.max(1, Math.min(200, Math.floor(Number(byId('ep_logs_max').value)))),
        promptBlocks: config.promptBlocks,
        promptTemplates: config.promptTemplates,
        activePromptTemplate: config.activePromptTemplate,
    };
}

// Only one snapshot is in flight. Acknowledgements never replace live editor input.
let dirty = false, closing = false, pending, timer, clearStatus;
const status = byId('ep_save_status');
const retry = byId('ep_retry');
function showStatus(text, failed = false) {
    clearTimeout(clearStatus);
    status.textContent = text;
    status.classList.toggle('danger', failed);
    retry.hidden = !failed;
}
function scheduleSave() {
    dirty = true;
    clearTimeout(timer);
    showStatus(copy.saving);
    timer = setTimeout(flush, 500);
}
function flush() {
    clearTimeout(timer);
    if (pending) return;
    if (!dirty) {
        if (closing) post('xb-ena:close');
        return;
    }
    dirty = false;
    const requestId = createIdentifier();
    pending = { requestId, timeout: setTimeout(() => finishSave(requestId, copy.timeout), 8000) };
    showStatus(copy.saving);
    post('xb-ena:save-config', { requestId, patch: collectPatch() });
}
function finishSave(requestId, error) {
    if (!pending || requestId !== pending.requestId) return;
    clearTimeout(pending.timeout);
    pending = null;
    if (error) {
        closing = false;
        dirty = true;
        showStatus(error, true);
        return;
    }
    if (dirty || closing) return flush();
    showStatus(prompts.hasDraft() ? copy.draft : copy.saved);
    clearStatus = setTimeout(() => showStatus(''), 1800);
}
retry.onclick = flush;
byId('ep_close').onclick = () => {
    if (!retry.hidden) {
        ask(copy.discard, () => post('xb-ena:close'));
        return;
    }
    closing = true;
    flush();
};

function node(tag, text) {
    const el = document.createElement(tag);
    el.textContent = text;
    return el;
}
function details(title, value) {
    const section = node('details', '');
    section.append(node('summary', title));
    if (value) section.append(node('pre', value));
    return section;
}
function renderLogs(items) {
    logs = items;
    const body = byId('ep_log_body');
    body.replaceChildren();
    if (!logs.length) body.append(node('p', copy.noLogs));
    for (const item of logs) {
        const time = item.time ? new Date(item.time).toLocaleString() : '';
        const entry = details([time, item.model].filter(Boolean).join(' · '));
        const result = node('span', item.ok ? copy.ok : copy.error);
        result.className = item.ok ? 'muted' : 'danger';
        entry.firstChild.append(result);
        if (item.error) entry.append(node('pre', item.error));
        const request = details(copy.request);
        for (const message of item.requestMessages || []) {
            request.append(node('strong', message.role), node('pre', message.content));
        }
        entry.append(request, details(copy.original, item.rawReply), details(copy.filtered, item.filteredReply));
        body.append(entry);
    }
}

function requestContext() {
    byId('ep_context_output').textContent = copy.reading;
    post('xb-ena:debug-worldbook');
}
for (const button of document.querySelectorAll('nav button')) {
    button.onclick = () => {
        document.querySelector('nav [aria-current]').removeAttribute('aria-current');
        button.setAttribute('aria-current', 'page');
        const view = button.dataset.view;
        for (const panel of document.querySelectorAll('.view')) panel.hidden = panel.id !== view;
        if (view === 'context') requestContext();
        if (view === 'debug') post('xb-ena:logs-request');
    };
}

function applyConfig(payload) {
    config = payload;
    document.documentElement.style.colorScheme = getComputedStyle(window.frameElement).colorScheme;
    byId('ep_enabled').checked = config.enabled;
    byId('ep_merge_system_msgs').checked = config.mergeConsecutiveSystemMessages;
    byId('ep_keep_tags').value = config.responseKeepTags.join(', ');
    byId('ep_logs_persist').checked = config.logsPersist;
    byId('ep_logs_max').value = config.logsMax;
    prompts = mountPromptEditor(config, scheduleSave, ask);
    document.querySelector('main').inert = false;
    editor.refresh();
}

for (const input of document.querySelectorAll('.settings input, #ep_keep_tags')) {
    input.onchange = () => {
        if (input.id === 'ep_keep_tags') input.value = readTags().join(', ');
        if (input.id === 'ep_logs_max') input.value = collectPatch().logsMax;
        scheduleSave();
    };
}
const test = byId('ep_run_test');
const feedback = byId('ep_test_status');
let testId;
function invalidateTest() {
    testId = undefined;
    test.disabled = false;
    feedback.textContent = '';
}
apiRoot.addEventListener('input', invalidateTest, true);
apiRoot.addEventListener('change', invalidateTest, true);
apiRoot.addEventListener('click', event => {
    if (event.target.closest('.text-api-tools button')) invalidateTest();
});
test.onclick = () => {
    testId = createIdentifier();
    test.disabled = true;
    feedback.className = '';
    feedback.textContent = copy.testing;
    post('xb-ena:run-test', { requestId: testId });
};
byId('ep_debug_worldbook').onclick = requestContext;
byId('ep_debug_char').onclick = () => {
    byId('ep_debug_output').textContent = copy.reading;
    post('xb-ena:debug-char');
};
byId('ep_open_logs').onclick = () => post('xb-ena:logs-request');
byId('ep_log_clear').onclick = () => ask(copy.clear, () => post('xb-ena:logs-clear'));
byId('ep_log_export').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(logs, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'ena-planner-logs-' + Date.now() + '.json';
    link.click();
    URL.revokeObjectURL(url);
};

// eslint-disable-next-line no-restricted-syntax -- Check both the host window and its exact origin.
window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== parent) return;
    const { type, payload } = event.data || {};
    switch (type) {
        case 'xb-ena:config':
            applyConfig(payload);
            break;
        case 'xb-ena:config-saved':
            finishSave(payload.requestId);
            break;
        case 'xb-ena:config-save-error':
            finishSave(payload.requestId, payload.message || copy.failed);
            break;
        case 'xb-ena:test-done':
        case 'xb-ena:test-error': {
            if (!testId || payload.requestId !== testId) break;
            testId = undefined;
            const failed = type === 'xb-ena:test-error';
            test.disabled = false;
            feedback.classList.toggle('danger', failed);
            feedback.textContent = failed ? payload.message || copy.testFailed : copy.passed;
            break;
        }
        case 'xb-ena:logs':
        case 'xb-ena:logs-clear-error':
            renderLogs(payload.logs);
            byId('ep_log_error').textContent = payload.message || '';
            break;
        case 'xb-ena:debug-output':
            byId(payload.kind === 'context' ? 'ep_context_output' : 'ep_debug_output').textContent = payload.output;
            break;
    }
});
post('xb-ena:ready');
