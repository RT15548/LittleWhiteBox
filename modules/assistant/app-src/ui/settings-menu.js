import { createSettingsPopoverGroup } from './settings-popover-group.js';

export const SETTINGS_COPY = Object.freeze({ settings: '设置', close: '关闭设置', back: '返回设置' });

// Mount each form once; navigation only changes visibility, preserving drafts.
export function bindSettingsMenu(root) {
    const entry = root.querySelector('#xb-assistant-settings-entry');
    const menu = entry.querySelector('#xb-assistant-settings-menu');
    const trigger = entry.querySelector('#xb-assistant-settings-toggle');
    const home = menu.querySelectorAll('[data-settings-home]');
    const close = menu.querySelector('#xb-assistant-settings-close');
    const pages = [];
    let active;
    function show(page) {
        active = page;
        for (const element of home) element.hidden = !!page;
        for (const item of pages) {
            const current = item === page;
            item.entry.hidden = !!page && !current;
            item.trigger.hidden = current;
            item.trigger.setAttribute('aria-expanded', String(current));
            item.panel.hidden = !current;
        }
    }
    const openMenu = createSettingsPopoverGroup(root)({
        entry, trigger, panel: menu, closeButton: close, beforeOpen: () => show(),
        focusOnOpen: () => active?.focusOnOpen() ?? pages[0]?.trigger ?? close,
    });
    return ({ entry, trigger, panel, closeButton, beforeOpen, focusOnOpen = () => closeButton }) => {
        const page = { entry, trigger, panel, focusOnOpen };
        pages.push(page);
        const open = () => {
            if (menu.hidden) openMenu();
            if (active !== page) {
                beforeOpen?.();
                show(page);
            }
            focusOnOpen().focus();
        };
        trigger.addEventListener('click', open);
        closeButton.addEventListener('click', () => { show(); trigger.focus(); });
        return open;
    };
}
