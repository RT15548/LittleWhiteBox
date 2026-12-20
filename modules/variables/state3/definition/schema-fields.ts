import type { ErrorObject } from 'ajv';
import type { ParameterIssue, Path, Schema } from '../types.js';
import { indexSchemaResources } from '../../../../shared/json-schema-resources.js';

export const pointerPath = (pointer: string): Path => pointer.split('/').slice(1).map(key => key.replaceAll('~1', '/').replaceAll('~0', '~'));
type Node = Record<string, unknown>;
const object = (value: unknown): value is Node => !!value && typeof value === 'object' && !Array.isArray(value);

// Resolve from the original node, never from a merged copy carrying another
// resource's $id. No index is needed until the first reference in this query.
export function schemaReferences(schema: Schema) {
    let index: ReturnType<typeof indexSchemaResources> | undefined;
    return (node: Node): unknown => {
        if (typeof node.$ref !== 'string') {return;}
        index ??= indexSchemaResources(schema);
        return index.resolve(node.$ref, node)?.schema;
    };
}

// Only unconditional declarations apply together. A pointer may select an
// array element directly, but a failing anyOf/oneOf branch is not a requirement.
export function declarationPath(schema: Schema, path: Path, root: unknown = schema) {
    const reference = schemaReferences(schema);
    function expand(nodes: unknown[]) {
        const declarations = new Set<Node>();
        function visit(node: unknown) {
            if (!object(node) || declarations.has(node)) {return;}
            declarations.add(node);
            visit(reference(node));
            if (Array.isArray(node.allOf)) {node.allOf.forEach(visit);}
        }
        nodes.forEach(visit);
        return [...declarations];
    }
    let nodes = expand([root]);
    const levels = [nodes];
    for (const key of path) {
        nodes = expand(nodes.map(node => {
            if (object(node.properties) && Object.hasOwn(node.properties, key)) {return node.properties[key];}
            if (node.type === 'array') {
                return Array.isArray(node.items) ? node.items[Number(key)] ?? node.additionalItems : node.items;
            }
            if (!node.patternProperties) {return node.additionalProperties;}
        }));
        levels.push(nodes);
    }
    return levels;
}

export function fieldDeclarations(schema: Schema, path: Path) {
    return declarationPath(schema, path)[path.length];
}

export function fieldTitle(schema: Schema, path: Path) {
    for (const { title } of fieldDeclarations(schema, path)) {
        if (typeof title === 'string' && title) {return title;}
    }
}

export function fieldName(schema: Schema, path: Path): string {
    return fieldTitle(schema, path) ?? path.join(' → ');
}

export function schemaErrorPath(error: ErrorObject) {
    const path = pointerPath(error.instancePath);
    if ('missingProperty' in error.params) {path.push(String(error.params.missingProperty));}
    if ('additionalProperty' in error.params) {path.push(String(error.params.additionalProperty));}
    return path;
}

export function parameterIssues(schema: Schema, errors: ErrorObject[]): ParameterIssue[] {
    return errors.map(error => {
        const path = schemaErrorPath(error);
        return { keyword: error.keyword, path, name: fieldName(schema, path), params: structuredClone(error.params) };
    });
}
