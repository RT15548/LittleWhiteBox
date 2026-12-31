import { describeToolCall, isWebTool, TOOL_NAMES } from '../tooling.js';
import { isAssistantWithoutReply } from '../state/message-history.js';
import { hasVisibleText } from '../../../agent-core/runtime/protocol.js';
import { imageResultFiles } from '../../shared/image-tools.js';
import { deliveredText } from '../../plugins/delivery/history.js';
import { TOOL_DELIVER } from '../../plugins/delivery/protocol.js';
import { DELIVERY_COPY } from '../../plugins/delivery/copy.js';
import { ACTIVITY_COPY } from './activity-copy.js';
import { COPY as CARD_COPY } from '../../../card-workspace/copy.js';

const shortText = value => String(value ?? '').replace(/\s+/gu, ' ').trim().slice(0, 160);

function parseRecord(text) {
    try {
        const value = JSON.parse(text);
        return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
    } catch {
        // An unreadable receipt is not evidence of success.
        return null;
    }
}

export function toolOutcome(result, toolName = result?.toolName) {
    if (!result) return { status: 'unconfirmed', note: '' };
    if (result.error === 'goal_review_required') return { status: 'failed', note: ACTIVITY_COPY.reviewPending };
    if (toolName === TOOL_NAMES.PLAN_WRITE && result.ok === false) {
        return { status: 'failed', note: result.error === 'plan_save_failed' ? ACTIVITY_COPY.planSaveFailed : ACTIVITY_COPY.invalidPlan };
    }
    if (result.error === 'tool_timeout' || result.error === 'tool_aborted') {
        if (isWebTool(toolName) || toolName === TOOL_NAMES.INSPECT_PAGE || toolName === TOOL_NAMES.READ_LOGS) {
            return { status: result.error === 'tool_aborted' ? 'stopped' : 'failed', note: shortText(result.message) };
        }
        if (toolName === TOOL_NAMES.GREP) {
            return result.error === 'tool_timeout'
                ? { status: 'failed', note: ACTIVITY_COPY.searchTimeout }
                : { status: 'stopped', note: '' };
        }
        if (toolName === TOOL_NAMES.CARD_FILES || toolName === TOOL_NAMES.READ_SKILL) {
            return { status: 'unconfirmed', note: shortText(result.message) };
        }
        return { status: 'unconfirmed', note: [TOOL_NAMES.RUN_JAVASCRIPT_API, TOOL_NAMES.DRAW_IMAGE].includes(toolName) ? shortText(result.message) : '' };
    }
    if (result.skipped === true || result.approved === false) return { status: 'skipped', note: '' };
    if (toolName === TOOL_NAMES.CARD_FILES && result.results?.some(item => item.unconfirmed)) {
        return { status: 'unconfirmed', note: CARD_COPY.unconfirmed };
    }
    if (result.execution?.isAborted === true) return {
        status: toolName === TOOL_NAMES.RUN_JAVASCRIPT_API ? 'unconfirmed' : 'stopped',
        note: shortText(result.execution.abortReason),
    };
    if (toolName === TOOL_NAMES.WEB_FETCH && result.ok === false && (result.results?.length > 0 || result.status === 'partial')) {
        return { status: 'partial', note: shortText(result.message) };
    }
    if ([TOOL_NAMES.DRAW_IMAGE, TOOL_NAMES.SAVE_DRAW_IMAGES].includes(toolName) && result.ok === false && result.images?.length) {
        return { status: 'partial', note: shortText(result.message) };
    }
    if (result.status === 'partial') return { status: 'partial', note: shortText(result.message) };
    if (toolName === TOOL_NAMES.APPLY_PATCH && result.ok === false && Object.hasOwn(ACTIVITY_COPY.patchFailure, result.error)) {
        return { status: 'failed', note: ACTIVITY_COPY.patchFailure[result.error] };
    }
    if (result.ok === false || result.execution?.isError === true) {
        return { status: 'failed', note: shortText(result.message || result.execution?.errorMessage || result.error) };
    }
    if (result.skippedFiles > 0) return { status: 'partial', note: '' };
    if (toolName === TOOL_NAMES.CARD_FILES && result.ok === true && result.previewRefreshFailed === true) {
        return { status: 'succeeded', note: CARD_COPY.avatarRefreshFailed };
    }
    // Current read/search tools return their data directly; failures use ok:false
    // or the host error channel. An absent ok field is not a legacy format.
    return { status: 'succeeded', note: toolName === TOOL_NAMES.CARD_ASSETS && result.draft && result.requiresWriteback
        ? CARD_COPY.assetReceipt(result) : '' };
}

export function isToolProcessStep(message) {
    return message.role === 'assistant' && !message.approvalRequest
        && !(message.attachments?.length && isAssistantWithoutReply(message));
}

function submissionActivity(status, hasReceipt) {
    if (status === 'preparing') return 'running';
    if (status === 'not-executed' || status === 'skipped') return 'stopped';
    if (hasReceipt && status === 'succeeded') return 'failed';
    return Object.hasOwn(DELIVERY_COPY.submission, status) ? status : 'unconfirmed';
}

// The timeline and the independent image gallery share one lightweight projection.
// Drop parsed file contents and logs; only drawing receipts can offer a recovery action.
const receipts = new WeakMap();
export function toolReceipt(message) {
    const { content, toolName } = message;
    const cached = receipts.get(message);
    if (cached && cached.content === content && cached.toolName === toolName) return cached;
    const result = parseRecord(content);
    const value = { content, toolName, images: imageResultFiles(result), outcome: toolOutcome(result, toolName) };
    if (toolName === TOOL_NAMES.DRAW_IMAGE || toolName === TOOL_NAMES.SAVE_DRAW_IMAGES) {
        value.drawing = result && { receiptId: result.receiptId, pending: result.pending };
    }
    receipts.set(message, value);
    return value;
}

export function createToolActivityProjection(getActivity = () => null, getActions = () => []) {
    const calls = new WeakMap();

    function label(call) {
        if (DELIVERY_COPY.activity.has(call.name)) return DELIVERY_COPY.activity.get(call.name);
        const cached = calls.get(call);
        if (cached?.arguments === call.arguments) return cached.label;
        const args = parseRecord(call.arguments) || {};
        // The label may describe a purpose, never the JavaScript source itself.
        const label = shortText(describeToolCall(call.name, { ...args, code: '' }));
        calls.set(call, { arguments: call.arguments, label });
        return label;
    }

    return function project(messages, expanded = true, { afterSpeech = false, nextThought } = {}) {
        const rows = [], actions = new Map(), counts = { rounds: 0, failed: 0 };
        let hasNarration = !!nextThought;
        for (let index = 0; index < messages.length; index++) {
            const message = messages[index];
            if (!isToolProcessStep(message)) continue;
            // A single message can contain a thought, speech and calls, in that order.
            // A live group starting after speech owns only the calls from its first message.
            if (!(index === 0 && afterSpeech)) {
                const hasText = hasVisibleText(message.content);
                if (hasText || message.thoughts?.length) hasNarration = true;
                if (expanded && message.thoughts?.length) rows.push({ type: 'thoughts', message });
                if (expanded && hasText) rows.push({ key: message, type: 'text', text: message.content });
            }
            const batch = message.toolCalls;
            if (!batch?.length) continue;
            if (!expanded && !batch.some(call => [TOOL_DELIVER, TOOL_NAMES.DRAW_IMAGE, TOOL_NAMES.SAVE_DRAW_IMAGES].includes(call.name))) {
                counts.rounds++;
                continue;
            }
            let counted = false;
            const results = new Map();
            for (let next = index + 1; messages[next]?.role === 'tool'; next++) {
                const result = messages[next];
                results.set(result.toolCallId, next);
            }
            for (const call of batch) {
                const resultIndex = results.get(call.id);
                const candidate = messages[resultIndex];
                const result = candidate?.toolName === call.name ? candidate : null;
                if (call.name === TOOL_DELIVER && result && deliveredText(messages, resultIndex) !== undefined) continue;
                if (call.name !== TOOL_DELIVER || result || !['queued', 'preparing', 'running'].includes(getActivity(call))) counted = true;
                if (result && (call.name === TOOL_NAMES.DRAW_IMAGE || call.name === TOOL_NAMES.SAVE_DRAW_IMAGES)) {
                    for (const action of getActions(call, toolReceipt(result).drawing)) actions.set(action.id, action);
                }
                if (!expanded) continue;
                let value = result ? toolReceipt(result).outcome
                    : { status: getActivity(call) || 'unconfirmed', note: '' };
                let title;
                if (call.name === TOOL_DELIVER) {
                    const status = submissionActivity(value.status, !!result);
                    value = { status, note: '' };
                    title = DELIVERY_COPY.submission[status];
                }
                if (value.status === 'failed') counts.failed++;
                rows.push({ key: call, type: 'tool', label: title ?? label(call), ...value, receipt: result });
            }
            if (counted) counts.rounds++;
        }
        if (expanded && nextThought) rows.push({ type: 'thoughts', message: nextThought });
        return { rows, counts, actions, hasNarration };
    };
}
