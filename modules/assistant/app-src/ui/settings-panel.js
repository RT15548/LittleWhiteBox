import { createAgentSettingsPanel } from '../../../agent-core/ui/settings-panel.js';
import { bindServiceBrowser } from './service-browser.js';

export function createSettingsPanel(deps) {
    return createAgentSettingsPanel({ ...deps, bindServiceBrowser });
}
