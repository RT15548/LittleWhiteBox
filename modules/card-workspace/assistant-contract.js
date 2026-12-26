import { CARD_FIELDS, TEXT_FIELDS } from './files.js';
import { CHECKS_DIR, DESIGN_FILE, WORK_FILE } from './project-paths.js';
import { CARD_IMAGE_DEFAULTS, CARD_IMAGE_MODES } from './asset-image.js';
import { CARD_GALLERY } from '../card-gallery/assistant-contract.js';

export const CARD_FILES = 'CardFiles';
export const CARD_SAVE_RECOVERY = 'Successful files are already saved. Ask which version to keep for the conflicting files. Keeping the saved version takes no action and leaves the workspace drafts intact. If the user chooses the drafts, retry just those paths with overwritePaths.';
export const CARD_ASSETS = 'CardAssets';
export const SET_CARD_AVATAR_ACTION = 'setAvatar';

export const CARD_SKILL = Object.freeze({
    id: 'builtin-card-files', title: '小白X角色卡制作',
    summary: 'Write or revise characters, world settings, dialogue, greetings and narrative style; create or edit character cards. Supports brainstorming and drafting directly in conversation as well as working with card files. The skill covers content writing, prompt organization, CardFlow design notes and card writeback. Read builtin-card-frontend for presentation and builtin-state3 or builtin-state2 for gameplay state.',
    path: 'modules/card-workspace/skill/SKILL.md',
    tools: [CARD_FILES, CARD_ASSETS, CARD_GALLERY],
});

export const FRONTEND_SKILL = Object.freeze({
    id: 'builtin-card-frontend', title: '角色卡前端与交互',
    summary: 'Design story presentation, supporting panels or an integrated play interface. Connect scene entry, reading, player actions and feedback while reusing host chat, variable controls and image operations. Includes a complete integrated-card example; gameplay rules belong to the variable skills.',
    path: 'modules/card-workspace/skill/frontend/SKILL.md',
    tools: [CARD_FILES, CARD_ASSETS, CARD_GALLERY],
});

// Field names are derived from the same projection used by CardFiles.
const CARD_FILE_GUIDE = `# Character card files

## The card and its working copy
CardFiles open returns the selected card's root, avatar, name and a directory of files with their names and kinds. These names also appear in the user's workspace. Refer to entries, regexes and tasks by name when discussing edits. An existing folder is reused with its edits intact. The Assistant workspace persists across conversations and reloads. Workspace edits become live card changes only through CardFiles save.

## Edit files
Read and search with scope local. Write creates files; apply_patch changes parts of existing files. The same files are editable in the workspace UI, with original/current/diff views and a writeback button. Save receives file paths, not file contents. Work in the root returned by open.

## File locations
Opening updates clean private files individually and clean variable rules as one package. Preserve desired draft text before using refresh to replace it with saved content. After renaming a trial within ${CHECKS_DIR}/, save the new path to finish the rename. Saving a blank private file removes its account copy.
card.json contains ${CARD_FIELDS.join(', ')} and world (the primary linked lorebook name). Other extensions remain on the card untouched.
${TEXT_FIELDS.map(key => `${key}.md`).join(', ')} map to the corresponding card fields. Empty text fields are omitted on import; Write can create them at these paths.
message/0.md is the first greeting. Consecutive numbers starting at 1 are alternate greetings. Append at the next number to add a greeting.
world_book/<book-name>/<entry-name>.md contains one whole worldbook entry. A new book is created when its first entry is saved. Set world in card.json to link a primary book. Existing shared lorebook edits affect its other users too.
regex/<regex-name>.md contains one whole scoped regex, including its replacement text.
tasks/<task-name>.md contains one whole LittleWhiteBox task, including its complete commands and taskjs wrappers when used.
variables/definition.json, variables/functions/<name>.js, variables/tools/<name>.js and variables/scripts/{prepare,calculate,committed}.js hold the variable 3.0 rule bundle; ReadSkill builtin-state3 describes them. Saving or refreshing any variable file handles this complete package, including removed source files.
Card paths keep Chinese, other Unicode names and spaces readable. Reuse paths returned by the tools. Literal percent signs, path separators and control characters inside a name are percent-escaped; the same path works with Read, Write, apply_patch and CardFiles.

## Entry, regex and task documents
Each document starts with a JSON header between two lines containing exactly ---; the body begins on the next line and stays literal text. The header has id, name and settings. id is the saved entry's numeric UID for worldbooks or string ID for regexes/tasks. name is the entry comment, regex scriptName or task name. settings contains the other settings; the text after the header is content, replaceString or commands respectively.
Keep an existing id when renaming or editing. A new document uses an unused nonnegative integer id within its book, or a distinct string id for a regex/task. Omitted settings preserve saved values. One save submits both settings and body together. Edit name to rename an item; after writeback the returned path follows the name. Same-name items have distinct paths and IDs.

## Write back and continue
CardFiles save applies only named files and returns one result per file, including saved, unchanged and error. It does not execute task scripts or reset chat variables. Unfinished scripts can be saved. Missing workspace files do not delete card content. A partial failure leaves successful writes in place and failed files editable; retry only the failed files after correcting them.

`;

export function cardSkillContent(body, pluginPath) {
    const directory = `${pluginPath}/${CARD_SKILL.path.slice(0, CARD_SKILL.path.lastIndexOf('/'))}`;
    return `${body.trim()}\n\n## Instance source paths\nSkill directory: ${directory}/\nPlugin source root: ${pluginPath}/\nRead these paths with project scope. Relative links resolve from the directory of the document containing them; drop any #anchor before reading the file.\n\n${CARD_FILE_GUIDE}`;
}

export function frontendSkillContent(body, pluginPath) {
    const directory = `${pluginPath}/${FRONTEND_SKILL.path.slice(0, FRONTEND_SKILL.path.lastIndexOf('/'))}`;
    return `${body.trim()}\n\n## Instance source paths\nSkill directory: ${directory}/\nPlugin source root: ${pluginPath}/\nRead these paths with project scope. Relative links resolve from their containing document; omit #anchors when reading. For card file layouts and writeback, read builtin-card-files.`;
}

export const CARD_TOOL = Object.freeze({ type: 'function', function: {
    name: CARD_FILES,
    description: [
        'Work with the selected SillyTavern character card: open, save or refresh its workspace files, or set its cover image.',
        'Edit the opened files with Read, Write and apply_patch; ReadSkill builtin-card-files describes the file layout.',
        'open returns {root, avatar, name, files:[{path, name, kind, book?}], reused, warnings?:[{path,message}]}. reused means the workspace already existed. Check warnings for unavailable files and conflicts before relying on saved progress. When rules diverge, trial results describe the local draft only.',
        `Private to this account, outside card exports: ${DESIGN_FILE} (author decisions), ${WORK_FILE} (current work and evidence), ${CHECKS_DIR}/*.json (reusable trials). For substantial work, save milestones with this tool. When resuming after a summary or interruption, read the relevant note and tests if needed to continue.`,
        'save returns {ok, results:[{path, fromPath?, saved, unchanged?, hasUnsavedEdits?, missingActivationConfig?, error?, conflict?, unconfirmed?}], note?}. unconfirmed means the server may have saved the change. Check the saved card before retrying; refresh replaces drafts. A conflict identifies a missing original or a changed saved version; note gives recovery steps for the conflicting paths. path is the current file path; fromPath identifies the previous path after a rename. unchanged means the draft already matches the saved copy. hasUnsavedEdits marks a newer edit or removal in the workspace; it remains intact.',
        'missingActivationConfig flags an enabled worldbook entry without constant, vector, keyword or a recognized @@activate decorator, including unchanged saves. Check its intended activation: external scripts can activate entries too. If ordinary worldbook triggering is intended, set keywords or constant in the document header settings and save.',
        'refresh replaces the named workspace files with their saved copies and returns {paths, refreshed:true}.',
        'setAvatar saves one workspace image as the selected card\'s cover and chat avatar. Returns {ok:true, avatar, name, sourcePath} after verifying the saved picture.',
        'previewRefreshFailed:true means the cover is saved but the page needs a refresh to display it.',
        'Use setAvatar when the user asks to apply a cover. Showing cover candidates leaves the card unchanged. For a newly drawn cover, open the target card before drawing and keep its avatar for the write.',
        'For “上一张” or “第二张”, use the workspace path and image order from the referenced result in this conversation. Ask which image when the reference is ambiguous.',
    ].join('\n'),
    parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['open', 'save', 'refresh', SET_CARD_AVATAR_ACTION] },
        paths: { type: 'array', items: { type: 'string' }, description: 'Exact local workspace paths for save or refresh. Send related files together. Variable files are handled as one rule package.' },
        overwritePaths: { type: 'array', items: { type: 'string' }, description: 'For save: subset of paths whose workspace version the user explicitly chose over the saved version. Other paths retain normal conflict checks. Individual variable files cannot overwrite their rule package.' },
        avatar: { type: 'string', description: 'Target card identifier returned by open. Required for setAvatar; the card must still be selected.' },
        sourcePath: { type: 'string', description: 'Exact workspace image path (local/…). Required for setAvatar.' },
    }, required: ['action'], additionalProperties: false },
} });

const imageFields = {
    key: { type: 'string', maxLength: 80, pattern: '^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$', description: 'Image key used by the card frontend.' },
    sourcePath: { type: 'string', description: 'Workspace PNG, JPEG, WebP or GIF path.' },
    mode: { type: 'string', enum: CARD_IMAGE_MODES, description: `Default auto tries WebP for PNG/JPEG from ${CARD_IMAGE_DEFAULTS.minBytes / 1024} KiB and keeps the smaller copy. webp forces static conversion. original keeps exact bytes and takes no quality or size options.` },
    quality: { type: 'number', minimum: 0, maximum: 1, description: `WebP quality. Default ${CARD_IMAGE_DEFAULTS.quality}. Explicit quality re-encodes static images including WebP, even if larger.` },
    maxEdge: { type: 'integer', minimum: 1, description: 'Limit the long edge in pixels, even if resizing increases file size. Omit to keep source dimensions.' },
};

export const CARD_ASSETS_TOOL = Object.freeze({ type: 'function', function: {
    name: CARD_ASSETS,
    description: [
        'Manage portable images for the current character card. Open its working copy with CardFiles first.',
        'list returns {ok,status,tasks:[{taskPath,name,runtime,assets}],errors:[{taskPath,error}]}. It checks all task files in the open root unless taskPath is provided. Malformed files appear in errors; status is partial when usable image tasks remain, failed when only errors remain, otherwise success.',
        'set copies one image or an images batch into the card draft, replacing matching keys. It creates a dedicated loader at a new taskPath. Conversion runs locally on a copy. GIF and animated images keep their original bytes. read and remove take one key. remove clears it from the draft and returns {ok,taskPath,runtime,asset?,unchanged,draft:true,requiresWriteback:true}.',
        'set returns {ok,taskPath,runtime,asset?,results:[{asset,sourcePath,originalSize,converted,reason?,unchanged}],draftImageBytes?,unchanged,draft:true,requiresWriteback:true}. asset is also present for a single key. originalSize is in bytes; reason explains why the source was retained. draftImageBytes totals images across this card’s draft tasks when all can be read. unchanged means the draft already matched. These are workspace-only receipts.',
        'read opens an existing key as an image for inspection and returns {ok,asset,runtime,images}. The images entries are workspace image references.',
        'An asset is {key,digest,mime,size}; size is in bytes. A runtime is {taskId,reference,readyEvent}; reference is a host-page JavaScript expression for the loader.',
        'CardFiles save of taskPath embeds the draft images in the card. The loader and images travel in the exported card.',
        'A damaged saved entry stays on the card while other keys are edited. Errors identify its task and position. Use set or remove for a unique key; for a missing or duplicate key, edit only the reported entry in the task document.',
    ].join('\n'),
    parameters: { type: 'object', properties: {
        action: { type: 'string', enum: ['list', 'set', 'remove', 'read'] },
        rootPath: { type: 'string', description: 'Root returned by CardFiles open.' },
        taskPath: { type: 'string', description: 'Dedicated image task path under tasks/ in that root. Required for set, remove and read; optional for list. For the first set, choose a new .md task path.' },
        ...imageFields,
        images: { type: 'array', minItems: 1, description: 'For set, supply key and sourcePath directly or use images to stage a batch together. Each item has a distinct key and its own conversion options.',
            items: { type: 'object', required: ['key', 'sourcePath'], additionalProperties: false, properties: imageFields } },
    }, required: ['action', 'rootPath'], additionalProperties: false },
} });
