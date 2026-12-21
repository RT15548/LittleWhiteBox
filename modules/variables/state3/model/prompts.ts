import { getTools } from './tools.js';
import { buildUpdateView } from './views.js';
import { buildHandoff, PASSAGE_REQUIREMENTS, WORK_REQUIREMENTS } from '../../updater/handoff.js';
import type { reviewEntries } from '../runtime/history.js';
import type { Compiled, Json, JsonObject, UpdateStage } from '../types.js';
import type { AgentChatInput } from '../../../agent-core/public-api.js';
import { activeTools, TOOL_CALL_LIMIT } from '../extensions/definition.js';

interface ReviewMaterial { request: string; entries: ReturnType<typeof reviewEntries> }
export function buildUpdateTask(compiled: Compiled, state: Json, context: object, stage: UpdateStage = 'after', review?: ReviewMaterial): AgentChatInput {
    const custom = activeTools(compiled.bundle, stage);
    return buildHandoff({
        systemPrompt: [
            '# Task',
            review ? 'Reconcile the variables for the reply marked <variable-update-target>. The guide shows the current state including this reply, player edits and prior corrections.'
                : stage === 'before'
                ? 'You resolve the player action marked <variable-update-target> before the story reply is written. The card rules decide its outcome. Everything before that message is already reflected in the state.'
                : 'You update the story variables for the reply marked <variable-update-target>. Everything before that reply is already reflected in the state; this update records what the reply itself changes.',
            review ? 'Compare what the passage and rules establish with what review.entries recorded. The player’s request directs your attention; the records may already be correct.'
                : 'Check relevant update conditions against the starting values and the marked passage. Submit the complete outcome of each event, including its costs and consequences. Use an empty state when nothing applies.',
            'Consider implied changes such as elapsed time, consumed items or relationship shifts. Only submit changes supported by the passage and the guide.',
            ...(custom.length ? ['', '# Additional tools', `The additional tools can query or process information for this update. Use them when needed, then submit write in a separate call. At most ${TOOL_CALL_LIMIT} additional tool calls are available. If a submission is rejected, follow the returned diagnostics.`] : []),
        ].join('\n'),
        manuscript: review ? { ...context, review } : context,
        requirements: review ? [PASSAGE_REQUIREMENTS, '', '# Reconciling an already settled reply',
            'Propose only adjustments still needed from current values. Preserve intentional player edits and leave uncertain items unchanged.',
            'Each action runs with all its costs and effects. Use it only when the whole event is missing.',
            'If a discrepancy cannot be corrected with the available operations without repeating an effect, leave it out of state and briefly explain why in findings. Suggest recomputing the reply when the original event needs to be settled again.',
            'When there is nothing to apply, submit an empty state array.',
        ].join('\n') : WORK_REQUIREMENTS,
        manuscriptDescription: [
            'Read the conversation context for this update. Returns confirmation of reading the manuscript mounted below.',
            stage === 'before'
                ? '- messages: the conversation up to and including the marked player message. Earlier passages and recalled memories are background; their events are already in the state.'
                : '- messages: the conversation up to and including the marked reply. Earlier passages and recalled memories are background; their events are already in the state.',
            ...(stage === 'after' ? ['- beforeUpdate, when present: this turn’s player action, resolved before the reply was written. Its changes are already in the state; the reply may add further events.'] : []),
            ...(review ? ['- review.request: optional player focus. review.entries: records in order for this reply version. Each has its source, actions and actual changes. These are evidence of what already happened.'] : []),
        ].join('\n'),
        guide: buildUpdateView(compiled, state, stage),
        guideDescription: [
            'Read the current state, schema, actions and rules for this task. Returns confirmation of reading the writing guide mounted below.',
            '',
            '# What the guide contains',
            '- state: current values.',
            '- schema: valid values, required fields and allowed object keys.',
            '- fields: what each field means. write lists how it can change in this update: "direct" or action ids. update, when present, says when and how to change it.',
            ...(compiled.plan.scopes.length > 1 ? [
                '- scopes: a path segment {"scope":"team"} stands for one literal member key; index:true means a zero-based list index. Direct edits always use string segments. Preserve dots inside keys.',
                '- targets: select existing members at that step, including earlier joins in this batch. For a managed collection use its declared actions to add or remove members. Never supply computed fields.',
            ] : []),
            '- actions: behaviours available in this stage. The write tool describes the inputs for each action.',
            '- writable: paths open to direct edits, with their descendants. An excluded path keeps itself and its descendants protected, and its ancestors cannot be replaced as a whole.',
            '- rules, triggers, constraints: what the system derives, corrects, fires or checks after your submission.',
            '',
            '# Turning events into changes',
            review ? '- Match only outstanding changes to available operations.'
                : '- An event that matches an action goes through that action; the action applies all of its described effects.',
            '- Derived values, corrections and trigger effects are computed automatically after submission.',
            '- Direct edits cover the rest: changes inside writable paths that no action or rule already produces.',
            '- An event with neither a matching action nor a writable path stays out of this update.',
            '- Items run in the order submitted. Separate events may each change the same field; list them in story order.',
            '',
            '# Writing each item',
            review ? '- reason: optional detail about how an individual adjustment was calculated.'
                : '- reason: for numeric changes and judgement calls, name the event in the passage that supports it. Plain factual updates go without one.',
            '- old: only when the prior value explains the change, as that single value rather than a copied object or array.',
        ].join('\n'),
        tools: [...getTools(compiled, stage, !!review),
            ...custom.map(([name, entry]) => ({ type: 'function' as const, function: { name, description: entry.description, parameters: entry.parameters as JsonObject } }))],
    });
}

export function beforeProsePrompt(outcome: unknown): string {
    return [
        'The JSON below records the part of the latest user message already resolved before this reply; everything else in that message remains open for this reply.',
        'Keep what happens in this reply consistent with this outcome. The current state shown elsewhere in this context already includes these changes.',
        'This block is reference data for generating the reply; raw JSON, field paths and outcome labels are not part of the reply.',
        'applied means the listed actions and changes took effect; rejected means the attempted action did not pass the pre-reply check. diagnostics records the reasons it did not pass.',
    ].join(' ') + '\n' + JSON.stringify(outcome);
}
