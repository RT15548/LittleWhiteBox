const INPUT_ERROR = 'apply_patch_invalid_input';
const PATCH_FILE_FIELDS = new Set(['path', 'content', 'delete', 'moveTo', 'edits']);
const PATCH_EDIT_FIELDS = new Set(['oldString', 'startLine', 'endLine', 'insertAtLine', 'newString']);
const isRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const has = (record, key) => Object.hasOwn(record, key);
const isLine = value => Number.isSafeInteger(value) && value > 0;

export function patchError(code, message, details = {}) {
    return Object.assign(new Error(message), { patchIssue: { code, ...details, message } });
}

function invalid(message, details) {
    throw patchError(INPUT_ERROR, message, details);
}

function editMode(edit, details) {
    if (!isRecord(edit) || Object.keys(edit).some(key => !PATCH_EDIT_FIELDS.has(key)) || typeof edit.newString !== 'string') {
        invalid('Each edit needs a string newString and one valid location.', details);
    }
    const old = has(edit, 'oldString');
    const range = has(edit, 'startLine') || has(edit, 'endLine');
    const insert = has(edit, 'insertAtLine');
    if (Number(old) + Number(range) + Number(insert) !== 1) invalid('Choose oldString, startLine/endLine, or insertAtLine for this edit.', details);
    if (old && (typeof edit.oldString !== 'string' || edit.oldString === '')) invalid('oldString must be non-empty text.', details);
    if (range && (!isLine(edit.startLine) || !isLine(edit.endLine))) invalid('startLine and endLine must be positive integers.', details);
    if (insert && !isLine(edit.insertAtLine)) invalid('insertAtLine must be a positive integer.', details);
    return old ? 'text' : 'line';
}

export function parseApplyPatch(args) {
    if (!isRecord(args) || Object.keys(args).some(key => key !== 'files') || !Array.isArray(args.files) || !args.files.length) {
        invalid('Provide a non-empty files array.');
    }
    const operations = Array.from(args.files, (file, fileIndex) => {
        if (!isRecord(file) || typeof file.path !== 'string' || !file.path.trim()) invalid('Each file needs a path.', { fileIndex });
        const path = file.path.trim();
        const details = { path, fileIndex };
        if (Object.keys(file).some(key => !PATCH_FILE_FIELDS.has(key))) invalid('File entries use path with content, delete, moveTo, or edits.', details);
        const add = has(file, 'content');
        const remove = has(file, 'delete');
        const move = has(file, 'moveTo');
        const update = has(file, 'edits');
        if (add && !remove && !move && !update && typeof file.content === 'string') return { type: 'add', path, content: file.content };
        if (remove && !add && !move && !update && file.delete === true) return { type: 'delete', path };
        if (add || remove || (!move && !update)) invalid('Use content to add, delete: true to remove, or moveTo and/or edits for an existing file.', details);
        if (move && (typeof file.moveTo !== 'string' || !file.moveTo.trim())) invalid('moveTo must be a destination path.', details);
        if (update && (!Array.isArray(file.edits) || !file.edits.length)) invalid('edits must be a non-empty array.', details);
        const edits = update ? file.edits : [];
        const modes = Array.from(edits, (edit, editIndex) => editMode(edit, { ...details, editIndex }));
        if (new Set(modes).size > 1) invalid('Use either oldString or line numbers for all edits to this file.', details);
        return { type: 'update', path, moveTo: move ? file.moveTo.trim() : '', edits };
    });
    return { operations };
}
