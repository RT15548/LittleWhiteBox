// Stable SillyTavern identity shared by Draw and TTS. Neither the display
// name nor the index in characters[] survives renaming / reordering.
export function activeCards(context) {
    if (!context) return [];
    const present = value => value !== '' && value != null;
    if (present(context.groupId)) {
        const members = (Array.isArray(context.groups) ? context.groups : [])
            .find(group => String(group?.id) === String(context.groupId))?.members;
        return Array.isArray(members) ? [...new Set(members.filter(v => typeof v === 'string' && v))] : [];
    }
    if (!present(context.characterId)) return [];
    const index = Number(context.characterId);
    const avatar = Number.isInteger(index) && index >= 0 && Array.isArray(context.characters) && context.characters[index]?.avatar;
    return typeof avatar === 'string' && avatar ? [avatar] : [];
}

export function hostCards(context) {
    const seen = new Set();
    const cards = [];
    for (const c of Array.isArray(context?.characters) ? context.characters : []) {
        if (typeof c?.avatar !== 'string' || !c.avatar || seen.has(c.avatar)) continue;
        seen.add(c.avatar);
        cards.push({ avatar: c.avatar, name: typeof c.name === 'string' ? c.name : '' });
    }
    return cards;
}

export function cardOptions(cards, selected = '', active = []) {
    const result = [['', '全部角色卡']];
    for (const { name, avatar } of cards) {
        result.push([avatar, (active.includes(avatar) ? '当前 · ' : '') + (name ? name + ' · ' : '') + avatar]);
    }
    if (selected && !cards.some(c => c.avatar === selected)) result.push([selected, '未找到 · ' + selected]);
    return result;
}

// A card-local role shadows an unbound role of the same name. Distinct
// groups of the same scope keep their identity and may use unique aliases.
export function inCardScope(characters, avatars) {
    if (!characters.some(c => c?.cardAvatar)) return characters;
    const cards = new Set(avatars || []);
    const key = c => String(c?.name || '').trim().normalize('NFKC').toLowerCase();
    const local = new Set(characters.filter(c => c?.cardAvatar && cards.has(c.cardAvatar)).map(key));
    return characters.filter(c => c?.cardAvatar ? cards.has(c.cardAvatar) : !local.has(key(c)));
}
