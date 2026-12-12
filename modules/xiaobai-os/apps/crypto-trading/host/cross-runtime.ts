import { crossPositions } from '../../../domains/crypto-trading/margin.js';
import { crossRisk, protect, touched } from '../../../domains/crypto-trading/protection.js';
import { RULES } from '../../../domains/crypto-trading/rules.js';
import type { Event, Symbol, TradingState } from '../../../domains/crypto-trading/types.js';
import { replayCross, type History, type Sample } from '../application/cross-recovery.js';
import { loadRecoveryHistory } from '../application/recovery.js';
import type { TradingService } from '../application/service.js';
import type { RecoveryState } from '../types.js';
import { CRYPTO_APP } from '../descriptor.js';
import { COPY, errorText } from '../copy.js';

type Job = { abort: AbortController; samples: Sample[]; symbols: Symbol[]; retryAt: number; running: boolean; history?: History[] };
export function crossRuntime(service: TradingService, recovery: Record<Symbol, RecoveryState>,
    account: () => TradingState, enqueue: (work: () => Promise<unknown>) => void, changed: () => void,
    completed: (symbol: Symbol, at: number, next: number) => void) {
    let job: Job | undefined;
    function status(j: Job, patch: Partial<RecoveryState> = {}) {
        for (const s of j.symbols) {
            recovery[s] = { recovering: false, failed: false, missingHistory: false, message: '', ...patch };
        }
        changed();
    }
    function failed(j: Job, error: unknown) {
        if (job !== j) { return; }
        j.running = false; j.retryAt = Date.now() + RULES.quoteLifetime;
        status(j, { failed: true, missingHistory: error instanceof Error && error.message === 'trade_history_missing',
            message: errorText(error) + ' ' + COPY.recoveryRetry });
    }
    async function finish(j: Job, gap: boolean, guard = () => true) {
        const samples = j.samples.slice();
        const end = samples.at(-1)!;
        const id = 'portfolio:' + end.at;
        if (service.files.hasPendingCommit(CRYPTO_APP.id)) { await service.files.retryPending(); }
        await service.commit(id, data => {
            const events = replayCross(data, j.history!, samples);
            for (const symbol of j.symbols) {
                events.push({ kind: 'check', symbol, id: symbol !== j.symbols[0] ? id + ':' + symbol : id,
                    price: end.marks[symbol]!.toString(), at: end.at, nextFunding: end.next[symbol], gap });
            }
            return events;
        }, () => job === j && guard());
        if (job !== j) { return; }
        job = undefined;
        for (const s of j.symbols) { completed(s, end.at, end.next[s]!); }
        status(j);
    }
    function fetch(j: Job) {
        if (j.running || j.retryAt > Date.now()) { return; }
        j.running = true; status(j, { recovering: true });
        const target = j.samples.at(-1)!;
        const data = service.data();
        void Promise.all(j.symbols.map(async symbol => ({ symbol,
            history: await loadRecoveryHistory(data, symbol, target.at, j.abort.signal, 0, target.next[symbol]) })))
            .then(rows => enqueue(async () => {
                if (job !== j) { return; }
                j.history = rows;
                if (rows.some(r => r.history.missing)) { failed(j, new Error('trade_history_missing')); return; }
                const last = j.samples.at(-1)!;
                if (j.samples.some((v, i) => i > 0 && v.at > target.at && v.at - j.samples[i - 1].at > RULES.quoteLifetime)
                    || j.symbols.some(s => target.next[s]! <= last.at && target.next[s]! > target.at)) {
                    j.running = false; fetch(j); return;
                }
                try { await finish(j, false); } catch (error) { failed(j, error); }
            })).catch(error => failed(j, error));
    }
    return {
        busy: () => !!job,
        stop() { job?.abort.abort(); job = undefined; },
        retry() { if (job) { job.retryAt = 0; fetch(job); } },
        async resume(symbol: Symbol, guard: () => boolean) {
            if (!job?.history || !job.symbols.includes(symbol) || !recovery[symbol].missingHistory) { throw new Error('trade_recovery'); }
            if (Date.now() - job.samples.at(-1)!.at > RULES.quoteLifetime) { throw new Error('trade_stale'); }
            await finish(job, true, guard);
        },
        async observe(sample: Sample, recover: boolean) {
            const state = account(), positions = crossPositions(state);
            if (job || recover) {
                job ??= { symbols: positions.map(p => p.symbol), samples: [], running: false, retryAt: 0, abort: new AbortController() };
                job.samples.push(sample); fetch(job); return;
            }
            const { at, marks, next } = sample;
            const events: Event[] = crossRisk(state, marks, at, false);
            if (!events.some(e => e.kind === 'clear')) {
                for (const p of positions) {
                    const reason = touched(p, marks[p.symbol]!);
                    if (reason) {
                        const cancelled = new Set(events.flatMap(e => e.kind === 'cancel' ? [e.orderId] : []));
                        events.push(...protect({ ...state, orders: state.orders.filter(o => !cancelled.has(o.id)) }, p, reason, at));
                    }
                }
            }
            if (events.length || positions.some(p => at - (state.checks[p.symbol]?.at ?? 0) >= 60_000)) {
                for (const { symbol } of positions) {
                    events.push({ kind: 'check', symbol, id: 'check:' + symbol + ':' + at,
                        at, price: marks[symbol]!.toString(), nextFunding: next[symbol] });
                }
                try { await service.commit(events[0].id, () => events); }
                catch (error) {
                    job = { symbols: positions.map(p => p.symbol), samples: [sample], running: false, retryAt: 0, abort: new AbortController() };
                    failed(job, error); return;
                }
                changed();
            }
        },
    };
}
