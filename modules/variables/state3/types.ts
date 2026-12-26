import type { ValidateFunction } from 'ajv';
import type { compileInputs } from './definition/action-input.js';
import type { ValueOrigins } from './engine/value-origins.js';
import type { EvaluationReads } from './engine/evaluation-reads.js';
import type { StoredDelta } from './engine/difference.js';
import type { createFunctionRunner } from './engine/functions.js';
import type { JsonSyntax } from './model/json-syntax.js';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };
export type Path = string[];
export type UpdateStage = 'before' | 'after';
export type Schema = boolean | Record<string, unknown>;
export type Field = Path | { of: string | { in: string; key: Expression }; path: Path };
export interface Expression {
    literal?: Json; get?: Field; before?: Field; param?: Path; prepared?: Path;
    op?: string; args?: Expression[]; call?: string;
    during?: string; role?: string; of?: 'self' | 'parent';
}
export interface Effect { path: Path; value: Expression }
export type Write = { path: Field; value: Expression }
    | { create: { in: string; key?: Expression; under?: string }; value: Expression }
    | { remove: { of: string }; value?: never };
export interface Rule extends Effect { id: string; kind: 'derive' | 'correct'; description: string }
export interface Action { id: string; title: string; stages?: UpdateStage[]; parameters: Schema; description: string; requires: Expression; effects: Write[]; conversions: Effect[] }
export interface Trigger { id: string; description: string; timing?: 'batch' | 'action'; when: Expression; effects: Write[] }
export type ScopeDeclaration = ({ at: Path } | { each: Path } | { items: Path }) & { use?: string | Local };
export interface Local {
    scopes?: Record<string, ScopeDeclaration>;
    init?: Effect[];
    access?: Definition['access']; rules?: Rule[]; actions?: Action[];
    triggers?: Trigger[]; constraints?: Definition['constraints'];
}
export interface Definition {
    locals?: Record<string, Local>;
    scopes?: Record<string, ScopeDeclaration>;
    format: number; name: string; updates: UpdateStage[]; schema: Schema; initial: JsonObject;
    openings?: JsonObject[];
    access: { path: Path; direct: boolean; stages?: UpdateStage[]; description: string; update?: string }[];
    rules: Rule[]; actions: Action[]; triggers?: Trigger[];
    constraints: { id: string; test: Expression; description: string }[];
    functions: Record<string, { reads: Field[]; description: string }>;
    views: Record<string, { paths: Path[]; description: string }>;
    extensions?: ExtensionDefinitions;
}
export type ScriptPhase = 'prepare' | 'calculate' | 'committed';
export interface ExtensionEntry { title: string; description: string; enabled: boolean }
export interface ToolEntry extends ExtensionEntry { parameters: Schema; stages: UpdateStage[] }
export interface ExtensionDefinitions { tools?: Record<string, ToolEntry>; scripts?: Partial<Record<ScriptPhase, ExtensionEntry>> }
export interface Bundle { definition: Definition; functions: Record<string, string>; tools?: Record<string, string>; scripts?: Partial<Record<ScriptPhase, string>> }
/** Reproduction data lives with the current result only, never in chat history. */
export interface ExtensionContext { state: Json; beforeState?: Json; stage?: UpdateStage; target?: { floor: number; swipeId: number }; text?: string; prepared?: Json; tools?: { name: string; input: Json; output: Json }[] }
export interface ExtensionTrace { kind: 'tool' | ScriptPhase; name: string; path: string; input: Json; output?: Json; error?: string; context?: ExtensionContext }
export interface ExtensionDetails { calls: ExtensionTrace[]; modelRequests?: number }
export type Pattern = (string | { scope: string; index?: true })[];
export interface Scope {
    name: string; kind: 'root' | 'at' | 'each' | 'items'; pattern: Pattern;
    parent?: Scope; origin: Path; body?: Local; relative: Path;
}
export interface Binding { scope: Scope; path: Path; parent?: Binding }
export interface Target { name: string; under?: string; choices: Scope[] }
export interface CompiledAction extends Action {
    input: ReturnType<typeof compileInputs>;
    validate: ValidateFunction; targets: Target[]; origin: Path; home: Scope;
    writes: Pattern[]; reads: Pattern[];
}
export interface Located<T> { item: T; scope: Scope; origin: Path; reads: Pattern[] }
export interface Computation extends Located<Rule | Effect> {
    path: Pattern; sources: Field[]; init: boolean; during: ReadonlySet<string>;
}
export interface Policy {
    updates: UpdateStage[];
    access: (Omit<Definition['access'][number], 'path'> & { path: Pattern })[];
    rules: { kind: Rule['kind']; id: string; path: Pattern }[];
}
export interface Plan extends Policy {
    root: Scope; scopes: Scope[]; computations: Computation[];
    triggers: (Located<Trigger> & { writes: Pattern[]; during: ReadonlySet<string> })[]; constraints: Located<Definition['constraints'][number]>[];
}
export interface Compiled {
    bundle: Bundle; definition: Definition; plan: Plan;
    actions: Map<string, CompiledAction>;
    tools: Map<string, ValidateFunction>;
    validate: ValidateFunction;
}
export type Operation = ({ op: 'set'; path: Path; value: Json } | { op: 'remove'; path: Path } | { op: 'inc'; path: Path; delta: number } | { action: string; params: JsonObject }) & { [note: string]: unknown };
export interface Source { kind: 'init' | 'input' | 'action' | 'derive' | 'correct' | 'trigger' | 'script'; id?: string; title?: string; description?: string }
export interface Change { path: Path; before?: Json; after?: Json; removed: boolean }
export type Comparison = 'eq' | 'ne' | 'lt' | 'lte' | 'gt' | 'gte';
export interface ConditionValue { kind: 'field' | 'parameter' | 'value'; name?: string; path?: Path; before?: boolean; value?: Json; omitted?: true }
export interface Denial { code: string; message: string }
export interface EvaluatedValue { value?: Json; path?: Path; denial?: Denial }
export type Condition = { kind: 'comparison'; operator: Comparison; left: ConditionValue; right: ConditionValue }
    | { kind: 'any'; conditions: Condition[]; omitted?: number }
    | { kind: 'function'; id: string; description: string; expected: boolean; denial?: Denial }
    | { kind: 'value'; operand: ConditionValue; expected: boolean };
export interface ParameterIssue { keyword: string; path: Path; name: string; params: Record<string, unknown> }
export interface Diagnostic { code: string; message?: string; path?: unknown; rule?: string; actionTitle?: string; condition?: Condition; parameters?: ParameterIssue[]; syntax?: JsonSyntax; [key: string]: unknown }
/** Only emitted by authoring checks. References into the definition, never saved world values. */
export interface Finding {
    finding: 'error' | 'conflict' | 'risk';
    constraint?: Pick<ParameterIssue, 'keyword' | 'params'> & { actual?: Json; otherActuals?: Json[] };
    expected?: string[];
    operand?: number;
    operator?: string;
    binding?: Pattern;
    bindings?: Pattern[];
    phase?: 'correction-review';
    conditions?: { origin: Path; truth: boolean }[];
    evidence: { origin: Path; types: string[]; parameter?: Path; sources: Path[] }[];
}
export interface RuleWarning extends Diagnostic, Partial<Finding> { origin: Path }
/** Per-attempt checks only; never saved in receipts or history. */
export interface SubmissionItem {
    item: unknown;
    status: 'static-passed' | 'passed' | 'rejected' | 'unchecked';
    diagnostics?: Diagnostic[];
}
interface FloorHistory {
    /** Live projection of the selected swipe, independent of the last attempt. */
    breakdown?: readonly Receipt[];
}
export interface Failure extends FloorHistory { ok: false; diagnostics: Diagnostic[]; items?: SubmissionItem[]; extensions?: ExtensionDetails }
export interface Success extends FloorHistory {
    ok: true; state: Json; changes: Change[]; provenance: (Change & { source: Source })[];
    actions: { id: string; params?: JsonObject }[]; diagnostics: Diagnostic[];
    displaced?: Path[];
    committed?: boolean; saved?: boolean; version?: string; receipt?: Receipt;
    persistence?: Diagnostic;
    /** Live feedback from a published rollback, never a new settlement receipt. */
    rolledBack?: true;
    /** Live restoration feedback only; never stored in receipts or chat metadata. */
    restoration?: Diagnostic[];
    annotations?: { index: number; path?: Path; action?: string; fields: [string, unknown][] }[];
    extensions?: ExtensionDetails;
}
export type Result = (Success | Failure) & { warnings?: RuleWarning[] };
export interface RunOptions { signal?: AbortSignal; stage?: UpdateStage; prepared?: Json; initialize?: boolean }
export interface ActionWindow { id: string; params: JsonObject; roles: Map<string, Path>; parameters: ValueOrigins }
/** Synchronous, read-only observations of the original execution. Never a source of dependencies. */
export interface TrialObserver {
    call?(at: Path, id: string, args: Json, reads: { before: boolean; path: Path; value?: Json }[], omitted: number, result?: Json): void;
    condition?(operation: number, state: Json, params: JsonObject): void;
    point(phase: string, operation?: number, round?: number): void;
    bind(at: Path, member: Path, action: string, targets: Map<string, Binding>): void;
    read(at: Path, member: Path | undefined, from: 'get' | 'before' | 'param' | 'prepared', path: Path, value: Json | undefined): void;
    value(at: Path, member: Path | undefined, value: Json | undefined, expression: Expression): void;
    branch(at: Path, member: Path | undefined, index: number, taken: boolean): void;
    write(at: Path | undefined, path: Path, prior: Json | undefined, next: Json | undefined, source: Source, operation?: number): void;
    empty(at: Path): void;
}
export interface EvaluationContext extends RunOptions { watch?: TrialObserver; window?: ActionWindow; parameters?: ValueOrigins; origins?: ValueOrigins; trace?: EvaluationReads; evaluated?: Map<Expression, EvaluatedValue>; depend?: (path: Path, before?: boolean, aspect?: 'length' | 'exists') => Promise<void>; binding?: Binding; targets?: Map<string, Binding>; plan?: Plan; bundle: Bundle; before?: Json; state: Json; params: JsonObject; functions?: ReturnType<typeof createFunctionRunner> }
export interface Receipt {
    id: string; revision: number; source: string; delta: StoredDelta; actions: Success['actions'];
    applied?: StoredDelta;
    /** Intent survives rebase. Removed paths describe this receipt's current application. */
    openingSeeds?: { displaced: Path[]; removed?: Path[] };
    beforeUpdate?: BeforeUpdate;
}
/** Owned by the USER receipt: survives reload, and disappears with that receipt. */
export interface BeforeUpdate {
    inputDigest: string;
    outcome: 'applied' | 'rejected' | 'skipped' | 'undone' | 'failed';
    diagnostics: Diagnostic[];
}
export interface SwipeRecord { entries: Receipt[] }
export interface History {
    format: 3; roots: string[]; version: string; revision: number;
    openingMode: 'common' | 'per-swipe';
    /** Missing seed fields of shared default templates that each new greeting may initialize. */
    openingSeedFields?: Path[];
    checkpoints: { floor: number; revision: number; state: Json }[];
}
export interface Snapshot {
    state: Json;
    history?: History; records: SwipeRecord[]; index: number;
    /** Last floor with gameplay receipts, including unselected alternatives; opening initialization is excluded. */
    lastReceiptIndex: number;
    target: { floor: number; swipeId: number };
    /** The chat contains only its non-system, non-user greeting. */
    opening?: boolean;
    /** Original greeting position, independent of the live swipe slot after deletion. */
    openingIndex?: number;
    /** The host captures all affected versions before an asynchronous replacement. */
    rollback?: { assertCurrent(): void };
}
export interface HostAdapter<S extends Snapshot = Snapshot> {
    bundle(): Bundle;
    capture(index?: number, additionalRoots?: string[], purpose?: 'initialize' | 'replace'): S;
    isCurrent(snapshot: S): boolean;
    assertMutable(snapshot: S, queuedReply?: boolean): void;
    publish(snapshot: S, update: { state: Json; history: History; records: SwipeRecord[]; invalidateFrom?: number; native?: Record<string, Json | undefined> }): () => Promise<void>;
    committed?(result: Success): void;
}
