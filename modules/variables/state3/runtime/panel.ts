import type { PanelEdit } from './panel-edit.js';
import type { Success } from '../types.js';

// Internal to the two plugin views. Card scripts keep the regular gameplay API.
interface PanelOwner {
    enabled(): boolean;
    busy(): boolean;
    edit(edits: PanelEdit[]): Promise<Success>;
    retrySave(): Promise<unknown>;
}
let owner: PanelOwner | undefined;
const listeners = new Set<() => void>();
export function notifyPanel() {
    for (const listener of listeners) {
        try {listener();} catch (error) {console.error(error);}
    }
}
export function connectPanel(runtime: PanelOwner) {
    owner = runtime;
    return () => { if (owner === runtime) {owner = undefined; notifyPanel();} };
}
export function panelOwner() {return owner;}
export function watchPanel(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
