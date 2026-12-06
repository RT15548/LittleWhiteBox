import { BACKUP_COPY as C } from './copy.js';

// One worker per explicit transfer. Releasing or cancelling it also releases
// the uncompressed archive, hashes and compression buffers on small devices.
export function runPackageTask(operation, value, signal) {
    signal.throwIfAborted();
    const worker = new Worker(new URL('./package-worker.js', import.meta.url), { type: 'module' });
    let abort;
    return new Promise((resolve, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
        worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data.value);
        worker.onerror = event => reject(new Error(event.message));
        worker.onmessageerror = () => reject(new Error(C.unreadable));
        worker.postMessage({ operation, value }, operation === 'decode' ? [value.buffer] : []);
    }).finally(() => {
        signal.removeEventListener('abort', abort);
        worker.terminate();
    });
}

