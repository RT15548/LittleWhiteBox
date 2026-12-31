import {
    MAP_VERSION, addScene, checkInside, checkNodes, currentScene, editBase, hasText, initialRole, isEntrance, mapErrors, newMapId,
    reconcileLocation, sceneById, sceneContent, siteById, sitesIn, uniqueByName,
} from './outline-map.js';
import { splitMaps } from './outline-map-import.js';

const badCollection = '请检查每张局部地图的名称和内容，原地图已保留。';
const conflict = '编辑期间相关数据已变化。草稿已保留，请对照最新内容后再保存。';
const badBackup = '请粘贴完整的地图备份，或带有原编号的大地图、局部地图列表。';
const unknownId = '编号与当前地图不符。新增时请去掉编号；找回已删除的地图请用「地图备份与恢复」。';

export function checkEditBase(store, { key, base }) {
    if (base !== editBase(key, store.outlineData, store.playerLocation)) {
        throw Object.assign(new Error(conflict), { mapConflict: true });
    }
}

// Only a confirmed invitation can create a meeting. Pasting an older list
// into a new editor must not bring a completed appointment back.
export function checkMeetings(maps, contacts) {
    const pending = (maps.contacts ?? []).filter(c => c.waitingAt);
    for (const contact of contacts ?? []) {
        if (!contact.waitingAt) continue;
        const index = pending.findIndex(c => c.worldbook === contact.worldbook &&
            c.worldbookUid === contact.worldbookUid && (c.worldbookUid || c.name === contact.name) &&
            JSON.stringify(c.waitingAt) === JSON.stringify(contact.waitingAt));
        if (index === -1) throw new Error('联络人的约定已经变化，请保留最新的约定或重新邀请。');
        pending.splice(index, 1);
    }
}

function editOutdoor(maps, value, restore = false) {
    const incoming = value == null ? [] : value.nodes;
    if (!Array.isArray(incoming)) throw new Error('请保留大地图的地点列表。要清空地点，请把列表改为 []。');
    checkNodes(incoming, false);
    const ids = new Set();
    const nodes = incoming.map(node => {
        const existing = node.id == null ? uniqueByName(sitesIn(maps), node.name) : siteById(maps, node.id);
        if (restore && (!hasText(node.id) || sceneById(maps, node.id))) throw new Error(badBackup);
        if (!restore && node.id != null && !existing) throw new Error(unknownId);
        if (node.id == null && !existing && sitesIn(maps).some(site => site.name === node.name)) {
            throw new Error(mapErrors.duplicateSite);
        }
        if (!restore && !uniqueByName(incoming, node.name) && existing?.name !== node.name) throw new Error(mapErrors.duplicateSite);
        const id = node.id ?? existing?.id ?? newMapId();
        if (ids.has(id)) throw new Error('多个地点使用了同一个编号，请检查大地图。');
        ids.add(id);
        return { ...node, id };
    });

    for (const scene of maps.indoor) {
        if (!scene.siteId) continue;
        const site = nodes.find(node => node.id === scene.siteId);
        if (!site) {
            scene.siteId = null;
            scene.role = null;
        } else if (scene.role === 'site') scene.inside.name = site.name;
    }
    maps.outdoor = value == null ? null : { ...value, nodes };
    for (const contact of maps.contacts ?? []) {
        if (typeof contact.waitingAt === 'string' && !ids.has(contact.waitingAt)) delete contact.waitingAt;
    }
    if (typeof maps.cardWaitingAt === 'string' && !ids.has(maps.cardWaitingAt)) delete maps.cardWaitingAt;
}

function singleEdit(store, single) {
    const maps = store.outlineData;
    const current = currentScene(store);
    const inside = checkInside(single);
    if (single.parentLocation !== undefined && single.parentLocation !== (current?.node?.name ?? null)) {
        throw new Error('这张地图与当前位置不在同一地点，请先前往对应场景再编辑。');
    }
    if (current?.map) {
        if (current.name !== inside.name) throw new Error('这张地图和当前场景不同，请先前往对应场景再编辑。');
        sceneById(maps, current.id).inside = inside;
        return;
    }
    const site = current?.node;
    const role = initialRole(site, inside.name);
    if (role === 'entry' && maps.indoor.some(scene => scene.siteId === site.id && scene.inside.name === inside.name)) {
        throw new Error(mapErrors.duplicateScene);
    }
    store.playerLocation = addScene(maps, inside, site?.id, role).id;
}

// The 3.4.7 editor exported a dictionary keyed by destination. Resolve it
// only on paste; normal edits carry the immutable IDs in the JSON.
function importCollection(maps, visits, single) {
    const entries = visits.map(([key, value]) => {
        if (!hasText(key) || !value || typeof value !== 'object') throw new Error(badCollection);
        const name = value.parentLocation === undefined ? key : value.parentLocation;
        const site = uniqueByName(sitesIn(maps), name);
        if (!site && value.parentLocation != null) throw new Error('找不到所属地点，请检查地点名称。');
        const inside = { ...value, name: hasText(value.name) ? value.name : key };
        const role = value.parentLocation === undefined ? initialRole(site, inside.name) : site ? 'room' : null;
        const siteId = site?.id ?? null;
        const matches = maps.indoor.filter(s => s.siteId === siteId && s.role === role && s.inside.name === inside.name);
        return { id: matches.length === 1 ? matches[0].id : undefined, inside, siteId, role };
    });
    if (single) entries.push({ inside: single, siteId: null, role: null });
    return entries;
}

// A backup can contain unfinished scenes from an older visit. Restore
// their exact item data; validate new or edited content, not untouched items.
function editedContent(value, previous, restore) {
    if (!hasText(value?.name)) throw new Error(badCollection);
    if (restore) return sceneContent(value);
    if (!previous) return checkInside(value);
    if (hasText(previous.description) && !hasText(value.description)) throw new Error(mapErrors.invalidScene);
    if (value.nodes != null && JSON.stringify(previous.nodes) !== JSON.stringify(value.nodes)) checkNodes(value.nodes, false);
    return sceneContent(value);
}

function checkedScenes(maps, entries, restore = false) {
    const ids = new Set(sitesIn(maps).map(site => site.id));
    const rooms = new Set();
    const entrances = new Set();
    return entries.map(entry => {
        if (!entry?.inside || ![null, 'site', 'entry', 'room'].includes(entry.role)) throw new Error(badCollection);
        const previous = sceneById(maps, entry.id);
        if (restore && !hasText(entry.id)) throw new Error(badBackup);
        if (!restore && entry.id != null && !previous) throw new Error(unknownId);
        const id = entry.id ?? newMapId();
        if (ids.has(id)) throw new Error(badCollection);
        ids.add(id);
        const inside = editedContent(entry.inside, previous?.inside, restore);
        const { siteId, role } = entry;
        if (siteId === null && role === null) return { id, siteId, role, inside };
        if (!hasText(siteId) || !role) throw new Error(badCollection);
        const site = siteById(maps, siteId);
        if (!site) {
            if (restore) return { id, siteId: null, role: null, inside };
            throw new Error('找不到「' + inside.name + '」所属的大地图地点，请检查局部地图。');
        }
        if (isEntrance(entry)) {
            if (entrances.has(siteId)) throw new Error('一个地点只能有一个主场景。');
            entrances.add(siteId);
        }
        if (role === 'site') {
            if (restore) inside.name = site.name;
            if (inside.name !== site.name) throw new Error('请在大地图中给地点本身改名。');
        } else {
            const key = JSON.stringify([siteId, inside.name]);
            if (rooms.has(key)) throw new Error(mapErrors.duplicateScene);
            rooms.add(key);
        }
        return { id, siteId, role, inside };
    });
}

function editIndoor(store, value) {
    const maps = store.outlineData;
    let entries = value;
    if (!Array.isArray(value)) {
        if (value?.mapVersion != null || value?.inside || Array.isArray(value?.indoor)) throw new Error(badCollection);
        const { single, visits } = splitMaps(value);
        if (single && !visits.length) return singleEdit(store, single);
        entries = importCollection(maps, visits, single);
    }
    maps.indoor = checkedScenes(maps, entries);
}

export function editMaps(store, { key, value }) {
    const before = currentScene(store);
    if (key === 'outdoor') editOutdoor(store.outlineData, value);
    else editIndoor(store, value);
    reconcileLocation(store, before);
}

function changeCounts(before, after) {
    const old = new Map(before.map(item => [item.id, item]));
    let added = 0, changed = 0;
    for (const item of after) {
        if (!old.has(item.id)) added++;
        else if (JSON.stringify(old.get(item.id)) !== JSON.stringify(item)) changed++;
        old.delete(item.id);
    }
    return { added, changed, removed: old.size };
}

// Preview and confirmation apply exactly the same restore on a private job.
// Never restore a player, a story, contacts or invitations from a map export.
export function restoreMaps(store, value) {
    const original = store.outlineData;
    const before = currentScene(store);
    const maps = structuredClone(original);
    if (Array.isArray(value)) {
        maps.indoor = checkedScenes(maps, value, true);
    } else if (value?.mapVersion === MAP_VERSION && Object.hasOwn(value, 'outdoor') && Array.isArray(value.indoor)) {
        editOutdoor(maps, value.outdoor, true);
        maps.indoor = checkedScenes(maps, value.indoor, true);
    } else if (value?.mapVersion == null && Array.isArray(value?.nodes) && !Object.hasOwn(value, 'indoor')) {
        editOutdoor(maps, value, true);
    } else throw new Error(badBackup);
    store.outlineData = maps;
    reconcileLocation(store, before);
    const meetings = d => Number(!!d.cardWaitingAt) + (d.contacts ?? []).filter(c => c.waitingAt).length;
    return {
        sites: changeCounts(sitesIn(original), sitesIn(maps)),
        scenes: changeCounts(original.indoor, maps.indoor),
        hidden: maps.indoor.filter(s => !s.siteId).length,
        cancelled: meetings(original) - meetings(maps),
        clearsStory: !!original.sceneSetup && !maps.sceneSetup,
        location: currentScene(store)?.label,
    };
}
