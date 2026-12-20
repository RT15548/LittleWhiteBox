// Read the live message once, on click. Text offsets and element child offsets
// both refer to this traversal, including its synthetic paragraph breaks.
const NON_STORY = '.xb-nd-img, button, input, textarea, select, script, style, template, iframe, svg, canvas, [hidden]';
const BLOCK = 'p, div, li, blockquote, pre, h1, h2, h3, h4, h5, h6, section, article, tr, dt, dd, br, hr';

export function snapshotDisplayedSelection(root, range, selectionText) {
    if (!root.isConnected || range.collapsed || !root.contains(range.commonAncestorContainer)) return null;
    const view = root.ownerDocument.defaultView;
    let displayText = '';
    let selectionStart, selectionEnd;
    let crossedControl = false;

    function visit(node) {
        if (node.nodeType === 3) {
            if (node === range.startContainer) selectionStart = displayText.length + range.startOffset;
            if (node === range.endContainer) selectionEnd = displayText.length + range.endOffset;
            displayText += node.nodeValue;
            return;
        }
        if (node.nodeType !== 1) return;
        if (node.matches(NON_STORY)) {
            if (selectionStart !== undefined && selectionEnd === undefined) crossedControl = true;
            return;
        }
        const style = view?.getComputedStyle?.(node) ?? node.style;
        if (style.display === 'none' || style.visibility === 'hidden' || style.contentVisibility === 'hidden') return;
        const block = node !== root && (node.matches(BLOCK) || style.display === 'block');
        if (block) displayText += '\n';
        const closed = node.matches('details:not([open])');
        let index = 0;
        const markBoundary = () => {
            if (node === range.startContainer && index === range.startOffset) selectionStart = displayText.length;
            if (node === range.endContainer && index === range.endOffset) selectionEnd = displayText.length;
        };
        markBoundary();
        for (const child of node.childNodes) {
            if (!closed || child.tagName === 'SUMMARY') visit(child);
            index++;
            markBoundary();
        }
        if (block) displayText += '\n';
    }

    visit(root);
    if (!(selectionStart < selectionEnd)) return null;
    // A native selection spanning an image can include its toolbar/title.
    // Otherwise preserve the browser's selected text, including its spacing.
    if (crossedControl) selectionText = displayText.slice(selectionStart, selectionEnd).trim();
    return { displayText, selectionStart, selectionEnd, selectionText };
}
