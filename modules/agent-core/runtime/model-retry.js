import { APIConnectionError as OpenAIConnectionError, APIUserAbortError as OpenAIAbortError } from 'openai/core/error';
import { APIConnectionError as AnthropicConnectionError, APIUserAbortError as AnthropicAbortError } from '@anthropic-ai/sdk/core/error';

export const MODEL_RETRY_LIMIT = 3;
export const REFUSAL_RETRY_LIMIT = 2;
export const MAX_DELAY_MS = 10000;
const PERMANENT_CODES = new Set(['insufficient_quota', 'billing_hard_limit_reached', 'invalid_api_key', 'authentication_error', 'permission_error', 'invalid_request_error', 'context_length_exceeded']);
const UNCERTAIN_CODES = new Set(['server_error', 'internal_server_error', 'api_error', 'ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN']);
const REJECTED_CODES = new Set(['rate_limit_exceeded', 'rate_limit_error', 'overloaded_error']);

export function modelErrorKind(error) {
    const seen = new Set();
    for (let current = error; current && !seen.has(current); current = current.cause) {
        seen.add(current);
        if (current.name === 'AbortError' || current instanceof OpenAIAbortError || current instanceof AnthropicAbortError) return null;
        if (current.code === 'AGENT_RESPONSE_REFUSED') return 'refusal';
        const codes = [current.code, current.type, current.error?.code, current.error?.type,
            ...(current.code === 'OPENAI_RESPONSES_FAILED' ? [current.reason] : [])];
        if (codes.some(code => PERMANENT_CODES.has(code))) return null;
        const status = [current.status ?? current.httpStatus, ...[current.code, current.error?.code].filter(code => typeof code === 'number')]
            .map(Number).find(value => value >= 400 && value <= 599);
        // A timeout or a gateway failure can follow a complete, billable upload.
        if (status !== undefined) return status === 429 ? 'transient' : status === 408 || status >= 500 ? 'uncertain' : null;
        if (codes.some(code => REJECTED_CODES.has(code))) return 'transient';
        if (current instanceof OpenAIConnectionError || current instanceof AnthropicConnectionError
            || codes.some(code => UNCERTAIN_CODES.has(code)) || current.name === 'TimeoutError') return 'uncertain';
    }
    return null;
}

export function retryAfterMs(error) {
    const headers = error?.headers;
    if (!headers) return undefined;
    const value = name => typeof headers.get === 'function' ? headers.get(name) : headers[name];
    const milliseconds = value('retry-after-ms');
    if (milliseconds != null && Number.isFinite(Number(milliseconds)) && Number(milliseconds) > 0) return Number(milliseconds);
    const raw = value('retry-after');
    if (raw == null) return undefined;
    const seconds = Number(raw);
    const delay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(raw) - Date.now();
    return Number.isFinite(delay) && delay > 0 ? delay : undefined;
}

export function waitForModelRetry(delayMs, signal) {
    signal?.throwIfAborted();
    return new Promise((resolve, reject) => {
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', abort); resolve(); }, delayMs);
        signal?.addEventListener('abort', abort, { once: true });
    });
}

export const retryDelayMs = (attempt, random = Math.random) => Math.min(500 * 2 ** attempt * (0.9 + 0.2 * random()), MAX_DELAY_MS);

// Google GenAI drops response headers. Observe the delay without consuming the body.
export function createModelTransport(claimFallback) {
    let cooldown, legacySystemInInput = false;
    return Object.freeze({
        get legacySystemInInput() { return legacySystemInInput; },
        set legacySystemInInput(value) { legacySystemInInput = value; },
        get cooldown() { return cooldown; },
        claimFallback,
        async fetch(...args) {
            cooldown = undefined;
            const response = await globalThis.fetch(...args);
            if (!response.ok) cooldown = retryAfterMs(response);
            return response;
        },
    });
}

// Only internal callers can bind a budget to a specific input. No extra public
// options, raw SDK errors or keys are exposed. One transport per logical update.
const pending = new WeakMap();
/**
 * @param {() => boolean} claimFallback
 * @param {() => void} [onDispatch] Called at the provider send boundary, after local validation.
 */
export function createModelAttempts(claimFallback, onDispatch) {
    const transport = createModelTransport(claimFallback);
    let failure;
    return {
        bind(input) {
            failure = undefined;
            pending.set(input, { transport, onDispatch, failed(error) {
                failure = { kind: modelErrorKind(error), delayMs: retryAfterMs(error) ?? transport.cooldown };
            } });
            return input;
        },
        info(error) {
            return failure ?? { kind: modelErrorKind(error), delayMs: retryAfterMs(error) };
        },
    };
}
export function takeModelAttempt(input) {
    const attempt = pending.get(input);
    pending.delete(input);
    return attempt;
}
