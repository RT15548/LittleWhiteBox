const ID = 'lwb_story_outline';
const PROSE = new Set(['normal', 'swipe', 'regenerate', 'continue', '']);

// The preset owns only the position and toggle. Never put chat data into it,
// even transiently: saving a preset is independent of generation.
function clean(preset, remove) {
    if (!preset) return;
    const prune = list => {
        if (!Array.isArray(list)) return;
        let seen = false;
        for (let i = 0; i < list.length; i++) {
            if (list[i]?.identifier !== ID) continue;
            if (remove || seen) list.splice(i--, 1);
            seen = true;
        }
    };
    prune(preset.prompts);
    const slot = preset.prompts?.find(p => p?.identifier === ID);
    if (slot) slot.content = '';
    preset.prompt_order?.forEach(item => prune(item.order));
}

export function createOutlineInjection(managerFor, enabled, content, identity) {
    let installed, detach, run;
    function attach(manager) {
        if (installed === manager) return;
        detach?.();
        const original = manager.getPromptCollection;
        let active = true;
        function collect(type = 'normal') {
            const result = original.call(this, type);
            if (!active) return result;
            const index = result.collection.findIndex(p => p.identifier === ID);
            if (index < 0) return result;
            const valid = enabled() && run && run.identity === identity() && run.type === (type || 'normal')
                && this.activeCharacter === run.character && this.serviceSettings.prompt_order === run.order
                && this.serviceSettings.prompts === run.prompts && !run.signal?.aborted;
            if (valid && run.text) result.collection[index].content = run.text;
            else result.collection.splice(index, 1);
            return result;
        }
        manager.getPromptCollection = collect;
        installed = manager;
        detach = () => {
            active = false;
            if (manager.getPromptCollection === collect) manager.getPromptCollection = original;
            installed = null;
        };
    }
    function sync() {
        const manager = managerFor();
        if (!manager) return;
        const on = enabled();
        clean(manager.serviceSettings, !on);
        if (on) {
            attach(manager);
            if (manager.activeCharacter && content()) {
                if (!manager.getPromptById(ID)) {
                    manager.addPrompt({ name: '剧情地图', role: 'system', content: '', extension: true }, ID);
                }
                const order = manager.getPromptOrderForCharacter(manager.activeCharacter);
                if (!order.some(p => p.identifier === ID)) {
                    const pos = order.findIndex(p => p.identifier === 'charDescription');
                    order.splice(Math.max(0, pos), 0, { identifier: ID, enabled: true });
                }
            }
        }
        manager.render?.(false);
    }
    return {
        sync,
        prepare(type = 'normal', options = {}, dryRun = false) {
            if (dryRun || !PROSE.has(type)) return;
            const manager = managerFor();
            if (!manager || !enabled()) return;
            run = { identity: identity(), type: type || 'normal', prompts: manager.serviceSettings.prompts,
                character: manager.activeCharacter, order: manager.serviceSettings.prompt_order,
                signal: options?.signal, text: content() };
        },
        clear() { run = null; },
        stop() {
            run = null;
            detach?.();
            const manager = managerFor();
            clean(manager?.serviceSettings, true);
            manager?.render?.(false);
        },
        sanitize: preset => clean(preset, !enabled()),
    };
}
