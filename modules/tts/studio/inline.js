import { findRange } from './anchor.js';
import { speechSource } from './script.js';
import { guard } from './ui.js';

// Markers live only in the render tree. The empty host adds no characters
// when Draw, the copy command or a later anchor reads the original text.
function marker(i, play, edit) {
    const host = document.createElement('span');
    host.className = 'xb-tts-inline';
    host.contentEditable = 'false';
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      :host {display:inline-block;vertical-align:middle;line-height:1;user-select:none}
      button {border:0;padding:2px;display:inline-flex;align-items:center;justify-content:center;gap:2px;
        width:1.6em;height:1.5em;color:inherit;cursor:pointer;background:none;touch-action:manipulation;
        font:inherit;opacity:.72;border-radius:7px}
      button:hover, button:focus-visible, button.on {opacity:1;background:color-mix(in srgb,currentColor 10%,transparent)}
      button:not(.on)::before {content:'';border: .32em solid transparent;border-right:0;border-left:.46em solid currentColor}
      button.on i {height:.65em;width:2px;background:currentColor;animation:wave .72s ease infinite alternate;border-radius:2px}
      i:first-child {animation-delay:-.45s!important}i:last-child {animation-delay:-.25s!important}
      @keyframes wave {from{transform:scaleY(.3)}to{transform:scaleY(1.4)}}
      @media(prefers-reduced-motion:reduce){button.on i{animation:none}}`;
    const button = document.createElement('button');
    button.type = 'button';
    button.title = '播放第 ' + (i + 1) + ' 句 · 双击编辑';
    button.setAttribute('aria-label', button.title);
    for (let j = 0; j < 3; j++) button.append(document.createElement('i'));
    let timer;
    button.onclick = event => {
        event.stopPropagation();
        if (timer) {
            clearTimeout(timer);
            timer = null;
            edit(i);
        } else if (!event.detail) play(i);
        else timer = setTimeout(() => { timer = null; if (host.isConnected) play(i); }, 270);
    };
    button.ondblclick = event => { event.stopPropagation(); event.preventDefault(); };
    button.onkeydown = event => { if (event.key === 'F2') { event.preventDefault(); edit(i); } };
    root.append(style, button);
    return { host, button, i };
}

export function createInline({ snapshot, getConfig, transport, edit }) {
    const floors = new Map();
    function remove(id) {
        const entry = floors.get(id);
        if (!entry) return;
        for (const item of entry.items) item.host.remove();
        floors.delete(id);
    }
    function sync(id, rows, expectedDraft, state) {
        const config = getConfig();
        const message = snapshot(id)?.message;
        const target = document.querySelector('.mes[mesid="' + id + '"] .mes_text');
        if (!rows?.length || !message || !target || config.studio?.inline === false ||
            config.studio?.mode === 'legacy' || !config.showFloorButton) return remove(id);
        let entry = floors.get(id);
        if (entry?.rows !== rows || entry.raw !== message.mes || entry.target !== target ||
            entry.items.some(item => !target.contains(item.host))) {
            remove(id);
            const source = speechSource(message.mes);
            const index = {};
            const positions = rows.map(row => !row.invalid && findRange(id, row, source, index));
            const play = guard(i => transport.start(id, { fromIndex: i, single: !!getConfig().studio?.inlineSingle, expectedDraft }));
            const change = guard(async i => {
                const live = await transport.start(id, { review: true, expectedDraft });
                if (live && live === transport.state) await edit(live, i);
            });
            entry = { rows, target, raw: message.mes, items: [] };
            floors.set(id, entry);
            for (let i = positions.length - 1; i >= 0; i--) {
                const range = positions[i];
                if (!range?.insertNode || range.endContainer.parentElement?.closest('button,a,textarea,[contenteditable=true]')) continue;
                const item = marker(i, play, change);
                const { endContainer: end, endOffset } = range;
                if (end.nodeType === 3) {
                    const close = end.data.slice(endOffset).match(/^[”’」』》〉】"']+/u);
                    if (close) range.setEnd(end, endOffset + close[0].length);
                }
                range.collapse(false);
                range.insertNode(item.host);
                entry.items.push(item);
            }
        }
        for (const { i, button } of entry.items) button.classList.toggle('on', state?.status === 'playing' && i === state.index);
    }
    return { sync, remove, clear() { for (const id of floors.keys()) remove(id); } };
}
