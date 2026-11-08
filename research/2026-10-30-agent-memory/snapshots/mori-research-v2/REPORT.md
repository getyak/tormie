# Mori：日记产品研究与架构修订

建议保留“轻量扔入、原话在前、同一段长期对话”的主线，把下一轮投入放在纠错、找回、资料范围和退出恢复。最值得吸收的设计并不要求首页增加更多 AI。采集可以安静完成，理解要能检查，行动要有具体结果。

本轮已完成资料研究、独立 review 和 v2 设计修订。原方案中 9 项 P1 设计阻塞项、1 项 P2 缺项已有明确的修订机制与后续验收条件。这不等于应用已修复。没有修改 DayPage、迁移数据库或上线服务。不能据此宣布产品已经 95 分或通过多端验收。

## 先看成果

| 需要了解什么 | 对应文件 |
|---|---|
| 每款产品怎样做、取舍与证据 | [传统/轻量14款](research/traditional/REPORT.md)、[AI与Memory8款](research/ai/REPORT.md)、[编辑/陪伴/开源11项补充](research/ADJACENT.md) |
| 按 Notion 原顺序看44项，了解本轮深度 | [参照地图](research/REFERENCE-MAP.md)、[覆盖清单](coverage.json) |
| 上轮设计哪里不够严密 | [独立审查](review/REVIEW.md)、[逐项发现](review/findings.json) |
| 新版数据库、Memory、Agent与同步 | [架构v2](ARCHITECTURE-v2.md)、[数据结构](schema-v2.json)、[接口契约](contracts-v2.json) |
| 缓存键、权限、失效与离线副本 | [缓存方案](CACHE-SPEC.md) |
| 修订的可验证程度 | [设计探针](model-checks.json)、[质量门槛](QUALITY-GATES.json)、[交接](HANDOFF.json) |

## 研究覆盖与证据边界

以用户提供的 [Notion 研究入口](https://app.notion.com/p/3fea444a6c0081848f23f36dc64df27e) 为线索，取得44篇子页面，按问题抽读，不把历史社媒与配图都称为本轮已读。另补9项代表产品，共53项参照。33款进行了当前官方材料定向核对，其中16款深读、17款补充比较。没有声称覆盖全球所有日记 App。完整来源登记96个不同网址，其中8个为Notion子页、88个为官方产品或技术资料。

没有登录第三方、购买订阅、使用他人的私人日记，也没有跑相同任务的跨产品对照实验。官方承诺、公开工程实现、历史研究与本报告建议分开标记。页面能访问不证明功能在所有地区、平台和账号都已开放。内部数据库或模型没有公开，就保留未知。

| 日记类型 | 代表参照 | 对Mori最有用的问题 |
|---|---|---|
| 自由时间流与快速捕捉 | Strflow、flomo、Drafts、Twos、Memos | 保存能否不等分析、不先分类？ |
| 多媒体生活档案 | Day One、Apple Journal、Journey、Diarium | 原件、候选素材与已纳入记录如何区分？ |
| 情绪与引导反思 | Daylio、Grid Diary、stoic、Rosebud、Reflection | 什么时候给问题，怎样避免过度解释？ |
| 语音与对话记录 | Voicenotes、Granola、Reflection | 原音频、转写、多人归属与成稿如何分别纠错？ |
| 本地知识与可迁移资料 | Bear、Obsidian、Reflect Open、Joplin | 索引可重建后，原文、版本和密钥怎样保住？ |
| 长期Memory与伙伴 | Mem、Nomi、Tolan、Meta Muse | 用户怎么知道它记住了什么、哪些还能用？ |
| 私密锁定与退出恢复 | Penzu、Dot及停运案例 | 同步出错或服务消失后还能带走什么？ |

这些类型可以重叠。没有把会记事的个人 Agent 全部当成日记 App，也没有把日记里的一个聊天入口当成自主执行系统。

## 具体吸收什么

**让保存先完成。** Strflow 和 Drafts 的输入主线说明，随手记录可以先成为完整对象，再决定如何处理。Mori 的保存成功由本地持久化驱动，转写、OCR和Memory各自排队。模型额度耗尽，原话仍能保存和导出。不是用一个常亮“已同步”同时代表原件备份、另一端下载与理解完成。[Drafts同步机制](https://docs.getdrafts.com/docs/settings/sync)

**让理解有中间层。** flomo 当前记忆档案展示碎片与稳定/动态理解，还提供同题有无Memory的对照。Mori 据此把“从哪句话提取了什么”变成可检查对象，但不照搬自动性格画像或固定记录数量门槛。来源更正后，旧理解立即退出默认检索，再后台重编。[flomo记忆档案](https://help.flomoapp.com/ai/memory.html)

**把说话方式与生活事实分开。** Rosebud 的偏好说明区分普遍反馈与一次请求。Mori 新增有范围和期限的 response_preference。“这次短一点”只影响本次，不能变成永久人格设定。精确日期的问题先按日期查询，不能用语义相似假装找到原话。[偏好机制](https://help.rosebud.app/ai-analysis/learned-preferences)

**把范围做成服务端对象。** Reflect Open 的当前源权限检查值得借鉴，但其私密标记不能概括所有语音出站。Heptabase也明确检索开关不是权限总闸。Mori 的本次资料集合要可查看，派生摘要必须展开原始来源，不能借缓存或旧对话绕过授权。[Reflect Open隐私技术文](https://raw.githubusercontent.com/team-reflect/reflect-open/master/docs/privacy.md)、[Heptabase范围说明](https://support.heptabase.com/en/articles/13009956-what-space-content-can-the-ai-agent-access)

**行动前给人看成品。** Granola 的可编辑草稿与发送/建日历动作分开。Craft 则将内部编辑整组撤销。Mori 的内部整理有版本和operation group，外部执行绑定确切参数、目标账号与期限。未知结果显示待对账，不能为了聊天顺畅说“已完成”。[Granola工作流](https://docs.granola.ai/help-center/getting-more-from-your-notes/workflows-in-chat)、[Craft编辑](https://support.craft.do/en/ai-assistant/editing)

**导出保留真实文件。** 可读Markdown、完整恢复包、未同步救援包是三种出口。Twos明确照片URL不等于包含照片。Diarium也区分易读导出和可恢复备份。Mori 导出从原资料账本枚举，不要求摘要已生成。解压后能读不够，还要在隔离环境恢复并核对引用与附件hash。[Twos导出](https://twosapp.com/docs/account/export)、[Diarium帮助](https://diariumapp.com/help)

## 对现有画面的审查与修订

本轮实看了上轮Web桌面截图与iOS v7首页截图，只作静态审查，没有重新操作样机。Web相邻双区适合原话与讨论对照。iOS中央语音入口清楚。需要改的是信息归属与反馈密度，而非重新增加颜色和类型标签。

iOS截图里几乎每条记录下都有一行“m”的解释，容易让首页从原话时间流变成持续点评。建议默认收起这些解释，只有用户请求、已接受跟进或确有新关联时给一个轻入口。展开后说明依据。媒体卡保留原件和播放状态，缩略图只是代理，不能暗示完整视频已下载。右侧IM回应由服务端语义segment事件驱动，不用句号定时拆泡，避免拆坏数字、引文和不完整输出。

Web顶部的“仅本机保存”可以概括模式，逐条卡片只在待同步、失败或媒体未完成时展开状态，减少重复灰字。点击记录仍只附引用草稿，不自动发消息。伙伴输入旁显示本次资料范围。Memory卡默认用“原话支持／AI推测／你已确认”解释依据，置信度小数放诊断层，避免让数字制造确定感。

这次已优化的是交互规格与底层契约，没有改写上轮HTML或Swift原型。真实小屏、大字、VoiceOver、键盘、录音中断和滚动恢复需要下一轮样机验收，不能从两张截图给出视觉高分。

## review发现怎样被回应

| 发现 | v2修订 | 当前验证层次 |
|---|---|---|
| R1 序号与快照可能漏变更 | 所有入口锁tenant barrier；事务counter；不可变事件＋物化快照 | 抽象反例；真实双连接DB测试待做 |
| R2 纠错/撤权与发布竞争 | 同一写屏障；读取核验叶来源与epoch，失效广播只加速 | 三种简化交错检查；实际节点待做 |
| R3 来源边不能由DB证明所有权 | typed node registry、复合FK、非空边唯一键 | SQL示意与契约；SQL未执行 |
| R4 原字节、NFC与UTF-16混用 | 坐标tagged union、规范化单独版本、旧引用未证明不转绑 | NFD/emoji与schema负例 |
| R5 Memory确认没有版本承载 | claim revision、内容hash、证据hash、时间原表达 | 确认shape负例；运行待做 |
| R6 工具running崩溃与未知结果 | sweeper→unknown/对账；发送门槛与批准绑定 | shape与状态规格；提供方待做 |
| R7 静态授权无法覆盖长期范围 | exact grant与版本化standing规则分开；冻结全部source-leaf集合 | 混合来源负例；broker待做 |
| R8 共享资产与删除竞态 | 冻结删除manifest；asset锁/GC lease；不同删除范围 | 设计约束；并发GC待做 |
| R9 journal可能覆盖外部修改 | NSFileCoordinator＋前后hash、after-image、冲突恢复 | 协议真值表；崩溃注入待做 |
| R10 缓存/资源上限缺失 | 分层缓存表、耐久义务不可LRU、输入/任务/图预算 | 文档与边界契约；压测待做 |

新版JSON契约补了人工转写更正的作者与沿革、工具执行态必须的授权/租约字段。抽象模型与shape检查用来检查设计矛盾，无法代替真实Postgres事务、跨端同步或加密安全性。

## 高分如何验收

建议采用100分加权量表，但在证据不足时不发布综合分。原资料丢失、跨账户泄漏、撤权后新出站、旧设备复活删除、重复外部副作用都是硬门槛，任何一项失败即不能通过，不允许用视觉分抵消。完整规则在 QUALITY-GATES.json。

| 维度 | 权重 | 核心任务 |
|---|---:|---|
| 采集与低负担体验 | 20 | 离线记录、长停顿、取消、媒体失败仍可保存 |
| 原资料、来源与恢复 | 20 | 原字节不改、引用正确、三类导出和恢复核对 |
| Memory有效性与纠错 | 15 | 否定/同名/时间变化、更正后旧答案停止使用 |
| 授权与隐私 | 15 | 范围可检查、缓存不绕权、出站接收方明确 |
| 多端与冲突 | 10 | 应答丢失、提交乱序、分页重启、删除与离线编辑 |
| Agent与副作用恢复 | 10 | 改参失效、超时对账、关闭跟进不再通知 |
| 缓存与性能 | 5 | 大历史首屏、缓存压力、授权变化后不回流 |
| 可运维与退出 | 5 | 无正文日志、成本预算、备份恢复和服务退出 |

目标为硬门槛全过、总分至少90且每维不低于80%。当前只具备研究、设计审查和离线契约证据，没有有效的产品运行分数。性能数值与任务预算是初始设计建议，待实际样机测量。

下一步实施顺序已写入架构v2：先耐久采集与救援导出，再版本同步与隔离，随后来源/纠错/删除/缓存屏障，最后接入明确授权的AI和少量跟进。任意shell、付款、多人共享Memory和自动跨应用写入继续延后。这样每一步都有能独立验收的用户价值。
