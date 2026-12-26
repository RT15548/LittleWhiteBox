import assert from 'node:assert/strict';
import test from 'node:test';
import { parseHTML } from 'linkedom';
import { bindModelPicker, modelPickerMarkup } from '../app-src/ui/model-picker.js';

// An invalid edit must leave the actual mode and the selected stop in sync.
// A corrected budget must enable thinking without a second selection.
function fixture({ maxTokens, budgetTokens }) {
    const { document } = parseHTML(`<html><body>${modelPickerMarkup()}</body></html>`);
    const trigger = document.querySelector('.xb-assistant-compose-control');
    const slider = document.querySelector('input[type=range]');
    const budget = document.querySelector('input[type=number]');
    for (const input of [slider, budget]) {
        Object.defineProperty(input, 'valueAsNumber', { get: () => Number(input.value) });
    }
    Object.defineProperty(budget, 'validity', { get: () => ({
        valid: Number(budget.value) >= Number(budget.min) && Number(budget.value) <= Number(budget.max),
    }) });
    budget.reportValidity = () => budget.validity.valid;
    const config = {};
    let reasoning = { mode: 'off', ...(budgetTokens === undefined ? {} : { budgetTokens }) };
    const writes = [];
    const picker = bindModelPicker(document.body, {
        read: () => ({ config, provider: 'anthropic', model: 'claude-sonnet-4-5', maxTokens, reasoning }),
        disabled: () => false,
        saving: () => false,
        setReasoning(next) { reasoning = next; writes.push(next); picker.refresh(); },
    });
    trigger.click();
    function select(value) {
        slider.value = value;
        slider.oninput();
        slider.onchange();
    }
    return { slider, budget, writes, select };
}

test('a rejected budget rolls the slider back and the corrected budget enables thinking', () => {
    const { slider, budget, writes, select } = fixture({ maxTokens: 2048, budgetTokens: 4096 });
    const off = slider.value;
    select(slider.max);
    assert.deepEqual(writes, []);
    assert.equal(slider.value, off);
    assert.equal(budget.parentElement.hidden, false);
    budget.value = '1536';
    budget.onchange();
    assert.deepEqual(writes, [{ mode: 'on', budgetTokens: 1536 }]);
    assert.equal(slider.value, slider.max);
    select(off);
    select(slider.max);
    assert.deepEqual(writes.slice(1), [{ mode: 'off', budgetTokens: 1536 }, { mode: 'on', budgetTokens: 1536 }]);
});

test('an output limit that leaves no room for a valid budget keeps thinking off', () => {
    const { slider, budget, writes, select } = fixture({ maxTokens: 1024 });
    const off = slider.value;
    select(slider.max);
    assert.deepEqual(writes, []);
    assert.equal(slider.value, off);
    assert.equal(budget.parentElement.hidden, true);
});
