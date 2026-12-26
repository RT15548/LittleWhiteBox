const paths = {
    library: 'M3 7v11a2 2 0 0 0 2 2h12M9 4h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM7 13l4-4 4 4 2-2 4 4M17 7.5h.1',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
    person: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4.5 20a7.5 6 0 0 1 15 0',
    folder: 'M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
    swap: 'M3 8h17l-4-4M21 16H4l4 4',
    storage: 'M3 14l2.5-9h13l2.5 9v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 13h18m-4 3h.1',
    import: 'M12 3v12m-5-5 5 5 5-5M4 14v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
    share: 'M12 15V3M7 8l5-5 5 5M5 11H4v9h16v-9h-1',
    plus: 'M5 12h14M12 5v14',
    more: 'M5 12h.1M12 12h.1M19 12h.1',
    view: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm6 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
    select: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 12l3 3 5-6',
    tick: 'M5 12l5 5L20 7',
    down: 'M6 9l6 6 6-6',
    left: 'M15 5l-7 7 7 7',
    right: 'M9 5l7 7-7 7',
    close: 'M6 6l12 12M6 18 18 6',
    info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 11v5m0-9v.3',
    copy: 'M10 8h9a1 1 0 0 1 1 1v11H9V9a1 1 0 0 1 1-1ZM5 15H4V4h11v1',
    edit: 'M4 16 16 4a2 2 0 0 1 3 0l1 1a2 2 0 0 1 0 3L8 20l-5 1Zm10-10 4 4',
    paste: 'M9 5H5v16h14V5h-4M9 3h6v4H9ZM9 12h6m-6 4h4',
    history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l4 2',
    remove: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
    compress: 'M3 9h6V3M21 15h-6v6M9 9 3 3m12 12 6 6',
};

export function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const path = document.createElementNS(ns, 'path');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    path.setAttribute('d', paths[name]);
    path.setAttribute('stroke-width', name === 'more' ? '3.4' : '1.65');
    svg.append(path);
    return svg;
}
