import { directions } from './outline-map.js';
import { siteLabel } from './outline-map-view.js';

const labels = {
    generated: '局部地图已保存',
    choose: '选择已有地点或新增',
    create: '添加到大地图',
    link: '关联已有地点',
    direction: '选择方位',
    pending: '保存中…',
    cancel: '取消',
    locate: name => '补标「' + name + '」的位置',
    save: '保存位置',
};

function option(value, label) {
    const item = document.createElement('option');
    item.value = value;
    item.textContent = label;
    return item;
}

export function createPlacementDialog(submit) {
    const $ = id => document.getElementById(id);
    const modal = $('m-place');
    const form = $('place-form');
    const title = $('place-title');
    const name = $('place-name');
    const target = $('place-target');
    const kind = $('place-kind');
    const scope = $('place-scope');
    const extra = $('place-extra');
    const dir = $('place-dir');
    const distance = $('place-distance');
    const info = $('place-info');
    const error = $('place-error');
    const skip = $('place-skip');
    const ok = $('place-ok');
    const initialTitle = title.textContent;
    const keepHidden = skip.textContent;
    const add = option('+', labels.create);
    dir.replaceChildren(option('', labels.direction), ...Object.entries(directions).map(([key, dir]) => option(key, dir.label)));
    const link = $('place-link');
    const summary = $('place-summary');
    let scene, sites;

    function update(busy = false) {
        const create = !scene.node && target.value === add.value;
        link.hidden = !!scene.node;
        kind.hidden = link.hidden || !sites.some(site => site.id === target.value && site.name === name.value.trim());
        extra.hidden = !create && !scene.node;
        summary.hidden = !create;
        for (const field of form.elements) field.disabled = busy || !!field.closest('[hidden]');
        ok.disabled = busy || (!scene.node && !target.value);
        ok.textContent = busy ? labels.pending : scene.node ? labels.save : create ? labels.create : labels.link;
        error.textContent = '';
    }

    target.onchange = name.oninput = () => {
        scope.value = '';
        update();
    };
    form.onsubmit = event => {
        event.preventDefault();
        if (ok.disabled) return;
        const data = { sceneId: scene.id };
        const coordinates = { position: dir.value, distant: distance.valueAsNumber };
        if (scene.node) {
            data.siteId = scene.node.id;
            data.coordinates = coordinates;
        } else {
            data.sceneName = name.value;
            if (extra.hidden) {
                data.siteId = target.value;
                data.scope = kind.hidden ? 'room' : scope.value;
            } else data.newSite = { ...coordinates, info: info.value.trim() };
        }
        update(true);
        submit(data);
    };

    return {
        open(selected, nodes, { generated = false, suggestion, linked = false } = {}) {
            scene = selected;
            sites = nodes;
            scope.value = '';
            if (scene.node) suggestion = scene.node;
            title.textContent = scene.node ? labels.locate(scene.node.name) : generated ? labels.generated : initialTitle;
            $('place-linked').hidden = !linked;
            skip.textContent = generated && !scene.node ? keepHidden : labels.cancel;
            name.value = scene.name;
            target.replaceChildren(option('', labels.choose), ...nodes.map(node => option(node.id, siteLabel(node, nodes))), add);
            target.selectedIndex = suggestion || !nodes.length ? nodes.length + 1 : 0;
            dir.value = suggestion?.position ?? '';
            distance.value = suggestion?.distant ?? '';
            info.value = suggestion?.info ?? '';
            update();
            modal.classList.add('act');
            (scene.node ? dir : target).focus();
        },
        finish(message) {
            update();
            if (message) {
                modal.classList.add('act');
                error.textContent = message;
                error.scrollIntoView({ block: 'nearest' });
            } else modal.classList.remove('act');
        },
    };
}
