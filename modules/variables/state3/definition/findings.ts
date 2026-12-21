import type { Definition, Finding, Path, RuleWarning } from '../types.js';
import { equal } from '../engine/data.js';
import type { Alternative, Fact } from './value-facts.js';

type Details = Partial<Finding> & Record<string, unknown>;
export type Report = (code: string, origin: Path, details: Details, rejected?: Fact) => void;
export type RecordFinding = (code: string, origin: Path, details: Details, conflict?: Alternative) => void;

function ruleAt(definition: Definition, at: Path) {
    let node: unknown = definition;
    let rule: string | undefined;
    for (const part of at) {
        if (!node || typeof node !== 'object') {break;}
        if ('id' in node && typeof node.id === 'string') {rule = node.id;}
        node = (node as Record<string, unknown>)[part];
    }
    return rule;
}

// Only identical proof for ONE binding can subsume a narrower observation.
// Opposite edges of the same last guard cover their parent, not other guards.
type Observation = Pick<Finding, 'conditions' | 'phase'>;
function insert<T extends Observation>(rows: T[], issue: T) {
    const path = issue.conditions ?? [];
    for (let i = rows.length - 1; i >= 0; i--) {
        const previous = rows[i], other = previous.conditions ?? [];
        const common = Math.min(path.length, other.length);
        let n = 0;
        while (n < common && equal(path[n], other[n])) {n++;}
        const samePhase = issue.phase === previous.phase;
        if (n === other.length && (samePhase || !previous.phase)) {return;}
        if (n === path.length && (samePhase || !issue.phase)) {rows.splice(i, 1); continue;}
        if (samePhase && n + 1 === path.length && path.length === other.length &&
            equal(path[n].origin, other[n].origin)) {
            rows.splice(i, 1);
            insert(rows, { ...issue, conditions: path.slice(0, n) });
            return;
        }
    }
    rows.push(issue);
}

export function coversConditions(reads: Observation[], path: NonNullable<Finding['conditions']>) {
    const coverage: Observation[] = [];
    for (const { conditions } of reads) {insert(coverage, { conditions });}
    return coverage.some(row => row.conditions?.every((condition, i) => equal(condition, path[i])));
}

function summarize(reports: RuleWarning[]) {
    const observations = new Map<string, RuleWarning[]>();
    for (const issue of reports) {
        const key = JSON.stringify({ ...issue, conditions: undefined, phase: undefined });
        const rows = observations.get(key) ?? [];
        insert(rows, issue);
        observations.set(key, rows);
    }
    // A shared computation may fail immediately on one member but only on
    // review on another. Combine bindings only after selecting the first read.
    const groups = new Map<string, RuleWarning>();
    for (const rows of observations.values()) {
        for (const issue of rows) {
            const { binding, ...proof } = issue;
            const key = JSON.stringify(proof);
            const previous = groups.get(key);
            if (!previous) {groups.set(key, issue);}
            else if (binding && previous.binding) {(previous.bindings ??= [previous.binding]).push(binding);}
        }
    }
    return [...groups.values()];
}

/**
 * One projection per inspection. Only a proven incompatible write can make
 * different consumer sites one repair; equal types or names alone cannot.
 */
export function collectFindings(definition: Definition) {
    const reports: RuleWarning[] = [];
    const consumers = new WeakMap<Alternative, Map<string, RuleWarning>>();
    const constraints = new Map<string, NonNullable<Finding['constraint']>>();
    const record: RecordFinding = (code, origin, details, conflict) => {
        const rule = ruleAt(definition, origin);
        const issue = { code, origin, ...(rule ? { rule } : {}), ...details };
        // A finite domain can violate one limit in several ways. Keep all
        // witnesses, but never detach a value from the branch producing it.
        if (issue.constraint?.actual !== undefined) {
            const { actual, ...limit } = issue.constraint;
            const key = JSON.stringify({ ...issue, constraint: limit });
            const earlier = constraints.get(key);
            if (earlier) {
                if (!equal(earlier.actual, actual) && !earlier.otherActuals?.some(v => equal(v, actual))) {
                    (earlier.otherActuals ??= []).push(actual);
                }
                return;
            }
            issue.constraint = { ...issue.constraint };
            constraints.set(key, issue.constraint);
        }
        if (conflict && issue.evidence) {
            let uses = consumers.get(conflict);
            if (!uses) {uses = new Map(); consumers.set(conflict, uses);}
            const key = JSON.stringify([code, issue.finding, issue.expected, details.action, issue.binding, issue.conditions, issue.phase]);
            const earlier = uses.get(key);
            if (earlier?.evidence) {
                for (const evidence of issue.evidence) {
                    if (!earlier.evidence.some(e => equal(e, evidence))) {earlier.evidence.push(evidence);}
                }
                return;
            }
            uses.set(key, issue);
        }
        reports.push(issue);
    };
    return { record, warnings: () => summarize(reports) };
}
