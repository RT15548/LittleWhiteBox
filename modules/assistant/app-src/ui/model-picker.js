import { getProviderLabel } from '../../../agent-core/provider-resolution.js';
import { openModelChooser } from '../../../agent-core/ui/model-chooser.js';
import { COMPOSER_COPY as C } from './composer-copy.js';
import { updateProtocolMark } from './protocol-mark.js';
import { resolveReasoningCapability } from '../../../agent-core/reasoning-capabilities.js';
import { applyReasoningChoice, reasoningChoice } from '../../../agent-core/ui/reasoning-choice.js';

export function modelPickerMarkup() {
    return `<div class="xb-assistant-model-picker">
        <button type="button" class="xb-assistant-compose-control" aria-expanded="false" aria-controls="xb-assistant-model-menu" aria-label="${C.modelPicker}">${C.model}</button>
        <div class="xb-assistant-compose-menu" id="xb-assistant-model-menu" hidden></div>
    </div>`;
}

export function bindModelPicker(root, { read, choose, manage, setReasoning, disabled, saving }) {
    const box = root.querySelector('.xb-assistant-model-picker');
    const trigger = box.firstElementChild, menu = box.lastElementChild, doc = box.ownerDocument;
    let page = '', last, displayedProvider;
    function close(focus = false) {
        page = '';
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (focus) trigger.focus();
    }
    function row(label, value, action, { summary, mark } = {}) {
        const button = doc.createElement('button');
        button.type = 'button';
        button.className = 'xb-assistant-compose-menu-item';
        if (summary) {
            const caption = doc.createElement('small');
            caption.textContent = summary;
            button.append(caption);
        }
        const text = doc.createElement('span');
        text.textContent = label;
        button.append(text);
        if (value) button.dataset.field = value;
        if (mark) {
            const indicator = doc.createElement('span');
            indicator.setAttribute('aria-hidden', 'true');
            indicator.textContent = mark;
            button.append(indicator);
        }
        button.addEventListener('click', action);
        return button;
    }
    function reasoningControl(data) {
        const capability = resolveReasoningCapability(data);
        if (capability.modes.length === 1) return;
        const { intensity } = capability;
        const { mode, budgetTokens } = data.reasoning;
        const choice = reasoningChoice(capability, data.reasoning);
        const wrap = doc.createElement('div');
        wrap.className = 'xb-assistant-thinking';
        const label = doc.createElement('label');
        label.textContent = choice.label;
        const select = doc.createElement('select');
        for (const option of choice.options) {
            if (!option.disabled) select.add(new Option(option.label, option.value));
        }
        select.value = choice.value;
        label.append(select);
        wrap.append(label);
        const save = reasoning => {
            close(true);
            setReasoning(reasoning);
        };
        let showBudget;
        if (intensity.kind === 'budget') {
            const budget = doc.createElement('div');
            const input = doc.createElement('input');
            input.type = 'number';
            // Only Apply validates this field. A discarded edit must never block Send.
            input.setAttribute('form', '');
            input.required = true;
            input.id = 'xb-assistant-thinking-budget';
            input.min = String(intensity.allowAuto ? -1 : intensity.min);
            input.max = data.provider === 'anthropic' ? String(data.maxTokens - 1) : String(intensity.max);
            input.value = String(budgetTokens ?? intensity.defaultValue);
            const apply = doc.createElement('button');
            apply.type = 'button';
            apply.textContent = C.apply;
            apply.addEventListener('click', () => {
                if (input.reportValidity()) save({ ...data.reasoning, mode: 'on', budgetTokens: input.valueAsNumber });
            });
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter') { event.preventDefault(); apply.click(); }
            });
            const caption = doc.createElement('label');
            caption.htmlFor = input.id;
            caption.textContent = intensity.allowAuto ? C.autoBudget : C.budget;
            budget.append(input, apply);
            wrap.append(caption, budget);
            caption.hidden = budget.hidden = mode !== 'on';
            showBudget = () => {
                caption.hidden = budget.hidden = false;
                input.focus();
            };
        }
        select.addEventListener('change', () => {
            const value = select.value;
            if (showBudget && value === 'on') showBudget();
            else save(applyReasoningChoice(data.reasoning, value));
        });
        menu.append(wrap);
    }
    function show() {
        page = 'home';
        const data = last = read();
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        menu.replaceChildren(row(data.displayName || data.model || C.chooseModel, 'model', () => {
            close(true);
            openModelChooser(trigger, read().config, 'main', { choose, manage });
        }, { summary: data.presetName, mark: '›' }));
        if (data.model) reasoningControl(data);
        for (const control of menu.querySelectorAll('button, select, input')) control.disabled = saving();
        menu.querySelector('button').focus();
    }
    function refresh() {
        const data = read();
        if (displayedProvider !== data.provider) {
            displayedProvider = data.provider;
            updateProtocolMark(trigger, displayedProvider, C.model);
        }
        trigger.title = `${C.modelPicker} · ${data.model || C.model} · ${getProviderLabel(data.provider)}`;
        trigger.setAttribute('aria-label', trigger.title);
        trigger.disabled = disabled();
        if (trigger.disabled) close();
        else if (page && ['presetName', 'model', 'provider', 'reasoning'].some(key => last[key] !== data[key])) show();
        if (page) for (const control of menu.querySelectorAll('button, select, input')) control.disabled = saving();
    }
    trigger.addEventListener('click', () => page ? close() : show());
    root.addEventListener('click', event => { if (page && !event.composedPath().includes(box)) close(); });
    box.addEventListener('focusout', event => { if (event.relatedTarget && !box.contains(event.relatedTarget)) close(); });
    box.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !page) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
    });
    return { refresh };
}
