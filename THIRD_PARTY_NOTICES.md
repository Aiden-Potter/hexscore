# 第三方资源与来源

## Windows 上传助手运行时

上传助手单文件程序内置 Node.js 26.9.0 官方运行时，Node 及其依赖的许可证嵌入程序并随分发包提供为 `NODE-LICENSE.txt`。构建工具 esbuild 使用 MIT 许可，仅作为开发依赖，不要求使用者安装。Node 原始许可见 https://github.com/nodejs/node/blob/v26.9.0/LICENSE 。

## 游戏图标与文本

`public/assets/` 中的英雄、装备、召唤师技能和强化图标，以及 `public/game-catalog.json`、`lib/champions.json` 中的游戏名称、描述和目录数据，来自 Riot Games 的游戏资源 / Data Dragon / 本机游戏客户端。相关游戏美术、文本及商标属于其各自权利人，不由本项目以 MIT 许可证重新授权。

本项目为非官方社区工具，与 Riot Games、腾讯或 HexBox / Hexdata 没有隶属、赞助或官方授权服务关系。使用游戏资源请遵守 [Riot Games 社区作品政策](https://www.riotgames.com/en/legal) 及适用的游戏条款；MIT 代码许可不替代第三方资源许可。

对局锐评 is a fan project using assets owned by Riot Games. Riot Games does not endorse or sponsor this project.

## 本局评分与海斗分

`public/hexbox-score.js` 是本项目根据观察到的 HexBox 1.1.4 评分行为与静态分析证据编写的独立 JavaScript 实现；算法来源、版本范围和验证限制记录在 [评分研究](docs/HEXBOX-SCORING.md)。仓库不分发 HexBox 安装包、可执行文件、反编译文件或其官方源码，不代表获得 HexBox 官方授权。

海斗分来自用户已取得的 Hexdata 报告或已核验的查询结果，本项目只解析和缓存，不把它称为 Riot 官方分数。第三方服务的使用权限和额度由该服务决定；代码的 MIT 许可不授予访问其服务或数据的额外权限。
