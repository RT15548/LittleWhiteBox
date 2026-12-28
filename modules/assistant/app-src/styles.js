import { ASSISTANT_ACTION_ICON_SIZE, ASSISTANT_HEADER_HEIGHT, ASSISTANT_NARROW_QUERY, ASSISTANT_WINDOW_CONTROLS_WIDTH, ASSISTANT_WINDOW_MODE_PARAM } from '../shared/window-layout.js';

const STYLE_DATA_ATTRIBUTE = 'data-xb-assistant-styles';
const THINKING_THUMB = `
    box-sizing: border-box; width: var(--thumb); height: 40px;
    border: 4px solid var(--xb-assistant-surface); border-radius: 8px;
    background: var(--thinking-accent);
`;

export function injectAssistantStyles(rootId) {
    document.documentElement.dataset.hostDesktop = String(new URLSearchParams(window.location.search).get(ASSISTANT_WINDOW_MODE_PARAM) === 'desktop');
    if (document.head.querySelector(`style[${STYLE_DATA_ATTRIBUTE}="true"]`)) {
        return;
    }
    const style = document.createElement('style');
    style.setAttribute(STYLE_DATA_ATTRIBUTE, 'true');
    style.textContent = `
        :root {
            color-scheme: light;
            font-family: system-ui, -apple-system, "Segoe UI", "Microsoft YaHei UI", sans-serif;
            --xb-assistant-bg: #f6f6f5;
            --xb-assistant-surface: #fff;
            --xb-assistant-surface-soft: #f8f8f7;
            --xb-assistant-surface-muted: #efefed;
            --xb-assistant-text: #202020;
            --xb-assistant-text-soft: #60605e;
            --xb-assistant-text-muted: #737371;
            --xb-assistant-border: rgb(25 25 23 / 12%);
            --xb-assistant-accent: #383836;
            --xb-assistant-accent-strong: #1c1c1b;
            --xb-assistant-accent-soft: rgb(25 25 23 / 7%);
            --xb-assistant-focus: rgb(25 25 23 / 40%);
            --xb-assistant-shadow: rgb(25 25 23 / 11%);
            --xb-assistant-control-size: 38px;
            accent-color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-workspace-save-notice {
            display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
            padding: 10px 14px; border-bottom: 1px solid var(--xb-assistant-border);
            background: var(--xb-assistant-accent-soft); font-size: 12px;
        }
        .xb-assistant-workspace-save-notice span { flex: 1 1 200px; }
        .xb-assistant-workspace-save-notice button {
            min-height: 36px; padding: 6px 10px; border-radius: 6px;
            border: 1px solid var(--xb-assistant-border); background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text); cursor: pointer; font: inherit;
        }
        .xb-assistant-workspace-save-notice button:focus-visible {
            outline: 2px solid var(--xb-assistant-accent); outline-offset: 2px;
        }
        html, body { height: 100%; width: 100%; overflow: hidden; }
        body {
            margin: 0;
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text);
            overflow-x: hidden;
        }
        #${rootId} { width: 100%; height: 100%; overflow: hidden; box-sizing: border-box; background: var(--xb-assistant-surface); }
        .xb-assistant-confirm-dialog, .xb-assistant-backup-dialog, .xb-assistant-text-preview {
            box-sizing: border-box; width: min(420px, calc(100% - 32px)); max-height: calc(100% - 32px);
            padding: 22px; border: 1px solid var(--xb-assistant-border); border-radius: 16px;
            background: var(--xb-assistant-surface); color: var(--xb-assistant-text);
            box-shadow: 0 16px 48px var(--xb-assistant-shadow); overflow: auto; overflow-wrap: anywhere;
        }
        .xb-assistant-confirm-dialog::backdrop, .xb-assistant-text-preview::backdrop { background: rgb(25 25 23 / 32%); }
        .xb-assistant-backup-dialog::backdrop { background: rgb(25 25 23 / 32%); }
        .xb-assistant-backup-dialog h2 { margin: 0; font-size: 17px; }
        .xb-assistant-backup-dialog p { margin: 14px 0; line-height: 1.6; }
        .xb-assistant-backup-dialog [data-download]:not([hidden]) { display: grid; gap: 6px; margin: -8px 0 16px; font-variant-numeric: tabular-nums; }
        .xb-assistant-backup-dialog progress { width: 100%; height: 8px; accent-color: var(--xb-assistant-accent-strong); }
        .xb-assistant-backup-dialog [data-choices]:not([hidden]) { display: grid; gap: 8px; margin: 18px 0; }
        .xb-assistant-backup-dialog footer { display: flex; justify-content: flex-end; gap: 8px; }
        .xb-assistant-backup-dialog button { min-height: 40px; padding: 6px 12px; border: 1px solid var(--xb-assistant-border); border-radius: 8px; font: inherit; color: inherit; background: var(--xb-assistant-surface-soft); cursor: pointer; }
        .xb-assistant-backup-dialog [data-confirm] { color: var(--xb-assistant-surface); background: var(--xb-assistant-accent-strong); }
        .xb-assistant-confirm-dialog h2 { margin: 0; font-size: 17px; line-height: 1.45; }
        .xb-assistant-confirm-dialog p { margin: 14px 0 6px; color: var(--xb-assistant-text-soft); }
        .xb-assistant-confirm-dialog ul { margin: 0; padding-inline-start: 20px; max-height: 30vh; overflow: auto; }
        .xb-assistant-confirm-dialog form { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; margin-top: 20px; }
        .xb-assistant-confirm-dialog button {
            min-height: 40px; padding: 6px 12px; border-radius: 8px; border: 1px solid var(--xb-assistant-border);
            font: inherit; color: inherit; background: var(--xb-assistant-surface-soft); cursor: pointer;
        }
        .xb-assistant-confirm-dialog button[value="confirm"] { background: var(--xb-assistant-accent-strong); color: var(--xb-assistant-surface); }
        .xb-assistant-confirm-dialog button:focus-visible { outline: 2px solid var(--xb-assistant-accent); outline-offset: 2px; }
        .xb-assistant-shell {
            position: relative;
            display: grid;
            grid-template-columns: 272px minmax(0, 1fr);
            grid-template-rows: ${ASSISTANT_HEADER_HEIGHT}px minmax(0, 1fr);
            height: 100%;
            width: 100%;
            max-width: 100%;
            overflow: hidden;
            box-sizing: border-box;
        }
        @media not all and ${ASSISTANT_NARROW_QUERY} {
            .xb-assistant-shell.sidebar-collapsed { grid-template-columns: 0 minmax(0, 1fr); }
            .xb-assistant-sidebar.is-collapsed { visibility: hidden; }
        }
        .xb-assistant-sidebar {
            position: relative;
            z-index: 30;
            grid-column: 1;
            grid-row: 2;
            display: grid;
            grid-template-rows: minmax(0, 1fr);
            min-width: 0;
            min-height: 0;
            background: var(--xb-assistant-surface-soft);
            border-right: 1px solid var(--xb-assistant-border);
            box-sizing: border-box;
        }
        .xb-assistant-mobile-backdrop {
            display: none;
        }
        .xb-assistant-settings-entries { display: flex; flex-direction: column; min-height: 0; }
        [data-settings-home]:not([hidden]) + .xb-assistant-settings-entries { display: block; overflow: auto; padding-block: 4px; }
        .xb-assistant-settings-entries > div { display: flex; flex-direction: column; min-height: 0; }
        .xb-assistant-settings-entries > div > .xb-assistant-api-summary { margin: 2px 8px; width: calc(100% - 16px); }
        .xb-assistant-settings-entries > [hidden], .xb-assistant-settings-entries button[hidden],
        .xb-assistant-settings-page[hidden], [data-settings-home][hidden] { display: none; }
        .xb-assistant-settings-page { display: flex; flex-direction: column; min-height: 0; }
        .xb-assistant-api-summary {
            display: flex;
            align-items: center;
            gap: 10px;
            width: 100%;
            min-height: 48px;
            padding: 6px 10px;
            border: 0;
            border-radius: 10px;
            background: transparent;
            color: var(--xb-assistant-text);
            font: inherit;
            text-align: left;
            cursor: pointer;
        }
        .xb-assistant-api-summary:hover,
        .xb-assistant-api-summary[aria-expanded="true"] { background: var(--xb-assistant-surface-muted); }
        .xb-assistant-api-summary:disabled, .xb-service-header button:disabled { opacity: .52; cursor: default; }
        .xb-assistant-api-summary:focus-visible { outline: 2px solid var(--xb-assistant-accent); outline-offset: 1px; }
        .xb-assistant-api-summary-icon { display: inline-flex; flex: 0 0 auto; color: var(--xb-assistant-accent-strong); }
        .xb-assistant-api-summary-icon svg {
            width: 18px; height: 18px; fill: none; stroke: currentColor;
            stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round;
        }
        .xb-assistant-api-summary-text {
            display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center;
            flex: 1; gap: 14px; min-width: 0; line-height: 1.4;
        }
        .xb-assistant-api-summary-text strong,
        .xb-assistant-api-summary-text small { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .xb-assistant-api-summary-text strong { font-size: 14px; font-weight: 550; }
        .xb-assistant-api-summary-text small { text-align: end; font-size: 13px; color: var(--xb-assistant-text-soft); }
        .xb-assistant-api-summary::after, [data-service-list] button::after, [data-service-body] [data-edit-model]::after {
            content: ''; width: 6px; height: 6px; margin-inline-end: 4px; flex: none; transform: rotate(-45deg);
            border-right: 1.5px solid; border-bottom: 1.5px solid; color: var(--xb-assistant-text-muted);
        }
        .xb-assistant-api-popover {
            position: absolute;
            z-index: 60;
            top: calc(100% + 6px);
            left: 12px;
            display: flex;
            flex-direction: column;
            width: 392px;
            max-width: calc(100vw - 24px);
            max-height: calc(100dvh - ${ASSISTANT_HEADER_HEIGHT + 80}px);
            box-sizing: border-box;
            background: var(--xb-assistant-surface);
            border: 1px solid var(--xb-assistant-border);
            border-radius: 14px;
            box-shadow: 0 16px 44px var(--xb-assistant-shadow);
        }
        .xb-assistant-api-popover[hidden] { display: none; }
        [data-settings-save-status]:not([hidden]) {
            display: flex; align-items: center; gap: 8px; justify-content: space-between;
            flex: none; max-height: 20dvh; overflow: auto; padding: 10px 16px;
            font-size: 13px; line-height: 1.45; color: var(--xb-assistant-text-soft); overflow-wrap: anywhere;
            border-top: 1px solid var(--xb-assistant-border);
        }
        [data-settings-save-status].is-error { color: #ad4037; }
        [data-recheck-save] {
            flex: none; min-height: 38px; padding: 0 12px; border: none; border-radius: 8px;
            background: var(--xb-assistant-accent-strong); color: var(--xb-assistant-surface); font: inherit; cursor: pointer;
        }
        .xb-assistant-api-popover-header {
            display: flex; align-items: center; justify-content: space-between; gap: 12px;
            padding: 10px 10px 10px 16px;
            border-bottom: 1px solid var(--xb-assistant-border);
            font-size: 15px;
        }
        .xb-assistant-api-popover-body { min-height: 0; overflow: auto; padding: 14px 16px 16px; scroll-padding-block: 10px 56px; }
        .xb-assistant-api-popover-body .xb-model-footer { bottom: -16px; padding-bottom: 14px; }
        .xb-assistant-api-popover-header .xb-assistant-chrome-button {
            border: 0; border-radius: 9px; width: 40px; height: 40px;
        }
        .xb-assistant-settings-page > .xb-assistant-api-popover-header {
            justify-content: start; gap: 4px; padding: 6px 8px;
        }
        .xb-assistant-api-popover-header > strong {
            flex: 1; min-width: 0; white-space: nowrap; text-overflow: ellipsis; overflow: hidden;
        }
        [data-service-more] { position: relative; }
        [data-service-more] summary::-webkit-details-marker { display: none; }
        [data-service-more] #xb-assistant-delete-service {
            position: absolute; z-index: 1; top: 100%; right: 0; padding: 12px 18px; white-space: nowrap;
            border: 1px solid var(--xb-assistant-border); border-radius: 10px; background: var(--xb-assistant-surface);
            box-shadow: 0 5px 20px var(--xb-assistant-shadow);
        }
        [data-service-body][data-view="list"] { padding: 4px 8px; }
        [data-service-list] button {
            display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 3px 12px; padding: 13px 10px;
            width: 100%; text-align: start; background: transparent; color: inherit; border: 0;
            border-radius: 9px; font: inherit; line-height: 1.45; cursor: pointer; overflow-wrap: anywhere;
        }
        [data-service-list] button:hover { background: var(--xb-assistant-surface-soft); }
        [data-service-list] strong { font-size: 14px; font-weight: 600; }
        [data-service-list] small { font-size: 13px; color: var(--xb-assistant-text-soft); }
        [data-service-list] button::after { grid-column: 2; grid-row: 1 / 3; align-self: center; }
        [data-service-body] .xb-model-services #xb-assistant-connection summary { gap: 12px; min-height: 44px; }
        [data-service-body] #xb-assistant-connection summary > span:first-child { flex: none; }
        [data-service-body] #xb-assistant-connection-label { text-align: end; overflow-wrap: anywhere; }
        [data-service-body] .xb-model-list-head { border-top: 1px solid var(--xb-assistant-border); padding-top: 8px; }
        [data-service-body] [data-add-options]:not([hidden]) {
            display: flex; gap: 4px; align-items: center; min-height: 40px; font-weight: 600;
        }
        [data-add-options] svg { height: 16px; width: 16px; stroke: currentColor; stroke-width: 1.8; }
        [data-service-body] #xb-assistant-service-models [data-edit-model] { min-height: 48px; padding-inline: 2px 4px; }
        [data-service-body] .xb-model-services #xb-assistant-service-models [data-edit-model] span:first-child {
            min-width: 0; flex: 1; opacity: 1;
        }
        [data-service-more] button, #xb-assistant-remove-model {
            color: #ad4037; background: transparent; border: 0; font: inherit; min-height: 42px; cursor: pointer;
        }
        .xb-assistant-config [data-web-services] #xb-assistant-save-web {
            min-height: 42px; background: var(--xb-assistant-accent-strong); color: var(--xb-assistant-surface);
        }
        @keyframes xb-settings-forward { from { opacity: .5; transform: translateX(12px); } }
        @keyframes xb-settings-back { from { opacity: .5; transform: translateX(-12px); } }
        @media (prefers-reduced-motion: no-preference) {
            .xb-assistant-settings-page:not(#xb-assistant-api-popover, [hidden]),
            [data-direction="forward"] :is([data-service-list], #xb-assistant-service-overview, #xb-assistant-model-editor):not([hidden]) {
                animation: xb-settings-forward .16s ease-out;
            }
            [data-direction="back"] :is([data-service-list], #xb-assistant-service-overview):not([hidden]) {
                animation: xb-settings-back .16s ease-out;
            }
        }
        .xb-assistant-compaction-field { display: grid; gap: 8px; font-size: 13px; }
        .xb-assistant-compaction-options:not([hidden]) { display: grid; gap: 12px; margin-top: 12px; }
        .xb-assistant-compaction-confirm p { line-height: 1.6; overflow-wrap: anywhere; }
        .xb-assistant-compaction-confirm > div { display: flex; justify-content: space-between; gap: 10px; }
        #xb-assistant-compact {
            display: inline-flex; justify-self: end; align-items: center; gap: 6px; border-color: transparent;
            background: var(--xb-assistant-accent-strong); color: white;
        }
        .xb-assistant-compose .xb-assistant-compaction-options button {
            min-height: 36px; padding: 0 12px; border: 1px solid var(--xb-assistant-border); border-radius: 8px;
            background: var(--xb-assistant-surface-soft); color: var(--xb-assistant-text); font: inherit; cursor: pointer;
        }
        .xb-assistant-compaction-field :is(button, select), .xb-assistant-model-picker input[type=number] {
            min-width: 0; min-height: 40px; padding: 6px 10px; border-radius: 8px;
            border: 1px solid var(--xb-assistant-border); background: var(--xb-assistant-surface-soft);
            color: var(--xb-assistant-text); font: inherit;
        }
        .xb-assistant-delivery-form { display: grid; gap: 10px; color: var(--xb-assistant-text); font-size: 13px; }
        .xb-assistant-delivery-form p { margin: 0; color: var(--xb-assistant-text-soft); line-height: 1.55; }
        .xb-assistant-delivery-form textarea { box-sizing: border-box; width: 100%; min-height: 5em; resize: vertical; font: inherit; color: inherit; background: var(--xb-assistant-surface); border: 1px solid var(--xb-assistant-border); border-radius: 6px; padding: 8px; }
        .xb-assistant-delivery-form button { justify-self: start; min-height: 32px; border: 1px solid var(--xb-assistant-border); border-radius: 6px; background: var(--xb-assistant-surface-muted); color: inherit; cursor: pointer; padding: 4px 10px; }
        .xb-assistant-delivery-form button:disabled { opacity: .55; cursor: default; }
        .xb-assistant-delivery-actions { display: flex; gap: 8px; }
        .xb-assistant-sidebar-tree { min-width: 0; min-height: 0; display: grid; }
        .xb-assistant-config {
            display: grid; gap: 12px; min-width: 0; font-size: 14px;
            --accent: var(--xb-assistant-accent-strong);
            --border: var(--xb-assistant-border);
        }
        .xb-assistant-config .xb-assistant-toast-inline:empty { display: none; }
        /* Theme contract for the shared web-settings installation guide. */
        .xb-assistant-web-settings {
            display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px;
            --bg-secondary: var(--xb-assistant-surface);
            --bg-tertiary: var(--xb-assistant-surface-muted);
            --text-primary: var(--xb-assistant-text);
            --border: var(--xb-assistant-border);
            --accent: var(--xb-assistant-accent);
        }
        .xb-assistant-config-fields {
            min-inline-size: 0;
            display: grid;
            gap: 12px;
            margin: 0;
            padding: 0;
            border: 0;
        }
        .xb-assistant-config-fields:disabled { opacity: 0.58; }
        .xb-assistant-config-page {
            display: grid;
            gap: 12px;
        }
        .xb-assistant-config-page[hidden] {
            display: none;
        }
        .xb-assistant-config-note {
            margin: 0;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
            line-height: 1.55;
        }
        .xb-assistant-inline-status {
            min-height: 18px;
            margin-top: -6px;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
            line-height: 1.5;
        }
        .xb-assistant-inline-status.is-success {
            color: #2e6a39;
        }
        .xb-assistant-inline-status.is-error {
            color: #9a3d2a;
        }
        .xb-assistant-inline-status.is-loading {
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-config label { display: grid; gap: 6px; min-width: 0; font-size: 13px; color: var(--xb-assistant-text-soft); }
        .xb-assistant-icon-button {
            display: grid;
            place-items: center;
            width: 40px;
            min-width: 40px;
            height: 40px;
            min-height: 40px;
            border: 1px solid transparent;
            border-radius: 12px;
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text-soft);
            padding: 0;
            line-height: 1;
            box-shadow: none;
        }
        .xb-assistant-icon-button svg {
            width: 16px;
            height: 16px;
            stroke: currentColor;
            stroke-width: 1.8;
            stroke-linecap: round;
            stroke-linejoin: round;
            fill: none;
            vector-effect: non-scaling-stroke;
        }
        .xb-assistant-icon-button:hover:not(:disabled),
        .xb-assistant-icon-button:focus-visible {
            outline: none;
            border-color: rgb(25 25 23 / 0.26);
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-text);
        }
        .xb-assistant-icon-button.xb-assistant-save-button.is-success,
        .xb-assistant-icon-button.xb-assistant-save-button.is-error {
            background: rgba(255, 255, 255, 0.9);
            color: var(--xb-assistant-text-soft);
            border-color: var(--xb-assistant-border);
        }
        .xb-assistant-icon-button.xb-assistant-save-button.is-success {
            background: rgba(63, 143, 90, 0.10);
            border-color: rgba(63, 143, 90, 0.24);
            color: #2f7b4a;
        }
        .xb-assistant-icon-button.xb-assistant-save-button.is-error {
            background: rgba(182, 90, 85, 0.10);
            border-color: rgba(182, 90, 85, 0.24);
            color: #a24d4a;
        }
        .xb-assistant-config input,
        .xb-assistant-config select,
        .xb-assistant-compose textarea {
            width: 100%;
            box-sizing: border-box;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 9px;
            padding: 7px 10px;
            min-width: 0;
            font: inherit;
            background: var(--xb-assistant-surface-soft);
            color: var(--xb-assistant-text);
            transition: border-color 0.16s ease, box-shadow 0.16s ease, background 0.16s ease;
        }
        .xb-assistant-config :is(input:not([type="checkbox"]):not([type="file"]), select) {
            min-height: var(--xb-assistant-control-size);
            font-size: 14px;
        }
        .xb-assistant-config input:not([type="checkbox"]):focus,
        .xb-assistant-config select:focus {
            outline: none;
            border-color: var(--xb-assistant-focus);
            background: var(--xb-assistant-surface);
            box-shadow: 0 0 0 3px var(--xb-assistant-accent-soft);
        }
        .xb-assistant-inline-input {
            display: grid;
            grid-template-columns: minmax(0, 1fr) auto;
            gap: 8px;
            align-items: center;
        }
        .xb-assistant-config .xb-assistant-inline-input > button {
            min-height: var(--xb-assistant-control-size); padding-inline: 12px; font: inherit; cursor: pointer;
            border: 1px solid var(--xb-assistant-border); color: var(--xb-assistant-text);
            background: transparent; border-radius: 9px;
        }
        .xb-assistant-grow { min-width: 0; }
        .xb-assistant-checkbox-row {
            grid-template-columns: minmax(0, 1fr) auto;
            align-items: center;
        }
        .xb-assistant-checkbox-row small {
            display: block;
            margin-top: 2px;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
            line-height: 1.5;
        }
        .xb-assistant-checkbox-control {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            color: var(--xb-assistant-accent-strong);
            font-size: 14px;
        }
        .xb-assistant-checkbox-control input {
            width: auto;
            height: 16px;
        }
        .xb-assistant-help {
            margin-top: -2px;
            padding: 10px 12px;
            border-radius: 14px;
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-text-soft);
            font-size: 12px;
            line-height: 1.65;
        }
        .xb-assistant-help code {
            padding: 0.08em 0.34em;
            border-radius: 8px;
            background: var(--xb-assistant-accent-soft);
            font-family: "Cascadia Code", "Consolas", monospace;
        }
        .xb-assistant-checkbox-control input {
            width: 16px;
            height: 16px;
            accent-color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-toolbar {
            display: flex;
            flex-wrap: nowrap;
            gap: 6px;
            align-items: center;
            justify-content: flex-start;
            min-width: 0;
            padding: 0;
        }
        .xb-assistant-toolbar-cluster {
            display: inline-flex;
            flex-wrap: nowrap;
            gap: 8px;
            align-items: center;
            flex: 1 1 auto;
            min-width: 0;
        }
        .xb-assistant-toolbar button,
        .xb-assistant-compose button {
            border: none;
            border-radius: 999px;
            min-height: 40px;
            padding: 0 14px;
            background: var(--xb-assistant-accent-strong);
            color: var(--xb-assistant-surface);
            cursor: pointer;
            font: inherit;
            font-size: 13px;
            font-weight: 600;
            letter-spacing: 0.01em;
            box-shadow: none;
            transition: background 0.16s ease, color 0.16s ease, transform 0.16s ease;
        }
        .xb-assistant-save-button.is-saving,
        .xb-assistant-save-button.is-success,
        .xb-assistant-save-button.is-error {
            pointer-events: none;
        }
        .xb-assistant-save-button.is-saving {
            opacity: 0.86;
        }
        .xb-assistant-save-button.is-success {
            background: rgba(63, 143, 90, 0.10);
            border-color: rgba(63, 143, 90, 0.24);
            color: #2f7b4a;
            box-shadow: none;
        }
        .xb-assistant-save-button.is-error {
            background: rgba(182, 90, 85, 0.10);
            border-color: rgba(182, 90, 85, 0.24);
            color: #a24d4a;
            box-shadow: none;
        }
        .xb-assistant-save-button.is-saving svg {
            animation: xb-assistant-spin 0.85s linear infinite;
        }
        .xb-assistant-toolbar button:hover {
            background: var(--xb-assistant-accent);
        }
        .xb-assistant-toolbar button.is-active {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-toolbar button.secondary,
        .xb-assistant-compose button.secondary {
            background: var(--xb-assistant-surface-muted);
            color: var(--xb-assistant-accent-strong);
            box-shadow: none;
        }
        .xb-assistant-toolbar button.ghost,
        .xb-assistant-compose button.ghost,
        .xb-assistant-inline-input button.ghost {
            padding-inline: 12px;
            background: transparent;
            color: var(--xb-assistant-text-soft);
            box-shadow: none;
        }
        .xb-assistant-inline-input button.ghost {
            min-height: var(--xb-assistant-control-size); border: 1px solid var(--xb-assistant-border); border-radius: 9px;
            background: var(--xb-assistant-surface); font: inherit; font-size: 13px; cursor: pointer;
        }
        .xb-assistant-toolbar button.secondary:hover,
        .xb-assistant-compose button.secondary:hover {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-toolbar button.ghost:hover,
        .xb-assistant-compose button.ghost:hover,
        .xb-assistant-inline-input button.ghost:hover {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-toolbar button:disabled,
        .xb-assistant-compose button:disabled {
            opacity: 0.52;
            cursor: not-allowed;
            transform: none;
            box-shadow: none;
        }
        .xb-assistant-main {
            display: grid;
            grid-column: 2;
            grid-row: 2;
            grid-template-rows: minmax(0, 1fr);
            padding: 0;
            gap: 0;
            min-height: 0;
            height: 100%;
            min-width: 0;
            max-width: 100%;
            overflow: hidden;
            box-sizing: border-box;
        }
        .xb-assistant-main-body {
            position: relative;
            display: grid;
            grid-template-columns: minmax(0, 1fr) 0;
            gap: 0;
            min-height: 0;
            min-width: 0;
            transition: grid-template-columns 0.2s ease;
        }
        .xb-assistant-main-body.workspace-open {
            grid-template-columns: minmax(0, 1fr) var(--xb-assistant-workspace-width, 520px);
        }
        .xb-assistant-conversation {
            --xb-assistant-chat-width: 840px;
            display: grid;
            grid-template-rows: minmax(0, 1fr) auto auto;
            gap: 0;
            min-width: 0;
            min-height: 0;
            overflow: hidden;
            background: transparent;
        }
        .xb-assistant-topbar {
            position: relative;
            z-index: 50;
            background: var(--xb-assistant-surface);
            grid-column: 1 / -1;
            grid-row: 1;
            display: flex;
            align-items: center;
            gap: 8px;
            padding: 8px 20px 8px 12px;
            min-height: ${ASSISTANT_HEADER_HEIGHT}px;
            box-sizing: border-box;
            border-bottom: 1px solid var(--xb-assistant-border);
        }
        .xb-assistant-topbar .xb-assistant-toolbar { flex: 1; }
        .xb-assistant-topbar .xb-assistant-toolbar-cluster { flex: 0 1 auto; }
        :root[data-host-desktop="true"] .xb-assistant-topbar { padding-right: ${ASSISTANT_WINDOW_CONTROLS_WIDTH}px; }
        :root[data-host-desktop="true"] .xb-assistant-mobile-actions { display: none; }
        .xb-assistant-sidebar-toggle { position: relative; }
        .xb-assistant-sidebar-toggle.has-changes::after {
            content: '';
            position: absolute;
            top: 5px;
            right: 5px;
            width: 5px;
            height: 5px;
            border-radius: 50%;
            background: var(--xb-assistant-accent);
        }
        .xb-assistant-chrome-button,
        .xb-assistant-toolbar .xb-assistant-chrome-button {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 auto;
            width: 36px;
            min-width: 36px;
            height: 36px;
            min-height: 36px;
            padding: 0;
            border-radius: 50%;
            border: 1px solid var(--xb-assistant-border);
            background: transparent;
            color: var(--xb-assistant-text-soft);
            box-shadow: none;
            cursor: pointer;
        }
        .xb-assistant-chrome-button:hover:not(:disabled),
        .xb-assistant-toolbar .xb-assistant-chrome-button:hover:not(:disabled) {
            background: var(--xb-assistant-surface-muted);
            color: var(--xb-assistant-text);
            transform: none;
        }
        .xb-assistant-chrome-button svg {
            flex: none;
            width: var(--xb-assistant-chrome-icon-size, 18px);
            height: var(--xb-assistant-chrome-icon-size, 18px);
            fill: none;
            stroke: currentColor;
            stroke-width: 1.6;
            stroke-linecap: round;
            stroke-linejoin: round;
        }
        :is(.xb-assistant-topbar, #xb-assistant-settings-entry, .xb-assistant-toolbar-cluster, .xb-assistant-mobile-actions) > .xb-assistant-chrome-button {
            --xb-assistant-chrome-icon-size: ${ASSISTANT_ACTION_ICON_SIZE}px;
            border: 0;
            border-radius: 8px;
        }
        .xb-assistant-chrome-button:focus-visible,
        .xb-assistant-context summary:focus-visible {
            outline: 2px solid var(--xb-assistant-accent);
            outline-offset: 3px;
        }
        .xb-assistant-context { flex: none; margin-inline-start: auto; }
        .xb-assistant-context summary {
            display: grid;
            place-items: center;
            position: relative;
            width: 36px;
            height: 36px;
            cursor: pointer;
            border-radius: 50%;
            list-style: none;
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-context summary::-webkit-details-marker { display: none; }
        .xb-assistant-context summary:hover { background: var(--xb-assistant-accent-soft); }
        .xb-assistant-context summary > svg { width: 24px; height: 24px; fill: none; stroke-width: 2.5; transform: rotate(-90deg); }
        .xb-assistant-context-track { stroke: var(--xb-assistant-border); }
        .xb-assistant-context-fill { stroke: currentColor; stroke-dasharray: var(--context-fill, 0) 100; }
        .xb-assistant-context summary.is-warning { color: #c47529; }
        .xb-assistant-context-popover {
            position: absolute;
            z-index: 10;
            bottom: calc(100% + 8px);
            right: 0;
            width: min(332px, 100%);
            max-height: var(--xb-assistant-menu-height);
            overflow: auto;
            box-sizing: border-box;
            padding: 14px;
            background: var(--xb-assistant-surface);
            border: 1px solid var(--xb-assistant-border);
            border-radius: 14px;
            box-shadow: 0 10px 32px var(--xb-assistant-shadow);
            font-size: 13px;
        }
        .xb-assistant-context-popover header { display: flex; align-items: center; gap: 8px; }
        .xb-assistant-context-popover header strong { flex: none; }
        #xb-assistant-context-total { margin-left: auto; text-align: right; font-size: 15px; font-variant-numeric: tabular-nums; }
        #xb-assistant-context-policy { margin: 2px 0 0; font-size: 12px; line-height: 1.6; color: var(--xb-assistant-text-soft); }
        .xb-assistant-model-usage {
            width: 100%;
            margin-top: 12px;
            border-top: 1px solid var(--xb-assistant-border);
            padding-top: 8px;
            border-spacing: 0;
            text-align: right;
            font-size: 12px;
            font-variant-numeric: tabular-nums;
            overflow-wrap: anywhere;
        }
        .xb-assistant-model-usage :is(th, td) { padding: 3px 0; }
        .xb-assistant-model-usage th { color: var(--xb-assistant-text-soft); font-weight: normal; text-align: inherit; white-space: nowrap; }
        .xb-assistant-model-usage th:first-child { text-align: left; }
        .xb-assistant-model-usage thead th:first-child { font-size: 13px; font-weight: bold; color: var(--xb-assistant-text); }
        .xb-assistant-model-usage tr > :nth-child(2) { padding-inline: 8px; }
        .xb-assistant-mobile-actions { display: flex; flex-shrink: 0; gap: 4px; }
        .xb-assistant-toolbar .xb-assistant-mobile-settings { display: none; }
        .xb-assistant-chat-wrap {
            position: relative;
            display: flex;
            flex-direction: column;
            min-height: 0;
            min-width: 0;
            height: 100%;
            width: 100%;
            max-width: 100%;
            overflow: hidden;
            box-sizing: border-box;
        }
        .xb-assistant-workspace {
            position: relative;
            display: none;
            min-width: 0;
            min-height: 0;
        }
        .xb-assistant-workspace.is-open {
            display: block;
        }
        .xb-assistant-workspace-resizer {
            position: absolute;
            left: -10px;
            top: 0;
            bottom: 0;
            width: 20px;
            cursor: col-resize;
            z-index: 2;
        }
        .xb-assistant-workspace-panel {
            position: relative;
            height: 100%;
            min-height: 0;
            background: var(--xb-assistant-surface);
            border-left: 1px solid var(--xb-assistant-border);
            overflow: hidden;
            user-select: none;
        }
        .xb-assistant-workspace-backdrop {
            display: none;
        }
        .xb-assistant-workspace-action {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            flex: 0 0 auto;
            width: 28px;
            height: 28px;
            padding: 0;
            border: 0;
            border-radius: 6px;
            background: transparent;
            color: var(--xb-assistant-text-soft);
            cursor: pointer;
        }
        .xb-assistant-workspace-action svg {
            width: 16px;
            height: 16px;
            fill: none;
            stroke: currentColor;
            stroke-width: 1.6;
            stroke-linecap: round;
            stroke-linejoin: round;
        }
        .xb-assistant-workspace-action:hover:not(:disabled) {
            background: var(--xb-assistant-surface-muted);
            color: var(--xb-assistant-text);
        }
        .xb-assistant-workspace-action:focus-visible {
            outline: 2px solid var(--xb-assistant-accent);
            outline-offset: 1px;
        }
        .xb-assistant-workspace-action:disabled {
            opacity: 0.35;
            cursor: default;
        }
        .xb-assistant-workspace-action.is-active {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-workspace-action.has-text {
            width: auto;
            gap: 4px;
            padding: 0 8px 0 6px;
            border: 1px solid var(--xb-assistant-border);
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text);
            font: inherit;
            font-size: 12px;
            white-space: nowrap;
        }
        .xb-assistant-workspace-action[aria-expanded="true"] {
            background: var(--xb-assistant-surface-muted);
            color: var(--xb-assistant-text);
        }
        .xb-assistant-workspace-text-action {
            min-height: 28px;
            padding: 0 10px;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 6px;
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text);
            cursor: pointer;
            font: inherit;
            font-size: 12px;
            white-space: nowrap;
        }
        .xb-assistant-workspace-text-action:hover:not(:disabled) { background: var(--xb-assistant-surface-muted); }
        .xb-assistant-workspace-text-action:focus-visible { outline: 2px solid var(--xb-assistant-accent); outline-offset: 1px; }
        .xb-assistant-workspace-text-action:disabled { opacity: 0.45; cursor: default; }
        .xb-assistant-workspace-text-action[aria-pressed="true"] {
            border-color: var(--xb-assistant-accent);
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-workspace-text-action.is-primary {
            border-color: var(--xb-assistant-accent);
            background: var(--xb-assistant-accent);
            color: #fff;
            font-weight: 600;
        }
        .xb-assistant-workspace-text-action.is-primary:hover:not(:disabled) { background: var(--xb-assistant-accent-strong); }
        .xb-assistant-workspace-segmented {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 2px;
            padding: 2px;
            border-radius: 8px;
            background: var(--xb-assistant-surface-muted);
        }
        .xb-assistant-workspace-segmented .xb-assistant-workspace-text-action {
            border-color: transparent;
            background: transparent;
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-workspace-segmented .xb-assistant-workspace-text-action[aria-selected="true"] {
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text);
            font-weight: 600;
            box-shadow: 0 1px 2px var(--xb-assistant-shadow);
        }
        .xb-assistant-workspace-filter-note {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 4px 4px 4px 8px;
            border-radius: 6px;
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
            font-size: 12px;
        }
        .xb-assistant-workspace-menu {
            position: fixed;
            z-index: 1000;
            display: grid;
            gap: 2px;
            min-width: 180px;
            max-width: min(280px, calc(100vw - 16px));
            padding: 4px;
            box-sizing: border-box;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 10px;
            background: var(--xb-assistant-surface);
            box-shadow: 0 12px 32px var(--xb-assistant-shadow);
            font-family: "Noto Sans SC", "Microsoft YaHei", sans-serif;
        }
        .xb-assistant-workspace-menu-item {
            display: grid;
            gap: 2px;
            width: 100%;
            min-height: 34px;
            padding: 6px 10px;
            border: 0;
            border-radius: 6px;
            background: transparent;
            color: var(--xb-assistant-text);
            cursor: pointer;
            font: inherit;
            font-size: 13px;
            text-align: left;
        }
        .xb-assistant-workspace-menu-item small { color: var(--xb-assistant-text-muted); font-size: 11px; }
        .xb-assistant-workspace-menu-item:hover:not(:disabled),
        .xb-assistant-workspace-menu-item:focus-visible { background: var(--xb-assistant-surface-muted); outline: none; }
        .xb-assistant-workspace-menu-item:disabled { opacity: 0.4; cursor: default; }
        .xb-assistant-workspace-menu-item.is-danger { color: #b23b2a; }
        .xb-assistant-workspace-panel > .xb-assistant-workspace-viewer { height: 100%; }
        .xb-assistant-workspace-nav {
            display: flex;
            flex-direction: column;
            min-width: 0;
            min-height: 0;
        }
        .xb-assistant-workspace-filters {
            display: grid;
            flex: 0 0 auto;
            gap: 8px;
            padding: 8px;
        }

        .xb-assistant-workspace-search-row {
            display: flex;
            align-items: center;
            gap: 4px;
        }
        .xb-assistant-workspace-search {
            width: 100%;
            min-width: 0;
            height: 30px;
            box-sizing: border-box;
            border: 1px solid transparent;
            border-radius: 6px;
            padding: 4px 8px;
            font: inherit;
            font-size: 12px;
            background: var(--xb-assistant-surface);
            color: var(--xb-assistant-text);
        }
        .xb-assistant-workspace-search:focus {
            outline: none;
            border-color: var(--xb-assistant-accent);
        }

        .xb-assistant-workspace-tree {
            flex: 1 1 auto;
            min-height: 0;
            overflow: auto;
            padding: 8px 8px 14px;
        }
        .xb-assistant-workspace-tree-row {
            position: relative;
            display: flex;
            align-items: center;
            margin-top: 2px;
        }
        .xb-assistant-workspace-row-menu {
            position: absolute;
            right: 2px;
            opacity: 0;
        }
        .xb-assistant-workspace-tree-row:hover .xb-assistant-workspace-row-menu,
        .xb-assistant-workspace-tree-row.is-selected .xb-assistant-workspace-row-menu,
        .xb-assistant-workspace-row-menu:focus-visible,
        .xb-assistant-workspace-row-menu[aria-expanded="true"] { opacity: 1; }
        @media (hover: none) {
            .xb-assistant-workspace-row-menu { opacity: 1; }
        }
        .xb-assistant-workspace-tree-row:has(.xb-assistant-workspace-row-menu) .xb-assistant-workspace-tree-button { padding-right: 34px; }
        .xb-assistant-workspace-tree-button {
            display: inline-flex;
            align-items: center;
            gap: 8px;
            width: 100%;
            min-height: 32px;
            padding: 0 10px;
            border: none;
            border-radius: 10px;
            background: transparent;
            color: var(--xb-assistant-text);
            cursor: pointer;
            font: inherit;
            font-size: 12px;
            text-align: left;
        }
        .xb-assistant-workspace-tree-row.is-selected .xb-assistant-workspace-tree-button {
            background: var(--xb-assistant-border);
            color: var(--xb-assistant-accent-strong);
            font-weight: 700;
        }
        .xb-assistant-workspace-tree-button:hover {
            background: var(--xb-assistant-accent-soft);
        }
        .xb-assistant-workspace-tree-caret {
            width: 12px;
            color: var(--xb-assistant-text-muted);
            flex: 0 0 12px;
        }
        .xb-assistant-workspace-tree-label {
            min-width: 0;
            flex: 1 1 auto;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .xb-assistant-workspace-tree-badge {
            color: #c96b33;
            font-size: 12px;
            flex: 0 0 auto;
        }
        .xb-assistant-workspace-tree-empty,
        .xb-assistant-workspace-empty {
            display: grid;
            gap: 8px;
            place-items: center;
            padding: 28px;
            color: var(--xb-assistant-text-muted);
            text-align: center;
            line-height: 1.6;
        }
        .xb-assistant-workspace-empty strong {
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-workspace-viewer {
            display: grid;
            grid-template-rows: auto minmax(0, 1fr);
            min-width: 0;
            min-height: 0;
            background: var(--xb-assistant-surface);
        }
        .xb-assistant-workspace-viewer.has-save-notice {
            grid-template-rows: auto auto minmax(0, 1fr);
        }
        .xb-assistant-workspace-viewer-header {
            display: grid;
            gap: 6px;
            padding: 8px 10px;
            border-bottom: 1px solid var(--xb-assistant-border);
            background: var(--xb-assistant-surface);
        }
        .xb-assistant-workspace-viewer-info {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
            min-height: 24px;
        }
        .xb-assistant-workspace-viewer-info strong {
            flex: 0 1 auto;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
            color: var(--xb-assistant-text);
            font-size: 12px;
            font-weight: 500;
        }
        .xb-assistant-workspace-viewer-info > :is([data-action="file-menu"], [data-action="close"]:only-child) { margin-left: auto; }
        .xb-assistant-workspace-modified-indicator {
            flex: 0 0 5px;
            width: 5px;
            height: 5px;
            border-radius: 50%;
            background: var(--xb-assistant-accent);
        }
        .xb-assistant-workspace-viewer-actions {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 6px 10px;
        }

        .xb-assistant-workspace-code-wrap {
            min-width: 0;
            min-height: 0;
            overflow: auto;
            padding: 0 0 16px;
        }
        [data-workspace-html-preview] { isolation: isolate; min-width: 0; min-height: 0; background: white; }
        [data-workspace-html-preview] > iframe { display: block; width: 100%; height: 100%; border: 0; }
        #xb-page-capture:not(:empty) { position: fixed; right: 10px; top: 48px; z-index: 130; max-width: min(26rem, calc(100% - 20px)); display: flex; align-items: center; flex-wrap: wrap; gap: 6px; padding: 6px 10px; border: 1px solid var(--xb-assistant-border); border-radius: 8px; background: var(--xb-assistant-surface); color: var(--xb-assistant-text); font-size: 12px; }
        #xb-page-capture:empty { display: none; }
        .xb-assistant-workspace-image-preview {
            display: grid;
            place-items: center;
            min-width: 0;
            min-height: 0;
            overflow: auto;
            padding: 16px;
            color: var(--xb-assistant-text);
        }
        .xb-assistant-workspace-image-preview img:not([hidden]) {
            display: block;
            width: 100%;
            height: 100%;
            min-width: 0;
            min-height: 0;
            object-fit: contain;
        }
        .xb-assistant-workspace-code {
            min-width: max-content;
            padding: 8px 0 0;
            font-family: "Cascadia Code", "Consolas", monospace;
            font-size: 12px;
            line-height: 1.6;
        }
        .xb-assistant-workspace-editor {
            width: 100%;
            min-width: max-content;
            min-height: 100%;
            background: transparent;
        }
        .xb-assistant-workspace-editor .cm-editor {
            min-height: 100%;
        }
        .xb-assistant-workspace-editor .cm-scroller {
            min-height: 100%;
        }
        .xb-assistant-workspace-code-row {
            display: grid;
            grid-template-columns: 56px 20px minmax(0, 1fr);
            align-items: start;
            gap: 0;
        }
        .xb-assistant-workspace-code.mode-diff .xb-assistant-workspace-code-row,
        .xb-assistant-workspace-code-row.mode-diff {
            grid-template-columns: 56px 56px 20px minmax(0, 1fr);
        }
        .xb-assistant-workspace-code-num,
        .xb-assistant-workspace-code-marker {
            padding: 0 10px;
            color: var(--xb-assistant-text-muted);
            user-select: none;
            text-align: right;
        }
        .xb-assistant-workspace-code-marker {
            text-align: center;
        }
        .xb-assistant-workspace-code-text {
            padding: 0 14px 0 0;
            white-space: pre;
            color: var(--xb-assistant-text);
            user-select: text;
        }
        .xb-assistant-workspace-code-marker.add,
        .xb-assistant-workspace-code-row .xb-assistant-workspace-code-marker.add {
            color: #1f7a4b;
        }
        .xb-assistant-workspace-code-marker.remove {
            color: #b54a3d;
        }
        .xb-assistant-workspace-code-row.kind-add {
            background: rgba(63, 185, 80, 0.08);
        }
        .xb-assistant-workspace-code-row.kind-remove {
            background: rgba(248, 81, 73, 0.08);
        }
        .xb-assistant-chat {
            flex: 1 1 auto;
            height: 100%;
            box-sizing: border-box;
            min-height: 0;
            overflow: auto;
            overflow-x: hidden;
            padding: 24px max(24px, calc((100% - var(--xb-assistant-chat-width)) / 2)) 20px;
            width: 100%;
            min-width: 0;
            max-width: 100%;
            overscroll-behavior: contain;
        }
        .xb-assistant-chat-content {
            display: grid;
            grid-template-columns: minmax(0, 1fr);
            gap: 14px;
            justify-items: start;
            grid-auto-rows: max-content;
        }
        .xb-assistant-retry-status:not(:empty) {
            flex: none;
            padding: 0 max(24px, calc((100% - var(--xb-assistant-chat-width)) / 2)) 8px;
            color: var(--xb-assistant-text-muted);
            font-size: 13px;
            line-height: 1.5;
        }
        .xb-assistant-scroll-helpers {
            position: absolute;
            top: 12%;
            right: 10px;
            bottom: 12%;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            pointer-events: none;
            opacity: 0;
            transition: opacity 0.25s ease;
        }
        .xb-assistant-scroll-helpers.active {
            opacity: 1;
        }
        .xb-assistant-scroll-btn {
            width: 32px;
            height: 32px;
            border: none;
            border-radius: 999px;
            background: var(--xb-assistant-surface-soft);
            color: var(--xb-assistant-accent-strong);
            cursor: pointer;
            pointer-events: none;
            opacity: 0;
            transform: scale(0.8) translateX(8px);
            transition: all 0.2s ease;
            box-shadow: 0 8px 20px var(--xb-assistant-accent-soft);
            font: inherit;
            font-size: 12px;
            font-weight: 700;
        }
        .xb-assistant-scroll-btn.visible {
            opacity: 1;
            pointer-events: auto;
            transform: scale(1) translateX(0);
        }
        .xb-assistant-scroll-btn:hover {
            background: rgba(255, 255, 255, 0.98);
            transform: scale(1.08) translateX(0);
        }
        .xb-assistant-scroll-btn:active {
            transform: scale(0.96) translateX(0);
        }
        .xb-assistant-approval-slot {
            position: fixed;
            inset: 0;
            z-index: 80;
            display: grid;
            align-items: center;
            justify-items: center;
            padding: max(18px, env(safe-area-inset-top)) max(18px, env(safe-area-inset-right)) max(18px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
            box-sizing: border-box;
            background: rgba(15, 23, 35, 0.36);
            backdrop-filter: blur(8px);
        }
        .xb-assistant-approval-slot:empty {
            display: none;
        }
        .xb-assistant-empty {
            align-self: center;
            justify-self: center;
            max-width: 720px;
            padding: 24px 28px;
        }
        .xb-assistant-empty h2 { margin: 0 0 10px; font-size: 24px; }
        .xb-assistant-empty p { margin: 0; color: var(--xb-assistant-text-soft); line-height: 1.7; }
        .xb-assistant-empty p + p { margin-top: 8px; }
        .xb-assistant-compaction {
            min-width: 0;
            padding: 4px;
            font-size: 13px;
            line-height: 1.5;
            color: var(--xb-assistant-text);
            overflow-wrap: anywhere;
        }
        .xb-assistant-compaction > summary { cursor: pointer; width: fit-content; }
        .xb-assistant-compaction > .xb-assistant-plan-history {
            margin: 6px 0 0 1em;
            padding: 8px 10px;
            border-radius: 10px;
            background: var(--xb-assistant-surface-soft);
        }
        .xb-assistant-compaction > div { margin: 6px 0 0 1em; white-space: pre-wrap; }
        .xb-assistant-history-gate {
            align-self: center;
            border: 0;
            background: none;
            font-family: inherit;
            cursor: pointer;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
            line-height: 1;
            padding: 4px 0;
        }
        .xb-assistant-bubble {
            width: 100%;
            max-width: 100%;
            min-width: 0;
            box-sizing: border-box;
            border-radius: 18px;
            padding: 10px 12px;
            box-shadow: none;
            align-self: start;
            overflow-wrap: anywhere;
        }
        .xb-assistant-bubble.role-user {
            justify-self: end;
            width: fit-content;
            max-width: min(78%, 720px);
            padding: 12px 15px;
            border-radius: 18px 18px 6px 18px;
            background: var(--xb-assistant-surface-muted);
            color: var(--xb-assistant-text);
        }
        .xb-assistant-run-notice {
            display: flex;
            align-items: baseline;
            gap: 12px;
            min-width: 0;
            padding: 4px;
            color: var(--xb-assistant-text-muted);
            font-size: 13px;
            line-height: 1.5;
        }
        .xb-assistant-run-notice details { min-width: 0; }
        .xb-assistant-run-notice summary { cursor: pointer; }
        .xb-assistant-run-notice span { white-space: pre-wrap; overflow-wrap: anywhere; }
        .xb-assistant-continue {
            flex: none;
            padding: 4px 8px;
            border: 1px solid currentColor;
            border-radius: 8px;
            background: transparent;
            color: var(--xb-assistant-accent);
            font: inherit;
            cursor: pointer;
        }
        .xb-assistant-continue:disabled { opacity: .5; cursor: default; }
        .xb-assistant-bubble.role-assistant {
            width: 100%;
            background: transparent;
            padding-inline: 4px;
        }
        .xb-assistant-message-actions {
            display: flex;
            flex-wrap: wrap;
            gap: 4px;
            margin-top: 8px;
        }
        .xb-assistant-message-actions[hidden] { display: none; }
        .xb-assistant-bubble.has-message-actions { cursor: pointer; }
        .xb-assistant-bubble.has-message-actions:focus-visible,
        .xb-assistant-message-action:focus-visible {
            outline: 2px solid var(--xb-assistant-accent);
            outline-offset: 2px;
        }
        .xb-assistant-message-action {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            min-height: 32px;
            padding: 6px 8px;
            border: none;
            border-radius: 8px;
            background: transparent;
            color: var(--xb-assistant-text-soft);
            font: inherit;
            font-size: 12px;
            line-height: 1.1;
            cursor: pointer;
            transition: background 0.16s ease, color 0.16s ease;
        }
        .xb-assistant-message-action:hover:not(:disabled) {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-chat.is-busy .xb-assistant-message-action:not([data-message-action="cancel-edit"]) {
            opacity: 0.5;
            cursor: not-allowed;
            pointer-events: none;
        }
        .xb-assistant-message-action:disabled {
            opacity: 0.5;
            cursor: not-allowed;
        }
        .xb-assistant-message-editor-wrap {
            min-width: 0;
        }
        .xb-assistant-chat .xb-assistant-bubble.is-editing {
            width: 100%;
            max-width: 100%;
            justify-self: stretch;
        }
        .xb-assistant-bubble.is-editing .xb-assistant-message-actions {
            justify-content: flex-end;
            gap: 8px;
        }
        .xb-assistant-bubble.is-editing .xb-assistant-message-action {
            min-height: 40px;
            padding: 8px 16px;
            font-size: 14px;
        }
        .xb-assistant-bubble.is-editing [data-message-action="save-edit"] {
            background: var(--xb-assistant-accent-strong);
            color: var(--xb-assistant-surface);
        }
        .xb-assistant-message-editor {
            display: block;
            width: 100%;
            height: clamp(240px, 42vh, 480px);
            min-height: 160px;
            max-height: 70vh;
            box-sizing: border-box;
            resize: vertical;
            padding: 12px 14px;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 14px;
            background: var(--xb-assistant-surface-soft);
            color: var(--xb-assistant-text);
            font: inherit;
            line-height: 1.7;
        }
        .xb-assistant-message-editor:focus {
            outline: none;
            border-color: var(--xb-assistant-focus);
            box-shadow: 0 0 0 3px var(--xb-assistant-accent-soft);
        }
        .xb-assistant-content {
            margin: 0;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
            white-space: pre-wrap;
            word-break: break-word;
            font: inherit;
        }
        .xb-assistant-markdown {
            min-width: 0;
            max-width: 100%;
            white-space: normal;
            line-height: 1.7;
            overflow-wrap: anywhere;
        }
        .xb-assistant-markdown > *:first-child { margin-top: 0; }
        .xb-assistant-markdown > *:last-child { margin-bottom: 0; }
        .xb-assistant-markdown p,
        .xb-assistant-markdown ul,
        .xb-assistant-markdown ol,
        .xb-assistant-markdown pre,
        .xb-assistant-markdown blockquote,
        .xb-assistant-markdown table,
        .xb-assistant-markdown h1,
        .xb-assistant-markdown h2,
        .xb-assistant-markdown h3,
        .xb-assistant-markdown h4,
        .xb-assistant-markdown h5,
        .xb-assistant-markdown h6 {
            margin: 0 0 0.8em;
        }
        .xb-assistant-markdown p {
            margin: 0;
        }
        .xb-assistant-markdown p + p {
            margin-top: 0.25em;
        }
        .xb-assistant-markdown h1,
        .xb-assistant-markdown h2,
        .xb-assistant-markdown h3,
        .xb-assistant-markdown h4,
        .xb-assistant-markdown h5,
        .xb-assistant-markdown h6 {
            color: var(--xb-assistant-text);
            font: inherit;
            font-weight: 700;
            line-height: inherit;
        }
        .xb-assistant-markdown code {
            padding: 0.12em 0.38em;
            border-radius: 8px;
            background: var(--xb-assistant-accent-soft);
            font-family: "Cascadia Code", "Consolas", monospace;
            font-size: 0.95em;
        }
        .xb-assistant-markdown pre {
            overflow-x: hidden;
            overflow-y: visible;
            min-width: 0;
            max-width: 100%;
            box-sizing: border-box;
            padding: 12px 14px;
            border-radius: 12px;
            background: var(--xb-assistant-accent-soft);
            white-space: pre-wrap;
            word-wrap: break-word;
            word-break: break-all;
        }
        .xb-assistant-codeblock {
            position: relative;
            min-width: 0;
            max-width: 100%;
        }
        .xb-assistant-codeblock .xb-assistant-code-copy {
            position: absolute;
            top: 8px;
            right: 8px;
            width: 24px;
            height: 24px;
            border: none;
            border-radius: 8px;
            background: var(--xb-assistant-border);
            color: var(--xb-assistant-text-soft);
            cursor: pointer;
            font: 600 12px/1 "Segoe UI Emoji", "Apple Color Emoji", sans-serif;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            opacity: 0.8;
        }
        .xb-assistant-codeblock .xb-assistant-code-copy:hover {
            background: rgb(25 25 23 / 0.22);
            opacity: 1;
        }
        .xb-assistant-codeblock .xb-assistant-code-copy.is-copied {
            background: rgba(61, 132, 93, 0.16);
            color: #2c6d49;
            opacity: 1;
        }
        .xb-assistant-codeblock .xb-assistant-code-copy.is-failed {
            background: rgba(176, 59, 71, 0.14);
            color: #9b2d3a;
            opacity: 1;
        }
        .xb-assistant-codeblock pre {
            padding-top: 34px;
        }
        .xb-markdown-html-block {
            display: grid;
            gap: 10px;
            margin: 0 0 0.8em;
            padding: 12px;
            border: none;
            border-radius: 14px;
            background: var(--xb-assistant-surface-soft);
        }
        .xb-markdown-html-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
        }
        .xb-markdown-html-title {
            display: grid;
            gap: 2px;
            color: var(--xb-assistant-text);
            font-size: 12px;
            font-weight: 700;
        }
        .xb-markdown-html-title span {
            color: var(--xb-assistant-text-muted);
            font-size: 11px;
            font-weight: 500;
        }
        .xb-markdown-html-actions {
            display: inline-flex;
            flex-wrap: wrap;
            gap: 6px;
            justify-content: flex-end;
        }
        .xb-markdown-html-actions button {
            padding: 5px 9px;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 999px;
            background: rgba(255, 255, 255, 0.9);
            color: var(--xb-assistant-text-soft);
            font: 600 12px/1.1 "Microsoft YaHei", sans-serif;
            cursor: pointer;
        }
        .xb-markdown-html-actions button.is-active {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-text);
        }
        .xb-markdown-html-body {
            min-width: 0;
        }
        .xb-markdown-html-code {
            max-height: 320px;
            overflow: auto;
            margin: 0;
            padding: 12px 14px;
            border-radius: 10px;
            background: var(--xb-assistant-accent-soft);
            white-space: pre-wrap;
            word-break: break-all;
            font: 12px/1.55 "Cascadia Code", "Consolas", monospace;
        }
        .xb-markdown-html-preview {
            width: 100%;
            height: 320px;
            box-sizing: border-box;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 10px;
            background: #fff;
        }
        .xb-assistant-markdown pre code {
            padding: 0;
            background: transparent;
        }
        .xb-assistant-markdown blockquote {
            padding-left: 12px;
            border-left: 3px solid rgb(25 25 23 / 0.24);
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-markdown table {
            width: 100%;
            border-collapse: collapse;
            font-size: 0.95em;
        }
        .xb-assistant-markdown th,
        .xb-assistant-markdown td {
            border: 1px solid rgb(25 25 23 / 0.18);
            padding: 6px 10px;
            text-align: left;
            vertical-align: top;
        }
        .xb-assistant-markdown th {
            background: var(--xb-assistant-accent-soft);
            font-weight: 600;
        }
        .xb-assistant-markdown a {
            color: var(--xb-assistant-accent-strong);
            text-decoration: underline;
        }
        .xb-assistant-bubble.role-user .xb-assistant-markdown a,
        .xb-assistant-bubble.role-user .xb-assistant-local-path-link {
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-markdown ul,
        .xb-assistant-markdown ol {
            padding-left: 1.4em;
        }
        .xb-assistant-attachment-gallery {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            margin-top: 12px;
        }
        .xb-assistant-bubble > .xb-assistant-attachment-gallery:first-child { margin-top: 0; }
        .xb-assistant-attachment-notice {
            flex-basis: 100%;
            font-size: 12px;
            line-height: 1.5;
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-local-path-link {
            display: inline;
            border: none;
            padding: 0;
            background: none;
            color: var(--xb-assistant-accent-strong);
            font: inherit;
            text-decoration: underline;
            cursor: pointer;
        }
        .xb-assistant-image-results, .xb-assistant-bubble .xb-assistant-attachment-gallery {
            flex-flow: column; align-items: flex-start; gap: 6px; min-width: 0;
        }
        .xb-assistant-image-results { margin: 0; max-width: 100%; }
        .xb-assistant-bubble .xb-assistant-attachment-notice { flex-basis: auto; }
        .xb-assistant-image-results + .xb-assistant-image-results { margin-top: -8px; }
        .xb-assistant-bubble.role-user .xb-assistant-attachment-gallery { align-items: flex-end; }
        .xb-assistant-bubble.role-user:has(> .xb-assistant-attachment-gallery:first-child) { padding: 0; background: none; }
        .xb-assistant-attachment-card { --image-edge: 260px; position: relative; max-width: min(var(--image-edge), 100%); }
        .xb-assistant-attachment-card[aria-busy] {
            width: 96px; height: 96px; border-radius: 14px; background: var(--xb-assistant-surface-soft);
        }
        .xb-assistant-attachment-card .xb-assistant-image-trigger {
            display: block; max-width: 100%; min-height: 0; padding: 0; border: 0; border-radius: 14px;
            background: transparent; cursor: zoom-in; touch-action: manipulation; -webkit-touch-callout: none;
        }
        .xb-assistant-image-trigger:focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
        .xb-assistant-attachment-image {
            display: block; max-width: 100%; max-height: var(--image-edge);
            width: auto; height: auto; border-radius: inherit; object-fit: contain; user-select: none;
        }
        .xb-assistant-attachment-placeholder {
            display: block;
            color: var(--xb-assistant-text-soft);
            font-size: 13px;
        }
        dialog.xb-assistant-viewer {
            position: fixed; inset: 0; margin: 0; border: 0; padding: 0;
            width: 100%; height: 100%; max-width: none; max-height: none; overflow: hidden;
            background: #000; color: white; overscroll-behavior: contain;
        }
        .xb-assistant-viewer-stage { height: 100%; overflow: hidden; touch-action: none; user-select: none; }
        .xb-assistant-viewer-stage img { display: block; width: 100%; height: 100%; object-fit: contain; pointer-events: none; }
        .xb-assistant-viewer-bar:not([hidden]) {
            position: absolute; inset: 0 0 auto; display: flex; align-items: center;
            padding: max(4px, env(safe-area-inset-top)) 6px 4px; background: rgb(0 0 0 / 48%);
        }
        .xb-assistant-viewer :is(button, a) {
            padding: 0; border: 0; background: transparent; color: inherit; font: inherit; cursor: pointer;
        }
        .xb-assistant-viewer-bar > :not([hidden]) {
            display: grid; place-items: center; width: 46px; height: 46px; border-radius: 50%;
        }
        .xb-assistant-viewer-bar > :first-child { margin-right: auto; }
        .xb-assistant-viewer svg { width: 23px; height: 23px; fill: none; stroke: currentColor; stroke-width: 1.9; stroke-linecap: round; stroke-linejoin: round; }
        .xb-assistant-viewer-menu {
            position: absolute; top: calc(56px + env(safe-area-inset-top)); right: 10px;
            border-radius: 12px; padding: 4px; background: #262626; box-shadow: 0 4px 16px rgb(0 0 0 / 24%);
            max-height: calc(100% - 84px); overflow: auto;
        }
        .xb-assistant-viewer-menu button { display: block; width: 100%; min-height: 44px; padding: 0 16px; text-align: left; font-size: 15px; border-radius: 8px; }
        .xb-assistant-viewer :is(button,a):hover { background: rgb(255 255 255 / 14%); }
        .xb-assistant-viewer output:not(:empty) {
            position: absolute; bottom: 14%; left: 50%; transform: translateX(-50%);
            width: max-content; max-width: 82%; background: #262626; padding: 8px 14px; border-radius: 10px;
            font-size: 14px; pointer-events: none; overflow-wrap: anywhere;
        }
        :root[data-host-desktop="true"] .xb-assistant-viewer-bar { top: auto; bottom: 0; }
        :root[data-host-desktop="true"] .xb-assistant-viewer-menu { top: auto; bottom: 56px; }
        .xb-assistant-delivery-prelude {
            display: flex;
            align-items: center;
            justify-self: stretch;
            gap: 8px;
            margin-inline: 4px;
            color: var(--xb-assistant-text-soft);
            font-size: .75rem;
            line-height: 1.5;
            white-space: nowrap;
        }
        .xb-assistant-delivery-prelude::before {
            content: '';
            flex: 0 0 5px;
            height: 5px;
            border-radius: 50%;
            background: var(--xb-assistant-accent);
        }
        .xb-assistant-delivery-prelude::after {
            content: '';
            flex: 1;
            height: 1px;
            background: linear-gradient(to right, var(--xb-assistant-border), transparent);
        }
        .xb-assistant-process, .xb-assistant-task-plan {
            min-width: 0;
            border-radius: 14px;
            background: var(--xb-assistant-surface-soft);
            font-size: 13px;
        }
        .xb-assistant-process { width: 100%; align-self: start; }
        .xb-assistant-task-plan { margin-bottom: 6px; background: var(--xb-assistant-surface-muted); }
        button.xb-assistant-disclosure {
            width: 100%;
            display: flex;
            align-items: center;
            gap: 9px;
            min-height: 44px;
            padding: 7px 13px;
            border: 0;
            border-radius: inherit;
            background: transparent;
            color: var(--xb-assistant-text-soft);
            font: inherit;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            text-align: start;
            cursor: pointer;
        }
        .xb-assistant-disclosure > :nth-child(2) {
            flex: 1;
            overflow: hidden;
            white-space: nowrap;
            text-overflow: ellipsis;
        }
        .xb-assistant-disclosure:hover { background: var(--xb-assistant-accent-soft); }
        .xb-assistant-disclosure:focus-visible, .xb-assistant-plan-history summary:focus-visible {
            outline: 2px solid var(--xb-assistant-focus);
            outline-offset: -2px;
        }
        button.xb-assistant-plan-toggle { color: var(--xb-assistant-text); }
        .xb-assistant-disclosure > [data-icon], .xb-assistant-operation-dot, .xb-assistant-plan-body [data-kind="item"] > :first-child {
            display: grid;
            place-items: center;
            flex: none;
            width: 18px;
            height: 18px;
        }
        :is(.xb-assistant-disclosure, .xb-assistant-operation-dot, .xb-assistant-plan-body) svg {
            display: block; width: 100%; height: 100%;
            fill: none; stroke: currentColor; stroke-width: 1.85; stroke-linejoin: round; stroke-linecap: round;
        }
        .xb-assistant-disclosure [data-icon="chevronDown"] { transition: transform .2s ease; }
        .xb-assistant-disclosure[aria-expanded="true"] [data-icon="chevronDown"] { transform: rotate(180deg); }
        .xb-assistant-disclosure-panel { display: grid; grid-template-rows: 0fr; transition: grid-template-rows .2s ease; }
        .xb-assistant-disclosure[aria-expanded="true"] + .xb-assistant-disclosure-panel { grid-template-rows: 1fr; }
        .xb-assistant-disclosure-panel > div { min-height: 0; overflow: hidden; }
        .xb-assistant-process-body { padding-inline: 13px; }
        .xb-assistant-process-body::before {
            content: ''; display: block; height: 1px; background: var(--xb-assistant-border);
        }
        .xb-assistant-process-text, .xb-assistant-process-body > .xb-assistant-thought-details {
            position: relative; padding: 6px 0 6px 27px; line-height: 1.7; margin: 0;
        }
        .xb-assistant-operation {
            position: relative;
            display: grid;
            grid-template-columns: 18px minmax(0, 1fr) auto;
            align-items: start;
            gap: 0 9px;
            padding-block: 10px;
            line-height: 20px;
            color: var(--xb-assistant-text);
        }
        .xb-assistant-process-body > :not(:first-child)::before,
        .xb-assistant-process-body > :not(:last-child)::after {
            content: ''; position: absolute; left: 8.5px; width: 1px;
            background: color-mix(in srgb, var(--xb-assistant-text-soft) 30%, transparent);
            pointer-events: none;
        }
        .xb-assistant-process-body > :not(:first-child)::before { top: 0; bottom: 50%; }
        .xb-assistant-process-body > :not(:last-child)::after { top: 50%; bottom: 0; }
        .xb-assistant-process-body > .xb-assistant-operation:not(:first-child)::before { bottom: auto; height: 9px; }
        .xb-assistant-process-body > .xb-assistant-operation:not(:last-child)::after { top: 31px; }
        .xb-assistant-operation-dot { margin-top: 1px; color: var(--xb-assistant-text-muted); }
        .xb-assistant-operation-label { min-width: 0; overflow-wrap: anywhere; }
        .xb-assistant-operation-label:not(:has(details)) { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .xb-assistant-operation-status { font-size: 12px; color: var(--xb-assistant-text-muted); }
        .xb-assistant-operation[data-status="succeeded"] .xb-assistant-operation-status {
            position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%);
        }
        .xb-assistant-operation-note { grid-column: 2 / -1; overflow-wrap: anywhere; font: inherit; color: var(--xb-assistant-text-soft); }
        :is(.xb-assistant-disclosure, .xb-assistant-operation, .xb-assistant-plan-body) [data-icon="check"]:first-child { color: #22745e; }
        :is(.xb-assistant-disclosure, .xb-assistant-operation) [data-icon="warning"],
        .xb-assistant-operation[data-status="failed"] .xb-assistant-operation-status { color: #ad4037; }
        :is(.xb-assistant-disclosure, .xb-assistant-operation) :is([data-icon="unknown"], [data-icon="hourglass"], [data-icon="shield"]) { color: #906312; }
        .xb-assistant-operation-actions:not([hidden]) { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 13px 10px; }
        .xb-assistant-operation-actions button { font: inherit; color: var(--xb-assistant-text); background: var(--xb-assistant-surface); border: 1px solid var(--xb-assistant-border); border-radius: 8px; padding: 7px 10px; cursor: pointer; }
        .xb-assistant-operation-actions button:disabled { opacity: .65; cursor: default; }
        .xb-assistant-operation-actions button:focus-visible { outline: 2px solid var(--xb-assistant-accent); outline-offset: 2px; }
        .xb-assistant-task-plan .xb-assistant-plan-body {
            max-height: min(27dvh, 13rem); overflow: auto; overscroll-behavior: contain; padding-inline: 13px;
        }
        .xb-assistant-plan-body { line-height: 1.55; overflow-wrap: anywhere; }
        .xb-assistant-plan-body > div { padding-block: 2px; }
        .xb-assistant-plan-body > :last-child { padding-bottom: 10px; }
        .xb-assistant-plan-body [data-kind="heading"] { font-weight: 600; margin-top: 5px; }
        .xb-assistant-plan-body [data-kind="item"] { display: flex; gap: 7px; align-items: start; }
        .xb-assistant-plan-body [data-kind="item"] > :first-child { margin-top: 1px; }
        .xb-assistant-plan-body [data-icon="circle"] { color: var(--xb-assistant-text-muted); }
        .xb-assistant-plan-history summary { cursor: pointer; }
        .xb-assistant-plan-history:not([open]) summary { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        @keyframes xb-assistant-renew { to { transform: rotate(360deg); } }
        @keyframes xb-assistant-connect { from { transform: scaleY(0); } }
        @keyframes xb-assistant-arrive { from { opacity: 0; transform: translateY(-3px); } }
        @media (prefers-reduced-motion: no-preference) {
            :is(.xb-assistant-disclosure, .xb-assistant-operation-dot)[data-icon="renew"] svg,
            .xb-assistant-disclosure [data-icon="renew"] svg { animation: xb-assistant-renew 3.2s linear infinite; }
            .xb-assistant-operation.is-new::before { transform-origin: top; animation: xb-assistant-connect .15s ease-out; }
            .xb-assistant-operation.is-new > :not(.xb-assistant-operation-status) { animation: xb-assistant-arrive .18s ease-out; }
        }
        @media (prefers-reduced-motion: reduce) {
            .xb-assistant-disclosure-panel, .xb-assistant-disclosure [data-icon="chevronDown"] { transition: none; }
        }
        .xb-assistant-approval {
            display: grid;
            grid-template-rows: auto minmax(0, 1fr) auto auto;
            gap: 10px;
            width: min(860px, 100%);
            max-height: calc(100vh - 36px);
            max-height: min(760px, calc(100dvh - 36px));
            min-height: 0;
            padding: 16px;
            border-radius: 20px;
            background: var(--xb-assistant-surface);
            border: none;
            box-shadow: 0 28px 80px rgb(25 25 23 / 0.24);
            box-sizing: border-box;
            overflow: hidden;
        }
        .xb-assistant-approval-title {
            margin: 0;
            color: var(--xb-assistant-accent-strong);
            font-size: 12px;
            font-weight: 700;
            letter-spacing: 0.02em;
        }
        .xb-assistant-approval-command {
            min-height: 96px;
            max-height: none;
            margin: 0;
            padding: 12px;
            border-radius: 12px;
            background: var(--xb-assistant-surface-soft);
            border: none;
            overflow: auto;
            overscroll-behavior: contain;
            -webkit-overflow-scrolling: touch;
        }
        .xb-assistant-approval-note {
            color: var(--xb-assistant-text-soft);
            font-size: 13px;
            line-height: 1.6;
        }
        .xb-assistant-approval-actions {
            display: flex;
            gap: 8px;
            margin: 2px -16px -16px;
            padding: 12px 16px 16px;
            flex-wrap: wrap;
            background: linear-gradient(180deg, rgba(255, 255, 255, 0.72), var(--xb-assistant-surface) 36%);
            border-top: none;
        }
        .xb-assistant-approval-button {
            border: none;
            border-radius: 999px;
            min-height: 36px;
            padding: 0 14px;
            background: var(--xb-assistant-accent-strong);
            color: #fff;
            cursor: pointer;
            font: inherit;
            font-size: 13px;
            font-weight: 600;
        }
        .xb-assistant-approval-button.secondary {
            background: rgba(255, 255, 255, 0.92);
            color: var(--xb-assistant-accent-strong);
            box-shadow: inset 0 0 0 1px var(--xb-assistant-border);
        }
        .xb-assistant-thought-details summary {
            cursor: pointer;
            color: var(--xb-assistant-text-soft);
            font-size: 13px;
            list-style: none;
        }
        .xb-assistant-thought-details summary::marker,
        .xb-assistant-thought-details summary::-webkit-details-marker {
            display: none;
        }
        .xb-assistant-thought-details summary::after {
            content: '（默认折叠）';
            margin-left: 6px;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
        }
        .xb-assistant-thought-details[open] summary::after {
            content: '（点击收起）';
        }

        .xb-assistant-thought-block + .xb-assistant-thought-block {
            margin-top: 12px;
        }
        .xb-assistant-thought-label {
            margin-top: 10px;
            margin-bottom: 8px;
            color: var(--xb-assistant-text-muted);
            font-size: 12px;
        }
        .xb-assistant-thought-content {
            margin-top: 0;
            padding: 12px;
            border-radius: 12px;
            background: var(--xb-assistant-surface-soft);
            border: none;
            line-height: 1.65;
        }
        .xb-assistant-compose {
            --xb-assistant-compose-size: 40px;
            display: grid;
            margin-top: 2px;
            background: var(--xb-assistant-surface);
            border-radius: 0;
            padding: 0 24px 16px;
            box-shadow: none;
            width: 100%;
            max-width: calc(var(--xb-assistant-chat-width) + 48px);
            margin-inline: auto;
            box-sizing: border-box;
            min-height: 0;
            overflow: visible;
        }
        .xb-assistant-compose-row {
            display: grid;
            gap: 2px;
            min-width: 0;
            border: 1px solid var(--xb-assistant-border);
            border-radius: 20px;
            background: var(--xb-assistant-surface);
            box-shadow: 0 2px 10px rgb(25 25 23 / 5%);
            padding: 8px;
        }
        .xb-assistant-compose-row:focus-within {
            border-color: var(--xb-assistant-focus);
        }
        .xb-assistant-compose-controls {
            --xb-assistant-menu-height: calc(100dvh - ${ASSISTANT_HEADER_HEIGHT + 48}px - var(--xb-assistant-compose-size));
            position: relative;
            display: flex;
            align-items: center;
            gap: 2px;
            min-width: 0;
        }
        .xb-assistant-compose .xb-assistant-compose-control {
            display: flex;
            align-items: center;
            justify-content: center;
            gap: 4px;
            box-sizing: border-box;
            height: var(--xb-assistant-compose-size);
            min-height: var(--xb-assistant-compose-size);
            padding: 0;
            width: var(--xb-assistant-compose-size);
            border: 0;
            border-radius: 10px;
            box-shadow: none;
            color: var(--xb-assistant-text-soft);
            background: transparent;
            font: inherit;
            font-size: 13px;
            line-height: 1.5;
            white-space: nowrap;
            cursor: pointer;
        }
        .xb-assistant-compose .xb-assistant-compose-control:hover:not(:disabled),
        .xb-assistant-compose .xb-assistant-compose-control[aria-expanded="true"] {
            background: var(--xb-assistant-accent-soft);
            color: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-compose :is(button, select):focus-visible {
            outline: 2px solid var(--xb-assistant-accent);
            outline-offset: -2px;
        }
        .xb-assistant-compose-permission {
            position: relative; flex: none; display: grid; place-items: center;
            width: var(--xb-assistant-compose-size); height: var(--xb-assistant-compose-size);
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-compose-permission span, .xb-assistant-model-picker > button::before {
            grid-area: 1/1; width: 32px; height: 32px; display: grid; place-items: center;
            border-radius: 50%; background: var(--xb-assistant-surface-muted);
        }
        .xb-assistant-compose-permission:has(option[value="full"]:checked) span {
            color: var(--xb-assistant-accent-strong); background: var(--xb-assistant-accent-soft);
        }
        .xb-assistant-compose-permission:has(select:focus-visible) span {
            outline: 2px solid var(--xb-assistant-accent); outline-offset: 2px;
        }
        .xb-assistant-compose-permission select { position: absolute; inset: 0; opacity: 0; }
        .xb-assistant-compose-permission:hover span { background: var(--xb-assistant-accent-soft); }
        .xb-assistant-compose .xb-assistant-compose-permission option {
            color: var(--xb-assistant-text);
            background: var(--xb-assistant-surface);
        }
        .xb-assistant-compose svg {
            display: block;
            flex: none;
            width: 17px;
            height: 17px;
            fill: none;
            stroke: currentColor;
            stroke-width: 1.8;
            stroke-linecap: round;
            stroke-linejoin: round;
        }
        .xb-assistant-compose-controls :is(.xb-assistant-compose-permission, .xb-assistant-model-picker > button, #xb-assistant-compose-menu-toggle, #xb-assistant-send) svg {
            width: ${ASSISTANT_ACTION_ICON_SIZE}px; height: ${ASSISTANT_ACTION_ICON_SIZE}px;
        }
        .xb-assistant-context summary { width: var(--xb-assistant-compose-size); height: var(--xb-assistant-compose-size); }
        @media (pointer: coarse) {
            .xb-assistant-compose { --xb-assistant-compose-size: 44px; }
        }
        .xb-assistant-compose-main {
            min-width: 0;
            max-width: 100%;
            overflow: visible;
        }
        .xb-assistant-draft-gallery {
            gap: 8px;
            margin: 4px 8px 0;
            min-width: 0;
        }
        .xb-assistant-text-drafts:not([hidden]) {
            display: flex; gap: 6px; min-width: 0; overflow-x: auto; padding: 2px;
        }
        .xb-assistant-text-drafts > div {
            display: flex; align-items: center; flex: 0 0 auto; min-width: 0; max-width: 100%;
            box-sizing: border-box; background: var(--xb-assistant-surface-soft);
            border: 1px solid var(--xb-assistant-border); border-radius: 12px;
        }
        .xb-assistant-compose .xb-assistant-text-drafts button, .xb-assistant-text-preview button {
            background: transparent; border: none; color: var(--xb-assistant-text-soft);
            display: grid; place-items: center; flex-shrink: 0; min-height: 40px; min-width: 38px;
            font: inherit; font-size: 12px; padding: 4px 6px; cursor: pointer; border-radius: 10px;
        }
        .xb-assistant-compose .xb-assistant-text-drafts button:first-child {
            flex-shrink: 1; min-width: 0; grid-template-columns: 24px minmax(0,1fr);
            gap: 2px 6px; justify-items: start; padding: 7px; color: var(--xb-assistant-text);
        }
        .xb-assistant-text-drafts span { max-width: 100%; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
        .xb-assistant-text-drafts small { color: var(--xb-assistant-text-soft); font-size: 11px; }
        .xb-assistant-text-drafts svg, .xb-assistant-text-preview svg {
            display: block; width: 17px; height: 17px; stroke: currentColor; fill: none; stroke-width: 1.7;
            stroke-linecap: round; stroke-linejoin: round;
        }
        .xb-assistant-text-drafts button:first-child svg { grid-row: 1 / 3; width: 22px; height: 22px; }
        .xb-assistant-compose .xb-assistant-text-drafts button:hover,
        .xb-assistant-text-preview button:hover { background: var(--xb-assistant-accent-soft); }
        .xb-assistant-compose .xb-assistant-text-drafts button:focus-visible { outline-offset: -2px; }
        .xb-assistant-text-preview[open] {
            display: grid; width: min(680px, calc(100% - 24px)); padding: 12px 16px 16px;
            grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px;
        }
        .xb-assistant-text-preview pre {
            grid-column: 1 / -1; min-height: 0; max-height: 65dvh; overflow: auto;
            white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; font: inherit; line-height: 1.65;
        }
        .xb-assistant-draft-gallery .xb-assistant-attachment-card {
            width: clamp(72px, 30%, 104px);
            max-width: 100%;
            padding: 0;
            background: none;
        }
        .xb-assistant-draft-gallery .xb-assistant-image-trigger { width: 100%; }
        .xb-assistant-draft-gallery .xb-assistant-attachment-image { width: 100%; aspect-ratio: 4 / 3; }
        .xb-assistant-compose .xb-assistant-attachment-remove {
            position: absolute;
            inset-block-start: 0;
            inset-inline-end: 0;
            display: grid;
            place-items: center;
            width: var(--xb-assistant-compose-size);
            height: var(--xb-assistant-compose-size);
            min-height: 0;
            padding: 0;
            color: #fff;
            background: transparent;
        }
        .xb-assistant-attachment-remove::before {
            content: "";
            grid-area: 1 / 1;
            width: 24px;
            height: 24px;
            border-radius: 50%;
            background: rgb(25 25 23 / 78%);
        }
        .xb-assistant-attachment-remove:hover::before {
            background: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-compose .xb-assistant-attachment-remove svg {
            grid-area: 1 / 1;
            position: relative;
            width: 24px;
            height: 24px;
        }
        .xb-assistant-compose-extras {
            display: grid;
            gap: 0;
            min-width: 0;
        }
        .xb-assistant-compose-extras > .xb-assistant-import-progress {
            margin-top: 8px;
        }
        .xb-assistant-compose-more {
            position: relative;
            flex: 0 0 auto;
        }
        .xb-assistant-compose #xb-assistant-compose-menu-toggle,
        .xb-assistant-compose #xb-assistant-send {
            width: var(--xb-assistant-compose-size);
            min-width: var(--xb-assistant-compose-size);
            height: var(--xb-assistant-compose-size);
            min-height: var(--xb-assistant-compose-size);
            padding: 0;
            display: inline-flex;
            align-items: center;
            justify-content: center;
        }
        .xb-assistant-compose #xb-assistant-send {
            position: relative;
            border-radius: 50%;
            background: transparent;
        }
        .xb-assistant-model-picker { position: relative; flex: none; }
        .xb-assistant-compose .xb-assistant-model-picker > button { display: grid; place-items: center; border-radius: 50%; }
        .xb-assistant-model-picker > button::before { content: ""; }
        .xb-assistant-model-picker > button svg { grid-area: 1/1; stroke: none; color: var(--xb-assistant-text); }
        .xb-assistant-compose .xb-assistant-model-picker > button:not(:has(svg)) { color: var(--xb-assistant-text); font-size: 12px; }
        .xb-assistant-model-picker > button:not(:has(svg))::before { display: none; }
        .xb-assistant-model-picker .xb-assistant-compose-menu {
            --thinking-accent: #30497f;
            inset-inline: auto 0;
            width: min(272px, calc(100vw - 84px));
            max-width: none;
            min-width: 0;
            grid-template-columns: minmax(0, 1fr);
            padding: 14px 12px 4px;
            border-radius: 18px;
        }
        .xb-assistant-thinking-title {
            display: flex; align-items: baseline; justify-content: space-between; gap: 8px;
            padding-inline: 4px; font-size: 14px; font-weight: 500;
        }
        .xb-assistant-thinking-title strong { color: var(--thinking-accent); font-size: 15px; }
        .xb-assistant-compose .xb-assistant-model-picker .xb-assistant-compose-menu-item {
            gap: 8px; padding: 4px; font-size: 14px; white-space: nowrap;
            border-top: 1px solid var(--xb-assistant-border); border-radius: 0 0 10px 10px;
        }
        .xb-assistant-model-picker small {
            margin-inline-start: auto; overflow: hidden; text-overflow: ellipsis;
            color: var(--xb-assistant-text-soft); font-size: 13px;
        }
        .xb-assistant-model-picker small + span { font-size: 20px; line-height: 1; color: var(--xb-assistant-text-soft); }
        .xb-assistant-model-picker label:not([hidden]) {
            display: grid; gap: 4px; padding-top: 4px; font-size: 13px;
        }
        .xb-assistant-model-picker input[type=number] { box-sizing: border-box; font-size: 16px; }
        .xb-assistant-model-picker input[type=number]:invalid { border-color: #bd493f; }
        .xb-assistant-thinking-limit {
            margin: 4px 4px 0; color: var(--xb-assistant-text-soft); font-size: 13px; line-height: 1.45;
        }
        .xb-assistant-thinking {
            --thumb: 12px;
            --step: calc(100% / var(--stops));
            --fill: calc(var(--step) * (var(--position) + .5));
            position: relative; display: grid; align-items: center;
        }
        .xb-assistant-thinking::before {
            content: ""; position: absolute; top: 16px; width: 100%; height: 12px; border-radius: 6px;
            background:
                radial-gradient(circle at center, rgb(255 255 255 / 60%) 1.5px, transparent 2.5px)
                    left center / var(--step) 100% repeat-x,
                linear-gradient(to right, var(--thinking-accent) var(--fill), #bec9df var(--fill));
        }
        .xb-assistant-thinking input {
            position: relative; appearance: none; background: transparent; margin: 0;
            justify-self: center; width: calc(100% - var(--step) + var(--thumb)); min-width: 0;
            height: 44px; cursor: pointer; touch-action: pan-y;
        }
        .xb-assistant-thinking input:focus-visible {
            outline: 2px solid var(--xb-assistant-focus); outline-offset: 0; border-radius: 10px;
        }
        .xb-assistant-thinking input::-webkit-slider-thumb { appearance: none; ${THINKING_THUMB} }
        .xb-assistant-thinking input::-moz-range-thumb { ${THINKING_THUMB} }
        .xb-assistant-thinking-ticks {
            display: grid; grid-template-columns: repeat(var(--stops), minmax(0, 1fr)); padding-bottom: 6px;
            color: var(--xb-assistant-text-soft); font-size: 11px; line-height: 1.4; text-align: center;
        }
        :root[data-host-desktop="false"] dialog.xb-model-chooser {
            width: 100%; max-width: none; height: 100dvh; max-height: none; margin: 0;
            border: 0; border-radius: 0;
            padding: max(10px, env(safe-area-inset-top)) max(18px, env(safe-area-inset-right))
                max(10px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
        }
        .xb-assistant-picker-list { max-height: min(45vh, 320px); overflow-y: auto; overscroll-behavior: contain; }
        .xb-assistant-picker-list.is-provider { max-height: min(58vh, 420px); }
        .xb-assistant-picker-list > small { display: block; padding: 8px 10px; }
        .xb-assistant-picker-group + .xb-assistant-picker-group {
            margin-top: 4px;
            padding-top: 4px;
            border-top: 1px solid var(--xb-assistant-border);
        }
        .xb-assistant-picker-group > small {
            display: block;
            padding: 6px 10px 2px;
            font-size: 12px;
            font-weight: 600;
        }
        .xb-assistant-compose #xb-assistant-send::before {
            content: "";
            position: absolute;
            inset: 3px;
            border-radius: inherit;
            background: var(--xb-assistant-accent-strong);
            pointer-events: none;
            transition: background 0.16s ease;
        }
        .xb-assistant-compose #xb-assistant-send.is-busy::before {
            background: var(--xb-assistant-accent-strong);
        }
        .xb-assistant-compose #xb-assistant-send:hover:not(:disabled)::before {
            background: var(--xb-assistant-accent);
        }
        .xb-assistant-compose #xb-assistant-send svg {
            position: relative;
            stroke-width: 2;
        }
        .xb-assistant-compose-menu {
            position: absolute;
            inset-inline-start: 0;
            bottom: calc(100% + 6px);
            box-sizing: border-box;
            width: max-content;
            max-height: var(--xb-assistant-menu-height);
            overflow-y: auto;
            overscroll-behavior: contain;
            min-width: 160px;
            max-width: min(240px, calc(100vw - 84px));
            padding: 4px;
            border-radius: 12px;
            background: var(--xb-assistant-surface);
            border: 1px solid var(--xb-assistant-border);
            box-shadow: 0 6px 20px var(--xb-assistant-shadow);
            display: grid;
            gap: 2px;
            z-index: 15;
        }
        .xb-assistant-compose-menu[hidden],
        .xb-assistant-compose .xb-assistant-compose-menu-item[hidden] {
            display: none;
        }
        .xb-assistant-compose .xb-assistant-compose-menu-item {
            display: flex;
            align-items: center;
            gap: 10px;
            width: 100%;
            min-height: var(--xb-assistant-compose-size);
            padding: 4px 10px;
            border: none;
            border-radius: 8px;
            background: transparent;
            color: var(--xb-assistant-text);
            cursor: pointer;
            font: inherit;
            font-size: 13px;
            text-align: start;
        }
        .xb-assistant-compose .xb-assistant-compose-menu-item:hover:not(:disabled) {
            background: var(--xb-assistant-accent-soft);
        }
        .xb-assistant-compose-menu-item svg {
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-compose-menu-label {
            min-width: 0;
            white-space: nowrap;
        }
        .xb-assistant-compose textarea {
            display: block;
            min-height: var(--xb-assistant-compose-size);
            max-height: min(160px, 32vh);
            padding: 8px;
            line-height: 1.375;
            resize: none;
            max-width: 100%;
            overflow-x: hidden;
            border: 0;
            border-radius: 12px;
            box-shadow: none;
            background: transparent;
        }
        .xb-assistant-compose textarea:focus { outline: none; }
        .xb-assistant-import-progress {
            display: grid;
            gap: 6px;
            margin-bottom: 10px;
            padding: 10px 12px;
            border: none;
            border-radius: 14px;
            background: var(--xb-assistant-surface-soft);
            box-shadow: none;
        }
        .xb-assistant-import-progress[hidden] {
            display: none;
        }
        .xb-assistant-import-progress-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            color: var(--xb-assistant-text);
        }
        .xb-assistant-import-progress-title {
            font-size: 13px;
            font-weight: 700;
        }
        .xb-assistant-import-progress-percent {
            font-size: 12px;
            font-weight: 700;
            color: var(--xb-assistant-text-soft);
        }
        .xb-assistant-import-progress-detail {
            min-width: 0;
            color: var(--xb-assistant-text-soft);
            font-size: 12px;
            white-space: nowrap;
            overflow: hidden;
            text-overflow: ellipsis;
        }
        .xb-assistant-import-progress-bar {
            position: relative;
            overflow: hidden;
            height: 8px;
            border-radius: 999px;
            background: var(--xb-assistant-border);
        }
        .xb-assistant-import-progress-fill {
            height: 100%;
            border-radius: inherit;
            background: var(--xb-assistant-accent-strong);
            transition: width 0.12s ease;
        }
        .xb-assistant-toast {
            white-space: pre-wrap;
            overflow-wrap: anywhere;
            max-height: 25vh;
            overflow-y: auto;
            min-height: 22px;
            color: var(--xb-assistant-text-soft);
            font-size: 12px;
            font-weight: 600;
            opacity: 0;
            transform: translateY(4px);
            transition: opacity 0.18s ease, transform 0.18s ease;
        }
        .xb-assistant-toast.visible {
            opacity: 1;
            transform: translateY(0);
        }
        .xb-assistant-toast-inline {
            padding: 4px 2px 0;
        }
        .xb-assistant-chat-toast {
            display: none;
            padding: 0 4px 8px;
        }
        .xb-assistant-chat-toast.visible { display: block; }
        .xb-assistant-topbar:has(#xb-assistant-settings-menu:not([hidden])) ~ main .xb-assistant-chat-toast.is-saving { display: none; }
        @keyframes xb-assistant-spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
        @media ${ASSISTANT_NARROW_QUERY} {
            .xb-assistant-shell {
                grid-template-columns: minmax(0, 1fr);
                height: 100%;
            }
            .xb-assistant-sidebar-toggle { display: inline-flex !important; }
            .xb-assistant-sidebar {
                /* Absolute grid items resolve offsets against their grid area (row 2). */
                position: absolute;
                top: 0;
                bottom: 0;
                left: 0;
                width: min(320px, 86vw);
                z-index: 30;
                box-shadow: 12px 0 40px rgb(25 25 23 / 0.16);
                transition: transform 0.22s ease, visibility 0.22s;
            }
            .xb-assistant-sidebar.is-collapsed {
                visibility: hidden;
                transform: translateX(-100%);
                pointer-events: none;
            }
            .xb-assistant-api-popover {
                position: fixed;
                top: ${ASSISTANT_HEADER_HEIGHT + 8}px;
                left: 12px;
                right: 12px;
                width: auto;
                max-height: calc(100dvh - ${ASSISTANT_HEADER_HEIGHT + 20}px);
            }
            .xb-assistant-mobile-backdrop {
                display: block;
                position: absolute;
                inset: ${ASSISTANT_HEADER_HEIGHT}px 0 0;
                z-index: 20;
                background: rgba(15, 23, 35, 0.24);
                backdrop-filter: blur(4px);
            }
            .xb-assistant-mobile-backdrop[hidden] {
                display: none;
            }

            .xb-assistant-topbar {
                padding: 8px 12px;
                gap: 8px;
            }
            .xb-assistant-approval-slot {
                align-items: stretch;
                padding: max(10px, env(safe-area-inset-top)) max(10px, env(safe-area-inset-right)) max(10px, env(safe-area-inset-bottom)) max(10px, env(safe-area-inset-left));
            }
            .xb-assistant-approval {
                width: 100%;
                max-height: calc(100vh - 20px);
                max-height: calc(100dvh - 20px);
                border-radius: 18px;
                padding: 14px;
            }
            .xb-assistant-approval-command {
                min-height: 0;
                font-size: 12px;
                line-height: 1.55;
            }
            .xb-assistant-approval-actions {
                display: grid;
                grid-template-columns: repeat(2, minmax(0, 1fr));
                margin: 2px -14px -14px;
                padding: 12px 14px 14px;
            }
            .xb-assistant-approval-button {
                width: 100%;
                min-height: 42px;
            }
            .xb-assistant-main {
                grid-column: 1;
                padding: 0;
                min-height: 0;
                height: 100%;
                gap: 0;
            }
            .xb-assistant-main-body {
                grid-template-columns: minmax(0, 1fr);
            }
            .xb-assistant-main-body.workspace-open {
                grid-template-columns: minmax(0, 1fr);
            }
            .xb-assistant-compose {
                padding: 0 12px;
                padding-bottom: calc(12px + env(safe-area-inset-bottom));
            }
            .xb-assistant-toolbar {
                gap: 8px;
            }
            .xb-assistant-toolbar-cluster {
                display: flex;
                gap: 8px;
                flex-wrap: nowrap;
            }
            :root[data-host-desktop="true"] .xb-assistant-topbar { gap: 6px; padding-left: 8px; }
            :root[data-host-desktop="true"] .xb-assistant-topbar .xb-assistant-toolbar-cluster { gap: 6px; }
            .xb-assistant-chat { padding: 14px 12px 10px; min-height: 0; }
            .xb-assistant-bubble { width: 100%; max-width: 100%; }
            .xb-assistant-bubble.role-user { width: fit-content; max-width: 92%; }
            .xb-assistant-empty {
                width: 100%;
                padding: 18px;
                box-sizing: border-box;
            }
            .xb-assistant-scroll-helpers {
                right: 6px;
                top: 14%;
                bottom: calc(14% + env(safe-area-inset-bottom));
            }
            .xb-assistant-scroll-btn {
                width: 28px;
                height: 28px;
                font-size: 11px;
            }
            .xb-assistant-workspace-backdrop {
                display: block;
                position: fixed;
                inset: ${ASSISTANT_HEADER_HEIGHT}px 0 0;
                background: rgba(15, 23, 35, 0.24);
                backdrop-filter: blur(3px);
                opacity: 0;
                pointer-events: none;
                transition: opacity 0.18s ease;
                z-index: 40;
            }
            .xb-assistant-workspace-backdrop.is-open {
                opacity: 1;
                pointer-events: auto;
            }
            .xb-assistant-workspace {
                position: fixed;
                top: ${ASSISTANT_HEADER_HEIGHT}px;
                right: 0;
                bottom: 0;
                width: 100%;
                z-index: 41;
                transform: translateX(100%);
                transition: transform 0.25s cubic-bezier(0.4, 0, 0.2, 1);
            }
            .xb-assistant-workspace.is-open {
                display: block;
                transform: translateX(0);
            }
            .xb-assistant-workspace-panel {
                border-radius: 0;
                box-shadow: none;
            }
            .xb-assistant-workspace-action {
                width: 36px;
                height: 36px;
            }
            .xb-assistant-workspace-search { height: 36px; }
            .xb-assistant-workspace-text-action { min-height: 36px; }
            .xb-assistant-workspace-menu-item { min-height: 44px; }
            .xb-assistant-workspace-resizer {
                display: none;
            }
        }
    `;
    document.head.appendChild(style);
}
