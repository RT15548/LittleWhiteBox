import Ajv from 'ajv';
import Ajv2019 from 'ajv/dist/2019.js';
import Ajv2020 from 'ajv/dist/2020.js';
import toolModeContract from '../tool-mode-contract.cjs';
import { rememberRejectedCall, TOOL_ARGUMENTS_INVALID } from '../runtime/tool-arguments.js';

const { NATIVE_SIMPLE } = toolModeContract;
const INPUT = 'input_json';
const NO_ARGUMENT_SCHEMA_KEYS = new Set(['type', 'properties', 'required', 'additionalProperties', 'title', 'description']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const definition = tool => tool.type === 'function' ? tool.function : undefined;

function takesArguments(schema) {
    if (schema === undefined) return false;
    return !(schema?.type === 'object' && schema.additionalProperties === false
        && !Object.keys(schema.properties ?? {}).length && !schema.required?.length
        && Object.keys(schema).every(key => NO_ARGUMENT_SCHEMA_KEYS.has(key)));
}

const dialects = new Map([
    ['http://json-schema.org/draft-07/schema', Ajv],
    ['https://json-schema.org/draft/2019-09/schema', Ajv2019],
    ['https://json-schema.org/draft/2020-12/schema', Ajv2020],
]);
const DEFAULT_DIALECT = 'http://json-schema.org/draft-07/schema';
const wrap = args => ({ [INPUT]: JSON.stringify(args) });

export function projectSimpleNativeTools(tools, { emptyTools = [], examples = {} } = {}) {
    if (!tools?.length) return tools;
    return tools.map(tool => {
        const fn = definition(tool);
        if (!fn || emptyTools.includes(fn.name) || !takesArguments(fn.parameters)) return tool;
        const schema = fn.parameters;
        const example = Object.hasOwn(examples, fn.name) ? examples[fn.name] : undefined;
        const description = [fn.description, 'JSON Schema for the object inside ' + INPUT + ':',
            JSON.stringify(schema), ...(example ? ['Example tool arguments (illustrative):', JSON.stringify(wrap(example))] : [])]
            .filter(Boolean).join('\n');
        const projected = {
            ...fn,
            description,
            parameters: {
                type: 'object',
                properties: {
                    [INPUT]: { type: 'string', description: 'The complete argument object serialized as a JSON string. Its schema is in the tool description.' },
                },
                required: [INPUT],
            },
        };
        // The gateway only needs basic native function calling for this mode.
        delete projected.strict;
        return { ...tool, function: projected };
    });
}

// One contract for this request: definitions and execution reuse the same compiled rules.
export function prepareSimpleNativeTools({ tools, simpleNative } = {}) {
    if (!tools?.length) return undefined;
    const emptyTools = simpleNative?.emptyTools ?? [];
    const validators = new Map(), contracts = new Map(), examples = new Map();
    for (const tool of tools) {
        const fn = definition(tool);
        if (!fn) continue;
        const schema = fn.parameters;
        if (emptyTools.includes(fn.name) || !takesArguments(schema)) {
            contracts.set(fn.name, null);
            continue;
        }
        try {
            const dialect = (schema?.$schema ?? DEFAULT_DIALECT).replace(/#$/, '');
            const Validator = dialects.get(dialect);
            if (!Validator) throw new Error(`不支持的 JSON Schema 版本：${dialect}`);
            if (!validators.has(dialect)) {
                validators.set(dialect, new Validator({
                    strict: false, strictSchema: true, addUsedSchema: false, ownProperties: true,
                }));
            }
            const validator = validators.get(dialect);
            const validate = validator.compile(schema);
            if (validate.$async) throw new Error('不支持异步参数校验');
            contracts.set(fn.name, { validator, validate });
            const authored = simpleNative?.examples;
            const candidates = [
                ...(authored && Object.hasOwn(authored, fn.name) ? [authored[fn.name]] : []),
                ...(Array.isArray(schema?.examples) ? schema.examples : []),
            ];
            const example = candidates.find(value => isObject(value) && validate(value));
            if (example) examples.set(fn.name, example);
        } catch (cause) {
            throw Object.assign(new Error(`${fn.name} 的参数规则无法校验：${cause.message}。请求未发送。`, { cause }), {
                code: 'AGENT_TOOL_SCHEMA_UNSUPPORTED', toolName: fn.name,
            });
        }
    }
    return { tools: projectSimpleNativeTools(tools, { emptyTools, examples: Object.fromEntries(examples) }), contracts };
}

function argumentError(call, issue, detail) {
    return Object.assign(new Error(`${call.name} 工具参数无效：${detail}。本次回复的工具调用均未执行。`), {
        code: TOOL_ARGUMENTS_INVALID, toolCallId: call.id, toolName: call.name, argumentIssue: issue,
    });
}

// Check the assembled reply before loose provider normalization can discard a member.
export function assertSimpleNativeCallBatch(calls) {
    if (calls == null) return;
    if (!Array.isArray(calls)) throw argumentError({ name: '原生工具' }, 'invalid_call', '调用批次必须是数组');
    // Sparse positions in a stream are indexes, not calls. Explicit nulls in JSON
    // are entries and are rejected. The stream assembler records incomplete slots.
    calls.forEach((call, index) => {
        const name = call?.function?.name;
        if (!isObject(call) || !isObject(call.function) || typeof name !== 'string' || !name.trim()) {
            throw argumentError({ id: call?.id, name: `第 ${index + 1} 个` }, 'invalid_call', '缺少有效的工具名');
        }
    });
}

function checkCallId(ids, id, name) {
    if (!id) return;
    if (ids.has(id)) throw argumentError({ id, name }, 'duplicate_id', '同一批工具调用的 ID 重复');
    ids.add(id);
}

// A fragment need not have a name or complete arguments. Check only what the
// assembler could otherwise drop or merge irreversibly.
export function assertSimpleNativeFragments(calls, assembled, wireIndexes) {
    if (calls == null) return;
    if (!Array.isArray(calls)) throw argumentError({ name: '原生工具' }, 'invalid_call', '调用分片必须是数组');
    const ids = new Set();
    for (const call of calls) {
        if (!isObject(call)) throw argumentError({ name: '原生工具' }, 'invalid_call', '工具调用分片必须是对象');
        const { id, index } = call;
        checkCallId(ids, id, call.function?.name ?? '原生工具');
        if (!id || index == null || !wireIndexes) continue;
        const slot = assembled.findIndex(item => item?.id === id);
        if (slot >= 0 && [...wireIndexes].some(([prior, slots]) => prior !== Number(index) && slots.has(slot))) {
            throw argumentError({ id, name: call.function?.name ?? '原生工具' }, 'duplicate_id', '不同位置的工具调用共用同一 ID');
        }
    }
}

function readObject(raw, call, result, field = 'arguments') {
    const label = field === 'arguments' ? '工具参数' : field;
    let value;
    try {
        value = JSON.parse(raw);
    } catch {
        const error = argumentError(call, 'invalid_json', `${label} 无法解析为 JSON`);
        if (typeof raw === 'string') rememberRejectedCall(result, error, { malformed: { raw, field } });
        throw error;
    }
    if (!isObject(value)) throw argumentError(call, 'not_object', `${label} 必须是 JSON 对象`);
    return value;
}

export function decodeSimpleNativeResult(result, prepared) {
    if (!prepared || !result.toolCalls?.length) return result;
    const { contracts } = prepared;
    const ids = new Set();
    const toolCalls = result.toolCalls.map(call => {
        checkCallId(ids, call.id, call.name);
        if (!result.toolCallsAreNative || !contracts.has(call.name)) {
            throw argumentError(call, 'unexpected_call', '需要调用本次提供的原生工具');
        }
        const contract = contracts.get(call.name);
        if (contract === null) {
            if (Object.keys(readObject(call.arguments || '{}', call, result)).length) {
                throw argumentError(call, 'unexpected_arguments', '此工具不接收参数');
            }
            return call;
        }
        const outer = readObject(call.arguments, call, result);
        if (typeof outer[INPUT] !== 'string' || Object.keys(outer).length !== 1) {
            throw argumentError(call, 'invalid_envelope', `工具参数应只包含字符串 ${INPUT}`);
        }
        const args = readObject(outer[INPUT], call, result, INPUT);
        const { validator, validate } = contract;
        if (!validate(args)) {
            const error = argumentError(call, 'invalid_schema', validator.errorsText(validate.errors, { dataVar: INPUT }));
            rememberRejectedCall(result, error, { args, validate });
            throw error;
        }
        return { ...call, arguments: outer[INPUT] };
    });
    return {
        ...result, toolCalls,
        providerPayload: { ...result.providerPayload, openaiCompatibleToolMode: NATIVE_SIMPLE },
    };
}

// Business history uses decoded arguments; native replay uses the wire receipt
// even after the preset changes or a new user message ends the tool loop.
export function simpleNativeReplayCalls(payload) {
    if (payload?.openaiCompatibleToolMode === NATIVE_SIMPLE) {
        return payload.openaiCompatibleMessage?.tool_calls;
    }
}
