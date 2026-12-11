import type { PartitionRegistration } from '../../kernel/contracts.js';
import { emptyTrading, validateTrading } from '../../domains/crypto-trading/ledger.js';
import type { TradingData } from '../../domains/crypto-trading/types.js';
import { CRYPTO_APP } from './descriptor.js';
import { upgradeTrading } from './storage/upgrade.js';
export const CRYPTO_PARTITION: PartitionRegistration<TradingData> = {
    key: CRYPTO_APP.id, ownerId: CRYPTO_APP.id, storage: 'user', schemaVersion: 3, createInitial: emptyTrading,
    parse(value) {
        try { const current = upgradeTrading(value); validateTrading(current); return { ok: true, value: structuredClone(current) }; }
        catch (error) { return { ok: false, error: { code: 'partition_invalid', message: error instanceof Error ? error.message : 'trade_invalid' } }; }
    },
    serialize(value) { validateTrading(value); return structuredClone(value); },
};
