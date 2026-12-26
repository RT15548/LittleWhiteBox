import { diagnostic } from '../engine/diagnostics.js';
import { CONTEXT_COPY } from '../../shared/context-copy.js';
import { UPDATE_BUTTONS } from '../../shared/update-buttons.js';
import { EXTENSION_COPY } from '../extensions/copy.js';
import { fieldName } from '../definition/schema-fields.js';
import type { RollbackTarget } from '../runtime/host.js';
import type { RetryProgress } from '../model/retry.js';
import type { JsonSyntax } from '../model/json-syntax.js';
import type { Condition, ConditionValue, Definition, Diagnostic, Finding, Json, ParameterIssue, Path, Success, UpdateStage } from '../types.js';
const settlementFailed = '结算失败';
const retryCalculation = '重新计算', retryAi = '重新请求 AI';
export const COPY = {
    ...UPDATE_BUTTONS,
    title: '变量 3.0', author: '制作规则', play: '当前聊天', close: '关闭',
    noRules: '还没有变量规则', scopeLocations: '规则应用位置', fields: '记录什么', actions: '可以做什么', editSource: '编辑规则源码', sharing: '规则包分享',
    packageHelp: '规则包包含这张卡的变量规则、工具和脚本。导出的是已存入角色卡的版本。',
    file: '文件',
    draft: '规则草稿', saveDraft: '保存草稿', savedDraft: '草稿已保存', check: '检查规则',
    checkTitle: '检查规则', checkPassed: '规则基础检查通过', checkFailed: '规则还不能使用：',
    reviewCount: (count: number) => `基础检查通过 · 有 ${count} 处需要核对`,
    changedDraft: '草稿已修改，请重新检查。',
    reviewErrors: (count: number) => `规则中有 ${count} 处确定错误，请查看下方原因。`,
    finding: { error: '确定错误', conflict: '写入冲突', risk: '条件风险' },
    checkOperand: (operation: string, n: number) => `${operation} 的第 ${n} 项`,
    checkMismatch: (where: string, actual: string, expected: string) => `${where}需要${expected}，这里可能得到${actual}。`,
    checkConstraint: (where: string, { keyword, params, actual, otherActuals }: NonNullable<Finding['constraint']>): string => {
        if (keyword === 'additionalProperties') {return `写入的对象不允许包含「${where}」。`;}
        const expected = COPY.parameterErrors[keyword](where, params);
        const values = [actual, ...otherActuals ?? []].map(displayValue).join(COPY.typeChoice);
        return `${expected}，这里可能得到 ${values}${keyword === 'minItems' || keyword === 'maxItems' ? ' 项' : ''}。`;
    },
    checkDivision: '除数为 0，无法计算。',
    checkFunction: '这里缺少要调用的函数名称。',
    checkValue: '这里',
    checkReview: '修正写回后再次检查时：',
    checkAction: (id: string) => `动作「${id}」`,
    checkEffect: (index: number) => `第 ${index} 个效果`,
    checkParameter: (path: string) => `动作参数：${path}`,
    checkSource: (path: string) => `来源：${path}`,
    checkUse: (path: string) => `同一个值还用在：${path}`,
    checkBinding: (path: string) => `适用对象：${path}`,
    checkBranch: (path: string, truth: boolean) => `条件：${path} ${truth ? '成立' : '不成立'}`,
    checkConflict: '请核对这个值在使用前是否会修复。',
    checkTypes: { missing: '缺失值', unknown: '未知类型', json: '有效的值' } as Record<string, string>,
    typeChoice: '或',
    review: '请助手核对', reviewRequest: '请根据玩法要求核对这些疑点，用独立预期试算。保留有意的写法，修正确认的错误后用原场景复验。',
    reviewField: (field: string, names: string[]) => `没有找到「${field}」的定义或写入来源。${names.length ? '可核对的字段：' + names.join('、') : ''}`,
    reviewContext: '这里直接读取动作参数会得到空值。请核对判断条件。',
    reviewTypes: (op: string, types: string) => `请核对 ${op} 的参数类型：${types}。`,
    reviewLocation: '查看定义位置',
    checkScope: '已检查规则结构与引用、函数和扩展脚本语法，以及各开场的初始化。',
    checkNext: '本次未试算具体玩法，也未在酒馆试玩。可请助手继续验证关键操作和边界情况。',
    checkOpening: '主开场的开局变量',
    saveCard: '存入角色卡', savedCard: '规则已保存到角色卡',
    enable: '启用规则',
    importRules: '导入规则包到此卡', exportRules: '导出卡上规则包',
    importConfirm: '将完整替换当前角色卡的规则与扩展源码。聊天变量、回滚记录及未保存的草稿不变。继续吗？',
    importedRules: '卡上规则已替换，之后的更新直接使用新规则。已有草稿已保留。', exportedRules: '规则已导出',
    investigate: '让小白助手排查', failureTools: '失败现场', importFailure: '导入失败现场',
    exportFailure: '导出失败现场', exportCheck: '验证并导出复现用例',
    failureHelp: '当前聊天临时保留最近一次失败。需要交给制卡者或离线排查时，可在修改规则前导出。',
    importFailureConfirm: '用文件替换当前临时现场？只用于排查，不改角色卡和聊天进度。',
    exportFailureConfirm: '文件含当时的变量、规则源码、操作参数和准备数据。分享前请检查隐私。继续导出吗？',
    exportCheckConfirm: '用例包含变量、操作参数和准备数据，预期为重现原来的拒绝。继续导出吗？',
    importedFailure: '导入的记录', recentFailure: '最近一次',
    failureRequest: (floor: number, stage: UpdateStage): string => `请排查${COPY.floorResult(floor)}${COPY.stageNames[stage]}的变量结算，说明原因和修复方案，等我确认再修改。`,
    failureContext: (id: string, imported: boolean) => `变量 3.0 ${imported ? '导入现场' : '运行现场'}：${id}。先用 st.state3.getFailure 读取此编号的摘要，过期时告知我。JSON 格式错误按每次请求的语法诊断排查。有可执行的提交时用 replayFailure，区分原规则复现和新规则复验。`,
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
        enum: (name: string) => `${name}不在可选范围内`,
        const: (name: string, p: Record<string, unknown>) => Object.hasOwn(p, 'allowedValue')
            ? `${name}必须为 ${displayValue(p.allowedValue)}` : `${name}与指定值不符`,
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
    omittedConditions: (count: number) => `另有 ${count} 项条件未保留`,
    omittedValue: '（原值已省略）',
    conditionFunction: (name: string, expected: boolean) => expected ? `函数 ${name} 判定不成立` : `函数 ${name} 判定成立，需要不成立`,
    conditionBefore: (name: string) => `本次操作前的${name}`,
    computedValue: '计算结果', trueValue: '是', falseValue: '否',
    comparisonSymbols: { eq: '=', ne: '≠', lt: '<', lte: '≤', gt: '>', gte: '≥' },
    sourceGroup: (name: string, count: number) => `${name} · ${count} 项`,
    restoredChanges: '恢复的变化',
    pluginUpdate: '更新方式', auto: '回复后自动更新',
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
    actionsApplied: (count: number) => `执行了 ${count} 个动作`, noActions: '无变化',
    resultTab: '结果', processTab: '过程', fullTimeline: '完整时间线',
    actionCount: (count: number) => `${count} 次`,
    fieldCount: (count: number) => `${count} 个字段`,
    requestNumber: (count: number) => `第 ${count} 次请求`,
    requestTime: (ms: number) => `${Math.round(ms / 100) / 10} 秒`,
    jsonProblem: {
        'invalid-escape': '转义符写错', 'control-character': '字符串里有未转义的控制字符',
        'unclosed-string': '字符串缺少结束引号', 'unclosed-object': '缺少右花括号 }', 'unclosed-array': '缺少右方括号 ]',
        'trailing-comma': '末尾多了逗号', 'expected-key': '缺少带双引号的字段名', 'expected-colon': '字段名后缺少冒号',
        'expected-comma': '缺少分隔逗号', 'expected-value': '缺少有效的值', 'wrong-close': '括号不匹配',
        'invalid-number': '数字格式错误', 'invalid-literal': '固定值拼写错误', 'trailing-data': '完整参数后还有多余内容',
    },
    jsonLayer: { arguments: 'JSON', input_json: '内层 JSON' },
    jsonPosition: (line: number, column: number) => `第 ${line} 行第 ${column} 列`,
    jsonRepeat: {
        identical: (n: number) => `与第 ${n} 次提交完全相同`,
        'same-position': (n: number) => `与第 ${n} 次同一位置出错`,
        'same-kind': (n: number) => `与第 ${n} 次错误同类，位置不同`,
    },
    jsonFragment: (field: string, offset: number) => `${field} · 偏移 ${offset} · ▏标记出错处，内容已遮盖`,
    toolResponse: '调用工具', retryTransport: '请求重试',
    rollbackPending: '已撤销原结算，撤销结果尚未确认保存。请先重试保存。',
    failurePending: '结算失败，失败记录尚未确认保存。请先重试保存。',
    rollbackFailed: '重算失败', rollbackEffect: '原结算已撤销，本次操作未生效。',
    rollbackEmpty: '原结算已撤销，本次没有新变化',
    rollbackUnchanged: (reason: string) => `原结算已撤销 · 本次${reason}`,
    keptEdits: '本楼已有修改仍然生效。', existingChanges: '本楼已生效的修改',
    failedBatch: (n: number) => `本次提交的 ${n} 条操作均未生效。`,
    actionNotApplied: '本次行动未生效。',
    batchCheck: '整批校验失败', submittedList: '本次提交', failureDetails: '错误详情',
    conditionDetails: '规则说明', functionBlocked: '未通过角色卡的条件检查',
    itemStatus: { 'static-passed': '参数检查通过', passed: '试算通过', rejected: '未通过', unchecked: '未检查' },
    allChanges: '全部变量变化', noNetChange: '最终变量没有变化',
    priorValue: '修改前', nextValue: '修改后', showText: '查看全文', path: '完整路径',
    position: (index: number) => `第 ${index + 1} 条`, historySteps: '变化经过',
    retryAi,
    uncertainRetry: '上次请求结果未知，仍要重新发送吗？',
    unchanged: { same: '数值未变', offset: '变化抵消', corrected: '规则修正' },
    aiJudgment: (reason: string) => `AI 判断：${reason}`,
    submitted: (count: number) => `提交 ${count} 条操作`,
    previousItem: '上次同一位置', currentItem: '本次', itemChanged: '有变化',
    shorterBatch: (count: number) => `比上次少 ${count} 条操作`,
    submittedEmpty: 'AI 判断无需修改', withdrawn: 'AI 重新判断后撤回修改',
    beforeEdited: '正文已修改，以下是修改前的结算结果。',
    messageEdited: '正文已修改', retryCalculation,
    settle: '手动结算', unsettled: '未结算', recompute: '重新结算', skipBefore: '跳过结算',
    reconcile: '核对并校正这条回复的变量', reviewEntry: 'AI 校正', reviewFocus: '重点核对什么？（选填）',
    reviewHint: '留空则核对整条回复，例如有没有漏记物品、算错数量。',
    startReview: '开始核对', reviewing: '正在核对本条回复和已生效的变化…', applyReview: '确认校正',
    reviewFindings: '核查结果', reviewUnchanged: '本次未修改变量', reviewSaved: '已校正', undoReview: '撤销上一次校正',
    reviewActions: (names: string[]) => '待执行：' + names.join('、'),
    reviewFollowUp: (title: string) => '确认后还会执行「' + title + '」。',
    undoReviewConfirm: '撤销上一次校正，保留原结算和之前的修改？',
    floorButtons: {
        settle: '结算', recompute: '重算', reconcile: '校正', result: '结果', retryCalculation, retryAi, skipBefore: '跳过', retrySave: UPDATE_BUTTONS.retrySave,
        cancel: UPDATE_BUTTONS.cancel, settings: UPDATE_BUTTONS.settings,
    },
    undoReply: '撤销整楼结算',
    manualEdit: '玩家手动修改',
    floorTotal: '本楼合计', changeLog: '修改明细', cardOperation: '卡片操作', modelOperation: 'AI 结算', scriptOperation: '脚本操作',
    recomputeConfirm: (targets: RollbackTarget[]): string => {
        const floors = targets.map(({ index, current, alternatives }) => {
            const floor = COPY.floorResult(index);
            return alternatives ? floor + (current ? '（含其他回复）' : '的其他回复') : floor;
        });
        return `将撤销${floors.join('、')}的变量变化，包括手动修改。继续吗？`;
    },
    undoConfirm: '将清除本楼及之后所有回复版本的结算记录。继续吗？',
    rollbackChanged: '涉及的楼层或回复记录已变化，请重新确认撤销范围。',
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
        sent: '等待 AI 回复', rewound: '已撤销原结算',
        received: '收到回复', queued: '排队中', waiting: '等待中', interrupted: '等待重读', capturing: '读取正文', rewinding: '撤销旧结算',
        ready: '', local: '本地结算', preparing: '准备中', requesting: '等 AI', correcting: '纠错中',
        processing: '处理中', submitted: '检查提交', tool: '执行工具', calculating: '计算中', confirming: '待确认', saving: '保存中',
        prepare: '结算前脚本', committed: '结算后脚本',
        success: '已更新', unsaved: '保存待确认', failed: settlementFailed, cancelled: '已取消',
    } as Record<string, string>,
    summary: (requests: number, corrections: number, seconds: number, local?: boolean, resumed?: boolean) => [
        local ? '本地结算 · 未调用 AI' : requests ? `AI 请求 ${requests} 次` : '未调用 AI',
        corrections && `自动纠错 ${corrections} 次`, resumed && '沿用上次提交，未重新请求 AI', `用时 ${seconds} 秒`,
    ].filter(Boolean).join(' · '),
    prepareFailed: '角色卡的结算前脚本出错，请联系作者检查。',
    toolFailed: '角色卡工具执行失败，请联系作者检查。',
    submittedAgain: (count: number) => `重新提交 ${count} 条操作`,
    steps: {
        sent: '已发送请求', rewound: '已撤销原结算', resuming: '沿用原提交，重新计算',
        received: '收到 AI 回复', queued: '等待前面的结算完成', waiting: '等待酒馆空闲', interrupted: '读取被打断，空闲后重读',
        local: '按角色卡规则在本地结算', preparing: '开始结算', requesting: '等待 AI 回复', processing: 'AI 已回复，正在检查', tool: '执行角色卡工具',
        prepare: '执行角色卡结算前脚本', committed: '执行角色卡结算后脚本',
        calculating: '计算变量变化', saving: '保存结算结果', success: '结算完成', unsaved: '保存未确认', failed: settlementFailed,
    } as Record<string, string>,
    elapsed: (step: string, seconds: number) => `${step} · 已用 ${seconds} 秒`,
    providerStatus: (status: number) => `HTTP ${status}`,
    providerCooldown: (ms: number) => `服务要求等待 ${ms / 1000} 秒`,
    retryLocal: '重试会沿用 AI 的回复，无需再次请求。',
    retryReasons: {
        'invalid-reason': 'AI 提交的操作说明需要填写文字。',
        'invalid-arguments': 'AI 提交的工具参数有误', 'conflicting-operands': 'AI 同时提交了互相矛盾的操作',
        'repeated-handoff': 'AI 重复读取资料，未提交结果',
        'missing-write': 'AI 没有单独提交结算结果', 'truncated': 'AI 回复不完整',
        'empty-response': 'AI 回复为空', 'missing-no-change-reason': 'AI 未说明无变化的原因', 'missing-findings': 'AI 未提交核查结果',
        'invalid-json': 'AI 提交的 JSON 无法解析', 'invalid-shape': 'AI 提交的内容格式不符',
        AGENT_RESPONSE_REFUSED: 'AI 拒绝回复', 'model-submission': 'AI 未提交有效结果',
        function_startup_failed: '计算环境未能启动', function_worker_unresponsive: '计算环境未响应',
        function_worker_error: '计算环境出错', function_message_error: '计算结果传递失败',
        'stale-target': '回复或变量已变化', 'save-unconfirmed': '保存未确认',
    } as Record<string, string>,
    retryRules: '提交未通过规则检查',
    retryFormat: '切换请求格式',
    phaseLabel: ({ phase, progress }: { phase: string; progress?: RetryProgress }): string => {
        if (!progress) {return COPY.phases[phase] ?? COPY.steps[phase];}
        const name = phase === 'saving' ? '重存' : phase === 'calculating' ? '重算' : phase === 'correcting' ? '纠错' : '重试';
        return `${name} ${progress.attempt}/${progress.limit}`;
    },
    diagnosticStep: (index: number) => `第 ${index + 1} 条操作`,
    diagnosticRule: (rule: string) => `规则「${rule}」`,
    diagnosticMember: (member: string) => `对象 ${member}`,
    diagnosticField: (field: string) => `字段 ${field}`,
    diagnosticDefinitionHelp: '请将这条结果交给制卡者检查规则。',
    diagnosticInputHelp: '请检查这一项的输入后重试。',
    diagnosticTargetHelp: '请换成当前存在且允许选择的目标后重试。',
    diagnosticKeyHelp: '请使用未被占用的成员键后重试。',
    diagnosticConflictHelp: '请选择不会写到同一位置的目标后重试。',
    diagnosticConstraint: '规则检查',
    reasons: { init: '新建时赋值', input: '直接修改', action: '动作', derive: '关联计算', correct: '规则修正', trigger: '状态触发', script: '计算脚本' },
    openingName: (index: number) => `第 ${index + 1} 条开场`,
    openingHelp: '各开场的不同初值写在 openings，顺序与开场白一致；共用值写在 initial。',
    errors: {
        'failure-expired': '这次失败现场已释放，可在「制作规则」中导入先前导出的文件。',
        'failure-file': '无法读取失败现场，请选择导出的完整现场文件。',
        'failure-capture': '未能保留这次排查详情。结算结果仍可在楼层查看。',
        'failure-rules-changed': '卡上的规则已经修改，无法导出原版本。仍可让小白助手排查。',
        'failure-no-check': '这次失败无法转为规则测试。',
        'failure-check-state': '结算前的变量不符合当时的规则，无法作为测试起点。',
        'failure-check-prepared': '缺少规则实际读取的准备数据，无法验证用例。',
        'model-delivery-unknown': '请求中断，未收到确认。',
        'opening-start-required': '这张卡按开场设置初值，请在只有开场白的新聊天中启用规则。',
        'source-reserved': '此来源名称由系统使用，请为卡内提交选择其他名称。',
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
        'model-request': '请求模型服务失败，本次变量没有生效。',
        'nothing-to-save': '没有等待重试保存的结果。',
        'state-schema': '结算后的状态不符合定义。', 'constraint': '结算未通过规则检查。',
        'action-precondition': '动作的前提不成立。', 'action-parameters': '动作参数不符合要求。', 'action-missing': '找不到这个动作。',
        'scope-container': '此位置的数据与规则要求的对象或列表不符。',
        'scope-missing': '找不到引用的规则或位置。', 'scope-cycle': '局部规则循环引用。',
        'scope-target': '请按动作指定的范围选择目标。', 'scope-structure': '请用指定的动作新增或移除成员。',
        'target-exists': '该成员已存在。', 'target-missing-member': '找不到选中的成员。',
        'effect-conflict': '同一步的多个效果写到了重叠的位置。',
        'derived-write': '此字段由规则计算，不能直接修改。',
        'stale-target': '聊天、回复、变量或卡上规则已变化，请重新更新。', 'cancelled': '已取消，状态未改变。',
        'context-unavailable': '请先在酒馆的 API 连接中选择聊天补全，再点重算。',
        'context-missing': CONTEXT_COPY.contextMissing, 'context-target-missing': CONTEXT_COPY.targetMissing,
        'context-busy': '读取正文时遇到新的生成。',
        'save-unconfirmed': '无法确认聊天已经保存。', 'draft-conflict': '草稿已被其他编辑修改，请重新打开后合并。',
        'dependency-cycle': '规则存在循环依赖。',
        'rule-write-conflict': '多条关联规则同时负责同一字段。', 'correction-unstable': '修正规则不能得到稳定结果。',
        'function-missing': '缺少规则引用的函数。', 'function-undeclared': '函数没有在定义中声明。',
        'function-shape': '请只写一个同步函数或箭头函数，不能使用 async 或生成器（function*）。',
        'function-syntax': '规则函数存在语法错误。',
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
export function diagnosticLocation(issue: Diagnostic, definition?: Definition) {
    if (!issue.blame && !issue.source && !issue.member) {return '';}
    const action = issue.actionTitle || definition?.actions.find(action => action.id === issue.action)?.title || issue.action;
    const stage = issue.stage ? COPY.stageNames[issue.stage as keyof typeof COPY.stageNames] : undefined;
    const source = issue.source === 'constraint' ? COPY.diagnosticConstraint : issue.source && COPY.reasons[issue.source as keyof typeof COPY.reasons];
    const member = Array.isArray(issue.member) && issue.member.length ? issue.member.join(' → ') : undefined;
    const field = Array.isArray(issue.path) && issue.path.every(part => typeof part === 'string') ? issue.path.join(' → ') : undefined;
    return [stage, typeof issue.operation === 'number' ? COPY.diagnosticStep(issue.operation) : undefined,
        action, source, issue.rule && issue.rule !== issue.action ? COPY.diagnosticRule(issue.rule) : undefined,
        member ? COPY.diagnosticMember(member) : undefined, field && field !== member ? COPY.diagnosticField(field) : undefined].filter(Boolean).join(' · ');
}
export function diagnosticHelp(issue: Diagnostic) {
    if (issue.blame === 'definition') {return COPY.diagnosticDefinitionHelp;}
    if (issue.blame !== 'input') {return '';}
    switch (issue.code) {
        case 'target-missing-member': case 'scope-target': return COPY.diagnosticTargetHelp;
        case 'target-exists': return COPY.diagnosticKeyHelp;
        case 'effect-conflict': return COPY.diagnosticConflictHelp;
        default: return COPY.diagnosticInputHelp;
    }
}
// The Agent boundary already redacts credentials. Preserve the returned message
// verbatim; neither HTTP status nor provider prose identifies a unique cause.
export function providerErrorText(cause: Diagnostic, api?: unknown) {
    const role = typeof api === 'string' && api ? api : undefined;
    const status = typeof cause.status === 'number' ? COPY.providerStatus(cause.status) : undefined;
    const code = cause.code !== 'execution' && cause.code !== cause.message ? cause.code : undefined;
    const header = [role, status, code].filter(Boolean).join(' · ');
    return [header, cause.message].filter(Boolean).join('\n');
}
function rangeChanged(detail: Diagnostic) {
    return detail.code === 'stale-target' && (detail.reason ?? (detail.details as Diagnostic | undefined)?.reason) === 'rollback-range';
}
export function playerErrorText(error: unknown, definition?: Definition): string {
    const detail = error && typeof error === 'object' && 'code' in error ? error as Diagnostic : diagnostic(error);
    if (rangeChanged(detail)) {return COPY.rollbackChanged;}
    if (detail.code === 'model-submission') {return errorText(detail, definition);}
    if (detail.code === 'extension-execution') {return detail.extension === 'prepare' ? COPY.prepareFailed : COPY.toolFailed;}
    if (detail.code === 'extension-after-failed') {return EXTENSION_COPY.afterFailureNotice;}
    if ((detail.code === 'model-request' || detail.code === 'model-delivery-unknown') && detail.cause) {
        const text = providerErrorText(detail.cause as Diagnostic, detail.api) || COPY.errors[detail.code];
        return typeof detail.retryAfterMs === 'number' ? [text, COPY.providerCooldown(detail.retryAfterMs)].join('\n') : text;
    }
    if (detail.code === 'action-precondition' && detail.condition) {
        const text = conditionText(detail.condition, false);
        return [detail.actionTitle || definition?.actions.find(action => action.id === detail.action)?.title,
            detail.condition.kind === 'function' ? text : COPY.conditionFailed(text)].filter(Boolean).join(' · ');
    }
    if (['action-precondition', 'action-parameters', 'direct-other-stage', 'action-other-stage', 'derived-write', 'direct-not-allowed'].includes(detail.code)) {return errorText(detail, definition);}
    const address = detail.target ?? detail.path;
    const path = Array.isArray(address) && address.every(part => typeof part === 'string') ? address : undefined;
    const label = path && (detail.target || detail.scope ? path.join(' → ') : fieldName(definition?.schema ?? {}, path));
    return [label, (COPY.errors as Record<string, string>)[detail.code] || COPY.technicalFailure].filter(Boolean).join(' · ');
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
    return [name, operand.omitted ? COPY.omittedValue : displayValue(operand.value)].filter(Boolean).join(' ');
}
export function conditionText(condition: Condition, author = true): string {
    switch (condition.kind) {
        case 'any': {
            const items = condition.conditions.map(item => conditionText(item, author));
            if (condition.omitted) {items.push(COPY.omittedConditions(condition.omitted));}
            return COPY.conditionAny(items);
        }
        case 'function': return author
            ? [COPY.conditionFunction(condition.id, condition.expected), condition.denial?.message, condition.description].filter(Boolean).join(' · ')
            : condition.denial?.message || COPY.functionBlocked;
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
export function syntaxText({ field, line, column, kind, repeat }: JsonSyntax) {
    return [COPY.jsonLayer[field], COPY.jsonPosition(line, column), COPY.jsonProblem[kind],
        repeat && COPY.jsonRepeat[repeat.match](repeat.request)].filter(Boolean).join(' · ');
}
export function errorText(error: unknown, definition?: Definition): string {
    const detail = error && typeof error === 'object' && 'code' in error ? error as Diagnostic : diagnostic(error);
    if (rangeChanged(detail)) {return COPY.rollbackChanged;}
    if (detail.code === 'model-submission') {
        if (detail.syntax) {return syntaxText(detail.syntax);}
        return typeof detail.reason === 'string' && Object.hasOwn(COPY.retryReasons, detail.reason)
            ? COPY.retryReasons[detail.reason] : COPY.errors[detail.code];
    }
    const path = Array.isArray(detail.blockedPath) && detail.blockedPath.every(part => typeof part === 'string') ? detail.blockedPath : Array.isArray(detail.path) ? detail.path : undefined;
    const name = path ? fieldName(definition?.schema ?? {}, path) : undefined;
    if (detail.code === 'function-syntax' || detail.code === 'function-shape') {
        const position = typeof detail.line === 'number' && typeof detail.column === 'number'
            ? `第 ${detail.line} 行第 ${detail.column} 列` : '';
        const label = detail.engine === 'QuickJS' ? '当前 QuickJS 引擎不支持这段语法。' : COPY.errors[detail.code];
        return [label, detail.path, position, detail.message].filter(Boolean).join(' · ');
    }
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
    return [typeof detail.opening === 'number' ? COPY.openingName(detail.opening) : '', typeof detail.operation === 'number' ? '第 ' + (detail.operation + 1) + ' 条操作' : '', Array.isArray(detail.path) ? detail.path.map(part => typeof part === 'string' ? part : part?.scope).join(' → ') : typeof detail.path === 'string' ? detail.path : '', detail.rule,
        Array.isArray(detail.rules) ? detail.rules.join(' → ') : '', detail.functionId, label, detail.errorName, detail.message !== label ? detail.message : ''].filter(Boolean).join(' · ');
}
