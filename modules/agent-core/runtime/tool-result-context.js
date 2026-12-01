// Request-only carrier for non-text tool output. A user-role wire message must
// not start a new human turn or discard the current native tool-call envelope.
const toolResultContext = Symbol('toolResultContext');
export function buildToolResultContext(content) {
    return { role: 'user', content, [toolResultContext]: true };
}
export function isToolResultContext(message) {
    return message?.[toolResultContext] === true;
}

// Request projections can pair an image with its display path. The association
// never enters the wire payload, and text supplied by users is not a label.
const imageLabels = new WeakMap();
export function buildToolResultImageLabel(image, path) {
    const label = { type: 'text', text: path };
    imageLabels.set(image, label);
    return label;
}
export function getToolResultImageLabel(image) {
    return imageLabels.get(image);
}
