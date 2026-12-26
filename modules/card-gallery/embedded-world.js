// ST 1.14–1.19: characters.js converts the live entries (even for an
// imported book) and applies these defaults before writing the PNG. Compare
// that representation, not editor-only properties or the old originalData.
function embeddedEntry(entry) {
    return {
        id: entry.uid,
        keys: entry.key,
        secondary_keys: entry.keysecondary,
        comment: entry.comment,
        content: entry.content,
        constant: entry.constant,
        selective: entry.selective,
        insertion_order: entry.order,
        enabled: !entry.disable,
        position: entry.position == 0 ? 'before_char' : 'after_char',
        use_regex: true,
        extensions: {
            ...entry.extensions,
            position: entry.position,
            exclude_recursion: entry.excludeRecursion,
            display_index: entry.displayIndex,
            probability: entry.probability ?? null,
            useProbability: entry.useProbability ?? false,
            depth: entry.depth ?? 4,
            selectiveLogic: entry.selectiveLogic ?? 0,
            outlet_name: entry.outletName ?? '',
            group: entry.group ?? '',
            group_override: entry.groupOverride ?? false,
            group_weight: entry.groupWeight ?? null,
            prevent_recursion: entry.preventRecursion ?? false,
            delay_until_recursion: entry.delayUntilRecursion ?? false,
            scan_depth: entry.scanDepth ?? null,
            match_whole_words: entry.matchWholeWords ?? null,
            use_group_scoring: entry.useGroupScoring ?? false,
            case_sensitive: entry.caseSensitive ?? null,
            automation_id: entry.automationId ?? '',
            role: entry.role ?? 0,
            vectorized: entry.vectorized ?? false,
            sticky: entry.sticky ?? null,
            cooldown: entry.cooldown ?? null,
            delay: entry.delay ?? null,
            match_persona_description: entry.matchPersonaDescription ?? false,
            match_character_description: entry.matchCharacterDescription ?? false,
            match_character_personality: entry.matchCharacterPersonality ?? false,
            match_character_depth_prompt: entry.matchCharacterDepthPrompt ?? false,
            match_scenario: entry.matchScenario ?? false,
            match_creator_notes: entry.matchCreatorNotes ?? false,
            triggers: entry.triggers ?? [],
            ignore_budget: entry.ignoreBudget ?? false,
        },
    };
}

export function embeddedWorld(name, entries) {
    return { name, entries: Object.values(entries).map(embeddedEntry) };
}
