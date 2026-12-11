import { MediaApiError } from '../../../../shared/media-api.js';
import { RELAY_COPY, relayHostMessage, requestTtsRelay } from '../../tts-relay-client.js';
import { CONNECTIONS } from './config.js';
import { verifyAudio } from './audio.js';
import { audioMime, catalogRequest, FISH_ERRORS, FISH_OPERATIONS, FISH_SERVICE, isSpeechContent, parseCatalog, resolveApiBase, speechRequest } from './protocol.js';

export { MP3_MIME } from './protocol.js';

export const FISH_COPY = Object.freeze({
    keyRequired: '请先保存 Fish Audio 的 API Key。',
    streamingUnavailable: '当前浏览器无法播放 Fish Audio 流式语音。',
    network: '连不上 Fish Audio，请检查网络后再试。',
    invalidAudio: 'Fish Audio 没有返回可播放的音频。',
    damagedRecording: '录音损坏，点重试可重新合成。',
    invalidCatalog: '音色库返回了无法读取的结果。',
    catalogUnavailable: '暂时连不上在线音色库，请重试。',
    authorization: 'Fish Audio 拒绝了请求，请检查 API Key 和音色权限。',
    balance: 'Fish Audio 余额不足，请检查账号。',
    limit: 'Fish Audio 请求达到上限，请稍后再试。',
    invalidAddress: RELAY_COPY.invalidAddress,
    failed: status => `Fish Audio 合成失败（${status}）。`,
});

async function backendError(response, fallback) {
    const { status } = response;
    const code = (await response.json().catch(() => null))?.code;
    const message = code === FISH_ERRORS.invalidAddress ? FISH_COPY.invalidAddress :
        code === FISH_ERRORS.network ? RELAY_COPY.network :
        code === FISH_ERRORS.invalidCatalog ? FISH_COPY.invalidCatalog :
        code === FISH_ERRORS.invalidAudio ? FISH_COPY.invalidAudio :
        code === FISH_ERRORS.upstream ? fallback :
        relayHostMessage(status, code, fallback);
    return Object.assign(new Error(message), { status });
}

export async function searchVoices(filters, signal, settings = {}) {
    const { baseUrl = '', connection } = settings;
    if (connection === CONNECTIONS.server) {
        const response = await requestTtsRelay(FISH_SERVICE, FISH_OPERATIONS.search, { baseUrl, filters }, signal).catch(error => {
            signal?.throwIfAborted();
            throw new Error(FISH_COPY.catalogUnavailable, { cause: error });
        });
        if (!response.ok) throw await backendError(response, FISH_COPY.catalogUnavailable);
        const { voices } = await response.json().catch(() => ({}));
        if (!Array.isArray(voices)) throw new Error(FISH_COPY.invalidCatalog);
        return voices;
    }
    const response = await fetch(catalogRequest(resolveApiBase(baseUrl), filters), { signal, credentials: 'omit', redirect: 'error', cache: 'no-store' })
        .catch(error => {
            signal?.throwIfAborted();
            throw new Error(FISH_COPY.catalogUnavailable, { cause: error });
        });
    if (!response.ok) {
        await response.body?.cancel();
        throw new Error(FISH_COPY.catalogUnavailable);
    }
    try { return parseCatalog(await response.json()); }
    catch (error) { throw new Error(FISH_COPY.invalidCatalog, { cause: error }); }
}

function responseError(status) {
    const message = status === 401 || status === 403 ? FISH_COPY.authorization :
        status === 402 ? FISH_COPY.balance : status === 429 ? FISH_COPY.limit : FISH_COPY.failed(status);
    return Object.assign(new Error(message), { status });
}

export async function requestSpeech({ apiKey, model, body, baseUrl, connection }, { signal, onProgress }, onChunk) {
    onProgress?.({ state: 'generating' });
    const viaServer = connection === CONNECTIONS.server;
    let response;
    try {
        if (viaServer) response = await requestTtsRelay(FISH_SERVICE, FISH_OPERATIONS.speak, { baseUrl, apiKey, model, body }, signal);
        else {
            const { url, ...request } = speechRequest(baseUrl, { apiKey, model, body });
            response = await fetch(url, { ...request, signal, credentials: 'omit', redirect: 'error' });
        }
    } catch (error) {
        signal?.throwIfAborted();
        throw new Error(FISH_COPY.network, { cause: error });
    }
    signal?.throwIfAborted();
    if (!response.ok) {
        const failure = responseError(response.status);
        if (viaServer) throw await backendError(response, failure.message);
        await response.body?.cancel();
        throw failure;
    }
    if (!response.body || !isSpeechContent(response.headers.get('content-type'), body.format)) {
        await response.body?.cancel();
        throw new MediaApiError('invalid_result');
    }

    const reader = response.body.getReader();
    const chunks = [];
    let receivedBytes = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            signal?.throwIfAborted();
            if (done) break;
            chunks.push(value);
            receivedBytes += value.byteLength;
            onChunk?.(value);
            onProgress?.({ state: 'receiving', receivedBytes });
        }
    } catch (error) {
        signal?.throwIfAborted();
        throw new Error(FISH_COPY.network, { cause: error });
    } finally {
        reader.releaseLock();
    }
    const audio = new Blob(chunks, { type: audioMime(body.format) });
    await verifyAudio(audio, body.format);
    return audio;
}
