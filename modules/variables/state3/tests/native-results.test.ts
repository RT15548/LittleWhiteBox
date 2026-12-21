import test from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { parseHTML } from 'linkedom';
import type { JsonObject } from '../types.js';
import assert from 'node:assert/strict';
import { equipmentExample } from '../definition/example.js';
import { CHAT_KEY } from '../definition/format.js';
import { ownsVariable, readOwnedVariable, readVariables, writeVariables, variableRoots } from '../runtime/variables.js';
import type { PanelEdit } from '../runtime/panel-edit.js';
import { formatPath } from '../../state2/path.js';
import { PANEL_COPY } from '../../variables-panel-copy.js';
import { lwbSplitPathWithBrackets } from '../../../../core/variable-path.js';
import { difference, applyDifference } from '../runtime/history.js';
import { displayChanges } from '../engine/delta-view.js';
import { accepted, fixture } from './fixture.js';

async function nativePanel(camp: JsonObject) {
    const metadata = { [CHAT_KEY]: { roots: ['camp'] }, variables: { camp: JSON.stringify(camp) } };
    const host = fixture(), card = equipmentExample();
    card.definition = { ...card.definition, initial: { camp }, schema: {}, rules: [], triggers: [], actions: [], views: {}, constraints: [], access: [] };
    accepted(await host.service.enable(card));
    const owner = { enabled: () => true, busy: () => false, async edit(edits: PanelEdit[]) {
        const result = await host.service.editPanel(0, structuredClone(edits));
        writeVariables(metadata.variables, result.state as JsonObject, ['camp']);
        return result;
    } };
    const { document } = parseHTML('<html><body></body></html>');
    const source = readFileSync(new URL('../../variables-panel.js', import.meta.url), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/^export /gm, '').replaceAll('import.meta.url', "'panel-test'");
    const panel = runInNewContext(source + '\nnew VariablesPanel()', {
        document, $(html: string) {
            const node = parseHTML(html).document.documentElement;
            return { attr(attributes: Record<string, string>) {
                for (const [key, value] of Object.entries(attributes)) {node.setAttribute(key, value);}
                return [node];
            } };
        },
        chat_metadata: metadata, extension_settings: { LittleWhiteBox: { variablesMode: '3.0' } },
        ownsVariable, readOwnedVariable, CHAT_KEY, getContext: () => ({ chatMetadata: metadata }), panelOwner: () => owner,
        formatPath, PANEL_COPY, extensionFolderPath: '', confirm: () => true,
        createMessageButtonOwnership() {}, createVariablesPanelRuntime() {}, getGlobalVariable() {}, setGlobalVariable() {},
    });
    panel.panelMetadata = metadata; panel.panelVersion = metadata[CHAT_KEY];
    panel.persist = async (_type: string, _managed: boolean, submit: () => Promise<unknown>) => {await submit(); return true;};
    const root: Element = panel.createVariableItem('character', 'camp', metadata.variables.camp, 0, ['camp'])[0];
    const paths = Array.from(root.querySelectorAll('.vm-item'), item =>
        panel.getItemPath({ attr: (name: string) => item.getAttribute(name) }) as (string | number)[]);
    return { panel, paths, current: () => readOwnedVariable(metadata, 'camp'), host };
}

test('native panel deletion shifts inventory slots and preserves numeric dictionary keys', async () => {
    const { panel, paths, current, host } = await nativePanel({ inventory: ['apple', 'orange'], people: { '0': 'A', '1': 'B' } });
    await panel.handleDelete(null, 'character', paths.find(path => path.at(-1) === 0));
    await panel.handleDelete(null, 'character', paths.find(path => path.at(-1) === '0'));
    assert.deepEqual(current(), { inventory: ['orange'], people: { '1': 'B' } });
    host.load(JSON.parse(JSON.stringify(host.saved())));
    assert.deepEqual(accepted(await host.service.undo({ all: true })).state, { camp: { inventory: ['apple', 'orange'], people: { '0': 'A', '1': 'B' } } });
});

test('editing an array slot preserves its neighbors and numeric object keys can still be renamed', async () => {
    const { panel, paths, current } = await nativePanel({ inventory: ['apple', 'orange'], people: { '0': 'A', '1': 'B' } });
    const save = async (key: string | number, name: string, value: string) => {
        panel.state.formState = { action: 'edit', path: paths.find(path => path.at(-1) === key) };
        await panel.handleInlineSave({ length: 1, data: () => 'character',
            find: (selector: string) => ({ val: () => selector === '.inline-name' ? name : JSON.stringify(value) }) });
    };
    await save(0, '0', 'pear');
    await save('0', '001', 'C');
    assert.deepEqual(current(), { inventory: ['pear', 'orange'], people: { '001': 'C', '1': 'B' } });
});

test('copied panel paths round-trip through the macro parser with literal member names and array indices', async () => {
    const people = Object.fromEntries(['Lv.3', '001', '1', 'A[1]', 'A"B', '{"k":1}'].map(key => [key, { mood: 10 }]));
    const { panel, paths } = await nativePanel({ people, inventory: ['apple'] });
    const moods = paths.filter(path => path.at(-1) === 'mood');
    assert.equal(moods.length, Object.keys(people).length);
    for (const [index, key] of Object.keys(people).entries()) {
        assert.deepEqual(lwbSplitPathWithBrackets(panel.formatPath(moods[index])), ['camp', 'people', key, 'mood']);
    }
    assert.deepEqual(lwbSplitPathWithBrackets(panel.formatPath(paths.at(-1))), ['camp', 'inventory', 0]);
});

test('K11: native roots preserve neighbors, scalar types and deletions; metadata has no second current state', async () => {
    const bundle = equipmentExample(), roots = variableRoots(bundle.definition);
    const variables: Record<string, unknown> = { other: 'untouched', hero: JSON.stringify(bundle.definition.initial.hero) };
    const host = fixture();
    host.load({ state: readVariables(variables), records: [{ entries: [] }] });
    const enabled = accepted(await host.service.enable(bundle));
    writeVariables(variables, enabled.state as JsonObject, roots);
    assert.equal(variables.other, 'untouched');
    assert.deepEqual(readVariables(variables, roots), enabled.state);
    assert.equal(Object.hasOwn(host.saved().history!, 'state'), false);
    writeVariables(variables, {}, roots);
    assert.deepEqual(variables, { other: 'untouched' });
    for (const value of [0, false, true, null, '', '123', 'true', 'null', '{"x":1}', '[1,2]', '"quoted"', { nested: [1, true] }]) {
        writeVariables(variables, { owned: value }, ['owned']);
        assert.deepEqual(readVariables(variables, ['owned']), { owned: value });
    }
});

test('K13: long mixed edits, duplicates and nested objects round-trip without unchanged array contents', () => {
    const before = { bag: Array.from({ length: 1000 }, (_, index) => ({ id: index, count: 1 })) };
    const after = { bag: [...before.bag.slice(1), { id: 1000, count: 2 }] };
    const delta = difference(before, after);
    assert.equal(displayChanges(delta).length, 4);
    assert.ok(JSON.stringify(delta).length < 400);
    assert.deepEqual(applyDifference(before, delta), after);
    assert.deepEqual(applyDifference(after, delta, true), before);
    assert.ok(displayChanges(delta).every(change => !Array.isArray(change.before) && !Array.isArray(change.after)));
    const arrays = [[], ['a'], ['a', 'a'], ['b', 'a', 'b'], ['a', 'b', 'a'], [{ x: 1 }, { x: 2 }]];
    for (const left of arrays) { for (const right of arrays) {
        const changes = difference(left, right);
        assert.deepEqual(applyDifference(left, changes), right);
        assert.deepEqual(applyDifference(right, changes, true), left);
    } }
});

test('K13: input annotations retain original positions and never enter stored history', async () => {
    const host = fixture(); accepted(await host.service.enable(equipmentExample()));
    const result = accepted(await host.service.apply([
        { op: 'set', path: ['hero', 'health'], value: 40, reason: 'first', old: 12345, custom: { evidence: 'note' } },
        { op: 'set', path: ['hero', 'health'], value: 45, reason: 'second' },
    ]));
    assert.deepEqual(result.annotations?.map(item => item.index), [0, 1]);
    assert.equal(result.changes.find(change => change.path.at(-1) === 'health')?.before, 80);
    assert.equal(JSON.stringify(host.saved()).includes('12345'), false);
    assert.equal(JSON.stringify(host.saved()).includes('evidence'), false);
    const reopened = fixture(); reopened.load(host.saved());
    assert.equal(accepted(await reopened.service.inspect()).annotations, undefined);
});
