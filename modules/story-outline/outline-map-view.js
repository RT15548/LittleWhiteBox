import {
    directions, entrance, isEntrance, resolveTarget, sceneAt, scenesIn, sceneTarget, sitesIn, uniqueByName, unlocated, validPosition,
} from './outline-map.js';

const labels = {
    overview: '大地图',
    hidden: '隐藏地图',
    current: label => label + '（你）',
    go: name => '前往 ' + name,
    unknown: '暂无信息…',
    pin: '标到地图',
    repair: '补位置',
    pending: name => name + '（待定位）',
    room: name => name + '（房间）',
    empty: '这张地图还没有描述，可以前往后刷新，或在设置中编辑。',
};

export function siteLabel(site, nodes) {
    let label = site.name;
    const same = nodes.filter(node => node.name === site.name);
    if (same.length > 1) {
        const detail = validPosition(site) ? directions[site.position].label + ' ' + site.distant : site.info;
        label += '（' + (same.indexOf(site) + 1) + '）' + (detail ? ' · ' + detail : '');
    }
    return validPosition(site) ? label : labels.pending(label);
}

function element(tag, text) {
    const item = document.createElement(tag);
    item.textContent = text;
    return item;
}

// Looking at a scene never moves the player. Only the confirmed trip changes
// the current id. The same scene panel is used in the drawer and the sheet.
export function createMapView({ isMobile, openSheet, focus, travel, place }) {
    const $ = id => document.getElementById(id);
    const page = $('page-map');
    const select = $('map-lbl-select');
    const panel = $('scene-panel');
    const side = $('side-pop');
    const sheet = $('mob-pop');
    const choices = $('scene-choices');
    const description = $('side-desc');
    const go = $('btn-goto');
    let maps, playerId, viewed;

    function display(scene) {
        if (!scene.node) {
            const same = maps.indoor.filter(s => !s.siteId && s.inside.name === scene.name);
            if (same.length <= 1) return scene.name;
            return scene.name + '（' + (same.findIndex(s => s.id === scene.id) + 1) + '）';
        }
        const label = siteLabel(scene.node, sitesIn(maps));
        return scene.role === 'site' ? label : label + ' › ' + scene.name;
    }

    function shortName(scene) {
        return scene.node?.name === scene.name && scene.role !== 'site' ? labels.room(scene.name) : scene.name;
    }

    function layout() {
        const mobile = isMobile();
        const visible = page.classList.contains('act');
        const container = mobile ? $('mob-desc') : side;
        if (panel.parentNode !== container) container.appendChild(panel);
        side.classList.toggle('show', visible && !mobile);
        page.classList.toggle('with-scene', !mobile && side.classList.contains('act'));
        if (!visible || !mobile) sheet.classList.remove('act');
        else if (!sheet.classList.contains('act')) openSheet(1);
    }

    function hideItem() {
        $('tip').classList.remove('show');
        $('mob-item').hidden = true;
        panel.hidden = false;
    }

    function showItem(item) {
        const mobile = isMobile();
        $(mobile ? 'mob-info-t' : 'info-t').textContent = item.name;
        $(mobile ? 'mob-info-c' : 'info-c').textContent = item.info || labels.unknown;
        if (mobile) {
            panel.hidden = true;
            $('mob-item').hidden = false;
        } else $('tip').classList.add('show');
    }

    function describe(text, inside) {
        description.replaceChildren();
        const parts = String(text ?? '').split(/\*\*([^*]+)\*\*/g);
        parts.forEach((part, index) => {
            if (index % 2 === 0) return description.append(part);
            const item = Array.isArray(inside?.nodes) && inside.nodes.find(node => node?.name === part);
            const site = uniqueByName(sitesIn(maps), part);
            if (!item && !site) return description.append(part);
            const link = element('button', part);
            link.className = 'loc-lk';
            link.onclick = () => item ? showItem(item) : preview(entrance(maps, site).id);
            description.append(link);
        });
    }

    function selector(current, selected, rooms) {
        select.replaceChildren();
        const active = !selected ? 'overview' : selected.id === playerId ? 'current' : 'scene:' + selected.id;
        function option(container, value, label) {
            const entry = element('option', label);
            entry.value = value;
            entry.selected = value === active;
            container.append(entry);
        }
        option(select, 'overview', labels.overview);
        if (current) option(select, 'current', (validPosition(current.node) ? '📍 ' : '') + labels.current(display(current)));
        function group(label) {
            const section = document.createElement('optgroup');
            section.label = label;
            select.append(section);
            return section;
        }
        function add(container, scene) {
            if (scene.id !== playerId) option(container, 'scene:' + scene.id, scene.role === 'room' ? shortName(scene) : display(scene));
        }
        for (const node of sitesIn(maps)) {
            const children = rooms.filter(room => room.node === node && room.id !== playerId);
            const list = children.length ? group(siteLabel(node, sitesIn(maps))) : select;
            add(list, entrance(maps, node));
            for (const child of children) add(list, child);
        }
        const hidden = rooms.filter(room => !room.node && room.id !== playerId);
        if (hidden.length) {
            const list = group(labels.hidden);
            for (const scene of hidden) add(list, scene);
        }
        $('map-lbl-t').textContent = !selected ? (current ? labels.overview : unlocated) :
            selected.id === playerId ? labels.current(display(selected)) : display(selected);
    }

    function roomChoices(selected, rooms) {
        choices.replaceChildren();
        if (!selected?.node) return;
        const children = rooms.filter(room => room.node === selected.node);
        if (!children.length) return;
        const site = entrance(maps, selected.node);
        for (const target of [site, ...children]) {
            const name = shortName(target);
            const button = element('button', target.id === playerId ? labels.current(name) : name);
            button.className = 'btn btn-s';
            button.setAttribute('aria-pressed', String(target.id === selected.id));
            button.onclick = () => preview(target.id);
            choices.append(button);
        }
    }

    function render(pan, keepItem = false) {
        const current = sceneAt(maps, playerId);
        let selected = viewed ? resolveTarget(maps, viewed) : current;
        if (viewed && !selected) {
            viewed = undefined;
            selected = current;
        }
        if (viewed === null) selected = null;
        const rooms = scenesIn(maps).filter(scene => !isEntrance(scene));
        const away = !!selected && selected.id !== playerId;
        if (!keepItem) hideItem();
        selector(current, selected, rooms);
        roomChoices(selected, rooms);
        $('mapWrap').classList.toggle('preview', away);
        go.classList.toggle('show', away);
        go.onclick = away ? () => travel(sceneTarget(selected), display(selected)) : null;
        if (away) $('goto-t').textContent = labels.go(shortName(selected));
        $('scene-title').textContent = selected ? display(selected) : maps.outdoor?.name ?? labels.overview;
        $('btn-refresh-local-map').hidden = away || !selected?.map;
        const mark = $('btn-place-map');
        mark.hidden = !selected || validPosition(selected.node);
        mark.textContent = selected?.node ? labels.repair : labels.pin;
        mark.onclick = mark.hidden ? null : () => place(selected);
        describe(selected ? selected.map ? selected.map.description || labels.empty : selected.node.info : maps.outdoor?.description, selected?.map);
        layout();
        focus(validPosition(selected?.node) ? selected.node.id : undefined, pan);
    }

    function openSide(open) {
        side.classList.toggle('act', open);
        $('side-pop-handle').setAttribute('aria-expanded', String(open));
    }

    // undefined follows the player, null shows the whole map.
    function preview(id) {
        if (id === null) viewed = null;
        else if (id === undefined || id === playerId) viewed = undefined;
        else {
            const target = sceneAt(maps, id);
            viewed = target ? sceneTarget(target) : undefined;
        }
        if (!isMobile() && id !== null) openSide(true);
        if (isMobile() && page.classList.contains('act')) openSheet(id === null && !maps.outdoor?.description ? 0 : 1);
        render(true);
        panel.scrollTop = 0;
        if (isMobile()) sheet.querySelector('.pop-ct').scrollTop = 0;
    }

    select.onchange = () => {
        const value = select.value;
        if (value === 'overview') preview(null);
        else if (value === 'current') preview();
        else preview(value.slice('scene:'.length));
    };
    $('info-bk').onclick = $('mob-info-bk').onclick = hideItem;
    $('side-pop-handle').onclick = () => {
        openSide(!side.classList.contains('act'));
        render(true);
    };
    openSide(true);
    return {
        preview, hideItem,
        update(data, id) {
            const moved = playerId !== id;
            const changed = !maps || JSON.stringify(sitesIn(maps)) !== JSON.stringify(sitesIn(data));
            if (moved) viewed = undefined;
            playerId = id;
            maps = data;
            render(moved || changed);
        },
        resize: ({ keepItem } = {}) => render(true, keepItem),
    };
}
