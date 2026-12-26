import { button, el, galleryProgress, row, sizeText } from './controls.js';
import { mergeAbortSignals } from '../../shared/common/abort-utils.js';

const jobs = new Set();
const events = new EventTarget();
const notify = () => events.dispatchEvent(new Event('change'));
export const phases = { queued: '等待中', read: '读取作品信息', check: '检查资源包', install: '安装图片',
    cards: '核对角色关联', create: '导入角色卡', sync: '保存到酒馆', verify: '核对图片', export: '打包图片', prepare: '处理图片' };

export function task(title, parent, actions = {}) {
    const controller = new AbortController();
    const signal = mergeAbortSignals(parent, controller.signal);
    const job = { title, signal, phase: 'queued', percent: 0, actions, stop: () => controller.abort() };
    jobs.add(job);
    notify();
    function progress(done, total, detail = {}) {
        const phase = detail.checkingCards ? 'cards' : detail.phase ?? 'prepare';
        if (job.phase !== phase) {
            job.start = Date.now();
            job.speed = '';
        }
        const fraction = detail.totalBytes ? detail.bytes / detail.totalBytes : total ? done / total : 0;
        const [base, weight] = { check: [0, 5], cards: [5, 2], prepare: [0, 40], create: [98, 1],
            install: [job.prepared ? 40 : 7, job.prepared ? 55 : 88] }[phase] ?? [0, 99];
        if (phase === 'prepare') job.prepared = true;
        job.percent = Math.min(99, Math.max(job.percent, Math.floor(base + fraction * weight)));
        job.phase = phase;
        job.detail = total ? galleryProgress(done, total, detail) : '';
        job.name = detail.name;
        const seconds = (Date.now() - job.start) / 1000;
        if (detail.bytes && seconds > 3 && done >= 3 && detail.bytes < detail.totalBytes) {
            const rate = detail.bytes / seconds;
            job.speed = sizeText(rate) + '/秒 · 本阶段约剩 ' + Math.ceil((detail.totalBytes - detail.bytes) / rate) + ' 秒';
        } else job.speed = '';
        notify();
    }
    return { signal, progress, finish(error, uncertain = false) {
        if (error) {
            job.error = signal.aborted ? '已停止' : error.message;
            if (uncertain) job.actions = {};
            job.finished = true;
        } else {
            job.percent = 100;
            job.finished = true;
            setTimeout(() => { jobs.delete(job); notify(); }, 1600);
        }
        notify();
    } };
}

export function taskPanel(root, floating = false) {
    const panel = el('section', floating ? 'tasks floating' : 'tasks');
    root.append(panel);
    let folded = false, frame;
    const cards = new Map();
    const count = el('strong', 'grow');
    const toggle = button('收起', () => { folded = !folded; redraw(); });
    const list = el('div');
    panel.append(row(count, toggle), list);
    function createCard(job) {
        const block = el('article'), stage = el('span'), meter = el('progress');
        const detail = el('small'), actions = row();
        meter.max = 100;
        meter.setAttribute('aria-label', job.title);
        const dismiss = () => { jobs.delete(job); notify(); };
        const stop = button('停止', job.stop);
        actions.append(stop);
        block.append(row(el('strong', 'grow', job.title), stage), meter, detail, actions);
        list.append(block);
        return { block, update() {
            const caption = job.finished && !job.error ? '已完成' : phases[job.phase];
            stage.textContent = caption + ' · ' + job.percent + '%';
            meter.value = job.percent;
            stop.hidden = job.finished || job.phase === 'create';
            if (job.error) {
                detail.className = 'warn';
                detail.textContent = job.error;
                if (!actions.contains(stop)) return;
                actions.replaceChildren();
                for (const [label, action] of Object.entries(job.actions)) {
                    actions.append(button(label, () => { dismiss(); action(); }));
                }
                actions.append(button('关闭', dismiss));
            } else detail.textContent = job.finished ? '' : [job.detail, job.speed, job.name].filter(Boolean).join(' · ');
        } };
    }
    function redraw() {
        frame = undefined;
        panel.hidden = !jobs.size;
        list.hidden = folded;
        count.hidden = folded;
        count.textContent = '任务 ' + jobs.size;
        const active = [...jobs].find(job => !job.finished && job.phase !== 'queued');
        toggle.textContent = folded ? count.textContent + (active ? ' · ' + active.percent + '%' : '') : '收起';
        for (const [job, card] of cards) if (!jobs.has(job)) {
            card.block.remove();
            cards.delete(job);
        }
        if (!folded) for (const job of jobs) {
            if (!cards.has(job)) cards.set(job, createCard(job));
            cards.get(job).update();
        }
    }
    const update = () => { frame ??= requestAnimationFrame(redraw); };
    events.addEventListener('change', update);
    redraw();
    return () => {
        events.removeEventListener('change', update);
        cancelAnimationFrame(frame);
        panel.remove();
    };
}

export function mountTasks(styles) {
    const host = el('div');
    const root = host.attachShadow({ mode: 'open' });
    root.append(el('style', '', styles));
    document.body.append(host);
    const dispose = taskPanel(root, true);
    return () => {
        for (const job of jobs) if (!job.finished && job.phase !== 'create') job.stop();
        jobs.clear();
        dispose();
        host.remove();
    };
}
