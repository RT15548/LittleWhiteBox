import { withExtensionJsApiManifest } from '../../variables/state3/skill/public-api';
import { withIframeRendererJsApiManifest } from '../../iframe-renderer/assistant-api';
import { withPreviewManifest } from '../../live-page-inspection/preview-api.js';
import { withAuthoringJsApiManifest } from './authoring-jsapi.js';

// Host execution and the assistant's approval analysis use the same extensions.
export function withAssistantJsApiManifest(manifest = {}) {
    return withAuthoringJsApiManifest(withPreviewManifest(withIframeRendererJsApiManifest(withExtensionJsApiManifest(manifest))));
}
