# AI 日记与个人记忆产品研究

建议 Mori 采集后安静保存，让人看见本次 AI 要读的材料，再把形成的理解做成可纠正对象。主动跟进和外部执行应排在这之后。八款参照中，Reflection 的渐进读取、Reflect Open 的出口约束、Mem 的上下文面板和 Nomi 的可编辑理解各解决一部分问题。没有一家公开材料足以证明“长期记忆准确、纠错传播完整、多端同步可靠”已经同时成立。

研究日期为 2026-10-30。先读用户所给 Notion 入口的八篇子研究，再核对 29 个官方网址。Notion 文档均为 Draft，用来寻找问题与历史线索。此轮没有登录第三方、安装产品、购买订阅或输入私人资料，也没有做界面与性能验收。“官方说明”表示产品承诺，“工程文章”表示厂商披露，“Mori 建议”是本研究提出的设计，三者分开。完整 URL、主张与证据等级见 sources.json。覆盖与日期冲突见 coverage.json。

## 1. Rosebud：把“继续想”与“听分析”分开

**具体机制。** 写日记后可以 Go deeper。Web 的 Interactive 给一个解释视角和单个追问，Focused 让人从三个问题里选择继续写的方向。价值在于控制回应的阅读负担，不只是把同一段答案换短。Mori 可以在长期对话中提供“追问一句”与“只给问题”两种显式动作，采集页默认不弹出长回应。[深入写作](https://help.rosebud.app/tools-for-growth/dig-deeper)

**记忆如何承接。** 官方称长期记忆自动为 Bloom 开启，擅长按主题回想，对精确日期较弱。另一个独立对象是 Learned Preferences：广泛适用的反馈会影响后续回应，可在设置或 persona 中管理和关闭，一次性写作请求不应纳入。Mori 应把“关于生活的主张”和“怎样与我说话”分层，不能把“今天简短些”变成永久偏好。[长期记忆](https://help.rosebud.app/ai-analysis/long-term-memory)、[偏好管理](https://help.rosebud.app/ai-analysis/learned-preferences)

**取舍与缺口。** 2026-09-08 隐私政策披露 Firestore 和云端处理，另有机器质量评估。它的网页导出支持单条和全量 Markdown，但这些公开入口不能证明记忆推断、引用版本与原始录音都可一并迁出。Mori 不采纳“写得越多就越了解”的无条件叙述，应展示本次依据与未确定之处。默认日期问题先走结构化时间检索。没有证据就说明找不到。[隐私政策](https://help.rosebud.app/about-us/privacy-policy)、[导出](https://help.rosebud.app/account/export-data)

**实现到 Mori。** 新增 `response_preference`，记录作用域、适用期限、用户明确反馈的来源和确认状态。它不与 `claim` 共表混用。人物与生活事实仍引用固定 `source_revision`。验收用例同时测试“最近工作压力的模式”和“上周二原话”两类问题，分别评价主题相关与时间准确，不能用前者的好表现掩盖后者。

## 2. Reflection：把语音、检索与日记成稿分阶段

**具体流程与公开实现。** 用户打开 Coach，系统组织当前上下文，经 Gemini Live 双向音频流对话，结束后再把转录整理成日记。官方工程文章披露 Flutter、WebSocket 和 VAD 调参，专门处理思考停顿与插话。检索工具允许日期、关键词、标签与情绪过滤，先给截断结果，需要时调用读全文工具。自然语言结束会话也是独立工具。以上为厂商工程披露，本次没有复现其代码或时延。[语音工程文章](https://www.reflection.app/blog/building-real-time-voice-ai-with-gemini-live-api-and-flutter)

**连接器做了有用的减法。** MCP 的九个工具可浏览和新增，也能改标签、建模板，但不能删旧条目或重写其正文。新条目自动标识 MCP 来源。默认先短预览，再按需要读全文，每个 key 有活动日志，撤销阻断后续请求。定时运行取决于外部客户端，不能算 MCP 自身的调度能力。[MCP 工具说明](https://www.reflection.app/blog/introducing-reflection-mcp)

**取舍与缺口。** “对话转成第一人称日记”容易模糊作者。Mori 应保存原音频、转写、对话和 AI 成稿的独立身份，保存成稿时标明整理来源。官方周期回顾提供主题和变化，但其效果与完整导出仍需操作验证。[周月回顾](https://www.reflection.app/feature/weekly-and-monthly-reviews)

**实现到 Mori。** 录音按钮与伙伴实时对话使用不同 session type。`capture_session` 允许长停顿，本地保存优先。`conversation_session` 才启动 turn-taking 和打断。MCP 首发只提供 `search/list/get_source/create_draft`，读全文须检查既有授权范围。搜索返回来源版本与 excerpt，不返回不受控长文。参考工程文里的 `permissionContext` 字段只能作为解释，真实权限必须由服务端会话推导，不能信模型自填。

本次官网 MCP 和语音文章均显示 2026-10-23，与 Notion 中较早日期不同。这里以本次正文日期作资料版本线索，不裁定它们的首次发布日期。

## 3. Reflect Open：文件可携带，权限检查要越过旧索引

**公开的数据组织。** 官方仓库以用户选择的 Markdown 文件夹承载笔记，打开即今日记录。AI 需要自带提供方 key，回答附来源。CLI 直接读 Markdown 和只读 SQLite，不负责写入。隐私文档说明索引位于 `.reflect/`，并声称用 CloudSafe 类型约束和调用时重读 `private` 标记保护 AI 出口。这是公开仓库文档证据，未检验当前发布二进制。[README](https://raw.githubusercontent.com/team-reflect/reflect-open/master/README.md)、[CLI](https://raw.githubusercontent.com/team-reflect/reflect-open/master/docs/cli.md)、[隐私技术说明](https://raw.githubusercontent.com/team-reflect/reflect-open/master/docs/privacy.md)

**最有价值的边界。** 索引旧了，调用时仍应按当前源文件判断能否提供内容。Mori 可把这一思想延伸到缓存命中、全文检索、摘要和导出。权限变化不能等后台重索引才生效。不过 Reflect Open 的 `private` 不是“设备绝不出站”的总开关：新录音可仍发到用户配置的服务做转写与标题。用户自己的 Git 备份也可能包含私密文件。把所有数据流逐项说明，比一句“本地优先”更有用。[隐私技术说明](https://raw.githubusercontent.com/team-reflect/reflect-open/master/docs/privacy.md)

**不直接照搬。** 文件便携不自动解决修订身份、跨设备冲突和派生失效。Mori 仍需要稳定 record/revision 身份和可恢复 outbox，不能只以文件路径作为引用。给 Agent 的只读接口也不能约束它通过另一个文件系统工具直接读写，产品必须说明接口保护范围。

**实现到 Mori。** `SourceRef` 指固定 revision，`EgressPayload` 只能由授权网关构造。网关重验当前 policy epoch 和删除状态后才解出缓存正文。保留可独立导出的 Markdown，但索引属于可重建读模型，绝不成为唯一原记录。公开文档还说明可选 embedding 在设备计算，Mori 不应因此推断该模型的中文召回适用性，需单独测量。[隐私技术说明](https://raw.githubusercontent.com/team-reflect/reflect-open/master/docs/privacy.md)

## 4. Reflect Classic：先选材料，再向它提问

**具体机制。** 选中文字后打开 Palette，可展开、复制并修改预设提示词。跨笔记 Chat 则继承高级搜索里的过滤集合。用户可以先看“会被读取的资料”，再发问题。它的 MCP 能改写或删除内容，权限范围明显大于 Reflection。[AI 使用说明](https://reflect.academy/artificial-intelligence)

**安全边界。** Classic 文档描述笔记与附件在客户端加密，但 AI 选文与音频处理会出站。储存加密和推理传输要分别解释。帮助页仍把旧模型型号写成 latest，不能据此判断今天实际路由，更不能把 Classic 的加密属性套给 Open。[加密说明](https://reflect.academy/security-and-encryption)

**实现到 Mori。** 伙伴输入框附近显示当前范围，例如“这条记录”或“已选的 12 条”，点开能剔除材料。保存 Skill 时展示可读指令、所需工具和可用来源范围，变更发布新版本。只借鉴范围透明，不复制连接器任意改原文的能力。用户修改原文时仍走明确保存与版本记录。

**验收。** 同一问题在“本条”和“最近一周”两种范围下应产生可解释差异。模型不得使用被剔除的资料。停止生成、选择变化与重试后，范围必须保持可见。当前公开资料没有证明完整审批体验，此处是 Mori 的目标设计。

## 5. Mem：相关材料先出现，提醒带着下一步回来

**具体机制。** 打开或写笔记时，Heads Up 在侧栏放相关时间线与主题资料。Chat 从当前笔记进入时保留该笔记上下文，编辑可以通过版本历史查看。它把“我想不起要搜什么”与“我主动问一个问题”交给不同入口。当前 Heads Up 文档也明确不能自定义展示项，自动关联仍有失配成本。[Heads Up](https://help.mem.ai/features/heads-up)、[Chat](https://help.mem.ai/features/chat)、[版本历史](https://help.mem.ai/features/version-history)

**持续 Agent。** 当前官网演示把笔记、消息和日历用于识别未完成事项，在合适时刻带着相关材料跟进。这是产品展示，不足以证明任务识别的完整性或提醒可靠性。Mori 可以先做“来源明确的跟进候选”，由用户接受后进入任务状态机，随口记录不能直接变成无限期督促。[Agent 演示](https://get.mem.ai/product/agent)

**迁移与离线。** 官方上下文迁移指南只要求人先审阅另一助手生成的摘要，再粘贴给 Mem，明确不是全部聊天导入或持续连接。离线文档承诺本地保存新建与修改，联网后同步，但不披露冲突裁决实现。Mori 应保留“摘要快照已由用户审阅”的属性，不能把导入摘要当原始事实。[上下文迁移](https://help.mem.ai/guides/bring-ai-context-to-mem-agent)、[离线说明](https://help.mem.ai/features/offline-mode-syncing)

**实现到 Mori。** 桌面宽屏可以在原记录旁显示最多三条相关来源，按“人物相同”“曾谈到该目标”等理由解释，点击才展开。原生首页仍保持紧凑原记录。跟进对象单独存 `open_loop`：来源、责任主体、状态、下次可提醒时间、停止原因与最后提醒 receipt。已完成、拒绝或不再相关必须终止，不能只把提醒文案删掉。用用户审阅的迁移摘要加速新伙伴认识人，保留原服务/日期与不确定性。

## 6. Voicenotes：捕获、回想与再创作各有意图

**具体流程。** 旧帮助把 Ask 和 Create 分开，并保存问答历史。2026 更新又说明单条笔记提问、转写纠错、更大纠错上下文和录音结束通知。旧文中的按钮位置不能当现版画面。有价值的是意图区分与保存状态反馈。[Ask AI](https://help.voicenotes.com/en/articles/10372858-how-to-use-ask-ai-in-voicenotes)、[更新记录](https://help.voicenotes.com/en/articles/9220745-release-notes)

**工具范围。** 当前 MCP 经个人 OAuth 授权，公开四个工具分别用于语义搜索、按日期标签列笔记、取全文转写和新增文字笔记。工具表没有删笔记或发送邮件。MCP 让资料可被另一助手使用，但不自动等于产品自己会执行长期计划。[MCP](https://help.voicenotes.com/en/articles/14336494-voicenotes-mcp)

**Mori 借鉴。** 同一个原音频可以被转写、用于回答或整理成稿，但三者不共用一个可覆盖文本字段。转写纠错应保留旧版本，并使依赖的问答摘要与 Memory 标为过时。多人录音要保存 speaker identity 的未确认状态，不能把第一人称统一归给账户主人。用户点“整理成文”才生成新作品，保存不会把作品变成原话。

**验收。** 用双人对话测试一次说话人更正，随后重新问人物经历，答案只能使用更正后的身份。录音完成、原件云端校验、转写完成和另一设备可播放分别显示。公开文档未证明纠错已传播到历史所有产物，不能将这里的目标能力归给 Voicenotes。

## 7. Granola：人的重点仍是证据，执行前必须有成品

**具体机制。** 安全说明要求手动开始录制，音频由云服务转写与总结，产品不长期保存会议音频。Chat 可从单场、文件夹或选择的会议进入。Mori 可借手记重点作为 relevance signal，同时必须保留其与完整转写的作者差别。Granola 不保留音频的选择有隐私和成本收益，却不能满足 Mori 必须保留原件的基线。[安全说明](https://www.granola.ai/security)、[会议 Chat](https://docs.granola.ai/help-center/getting-more-from-your-notes/chatting-with-your-meetings)

**外部执行怎么做。** 连接 Gmail、Slack 或日历后，请求先成为可编辑草稿，用户检查目标和正文，再 Send 或 Create event。丢弃草稿没有外部变化。连接属于个人，断开停止后续动作，不撤销已经发出的内容。这个步骤把审批放在具体可审核结果之后，值得直接转译。[Workflows](https://docs.granola.ai/help-center/getting-more-from-your-notes/workflows-in-chat)

**退出能力的细节。** 当前 CSV 导出可含摘要和转写，但仅含用户拥有且已有摘要的笔记，不含无摘要或已删除笔记。导出条数可能少于应用计数。Mori 不能只展示“支持导出”，还要给出清单、数量与缺失原因，导出所有原记录不应依赖 AI 任务成功。[导出说明](https://docs.granola.ai/help-center/sharing/exporting-notes)

**实现到 Mori。** `tool_intent` 保存目标账户、接收者和参数 hash。确认绑定 exact args 与版本，改草稿会使旧授权失效。执行回执与对话分开，超时不知成功时进入 unknown，禁止自动重复发送。导出由版本账本与资产 manifest 驱动，附校验和，不从“成功生成摘要”表反推原资料集合。

## 8. Nomi：让理解可看可改，但别把图谱当真相

**具体机制。** 2025-10-09 的 Mind Map 2.0 说明提供图和可搜索表格，条目可查看、修改和新增。图谱是对长期记忆的高层概览，与详细记忆并存，按一对一或群聊 room 隔离。它没有宣称图谱就是全部记忆的逐条审计。Mori 应先让表格或简明人物卡支持纠错，图形视图放次级入口，不让自动排布与连线制造确定感。[Mind Map 2.0](https://nomi.ai/updates/mind-map-2-0-bringing-nomi-memory-into-view/)

**取舍与缺口。** 该文是历史设计，不能推定今日出现图谱所需消息量或模型能力。当前隐私政策也不能证明端侧或 E2EE。支持页有恢复已删角色入口，不等于每个错误记忆已彻底遗忘。Mori 的永久删除与可恢复历史应分开解释。[隐私政策](https://nomi.ai/privacy-policy/)、[支持页](https://nomi.ai/support/)

**实现到 Mori。** 伙伴身份、当前关系状态与关于用户的事实分别存储。群聊和个人记录不自动共享 Memory scope。每个理解卡片展示“原话支持／AI 推断／用户确认”，改错后沿依赖图更新人物简介与会话摘要。用户不应靠反复说“你记错了”去影响不可见状态。先把纠错做可靠，再考虑图谱的观赏性。

## 9. 从参照落实为 Mori 的十二项修订

以下均为设计建议，尚未实现。优先级用于划定实施顺序，不是产品评分。

| 优先级 | 修订与原因 | 数据或契约后果 | 可检查的通过条件 |
|---|---|---|---|
| P0 | 把原话、转写、AI成稿分开，避免作者混淆 | 不同source_revision与author_role，生成稿指向原来源 | AI成稿保存后原音频及原文hash不变 |
| P0 | 范围先于回答，参考Classic/Granola | ContextSelection记录本次可用revision集合 | 剔除来源后即使命中缓存也不引用它 |
| P0 | 所有出站由唯一网关构造，参考Open | EgressPayload需要grant和current policy epoch | 撤授权后旧摘要、全文、embedding缓存均不能出站 |
| P0 | 纠错一次传播，解决长期失信 | reverse dependency + invalidation barrier | 慢编译迟到不发布。新问答不再使用旧人物归属 |
| P0 | 连接器首发限读与新增草稿，参考Reflection | capability allowlist，无原文覆盖工具 | 恶意资料不能使Agent取得edit/delete能力 |
| P0 | 导出以原资料集合为准，参考Granola的反面边界 | manifest、数量、校验和与缺失原因 | 转写/摘要失败的原件也能完整导出 |
| P1 | 偏好与事实分层，参考Rosebud | preference有scope/expiry与确认状态 | 单次语气请求不写全局偏好。停用立即生效 |
| P1 | 语音捕获与实时交流分会话，参考Reflection | capture/conversation session type | 长停顿不误停止采集。实时通话可打断和明确结束 |
| P1 | 有限的相关资料面板，参考Mem | related_sources返回理由和证据范围 | 自动关联不占首页主区，不相关项可移除 |
| P1 | 已接受的open loop才允许跟进 | 独立状态机与notification receipt | done/rejected无迟到提醒。quiet hours不被绕过 |
| P1 | 外部执行批准具体成品，参考Granola | args_hash+connection+expiry+receipt | 改收件人需重新确认，超时unknown不盲重试 |
| P2 | 可编辑理解先于图谱，参考Nomi | claim和entity卡可逐项纠错 | 所有可见理解能回固定来源，群聊/个人范围隔离 |

## 10. 缓存与长期 Memory 的实现启发

公开资料没有披露上述多数产品的完整缓存键、事务与数据库架构。下面是 Mori 的实现建议，不能倒写成它们的内部实现。

先分三种缓存。媒体缓存按原件/variant hash 读取，检索缓存按来源集合和索引版本，生成缓存按精确输入闭包与模型/Skill版本。每种缓存都带 realm、owner、授权策略 epoch 与删除 epoch。TTL 只负责资源回收，不能承担隐私撤销。命中缓存后仍查当前可见性，不能把过去允许的内容直接交给新会话。

语义检索先由 owner 和 scope 过滤候选，再做相似性排序。日期问题先用结构化时间条件，语义相似不能替换“上周二”。长期 Memory 只编译已允许且有版本身份的来源。人物与偏好不依赖最后一条聊天的措辞。会话摘要也是派生结果，更正或删除来源后必须失效。对不确定的关系保留候选，不用相似姓名自动合并人。

Mori 默认保存应快且安静，外部处理可稍后完成。“本地已保存”“原件已备份”“转写可用”“理解已更新”分别由可证明的状态驱动。只有用户需要时才展开细节，避免用四个常驻标签挤占原记录。失败恢复入口应明确。重传原件、重转写、改人物、重编译理解分别对应不同作业。

真正的高分验收要让同一组虚构资料依次经历保存、找回、纠错、撤权和导出。比起第一次回答让人惊喜，第三次更正后仍能引用正确原话更能说明设计质量。本轮只完成公开资料研究和设计转译，尚未执行这组跨产品对照实验。
