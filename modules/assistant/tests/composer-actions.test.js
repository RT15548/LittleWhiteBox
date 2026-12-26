import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { bindComposerActions } from '../app-src/ui/composer.js';
import { bindCompactionPanel } from '../app-src/ui/compaction-panel.js';
import { bindContextMeter } from '../app-src/ui/context-meter.js';
import { normalizeAgentConfig } from '../../agent-core/config.js';
import { buildAppMarkup } from '../app-src/ui/app-shell.js';
import { installSelectValue } from '../../agent-core/tests/helpers/select-value.js';
import { loadCardIntoConversation } from '../app-src/runtime/card-load.js';
import { loadedSkillIds } from '../shared/skill-tools.js';
import { buildProviderMessagesFromHistory } from '../../agent-core/runtime/protocol.js';
import { getMessageActions, getRerollUserIndex } from '../app-src/state/message-actions.js';
import { toolOutcome } from '../app-src/ui/tool-activity.js';
import { rootFor, storedCardWorkspacePath } from '../../card-workspace/paths.js';

// Contracts: cancellation performs no operation (paid requests / changed history);
// card loading needs no model and leaves paired evidence for the next request;
// failed or cancelled loads retain balanced receipts (broken provider protocol).
test('card preview starts before confirmation, compaction confirms, and permission stays usable during an action', async t => {
    const { document, window } = parseHTML(`<html><body>${buildAppMarkup({ config: {}, configSave: {} })}</body></html>`);
    installSelectValue(t, window);
    const state = {};
    let loads = 0, summaries = 0, permissions = 0;
    bindComposerActions(document.body, { state, closeMenu() {},
        loadCard() { loads++; state.isBusy = true; }, changePermission() { permissions++; } });
    bindContextMeter(document.body);
    let config = normalizeAgentConfig({ currentPresetName: 'Main', presets: { Main: { model: 'Main' } } });
    const panel = bindCompactionPanel(document.body, { getConfig: () => config, disabled: () => state.isBusy,
        compact() { summaries++; state.isBusy = true; } });
    const context = document.getElementById('xb-assistant-context');
    const accept = context.querySelector('[data-compact-accept]');
    const ask = () => {
        context.open = true;
        panel.refresh();
        context.querySelector('#xb-assistant-compact').click();
    };
    ask();
    context.querySelector('[data-compact-cancel]').click();
    accept.click();
    ask();
    document.body.dispatchEvent(new window.Event('pointerdown'));
    context.dispatchEvent(new window.Event('toggle'));
    context.open = true;
    accept.click();
    ask();
    config = structuredClone(config);
    accept.click();
    ask();
    const load = document.getElementById('xb-assistant-load-card');
    load.click(); load.click();
    accept.click();
    document.getElementById('xb-assistant-compose-permission').dispatchEvent(new window.Event('change'));
    assert.deepEqual([loads, summaries, permissions], [1, 0, 1]);
    state.isBusy = false;
    ask();
    assert.equal(summaries, 0);
    accept.click(); accept.click();
    assert.equal(summaries, 1);
});

for (const outcome of ['success', 'failure', 'timeout', 'cancel', 'large']) test(`local card load ${outcome} records only completed host evidence`, async () => {
    const run = { id: 'run', controller: new AbortController() };
    const state = { messages: [], archivedSkillIds: [] };
    const calls = [], saved = [];
    let serial = 0;
    const deps = { state, createRequestId: () => `call-${++serial}`, appendMessage: message => state.messages.push(message),
        persistSession() { saved.push(structuredClone(state.messages)); }, render() {}, setToolActivity() {},
        buildToolFailureResult(name, args, error) {
            assert.equal(name, 'CardFiles');
            assert.equal(args.action, 'open');
            return { ok: false, error: error.message, message: 'translated error',
                ...(outcome === 'large' ? { raw: 'x'.repeat(300000) } : {}) };
        },
        async callHostTool(name, args, options) {
            assert.equal(name, 'ReadSkill');
            calls.push({ name, args }); options.onDispatched();
            return { ok: true, builtin: true, id: args.id, content: 'Fixture skill instructions' };
        },
        async openCard(options) {
            calls.push({ name: 'CardFiles' }); options.onDispatched();
            if (outcome === 'failure' || outcome === 'large') throw new Error('card unavailable');
            if (outcome === 'timeout') throw new Error('tool_timeout');
            if (outcome === 'cancel') { run.controller.abort(); throw new Error('tool_aborted'); }
            const root = rootFor('角色 1.png');
            return { root, name: '角色 1', files: [{ path: root + 'card.json' }] };
        } };
    if (outcome === 'success') {
        const result = await loadCardIntoConversation(run, deps);
        assert.equal(storedCardWorkspacePath(result.root), rootFor('角色 1.png'));
        await loadCardIntoConversation(run, deps);
        assert.deepEqual(calls.map(call => call.name), ['ReadSkill', 'CardFiles', 'CardFiles']);
    } else await assert.rejects(loadCardIntoConversation(run, deps));
    assert.deepEqual(loadedSkillIds(state.messages), ['builtin-card-files']);
    const next = buildProviderMessagesFromHistory(saved.at(-1));
    assert.equal(next[0].role, 'user');
    const requests = next.flatMap(message => message.tool_calls || []);
    const results = next.filter(message => message.role === 'tool');
    if (outcome === 'success') assert.equal(JSON.parse(results.at(-1).content).files[0].path, 'local/cards/角色 1.png/card.json');
    assert.deepEqual(requests.map(call => call.id), results.map(message => message.tool_call_id));
    assert.deepEqual(JSON.parse(requests[1].function.arguments), { action: 'open' });
    assert.equal(JSON.parse(results[0].content).content, 'Fixture skill instructions');
    if (outcome !== 'success') {
        const receipt = JSON.parse(results.at(-1).content);
        assert.equal(receipt.ok, false);
        assert.equal(toolOutcome(receipt, 'CardFiles').note, receipt.message);
        if (outcome === 'large') {
            // A manual action ends before the next model request: no dangling handle or unbounded replay.
            assert.equal(receipt.data, undefined);
            assert.equal(receipt.omittedChars, receipt.totalChars - receipt.preview.length);
            assert.ok(results.at(-1).content.length < 16000);
        }
    }
    const messages = saved.at(-1);
    const lastUser = messages.findLastIndex(message => message.role === 'user');
    for (const index of new Set([lastUser, messages.length - 1])) {
        assert.equal(getRerollUserIndex(messages, index), -1);
        assert.ok(!getMessageActions(messages, index).includes('reroll'));
    }
});
