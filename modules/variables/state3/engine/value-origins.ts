import type { CompiledAction, Path, Pattern, Source } from '../types.js';
import { intersects } from '../definition/references.js';
import { fixedInput, inputKey } from './input-domain.js';
import { contains, equal } from './data.js';
import { PathIndex } from './dependencies.js';

export interface InputRef { operation: number; path: Path; action?: CompiledAction }

interface Part {
    input?: InputRef;
    computed?: InputRef[];
    key?: InputRef[];
    source?: Source['kind'];
    origin?: Path;
}
interface Entry extends Part { path: Path }
/** A copied object carries just its base and sparse overrides, frozen at read time. */
export interface Evidence extends Part { children?: Entry[] }

function uniqueInputs(inputs: InputRef[]) {
    return [...new Map(inputs.map(input => [inputKey(input), input])).values()];
}

export function contributors(value: Evidence, filter = true): InputRef[] {
    const sources = [value, ...value.children ?? []].flatMap(part => part.input ? [part.input] : part.computed ?? []);
    if (!filter) {return uniqueInputs(sources);}
    return uniqueInputs(sources.filter(ref => !fixedInput(ref)));
}

/** Keep compiled definitions private. Feedback addresses the original batch, not a derived field. */
export function responsibility(inputs: InputRef[]) {
    const refs = uniqueInputs(inputs);
    if (!refs.length) {return { blame: 'definition' };}
    const parameters = refs.filter(ref => ref.action).map(ref => ref.path);
    const positions = refs.map(({ operation, path, action }) => ({ operation, path: action ? ['params', ...path] : path }));
    return { blame: 'input', inputs: positions, ...(parameters.length ? { parameterInputs: parameters } : {}) };
}

export class ValueOrigins {
    private index = new PathIndex<Entry>();
    private conditional?: Set<Pattern>;

    // An input-dependent trigger skipped this time can replace a direct copy
    // on resubmission. Its target's final bounds need not hold for the input.
    skipped(writes: Pattern[]) {
        this.conditional ??= new Set();
        for (const write of writes) {this.conditional.add(write);}
    }

    direct(path: Path) {
        for (const write of this.conditional ?? []) {
            if (intersects(write, path)) {return;}
        }
        return this.read(path).input;
    }

    // Only surviving copies of this exact submitted operand share its bounds.
    // A copied parent may have handed one child off to a later writer.
    *copiesOf(ref: InputRef) {
        for (const { path, input } of this.index.overlap([])) {
            if (!input || input.operation !== ref.operation || !contains(input.path, ref.path)) {continue;}
            const child = [...path, ...ref.path.slice(input.path.length)];
            const owner = this.direct(child);
            if (owner?.operation === ref.operation && equal(owner.path, ref.path)) {yield child;}
        }
    }

    write(path: Path, { children, ...base }: Evidence) {
        for (const old of [...this.index.overlap(path)]) {
            if (contains(path, old.path)) {this.index.remove(old.path, old);}
        }
        this.index.add(path, { ...base, path });
        for (const child of children ?? []) {
            const address = [...path, ...child.path];
            this.index.add(address, { ...child, path: address });
        }
    }

    read(path: Path, aspect?: 'length' | 'exists'): Evidence {
        let owner: Entry | undefined;
        const children: Entry[] = [];
        for (const entry of this.index.overlap(path, 0, !aspect)) {
            if (contains(entry.path, path)) {owner = entry;}
            else {children.push({ ...entry, path: entry.path.slice(path.length) });}
        }
        const { path: prefix, ...part } = owner ?? { path: [] };
        if (prefix.length < path.length) {
            delete part.key;
            if (part.input) {part.input = { ...part.input, path: [...part.input.path, ...path.slice(prefix.length)] };}
        }
        if (aspect === 'exists' && part.key) {return { computed: part.key };}
        if (aspect) {return { computed: contributors(part) };}
        return children.length ? { ...part, children } : part;
    }
}
