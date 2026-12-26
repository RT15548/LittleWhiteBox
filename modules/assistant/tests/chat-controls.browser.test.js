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
