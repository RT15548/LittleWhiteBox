import styles from './gallery.css?inline';
import { isGenerating } from '../../shared/common/sillytavern-generation-state.js';
import { assertRepair, binding, CONFLICT, fileName, fingerprint, FORMATS, label, MISSING, references, same, stem, totalBytes, uniqueName } from './model.js';
import { active, addImage, assertTarget, bind, changed, checkBook, current, edit, exportBook, installBook, linkedBook, modify, store, target, updates } from './service.js';
import { releaseReview } from './release-review.js';
import { imageWindow } from './thumbnails.js';
import { task, taskPanel } from './tasks.js';
import { management, showHistory, versionList } from './management.js';
import { renameBatch, downloadParts, selectionBar } from './batch.js';
import { unpack } from './archive.js';
import { button, choose, chooseAction, choosePackage, compression, copy, el, form, input, modal, options, row, searchBox, setCloseMode, sizeText, tool } from './controls.js';
import { icon } from './icons.js';
import { CheckCharacterError, installWork, replacement } from './import-work.js';
import { drawingSources, pickSource } from './sources.js';
import { preview } from './preview.js';
import { reviewEdits, singleDraft } from './recovery.js';

const accept = Object.keys(FORMATS).join(',');
const localFiles = files => files.map(file => ({ name: file.name, read: () => file }));
const noticeMissing = '导入资源包';
const importLabel = '导入作品 / 资源包';
const addLabel = '添加图片';
const displayLabel = '显示';
const sizeLabel = '缩略图大小';
const confirmRemove = '使用这些图片的页面将无法显示它们。';
const linked = book => SillyTavern.getContext().characters.filter(card => binding(card)?.id === book.id);

export function openGallery(importing = false, incoming) {
    const existing = document.getElementById('lwb-gallery');
    if (existing && incoming) throw new Error('请先关闭已打开的角色卡图库。');
    if (existing) return existing.shadowRoot.querySelector('dialog');
    const host = el('div');
    host.id = 'lwb-gallery';
    const rgb = getComputedStyle(document.body).color.match(/\d+/g)?.map(Number);
    if (rgb?.length >= 3) host.style.colorScheme = rgb[0] * .3 + rgb[1] * .59 + rgb[2] * .11 > 140 ? 'dark' : 'light';
    const root = host.attachShadow({ mode: 'open' }), css = el('style', '', styles);
    root.append(css);
    document.body.append(host);
    const dialog = modal(root, '角色卡图库', 'app');
    const sidebar = el('aside'), main = el('main'), search = input('搜索作品'), entries = el('nav');
    const tools = el('div', 'tools'), groups = el('div', 'groups'), grid = el('div', 'grid'), status = el('output');
    const size = input(sizeLabel), query = input('搜索图片');
    size.type = 'range';
    size.min = '96';
    size.max = '250';
    size.oninput = () => grid.style.setProperty('--tile', size.value + 'px');
    size.onchange = renderGrid;
    const layout = el('div', 'layout'), selection = new Set();
    let records = [], books = [], owner, book, group = '', editing = false, busy = false, statusTimer, check, controller;
    const damaged = new Set();
    const thumbs = imageWindow();
    const sort = options([['default', '原顺序'], ['created', '最近添加'], ['modified', '最近修改'], ['name', '名称'], ['size', '大小']]);
    const filterBy = options([['all', '全部图片'], ['missing', '仅缺失'], ['local', '未存酒馆'], ['edited', '有修改'], ['history', '有历史']]);
    const batchBar = el('div', 'batch');
    const cleanTasks = taskPanel(dialog);
    let job, background = false, selecting = false, places, filtered = [], loaded = 24;
    const close = dialog.querySelector('.close');
    dialog.oncancel = event => {
        if (busy && !background) event.preventDefault();
        else if (sidebar.classList.contains('show') && narrow.matches) {
            event.preventDefault();
            showLibrary(false);
        }
    };
    let refreshNeeded = false;
    const onUpdate = event => {
        if (!dialog.open) return;
        if (!busy) run(() => reload(book?.id));
        else if (event.detail?.external) refreshNeeded = true;
    };
    updates.addEventListener('changed', onUpdate);
    const title = button('', () => showLibrary(!sidebar.classList.contains('show')), 'switch');
    const titleText = el('span');
    title.append(titleText, icon('down'));
    const shade = button('', () => showLibrary(false), 'shade');
    shade.setAttribute('aria-label', '收起作品列表');
    function showLibrary(visible) {
        sidebar.classList.toggle('show', visible);
        title.setAttribute('aria-expanded', String(visible));
        main.inert = narrow.matches && visible;
    }
    const narrow = matchMedia('(max-width: 740px)');
    const resetSidebar = () => showLibrary(false);
    narrow.addEventListener('change', resetSidebar);
    const pickPackage = () => choose('.zip,.charx', true, receive);
    const repair = () => choosePackage(file => enqueue(file, true));
    const header = dialog.firstElementChild;
    const brand = header.querySelector('strong');
    brand.prepend(icon('library'));
    const actions = el('div', 'actions');
    header.insertBefore(title, close);
    header.insertBefore(tools, close);
    header.insertBefore(actions, close);
    const importButton = tool('import', importLabel, pickPackage);
    sidebar.append(searchBox(search), entries, importButton);
    const notices = el('div', 'notices');
    const display = tool('view', displayLabel, displayOptions, 'quiet');
    const multiple = tool('select', '批量管理', () => select('none'), 'quiet');
    const find = searchBox(query);
    const controls = row(find, display, multiple);
    controls.classList.add('browse');
    main.append(notices, groups, grid, batchBar);
    layout.append(sidebar, shade, main);
    const stop = button('停止', () => controller.abort(), 'danger');
    const refresh = button('重新载入', () => run(async () => {
        await reload(book?.id);
        changed();
        message('已载入最新图库');
    }));
    refresh.hidden = true;
    stop.hidden = true;
    dialog.append(layout, row(status, refresh, stop));
    status.classList.add('grow');
    search.oninput = renderLibrary;
    function updateResults() {
        grid.scrollTop = 0;
        loaded = 24;
        renderGrid();
    }
    query.oninput = updateResults;
    sort.onchange = filterBy.onchange = () => {
        updateDisplay();
        updateResults();
    };
    function updateDisplay() {
        const labels = [filterBy, sort].filter(field => field.selectedIndex > 0).map(field => field.selectedOptions[0].text);
        display.classList.toggle('active', !!labels.length);
        display.querySelector('span').textContent = labels.join(' · ') || displayLabel;
        display.title = [displayLabel, ...labels].join(' · ');
        display.setAttribute('aria-label', display.title);
    }
    function displayOptions() {
        const panel = modal(root, displayLabel, 'sheet display-options');
        size.value = parseFloat(getComputedStyle(grid).getPropertyValue('--tile'));
        for (const [name, field] of [['筛选', filterBy], ['排序', sort], [sizeLabel, size]]) {
            const label = el('label');
            label.append(el('span', '', name), field);
            panel.append(label);
        }
        panel.append(row(button('完成', () => panel.close(), 'primary')));
    }
    grid.onscroll = () => {
        if (loaded < filtered.length && grid.scrollTop + grid.clientHeight >= grid.scrollHeight - 260) {
            loaded += 24;
            renderGrid();
        }
    };
    dialog.addEventListener('close', () => {
        if (!background) controller?.abort();
        for (const entry of queue.splice(0)) entry.job.finish(new Error('图库已收起，请重新确认导入。'));
        cleanTasks();
        narrow.removeEventListener('change', resetSidebar);
        thumbs.dispose();
        updates.removeEventListener('changed', onUpdate);
        clearTimeout(statusTimer);
        for (const child of root.querySelectorAll('dialog[open]')) child.close();
        host.remove();
    });
    function message(text, sticky = false) {
        clearTimeout(statusTimer);
        status.textContent = text;
        if (!sticky) statusTimer = setTimeout(() => { status.textContent = ''; }, 3800);
    }
    function progress(...args) {
        if (!job) {
            job = task(book?.title ?? owner?.name ?? '角色卡图库', controller.signal);
            job.signal.addEventListener('abort', () => controller.abort(), { once: true });
        }
        job.progress(...args);
        stop.hidden = true;
        message('', true);
    }
    function allowBackground() {
        if (queue.length || !dialog.open) return;
        background = true;
        close.disabled = false;
        setCloseMode(close, true);
    }
    function run(work) {
        if (busy || !dialog.open) return;
        busy = true;
        controller = new AbortController();
        refresh.hidden = true;
        stop.hidden = false;
        layout.inert = true;
        actions.inert = true;
        for (const child of header.children) if (child.tagName === 'BUTTON') child.disabled = true;
        let failure;
        Promise.resolve().then(work).catch(error => {
            failure = error;
            const stopped = controller.signal.aborted;
            if (!stopped) console.warn('[CardGallery]', error);
            if (!dialog.open) return;
            refresh.hidden = false;
            message(stopped ? '已停止。重新载入可查看保存进度。' : error.message, true);
        }).finally(() => {
            busy = false;
            stop.hidden = true;
            layout.inert = false;
            actions.inert = false;
            job?.finish(failure, failure instanceof CheckCharacterError);
            job = undefined;
            if (refreshNeeded && dialog.open) {
                refreshNeeded = false;
                queueMicrotask(() => run(() => reload(book?.id)));
            }
            background = false;
            queueMicrotask(drain);
            setCloseMode(close, false);
            for (const child of header.children) if (child.tagName === 'BUTTON') child.disabled = false;
        }).catch(error => console.error(error));
    }
    const action = (text, handler, cls) => button(text, () => run(handler), cls);
    function issues() {
        const byId = new Map();
        for (const entry of records) {
            if (!byId.has(entry.id)) byId.set(entry.id, []);
            byId.get(entry.id).push(entry);
        }
        return [...byId.values()].filter(rows => rows.length > 1 || rows[0].local.pending);
    }
    function review(rows) {
        return reviewEdits(root, rows, owner, run, async work => {
            const result = await work(progress, controller.signal);
            await reload(result?.id);
            message(result ? '已保存到「' + result.title + '」' : '已放弃这次修改');
        });
    }
    async function reload(id, reset = false) {
        if (!dialog.open) return;
        damaged.clear();
        records = await store.list(undefined, controller.signal, { onDamaged(work, error) {
            damaged.add(work);
            console.warn('[CardGallery]', work, error);
        } });
        controller.signal.throwIfAborted();
        books = active(records);
        owner = current() && target();
        book = id ? books.find(entry => entry.id === id) : linkedBook(books, owner?.link);
        if (!owner && !book) book = books[0];
        editing = !!owner && (book ? book.id === owner.link?.id : !owner.link
            && !records.some(row => row.local.pending?.avatar === owner.avatar));
        places = book ? await store.locations(book, controller.signal) : undefined;
        check = await checkBook(book, book && !editing ? null : owner?.link, false, controller.signal, undefined, places);
        if (reset) {
            query.value = '';
            group = '';
            grid.scrollTop = 0;
            selection.clear();
            selecting = false;
            loaded = 24;
            filterBy.value = 'all';
        } else for (const id of selection) if (!book?.items.some(item => item.id === id)) selection.delete(id);
        if (!book?.groups.includes(group)) group = '';
        showLibrary(!owner && !book);
        renderLibrary();
        renderTools();
        renderGrid();
    }
    async function change(apply, config = {}) {
        if (!editing || !owner) throw new Error(MISSING);
        const saved = await edit(owner, book, apply, { progress, signal: controller.signal, ...config });
        await reload(saved.book.id);
        message('已保存到「' + saved.book.title + '」');
    }

    function renderLibrary() {
        entries.replaceChildren();
        function workEntry(name, id, selected, count) {
            const item = tool(id ? 'folder' : 'person', name, () => run(() => reload(id, true)), selected ? 'active' : '');
            if (selected) item.setAttribute('aria-current', 'true');
            if (count !== undefined) item.append(el('small', '', count));
            return item;
        }
        const filter = search.value.toLowerCase();
        const cards = SillyTavern.getContext().characters;
        const activeId = owner?.link?.id;
        for (const id of damaged) {
            const name = cards.find(card => binding(card)?.id === id)?.name ?? id.slice(0, 8);
            entries.append(el('small', 'warn', '「' + name + '」图库清单损坏，请从备份恢复。'));
        }
        for (const rows of issues()) {
            entries.append(button('待处理 · ' + rows[0].title, () => review(rows), 'warn'));
        }
        if (owner) entries.append(el('small', '', '当前角色'), workEntry(owner.name, null, !book || activeId === book.id));
        const rest = books.filter((entry, index) => entry.id !== activeId && books.findIndex(row => row.id === entry.id) === index
            && entry.title.toLowerCase().includes(filter));
        for (const [caption, matches] of [['我的作品', true], ['已安装作品', false]]) {
            const rows = rest.filter(entry => (!entry.local.installed && entry.local.device === true) === matches);
            if (!rows.length) continue;
            entries.append(el('small', '', caption));
            for (const entry of rows) entries.append(workEntry(entry.title, entry.id, book === entry, entry.items.length));
        }
        const select = tool('swap', '切换角色卡', () => run(async () => {
            const picker = options(cards.map((card, index) => [String(index), card.name + ' · ' + card.avatar]));
            if (!await form(root, '切换酒馆中的角色', [['角色', picker]], '切换')) return;
            await SillyTavern.getContext().selectCharacterById(Number(picker.value));
            await reload(null, true);
        }));
        sidebar.querySelector('footer')?.remove();
        const footer = el('footer');
        const storage = tool('storage', '存储与清理', () => run(manage));
        storage.append(el('small', '', sizeText(books.reduce((n, entry) => n + totalBytes(entry.items), 0))));
        footer.append(select, storage);
        sidebar.append(footer);
    }
    function manage() {
        return management(root, books, linked, work => run(async () => {
            try { await work(progress, controller.signal); }
            finally { changed(); await reload(book?.id); }
        }), controller.signal);
    }
    async function install(file, repairing, queued) {
        message('正在检查资源包…', true);
        job = queued;
        if (job.signal.aborted) controller.abort();
        job.signal.addEventListener('abort', () => controller.abort(), { once: true });
        controller.signal.throwIfAborted();
        progress(0, 0, { phase: 'read' });
        const incoming = await unpack(file, undefined, controller.signal, progress, undefined, true);
        const { book: next, images, character } = incoming;
        if (repairing) assertRepair(next, owner?.link);
        const old = linkedBook(await store.list(next.id, controller.signal), next);
        const unrelated = owner && owner.link?.id !== next.id;
        const summary = next.title + ' · v' + next.version + ' · ' + next.items.length + ' 张 · ' + sizeText(totalBytes(next.items));
        const replacing = replacement(old, next);
        const warning = replacing ? '。' + replacing.warning : '';
        if (character && !repairing) {
            const known = linked(next).length > 0;
            const choices = [
                ['create', '新建角色并安装图库', '保留已有角色，导入后打开新角色。'],
                ['images', '仅安装图库', '已导入角色卡？选择此项补图或更新图片。'],
            ];
            if (known) choices.reverse();
            const detail = known ? '已有角色关联此图库。' : '';
            const mode = await chooseAction(root, '导入「' + character.name + '」', detail + summary + warning, choices);
            if (!mode) return message('已取消');
            if (mode === 'create') {
                allowBackground();
                const installed = await installWork(old, incoming, { progress, signal: controller.signal, generating: isGenerating, stay: () => !dialog.open, creating() {
                    progress(0, 0, { phase: 'create' });
                    stop.hidden = true;
                    message('正在创建角色…', true);
                } });
                if (queue.length) await reload(null, true);
                else dialog.close();
                toastr.success('角色和图库已导入。' + installed.notice, '', { escapeHtml: true });
                return;
            }
        } else if (replacing) {
            if (!await form(root, replacing.verb + '「' + old.title + '」？', [], replacing.verb, summary + warning)) return message('已取消');
        } else if (unrelated && !await form(root, '安装其他作品的资源包？', [], '安装',
            summary + '。当前角色不会被重新关联。')) return message('已取消');
        if (owner?.link?.id === next.id) {
            assertTarget(owner);
            if (!repairing) assertRepair(next, owner.link);
        }
        allowBackground();
        await installBook(old, next, images, progress, controller.signal);
        await reload(next.id, true);
        if (dialog.open && file === importing && editing && check.ready) {
            dialog.close();
            toastr.success('图片已补齐，可以继续游玩。');
            return;
        }
        message('已安装「' + next.title + '」' + (unrelated ? '，当前角色保持不变。' : ''));
    }
    async function attach() {
        const removed = owner.link?.keys?.filter(key => !book.items.some(item => item.key === key)) ?? [];
        const warning = removed.length ? '将移除以下引用，使用它们的页面会缺图：' + removed.join('、') : '';
        if (!await form(root, '关联到「' + owner.name + '」？', [], '关联', '将把「' + book.title + '」的图库引用写入角色卡。' + warning)) return;
        await bind(owner, book, controller.signal);
        await reload();
        message('已关联图库');
    }

    async function add(records, replace) {
        if (!records.length) return;
        if (!editing || !owner) throw new Error(MISSING);
        assertTarget(owner);
        const settings = compression(), name = input('图片名称', replace?.name || stem(records[0].name));
        const folder = input('不分组', group);
        const conflicts = options([['keep', '保留两张'], ['replace', '替换同名图片'], ['skip', '跳过']]);
        const names = records.map(record => records.length === 1 ? name : input('图片名称', stem(record.name)));
        const fields = [];
        if (!replace) {
            if (names.length === 1) fields.push(['名称', names[0]]);
            else {
                const rename = el('details');
                rename.append(el('summary', '', '修改 ' + names.length + ' 个名称'));
                const list = el('div', 'differences');
                for (const box of names) list.append(box);
                rename.append(list);
                fields.push(['图片名称', rename]);
            }
            fields.push(['分组', folder], ['同组重名', conflicts]);
        }
        if (!await form(root, replace ? '替换「' + replace.name + '」' : '添加 ' + records.length + ' 张图片',
            [...fields, ...settings.fields], replace ? '替换' : '添加', replace ? '已有引用保持不变。' : '')) return;
        const skipped = [];
        await change(async (draft, images) => {
            let n = 0, original = 0, savedBytes = 0;
            for (const [index, record] of records.entries()) {
                controller.signal.throwIfAborted();
                const groupName = folder.value ? label(folder.value) : '';
                const desired = label(names[index].value);
                const match = title => draft.items.find(item => item.group.toLowerCase() === groupName.toLowerCase() && item.name.toLowerCase() === title.toLowerCase());
                const clash = match(desired);
                if (!replace && clash && conflicts.value === 'skip') { skipped.push(desired); continue; }
                const use = replace || (conflicts.value === 'replace' && clash);
                const blob = await record.read(controller.signal);
                const item = await addImage(draft, images, { name: use ? desired : uniqueName(desired, match), group: groupName, source: record.source ?? '本机图片', replace: use?.key },
                    blob, settings.value());
                original += blob.size;
                savedBytes += item.size;
                progress(++n, records.length, { original, savedBytes });
            }
        });
        if (skipped.length) message('已跳过 ' + skipped.length + ' 张同名图片');
    }
    function receive(files) {
        if (!files.length) return;
        if (files.every(file => /\.(zip|charx)$/i.test(file.name))) {
            for (const file of files) enqueue(file, false);
        }
        else if (!editing) message('请选择当前角色，再添加图片。');
        else if (files.some(file => !Object.hasOwn(FORMATS, file.type) && !/\.(png|jpe?g|gif|webp)$/i.test(file.name))) {
            message('请选择 PNG、JPEG、WebP、GIF 图片，或单个 ZIP / CharX 文件。');
        } else run(() => add(localFiles(files)));
    }
    const capture = event => { event.preventDefault(); event.stopPropagation(); };
    dialog.ondragover = dialog.ondragenter = dialog.ondragleave = capture;
    dialog.ondrop = event => { capture(event); receive([...event.dataTransfer.files]); };
    dialog.onpaste = event => {
        if (event.clipboardData.files.length) {
            capture(event);
            receive([...event.clipboardData.files]);
        }
    };
    async function batch(items, operation, destination) {
        if (operation === 'rename' && items.length > 1) {
            const apply = await renameBatch(root, book, items);
            if (apply) {
                await change(apply);
                select('end');
            }
            return;
        }
        const fields = [], args = {}, first = items[0];
        const folder = input('不分组', group || first.group), name = input('名称', first.name), key = input('引用名', first.key);
        const settings = compression(true);
        const labels = { remove: '删除', compress: '压缩', move: '移动', rename: '重命名' };
        if (operation === 'move') fields.push(['目标分组', folder]);
        if (operation === 'rename') fields.push(['名称', name], ['引用名', key]);
        if (operation === 'compress') fields.push(...settings.fields);
        const detail = operation === 'remove' ? confirmRemove + '\n' + items.map(item => item.name).join('、')
            : operation === 'rename' ? '只改名称会保留现有引用。修改引用名后，需要同步修改前端代码。'
                : operation === 'compress' ? '压缩后将替换图库中的静态图片。动图保持原样。' : '';
        if (destination === undefined && !await form(root, labels[operation] + ' ' + items.length + ' 张图片', fields, '确认' + labels[operation], detail)) return;
        if (operation === 'rename') Object.assign(args, { name: name.value, newKey: key.value });
        if (operation === 'move') args.group = destination ?? folder.value;
        if (operation === 'compress') Object.assign(args, settings.value());
        if (operation === 'move' && args.group) args.group = label(args.group);
        const failures = new Map();
        const draft = structuredClone(book), images = new Map();
        for (const [i, item] of items.entries()) {
            controller.signal.throwIfAborted();
            try {
                if (operation === 'move') {
                    const taken = value => draft.items.some(other => other.id !== item.id && other.group === args.group
                        && other.name.toLowerCase() === value.toLowerCase());
                    draft.items.find(row => row.id === item.id).name = uniqueName(item.name, taken);
                }
                await modify(draft, images, item.key, operation, args, controller.signal);
            } catch (error) {
                controller.signal.throwIfAborted();
                failures.set(item.id, item.name + '：' + error.message);
            }
            progress(i + 1, items.length, { phase: 'prepare', name: item.name });
        }
        if (operation === 'compress' && failures.size < items.length) {
            const picked = new Set(items.map(item => item.id));
            const summary = sizeText(totalBytes(items)) + ' → ' + sizeText(totalBytes(draft.items.filter(item => picked.has(item.id))));
            if (!await form(root, '确认压缩？', [], '保存并保留原图', summary + ' · 可在历史中恢复。')) return;
        }
        if (failures.size < items.length) await change((next, data) => {
            Object.assign(next, draft);
            for (const [digest, blob] of images) data.set(digest, blob);
        });
        for (const item of items) if (!failures.has(item.id)) selection.delete(item.id);
        for (const id of failures.keys()) selection.add(id);
        selecting = selection.size > 0;
        renderSelection();
        renderGrid();
        if (failures.size) message('未完成 ' + failures.size + ' 张，已保留勾选。' + [...failures.values()].join('；'), true);
    }
    function downloads(items) {
        return downloadParts(root, book, items, progress, controller.signal);
    }
    function select(mode) {
        selecting = mode !== 'end';
        if (mode === 'none' || !selecting) selection.clear();
        else for (const item of filtered) {
            if (mode === 'invert' && selection.has(item.id)) selection.delete(item.id);
            else selection.add(item.id);
        }
        renderSelection();
        renderGrid();
    }
    function renderSelection() {
        grid.classList.toggle('selecting', selecting);
        multiple.hidden = selecting;
        batchBar.replaceChildren();
        if (selecting && book) {
            const items = book.items.filter(item => selection.has(item.id));
            batchBar.append(selectionBar(items, editing, action, batch, downloads, select));
        }
    }
    async function editGroup() {
        const name = input('分组名称', group);
        const operation = options([['rename', '重命名'], ['left', '向前移动'], ['right', '向后移动'], ['remove', '删除分组，保留图片']]);
        if (!await form(root, '管理「' + group + '」', [['操作', operation], ['名称', name]], '应用')) return;
        const value = operation.value === 'remove' ? '' : operation.value === 'rename' ? label(name.value) : group;
        await change(draft => {
            const index = draft.groups.indexOf(group);
            draft.groups.splice(index, 1);
            if (value) draft.groups.splice(Math.max(0, index + (operation.value === 'left' ? -1 : operation.value === 'right' ? 1 : 0)), 0, value);
            for (const item of draft.items) if (item.group === group) {
                item.name = uniqueName(item.name, title => draft.items.some(other => other.group === value && other.id !== item.id
                    && other.name.toLowerCase() === title.toLowerCase()));
                item.group = value;
            }
        });
        group = value;
        renderTools();
        renderGrid();
    }
    async function createGroup() {
        const field = input('例如：角色立绘');
        if (!await form(root, '新建分组', [['分组名称', field]], '创建')) return;
        const value = label(field.value);
        await change(draft => { if (!draft.groups.includes(value)) draft.groups.push(value); });
        group = value;
        renderTools();
        renderGrid();
    }
    function addMenu() {
        const panel = modal(root, addLabel, 'sheet menu');
        addSources(panel, () => panel.close());
    }
    function addSources(container, onChoose) {
        const choice = (name, title, work) => container.append(tool(name, title, () => { onChoose?.(); work(); }));
        choice('folder', '本地图片', () => choose(accept, true, receive));
        choice('library', '画图记录', () => run(async () => add(await pickSource(root, true))));
        choice('storage', '助手工作区', () => run(async () => add(await pickSource(root, false))));
        choice('paste', '粘贴图片', () => run(async () => {
            if (!navigator.clipboard?.read) throw new Error('请直接在图库中粘贴图片。');
            const records = [];
            for (const item of await navigator.clipboard.read()) {
                const type = item.types.find(type => Object.hasOwn(FORMATS, type));
                if (type) records.push({ name: '剪贴板图片', read: () => item.getType(type) });
            }
            if (!records.length) throw new Error('剪贴板里没有图片。');
            await add(records);
        }));
    }
    function more() {
        const panel = modal(root, '图库操作', 'sheet menu');
        panel.append(el('small', 'summary', tools.title));
        function entry(name, text, work) {
            panel.append(tool(name, text, () => { panel.close(); run(work); }));
        }
        if (book) entry('share', editing ? '发布作品' : '导出资源包', publish);
        if (book?.local.device) entry('storage', '保存到酒馆', saveToServer);
        if (editing) {
            if (book && !same(owner.link.keys, book.items.map(item => item.key))) entry('swap', '同步角色卡引用', attach);
            if (book) entry('library', '复制为独立图库', async () => {
                if (await form(root, '为当前角色复制一份图库？', [], '复制并关联', '其他角色仍使用原图库。')) {
                    await change(() => {}, { fork: true });
                }
            });
        }
        if (book) {
            entry('copy', '复制给 AI', async () => {
                const sample = book.items[0] && references(book.items[0].key);
                await copy(['角色卡图库（分组 · 引用名）', ...book.items.map(item => (item.group || '未分组') + ' · ' + item.key),
                    sample?.html, sample?.background, sample?.js].filter(Boolean).join('\n'));
                message('已复制图片目录和用法');
            });
            entry('select', '检查图片', async () => {
                check = await checkBook(book, editing ? owner.link : null, true, controller.signal, progress);
                renderTools();
                renderGrid();
                message(check.ready ? '图片齐全' : '请检查缺图和资源包版本');
            });
        }
    }

    async function saveToServer() {
        allowBackground();
        try { await store.sync(book, progress, controller.signal); }
        finally { changed(); await reload(book.id); }
        message('已保存到酒馆');
    }
    async function publish() {
        const settings = await releaseReview(root, book, editing ? current() : undefined, check);
        if (!settings) return;
        const { format } = settings;
        const result = await exportBook(book, progress, controller.signal, editing ? owner : undefined, format, settings);
        await reload(book.id);
        message(format === 'charx' ? '已生成「' + result.name + '」。玩家直接拖进酒馆或用角色导入按钮打开即可。' : '资源包已生成，请连同角色卡一起分享。');
    }
    function renderTools() {
        tools.replaceChildren();
        actions.replaceChildren();
        notices.replaceChildren();
        renderSelection();
        groups.dataset.scroll = String(groups.querySelector('.tabs')?.scrollLeft ?? 0);
        groups.replaceChildren();
        for (const rows of issues()) {
            if (rows[0].id !== (book?.id ?? owner?.link?.id)
                && (book || !rows.some(row => row.local.pending?.avatar && row.local.pending.avatar === owner?.avatar))) continue;
            const conflict = !singleDraft(rows);
            const label = conflict ? '有多份修改' : '有未完成的保存';
            notices.append(row(el('span', 'warn grow', '「' + rows[0].title + '」' + label), button(conflict ? '查看差异' : '继续处理', () => review(rows))));
        }
        const name = (editing || !book ? owner?.name : book.title) || '选择作品';
        titleText.textContent = name;
        title.title = name;
        tools.append(el('strong', '', name));
        tools.title = name;
        if (book) {
            const release = !book.local.published ? '尚未发布' : 'v' + book.version + (book.local.published === fingerprint(book) ? '' : ' · 有修改');
            const storage = check.missing.length ? '图片缺失' : book.items.every(item => places.tavern.has(item.digest)) ? '酒馆' : book.local.server ? '待同步' : '本机';
            const summary = [book.items.length + ' 张', sizeText(totalBytes(book.items)), release, storage].join(' · ');
            tools.append(el('small', '', summary));
            tools.title += ' · ' + summary;
        }
        if (editing && book) actions.append(tool('plus', addLabel, addMenu, 'add'));
        else if (book && owner && !owner.link) actions.append(action('关联当前角色', attach));
        if (book) actions.append(tool('more', '更多', more, 'icon quiet'));
        if (!check.ready) {
            if (!book && damaged.has(owner?.link?.id)) notices.append(el('p', 'warn', '当前图库清单损坏，请从备份恢复。'));
            else {
                const reason = !check.installed ? MISSING : [check.outdated ? '请更新资源包' : '', check.missing.length ? '缺少：' + check.missing.join('、') : ''].filter(Boolean).join(' · ');
                notices.append(row(el('span', 'warn grow', reason), button(noticeMissing, book && !editing ? pickPackage : repair)));
            }
        }
        if (book) {
            const tabs = el('div', 'tabs');
            const tabScroll = Number(groups.dataset.scroll);
            for (const folder of ['', ...book.groups]) {
                const tab = button(folder || '全部', () => {
                    group = folder;
                    grid.scrollTop = 0;
                    renderTools();
                    renderGrid();
                    groups.querySelector('.active[aria-pressed]')?.focus();
                }, group === folder ? 'active' : '');
                tab.setAttribute('aria-pressed', String(group === folder));
                tab.title = folder || '全部';
                tabs.append(tab);
            }
            if (editing) {
                for (const [index, tab] of [...tabs.children].entries()) {
                    if (!index) continue;
                    const destination = book.groups[index - 1];
                    tab.ondragover = event => event.preventDefault();
                    tab.ondrop = event => {
                        capture(event);
                        const id = event.dataTransfer.getData('application/x-lwb-item');
                        const items = book.items.filter(item => selection.has(id) ? selection.has(item.id) : item.id === id);
                        if (items.length) run(() => batch(items, 'move', destination));
                    };
                }
                if (group) tabs.append(tool('edit', '管理分组', () => run(editGroup), 'quiet'));
            }
            if (editing) tabs.append(tool('plus', '分组', () => run(createGroup), 'quiet'));
            updateDisplay();
            if (editing || book.groups.length) groups.append(tabs);
            groups.append(controls);
            tabs.scrollLeft = tabScroll;
        }
    }

    function renderGrid() {
        const scroll = grid.scrollTop;
        const displayed = book;
        const stillCurrent = () => {
            if (displayed?.id !== book?.id || displayed?.local.revision !== book?.local.revision) throw new Error(CONFLICT);
        };
        const tiles = new Map([...grid.querySelectorAll('.tile')].map(node => [node.dataset.id, node]));
        grid.querySelector('.empty')?.remove();
        const filter = query.value.toLowerCase();
        const release = new Map(book?.local.release?.map(item => [item.id, item]));
        const dirty = item => {
            const old = release.get(item.id);
            return !old || ['digest', 'name', 'group', 'key'].some(key => old[key] !== item[key]);
        };
        const saved = item => places.tavern.has(item.digest);
        const history = item => versionList(book, item).length;
        const match = { missing: item => check.missing.includes(item.key), local: item => !saved(item),
            edited: dirty, history, all: () => true }[filterBy.value];
        const items = (book?.items ?? []).filter(item => (!group || item.group === group) && match(item)
            && (item.name + ' ' + item.key).toLowerCase().includes(filter));
        if (sort.value === 'name') items.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
        else if (sort.value !== 'default') items.sort((a, b) => (b[sort.value] ?? 0) - (a[sort.value] ?? 0));
        filtered = items;
        if (!items.length) {
            const empty = el('div', 'empty');
            const searching = filter || filterBy.selectedIndex > 0;
            if (searching) {
                empty.append(icon('search'), el('strong', '', '找不到匹配的图片'), button('清除搜索和筛选', () => {
                    query.value = '';
                    filterBy.value = 'all';
                    updateDisplay();
                    updateResults();
                }));
            } else if (editing && check.ready) {
                const sources = el('div', 'quick-add');
                addSources(sources);
                empty.append(el('strong', '', addLabel), sources, el('span', '', '也可以拖入或粘贴图片'));
            } else if (!owner && !book) {
                empty.append(icon('library'), el('strong', '', '选择角色或导入资源包'), tool('import', importLabel, pickPackage));
            } else if (check.ready) {
                empty.append(icon('library'), el('strong', '', '这里还没有图片'));
            }
            grid.append(empty);
        }
        for (const [index, item] of items.slice(0, loaded).entries()) {
            const id = item.id;
            const tile = tiles.get(id) ?? el('div', 'tile');
            tiles.delete(id);
            tile.dataset.id = id;
            const img = tile.querySelector('img') ?? el('img');
            const missing = check.missing.includes(item.key);
            img.alt = item.name;
            img.decoding = 'async';
            if (!missing) thumbs.artwork(img, book, item);
            else delete img.dataset.galleryId;
            const view = tile.querySelector('.view') ?? button('', null, 'view');
            const tick = tile.querySelector('.tick') ?? tool('tick', '', null, 'tick icon');
            const caption = view.querySelector('span') ?? el('span');
            const status = view.querySelector('small') ?? el('small');
            caption.textContent = fileName(item);
            const details = [missing ? '缺失' : saved(item) ? '酒馆' : book.local.server ? '待同步' : '本机',
                history(item) ? '历史 ' + history(item) : '', item.animated ? '动图' : '',
                dirty(item) ? '有修改' : ''].filter(Boolean).join(' · ');
            view.title = caption.textContent + ' · ' + details;
            view.setAttribute('aria-label', view.title);
            status.className = missing ? 'warn' : '';
            status.textContent = missing ? '缺失' : item.animated ? '动图' : '';
            if (missing) img.removeAttribute('title');
            if (!view.children.length) {
                view.append(img, caption, status);
                tile.append(view, tick);
            }
            const toggle = () => {
                selecting = true;
                if (selection.has(id)) selection.delete(id); else selection.add(id);
                tile.classList.toggle('active', selection.has(id));
                tick.setAttribute('aria-pressed', String(selection.has(id)));
                renderSelection();
            };
            const show = () => preview(root, book, items, index, editing, (entry, operation) => {
                if (book !== displayed) {
                    message(CONFLICT, true);
                    return;
                }
                if (operation === 'replace') choose(accept, false, files => run(() => {
                    stillCurrent();
                    return add(localFiles(files), entry);
                }));
                else if (operation === 'download') run(() => downloads([entry]));
                else if (operation === 'sync') run(saveToServer);
                else if (operation === 'history') run(() => showHistory(root, book, entry, run, old => change(draft => {
                    stillCurrent();
                    const current = draft.items.find(item => item.id === entry.id);
                    for (const key of ['mime', 'size', 'digest', 'width', 'height', 'source', 'animated']) current[key] = old[key];
                }), () => reload(book.id)));
                else run(() => batch([entry], operation));
            }, places);
            let timer, held = false;
            view.onclick = event => {
                if (held || event.target === img && img.title && !img.hasAttribute('src')) { held = false; return; }
                if (selecting) toggle(); else show();
            };
            view.draggable = editing;
            img.draggable = false;
            view.ondragstart = event => event.dataTransfer.setData('application/x-lwb-item', id);
            view.oncontextmenu = event => { event.preventDefault(); if (!held) show(); };
            view.onpointerdown = event => {
                held = false;
                if (event.pointerType === 'touch') timer = setTimeout(() => { held = true; toggle(); }, 550);
            };
            view.onpointerup = view.onpointercancel = view.onpointermove = () => clearTimeout(timer);
            tick.onclick = toggle;
            tick.setAttribute('aria-label', '选择 ' + item.name);
            tick.setAttribute('aria-pressed', String(selection.has(id)));
            tile.classList.toggle('active', selection.has(id));
            if (grid.children[index] !== tile) grid.insertBefore(tile, grid.children[index] ?? null);
        }
        for (const tile of tiles.values()) tile.remove();
        thumbs.sync(grid);
        grid.scrollTop = scroll;
        if (loaded < items.length && grid.clientHeight && grid.scrollHeight <= grid.clientHeight) {
            loaded += 24;
            requestAnimationFrame(() => { if (dialog.open) renderGrid(); });
        }
    }
    const queue = [];
    function enqueue(file, repairing) {
        const entry = { file, repairing, job: task(file.name, undefined, {
            '继续': () => openGallery().dispatchEvent(new CustomEvent('install', { detail: { file, repairing } })),
            '重新选择文件': () => choosePackage(next => openGallery().dispatchEvent(new CustomEvent('install', { detail: { file: next, repairing } }))),
        }) };
        queue.push(entry);
        drain();
    }
    function drain() {
        if (busy || !queue.length || !dialog.open) return;
        const entry = queue.shift();
        run(() => install(entry.file, entry.repairing, entry.job));
    }
    dialog.addEventListener('install', event => enqueue(event.detail.file, event.detail.repairing));
    run(async () => {
        await reload(null, true);
        if (incoming) {
            const ctx = SillyTavern.getContext();
            const picker = options(ctx.characters.map(card => [card.avatar, card.name + ' · ' + card.avatar]));
            if (owner) picker.value = owner.avatar;
            if (!await form(root, '添加到角色卡图库', [['目标角色', picker]], '继续', '选择其他角色会切换当前聊天。')) return;
            if (picker.value !== owner?.avatar) {
                await ctx.selectCharacterById(ctx.characters.findIndex(card => card.avatar === picker.value));
                await reload(null, true);
            }
            if (owner?.avatar !== picker.value || !editing) throw new Error(MISSING);
            await add(incoming.records ?? await drawingSources(incoming.ids));
        } else if (importing) enqueue(importing, true);
    });
    return dialog;
}
