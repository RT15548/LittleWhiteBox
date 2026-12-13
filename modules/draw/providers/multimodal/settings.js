import { StorageFile } from '../../../../core/storage-file.js';
import { getRequestHeaders } from '../../../../../../../../script.js';
import { getCurrentUserHandle } from '../../../../../../../user.js';
import { queueNovelReferenceCleanup } from '../novelai/character-reference-lifecycle.js';
import { providerDefinition } from './settings-model.js';
import { createSettingsRepository } from './settings-repository.js';

const stores = new Map();
const repository = createSettingsRepository(provider => {
    providerDefinition(provider);
    if (!stores.has(provider)) stores.set(provider, new StorageFile(`LittleWhiteBox_Draw_${provider}.json`, { getRequestHeaders, readTimeoutMs: 10000 }));
    return stores.get(provider);
}, retired => queueNovelReferenceCleanup(getCurrentUserHandle(), retired));
export const getSettings = repository.get;
export const loadSettings = repository.load;
export const saveSettings = repository.save;
export const updateSettingsPersistent = repository.update;
export const subscribeSettings = repository.subscribe;
