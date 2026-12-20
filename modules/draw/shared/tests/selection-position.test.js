import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { DEFAULT_MESSAGE_FILTER_RULES } from '../message-filter-rules.js';
import { prepareChatSceneSelection, SCENE_SELECTION_COPY } from '../scene-selection.js';
import { insertScenePlacementsPreservingSlots } from '../scene-placement.js';
import { snapshotDisplayedSelection } from '../selection-display.js';
import { initSelectionImage, cleanupSelectionImage } from '../selection-image.js';

function select(marked) {
    const [before, selectionText, after] = marked.split('|');
    return { displayText: before + selectionText + after, selectionStart: before.length,
        selectionEnd: before.length + selectionText.length, selectionText };
}

function insert(source, selection) {
    const { selectionSource, sourceText } = prepareChatSceneSelection(source, selection, DEFAULT_MESSAGE_FILTER_RULES);
    assert.equal(sourceText, source);
    assert.equal(selectionSource.content, selection.selectionText.trim());
    assert.equal(selectionSource.points.length, 1);
    return insertScenePlacementsPreservingSlots(source, [{
        placement: { mode: 'source', offset: selectionSource.points[0].offset, sourceHash: selectionSource.sourceHash },
        content: '[image:new]',
    }], { block: true });
}

test('identical paragraphs are addressed by DOM position, even beyond the old context window', () => {
    const line = '她站在窗前。'.repeat(25);
    const source = [line, line, line, line].join('\n');
    const selection = select(`${line}\n${line}\n|她站|${line.slice(2)}\n${line}`);
    assert.equal(insert(source, selection), [line, line, line, '[image:new]', line].join('\n'));
});

test('a random replacement alone targets its own paragraph even if another contains the displayed word', () => {
    const source = '清晨，**蓝鲸**跃出水面。\n白鸽飞过天空。\n暮色将至。';
    for (const animal of ['白鸽', '一头巨大的鲸鱼', '🐬']) {
        const selection = select(`清晨，|${animal}|跃出水面。\n白鸽飞过天空。\n暮色将至。`);
        assert.equal(insert(source, selection), source.replace('\n白鸽', '\n[image:new]\n白鸽'));
    }
    assert.equal(insert('前文。\n原词\n结尾。', select('前文。\n|随机词|\n结尾。')), '前文。\n原词\n[image:new]\n结尾。');
});

test('hidden reasoning and an added display paragraph do not cancel a run of matching paragraphs', () => {
    const opening = '开头。', hidden = '<think>思考中。</think>', room = '她走进海边的小屋。', flower = '看见一朵白花。';
    const extra = '好感度 +10', ending = '尾声。';
    for (const [raw, shown] of [
        [[opening, hidden, room, flower, ending], [opening, room, flower, extra, ending]],
        [[opening, hidden, room, flower, ending], [opening, room, flower, ending, extra]],
        [[opening, room, flower, hidden, ending], [opening, extra, room, flower, ending]],
        [[opening, hidden, room, flower, ending], [opening, room, flower, extra, '心情：晴', ending]],
    ]) {
        const source = raw.join('\n'), display = shown.join('\n');
        for (const [text, paragraph] of [['白花', flower], ['小屋', room], ['小屋。\n看见一朵白花', flower]]) {
            const selection = select(display.replace(text, `|${text}|`));
            assert.equal(insert(source, selection), source.replace(paragraph, `${paragraph}\n[image:new]`));
        }
        assert.throws(() => insert(source, select(display.replace(extra, `|${extra}|`))), { message: SCENE_SELECTION_COPY.unaligned });
    }
});

test('moving a hidden line and an inserted line independently preserves all four story targets', () => {
    const story = ['开头。', '她走进海边的小屋。', '看见一朵白花。', '尾声。'];
    for (let hidden = 0; hidden <= story.length; hidden++) {
        const source = story.toSpliced(hidden, 0, '<think>思考中。</think>').join('\n');
        for (let added = 0; added <= story.length; added++) {
            const display = story.toSpliced(added, 0, '好感度 +10').join('\n');
            for (const paragraph of story) {
                const word = paragraph.slice(-3, -1);
                const selection = select(display.replace(word, `|${word}|`));
                assert.equal(insert(source, selection), source.replace(paragraph, `${paragraph}\n[image:new]`));
            }
            const panel = select(display.replace('好感度', '|好感度|'));
            assert.throws(() => insert(source, panel), error => [SCENE_SELECTION_COPY.protected, SCENE_SELECTION_COPY.unaligned].includes(error.message));
        }
    }
});

test('a repeated paragraph run cannot be assigned to either copy after display edits', () => {
    const pair = '小屋。\n白花。';
    const source = `开头。\n${pair}\n${pair}\n尾声。`;
    for (const display of ['开头。\n好感度。\n小屋。\n|白花|。\n提示栏。\n尾声。', '开头。\n小屋。\n|白花|。\n尾声。']) {
        assert.throws(() => insert(source, select(display)), { message: SCENE_SELECTION_COPY.unaligned });
    }
});

test('two neighbouring replacements keep their paragraph positions between unchanged paragraphs', () => {
    const source = '开头。\n蓝鲸。\n白鸽。\n尾声。';
    for (const last of ['狐狸', '蓝鲸']) {
        const first = select(`开头。\n|白鸽|。\n${last}。\n尾声。`);
        const second = select(`开头。\n白鸽。\n|${last}|。\n尾声。`);
        const both = select(`开头。\n|白鸽。\n${last}|。\n尾声。`);
        for (const prefix of ['', '<think>略去。</think>\n']) {
            assert.equal(insert(prefix + source, first), prefix + source.replace('蓝鲸。', '蓝鲸。\n[image:new]'));
            for (const selection of [second, both]) {
                assert.equal(insert(prefix + source, selection), prefix + source.replace('白鸽。', '白鸽。\n[image:new]'));
            }
        }
    }
});

test('a shifted match alone cannot assign an unanchored rewrite to another paragraph', () => {
    for (const marked of ['|白鸽|。\n狐狸。', '白鸽。\n|蓝鲸|。']) {
        assert.throws(() => insert('蓝鲸。\n白鸽。', select(marked)), { message: SCENE_SELECTION_COPY.unaligned });
    }
});

test('a rendered status merged into a neighbouring line cannot borrow its insertion point', () => {
    for (const keep of [false, true]) {
        const rules = [{ start: '<status>', end: '</status>', keep }];
        for (const source of ['清晨。\n<status>HP:90</status>\n夜晚。', '清晨。<status></status>\n夜晚。',
            '清晨。\n<status></status>\n夜晚。', '清晨。\n<status>HP:90</status>夜晚。']) {
            for (const marked of ['清晨。|生命充沛|\n夜晚。', '清晨。\n|生命充沛|夜晚。']) {
                assert.throws(() => prepareChatSceneSelection(source, select(marked), rules), { message: SCENE_SELECTION_COPY.protected });
            }
        }
    }
    assert.throws(() => insert('清晨。\n<status></status>\n夜晚。', select('清晨|生命充沛|\n夜晚。')),
        { message: SCENE_SELECTION_COPY.protected });
    const source = '清晨。\n<status>HP:90</status>';
    for (const marked of ['清晨。|生命充沛|', '清晨|生命充沛|', '清早。|生命充沛|']) {
        assert.throws(() => insert(source, select(marked)), { message: SCENE_SELECTION_COPY.protected });
    }
    assert.equal(insert(source, select('|清晨。|生命充沛')), '清晨。\n[image:new]\n<status>HP:90</status>');
    assert.equal(insert('她看见蓝鲸。\n<status>HP:90</status>', select('她看见|白鸽|。')), '她看见蓝鲸。\n[image:new]\n<status>HP:90</status>');
});

test('deletions, added words, cross-paragraph selections and existing slots keep raw placement order', () => {
    const source = '<think>只在原文中。</think>\n开头。\n[image:mid]\n她悄悄推开木门，风吹过。\n[image:old]\n尾声。';
    const expected = source.replace('[image:old]', '[image:old]\n[image:new]');
    for (const marked of ['开头。\n|她推开木门|，风吹过。\n尾声。', '开头。\n她悄悄推开|深蓝色的|木门，风吹过。\n尾声。',
        '|开头。\n她推开铁门|，风吹过。\n尾声。', '开头。\n|她推开铁门，风吹过。\n|尾声。']) {
        assert.equal(insert(source, select(marked)), expected);
    }
});

test('a changed selection in HTML respects visible offsets, entities and the enclosing paragraph', () => {
    const source = '<p>夜色&#x1F303;，她抬头看星星。\n然后回家。</p><p>后文。</p>';
    const selection = select('夜色🌃，她抬头看|明月|。\n然后回家。\n后文。');
    assert.equal(insert(source, selection), source.replace('</p><p>', '</p>\n[image:new]\n<p>'));
});

test('added paragraphs, ambiguous copies and unsupported rewrites never fall back to a matching word', () => {
    for (const [source, marked] of [
        ['开篇。\n后文提到白鸽。', '开篇。\n|白鸽|\n后文提到白鸽。'],
        ['同一句。\n同一句。\n尾声。', '|同一句|。\n尾声。'],
        ['开头。\n原段一。\n原段二。\n后文。', '开头。\n|未知|。\n后文。'],
        ['清晨。\n树梢。', '|夜晚|。\n月亮。'],
        ['原来的话。', '|翻译|的结果。'],
        ['开场。\n她的头发。\n尾声。', '开场。\n无关内容。\n|全新的内容|。\n尾声。'],
        ['第一段原始内容。\n第二段原始内容。', '|什么都没有|。\n完全不同的内容。'],
    ]) assert.throws(() => insert(source, select(marked)), { message: SCENE_SELECTION_COPY.unaligned });
});

test('status, keep rules, stale coordinates and a changed source each stop before planning', () => {
    const source = '白鸽飞过。\n<status>当前动物：蓝鲸</status>\n后文。';
    for (const keep of [true, false]) {
        const rules = [{ start: '<status>', end: '</status>', keep }];
        for (const marked of ['白鸽飞过。\n当前动物：|白鸽|\n后文。', '白鸽飞过。\n|美化面板|\n后文。', '|白鸽飞过。\n后文|。']) {
            assert.throws(() => prepareChatSceneSelection(source, select(marked), rules), { message: SCENE_SELECTION_COPY.protected });
        }
    }
    const selection = select('|白鸽|飞过。\n后文。');
    for (const bad of [{ selectionStart: -1 }, { selectionStart: 2 }, { selectionEnd: undefined }, { displayText: '蓝鲸飞过。' }]) {
        assert.throws(() => insert(source, { ...selection, ...bad }), { message: SCENE_SELECTION_COPY.displayChanged });
    }
    assert.throws(() => insert(source, { ...selection, expectedSourceText: '旧版' }), { message: SCENE_SELECTION_COPY.sourceChanged });
});

test('the DOM snapshot accepts element boundaries and excludes hidden text and image controls', () => {
    const { document } = parseHTML('<html><body><div class="mes_text"><p>开篇。</p><span hidden>隐藏</span><span style="display:none">隐藏</span><p>她<b>举起</b></p><div class="xb-nd-img">重新生成</div><p>雨伞。<br>后文。</p></div></body></html>');
    const root = document.querySelector('.mes_text');
    const range = { commonAncestorContainer: root, startContainer: root, startOffset: 3,
        endContainer: root.lastChild.firstChild, endOffset: 2 };
    const selection = snapshotDisplayedSelection(root, range, '她举起\n重新生成\n雨伞');
    assert.doesNotMatch(selection.displayText, /隐藏|重新生成/);
    assert.equal(selection.selectionText.replace(/\s/g, ''), '她举起雨伞');
    assert.equal(insert('开篇。\n她举起\n[image:old]\n花伞。\n后文。', selection), '开篇。\n她举起\n[image:old]\n花伞。\n[image:new]\n后文。');
    root.remove();
    assert.equal(snapshotDisplayedSelection(root, range, '她举起雨伞'), null);
});

test('the button reads current displayed text only on click and keeps the selected range after focus loss', async t => {
    const { window, document } = parseHTML('<html><head></head><body><div class="mes" mesid="0"><div class="mes_text"><p>开篇。</p><p>她看见<b>白鸽</b>。</p><p>白鸽飞过。</p></div></div></body></html>');
    const prior = { window: globalThis.window, document: globalThis.document, Element: globalThis.Element };
    Object.assign(globalThis, { window, document, Element: window.Element });
    t.after(() => { cleanupSelectionImage(); Object.assign(globalThis, prior); });
    const source = '开篇。\n她看见蓝鲸。\n白鸽飞过。';
    const ctx = { chat: [{ mes: source }], chatId: 'chat' };
    const node = document.querySelector('b').firstChild;
    const range = { commonAncestorContainer: node, startContainer: node, endContainer: node, startOffset: 0, endOffset: 2,
        cloneRange() { return { ...this }; }, getBoundingClientRect: () => ({ left: 10, right: 20, top: 80, bottom: 90, width: 10, height: 10 }) };
    const requests = [];
    let styleReads = 0;
    Object.assign(window, {
        getSelection: () => ({ rangeCount: 1, getRangeAt: () => range, toString: () => '白鸽' }),
        getComputedStyle: element => { styleReads++; return element.style; },
        matchMedia: () => ({ matches: false }), SillyTavern: { getContext: () => ctx },
        xiaobaixDraw: { getStatus: () => ({ ready: true }), generateSelectionImage: input => { requests.push(input); return { aborted: true }; } },
    });
    initSelectionImage();
    document.dispatchEvent(new window.Event('mouseup'));
    assert.equal(styleReads, 0);
    window.getSelection = () => null;
    document.querySelector('p').textContent = '晨曦。';
    document.querySelector('#xb-selection-image-btn').click();
    await Promise.resolve();
    assert.equal(requests.length, 1);
    assert.equal(requests[0].expectedSourceText, source);
    assert.match(requests[0].displayText, /晨曦/);
    assert.equal(requests[0].selectionText, '白鸽');
    assert.equal(insert(source, requests[0]), source.replace('\n白鸽', '\n[image:new]\n白鸽'));
});
