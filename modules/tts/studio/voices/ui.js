import { clean } from './catalog.js';

const doubaoStyles = [
    '语气自然友好，说话时面带微笑。', '像在咖啡馆和朋友打招呼，轻松一些。',
    '刚遇到老朋友，语速轻快，声音明亮。', '像读一封亲切的信，缓缓地说。',
    '轻声问好，像在安静的图书馆遇到熟人。', '像第一次上台自我介绍，略带羞涩。',
    '像主持人开场，清晰而有活力。', '语调柔和，在名字前稍作停顿。',
    '语气沉稳，带着笑意，句末自然收声。', '像迎接远道而来的朋友，亲切热情。',
];

export function uiFor(root, ctx) {
    const document = root.ownerDocument;
    const lifetime = new AbortController();
    const signal = ctx.signal ? AbortSignal.any([lifetime.signal, ctx.signal]) : lifetime.signal;
    const notify = (text, error = false) => { if (!signal.aborted) ctx.notify?.(text, error); };
    function el(tag, className, ...children) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        node.append(...children);
        return node;
    }
    const box = (className, ...children) => el('div', className, ...children);
    const hint = text => el('span', 'muted', text);
    const field = (text, control) => el('label', 'field vc-field', el('span', '', text), control);
    function action(node, handler, type = 'click') {
        node.addEventListener(type, async event => {
            if (signal.aborted || node.disabled) return;
            event.preventDefault();
            node.disabled = true;
            try { await handler(event); }
            catch (error) { if (error.name !== 'AbortError') notify(error.message || '操作失败，请重试。', true); }
            finally { node.disabled = false; }
        });
        return node;
    }
    function button(text, handler, variant = '') {
        const node = el('button', 'btn ' + variant, text);
        node.type = 'button';
        return action(node, handler);
    }
    function input(value, placeholder, text) {
        const node = el('input', 'input');
        node.type = 'text';
        node.value = clean(value);
        node.placeholder = placeholder;
        node.autocomplete = 'off';
        node.setAttribute('aria-label', text || placeholder);
        return node;
    }
    function select(options, value, name, change) {
        const node = el('select', 'input');
        node.setAttribute('aria-label', name);
        for (const [id, text] of options) {
            const item = el('option', '', text);
            item.value = id;
            if (id === value) item.selected = true;
            node.append(item);
        }
        if (change) action(node, () => change(node.value), 'change');
        return node;
    }
    function toggle(text, checked, change) {
        const node = el('input');
        node.type = 'checkbox';
        node.checked = checked;
        if (change) node.addEventListener('change', async () => {
            if (signal.aborted) return;
            node.disabled = true;
            try { await change(node.checked); }
            catch (error) { node.checked = !node.checked; notify(error.message, true); }
            finally { node.disabled = false; }
        });
        return el('label', 'vc-toggle', node, text);
    }
    async function preview(provider, binding, speaker, alias, language = binding?.language, spokenName = '') {
        if (!binding?.voiceId) throw new Error('请先选择音色。');
        const intro = { ja: 'こんにちは。今日のお話を始めましょう。', ko: '안녕하세요. 오늘 이야기를 시작할게요.', en: 'Hello! Let’s begin today’s story.' };
        const greeting = { ja: `こんにちは、${spokenName}です。`, ko: `안녕하세요, ${spokenName}입니다.`,
            en: `Hello, I'm ${spokenName}.`, zh: `你好，我是${spokenName}。` };
        const text = (spokenName && greeting[language]) || intro[language] ||
            (speaker ? `你好，我是${speaker}${alias ? '，也可以叫我' + alias : ''}。` : '你好，今天的故事从这里开始。');
        const emotion = provider === 'fish' ? 'cheerful' : provider === 'gemini' ? '语调明亮，带着微笑' : 'happy';
        const context = provider === 'doubao' ? doubaoStyles[Math.floor(Math.random() * doubaoStyles.length)] : '';
        await ctx.preview({ provider, ...binding, language, text, emotion, context });
    }
    return {
        document, el, box, hint, field, action, button, input, select, toggle, notify, preview, signal,
        confirm: text => document.defaultView.confirm(text),
        dispose: () => { lifetime.abort(); root.replaceChildren(); },
    };
}
