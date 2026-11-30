# 开黑有分 · 海克斯车队评分

这是一个网页应用。当前在本机运行，后续使用同一套前端和 Node 服务部署到香港服务器。不是 Electron 安装包。

## 本地启动

需要 Node.js 22 或更高版本，无第三方运行依赖，无需 npm install。

```powershell
git clone https://github.com/Aiden-Potter/hexscore.git
cd hexscore
npm start
```

仓库为私有仓库，需要使用拥有访问权限的 GitHub 账号克隆。已下载源码时，进入项目目录运行 `npm start` 即可。

打开 http://127.0.0.1:4878/ 。也可以双击 `Start.cmd`，它会启动后台本地服务并打开浏览器。若脚本受系统执行策略限制，直接使用上面的 npm start，不需要修改系统策略。

## 使用

1. 初次打开是**明确标注的演示车队**，里面的玩家、战绩、海斗分和样例评价都是虚构的。
2. 点击右上角头像或“我的车队”，创建个人账号。首个账号是管理员，后续账号为成员。账号与 Hexdata 账号独立。
3. 登录后显示真实车队，预置了 `示例玩家#10001`，但没有伪造这个账号的战绩。
4. 添加好友。管理员打开「战绩数据源」查看独立 SGP 采集节点、提交角色核对和战绩任务。本机真实取数已验证，服务器凭据与续期仍待接通，现阶段可先手动录入或导入旧报告；WeGame 与 Hexdata 放在备选入口。
5. 每个账号可为每位玩家的每场对局打一票（1–5 星，对应 2–10 分），可附评论、修改或删除自己的评价。改昵称不会改变身份、增加票数。
6. 可查看车队口碑榜，按队友、英雄、胜负筛选，按朋友评分或表现分排序，保存 PNG 评分卡。
7. 管理员可导出、恢复车队备份、删除队友及其关联记录。普通成员可添加队友、录入/导入战绩、评价。

## 数据与账号

- `data/database.json`：车队、战绩、评分、评论。写入串行化，先写临时文件再原子替换。
- `data/accounts.json`：账号 ID、用户名、显示名、角色、随机 salt 和 scrypt 密码哈希。**没有明文密码**。不要公开或提交此文件。
- `data/collector.json`：自建采集器的暂停、冷却、调度状态和上次结果。WeGame Cookie 单独由管理员配置，只发往固定 WeGame 主机，不进入浏览器和数据备份。
- `data/queries.json`：SGP 查询队列、租约、节点最近联系、暂停与冷却。独立 worker 使用文件中的节点密钥领取任务，上游令牌仅放在 worker 可读的独立文件中。
- 浏览器只持有 HttpOnly + SameSite=Strict 会话 Cookie；会话保存在服务端内存，24 小时过期，重启后重新登录。
- Hexdata 凭据与个人账号分离，其会话仅在当前登录会话内存中存在，不写入上述文件，不分享给其他账号。
- 网页导出的备份不包含账号文件。迁移账号和历史评价时，必须同时迁移 `database.json` 与 `accounts.json`，保留用户 ID；不能仅用同名账号重新注册来代替。
- 数据目录可通过 `HEXSCORE_DATA_DIR` 指定；端口可通过 `HEXSCORE_PORT` 指定，默认只监听 `127.0.0.1`。
- 在线页面在没有表单/弹窗操作时每 15 秒检查一次新数据；前台完成写入立即刷新。现在不同电脑未连接同一服务器，因此还没有跨电脑同步。

## 参考 HexBox 的自建采集结构

已改为「本站服务 → 持久查询队列 → 独立 worker → 国服 SGP」的主要方向。朋友只需本站账号，管理员维护采集节点，不要求每个朋友登录 WeGame。使用 `npm run worker` 启动独立进程；支持任务去重、租约超时重领、限流退避、令牌失效暂停、核对角色后绑定，以及重复采集保留评价。

**已完成一次真实取数验证：借助本机已登录游戏客户端，直接从腾讯 SGP 读到指定账号最近 20 场海克斯战绩。** 游戏名解析、正式适配器和标准化均通过，详见 [验证记录](docs/LIVE-VALIDATION.md)。用户服务器为 Linux；纯 Linux 获取与自动续期国服游戏令牌仍未解决，香港服务器尚未实测。worker 角色接入仍需已核实的大区和 PUUID；新增一次性验证脚本可借助本机客户端解析游戏名，但不是 Linux 独立认证方案。

Linux 部署、凭据格式、来源证据、验收和阻塞项见 [SGP 采集交接](docs/SGP-COLLECTOR.md)。这是按可观察线索借鉴的结构，不声称完整复刻 Hexdata 的私有后台。

## WeGame 候选适配器（备选）

最新 [Hexdata / HexBox 静态研究](docs/HEXDATA-RESEARCH.md) 发现其官方助手包包含 LCU / SGP 接口和管理员查询代理线索。网站后台的具体采集与认证续期仍未证实。**下面的 WeGame 实现是独立候选，不是已确认的 Hexdata 方案。**

采集器由 Node 服务独立运行，可部署到香港服务器，不需要玩家电脑持续开着游戏客户端，也不请求 Hexdata。主流程包括角色搜索、大区确认、战绩定时采集、去重、限流退避，以及登录过期/验证码暂停。默认只导入海克斯大乱斗，每轮每角色最多扫描最近 100 场。

**实现和合成测试已完成，真实 WeGame 登录与战绩查询仍待验证。**已实测无登录请求返回 `8000102`。当前需要管理员配置自己的 WeGame Cookie；暂不支持自动登录续期，过期后需在官网重新登录并替换凭据。

完整配置、接口依据、维护和服务器验收步骤见 [docs/COLLECTOR.md](docs/COLLECTOR.md)。

## Hexdata 兼容入口

网页当前使用的服务地址为 `https://box.hexdata.com.cn`：

- `POST /v1/auth/login`，请求 `{identifier,password}`，读取 `sessionToken`。
- `POST /v1/public/match-report`，请求 `{gameId,singlePageHistory:true}`，使用 Bearer 会话。
- 解析 `report.schemaVersion === "hexdata-public-match-report-v1"`、`resolvedGameId`、`regionKey`、`targetEstimate`、`recentMatches[].targetMatchSummary`。

这些字段来自 2026-11-30 网站前端资产的静态检查，不是已确认的第三方开放 API 合同。**尚未使用用户真实账号验证登录和真实战绩查询**；单元/接口测试使用受控响应，不能当作实网验证。接口变化、网站验证码、账号配额、限流等会在界面提示错误。没有绕过登录或限流，失败时保留现有战绩，绝不回退为演示数据。

海斗分原样展示来源返回值；自动表现分为本应用独立的娱乐评分，算法在 `public/scoring.js`，只用 KDA、胜负、时长，缺少完整 KDA 时不评分。它没有衡量伤害、承伤、控制和英雄职责，不应用于严肃实力排名。

英雄头像由 Riot Data Dragon 14.24.1 提供，已放入 public/assets，离线可显示。参考 https://developer.riotgames.com/docs/lol#data-dragon 。项目与 Riot Games、Hexdata、虎扑无隶属关系。

## 开发与验证

```powershell
npm test
```

测试采用临时独立数据目录，覆盖账号隔离、密码哈希、权限、重复评分、持久化、报告去重、错误恢复、上游会话隔离等。不会修改正常使用的数据。

源文件：`server.mjs` 处理 HTTP/API，`lib/auth.mjs` 处理账号，`lib/store.mjs` 处理持久化，`lib/domain.mjs` 处理数据关联；`lib/query-queue.mjs`、`worker.mjs`、`lib/providers/sgp.mjs` 为主要采集链路。WeGame 备选保留在 `lib/providers/wegame.mjs` 和 `lib/collector.mjs`，`public/` 是前端。

给后续部署 agent 的完整交接见 [DEPLOYMENT.md](DEPLOYMENT.md)。
