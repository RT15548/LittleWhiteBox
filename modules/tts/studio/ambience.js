import { soundLibrary } from './sound-library.js';
import { lineEvents, loopBuffer, prepareEffect, previousLoops, smoothLoop, speaking, trackFor } from './sound-timeline.js';
import { encodeWav } from './recordings/export.js';
export { registerSoundSource, soundSources, storeSound } from './sound-library.js';
export { cues } from './sound-presets.js';
export { speaking, smoothLoop } from './sound-timeline.js';

// Compatibility projection for v1 single-background drafts.
export function sceneAt(state, manual) {
    if (!state?.rows?.length || !['playing', 'sending', 'waiting'].includes(state.status)) return null;
    let scene = manual;
    for (let i = state.index; !scene && i >= 0; i--) scene = state.rows[i]?.ambience;
    return scene && scene.cue !== 'stop' ? scene : null;
}

export function createAmbience(options) {
    const { preferences, getConfig, notify, open } = options;
    const prefs = () => getConfig()?.studio?.ambience || {};
    const library = soundLibrary({ ...options, prefs });
    const listeners = new Set(), tracks = new Map(), pins = new Map(), buffers = new Map();
    const levels = new Map(), failed = new Set();
    let context, active, media, plan, timer, ticker, level, disposed, message = '', sequence = 0;
    const volume = () => level ?? prefs().volume ?? .22;
    const emit = () => listeners.forEach(fn => fn());
    const fade = () => Math.max(.5, Math.min(1, +prefs().crossfade || .75));
    function unlock() {
        if (disposed || !globalThis.AudioContext) return;
        context ??= new AudioContext();
        if (context.state === 'suspended') context.resume().catch(error => notify(error.message, true));
    }
    function report(e) {
        if (disposed || e.name === 'AbortError') return;
        message = e.message;
        if (!failed.has(message)) { failed.add(message); notify('环境音 · ' + message, true); }
        emit();
    }
    function ramp(node, value, seconds) {
        const gain = node.gain, now = context.currentTime;
        const current = gain.value;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(current, now);
        gain.linearRampToValueAtTime(value, now + seconds);
    }
    // A role track can outlive its Web Audio source. During its owner's
    // dialogue keep just the decoded clip, level and original time limit.
    function silence(entry, duration) {
        if (!entry.src) return;
        const now = context.currentTime;
        const until = Math.min(now + duration, entry.endsAt ?? Infinity);
        ramp(entry.gain, 0, Math.max(0, until - now));
        entry.src.stop(context.state === 'suspended' ? now : Math.max(now, until));
        entry.src = entry.gain = null;
    }
    function retire(key, duration = fade()) {
        const entry = tracks.get(key);
        if (!entry) return;
        tracks.delete(key);
        silence(entry, duration);
    }
    function startSource(key, entry, target) {
        const { buffer, start } = entry.clip;
        const src = context.createBufferSource(), gain = context.createGain();
        src.buffer = buffer;
        src.loop = entry.loop;
        src.loopStart = start;
        src.connect(gain).connect(context.destination);
        src.onended = () => {
            src.disconnect();
            gain.disconnect();
            // The fade may finish after a new source has taken this slot.
            if (tracks.get(key)?.src === src) { tracks.delete(key); emit(); }
        };
        gain.gain.value = 0;
        ramp(gain, target, entry.loop ? fade() : .005);
        const offset = entry.offset + (entry.loop ? entry.meta.phase || 0 : 0);
        const pos = offset >= buffer.duration ? start + (offset - start) % (buffer.duration - start) : offset;
        src.start(context.currentTime, Math.max(0, pos));
        if (entry.endsAt) src.stop(entry.endsAt);
        entry.src = src;
        entry.gain = gain;
    }
    function mix() {
        if (active?.status === 'paused' || active?.status === 'blocked') return emit();
        const row = active?.rows?.[active.index];
        for (const [key, entry] of tracks) {
            if (!library.allowed(entry.event, entry.meta)) { retire(key, .05); continue; }
            if (entry.endsAt <= context.currentTime) { retire(key, 0); continue; }
            const sameTurn = active.status === 'sending' && entry.muted;
            const actor = entry.event.roleId || entry.event.speaker ? entry.event : entry.meta;
            entry.muted = entry.loop && (active.status === 'playing' || sameTurn) && speaking(actor, row);
            if (entry.muted) {
                silence(entry, .1);
                entry.offset = 0;
                continue;
            }
            // A latch or knock must cut through the fading bed and dialogue.
            // Keep both the master mute and each effect's own trim effective.
            const master = entry.loop ? volume() : Math.min(1, volume() * 1.7);
            const target = master * (levels.get(key) ?? entry.event.volume ?? 1);
            if (!entry.src) startSource(key, entry, target);
            else if (target !== entry.target) ramp(entry.gain, target, .2);
            entry.target = target;
        }
        emit();
    }
    function stop() {
        clearInterval(ticker);
        plan?.controller.abort();
        plan = null;
        for (const key of tracks.keys()) retire(key, .05);
        message = '';
        emit();
    }
    async function decode(meta, loop, signal) {
        const cacheKey = [meta.id, meta.updated, loop, prefs().loopSeconds, fade()].join('/');
        if (buffers.has(cacheKey)) return buffers.get(cacheKey);
        const clip = await library.read(meta.id, signal);
        signal.throwIfAborted();
        if (!clip) throw new Error('音效已删除');
        let decoded = await context.decodeAudioData(await clip.arrayBuffer());
        signal.throwIfAborted();
        if (!loop && meta.source === 'freesound') decoded = prepareEffect(context, decoded);
        const audio = loop && meta.model ? loopBuffer(context, decoded, prefs().loopSeconds, fade()) :
            { buffer: decoded, start: loop ? smoothLoop(decoded, fade()) : 0 };
        // Bound retained decoded samples even when the library contains long files.
        buffers.set(cacheKey, audio);
        let bytes = 0;
        for (const [id, item] of [...buffers].reverse()) {
            bytes += item.buffer.length * item.buffer.numberOfChannels * 4;
            if (bytes > 32 * 1024 * 1024) buffers.delete(id);
        }
        return audio;
    }
    function launch(event, clip, elapsed = 0) {
        if (!clip || !library.available(clip.meta) || !library.allowed(event, clip.meta)) return;
        const once = event.kind === 'once';
        // Preserve a door knock's attack when a polling tick is slightly late.
        if (once && elapsed < .12) elapsed = 0;
        const key = once ? 'effect:' + (++sequence) : event.track;
        if (!once && pins.has(key) && !event.manual) return;
        const limit = event.durationMs > 0 ? event.durationMs / 1000 : Infinity;
        const { meta, buffer } = clip;
        const existing = tracks.get(key);
        if (once && elapsed >= buffer.duration || elapsed >= limit) {
            if (existing) retire(key);
            return;
        }
        if (existing?.meta.id === meta.id && !Number.isFinite(limit) && !existing.event.durationMs) {
            existing.event = event;
            mix();
            return;
        }
        if (existing) retire(key, active.status === 'playing' && speaking(meta, active.rows[active.index]) ? .1 : fade());
        const entry = { meta, event, clip, loop: !once, offset: elapsed };
        if (Number.isFinite(limit)) entry.endsAt = context.currentTime + limit - elapsed;
        tracks.set(key, entry);
        message = '';
        mix();
    }
    function fire(event, clip, elapsed) {
        if (pins.has(event.track) && !event.manual) return;
        if (event.kind === 'stop') {
            for (const k of tracks.keys()) if (k === event.track || (event.track === 'effect' && k.startsWith('effect:'))) retire(k);
            emit();
        } else launch(event, clip, elapsed);
    }
    function tick(forceEnd = false) {
        if (!plan?.ready || !media || !['playing', 'waiting', 'ended'].includes(active?.status)) return;
        const now = media.currentTime || 0;
        if (active.status === 'playing' && (media.duration > 0 || forceEnd)) {
            if (plan.duration !== media.duration) {
                plan.duration = media.duration;
                plan.events = lineEvents(active.rows[active.index], media.duration);
            }
            if (plan.seek || now + .09 < plan.last) {
                plan.seek = false;
                for (const key of tracks.keys()) if (!pins.has(key)) retire(key, .02);
                for (const track of plan.previous) fire(track, plan.pool.get(track.id));
                plan.fired.clear();
            }
            plan.last = now;
            for (const event of plan.events) {
                if (plan.fired.has(event.ordinal) || (!forceEnd && event.time > now)) continue;
                plan.fired.add(event.ordinal);
                fire(event, plan.pool.get(event.ordinal), Math.max(0, now - event.time));
            }
        }
        for (const [key, entry] of tracks) {
            if (entry.endsAt && entry.endsAt - context.currentTime <= .08) {
                retire(key, Math.max(.001, entry.endsAt - context.currentTime));
                emit();
            }
        }
    }
    function begin(state, jump, refresh = false) {
        if (!prefs().enabled || !state?.rows?.[state.index]) return;
        unlock();
        if (!context) return;
        const continuous = !jump && plan?.state === state && plan.index + 1 === state.index;
        const previous = plan;
        plan?.controller.abort();
        message = '';
        clearInterval(ticker);
        const job = plan = { state, index: state.index, controller: new AbortController(), pool: new Map(),
            events: [], last: 0, fired: new Set(), previous: [], ready: false };
        const { signal } = job.controller;
        const row = state.rows[state.index];
        const finished = state.status === 'ended' || state.status === 'waiting' && state.waitTarget !== state.index;
        const events = finished ? [] : lineEvents(row);
        // Reconstruct persisted tracks only for an actual jump. Sequential play
        // must never revive an expired timer or replay a one-shot.
        const inherited = continuous
            ? new Map([...tracks].filter(([, t]) => t.loop && !t.endsAt).map(([k, t]) => [k, t.event]))
            : previousLoops(state.rows, state.index + Number(finished));
        const before = new Map([...inherited, ...pins]);
        for (const event of events) if (event.kind !== 'once' && !event.offsetMs && !event.anchor && !pins.has(event.track)) before.delete(event.track);
        if (!continuous) {
            for (const [k, t] of tracks) {
                if (refresh && (!t.loop || events.some(e => e.track === k))) continue;
                if (!before.has(k)) retire(k, .06);
            }
        }
        if (refresh) {
            for (const e of events) {
                if (e.kind === 'once' && previous?.fired.has(e.ordinal)) job.fired.add(e.ordinal);
            }
        }
        const tasks = [];
        for (const [key, e] of before) {
            const event = { ...e, ordinal: undefined, id: 'prev:' + key };
            job.previous.push(event);
            if (continuous && tracks.has(key)) job.pool.set(event.id, tracks.get(key).clip);
            else tasks.push(event);
        }
        tasks.push(...events.filter(e => e.kind !== 'stop' && !pins.has(e.track)));
        const fetching = new Map();
        async function prepare(e) {
            const id = JSON.stringify([e.assetId, e.roleId || e.speaker, e.cue, e.keyword, e.kind, e.vocalScene, e.fearVariant, e.authored || e.manual]);
            if (!fetching.has(id)) fetching.set(id, (async () => {
                const meta = await library.locate(e, signal);
                if (!meta) return null;
                return { meta, ...await decode(meta, e.kind !== 'once', signal) };
            })());
            try {
                const clip = await fetching.get(id);
                signal.throwIfAborted();
                job.pool.set(e.ordinal ?? e.id, clip);
            } catch (error) { if (!signal.aborted) report(error); }
        }
        async function worker() {
            while (!signal.aborted && tasks.length) await prepare(tasks.shift());
        }
        job.loading = Promise.all([worker(), worker()]).then(() => {
            if (signal.aborted) return;
            job.ready = true;
            if (state.status === 'playing' || state.status === 'waiting' || state.status === 'ended') activate();
        });
        if (tasks.length || fetching.size) message = '准备音效…';
        mix();
    }
    function activate() {
        if (!plan?.ready || plan.active) return;
        plan.active = true;
        if (message === '准备音效…') message = '';
        for (const e of plan.previous) fire(e, plan.pool.get(e.id));
        clearInterval(ticker);
        if (active.status !== 'ended') ticker = setInterval(tick, 35);
        tick();
        mix();
    }
    function sync(state, player, jump = false) {
        active = state;
        if (player) media = player;
        if (!prefs().enabled || !state || ['idle', 'prepared', 'error', 'extracting'].includes(state.status) ||
            (state.status === 'waiting' && !plan)) return stop();
        if (['paused', 'blocked'].includes(state.status)) {
            context?.suspend().catch(report);
            emit();
            return;
        }
        if (!plan || plan.state !== state || plan.index !== state.index || state.status === 'sending' && player) begin(state, jump);
        else if (plan.refresh) begin(state, true, true);
        if (state.status === 'playing') { unlock(); activate(); if (plan?.seek) tick(); }
        if (state.status === 'ended') { clearInterval(ticker); plan?.pool.clear(); }
        mix();
    }
    function restart(refresh = false) {
        if (!active || !prefs().enabled) return;
        if (refresh) {
            for (const [key, t] of tracks) if (!library.allowed(t.event, t.meta)) retire(key, .05);
            if (plan && ['paused', 'blocked'].includes(active.status)) {
                plan.controller.abort();
                plan.refresh = true;
                return;
            }
        }
        if (['playing', 'waiting', 'ended', 'sending'].includes(active.status)) begin(active, true, refresh);
    }
    async function configure(patch) {
        clearTimeout(timer);
        await preferences({ ambience: { ...prefs(), volume: volume(), ...patch } });
        if (!prefs().enabled) stop();
        else if (patch.intimateAmbience !== undefined) restart(true);
        else if (patch.enabled || patch.generate !== undefined || patch.autoSearch !== undefined || patch.loopSeconds || patch.crossfade) restart();
        emit();
    }
    return {
        ...library, open, sync, unlock, configure, replan: restart,
        async ready() { await plan?.loading; },
        finish() { tick(true); },
        position() { if (plan) plan.seek = true; tick(); },
        get state() {
            const live = [...tracks.entries()].map(([id, t]) => ({ id, name: t.meta.name, assetId: t.meta.id,
                muted: t.muted, level: levels.get(id) ?? t.event.volume ?? 1, once: !t.loop }));
            const title = live.map(v => v.name).join(' + ') || message || [...pins.values()].map(v => v.name).join(' + ');
            return { enabled: !!prefs().enabled, playing: active?.status !== 'paused' && live.some(t => !t.muted), volume: volume(), title, live, message };
        },
        get pinned() { return pins.values().next().value?.assetId; },
        isPinned(id) { return [...pins.values()].some(v => v.assetId === id); },
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        toggle() { unlock(); return configure({ enabled: !prefs().enabled }); },
        volume(value) {
            level = Math.max(0, Math.min(1, value));
            mix();
            clearTimeout(timer);
            timer = setTimeout(() => { configure({}).catch(report); }, 300);
        },
        trackVolume(id, value) { levels.set(id, Math.max(0, Math.min(1, value))); mix(); },
        stopTrack(id) { pins.delete(id); retire(id); emit(); },
        choose(item) {
            unlock();
            if (item) {
                const track = trackFor(item);
                if (pins.get(track)?.assetId === item.id) { pins.delete(track); retire(track); }
                else pins.set(track, { ...item, track, manual: true, assetId: item.id, kind: 'loop' });
            } else {
                for (const key of pins.keys()) retire(key);
                pins.clear();
            }
            return configure({ enabled: true });
        },
        async exportLoop(meta, signal) {
            unlock();
            const { buffer, start } = await decode(meta, true, signal);
            const out = context.createBuffer(buffer.numberOfChannels, buffer.length - Math.round(start * buffer.sampleRate), buffer.sampleRate);
            for (let i = 0; i < buffer.numberOfChannels; i++) out.copyToChannel(buffer.getChannelData(i).subarray(buffer.length - out.length), i);
            return encodeWav(out, signal);
        },
        async remove(id) {
            await library.remove(id);
            for (const [key, pin] of pins) if (pin.assetId === id) pins.delete(key);
            for (const [key, entry] of tracks) if (entry.meta.id === id) retire(key);
            emit();
        },
        reset() { pins.clear(); levels.clear(); failed.clear(); active = media = null; buffers.clear(); stop(); },
        dispose() {
            disposed = true;
            clearTimeout(timer);
            listeners.clear();
            stop();
            buffers.clear();
            context?.close().catch(report);
        },
    };
}
