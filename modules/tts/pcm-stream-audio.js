// The player uses the same media controls for encoded streams and PCM streams.
// PCM is signed, 16-bit little-endian, mono. Keep the loaded buffers for seeking.
export function createPcmStreamAudio(sampleRate) {
    const context = new AudioContext();
    const buffers = [];
    const sources = new Set();
    let position = 0;
    let startedAt = 0;
    let loaded = 0;
    let scheduled = 0;
    let nextBuffer = 0;
    let rate = 1;
    let playing = false;
    let ended = false;
    let disposed = false;
    let progressTimer;
    let remainder;

    const audio = {
        get paused() { return !playing; },
        get ended() { return ended && position >= loaded; },
        get duration() { return loaded; },
        get currentTime() {
            return playing ? Math.min(loaded, position + Math.max(0, context.currentTime - startedAt) * rate) : position;
        },
        set currentTime(time) {
            reset(time);
            schedule();
        },
        get playbackRate() { return rate; },
        set playbackRate(value) {
            reset(audio.currentTime);
            rate = value;
            schedule();
        },
        async play() {
            if (playing || disposed) return;
            playing = true;
            try { await context.resume(); } catch (error) { playing = false; throw error; }
            if (!playing || disposed) return;
            startedAt = context.currentTime;
            schedule();
        },
        pause() {
            if (!playing) return;
            reset(audio.currentTime);
            playing = false;
            audio.onpause?.();
        },
        append(bytes) {
            if (remainder !== undefined) {
                const joined = new Uint8Array(bytes.length + 1);
                joined[0] = remainder;
                joined.set(bytes, 1);
                bytes = joined;
            }
            remainder = bytes.length % 2 ? bytes.at(-1) : undefined;
            const count = Math.floor(bytes.length / 2);
            if (!count) return;
            const start = loaded;
            const at = audio.currentTime;
            const view = new DataView(bytes.buffer, bytes.byteOffset, count * 2);
            const block = context.createBuffer(1, count, sampleRate);
            const samples = block.getChannelData(0);
            for (let index = 0; index < count; index++) samples[index] = view.getInt16(index * 2, true) / 32768;
            buffers.push({ start, block });
            loaded += block.duration;
            if (at >= start) {
                position = at;
                startedAt = context.currentTime;
            }
            if (buffers.length === 1) audio.onloadedmetadata?.();
            schedule();
        },
        finish() {
            ended = true;
            tick();
        },
        dispose() {
            disposed = true;
            reset(0);
            playing = false;
            buffers.length = 0;
            context.close().catch(error => console.warn('[TTS] PCM 播放器释放失败:', error));
        },
    };

    function reset(time) {
        for (const source of sources) {
            source.onended = null;
            source.stop();
            source.disconnect();
        }
        sources.clear();
        clearInterval(progressTimer);
        progressTimer = undefined;
        position = time;
        startedAt = context.currentTime;
        scheduled = time;
        const index = buffers.findIndex(({ start, block }) => start + block.duration > time);
        nextBuffer = index < 0 ? buffers.length : index;
    }

    function schedule() {
        if (!playing || disposed || context.state !== 'running') return;
        for (; nextBuffer < buffers.length; nextBuffer++) {
            const { start, block } = buffers[nextBuffer];
            const end = start + block.duration;
            if (end <= scheduled) continue;
            const source = context.createBufferSource();
            source.buffer = block;
            source.playbackRate.value = rate;
            source.connect(context.destination);
            source.onended = () => {
                sources.delete(source);
                source.disconnect();
                tick();
            };
            source.start(Math.max(context.currentTime, startedAt + (scheduled - position) / rate), Math.max(0, scheduled - start));
            sources.add(source);
            scheduled = end;
        }
        if (!progressTimer && sources.size) {
            progressTimer = setInterval(tick, 100);
            audio.onplay?.();
        }
        tick();
    }

    function tick() {
        if (!playing || disposed) return;
        const at = audio.currentTime;
        audio.ontimeupdate?.();
        if (ended && !sources.size && at >= loaded) {
            playing = false;
            position = loaded;
            audio.onended?.();
        }
    }
    return audio;
}
