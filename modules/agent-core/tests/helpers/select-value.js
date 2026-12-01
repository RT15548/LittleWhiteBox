// linkedom only supplies the getter; these form fixtures exercise the browser's setter as well.
export function installSelectValue(t, window) {
    const prototype = window.HTMLSelectElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value');
    Object.defineProperty(prototype, 'value', { configurable: true,
        get() { return this.querySelector('option[selected]')?.value || ''; },
        set(value) { this.querySelectorAll('option').forEach(option => option.toggleAttribute('selected', option.value === String(value))); },
    });
    t.after(() => Object.defineProperty(prototype, 'value', descriptor));
}
