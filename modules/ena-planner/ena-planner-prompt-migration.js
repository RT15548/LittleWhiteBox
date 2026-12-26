// Unversioned templates used assistant for the old prefill. Keep their user-tail
// behavior until support for these files ends. New assistant blocks are real turns.
export const PROMPT_ROLE_VERSION = 2;

export function migratePlannerPromptConfig(config) {
    // Upstream <=3.1.10 stored private scanner options. Native scanning follows
    // the host settings; discard these at load, not during each planning run.
    delete config.includeGlobalWorldbooks;
    delete config.excludeWorldbookPosition4;
    delete config.worldbookExcludeNames;
    // The host now supplies the complete processed context, including history.
    delete config.chatExcludeTags;
    delete config.plotCount;
    if (config.promptRoleVersion !== undefined) return config;
    const blockLists = [config.promptBlocks, ...Object.values(config.promptTemplates || {})];
    for (const blocks of blockLists) {
        if (!Array.isArray(blocks)) continue;
        for (const block of blocks) {
            if (block?.role !== 'assistant') continue;
            block.role = 'user';
        }
    }
    config.promptRoleVersion = PROMPT_ROLE_VERSION;
    return config;
}
