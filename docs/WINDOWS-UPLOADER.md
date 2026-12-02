# Windows 上传助手

队友只需 `Hexscore-Uploader-win-x64.exe`，无需安装 Node、克隆仓库或注册本地账号。程序内置运行环境和上传页面，默认连接 `https://hex.67721342.xyz`。

## 使用

1. 在 Windows 10/11 x64 游戏电脑上打开并登录英雄联盟客户端。
2. 双击 exe，默认浏览器自动打开上传页面。控制台窗口需保持打开。
3. 点击「读取对局」，选择最近 20 场中的海克斯大乱斗。
4. 输入**网站账号和密码**并上传。没有网站账号时先去网站注册；助手没有本地注册步骤。
5. 上传完成后可打开网站查看、评分；点击「退出助手」或关闭控制台结束程序。

这不是自动后台同步程序：双击后仍需选择对局、输入网站账号并确认上传。助手不保存密码，每次上传后清空密码输入框。游戏客户端令牌只在本机内存使用，不随战绩发往车队网站。战绩预览保留 10 分钟；失败可重试，网站按大区及对局 ID 合并，保留评价和收藏。

无法自动识别游戏目录时，展开「无法找到客户端？」填写 `LeagueClientUx.exe` 所在目录。程序只读取本人参加的对局，不要求 Riot 游戏密码。首次启动无需管理员权限。当前构建没有代码签名，Windows 可能显示未知发布者提示。

## 开发与打包

普通网站仍可直接 `npm start`，无需安装第三方运行依赖。构建 exe 的维护者需使用 **Node 26.9.0 官方发行版**（某些 Homebrew 构建禁用 SEA），构建机与打包运行时必须同版本。

```sh
npm ci
npm test
npm run uploader
npm run build:uploader
```

产物位于 `dist/Hexscore-Uploader-win-x64.exe`，同时生成 SHA-256 校验文件和使用说明。构建脚本从 Node 官方站点下载 Windows x64 运行时并核对官方校验和，使用 esbuild 合并代码，再用 Node SEA 嵌入页面、英雄名称和许可文件。运行时不依赖项目目录、Node 安装或外部 npm 包。`dist/` 和 `.build/` 不提交 Git。

```powershell
.\dist\Hexscore-Uploader-win-x64.exe --self-test
```

`--self-test` 验证内置资源和本机接口，不启动浏览器，不接触游戏或上传真实数据。`.github/workflows/windows-uploader.yml` 在 Windows 构建并从 PATH 移除 Node 后运行该检查，产物可从 Actions 下载。真实游戏客户端读取、浏览器唤起和公网上传仍需 Windows 实机验收。Mac/Linux 可用 `npm run build:uploader -- --native` 生成当前平台的打包验证程序；这些平台不能读取 Windows 游戏客户端。

网站地址在 `uploader/server.mjs` 固定，页面链接在 `uploader/ui.html`，更换域名需一起修改并重新打包。上传复用现有 `/api/state`、`/api/auth/login`、`/api/client-upload`、`/api/auth/logout`，已支持这些接口的网站无需为助手另加接口。

## 本机接口

上传助手绑定 `127.0.0.1` 随机端口，使用每次启动生成的临时访问密钥替代本地账号。密钥通过浏览器 URL fragment 交接后从地址栏移除，只保留于当前标签页 sessionStorage；跨站 Origin、错误 Host 和缺失密钥的 API 请求被拒绝。页面不加载第三方脚本。关闭页面后 30 分钟无活动自动退出，页面保持打开时维持连接。

程序不生成账号库、战绩数据库、密码配置或客户端凭据文件。重新启动需要重新读取对局和输入网站密码。
