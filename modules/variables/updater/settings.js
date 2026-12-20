import { extension_settings } from '../../../../../../extensions.js';
import { saveSettingsDebounced } from '../../../../../../../script.js';
import { COPY } from './copy.js';

export function readSettings() {
    return { auto: extension_settings.LittleWhiteBox?.variableUpdater?.auto === true };
}

export function saveSettings(value) {
    if (typeof value?.auto !== 'boolean') throw new Error(COPY.settingsInvalid);
    const settings = extension_settings.LittleWhiteBox;
    settings.variableUpdater = { ...settings.variableUpdater, auto: value.auto };
    saveSettingsDebounced();
}
