import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { Buffer } from 'node:buffer';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { parse } from 'acorn';

// Run the production host entry; SillyTavern and unrelated assistant imports are inert stubs.
async function loadSetEditorContext() {
    const hostPath = fileURLToPath(new URL('../assistant.js', import.meta.url));
    const code = await readFile(hostPath, 'utf8');
    const real = new Set(['../../shared/common/async-errors.js']);
    const imports = new Map(parse(code, { ecmaVersion: 'latest', sourceType: 'module' }).body
        .filter(node => node.type === 'ImportDeclaration').map(node => [node.source.value, node.specifiers]));
    const inert = 'const inert = new Proxy(function () {}, { get: (_, key) => key === Symbol.toPrimitive ? () => "" : key === "then" ? undefined : inert, apply: () => inert, construct: () => inert });';
    const output = await build({
        stdin: { contents: `${code}\nexport { setAssistantEditorContext };`, sourcefile: hostPath, resolveDir: path.dirname(hostPath) },
        bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent',
        plugins: [{ name: 'editor-context-host-test', setup(builder) {
            builder.onResolve({ filter: /.*/ }, args => real.has(args.path)
                ? { path: pathToFileURL(path.resolve(path.dirname(hostPath), args.path)).href, external: true }
                : { path: args.path, namespace: 'host-stub' });
            builder.onLoad({ filter: /.*/, namespace: 'host-stub' }, args => ({
                contents: [inert, ...(imports.get(args.path) || []).map(item => item.type === 'ImportSpecifier'
                    ? `export const ${item.imported.name} = inert;` : item.type === 'ImportDefaultSpecifier' ? 'export default inert;' : '')].join('\n'),
            }));
        } }],
    });
    // eslint-disable-next-line no-unsanitized/method -- Compiled local production code, no user input.
    const host = await import(`data:text/javascript;base64,${Buffer.from(output.outputFiles[0].text).toString('base64')}`);
    return host.setAssistantEditorContext;
}

// A page handoff (setEditorContext) carries whitespace-sensitive code; the host keeps it verbatim.
test('a page handoff keeps the selected text verbatim and bounds only its length', async () => {
    const setEditorContext = await loadSetEditorContext();
    const selectionText = '\t  if x:\n    run("a  b")\n';
    assert.equal(setEditorContext({ selectionText }).selectionText, selectionText);
    assert.equal(setEditorContext({ selectionText: ' \n\t' }), null);
    const long = `  ${'x'.repeat(1300)}`;
    assert.equal(setEditorContext({ selectionText: long }).selectionText, `${long.slice(0, 1200)}...`);
});
