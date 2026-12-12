<script setup lang="ts">
import { COPY } from '../copy.js';
import { CONTRACTS } from '../../../domains/crypto-trading/rules.js';
import type { Symbol } from '../../../domains/crypto-trading/types.js';
defineProps<{ symbol: Symbol }>();
const leverage = defineModel<number>({ required: true });
</script>
<template>
    <label class="ct-input"><input v-model.number="leverage" type="number" inputmode="numeric" min="1" :max="CONTRACTS[symbol].maxLeverage" :aria-label="COPY.leverage"><span>×</span></label>
    <input v-model.number="leverage" class="ct-range" type="range" min="1" :max="CONTRACTS[symbol].maxLeverage" :aria-label="COPY.leverage">
    <div class="ct-fractions">
        <button v-for="n in [1, 5, 10, 20, 50, CONTRACTS[symbol].maxLeverage]" :key="n" type="button" @click="leverage = n">{{ n }}×</button>
    </div>
</template>
