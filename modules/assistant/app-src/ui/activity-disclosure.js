import { updateChromeIcon } from './chrome-icons.js';

// Only a click changes expansion. Content updates never replay the transition.
export function createActivityDisclosure(node, name, onToggle) {
    const doc = node.ownerDocument;
    const toggle = doc.createElement('button');
    toggle.type = 'button';
    toggle.className = `xb-assistant-disclosure xb-assistant-${name}-toggle`;
    toggle.setAttribute('aria-expanded', 'false');
    const icon = doc.createElement('span');
    const label = doc.createElement('span');
    const chevron = doc.createElement('span');
    updateChromeIcon(chevron, 'chevronDown');
    toggle.append(icon, label, chevron);
    const panel = doc.createElement('div');
    panel.className = 'xb-assistant-disclosure-panel';
    panel.inert = true;
    const body = doc.createElement('div');
    body.className = `xb-assistant-${name}-body`;
    panel.append(body);
    node.append(toggle, panel);
    const expanded = () => toggle.getAttribute('aria-expanded') === 'true';
    toggle.addEventListener('click', () => {
        const open = !expanded();
        toggle.setAttribute('aria-expanded', String(open));
        panel.inert = !open;
        onToggle(open);
    });
    return { toggle, icon, label, body, panel, expanded };
}
