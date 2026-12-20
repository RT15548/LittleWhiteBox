// Relative to the card workspace. Only these files belong to the author's
// account; other notes are local and playable files have their own targets.
export const DESIGN_FILE = 'design.md';
export const WORK_FILE = 'work.md';
export const CHECKS_DIR = 'checks';

export function isWorkPath(relative) {
    return relative === WORK_FILE || isCheckPath(relative);
}

export function isCheckPath(relative) {
    if (typeof relative !== 'string') return false;
    const [dir, name, extra] = relative.split('/');
    return dir === CHECKS_DIR && extra === undefined && name?.endsWith('.json')
        && name.length > '.json'.length && !name.includes('\\');
}

export function isPrivateFile(target) {
    return target?.kind === 'design' || target?.kind === 'work';
}

export function privateFileKind(relative) {
    if (relative === DESIGN_FILE) return 'design';
    return isWorkPath(relative) ? 'work' : null;
}
