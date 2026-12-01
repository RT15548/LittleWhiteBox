import * as chatCompletion from '../../../../../../openai.js';
import { createRequestFloorTracker } from './request-floors.js';

// TT 2.5 supplies original floor IDs and its canonical tool-turn projection.
// ST 1.14/1.18 has neither; namespace access keeps its exports sufficient.
const nativeFloor = Reflect.get(chatCompletion, 'CHAT_MESSAGE_ID');
export const requestFloors = createRequestFloorTracker(nativeFloor);
let toolProjection;
export async function getMemoryToolProjection(mainApi) {
    if (!nativeFloor || mainApi !== 'openai') return undefined;
    const url = new URL('/scripts/tauritavern/tool-turn-projection.js', document.baseURI).href;
    // eslint-disable-next-line no-unsanitized/method -- Fixed host-owned module URL; no user or model input.
    toolProjection ??= import(/* @vite-ignore */ url);
    return (await toolProjection).projectToolTurns;
}
