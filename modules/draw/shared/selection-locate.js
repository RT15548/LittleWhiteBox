import { hashSceneSource, normalizeMessageSceneSourceText } from './scene-source.js';
import { createDrawImageSlotRegex } from './image-marker-syntax.js';

const DEFAULT_CONTEXT_CHARS = 800;
const MIN_SELECTION_LENGTH = 2;

const NAMED_HTML_ENTITIES = Object.freeze({
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: '\'',
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    lsquo: '‘',
    rsquo: '’',
    ldquo: '“',
    rdquo: '”',
    middot: '·',
    times: '×',
    copy: '©',
});

const BLOCK_CLOSING_TAGS = new Set([
    'p', 'div', 'li', 'blockquote',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'section', 'article', 'pre', 'tr', 'dd', 'dt',
]);

function normalizeMaxImages(value) {
    const count = Number(value);
    if (!Number.isFinite(count) || count < 1) return 1;
    return Math.min(10, Math.floor(count));
}

function decodeHtmlEntityAt(source, startIndex) {
    if (source[startIndex] !== '&') return null;
    const semi = source.indexOf(';', startIndex + 1);
    if (semi < 0 || semi - startIndex > 12) return null;
    const body = source.slice(startIndex + 1, semi);
    if (!body) return null;

    if (body[0] === '#') {
        const isHex = body[1] === 'x' || body[1] === 'X';
        const rawCode = isHex ? body.slice(2) : body.slice(1);
        if (!rawCode || (isHex ? !/^[0-9a-fA-F]+$/.test(rawCode) : !/^[0-9]+$/.test(rawCode))) {
            return null;
        }
        const codePoint = Number.parseInt(rawCode, isHex ? 16 : 10);
        if (!Number.isFinite(codePoint) || codePoint <= 0 || codePoint > 0x10FFFF) return null;
        try {
            return { ch: String.fromCodePoint(codePoint), end: semi + 1 };
        } catch {
            return null;
        }
    }

    const key = body.toLowerCase();
    if (!Object.hasOwn(NAMED_HTML_ENTITIES, key)) return null;
    return { ch: NAMED_HTML_ENTITIES[key], end: semi + 1 };
}

function skipRawElement(source, startIndex, tagName) {
    const openEnd = source.indexOf('>', startIndex);
    if (openEnd < 0) return source.length;
    const lower = source.toLowerCase();
    const closeToken = `</${tagName}`;
    const closeStart = lower.indexOf(closeToken, openEnd + 1);
    if (closeStart < 0) return source.length;
    const closeEnd = source.indexOf('>', closeStart + closeToken.length);
    return closeEnd < 0 ? source.length : closeEnd + 1;
}

function matchImageMarkerEnd(source, startIndex) {
    if (source[startIndex] !== '[') return -1;
    const slice = source.slice(startIndex, startIndex + 96);
    const match = /^\[(?:image|ebook-image|tavern-image)\s*:\s*[a-z0-9_-]+\]/i.exec(slice);
    return match ? startIndex + match[0].length : -1;
}

// Single-pass visible text projection:
// Strips comments, <style>/<script>, image slot markers, HTML tags, and simple
// markdown wrappers while recording the exact [start, end) source span for each
// projected character. Whitespace runs collapse to a single space.
export function scanVisibleProjection(sourceText) {
    const source = String(sourceText ?? '');
    const visChars = [];
    const srcMap = [];
    let index = 0;
    let lastWasSpace = false;

    const pushChar = (ch, start, end) => {
        if (/\s/.test(ch)) {
            if (!lastWasSpace && visChars.length > 0) {
                visChars.push(' ');
                srcMap.push([start, end]);
                lastWasSpace = true;
            }
            return;
        }
        visChars.push(ch);
        srcMap.push([start, end]);
        lastWasSpace = false;
    };

    while (index < source.length) {
        const ch = source[index];

        // HTML comments: <!-- ... -->
        if (ch === '<' && source.startsWith('<!--', index)) {
            const commentEnd = source.indexOf('-->', index + 4);
            index = commentEnd < 0 ? source.length : commentEnd + 3;
            continue;
        }

        // HTML tags (including <style>/<script> blocks)
        if (ch === '<') {
            const tagProbe = source.slice(index, index + 24);
            const rawBlockMatch = /^<\s*(style|script)\b/i.exec(tagProbe);
            if (rawBlockMatch) {
                index = skipRawElement(source, index, rawBlockMatch[1].toLowerCase());
                pushChar(' ', index, index);
                continue;
            }
            if (/^<\s*\/?[a-zA-Z!][a-zA-Z0-9:-]*/.test(tagProbe)) {
                const tagEnd = source.indexOf('>', index + 1);
                if (tagEnd > index) {
                    const tagBody = source.slice(index + 1, tagEnd).trim().toLowerCase();
                    const tagName = tagBody.replace(/^\//, '').split(/[\s/>]/, 1)[0];
                    index = tagEnd + 1;
                    if (tagName === 'br' || tagName === 'hr' || BLOCK_CLOSING_TAGS.has(tagName)) {
                        pushChar(' ', index, index);
                    }
                    continue;
                }
            }
        }

        // Image slot placeholders: [image:slot-...]
        if (ch === '[') {
            const markerEnd = matchImageMarkerEnd(source, index);
            if (markerEnd > index) {
                index = markerEnd;
                pushChar(' ', index, index);
                continue;
            }
        }

        // Line-leading markdown blockquote / heading prefixes
        if (index === 0 || source[index - 1] === '\n') {
            const prefixMatch = /^[ \t]*(?:>{1,3}|#{1,6})[ \t]+/.exec(source.slice(index, index + 24));
            if (prefixMatch) {
                index += prefixMatch[0].length;
                continue;
            }
        }

        // Simple inline markdown delimiters (**, __, ~~, *, _, `)
        if (ch === '*' || ch === '_' || ch === '~' || ch === '`') {
            const next = source[index + 1];
            if ((ch === '*' && next === '*') || (ch === '_' && next === '_') || (ch === '~' && next === '~')) {
                index += 2;
                continue;
            }
            if (ch === '*' || ch === '`') {
                index += 1;
                continue;
            }
        }

        // HTML entities
        if (ch === '&') {
            const decoded = decodeHtmlEntityAt(source, index);
            if (decoded) {
                pushChar(decoded.ch, index, decoded.end);
                index = decoded.end;
                continue;
            }
        }

        pushChar(ch, index, index + 1);
        index += 1;
    }

    while (visChars.length > 0 && visChars[visChars.length - 1] === ' ') {
        visChars.pop();
        srcMap.pop();
    }

    return { vis: visChars.join(''), srcMap };
}

function normalizeSearchFragment(text) {
    return String(text ?? '')
        .replace(/[\u200B-\u200D\uFEFF]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function buildCompactTextWithIndex(text) {
    const chars = [];
    const indexMap = [];
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (/\s/.test(ch)) continue;
        chars.push(ch);
        indexMap.push(i);
    }
    return { compact: chars.join(''), indexMap };
}

function scoreContextMatch(vis, matchStart, matchEnd, ctxBefore, ctxAfter) {
    let score = 0;
    const before = normalizeSearchFragment(ctxBefore);
    if (before) {
        const windowBefore = vis.slice(Math.max(0, matchStart - before.length - 24), matchStart);
        let matched = 0;
        const maxLen = Math.min(before.length, windowBefore.length);
        while (matched < maxLen && before[before.length - 1 - matched] === windowBefore[windowBefore.length - 1 - matched]) {
            matched += 1;
        }
        score += matched * 2;
    }

    const after = normalizeSearchFragment(ctxAfter);
    if (after) {
        const windowAfter = vis.slice(matchEnd, Math.min(vis.length, matchEnd + after.length + 24));
        let matched = 0;
        const maxLen = Math.min(after.length, windowAfter.length);
        while (matched < maxLen && after[matched] === windowAfter[matched]) {
            matched += 1;
        }
        score += matched * 2;
    }

    return score;
}

function findBestVisibleMatch(vis, needle, contextBefore, contextAfter) {
    const candidates = [];
    let from = 0;
    while (from <= vis.length - needle.length) {
        const pos = vis.indexOf(needle, from);
        if (pos < 0) break;
        candidates.push({ start: pos, end: pos + needle.length });
        from = pos + 1;
    }

    // Fallback: whitespace-insensitive compact matching for selections crossing
    // inline HTML tags where browser Range.toString() differs in spacing.
    if (candidates.length === 0) {
        const compactNeedle = needle.replace(/\s+/g, '');
        if (compactNeedle.length >= MIN_SELECTION_LENGTH) {
            const { compact, indexMap } = buildCompactTextWithIndex(vis);
            let compactFrom = 0;
            while (compactFrom <= compact.length - compactNeedle.length) {
                const pos = compact.indexOf(compactNeedle, compactFrom);
                if (pos < 0) break;
                const visStart = indexMap[pos];
                const visEnd = indexMap[pos + compactNeedle.length - 1] + 1;
                candidates.push({ start: visStart, end: visEnd });
                compactFrom = pos + 1;
            }
        }
    }

    if (candidates.length === 0) return null;
    if (candidates.length === 1) return candidates[0];

    let best = candidates[0];
    let bestScore = scoreContextMatch(vis, best.start, best.end, contextBefore, contextAfter);
    for (let i = 1; i < candidates.length; i += 1) {
        const candidate = candidates[i];
        const score = scoreContextMatch(vis, candidate.start, candidate.end, contextBefore, contextAfter);
        if (score > bestScore) {
            best = candidate;
            bestScore = score;
        }
    }
    return best;
}

// Advance from selection end to the end of the enclosing paragraph/line in cleanSource.
// Stops at '\n', <br>, <hr>, or a closing block tag (such as </p>), never crossing into
// a following sibling block on the same line (e.g. `</p><p>`).
function advanceToParagraphEnd(cleanSource, startOffset) {
    let cursor = Math.min(Math.max(0, startOffset), cleanSource.length);

    while (cursor < cleanSource.length) {
        const ch = cleanSource[cursor];
        if (ch === '\n') {
            return cursor;
        }
        if (ch === '\r') {
            return cursor;
        }
        if (ch === '<') {
            if (cleanSource.startsWith('<!--', cursor)) {
                const commentEnd = cleanSource.indexOf('-->', cursor + 4);
                cursor = commentEnd < 0 ? cleanSource.length : commentEnd + 3;
                continue;
            }
            const tagEnd = cleanSource.indexOf('>', cursor + 1);
            if (tagEnd > cursor) {
                const rawTag = cleanSource.slice(cursor + 1, tagEnd).trim();
                const closingMatch = /^\/\s*([a-zA-Z0-9:-]+)/.exec(rawTag);
                if (closingMatch && BLOCK_CLOSING_TAGS.has(closingMatch[1].toLowerCase())) {
                    return tagEnd + 1;
                }
                const openMatch = /^([a-zA-Z0-9:-]+)/.exec(rawTag);
                if (openMatch) {
                    const tagName = openMatch[1].toLowerCase();
                    if (tagName === 'br' || tagName === 'hr') {
                        return tagEnd + 1;
                    }
                    if (BLOCK_CLOSING_TAGS.has(tagName)) {
                        return cursor;
                    }
                }
                cursor = tagEnd + 1;
                continue;
            }
        }
        cursor += 1;
    }

    return cleanSource.length;
}

function buildSelectionAnalysisText(cleanSource, selectionStart, selectedText, contextChars) {
    const maxContext = Number.isFinite(Number(contextChars)) ? Math.max(0, Math.floor(Number(contextChars))) : DEFAULT_CONTEXT_CHARS;
    const precedingSource = cleanSource.slice(0, Math.max(0, selectionStart));
    const precedingVisible = maxContext > 0 ? scanVisibleProjection(precedingSource).vis : '';
    const trimmedContext = precedingVisible.length > maxContext
        ? `…${precedingVisible.slice(-maxContext).trimStart()}`
        : precedingVisible;

    const parts = [];
    if (trimmedContext) {
        parts.push(`【上文语境（仅供理解人物关系、位置与着装背景，不要单独为上文额外出图）】\n${trimmedContext}`);
    }
    parts.push(`【目标选区（请仅针对以下选中片段构思画面并生成插图）】\n${selectedText}`);
    return parts.join('\n\n');
}

// When the paragraph already has one or more [image:...] slots appended below it,
// advance cleanOffset to the last trailing slot's clean boundary so
// insertScenePlacementsPreservingSlots appends the new slot chronologically after them.
function advancePastTrailingParagraphSlots(rawSource, cleanOffset) {
    const rawSlots = [];
    const regex = createDrawImageSlotRegex();
    let match;
    let removed = 0;
    while ((match = regex.exec(rawSource)) !== null) {
        rawSlots.push({
            rawStart: match.index,
            rawEnd: match.index + match[0].length,
            cleanStart: match.index - removed,
        });
        removed += match[0].length;
    }
    if (rawSlots.length === 0) return cleanOffset;

    // Find raw position matching cleanOffset (before any slot at cleanOffset).
    let rawPos = cleanOffset;
    let slotIdx = 0;
    while (slotIdx < rawSlots.length && rawSlots[slotIdx].cleanStart < cleanOffset) {
        rawPos += rawSlots[slotIdx].rawEnd - rawSlots[slotIdx].rawStart;
        slotIdx += 1;
    }

    let nextCleanOffset = cleanOffset;
    while (slotIdx < rawSlots.length) {
        const gap = rawSource.slice(rawPos, rawSlots[slotIdx].rawStart);
        // Only consume a single line-break gap separating the paragraph/previous slot from the next trailing slot.
        if (!/^[ \t]*(?:\r?\n[ \t]*)?$/.test(gap)) break;
        nextCleanOffset = rawSlots[slotIdx].cleanStart;
        rawPos = rawSlots[slotIdx].rawEnd;
        slotIdx += 1;
    }

    return nextCleanOffset;
}

export function locateSelectionInSource(sourceText, selectionText, contextBefore = '', contextAfter = '', options = {}) {
    const selectedText = normalizeSearchFragment(selectionText);
    if (selectedText.length < MIN_SELECTION_LENGTH) return null;

    const rawSource = String(sourceText ?? '');
    const cleanSource = normalizeMessageSceneSourceText(rawSource);
    if (!cleanSource.trim()) return null;

    const { vis, srcMap } = scanVisibleProjection(cleanSource);
    if (!vis) return null;

    const match = findBestVisibleMatch(vis, selectedText, contextBefore, contextAfter);
    if (!match || match.start < 0 || match.end <= match.start || match.end > srcMap.length) {
        return null;
    }

    const selectionStart = srcMap[match.start][0];
    const selectionEnd = srcMap[match.end - 1][1];
    const paragraphEnd = advanceToParagraphEnd(cleanSource, selectionEnd);
    const insertOffset = advancePastTrailingParagraphSlots(rawSource, paragraphEnd);
    const analysisText = buildSelectionAnalysisText(cleanSource, selectionStart, selectedText, options.contextChars);

    return Object.freeze({
        selectedText,
        selectionStart,
        selectionEnd,
        insertOffset,
        sourceHash: hashSceneSource(cleanSource),
        sourceLength: cleanSource.length,
        analysisText,
        maxImages: normalizeMaxImages(options.maxImages),
        manual: options.manual === true,
    });
}

export function bindSelectionPlacement(tasks, selection) {
    if (!selection || typeof selection !== 'object') return Array.isArray(tasks) ? tasks : [];
    const offset = Number(selection.insertOffset);
    const sourceLength = Number(selection.sourceLength);
    if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(sourceLength) || offset > sourceLength || !selection.sourceHash) {
        throw new Error('划词补图定位信息无效。');
    }
    const maxImages = normalizeMaxImages(selection.maxImages);
    const list = Array.isArray(tasks) ? tasks.slice(0, maxImages) : [];
    const placement = {
        mode: 'source',
        offset,
        sourceHash: selection.sourceHash,
        sourceLength,
    };
    return list.map(task => ({ ...task, placement }));
}

// Compute the clean-source offset (excluding [image:...] slot markers) before each
// slot in a single message. Used for same-floor continuity lookback.
export function extractSlotsWithCleanOffsets(messageText) {
    const source = String(messageText ?? '');
    const regex = createDrawImageSlotRegex();
    const results = [];
    let removed = 0;
    let match;
    while ((match = regex.exec(source)) !== null) {
        const cleanOffset = match.index - removed;
        results.push({ slotId: match[1], cleanOffset });
        removed += match[0].length;
    }
    return results;
}
