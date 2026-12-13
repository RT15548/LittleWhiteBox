import { characterReference, characterReferenceFiles, REFERENCE_PROVIDERS } from './character-reference.js';
import references from './reference-image-contract.cjs';
import { CHARACTER_REFERENCE_COPY as COPY, CHARACTER_REFERENCE_FORMATS, characterReferenceUrl,
    prepareCharacterReferenceFile } from '../providers/novelai/character-reference-files.js';
import { observeBackgroundTask } from '../../../shared/common/async-errors.js';

const labels = { openai: 'GPT Image', gemini: 'Gemini', novelai: 'NovelAI（仅主图，' + COPY.cost + '）' };

export function createCharacterReferenceEditor({ save, prepare, provider, whileSaving = operation => operation() }) {
    // The character list can be redrawn while an upload is pending.
    const pending = new Map();
    return function mount(document, character) {
        const id = character.id;
        let ref = characterReference(character);
        const element = (tag, classes, text = '') => {
            const node = document.createElement(tag);
            node.className = classes;
            node.textContent = text;
            return node;
        };
        const button = (text, onClick, classes = 'btn btn-sm') => {
            const node = element('button', classes, text);
            node.type = 'button';
            node.addEventListener('click', onClick);
            return node;
        };
        const row = element('div', 'nd-character-reference');
        const strip = element('div', 'nd-reference-strip');
        let selected = ref?.file;
        let replacing;
        const input = element('input', 'nd-character-reference-input');
        input.type = 'file';
        input.accept = CHARACTER_REFERENCE_FORMATS;
        input.hidden = true;
        function pick(targetFile) {
            replacing = targetFile;
            input.multiple = !targetFile;
            input.click();
        }
        const add = button('', () => pick());
        const replace = button(COPY.replace, () => pick(selected));
        const remove = button(COPY.remove, () => submit({ targetFile: selected, bytes: null }));
        const promote = button('设为主图', () => submit({ operation: 'promote', targetFile: selected }));
        const actions = element('div', 'nd-reference-actions');
        actions.append(promote, replace, remove);
        const status = element('span', 'status-text');
        status.setAttribute('role', 'status');
        const choices = element('div', 'character-reference-choices');
        const cost = element('small', 'form-hint', COPY.cost);
        choices.append(element('span', 'form-label', '应用于'));
        const switches = REFERENCE_PROVIDERS.map(provider => {
            const label = element('label', '');
            const box = element('input', '');
            box.type = 'checkbox';
            box.dataset.referenceProvider = provider;
            box.addEventListener('change', () => submit({ toggle: { provider, enabled: box.checked } }));
            label.append(box, labels[provider]);
            choices.append(label);
            return box;
        });
        row.append(element('span', 'form-label', COPY.label), strip, actions, input, cost, choices, status);
        function select(file) {
            selected = file;
            promote.hidden = file === ref?.file;
            for (const thumb of strip.querySelectorAll('[data-file]')) {
                thumb.setAttribute('aria-pressed', String(thumb.dataset.file === file));
            }
        }
        function thumbnail(file, index) {
            const thumb = button('', () => select(file), 'nd-reference-thumb');
            thumb.dataset.file = file;
            const photo = element('img', '');
            photo.alt = index === 0 ? '角色主图' : `角色补充图 ${index}`;
            photo.loading = 'lazy';
            photo.src = characterReferenceUrl(file);
            thumb.append(photo);
            if (!index && ref.extraFiles?.length) thumb.append(element('span', '', '主图'));
            return thumb;
        }
        function render(next, error = '') {
            ref = next;
            const busy = pending.has(id);
            const files = characterReferenceFiles(ref);
            actions.hidden = choices.hidden = !ref;
            cost.hidden = provider !== 'novelai' || Boolean(ref);
            add.textContent = ref ? '＋' : COPY.add;
            add.title = ref ? '添加补充图' : COPY.add;
            add.setAttribute('aria-label', add.title);
            add.classList.toggle('nd-reference-add', Boolean(ref));
            add.hidden = files.length >= references.MAX_CHARACTER_IMAGES;
            const thumbs = strip.querySelectorAll('[data-file]');
            if (!strip.contains(add) || thumbs.length !== files.length || files.some((file, index) => thumbs[index].dataset.file !== file)) {
                strip.replaceChildren(...files.map(thumbnail), add);
            }
            select(files.includes(selected) ? selected : ref?.file);
            for (const control of row.querySelectorAll('button, input')) control.disabled = busy;
            for (const box of switches) box.checked = ref?.providers.includes(box.dataset.referenceProvider) ?? false;
            status.classList.toggle('error', Boolean(error));
            status.textContent = busy ? COPY.saving : error;
        }
        async function update({ uploads, ...change }) {
            if (pending.has(id)) return;
            if (change.operation === 'add' && uploads.length + characterReferenceFiles(ref).length > references.MAX_CHARACTER_IMAGES) {
                render(ref, `每个角色最多添加 ${references.MAX_CHARACTER_IMAGES} 张参考图`);
                return;
            }
            const operation = { render };
            pending.set(id, operation);
            render(ref);
            try {
                await prepare?.(id);
                if (change.operation === 'add') {
                    change.images = [];
                    for (const file of uploads) change.images.push(await prepareCharacterReferenceFile(file));
                } else if (uploads) {
                    change.bytes = await prepareCharacterReferenceFile(uploads[0]);
                }
                const result = await save({ characterId: id, ...change });
                if (uploads && change.targetFile) {
                    const index = characterReferenceFiles(ref).indexOf(change.targetFile);
                    selected = characterReferenceFiles(result)[index];
                }
                pending.delete(id);
                operation.render(result);
            } catch (error) {
                pending.delete(id);
                operation.render(ref, error.message || COPY.saveFailed);
            }
        }
        function submit(change) {
            observeBackgroundTask(whileSaving(() => update(change)), { source: import.meta.url, operation: 'saveCharacterReference' });
        }
        input.addEventListener('change', () => {
            const uploads = Array.from(input.files);
            input.value = '';
            if (uploads.length) submit(replacing ? { uploads, targetFile: replacing } : { uploads, operation: 'add' });
        });
        for (const event of ['input', 'change']) row.addEventListener(event, event => event.stopPropagation());
        if (pending.has(id)) pending.get(id).render = render;
        render(ref);
        return row;
    };
}
