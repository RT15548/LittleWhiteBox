import { units } from '../../../domains/crypto-trading/money.js';
import type { Stops } from '../../../domains/crypto-trading/types.js';

export function readUnits(text: string) {
    return /^(?:\d+|\d*\.\d{1,8})$/.test(text) ? units(text.startsWith('.') ? '0' + text : text) : 0n;
}
export function stopValues(profit: string, loss: string): Stops {
    return { ...(profit ? { takeProfit: String(readUnits(profit)) } : {}), ...(loss ? { stopLoss: String(readUnits(loss)) } : {}) };
}
