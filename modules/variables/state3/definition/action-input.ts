import type { Action, Definition, Path, Target } from '../types.js';
import { contains, overlaps } from '../engine/data.js';
import { parameterPaths } from './references.js';

// A later read of a value supplied by an earlier step is internal to the action.
export function compileInputs(action: Action, definition: Definition, targets: Target[], origin: Path) {
    const written: Path[] = [], possible: Path[] = [], required: Path[] = [];
    const raw = (path: Path) => !written.some(prior => contains(prior, path));
    const steps = action.conversions.map(({ path, value }, index) => {
        possible.push(...parameterPaths(value, definition).filter(raw));
        required.push(...parameterPaths(value, definition, true).filter(raw));
        const parents = Math.min(path.length, ...written.filter(prior => contains(prior, path)).map(prior => prior.length)) - 1;
        if (parents > 0) {required.push(path.slice(0, parents));}
        const needed = required.some(read => overlaps(read, path) && read.length >= path.length);
        const supplied = !needed && !possible.some(read => overlaps(read, path));
        written.push(path);
        return { path, value, parents, needed, supplied, origin: [...origin, 'conversions', String(index)] };
    });
    const selectors = new Map<string, Path[]>();
    for (const { name, under, choices } of targets) {
        const paths = under ? [...selectors.get(under)!] : [];
        const tagged = new Set(choices.map(choice => choice.name)).size > 1;
        if (tagged) {paths.push([name, 'scope']);}
        if (choices.some(choice => choice.kind !== 'at')) {paths.push(tagged ? [name, 'key'] : [name]);}
        selectors.set(name, paths);
    }
    return { steps, selectors };
}
