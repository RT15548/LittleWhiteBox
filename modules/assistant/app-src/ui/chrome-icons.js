const PATHS = {
    history: ['M3 4v5h5M3 9a9 9 0 1 1 .7 7M12 7v5l3 2'],
    renew: ['M4 10a8 8 0 0 1 13.7-3.7L20 9m0-5v5h-5M20 14a8 8 0 0 1-13.7 3.7L4 15m0 5v-5h5'],
    check: ['m5 12 4.5 4.5L19 7'],
    circle: ['M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0Z'],
    hourglass: ['M5 3h14M5 21h14M7 3v3c0 3 3 4 5 6 2-2 5-3 5-6V3M7 21v-3c0-3 3-4 5-6 2 2 5 3 5 6v3'],
    warning: ['M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z', 'M12 7v6m0 3v.2'],
    skipped: ['M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM6.5 6.5l11 11'],
    unknown: ['M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z', 'M9 9a3 3 0 1 1 4.6 2.5q-1.6 1-1.6 2.5m0 3v.2'],
    shield: ['M12 2 3.5 5v6c0 5 3.4 8.6 8.5 11 5.1-2.4 8.5-6 8.5-11V5L12 2Z', 'm8.5 11.5 2.5 2.4 4.6-5'],
    bolt: ['M14 2 4 14h7l-1 8 10-12h-7Z'],
    card: ['M3 4h18v16H3Z', 'M12 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Zm-7 9a4.5 4.5 0 0 1 9 0M15 9h3m-3 4h3'],
    cloud: ['M7 18h10a4.5 4.5 0 0 0 .6-9 6 6 0 0 0-11.6-.6A4.9 4.9 0 0 0 7 18Z'],
    clear: ['M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5'],
    settings: ['m9 3-.6 2.2-1.5.9-2.2-.6-2 3.5 1.6 1.6v1.8L2.7 14l2 3.5 2.2-.6 1.5.9L9 20h4l.6-2.2 1.5-.9 2.2.6 2-3.5-1.6-1.6v-1.8L19.3 9l-2-3.5-2.2.6-1.5-.9L13 3Z', 'M14 11.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z'],
    collapse: ['m14 6-6 6 6 6'],
    close: ['m6 6 12 12M18 6 6 18'],
    minimize: ['M5 12h14'],
    sidebar: ['M3 4h18v16H3Z', 'M9 4v16'],
    fullscreen: ['M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5'],
    workspace: ['M3 4h18v16H3Z', 'M15 4v16'],
    folder: ['M3 7V4h6l2 3h10v13H3Z'],
    plug: ['M9 3v5m6-5v5M7 8h10v3a5 5 0 0 1-10 0V8Zm5 8v5'],
    people: ['M14 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM3 20v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M17 5a4 4 0 0 1 0 7m1 2a5 5 0 0 1 3 5v1'],
    globe: ['M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM3 12h18M12 3c-5 5-5 13 0 18 5-5 5-13 0-18Z'],
    compress: ['M5 3h14M5 21h14', 'M12 5v5m-3-3 3 3 3-3M12 19v-5m-3 3 3-3 3 3'],
    memory: ['M5 3h15v18H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z', 'M7 3v18M11 8h5M11 12h5'],
    file: ['M5 3h9l5 5v13H5Z', 'M14 3v5h5'],
    original: ['M9 3h9v14H9Z', 'M6 7H3v14h9v-1'],
    diff: ['M4 6h7M7.5 2.5v7M14 17h7'],
    filter: ['M4 5h16l-6 7v7l-4 2v-9Z'],
    newFile: ['M5 3h9l5 5v5M5 3v18h6M14 3v5h5', 'M17 15v6M14 18h6'],
    newDirectory: ['M3 7V4h6l2 3h10v6M3 7v13h8', 'M17 15v6M14 18h6'],
    rename: ['m14 5 5 5M4 20l5-1L21 7l-5-5L4 14Z'],
    download: ['M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'],
    share: ['M12 15V3m-5 5 5-5 5 5M5 12H3v9h18v-9h-2'],
    restore: ['M3 3v5h5', 'M3 8a9 9 0 1 1 0 8'],
    save: ['M4 3h12l4 4v14H4Z', 'M8 3v6h7V3M8 21v-7h8v7'],
    plus: ['M12 5v14M5 12h14'],
    chevronDown: ['m6 9 6 6 6-6'],
    send: ['M12 19V5m-6 6 6-6 6 6'],
    stop: ['M7 7h10v10H7Z'],
    image: ['M3 4h18v16H3Z', 'M3 17l5-5 4 4 4-5 5 6M8 8h.01'],
    more: ['M7.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z', 'M13.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z', 'M19.2 12a1.2 1.2 0 1 1-2.4 0 1.2 1.2 0 0 1 2.4 0Z'],
};

export function chromeIcon(name) {
    return `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name].map(d => `<path d="${d}"/>`).join('')}</svg>`;
}

export function updateChromeIcon(button, name) {
    if (button.dataset.icon === name) return;
    const document = button.ownerDocument;
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    for (const d of PATHS[name]) {
        const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        path.setAttribute('d', d);
        svg.append(path);
    }
    button.replaceChildren(svg);
    button.dataset.icon = name;
}
