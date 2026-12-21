import { playbackKey, getDraft, hasDraft } from './drafts.js';
import { lyric, sourceKey } from './script.js';
import { button, el, host, ib, small } from './ui.js';

// Only the focused floor owns playback. Older entries keep a short caption
// and their draft identity, never a second transport or a chat full of blobs.
export function createFloorHistory({ base, getConfig, snapshot, transport, inline }, openDrawer) {
    const entries = new Map();

    function remove(id) {
        if (entries.has(id)) inline?.remove(id);
        entries.get(id)?.container?.remove();
        entries.delete(id);
    }

    function clear() {
        for (const id of entries.keys()) remove(id);
    }

    function card(id, expectedDraft, title, caption) {
        const view = host('xb-tts-floor-' + id, base, [], false);
        const review = async () => {
            const current = await transport.start(id, { review: true, expectedDraft });
            if (current && current === transport.state) await openDrawer(current);
        };
        const play = ib('play', '播放本楼', () => transport.start(id, { expectedDraft }), 'primary');
        view.main.classList.add('inline');
        view.main.append(el('div', 'deck archived', play,
            el('div', 'body', small(title), button(caption, review, '', 'caption')),
            ib('list', '台词与下载', review)));
        return view.container;
    }

    function sync(id, detached, target = document.querySelector('.mes[mesid="' + id + '"] .mes_text')) {
        const state = transport.state;
        const current = target && snapshot(id);
        if (!current || !getConfig().showFloorButton || getConfig().studio?.mode === 'legacy' ||
            (state?.messageId === id && !state.detached)) return remove(id);

        const key = playbackKey(sourceKey(current), current.config);
        const old = entries.get(id);
        if (old?.key === key && old.target === target && !detached) {
            if (old.rows) inline?.sync(id, old.rows, key);
            if (old.container && target.nextElementSibling !== old.container) target.after(old.container);
            return;
        }
        remove(id);
        const entry = { key, target };
        entries.set(id, entry);
        const mount = rows => {
            if (entries.get(id) !== entry) return;
            if (!target.isConnected || !rows?.length) return remove(id);
            entry.rows = rows;
            inline?.sync(id, rows, key);
            const title = '台词 · ' + rows.length + ' 句';
            entry.container = card(id, key, title, lyric(rows[0].text));
            target.after(entry.container);
        };
        if (detached?.draftId === key && detached.rows.length) return mount(detached.rows);
        hasDraft(key, current).then(found => found ? getDraft(key, current) : null).then(saved => mount(saved?.rows)).catch(error => {
            if (entries.get(id) !== entry) return;
            remove(id);
            console.warn('[TTS] 读取本地台本失败', error);
        });
    }

    function refresh() {
        if (!getConfig().showFloorButton || getConfig().studio?.mode === 'legacy') return clear();
        // Loading earlier messages must not collapse and reinsert already
        // visible cards, which would shift the user's scroll position.
        const removed = new Set(entries.keys());
        for (const floor of document.querySelectorAll('#chat .mes[mesid]')) {
            const id = Number(floor.getAttribute('mesid'));
            if (!Number.isInteger(id)) continue;
            removed.delete(id);
            sync(id, null, floor.querySelector('.mes_text'));
        }
        for (const id of removed) remove(id);
    }
    return { sync, remove, clear, refresh };
}
