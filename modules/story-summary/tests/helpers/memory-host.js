import { readFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import vm from 'node:vm';
import { parse } from 'acorn';

function declarations(source, names) {
    return parse(source, { sourceType: 'module', ecmaVersion: 'latest' }).body
        .map(node => node.type === 'ExportNamedDeclaration' ? node.declaration : node)
        .filter(node => node?.type === 'FunctionDeclaration' && names.includes(node.id.name))
        .map(node => source.slice(node.start, node.end)).join('\n');
}

export function memoryHost(tauri = false, { api = 'openai', tools = true, append = async (_message, text) => text } = {}) {
    let source;
    if (tauri) {
        source = readFileSync(new URL('../fixtures/tauritavern-2.5-memory.txt', import.meta.url), 'utf8');
    } else {
        const root = process.env.LWB_HOST_ROOT;
        if (!root) throw new Error('Run this host test with npm test.');
        const main = readFileSync(path.join(root, 'public/script.js'), 'utf8');
        const openai = readFileSync(path.join(root, 'public/scripts/openai.js'), 'utf8');
        const start = main.indexOf('    let coreChat = chat.filter(');
        const end = main.indexOf('    const promptReasoning = new PromptReasoning();', start);
        if (start < 0 || end < start) throw new Error('Native core-chat projection missing');
        source = `async function prepareCoreChat(chat, type) { const isContinue = type === 'continue';\n${main.slice(start, end)}\nreturn coreChat; }\n`
            + declarations(main, ['getExtensionPrompt', 'getExtensionPromptMaxDepth', 'doChatInject'])
            + declarations(openai, ['setOpenAIMessages', 'populationInjectionPrompts']);
    }
    const nativeFloor = tauri ? Symbol('chatMessageId') : undefined;
    const context = vm.createContext({
        CHAT_MESSAGE_ID: nativeFloor, IGNORE_SYMBOL: Symbol.for('ignore'),
        main_api: api, canUseTools: tools, MAX_INJECTION_DEPTH: 10000,
        extension_prompts: {}, extension_prompt_roles: { SYSTEM: 0, USER: 1, ASSISTANT: 2 }, extension_prompt_types: { IN_CHAT: 1 },
        system_message_types: { NARRATOR: 'narrator' }, name1: 'User', name2: 'Character', selected_group: null,
        oai_settings: { names_behavior: 0, chat_completion_source: 'openai' }, character_names_behavior: { NONE: 0 },
        getChatCompletionModel: () => 'test', getChatCompletionRequestContext: () => ({}), canReplayProviderMetadata: () => false,
        getMediaDisplay: () => null, getMediaIndex: () => null,
        substituteParams: text => text, substitutePromptParams: text => text, getPromptAssemblyRuntime: () => ({}),
        regex_placement: { USER_INPUT: 0, AI_OUTPUT: 1 }, firstMessageText: null,
        getRegexedString: text => text, getRegexedStringBatchAsync: async rows => rows.map(row => row.rawString), appendFileContent: append,
    });
    vm.runInContext(source, context);
    return {
        nativeFloor,
        projectTurns: tauri ? context.projectToolTurns : undefined,
        prepare: (chat, type, strip = false) => context.prepareCoreChat(chat, type, strip),
        async assemble(rows, memory, { type = 'normal', prefill = false, strip = false, extra = {} } = {}) {
            context.extension_prompts = { memory, ...extra };
            if (api !== 'openai') {
                await context.doChatInject(rows, type === 'continue');
                return Array.from(rows, message => message.mes);
            }
            const messages = context.setOpenAIMessages(rows, strip);
            // The native caller displaces prefill BEFORE in-chat injections.
            const tail = type === 'continue' && prefill ? messages.shift() : null;
            const output = await context.populationInjectionPrompts([], messages, context.extension_prompts, {});
            if (tail) output.push(tail);
            return Array.from(output, message => message.content);
        },
    };
}
