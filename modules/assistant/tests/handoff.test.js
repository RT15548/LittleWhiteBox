import assert from 'node:assert/strict';
import test from 'node:test';
import { commitUserTurn } from '../app-src/context/handoff.js';
import { updateSelectionFromEditor } from '../app-src/context/workspace-selection.js';

// Contracts: sending freezes where the user was (page handoff and workspace position) into that
// message only; later navigation never rewrites it. A failed save leaves no message behind and keeps
// the page handoff, so sending again yields exactly one message.
function harness({ saves = [] } = {}) {
    const state = { messages: [], pendingHandoff: null, isWorkspaceOpen: true, workspacePanelMode: 'workspace',
        selectedFilePath: '', selectedTreePath: '', viewerMode: 'current', workspaceSelectionContext: {} };
    const posted = [];
    const pushMessage = message => {
        state.messages.push(message);
        return Promise.resolve(saves.shift() ?? { ok: true });
    };
    const send = content => commitUserTurn({ state, pushMessage, post: (type, payload) => posted.push({ type, payload }), content, attachments: [] });
    return { state, posted, send };
}

const openFile = (state, path) => { state.selectedFilePath = path; state.selectedTreePath = path; };
const select = (state, path, value, from, to) => updateSelectionFromEditor(state,
    { panelMode: state.workspacePanelMode, filePath: path, viewerMode: state.viewerMode, value, selectionStart: from, selectionEnd: to, userInteracted: true });

test('page and workspace positions are frozen into the sent message, labelled by source', async () => {
    const h = harness();
    h.state.pendingHandoff = { id: 7, context: { filePath: 'local/a.txt', selectionText: 'alpha selection' } };
    openFile(h.state, 'local/b.txt');
    select(h.state, 'local/b.txt', 'line one\nbeta selection\n', 9, 23);
    assert.equal((await h.send('Change this.')).ok, true);
    const frozen = h.state.messages[0].handoff;
    const [page, workspace] = frozen.split('\n\n').slice(1, 3);
    assert.match(page, /a\.txt/);
    assert.match(page, /alpha selection/);
    assert.match(workspace, /b\.txt/);
    assert.match(workspace, /beta selection/);
    assert.notEqual(page.split('\n')[0], workspace.split('\n')[0], 'each section names its own source');

    openFile(h.state, 'local/c.txt');
    select(h.state, 'local/c.txt', 'gamma', 0, 5);
    assert.equal(h.state.messages[0].handoff, frozen);
    assert.equal(h.state.pendingHandoff, null);
    assert.deepEqual(h.posted, [{ type: 'xb-assistant:handoff-stored', payload: { id: 7 } }]);
});

test('a failed save keeps no message and the handoff; sending again yields one message', async () => {
    const h = harness({ saves: [{ ok: false, error: 'quota' }] });
    h.state.pendingHandoff = { id: 3, context: { filePath: 'local/a.txt' } };
    assert.equal((await h.send('Change this.')).ok, false);
    assert.deepEqual(h.state.messages, []);
    assert.equal(h.state.pendingHandoff.id, 3);
    assert.deepEqual(h.posted, []);
    assert.equal((await h.send('Change this.')).ok, true);
    assert.equal(h.state.messages.length, 1);
    assert.match(h.state.messages[0].handoff, /a\.txt/);
    assert.deepEqual(h.posted, [{ type: 'xb-assistant:handoff-stored', payload: { id: 3 } }]);
});

test('a handoff that arrives while saving stays pending for the next message', async () => {
    const h = harness();
    h.state.pendingHandoff = { id: 1, context: { filePath: 'local/a.txt' } };
    let release;
    const pending = new Promise(resolve => { release = resolve; });
    const sent = commitUserTurn({ state: h.state, post: (type, payload) => h.posted.push({ type, payload }), content: 'Go.', attachments: [],
        pushMessage: message => { h.state.messages.push(message); return pending; } });
    h.state.pendingHandoff = { id: 2, context: { filePath: 'local/b.txt' } };
    release({ ok: true });
    await sent;
    assert.equal(h.state.pendingHandoff.id, 2);
    assert.deepEqual(h.posted, [{ type: 'xb-assistant:handoff-stored', payload: { id: 1 } }]);
});
