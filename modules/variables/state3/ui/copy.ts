import { diagnostic } from '../engine/diagnostics.js';
import { AGENT_API_LABELS, AGENT_API_COPY } from '../../../agent-core/api-roles.js';
import { CONTEXT_COPY } from '../../shared/context-copy.js';
import { UPDATE_BUTTONS } from '../../shared/update-buttons.js';
import { EXTENSION_COPY } from '../extensions/copy.js';
import { fieldName } from '../definition/schema-fields.js';
import type { RollbackTarget } from '../runtime/host.js';
import type { RetryProgress } from '../model/retry.js';
import type { Condition, ConditionValue, Definition, Diagnostic, Json, ParameterIssue, Path, Success, UpdateStage } from '../types.js';
const settlementFailed = '结算失败';
export const COPY = {
    ...UPDATE_BUTTONS,
    title: '变量 3.0', author: '制作规则', play: '当前聊天', close: '关闭',
    noRules: '还没有变量规则', fields: '记录什么', actions: '可以做什么', editSource: '编辑规则源码', sharing: '规则包分享',
    packageHelp: '规则包包含这张卡的变量规则、工具和脚本。导出的是已存入角色卡的版本。',
    file: '文件',
    draft: '规则草稿', saveDraft: '保存草稿', savedDraft: '草稿已保存', check: '检查规则',
    checkTitle: '检查规则', checkPassed: '规则检查通过。以下是主开场的开局变量：', checkFailed: '规则还不能使用：',
    saveCard: '存入角色卡', savedCard: '规则已保存到角色卡',
    enable: '启用规则',
    importRules: '导入规则包到此卡', exportRules: '导出卡上规则包',
    importConfirm: '将完整替换当前角色卡的规则与扩展源码。聊天变量、回滚记录及未保存的草稿不变。继续吗？',
    importedRules: '卡上规则已替换，之后的更新直接使用新规则。已有草稿已保留。', exportedRules: '规则已导出',
    notEnabled: '此聊天还没有启用 3.0 规则。卡上有规则时，点下面的按钮按规则开局；还没有规则，请先到「制作规则」。',
    details: '详细信息', parameterName: '参数',
    parameterTypes: { string: '文字', number: '数字', integer: '整数', boolean: '是或否', array: '列表', object: '对象', null: '空值' } as Record<string, string>,
    parameterErrors: {
        maximum: (name: string, p: Record<string, unknown>) => `${name}最多 ${p.limit}`,
        minimum: (name: string, p: Record<string, unknown>) => `${name}最少 ${p.limit}`,
        exclusiveMaximum: (name: string, p: Record<string, unknown>) => `${name}必须小于 ${p.limit}`,
        exclusiveMinimum: (name: string, p: Record<string, unknown>) => `${name}必须大于 ${p.limit}`,
        required: (name: string) => `请填写${name}`,
        type: (name: string, p: Record<string, unknown>) => `${name}需要填写${String(p.type).split(',').map(type => COPY.parameterTypes[type] || type).join('或')}`,
        enum: (name: string, p: Record<string, unknown>) => `${name}请选择：${(p.allowedValues as unknown[]).map(displayValue).join('、')}`,
        const: (name: string, p: Record<string, unknown>) => `${name}必须为 ${displayValue(p.allowedValue)}`,
        minLength: (name: string, p: Record<string, unknown>) => `${name}至少 ${p.limit} 个字符`,
        maxLength: (name: string, p: Record<string, unknown>) => `${name}最多 ${p.limit} 个字符`,
        minItems: (name: string, p: Record<string, unknown>) => `${name}至少 ${p.limit} 项`,
        maxItems: (name: string, p: Record<string, unknown>) => `${name}最多 ${p.limit} 项`,
        pattern: (name: string) => `${name}格式不符，请按输入框下方的说明填写`,
        format: (name: string, p: Record<string, unknown>) => `${name}格式不符（${p.format}）`,
        additionalProperties: (name: string) => `不需要填写${name}`,
        multipleOf: (name: string, p: Record<string, unknown>) => `${name}必须是 ${p.multipleOf} 的倍数`,
        uniqueItems: (name: string) => `${name}中不能有重复项`,
    } as Record<string, (name: string, params: Record<string, unknown>) => string>,
    parameterInvalid: (name: string) => `${name}不符合要求，请检查详细信息`,
    conditionFailed: (text: string) => `条件不成立：${text}`,
    conditionCompare: (left: string, symbol: string, right: string) => `${left}，需要 ${symbol} ${right}`,
    conditionAny: (items: string[]) => `以下条件至少满足一项：${items.join('；')}`,
    conditionFunction: (name: string, expected: boolean) => expected ? `函数 ${name} 判定不成立` : `函数 ${name} 判定成立，需要不成立`,
    conditionUnavailable: '当前条件下无法执行',
    providerStatus: (status: number) => `服务错误 ${status}`,
    providerReason: (message: string) => `（${message}）`,
    conditionBefore: (name: string) => `本次操作前的${name}`,
    computedValue: '计算结果', trueValue: '是', falseValue: '否',
    comparisonSymbols: { eq: '=', ne: '≠', lt: '<', lte: '≤', gt: '>', gte: '≥' },
    sourceGroup: (name: string, count: number) => `${name} · ${count} 项`,
    restoredChanges: '恢复的变化',
    pluginUpdate: '更新方式', auto: '回复后自动更新', model: AGENT_API_COPY.execution,
    updateModes: { before: '回复前更新', after: '回复后更新', both: '回复前＋回复后更新' },
    cardUpdateMode: (mode: string) => `这张卡使用${mode}。`,
    beforeAuto: '回复前由卡的规则自动执行。',
    afterHelp: '关闭自动更新后，在 AI 回复下方手动结算。',
    stageNames: { opening: '开场', before: '回复前', after: '回复后' },
    openingInitialized: '已初始化',
    actionStageOnly: (name: string, stages: string) => `「${name}」只在${stages}结算。`,
    directStageOnly: (name: string, stages: string) => `「${name}」只允许在${stages}直接修改。`,
    derivedField: (name: string) => `本次修改涉及自动计算的「${name}」。`,
    beforeOutcomes: { applied: '已结算', rejected: '行动未成立', failed: settlementFailed, skipped: '已跳过', undone: '已撤销' },
    actionsApplied: (count: number) => `已执行 ${count} 项`, noActions: '无变化',
    unchanged: { same: '数值未变', offset: '变化抵消', corrected: '规则修正' },
    aiJudgment: (reason: string) => `AI 判断：${reason}`,
    submitted: (count: number) => `AI 提交了 ${count} 项修改`,
    submittedEmpty: 'AI 判断无需修改', withdrawn: 'AI 重新判断后撤回修改',
    beforeEdited: '正文已修改，以下是修改前的结算结果。',
    messageEdited: '正文已修改', retryCalculation: '重试结算',
    settle: '手动结算', unsettled: '未结算', recompute: '重新结算', skipBefore: '跳过结算',
    floorButtons: {
        settle: '结算', recompute: '重算', result: '结果', retryCalculation: '重试', skipBefore: '跳过', retrySave: '保存',
        cancel: UPDATE_BUTTONS.cancel, settings: UPDATE_BUTTONS.settings,
    },
    sources: AGENT_API_LABELS,
    undoReply: '撤销结算',
    recomputeConfirm: (targets: RollbackTarget[]): string => {
        const floors = targets.map(({ index, current, alternatives }) => {
            const floor = COPY.floorResult(index);
            return alternatives ? floor + (current ? '（含其他回复）' : '的其他回复') : floor;
        });
        return `将撤销${floors.join('、')}的结算。继续吗？`;
    },
    undoConfirm: '将撤销本条及之后的全部变量变化。继续吗？',
    added: '新增', removed: '删除', annotation: '提交说明',
    previewTitle: '试算结果', empty: '变量没有变化', success: '结算成功', previewLabel: '已试算', previewed: '执行后变量会这样变化：',
    noResult: '还没有结算结果', floorResult: (index: number) => `第 ${index + 1} 楼`,
    failed: '本次未生效', unconfirmed: '结果已生效，但未确认保存。请重试保存，不要重复执行动作。',
    technicalFailure: '执行出错，请联系作者。',
    restored: '已恢复', restoredConflict: '恢复后有冲突', restoredUnchecked: '恢复后检查失败',
    conflictHelp: '请切回原回复，或在后续剧情中解决这个冲突，否则变量更新会继续报错。',
    constraintConflict: (description: string) => `当前状态违反作者规则：“${description}”。`,
    schemaConflict: '当前状态不符合作者定义的字段格式。',
    ruleCheckFailed: (rule?: string) => `无法检查${rule ? `作者规则：“${rule}”` : '卡上的规则'}。变量已恢复，请检查规则定义。`,
    currentFields: (fields: string[]) => `当前：${fields.join('；')}。`,
    missingValue: '不存在',
    refreshing: '正在读取…', newFunction: '让助手添加计算函数',
    functionRequest: '请按我需要的玩法添加自定义计算函数。先和我确认计算用途，再将函数源码及其声明写入当前规则草稿，检查并试算。',
    phases: {
        received: '收到回复', queued: '排队中', waiting: '等待中', interrupted: '等待重读', capturing: '读取正文', rewinding: '撤销旧结算',
        ready: '', local: '本地结算', preparing: '准备中', requesting: '等 AI', correcting: '纠错中',
        processing: '处理中', submitted: '检查提交', tool: '执行工具', calculating: '计算中', saving: '保存中',
        prepare: '结算前脚本', committed: '结算后脚本',
        success: '已更新', unsaved: '保存待确认', failed: settlementFailed, cancelled: '已取消',
    } as Record<string, string>,
    timeline: '结算过程',
    summary: (requests: number, corrections: number, seconds: number, local?: boolean) => [
        local ? '本地结算 · 未调用 AI' : requests ? `AI 请求 ${requests} 次` : '未调用 AI',
        corrections && `自动纠错 ${corrections} 次`, `用时 ${seconds} 秒`,
    ].filter(Boolean).join(' · '),
    prepareFailed: '角色卡的结算前脚本出错，请联系作者检查。',
    toolFailed: '角色卡工具执行失败，请联系作者检查。',
    submittedAgain: (count: number) => `AI 已重新提交 ${count} 项修改`,
    steps: {
        received: '收到 AI 回复', queued: '等待前面的结算完成', waiting: '等待酒馆空闲', interrupted: '读取被打断，空闲后重读',
        local: '按角色卡规则在本地结算', preparing: '开始结算', requesting: '等待 AI 回复', processing: 'AI 已回复，正在检查', tool: '执行角色卡工具',
        prepare: '执行角色卡结算前脚本', committed: '执行角色卡结算后脚本',
        calculating: '计算变量变化', saving: '保存结算结果', success: '结算完成', unsaved: '保存未确认', failed: settlementFailed,
    } as Record<string, string>,
    elapsed: (step: string, seconds: number) => `${step} · 已用 ${seconds} 秒`,
    retryPaid: '重试需要重新请求 AI，可能产生费用。',
    retryLocal: '重试会沿用 AI 的回复，无需再次请求。',
    retryDisk: '只需重试保存，不会再次请求 AI。',
    retryReasons: {
        'invalid-arguments': 'AI 提交的工具参数有误', 'conflicting-operands': 'AI 同时提交了互相矛盾的操作',
        'repeated-handoff': 'AI 重复读取资料，未提交结果',
        'missing-write': 'AI 没有单独提交结算结果', 'truncated': 'AI 回复不完整',
        'empty-response': 'AI 回复为空', 'missing-no-change-reason': 'AI 未说明无变化的原因',
        'invalid-json': 'AI 提交的格式有误', 'invalid-shape': 'AI 提交的内容格式不符',
        AGENT_RESPONSE_REFUSED: 'AI 拒绝回复', 'model-submission': 'AI 未提交有效结果',
        function_startup_failed: '计算环境未能启动', function_worker_unresponsive: '计算环境未响应',
        function_worker_error: '计算环境出错', function_message_error: '计算结果传递失败',
        'stale-target': '回复或变量已变化', 'save-unconfirmed': '保存未确认',
    } as Record<string, string>,
    retryRules: '提交未通过规则检查',
    retryFormat: '切换请求格式',
    retryReason: (status?: number) => status === 429 ? '请求过于频繁' : status === 408 ? '请求超时'
        : status && status >= 500 ? '服务暂时不可用' : '请求失败',
    phaseLabel: ({ phase, progress }: { phase: string; progress?: RetryProgress }): string => {
        if (!progress) {return COPY.phases[phase];}
        const name = phase === 'saving' ? '重存' : phase === 'calculating' ? '重算' : phase === 'correcting' ? '纠错' : '重试';
        return `${name} ${progress.attempt}/${progress.limit}`;
    },
    reasons: { input: '直接修改', action: '动作', derive: '关联计算', correct: '规则修正', trigger: '状态触发', script: '计算脚本' },
    modelErrors: {
        AGENT_PROVIDER_ERROR: '模型服务返回错误，请检查供应商或中转服务。',
        AGENT_NOT_CONFIGURED: '小白助手当前 API 没有选模型，请先在助手设置里选好模型。',
        AGENT_DELEGATE_NOT_CONFIGURED: AGENT_API_COPY.missing('delegate'),
        AGENT_LOGISTICS_NOT_CONFIGURED: AGENT_API_COPY.missing('logistics'),
        AGENT_DISABLED: '小白X 已关闭，无法更新变量。',
        AGENT_RESPONSE_REFUSED: '模型拒绝了这次更新请求，本次变量没有生效。',
    },
    openingName: (index: number) => `第 ${index + 1} 条开场`,
    openingHelp: '各开场的不同初值写在 openings，顺序与开场白一致；共用值写在 initial。',
    errors: {
        'model-delivery-unknown': '请求中断，可能已计费。已停止自动重试。',
        'opening-start-required': '这张卡按开场设置初值，请在只有开场白的新聊天中启用规则。',
        'source-reserved': '此来源名称由开场初始化使用，请为卡内提交选择其他名称。',
        'opening-index': '开场序号需要是从 0 开始的整数。',
        ...EXTENSION_COPY.errors,
        'stage-missing': '前后都更新的卡，需要给每个动作和可直接修改的字段指定阶段。',
        'stage-unknown': '动作或字段使用了这张卡未启用的更新阶段。',
        'stage-disabled': '这张卡没有启用这个更新阶段。',
        'direct-other-stage': '此字段不允许在本次更新阶段直接修改。',
        'action-other-stage': '此动作不属于本次更新阶段。',
        'direct-not-allowed': '卡上的规则不允许直接修改这项变量。',
        'not-enabled': '当前聊天尚未启用规则。', 'already-enabled': '当前聊天已启用 3.0。',
        'definition-missing': '这张卡还没有 3.0 规则。', 'definition-shape': '规则包格式不完整。', 'definition-schema': '规则定义的结构不正确。',
        'unowned-root': '只能修改此聊天初始化过的变量及其子字段。',
        'rules-conflict': '卡上规则已被修改，请重新选择导入文件。',
        'history-format': '变量回滚记录格式不正确。',
        'trigger-cycle': '触发规则无法收敛，本次没有生效。',
        'notification-failed': '结果已生效，但通知其他功能时出错。',
        'input-shape': '提交格式不正确，请按卡提供的字段或动作提交。',
        'input-number': '增量必须是有限数字，不能填写文字或空值。',
        'increment-target': '只能对已经存在的数字加减，请先初始化该字段。',
        'increment-overflow': '加减后的数值过大，无法保存。',
        'path': '路径需要由字段名组成的数组。', 'json': '提交中有不能保存的值。',
        'missing-parent': '要写入的父对象不存在，请先创建它。', 'array-index': '数组位置不合法。',
        'function_exception': '自定义函数执行失败。', 'target-missing': '找不到要更新的回复。',
        'model-request': '请求模型服务失败，本次变量没有生效。请检查小白助手的 API 地址、密钥和网络后重试。',
        'nothing-to-save': '没有等待重试保存的结果。',
        'state-schema': '结算后的状态不符合定义。', 'constraint': '结算未通过规则检查。',
        'action-precondition': '动作的前提不成立。', 'action-parameters': '动作参数不符合要求。', 'action-missing': '找不到这个动作。',
        'derived-write': '此字段由规则计算，不能直接修改。',
        'stale-target': '聊天、回复、变量或卡上规则已变化，请重新更新。', 'cancelled': '已取消，状态未改变。',
        'context-unavailable': '请先在酒馆的 API 连接中选择聊天补全，再点重算。',
        'context-missing': CONTEXT_COPY.contextMissing, 'context-target-missing': CONTEXT_COPY.targetMissing,
        'context-busy': '读取正文时遇到新的生成。',
        'save-unconfirmed': '无法确认聊天已经保存。', 'draft-conflict': '草稿已被其他编辑修改，请重新打开后合并。',
        'dependency-cycle': '规则存在循环依赖。',
        'rule-write-conflict': '多条关联规则同时负责同一字段。', 'correction-unstable': '修正规则不能得到稳定结果。',
        'function-missing': '缺少规则引用的函数。', 'function-undeclared': '函数没有在定义中声明。',
        'function_work_limit': '函数计算量超过上限，本次未生效，请检查函数是否会结束。', 'function_aborted': '函数计算已取消。',
        'function_startup_failed': '计算环境未能启动，可以重试结算。',
        'function_worker_error': '计算环境发生错误，可以重试结算。',
        'function_worker_unresponsive': '计算环境未响应，可以重试结算。',
        'function_message_error': '计算结果传递失败，可以重试结算。',
        'function_worker_unavailable': '此环境不支持独立计算线程。',
        'function_busy': '计算正在进行，请稍后再试。',
        'trigger-limit': '连续触发次数达到上限，本次未生效，请检查触发规则。',
        'nothing-to-undo': '此回复没有可撤销的提交。', 'chat-missing': '请先进入角色卡。', 'character-missing': '请先进入角色卡。',
        'commit-busy': '正在处理上一笔结果，请稍候。', 'stage-consumed': '这次结果已经提交，请重新试算。',
        'agent-unavailable': '请先启用并配置小白助手的 Agent API。', 'model-submission': '模型没有提交一次完整的变量修改，本次未生效。',
        'async-schema': '结构校验应是同步规则；领域自定义计算请使用规则函数。',
    },
};
export function playerErrorText(error: unknown, definition?: Definition): string {
    const detail = error && typeof error === 'object' && 'code' in error ? error as Diagnostic : diagnostic(error);
    if (detail.code === 'model-submission' && typeof detail.reason === 'string' && Object.hasOwn(COPY.retryReasons, detail.reason)) {
        return COPY.retryReasons[detail.reason];
    }
    if (detail.code === 'extension-execution') {return detail.extension === 'prepare' ? COPY.prepareFailed : COPY.toolFailed;}
    if (detail.code === 'extension-after-failed') {return EXTENSION_COPY.afterFailureNotice;}
    if (detail.code === 'model-request') {
        const cause = detail.cause as Diagnostic;
        const label = Object.hasOwn(COPY.modelErrors, cause.code)
            ? COPY.modelErrors[cause.code as keyof typeof COPY.modelErrors] : COPY.errors['model-request'];
        return [label,
            typeof cause.status === 'number' ? COPY.providerStatus(cause.status) : undefined,
            cause.message ? COPY.providerReason(cause.message) : undefined].filter(Boolean).join(' ');
    }
    if (detail.code === 'action-precondition' && detail.condition) {
        return [detail.actionTitle || definition?.actions.find(action => action.id === detail.action)?.title,
            COPY.conditionFailed(conditionText(detail.condition, false))].filter(Boolean).join(' · ');
    }
    if (['action-precondition', 'action-parameters', 'direct-other-stage', 'action-other-stage', 'derived-write', 'direct-not-allowed'].includes(detail.code)) {return errorText(detail, definition);}
    const path = Array.isArray(detail.path) && detail.path.every(part => typeof part === 'string') ? detail.path : undefined;
    return [path && fieldName(definition?.schema ?? {}, path), (COPY.errors as Record<string, string>)[detail.code] || COPY.technicalFailure].filter(Boolean).join(' · ');
}
function displayValue(value: unknown): string {
    if (value === undefined) {return COPY.missingValue;}
    if (value === true) {return COPY.trueValue;}
    if (value === false) {return COPY.falseValue;}
    return typeof value === 'string' ? `“${value}”` : JSON.stringify(value);
}
export function parameterIssueText(issue: ParameterIssue): string {
    const name = issue.name || COPY.parameterName;
    return COPY.parameterErrors[issue.keyword]?.(name, issue.params) || COPY.parameterInvalid(name);
}
function conditionValueText(operand: ConditionValue): string {
    const name = operand.before ? COPY.conditionBefore(operand.name || COPY.computedValue) : operand.name;
    return [name, displayValue(operand.value)].filter(Boolean).join(' ');
}
export function conditionText(condition: Condition, author = true): string {
    switch (condition.kind) {
        case 'any': return COPY.conditionAny(condition.conditions.map(item => conditionText(item, author)));
        case 'function': return author ? [COPY.conditionFunction(condition.id, condition.expected), condition.description].filter(Boolean).join(' · ') : COPY.conditionUnavailable;
        case 'comparison': return COPY.conditionCompare(conditionValueText(condition.left), COPY.comparisonSymbols[condition.operator], conditionValueText(condition.right));
        case 'value': return COPY.conditionCompare(conditionValueText(condition.operand), '=', displayValue(condition.expected));
    }
}
export function restorationLabel(result: Success): string {
    if (!result.restoration?.length) {return COPY.restored;}
    return result.restoration.some(issue => ['constraint', 'state-schema'].includes(issue.code)) ? COPY.restoredConflict : COPY.restoredUnchecked;
}
export function restorationText(issue: Diagnostic): string {
    if (['constraint', 'state-schema'].includes(issue.code)) {
        const fields = issue.fields as { path: Path; value?: Json }[] | undefined;
        return (issue.code === 'constraint' ? COPY.constraintConflict(String(issue.description || issue.rule)) : COPY.schemaConflict) + (fields?.length
            ? COPY.currentFields(fields.map(field => `${field.path.join(' → ')}为${field.value === undefined ? COPY.missingValue : typeof field.value === 'string' ? `“${field.value}”` : JSON.stringify(field.value)}`)) : '');
    }
    return COPY.ruleCheckFailed(issue.description ? String(issue.description) : issue.rule);
}
export function errorText(error: unknown, definition?: Definition): string {
    const detail = error && typeof error === 'object' && 'code' in error ? error as Diagnostic : diagnostic(error);
    const path = Array.isArray(detail.blockedPath) ? detail.blockedPath : Array.isArray(detail.path) ? detail.path : undefined;
    const name = path ? fieldName(definition?.schema ?? {}, path) : undefined;
    if (detail.code === 'direct-not-allowed') {
        return [name, COPY.errors['direct-not-allowed']].filter(Boolean).join(' · ');
    }
    if (detail.code === 'derived-write' && name) {return COPY.derivedField(name);}
    if (detail.code === 'action-other-stage' || detail.code === 'direct-other-stage') {
        const stages = (detail.allowedStages as UpdateStage[] | undefined)?.map(stage => COPY.stageNames[stage]).join('、');
        const actionName = definition?.actions.find(action => action.id === detail.action)?.title || detail.actionTitle || detail.action;
        if (stages && detail.code === 'action-other-stage' && actionName) {return COPY.actionStageOnly(String(actionName), stages);}
        if (stages && detail.code === 'direct-other-stage' && name) {return COPY.directStageOnly(name, stages);}
    }
    if (detail.code === 'action-precondition' && detail.condition) {
        return [detail.actionTitle || detail.action || detail.rule, COPY.conditionFailed(conditionText(detail.condition))].filter(Boolean).join(' · ');
    }
    if (detail.code === 'action-parameters' && detail.parameters?.length) {
        return [detail.actionTitle || detail.action || detail.rule, detail.parameters.map(parameterIssueText).join('；')].filter(Boolean).join(' · ');
    }
    const label = (COPY.errors as Record<string, string>)[detail.code] || detail.message || detail.code || COPY.failed;
    return [typeof detail.opening === 'number' ? COPY.openingName(detail.opening) : '', typeof detail.operation === 'number' ? '第 ' + (detail.operation + 1) + ' 条操作' : '', Array.isArray(detail.path) ? detail.path.join(' → ') : typeof detail.path === 'string' ? detail.path : '', detail.rule,
        Array.isArray(detail.rules) ? detail.rules.join(' → ') : '', detail.functionId, label, detail.errorName, detail.message !== label ? detail.message : ''].filter(Boolean).join(' · ');
}
