import test from 'node:test';
import { runInChromium } from './helpers/chromium.js';

// A disappearing confirmation must neither submit the composer nor start a
// paid summary. Opening a photo must leave the original available for download.
async function checkChatControls() {
    const { bindContextMeter, contextMeterMarkup } = await import('../app-src/ui/context-meter.js');
    const { bindCompactionPanel } = await import('../app-src/ui/compaction-panel.js');
    const { imageButton } = await import('../app-src/ui/image-viewer.js');
    const { injectAssistantStyles } = await import('../app-src/styles.js');
    injectAssistantStyles('fixture');
    const form = document.createElement('form');
    form.className = 'xb-assistant-compose';
    const controls = document.createElement('div');
    controls.className = 'xb-assistant-compose-controls';
    const markup = new DOMParser().parseFromString(contextMeterMarkup(), 'text/html');
    controls.append(document.importNode(markup.body.firstElementChild, true));
    form.append(controls);
    document.body.append(form);
    form.style.cssText = 'position:fixed; bottom:0; width:360px';
    let requests = 0, submissions = 0;
    form.onsubmit = event => { event.preventDefault(); submissions++; };
    const config = { mainModelId: 'm', services: [{ name: 'fixture', models: [{ id: 'm', model: 'test' }] }] };
    bindContextMeter(form);
    bindCompactionPanel(form, { getConfig: () => config, disabled: () => false, compact: () => requests++ }).refresh();
    const tap = selector => {
        const button = form.querySelector(selector);
        if (!button.getClientRects().length) throw new Error('Missing action: ' + selector);
        button.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', bubbles: true }));
        button.focus();
        button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    };
    const meter = '#xb-assistant-context-meter';
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve));
    for (let i = 0; i < 12; i++) {
        tap(meter);
        tap('#xb-assistant-compact');
        await nextFrame();
        if (i % 2) {
            tap('[data-compact-cancel]');
            tap(meter);
        } else form.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        await nextFrame();
        if (requests || submissions) throw new Error('Dismissal submitted a request');
    }
    tap(meter);
    tap('#xb-assistant-compact');
    tap('[data-compact-accept]');
    if (requests !== 1 || submissions) throw new Error('Expected one confirmed summary only');

    const canvas = document.createElement('canvas');
    const url = canvas.toDataURL();
    const { trigger } = imageButton({ name: 'test.png', url });
    form.append(trigger);
    trigger.querySelector('img').click();
    const viewer = document.querySelector('dialog[open]');
    await viewer.querySelector('img').decode();
    if (viewer.querySelector('a[download]').href !== url || submissions) throw new Error('Photo handoff lost the original');
    viewer.querySelector('[data-icon="close"]').click();
    if (viewer.open) throw new Error('Viewer did not return to chat');
}

test('chat controls preserve the original image and require explicit compaction in Chromium',
    { timeout: 30_000 }, t => runInChromium(t, checkChatControls));

// 验收：新批次到来时，键盘焦点与用户正在复制的文字不能丢失。
async function checkProcessReading() {
    const { createChatUi } = await import('../app-src/ui/chat-ui.js');
    const { injectAssistantStyles } = await import('../app-src/styles.js');
    injectAssistantStyles('fixture');
    const chat = document.createElement('div');
    chat.className = 'xb-assistant-chat';
    chat.append(document.createElement('div'));
    document.body.append(chat);
    const state = { messages: [], isBusy: true, autoScroll: false };
    const ui = createChatUi({ state, normalizeAttachments: () => [] });
    ui.bindChatScrollInput(chat);
    const appendBatch = () => {
        const message = { role: 'assistant', thoughts: [{ label: 'review', text: 'keep selection' }] };
        state.messages.push(message);
        if (state.messages.length > 1) {
            message.streaming = true;
            message.content = 'Checking the workspace';
            ui.renderMessages(chat);
            if (chat.firstElementChild.lastElementChild.querySelector('.xb-assistant-markdown')?.textContent.trim() !== message.content) {
                throw new Error('Streaming speech was hidden behind the preceding work');
            }
        }
        message.streaming = false;
        message.toolCalls = [{ id: 'read', name: 'Read', arguments: '{}' }];
        ui.renderMessages(chat);
        state.messages.push({ role: 'tool', toolCallId: 'read', toolName: 'Read', content: '{"ok":true}' });
        ui.renderMessages(chat);
    };
    appendBatch();
    const toggle = chat.querySelector('.xb-assistant-process-toggle');
    toggle.focus();
    appendBatch();
    if (document.activeElement !== toggle) throw new Error('Lost the collapsed process button');
    toggle.click();
    const summary = chat.querySelector('.xb-assistant-thought-details summary');
    summary.click();
    summary.focus();
    const text = chat.querySelector('.xb-assistant-thought-content').firstChild;
    const selection = document.getSelection();
    selection.setBaseAndExtent(text, 0, text, text.length);
    appendBatch();
    await new Promise(resolve => requestAnimationFrame(resolve));
    if (document.activeElement !== summary || !summary.parentNode.open
        || selection.anchorNode !== text || selection.isCollapsed) throw new Error('Lost reading position during a tool call');
    state.messages.push({ role: 'assistant', content: 'done' });
    state.autoScroll = true;
    state.isBusy = false;
    ui.renderMessages(chat);
    if (selection.anchorNode !== text || selection.isCollapsed || !chat.contains(toggle)) {
        throw new Error('Completing the run interrupted copying');
    }
    selection.removeAllRanges();
    document.dispatchEvent(new Event('selectionchange'));
    if (chat.querySelectorAll('.xb-assistant-process').length !== 1) throw new Error('Work did not merge after copying');
}

test('appending tool calls preserves focus and selection in Chromium',
    { timeout: 30_000 }, t => runInChromium(t, checkProcessReading));
