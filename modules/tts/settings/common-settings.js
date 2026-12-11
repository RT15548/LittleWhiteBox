import markup from './common-settings.html?raw';
import { listenSettings, postSettings } from './session.js';

const COPY = Object.freeze({
    emptyRules: '暂无规则',
    saved: '已保存',
    cacheUpdated: '统计已刷新',
    cacheCleared: '本机缓存已清空',
    expiredCleared: count => `已清理 ${count} 条过期录音`,
    confirmClear: '清空所有语音后端在本机保存的录音？之后再播放需要重新合成。',
    cacheFailed: '无法清理本机缓存，请重试。',
    statsUnavailable: '无法读取缓存统计，请重试。',
});
const readingChecks = ['autoSpeak', 'showFloorButton', 'showFloatingButton', 'readRangesEnabled'];
const ruleFields = ['skipRanges', 'readRanges'];
const cacheFields = ['days', 'maxEntries', 'maxMB'];

/** `guidePart(name)` returns a backend's own guide fragment for a `data-guide-slot`, or nothing. */
export function mountCommonTtsSettings({ reading, cache, guide, guidePart = () => null, save, readSpeed, speedPatch }) {
    const templates = new DOMParser().parseFromString(markup, 'text/html');
    const clone = name => templates.getElementById(name).content.cloneNode(true);
    for (const [name, root] of Object.entries({ reading, cache, guide })) {
        root.classList.add('tts-common-settings');
        root.append(clone(name));
    }
    for (const slot of guide.querySelectorAll('[data-guide-slot]')) {
        const part = guidePart(slot.dataset.guideSlot);
        if (part) slot.replaceWith(part);
        else slot.remove();
    }

    const readForm = reading.querySelector('form');
    const cacheForm = cache.querySelector('form');
    const speed = readForm.elements.namedItem('speed');
    const speedLabel = readForm.querySelector('output');
    const showSpeed = () => { speedLabel.textContent = `${Number(speed.value).toFixed(1)}x`; };
    speed.addEventListener('input', showSpeed);
    const ruleLists = Object.fromEntries(ruleFields.map(key => [key, reading.querySelector(`[data-rules="${key}"]`)]));
    function addRule(list, rule = { start: '', end: '' }) {
        const row = clone('rule').firstElementChild;
        for (const key of ['start', 'end']) row.querySelector(`[name="${key}"]`).value = rule[key] ?? '';
        list.append(row);
        return row;
    }
    function showEmpty(list) {
        if (list.childElementCount) return;
        const empty = document.createElement('p');
        empty.dataset.emptyRules = '';
        empty.textContent = COPY.emptyRules;
        list.append(empty);
    }
    for (const key of ruleFields) {
        const list = ruleLists[key];
        const add = reading.querySelector(`[data-add-rule="${key}"]`);
        add.addEventListener('click', () => {
            list.querySelector('[data-empty-rules]')?.remove();
            addRule(list).querySelector('input').focus();
        });
        list.addEventListener('click', event => {
            const button = event.target.closest('[data-remove-rule]');
            if (!button) return;
            const row = button.parentElement;
            const next = row.nextElementSibling || row.previousElementSibling;
            row.remove();
            showEmpty(list);
            (next?.querySelector('[data-remove-rule]') ?? add).focus();
        });
    }
    function showReading(config) {
        for (const key of readingChecks) readForm.elements.namedItem(key).checked = config[key];
        speed.value = readSpeed(config);
        showSpeed();
        for (const key of ruleFields) {
            const list = ruleLists[key];
            list.replaceChildren();
            for (const rule of config[key]) addRule(list, rule);
            showEmpty(list);
        }
    }
    function readingDraft() {
        const patch = Object.fromEntries(readingChecks.map(key => [key, readForm.elements.namedItem(key).checked]));
        for (const key of ruleFields) {
            patch[key] = Array.from(ruleLists[key].querySelectorAll('.tts-common-rule'), row => ({
                start: row.querySelector('[name="start"]').value.trim(),
                end: row.querySelector('[name="end"]').value.trim(),
            })).filter(rule => rule.start || rule.end);
        }
        return { ...patch, ...speedPatch(Number(speed.value)) };
    }
    function showCacheLimits(config) {
        for (const key of cacheFields) cacheForm.elements.namedItem(key).value = config.cache[key];
    }
    function showCacheStats(stats) {
        for (const label of cache.querySelectorAll('[data-stat]')) {
            const key = label.dataset.stat;
            label.textContent = stats ? (key === 'sizeMB' ? `${stats[key]} MB` : stats[key]) : '—';
        }
    }
    function bindSave(form, collect, render) {
        const fieldset = form.querySelector('fieldset');
        const status = form.querySelector('[role="status"]');
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (fieldset.disabled) return;
            const patch = collect();
            fieldset.disabled = true;
            status.textContent = '';
            try {
                render(await save(patch));
                status.textContent = COPY.saved;
            } catch (error) {
                status.textContent = error.message;
            } finally {
                fieldset.disabled = false;
            }
        });
        return () => { fieldset.disabled = false; };
    }
    const enableReading = bindSave(readForm, readingDraft, showReading);
    const enableCache = bindSave(cacheForm, () => ({
        cache: Object.fromEntries(cacheFields.map(key => [key, cacheForm.elements.namedItem(key).valueAsNumber])),
    }), showCacheLimits);

    const actionStatus = cache.querySelector('[data-cache-action-status]');
    const cacheActions = [...cache.querySelectorAll('[data-cache-action]')];
    const enableActions = enabled => { for (const button of cacheActions) button.disabled = !enabled; };
    for (const button of cacheActions) button.addEventListener('click', () => {
        const action = button.dataset.cacheAction;
        if (action === 'clear-all' && !window.confirm(COPY.confirmClear)) return;
        enableActions(false);
        actionStatus.textContent = '';
        postSettings('cache-action', { action });
    });
    listenSettings((type, payload) => {
        if (type !== 'cache-result') return;
        enableActions(true);
        showCacheStats(payload.stats);
        if (payload.failed) actionStatus.textContent = COPY.cacheFailed;
        else if (payload.action === 'refresh') actionStatus.textContent = payload.stats ? COPY.cacheUpdated : COPY.statsUnavailable;
        else actionStatus.textContent = payload.action === 'clear-all' ? COPY.cacheCleared : COPY.expiredCleared(payload.removed);
    });
    enableActions(false);
    return config => {
        showReading(config);
        showCacheLimits(config);
        showCacheStats(config.cacheStats);
        actionStatus.textContent = config.cacheStats ? '' : COPY.statsUnavailable;
        enableReading();
        enableCache();
        enableActions(true);
    };
}
