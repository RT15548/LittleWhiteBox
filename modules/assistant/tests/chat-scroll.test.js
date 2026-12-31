import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createChatUi } from '../app-src/ui/chat-ui.js';

// Explicit geometry supplies the layout linkedom lacks. Scroll events use the same
// handler as the app; microtasks run normally rather than mocking the scheduler.
async function withChat(run) {
    const { document, window } = parseHTML('<html><body><div id="chat"><div></div></div></body></html>');
    const previousDocument = globalThis.document;
    globalThis.document = document;
    document.getSelection = () => ({ isCollapsed: true });
    try {
        const state = { messages: [{ role: 'user', content: 'New message' }], autoScroll: true, editingMessageIndex: -1 };
        const ui = createChatUi({ state, getToolActivity: () => null,
            normalizeThoughtBlocks: value => value || [], normalizeAttachments: value => value || [],
            renderAttachmentGallery() {} });
        const chat = document.getElementById('chat');
        let top = 0;
        Object.defineProperties(chat, {
            clientHeight: { value: 300, writable: true },
            scrollHeight: { value: 900, writable: true },
            scrollTop: { get: () => top, set: value => { top = Math.max(0, Math.min(value, chat.scrollHeight - chat.clientHeight)); } },
        });
        ui.bindChatScrollInput(chat);
        const wheel = (deltaY, target = chat) => target.dispatchEvent(Object.assign(new window.Event('wheel', { bubbles: true }), { deltaY, deltaX: 0 }));
        const scroll = () => chat.dispatchEvent(new window.Event('scroll'));
        const render = () => { ui.renderMessages(chat); ui.followChatToBottom(chat); };
        await run({ state, ui, chat, wheel, scroll, render });
    } finally {
        globalThis.document = previousDocument;
    }
}

test('cached messages still follow after resuming, using settled layout', () => withChat(async ({ state, ui, chat, wheel, scroll, render }) => {
    chat.scrollTop = 600;
    wheel(-500);
    chat.scrollTop = 100;
    scroll();
    render();
    await Promise.resolve();
    assert.equal(chat.scrollTop, 100);
    const bubble = chat.firstElementChild.firstElementChild;
    ui.resumeChatFollowing();
    render();
    ui.followChatToBottom(chat);
    chat.scrollHeight = 1200;
    await Promise.resolve();
    assert.equal(chat.firstElementChild.firstElementChild, bubble);
    assert.equal(chat.scrollTop, 900);
    scroll();
    assert.equal(state.autoScroll, true);
}));

test('a send still follows when layout shrinks, grows and emits a scroll before settling', () => withChat(async ({ state, chat, scroll, render }) => {
    state.messages = Array.from({ length: 12 }, (_, index) => ({ role: 'user', content: `Turn ${index}` }));
    render();
    await Promise.resolve();
    assert.equal(chat.scrollTop, 600);
    state.messages.push({ role: 'user', content: 'New message' });
    chat.scrollHeight = 300;
    render();
    await Promise.resolve();
    assert.equal(chat.scrollTop, 0);
    // The browser can also shift the position itself as layout settles.
    chat.scrollHeight = 1800;
    chat.scrollTop = 20;
    scroll();
    assert.equal(state.autoScroll, true);
    assert.equal(state.uiMessageWindowLimit, 5);
    render();
    await Promise.resolve();
    scroll();
    assert.equal(state.autoScroll, true);
    assert.equal(chat.scrollTop, 1500);
}));

test('a fitting or barely overflowing conversation does not page history on resize', () => withChat(async ({ state, chat, wheel, scroll, render }) => {
    state.messages = Array.from({ length: 12 }, (_, index) => ({ role: 'user', content: `Turn ${index}` }));
    chat.scrollHeight = 300;
    render();
    await Promise.resolve();
    scroll();
    assert.equal(state.uiMessageWindowLimit, 5);
    assert.equal(state.autoScroll, true);
    chat.scrollHeight = 332;
    render();
    await Promise.resolve();
    scroll();
    assert.equal(chat.scrollTop, 32);
    assert.equal(state.uiMessageWindowLimit, 5);
    assert.equal(state.autoScroll, true);
    // Actual history reading still pages when away from the bottom.
    chat.scrollHeight = 1200;
    wheel(-32);
    chat.scrollTop = 0;
    scroll();
    assert.ok(state.uiMessageWindowLimit > 5);
    assert.equal(state.autoScroll, false);
}));

test('older records remain explicitly accessible when recent turns fit the viewport', () => withChat(async ({ state, chat, scroll, render }) => {
    state.messages = Array.from({ length: 12 }, (_, index) => ({ role: 'user', content: `Turn ${index}` }));
    chat.scrollHeight = 300;
    render();
    await Promise.resolve();
    scroll();
    assert.equal(state.uiMessageWindowLimit, 5);
    chat.querySelector('.xb-assistant-history-gate').click();
    assert.ok(state.uiMessageWindowLimit > 5);
    assert.equal(state.autoScroll, false);
}));

// 验收：压缩只能显示在原对话的位置；否则旧摘要会被误读为当前上下文。
test('compactions follow their retained messages without replaying pruned checkpoints at the top', () => withChat(({ state, chat, ui }) => {
    const user = (content, compactionEpoch) => ({ role: 'user', content, compactionEpoch });
    state.compactions = ['pruned A', 'pruned B', 'after first', 'after second']
        .map(summary => ({ summary, before: 100, after: 20 }));
    const retained = [user('first', 2), user('second', 3)];
    const render = () => ui.renderMessages(chat);
    const timeline = () => [...chat.querySelectorAll('.xb-assistant-bubble .xb-assistant-markdown p, .xb-assistant-compaction > div')]
        .map(node => node.textContent);
    const expected = ['first', 'after first', 'second', 'after second'];
    state.messages = [...retained];
    render();
    assert.deepEqual(timeline(), expected);

    const recent = Array.from({ length: state.uiMessageWindowLimit }, (_, i) => user('later ' + i, 4));
    state.messages.push(...recent);
    render();
    assert.deepEqual(timeline(), recent.map(m => m.content));
    chat.querySelector('.xb-assistant-history-gate').click();
    assert.deepEqual(timeline(), [...expected, ...recent.map(m => m.content)]);

    state.messages = [];
    render();
    assert.equal(chat.querySelector('.xb-assistant-compaction'), null);
}));

// 验收：原始工具回执被压缩后仍能回看两轮目标；只压缩前史时不可把旧计划误作本轮计划。
test('archived plans remain readable across a mixed checkpoint and a prefix-only checkpoint', () => withChat(({ state, chat, ui }) => {
    const steps = [{ content: 'edit', status: 'completed' }];
    const prior = { goal: 'prior', status: 'completed', criteria: [{ title: 'prior check', met: true }], steps };
    const current = { goal: 'current', status: 'waiting', reason: 'Confirm the name',
        criteria: [{ title: 'current check', met: false }], steps };
    state.compactions = [
        { summary: 'older', before: 100, after: 20, plan: prior, turnStart: { plan: prior, prefixOnly: true } },
        { summary: 'recent', before: 100, after: 20, plan: { ...current, throughUser: true }, turnStart: { plan: prior } },
    ];
    const render = () => ui.renderMessages(chat);
    render();
    const [prefix, mixed] = chat.querySelectorAll('.xb-assistant-compaction');
    const entries = '.xb-assistant-plan-history';
    assert.equal(prefix.querySelectorAll(entries).length, 1);
    assert.equal(mixed.querySelectorAll(entries).length, 2);
    const plan = mixed.querySelectorAll(entries)[1];
    assert.ok(plan.textContent.includes(current.reason));
    assert.ok(plan.textContent.includes(current.criteria[0].title));
    plan.setAttribute('open', '');
    state.messages.push({ role: 'assistant', content: 'reply', compactionEpoch: 2 });
    render();
    assert.equal(chat.querySelectorAll('.xb-assistant-compaction')[1].querySelector(entries + '[open]'), plan);
}));

test('scrolling inside a code pane keeps following until the chat itself moves up', () => withChat(async ({ state, chat, wheel, scroll, render }) => {
    render();
    await Promise.resolve();
    const code = chat.ownerDocument.createElement('pre');
    chat.firstElementChild.append(code);
    wheel(-80, code);
    code.dispatchEvent(new chat.ownerDocument.defaultView.Event('scroll'));
    chat.scrollHeight += 100;
    render();
    await Promise.resolve();
    assert.equal(chat.scrollTop, 700);
    // Chrome can move the outer scroller before dispatching its passive wheel handler.
    chat.scrollTop -= 80;
    wheel(-80, code);
    scroll();
    assert.equal(state.autoScroll, false);
}));

test('reading history survives further replies and following resumes on returning to the bottom', () => withChat(async ({ state, ui, chat, wheel, scroll, render }) => {
    render();
    await Promise.resolve();
    ui.followChatToBottom(chat);
    wheel(-500);
    chat.scrollTop = 100;
    scroll();
    await Promise.resolve();
    assert.equal(state.autoScroll, false);
    assert.equal(chat.scrollTop, 100);
    state.messages.push({ role: 'assistant', content: 'More reply text' });
    chat.scrollHeight = 1200;
    render();
    await Promise.resolve();
    assert.equal(chat.scrollTop, 100);
    wheel(900);
    chat.scrollTop = 900;
    scroll();
    assert.equal(state.autoScroll, true);
}));

// 验收：停止时保留操作前的播报，回执晚到也不能伪装成正常交付；否则用户会误判进度。
test('stopping during work keeps the timeline through a late receipt, but not on the next run', () => withChat(({ state, chat, render }) => {
    const progress = { role: 'assistant', content: 'working', toolCalls: [{ id: 'a', name: 'Read', arguments: '{}' }] };
    state.messages.push(progress);
    const controller = new AbortController();
    Object.assign(state, { isBusy: true, currentRound: 1, activeRun: { controller } });
    render();
    const speech = chat.querySelector('.role-assistant');
    assert.ok(speech);
    controller.abort();
    render();
    state.messages.push({ role: 'tool', toolCallId: 'a', toolName: 'Read', content: '{"ok":false,"error":"tool_aborted"}' });
    Object.assign(state, { isBusy: false, currentRound: 0, activeRun: null });
    render();
    assert.equal(chat.querySelector('.role-assistant'), speech);
    state.messages.push({ role: 'user', content: 'next' });
    render();
    assert.equal(chat.contains(speech), false);
    chat.querySelector('.xb-assistant-process-toggle').click();
    assert.equal(chat.querySelector('.xb-assistant-process-text').textContent.trim(), progress.content);
}));

// 验收：等待重连和回看播报时保留正在读的内容；过早收纳会把用户带到错误的上下文。
test('a paused run and a reader above the bottom retain the live timeline until following resumes', () => withChat(async ({ state, chat, wheel, scroll, render }) => {
    const progress = { role: 'assistant', content: 'working', toolCalls: [{ id: 'a', name: 'Read', arguments: '{}' }] };
    const notice = { role: 'notice', content: 'interrupted' };
    state.messages.push(progress, { role: 'tool', toolCallId: 'a', toolName: 'Read', content: '{"ok":true}' });
    state.isBusy = true;
    render();
    await Promise.resolve();
    const speech = chat.querySelector('.role-assistant');
    assert.ok(speech);
    state.isBusy = false;
    state.reconnect = { notice };
    state.messages.push(notice);
    render();
    assert.equal(chat.querySelector('.role-assistant'), speech);
    state.messages.pop();
    state.reconnect = null;
    state.isBusy = true;
    state.messages.push({ role: 'assistant', content: 'answer' });
    render();
    await Promise.resolve();
    wheel(-400);
    chat.scrollTop = 200;
    scroll();
    state.isBusy = false;
    render();
    await Promise.resolve();
    assert.equal(chat.querySelector('.role-assistant'), speech);
    assert.equal(chat.scrollTop, 200);
    wheel(400);
    chat.scrollTop = 600;
    scroll();
    await Promise.resolve();
    assert.equal(chat.contains(speech), false);
    assert.equal(chat.querySelector('.role-assistant .xb-assistant-markdown').textContent.trim(), 'answer');
}));
