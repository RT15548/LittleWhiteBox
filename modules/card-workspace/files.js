import { locateVariableFile, projectVariableFiles } from '../variables/state3/definition/card-files.js';
import { CARD_EXTENSION } from '../variables/state3/definition/format.js';
import { CARD_ROOT, rootFor, decodeCardKey } from './paths.js';
import { serializeItemDocument, parseItemDocument, itemDocumentPath, ITEM_KINDS } from './item-document.js';
import { projectAssetTask } from './asset-task.js';
import { DESIGN_FILE, WORK_FILE, isCheckPath, isPrivateFile, privateFileKind } from './project-paths.js';
export { CARD_ROOT, rootFor } from './paths.js';
export { DESIGN_FILE } from './project-paths.js';

// File layout and projections are shared by the tool, host and workspace UI.
export const CARD_FILE = 'card.json';
export const TEXT_FIELDS = ['description', 'personality', 'scenario', 'mes_example', 'system_prompt', 'post_history_instructions', 'creator_notes'];
export const CARD_FIELDS = ['name', 'tags', 'creator', 'character_version'];
export const json = value => JSON.stringify(value, null, 2);

export function locateFile(path) {
    if (!path.startsWith(CARD_ROOT)) return null;
    const parts = path.slice(CARD_ROOT.length).split('/');
    if (parts.length < 2) return null;
    const avatar = decodeCardKey(parts.shift());
    if (!avatar) return null;
    const relative = parts.join('/');
    const base = { avatar, root: rootFor(avatar), relative };
    if (relative === CARD_FILE) return { ...base, kind: 'card' };
    const kind = privateFileKind(relative);
    if (kind) return { ...base, kind };
    const variables = locateVariableFile(relative);
    if (variables) return { ...base, ...variables };
    const field = TEXT_FIELDS.find(key => relative === `${key}.md`);
    if (field) return { ...base, kind: 'field', field };
    let match = relative.match(/^message\/(0|[1-9]\d*)\.md$/);
    if (match) return { ...base, kind: 'greeting', index: Number(match[1]) };
    match = relative.match(/^world_book\/([^/]+)\/([^/]+)\.md$/);
    if (match) {
        const book = decodeCardKey(match[1]);
        return book ? { ...base, kind: 'world', book } : null;
    }
    match = relative.match(/^(regex|tasks)\/([^/]+)\.md$/);
    if (match) return { ...base, kind: match[1] };
    return null;
}

export function projectCard(data) {
    return { ...Object.fromEntries(CARD_FIELDS.map(key => [key, data[key] ?? (key === 'tags' ? [] : '')])), world: data.extensions?.world || '' };
}

// A scratch document can replace the draft of an already opened item. The
// saved original belongs to that destination item, not to the scratch path.
function replacesSameCardItem(source, destination) {
    if (typeof destination.originalContent !== 'string') return false;
    try {
        const target = locateFile(destination.path);
        const kind = target?.kind;
        // The definition file owns the saved version of the whole variable package.
        if (kind === 'variables') return target.settings;
        // These single-file targets are identified by their path alone.
        if (isPrivateFile(target) || ['field', 'greeting', 'card'].includes(kind)) return true;
        return !!ITEM_KINDS[kind] && parseItemDocument(kind, source.content).id === parseItemDocument(kind, destination.originalContent).id;
    } catch {
        // A workspace move accepts unfinished documents. Save validates them.
        return false;
    }
}

// A pending check rename owns its original relative name and content until
// the account confirms the move. A second rename still compares with the
// first saved name. Moving a scratch file into a card is a new draft.
export function cardMoveOriginal(source, path, destination) {
    const from = locateFile(source.path), to = locateFile(path);
    if (isCheckPath(to?.relative) && from?.root === to.root && isCheckPath(from.relative) && source.originalContent) {
        if (destination) throw new Error('local_destination_exists');
        const original = source.originalRelativePath ?? from.relative;
        return { originalContent: source.originalContent, originalRelativePath: original === to.relative ? undefined : original };
    }
    if (destination && replacesSameCardItem(source, destination)) return destination;
    // The saved package belongs to the source card. A user moving its files
    // into another card creates a draft there, even if every byte is unchanged.
    if (to?.kind === 'variables' && (from?.kind !== 'variables' || from.root !== to.root)) return { originalContent: null };
    if (isCheckPath(to?.relative) || source.originalRelativePath) return { originalContent: null };
    return source;
}

export function projectItem(target, value) {
    if (value == null) return null;
    return serializeItemDocument(target.kind, target.kind === 'tasks' ? projectAssetTask(value) : value, target.id);
}

export function projectNotes(root, design, work) {
    const notes = new Map([[DESIGN_FILE, design ?? ''], [WORK_FILE, ''], ...work]);
    return Array.from(notes, ([relative, content]) => ({ path: root + relative, content }));
}

export function cardFiles(avatar, data, books, design = '', work = new Map()) {
    const root = rootFor(avatar);
    const files = [...projectNotes(root, design, work), { path: root + CARD_FILE, content: json(projectCard(data)) }];
    for (const field of TEXT_FIELDS) files.push({ path: `${root}${field}.md`, content: String(data[field] || '') });
    [data.first_mes || '', ...(data.alternate_greetings || [])].forEach((content, index) => {
        files.push({ path: `${root}message/${index}.md`, content });
    });
    const occupied = new Set();
    const addItem = (kind, prefix, id, item) => {
        const path = itemDocumentPath(`${root}${prefix}/`, String(item[ITEM_KINDS[kind].name] || ''), occupied);
        occupied.add(path);
        files.push({ path, content: projectItem({ kind, id }, item) });
    };
    for (const [name, book] of books) for (const [id, entry] of Object.entries(book.entries || {})) addItem('world', `world_book/${encodeURIComponent(name)}`, Number(id), entry);
    for (const item of data.extensions?.regex_scripts || []) addItem('regex', 'regex', item.id, item);
    for (const item of data.extensions?.['xiaobaix-tasks']?.tasks || []) addItem('tasks', 'tasks', item.id, item);
    files.push(...projectVariableFiles(root, data.extensions?.[CARD_EXTENSION]));
    return files;
}
