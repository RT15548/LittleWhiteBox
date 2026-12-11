type Market = 'spot' | 'futures';
type Side = 'buy' | 'sell';
interface Order {
    id: string; market: Market; side: Side; intent: 'open' | 'close'; type: 'limit' | 'market';
    price: string; quantity: string; leverage: number; at: number;
}
type Event =
    | { kind: 'exchange'; id: string; at: number; coins: number }
    | { kind: 'transfer'; id: string; at: number; quantity: string }
    | { kind: 'order'; id: string; at: number; order: Order }
    | { kind: 'cancel'; id: string; at: number; orderId: string; reason: 'user' | 'disconnect' | 'ioc' | 'risk' }
    | { kind: 'fill'; id: string; at: number; orderId: string; quantity: string; price: string; maker: boolean }
    | { kind: 'funding'; id: string; at: number; rate: string; price: string }
    | { kind: 'liquidate'; id: string; at: number; price: string; offline: boolean }
    | { kind: 'check'; id: string; at: number; price: string; nextFunding?: number; gap?: boolean };
export interface TradingDataV1 { version: 1; events: Event[] }
