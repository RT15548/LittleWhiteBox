import { collectToolInputIssues } from '../../../agent-core/runtime/tool-input-validation.js';
import { LOOKUP_SCOPES, normalizeLookupScope } from '../../shared/lookup-scope.js';
import { TOOL_DEFINITIONS, TOOL_NAMES } from '../tooling.js';

const schemas = new Map(TOOL_DEFINITIONS.map(({ function: tool }) => [tool.name, tool.parameters]));

// Validate model calls only. UI/editor commands have their own internal arguments.
export function assistantToolInputFailure(name, args) {
    const schema = schemas.get(name);
    // The patch parser reports operation/edit locations and checks its mutually exclusive edit modes.
    if (!schema || name === TOOL_NAMES.APPLY_PATCH) return null;
    if (schema.properties?.scope?.enum === LOOKUP_SCOPES && typeof args?.scope === 'string') {
        args = { ...args, scope: normalizeLookupScope(args.scope) };
    }
    const issues = collectToolInputIssues(args, schema);
    if (!issues.length) return null;
    const shown = issues.slice(0, 8).map(issue => ({ ...issue,
        path: issue.path.length > 160 ? issue.path.slice(0, 160) + '…' : issue.path }));
    return { ok: false, error: 'invalid_tool_input', executed: false, issues: shown,
        ...(shown.length < issues.length ? { omittedIssues: issues.length - shown.length } : {}),
        message: `${name} 未执行：${shown.slice(0, 2).map(issue => `${issue.path}: ${issue.message}`).join(' ')}` };
}
