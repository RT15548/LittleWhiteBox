import { digest } from '../definition/digest.js';

const problems = ['invalid-escape', 'control-character', 'unclosed-string', 'unclosed-object', 'unclosed-array',
    'trailing-comma', 'expected-key', 'expected-colon', 'expected-comma', 'expected-value', 'wrong-close',
    'invalid-number', 'invalid-literal', 'trailing-data'] as const;
type Problem = typeof problems[number];
export interface JsonSyntax {
    field: 'arguments' | 'input_json';
    kind: Problem;
    offset: number;
    line: number;
    column: number;
    snippet: string;
    repeat?: { request: number; match: 'identical' | 'same-position' | 'same-kind' };
}

// JSON.parse is the only decoder. On rejection, locate the first syntax fault
// independently of browser-specific exception wording. No value is constructed.
function locate(text: string) {
    let at = 0;
    const fault = (kind: Problem, offset = at) => ({ kind, offset });
    const space = () => {while (at < text.length && /[ \t\r\n]/.test(text[at])) {at++;}};
    function quoted() {
        at++;
        while (at < text.length) {
            const char = text[at];
            if (char === '"') {at++; return;}
            if (char < ' ') {return fault('control-character');}
            if (char === '\\') {
                at++;
                if (text[at] === 'u') {
                    for (let i = 0; i < 4; i++) {
                        at++;
                        if (at === text.length || !/[0-9a-f]/i.test(text[at])) {return fault('invalid-escape');}
                    }
                } else if (at === text.length || !'"\\/bfnrt'.includes(text[at])) {return fault('invalid-escape');}
            }
            at++;
        }
        return fault('unclosed-string');
    }
    const ends: string[] = [];
    const number = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
    let afterValue = false;
    while (true) {
        space();
        const close = ends.at(-1);
        if (afterValue) {
            if (!close) {return at < text.length ? fault('trailing-data') : undefined;}
            if (text[at] === close) {ends.pop(); at++; continue;}
            if (text[at] === '}' || text[at] === ']') {return fault('wrong-close');}
            if (at < text.length && text[at] !== ',') {return fault('expected-comma');}
            if (text[at] === ',') {
                const comma = at++;
                space();
                if (text[at] === close) {return fault('trailing-comma', comma);}
            }
        }
        if (close && at === text.length) {return fault(close === '}' ? 'unclosed-object' : 'unclosed-array');}
        if (close === '}') {
            if (text[at] !== '"') {return fault('expected-key');}
            const error = quoted();
            if (error) {return error;}
            space();
            if (text[at] !== ':') {return fault('expected-colon');}
            at++;
            space();
        }
        const char = text[at];
        afterValue = true;
        if (char === '{' || char === '[') {
            const end = char === '{' ? '}' : ']';
            at++;
            space();
            if (text[at] === end) {at++;}
            else {ends.push(end); afterValue = false;}
        } else if (char === '"') {
            const error = quoted();
            if (error) {return error;}
        } else if (char === '-' || /\d/.test(char)) {
            number.lastIndex = at;
            if (!number.test(text)) {return fault('invalid-number');}
            at = number.lastIndex;
            if (at < text.length && /[.eE\d]/.test(text[at])) {return fault('invalid-number');}
        } else {
            const literal = char === 't' ? 'true' : char === 'f' ? 'false' : char === 'n' ? 'null' : undefined;
            if (!literal) {return fault('expected-value');}
            for (const expected of literal) {
                if (text[at] !== expected) {return fault('invalid-literal');}
                at++;
            }
        }
    }
}

const radius = 48;
const mask = (text: string) => text.replace(/[^{}[\]",:\\ \t\r\n]/g, '·');

// Files can come from another author. A snippet must already be masked.
export function validSyntax(value: JsonSyntax) {
    if (!value || !problems.includes(value.kind) || !['arguments', 'input_json'].includes(value.field)
        || Object.keys(value).some(key => !['field', 'kind', 'offset', 'line', 'column', 'snippet', 'repeat'].includes(key))
        || !Number.isSafeInteger(value.offset) || value.offset < 0
        || !Number.isSafeInteger(value.line) || value.line < 1 || !Number.isSafeInteger(value.column) || value.column < 1
        || typeof value.snippet !== 'string' || value.snippet.length > radius * 2 + 1) {return false;}
    const parts = value.snippet.split('▏');
    const repeat = value.repeat;
    return parts.length === 2 && parts.every(piece => piece.length <= radius && mask(piece) === piece)
        && (repeat === undefined || !!repeat && Object.keys(repeat).length === 2 && Number.isSafeInteger(repeat.request) && repeat.request > 0
            && ['identical', 'same-position', 'same-kind'].includes(repeat.match));
}

// Only structural punctuation survives. Offsets refer to the failing layer
// (decoded input_json for a nested call), in UTF-16 units as used by JS.
export function createSyntaxHistory() {
    const previous: { request: number; syntax: JsonSyntax; hash: string }[] = [];
    return (text: string, field: JsonSyntax['field'], request: number): JsonSyntax | undefined => {
        const point = locate(text);
        if (!point) {return;}
        const { kind, offset } = point;
        let line = 1, start = 0;
        for (let i = 0; i < offset; i++) {
            if (text[i] === '\r' || text[i] === '\n') {
                if (text[i] === '\r' && text[i + 1] === '\n') {i++;}
                line++; start = i + 1;
            }
        }
        const snippet = mask(text.slice(Math.max(0, offset - radius), offset)) + '▏' + mask(text.slice(offset, offset + radius));
        const syntax: JsonSyntax = { field, kind, offset, line, column: offset - start + 1, snippet };
        const hash = digest(text);
        const related = previous.filter(item => item.syntax.field === field && item.syntax.kind === kind);
        const prior = related.find(item => item.hash === hash) ?? related.find(item => item.syntax.offset === offset) ?? related.at(-1);
        if (prior) {
            const match = prior.hash === hash ? 'identical' : prior.syntax.offset === offset ? 'same-position' : 'same-kind';
            syntax.repeat = { request: prior.request, match };
        }
        previous.push({ request, syntax, hash });
        return syntax;
    };
}
