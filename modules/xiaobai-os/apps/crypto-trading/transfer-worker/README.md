# 游戏 USDT 转账服务

Cloudflare Worker + D1，供所有玩家共用。只管理收款身份和转账单，接受本地游戏余额，不审查改档，不接链、不收手续费、不接管行情与撮合。

本目录是独立可部署的服务端。币圈交易资产页的收款、转账入口通过 payments 客户端接入下面的协议；本地扣款和入账由客户端的个人文件事务执行。Worker 不直接修改酒馆存档。

## 在 Cloudflare 网页部署

### 已有 v1 服务：原地升级

1. 升级窗口暂停发起转账。在现有 D1 的 **Console** 执行 `SELECT COUNT(*) AS pending FROM transfers WHERE received_at IS NULL;`。若有待收款，让收款方用原存档在旧版点「检查到账」，等计数为 0，再关闭旧收款页面。v1 没记录谁正在领，单靠 D1 无法区分旧客户端尚未入账和已入账但未确认。
2. 在同一个 Console 执行 [upgrade-v1-to-v2.sql](upgrade-v1-to-v2.sql) 一次。只加一列，保留账户、转账和原绑定。新建数据库则直接用下面的完整 schema，不重复执行升级 SQL。
3. 在原 Worker 的 **Edit code** 把编辑器内容全部替换为 [worker.mjs](worker.mjs)，点 **Deploy**。确认下文的健康检查返回版本 2，再更新酒馆插件、刷新页面并恢复转账。同一服务地址、同一收款号。

### 1. 建数据库

1. 登录 Cloudflare，打开 **Storage & databases → D1 SQL Database**。
2. 创建数据库，名称填 `littlewhitebox-transfers`。
3. 打开这个数据库的 **Console**，执行本目录 [schema.sql](schema.sql) 的全部内容。若控制台按单条执行，依次执行文件中的三条 SQL。

### 2. 建 Worker、粘贴代码

1. 打开 **Workers & Pages → Create application → Start with Hello World!**。
2. Worker 名称填 `littlewhitebox-transfers`，先完成创建。
3. 打开 **Edit code**，把默认代码全部替换为 [worker.mjs](worker.mjs) 的内容，然后 **Deploy**。
4. 打开 Worker 的 **Bindings → Add binding → D1 database**。
5. 变量名称必须填 **`DB`**，数据库选择刚创建的 `littlewhitebox-transfers`。保存并重新部署。

不需要填写 API Key，也不需要上传整个插件。代码使用标准模块 Worker 的 `export default { fetch(...) }` 入口；单个文件可以直接粘贴，没有运行时第三方依赖。

### 3. 检查部署

从 Worker 页面复制它的公开 HTTPS 地址，在末尾加 `/health` 后打开。

成功返回：

```json
{"ok":true,"service":"littlewhitebox-transfers","version":2}
```

这个检查会实际读取两张表。若返回 `unavailable`，检查 `DB` 绑定、SQL 是否执行及 D1 额度；具体错误在 Worker 日志中查看。

插件接入时填写这个服务的根地址，去掉 `/health`。所有需要互转的玩家连接同一个服务。应当在玩家使用的网络上实际打开这个地址，确认可访问；也可以给 Worker 绑定自己的域名。

## 命令行部署（可选）

使用支持本配置的 Wrangler，在本目录执行：

```powershell
npx wrangler login
npx wrangler d1 create littlewhitebox-transfers
```

把创建结果中的 `database_id` 填入 [wrangler.jsonc](wrangler.jsonc)，再执行：

```powershell
npx wrangler d1 execute littlewhitebox-transfers --remote --file=./schema.sql
npx wrangler deploy
```

本地验证使用 `--local` 数据库及 `wrangler dev --local`；不要把本地验证命令换成 `--remote` 后对用户数据库执行。

## 接口协议

所有业务请求使用 HTTPS，并携带 `Authorization: Bearer <secret>`。请求体使用 `Content-Type: application/json`。没有 Cookie 登录；允许跨域，以支持玩家各自的 localhost、局域网酒馆和自定义域名。

### 身份

客户端首次启用时用 `crypto.getRandomValues(new Uint8Array(32))` 生成 256 位随机凭证，编码成 **64 个小写十六进制字符**，先持久保存，再注册。不能用昵称、密码、公开地址或 `Math.random()` 生成这个凭证。

Worker 将凭证文本做 SHA-256，得到 `xb_` 前缀加 64 位十六进制的公开收款号。同一凭证重复注册、恢复备份，得到同一个收款号。D1 只存公开收款号和创建时间，不存原始凭证。

对外分享的收款号只含公开标识，服务地址由插件统一配置。私人凭证只放账户备份和鉴权请求头，不进入公开收款号、网址、角色卡分享或日志。拥有这个凭证即可控制对应账户；恢复码丢失后，本服务不能找回。

| 请求 | 用途 |
| --- | --- |
| `PUT /v1/account` | 创建账户；重复请求返回同一账户 |
| `GET /v1/account` | 查询自己的账户 |
| `GET /v1/accounts/{收款号}` | 确认收款账户存在 |
| `PUT /v1/transfers/{转账编号}` | 创建转账单；相同内容安全重试 |
| `GET /v1/transfers/{转账编号}` | 发送者或接收者查询这一笔 |
| `GET /v2/inbox` | 返回还没人认领的单号列表 `ids`，最多 50 笔，读取不占单 |
| `POST /v2/transfers/{编号}/claim` | 提交 `{"token":"32位小写十六进制随机值"}`；第一个领取码获得转账单，相同码可重试，其他码返回 `{"transfer":null}` |
| `POST /v2/transfers/{编号}/ack` | 本地保存入账后，用相同的 token 确认收到；重复确认返回原回执 |

转账编号由客户端在发起前生成并持久保存，格式为 32 位小写十六进制随机值，可使用现有 `createStorageId()`。

发送示例：

```http
PUT /v1/transfers/0123456789abcdef0123456789abcdef
Authorization: Bearer <自己的私人凭证>
Content-Type: application/json

{"recipient":"<B 的公开收款号>","quantity":"10000000000"}
```

`quantity` 与现有交易账本一致，使用 **10⁻⁸ USDT 整数单位的字符串**。上述金额是 100 游戏 USDT。必须为正整数的规范十进制字符串，最多 64 位；不传浮点金额或 JSON 数字。客户端应调用已有金额转换函数。

发送者由凭证决定，不能在请求体中冒充。收款人必须已经注册。同一个转账编号只对应一组发送者、接收者和金额；重复提交同一组数据返回原单，改动内容返回 `conflict`。

返回的 `transfer` 包含 `id / sender / recipient / quantity / createdAt / receivedAt / state`。时间为 Unix 毫秒；未收款时 `receivedAt` 为 `null`，状态由它派生为 `pending` 或 `received`。查询和读取收件箱不会自动领取或改变状态。

### 客户端必须兑现的收发顺序

**发款：**先验证收款号，再把固定编号、收款人、金额和本地冻结一起保存。保存成功后才能发 `PUT`。CF 返回原单后，把冻结转成正式扣款。无论超时、服务报错还是重启，始终查询或重发同一个编号和同一份内容。查询暂时返回 404 也不能据此退款：原始请求可能仍在途中。

**收款：**从收件箱取单号，一次处理一张。先将本笔随机领取码和单号写入酒馆存档，再向 CF 发 `claim`。D1 在同一事务里认领并检查归属；只有获准且待收的回执可以入账。“增加现货 USDT”和“已入账编号”在本地同一次保存中提交，保存成功才发 `ack`。拿到确认回执，或得知该单已归其他存档后，清除本地领取码。重启时先续办原单，再查新单；本地保存失败、响应丢失都保留原领取码，不超时释放。已经确认的回执不会再次入账。

**换存档：**收款号备份只带账户凭证，不带单笔领取码。已经认领的款项必须由保有领取码的原酒馆存档续领，原存档丢失就无法续领；其他未被认领的款项仍可用新存档正常领取。v1 的收件箱和确认入口在新版返回 426，旧插件无法通过旧入口收新款。

服务不提供取消已提交转账、自动退款或删除单笔记录的接口，避免“收款已发生、退款又执行”。格式或凭证错误需要修正；通信结果未知时保留待确认单，不能生成新编号替代。只有能够确定从未发出请求的本地草稿可以直接释放冻结。

收件箱在打开收付款界面、主动刷新或网络恢复时查询即可；避免每秒轮询。现有行情继续直连行情源，不通过这个 Worker，减少 CF 请求消耗。

这套服务保证服务器转账单不重复、不能被无关账户读取或确认；本地扣款、入账和重启恢复仍须由客户端按此协议实现。它不会检查本地钱的来源，也不能阻止持有凭证的玩家修改客户端或回滚自己的存档。

## 所有权、存储与移除

- **功能所有者**：币圈交易；独立 Worker 目录，不修改小白 OS 核心或其他 APP。
- **唯一事实来源**：CF 转账单记录收发双方、金额和收款确认；本地现有账本记录实际扣款、入账，二者以转账编号关联。
- **持久数据**：`accounts` 用于跨重启识别身份；`transfers` 用于离线待收款和永久去重。列 `claim_token` 记录取得本单的领取码，随转账单保留，不通过收件箱或查询接口公开。已收款记录也保留，不能随意清理后再接收旧编号。
- **临时数据**：请求体、鉴权中间值和单次响应，只存在于当前请求内。
- **外部依赖和入口**：Cloudflare Workers、D1；入口 `worker.mjs`，仅需 `DB` 绑定，没有数据库迁移自动执行或第三方运行时依赖。
- **兼容对象**：v1 账户、转账单和收款号备份原样保留；账户、发送和查单协议不变，收款走 v2。
- **失败处理**：服务错误明确返回错误码；未知通信结果保留原单重试，禁止根据超时猜测退款。
- **移除**：先停止新转账并处理待收款，导出 D1 备份后删除 Worker 和该专用 D1 数据库，再移除此目录及未来客户端注册。删库将删除所有账户和转账历史；本地已经入账的收发流水应保留。未经数据恢复，不得把空数据库当作原服务继续处理旧转账单。

## 最少验收契约

| 编号 | 必须发生的行为 | 出错代价 |
| --- | --- | --- |
| 身份 | 重复注册恢复同一账户，公开信息不会暴露私人凭证 | 凭证泄露、收款身份丢失 |
| 权限 | A/C 无法代 B 确认收款，C 无法查看 A/B 的转账单 | 冒领、流水泄露 |
| 去重 | 同一编号并发或重复发送只生成一张单，改金额或收款人被拒绝 | 重复收款、金额被改 |
| 金额 | 线上原样保存整数金额，拒绝浮点、负数、零与不规范字符串 | 金额失真 |
| 离线 | B 未确认前转账始终保留，重复确认保持原结果 | 漏收、重复到账 |
| 跨存档认领 | 两个独立存档同号查到一笔款时只入账一次；认领后断网只能用原领取码续办，其他款项不受影响 | 资产增发、漏收 |
| 原地升级 | 老账户和转账记录保留；旧版收件箱及确认接口不能绕开认领 | 历史丢失、重复到账 |
| 异常 | 提交成功但响应丢失时，同编号重试恢复原单 | 重复付款、错误退款 |
| 协议 | 浏览器跨域预检正常，错误请求不写账、不泄露凭证 | 酒馆无法连接、凭证泄露 |

从仓库根目录运行范围检查：

```powershell
npm test -- modules/xiaobai-os/apps/crypto-trading/transfer-worker --concurrency=1
npx eslint modules/xiaobai-os/apps/crypto-trading/transfer-worker/worker.mjs modules/xiaobai-os/apps/crypto-trading/transfer-worker/tests/worker.test.js --max-warnings=0
```

测试使用隔离的原生 SQLite 执行实际 SQL，模拟 D1 的 prepare/batch 调用边界；部署前可另用 Wrangler 本地运行时验证接口。它不需要生产 CF 凭据，也不会访问玩家存档。

官方参考：[D1 入门与绑定](https://developers.cloudflare.com/d1/get-started/) · [D1 批处理事务](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
