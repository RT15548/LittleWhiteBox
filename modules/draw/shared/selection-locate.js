import { collectFilterRuleRanges, normalizeMessageSceneSourceText } from './scene-source.js';
import { createDrawImageSlotRegex } from './image-marker-syntax.js';
import { mapDisplayedSelection } from './selection-alignment.js';
import { quotationSpans } from '../../../shared/quotation-spans.js';

export const MIN_SELECTION_LENGTH = 2;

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
const PARAGRAPH_TAGS = new Set(['p', 'li', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'dd', 'dt', 'pre']);
const HTML_CODE_TAGS = new Set(['code', 'pre']);
const INLINE_LINK_LABEL = /\[((?:\\.|[^[\]\\\r\n]|\[(?:\\.|[^[\]\\\r\n])*\])+)\]\(/y;
const INLINE_LINK_DESTINATION = /[ \t]*(?:<[^<>\r\n]+>|(?:\\.|[^\s()\\]|\((?:\\.|[^\s()\\])*\))+)(?:[ \t]+(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'))?[ \t]*\)/y;
const MARKDOWN_ESCAPE = /[\\\x60*_{}[\]()>#+.!~=|:-]/;
const FENCE_OPEN = /^ {0,3}(\x60{3,}|~{3,}) *[^\s\x60~]*[ \t]*\r?\n/my;
const FENCE_LINE = /^ {0,3}(\x60{3,}|~{3,})[ \t]*(?=\r?$)/gm;

function isEscaped(source, index) {
    let cursor = index;
    while (source[cursor - 1] === '\\') cursor -= 1;
    return (index - cursor) % 2 === 1;
}

function inlineMarkdownLinkAt(source, index) {
    if (isEscaped(source, index) || (source[index - 1] === '!' && !isEscaped(source, index - 1))) return null;
    INLINE_LINK_LABEL.lastIndex = index;
    const label = INLINE_LINK_LABEL.exec(source);
    if (!label) return null;
    INLINE_LINK_DESTINATION.lastIndex = INLINE_LINK_LABEL.lastIndex;
    if (!INLINE_LINK_DESTINATION.test(source)) return null;
    return { labelEnd: index + 1 + label[1].length, end: INLINE_LINK_DESTINATION.lastIndex };
}

function fencedCodeAt(source, index) {
    FENCE_OPEN.lastIndex = index;
    const open = FENCE_OPEN.exec(source);
    if (!open) return null;
    const bodyStart = FENCE_OPEN.lastIndex;
    FENCE_LINE.lastIndex = bodyStart;
    let close;
    while ((close = FENCE_LINE.exec(source))) {
        if (close[1] === open[1]) {
            return { bodyStart, bodyEnd: close.index, end: FENCE_LINE.lastIndex };
        }
    }
    return null;
}

function inlineCodeAt(source, index, limit) {
    const ticks = /\r?\n[ \t]*\r?\n|\x60+/g;
    ticks.lastIndex = index;
    const open = ticks.exec(source)[0].length;
    const bodyStart = ticks.lastIndex;
    let close;
    while ((close = ticks.exec(source)) && ticks.lastIndex <= limit) {
        if (close[0].charCodeAt(0) !== 96) break;
        if (close[0].length === open) return { bodyStart, bodyEnd: close.index, end: ticks.lastIndex };
    }
    return null;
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

function tagAt(source, index) {
    const regex = /<\s*(\/?)([a-zA-Z][\w:-]*)(?=[\s/>])(?:[^'">]|"[^"]*"|'[^']*')*>/y;
    regex.lastIndex = index;
    const match = regex.exec(source);
    return match && { end: regex.lastIndex, closing: Boolean(match[1]), name: match[2].toLowerCase() };
}

function skipRawElement(source, tag) {
    const regex = tag.name === 'style' ? /<\/style\s*>/gi : /<\/script\s*>/gi;
    regex.lastIndex = tag.end;
    return regex.test(source) ? regex.lastIndex : source.length;
}

// Single-pass visible text projection:
// Strips comments, <style>/<script>, image slot markers, HTML tags, and simple
// markdown wrappers while recording the exact [start, end) source span for each
// projected character. Whitespace runs collapse to a single space.
export function scanVisibleProjection(sourceText) {
    const source = String(sourceText ?? '');
    const slot = createDrawImageSlotRegex('iy');
    const visChars = [];
    const srcMap = [];
    const openParagraphs = [];
    const paragraphs = [];
    const inlineSpans = [];
    const htmlCode = [];
    let index = 0;
    let lastWasSpace = false;
    let inlineLink = null;

    const pushChar = (ch, start, end) => {
        if (/\s/.test(ch)) {
            const breakLine = ch === '\n' || ch === '\r';
            if (!lastWasSpace && visChars.length > 0) {
                visChars.push(breakLine ? '\n' : ' ');
                srcMap.push([start, end]);
                lastWasSpace = true;
            } else if (breakLine && lastWasSpace) {
                visChars[visChars.length - 1] = '\n';
            }
            return;
        }
        for (let unit = 0; unit < ch.length; unit++) {
            visChars.push(ch[unit]);
            srcMap.push([start, end]);
        }
        lastWasSpace = false;
    };

    const pushLiteral = (start, end) => {
        for (let cursor = start; cursor < end; cursor++) pushChar(source[cursor], cursor, cursor + 1);
    };

    while (index < source.length) {
        if (index === inlineLink?.labelEnd) {
            index = inlineLink.end;
            inlineLink = null;
            continue;
        }
        const ch = source[index];
        if (htmlCode.length === 0) {
            if (!inlineLink && (index === 0 || source[index - 1] === '\n')) {
                const fence = fencedCodeAt(source, index);
                if (fence) {
                    pushChar(' ', index, index);
                    pushLiteral(fence.bodyStart, fence.bodyEnd);
                    paragraphs.push({ start: fence.bodyStart, end: fence.end });
                    index = fence.end;
                    continue;
                }
            }
            if (ch === '\\' && MARKDOWN_ESCAPE.test(source[index + 1] ?? '')) {
                pushChar(source[index + 1], index, index + 2);
                index += 2;
                continue;
            }
            if (ch.charCodeAt(0) === 96 && source.charCodeAt(index - 1) !== 96) {
                const code = inlineCodeAt(source, index, inlineLink?.labelEnd ?? source.length);
                if (code) {
                    inlineSpans.push({ start: index, end: code.end });
                    pushLiteral(code.bodyStart, code.bodyEnd);
                    index = code.end;
                    continue;
                }
            }
        }

        // HTML comments: <!-- ... -->
        if (ch === '<' && source.startsWith('<!--', index)) {
            const commentEnd = source.indexOf('-->', index + 4);
            index = commentEnd < 0 ? source.length : commentEnd + 3;
            continue;
        }

        // HTML tags (including <style>/<script> blocks)
        if (ch === '<') {
            const tag = tagAt(source, index);
            if (tag) {
                const raw = !tag.closing && (tag.name === 'style' || tag.name === 'script');
                if (HTML_CODE_TAGS.has(tag.name)) {
                    if (!tag.closing) htmlCode.push(tag.name);
                    else {
                        const open = htmlCode.lastIndexOf(tag.name);
                        if (open !== -1) htmlCode.length = open;
                    }
                }
                if (PARAGRAPH_TAGS.has(tag.name)) {
                    if (!tag.closing) openParagraphs.push({ name: tag.name, start: tag.end });
                    else {
                        const open = openParagraphs.findLastIndex(({ name }) => name === tag.name);
                        if (open !== -1) {
                            paragraphs.push({ start: openParagraphs[open].start, end: tag.end });
                            openParagraphs.length = open;
                        }
                    }
                }
                index = raw ? skipRawElement(source, tag) : tag.end;
                if (raw) pushChar(' ', index, index);
                else if (tag.name === 'br' || tag.name === 'hr' || BLOCK_CLOSING_TAGS.has(tag.name)) {
                    pushChar('\n', index, index);
                }
                continue;
            }
        }

        // Image slot placeholders: [image:slot-...]
        if (ch === '[' && htmlCode.length === 0) {
            slot.lastIndex = index;
            if (slot.test(source)) {
                index = slot.lastIndex;
                pushChar(' ', index, index);
                continue;
            }
            if (!inlineLink) {
                inlineLink = inlineMarkdownLinkAt(source, index);
                if (inlineLink) {
                    inlineSpans.push({ start: index, end: inlineLink.end });
                    index += 1; // The label is visible; its opening bracket and destination are not.
                    continue;
                }
            }
        }

        // Line-leading markdown blockquote / heading prefixes
        if (htmlCode.length === 0 && (index === 0 || source[index - 1] === '\n')) {
            const prefixMatch = /^ {0,3}(?:(?:>[ \t]?)+|#{1,6}[ \t]+)/.exec(source.slice(index));
            if (prefixMatch) {
                index += prefixMatch[0].length;
                continue;
            }
        }

        // Simple inline markdown emphasis delimiters.
        if (htmlCode.length === 0 && (ch === '*' || ch === '_' || ch === '~')) {
            const next = source[index + 1];
            if ((ch === '*' && next === '*') || (ch === '_' && next === '_') || (ch === '~' && next === '~')) {
                index += 2;
                continue;
            }
            if (ch === '*'
                || (ch === '_' && (!/[\p{L}\p{N}]/u.test(source[index - 1] ?? '') || !/[\p{L}\p{N}]/u.test(next ?? '')))) {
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

    if (lastWasSpace) {
        visChars.pop();
        srcMap.pop();
    }

    return { vis: visChars.join(''), srcMap, paragraphs, inlineSpans };
}

const SEARCH_SPACE = /[\s\u200B\uFEFF]/g;

function buildCompactTextWithIndex(text) {
    const chars = [];
    const indexMap = [];
    for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        if (/[\s\u200B\uFEFF]/.test(ch)) continue;
        chars.push(ch);
        indexMap.push(i);
    }
    return { compact: chars.join(''), indexMap };
}

function scoreContextMatch(vis, matchStart, matchEnd, ctxBefore, ctxAfter) {
    let score = 0;
    const before = ctxBefore.replace(SEARCH_SPACE, '');
    if (before) {
        const windowBefore = vis.slice(Math.max(0, matchStart - before.length), matchStart);
        let matched = 0;
        const maxLen = Math.min(before.length, windowBefore.length);
        while (matched < maxLen && before[before.length - 1 - matched] === windowBefore[windowBefore.length - 1 - matched]) {
            matched += 1;
        }
        score += matched * 2;
    }

    const after = ctxAfter.replace(SEARCH_SPACE, '');
    if (after) {
        const windowAfter = vis.slice(matchEnd, matchEnd + after.length);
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
    // Range.toString() and the raw projection differ at paragraph breaks.
    // Use the same compact coordinates for the match and its two anchors.
    const { compact, indexMap } = buildCompactTextWithIndex(vis);
    const candidates = [];
    let from = 0;
    while (from <= compact.length - needle.length) {
        const pos = compact.indexOf(needle, from);
        if (pos < 0) break;
        candidates.push({ start: pos, end: pos + needle.length });
        from = pos + 1;
    }
    let best = null;
    let bestScore = -1;
    for (const candidate of candidates) {
        const score = scoreContextMatch(compact, candidate.start, candidate.end, contextBefore, contextAfter);
        if (score > bestScore) {
            best = candidate;
            bestScore = score;
        } else if (score === bestScore) best = null;
    }
    return best && { start: indexMap[best.start], end: indexMap[best.end - 1] + 1 };
}

// Advance from selection end to the end of the enclosing paragraph/line in cleanSource.
// Stops at '\n', <br>, <hr>, or a closing block tag (such as </p>), never crossing into
// a following sibling block on the same line (e.g. `</p><p>`).
function advanceToParagraphEnd(cleanSource, startOffset, excluded, inlineSpans) {
    let cursor = Math.min(Math.max(0, startOffset), cleanSource.length);
    let spanIndex = 0;

    while (cursor < cleanSource.length) {
        // Consume source syntax as a unit, even if the selection ends inside the label.
        while (inlineSpans[spanIndex]?.end <= cursor) spanIndex++;
        const span = inlineSpans[spanIndex];
        if (span && span.start <= cursor) {
            cursor = span.end;
            continue;
        }
        const range = excluded.find(([start, end]) => start <= cursor && cursor < end);
        if (range) {
            cursor = range[1];
            continue;
        }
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
            const tag = tagAt(cleanSource, cursor);
            if (tag) {
                if (tag.name === 'br' || tag.name === 'hr') return tag.end;
                if (BLOCK_CLOSING_TAGS.has(tag.name)) {
                    return tag.closing ? tag.end : cursor;
                }
                cursor = !tag.closing && (tag.name === 'style' || tag.name === 'script')
                    ? skipRawElement(cleanSource, tag) : tag.end;
                continue;
            }
        }
        cursor += 1;
    }

    return cleanSource.length;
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

export function resolveSelectionInSource(sourceText, selection, filterRules) {
    const selectionText = String(selection.selectionText ?? '');
    const needle = selectionText.replace(SEARCH_SPACE, '');
    if (needle.length < MIN_SELECTION_LENGTH) return { reason: 'empty' };

    const rawSource = String(sourceText ?? '');
    const cleanSource = normalizeMessageSceneSourceText(rawSource);
    const excluded = collectFilterRuleRanges(cleanSource, filterRules);
    const { vis, srcMap, paragraphs, inlineSpans } = scanVisibleProjection(cleanSource);
    if (!vis) return { reason: 'empty' };

    // Text-only callers of the public facade predate DOM snapshots. Never
    // retry a failed positional mapping by searching for the displayed words.
    const positioned = 'displayText' in selection || 'selectionStart' in selection || 'selectionEnd' in selection;
    const intersectsFilter = (start, end) => excluded.some(([from, to]) => from < end && start < to);
    const protectedGap = (before, after) => intersectsFilter(srcMap[before]?.[1] ?? 0, srcMap[after]?.[0] ?? cleanSource.length);
    const match = positioned ? mapDisplayedSelection(vis, { ...selection, selectionText }, protectedGap)
        : findBestVisibleMatch(vis, needle, selection.contextBefore ?? '', selection.contextAfter ?? '');
    if (!match) return { reason: 'notFound' };
    if (match.reason) return match;

    const selectionStart = srcMap[match.start][0];
    const selectionEnd = srcMap[match.end - 1][1];
    if (intersectsFilter(selectionStart, selectionEnd)) return { reason: 'protected' };
    // Keep the selected prompt unchanged. Only the placement may advance
    // to a later paragraph if a quotation continues across a line break.
    const paragraphAt = offset => paragraphs.find(({ start, end }) => start <= offset && offset < end)?.end
        ?? advanceToParagraphEnd(cleanSource, offset, excluded, inlineSpans);
    let paragraphEnd = paragraphAt(selectionEnd);
    const quotes = quotationSpans(vis, i => intersectsFilter(...srcMap[i]));
    for (const quote of quotes) {
        const start = srcMap[quote.start][0], end = srcMap[quote.end - 1][1];
        if (start >= paragraphEnd) break;
        if (end <= paragraphEnd) continue;
        if (intersectsFilter(start, end)) return { reason: 'protected' };
        paragraphEnd = paragraphAt(end);
    }
    const insertOffset = advancePastTrailingParagraphSlots(rawSource, paragraphEnd);
    if (excluded.some(([start, end]) => start < insertOffset && paragraphEnd < end)) return { reason: 'protected' };

    return { cleanSource, insertOffset };
}

export function locateSelectionInSource(sourceText, selection, filterRules) {
    const result = resolveSelectionInSource(sourceText, selection, filterRules);
    return result.reason ? null : result;
}
