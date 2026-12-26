import type { State3Api } from '../runtime/api.js';
import type { FailureSlot } from '../runtime/failure-slot.js';
import { COPY } from './copy.js';
import { element } from './result-elements.js';

export function downloadJson(content: string, filename: string) {
    const url = URL.createObjectURL(new Blob([content], { type: 'application/json' }));
    const link = element('a'); link.href = url; link.download = filename;
    try {link.click();} finally {setTimeout(() => URL.revokeObjectURL(url), 0);}
}

type Button = (label: string, action: () => void | Promise<void>) => HTMLButtonElement;
type Info = ReturnType<FailureSlot['listFailures']>[number];
export function investigateButton(slot: FailureSlot, info: Info, api: State3Api, button: Button, close: () => void, handoff?: () => Promise<unknown>) {
    const { id, target, stage, imported } = info;
    return button(COPY.investigate, async () => {
        const assertCurrent = () => {slot.getFailure(id);};
        assertCurrent();
        await handoff?.();
        assertCurrent();
        await api.openAssistant({ message: COPY.failureRequest(target.floor, stage), context: COPY.failureContext(id, imported), assertDraft: assertCurrent });
        close();
    });
}

export function failureFiles(slot: FailureSlot, info: Info, button: Button) {
    const { id } = info;
    const files = element('div', undefined, 'lwb-state3-actions');
    files.append(button(COPY.exportFailure, () => {
        if (globalThis.confirm(COPY.exportFailureConfirm)) {downloadJson(slot.exportFile(id), 'state3-failure.json');}
    }));
    if (info.checkCandidate) {
        files.append(button(COPY.exportCheck, async () => {
            if (globalThis.confirm(COPY.exportCheckConfirm)) {downloadJson(await slot.exportCheck(id), 'state3-check.json');}
        }));
    }
    return files;
}
