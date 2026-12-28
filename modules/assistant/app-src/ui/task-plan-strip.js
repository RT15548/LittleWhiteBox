import { GOAL_STATUS, PLAN_STATUS } from '../../shared/plan-contract.js';
import { updateChromeIcon } from './chrome-icons.js';
import { createActivityDisclosure } from './activity-disclosure.js';

const COPY = { goal: '目标', reason: '原因', criteria: '完成标准', steps: '执行步骤', met: '已满足', unmet: '未满足' };
const ICONS = { active: 'renew', waiting: 'hourglass', blocked: 'warning', completed: 'check', pending: 'circle', in_progress: 'renew' };

function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
}

function fillDetails(list, plan) {
    let index = 0;
    function row(kind, text, status, label) {
        let item = list.children[index++];
        if (!item) {
            item = list.ownerDocument.createElement('div');
            item.append(list.ownerDocument.createElement('span'), list.ownerDocument.createElement('span'));
            list.append(item);
        }
        if (item.dataset.kind !== kind) item.dataset.kind = kind;
        const mark = item.firstElementChild;
        if (!status && mark.hasAttribute('data-icon')) {
            mark.replaceWith(list.ownerDocument.createElement('span'));
        } else if (status && mark.getAttribute('aria-label') !== label) {
            updateChromeIcon(mark, ICONS[status]);
            mark.setAttribute('role', 'img');
            mark.setAttribute('aria-label', label);
            mark.title = label;
        }
        setText(item.lastElementChild, text);
    }
    if (plan.goal) {
        row('heading', COPY.goal);
        row('text', plan.goal);
    }
    if (plan.reason) {
        row('heading', COPY.reason);
        row('text', plan.reason);
    }
    if (plan.criteria?.length) {
        row('heading', COPY.criteria);
        for (const { title, met } of plan.criteria) row('item', title, met ? 'completed' : 'pending', met ? COPY.met : COPY.unmet);
    }
    row('heading', COPY.steps);
    for (const { content, status } of plan.steps) row('item', content, status, PLAN_STATUS[status]);
    while (list.children.length > index) list.lastElementChild.remove();
}

export function historicalPlan(doc, plan, label) {
    const details = doc.createElement('details');
    details.className = 'xb-assistant-plan-history';
    const summary = doc.createElement('summary');
    summary.textContent = plan.goal ? GOAL_STATUS[plan.status ?? 'active'] + ' · ' + plan.goal : label;
    const body = doc.createElement('div');
    body.className = 'xb-assistant-plan-body';
    fillDetails(body, plan);
    details.append(summary, body);
    return details;
}

export function createTaskPlanStrip(state) {
    let slot, owner, view, last;
    return function renderTaskPlan(nextSlot) {
        const run = state.activeRun ?? state.reconnect?.run;
        const plan = run?.taskPlan;
        if (slot !== nextSlot || owner !== run) {
            slot = nextSlot;
            owner = run;
            view = last = undefined;
            slot.replaceChildren();
        }
        const hide = !plan || !!state.pendingApproval || !state.activeRun;
        if (slot.hidden !== hide) slot.hidden = hide;
        if (slot.hidden || last === plan) return;
        function refreshHeading() {
            const status = last.status ?? 'active';
            const title = GOAL_STATUS[status];
            updateChromeIcon(view.icon, ICONS[status]);
            setText(view.label, view.expanded() ? title : last.goal);
            const description = title + ' · ' + last.goal;
            if (view.toggle.getAttribute('aria-label') !== description) view.toggle.setAttribute('aria-label', description);
        }
        view ??= createActivityDisclosure(slot, 'plan', refreshHeading);
        last = plan;
        refreshHeading();
        fillDetails(view.body, plan);
    };
}
