<script setup lang="ts">
import { computed, ref } from 'vue';
import { INSTRUMENTS, SYMBOLS } from '../../../domains/crypto-trading/instruments.js';
import { display, decimal } from '../../../domains/crypto-trading/money.js';
import { RULES } from '../../../domains/crypto-trading/rules.js';
import type { Market, Symbol } from '../../../domains/crypto-trading/types.js';
import type { Quote } from '../market/index.js';
import { COPY } from '../copy.js';
import TradeIcon from './TradeIcon.vue';

const props = defineProps<{ quotes: Record<Symbol, Quote>; market: Market; now: number; selected?: Symbol; compact?: boolean }>();
const emit = defineEmits<{ select: [symbol: Symbol]; market: [value: Market] }>();
const search = ref(''), sort = ref<'coin' | 'volume' | 'price' | 'change'>('volume'), ascending = ref(false);
const rows = computed(() => SYMBOLS.filter(s => (s + INSTRUMENTS[s].name).toLowerCase().includes(search.value.trim().toLowerCase())).sort((a, b) => {
    const direction = ascending.value ? 1 : -1;
    if (sort.value === 'coin') { return a.localeCompare(b) * direction; }
    return (Number(props.quotes[a][sort.value]) - Number(props.quotes[b][sort.value])) * direction;
}));
function sortBy(key: typeof sort.value) { if (sort.value === key) { ascending.value = !ascending.value; } else { sort.value = key; ascending.value = key === 'coin'; } }
function volume(value: string) {
    const n = Number(decimal(BigInt(value)));
    return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
}
</script>
<template>
    <section class="ct-market-list" :class="{ 'is-compact': compact }">
        <div v-if="!compact" class="ct-market-tabs"><button v-for="m in ['spot', 'futures'] as const" :key="m" type="button" :class="{ active: market === m }" @click="emit('market', m)">{{ COPY[m] }}</button></div>
        <label class="ct-market-search"><TradeIcon name="search" /><input v-model="search" type="search" :aria-label="COPY.search" :placeholder="COPY.search"></label>
        <div class="ct-market-columns">
            <div><button type="button" @click="sortBy('coin')">{{ COPY.coin }} <span v-if="sort === 'coin'">{{ ascending ? '↑' : '↓' }}</span></button><button type="button" @click="sortBy('volume')">{{ COPY.turnover }} <span v-if="sort === 'volume'">{{ ascending ? '↑' : '↓' }}</span></button></div>
            <button type="button" @click="sortBy('price')">{{ COPY.lastPrice }} <span v-if="sort === 'price'">{{ ascending ? '↑' : '↓' }}</span></button>
            <button type="button" @click="sortBy('change')">{{ COPY.change }} <span v-if="sort === 'change'">{{ ascending ? '↑' : '↓' }}</span></button>
        </div>
        <button v-for="symbol in rows" :key="symbol" type="button" class="ct-market-row" :class="{ selected: selected === symbol }" :aria-label="symbol" @click="emit('select', symbol)">
            <span class="ct-market-name"><i class="ct-coin" :style="{ background: INSTRUMENTS[symbol].color }">{{ INSTRUMENTS[symbol].glyph }}</i><span><b>{{ INSTRUMENTS[symbol].base }}<small>/USDT</small></b><small>{{ quotes[symbol].at ? volume(quotes[symbol].volume) : '—' }}</small></span></span>
            <span class="ct-market-last"><b>{{ quotes[symbol].price === '0' ? '—' : display(quotes[symbol].price) }}</b><small v-if="quotes[symbol].at && now - quotes[symbol].at > RULES.quoteLifetime">{{ COPY.stale }}</small></span>
            <span class="ct-change-pill" :class="Number(quotes[symbol].change) < 0 ? 'is-down' : 'is-up'">{{ quotes[symbol].at ? (Number(quotes[symbol].change) > 0 ? '+' : '') + Number(quotes[symbol].change).toFixed(2) + '%' : '—' }}</span>
        </button>
        <p v-if="!rows.length" class="ct-empty">{{ COPY.noMatches }}</p>
    </section>
</template>
