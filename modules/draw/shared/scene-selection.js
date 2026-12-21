import { resolveFloorImageJobTarget } from './floor-image-job.js';
import { generateAndParseScenePlan } from './scene-planner.js';
import { anchorSceneSelection, createSceneSource } from './scene-source.js';
import { resolveSelectionInSource } from './selection-locate.js';

export const SCENE_SELECTION_COPY = {
    sourceChanged: '正文已改变，请重新选中要配图的文字',
    displayChanged: '消息显示内容或选区已变化，请重新选中要配图的文字',
    unaligned: '显示内容与原文无法可靠对齐，无法确定插图段落，已停止生成',
    protected: '选区或插图位置涉及状态栏或消息过滤规则保护的内容，已停止生成',
    notFound: '仅凭选中文字无法确定原文段落，请在消息中使用「画此处」',
    empty: '选区中没有足够的正文内容',
};

export function prepareChatSceneSelection(sourceText, selection, filterRules) {
    if (selection.expectedSourceText !== undefined && sourceText !== selection.expectedSourceText) {
        throw new Error(SCENE_SELECTION_COPY.sourceChanged);
    }
    const located = resolveSelectionInSource(sourceText, selection, filterRules);
    if (located.reason) throw new Error(SCENE_SELECTION_COPY[located.reason]);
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
