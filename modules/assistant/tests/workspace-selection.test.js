import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { captureHandoff } from '../app-src/context/handoff.js';
import { updateSelectionFromDom, updateSelectionFromEditor } from '../app-src/context/workspace-selection.js';

const workspace = () => ({ isWorkspaceOpen: true, workspacePanelMode: 'workspace', viewerMode: 'current',
    selectedFilePath: 'local/a.py', selectedSkillFilePath: 'memory/notes/n.md' });

// A user can refer to precise, whitespace-sensitive code after focus leaves the editor.
test('a workspace handoff freezes exact source and excludes the unselected next line', () => {
    const state = workspace();
    const prefix = 'first\n';
    const text = '  if x:\n\t  run("a  b")\n';
    updateSelectionFromEditor(state, { panelMode: 'workspace', filePath: state.selectedFilePath, viewerMode: 'current',
        value: `${prefix}${text}last`, selectionStart: prefix.length, selectionEnd: prefix.length + text.length });
    assert.equal(state.workspaceSelectionContext.text, text);
    assert.deepEqual([state.workspaceSelectionContext.lineStart, state.workspaceSelectionContext.lineEnd].map(Number), [2, 3]);
    assert.ok(captureHandoff(state).text.includes(text));
});

test('a late selection from an old view cannot attach to a different view of the same file', () => {
    const state = workspace();
    const snippet = 'old selected code';
    const payload = { panelMode: 'workspace', filePath: state.selectedFilePath, viewerMode: 'current',
        value: snippet, selectionStart: 0, selectionEnd: snippet.length };
    updateSelectionFromEditor(state, payload);
    assert.ok(captureHandoff(state).text.includes(snippet));
    state.viewerMode = 'diff';
    updateSelectionFromEditor(state, payload);
    assert.ok(!captureHandoff(state).text.includes(snippet));
});

// linkedom has no Range boundary comparison. This minimal Range follows the DOM
// boundary-point order for the members the diff selection reads; headless Chrome
// gives the same results for these fixtures.
function pointPath(node, offset) {
    const path = [offset];
    for (let child = node; child.parentNode; child = child.parentNode) path.unshift([...child.parentNode.childNodes].indexOf(child));
    return path;
}
function comparePoints(left, right) {
    const a = pointPath(...left), b = pointPath(...right);
    for (let index = 0; index < Math.min(a.length, b.length); index++) if (a[index] !== b[index]) return Math.sign(a[index] - b[index]);
    return Math.sign(a.length - b.length);
}
class BoundaryRange {
    static START_TO_START = 0;
    static END_TO_END = 2;
    get startContainer() { return this.start[0]; }
    get startOffset() { return this.start[1]; }
    get endContainer() { return this.end[0]; }
    get endOffset() { return this.end[1]; }
    get collapsed() { return comparePoints(this.start, this.end) === 0; }
    setStart(node, offset) { this.start = [node, offset]; }
    setEnd(node, offset) { this.end = [node, offset]; }
    selectNodeContents(node) { this.start = [node, 0]; this.end = [node, node.nodeType === 3 ? node.data.length : node.childNodes.length]; }
    collapse(toStart) { if (toStart) this.end = this.start; else this.start = this.end; }
    cloneRange() { return Object.assign(new BoundaryRange(), { start: this.start, end: this.end }); }
    compareBoundaryPoints(how, other) {
        return how === BoundaryRange.START_TO_START ? comparePoints(this.start, other.start) : comparePoints(this.end, other.end);
    }
    intersectsNode(node) {
        const parent = node.parentNode, index = [...parent.childNodes].indexOf(node);
        return comparePoints([parent, index], this.end) < 0 && comparePoints([parent, index + 1], this.start) > 0;
    }
    toString() {
        const texts = [];
        const walk = node => {
            if (node.nodeType === 3) texts.push([...node.data].filter((_, index) =>
                comparePoints([node, index], this.start) >= 0 && comparePoints([node, index + 1], this.end) <= 0).join(''));
            else node.childNodes.forEach(walk);
        };
        walk(this.start[0].ownerDocument.documentElement);
        return texts.join('');
    }
}

function diffSelection(lines, pick) {
    const { document } = parseHTML('<div id="panel"><div class="xb-assistant-workspace-code mode-diff"></div></div>');
    const diff = document.querySelector('.mode-diff');
    const codes = lines.map((line, index) => {
        const row = diff.appendChild(document.createElement('div'));
        row.dataset.leftLineNumber = '';
        row.dataset.rightLineNumber = String(index + 1);
        row.appendChild(document.createElement('span')).textContent = String(index + 1);
        const code = row.appendChild(document.createElement('span'));
        code.className = 'xb-assistant-workspace-code-text';
        code.textContent = line;
        return code;
    });
    const range = new BoundaryRange();
    pick(range, codes);
    const state = { ...workspace(), viewerMode: 'diff' };
    globalThis.Range = BoundaryRange;
    try {
        updateSelectionFromDom(state, { rangeCount: 1, getRangeAt: () => range }, document.querySelector('#panel'));
    } finally {
        delete globalThis.Range;
    }
    const { text, current } = state.workspaceSelectionContext;
    return { text, current };
}

// The diff view follows the editor rule: the end position names the first unselected
// character, so a selection ending at the start of line 4 reports lines 2-3.
test('a diff selection ending at the start of a line excludes that line, wherever the end point lands', () => {
    const lines = ['first', '  second', '\tthird', 'fourth'];
    for (const end of [code => [code.firstChild, 0], code => [code, 0]]) {
        assert.deepEqual(diffSelection(lines, (range, codes) => {
            range.setStart(codes[1].firstChild, 0);
            range.setEnd(...end(codes[3]));
        }), { text: '  second\n\tthird\n', current: { start: 2, end: 3 } });
    }
});

test('diff rows count when crossed or partly selected, including empty source lines', () => {
    assert.deepEqual(diffSelection(['a', '', 'c'], (range, codes) => {
        range.setStart(codes[0].firstChild, 0);
        range.setEnd(codes[2].firstChild, 1);
    }).current, { start: 1, end: 3 });
    assert.deepEqual(diffSelection(['a', 'b', ''], (range, codes) => {
        range.setStart(codes[0].firstChild, 0);
        range.setEnd(codes[2], 0);
    }).current, { start: 1, end: 2 });
    assert.deepEqual(diffSelection(['first', 'second'], (range, codes) => {
        range.setStart(codes[0].firstChild, 5);
        range.setEnd(codes[1].firstChild, 3);
    }), { text: '\nsec', current: { start: 1, end: 2 } });
});
