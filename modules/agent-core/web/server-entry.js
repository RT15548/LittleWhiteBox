import { Buffer } from 'node:buffer';
import { requestDirectWebJson, WebRequestError } from './http.js';
import { resolveWebProvider } from './settings.js';
import { EXA_BACKEND_OPERATIONS, WEB_BACKEND_ERROR_HEADER, WEB_REQUEST_BYTES } from './backend-contract.js';

async function requestExaBackend(operation, input, options) {
    if (!EXA_BACKEND_OPERATIONS.includes(operation) || !input || typeof input !== 'object'
        || typeof input.apiKey !== 'string' || !input.apiKey.trim()
        || !input.payload || typeof input.payload !== 'object' || Array.isArray(input.payload)
        || Object.keys(input).some(key => !['apiKey', 'payload'].includes(key))) {
        throw new WebRequestError('web_backend_invalid_request', { provider: 'exa' });
    }
    // The destination and auth header are server-owned; callers cannot forward arbitrary URLs or headers.
    const provider = resolveWebProvider({ webProvider: 'exa', exaApiKey: input.apiKey });
    return await requestDirectWebJson(provider, `/${operation}`, input.payload, { 'x-api-key': provider.apiKey },
        { ...options, redirect: 'error' });
}

export async function runExaService(operation, input, options) {
    try {
        if (Buffer.byteLength(JSON.stringify(input ?? null)) > WEB_REQUEST_BYTES) {
            throw new WebRequestError('web_backend_input_limit', { httpStatus: 413 });
        }
        return { json: await requestExaBackend(operation, input, options) };
    } catch (error) {
        if (!(error instanceof WebRequestError)) throw error;
        return {
            status: error.httpStatus || (error.code === 'web_backend_invalid_request' ? 400 : 502),
            headers: { [WEB_BACKEND_ERROR_HEADER]: '1' },
            json: { code: error.code, httpStatus: error.httpStatus, detail: error.detail },
        };
    }
}
