import { CARD_IMAGE_MODES } from '../card-workspace/asset-image.js';

export const CARD_GALLERY = 'CardGallery';
export const GALLERY_SKILL = Object.freeze({
    id: 'builtin-card-gallery', title: '角色卡图库',
    summary: 'Manage a character gallery, Chinese filenames, groups and references. Export a complete CharX or a separate image ZIP. Use existing workspace images or artwork from DrawImage.',
    path: 'modules/card-gallery/SKILL.md', tools: [CARD_GALLERY],
});
const source = {
    sourcePath: { type: 'string', description: 'Existing local/ image path.' },
    name: { type: 'string', description: 'Readable display name, without the format suffix. Defaults to the source filename on add.' },
    group: { type: 'string', description: 'Group to create or use. Empty string means ungrouped.' },
    key: { type: 'string', description: 'Exact reference from list. Optional on add; defaults to a unique name.' },
};
export const GALLERY_TOOL = { type: 'function', function: {
    name: CARD_GALLERY,
    description: [
        'Manage the current character’s independent image gallery. CardAssets embeds images inside a card.',
        'List first. Returns {ok,avatar,title,version,items:[{key,name,group,mime,width,height,size}]}; pass avatar back to target the same card.',
        'read returns {ok,images} as workspace image files; reference returns {ok,key,html,background,css,js}; check returns {ok,installed,ready,outdated,missing}.',
        'add and replace accept sourcePath or a batch in images. replace uses key and preserves references. rename preserves key unless newKey is supplied. move takes group. remove needs explicit user approval.',
        'Edits save immediately and return {ok,avatar,version,items} for affected images. New references are saved together on the card. export downloads a file and returns {ok,name,size,format}.',
    ].join('\n'),
    parameters: { type: 'object', additionalProperties: false, required: ['action'], properties: {
        action: { type: 'string', enum: ['list', 'read', 'reference', 'check', 'add', 'replace', 'compress', 'rename', 'move', 'remove', 'export'] },
        avatar: { type: 'string', description: 'Card avatar returned by list. Required for edits and export.' },
        format: { type: 'string', enum: ['zip', 'charx'], description: 'For export: zip (default) contains only the gallery. charx contains the saved character, avatar and entire gallery in one file.' },
        ...source,
        images: { type: 'array', minItems: 1, items: { type: 'object', additionalProperties: false, required: ['sourcePath'], properties: source } },
        optimize: { type: 'boolean', description: 'Optimize only exported copies.' },
        strip: { type: 'boolean', description: 'Remove supported text, EXIF and XMP metadata from exported gallery copies.' },
        keys: { type: 'array', minItems: 1, items: { type: 'string' }, description: 'Compress several exact reference names in one action, retaining originals in local history.' },
        newKey: { type: 'string', description: 'Changes references in the pack. Existing page code must be updated separately.' },
        mode: { type: 'string', enum: CARD_IMAGE_MODES, description: 'Default auto on add or replace. compress requests WebP.' },
        quality: { type: 'number', minimum: 0, maximum: 1 },
        maxEdge: { type: 'integer', minimum: 1, description: 'Maximum long edge in pixels. Defaults to original resolution.' },
    } },
} };
