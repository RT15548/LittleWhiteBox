import { listenSettings, postSettings } from './session.js';

const COPY = {
    generating: name => `正在生成「${name}」的试听…`,
    playing: name => `正在试听「${name}」`,
    failed: '试听播放失败，请重试。',
    empty: '先写一句要试听的话。',
};

export function mountSettingsPreview({ input, status, stopButton }) {
    let active;
    let sequence = 0;
    function show(message, failed = false) {
        status.textContent = message;
        status.dataset.error = String(failed);
        stopButton.hidden = !active;
    }
    function stop() {
        if (active) postSettings('test-cancel');
        active = undefined;
        show('');
    }
    stopButton.addEventListener('click', stop);
    listenSettings((type, payload) => {
        if (!active || payload?.previewId !== active.id) return;
        if (type === 'test-state' && payload.state === 'playing') {
            show(COPY.playing(active.name));
        } else if (type === 'test-state' || type === 'test-error') {
            const message = type === 'test-error' ? payload.message :
                ['blocked', 'error'].includes(payload.state) ? COPY.failed : '';
            stop();
            if (message) show(message, true);
        }
    });
    return {
        stop,
        start({ value, name }) {
            stop();
            const text = input.value.trim();
            if (!text) {
                show(COPY.empty, true);
                input.focus();
                return;
            }
            const previewId = `voice-preview-${++sequence}`;
            active = { id: previewId, name };
            show(COPY.generating(name));
            postSettings('test-speak', { previewId, speaker: value, text });
        },
    };
}
