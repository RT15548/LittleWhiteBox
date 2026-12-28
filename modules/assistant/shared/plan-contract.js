import { PLAN_WRITE, PLAN_STATUS, PLAN_WRITE_TOOL as CHECKLIST, validPlanSteps } from '../../agent-core/runtime/plan-contract.js';

export { PLAN_WRITE, PLAN_STATUS, validPlanSteps };
export const DELEGATE_RUN = 'DelegateRun';
export const REVIEW_LIMIT = 5;
export const GOAL_STATUS = {
    active: PLAN_STATUS.in_progress,
    completed: '目标已达成',
    waiting: '等待你的答复',
    blocked: '暂时无法继续',
};

const line = (description, maxLength = 320) => ({ type: 'string', minLength: 1, maxLength, description });
const properties = {
    goal: line('The result the user wants, including essential constraints, in one line.'),
    criteria: {
        type: 'array', maxItems: 8,
        description: 'Distinct checks in a fixed order. Omit for routine work. Mark each met only after verifying the result.',
        items: {
            type: 'object', additionalProperties: false, required: ['title', 'met'],
            properties: { title: line('One observable condition for success.', 160), met: { type: 'boolean' } },
        },
    },
    steps: { ...CHECKLIST.function.parameters.properties.steps, minItems: 1,
        description: 'Actions in work order, at most one in progress. Update as the approach changes.' },
    status: { type: 'string', enum: Object.keys(GOAL_STATUS),
        description: 'Defaults to active. With criteria, inspect the results of all work, including reads, then mark completed in a separate batch. Only reply delivery may accompany completion. Reopen as active before further changes. Use waiting for a user decision or blocked for an obstacle you cannot resolve; only a written reply can follow either.' },
    reason: line('Required only for waiting or blocked. State the decision needed or the obstacle.'),
};

export const PLAN_WRITE_TOOL = {
    type: 'function',
    function: {
        name: PLAN_WRITE,
        description: [
            'Show the full plan in the user’s language. The first saved goal and ordered criterion titles stay fixed for this turn.',
            'With criteria, report progress here while the final answer is held for review. Without criteria, finish with a normal reply.',
            'Returns {ok:true} after saving. On failure, ok:false, error and message leave the previous plan in place.',
        ].join('\n'),
        parameters: { type: 'object', properties, required: ['goal', 'steps'], additionalProperties: false },
    },
};

export const handedBack = plan => plan?.status === 'waiting' || plan?.status === 'blocked';

function validLine(text, field) {
    return typeof text === 'string' && text.trim() && text.length <= field.maxLength && !/[\r\n\u2028\u2029]/u.test(text);
}

export function planIssue(plan, previous) {
    if (!plan || !validLine(plan.goal, properties.goal) || !validPlanSteps(plan.steps) || !plan.steps.length
        || plan.steps.filter(item => item.status === 'in_progress').length > 1) {
        return 'Supply a one-line goal and the full list of steps with at most one in progress.';
    }
    const { criteria = [], status = 'active' } = plan;
    if (!Array.isArray(criteria) || criteria.length > properties.criteria.maxItems
        || !criteria.every(item => validLine(item?.title, properties.criteria.items.properties.title)
            && typeof item.met === 'boolean' && Object.keys(item).length === 2)
        || new Set(criteria.map(item => item.title.trim())).size !== criteria.length) {
        return 'Give each criterion a distinct one-line title and a boolean met value.';
    }
    if (!properties.status.enum.includes(status) || (handedBack(plan)
        ? !validLine(plan.reason, properties.reason) : plan.reason !== undefined)) {
        return 'Include a one-line reason only for waiting or blocked goals.';
    }
    if (previous && (previous.goal !== plan.goal || (previous.criteria?.length ?? 0) !== criteria.length
        || criteria.some((item, i) => item.title !== previous.criteria[i].title))) {
        return 'Repeat the original goal and criterion titles in order. Update met and the steps.';
    }
    if (status === 'completed' && criteria.some(item => !item.met)) return 'Verify every criterion before marking completed.';
}
