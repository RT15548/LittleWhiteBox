import assert from 'node:assert/strict';
import test from 'node:test';
import { gapCharacters } from '../studio/pacing.js';
import { digest, historyKey, sourceKey, speechIdentity, speechSource } from '../studio/script.js';

test('deleting an earlier floor preserves paid recordings without sharing identical imported messages', () => {
    const message = { mes: '你好', send_date: 123 };
    const key = (chat, messageId) => sourceKey({ chatId: 'a', chat, messageId, message: chat[messageId] });
    assert.equal(key([{}, message], 1), key([{ ...message }], 0));
    const twins = [message, { ...message }];
    assert.notEqual(key(twins, 0), key(twins, 1));
});

// Deterministic generated cases: include the seed in assertions so a failed case
// can be replayed without depending on a global random sequence or the clock.
function generator(seed) {
    let value = seed;
    return limit => {
        value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
        return Math.floor(value * limit / 0x100000000);
    };
}

const symbols = ['甲', '𠀀', '𠮷', '𝟡', 'ふ', '한', 'a', 'e\u0301', '。', '🌙', '🎧', '４', '  ', '—'];

function plainText(pick) {
    return Array.from({ length: 4 + pick(12) }, () => symbols[pick(symbols.length)]).join('');
}

test('same message object follows edits, swipe, card, group, chat, floor and send date without cross-key reuse', () => {
    for (let seed = 1; seed <= 96; seed++) {
        const pick = generator(seed);
        const mes = '开场。' + plainText(pick) + '\n“' + plainText(pick) + '”';
        const message = { mes, swipe_id: pick(4), send_date: 1000 + seed };
        const scope = { chatId: '会话-' + seed, characterId: pick(5), groupId: pick(4), messageId: pick(200), message };
        const ids = () => [scope.chatId, null, scope.groupId, scope.messageId, message.swipe_id, message.send_date];
        const check = () => {
            const expected = digest([...ids(), speechIdentity(message.mes)]);
            assert.equal(sourceKey(scope), expected, 'cold, seed=' + seed);
            assert.equal(sourceKey({ ...scope }), expected, 'warm, seed=' + seed);
            // Explicit keys are used by old Draw migration and cannot poison the main lookup.
            assert.equal(sourceKey(scope, '原文'), digest([...ids(), '原文']));
            assert.equal(sourceKey(scope), expected, 'after explicit lookup, seed=' + seed);
            return expected;
        };
        const key = check(), history = historyKey(scope);
        for (const [target, field, value] of [
            [message, 'mes', '末' + mes.slice(1)], [message, 'swipe_id', message.swipe_id + 1],
            [message, 'send_date', message.send_date + 1], [scope, 'messageId', scope.messageId + 1],
            [scope, 'characterId', scope.characterId + 1], [scope, 'groupId', scope.groupId + 1],
            [scope, 'chatId', '其他会话-' + seed],
        ]) {
            const before = target[field];
            target[field] = value;
            assert.equal(check() !== key, field !== 'characterId', field + ', seed=' + seed);
            assert.equal(historyKey(scope) !== history, ['chatId', 'groupId'].includes(field));
            target[field] = before;
            assert.equal(check(), key, 'restore ' + field + ', seed=' + seed);
        }
    }
});

// 角色列表重排不能丢录音，不同卡也不能串用同名聊天的录音（丢数据、计费）。
test('a card owns its history across roster changes, not the old index', () => {
    const card = { avatar: 'one.png' }, other = { avatar: 'two.png' };
    const scope = { characters: [card, other], characterId: 0, chatId: '同名会话', messageId: 0, message: { mes: '你好' } };
    const reordered = { ...scope, characters: [other, card], characterId: 1 };
    for (const key of [historyKey, sourceKey]) {
        assert.equal(key(scope), key(reordered));
        assert.notEqual(key(scope), key({ ...reordered, characterId: 0 }));
    }
});

test('Draw insertion, replacement and removal preserve both a hot message key and projected gap offsets', () => {
    for (let seed = 1; seed <= 96; seed++) {
        const pick = generator(seed);
        const gap = '桥' + plainText(pick) + '段';
        const mes = '问。\n' + gap + '\n答。';
        const scope = { chatId: seed, messageId: 4, message: { mes } };
        const key = sourceKey(scope);
        const before = { end: mes.indexOf('桥') }, next = { start: mes.indexOf('答') };
        const expected = gapCharacters(mes, before, next);
        for (const id of ['slot-draw-' + seed, 'Replaced_' + pick(20), '']) {
            const marker = id ? '[image:' + id + ']' : '';
            scope.message.mes = id ? '问。\n' + marker + '\n桥' + marker + gap.slice(1) + '\n答。' : mes;
            const text = speechSource(scope.message.mes);
            assert.equal(text, mes);
            assert.equal(sourceKey(scope), key, 'Draw change, seed=' + seed);
            assert.equal(gapCharacters(text, before, next), expected);
        }
        scope.message.mes = mes.replace('桥', '！');
        assert.notEqual(sourceKey(scope), key);
        assert.equal(gapCharacters(scope.message.mes, before, next), expected - 1, 'same length edit, seed=' + seed);
        assert.equal(gapCharacters(mes, before, next), expected);
    }
});

// Counterexample for the prior UTF-16 code-unit loop: both halves of 𠀀
// were tested separately, so the only visible Chinese letter was missed.
test('supplementary letters and digits count once, pictographs do not count', () => {
    for (const [text, count] of [['𠀀', 1], ['𠮷𝟡', 2], ['🌙', 0], ['甲🎧𠀀ち한e\u0301𝟡', 6]]) {
        const source = '问' + text + '答';
        assert.equal(gapCharacters(source, { end: 1 }, { start: source.length - 1 }, []), count);
    }
});

test('out-of-order seeks in one long paragraph preserve UTF-16 boundaries around hidden spans', () => {
    for (let seed = 1; seed <= 16; seed++) {
        const pick = generator(seed);
        let source = '';
        const visible = [];
        for (let i = 0; i < 128; i++) {
            for (const symbol of plainText(pick)) {
                if (/[\p{L}\p{N}]/u.test(symbol)) visible.push(source.length);
                source += symbol;
            }
            source += '<think>𠀀</think>';
        }
        // Include arbitrary code-unit cuts: a letter belongs to the interval
        // containing its first code unit, as in the previous prefix index.
        for (let j = 0; j < 32; j++) {
            const a = pick(source.length + 2) - 1, b = pick(source.length + 2);
            const end = Math.min(a, b), start = Math.max(a, b);
            const expected = visible.filter(i => end <= i && i < start).length;
            assert.equal(gapCharacters(source, { end }, { start }, []), expected, JSON.stringify({ seed, end, start }));
        }
    }
});

test('generated gap counts agree with visible code points after changing skip rules, offsets and floors', () => {
    const visible = text => Array.from(text).filter(symbol => /[\p{L}\p{N}]/u.test(symbol)).length;
    for (let seed = 1; seed <= 96; seed++) {
        const pick = generator(seed);
        let source = '🎧开场';
        const intervals = [];
        for (let i = 0; i < 9; i++) {
            const left = plainText(pick), a = '甲' + plainText(pick), b = '乙𠀀' + plainText(pick);
            const right = plainText(pick);
            const start = source.length;
            source += left + '<x>' + a + '</x><think>隐藏𠀀</think>\n<y>' + b + '</y>[换气]' + right;
            intervals.push({ start, end: source.length, left, a, b, right });
        }
        const rules = [{ start: '<x>', end: '</x>' }];
        for (const excluded of ['x', 'y', '', 'x']) {
            // Mutate the same array and rule object in place, like a settings editor.
            if (!excluded) rules.length = 0;
            else {
                rules[0] ??= {};
                Object.assign(rules[0], { start: '<' + excluded + '>', end: '</' + excluded + '>' });
            }
            const counts = intervals.map(({ left, a, b, right }) =>
                visible(left + (excluded === 'x' ? '' : a) + (excluded === 'y' ? '' : b) + right));
            for (let j = 0; j < 12; j++) {
                const first = pick(intervals.length), last = first + pick(intervals.length - first);
                const previous = { end: intervals[first].start }, next = { start: intervals[last].end };
                const expected = counts.slice(first, last + 1).reduce((sum, count) => sum + count, 0);
                assert.equal(gapCharacters(source, previous, next, rules), expected, JSON.stringify({ seed, first, last, excluded }));
                assert.equal(gapCharacters(source, { end: next.start }, { start: previous.end }, rules), 0);
            }
        }
    }
});
