import assert from 'node:assert/strict';
import test from 'node:test';
import { PHYSICAL_POV_PRESET_NAME, createScenePlannerDefaultPresets } from '../../../shared/scene-planner-presets.js';
import { migrateLegacyNovelPromptSettings } from '../novel-prompt-migration.js';
const DEFAULTS={topSystem:'normal',topSystemPov:'pov',sceneRules:'rules',physicalTopSystem:'physical opening',physicalSceneRules:'physical rules',physicalV5Guide:'physical guide'};
test('official default presets include POV EN 1.1 without changing the default selection',()=>{
  const all=createScenePlannerDefaultPresets(DEFAULTS);
  assert.deepEqual(all.map(p=>p.name),['新版-完整规则','新版-第一人称完整规则',PHYSICAL_POV_PRESET_NAME]);
  const fresh=migrateLegacyNovelPromptSettings({},DEFAULTS,15).settings;
  assert.deepEqual(fresh.promptPresets.map(p=>p.name),all.map(p=>p.name));
  assert.equal(fresh.selectedPromptPresetId,fresh.promptPresets[0].id);
  assert.equal(fresh.promptPresets[2].modelGuideOverrides.v5,'physical guide');
});
test('official v14 update adds POV EN 1.1 once and keeps the chosen preset',()=>{
  const v14={_promptTemplateVersion:14,promptPresets:[{id:'custom',name:'Мой',topSystem:'x',sceneRules:'y',modelGuideOverrides:{}}],selectedPromptPresetId:'custom'};
  const migrated=migrateLegacyNovelPromptSettings(v14,DEFAULTS,15).settings;
  assert.equal(migrated.selectedPromptPresetId,'custom');
  assert.deepEqual(migrated.promptPresets.map(p=>p.name),['Мой',PHYSICAL_POV_PRESET_NAME]);
  const again=migrateLegacyNovelPromptSettings({...migrated,_promptTemplateVersion:14,promptPresets:[migrated.promptPresets[0]]},DEFAULTS,15).settings;
  assert.equal(again.promptPresets.length,2);
});
