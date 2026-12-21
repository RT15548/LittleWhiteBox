import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createAmbience, storeSound } from '../studio/ambience.js';

const a = { roleId: 'a', speaker: '兰' }, b = { roleId: 'b', speaker: '明' };
const loop = (assetId, actor, durationMs = 0) => ({ kind: 'loop', cue: 'asset', assetId, durationMs, ...actor });

// Record start/stop and gain envelopes separately from UI state. A muted
// indicator alone cannot tell us whether a source has actually stopped.
async function scene(t, rows) {
    const sources = [];
    const context = {
        currentTime: 0, state: 'running', destination: {},
        async resume() { this.state = 'running'; },
        async suspend() { this.state = 'suspended'; },
        async close() { this.state = 'closed'; },
        async decodeAudioData(bytes) {
            const samples = new Float32Array(800);
            return { id: new TextDecoder().decode(bytes), numberOfChannels: 1, duration: 8, length: samples.length,
                sampleRate: 100, getChannelData: () => samples };
        },
        createBufferSource() {
            return {
                connect(node) { this.ramps = node.gain.ramps; return node; },
                disconnect() { this.disconnected = true; },
                start(time, offset) { this.offset = offset; sources.push(this); },
                stop(time) { this.stopped = time; },
            };
        },
        createGain() {
            return {
                connect() {}, disconnect() {},
                gain: {
                    ramps: [], cancelScheduledValues() {}, setValueAtTime() {},
                    linearRampToValueAtTime(value, time) { this.ramps.push([value, time]); },
                },
            };
        },
    };
    const old = globalThis.AudioContext;
    globalThis.AudioContext = function () { return context; };
    const studio = { ambience: { enabled: true, volume: .5 } };
    const manager = createAmbience({
        characters: () => [a, b].map(r => ({ id: r.roleId, name: r.speaker })),
        getConfig: () => ({ studio }),
        preferences: async patch => Object.assign(studio, patch),
        notify: assert.fail,
    });
    t.after(() => {
        manager.dispose();
        if (old) globalThis.AudioContext = old;
        else delete globalThis.AudioContext;
    });
    for (const { assetId, roleId, speaker } of rows.flatMap(row => row.sounds || [])) {
        if (assetId) await storeSound({ id: assetId, name: assetId, roleId, speaker }, new Blob([assetId]));
    }
    const state = { rows: rows.map(row => ({ text: '你好。', ...row })), index: 0 };
    const audio = { currentTime: 0, duration: 10 };
    const sync = status => { state.status = status; manager.sync(state, audio); };
    async function play(index, seconds = 0) {
        state.index = index;
        audio.currentTime = seconds;
        sync('sending');
        await manager.ready();
        sync('playing');
    }
    return { manager, context, audio, sync, play, started: id => sources.filter(src => src.buffer.id === id) };
}

test('speech stops only the speaker loop and re-enters from its start, ignoring delayed end callbacks', async t => {
    const { manager, context, sync, play, started } = await scene(t, [
        { sounds: [loop('rain'), loop('a', a), loop('b', b)] },
        { ...a, sounds: [{ ...loop('knock', a, 500), kind: 'once' }] }, a,
    ]);
    await play(0);
    const [first] = started('a');
    context.currentTime = 1;
    await play(1, .09);
    assert.deepEqual(first.ramps.at(-1), [0, 1.1]);
    assert.equal(first.stopped, 1.1);
    assert.equal(started('knock')[0].offset, 0);
    assert.equal(started('knock')[0].stopped, 1.5);
    assert.equal(started('b')[0].stopped, undefined);
    assert.equal(started('rain')[0].stopped, undefined);
    sync('paused');
    manager.trackVolume('role:a', .6);
    assert.equal(context.state, 'suspended');
    sync('playing');
    await play(2);
    assert.equal(started('a').length, 1);
    context.currentTime = 4;
    sync('waiting');
    const [, second] = started('a');
    assert.equal(second.offset, 0);
    assert.deepEqual(second.ramps, [[.3, 4.75]]);
    first.onended();
    assert.ok(first.disconnected);
    assert.equal(manager.state.live.find(r => r.id === 'role:a').muted, false);
    sync('ended');
    assert.equal(started('a').length, 2);
    sync('idle');
    assert.equal(second.stopped, 4.05);
    assert.deepEqual(manager.state.live, []);
});

test('a chorus holds both sources until speech ends without extending an expired timer', async t => {
    const { manager, context, play, sync, started } = await scene(t, [
        { parts: [a, b], sounds: [loop('a', a, 2000), loop('b', b, 4000)] },
    ]);
    await play(0);
    assert.ok(manager.state.live.every(r => r.muted));
    assert.equal(started('a').length + started('b').length, 0);
    context.currentTime = 3;
    sync('ended');
    assert.equal(started('a').length, 0);
    assert.equal(started('b')[0].stopped, 4);
    assert.deepEqual(manager.state.live.map(r => r.id), ['role:b']);
});

test('replacing, stopping and cancelling a held track cannot resurrect the discarded clip', async t => {
    const { manager, play, sync, started } = await scene(t, [
        { ...a, sounds: [loop('a', a)] }, { ...a, sounds: [loop('a-new', a)] },
        { ...a, sounds: [{ ...a, cue: 'stop', kind: 'stop' }] },
    ]);
    await play(0);
    await play(1);
    assert.equal(manager.state.live[0].assetId, 'a-new');
    await play(2);
    sync('ended');
    assert.equal(started('a').length + started('a-new').length, 0);
    await play(0);
    manager.stopTrack('role:a');
    sync('waiting');
    assert.equal(started('a').length, 0);
    assert.equal(manager.state.live.length, 0);
});

test('seeking while paused updates a held deadline before it can return', async t => {
    const { manager, audio, play, sync, started } = await scene(t, [{ ...a, sounds: [loop('a', a, 1200)] }]);
    await play(0);
    sync('paused');
    audio.currentTime = 5;
    manager.position();
    sync('playing');
    sync('ended');
    assert.equal(started('a').length, 0);
    assert.equal(manager.state.live.length, 0);
});

test('scene permission changes revoke in-flight and held role loops without duplicating effects or manual choices', async t => {
    const vocal = { ...loop('vocal', a), vocalScene: 'intimate', cue: 'panting' };
    const { manager, play, sync, started } = await scene(t, [
        { sounds: [vocal, { ...loop('step'), kind: 'once' }, { ...loop('authored', b), authored: true, cue: 'moan' }] },
        a,
    ]);
    const toggle = async intimateAmbience => {
        await manager.configure({ intimateAmbience });
        await manager.ready();
    };
    await play(0);
    assert.equal(started('vocal').length, 0);
    await toggle(true);
    assert.equal(started('vocal').length, 1);
    await toggle(false);
    assert.equal(started('vocal')[0].stopped, .05);
    await toggle(true);
    assert.equal(started('vocal').length, 2);
    assert.equal(started('step').length, 1);
    assert.equal(started('authored').length, 1);
    await play(1);
    sync('paused');
    await toggle(false);
    assert.deepEqual(manager.state.live.map(r => r.assetId), ['step', 'authored']);
    sync('playing');
    await manager.ready();
    sync('ended');
    assert.equal(started('vocal').length, 2);
    await toggle(true);
    assert.equal(started('vocal').length, 3);
    await toggle(false);
    assert.equal(manager.state.live.some(r => r.assetId === 'vocal'), false);
});
