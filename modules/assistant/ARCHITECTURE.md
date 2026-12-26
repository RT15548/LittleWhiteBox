# Assistant Frontend Architecture

## Goal

本文定义小白助手的宿主、iframe、会话、工作区与共享 Agent 能力边界，供开发和故障排查使用。

当前真正需要守住的，不只是 `host shell / iframe shell / feature UI` 三层，还包括：

- 会话与持久化边界
- 送模请求的布局与供应商前缀缓存
- `PlanWrite` 与 `DelegateRun` 这两类编排能力
- provider 适配器与工具主循环的分工

目标是避免这些职责重新混回 `assistant.js` 或 `main.js` 里。

## Current Structure

### 1. Agent Core

共享配置、模型适配、工具原语、计划账本与子任务执行的所有权见 [Agent Core](../agent-core/README.md)。助手不复制共享协议，不把自己的 UI、工作区、数据库或 JS API 放进 Core。

助手显式提供 `LittleWhiteBox_Assistant.plans` 等持久化端口；其他 App 使用自己的存储。新增通用能力直接依赖 Core 入口，不经其他 App 的内部文件复用。

### 2. Host Shell

Files:

- `assistant.js`
- `assistant-host-window.js`

Responsibilities:

- `assistant-host-window.js` 负责宿主浮层窗口、拖拽、最小化、全屏、移动端布局和 iframe 外壳行为
- `assistant.js` 负责 host 侧消息桥接、工具派发、配置/清单加载、宿主缓存、Slash 和 JS API 接线
- host 层可以感知工具调用和工作区同步，但不应该渲染 iframe 内部功能 UI

### 3. Iframe App Composition

Files:

- `assistant-overlay.html`
- `app-src/main.js`
- `app-src/ui/app-shell.js`
- `app-src/ui/app-chrome.js`
- `app-src/styles.js`

Responsibilities:

- `assistant-overlay.html` 保持极薄，只通过构建清单加载 `apps/assistant` 入口
- `main.js` 负责装配 state、session store、runtime、workspace、settings 和 render 调度
- `app-shell.js` 负责根级 markup
- 输入栏与主助手请求共用 `mainModelId`，协议由供应商决定。快捷思考强度仅属于当前会话和当前模型，不回写模型默认值。
- `app-chrome.js` 负责 toolbar、文件侧栏、compose 区、workspace chrome 等壳层 UI；`settings-menu.js` 独立管理设置入口和各页可见性，不重建表单。
- `styles.js` 负责 iframe 全局样式

`main.js` 应保持“装配器”角色，而不是重新长成一个全能大文件。

### 主助手内置插件：答复交付

`plugins/delivery/` 拥有小白助手的交付设置、侧栏面板与回执的正文投影。预填与交付协议由 `agent-core/runtime/response-delivery.js` 提供。两个助手答复时共用 `agent-core/runtime/work-requirements.js` 的默认工作要求。压缩时，交付插件将有成功回执的正文投影为助手回答，保留同批其他证据。系统提示要求按议题保留已完成工作的结论、依据与取舍，再说明当前进度，`read_summary_requirements` 提供两边共用的记录要求，保留观点归属和不确定性，后续安排仅限明确交办的未完成任务和已有约定。小白助手的交付开关和自定义工作要求是当前浏览器的助手偏好，仅用于主助手答复。新一轮读取已保存的设置，进行中的一轮不受修改影响。

主助手使用 `tool_choice: auto`；原生和 Tagged JSON 均通过 `deliver_response` 发送最终正文，包括酒馆自动改用 Tagged JSON 的单次重试。手动选择 Tagged JSON 时只增加最终交付工具，可携带自定义工作要求，不生成原生模式的两条准备记录。同批工具照常完成，不为普通文本额外发起纠正请求。仪表与压缩使用相同的本轮消息选项和工具定义；运行中更改交付设置从下一轮生效。Gemini 签名和 DeepSeek 思考内容的历史回放由各自适配器处理。

原生模式每轮开始时，从两组各十句的准备文案中独立抽取一句，正文随工具调用写入现有聊天记录。同轮续跑、重试、历史回放与会话重开使用已保存的正文；仪表估算与请求组装不重新抽取，不增加会话字段。

运行与阅读分开：开关控制主助手新一轮是否使用交付工具。正文取自调用参数，成功回执只记 `ok: true`。聊天视图按同批调用 ID 配对后显示 Markdown；失败回执和未执行的调用不作为回复。已交付的正文支持复制，当前轮还可重答；不直接编辑或单独删除工具回执，以保持工具调用与结果配对。

### 聊天过程展示

- 工具批次中断时，原始聊天只存真实回执。组装模型历史时按同批调用 ID 配对；缺回执的调用标为「未收到结果，执行结果未知」，只用于模型回放、计量和摘要，不生成楼层，也不触发工具执行。
- 一次返回只有思考时，聊天保留真实思考块，不补写正文；工具执行后的自动催答只发一次。思考块和末尾的中断提示可随会话重开，两者都不作为助手答复进入回放或摘要。用户手动终止不留提示：已生成的部分正文、工具调用及回执原样保留，最新一轮照常可重答或删除。
- 主模型请求失败且不再自动重试时，原循环在重试入口等待。点「重连」通过发送互斥和保存检查后只放行一次，沿用原运行的文件观察、工具分页、截图、未读批次和请求选项；不新增用户消息或催答指令。无结束标记的正文或空流按中断处理，完整工具调用仍按协议处理。用户终止由本次运行的停止信号决定。正常返回的输出上限、空回复、用户终止和工具失败不触发重连。
- 重连时的中断片段和提示只参与存档，不作为重连输入。再次断线保留原有正文，收到有效结果后才替换。原样保存提问或保存失败保留等待，保存修改成功后结束原任务。
- 等待只活在当前窗口，与末尾的提示一一对应。关闭、另发新消息、改写历史或替换会话后释放原任务。存档只保留真实内容和中断提示，重开不重建任务。
- 点选消息操作后立即收起原操作栏，复制结果由聊天提示反馈。编辑器单独显示保存与取消，编辑结束后不再展开原操作栏。
- 需要用户确认的操作（载入角色卡、压缩、删除整轮、删除或清空工作区文件）共用 `ui/confirm-dialog.js` 的应用内对话框，不使用浏览器原生确认框。
- 聊天记录只允许编辑最新一条用户消息；助手回复保留原文，与供应商的回放记录一致。
- 处理经过按工具批次排列：先显示该次回复的可折叠思考块和正文播报，再显示该批工具的操作名称、有限目标及真实状态。夹在两个批次间的独立思考按原位显示一次；最后一个批次之后的独立思考留在聊天里。操作数只统计工具。工具行不展示 Grep 命中内容、文件源码、工具参数或原始返回值。整轮结束后，将经过收成一条按需展开的入口，最终答复保持独立。
- `ui/tool-activity.js` 从原始 call/result 配对派生轻量展示；成功与失败以工具回执为准。当前工具的排队、审批与派发状态由 runtime 的内存记录提供，取消后区分未执行和结果未确认；重载后没有证据的结果不猜成成功。
- Grep 的已知超时显示搜索超时，当前运行内已派发的 Grep 取消显示已停止；写入工具的结果未确认语义不变。Grep 与管理员共用 `agent-core/runtime/ordered-concurrent-read.js`，固定三文件预读窗口、按输入顺序消费，退出时取消未用请求；不保存正文缓存，不改变范围、匹配及分页规则。读取失败保留路径和原因，不报告完整搜索或完整总数。
- `ui/tool-process.js` 按项更新已挂载记录，折叠后卸载经过正文；原始工具证据仍属于会话与模型上下文，不因 UI 简化而删除。运行结束才自动收起，用户再次展开后普通刷新不改变其选择。
- 模型流式内容和工具活动只刷新对话、审批与运行状态，不触发工作区、附件或设置的整页刷新。输入区保持横向同排，单行控件共用高度，多行输入有界增长。
- 展示缓存、展开状态与工具执行阶段只活在当前页面内存，不新增持久化实体或会话格式。删除该展示时同时移除 UI 模块与 chat/runtime 接线即可，无额外数据清理。

### 4. Session And Persistence

Files:

- `app-src/state/session-store.js`
- `app-src/state/session-db.js`
- `shared/session-db.js`
- `app-src/workspace/workspace-store.js`
- `shared/workspace-state.js`
- `shared/workspace-repository.js`
- `shared/workspace-preconditions.js`
- `shared/migrations/workspace-v3.js`

Responsibilities:

- 维护真实的 `assistantSessionId`
- session store 恢复和保存消息、历史摘要及已归档的技能读取标识；发送带 TXT 草稿的消息时，通过 workspace repository 在同一事务内创建文件。workspace store 只调度工作区 UI 状态保存，不能提交文件快照
- 清空对话前完成待提交的编辑，随后在一个事务内删除旧消息、摘要及计划并切换 session；未发送的文字、TXT 和图片归输入区所有，不随会话清空。失败时不清掉页面内容、不报告成功
- 自动压缩历史只压上下文，不切 session

Current storage model:

- 使用同一个 Dexie 数据库：`LittleWhiteBox_Assistant`
- 表为：`sessions`、`messages`、`meta`、`plans`、`workspace`、`workspaceImageBlobs`

消息、摘要和计划始终归当前助手 session，不使用固定共享会话。

#### 长文本粘贴

`runtime/text-drafts.js` 判断单次粘贴是否达到主模型可用输入的 5%，并为符合条件的原文生成 TXT 草稿；`ui/text-drafts.js` 负责预览、移除和还原文字。草稿只在当前页面内存中，不占图片名额，输入框已有的问题保持原样。还原由用户明确选择，不再次触发粘贴转换。

点击发送后，文件正文和消息在现有数据库的一个事务内提交，消息与圆环只携带工作区路径。文件必须新建，重名不得覆盖；失败时两边一起回滚，恢复本次文字、图片、TXT 和交接，保留保存期间的新草稿。成功后以文件观察推进本轮工作区基线，通知宿主并沿用普通 `local/` 文件的读取、备份和删除入口；清空对话保留原文。没有新增表、附件类型或数据迁移。移除此功能时删除两处草稿模块及粘贴、发送接线，已保存 TXT 继续作为普通工作区文件存在。

#### 手动酒馆存档

`backup/` 独立拥有工具栏云朵入口、存档格式、传输和恢复事务。只在用户确认时读写同一酒馆账号的 `user/files/LWB_AssistantBackup.zip`，每账号一份，可由用户删除该文件；清空本地对话不删除酒馆存档。日常发送、打开、关闭均不检查服务器，不自动合并两端。移除此功能时删此目录和 UI 接线即可，不新增数据库表、同步日志或迁移。

v1 包保存当前会话的有序消息（含原生模型回放、工具回执、已有附件元数据）、压缩检查点、已归档技能 ID、计划，以及工作区文件、空目录、角色卡文件删除记录和工作区原图。API 设置、权限、未发送的草稿、设备布局不入包；已保存内容中的用户文字原样保留。没有保存进会话的粘贴图片原图无法跨设备恢复。

捕获用一次本地只读事务，打包、解压及内容校验均在临时 Worker 内进行；包体及其展开大小受 `backup/limits.js` 的设备内存预算约束。上传复用酒馆账号文件接口；回执丢失只核对服务器文件，不自动重传。恢复先解析版本、校验各包成员及图片与文件的对应关系；本地待写操作结清后，以单个事务同时替换会话、计划、工作区、原图和当前会话指针。新会话用本机新编号，旧窗口不能写回已替换的聊天。恢复不切换酒馆角色、不写入实际角色卡，不覆盖本机设置。

#### 工作区

工作区属于助手而非对话，`workspace` 只保存一份存档（文件正文、原始内容、目录及面板状态），刷新和清空聊天均保留。临时编辑队列仍只在当前页面内存中。既有工作区的文件/目录删除及清空入口负责删除内容；删除此功能时移除 workspace store 接线及 `workspace` 表即可。无新依赖。

`workspace-repository` 是数据库读写唯一入口：读取工作区、保存白名单界面字段、提交文件操作。界面保存只在事务内合并 UI 字段；宿主文件操作在同一读写事务内读取最新正文、检查路径基线、调用既有 mutation 规则并提交。提交完成后才通知 iframe 和返回成功，iframe 收到通知只更新显示。批量写入和补丁整体提交或整体失败。

跨窗口冲突以规范化后的真实文件内容、目标存在状态、必要父目录及目录操作的完整子树判断，不依赖页内版本号或短哈希。无关文件修改保留。手动编辑从第一次输入固定基线；模型从本轮观察到的工作区固定基线，仅自己的实际读取和成功修改推进对应路径，不随 UI 刷新推进。

本轮基线包含发起时已经输入、正在自动保存的草稿，使用同一文件规则投影，不等待无关保存，也不吸收本轮开始后的编辑。失败后的显式重试先确认同一次未确认写入，收到回执后才继续保存最新草稿，连续失败不能替换该写入依据。提交事务只接受与上次尝试的完整规范化写入结果一致的目标文件；已落盘的同一次写入只重建回执，不重复改正文或原始内容。父目录条件仍检查，真正的新内容或删除仍报冲突。冲突快照通过宿主内部回执提供给编辑器，不进入模型工具结果或聊天记录。

冲突、排队和保存失败只存在于页面内存：保留最新草稿并暂停该文件自动保存。用户可以明确放弃草稿，或基于刚展示的保存版本再次提交覆盖；文件已删除时必须明确重新创建。切换文件不丢稿，关闭助手和清空对话先排空待保存操作，未解决冲突或失败会阻止完成。此机制不提供实时协同、自动合并、版本历史或持久化草稿。

工作区下载统一读取当前显示内容：单文件、单个工作区根和下载全部均包含最新草稿，包括仅留在页面中的已删除文件草稿。下载不提交数据库、不清除草稿，也不将失败保存标记为成功。

普通聊天和只读工具不等待编辑保存；写入操作只等待涉及路径的草稿，单个文件的失败不阻塞其他文件。模型等待相关保存时仍可取消，取消不打断用户自己的保存。工作区正文存于本地 IndexedDB，项目源码及其他非工作区工具不依赖工作区数据库读取；不增加跨窗口锁、轮询或网络确认。

关闭期间停止模型（包括尚在准备的运行），保存编辑器草稿，并通过既有宿主请求通道等待已接收的文件操作退出队列，收到确认才移除 iframe。失败时留在原页面；界面状态上次保存失败时，显式清空/关闭会用最新界面状态重试一次，不自动循环重试。关闭等待只属于退出流程。

IndexedDB v3 升级时，将当前 v1/v2 会话中已存的工作区一次性搬入独立表，并移除该会话的旧字段；事务失败则完整回滚。不读取、不合并非当前会话。日常读写不再回退到旧会话，避免用户主动删除的文件被恢复。启动读取失败时停止加载，不发送空工作区给宿主。

### 5. 请求前缀与缓存

Files:

- `app-src/runtime.js`（`toProviderMessages`）
- `app-src/context/handoff.js`

供应商按请求开头逐字复用已算过的输入（Gemini 隐式缓存、Claude/OpenAI 前缀缓存）。从第一个变化的字节起，后面全部重算并按未缓存计价。所以请求按“越稳定越靠前”排列：

1. 系统提示：基础提示、图片输入说明、权限、技能目录、身份记忆；开启答复交付时再加交付说明。改权限、识图开关、技能目录或身份记忆时整包重算。
2. 工具定义：读取技能使工具集变化时整包重算一次；同一会话每个技能只发生一次。
3. 历史摘要：仅在压缩后存在，放在保留历史的第一条用户消息开头（历史不以用户消息开头时单独作为第一条用户消息）。只在压缩时改变；压缩本身改写历史，各类 harness 都要重算。
4. 历史消息：只追加。已发出的消息内容不再改写。
5. 本轮追加：最终答复提醒作为末尾的用户消息；连续同错提醒写进那次失败的工具结果（`reminder` 字段）。

规则：

- 已发出的内容不改动；变化只在末尾追加，或在发送时固定进当前用户消息并随会话保存。
- 发送时的位置：点击发送时，把酒馆页面的交接（变量页“让助手改卡”、`window.xiaobaixAssistant.setEditorContext`）和助手工作区当时打开的文件、选区或光标，分来源写进这条消息的 `handoff` 字段，此后原样回放并计入压缩摘要。选区随面板、文件和视图切换失效，发送时保留选文的空白和实际行号；之后切文件、移光标都不改旧消息。宿主保留页面交接，iframe 每次就绪时重新收到；这条消息保存成功后 iframe 才通知宿主丢弃（保存期间到达的新交接继续保留）。保存期间可编辑下一条草稿；失败时不留消息、不请求模型，原稿、原附件和交接保留。关闭会等待正在保存的发送与交接确认，不等模型；保存失败时留在原地供重试。未发送就关窗口不会丢交接；载入别的卡会丢弃未发送的交接。
- 图片：送模副本统一编码为 JPEG（不改原文件）；每次请求最多 100 张、30 MiB，超限时最旧的图片换成文字说明。上传图和工作区图跨轮共用一个 60 MiB 编码缓存；当前请求构造完成后即释放投影的临时引用，旧副本只在该共享缓存里复用。每轮仍会重新检查工作区图片是否已删除。
- 每轮的 `[Assistant][ModelRequest] round:result` 日志带 `promptCache.inputTokens`（总输入）与 `promptCache.cachedInputTokens`（其中命中缓存的部分），各直连渠道同一口径；渠道没报缓存数时不带该字段，不当作零。
- 主请求和压缩请求使用现有会话 ID 作为 Responses 的 `prompt_cache_key`。圆环只接收主请求用量。会话的 `mainUsage` 随历史保存、备份及清除；旧 `modelUsage` 混合了分身和压缩，恢复入口不把它转成主助手用量。
- 新增任何送模内容都要写明它落在上面哪一段、什么时候变化；不用系统消息或已发出的历史来表达“当前状态”。

### 6. Tool And Execution Plane

Files:

- `app-src/runtime.js`
- `app-src/tooling.js`
- `app-src/runtime/approvals.js`
- `app-src/runtime/context-stats.js`
- `app-src/runtime/history-compaction.js`
- `app-src/runtime/compaction-provider.js`
- `app-src/runtime/host-tool-requests.js`
- `app-src/runtime/streaming-messages.js`
- `../agent-core/runtime/delegate-runner.js`

Responsibilities:

- `runtime.js` 负责主模型循环、tool calling、审批、context budget、历史压缩、streaming 消息维护
- 输入栏圆环通过 `selections.compaction` 指定压缩模型，默认跟随主模型。每次压缩开始时解析一次，所有分段共用它；失败保留原历史。摘要单独保存在会话检查点中，下次主请求以 `user` 文本携带，不重放压缩模型的工具调用、思考或签名。
- `tooling.js` 负责工具 schema、调用摘要、结果展示摘要
- `agent-core/runtime/delegate-runner.js` 负责 `DelegateRun` 的子任务执行，不走 host 普通工具通道

Important runtime rules:

- 预设的 `contextWindows` 按模型名只记自定义窗口，回到默认值移除覆盖，删除预设一起清除。主请求与压缩请求各用自身窗口减去最大输出。共享设置的 `compactionPercent` 为推荐（null）、指定百分比或关闭（0），关闭仍检查输入上限。与预设同走原设置保存和失败回执。
- 圆环和自动压缩触发使用同一输入量：最近实测输入 + 当前估算 − 该次发送前估算。只在模型路由、系统提示、工具定义一致且原先计入的图片仍可回放时套用基准。请求结构指纹和图片位置随实测值一起保存，不保存图片字节或提示原文；改写历史或成功压缩时清除基准，保存失败回滚。没有匹配基准或校准结果非正时重新估算，累计缓存不变。Responses 加密推理串只回放，不按普通文本估算。系统提示、工具、最新用户输入（含交接上下文）和固定工具交换必须保留，必留部分超过主请求输入上限时不发摘要请求。
- 压缩与主请求同模型、答复交付关闭且第一段归档可直接回放时，沿用系统提示、工具和历史前缀，把压缩要求追加在末尾。前缀路径只接受专属 JSON 摘要，不接受工具调用。答复交付开启、含图片或附件记录、预算不足、回退边界不同及后续分段使用原有文字归档协议。
- 自动压缩从对话末尾向前保留近期原文，原文目标为主模型可用输入的 15%，普通完整请求上限为 25%。系统提示、工具定义、最新用户输入、摘要、计划、绘图交接和原文都占用同一总预算。当前运行最新一批未读工具交换可优先整批保留，只有该批原文时，完整请求最多放宽到 40%；超出就整批归档。每组调用与全部并行回执不可拆开。触发线和手动压缩不变：手动只归档最新用户发言之前的记录，没有用户楼时归档剩余历史。
- 摘要每次请求的最大输出沿用所选模型，输入按该模型独立计量。每块用已有摘要、未处理记录和实际工具封装试算，超限时缩小未发送的原文前缀，优先在换行处切分，不截短摘要。先归档前史，跨越最新用户发言时再合入本轮；尚会原样回放的尾部记录仅作更新交接进展的背景。最后一块放不下背景时，先完成归档；归档摘要加背景仍超限就直接使用归档摘要。必要记录连一个完整字符都放不下或模型调用失败时报错。分页结果提供已读内容和该次运行的续读参数。
- 摘要完成后，用同一估算器重新计量完整候选，超出对应总预算时先归档较早的整批原文，最后才放弃最新未读批次。摘要已覆盖的记录直接去掉原文，只为尚未覆盖的新部分追加摘要；回退边界仍单独保留用户发言前的摘要。仅剩必留内容和摘要时结束本次裁剪，仍检查主请求输入上限。只有候选更小且未超限才替换历史，全部临时候选最终一次性落盘；保存失败恢复原状态。无收益时保留原文，原包可发则同一运行继续，同一运行不为同一段原文重复购买无收益摘要。最新未读批次被归档后，同步清除本轮未读标记和对应传输回放，避免重试时固定错误的历史。
- Google AI 与 Vertex 的原生历史按每条回复的正文、思考和协议数据估算；流式分包的外壳不重复计入，发给 SDK 的原始历史保持不变。
- 压缩记录属于会话，最新成功记录是送模摘要的唯一来源。用户轮次边界保留前史摘要、计划和已归档技能 ID，不复制工具原文。主助手和分身的绘图回执按归档顺序单独保留路径和未解决结果，边界用前史回执数量引用其中的前缀，不从摘要文字推断。主助手补存返回工作区文件时，用同批工具调用中的 `receiptId` 关联原失败，保存补存编号和文件路径以支持重开与回退。先选择回退前缀，再排除已补存的失败；模型只收到路径和仍未解决的结果。连续压缩同一轮时继承这些回执，新任务不再固定旧任务回执。删除整轮或重答时，合并用户发言前已有的回执和此后归档的前史回执，不带回本轮结果。恢复回执不会恢复仅存在于页面内存中的待保存图片。
- 删除用户整轮或重答可在刷新后回到这个边界，丢弃本轮记录；单删最终回复则保留该轮工具和记忆。边界随记录一起保存、写入失败一起回滚、清空会话一起删除。消息携带其发生时的记录序号以恢复时间顺序；聊天只在对应位置显示压缩条，不在首条可见消息前补列更早的记录。运行中状态只在内存。
- `DelegateRun` 是 runtime 内部能力，不是 host 侧普通工具
- 子任务默认复用当前模型配置、权限模式；工具按自己的技能读取记录启用，不继承主对话的已加载选择
- 子任务不继承整段主对话历史；需要的背景由主助手显式写进 `task/context/deliverable`
- 子任务不能再次分派，也不能改主计划

### Skill-activated tools

技能由所属功能声明 `tools`；助手的 `shared/skill-tools.js` 汇总内置目录、读取回执和工具筛选。工具定义只保留一份，多个技能引用同一个工具时取并集。

- 角色卡制作启用 CardFiles；前端卡排查启用 InspectPage、CardFiles；技能管理启用 GenerateSkill、UpdateSkill、DeleteSkill。变量 3.0 技能也引用已有 CardFiles 依赖。
- ReadSkill 常驻；读取成功后，所列工具从后续请求开始可用。ReadLogs 常驻，独立服务主页面与插件日志排查。
- 活跃历史中，只有配对的 ReadSkill 成功内置技能回执参与选择；用户文本、自定义技能正文及摘要文字不能启用工具。失败读取不改变选择。
- 历史压缩删除原回执前，把这些回执对应的技能 ID 合入 session 的 `archivedSkillIds`。该检查点必须随 session 保存，否则重开后无法恢复已删除回执的选择；它不存工具定义或提示词。保存失败沿用会话保存错误反馈；清空对话时随 session 一起删除。删除此功能时移除注册、筛选和该会话字段，无独立表或后台状态。
- 当前工具由归档检查点与保留历史派生；重试删掉某轮时，该轮独有的读取不再生效。子任务从自己的短历史派生，不修改主对话选择。
- 工具集变化时重新发送完整历史及新工具表；工具集不变时保留供应商已有的连续工具轮机制。工具加载不替代执行权限和审批。

### 7. 当前任务计划

`PlanWrite` 和 `DelegateRun` 从主助手的首个请求起提供；领域工具仍按技能启用。计划工具在助手 iframe 内执行。唯一事实来源是对话里配对的成功写入回执和整表参数；保存会话成功后才发布回执。计划栏和模型历史都引用这份数据。

压缩时将归档前缀里的最新清单原样写入现有检查点，同时保留本轮用户发言之前的计划供重答。压缩候选里已有原始整表时不再附加计划。否则请求组装把检查点计划附在历史摘要正文之后，计入请求预算；补写内容在检查点寿命内保持固定。计划不进入摘要模型的归档文本，不进入聊天楼层，不拆工具批次。重答、删除整轮、恢复存档、清空分别随现有会话记录回退、恢复或删除。

旧计划账本仅随原助手会话备份和清除；新计划不读写旧表、不拼接旧任务。电子书的账本及工具独立保留。

### 8. Adapters

Files:

- `../agent-core/adapters/anthropic.js`
- `../agent-core/adapters/google.js`
- `../agent-core/adapters/openai-compatible.js`
- `../agent-core/adapters/openai-responses.js`
- `../agent-core/adapters/sillytavern-openai-compatible.js`
- `../agent-core/adapters/sillytavern-claude.js`
- `../agent-core/adapters/sillytavern-google.js`

Responsibilities:

- 把统一 runtime 请求翻译成直连 provider，或 SillyTavern 已配置的 OpenAI-compatible、Claude、Google 后端调用
- 保留 provider 原生 payload，供后续工具轮继续回放
- 在支持的 provider 上复用 session tool loop 语义

适配器是执行后端，不拥有 UI、session 或 plan 状态。

### 9. Workspace And Memory Surfaces

Files:

- `app-src/workspace/*`
- `app-src/memory/memory-files.js`
- `shared/local-workspace-kernel.js`
- `shared/local-sources-tool-runtime.js`
- `shared/workspace-protocol.js`

Responsibilities:

- 工作区树、viewer、diff、导入来源管理
- 记忆区文件标准化
- `local/` 工作区工具运行时与共享 mutation 规则

`shared/` 中的 workspace、local sources 与 session 实现由助手拥有；通用 Agent 原语由 Core 拥有，不能仅凭 shared 目录名认定可跨功能复用。

这些模块应该保持“工作区能力”定位，不反向依赖 host window 或模型适配器。

`Read` 对工作区文本按完整行分页；遇到超长单行时单独返回无行号的 `line_fragment`，防止把片段误当成可整行替换的完整引文。首段沿用短预览，后续使用 `offset`（行号）和 `charOffset`（行内 UTF-16 位置）无损续读；`nextCharOffset` 存在时 `nextOffset` 留在同一行，读完整行后才前进。页边界不得拆开 Unicode 代理对。项目源码和目录仍使用原有读取方式。

#### 本次上下文保护验收契约

| 情况 | 必须结果 | 出错代价 |
| --- | --- | --- |
| 摘要写完后整包超过相应预算 | 继续裁剪完整工具批次；已成功覆盖的摘要不重复购买，普通短追问不因无界保留再次立即压缩 | 重复计费、上下文失效 |
| 压缩涉及新工具结果或用户轮次边界 | 调用与回执保持配对，摘要、计划、技能和绘图交接保存后可重载、重答；失败整体回滚 | 聊天损坏、丢失付费结果 |
| 中断后重连、连续点击或放弃 | 只重试原请求一次，保留工具分页、文件写入冲突检查和未发送草稿；保存失败可再试，重开或换任务后不误发 | 误覆盖文件、重复计费、丢失内容 |
| 上游提前断流或报告中止，本地没有终止 | 空流、半句都停在原请求等重连，不发送催答；完整工具调用仍只处理一次 | 重复计费、丢失答复 |
| 重连期间自动保存并刷新 | 新结果可用前仍能看到上次的中断内容和提示；成功后只保留新结果 | 丢失内容、错误回放 |
| 编辑中断轮的提问 | 内容没变或保存失败时仍可重连，保存了修改才结束原任务 | 丢失操作进度、重复计费 |
| 选中消息操作后聊天刷新 | 已选的操作栏保持收起，编辑时仍能保存或取消 | 误触重答、误删消息 |
| TXT 和消息保存失败或路径被占用 | 不覆盖旧文件，不留半份消息或文件，原稿与保存期间的新输入保留，模型不得启动 | 丢数据、误计费 |
| 长文本提交并刷新或清空聊天 | 正文只存工作区，消息只带路径，原文空白和换行完整保留 | 丢数据、浪费输入费用 |
| 清空前或清空期间输入、粘贴 | 文字、TXT 和图片草稿仍可一起发送，不提前写入工作区 | 丢稿 |
| 页面检查结果还有下一页且被归档 | 摘要请求拿到原样的 `next` 参数，保留页面身份与续读位置 | 重读、串页 |
| 工作区文本存在超长行 | 按返回游标可还原全文，片段不被当成完整行编辑依据 | 文件损坏、模型漏读 |

### 10. JS API Boundary

Files:

- `runtime-src/jsapi-runtime.js`
- `st-jsapi-manifest.json`
- `dist/jsapi-runtime.js`
- `assistant.js`

Responsibilities:

- `runtime-src/jsapi-runtime.js` owns the source for the browser-side JS API analysis and validation runtime.
- `st-jsapi-manifest.json` is the generated manifest consumed by the host bridge; `dist/jsapi-runtime.js` is its generated runtime artifact.
- `assistant.js` is the host-side owner that loads the manifest/runtime and routes JS API requests. The iframe only renders their observable results.

JS API remains assistant-specific. It must not move into `agent-core`, and it must not become a generic host-tool backdoor.

## Dependency Direction

Preferred direction:

- `agent-core/*` -> 无具体 App UI、无具体工具域的通用 Agent 能力；assistant/ebook 都可以依赖它
- `agent-core/tools/*` -> 无 `local/...` / `book/...` 认知的工具原语，例如 patch 和文本文件类型判断
- `assistant.js` -> 宿主桥接、窗口控制、host tool / storage / runtime 接线
- `main.js` -> iframe app 装配、状态 wiring 与渲染调度
- `runtime.js` -> tool loop 编排；细节下沉到 `runtime/*`
- `ui/*` / `workspace/*` -> 界面渲染和本地交互
- `shared/*` -> assistant 自己的规则、schema、持久化标准化、workspace kernel

Avoid:

- 其他 Agent App 直接 import `assistant/app-src/*`
- `agent-core` 反向依赖 `assistant`、`ebook`、DOM 或宿主窗口
- host 层直接拥有 iframe feature UI
- `main.js` 回退成“所有逻辑都在这里”
- 工具编排规则散落在 UI 层
- session / persistence 逻辑依赖 host DOM
- plan / delegate 语义各处各写一套
- 其他 Agent App 直接 import `assistant/shared/*` 来复用底层工具原语

## Safe Extension Rules

1. 新的持久化能力先定义 session 生命周期，再决定存储位置。
2. 新的通用 Agent 能力先判断是否属于 `agent-core`；如果两个 Agent App 都要用，不能挂在 `assistant/app-src` 下面。
3. 新的送模上下文先按「请求前缀与缓存」定位置和变化时机，再做成独立 builder，不在 runtime 里到处拼字符串。
4. 新的编排能力先判断它属于：
   - 会话进度：类似 `PlanWrite`
   - 同步执行：类似 `DelegateRun`
   - host 普通工具
5. 如果改动了 tool loop 语义，要一起补 相关 provider tests。
