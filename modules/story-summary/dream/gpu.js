import { createDreamLettering } from './inscription.js';
import { GLSL_COMMON, FULL_VS, BG_FS, BUB_VS, BUB_FS, PERSON_VS, PERSON_FS, LENS_FS } from './shaders.js';

const CELL_W = 384, CELL_H = 96, COLS = 4, ROWS = 4;
const MIN_INSCRIPTION = 26, MAX_INSCRIPTION = 48, INSCRIPTION_WIDTH = CELL_W * .89;
export const DREAM_HIT_LIMIT = COLS * ROWS;
export const DREAM_DRAW_LIMIT = 160;
const LIGHT = [0, .12, 0];

export function createDreamGpu(canvas) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power' });
    if (!gl) return null;
    const drops = [];
    function track(object, drop) {
        if (!object) throw new Error('Dream GPU allocation failed');
        drops.push(() => drop.call(gl, object));
        return object;
    }
    function dispose() {
        for (const drop of drops.reverse()) drop();
        drops.length = 0;
    }
    function program(vs, fs) {
        const p = track(gl.createProgram(), gl.deleteProgram);
        for (const [type, source] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
            const shader = gl.createShader(type);
            try {
                gl.shaderSource(shader, '#version 300 es\nprecision highp float;\n' + GLSL_COMMON + source);
                gl.compileShader(shader);
                if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
                gl.attachShader(p, shader);
            } finally {
                gl.deleteShader(shader);
            }
        }
        gl.linkProgram(p);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
        const u = {};
        for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
            const { name } = gl.getActiveUniform(p, i);
            u[name] = gl.getUniformLocation(p, name);
        }
        return { p, u };
    }
    function bindTexture(texture) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, texture);
    }
    function texture() {
        const tex = track(gl.createTexture(), gl.deleteTexture);
        bindTexture(tex);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return tex;
    }
    try {
        const bg = program(FULL_VS, BG_FS), membrane = program(BUB_VS, BUB_FS);
        const person = program(PERSON_VS, PERSON_FS), lens = program(FULL_VS, LENS_FS);
        const bare = track(gl.createVertexArray(), gl.deleteVertexArray);
        const bubbles = track(gl.createVertexArray(), gl.deleteVertexArray);
        const buffer = track(gl.createBuffer(), gl.deleteBuffer);
        const instances = new Float32Array(DREAM_DRAW_LIMIT * 8);
        gl.bindVertexArray(bubbles);
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        for (const attr of [0, 1]) {
            gl.enableVertexAttribArray(attr);
            gl.vertexAttribPointer(attr, 4, gl.FLOAT, false, 32, attr * 16);
            gl.vertexAttribDivisor(attr, 1);
        }
        const atlas = texture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CELL_W * COLS, CELL_H * ROWS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        const glyph = document.createElement('canvas');
        glyph.width = CELL_W;
        glyph.height = CELL_H;
        const g = glyph.getContext('2d');
        const serif = getComputedStyle(canvas).getPropertyValue('--dream-serifs');
        const setFont = size => { g.font = `400 ${size}px ${serif}`; };
        setFont(MAX_INSCRIPTION);
        g.fillStyle = '#fff';
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        const written = Array(DREAM_HIT_LIMIT).fill('');
        const lettering = createDreamLettering(value => {
            setFont(MIN_INSCRIPTION);
            const fits = g.measureText(value).width <= INSCRIPTION_WIDTH;
            setFont(MAX_INSCRIPTION);
            return fits;
        });
        const silhouette = texture();
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawObserver());

        function layout(value, compact) {
            const font = Math.min(MAX_INSCRIPTION, Math.floor(MAX_INSCRIPTION * INSCRIPTION_WIDTH / g.measureText(value).width));
            if (compact && font < 39) {
                const characters = Array.from(value);
                setFont(42);
                let best;
                for (let i = 1; i < characters.length; i++) {
                    const before = characters[i - 1], after = characters[i];
                    if (/^[，。！？、；：）”」』,.!?;:]$/u.test(after) || /[\p{L}\p{N}]/u.test(before)
                        && /[\p{L}\p{N}]/u.test(after) && !/[\p{Script=Han}]/u.test(before + after)) continue;
                    const lines = [characters.slice(0, i).join('').trim(), characters.slice(i).join('').trim()];
                    const width = Math.max(...lines.map(line => g.measureText(line).width));
                    if (width <= INSCRIPTION_WIDTH && (!best || width < best.width)) best = { width, lines };
                }
                setFont(MAX_INSCRIPTION);
                if (best) return { lines: best.lines, font: 42 };
            }
            return { lines: [value], font: Math.max(MIN_INSCRIPTION, font) };
        }
        function write(cell, text, compact) {
            const key = text && (compact ? '2' : '1') + text;
            if (written[cell] === key) return;
            written[cell] = key;
            g.clearRect(0, 0, CELL_W, CELL_H);
            if (text) {
                const { lines, font } = layout(text, compact);
                setFont(font);
                lines.forEach((line, i) => g.fillText(line, CELL_W / 2, CELL_H / 2 + (i - (lines.length - 1) / 2) * font));
                setFont(MAX_INSCRIPTION);
            }
            bindTexture(atlas);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, (cell % COLS) * CELL_W, Math.floor(cell / COLS) * CELL_H, gl.RGBA, gl.UNSIGNED_BYTE, glyph);
        }
        function draw({ basis, length, scale, time, feet, visible, focus, dim, distance }) {
            const width = canvas.width, height = canvas.height;
            gl.viewport(0, 0, width, height);
            function use({ p, u }) {
                gl.useProgram(p);
                gl.uniform3fv(u.uEye, basis.eye);
                gl.uniform3fv(u.uRight, basis.right);
                gl.uniform3fv(u.uUp, basis.up);
                gl.uniform3fv(u.uFront, basis.front);
                gl.uniform2f(u.uRes, width, height);
                gl.uniform1f(u.uL, length * scale);
                gl.uniform1f(u.uTime, time);
                return u;
            }
            gl.bindVertexArray(bare);
            gl.disable(gl.BLEND);
            let u = use(bg);
            if (feet) {
                const spread = length * scale / feet.z;
                gl.uniform4f(u.uPool, feet.x * scale, feet.y * scale, spread * 1.65, spread * .38);
            }
            gl.uniform1f(u.uPoolOn, feet ? 1 - dim * .62 : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.BLEND);
            const split = feet ? visible.findIndex(item => item.screen.z < feet.z) : -1;
            for (let i = 0; i < visible.length; i++) {
                const { point, row, alpha, cell, light } = visible[i];
                instances.set([point[0], point[1], point[2], row.radius, row.marked ? -row.seed : row.seed, alpha, cell, light], i * 8);
            }
            function film(start, end) {
                if (start === end) return;
                gl.blendFunc(gl.ONE, gl.ONE);
                u = use(membrane);
                gl.uniform1f(u.uAperture, .12);
                gl.uniform1f(u.uFocus, focus);
                gl.uniform3fv(u.uLight, LIGHT);
                gl.uniform1i(u.uAtlas, 0);
                gl.uniform2f(u.uCells, COLS, ROWS);
                bindTexture(atlas);
                gl.bindVertexArray(bubbles);
                gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
                gl.bufferData(gl.ARRAY_BUFFER, instances.subarray(start * 8, end * 8), gl.DYNAMIC_DRAW);
                gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, end - start);
            }
            film(0, split < 0 ? visible.length : split);
            gl.bindVertexArray(bare);
            if (feet) {
                gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
                u = use(person);
                gl.uniform3f(u.uFoot, 0, 0, 0);
                gl.uniform1f(u.uPH, 1.5);
                gl.uniform1f(u.uA, Math.min(1, (distance - 1) / 3) * (1 - dim * .7));
                gl.uniform1i(u.uTex, 0);
                bindTexture(silhouette);
                gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
            }
            if (split >= 0) film(split, visible.length);
            gl.bindVertexArray(bare);
            gl.blendFunc(gl.DST_COLOR, gl.ZERO);
            use(lens);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
        }
        return { draw, write, lettering, dispose };
    } catch (error) {
        dispose();
        throw error;
    }
}

function drawObserver() {
    const canvas = document.createElement('canvas');
    canvas.width = 96;
    canvas.height = 192;
    const g = canvas.getContext('2d');
    g.translate(48, 191);
    g.scale(106, 106);
    const body = new Path2D('M-.115 0 Q-.125 -.03 -.105 -.04 L-.10 -.46 L-.115 -.84 L-.13 -1.0 L-.17 -.86 Q-.19 -.80 -.215 -.83 L-.21 -.98 L-.2 -1.30 Q-.2 -1.43 -.12 -1.46 L-.05 -1.49 L-.05 -1.535 Q-.10 -1.58 -.095 -1.665 Q-.085 -1.76 0 -1.76 Q.085 -1.76 .095 -1.665 Q.10 -1.58 .05 -1.535 L.05 -1.49 L.12 -1.46 Q.2 -1.43 .2 -1.30 L.21 -.98 L.215 -.83 Q.19 -.80 .17 -.86 L.13 -1.0 L.115 -.84 L.10 -.46 L.105 -.04 Q.125 -.03 .115 0 L.025 0 L.02 -.44 L.008 -.80 L-.008 -.80 L-.02 -.44 L-.025 0 Z');
    const edge = g.createLinearGradient(0, 0, 0, -1.8);
    edge.addColorStop(0, '#b4cdcc');
    edge.addColorStop(.3, '#3b4a51');
    edge.addColorStop(1, '#2b323d');
    g.fillStyle = '#030405';
    g.fill(body);
    g.lineWidth = .014;
    g.strokeStyle = edge;
    g.stroke(body);
    return canvas;
}
