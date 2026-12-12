<script setup lang="ts">
import { computed, ref } from 'vue';
import { createStorageId } from '../../../kernel/identity.js';
import { amount, ceilDiv, decimal, display, max, mul } from '../../../domains/crypto-trading/money.js';
import { liquidationPrice, marginFloor } from '../../../domains/crypto-trading/margin.js';
import { CONTRACTS } from '../../../domains/crypto-trading/rules.js';
import type { Position } from '../../../domains/crypto-trading/types.js';
import type { PositionView, TradingView } from '../types.js';
import { COPY as c, errorText } from '../copy.js';
import TradeSheet from './TradeSheet.vue';
import StopInputs from './StopInputs.vue';
import LeverageControl from './LeverageControl.vue';
import { readUnits, stopValues } from './inputs.js';

export type Action = 'leverageTitle' | 'adjust' | 'protect' | 'closeAll';
const props = defineProps<{ p: PositionView; action: Action; state: TradingView; request: (type: string, payload: unknown) => Promise<TradingView> }>();
const emit = defineEmits<{ close: []; notice: [string] }>();
const leverage = ref(props.p.leverage), change = ref(''), add = ref(true), busy = ref(false), error = ref('');
const profit = ref(props.p.stops?.takeProfit ? decimal(amount(props.p.stops.takeProfit)) : '');
const loss = ref(props.p.stops?.stopLoss ? decimal(amount(props.p.stops.stopLoss)) : '');
const id = 'crypto:' + createStorageId();
const mark = computed(() => amount(props.state.quotes.futures[props.p.symbol].mark));
const maximum = computed(() => amount(add.value ? props.state.free.futures : props.p.removable));
const valid = computed(() => Number.isInteger(leverage.value) && leverage.value > 0 && leverage.value <= CONTRACTS[props.p.symbol].maxLeverage);
const preview = computed(() => {
    const p = props.p;
    const item: Position = { ...p, quantity: amount(p.quantity), basis: amount(p.basis), margin: amount(p.margin), openFees: 0n, funding: 0n };
    const l = valid.value ? leverage.value : p.leverage;
    const delta = props.action === 'adjust' ? readUnits(change.value) * (add.value ? 1n : -1n)
        : p.mode === 'isolated' && l < p.leverage ? max(0n, marginFloor(item, mark.value, l) - item.margin) : 0n;
    const margin = p.mode === 'isolated' ? item.margin + delta : ceilDiv(mul(mark.value, item.quantity), BigInt(l));
    const estimate = p.mode === 'isolated' ? liquidationPrice({ ...item, margin }) : p.liquidation;
    return { delta, margin, estimate };
});
async function submit(clear = false) {
    if (busy.value) { return; }
    const { p, action } = props;
    busy.value = true; error.value = '';
    try {
        const params = { actionId: id, symbol: p.symbol, openedAt: p.openedAt };
        let message: string = c.updated;
        if (action === 'closeAll') {
            const result = await props.request('order', { ...params, market: 'futures', intent: 'close', type: 'market', closeAll: true,
                mode: p.mode, side: p.side === 'buy' ? 'sell' : 'buy', quantity: p.quantity, leverage: p.leverage });
            const remaining = result.positions[p.symbol];
            message = !remaining ? c.filled : c.remaining + ' ' + decimal(amount(remaining.quantity)) + ' ' + p.symbol.slice(0, -4);
        } else if (action === 'protect') {
            if (!clear && !profit.value && !loss.value) { throw new Error('trade_stops'); }
            await props.request('protect', { ...params, stops: clear ? {} : stopValues(profit.value, loss.value) });
        } else {
            if (!valid.value) { throw new Error('trade_leverage'); }
            if (action === 'adjust' && (!preview.value.delta || readUnits(change.value) > maximum.value)) { throw new Error('trade_amount'); }
            await props.request('adjust', { ...params, change: preview.value.delta.toString(), leverage: leverage.value });
        }
        emit('notice', message); emit('close');
    } catch (e) { error.value = errorText(e); } finally { busy.value = false; }
}
</script>
<template>
    <TradeSheet :title="c[action]" :busy="busy" @close="emit('close')">
        <div class="ct-confirm-side">{{ p.symbol }} · {{ c[p.mode] }} {{ p.leverage }}×</div>
        <template v-if="action === 'protect'">
            <div class="ct-summary-row"><span>{{ c.mark }}</span>{{ display(mark) }}</div>
            <StopInputs v-model:profit="profit" v-model:loss="loss" />
            <p class="ct-decision-note">{{ c.triggerNote }}</p>
            <button v-if="p.stops?.takeProfit || p.stops?.stopLoss" type="button" class="is-down" :disabled="busy" @click="submit(true)">{{ c.clearStops }}</button>
        </template>
        <template v-else-if="action === 'closeAll'">
            <div class="ct-summary-row"><span>{{ c.quantity }}</span>{{ decimal(amount(p.quantity)) }} {{ p.symbol.slice(0,-4) }}</div>
            <p class="ct-decision-note">{{ c.closeAllNote }}</p>
        </template>
        <template v-else>
            <LeverageControl v-if="action === 'leverageTitle'" v-model="leverage" :symbol="p.symbol" />
            <template v-else>
                <div class="ct-intent">
                    <button type="button" :aria-pressed="add" @click="add = true; change = ''">{{ c.increase }}</button>
                    <button type="button" :aria-pressed="!add" @click="add = false; change = ''">{{ c.decrease }}</button>
                </div>
                <label class="ct-input ct-funds-input"><input v-model="change" inputmode="decimal" :aria-label="c.amount" :placeholder="c.amount">
                    <button type="button" @click="change = decimal(maximum)">{{ c.maximum }}</button></label>
                <div class="ct-summary-row"><span>{{ add ? c.maxAdd : c.maxRemove }}</span>{{ decimal(maximum) }} USDT</div>
            </template>
            <div class="ct-summary-row"><span>{{ c.afterAdjust }}</span>{{ display(preview.margin) }} USDT</div>
            <div class="ct-summary-row"><span>{{ c.liquidation }}</span>{{ p.liquidation ? display(p.liquidation) : '—' }} → {{ preview.estimate && preview.margin > 0n ? display(preview.estimate) : '—' }}</div>
        </template>
        <p v-if="error" class="ct-error" role="alert">{{ error }}</p>
        <button type="button" class="ct-confirm" :disabled="busy" @click="submit()">{{ busy ? c.pending : c.confirm }}</button>
    </TradeSheet>
</template>
