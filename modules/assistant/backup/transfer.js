import { getHostRequestHeaders } from '../../../shared/host-request-headers.js';
import { BACKUP_COPY as C } from './copy.js';
import { BACKUP_MAX_BYTES } from './limits.js';
import { runPackageTask } from './package-task.js';
import { readBackup, replaceFromBackup } from './repository.js';

const FILENAME = 'LWB_AssistantBackup.zip';
const URL_PATH = '/user/files/' + FILENAME;

function toBase64(bytes) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve(reader.result.slice(reader.result.indexOf(',') + 1));
        reader.readAsDataURL(new Blob([bytes]));
    });
}

async function download(signal, onDownload) {
    const response = await fetch(URL_PATH, { headers: await getHostRequestHeaders(), cache: 'no-store', signal });
    if (!response.ok) throw new Error(response.status === 404 ? C.missing : C.http(response.status));
    return readBackupBytes(response, { onDownload });
}

export async function readBackupBytes(response, { maxBytes = BACKUP_MAX_BYTES, onDownload } = {}) {
    const header = response.headers.get('content-length');
    const length = header !== null && /^\d+$/.test(header) ? Number(header) : null;
    if (length !== null && length > maxBytes) {
        await response.body?.cancel();
        throw new Error(C.tooLarge);
    }
    if (!response.body) throw new Error(C.invalid);
    // Fetch yields decoded bytes. An HTTP-compressed length cannot size the ZIP buffer.
    const encoding = response.headers.get('content-encoding')?.toLowerCase();
    if (length !== null && (!encoding || encoding === 'identity')) {
        const bytes = new Uint8Array(length);
        let offset = 0;
        onDownload?.(offset, length);
        await response.body.pipeTo(new WritableStream({
            write(chunk) {
                if (chunk.byteLength > length - offset) throw new Error(C.invalid);
                bytes.set(chunk, offset);
                offset += chunk.byteLength;
                onDownload?.(offset, length);
            },
        }));
        if (offset !== length) throw new Error(C.invalid);
        return bytes;
    }
    // Let the browser spool an unknown-length body as a Blob instead of retaining JS chunks.
    let received = 0;
    let limitError;
    const stream = response.body.pipeThrough(new TransformStream({
        transform(chunk, controller) {
            received += chunk.byteLength;
            if (received > maxBytes) {
                limitError = new Error(C.tooLarge);
                throw limitError;
            }
            controller.enqueue(chunk);
        },
    }));
    // Chromium reports a generic network error from blob() when its input stream errors.
    const blob = await new Response(stream).blob().catch(error => { throw limitError ?? error; });
    return new Uint8Array(await blob.arrayBuffer());
}

export async function uploadBackup(sessionId, signal) {
    const bytes = await runPackageTask('encode', await readBackup(sessionId), signal);
    const headers = await getHostRequestHeaders();
    const body = JSON.stringify({ name: FILENAME, data: await toBase64(bytes) });
    signal.throwIfAborted();
    let response, uploadError;
    try {
        response = await fetch('/api/files/upload', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body, signal });
        if (response.ok && '/' + String((await response.json())?.path || '').replace(/^\//, '') === URL_PATH) return;
    } catch (error) { uploadError = error; }
    if (response && !response.ok) throw new Error(C.http(response.status));
    if (signal.aborted) throw new Error(C.unknown, { cause: uploadError });
    try {
        const remote = await download(signal);
        if (remote.length === bytes.length && remote.every((byte, i) => byte === bytes[i])) return;
    } catch (cause) { throw new Error(C.unknown, { cause }); }
    throw new Error(C.unknown, { cause: uploadError });
}

export async function restoreBackup(sessionId, signal, { onDownload, onUnpack, beforeReplace }) {
    const bytes = await download(signal, onDownload);
    onUnpack();
    const backup = await runPackageTask('decode', bytes, signal);
    await beforeReplace();
    signal.throwIfAborted();
    return { sessionId: await replaceFromBackup(sessionId, backup), data: backup.data };
}
