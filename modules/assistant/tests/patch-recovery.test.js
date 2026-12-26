import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPatchUpdateToText } from '../../agent-core/tools/apply-patch.js';
import { MAX_READ_LINE_CHARS, MAX_READ_RETURN_CHARS, sliceLinesWithBudget } from '../shared/read-window.js';
import { formatToolResultDisplay } from '../app-src/tooling.js';
import { loadWorkspaceHostTools } from './helpers/workspace-host.js';

const path = 'local/demo.html';
const lines = ['<section id="hud">', '  <output>0</output>', '  <button>查看</button>', '</section>',
    '<section id="bag">', '  <output>0</output>', '  <button>查看</button>', '</section>'];
const html = lines.join('\r\n');
const apply = (edits, source = html) => applyPatchUpdateToText(source, edits, path).content;
const edit = (oldString, newString) => ({ oldString, newString });

// Lost source / wrong edits: a minified line, including split-boundary emoji,
// must be recoverable from the tool cursor without certifying a partial quote.
test('workspace Read resumes inside a line and then advances to the following numbered lines', async () => {
    const host = await loadWorkspaceHostTools();
    const long = JSON.stringify('甲'.repeat(MAX_READ_LINE_CHARS - 2) + '🦊' + 'b'.repeat(MAX_READ_RETURN_CHARS - 3) + '🌊结尾');
    const options = { localSources: [], onLocalSourcesUpdated(value) { options.localSources = value; } };
    await host('Write', { filePath: path, content: ['head', long, 'tail'].join('\n') }, options);
    const read = args => host('Read', { filePath: path, scope: 'local', ...args }, options);
    const head = await read();
    assert.equal(head.content, '1\thead');
    let args = { offset: head.nextOffset }, body = '';
    while (args.offset === 2) {
        const part = await read(args);
        assert.equal(part.contentFormat, 'line_fragment');
        assert.equal(part.charOffset, body.length);
        assert.ok(part.truncated && part.content.isWellFormed() && part.content.length);
        body += part.content;
        assert.ok(body.length <= long.length);
        args = formatToolResultDisplay({ toolName: 'Read', content: JSON.stringify(part) }).readNext;
    }
    assert.equal(body, long);
    const tail = await read(args);
    assert.equal(tail.content, '3\ttail');
    assert.equal(tail.nextOffset, null);
    assert.equal((await read({ offset: 2, charOffset: MAX_READ_LINE_CHARS })).ok, false);
    assert.equal((await read({ offset: 2, charOffset: long.length })).ok, false);
});

test('adjacent quoted replacements each keep their own closing and opening quote', () => {
    const a = edit('A', '"A"'), b = edit('B', '"B"');
    for (const pair of [[a, b], [b, a]]) assert.equal(apply(pair, 'AB'), '"A""B"');
});

test('a numbered Read block selects only the verified lines; a stale or clipped block never writes', () => {
    const quote = sliceLinesWithBudget(lines, 6, 7).content;
    const change = edit(quote, '  已打开');
    assert.equal(apply([change]), [...lines.slice(0, 5), '  已打开', lines[7]].join('\r\n'));
    assert.throws(() => apply([change], html.replace('id="bag">\r\n  <output>0', 'id="bag">\r\n  <output>9')), e =>
        e.patchIssue.candidates.some(c => c.content.includes('<output>9')) && e.patchIssue.editIndex === 0);
    const long = 'x'.repeat(3100);
    assert.throws(() => apply([edit(sliceLinesWithBudget([long], 1, 1).content, 'bad')], long));
    // A numeric tab can be real source text, not a Read prefix.
    assert.equal(apply([edit('1\tfoo', 'bar')], '1\tfoo'), 'bar');
    assert.throws(() => apply([edit('1\tfoo', 'bar')], 'updated\n1\tfoo'), e => e.patchIssue.code === 'missing_block_match');
});

test('the actual workspace Read receipt can be pasted unchanged, preserving Windows, Mac and mixed endings', async () => {
    const host = await loadWorkspaceHostTools();
    for (const eol of ['\r\n', '\r', '\n']) {
        const input = lines.map((line, i) => line + (i === 4 ? '\n' : i + 1 < lines.length ? eol : '')).join('');
        let sources = [];
        const options = () => ({ localSources: sources, onLocalSourcesUpdated: value => { sources = value; } });
        await host('Write', { filePath: path, content: input }, options());
        const read = await host('Read', { filePath: path, scope: 'local', offset: 5, limit: 3 }, options());
        const oldString = read.content, newString = lines.slice(4,7).join('\n').replace('查看', '打开');
        const result = await host('apply_patch', { files: [{ path, edits: [edit(oldString, newString)] }] }, options());
        assert.equal(result.phase, 'applied');
        const target = input.lastIndexOf('查看');
        assert.equal(sources.flatMap(s => s.files)[0].content, input.slice(0, target) + '打开' + input.slice(target + 2));
    }
});

test('shared context and identical requested changes merge from one original snapshot in either order', () => {
    const a = edit(lines[4], '<section id="inventory">');
    for (const id of ['bag', 'inventory']) {
        const b = edit(lines.slice(4, 7).join('\n'), [`<section id="${id}">`, lines[5], '  <button>打开背包</button>'].join('\n'));
        for (const edits of [[a, b], [b, a], [a, b, a]]) {
            assert.equal(apply(edits), [...lines.slice(0, 4), a.newString, lines[5], '  <button>打开背包</button>', lines[7]].join('\r\n'));
        }
    }
    for (const alternative of ['<section id="other">', '<section id="bag-new">']) {
        assert.throws(() => apply([a, edit(lines[4], alternative)]), e =>
            e.patchIssue.editIndex === 1 && e.patchIssue.conflictingEditIndex === 0);
    }
    assert.throws(() => apply([edit('1', '21'), edit('1', '13')], '1'), e => e.patchIssue.code === 'conflicting_patch_edits');
    assert.equal(apply([edit('a', 'a!'), edit(' b', '! b')], 'a b'), 'a!! b');
    const left = edit('first', '<b>first</b>'), right = edit('last', '<i>last</i>');
    for (const edits of [[left, right], [right, left], [right, left, right]]) {
        assert.equal(apply(edits, 'firstlast'), left.newString + right.newString);
    }
    const small = edit('a', 'a!'), wide = edit('a b', 'a! b'), adjacent = edit(' b', '-b');
    for (const order of [[small, wide, adjacent], [wide, adjacent, small]]) assert.equal(apply(order, 'a b'), 'a!-b');
    assert.equal(apply([edit('tag', 'TAG'), edit('tag\ntext', 'extra\ntag\ntext')], 'tag\ntext'), 'extra\nTAG\ntext');
    const numbered = { startLine: 6, endLine: 6, newString: 'updated' };
    assert.equal(apply([numbered, numbered]), apply([numbered]));
    assert.throws(() => apply([numbered, { ...numbered, newString: 'other' }]), e =>
        e.patchIssue.editIndex === 0 && e.patchIssue.conflictingEditIndex === 1);
});

test('competing decimal and version values never hybridize; independent Chinese copy changes compose', () => {
    for (const [value, left, right] of [['1,000', '2,000', '1,500'], ['0.5', '1.5', '0.9'], ['v1.2.3', 'v2.2.3', 'v1.2.4'], ['-2.1e+10', '-3.1e+10', '-2.1e+11']]) {
        const source = '<output>' + value + '</output>';
        const small = edit(value, left);
        for (const other of [edit(value, right), edit(source, source.replace(value, right))]) {
            for (const pair of [[small, other], [other, small]]) assert.throws(() => apply(pair, source),
                e => e.patchIssue?.code === 'conflicting_patch_edits');
        }
    }
    const source = '<button>打开背包查看物品</button>';
    const a = edit('打开背包', '关闭背包'), b = edit(source, source.replace('物品', '道具'));
    for (const pair of [[a, b], [b, a]]) assert.equal(apply(pair, source), '<button>关闭背包查看道具</button>');
});


test('ambiguous matches disclose both exact locations and nearby text for a one-step correction', () => {
    assert.throws(() => apply([edit(lines[2], 'bad')]), e => {
        const [hud, bag] = e.patchIssue.candidates;
        assert.deepEqual([hud.startLine, bag.startLine], [3, 7]);
        assert.ok(hud.content.includes('id="hud"') && bag.content.includes('id="bag"'));
        assert.equal(apply([{ startLine: bag.startLine, endLine: bag.endLine, newString: '  已打开' }]),
            [...lines.slice(0, 6), '  已打开', lines[7]].join('\r\n'));
        return true;
    });
});
