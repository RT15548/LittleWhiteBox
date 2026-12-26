export const PLANNER_ROLES = Object.freeze({ system: 'System', user: 'User', assistant: 'AI' });

export async function buildPlannerTurnMessages(userContent, promptBlocks, render) {
    const messages = [{ role: 'user', content: userContent }];
    for (const block of promptBlocks) {
        if (!Object.hasOwn(PLANNER_ROLES, block?.role) || block.role === 'system' || !String(block.content ?? '').trim()) continue;
        const content = await render(block.content);
        if (!content.trim()) continue;
        const previous = messages.at(-1);
        if (block.role === 'user' && previous.role === 'user') previous.content += '\n\n' + content;
        else messages.push({ role: block.role, content });
    }
    return messages;
}
