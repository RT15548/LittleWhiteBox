import { BACKUP_MAX_MIB } from './limits.js';

export const BACKUP_COPY = {
    title: '酒馆存档', upload: '将本地保存到酒馆', restore: '从酒馆同步到本地',
    uploadConfirm: '将这台设备的小白助手聊天记录和工作区保存到酒馆。如果已有存档，会替换那一份。这台设备的内容保留。',
    restoreConfirm: '用酒馆存档替换这台设备的小白助手聊天记录和工作区。这台设备独有的内容会被覆盖，酒馆存档保留。',
    save: '保存到酒馆', replace: '替换本地内容', cancel: '取消', close: '关闭',
    stopWaiting: '停止等待',
    saving: '正在保存到酒馆…', restoring: '正在下载存档…', unpacking: '正在解压并检查存档…', applying: '正在恢复聊天记录和工作区…',
    downloadProgress(received, total, percent) {
        const [unit, divisor] = total >= 1e6 ? ['MB', 1e6] : total >= 1e3 ? ['kB', 1e3] : ['B', 1];
        const size = bytes => Number((bytes / divisor).toFixed(1));
        return `${size(received)} / ${size(total)} ${unit} · ${percent}%`;
    },
    uploaded: '已保存到酒馆', restored: '已从酒馆恢复',
    busy: '请等当前操作结束后再使用酒馆存档。', edit: '请先完成正在编辑的消息。',
    unsaved: '有工作区改动尚未保存，请先处理后再试。',
    invalid: '存档不完整或已损坏。', version: '此存档版本不受当前助手支持。',
    tooLarge: `此存档超过 ${BACKUP_MAX_MIB} MiB，无法在设备上安全处理。`,
    unreadable: '设备未能读取存档数据。',
    missing: '这个酒馆账号还没有小白助手存档。',
    unknown: '上传中断，未能确认酒馆是否收到存档。请检查连接后再试。',
    http: status => `酒馆文件请求失败（${status}）。`,
};

