# 对局锐评部署文档

更新：2026-12-01 · 应用 0.2.0

成员在 Windows 游戏电脑读取本人参加的对局，多选上传；香港 Linux 服务器只运行共享网站并保存数据。**不配置游戏令牌、不启动 worker、不定时批量采集。**

源码与部署配置已准备，本机通过 49 项自动测试。公网 DNS、HTTPS、systemd 和远端上传尚待服务器联调。

## 准备与结构

需要服务器 IP、SSH 用户/端口及已有登录方式，域名与 DNS 管理权限。确认 80/443 的现有用途，复用现有反代，不覆盖其他站点。源码仓库 [Aiden-Potter/hexscore](https://github.com/Aiden-Potter/hexscore) 公开可读；运行数据不随源码发布。凭据不进入 Git。

环境为 Linux + systemd、Node.js >=22、Caddy、git、tar。无第三方 npm 依赖，无构建步骤。安装来源：[Node 官方下载](https://nodejs.org/en/download)、[Caddy 官方文档](https://caddyserver.com/docs/install)。

```text
浏览器 HTTPS → Caddy → 127.0.0.1:4878 Node
/opt/hexscore                    源码
/etc/hexscore/hexscore.env        参数
/var/lib/hexscore/database.json  对局、成员、评价、收藏
/var/lib/hexscore/accounts.json  账号身份、密码哈希
```

一套服务一个共享车队，只运行一个 Node 写入进程。不要只发布 public/，前端与 API 必须同域。

## 1. 首次安装源码

先检查现有目录和服务；以下命令用于首次部署，不应覆盖已有安装。

```bash
node --version
command -v node
command -v caddy
sudo ss -lntp
getent passwd hexscore || sudo useradd --system --home /var/lib/hexscore --shell /usr/sbin/nologin hexscore
sudo install -d -o hexscore -g hexscore -m 0700 /var/lib/hexscore
sudo install -d -o root -g root -m 0700 /etc/hexscore
sudo install -d -o root -g root -m 0755 /opt/hexscore
git clone https://github.com/Aiden-Potter/hexscore.git
cd hexscore
npm test
git rev-parse HEAD
git archive HEAD | sudo tar -x -C /opt/hexscore
```

Git 导出的源码不含本地 data/、日志和账号。图标、游戏目录、强化说明已经随代码提交，服务器不运行资源更新脚本。

## 2. 应用配置

```bash
sudo install -o root -g root -m 0600 deploy/hexscore.env.example /etc/hexscore/hexscore.env
sudoedit /etc/hexscore/hexscore.env
```

替换实际域名和随机邀请码（至少 16 字符）：

```dotenv
NODE_ENV=production
HEXSCORE_PORT=4878
HEXSCORE_DATA_DIR=/var/lib/hexscore
HEXSCORE_PUBLIC_ORIGIN=https://hex.example.com
HEXSCORE_INVITE_CODE=请替换为独立随机邀请码
HEXSCORE_SGP_INTERVAL_SECONDS=0
HEXSCORE_COLLECT_INTERVAL_SECONDS=0
```

PUBLIC_ORIGIN 必须为 HTTPS 根地址，无路径或查询参数。应用拒绝未替换的示例邀请码。不要设置游戏令牌、WeGame Cookie 或 SGP 节点密钥。

检查 deploy/hexscore.service 的 ExecStart；默认 /usr/bin/node，与 command -v node 不同时需修改。

```bash
sudo install -m 0644 deploy/hexscore.service /etc/systemd/system/hexscore.service
sudo systemctl daemon-reload
sudo systemctl enable --now hexscore
sudo systemctl status hexscore --no-pager
sudo journalctl -u hexscore -n 50 --no-pager
curl --fail -H 'Host: hex.example.com' http://127.0.0.1:4878/api/health
```

Host 替换为实际域名，预期返回 {"app":"hexscore-local","status":"ok"}。应用只监听回环，不对公网开放 4878。

## 3. HTTPS 与账号

域名 DNS 指向服务器，放行 Caddy 使用的 80/443。把 deploy/Caddyfile.example 的站点块加入现有配置，替换域名：

```caddyfile
hex.example.com {
    encode zstd gzip
    reverse_proxy 127.0.0.1:4878
}
```

保留原始 Host。DNS 和端口满足条件时 Caddy 按域名申请证书，见 [官方反代说明](https://caddyserver.com/docs/quick-starts/reverse-proxy)。

```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
curl --fail https://hex.example.com/api/health
```

用真实 HTTPS 地址注册登录，Secure Cookie 不能用 HTTP 地址完整验证。拥有者先使用邀请码注册第一个账号（管理员），再邀请成员注册。密码由账号拥有者设置。

## 4. 上传与验收

成员电脑运行同版本本地服务，保持英雄联盟登录。点击「上传我的对局」，多选场次，展开「上传到其他车队网站（可选）」，填写共享网站 HTTPS 根地址及网站个人账号。只传所选对局，游戏令牌留在本机。

用两个独立浏览器配置或设备验收：

- 访客只见演示；无邀请码不能注册；首账号 admin、后续 member。
- 普通成员能上传；同局多人重传只保留一局，原评价、收藏和首次上传人视角保持。
- 上传成功时统计已保存数据：同一大区同队满 3 场自动登记队友；同局重复只计一次，对手不算同队。已有登记成员及其评价保留。
- 白色十人详情、装备、海克斯说明、占比、团队图表正常；个人雷达叠加本队五人人均。
- 左侧收藏独立显示当前账号收藏，按时间正反排序；「我的车队」没有移除按钮。
- 两账号各投一次为两票，改分不增加票数，不能删除他人评价；刷新或前台轮询后同步。
- 重启后数据保留，内存会话失效，重新登录即可。
- 桌面和手机布局正常；窄屏表格内部横向滚动，整页不溢出。

公网部署、两台真实电脑远端上传和服务器恢复演练尚未执行。

## 5. 迁移、备份、恢复

若迁移现有本地账号和互评，暂停本地写入，通过授权的 SSH/SFTP 成对传输 database.json 和 accounts.json。不要传整个本地 data/，其中包含测试库、日志与临时文件。空站点不用传任何本地数据。

评价和收藏绑定账号 ID，重新注册同名账号不能代替原身份。网页备份不含账号哈希。远端已有数据时先备份双方再制定合并规则，不能直接覆盖。

迁移时停止远端服务，先备份现状再放入 /var/lib/hexscore；文件归属 hexscore、权限 0600，目录权限 0700，启动后验证。登记规则在下一次上传时更新，不在页面刷新时改写数据。

一致备份可短暂停服：

```bash
sudo install -d -m 0700 /var/backups/hexscore
sudo systemctl stop hexscore
# 使用唯一时间戳文件名，避免覆盖。tar 失败也必须执行下面的 start。
sudo tar -czf /var/backups/hexscore/hexscore-YYYYMMDD-HHMMSS.tar.gz -C /var/lib/hexscore .
sudo chmod 0600 /var/backups/hexscore/hexscore-YYYYMMDD-HHMMSS.tar.gz
sudo systemctl start hexscore
```

备份含账号哈希与私有对局，放在受限目录并另存副本，不放入 Git 或 public/。恢复前先停服、另备份当前数据，将候选归档解到临时目录检查后，再替换指定文件、修正权限、启动验证。

## 6. 更新、回滚与故障

后续更新先在克隆目录 git pull --ff-only，运行 npm test，记录旧提交并备份数据。停止服务后再更新源码，按 Git 差异处理已删除的旧文件，不覆盖持久数据目录。需要原子切换时，用每提交独立源码目录，修改服务 WorkingDirectory 和 ExecStart 后 daemon-reload、启动。

发布后验证 health、登录、详情、收藏和上传。回滚时停服并切回旧提交；涉及数据格式变化时先检查兼容性，不能只回滚代码就假设数据兼容。

- 502：检查 Node 路径、服务日志、端口及数据目录权限。
- Host/Origin 拒绝：检查域名、PUBLIC_ORIGIN 与反代 Host。
- 登录循环：使用 HTTPS，本地与远端账号独立，重启要重新登录。
- 客户端未发现：确认游戏登录，按 [上传文档](docs/CLIENT-UPLOAD.md) 设置目录。
- 组合榜为空：上传同队数据，满 3 场自动登记；调低组合最低场数查看小样本。

本版为一个共享车队、单进程文件存储，暂无邮件找回密码或账号禁用界面。本站表现分是独立复盘模型。

交接记录最终 HTTPS 地址、提交号、服务和数据路径、管理员建立情况、远端上传/双账号互评及备份恢复验收结果，未验收项明确列出。

### 评分与海斗分（2026-12-01）

本局评分为静态恢复的 HexBox 1.1.4 算法，0–100 分；详情显示字段覆盖率及分项。重新上传会补齐新版字段，旧记录缺字段时明确按可用权重归一。六维雷达仍为独立复盘维度。

海斗分保存在 data/database.json 的 haidouEstimates，随普通备份迁移，按大区+完整账号匹配，不含第三方登录凭据。已有 Hexdata 战绩报告导入时同步提取双方海斗分；官网查分结果也可由维护者核验后写入。官网当前限制脚本查分，并存在每日额度；本版本没有后台自动查分服务。网页显示已保存查询时间，缺失显示未获取。
