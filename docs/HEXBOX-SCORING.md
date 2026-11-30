# HexBox 1.1.4 评分观察

本次只做静态检查，没有运行安装器。原生 `record-8.exe` SHA256：`dad9468457e9a190cdc22f44e2c985e0ed9a28ca9fab1cbdd0a3e27ad5359abc`。

- `crates\shared-types\src\hex_score.rs` 位于字节偏移 50297925；邻接维度字符串位于 50297802：`kill_participation`、`damage`、`gold`、`push`、`pressure`、`control_duration`、`utility`、`death_time`。
- 同一制品包含伤害、承伤、减伤、对队友治疗/护盾、控制、阵亡时长、推塔及 `team_total_*`、`v3_available_fields` 等字段。
- [HexBox 官方介绍](https://hexdata.com.cn/hexbox) 和官网前端区分单局 `matchHexScore` 与匹配水平「海斗分」。[匹配位置研究](https://hexdata.com.cn/articles/matchmaking-position) 的谱方法不属于单局表现公式。
- 强化推荐的 `base_hex_score` / `context_hex_score` 是另一个推荐系统。

可验证结论仅是制品含有本地评分模块路径和多维数据线索。REA 反编译提供器未配置，本次无法恢复函数级权重和归一化实现。维度字符串不证明实际运行时如何使用各项。本项目 impact-v2 是独立可解释模型，不宣称兼容或复刻原算法。
