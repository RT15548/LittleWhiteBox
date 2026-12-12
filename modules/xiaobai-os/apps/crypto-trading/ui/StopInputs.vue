<script setup lang="ts">
import { COPY } from '../copy.js';
const profit = defineModel<string>('profit', { required: true });
const loss = defineModel<string>('loss', { required: true });
</script>
<template>
    <label class="ct-input"><input v-model="profit" inputmode="decimal" :placeholder="COPY.takeProfit" :aria-label="COPY.takeProfit"><span>USDT</span></label>
    <label class="ct-input"><input v-model="loss" inputmode="decimal" :placeholder="COPY.stopLoss" :aria-label="COPY.stopLoss"><span>USDT</span></label>
</template>
