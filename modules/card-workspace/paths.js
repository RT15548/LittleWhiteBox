import { COPY } from './copy.js';
import { isCheckPath, privateFileKind } from './project-paths.js';
export const CARD_ROOT = 'local/cards/';
export const rootFor = avatar => `${CARD_ROOT}${encodeURIComponent(avatar)}/`;

export function checkLocation(path) {
    if (!path.startsWith(CARD_ROOT)) return null;
    const start = path.indexOf('/', CARD_ROOT.length) + 1;
    const relative = path.slice(start);
    return isCheckPath(relative) ? { root: path.slice(0, start), relative } : null;
}

// Activity labels receive readable paths, while the editor stores encoded
// avatar names. The relative path of a private file is identical in both.
export function isPrivateCardPath(path) {
    if (typeof path !== 'string' || !path.startsWith(CARD_ROOT)) return false;
    const end = path.indexOf('/', CARD_ROOT.length);
    return end > CARD_ROOT.length && !!privateFileKind(path.slice(end + 1));
}

function mapCardSegments(path, transform) {
    const segments = path.split('/');
    if (!path.startsWith(CARD_ROOT)) return segments;
    // Only these components are URI-encoded by the card projection. Other
    // workspace names (including authored files inside a card) are literal.
    const encodedIndices = [2];
    if (['world_book', 'regex', 'tasks'].includes(segments[3])) encodedIndices.push(4);
    if (segments[3] === 'world_book' && segments.length === 6) encodedIndices.push(5);
    for (const index of encodedIndices) {
        if (!segments[index]) continue;
        segments[index] = transform(segments[index]);
    }
    return segments;
}

function decodeName(segment) {
    try {
        return decodeURIComponent(segment);
    } catch (error) {
        if (!(error instanceof URIError)) throw error;
        // A manually created, non-URI name must still be displayable.
        return segment;
    }
}

const encodeSegment = text => encodeURIComponent(text).replace(/\.\./g, '%2E%2E');
// "%!" cannot begin an encoded card name. It quotes a literal imported
// segment that would otherwise resolve to a different stored file.
const LITERAL = '%!';

export function hasLiteralCardSegments(publicPath) {
    return publicPath.startsWith(CARD_ROOT) && publicPath.includes('/' + LITERAL);
}

export function decodeCardKey(segment) {
    const name = decodeName(segment);
    return encodeURIComponent(name) === segment ? name : null;
}

// Public paths keep Unicode and spaces readable, but preserve separators and
// literal percent signs as escapes so that distinct names remain distinct.
export function readableCardWorkspacePath(path) {
    return mapCardSegments(path, segment => {
        const name = decodeName(segment);
        if (encodeSegment(name) !== segment) return LITERAL + segment;
        return name.replace(/[%/\\\x00-\x1f\x7f]/g, character => encodeURIComponent(character)).replace(/\.\./g, '%2E%2E');
    }).join('/');
}

// Existing fully encoded paths obey this same grammar; no aliases or migration.
export function storedCardWorkspacePath(path) {
    return mapCardSegments(path, segment => segment.startsWith(LITERAL) ? segment.slice(LITERAL.length)
        : encodeSegment(decodeURIComponent(segment))).join('/');
}

export function readableCardWorkspaceRelativePath(path, relativePath) {
    if (!path.endsWith(relativePath)) return relativePath;
    const prefix = path.slice(0, path.length - relativePath.length);
    return readableCardWorkspacePath(path).slice(readableCardWorkspacePath(prefix).length);
}

export function displayCardWorkspacePath(path) {
    return mapCardSegments(path, decodeName).join('/');
}

export function displayCardWorkspaceName(path, fallback) {
    if (path.replace(/\/$/, '') === 'local/cards') return COPY.folders.cards;
    if (!path.startsWith(CARD_ROOT)) return fallback;
    const segments = mapCardSegments(path.replace(/\/$/, ''), decodeName);
    const name = segments.at(-1);
    if (segments[3] === 'variables' && segments.length <= 5) return COPY.variableFiles[name] || name;
    if (segments.length === 4) return COPY.folders[name] || COPY.fields[name] || name;
    if (segments[3] === 'message' && /^\d+\.md$/.test(name)) return COPY.greeting(Number(name.slice(0, -3)));
    if (['regex', 'tasks', 'world_book'].includes(segments[3]) && name.endsWith('.md')) return name.slice(0, -3);
    return name;
}
