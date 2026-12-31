// The host may drop the whole message before delivering its update event.
// Only in-flight loads need to be enumerable independently of the DOM.
export function createExternalLoads() {
    const pending = new Map();

    async function run(iframe, pre, load) {
        const controller = new AbortController();
        const source = pre.querySelector(':scope > code')?.textContent;
        const isCurrent = () => !controller.signal.aborted && iframe.isConnected
            && iframe.parentElement?.nextElementSibling === pre
            && pre.querySelector(':scope > code')?.textContent === source;
        pending.set(iframe, { controller, isCurrent });
        try {
            await load({ signal: controller.signal, isCurrent });
        } finally {
            pending.delete(iframe);
        }
    }

    function cancel(iframe) {
        pending.get(iframe)?.controller.abort();
        pending.delete(iframe);
    }

    function prune() {
        for (const [iframe, request] of pending) {
            if (!request.isCurrent()) cancel(iframe);
        }
    }

    function reset() {
        for (const iframe of pending.keys()) cancel(iframe);
    }

    return { run, cancel, prune, reset };
}
