// Run in a disposable desktop browser with playwright-cli run-code --filename from the repo root.
async (page) => {
    const base = 'https://workspace-preview.test/';
    const source = 'modules/assistant/app-src/workspace/html-preview.js';
    const copy = 'modules/live-page-inspection/page-view-copy.js';
    let finishImage;
    const loading = new Promise(resolve => { finishImage = resolve; });
    await page.route(base + '**', route => {
        const path = new URL(route.request().url()).pathname.slice(1);
        if ([source, copy, 'modules/card-workspace/paths.js', 'modules/card-workspace/copy.js'].includes(path)) return route.fulfill({ path, contentType: 'text/javascript' });
        if (path === 'loading.png') return loading.then(() => route.abort());
        return route.fulfill({ contentType: 'text/html', body: path ? '<h1>Other page</h1><img src="/loading.png">' : '<main data-workspace-html-preview></main>' });
    });
    try {
        await page.goto(base);
        await page.evaluate(async () => {
            // Browser URL fulfilled above from this checkout.
            const api = await import('https://workspace-preview.test/modules/assistant/app-src/workspace/html-preview.js');
            const file = { path: 'local/example.html', content: '<body onclick="this.dataset.hit=event.target.id"><button hidden id=h>hidden</button><div inert><button id=i>inert</button></div><div style="position:relative"><button id=c>covered</button><div style="position:absolute;inset:0"></div></div><button id=b><span id=child>ok</span></button><a href=#b id=a>anchor</a><a id=n href=https://workspace-preview.test/next>next</a>' };
            const view = api.mountHtmlPreview(document.querySelector('main'), file);
            await view.ready;
            const click = selector => api.clickHtmlPreview(view, selector);
            for (const selector of ['#h', '#i', '#c']) {
                if (await click(selector).then(() => true, () => false)) throw Error('Activated ' + selector);
            }
            await click('#b').catch(e => { throw Error('Initial button: ' + e.message); });
            const mount = view.mount, publicPath = 'local/cards/小白%25.png/demo.html';
            const stored = 'local/cards/' + encodeURIComponent('小白%.png') + '/demo.html';
            const cardView = await api.openHtmlPreview(document, publicPath, path => {
                if (path !== stored) return false;
                api.mountHtmlPreview(mount, { ...file, path });
                return true;
            });
            await api.clickHtmlPreview(cardView, '#b').catch(e => { throw Error('Card button: ' + e.message); });
            if (cardView !== await api.openHtmlPreview(document, stored, () => false)) throw Error('Encoded path remounted');
            const restored = api.mountHtmlPreview(mount, file);
            await restored.ready;
            await api.clickHtmlPreview(restored, '#b').catch(e => { throw Error('Restored button: ' + e.message); });
            window.previewProbe = { api, view: restored, file };
        });
        const frame = page.frameLocator('iframe');
        if (await frame.locator('body').getAttribute('data-hit') !== 'child') throw Error('Wrong click target');
        await frame.locator('#a').click();
        if (!await page.evaluate(async () => {
            const { api, view, file } = window.previewProbe;
            return view === await api.openHtmlPreview(document, file.path, () => false);
        })) throw Error('Anchor replaced document');
        await frame.locator('#n').evaluate(el => el.click());
        await frame.getByRole('heading', { name: 'Other page' }).waitFor();
        await page.evaluate(async () => {
            const { api, view, file } = window.previewProbe;
            if (view !== await api.openHtmlPreview(document, file.path, () => false)) throw Error('Navigation was reset');
        });
        await frame.getByRole('heading', { name: 'Other page' }).waitFor();
        return { passed: true };
    } finally { finishImage(); await page.unrouteAll({ behavior: 'wait' }); }
}
