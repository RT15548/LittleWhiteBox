import { FISH_COPY, MP3_MIME } from './api.js';
import { splitFishText } from './message-segments.js';
import { buildCacheKey, describeError, prepareMessageRequest, synthesizeRequest } from './synthesis.js';

const WINDOW = 5;
const planning = new WeakMap();

async function plan({ segments, config, cache, signal, retry }) {
    if (retry) return retry.parts.map(part => ({
        ...part, request: prepareMessageRequest({ ...segments[part.sourceIndex], text: part.text }, config),
    }));
    const blocks = await Promise.all(segments.map(async (segment, sourceIndex) => {
        const request = prepareMessageRequest(segment, config);
        const texts = splitFishText(segment.text, sourceIndex === 0);
        const whole = { sourceIndex, text: segment.text, request };
        if (texts.length === 1) return [whole];
        // The same recording may already exist as a whole (older messages or the
        // public synthesis API). Never buy the pieces when the user owns the audio.
        const existing = await cache.tryLoadLocalCache(request);
        signal.throwIfAborted();
        if (existing?.entry?.blob) return [{ ...whole, existing }];
        return texts.map(text => ({ sourceIndex, text, request: prepareMessageRequest({ ...segment, text }, config) }));
    }));
    return blocks.flat();
}

function enqueueParts(parts, { player, messageId, batchId, cache, signal, retry, updateState, updateQueueState }) {
    const batch = new AbortController();
    const batchSignal = AbortSignal.any([signal, batch.signal]);
    const slots = new Map();
    const running = new Map();
    let failedAt = parts.length;
    let next = 0;
    const startIndex = retry?.startIndex ?? 0;

    function launch(index) {
        const { text, request, existing } = parts[index];
        const controller = new AbortController();
        const partSignal = AbortSignal.any([batchSignal, controller.signal]);
        const slot = { controller, chunks: [], cached: false, append: null };
        slots.set(index, slot);
        function receive(chunk) {
            if (partSignal.aborted) return;
            if (slot.append) slot.append(chunk);
            else slot.chunks.push(chunk);
        }
        function onProgress({ state }) {
            if (state !== 'cached' || partSignal.aborted) return;
            slot.cached = true;
            if (slot.append) updateQueueState({ status: 'cached', cached: true });
        }
        const key = buildCacheKey(request);
        const duplicate = running.get(key);
        const audio = duplicate || synthesizeRequest(text, request, { signal: partSignal, onProgress }, cache, receive, existing);
        if (!duplicate) running.set(key, audio);
        // Observe failures immediately; surface them when their place in the text
        // is reached. Earlier parts keep playing, later requests are cancelled.
        slot.done = (async () => {
            try {
                const blob = await audio;
                partSignal.throwIfAborted();
                if (duplicate) receive(new Uint8Array(await blob.arrayBuffer()));
            } catch (error) {
                if (!partSignal.aborted) {
                    slot.error = error;
                    slot.chunks.length = 0;
                    failedAt = Math.min(failedAt, index);
                    for (const [i, later] of slots) if (i > failedAt) later.controller.abort();
                }
                return error;
            } finally {
                if (!duplicate) running.delete(key);
            }
        })();
    }

    updateState({ totalSegments: startIndex + parts.length, currentSegment: startIndex, status: 'sending', error: '', cached: false });
    for (const [index, { text }] of parts.entries()) {
        if (batchSignal.aborted) break;
        const segmentIndex = startIndex + index;
        player.enqueue({
            id: `msg-${messageId}-batch-${batchId}-seg-${segmentIndex}`, messageId, segmentIndex, batchId, text,
            streamFactory: () => ({
                mimeType: MP3_MIME,
                abort: () => batch.abort(),
                async start(append, end) {
                    if (batchSignal.aborted) return;
                    // Only the actual player's turn opens the next window. A queued
                    // floor, or a finished prefetch, cannot start more paid requests.
                    while (next < Math.min(index + WINDOW, failedAt)) launch(next++);
                    const slot = slots.get(index);
                    if (slot.error) throw slot.error;
                    updateQueueState({ status: slot.cached ? 'cached' : 'sending', cached: slot.cached,
                        text, textLength: text.length, updatedAt: Date.now() });
                    slot.append = append;
                    for (const chunk of slot.chunks) append(chunk);
                    slot.chunks.length = 0;
                    const error = await slot.done;
                    slots.delete(index);
                    if (error) throw error;
                    if (!batchSignal.aborted) end();
                },
                onError(error) {
                    batch.abort();
                    if (signal.aborted) return;
                    player.queue = player.queue.filter(item => item.messageId !== messageId || item.batchId !== batchId);
                    updateState({
                        status: 'error', currentSegment: segmentIndex + 1,
                        error: error instanceof Error && !(error instanceof DOMException) ? describeError(error) : FISH_COPY.invalidAudio,
                        // Keep the unplayed text and its boundaries, not the old request, account or audio.
                        retry: { startIndex: segmentIndex, parts: parts.slice(index).map(({ sourceIndex, text }) => ({ sourceIndex, text })) },
                    });
                },
            }),
        });
    }
}

export function enqueueMessage(options) {
    const { player, signal, updateState } = options;
    if (signal.aborted) return;
    if (!globalThis.MediaSource?.isTypeSupported(MP3_MIME)) {
        updateState({ status: 'error', error: FISH_COPY.streamingUnavailable });
        return;
    }
    updateState({ status: 'sending', error: '' });
    // Cache lookups are asynchronous. Reserve message order before looking up the
    // first block, so a later, short floor cannot jump ahead of this long floor.
    const queued = Promise.resolve(planning.get(player)).then(async () => {
        if (signal.aborted) return;
        const parts = await plan(options);
        if (!signal.aborted) enqueueParts(parts, options);
    }).catch(error => {
        if (!signal.aborted) updateState({ status: 'error', error: describeError(error) });
    });
    planning.set(player, queued);
    return queued.finally(() => { if (planning.get(player) === queued) planning.delete(player); });
}
