import https from 'node:https';
import http from 'node:http';
import { Buffer } from 'node:buffer';
import { pinPublicAddress } from '../../shared/server/public-network.mjs';

const MAX_CATALOG_BYTES = 2 * 1024 * 1024;
const relayFailure = (code, status) => Object.assign(new Error(code), { code, status });

export const errorResult = (status, code) => ({ status, json: { code } });
export const onlyKeys = (object, allowed) => object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(key => allowed.includes(key));

export function streamTtsResult(stream, contentType) {
    // Keep the first audio chunk moving through the host and reverse proxies.
    return { stream, headers: {
        'Content-Type': contentType, 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no',
    } };
}

// Called only with a provider-built URL, method, headers and body, never a caller-supplied fetch envelope.
export async function requestPublicTts({ url, method = 'GET', body, headers }, clientSignal, timeout) {
    const signal = AbortSignal.any([clientSignal, AbortSignal.timeout(timeout)]);
    const target = new URL(url);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) throw relayFailure('destination_not_public', 400);
    const lookup = await pinPublicAddress(target);
    signal.throwIfAborted();
    const outgoingHeaders = { ...headers, 'Accept-Encoding': 'identity' };
    if (body !== undefined) outgoingHeaders['Content-Length'] = Buffer.byteLength(body);
    const upstream = await new Promise((resolve, reject) => {
        const transport = target.protocol === 'http:' ? http : https;
        const outgoing = transport.request(target, { method, headers: outgoingHeaders, signal, lookup, agent: false }, resolve);
        outgoing.on('error', reject);
        outgoing.end(body);
    });
    const status = upstream.statusCode;
    if (status < 200 || status >= 300) {
        upstream.destroy();
        // Never follow redirects or forward upstream headers/error bodies.
        throw relayFailure('upstream_http', status >= 400 ? status : 502);
    }
    const encoding = upstream.headers['content-encoding'];
    if (encoding && encoding !== 'identity') {
        upstream.destroy();
        throw relayFailure('invalid_payload', 502);
    }
    return upstream;
}

export async function readTtsCatalog(stream) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of stream) {
        bytes += chunk.length;
        if (bytes > MAX_CATALOG_BYTES) throw new Error('Catalog exceeds its size limit');
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
