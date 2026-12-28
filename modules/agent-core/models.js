export const MODEL_COPY = Object.freeze({
    choose: '选择模型', missing: '模型不可用，请重新选择。', follow: '跟随主模型', manage: '模型管理', close: '关闭',
    search: '搜索供应商或模型', empty: '尚未添加模型', noMatch: '没有匹配的模型', execution: '执行模型',
    main: '主模型', assistantDelegate: '分身模型', ebook: '创作模型', ebookReview: '审稿模型',
    services: '模型服务', addService: '新增供应商', newService: '新供应商', deleteService: '删除供应商',
    connection: '连接设置', addModel: '手动添加模型', fetchModels: '获取模型列表',
    editModel: '编辑模型', deleteModel: '删除模型', modelCount: count => count + ' 个模型',
    confirmRemoval: ({ displayName, model }) => '从供应商移除“' + (displayName ? displayName + ' · ' + model : model) + '”？保存配置后生效。',
    tavern: '对话模型', tavernMaintenance: '后台维护模型', compaction: '压缩模型',
    stale: '供应商已在其他页面更改，请重新打开后编辑。',
    missingName: '请填写供应商名称。', missingId: '请填写模型 ID。', duplicateId: '该供应商已有这个模型。',
    savedService: '供应商已保存', deletedService: '供应商已删除', savedModel: '模型选择已保存',
    savedWeb: '联网设置已保存', saveWeb: '保存联网设置', savingWeb: '正在保存联网设置…',
    savedCompaction: '压缩设置已保存',
});

export function selectedModelId(config, scope) {
    return scope && scope !== 'main' && Object.hasOwn(config?.selections ?? {}, scope)
        ? config.selections[scope] : config?.mainModelId ?? '';
}

export function findModel(config, id) {
    if (!id) return;
    for (const service of config?.services ?? []) {
        const model = service.models.find(item => item.id === id);
        if (model?.model) return { service, model };
    }
}

export function modelLabel(entry) {
    return entry ? entry.service.name + ' · ' + (entry.model.displayName || entry.model.model) : MODEL_COPY.choose;
}

export function connectionFor({ service, model }) {
    const { id, name, provider, baseUrl, apiKey, vertex, modelListAuth } = service;
    return { serviceId: id, name, provider, baseUrl, apiKey, vertex, modelListAuth, ...model };
}
