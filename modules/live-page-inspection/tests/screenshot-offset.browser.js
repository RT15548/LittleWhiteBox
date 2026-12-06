// Fixture-only Chrome session with tab capture enabled. All requests stay on the fixture.
async page => {
    const base = 'https://workspace-preview.test/';
    const files = new Set(['modules/assistant/app-src/workspace/html-preview.js', 'modules/card-workspace/paths.js',
        'modules/card-workspace/copy.js', ...['screenshot', 'element-capture', 'page-view-copy', 'preview-api']
            .map(name => 'modules/live-page-inspection/' + name + '.js')]);
    await page.route('**/*', route => {
        const url = route.request().url(), path = url.slice(base.length);
        if (!url.startsWith(base)) return route.abort();
        if (files.has(path)) return route.fulfill({ path, contentType: 'text/javascript' });
        if (path === 'blue') return route.fulfill({ contentType: 'text/html', body: '<style>html{background:blue}</style><title>Blue B</title>' });
        return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Patch Preview QA</title><main data-workspace-html-preview style="width:300px;height:160px;isolation:isolate"></main><aside id="xb-page-capture"></aside>' });
    });
    try {
        await page.goto(base);
        await page.evaluate(async () => {
            const { mountHtmlPreview, openHtmlPreview } = await import('/modules/assistant/app-src/workspace/html-preview.js');
            const { PREVIEW_SURFACE } = await import('/modules/live-page-inspection/preview-api.js');
            const { captureInspectionPage } = await import('/modules/live-page-inspection/screenshot.js');
            const { stopPageCapture } = await import('/modules/live-page-inspection/element-capture.js');
            const path = 'local/long.html';
            let requests = 0;
            const share = navigator.mediaDevices.getDisplayMedia.bind(navigator.mediaDevices);
            navigator.mediaDevices.getDisplayMedia = options => { requests++; return share(options); };
            const view = mountHtmlPreview(document.querySelector('main'), { path,
                content: '<a href="https://workspace-preview.test/blue">B</a><style>*{margin:0}body{height:2000px;background:linear-gradient(red 700px,lime 700px,lime 1950px,blue 1950px,blue 1956px,lime 1956px)}</style>' });
            view.frame.style.cssText = 'display:block;width:100%;height:100%;border:0';
            const app = { contentDocument: document, contentWindow: { [PREVIEW_SURFACE]: { open: p => openHtmlPreview(document, p, () => false) } }, isConnected: true };
            const chat = [];
            const floor = document.createElement('iframe');
            floor.style.cssText = 'display:block;width:300px;height:160px;border:0';
            floor.id = 'fixture-floor';
            floor.srcdoc = '<style>html{background:red}</style>';
            document.body.appendChild(floor);
            const read = async (offset, useFloor = false) => {
                const receipt = await captureInspectionPage({ ...(useFloor ? { frameId: 'f' } : { path }), viewportOffset: offset },
                    { app, inspection: () => ({ captureTarget: () => ({ element: floor, floor: 1, isCurrent: () => true }) }),
                        getContext: () => ({ chat, chatId: 'fixture' }), signal: new AbortController().signal }).catch(error => {
                    throw Error((useFloor ? 'floor' : 'preview') + ' offset=' + offset + ': ' + error.message);
                });
                const image = await createImageBitmap(receipt.blob);
                const ctx = document.createElement('canvas').getContext('2d');
                ctx.drawImage(image, image.width >> 1, 2, 1, 1, 0, 0, 1, 1);
                image.close();
                return { offset: receipt.offset, pixel: [...ctx.getImageData(0, 0, 1, 1).data] };
            };
            await view.ready;
            await view.viewport(25);
            window.offsetProbe = { first: read(700), read, stopPageCapture, view, requests: () => requests };
        });
        const allow = page.getByRole('button', { name: '允许查看当前酒馆页面' });
        await allow.click();
        const rows = await page.evaluate(async () => {
            const { first, read, view } = window.offsetProbe;
            const result = [await first, await read(1950), await read(undefined)];
            if ((await view.viewport()).top !== 25) throw Error('Offset shot changed user scroll');
            return result;
        });
        await Promise.all([page.waitForEvent('framenavigated', frame => frame.url().endsWith('/blue')),
            page.frameLocator('main iframe').locator('a').evaluate(el => el.click())]);
        rows.push(...await page.evaluate(async () => {
            const { read, requests, stopPageCapture } = window.offsetProbe;
            try {
                const shots = [await read(undefined), await read(undefined, true), await read(undefined)];
                if (window.offsetProbe.view.frame !== document.querySelector('main iframe')) throw Error('Preview replaced');
                if (requests() !== 1) throw Error('Unexpected sharing requests: ' + requests());
                // Scroll the outer page just after the actual pixels are drawn.
                // The image must still arrive, and the user's scroll must survive.
                document.body.style.minHeight = '200vh';
                const encode = HTMLCanvasElement.prototype.toBlob;
                try {
                    HTMLCanvasElement.prototype.toBlob = function (...args) {
                        window.scrollTo(0, 32);
                        return encode.apply(this, args);
                    };
                    if ((await read(undefined)).pixel[2] < 245 || window.scrollY !== 32) throw Error('Lost image or user scroll');
                } finally {
                    HTMLCanvasElement.prototype.toBlob = encode;
                    window.scrollTo(0, 0);
                }
                return shots;
            } finally { stopPageCapture(); }
        }));
        const checks = [[700, 1], [1950, 2], [undefined, 0], [undefined, 2], [undefined, 0], [undefined, 2]];
        for (const [i, [expected, channel]] of checks.entries()) {
            const { offset, pixel } = rows[i];
            if (offset !== expected || pixel[channel] < 245
                || pixel.slice(0, 3).some((v, index) => index !== channel && v > 10)) {
                throw Error('Wrong preview row: ' + JSON.stringify(rows));
            }
        }
        await page.evaluate(() => { window.offsetProbe.again = window.offsetProbe.read(undefined); });
        await allow.click();
        await page.evaluate(async () => {
            const { again, requests, stopPageCapture } = window.offsetProbe;
            try {
                if ((await again).pixel[2] < 245 || requests() !== 2) throw Error('Could not restart sharing');
            } finally { stopPageCapture(); }
        });
        return rows;
    } finally { await page.unrouteAll({ behavior: 'wait' }); }
}
