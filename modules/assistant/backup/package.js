import { zipSync, unzipSync, strToU8, strFromU8 } from '../../../libs/fflate.mjs';
import { sha256 } from '../../../libs/js-sha256.mjs';
import { validateLocalSourcesSnapshot, normalizeLocalSourceFile } from '../shared/local-workspace-kernel.js';
import { CARD_ROOT } from '../../card-workspace/paths.js';
import { workspaceImageReferences } from '../shared/workspace-state.js';
import { BACKUP_COPY as C } from './copy.js';
import { BACKUP_MAX_BYTES } from './limits.js';
import { planIssue, validPlanSteps } from '../shared/plan-contract.js';

const FORMAT = 'littlewhitebox-assistant-backup';
const VERSION = 1;
const CONTENT = 'assistant.json';
const MANIFEST = 'manifest.json';
const imageName = i => `images/${i}`;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const strings = value => Array.isArray(value) && value.every(s => typeof s === 'string');
function requireValid(condition) { if (!condition) throw new Error(C.invalid); }
class BackupSizeError extends Error {}
function checkSize(size) { if (size > BACKUP_MAX_BYTES) throw new BackupSizeError(C.tooLarge); }
function readJson(bytes) {
    try { return JSON.parse(strFromU8(bytes)); } catch { throw new Error(C.invalid); }
}

function validate(data) {
    requireValid(record(data) && Array.isArray(data.messages) && Array.isArray(data.plans)
        && Array.isArray(data.compactions) && data.compactions.every(record) && strings(data.archivedSkillIds)
        && Array.isArray(data.localSources) && strings(data.deletedCardFiles));
    for (const m of data.messages) {
        requireValid(record(m) && ['user', 'assistant', 'tool', 'notice'].includes(m.role) && typeof m.content === 'string'
            && !m.streaming && !m.approvalRequest && !('sessionId' in m) && !('order' in m)
            && (m.compactionEpoch === undefined || Number.isSafeInteger(m.compactionEpoch) && m.compactionEpoch >= 0 && m.compactionEpoch <= data.compactions.length)
            && (m.toolCalls === undefined || Array.isArray(m.toolCalls) && m.toolCalls.every(c => record(c) && typeof c.id === 'string' && typeof c.name === 'string' && typeof c.arguments === 'string'))
            && (m.thoughts === undefined || Array.isArray(m.thoughts) && m.thoughts.every(t => record(t) && typeof t.text === 'string'))
            && (m.attachments === undefined || Array.isArray(m.attachments) && m.attachments.every(a => record(a) && a.kind === 'image' && typeof a.name === 'string')));
    }
    for (const checkpoint of data.compactions) {
        if (checkpoint.plan !== undefined) {
            const plan = checkpoint.plan;
            requireValid(record(plan) && validPlanSteps(plan.steps) && plan.steps.length > 0
                && (plan.goal === undefined || !planIssue(plan))
                && (plan.throughUser === undefined || plan.throughUser === true)
                && (plan.inHistory === undefined || plan.inHistory === true));
        }
        if (checkpoint.turnStart?.planSteps !== undefined) requireValid(validPlanSteps(checkpoint.turnStart.planSteps));
        if (checkpoint.turnStart?.plan !== undefined) {
            const prior = checkpoint.turnStart.plan;
            requireValid(record(prior) && (prior.goal === undefined ? validPlanSteps(prior.steps) : !planIssue(prior)));
        }
    }
    const ids = new Set();
    for (const p of data.plans) {
        requireValid(record(p) && typeof p.id === 'string' && p.id && !ids.has(p.id) && !('sessionId' in p)
            && typeof p.title === 'string' && typeof p.status === 'string');
        ids.add(p.id);
    }
    const images = new Map();
    for (const source of data.localSources) {
        requireValid(record(source) && typeof source.sourceId === 'string' && source.sourceId && typeof source.rootPath === 'string'
            && Array.isArray(source.files) && strings(source.directories));
        for (const f of source.files) {
            const normalized = record(f) && normalizeLocalSourceFile(f);
            requireValid(normalized && normalized.path === f.path && (f.kind === 'image' || typeof f.content === 'string'));
            if (f.kind !== 'image') continue;
            const previous = images.get(f.blobId);
            requireValid(!previous || previous.mimeType === f.mimeType && previous.sizeBytes === f.sizeBytes);
            images.set(f.blobId, f);
        }
    }
    requireValid(validateLocalSourcesSnapshot(data.localSources).ok
        && data.deletedCardFiles.every(path => path.startsWith(CARD_ROOT) && !path.includes('..')));
    return [...workspaceImageReferences(data.localSources).values()];
}

export async function encodeBackup({ data, blobs }) {
    const refs = validate(data);
    requireValid(refs.length === blobs.length);
    const json = strToU8(JSON.stringify(data));
    const files = { [CONTENT]: json };
    const hashes = { [CONTENT]: sha256(json) };
    let size = json.length;
    for (const [i, blob] of blobs.entries()) {
        requireValid(blob instanceof Blob && blob.size === refs[i].sizeBytes && blob.type === refs[i].mimeType);
        size += blob.size;
    }
    checkSize(size);
    for (const [i, blob] of blobs.entries()) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const name = imageName(i);
        hashes[name] = sha256(bytes);
        files[name] = [bytes, { level: 0 }];
    }
    files[MANIFEST] = strToU8(JSON.stringify({ format: FORMAT, version: VERSION, hashes }));
    checkSize(size + files[MANIFEST].length);
    const zip = zipSync(files, { level: 1 });
    checkSize(zip.length);
    return zip;
}

export function decodeBackup(zip) {
    checkSize(zip.byteLength);
    let files, size = 0;
    const names = new Set();
    try {
        files = unzipSync(zip, { filter(entry) {
            requireValid(!names.has(entry.name) && (entry.name === MANIFEST || entry.name === CONTENT || /^images\/\d+$/.test(entry.name)));
            names.add(entry.name);
            size += entry.originalSize;
            checkSize(size);
            return true;
        } });
    } catch (error) { throw error instanceof BackupSizeError ? error : new Error(C.invalid, { cause: error }); }
    requireValid(files[MANIFEST] && files[CONTENT]);
    const manifest = readJson(files[MANIFEST]);
    requireValid(manifest?.format === FORMAT);
    if (manifest.version !== VERSION) throw new Error(C.version);
    requireValid(record(manifest.hashes) && names.size === Object.keys(manifest.hashes).length + 1);
    for (const name of names) if (name !== MANIFEST) requireValid(sha256(files[name]) === manifest.hashes[name]);
    const data = readJson(files[CONTENT]);
    const refs = validate(data);
    requireValid(names.size === refs.length + 2);
    const blobs = refs.map((ref, i) => {
        const bytes = files[imageName(i)];
        requireValid(bytes && bytes.byteLength === ref.sizeBytes);
        return new Blob([bytes], { type: ref.mimeType });
    });
    return { data, blobs };
}
