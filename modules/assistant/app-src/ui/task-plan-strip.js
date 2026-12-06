import { PLAN_STATUS } from '../../shared/plan-contract.js';
import { currentCheckpoint } from '../state/compaction-history.js';
import { projectTaskPlan } from '../state/task-plan.js';

const LABEL = '任务计划';
const STATUS_MARKS = { completed: '✓', in_progress: '●', pending: '○' };

export function createTaskPlanStrip(state) {
    let slot, sessionId, messages, length, checkpoint, steps = [], strip, heading, list;
    return function renderTaskPlan(nextSlot) {
        if (slot !== nextSlot || sessionId !== state.assistantSessionId) {
            slot = nextSlot;
            sessionId = state.assistantSessionId;
            messages = null;
            strip = null;
            slot.replaceChildren();
        }
        const nextCheckpoint = currentCheckpoint(state);
        if (messages === state.messages && length === state.messages.length && checkpoint === nextCheckpoint) return;
        messages = state.messages;
        length = messages.length;
        checkpoint = nextCheckpoint;
        const next = projectTaskPlan(messages, checkpoint?.plan).steps;
        slot.hidden = !next.length;
        if (!next.length) {
            if (strip) slot.replaceChildren();
            strip = null;
            steps = next;
            return;
        }
        if (!strip) {
            const doc = slot.ownerDocument;
            strip = doc.createElement('details');
            heading = doc.createElement('summary');
            list = doc.createElement('ol');
            strip.append(heading, list);
            slot.append(strip);
        } else if (next.length === steps.length && next.every((step, index) =>
            step.content === steps[index].content && step.status === steps[index].status)) return;
        steps = next;
        const completed = steps.filter(step => step.status === 'completed').length;
        const active = steps.find(step => step.status === 'in_progress');
        heading.textContent = [LABEL, `${completed}/${steps.length}`, active?.content].filter(Boolean).join(' · ');
        list.replaceChildren(...steps.map(({ content, status }) => {
            const item = list.ownerDocument.createElement('li');
            const icon = list.ownerDocument.createElement('span');
            icon.className = 'xb-assistant-plan-mark';
            icon.setAttribute('role', 'img');
            icon.setAttribute('aria-label', PLAN_STATUS[status]);
            icon.textContent = STATUS_MARKS[status];
            item.dataset.status = status;
            item.append(icon, content);
            return item;
        }));
    };
}
