import { createDeliveryProtocol } from '../../../agent-core/runtime/response-delivery.js';
import { DEFAULT_REQUIREMENTS } from '../../../agent-core/runtime/work-requirements.js';
export {
    TOOL_DELIVER, TOOL_READ, TOOL_APPROVAL, READ_RESULT, APPROVAL_RESULT, DELIVERY_FINAL_STEP,
    DELIVERY_CHECKLIST, supportsResponseDelivery, isDeliveryTool,
} from '../../../agent-core/runtime/response-delivery.js';

export { DEFAULT_REQUIREMENTS };

export function createResponseDelivery(settings, providerConfig) {
    if (settings?.enabled !== true) return null;
    const requirements = settings.requirements ?? DEFAULT_REQUIREMENTS;
    return createDeliveryProtocol(providerConfig, requirements, requirements === DEFAULT_REQUIREMENTS ? '' : requirements);
}
