<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import type { XiaobaiOsAppProps } from '../../../shell/app-contract.js';
import { useAppBack } from '../../../shell/app-src/navigation/app-navigation.js';
import { createStorageId } from '../../../kernel/identity.js';
import { decimal, display, mul, UNIT } from '../../../domains/crypto-trading/money.js';
import { RULES, CONTRACTS } from '../../../domains/crypto-trading/rules.js';
import { feeRate } from '../../../domains/crypto-trading/ledger.js';
import type { Market, Receipt, Symbol } from '../../../domains/crypto-trading/types.js';
import type { TradingView } from '../types.js';
import { COPY, errorText, riskTier } from '../copy.js';
import FuturesTrade from './FuturesTrade.vue';
import PositionSheet, { type Action } from './PositionSheet.vue';
import { readUnits } from './inputs.js';
import TradeIcon from './TradeIcon.vue';
import TradeSheet from './TradeSheet.vue';
import PaymentsSheet from './PaymentsSheet.vue';
import OrderBook from './OrderBook.vue';
import Candles from './Candles.vue';
import MarketList from './MarketList.vue';
import { INSTRUMENTS, SYMBOLS } from '../../../domains/crypto-trading/instruments.js';
import './trading.css';

const props = defineProps<XiaobaiOsAppProps>();
const state = ref(structuredClone(toRaw(props.initialState as TradingView)));
const scroll = ref<HTMLElement>();
const page = ref<Market | 'assets' | 'markets'>('markets'), side = ref<'buy' | 'sell'>('buy');
const orderType = ref<'limit' | 'market'>('limit'), price = ref(''), quantity = ref('');
const trade = ref<InstanceType<typeof FuturesTrade>>();
const currentOnly = ref(false), management = ref<{ symbol: Symbol; action: Action; openedAt: number } | null>(null);
const managed = computed(() => management.value ? state.value.positions[management.value.symbol] : undefined);
function manage(symbol: Symbol, action: Action) {
    management.value = { symbol, action, openedAt: state.value.positions[symbol]!.openedAt };
}
const busy = ref(false), error = ref(''), notice = ref('');
const tab = ref<'orders' | 'position' | 'fills'>('orders'), chart = ref(false), interval = ref('1m');
const chartBusy = ref(false), chartOrigin = ref(false);
const selected = ref<Symbol>('BTCUSDT'), listMarket = ref<Market>('spot');
const instrument = computed(() => INSTRUMENTS[selected.value]);
const recovery = computed(() => state.value.recovery[selected.value]);
const sheet = ref<null | 'exchange' | 'transfer' | 'order' | 'fees' | 'receipt' | 'resume' | 'records' | 'pairs'>(null);
const paymentMode = ref<'receive' | 'send' | 'records' | null>(null);
const selectedReceipt = ref<Receipt | null>(null), funds = ref(''), direction = ref(1), actionId = ref('');
const pendingOrder = ref<Record<string, unknown> | null>(null);
const now = ref(Date.now());
let unsubscribe = () => {}, clock: ReturnType<typeof setInterval> | null = null, noticeTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let awaitingFirstPrice = true;
const market = computed<Market>(() => page.value === 'futures' ? 'futures' : 'spot');
const quote = computed(() => state.value.quotes[market.value][selected.value]);
const book = computed(() => state.value.books[market.value][selected.value]);
const spec = computed(() => state.value.specifications[market.value][selected.value]);
const stale = computed(() => !spec.value || !book.value || now.value - book.value.at > RULES.quoteLifetime);
const quoteStale = computed(() => !quote.value.at || now.value - quote.value.at > RULES.quoteLifetime);
const connection = computed(() => !quote.value.at ? COPY.quoteUnavailable : quoteStale.value ? COPY.stale : !chart.value && stale.value ? COPY.waitingBook : '');
const disabled = computed(() => busy.value || !state.value.ready || state.value.status !== 'ready');
const chosenPrice = computed(() => pendingOrder.value ? BigInt(String(pendingOrder.value.price)) : orderType.value === 'limit' ? readUnits(price.value) : BigInt((side.value === 'buy' ? book.value?.asks : book.value?.bids)?.[0]?.[0] ?? '0'));
const q = computed(() => pendingOrder.value ? BigInt(String(pendingOrder.value.quantity)) : readUnits(quantity.value));
const notional = computed(() => mul(chosenPrice.value, q.value));
const estimatedFee = computed(() => mul(market.value === 'spot' && side.value === 'buy' ? q.value : notional.value, feeRate(market.value, false)));
const availableBalance = computed(() => side.value === 'buy' ? state.value.free.usdt : state.value.free.assets[selected.value]);
const balanceUnit = computed(() => side.value === 'sell' ? instrument.value.base : 'USDT');
const buttonLabel = computed(() => COPY[side.value]);
const filteredOrders = computed(() => state.value.orders.filter(o => o.market === market.value && o.symbol === selected.value));
const filteredFills = computed(() => state.value.receipts.filter(r => r.market === market.value && r.symbol === selected.value && (r.kind === 'fill' || r.kind === 'liquidate')));
const total = computed(() => {
    if (state.value.totalFutures === null) { return null; }
    let value = BigInt(state.value.usdt) + BigInt(state.value.totalFutures);
    for (const symbol of SYMBOLS) {
        const asset = BigInt(state.value.assets[symbol]), price = BigInt(state.value.quotes.spot[symbol].price);
        if (asset > 0n && !price) { return null; }
        value += mul(asset, price);
    }
    return value;
});
const positions = computed(() => Object.values(state.value.positions));
const visiblePositions = computed(() => currentOnly.value ? positions.value.filter(p => p.symbol === selected.value) : positions.value);
const totalMargin = computed(() => positions.value.reduce((sum, p) => sum + BigInt(p.margin), 0n));
const staleValuation = computed(() => {
    const times: number[] = [];
    for (const symbol of SYMBOLS) {
        if (BigInt(state.value.assets[symbol]) > 0n) { times.push(state.value.quotes.spot[symbol].at); }
        if (state.value.positions[symbol]) { times.push(state.value.quotes.futures[symbol].markAt); }
    }
    const at = times.length ? Math.min(...times) : 0;
    return at > 0 && now.value - at > RULES.quoteLifetime ? at : null;
});
const fundingCountdown = computed(() => {
    const remaining = Math.max(0, Math.floor((quote.value.fundingAt - now.value) / 1000));
    return [Math.floor(remaining / 3600), Math.floor(remaining / 60) % 60, remaining % 60].map(v => String(v).padStart(2, '0')).join(':');
});
const visibleChart = computed(() => {
    const c = state.value.chart;
    return c?.symbol === selected.value && c.market === market.value && c.interval === interval.value ? c : null;
});
const fundsMaximum = computed(() => {
    if (sheet.value === 'exchange') { return direction.value === 1 ? BigInt(state.value.wallet) * UNIT : BigInt(state.value.free.usdt) / UNIT * UNIT; }
    return BigInt(direction.value === 1 ? state.value.free.usdt : state.value.free.futures);
});
const fundsLabel = computed(() => sheet.value === 'exchange' ? (direction.value === 1 ? COPY.toExchange : COPY.toWallet) : direction.value === 1 ? COPY.toFutures : COPY.toSpot);
const signedAmount = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero', minimumFractionDigits: 2, maximumFractionDigits: 8 });
function signed(value: string | null) { return value === null ? '—' : signedAmount.format(Number(decimal(BigInt(value)))); }
function signedRate(value: string | null) {
    if (value === null) { return '—'; }
    const n = BigInt(value);
    return (n > -UNIT / 100n && n < UNIT / 100n ? signed(value) : (n > 0n ? '+' : '') + display(n)) + '%';
}
function profitColor(value: string | null) { return value === null || value === '0' ? '' : BigInt(value) < 0n ? 'is-down' : 'is-up'; }
function date(value: number) { return new Date(value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); }
function apply(next: TradingView) { state.value = structuredClone(next); }
async function request(type: string, payload: unknown = {}) {
    const response = await props.bridge.request(`crypto-trading/${type}`, payload, 60000) as { result: TradingView };
    apply(response.result); return response.result;
}
function openSheet(which: typeof sheet.value) { sheet.value = which; error.value = ''; funds.value = ''; direction.value = 1; actionId.value = `crypto:${createStorageId()}`; }
function closeSheet() { if (!busy.value) { sheet.value = null; pendingOrder.value = null; error.value = ''; } }
function resetOrder() {
    side.value = 'buy'; awaitingFirstPrice = quote.value.price === '0';
    price.value = awaitingFirstPrice ? '' : decimal(BigInt(quote.value.price)); quantity.value = ''; interval.value = '1m';
    tab.value = page.value === 'futures' ? 'position' : 'orders'; error.value = ''; notice.value = '';
}
function switchPage(next: typeof page.value) {
    scroll.value?.scrollTo(0, 0);
    page.value = next; chart.value = false; chartOrigin.value = false; resetOrder(); }
function selectPair(symbol: Symbol, fromList = false) {
    scroll.value?.scrollTo(0, 0);
    selected.value = symbol;
    if (fromList) { page.value = listMarket.value; chartOrigin.value = true; chart.value = true; }
    sheet.value = null; resetOrder();
}
function showPosition(symbol: Symbol) { selected.value = symbol; switchPage('futures'); }
function tradeFromChart() { chart.value = false; chartOrigin.value = false; }
function keepEnteredPrice() { awaitingFirstPrice = false; }
function pickPrice(value: string) { keepEnteredPrice(); orderType.value = 'limit'; price.value = decimal(BigInt(value)); }
function chooseFraction(percent: number) {
    const spec = state.value.specifications[market.value][selected.value]; if (!spec || chosenPrice.value <= 0n) { return; }
    const available = BigInt(availableBalance.value) * BigInt(percent) / 100n;
    const step = BigInt(orderType.value === 'market' ? spec.marketStep : spec.step);
    const result = balanceUnit.value !== 'USDT' ? available : available * UNIT / chosenPrice.value;
    quantity.value = decimal(result / step * step);
}
function beginOrder() {
    error.value = '';
    if (stale.value) { error.value = errorText('trade_stale'); return; }
    if (q.value <= 0n || chosenPrice.value <= 0n) { error.value = errorText('trade_amount'); return; }
    openSheet('order');
    pendingOrder.value = { symbol: selected.value, market: market.value, side: side.value, intent: 'open', type: orderType.value,
        price: chosenPrice.value.toString(), quantity: q.value.toString(), leverage: 1 };
}
async function submit() {
    if (busy.value) { return; } busy.value = true; error.value = ''; const opened = sheet.value;
    try {
        if (opened === 'order') { await request('order', { ...pendingOrder.value, actionId: actionId.value }); notice.value = COPY.orderSuccess; }
        else if (opened === 'exchange') {
            const n = readUnits(funds.value);
            if (n <= 0n || n % UNIT || n > fundsMaximum.value) { throw new Error('trade_amount'); }
            await request('exchange', { actionId: actionId.value, coins: Number(n / UNIT) * direction.value }); notice.value = COPY.exchangeSuccess;
        } else if (opened === 'transfer') {
            const n = readUnits(funds.value); if (n <= 0n || n > fundsMaximum.value) { throw new Error('trade_amount'); }
            await request('transfer', { actionId: actionId.value, quantity: (n * BigInt(direction.value)).toString() }); notice.value = COPY.transferSuccess;
        } else if (opened === 'resume') { await request('resume', { symbol: selected.value, actionId: actionId.value }); }
        sheet.value = null; pendingOrder.value = null; quantity.value = '';
    } catch (caught) { error.value = errorText(caught); }
    finally { busy.value = false; }
}
async function cancelOrder(id: string) {
    if (busy.value) { return; } busy.value = true; error.value = '';
    try { await request('cancel', { actionId: `crypto:${createStorageId()}`, orderId: id }); }
    catch (caught) { error.value = errorText(caught); } finally { busy.value = false; }
}
async function refresh() {
    busy.value = true; error.value = '';
    try { await request('recover'); if (chart.value) { await loadChart(); } } catch (caught) { error.value = errorText(caught); } finally { busy.value = false; }
}
async function closePosition(symbol: Symbol) {
    if (selected.value !== symbol) { showPosition(symbol); }
    chart.value = false; await nextTick();
    trade.value?.closePosition();
    scroll.value?.scrollTo({ top: 0, behavior: 'smooth' });
}
function receipt(item: Receipt) { selectedReceipt.value = item; openSheet('receipt'); }
function changeInterval(value: string) { interval.value = value; }
async function loadChart() {
    const g = ++generation; chartBusy.value = chart.value;
    try {
        if (!chart.value) { await props.bridge.request('crypto-trading/chart-close', {}); return; }
        const response = await props.bridge.request('crypto-trading/chart', { market: market.value, symbol: selected.value, interval: interval.value }, 20000) as { result: TradingView };
        if (g === generation) { apply(response.result); }
    } catch (caught) { if (g === generation) { error.value = errorText(caught); } }
    finally { if (g === generation) { chartBusy.value = false; } }
}
watch([chart, selected, market, interval], loadChart);
function receiptName(r: Receipt) {
    if (r.reason) { return COPY[r.reason]; }
    if (r.kind === 'adjust') { return COPY.adjust; }
    if (r.kind === 'fill') { return r.side === 'buy' ? COPY.buy : COPY.sell; }
    return r.kind === 'exchange' ? COPY.exchange : r.kind === 'transfer' ? COPY.transfer : r.kind === 'funding' ? COPY.funding : COPY.liquidated;
}
useAppBack(() => { if (paymentMode.value) { paymentMode.value = null; return true; } if (sheet.value) { closeSheet(); return true; } if (chart.value) { chart.value = false; if (chartOrigin.value) { page.value = 'markets'; chartOrigin.value = false; } return true; } return false; });
function syncPayments() {
    if (!state.value.payments.account || state.value.payments.busy) { return; }
    void request('payments/sync').catch(caught => console.error(COPY.payments, caught));
}
watch(() => quote.value.price, value => { if (awaitingFirstPrice && value !== '0') { price.value = decimal(BigInt(value)); awaitingFirstPrice = false; } });
watch(notice, value => { if (noticeTimer) { clearTimeout(noticeTimer); } if (value) { noticeTimer = setTimeout(() => { notice.value = ''; }, 3000); } });
onMounted(() => {
    window.addEventListener('online', syncPayments);
    unsubscribe = props.bridge.subscribe(message => { if (message.type === 'crypto-trading/state') { apply((message.payload as { state: TradingView }).state); } });
    clock = setInterval(() => { now.value = Date.now(); }, 1000);
    if (quote.value.price !== '0') { price.value = decimal(BigInt(quote.value.price)); awaitingFirstPrice = false; }
});
onBeforeUnmount(() => { window.removeEventListener('online', syncPayments); generation++; unsubscribe(); if (clock) { clearInterval(clock); } if (noticeTimer) { clearTimeout(noticeTimer); } });
</script>

<template>
    <main class="ct-app">
        <header class="ct-header"><h1>{{ COPY.title }}</h1><div><button type="button" class="ct-text" @click="openSheet('fees')">{{ COPY.feeRules }}</button></div></header>
        <aside v-if="(error && !sheet) || state.message || recovery.message || recovery.recovering || !['ready', 'loading', 'saving'].includes(state.status)" class="ct-notice" role="status"><span>{{ (error && !sheet ? error : '') || (recovery.recovering ? COPY.restoring : state.status === 'unconfirmed' ? COPY.uncertain : recovery.message || state.message || COPY.failed) }}</span><button type="button" :disabled="busy" @click="refresh">{{ state.status === 'unconfirmed' ? COPY.save : COPY.refresh }}</button><button v-if="recovery.missingHistory" type="button" @click="openSheet('resume')">{{ COPY.resume }}</button></aside>
        <div v-if="notice" class="ct-toast" role="status" @click="notice = ''">{{ notice }}</div>
        <div ref="scroll" class="ct-scroll">
            <MarketList v-if="page === 'markets'" :quotes="state.quotes[listMarket]" :market="listMarket" :now="now" @market="listMarket = $event" @select="selectPair($event, true)" />
            <template v-else-if="page !== 'assets'">
                <div class="ct-pair"><div><button type="button" class="ct-pair-picker" :aria-label="COPY.selectPair" @click="openSheet('pairs')"><strong>{{ page === 'spot' ? instrument.base + '/USDT' : selected }}</strong><TradeIcon name="chevron" /></button><span v-if="page === 'futures'" class="ct-perpetual">{{ COPY.perpetual }}</span><small :class="Number(quote.change) < 0 ? 'is-down' : 'is-up'">{{ Number(quote.change) > 0 ? '+' : '' }}{{ Number(quote.change).toFixed(2) }}%</small></div><button type="button" :aria-label="chart ? COPY.trade : COPY.chart" :aria-pressed="chart" @click="chart = !chart"><TradeIcon :name="chart ? 'spot' : 'futures'" /></button></div>
                <div v-if="connection && page === 'spot'" class="ct-connection"><i />{{ connection }}</div>
                <template v-if="chart">
                    <div class="ct-chart-price"><strong :class="Number(quote.change) < 0 ? 'is-down' : 'is-up'">{{ quote.price === '0' ? '—' : display(quote.price) }}</strong><span>USDT</span></div>
                    <div class="ct-periods"><button v-for="period in ['1m', '15m', '1h', '4h', '1d']" :key="period" type="button" :class="{ active: interval === period }" @click="changeInterval(period)">{{ period }}</button><span v-if="visibleChart?.historyDelayed">{{ COPY.chartRetry }}</span><span v-else-if="chartBusy">…</span></div>
                    <Candles :key="market + selected + interval" :data="visibleChart" :interval="interval" />
                </template>
                <FuturesTrade
                    v-if="page === 'futures'" :key="selected" ref="trade" :state="state" :symbol="selected" :now="now" :countdown="fundingCountdown"
                    :disabled="disabled" :request="request" @transfer="openSheet('transfer')" @refresh="refresh" @notice="notice = $event"
                    @manage="manage(selected, 'leverageTitle')" @placed="tab = $event ? 'orders' : 'position'"
                />
                <div v-else-if="!chart" class="ct-terminal">
                    <form class="ct-order-form" @submit.prevent="beginOrder">
                        <div class="ct-side"><button type="button" class="buy" :class="{ active: side === 'buy' }" @click="side = 'buy'">{{ COPY.buy }}</button><button type="button" class="sell" :class="{ active: side === 'sell' }" @click="side = 'sell'">{{ COPY.sell }}</button></div>
                        <select v-model="orderType" :aria-label="COPY.limit"><option value="limit">{{ COPY.limit }}</option><option value="market">{{ COPY.market }}</option></select>
                        <label class="ct-input"><input v-if="orderType === 'limit'" v-model="price" inputmode="decimal" :aria-label="COPY.price" :placeholder="COPY.price" @input="keepEnteredPrice"><span v-else class="ct-market-price">{{ COPY.market }}</span><span>USDT</span></label>
                        <label class="ct-input"><input v-model="quantity" inputmode="decimal" :aria-label="COPY.quantity" :placeholder="COPY.quantity"><span>{{ instrument.base }}</span></label>
                        <div class="ct-fractions"><button v-for="percent in [25, 50, 75, 100]" :key="percent" type="button" @click="chooseFraction(percent)">{{ percent }}%</button></div>
                        <dl class="ct-estimate"><div><dt>{{ COPY.available }}</dt><dd>{{ display(availableBalance, balanceUnit !== 'USDT' ? 8 : 2) }} <button type="button" :aria-label="page === 'spot' ? COPY.exchange : COPY.transfer" @click="openSheet(page === 'spot' ? 'exchange' : 'transfer')"><TradeIcon name="swap" /></button></dd></div><div><dt>{{ COPY.total }}</dt><dd>{{ display(notional) }} <small>USDT</small></dd></div><div><dt>{{ COPY.fee }}</dt><dd>{{ display(estimatedFee, page === 'spot' && side === 'buy' ? 8 : 4) }}<small>{{ page === 'spot' && side === 'buy' ? ' ' + instrument.base : ' USDT' }}</small></dd></div></dl>
                        <button class="ct-submit" :class="side === 'buy' ? 'buy' : 'sell'" type="submit" :disabled="disabled || stale">{{ busy ? COPY.pending : buttonLabel }}</button>
                    </form>
                    <OrderBook :base="instrument.base" :book="book" :price="quote.price" :change="quote.change" @price="pickPrice" />
                </div>
                <button v-if="chart && page === 'spot'" class="ct-chart-trade" type="button" @click="tradeFromChart">{{ COPY.trade }}</button>
                <div class="ct-ledger-tabs"><button v-if="page === 'futures'" type="button" :class="{ active: tab === 'position' }" @click="tab = 'position'">{{ COPY.position }} ({{ visiblePositions.length }})</button><button type="button" :class="{ active: tab === 'orders' }" @click="tab = 'orders'">{{ COPY.orders }} ({{ filteredOrders.length }})</button><button type="button" :class="{ active: tab === 'fills' }" @click="tab = 'fills'">{{ COPY.fills }}</button></div>
                <div v-if="tab === 'orders'" class="ct-ledger"><p v-if="!filteredOrders.length" class="ct-empty">{{ COPY.noOrders }}</p><article v-for="o in filteredOrders" :key="o.id" class="ct-order"><header><strong :class="o.side === 'buy' ? 'is-up' : 'is-down'">{{ o.side === 'buy' ? COPY.buy : COPY.sell }} · {{ instrument.base }}</strong><button type="button" :disabled="disabled" @click="cancelOrder(o.id)">{{ COPY.cancel }}</button></header><dl><div><dt>{{ COPY.price }}</dt><dd>{{ display(o.price) }}</dd></div><div><dt>{{ COPY.remaining }}</dt><dd>{{ display(o.remaining, 8) }}</dd></div></dl></article></div>
                <div v-else-if="tab === 'position'" class="ct-ledger">
                    <label class="ct-check"><input v-model="currentOnly" type="checkbox">{{ COPY.currentOnly }}</label>
                    <p v-if="!visiblePositions.length" class="ct-empty">{{ COPY.noPosition }}</p>
                    <article v-for="p in visiblePositions" :key="p.symbol" class="ct-position">
                        <header>
                            <strong :class="p.side === 'buy' ? 'is-up' : 'is-down'">{{ p.side === 'buy' ? COPY.longSide : COPY.shortSide }} · {{ p.symbol }}</strong>
                            <span>{{ COPY[p.mode] }}</span><button type="button" :aria-label="COPY.leverageTitle" @click="manage(p.symbol, 'leverageTitle')">{{ p.leverage }}× ▾</button>
                        </header>
                        <div class="ct-position-profit" :class="profitColor(p.pnl)">
                            <div><span>{{ COPY.unrealized }} (USDT)</span><strong>{{ signed(p.pnl) }}</strong></div>
                            <div><span>{{ COPY.roe }}</span><b>{{ signedRate(p.roe) }}</b></div>
                        </div>
                        <dl>
                            <div><dt>{{ COPY.quantity }} ({{ INSTRUMENTS[p.symbol].base }})</dt><dd>{{ decimal(BigInt(p.quantity)) }}</dd></div>
                            <div><dt>{{ COPY.entry }}</dt><dd>{{ display(p.entry) }}</dd></div>
                            <div><dt>{{ COPY.mark }}</dt><dd>{{ state.quotes.futures[p.symbol].markAt ? display(state.quotes.futures[p.symbol].mark) : '—' }}</dd></div>
                            <div><dt>{{ COPY.liquidation }}</dt><dd>{{ p.liquidation && p.liquidation !== '0' ? display(p.liquidation) : '—' }}</dd></div>
                            <div><dt>{{ COPY.margin }}</dt><dd>{{ display(p.margin) }} USDT</dd></div>
                            <div><dt>{{ COPY.ratio }}</dt><dd :class="{ 'is-down': p.ratio && BigInt(p.ratio) < 300n * UNIT }">{{ p.ratio ? display(p.ratio) + '%' : '—' }} {{ p.ratio && BigInt(p.ratio) < 300n * UNIT ? COPY.warning : '' }}</dd></div>
                            <div v-for="(value,key) in p.stops" :key="key"><dt>{{ COPY[key] }}</dt><dd>{{ display(value!) }}</dd></div>
                        </dl>
                        <p v-if="p.trigger" class="ct-decision-note">{{ COPY[p.trigger] }} · {{ COPY.closing }}</p>
                        <div v-else class="ct-manage">
                            <button v-if="p.mode === 'isolated'" type="button" @click="manage(p.symbol, 'adjust')">{{ COPY.adjust }}</button>
                            <button type="button" @click="manage(p.symbol, 'protect')">{{ COPY.protect }}</button>
                            <button type="button" @click="closePosition(p.symbol)">{{ COPY.close }}</button>
                            <button type="button" @click="manage(p.symbol, 'closeAll')">{{ COPY.closeAll }}</button>
                        </div>
                    </article>
                </div>
                <div v-else class="ct-ledger"><p v-if="!filteredFills.length" class="ct-empty">{{ COPY.noFills }}</p><button v-for="r in filteredFills" :key="r.id" type="button" class="ct-record" @click="receipt(r)"><span><b :class="r.side === 'buy' ? 'is-up' : 'is-down'">{{ receiptName(r) }}</b><small>{{ date(r.at) }}</small></span><span>{{ r.net !== undefined ? signed(r.net) : display(r.quantity ?? '0', 8) }}<small>{{ r.net !== undefined ? COPY.net + ' · USDT' : instrument.base }}</small></span></button></div>
            </template>
            <template v-else>
                <section class="ct-assets-total"><span>{{ COPY.equity }} (USDT)</span><strong>{{ total === null ? '—' : display(total) }}</strong><p v-if="staleValuation" class="ct-valuation">{{ COPY.valuationTime }} {{ date(staleValuation) }}</p><div class="ct-asset-actions"><button type="button" @click="openSheet('exchange')"><TradeIcon name="assets" />{{ COPY.exchange }}</button><button type="button" @click="openSheet('transfer')"><TradeIcon name="swap" />{{ COPY.transfer }}</button><button type="button" @click="paymentMode = 'receive'"><TradeIcon name="receive" />{{ COPY.receive }}</button><button type="button" @click="paymentMode = 'send'"><TradeIcon name="send" />{{ COPY.send }}</button></div></section>
                <section class="ct-asset-list">
                    <div v-if="state.payments.account" class="ct-payment-asset-status"><span>{{ state.payments.error || (state.payments.busy ? COPY.pending : COPY.payments) }}</span><button type="button" @click="paymentMode = 'records'">{{ COPY.paymentRecords }}</button></div>
                    <h2>{{ COPY.spot }}</h2>
                    <article><header><b class="ct-coin usdt">₮</b><strong>USDT</strong><b>{{ display(state.usdt) }}</b></header><dl><div><dt>{{ COPY.free }}</dt><dd>{{ display(state.free.usdt) }}</dd></div><div><dt>{{ COPY.frozen }}</dt><dd>{{ display(BigInt(state.usdt) - BigInt(state.free.usdt)) }}</dd></div></dl></article>
                    <article v-for="symbol in SYMBOLS" :key="symbol"><header><b class="ct-coin" :style="{ background: INSTRUMENTS[symbol].color }">{{ INSTRUMENTS[symbol].glyph }}</b><strong>{{ INSTRUMENTS[symbol].base }}</strong><b>{{ display(state.assets[symbol], 8) }}</b></header><dl><div><dt>{{ COPY.free }}</dt><dd>{{ display(state.free.assets[symbol], 8) }}</dd></div><div><dt>{{ COPY.frozen }}</dt><dd>{{ display(BigInt(state.assets[symbol]) - BigInt(state.free.assets[symbol]), 8) }}</dd></div></dl></article>
                    <h2>{{ COPY.futures }}</h2>
                    <article><header><strong>USDT</strong><b>{{ state.totalFutures === null ? '—' : display(state.totalFutures) }}</b></header><dl><div><dt>{{ COPY.free }}</dt><dd>{{ display(state.free.futures) }}</dd></div><div><dt>{{ COPY.margin }}</dt><dd>{{ display(totalMargin) }}</dd></div></dl></article>
                    <button v-for="p in positions" :key="p.symbol" class="ct-record" type="button" :aria-label="COPY.viewPosition + ' ' + p.symbol" @click="showPosition(p.symbol)"><span><b>{{ INSTRUMENTS[p.symbol].base }}</b><small>{{ p.side === 'buy' ? COPY.longSide : COPY.shortSide }} · {{ p.leverage }}×</small></span><span :class="profitColor(p.pnl)">{{ signed(p.pnl) }} USDT<small>{{ COPY.roe }} {{ signedRate(p.roe) }}</small></span></button>
                    <div class="ct-summary-row"><span>{{ COPY.wallet }}</span><strong>{{ state.wallet.toLocaleString() }} ¤</strong></div><div class="ct-summary-row"><span>{{ COPY.accumulatedFees }}</span><strong>{{ display(state.feeTotal, 4) }} USDT</strong></div><button class="ct-summary-row ct-records-link" type="button" @click="openSheet('records')"><span>{{ COPY.records }}</span><TradeIcon name="records" /></button>
                </section>
            </template>
        </div>
        <nav class="ct-nav" :aria-label="COPY.navigation"><button v-for="item in ['markets', 'spot', 'futures', 'assets'] as const" :key="item" type="button" :aria-current="page === item ? 'page' : undefined" @click="switchPage(item)"><TradeIcon :name="item" /><span>{{ COPY[item] }}</span></button></nav>
        <PositionSheet
            v-if="management && managed && managed.openedAt === management.openedAt" :p="managed" :state="state" :action="management.action" :request="request"
            @notice="notice = $event" @close="management = null"
        />
        <PaymentsSheet v-if="paymentMode" :bridge="props.bridge" :state="state" :initial-mode="paymentMode" @update="apply" @close="paymentMode = null" />
        <TradeSheet v-if="sheet" :title="sheet === 'pairs' ? COPY.selectPair : sheet === 'order' ? COPY.confirmOrder : sheet === 'fees' ? COPY.feeRules : sheet === 'receipt' || sheet === 'records' ? COPY.records : sheet === 'resume' ? COPY.resume : COPY[sheet]" :busy="busy" @close="closeSheet">
            <MarketList v-if="sheet === 'pairs'" compact :quotes="state.quotes[market]" :market="market" :now="now" :selected="selected" @select="selectPair($event)" />
            <template v-else-if="sheet === 'exchange' || sheet === 'transfer'"><button type="button" class="ct-funds-direction" @click="direction *= -1; funds = ''">{{ fundsLabel }}<TradeIcon name="swap" /></button><label class="ct-input ct-funds-input"><input v-model="funds" :aria-label="COPY.amount" :placeholder="COPY.amount" inputmode="decimal"><button type="button" @click="funds = decimal(fundsMaximum)">{{ COPY.maximum }}</button></label><div class="ct-summary-row"><span>{{ COPY.available }}</span><b>{{ display(fundsMaximum) }}</b></div><template v-if="sheet === 'exchange'"><div class="ct-summary-row"><span>{{ COPY.rate }}</span><b>0 {{ COPY.feePaid }}</b></div><p class="ct-decision-note">{{ COPY.exchangeInfo }}</p></template></template>
            <template v-else-if="sheet === 'order'"><div class="ct-confirm-side" :class="side === 'buy' ? 'is-up' : 'is-down'">{{ buttonLabel }} {{ instrument.base }}{{ '/USDT' }}</div><dl class="ct-details"><div><dt>{{ COPY.quantity }}</dt><dd>{{ display(q, 8) }} {{ instrument.base }}</dd></div><div><dt>{{ COPY.price }}</dt><dd>{{ orderType === 'market' ? COPY.market : display(chosenPrice) }}</dd></div><div><dt>{{ COPY.total }}</dt><dd>{{ display(notional) }} USDT</dd></div><div><dt>{{ COPY.fee }}</dt><dd>{{ display(estimatedFee, page === 'spot' && side === 'buy' ? 8 : 4) }} {{ page === 'spot' && side === 'buy' ? instrument.base : 'USDT' }}</dd></div></dl><p class="ct-decision-note">{{ page === 'futures' ? COPY.risk : COPY.session }}</p></template>
            <template v-else-if="sheet === 'fees'"><dl class="ct-details"><div v-for="row in [[COPY.feeSpot, RULES.spotFee], [COPY.feeMaker, RULES.makerFee], [COPY.feeTaker, RULES.takerFee], [COPY.clearingFee, CONTRACTS[selected].liquidationFee]] as const" :key="row[0]"><dt>{{ row[0] }}</dt><dd>{{ Number(decimal(row[1])) * 100 }}%</dd></div></dl><p class="ct-decision-note">{{ COPY.simulatorPolicy }}</p><p class="ct-decision-note">{{ riskTier(selected) }}</p><p class="ct-decision-note">{{ COPY.tradeRules }} {{ COPY.simulationClearing }}</p><p class="ct-decision-note">{{ COPY.risk }}</p></template>
            <template v-else-if="sheet === 'receipt' && selectedReceipt"><div v-if="selectedReceipt.net !== undefined" class="ct-receipt-profit"><span>{{ COPY.net }} (USDT)</span><strong :class="profitColor(selectedReceipt.net)">{{ signed(selectedReceipt.net) }}</strong></div><p>{{ receiptName(selectedReceipt) }} {{ selectedReceipt.symbol ? INSTRUMENTS[selectedReceipt.symbol].base : '' }} · {{ date(selectedReceipt.at) }}</p><dl class="ct-details"><div v-if="selectedReceipt.netRoe !== undefined"><dt>{{ COPY.netRoe }}</dt><dd :class="profitColor(selectedReceipt.netRoe)">{{ signedRate(selectedReceipt.netRoe) }}</dd></div><div v-if="selectedReceipt.price"><dt>{{ selectedReceipt.offline ? COPY.statusOffline : COPY.price }}</dt><dd>{{ display(selectedReceipt.price) }}</dd></div><div v-if="selectedReceipt.quantity"><dt>{{ COPY.quantity }}</dt><dd>{{ display(selectedReceipt.quantity, 8) }}</dd></div><div v-if="selectedReceipt.pnl !== undefined"><dt>{{ COPY.profit }}</dt><dd>{{ signed(selectedReceipt.pnl) }}</dd></div><div v-if="selectedReceipt.openFee"><dt>{{ COPY.openFee }}</dt><dd>{{ display(selectedReceipt.openFee, 8) }} USDT</dd></div><div v-if="selectedReceipt.fee"><dt>{{ COPY.feePaid }}</dt><dd>{{ display(selectedReceipt.fee, 8) }} {{ selectedReceipt.feeAsset }}</dd></div><div v-if="selectedReceipt.funding"><dt>{{ COPY.funding }}</dt><dd>{{ signed(selectedReceipt.funding) }}</dd></div><div v-if="selectedReceipt.change"><dt>{{ COPY.amount }}</dt><dd>{{ signed(selectedReceipt.change) }} USDT</dd></div></dl></template>
            <template v-else-if="sheet === 'records'"><p v-if="!state.receipts.length" class="ct-empty">{{ COPY.noRecords }}</p><button v-for="r in state.receipts" :key="r.id" type="button" class="ct-record" @click="selectedReceipt = r; sheet = 'receipt'"><span>{{ receiptName(r) }} {{ r.symbol ? INSTRUMENTS[r.symbol].base : '' }}<small>{{ date(r.at) }}</small></span><b>{{ r.change !== undefined ? signed(r.change) : r.net !== undefined ? signed(r.net) : display(r.feeQuote ?? '0', 4) }}</b></button></template>
            <p v-else-if="sheet === 'resume'" class="ct-decision-note">{{ COPY.gaps }}</p>
            <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
            <button v-if="['exchange', 'transfer', 'order', 'resume'].includes(sheet)" type="button" class="ct-confirm" :disabled="disabled" @click="submit">{{ busy ? COPY.pending : COPY.confirm }}</button>
        </TradeSheet>
    </main>
</template>
