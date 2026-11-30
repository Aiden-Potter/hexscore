# 自建国服战绩采集器

用户要求：香港服务器独立采集国服固定车队的数据，不依赖朋友电脑持续运行，不把 Hexdata 当作主数据供应商。

本文件记录已实现的 **WeGame 候选适配器**：Node 服务直接请求战绩接口，自行维护认证读取、协议解析、任务调度、去重与错误状态。它不代表已经查明的 Hexdata 实现。后续官方安装包研究发现 LCU / SGP 和管理员查询代理线索，见 [HEXDATA-RESEARCH.md](HEXDATA-RESEARCH.md)。在授权生命周期验证前，不确定最终采集路线，不要求用户现在配置 WeGame。

启用该候选时，浏览器只显示我们数据库里的战绩、评分和评论；该适配器不连接 LCU，不读取游戏进程，不需要安装英雄联盟客户端。

## 已完成与尚未验证

- 已完成服务端适配器、后台定时采集、管理员角色绑定、手动触发/暂停/恢复、状态展示、持久化、测试。
- 2026-11-30 对 WeGame `SearchPlayer` 发起一次无登录请求，实网返回 HTTP 200、业务错误 `8000102`，确认需要登录态。
- **尚未使用真实 WeGame 登录态成功查询角色、战绩；香港服务器网络可达性也未验证。**成功响应的测试是合成数据，不能证明真实接口可用。需要在部署验收时完成下方清单。
- 当前由管理员在官方页面登录后配置 Cookie 文件。每次请求重读文件，替换凭据无需重启。登录过期或要求验证码时停止任务，人工处理后恢复。
- **没有完成服务器自动登录、扫码登录代理或自动续期。服务器独立执行采集，不等于永久无人值守。**没有发现可据以承诺无限续期的公开接口合同。若要求永不人工登录，需要另行取得稳定的官方数据授权或验证可维护的登录续期方案。
- 不复刻 Hexdata 的海斗分算法。采集到的 KDA、胜负、时长用于本项目的 `kda-v1` 表现分；海斗分不会被猜测填充。

## 数据链路

```mermaid
flowchart LR
  W[WeGame 国服战绩接口] --> A[自维护 WeGame 适配器]
  C[服务端 Cookie 文件] --> A
  A --> J[定时采集任务]
  J --> D[database.json]
  D --> S[车队网页]
  U[个人账号的评分和评论] --> D
```

登录凭据只会发送到固定 HTTPS 主机 `www.wegame.com.cn`，不跟随重定向，不发给 Hexdata，不返回浏览器，不进入网页备份。网页登录账号与 WeGame 登录态是两套独立身份。

## 接口与维护依据

接口前缀：`https://www.wegame.com.cn/api/v1/wegame.pallas.game.LolBattle/`

| 方法 | 请求要点 | 用途 |
| --- | --- | --- |
| `SearchPlayer` | `{nickname: 完整游戏名和标签, from_src: "lol_helper"}` | 查询大区候选，不自动绑定 |
| `GetSummonerInfo` | `{account_type: 2, area, id: openid, from_src: "lol_helper"}` | 用户选区后核对来源角色名 |
| `GetBattleList` | 上述身份字段加 `{offset, count: 20}` | 分页读取战绩列表 |

POST JSON，携带 `trpc-caller: wegame.pallas.web.LolBattle`、官方助手页 Referer 和合法登录 Cookie。可用业务响应包含 `battles`，常用字段为 `game_id`、`game_start_time`（毫秒）、`game_queue_id`、`champion_id`、`kills`、`deaths`、`assists`、`game_time_played`、`win`。

维护时查阅一手源码与官方说明，而非把搜索结果当接口保证：

- [WeGame 官方 LOL 助手](https://www.wegame.com.cn/helper/lol/v2/index.html)：登录与真实请求应以该页面当前行为为准。
- [lol-record-helper 源码](https://github.com/entyr233/lol-record-helper/tree/4a5a2a8383b1ece2aa575a88f10c65b4390ec72b/src/api)：此次研究的接口字段、错误码与模式 ID 依据，尤其是 `client.ts`、`contracts.ts`、`types.ts`、`errors.ts`。这里只参考协议事实，没有复制该项目实现。
- [Hexdata 数据来源说明](https://hexdata.com.cn/methodology)：仅说明统计样本，未公开其后端采集程序和认证续期方式。不能从页面存在就推断它如何完成全天采集。
- [Riot 对 League Client API 的说明](https://developer.riotgames.com/docs/lol#league-client-api)：这是桌面本地接口，并非我们要求的无客户端服务器方案。
- [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)：英雄中文称号保存在 `lib/champions.json`，文件记录来源 URL 和版本，采集不需再请求静态 CDN。

这些 WeGame 接口不是已确认的第三方开放 API 合同；接口更新、登录有效期、访问权限与风控均可能变化。遇到验证要求交由用户在官网正常完成，不自动绕过验证或隐私限制。

## 本地配置

1. 用自己的浏览器打开 WeGame 官方助手并完成登录。确认官网可以查询目标角色的战绩。
2. 开发者工具 Network 中找到官方助手自身成功的 `LolBattle` 请求，仅将其 **Request Headers → Cookie** 值保存到本机单行文本文件。例如项目忽略的 `data/wegame.cookie`。不要粘贴整段 cURL，也不要发到聊天、提交到 Git 或作为命令行参数。
3. 关闭当前本地服务后，用 PowerShell 启动：

```powershell
$env:HEXSCORE_WEGAME_COOKIE_FILE = (Resolve-Path .\data\wegame.cookie).Path
$env:HEXSCORE_COLLECT_INTERVAL_SECONDS = '900'
npm start
```

4. 登录本应用的管理员账号，打开右上角「战绩数据源」。为每位真实队友点「查找角色」→ 选择大区 → 核对官网返回的角色名 → 确认绑定。
5. 点「立即采集」，稍后点「刷新状态」。成功后评分广场会出现来源标记为「WeGame · 自建采集」的战绩。

Cookie 文件应当只允许服务运行用户读取。不要从普通聊天或公共表单收集 Cookie。当前 UI 没有上传 Cookie 的入口。若某次官方请求 Cookie 仍无法用于服务端请求，保留错误状态，先分析官网实际请求所需字段，不得宣称已经接通。

## 香港服务器配置（交给部署 agent）

先按 [DEPLOYMENT.md](../DEPLOYMENT.md) 部署网站与 HTTPS。在 `/etc/hexscore/hexscore.env` 增加：

```ini
HEXSCORE_WEGAME_COOKIE_FILE=/etc/hexscore/wegame.cookie
HEXSCORE_COLLECT_INTERVAL_SECONDS=900
```

由管理员通过受控 SSH/SFTP 将自己的单行 Cookie 文件放到上述位置，避免命令行回显或会话日志记录内容。文件权限：

```bash
sudo chown root:hexscore /etc/hexscore/wegame.cookie
sudo chmod 640 /etc/hexscore/wegame.cookie
sudo systemctl restart hexscore
```

不要从 agent 的电脑浏览器私自提取凭据，也不要把个人账号数据库或凭据提交到仓库。若用户选择在服务器浏览器完成登录，必须让用户亲自完成登录/人机验证，再按相同文件格式配置。

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `HEXSCORE_WEGAME_COOKIE_FILE` | 空，未配置 | 凭据文件路径；每次读取当前值 |
| `HEXSCORE_COLLECT_INTERVAL_SECONDS` | 配置凭据时 900，否则 0 | 0 为仅手动；自动周期范围 300–86400 秒 |

调度在同一个 Node 进程中，不要再部署 cron 重复运行，也不要启动多个 worker 共享 JSON 数据目录。无已绑定角色时不访问上游。绑定后，自动模式会在调度检查时启动第一轮；之后按周期执行。

## 拉取边界与故障处理

- 默认只导入队列 `2400`（海克斯大乱斗）。普通 ARAM、峡谷、云顶不会混入海克斯评分卡。
- 每个角色每轮最多扫描最近 100 场（5 页 × 20）。遇到已保存的整页目标模式战绩会提前停止。首次导入与长时间断档不保证补齐完整历史；达到扫描上限会显示提示。
- 同时仅一个配置或采集任务，上游请求串行、间隔至少 1.2 秒，单次请求超时 15 秒，响应上限 2 MiB。
- 对局键为 `wegame:大区ID:game_id`，加本地 `playerId` 唯一定位一位队友的一局。多个队友打同一局保留各自数据，重复采集不创建新票、不删除评论。
- 一位玩家所有分页解析成功才合并到数据库；中途格式错误不会写入该玩家的半份结果。其他已经成功的玩家保留成功结果。
- 登录失效 `8000102`、验证要求 `8000022/8000120`、未知业务错误/协议变化会暂停，状态写入 `data/collector.json`，重启也不自动解除暂停。
- HTTP 429 按 `Retry-After` 冷却，管理员也不能提前点击恢复；网络失败使用指数退避，最多 6 小时。不会通过多账号或重复任务避开限流。
- 隐藏战绩只记录该玩家失败，继续其余队友。网络、隐私或协议错误都不会产生虚构战绩。
- Cookie 过期：官网重新登录 → 安全替换文件 → 在本应用点「已处理，恢复采集」→ 立即采集或等待下一轮。**续期目前是人工操作。**
- 采集不会撤销历史导入。若队友后来限制访问，之前保留的战绩仍在车队数据库里；需要删除时由管理员移除相关成员及记录。
- 手工录入和旧 Hexdata 战绩使用不同 ID，跨来源不会猜测是同一场；可能出现跨来源重复。切到自建采集后，优先只使用一个真实采集来源。

## 状态、备份和验收

- `database.json` 包含来源角色绑定、战绩、评价；`accounts.json` 保留评价者身份；`collector.json` 仅保存调度状态和最后一轮结果。网页备份仍不含账号文件、Cookie 或采集调度状态。
- 服务器迁移：备份上述三个 JSON 文件，分别安全配置凭据文件；新服务器重新核实登录态可用。状态文件不是战绩数据库，损坏时先保留原文件分析。
- 真实验收必须由具有权限的账号完成：在官方助手与本工具各查询同一角色，核对大区、英雄、胜负、KDA、时间；关闭玩家电脑客户端后再触发香港服务器采集，证明不依赖本机。
- 同一战绩重复采集两次，评价数量、作者和分数应不变。采集后重启服务，绑定和评论应仍在。
- 在隔离环境撤换为无效登录态，应暂停且保留战绩；恢复有效登录态后点击恢复，应能继续。不要为测试主动触发大量限流/验证码。
- 用账号 A 打 8 分、账号 B 打 6 分，应显示两票 7 分；采集和更新战绩不改变票数。
- 实际香港网络、登录有效期、真实返回字段未完成上述验收之前，交接报告必须标记「采集器已实现，真实数据源待验证」，不得写成「国服服务器无人值守已打通」。

维护入口：`lib/providers/wegame.mjs` 管协议，`lib/collector.mjs` 管调度，`server.mjs` 管权限和绑定。修改接口后运行 `npm test`；新增脱敏结构样本时使用合成标识，绝不提交真实 Cookie。
