import { createDreamGpu, DREAM_DRAW_LIMIT, DREAM_HIT_LIMIT, DREAM_MIN_FONT_PX, DREAM_MIN_TEXT_RADIUS } from './gpu.js';

const { sin, cos, atan2, hypot } = Math;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const eyeHeight = 1.12;
const center = [0, eyeHeight, 0];
const initial = { yaw: 0, pitch: .22, distance: 9, zoom: 1, focus: 14, dx: 0, dy: 0, dz: 0 };
const smooth = (a, b, n) => {
    const t = clamp((n - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const headAngle = distance => .21 * smooth(0, 7, distance);
function direction(yaw, pitch) {
    return [sin(yaw) * cos(pitch), sin(pitch), cos(yaw) * cos(pitch)];
}
function eyePosition({ yaw, pitch, distance, dx, dy, dz }) {
    // Aim above the head in third person. The offset vanishes at eye level.
    const [x, y, z] = direction(yaw, pitch - headAngle(distance));
    return [dx - distance * x, eyeHeight + dy - distance * y, dz - distance * z];
}
// Azimuth, elevation and radius measured from the observer, including the rear hemisphere.
const lead = [
    [-.42,.36,6.9], [.45,.64,8.6], [.04,.90,12], [-.65,.51,18], [.61,.10,22],
    [1.02,.72,14], [-1.27,.28,10], [.11,1.28,12], [-.95,1.23,16], [1.61,.52,9],
    [-1.92,.40,8], [2.47,.48,8], [-2.52,.68,11], [3.02,.35,11],
    [-.12,.36,34], [.15,.15,42], [-.38,.09,54], [.39,.5,65],
];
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
    const [yaw, pitch, distance] = lead[row.slot] ?? [
        hash(row.id, 3) * Math.PI * 2,
        -.18 + hash(row.id, 7) ** .8 * 1.66,
        12 + 70 * hash(row.id, 5) ** .68,
    ];
    return direction(yaw, pitch).map((value, i) => center[i] + distance * value);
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
    const pointers = new Map();
    let raf = 0, previous, time = 0, reading = null, gesture, dragged = false, dim = 0, pulse = 0;
    let lastNearby = 0, readOrigin, pendingFocus, pressedId, locatedId;
    let stationary = false, candidates, nextScan = 0;
    for (let i = 0; i < DREAM_HIT_LIMIT; i++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.hidden = true;
        button.className = 'dream-hit';
        button.onclick = e => {
            const id = button.dataset.memory;
            if (id && !reading && (e.detail === 0 || (!dragged && pressedId === id))) onRead(id);
        };
        button.onfocus = request;
        button.onblur = request;
        hits.append(button);
        buttons.push(button);
    }

    function request() {
        if (!raf && !life.signal.aborted && !document.hidden) raf = requestAnimationFrame(tick);
    }
    function pause() {
        cancelAnimationFrame(raf);
        raf = 0;
        previous = undefined;
    }
    function size() {
        candidates = null;
        width = stage.clientWidth;
        height = stage.clientHeight;
        scale = Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(1250000 / Math.max(1, width * height)));
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        base = width < 580 ? Math.max(width * .93, height * .51) : Math.min(width * .64, height * .86);
        if (reading && width && height) aim(reading, true);
        request();
    }
    function basis() {
        const { yaw, pitch } = camera;
        return {
            eye: eyePosition(camera),
            right: [cos(yaw), 0, -sin(yaw)],
            up: [-sin(yaw) * sin(pitch), cos(pitch), -cos(yaw) * sin(pitch)],
            front: direction(yaw, pitch),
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
        const off = quiet.matches ? 0 : 1;
        const readable = Math.min(66, width * .17, height * .17);
        function consider(row) {
            const t = time + row.seed * 19;
            const [x, y, z] = row.position;
            const point = [x + .08 * off * sin(t * .19), y + .13 * off * sin(t * .23), z + .08 * off * cos(t * .15)];
            const screen = project(point, b, row.radius + .3);
            if (!screen) return;
            const selected = reading === row.id;
            const near = selected ? 1 : smooth(1.65, 3.1, screen.z / row.radius);
            if (!near) return;
            const located = locatedId === row.id;
            // Keep nearby memories legible on small screens. Ease back to the
            // physical projection for distant bubbles and the reading camera.
            const projected = length * row.radius / screen.z;
            const gaze = 1 - smooth(.17, .46, hypot(screen.x / width - .5, screen.y / height - .45));
            const nearField = 1 - smooth(15, 22, screen.z);
            const boost = Math.max(0, readable - projected) * nearField * gaze * (1 - dim);
            const radius = Math.max(located ? 24 : 0, projected + boost);
            const worldRadius = radius * screen.z / length;
            if (screen.x < -radius * 1.3 || screen.x > width + radius * 1.3
                || screen.y < -radius * 1.3 || screen.y > height + radius * 1.3) return;
            const priority = selected || located;
            if (radius < 2.3 && !priority) return;
            const rank = priority ? Infinity : radius * (row.marked ? 1.3 : 1);
            const light = near * (1 - dim * .82) * (row.marked ? 1 + pulse * .5 : 1);
            found.push({ row, point, screen, radius, worldRadius, rank, gaze, cell: -1, alpha: 0,
                light: selected ? 1 : located ? 1.6 : light });
        }
        // Drift is slow. Between stationary scans, keep a margin around the draw cutoff.
        const scan = !stationary || !candidates || time >= nextScan;
        if (scan) {
            for (const { center, items } of cells.values()) {
                if (!project(center, b, 11) && hypot(...sub(center, b.eye)) > 14) continue;
                for (const row of items) consider(row);
            }
        } else {
            for (const row of candidates) consider(row);
        }
        found.sort((a, b) => b.rank - a.rank);
        if (stationary && scan) {
            candidates = found.slice(0, DREAM_DRAW_LIMIT + 32).map(item => item.row);
            nextScan = time + .4;
        }
        // Limit transparent overdraw by projected area. A single close bubble must not hide the entire background.
        let coverage = 0, count = 0;
        for (const item of found) {
            if (count === DREAM_DRAW_LIMIT || coverage >= .85) break;
            if (!item.row.marked) item.light *= 1 - smooth(.35, .85, coverage);
            coverage += Math.min(.016, Math.PI * item.radius ** 2 / (width * height));
            count++;
        }
        found.length = count;
        return found;
    }
    function targets(found, motion) {
        const local = found.filter(value => value.light > .12 && value.radius >= 3 && value.screen.x >= 0 && value.screen.x <= width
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
        const foreground = [];
        chosen.sort((a, b) => a.screen.z - b.screen.z);
        for (const item of chosen) {
            if (item.cell < 0) {
                item.cell = buttons.findIndex((_button, i) => !taken.has(i));
                taken.add(item.cell);
            }
            const button = buttons[item.cell], { screen, radius, row } = item;
            if (button.dataset.memory !== row.id) button.dataset.memory = row.id;
            const text = gpu.lettering.choose(row.caption);
            const fontPixels = gpu.write(item.cell, text, radius);
            const name = text || row.caption?.title || label(row.slot + 1);
            if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
            if (button.hidden !== !!reading) button.hidden = !!reading;
            const size = Math.round(Math.max(44, Math.min(430, radius * 1.89)));
            if (button.style.width !== size + 'px') button.style.width = button.style.height = size + 'px';
            button.style.zIndex = row.id === locatedId ? 1001 : Math.max(1, 1000 - Math.round(screen.z * 10));
            button.style.transform = `translate(${Math.round(screen.x - size / 2)}px,${Math.round(screen.y - size / 2)}px)`;
            const highlighted = reading || button === document.activeElement || button.matches(':hover');
            // Keep the inscription clear of the frame and of bubbles between it and the eye.
            const edge = Math.min(screen.x, width - screen.x) - radius * .72;
            const vertical = Math.min(screen.y, height - screen.y) - radius * .38;
            let clear = 1;
            for (const front of foreground) {
                const x = Math.max(0, Math.abs(front.screen.x - screen.x) - radius * .72);
                const y = Math.max(0, Math.abs(front.screen.y - screen.y) - radius * .38);
                clear *= smooth(.8, 1.1, hypot(x, y) / front.radius);
            }
            foreground.push(item);
            const desired = highlighted ? 1 : smooth(.32, .86, item.gaze) * clear;
            row.alpha += (desired - row.alpha) * motion;
            item.alpha = row.alpha * smooth(DREAM_MIN_FONT_PX, DREAM_MIN_FONT_PX + 2, fontPixels)
                * smooth(0, 16, Math.min(edge, vertical));
        }
        for (const [i, button] of buttons.entries()) {
            if (taken.has(i) || !button.dataset.memory) continue;
            button.hidden = true;
            delete button.dataset.memory;
        }
        if (pendingFocus && dim < .02) {
            if (pendingFocus.from === document.activeElement) {
                buttons.find(button => button.dataset.memory === pendingFocus.id && !button.hidden)?.focus({ preventScroll: true });
            }
            pendingFocus = null;
        }
        if (time - lastNearby > .18 || quiet.matches || (reading && stationary)) {
            lastNearby = time;
            const ids = chosen.filter(item => !item.row.caption && item.radius >= DREAM_MIN_TEXT_RADIUS).map(item => item.row.id);
            if (ids.length) onNearby(ids);
        }
    }
    function tick(now) {
        raf = 0;
        if (life.signal.aborted || document.hidden || !width || !height) return;
        if (stationary && !quiet.matches && now - previous < 32) return request();
        const dt = Math.min(.05, (now - (previous ?? now - 16)) / 1000);
        previous = now;
        if (!quiet.matches) time += dt;
        const motion = quiet.matches ? 1 : 1 - Math.exp(-dt * (gesture && dragged ? 24 : 7));
        stationary = true;
        for (const property of Object.keys(camera)) {
            const delta = goal[property] - camera[property];
            if (quiet.matches || Math.abs(delta) < .00001) camera[property] = goal[property];
            else {
                stationary = false;
                camera[property] += delta * motion;
            }
        }
        const targetDim = reading ? 1 : 0;
        dim += (targetDim - dim) * motion;
        if (Math.abs(targetDim - dim) < .001) dim = targetDim;
        else stationary = false;
        pulse = quiet.matches ? 0 : Math.max(0, pulse - dt * .8);
        // Open up the peripheral view as the camera reaches the observer's eyes.
        const wide = Math.min(base, width * .71, height * .76);
        const approach = (1 - smooth(0, 8, camera.distance)) * (1 - dim);
        length = (base + (wide - base) * approach) * camera.zoom;
        const b = basis();
        const visible = gather(b);
        targets(visible, motion);
        visible.sort((a, z) => z.screen.z - a.screen.z);
        const presence = smooth(.7, 3.3, camera.distance) * (1 - dim);
        const feet = presence > .001 ? project([0, 0, 0], b) : null;
        gpu.draw({ basis: b, length, scale, time, feet, visible, focus: camera.focus, dim, presence });
        if (!quiet.matches && !(reading && stationary)) request();
        else previous = undefined;
    }
    function move(change) {
        stationary = false;
        candidates = null;
        locatedId = null;
        pendingFocus = null;
        Object.assign(goal, change);
        goal.pitch = clamp(goal.pitch, -.65, 1.5);
        goal.distance = clamp(goal.distance, 0, 16);
        if (change.distance != null && change.focus == null) goal.focus = goal.distance + 6;
        request();
    }
    function aim(id, read) {
        const row = rows.get(id);
        if (!row) return;
        if (read && !reading) readOrigin = eyePosition(camera);
        const origin = read ? readOrigin : center;
        const [x, y, z] = sub(row.position, origin);
        const depth = hypot(x, y, z);
        const elevation = atan2(y, hypot(x, z));
        const azimuth = atan2(x, z);
        const yaw = camera.yaw + atan2(sin(azimuth - camera.yaw), cos(azimuth - camera.yaw));
        if (!read) {
            const tilt = Math.asin(clamp(goal.distance * sin(headAngle(goal.distance)) / depth, 0, 1));
            move({ yaw, pitch: elevation - tilt, focus: goal.distance + depth });
            locatedId = id;
            return;
        }
        reading = id;
        // Split magnification between a short lens and travelling towards the memory.
        const magnification = .23 * Math.min(width, height) * depth / (base * row.radius);
        const zoom = Math.min(4, Math.sqrt(magnification));
        const lift = Math.atan(.18 * height / (base * zoom));
        const travel = 1 - zoom / (magnification * cos(lift));
        move({
            yaw, pitch: elevation - lift, distance: 0, zoom, focus: depth * (1 - travel) * cos(lift),
            dx: origin[0] + travel * x, dy: origin[1] - eyeHeight + travel * y, dz: origin[2] + travel * z,
        });
    }
    function span() {
        const [a, b] = pointers.values();
        return Math.max(1, hypot(a.x - b.x, a.y - b.y));
    }
    function startTurn() {
        const [point] = pointers.values();
        gesture = { ...point, yaw: goal.yaw, pitch: goal.pitch };
    }
    function captureDrag() {
        dragged = true;
        for (const id of pointers.keys()) stage.setPointerCapture(id);
        stage.classList.add('dream-dragging');
    }
    listen(stage, 'pointerdown', e => {
        if (reading || e.button !== 0 || pointers.size >= 2) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
            pressedId = e.target.dataset.memory;
            dragged = false;
            startTurn();
        } else {
            captureDrag();
            gesture = { span: span(), distance: goal.distance };
        }
    });
    listen(stage, 'pointermove', e => {
        const point = pointers.get(e.pointerId);
        if (!point || reading) return;
        point.x = e.clientX;
        point.y = e.clientY;
        if (pointers.size === 2) {
            move({ distance: gesture.distance - Math.log2(span() / gesture.span) * initial.distance });
            return;
        }
        const x = point.x - gesture.x, y = point.y - gesture.y;
        if (!dragged) {
            if (hypot(x, y) < 6) return;
            captureDrag();
        }
        const turn = clamp(Math.PI / width, .0035, .009);
        move({ yaw: gesture.yaw - x * turn, pitch: gesture.pitch + y * .004 });
    });
    const release = e => {
        if (!pointers.delete(e.pointerId)) return;
        if (pointers.size) return startTurn();
        gesture = null;
        stage.classList.remove('dream-dragging');
    };
    listen(window, 'pointerup', release, { capture: true });
    listen(window, 'pointercancel', release, { capture: true });
    listen(stage, 'pointerleave', e => {
        if (!stage.hasPointerCapture(e.pointerId)) release(e);
    });
    listen(stage, 'lostpointercapture', e => {
        // Touch transfers implicit capture from the bubble to the stage when a drag starts.
        if (e.target === stage) release(e);
    });
    listen(stage, 'wheel', e => {
        if (reading) return;
        e.preventDefault();
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) move({ yaw: goal.yaw + e.deltaX * .004 });
        else {
            const pixels = e.deltaMode === 0 ? e.deltaY : e.deltaY * 32;
            move({ distance: goal.distance + clamp(pixels * (e.ctrlKey ? .07 : .01), -2, 2) });
        }
    }, { passive: false });
    listen(document, 'visibilitychange', () => document.hidden ? pause() : request());
    listen(quiet, 'change', request);
    listen(canvas, 'webglcontextlost', e => {
        e.preventDefault();
        life.abort();
        observer.disconnect();
        pause();
        onLoss();
    });
    const observer = new ResizeObserver(size);
    observer.observe(stage);
    size();
    return {
        inscription: gpu.lettering.choose,
        captionFor(id) { return gpu.lettering.choose(rows.get(id)?.caption); },
        copyCamera: () => ({ ...goal, locatedId }),
        restore({ locatedId: location, ...value }, focusId) {
            reading = null;
            move(value);
            locatedId = location;
            if (focusId) pendingFocus = { id: focusId, from: document.activeElement };
        },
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
        add(batch, replace) {
            candidates = null;
            if (replace) {
                cells.clear();
                rows.clear();
                gpu.lettering.reset();
            }
            for (const source of batch) {
                if (rows.has(source.id)) continue;
                gpu.lettering.remember(source.id, source.caption);
                const point = position(source);
                const xyz = point.map(n => Math.floor(n / cellWidth));
                const key = xyz.join(',');
                if (!cells.has(key)) cells.set(key, { center: xyz.map(n => (n + .5) * cellWidth), items: [] });
                const row = { ...source, position: point, seed: .001 + hash(source.id, 1) * .998,
                    alpha: 0, radius: 1 + .38 * Math.min(3.1, Math.log2(Math.max(1, source.count))) };
                cells.get(key).items.push(row);
                rows.set(row.id, row);
                if (reading === row.id && width && height) aim(row.id, true);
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
            stage.classList.remove('dream-dragging');
            observer.disconnect();
            gpu.dispose();
            hits.replaceChildren();
        },
    };
}
