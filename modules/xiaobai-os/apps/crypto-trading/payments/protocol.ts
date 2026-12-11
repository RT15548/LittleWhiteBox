import { sha256 } from 'js-sha256';

export const TRANSFER_SERVICE = 'https://littlewhitebox-transfers.81052813.workers.dev';
export const ACCOUNT_PATTERN = /^xb_[0-9a-f]{64}$/;
export const KEY_PATTERN = /^[0-9a-f]{64}$/;
export const PAYMENT_PATTERN = /^[0-9a-f]{32}$/;
export const accountId = (key: string) => 'xb_' + sha256(key);
export const createAccountKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), v => v.toString(16).padStart(2, '0')).join('');
export interface RemoteTransfer {
    id: string; sender: string; recipient: string; quantity: string; createdAt: number; receivedAt: number | null; state: 'pending' | 'received';
}
export function parseTransfer(value: unknown): RemoteTransfer {
    const r = value as RemoteTransfer;
    if (!r || !PAYMENT_PATTERN.test(r.id) || !ACCOUNT_PATTERN.test(r.sender) || !ACCOUNT_PATTERN.test(r.recipient)
        || typeof r.quantity !== 'string' || !/^[1-9][0-9]{0,63}$/.test(r.quantity)
        || !Number.isSafeInteger(r.createdAt) || r.createdAt < 0
        || (r.receivedAt !== null && (!Number.isSafeInteger(r.receivedAt) || r.receivedAt < 0))
        || r.state !== (r.receivedAt === null ? 'pending' : 'received')) { throw new Error('payment_protocol'); }
    return r;
}
export function parseAccountBackup(text: string): string {
    let value;
    try { value = JSON.parse(text); } catch { throw new Error('payment_backup'); }
    if (value?.format !== 'littlewhitebox-transfer-account' || value.version !== 1 || typeof value.key !== 'string' || !KEY_PATTERN.test(value.key)) {
        throw new Error('payment_backup');
    }
    return value.key;
}
