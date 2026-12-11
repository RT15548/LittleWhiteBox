import { captureDreamMessageSource } from './message-source.js';

export function createDreamSourcePlan(admission, context, chunkMessage) {
    const { chat, chatId } = context;
    const versions = new Map();
    const entries = new Map();
    const getChunk = (message, index) => {
        if (!versions.has(message)) versions.set(message, chunkMessage(0, message));
        return versions.get(message).find(chunk => chunk.chunkIdx === index);
    };
    const selected = [...admission.excerpts, ...admission.events.flatMap(card => card.excerpts)];
    for (const excerpt of selected) {
        const draft = captureDreamMessageSource(chat[excerpt.floor], excerpt, getChunk);
        if (draft) entries.set(excerpt, draft);
    }
    // Keep no temporary chunk texts from neighboring, unselected portions.
    versions.clear();
    return (live, bindEvents) => {
        if (live.chat !== chat || live.chatId !== chatId) return null;
        const excerptSource = excerpt => {
            const draft = entries.get(excerpt);
            return draft && chat[excerpt.floor] === draft.message ? draft.bind() : null;
        };
        const eventDrafts = admission.events.flatMap(card => [card.event, ...card.causal.map(item => item.event)]);
        const events = eventDrafts.length ? bindEvents(eventDrafts) : [];
        const sourceOf = new Map(eventDrafts.map((draft, index) => [draft, events?.[index]]));
        const sources = [
            ...admission.events.flatMap(card => {
                const source = sourceOf.get(card.event);
                return source ? [{ kind: 'event', ...source,
                    evidence: card.excerpts.map(excerptSource).filter(Boolean),
                    anchors: card.anchors,
                    causal: card.causal.flatMap(item => {
                        const related = sourceOf.get(item.event);
                        return related ? [{ ...related, direction: item.direction }] : [];
                    }),
                }] : [];
            }),
            ...admission.excerpts.map(excerptSource).filter(Boolean).map(source => ({ kind: 'message', ...source })),
        ];
        return sources.length || !admission.events.length && !admission.excerpts.length ? sources : null;
    };
}
