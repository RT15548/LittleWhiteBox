// Frozen isolated-only ledger, including the original funding debit split.
type Symbol = 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT' | 'LTCUSDT';
interface Order {
    id: string; symbol: Symbol; market: 'spot' | 'futures'; side: 'buy' | 'sell'; intent: 'open' | 'close'; type: 'limit' | 'market';
    price: string; quantity: string; leverage: number; at: number;
}
type Event = { id: string; at: number } & (
    | { kind: 'payment'; transferId: string; sender: string; recipient: string; quantity: string; direction: 'out' | 'in' }
    | { kind: 'payment-confirm'; transferId: string }
    | { kind: 'exchange'; coins: number }
    | { kind: 'transfer'; quantity: string }
    | { kind: 'order'; order: Order }
    | { kind: 'cancel'; orderId: string; reason: 'user' | 'disconnect' | 'ioc' | 'risk' }
    | { kind: 'fill'; orderId: string; quantity: string; price: string; maker: boolean }
    | { kind: 'funding'; symbol: Symbol; rate: string; price: string; freeDebit: string }
    | { kind: 'liquidate'; symbol: Symbol; price: string; offline: boolean }
    | { kind: 'check'; symbol: Symbol; price: string; nextFunding?: number; gap?: boolean });
export interface TradingDataV3 {
    version: 3; events: Event[]; transferKey?: string; transferRegistered?: true; receiptClaim?: { transferId: string; token: string };
}
