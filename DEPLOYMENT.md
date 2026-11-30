# 香港服务器网页部署交接

更新日期：2026-11-30。面向接手部署与联调的 agent。

## 目标与当前状态

用户最终选择**网页方向**，已确认使用香港 **Linux** 服务器；朋友从各自电脑或手机登录，同一个车队共享战绩、评分、评论。当前只完成本地开发，没有连接服务器、没有购买资源或部署公网。

主要采集方向为独立 SGP worker 与持久查询队列。先阅读 [SGP 采集部署交接](docs/SGP-COLLECTOR.md)：**本机借助游戏登录态的真实取数已通过；纯 Linux 获取和自动续期游戏令牌仍未解决，香港服务器尚未实测**。普通朋友无需 WeGame 登录；不要把部署网页成功误报为服务器持续采集成功。

已实现：静态前端 + Node HTTP 服务、独立个人账号、首个用户管理员、账号级投票唯一性、作者权限、服务器文件持久化、备份/恢复、导入/手动战绩、Hexdata 登录查询适配器、15 秒前台轮询、来源标记、移动布局。

公网配置已提供：`HEXSCORE_PUBLIC_ORIGIN`、强制邀请码、Secure 会话 Cookie、Host/Origin 检查、前后端同源。**公网 HTTPS / DNS / Linux systemd 与真实 Hexdata 登录尚未实网验收**，必须按下方清单验证。

建议第一阶段直接运行当前单进程 Node 服务，不必先引入 PocketBase / Supabase 或重写前端。对几位好友，单台服务器共享持久目录已经能同步所有数据。后续要多车队、多进程或频繁写入时，再迁移 SQLite/PostgreSQL 和实时推送。

## 接手前需要取得的信息

- 服务器 IP、SSH 用户/端口、获准的登录方式。不要在文档或源码内写密码、私钥。
- 系统/架构（本文示例假设 Ubuntu/Debian + systemd），可用 Node/Caddy 环境。
- 要使用的域名或子域名及 DNS 管理方式。
- 是否迁移当前本地车队、账号、评论；用户允许迁移的范围。
- 现有 80/443 端口和反向代理使用情况。复用现有代理、追加站点配置，不要覆盖其他服务。

源码仓库：[Aiden-Potter/hexscore](https://github.com/Aiden-Potter/hexscore)，私有仓库，部署 agent 或服务器需要获准的读取权限。使用只读部署密钥或其他现有授权方式，凭据不进入项目。

```bash
git clone https://github.com/Aiden-Potter/hexscore.git
cd hexscore
```

## 部署结构

```text
浏览器 https://hex.example.com
        │ HTTPS（Caddy）
        ▼
127.0.0.1:4878（Node 单进程）
        │
        ├─ /var/lib/hexscore/database.json
        ├─ /var/lib/hexscore/accounts.json
        └─ /var/lib/hexscore/queries.json ← 独立 worker 领取任务与提交结果
```

前端与 API 同域；不要仅把 public/ 上传为静态站点。不要把 data/ 放入 Web 根目录。Node 保持监听回环地址，公网只通过反向代理访问。

## 1. 检查运行环境

```bash
uname -a
node --version
command -v node
command -v caddy
sudo ss -lntp
```

Node 必须 >=22，部署时采用仍受支持的 LTS 补丁版本。项目没有外部 npm 依赖，不需要 npm install。Node 路径若不是 `/usr/bin/node`，需要调整下方 systemd unit。

Node 安装来源：https://nodejs.org/en/download 。Caddy 安装来源：https://caddyserver.com/docs/install 。不要盲目执行第三方安装脚本；先确认服务器已有环境。

## 2. 建立服务目录并上传源码

以下命令适用于首次安装，先检查用户和目录是否已经存在：

```bash
sudo useradd --system --home /var/lib/hexscore --shell /usr/sbin/nologin hexscore
sudo install -d -o root -g root -m 0755 /opt/hexscore
sudo install -d -o hexscore -g hexscore -m 0700 /var/lib/hexscore
sudo install -d -o root -g root -m 0700 /etc/hexscore
```

上传 `package.json`、`server.mjs`、`lib/`、`public/`、`test/` 和文档到 `/opt/hexscore/`。初次上传源码不要夹带测试账号、日志、data/；如果明确需要迁移数据，按照第 7 节单独做。

```bash
cd /opt/hexscore
npm test
```

## 3. 设置运行参数

创建 `/etc/hexscore/hexscore.env`，内容以 `deploy/hexscore.env.example` 为基础：

```dotenv
NODE_ENV=production
HEXSCORE_PORT=4878
HEXSCORE_DATA_DIR=/var/lib/hexscore
HEXSCORE_PUBLIC_ORIGIN=https://hex.example.com
HEXSCORE_INVITE_CODE=REPLACE_WITH_A_RANDOM_SECRET_AT_LEAST_16_CHARS
```

把域名替换为真实 HTTPS 根地址，不加路径。邀请码至少 16 位，建议生成 32 字节随机值；真实邀请码只写入权限 0600 的配置，不写入 Git、聊天输出或日志。

```bash
sudo chmod 0600 /etc/hexscore/hexscore.env
sudo chown root:root /etc/hexscore/hexscore.env
```

设置 public origin 但没设置足够长邀请码时，应用会拒绝启动。用户注册需要输入邀请码；先由拥有者注册第一个管理员账号，再把邀请码交给朋友。不要让 agent 创建生产管理员账号或替用户选择密码。

## 4. 用 systemd 运行

把 `deploy/hexscore.service` 安装为 `/etc/systemd/system/hexscore.service`。确认 Node 路径、源码路径和数据路径正确。

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now hexscore
sudo systemctl status hexscore --no-pager
curl --fail http://127.0.0.1:4878/api/health
```

健康检查预期：`{"app":"hexscore-local","status":"ok"}`。日志：

```bash
sudo journalctl -u hexscore -n 80 --no-pager
```

只运行一个实例。禁止 PM2 cluster、多 worker 或多个容器同时写此目录，进程内写入队列不能协调多个进程。

## 5. 配置域名与 HTTPS

把域名 A 记录指向香港服务器 IP；若添加 AAAA，先确认 IPv6 可以到达本机。开放必要的 80/443 入站，保持 Node 4878 不对公网开放。启用 SGP 时需要出站到固定的国服 SGP 主机 TCP 21019；Hexdata/WeGame 备选需要 HTTPS 443 出站。不要覆盖服务器已有防火墙规则或现有站点。

在现有 Caddyfile 中追加（或根据现有反代做等价配置）：

```caddyfile
hex.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4878
}
```

Caddy 保留原始 Host，应用必须看到与 `HEXSCORE_PUBLIC_ORIGIN` 对应的域名。不要强行把上游 Host 改成不匹配的地址。Caddy 在域名 DNS 和端口正确时自动申请 HTTPS 证书，见官方文档：https://caddyserver.com/docs/quick-starts/reverse-proxy 。

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl --fail https://hex.example.com/api/health
```

通过真实 HTTPS 域名注册和登录。公网模式 Cookie 有 Secure 标记，直接打开 HTTP 回环端口不能用来完整测试浏览器登录。

## 6. 双人端到端联调

在两个独立浏览器配置或设备上分别操作，不能用同一浏览器两个普通标签模拟不同身份（它们共享 Cookie）。测试用账号由用户确认用途，不混用真实管理员身份制造评价。

1. 访客只能看到演示数据，不能读取真实车队或发表评分。
2. 无邀请码/错误邀请码不能注册；拥有者首个账号为 admin，第二个为 member。
3. A 登录，看到 `示例玩家#10001`，可添加队友、录入一局、生成评分卡。
4. B 登录，前台页面 15 秒内或手动刷新后看到 A 录入的真实对局。
5. A 打 8 分，B 打 6 分，显示 2 人评分、均值 7.0。关闭弹窗并等待轮询或刷新查看对端变化。
6. A 改为 10 分：仍为 2 人评分、均值 8.0，A 的评论更新，不新增第三票。
7. B 不能删除 A 的评价，不能删除队友、导出/恢复管理员备份；不能通过请求参数伪造作者 ID。
8. A 改昵称，原评分仍归属原账号，不多算票；退出后不能继续写入。
9. 重启服务：账号、评分、评论保留；内存会话失效，需要重新登录。数据目录没有被发布覆盖。
10. 检查浏览器 Cookie 为 HttpOnly、SameSite=Strict、Secure；其他 Origin 的写入被拒绝。
11. 测试电脑和手机上的导航、评分弹窗、筛选、备份/恢复、PNG 导出。
12. 按 SGP 交接文档验证独立 worker、角色确认、真实对局及令牌失效/续期。若登录问题尚未解决，明确标记“网站已部署，真实采集未接通”。Hexdata 兼容入口仅在用户选择它时单独验收，不作为主要方案。

## 7. 迁移、备份、恢复

必须一起备份 `database.json` 和 `accounts.json`。网页导出的车队 JSON **不包含账号哈希**，只能恢复业务记录，不能独立恢复账号归属。账户文件很敏感，只经获准渠道传输，严禁进入 public/ 或 Git。

启用 SGP 时同时保存 `queries.json`，启用 WeGame 时保存 `collector.json`。备份、恢复及发布时，若已安装独立 worker，应先停止 `hexscore-worker`，网页恢复后再启动它；上游凭据和节点密钥另行安全保管。含 SGP 战绩的数据不能直接交给不支持 SGP 的旧版本，具体回滚要求见 SGP 交接文档。

首次迁移：暂停本地写入并关闭本地 Node，成对复制这两个文件到服务器数据目录；权限设为服务用户可读写（目录0700，文件0600）。如果本地还没注册，accounts.json 可能不存在，服务器首次注册时创建。

不要将双方已经有数据的目录直接互相覆盖；这种情况先备份双方，按 ID 合并并检查账号名冲突。为避免把评价归给错误账号，不能把相同昵称视为同一个人。

最简单的一致备份方式（适用于此小群体，期间有短暂停服）：

```bash
sudo install -d -m 0700 /var/backups/hexscore
sudo systemctl stop hexscore
sudo tar -czf /var/backups/hexscore/hexscore-YYYYMMDD-HHMMSS.tar.gz -C /var/lib/hexscore .
sudo chmod 0600 /var/backups/hexscore/hexscore-YYYYMMDD-HHMMSS.tar.gz
sudo systemctl start hexscore
```

实际执行时使用唯一时间戳，确保不覆盖旧备份。自动化任务要保证失败路径也重启服务，并将加密副本保存到用户指定的异地位置。密钥和备份分开保存。

恢复：先停服并另外备份当前目录，把候选归档解压到临时目录，检查文件路径、格式和数量后再替换指定数据文件，修正所有者，再启动并检查账号与评分。不要直接解压不可信归档覆盖系统路径。

## 8. 发布与回滚

- 发布前备份数据；在新版本目录运行 `npm test`，再停止服务切换代码。
- `/var/lib/hexscore` 固定保留，不放在新旧源码替换范围中。
- 启动后检查 health、登录和单局评分；失败则停服、切回上一份代码再启动。
- 本版没有数据库版本升级工具。后续改结构必须提供可回滚迁移，不能仅回滚代码猜测旧数据兼容。

## 已知边界与后续工作

- 一套服务目前只有一个共享车队；账号只分 admin/member，没有多车队隔离。
- 没有邮件验证、找回密码、改密码、账号禁用/删除界面。若要长期公网使用，后续 agent 应补齐这些账号管理能力。
- 登录失败限制按连接 IP 15 次/分钟。通过本机反代后可能共享这个桶，少量朋友通常可接受；需要优化时仅信任指定反代的转发信息，不要无条件信任任意 X-Forwarded-For。
- 轮询只在页面可见且未操作输入/弹窗时进行；不是即时聊天室。后续可加入 SSE/WebSocket。
- 密码用随机盐 scrypt 哈希；会话与 Hexdata token 在内存，服务重启会清空。不要为“免登录”把 Hexdata 密码或 token 塞进业务数据库。
- Hexdata 上游适配仅依据已观察到的网站请求代码，未使用真实账号跑通。免费额度、验证码、接口变化都必须真实验证；不绕过访问限制，不把失败伪装成成功。失败保留原有数据。
- 默认模型只是娱乐评分 kda-v1；海斗分和自动表现分、朋友评分始终分开。
- SGP 队列可由 `HEXSCORE_SGP_INTERVAL_SECONDS` 定时提交任务，worker 独立执行；首次联调用 0（手动），实测后再用 900 秒。凭据失效会暂停，需要管理员处理。WeGame 备选有自己的调度，避免两路同时采集同一批历史产生不同来源的重复卡片。

## 交付验收格式

接手 agent 应汇报：最终 HTTPS 地址、运行版本、服务名和数据路径、管理员是否由用户建立、两账号评分/评论同步结果、真实 SGP 查询与持续授权是否分别验证、备份与恢复验证结果，以及仍未完成的条目。不得把“本地测试通过”写成“香港服务器部署通过”。
# 自建采集补充

先阅读 [Hexdata / HexBox 研究](docs/HEXDATA-RESEARCH.md)，再按 [SGP 独立采集交接](docs/SGP-COLLECTOR.md) 配置节点。新增 `data/queries.json` 随数据目录备份，节点密钥和上游令牌单独配置。WeGame 仅为备选，见 [旧采集文档](docs/COLLECTOR.md)。不要把 WeGame 当成已确认的 Hexdata 方案，不自动要求用户为它登录。
