import hostContract from '../../server-plugin/littlewhitebox-server/runtime-contract.js';
import { createDrawingRuntime } from '../../modules/draw/server/runtime-entry.mjs';
import { runExaService } from '../../modules/agent-core/web/server-entry.js';
import { runFishService } from '../../modules/tts/providers/fish/server.js';
import { FISH_SERVICE } from '../../modules/tts/providers/fish/protocol.js';
import { runGeminiService } from '../../modules/tts/providers/gemini/server.js';
import { GEMINI_SERVICE } from '../../modules/tts/providers/gemini/protocol.js';

export { agentCore, drawRuntime, createNodeToolHost } from '../../modules/draw/server/runtime-entry.mjs';
export const abi = hostContract.RUNTIME_HOST_ABI;

export function createRuntime() {
    return Object.freeze({
        ...createDrawingRuntime(),
        services: Object.freeze({ 'web/exa': runExaService, [FISH_SERVICE]: runFishService, [GEMINI_SERVICE]: runGeminiService }),
    });
}
