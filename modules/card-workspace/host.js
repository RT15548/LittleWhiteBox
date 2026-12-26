import { getContext } from '../../../../../extensions.js';
import { DOMPurify } from '../../../../../../lib.js';
import { getRequestHeaders, select_selected_character } from '../../../../../../script.js';
import { worldInfoCache, world_info, newWorldInfoEntryTemplate, originalWIDataKeyMap, setWIOriginalDataValue, updateWorldInfoList } from '../../../../../world-info.js';
import { runWithAbortDeadline, mergeAbortSignals } from '../../shared/common/abort-utils.js';
import { assertCharacterWriteTarget } from '../../shared/common/character-write.js';
import { CARD_WRITE_TIMEOUT_MS } from './save-timeout.js';
import { publishCharacterTasks, runCharacterCardTransaction } from '../scheduled-tasks/scheduled-tasks.js';
import { allowScopedScripts } from '../../../../../extensions/regex/engine.js';
import { COPY } from './copy.js';
import { assertUnchanged, equalJson, equalText, jsonFingerprint } from './comparison.js';
import { CARD_FIELDS, projectCard, projectItem, json } from './files.js';
import { editedGreetings, rebaseFields } from './editor-fields.js';
import { itemDocumentValue, serializeItemDocument } from './item-document.js';
import { CARD_EXTENSION } from '../variables/state3/definition/format.js';
import { projectVariableFiles } from '../variables/state3/definition/card-files.js';
import { variableCardHost } from '../variables/state3/definition/card-host.js';
import { readDesign, writeDesign } from './design.js';
import { readWorkFile, saveWorkFile } from './work-files.js';
import { isPrivateFile } from './project-paths.js';
import { compileAssetTask, projectAssetTask } from './asset-task.js';
import { readWorkspaceImage } from '../assistant/shared/workspace-images.js';

const variableFiles = variableCardHost({ readCharacter, assertCard: assertWritableCard, request, publishCharacter, unconfirmed: COPY.unconfirmed });
export const refreshVariableFiles = variableFiles.refresh;
export const replaceVariableBundle = variableFiles.replace;

export function currentCard() {
    const ctx = getContext(), card = ctx.characters[ctx.characterId];
    if (!card || ctx.groupId) throw new Error(COPY.noCard);
    return card;
}

function assertCard(avatar) {
    if (currentCard().avatar !== avatar) throw new Error(COPY.changedCard);
}

function assertWritableCard(avatar) {
    assertCard(avatar);
    assertCharacterWriteTarget(avatar);
}

async function request(url, body, signal) {
    const response = await fetch(url, { method: 'POST', headers: getRequestHeaders(), body: JSON.stringify(body), signal, cache: 'no-store' });
    if (!response.ok) throw Object.assign(new Error(`${url}: HTTP ${response.status}`), { status: response.status });
    return response;
}

export async function readCharacter(avatar, signal) {
    return (await request('/api/characters/get', { avatar_url: avatar }, signal)).json();
}

export async function readBook(name, signal) {
    return (await request('/api/worldinfo/get', { name }, signal)).json();
}

export function linkedBooks(card) {
    const name = card.avatar.replace(/\.[^.]+$/, '');
    return [...new Set([card.data?.extensions?.world, ...(world_info.charLore?.find(item => item.name === name)?.extraBooks || [])].filter(Boolean))];
}

function parseSettings(content) {
    const value = JSON.parse(content);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(COPY.invalidObject);
    return value;
}

// A mixed save can include a greeting or settings alongside the image task.
// Never overwrite a field the author has already changed in ST's editor.
function syncCardForm(previous, saved) {
    const controls = document.getElementById('form_create')?.elements;
    if (controls?.avatar_url?.value !== saved.avatar) return;
    controls.json_data.value = saved.json_data;
    rebaseFields(previous.data, saved.data, key => controls.namedItem(key)?.value,
        (key, value) => { controls.namedItem(key).value = value; });
}

function publishCharacter(saved, taskBatch) {
    const ctx = getContext(), index = ctx.characters.findIndex(card => card.avatar === saved.avatar);
    if (index < 0) return;
    const previous = ctx.characters[index];
    if (taskBatch?.every(({ target }) => target.kind === 'tasks')) {
        publishCharacterTasks(previous, cardItems(saved.data, 'tasks'));
        return;
    }
    saved.name = DOMPurify.sanitize(saved.name);
    saved.chat = String(saved.chat);
    const greetings = editedGreetings(previous);
    if (greetings) saved.data.alternate_greetings = greetings;
    ctx.characters[index] = saved;
    if (Number(ctx.characterId) !== index) return;
    if (taskBatch) syncCardForm(previous, saved);
    else select_selected_character(index, { switchMenu: false });
}

function readValue(target, card) {
    if (target.kind === 'card') return json(projectCard(card));
    if (target.kind === 'field') return String(card[target.field] || '');
    if (target.kind === 'greeting') return [card.first_mes || '', ...(card.alternate_greetings || [])][target.index] ?? null;
    return null;
}

export async function readTarget(target, signal) {
    if (target.kind === 'design') return await readDesign(target.avatar, signal) ?? '';
    if (target.kind === 'work') return readWorkFile(target.avatar, target.relative, signal);
    if (target.kind === 'world') return projectItem(target, (await readBook(target.book, signal))?.entries?.[target.id]);
    const card = (await readCharacter(target.avatar, signal)).data;
    if (target.kind === 'variables') return projectVariableFiles(target.root, card.extensions?.[CARD_EXTENSION]).find(file => file.path === target.root + target.relative)?.content ?? null;
    if (['card', 'field', 'greeting'].includes(target.kind)) return readValue(target, card);
    const list = cardItems(card, target.kind);
    return projectItem(target, list?.find(item => item.id === target.id));
}

function writeCheck(overwrite) {
    return overwrite ? (file, actual, settings) => !equalText(actual, file.content, settings) : assertUnchanged;
}

function cardItems(card, kind) {
    return kind === 'regex' ? card.extensions?.regex_scripts : card.extensions?.['xiaobaix-tasks']?.tasks;
}

async function prepareCardItem({ target, file, overwrite }, original, patch, signal, checkTask) {
    const { kind, id } = target;
    const previous = cardItems(original, kind)?.find(item => item.id === id) ?? null;
    // Only immutable entries from this one preparation share byte validation.
    const verified = new WeakSet();
    const projected = kind === 'tasks' && previous ? projectAssetTask(previous, verified) : previous;
    const before = previous ? serializeItemDocument(kind, projected, id) : null;
    if (!writeCheck(overwrite)(file, before, kind)) return { content: before, unchanged: true };
    const defaults = kind === 'regex'
        ? { scriptName: id, findRegex: '', replaceString: '', trimStrings: [], placement: [2], disabled: false, markdownOnly: true, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null }
        : { name: id, commands: '', disabled: false, interval: 1, floorType: 'all', triggerTiming: 'chat_changed' };
    const edited = { ...defaults, ...previous, ...itemDocumentValue(kind, file.content), id };
    const next = kind === 'tasks' ? await compileAssetTask(target, previous, edited, readWorkspaceImage, signal,
        { projectedPrevious: projected, verified }) : edited;
    if (kind === 'tasks') checkTask(id, previous);
    const content = serializeItemDocument(kind, kind === 'tasks' ? projectAssetTask(next, verified) : next, id);
    // Arrays replace rather than merge. Keep siblings from the latest server read.
    let list = cardItems(patch, kind);
    if (!list) {
        list = [...(cardItems(original, kind) ?? [])];
        patch.extensions ??= {};
        if (kind === 'regex') patch.extensions.regex_scripts = list;
        else patch.extensions['xiaobaix-tasks'] = { tasks: list };
    }
    const index = list.findIndex(item => item.id === id);
    if (index < 0) list.push(next); else list[index] = next;
    return { content, matches: saved => equalJson(cardItems(saved, kind)?.find(item => item.id === id), next) };
}

function prepareCardText({ target, file, overwrite }, original, patch) {
    const settings = target.kind === 'card', before = readValue(target, original);
    if (!writeCheck(overwrite)(file, before, settings)) return { content: before, unchanged: true };
    if (settings) {
        const value = parseSettings(file.content);
        if (Object.keys(value).some(key => ![...CARD_FIELDS, 'world'].includes(key))) throw new Error(COPY.unsupportedSetting);
        for (const key of CARD_FIELDS) if (Object.hasOwn(value, key)) patch[key] = value[key];
        if (Object.hasOwn(value, 'world')) {
            patch.extensions ??= {};
            patch.extensions.world = value.world;
            // Merge preserves absent fields. Clear only a copy whose link
            // the author explicitly changed, never an unlinked imported book.
            if (original.extensions?.world && value.world !== original.extensions.world && original.character_book) {
                patch.character_book = null;
            }
        }
    } else if (target.kind === 'field') patch[target.field] = file.content;
    else if (target.index === 0) patch.first_mes = file.content;
    else {
        // Reordering in the native dialog also changes what an index means.
        if (editedGreetings(currentCard()) || document.querySelector('dialog[open] .alternate_grettings')) {
            throw new Error(COPY.greetingsEditing);
        }
        const greetings = patch.alternate_greetings ?? [...(original.alternate_greetings ?? [])];
        if (target.index > greetings.length + 1) throw new Error(COPY.greetingGap);
        greetings[target.index - 1] = file.content;
        patch.alternate_greetings = greetings;
    }
    const content = readValue(target, { ...original, ...patch, extensions: { ...original.extensions, ...patch.extensions } });
    return { content, matches: saved => equalText(readValue(target, saved), content, settings)
        && (!settings || patch.character_book !== null || !saved.character_book) };
}

function unconfirmed(cause) {
    return Object.assign(new Error(COPY.unconfirmed, { cause }), { unconfirmed: true });
}

async function readForSave(avatar, signal) {
    const card = await runWithAbortDeadline(deadline => readCharacter(avatar, mergeAbortSignals(signal, deadline)),
        { timeoutMs: CARD_WRITE_TIMEOUT_MS });
    if (card.avatar !== avatar || !card.data) throw new Error(COPY.invalidObject);
    return card;
}

// Only retain fingerprints, never the embedded images, across a lost response.
function pendingTaskCheck(expected) {
    return tasks => expected.every(({ id, digest }) => {
        const actual = tasks.find(task => task.id === id);
        return actual && jsonFingerprint(actual) === digest;
    });
}

// Keep the readback outside the write deadline. A lost response can mean the
// card was already written; a successful HTTP response can also hide a failed write.
async function writeAndVerify(avatar, patch, changes, signal, deferTasks) {
    assertWritableCard(avatar);
    signal?.throwIfAborted();
    let lostResponse;
    try {
        await runWithAbortDeadline(deadline => request('/api/characters/merge-attributes',
            { avatar, data: patch }, mergeAbortSignals(signal, deadline)), { timeoutMs: CARD_WRITE_TIMEOUT_MS });
    } catch (error) {
        // A gateway timeout or upstream failure can arrive after the write.
        if (error.status >= 400 && error.status < 500 && error.status !== 408) throw error;
        lostResponse = error;
    }
    const defer = uncertain => {
        const ids = uncertain.filter(({ target }) => target.kind === 'tasks').map(({ target }) => target.id);
        if (!ids.length) return;
        const matches = lostResponse && pendingTaskCheck(ids.map(id => ({
            id, digest: jsonFingerprint(cardItems(patch, 'tasks').find(task => task.id === id)),
        })));
        deferTasks(ids, matches);
    };
    let saved;
    try {
        signal?.throwIfAborted();
        saved = await readForSave(avatar, signal);
    } catch (cause) {
        defer(changes);
        throw unconfirmed(cause);
    }
    for (const change of changes) {
        if (!change.matches(saved.data)) change.error = unconfirmed(lostResponse);
    }
    defer(changes.filter(change => change.error));
    const confirmed = changes.filter(change => !change.error);
    if (confirmed.length) {
        if (confirmed[0].target.kind === 'gallery') publishGallery(saved, confirmed[0].target.field);
        else publishCharacter(saved, cardItems(patch, 'tasks') ? confirmed : undefined);
    }
    if (confirmed.some(({ target }) => target.kind === 'regex')) allowScopedScripts(saved);
    return confirmed.filter(({ target }) => target.kind === 'tasks').map(({ target }) => target.id);
}

// Patch only our extension in both host snapshots. Re-selecting the character
// would reset text fields the author may still be typing in.
function publishGallery(saved, field) {
    const ctx = getContext();
    const card = ctx.characters.find(entry => entry.avatar === saved.avatar);
    if (!card) return;
    const update = data => { (data.extensions ??= {})[field] = saved.data.extensions[field]; };
    const merge = raw => {
        const json = JSON.parse(raw || saved.json_data);
        update(json.data ??= {});
        return JSON.stringify(json);
    };
    update(card.data ??= {});
    card.json_data = merge(card.json_data);
    const controls = document.getElementById('form_create')?.elements;
    if (controls?.avatar_url?.value === saved.avatar) controls.json_data.value = merge(controls.json_data.value);
}

export async function withCardForPublication(avatar, signal, publish) {
    const result = await runCharacterCardTransaction({
        avatar, signal, taskIds: new Set(), read: readForSave, wholeCard: true,
        run: async saved => ({ source: await publish(saved), changedTaskIds: [] }),
    });
    return result.source;
}

export function saveGalleryBinding(avatar, field, expected, value, signal) {
    return runCharacterCardTransaction({ avatar, signal, taskIds: new Set(), read: readForSave, run: async (snapshot, _check, deferTasks) => {
        assertCard(avatar);
        const original = snapshot.data;
        if (equalJson(original.extensions?.[field], value)) {
            publishGallery(snapshot, field);
            return { changedTaskIds: [] };
        }
        if (!equalJson(original.extensions?.[field], expected)) throw new Error(COPY.conflict);
        const patch = { extensions: { [field]: value } };
        const changes = [{ target: { kind: 'gallery', field }, matches: saved => equalJson(saved.extensions?.[field], value) }];
        const changedTaskIds = await writeAndVerify(avatar, patch, changes, signal, deferTasks);
        return { changedTaskIds, error: changes.find(change => change.error)?.error };
    } }).then(result => {
        if (result.error) throw result.error;
    });
}

export async function saveCardBatch(entries, signal) {
    const avatar = entries[0].target.avatar;
    const taskIds = new Set(entries.filter(({ target }) => target.kind === 'tasks').map(({ target }) => target.id));
    return runCharacterCardTransaction({ avatar, signal, taskIds, read: readForSave, run: async ({ data: original }, checkTask, deferTasks) => {
        assertCard(avatar);
        const patch = {}, outcomes = [];
        for (const entry of entries) {
            signal?.throwIfAborted();
            try {
                const { kind } = entry.target;
                const result = kind === 'regex' || kind === 'tasks'
                    ? await prepareCardItem(entry, original, patch, signal, checkTask)
                    : prepareCardText(entry, original, patch);
                outcomes.push({ ...entry, ...result });
            } catch (error) { outcomes.push({ ...entry, error }); }
        }
        const changes = outcomes.filter(item => item.matches);
        let changedTaskIds = [];
        if (changes.length) {
            try { changedTaskIds = await writeAndVerify(avatar, patch, changes, signal, deferTasks); }
            catch (error) { for (const change of changes) change.error ??= error; }
        }
        return { outcomes, changedTaskIds };
    } });
}

export async function saveFile(target, file, signal, companions = [], overwrite = false) {
    assertCard(target.avatar);
    const needsWrite = writeCheck(overwrite);
    if (isPrivateFile(target)) return savePrivateFile(target, file, signal, needsWrite);
    if (target.kind === 'world') return saveWorldFile(target, file, signal, needsWrite);
    if (target.kind === 'variables') return variableFiles.save(target, file, signal, companions);
    const { outcomes: [result] } = await saveCardBatch([{ target, file, overwrite }], signal);
    if (result.error) throw result.error;
    return result;
}

// Missing and emptied notes have the same empty baseline. An old nonempty
// baseline therefore conflicts with a remote deletion, just like any other edit.
async function savePrivateFile(target, file, signal, needsWrite) {
    if (target.kind === 'work') return saveWorkFile(target, file, signal, needsWrite);
    const before = await readTarget(target, signal);
    const contentToSave = file.content.trim() ? file.content : '';
    if (!needsWrite({ ...file, content: contentToSave }, before, false, file.originalContent ?? '')) return { content: before, unchanged: true };
    await writeDesign(target.avatar, contentToSave, signal);
    const content = await readTarget(target, signal);
    if (!equalText(content, contentToSave)) throw new Error(COPY.unconfirmed);
    return { content };
}

// SillyTavern's leading decorator block supports fallback decorators after an
// unknown decorator. The host parser is private; only activation is inspected here.
function hasActivationDecorator(content) {
    let fallback = false;
    for (let line of String(content || '').split('\n')) {
        if (!line.startsWith('@@')) break;
        if (line.startsWith('@@@')) {
            if (!fallback) continue;
            line = line.slice(1);
        }
        if (line === '@@activate') return true;
        fallback = !['@@activate', '@@dont_activate'].some(decorator => line.startsWith(decorator));
    }
    return false;
}

function worldSaveReceipt(entry, target, unchanged = false) {
    const missingActivationConfig = !entry.disable && !entry.constant && !entry.vectorized
        && !(entry.key || []).some(key => String(key).trim()) && !hasActivationDecorator(entry.content);
    return { content: projectItem(target, entry), ...(unchanged ? { unchanged } : {}),
        ...(missingActivationConfig ? { missingActivationConfig } : {}) };
}

async function saveWorldFile(target, file, signal, needsWrite) {
    const existing = await readBook(target.book, signal), book = existing || { entries: {} };
    const previous = book.entries[target.id] || null;
    if (!needsWrite(file, projectItem(target, previous), target.kind)) return worldSaveReceipt(previous, target, true);
    const edit = itemDocumentValue(target.kind, file.content);
    const next = { ...structuredClone(newWorldInfoEntryTemplate), ...previous, ...edit, uid: target.id };
    book.entries[target.id] = next;
    if (book.originalData?.entries) {
        let original = book.originalData.entries.find(item => item.id === target.id || item.uid === target.id);
        if (!original) {
            original = { id: target.id, uid: target.id, keys: [], content: '', insertion_order: next.order, enabled: !next.disable, extensions: {} };
            book.originalData.entries.push(original);
        }
        original.uid = target.id;
    }
    for (const [key, value] of Object.entries(next)) {
        if (originalWIDataKeyMap[key]) setWIOriginalDataValue(book, target.id, originalWIDataKeyMap[key], value);
    }
    for (const [key, value] of Object.entries({ enabled: !next.disable, 'extensions.group': next.group,
        'extensions.outlet_name': next.outletName, 'extensions.useProbability': next.useProbability,
        'extensions.selectiveLogic': next.selectiveLogic })) setWIOriginalDataValue(book, target.id, key, value);
    assertCard(target.avatar);
    await request('/api/worldinfo/edit', { name: target.book, data: book }, signal);
    const saved = await readBook(target.book, signal);
    if (!equalJson(saved?.entries?.[target.id], next)) throw new Error(COPY.unconfirmed);
    worldInfoCache.set(target.book, saved);
    const ctx = getContext();
    await ctx.eventSource.emit(ctx.eventTypes.WORLDINFO_UPDATED, target.book, saved);
    await updateWorldInfoList();
    return worldSaveReceipt(next, target);
}
