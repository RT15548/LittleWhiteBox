import { replyAction } from '../tts-config.js';

const paths = {
    audio: 'M3 10v4m4-9v14m5-17v20m5-15v10m4-7v4',
    users: 'M15 21v-2a6 6 0 0 0-12 0v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8m7-7a4 4 0 0 1 0 7m1 3a6 6 0 0 1 4 6',
    scene: 'm12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6Z',
    prompt: 'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
    library: 'M3 5v14m5-16v18m5-18v18m4-16 4 14',
    delete: 'M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7',
    close: 'm6 6 12 12M6 18 18 6',
    up: 'm6 15 6-6 6 6', down: 'm6 9 6 6 6-6', next: 'M18 5v14M6 5v14l9-7z', prev: 'M6 5v14M18 5v14l-9-7z',
    play: 'M7 4v16l12-8z', pause: 'M8 5v14m8-14v14', stop: 'M6 6h12v12H6z',
    retry: 'M3 4v6h6M3.5 10a9 9 0 1 1 .6 6',
    loading: 'M20 12a8 8 0 1 1-8-8',
    radio: 'M4 17a10 10 0 0 1 0-10M8 15a5 5 0 0 1 0-6m8 6a5 5 0 0 0 0-6m4 8a10 10 0 0 0 0-10M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0m2 2v7',
    volume: 'M3 9h4l5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
    mute: 'M3 9h4l5-4v14l-5-4H3zM16 9l6 6m0-6-6 6',
    back: 'm15 5-7 7 7 7',
    forward: 'M4 12h16m-6-6 6 6-6 6',
    list: 'M4 6h.5m4 0H21M4 12h.5m4 0H21M4 18h.5m4 0H21',
    edit: 'M4 16 16 4l4 4L8 20H4zm9-9 4 4',
    download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    settings: 'M3 7h8m4 0h6M3 17h3m4 0h11M15 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0M10 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
    locate: 'M12 2v5m0 10v5M2 12h5m10 0h5m-2 0a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    drag: 'M9 5v.1m0 6.9v.1m0 6.9v.1m6-14.1v.1m0 6.9v.1m0 6.9v.1',
};
export function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', name === 'drag' ? '4' : '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', paths[name]);
    svg.append(path);
    return svg;
}
export function el(tag, className, ...children) {
    const n = document.createElement(tag);
    n.className = className;
    n.append(...children.filter(x => x != null));
    return n;
}
export function notify(message, error = false) {
    (error ? globalThis.toastr?.error : globalThis.toastr?.info)?.(String(message), '语音工作室', { escapeHtml: true });
}
export function guard(fn) {
    return async (...args) => {
        try { return await fn(...args); }
        catch (error) { if (error.name !== 'AbortError') notify(error.message, true); }
    };
}
export function button(text, action, name, className = '') {
    const b = el('button', 'btn ' + className, name ? icon(name) : null, className.includes('icon') ? null : text);
    b.type = 'button';
    b.title = text;
    b.setAttribute('aria-label', text);
    b.addEventListener('click', guard(action));
    return b;
}
export const ib = (name, text, action, primary = '') => button(text, action, name, 'icon ' + primary);

// This switch controls AI replies, independently of playback pacing or prefetch.
export function autoReplyButton({ getConfig, setAuto }, className = 'dot') {
    const current = () => {
        const config = getConfig();
        return config?.replyAction ?? replyAction(config?.studio);
    };
    const dot = button('', async event => {
        event.stopPropagation();
        if (!setAuto || dot.disabled) return;
        dot.disabled = true;
        try { await setAuto(current() === 'manual'); }
        finally { dot.disabled = false; dot.paint(); }
    }, '', className);
    dot.paint = () => {
        const action = current();
        const label = action === 'prepare' ? '自动准备台词' : '自动朗读新回复';
        dot.dataset.action = action;
        dot.setAttribute('aria-label', label);
        if (className === 'auto-reply') dot.textContent = label;
        dot.setAttribute('aria-pressed', String(action !== 'manual'));
        dot.title = action === 'manual' ? '自动分析并朗读新回复，可能产生费用' : '已开启' + label + '，点击关闭';
    };
    dot.paint();
    return dot;
}
export const row = (...children) => el('div', 'row', ...children);
export const small = text => el('span', 'muted', text);
export const field = (name, control, hint) => el('label', 'field', name, control, hint ? small(hint) : null);
export function input(value, type = 'text', placeholder = '') {
    const node = el(type === 'textarea' ? 'textarea' : 'input', 'input');
    if (type !== 'textarea') node.type = type;
    node.autocomplete = type === 'password' ? 'new-password' : 'off';
    node.value = value ?? '';
    node.placeholder = placeholder;
    return node;
}
export function select(items, value, onChange) {
    const node = el('select', 'input');
    for (const entry of items) {
        const [id, label] = Array.isArray(entry) ? entry : [entry, entry];
        node.add(new Option(label, id));
    }
    node.value = value;
    if (onChange) node.onchange = guard(() => onChange(node.value));
    return node;
}

export function host(id, base, styles = [], floating = true) {
    const container = el('div', 'xb-studio-host');
    container.id = id;
    const theme = getComputedStyle(document.body);
    const rgb = theme.getPropertyValue('--SmartThemeBodyColor') && theme.color.match(/[\d.]+/g)?.map(Number);
    const dark = rgb?.length >= 3 ? rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722 > 145
        : matchMedia('(prefers-color-scheme: dark)').matches;
    container.dataset.theme = dark ? 'dark' : 'light';
    const shadow = container.attachShadow({ mode: 'open' });
    // An unstyled dialog would participate in the host's chat layout and
    // could scroll its transformed root before the fixed positioning loads.
    container.style.display = 'none';
    const loading = [];
    const main = el('div', 'studio');
    for (const css of ['style', ...styles]) {
        const link = el('link', '');
        link.rel = 'stylesheet';
        link.href = base + '/modules/tts/studio/' + css + '.css';
        loading.push(new Promise(resolve => {
            link.onload = () => resolve(true);
            link.onerror = () => { notify('加载样式失败 · ' + css, true); resolve(false); };
        }));
        shadow.append(link);
    }
    shadow.append(main);
    if (floating) document.body.append(container);
    const ready = Promise.all(loading).then(([styled]) => {
        if (styled) container.style.removeProperty('display');
    });
    return { container, shadow, main, ready };
}
