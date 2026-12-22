import { modelRows, parseDialogue, projectDialogue } from './dialogue.js';
import { buildMessages } from './prompts.js';
import { focusPoints } from './focus.js';
import { createPlan } from './marks.js';

export const MAX_COMPLETIONS = 2;

export const DEFAULT_MAX_TOKENS = 20000;
export const DEFAULT_RETRIES = 0;
export const newConnection = () => ({
    name: '配音助手', provider: 'openai-compatible', baseUrl: '', apiKey: '', model: '',
    temperature: 0.3, maxTokens: DEFAULT_MAX_TOKENS,
});
export const selectedConnection = settings => settings.apiPresets?.[settings.apiIndex ?? 0] ?? newConnection();
const clamp = (value, low, high, fallback) => Number.isFinite(value) ? Math.min(high, Math.max(low, Math.round(value))) : fallback;

export async function sharedLibrary() {
    const { loadSharedAgentSettings } = await import('../../../agent-core/settings-repository.js');
    return loadSharedAgentSettings();
}

async function resolveConnection(settings, listing = false) {
    const { resolveActiveProviderConfig } = await import('../../../agent-core/provider-resolution.js');
    const preset = selectedConnection(settings);
    let config;
    if (preset.provider === 'shared') {
        const shared = await sharedLibrary();
        if (!Object.hasOwn(shared.presets, preset.sharedName)) throw new Error('请重新选择共享 Agent 预设。');
        config = resolveActiveProviderConfig(shared, { presetName: preset.sharedName });
    } else {
        if (preset.baseUrl.trim() || preset.provider === 'openai-compatible') {
            let url;
            try { url = new URL(preset.baseUrl.trim()); } catch { throw new Error('请在场景 Agent 中填写完整的 API 地址。'); }
            if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
                throw new Error('请输入 HTTP 或 HTTPS 接口根地址，密钥请填在单独的输入框中。');
            }
        }
        config = resolveActiveProviderConfig({
            presets: { tts: { ...preset, baseUrl: preset.baseUrl.trim(), model: preset.model.trim(),
                maxTokens: preset.maxTokens ?? DEFAULT_MAX_TOKENS } },
            currentPresetName: 'tts',
        });
    }
    if (!listing && !config.model.trim()) throw new Error('请先在场景 Agent 中选择模型并保存。');
    return { ...config, timeoutMs: clamp(settings.timeout, 5, 300, 90) * 1000, toolMode: 'native' };
}

function briefError(error, status) {
    if (status === 401 || status === 403) return '认证失败，请核对 Agent 密钥和接口权限。';
    if (status === 400) return '请求被拒绝，请检查接口地址、模型和预设参数。';
    if (status === 404) return '未找到接口，请检查地址中的版本路径和模型名。';
    if (status === 429) return '请求过于频繁或额度不足。';
    if (status >= 500) return '模型服务暂时不可用。';
    if (error?.code === 'AGENT_RESPONSE_REFUSED') return '模型拒绝了本次请求。';
    if (error?.name === 'TimeoutError') return '等待场景 Agent 超时。';
    if (/csrf/i.test(error?.message)) return '酒馆登录已过期，请刷新页面。';
    return '请检查连接方式、模型及服务可用性。直连受限时可改用酒馆通道。';
}

function requestFailure(error) {
    const status = Number(error?.status) || Number(/(?:HTTP\s*|失败：)(\d{3})/i.exec(error?.message)?.[1]);
    return Object.assign(new Error((status ? `HTTP ${status} · ` : '') + briefError(error, status)), {
        retryable: error?.code !== 'AGENT_RESPONSE_REFUSED' && (!status || status >= 500 || [408, 429].includes(status)),
    });
}

export async function fetchModels(settings, signal) {
    const { pullModelsForProvider } = await import('../../../agent-core/model-list.js');
    const config = await resolveConnection(settings, true);
    const timeout = AbortSignal.timeout(30000);
    try {
        signal.throwIfAborted();
        const models = await pullModelsForProvider(config, { signal: AbortSignal.any([signal, timeout]) });
        if (!models.length) throw new Error('empty');
        return models;
    } catch (error) {
        signal.throwIfAborted();
        throw requestFailure(timeout.reason ?? error);
    }
}

// Session-only diagnostics. Keep the messages, never the SDK inspection object
// (it may include a URL, transport headers, or host credentials).
const recent = [];
const listeners = new Set();
export const recentRequests = () => recent.slice();
export function observeRequests(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
export function clearRequests() {
    recent.length = 0;
    for (const listener of listeners) listener();
}
function publish(record) {
    recent.unshift(record);
    if (recent.length > 10) recent.pop();
    for (const listener of listeners) listener();
}
function redact(value, key) {
    const text = String(value ?? '');
    return (key ? text.replaceAll(key, '[已隐藏]') : text).slice(0, 60000);
}

function wait(ms, signal) {
    return new Promise((resolve, reject) => {
        signal?.throwIfAborted();
        const abort = () => { clearTimeout(timer); reject(signal.reason); };
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            resolve();
        }, ms);
        signal?.addEventListener('abort', abort, { once: true });
    });
}

async function request(adapter, config, messages, signal) {
    const timeout = AbortSignal.timeout(config.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let result;
    try {
        combined.throwIfAborted();
        result = await adapter.chat({
            messages, temperature: config.temperature, maxTokens: config.maxTokens,
            signal: combined, tools: [],
        });
        combined.throwIfAborted();
    } catch (error) {
        signal?.throwIfAborted();
        throw requestFailure(timeout.reason ?? error);
    }
    if (result.truncated) throw Object.assign(new Error('模型返回被截断，请提高最大输出 Token。'), { retryable: false });
    return result.text || '';
}

export async function extractDialogue(options) {
    const { source, signal, skipRanges, target } = options;
    signal?.throwIfAborted();
    const project = projectDialogue(source, skipRanges, options.characters);
    const lines = project.lines;
    const native = target ? [] : project.native;
    if (!lines.length && !target) return native;
    let segments;
    try {
        segments = await requestLines(lines, options);
    } catch (error) {
        signal?.throwIfAborted();
        if (!native.length || error.name === 'AbortError') throw error;
        // A disconnected Agent must not suppress user-authored native lines.
        segments = lines.map(line => ({
            type: '话语', invalid: error.message, retryLine: line.line, text: '',
            start: line.offsets[0], end: line.offsets.at(-1) + 1,
        }));
        options.onIssues?.(segments);
    }
    return [...native, ...segments].sort((a, b) => a.start - b.start);
}

async function requestLines(lines, options) {
    const { settings = {}, signal, target } = options;
    const points = focusPoints(lines, target);
    const plan = createPlan(lines, points, target);
    const config = await resolveConnection(settings);
    const { createAgentAdapter } = await import('../../../agent-core/provider-config.js');
    const adapter = createAgentAdapter(config);
    const record = {
        at: Date.now(), model: config.model, preset: selectedConnection(settings).name,
        focus: plan.required.length, attempts: [],
    };
    let missing = target && plan.required.length
        ? plan.required.map(p => ({ id: p.id, reason: '补充这处批注' })) : undefined;
    let segments, names, issues;
    async function ask(messages, retries) {
        for (let attempt = 0; ; attempt++) {
            signal?.throwIfAborted();
            const turn = {};
            const payload = redact(JSON.stringify(messages, null, 2), config.apiKey);
            if (!record.attempts.length) record.request = payload;
            else if (missing) turn.request = payload;
            record.attempts.push(turn);
            try {
                const raw = await request(adapter, config, messages, signal);
                turn.outputChars = raw.length;
                turn.response = redact(raw, config.apiKey);
                const result = modelRows(raw);
                turn.rejected = plan.accept(result, missing);
                return turn;
            } catch (error) {
                signal?.throwIfAborted();
                turn.error = error.message;
                if (attempt >= retries || error.retryable === false) throw error;
                await wait(500 * (2 ** attempt), signal);
            }
        }
    }
    try {
        for (let round = 0; ; round++) {
            const messages = buildMessages(lines, { ...options, points, missing });
            let turn;
            try {
                turn = await ask(messages, round ? 0 : clamp(settings.retries, 0, 3, DEFAULT_RETRIES));
            } catch (error) {
                signal?.throwIfAborted();
                if (!segments || error.name === 'AbortError') throw error;
                for (const row of issues) row.invalid += ' · ' + error.message;
                break;
            }
            signal?.throwIfAborted();
            names = undefined;
            segments = parseDialogue(null, lines, {
                ...options, plan: plan.render(), recover: true, onIssues: undefined, onNames: entries => { names = entries; },
            });
            issues = segments.filter(row => row.invalid && (!row.thought || settings.includeThoughts));
            if (!issues.length) break;
            turn.error = issues.map(row => row.invalid).join('\n');
            missing = issues.filter(r => r.focusId).map(r => ({ id: r.focusId, reason: r.invalid }));
            if (!missing.length || round >= MAX_COMPLETIONS) break;
            options.onCompletion?.(missing.length);
        }
        if (issues.length) options.onIssues?.(issues);
        if (names && options.learnNames) {
            signal?.throwIfAborted();
            try {
                await options.learnNames(names);
            } catch {
                record.attempts.at(-1).error = '自动译名未能保存，已保留本次朗读。';
            }
            signal?.throwIfAborted();
        }
        record.missing = issues.length;
        record.count = segments.filter(row => !row.invalid).length;
        record.result = redact(JSON.stringify(segments, null, 2), config.apiKey);
        return segments;
    } finally {
        if (!signal?.aborted) publish({ ...record, elapsed: Date.now() - record.at });
    }
}
