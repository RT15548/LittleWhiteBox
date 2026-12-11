import { invalidAudio, isRiff, wavSamples } from './audio.js';
import { CONNECTIONS, TTS_OPERATIONS } from '../../tts-relay-contract.js';
import { RELAY_COPY, relayHostMessage, requestTtsRelay } from '../../tts-relay-client.js';
import { catalogRequest, checkSpeechContentType, GEMINI_ERRORS, GEMINI_SERVICE, matchesContentType, modelsRequest, parseCatalog, parseModels, PCM_MIME, PCM_RATE, resolveApiBase, SPEECH_APIS, speechRequest } from './protocol.js';

export { PCM_RATE } from './protocol.js';
const SPEECH_API_NAMES = Object.freeze({
    [SPEECH_APIS.generateContent]: 'generateContent',
    [SPEECH_APIS.interactions]: 'Interactions（流式）',
});
export const COPY = {
    configure: '请先保存 Gemini 连接设置。',
    chooseVoice: '请先在 Gemini 语音设置里选一个默认音色。',
    invalidAudio: 'Gemini 没有返回完整的语音。',
    invalidAddress: '请输入有效的接口根地址。由酒馆发送时，请使用公网 HTTP 或 HTTPS 地址。',
    interrupted: 'Gemini 朗读提前结束。请检查服务的单次输出上限。',
    network: '连不上当前 Gemini 地址，请检查地址和网络。',
    unavailable: '当前服务没有提供 Gemini 音色库。仍可使用精选音色或按 ID 收藏。',
    modelsUnavailable: '当前服务未提供模型列表，可以手填模型 ID。',
    invalidModels: '当前服务返回的模型列表无法读取，可以手填模型 ID。',
    rejected: '当前 Gemini 地址拒绝了请求，请检查 API Key。',
    quota: 'Gemini 请求达到额度上限，请检查当前服务的额度。',
    speechApiName: api => SPEECH_API_NAMES[api],
    speechApiHint: Object.freeze({
        [SPEECH_APIS.generateContent]: '收到这一段的完整音频后播放。',
        [SPEECH_APIS.interactions]: '边收边播。中转需要支持 /interactions。',
    }),
    speechApiUnavailable: (api, status) =>
        `当前服务不支持 ${SPEECH_API_NAMES[api]} 朗读接口，或所选模型不可用（${status}）。请在「连接设置」检查模型或朗读接口。`,
    speechApiMismatch: api => `当前服务没有按 ${SPEECH_API_NAMES[api]} 接口返回语音。请在「连接设置」换一个朗读接口再试。`,
    failed: status => `Gemini 请求失败（${status}）。`,
};

// `api` is set only for speech requests and is already resolved to generateContent or interactions.
async function send({ operation, base, connection, apiKey, payload, api, signal }) {
    const search = operation === TTS_OPERATIONS.search;
    const list = operation === TTS_OPERATIONS.models;
    const speak = operation === TTS_OPERATIONS.speak;
    const viaServer = connection === CONNECTIONS.server;
    let response;
    try {
        if (viaServer) response = await requestTtsRelay(GEMINI_SERVICE, operation,
            { baseUrl: base, apiKey, [list ? 'pageToken' : search ? 'filters' : 'speech']: payload, ...(speak && { speechApi: api }) }, signal);
        else {
            const { url, ...request } = list ? modelsRequest(base, apiKey, payload)
                : search ? catalogRequest(base, apiKey, payload)
                : speechRequest(base, apiKey, payload, api);
            response = await fetch(url, { ...request, credentials: 'omit', redirect: 'error', cache: 'no-store', signal });
        }
    } catch (cause) {
        signal?.throwIfAborted();
        throw new Error(COPY.network, { cause });
    }
    if (!response.ok) {
        const { status } = response;
        const code = viaServer ? (await response.json().catch(() => null))?.code : GEMINI_ERRORS.upstream;
        if (!viaServer) await response.body?.cancel();
        const missingEndpoint = [404, 405, 501].includes(status);
        const upstream = status === 401 || status === 403 ? COPY.rejected : status === 429 ? COPY.quota :
            !missingEndpoint ? COPY.failed(status) :
            list ? COPY.modelsUnavailable : search ? COPY.unavailable : COPY.speechApiUnavailable(api, status);
        const message = code === GEMINI_ERRORS.upstream ? upstream :
            code === GEMINI_ERRORS.network ? RELAY_COPY.network :
            code === GEMINI_ERRORS.invalidAddress ? COPY.invalidAddress :
            code === GEMINI_ERRORS.invalidCatalog ? COPY.unavailable :
            code === GEMINI_ERRORS.invalidModels ? COPY.invalidModels :
            code === GEMINI_ERRORS.speechApiMismatch ? COPY.speechApiMismatch(api) :
            code === GEMINI_ERRORS.invalidAudio ? COPY.invalidAudio : relayHostMessage(status, code, COPY.failed(status));
        throw Object.assign(new Error(message), { status });
    }
    return response;
}

export async function listSpeechModels(settings, signal) {
    const { connection, apiKey = '' } = settings;
    const base = resolveApiBase(settings.baseUrl);
    const models = new Set();
    const cursors = new Set();
    let next = '';
    do {
        const response = await send({ operation: TTS_OPERATIONS.models, base, connection, apiKey, payload: next, signal });
        try {
            const data = await response.json();
            const page = connection === CONNECTIONS.server ? data : parseModels(data);
            for (const model of page.models) models.add(model);
            next = page.next;
            if (next && cursors.has(next)) throw new Error('Repeated Gemini model cursor');
            cursors.add(next);
        } catch (error) {
            signal?.throwIfAborted();
            throw new Error(COPY.invalidModels, { cause: error });
        }
    } while (next);
    // Relays can give voice models arbitrary aliases. Surface likely matches first, keep every ID selectable.
    const priority = id => /tts/i.test(id) ? 0 : 1;
    return [...models].sort((a, b) => priority(a) - priority(b));
}

export async function searchVoices(settings, { query, language, gender, pageToken }, signal) {
    const { connection, apiKey = '' } = settings;
    const base = resolveApiBase(settings.baseUrl);
    const payload = { query, language: language || '', gender: gender || '', pageToken: pageToken || '' };
    const response = await send({ operation: TTS_OPERATIONS.search, base, connection, apiKey, payload, signal });
    try {
        const result = await response.json();
        return connection === CONNECTIONS.server ? result : parseCatalog(result);
    } catch (error) {
        signal?.throwIfAborted();
        throw new Error(COPY.unavailable, { cause: error });
    }
}

function matchesPcmType(value) {
    if (value === undefined) return true;
    if (typeof value !== 'string') return false;
    const [mime, ...params] = value.toLowerCase().split(';');
    if (mime.trim() !== PCM_MIME) return false;
    for (const param of params) {
        const equals = param.indexOf('=');
        const key = (equals < 0 ? param : param.slice(0, equals)).trim();
        const expected = key === 'rate' ? String(PCM_RATE) : key === 'channels' ? '1' : null;
        if (expected === null) continue;
        if (equals < 0) return false;
        const field = param.slice(equals + 1).trim();
        if (field !== expected && field !== '"' + expected + '"') return false;
    }
    return true;
}

function decodeAudio(data) {
    if (typeof data !== 'string' || !data) throw invalidAudio();
    try { return Uint8Array.from(atob(data), character => character.charCodeAt(0)); }
    catch { throw invalidAudio(); }
}

async function readGeneratedAudio(response, signal) {
    let result;
    try { result = await response.json(); }
    catch { signal?.throwIfAborted(); throw invalidAudio(); }
    signal?.throwIfAborted();
    const candidate = result?.candidates?.[0];
    if (candidate?.finishReason !== 'STOP') throw new Error(COPY.interrupted);
    if (!Array.isArray(candidate.content?.parts)) throw invalidAudio();
    const chunks = [];
    let byteLength = 0;
    let wav;
    for (const part of candidate.content.parts) {
        if (!part?.inlineData || part.thought) continue;
        const { mimeType, data } = part.inlineData;
        const bytes = decodeAudio(data);
        const isWav = isRiff(bytes);
        const waveType = isWav && (mimeType === undefined || matchesContentType(mimeType, 'audio/wav'));
        if (!waveType && !(mimeType && matchesPcmType(mimeType))) throw invalidAudio();
        const samples = isWav ? wavSamples(bytes) : bytes;
        if (isWav && !chunks.length) wav = bytes;
        chunks.push(samples);
        byteLength += samples.length;
    }
    if (!byteLength || byteLength % 2) throw invalidAudio();
    return { chunks, byteLength, wav: chunks.length === 1 ? wav : undefined };
}

export async function requestSpeech({ base, apiKey, connection, api, speech }, { signal, onProgress }, onChunk) {
    onProgress?.({ state: 'generating' });
    const response = await send({ operation: TTS_OPERATIONS.speak, base, connection, apiKey, payload: speech, api, signal });
    const received = response.body ? checkSpeechContentType(response.headers.get('content-type'), api) : 'invalid';
    if (received !== 'ok') {
        await response.body?.cancel();
        if (received === 'mismatch') throw new Error(COPY.speechApiMismatch(api));
        throw invalidAudio();
    }
    if (api === SPEECH_APIS.generateContent) {
        const audio = await readGeneratedAudio(response, signal);
        for (const bytes of audio.chunks) onChunk?.(bytes);
        onProgress?.({ state: 'receiving', receivedBytes: audio.byteLength });
        return audio;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const chunks = [];
    let byteLength = 0;
    let buffer = '';
    let completed = false;
    let eof = false;

    function consume(frame) {
        const payload = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
        if (!payload) return;
        let event;
        try { event = JSON.parse(payload); } catch { throw invalidAudio(); }
        if (event.event_type === 'error') throw new Error(COPY.interrupted);
        if (event.event_type === 'interaction.completed') {
            if (event.interaction?.status !== 'completed') throw new Error(COPY.interrupted);
            completed = true;
        }
        if (event.event_type !== 'step.delta' || event.delta?.type !== 'audio') return;
        const { data, mime_type: mimeType, sample_rate: sampleRate, channels, uri } = event.delta;
        // The player and cache interpret every byte as mono 24 kHz PCM.
        if (!matchesPcmType(mimeType) ||
            (sampleRate !== undefined && sampleRate !== PCM_RATE) ||
            (channels !== undefined && channels !== 1) || (uri && !data)) throw invalidAudio();
        if (!data) return;
        const bytes = decodeAudio(data);
        chunks.push(bytes);
        byteLength += bytes.length;
        onChunk?.(bytes);
        onProgress?.({ state: 'receiving', receivedBytes: byteLength });
    }

    try {
        while (!completed) {
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            eof = done;
            buffer += decoder.decode(value, { stream: !done });
            let boundary;
            while (!completed && (boundary = /\r?\n\r?\n/.exec(buffer))) {
                consume(buffer.slice(0, boundary.index));
                buffer = buffer.slice(boundary.index + boundary[0].length);
            }
            if (done) {
                if (!completed && buffer.trim()) consume(buffer);
                break;
            }
        }
    } finally {
        try {
            if (!eof && !signal?.aborted) await reader.cancel();
        } finally { reader.releaseLock(); }
    }
    if (!completed || !byteLength || byteLength % 2) throw invalidAudio();
    return { chunks, byteLength };
}
