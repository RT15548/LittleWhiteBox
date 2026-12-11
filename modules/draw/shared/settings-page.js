import './draw-usage.js';
import { createEditGuard, installPanelEscape } from './panel-escape.js';
import { mountThemeSwitch } from './theme-switch.js';
import { GALLERY_JPEG_COPY } from './gallery-image-codec.js';
import { IMAGE_SAVE_COPY } from './image-save-core.js';
import { mountSelectionImageToggle } from './selection-image-control.js';

const headerToggles = document.querySelector('.app-header .header-toggles');
const hostDraw = window.parent.xiaobaixDraw;
if (headerToggles && hostDraw) mountSelectionImageToggle(headerToggles, hostDraw);

document.querySelectorAll('[data-gallery-jpeg-label]').forEach(element => { element.textContent = GALLERY_JPEG_COPY.label; });
document.querySelectorAll('[data-gallery-jpeg-hint]').forEach(element => { element.textContent = `${GALLERY_JPEG_COPY.hint} ${GALLERY_JPEG_COPY.warning}`; });
document.querySelectorAll('[data-gallery-jpeg-metadata-label]').forEach(element => { element.textContent = GALLERY_JPEG_COPY.keepMetadataLabel; });
document.querySelectorAll('[data-gallery-jpeg-metadata-hint]').forEach(element => { element.textContent = GALLERY_JPEG_COPY.keepMetadataHint; });

for (const [attribute, text] of [['auto-label', IMAGE_SAVE_COPY.autoLabel], ['auto-hint', IMAGE_SAVE_COPY.autoHint],
    ['folder-label', IMAGE_SAVE_COPY.folderLabel], ['folder-hint', IMAGE_SAVE_COPY.folderHint]]) {
    document.querySelectorAll(`[data-image-save-${attribute}]`).forEach(element => { element.textContent = text; });
}

const PLANNER_RETRY_HINT = '场景分析失败时自动重试，填 0 关闭。不重试出图。重试会增加 API 消耗。';
document.querySelectorAll('[data-planner-retry-hint]').forEach(element => {
    element.textContent = PLANNER_RETRY_HINT;
});

document.addEventListener('click', event => {
    if (event.target.closest('.nav-item, .mobile-nav-item')) window.scrollTo(0, 0);
});

// 原生键盘操作复用各后端已有的导航点击入口，不另存当前页面。
document.addEventListener('keydown', event => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const target = event.target.closest('.nav-item, .mobile-nav-item');
    if (!target) return;
    event.preventDefault();
    target.click();
});

// 显眼的月亮 / 太阳按钮同步绘图设置、楼层和悬浮控件的主题。
mountThemeSwitch({ document });

// Esc 等同点页头 ✕ 关闭面板；菜单 / 对话框 / 拖拽开着、或有改过未保存的角色编辑卡时不关（规则见 panel-escape.js）。
// NovelAI's close handler flushes and acknowledges autosave before closing.
// The other providers retain their explicit-save draft guard.
const editGuard = createEditGuard({ document, rootSelector: '.sd-char-card[open]' });
installPanelEscape({
    document,
    close: () => document.querySelector('.header-close')?.click(),
    hasUnsavedEdit: () => editGuard.hasUnsavedEdit(),
});
