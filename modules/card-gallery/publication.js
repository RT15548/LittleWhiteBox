import { assertCharacterWriteTarget } from '../../shared/common/character-write.js';
import { equalJson, equalText } from '../card-workspace/comparison.js';
import { captureEditor, editorFields } from '../card-workspace/editor-fields.js';
import { request } from './sprites.js';
import { splitPortrait } from './charx.js';
import { embeddedWorld } from './embedded-world.js';

const UNSAVED = '酒馆未确认角色卡保存成功。请打开当前角色，保存后再导出。';
const STALE = '角色卡已在别处更新，请重新载入角色后再导出。';
const WORLD = '关联世界书与卡内内容不一致，请确认世界书已保存并正确关联后再导出。';

// These fields have their own inputs. All other extensions (including
// portable images and gallery bindings) come from the hidden JSON field.
function hiddenExtensions(data) {
    const rest = { ...data?.extensions };
    for (const key of ['world', 'fav', 'depth_prompt', 'talkativeness']) delete rest[key];
    return rest;
}

// An edit event can follow an HTTP 200 with an unchanged file. Check the
// submitted fields against the raw readback, then verify the exported PNG.
export async function publicationSource(stored, signal, save, worldInfoCache) {
    const { avatar } = stored;
    assertCharacterWriteTarget(avatar);
    signal?.throwIfAborted();
    const form = document.getElementById('form_create');
    const ctx = SillyTavern.getContext();
    const { eventSource, eventTypes } = ctx;
    const before = ctx.characters[ctx.characterId];
    if (ctx.groupId || before?.avatar !== avatar || form?.getAttribute('actiontype') !== 'editcharacter'
        || form.elements.avatar_url.value !== avatar || !form.elements.json_data.value) throw new Error(UNSAVED);
    // The native save writes the whole form. Don't publish an old editor
    // snapshot over a card that was changed by another client.
    const hidden = hiddenExtensions(JSON.parse(form.elements.json_data.value).data);
    if (!equalJson(hidden, hiddenExtensions(stored.data))
        || (before.json_data !== stored.json_data && !equalJson(JSON.parse(before.json_data).data, stored.data))) throw new Error(STALE);
    if (form.elements.avatar?.files?.length) throw new Error('请先保存新头像，再导出作品。');
    const submitted = captureEditor(form.elements, before.data);
    const world = submitted.fields.world;
    let saved;
    const edited = ({ detail }) => {
        if (detail.character?.avatar === avatar && detail.character !== before) saved = detail.character.json_data;
    };
    eventSource.on(eventTypes.CHARACTER_EDITED, edited);
    try { await save(); }
    finally { eventSource.removeListener(eventTypes.CHARACTER_EDITED, edited); }
    signal?.throwIfAborted();
    if (!saved || form.elements.avatar_url.value !== avatar) throw new Error(UNSAVED);
    // Extensions can add defaults to the in-memory character during the event.
    const persisted = JSON.parse(saved).data;
    const fields = editorFields(persisted);
    const greetings = persisted.alternate_greetings ?? [];
    if (Object.entries(submitted.fields).some(([key, value]) => !equalText(value, fields[key]))
        || !equalJson(hidden, hiddenExtensions(persisted))
        || submitted.greetings.length !== greetings.length
        || submitted.greetings.some((text, index) => !equalText(text, greetings[index]))
        || !equalJson(submitted, captureEditor(form.elements, before.data))) throw new Error(UNSAVED);
    const response = await request('/api/characters/export', { avatar_url: avatar, format: 'png' }, signal);
    const source = splitPortrait(new Uint8Array(await response.arrayBuffer()));
    const data = source.card.data;
    // Native export clears the private favourite flag.
    const expected = { ...persisted, extensions: { ...persisted.extensions, fav: false } };
    if (!equalJson(data, expected)) throw new Error(STALE);
    if ((data.extensions?.world || '') !== world) throw new Error(WORLD);
    if (world) {
        const live = await (await request('/api/worldinfo/get', { name: world }, signal)).json();
        // The editor updates this cache before its debounced write reaches disk.
        const editing = worldInfoCache.get(world);
        if (editing && !equalJson(editing.entries, live.entries)) throw new Error(WORLD);
        if (!live.entries || !equalJson(data.character_book, embeddedWorld(world, live.entries))) throw new Error(WORLD);
    }
    return source;
}
