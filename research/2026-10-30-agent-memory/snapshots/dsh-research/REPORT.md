# DSH 能否承担 Mori 的业务 Agent Loop

可以作为受限的推理与工具循环候选，值得做对照验证。推荐 Mori 继续掌握任务状态、账户权限、Memory 和副作用回执，DSH 只在拿到明确资料范围后执行一次任务。当前不建议将完整 coding preset 直接变成产品内核。

本轮是研究准备，没有运行 DSH、调用收费模型、连接私人日记、升级 DayPage 或实现产品代码。以下推荐未获生产采用。调研日期为 2026-10-30。源码固定到 commit，API 页面按本次读取记录，文档支持与运行验收分开。

## 阅读入口

| 问题 | 交付 |
|---|---|
| DSH真实源码、SDK、恢复与插件行为 | [源码研究](source/REPORT.md)、[能力清单](source/capabilities.json) |
| DeepSeek思考、工具调用与协议差异 | [协议研究](protocol/REPORT.md)、[协议矩阵](protocol/matrix.json) |
| 对Mori的领域边界和取舍 | [业务审查](business/REVIEW.md)、[场景](business/scenarios.json) |
| 推荐接入方式与替代选择 | [待议ADR](ADOPTION-ADR.md)、[适配器草案](ADAPTER-CONTRACT.json) |
| 后续该验证什么 | [验证门槛](POC-GATES.json) |

## 1. 先分清三种循环

业务循环负责接住原记录，决定是否需要处理，形成候选理解，等待确认或更正，并在有约定时跟进。它跨天、跨设备，还必须处理账号切换和删除。Mori 的业务数据库与作业队列是这一层的权威。

任务循环负责一次工作怎样往前走：读允许资料、调用模型、申请工具、等待结果、检查预算、提交产物。DSH 能提供这一层的较多机制，但它的 session 状态不能自动替代产品 Run、Grant 或 ToolIntent。

模型思考发生在单次模型请求或连续工具回合内。它有助于选择下一步，却不能确认原话是否真实、用户是否同意，或外部日历是否已经创建。API 输出的思考内容属于敏感的协议继续状态，不进入长期 Memory 或普通操作日志。

例如“把我这周与林可见面的安排整理一下”：Mori 决定资料范围与哪些修订有效。DSH 可以反复调用受限检索并组织候选。只有 Mori 校验完来源，才把结果作为当前理解发布。需要建日历时，另生成可检查的行动草稿。

## 2. DSH确有官方SDK，但版本必须锁定

本轮固定的官方当前源码为 `f3803c96974ad4a94195fb97e5c637e9c2a3afe3`，对应 `dsh-v0.2.2-alpha.2`。官方SDK支持由应用启动独立进程，通过stdio JSON-RPC驱动完整runtime。直接在应用进程中随意挂载内部插件不是文档承诺的正式launcher路线。[SDK架构边界](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/docs/architecture.md#L41-L47)

DayPage当前checkout固定的是 `0.1.1-rc.2`，官方对应SHA为 `b150a551b8d465e31e418e1b2eaf5e79bbb7d28e`。旧版走Chat Completions，新版DeepSeek adapter走Messages。SDK恢复方法也有变化。不能把最新源码的能力算给DayPage已有接入。DayPage的ADR-0014只接受它作为开发Agent Team宿主，不代表业务运行时已经采用。

官方仍将DSH列为未经安全审计的developer preview，不能依靠它独自隔离不可信工作负载。[安全说明](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/SAFETY.md)。MIT许可证允许研究与适配，不提供生产可靠性保证。上游升级须锁版本、插件清单和配置checksum，不能自动追随最新包。

## 3. 最值得警惕的默认行为

当前 `sdk-minimal` 仍是coding agent预设：默认shell、read_image和working_directory，使用danger-full-access策略并保存未压缩JSONL会话。它省去不少界面与开发能力，仍不等于适合私人日记的最小权限配置。[预设说明](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/bundle/sdk-minimal/README.md#L10-L12)

另一个独立数据流来自 `session-log-deepseek`。当前预设默认挂载它，enabled默认为true。它把原始会话头与事件作为 `dsh_session_log` 随官方API请求发送。关闭只影响后续准备的请求。重新启用可能补传关闭期间事件。压缩后的模型上下文与这份日志不是同一个集合。[日志插件机制](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/session/session-log-deepseek/README.md#L28-L51)

Mori专用preset应显式移除会话上报、shell、任意文件和可动态安装的第三方插件。提供方网关按协议allowlist检查完整payload，未知扩展字段拒绝。只关telemetry、只compact、只在提示词里写“别发隐私”都不能证明出站范围正确。模型请求、会话上传、反馈和遥测要逐条登记。

还要隔离DSH_HOME、host和附件存储。remote-access的session/attachment grant并不天然提供Mori的账户隔离。客户不能直接获得整个DSH管理界面或文件store的访问权。原资料通过领域工具读取，不挂载私人vault，不给worker数据库写凭据。

## 4. 推荐结构

```mermaid
flowchart TD
 U[用户保存 / 提问 / 纠错] --> D[Mori领域服务\n原记录版本 / Grant / Memory / 事件]
 D --> J[持久作业队列\nRun / lease / 预算]
 J --> C[冻结授权来源与任务快照]
 C --> W[可替换认知worker\nDSH专用preset 或 简单model adapter]
 W --> P[提供方网关\n模型路由 / payload范围 / 费用]
 P --> L[DeepSeek模型API]
 W --> T[领域工具网关]
 T --> R[只读有效来源]
 T --> A[行动提案与审批 / 外部回执]
 W --> V[候选产物]
 V --> D
 D --> M[事务校验后发布当前Memory/回复]
```

首批领域工具只开放 `search_sources`、`read_source_revision`、`read_current_memory`、`propose_memory_patch`、`propose_followup` 与 `propose_action`。工具的owner从worker身份与Run解析，模型不能自己填user_id扩大权限。读取返回固定revision、hash、来源与范围状态。写入提案仍须业务校验。

DSH无权直接更新Memory的current pointer、确认用户偏好、改变Grant或发送邮件。每次工具执行都由Mori检查当前授权、来源可用性和lease。即使模型选了一个“安全”的工具名，请求体中包含私人资料也要检查接收方与用途。

将一次业务任务映射为有界DSH session/attempt，不把同一段长期伙伴对话无限延伸成一个DSH日志。产品对话独立持久，任务开始时从允许的消息、有效Memory与来源重新构建上下文。子Agent若启用，只能获得父任务范围的子集。不能默认继承全部历史和凭据。

## 5. 深度思考按业务选择

| 场景 | 建议路由 | 检查重点 |
|---|---|---|
| 保存原记录、下载原件、重传 | 不调用模型 | 耐久与hash，不能等思考完成才保存 |
| 日期解析、格式和轻量意图 | 确定性规则优先；必要时非思考/low | 否定、模糊日期与未确定人物 |
| 单条记录的候选理解 | low起步，与非思考基线比较 | 所有主张有固定来源；不自动确认 |
| 多来源时间变化、矛盾与人物关系 | high候选；只有实测收益才用max | 新旧时间是否可同时成立、是否缺资料 |
| 用户主动的周回顾 | 有界批量high候选 | 覆盖范围、原话与推断、克制和阅读负担 |
| 外部行动草稿 | 复杂时可high规划 | 深思考不授予执行许可；未知结果先对账 |

这些是待评估的路由策略，不是已证明的模型质量排序。DeepSeek当前文档将思考默认开启，并提供effort映射。想走快速路线要显式设置并验证，而非依赖省略参数。更多思考不能修复错误ASR、缺失原件或来源越权，必要时只问用户一个具体问题。

每次Run固定模型请求名、API family、effort、Skill/prompt checksum、工具schema与来源manifest。API兼容层会忽略部分参数。应用侧独立限制步数、超时、并发、外部动作数和费用。不要用 `max_tool_calls` 或 `parallel_tool_calls=false` 的字段存在，代替真正的调度控制。Responses当前还将developer角色按user处理。可信控制指令须由服务端按实际支持角色构造，不能把检索原文升为system补救。内置web search、文件上传和MCP也需单独出站许可，不能随模型选项默认打开。

## 6. 思考继续状态与Memory分开

Chat Completions当前带tools的文档要求回传历史reasoning_content。无tools请求的规则不同。最新DSH默认Messages adapter则序列化其thinking块与signature。协议形状由相应adapter负责，不能混用字段或擅自删改同一工具链的继续信息。[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)、[Messages兼容说明](https://api-docs.deepseek.com/guides/anthropic_api/)

建议单独建立 `provider_continuation_ref`：加密保存协议payload，绑定tenant、Run、模型路由、API family、输入闭包和policy epoch，给出生命周期。普通日志只存引用、大小和状态，用户界面只展示可验证的处理依据与来源。不能把模型的内部推断当事实，也不把这些payload用于默认训练或共享评测。 Messages数据的隔离和清理需同时覆盖消息正文的thinking块与replay元数据，不能只删除signature所在的replayState。

用户更正或撤销授权后，如果旧continuation含有失效资料，就停止旧Run，清理其可继续状态，从当前允许来源启动新session。不要在旧tools历史里删掉某段reasoning后假装原链还能原样继续。已发往提供方的字节无法通过本地取消追回，provider的留存条款需另核。

DeepSeek当前Responses接口声明为stateless，需要客户端发送会话历史。这不等于数据零留存，更不等于平台已经提供持久业务Agent。提供方缓存、DSH会话、Mori业务审计与长期Memory分别有权限和删除责任。[Responses API定义](https://api-docs.deepseek.com/api/create-response/)

## 7. 恢复、取消与副作用

最新DSH在模型请求和顶层工具执行前有语义checkpoint，能减少丢失继续状态。最终输出仍有未flush窗口。工具发生了外部动作但回执未落盘时，DSH的unknown提示并不能保证业务不重复。Mori仍需稳定ToolIntent、provider幂等合同、回读或人工对账。

当前SDK公开方法不包含独立的mid-turn cancel，内部Agent.cancel也不等于客户可通过SDK完成业务撤销。受控worker必须另有可靠的停止机制。Mori先撤销broker执行资格、阻止发布，再做进程收敛，不能仅发送一句“停止”。进程退出不撤回已开始的网络请求。[SDK方法表](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/sdk/protocol/src/types.ts#L176-L185)

模型返回一条回复不自动代表任务完成。候选结果须通过来源、schema、当前修订和授权检查，再在业务事务中发布。工具超时、已接受、已回读验证分别记录。用户更正发生在模型运行中，旧attempt即使稍后返回，也不得重新成为当前答案。

## 8. 先做哪条路线

A是基线：Mori持久任务循环直接调用DeepSeek model adapter，检索与输出步骤较固定。它依赖少，容易检查领域状态，但需要自己维护工具回合与协议细节。

B是候选：Mori保留同样权威，通过受限DSH worker执行多步认知。它能复用插件、工具循环与会话机制，同时增加preset审计、IPC、停止/恢复、版本升级和敏感日志管理成本。适合确有动态多步检索的任务，需对照证明收益。

C是直接将完整DSH作为长期业务内核。当前预设、权限与会话语义都需要较大改造，且尚无本产品验收证据，本轮不建议采用。这个结论不否定DSH可嵌入，而是要求它的职责与产品权威对齐。

建议后续用同一组合成资料比较A与B。模型、effort、工具与资料范围保持一致，测引用正确、纠错后不复发、权限、恢复、响应时间和每个成功任务成本。只有B在硬门槛全过后有可复现收益，才扩大接入。

## 9. 研究后的验证准备

POC-GATES.json已按阶段写出：无模型静态配置审计、合成协议回放、隔离模型PoC、故障注入、有限试用。未授权前不运行后续模型或接真实资料。每项区分pass、fail、not_run，不以“有SDK”“能恢复会话”或coding benchmark代替业务验收。

特别记录两个资料漂移：官方指南站本次404，改用固定SHA源码与README取证。V4 Pro旧发布页写过转路由计划，但当前changelog明确继续提供Pro且计费不变，应结合当前模型页解释，不沿用过时停用计划。真正账号路由、额度和留存仍未实测。[当前变更记录](https://api-docs.deepseek.com/updates/)
