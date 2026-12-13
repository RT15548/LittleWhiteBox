import { requireMemory } from './errors.js';

// Only requests that explicitly cover a whole collection use this cursor.
// It belongs to one execution, independently of the model's working notes.
export function createPageReview(scope) {
    let next = { ...scope }, pending = null, readTurn = 0, reviewed = 0, pages = 0, originalTotal;
    const snapshot = () => ({ reviewed, pages, pending, next, originalTotal });
    const guidance = () => pending
        ? `Finish page ${pending.id} with EditMemory({reviewedPage:${pending.id}, edits:[...]}). Use edits:[] if unchanged. Look up missing records by key only.`
        : `Continue with ReadMemory(${JSON.stringify(next)}).`;

    function paginate(name, args, turn, execute) {
        if (!args || typeof args !== 'object' || Array.isArray(args)) return execute(args);
        if (name === 'ReadMemory' && args.collection === scope.collection && !args.key
            && !args.query && !args.ranges && args.limit !== 0) {
            requireMemory(next && !pending && (args.cursor || '') === (next.cursor || '')
                && (args.textOffset || 0) === (next.textOffset || 0)
                && (!args.view || args.view === scope.view), 'invalid_arguments', next || pending ? guidance() : 'Collection already reviewed.');
            const result = execute({ ...args, ...scope });
            originalTotal ??= result.total;
            next = result.next;
            // An excerpt cannot close a page until the last part has been read.
            if (!result.items.length || next?.textOffset) return result;
            pending = { id: pages + 1, keys: result.items.map(item => item.key) };
            readTurn = turn;
            return { ...result, originalTotal, pageId: pending.id, instruction: guidance() };
        }
        if (name !== 'EditMemory') return execute(args);
        if (!Object.hasOwn(args, 'reviewedPage')) {
            const result = execute(args);
            return pending ? { ...result, instruction: guidance() } : result;
        }

        const { reviewedPage, ...edit } = args;
        requireMemory(pending && readTurn < turn && reviewedPage === pending.id, 'invalid_arguments',
            'Acknowledge only a page received in an earlier response.', 'reviewedPage');
        const result = execute(edit);
        if (!['staged', 'unchanged'].includes(result.status)) return result;
        reviewed += pending.keys.length;
        pages++;
        pending = null;
        return { ...result, reviewed, pages, next };
    }

    // A merge can redirect references on cards the model has never seen.
    // Only count text actually returned by ReadMemory, including keyed rereads.
    const cardReads = new Map();
    function run(name, args, turn, execute, recovering = false) {
        if (scope.view === 'cards' && name === 'EditMemory') {
            const rejected = [];
            for (const [index, edit] of args.edits.entries()) {
                const unread = [edit.key, ...(edit.removeIds || [])].filter(key => {
                    const completed = cardReads.get(key)?.turn;
                    return completed == null || completed >= turn;
                });
                if (unread.length) rejected.push({ entry: `edits[${index}]`, field: unread.includes(edit.key) ? 'key' : 'removeIds',
                    code: 'card_not_read', message: 'Read these cards completely before editing or merging them. For a later page, finish the current page first.',
                    expected: { unread } });
            }
            if (rejected.length) return { status: 'needs_fix', rejected };
        }
        const result = recovering ? execute(args) : paginate(name, args, turn, execute);
        if (scope.view === 'cards' && name === 'ReadMemory') {
            for (const item of result.items) {
                const read = cardReads.get(item.key);
                if (read?.turn != null) continue;
                if (args.textOffset && read?.nextOffset !== args.textOffset) continue;
                cardReads.set(item.key, item.nextTextOffset ? { nextOffset: item.nextTextOffset } : { turn });
            }
        }
        return result;
    }
    return { run, snapshot, guidance, get done() { return !next && !pending; } };
}
