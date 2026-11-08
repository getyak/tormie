# 缓存与一致性设计 v2

MVP 使用设备读模型和账户内查询缓存，先不增加 Redis。缓存可以丢，原记录和未同步操作不能丢。用户纠错、撤权与删除改变的是“哪些内容还能被使用”，必须由读取权限和版本屏障保证，TTL 到期只是清理手段。

本文是 Mori 的推荐机制，未在 DayPage 实装或压测。数值为初始设计预算，需按设备和数据量校准。

## 分层与键

| 层 | 缓存内容 | 键与有效性 | 初始预算和淘汰 |
|---|---|---|---|
| 内存 UI | 时间线一页、图片解码、当前对话 | realm/user/session generation + entity ID + revision | 按字节 LRU，图片解码约 32–64MB；后台收缩，勿逐条全库解析 |
| 原生 SQLite 读模型 | 日期列表、FTS、下载状态 | vault generation + schema version + raw commit watermark | 可重建；journal/outbox 不在可驱逐缓存目录 |
| Web IndexedDB | 已下载记录、对话草稿、outbox、媒体块索引 | 独立账户 namespace + schema generation；每次写入核对 active session generation | 草稿/outbox 为耐久数据，不能 LRU；大媒体可单独回收，驱逐风险必须展示 |
| 服务端查询缓存 | ID 列表、计数、候选来源 ID | tenant + ACL epoch + visibility epoch + query hash + view version | 默认 15–60 秒；强一致权限元数据从主库读；初期可不缓存 |
| Memory/回答缓存 | 已发布产物或内部推理结果 | realm_id + owner_id + input closure hash + Skill/model/prompt version + processing grant fingerprint | 显式版本命中；不允许跨账户语义回答复用 |
| 向量/全文索引 | 固定来源版本的片段 | owner + source revision + embedding model/version/dimension | 派生索引；返回候选后再检查可用性，不把相似度当权限 |
| 私有媒体 | 原文件/缩略图本地副本 | tenant + asset ID + immutable hash + variant version | 用户选择离线保留；先回收可重建代理，原件唯一副本不得驱逐 |
| 公共 CDN | 字体、图标、应用脚本 | 公开 build content hash | 可长期 immutable；不包含私人正文、音频和 signed URL |

所有键用明确分隔和规范编码，不能简单拼接可变长字符串。私密 query 用账户密钥 HMAC 或只在内存存，避免普通哈希留下可离线枚举的敏感问题。权限键包含用途，不能把“允许本地搜索”缓存成“允许把搜索结果交给云模型”。

## 读取与失效

服务端先验证会话，读取 tenant barrier 的当前 ACL/visibility epoch，再查缓存。缓存只是一组候选 ID。最终正文查询在一个一致 DB 快照中联合核验当前 epoch、权限和 source-leaf eligibility，防止旧摘要绕过删除。MVP 不在 Redis 中缓存最终可直接返回的私人回答。某个请求在删除之前已进入执行阶段，可能仍在网络途中。撤权不能追回已发出的字节，返回状态要明确这一边界。

修改原记录的事务更新 source head 和 visibility epoch，追加 change event 与 outbox。默认 Memory 查询要求其所有叶来源仍被允许，来源修订也符合当前编译策略。这样即使物理失效任务还未遍历全部依赖，旧结论也不能进入新回答。反向依赖 worker 负责重建和回收，不能独自承担即时权限保证。

同一会话的写响应携带 `min_visible_seq`。随后的读请求带上它，只从主库或已追上该序号的副本读取。不能从 lagging replica、旧内存页或过时查询缓存回答。用户自己的刚保存、纠错和删除必须 read-your-writes。跨设备在 pull 收到事件后采用相同规则。尚未联网的设备只能显示“截至上次同步”，不能声称已知云端撤权。

客户端接收变更时先提交数据与 cursor，再发布 UI 通知。在 actor/事务内比较 generation。旧账户的异步图片解码、搜索和网络结果都不得回写当前状态。多 tab 用 BroadcastChannel 传播 generation，只作快速通知。事务中的 active-account 元数据比较才是最终门槛，不能只靠一把可能丢失的浏览器锁。

## HTTP 与应用缓存分开

私人 API 返回 `Cache-Control: private, no-store`，避免通用 HTTP 缓存存储。应用自行管理的离线副本必须有明确开关、账户分区和删除路径，不能以“HTTP 设置了 no-store”假装 IndexedDB 也会自动清除。正文 ETag 绑定固定版本，可由应用保存后以 If-None-Match 校验。304 前仍需认证和当前可见性检查。

媒体默认走认证下载网关，可在设备受保护目录保存。短期 signed URL 是 bearer capability，在有效期内通常不能凭数据库行删除立即收回，故不能作为“即时撤回”方案。严格模式要求每次媒体请求经鉴权网关，明确禁止共享缓存，读取前检查 tombstone。原件存在已经授权的离线设备上则只能待其上线清除。任何 URL 都不进入遥测和错误预览。

RFC 9111 区分 private、no-cache 与 no-store，并指出 HTTP 指令并不足以保证隐私，应用对已取数据的使用还需自己定义。[HTTP 缓存规范 §5.2、§6、§7](https://www.rfc-editor.org/rfc/rfc9111.html)。这里的应用缓存方案是设计推断，不是 RFC 自动提供的能力。

## 模型缓存与上下文

稳定系统提示和公开 Skill 描述可以使用提供方支持的 prompt cache，但私人来源不是可跨用户复用的公共前缀。每轮按当前允许范围重新装配上下文。缓存命中前仍检查 source revision、grant 与删除 epoch，不能因 token cache 命中跳过筛选。若提供方的保留策略不满足用户要求，该提供方不可选。“不训练”与“零保留”分别核实。

Tolan 的公开工程案例说明它每轮重组上下文，而不是延用整段旧上下文。[Tolan 工程案例](https://openai.com/index/tolan/)。Mori 借用的是重新核对输入的机制，不照搬数据库，也不把对方自报延迟当本产品指标。

## 检索与向量索引

首发先做权限内 FTS + 日期/实体过滤，在每账户较小数据集上 exact vector search 可作为后续实验。没有跨租户 ANN 全局 top-k 后再在业务层删结果的路径。pgvector 官方说明共享近似索引会相互影响召回和速度，过滤也可能导致结果不足。存在 partition 与 iterative scan 等方案，但版本与数据分布需要实测。[pgvector filtering / multitenancy](https://github.com/pgvector/pgvector#filtering)。

索引更新暂时落后时，已删除/过时片段必须通过主库 eligibility 排除，必要时补取候选。无法找到足够有效证据就明确少答或不答，不用全库查询兜底。中文分词器、emoji 和 NFC 测试纳入跨 Swift/TypeScript fixtures。没有合适中文 FTS 配置时先提供可解释的字面搜索，不假称语义查全。

## 故障与成本

同键构建使用 singleflight 和短期租约，失败不缓存私人内容到公共错误对象。大范围失效采用新 generation，在当前请求中即时拒绝旧版本，再分批重建。不要纠错一次便全账户重做 embedding。首页只预取下页元数据和临近缩略图，视频不自动下载。媒体转码/ASR 与聊天分优先级，额度不足仍能保存和导出原记录。

Redis 后续只用于压测证明有价值的跨实例短缓存与限流。Redis tracking 有失效通知机制，但断开连接、通知丢失和应用键范围仍需处理。它不能替代 DB 中的权限屏障。[Redis client-side caching](https://redis.io/docs/latest/develop/reference/client-side-caching/)。初期省下一个缓存服务，也省下另一套权限和删除副本。

## 验收

必须实测 A/B 账户同 ID 不串缓存。搜索开始后切账号旧结果不出现。纠错后马上问同问题不会命中旧结论。撤销 grant 后有缓存也不会出站。删除与 cache-fill 并发不复活。副本落后不能忽略 min_visible_seq。Web quota 错误不丢已确认草稿。媒体 URL 到期与断网恢复不误报同步完成。`model-checks.json` 只覆盖其中的抽象反例，真实 DB、浏览器和设备测试仍待实施。
