import { GalleryArchiveError, isCharX, probeWork } from './archive.js';
import { CheckCharacterError, installCharacter, openImported, queueWorkImport, replacement } from './import-work.js';
import { linkedBook, store } from './service.js';
import { task } from './tasks.js';

export function connectImports(input, drop, generating, { importTags, notifyPicker, selected } = {}) {
    const controller = new AbortController();
    const { signal } = controller;
    const handle = files => !signal.aborted && files.some(isCharX) && !generating();
    const report = error => console.error('[CardGallery] Character import', error);

    async function install(file, read, batch, job) {
        const { signal, progress } = job;
        let failure;
        try {
            signal.throwIfAborted();
            progress(0, 0, { phase: 'read' });
            const incoming = await read(progress, signal, !!store.db);
            const { book, character } = incoming;
            const old = linkedBook(await store.list(book.id, signal), book);
            const change = replacement(old, book);
            if (change && !window.confirm('导入「' + character.name + '」？\n' + change.warning)) return;
            return await installCharacter(old, incoming, { progress, signal, generating, batch, creating: () => progress(0, 0, { phase: 'create' }) });
        } catch (error) {
            failure = error;
            if (signal.aborted) return;
            const options = { escapeHtml: true, timeOut: 12000 };
            if (error instanceof CheckCharacterError) {
                toastr.warning(error.message, '', options);
                return;
            }
            const reason = error instanceof GalleryArchiveError ? error.message + ' 请重新获取完整文件。' : error.message;
            toastr.warning('已跳过「' + file.name + '」。' + reason + ' 点击重新选择文件。', '', {
                ...options, onclick: () => input.click(),
            });
        } finally { job.finish(failure, failure instanceof CheckCharacterError); }
    }

    async function route(files, forward) {
        // Only inspect manifests before handing off the native batch. No image
        // decoding, upload, or replacement prompt can delay its characters.
        const readers = await Promise.all(files.map(file => probeWork(file, signal)));
        const ordinary = files.filter((_, i) => !readers[i]);
        if (ordinary.length) {
            try { await forward(ordinary); }
            catch (error) { report(error); }
        }
        if (readers.some(Boolean)) {
            const start = selected?.();
            const jobs = readers.map((read, i) => read && task(files[i].name, signal, {
                '继续': () => route([files[i]], forward).catch(report),
                '重新选择文件': () => input?.click(),
            }));
            return queueWorkImport(batch => installBatch(files, readers, batch, jobs, start));
        }
    }

    async function installBatch(files, readers, batch, jobs, start) {
        const installed = [];
        for (const [i, read] of readers.entries()) {
            if (signal.aborted) return;
            if (!read) continue;
            const result = await install(files[i], read, batch, jobs[i]);
            if (result) installed.push(result);
        }
        if (!installed.length || signal.aborted) return;
        // ST's lorebook prompt refers to the currently selected character.
        // Never switch it out from under a pending prompt for a sibling card.
        try {
            await openImported(installed, { signal, generating, importTags, stay: () => selected?.() !== start });
        } catch (error) {
            if (!signal.aborted) toastr.warning(error.message, '', { escapeHtml: true, timeOut: 12000 });
            return;
        }
        for (const { name, notice } of installed) {
            toastr.success('已导入「' + name + '」和图库。' + notice, '', { escapeHtml: true });
        }
    }

    function onChange(event) {
        const files = Array.from(input.files);
        if (!handle(files)) return;
        const transfer = new DataTransfer();
        event.stopImmediatePropagation();
        input.value = '';
        route(files, ordinary => {
            for (const file of ordinary) transfer.items.add(file);
            input.files = transfer.files;
            // Invoke the native jQuery handler directly: we need its promise
            // so both batches cannot refresh the character list concurrently.
            return notifyPicker(input);
        }).catch(report);
    }

    const original = drop?.onDropCallback;
    function onDrop(files, event) {
        if (!handle(files)) return original.call(this, files, event);
        return route(files, ordinary => original.call(this, ordinary, event)).catch(report);
    }
    input?.addEventListener('change', onChange, true);
    if (original) drop.onDropCallback = onDrop;
    return () => {
        input?.removeEventListener('change', onChange, true);
        if (drop?.onDropCallback === onDrop) drop.onDropCallback = original;
        controller.abort();
    };
}
