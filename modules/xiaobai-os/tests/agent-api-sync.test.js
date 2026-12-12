import assert from 'node:assert/strict';
import test from 'node:test';
import { createAgentApiController } from '../apps/agent-api/host/controller.js';

// Wrong endpoint: a late initial read must not replace a newer save or reach a closed page.
test('OS Agent API follows saves only while active and ignores a superseded load', async () => {
    const pending = Promise.withResolvers();
    const listeners = new Set(), received = [];
    let load;
    const controller = createAgentApiController({
        loadConfig: () => pending.promise,
        subscribeConfig(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    }, { setTimeout(fn) { load = fn; }, addCleanup() {} });
    const page = { post: (_type, { state }) => received.push(state.config) };
    controller.activate(page);
    const initial = load();
    const publish = config => listeners.forEach(listener => listener(config));
    const latest = { currentPresetName: 'B', updatedAt: 2 };
    publish(latest);
    pending.resolve({ currentPresetName: 'A', updatedAt: 1 });
    await initial;
    await controller.deactivate();
    assert.equal(listeners.size, 0);
    assert.deepEqual(received, [latest]);
});
