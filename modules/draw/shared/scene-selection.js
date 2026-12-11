import { resolveFloorImageJobTarget } from './floor-image-job.js';
import { generateAndParseScenePlan } from './scene-planner.js';
import { anchorSceneSelection, createSceneSource } from './scene-source.js';
import { locateSelectionInSource } from './selection-locate.js';

export const SCENE_SELECTION_COPY = {
    sourceChanged: '正文已改变，请重新选中要配图的文字',
    notFound: '请重新选中正文后再生成配图。如果句子重复，请多选几字。',
    empty: '所选段落内容为空',
};

export function prepareChatSceneSelection(sourceText, selection, filterRules) {
    if (selection.expectedSourceText !== undefined && sourceText !== selection.expectedSourceText) {
        throw new Error(SCENE_SELECTION_COPY.sourceChanged);
    }
    const located = locateSelectionInSource(sourceText, selection, filterRules);
    if (!located) throw new Error(SCENE_SELECTION_COPY.notFound);
    const fullSource = createSceneSource(located.cleanSource, { filterRules });
    const { content } = createSceneSource(String(selection.selectionText ?? '').trim(), { filterRules });
    if (!content) throw new Error(SCENE_SELECTION_COPY.empty);
    const selectionSource = anchorSceneSelection(fullSource, content, located.insertOffset);
    return { sourceText, fullSource, selectionSource };
}

export function selectionPlannerOptions(selection, plannerOptions) {
    return { ...plannerOptions, sceneSource: selection.selectionSource, maxImages: 1, maxPlanImages: 1, easterEgg: false };
}

export async function planChatSceneSelection(selection, plannerOptions, job, getContext, plan = generateAndParseScenePlan) {
    const checkTarget = () => {
        job.controller.signal.throwIfAborted();
        const target = resolveFloorImageJobTarget(job, getContext());
        if (target.message.mes !== selection.sourceText) throw new Error(SCENE_SELECTION_COPY.sourceChanged);
        return target;
    };
    checkTarget();
    const tasks = await plan(selectionPlannerOptions(selection, plannerOptions));
    return { ...checkTarget(), sourceText: selection.sourceText, swipeIndex: job.swipeIndex,
        tasks };
}
