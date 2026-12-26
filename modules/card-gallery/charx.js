import { strFromU8, strToU8, zipSync } from '../../libs/fflate.mjs';
import { detectImageMime } from '../draw/shared/image-collection.js';
import { binding, CONFLICT, FIELD, FORMATS, linkFor, same, zipPath } from './model.js';

export const CARD = 'card.json';
export const ICON = 'assets/icon/images/main.png';
const TYPE = 'x_lwb_gallery';
export const ART = 'assets/' + TYPE + '/';
export const INVALID_CHARX = '无法读取完整作品。请选择从角色卡图库导出的 CharX 文件。';
const BAD_CARD = '无法读取角色卡或头像，请在酒馆保存角色卡后重试。';
const encode = card => strToU8(JSON.stringify(card));
const spec = { spec: 'chara_card_v3', spec_version: '3.0' };

// One native PNG export gives us both the shareable card and its exact
// portrait. Keep the pixels lossless, without the card or image text tags.
export function splitPortrait(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    if (detectImageMime(bytes) !== 'image/png') throw new Error(BAD_CARD);
    const parts = [bytes.subarray(0, 8)];
    let card;
    for (let start = 8; start + 12 <= bytes.length;) {
        const end = start + view.getUint32(start) + 12;
        if (end > bytes.length) throw new Error(BAD_CARD);
        const type = strFromU8(bytes.subarray(start + 4, start + 8));
        if (type === 'tEXt' && strFromU8(bytes.subarray(start + 8, start + 13)) === 'ccv3\0') {
            const text = atob(strFromU8(bytes.subarray(start + 13, end - 4)));
            const utf8 = new Uint8Array(text.length);
            for (let i = 0; i < text.length; i++) utf8[i] = text.charCodeAt(i);
            card = JSON.parse(strFromU8(utf8));
        }
        if (!['tEXt', 'zTXt', 'iTXt', 'eXIf'].includes(type)) parts.push(bytes.subarray(start, end));
        if (type === 'IEND' && card?.data?.name) return { card, portrait: new Blob(parts, { type: 'image/png' }) };
        start = end;
    }
    throw new Error(BAD_CARD);
}

// The spelling of embeded:// is part of the Character Card V3 format.
const icon = { type: 'icon', name: 'main', uri: 'embeded://' + ICON, ext: 'png' };
const asset = item => ({ type: TYPE, name: item.key, uri: 'embeded://' + ART + zipPath(item), ext: FORMATS[item.mime] });
const archiveUri = entry => /^(?:embeded:\/\/|embedded:\/\/|__asset:)/i.test(entry.uri?.trim());

export async function characterEntries({ card, portrait }, book, owner) {
    if (!same(binding(card), owner.link) || owner.link?.id !== book.id) throw new Error(CONFLICT);
    const data = { group_only_greetings: [], ...card.data };
    if (data.character_book === null) delete data.character_book;
    const extra = (data.assets ?? []).filter(entry => entry.type !== TYPE
        && !(entry.type === 'icon' && (entry.name === 'main' || entry.uri === 'ccdefault:')));
    if (extra.some(archiveUri)) throw new Error('角色卡还引用了其他包内素材。请先整理这些素材，以免导出时丢失。');
    data.assets = [icon, ...book.items.map(asset), ...extra];
    data.extensions = { ...data.extensions, [FIELD]: linkFor(book) };
    return new Map([[CARD, encode({ ...spec, data })], [ICON, new Uint8Array(await portrait.arrayBuffer())]]);
}

export async function readCharacterEntries(read, book, inspect) {
    const card = JSON.parse(await (await read(CARD)).text());
    const data = card.data, link = binding(card);
    if (card.spec !== spec.spec || card.spec_version !== spec.spec_version
        || typeof data?.name !== 'string' || !data.name.trim() || !Array.isArray(data.assets)
        || link?.id !== book.id || link.version !== book.version || !same(link.keys, linkFor(book).keys)) throw new Error(INVALID_CHARX);
    const expected = [icon, ...book.items.map(asset)];
    for (const [i, entry] of expected.entries()) {
        const actual = data.assets[i];
        if (Object.keys(entry).some(key => actual?.[key] !== entry[key])) throw new Error(INVALID_CHARX);
    }
    const extra = data.assets.slice(expected.length);
    if (extra.some(entry => entry.type === TYPE || archiveUri(entry))) throw new Error(INVALID_CHARX);
    const image = await read(ICON);
    if (detectImageMime(new Uint8Array(await image.slice(0, 8).arrayBuffer())) !== 'image/png') throw new Error(INVALID_CHARX);
    const portrait = image.slice(0, image.size, 'image/png');
    await inspect(portrait);
    // Both host versions import the icon. Do not send gallery bytes a second
    // time or let newer hosts store renamed copies in the chat image folder.
    data.assets = [icon, ...extra];
    const linked = data.extensions.world;
    const world = data.character_book && (linked || data.character_book.name || data.name + "'s Lorebook");
    if (world && typeof world !== 'string') throw new Error(INVALID_CHARX);
    return {
        name: data.name,
        world,
        linked: Boolean(linked),
        async upload(name = world) {
            const payload = { ...data };
            if (name) {
                payload.character_book = { ...data.character_book, name };
                if (linked) payload.extensions = { ...data.extensions, world: name };
            }
            const zip = zipSync({ [CARD]: encode({ ...spec, data: payload }), [ICON]: new Uint8Array(await portrait.arrayBuffer()) }, { level: 0 });
            return new Blob([zip], { type: 'application/zip' });
        },
    };
}
