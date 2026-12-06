import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { createChatUi } from '../app-src/ui/chat-ui.js';
import { describeToolCall } from '../app-src/tooling.js';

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
    assert.ok(renderChunk('first second third fourth') === details, 'move the same disclosure to the process');
    assert.ok(details.closest('.xb-assistant-process-body'));
    details.setAttribute('open', '');
    message.streaming = false;
    assert.ok(renderChunk('complete thought') === details, 'keep the disclosure when the stream ends');
    assert.equal(details.hasAttribute('open'), true);
    assert.equal(details.querySelector('pre').textContent, 'complete thought');
});
