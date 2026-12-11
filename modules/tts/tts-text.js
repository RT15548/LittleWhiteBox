// tts-text.js
import { createTtsDirectiveRegex } from './tts-message-markup.js';

/**
 * TTS 文本提取与情绪处理
 */

// ============ 文本提取 ============

export function extractSpeakText(rawText, rules = {}) {
    if (!rawText || typeof rawText !== 'string') return '';

    let text = rawText;
    
    const ttsPlaceholders = [];
    text = text.replace(createTtsDirectiveRegex(), (match) => {
        const placeholder = `__TTS_TAG_${ttsPlaceholders.length}__`;
        ttsPlaceholders.push(match);
        return placeholder;
    });

    const ranges = Array.isArray(rules.skipRanges) ? rules.skipRanges : [];
    for (const range of ranges) {
        const start = String(range?.start ?? '').trim();
        const end = String(range?.end ?? '').trim();
        if (!start && !end) continue;

        if (!start && end) {
            const endIdx = text.indexOf(end);
            if (endIdx !== -1) text = text.slice(endIdx + end.length);
            continue;
        }

        if (start && !end) {
            const startIdx = text.indexOf(start);
            if (startIdx !== -1) text = text.slice(0, startIdx);
            continue;
        }

        let out = '';
        let i = 0;
        while (true) {
            const sIdx = text.indexOf(start, i);
            if (sIdx === -1) {
                out += text.slice(i);
                break;
            }
            out += text.slice(i, sIdx);
            const eIdx = text.indexOf(end, sIdx + start.length);
            if (eIdx === -1) break;
            i = eIdx + end.length;
        }
        text = out;
    }

    const readRanges = Array.isArray(rules.readRanges) ? rules.readRanges : [];
    if (rules.readRangesEnabled) {
        const keepSpans = [];
        for (const range of readRanges) {
            const start = String(range?.start ?? '').trim();
            const end = String(range?.end ?? '').trim();
            if (!start && !end) continue;
            if (!start && end) {
                const endIdx = text.indexOf(end);
                if (endIdx !== -1) keepSpans.push({ start: 0, end: endIdx });
                continue;
            }
            if (start && !end) {
                const startIdx = text.indexOf(start);
                if (startIdx !== -1) keepSpans.push({ start: startIdx + start.length, end: text.length });
                continue;
            }
            let i = 0;
            while (true) {
                const sIdx = text.indexOf(start, i);
                if (sIdx === -1) break;
                const eIdx = text.indexOf(end, sIdx + start.length);
                if (eIdx === -1) {
                    keepSpans.push({ start: sIdx + start.length, end: text.length });
                    break;
                }
                keepSpans.push({ start: sIdx + start.length, end: eIdx });
                i = eIdx + end.length;
            }
        }

        if (keepSpans.length) {
            keepSpans.sort((a, b) => a.start - b.start || a.end - b.end);
            const merged = [];
            for (const span of keepSpans) {
                if (!merged.length || span.start > merged[merged.length - 1].end) {
                    merged.push({ start: span.start, end: span.end });
                } else {
                    merged[merged.length - 1].end = Math.max(merged[merged.length - 1].end, span.end);
                }
            }
            text = merged.map(span => text.slice(span.start, span.end)).join('');
        } else {
            text = '';
        }
    }

    text = text.replace(/<script[\s\S]*?<\/script>/gi, '');
    text = text.replace(/<style[\s\S]*?<\/style>/gi, '');
    text = text.replace(/\n{3,}/g, '\n\n').trim();

    for (let i = 0; i < ttsPlaceholders.length; i++) {
        text = text.replace(`__TTS_TAG_${i}__`, ttsPlaceholders[i]);
    }

    return text;
}

// ============ 分段解析 ============

export function parseTtsSegments(text) {
    if (!text || typeof text !== 'string') return [];

    const segments = [];
    const re = createTtsDirectiveRegex();
    let lastIndex = 0;
    let match = null;
    // 当前块的配置，每遇到新 [tts:] 块都重置
    let current = { emotion: '', context: '', speaker: '' };

    const pushSegment = (segmentText) => {
        const t = String(segmentText || '').trim();
        if (!t) return;
        segments.push({
            text: t,
            emotion: current.emotion || '',
            context: current.context || '',
            speaker: current.speaker || '',  // 空字符串表示使用 UI 默认
        });
    };

    const parseDirective = (raw) => {
        // ★ 关键修改：每个新块都重置为空，不继承上一个块的 speaker
        const next = { emotion: '', context: '', speaker: '' };
        
        const parts = String(raw || '').split(';').map(s => s.trim()).filter(Boolean);
        for (const part of parts) {
            const idx = part.indexOf('=');
            if (idx === -1) continue;
            const key = part.slice(0, idx).trim().toLowerCase();
            let val = part.slice(idx + 1).trim();
            if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\''))) {
                val = val.slice(1, -1).trim();
            }
            if (key === 'emotion') next.emotion = val;
            if (key === 'context') next.context = val;
            if (key === 'speaker') next.speaker = val;
        }
        current = next;
    };

    while ((match = re.exec(text)) !== null) {
        pushSegment(text.slice(lastIndex, match.index));
        parseDirective(match[1]);
        lastIndex = match.index + match[0].length;
    }
    pushSegment(text.slice(lastIndex));

    return segments;
}
