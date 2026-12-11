import { TOOL_READ, TOOL_APPROVAL } from './protocol.js';

export const DELIVERY_COPY = {
    title: '答复交付',
    activity: new Map([
        [TOOL_READ, '读取本轮工作要求'],
        [TOOL_APPROVAL, '确认可以交付答复'],
    ]),
    submission: {
        queued: '等待提交答复',
        running: '正在提交答复',
        failed: '答复提交失败',
        stopped: '答复提交已停止',
        unconfirmed: '答复未确认提交',
    },
};
