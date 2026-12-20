import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { COPY, playerErrorText } from '../ui/copy.js';
import { showCheck, showDiagnostics } from '../ui/result.js';
import { equipmentExample } from '../definition/example.js';
import { compileDefinition } from '../definition/compile.js';
import { checkOpenings } from '../engine/settle.js';
import type { Diagnostic } from '../types.js';

test('basic checks distinguish initialization from gameplay and show the broken source location', async t => {
    const { document } = parseHTML('<html><body></body></html>');
    const previous = globalThis.document; globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const root = document.createElement('section');
    const result = await checkOpenings(compileDefinition(equipmentExample()));
    assert.ok(result.ok);
    showCheck(root, result);
    assert.match(root.textContent!, /规则基础检查通过.*函数和扩展脚本语法.*各开场.*未试算具体玩法.*未在酒馆试玩/s);
    assert.deepEqual(JSON.parse(root.querySelector('pre')!.textContent!), result.state);
    showCheck(root, { ok: false, diagnostics: [{ code: 'function-syntax', path: 'variables/functions/dispatch.js',
        functionId: 'dispatch', line: 93, column: 24, message: 'Unexpected token' }] });
    assert.doesNotMatch(root.textContent!, /检查通过/);
    assert.match(root.querySelectorAll('p')[1].textContent!, /variables\/functions\/dispatch\.js.*第 93 行第 24 列.*Unexpected token/);
    showCheck(root, { ok: false, diagnostics: [{ code: 'function-shape', path: 'variables/functions/dispatch.js', line: 4, column: 2 }] });
    assert.match(root.querySelectorAll('p')[1].textContent!, /同步.*variables\/functions\/dispatch\.js.*第 4 行第 2 列/);
    showCheck(root, { ok: false, diagnostics: [{ code: 'function-syntax', engine: 'QuickJS', path: 'variables/functions/dispatch.js',
        line: 1, column: 15, message: "expecting ';'" }] });
    assert.match(root.querySelectorAll('p')[1].textContent!, /QuickJS.*variables\/functions\/dispatch\.js.*第 1 行第 15 列.*expecting/);
});

// Model failures must keep the provider's reason/status without inventing a cause;
// an HTTP status alone must never turn a save/script failure into an API error.
test('model failure presentation keeps provider details and distinguishes configuration from local failures', () => {
    const causes: Diagnostic[] = [
        { code: 'AGENT_REQUEST_FAILED', message: 'Connection error.' },
        { code: 'invalid_api_key', status: 401, message: 'Invalid API key' },
        { code: 'AGENT_PROVIDER_ERROR', status: 429, message: 'quota exhausted' },
        { code: 'constraint', status: 503, message: 'upstream unavailable' },
        { code: 'execution', message: 'Failed to fetch' },
        { code: 'constructor', status: 500, message: 'vendor-specific code' },
        { code: 'insufficient_quota', status: 429 },
        { code: 'AGENT_NOT_CONFIGURED' },
        { code: 'AGENT_DELEGATE_NOT_CONFIGURED' },
        { code: 'AGENT_LOGISTICS_NOT_CONFIGURED' },
        { code: 'AGENT_DISABLED' },
        { code: 'AGENT_RESPONSE_REFUSED' },
    ];
    for (const cause of causes) {
        const text = playerErrorText({ code: 'model-request', cause });
        if (cause.code !== 'execution') {assert.ok(text.includes(cause.code));}
        if (cause.message) {assert.ok(text.includes(cause.message));}
        if (typeof cause.status === 'number') {assert.ok(text.includes(COPY.providerStatus(cause.status)));}
        assert.notEqual(text, COPY.technicalFailure);
    }
    assert.equal(playerErrorText({ code: 'model-request', cause: { status: 429 } }), COPY.providerStatus(429));
    const message = 'line one\n  line two';
    assert.equal(playerErrorText({ code: 'model-delivery-unknown', cause: { message } }), message);
    assert.equal(playerErrorText({ code: 'save-unconfirmed', status: 500 }), COPY.errors['save-unconfirmed']);
    assert.equal(playerErrorText({ code: 'local-script-failure', status: 401, message: 'private script detail' }), COPY.technicalFailure);
});

// Provider content is untrusted text, not markup. Exercise the real player
// renderer rather than only the formatter (an error must not execute HTML).
test('player result renders provider diagnostics as text without author-only details', t => {
    const { document } = parseHTML('<html><body></body></html>');
    const previous = globalThis.document; globalThis.document = document;
    t.after(() => { globalThis.document = previous; });
    const root = document.createElement('section');
    const message = '<img src=x onerror="alert(1)"> rejected';
    showDiagnostics(root, [{ code: 'model-request', cause: { code: 'vendor_error', status: 502, message } }]);
    assert.ok(root.textContent!.includes(message));
    assert.ok(root.textContent!.includes(COPY.providerStatus(502)));
    assert.equal(root.querySelector('img'), null);
    assert.equal(root.querySelector('pre'), null);
});
