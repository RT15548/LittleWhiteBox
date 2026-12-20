import { setHostRequestHeadersProvider } from '../../shared/host-request-headers.js';

// Contract (user's design notes): the document survives under a filename the
// SillyTavern files API accepts, follows a card rename and is removed with the card.
export function accountServer(t, onRequest = async () => {}) {
    const files = new Map();
    setHostRequestHeadersProvider(() => ({}));
    t.mock.method(globalThis, 'fetch', async (url, options = {}) => {
        await onRequest(url, options);
        if (url === '/api/files/upload') {
            const { name, data } = JSON.parse(options.body);
            // validateAssetFileName in SillyTavern src/endpoints/assets.js
            if (!/^[a-zA-Z0-9_\-.]+$/.test(name)) return new Response('', { status: 400 });
            files.set(name, new TextDecoder().decode(Uint8Array.from(atob(data), char => char.charCodeAt(0))));
            return new Response('{}');
        }
        if (url === '/api/files/delete') {
            const name = JSON.parse(options.body).path.replace('user/files/', '');
            return new Response('', { status: files.delete(name) ? 200 : 404 });
        }
        const name = decodeURIComponent(new URL(url, 'http://host').pathname.replace('/user/files/', ''));
        return files.has(name) ? new Response(files.get(name)) : new Response('', { status: 404 });
    });
    return files;
}
