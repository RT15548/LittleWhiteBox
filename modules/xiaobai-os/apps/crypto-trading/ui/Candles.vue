<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import * as echarts from 'echarts/core';
import { CandlestickChart, BarChart } from 'echarts/charts';
import { GridComponent, DataZoomComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { Chart } from '../market/index.js';
import { COPY } from '../copy.js';
echarts.use([CandlestickChart, BarChart, GridComponent, DataZoomComponent, CanvasRenderer]);
const props = defineProps<{ data: Chart | null; interval: string }>();
const root = ref<HTMLElement | null>(null), selected = ref<number | null>(null);
const guideX = ref<number | null>(null);
let pointer: [number, number] | null = null, pinching = false;
const detail = computed(() => selected.value === null ? undefined : props.data?.candles.find(c => c.time === selected.value));
const labels = new Intl.DateTimeFormat('zh-CN', props.interval === '1d' ? { month:'2-digit', day:'2-digit' } :
    { ...(props.interval === '4h' ? { month:'2-digit', day:'2-digit' } as const : {}), hour:'2-digit', minute:'2-digit' });
let chart: ReturnType<typeof echarts.init> | null = null, observer: ResizeObserver | undefined;
let times: string[] = [], windowRange: { first: string; last: string; count: number; live: boolean } | null = null;
let scale: { min: number; max: number } | undefined;
function priceScale(extent: { min: number; max: number }) {
    if (!Number.isFinite(extent.min) || !Number.isFinite(extent.max)) { return { min: undefined, max: undefined }; }
    const span = Math.max(extent.max - extent.min, Math.abs(extent.max) * .0002, .000001);
    if (!scale || extent.min < scale.min || extent.max > scale.max || span < (scale.max - scale.min) * .45) {
        const step = 10 ** Math.floor(Math.log10(span) - 1);
        scale = { min: Math.floor((extent.min - span * .08) / step) * step, max: Math.ceil((extent.max + span * .08) / step) * step };
    }
    return scale;
}
function rememberWindow() {
    selected.value = null;
    if (!chart || !times.length) { return; }
    const [range] = chart.getOption().dataZoom as { start: number; end: number }[];
    const first = Math.round((times.length - 1) * range.start / 100), last = Math.round((times.length - 1) * range.end / 100);
    windowRange = { first: times[first], last: times[last], count: last - first + 1, live: last === times.length - 1 };
    updateGuide();
}
function update() {
    if (!chart) { return; }
    const candles = props.data?.candles ?? [], next = candles.map(c => String(c.time));
    const changed = next.length !== times.length || next[0] !== times[0] || next.at(-1) !== times.at(-1);
    const range = windowRange;
    chart.setOption({
        ...(changed ? { xAxis: [{ data: next }, { data: next }] } : {}),
        ...(changed && range && next.length ? { dataZoom: [{ startValue: range.live ? next[Math.max(0, next.length - range.count)] : next.find(t => +t >= +range.first) ?? next[0],
            endValue: range.live ? next.at(-1) : next.find(t => +t >= +range.last) ?? next.at(-1) }] } : {}),
        series: [{ data: candles.map(c => [c.open, c.close, c.low, c.high]) },
            { data: candles.map(c => ({ value: c.volume, itemStyle: { color: c.close >= c.open ? '#209a8566' : '#d34e6866' } })) }],
    });
    times = next;
    updateGuide();
}
let tap: { id: number; x: number; y: number; at: number } | null = null;
function pointedCandle() {
    if (!pointer || !chart || ![0, 1].some(gridIndex => chart!.containPixel({ gridIndex }, pointer!))) { return; }
    const index = Math.round(Number(chart.convertFromPixel({ xAxisIndex: 0 }, pointer[0])));
    return props.data?.candles[index];
}
function updateGuide() {
    const candle = pointer ? pointedCandle() : detail.value;
    if (pointer && selected.value !== candle?.time) { selected.value = null; }
    const x = chart && candle ? Number(chart.convertToPixel({ xAxisIndex: 0 }, String(candle.time))) : NaN;
    guideX.value = chart && Number.isFinite(x) && chart.containPixel({ gridIndex: 0 }, [x, chart.getHeight() / 2]) ? x : null;
}
function track(e: PointerEvent) {
    if (!root.value) { return; }
    const rect = root.value.getBoundingClientRect();
    pointer = [e.clientX - rect.left, e.clientY - rect.top]; updateGuide();
}
function down(e: PointerEvent) {
    pinching = !e.isPrimary;
    if (pinching || e.button !== 0) { clearGesture(); return; }
    track(e);
    tap = { id: e.pointerId, x: e.clientX, y: e.clientY, at: e.timeStamp };
}
function leave() { tap = null; pointer = null; updateGuide(); }
function clearGesture() { selected.value = null; leave(); }
function move(e: PointerEvent) {
    if (!e.isPrimary || (pinching && e.pointerType === 'touch')) { return; }
    if (tap && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) > 5) { tap = null; selected.value = null; }
    track(e);
}
function up(e: PointerEvent) {
    const start = tap; tap = null;
    if (!start || start.id !== e.pointerId || e.timeStamp - start.at > 450 || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 5 || !root.value || !chart) { return; }
    track(e);
    const time = pointedCandle()?.time ?? null;
    selected.value = selected.value === time ? null : time;
}
onMounted(() => {
    chart = echarts.init(root.value!);
    const style = getComputedStyle(root.value!), muted = style.getPropertyValue('--ct-muted'), line = style.getPropertyValue('--ct-line');
    chart.setOption({ animation: false, backgroundColor: 'transparent',
        grid: [{ left: 8, right: 65, top: 12, height: '70%' }, { left: 8, right: 65, top: '79%', height: '10%' }],
        xAxis: [0, 1].map(i => ({ type:'category', gridIndex:i, data:[], axisLine:{ lineStyle:{color:line} }, axisTick:{show:false},
            axisLabel:{ show:i === 1, color:muted, fontSize:10, formatter:(t: string) => labels.format(Number(t)) } })),
        yAxis: [0, 1].map(i => ({ scale:true, gridIndex:i, position:'right', splitNumber:4,
            ...(i === 0 ? { min:(e: {min:number;max:number}) => priceScale(e).min, max:(e: {min:number;max:number}) => priceScale(e).max } : {}),
            splitLine:{show:i === 0, lineStyle:{color:line}}, axisLabel:{show:i === 0,color:muted,fontSize:10} })),
        dataZoom: [{ type:'inside', xAxisIndex:[0,1], start:35, end:100 }],
        series: [{ type:'candlestick', data:[], itemStyle:{color:'#209a85',color0:'#d34e68',borderColor:'#209a85',borderColor0:'#d34e68'} },
            { type:'bar', xAxisIndex:1, yAxisIndex:1, data:[] }],
    });
    chart.on('datazoom', rememberWindow);
    observer = new ResizeObserver(() => { if (chart && root.value && (chart.getWidth() !== root.value.clientWidth || chart.getHeight() !== root.value.clientHeight)) { chart.resize(); updateGuide(); } });
    observer.observe(root.value!); update();
});
watch(() => props.data?.revision, update);
onBeforeUnmount(() => { observer?.disconnect(); chart?.dispose(); });
</script>
<template>
    <div class="ct-chart-panel">
        <div
            ref="root" class="ct-candles" role="img" :aria-label="COPY.chartLabel"
            @pointerdown.capture="down" @pointermove.capture="move" @pointerup.capture="up" @pointercancel="clearGesture"
            @pointerleave="leave" @wheel.capture.passive="clearGesture"
        />
        <div v-if="guideX !== null" class="ct-candle-guide" :style="{ left: guideX + 'px' }" aria-hidden="true" />
        <div v-if="detail" class="ct-candle-detail">
            <time>{{ new Date(detail.time).toLocaleString('zh-CN') }}</time>
            <dl><template v-for="k in ['open','high','low','close','volume'] as const" :key="k"><dt>{{ COPY.candle[k] }}</dt><dd>{{ detail[k] }}</dd></template></dl>
        </div>
    </div>
</template>
