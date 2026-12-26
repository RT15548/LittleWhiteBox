import { deliveryPanelMarkup } from '../../plugins/delivery/panel.js';
import { buildAgentSettingsPanelMarkup } from '../../../agent-core/ui/settings-markup.js';
import { ACTIVITY_COPY as C } from './activity-copy.js';
import { chromeIcon } from './chrome-icons.js';
import { backupButton, backupDialog } from '../../backup/panel.js';
import { contextMeterMarkup } from './context-meter.js';
import { composerActionsMarkup } from './composer.js';
import { modelPickerMarkup } from './model-picker.js';
import { confirmDialogMarkup } from './confirm-dialog.js';
import { COMPOSER_COPY } from './composer-copy.js';
import { SETTINGS_COPY as S } from './settings-menu.js';

export function buildAppMarkup(state) {
    const markup = `
        <div class="xb-assistant-shell ${state.sidebarCollapsed ? 'sidebar-collapsed' : ''}">
            <header class="xb-assistant-topbar">
                <button id="xb-assistant-sidebar-toggle" type="button" class="xb-assistant-chrome-button xb-assistant-sidebar-toggle" aria-expanded="${!state.sidebarCollapsed}" aria-label="${C.sidebarToggle(state.sidebarCollapsed)}" title="${C.sidebarToggle(state.sidebarCollapsed)}">
                    ${chromeIcon('folder')}
                </button>
                <div id="xb-assistant-settings-entry">
                    <button id="xb-assistant-settings-toggle" type="button" class="xb-assistant-chrome-button" aria-haspopup="dialog" aria-expanded="false" aria-controls="xb-assistant-settings-menu" aria-label="${S.settings}" title="${S.settings}">${chromeIcon('settings')}</button>
                    <section id="xb-assistant-settings-menu" class="xb-assistant-api-popover" role="dialog" aria-label="${S.settings}" hidden>
                    <header class="xb-assistant-api-popover-header" data-settings-home>
                        <strong>${S.settings}</strong>
                        <button id="xb-assistant-settings-close" type="button" class="xb-assistant-chrome-button" aria-label="${S.close}">${chromeIcon('close')}</button>
                    </header>
                    <div class="xb-assistant-settings-entries">
                    <div class="xb-assistant-api-entry">
                    <button id="xb-assistant-api-summary" type="button" class="xb-assistant-api-summary" aria-haspopup="dialog" aria-expanded="false" aria-controls="xb-assistant-api-popover">
                        <span class="xb-assistant-api-summary-icon" aria-hidden="true">${chromeIcon('plug')}</span>
                        <span class="xb-assistant-api-summary-text">
                            <strong>${C.apiSettings}</strong>
                            <small data-api-status></small>
                        </span>
                    </button>
                    <section class="xb-assistant-settings-page" id="xb-assistant-api-popover" aria-label="${C.apiSettings}" hidden>
                        <header class="xb-assistant-api-popover-header">
                            <strong>${C.apiSettings}</strong>
                            <button id="xb-assistant-api-close" type="button" class="xb-assistant-text-button">${S.back}</button>
                        </header>
                        <div class="xb-assistant-api-popover-body">
                            ${buildAgentSettingsPanelMarkup({
                                configSave: state.configSave,
                                inlineToastText: state.toast,
                                showInlineToast: false,
                                showAssistantPermissions: false,
                                isBusy: state.isBusy,
                                scopes: ['main', 'assistantDelegate'],
                                configLoadError: state.configLoadError,
                            })}
                        </div>
                    </section>
                </div>
                ${deliveryPanelMarkup()}
                </div>
                </section>
                </div>
                <section class="xb-assistant-toolbar">
                    <div class="xb-assistant-toolbar-cluster">
                        ${backupButton()}
                        <button id="xb-assistant-clear" type="button" class="xb-assistant-chrome-button" aria-label="${C.clearConversation}" title="${C.clearConversation}">${chromeIcon('clear')}</button>
                    </div>
                </section>
                <div class="xb-assistant-mobile-actions">
                    <button id="xb-assistant-mobile-minimize" type="button" class="xb-assistant-chrome-button" aria-label="${C.minimizeAssistant}" title="${C.minimizeAssistant}">${chromeIcon('minimize')}</button>
                    <button id="xb-assistant-mobile-close" type="button" class="xb-assistant-chrome-button" aria-label="${C.closeAssistant}" title="${C.closeAssistant}">${chromeIcon('close')}</button>
                </div>
            </header>
            <aside class="xb-assistant-sidebar ${state.sidebarCollapsed ? 'is-collapsed' : ''}" id="xb-assistant-sidebar">
                <div class="xb-assistant-sidebar-tree" id="xb-assistant-workspace-nav"></div>
            </aside>
            <div class="xb-assistant-mobile-backdrop" id="xb-assistant-mobile-backdrop" hidden></div>
            <main class="xb-assistant-main">
                <div class="xb-assistant-main-body">
                    <section class="xb-assistant-conversation">
                        <section class="xb-assistant-chat-wrap">
                            <section class="xb-assistant-chat" id="xb-assistant-chat" tabindex="0"><div class="xb-assistant-chat-content"></div></section>
                            <div class="xb-assistant-scroll-helpers" id="xb-assistant-scroll-helpers">
                                <button id="xb-assistant-scroll-top" type="button" class="xb-assistant-scroll-btn" title="回到顶部" aria-label="回到顶部">▲</button>
                                <button id="xb-assistant-scroll-bottom" type="button" class="xb-assistant-scroll-btn" title="回到底部" aria-label="回到底部">▼</button>
                            </div>
                            <div class="xb-assistant-retry-status" id="xb-assistant-retry-status" role="status"></div>
                        </section>
                        <section class="xb-assistant-approval-slot" id="xb-assistant-approval-slot"></section>
                        <form class="xb-assistant-compose" id="xb-assistant-form">
                            <section class="xb-assistant-task-plan" id="xb-assistant-task-plan" hidden></section>
                            <div class="xb-assistant-toast xb-assistant-chat-toast" id="xb-assistant-toast" aria-live="polite"></div>
                            <div class="xb-assistant-compose-row">
                                <div class="xb-assistant-text-drafts" id="xb-assistant-text-drafts" hidden></div>
                                <div class="xb-assistant-attachment-gallery xb-assistant-draft-gallery" id="xb-assistant-draft-gallery" style="display:none;"></div>
                                <div class="xb-assistant-compose-main">
                                    <textarea id="xb-assistant-input" rows="1" aria-label="${C.input}" placeholder=""></textarea>
                                </div>
                                <div class="xb-assistant-compose-controls">
                                    <div class="xb-assistant-compose-more" id="xb-assistant-compose-more">
                                        <button id="xb-assistant-compose-menu-toggle" type="button" class="xb-assistant-compose-control" aria-expanded="false" aria-controls="xb-assistant-compose-menu" aria-label="${COMPOSER_COPY.attach}" title="${COMPOSER_COPY.attach}">${chromeIcon('plus')}</button>
                                        <div class="xb-assistant-compose-menu" id="xb-assistant-compose-menu" hidden>
                                            <button id="xb-assistant-add-image" type="button" class="xb-assistant-compose-menu-item">
                                                ${chromeIcon('image')}
                                                <span class="xb-assistant-compose-menu-label">发送图片</span>
                                            </button>
                                            <button id="xb-assistant-add-local-files" type="button" class="xb-assistant-compose-menu-item">
                                                ${chromeIcon('file')}
                                                <span class="xb-assistant-compose-menu-label">选择文件</span>
                                            </button>
                                            <button id="xb-assistant-add-local-directory" type="button" class="xb-assistant-compose-menu-item">
                                                ${chromeIcon('folder')}
                                                <span class="xb-assistant-compose-menu-label">选择文件夹</span>
                                            </button>
                                            <button id="xb-assistant-load-card" type="button" class="xb-assistant-compose-menu-item">
                                                ${chromeIcon('card')}<span class="xb-assistant-compose-menu-label">${COMPOSER_COPY.loadCard}</span>
                                            </button>
                                        </div>
                                    </div>
                                    ${composerActionsMarkup()}
                                    ${contextMeterMarkup()}
                                    ${modelPickerMarkup()}
                                    <button id="xb-assistant-send" type="submit" aria-label="${COMPOSER_COPY.send}">${chromeIcon('send')}</button>
                                </div>
                            </div>
                            <div class="xb-assistant-compose-extras">
                                <div class="xb-assistant-import-progress" id="xb-assistant-import-progress" hidden></div>
                                <input id="xb-assistant-image-input" type="file" accept="image/png,image/jpeg,image/webp,image/gif" multiple hidden />
                                <input id="xb-assistant-local-file-input" type="file" multiple hidden />
                                <input id="xb-assistant-local-directory-input" type="file" multiple webkitdirectory hidden />
                            </div>
                        </form>
                    </section>
                    <div class="xb-assistant-workspace-backdrop" id="xb-assistant-workspace-backdrop" hidden></div>
                    <aside class="xb-assistant-workspace" id="xb-assistant-workspace">
                        <div class="xb-assistant-workspace-resizer" id="xb-assistant-workspace-resizer" aria-hidden="true"></div>
                        <div class="xb-assistant-workspace-panel" id="xb-assistant-workspace-panel"></div>
                    </aside>
                </div>
            </main>
            <div id="xb-page-capture" aria-live="polite"></div>
            ${confirmDialogMarkup()}
            ${backupDialog()}
        </div>
    `;
    return markup;
}
