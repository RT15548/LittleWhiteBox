import { buildTtsV3Body } from './request-body.js';
import { buildSeed3Body, SEED3_MODEL } from './seed3.js';
import { sha256 } from '../../../../libs/js-sha256.mjs';

function hashString(input) {
    let hash = 0x811c9dc5;
    for (let i = 0; i < input.length; i++) {
        hash ^= input.charCodeAt(i);
        hash += (hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24);
    }
    return (hash >>> 0).toString(16);
}

export function buildCacheKey(params) {
    if (params.resourceId === SEED3_MODEL) {
        const key = { resourceId: SEED3_MODEL, account: params.cacheAccount, speaker: params.speaker, body: buildSeed3Body(params) };
        return `tts3:${sha256(JSON.stringify(key))}`;
    }
    const payload = {
        providerMode: params.providerMode || 'auth',
        body: buildTtsV3Body(params),
        resourceId: params.resourceId ?? '',
        freeSpeed: params.freeSpeed ?? null,
        appId: params.appId ?? '',
    };
    return `tts:${hashString(JSON.stringify(payload))}`;
}
