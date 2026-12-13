import { MEMORY_COPY, MEMORY_SAVE_ERRORS, MEMORY_RESULT_COPY } from './copy.js';
import { agentErrorGuidance } from '../../agent-core/runtime/error-guidance.js';

const cardRequirements = `整理后的卡片用来做什么
整理后的事件卡片用于以后聊天时的记忆检索。我可能只提起某个人名、称呼、地点、物件、动作、约定或一句原话，系统需要据此找回相应的经历。

合并时，单张卡片的正文可以变长。按剧情发生顺序保留各条记录中有辨识度的信息，包括人名与称呼、时间地点、物件、具体动作和关键原话，以及人物关系变化、承诺及其条件、秘密、伏笔和未解决的线索。
写清各个重要行为对应的原因、结果和影响。只依据卡片已经记录的内容整理，保持原有事实、立场、归属和不确定性，不推断动机或因果关系。删去重复表述和空话，独立保留且已经简洁的卡片不用改。

连续性
按卡片的实际排列顺序整理，过去的合并可能使编号不连续。每次只能合并一段相邻的卡片。两张卡片之间隔着不属于同一记忆单位的卡片时，这两张卡片不合并。
一个记忆单位结束、剧情转入其他事件之后，即使相同人物回到相同地点、做相同的事，也作为新的记忆单位记录。

示例剧情
下面八张卡片仅用于说明整理尺度。
1. 夜里阿岚提议明早出海捕鱼，众人同意。
2. 清晨阿岚与小周划船出海。
3. 阿岚第一次下潜，捕到一条石斑。
4. 阿岚浮出水面，小周把鱼拉上船。
5. 第二次下潜，阿岚被礁石划伤手臂。
6. 两人返回营地。
7. 老陈在营地处理鱼，阿岚包扎伤口。
8. 晚饭分配食物，小周把自己的那份让给阿岚。`;

const cardWorkflow = `逐页处理
每读完一页就暂存这一页能确定的修改，确认工具已接受后再继续。没有修改也要确认该页。分页只影响读取，页末可能尚未结束的部分，记下卡片编号和线索，结合下一页开头判断是否合并。跨页合并时使用暂存后仍保留的卡片编号，需要时只回看相关卡片。
最后一页处理完就结束，简要说明整理结果、代表性的合并和存疑之处。`;

function cardShortcut(id, label, hint, instructions) {
    return {
        id, label, hint, review: { collection: 'events', view: 'cards' },
        question: [
            `请按${label}颗粒度精简当前聊天的全部 L2 事件卡片，直接修改并保存。只看已有事件卡片，不查聊天原文或锚点，不重做因果分析，也不更新维护进度。`,
            cardRequirements, instructions, cardWorkflow,
        ].join('\n\n'),
    };
}

export const MEMORY_CHAT_COPY = Object.freeze({
    entry: '与助手聊天', title: '总结助手', close: '关闭助手', back: '返回维护记录',
    user: '你', assistant: '助手', previousAnswer: '上一版回复', input: '和总结助手说些什么…', send: '发送', stop: '停止当前回复',
    regenerate: '重答上一条请求', regenerateHint: '基于当前状态重新处理，不回滚已保存的修改。',
    clear: '清空对话', clearTitle: '清空与助手的对话？', clearRunningTitle: '停止并清空对话？',
    clearDetail: '仅清空人工对话和输入，已保存的记忆修改、维护记录不受影响。',
    clearRunningDetail: '当前人工任务会停止；已经保存的修改保留。', clearRunning: '停止并清空', cancel: '取消',
    empty: '可以直接问我，也可以让我处理记忆。',
    emptyHint: '例如：为什么维护停住了？继续处理未完成的部分。',
    shortcutLabel: '精简事件卡并保存',
    shortcuts: [
        cardShortcut('condense-events-fine', '细', '按具体事件去重，合并被拆开的片段', `细颗粒度
记忆单位是连续剧情中的一次具体事件。
检查相邻卡片是否重复记录同一件事，或者把同一次事件拆成了几个不完整的片段。比如几张卡片分别记录了同一个行为的开始、进行和结束，就把它们合并为一张完整的卡片。
已经能独立描述不同事件的卡片保持独立，即使它们的时间、地点和人物都相同。
示例中，第 3、4 张是同一次下潜的过程，合并为一张。其余卡片各自都是完整的事件，保持独立，合并后共 7 张。`),
        cardShortcut('condense-events-medium', '中', '按完整经历归并，目标是保留一半以内', `中颗粒度
记忆单位是连续剧情中人物的一次完整经历。
一次经历可以包含起因、准备、行动、交谈、反应、过程中的波折和最终结果。其中的多个行为即使各自能独立描述，只要属于同一次经历，也组织到同一张卡片里。
判断一次经历是否结束时，观察以下变化：
- 时间明显跳跃，之前的事情已经告一段落。
- 核心人物发生变化，剧情开始围绕另一批人物展开。
- 人物已经完成当前的事情，开始处理另一件事情。
如果前面的计划、准备与后面的实际行动直接衔接，中间没有插入其他独立剧情，即使经过了一段时间，也可以归入同一次经历。人物为了完成同一件事而转移地点，仍属于同一次经历。
示例中，第 1–6 张从提议出海到捕捞结束返回，是一次经历。第 7–8 张在营地处理食物和吃晚饭，是另一次经历。合并后共 2 张。
整理目标是将全部卡片减少到整理前总数的一半以内。逐段整理时，主动检查是否还有能够归入同一次经历的相邻卡片。如果剧情本身包含大量独立经历，可以保留超过目标数量的卡片。`),
        cardShortcut('condense-events-coarse', '粗', '按完整活动归并，目标是保留三分之一以内', `粗颗粒度
记忆单位是连续剧情中的一项完整活动。
阅读一段剧情时，判断其中的人物在做什么、经历了哪些过程、这些行为共同完成了什么事情。
一项活动可以包含多次经历，涉及不同的地点、人物和行为。只要这些经历共同构成一项内容明确、有阶段性结果的活动，就组织到同一张卡片中。一项活动取得阶段性结果、剧情转入另一项活动时，这项活动结束。
卡片标题概括整项活动，正文按实际发生的顺序记录其中有辨识度的具体经历。
示例中，第 1–8 张共同构成一次「海上捕捞与营地食物分配」，合并为 1 张。正文依次写到提议出海、首次下潜捕到石斑、小周把鱼拉上船、第二次下潜时阿岚受伤、返回营地、老陈处理鱼、阿岚包扎伤口和小周让出自己那份食物。
活动的范围限定在一段连续剧情内。不同时间分别开展的捕捞、采集和狩猎，各自是独立的活动，不归纳为「荒岛求生」这类长期主题。
整理目标是将全部卡片减少到整理前总数的三分之一以内。充分归并能够共同构成一项完整活动的相邻卡片。如果剧情本身包含大量独立活动，可以保留超过目标数量的卡片。`),
    ],
    lifetime: '关闭窗口不丢对话；切换或重新加载聊天后清空。已保存的记忆修改不受影响。',
    loading: '正在读取当前状态…', unavailable: '当前聊天尚未就绪。', latest: '回到最新 ↓',
    older: '更早的对话', newer: '较新的对话', historyPage: (from, to, total) => `${from}–${to} / ${total} 轮`,
    busy: '助手正在处理上一条消息，请等待完成或先停止。',
    queue: '等待当前自动维护结束', waiting: '等待上一轮停止', takeover: '停止自动维护，立即处理此消息',
    automatic: '自动维护正在运行', automaticQueued: '自动维护等待中',
    phases: MEMORY_COPY.actions,
    statuses: { queued: '等待处理', running: '正在处理', completed: '已回复', failed: '本轮未完成', cancelled: '已停止', unconfirmed: '保存结果尚未确认', ...MEMORY_RESULT_COPY },
    saved: MEMORY_COPY.saved, staged: MEMORY_COPY.staged,
    indexPending: '本轮保存时检索索引尚未更新完成，部分记忆可能暂时搜不到。可返回维护记录查看当前状态。',
    tools: count => `工作过程 · ${count} 次工具调用`, toolsShown: count => `显示最近 ${count} 次`,
    reviewed: count => `已处理 ${count} 条`,
    toolNames: { ReadMemory: '读取记忆', ReadSource: '读取原文', SearchSource: '搜索原文', EditMemory: '修改记忆', SetRelationGraphVisibility: '调整关系图人物', CompleteMaintenance: '记录维护进度', ReadMaintenance: '查询维护记录', RecoverMaintenanceSave: '核对保存',
        PlanWrite: '更新计划', read_work_requirements: '读取本轮工作要求', request_approval: '确认可以交付答复', deliver_response: '交付答复' },
    toolStatuses: { running: '进行中', pending: '等待中', staged: '本轮已暂存', completed: '完成', success: '完成', saved: '已保存', confirmed: '已确认保存', not_saved: '尚未保存', unknown: '等待核对', unchanged: '无需修改', failed: '失败', error: '失败', needs_fix: '需要修正', not_executed: '未执行', cancelled: '已停止', unconfirmed: '保存待确认' },
    errorHeading: '未完成原因', errorCode: '错误标识', errorStage: '发生阶段', errorMessage: '详细原因',
    context: '上下文用量', contextEmpty: '发送前将计算本轮输入用量。', contextEstimated: '约',
    contextLoading: '正在估算上下文…', contextUnavailable: '暂时无法估算，发送时会重新检查。',
    contextSections: { rules: '规则与工具', history: '人工对话历史', material: '本轮材料与工具结果' },
    contextTrigger: tokens => `达到 ${tokens} 时自动整理上下文。`,
    contextTotal: (used, limit, estimated) => `${estimated ? '约 ' : ''}${used} / ${limit}`,
    summaryBoundary: floor => `已总结至 ${floor} 楼`, noBoundary: '当前尚无可维护的总结',
});

export function memoryChatErrorText(error) {
    if (!error) return '';
    const guidance = agentErrorGuidance(error);
    if (guidance) return guidance;
    if (typeof error === 'string') return MEMORY_SAVE_ERRORS[error] || error;
    if (MEMORY_SAVE_ERRORS[error.code]) return MEMORY_SAVE_ERRORS[error.code];
    const explanation = error.code === 'memory_chat_busy' ? MEMORY_CHAT_COPY.busy
        : error.code === 'invalid_history' ? MEMORY_COPY.states.history_invalid : MEMORY_COPY.errors[error.code];
    return [explanation, error.message !== explanation && error.message, error.stage && `${MEMORY_CHAT_COPY.errorStage}：${error.stage}`,
        error.code && `${MEMORY_CHAT_COPY.errorCode}：${error.code}`].filter(Boolean).join('\n');
}
