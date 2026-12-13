'use strict';

const { constants } = require('node:fs');
const { open, lstat } = require('node:fs/promises');
const { join } = require('node:path');
const { MAX_BYTES, READ_ERROR, isCharacterReferencePng } = require('../../../providers/novelai/character-reference-contract.cjs');
const { isStoredReferenceFile } = require('../../../shared/reference-image-contract.cjs');

// Host-authenticated directories belong to this signed runtime instance. No
// paths come from the browser, and queued adapters resolve only their own owner.
const directories = new Map();

function registerReferenceDirectory(user) {
    const owner = user?.profile?.handle;
    const directory = user?.directories?.files;
    if (!owner || !directory) throw Object.assign(new Error(READ_ERROR), { status: 403 });
    directories.set(owner, directory);
}

async function readReferenceFile(owner, name, signal) {
    let file;
    try {
        const directory = directories.get(owner);
        if (!directory || !isStoredReferenceFile(name)) throw new Error('Invalid reference owner or name');
        const path = join(directory, name);
        if (!(await lstat(path)).isFile()) throw new Error('Invalid reference file');
        file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | constants.O_NONBLOCK);
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > MAX_BYTES || stat.size <= 24) throw new Error('Invalid reference size');
        const bytes = Buffer.alloc(stat.size);
        let offset = 0;
        while (offset < bytes.length) {
            signal?.throwIfAborted();
            const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
            if (!bytesRead) throw new Error('Truncated reference file');
            offset += bytesRead;
        }
        signal?.throwIfAborted();
        if (!isCharacterReferencePng(bytes)) throw new Error('Invalid reference PNG');
        return bytes.toString('base64');
    } catch (cause) {
        if (signal?.aborted) throw cause;
        throw Object.assign(new Error(READ_ERROR, { cause }), { code: 'character_reference_unreadable' });
    } finally { await file?.close(); }
}

module.exports = { registerReferenceDirectory, readReferenceFile };
