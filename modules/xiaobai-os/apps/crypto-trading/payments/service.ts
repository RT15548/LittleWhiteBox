import { available, project } from '../../../domains/crypto-trading/ledger.js';
import type { PaymentRecord, ReceiptClaim } from '../../../domains/crypto-trading/types.js';
import { createStorageId } from '../../../kernel/identity.js';
import type { TradingService } from '../application/service.js';
import { errorText } from '../copy.js';
import { ACCOUNT_PATTERN, PAYMENT_PATTERN, accountId, createAccountKey, parseAccountBackup, parseTransfer } from './protocol.js';
import { createTransferClient } from './client.js';

export function createPayments(service: TradingService, changed: () => void, request = createTransferClient()) {
    let busy = false, error = '', queue: Promise<unknown> = Promise.resolve(), active: AbortController | null = null;
    function view(state = project(service.data())) {
        const { transferKey, transferRegistered } = service.data();
        return { account: transferKey ? accountId(transferKey) : '', registered: !!transferRegistered, busy, error, items: state.payments.slice().reverse() };
    }
    function check(guard: () => boolean) { if (!guard()) { throw new Error('trade_activation'); } }
    async function register(key: string, guard: () => boolean, signal: AbortSignal, preservedKey?: string) {
        check(guard);
        const result = await request(key, 'PUT', '/v1/account', signal);
        if ((result.account as { id?: string })?.id !== accountId(key)) { throw new Error('payment_protocol'); }
        check(guard);
        await service.confirmTransferKey(key, guard, preservedKey); changed();
    }
    async function identity(guard: () => boolean, signal: AbortSignal) {
        check(guard);
        if (!service.data().transferKey) { await service.reserveTransferKey(createAccountKey(), guard); }
        check(guard);
        const { transferKey: key, transferRegistered } = service.data();
        if (!key) { throw new Error('payment_account'); }
        if (!transferRegistered) { await register(key, guard, signal); check(guard); }
        return key;
    }
    async function dispatch(key: string, p: PaymentRecord, guard: () => boolean, signal: AbortSignal) {
        check(guard);
        if (p.sender !== accountId(key)) { throw new Error('payment_account'); }
        const result = await request(key, 'PUT', `/v1/transfers/${p.id}`, signal, { recipient: p.recipient, quantity: p.quantity });
        const r = parseTransfer(result.transfer);
        if (r.id !== p.id || r.sender !== p.sender || r.recipient !== p.recipient || r.quantity !== p.quantity) { throw new Error('payment_protocol'); }
        check(guard);
        await service.commit(`payment-confirm:${p.id}`, () => [{ kind: 'payment-confirm', id: `payment-confirm:${p.id}`, at: r.createdAt, transferId: p.id }], guard);
        changed();
    }
    async function settleClaim(key: string, claim: ReceiptClaim, guard: () => boolean, signal: AbortSignal) {
        check(guard);
        const path = '/v2/transfers/' + claim.transferId, body = { token: claim.token };
        const result = await request(key, 'POST', path + '/claim', signal, body);
        if (result.transfer !== null) {
            const r = parseTransfer(result.transfer);
            if (r.id !== claim.transferId || r.recipient !== accountId(key)) { throw new Error('payment_protocol'); }
            const existing = project(service.data()).payments.find(p => p.direction === 'in' && p.id === r.id);
            if (existing && (existing.sender !== r.sender || existing.recipient !== r.recipient || existing.quantity !== r.quantity)) { throw new Error('payment_protocol'); }
            if (r.state === 'pending') {
                await service.commit(`payment-in:${r.id}`, current => {
                    if (current.transferKey !== key || current.receiptClaim?.token !== claim.token) { throw new Error('trade_conflict'); }
                    return [{ kind: 'payment', direction: 'in', id: `payment-in:${r.id}`,
                        transferId: r.id, at: r.createdAt, sender: r.sender, recipient: r.recipient, quantity: r.quantity }];
                }, guard);
                changed(); check(guard);
                const ack = parseTransfer((await request(key, 'POST', path + '/ack', signal, body)).transfer);
                if (ack.id !== r.id || ack.sender !== r.sender || ack.recipient !== r.recipient
                    || ack.quantity !== r.quantity || ack.state !== 'received') { throw new Error('payment_protocol'); }
            }
        }
        // A different save won, or CF has confirmed delivery. No timer releases an uncertain claim.
        await service.setReceiptClaim(key, claim, 'finish', guard);
    }
    async function receive(key: string, guard: () => boolean, signal: AbortSignal) {
        const saved = service.data().receiptClaim;
        if (saved) { await settleClaim(key, saved, guard, signal); }
        while (true) {
            check(guard);
            const { ids } = await request(key, 'GET', '/v2/inbox', signal);
            if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && PAYMENT_PATTERN.test(id))) { throw new Error('payment_protocol'); }
            if (!ids.length) { return; }
            for (const transferId of ids) {
                const claim = { transferId, token: createStorageId() };
                await service.setReceiptClaim(key, claim, 'start', guard);
                await settleClaim(key, claim, guard, signal);
            }
        }
    }
    function run<T>(guard: () => boolean, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
        const next = queue.then(async () => {
            check(guard); active = new AbortController(); busy = true; error = ''; changed();
            try { return await work(active.signal); }
            catch (caught) { if (guard()) { error = errorText(caught); } throw caught; }
            finally { busy = false; active = null; changed(); }
        });
        queue = next.then(() => undefined, () => undefined);
        return next;
    }
    return {
        view, stop() { active?.abort(); return queue; },
        sync(guard: () => boolean) {
            return run(guard, async signal => {
                await service.recover(); check(guard);
                const key = await identity(guard, signal);
                const pending = project(service.data()).payments.filter(p => p.direction === 'out' && p.confirmedAt === null);
                // One failed outgoing receipt must not suppress independent incoming money.
                let firstFailure: unknown;
                for (const payment of pending) {
                    try { await dispatch(key, payment, guard, signal); }
                    catch (caught) { check(guard); firstFailure ??= caught; }
                }
                await receive(key, guard, signal);
                if (firstFailure) { throw firstFailure; }
            });
        },
        send(id: string, recipient: string, quantity: string, guard: () => boolean) {
            return run(guard, async signal => {
                if (!PAYMENT_PATTERN.test(id) || !ACCOUNT_PATTERN.test(recipient) || !/^[1-9][0-9]{0,63}$/.test(quantity)) { throw new Error('payment_amount'); }
                const key = await identity(guard, signal);
                const previous = project(service.data()).payments.find(p => p.id === id && p.direction === 'out');
                if (previous) {
                    if (previous.recipient !== recipient || previous.quantity !== quantity) { throw new Error('payment_conflict'); }
                    if (previous.confirmedAt === null) { await dispatch(key, previous, guard, signal); }
                    return;
                }
                const target = await request(key, 'GET', '/v1/accounts/' + recipient, signal);
                if ((target.account as { id?: string })?.id !== recipient) { throw new Error('payment_protocol'); }
                check(guard);
                await service.commit(`payment-out:${id}`, current => {
                    if (BigInt(quantity) > available(project(current)).usdt) { throw new Error('trade_balance'); }
                    return [{ kind: 'payment', id: `payment-out:${id}`, transferId: id, direction: 'out', at: Date.now(), sender: accountId(key), recipient, quantity }];
                }, guard);
                changed();
                await dispatch(key, project(service.data()).payments.find(p => p.id === id && p.direction === 'out')!, guard, signal);
            });
        },
        backup(guard: () => boolean) {
            check(guard);
            const key = service.data().transferKey;
            if (!key) { throw new Error('payment_account'); }
            return JSON.stringify({ format: 'littlewhitebox-transfer-account', version: 1, key }, null, 2);
        },
        restore(text: string, guard: () => boolean, preservedAccount?: string) {
            return run(guard, async signal => {
                const key = parseAccountBackup(text);
                await service.recover(); check(guard);
                const previous = service.data().transferKey;
                if (key !== previous || !service.data().transferRegistered) {
                    await register(key, guard, signal, previous && accountId(previous) === preservedAccount ? previous : undefined);
                }
            });
        },
        inspect(id: string, guard: () => boolean) {
            return run(guard, async signal => {
                if (!PAYMENT_PATTERN.test(id) || !service.data().transferKey) { throw new Error('payment_account'); }
                const key = service.data().transferKey!;
                const result = parseTransfer((await request(key, 'GET', '/v1/transfers/' + id, signal)).transfer);
                if (result.id !== id || (result.sender !== accountId(key) && result.recipient !== accountId(key))) { throw new Error('payment_protocol'); }
                return result;
            });
        },
    };
}
