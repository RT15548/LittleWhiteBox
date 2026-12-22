// tts-panel.js
/**
 * TTS 播放器面板 - 支持楼层按钮和悬浮按钮双模式
 */

import { registerToToolbar, removeFromToolbar } from '../../widgets/message-toolbar.js';
import { autoReplyButton, icon } from './studio/ui.js';

// ═══════════════════════════════════════════════════════════════════════════
// 常量
// ═══════════════════════════════════════════════════════════════════════════

const FLOAT_POS_KEY = 'xb_tts_float_pos';
const INITIAL_RENDER_LIMIT = 1;
const PLAY_LABEL = '播放';
const RETRY_LABEL = '继续重试';

// ═══════════════════════════════════════════════════════════════════════════
// 状态
// ═══════════════════════════════════════════════════════════════════════════

// 楼层按钮
const panelMap = new Map();
const pendingCallbacks = new Map();
let floorObserver = null;

// 悬浮按钮
let floatingEl = null;
let floatingDragState = null;
let $floatingCache = {};

// 通用
let stylesInjected = false;

// 配置接口
let getConfigFn = null;
let saveConfigFn = null;
let selectVoiceFn = null;
let setSpeedFn = null;
let openSettingsFn = null;
let openQuickFn = null;
let setAutoFn = null;
let clearQueueFn = null;
let getLastAIMessageIdFn = null;
let speakMessageFn = null;
let seekPlaybackFn = null;
let setPlaybackRateFn = null;

export function setPanelConfigHandlers(handlers) {
    getConfigFn = handlers.getConfig;
    saveConfigFn = handlers.saveConfig;
    selectVoiceFn = handlers.selectVoice;
    setSpeedFn = handlers.setSpeed;
    openSettingsFn = handlers.openSettings;
    openQuickFn = handlers.openQuick;
    setAutoFn = handlers.setAuto;
    clearQueueFn = handlers.clearQueue;
    getLastAIMessageIdFn = handlers.getLastAIMessageId;
    speakMessageFn = handlers.speakMessage;
    seekPlaybackFn = handlers.seekPlayback;
    setPlaybackRateFn = handlers.setPlaybackRate;
}

export function clearPanelConfigHandlers() {
    getConfigFn = null;
    saveConfigFn = null;
    selectVoiceFn = null;
    setSpeedFn = null;
    openSettingsFn = null;
    openQuickFn = null;
    setAutoFn = null;
    clearQueueFn = null;
    getLastAIMessageIdFn = null;
    speakMessageFn = null;
    seekPlaybackFn = null;
    setPlaybackRateFn = null;
}

// ═══════════════════════════════════════════════════════════════════════════
// 样式
// ═══════════════════════════════════════════════════════════════════════════

const STYLES = `
.xb-tts-panel {
    --h: 34px;
    --bg: rgba(0, 0, 0, 0.55);
    --bg-solid: rgba(24, 24, 28, 0.98);
    --bg-hover: rgba(0, 0, 0, 0.7);
    --border: rgba(255, 255, 255, 0.08);
    --border-hover: rgba(255, 255, 255, 0.2);
    --text: rgba(255, 255, 255, 0.85);
    --text-sub: rgba(255, 255, 255, 0.45);
    --text-dim: rgba(255, 255, 255, 0.25);
    --success: rgba(62, 207, 142, 0.9);
    --error: rgba(239, 68, 68, 0.8);
    position: relative;
    display: inline-flex;
    flex-direction: column;
    z-index: 10;
    user-select: none;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
}

.xb-tts-capsule {
    display: flex;
    align-items: center;
    height: var(--h);
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 17px;
    padding: 0 3px;
    backdrop-filter: blur(16px);
    -webkit-backdrop-filter: blur(16px);
    transition: all 0.35s cubic-bezier(0.4, 0, 0.2, 1);
    width: fit-content;
    gap: 1px;
}

.xb-tts-panel:hover .xb-tts-capsule {
    background: var(--bg-hover);
    border-color: var(--border-hover);
}

.xb-tts-panel[data-auto="true"] .xb-tts-capsule {
    border-color: rgba(62, 207, 142, 0.25);
}
.xb-tts-panel[data-auto="true"]:hover .xb-tts-capsule {
    border-color: rgba(62, 207, 142, 0.4);
}

.xb-tts-panel[data-status="playing"] .xb-tts-capsule {
    border-color: rgba(255, 255, 255, 0.25);
}
.xb-tts-panel[data-status="error"] .xb-tts-capsule {
    border-color: var(--error);
}

.xb-tts-btn {
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    border: none;
    background: transparent;
    color: var(--text);
    cursor: pointer;
    border-radius: 50%;
    font-size: 11px;
    transition: all 0.25s ease;
    flex-shrink: 0;
    position: relative;
}

.xb-tts-btn:hover {
    background: rgba(255, 255, 255, 0.12);
}

.xb-tts-btn:active {
    transform: scale(0.92);
}

.xb-tts-btn[data-retry] {
    width: auto;
    padding: 0 8px;
    border-radius: 14px;
    color: var(--error);
    white-space: nowrap;
}

.xb-tts-auto-dot {
    position: absolute;
    top: 4px;
    right: 4px;
    width: 6px;
    height: 6px;
    background: var(--success);
    border-radius: 50%;
    box-shadow: 0 0 6px rgba(62, 207, 142, 0.6);
    opacity: 0;
    transform: scale(0);
    transition: all 0.25s ease;
}
.xb-tts-panel[data-auto="true"] .xb-tts-auto-dot {
    opacity: 1;
    transform: scale(1);
}

.xb-tts-btn.stop-btn {
    color: var(--text-sub);
    font-size: 8px;
}
.xb-tts-btn.stop-btn:hover {
    color: var(--error);
    background: rgba(239, 68, 68, 0.1);
}

.xb-tts-btn.expand-btn {
    width: 24px;
    height: 24px;
    font-size: 8px;
    color: var(--text-dim);
    opacity: 0.6;
    transition: opacity 0.25s, transform 0.25s;
}
.xb-tts-panel:hover .xb-tts-btn.expand-btn {
    opacity: 1;
}
.xb-tts-panel.expanded .xb-tts-btn.expand-btn {
    transform: rotate(180deg);
}

.xb-tts-sep {
    width: 1px;
    height: 12px;
    background: var(--border);
    margin: 0 2px;
    flex-shrink: 0;
}

.xb-tts-info {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 0 6px;
    min-width: 50px;
}

.xb-tts-status {
    font-size: 11px;
    color: var(--text-sub);
    white-space: nowrap;
    transition: color 0.25s;
}
.xb-tts-panel[data-status="playing"] .xb-tts-status {
    color: var(--text);
}
.xb-tts-panel[data-status="error"] .xb-tts-status {
    color: var(--error);
}

.xb-tts-badge {
    display: none;
    align-items: center;
    justify-content: center;
    background: rgba(255, 255, 255, 0.1);
    color: var(--text);
    padding: 2px 6px;
    border-radius: 8px;
    font-size: 10px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
}
.xb-tts-panel[data-has-queue="true"] .xb-tts-badge {
    display: flex;
}

.xb-tts-wave {
    display: none;
    align-items: center;
    gap: 2px;
    height: 14px;
    padding: 0 4px;
}

.xb-tts-panel[data-status="playing"] .xb-tts-wave {
    display: flex;
}
.xb-tts-panel[data-status="playing"] .xb-tts-status {
    display: none;
}

.xb-tts-bar {
    width: 2px;
    background: var(--text);
    border-radius: 1px;
    animation: xb-tts-wave 1.6s infinite ease-in-out;
    opacity: 0.7;
}
.xb-tts-bar:nth-child(1) { height: 4px; animation-delay: 0.0s; }
.xb-tts-bar:nth-child(2) { height: 10px; animation-delay: 0.2s; }
.xb-tts-bar:nth-child(3) { height: 6px; animation-delay: 0.4s; }
.xb-tts-bar:nth-child(4) { height: 8px; animation-delay: 0.6s; }

@keyframes xb-tts-wave {
    0%, 100% { transform: scaleY(0.4); opacity: 0.4; }
    50% { transform: scaleY(1); opacity: 0.85; }
}

.xb-tts-loading {
    display: none;
    width: 12px;
    height: 12px;
    border: 1.5px solid rgba(255, 255, 255, 0.15);
    border-top-color: var(--text);
    border-radius: 50%;
    animation: xb-tts-spin 1s linear infinite;
    margin: 0 4px;
}

.xb-tts-panel[data-status="sending"] .xb-tts-loading,
.xb-tts-panel[data-status="queued"] .xb-tts-loading {
    display: block;
}
.xb-tts-panel[data-status="sending"] .play-btn,
.xb-tts-panel[data-status="queued"] .play-btn {
    display: none;
}

@keyframes xb-tts-spin {
    to { transform: rotate(360deg); }
}

.xb-tts-progress {
    position: absolute;
    bottom: 1px;
    left: 8px;
    right: 8px;
    height: 2px;
    background: rgba(255, 255, 255, 0.08);
    border-radius: 1px;
    overflow: hidden;
    opacity: 0;
    transition: opacity 0.3s;
}

.xb-tts-panel[data-status="playing"] .xb-tts-progress,
.xb-tts-panel[data-status="paused"] .xb-tts-progress,
.xb-tts-panel[data-has-queue="true"] .xb-tts-progress {
    opacity: 1;
}

.xb-tts-progress-inner {
    height: 100%;
    background: rgba(255, 255, 255, 0.6);
    width: 0%;
    transition: width 0.18s ease-out;
    border-radius: 1px;
}

.xb-tts-progress-range {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: -4px;
    width: calc(100% - 16px);
    height: 12px;
    padding: 0;
    margin: 0;
    opacity: 0;
    cursor: pointer;
    appearance: none;
    -webkit-appearance: none;
    background: transparent;
    pointer-events: none;
}

.xb-tts-panel[data-status="playing"] .xb-tts-progress-range,
.xb-tts-panel[data-status="paused"] .xb-tts-progress-range {
    pointer-events: auto;
}

.xb-tts-progress-range::-webkit-slider-thumb {
    appearance: none;
    -webkit-appearance: none;
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 50%;
    background: transparent;
}

.xb-tts-progress-range::-moz-range-thumb {
    width: 14px;
    height: 14px;
    border: 0;
    border-radius: 50%;
    background: transparent;
}

.xb-tts-menu {
    position: absolute;
    top: calc(100% + 8px);
    left: 0;
    background: rgba(18, 18, 22, 0.96);
    border: 1px solid var(--border);
    border-radius: 12px;
    padding: 10px;
    min-width: 220px;
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
    backdrop-filter: blur(20px);
    -webkit-backdrop-filter: blur(20px);
    opacity: 0;
    visibility: hidden;
    transform: translateY(-6px) scale(0.96);
    transform-origin: top left;
    transition: all 0.2s cubic-bezier(0.4, 0, 0.2, 1);
    z-index: 100;
}

.xb-tts-panel.expanded .xb-tts-menu {
    opacity: 1;
    visibility: visible;
    transform: translateY(0) scale(1);
}

.xb-tts-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 6px 2px;
}

.xb-tts-label {
    font-size: 11px;
    color: var(--text-sub);
    width: 32px;
    flex-shrink: 0;
}

.xb-tts-select {
    flex: 1;
    background: rgba(255, 255, 255, 0.06);
    border: 1px solid var(--border);
    color: var(--text);
    font-size: 11px;
    border-radius: 6px;
    padding: 6px 8px;
    outline: none;
    cursor: pointer;
    transition: border-color 0.2s;
}
.xb-tts-select:hover { border-color: rgba(255, 255, 255, 0.2); }
.xb-tts-select:focus { border-color: rgba(255, 255, 255, 0.3); }
.xb-tts-select[hidden] { display: none; }

.xb-tts-slider {
    flex: 1;
    height: 4px;
    accent-color: #fff;
    cursor: pointer;
}

.xb-tts-val {
    font-size: 11px;
    color: var(--text);
    width: 32px;
    text-align: right;
    font-variant-numeric: tabular-nums;
}

.xb-tts-tools {
    margin-top: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--border);
    display: flex;
    align-items: center;
    gap: 6px;
}

.xb-tts-usage {
    font-size: 10px;
    color: var(--text-dim);
    flex-shrink: 0;
    min-width: 32px;
}

.xb-tts-auto-toggle {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: rgba(255, 255, 255, 0.03);
    border: 1px solid var(--border);
    border-radius: 6px;
    cursor: pointer;
    transition: all 0.2s ease;
}
.xb-tts-auto-toggle:hover {
    background: rgba(255, 255, 255, 0.06);
    border-color: rgba(255, 255, 255, 0.15);
}
.xb-tts-auto-toggle.on {
    background: rgba(62, 207, 142, 0.08);
    border-color: rgba(62, 207, 142, 0.25);
}

.xb-tts-auto-indicator {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.2);
    transition: all 0.25s ease;
    flex-shrink: 0;
}
.xb-tts-auto-toggle.on .xb-tts-auto-indicator {
    background: var(--success);
    box-shadow: 0 0 6px rgba(62, 207, 142, 0.5);
}

.xb-tts-auto-text {
    font-size: 11px;
    color: var(--text-sub);
    transition: color 0.2s;
}
.xb-tts-auto-toggle:hover .xb-tts-auto-text { color: var(--text); }
.xb-tts-auto-toggle.on .xb-tts-auto-text { color: rgba(62, 207, 142, 0.9); }

.xb-tts-icon-btn {
    color: var(--text-sub);
    cursor: pointer;
    font-size: 13px;
    padding: 4px 6px;
    border-radius: 4px;
    transition: all 0.2s;
    flex-shrink: 0;
}
.xb-tts-icon-btn:hover {
    color: var(--text);
    background: rgba(255, 255, 255, 0.08);
}

.xb-tts-floating-global {
    position: fixed;
    z-index: 10000;
    user-select: none;
    will-change: transform;
}

.xb-tts-floating-global .xb-tts-capsule {
    background: var(--bg-solid);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    touch-action: none;
    cursor: grab;
}

.xb-tts-floating-global .xb-tts-capsule:active { cursor: grabbing; }

.xb-tts-floating-global .xb-tts-menu {
    top: auto;
    bottom: calc(100% + 10px);
    transform: translateY(6px) scale(0.98);
    transform-origin: bottom left;
}

.xb-tts-floating-global.expanded .xb-tts-menu {
    transform: translateY(0) scale(1);
}

.xb-tts-floating-global .xb-tts-btn.expand-btn { transform: rotate(180deg); }
.xb-tts-floating-global.expanded .xb-tts-btn.expand-btn { transform: rotate(0deg); }

/* Share Draw's toolbar footprint and dark tokens even with a light ST theme. */
.xb-tts-panel[data-message-id] {
    --bg:var(--draw-dark-bg-secondary,#1c1f2a);
    --bg-hover:var(--draw-dark-bg-tertiary,#242834);
    --border:var(--draw-dark-border,#b8b2a626);
    --border-hover:var(--draw-dark-border-focus,#8fb4bd);
    --text:var(--draw-dark-text-primary,#d4d0c8);
    --text-dim:var(--draw-dark-text-muted,#858894);
    --success:var(--draw-dark-success,#96b8b2);
    --error:var(--draw-dark-danger,#d88490);
}
.xb-tts-panel[data-message-id] .xb-tts-capsule {
    box-sizing:border-box;width:74px;height:34px;padding:0;gap:0;overflow:hidden;
}
.xb-tts-panel[data-message-id] .xb-tts-btn {
    display:flex;height:100%;padding:0;border-radius:17px;opacity:1;
}
.xb-tts-panel[data-message-id] .play-btn {flex:1}
.xb-tts-panel[data-message-id] .play-btn svg {width:16px;height:16px}
.xb-tts-panel[data-message-id] .play-btn[data-icon=play] svg {fill:currentColor}
.xb-tts-panel[data-message-id] .expand-btn svg {width:14px;height:14px}
.xb-tts-panel[data-message-id] .expand-btn[aria-expanded=true] svg {transform:rotate(180deg)}
.xb-tts-panel[data-message-id] .xb-tts-sep {margin:0}
.xb-tts-panel[data-message-id] .xb-tts-auto-dot {
    position:relative;display:grid;place-items:start center;flex:none;width:18px;height:100%;padding:6px 0 0;
    top:auto;right:auto;background:transparent;border:0;border-radius:8px;cursor:pointer;
    opacity:1;transform:none;box-shadow:none;touch-action:manipulation;
}
.xb-tts-panel[data-message-id] .xb-tts-auto-dot::before {
    content:"";display:block;width:6px;height:6px;border-radius:50%;background:#cdced2;
}
.xb-tts-panel[data-message-id] .xb-tts-auto-dot[aria-pressed=true]::before {background:#53d997;box-shadow:0 0 5px #4fe59555}
.xb-tts-panel[data-message-id] .xb-tts-auto-dot[data-action=prepare]::before {background:#ffcb73;box-shadow:none}
.xb-tts-panel[data-message-id] .xb-tts-auto-dot:hover {background:#ffffff10}
.xb-tts-panel[data-message-id] :is(.xb-tts-info,.xb-tts-loading) {display:none}
.xb-tts-panel[data-message-id]:is([data-status=playing],[data-status=waiting]) .xb-tts-capsule {border-color:var(--success)}
.xb-tts-panel[data-message-id]:is([data-status=sending],[data-status=queued]) .xb-tts-capsule {
    border-color:var(--draw-dark-warning,#c4ad84);
}
.xb-tts-panel[data-message-id]:is([data-status=sending],[data-status=queued]) .play-btn svg {
    animation:xb-tts-spin 1s linear infinite;
}
.xb-tts-panel[data-message-id] .xb-tts-capsule:has(.stop-btn:not([style*="none"])) {width:98px}
.xb-tts-panel[data-message-id] .xb-tts-progress {bottom:0;left:14px;right:14px}
.xb-tts-panel[data-message-id] .xb-tts-progress-inner {background:var(--success)}

.xb-tts-tag {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    color: rgba(255, 255, 255, 0.25);
    font-size: 11px;
    font-style: italic;
    vertical-align: baseline;
    user-select: none;
    transition: color 0.3s ease;
}
.xb-tts-tag:hover { opacity: 1; }
.xb-tts-tag-icon { font-style: normal; font-size: 10px; opacity: 0.7; }
.xb-tts-tag-dot { opacity: 0.4; }
.xb-tts-tag[data-has-params="true"] {
    max-width: 100%; overflow: hidden; vertical-align: middle;
    color: inherit; opacity: .78; margin-inline-end: .4em; border-radius: .6em;
    background: color-mix(in srgb, currentColor 8%, transparent);
    padding: .12em .5em; font-style: normal;
}
.xb-tts-tag[data-has-params="true"] > span { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.xb-tts-tag[data-has-params="true"]:hover { opacity: 1; }
::highlight(xb-tts-reading) { color: #251f13; background: #ffda83; }
`;

function injectStyles() {
    if (stylesInjected) return;
    stylesInjected = true;
    const el = document.createElement('style');
    el.id = 'xb-tts-panel-styles';
    el.textContent = STYLES;
    document.head.appendChild(el);
}

// ═══════════════════════════════════════════════════════════════════════════
// 通用工具
// ═══════════════════════════════════════════════════════════════════════════

function fillVoiceSelect(selectEl) {
    if (!selectEl) return;
    const config = getConfigFn?.();
    const mySpeakers = config?.favorites || [];
    const currentSpeaker = config?.defaultSpeaker || '';
    selectEl.hidden = mySpeakers.length === 0;
    selectEl.parentElement.querySelector('.choose-voice').hidden = !selectEl.hidden;

    selectEl.replaceChildren();
    if (selectEl.hidden) return;

    if (!mySpeakers.some(voice => voice.value === currentSpeaker)) {
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = '选择收藏音色';
        placeholder.disabled = true;
        placeholder.selected = true;
        selectEl.appendChild(placeholder);
    }
    mySpeakers.forEach(s => {
        const opt = document.createElement('option');
        opt.value = s.value;
        opt.textContent = s.name || s.value;
        if (s.value === currentSpeaker) opt.selected = true;
        selectEl.appendChild(opt);
    });
}

function safeGetLastAIMessageId() {
    const id = getLastAIMessageIdFn?.();
    return typeof id === 'number' && id >= 0 ? id : -1;
}

function syncSpeedUI($cache) {
    const config = getConfigFn?.();
    const currentSpeed = config?.speed || 1.0;
    if ($cache.speedSlider) $cache.speedSlider.value = currentSpeed;
    if ($cache.speedVal) $cache.speedVal.textContent = currentSpeed.toFixed(1) + 'x';
}

// ═══════════════════════════════════════════════════════════════════════════
// DOM 构建（符合 ESLint 规范，不使用 innerHTML）
// ═══════════════════════════════════════════════════════════════════════════

function createWaveElement() {
    const wave = document.createElement('div');
    wave.className = 'xb-tts-wave';
    for (let i = 0; i < 4; i++) {
        const bar = document.createElement('div');
        bar.className = 'xb-tts-bar';
        wave.appendChild(bar);
    }
    return wave;
}

function createMenuElement(speed, isAuto) {
    const menu = document.createElement('div');
    menu.className = 'xb-tts-menu';

    // 音色行
    const voiceRow = document.createElement('div');
    voiceRow.className = 'xb-tts-row';
    const voiceLabel = document.createElement('span');
    voiceLabel.className = 'xb-tts-label';
    voiceLabel.textContent = '音色';
    voiceRow.appendChild(voiceLabel);
    const voiceSelect = document.createElement('select');
    voiceSelect.className = 'xb-tts-select voice-select';
    voiceSelect.setAttribute('aria-label', '音色');
    voiceRow.appendChild(voiceSelect);
    const chooseVoice = document.createElement('button');
    chooseVoice.type = 'button';
    chooseVoice.className = 'xb-tts-select choose-voice';
    chooseVoice.textContent = '去选音色';
    chooseVoice.hidden = true;
    voiceRow.appendChild(chooseVoice);
    menu.appendChild(voiceRow);

    // 语速行
    const speedRow = document.createElement('div');
    speedRow.className = 'xb-tts-row';
    const speedLabel = document.createElement('span');
    speedLabel.className = 'xb-tts-label';
    speedLabel.textContent = '语速';
    speedRow.appendChild(speedLabel);
    const speedSlider = document.createElement('input');
    speedSlider.type = 'range';
    speedSlider.className = 'xb-tts-slider speed-slider';
    speedSlider.min = '0.5';
    speedSlider.max = '2.0';
    speedSlider.step = '0.1';
    speedSlider.value = String(speed);
    speedRow.appendChild(speedSlider);
    const speedVal = document.createElement('span');
    speedVal.className = 'xb-tts-val speed-val';
    speedVal.textContent = speed.toFixed(1) + 'x';
    speedRow.appendChild(speedVal);
    menu.appendChild(speedRow);

    // 工具栏
    const tools = document.createElement('div');
    tools.className = 'xb-tts-tools';

    const usage = document.createElement('span');
    usage.className = 'xb-tts-usage';
    usage.textContent = '-字';
    tools.appendChild(usage);

    const autoToggle = document.createElement('div');
    autoToggle.className = 'xb-tts-auto-toggle' + (isAuto ? ' on' : '');
    autoToggle.title = 'AI回复后自动朗读';
    const autoIndicator = document.createElement('span');
    autoIndicator.className = 'xb-tts-auto-indicator';
    autoToggle.appendChild(autoIndicator);
    const autoText = document.createElement('span');
    autoText.className = 'xb-tts-auto-text';
    autoText.textContent = '自动朗读';
    autoToggle.appendChild(autoText);
    tools.appendChild(autoToggle);

    const settingsBtn = document.createElement('span');
    settingsBtn.className = 'xb-tts-icon-btn settings-btn';
    settingsBtn.title = 'TTS 设置';
    settingsBtn.textContent = '⚙';
    tools.appendChild(settingsBtn);

    menu.appendChild(tools);

    return menu;
}

function createCapsuleElement(mode) {
    const capsule = document.createElement('div');
    capsule.className = 'xb-tts-capsule';

    const loading = document.createElement('div');
    loading.className = 'xb-tts-loading';
    capsule.appendChild(loading);

    const playBtn = document.createElement('button');
    playBtn.className = 'xb-tts-btn play-btn';
    playBtn.title = PLAY_LABEL;
    if (mode === 'floor') {
        playBtn.dataset.icon = 'play';
        playBtn.setAttribute('aria-label', '播放本楼');
        playBtn.append(icon('play'));
    } else playBtn.textContent = '▶';
    capsule.appendChild(playBtn);
    if (mode === 'floor') {
        capsule.append(autoReplyButton({
            getConfig: () => getConfigFn?.() || {},
            async setAuto(enabled) {
                if (setAutoFn) await setAutoFn(enabled);
                else await saveConfigFn?.({ autoSpeak: enabled });
                updateAutoSpeakAll();
            },
        }, 'xb-tts-auto-dot'));
    } else {
        const autoDot = document.createElement('span');
        autoDot.className = 'xb-tts-auto-dot';
        playBtn.appendChild(autoDot);
    }

    const info = document.createElement('div');
    info.className = 'xb-tts-info';
    info.appendChild(createWaveElement());
    const statusText = document.createElement('span');
    statusText.className = 'xb-tts-status';
    statusText.textContent = PLAY_LABEL;
    info.appendChild(statusText);
    const badge = document.createElement('span');
    badge.className = 'xb-tts-badge';
    badge.textContent = '0/0';
    info.appendChild(badge);
    capsule.appendChild(info);

    const stopBtn = document.createElement('button');
    stopBtn.className = 'xb-tts-btn stop-btn';
    stopBtn.title = '停止';
    stopBtn.textContent = '■';
    stopBtn.style.display = 'none';
    capsule.appendChild(stopBtn);

    const sep = document.createElement('div');
    sep.className = 'xb-tts-sep';
    capsule.appendChild(sep);

    const expandBtn = document.createElement('button');
    expandBtn.className = 'xb-tts-btn expand-btn';
    expandBtn.title = '设置';
    if (mode === 'floor') {
        expandBtn.setAttribute('aria-label', '朗读快捷设置');
        expandBtn.setAttribute('aria-expanded', 'false');
        expandBtn.append(icon('down'));
    } else expandBtn.textContent = '▲';
    capsule.appendChild(expandBtn);

    const progress = document.createElement('div');
    progress.className = 'xb-tts-progress';
    const progressInner = document.createElement('div');
    progressInner.className = 'xb-tts-progress-inner';
    progress.appendChild(progressInner);
    capsule.appendChild(progress);

    const progressRange = document.createElement('input');
    progressRange.type = 'range';
    progressRange.className = 'xb-tts-progress-range';
    progressRange.min = '0';
    progressRange.max = '0';
    progressRange.step = '0.1';
    progressRange.value = '0';
    progressRange.setAttribute('aria-label', '朗读进度');
    capsule.appendChild(progressRange);

    return capsule;
}

function createPanelElement(speed, isAuto, mode = 'floor') {
    const div = document.createElement('div');
    div.className = 'xb-tts-panel';
    div.dataset.status = 'idle';
    div.dataset.hasQueue = 'false';
    div.dataset.auto = isAuto ? 'true' : 'false';

    const menu = createMenuElement(speed, isAuto);
    const capsule = createCapsuleElement(mode);

    if (mode === 'floating') {
        div.appendChild(menu);
        div.appendChild(capsule);
    } else {
        div.appendChild(capsule);
        div.appendChild(menu);
    }

    return div;
}

function cachePanelDOM(el) {
    return {
        capsule: el.querySelector('.xb-tts-capsule'),
        playBtn: el.querySelector('.play-btn'),
        stopBtn: el.querySelector('.stop-btn'),
        statusText: el.querySelector('.xb-tts-status'),
        badge: el.querySelector('.xb-tts-badge'),
        progressInner: el.querySelector('.xb-tts-progress-inner'),
        progressRange: el.querySelector('.xb-tts-progress-range'),
        voiceSelect: el.querySelector('.voice-select'),
        speedSlider: el.querySelector('.speed-slider'),
        speedVal: el.querySelector('.speed-val'),
        usageText: el.querySelector('.xb-tts-usage'),
        autoToggle: el.querySelector('.xb-tts-auto-toggle'),
        autoDot: el.querySelector('.xb-tts-auto-dot'),
        expandBtn: el.querySelector('.expand-btn'),
        settingsBtn: el.querySelector('.settings-btn'),
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// 共用事件绑定
// ═══════════════════════════════════════════════════════════════════════════

function bindCommonEvents($cache, parentEl = null) {
    $cache.autoToggle?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!getConfigFn?.()) return;
        const toggle = setAutoFn;
        // 翻转在保存队列内基于最新配置计算：连点两次若都读保存前的旧值会算出同一个
        // 结果，第二次点击的意图就丢了。
        if (toggle) await toggle();
        else await saveConfigFn?.(current => ({ autoSpeak: current?.autoSpeak === false }));
        if (toggle !== setAutoFn) return;
        updateAutoSpeakAll();
    });
    $cache.voiceSelect?.addEventListener('change', async (e) => {
        const selectVoice = selectVoiceFn;
        await selectVoice?.(e.target.value);
        if (selectVoice === selectVoiceFn) updateVoiceAll();
    });
    $cache.speedSlider?.addEventListener('input', (e) => {
        const rate = Number(e.target.value);
        if ($cache.speedVal) {
            $cache.speedVal.textContent = rate.toFixed(1) + 'x';
        }
        setPlaybackRateFn?.(rate);
    });
    $cache.speedSlider?.addEventListener('change', async (e) => {
        const config = getConfigFn?.();
        if (config) {
            const setSpeed = setSpeedFn;
            const saved = await setSpeed?.(Number(e.target.value));
            if (setSpeed !== setSpeedFn) return;
            if (!saved) setPlaybackRateFn?.(getConfigFn?.()?.speed ?? config.speed);
            updateSpeedAll();
        }
    });
    const openVoiceSettings = (e) => {
        e.stopPropagation();
        // ★ 关闭所有菜单
        panelMap.forEach(data => data.root?.classList.remove('expanded'));
        floatingEl?.classList.remove('expanded');
        openSettingsFn?.();
    };
    $cache.settingsBtn?.addEventListener('click', openVoiceSettings);
    $cache.voiceSelect?.parentElement.querySelector('.choose-voice')?.addEventListener('click', openVoiceSettings);
}

function bindProgressEvents($cache, getMessageId) {
    const range = $cache.progressRange;
    if (!range) return;
    const stop = (event) => event.stopPropagation();
    range.addEventListener('pointerdown', stop);
    range.addEventListener('mousedown', stop);
    range.addEventListener('click', stop);
    range.addEventListener('input', (event) => {
        event.stopPropagation();
        const messageId = getMessageId?.();
        if (typeof messageId !== 'number' || messageId < 0) return;
        const seconds = Number(range.value);
        if (!Number.isFinite(seconds)) return;
        seekPlaybackFn?.(messageId, seconds);
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 楼层面板
// ═══════════════════════════════════════════════════════════════════════════

function createFloorPanel(messageId) {
    const config = getConfigFn?.() || {};
    const currentSpeed = config?.speed || 1.0;
    const isAutoSpeak = config.autoSpeak === true;

    const div = createPanelElement(currentSpeed, isAutoSpeak, 'floor');
    div.dataset.messageId = messageId;

    return div;
}

function bindFloorPanelEvents(panelData, onPlay) {
    const { messageId, root: el, $cache } = panelData;

    $cache.playBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        onPlay(messageId);
    });

    $cache.stopBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        clearQueueFn?.(messageId);
    });

    $cache.expandBtn?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (getConfigFn?.()?.studio) {
            if (openQuickFn) openQuickFn($cache.expandBtn, messageId);
            else openSettingsFn?.();
            return;
        }
        el.classList.toggle('expanded');
        if (el.classList.contains('expanded')) {
            fillVoiceSelect($cache.voiceSelect);
            syncSpeedUI($cache);
        }
    });

    bindCommonEvents($cache);
    bindProgressEvents($cache, () => messageId);

    const closeMenu = (e) => {
        if (!el.contains(e.target)) {
            el.classList.remove('expanded');
        }
    };
    document.addEventListener('click', closeMenu, { passive: true });

    panelData._cleanup = () => {
        document.removeEventListener('click', closeMenu);
        removeFromToolbar(messageId, el);
    };
}

function mountFloorPanel(messageEl, messageId, onPlay) {
    if (panelMap.has(messageId)) {
        const existing = panelMap.get(messageId);
        if (existing.root?.isConnected) return existing;
        existing._cleanup?.();
        panelMap.delete(messageId);
    }

    injectStyles();

    const panel = createFloorPanel(messageId);
    const panelData = { messageId, root: panel, $cache: cachePanelDOM(panel) };

    const success = registerToToolbar(messageId, panel, {
        position: 'left',
        id: `tts-${messageId}`
    });

    if (!success) return null;

    bindFloorPanelEvents(panelData, onPlay);
    panelMap.set(messageId, panelData);

    return panelData;
}

function setupFloorObserver() {
    if (floorObserver) return;

    floorObserver = new IntersectionObserver((entries) => {
        const toMount = [];

        for (const entry of entries) {
            if (!entry.isIntersecting) continue;

            const el = entry.target;
            const mid = Number(el.getAttribute('mesid'));
            const cb = pendingCallbacks.get(mid);

            if (cb) {
                toMount.push({ el, mid, cb });
                pendingCallbacks.delete(mid);
                floorObserver.unobserve(el);
            }
        }

        if (toMount.length > 0) {
            requestAnimationFrame(() => {
                for (const { el, mid, cb } of toMount) {
                    mountFloorPanel(el, mid, cb);
                }
            });
        }
    }, { rootMargin: '300px', threshold: 0 });
}

// ═══════════════════════════════════════════════════════════════════════════
// 悬浮按钮
// ═══════════════════════════════════════════════════════════════════════════

function getFloatingPosition() {
    try {
        const raw = localStorage.getItem(FLOAT_POS_KEY);
        if (raw) return JSON.parse(raw);
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "getFloatingPosition" }, caughtError); }
    return { left: window.innerWidth - 110, top: window.innerHeight - 80 };
}

function saveFloatingPosition() {
    if (!floatingEl) return;
    const r = floatingEl.getBoundingClientRect();
    try {
        localStorage.setItem(FLOAT_POS_KEY, JSON.stringify({
            left: Math.round(r.left),
            top: Math.round(r.top)
        }));
    } catch (caughtError) { console.warn({ source: import.meta.url, operation: "saveFloatingPosition" }, caughtError); }
}

function applyFloatingPosition() {
    if (!floatingEl) return;
    const pos = getFloatingPosition();
    const w = floatingEl.offsetWidth || 88;
    const h = floatingEl.offsetHeight || 36;
    floatingEl.style.left = `${Math.max(0, Math.min(pos.left, window.innerWidth - w))}px`;
    floatingEl.style.top = `${Math.max(0, Math.min(pos.top, window.innerHeight - h))}px`;
}

function onFloatingPointerDown(e) {
    if (e.button !== 0) return;

    floatingDragState = {
        startX: e.clientX,
        startY: e.clientY,
        startLeft: floatingEl.getBoundingClientRect().left,
        startTop: floatingEl.getBoundingClientRect().top,
        pointerId: e.pointerId,
        moved: false,
        originalTarget: e.target
    };

    try { e.currentTarget.setPointerCapture(e.pointerId); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "onFloatingPointerDown" }, caughtError); }
    e.preventDefault();
}

function onFloatingPointerMove(e) {
    if (!floatingDragState || floatingDragState.pointerId !== e.pointerId) return;

    const dx = e.clientX - floatingDragState.startX;
    const dy = e.clientY - floatingDragState.startY;

    if (!floatingDragState.moved && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
        floatingDragState.moved = true;
    }

    if (floatingDragState.moved) {
        const w = floatingEl.offsetWidth || 88;
        const h = floatingEl.offsetHeight || 36;
        floatingEl.style.left = `${Math.max(0, Math.min(floatingDragState.startLeft + dx, window.innerWidth - w))}px`;
        floatingEl.style.top = `${Math.max(0, Math.min(floatingDragState.startTop + dy, window.innerHeight - h))}px`;
    }

    e.preventDefault();
}

function onFloatingPointerUp(e) {
    if (!floatingDragState || floatingDragState.pointerId !== e.pointerId) return;

    const { moved, originalTarget } = floatingDragState;

    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (caughtError) { console.warn({ source: import.meta.url, operation: "onFloatingPointerUp" }, caughtError); }
    floatingDragState = null;

    if (moved) {
        saveFloatingPosition();
    } else {
        routeFloatingClick(originalTarget);
    }
}

function routeFloatingClick(target) {
    if (target.closest('.play-btn')) {
        handleFloatingPlayClick();
    } else if (target.closest('.stop-btn')) {
        const messageId = safeGetLastAIMessageId();
        if (messageId >= 0) clearQueueFn?.(messageId);
    } else if (target.closest('.expand-btn')) {
        floatingEl.classList.toggle('expanded');
        if (floatingEl.classList.contains('expanded')) {
            fillVoiceSelect($floatingCache.voiceSelect);
            syncSpeedUI($floatingCache);
        }
    }
}

function handleFloatingPlayClick() {
    const messageId = safeGetLastAIMessageId();
    if (messageId < 0) {
        if (typeof toastr !== 'undefined') {
            toastr.warning('没有可朗读的AI消息');
        }
        return;
    }
    speakMessageFn?.(messageId);
}

function handleFloatingOutsideClick(e) {
    if (floatingEl && !floatingEl.contains(e.target)) {
        floatingEl.classList.remove('expanded');
    }
}

function createFloatingButton() {
    if (floatingEl) return;

    const config = getConfigFn?.();
    if (!config || config.showFloatingButton !== true) return;

    injectStyles();

    const isAutoSpeak = config.autoSpeak !== false;
    const currentSpeed = config.speed || 1.0;

    floatingEl = createPanelElement(currentSpeed, isAutoSpeak, 'floating');
    floatingEl.classList.add('xb-tts-floating-global');
    floatingEl.id = 'xb-tts-floating-global';

    document.body.appendChild(floatingEl);

    $floatingCache = cachePanelDOM(floatingEl);

    applyFloatingPosition();

    // 拖拽事件
    const capsuleEl = $floatingCache.capsule;
    if (capsuleEl) {
        capsuleEl.addEventListener('pointerdown', onFloatingPointerDown, { passive: false });
        capsuleEl.addEventListener('pointermove', onFloatingPointerMove, { passive: false });
        capsuleEl.addEventListener('pointerup', onFloatingPointerUp, { passive: false });
        capsuleEl.addEventListener('pointercancel', onFloatingPointerUp, { passive: false });
    }

    bindCommonEvents($floatingCache);
    bindProgressEvents($floatingCache, () => safeGetLastAIMessageId());

    document.addEventListener('click', handleFloatingOutsideClick, { passive: true });
    window.addEventListener('resize', applyFloatingPosition);
}

function destroyFloatingButton() {
    if (!floatingEl) return;
    window.removeEventListener('resize', applyFloatingPosition);
    document.removeEventListener('click', handleFloatingOutsideClick);
    // ★ 显式移除 pointer 事件
    const capsuleEl = $floatingCache.capsule;
    if (capsuleEl) {
        capsuleEl.removeEventListener('pointerdown', onFloatingPointerDown);
        capsuleEl.removeEventListener('pointermove', onFloatingPointerMove);
        capsuleEl.removeEventListener('pointerup', onFloatingPointerUp);
        capsuleEl.removeEventListener('pointercancel', onFloatingPointerUp);
    }
    floatingEl.remove();
    floatingEl = null;
    floatingDragState = null;
    $floatingCache = {};
}

// ═══════════════════════════════════════════════════════════════════════════
// 状态更新
// ═══════════════════════════════════════════════════════════════════════════

function updatePanelStateCore($cache, el, state) {
    if (!el || !state) return;

    const status = state.status || 'idle';
    const current = state.currentSegment || 0;
    const total = state.totalSegments || 0;
    const hasQueue = total > 1;

    el.dataset.status = status;
    el.dataset.hasQueue = hasQueue ? 'true' : 'false';

    let statusText = '';
    let playIcon = '▶';
    let showStop = false;
    const retry = status === 'error' && Boolean(state.retry);

    switch (status) {
        case 'idle':
            statusText = PLAY_LABEL;
            break;
        case 'sending':
        case 'queued':
            statusText = hasQueue ? `${current}/${total}` : '准备';
            playIcon = '■';
            showStop = true;
            break;
        case 'cached':
            statusText = hasQueue ? `${current}/${total}` : '缓存';
            break;
        case 'playing':
            statusText = hasQueue ? `${current}/${total}` : '';
            playIcon = '⏸';
            showStop = true;
            break;
        case 'paused':
            statusText = hasQueue ? `${current}/${total}` : '暂停';
            showStop = true;
            break;
        case 'waiting':
            statusText = '下一句';
            showStop = true;
            break;
        case 'prepared':
            statusText = '台词已就绪';
            break;
        case 'ended':
            statusText = '完成';
            playIcon = '↻';
            break;
        case 'blocked':
            statusText = '受阻';
            break;
        case 'error':
            if (retry) playIcon = RETRY_LABEL;
            else {
                statusText = (state.error || '失败').slice(0, 8);
                playIcon = '↻';
            }
            break;
    }

    if ($cache.playBtn && el.hasAttribute('data-message-id')) {
        const [glyph, label] = ({
            playing: ['pause', '暂停本楼'], paused: ['play', '继续播放'], waiting: ['play', '立即播放下一句'],
            sending: ['loading', '取消合成'], queued: ['loading', '取消排队'], error: ['retry', '重试本楼'],
            ended: ['retry', '重新播放本楼'], blocked: ['play', '继续播放'],
        })[status] || ['play', '播放本楼'];
        const play = $cache.playBtn;
        if (play.dataset.icon !== glyph) {
            play.dataset.icon = glyph;
            play.querySelector('svg')?.replaceWith(icon(glyph));
        }
        play.setAttribute('aria-label', label);
        play.title = [label, hasQueue && current && current + '/' + total, state.error].filter(Boolean).join(' · ');
    } else if ($cache.playBtn) {
        $cache.playBtn.toggleAttribute('data-retry', retry);
        $cache.playBtn.title = retry ? [RETRY_LABEL, state.error].filter(Boolean).join('：') : PLAY_LABEL;
        const existingDot = $cache.playBtn.querySelector('.xb-tts-auto-dot');
        $cache.playBtn.textContent = playIcon;
        if (existingDot) {
            $cache.playBtn.appendChild(existingDot);
        } else {
            const newDot = document.createElement('span');
            newDot.className = 'xb-tts-auto-dot';
            $cache.playBtn.appendChild(newDot);
        }
    }

    if ($cache.statusText) $cache.statusText.textContent = statusText;
    if ($cache.badge && hasQueue && current > 0) $cache.badge.textContent = `${current}/${total}`;
    if ($cache.stopBtn) $cache.stopBtn.style.display = showStop && !getConfigFn?.()?.studio ? '' : 'none';

    const duration = Number(state.duration) || 0;
    const progress = Math.max(0, Math.min(duration, Number(state.progress) || 0));
    const hasAudioProgress = duration > 0 && (status === 'playing' || status === 'paused' || status === 'ended');

    if ($cache.progressInner) {
        if (hasAudioProgress) {
            $cache.progressInner.style.width = `${Math.min(100, (progress / duration) * 100)}%`;
        } else if (hasQueue && total > 0) {
            $cache.progressInner.style.width = `${Math.min(100, (current / total) * 100)}%`;
        } else {
            $cache.progressInner.style.width = '0%';
        }
    }

    if ($cache.progressRange) {
        $cache.progressRange.max = duration > 0 ? String(duration) : '0';
        if (document.activeElement !== $cache.progressRange) {
            $cache.progressRange.value = hasAudioProgress ? String(progress) : '0';
        }
        $cache.progressRange.disabled = !(duration > 0 && (status === 'playing' || status === 'paused'));
    }

    if (state.textLength && $cache.usageText) {
        $cache.usageText.textContent = `${state.textLength} 字`;
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 全局同步
// ═══════════════════════════════════════════════════════════════════════════

export function updateAutoSpeakAll() {
    const config = getConfigFn?.();
    const isAutoSpeak = config?.autoSpeak === true;

    panelMap.forEach((data) => {
        if (!data.root) return;
        data.root.dataset.auto = isAutoSpeak ? 'true' : 'false';
        data.$cache?.autoToggle?.classList.toggle('on', isAutoSpeak);
        data.$cache?.autoDot?.paint?.();
    });

    if (floatingEl) {
        floatingEl.dataset.auto = isAutoSpeak ? 'true' : 'false';
        $floatingCache.autoToggle?.classList.toggle('on', isAutoSpeak);
    }
}

export function updateSpeedAll() {
    panelMap.forEach((data) => {
        if (!data.root) return;
        syncSpeedUI(data.$cache);
    });

    if (floatingEl) {
        syncSpeedUI($floatingCache);
    }
}

export function updateVoiceAll() {
    panelMap.forEach((data) => {
        if (!data.root || !data.$cache?.voiceSelect) return;
        fillVoiceSelect(data.$cache.voiceSelect);
    });

    if (floatingEl && $floatingCache.voiceSelect) {
        fillVoiceSelect($floatingCache.voiceSelect);
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 对外接口
// ═══════════════════════════════════════════════════════════════════════════

export function initTtsPanelStyles() {
    injectStyles();
}

export function ensureTtsPanel(messageEl, messageId, onPlay, { immediate = false } = {}) {
    const config = getConfigFn?.();
    if (config?.showFloorButton === false) return null;

    injectStyles();

    if (panelMap.has(messageId)) {
        const existing = panelMap.get(messageId);
        if (existing.root?.isConnected) return existing;
        existing._cleanup?.();
        panelMap.delete(messageId);
    }

    const rect = messageEl.getBoundingClientRect();
    if (immediate || (rect.top < window.innerHeight + 300 && rect.bottom > -300)) {
        return mountFloorPanel(messageEl, messageId, onPlay);
    }

    setupFloorObserver();
    pendingCallbacks.set(messageId, onPlay);
    floorObserver.observe(messageEl);

    return null;
}

export function renderPanelsForChat(chat, getMessageElement, onPlay) {
    const config = getConfigFn?.();
    if (config?.showFloorButton === false) return;

    injectStyles();

    let immediateCount = 0;

    for (let i = chat.length - 1; i >= 0; i--) {
        const message = chat[i];
        if (!message || message.is_user) continue;

        const messageEl = getMessageElement(i);
        if (!messageEl) continue;

        if (panelMap.has(i) && panelMap.get(i).root?.isConnected) {
            continue;
        }

        if (immediateCount < INITIAL_RENDER_LIMIT) {
            mountFloorPanel(messageEl, i, onPlay);
            immediateCount++;
        } else {
            setupFloorObserver();
            pendingCallbacks.set(i, onPlay);
            floorObserver.observe(messageEl);
        }
    }
}

export function updateTtsPanel(messageId, state) {
    const panelData = panelMap.get(messageId);
    if (panelData?.root && state) {
        updatePanelStateCore(panelData.$cache, panelData.root, state);
    }

    if (floatingEl && messageId === safeGetLastAIMessageId()) {
        updatePanelStateCore($floatingCache, floatingEl, state);
    }
}

export function resetFloatingState() {
    if (!floatingEl) return;

    floatingEl.dataset.status = 'idle';
    floatingEl.dataset.hasQueue = 'false';

    if ($floatingCache.statusText) $floatingCache.statusText.textContent = PLAY_LABEL;
    if ($floatingCache.badge) $floatingCache.badge.textContent = '0/0';
    if ($floatingCache.progressInner) $floatingCache.progressInner.style.width = '0%';
    if ($floatingCache.progressRange) {
        $floatingCache.progressRange.max = '0';
        $floatingCache.progressRange.value = '0';
        $floatingCache.progressRange.disabled = true;
    }
    if ($floatingCache.stopBtn) $floatingCache.stopBtn.style.display = 'none';
    if ($floatingCache.usageText) $floatingCache.usageText.textContent = '-字';

    if ($floatingCache.playBtn) {
        $floatingCache.playBtn.removeAttribute('data-retry');
        $floatingCache.playBtn.title = PLAY_LABEL;
        const dot = $floatingCache.playBtn.querySelector('.xb-tts-auto-dot');
        $floatingCache.playBtn.textContent = '▶';
        if (dot) $floatingCache.playBtn.appendChild(dot);
    }
}

export function removeTtsPanel(messageId) {
    const data = panelMap.get(messageId);
    if (data) {
        data._cleanup?.();
        panelMap.delete(messageId);
    }
    pendingCallbacks.delete(messageId);
}

// A host-owned floor bypasses the legacy visibility observer. Releasing an old
// floor must not remove a replacement panel with the same message ID.
export function mountTtsPanel(messageEl, messageId, onPlay) {
    const panel = ensureTtsPanel(messageEl, messageId, onPlay, { immediate: true });
    if (!panel) return;
    return () => {
        if (panelMap.get(messageId) === panel) removeTtsPanel(messageId);
    };
}

export function removeAllTtsPanels() {
    panelMap.forEach((data) => data._cleanup?.());
    panelMap.clear();
    pendingCallbacks.clear();

    floorObserver?.disconnect();
    floorObserver = null;
}

export function initFloatingPanel() {
    if (!getConfigFn) return;
    createFloatingButton();
}

export function destroyFloatingPanel() {
    destroyFloatingButton();
}

export function updateButtonVisibility(showFloor, showFloating) {
    if (showFloating && !floatingEl) {
        createFloatingButton();
    } else if (!showFloating && floatingEl) {
        destroyFloatingButton();
    }

    if (!showFloor) {
        removeAllTtsPanels();
    }
}

export function getPanelMap() {
    return panelMap;
}
