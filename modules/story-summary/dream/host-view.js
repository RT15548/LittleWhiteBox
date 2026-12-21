import { DREAM_FRAME } from './protocol.js';

export function createDreamHostView({ getContext, getIdentity, getMemory, read, chunkAt, send, report, fullScreen }) {
    let active;

    function close(notify = false) {
        if (!active) return;
        active = null;
        fullScreen(false);
        if (notify) send({ type: DREAM_FRAME.reset });
    }

    async function request(data) {
        const { session, identity, action, requestId } = data;
        const context = getContext();
        if (getIdentity(context) !== identity) return;
        if (action === 'open') {
            active = { session, identity, index: null };
            fullScreen(true);
        }
        const state = active;
        if (!state || state.session !== session || state.identity !== identity) return;
        function reply(result, failed = false) {
            if (active === state && getIdentity(getContext()) === identity) {
                send({ type: DREAM_FRAME.result, identity, session, requestId, result, failed });
            }
        }
        try {
            let index, job;
            do {
                const current = () => active === state && getIdentity(getContext()) === identity;
                if (!current()) return;
                job = state.index ??= import('./projection.js').then(({ indexDream }) => indexDream({
                    chat: context.chat ?? [], ...getMemory(), read: message => read(context, message), chunkAt,
                    isCurrent: () => current() && state.index === job,
                }));
                index = await job;
            } while (job !== state.index);
            if (!index || active !== state || getIdentity(getContext()) !== identity) return;
            const floor = data.floor == null ? null : data.floor;
            if (action === 'refresh') {
                const at = floor == null || index.latest == null ? null : Math.min(floor, index.latest);
                return reply({ ...index.view(at, 0), last: index.last, latest: index.latest, floor: at,
                    history: at == null ? null : index.history(at),
                    detail: data.id ? index.detail(data.id, at ?? index.last) : null });
            }
            if (floor != null && (!Number.isInteger(floor) || floor < 0 || floor > index.last)) return reply(null);
            if (action === 'open') return reply({ ...index.view(null, 0), last: index.last, latest: index.latest });
            if (action === 'view') {
                const offset = Number.isInteger(data.offset) ? Math.max(0, data.offset) : 0;
                return reply({ ...index.view(floor, offset), last: index.last, latest: index.latest });
            }
            if (action === 'read') {
                const detail = index.detail(data.id, floor ?? index.last);
                if (!detail) state.index = null;
                return reply(detail);
            }
            if (action === 'history') return reply(index.history(floor));
            return reply(null, true);
        } catch (error) {
            report(error);
            reply(null, true);
        }
    }
    function changed(owner) {
        if (!active || active.identity !== owner || owner !== getIdentity(getContext())) return;
        active.index = null;
        send({ type: DREAM_FRAME.changed, identity: owner, session: active.session });
    }
    return { request, close, changed, closeFromFrame: data => {
        if (active?.session === data.session) close();
    } };
}
