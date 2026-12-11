import type { TradingData } from '../../../domains/crypto-trading/types.js';
import { emptyTradingState, replayEvent, settleFunding } from '../../../domains/crypto-trading/ledger.js';
import type { TradingDataV1 } from './v1.js';
import type { TradingDataV2 } from './v2.js';

// Local BTC-only user partition shipped immediately before multi-symbol support.
// Exit: remove when no V1 user files remain. This runs only at the partition boundary.
function upgradeV1(old: TradingDataV1): TradingDataV2 {
    if (!Array.isArray(old.events)) { throw new Error('trade_invalid'); }
    const events: TradingDataV2['events'] = old.events.map(event => {
        if (event.kind === 'order') { return { ...event, order: { ...event.order, symbol: 'BTCUSDT' } }; }
        if (event.kind === 'funding' || event.kind === 'liquidate' || event.kind === 'check') { return { ...event, symbol: 'BTCUSDT' }; }
        return event;
    });
    return { version: 2, events };
}
// Old charges used available funds at append time. Freeze that exact split once,
// so upgrading cannot change an already settled balance or position.
export function upgradeTrading(value: unknown): unknown {
    if (!value || typeof value !== 'object' || !('version' in value)) { return value; }
    const old = value.version === 1 ? upgradeV1(value as TradingDataV1) : value.version === 2 ? value as TradingDataV2 : null;
    if (!old) { return value; }
    const state = emptyTradingState();
    const events = old.events.map(event => {
        const converted = event.kind === 'funding' ? settleFunding(state, event, 0n) : event;
        replayEvent(state, converted);
        return converted;
    });
    return { ...old, version: 3, events } satisfies TradingData;
}
