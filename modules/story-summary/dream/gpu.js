import { createDreamLettering } from './inscription.js';
import { GLSL_COMMON, FULL_VS, SKY_FS, BG_FS, DUST_VS, DUST_FS, BUB_VS, BUB_FS, PERSON_VS, PERSON_FS, LENS_FS } from './shaders.js';

const CELL_W = 288, CELL_H = 120, COLS = 4, ROWS = 4;
const MIN_INSCRIPTION = 30, MAX_INSCRIPTION = 48, INSCRIPTION_WIDTH = CELL_W * .89;
// The membrane maps one atlas cell across 1.76 projected radii.
const FONT_SCALE = 1.76 / CELL_W;
const fontFor = span => Math.min(MAX_INSCRIPTION, Math.floor(MAX_INSCRIPTION * INSCRIPTION_WIDTH / span));
export const DREAM_MIN_FONT_PX = 11;
export const DREAM_MIN_TEXT_RADIUS = DREAM_MIN_FONT_PX / (MAX_INSCRIPTION * FONT_SCALE);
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
        gl.getExtension('WEBGL_lose_context')?.loseContext();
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
        const sky = program(FULL_VS, SKY_FS);
        const clouds = texture();
        const skyBuffer = track(gl.createFramebuffer(), gl.deleteFramebuffer);
        let skyWidth = 0, skyHeight = 0, skyView, skyTime = 0;
        const bg = program(FULL_VS, BG_FS), membrane = program(BUB_VS, BUB_FS);
        const dust = program(DUST_VS, DUST_FS);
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
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, 3);
        let atlasDirty = true;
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
        const fontSizes = new Float32Array(DREAM_HIT_LIMIT);
        const lettering = createDreamLettering(value => !!layout(value));
        const silhouette = texture();
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, drawObserver());
        gl.generateMipmap(gl.TEXTURE_2D);

        function layout(value) {
            const width = g.measureText(value).width;
            if (fontFor(width) >= 40) return { lines: [value], font: fontFor(width) };
            if (fontFor(width / 2) < MIN_INSCRIPTION) return null;
            const characters = Array.from(value);
            let best = { lines: [value], width, score: width };
            for (let i = 1; i < characters.length; i++) {
                const before = characters[i - 1], after = characters[i];
                if (/^[“「『（(]$/u.test(before) || /^[，。！？、；：）”」』,.!?;:)]$/u.test(after)
                    || /[\p{L}\p{N}]/u.test(before) && /[\p{L}\p{N}]/u.test(after) && !/[\p{Script=Han}]/u.test(before + after)) continue;
                const lines = [characters.slice(0, i).join('').trim(), characters.slice(i).join('').trim()];
                const span = Math.max(...lines.map(line => g.measureText(line).width));
                // Prefer a natural pause over breaking up a short quotation.
                const pause = /[，。！？；：、,.!?:;]/u.test(before);
                const score = pause ? span - MAX_INSCRIPTION * 1.2 : span;
                if (fontFor(span) >= MIN_INSCRIPTION && score < best.score) best = { width: span, lines, score };
            }
            const font = fontFor(best.width);
            return font >= MIN_INSCRIPTION ? { lines: best.lines, font } : null;
        }
        function write(cell, text, radius) {
            const scale = radius * FONT_SCALE;
            if (!text || scale * MAX_INSCRIPTION <= DREAM_MIN_FONT_PX) return 0;
            if (written[cell] === text) return fontSizes[cell] * scale;
            written[cell] = text;
            g.clearRect(0, 0, CELL_W, CELL_H);
            const { lines, font } = layout(text);
            fontSizes[cell] = font;
            setFont(font);
            lines.forEach((line, i) => g.fillText(line, CELL_W / 2, CELL_H / 2 + (i - (lines.length - 1) / 2) * (font + 5)));
            setFont(MAX_INSCRIPTION);
            bindTexture(atlas);
            gl.texSubImage2D(gl.TEXTURE_2D, 0, (cell % COLS) * CELL_W, Math.floor(cell / COLS) * CELL_H, gl.RGBA, gl.UNSIGNED_BYTE, glyph);
            atlasDirty = true;
            return font * scale;
        }
        function draw({ basis, length, scale, time, feet, visible, focus, dim, presence }) {
            if (atlasDirty) {
                bindTexture(atlas);
                gl.generateMipmap(gl.TEXTURE_2D);
                atlasDirty = false;
            }
            const width = canvas.width, height = canvas.height;
            function use({ p, u }) {
                gl.useProgram(p);
                gl.uniform3fv(u.uEye, basis.eye);
                gl.uniform3fv(u.uRight, basis.right);
                gl.uniform3fv(u.uUp, basis.up);
                gl.uniform3fv(u.uFront, basis.front);
                gl.uniform2f(u.uRes, width, height);
                gl.uniform1f(u.uL, length * scale);
                gl.uniform1f(u.uTime, time);
                gl.uniform1f(u.uDim, dim);
                gl.uniform1f(u.uFocus, focus);
                return u;
            }
            gl.bindVertexArray(bare);
            gl.disable(gl.BLEND);
            // Only the diffuse nebula needs noise sampling. Keep stars, text and silhouettes at full resolution.
            const skyScale = Math.min(1, Math.sqrt(320000 / (width * height)));
            const w = Math.max(1, Math.round(width * skyScale)), h = Math.max(1, Math.round(height * skyScale));
            bindTexture(clouds);
            const view = [width, height, length * scale, ...basis.front, ...basis.right];
            if (!skyView || time - skyTime >= .25 || view.some((v, i) => skyView[i] !== v)) {
                gl.bindFramebuffer(gl.FRAMEBUFFER, skyBuffer);
                if (w !== skyWidth || h !== skyHeight) {
                    skyWidth = w;
                    skyHeight = h;
                    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
                    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, clouds, 0);
                }
                gl.viewport(0, 0, w, h);
                gl.uniform2f(use(sky).uSkyRes, w, h);
                gl.drawArrays(gl.TRIANGLES, 0, 3);
                gl.bindFramebuffer(gl.FRAMEBUFFER, null);
                skyView = view;
                skyTime = time;
            }
            gl.viewport(0, 0, width, height);
            let u = use(bg);
            gl.uniform1i(u.uSky, 0);
            if (feet) {
                const spread = length * scale / feet.z;
                gl.uniform4f(u.uPool, feet.x * scale, feet.y * scale, spread * 1.65, spread * .38);
            }
            gl.uniform1f(u.uPoolOn, feet ? presence : 0);
            gl.drawArrays(gl.TRIANGLES, 0, 3);
            gl.enable(gl.BLEND);
            gl.blendFunc(gl.ONE, gl.ONE);
            use(dust);
            gl.drawArrays(gl.POINTS, 0, 5120);
            const split = feet ? visible.findIndex(item => item.screen.z < feet.z) : -1;
            for (let i = 0; i < visible.length; i++) {
                const { point, row, worldRadius, alpha, cell, light } = visible[i];
                instances.set([point[0], point[1], point[2], worldRadius, row.marked ? -row.seed : row.seed, alpha, cell, light], i * 8);
            }
            function film(start, end) {
                if (start === end) return;
                gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
                u = use(membrane);
                gl.uniform1f(u.uAperture, .085 + dim * .18);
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
                gl.uniform1f(u.uPH, 1.22);
                gl.uniform1f(u.uA, presence);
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
    canvas.width = 160;
    canvas.height = 320;
    const g = canvas.getContext('2d');
    g.save();
    g.scale(1, 2);
    const glow = g.createRadialGradient(80, 78, 8, 80, 78, 79);
    glow.addColorStop(0, '#96c5de58');
    glow.addColorStop(.55, '#8daaca24');
    glow.addColorStop(1, '#8393af00');
    g.fillStyle = glow;
    g.fillRect(0, 0, 160, 160);
    g.restore();

    const rim = g.createLinearGradient(0, 0, 0, 320);
    rim.addColorStop(0, '#9baac4');
    rim.addColorStop(.32, '#475667');
    rim.addColorStop(.68, '#62747c');
    rim.addColorStop(1, '#ccdfdb');
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.strokeStyle = rim;
    g.lineWidth = 2.6;
    g.fillStyle = '#030508';
    function silhouette(path) {
        const shape = new Path2D(path);
        g.fill(shape);
        g.stroke(shape);
    }
    // A soft hood and loose layers keep the figure anonymous, even close up.
    silhouette(`M55 183 L104 183 Q101 243 100 297 L100 306
        Q110 312 105 316 L84 316 L84 298 L80 222
        L72 264 L66 304 L65 313 L44 313 Q42 309 50 304 L52 288 Z`);
    silhouette(`M65 56 Q62 67 56 71 C45 77 46 96 42 114
        L32 162 Q30 168 37 170 L37 180 Q40 186 45 180 L52 153
        Q50 187 39 206 Q68 216 86 212 L91 205 L92 213 L111 211
        Q106 177 108 148 L113 177 Q118 184 122 178 L122 168 Q129 167 126 159
        L118 102 C116 83 113 76 102 70 Q95 65 94 56 Z`);
    g.fillStyle = '#080e17';
    silhouette(`M60 61 C59 48 51 44 54 27 Q57 5 82 6 C100 7 109 21 106 39
        Q104 52 101 59 L106 66 Q103 82 80 94 Q61 85 55 69 Z`);
    g.strokeStyle = '#7c9db5';
    silhouette(`M102 57 Q86 70 60 61 C42 58 36 79 12 74
        L17 80 L9 84 C31 91 43 73 60 76 Q88 82 106 66 Z`);
    g.strokeStyle = '#46596b99';
    g.stroke(new Path2D('M56 103 Q56 141 49 167 M105 99 Q104 130 111 165 M62 163 L51 204 M98 176 L102 205 M78 11 Q92 29 85 53'));
    return canvas;
}
