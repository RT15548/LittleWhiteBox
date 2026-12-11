import { DOMPurify } from '../../../../../../../../lib.js';
import { VOICE_DATA, hasVoiceCredentials, inferResourceIdBySpeaker, isSeed3CloneVoice, isTts2Voice,
    missingVoiceCredentials, SEED3_CLONE_FEE_NOTICE, voiceVersion } from './catalog.js';
import { FREE_DEFAULT_VOICE, FREE_VOICES as TRIAL_VOICES, getVoiceSource, defaultVoiceNotice, playbackPreferences } from './voices.js';
import { SEED3_MODEL } from './seed3.js';
import { speedPatch } from './config.js';
import { mountMediaApiHint } from '../../../../shared/media-api-hint.js';
import { observeAsyncCallback } from '../../../../shared/common/async-errors.js';
import { mountCommonTtsSettings } from '../../settings/common-settings.js';
import { createSettingsSession, listenSettings, postSettings } from '../../settings/session.js';

document.querySelectorAll('[data-tts-api-hint]').forEach(root => mountMediaApiHint(root, 'tts'));
const toast = (type, message) => postSettings('toast', { type, message });

let config = null;
let mySpeakers = [];
let selectedVoiceValue = '';
let selectedTrialVoiceValue = '';
let selectedAuthVoiceValue = '';
let editingVoiceValue = null;
let voiceSaving = false;

const AUTH_VOICE_DATA = VOICE_DATA;

let authVoiceList = [];

// ═══════════════════════════════════════════════════════════════════════════
// 工具函数
// ═══════════════════════════════════════════════════════════════════════════

const $ = id => document.getElementById(id);
const $$ = sel => document.querySelectorAll(sel);
const onSaveClick = (button, handler) => button.addEventListener('click', observeAsyncCallback(handler, {
    source: import.meta.url, operation: 'saveSettings',
}));

function escapeHtml(str) {
    return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function switchView(viewId) {
    $$('.view').forEach(view => view.classList.toggle('active', view.id === `view-${viewId}`));
    $$('.nav-item, .mobile-nav-item').forEach(button => {
        const active = button.dataset.view === viewId;
        button.classList.toggle('active', active);
        if (active) button.setAttribute('aria-current', 'true');
        else button.removeAttribute('aria-current');
    });
}

async function saveProvider(volc, button, message = '已保存') {
    if (button) button.disabled = true;
    try {
        await session.save({ volc });
        toast('success', message);
        return true;
    } catch (error) {
        toast('error', error.message);
        return false;
    } finally {
        if (button) button.disabled = false;
    }
}

function renderVoiceSettings() {
    renderMyVoiceList();
    renderTrialVoiceList();
    renderAuthVoiceList();
    updateCurrentVoiceDisplay();
}

async function saveVoice(patch, button, message) {
    if (!config || voiceSaving) return false;
    voiceSaving = true;
    try {
        if (!await saveProvider(patch, button, message)) return false;
        if (patch.mySpeakers) mySpeakers = structuredClone(config.volc.mySpeakers);
        return true;
    } finally {
        voiceSaving = false;
    }
}

function setTestStatus(elId, status, text) {
    const el = $(elId);
    if (!el) return;
    el.textContent = text;
    el.className = 'test-voice-status' + (status ? ' ' + status : '');
}

function voiceResourceId(speaker) {
    const saved = mySpeakers.find(item => item.value === speaker);
    return inferResourceIdBySpeaker(speaker, saved?.resourceId);
}

function voiceSourceBadge(source, speaker) {
    return source === 'free' ? '<span class="source-badge trial">试用</span>'
        : `<span class="source-badge auth">${voiceVersion(voiceResourceId(speaker))}</span>`;
}

function isInMyList(value) {
    return mySpeakers.some(s => s.value === value);
}

// ═══════════════════════════════════════════════════════════════════════════
// 音色处理
// ═══════════════════════════════════════════════════════════════════════════

function detectGenderByValue(value) {
    const v = String(value || '').toLowerCase();
    if (v.includes('female')) return 'female';
    if (v.includes('male')) return 'male';
    return 'other';
}

function detectTags(value, model) {
    const tags = [];
    if (model === 'tts2') tags.push('2.0');
    if (model === 'tts1') tags.push('1.0');
    if (model === 'tts3') tags.push('3.0');
    if (String(value).includes('emo')) tags.push('多情感');
    return tags;
}

function buildAuthVoiceList() {
    authVoiceList = AUTH_VOICE_DATA.map(item => {
        const value = item.value;
        const name = item.name || value;
        const isSeed3 = item.resourceId === SEED3_MODEL;
        const gender = isSeed3 ? ({ 女: 'female', 男: 'male' }[item.gender] || 'other') : detectGenderByValue(value);
        const genderLabel = gender === 'female' ? '女' : gender === 'male' ? '男' : '其他';
        const model = isSeed3 ? 'tts3' : (isTts2Voice(value) ? 'tts2' : 'tts1');
        const scene = String(item.scene || '').trim();
        const tags = detectTags(value, model);
        if (scene && !tags.includes(scene)) tags.push(scene);
        
        let language;
        if (isSeed3) {
            language = item.nativeLanguage === '中文' ? 'zh' : item.nativeLanguage === '英语' ? 'en' : 'other';
            if (item.nativeLanguage) tags.push(item.nativeLanguage);
            if (item.accent) tags.push(item.accent);
        } else if (model === 'tts2') {
            language = 'multi';
        } else if (value.startsWith('en_')) {
            language = 'en';
        } else if (value.startsWith('multi_')) {
            language = 'other';
        } else {
            language = 'zh';
        }
        
        return { value, name, gender, genderLabel, model, language, scene, tags };
    });
}

function formatTagLabel(tags) { return tags.length ? ` [${escapeHtml(tags.join('/'))}]` : ''; }

// ═══════════════════════════════════════════════════════════════════════════
// UI 更新
// ═══════════════════════════════════════════════════════════════════════════

function updateApiStatus() {
    const legacy = hasVoiceCredentials(config.volc);
    const seed3 = hasVoiceCredentials(config.volc, SEED3_MODEL);
    for (const [id, configured] of [['legacyCredentialStatus', legacy], ['seed3CredentialStatus', seed3]]) {
        const status = $(id);
        status.dataset.configured = String(configured);
        status.textContent = configured ? '已配置' : '未配置';
    }
    $('badge_auth').classList.toggle('active', legacy || seed3);
    $('authVoiceNotice').style.display = legacy || seed3 ? 'none' : 'flex';
}

function updateCurrentVoiceDisplay() {
    const nameEl = $('currentVoiceName');
    const sourceEl = $('currentVoiceSource');
    
    if (!selectedVoiceValue) {
        nameEl.innerHTML = '未选择';
        sourceEl.textContent = '请在下方选择音色';
        return;
    }
    
    const myVoice = mySpeakers.find(s => s.value === selectedVoiceValue);
    const source = myVoice?.source || getVoiceSource(selectedVoiceValue);
    const sourceBadge = voiceSourceBadge(source, selectedVoiceValue);
    
    if (myVoice) {
        nameEl.innerHTML = DOMPurify.sanitize(`${escapeHtml(myVoice.name)} ${sourceBadge}`);
        sourceEl.textContent = '我的音色';
    } else if (source === 'free') {
        const tv = TRIAL_VOICES.find(v => v.key === selectedVoiceValue);
        nameEl.innerHTML = DOMPurify.sanitize(`${escapeHtml(tv?.name || selectedVoiceValue)} ${sourceBadge}`);
        sourceEl.textContent = tv?.tag || '试用音色';
    } else {
        const av = authVoiceList.find(v => v.value === selectedVoiceValue);
        nameEl.innerHTML = DOMPurify.sanitize(`${escapeHtml(av?.name || selectedVoiceValue)} ${sourceBadge}`);
        sourceEl.textContent = '预设音色（建议先添加到我的音色）';
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// 渲染音色列表
// ═══════════════════════════════════════════════════════════════════════════

function renderMyVoiceList() {
    const listEl = $('myVoiceList');
    const emptyEl = $('myVoiceEmpty');
    $('myVoiceCount').textContent = mySpeakers.length;
    
    if (!mySpeakers.length) {
        listEl.innerHTML = '';
        listEl.style.display = 'none';
        emptyEl.style.display = 'block';
        return;
    }
    
    listEl.style.display = 'flex';
    emptyEl.style.display = 'none';
    
    listEl.innerHTML = DOMPurify.sanitize(mySpeakers.map(s => {
        const isSelected = s.value === selectedVoiceValue;
        const isEditing = s.value === editingVoiceValue;
        const source = s.source || getVoiceSource(s.value);
        const canPlay = source === 'free' || hasVoiceCredentials(config.volc, voiceResourceId(s.value));
        const sourceBadge = voiceSourceBadge(source, s.value);
        
        return `
        <div class="voice-item${isSelected ? ' selected' : ''}${isEditing ? ' editing' : ''}${!canPlay ? ' disabled' : ''}" 
             data-value="${escapeHtml(s.value)}" data-source="${escapeHtml(source)}">
            <div class="voice-item-radio"></div>
            <div class="voice-item-info">
                <div class="voice-item-name">${escapeHtml(s.name || s.value)} ${sourceBadge}</div>
                <div class="voice-item-meta">${!canPlay ? '需配置鉴权' : escapeHtml(s.value.slice(0, 25))}</div>
                <div class="voice-item-edit-form">
                    <input type="text" class="input voice-edit-input" value="${escapeHtml(s.name || '')}" placeholder="输入新名称">
                    <button class="btn btn-xs btn-primary voice-edit-save"><i class="fa-solid fa-check"></i></button>
                    <button class="btn btn-xs voice-edit-cancel"><i class="fa-solid fa-times"></i></button>
                </div>
            </div>
            <div class="voice-item-actions">
                <button class="btn btn-xs voice-rename-btn" data-value="${escapeHtml(s.value)}" title="改名">
                    <i class="fa-solid fa-pen"></i>
                </button>
                <button class="btn btn-xs btn-danger voice-delete-btn" data-value="${escapeHtml(s.value)}" title="删除">
                    <i class="fa-solid fa-trash"></i>
                </button>
            </div>
        </div>`;
    }).join(''));
    
    bindMyVoiceEvents(listEl);
}

function bindMyVoiceEvents(listEl) {
    listEl.querySelectorAll('.voice-item').forEach(item => {
        item.addEventListener('click', e => {
            if (e.target.closest('button') || e.target.closest('input')) return;
            if (item.classList.contains('disabled')) {
                postSettings('toast', { type: 'error', message: missingVoiceCredentials(voiceResourceId(item.dataset.value)) });
                return;
            }
            if (editingVoiceValue || voiceSaving) return;
            selectedVoiceValue = item.dataset.value;
            renderMyVoiceList();
            updateCurrentVoiceDisplay();
        });
    });
    
    listEl.querySelectorAll('.voice-rename-btn').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            if (voiceSaving) return;
            editingVoiceValue = btn.dataset.value;
            renderMyVoiceList();
            listEl.querySelector('.voice-edit-input')?.focus();
        });
    });
    
    listEl.querySelectorAll('.voice-edit-save').forEach(btn => {
        onSaveClick(btn, async e => {
            e.stopPropagation();
            if (voiceSaving) return;
            const value = editingVoiceValue;
            const input = btn.closest('.voice-item').querySelector('.voice-edit-input');
            const name = input.value.trim();
            if (!name) return;
            const voices = mySpeakers.map(voice => voice.value === value ? { ...voice, name } : voice);
            input.disabled = true;
            const saved = await saveVoice({ mySpeakers: voices }, btn);
            input.disabled = false;
            if (!saved) return;
            editingVoiceValue = null;
            renderVoiceSettings();
        });
    });
    
    listEl.querySelectorAll('.voice-edit-cancel').forEach(btn => {
        btn.addEventListener('click', e => {
            e.stopPropagation();
            if (voiceSaving) return;
            editingVoiceValue = null;
            renderMyVoiceList();
        });
    });
    listEl.querySelectorAll('.voice-delete-btn').forEach(btn => {
        onSaveClick(btn, async e => {
            e.stopPropagation();
            if (voiceSaving || editingVoiceValue) return;
            const value = btn.dataset.value;
            const item = mySpeakers.find(voice => voice.value === value);
            if (!confirm(`删除「${item?.name || value}」？`)) return;
            const voices = mySpeakers.filter(voice => voice.value !== value);
            const deletingDefault = config.volc.defaultSpeaker === value;
            if (!await saveVoice({
                mySpeakers: voices, ...(deletingDefault ? { defaultSpeaker: FREE_DEFAULT_VOICE } : {}),
            }, btn)) return;
            if (selectedVoiceValue === value) selectedVoiceValue = playbackPreferences(config).defaultSpeaker;
            renderVoiceSettings();
        });
    });
}

function renderTrialVoiceList() {
    const listEl = $('trialVoiceList');
    listEl.innerHTML = DOMPurify.sanitize(TRIAL_VOICES.map(v => {
        const isSelected = v.key === selectedTrialVoiceValue;
        const inMy = isInMyList(v.key);
        return `
        <div class="voice-item${isSelected ? ' selected' : ''}${inMy ? ' in-my-list' : ''}" data-value="${v.key}">
            <div class="voice-item-radio"></div>
            <div class="voice-item-info">
                <div class="voice-item-name">${escapeHtml(v.name)}${inMy ? ' <span class="source-badge trial">已添加</span>' : ''}</div>
                <div class="voice-item-meta">${escapeHtml(v.tag)} · ${v.gender === 'female' ? '女' : '男'}</div>
            </div>
        </div>`;
    }).join(''));
    
    listEl.querySelectorAll('.voice-item').forEach(item => {
        item.addEventListener('click', () => {
            selectedTrialVoiceValue = item.dataset.value;
            renderTrialVoiceList();
        });
    });
}

function renderAuthVoiceList() {
    const gender = $('voiceGenderFilter')?.value || 'all';
    const model = $('voiceModelFilter')?.value || 'all';
    const language = $('voiceLangFilter')?.value || 'all';
    const scene = $('voiceSceneFilter')?.value || 'all';
    const search = ($('voiceSearchInput')?.value || '').toLowerCase().trim();

    const list = authVoiceList.filter(item => {
        if (gender !== 'all' && item.gender !== gender) return false;
        if (model !== 'all' && item.model !== model) return false;
        if (language !== 'all' && item.language !== language && !(language === 'multi' && item.model === 'tts3')) return false;
        if (scene !== 'all' && item.scene !== scene) return false;
        if (search && !item.name.toLowerCase().includes(search) && !item.value.toLowerCase().includes(search)) return false;
        return true;
    }).sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));

    const listEl = $('authVoiceList');
    if (!list.length) {
        listEl.innerHTML = '<div class="rules-empty">没有匹配的音色</div>';
        return;
    }

    listEl.innerHTML = DOMPurify.sanitize(list.map(item => {
        const isSelected = item.value === selectedAuthVoiceValue;
        const inMy = isInMyList(item.value);
        return `
        <div class="voice-item${isSelected ? ' selected' : ''}${inMy ? ' in-my-list' : ''}" data-value="${escapeHtml(item.value)}">
            <div class="voice-item-radio"></div>
            <div class="voice-item-info">
                <div class="voice-item-name">${escapeHtml(item.name)}${inMy ? ' <span class="source-badge auth">已添加</span>' : ''}</div>
                <div class="voice-item-meta">${escapeHtml(item.genderLabel)}${formatTagLabel(item.tags)}</div>
            </div>
        </div>`;
    }).join(''));

    listEl.querySelectorAll('.voice-item').forEach(item => {
        item.addEventListener('click', () => {
            selectedAuthVoiceValue = item.dataset.value;
            renderAuthVoiceList();
        });
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 数据处理
// ═══════════════════════════════════════════════════════════════════════════

const credentialFields = ['appId', 'accessKey', 'seed3ApiKey'];
const checksOff = ['usageReturn', 'serverCacheEnabled', 'disableEmojiFilter', 'enableLanguageDetector'];
const checksOn = ['disableMarkdownFilter', 'useTts11'];
const session = createSettingsSession((cfg, patch) => {
    config = cfg;
    if (!patch) {
        const prefs = playbackPreferences(cfg);
        mySpeakers = structuredClone(prefs.favorites);
        selectedVoiceValue = prefs.defaultSpeaker;
        for (const key of credentialFields) $(key).value = cfg.volc[key] || '';
        for (const key of checksOff) $(key).checked = cfg.volc[key] === true;
        for (const key of checksOn) $(key).checked = cfg.volc[key] !== false;
        for (const key of ['explicitLanguage', 'maxLengthToFilterParenthesis', 'postProcessPitch']) $(key).value = cfg.volc[key];
        $$('[data-tts-config-input]').forEach(control => { control.disabled = false; });
        showCommonSettings(cfg);
    }
    if (!patch || patch.volc && credentialFields.some(key => Object.hasOwn(patch.volc, key))) {
        updateApiStatus();
        if (!editingVoiceValue) renderMyVoiceList();
        renderTrialVoiceList();
        renderAuthVoiceList();
        updateCurrentVoiceDisplay();
    }
});

const showCommonSettings = mountCommonTtsSettings({
    reading: $('view-reading'), cache: $('view-cache'), guide: $('common-tts-guide'),
    save: session.save, readSpeed: cfg => playbackPreferences(cfg).speed, speedPatch,
});

function saveCredentials() {
    return saveProvider(Object.fromEntries(credentialFields.map(key => [key, $(key).value.trim()])), $('saveConfigBtn'));
}

function saveAdvanced() {
    return saveProvider({
        ...Object.fromEntries([...checksOff, ...checksOn].map(key => [key, $(key).checked])),
        explicitLanguage: $('explicitLanguage').value.trim(),
        maxLengthToFilterParenthesis: Number($('maxLengthToFilterParenthesis').value) || 0,
        postProcessPitch: Number($('postProcessPitch').value) || 0,
    }, $('saveAdvancedBtn'));
}

function doTestVoice(speaker, source, textElId, statusElId) {
    const text = $(textElId)?.value?.trim() || '你好，这是一段测试语音。';
    
    if (!speaker) {
        setTestStatus(statusElId, 'error', '请先选择一个音色');
        return;
    }
    
    const resourceId = source === 'auth' ? voiceResourceId(speaker) : '';
    if (source === 'auth' && !hasVoiceCredentials(config?.volc, resourceId)) {
        setTestStatus(statusElId, 'error', missingVoiceCredentials(resourceId));
        return;
    }
    if (source === 'auth' && isSeed3CloneVoice(speaker, resourceId)
        && !confirm(`试听这个音色？\n\n${SEED3_CLONE_FEE_NOTICE}`)) return;
    
    setTestStatus(statusElId, 'playing', '正在合成...');
    
    postSettings('test-speak', {
        text,
        speaker,
        source,
        resourceId,
    });
}

// ═══════════════════════════════════════════════════════════════════════════
// 消息处理
// ═══════════════════════════════════════════════════════════════════════════

listenSettings((type, payload) => {
    switch (type) {
        case 'test-done':
            ['testMyStatus', 'testTrialStatus', 'testAuthStatus'].forEach(id => setTestStatus(id, 'playing', '播放中...'));
            setTimeout(() => ['testMyStatus', 'testTrialStatus', 'testAuthStatus'].forEach(id => setTestStatus(id, '', '')), 3000);
            break;
        case 'test-error': {
            const errMsg = '失败: ' + (payload || '未知错误');
            ['testMyStatus', 'testTrialStatus', 'testAuthStatus'].forEach(id => setTestStatus(id, 'error', errMsg));
            break;
        }
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// 初始化
// ═══════════════════════════════════════════════════════════════════════════

function initializePage() {
    buildAuthVoiceList();
    
    const scenes = new Set();
    authVoiceList.forEach(item => { if (item.scene) scenes.add(item.scene); });
    $('voiceSceneFilter').innerHTML = DOMPurify.sanitize('<option value="all">全部场景</option>' + 
        Array.from(scenes).sort((a, b) => a.localeCompare(b, 'zh-Hans-CN')).map(s => `<option value="${s}">${s}</option>`).join(''));

    $$('.nav-item, .mobile-nav-item').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
    $('tts_close').addEventListener('click', () => postSettings('close'));

    for (const [buttonId, inputId] of [['toggleKey', 'accessKey'], ['toggleSeed3Key', 'seed3ApiKey']]) {
        const button = $(buttonId);
        button.addEventListener('click', () => {
            const input = $(inputId);
            const visible = input.type === 'password';
            input.type = visible ? 'text' : 'password';
            button.querySelector('i').className = visible ? 'fa-solid fa-eye-slash' : 'fa-solid fa-eye';
            button.setAttribute('aria-pressed', String(visible));
        });
    }

    $('seed3CloneOption').value = SEED3_MODEL;
    $('seed3CloneFeeNotice').textContent = SEED3_CLONE_FEE_NOTICE;
    $('newVoiceResourceId').addEventListener('change', event => {
        $('seed3CloneFeeNotice').hidden = event.currentTarget.value !== SEED3_MODEL;
    });


    ['voiceGenderFilter', 'voiceModelFilter', 'voiceLangFilter', 'voiceSceneFilter'].forEach(id => {
        $(id)?.addEventListener('change', renderAuthVoiceList);
    });
    $('voiceSearchInput')?.addEventListener('input', renderAuthVoiceList);

    $$('.voice-tab').forEach(tab => {
        tab.addEventListener('click', () => {
            $$('.voice-tab').forEach(t => t.classList.remove('active'));
            $$('.voice-panel').forEach(p => p.classList.remove('active'));
            tab.classList.add('active');
            $(`panel-${tab.dataset.panel}`)?.classList.add('active');
        });
    });

    $('testMyVoiceBtn').addEventListener('click', () => {
        const my = mySpeakers.find(s => s.value === selectedVoiceValue);
        const source = my?.source || getVoiceSource(selectedVoiceValue);
        doTestVoice(selectedVoiceValue, source, 'testTextMy', 'testMyStatus');
    });
    $('testTrialVoiceBtn').addEventListener('click', () => {
        doTestVoice(selectedTrialVoiceValue, 'free', 'testTextTrial', 'testTrialStatus');
    });
    $('testAuthVoiceBtn').addEventListener('click', () => {
        doTestVoice(selectedAuthVoiceValue, 'auth', 'testTextAuth', 'testAuthStatus');
    });

    async function favorite(value, name, source, input, button) {
        if (!config || voiceSaving || editingVoiceValue) return;
        if (!value) { toast('error', '请先选择一个音色'); return; }
        const existing = mySpeakers.find(voice => voice.value === value);
        if (existing) { toast('info', `「${existing.name}」已在我的音色里`); return; }
        const draft = input.value;
        if (!await saveVoice({ mySpeakers: [...mySpeakers, { value, name, source }] }, button, `已收藏「${name}」`)) return;
        if (input.value === draft) input.value = '';
        renderVoiceSettings();
        document.querySelector('[data-panel="myVoice"]').click();
    }
    onSaveClick($('saveToMyVoiceTrialBtn'), event => {
        const input = $('saveAsNameTrial');
        const value = selectedTrialVoiceValue;
        return favorite(value, input.value.trim() || TRIAL_VOICES.find(voice => voice.key === value)?.name || value, 'free', input, event.currentTarget);
    });
    onSaveClick($('saveToMyVoiceAuthBtn'), event => {
        const input = $('saveAsNameAuth');
        const value = selectedAuthVoiceValue;
        return favorite(value, input.value.trim() || authVoiceList.find(voice => voice.value === value)?.name || value, 'auth', input, event.currentTarget);
    });

    onSaveClick($('addMySpeakerBtn'), async event => {
        if (!config || voiceSaving || editingVoiceValue) return;
        const id = $('newVoiceId').value.trim();
        const name = $('newVoiceName').value.trim();
        const resourceId = $('newVoiceResourceId').value;
        if (!id) { postSettings('toast', { type: 'error', message: '请输入音色ID' }); return; }
        
        if (getVoiceSource(id) === 'free' || AUTH_VOICE_DATA.some(voice => voice.value === id)) {
            postSettings('toast', { type: 'error', message: '这是预设音色，请填写复刻音色 ID。' });
            return;
        }
        const existing = mySpeakers.find(voice => voice.value === id);
        if (existing) {
            const resource = voiceResourceId(id);
            if (resource === resourceId) {
                postSettings('toast', { type: 'info', message: `「${existing.name}」已按 ${voiceVersion(resource)} 保存。` });
                return;
            }
            const feeNotice = isSeed3CloneVoice(id, resourceId) && config.volc?.defaultSpeaker === id
                ? `\n\n当前正在使用这个默认音色。${SEED3_CLONE_FEE_NOTICE}` : '';
            if (!confirm(`将「${existing.name}」从 ${voiceVersion(resource)} 改为 ${voiceVersion(resourceId)}？${feeNotice}`)) return;
        }
        const voices = existing ? mySpeakers.map(voice => voice.value === id ? { ...voice, resourceId } : voice)
            : [...mySpeakers, { name: name || id, value: id, source: 'auth', resourceId }];
        if (!await saveVoice({ mySpeakers: voices }, event.currentTarget)) return;
        if ($('newVoiceId').value.trim() === id && $('newVoiceName').value.trim() === name) {
            $('newVoiceId').value = '';
            $('newVoiceName').value = '';
        }
        renderVoiceSettings();
    });

    onSaveClick($('saveConfigBtn'), saveCredentials);
    onSaveClick($('saveAdvancedBtn'), saveAdvanced);
    onSaveClick($('saveVoiceBtn'), async event => {
        if (!config || voiceSaving || editingVoiceValue) return;
        const speaker = selectedVoiceValue;
        const notice = speaker !== config.volc.defaultSpeaker && defaultVoiceNotice(config.volc, speaker);
        if (notice && !confirm(`设为默认音色？\n\n${notice}`)) return;
        await saveVoice({ defaultSpeaker: speaker }, event.currentTarget);
    });
    session.ready();
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initializePage, { once: true });
else initializePage();
