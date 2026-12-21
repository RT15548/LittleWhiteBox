import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import test from 'node:test';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parseHTML } from 'linkedom';
import { createPlannerPreview } from '../ena-planner-preview.js';
import { mountMessagePart } from '../../../shared/common/message-parts.js';

// #162: a passive encounter or a before-reply control must not detach the
// active editor mid-input or mid-click (lost draft / blocked chat submission).
const bundle = await build({
    stdin: { resolveDir: fileURLToPath(new URL('../../xiaobai-os/apps/dice/', import.meta.url)), contents: `
        export { createEncounterDisplay } from './host/encounter-display.ts';
        export { DICE_MESSAGE_KEY } from './domain/check-records.ts';
        export { context } from './host/sillytavern-port.js';` },
    bundle: true, write: false, format: 'esm', platform: 'node',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(process.cwd() + '/package.json');" },
    plugins: [{ name: 'encounter-host', setup(builder) {
        builder.onResolve({ filter: /\/(event-manager|sillytavern-port)\.js$/ }, () => ({ path: 'host', namespace: 'fixture' }));
        builder.onLoad({ filter: /.*/, namespace: 'fixture' }, () => ({ contents: `
            export const context = { chat: [] }, captureDiceChat = () => context;
            export const event_types = {}, createModuleEvents = () => ({ on() {}, cleanup() {} });` }));
    } }],
});
// eslint-disable-next-line no-unsanitized/method -- Only local Dice modules with the isolated host above are bundled.
const { createEncounterDisplay, DICE_MESSAGE_KEY, context } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

test('a live planner can edit and send through encounter and variable refreshes without remounting', async t => {
    const { document } = parseHTML('<html><head></head><body><div id="chat"><div class="mes" mesid="0"><div class="mes_text">input</div></div></div></body></html>');
    const { MutationObserver, Event } = document.defaultView;
    const frames = new Set();
    const globals = { document, MutationObserver, requestAnimationFrame: fn => { frames.add(fn); return fn; },
        cancelAnimationFrame: fn => frames.delete(fn) };
    for (const [key, value] of Object.entries(globals)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, key);
        Object.defineProperty(globalThis, key, { value, configurable: true });
        t.after(() => { if (original) Object.defineProperty(globalThis, key, original); else delete globalThis[key]; });
    }
    const source = { is_user: true, mes: 'input', extra: {} };
    context.chat = [source];
    const preview = createPlannerPreview({ getContext: () => context, identity: () => 'chat', document });
    const dice = createEncounterDisplay({ view: () => null });
    const run = { chatId: 'chat', index: 0, source, sourceText: source.mes, phase: 'preview', previewText: 'draft' };
    const sent = [];
    const actions = { edit(value) { run.previewText = value; preview.render(run, actions); }, send() { sent.push(run.previewText); } };
    const body = document.querySelector('.mes_text');
    const removed = [];
    const observer = new MutationObserver(records => {
        for (const record of records) removed.push(...record.removedNodes);
    });
    const settle = async () => {
        for (let i = 0; i < 6; i++) {
            await nextTurn();
            if (!frames.size) return;
            const batch = [...frames];
            frames.clear();
            for (const frame of batch) frame();
        }
        assert.fail('the two observers did not settle');
    };
    try {
        dice.start();
        preview.render(run, actions);
        const editor = document.querySelector('textarea');
        const panel = document.querySelector('.ena-planner-preview');
        observer.observe(body.parentElement, { childList: true });
        source.extra[DICE_MESSAGE_KEY] = { schemaVersion: 1, encounter: { outcome: 'low' } };
        dice.refresh(source);
        await settle();
        const label = document.querySelector('.xb-dice-encounter');
        assert.ok(label);
        editor.value = 'edited';
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        const controls = document.createElement('div');
        mountMessagePart(body, controls, 'controls');
        await settle();
        assert.ok(!removed.includes(panel) && !removed.includes(label));
        assert.ok(controls.isConnected);
        panel.querySelector('[data-action="send"]').click();
        await settle();
        assert.deepEqual(sent, ['edited']);
    } finally {
        observer.disconnect();
        preview.cleanup();
        dice.stop();
    }
});
