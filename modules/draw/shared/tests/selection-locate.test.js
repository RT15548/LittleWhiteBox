import test from 'node:test';
import assert from 'node:assert/strict';
import {
    scanVisibleProjection,
    locateSelectionInSource,
    bindSelectionPlacement,
    extractSlotsWithCleanOffsets,
} from '../selection-locate.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';

test('visible projection strips comments, style/script blocks, tags, slots and decodes entities', () => {
    const raw = [
        '<!-- hidden CoT: 银发少女在雨中微笑 -->',
        '<style>.card { content: "银发少女在雨中微笑"; }</style>',
        '<script>const x = "银发少女在雨中微笑";</script>',
        '<div class="story"><p>**银发少女**在&ldquo;细雨&rdquo;中&mdash;微笑着。</p></div>',
        '[image:slot-old1]',
    ].join('\n');

    const { vis } = scanVisibleProjection(raw);
    assert.equal(vis, '银发少女在“细雨”中—微笑着。');
});

test('locates selection inside styled HTML while ignoring hidden CoT and CSS duplicates', () => {
    const raw = [
        '<!-- CoT: 她轻轻推开木门 -->',
        '<style>.hint::after{content:"她轻轻推开木门"}</style>',
        '<div class="scene"><p>夜色微凉。</p><p>她轻轻推开木门，风铃轻响。</p><p>屋里亮着暖灯。</p></div>',
    ].join('\n');

    const located = locateSelectionInSource(raw, '她轻轻推开木门');
    assert.ok(located, 'selection should be located');
    assert.ok(located.selectionStart > raw.indexOf('</style>'), 'must skip hidden CoT and <style> duplicates');
    assert.equal(raw.slice(located.insertOffset, located.insertOffset + 3), '<p>');
    assert.equal(raw.slice(located.insertOffset - 4, located.insertOffset), '</p>');
    assert.ok(!located.analysisText.includes('CoT:'), 'preceding context must exclude HTML comments');
    assert.ok(!located.analysisText.includes('.hint::after'), 'preceding context must exclude <style> content');
    assert.ok(located.analysisText.includes('夜色微凉。'));
    assert.ok(located.analysisText.includes('她轻轻推开木门'));
});

test('disambiguates repeated phrases using surrounding context anchors', () => {
    const raw = [
        '清晨，她回头笑了笑，走向书桌。',
        '午后，她回头笑了笑，撑起油纸伞走入雨巷。',
        '傍晚，她回头笑了笑，合上了窗。',
    ].join('\n');

    const located = locateSelectionInSource(raw, '她回头笑了笑', '午后，', '，撑起油纸伞');
    assert.ok(located);
    const secondLineStart = raw.indexOf('午后');
    const thirdLineStart = raw.indexOf('傍晚');
    assert.ok(located.selectionStart > secondLineStart && located.selectionStart < thirdLineStart);
    assert.equal(raw.slice(0, located.insertOffset), raw.slice(0, raw.indexOf('\n傍晚')));
});

test('inserting via insertScenePlacementsPreservingSlots appends chronologically after existing slots in the same paragraph', () => {
    const original = [
        '第一段描写月色下的长廊。',
        '[image:slot-first]',
        '第二段描写炉火旁的红茶。',
    ].join('\n');

    const located = locateSelectionInSource(original, '月色下的长廊');
    assert.ok(located);

    const bound = bindSelectionPlacement([{ scene: 'moonlit corridor', chars: [] }], located);
    assert.equal(bound.length, 1);

    const updated = insertScenePlacementsPreservingSlots(original, [{
        placement: bound[0].placement,
        content: '[image:slot-second]',
    }], { block: true });

    const firstPos = updated.indexOf('[image:slot-first]');
    const secondPos = updated.indexOf('[image:slot-second]');
    const secondParaPos = updated.indexOf('第二段描写炉火旁的红茶。');
    assert.ok(firstPos >= 0 && secondPos > firstPos && secondPos < secondParaPos,
        `expected slot-second after slot-first and before paragraph 2, got:\n${updated}`);

    // A third redraw on the same paragraph should append after slot-second as well.
    const locatedThird = locateSelectionInSource(updated, '月色下的长廊');
    assert.ok(locatedThird);
    const boundThird = bindSelectionPlacement([{ scene: 'moonlit corridor 3', chars: [] }], locatedThird);
    const updatedThird = insertScenePlacementsPreservingSlots(updated, [{
        placement: boundThird[0].placement,
        content: '[image:slot-third]',
    }], { block: true });
    assert.ok(updatedThird.indexOf('[image:slot-second]') < updatedThird.indexOf('[image:slot-third]'));
    assert.ok(updatedThird.indexOf('[image:slot-third]') < updatedThird.indexOf('第二段描写炉火旁的红茶。'));
});

test('supports selections spanning across an existing image slot marker', () => {
    const raw = '她抬起眼眸，\n[image:slot-mid]\n轻声唤出他的名字。\n下一段开始了。';
    const located = locateSelectionInSource(raw, '她抬起眼眸， 轻声唤出他的名字。');
    assert.ok(located);

    const bound = bindSelectionPlacement([{ scene: 'eye contact', chars: [] }], located);
    const updated = insertScenePlacementsPreservingSlots(raw, [{
        placement: bound[0].placement,
        content: '[image:slot-new]',
    }], { block: true });

    assert.ok(updated.indexOf('轻声唤出他的名字。') < updated.indexOf('[image:slot-new]'));
    assert.ok(updated.indexOf('[image:slot-new]') < updated.indexOf('下一段开始了。'));
});

test('bindSelectionPlacement enforces maxImages limit and rejects invalid offsets', () => {
    const raw = '一段简短的叙事正文。';
    const located = locateSelectionInSource(raw, '简短的叙事', '', '', { maxImages: 1, manual: true });
    assert.ok(located);
    assert.equal(located.manual, true);

    const bound = bindSelectionPlacement([
        { scene: 'first scene' },
        { scene: 'extra scene should be trimmed' },
    ], located);
    assert.equal(bound.length, 1);
    assert.equal(bound[0].scene, 'first scene');
    assert.equal(bound[0].placement.mode, 'source');
    assert.equal(bound[0].placement.offset, located.insertOffset);

    assert.throws(() => bindSelectionPlacement([{ scene: 'bad' }], {
        insertOffset: 999,
        sourceLength: 10,
        sourceHash: 'abc',
    }), /定位信息无效/);
});

test('extractSlotsWithCleanOffsets measures offsets excluding prior slot markers for same-floor continuity', () => {
    const text = '前文A\n[image:slot-1]\n中段B\n[image:slot-2]\n后段C';
    const slots = extractSlotsWithCleanOffsets(text);
    assert.equal(slots.length, 2);
    assert.equal(slots[0].slotId, 'slot-1');
    assert.equal(slots[0].cleanOffset, '前文A\n'.length);
    assert.equal(slots[1].slotId, 'slot-2');
    assert.equal(slots[1].cleanOffset, '前文A\n\n中段B\n'.length);
});
