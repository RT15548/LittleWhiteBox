// Location IDs are private to one chat. A player holds exactly one ID (or
// null): an outdoor site without a scene, or a scene with an optional site.
// A site has at most one default destination: its own scene or a specific
// entry room. The role lives with the scene so a rename survives reload.
export const MAP_VERSION = 2;
export const unlocated = '暂未定位';
export const mapErrors = {
    changed: '目标地点已变化，请重新选择。',
    position: '请选择方位，并填写大于零的距离。',
    duplicateSite: '大地图上已有这个地点，请修改名称或选择关联。',
    duplicateScene: '这里已有同名场景，请换一个名称。',
    occupied: '这个地点已有自己的地图。请作为内部房间关联，或选择其他地点。',
    invalidScene: '局部地图缺少地点名称或描述。',
    invalidNodes: '地图缺少有效地点，请检查生成模板。',
};

export const directions = {
    north: { label: '北', vector: [0, -1] },
    northeast: { label: '东北', vector: [1, -1] },
    east: { label: '东', vector: [1, 0] },
    southeast: { label: '东南', vector: [1, 1] },
    south: { label: '南', vector: [0, 1] },
    southwest: { label: '西南', vector: [-1, 1] },
    west: { label: '西', vector: [-1, 0] },
    northwest: { label: '西北', vector: [-1, -1] },
};

export function validPosition(site) {
    return typeof site?.position === 'string' && Object.hasOwn(directions, site.position)
        && Number.isFinite(site.distant) && site.distant > 0;
}

export const hasText = value => typeof value === 'string' && !!value.trim();
export const newMapId = () => crypto.getRandomValues(new Uint32Array(4)).join('-');

export function checkNodes(nodes, required = true) {
    if (!Array.isArray(nodes) || (required && !nodes.length) || !nodes.every(node => hasText(node?.name))) {
        throw new Error(mapErrors.invalidNodes);
    }
}

// The model and a pasted single map own content, never identity or placement.
export function checkInside(value) {
    if (!hasText(value?.name) || !hasText(value.description)) throw new Error(mapErrors.invalidScene);
    if (value.nodes != null) checkNodes(value.nodes, false);
    return sceneContent(value);
}

export function sceneContent(value) {
    const inside = { ...value };
    for (const key of ['id', 'siteId', 'role', 'primary', 'parentLocation']) delete inside[key];
    return inside;
}

export const sitesIn = maps => maps.outdoor?.nodes ?? [];
export const siteById = (maps, id) => sitesIn(maps).find(site => site.id === id);
export const sceneById = (maps, id) => maps.indoor.find(scene => scene.id === id);
export const isEntrance = scene => scene.role === 'site' || scene.role === 'entry';
export const initialRole = (site, name) => site ? (name === site.name ? 'site' : 'entry') : null;

export function uniqueByName(items, name) {
    const matches = items.filter(item => item.name === name);
    return matches.length === 1 ? matches[0] : null;
}

export function sceneAt(maps, id) {
    const scene = sceneById(maps, id);
    const node = siteById(maps, scene ? scene.siteId : id);
    if (!scene && !node) return null;
    const map = scene?.inside ?? null;
    const name = map?.name ?? node.name;
    const role = scene ? scene.role : 'site';
    const label = node && role !== 'site' ? node.name + ' › ' + name : name;
    return { id, node, map, name, label, role };
}

// A site's entrance can originally be a more specific scene (e.g. 校门口).
export function entrance(maps, site) {
    const main = maps.indoor.find(s => s.siteId === site.id && isEntrance(s));
    return sceneAt(maps, main?.id ?? site.id);
}

export function currentScene(store) {
    return sceneAt(store.outlineData, store.playerLocation);
}

// Map edits change what is displayed at a site without constituting a trip.
// Only removal of the occupied scene ends the story taking place there.
export function reconcileLocation(store, previous) {
    const maps = store.outlineData;
    const current = currentScene(store);
    if (current?.map) return;
    if (!current && previous) maps.sceneSetup = null;
    const site = current?.node ?? siteById(maps, previous?.node?.id);
    store.playerLocation = site ? entrance(maps, site).id : null;
}

export function sceneTarget(scene) {
    return { id: scene.id, siteId: scene.node?.id ?? null };
}

export function resolveTarget(maps, target) {
    if (!target) return null;
    const scene = sceneAt(maps, target.id);
    if (!scene || (scene.node?.id ?? null) !== target.siteId) return null;
    if (!scene.map && entrance(maps, scene.node).map) return null;
    return scene;
}

export function scenesIn(maps) {
    return maps.indoor.map(scene => sceneAt(maps, scene.id));
}

export function mapDirectory(maps) {
    return sitesIn(maps).map(({ id, name, position, distant, info }) => ({
        name, position, distant, info,
        rooms: maps.indoor.filter(s => s.siteId === id && s.role !== 'site').map(s => s.inside.name),
    }));
}

export function addScene(maps, inside, siteId = null, role = null, id = newMapId()) {
    const scene = { id, siteId, role, inside };
    maps.indoor.push(scene);
    return scene;
}

function makeSiteScene(maps, scene) {
    for (const other of maps.indoor) {
        if (other.siteId === scene.siteId && other.role === 'entry') other.role = 'room';
    }
    scene.role = 'site';
}

// Only a unique site + scene match may update previously generated content.
// Ambiguous results are saved separately for the player to place.
export function generateScene(maps, value, siteName, scope) {
    const inside = checkInside(value);
    const site = uniqueByName(sitesIn(maps), siteName);
    if (!site) return addScene(maps, inside);
    const sameName = site.name === inside.name;
    const children = maps.indoor.filter(s => s.siteId === site.id);
    const rooms = children.filter(s => s.role !== 'site' && s.inside.name === inside.name);
    // Older custom templates have no scope. Never guess between the site
    // and an existing namesake room, or apply contradictory instructions.
    if (scope == null && !(sameName && rooms.length)) scope = sameName ? 'site' : 'room';
    if (scope !== 'room' && !(scope === 'site' && sameName)) return addScene(maps, inside);
    const matches = scope === 'site' ? children.filter(s => s.role === 'site') : rooms;
    if (matches.length > 1) return addScene(maps, inside);
    const scene = matches[0] ?? addScene(maps, inside, site.id, scope);
    scene.inside = inside;
    if (scope === 'site') makeSiteScene(maps, scene);
    return scene;
}

export function refreshScene(maps, id, value) {
    const scene = sceneById(maps, id);
    const inside = checkInside(value);
    if (!scene || scene.inside.name !== inside.name) throw new Error(mapErrors.changed);
    scene.inside = inside;
}

export function siteSuggestion(value) {
    if (!validPosition(value)) return null;
    return { position: value.position, distant: value.distant, info: typeof value.info === 'string' ? value.info : '' };
}

// Placement changes geography only. It neither moves the player nor collects
// an invitation, even when the selected scene is the occupied one.
export function placeScene(store, { sceneId, sceneName, siteId, newSite, coordinates, scope }) {
    const maps = store.outlineData;
    let site = siteById(maps, siteId);
    if (coordinates) {
        if (!site || validPosition(site) || sceneAt(maps, sceneId)?.node !== site) throw new Error(mapErrors.changed);
        if (!validPosition(coordinates)) throw new Error(mapErrors.position);
        site.position = coordinates.position;
        site.distant = coordinates.distant;
        return;
    }
    const scene = sceneById(maps, sceneId);
    if (!scene || scene.siteId !== null) throw new Error(mapErrors.changed);
    const name = sceneName ?? scene.inside.name;
    if (!hasText(name)) throw new Error('请填写地点名称。');
    const title = name.trim();
    if (newSite) {
        const fields = siteSuggestion(newSite);
        if (!fields) throw new Error(mapErrors.position);
        if (sitesIn(maps).some(n => n.name === title)) throw new Error(mapErrors.duplicateSite);
        site = { id: newMapId(), name: title, ...fields, type: 'sub' };
        maps.outdoor ??= {};
        (maps.outdoor.nodes ??= []).push(site);
        scope = 'site';
    } else {
        if (!site) throw new Error(mapErrors.changed);
        if (title !== site.name) scope = 'room';
        if (scope !== 'site' && scope !== 'room') throw new Error('请选择关联地点本身或内部房间。');
        if (scope === 'site' && maps.indoor.some(s => s.siteId === site.id && s.role === 'site')) {
            throw new Error(mapErrors.occupied);
        }
        if (scope === 'room' && maps.indoor.some(s => s.siteId === site.id && s.role !== 'site' && s.inside.name === title)) {
            throw new Error(mapErrors.duplicateScene);
        }
    }
    scene.inside.name = title;
    scene.siteId = site.id;
    if (scope === 'site') makeSiteScene(maps, scene);
    else scene.role = 'room';
    reconcileLocation(store);
}

// The world model receives the old public shape, without any storage keys.
export function siteContent(node) {
    const copy = { ...node };
    delete copy.id;
    return copy;
}

export function mapSnapshot(maps) {
    const outdoor = maps.outdoor && { ...maps.outdoor, nodes: sitesIn(maps).map(siteContent) };
    const indoor = Object.create(null);
    const rooms = [];
    for (const scene of scenesIn(maps)) {
        if (isEntrance(scene) && uniqueByName(sitesIn(maps), scene.node.name)) indoor[scene.node.name] = scene.map;
        else rooms.push({ site: scene.node?.name ?? null, inside: scene.map });
    }
    return { outdoor, indoor, rooms };
}

export function createOutdoor(value, makeId = newMapId) {
    if (!value) return null;
    const nodes = value.nodes ?? [];
    checkNodes(nodes, false);
    return { ...value, nodes: nodes.map(node => ({ ...node, id: makeId() })) };
}

export function meetingName(maps, id) {
    return id?.name ?? siteById(maps, id)?.name;
}

export function contactLocation(maps, contact) {
    return meetingName(maps, contact.waitingAt) ?? contact.location;
}

export function mapBackup({ outdoor, indoor }) {
    return { mapVersion: MAP_VERSION, outdoor: outdoor ?? null, indoor };
}

// Only the open editor keeps this baseline. A scene belongs to one place;
// contacts depend on their meetings, not on unrelated player movement.
export function editBase(key, data, location) {
    switch (key) {
        case 'sceneSetup': return JSON.stringify([location, data.sceneSetup]);
        case 'contacts': {
            const contacts = data.contacts ?? [];
            return JSON.stringify([contacts, contacts.map(c => meetingName(data, c.waitingAt))]);
        }
        case 'mapBackup': return JSON.stringify([mapBackup(data), location, data.sceneSetup,
            data.cardWaitingAt, (data.contacts ?? []).filter(c => c.waitingAt).map(c => [c.name, c.waitingAt])]);
        case 'indoor':
        case 'outdoor': return JSON.stringify([mapBackup(data), location]);
    }
}

// Simulation patches use the names from mapSnapshot. A partial or invalid
// coordinate change must not erase the last position set by the player.
export function mergeSites(maps, patch) {
    const nodes = [...sitesIn(maps)];
    const changes = patch.nodes ?? [];
    checkNodes(changes, false);
    const conflicts = new Set();
    for (const value of changes) {
        const matches = nodes.filter(n => n.name === value.name);
        if (matches.length > 1 || !uniqueByName(changes, value.name)) {
            conflicts.add(value.name);
            continue;
        }
        const current = matches[0];
        if (!current) {
            nodes.push({ ...value, id: newMapId() });
            continue;
        }
        const fields = siteContent(value);
        if (!validPosition(fields)) {
            delete fields.position;
            delete fields.distant;
        }
        nodes[nodes.indexOf(current)] = { ...current, ...fields };
    }
    const outdoor = { ...maps.outdoor, nodes };
    if (hasText(patch.description)) outdoor.description = patch.description;
    const notice = conflicts.size ? '重名地点已保留原状，请在大地图编辑中区分：' + [...conflicts].join('、') : '';
    return { outdoor, notice };
}
