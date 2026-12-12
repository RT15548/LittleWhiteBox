<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import { createStorageId } from '../../../kernel/identity.js';
import { INSTRUMENTS } from '../../../domains/crypto-trading/instruments.js';
import { amount, ceilDiv, decimal, display, max, min, mul, UNIT } from '../../../domains/crypto-trading/money.js';
import { CONTRACTS, contractLimit, RULES } from '../../../domains/crypto-trading/rules.js';
import { affordableLots } from '../../../domains/crypto-trading/orders.js';
import { liquidationPrice } from '../../../domains/crypto-trading/margin.js';
import { validateStops } from '../../../domains/crypto-trading/protection.js';
import type { MarginMode, Order, Side, Symbol } from '../../../domains/crypto-trading/types.js';
import type { TradingView } from '../types.js';
import { COPY as c, errorText } from '../copy.js';
import { readUnits, stopValues } from './inputs.js';
import TradeSheet from './TradeSheet.vue';
import OrderBook from './OrderBook.vue';
import LeverageControl from './LeverageControl.vue';
import StopInputs from './StopInputs.vue';
import './futures.css';

const props = defineProps<{ state: TradingView; symbol: Symbol; now: number; disabled: boolean;
    request: (type: string, payload: unknown) => Promise<TradingView>; countdown: string }>();
const emit = defineEmits<{ transfer: []; refresh: []; notice: [string]; manage: []; placed: [boolean] }>();
const base = computed(() => INSTRUMENTS[props.symbol].base);
const spec = computed(() => props.state.specifications.futures[props.symbol]);
const book = computed(() => props.state.books.futures[props.symbol]);
const quote = computed(() => props.state.quotes.futures[props.symbol]);
const pos = computed(() => props.state.positions[props.symbol]);
const pending = computed(() => props.state.orders.filter(o => o.market === 'futures' && o.intent === 'open' && o.symbol === props.symbol));
const lock = computed(() => pos.value ?? pending.value[0]);
const selected = ref<MarginMode>('cross'), preferred = ref(5), draft = ref(5);
const mode = computed(() => lock.value?.mode ?? selected.value);
const leverage = computed(() => lock.value?.leverage ?? preferred.value);
const close = ref(false), type = ref<'market' | 'limit'>('limit'), price = ref(''), size = ref(''), usdt = ref(false);
const percent = ref(0), protection = ref(false), profit = ref(''), loss = ref('');
const openingTime = ref<number>();
const sheet = ref<'mode' | 'leverageTitle' | 'confirmOrder' | null>(null);
const error = ref(''), busy = ref(false), order = shallowRef<Order | null>(null);
const connection = computed(() => {
    const status = props.state.recovery[props.symbol];
    if (status.recovering || status.failed) { return c.settling; }
    if (!spec.value) { return c.orderWaiting; }
    if (!book.value?.asks.length || !book.value.bids.length || props.now - book.value.at > RULES.quoteLifetime) { return c.depth; }
    if (!quote.value.markAt || props.now - quote.value.markAt > RULES.quoteLifetime || (!props.state.cross && (!close.value || mode.value === 'cross'))) { return c.markWaiting; }
    return '';
});
const autoPrice = ref(true);
watch(() => quote.value.price, value => {
    if (autoPrice.value && value !== '0') { price.value = decimal(amount(value)); autoPrice.value = false; }
}, { immediate: true });
function pick(value: string) { autoPrice.value = false; type.value = 'limit'; price.value = decimal(amount(value)); }
function resetSize() { size.value = ''; percent.value = 0; error.value = ''; }
function changeIntent(value: boolean) {
    close.value = value; resetSize();
    if (value) { type.value = 'market'; usdt.value = false; fraction(100); }
}
defineExpose({ closePosition: () => changeIntent(true) });
const available = computed(() => amount(close.value ? props.state.free.closable[props.symbol]
    : mode.value === 'cross' ? props.state.cross?.free ?? '0' : props.state.free.futures));
const step = computed(() => amount((type.value === 'limit' ? spec.value?.step : spec.value?.marketStep) ?? '1'));
const minimum = computed(() => amount((type.value === 'limit' ? spec.value?.minQty : spec.value?.marketMinQty) ?? '1'));
function reference(side: Side) {
    if (type.value === 'limit') { return readUnits(price.value); }
    return amount((side === 'buy' ? book.value?.asks : book.value?.bids)?.[0]?.[0] ?? '0');
}
const priceBasis = computed(() => max(reference('buy'), reference('sell')));
const capacity = computed(() => {
    const price = priceBasis.value;
    if (!spec.value || !price) { return 0n; }
    const limit = amount(type.value === 'limit' ? spec.value.maxQty : spec.value.marketMaxQty);
    if (close.value) { return min(available.value, limit); }
    const refPrice = max(price, amount(book.value?.asks[0]?.[0] ?? '0'));
    const held = mul(amount(pos.value?.quantity ?? '0'), refPrice)
        + pending.value.reduce((n, o) => n + mul(amount(o.remaining), max(amount(o.price), refPrice)), 0n);
    const cap = max(0n, contractLimit(props.symbol) - held) * UNIT / refPrice;
    return affordableLots(min(cap, limit), step.value, available.value, price, leverage.value);
});
function fraction(n: number) {
    percent.value = n;
    const qty = capacity.value * BigInt(n) / 100n / step.value * step.value;
    size.value = decimal(usdt.value ? ceilDiv(qty * priceBasis.value, UNIT) : qty);
    error.value = '';
}
function quantity(price: bigint) {
    const raw = readUnits(size.value);
    return (usdt.value && price ? raw * UNIT / price : raw) / step.value * step.value;
}
function toggleUnit() {
    const price = priceBasis.value, qty = quantity(price);
    if (!price && size.value) { error.value = connection.value || c.enterPrice; return; }
    usdt.value = !usdt.value;
    if (qty && price) { size.value = decimal(usdt.value ? ceilDiv(qty * price, UNIT) : qty); }
}
const preview = computed(() => {
    const price = order.value ? amount(order.value.price) : priceBasis.value;
    const qty = order.value ? amount(order.value.quantity) : quantity(price);
    const total = mul(price, qty);
    return { qty, total, margin: ceilDiv(total, BigInt(order.value?.leverage ?? leverage.value)), fee: mul(total, RULES.takerFee) };
});
const liquidation = computed(() => {
    const o = order.value, p = pos.value;
    if (!o || close.value || (o.mode === 'cross' && props.state.cross?.count !== (p ? 1 : 0))) { return null; }
    const value = liquidationPrice({ symbol: props.symbol, mode: mode.value, side: o.side, leverage: o.leverage,
        quantity: preview.value.qty + amount(p?.quantity ?? '0'), basis: preview.value.total + amount(p?.basis ?? '0'),
        margin: o.mode === 'cross' ? amount(props.state.futures) - preview.value.fee : preview.value.margin + amount(p?.margin ?? '0'),
        openFees: 0n, funding: 0n, openedAt: props.now });
    return value > 0n ? display(value) : null;
});
const closingSide = computed(() => pos.value?.side === 'buy' ? 'sell' : 'buy');
function dismiss() { if (!busy.value) { sheet.value = null; order.value = null; error.value = ''; } }
function editLeverage() {
    if (pending.value.length) { error.value = c.leverageLocked; return; }
    if (pos.value) { emit('manage'); return; }
    draft.value = leverage.value; sheet.value = 'leverageTitle'; error.value = '';
}
function begin(side: Side) {
    error.value = '';
    if (close.value && (!pos.value || !available.value)) { error.value = c.noClosable; return; }
    if (!close.value && lock.value && lock.value.side !== side) { error.value = c.switchDirection; return; }
    if (!close.value && !available.value && props.state.cross) { error.value = c.needTransfer; return; }
    const price = reference(side), qty = quantity(price);
    if (!price || !spec.value) { error.value = connection.value || c.enterPrice; return; }
    if (!size.value) { error.value = c.enterSize; return; }
    if (qty < minimum.value) { error.value = c.minimum + ' ' + decimal(minimum.value) + ' ' + base.value; return; }
    const stops = !close.value && protection.value ? stopValues(profit.value, loss.value) : undefined;
    if (stops) {
        if (!Object.keys(stops).length) { error.value = errorText('trade_stops'); return; }
        try { validateStops(stops, side, price); } catch (e) { error.value = errorText(e); return; }
    }
    openingTime.value = pos.value?.openedAt;
    order.value = { id: 'crypto:' + createStorageId(), at: props.now, market: 'futures', symbol: props.symbol, mode: mode.value,
        type: type.value, intent: close.value ? 'close' : 'open', side, price: String(price), quantity: String(qty), leverage: leverage.value, stops };
    sheet.value = 'confirmOrder';
}
async function submit() {
    if (sheet.value === 'leverageTitle') {
        if (!Number.isInteger(draft.value) || draft.value < 1 || draft.value > CONTRACTS[props.symbol].maxLeverage) {
            error.value = errorText('trade_leverage'); return;
        }
        preferred.value = draft.value; dismiss(); resetSize(); return;
    }
    const o = order.value;
    if (!o || busy.value) { return; }
    if (openingTime.value !== pos.value?.openedAt || o.leverage !== leverage.value || o.mode !== mode.value) {
        error.value = errorText('trade_revision'); return;
    }
    busy.value = true;
    try {
        const next = await props.request('order', { ...o, actionId: o.id, openedAt: openingTime.value ?? null });
        const resting = next.orders.some(it => it.id === o.id);
        const filled = next.receipts.filter(r => r.id.startsWith(o.id + ':fill:')).reduce((n, r) => n + amount(r.quantity!), 0n);
        emit('notice', filled === amount(o.quantity) ? c.filled : filled ? c.partial + ' ' + decimal(filled) + ' ' + base.value : resting ? c.resting : c.noFill);
        emit('placed', resting);
        resetSize(); profit.value = ''; loss.value = ''; protection.value = false;
        sheet.value = null; order.value = null;
        if (close.value && !next.positions[props.symbol]) { close.value = false; }
    } catch (e) { error.value = errorText(e); } finally { busy.value = false; }
}
</script>
<template>
    <div class="ct-futures">
        <div class="ct-futures-head">
            <div class="ct-intent">
                <button type="button" :aria-pressed="!close" @click="changeIntent(false)">{{ c.open }}</button>
                <button type="button" :aria-pressed="close" @click="changeIntent(true)">{{ c.close }}</button>
            </div>
            <div v-if="connection" class="ct-quote-wait"><button type="button" @click="emit('refresh')">{{ connection }} · {{ c.retry }}</button></div>
            <div v-else>{{ c.fundingNext }}<b>{{ (Number(decimal(amount(quote.funding))) * 100).toFixed(4) }}% / {{ countdown }}</b></div>
        </div>
        <div class="ct-terminal">
            <div class="ct-order-form">
                <div class="ct-contract-controls">
                    <button type="button" @click="error = ''; sheet = 'mode'">{{ c[mode] }} ▾</button>
                    <button type="button" :aria-label="c.leverage" @click="editLeverage">{{ leverage }}× ▾</button>
                </div>
                <select v-model="type" :aria-label="c.orderType"><option value="limit">{{ c.limit }}</option><option value="market">{{ c.market }}</option></select>
                <label v-if="type === 'limit'" class="ct-input"><input v-model="price" inputmode="decimal" :aria-label="c.price" :placeholder="c.price" @input="autoPrice = false"><span>USDT</span></label>
                <label class="ct-input"><input v-model="size" inputmode="decimal" :aria-label="usdt ? c.total : c.quantity" :placeholder="usdt ? c.total : c.quantity" @input="percent = 0; error = ''">
                    <button v-if="!close" type="button" :aria-label="c.sizeUnit" @click="toggleUnit">{{ usdt ? 'USDT' : base }} ▾</button><span v-else>{{ base }}</span></label>
                <div>
                    <input class="ct-range" type="range" min="0" max="100" :aria-label="c.fraction" :value="percent" @input="fraction(Number(($event.target as HTMLInputElement).value))">
                    <div class="ct-fractions"><button v-for="n in [0,25,50,75,100]" :key="n" type="button" :aria-pressed="percent === n" @click="fraction(n)">{{ n }}%</button></div>
                </div>
                <dl class="ct-estimate">
                    <div>
                        <dt>{{ c.available }}</dt><dd>
                            {{ display(available, close ? 8 : 2) }} <small>{{ close ? base : 'USDT' }}</small>
                            <button v-if="!close" type="button" @click="emit('transfer')">{{ c.transfer }}</button>
                        </dd>
                    </div>
                    <div><dt>{{ close ? c.closable : c.maxOpen }}</dt><dd>{{ decimal(capacity) }} {{ base }}</dd></div>
                    <div v-if="!close"><dt>{{ c.margin }}</dt><dd>{{ display(preview.margin) }} USDT</dd></div>
                    <div><dt>{{ c.fee }}</dt><dd>{{ display(preview.fee, 4) }} USDT</dd></div>
                </dl>
                <label v-if="!close" class="ct-check"><input v-model="protection" type="checkbox">{{ c.protect }}</label>
                <StopInputs v-if="!close && protection" v-model:profit="profit" v-model:loss="loss" />
                <p v-if="error && !sheet" class="ct-error" role="alert">{{ error }}</p>
                <div v-if="!close" class="ct-side">
                    <button v-for="side in ['buy','sell'] as const" :key="side" type="button" class="ct-submit" :class="side" :disabled="busy" @click="begin(side)">{{ side === 'buy' ? c.long : c.short }}</button>
                </div>
                <button v-else type="button" class="ct-submit" :class="closingSide" :disabled="busy || disabled" @click="begin(closingSide)">{{ !pos ? c.close : closingSide === 'sell' ? c.closeLong : c.closeShort }}</button>
            </div>
            <OrderBook :base="base" :book="book" :price="quote.price" :change="quote.change" @price="pick" />
        </div>
        <div class="ct-funding"><span>{{ c.mark }} <b>{{ quote.markAt ? display(quote.mark) : '—' }}</b></span></div>
        <TradeSheet v-if="sheet" :title="c[sheet]" :busy="busy" @close="dismiss">
            <template v-if="sheet === 'mode'">
                <button
                    v-for="key in ['cross','isolated'] as const" :key="key" class="ct-mode" type="button" :aria-pressed="mode === key" :disabled="!!lock && mode !== key"
                    @click="selected = key; resetSize(); dismiss()"
                >
                    <strong>{{ c[key] }}</strong><span>{{ key === 'cross' ? c.crossNote : c.isolatedNote }}</span>
                </button>
                <p v-if="lock" class="ct-decision-note">{{ c.modeLocked }}</p>
            </template>
            <LeverageControl v-else-if="sheet === 'leverageTitle'" v-model="draft" :symbol="symbol" />
            <template v-else-if="order">
                <div class="ct-confirm-side" :class="order.side === 'buy' ? 'is-up' : 'is-down'">{{ close ? order.side === 'buy' ? c.closeShort : c.closeLong : order.side === 'buy' ? c.long : c.short }} {{ symbol }} · {{ c[order.mode!] }} {{ order.leverage }}×</div>
                <dl class="ct-details">
                    <div><dt>{{ c.quantity }}</dt><dd>{{ decimal(preview.qty) }} {{ base }}</dd></div>
                    <div><dt>{{ c.price }}</dt><dd>{{ order.type === 'limit' ? decimal(amount(order.price)) : c.market }}</dd></div>
                    <div><dt>{{ c.total }}</dt><dd>{{ display(preview.total) }} USDT</dd></div>
                    <div v-if="!close"><dt>{{ c.margin }}</dt><dd>{{ display(preview.margin) }} USDT</dd></div>
                    <div v-if="!close"><dt>{{ c.liquidation }}</dt><dd>{{ liquidation ?? '—' }}</dd></div>
                    <div><dt>{{ c.fee }}</dt><dd>{{ display(preview.fee, 4) }} USDT</dd></div>
                    <div v-for="(value,key) in order.stops" :key="key"><dt>{{ c[key] }}</dt><dd>{{ display(value!) }}</dd></div>
                </dl>
                <p v-if="!close" class="ct-decision-note">{{ mode === 'cross' ? c.crossNote : c.risk }}</p>
                <p v-if="connection" class="ct-connection">{{ connection }}<button type="button" @click="emit('refresh')">{{ c.retry }}</button></p>
            </template>
            <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
            <button v-if="sheet !== 'mode'" type="button" class="ct-confirm" :disabled="disabled || busy || (!!order && !!connection)" @click="submit">{{ busy ? c.pending : c.confirm }}</button>
        </TradeSheet>
    </div>
</template>
