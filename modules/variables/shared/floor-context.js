import { extension_prompts, extension_prompt_types, setExtensionPrompt, getCharacterCardFields, getMaxContextSize, parseMesExamples, baseChatReplace, name2 } from '../../../../../../../script.js';
import { setOpenAIMessages, setOpenAIMessageExamples, prepareOpenAIMessages } from '../../../../../../openai.js';
import { getWorldInfoPrompt, world_info_include_names, wi_anchor_position } from '../../../../../../world-info.js';
import { NOTE_MODULE_NAME, setFloatingPrompt } from '../../../../../../authors-note.js';
import { inject_ids, IGNORE_SYMBOL } from '../../../../../../constants.js';
import { appendFileContent } from '../../../../../../chats.js';
import { getRegexedString, regex_placement } from '../../../../../../extensions/regex/engine.js';

// Generate always reads the entire live chat. For an older floor use the
// host's own lore scan and chat-completion builder on the same private prefix.
export function createFloorCapture(messages) {
    const prompts = extension_prompts;
    const owned = key => key === NOTE_MODULE_NAME || key.startsWith(inject_ids.CUSTOM_WI_DEPTH)
        || key.startsWith(inject_ids.CUSTOM_WI_OUTLET(''));
    const prior = Object.entries(prompts).filter(([key]) => owned(key));
    const controller = new AbortController();
    const { signal } = controller;
    let projected = false;
    return {
        restore() {
            controller.abort();
            if (!projected) return;
            projected = false;
            for (const key of Object.keys(prompts)) {
                if (owned(key)) delete prompts[key];
            }
            for (const [key, value] of prior) prompts[key] = value;
        },
        async run() {
            const history = messages.filter(item => !item.is_system && !item.extra?.[IGNORE_SYMBOL]);
            const prefix = await Promise.all(history.map(async (item, index) => {
                const copy = { ...item, extra: { ...item.extra } };
                const placement = item.is_user ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT;
                const text = getRegexedString(item.mes, placement, { isPrompt: true, depth: history.length - index - 1 });
                copy.mes = await appendFileContent(copy, text);
                for (const media of [copy.extra, ...(copy.extra.media || [])]) {
                    if (media.append_title && media.title) copy.mes += '\n\n' + media.title;
                }
                return copy;
            }));
            signal.throwIfAborted();
            const fields = getCharacterCardFields();
            const scan = prefix.map(item => world_info_include_names ? item.name + ': ' + item.mes : item.mes).reverse();
            projected = true;
            for (const [key] of prior) delete prompts[key];
            setFloatingPrompt();
            const lore = await getWorldInfoPrompt(scan, getMaxContextSize(), true, {
                personaDescription: fields.persona, characterDescription: fields.description, characterPersonality: fields.personality,
                characterDepthPrompt: fields.charDepthPrompt, scenario: fields.scenario, creatorNotes: fields.creatorNotes, trigger: 'quiet',
            });
            signal.throwIfAborted();
            for (const { depth, role, entries } of lore.worldInfoDepth) {
                setExtensionPrompt(inject_ids.CUSTOM_WI_DEPTH_ROLE(depth, role), entries.join('\n'), extension_prompt_types.IN_CHAT, depth, false, role);
            }
            for (const [key, entries] of Object.entries(lore.outletEntries)) {
                setExtensionPrompt(inject_ids.CUSTOM_WI_OUTLET(key), entries.join('\n'), extension_prompt_types.NONE, 0);
            }
            const examples = parseMesExamples(fields.mesExamples, false);
            for (const { position, content } of lore.worldInfoExamples) {
                const lines = parseMesExamples(baseChatReplace(content), false);
                if (position === wi_anchor_position.before) examples.unshift(...lines);
                else examples.push(...lines);
            }
            await prepareOpenAIMessages({
                name2, type: 'quiet', charDescription: fields.description, charPersonality: fields.personality, scenario: fields.scenario,
                systemPromptOverride: fields.system, jailbreakPromptOverride: fields.jailbreak, extensionPrompts: prompts,
                worldInfoBefore: lore.worldInfoBefore, worldInfoAfter: lore.worldInfoAfter,
                messages: setOpenAIMessages(prefix), messageExamples: setOpenAIMessageExamples(examples),
            }, true);
        },
    };
}
