import { estimateTokenCount } from '../../../agent-core/runtime/context-tokens.js';
import { createIdentifier } from '../../../../shared/common/identifier.js';
import { COMPOSER_COPY } from '../ui/composer-copy.js';

const PASTE_INPUT_SHARE = 0.05;

export function pastedTextFile(content, inputLimit) {
    if (!content || estimateTokenCount(content) < inputLimit * PASTE_INPUT_SHARE) return null;
    const name = COMPOSER_COPY.pasteFilename(createIdentifier().slice(0, 8));
    return { path: `local/${name}`, name, content };
}

// Both the draft meter and the saved user message see just the workspace paths.
export function messageWithFiles(content, files) {
    return [content.trim(), ...files.map(file => COMPOSER_COPY.fileReference(file.path))].filter(Boolean).join('\n\n');
}
