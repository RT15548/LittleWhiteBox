import test from 'node:test';
import assert from 'node:assert/strict';
import { compile, getPotentialNovelReferenceFiles, getSelectedNovelReferenceFiles } from '../compiler.js';
import { resolvePresetVibes } from '../vibe.js';
import { exportPreset, parsePresetData } from '../cloud-presets.js';
import { detectPresentCharacters } from '../../../shared/present-characters.js';
import { parseSubmittedScenePlan } from '../../../shared/scene-plan-contract.js';
import { duplicateCharacters, exportCharacters, normalizeCharacterLibrary, parseCharacterImport } from '../../../shared/character-library.js';
import { referenceForProvider } from '../../../shared/character-reference.js';
import projection from '../../../server/draw-runs/projection.js';
import { continuityAfterTagEdit } from '../../../shared/character-continuity.js';
import { mergeNovelDrawProviderSettingsIntoStorageRoot } from '../../../shared/draw-settings.js';

const first = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745011.png';
const second = 'lwb-novel-character-ref-0b2cde11-542d-474d-8bea-962ac6745012.png';
const library = normalizeCharacterLibrary({ characters: [
    { id: 'a', name: 'Alice', aliases: ['Ace'], appearance: 'silver hair', novelReferenceFile: first },
    { id: 'b', name: 'Bea', appearance: 'brown hair', novelReferenceFile: second },
    { id: 'c', name: 'Cory', appearance: 'blue hair' },
] });

const roster = detectPresentCharacters('Ace, Bea and Cory are all mentioned.', library, { includeLibraryIdentity: true });
const { tasks } = parseSubmittedScenePlan({ toolCalls: [{ name: 'submit_scene_plan', arguments: {
    images: [['Ace', 'Cory'], ['Bea'], ['Alice', 'Bea'], ['Cory']].map(names => ({
        scene: 'doorway', insert_after: 1, characters: names.map(name => ({ name })),
    })),
} }] }, { presentCharacters: roster, sceneSource: { points: [{ number: 1, offset: 0 }] } });
const recipe = {
    params: { model: 'nai-diffusion-5-full' }, knownCharacters: library.characters,
    seeds: [1, 2, 3, 4], requestDelay: { min: 0, max: 0 }, timeout: 30000, autoLearnEnabled: false, autoLearnMode: 'new_only',
};
const selected = batch => batch.items.map(item => item.request.characterReferenceFile ?? null);

// Acceptance: each image uses the sole pictured character's photo or none;
// exclusion/identity survives redraw and renames. Cost: wrong paid images.
test('references follow actual cast per image and carried IDs, never prose mentions or renamed characters', () => {
    const batch = compile(tasks, recipe);
    assert.deepEqual(selected(batch), [first, second, null, null]);
    const extra = first.replace('5011', '5013');
    const withExtras = structuredClone(recipe);
    withExtras.knownCharacters[0].characterReference.extraFiles = [extra];
    assert.deepEqual(selected(compile(tasks, withExtras)), [first, second, null, null]);
    assert.deepEqual(getPotentialNovelReferenceFiles(roster, withExtras), [first, second]);
    assert.deepEqual(getSelectedNovelReferenceFiles([tasks[0]], recipe), [first]);
    assert.deepEqual(getSelectedNovelReferenceFiles([tasks[2], tasks[3]], recipe), []);
    const metadata = batch.artifacts.map(projection.buildDisplayMetadata);
    assert.equal(JSON.stringify(metadata).includes(first), false);
    const redraw = { scene: 'redraw', chars: metadata[0].continuityChars, characterPrompts: metadata[0].characterPrompts };
    const renamed = { ...recipe, knownCharacters: [{ ...library.characters[0], name: 'New name' }] };
    assert.deepEqual(selected(compile([redraw], renamed)), [first]);
    assert.deepEqual(selected(compile([{ ...redraw, chars: [{ name: 'Alice' }] }], recipe)), [null]);
    assert.deepEqual(selected(compile([redraw], { ...recipe, knownCharacters: [] })), [null]);
});

// Acceptance: V4.5 sends at most one reference mode, preferring Vibe by default.
// Cost: rejected paid requests or silently changed image inputs.
test('V4.5 only switches away from active Vibes for a single opted-in reference', () => {
    const v45 = { ...recipe, params: { model: 'nai-diffusion-4-5-full' },
        vibeReferences: [{ name: 'Night', encoding: 'test-encoding', strength: .6 }] };
    assert.deepEqual(selected(compile(tasks, v45)), [null, null, null, null]);
    const chosen = compile(tasks, { ...v45, preferCharacterReference: true });
    assert.deepEqual(selected(chosen), [first, second, null, null]);
    assert.deepEqual(chosen.items.map(({ request }) => Boolean(request.payload.parameters.reference_image_multiple_cached)),
        [false, false, true, true]);
    assert.deepEqual(selected(compile(tasks, { ...v45, vibeReferences: [] })), [first, second, null, null]);
    assert.deepEqual(selected(compile(tasks, { ...v45, params: { model: 'nai-diffusion-4-full' } })), [null, null, null, null]);
});

// Acceptance: private bindings persist locally but never travel with library
// exports/imports. Cost: leaked private references or lost saved bindings.
test('a private reference survives settings normalization without entering a character-library export or import', () => {
    assert.equal(library.characters[0].novelReferenceFile, first);
    assert.deepEqual(library.characters[0].characterReference, { file: first, providers: ['novelai'] });
    assert.equal(referenceForProvider(library.characters[0], 'openai'), undefined);
    const optIn = normalizeCharacterLibrary({ characters: [{ ...library.characters[0],
        characterReference: { file: first, providers: ['gemini', 'openai', 'openai', 'unknown'] } }] });
    assert.equal(optIn.characters[0].novelReferenceFile, undefined);
    assert.equal(referenceForProvider(optIn.characters[0], 'gemini'), first);
    assert.equal(referenceForProvider(optIn.characters[0], 'openai'), first);
    assert.deepEqual(selected(compile([tasks[0]], { ...recipe, knownCharacters: optIn.characters })), [null]);
    assert.equal(duplicateCharacters(optIn, ['a']).library.characters[1].characterReference, undefined);
    const exported = exportCharacters(library);
    assert.equal(JSON.stringify(exported).includes(first), false);
    exported.characters[0].novelReferenceFile = first;
    exported.characters[0].characterReference = optIn.characters[0].characterReference;
    assert.equal(parseCharacterImport(exported).entries[0].character.characterReference, undefined);
    assert.equal(parseCharacterImport(exported).entries[0].character.novelReferenceFile, undefined);
});

test('editing a character prompt invalidates clothes memory but preserves the two-reference exclusion on redraw', () => {
    const [record] = compile([tasks[2]], recipe).artifacts.map(projection.buildDisplayMetadata);
    const characterPrompts = record.characterPrompts.map((prompt, index) => index === 0
        ? { ...prompt, prompt: 'new coat' }
        : prompt);
    const chars = continuityAfterTagEdit(record, characterPrompts);
    assert.equal(chars[0].costumeOmitted, true);
    assert.deepEqual(selected(compile([{ scene: 'redraw', chars, characterPrompts }], recipe)), [null]);
    assert.deepEqual(selected(compile([{ scene: 'redraw', chars, characterPrompts }], {
        ...recipe, knownCharacters: [library.characters[0]],
    })), [first]);
});

// Acceptance: planning retains only files its pictured cast could use.
// Cost: a selected reference disappearing before the image request starts.
test('planning holds only possible cast references allowed by the model and usable Vibe priority', () => {
    const v45 = { ...recipe, params: { model: 'nai-diffusion-4-5-full' },
        vibeReferences: [{ name: 'Night', encoding: 'test-encoding' }] };
    assert.deepEqual(getPotentialNovelReferenceFiles(roster, v45), []);
    assert.deepEqual(getPotentialNovelReferenceFiles(roster, { ...v45, preferCharacterReference: true }), [first, second]);
    assert.deepEqual(getPotentialNovelReferenceFiles([roster[2]], recipe), []);
    assert.deepEqual(getPotentialNovelReferenceFiles(roster, { ...v45, params: { model: 'nai-diffusion-4-full' } }), []);
});

// Acceptance: only an encoding for the chosen model + info value participates
// in reference selection; V5 sends no Vibes. Cost: invalid/incorrect paid inputs.
test('Vibe selection resolves current encodings and leaves a photo usable when no Vibe can be sent', () => {
    const preset = { params: { model: 'nai-diffusion-4-5-full' }, vibe: { selections: [{ id: 'night', enabled: true }] } };
    const item = { id: 'night', infoExtracted: 1, encodings: { 'v4-5full@1.00': 'encoded' } };
    const usable = value => resolvePresetVibes(value, { singles: [item] }).references;
    assert.equal(usable(preset).length, 1);
    item.infoExtracted = .5;
    assert.equal(usable(preset).length, 0);
    assert.deepEqual(selected(compile([tasks[0]], { ...recipe, ...preset, vibeReferences: usable(preset) })), [first]);
    item.infoExtracted = 1;
    assert.equal(usable({ ...preset, params: { model: 'nai-diffusion-5-full' } }).length, 0);
    assert.equal(usable({ ...preset, params: { model: 'nai-diffusion-4-5-curated' } }).length, 0);
    assert.equal(usable({ ...preset, vibe: { selections: [{ id: 'night', enabled: false }] } }).length, 0);
});

// Acceptance: saving retains purchased Vibe encodings; preset sharing carries
// only the priority. Cost: lost paid encodings or private-file disclosure.
test('saving a Vibe library retains its originals and encodings, and a preset shares its priority without private files', () => {
    const vibeLibrary = { singles: [{ id: 'night', image: 'png-data', encodings: { v4_5: 'paid-encoding' } }], groups: [] };
    assert.deepEqual(mergeNovelDrawProviderSettingsIntoStorageRoot({}, { vibeLibrary }).vibeLibrary, vibeLibrary);
    const preset = { name: 'Test', params: { model: 'nai-diffusion-4-5-full' },
        vibe: { preferCharacterReference: true }, novelReferenceFile: first };
    const exported = exportPreset(preset, null, { interactive: false });
    assert.equal(JSON.stringify(exported).includes(first), false);
    assert.equal(parsePresetData(exported, () => 'import-id').preset.vibe.preferCharacterReference, true);
});
