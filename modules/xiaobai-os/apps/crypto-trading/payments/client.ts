import { TRANSFER_SERVICE } from './protocol.js';

export function createTransferClient(send: typeof fetch = (...args) => fetch(...args)) {
    return async function request(key: string, method: string, path: string, signal: AbortSignal, body?: unknown): Promise<Record<string, unknown>> {
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) { controller.abort(); }
        const timeout = setTimeout(abort, 15_000);
        try {
            const response = await send(TRANSFER_SERVICE + path, { method, signal: controller.signal, credentials: 'omit', redirect: 'error',
                headers: { Authorization: 'Bearer ' + key, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
            let result;
            try { result = await response.json(); } catch { throw new Error('payment_protocol'); }
            if (!response.ok) {
                const code = result?.error?.code;
                if (path === '/v2/inbox' && code === 'not_found') { throw new Error('payment_upgrade'); }
                throw new Error(code === 'recipient_missing' ? 'payment_recipient' : code === 'conflict' ? 'payment_conflict'
                    : code === 'unauthorized' || code === 'account_missing' ? 'payment_account' : 'payment_network');
            }
            if (!result || typeof result !== 'object' || Array.isArray(result)) { throw new Error('payment_protocol'); }
            return result;
        } catch (error) {
            if (error instanceof Error && error.message.startsWith('payment_')) { throw error; }
            throw new Error(signal.aborted ? 'trade_activation' : 'payment_network');
        } finally { clearTimeout(timeout); signal.removeEventListener('abort', abort); }
    };
}
