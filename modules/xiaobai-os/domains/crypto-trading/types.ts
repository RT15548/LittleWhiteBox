export type Market = 'spot' | 'futures';
export type Symbol = 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT' | 'LTCUSDT';
export type Side = 'buy' | 'sell';
export type MarginMode = 'cross' | 'isolated';
export type Trigger = 'takeProfit' | 'stopLoss';
export type Stops = Partial<Record<Trigger, string>>;
export type Marks = Partial<Record<Symbol, bigint>>;
export interface Order {
    mode?: MarginMode; stops?: Stops; reason?: Trigger | 'closeAll'; offline?: boolean;
    id: string; symbol: Symbol; market: Market; side: Side; intent: 'open' | 'close'; type: 'limit' | 'market';
    price: string; quantity: string; leverage: number; at: number;
}
export type Event =
    | { kind: 'adjust'; id: string; at: number; symbol: Symbol; change: string; leverage: number }
    | { kind: 'protect'; id: string; at: number; symbol: Symbol; stops: Stops }
    | { kind: 'trigger'; id: string; at: number; symbol: Symbol; reason: Trigger }
    | { kind: 'clear'; id: string; at: number; prices: Partial<Record<Symbol, string>>; offline: boolean; shield: string }
    | { kind: 'payment'; id: string; at: number; transferId: string; sender: string; recipient: string; quantity: string; direction: 'out' | 'in' }
    | { kind: 'payment-confirm'; id: string; at: number; transferId: string }
    | { kind: 'exchange'; id: string; at: number; coins: number }
    | { kind: 'transfer'; id: string; at: number; quantity: string }
    | { kind: 'order'; id: string; at: number; order: Order }
    | { kind: 'cancel'; id: string; at: number; orderId: string; reason: 'user' | 'disconnect' | 'ioc' | 'risk' }
    | { kind: 'fill'; id: string; at: number; orderId: string; quantity: string; price: string; maker: boolean }
    | { kind: 'funding'; symbol: Symbol; id: string; at: number; rate: string; price: string; freeDebit: string }
    | { kind: 'liquidate'; symbol: Symbol; id: string; at: number; price: string; offline: boolean }
    | { kind: 'check'; symbol: Symbol; id: string; at: number; price: string; nextFunding?: number; gap?: boolean };
export interface ReceiptClaim { transferId: string; token: string }
export interface TradingData { version: 4; events: Event[]; transferKey?: string; transferRegistered?: true; receiptClaim?: ReceiptClaim }
export interface PaymentRecord {
    id: string; sender: string; recipient: string; quantity: string; direction: 'out' | 'in'; at: number; confirmedAt: number | null;
}
export interface OpenOrder extends Order { remaining: bigint }
export interface Position {
    mode: MarginMode; stops?: Stops; trigger?: Trigger;
    symbol: Symbol; side: Side; quantity: bigint; basis: bigint; margin: bigint;
    leverage: number; openFees: bigint; funding: bigint; openedAt: number;
}
export interface Receipt {
    reason?: Order['reason'];
    id: string; kind: Event['kind']; at: number; symbol?: Symbol; market?: Market; side?: Side;
    quantity?: string; price?: string; fee?: string; feeAsset?: string; feeQuote?: string;
    pnl?: string; net?: string; netRoe?: string; openFee?: string; funding?: string; change?: string; offline?: boolean;
}
export interface TradingState {
    payments: PaymentRecord[];
    spotUsdt: bigint; assets: Record<Symbol, bigint>; futuresUsdt: bigint;
    orders: OpenOrder[]; positions: Partial<Record<Symbol, Position>>; receipts: Receipt[];
    fees: bigint; checks: Partial<Record<Symbol, { at: number; mark: bigint; nextFunding: number }>>; ids: Set<string>;
}
export interface Book { symbol: Symbol; market: Market; at: number; eventAt?: number; bids: [string, string][]; asks: [string, string][]; sequence: string }
export interface Trade { symbol: Symbol; market: Market; at: number; id: string; price: string; quantity: string; seller: boolean }
export interface Specification {
    tick: string; minPrice: string; maxPrice?: string; step: string; marketStep: string;
    minQty: string; maxQty: string; marketMinQty: string; marketMaxQty: string; minNotional: string;
}
export interface Candle { time: number; open: number; high: number; low: number; close: number; volume: number }
