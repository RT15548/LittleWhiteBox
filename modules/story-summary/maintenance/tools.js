import { MEMORY_PAGE_SIZE, MEMORY_PAGE_CHARS } from './limits.js';
import { SOURCE_PAGE_CHARS } from './evidence.js';
import { EVENT_MEMORY_ROLES } from '../data/events.js';
import { RELATION_TRENDS } from '../data/fact-predicates.js';
import { KEYWORD_WEIGHTS } from '../data/keywords.js';
import { MEMORY_COLLECTIONS } from './domain.js';
import { ARC_PROGRESS_MAX } from '../generate/arc-progress.js';
import { SUMMARY_DIAGNOSTIC_LIMIT, SUMMARY_DIAGNOSTIC_REASON_CHARS } from '../summary-diagnostics.js';
import { PLAN_WRITE_TOOL } from '../../agent-core/runtime/plan-contract.js';

const string = { type: 'string' };
const integer = { type: 'integer', minimum: 0 };
const strings = { type: 'array', items: string };
const collection = { type: 'string', enum: MEMORY_COLLECTIONS, description: 'Memory section containing the record.' };
const object = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
const tool = (name, description, properties, required = []) => ({ type: 'function', function: { name, description, parameters: object(properties, required) } });
export const GRAPH_VISIBILITY_TOOL = tool('SetRelationGraphVisibility', 'Remove named people from this chat’s relationship graph or restore them at the user’s request. Their memories, relationships and event history stay intact. Accepts known names or aliases. Returns status saved once confirmed, or unchanged when already in the requested state.', {
    names: { type: 'array', items: string, minItems: 1 }, visible: { type: 'boolean', description: 'False removes from the graph; true restores.' },
}, ['names', 'visible']);
export function memoryChatTools(task, graphAvailable, review) {
    if (task && review?.view === 'cards') return eventCardTools();
    const tools = [...(task ? [...MEMORY_TOOLS, PLAN_WRITE_TOOL] : []), READ_MAINTENANCE_TOOL, ...(graphAvailable ? [GRAPH_VISIBILITY_TOOL] : [])];
    if (task && review) {
        const index = tools.findIndex(item => item.function.name === 'EditMemory');
        const editTool = structuredClone(tools[index]);
        editTool.function.parameters.properties.reviewedPage = reviewedPage;
        tools[index] = editTool;
    }
    return tools;
}
const reviewedPage = {
    type: 'integer', minimum: 1, description: 'The pageId just reviewed. Include in the last edit batch for that page, even if edits is empty.',
};
const fields = {
    events: {
        title: { ...string, description: 'Recognizable episode title. Event embeddings use the title and summary together.' }, timeLabel: { ...string, description: 'Supported date or established event-relative time.' },
        summary: { ...string, description: 'Complete replacement text. Omit floor markers to inherit the original or merged span. Supply a single (#X-Y) only to correct the source.' },
        participants: { ...strings, description: 'Main names of involved characters. When a merge omits it, the joined events\' participants are combined.' },
        causedBy: { ...strings, description: 'Complete list of existing event keys for direct causes or motives; [] clears causes. When a merge omits it, the joined events\' causes are combined.' },
        memoryRole: { type: 'string', enum: EVENT_MEMORY_ROLES },
    },
    facts: {
        s: { ...string, description: 'Subject whose property is recorded. Active facts have distinct subject/property pairs.' }, p: { ...string, description: 'Property; preserve established predicate vocabulary. A relationship property has the form 对X的看法, with X the main name of the character it concerns.' },
        o: { ...string, description: 'Complete current property value, not just an added fragment.' },
        isState: { type: 'boolean', description: 'Enduring constraint, not a confidence flag.' },
        trend: { type: 'string', enum: RELATION_TRENDS },
    },
    characters: { name: { ...string, description: 'Established main character name.' } },
    arcs: {
        name: { ...string, description: 'Main character name.' }, trajectory: { ...string, description: 'Concise current stage of this arc.' },
        progress: { type: 'integer', minimum: 0, maximum: ARC_PROGRESS_MAX, description: 'Arc completion, same scale as summary generation.' },
        moments: { ...strings, description: 'Complete ordered list of supported key moments, including earlier moments.' },
    },
    keywords: { text: { ...string, description: 'Story-wide keyword.' }, weight: { type: 'string', enum: KEYWORD_WEIGHTS } },
    characterAliases: {
        from: { ...string, description: 'One alternate written name.' }, to: { ...string, description: 'Established main name of the same person.' },
        evidence: { ...string, maxLength: 120, description: 'Short explanation of the identity match.' },
    },
    anchors: {
        semantic: { ...string, description: 'Concrete scene card for this assistant floor and its preceding user message.' },
        where: { ...string, description: 'Scene place; empty when unknown.' },
        edges: { type: 'array', maxItems: 3, items: object({
            s: { ...string, description: 'Acting character main name.' }, t: { ...string, description: 'Receiving character main name.' },
            r: { ...string, description: 'Directed action and object/result, without character names or evaluation.' },
        }, ['s', 't', 'r']) },
    },
};
const edit = { anyOf: Object.entries(fields).map(([name, patch]) => object({
    kind: { type: 'string', enum: name === 'events' ? ['edit', 'delete', 'merge'] : ['edit', 'delete'], default: 'edit', description: 'Default edit. Use delete to remove the record, or merge to join events.' },
    collection: { type: 'string', enum: [name] },
    key: { ...string, description: 'Record key as read.' },
    ...(name === 'events' ? { removeIds: { ...strings, description: 'For a merge: the other event keys joined with key. The oldest event keeps its identity, causedBy references to the others point to it, and floor anchors stay separate.' } } : {}),
    patch: { ...object(patch), description: 'Only changed fields; omitted for a deletion. A merge carries the combined summary.' },
}, ['collection', 'key'])) };

export const READ_MAINTENANCE_TOOL = tool('ReadMaintenance', 'Read current maintenance state, saved maintenance runs and recent summary-generation attempts for this chat. Use it to investigate a failed summary or maintenance run. Without runId, returns current summary/completed/pending ranges and a page of maintenance runs, newest first. With runId, returns that maintenance run and pages its recorded calls and operations using offset/limit; next follows the larger total. The run overview is always included. '
    + 'summaryGeneration is a separate page using the same offset/limit, with attempts, total and its own next offset. Each attempt has id, runId (grouping retries), automatic, attempt, startedAt/endedAt (epoch milliseconds), stage, inclusive one-based range or null, outcome, saveState and optional redacted reason/reasonTruncated. Stages identify preparation, history, request, save_confirmation, source_validation, response, parse, structure, merge, saving or followup. Outcomes are running, completed, failed, cancelled, stale (source changed), no_content or followup_failed. saveState is not_started, unconfirmed, not_saved or confirmed; a followup failure does not undo a confirmed summary. This is the save result observed at that attempt, not a later confirmation. '
    + `Summary diagnostics have scope page_session, startedAt, retentionLimit (${SUMMARY_DIAGNOSTIC_LIMIT} attempts across chats) and historyMayBeTruncated. They survive notice dismissal and retries, but not refresh or module teardown. Reasons are limited to ${SUMMARY_DIAGNOSTIC_REASON_CHARS} characters. Empty or missing records do not establish that no failure occurred. `
    + 'When this task starts with an unconfirmed save from an earlier task, the tool checks that save against the original chat without writing and includes saveState {state: confirmed|not_saved|unknown, error?}. This tool is read-only and does not start generation or maintenance.', {
    runId: { ...string, minLength: 1, description: 'Maintenance run identifier from runs; omit to list runs. Summary-generation runId values are grouping labels, not lookup arguments.' },
    offset: { ...integer, default: 0, description: 'Zero-based offset for both diagnostic pages. Default 0; each page returns its own next offset.' },
    limit: { type: 'integer', minimum: 1, maximum: 20, default: 10, description: 'Page size for each diagnostic page. Default 10, maximum 20.' },
});

export const RECOVER_MAINTENANCE_SAVE_TOOL = tool('RecoverMaintenanceSave', 'Inspect or recover the final save of this task. check performs read-only confirmation against the original chat; it never sends another save. retry submits the retained draft only when the previous attempt is known not to have saved. Returns state confirmed, not_saved, unknown or not_needed, with saved (confirmed operation count), staged (pending operation count), receiptIds and error details when available. Unknown results keep writes paused; inspect with check rather than replaying edits. This tool is available during save recovery, after the task first attempts to finish.', {
    action: { type: 'string', enum: ['check', 'retry'], description: 'check reads the save result; retry requires a previously confirmed not_saved state.' },
}, ['action']);

export const MEMORY_TOOLS = [
    tool('ReadMemory', 'Read current memories. Returns items, total (matching record count) and next (complete arguments for continuation, or null). Full items contain collection, key, value and maintenanceRange. When a source summary batch is known, generatedBy contains its one-based floor range {from, to}. One page holds up to '
        + MEMORY_PAGE_SIZE + ' records and ' + MEMORY_PAGE_CHARS + ' characters; a longer item returns a serialized-item excerpt and nextTextOffset. Concatenate excerpts to recover the complete item. When restarted is true, replace the earlier excerpts for this record with the new text starting at offset zero.', {
        collection: { ...collection, description: 'Memory section to read; events contains L2 event cards. Omit to search all sections.' },
        view: { type: 'string', enum: ['full', 'cards'], description: 'Default full. For collection events, cards returns only {collection,key,title,timeLabel,participants,memoryRole,summary} in numeric event ID order.' },
        key: { ...string, description: 'One record in collection; with textOffset, continues from nextTextOffset.' },
        ranges: { type: 'array', description: 'Inclusive one-based maintenance ranges. Summary records match their latest responsible batch, even when it extends outside the requested floors; anchors match their own floor. Multiple ranges form a union. Omit for all ranges; [] selects none. Combined with other filters by intersection.',
            items: object({ from: { type: 'integer', minimum: 1, description: 'First floor, inclusive.' },
                to: { type: 'integer', minimum: 1, description: 'Last floor, inclusive, through task.cutoff.' } }, ['from', 'to']) },
        query: { ...string, description: 'Case-insensitive literal text in business values: names, places, titles or descriptions. Internal identifiers and recording metadata are not searched.' },
        cursor: { ...string, description: 'Opaque continuation returned by next. Omit to start reading.' },
        limit: { type: 'integer', minimum: 0, maximum: MEMORY_PAGE_SIZE, description: `Use 0 for total only, with no items or continuation. Default and max ${MEMORY_PAGE_SIZE}.` },
        textOffset: { ...integer, description: 'Character offset within the first serialized item on this page. Default 0. Use returned next arguments to continue.' },
    }),
    tool('SearchSource', 'Find floors whose story text contains a literal phrase, case-insensitive, through task.cutoff. Returns hits {floor,role,name,excerpt} and next (the floor to continue from, or null). An excerpt helps choose floors to read; a miss is not proof of absence.', {
        query: { ...string, description: 'Literal phrase to find in filtered story text, case-insensitive; not a regular expression.' }, from: { type: 'integer', minimum: 1, description: 'First floor searched. Default 1.' },
        limit: { type: 'integer', minimum: 1, maximum: 20, description: 'Maximum hits. Default and max 20.' },
    }, ['query']),
    tool('ReadSource', 'Read floors floor through to, up to ' + SOURCE_PAGE_CHARS
        + ' text characters per call. Returns items {floor,name,role,view,text,excludedCharacters,complete,next} and next (arguments that continue the range, or null). The story view is filtered dialogue; the raw view is the whole message including removed blocks.', {
        floor: { type: 'integer', minimum: 1 }, to: { type: 'integer', minimum: 1, description: 'Last floor, inclusive. Default floor.' },
        offset: { ...integer, description: 'Character offset within the first floor. Default 0.' },
        view: { type: 'string', enum: ['story', 'raw'], description: 'Default story.' },
    }, ['floor']),
    tool('EditMemory', 'Validate and stage one complete edit list atomically for this task. Edits run in list order; a renamed record uses its new key in later edits, and keys stay unique so each edit has one target. References are checked on the final list, so a deletion and corrections to its references can be submitted together in either order. Returns status staged and changed (operation count); these changes are visible to later reads and tools in this task, but are not saved yet. status unchanged with changed: 0 means an empty list or unchanged values. On validation failure returns status needs_fix and rejected:[{entry,field,code,message,expected?}]. expected gives accepted fields, values or type and bounds; unchecked lists checks needing valid input first. The rejected list takes no effect; earlier valid lists remain staged. Send only the fields you want to change. At save time, each supplied field replaces its latest value; other fields keep their current values. The application submits the accumulated valid work once when this task finishes.', {
        edits: { type: 'array', items: edit, description: 'Corrections, deletions and complete event merges; [] when no changes.' },
        note: { ...string, description: 'Optional brief explanation of changes or unresolved issues, in the dialogue language.' },
    }, ['edits']),
    tool('CompleteMaintenance', 'Stage completion of an inclusive floor range. Returns status staged, changed: 0 and task including this task\'s staged completed/pending ranges. Repeating a completed or already staged range returns unchanged. Completion is your declaration of work performed, not proof that every floor was read or every memory is correct. Edits in the same response are validated first; a failed edit prevents that response from staging completion. The application saves completion with the valid edits when this task finishes. This tool leaves the conversation open.', {
        from: { type: 'integer', minimum: 1, description: 'First floor maintained, inclusive.' },
        to: { type: 'integer', minimum: 1, description: 'Last floor maintained, inclusive, through task.cutoff.' },
    }, ['from', 'to']),
];

// Card reviews edit prose only. The existing merge operation owns links and provenance.
function eventCardTools() {
    const read = MEMORY_TOOLS.find(item => item.function.name === 'ReadMemory').function.parameters.properties;
    const events = { ...string, enum: ['events'], default: 'events' };
    const readCards = tool('ReadMemory', 'Read L2 cards in numeric event ID order. originalTotal is the count before this review, total includes staged changes. For excerpts, follow next until the card is complete. A pageId requires acknowledgement via EditMemory before the next page. Look up one card by key without moving the page cursor.', {
        collection: events, view: { ...string, enum: ['cards'], default: 'cards' },
        key: read.key, cursor: read.cursor, limit: { ...read.limit, minimum: 1, description: 'Omit to use the full page size.' }, textOffset: read.textOffset,
    });
    const cardEdit = object({
        collection: events, key: { ...string, description: 'Event key as read.' },
        kind: { ...string, enum: ['edit', 'merge'], default: 'edit' },
        removeIds: { ...strings, description: 'For merge only: list the other event keys, excluding key. Merge consecutive cards in reading order, even across pages. IDs can have gaps. The oldest card keeps its ID, time label and memory role.' },
        patch: object({
            title: fields.events.title,
            summary: { ...string, description: 'Complete replacement text without floor markers. Required for a merge. Preserve unique details from every card, including those found only in a title or time label.' },
        }),
    }, ['key', 'patch']);
    const editCards = tool('EditMemory', 'Stage changes to cards fully read in earlier responses of this review, including every key in removeIds. The application combines source ranges, participants and external causes and redirects references on merge. A rejected batch stages nothing. On staged or unchanged, follow next after acknowledging the page.', {
        edits: { type: 'array', items: cardEdit, description: 'Only changed cards. Use [] to acknowledge an unchanged page.' },
        reviewedPage, note: { ...string, description: 'Brief explanation of changes or unresolved issues.' },
    }, ['edits']);
    return [readCards, editCards, PLAN_WRITE_TOOL, READ_MAINTENANCE_TOOL];
}
