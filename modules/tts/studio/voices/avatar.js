import { bindingFor, matchCharacter, readLibrary } from './library.js';
import { coverUrl } from './catalog.js';
import { localAvatar } from './avatar-source.js';

export function roleAvatar(role, language) {
    return localAvatar(role?.avatar) || coverUrl(bindingFor(role, 'fish', language)?.cover) || coverUrl(role?.bindings?.fish?.cover);
}

export function getAvatar(config, { roleId, speaker, language } = {}, context) {
    try {
        return roleAvatar(matchCharacter(readLibrary(config), speaker, language, roleId, context), language);
    } catch {
        // Missing, ambiguous, or out-of-scope roles must not borrow a face.
        return '';
    }
}

export function avatarNode(ui, name, src) {
    const node = ui.el('span', 'vc-avatar', Array.from(name || '?')[0]);
    if (src) {
        const image = ui.el('img');
        image.alt = '';
        image.loading = 'lazy';
        image.referrerPolicy = 'no-referrer';
        image.onerror = () => image.remove();
        image.src = src;
        node.append(image);
    }
    return node;
}
