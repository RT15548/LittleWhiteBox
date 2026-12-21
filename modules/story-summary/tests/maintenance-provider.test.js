import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// 协议错配：维护和总结助手必须使用选中的 Vertex 连接，直连不能误拦，中转缺地址不能发出请求。
test('memory setup resolves Vertex direct endpoints and still requires a relay URL', async t => {
    const hooks = registerHooks({
        resolve(specifier, context, next) {
            // A standalone checkout has no host script, so Node would fail before the load hook.
            if (specifier === '../../../../../../../script.js') {
                return { url: 'data:text/javascript,export const getRequestHeaders = () => ({});', shortCircuit: true };
            }
            return next(specifier, context);
        },
        load(url, context, next) {
            if (url.endsWith('/agent-core/settings-repository.js')) return { format: 'module', shortCircuit: true,
                source: 'const settings = {}; export const loadSharedAgentSettings = async () => settings;' };
            return next(url, context);
        },
    });
    t.after(() => hooks.deregister());
    const { loadSharedAgentSettings } = await import('../../agent-core/settings-repository.js');
    const settings = await loadSharedAgentSettings();
    const { createSharedMemoryAgent } = await import('../maintenance/runner.js');
    const preset = { provider: 'google-vertex', model: 'gemini-2.5-flash', baseUrl: '', apiKey: '',
        vertex: { authMode: 'service-account', location: 'global', serviceAccountJson: JSON.stringify({
            type: 'service_account', project_id: 'demo-project', client_email: 'demo@demo-project.iam.gserviceaccount.com',
            private_key: '-----BEGIN PRIVATE KEY-----fixture',
        }) } };
    Object.assign(settings, { currentPresetName: 'main', logisticsPresetName: 'memory',
        executionApis: { 'story-summary': 'logistics' }, presets: { main: { model: 'other' }, memory: preset } });
    async function requestUrl() {
        const { adapter } = await createSharedMemoryAgent();
        return adapter.inspectRequest({ messages: [{ role: 'user', content: 'test' }], tools: [] }).request.url;
    }
    const model = 'publishers/google/models/gemini-2.5-flash:generateContent';
    assert.equal(await requestUrl(), `https://aiplatform.googleapis.com/v1/projects/demo-project/locations/global/${model}`);
    preset.vertex = { authMode: 'api-key' };
    preset.apiKey = 'test-key';
    assert.equal(await requestUrl(), `https://aiplatform.googleapis.com/v1/${model}`);
    preset.vertex = { authMode: 'relay' };
    await assert.rejects(requestUrl());
    preset.baseUrl = 'https://relay.invalid';
    assert.equal(await requestUrl(), 'https://relay.invalid/v1beta/models/gemini-2.5-flash:generateContent');
});
