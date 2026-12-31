import assert from 'node:assert/strict';
import test from 'node:test';
import { createHeightUpdates, resizeViews } from '../view-sizing.js';

// Acceptance: when several pages above the reader finish loading together or
// collapse, the same passage stays in view (risk: losing one's place in a chat).
test('late height reports preserve the passage with or without native scroll anchoring', t => {
    const original = globalThis.requestAnimationFrame;
    let flush;
    globalThis.requestAnimationFrame = callback => { flush = callback; return 1; };
    t.after(() => { globalThis.requestAnimationFrame = original; });
    for (const native of [false, true]) {
        const chat = { scrollTop: 500, getBoundingClientRect: () => ({ top: 0 }) };
        const resized = new Set();
        // Simulate a vertical flow: each frame starts below the preceding one.
        function page(start) {
            let height = 100;
            return {
                isConnected: true,
                closest: () => chat,
                getBoundingClientRect: () => ({ bottom: start() + height }),
                style: {
                    get height() { return `${height}px`; },
                    set height(value) {
                        resized.add(this);
                        const next = parseFloat(value);
                        if (native && start() + height <= 0) chat.scrollTop += next - height;
                        height = next;
                    },
                },
            };
        }
        const first = page(() => -chat.scrollTop);
        const second = page(() => first.getBoundingClientRect().bottom);
        const passage = () => second.getBoundingClientRect().bottom + 350;
        const visible = page(passage);
        const position = passage();
        const updates = createHeightUpdates();
        updates.schedule(second, 1200, true);
        updates.schedule(first, 750);
        updates.schedule(first, 1400);
        updates.schedule(visible, 500);
        flush();
        assert.equal(passage(), position);
        assert.ok([first, second, visible].every(view => resized.has(view.style)));
        resizeViews([second], () => { second.style.height = '40px'; });
        assert.equal(passage(), position);
    }
});
