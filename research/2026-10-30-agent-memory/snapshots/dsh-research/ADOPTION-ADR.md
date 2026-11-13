# ADR草案：DSH作为可替换的业务认知worker

状态为 Proposed，2026-10-30。本轮只准备研究，不授权生产接入、修改DayPage或运行模型。DSH指官方DeepSeek Harness，模型DeepSeek与harness的选择分别评估。

## 背景

Mori已有原记录版本、来源、Memory纠错、授权和同步设计。真正待选的是动态多步工具循环采用哪种宿主。DayPage现有DSH只是开发宿主。最新官方SDK提供独立进程驱动，但仍是预发布，默认coding能力与会话数据流不能直接进入私人日记业务。

## 建议决策

保留A作为可比较的基线，准备B的受限worker验证，当前不采用C。无论选择哪个，业务状态和权限均由Mori领域层负责。DSH可以产提案、检索与回答候选，不能成为原记录、Grant、用户确认和外部回执的唯一权威。

| 选择 | 适用点 | 实际代价 | 进入条件 |
|---|---|---|---|
| A 领域编排＋DeepSeek adapter | 固定编译流程、少量读工具 | 自己维护协议、工具回合和继续状态 | 来源/授权/恢复硬门槛与模型协议通过 |
| B 领域编排＋受限DSH worker | 动态多步查证、可复用工具循环 | preset与插件审计、IPC、进程隔离、停止和升级成本 | A/B同条件对照，B的业务收益可复现 |
| C 完整DSH业务内核 | 原型阶段快速获得coding工作台 | 多租户、长期状态、默认能力和隐私改造大 | 当前不满足Mori接入要求，不选 |

推荐不基于“新”“功能多”或coding排行榜。先证明具体业务有必要多步探索。简单日记保存不应进入任意Agent loop。

## 必须守住的边界

每个DSH worker只能处理一个租户和一个有界任务epoch。SDK、插件树、模型API family与patch hash固定。默认移除session-log-deepseek、telemetry、shell、任意文件、自动插件安装和未经授权MCP。凭据由网关注入或限定为专用provider route，不继承完整宿主环境。

所有可见来源和衍生上下文展开到source leaves，必须属于本次授权集合。工具参数中的owner不作为权限证据。结果发布时重新核对policy/source版本。业务的cancel/revoke先阻断broker资格和产物提交，再停止worker。外部已开始动作依回执对账，不能靠杀进程恢复原状。

Mori长期对话与DSH短任务session分开。provider continuation按协议完整保存到隔离敏感区，生命周期不超过其合法继续条件。更正或撤权使旧继续状态失效，新任务从有效来源重建。普通审计只保留结构决策、来源和回执，推理payload不成为事实Memory。

## 研究到试验

第一阶段只检查源码、schema和配置闭包，不运行harness或模型。第二阶段在隔离环境用虚构资料回放协议与worker故障，必须有新增执行授权。第三阶段才比较A/B的真实模型任务。所有安全/资料完整性硬门槛全过，再看成本、延迟、接入复杂度与质量收益。未测项不能算通过。

推广需要独立记录：固定DSH release与commit、插件/patch/SBOM、模型路由与API能力快照、复现实验、已知缺口和回退路径。升级触发完整payload diff与故障回归，不能无审查跟随上游。

## 回退与后果

B失败时由领域服务保留Run和回执，停止DSH执行路由，A可以从同一允许来源启动新attempt。不可将旧DSH日志直接当作可信Memory导回，也不能把不明副作用自动重放。

保留领域权威增加一层适配，却让harness、提供方和模型都可替换。B只有在确有动态认知收益时才值得这层运维成本。待验证的取消接口、敏感会话持久化和业务级幂等会决定它能否进入首发。

依据集中在REPORT.md、source/REPORT.md与protocol/REPORT.md，精确链接和固定commit在各sources.json。本ADR没有写入DayPage，也不改变已接受的ADR-0014。
