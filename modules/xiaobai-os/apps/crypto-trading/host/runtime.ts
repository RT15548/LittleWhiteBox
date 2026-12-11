import type { XiaobaiOsAppActivationContext, XiaobaiOsAppRuntime } from '../../../types.js';
import { available, liquidationPrice, pnl, project, returnOnEntryMargin } from '../../../domains/crypto-trading/ledger.js';
import { amount, UNIT } from '../../../domains/crypto-trading/money.js';
import { executeOrder, MakerQueue, validateOrder } from '../../../domains/crypto-trading/orders.js';
import { RULES } from '../../../domains/crypto-trading/rules.js';
import { isSymbol, SYMBOLS, symbolMap } from '../../../domains/crypto-trading/instruments.js';
import type { Book, Event, Market, Order, Symbol, TradingData } from '../../../domains/crypto-trading/types.js';
import { applyRecoveryHistory, loadRecoveryHistory, markLiquidation, type RecoveryHistory, type RiskMark } from '../application/recovery.js';
import type { TradingService } from '../application/service.js';
import { COPY, errorText } from '../copy.js';
import { createMarket } from '../market/index.js';
import type { PositionView, RecoveryState, TradingView } from '../types.js';
import { createPayments } from '../payments/service.js';
import { CRYPTO_APP } from '../descriptor.js';

export function createTradingRuntime(service: TradingService): XiaobaiOsAppRuntime {
    let activation: XiaobaiOsAppActivationContext | null = null, initialized = false, loading = false, fault = '';
    const recovery = symbolMap<RecoveryState>(() => ({ recovering: false, failed: false, missingHistory: false, message: '' }));
    const restoreNeeded = symbolMap(() => true), processedMark = symbolMap(() => 0), fundingDue = symbolMap(() => 0);
    let operations: Promise<unknown> = Promise.resolve(), publishTimer: ReturnType<typeof setTimeout> | null = null;
    type RecoveryJob = {
        samples: RiskMark[]; running: boolean; retryAt: number; abort: AbortController;
        loaded?: { target: RiskMark; history: RecoveryHistory; gap?: boolean }; unconfirmed?: boolean;
    };
    const recoveryJobs: Partial<Record<Symbol, RecoveryJob>> = {}, historyRequests = new Set<Promise<void>>();
    let stopped = false;
    type MatchedFill = { market: Market; symbol: Symbol; events: Event[]; before: Map<string, bigint>; marks: RiskMark[]; uncertain: boolean };
    const unsettled = new Map<string, MatchedFill>();
    let fillRetry: ReturnType<typeof setTimeout> | undefined;
    const maker = new MakerQueue(), shadowBooks: Record<Market, Partial<Record<Symbol, Book>>> = { spot: {}, futures: {} };
    const matchingFrom = { spot: symbolMap(() => 0), futures: symbolMap(() => 0) };
    let cachedData: TradingData | undefined, cachedState: ReturnType<typeof project>;
    function account() {
        const data = service.data();
        if (data !== cachedData) { cachedData = data; cachedState = project(data); }
        return cachedState;
    }
    function checkpoint(events: Event[], symbol: Symbol, at: number, id: string): Event[] {
        if (events.some(e => e.kind === 'fill')) {
            events.push({ kind: 'check', symbol, id: `${id}:mark`, at, price: market.quotes.futures[symbol].mark, nextFunding: fundingDue[symbol] });
        }
        return events;
    }
    function serialize<T>(work: () => Promise<T>, marketOperation = true): Promise<T> {
        const result = operations.then(work, work);
        operations = result.then(() => undefined, error => { if (marketOperation) { fault = errorText(error); emit(); } });
        return result;
    }
    function background(work: () => Promise<unknown>) { void serialize(work).catch(error => { console.error('[LittleWhiteBox] crypto-trading', error); }); }
    function armFillRetry() {
        if (stopped || fillRetry || !unsettled.size) { return; }
        fillRetry = setTimeout(() => {
            fillRetry = undefined;
            for (const batch of unsettled.values()) { background(() => retryFill(batch)); }
        }, RULES.quoteLifetime);
    }
    async function writeFill(batch: MatchedFill) {
        // A real fill ID is in the ledger, including spot fills without a checkpoint.
        await service.commit(batch.events[0].id, current => {
            const state = current === cachedData ? cachedState : project(current);
            if ([...batch.before].some(([id, remaining]) => state.orders.find(o => o.id === id)?.remaining !== remaining)) {
                throw new Error('trade_revision');
            }
            return batch.events;
        });
    }
    async function retryFill(batch: MatchedFill) {
        const key = batch.market + ':' + batch.symbol;
        if (unsettled.get(key) !== batch) { return; }
        try {
            if (batch.uncertain && !account().ids.has(batch.events[0].id) && service.files.hasPendingCommit(CRYPTO_APP.id)) {
                const result = await service.files.retryPending();
                if (result.status === 'unconfirmed') { throw new Error('trade_unconfirmed'); }
                if (result.status === 'conflict') { throw new Error('trade_conflict'); }
            }
            await writeFill(batch);
        } catch (error) {
            batch.uncertain ||= error instanceof Error && error.message === 'trade_unconfirmed';
            armFillRetry(); throw error;
        }
        unsettled.delete(key);
        maker.reset(batch.market, batch.symbol);
        matchingFrom[batch.market][batch.symbol] = Date.now();
        for (const mark of batch.marks) { await settleMark(batch.symbol, mark); }
        fault = ''; emit(); idle();
    }
    function view(): TradingView {
        const data = service.data(), state = account(), free = available(state), positions: Partial<Record<Symbol, PositionView>> = {};
        let equity: bigint | null = state.futuresUsdt;
        for (const symbol of SYMBOLS) {
            const p = state.positions[symbol]; if (!p) { continue; }
            const quote = market.quotes.futures[symbol], mark = amount(quote.mark);
            const unrealized = quote.markAt && mark > 0n ? pnl(p, mark) : null;
            equity = equity !== null && unrealized !== null ? equity + p.margin + unrealized : null;
            positions[symbol] = { symbol, side: p.side, quantity: p.quantity.toString(), entry: (p.basis * UNIT / p.quantity).toString(),
                margin: p.margin.toString(), basis: p.basis.toString(), leverage: p.leverage, pnl: unrealized?.toString() ?? null,
                roe: unrealized === null ? null : returnOnEntryMargin(unrealized, p.basis, p.leverage)?.toString() ?? null, liquidation: liquidationPrice(p).toString() };
        }
        return { payments: payments.view(state), revision: data.events.length, ready: initialized && !loading, status: service.files.getFileState(),
            message: (unsettled.size ? COPY.fillPending : fault) || (loading ? COPY.loading : ''), recovery: structuredClone(recovery), wallet: service.economy.getPlayerBalance(),
            usdt: state.spotUsdt.toString(), assets: symbolMap(s => state.assets[s].toString()), futures: state.futuresUsdt.toString(),
            totalFutures: equity?.toString() ?? null, feeTotal: state.fees.toString(),
            free: { usdt: free.usdt.toString(), assets: symbolMap(s => free.assets[s].toString()), futures: free.futures.toString(), closable: symbolMap(s => free.closable[s].toString()) },
            positions, orders: state.orders.map(o => ({ ...o, remaining: o.remaining.toString() })),
            receipts: state.receipts.slice(-100).reverse(), quotes: structuredClone(market.quotes),
            books: structuredClone(market.books), specifications: structuredClone(market.specifications), chart: structuredClone(market.chart) };
    }
    function emit() {
        if (!activation || publishTimer) { return; }
        publishTimer = setTimeout(() => { publishTimer = null; activation?.post('crypto-trading/state', { state: view() }); }, 200);
    }
    function idle() {
        const state = account();
        if (!activation && !Object.keys(state.positions).length && !state.orders.length) {
            market.stop(); shadowBooks.spot = {}; shadowBooks.futures = {}; maker.reset();
        }
    }
    function clearRecovery(symbol: Symbol) {
        recoveryJobs[symbol]?.abort.abort(); delete recoveryJobs[symbol];
        recovery[symbol] = { recovering: false, failed: false, missingHistory: false, message: '' };
    }
    function completeThrough(symbol: Symbol, mark: RiskMark) {
        restoreNeeded[symbol] = false; processedMark[symbol] = mark.at; fundingDue[symbol] = mark.next;
    }
    function needsHistory(previous: { at: number; next: number }, mark: RiskMark) {
        return mark.at - previous.at > RULES.quoteLifetime || (previous.next > 0 && mark.at >= previous.next);
    }
    function newRecovery(samples: RiskMark[]): RecoveryJob {
        return { samples, running: false, retryAt: 0, abort: new AbortController() };
    }
    function recoveryFailed(symbol: Symbol, job: RecoveryJob, error: unknown) {
        if (stopped || recoveryJobs[symbol] !== job) { return; }
        job.running = false; job.retryAt = Date.now() + RULES.quoteLifetime;
        const code = error instanceof Error ? error.message : '';
        job.unconfirmed = code === 'trade_unconfirmed' || job.unconfirmed;
        recovery[symbol] = { recovering: false, failed: true, missingHistory: code === 'trade_history_missing',
            message: errorText(error) + ' ' + COPY.recoveryRetry };
        emit();
    }
    function fetchRecovery(symbol: Symbol, job: RecoveryJob) {
        if (job.running || stopped) { return; }
        job.running = true; recovery[symbol].recovering = true; emit();
        const loaded = job.loaded && (!job.loaded.history.missing || job.loaded.gap) ? job.loaded : undefined;
        const target = loaded?.target ?? job.samples.at(-1)!;
        const historyRequest = loaded ? Promise.resolve(loaded.history)
            : loadRecoveryHistory(service.data(), symbol, target.at, job.abort.signal, fundingDue[symbol], target.next);
        const request = historyRequest.then((history: RecoveryHistory) => serialize(async () => {
            if (stopped || recoveryJobs[symbol] !== job) { return; }
            job.loaded = { target, history, gap: loaded?.gap };
            if (history.missing && !loaded?.gap) { throw new Error('trade_history_missing'); }
            if (job.unconfirmed && service.files.hasPendingCommit(CRYPTO_APP.id)) {
                const result = await service.files.retryPending();
                if (result.status === 'unconfirmed') { throw new Error('trade_unconfirmed'); }
                if (result.status === 'conflict') { throw new Error('trade_conflict'); }
            }
            job.unconfirmed = false;
            await commitRecovery(symbol, job, target, history, !!loaded?.gap, () => !stopped && recoveryJobs[symbol] === job);
        }, false))
            .catch(error => recoveryFailed(symbol, job, error)).finally(() => historyRequests.delete(request));
        historyRequests.add(request);
    }
    async function commitRecovery(symbol: Symbol, job: RecoveryJob, target: RiskMark, history: RecoveryHistory, gap: boolean, guard: () => boolean) {
        let end = target;
        for (const sample of job.samples) {
            if (sample.at <= end.at) { continue; }
            if ((end.next > 0 && sample.at >= end.next) || (!gap && needsHistory(end, sample))) { break; }
            end = sample;
        }
        await service.commit(`check:${symbol}:${end.at}`, data => applyRecoveryHistory(data, symbol, end, history, job.samples, gap), guard);
        if (stopped || recoveryJobs[symbol] !== job) { return; }
        completeThrough(symbol, end);
        const remaining = job.samples.filter(sample => sample.at > end.at);
        if (remaining.length && account().positions[symbol]) {
            const next = newRecovery(remaining);
            job.abort.abort(); recoveryJobs[symbol] = next;
            recovery[symbol] = { recovering: true, failed: false, missingHistory: false, message: '' };
            fetchRecovery(symbol, next);
        } else {
            if (recovery[symbol].recovering || recovery[symbol].failed) {
                // No trade from the paused interval can be matched after the job clears.
                matchingFrom.futures[symbol] = Math.max(matchingFrom.futures[symbol], end.at);
                maker.reset('futures', symbol);
            }
            clearRecovery(symbol);
        }
        emit(); idle();
    }
    async function settleMark(symbol: Symbol, mark: RiskMark) {
        if (stopped || !initialized) { return; }
        const batch = unsettled.get('futures:' + symbol);
        if (batch) { batch.marks.push(mark); return; }
        const { at } = mark, state = account(), p = state.positions[symbol];
        if (at <= processedMark[symbol]) { return; }
        const job = recoveryJobs[symbol];
        if (job) {
            if (at > job.samples.at(-1)!.at) { job.samples.push(mark); }
            if (!job.running && Date.now() >= job.retryAt) { fetchRecovery(symbol, job); }
            return;
        }
        if (!p) { completeThrough(symbol, mark); return; }
        if (restoreNeeded[symbol] || needsHistory({ at: processedMark[symbol], next: fundingDue[symbol] }, mark)) {
            const created = newRecovery([mark]);
            recoveryJobs[symbol] = created; fetchRecovery(symbol, created); return;
        }
        if (markLiquidation(symbol, p, mark) || at - (state.checks[symbol]?.at ?? 0) >= 60_000) {
            const history = { start: state.checks[symbol]?.at ?? 0, funding: [], bars: [] };
            const live = newRecovery([mark]);
            live.loaded = { target: mark, history };
            recoveryJobs[symbol] = live;
            try { await commitRecovery(symbol, live, mark, history, false, () => !stopped && recoveryJobs[symbol] === live); }
            catch (error) { recoveryFailed(symbol, live, error); }
            return;
        }
        completeThrough(symbol, mark);
        emit(); idle();
    }
    function assertFuturesReady(symbol: Symbol, at: number) {
        const quote = market.quotes.futures[symbol], status = recovery[symbol];
        if (amount(quote.mark) <= 0n || at - quote.markAt > RULES.quoteLifetime) { throw new Error('trade_stale'); }
        if (recoveryJobs[symbol] || status.failed || status.recovering || (restoreNeeded[symbol] && account().positions[symbol])
            || (account().positions[symbol] && fundingDue[symbol] > 0 && at >= fundingDue[symbol])) { throw new Error('trade_recovery'); }
    }
    // Only account access joins the market queue; CF requests never hold it.
    const payments = createPayments({ ...service,
        commit: (...args) => serialize(() => service.commit(...args), false),
        reserveTransferKey: (...args) => serialize(() => service.reserveTransferKey(...args), false),
        confirmTransferKey: (...args) => serialize(() => service.confirmTransferKey(...args), false),
        setReceiptClaim: (...args) => serialize(() => service.setReceiptClaim(...args), false),
        recover: () => serialize(() => service.recover(), false),
    }, emit);
    const market = createMarket({
        book(book) {
            const old = shadowBooks[book.market][book.symbol];
            if (!old || book.at - old.at > RULES.quoteLifetime) {
                matchingFrom[book.market][book.symbol] = book.at;
                maker.reset(book.market, book.symbol);
                maker.restore(account(), book);
            }
            if (old?.sequence === book.sequence) { old.at = book.at; }
            else { shadowBooks[book.market][book.symbol] = structuredClone(book); }
        }, changed: emit,
        trade(trade) {
            if (!initialized || !account().orders.some(o => o.market === trade.market && o.symbol === trade.symbol)) { return; }
            background(async () => {
                if (stopped) { return; }
                const key = trade.market + ':' + trade.symbol;
                if (unsettled.has(key)) { return; }
                const book = shadowBooks[trade.market][trade.symbol];
                if (!book || Date.now() - book.at > RULES.quoteLifetime || Date.now() - trade.at > RULES.quoteLifetime) { return; }
                if (trade.at < matchingFrom[trade.market][trade.symbol]) { return; }
                if (trade.market === 'futures') {
                    const status = recovery[trade.symbol], quote = market.quotes.futures[trade.symbol];
                    if (!quote.markAt || Date.now() - quote.markAt > RULES.quoteLifetime || recoveryJobs[trade.symbol]
                        || status.failed || status.recovering
                        || (account().positions[trade.symbol] && (restoreNeeded[trade.symbol]
                            || fundingDue[trade.symbol] > 0 && trade.at >= fundingDue[trade.symbol]))) { return; }
                }
                maker.restore(account(), book);
                const state = account(), events = maker.match(state, trade);
                if (!events.length) { return; }
                const before = new Map(events.flatMap(e => e.kind === 'fill' ? [[e.orderId, state.orders.find(o => o.id === e.orderId)!.remaining] as const] : []));
                if (trade.market === 'futures') { checkpoint(events, trade.symbol, trade.at, `trade:${trade.symbol}:${trade.id}`); }
                const batch: MatchedFill = { market: trade.market, symbol: trade.symbol, events, before, marks: [], uncertain: false };
                try { await writeFill(batch); }
                catch (error) {
                    if (error instanceof Error && ['trade_conflict', 'trade_unconfirmed'].includes(error.message)) {
                        batch.uncertain = error.message === 'trade_unconfirmed'; unsettled.set(key, batch); armFillRetry();
                    }
                    throw error;
                }
                emit(); idle();
            });
        },
        mark(symbol, price, at, next) {
            const book = market.books.futures[symbol], now = Date.now();
            // Capture contemporaneous execution evidence before an async write or history request.
            const quotedAt = book?.eventAt ?? book?.at ?? 0;
            const fresh = book && now - book.at <= RULES.quoteLifetime && quotedAt <= at && at - quotedAt <= RULES.quoteLifetime;
            const mark = { price, at, next, bid: fresh ? book.bids[0]?.[0] : undefined, ask: fresh ? book.asks[0]?.[0] : undefined };
            background(() => settleMark(symbol, mark));
        },
        disconnected(which) {
            shadowBooks[which] = {}; maker.reset(which); emit();
        },
        error(error) { console.warn('[LittleWhiteBox] crypto-trading market', error); emit(); },
    });
    async function initialize() {
        if (initialized && service.economy.isOpen()) { return; }
        loading = true; emit();
        try { await service.prepare(); initialized = true; fault = ''; }
        finally { loading = false; emit(); }
    }
    function deactivate() { activation = null; void payments.stop().catch(error => console.error(COPY.payments, error)); market.stopChart(); idle(); }
    return {
        async activate(context) {
            activation = context; stopped = false; await serialize(initialize); armFillRetry(); market.start();
            if (service.data().transferKey) {
                const guard = () => activation === context && context.isCurrent();
                void payments.sync(guard).catch(error => { if (guard()) { console.error(COPY.payments, error); } });
            }
            return view();
        },
        deactivate, cancelForeground: deactivate, handleChatChanged: deactivate,
        async startBackground() {
            stopped = false; await service.read(); initialized = true; armFillRetry();
            const state = account();
            if (Object.keys(state.positions).length || state.orders.length) { market.start(); }
        },
        async stopBackground() {
            stopped = true;
            clearTimeout(fillRetry); fillRetry = undefined;
            for (const s of SYMBOLS) { clearRecovery(s); restoreNeeded[s] = true; processedMark[s] = 0; fundingDue[s] = 0; }
            market.stop(); maker.reset(); shadowBooks.spot = {}; shadowBooks.futures = {};
            if (publishTimer) { clearTimeout(publishTimer); publishTimer = null; }
            activation = null; await payments.stop(); await Promise.all(historyRequests); await operations;
        },
        async cancelAll() { deactivate(); },
        async handleMessage(message) {
            const current = activation, payload = message.payload as Record<string, unknown>;
            if (!current || !current.isCurrent()) { throw new Error('trade_activation'); }
            const guard = () => activation === current && current.isCurrent(), type = message.type;
            // The payments service schedules local writes separately from its network work.
            if (type.startsWith('crypto-trading/payments/')) {
                try {
                    if (type === 'crypto-trading/payments/backup') { return { backup: payments.backup(guard) }; }
                    if (type === 'crypto-trading/payments/inspect') { return { transfer: await payments.inspect(String(payload.id), guard) }; }
                    if (type === 'crypto-trading/payments/sync') { await payments.sync(guard); }
                    else if (type === 'crypto-trading/payments/send') { await payments.send(String(payload.id), String(payload.recipient), String(payload.quantity), guard); }
                    else if (type === 'crypto-trading/payments/restore') { await payments.restore(String(payload.backup), guard, typeof payload.preservedAccount === 'string' ? payload.preservedAccount : undefined); }
                    else { throw new Error('trade_amount'); }
                    return view();
                } finally { emit(); }
            }
            // Chart I/O never holds the trading/risk queue.
            if (type === 'crypto-trading/chart') {
                if (!isSymbol(payload.symbol) || !['1m', '15m', '1h', '4h', '1d'].includes(String(payload.interval)) || !['spot', 'futures'].includes(String(payload.market))) { throw new Error('trade_amount'); }
                await market.history(payload.market as Market, payload.symbol, String(payload.interval)); return view();
            }
            if (type === 'crypto-trading/chart-close') { market.stopChart(); return view(); }
            return serialize(async () => {
                if (!guard()) { throw new Error('trade_activation'); }
                if (type === 'crypto-trading/refresh' || type === 'crypto-trading/recover') {
                    await service.recover(); initialized = true; fault = '';
                    for (const batch of unsettled.values()) { await retryFill(batch); }
                    for (const s of SYMBOLS) {
                        const job = recoveryJobs[s]; if (job && !job.running) { job.retryAt = 0; fetchRecovery(s, job); }
                    }
                    market.retry(); return view();
                }
                const id = String(payload.actionId ?? '');
                if (!/^[a-zA-Z0-9:_-]{8,180}$/.test(id)) { throw new Error('trade_amount'); }
                if (type === 'crypto-trading/exchange') { await service.exchange(id, Number(payload.coins), guard); }
                else if (type === 'crypto-trading/transfer') {
                    await service.transfer(id, String(payload.quantity), guard);
                } else if (type === 'crypto-trading/resume') {
                    const symbol = payload.symbol;
                    if (!isSymbol(symbol) || !recovery[symbol].missingHistory) { throw new Error('trade_recovery'); }
                    const job = recoveryJobs[symbol]!, loaded = job.loaded!;
                    if (Date.now() - job.samples.at(-1)!.at > RULES.quoteLifetime) { throw new Error('trade_stale'); }
                    if (job.unconfirmed) { throw new Error('trade_unconfirmed'); }
                    loaded.gap = true;
                    try {
                        await commitRecovery(symbol, job, loaded.target, loaded.history, true, () => guard() && recoveryJobs[symbol] === job);
                    } catch (error) { if (guard()) { recoveryFailed(symbol, job, error); } throw error; }
                } else if (type === 'crypto-trading/cancel') {
                    const batch = [...unsettled.values()].find(b => b.events.some(e => e.kind === 'fill' && e.orderId === payload.orderId));
                    if (batch) { await retryFill(batch); }
                    await service.commit(id, data => project(data).orders.some(o => o.id === payload.orderId)
                        ? [{ kind: 'cancel', id, at: Date.now(), orderId: String(payload.orderId), reason: 'user' }] : [], guard);
                } else if (type === 'crypto-trading/order') {
                    const which = payload.market, symbol = payload.symbol;
                    if (!isSymbol(symbol) || (which !== 'spot' && which !== 'futures')) { throw new Error('trade_amount'); }
                    const batch = unsettled.get(which + ':' + symbol);
                    if (batch) { await retryFill(batch); }
                    if (which === 'futures') { assertFuturesReady(symbol, Date.now()); }
                    if (!['buy', 'sell'].includes(String(payload.side)) || !['open', 'close'].includes(String(payload.intent)) || !['market', 'limit'].includes(String(payload.type))) { throw new Error('trade_amount'); }
                    const spec = market.specifications[which][symbol], book = shadowBooks[which][symbol];
                    if (!spec || !book) { throw new Error('trade_stale'); }
                    const candidate = structuredClone(book), at = Date.now();
                    const order: Order = { id, at, symbol, market: which, side: payload.side as Order['side'], intent: payload.intent as Order['intent'],
                        type: payload.type as Order['type'], price: String(payload.price), quantity: String(payload.quantity), leverage: Number(payload.leverage) };
                    if (order.type === 'market') { order.price = (order.side === 'buy' ? candidate.asks : candidate.bids)[0]?.[0] ?? '0'; }
                    await service.commit(id, data => {
                        if (which === 'futures') { assertFuturesReady(symbol, Date.now()); }
                        validateOrder(data, order, spec, candidate, Date.now());
                        const budget = which === 'futures' && order.intent === 'open' && payload.marginBudget !== undefined ? amount(String(payload.marginBudget)) : undefined;
                        const events = executeOrder(data, order, candidate, spec, budget);
                        return which === 'futures' ? checkpoint(events, symbol, at, id) : events;
                    }, guard);
                    if (shadowBooks[which][symbol]?.sequence === candidate.sequence) { shadowBooks[which][symbol] = candidate; }
                    maker.add(service.data(), id, candidate);
                } else { throw new Error('trade_amount'); }
                fault = ''; emit(); idle(); return view();
            });
        },
    };
}
