import { submitNativeEdit } from '../../shared/common/character-write.js';
import { equalText } from './comparison.js';
import { rebaseFields } from './editor-fields.js';
import { CARD_WRITE_TIMEOUT_MS } from './save-timeout.js';
import { COPY } from './copy.js';

async function readSaved(avatar, signal) {
    const { readCharacter } = await import('./host.js');
    return readCharacter(avatar, signal);
}

// This form was built before the merge finished. ST overlays its controls
// and alternate greetings on json_data, so refreshing the JSON alone would
// still undo an accompanying greeting or change of world.
async function rebaseEdit(body, avatar, read, confirm) {
    const saved = await read(avatar, AbortSignal.timeout(CARD_WRITE_TIMEOUT_MS));
    if (saved.avatar !== avatar || !saved.json_data || !saved.data) throw new Error(COPY.unconfirmed);
    confirm?.(saved);
    const snapshot = JSON.parse(body.get('json_data'));
    const before = snapshot.data ?? snapshot;
    rebaseFields(before, saved.data, key => body.get(key), (key, value) => body.set(key, value));
    const submitted = body.getAll('alternate_greetings');
    const greetings = before.alternate_greetings ?? [];
    if (submitted.length === greetings.length && submitted.every((text, index) => equalText(text, greetings[index]))) {
        body.delete('alternate_greetings');
        for (const text of saved.data.alternate_greetings ?? []) body.append('alternate_greetings', text);
    }
    body.set('json_data', saved.json_data);
}

// Both the debounced submit and the greeting dialog construct FormData from
// this form, then call fetch directly. Only coordinate those exact requests;
// leave other forms, file imports, avatar changes and other clients alone.
export function connectNativeCardSaves(form, { read = readSaved, pending, enabled }) {
    const submissions = new WeakSet();
    function capture({ formData }) {
        if (enabled() && form.getAttribute('actiontype') === 'editcharacter' && formData.get('json_data')) submissions.add(formData);
    }
    const original = globalThis.fetch;
    function observe(url, init) {
        const body = init?.body;
        if (!submissions.has(body) || typeof url !== 'string' || url.split('?')[0] !== '/api/characters/edit') {
            return original.call(this, url, init);
        }
        const avatar = body.get('avatar_url');
        return submitNativeEdit(avatar, async overlapped => {
            // Avatar conversion can also delay the fetch after form creation.
            const confirm = pending(avatar);
            if (overlapped || confirm
                || (form.elements.avatar_url.value === avatar && form.elements.json_data.value !== body.get('json_data'))) {
                await rebaseEdit(body, avatar, read, confirm);
            }
            return original.call(this, url, init);
        });
    }
    form.addEventListener('formdata', capture);
    globalThis.fetch = observe;
    return () => {
        form.removeEventListener('formdata', capture);
        if (globalThis.fetch === observe) globalThis.fetch = original;
    };
}
