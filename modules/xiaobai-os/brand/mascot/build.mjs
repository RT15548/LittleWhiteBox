import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { generated, outputRoot } from '../../../../scripts/build/output-root.mjs';
import { renderMascotSvg } from './svg.ts';

for (const view of ['portrait', 'mark']) {
    const target = path.join(outputRoot, generated[view]);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, renderMascotSvg(view));
}
