import http from 'node:http';
import https from 'node:https';
import { pinPublicAddress } from '../../../../shared/server/public-network.mjs';
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const forbiddenHeaders = new Set(['host', 'cookie', 'cookie2', 'connection', 'proxy-authorization', 'proxy-connection', 'content-length', 'transfer-encoding', 'upgrade']);

export async function publicFetch(input, options = {}, { signal, resolve } = {}) {
    let url = new URL(String(input));
    let method = String(options.method || 'GET').toUpperCase();
    let body = options.body === undefined || options.body === null ? undefined : String(options.body);
    const headers = Object.fromEntries(Object.entries(options.headers || {}).map(([name, value]) => [name.toLowerCase(), String(value)]));
    if (Object.keys(headers).some(name => forbiddenHeaders.has(name))) throw new Error('Tool fetch cannot set privileged HTTP headers');
    headers['accept-encoding'] = 'identity';
    if (body && Buffer.byteLength(body) > MAX_BODY_BYTES) throw new Error('Tool fetch request is too large');
    for (let redirect = 0; redirect <= 5; redirect += 1) {
        signal?.throwIfAborted();
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new Error('Tool fetch requires a public HTTP(S) URL');
        const lookup = await pinPublicAddress(url, resolve).catch(error => {
            if (error.code === 'destination_not_public') throw new Error('Tool fetch cannot access private or reserved networks');
            throw error;
        });
        signal?.throwIfAborted();
        const response = await new Promise((resolveResponse, reject) => {
            const request = (url.protocol === 'https:' ? https : http).request(url, {
                method, headers, signal, agent: false, lookup,
            }, resolveResponse);
            request.on('error', reject);
            request.end(body);
        });
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
            response.destroy();
            if (redirect === 5) throw new Error('Tool fetch exceeded the redirect limit');
            const next = new URL(response.headers.location, url);
            if (next.origin !== url.origin) delete headers.authorization;
            if (response.statusCode === 303 || ([301, 302].includes(response.statusCode) && method === 'POST')) {
                method = 'GET'; body = undefined; delete headers['content-type'];
            }
            url = next;
            continue;
        }
        const chunks = [];
        let bytes = 0;
        for await (const chunk of response) {
            bytes += chunk.length;
            if (bytes > MAX_BODY_BYTES) { response.destroy(); throw new Error('Tool fetch response is too large'); }
            chunks.push(chunk);
        }
        return { url: url.href, status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') };
    }
    throw new Error('Tool fetch exceeded the redirect limit');
}
