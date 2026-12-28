import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { applySummarySectionEdit } from '../data/section-edits.js';
import { EVENT_MEMORY_ROLES, projectEditedSummaryEvents } from '../data/events.js';
import { DEFAULT_KEYWORD_WEIGHT } from '../data/keywords.js';
import { createIdentifier } from '../../../shared/common/identifier.js';
import { parseHTML } from 'linkedom';
import { uiEntry } from './helpers/story-summary-entry.js';

// Acceptance: untouched records and fields follow background work; only explicit
// user changes override it. Cost: lost Agent work or resurrected withdrawn memory.
test('event editing preserves background changes and removals', () => {
    const before = [{ id: 'a', title: 'old', summary: 'old source', _addedAt: 2 }, { id: 'b', title: 'withdrawn' }];
    const edited = structuredClone(before); edited[0].title = 'user title';
    const current = [{ id: 'a', title: 'agent title', summary: 'new source', _addedAt: 2 }, { id: 'c', title: 'new' }];
    assert.deepEqual(applySummarySectionEdit('events', before, edited, current), [
        { id: 'a', title: 'user title', summary: 'new source', _addedAt: 2 }, { id: 'c', title: 'new' },
    ]);
    assert.equal(current[0].title, 'agent title');
});

test('editing a fact follows its ID through renames and keeps hidden fields', () => {
    const before = [{ id: 'f1', s: 'A', p: 'location', o: 'old', _isState: true }];
    const edited = [{ ...before[0], o: 'user edit' }];
    const current = [{ ...before[0], s: 'B', p: 'residence', since: 9, _isState: false }, { ...before[0], id: 'f2' }];
    assert.deepEqual(applySummarySectionEdit('facts', before, edited, current), [{ ...current[0], o: 'user edit' }, current[1]]);
    assert.deepEqual(applySummarySectionEdit('facts', before, [], current), [current[1]]);
});

test('an event absent from the opening gets a fresh ID even if another writer used the proposed number', () => {
    const first = { id: 'evt-10', title: 'first' };
    const generated = { id: 'evt-11', title: 'generated', causedBy: [first.id] };
    const manual = { id: 'evt-11', title: 'manual' };
    const edited = applySummarySectionEdit('events', [first], [first, manual, { title: 'another' }], [first, generated], {}, 22);
    assert.deepEqual(edited, [first, generated, { ...manual, id: 'evt-12', _addedAt: 22 }, { id: 'evt-13', title: 'another', _addedAt: 22 }]);
});

test('editing alias evidence preserves the latest mapping and new entries without collapsing duplicate input', () => {
    const before = [{ from: '小夏', to: '夏实', evidence: '初见' }];
    const edited = [{ ...before[0], evidence: '玩家补充' }];
    const current = [{ ...before[0], to: '旅人' }, { from: '先生甲', to: '药君' }];
    assert.deepEqual(applySummarySectionEdit('characterAliases', before, edited, current),
        [{ ...current[0], evidence: '玩家补充' }, current[1]]);
    assert.throws(() => applySummarySectionEdit('characterAliases', before, [...edited, current[0]], current));
});

test('character and relationship edits preserve independent maintenance', () => {
    const before = [{ name: 'A', _addedAt: 1 }], current = [{ name: 'D', _addedAt: 8 }];
    assert.deepEqual(applySummarySectionEdit('characters', before, [...before, { name: 'C' }], current),
        [...current, { name: 'C' }]);
    const relation = { id: 'f-4', from: 'A', to: 'B', label: 'old', trend: '陌生' };
    const fact = { id: relation.id, s: 'D', p: '对B的态度', o: 'old', trend: '投缘', _isState: true };
    const extra = { id: 'f-5', s: 'C', p: '职业', o: '医生' };
    const edited = [{ ...relation, label: 'user edit' }];
    assert.deepEqual(applySummarySectionEdit('relationships', [relation], edited, [fact, extra]),
        [{ ...fact, o: 'user edit' }, extra]);
});

for (const [section, key] of [['keywords', 'text'], ['arcs', 'name']]) {
    test(`${section} preserves background additions while applying explicit additions and deletions`, () => {
        const before = [{ [key]: 'old' }];
        const edited = [{ [key]: 'user added' }];
        assert.deepEqual(applySummarySectionEdit(section, before, edited, [...before, { [key]: 'agent added' }]),
            [{ [key]: 'agent added' }, { [key]: 'user added' }]);
    });
}

// Acceptance: UI defaults are not user edits and must not overwrite background
// corrections when the user saves unchanged. Cost: silent loss of maintained data.
test('an editor default does not become an unintended change', () => {
    const { document } = parseHTML('<div id="editor-struct"></div><textarea id="editor-ta"></textarea>'
        + '<div id="editor-title"></div><div id="editor-hint"></div><div id="editor-err"></div><div id="editor-modal"></div>');
    const messages = [], summaryData = { keywords: [{ text: 'A' }] };
    const ui = uiEntry(['openEditor', 'closeEditor', 'readEditorData', 'saveEditor', 'preserveAddedAt'], {
        sectionEditor: null, createIdentifier, setEditorSaving() {}, structuredClone, summaryData, archiveView: { closeDialogs() {} },
        SECTION_META: { keywords: { title: '', hint: '' } }, DEFAULT_KEYWORD_WEIGHT, $: id => document.getElementById(id),
        postMsg: (type, data) => messages.push(structuredClone({ type, ...data })), renderKeywords() {},
    });
    ui.openEditor('keywords');
    summaryData.keywords[0].weight = '核心';
    ui.saveEditor();
    const saved = messages.find(item => item.type === 'UPDATE_SECTION');
    assert.deepEqual(applySummarySectionEdit('keywords', saved.previous, saved.data, summaryData.keywords),
        [{ text: 'A', weight: '核心' }]);
});

// Losing a reply to a save must not lose a typed event or duplicate it on retry.
// A deleted cause must not erase a different link added while this form was open.
test('event form waits for its own save and leaves causal cleanup to the latest collection', () => {
    const { document } = parseHTML(readFileSync(new URL('../story-summary.html', import.meta.url), 'utf8'));
    const $ = id => document.getElementById(id);
    const messages = [], parent = {};
    const first = { id: 'evt-1', title: 'first' };
    const second = { id: 'evt-2', title: 'second', causedBy: [first.id] };
    const summaryData = { chatIdentity: 'chat-A', events: [first, second] };
    const ui = uiEntry(['openEditor', 'closeEditor', 'readEditorData', 'saveEditor', 'setEditorSaving', 'handleParentMessage',
        'renderEventsEditor', 'memoryRoleOptions', 'preserveAddedAt', 'addDeleteHandler', 'createDelBtn'], {
        sectionEditor: null, createIdentifier, structuredClone, summaryData, archiveView: { closeDialogs() {} },
        SECTION_META: { events: { title: '', hint: '' } }, EVENT_MEMORY_ROLES, UNANNOTATED_LABEL: '',
        $, document, PARENT_ORIGIN: 'test', window: { parent }, dossierEditor: { receive() {} },
        h: String, setHtml(element, html) {
            // eslint-disable-next-line no-unsanitized/property -- Fixed fixture strings in the production template.
            element.innerHTML = html;
        },
        postMsg: (type, data) => { if (type === 'UPDATE_SECTION') messages.push(structuredClone(data)); },
    });
    const respond = (requestId, error) => ui.handleParentMessage({ origin: 'test', source: parent,
        data: { source: 'LittleWhiteBox', type: 'SUMMARY_SECTION_SAVED', requestId, error } });
    ui.openEditor('events');
    document.querySelector('.event-item .btn-del').click();
    $('event-add').click();
    const input = document.querySelectorAll('.event-title')[1];
    input.value = 'manual';
    ui.saveEditor(); ui.saveEditor();
    assert.equal(messages.length, 1);
    assert.equal(messages[0].data[1].id, undefined);
    respond(messages[0].requestId, 'save failed');
    assert.equal(input.value, 'manual');
    ui.saveEditor();
    respond(messages[0].requestId);
    assert.equal(ui.sectionEditor.pending, messages[1].requestId);
    const { previous, data, requestId, identity } = messages[1];
    assert.equal(identity, summaryData.chatIdentity);
    const generated = { id: 'evt-3', title: 'generated' };
    const latest = [first, { ...second, causedBy: [first.id, generated.id] }, generated];
    const result = projectEditedSummaryEvents(applySummarySectionEdit('events', previous, data, latest));
    assert.deepEqual(result.map(event => event.title), ['second', 'generated', 'manual']);
    assert.deepEqual(result[0].causedBy, [generated.id]);
    respond(requestId);
    assert.equal(ui.sectionEditor, null);
});
