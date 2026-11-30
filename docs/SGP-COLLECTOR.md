# SGP 独立采集：Linux 部署与联调交接

更新：2026-11-30。用户已确认香港服务器为 **Linux**，要求服务器独立采集，不能默认改成朋友电脑常开。

## 当前结论

采用“本站账号与评价服务 → 自己的查询队列 → 独立 worker → 国服 SGP”的结构。普通朋友只登录本站，不要求每人登录 WeGame，也不依赖 Hexdata 的查询服务。源码由我们维护。

**本机真实取数已通过，Linux 独立持续采集尚未通过。** 2026-11-30 使用本机已登录游戏客户端的授权，直接读取指定账号在 HN1 的最近 20 场海克斯战绩；游戏名解析、角色 PUUID、正式适配器及标准化均验证成功，见 [真实验证记录](LIVE-VALIDATION.md)。两种令牌声明有效期均为 600 秒。香港网络、跨区授权和持续续期尚未实测。**纯 Linux 获取并自动续期游戏登录令牌的办法仍未解决**；节点在线不代表完成这项要求。

本实现不强行引入 Windows 节点。如果后续实证必须靠 Windows 游戏客户端维持授权，需要明确告知用户这个额外条件，再决定是否接受；不要暗自把用户个人电脑当成基础设施。

## 参考依据与边界

- [HexBox 官方说明](https://hexdata.com.cn/hexbox)：选人、战绩来自游戏客户端提供给本机的接口。
- [本仓库静态研究](HEXDATA-RESEARCH.md)：官方包包含 SGP 国服路由、令牌接口、`admin_player_query_agent_enabled`、`/v1/player-queries/poll`。据此借鉴任务代理结构；**没有确认其线上服务器实现**。
- 协议交叉核对使用 LeagueAkari 源码提交 `262968dd8de7b86f9d29fc2d0d84786a0ddc12fd`：
  - [战绩查询](https://github.com/LeagueAkari/LeagueAkari/blob/262968dd8de7b86f9d29fc2d0d84786a0ddc12fd/src/shared/http-api-axios-helper/sgp/match-history-query.ts)：按 PUUID 分页查询 SUMMARY。
  - [角色资料](https://github.com/LeagueAkari/LeagueAkari/blob/262968dd8de7b86f9d29fc2d0d84786a0ddc12fd/src/shared/http-api-axios-helper/sgp/summoner-ledge.ts)：按 PUUID 查询角色。
  - [令牌选择](https://github.com/LeagueAkari/LeagueAkari/blob/262968dd8de7b86f9d29fc2d0d84786a0ddc12fd/src/main/shards/sgp/http-client-controller.ts)：战绩用 entitlements 中的 `accessToken`，角色资料用 League session token。
  - [公开的 HN10 样本结构](https://github.com/LeagueAkari/LeagueAkari/blob/262968dd8de7b86f9d29fc2d0d84786a0ddc12fd/src/shared/test-fixtures/api/snapshots/2026-05-16-tencent-hn10/sgp/match-history-query/q_2400.json)：`games[].metadata` 和 `games[].json`；本项目测试自行构造数据，没有复制真实玩家样本。

以上是接口事实参考，本项目自行实现适配器。HexBox 出现的其他认证头不代表每个请求都需要；本版没有猜测额外头。Riot 的 [League Client API 说明](https://developer.riotgames.com/docs/lol#league-client-api) 也说明本机接口没有稳定支持保证。

## 结构与数据

```text
朋友浏览器 → HTTPS / 个人账号 → server.mjs（Linux）
                                 ├─ database.json：车队、战绩、评价
                                 ├─ accounts.json：账号与密码哈希
                                 └─ queries.json：持久队列、租约、暂停与冷却
                                      ↑ 领取任务 / 提交结果（独立节点密钥）
                                  worker.mjs（Linux）
                                      ↓ 只访问代码中固定的国服 SGP 主机
                                  腾讯数据源
```

worker 不直接写业务数据库。服务端复查任务租约、角色归属、大区、对局 ID 和每个目标统计字段，再原子写入。相同玩家与对局重复提交会更新战绩，保留评分与评论。不计算或伪造 Hexdata 海斗分。

初版适合一个小车队：单个网页进程、一个活动 worker、一个写入目录。多 worker 领取时也只放行一个在途任务；不要用 PM2 cluster 或多个网页实例共享这些 JSON 文件。

- 每次最多扫描最近 100 场（5 页 × 20），只导入 queueId=2400。不是完整历史回填。
- 每个角色每种任务只排一个未完成任务；每次任务租约 180 秒，超时重领，最多 3 次。
- 网络失败退避重试，429 遵守 Retry-After；登录失效、拒绝访问、协议异常暂停整个队列，管理员处理后恢复。
- 页面状态区分节点在线与数据源登录。每次请求重读凭据文件，替换文件后恢复即可。
- 原始战绩在 worker 内校验后只提交目标玩家必要字段，其他玩家资料不保存。凭据、上游错误原文不写入页面、任务记录或日志。

## 本地运行

网页仍使用 `npm start`。采集进程独立使用 `npm run worker`。Node >=22，无第三方依赖。

网页服务需要：

```text
HEXSCORE_NODE_KEY_FILE=<节点密钥绝对路径>
HEXSCORE_SGP_INTERVAL_SECONDS=0
```

worker 需要：

```text
HEXSCORE_SERVER_URL=http://127.0.0.1:4878
HEXSCORE_NODE_KEY_FILE=<同一个节点密钥绝对路径>
HEXSCORE_SGP_CREDENTIAL_FILE=<管理员提供的 SGP 凭据 JSON 绝对路径>
HEXSCORE_WORKER_ID=hk-linux-1
```

节点密钥为随机 32 字节的 hex 文本（64 字符），与 QQ 密码、本站密码、游戏令牌均不同。仅保存在服务器文件，不粘贴到聊天、网页或 Git。异机 worker 仅允许 HTTPS；同机可通过回环 HTTP。

SGP 凭据格式见 [模板](../deploy/sgp-credentials.example.json)。每个已验证大区配置各自令牌，不能先假设一个大区的令牌适用于所有区。业务服务器不读取这个文件，只有 worker 使用。

**模板不是可用凭据，也没有自动登录命令。** 后续 agent 必须先验证一个用户授权的获取途径，确认令牌种类和适用范围，再由管理员在目标机器安全落盘。不要要求朋友交出 QQ 密码或把 Cookie/token 发到聊天里。没有有效令牌时先部署评分网站，保留手动录入，不得声称真实采集已完成。

## Linux / systemd

先按 [DEPLOYMENT.md](../DEPLOYMENT.md) 完成网页服务和个人账号。下面步骤在已确认的服务器上执行；本轮尚未连接用户服务器。

1. 复用 `/opt/hexscore` 源码和 `/var/lib/hexscore` 网页数据目录。
2. 首次部署时建立 `hexscore-worker` 系统用户与同名组，将其加入 `hexscore` 组以读取共享节点密钥；不要重复创建已有用户。
3. `/etc/hexscore` 用 `root:hexscore`、0750。节点密钥文件用 `root:hexscore`、0640。SGP 凭据文件用 `root:hexscore-worker`、0640，因此网页服务账号没有读取权限。
4. 将 [worker.env 模板](../deploy/worker.env.example) 复制到 `/etc/hexscore/worker.env`，填写文件路径；权限 `root:hexscore-worker`、0640。修改网页 `/etc/hexscore/hexscore.env` 添加 `HEXSCORE_NODE_KEY_FILE=/etc/hexscore/node.key`，联调先用 `HEXSCORE_SGP_INTERVAL_SECONDS=0`。
5. 新建密钥时可运行以下命令，**先确认文件不存在**，不能重置正在使用的密钥：

```bash
sudo node -e 'require("node:fs").writeFileSync("/etc/hexscore/node.key",require("node:crypto").randomBytes(32).toString("hex"),{flag:"wx",mode:0o600})'
sudo chown root:hexscore /etc/hexscore/node.key
sudo chmod 0640 /etc/hexscore/node.key
```

6. 安装 [hexscore-worker.service](../deploy/hexscore-worker.service) 到 `/etc/systemd/system/`。核实 Node 绝对路径、账号与源码路径。只在有效凭据已配置后启动：

```bash
sudo systemctl daemon-reload
sudo systemctl restart hexscore
sudo systemctl enable --now hexscore-worker
sudo systemctl status hexscore-worker --no-pager
sudo journalctl -u hexscore-worker -n 50 --no-pager
```

允许出站到代码所列 `*.lol.qq.com:21019`，保持 TLS 证书验证，不全局禁用 TLS。节点只主动出站/回环连接，不需要新开公网入站端口。网页仍只通过 HTTPS 反向代理。

## 绑定与首次验证

1. Linux worker 尚未接通按“游戏名#标签”独立解析 PUUID。一次性 `scripts/probe-sgp.mjs` 已实测能借助本机登录的 Riot Client 解析，见真实验证记录；部署 worker 仍需管理员提供已核实的大区代码与 PUUID，这不是 QQ 号或游戏名。
2. 网页“战绩数据源 → 配置角色”提交核对任务；worker 查询 SGP 角色资料。
3. 刷新状态，核对大区、PUUID 与游戏名解析结果；确认归属后才绑定。实测 SGP 的旧 name 可能为空，页面会明确标记，没有替换为用户填入的名字。返回旧显示名也不能仅凭相似昵称认定身份。
4. 点击“查询全队战绩”。拿一局已知真实比赛核对模式、时间、英雄、KDA、胜负、玩家归属。失败时保留原数据。
5. 测试两账号评价、重复采集、节点重启、令牌失效/人工更新、限流冷却、备份恢复。先测手动，再设自动周期 900 秒，最小 300 秒。
6. 验证授权续期后再报告“服务器持续采集已验收”。一次令牌文件查询成功，只能报告“一次查询成功”。

## 交接仍需解决的事项

- 在 **纯 Linux、不依赖朋友电脑** 的条件下，取得并持续续期国服游戏登录令牌；记录实测寿命、失败行为及维护方式。当前最大阻塞项。
- 将已在本机客户端验证过的游戏名解析方式与 Linux 独立授权衔接；避免猜测老大区到 SGP 分片的映射。
- 香港服务器到各分片的连通性、证书、接口授权与跨区行为。
- 不要求任何第三方提供其私有后台权限，也不访问 Hexdata 管理接口。只借鉴结构。

## 运维与回滚

备份时停止网页与 worker，保存同一时点 `database.json`、`accounts.json`、`queries.json`；若启用 WeGame 还需 `collector.json`。节点密钥与上游凭据单独安全保管，网页导出不包含这些文件。恢复业务备份后先暂停采集，核对绑定；正在处理的旧任务在租约过期后会重领，删除/变化的队友会被拒绝导入。

若回滚到不认识 `sgp` 字段的旧代码，必须配套恢复升级前的数据快照，不能直接用旧版本打开含 SGP 战绩的数据库。恢复整个快照会失去之后的新评价，需先保存当前副本并让管理员确定迁移范围。

测试命令 `npm test`；测试是独立临时目录与合成数据，不触碰正式车队数据。本地测试不能代替上述实网验收。
