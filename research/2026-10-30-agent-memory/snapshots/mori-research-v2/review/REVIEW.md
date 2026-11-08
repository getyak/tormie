# Mori 架构独立审查 · 2026-10-30

建议先修订一致性与授权边界，再进入实现。上轮将原记录、转写和Memory分层的方向可保留，但数据库里的版本、权限与失效需要更严格的契约。本轮发现 9 项 P1 设计阻塞项和 1 项 P2 实施缺项。这里的优先级表示上线前必须解决的设计条件，不表示已经观察到生产故障，也不代表给产品打分。

只读核对了旧交付的 REPORT、schema 和 API 草案，以及 DayPage 当前源码。仓库分支仍为 `codex/design-core-input-refinement`，HEAD 为 `243e7c537d23eaf0536e1b51b73e4435fb166224`，原有两处修改和两项未跟踪文件未改动。没有读取 .env、凭据或私人 vault，没有运行数据库、媒体、App、同步或外部服务。采用 engineering:code-review 的安全、正确性与并发检查，并按用户授权完成中文检测复核。

优先闭合三条链：所有写入都进入同一提交有序的变更日志。原始来源和所有派生结果都能沿复合租户边追溯。任何发布、读取和出站都服从当前版本与授权。新架构可以继续采用 Postgres 模块化单体，无需靠增加中间件解决这些条件。


## R1 · P1 · 把同步序号定义为已提交前缀，并给首次同步真实快照

旧方案提出单调sequence和固定high-watermark，却没有约定编号与事务提交的先后，也没有定义分页读到的版本集合。Postgres nextval只保证并发分配不同值。A取1未提交、B取2先提交，客户端推进至2后，A的1可能永久漏读。固定H也不能让可变head还原H时的旧版本。

反例：首次快照H=50，b原head序号40，读取第二页前b变为60。WHERE seq<=50不再包含b。它会在后续增量出现，但这轮输出已经不是真正H快照。

修订：所有入口在短写事务开始时锁定tenant_sync_head，再递增事务性counter，并把不可变revision引用写入append-only change_log。锁持有至提交。原生日记、Web、MCP、删除与后台写入都走相同边界。首次/过期cursor同步生成snapshot_id及(resource_id, immutable_revision_id)清单，固定H、分页键、保留期限，结束后消费seq>H。快照过期重开且保留本地未确认op。直接读取memos current head不能宣称快照。

边界：当前v2附件upsert在746行已有账户advisory事务锁，因此不能称所有原生写入都存在乱序。delete分支和其他入口仍需全链核对。该发现要求统一设计，不宣称生产已经丢数据。

验收：两个真实DB连接按屏障控制A/B提交，增量不得漏任何已接受操作。分页期间反复修改/删除同一record，快照枚举必须固定。相同snapshot重取同页得到相同revision IDs。

证据：[旧稿 REPORT.md:156](../../architecture-v1/REPORT.md#L156)，[旧稿 api-events.json:29](../../architecture-v1/api-events.json#L29)。源码：[0029_revisioned_attachment_sync.sql:503](historical-local-source:afdd54a7e5248588:503)，[0029_revisioned_attachment_sync.sql:930](historical-local-source:afdd54a7e5248588:930)，[0029_revisioned_attachment_sync.sql:746](historical-local-source:afdd54a7e5248588:746)，[route.ts:125](historical-local-source:58eab6f33139980c:125)。置信度：高：设计反例与源码均可核对。未在运行数据库复现。


## R2 · P1 · 把发布、失效和缓存读取放到同一可验证边界

提交前核对输入版本和epoch，如果只是SELECT检查，仍可能与纠错/撤权并发通过。异步失效事件也不能让所有缓存立即停止提供旧理解。旧文说“同一可见性边界”，机器契约还未给锁或CAS规则。

反例：worker读到epoch5后，用户纠错提交epoch6，worker随后按旧结果切current pointer。另一节点漏掉失效广播，从旧检索缓存读回已删除摘要。

修订：MVP可让纠错/删除/撤权与发布都锁定同一tenant_state行，发布事务核对source head、policy epoch、data epoch和lease fencing token后创建artifact、sources、依赖边及事件，再切pointer。不得跨模型调用持锁。读取生成内容先核对当前有效epoch和source-leaf closure可用性。失效广播只做驱逐加速。缓存键包含tenant、query/scope、输入版本、policy/data epoch，未通过校验的缓存不能回退成答案。

边界：客户端离线不能得知其他设备刚发生的撤销。应显示离线副本时点，并禁止离线外部执行。短TTL signed URL也不等于即时撤销。要求即时阻断媒体访问时使用每次鉴权的私有网关，或明确短URL剩余有效期。

验收：用事务屏障交叉运行发布/纠错/撤权。跨两个API节点丢掉失效广播，读取仍拒绝过期结果。raw读、搜索、摘要、向量和对话回答均覆盖。

证据：[旧稿 REPORT.md:112](../../architecture-v1/REPORT.md#L112)，[旧稿 REPORT.md:114](../../architecture-v1/REPORT.md#L114)，[旧稿 REPORT.md:158](../../architecture-v1/REPORT.md#L158)，[旧稿 api-events.json:216](../../architecture-v1/api-events.json#L216)。源码：[artifacts.ts:64](historical-local-source:e6ab5f46e79def7c:64)，[artifacts.ts:126](historical-local-source:e6ab5f46e79def7c:126)，[memo-understand.ts:178](historical-local-source:23f606eeedd9aad2:178)。置信度：高：事务拆分在源码可见，缓存边界为设计缺项。


## R3 · P1 · 依赖图需要数据库可强制的租户与类型约束

文档要求复合外键，JSON草案却只保存dependency_ids。没有typed node identity或join表，数据库无法证明依赖存在、属于同账户且构成可遍历闭包。当前artifact_sources三种可空引用也不能直接承担新图的约束。

反例：A账户artifact依赖B账户UUID或不存在UUID。写入JSON成功后，删除A的源既找不到该边，检索也可能错误读到别的资源。

修订：引入tenant-scoped immutable node registry或分别建立typed edges。edge两端均用(realm_id,owner_id,node_id)复合FK，要求edge_kind和节点类型相容。对输入来源与派生依赖单独索引反向边。发布新增边与正文同事务，禁止客户端直接改边。循环检查不能靠普通CHECK跨行查询，应用在锁定发布边界中验证，或用受控存储过程/触发器维护无环约束。

边界：当前unique包含多个NULL列，普通Postgres UNIQUE通常不把NULL当相等，不能靠它保证“同一source边只一份”。可改统一source_node_id NOT NULL或每类型partial unique index。不因未验证而宣称已有数据重复。

验收：跨tenant、悬空、循环、错误类型、重复来源边分别以DB级负例拒绝。删除和纠错可以从任意source求出完整反向闭包。

证据：[旧稿 REPORT.md:60](../../architecture-v1/REPORT.md#L60)，[旧稿 REPORT.md:74](../../architecture-v1/REPORT.md#L74)，[旧稿 schema.json:466](../../architecture-v1/schema.json#L466)。源码：[schema.ts:1574](historical-local-source:4a780aa44fde1be4:1574)，[schema.ts:1593](historical-local-source:4a780aa44fde1be4:1593)。置信度：高：旧schema只含UUID数组。现有sources FK可核对。


## R4 · P1 · 原字节、规范化文本与旧UTF-16引用必须分开

SourceSpan只有utf8_bytes_nfc，不能同时表达保留的非NFC原字节。SourceRevision也允许没有record/asset parent。当前DayPage源跨度按JS字符串长度边界校验，至少不是可直接继承的UTF-8字节协议。

反例：视觉相同的é，NFD原文e+组合重音为3个UTF-8字节，NFC为2。emoji在JS中常占2个UTF-16 unit，UTF-8为4字节。沿用start/end可能截断码点或指向错误文字。

修订：SourceSpan改discriminated union：raw_utf8、normalized_utf8、legacy_utf16、time_ms、page_bbox。source revision固定representation、encoding、normalization、content hash和parent。文本跨度要求码点边界，OCR/time跨度按媒介定义quote_hash或segment_hash，不能统一拿文本hash解释。规范化创建新source revision并记录derived_from与转换版本。旧ref仅在能取得精确历史文本时换算，无法证明则legacy_unverified并禁止成为强事实依据。

边界：kind=transcript/OCR要求asset parent。raw_text要求record revision parent。normalized_text要求parent source。旧shape可接受无任何parent的转写，已用合成负例确认。

验收：Swift与TS共享NFD、emoji ZWJ、换行、中文、OCR页框、空转写fixture。引用点击必须取精确source revision，误边界/缺parent/错坐标类型应拒绝。

证据：[旧稿 REPORT.md:60](../../architecture-v1/REPORT.md#L60)，[旧稿 schema.json:24](../../architecture-v1/schema.json#L24)，[旧稿 schema.json:79](../../architecture-v1/schema.json#L79)。源码：[contracts.ts:197](historical-local-source:cffad6f2a6bc5b8f:197)，[memo-understand.ts:178](historical-local-source:23f606eeedd9aad2:178)，[memo-understand.ts:193](historical-local-source:23f606eeedd9aad2:193)。置信度：高：当前代码使用JS body.length，新草案声称NFC UTF-8。


## R5 · P1 · Memory确认要绑定主张版本、内容与适用时间

Claim schema没有version或content hash，而确认API要求claim_version，数据层没有承载该前置条件。单一status混合了证据新鲜度、用户采纳和争议状态。valid_from/to的timestamp也无法表达“最近”“周五”“2025年”这种未解析日期。

反例：用户确认偏好“安静环境”时模型重编译成“讨厌社交”，若沿用同claim ID就可能把新文本当已确认。“去年住杭州”与“今年住上海”也不该被标为互相矛盾。

修订：拆claim identity与immutable claim_revision。confirmation追加记录，绑定revision_id、content hash、evidence set hash、确认主体和时间，更新内容不继承确认。分开adoption_state、evidence_state、dispute_state。时间保留原表达、解析依据、IANA时区、精度和unresolved状态，另有valid time与recorded/superseded transaction time。明确“当时如何认为”和“现在怎样纠正”两种查询。矛盾比较先看主体/谓词/范围/有效期是否重叠。

边界：confidence不代表客观概率，也不能替代确认。用户自述高置信度仍需标明是自述，不能自动扩成诊断或永久人格。

验收：确认与内容更新并发返回409或确认旧版且新版本仍待确认。历史时点查询保留旧审计，当前查询只取有效更正。否定、假设、第三方引语、时间变化单独评测。

证据：[旧稿 schema.json:331](../../architecture-v1/schema.json#L331)，[旧稿 api-events.json:125](../../architecture-v1/api-events.json#L125)，[旧稿 REPORT.md:108](../../architecture-v1/REPORT.md#L108)。源码：[contracts.ts:86](historical-local-source:cffad6f2a6bc5b8f:86)。置信度：高：Claim缺少version，confirm接口要求claim_version。


## R6 · P1 · 执行开始要与授权撤销线性化，崩溃后进入对账

当前工具worker只claim pending/failed，running进程崩溃后不会被这条领取逻辑恢复。授权、连接、tool版本的检查与executor发送之间没有共享事务。固定lease只保护本地回执，不会撤回已发出的HTTP请求。

反例：工具执行已在外部成功，worker在写回执前退出。盲重试会重复发信，不重试则永远running。用户撤销通过后，旧worker还可能在检查后继续发请求。

修订：持久状态分proposed/approved/claimed/started/completed/unknown/reconciling，执行开始事务核对grant epoch、参数hash、连接版本、来源闭包、预算和fencing token，与撤销锁同一授权行。broker/gateway是唯一可出站路径，记录started后发送。reaper把过期claimed恢复，把过期started转unknown。有可靠provider幂等或查询回执才重试，其余等人工对账。停止与撤销需明确已started请求可能到达外部。

边界：网络发送与数据库事务不能构成原子提交。不能因为工具名列在retry-safe集合就假定提供方支持幂等。应由能力契约声明key保留窗口与对账接口，超过窗口同样unknown。本次所查Web执行路径与迁移未见独立tool outbox reaper，仍不排除未纳入仓库的外部运维。

验收：每个状态点杀worker。成功后超时、租约过期、撤权竞态和参数变更各有确定结果。断言最多一次业务副作用或明确unknown，不能要求网络请求恰好一次。

证据：[旧稿 REPORT.md:134](../../architecture-v1/REPORT.md#L134)，[旧稿 schema.json:712](../../architecture-v1/schema.json#L712)，[旧稿 api-events.json:151](../../architecture-v1/api-events.json#L151)。源码：[tools.ts:375](historical-local-source:9b1af5fb6a658dc4:375)，[tools.ts:412](historical-local-source:9b1af5fb6a658dc4:412)，[tools.ts:439](historical-local-source:9b1af5fb6a658dc4:439)，[tools.ts:474](historical-local-source:9b1af5fb6a658dc4:474)。置信度：高：当前claim条件与状态转移在源码可见。未知结果为设计必需。


## R7 · P1 · 授权范围必须覆盖派生内容的原始来源闭包

Grant只有allowed_source_revision_ids，无法表达用户明确授权未来某范围记录的常驻策略。另一个风险是仅检查摘要自己的ID，忽略摘要含有其他未授权来源。用户聊天文本也会成为出站资料，不能只审查笔记引用。

反例：用户只授权工作标签记录A，摘要B混入私人记录C。模型检索B后只检查B在allow-list就把C发送出去。或者用户纠正A生成A2后沿用A1授权，出站范围悄悄扩大。

修订：区分单次exact grant与用户创建的standing policy。policy selector和purpose/recipient受版本控制，selector只由用户设定。每次执行冻结匹配source revision集合，展开所有派生source leaves并证明是授权集合子集。会话消息、附件、检索结果和工具参数都纳入disclosure manifest。新revision默认不继承单次grant。standing policy可按预先说明的规则重新求值。grants带状态、created_by、revoked_at、expiry、connection version和scope hash。

边界：安装连接、保存内容、确认Memory均不等于出站授权。空scope含义必须显式，不能在不同adapter中分别解释成“无内容”和“全账户”。

验收：混合授权摘要、引用隐藏来源、纠错后新revision、聊天里复制私人内容、撤销standing policy后离线旧job分别被阻断或按明确批准范围执行。

证据：[旧稿 schema.json:522](../../architecture-v1/schema.json#L522)，[旧稿 REPORT.md:104](../../architecture-v1/REPORT.md#L104)，[旧稿 api-events.json:139](../../architecture-v1/api-events.json#L139)。置信度：高：Grant只有exact source IDs，和持续自动编译的语义尚未衔接。


## R8 · P1 · 删除要区分记录出现、内容和共享资产，清除前保留依赖索引

同账户按hash去重后，原件可能被多条记录或人工保存的副本引用。删除一条记录是否删除同内容所有出现，旧方案没有定义。若先物理删来源或SET NULL，清除worker会失去反向依赖线索。

反例：同一照片用于两篇日记，删除第一篇后GC删了对象，第二篇损坏。反过来，删掉raw行后source FK置空，旧摘要、向量和prompt缓存不再能关联清除。

修订：删除请求声明occurrence或content-everywhere范围。撤回事务先冻结deletion manifest，含source/resource/object/derived IDs与执行阶段，并立即拒绝该范围读与新发布。清除后保留最少无正文防复活标记。资产用reference edges加GC租约，引用检查与新manifest提交共享锁，不能用异步refcount单独裁决。会话引用卡、全文索引、embedding、备份与恢复副本都要列入阶段。

边界：“删除原记录”与“忘记AI理解”不同：后者可保留原件但撤回派生使用。彻底删除不保留可恢复正文审计。外部已发送副本和未联网设备只能报状态，不能宣称已擦除。

验收：共享资产一删一保不损坏。删除时并发新引用按明确策略拒绝或续存。先删源后仍能完成所有manifest阶段。备份恢复先重放删除账本，旧设备不得复活数据。

证据：[旧稿 REPORT.md:140](../../architecture-v1/REPORT.md#L140)，[旧稿 REPORT.md:164](../../architecture-v1/REPORT.md#L164)，[旧稿 REPORT.md:166](../../architecture-v1/REPORT.md#L166)。源码：[schema.ts:1580](historical-local-source:4a780aa44fde1be4:1580)，[0029_revisioned_attachment_sync.sql:811](historical-local-source:afdd54a7e5248588:811)。置信度：中高：删除语义是设计缺项。当前FK行为可核对。


## R9 · P1 · journal恢复需要前后镜像与外部文件冲突规则

只写“先intent、替换文件、标记提交、按op_id重放”不足以确定崩溃后哪份是用户最新内容。一日文件含多条memo，重放整个文件可能覆盖准备之后的另一条编辑。进程内串行不覆盖外部编辑器与文件同步。

反例：intent准备后外部编辑器修改了同日文件，恢复程序把旧after-image重新写回。或者raw替换成功、outbox写失败，重启只见新raw而没有待发操作。

修订：journal记录schema、realm、op_id、目标day keys、每个文件before_hash/after_hash、稳定revision和manifest，先写入durable intent及受保护after-image。文件替换在现有NSFileCoordinator语义中比较前像。恢复时actual=after则补提交，actual=before则完成一次，其他hash进入conflict recovery，不能覆盖。多文件迁日列出所有步骤及可重入顺序。定义文件和目录持久化语义、清理安全点及损坏journal隔离。

边界：当前atomicWrite已经使用NSFileCoordinator，不应重复发明一套只管进程内的锁。磁盘写atomic不等于已经做过断电耐久性验收。本次不改变raw格式或vault。

验收：对intent、临时文件、replace、outbox和commit marker每一步注入崩溃，叠加外部编辑与日迁移。恢复后的raw和op集合等于有效操作全集，冲突双方字节保留。

证据：[旧稿 REPORT.md:54](../../architecture-v1/REPORT.md#L54)，[旧稿 REPORT.md:152](../../architecture-v1/REPORT.md#L152)。源码：[RawStorage.swift:431](historical-local-source:ffeae461615c95c0:431)，[RawStorage.swift:457](historical-local-source:ffeae461615c95c0:457)，[RawStorage.swift:1066](historical-local-source:ffeae461615c95c0:1066)，[SyncOutboxStore.swift:75](historical-local-source:7fd4575c16ce0e9d:75)。置信度：高：当前raw与outbox分写可见。新journal持久化次序未定义。


## R10 · P2 · 把缓存策略与契约边界写成可实施的表

旧方案提到缓存但没有区分权威离线outbox与可丢弃派生缓存，也缺少payload、深度、扇出和作业预算的上限。不能让“清缓存”顺便删除唯一未同步原件，或让无限依赖闭包耗尽数据库。

反例：浏览器配额满后把outbox与缩略图一起LRU淘汰。长会话摘要缓存换模型后复用。有环或超大关系导致一次删除递归失控。

修订：交付每层cache的tenant/version/policy key、命中校验、invalidation、容量、淘汰和离线语义。outbox/未同步原件属于durable obligations，禁止LRU。缩略图和可重建索引可丢弃。API定义正文/批次字节、引用数、工具参数、JSON深度及job预算上限，超限保留原记录并暂停理解。依赖清除分批但先全范围逻辑撤回。预算超限不能偷偷截断证据后照常发布。

边界：容量和延迟目标应由真实账户分布与设备测量决定。报告可以提出试验起点，不能自评95分或把合成模型检查当性能基准。

验收：缓存压力与配额错误时未同步数据不丢。换用户/模型/Skill/授权策略不能误命中。单条巨大输入、超深工具JSON、超扇出依赖图均有明确错误/延后状态。

证据：[旧稿 REPORT.md:28](../../architecture-v1/REPORT.md#L28)，[旧稿 REPORT.md:160](../../architecture-v1/REPORT.md#L160)，[旧稿 schema.json:331](../../architecture-v1/schema.json#L331)，[旧稿 schema.json:712](../../architecture-v1/schema.json#L712)。置信度：高：文档未给容量、key规范、分层淘汰和校验责任。


## 本轮可复现检查与官方依据

`model_checks.py` 运行了 10 个离线设计探针，结果见 `model-check-results.json`。五个不完整或矛盾的对象通过旧 JSON Schema，越界 confidence 作为对照被拒绝。其余探针复现编号提交反序、可变head快照漂移、NFC字节差异和撤销时序反例。这些只证明草案形状约束和抽象模型的边界，服务端仍可能有额外校验，不能称为生产漏洞复现。

Postgres 文档说明 sequence 的独立并发行为、普通查询的可见快照，以及复合外键和NULL唯一性的规则。同步需要的“已提交前缀”由本报告从这些约束推导，不是平台自动提供的能力。[Sequence functions](https://www.postgresql.org/docs/current/functions-sequence.html)、[Transaction isolation](https://www.postgresql.org/docs/current/transaction-iso.html)、[Constraints](https://www.postgresql.org/docs/current/ddl-constraints.html)。

Unicode规范解释规范等价文本为何可以有不同的二进制表示，据此建议原字节与规范化source分离。[Unicode normalization](https://unicode.org/reports/tr15/)。HTTP规范分别约束private/no-store等缓存行为，但它们不能代替应用自己的IndexedDB、内存及模型结果权限检查。撤权也不自动消除所有历史副本。[RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html)。

所有官方资料于 2026-10-30 查阅。尚未执行真实Postgres双连接调度、跨节点cache、worker崩溃、iPhone断点续传或设备密钥恢复。相应验收条件写在每项发现中，落地后需要单独取证。
