import type { Condition, ConditionValue, Diagnostic } from '../types.js';

// The schema already owns alternatives and fixed values. A rejected list can
// produce one copy of the entire schema constraint for every wrong element.
function constraint<T extends { keyword: string; params: Record<string, unknown> }>(item: T): T {
    return item.keyword === 'enum' || item.keyword === 'const' ? { ...item, params: {} } : item;
}

export function shortOperand(operand: ConditionValue): ConditionValue {
    const { value, ...location } = operand;
    if (value !== null && typeof value === 'object' || typeof value === 'string' && value.length > 96) {
        return { ...location, omitted: true };
    }
    return operand;
}

function conditionFacts(condition: Condition): Condition {
    switch (condition.kind) {
        case 'comparison': return { ...condition, left: shortOperand(condition.left), right: shortOperand(condition.right) };
        case 'value': return { ...condition, operand: shortOperand(condition.operand) };
        case 'any': return { ...condition, conditions: condition.conditions.map(conditionFacts) };
        case 'function': return condition;
    }
}

// Both the correction model and the failure record use the field-level
// projection. Keep raw validator errors only where there is no such projection.
export function diagnosticFacts(issue: Diagnostic): Diagnostic {
    const result = { ...issue };
    if (issue.parameters?.length) {
        delete result.errors;
        result.parameters = issue.parameters.map(constraint);
    } else if (Array.isArray(issue.errors)) {
        result.errors = issue.errors.map(constraint);
    }
    if (issue.condition) {result.condition = conditionFacts(issue.condition);}
    if (issue.code === 'extension-calculation' && issue.cause) {result.cause = diagnosticFacts(issue.cause as Diagnostic);}
    return result;
}
