// tts-auth-provider.js
/**
 * TTS 鉴权模式播放服务
 * 负责火山引擎 V3 API 的调用与流式播放
 */

import { synthesizeV3, synthesizeV3Stream } from './api.js';
import { SEED3_MODEL, synthesizeSeed3 } from './seed3.js';
import { normalizeEmotion } from './emotion.js';
import { inferResourceIdBySpeaker } from './catalog.js';
import { getHostRequestHeaders } from '../../../../shared/host-request-headers.js';
import { buildSynthesizeParams, describeTtsError, speedToSpeechRate } from './request.js';

// ============ 工具函数（内部） ============

function estimateDuration(text) {
    return Math.max(2, Math.ceil(String(text || '').length / 4));
}

function supportsStreaming() {
    try {
        return typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported('audio/mpeg');
    } catch {
        return false;
    }
}

function resolveContextTexts(context, resourceId) {
    const text = String(context || '').trim();
    if (!text || (resourceId !== 'seed-tts-2.0' && resourceId !== SEED3_MODEL)) return [];
    return [text];
}

// ============ 导出的工具函数 ============

export function speedToV3SpeechRate(speed) {
    return speedToSpeechRate(speed);
}

async function buildAuthHeaders(resourceId, config) {
    const stHeaders = await getHostRequestHeaders();
    if (resourceId === SEED3_MODEL) {
        return { ...stHeaders, 'Content-Type': 'application/json', 'X-Api-Key': config.volc.seed3ApiKey };
    }
    const headers = {
        ...stHeaders,
        'Content-Type': 'application/json',
        'X-Api-App-Id': config.volc.appId,
        'X-Api-Access-Key': config.volc.accessKey,
        'X-Api-Resource-Id': resourceId,
    };
    if (config.volc.usageReturn) {
        headers['X-Control-Require-Usage-Tokens-Return'] = 'text_words';
    }
    return headers;
}

export async function synthesizeAuth(params, config, streamOptions) {
    const headers = await buildAuthHeaders(params.resourceId, config);
    (streamOptions?.signal ?? params.signal)?.throwIfAborted();
    if (params.resourceId === SEED3_MODEL) return synthesizeSeed3(params, headers, streamOptions);
    return streamOptions ? synthesizeV3Stream(params, headers, streamOptions) : synthesizeV3(params, headers);
}

// ============ 单段播放（导出供混合模式使用） ============

export async function speakSegmentAuth(messageId, segment, segmentIndex, batchId, ctx) {
    const { 
        isFirst, 
        config, 
        player, 
        tryLoadLocalCache, 
        updateState,
        signal,
    } = ctx;
    
    const speaker = segment.resolvedSpeaker;
    const resourceId = inferResourceIdBySpeaker(speaker, segment.resolvedResourceId);
    // 首段初始化状态
    if (isFirst) {
        updateState({
            status: 'sending',
            text: segment.text,
            textLength: segment.text.length,
            cached: false,
            usage: null,
            error: '',
            duration: estimateDuration(segment.text),
        });
    }

    updateState({ currentSegment: segmentIndex + 1 });

    try {
        const params = buildSynthesizeParams({ text: segment.text, speaker, resourceId }, config);
        const emotion = normalizeEmotion(segment.emotion);
        const contextTexts = resolveContextTexts(segment.context, resourceId);
        if (emotion) params.emotion = emotion;
        if (contextTexts.length) params.contextTexts = contextTexts;

        const cacheHit = await tryLoadLocalCache(params);
        if (signal?.aborted) return;
        if (cacheHit?.entry?.blob) {
            updateState({
                cached: true,
                status: 'cached',
                audioBlob: cacheHit.entry.blob,
                cacheKey: cacheHit.key,
            });
            player.enqueue({
                id: `msg-${messageId}-batch-${batchId}-seg-${segmentIndex}`,
                messageId,
                segmentIndex,
                batchId,
                audioBlob: cacheHit.entry.blob,
                text: segment.text,
            });
            return;
        }

        if (supportsStreaming()) {
            await playWithStreaming(messageId, segment, segmentIndex, batchId, params, ctx);
        } else {
            await playWithoutStreaming(messageId, segment, segmentIndex, batchId, { ...params, signal }, ctx);
        }
    } catch (err) {
        if (signal?.aborted) return;
        updateState({ status: 'error', error: describeTtsError(err) });
    }
}

// ============ 流式播放 ============

async function playWithStreaming(messageId, segment, segmentIndex, batchId, params, ctx) {
    const { config, player, storeLocalCache, buildCacheKey, updateState, signal } = ctx;
    const speaker = segment.resolvedSpeaker;
    const resourceId = params.resourceId;
    
    const controller = new AbortController();
    const chunks = [];
    let resolved = false;

    const donePromise = new Promise((resolve, reject) => {
        const streamItem = {
            id: `msg-${messageId}-batch-${batchId}-seg-${segmentIndex}`,
            messageId,
            segmentIndex,
            batchId,
            text: segment.text,
            streamFactory: () => ({
                mimeType: 'audio/mpeg',
                abort: () => controller.abort(),
                start: async (append, end, fail) => {
                    try {
                        const result = await synthesizeAuth(params, config, {
                            signal: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
                            onChunk: (bytes) => {
                                chunks.push(bytes);
                                append(bytes);
                            },
                        });
                        end();
                        if (!resolved) {
                            resolved = true;
                            resolve({ 
                                audioBlob: new Blob(chunks, { type: 'audio/mpeg' }), 
                                usage: result.usage || null, 
                                logid: result.logid 
                            });
                        }
                    } catch (err) {
                        if (!resolved) {
                            resolved = true;
                            fail(err);
                            reject(err);
                        }
                    }
                },
            }),
        };

        const ok = player.enqueue(streamItem);
        if (!ok && !resolved) {
            resolved = true;
            reject(new Error('播放队列已存在相同任务'));
        }
    });

    donePromise.then(async (result) => {
        if (signal?.aborted || !result?.audioBlob) return;
        updateState({ audioBlob: result.audioBlob, usage: result.usage || null });
        
        const cacheKey = buildCacheKey(params);
        updateState({ cacheKey });
        
        await storeLocalCache(cacheKey, result.audioBlob, {
            text: segment.text.slice(0, 200),
            textLength: segment.text.length,
            speaker,
            resourceId,
            usage: result.usage || null,
        });
    }).catch((err) => {
        if (err?.name === 'AbortError' || /aborted/i.test(err?.message || '')) return;
        updateState({ status: 'error', error: describeTtsError(err) });
    });

    updateState({ status: 'queued' });
}

// ============ 非流式播放 ============

async function playWithoutStreaming(messageId, segment, segmentIndex, batchId, params, ctx) {
    const { config, player, storeLocalCache, buildCacheKey, updateState } = ctx;
    const speaker = segment.resolvedSpeaker;
    const resourceId = params.resourceId;
    
    const result = await synthesizeAuth(params, config);
    params.signal?.throwIfAborted();
    updateState({ audioBlob: result.audioBlob, usage: result.usage, status: 'queued' });

    const cacheKey = buildCacheKey(params);
    updateState({ cacheKey });
    
    await storeLocalCache(cacheKey, result.audioBlob, {
        text: segment.text.slice(0, 200),
        textLength: segment.text.length,
        speaker,
        resourceId,
        usage: result.usage || null,
    });

    params.signal?.throwIfAborted();
    player.enqueue({
        id: `msg-${messageId}-batch-${batchId}-seg-${segmentIndex}`,
        messageId,
        segmentIndex,
        batchId,
        audioBlob: result.audioBlob,
        text: segment.text,
    });
}

// ============ 主入口 ============

export async function speakMessageAuth(options) {
    const {
        messageId,
        segments,
        batchId,
        config,
        player,
        tryLoadLocalCache,
        storeLocalCache,
        buildCacheKey,
        updateState,
        isModuleEnabled,
        signal,
    } = options;

    const ctx = { 
        config, 
        player, 
        tryLoadLocalCache, 
        storeLocalCache, 
        buildCacheKey, 
        updateState,
        signal,
    };

    for (let i = 0; i < segments.length; i++) {
        if ((isModuleEnabled && !isModuleEnabled()) || signal?.aborted) return;
        await speakSegmentAuth(messageId, segments[i], i, batchId, { 
            isFirst: i === 0, 
            ...ctx 
        });
    }
}
