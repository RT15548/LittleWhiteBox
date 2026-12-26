import { binding, fingerprint, linkFor, same } from './model.js';
import { request } from './sprites.js';
import { current, inspectCards, installBook } from './service.js';

// Overlapping picker, drop and gallery imports share the names already
// claimed, even if a character was created but the list refresh failed.
// Drop the reservation set as soon as the last queued import settles.
let importing;
export function queueWorkImport(work) {
    const batch = importing?.batch ?? {};
    const result = (importing?.tail ?? Promise.resolve()).then(() => work(batch));
    const release = () => {
        if (importing === job) importing = undefined;
    };
    const job = { batch, tail: result.then(release, release) };
    importing = job;
    return result;
}

export function replacement(previous, book) {
    if (!previous || fingerprint(previous) === fingerprint(book)) return;
    const verb = previous.version > book.version ? '回退' : '更新';
    const warning = '将' + verb + '已安装的 v' + previous.version + ' 图库，覆盖本地修改，影响所有共用角色。';
    return { verb, warning };
}

// A lost response can mean that the character already exists. Never offer
// "retry import" for a result that needs checking or just a gallery repair.
export class CheckCharacterError extends Error {}

async function createCharacter(file) {
    const form = new FormData();
    form.set('avatar', file, 'card.charx');
    form.set('file_type', 'charx');
    form.set('user_name', SillyTavern.getContext().name1);
    let result;
    try {
        result = await (await request('/api/characters/import', form)).json();
    } catch (cause) {
        throw new CheckCharacterError('请先刷新酒馆查看角色列表。若角色已创建，只需在图库中继续安装图片，请勿重复导入。', { cause });
    }
    if (!result?.file_name || result.error) throw new Error('酒馆未能创建角色，原图库保持不变。');
    return result.file_name + '.png';
}

// Both hosts silently use an installed namesake instead of asking about
// the embedded book. Reserve names across the batch, before any card opens.
async function occupiedWorlds(signal, progress) {
    const { world_names: names } = await (await request('/api/settings/get', {}, signal)).json();
    if (!Array.isArray(names)) throw new Error('无法核对已有世界书，请刷新酒馆后再导入。');
    const occupied = new Set(names.map(name => name.toLowerCase()));
    // 1.14 omits world on lazy rows; 1.19 includes it even when empty.
    await inspectCards(SillyTavern.getContext().characters, signal, card => {
        for (const name of [card.data?.extensions?.world, card.data?.character_book?.name]) {
            if (typeof name === 'string' && name) occupied.add(name.toLowerCase());
        }
    }, card => card.data?.extensions?.world === undefined, progress);
    return occupied;
}

async function reserveWorld(world, batch, signal, progress) {
    if (!world) return;
    const reserved = batch.worlds ??= await occupiedWorlds(signal, progress);
    const base = world.replace(/[\\/:*?"<>|\x00-\x1f\x80-\x9f]/g, '').trim() || '随卡世界书';
    // ST truncates filenames at 255 UTF-8 bytes including ".json". Leave
    // room for a disambiguating suffix, even for four-byte characters.
    const short = Array.from(base).slice(0, 55).join('');
    let name = new TextEncoder().encode(base).length <= 250 ? base : short;
    for (let i = 2; reserved.has(name.toLowerCase()); i++) name = short + '（' + i + '）';
    reserved.add(name.toLowerCase());
    return name;
}

export async function installCharacter(previous, { book, images, character }, { progress, signal, generating, creating, batch }) {
    const checkIdle = () => {
        signal.throwIfAborted();
        if (generating()) throw new Error('请等酒馆回复结束后再导入作品。');
    };
    checkIdle();
    const world = await reserveWorld(character.world, batch, signal, progress);
    const file = await character.upload(world);
    let avatar;
    try {
        await installBook(previous, book, images, progress, signal, async claim => {
            checkIdle();
            if (claim && !await claim()) {
                throw new CheckCharacterError('这份作品已尝试创建角色。请刷新查看角色列表：已有角色时在「待处理」中仅安装图库；确认没有创建时，放弃这次修改再导入。');
            }
            creating();
            avatar = await createCharacter(file);
            const saved = await (await request('/api/characters/get', { avatar_url: avatar }, signal)).json();
            if (saved.avatar !== avatar || !same(binding(saved), linkFor(book))) {
                throw new CheckCharacterError('角色已创建，但图库关联不符。请刷新后检查角色卡，原图库保持不变。');
            }
            if (world && (saved.data.character_book?.name !== world || (character.linked && saved.data.extensions.world !== world))) {
                throw new CheckCharacterError('角色已创建，但世界书关联不符。请刷新后检查角色卡，原图库保持不变。');
            }
        });
    } catch (cause) {
        if (!avatar || cause instanceof CheckCharacterError) throw cause;
        throw new CheckCharacterError('角色已创建。请刷新后打开「' + character.name + '」，在角色卡图库的「待处理」中继续安装图片，无需重新导入角色。', { cause });
    }
    const renamed = world && world !== character.world;
    const notice = renamed ? '原世界书已保留，随卡世界书改名为「' + world + '」。' : '';
    return { avatar, name: character.name, link: linkFor(book), notice };
}

export async function openImported(imported, { signal, generating, importTags, stay }) {
    const { avatar, link, name } = imported.at(-1);
    const openManually = '角色和图库已导入。请刷新酒馆，从角色列表打开「' + name + '」。';
    try {
        const ctx = SillyTavern.getContext();
        await ctx.getCharacters();
        if (importTags) {
            for (const item of imported) {
                const card = SillyTavern.getContext().characters.find(card => card.avatar === item.avatar);
                if (card && !signal.aborted) await importTags(card);
            }
        }
        if (stay?.()) return;
        const target = SillyTavern.getContext().characters.findIndex(card => card.avatar === avatar);
        if (target !== -1 && !generating() && !signal.aborted) await ctx.selectCharacterById(target);
        if (current()?.avatar === avatar && same(binding(current()), link)) return;
    } catch (cause) {
        throw new CheckCharacterError(openManually, { cause });
    }
    throw new CheckCharacterError(openManually);
}

export function installWork(previous, incoming, options) {
    const start = current()?.avatar;
    return queueWorkImport(async batch => {
        const installed = await installCharacter(previous, incoming, { ...options, batch });
        await openImported([installed], { ...options, stay: () => options.stay?.() || current()?.avatar !== start });
        return installed;
    });
}
