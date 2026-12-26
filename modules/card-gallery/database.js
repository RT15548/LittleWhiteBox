import { CONFLICT, same } from './model.js';

export const revisions = books => books.map(book => book.local.revision).sort();
const tables = ['works', 'images', 'thumbs', 'facts', 'preferences'];
export const imageKey = (id, item) => id + '/' + item.digest;

export function openLibrary(account) {
    const name = 'xb_card_gallery:' + account;
    let opening;
    function connect() {
        if (!account) throw new Error('无法确认酒馆账号，请刷新后重试。');
        return opening ??= new Promise((resolve, reject) => {
            const request = indexedDB.open(name, 1);
            request.onupgradeneeded = () => {
                for (const table of tables) request.result.createObjectStore(table);
            };
            request.onerror = () => reject(request.error);
            request.onsuccess = () => {
                request.result.onversionchange = () => { request.result.close(); opening = undefined; };
                resolve(request.result);
            };
        });
    }
    async function run(stores, mode, work) {
        const db = await connect();
        return new Promise((resolve, reject) => {
            const tx = db.transaction(stores, mode);
            let result, failure;
            tx.oncomplete = () => resolve(result?.result);
            tx.onabort = () => {
                const error = failure ?? tx.error;
                reject(error?.name === 'QuotaExceededError'
                    ? new Error('本机空间不足。请清理缓存或释放已保存到酒馆的副本，再继续。', { cause: error }) : error);
            };
            result = work(key => tx.objectStore(key), error => { failure = error; tx.abort(); });
        });
    }
    const get = (table, key) => run([table], 'readonly', store => store(table).get(key));
    const put = (table, key, value) => run([table], 'readwrite', store => store(table).put(value, key));
    const keys = (table, id) => run([table], 'readonly', store => store(table).getAllKeys(
        id ? IDBKeyRange.bound(id + '/', id + '/\uffff') : undefined));
    const range = id => IDBKeyRange.bound([id], [id, []]);
    const list = async id => id ? (await run(['works'], 'readonly', store => store('works').get(range(id))) ?? []) :
        (await run(['works'], 'readonly', store => store('works').getAll())).flat();

    // Fence every mutation, including individual staged blobs, against other tabs.
    // The old head and its originals disappear only in the final transaction.
    function commit(id, expected, next, { image, drop = [] } = {}) {
        return run(['works', 'images', 'thumbs', 'facts'], 'readwrite', (store, abort) => {
            const works = store('works');
            // The revision list is part of the primary key so each image
            // write can check ownership without cloning a 500-image manifest.
            const request = works.getKey(range(id));
            request.onsuccess = () => {
                if (!same(request.result?.[1] ?? '', revisions(expected).join(','))) return abort(new Error(CONFLICT));
                if (next) {
                    if (request.result) works.delete(request.result);
                    if (next.length) works.put(next, [id, revisions(next).join(',')]);
                }
                if (image) {
                    const key = imageKey(id, image.item);
                    store('images').put(image.blob, key);
                    store('facts').put(image.info, key);
                }
                for (const item of drop) {
                    store('images').delete(imageKey(id, item));
                    store('facts').delete(imageKey(id, item));
                    store('thumbs').delete(imageKey(id, item));
                }
            };
        });
    }
    return { get, put, keys, list, commit, name,
        clearThumbs: () => run(['thumbs'], 'readwrite', store => store('thumbs').clear()),
        async close() { (await opening)?.close(); opening = undefined; },
    };
}
