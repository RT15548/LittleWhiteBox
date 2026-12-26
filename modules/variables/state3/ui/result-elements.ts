export function element<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    if (text !== undefined) {node.textContent = text;}
    if (className) {node.className = className;}
    return node;
}

/** Large arrays and long comparisons only allocate their contents while open. */
export function fold(title: string, render: (body: HTMLElement) => void, className = '', expanded = false) {
    const node = element('details', undefined, className), body = element('div');
    node.append(element('summary', title), body);
    const update = () => {
        if (!node.open) {body.replaceChildren();}
        else if (!body.childNodes.length) {render(body);}
    };
    node.addEventListener('toggle', update);
    if (expanded) {node.open = true; update();}
    return node;
}

export function expandableText(value: string, label: string, className?: string) {
    if (value.length <= 96 && !value.includes('\n')) {return element('p', value, className);}
    const node = element('details', undefined, className);
    node.append(element('summary', label), element('p', value));
    return node;
}
