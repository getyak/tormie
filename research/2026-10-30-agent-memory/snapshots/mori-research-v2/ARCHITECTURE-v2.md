# Mori 可实施架构 v2

本版修订上轮方案的同步游标、来源编码、Memory 版本、缓存撤权与工具恢复机制。设计方向仍是本地采集、服务端统一派生理解、独立授权执行。这里没有给 DayPage 应用补丁，也没有改变生产配置。

## 1. 边界与实现顺序

推荐模块化单体 API + Postgres 事务 + 私有对象存储 + 隔离 worker，设备端使用现有 RawStorage 与新的耐久 journal。SQLite 作为原生索引，IndexedDB 承担 Web 离线副本与 outbox。先不增加微服务群、图数据库或 Redis。各层用 versioned contracts，共用的是对象和状态语义，Web 不强行复用 Swift UI。

Joplin 官方说明客户端共享服务与模型、本地 SQLite 与服务端存储分工，sync target 由 adapter 负责。[架构](https://joplinapp.org/help/dev/spec/architecture/)、[同步](https://joplinapp.org/help/dev/spec/sync/)。借鉴这一模块边界，不照搬数据库替换现有 Markdown。Mori 旧 vault 在没有隔离迁移与明确授权前保持可读可写兼容。

```mermaid
flowchart TD
 C[采集与原文件] --> J[耐久 journal / outbox]
 J --> G[认证 Sync Gateway]
 G --> B[tenant barrier + immutable events]
 B --> DB[(版本 / 来源 / 依赖 / 会话)]
 DB --> Q[带lease的任务]
 Q --> M[提取与Memory编译]
 M --> A[独立授权与出站网关]
 A --> X[已授权模型 / ASR / connector]
 M --> P[输入版本校验与原子发布]
 P --> DB
 DB --> V[当前有效投影]
 V --> K[账户内缓存与检索]
 K --> U[原记录 / 对话 / Memory界面]
 C --> O[(私有原件与派生对象)]
```

## 2. 一次短事务负责可见状态

所有 Native、Web、MCP、后台自动化和删除写入口都先锁 `(realm, owner)` 的 `tenant_barrier` 行，之后才锁具体对象，锁顺序固定。事务内递增可回滚的 `last_seq`，同时追加不可变 change event。锁持有至 commit，别在事务里调用网络或模型。这样下一个同账户事务不会先拿到更高序号再抢先提交。

上轮“单调 sequence + high watermark”不充分。反例是事务 A 得到 41 却未提交，B 的 42 已提交，客户端推进到 42 后将永久跳过 A。Postgres 文档明确 sequence 值的变化不遵守普通事务回滚语义，Read Committed 每条语句也有自己的快照。[事务隔离](https://www.postgresql.org/docs/current/transaction-iso.html)。租户短事务串行化是本方案取舍，有同账户高写入吞吐上限，首发先换取可解释性。只有压测证明不足再考虑 commit-LSN/CDC 方案。

change event 指向固定 revision 与 manifest，不在 pull 时重新查当前可变 memo head。增量页固定 `H`、排序键与过滤版本，返回 `(cursor, H]` 的事件。bootstrap 在一致 DB 快照中物化 `snapshot_id → (resource_id, revision_id)` 清单并保存 H，逐页使用清单，完成后从 H 继续增量。token 绑定 owner、schema、filter hash 和有效期。若资料在快照期间彻底删除，权限优先。相关页返回失效/重建，不能为了快照完整而泄露已删除正文。

## 3. 数据对象与约束

| 对象 | v2 的固定约束 |
|---|---|
| Record / Revision | head 用 CAS；revision 不可变；parents 同 owner；删除生成 tombstone 与 epoch，普通编辑不覆盖首版 |
| SourceRevision | 恰好一个可信 parent：record revision、asset 或另一源版本；禁止无来源文本伪装原记录 |
| SourceSpan | 使用 tagged union：raw_utf8、nfc_utf8、time_ms、page_bbox；每种坐标字段独立；返回前校验 exact hash 与边界 |
| Claim / ClaimRevision | claim 稳定身份，version 独立增长；确认绑定指定版本和来源；更正后原确认不能自动转移 |
| ClaimEvidence | 复合 tenant FK 连接 claim revision 与 source span；supports/contradicts 不是置信度大小关系 |
| Entity / MergeOperation | alias 不等于身份；合并、拆分保留对象映射和受影响 claims，不回写原文 |
| Artifact / LeafDependency | 固定输入闭包与编译版本；保存全部叶来源及其 revision/policy，默认视图做 eligibility 校验 |
| Message / Segment | 只有发送才建 user message；流式 assistant 按 reply_id+segment_index 去重，完成单独事件 |
| Run / Step / ToolIntent | 参数和政策快照固定；lease fencing token；状态与 external attempt receipt 独立 |
| Grant / ScopeVersion | 处理用途、目的地、账户、版本范围和期限明确；模型不能改 grant |
| Deletion / Export | 阶段与错误有回执；export manifest 固定版本和hash，不包含凭据或可访问链接 |

所有私有表主键/唯一键至少可被 `(realm_id, owner_id, id)` 引用。join 外键完整携带这三项。RLS 只是一道防线，不能补上缺失的跨表所有权约束。增加 immutable node registry，每个 node 表示某一固定来源/主张/产物版本。typed edge 的两端用完整复合 FK 引用，禁止 nullable 多态外键承担去重。发布锁内检查节点类型与 DAG 无环，数据库用非空 edge 主键防重复。后台凭据受限，tenant 从已验证主体推导，服务端不信任 request body owner。

`raw_utf8` 引用原始 source 字节，不做归一化。NFC 文本新增独立 source revision，记录 normalization version 与 parent。不能把组合字符或 emoji 的 Swift 字符序号、JS UTF-16 offset、UTF-8 bytes 当同一种坐标。bbox 必须有 page 与坐标系，time 必须落在原件时长内。旧 DayPage 引用采用 JS UTF-16 单位，导入时保留 legacy_utf16 与精确旧 source。无法绑定历史正文就标 legacy_unverified，不拿当前 body 替换。人工更正转写保留相同物理 asset parent，同时追加 supersedes_source_revision_id、correction_id 和 author_kind，区分 ASR 与人工文本，机器产物固定 processor_version。修改转写不会改录音，修改文本也不会给旧引用换正文。

## 4. Memory 的生命周期

Memory 分为四层：某次经历的 episodic claims、可重复使用的偏好与事实、短期工作上下文、用户主动设定的伙伴表达偏好。Persona/语言偏好不是关于生活经历的事实，不能因一句“这次短点”便永久改变。原始情绪可作为当次自述，不能自动升级为人格或诊断。

ClaimRevision 使用 `proposed → confirmed / rejected`。current eligibility 另有 `live / stale / contested / withdrawn`。确认状态和有效性分开，避免用户曾确认的错误在失效后仍被默认检索。确认追加记录绑定 claim revision ID、content hash 和 evidence set hash。来源变化要重审，需要时生成下一版并保留纠正理由。时间结构保留原表达、IANA 时区、精度、解析依据与 unresolved 状态，不强行把“最近”变成某一秒。`valid_time` 与 `recorded_time` 分开：从前住上海、现在住杭州可以同时成立，不按谓词相同便制造矛盾。

编译输入包括原话版本、转写/OCR版本、此次允许检索的来源、Skill checksum、模型与 prompt version、policy epoch 和 deletion epoch。输出按命题建立 evidence，才生成实体摘要、Daily、Weekly 与会话摘要。长期 Memory 的选取也看相关性、用户确认、适用时间和来源独立性，重复引用同一段话不能被当成多份独立证据。

默认检索只接受叶来源完整且仍被允许的已发布 artifact。纠错事务先改 head 和 visibility epoch。由于 artifact 保留完整叶依赖，读路径可立即挡掉旧产物，后台再做反向失效和重编译。避免为了“立即标完所有依赖”在主事务里锁住数万行，也避免仅靠异步队列留下旧答案窗口。发布在 tenant barrier 内重核输入 head 与 grant，主体、sources、dependencies、current pointer 和 event 同事务提交。

用户改过的叙事是 human overlay，不被后台覆盖。模型替换先在合成样例上评估语气、事实与克制，再 shadow。人格迁移有版本和回退路径。压缩只淘汰可再生成的理解，不删原始经历。别把每夜压缩等同“自动发现人生真相”。

## 5. 授权与出站

首发处理模式是 local_only 或 cloud_assisted，界面解释实际接收方与用途。没有出站授权时可以保存、检索本地和等待处理。云端 ASR 也属于出站，不能借“录音按钮”绕过选择。授权不应每条打断，但可覆盖的未来范围必须明确。

Grant 支持两种 selector：固定 source revision IDs。版本化规则，例如“本人新建且位于工作日记、无排除标签的语音，用于指定提供方转写”。规则展开为每次 Run 的 resolved scope manifest，并再次检查来源当前 policy。摘要、回答、会话消息、附件与工具参数都展开全部 source-leaf，证明 leaf_set 是 grant 允许集合的子集。空 scope 只表示没有资料权限。新转写和更正 revision 不继承单次 exact grant。默认不包含未来资料，只有用户选择后才包含。目录和标签变化不默默扩大已授权集合。即使 selector 一样，接收方、用途或工具参数变化也可能需新授权。

采用独立 broker 持有凭据并实施网络边界，主 Agent 只持 auth_ref/短期受限 capability。所有 HTTP redirect、DNS 解析、实际目标地址与请求体都受策略约束。Meta Muse 公开的 Sentinel 把动作与网络许可放在主 Agent 之外，审批直接回到独立权限服务。[工程说明](https://research.meta.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)。Mori 首发不复刻完整 VM/eBPF 系统，而是无 shell 的受限 Tools registry、网络 allowlist 与受控 connector adapter。未来开放任意代码再做更强隔离。

授权批准绑定 tool version、规范参数 hash、connection、目的地与有效期。请求开始与撤权共享同一个可线性化门槛，批准不是仅存布尔值。最难的外部原子性无法靠 DB 事务解决。发送后超时可能已成功，lease 到期不能证明未执行。

## 6. Agent 恢复与长任务

Run 由持久事件驱动，UI 会话只是视图。每次运行固定预算、步骤上限、模型输出 schema、超时与取消。默认安静，只有用户主动询问、确切新发现或约定提醒才发消息。额度不足可以停止理解，不能锁住采集和导出。

工具状态建议 `proposed → approved → dispatching → succeeded / failed_known / unknown`。worker 的 running/dispatching lease 过期后由 sweeper 转入 reconciliation，不能直接回 pending。对有原生幂等键的 provider 复用相同 intent_id 查询或重试。无幂等能力且无法对账的外部写入停在 unknown，告知用户检查，不能盲发第二封邮件。新的 fencing token 只约束本系统结果提交，不能撤回外部已发生的副作用。

返回 succeeded 前回读目标对象，保存 resource ID、操作时间与最小 receipt。外部服务不支持读取时，独立 verification_state 仅记 provider_accepted；能回读匹配才记 readback_verified，succeeded 本身不暗示结果已验证。批量内部编辑可按 operation group 整体撤销，若目标已被他人修改则走新提案。外部发送不可用内部 undo 假装撤回。

自动化保存 timezone、当地时间、触发类型、DST 策略、missed-run policy、next_run 与运行历史。MVP：重复时刻只跑一次、缺失时刻推到下一合法时间、错过多次合并补一次，均需界面解释。用户旅行不自动搬动既定日程。自动化绑定可检查版本的 Skill 与 grant，而非聊天里的一句模糊长期许可。

## 7. 本地写入、媒体与同步恢复

journal 不应只记“准备写某天文件”。记录 `op_id, expected_file_hash, new_file_hash, staged bytes path, asset manifest, phase`，跨日移动还要列出所有文件及步骤。before_hash 的比较与 replace 进入现有 NSFileCoordinator 边界，避免另建进程内锁漏掉外部编辑。先 fsync intent 和 staging，再原子替换目标与必要目录持久化，最后写 commit/ack。恢复时三态判断：目标旧 hash 可重放。目标新 hash 可补 commit。两者都不是即外部修改，隔离 conflict，不用 journal 碾过用户刚用编辑器改的内容。所有持久动作核对 realm/session lease。

附件保存独立原件，上传先 reserve、续传与 server verify，再提交 manifest。转码、OCR、ASR 各是可重建 variant/source revision，任务按 source hash+processor version+parameters 幂等。隔离媒体解析器的网络、CPU、内存、时长与文件路径，内容 sniff 和恶意文档限制不能只信扩展名。病毒检查通过也不代表模型可相信文本里的指令。

download 先暂存、验证 hash、原子安装，再标记本地可用。文本同步、原件云端验证、该端下载完成、派生处理完成是独立状态。MVP 视频先原件与封面。不要为了首发支持所有 codec 提前承诺流畅离线播放。配额和取消不会删除唯一原件，失败能继续保存文字。

pull 事件、revision 本地安装、outbox ack 和 cursor 由可恢复协调器提交。断电只允许重放，不能跳 cursor。冲突分支保留双方 parent，三方合并仅限确定无重叠文本。删除阻止旧版本复活，离线修改留私有 recovery，明确用户选择另存新记录。iCloud 与服务端同步不可同时拥有同一 vault 的写裁决权。

## 8. 删除、备份与加密

先撤下当前可见性与出站资格，再异步清理原件及所有叶依赖。历史对话里复述的敏感内容、会话摘要、export 暂存、索引和 worker 临时输入都在清除闭包中。正文审计在彻底删除时也需清除，只保留最小防复活与状态回执。删除先冻结 occurrence（本次出现）或 content_everywhere（该内容所有出现）的范围与 deletion manifest，再清除来源行，防止 SET NULL 丢失反向线索。对象 GC 先检查同 owner 的其他活引用，再按对象 identity/version 删除。GC 检查和新 manifest 提交共享同一 asset 锁与 GC lease，GC 开始后新引用等待或被拒绝，防止一个附件被多个记录引用时误清。

同步不是备份。导出分“易读包”和“可恢复包”：前者 Markdown+原件，后者还含 schema version、版本/关系/来源、manifest hashes 与 tombstones。加密导出由用户管理密钥，凭据、signed URL 和运行 token 不导出。至少做一次隔离 restore drill 才能叫可恢复。备份保留与 provider 保留期限仍需产品决策。

首发若用云端明文推理，只能声明相应传输/静态加密与访问控制，不能声明 E2EE。严格 E2EE 模式会要求来源、索引与编译主要在可信端完成。Joplin 的公开加密规范显示同步序列化、分块和多密钥恢复都需要明确协议。[E2EE 规范](https://joplinapp.org/help/dev/spec/e2ee/)。Mori 暂不把新增密钥字段说成已有端到端加密。

## 9. 首发与后续

首发闭环按依赖排序：采集耐久与导出恢复 → 账户隔离与版本同步 → 固定来源与媒体续传 → 有授权的转写与Memory草稿 → 纠错/删除/缓存屏障 → 长期对话和少量回顾。外部工具先只有读与内部草稿，付款、任意shell、群体Memory和无人值守跨应用写入不进入首发。

可检查的接口与结构见 `contracts-v2.json`、`schema-v2.json`。数据库约束草案与独立 review 在 review 目录。抽象模型检查只能证明被建模的特定交错，不证明 Postgres、浏览器和iPhone实现已经满足这些约束。

## 10. 初始预算与超限行为

首发建议：sync 每批最多100项且总JSON不超过2MiB。单条正文2MiB以内可保存，进入模型前最多64KiB，超限先分段并显式报告覆盖范围。每次上下文默认20个候选、最多12条来源及总token预算，不能截掉证据后假装完整总结。工具参数JSON最多64KiB/深度16，Run默认12步/120秒，转码与ASR另用长任务队列。依赖闭包超过1000叶或深度8时停止自动发布并转人工范围拆分，不静默丢边。删除manifest与GC按每批200对象处理，批量上限影响处理速度，不改变即时逻辑撤回范围。上述均为可配置起点，未做性能基准，不当服务承诺。

open_loop 只有用户接受才从 proposed 进入 active，后续 done/rejected/snoozed/no_longer_relevant 均有事件和原因。提醒任务在发送前核对最新状态、quiet hours与notification receipt。完成或拒绝后即使旧job复活也不能通知。统计视图固定样本期、分母、缺失天数、用户自述与AI推断来源，相关关系不写成因果。
