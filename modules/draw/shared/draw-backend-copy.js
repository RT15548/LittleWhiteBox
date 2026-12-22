import { SERVER_PLUGIN_ID, SERVER_PLUGIN_VERSION } from '../../../shared/server-plugin/identity.js';

export const DRAW_BACKEND_COPY = Object.freeze({
    checking: `正在检测 ${SERVER_PLUGIN_ID}…`,
    connectionLost: '与小白X 后端的连接中断，出图结果未知。请先确认是否已出图，以免重复扣费。',
    endpointMissing: '找不到小白X 绘图接口。请在「画图设置 → API 配置」中重新检测后端。',
});

export function createDrawBackendStatusCopy({ version, httpStatus }) {
    const installed = version ? `v${version}` : '未知';
    const update = `（当前 ${installed}，扩展附带 v${SERVER_PLUGIN_VERSION}）。请按「API 配置」里的「安装指引」更新后端并重启酒馆`;
    return {
        outdated: `小白X 后端与当前绘图功能不兼容${update}`,
        notInstalled: '未检测到小白X 后端。请按「画图设置 → API 配置 → 安装指引」安装或启用后端，然后重启酒馆',
        unreachable: '无法连接小白X 后端。请检查酒馆连接，恢复后重试',
        timeout: '检测小白X 后端超时。请检查酒馆连接，稍后重试',
        httpError: `酒馆检测小白X 后端时返回 HTTP ${httpStatus}。请检查酒馆登录状态和服务器日志`,
        badResponse: '酒馆返回的后端状态异常。请检查酒馆服务器日志后重试',
        backgroundUnsupported: `小白X 后端不支持当前后台绘图任务${update}`,
        ready: `${SERVER_PLUGIN_ID} 已就绪${version ? `（${installed}）` : ''}`,
    };
}
