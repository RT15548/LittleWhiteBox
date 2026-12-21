// Keep the host's .mes_text untouched. Insert new parts in reading order, but
// never detach a live editor just because another control appeared beside it.
const order = /** @type {const} */ (['controls', 'notice', 'editor']);
const partAttribute = 'data-lwb-message-part';

/**
 * @param {Element} body
 * @param {HTMLElement} node
 * @param {typeof order[number]} part
 */
export function mountMessagePart(body, node, part) {
    let anchor = body;
    const position = order.indexOf(part);
    for (let sibling = body.nextElementSibling; sibling; sibling = sibling.nextElementSibling) {
        if (sibling === node) return;
        const rank = order.indexOf(sibling.getAttribute(partAttribute));
        if (rank >= 0 && rank < position) anchor = sibling;
    }
    node.setAttribute(partAttribute, part);
    anchor.after(node);
}
