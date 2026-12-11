import { mediaFailure, MediaApiError } from '../../shared/media-api.js';

/** Disabling TTS cancels all external downloads, including a late cache result. */
export function createTtsExternalSynthesis({ isEnabled, synthesize }) {
    const requests = new Set();
    let closed = false;
    return {
        async synthesize(text, options = {}, purpose = 'public', onChunk) {
            if (closed || !isEnabled()) throw new MediaApiError('disabled');
            if (!options || typeof options !== 'object' || Array.isArray(options)) throw new MediaApiError('invalid_request');
            if (options.signal !== undefined && (typeof options.signal?.addEventListener !== 'function' || typeof options.signal?.aborted !== 'boolean')) throw new MediaApiError('invalid_request', { field: 'signal' });
            if (options.onProgress !== undefined && typeof options.onProgress !== 'function') throw new MediaApiError('invalid_request', { field: 'onProgress' });
            const controller = new AbortController();
            const abort = () => controller.abort();
            if (options.signal?.aborted) abort();
            else options.signal?.addEventListener('abort', abort, { once: true });
            requests.add(controller);
            try {
                controller.signal.throwIfAborted();
                const blob = await synthesize(text, { ...options, signal: controller.signal }, purpose, onChunk);
                controller.signal.throwIfAborted();
                if (closed || !isEnabled()) throw new MediaApiError('disabled');
                return blob;
            } catch (error) { throw purpose === 'public' ? mediaFailure(error, controller.signal) : error; }
            finally {
                requests.delete(controller);
                options.signal?.removeEventListener('abort', abort);
            }
        },
        dispose() {
            closed = true;
            for (const request of requests) request.abort();
            requests.clear();
        },
    };
}
