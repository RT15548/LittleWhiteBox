export { SUMMARY_SYSTEM_PROMPT } from '../../../agent-core/runtime/summary-request.js';

export const SUMMARY_REQUIREMENTS = [
    '## Merge and condense',
    'Merge the existing summary and new records in chronological order. Retain earlier facts and apply explicit corrections. Keep statements, proposals, decisions and outcomes distinct.',
    'Preserve technical operations, parameters, sources and results at their actual stage of progress. Attribute interpretations to their speakers and distinguish them from observations.',
    'For creative work, retain characters, forms of address, relationships, world rules, chronology, locations, key objects, conflicts, foreshadowing, style, boundaries and unfinished scenes. Preserve motives, causes and consequences only as established in the source.',
    '',
    '## Summary structure',
    'Write concise, information-dense bullets under the following headings. Include headings supported by the source. Keep the language of the conversation and preserve these heading names:',
    '# 当前目标',
    'The user’s stated request or question, with its original scope. Keep exploratory questions as questions.',
    '# 已确认内容',
    'Established facts, conclusions, settings, events and confirmed observations.',
    '# 关键细节',
    'Concrete details needed to resume the work.',
    '# 已做推进',
    'What was proposed, attempted, completed or failed, and where the work stopped. Keep unaccepted assistant suggestions here only if relevant, attributed as proposals.',
    '# 未解决问题与已约定事项',
    'Record questions left open, unfinished user requests and explicitly agreed actions. Leave an undecided choice open. Omit this section if none are recorded.',
    '# 用户偏好与约束',
    "The user's stated preferences, standards, boundaries and requirements.",
].join('\n');
