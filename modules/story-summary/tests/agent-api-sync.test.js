import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { installSelectValue } from '../../agent-core/tests/helpers/select-value.js';
import { createSummaryAgentSettings } from '../maintenance/api-settings.js';

// Wrong endpoint: a shared save takes precedence over earlier reads, even with the page open.
test('summary Agent API shows the latest confirmed preset across a delayed open and later saves', async t => {
    const { document, window } = parseHTML('<html><body></body></html>');
    installSelectValue(t, window);
    const previous = { document: globalThis.document, window: globalThis.window };
    Object.assign(globalThis, { document, window });
    t.after(() => Object.assign(globalThis, previous));
    let request;
    const editor = createSummaryAgentSettings(document.body, (_, data) => { request = data; },
        (form, html) => form.replaceChildren(...parseHTML('<html><body>' + html + '</body></html>').document.body.children));
    const config = (model, updatedAt) => ({ currentPresetName: 'A', presets: { A: { model } }, updatedAt });
    const pending = editor.open();
    editor.receive({ type: 'SUMMARY_AGENT_SETTINGS_CHANGED', config: config('second', 2) });
    editor.receive({ type: 'SUMMARY_AGENT_SETTINGS_RESULT', requestId: request.requestId, result: config('first', 1) });
    await pending;
    const field = document.getElementById('xb-assistant-model');
    assert.equal(field.value, 'second');
    editor.receive({ type: 'SUMMARY_AGENT_SETTINGS_CHANGED', config: config('third', 3) });
    assert.equal(field.value, 'third');
});
