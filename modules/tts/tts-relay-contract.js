export const CONNECTIONS = Object.freeze({ direct: 'direct', server: 'server' });
export const TTS_OPERATIONS = Object.freeze({ search: 'search', speak: 'speak', models: 'models' });

export function resolveTtsBase(value, officialUrl, viaServer) {
    const url = new URL(value.trim() || officialUrl);
    if ((url.protocol !== 'https:' && (viaServer || url.protocol !== 'http:')) ||
        url.username || url.password || url.search || url.hash) {
        throw new TypeError('Invalid TTS API base');
    }
    return url.origin + url.pathname.replace(/\/+$/, '');
}
