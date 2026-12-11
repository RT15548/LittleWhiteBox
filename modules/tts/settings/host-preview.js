import { TtsPlayer } from '../tts-player.js';

const DEFAULT_TEXT = '你好，这是一段测试语音。';

export function createSettingsPreview({ ownership, synthesize, pcmSampleRate, describeError, enqueueLegacy }) {
    let active;

    function stop() {
        const previous = active;
        active = undefined;
        previous?.controller.abort();
        previous?.player?.dispose();
    }

    async function start({ text, previewId, ...voice }, config, notify) {
        stop();
        const controller = new AbortController();
        const current = { controller, player: null };
        active = current;
        const speak = append => synthesize(text || DEFAULT_TEXT, { ...voice, signal: controller.signal }, 'preview', append);
        const fail = error => {
            if (active !== current) return;
            const message = describeError(error);
            stop();
            notify('test-error', previewId ? { previewId, message } : message);
        };

        try {
            const rate = previewId && pcmSampleRate?.(config);
            let item;
            if (rate) {
                item = { id: previewId, streamFactory: () => ({
                    pcmSampleRate: rate,
                    async start(append, end) {
                        await speak(append);
                        if (active === current) end();
                    },
                }) };
            } else {
                const audioBlob = await speak();
                if (active !== current) return;
                if (!previewId) {
                    stop();
                    enqueueLegacy(audioBlob);
                    notify('test-done');
                    return;
                }
                item = { id: previewId, audioBlob };
            }

            const player = current.player = new TtsPlayer({ ownership });
            player.onStateChange = (state, _item, info) => {
                if (active !== current || !['playing', 'ended', 'paused', 'blocked', 'error'].includes(state)) return;
                if (state === 'error' && info?.error) { fail(info.error); return; }
                if (state !== 'playing') stop();
                notify('test-state', { previewId, state });
            };
            player.playNow(item);
        } catch (error) {
            fail(error);
        }
    }

    return { start, stop };
}
