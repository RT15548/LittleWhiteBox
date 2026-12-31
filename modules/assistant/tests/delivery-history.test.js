import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createSessionStore } from '../app-src/state/session-store.js';
import { createChatUi } from '../app-src/ui/chat-ui.js';
import { deliveredText } from '../plugins/delivery/history.js';
import { createResponseDelivery, DEFAULT_REQUIREMENTS, TOOL_DELIVER } from '../plugins/delivery/protocol.js';
import { loadDeliverySettings, saveDeliverySettings } from '../plugins/delivery/settings.js';

function session(getToolActivity = () => null) {
    const state = { messages: [], compactions: [], editingMessageIndex: -1 };
    const deps = { state, normalizeAttachments: items => items || [], normalizeThoughtBlocks: items => items || [],
        createRequestId: () => 'restored', getActiveContextMessages: () => state.messages };
    return { state, store: createSessionStore(deps), ui: createChatUi({ ...deps, getToolActivity }) };
}

function localPrelude() {
    const delivery = createResponseDelivery({ enabled: true }, { provider: 'google' });
    return delivery.createPrelude().flatMap(({ name, content }, i) => {
        const id = `delivery-1730000000000-${i}`;
        return [
            { role: 'assistant', content, toolCalls: [{ name, id, arguments: '{}' }] },
            { role: 'tool', toolCallId: id, toolName: name, content: JSON.stringify(delivery.execute(name)) },
        ];
    });
}

// Reading contract: local preparation stays out of the steps after reload, while incomplete
// submissions stay visible as activity and never become replies (misleading or lost reply).
test('a successful delivery is one Markdown reply after disabling and reopening; failed receipts never become replies', async () => {
    const { document } = parseHTML('<html><body><div id="chat"><div></div></div></body></html>');
    const previous = globalThis.document;
    globalThis.document = document;
    try {
        const map = new Map();
        const storage = { getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
        const preferences = loadDeliverySettings(storage);
        assert.deepEqual(preferences, { enabled: false, requirements: DEFAULT_REQUIREMENTS });
        saveDeliverySettings({ enabled: true, requirements: 'concise' }, storage);
        assert.equal(loadDeliverySettings(storage).enabled, true);
        const original = session();
        await original.store.restoreSession();
        const body = '**published**';
        const call = (id, text) => ({ role: 'assistant', content: '', toolCalls: [{ id, name: TOOL_DELIVER, arguments: JSON.stringify({ body: text }) }] });
        const receipt = (id, value) => ({ role: 'tool', toolName: TOOL_DELIVER, toolCallId: id, content: JSON.stringify(value) });
        original.state.messages.push({ role: 'user', content: 'reply' }, ...localPrelude(),
            call('a', 'draft only'), receipt('a', { ok: false, error: 'reply_body_required' }),
            call('a', body), receipt('a', { ok: true }));
        assert.equal((await original.store.persistSession()).ok, true);
        saveDeliverySettings({ enabled: false, requirements: 'concise' }, storage);
        assert.deepEqual(loadDeliverySettings(storage), { enabled: false, requirements: 'concise' });
        const reopened = session();
        await reopened.store.restoreSession();
        assert.equal(reopened.state.messages.length, original.state.messages.length);
        assert.equal(deliveredText(reopened.state.messages, reopened.state.messages.length - 1), body);
        const chat = document.getElementById('chat');
        reopened.ui.renderMessages(chat);
        reopened.ui.renderMessages(chat);
        const replies = chat.querySelectorAll('.xb-assistant-bubble.role-assistant');
        assert.equal(replies.length, 1);
        assert.equal(replies[0].querySelector('.xb-assistant-markdown strong').textContent, 'published');
        assert.ok(replies[0].querySelector('[data-message-action="copy"]'));
        assert.equal(chat.querySelectorAll('.xb-assistant-delivery-prelude').length, 1);
        chat.querySelector('.xb-assistant-process-toggle').click();
        assert.equal(chat.querySelectorAll('.xb-assistant-process [data-status="failed"]').length, 1);
        assert.equal(chat.querySelectorAll('.xb-assistant-process .xb-assistant-operation').length, 1);
        assert.ok(!chat.textContent.includes('reply_body_required'));
        saveDeliverySettings(preferences, storage);
        assert.equal(map.size, 0);
    } finally {
        globalThis.document = previous;
    }
});

// 验收：只有成功交付时，先前的播报必须能回看；丢掉入口会让已记录的发言消失。
test('delivery without counted calls keeps spoken progress accessible without an empty or duplicate process', t => {
    const { document } = parseHTML('<html><body><main><div></div></main></body></html>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const chat = document.querySelector('main');
    const { state, ui } = session();
    const submit = { id: 'only', name: TOOL_DELIVER, arguments: JSON.stringify({ body: '**result**' }) };
    const progress = { role: 'assistant', content: 'checking', toolCalls: [submit] };
    state.messages = [{ role: 'user', content: 'test' }, ...localPrelude(), progress,
        { role: 'tool', toolName: submit.name, toolCallId: submit.id, content: '{"ok":true}' }];
    const visibleProcess = () => chat.querySelector('.xb-assistant-process:not([hidden])');
    state.isBusy = true;
    ui.renderMessages(chat);
    assert.equal(visibleProcess(), null);
    assert.equal(chat.querySelector('.role-assistant .xb-assistant-markdown').textContent.trim(), progress.content);
    state.isBusy = false;
    ui.renderMessages(chat);
    visibleProcess().querySelector('.xb-assistant-process-toggle').click();
    assert.equal(visibleProcess().querySelector('.xb-assistant-process-text').textContent.trim(), progress.content);
    assert.equal(chat.querySelectorAll('.role-assistant').length, 1);
    assert.equal(chat.querySelector('.role-assistant strong').textContent, 'result');
    progress.content = '';
    ui.renderMessages(chat);
    assert.equal(visibleProcess(), null);
    progress.thoughts = [{ label: 'note', text: 'review' }];
    ui.renderMessages(chat);
    visibleProcess().querySelector('.xb-assistant-process-toggle').click();
    assert.equal(visibleProcess().querySelector('.xb-assistant-thought-content').textContent, 'review');
});

test('live delivery keeps real work visible and promotes only a successful submission to the timeline', () => {
    const { document } = parseHTML('<html><body><div id="chat"><div></div></div></body></html>');
    const previous = globalThis.document;
    globalThis.document = document;
    try {
        const { state, ui } = session(() => 'preparing');
        const chat = document.getElementById('chat');
        const modelSteps = localPrelude();
        for (let i = 0; i < modelSteps.length; i += 2) {
            modelSteps[i].toolCalls[0].id = modelSteps[i + 1].toolCallId = `model-${i}`;
        }
        const submit = { id: 'submit', name: TOOL_DELIVER, arguments: JSON.stringify({ body: '**完整答复**' }) };
        state.messages.push({ role: 'user', content: 'reply' }, ...localPrelude(), ...modelSteps,
            { role: 'assistant', toolCalls: [submit] });
        state.isBusy = true;
        ui.renderMessages(chat);
        for (const toggle of chat.querySelectorAll('.xb-assistant-process-toggle')) toggle.click();
        assert.equal(chat.querySelectorAll('.xb-assistant-delivery-prelude').length, 1);
        assert.equal(chat.querySelectorAll('.xb-assistant-process .xb-assistant-operation').length, 3);
        assert.ok(chat.querySelector('.xb-assistant-process [data-status="running"]'));
        const speech = () => [...chat.querySelectorAll('.role-assistant .xb-assistant-markdown')].map(node => node.textContent.trim());
        const spoken = modelSteps.filter(message => message.role === 'assistant').map(message => message.content);
        assert.deepEqual(speech(), spoken);
        state.messages.push({ role: 'tool', toolCallId: submit.id, toolName: submit.name, content: '{"ok":true}' });
        ui.renderMessages(chat);
        assert.equal(chat.querySelectorAll('.xb-assistant-process .xb-assistant-operation').length, 2);
        assert.deepEqual(speech(), [...spoken, '完整答复']);
        assert.equal(chat.querySelector('.xb-assistant-bubble.role-assistant strong').textContent, '完整答复');
    } finally {
        globalThis.document = previous;
    }
});
