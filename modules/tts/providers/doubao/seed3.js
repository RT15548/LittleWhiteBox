import { MediaApiError } from '../../../../shared/media-api.js';
import { ttsAudioMime } from './audio-format.js';

// https://www.volcengine.com/docs/6561/2850788
export const SEED3_MODEL = 'doubao-seed-tts-3.0';
export const SEED3_MAX_TEXT = 10_000;
export const SEED3_FORMATS = ['mp3', 'pcm', 'ogg_opus'];
// https://www.volcengine.com/docs/6561/2850787
const LANGUAGE_CODES = new Map((
    'auto af am ar as ast az be bg bn bs ca ceb ckb cs cy da de el en en-GB es es-MX et fa fi fil fr fuv gl gu ha he hi hr hu hy id ig is it ja jv ka kam kea kk km kn ko ky lb lg ln lo lt luo lv mi mk ml mn mr ms mt my ne nl no nso ny oc ory pa pl ps pt pt-BR ro ru sd sk sl sn sq sr sv sw ta te tg th tr uk umb ur uz vi wo xh yo yue zh ' +
    'zh-CN-x-beijing zh-CN-x-changsha zh-CN-x-dongbei zh-CN-x-henan zh-CN-x-hubei zh-CN-x-kejia zh-CN-x-minnan zh-CN-x-nanchang zh-CN-x-nanjing zh-CN-x-shaanxi zh-CN-x-shandong zh-CN-x-shanghai zh-CN-x-sichuan zh-CN-x-taiwan zh-CN-x-tangshan zh-CN-x-tianjin zu'
).split(' ').map(code => [code.toLowerCase(), code]));
const BASE_URL = 'https://voice.cn-beijing.volces.com/api/v3/text-to-speech/';
const FINAL_REASON = 'TTS_STREAM_FINAL_REASON_CLOSED';
const LANGUAGE_ALIASES = new Map([['crosslingual', 'auto'], ['zh-cn', 'zh'], ['en-us', 'en']]);

export function seed3Language(value) {
    const key = value?.trim().toLowerCase();
    return key ? LANGUAGE_CODES.get(key) ?? LANGUAGE_ALIASES.get(key) : 'auto';
}

const ERROR_TEXT = {
    authentication_error: '请检查豆包语音 3.0 API Key',
    authorization_error: '当前账号没有此 3.0 模型或音色的使用权限',
    payment_required: '豆包语音 3.0 额度不足',
    not_found: '找不到所选的豆包语音 3.0 音色或模型',
    rate_limit_error: '豆包语音 3.0 请求过多，请稍后重试',
};
const HTTP_ERROR_TYPE = { 401: 'authentication_error', 402: 'payment_required', 403: 'authorization_error', 429: 'rate_limit_error' };

function providerError(event, status) {
    const type = event?.error?.type || HTTP_ERROR_TYPE[status];
    const error = new Error(ERROR_TEXT[type] || '豆包语音 3.0 合成失败');
    if (status && status >= 400) error.status = status;
    return error;
}

export function buildSeed3Body(params) {
    const { text, format = 'mp3', sampleRate = format === 'ogg_opus' ? 48000 : 24000,
        model, speed = 1, emotion, contextTexts, explicitLanguage, postProcessPitch, enableMarkdownFilter } = params;
    const instructions = [emotion ? `Read with this emotion: ${emotion}.` : '', ...(contextTexts || [])]
        .filter(Boolean).join('\n');
    const body = {
        text,
        output_format: { format, sample_rate: sampleRate },
        voice_settings: { speed },
    };
    if (model) body.model_id = model;
    if (explicitLanguage) body.language_code = explicitLanguage;
    if (Number.isInteger(postProcessPitch) && postProcessPitch !== 0) body.voice_settings.pitch = postProcessPitch;
    if (instructions) body.voice_settings.instructions = [instructions];
    if (enableMarkdownFilter !== undefined) body.enable_markdown_filter = enableMarkdownFilter;
    return body;
}

export function splitSeed3Text(text) {
    const chunks = [];
    let remaining = text;
    while (remaining.length > SEED3_MAX_TEXT) {
        const prefix = remaining.slice(0, SEED3_MAX_TEXT);
        const boundaries = Array.from(prefix.matchAll(/[。！？.!?；;\n]/gu));
        const last = boundaries.at(-1)?.index ?? -1;
        let end = last >= SEED3_MAX_TEXT / 2 ? last + 1 : SEED3_MAX_TEXT;
        if (/[\uD800-\uDBFF]/u.test(remaining[end - 1])) end--;
        chunks.push(remaining.slice(0, end));
        remaining = remaining.slice(end);
    }
    if (remaining) chunks.push(remaining);
    return chunks;
}

export async function synthesizeSeed3(params, headers, { onChunk, signal = params.signal } = {}) {
    const { speaker, text, format = 'mp3', onProgress } = params;
    if (!speaker) throw new MediaApiError('invalid_request', { field: 'speaker' });
    if (typeof text !== 'string' || !text.trim() || text.length > SEED3_MAX_TEXT) {
        throw new MediaApiError('invalid_request', { field: 'text' });
    }
    if (!SEED3_FORMATS.includes(format)) throw new MediaApiError('unsupported_field', { field: 'format' });
    signal?.throwIfAborted();
    const url = BASE_URL + encodeURIComponent(speaker) + '/streaming';
    onProgress?.({ state: 'generating' });
    const response = await fetch('/proxy/' + encodeURIComponent(url), {
        method: 'POST', headers, body: JSON.stringify(buildSeed3Body(params)), signal,
    });
    if (!response.ok) {
        const body = await response.text();
        if (response.status === 404 && body.startsWith('CORS proxy is disabled.')) {
            throw new MediaApiError('not_configured', { field: 'enableCorsProxy' });
        }
        let event;
        try { event = JSON.parse(body); }
        catch { throw providerError(null, response.status); }
        throw providerError(event, response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new MediaApiError('invalid_result');
    const decoder = new TextDecoder();
    const chunks = [];
    let buffered = '', receivedBytes = 0, completed = false;
    const acceptLine = (line) => {
        if (!line.trim()) return;
        let event;
        try { event = JSON.parse(line); }
        catch (cause) { throw new MediaApiError('invalid_result', { cause }); }
        if (event?.event === 'error') throw providerError(event);
        if (event?.event === 'final') {
            if (event.reason !== FINAL_REASON) throw new MediaApiError('invalid_result');
            completed = true;
        } else if (event?.event === 'audio') {
            if (typeof event.audio !== 'string' || !event.audio) throw new MediaApiError('invalid_result');
            let bytes;
            try { bytes = Uint8Array.from(atob(event.audio), char => char.charCodeAt(0)); }
            catch (cause) { throw new MediaApiError('invalid_result', { cause }); }
            receivedBytes += bytes.byteLength;
            if (onChunk) onChunk(bytes);
            else chunks.push(bytes);
            onProgress?.({ state: 'receiving', receivedBytes });
        }
    };
    try {
        while (!completed) {
            signal?.throwIfAborted();
            const { value, done } = await reader.read();
            signal?.throwIfAborted();
            if (done) {
                acceptLine(buffered + decoder.decode());
                break;
            }
            buffered += decoder.decode(value, { stream: true });
            const lines = buffered.split('\n');
            buffered = lines.pop() || '';
            for (const line of lines) {
                acceptLine(line);
                if (completed) break;
            }
        }
    } finally {
        await reader.cancel().catch(error => { console.debug({ source: import.meta.url, operation: 'cancel SeedTTS response' }, error); });
        reader.releaseLock();
    }
    signal?.throwIfAborted();
    if (!completed || !receivedBytes) throw new MediaApiError('invalid_result');
    onProgress?.({ state: 'complete', receivedBytes });
    return { audioBlob: onChunk ? undefined : new Blob(chunks, { type: ttsAudioMime(format) }), usage: null };
}
