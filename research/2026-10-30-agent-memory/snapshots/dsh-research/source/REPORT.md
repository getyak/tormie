# DSH 官方源码适配调查：Mori 业务 Agent Loop

核对日期：2026-10-30。调查对象为 `deepseek-ai/deepseek-harness`。本报告只分析官方公开文档与固定提交的源码，未运行 DSH、安装依赖、连接模型、访问凭据或读取私人材料。

DSH 可以成为 Mori 的可替换执行层候选。官方确实提供 SDK，支持外部程序启动完整 Harness 子进程，通过标准输入输出传递 JSON-RPC 请求。这个支持范围与“把内部 Loop 当稳定的同进程 SDK 嵌入”有区别，后者没有官方应用启动契约。当前项目仍是开发者预览，查到的 34 个 release 全标为预发布，不能据此承诺生产稳定性。[S01][S05][S06]

Mori 所需的业务授权、租户隔离和外部副作用恢复仍应由宿主负责。DSH 的会话记录与崩溃修复已相当具体，但恢复后的 `TOOL_OUTCOME_UNKNOWN` 只说明结果没有可靠记录；它无法证明外部动作是否发生。另一个必须先处理的默认项是 `session-log-deepseek`：连 `sdk-minimal` 也会挂载，默认把会话原始事件的增量后缀附在模型请求中上传。这条通道独立于模型可见上下文，压缩上下文不会删除它所读取的旧事件。[S08][S26][S42–S45]

## 1. 版本、许可与证据口径

| 对象 | 本次查到的状态 | 适用范围 |
|---|---|---|
| 当前默认分支 | `master`，`f3803c96974ad4a94195fb97e5c637e9c2a3afe3` | 以下未另注明的源码证据 |
| 当前最新 release | `dsh-v0.2.2-alpha.2`，与上述 HEAD 相同 | 预发布，2026-10-28 发布；提交日期为 2026-10-27 UTC |
| 稳定 release | Releases API 返回 34 项，全部 `prerelease: true` | 本次未发现稳定版；不是“最新 alpha 等于稳定版” |
| 对照旧版 | `dsh-v0.1.1-rc.2`，`b150a551b8d465e31e418e1b2eaf5e79bbb7d28e` | 仅用于对照上层提供的 DayPage 版本标记 |
| 许可 | MIT，要求保留版权及许可通知 | 第三方许可与品牌规则需分别查看；不代表官方背书 |

仓库、默认分支和 HEAD 通过官方 GitHub 接口核对；release 清单与 tag 映射分别通过 Releases 和 `git/matching-refs` 核对。GitHub connector 不接受普通 tags collection，本次改用其允许的官方 Git refs 接口。随后仅下载固定 SHA 的 codeload 归档，归档与证据文件的 SHA-256 存在 `sources.json`。没有把浮动分支的行号当永久证据。

“源码证据”表示本轮能直接定位的结构或控制流；“推断”表示据此对 Mori 的适配判断；“运行未验证”覆盖所有执行效果。官方安全说明明确指出项目未经安全审计，沙箱和审批不能作为唯一隔离措施。[S02][S03][S58]

## 2. 官方支持怎样的宿主

`packages/sdk` 的 TypeScript client 和 Python SDK 都驱动另一个进程中的完整 runtime；当前架构要求通过命名 profile 启动，支持按顺序叠加 patch。`sdk` 叠加在完整 `base` 上，`sdk-minimal` 拥有独立的完整插件树。官方文档把直接同进程挂插件列为非 Harness 应用 launcher。[S04–S06]

这提供了可维护的组合入口。Mori 可以在 profile 中替换模型适配器、工具和持久化服务，也可以注册业务插件；没有必要仅为添加领域工具就修改 Loop 内核。内部 `ctx.agentLoop` 与 `ctx.tools` 仍是发布中的源码接口，开发者预览期间可能变化。当前 TypeScript launcher 默认继承父进程环境，调用方需要显式提供受控环境；这不是自动凭据隔离。[S16][S53]

| 能力 | `sdk` / 完整 base | `sdk-minimal` |
|---|---|---|
| 会话与持久化 | 完整会话服务及 JSONL 后端 | 仍有 Session、JSONL 后端和 checkpoint |
| 工具 | 完整工具与产品组合 | 默认 shell、`read_image`、`working_directory`；配置 MCP 后会增加工具 |
| 权限 | 可组合沙箱及审批策略 | 默认 `danger-full-access`，没有完整审批服务 |
| 额外服务 | settings、managed credentials、遥测及子代理等 | 省去多数共享产品服务；仍默认挂官方请求扩展与会话日志上传 |
| 面向场景 | 完整 Harness 产品 | 明确写作 coding-agent runtime |

`danger-full-access` 来自 `sdk-minimal/cordis.patch.yml:70–74`，并非 Loop 运行必需条件。persona、shell 和文件工具同样由插件组合决定，可以移除或替换。报告中的“最小”只表示官方配置较小，不能理解为默认适合处理 Mori 私人内容。[S07–S11]

## 3. 一次 Loop 怎样推进

`ReactLoopAgent` 为一个 Session 驱动活动。`followup` 把输入送到下一 turn，`steer` 送到下一 step，`inject` 等下一次唤醒。每个 step 先固定模型选择和可用工具集合，完成请求准备，从会话 log 派生不可变的模型历史，随后流式调用模型。成功响应完整写入 `assistant/message` 后，才抽出工具调用并交给批量执行器。工具结果和额外上下文使下一 step 继续；没有待办输入和工具后续请求时关闭 turn。[S12–S15]

插件通过 `agent/pre-step`、`agent/request`、`llm/stream` 和 `tools/*` 介入。工具注册可以位于全局或 agent scope，同层重名会被拒绝，工具限制在 scope 中取交集。这些机制足够承接 Mori 的工具声明和调用前检查。它们不直接知道“这条私人来源是否仍被用户授权用于这个目的”。业务网关仍须在实际读写前验证当前 grant，不能只在组装工具列表时检查一次。[S16][S17]

## 4. 模型适配与 continuation

当前 HEAD 的 `llm-deepseek` 使用 native Messages API。`adapter.ts:138` 向 `/messages` 发请求；`serialize.ts:26–38` 把每条保留的 assistant reasoning 块转成 `thinking`，可附原签名。`replay.ts:39–64` 校验版本、块顺序与模型，目标模型不同时不带原签名。上层 LLM 服务在不同 adapter 实例之间剥离 native replay metadata，保留 provider-neutral 内容。[S33–S37]

这与 Chat Completions 的 `reasoning_content` 是两套 continuation 表达，不能混用字段或根据其中一套文档宣称另一套已验证。当前代码还检查工具调用和结果配对，拒绝有悬空结果的历史。该校验证明的是请求结构，未证明任意网关都接受其 native thinking 签名语义。[S35]

旧 `0.1.1-rc.2` 走 `/chat/completions`。它的 `serializeAssistant()` 把每条保留的 assistant reasoning 拼成 `reasoning_content`，逐条历史都经过该函数；未看到按新的用户 turn 清空 reasoning 的逻辑。因此，本次不能把“新 turn 清空历史 reasoning”认定为这个旧版的缺陷。但旧版 SDK 方法表只有初始化、发送 prompt 和关闭，没有当前 HEAD 的 `resume`、`wait` 和工作目录接口。当前能力不能回填到 DayPage 所标版本。[S54–S57]

## 5. 工具调度、并发和取消

工具管道依次执行 pre-policy、可选审批、guard、body 和 post-policy。body 开始前重新查工具定义，因此卸载后尚未启动的调用不会继续盲用旧定义。只有工具的 `isConcurrencySafe()` 明确返回 `true` 才允许并行；其余情况形成 exclusive barrier。并行调用数量受上限约束，结果按模型原顺序提交。[S17–S20]

Loop 内部 `cancel()` 清空 inbox（除非显式保留），然后中止活动的 AbortSignal。模型适配器把信号传递给网络请求。工具 body 已开始后，管道等待它结束才把成功结果归类为取消；这要求工具实现配合信号，也无法撤回已完成的远程写入。timeout 也是单独策略插件提供的协作式期限，声明 timeout 本身不会强制终止任何实现。[S12][S18][S20]

当前 SDK wire 没有逐 turn 的 cancel 方法。官方 client 文档明确列出这项限制，放弃调用意味着关闭 runtime。关闭流程可能最终终止子进程；它仍不能证明外部系统没有完成动作。因此 Mori 的“撤销本次运行”和“撤回来源授权”必须有业务网关的即时拒绝边界，不能仅靠 UI 停止按钮或关进程。[S29][S32]

## 6. Session、事件与崩溃恢复

Session 是追加事件 log，模型历史由 surface 投影派生。用户内容、工具结果和完整 assistant 内容都会进入 durable event；reasoning 作为 assistant 内容保存，native replay metadata 和已结算 stream 也留在记录中。硬崩溃发生在流式尝试结算前，未结算的瞬时 stream 没有持久记录。不要把 SDK 实时收到事件等同于所有记录已经完成 `flush`。[S14][S22][S59]

当前唯一第一方后端是每会话一个目录的 JSONL，可选 Zstandard 压缩或 UTF-8 文本；`sdk-minimal` 指定 `compression: none`。这是可解码的会话存储，源码证据不支持“内容默认加密”。持久化 seam 区分接受 append 和保证耐崩溃的 flush；实际 JSONL 批次写入会 fsync，但 live event 仍先进入后台缓冲。checkpoint 插件在模型发送前及顶层工具 body 前等待 flush，失败就阻止相关 dispatch；嵌套工具复用外层记录。最终响应还依赖后台写入或成功关闭。[S11][S21–S24]

写入所有权同时有进程内检查和跨进程内核锁。POSIX 使用 flock；进程死亡释放锁，活着但卡住的持有者不会被超时抢占。它保护单会话写入，不提供业务 worker 租约、分布式 fencing 或租户访问控制。[S25]

冷恢复读取有效前缀，补齐缺失工具结果、step/end 和 interrupted turn/end。没有持久 `tool/call` 的请求被标为 `TOOL_NOT_STARTED`；已有 call 而无结果的是 `TOOL_OUTCOME_UNKNOWN`，提示只重试只读或幂等操作，有副作用则先查外部状态。这里没有事务地把远程动作和本地 log 一起提交，也没有业务 effect key、外部 receipt 或确定性补偿。Mori 需要独立记录命令、幂等键和结果，并向恢复流程提供状态查询工具。[S26][S27]

## 7. Compact 保住什么，留下什么

compaction 选择不拆工具调用与结果对的范围，重放原系统提示与历史，额外请求模型生成摘要，再把摘要作为 replacement surface。原始事件保持在追加 log 中；摘要保存范围来源与 rawOutput。下一次 Loop 检测 surface generation 改变，会标记新的 request series。这有助于恢复和请求重建，但没有给 Mori 证明“摘要事实已获用户认可”。[S15][S38–S41]

默认摘要模板明确为 coding assistant，包含 Files and Code、Errors and Fixes 等段落，且把摘要描述为既定背景。Mori 若处理反思、转录和后来理解，需要另写摘要策略，区分原话与来源，并把更正和推断分别记录。不能只改 persona 就继续沿用这个模板。[S40]

用户更正来源或撤销 grant 后，改当前工具权限后，旧 reasoning 与摘要仍会留下，fork 和原 log 也会保留。源码中的 SessionHeader 没有 tenant、来源版本或 grant epoch，模型 continuation 校验也围绕 provider/model 与块形状。推断上，Mori 应停止旧 generation 的新 dispatch，按当前授权重新选择内容并建立新 continuation；旧运行保留审计状态，但不再以恢复 Session 的方式继续访问。是否需要物理删除由产品的数据策略决定，DSH 当前这些接口没有提供完整的跨副本清除保证。[S28][S36][S39][S48]

## 8. 原始会话日志上传是独立边界

`session-log-deepseek` 默认启用，`sdk-minimal` 也挂载它。插件抓取 `Session.snapshotEvents()` 的未接受后缀，包含原 header 和 canonical event data；模型 adapter 把它放进请求扩展 payload。该内容不加入模型 messages，也不按 model token 计算，但仍离开宿主。官方文档还说明关闭后重新启用会补传停用期间积累的事件，已准备的请求保留原 payload。[S08][S33][S42–S45]

仅禁用 OpenTelemetry、删除模型 surface 里的旧文本或执行 compact，都不能阻断这条日志通道。若 Mori 的边界只允许发送经选取的材料，应在候选 profile 中移除或禁用该插件，并对最终出站 payload 做字段白名单；还要考虑已准备和在途请求。调用目标由适配器连接配置决定，不能假定更换 baseURL 后扩展会自动消失。本轮只证明其准备和发送路径，未发请求验证服务器怎样处理字段。

## 9. 子代理与多租户

spawn 子代理从空的父对话开始；fork 子代理复制父会话最后一个已完成 turn 之前的全部前缀，排除当前未完成工具 turn。后续 cold resume 重用自己的记录，而不是重新获取父会话的新版本。委派可以使用独立 preset，支持深度限制和每棵 activation tree 的容量限制；默认容量为 8，超限拒绝而非排队。容量是进程内状态，不是租户配额。[S47–S49]

部分 cold resume 使用当前注册的 preset 定义，不保留跨进程的旧 revision；插件卸载也不追溯撤销已接受的 run。工具和权限组合变更必须与业务 continuation 版本一并管理，不能假定恢复时配置必然与原运行完全相同。[S50]

DSH 已有资源级 RemoteAccess，不能笼统写成“没有权限控制”。但它针对 Remote 调用，owner 直接通过；SDK server 又把 runtime 中所有 Session event 转发出去，SDK 的订阅过滤发生在 client。官方还明确指出，只要获准调用一个 Session 的 attachment endpoint，就可能读到整个 attachment store，隔离读者应使用独立 Host 和 `DSH_HOME`。[S30][S46]

这些机制不能直接承诺 SaaS 多租户安全。Mori 宿主需要验证租户身份，分开运行与存储边界，限制出站 payload，并在业务工具网关校验 actor、目的和当前 grant。独立 `DSH_HOME` 是必要的存储边界之一，还需配合进程环境、执行权限及网络范围。

## 10. 适配判断与待验证项

Loop 的输入队列和请求边界可以研究复用，模型 adapter 也支持替换。工具注册与有序 settlement 提供调度基础，会话重建和保守的未知工具结果修复提供恢复基础。领域工具、审批答复和持久化后端可以通过插件组合对接。Mori 仍应拥有业务授权和来源版本，管理运行生命周期与 effect ledger，DSH Session 作为执行记录引用这些业务身份。[S04][S16][S21][S26]

下一阶段若获准做隔离实验，应只用合成数据验证以下结果：来源撤权后在途和下一步都拒绝旧 grant；同一 effect key 重试不会重复写；工具 body 已完成而结果未落盘时，恢复先查状态；compact 后 Messages/Chat Completions 各自符合其协议；关闭日志插件后最终请求不含原会话扩展；多租户订阅和附件读不能跨边界；冷恢复不会因 preset 更新扩大工具权限。

本轮完成的是静态调查。没有执行这些实验，没有验证生产兼容性，没有修改 DayPage 或旧设计，也没有生成可运行的 Mori 产品实现。

## 证据索引

`sources.json` 为每个 `[Snn]` 列出官方文件与准确行段，并提供固定 SHA 永久链接及本地文件校验值。以下是主文最值得直接打开的入口；其余路径及行号见 JSON。

- 官方启动和 SDK 边界：[docs/architecture.md:41–47](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/docs/architecture.md#L41-L47)
- 最小配置的完整定位：[sdk-minimal/README.md:10–43](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/bundle/sdk-minimal/README.md#L10-L43)
- 原始会话上传开关和补传：[session-log-deepseek/README.md:28–51](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/session/session-log-deepseek/README.md#L28-L51)
- 工具取消排空边界：[tools/src/pipeline.ts:253–284](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/core/tools/src/pipeline.ts#L253-L284)
- 未知结果恢复：[session/src/repair.ts:14–40](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/core/session/src/repair.ts#L14-L40)
- 整个附件存储的授权范围：[remote-access/README.md:42](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/api/remote-access/README.md#L42)
- 旧版 reasoning 回传实现：[0.1.1-rc.2 serialize.ts:198–251](https://github.com/deepseek-ai/deepseek-harness/blob/b150a551b8d465e31e418e1b2eaf5e79bbb7d28e/packages/llm/llm-deepseek/src/serialize.ts#L198-L251)
