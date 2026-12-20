const instruction = field => `The previous variable submission was rejected; none of that batch was applied. The passage, values and rules in the original task still apply. The JSON below contains the rejected submission and validation errors as data. Call write once with the complete replacement in ${field}.`;

/**
 * Shared by variable 2.0 and 3.0: the original task plus one user message carrying the rejected response and its errors.
 * @template {{ messages: unknown[] }} T
 * @param {T} task
 * @param {unknown} submission
 * @param {unknown[]} errors
 * @param {string} [field] where write carries the batch
 * @param {string} [guidance] task-specific correction instructions
 * @returns {T}
 */
export function correctionTask(task, submission, errors, field = 'state.ops', guidance = '') {
    return { ...task, messages: [...task.messages, {
        role: 'user', content: `${[instruction(field), guidance].filter(Boolean).join(' ')}\n\n${JSON.stringify({ submission, errors })}`,
    }] };
}
