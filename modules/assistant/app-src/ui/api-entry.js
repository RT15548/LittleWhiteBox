import { ACTIVITY_COPY as C } from './activity-copy.js';

export function renderApiSummary(root, { presetName, model }) {
    const summary = root.querySelector('#xb-assistant-api-summary');
    const status = C.apiSummary(presetName, model || C.modelMissing);
    summary.querySelector('[data-api-status]').textContent = status;
    summary.title = status;
}

export function bindApiPopover(root, bindPopover) {
    return bindPopover({ entry: root.querySelector('.xb-assistant-api-entry'), trigger: root.querySelector('#xb-assistant-api-summary'),
        panel: root.querySelector('#xb-assistant-api-popover'), closeButton: root.querySelector('#xb-assistant-api-close') });
}
