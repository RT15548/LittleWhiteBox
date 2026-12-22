import { isFishCue } from '../fish-cues.js';
import { speakerLabel } from '../script.js';
import { locateExtra, narrationBetween, speechBounds } from './focus.js';

// Only plugin-created entries can provide coordinates to the voice renderer.
export const placement = Symbol('public placement');

function directed(text, actions) {
    if (!Array.isArray(actions)) return text;
    const inserts = [];
    for (const action of actions) {
        const { before = '', cue } = action || {};
        if (typeof before !== 'string' || typeof cue !== 'string') continue;
        const at = text.indexOf(before);
        if (at < 0 || (before && at !== text.lastIndexOf(before))) continue;
        if (cue === 'whisper' && before) {
            inserts.push([at + before.length, '</whisper>'], [at, '<whisper>']);
        } else if (cue === '<sigh>' || cue === '<laugh>' ||
            (cue.startsWith('[') && cue.endsWith(']') && isFishCue(cue.slice(1, -1)))) {
            inserts.push([at, cue]);
        }
    }
    for (const [at, cue] of inserts.reverse().sort((a, b) => b[0] - a[0])) {
        text = text.slice(0, at) + cue + text.slice(at);
    }
    return text;
}

function problem(item) {
    if (!item) return '缺少分类';
    if (item.type === '旁白' || item.type === '略过') {
        if (item.speaker || item.speakers?.length) return '分类与说话人冲突';
        if (item.type === '略过' && !['译注', '标记'].includes(item.reason)) return '请说明略过原因';
        if (item.startAt != null || item.endBefore != null) return '请为实际发言指定说话人';
        return;
    }
    if (item.type === '合音') {
        if (!Array.isArray(item.speakers) || item.speakers.length < 2 || item.speaker) return '请列出齐声发言的人';
    } else if (!['话语', '心理'].includes(item.type)) return '缺少有效分类';
    else if (typeof item.speaker !== 'string' || !item.speaker.trim() || item.speakers?.length) return '请指定说话人';
    else if (/^(旁白|narrator|narration)$/i.test(item.speaker.trim())) return '分类与说话人冲突';
    if (item.narration || (item.thought && item.type !== '心理')) return '分类冲突';
}

function located(point, item, issue) {
    const { line, from, to } = point;
    const text = line.text.slice(from, to);
    return { ...item, line: line.line, text: directed(text, item?.actions), [placement]: { point, issue } };
}

// A repair replaces only the requested marks. Re-render the combined plan
// locally so that speakers, bilingual glosses and sound cues stay in order.
export function createPlan(lines, points, target) {
    const answers = new Map(), extras = [], names = [];
    const inside = p => !target || (p.start >= target.start && p.end <= target.end);
    const required = points.filter(inside);
    const rest = [];
    const overlap = (a, b) => a.line === b.line && a.from < (b.outerTo ?? b.to) && (b.outerFrom ?? b.from) < a.to;
    function accept({ rows, names: learned }, missing) {
        const ids = new Set(missing ? missing.map(m => m.id) : required.map(p => p.id));
        const seen = new Set();
        let rejected = 0;
        for (const item of rows) {
            if (item?.id != null) {
                const id = item.id;
                if (!ids.has(id)) { rejected++; continue; }
                answers.set(id, seen.has(id) ? { issue: '同一处收到多个答案' } : { item });
                seen.add(id);
                continue;
            }
            if (missing) { rejected++; continue; }
            const p = locateExtra(lines, item);
            if (!p || !inside(p) || points.some(other => overlap(p, other)) ||
                rest.some(other => overlap(p, other))) { rejected++; continue; }
            if (item.type === '环境') {
                extras.push(located(p, item));
            } else if (item.type === '旁白' || item.type === '略过') {
                if (problem(item)) { rejected++; continue; }
                rest.push(p);
                if (item.type !== '略过') extras.push(located(p, item));
            } else if (['话语', '心理', '合音'].includes(item.type)) {
                // Additional speech gets the same translation and repair
                // guarantees as marked dialogue, including on a later round.
                p.id = points.length + 1;
                points.push(p);
                required.push(p);
                answers.set(p.id, { item });
            } else rejected++;
        }
        if (Array.isArray(learned)) names.push(...learned);
        return rejected;
    }
    function render() {
        const occupied = [];
        const segments = extras.slice();
        for (const point of required) {
            const answer = answers.get(point.id);
            const { item, issue } = answer || {};
            let error = issue || problem(item);
            if (!error) {
                const adjusted = speechBounds(point, item);
                if (!adjusted) error = '请核对发言边界，引号内保留整段，定位短语须在编号内唯一';
                else if (adjusted !== point) {
                    // Keep a leading dialogue dash out of the narration.
                    if (adjusted.from > point.from && point.outerFrom < point.from) {
                        const { line, outerFrom: from, from: to } = point;
                        rest.push({ line, from, to, start: line.offsets[from] });
                    }
                    // Subsequent translation repairs mark only the confirmed speech.
                    Object.assign(point, adjusted);
                    answer.item = { ...item, startAt: undefined, endBefore: undefined };
                }
            }
            // A book title in quotes belongs to its surrounding prose. Do
            // not split out another paid narration clip just for the title.
            if (!error && item.type === '旁白' && !target && !item.actions?.length &&
                !item.sounds?.length && !item.ambience && !item.context && !item.emotion) continue;
            // A speaker must be identified before omitting their exact label.
            // A description such as “沈砚按住门把手：” remains narration.
            const label = !error && item.speaker && speakerLabel(point.line.text.slice(0, point.outerFrom ?? point.from));
            occupied.push(label?.colon && label.phrase === item.speaker.trim() ? { ...point, outerFrom: label.start } : point);
            if (!error && item.type === '略过') continue;
            if (!error && item.type === '旁白' && point.outerFrom != null) {
                // Preserve the outer delimiters when the mark belongs to the narrator.
                const { line, outerFrom: from, outerTo: to } = point;
                segments.push(located({ ...point, from, to, start: line.offsets[from], end: line.offsets[to - 1] + 1 }, item));
            } else segments.push(located(point, item, error));
        }
        occupied.push(...rest);
        occupied.sort((a, b) => a.start - b.start);
        for (const p of narrationBetween(lines, occupied, target)) {
            segments.push(located(p, { type: '旁白' }));
        }
        return { rows: segments.sort((a, b) => a[placement].point.start - b[placement].point.start), names };
    }
    return { required, accept, render };
}
