# 传统、轻量与本地日记产品研究

Mori 最值得吸收的是捕捉与处理分开、输入范围可见，以及历史资料能被可靠找回。传统日记产品的成熟之处集中在保存、恢复和重访。AI 能力应建立在这些环节之上。我会保留安静的原记录首页，把追问、结构化回顾和工具执行放到明确入口，优先补齐导出可恢复性与缓存失效。

本轮覆盖 14 款，8 款结合指定 Notion 子页深读，另 6 款作定向比较。这不是全球日记 App 全量调查，也没有登录第三方做相同任务实测。Notion 八页均为 2026-10-19 的 Draft/unverified 研究，作为线索使用。以下当前能力来自 2026-10-30 读取的官方网页。官方说明不等于独立验证，不公开的内部表结构、缓存算法和模型版本均保留未知。资料清单见 sources.json，覆盖状态见 coverage.json。

## 阅读方式

证据 A 为本轮直接读取的官方功能/技术/隐私正文。B 为官方营销与商店说明，只确认其公开承诺。N 为指定 Notion 的历史研究。没有“已经实测”的证据等级。每款的“转为 Mori”都是本报告的设计建议，绝不暗示原产品内部使用同样数据库或实现。

采用 design-judgment 的功能减法和时间与注意两项视角。判断对象是低负担日常捕捉及跨端回看：保留必要恢复入口，减少要求人先选结构的步骤。用真实日期与原片组织回忆，不以动画、主题颜色或人格文案伪造长期理解。

## 逐款深读

### 1. Day One：对话和成篇之间有一次正式保存

**已知机制（A）。** Daily Chat 从 Today 打开，首次接受 AI 隐私说明，聊天可继续，用户另点 Generate Entry 才转成条目。多条总结先选输入，再生成新条目并回链来源，可复制或关闭不保存。当前指南已列跨平台 Daily Chat，但多条总结的平台入口并不一致，不能从一个端推断其他端。[Daily Chat](https://dayoneapp.com/guides/tips-and-tutorials/daily-chat/)、[多条总结](https://dayoneapp.com/guides/ai-features/ai-multi-entry-summary/)

**转为 Mori。** 对话消息、原记录与叙事分别建实体，AI 保存稿带 source revision IDs。打开一条记录只附着引用，不制造“用户发过这句话”。总结面板显示选择数量与日期范围，保存前可删材料。不要照搬“每天一聊”的会话身份，Mori 的长期伙伴仍用稳定 conversation，日期只是浏览位置。

**数据与恢复。** 官方提供 E2EE 和独立密钥管理说明，丢密钥的风险必须与一般账号恢复区分。本轮未核验其实际密码学与跨端恢复，不能把产品的安全说明借给 Mori 背书。[安全 FAQ](https://dayoneapp.com/privacy-faqs/)、[保管密钥](https://dayoneapp.com/guides/tips-and-tutorials/keeping-your-day-one-encryption-key-safe/)

### 2. Apple Journal：候选生活材料先留在设备的选择器里

**已知机制（A）。** Journaling Suggestions 在设备聚合生活事件，用户决定哪些分享给日记 App。可关类别、清除尚未分享的建议历史。官方将 Journal 的 iCloud E2EE 与设备密码及双重认证条件关联，而不是笼统说所有数据总在本地。[建议与隐私](https://www.apple.com/legal/privacy/data/en/journaling-suggestions/)

**转为 Mori。** 建 `capture_candidate` 与 `accepted_record` 两个生命周期。照片库里出现某张照片不等于已进入 Mori 原记录，更不等于允许云端 AI 看图。候选可带短期 TTL，未选中不上传、不进入 Memory。收集素材的系统权限、用户添加到记录、允许外部分析是三个独立动作。未来通过系统选择器接入时保留这个边界，避免先全量索引再补一个总开关。

**不采纳及缺口。** 本轮 Apple 两个支持页请求遇 429，未重验 iOS27 写作提示与硬件地区范围，因此不把 Notion 的新版本能力当现版全机型可用。Mori 不需要复制全部系统信号采集。先把用户主动语音保存做好。

### 3. Strflow：聊天式输入本身就能成立

**已知机制（A/B）。** 时间流降低命名与归档负担，官网支持 Markdown 导出。隐私页说明资料保存在设备和可选 iCloud，E2EE 描述保留 ADP 条件。路线图仍将 OCR 列为 planned，把录音与更智能标签列为 considering。本轮未核到已发布的大模型助手。[官网](https://strflow.app/)、[隐私](https://strflow.app/privacy-policy)、[路线图](https://strflow.app/roadmap)

**转为 Mori。** 采集热路径只做本地持久化和轻量时间线更新，标签、实体与语义分析异步执行。打开应用无需决定“这是想法还是任务”。时间线先渲染有界原文预览，再加载媒体。安静保存可以完整使用，不借聊天形式暗示另一端一定回复。

**不采纳。** Mori 有语音与多端目标，不能从 Strflow 的 iCloud 路径推断跨 Web 的同步已经解决，也不能把路线图事项当现有能力。

### 4. flomo：看得见中间记忆，范围由用户选

**已知机制（A）。** 当前记忆档案区分相对稳定的画像与动态记忆文档，底层碎片可查看。网页/桌面按日期和标签选范围，至少 30 条后手动生成，过程分读取、提取、整合和完成。当前说明暂不自动更新。还提供同题有无记忆的答案比较。[记忆档案](https://help.flomoapp.com/ai/memory.html)

Agent 通过熟悉入口承接笔记讨论，支持确认后写回。新隐私政策于 2026-10-28 生效，已提通过火山方舟调用 DeepSeek 等模型，因此旧 Notion 中“模型未公开”需要收窄成“未披露每次所用的精确版本”。[Agent](https://help.flomoapp.com/ai/agent.html)、[隐私](https://help.flomoapp.com/privacy.html)

**转为 Mori。** Memory 编译先产可检查 claim，再编视图。稳定偏好与临时目标分层，写明来源、时间范围和确认状态。把有无 Memory 的成对评测纳入回归集，检测“懂我”是否真的改进答案。任务阶段对应真实 worker 状态，不显示虚假百分比。范围选择产生 manifest，缓存与运行都以 manifest hash 为键。

**不采纳及恢复。** 不设置一刀切 30 条门槛，不从记录直接确认性格诊断。flomo 历史版本说明只保存文字、保留 30 天。Mori 的录音与图片修订应有自己的清单，不能把文本恢复成功当附件可恢复。[历史版本](https://help.flomoapp.com/basic/history.html)

### 5. Drafts：文字先落盘，处理是可替换动作

**已知机制（A）。** Drafts 本地保存，通过 CloudKit 私有数据库同步，官方明确这不是文件同步。Chat Console 是临时会话，可按需打开工具集。多数编辑器文字改动能撤销，不证明外部动作可逆。当前文档列 Drafts54、OS27 与 Apple Intelligence 条件，本轮未验设备可用性。[同步](https://docs.getdrafts.com/docs/settings/sync)、[Console](https://docs.getdrafts.com/docs/actions/console)

**转为 Mori。** 伙伴的长期会话与一次处理 Run 分开。一次总结不应默默改变长期人格。模型只看到本次启用工具与允许范围，选中文字是明确输入，不是任意全库权限。Action 结果先成草稿，外部副作用使用独立 intent/receipt。每次 Run 有上下文大小预算，资料分页，不把“有查询工具”理解成“可稳定读完整库”。

**备份启发（A）。** Drafts 区分当前同步状态与可重新导入的周期备份。导出内部是 JSON，恢复有导入选项。Mori 应提供可恢复包与可读导出两种格式，恢复前预览重复项及冲突，不覆盖现有资料。[备份](https://docs.getdrafts.com/docs/settings/backups)、[隐私](https://getdrafts.com/support/privacy)

### 6. Twos：建议等待点击，关闭要改变实际行为

**已知机制（A）。** 保存 thing 后出现相应建议，用户不选就不改。按类别、服务商和列表控制，关闭类别也停止生成。日期与待办检测另走设备路径，AI 总开关关闭不影响它们。隐私页说笔记存美国服务器并缓存到设备，传输与静态加密，不等于 E2EE。[建议机制](https://twosapp.com/docs/ai/smart-suggestions)、[数据边界](https://twosapp.com/docs/account/privacy)

**转为 Mori。** 分类器只产 proposal，执行层再校验。某类建议关闭后，停止其新任务并撤下待展示结果。缓存不能把关闭前建议再次投回界面。读取私人文本的“建议”也有出站，功能看似轻量不改变授权要求。确定性的日期解析可以本地自动做，不必每条耗一次模型调用。

**缓存与导出（A）。** Twos 明确设备只缓存打开过的资料，清理后会暂失离线访问；匿名账户的设备资料却可能是唯一副本，不应清理。导出照片默认是 URL，要选择打包真实文件才是自包含档案；导入有预览再确认。[缓存](https://twosapp.com/docs/account/storage)、[导出](https://twosapp.com/docs/account/export)

**不采纳。** 不把“所有想法、任务、提醒都像 thing”的界面统一变成语义统一。Mori 的原话、任务提案与已经执行的提醒依然是不同资源。

### 7. Bear：干净界面靠组织和数据边界支撑

**已知机制（A）。** 官方确认 iOS/macOS 笔记存 SQLite。Mac 有 CLI、MCP 和 Claude Connector，能按 Only tags/Exclude tags 限范围。加密笔记可列出但不可读改。连接器是外部客户端入口，不能称 Bear 内置全库 AI。直接改数据库有迁移和损坏风险。[数据库](https://bear.app/faq/where-are-bears-notes-located/)、[工具与权限](https://bear.app/faq/command-line-interface/)

**转为 Mori。** 本地 SQLite 可承担读模型、FTS 与作业状态，但原记录的写入只走一条服务接口，不让工具任意改表。标签过滤只作视图，严格隐私隔离用稳定 owner/scope IDs 与 deny 标记。标签变更应 bump policy epoch，并使旧检索和上下文缓存失效。MCP 返回最少字段，展示外部模型接收范围。

**不采纳。** 不把“本地 CLI”宣传成“无数据出站”，也不默认外部 MCP 客户端会要求确认。批量改写必须先保存可审阅差异和恢复点。

### 8. Obsidian：可读文件与云端推理是两件事

**已知机制（A）。** 官方 Sync 默认可选 E2EE，保护 remote vault。本地 vault 不由 Obsidian 加密。官方 Web Clipper 的 Interpreter 把所选页面上下文发给所选本地/外部模型，可按模板缩小上下文，再写入捕获字段。[Sync 安全](https://obsidian.md/help/Obsidian%20Sync/Security%20and%20privacy)、[Interpreter](https://obsidian.md/help/web-clipper/interpreter)

**转为 Mori。** 在原始正文旁保存可追溯的生成字段。只处理当前记录或已选集合，默认不把历史全库灌入 prompt。全文索引可删除重建，但不能替代持久原文件与版本。导出保留普通 Markdown 与附件 manifest。数据库中保留稳定身份，避免路径改名改变引用身份。严格 E2EE 的检索放设备端，不能同时默许服务器读明文做索引。

**不采纳。** 不照搬插件的宽文件权限，不用“本地笔记”替用户判断第三方 AI 的隐私。冲突恢复与多设备编辑仍需 Mori 自己做故障测试。

## 补充比较：不同日记类型带来的约束

### 9. Journey：加密开关背后有功能代价

**证据 A。** Journey Cloud Sync 的说明写：启用后文本先在设备加密，部分元数据例外。原媒体先到云端处理再加密，原件缓存随后销毁。E2EE 开启后 Search 不可用。Google Drive Sync 又是另一套边界。[加密说明](https://support.journey.cloud/en/categories/synchronization-cloud/articles/how-does-encryption-work-in-journey)

**设计转译。** Mori 的“加密”说明要按文本/媒体/索引拆开，权限设置显示会失去哪种云端理解。暂时做不到全链路 E2EE，就清楚写服务器可处理明文。禁止先将媒体明文上传，再在界面上用一个无条件“端到端加密”徽章遮盖过程。此处是产品说明的边界分析，未审计 Journey 的实际密钥或处理实现。

### 10. Diarium：本地日记、自己的云、两种导出

**证据 A。** 无账号即可离线写，选自己的云同步。官方要求两个端选相同服务及账号。可恢复 `.diary` 备份与人可读 HTML/JSON 等导出明确分开，恢复会替换该安装中的日记。照片库中仅显示的照片不等于已附到条目并同步。[入门与恢复](https://diariumapp.com/help)、[隐私](https://diariumapp.com/privacypolicy)

**设计转译。** Mori 要能显示“仅引用设备照片”和“原件已经纳入记录”两种状态。恢复前提供只读预览与独立目标，不能拿导出的 PDF 承诺可完整恢复。云服务购买、产品订阅、数据账号分别显示，账户切换前固定 realm。默认不引入任意云存储后端，先验证一个协议的完整性。

### 11. Daylio：结构化自述适合统计，不等于因果理解

**证据 A。** 情绪与活动在设备计算，可备份至私人云。官方明确不为多设备同时使用设计。统计页提供活动出现/未出现对比、前后日窗口与低中高置信度说明。[隐私](https://daylio.net/faq/privacy-policy/)、[多设备限制](https://daylio.net/faq/docs/daylio-faq/tutorials/using-multiple-devices/)、[统计](https://daylio.net/faq/docs/daylio-faq/about/activity-and-mood-statistics/)

**设计转译。** Mori 可把用户自选 mood 当 observation，统计显示分母、样本期与缺失天数。模型识别的情绪要另标 inferred。即使活动与情绪相关，也不能生成“这个活动导致你焦虑”的事实。缓存 key 含统计窗口、用户时区、数据版本与规则版本。日期更正后同时使旧窗口和新窗口失效。备份存在不等于两端能并发编辑。

### 12. Grid Diary：结构帮助开始，也可能增加填写压力

**证据 B。** 网格把问题拆成小块，模板可改，支持周/月/年组织与 Markdown、PDF 等导出。官方商店更新说明导出的 journal settings 只有封面和模板，不含条目内容，是配置分享与私密资料分离的直接例子。[官网](https://griddiaryapp.com/)、[官方商店说明](https://apps.apple.com/us/app/grid-diary-journal-planner/id1392523148)

**设计转译。** Mori 的回顾 Skill 可以导出无私人内容的配置包：问题、输出 schema、模板版本和推荐频率。配置与资料授权分别安装。自由捕捉页不强迫填网格，复盘时才按需给一个问题，允许跳过。模板迁移保存旧版本，不能让新版问题倒改过去答案。未核到其当前密码学和内部数据库，不将 passcode 等同 E2EE。

### 13. Daybook：语音与云同步的便利有处理边界

**证据 A/B。** 官网列语音转文字、引导模板与跨设备访问。隐私政策公开云数据库处理日记，并列 Firebase、Elasticsearch/Kibana 等服务及数据流。该列表不能证明每个用户请求都经过所有服务，也不能证明最新基础设施完全一致。[官网](https://daybook.app/)、[隐私与处理者](https://daybook.app/privacy)

**设计转译。** Mori 的语音入口必须在本地留下原音频，不把转写文本替代原文件。语音保存和模型处理状态分开。处理者清单映射到实际 grant 接收方。按用途记录处理链，云存储授权不能自动扩展到搜索分析或第三方 ASR。此产品的导出恢复与当前 AI 服务商未在本轮证据中充分披露，保持待核。

### 14. Penzu：本地未同步资料需要独立出口

**证据 A。** 官方区分 Basic Lock 与付费 Encryption Lock，后者遗失密码不能恢复。处理 iOS 未同步条目的官方路径先要求别登出、别重装、别清本地，再导出核对网页完整性。该文本恢复不含照片。[锁与恢复条件](https://support.penzu.com/articles/75753-how-to-lock-your-journal-and-locking-settings-explained)、[未同步恢复](https://support.penzu.com/articles/148628-recover-unsynced-ios-entries-with-export-entries)

**设计转译。** Mori 的“修复同步”按钮不清 outbox，不替换原件。先导出 pending operations 与本地版本，恢复向导验证服务端 receipt 和媒体 hash，确认云端可重建后才清理缓存。锁屏、应用锁、存储加密与云端加密分别说明。不要沿用营销式强度词，显示恢复条件和密钥持有者。

## 落到 Mori 的实现改动

以下为从研究推导出的实施建议，尚未写产品代码。

| 改动 | 受启发的机制 | 具体实现 | 验收断言 |
|---|---|---|---|
| 捕捉先完成 | Strflow/Drafts | 本地 journal intent 与原文件完成持久化再显示“已保存”。编译异步 | 无网络及模型失败时原记录仍可重开 |
| 资料范围是对象 | Apple/Day One/flomo | input manifest 含稳定版本 ID、hash、用途和接收方 | 用户取消后不创建云分析任务 |
| Memory 可检查 | flomo | claim碎片→稳定偏好/动态背景→叙事视图。各层有依赖 | 更正一个来源不会继续检索旧画像 |
| 不让建议变执行 | Twos/Bear | proposal与intent分表，批准绑定参数hash和连接 | 关闭类型或撤销授权后旧缓存不重新展示/执行 |
| 三种出口分开 | Drafts/Diarium/Penzu | 可读导出、完整恢复包、未同步救援包 | 新安装恢复后记录/版本/媒体hash/引用数量一致 |
| 原件是独立资产 | Apple/Diarium/Daybook | asset状态与本地照片引用分开。录音/转写各有revision | 文本已到另一端时不能显示媒体全部同步 |
| 统计可解释 | Daylio | 固定窗口、样本分母、缺失期与规则版本 | 活动相关不被描述为因果，日期编辑能重算 |
| 权限影响缓存 | Bear/Twos | cache key包含realm+owner+scope_hash+policy_epoch | 切账户、改标签权限和禁AI后旧结果不可回流 |

## 缓存与检索建议

时间线缓存只保存可重建读模型，记录 body revision、manifest revision 与排序时间。媒体单独用 tenant/asset/hash/variant key 做磁盘缓存。原文件备份与本地可清缓存分开。Web 不把私人 response 放公共 CDN 或共享 service worker cache。已下载状态按设备存，不能从服务器“上传成功”推断另一个端已拥有原件。

语义检索缓存固定 owner、允许来源集合 hash、query、embedding model version 和 index epoch。向量是敏感派生数据，跟原文走同一删除范围。Memory 摘要缓存再加 input closure hash 与 compiler version。更正、撤权或删除发生后先让依赖不再可用，再异步重编。只设置 TTL 会留下窗口，读命中时仍须验证当前 epoch。

回顾缓存必须带 journal date、IANA 时区与日界版本。跨时区旅行时可以按“记录当时日期”回看，周报按用户明确选定时区组织，二者不可隐式覆盖。回顾界面沿用紧凑单列，聚合卡放在用户主动打开的回顾空间，首页不插入长篇 AI 评论。

## 什么值得下一步真测

选 Day One、flomo、Drafts、Diarium 各做同一条可销毁测试资料：离线保存语音或文本、附照片、改一次日期与内容、关一次 AI、导出并在新环境恢复。再查另一端原件、引用与版本是否完整。记录实际平台/版本与任务日志，不用官网动图替代结果。Mori 自己还要在 Chromium/WebKit、真实 iPhone 与未来 macOS 路径上测断电/杀进程/空间不足，才能把设计目标变成可靠性结论。

本轮未购买、未上传私人资料、未运行第三方账号任务、未写 Notion，也未修改 DayPage。所有建议均需进入本地可恢复原型与验收，不能用研究覆盖量换算产品质量分。
