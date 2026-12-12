import type { Book, MarginMode, Market, PaymentRecord, Stops, Trigger, Receipt, Specification, Symbol } from '../../domains/crypto-trading/types.js';
import type { Chart, Quote } from './market/index.js';
export interface PositionView {
    mode: MarginMode; stops?: Stops; trigger?: Trigger; openedAt: number;
    ratio: string | null; removable: string;
    symbol: Symbol; side: 'buy' | 'sell'; quantity: string; entry: string; basis: string; margin: string; leverage: number; pnl: string | null; roe: string | null; liquidation: string | null;
}
export interface RecoveryState { recovering: boolean; failed: boolean; missingHistory: boolean; message: string }
export interface TradingView {
    payments: { account: string; registered: boolean; busy: boolean; error: string; items: PaymentRecord[] };
    revision: number; status: string; message: string; wallet: number; ready: boolean;
    recovery: Record<Symbol, RecoveryState>;
    usdt: string; assets: Record<Symbol, string>; futures: string; totalFutures: string | null; feeTotal: string;
    cross: { equity: string; ratio: string | null; free: string; count: number } | null;
    free: { usdt: string; assets: Record<Symbol, string>; futures: string; closable: Record<Symbol, string> };
    positions: Partial<Record<Symbol, PositionView>>;
    orders: { mode?: MarginMode; leverage: number; id: string; symbol: Symbol; market: Market; side: 'buy' | 'sell'; intent: 'open' | 'close'; price: string; quantity: string; remaining: string; at: number }[];
    receipts: Receipt[];
    quotes: Record<Market, Record<Symbol, Quote>>; books: Record<Market, Partial<Record<Symbol, Book>>>;
    specifications: Record<Market, Partial<Record<Symbol, Specification>>>; chart: Chart | null;
}
