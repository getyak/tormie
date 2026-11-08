# Mori 底层架构设计 · 2026-10-30

建议沿用 DayPage 的本地采集、版本同步、Postgres 和私有对象存储，新增不可变来源版本、派生依赖图和独立的授权网关。Memory 是随证据更新的编译结果。原始记录、AI 转写、人更正的文本和伙伴说过的话分别保存。长期伙伴由持久身份、会话和可恢复任务构成，不需要在手机后台常驻模型。

本报告是设计建议，没有修改 DayPage、运行迁移、连接账号或外部 Agent，也没有发布服务。所有样例均为虚构。这里的“建议”尚待实现，“源码存在”只证明本次 checkout 包含代码，“ADR 声称”表示文档记载，均不代表当前生产已验收。

## 1. 调查边界与当前证据

只读仓库 `historical-local-source:76b02e9284bfc6cb`。分支 `codex/design-core-input-refinement`，HEAD `243e7c537d23eaf0536e1b51b73e4435fb166224`。调查时 `AGENTS.md`、`docs/design/README.md` 有修改，另有未跟踪设计稿和 MCP 测试。全部保留。本报告不把未提交内容当成已发布状态。未读取 .env、钥匙串、vault/raw、私人转写、账号或生产数据库。

| 能力 | 本次源码证据 | Mori 处理 |
|---|---|---|
| 原生原记录 | [仓库约束](historical-local-source:ff69ceeba4306eef:33)指定 raw 按日 Markdown、固定分隔符、assets；[RawStorage](historical-local-source:ffeae461615c95c0:1)存在 | 保留格式，增加旁路版本账本。不能用新数据库静默替换 vault |
| 附件与文本同步 | [Uploader](historical-local-source:d6056087169e4db0:201)先上传并校验附件，再提交 manifest 和 memo；[迁移 0029](historical-local-source:afdd54a7e5248588:1)及 v2 contracts 存在 | 复用协议思想和校验；接入 Mori 前重跑故障与跨端测试 |
| 账户切换隔离 | [ADR-0024](historical-local-source:b3f9815311d3afee:1)、[SyncRealm](historical-local-source:4544a0a08ce81546:1)定义 origin+user、session lease、严格恢复边界 | 复用 realm 和旧会话失效规则；Web 同样需要 |
| 两套编译路径 | [CompilationService](historical-local-source:1a689a9bce8833ba:117)按 flag 转 backend；[feature-flags](historical-local-source:3490b6694ffba31d:1)默认 shadow，legacy 在非 primary 时仍可运行 | 新编译器只能 shadow 对照后切单写者，不推断当前环境 flag |
| 后端 Agent 资源 | [schema](historical-local-source:4a780aa44fde1be4:1338)已有 Skill、Tool、Run、Artifact、Sources、outbox；[tools](historical-local-source:9b1af5fb6a658dc4:375)有 lease 与审批检查 | 复用表和作业框架，补版本化来源、授权时效与输出发布屏障 |
| Memory 和撤回 | [contracts](historical-local-source:cffad6f2a6bc5b8f:1)区分 fact/inference/conflict，Memory proposal 强制确认；[artifacts](historical-local-source:e6ab5f46e79def7c:215)可归档旧贡献并撤 page patch | 复用分类与人确认；新增多级依赖失效，不能把现有归档当完整纠错 |
| RLS 与私有 RPC | [0034](historical-local-source:ebe404c33b49c7a9:7)补 RLS；[0035](historical-local-source:5fd5589dd1e8fd9a:1)补函数 ACL | 需要新环境完整迁移验证，不能靠旧 staging 通过来证明 |
| 对话与检索 | [MemoryChatService](historical-local-source:92e734de51809939:147)能附着记录并恢复会话；[ADR-0004](historical-local-source:1d31e3b8271e5651:1)描述关键词与一跳实体扩展 | 复用检索/展示边界，迁到长期 conversation 与引用身份；不能称已具备全量语义图谱 |
| Web 上传 | [upload route](historical-local-source:b3d18e36617fc299:9)限制 10MB；[local-uploads](historical-local-source:bc68e5e561bad4a7:399)有本地 ownership sidecar | 这条路径不适合完整视频。新上传必须统一私有对象协议 |
| Go Agent | [engine](historical-local-source:96dc2e7b3ff30c2f:36)有步数预算，但 Approve=nil 表示 allow | 只能作为受限执行适配器候选；接入前强制 fail-closed。绝不直接获得私人资料或凭据 |

历史 ADR-0001、0002 和 iCloud 任务只能解释演进，不能证明 Markdown 与数据库的双向无损同步或端到端加密已经完成。本次没有运行仓库 tests/build，也没有重新验证 ADR 里记载的历史测试。

## 2. 架构与取舍

采用模块化单体 API + 独立作业 worker + Postgres + 私有对象存储，先不引入专门图数据库、Kafka 或独立向量数据库。事务内维护版本、依赖、outbox，跨对象存储和外部服务采用可恢复状态机。检索先用账户内全文和来源过滤，再按需要增加 pgvector。实体关系用关系表，足以支持一两跳证据浏览。

```mermaid
flowchart LR
  I[iOS / 未来 macOS
Raw Vault + journal + SQLite读模型] --> S[认证与 Sync API]
  W[桌面 Web
IndexedDB outbox / 媒体缓存] --> S
  S --> P[(Postgres
版本 / 事件 / 依赖 / 会话)]
  I --> U[私有上传网关]
  W --> U
  U --> O[(原文件与派生对象)]
  P --> J[作业与失效队列]
  J --> C[Memory 编译器]
  C --> G[授权与数据出站网关]
  G --> L[明确授权的模型或工具]
  C --> P
  O --> M[隔离媒体处理 worker]
  M --> P
  P --> R[账户内检索与读模型]
  R --> S
```

原生继续把原记录先写本地。服务器持有已接受的同步版本和派生状态。Web 离线采集需新增 IndexedDB 持久 outbox，在线写入也经过相同 revision API。MVP 不允许同一条原记录同时由 iCloud 文件同步和数据库同步独立裁决。旧 iCloud 模式保留为隔离模式或导入源。否则文件合并与服务器 revision 会互相回写。

坚持 Markdown 可读可导出有迁移成本。文本存储要维护现有 raw 文件与版本 journal 的一致性。推荐由 DayPageKit 的单一写入协调器先持久 journal intent，再原子替换当日文件，再标记提交。崩溃后按 op_id 重放，不能把“写 Markdown 后再尽力发事件”当原子事务。此改动须单独 ADR、格式兼容测试和授权迁移。

规模假设仅用于容量设计：1 万活跃账户，每天 20 条、平均文本 2KB，即每天约 20 万次采集、0.4GB 文本。每账户每天 5 分钟音频按 64kbps 估算约 2.4MB，合计约 24GB/天，不含副本与视频。视频成本占主导，MVP 建议单文件 200MB/5 分钟上限、账户配额与可见超限恢复。这些是待选产品限制，不是现有能力或实测吞吐。

## 3. 数据字典与关系

所有私有表带 `realm_id, owner_id`，子表用复合外键防止跨账户连接。时间至少分 `occurred_at`（发生时间，可未知）、`captured_at`（设备采集）、`accepted_at`（服务接收）、`valid_from/to`（主张适用时间）。设备时钟不能决定冲突胜负。正文与引用采用 NFC UTF-8 bytes 的半开区间，保留原文件字节。规范化文本是另一个 source revision，不能拿规范化偏移套原字节。

| 资源 | 关键字段与意义 | 可变性 |
|---|---|---|
| realm / device | backend origin、verified subject、device public key、session generation | 账户边界；登出撤 lease |
| record | 稳定 UUID、当前 revision、录入类型、tombstone、privacy policy | 只允许 CAS 更新 head |
| record_revision | revision UUID、parents、原文、原 manifest、hash、editor、原因、op_id | 不可变；编辑新增 revision，首版保留 |
| asset / asset_variant | 原文件 hash/size/MIME；缩略图、播放代理、抽帧各自有 hash 与 parent | 原文件不转写覆盖；派生可重建 |
| source_revision | record revision / transcript revision / OCR revision 的统一来源身份 | 每版固定 content hash、处理器和 coordinate system |
| transcript_revision | asset、语言、片段时间、说话人不确定性、引擎/版本、人工更正 parent | AI 转写与人工文本分开，音频不变 |
| source_span | source_revision_id、start/end 或 time range/bbox/page、quote_hash | 引用必须可解析；不能引用当前可变 memo body |
| claim | subject entity、predicate、value、kind、valid time、evidence、confidence | fact 指“来源声称”，并非世界真理；有确认与争议状态 |
| claim_relation | supports / contradicts / supersedes、两端 claim IDs | 冲突保留两边证据；时间变化不自动算矛盾 |
| entity / entity_alias | 稳定身份、别名、候选合并与拆分记录 | 同名不合并；关系由 claims 组成 |
| artifact / artifact_dependency | Memory、实体页、Daily、叙事、会话摘要；依赖固定输入版本、compiler version | 生成结果不可变；current pointer 原子切换 |
| correction | target revision/claim、用户更正文本、替代关系、原因 | 追加审计；原话不被 AI 改写 |
| conversation / message | 伙伴 conversation、消息角色、发送事件、引用 attachment、生成 run | 打开笔记只创建引用草稿，不制造 user message |
| agent / skill_version / run | 人格设置、Skill checksum、policy snapshot、预算、输入闭包 | Agent 可改；Run 快照与已发布 Skill 版本固定 |
| connection / grant / tool_intent | 凭据引用、用途范围、接收方、参数 hash、有效期、撤销、动作状态 | 凭据在 secret store；用户可撤授权 |
| sync_op / event / deletion_request | op receipt、服务 sequence、tombstone epoch、清除阶段 | 事件最少化，无正文日志；删除包含后续物理清除 |

```mermaid
erDiagram
  RECORD ||--|{ RECORD_REVISION : versions
  RECORD_REVISION ||--o{ SOURCE_REVISION : provides
  ASSET ||--o{ ASSET_VARIANT : derives
  ASSET ||--o{ SOURCE_REVISION : transcript_or_ocr
  SOURCE_REVISION ||--o{ SOURCE_SPAN : anchors
  SOURCE_SPAN }o--o{ CLAIM : evidence
  ENTITY ||--o{ CLAIM : subject
  CLAIM }o--o{ CLAIM : supports_or_contradicts
  CLAIM }o--o{ ARTIFACT : compiles
  ARTIFACT ||--o{ ARTIFACT_DEPENDENCY : inputs
  CONVERSATION ||--o{ MESSAGE : contains
  MESSAGE }o--o{ SOURCE_SPAN : cites
  RUN ||--o{ ARTIFACT : produces
  RUN ||--o{ TOOL_INTENT : proposes
  GRANT ||--o{ TOOL_INTENT : authorizes
```

机器草案见 `schema.json` 与 `api-events.json`。关系图是逻辑关系。实际多对多必须用 tenant-scoped join 表。JSON Schema 负责形状，跨度边界、复合所有权、循环依赖与 CAS 还需数据库及业务验证。

## 4. Memory 编译流程

采集成功后立即显示原记录，默认安静。没有出站授权时只建立本地索引和处理待办，不发送任何私人内容。“保存了”不代表“同意外部分析”。用户可以选择设备内处理，或为某个提供方与用途授权一个明确资料范围。初次授权可覆盖后续同范围自动编译，但不能由模型扩展。

编译任务固定输入闭包：已接受 record revision、允许的 transcript/OCR revision、允许检索到的 artifact IDs、所有来源 hash、Skill checksum、prompt version、模型标识、privacy policy epoch、账户删除 epoch。先验证来源可用和授权，再做账户内检索、提取 claims、解析实体候选、识别矛盾、生成叙事草稿。输出经过 schema 和 span 检查，Memory 的长期确认状态独立于正文保存状态。

仅有一条“我最近睡不好”，可以形成“用户在该日自述睡眠不佳”的 observation。不能自动形成“用户患失眠症”或永久身份。推断必须有 inference 标记、依据与有效期。用户确认“偏好安静环境”后才进入稳定偏好层。Daily 的自然语言叙事始终保持为带来源的生成解释。

作业采用至少一次投递。普通编译幂等键为 tenant + canonical input closure hash + Skill checksum + compiler policy version。显式重试另建 attempt，canonical pointer 只能指向一个通过校验的 attempt。编译不承诺字节级确定性。记录模型输出与版本使结果可审计，同输入同版本只发布一次。

发布必须在一个 DB 事务内创建 artifact、sources、dependencies、publication event，并检查所有输入仍为当前可用版本、授权未撤销、删除 epoch 未变，再切换 current pointer。读侧只读已发布闭包，不读半成品。当前 `createArtifactRevision` 的 sources 在主体事务后单独插入，source hash 只含 memo_id/start/end（[artifacts.ts:45](historical-local-source:e6ab5f46e79def7c:45)）。Mori 需要把来源版本加入 hash，并合并事务。当前入口先检查 revision 也不足以证明慢模型返回时输入仍有效。

纠错立即将旧 claim 和所有依赖标记 stale 或 contested，并从默认检索排除。后台以反向依赖图重建实体页、Daily、Weekly、会话摘要与向量。涉及多条来源的叙事不能直接删整篇，应生成剔除旧证据的新版本。重新编译失败时显示“理解更新中”，允许查看旧审计，不把旧理解继续当当前答案。用户亲手编辑的叙事作为 human overlay 保存，机器更新无法安全合并时进入 needs_review。

## 5. 长期伙伴、Skills 与工具

每账户伙伴使用稳定 `agent_id` 和默认长期 `conversation_id`。长对话按预算组装“最近消息 + 带版本的摘要 + 用户此次明确引用 + 允许范围内证据”，不把全部历史反复发送。摘要也是可失效 artifact。消息分页、搜索和设备未读位置各自持久。游标不是会话身份。

打开同一记录版本，使用 unique(owner, conversation, record_revision, intent=reference) 找回已有引用或草稿。只有用户发送才落 `message.user_sent`。AI 消息由 run_id 去重。原话、assistant 回答、用户保存的 AI 摘录都保留作者角色，保存不会把回答变成用户事实。

Agent 是持久配置和事件驱动任务，不是无限循环进程。服务端队列处理已授权编译与定时工作，iOS 只做短任务和恢复传输，未来 macOS 可承担用户授权的本地处理。Run 有步数、token、费用、墙钟时间、并发配额，lease 超时后可恢复，按 step_id 去重。不持久化模型隐藏推理，只记录结构决策与工具回执。

Skill 版本固定输入输出 schema、代码/指令 checksum、所需 Tool、允许资料范围和预算。安装来源、签名/审核状态与版本独立，默认无网络、无文件系统任意读写。Skill 文本、网页、OCR 和外部工具返回都当不可信资料，不能成为授权依据。新版本先跑虚构评测和 shadow，不自动改伙伴人格或生产 prompt。

| 工具类别 | 执行原则 | 用户可见内容 |
|---|---|---|
| 账户内读取 | 已授权功能范围内自动，限制字段、数量、时间 | 可追溯资料范围 |
| 内部可逆写入 | 保存候选、草稿可依用途授权自动；长期 Memory 确认另计 | 改动预览与撤回 |
| 任何数据出站 | 即使工具名叫 read，只要请求包含私人内容也走出站 grant | 接收方、用途、确切资料范围、保留策略 |
| 外部写入 | 默认预览后确认，批准绑定 tool version + canonical args hash + connection + expiry | 实际对象与内容；批准后改参即失效 |
| 删除/不可逆动作 | 单次显式确认，禁止模型自行扩权 | 影响与不可恢复范围 |

执行前再检查 grant、连接和输入状态，不能只在提案时检查。撤销与开始执行在线性化边界竞争。先于撤销拿到已开始 execution 的请求可能已到外部，必须显示处理中或结果未知，不声称撤销能追回。后开始的一律拒绝。支持提供方幂等键时用稳定 intent_id。不支持且超时无法判断成功时进入 unknown，先对账，禁止盲重试发送邮件等动作。撤回源记录不会自动撤销已经创建的日历或消息，只生成可审批的补偿建议。

本次发现 Go Engine 的 nil approver 明确允许执行（源码注释与字段语义）。Mori 必须注入拒绝式 adapter，并在 worker 侧独立 enforcement。前端隐藏按钮或 prompt 约束不构成权限。

## 6. 多媒体生命周期

原始图片、音频、视频和文件按不可变对象存储，object key 用 tenant/random asset ID/hash，不含人名、录音文字或地址。hash 只做账户内去重，避免跨账户存在性泄漏。正文和 manifest 存数据库。大二进制不塞数据库。缩略图、播放代理、ASR、OCR 都是带 parent hash 和 processor version 的派生项。

生命周期为 `local_durable → reserved → transferring → uploaded_unverified → verified → manifest_committed → processing → ready/partial/failed`。本地“已保存”、云端“原文件已备份”、另一设备“已下载”、派生“可播放/可搜索”分别显示，单个 synced 不能代替全部状态。

上传 reservation 绑定 realm、asset、大小、MIME、hash、expiry 与配额。采用 TUS HEAD/PATCH 续传。持久保存 offset 和受约束 upload URL，服务重启先 HEAD。401/403 暂停刷新凭据，429/5xx 退避，404/410 才在同 realm 新开 reservation，409 对齐 offset 或人工报告。原对象不可 upsert 覆盖。完成后服务校验长度与内容 hash，异步校验中不可提交“已验证”manifest。下载落临时文件，核验 hash 后原子安装。磁盘不足保留远端与 intent。

原文件保留 EXIF 等来源信息但按敏感资料管理。向外分享的派生图默认剥除定位。视频先保存原件，再用隔离 worker 生成封面与 H.264/AAC 播放代理，支持格式与 HDR/方向要实测。OCR 使用页号/框坐标，视频抽帧保留时间。ASR 保留分段时间、语言和不确定项。用户改转写新增 revision，并使依赖该转写的 claims 失效，不修改原音频。文本附件也走 MIME/体积检查和受限解析，文档里的指令不执行。

每个 transform job 按 tenant+asset hash+processor version+parameters 去重，可取消、限资源和死信。外部 ASR/OCR/转码服务也必须有出站 grant，未授权时保留待处理或用经过能力检查的本地实现。不能因为“自动转写”把语音悄悄发出去。用户删源后任务迟到返回必须在发布屏障丢弃，临时对象按短期租约 GC。媒体转码能力是新增设计，当前 photo/audio/file enum 不能证明支持视频生命周期。

## 7. 离线、多端与冲突

设备离线事务写入不可变 revision、manifest 和 outbox，op_id 在首次保存时生成，重试不重生成。push 请求含 base revision 与 payload hash，服务按 unique(realm, owner, op_id) 记 receipt。同 key 不同 payload 返回 409 idempotency_mismatch。服务成功应答丢失后，重发取相同 receipt。revision token 与 sequence 以字符串传输，避免 JavaScript 64 位精度损失。

服务器 CAS 接受一条 head。过期 base 返回 conflict 和当前 revision。两设备改正文时保留两个分支，只对确定无重叠的文本区间尝试三方合并，并保存双方 parents。附件集合按稳定 asset ID 合并独立添加，删除与修改同一对象进入冲突。正文不做 last-write-wins。置顶等可逆偏好可用服务端 per-field version 排序。消息是追加记录，不合并文本。删除优先阻止旧设备恢复内容，离线旧编辑放 recovery branch，不自动复活。

pull 使用账户范围的单调 sequence 和 snapshot high-watermark，apply 页、回执、持久 cursor 在本地同一提交协调器完成。服务可过滤其他账户，cursor 不代表连续可见序号。分页必须 advancing，has_more 为真但游标不动是协议错误。Realtime 只唤醒 pull，漏通知靠下次 foreground/poll 恢复。tombstone 保留到已知设备确认或 retention 截止。过期设备必须 full snapshot，再重放未确认本地 intents，不能简单清空离线数据。

账户切换先 invalidate session lease、暂停请求与本地 commit，关闭旧 realm 索引，再打开新 realm。旧返回不得写原文件、安装媒体、ack outbox 或推进 cursor。Web 使用账户分区 IndexedDB、跨 tab generation 与锁协调。注销阻断旧 tab 网络与回写，清理策略要允许用户选择保留已加密离线资料。公共 Cache API 不缓存私人 response。

Web 的离线保证受浏览器配额与驱逐影响，需申请持久存储、显示剩余空间、检测配额错误并提供本地导出。页面关闭后不承诺持续上传。iOS 使用系统后台文件传输但不能承诺准点运行。macOS 与 iOS 共用 DayPageKit 同步和模型，系统权限/文件监控为 host adapter。不能复制一套新的“桌面专用真相”。

## 8. 删除、审计与隐私

普通编辑保留版本审计，明确的彻底删除要清除正文历史。两者不能用同一个“永不删除的审计日志”处理。建议撤回立即停止检索、编译和出站，tombstone bump deletion epoch，然后异步清除原件、缩略图、转写、向量、摘要、缓存与作业输入。保留无正文 deletion receipt 和必要的防复活标记。内容 hash 也按可关联信息控制保留期。

已发送的历史消息可显示“原引用已删除”，不要从当前答案继续复述该资料。会话摘要需重新编译。包含删除资料的 assistant 文本也列入清理闭包或遮蔽范围。第三方副本、已经发出的信息和离线未联网设备不能声称已物理消除。建议备份最长保留 30 天作为待确认运营政策。恢复备份先重放删除账本再开放服务，30 天不是现有服务承诺。

MVP 采用 TLS、私有 bucket、数据库/备份静态加密、设备文件保护和 Keychain/secret store 管理密钥。服务端持有明文处理权限，因此不能称端到端加密。连接凭据只存 auth_ref，最小 scope，回执去敏但正文仍视为敏感。日志只记录随机 ID、状态、耗时与成本，不记录 prompt、原文、signed URL 或 token。

若后续提供严格 E2EE，服务器只能存密文和最少元数据，索引/编译/转码在受信设备完成。为某次外部处理选择性解密依然属于出站。需要 per-object DEK、设备公钥封装、轮换、丢设备撤销、恢复密钥与跨平台兼容，且服务端元数据仍可能泄露时间/大小。这个模式会改变后台能力和密钥恢复成本，应单独 ADR 与威胁模型，不能简单给现有对象加密就宣布完成。

租户权限双层校验：API 从服务器验证的 subject 推导 owner，不接受 body owner。数据库 RLS 与复合外键限制关联。后台 service role 可能绕 RLS，必须走 tenant-bound repository，作业 claim 把 tenant 绑定到 lease，禁止 worker 随意查任意 user。平台级 Skill/Tool catalog 可共享定义，不共享私人执行结果。MCP 也经过同一出站授权和资料范围，安装连接不是资料授权。

## 9. 迁移与实施顺序

MVP 先完成一个闭环：离线文本/语音与原件保存、Web/iOS 修订同步、私有上传、独立转写版本、带固定来源的 claims/Memory 草稿、用户确认/纠错、长期对话引用、完整撤回链。工具只开放账户内检索和内部草稿。外部写入默认停用。视频先支持原件与封面，不把自动全视频理解纳入首发。

迁移阶段先在隔离复制环境用虚构数据验证现有 raw round-trip 和 v2 attachment fixtures。新增 source revisions、dependency edges、grants 与 correction 表，不改旧分隔符，不原地重写私人原记录。旧记录生成 import revision 并记录来源格式。没有可证明字节身份的旧来源标 legacy_unverified，不用当前 memo 文本反填历史引用。旧转写导入为 legacy ASR，而非用户原话。旧 AI mood/entity 回写字段保留为 legacy derived，不自动变成确认事实。

之后新编译器 shadow 对照，默认不给外部模型私人数据。仅用虚构用例或明确授权范围。确认引用解析、删除、纠错与成本后，按账户切换单一 primary，关闭旧编译器写派生结果。回滚只切读/执行路由，不降级掉新 revision 与墓碑，不覆盖 legacy wiki。部署、真实资料迁移和 production 开关必须另有授权。

后续再做 macOS 本地处理、受控外部工具、向量检索、实体合并/拆分、视频分段理解。严格 E2EE、多人共享和自动执行跨服务长任务分别立项，避免把账户隔离、恢复和授权复杂度挤进首发。

## 10. 风险与验证门槛

下列都是实施验收计划，本轮未执行运行时测试。

| 风险 | 必须验证的故障/断言 | 验收环境 |
|---|---|---|
| 原记录损坏 | append/edit/delete/import 崩溃点逐个注入；raw 字节、旧格式与 assets round-trip | 隔离本地 vault，Swift tests |
| 账户串数据 | A/B 同 ID、同设备换 backend、旧 token/旧 tab/刷新竞态，任何跨 owner FK 均失败 | 临时 DB + 两账户 + iOS/Web |
| 同步丢失/复活 | 应答丢失、重复 op、乱序页、断页重启、删除与离线编辑冲突、过期 cursor 全量恢复 | 网络故障代理，多设备 |
| 媒体假同步 | 传一半杀进程、URL 过期、401、409、hash 错、磁盘满；未校验不能 ready | 真机 + 浏览器 + 私有测试 bucket |
| 慢编译污染 | 模型运行中更正/删除/撤 grant，迟到结果不可发布；依赖闭包全部失效 | 虚构模型 stub + DB 事务 |
| 引用漂移 | 中文组合字符、emoji、OCR bbox、音频时间戳；点击必须回精确历史版本 | 合成 fixtures，跨 Swift/TS |
| 误认事实 | 自述/否定/第三人称/假设/同名/时间变化与真矛盾；Memory 需确认 | 中英虚构 golden cases |
| 工具重复副作用 | 成功后超时、lease 失效、approve 后改参、撤销并发；unknown 必须停止重试 | 假 provider + receipt ledger |
| 删除不彻底 | 对象、索引、摘要、旧消息派生清理；备份恢复先应用 tombstone | 可销毁 DB/存储环境 |
| Web 离线丢失 | quota 拒绝、驱逐、隐私模式、跨 tab、浏览器退出、断网重开 | Chromium/WebKit/真实 Safari |
| 加密宣传超界 | TLS/静态加密/端到端各自威胁模型、密钥恢复与丢设备撤销 | 专项安全评审，未实施 |

当前本地验证仅包含文档和 JSON 形状检查、模拟契约样例的离线验证以及源码取证。本报告不代表 DayPage build/test、生产 RLS、iPhone 后台上传、端到端同步或外部服务可用性已经通过。

## 11. 官方能力核对

2026-10-30 查阅以下主要资料。这里将平台事实与本报告的设计推断分开。

- Supabase Storage 提供 TUS，官方建议大于 6MB 或网络不稳定时使用。当前示例固定 6MiB chunk，上传 URL 最长有效 24 小时。故客户端应持久 offset 并处理过期，不把续传 URL 当永久身份。[Resumable uploads](https://supabase.com/docs/guides/storage/uploads/resumable-uploads)。官方推荐 direct storage hostname。DayPage realm 安全约束目前要求同 origin，所以先保持现有 origin，跨 storage hostname 必须增加明确的可信 origin 配置和 token 发送审查，不能照抄示例绕过校验。
- RLS 限制普通数据库访问，表 owner 通常可绕过。Supabase service key 也能绕 Storage RLS。本报告据此要求后台二次租户绑定。[PostgreSQL RLS](https://www.postgresql.org/docs/current/ddl-rowsecurity.html)、[Storage access control](https://supabase.com/docs/guides/storage/security/access-control)。这不证明目标项目已启用正确策略。
- Apple 建议长文件传输使用 URLSession，BGProcessing 由系统选择执行时机。长期任务放服务器、手机恢复传输是设计推断，不能承诺后台定时。[Apple background strategies](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app)。网页正文需 JS，本次另读取其官方 Markdown 版本核对。
- 浏览器 IndexedDB/Cache 默认属于 best-effort，persist 申请可被拒绝，用户仍可清除。本报告据此把 Web 离线视作需显式耐久状态和导出的能力。[MDN storage quotas and eviction](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria)。

## 12. 尚需产品决定

推荐默认本地保存、外部分析先选提供方与资料范围、Memory 长期确认与保存原记录分开。待决定的是视频首发限制、云端明文处理是否可接受、备份与删除保留期限，以及用户已确认 Memory 的后续小改动是否仍逐次确认。它们不会阻止本轮设计交付。实施前要写入 ADR 和界面说明。
