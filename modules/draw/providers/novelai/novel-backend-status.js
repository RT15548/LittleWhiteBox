import { isDrawingRuntimeHostCompatible } from '../../shared/drawing-runtime-client.js';
import { createDrawBackendStatusCopy } from '../../shared/draw-backend-copy.js';

// V5、批量绘图和场景规划随扩展更新。宿主只需匹配执行接口，旧客户端的能力标记不参与判断。
export function describeNovelBackend(status) {
    const reason = !status.ready ? status.reason
        : isDrawingRuntimeHostCompatible(status) ? null : 'outdated';
    return { reason, message: createDrawBackendStatusCopy(status)[reason ?? 'ready'] };
}
