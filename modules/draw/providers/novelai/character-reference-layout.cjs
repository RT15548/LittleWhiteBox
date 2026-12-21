'use strict';

const STORED_CANVASES = [[1024, 1536], [1472, 1472], [1536, 1024]];

// NovelAI V5 precise references: 16² blocks of 64 px, longest side 16–64
// blocks. These 97 buckets match the production client (f50c3f6).
const V5_CANVASES = [[1024, 1024]];
for (let blocks = 17; blocks <= 64; blocks++) {
    const long = blocks * 64;
    const short = Math.floor(256 / blocks) * 64;
    V5_CANVASES.unshift([short, long]);
    V5_CANVASES.push([long, short]);
}

function referenceLayout(image, canvases) {
    const target = Math.log(image.width / image.height);
    const distance = ([w, h]) => Math.abs(Math.log(w / h) - target);
    const [width, height] = canvases.reduce((best, next) => distance(next) < distance(best) ? next : best);
    const scale = Math.min(width / image.width, height / image.height);
    const w = Math.max(1, Math.round(image.width * scale));
    const h = Math.max(1, Math.round(image.height * scale));
    return { width, height, w, h, x: (width - w) / 2, y: (height - h) / 2 };
}

function v5ReferenceLayout(image) {
    const layout = referenceLayout(image, V5_CANVASES);
    // Keep the entire saved portrait, with any odd padding pixel on the right/bottom.
    return { ...layout, x: Math.floor(layout.x), y: Math.floor(layout.y) };
}

module.exports = { storedReferenceLayout: image => referenceLayout(image, STORED_CANVASES), v5ReferenceLayout };
