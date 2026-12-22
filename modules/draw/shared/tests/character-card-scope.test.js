import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { activeCards, hostCards, cardOptions } from '../character-card-scope.js';
import { createCharacterLibraryUi } from '../character-library-ui.js';
import { characterLibraryFromSettings, exportCharacters, isCharacterEffectivelyEnabled, normalizeCharacterLibrary, selectEnabledCharacters } from '../character-library.js';
import { detectPresentCharacters } from '../present-characters.js';
import { scopedLearning } from '../../providers/novelai/novel-character-learning.js';

const cards = [{ name: '小夏', avatar: 'one.png' }, { name: '小夏', avatar: 'two.png' }];

test('scope uses stable card filenames for direct and group chats; missing bindings never silently become global', () => {
    const context = { characterId: 0, characters: [...cards, cards[0], {}] };
    assert.deepEqual(hostCards(context), cards);
    assert.deepEqual(activeCards(context), ['one.png']);
    assert.deepEqual(activeCards({ ...context, characterId: null }), []);
    assert.deepEqual(activeCards({ ...context, groupId: 0 }), []);
    const group = { id: '0', members: ['two.png', 'two.png', null, 'one.png'] };
    assert.deepEqual(activeCards({ ...context, groupId: 0, groups: [group] }), ['two.png', 'one.png']);
    assert.equal(cardOptions(cards, 'absent.png').at(-1)[0], 'absent.png');
});

test('a bound role shadows the global name only while enabled in the matching chat', () => {
    const global = { id: 'global', name: '夏' };
    const local = { id: 'local', name: '夏', cardAvatar: 'one.png' };
    const library = { characters: [global, local], activeAvatars: ['one.png'] };
    assert.equal(isCharacterEffectivelyEnabled(library, global), false);
    assert.deepEqual(selectEnabledCharacters(library).map(c => c.id), ['local']);
    local.enabled = false;
    assert.equal(isCharacterEffectivelyEnabled(library, global), true);
    assert.deepEqual(selectEnabledCharacters(library), [global]);
});

test('all order, activation and card combinations isolate Draw prompts, references and automatic learning', () => {
    for (const reverse of [false, true]) {
        for (let mask = 0; mask < 16; mask++) {
            const groups = cards.map((_, i) => ({ id: 'g' + i, name: '组' + i, enabled: !!(mask & (1 << i)) }));
            const characters = cards.map(({ avatar }, i) => ({
                id: 'r' + i, enabled: !!(mask & (4 << i)), name: '小夏', aliases: ['別名' + i],
                cardAvatar: avatar, groupId: 'g' + i, appearance: 'look-' + i,
            }));
            if (reverse) characters.reverse();
            const library = normalizeCharacterLibrary({ characters, groups });
            const saved = structuredClone(library);
            for (const avatars of [[], ['one.png'], ['two.png'], ['one.png', 'two.png']]) {
                const scoped = characterLibraryFromSettings({ characterTags: library.characters, characterGroups: library.groups }, avatars);
                const selected = selectEnabledCharacters(scoped);
                const visible = detectPresentCharacters('小夏', scoped, { includeLibraryIdentity: true });
                const learning = scopedLearning(scoped);
                for (const [i, { avatar }] of cards.entries()) {
                    const active = avatars.includes(avatar) && groups[i].enabled && !!(mask & (4 << i));
                    assert.equal(selected.some(c => c.id === 'r' + i), active);
                    assert.equal(visible.some(c => c.libraryCharacterId === 'r' + i), active);
                    assert.equal(learning.accepts({ kind: 'update', id: 'r' + i }), active);
                    const learned = learning.resolve({ name: '別名' + i, type: 'girl' }, scoped.characters);
                    assert.equal(learned.action, active ? 'update' : 'skip');
                }
                assert.ok(selected.every(c => !Object.hasOwn(c, 'cardAvatar')));
            }
            assert.deepEqual(library, saved);
            assert.doesNotMatch(JSON.stringify(exportCharacters(library)), /one\.png|two\.png/);
        }
    }
});

test('binding in SD, ComfyUI and multimodal shared form survives draft rerender and can be removed', t => {
    const { document, window } = parseHTML('<html><body><div id="tools"></div><div id="list"></div></body></html>');
    const role = { id: 'one', name: '小夏', cardAvatar: 'missing.png' };
    const ui = createCharacterLibraryUi({
        document, listElement: document.getElementById('list'), toolbarElement: document.getElementById('tools'),
        listHostCharacters: () => cards, getActiveAvatars: () => ['one.png'], readCharacters: () => [{ ...role }],
        renderCard: () => {
            const node = document.createElement('details');
            node.className = 'sd-char-card';
            node.dataset.characterId = role.id;
            node.append(document.createElement('summary'));
            node.firstChild.className = 'sd-char-card-header';
            return node;
        },
        renderEmpty: () => document.createElement('div'),
    });
    t.after(() => ui.destroy());
    ui.render({ characters: [role], groups: [] });
    for (const avatar of ['one.png', 'two.png', '']) {
        const select = document.querySelector('.lwb-cl-card-scope');
        select.dispatchEvent(new window.Event('focus'));
        const entry = [...select.options].find(option => option.value === avatar);
        entry.selected = true;
        ui.rerender();
        assert.equal(ui.getCharacters()[0].cardAvatar, avatar || undefined);
    }
});
