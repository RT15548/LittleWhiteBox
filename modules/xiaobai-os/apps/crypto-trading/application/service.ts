import { ECONOMY_TRANSACTION_CAPABILITY, type EconomyReadCapability } from '../../../capabilities/economy/index.js';
import type { PartitionStore, XiaobaiOsFileControls } from '../../../kernel/contracts.js';
import { available, emptyTrading, project, validateTrading } from '../../../domains/crypto-trading/ledger.js';
import { crossAccount } from '../../../domains/crypto-trading/margin.js';
import { UNIT, amount } from '../../../domains/crypto-trading/money.js';
import type { Event, Marks, ReceiptClaim, TradingData } from '../../../domains/crypto-trading/types.js';
import { COPY } from '../copy.js';

export function createTradingService(store: PartitionStore<TradingData>, files: XiaobaiOsFileControls, economy: EconomyReadCapability) {
    let queue: Promise<unknown> = Promise.resolve();
    const serial = <T>(work: () => Promise<T>): Promise<T> => {
        const next = queue.then(work, work);
        queue = next.then(() => undefined, () => undefined);
        return next;
    };
    let snapshot = store.peekCurrent()?.value ?? emptyTrading();
    const unsubscribe = store.subscribe(next => { snapshot = next.value ?? emptyTrading(); });
    const data = () => snapshot;
    async function prepare() { if (!economy.isOpen()) { await economy.ensureOpen(); } await store.read(); }
    async function commit(id: string, create: (current: TradingData) => Event[], guard?: () => boolean): Promise<void> {
        return serial(async () => {
            const result = await store.transact(tx => {
                if (guard && !guard()) { throw new Error('trade_activation'); }
                const current = tx.currentOrInitial();
                if (current.events.some(e => e.id === id)) { return; }
                const ledger = tx.useCapability(ECONOMY_TRANSACTION_CAPABILITY);
                const exchanges = current.events.filter((e): e is Extract<Event, { kind: 'exchange' }> => e.kind === 'exchange');
                const owned = ledger.listOwnedTransactions();
                if (owned.length !== exchanges.length || exchanges.some(e => !owned.some(t => t.actionId === e.id && t.amount === Math.abs(e.coins)
                    && t.fromAccountId === (e.coins > 0 ? 'player' : 'counterparty:crypto-trading:exchange')
                    && t.toAccountId === (e.coins > 0 ? 'counterparty:crypto-trading:exchange' : 'player')))) { throw new Error('trade_invalid'); }
                const events = create(current);
                if (!events.length) { return; }
                for (const event of events) {
                    if (event.kind === 'exchange') {
                        if (event.coins > 0 && event.coins > ledger.getPlayerBalance()) { throw new Error('trade_balance'); }
                        if (event.coins < 0 && available(project(current)).usdt < -BigInt(event.coins) * UNIT) { throw new Error('trade_balance'); }
                        ledger.postAction({ legs: [{ actionId: event.id, idempotencyKey: event.id, sourceId: event.id,
                            fromAccountId: event.coins > 0 ? 'player' : 'counterparty:crypto-trading:exchange',
                            toAccountId: event.coins > 0 ? 'counterparty:crypto-trading:exchange' : 'player',
                            amount: Math.abs(event.coins), kind: 'crypto_exchange', title: COPY.walletExchange }] });
                    }
                }
                const next = { ...current, events: [...current.events, ...events] };
                validateTrading(next); tx.replace(next);
            }, { commitGuard: guard, discardRejectedCandidate: true });
            if (result.status !== 'confirmed' && result.status !== 'unchanged') { throw new Error(`trade_${result.status === 'failed' ? 'conflict' : result.status}`); }
        });
    }
    function updatePaymentData(edit: (current: TradingData) => TradingData | undefined, guard?: () => boolean) {
        return serial(async () => {
            const result = await store.transact(tx => {
                if (guard && !guard()) { throw new Error('trade_activation'); }
                const next = edit(tx.currentOrInitial());
                if (next) { validateTrading(next); tx.replace(next); }
            }, { commitGuard: guard, discardRejectedCandidate: true });
            if (result.status !== 'confirmed' && result.status !== 'unchanged') { throw new Error(`trade_${result.status === 'failed' ? 'conflict' : result.status}`); }
        });
    }
    return { data, prepare, read: () => store.read(), commit, files, economy, dispose: unsubscribe,
        reserveTransferKey(key: string, guard: () => boolean) {
            return updatePaymentData(current => current.transferKey ? undefined : { ...current, transferKey: key }, guard);
        },
        confirmTransferKey(key: string, guard: () => boolean, preservedKey?: string) {
            return updatePaymentData(current => {
                if (current.transferKey === key) {
                    if (current.transferRegistered) { return; }
                } else {
                    if (current.receiptClaim || project(current).payments.some(p => p.direction === 'out' && p.confirmedAt === null)) { throw new Error('payment_pending'); }
                    if (current.transferKey && current.transferKey !== preservedKey) { throw new Error('payment_backup_required'); }
                }
                return { ...current, transferKey: key, transferRegistered: true };
            }, guard);
        },
        setReceiptClaim(key: string, claim: ReceiptClaim, operation: 'start' | 'finish', guard: () => boolean) {
            return updatePaymentData(current => {
                if (current.transferKey !== key) { throw new Error('payment_account'); }
                const saved = current.receiptClaim;
                if (operation === 'start' && !saved) { return { ...current, receiptClaim: claim }; }
                if (saved?.transferId !== claim.transferId || saved.token !== claim.token) { throw new Error('trade_conflict'); }
                if (operation === 'finish') {
                    const next = { ...current }; delete next.receiptClaim; return next;
                }
            }, guard);
        },
        exchange(id: string, coins: number, guard?: () => boolean) {
            if (!Number.isSafeInteger(coins) || coins === 0) { return Promise.reject(new Error('trade_amount')); }
            return commit(id, () => [{ kind: 'exchange', id, at: Date.now(), coins }], guard);
        },
        transfer(id: string, quantity: string, guard?: () => boolean, marks: Marks = {}) {
            return commit(id, current => {
                const q = amount(quantity), state = project(current), free = available(state);
                if (!q || (q > 0n ? q > free.usdt : -q > crossAccount(state, marks).transferable)) { throw new Error('trade_balance'); }
                return [{ kind: 'transfer', id, at: Date.now(), quantity }];
            }, guard);
        },
        recover: () => serial(async () => { await files.retryPending(); await prepare(); }),
    };
}
export type TradingService = ReturnType<typeof createTradingService>;
