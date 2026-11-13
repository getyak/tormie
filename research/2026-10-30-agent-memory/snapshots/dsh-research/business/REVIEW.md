# Mori 业务 Agent Loop 与 DeepSeek Harness：边界评审

建议保留 Mori 的业务编排和数据权威，先用独立模型 adapter 试验 DeepSeek。DSH 可以作为下一阶段的受限 worker 候选，当前不宜成为产品内核。模型的思考能力、开发宿主的工具循环、产品对资料和行动的管理，各自解决不同问题。选择模型无需先更换业务编排。

这是研究与设计建议，没有安装 DSH、调用付费模型、接入真实日记、启动产品 worker、改动 DayPage 仓库或执行迁移。PoC 矩阵列的是未来应验证的条件，本轮没有运行这些测试。Mori v2 本身是尚未实施的方案，DayPage 的 Accepted ADR 也不能充当当前实现已通过验收的证据。

## 证据与判断范围

本评审读取 Mori v2 的 REPORT、ARCHITECTURE、CACHE-SPEC 与 contracts；只读核对 DayPage 在分支 `codex/design-core-input-refinement`、HEAD `243e7c537d23eaf0536e1b51b73e4435fb166224` 的 ADR-0014/0018。前者限定 DSH 为开发 Agent Team 的可选宿主，明确不替换 `agentry/`；后者把 Run、Artifact、Approval、执行 outbox 的权威放在后端，同时保留本地采集。后续方案应延续这些边界。[ADR-0014](https://github.com/getyak/daypage/blob/243e7c537d23eaf0536e1b51b73e4435fb166224/docs/architecture/decisions/ADR-0014-deepseek-harness-host-adapter.md)、[ADR-0018](https://github.com/getyak/daypage/blob/243e7c537d23eaf0536e1b51b73e4435fb166224/docs/architecture/decisions/ADR-0018-backend-first-agent-data-plane.md)。

DSH 固定评审点为官方仓库 commit `f3803c96974ad4a94195fb97e5c637e9c2a3afe3`。本分报告没有独立检查其内部实现；具体 API 和插件名交由同轮源码研究核对。官方安全声明将它列为未经安全审计的 developer preview，并要求不要把它作为不可信任务的唯一安全控制。[DSH Safety](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/SAFETY.md)。以下 worker 契约均为 Mori 需要的契约，不宣称 DSH 已原生满足。

## 三种循环怎样分工

| 层次 | 输入与输出 | 权威和寿命 | 在 Mori 的位置 |
|---|---|---|---|
| 模型深度思考 | 当前请求上下文 → reasoning、文字、工具调用提议 | 一次协议会话；没有资料授权、确认 Memory 或执行行动的权力 | 用于难例推理，按任务选择 effort 和预算 |
| 开发 harness | 开发任务 → 文件修改、命令、计划、会话轨迹 | 开发工作区和操作者策略；可持有代码工具 | 继续承担开发宿主；产品研究不自动扩大其权限 |
| 业务 Agent Loop | 版本化业务事件 → 派生产物、提案、审批、执行回执 | 跨进程、跨设备、跨日；资料范围、当前有效性和行动状态由产品后端掌握 | 保留为产品主循环；可替换模型或 worker |

具象例子是用户纠正“我已经搬离上海”。模型可以改写回答，harness 可以继续对话；业务循环还要追加来源版本、撤下旧 Memory、挡住旧缓存和提醒、处理正在运行的任务，并保留用户曾确认过哪一版的记录。再长的 reasoning 也不能完成这些数据事务。

## 三条选择

**A．业务编排保持独立，只接 DeepSeek 模型 adapter。推荐先做。** 继续用 Mori 的 Run/Step、Job、Scope、Artifact、ToolIntent；adapter 负责协议转换、流式输出、用量和 continuation。优点是替换范围小，可以直接比较模型质量与成本。代价是工具循环与恢复仍需自行实现。首个实验宜采用合成日记、明确选择的来源、无外部写入，先比较无工具的结构化理解，再测 domain tool 循环。

**B．DSH 作为受限 worker，只暴露领域工具。保留为对照实验。** Mori 在独立进程或受限容器里启动固定版本 worker，授予本次输入和少量 domain capability。DSH 不持数据库管理权限、用户连接凭据或原件目录。它只能读已允许版本、提交候选产物与行动提案；Mori 验证和发布。是否存在足够小且可关闭默认能力的嵌入路径，必须以源码及启动清单证明。不能将开发用 `standard/code` preset 直接搬进产品。

同轮源码研究已确认官方提供独立进程、stdio JSON-RPC 的 SDK 路径，因此选项 B 有具体研究入口。`sdk-minimal` 的默认 persona 仍是 coding agent，权限是 `danger-full-access`，名称中的 minimal 不表示已收紧产品权限。[预设说明](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/bundle/sdk-minimal/README.md#L10-L12)。它也发现 `sdk-minimal` 默认启用 `session-log-deepseek`。该插件可随模型请求上传原始 canonical session header/events，与裁剪后的模型输入分开；停用后重新启用还能补传停用期间事件。产品 worker 必须从启动组合移除它，并由网关拒绝 `dsh_session_log` 及未申明扩展字段，不能只关一般 telemetry。[官方 SDK 路径](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/docs/architecture.md#L41-L47)、[默认组合](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/bundle/sdk-minimal/cordis.patch.yml#L17-L24)、[日志插件说明](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/session/session-log-deepseek/README.md#L28-L51)。这些是源码研究的交叉证据，尚未以运行时验证移除效果。

**C．让 DSH 直接管理产品会话、Memory、权限和长任务。当前不选。** 开发会话的持久性并不证明租户隔离、删除闭包、纠错事务或外部动作对账。采用此路还要证明它能承载全部领域不变量，并承担 preview 升级迁移。即使最终把这些能力加成插件，也可能只是把既有业务编排搬到一个更大的宿主里。只有出现难以通过 A/B 获得的产品收益，并通过所有硬门槛，才值得重新评审。

选择矩阵见 `decision-matrix.json`。不计算带伪精度的综合评分；任一隐私、数据丢失或重复副作用门槛失败，都不能由任务成功率抵消。

## 推荐架构

```mermaid
flowchart TD
  C[本地静默采集] --> J[耐久记录 / 同步事件]
  UI[长期对话与范围选择] --> API[认证业务 API]
  J --> API
  API --> DB[(业务权威库：版本 / grants / runs / jobs)]
  DB --> Q[持久 Job 调度与预算账本]
  Q --> CX[每请求 Scope 与 Context 构建]
  CX --> A[选项 A：模型 adapter]
  CX --> B[选项 B：隔离 DSH worker]
  A --> E[出站网关：当前授权 / 用途 / 接收方]
  B --> E
  E --> P[已允许的模型服务]
  B --> T[受限 Domain Tools]
  T --> API
  A --> V[候选产物：Schema / 来源 / 版本验证]
  B --> V
  V --> COM[tenant barrier 内重核并原子发布]
  COM --> DB
  DB --> R[当前有效读模型 / 缓存]
  R --> UI
  V --> I[ToolIntent 提案]
  I --> H[独立批准与执行 outbox]
  H --> X[凭据 broker / connector executor]
  X --> REC[accepted / readback / unknown 回执]
  REC --> DB
```

图中的隔离、网关与事务是 Mori 的责任，不能只靠 prompt。普通 domain tool 调用也经过业务 API 的当前权限检查。worker 不得通过自带 HTTP、shell 或插件渠道绕行。出站许可与结果发布检查处于不同时间点，两处都需校验。

## 业务状态机与安静体验

采集、理解、外部动作使用独立状态，避免一个“完成”同时代表三件事。保存成功只由耐久采集确认；未授权云处理、模型额度耗尽或 worker 重启，不应拖住保存与导出。点击记录只附引用草稿，用户发送后才能触发问答生成。已授权的后台理解可以无消息地推进，Memory 草稿也不自动成为已确认事实。

```mermaid
stateDiagram-v2
  [*] --> queued: 合法业务事件 / 用户发送
  queued --> preparing: Job 租约与预算预留
  preparing --> blocked_policy: 授权或来源不可用
  preparing --> running: 冻结当前输入 manifest
  running --> waiting_approval: 具体行动提案
  running --> waiting_job: 媒体或分段任务
  running --> validating: 候选产物
  running --> paused_budget: 达到时间/步骤/token/费用上限
  running --> reconciling: 租约丢失且请求结果不明
  validating --> superseded: 输入版本或 epoch 已变化
  validating --> failed_known: Schema或来源验证失败
  validating --> committed: 屏障内重核并发布
  waiting_approval --> queued: 有效批准后新执行阶段
  waiting_job --> queued: 子任务事件
  paused_budget --> queued: 明确追加预算 / 后续任务
  reconciling --> queued: 已证明可安全继续
  reconciling --> unknown: 无法证明外部结果
  queued --> cancelled: 取消 / 撤权 / 删除
  running --> cancelled: 停止后续工作
  committed --> [*]
  superseded --> [*]
  failed_known --> [*]
  blocked_policy --> [*]
  cancelled --> [*]
  unknown --> [*]
```

这是业务状态草案。`waiting_approval` 表示一次计算得到提案；批准后进入独立的执行阶段，不能恢复一个带旧权限的任意调用栈。取消之后仍可能需要对账，状态机里的 `cancelled` 不表示已追回发出的字节或撤销外部效果。`unknown` 保留人工核对入口。

外部工具单独采用 `proposed → approved → dispatching → succeeded / failed_known / unknown`。过期 dispatch lease 进入对账，不能自动重设为 pending。`succeeded` 旁另列 `verification_state=provider_accepted|readback_verified`。批准绑定 tool version、参数 hash、连接、目标与期限；任何改参产生新提案。

通知由独立策略处理。用户主动询问、已接受的跟进到期或确切可解释的新发现，才可能产生通知。发送前再检查 open loop、quiet hours、已完成/已拒绝状态和 notification receipt；一次后台 Run 完成不自动回复一段长话。

## 最小 adapter 契约

下面是逻辑契约示意，尚未映射为 DSH 的实际接口。请求体里的 `tenant` 由认证服务注入；客户端与模型不能设置它。64 位的 epoch、sequence 与累计预算计数使用十进制字符串；短 Run 上限沿用 v2 数值。

```json
{
  "contract_version": "mori.runtime-adapter.v0-proposal",
  "identity": {
    "tenant_ref": "server_derived",
    "run_id": "uuid",
    "attempt_id": "uuid",
    "job_id": "uuid",
    "lease_fence": "decimal_string",
    "conversation_ref": "optional_business_view_only",
    "runtime_session_ref": "server_owned_run_segment_mapping"
  },
  "snapshot": {
    "agent_version": "id",
    "skill_checksum": "sha256",
    "tool_policy_version": "id",
    "model_protocol_version": "id",
    "scope_manifest_ref": "immutable_id",
    "source_closure_hash": "sha256",
    "policy_epoch": "decimal_string",
    "deletion_epoch": "decimal_string",
    "min_visible_seq": "decimal_string"
  },
  "context": {
    "bundle_ref": "short_lived_protected_reference",
    "continuation_ref": "optional_sensitive_blob_reference",
    "continuation_dependency_manifest_ref": "optional_immutable_id"
  },
  "capabilities": ["read_scoped_source", "retrieve_scoped", "propose_memory", "propose_action"],
  "budget": {
    "max_steps": 12,
    "max_active_seconds": 120,
    "max_input_tokens": "configured",
    "max_output_tokens": "configured",
    "max_total_tokens": "configured_including_reasoning",
    "max_cost_units": "configured",
    "max_attempts": "configured",
    "deadline_at": "timestamp"
  },
  "output": "CandidateEnvelope | AwaitApproval | AwaitJob | BoundedFailure"
}
```

`CandidateEnvelope` 至少含 schema version、run/attempt/step ID、输入闭包 hash、结果、精确 source spans、全部 leaf dependencies、用量、覆盖范围与结构化错误。返回值本身不能更新 canonical Memory。服务端核验来源、作者类型、hash、Unicode 坐标和叶闭包，随后在 tenant barrier 内重核当前 head、grant、epochs、lease fence，原子提交 artifact、边、current pointer 和 event。当前 v2 的一次修复输出额度仍受总预算约束；修复失败后停止，不无限自改。

建议允许的领域能力是读取确切 source revision、权限内检索、读取当前有效 ClaimRevision、提交理解草稿、提交行动提案和查询自有 Job 状态。检索结果也须携带来源版本；工具每次重新检查范围，不能信任启动时的一次检查。`propose_memory` 无确认权限，`propose_action` 无执行权限。worker 无权新增 grant、扩展 scope、确认 claim、直接改原话、彻底删除资料或自行发送通知。

工具错误至少区分 `scope_denied`、`source_stale`、`revoked`、`deleted`、`lease_lost`、`budget_exhausted`、`invalid_output`、`provider_unknown`、`runtime_incompatible`。权限错误不能退化为全库搜索；provider 错误不能触发换接收方重试。

## Memory、scope 与多租户

每次请求都从已验证身份、当前政策与精确资料版本构建 context；会话 ID 不承载权限。`conversation_id` 是用户看到的长期对话，`run_id` 是一次业务意图，`attempt_id` 是一次执行尝试，`runtime_session_id` 是协议与 worker 内部状态，四者不能互换。一个长期对话可以映射到多个有限的 runtime session。读取历史消息、摘要和 continuation 时都要展开其叶来源，防止通过旧回答带回已撤销资料。

Memory 延续 `ClaimRevision` 的 proposed/confirmed/rejected 与 live/stale/contested/withdrawn 两条状态轴。用户确认只绑定确切版本、内容 hash 和 evidence set hash。人工纠错保留旧版本与纠错沿革，立即改变可用性；派生重建可以异步。日常偏好、当次表达要求与生活事实分开。模型思考文本不会因为落盘就成为生活事实或 Memory。

租户隔离覆盖所有表边、队列、缓存、session、临时文件、日志和继续推理 blob。领域数据库用完整 tenant 复合外键，查询以服务端身份限定。共享 worker 池不复用跨租户消息数组、可变 agent config 或 runtime session；每个请求的用户连接和 capability 均显式绑定。仅把 owner 写入 prompt 不构成隔离。若 DSH 的插件上下文是进程内作用域，它仍需独立的存储 namespace 与 OS/网络边界，不能自动等同安全沙箱。

源码研究另核对到 RemoteAccess 文档明确，一次 session/attachment 授权可访问整个 attachment store，并建议独立 Host 与 `DSH_HOME`；SDK server 事件流也会转发 runtime 内全部 Session 事件。业务 PoC 应先采用每租户专用 Host、`DSH_HOME` 与受保护事件通道，不能靠客户端按 session ID 过滤来隔离租户。是否能进一步安全复用 runtime，应另立证明。[RemoteAccess 边界](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/api/remote-access/README.md#L27-L42)、[SDK 事件转发](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/sdk/server/src/server.ts#L154-L169)。

## continuation 与缓存是敏感副本

DeepSeek 当前官方文档要求，带 `tools` 的 thinking 请求回传全部历史 `reasoning_content`，包括未调用工具的轮次；不带 tools 时历史 reasoning 不参与后续上下文。[Thinking Mode](https://api-docs.deepseek.com/guides/thinking_mode/)。这会影响删除与收窄范围。旧 reasoning 可能含私密来源或据其推导的信息，不能只删除一条 user 消息便继续整段历史。

因此，continuation 的依赖是其整个历史累计的 source-leaf 集合。来源更正、删除、撤权或接收方变化导致依赖不再满足时，废弃该 continuation，启动新的 provider 会话，只携带当前允许且仍有效的上下文。不能为了协议合法而继续泄露，也不能任意裁掉必需 reasoning 然后假装会话仍可恢复。没有 tools 的简单提取可减少此类协议状态，是否采用以任务质量对照决定。

当前 Responses API 是 stateless，每次要传完整 input；其兼容表还注明 `previous_response_id`、`conversation`、`background` 不支持，`max_tool_calls` 被忽略，`parallel_tool_calls` 总是开启。[Responses API](https://api-docs.deepseek.com/api/create-response/)、[兼容表](https://api-docs.deepseek.com/guides/responses_api/)。Mori 必须在自身调度器执行步骤与并发上限，逐条授权工具调用，不能依赖这些同名参数。这里的“stateless”只指 API 会话资源，不代表提供方没有缓存或数据保留。

上述 thinking/Responses 规则约束选项 A 的对应协议接入。DSH 默认 `llm-deepseek` 走 Messages 协议，同轮源码研究已定位实际 `POST messages` 与扩展 payload 合并路径；不能把 Chat Completions 的字段清理逻辑直接套用到 DSH。选项 B 需按真实 Messages wire payload 核对 reasoning、签名、工具配对与日志扩展，删除/撤权仍遵守完整来源闭包原则。[DSH 默认 provider adapter](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/llm/llm-deepseek/src/adapter.ts#L118-L165)。

| 副本 | 保存原则 | 失效与删除 |
|---|---|---|
| 权威来源 / ClaimRevision / Artifact | 沿用 v2 的版本、来源与当前指针 | 先撤可见性和出站资格，再按删除闭包清理 |
| provider continuation / worker checkpoint | 默认视为私人内容；按租户加密、最短恢复窗口、受限读取；不进普通日志/遥测/通用导出 | 绑定全部历史叶来源和 epochs；超期或失效立即不可恢复，再清除正文 |
| 业务查询与回答缓存 | 键含租户、来源闭包、模型/Skill/prompt版本、grant指纹；命中只是候选 | 正文返回前查当前 eligibility，cache-fill 安装前核 generation |
| 公共 prompt 前缀 | 只含公开系统规则与工具 schema | 私人内容不并入跨用户模板 |
| 提供方自动磁盘缓存 | 官方说明默认启用、best effort；不把命中当权限或持久会话 | 产品删除不能宣称已强制清除对方缓存；保留/隔离/删除保障仍需另核 |

官方说明缓存闲置后通常在数小时到数天清理，属于机制说明，不能当作用户指定删除时限的承诺。[Context Caching](https://api-docs.deepseek.com/guides/kv_cache/)。若用户要求零保留，而接入方式无法证明满足，就不能让该类资料出站。关闭 Mori 本地缓存不会关闭提供方缓存；API `store:false` 也不能推导为零保留。continuation 的加密密钥和访问凭据不进入 DSH session、artifact 或诊断包。

## durable jobs、重启与预算

长任务的权威是 Job 行、输入 manifest、分段产物和结果回执，UI 在线状态不决定任务是否存在。转码、ASR、长文分段与多日 reduction 各有队列、租约、退避和 dead-letter；等待时间不占活跃推理时间，但受整体 deadline 与存储保留约束。120 秒/12 步是沿用 v2 的初始短 Run 建议，未压测；长任务通过可检查阶段拆分，不通过无限提高上限解决。

每次 dispatch 前预留 token/费用/工具额度，完成后按 receipt 结算。重试、输出修复、subagent 与 reasoning 都计入同一业务预算；重启不会重置已花额度。并发模型返回多个 tool calls 时，调度器先检查整批预算，再按政策允许的顺序执行；外部写入默认逐项独立批准和串行调度。若请求在途时 worker 死亡，可能产生未知费用，预算保留该笔预留直到对账或记账期限届满，不能直接释放再无限重试。

恢复 checkpoint 先核当前输入版本、grant、epochs 和 lease fence，再决定继续、重算或终止。输入已变时创建新 attempt，旧历史保持可审计但不再发布。对内部纯计算可按输入 hash/Skill checksum 幂等去重；外部写入仅在 provider 幂等契约已证明时以原键重试。lease fence 保护内部提交，不能撤回外部效果。DSH 的会话回放或任务恢复能力即使存在，也只作为 worker 的局部辅助，不能成为业务恢复的唯一记录。

同轮源码研究记录了 DSH 本地未压缩 JSONL 与若干语义 checkpoint。它们属于敏感工作副本，不能假设已加密；强制退出前未 flush 的结尾仍可能丢失。checkpoint 不证明外部动作恰好执行一次。Mori 必须从 Job/outbox/receipt 恢复业务状态，不能从最后一条聊天事件推断“尚未发送”。[持久化与 flush 边界](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/bundle/sdk-minimal/README.md#L41)。

## 产品 worker 应默认禁止什么

以下是能力禁用清单，不假定 DSH 的每一项都存在同名插件。源码评审需给出实际模块、启动顺序和关闭方式，PoC 需从最终生效工具表核对；未证明可关闭即不进入选项 B。

| 默认禁止的能力 | 原因与允许替代 |
|---|---|
| shell、任意代码执行、文件浏览/写入、apply_patch、Git | 可越过来源与版本 API；仅允许业务对象读写提案 |
| 任意 HTTP、浏览器、公开搜索、服务端 web_search | 可能把日记内容带到新目的地；后续独立研究模式再定义接收方与查询授权 |
| 自动加载用户目录/项目 AGENTS、skills、MCP 和连接 | 开发环境配置可能改变产品规则或带入凭据；固定 checksum 的公开规则包由产品加载 |
| 插件市场、运行时装包、动态插件安装/升级 | 运行中无法维持已评审能力与数据流；构建时固定允许清单 |
| 任意 subagent、detached task、cron、自主目标持续执行 | 会绕过 scope、预算和取消；若后续启用，必须继承能力交集并进入同一 Job 账本 |
| 会话全量上传、正文 telemetry、prompt/CoT debug dump | 新增敏感副本和接收方；仅记录无正文的 ID/hash/用量/结构化状态 |
| 默认凭据、继承全部环境、共享 session store、产品 Web 管理端对外暴露 | 扩大凭据与租户边界；scrubbed 环境、broker 短期 capability 和受认证业务 API |

DayPage ADR-0014 采用开发预设是开发集成决策，对产品 worker 不构成许可。领域 tools 也不接受“模型自称已获用户批准”；批准由独立服务签发，执行前重新检查连接和当前授权。

## 研究进入 PoC 的门槛

先结束证据阶段，固定版本、依赖、实际插件清单和可嵌入接口，再单独批准一个隔离 PoC。第一轮仅用合成数据和 fake tools；后续若测真实 provider，应使用专项密钥和费用上限，且不读取个人 vault。当前调研不提供这些操作的授权。

`scenarios.json` 给出 24 个设计场景，全部标记 `not_run`，包含输入、故障交错、可观察证据和通过条件。硬门槛覆盖静默采集、同 ID 跨租户、旧会话泄漏、撤权/删除并发、Memory 版本确认、外部 unknown、重启预算、插件绕行和协议 continuation。协议 mock 通过后仍要对固定 provider 版本做真实小额验证，模拟响应不能证明线上协议正确。

选择 A 的门槛是 adapter 不改变领域权限，并在同一份合成语料上有可复查的质量、延迟、token 与费用记录；不能只看一条好回答。选择 B 还需证明最小启动组合没有禁止能力、每请求上下文隔离、崩溃可恢复，并相较 A 显著减少自建工作或提升任务表现。收益幅度应在实验前登记，至少覆盖理解提取、纠错后问答、跨日回顾与无答案情形，避免事后挑样例。

选择 C 需在 A/B 不能满足的具体需求上提出新 ADR，证明整个生命周期的领域不变量，完成隔离、删除、恢复与升级评审，并重新取得产品内核替换授权。当前证据不足，保留业务权威是可逆性更好的选择。未来可重访的条件是 DSH 稳定嵌入契约、独立审计或隔离证据、迁移保障，以及在 Mori 任务上的可重复收益，而非模型榜单或仓库热度。
