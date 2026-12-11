<script setup lang="ts">
import { ref } from 'vue';
import { useAppLayer } from '../../../shell/app-src/navigation/app-navigation.js';
import { COPY } from '../copy.js';
import TradeIcon from './TradeIcon.vue';
defineProps<{ title: string; busy?: boolean }>();
const emit = defineEmits<{ close: [] }>();
const layer = ref<HTMLElement | null>(null);
useAppLayer(layer, () => emit('close'));
</script>
<template>
    <div ref="layer" class="ct-overlay" role="presentation" @click.self="!busy && emit('close')">
        <section class="ct-sheet" role="dialog" aria-modal="true" :aria-label="title">
            <header><h2>{{ title }}</h2><button type="button" :aria-label="COPY.closeDialog" :disabled="busy" @click="emit('close')"><TradeIcon name="close" /></button></header>
            <div class="ct-sheet-body"><slot /></div>
        </section>
    </div>
</template>
