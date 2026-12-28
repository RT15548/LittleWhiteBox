import { getProviderLabel } from '../../../agent-core/provider-resolution.js';
import { findModel } from '../../../agent-core/models.js';
import { openModelChooser } from '../../../agent-core/ui/model-chooser.js';
import { COMPOSER_COPY as C } from './composer-copy.js';
import { updateProtocolMark } from './protocol-mark.js';
import { resolveReasoningCapability } from '../../../agent-core/reasoning-capabilities.js';
import { applyReasoningChoice, reasoningChoice } from '../../../agent-core/ui/reasoning-choice.js';

const hasModels = config => config.services.some(service => service.models.length);

export function modelPickerMarkup() {
    return `<div class="xb-assistant-model-picker">
        <button type="button" class="xb-assistant-compose-control" aria-expanded="false" aria-controls="xb-assistant-model-menu" aria-label="${C.modelPicker}">${C.model}</button>
        <div class="xb-assistant-compose-menu" id="xb-assistant-model-menu" hidden>
            <div class="xb-assistant-thinking-title"><span id="xb-assistant-thinking-label"></span><strong></strong></div>
            <label hidden><span></span><input type="number" form="" required></label>
            <p class="xb-assistant-thinking-limit" role="status" hidden></p>
            <div class="xb-assistant-thinking">
                <input type="range" min="0" step="1" aria-labelledby="xb-assistant-thinking-label">
                <div class="xb-assistant-thinking-ticks" aria-hidden="true"></div>
            </div>
            <button type="button" class="xb-assistant-compose-menu-item" aria-haspopup="dialog">
                ${C.chooseModel}<small></small><span aria-hidden="true">›</span>
            </button>
        </div>
    </div>`;
}

export function bindModelPicker(root, { read, choose, manage, setReasoning, disabled, saving }) {
    const box = root.querySelector('.xb-assistant-model-picker');
    const trigger = box.firstElementChild, menu = box.lastElementChild;
    const model = menu.querySelector('button');
    const level = menu.querySelector('strong');
    const slider = menu.querySelector('input[type=range]');
    const budget = menu.querySelector('input[type=number]');
    const budgetField = budget.parentElement;
    const budgetLimit = menu.querySelector('.xb-assistant-thinking-limit');
    const ticks = menu.querySelector('.xb-assistant-thinking-ticks');
    let last, displayedProvider;

    function close(focus = false) {
        menu.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        if (focus) trigger.focus();
    }
    function openModels() {
        const { config } = read();
        if (!hasModels(config)) {
            close();
            manage();
            return;
        }
        close(true);
        openModelChooser(trigger, config, 'main', { choose, manage });
    }
    function offerFirstChoice(previous, savedService) {
        if (!savedService?.models.length || hasModels(previous) || trigger.disabled) return;
        const { config } = read();
        const page = root.querySelector('#xb-assistant-api-popover [data-services]');
        if (!page.closest('[hidden]') && findModel(config, savedService.models[0].id)
            && !findModel(config, config.mainModelId)) openModels();
    }
    function show() {
        const data = read();
        const capability = resolveReasoningCapability(data);
        if (!data.model || capability.modes.length === 1) {
            openModels();
            return;
        }

        last = data;
        const { intensity } = capability;
        const choice = reasoningChoice(capability, data.reasoning);
        const options = choice.options.filter(option => !option.disabled)
            .sort((a, b) => Number(b.value === 'off') - Number(a.value === 'off'));
        const name = data.displayName || data.model;
        model.querySelector('small').textContent = name;
        model.title = `${data.presetName} · ${data.model}`;
        model.setAttribute('aria-label', `${C.chooseModel} · ${name} · ${data.presetName}`);
        menu.querySelector('#xb-assistant-thinking-label').textContent = choice.label;
        const needsBudget = value => intensity.kind === 'budget' && value === 'on';
        slider.max = String(options.length - 1);
        slider.parentElement.style.setProperty('--stops', String(options.length));
        ticks.replaceChildren(...options.map(option => {
            const tick = box.ownerDocument.createElement('span');
            tick.textContent = option.value === 'inherit' ? C.defaultLevel
                : option.value === 'off' && capability.thinkingOffType === 'between_tools' ? C.skipOpeningLevel
                    : option.label;
            return tick;
        }));
        const noBudgetFits = intensity.kind === 'budget' && data.provider === 'anthropic' && data.maxTokens <= intensity.min;
        if (intensity.kind === 'budget') {
            budgetField.querySelector('span').textContent = intensity.allowAuto ? C.autoBudget : C.budget;
            budget.min = String(intensity.allowAuto ? -1 : intensity.min);
            budget.max = data.provider === 'anthropic' ? String(data.maxTokens - 1) : String(intensity.max);
            budget.value = String(data.reasoning.budgetTokens ?? intensity.defaultValue);
        }
        budgetLimit.textContent = noBudgetFits ? C.budgetOutputTooSmall(intensity.min + 1) : '';

        function preview(label) {
            const index = slider.valueAsNumber;
            const text = label ?? options[index].label;
            level.textContent = text;
            slider.setAttribute('aria-valuetext', text);
            slider.parentElement.style.setProperty('--position', String(index));
        }
        function showBudget(value) {
            const show = needsBudget(value);
            budgetField.hidden = !show || noBudgetFits;
            budgetLimit.hidden = !show || !noBudgetFits;
        }
        function showAppliedChoice() {
            const { value } = reasoningChoice(capability, last.reasoning);
            const index = options.findIndex(option => option.value === value);
            slider.value = String(Math.max(index, 0));
            preview(index < 0 ? C.unavailableLevel : undefined);
            return index;
        }
        function commit(value) {
            const next = applyReasoningChoice(last.reasoning, value);
            showBudget(value);
            if (needsBudget(value)) {
                if (noBudgetFits || !budget.validity.valid) {
                    // Leave the budget editor open, but reflect the mode Send will actually use.
                    showAppliedChoice();
                    if (!noBudgetFits) budget.reportValidity();
                    return;
                }
                next.budgetTokens = budget.valueAsNumber;
            } else if (intensity.kind === 'budget') {
                budget.value = String(next.budgetTokens ?? intensity.defaultValue);
            }
            // Keep the active control focused when the conversation renders this choice.
            last.reasoning = next;
            showAppliedChoice();
            setReasoning(next);
        }
        const selectStop = () => commit(options[slider.valueAsNumber].value);
        slider.oninput = () => {
            slider.onclick = null;
            preview();
        };
        slider.onchange = selectStop;
        budget.onchange = () => { if (!menu.hidden && !budgetField.hidden) commit('on'); };
        slider.onclick = showAppliedChoice() < 0 ? selectStop : null;
        showBudget(choice.value);
        if (needsBudget(choice.value) && !budget.validity.valid) preview(C.invalidBudget);
        menu.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        slider.focus();
    }
    function refresh() {
        const data = read();
        if (displayedProvider !== data.provider) {
            displayedProvider = data.provider;
            updateProtocolMark(trigger, displayedProvider, C.model);
        }
        trigger.title = `${C.modelPicker} · ${data.model || C.model} · ${getProviderLabel(data.provider)}`;
        trigger.setAttribute('aria-label', trigger.title);
        trigger.disabled = disabled() || saving();
        if (trigger.disabled) close();
        else if (!menu.hidden && (last.config !== data.config || last.reasoning !== data.reasoning)) show();
    }
    model.addEventListener('click', openModels);
    budget.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
            event.preventDefault();
            if (budget.reportValidity()) slider.focus();
        }
    });
    trigger.addEventListener('click', () => menu.hidden ? show() : close());
    root.addEventListener('click', event => { if (!menu.hidden && !event.composedPath().includes(box)) close(); });
    box.addEventListener('focusout', event => { if (event.relatedTarget && !box.contains(event.relatedTarget)) close(); });
    box.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || menu.hidden) return;
        event.preventDefault();
        event.stopPropagation();
        close(true);
    });
    return { refresh, openModels, offerFirstChoice };
}
