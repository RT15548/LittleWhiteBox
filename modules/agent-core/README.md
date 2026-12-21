# Agent Core

`agent-core` 是小白 X 各 Agent App 共用的业务无关能力层；共享配置表单原语可以在这里，具体 App 的界面与宿主装配不属于这里。

浏览器消费者由插件统一构建，纯配置解析从 `provider-resolution.js` 导入；真正需要发起模型请求时，懒加载源码 `browser-entry.js`，由统一依赖图提取 SDK。原生动态入口通过构建清单的 `runtime/agent-core` 装载，不直接请求带裸包 import 的源码。浏览器入口只导出通用配置、Adapter factory、公共调用工厂、请求脱敏和
SillyTavern 请求头注入，不得反向依赖任何具体功能模块。

预设和任务脚本使用 `window.xiaobaixAgent`；按本地模型 ID 选择的配置快照、调用方持有历史的工具往返及独立联网入口见 [公共 API](../../docs/user/agent-api.md)。公共工厂提供单轮模型请求、协议回放和显式联网入口；调用方仍拥有工具执行和业务循环。会话内联网复用小白助手的长结果分页，独立联网入口保留原始结果。

可以放这里：

- 模型配置、供应商连接、adapter factory
- Agent App 共用的配置表单逻辑与基础 markup，例如 API 配置面板
- provider adapters
- `Plan*` 账本算法和 `[Current plans]` 上下文构造（电子书使用）
- `DelegateRun` 子任务执行器
- Agent 协议账本：provider history 映射、`tool_calls`/`tool` 结果落账、provider payload replay、Google session tool loop 辅助、思考块标准化与流式消息控制
- Agent App 通用工具原语，例如补丁解析/执行、文本文件类型判断
- 不绑定具体 App 的工具循环/压缩算法，只有在完全去掉 App 耦合后才能迁入

不要放这里：

- DOM、iframe、host overlay、设置页 UI
- 小白助手专属的 `local/` 工作区、Skills、Identity、Worklog、Slash、JS API
- 电纸书专属的 `book/...` 书库、阅读器、导入素材、创作台 UI
- 任何反向 import `modules/assistant/` 或 `modules/ebook/` 的逻辑

`tools/` 只放“无作用域”的工具原语。它可以解析 patch、验证文本扩展名、执行由调用方提供的内存态文件变更，但不能知道 `local/...`、`book/...`、IndexedDB 或宿主 UI。

具体 App 需要持久化表时，必须显式传入，例如：

```js
createPlanLedger({ plansTable });
```

不要让 `agent-core` 默认绑定某个 App 的数据库。

## 模型服务

v9 的 `services` 按供应商保存协议、地址、凭据、列表验证和 Vertex 设置。模型记录独立保存名称、窗口、输出、识图、采样、工具和思考选项。`mainModelId` 是助手输入栏所选模型；`selections` 按用途指定本地 ID，缺省跟随主模型，空值表示原先未配置。失效引用拒绝执行。联网设置单独保存。

`settings-migration.js` 在读取入口依次升级 v1–v7，再将 v8 每个命名预设转为供应商，只迁移当时配置的模型和该模型的参数，不把拉取缓存或历史窗口记录当成选用的模型。分身和后勤引用解析为固定模型。只有保存成功才写入新格式。表单草稿留在当前页面，保存回执确认后生效。

## 模型协议与 SDK 升级

渠道选择决定请求格式，中转可使用跨厂商模型和自定义别名。升级 SDK 保留现有工具、采样和思考控制，不根据域名增加分流，不根据模型名新增工具拦截或要求换渠道。Anthropic 保留升级前的 Messages API 版本与 `x-api-key` 鉴权，继续兼容原有中转。

Google GenerateContent 的 Gemini 2.5 使用 `thinkingBudget`；其余名称沿用渠道的 `thinkingLevel`，新增 XHIGH。Vertex 和 Google 的改名模型也可选择 XHIGH。能力与参数映射仍集中在 `reasoning-capabilities.js` 和各协议适配器，不修改保存的预设。

## OpenAI Responses 系统提示词

只在发送时将 `systemPrompt` 和历史中的 `system` 消息按顺序去重、合并，作为 `input` 的第一条消息。没有系统提示时不添加空消息。不会修改原始历史，也不发送顶层 `instructions`。格式错误或空回复不会触发适配器换格式重发；网络和服务端临时故障仍由调用方按原预算处理。

Responses 预设中的「系统提示词角色」默认为自动，括号内显示当前模型实际使用的角色。根据模型名识别 GPT-5 及后续系列和 o 系列，使用 `developer`；其他型号和未识别的别名使用 `system`。不按域名或本次思考开关切换角色。中转不支持 `developer` 时选 `system`，使用自定义模型别名也可以手动指定 `developer`。保存后只对使用该预设的 Responses 请求生效。

## API Key 与免密反代

各供应商的 API Key 均可留空。空值、空白或未提供的 Key 表示不提供模型密码；填写 Key 时按所选 Provider 鉴权。设置和请求共用 CORE 的鉴权规则；模型是否已配置不取决于 Key 是否为空。

OpenAI 兼容、Responses、Anthropic 的免密请求不发送认证头；Google 受当前 SDK 约束发送空 `x-goog-api-key`。SDK 内部适配不保存占位密钥，也不把占位值或 Node 环境凭据发给反代。模型拉取和实际请求均保留供应商鉴权错误，不切换身份重试。

Claude 和 Google 的模型列表鉴权与生成鉴权分开：供应商的 `modelListAuth` 由 `model-list-auth.js` 定义，Text API、主助手、分身及共享 Agent 设置入口统一默认 `Bearer`，列表请求只使用 `Authorization: Bearer`，不附加原生 Key 头或 URL 参数。原生鉴权保留为手动选项。Agent v1/v2 与 Text API v1 已保存的预设在升级入口统一调整为当前默认，当前格式保存的手动选择继续保留。不按域名猜测，也不在 401/403 后切换认证重试，生成仍使用所选模型协议的原生鉴权。

模型发现的默认路径由 `getModelListApiPrefix` 定义：Google 原生鉴权使用 `/v1beta/models`，Bearer 使用 `/v1/models`；显式版本路径和 Text API 自定义前缀优先，不因此改变生成地址。酒馆 Google 的 Bearer 列表请求通过宿主 OpenAI `/status` 通道发送，生成仍走 Google。直连与宿主共用 `shared/common/model-list.js` 解析 `data` 和 `models` 列表；模型 `id` 原样保留，只移除 Google `name` 开头的 `models/`。

直连反代必须允许浏览器跨域。酒馆托管渠道仍遵守宿主协议：SillyTavern 1.18.0 的 Claude 转发强制要求密码，免密 Claude 反代应选择直连 Anthropic，不会自动替用户切换渠道。官方 API、联网渠道和图片生成供应商自身的鉴权要求不变。

## Google Vertex AI

选择独立的 **Google Vertex AI** 渠道，不读取酒馆主连接。此渠道面向 Vertex 上的 Gemini GenerateContent 文本、图片输入与工具调用；不包含 Claude 等 Model Garden 合作模型，也不把 OpenAI 兼容接口当作 Vertex 原生协议。

- **中转（默认）**：填写中转地址、API Key 和中转提供的模型名称。使用 Gemini 原生的 `/v1beta/models/{model}:generateContent` / `streamGenerateContent?alt=sse` 路由，以 `x-goog-api-key` 鉴权；地址已带版本时不重复追加，文本 API 入口也支持自定义前缀。中转负责把请求路由到 Vertex。模型别名作为不透明标识编码传输，不靠 `gemini-*` 白名单判断能力；模型列表保留别名。不会读取云项目或发起 OAuth。
- **服务账号 JSON（Google Cloud 项目）**：为服务账号授予目标项目的 Vertex AI User（`roles/aiplatform.user`）权限，下载 JSON 后导入。项目 ID 留空时使用 JSON 的 `project_id`；跨项目调用时填写目标项目。区域默认 `global`，也可填写模型支持的区域或多区域 `us` / `eu`。模型填写短 ID，如 `gemini-3.8-flash`。
- **API Key（Express）**：填写 Vertex Express 创建的 API Key 和模型 ID，不需要服务账号 JSON、项目 ID 或区域。AI Studio 的 Key 不能当作 Vertex Key 使用；Google Cloud 的其他 Key 也不能仅凭字符串判断为 Express 凭据。

服务账号认证通过浏览器原生 Web Crypto 签名，需 HTTPS 或 localhost；不需新增本地服务。JSON 含私钥，与现有 API Key 一样保存在用户自己的供应商配置中，不是加密保险箱；不要分享或上传含凭据的配置，也不要在不信任的酒馆实例或扩展环境中导入。删除凭据可清空对应 JSON / Key 后保存，或删除供应商；撤销访问需在 Google Cloud 删除相应密钥。切换认证模式保留编辑值，但运行时只传递当前模式所需凭据。

沿用原有渠道约定：LOW / MEDIUM / HIGH，另补充 XHIGH；开启但未指定时仍使用 MEDIUM，不发送 MINIMAL、`thinkingBudget` 或显式关闭思考。跟随默认时不发送强度。此渠道继续省略温度 / Top P / Top K 和频率 / 存在惩罚，不通过中转模型名称切换这些规则。

流式工具请求默认开启 `streamFunctionCallArguments`；中转不透传此字段时可关闭，仍接受完整 `functionCall.args`。按 [Vertex 分片协议](https://cloud.google.com/vertex-ai/generative-ai/docs/multimodal/function-calling#streaming_function_call_arguments)处理 `partialArgs` 的路径、类型、字符串续片和两层 `willContinue`，同名调用保持独立。只有参数完整才返回可执行工具；签名和真实调用 ID 保留，无 ID 不伪造供应商 ID。当前会话及保存后重放都使用完整调用，不回传参数碎片。

`vertex-config.js` 定义连接配置与端点，`google-vertex.js` 拥有 Vertex 请求规则，`vertex-transport.js` 发送原生 JSON / SSE 并保留供应商错误，`vertex-stream.js` 只组装当前响应，`vertex-auth.js` 只负责认证；消息构造、图片和工具回放复用 `GoogleAdapter`。工具声明使用 `parametersJsonSchema` 原样传递 JSON Schema。访问令牌与签名密钥只在当前 Adapter 内存中按需续期。JSON 的 `token_uri` 不作为目的地，OAuth 固定发送至 Google 官方端点。配置归属及删除路径遵循上面的预设规则，不新增数据库。

模型发现失败明确报错，不替换内置列表。4 Argon 的 `CONTINUATION` 长解码结束状态按未完成返回，不自动发起续段或扩大用户预算；本渠道不提供 Interactions / Live API。官方认证说明：[服务账号 OAuth](https://developers.google.com/identity/protocols/oauth2/service-account)、[Vertex API Key](https://cloud.google.com/vertex-ai/generative-ai/docs/start/api-keys)。

## Gemini 的 OpenAI 兼容工具历史

共享 OpenAI 兼容适配器为识别为 Gemini 的模型，在整批历史工具调用都没有签名时添加 Google 的占位标记。`extra_content.google` 同时携带官方兼容接口使用的 `thought_signature` 和部分中转使用的 `thoughtSignature`，两者引用同一标记。此处理由直连和酒馆托管 OpenAI 路径共用，变量更新与绘图规划无需各自补字段。它不修改模型选择、请求协议或用户历史，不增加重试。

模型返回的真实签名按不透明回执保存：支持签名字段和 LiteLLM `id` 中的 `__thought__` 后缀。签名保护整批并行调用，只有首项带签名时，其余项仍原样保留；回放优先使用原始调用的编号、参数字节及签名，调用方重建的字段不能覆盖它们。签名缺损或参数不完整按既有工具回放校验处理。Google／Vertex 原生协议不套用 OpenAI 字段投影，模型别名无法识别为 Gemini 时也不猜测能力。

## 原生 Anthropic 提示缓存

直连 Anthropic Messages 适配器对识别为 Claude 家族的模型，在最后一个工具定义、系统提示块和最后一个可缓存的对话块上发送 `cache_control: { type: 'ephemeral' }`，使用供应商默认的 5 分钟缓存。小白助手在同一聊天的多轮请求之间只保留上一次收到供应商响应的对话断点位置和前缀摘要；当前请求从工具、系统提示到那个对话块仍一致时，才在原位置加第四个标记。答复交付的本地开场不参与定位，摘要请求和失败重试不更新这项记录。Claude 直连从每个标记最多检查 20 个位置（含标记本身）；连续的 `tool_use` 块算一个位置，连续的 `tool_result` 块也算一个。思考块和签名不改动，断点不写入聊天历史或磁盘、不增加重试、不改提示内容。DeepSeek 等其他 Anthropic 兼容模型及无法识别的模型别名保持原请求。

发送结果中的 `requestInspection.request.body` 会显示实际携带的缓存标记；未发包的请求预览不计算历史前缀，所以不显示第四个标记。流式与非流式结果都保留供应商原始 `usage`（所有直连适配器同样如此，见下文“用量”），各消费者的控制台统一输出 `[AgentCore][AnthropicUsage]`：`cache_creation_input_tokens` 是写入，`cache_read_input_tokens` 是命中读取，`input_tokens` 是不含缓存的输入。缺失字段保持缺失，不伪装成零或命中；日志不包含提示词、回复正文或密钥。

OpenAI 兼容适配器对同一规则识别为 Claude 的模型（含 `anthropic/claude-*` 这类中转名），在系统消息和最后一条非 assistant 消息的末个文本块上发送同样的 `cache_control`，字符串内容转成单个文本块；这是 OpenRouter 等中转转发给 Anthropic 的格式。以图片结尾的输入消息，每次请求都在末图后带一个文件名文本块（工作区图片复用已有文件名），标记打在那里；标记移走后这条消息的内容也不变。Claude 的前缀顺序是工具、系统、消息，系统断点同时覆盖工具定义。末尾的 assistant 预填每轮变化，不设断点。其他模型的请求不变；GPT、DeepSeek 等由服务端按相同前缀自动缓存。

## 用量

直连适配器在结果的 `usage` 里原样返回供应商用量：Google／Vertex 为 `usageMetadata`，Anthropic、OpenAI 兼容、OpenAI Responses 为各自的 `usage`。OpenAI 兼容的流式请求带 `stream_options: { include_usage: true }`，否则供应商不返回用量。`runtime/prompt-cache-usage.js` 把这些形状读成同一口径：`inputTokens` 是含缓存的总输入，`cachedInputTokens` 是其中命中缓存的部分；供应商没给缓存数时不带该字段。经酒馆转发的适配器不返回用量。

发送标记不等于命中或省钱：重复前缀、模型最低长度与缓存有效期均须满足，首次缓存写入可能比普通输入贵。以 [Anthropic 缓存文档](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) 和供应商返回的实际用量为准，不根据本地分词估算账单。

此策略由共用该适配器的 Agent App 复用，不代表所有 iframe 或所有协议都已支持缓存。酒馆托管 Claude 仍由宿主决定最终请求；OpenAI 自定义 → 中转 → Claude 仍取决于中转是否支持并保留 Claude 缓存协议。本插件不擅自改渠道、模型别名或中转计费，不把这两条路线标记为已启用。

## DeepSeek 思考与工具调用

DeepSeek 开启思考或跟随模型默认且请求携带工具时，变量等功能预置的工具调用用该条调用已有的说明文字作为调用意图。直连 OpenAI 兼容写入 `reasoning_content`，直连 [Anthropic Messages](https://api-docs.deepseek.com/api/create-message/) 在正文和 `tool_use` 前放置 `thinking` 块，不生成签名。只在发请求时转换；模型返回的原生思考块和签名原样回传。

直连「OpenAI 兼容」和「Anthropic」在 DeepSeek 开启思考或跟随模型默认、且携带原生工具时，将强制调用或指定函数的 `tool_choice` 转为 `auto`，诊断显示实际发送的选择，保留工具定义。OpenAI 兼容回放保留已有的 `reasoning_content`，包括较早轮次及未调用工具的文字回复。小白助手压缩 DeepSeek Messages 历史时，保留的工具轮次按完整思考块计量和回传。跟随默认仍不发送思考控制参数：[DeepSeek 当前协议](https://api-docs.deepseek.com/guides/thinking_mode)默认开启思考，要求工具请求回传推理内容，且不支持思考模式下强制工具调用。显式关闭思考、`auto`、`none`、其他模型及 Tagged JSON 的工具选择不受影响，不增加重试或改动功能自己的结果校验。

「酒馆 OpenAI 兼容」不套用上述放宽，保持调用方的工具要求。已核实的 SillyTavern 1.18.0 `openai` 转发路径不会透传 DeepSeek 的 `thinking` / `reasoning_effort`；托管诊断中的思考设置仅代表提交给酒馆的请求，不证明供应商实际启用。完整托管思考控制另行处理；只有确认宿主会转发参数后才能复用这项放宽。

## 流式活动

Responses 的 `onStreamProgress` 快照用 `activity` 报告当前观察到的活动，独立于思考摘要是否可见；推理项开始、结束、正文和工具参数事件驱动更新，不按耗时猜测。该字段只服务当前运行的进度显示，不写入会话历史或 provider replay。未提供活动信号的渠道仍可从新增的正文、思考块和工具草稿判断进度；重复累计快照不是新活动，没有信号时保持等待而不宣称正在思考。

## OpenAI 兼容流式错误

原生工具流收到供应商的 `error` 数据时，按现有 SDK 的错误契约向上抛出，保留原始错误消息、`code`、`type`、`param` 与请求诊断，不让它落成通用的响应未完成错误。即使此前已收到工具完成标记，这次请求仍以失败结束，不返回可执行工具结果。中止读取并释放流，不自动重试；HTTP 200 内的错误不虚构 HTTP 失败状态。此规则按传输协议处理，不根据 Claude 或其他模型名称猜测中转参数。

## 原生工具（简化参数）

当线路支持原生工具调用、但无法处理完整的参数规则时，可在对应的 OpenAI 兼容预设中选择此格式。无参工具和绘图的只读交接工具沿用原定义；其他工具保留名称，将整个参数对象交给唯一的字符串字段 `input_json`。原参数规则和可用的填写示例随工具说明发送。请求前会编译参数规则，支持 JSON Schema draft-07（默认）、2019-09 和 2020-12；无法校验时直接报错，不请求模型。收到回复后检查整批调用，解包后的参数按原规则校验，通过后才交给业务执行。原生续轮使用供应商返回的参数和签名。格式错误会停止整批工具执行，此模式不自动换格式重发。

变量 3.0 的动作如果由角色卡补齐参数，模型提交原始输入，补齐后的参数由结算引擎校验。只有简化模式会为当前卡生成填写示例：在当前状态上试算通过才附上，生成示例不会运行卡片脚本或写入存档。

## 回复内容与结束状态

`runtime/response-completion.js` 统一解释各协议的结束原因。适配器返回实际收到的正文、思考、工具调用和回放数据，同时附带 `finishReason`、`completion`（`complete` / `incomplete`）及 `truncated`；这些是本次请求的元数据，不增加持久化字段。输出达到上限或缺失结束标记本身不抛错，不通过异常携带另一份回复，也不因此重发请求。明确拒绝、供应商错误、网络失败和取消仍向上抛出。

消费者按内容契约判断可用性：闭合且合法的 XML / JSON 与完整工具调用可正常处理，不能仅凭结束标记废弃。工具入口使用 `resolveResultToolCalls`；异常结束时只接受完整 JSON 对象参数，不把半截参数宽松修补成可执行写入。适配器保留原始参数，不能用 SDK 的部分 JSON 投影替代。调用方缩减结果字段前须先走此共享入口，或保留结束元数据至该入口。

## 上下文计数边界

`runtime/context-tokens.js` 分开提供本地预览估算与请求前的宿主分词计数。宿主/iframe bridge 提供实时请求头；计数不读取模型 API Key，也不直接依赖酒馆模块。

计量投影包括原生 OpenAI 兼容请求实际回传的 `reasoning_content`，包括当前工具续轮及[上述 DeepSeek 回放规则](#deepseek-思考与工具调用)保留的较早轮次。回放条件与请求适配器共用纯协议规则，不把仅供显示、未回传的思考计入。分词与降级估算共用同一输入；助手和 ebook 的圆环预估、缓存判定同步识别回传思考的变化，不改变压缩阈值或失败处理。

计数调用 `/encode` 并校验 `count` 与 token IDs。酒馆 `/count` 自身可能在失败时以 HTTP 200 返回估算，因此不能作为可靠成功凭据。请求头未注册、取头失败、网络或分词失败均回退到原有本地估算，不因辅助计数不可用而中止回复；用户取消仍正常停止。

结果中的 `source` 区分宿主分词与估算，只用于本轮计量和显示，不持久化；估算不缓存为成功分词，下次请求仍可重新计数。不新增误差补偿系数，也不声称估算保证严格 token 上限。计量的是文本与工具的统一投影，不等于供应商计费用量；未知模型映射、图片等仍有误差，视觉预留由功能自己负责。

预算阈值、压缩、近期历史保留与超限处理归各消费者，不在 Core 统一改写：[信息 APP](../xiaobai-os/docs/information-app-context-design.md)、[四次元壁](../xiaobai-os/apps/fourth-wall/README.md)、小白助手、ebook 和 Tavern Manager 各使用自己的策略与 Host bridge。工具续轮也计量，压缩后以新历史重建模型会话；圆环无需请求分词器，使用本地估算或同输入的成功计数。

## 共享联网

Agent API 的全局联网渠道可选 Tavily 或 Exa；各功能共用选择。每家独立保存 Key 和 Base URL，切换渠道保留另一家的配置，清空 Key 会停用该渠道的工具。缺少所选渠道的 Key 或请求失败不会切换到另一家。

`web/` 拥有渠道元数据、请求适配、结构化错误与公共搜索/网页读取工具契约；`ui/web-settings.js` 提供设置控件，持久化沿用共享 Agent 设置仓库。只有用户配置需要持久化，请求与提取缓存由当次运行或课堂持有。保存失败沿用共享设置的错误反馈；移除功能时删除 `web/`、设置控件与消费者注册，并一次性清除共享设置中的联网字段。

小白助手与分身在 [assistant/web](../assistant/web/) 定义各渠道的搜索和网页读取参数，模型只看到所选渠道的参数，省略的字段不发送。完整收到的长结果可本地分页；超过传输上限时没有结果可续读，也不自动重查。历史压缩读取原始联网结果，保留供摘要引用的来源、子页和结构化答案。请求正文但没有取到时，该页列入失败项，仍可使用它返回的图片和其他资料。Exa 普通搜索和读页沿用现有酒馆后端；不开放 Exa 深度搜索、Exa Agent 或 Tavily Research。

ebook、Tavern Manager 复用共享文字工具 `web_search`。语伴复用检索与正文提取，但自行管理候选来源、段落、分页和材料引用。小白 OS 管理员提供共享文字工具 `web_search` 和 `web_fetch`，工具结果进入现有操作记录与资料分页，不改变业务记录写入规则。

共享文字工具的 Exa 搜索使用 `POST /search` 的 `contents.highlights: true`，结果数量沿用工具默认 5、最多 8 的预算；全文提取使用 `POST /contents` 的 `text: true`，按请求网址关联 `statuses.id` 与 `results.url`，不将临时文档 ID 当作网址。鉴权使用 `x-api-key`。Tavily 保持原来的搜索和提取请求。网络与 HTTP 错误保留渠道、状态及脱敏诊断，取消向上传播，不自动重试。

正文提取返回成功正文及逐网址 `failures`（网址、错误码、供应商提供的状态码或消息），`failedUrls` 由失败项派生；供应商请求 ID 一并保留。部分失败不丢弃成功正文，也不把供应商错误当作材料正文。管理员向模型及操作记录传递诊断；语伴保持教学材料的领域投影，不把代理诊断写进教学来源。长结果的管理员缓存与分页规则见 [管理员设计](../xiaobai-os/docs/administrator-app-target-design.md#73-模型上下文管理)。

浏览器访问 Exa 官方接口时使用[小白盒后端](../../server-plugin/littlewhitebox-server/README.md#exa-联网)，与绘图共用安装包；后端缺失时返回 `web_backend_unavailable`，不会改走直连或换渠道。Node 消费者直接请求供应商；Tavily 和显式配置的 Exa 自定义 Base URL 保持浏览器直连，所用服务或代理须允许 CORS。`http.js` 统一管理限时、响应大小和错误，`browser-backend.js` 只处理酒馆身份及后端协议，`server-entry.js` 限定后端可调用的 Exa 操作。

App 中的 Exa Key 在 Agent API 设置填写；后端仅在当前请求内使用，不落盘。开发验证可从 `EXA_API_KEY` 环境变量读取，不能把 Key 写入源码、测试 fixture、日志或任务快照。
