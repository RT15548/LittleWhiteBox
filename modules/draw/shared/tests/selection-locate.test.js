import assert from 'node:assert/strict';
import test from 'node:test';
import { locateSelectionInSource } from '../selection-locate.js';
import { prepareChatSceneSelection } from '../scene-selection.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';

function insertImage(original, selection, id, rules) {
    const { points, sourceHash, sourceText } = prepareChatSceneSelection(original, selection, rules).selectionSource;
    return insertScenePlacementsPreservingSlots(original, [{
        placement: { mode: 'source', offset: points[0].offset, sourceHash, sourceLength: sourceText.length },
        content: `[image:${id}]`,
    }], { block: true });
}

test('a styled paragraph is the target even when hidden comments, CSS and script repeat the selected text', () => {
    const hidden = '<!-- 她回头微笑🌧。 --><style>.hint{content:"她回头微笑🌧。"}</style><script>const line = "她回头微笑🌧。";</script>';
    const raw = `${hidden}<p title="1 > 0">她**回头**微笑&#x1F327;。\n然后走进屋里。</p><p>天亮了。</p>`;
    const selected = { selectionText: '她回头微笑🌧' };
    const updated = insertImage(raw, selected, 'html');
    assert.equal(updated.replace('[image:html]', ''), raw.replace('</p><p>天', '</p>\n\n<p>天'));
    assert.ok(updated.indexOf('[image:html]') > updated.indexOf('。</p>'));
    assert.ok(updated.indexOf('[image:html]') < updated.indexOf('<p>天亮了'));
});

test('a selection spanning a Markdown link places the image after its paragraph without changing the link', () => {
    for (const link of [
        '[蓝色窗户](https://example.invalid/window)',
        '[**蓝色窗户**](https://example.invalid/window(2) "侧面")',
    ]) {
        const paragraph = `${link}旁边站着一位客人。`;
        const raw = `门外传来敲门声。\n\n${paragraph}\n\n天亮了。`;
        assert.equal(insertImage(raw, { selectionText: '蓝色窗户旁边站着一位客人。' }, 'link'),
            raw.replace(paragraph, `${paragraph}\n[image:link]`));
        assert.equal(locateSelectionInSource(raw, { selectionText: 'example.invalid/window' }), null);
    }
    const literal = '[蓝色窗户](https://example.invalid/window)';
    const code = '\x60' + literal + '\x60';
    const raw = code + '\n\n天亮了。';
    assert.equal(insertImage(raw, { selectionText: literal }, 'code'),
        raw.replace(code, code + '\n[image:code]'));
});

test('browser text around a repeated phrase identifies the selected paragraph; a tie writes nothing', () => {
    const raw = '清晨，她回头笑了笑，走向书桌。\n午后，她回头笑了笑，撑起油纸伞。\n傍晚，她合上窗。';
    const selectionText = '她回头笑了笑';
    const updated = insertImage(raw, { selectionText, contextBefore: '书桌。午后，', contextAfter: '，撑起油纸伞。傍晚' }, 'second');
    assert.equal(updated, raw.replace('伞。\n傍晚', '伞。\n[image:second]\n傍晚'));
    assert.equal(locateSelectionInSource(raw, { selectionText }), null);
});

test('link titles do not create paragraph boundaries and escaped brackets match the rendered label', () => {
    const paragraph = 'Before [blue\\]sky](https://example.invalid/ "a<br>b") after.';
    const raw = paragraph + '\n\nNext.';
    for (const selectionText of ['Before blue', 'blue]sky after.']) {
        assert.equal(insertImage(raw, { selectionText }, 'link'), paragraph + '\n[image:link]\n\nNext.');
    }
});

test('identical literal links in HTML pre and Markdown code blocks can target their own block', () => {
    const literal = '[blue](https://example.invalid/) window';
    const html = `<pre>${literal}</pre>`;
    const markdown = `~~~md\n${literal}\n~~~`;
    const raw = `${html}\n\nOther:\n\n${markdown}\n\nNext.`;
    assert.equal(insertImage(raw, { selectionText: literal, contextAfter: `Other:${literal}Next.` }, 'first'),
        raw.replace(html, html + '\n[image:first]'));
    assert.equal(insertImage(raw, { selectionText: literal, contextBefore: `${literal}Other:`, contextAfter: 'Next.' }, 'second'),
        raw.replace(markdown, markdown + '\n[image:second]'));
});

test('a backtick in a different paragraph cannot turn a displayed link into literal code', () => {
    const tick = '\x60';
    const paragraph = '[blue](https://example.invalid/) window';
    const raw = `A ${tick}unclosed\n\n${paragraph}\n\nNew ${tick}code${tick}.`;
    assert.equal(insertImage(raw, { selectionText: 'blue window' }, 'link'),
        raw.replace(paragraph, paragraph + '\n[image:link]'));
});

test('filtered blocks cannot become a drawing target, even when their phrase also occurs in the story', () => {
    const raw = '<think>她轻轻推开木门。</think>\n<p>夜色微凉。</p><p>她轻轻推开木门，风铃轻响。</p><p>屋里亮着暖灯。</p>';
    const filtered = [{ start: '<think>', end: '</think>' }];
    const selected = { selectionText: '她轻轻推开木门', contextBefore: '夜色微凉。', contextAfter: '，风铃轻响。' };
    const located = locateSelectionInSource(raw, selected, filtered);
    assert.equal(raw.slice(located.insertOffset).startsWith('<p>屋里'), true);
    assert.equal(locateSelectionInSource(raw, { selectionText: '木门。' }, filtered), null);
    assert.equal(locateSelectionInSource(raw, { selectionText: selected.selectionText, contextAfter: '。夜色微凉。' }, filtered), null);
});

test('a selection can cross an existing image and two more drawings append after earlier images in its paragraph', () => {
    const raw = '她抬起眼眸，\n[image:slot-mid]\n轻声唤出他的名字。\n[image:slot-first]\n第二段开始。';
    const selection = { selectionText: '她抬起眼眸，轻声唤出他的名字。' };
    const once = insertImage(raw, selection, 'slot-second');
    const twice = insertImage(once, selection, 'slot-third');
    assert.equal(twice, raw.replace('[image:slot-first]', '[image:slot-first]\n[image:slot-second]\n[image:slot-third]'));
});
