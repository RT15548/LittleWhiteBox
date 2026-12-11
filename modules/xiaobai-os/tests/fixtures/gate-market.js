const lot = { BTC_USDT: '0.0001', ETH_USDT: '0.01', SOL_USDT: '1', LTC_USDT: '0.1' };
const name = symbol => symbol.replace('USDT', '_USDT');
export function gateTickerRow(symbol, price, at, next = at + 28800000) {
    return { contract: name(symbol), last: String(price), mark_price: String(price), change_percentage: '1', volume_24h_quote: '1000',
        funding_rate: '0', funding_next_apply: Math.floor(next / 1000), t: at, cur_time: at };
}
export function gateMetadata(url, prices, now = Date.now()) {
    const path = new URL(url);
    if (path.pathname.endsWith('/tickers')) {
        const s = path.searchParams.get('contract').replace('_', ''); return [gateTickerRow(s, prices[s], now)];
    }
    if (path.pathname.includes('/contracts/')) {
        const c = path.pathname.split('/').at(-1);
        return { name: c, quanto_multiplier: lot[c], order_size_min: 1, order_size_max: 10000000, market_order_size_max: '8000000',
            order_price_round: '0.01', funding_interval: 28800, config_change_time: 0 };
    }
}
export function pushGate(ws, channel, result, event = 'update') {
    ws.onmessage({ data: JSON.stringify({ channel: 'futures.' + channel, event, result }) });
}
export function gateBook(ws, symbol, seq, bid, ask, at = Date.now()) {
    pushGate(ws, 'order_book', { t: at, id: seq, contract: name(symbol), bids: [{ p: String(bid), s: 20000 }], asks: [{ p: String(ask), s: 20000 }] }, 'all');
}
export function gateCandle(at, p = '50000', low = p) { return { t: at / 1000, o: p, h: p, l: low, c: p, v: 10 }; }
export function fullMarkMinutes(url, lowAt = () => '50000') {
    const result = [];
    for (let at = +url.searchParams.get('from') * 1000; at < +url.searchParams.get('to') * 1000; at += 60000) {
        result.push(gateCandle(at, '50000', lowAt(at)));
    }
    return result;
}
