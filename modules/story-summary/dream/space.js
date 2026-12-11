import { createDreamGpu, DREAM_DRAW_LIMIT, DREAM_HIT_LIMIT } from './gpu.js';

const { sin, cos, atan2, hypot } = Math;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const eyeHeight = 1.25;
const initial = { yaw: 0, pitch: .22, distance: 13, zoom: 1, focus: 13 };
const smooth = (a, b, n) => {
    const t = clamp((n - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const lead = [[-.24,.17,7.4], [.21,.27,9.5], [.03,.43,15], [-.39,.36,23], [.46,.09,26], [.49,.63,19], [-.68,.14,14], [.07,.9,12], [-.4,.82,15], [1.05,.36,10], [-1.32,.28,13], [2.46,.30,12], [-2.53,.48,14], [3.1,.18,10]];
const cellWidth = 10;

function hash(id, salt) {
    let code = (2166136261 ^ Math.imul(salt, 1597334677)) >>> 0;
    for (let i = 0; i < id.length; i++) code = Math.imul(code ^ id.charCodeAt(i), 16777619);
    code ^= code >>> 16;
    code = Math.imul(code, 0x7feb352d);
    code ^= code >>> 15;
    return (code >>> 0) / 2 ** 32;
}

function position(row) {
    const anchor = lead[row.slot];
    if (anchor) {
        const [yaw, pitch, depth] = anchor;
        return [sin(yaw) * cos(pitch) * depth, eyeHeight + sin(pitch) * depth, -initial.distance + cos(yaw) * cos(pitch) * depth];
    }
    const az = hash(row.id, 3) * Math.PI * 2;
    const el = -.12 + hash(row.id, 7) ** .8 * 1.60;
    const d = 12 + 49 * hash(row.id, 5) ** .45;
    return [sin(az) * cos(el) * d, eyeHeight + sin(el) * d, -initial.distance + cos(az) * cos(el) * d];
}

export function createDreamSpace({ stage, canvas, hits, onRead, onNearby, onLoss, label }) {
    const gpu = createDreamGpu(canvas);
    if (!gpu) return null;
    const life = new AbortController();
    const listen = (target, type, action, options) => target.addEventListener(type, action, { ...options, signal: life.signal });
    const quiet = matchMedia('(prefers-reduced-motion: reduce)');
    const rows = new Map(), cells = new Map();
    const buttons = [];
    const camera = { ...initial }, goal = { ...initial };
    let width = 0, height = 0, scale = 1, base = 1, length = 1;
    let raf = 0, previous, time = 0, reading = null, pointer, holdClick = 0, dim = 0, pulse = 0;
    let visible = [], lastNearby = 0;
    for (let i = 0; i < DREAM_HIT_LIMIT; i++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.hidden = true;
        button.className = 'dream-hit';
        button.onclick = () => {
            if (performance.now() >= holdClick && button.dataset.memory) onRead(button.dataset.memory);
        };
        button.onfocus = request;
        button.onblur = request;
        hits.append(button);
        buttons.push(button);
    }

    function request() {
        if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
    }
    function pause() {
        cancelAnimationFrame(raf);
        raf = 0;
        previous = undefined;
    }
    function size() {
        width = stage.clientWidth;
        height = stage.clientHeight;
        scale = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(1250000 / Math.max(1, width * height)));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        base = width < 580 ? Math.max(width * .93, height * .58) : Math.min(width * .66, height * .94);
        request();
    }
    function basis() {
        const { yaw, pitch } = camera;
        return {
            eye: [0, eyeHeight, -camera.distance],
            right: [cos(yaw), 0, -sin(yaw)],
            up: [-sin(yaw) * sin(pitch), cos(pitch), -cos(yaw) * sin(pitch)],
            front: [sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch)],
        };
    }
    function project(point, basis, radius = 0) {
        const v = sub(point, basis.eye);
        const z = dot(v, basis.front);
        if (z + radius < .35) return null;
        const x = dot(v, basis.right), y = dot(v, basis.up);
        if (radius && (Math.abs(x) - radius > (z + radius) * (width / 2 + 12) / length
            || Math.abs(y) - radius > (z + radius) * (height / 2 + 12) / length)) return null;
        if (z < .35) return null;
        return { x: width / 2 + length * x / z, y: height / 2 - length * y / z, z };
    }
    function gather(b) {
        const found = [];
        for (const { center, items } of cells.values()) {
            // A cell intersecting the near plane stays eligible.
            if (!project(center, b, 11) && hypot(...sub(center, b.eye)) > 14) continue;
            for (const row of items) {
                const off = quiet.matches ? 0 : 1, t = time + row.seed * 19;
                const [x, y, z] = row.position;
                const point = [x + .08 * off * sin(t * .19), y + .13 * off * sin(t * .23), z + .08 * off * cos(t * .15)];
                const screen = project(point, b, row.radius + .3);
                if (!screen) continue;
                const radius = length * row.radius / screen.z;
                if (radius < 2.3) continue;
                found.push({ row, point, screen, radius, cell: -1, alpha: 0,
                    light: reading === row.id ? 1 : (1 - dim * .82) * (row.marked ? 1 + pulse * .5 : 1) });
            }
        }
        const rank = value => value.radius * (value.row.marked ? 1.3 : 1) + (reading === value.row.id ? 10000 : 0);
        return found.sort((a, b) => rank(b) - rank(a)).slice(0, DREAM_DRAW_LIMIT);
    }
    function targets(found, motion) {
        const local = found.filter(value => value.radius >= 9 && value.screen.x >= 0 && value.screen.x <= width
            && value.screen.y >= 0 && value.screen.y <= height);
        const chosen = (reading ? local.filter(item => item.row.id === reading) : local).slice(0, DREAM_HIT_LIMIT);
        const taken = new Set();
        for (const item of chosen) {
            const id = item.row.id;
            const slot = buttons.findIndex((button, i) => !taken.has(i) && button.dataset.memory === id);
            if (slot < 0) continue;
            item.cell = slot;
            taken.add(slot);
        }
        for (const item of chosen) {
            if (item.cell < 0) {
                item.cell = buttons.findIndex((_button, i) => !taken.has(i));
                taken.add(item.cell);
            }
            const button = buttons[item.cell], { screen, radius, row } = item;
            button.dataset.memory = row.id;
            const text = gpu.lettering.choose(row.caption);
            gpu.write(item.cell, text, width < 560);
            const name = text || row.caption?.title || label(row.slot + 1);
            if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
            button.hidden = !!reading;
            const size = Math.max(44, Math.min(430, radius * 1.89));
            button.style.width = button.style.height = size + 'px';
            button.style.zIndex = Math.max(1, 1000 - Math.round(screen.z * 10));
            button.style.transform = `translate(${Math.round(screen.x - size / 2)}px,${Math.round(screen.y - size / 2)}px)`;
            const near = smooth(18, 46, radius);
            const gaze = 1 - smooth(.1, .92, hypot(screen.x - width / 2, screen.y - height * .45) / (Math.min(width, height) * .53));
            const desired = reading ? Number(row.id === reading) : Math.max(near * (.3 + gaze * .7),
                button === document.activeElement || button.matches(':hover') ? smooth(11, 31, radius) : 0);
            row.alpha += (desired - row.alpha) * motion;
            item.alpha = row.alpha;
        }
        for (const [i, button] of buttons.entries()) {
            if (taken.has(i)) continue;
            button.hidden = true;
            delete button.dataset.memory;
        }
        if (time - lastNearby > .18 || quiet.matches) {
            lastNearby = time;
            const ids = chosen.filter(item => !item.row.caption && item.radius >= 15).map(item => item.row.id);
            if (ids.length) onNearby(ids);
        }
    }
    function tick(now) {
        raf = 0;
        if (life.signal.aborted || document.hidden || !width || !height) return;
        const dt = Math.min(.05, (now - (previous ?? now - 16)) / 1000);
        previous = now;
        if (!quiet.matches) time += dt;
        const motion = quiet.matches ? 1 : 1 - Math.exp(-dt * 7);
        for (const property of Object.keys(camera)) camera[property] += (goal[property] - camera[property]) * motion;
        dim += ((reading ? 1 : 0) - dim) * motion;
        pulse = quiet.matches ? 0 : Math.max(0, pulse - dt * .8);
        length = base * camera.zoom;
        const b = basis();
        visible = gather(b);
        targets(visible, motion);
        visible.sort((a, z) => z.screen.z - a.screen.z);
        gpu.draw({ basis: b, length, scale, time, feet: project([0, 0, 0], b), visible, focus: camera.focus, dim, distance: camera.distance });
        if (!quiet.matches) request();
    }
    function move(change) {
        Object.assign(goal, change);
        goal.pitch = clamp(goal.pitch, -.65, 1.5);
        goal.distance = clamp(goal.distance, 4, 20);
        request();
    }
    function aim(id, read) {
        const row = rows.get(id);
        if (!row) return;
        if (read) reading = id;
        const [x, y, z] = sub(row.position, [0, eyeHeight, -goal.distance]);
        const depth = hypot(x, y, z);
        const azimuth = atan2(x, z);
        const yaw = camera.yaw + atan2(sin(azimuth - camera.yaw), cos(azimuth - camera.yaw));
        const zoom = read ? clamp(.23 * Math.min(width, height) * depth / Math.max(1, base * row.radius), 1, 10) : 1;
        const pitch = atan2(y, hypot(x, z)) - (read ? Math.atan(.18 * height / Math.max(1, base * zoom)) : 0);
        move({ yaw, pitch, zoom, focus: depth });
    }
    listen(stage, 'pointerdown', e => {
        if (reading || !e.isPrimary || e.button !== 0) return;
        pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: goal.yaw, pitch: goal.pitch, drag: false };
    });
    listen(stage, 'pointermove', e => {
        if (pointer?.id !== e.pointerId) return;
        const x = e.clientX - pointer.x, y = e.clientY - pointer.y;
        if (!pointer.drag && hypot(x, y) < 6) return;
        if (!pointer.drag) stage.setPointerCapture(e.pointerId);
        pointer.drag = true;
        stage.classList.add('dream-dragging');
        move({ yaw: pointer.yaw - x * .006, pitch: pointer.pitch + y * .006 });
    });
    const release = e => {
        if (pointer?.id !== e.pointerId) return;
        if (pointer.drag) holdClick = performance.now() + 260;
        pointer = null;
        stage.classList.remove('dream-dragging');
    };
    listen(stage, 'pointerup', release);
    listen(stage, 'pointercancel', release);
    listen(stage, 'lostpointercapture', release);
    listen(stage, 'wheel', e => {
        if (reading) return;
        e.preventDefault();
        move({ distance: goal.distance + Math.sign(e.deltaY) * .8 });
    }, { passive: false });
    listen(document, 'visibilitychange', () => document.hidden ? pause() : request());
    listen(quiet, 'change', request);
    listen(canvas, 'webglcontextlost', e => {
        e.preventDefault();
        pause();
        onLoss();
    });
    const observer = new ResizeObserver(size);
    observer.observe(stage);
    size();
    return {
        inscription: gpu.lettering.choose,
        copyCamera: () => ({ ...camera }),
        restore(value) { reading = null; move(value); },
        aim,
        pulse() { pulse = 1; request(); },
        key(key) {
            if (reading) return false;
            if (key === 'ArrowLeft') move({ yaw: goal.yaw - .14 });
            else if (key === 'ArrowRight') move({ yaw: goal.yaw + .14 });
            else if (key === 'ArrowUp') move({ pitch: goal.pitch + .12 });
            else if (key === 'ArrowDown') move({ pitch: goal.pitch - .12 });
            else if (key === '+' || key === '=') move({ distance: goal.distance - .7 });
            else if (key === '-') move({ distance: goal.distance + .7 });
            else return false;
            return true;
        },
        focusTarget(id) {
            const button = buttons.find(item => item.dataset.memory === id && !item.hidden);
            button?.focus({ preventScroll: true });
            return !!button;
        },
        add(batch, replace) {
            if (replace) { cells.clear(); rows.clear(); gpu.lettering.reset(); }
            for (const source of batch) {
                if (rows.has(source.id)) continue;
                gpu.lettering.remember(source.id, source.caption);
                const point = position(source);
                const xyz = point.map(n => Math.floor(n / cellWidth));
                const key = xyz.join(',');
                if (!cells.has(key)) cells.set(key, { center: xyz.map(n => (n + .5) * cellWidth), items: [] });
                const row = { ...source, position: point, seed: .001 + hash(source.id, 1) * .998,
                    alpha: 0, radius: .63 + .24 * Math.min(3.1, Math.log2(Math.max(1, source.count))) };
                cells.get(key).items.push(row);
                rows.set(row.id, row);
            }
            request();
        },
        captions(values) {
            for (const [id, caption] of values) {
                const row = rows.get(id);
                gpu.lettering.remember(id, caption);
                if (row) row.caption = caption ?? {};
            }
            request();
        },
        dispose() {
            life.abort();
            pause();
            observer.disconnect();
            gpu.dispose();
            hits.replaceChildren();
        },
    };
}
