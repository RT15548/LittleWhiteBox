'use strict';

const { pipeline } = require('node:stream/promises');
const { createRequestAbortScope } = require('./request-abort.js');
const { MAX_ENVELOPE_BYTES } = require('./runtime-contract.js');

function registerServiceRoutes(router, loadRuntime) {
    async function dispatch(req, res, domain, onDenied) {
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        if (!req.user?.profile?.handle) return onDenied(res);
        if (Buffer.byteLength(JSON.stringify(req.body ?? null)) > MAX_ENVELOPE_BYTES) {
            return res.status(413).send({ code: 'service_input_limit' });
        }
        const scope = createRequestAbortScope(req, res);
        try {
            if (scope.signal.aborted) return;
            const runtime = await loadRuntime(req);
            if (scope.signal.aborted) return;
            const key = `${domain}/${req.params.provider}`;
            if (!runtime.api.services || !Object.hasOwn(runtime.api.services, key)) {
                return res.status(404).send({ code: 'service_unavailable' });
            }
            runtime.retain();
            try {
                const result = await runtime.api.services[key](req.params.operation, req.body, { signal: scope.signal });
                if (scope.signal.aborted) {
                    result.stream?.destroy();
                    return;
                }
                res.status(result.status ?? 200);
                for (const [name, value] of Object.entries(result.headers ?? {})) res.setHeader(name, value);
                if (result.stream) return await pipeline(result.stream, res, { signal: scope.signal });
                return res.send(result.json);
            } finally { runtime.release(); }
        } catch (error) {
            if (scope.signal.aborted || res.destroyed) return;
            if (res.headersSent) return res.destroy(error);
            return res.status(error.status ?? 503).send({ code: error.code ?? 'service_unavailable' });
        } finally { scope.dispose(); }
    }

    router.post('/v1/services/:domain/:provider/:operation', (req, res) =>
        dispatch(req, res, req.params.domain, denied => denied.status(403).send({ code: 'authenticated_profile_required' })));
    // Keep the existing web URL and its pre-runtime access error for installed clients.
    router.post('/v1/web/:provider/:operation', (req, res) =>
        dispatch(req, res, 'web', denied => {
            denied.setHeader('x-lwb-web-error', '1');
            return denied.status(403).send({ code: 'web_backend_access_denied', httpStatus: 403, detail: '' });
        }));
}

module.exports = { registerServiceRoutes };
