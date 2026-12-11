<script setup lang="ts">
defineProps<{ name: 'markets' | 'spot' | 'futures' | 'assets' | 'chart' | 'close' | 'swap' | 'refresh' | 'back' | 'records' | 'search' | 'chevron' | 'receive' | 'send' }>();
const paths = {
    receive: 'M12 3v12M7 10l5 5 5-5M4 15v6h16v-6',
    send: 'M12 16V4M7 9l5-5 5 5M4 15v6h16v-6',
    markets: 'M4 19V11M10 19V5M16 19V9M22 19V2',
    spot: 'M4 8h16l-4-4M20 16H4l4 4',
    search: 'M10.5 18a7.5 7.5 0 1 0 0-15 7.5 7.5 0 0 0 0 15M16 16l5 5',
    chevron: 'M7 10l5 5 5-5',
    futures: 'M5 3v18M2 7h6v9H2zM17 2v20M14 6h6v8h-6z',
    assets: 'M4 5h16v15H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14M15 10h7v6h-7zM18 13h1',
    chart: 'M3 3v18h18M6 15l4-5 4 3 6-8',
    close: 'M6 6l12 12M6 18L18 6',
    swap: 'M3 7h17l-4-4M21 17H4l4 4',
    refresh: 'M20 8a9 9 0 1 0 1 7M20 3v5h-5',
    back: 'M15 4l-8 8 8 8',
    records: 'M5 3h14v18H5zM8 8h8M8 12h8M8 16h5',
};
</script>
<template><svg class="ct-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]" /></svg></template>
