import type { Schema } from '../types.js';
import { indexSchemaResources } from '../../../../shared/json-schema-resources.js';

/**
 * Resolve action-local resources before embedding. Local pointers and names become
 * pointers into the write declaration; resource IDs can then be removed without
 * collisions between independent actions. No external resource is fetched.
 */
export function embedSchema(schema: Schema, location: string, preserveTargets = false): Schema {
    const resources = indexSchemaResources(schema);
    const base = preserveTargets ? location + '/definitions/output' : location;
    let referenced = false;
    const embedded = resources.rewrite((node: Record<string, unknown>, entry: { schema: Schema; base: string }) => {
        if (typeof node.$ref === 'string') {
            const target = resources.resolve(node.$ref, entry.schema);
            if (target) {referenced = true;}
            node.$ref = target ? base + target.path.split('/').map(encodeURIComponent).join('/') : new URL(node.$ref, entry.base).href;
        }
        delete node.$id;
        delete node.$anchor;
        return node;
    }) as Schema;
    if (!preserveTargets || !referenced || typeof embedded === 'boolean') {return embedded;}
    // Conversions can replace an entire property that other parameters reference.
    // Anchor those pointers in the pre-projection schema, including recursive refs.
    const { definitions: _definitions, $defs: _defs, ...input } = embedded;
    return { ...structuredClone(input), definitions: { output: embedded } };
}
