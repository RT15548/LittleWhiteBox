import { compile as compileNovel } from '../providers/novelai/compiler.js';
import { compile as compileSd } from '../providers/sd-webui/compiler.js';
import { compile as compileComfy } from '../providers/comfyui/compiler.js';
import { compileGemini, compileOpenAi } from '../providers/multimodal/compiler.js';

const compilers = { novelai: compileNovel, 'sd-webui': compileSd, comfyui: compileComfy, gemini: compileGemini, openai: compileOpenAi };

// Provider preparation is local and deterministic for the captured recipe.
// The existing provider batch runners consume these exact compiled requests;
// cards and message adoption share the same saved, editable input.
export function prepareImageInput(provider, tasks, recipe) {
    const compiledBatch = compilers[provider](tasks, recipe);
    const novel = provider === 'novelai';
    const requests = compiledBatch.artifacts.map(({ params, promptData }) => ({
        ...(novel ? { scene: promptData.scene } : { prompt: promptData.positive }),
        characterPrompts: promptData.characterPrompts,
        negativePrompt: novel ? promptData.negativePrompt : promptData.negative,
        params: novel ? params : recipe.params,
    }));
    const metadata = compiledBatch.artifacts.map(({ task, promptData, continuityChars, vibeNames, providerMetadata, easterEgg }) => ({
        ...(provider === 'openai' ? { providerMetadata } : {}),
        presetId: novel ? providerMetadata.presetId : '',
        vibeNames: vibeNames || '',
        tags: task.scene || '',
        title: task.title || '',
        orientation: task.orientation ?? null,
        positive: novel ? promptData.scene : promptData.positive,
        characterPrompts: promptData.characterPrompts,
        continuityChars: continuityChars ?? null,
        negativePrompt: novel ? promptData.negativePrompt : promptData.negative,
        // ComfyUI 的整图追加位（post_prompt 已被编译器拼进 positive，这里单独带上供编辑重建）
        postPrompt: task.post_prompt || '',
        ...(easterEgg ? { easterEgg } : {}),
    }));
    return { compiledBatch, requests, metadata };
}
