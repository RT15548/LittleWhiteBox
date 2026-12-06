import { getLineInfo, parse } from 'acorn';

export function checkJavaScriptSyntax(source, mode = 'script') {
    if (typeof source !== 'string') throw new TypeError('Expected JavaScript source text.');
    if (!['script', 'module', 'body'].includes(mode)) throw new TypeError('Expected mode: script, module or body.');
    try {
        if (mode === 'body') parseScriptBody(source);
        else parse(source, { ecmaVersion: 'latest', sourceType: mode });
        return { ok: true };
    } catch (error) {
        if (!(error instanceof SyntaxError)) throw error;
        if (!error.loc) return { ok: false, message: error.message };
        const { line, column } = error.loc;
        return { ok: false, message: error.message.replace(/\s*\(\d+:\d+\)$/, ''), line, column: column + 1 };
    }
}

export function parseScriptBody(code) {
    const prefix = '"use strict"; async function __xb__() {\n';
    const source = prefix + code + '\n}', tokens = [];
    let ast;
    try { ast = parse(source, { ecmaVersion: 'latest', sourceType: 'script', onToken: tokens }); }
    catch (error) {
        if (error.loc) {
            error.pos = Math.max(0, Math.min(code.length, error.pos - prefix.length));
            error.loc = getLineInfo(code, error.pos);
            error.message = error.message.replace(/\(\d+:\d+\)$/, `(${error.loc.line}:${error.loc.column})`);
        }
        throw error;
    }
    const fn = ast.body[1];
    if (ast.body.length !== 2 || fn.end !== source.length) throw new SyntaxError('Invalid JavaScript function body');
    return { body: fn.body, offset: prefix.length, tokens };
}

export function childNodes(node) {
    return Object.values(node).flatMap(value => Array.isArray(value) ? value : [value])
        .filter(value => value && typeof value === 'object' && typeof value.type === 'string');
}
