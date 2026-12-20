import { getMaxContextSize } from '../../../../../../script.js';
import { NOTE_MODULE_NAME } from '../../../../../authors-note.js';
import { world_info_include_names } from '../../../../../world-info.js';

// A dry scan can still inject lore into the host's author note. Keep it local
// to this request; don't run a second chat generation to obtain world info.
async function activeLore(ctx, fields, history) {
    const scan = history.map(({ name, mes }) => world_info_include_names ? `${name}: ${mes}` : mes).reverse();
    const prompts = ctx.extensionPrompts;
    const note = prompts[NOTE_MODULE_NAME];
    const lore = await ctx.getWorldInfoPrompt(scan, getMaxContextSize(), true, {
        trigger: 'normal', personaDescription: fields.persona, characterDescription: fields.description,
        characterPersonality: fields.personality, characterDepthPrompt: fields.charDepthPrompt,
        scenario: fields.scenario, creatorNotes: fields.creatorNotes,
    });
    // Undo only the actual lore wrapping, keeping edits made while the scan ran.
    const current = prompts[NOTE_MODULE_NAME];
    if (note && current && current !== note && (lore.anBefore.length || lore.anAfter.length)) {
        const before = lore.anBefore.length ? lore.anBefore.join('\n') + '\n' : '';
        const after = lore.anAfter.length ? '\n' + lore.anAfter.join('\n') : '';
        if (current.value.startsWith(before) && current.value.endsWith(after)) {
            const value = current.value.slice(before.length, current.value.length - after.length);
            prompts[NOTE_MODULE_NAME] = { ...current, value };
        }
    }
    return [lore.worldInfoBefore, ...lore.worldInfoDepth.flatMap(item => item.entries), lore.worldInfoAfter,
        ...lore.worldInfoExamples.map(item => item.content), ...lore.anBefore, ...lore.anAfter]
        .filter(Boolean).join('\n\n');
}

export async function snapshotContext(ctx, historyCount, needsLore) {
    const fields = ctx.getCharacterCardFields();
    const names = { user: ctx.name1, char: ctx.name2, description: fields.description, persona: fields.persona,
        personality: fields.personality, scenario: fields.scenario, mesexamples: fields.mesExamples };
    const recent = historyCount > 0 ? ctx.chat.slice(-historyCount) : [];
    const history = recent.filter(m => !m.is_system && !m.extra?.[ctx.symbols.ignore])
        .map(m => ({ name: m.name || (m.is_user ? ctx.name1 : ctx.name2), mes: m.mes }));
    const lore = needsLore ? await activeLore(ctx, fields, history) : '';
    const slots = /\{\{(user|char|description|persona|personality|scenario|mesexamples)\}\}|\{\$history(\d{1,3})\}|\{\$worldInfo\}/gi;
    return text => text.replace(slots, (_, field, count) => {
        if (field) return names[field.toLowerCase()] || '';
        if (count === undefined) return lore;
        return Number(count) === 0 ? '' : history.slice(-Number(count))
            .map(m => `${m.name}：\n${m.mes}`).join('\n\n');
    });
}
