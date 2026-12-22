import { el, button, ib, icon, input, guard } from './ui.js';
import { lyric } from './script.js';
import { roleCues as cues } from './sound-presets.js';
import { builtinFor } from './builtin-sounds.js';

export const repairLabel = '继续补充台词（可能计费）';
export const chorus = line => line?.parts?.length > 1 && !line.voice;
export const speaker = (line, take) => chorus(line) ? '合唱' :
    line?.speaker || (line?.narration ? '旁白' : line?.voice?.name || take?.speaker || '默认');
export const kind = line => line?.type || (chorus(line) ? '合音' : line?.thought ? '心理' : line?.narration ? '旁白' : '话语');

const soundEvents = line => Array.isArray(line?.sounds) ? line.sounds : line?.ambience ? [line.ambience] : [];
const cueNames = new Map(Object.entries({ ...cues, asset: '音效' }));
function soundLabel(event) {
    const stop = event.kind === 'stop' || event.cue === 'stop';
    const name = event.name || builtinFor(event.keyword, event.kind)?.name || event.keyword || cueNames.get(event.cue) || event.cue || '音效';
    const action = stop ? '停止' : event.kind === 'once' ? '单次' : '循环';
    const detail = stop ? event.track : [event.speaker, name].filter(Boolean).join(' ');
    const start = event.offsetMs > 0 && '+' + event.offsetMs / 1000 + 's';
    const length = event.durationMs > 0 && event.durationMs / 1000 + 's';
    return [action, detail, start, length].filter(Boolean).join(' ');
}

export function soundEditor(ambience, index) {
    const edit = button('', () => ambience.open(index()), 'audio', 'sound-editor');
    edit.setAttribute('aria-label', '编辑本句环境音');
    const label = el('span', '');
    const more = el('small', '');
    edit.append(label, more, icon('forward'));
    edit.paint = line => {
        edit.hidden = !line || line.invalid || !ambience?.open;
        const events = soundEvents(line).map(soundLabel);
        edit.classList.toggle('assigned', !!events.length);
        label.textContent = '本句环境音 · ' + (events.join(' / ') || '添加音效');
        more.hidden = events.length < 2;
        more.textContent = events.length + ' 项';
        edit.title = events.join('\n') || '为本句添加音效';
    };
    return edit;
}

export function typeBadges(line) {
    const type = kind(line);
    const tags = el('span', 'line-types');
    tags.append(el('span', 'line-type', type));
    const sounds = soundEvents(line);
    if (sounds.length && type !== '环境') {
        const stopped = sounds.every(s => s.kind === 'stop' || s.cue === 'stop');
        tags.append(el('span', 'line-type', stopped ? '环境停' : '环境'));
    }
    for (const item of tags.children) item.dataset.kind = item.textContent.startsWith('环境') ? '环境' : item.textContent;
    if (sounds.length) tags.title = sounds.map(soundLabel).join('\n');
    return tags;
}

export function original(line) {
    const source = chorus(line) ? line.parts.find(part => part.originalText) || line : line;
    const text = source?.originalText && lyric(source.originalText);
    return text && text !== lyric(line.text) ? text : '';
}

function portraits(ctx, names, limit) {
    const group = el('span', 'portraits');
    for (const person of names.slice(0, limit)) {
        const name = speaker(person);
        const face = el('span', 'face', Array.from(name)[0]);
        const url = ctx.avatar?.(name, person.roleId, person.language);
        if (url) {
            const img = el('img', '');
            img.alt = '';
            img.referrerPolicy = 'no-referrer';
            img.onerror = () => img.remove();
            img.src = url;
            face.append(img);
        }
        face.title = name;
        group.append(face);
    }
    return group;
}

export function avatarChain(ctx, line, expanded = false) {
    const chain = el('span', 'avatar-chain');
    if (!line) return chain;
    const sources = chorus(line) ? line.parts : [line];
    const listeners = (line.addressees || []).map((name, i) => ({ speaker: name, roleId: line.addresseeIds?.[i] }));
    const names = cast => cast.map(p => speaker(p)).join('、');
    chain.title = [names(sources), names(listeners)].filter(Boolean).join(' → ');
    chain.setAttribute('aria-label', chain.title);
    chain.append(portraits(ctx, sources, expanded ? 3 : 2));
    if (listeners.length) chain.append(icon('forward'), portraits(ctx, listeners, expanded ? 2 : 1));
    return chain;
}

// The quick panel and radio share one audio bed. Only a user gesture starts it.
export function ambienceControls(ambience) {
    const node = el('div', 'ambience');
    if (!ambience) {
        node.hidden = true;
        return { node, dispose() {} };
    }
    const toggle = ib('mute', '环境音开关', () => ambience.toggle());
    const library = button('', () => ambience.open(), '', 'ambience-name');
    library.setAttribute('aria-label', '环境音库');
    const label = el('span', ''), detail = el('span', 'ambience-detail');
    library.append(label, detail, icon('forward'));
    const volume = input(0, 'range');
    volume.min = 0;
    volume.max = 1;
    volume.step = 0.01;
    volume.setAttribute('aria-label', '环境音量');
    volume.oninput = guard(() => ambience.volume(+volume.value));
    node.append(toggle, library, volume);
    function paint() {
        const { enabled, title, playing, volume: level } = ambience.state;
        node.classList.toggle('playing', !!playing);
        toggle.setAttribute('aria-pressed', String(!!enabled));
        toggle.title = enabled ? '关闭环境音' : '开启环境音';
        toggle.replaceChildren(icon(enabled ? 'volume' : 'mute'));
        label.textContent = '环境音库' + (playing ? ' · 播放中' : '');
        detail.textContent = title || '';
        detail.hidden = !title;
        library.title = [label.textContent, title, playing && '停止朗读或关闭环境音即可结束循环'].filter(Boolean).join(' · ');
        volume.value = level;
    }
    paint();
    return { node, dispose: ambience.subscribe?.(paint) || (() => {}) };
}
