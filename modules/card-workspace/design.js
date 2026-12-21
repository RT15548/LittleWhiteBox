import { getHostRequestHeaders } from '../../shared/host-request-headers.js';
import { sha256 } from '../../libs/js-sha256.mjs';
import { COPY } from './copy.js';

// The host has no file listing. The check directory stores names only;
// editing one document never uploads another document's contents.
function accountDocument(prefix, extension) {
    const fileName = avatar => `LittleWhiteBox_${prefix}_${sha256(avatar)}.${extension}`;
    return {
        read: (avatar, signal) => readDocument(fileName(avatar), signal),
        save: (avatar, content, signal) => writeDocument(fileName(avatar), content, signal),
    };
}

export const designDocument = accountDocument('CardDesign', 'md');
export const { read: readDesign, save: writeDesign } = designDocument;
export const workDocument = accountDocument('CardWork', 'md');
export const checksDirectory = accountDocument('CardWork', 'json');
export const checkDocument = relative => accountDocument('CardCheck_' + sha256(relative), 'json');

function encode(content) {
    const bytes = new TextEncoder().encode(content);
    let binary = '';
    for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
    return btoa(binary);
}

async function post(url, body, signal) {
    const response = await fetch(url, { method: 'POST', headers: await getHostRequestHeaders(), body: JSON.stringify(body), signal, cache: 'no-store' });
    if (response.status === 404 && url === '/api/files/delete') return;
    if (!response.ok) throw Object.assign(new Error(url === '/api/files/delete' ? COPY.designDeleteFailed : COPY.designWriteFailed), { status: response.status });
}

async function readDocument(name, signal) {
    const response = await fetch(`/user/files/${name}?v=${Date.now()}`, { headers: await getHostRequestHeaders(), signal, cache: 'no-store' });
    if (response.status === 404) return null;
    if (!response.ok) throw Object.assign(new Error(COPY.designReadFailed), { status: response.status });
    return response.text();
}

// The server rejects empty uploads; an emptied document means the card has none.
async function writeDocument(name, content, signal) {
    if (!content.trim()) return post('/api/files/delete', { path: `user/files/${name}` }, signal);
    return post('/api/files/upload', { name, data: encode(content) }, signal);
}
