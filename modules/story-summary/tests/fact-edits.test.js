import assert from 'node:assert/strict';
import test from 'node:test';
import { applySummarySectionEdit } from '../data/section-edits.js';

test('saving several new facts assigns distinct identities and preserves existing facts metadata', () => {
    const retained = { id: 'f-12', s: '甲', p: '职业', o: '医生', since: 2, _addedAt: 3, _isState: true };
    const removed = { id: 'f-20', s: '乙', p: '职业', o: '教师', since: 4, _addedAt: 5 };
    const existing = [retained, removed];
    const snapshot = structuredClone(existing);
    const edited = [
        { id: retained.id, s: '甲', p: '职业', o: '船医' },
        ...['丙', '丁', '戊'].map(s => ({ s, p: '职业', o: '水手' })),
    ];
    const store = {};
    const saved = applySummarySectionEdit('facts', existing, edited, existing, store, 30);
    assert.deepEqual(saved[0], { ...retained, o: '船医' });
    assert.equal(new Set(saved.map(f => f.id)).size, saved.length);
    assert.ok(saved.every(f => f.id && f.id !== removed.id));
    assert.ok(saved.slice(1).every(f => f.since === 30 && f._addedAt === 30));
    const content = ({ s, p, o }) => ({ s, p, o });
    assert.deepEqual(saved.map(content), edited.map(content));
    assert.deepEqual(existing, snapshot);
    assert.deepEqual(applySummarySectionEdit('facts', saved, saved, saved, store, 40), saved);
});

test('new facts receive data-layer identities rather than trusting editor-supplied identities', () => {
    const existing = [{ id: 'f-7', s: '甲', p: '位置', o: '船上' }];
    const incoming = ['乙', '丙', '丁'].map(s => ({ id: 'f-7', s, p: '位置', o: '船上' }));
    const saved = applySummarySectionEdit('facts', [], incoming, existing, {}, 4).slice(1);
    assert.equal(new Set(saved.map(f => f.id)).size, incoming.length);
    assert.ok(saved.every(f => f.id !== existing[0].id));
});

test('old fact forms cannot replace a different record reusing the same labels', () => {
    const prior = { id: 'f-4', s: '甲', p: '位置', o: '船上' };
    const replacement = { ...prior, id: 'f-5', o: '新站台' };
    assert.throws(() => applySummarySectionEdit('facts', [prior], [{ ...prior, o: '编辑' }], [replacement]),
        { code: 'summary_record_removed' });
    assert.deepEqual(applySummarySectionEdit('facts', [prior], [], [replacement]), [replacement]);
});

test('the final fact list rejects new collisions but an imported duplicate cannot block unrelated edits', () => {
    const first = { id: 'f-1', s: '甲', p: '职业', o: '医生' };
    const second = { ...first, id: 'f-2', o: '船医' };
    const third = { ...first, id: 'f-3', p: '姓名', o: '甲' };
    const current = [first, second, third];
    const updated = { ...third, o: '小甲' };
    assert.deepEqual(applySummarySectionEdit('facts', [third], [updated], current), [first, second, updated]);
    assert.throws(() => applySummarySectionEdit('facts', [third], [{ ...third, p: first.p }], current),
        { code: 'summary_duplicate_fact' });
});
