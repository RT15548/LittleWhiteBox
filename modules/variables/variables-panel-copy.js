export const PANEL_COPY = {
    locked: '结算中，3.0 变量暂时只读',
    unavailable: '请先启用变量 3.0 再修改这些变量。',
    changed: '当前进度已变化，请按最新数据修改。',
    renameScope: '普通变量与 3.0 变量不能互相改名。请分别添加或删除。',
    readOnly: '只读',
    saving: '保存中…', saved: '变量已保存', failed: '保存失败，修改仍保留在当前页面', retry: '重试保存',
    unconfirmed: '未能确认变量已保存', missingChat: '请先打开聊天',
    savedChat: name => `变量已保存到“${name}”`,
    failedChat: (name, error) => `“${name}”的变量保存失败：${error}`,
};
