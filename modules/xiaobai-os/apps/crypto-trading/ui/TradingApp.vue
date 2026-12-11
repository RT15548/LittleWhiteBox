<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, toRaw, watch } from 'vue';
import type { XiaobaiOsAppProps } from '../../../shell/app-contract.js';
import { useAppBack } from '../../../shell/app-src/navigation/app-navigation.js';
import { createStorageId } from '../../../kernel/identity.js';
import { ceilDiv, decimal, display, mul, units, UNIT } from '../../../domains/crypto-trading/money.js';
import { RULES, CONTRACTS, contractLimit, leverages } from '../../../domains/crypto-trading/rules.js';
import { feeRate, liquidationPrice } from '../../../domains/crypto-trading/ledger.js';
import type { Market, Receipt, Symbol } from '../../../domains/crypto-trading/types.js';
import type { TradingView } from '../types.js';
import { APHORISMS, COPY, errorText, riskTier } from '../copy.js';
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
const page = ref<Market | 'assets' | 'markets'>('markets'), side = ref<'buy' | 'sell'>('buy'), intent = ref<'open' | 'close'>('open');
const orderType = ref<'limit' | 'market'>('limit'), price = ref(''), quantity = ref(''), leverage = ref(5);
const sizing = ref<'margin' | 'quantity'>('margin'), marginInput = ref('');
const busy = ref(false), error = ref(''), notice = ref('');
const tab = ref<'orders' | 'position' | 'fills'>('orders'), chart = ref(false), interval = ref('1m');
const chartBusy = ref(false), chartOrigin = ref(false);
const selected = ref<Symbol>('BTCUSDT'), listMarket = ref<Market>('spot');
const instrument = computed(() => INSTRUMENTS[selected.value]);
const position = computed(() => state.value.positions[selected.value]);
const recovery = computed(() => state.value.recovery[selected.value]);
const availableLeverages = computed(() => leverages(selected.value));
const sheet = ref<null | 'exchange' | 'transfer' | 'order' | 'fees' | 'receipt' | 'resume' | 'records' | 'pairs'>(null);
const paymentMode = ref<'receive' | 'send' | 'records' | null>(null);
const selectedReceipt = ref<Receipt | null>(null), funds = ref(''), direction = ref(1), actionId = ref('');
const pendingOrder = ref<Record<string, unknown> | null>(null);
const aphorism = ref(0), now = ref(Date.now());
let unsubscribe = () => {}, clock: ReturnType<typeof setInterval> | null = null, aphorismClock: ReturnType<typeof setInterval> | null = null, noticeTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;
let awaitingFirstPrice = true;
const market = computed<Market>(() => page.value === 'futures' ? 'futures' : 'spot');
const quote = computed(() => state.value.quotes[market.value][selected.value]);
const book = computed(() => state.value.books[market.value][selected.value]);
const spec = computed(() => state.value.specifications[market.value][selected.value]);
const stale = computed(() => !spec.value || !book.value || now.value - book.value.at > RULES.quoteLifetime || (market.value === 'futures' && (!quote.value.markAt || now.value - quote.value.markAt > RULES.quoteLifetime)));
const quoteStale = computed(() => !quote.value.at || now.value - quote.value.at > RULES.quoteLifetime);
const connection = computed(() => !quote.value.at ? COPY.quoteUnavailable : quoteStale.value ? COPY.stale : !chart.value && stale.value ? COPY.waitingBook : '');
const disabled = computed(() => busy.value || !state.value.ready || state.value.status !== 'ready');
const chosenPrice = computed(() => pendingOrder.value ? BigInt(String(pendingOrder.value.price)) : orderType.value === 'limit' ? readUnits(price.value) : BigInt((side.value === 'buy' ? book.value?.asks : book.value?.bids)?.[0]?.[0] ?? '0'));
const marginSizing = computed(() => market.value === 'futures' && intent.value === 'open' && sizing.value === 'margin');
const q = computed(() => {
    if (pendingOrder.value) { return BigInt(String(pendingOrder.value.quantity)); }
    if (!marginSizing.value) { return readUnits(quantity.value); }
    if (!spec.value || chosenPrice.value <= 0n) { return 0n; }
    const step = BigInt(orderType.value === 'market' ? spec.value.marketStep : spec.value.step);
    return readUnits(marginInput.value) * BigInt(leverage.value) * UNIT / chosenPrice.value / step * step;
});
const notional = computed(() => mul(chosenPrice.value, q.value));
const estimatedFee = computed(() => mul(market.value === 'spot' && side.value === 'buy' ? q.value : notional.value, feeRate(market.value, false)));
const estimatedMargin = computed(() => ceilDiv(notional.value, BigInt(leverage.value)));
const estimatedLiquidation = computed(() => {
    if (market.value !== 'futures' || intent.value !== 'open' || q.value <= 0n || chosenPrice.value <= 0n || notional.value > contractLimit(selected.value)) { return null; }
    const old = position.value;
    if (old && (old.side !== side.value || old.leverage !== leverage.value)) { return null; }
    return liquidationPrice({ symbol: selected.value, side: side.value, leverage: leverage.value, quantity: q.value + BigInt(old?.quantity ?? '0'),
        basis: notional.value + BigInt(old?.basis ?? '0'), margin: estimatedMargin.value + BigInt(old?.margin ?? '0'), openFees: 0n, funding: 0n, openedAt: now.value });
});
const availableBalance = computed(() => market.value === 'spot' ? (side.value === 'buy' ? state.value.free.usdt : state.value.free.assets[selected.value]) : intent.value === 'close' ? state.value.free.closable[selected.value] : state.value.free.futures);
const balanceUnit = computed(() => (market.value === 'spot' && side.value === 'sell') || (market.value === 'futures' && intent.value === 'close') ? instrument.value.base : 'USDT');
const buttonLabel = computed(() => market.value === 'spot' ? COPY[side.value] : intent.value === 'close' ? (side.value === 'sell' ? COPY.closeLong : COPY.closeShort) : side.value === 'buy' ? COPY.long : COPY.short);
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
function readUnits(text: string) { try { return units(text || '0'); } catch { return 0n; } }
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
    apply(response.result);
}
function openSheet(which: typeof sheet.value) { sheet.value = which; error.value = ''; funds.value = ''; direction.value = 1; actionId.value = `crypto:${createStorageId()}`; }
function closeSheet() { if (!busy.value) { sheet.value = null; pendingOrder.value = null; error.value = ''; } }
function resetOrder() {
    intent.value = 'open'; side.value = 'buy'; awaitingFirstPrice = quote.value.price === '0';
    price.value = awaitingFirstPrice ? '' : decimal(BigInt(quote.value.price)); quantity.value = ''; marginInput.value = ''; interval.value = '1m';
    tab.value = page.value === 'futures' ? 'position' : 'orders'; error.value = ''; notice.value = '';
    leverage.value = position.value?.leverage ?? Math.min(leverage.value, CONTRACTS[selected.value].maxLeverage);
}
function switchPage(next: typeof page.value) { page.value = next; chart.value = false; chartOrigin.value = false; resetOrder(); }
function selectPair(symbol: Symbol, fromList = false) {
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
    if (marginSizing.value) {
        marginInput.value = decimal(available * UNIT / (UNIT + RULES.takerFee * BigInt(leverage.value))); return;
    }
    const step = BigInt(orderType.value === 'market' ? spec.marketStep : spec.step);
    let result = balanceUnit.value !== 'USDT' ? available : available * UNIT / chosenPrice.value;
    if (market.value === 'futures' && intent.value === 'open') { result = available * UNIT * UNIT * BigInt(leverage.value) / chosenPrice.value / (UNIT + RULES.takerFee * BigInt(leverage.value)); }
    quantity.value = decimal(result / step * step);
}
function beginOrder() {
    error.value = '';
    if (stale.value) { error.value = errorText('trade_stale'); return; }
    if (q.value <= 0n || chosenPrice.value <= 0n) { error.value = errorText('trade_amount'); return; }
    openSheet('order');
    pendingOrder.value = { symbol: selected.value, market: market.value, side: side.value, intent: intent.value, type: orderType.value,
        price: chosenPrice.value.toString(), quantity: q.value.toString(), leverage: leverage.value,
        ...(marginSizing.value ? { marginBudget: readUnits(marginInput.value).toString() } : {}) };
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
        sheet.value = null; pendingOrder.value = null; quantity.value = ''; marginInput.value = '';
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
function closePosition() {
    intent.value = 'close'; side.value = position.value?.side === 'buy' ? 'sell' : 'buy';
    orderType.value = 'market'; quantity.value = decimal(BigInt(state.value.free.closable[selected.value]));
    document.querySelector('.ct-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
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
    if (r.kind === 'fill') { return r.side === 'buy' ? COPY.buy : COPY.sell; }
    return r.kind === 'exchange' ? COPY.exchange : r.kind === 'transfer' ? COPY.transfer : r.kind === 'funding' ? COPY.funding : COPY.liquidated;
}
useAppBack(() => { if (paymentMode.value) { paymentMode.value = null; return true; } if (sheet.value) { closeSheet(); return true; } if (chart.value) { chart.value = false; if (chartOrigin.value) { page.value = 'markets'; chartOrigin.value = false; } return true; } return false; });
function syncPayments() {
    if (!state.value.payments.account || state.value.payments.busy) { return; }
    void request('payments/sync').catch(caught => console.error(COPY.payments, caught));
}
watch(() => quote.value.price, value => { if (awaitingFirstPrice && value !== '0') { price.value = decimal(BigInt(value)); awaitingFirstPrice = false; } });
watch(() => position.value?.leverage, value => { if (value && page.value === 'futures') { leverage.value = value; } });
watch(notice, value => { if (noticeTimer) { clearTimeout(noticeTimer); } if (value) { noticeTimer = setTimeout(() => { notice.value = ''; }, 3000); } });
onMounted(() => {
    window.addEventListener('online', syncPayments);
    unsubscribe = props.bridge.subscribe(message => { if (message.type === 'crypto-trading/state') { apply((message.payload as { state: TradingView }).state); } });
    clock = setInterval(() => { now.value = Date.now(); }, 1000);
    aphorismClock = setInterval(() => { aphorism.value = (aphorism.value + 1) % APHORISMS.length; }, 21000);
    if (quote.value.price !== '0') { price.value = decimal(BigInt(quote.value.price)); awaitingFirstPrice = false; }
});
onBeforeUnmount(() => { window.removeEventListener('online', syncPayments); generation++; unsubscribe(); if (clock) { clearInterval(clock); } if (aphorismClock) { clearInterval(aphorismClock); } if (noticeTimer) { clearTimeout(noticeTimer); } });
</script>

<template>
    <main class="ct-app">
        <header class="ct-header"><h1>{{ COPY.title }}</h1><div><button type="button" class="ct-text" @click="openSheet('fees')">{{ COPY.feeRules }}</button></div></header>
        <aside v-if="(error && !sheet) || state.message || recovery.message || recovery.recovering || !['ready', 'loading', 'saving'].includes(state.status)" class="ct-notice" role="status"><span>{{ (error && !sheet ? error : '') || (recovery.recovering ? COPY.restoring : state.status === 'unconfirmed' ? COPY.uncertain : recovery.message || state.message || COPY.failed) }}</span><button type="button" :disabled="busy" @click="refresh">{{ state.status === 'unconfirmed' ? COPY.save : COPY.refresh }}</button><button v-if="recovery.missingHistory" type="button" @click="openSheet('resume')">{{ COPY.resume }}</button></aside>
        <div v-if="notice" class="ct-toast" role="status" @click="notice = ''">{{ notice }}</div>
        <div class="ct-scroll">
            <MarketList v-if="page === 'markets'" :quotes="state.quotes[listMarket]" :market="listMarket" :now="now" @market="listMarket = $event" @select="selectPair($event, true)" />
            <template v-else-if="page !== 'assets'">
                <div class="ct-pair"><div><button type="button" class="ct-pair-picker" :aria-label="COPY.selectPair" @click="openSheet('pairs')"><strong>{{ page === 'spot' ? instrument.base + '/USDT' : selected }}</strong><TradeIcon name="chevron" /></button><span v-if="page === 'futures'" class="ct-perpetual">{{ COPY.perpetual }}</span><small :class="Number(quote.change) < 0 ? 'is-down' : 'is-up'">{{ Number(quote.change) > 0 ? '+' : '' }}{{ Number(quote.change).toFixed(2) }}%</small></div><button type="button" :aria-label="chart ? COPY.trade : COPY.chart" :aria-pressed="chart" @click="chart = !chart"><TradeIcon :name="chart ? 'spot' : 'futures'" /></button></div>
                <div class="ct-market-strip">
                    <div class="ct-aphorism"><div><span :key="aphorism">{{ APHORISMS[aphorism] }}</span></div></div>
                    <div v-if="connection" class="ct-connection"><i />{{ connection }}</div>
                </div>
                <template v-if="chart">
                    <div class="ct-chart-price"><strong :class="Number(quote.change) < 0 ? 'is-down' : 'is-up'">{{ quote.price === '0' ? '—' : display(quote.price) }}</strong><span>USDT</span></div>
                    <div class="ct-periods"><button v-for="period in ['1m', '15m', '1h', '4h', '1d']" :key="period" type="button" :class="{ active: interval === period }" @click="changeInterval(period)">{{ period }}</button><span v-if="visibleChart?.historyDelayed">{{ COPY.chartRetry }}</span><span v-else-if="chartBusy">…</span></div>
                    <Candles :key="market + selected + interval" :data="visibleChart" :interval="interval" />
                </template>
                <div v-if="!chart" class="ct-terminal">
                    <form class="ct-order-form" @submit.prevent="beginOrder">
                        <div v-if="page === 'futures'" class="ct-contract-controls"><span>{{ COPY.isolated }}</span><select v-model="leverage" :disabled="!!position" :aria-label="COPY.leverage"><option v-for="l in availableLeverages" :key="l" :value="l">{{ l }}×</option></select></div>
                        <div v-if="page === 'futures'" class="ct-open-close"><button type="button" :class="{ active: intent === 'open' }" @click="intent = 'open'">{{ COPY.open }}</button><button type="button" :class="{ active: intent === 'close' }" @click="closePosition">{{ COPY.close }}</button></div>
                        <div class="ct-side"><button type="button" class="buy" :class="{ active: side === 'buy' }" @click="side = 'buy'">{{ page === 'spot' ? COPY.buy : intent === 'open' ? COPY.long : COPY.closeShort }}</button><button type="button" class="sell" :class="{ active: side === 'sell' }" @click="side = 'sell'">{{ page === 'spot' ? COPY.sell : intent === 'open' ? COPY.short : COPY.closeLong }}</button></div>
                        <select v-model="orderType" :aria-label="COPY.limit"><option value="limit">{{ COPY.limit }}</option><option value="market">{{ COPY.market }}</option></select>
                        <label class="ct-input"><input v-if="orderType === 'limit'" v-model="price" inputmode="decimal" :aria-label="COPY.price" :placeholder="COPY.price" @input="keepEnteredPrice"><span v-else class="ct-market-price">{{ COPY.market }}</span><span>USDT</span></label>
                        <div v-if="page === 'futures' && intent === 'open'" class="ct-size-mode">
                            <button v-for="mode in ['margin','quantity'] as const" :key="mode" type="button" :aria-pressed="sizing === mode" @click="sizing = mode">{{ COPY[mode] }}</button>
                        </div>
                        <label v-if="marginSizing" class="ct-input"><input v-model="marginInput" inputmode="decimal" :aria-label="COPY.margin" :placeholder="COPY.margin"><span>USDT</span></label>
                        <label v-else class="ct-input"><input v-model="quantity" inputmode="decimal" :aria-label="COPY.quantity" :placeholder="COPY.quantity"><span>{{ instrument.base }}</span></label>
                        <div class="ct-fractions"><button v-for="percent in [25, 50, 75, 100]" :key="percent" type="button" @click="chooseFraction(percent)">{{ percent }}%</button></div>
                        <dl class="ct-estimate"><div><dt>{{ COPY.available }}</dt><dd>{{ display(availableBalance, balanceUnit !== 'USDT' ? 8 : 2) }} <button type="button" :aria-label="page === 'spot' ? COPY.exchange : COPY.transfer" @click="openSheet(page === 'spot' ? 'exchange' : 'transfer')"><TradeIcon name="swap" /></button></dd></div><div><dt>{{ COPY.total }}</dt><dd>{{ display(notional) }} <small>USDT</small></dd></div><div v-if="page === 'futures' && intent === 'open'"><dt>{{ marginSizing ? COPY.quantity : COPY.margin }}</dt><dd>{{ marginSizing ? decimal(q) : display(estimatedMargin) }} <small>{{ marginSizing ? instrument.base : 'USDT' }}</small></dd></div><div><dt>{{ COPY.fee }}</dt><dd>{{ display(estimatedFee, page === 'spot' && side === 'buy' ? 8 : 4) }}<small>{{ page === 'spot' && side === 'buy' ? ' ' + instrument.base : ' USDT' }}</small></dd></div></dl>
                        <button class="ct-submit" :class="side === 'buy' ? 'buy' : 'sell'" type="submit" :disabled="disabled || stale || (page === 'futures' && (recovery.recovering || recovery.failed))">{{ busy ? COPY.pending : page === 'futures' && (recovery.recovering || recovery.failed) ? COPY.settling : buttonLabel }}</button>
                    </form>
                    <OrderBook :base="instrument.base" :book="book" :price="quote.price" :change="quote.change" @price="pickPrice" />
                </div>
                <div v-if="page === 'futures'" class="ct-funding"><span>{{ COPY.mark }} <b>{{ quote.markAt ? display(quote.mark) : '—' }}</b></span><span>{{ (Number(decimal(BigInt(quote.funding))) * 100).toFixed(4) }}% / {{ fundingCountdown }}</span></div>
                <button v-if="chart" class="ct-chart-trade" type="button" @click="tradeFromChart">{{ COPY.trade }}</button>
                <div class="ct-ledger-tabs"><button v-if="page === 'futures'" type="button" :class="{ active: tab === 'position' }" @click="tab = 'position'">{{ COPY.position }} ({{ position ? 1 : 0 }})</button><button type="button" :class="{ active: tab === 'orders' }" @click="tab = 'orders'">{{ COPY.orders }} ({{ filteredOrders.length }})</button><button type="button" :class="{ active: tab === 'fills' }" @click="tab = 'fills'">{{ COPY.fills }}</button></div>
                <div v-if="tab === 'orders'" class="ct-ledger"><p v-if="!filteredOrders.length" class="ct-empty">{{ COPY.noOrders }}</p><article v-for="o in filteredOrders" :key="o.id" class="ct-order"><header><strong :class="o.side === 'buy' ? 'is-up' : 'is-down'">{{ o.side === 'buy' ? COPY.buy : COPY.sell }} · {{ instrument.base }}</strong><button type="button" :disabled="disabled" @click="cancelOrder(o.id)">{{ COPY.cancel }}</button></header><dl><div><dt>{{ COPY.price }}</dt><dd>{{ display(o.price) }}</dd></div><div><dt>{{ COPY.remaining }}</dt><dd>{{ display(o.remaining, 8) }}</dd></div></dl></article></div>
                <div v-else-if="tab === 'position'" class="ct-ledger">
                    <p v-if="!position" class="ct-empty">{{ COPY.noPosition }}</p>
                    <article v-else class="ct-position">
                        <header><strong :class="position.side === 'buy' ? 'is-up' : 'is-down'">{{ position.side === 'buy' ? COPY.longSide : COPY.shortSide }} · {{ selected }}</strong><span>{{ COPY.isolated }} {{ position.leverage }}×</span><button type="button" @click="closePosition">{{ COPY.close }}</button></header>
                        <div class="ct-position-profit" :class="profitColor(position.pnl)">
                            <div><span>{{ COPY.unrealized }} (USDT)</span><strong>{{ signed(position.pnl) }}</strong></div>
                            <div><span>{{ COPY.roe }}</span><b>{{ signedRate(position.roe) }}</b></div>
                        </div>
                        <dl><div><dt>{{ COPY.quantity }} ({{ instrument.base }})</dt><dd>{{ display(position.quantity, 8) }}</dd></div><div><dt>{{ COPY.entry }}</dt><dd>{{ display(position.entry) }}</dd></div><div><dt>{{ COPY.margin }}</dt><dd>{{ display(position.margin) }}</dd></div><div><dt>{{ COPY.liquidation }}</dt><dd>{{ display(position.liquidation) }}</dd></div></dl>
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
        <PaymentsSheet v-if="paymentMode" :bridge="props.bridge" :state="state" :initial-mode="paymentMode" @update="apply" @close="paymentMode = null" />
        <TradeSheet v-if="sheet" :title="sheet === 'pairs' ? COPY.selectPair : sheet === 'order' ? COPY.confirmOrder : sheet === 'fees' ? COPY.feeRules : sheet === 'receipt' || sheet === 'records' ? COPY.records : sheet === 'resume' ? COPY.resume : COPY[sheet]" :busy="busy" @close="closeSheet">
            <MarketList v-if="sheet === 'pairs'" compact :quotes="state.quotes[market]" :market="market" :now="now" :selected="selected" @select="selectPair($event)" />
            <template v-else-if="sheet === 'exchange' || sheet === 'transfer'"><button type="button" class="ct-funds-direction" @click="direction *= -1; funds = ''">{{ fundsLabel }}<TradeIcon name="swap" /></button><label class="ct-input ct-funds-input"><input v-model="funds" :aria-label="COPY.amount" :placeholder="COPY.amount" inputmode="decimal"><button type="button" @click="funds = decimal(fundsMaximum)">{{ COPY.maximum }}</button></label><div class="ct-summary-row"><span>{{ COPY.available }}</span><b>{{ display(fundsMaximum) }}</b></div><template v-if="sheet === 'exchange'"><div class="ct-summary-row"><span>{{ COPY.rate }}</span><b>0 {{ COPY.feePaid }}</b></div><p class="ct-decision-note">{{ COPY.exchangeInfo }}</p></template></template>
            <template v-else-if="sheet === 'order'"><div class="ct-confirm-side" :class="side === 'buy' ? 'is-up' : 'is-down'">{{ buttonLabel }} {{ instrument.base }}{{ page === 'futures' ? 'USDT · ' + leverage + '×' : '/USDT' }}</div><dl class="ct-details"><div><dt>{{ COPY.quantity }}</dt><dd>{{ display(q, 8) }} {{ instrument.base }}</dd></div><div><dt>{{ COPY.price }}</dt><dd>{{ orderType === 'market' ? COPY.market : display(chosenPrice) }}</dd></div><div><dt>{{ COPY.total }}</dt><dd>{{ display(notional) }} USDT</dd></div><template v-if="page === 'futures' && intent === 'open'"><div><dt>{{ COPY.margin }}</dt><dd>{{ display(estimatedMargin) }} USDT</dd></div><div><dt>{{ COPY.liquidation }}</dt><dd>{{ estimatedLiquidation === null ? '—' : display(estimatedLiquidation) }}</dd></div></template><div><dt>{{ COPY.fee }}</dt><dd>{{ display(estimatedFee, page === 'spot' && side === 'buy' ? 8 : 4) }} {{ page === 'spot' && side === 'buy' ? instrument.base : 'USDT' }}</dd></div></dl><p class="ct-decision-note">{{ page === 'futures' ? COPY.risk : COPY.session }}</p></template>
            <template v-else-if="sheet === 'fees'"><dl class="ct-details"><div v-for="row in [[COPY.feeSpot, RULES.spotFee], [COPY.feeMaker, RULES.makerFee], [COPY.feeTaker, RULES.takerFee], [COPY.clearingFee, CONTRACTS[selected].liquidationFee]] as const" :key="row[0]"><dt>{{ row[0] }}</dt><dd>{{ Number(decimal(row[1])) * 100 }}%</dd></div></dl><p class="ct-decision-note">{{ COPY.simulatorPolicy }}</p><p class="ct-decision-note">{{ riskTier(selected) }}</p><p class="ct-decision-note">{{ COPY.simulationClearing }}</p><p class="ct-decision-note">{{ COPY.risk }}</p></template>
            <template v-else-if="sheet === 'receipt' && selectedReceipt"><div v-if="selectedReceipt.net !== undefined" class="ct-receipt-profit"><span>{{ COPY.net }} (USDT)</span><strong :class="profitColor(selectedReceipt.net)">{{ signed(selectedReceipt.net) }}</strong></div><p>{{ receiptName(selectedReceipt) }} {{ selectedReceipt.symbol ? INSTRUMENTS[selectedReceipt.symbol].base : '' }} · {{ date(selectedReceipt.at) }}</p><dl class="ct-details"><div v-if="selectedReceipt.netRoe !== undefined"><dt>{{ COPY.netRoe }}</dt><dd :class="profitColor(selectedReceipt.netRoe)">{{ signedRate(selectedReceipt.netRoe) }}</dd></div><div v-if="selectedReceipt.price"><dt>{{ selectedReceipt.offline ? COPY.offline : COPY.price }}</dt><dd>{{ display(selectedReceipt.price) }}</dd></div><div v-if="selectedReceipt.quantity"><dt>{{ COPY.quantity }}</dt><dd>{{ display(selectedReceipt.quantity, 8) }}</dd></div><div v-if="selectedReceipt.pnl !== undefined"><dt>{{ COPY.profit }}</dt><dd>{{ signed(selectedReceipt.pnl) }}</dd></div><div v-if="selectedReceipt.openFee"><dt>{{ COPY.openFee }}</dt><dd>{{ display(selectedReceipt.openFee, 8) }} USDT</dd></div><div v-if="selectedReceipt.fee"><dt>{{ COPY.feePaid }}</dt><dd>{{ display(selectedReceipt.fee, 8) }} {{ selectedReceipt.feeAsset }}</dd></div><div v-if="selectedReceipt.funding"><dt>{{ COPY.funding }}</dt><dd>{{ signed(selectedReceipt.funding) }}</dd></div><div v-if="selectedReceipt.change"><dt>{{ COPY.amount }}</dt><dd>{{ signed(selectedReceipt.change) }} USDT</dd></div></dl></template>
            <template v-else-if="sheet === 'records'"><p v-if="!state.receipts.length" class="ct-empty">{{ COPY.noRecords }}</p><button v-for="r in state.receipts" :key="r.id" type="button" class="ct-record" @click="selectedReceipt = r; sheet = 'receipt'"><span>{{ receiptName(r) }} {{ r.symbol ? INSTRUMENTS[r.symbol].base : '' }}<small>{{ date(r.at) }}</small></span><b>{{ r.change !== undefined ? signed(r.change) : r.net !== undefined ? signed(r.net) : display(r.feeQuote ?? '0', 4) }}</b></button></template>
            <p v-else-if="sheet === 'resume'" class="ct-decision-note">{{ COPY.gaps }}</p>
            <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
            <button v-if="['exchange', 'transfer', 'order', 'resume'].includes(sheet)" type="button" class="ct-confirm" :disabled="disabled" @click="submit">{{ busy ? COPY.pending : COPY.confirm }}</button>
        </TradeSheet>
    </main>
</template>
