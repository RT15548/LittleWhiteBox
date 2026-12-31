import { MAP_VERSION, addScene, checkNodes, createOutdoor, hasText, initialRole, sceneContent, sitesIn, uniqueByName } from './outline-map.js';

// Unversioned boards through 3.4.7. Retire with unversioned chat imports.
// 3.4.0 saved an initial world reply, then the frame's flattened dictionaries.
// 3.4.7 also allowed a pasted single map, with later visits appended as keys.
const record = value => !!value && typeof value === 'object' && !Array.isArray(value);
const unreadable = '旧存档中有无法识别的地图，已保留原数据。';

function singleMap(value) {
    return record(value) && (typeof value.description === 'string' || typeof value.name === 'string' || Array.isArray(value.nodes));
}

export function splitMaps(value) {
    if (value == null) return { visits: [] };
    if (!record(value)) throw new Error(unreadable);
    if (!singleMap(value)) return { visits: Object.entries(value) };
    const single = { ...value };
    const visits = [];
    for (const [key, item] of Object.entries(value)) {
        if (!singleMap(item)) continue;
        visits.push([key, item]);
        delete single[key];
    }
    return { visits, single };
}

function unpack(data, nextId) {
    const nested = [data.maps, data.world?.maps].filter(value => value != null);
    for (const maps of nested) {
        if (!record(maps) || Object.keys(maps).some(key => !['outdoor', 'inside', 'indoor'].includes(key))) {
            throw new Error(unreadable);
        }
    }
    // A frame save could include both its flat map and the original world.
    // Do not let an empty flat list hide sites that exist only in the latter.
    const sources = [data, ...nested];
    let outdoor;
    for (const layer of sources) {
        const map = layer.outdoor;
        if (map == null) continue;
        if (!record(map)) throw new Error(unreadable);
        checkNodes(map.nodes ?? [], false);
        const nodes = (map.nodes ?? []).map(node => {
            if (typeof node.distant !== 'string') return node;
            const distant = Number(node.distant);
            return Number.isFinite(distant) && distant > 0 ? { ...node, distant } : node;
        });
        const prior = outdoor?.nodes ?? [];
        const seen = new Set(prior.map(node => JSON.stringify(node)));
        outdoor = { ...map, ...outdoor, nodes: [...prior, ...nodes.filter(node => !seen.has(JSON.stringify(node)))] };
    }
    const next = { ...data, outdoor: createOutdoor(outdoor, nextId), indoor: [], mapVersion: MAP_VERSION };
    delete next.maps;
    delete next.inside;
    delete next.playerLocation;
    if (data.world?.maps) {
        next.world = { ...data.world };
        delete next.world.maps;
    }
    next.contacts ??= [];
    next.strangers ??= [];
    return { next, sources };
}

export function importBoard(original, sourceId) {
    // A player can copy a backup before making their first change. Reopening
    // the same unmodified source must reproduce every link in that backup.
    let serial = 0;
    const nextId = () => sourceId + '-' + ++serial;
    const board = structuredClone(original);
    const data = board.outlineData;
    const { next, sources } = unpack(data, nextId);
    const sites = sitesIn(next);
    const initial = data.playerLocation || sites.find(n => n.type === 'home')?.name || sites[0]?.name || board.playerLocation;
    const location = !data.indoor && (sources.length > 1 || data.inside)
        ? initial
        : board.playerLocation;
    const destinations = new Map();
    function restore(key, raw) {
        // 3.4.0 accepted any truthy local_map. Keep the contents when a
        // visit supplied just text or items instead of a complete scene.
        const inside = record(raw) ? sceneContent(raw) : Array.isArray(raw) ? { nodes: raw } : { description: raw };
        if (!hasText(inside.name)) inside.name = hasText(key) ? key : '未命名场景';
        // A second copy with a different description must remain recoverable,
        // even if both storage layers used the same destination.
        const first = key && !destinations.has(key);
        const site = first && uniqueByName(sites, key);
        const scene = addScene(next, inside, site?.id, initialRole(site, inside.name), nextId());
        if (first) destinations.set(key, scene.id);
        return scene.id;
    }

    const loose = [];
    for (const layer of sources) {
        const { visits, single } = splitMaps(layer.indoor);
        for (const [key, map] of visits) restore(key, map);
        if (single) loose.push(single);
    }
    for (const layer of sources) {
        if (layer.inside != null) restore(initial, layer.inside);
    }
    // A mixed map's current location belongs to the last visit. The original
    // loose map has no recorded owner; never attach it to that visit.
    let only;
    for (const single of loose) {
        const standalone = !destinations.size && loose.length === 1;
        const id = restore(standalone ? location : null, single);
        if (standalone) only = id;
    }
    board.playerLocation = destinations.get(location) ?? only ?? uniqueByName(sites, location)?.id ?? null;
    board.outlineData = next;

    // An ambiguous appointment is preserved as unassigned, not silently
    // transferred to the first of two sites with the same name.
    const meeting = name => uniqueByName(sites, name)?.id ?? { name };
    if (next.cardWaitingAt) next.cardWaitingAt = meeting(next.cardWaitingAt);
    for (const contact of next.contacts) {
        if (!contact.waitingAt) continue;
        // These versions copied the future destination into location too.
        if (contact.location === contact.waitingAt) delete contact.location;
        contact.waitingAt = meeting(contact.waitingAt);
    }
    return board;
}
