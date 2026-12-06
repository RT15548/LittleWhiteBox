import { encodeBackup, decodeBackup } from './package.js';

self.onmessage = async ({data: { operation, value }}) => {
    try {
        if (operation === 'encode') {
            const bytes = await encodeBackup(value);
            self.postMessage({ value: bytes }, [bytes.buffer]);
        } else {
            self.postMessage({ value: decodeBackup(value) });
        }
    } catch (error) {
        self.postMessage({ error: String(error?.message || error) });
    }
};
