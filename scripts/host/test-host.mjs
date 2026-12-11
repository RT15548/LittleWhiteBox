import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { exportTestHost, installedHostRoot, official, referenceFor } from './official.mjs';

// Suites marked *.host.test.* run against one selected installation. Outside a
// host, materialize its inputs from the pinned default verification version.
export function withTestHost(run) {
    const installed = installedHostRoot();
    if (installed) return run(installed);
    if (process.env.LWB_HOST_ROOT) throw new Error(`LWB_HOST_ROOT 不是酒馆目录：${process.env.LWB_HOST_ROOT}`);

    const reference = referenceFor(official.defaultVerificationVersion);
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lwb-test-host-'));
    try {
        exportTestHost(reference, directory);
        return run(directory);
    } finally {
        fs.rmSync(directory, { recursive: true, force: true });
    }
}
