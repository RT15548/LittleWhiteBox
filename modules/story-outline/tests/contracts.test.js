import assert from 'node:assert/strict';
import test from 'node:test';
import { createOutlineInjection } from '../outline-injection.js';
import { readBoard, replaceWorld } from '../outline-world.js';
import { currentScene, siteContent } from '../outline-map.js';
import { createTemplates, readTemplates, changeTemplate } from '../story-outline-prompt.js';

// Chat privacy: a saved/exported preset must never contain chat data, even
// while generating. Only the enabled slot in the owning chat can send it.
test('the board owns a movable empty slot only when enabled, and cleans legacy presets', () => {
    const id = 'lwb_story_outline';
    const order = [{ identifier: 'charDescription', enabled: true }];
    const settings = { prompts: [], prompt_order: [{ order }] };
    const manager = {
        serviceSettings: settings, activeCharacter: {},
        getPromptOrderForCharacter: () => order,
        getPromptById: key => settings.prompts.find(p => p.identifier === key),
        addPrompt: (p, identifier) => settings.prompts.push({ ...p, identifier }),
        getPromptCollection() {
            return { collection: structuredClone(settings.prompts.filter(p => order.some(o => o.enabled && o.identifier === p.identifier))) };
        },
    };
    let on = false, text = '', chat = 'a';
    const board = createOutlineInjection(() => manager, () => on, () => text, () => chat);
    const read = type => manager.getPromptCollection(type).collection[0]?.content;
    board.sync();
    on = true;
    board.sync();
    assert.equal(settings.prompts.length, 0);
    text = 'private';
    board.sync();
    order.push(order.shift());
    board.sync();
    board.prepare('normal');
    board.prepare('normal', {}, true);
    assert.equal(read('normal'), text);
    assert.equal(read('quiet'), undefined);
    assert.equal(settings.prompts[0].content, '');
    assert.equal(order[1].identifier, id);
    chat = 'b';
    assert.equal(read('normal'), undefined);
    order[1].enabled = false;
    board.sync();
    board.prepare();
    assert.equal(read(), undefined);
    const legacy = structuredClone(settings);
    legacy.prompts[0].content = text;
    board.sanitize(legacy);
    assert.equal(legacy.prompts[0].content, '');
    on = false;
    board.stop();
    board.sanitize(legacy);
    for (const preset of [legacy, settings]) assert.ok(!JSON.stringify(preset).includes(id));
});

// Data loss: opening a chat twice must not drop its original map or communications.
test('legacy nested maps normalize once and assist rebuilds preserve the outline', () => {
    const outdoor = { nodes: [{ name: 'port', type: 'home' }] };
    const inside = { name: 'port', description: 'pier' };
    const meta = { truth: { background: 'old' } };
    const store = { outlineData: { meta, world: { maps: { outdoor, inside } }, contacts: null } };
    const loaded = readBoard(store, () => 'legacy');
    const reload = readBoard(JSON.parse(JSON.stringify(loaded)));
    assert.deepEqual(currentScene(reload).map, inside);
    assert.deepEqual(reload.outlineData.outdoor.nodes.map(siteContent), outdoor.nodes);
    assert.equal(reload.playerLocation, loaded.playerLocation);
    assert.deepEqual(store.outlineData.world.maps, { outdoor, inside });
    replaceWorld(reload, { maps: { outdoor }, world: { news: [] } });
    assert.deepEqual(reload.outlineData.meta, meta);
});

// Protocol failure and cross-card leakage: all built-ins survive a save;
// a card override and reset never change another card's template.
test('templates round trip and only historical expressions are migrated', () => {
    const { defaults } = createTemplates().payload;
    let global = readTemplates();
    for (const [key, prompt] of Object.entries(defaults.promptSources)) {
        global = changeTemplate(global, { key, prompt, jsonTemplate: defaults.jsonTemplates[key] });
    }
    const saved = readTemplates(JSON.parse(JSON.stringify(global)));
    assert.deepEqual(saved.promptSources, defaults.promptSources);
    const templates = createTemplates(saved);
    for (const key of Object.keys(defaults.promptSources)) {
        const parts = templates.build(key, { historyCount: 1, existingContacts: [], existingStrangers: [] }, t => t);
        assert.deepEqual(parts.map(m => m.role), ['user', 'assistant', 'user', 'assistant']);
    }
    const key = 'sms';
    const legacy = readTemplates({ prompts: { sms: { u1: 'e.userMessage ${e.userMessage}' } } });
    const card = changeTemplate(readTemplates(), { key, prompt: { u1: '${"e.userMessage"}' }, jsonTemplate: '{}' });
    const render = scope => createTemplates(legacy, scope).build(key, { userMessage: 'hello' }, t => t)[0].content;
    assert.equal(render(readTemplates(card)), 'e.userMessage');
    assert.equal(render(), 'e.userMessage hello');
    assert.equal(render(changeTemplate(card, { key, reset: true })), render());
});
