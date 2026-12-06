export const SKILL_MANAGEMENT_TOOLS = Object.freeze({
    GENERATE_SKILL: 'GenerateSkill', UPDATE_SKILL: 'UpdateSkill', DELETE_SKILL: 'DeleteSkill',
});

export const SKILL_MANAGEMENT_SKILL = Object.freeze({
    id: 'builtin-skill-management', title: '技能管理',
    summary: 'Create a reusable skill from a completed workflow, or update or delete a skill at the user’s request.',
    path: 'modules/assistant/skills/skill-management/SKILL.md',
    tools: Object.values(SKILL_MANAGEMENT_TOOLS),
});
