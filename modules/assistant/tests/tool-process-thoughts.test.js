import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createChatUi } from '../app-src/ui/chat-ui.js';
import { describeToolCall } from '../app-src/tooling.js';
import { createTaskPlanStrip } from '../app-src/ui/task-plan-strip.js';
import { createToolActivityProjection } from '../app-src/ui/tool-activity.js';
import { PLAN_WRITE } from '../shared/plan-contract.js';
import { recordedPlan } from '../app-src/state/task-plan.js';

// 验收：跨批次可复用调用编号；混淆回执或丢掉正在阅读的记录会误判执行状态。
test('uninterrupted batches share one reading anchor across thoughts and repeated IDs', t => {
    const { document } = parseHTML('<div id="chat"><div></div></div>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const chat = document.getElementById('chat');
    const messages = [{ role: 'user', content: 'test' }];
    const state = { isBusy: true, messages, editingMessageIndex: -1 };
    const ui = createChatUi({ state, getToolActivity: () => 'running', normalizeAttachments: () => [] });
    const render = () => ui.renderMessages(chat);
    const project = createToolActivityProjection();
    // Re-reading a large receipt on every chunk stalls long conversations.
    const sample = JSON.stringify({ ok: false, error: 'first_batch' });
    const parse = JSON.parse;
    let reads = 0;
    t.mock.method(JSON, 'parse', (input, ...args) => {
        if (input === sample) reads++;
        return parse(input, ...args);
    });
    let header, first, firstRow;
    for (let round = 1; round <= 30; round++) {
        const message = { role: 'assistant', streaming: true, content: '' };
        messages.push(message);
        render();
        if (header) {
            message.thoughts = [{ label: 'think', text: String(round) }];
            render();
            assert.equal(chat.firstElementChild.lastElementChild, header.parentNode);
            assert.equal(chat.querySelector('.role-assistant'), null);
            assert.equal(project(messages, false).counts.rounds, round - 1);
        }
        message.streaming = false;
        message.toolCalls = ['a', 'b'].map(id => ({ id, name: 'Grep', arguments: '{}' }));
        render();
        header ??= chat.querySelector('.xb-assistant-process-toggle');
        assert.equal(chat.querySelector('.xb-assistant-process-toggle'), header);
        assert.equal(project(messages, false).counts.rounds, round);
        if (round <= 15) {
            assert.equal(chat.querySelector('.xb-assistant-operation'), null);
            assert.equal(chat.querySelector('.xb-assistant-thought-details'), null);
        }
        if (round === 15) {
            header.click();
            first = chat.querySelector('.xb-assistant-thought-details');
            first.setAttribute('open', '');
            firstRow = chat.querySelector('.xb-assistant-operation');
        }
        for (const id of ['b', 'a']) {
            const content = round === 1 && id === 'a' ? sample : JSON.stringify({ ok: round > 1 });
            messages.push({ role: 'tool', toolName: 'Grep', toolCallId: id, content });
            render();
        }
    }
    const reply = { role: 'assistant', content: '**answer**', streaming: true };
    messages.push(reply);
    render();
    assert.equal(chat.querySelector('.role-assistant strong').textContent, 'answer');
    reply.streaming = false;
    render();
    assert.equal(chat.querySelectorAll('.role-assistant').length, 1);
    state.isBusy = false;
    render();
    assert.equal(header.getAttribute('aria-expanded'), 'true');
    assert.equal(chat.querySelector('.xb-assistant-thought-details[open]'), first);
    assert.equal(chat.querySelector('.xb-assistant-operation'), firstRow);
    assert.equal(firstRow.dataset.status, 'failed');
    assert.equal(chat.querySelectorAll('.xb-assistant-operation[data-status="succeeded"]').length, 58);
    assert.equal(chat.querySelectorAll('.role-assistant').length, 1);
    assert.equal(reads, 1);
    messages.find(m => m.content === sample).content = '{"ok":true}';
    render();
    assert.equal(firstRow.dataset.status, 'succeeded');
});

// 验收：说话分隔连续操作，思考仍跟着相应的操作；重复、漏掉或者颠倒顺序会让人误判完成进度。
test('speech separates live work, then one history preserves the order without duplicating the answer', t => {
    const { document } = parseHTML('<div id="chat"><div></div></div>');
    const previous = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const chat = document.getElementById('chat');
    const messages = [{ role: 'user', content: 'test' }];
    const state = { isBusy: true, messages };
    const ui = createChatUi({ state, normalizeAttachments: () => [] });
    const render = () => ui.renderMessages(chat);
    const tools = () => [...chat.querySelectorAll('.xb-assistant-process-toggle')];
    const batch = message => {
        message.streaming = false;
        message.toolCalls = [{ id: 'reused', name: 'Grep', arguments: '{}' }];
        messages.push({ role: 'tool', toolName: 'Grep', toolCallId: 'reused', content: '{"ok":true}' });
        render();
    };
    for (const content of ['first', '', '']) {
        const message = { role: 'assistant', content };
        messages.push(message);
        batch(message);
    }
    assert.equal(tools().length, 1);
    const [first] = tools();
    first.click();
    const second = { role: 'assistant', thoughts: [{ label: 'think', text: 'next' }], streaming: true };
    messages.push(second);
    render();
    const thought = chat.querySelector('.xb-assistant-thought-details');
    assert.ok(thought);
    second.content = '**second**';
    render();
    assert.equal(chat.querySelector('.role-assistant strong').textContent, 'second');
    batch(second);
    assert.equal(tools()[0], first);
    assert.equal(chat.querySelector('.xb-assistant-thought-details'), thought);
    assert.equal(tools().length, 2);
    const [, last] = tools();
    last.click();
    const answer = { role: 'assistant', content: '**answer**', streaming: true };
    messages.push(answer);
    render();
    const timeline = () => [...chat.querySelectorAll('.role-assistant .xb-assistant-markdown, .xb-assistant-process-text, .xb-assistant-thought-content, .xb-assistant-operation')]
        .map(item => item.dataset.status ?? item.textContent.trim());
    const expected = ['first', 'succeeded', 'succeeded', 'succeeded', 'next', 'second', 'succeeded', 'answer'];
    assert.deepEqual(timeline(), expected);
    assert.equal(chat.querySelector('.xb-assistant-process-text'), null);
    assert.equal(chat.querySelectorAll('.role-assistant nav').length, 0);
    answer.streaming = false;
    render();
    assert.equal(tools().length, 2);
    state.isBusy = false;
    render();
    assert.equal(tools().length, 1);
    assert.deepEqual(timeline(), ['answer']);
    // Detached segments must release expanded rows without retiring their replacement.
    for (const toggle of [first, last]) {
        assert.equal(toggle.parentNode.querySelector('.xb-assistant-process-body').childElementCount, 0);
    }
    assert.equal(thought.parentNode, null);
    const [history] = tools();
    history.click();
    render();
    assert.equal(tools()[0], history);
    assert.equal(chat.querySelector('.xb-assistant-thought-details'), thought);
    assert.deepEqual(timeline(), expected);
    assert.equal(chat.querySelectorAll('.role-assistant').length, 1);
});

test('plan progress, approval and replay preserve independent criteria and step states', () => {
    const { document } = parseHTML('<section></section>');
    const slot = document.querySelector('section');
    const plan = { goal: '检查结果', criteria: [{ title: '核对', met: false }], steps: [{ content: '执行', status: 'completed' }] };
    const state = { activeRun: { taskPlan: plan } };
    const render = createTaskPlanStrip(state);
    render(slot);
    const header = slot.querySelector('button');
    header.click();
    const criterion = slot.querySelector('[data-kind="item"]');
    state.pendingApproval = { status: 'pending' };
    render(slot);
    assert.equal(slot.hidden, true);
    state.pendingApproval = null;
    state.activeRun.taskPlan = { ...plan, criteria: [{ title: '核对', met: true }], status: 'completed' };
    render(slot);
    assert.equal(header.getAttribute('aria-expanded'), 'true');
    assert.equal(slot.querySelector('[data-kind="item"]'), criterion);
    state.activeRun = null;
    render(slot);
    assert.equal(slot.hidden, true);
    const call = { id: 'a', name: PLAN_WRITE, arguments: JSON.stringify(plan) };
    const history = [{ role: 'assistant', toolCalls: [call] }, { role: 'tool', toolName: PLAN_WRITE, toolCallId: 'a', content: '{"ok":true}' }];
    const row = createToolActivityProjection()(history).rows[0];
    assert.deepEqual(recordedPlan(row.key, row.receipt), plan);
});

// 验收：回看同一轮时，每段已存思考、播报和工具只在所属步骤出现一次；出错会漏读或错认模型说过的话。
test('a reopened tool turn shows each saved thought with its own batch, separate from the final reply', t => {
    const { document } = parseHTML('<html><body><div id="chat"><div></div></div></body></html>');
    const before = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = before; });
    const assistant = (content, notes, ids = []) => ({ role: 'assistant', content,
        thoughts: notes.map(text => ({ label: 'note', text })),
        toolCalls: ids.map(id => ({ id, name: 'Grep', arguments: JSON.stringify({ pattern: id }) })) });
    const done = id => ({ role: 'tool', toolCallId: id, toolName: 'Grep', content: '{"ok":true}' });
    const state = { editingMessageIndex: -1, messages: [
        { role: 'user', content: 'question' },
        assistant('progress A', ['thought A1', 'thought A2'], ['a', 'b']), done('a'), done('b'),
        assistant('', ['between batches']),
        assistant('progress B', [], ['c']), done('c'),
        assistant('', ['thought C'], ['d']), done('d'),
        assistant('', ['after last tool']),
        assistant('answer', ['final thought']),
    ] };
    const ui = createChatUi({ state, normalizeThoughtBlocks: items => items || [], normalizeAttachments: items => items || [] });
    const chat = document.getElementById('chat');
    ui.renderMessages(chat);
    chat.querySelector('.xb-assistant-process-toggle').click();
    const body = chat.querySelector('.xb-assistant-process-body');
    const contents = [...body.querySelectorAll('.xb-assistant-thought-content, .xb-assistant-process-text, .xb-assistant-operation-label')]
        .map(node => node.textContent.trim());
    const grep = pattern => describeToolCall('Grep', { pattern });
    assert.deepEqual(contents, ['thought A1', 'thought A2', 'progress A', grep('a'), grep('b'), 'between batches', 'progress B', grep('c'), 'thought C', grep('d')]);
    assert.deepEqual([...chat.querySelectorAll('.role-assistant .xb-assistant-thought-content')].map(node => node.textContent), ['after last tool', 'final thought']);
});

test('live thoughts honor the reader’s choice across chunks and the move into tool activity', t => {
    const { document } = parseHTML('<div id="chat"><div></div></div>');
    const before = globalThis.document;
    globalThis.document = document;
    t.after(() => { globalThis.document = before; });
    const message = { role: 'assistant', content: '', streaming: true };
    const state = { isBusy: true, editingMessageIndex: -1, messages: [{ role: 'user', content: 'question' }, message] };
    const ui = createChatUi({ state, normalizeThoughtBlocks: items => items || [], normalizeAttachments: items => items || [] });
    const chat = document.getElementById('chat');
    const renderChunk = text => {
        message.thoughts = [{ label: 'think', text }];
        ui.renderMessages(chat);
        return chat.querySelector('.xb-assistant-thought-details');
    };
    const details = renderChunk('first');
    assert.ok(!details.open && !details.hasAttribute('open'), 'new live thoughts start closed');
    details.setAttribute('open', '');
    assert.ok(renderChunk('first second') === details, 'keep the disclosure while reading');
    assert.equal(details.hasAttribute('open'), true);
    details.removeAttribute('open');
    assert.ok(renderChunk('first second third') === details, 'keep the disclosure after closing');
    assert.equal(details.hasAttribute('open'), false);
    message.toolCalls = [{ id: 'grep', name: 'Grep', arguments: '{"pattern":"fixture"}' }];
    renderChunk('first second third fourth');
    chat.querySelector('.xb-assistant-process-toggle').click();
    assert.equal(chat.querySelector('.xb-assistant-thought-details'), details, 'move the same disclosure to the process');
    assert.ok(details.closest('.xb-assistant-process-body'));
    details.setAttribute('open', '');
    message.streaming = false;
    assert.ok(renderChunk('complete thought') === details, 'keep the disclosure when the stream ends');
    assert.equal(details.hasAttribute('open'), true);
    assert.equal(details.querySelector('pre').textContent, 'complete thought');
});
