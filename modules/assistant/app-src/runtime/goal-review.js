import { PLAN_WRITE, REVIEW_LIMIT, handedBack, planIssue } from '../../shared/plan-contract.js';
import { isDeliveryTool, TOOL_DELIVER } from '../../plugins/delivery/protocol.js';
import { TOOL_NAMES as T } from '../tooling.js';
import { ACTIVITY_COPY } from '../ui/activity-copy.js';
import { orderedObject } from './tool-batch-feedback.js';

const reads = new Set([T.LS, T.GLOB, T.GREP, T.READ, T.READ_LOGS, T.READ_IMAGE, T.DRAW_PRESETS,
    T.INSPECT_PAGE, T.READ_IDENTITY, T.READ_WORKLOG, T.READ_SKILL, T.READ_SKILLS_CATALOG,
    T.WEB_SEARCH, T.WEB_FETCH, T.TOOL_RESULT_READ]);

function changesWork(name, args) {
    if (name === T.CARD_ASSETS) return !['list', 'read'].includes(args?.action);
    if (name === T.CARD_GALLERY) return !['list', 'read', 'reference', 'check'].includes(args?.action);
    if (name === T.SAVE_DRAW_IMAGES) return !!args?.receiptId;
    return name !== PLAN_WRITE && !isDeliveryTool(name) && !reads.has(name);
}

function reject(message) {
    return { ok: false, error: 'goal_review_required', executed: false, message };
}

// The run owns only the current accepted plan. Never wake a goal from saved history.
export function createGoalReview(run) {
    let reminders = 0;
    let needsFirstPlan = false;
    const generated = new Set();
    let uncertainDrawing = false;

    // An empty override uses the preset, and the destination only affects saving.
    function drawingKey(args) {
        const request = { ...args };
        delete request.outputDir;
        if (request.params && !Object.keys(request.params).length) delete request.params;
        return JSON.stringify(request, orderedObject);
    }
    function beforeDrawing(args) {
        if (needsFirstPlan) return reject('Save the active plan before ordering an image.');
        if (!pending()) return;
        if (uncertainDrawing) return reject('The previous generation outcome is unknown. Check pending images or ask the user before ordering again.');
        if (reminders && generated.has(drawingKey(args))) return reject('Review the existing images or save the received batch with SaveDrawImages.');
    }
    function afterDrawing(args, result) {
        // A reviewed goal may be proposed after the first image, including by a parent after delegation.
        if (result?.images?.length || result?.receiptId) generated.add(drawingKey(args));
        else if (['provider_error', 'aborted', 'tool_timeout', 'tool_aborted', 'invalid_result'].includes(result?.error)) uncertainDrawing = true;
    }
    function pending() {
        const plan = run.taskPlan;
        return needsFirstPlan || (!!plan?.criteria?.length && !handedBack(plan) && plan.status !== 'completed');
    }

    function review() {
        if (reminders >= REVIEW_LIMIT) throw Object.assign(new Error(ACTIVITY_COPY.goalUnfinished), { code: 'goal_unfinished' });
        reminders++;
        return [
            `Task check ${reminders}/${REVIEW_LIMIT}. Delivery is on hold.`,
            needsFirstPlan ? 'Save the first plan with its success criteria.' : 'Compare the actual results with the saved criteria.',
            'Continue only missing work within the original permission. Reuse existing results, especially paid images.',
            `Use ${PLAN_WRITE} to record verified completion, a needed decision or a blocker before replying.`,
        ].join(' ');
    }

    function batch(calls) {
        const lastPlan = calls.findLastIndex(call => call.name === PLAN_WRITE);
        // A failed first write cannot silently opt out of review. Only a committed
        // plan owns the goal and titles; a rejected draft can still be corrected.
        if (!run.taskPlan && calls.some(call => call.name === PLAN_WRITE
            && Array.isArray(call.args?.criteria) && call.args.criteria.length)) needsFirstPlan = true;
        const checks = needsFirstPlan || !!run.taskPlan?.criteria?.length;
        // All calls in a reply were chosen before the model saw any of their results.
        // This includes read-only checks, regardless of execution order or success.
        const unseenResults = checks && calls.some(call => call.name !== PLAN_WRITE && !isDeliveryTool(call.name));
        let rejectedPlan = false;
        let deferred = false;

        return {
            holdText: checks || (lastPlan >= 0 && calls.some(call => call.name === TOOL_DELIVER)),
            get deferred() { return deferred; },
            before(index) {
                const { name, args } = calls[index];
                if (handedBack(run.taskPlan) && !isDeliveryTool(name)) return reject('Only a written closing reply remains.');
                if (name === PLAN_WRITE) {
                    const issue = planIssue(args, run.taskPlan);
                    if (issue) return { ok: false, error: 'invalid_plan', message: issue };
                    if (needsFirstPlan && !args.criteria?.length) return reject('Restore the success criteria in the first plan.');
                    if (checks && uncertainDrawing && args.status === 'completed') return reject('The generation outcome is unknown. Report the obstacle or ask the user.');
                    if (unseenResults && args.status === 'completed') return reject('Inspect the results of this batch before marking completed.');
                }
                if (checks && run.taskPlan?.status === 'completed' && changesWork(name, args)) {
                    return reject('Reopen the goal as active before making changes, then check the new result.');
                }
                if (name === TOOL_DELIVER && (pending() || index < lastPlan || rejectedPlan || unseenResults)) {
                    deferred = true;
                    return reject('Check the latest results and save the plan before delivery.');
                }
            },
            recorded(call, result) {
                if (call.name === PLAN_WRITE) {
                    rejectedPlan = result.ok !== true;
                    if (!rejectedPlan) {
                        run.taskPlan = call.args;
                        needsFirstPlan = false;
                    }
                }
            },
        };
    }

    return { pending, review, batch, beforeDrawing, afterDrawing };
}
