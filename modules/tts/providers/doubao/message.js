import { normalizeEmotion } from './emotion.js';
import { splitTtsSegmentsForFree } from './trial-segments.js';
import { speakMessageFree } from './trial-playback.js';
import { speakMessageAuth, speakSegmentAuth } from './authenticated-playback.js';
import { SEED3_MODEL, splitSeed3Text } from './seed3.js';
import { hasVoiceCredentials, inferResourceIdBySpeaker, missingVoiceCredentials } from './catalog.js';
import { playbackPreferences, resolveSpeaker } from './voices.js';
import { buildCacheKey } from './cache-key.js';
import { synthesizeFreeBlob } from './synthesis.js';

export function prepareSegments(segments, config) {
    const { favorites, defaultSpeaker } = playbackPreferences(config);
    const missing = new Set();
    const playable = segments.flatMap(seg => {
        const voice = resolveSpeaker(seg.speaker, favorites, defaultSpeaker);
        const resourceId = voice.source === 'auth' ? inferResourceIdBySpeaker(voice.value, voice.resourceId) : null;
        if (resourceId && !hasVoiceCredentials(config.volc, resourceId)) {
            missing.add(missingVoiceCredentials(resourceId)); return [];
        }
        const texts = resourceId === SEED3_MODEL ? splitSeed3Text(seg.text).filter(text => text.trim()) : [seg.text];
        return texts.map(text => ({ ...seg, text, resolvedSpeaker: voice.value, resolvedSource: voice.source, resolvedResourceId: resourceId }));
    });
    return { playable, missing: [...missing] };
}

function expandMixedSegments(resolvedSegments) {
    const expanded = [];
    
    for (const seg of resolvedSegments) {
        if (seg.resolvedSource === 'free' && seg.text && seg.text.length > 200) {
            const splitSegs = splitTtsSegmentsForFree([{
                text: seg.text,
                emotion: seg.emotion || '',
                context: seg.context || '',
                speaker: seg.speaker || '',
            }]);
            
            for (const splitSeg of splitSegs) {
                expanded.push({
                    ...splitSeg,
                    resolvedSpeaker: seg.resolvedSpeaker,
                    resolvedSource: 'free',
                });
            }
        } else {
            expanded.push(seg);
        }
    }
    
    return expanded;
}

export async function enqueueMessage({ segments, messageId, batchId, config, player, cache, signal, updateState, updateQueueState }) {
    const hasFree = segments.some(s => s.resolvedSource === 'free');
    const mixed = hasFree && segments.some(s => s.resolvedSource === 'auth');
    if (mixed) segments = expandMixedSegments(segments);
    updateState({ totalSegments: segments.length, currentSegment: 0, status: 'sending' });
    const synthesisRate = playbackPreferences(config).speed;
    const queue = { enqueue: item => player.enqueue({ ...item, synthesisRate }) };
    const ctx = { ...cache, config, player: queue, signal, buildCacheKey, updateState };
    if (!mixed) {
        const options = { ...ctx, messageId, batchId, segments };
        if (hasFree) return speakMessageFree({ ...options, updateState: updateQueueState });
        return speakMessageAuth(options);
    }
    for (const [index, segment] of segments.entries()) {
        if (signal.aborted) return;
        updateState({ currentSegment: index + 1 });
        if (segment.resolvedSource === 'auth') {
            await speakSegmentAuth(messageId, segment, index, batchId, { ...ctx, isFirst: index === 0 });
            continue;
        }
        updateState({ status: 'sending', text: segment.text, textLength: segment.text.length, updatedAt: Date.now() });
        try {
            const audioBlob = await synthesizeFreeBlob(segment.text, segment.resolvedSpeaker, normalizeEmotion(segment.emotion), signal,
                config.volc.speechRate, ({ state }) => { if (state === 'cached') updateState({ status: 'cached', cached: true }); }, cache);
            if (signal.aborted) return;
            updateState({ status: 'queued' });
            queue.enqueue({ id: `msg-${messageId}-batch-${batchId}-seg-${index}`, messageId,
                segmentIndex: index, batchId, audioBlob, text: segment.text });
        } catch (error) {
            if (!signal.aborted) updateState({ status: 'error', error: error.message });
        }
    }
}
