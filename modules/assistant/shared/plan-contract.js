export const PLAN_WRITE = 'PlanWrite';
export const DELEGATE_RUN = 'DelegateRun';

export const PLAN_STATUS = Object.freeze({
    pending: '待办',
    in_progress: '进行中',
    completed: '已完成',
});
const MAX_STEPS = 12;
const MAX_STEP_LENGTH = 160;

export function validPlanSteps(steps) {
    return Array.isArray(steps) && steps.length <= MAX_STEPS && steps.every(step =>
        step && typeof step === 'object' && Object.keys(step).length === 2
        && typeof step.content === 'string' && step.content.trim().length > 0
        && step.content.length <= MAX_STEP_LENGTH && !/[\r\n]/u.test(step.content)
        && typeof step.status === 'string' && Object.hasOwn(PLAN_STATUS, step.status));
}

export function validatePlanWrite(args) {
    if (!args || Object.keys(args).length !== 1 || !validPlanSteps(args.steps)) {
        return {
            ok: false,
            error: 'invalid_plan',
            message: `Supply a steps array with at most ${MAX_STEPS} entries. Each step needs one line of content (1–${MAX_STEP_LENGTH} characters) and a status of ${Object.keys(PLAN_STATUS).join(', ')}.`,
        };
    }
    return { ok: true };
}

export const PLAN_WRITE_TOOL = {
    type: 'function',
    function: {
        name: PLAN_WRITE,
        description: [
            'Save the current task checklist. Each successful write replaces the previous checklist.',
            'Update promptly when a stage finishes or the approach changes.',
            'When moving to the next step, mark the finished step complete and the next step in progress in one write.',
            'Before giving the final reply, update the checklist if it differs from the actual progress. Leave unfinished steps unchecked and explain in the reply what remains and why.',
            'Returns {ok:true} after saving. Validation or save failures return ok:false, error and message, and leave the previous checklist unchanged.',
        ].join('\n'),
        parameters: {
            type: 'object',
            properties: {
                steps: {
                    type: 'array',
                    maxItems: MAX_STEPS,
                    description: 'Complete checklist in execution order. An empty list clears the plan.',
                    items: {
                        type: 'object',
                        properties: {
                            content: { type: 'string', maxLength: MAX_STEP_LENGTH, description: 'A short, single-line Chinese step name shown to the user.' },
                            status: { type: 'string', enum: Object.keys(PLAN_STATUS) },
                        },
                        required: ['content', 'status'],
                        additionalProperties: false,
                    },
                },
            },
            required: ['steps'],
            additionalProperties: false,
        },
    },
};
