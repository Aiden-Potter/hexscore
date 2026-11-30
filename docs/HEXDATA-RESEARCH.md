# Hexdata 采集方式：证据与未知项

检查日期：2026-11-30。目的：确认 Hexdata/HexBox 的实际数据接入线索，再决定本项目怎样在香港服务器独立采集国服战绩。**本报告取代“Hexdata 应该是用 WeGame Cookie”的无依据推断。**

后续实现已按任务代理结构增加独立 SGP worker，协议参考、Linux 部署与未解决项集中在 [SGP-COLLECTOR.md](SGP-COLLECTOR.md)。用户已确认 Linux；已借助本机登录态完成游戏名解析和真实 SGP 战绩查询，见 [验证记录](LIVE-VALIDATION.md)；纯 Linux 独立认证/续期仍未完成。该实现是借鉴可观察线索，不是对 Hexdata 私有后台的运行验证。

## 已观察到的内容

### 1. 网站向自己的后台请求战绩

网页入口：[海斗查分](https://hexdata.com.cn/matchmaking-position)。本次获取到的脚本入口为 `/assets/index-BLuI-CTJ.js`。此前同日保存的完整主 bundle SHA-256 为 `da05372c72ced273d88f7d1f0ee9e58a201478c790bf052cf3a849d3826b4d99`。

其中 `Zy` 请求函数使用 POST JSON，携带 Hexdata 自己的 Bearer 会话；`$y` 请求 `/v1/public/match-report`，参数包含 `gameId` / `useBoundIdentity` 和可选 `singlePageHistory`。后台地址是 `https://box.hexdata.com.cn`。这说明普通网站用户使用 Hexdata 网站账号查询；它没有在该调用里把用户引导到 WeGame 登录。

这只能说明 **网站到 Hexdata 后台** 的协议，不能单凭这段前端推出 **Hexdata 后台到腾讯数据源** 的协议。

### 2. 官方助手包确实带有 LCU / SGP 接入线索

来源为 [HexBox 官方页面](https://hexdata.com.cn/hexbox) 的安装包链接。它重定向至 [HexBox 1.1.4 Windows 安装包](https://dl.hexdata.com.cn/HexBox_1.1.4_x64-setup.exe)。本次仅下载、静态解析，没有运行或安装。

| 对象 | 标识 |
| --- | --- |
| 安装包 | 97,252,958 字节，SHA-256 `4fb9f5d2414d95188ac27564294e80b2b379677cdab6b046cd106abf19aa0639` |
| 安装容器 | NSIS，`NullsoftInst` 签名文件偏移 52,232 |
| 静态解包方式 | 标准 Python `lzma` 解码 NSIS solid 数据流；未执行任何包内文件 |
| 解码后 | 221,997,070 字节、119 个有长度前缀的记录，流完整结束 |
| 主程序记录 | 第 8 个编号记录（从 0 起算），55,316,480 字节，安装器头中主程序名为 `aram-assistant-app.exe` |
| 主程序哈希 | `dad9468457e9a190cdc22f44e2c985e0ed9a28ca9fab1cbdd0a3e27ad5359abc` |

以下是在主程序字节中观察到的字符串和相邻配置内容，不是实网流量记录：

| 静态内容 | 能支持的判断 |
| --- | --- |
| `crates\lcu-client\src\sgp.rs`、`match_history.rs`、`player_query.rs` | 程序构建包含 LCU/SGP 相关模块线索 |
| `https://hn1-k8s-sgp.lol.qq.com:21019`、其他国服 SGP 大区地址 | 包内有国服战绩服务器路由配置 |
| `/match-history-query/v1/products/lol/player/`、`/SUMMARY?startIndex=`、`&count=` | 包内有按玩家分页查询 SGP 战绩的路径组成部分 |
| `/match-history-query/v1/products/lol/`、`/DETAILS` | 包内有 SGP 详情路径组成部分 |
| `/entitlements/v1/token`、`accessToken`、`X-Riot-Entitlements-JWT` | 包内有从本机接口取令牌及 SGP 鉴权相关实现线索 |
| `/lol-league-session/v1/league-session-token` | 还引用 League session token 接口；具体哪些请求用哪个令牌需动态或调用链验证 |
| `/lol-match-history/v1/products/lol/`、`/lol-match-history/v1/games/` | 同时保留 LCU 战绩路径 |

[HexBox 官方说明](https://hexdata.com.cn/hexbox) 也明确说明：选人和战绩信息来自游戏客户端提供给本机的接口。这与上述静态内容相符。

### 3. 还有“管理员查询代理”线索

主程序中观察到：

- `admin_player_query_agent_enabled`：文件偏移 **50,294,289**。
- `/v1/player-queries/poll`：文件偏移 **49,430,561**，相邻字符串包含 `deviceCredential`、`device credential unavailable` 与 `apps\desktop\src-tauri\src\commands\account.rs`。
- `sgp.rs` 路径：约 **50,098,104**。

**推断：** HexBox 可能支持管理员专用的查询代理，由具备游戏登录态的桌面节点轮询网站任务，再使用本地/SGP 能力取数。这可以解释“网站用户不登录 WeGame，也能查国服战绩”的一种架构。

**不能将其说成已证实的生产架构。** 本次没有反编译到完整代理调用链，没有运行其管理员模式，没有看到其后台源码，也没有观察任务派发与回传流量；字段可能是保留功能或未启用功能。普通版本出现这些字段也不代表我们有权限访问它的管理员接口。本次没有请求任何管理员接口或尝试绕过权限。

## 没有证实的部分

1. Hexdata 网站生产环境是否通过上述管理员代理获取每次查询的结果。
2. 后台是否混合使用 SGP、LCU、其他授权来源或历史缓存。
3. 采集账号如何维持登录、令牌到期如何续期，有无独立于游戏客户端的长期凭据。
4. 香港服务器访问各国服 SGP 路由的连通性及限制。
5. 完全无游戏客户端的 Linux 服务器能否持续独立完成认证与采集。

其 [数据说明](https://hexdata.com.cn/arurf/methodology) 公开了“自有采集国服样本”的统计口径，没有公开上述运维细节。网站存在不能证明其背后只有一台纯 Linux HTTP 爬虫。

## 对本项目的结论

- 普通朋友只登录我们自己的评分网站；上游数据源认证是采集服务的职责。
- **不再把 WeGame Cookie 当作已经确认的 Hexdata 做法。** 当前仓库内的 WeGame 适配器是一条独立候选，已经过合成测试，未完成真实登录验证；暂未配置生产凭据，也未开启实际自动采集。
- 更贴近已发现线索的设计是：评分网站 → 我们自己的任务/缓存服务 → 有有效授权的采集节点 → 国服 SGP。采集协议与评分、评论保持解耦。
- 下一项必须验证的是 **采集节点的授权生命周期**，而不是再扩展一个未经验证的查询适配器。可以研究由服务方维护游戏登录节点是否可行；若坚持仅一台无客户端 Linux 服务器，则必须找到并验证合法、稳定的服务器认证或续期方式。
- 在此之前，不承诺“永久免登录、纯服务器全天无人值守”，也不要求每位朋友去 WeGame 登录。

## 检查方法与范围

网站脚本使用静态文本检查，安装包身份由 REA `open_binary` 确认；NSIS 解码及上述字节字符串检查由本地只读 Python 脚本完成。REA 的完整 JavaScript 图分析耗时较长，已中止，没有据此声称调用链或动态行为已验证。安装包未执行，没有安装系统代理或证书，没有读取用户的 QQ / WeGame / 游戏会话凭据。包体和解出的可执行文件均留在临时研究目录，不进入本项目仓库。
# 2026-12-01：海斗分接入边界

本次只检查官网公开前端和一次无凭据请求，未登录、未绕过限制、未查询批量战绩。

- 官网 `https://hexdata.com.cn/matchmaking-position` 的已留存主 bundle 中，`Qy`（字符位置约 1118098）调用 `POST /v1/public/score-report`，参数为 `{gameId}` 或 `{useBoundIdentity:true}`；`Zy` 使用官网会话和 `https://box.hexdata.com.cn`。`Gy` / `Uy` 解析 `report` 与 `allowance`。
- 在普通服务端请求中，真实返回为 **HTTP 403**、`{"error":"web_lookup_only","message":"仅支持在官网查询，不支持机器人或脚本调用。"}`。这与缺少登录的 401 不同，因此本项目不新增自动查分请求，也不以伪装请求绕过限制。旧版实验连接代码不能视为已验证可用的自动接入能力。
- `report.schemaVersion` 仍为 `hexdata-public-match-report-v1`。目标玩家使用 `targetEstimate`（`status:ready`），同局玩家使用 `recentMatches[].teams[].participants[].currentEstimate`。估分包含 `score/confidence/basis/evidenceThrough` 等，生成时间为 `report.generatedAt`。隐藏玩家不读取，缺少分数显示“未获取”。
- `matchHexScore` 是本局评分；`currentEstimate.score` 是当前海斗分。两者不可替代。官网说明：同局列表展示当前估分，并非该局发生时的历史分数。
- [官网方法说明](https://hexdata.com.cn/articles/matchmaking-position)将海斗分描述为根据同局共现结构得到的第三方估分，且只在同一服务器内可比；不应标成 Riot 官方隐藏分。

实现：`lib/haidou.mjs` 仅解析用户已经导入的报告，把双方可见玩家的估分存入 `state.haidouEstimates`。缓存以大区代码与完整游戏名 `name#tag` 为键，保留生成时间较新的记录；不会因为报告里出现某玩家就把他加入车队，也不会将缺失值转换为 0。旧备份没有此字段时按空数组读取，导出/导入会保留缓存。

已验证的代码大区示例为 `HN1`；SGP/本机对局 ID 为 `sgp:HN1:<gameId>`，Hexdata 导入 ID 为 `hexdata:HN1:<gameId>`。WeGame 的数字大区不能直接当作 Hexdata 大区代码比较。UI 应使用已知同大区缓存或同大区成员的已有 `estimate`，否则显示未获取并提供官网查分入口。

静态证据：主 bundle SHA-256 `da05372c72ced273d88f7d1f0ee9e58a201478c790bf052cf3a849d3826b4d99`。本次未取得任何真人估分的新响应，测试数据仅用于解析、去重、隐私字段及备份回归。
