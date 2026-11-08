# DeepSeek 协议与私有续接状态核对

核对日期：2026-10-30。范围为官方 API 文档和固定版本 Harness 适配器，也核对了官方模型卡与许可证。未使用私人资料或密钥，未调用收费模型 API，未安装软件或运行服务。本文的“文档支持”不代表已经实测；“未公开”仅指所查资料不足以建立保证。逐项来源与判定见 [matrix.json](matrix.json)，来源日期与抓取校验值见 [sources.json](sources.json)。

**DeepSeek API 可作为 Agent 的模型后端，但 API 本身不提供自动持久 Agent。** Chat Completions 和 Responses 都要求客户端带回历史。Responses 的 `conversation`、`previous_response_id`、`background`、`store` 均不支持。应用仍需调度任务、管理授权与记忆，并执行工具和恢复会话。[多轮会话指南](https://api-docs.deepseek.com/guides/multi_round_chat/)、[Responses 兼容表](https://api-docs.deepseek.com/guides/responses_api/)

带工具的推理会话有必须保留的续接内容。这些内容应进入隔离的、可过期的私有协议存储；它们不应成为长期 Memory、用户原文或“系统确实执行过”的审计真相。后半句是本研究的设计判断，依据是推理内容来自模型，而函数执行由调用方承担。[思考模式](https://api-docs.deepseek.com/guides/thinking_mode/)、[工具调用](https://api-docs.deepseek.com/guides/tool_calls/)

## 1. 当前模型与版本

今日首页、价格表与 10 月 17 日更新一致，`deepseek-flash` 由 **DeepSeek-V4.1-Flash-1017** 提供服务。旧 `deepseek-v4-flash`、`deepseek-v4-flash-vision-exp` 是转到当前 Flash 的兼容别名。当前表列另一 ID `deepseek-v4-pro`，版本为 **DeepSeek-V4-Pro-0813**。表中两者支持 thinking，也支持工具调用和 JSON 输出；Responses 与 Anthropic 格式均列为兼容；1M 上下文、最大 384K 输出。Flash 支持图像，Pro 表列不支持。[当前首页](https://api-docs.deepseek.com/)、[模型与价格](https://api-docs.deepseek.com/quick_start/pricing/)

Pro 有一处应保留的文档差异。9 月 10 日发布页原计划 9 月 14 日后把 Pro 请求转到 Flash；当前 changelog 同一发布段落明确改为继续提供 Pro、计费不变。这一明确决定修订了旧计划，并与今日价格表相符。不要把未更新的旧发布页当成实际路由证明；本研究没有核验账户真实响应或账单。[旧发布计划](https://api-docs.deepseek.com/news/news260910/)、[继续提供 Pro 的说明](https://api-docs.deepseek.com/updates/)

`deepseek-flash` 是服务别名，不能固定未来模型权重。接入记录应包含请求模型名、返回的 `model`、可用时的 `system_fingerprint`、时间及适配器版本。指纹代表后端配置，不是权重校验值。公开的 1017 权重与仓库采用 MIT；开源许可不能代替托管服务的数据保留承诺。[Chat 响应字段](https://api-docs.deepseek.com/api/create-chat-completion/)、[1017 模型卡](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017/raw/main/README.md)、[许可证](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash-1017/raw/main/LICENSE)

## 2. Thinking 可配置，但三个协议不能混用

默认打开 thinking，默认 effort 为 `high`。有效强度为 `low/high/max`。Chat 使用 `thinking.type` 和 `reasoning_effort`；Messages 使用 `thinking.type` 和 `output_config.effort`；Responses 使用 `reasoning.effort`，其中 `none` 关闭。兼容别名映射见 matrix 的 T01。Messages 的 `budget_tokens` 被忽略；thinking 下的采样参数也有忽略项，`top_p` 还因模型而异。不要把“接收参数”当作“控制已经生效”。[思考配置](https://api-docs.deepseek.com/guides/thinking_mode/)、[Messages 兼容表](https://api-docs.deepseek.com/guides/anthropic_api/)

| 协议 | 需要保留的续接内容 | 重要限制 |
| --- | --- | --- |
| Chat Completions | assistant 的 `content`、`reasoning_content`、`tool_calls`，以及配对的 tool 结果 | 请求带 `tools` 时，历史 reasoning 必须完整回传；无工具时忽略历史 reasoning |
| Messages | 原顺序的 thinking/text/tool_use 块、配对 tool_result；Harness 收到的 native signature 与 replay metadata | 官方兼容表支持 thinking，未说明 signature 的密码学保证；`redacted_thinking` 不支持 |
| Responses | 完整 input 历史中的 reasoning、message、function_call、配对 output | reasoning 纯文本 content 被合入邻接 assistant；`summary`、`encrypted_content` 不支持 |

Chat 的当前规则尤其明确：带 `tools` 的后续请求应带回所有历史轮次的 `reasoning_content`，包括没有实际调用工具的 assistant 消息，也包括上一用户轮次；缺失可返回 400。无工具请求的历史 reasoning 即使传入也不进入上下文。空工具数组与空值的处理，以及切换模式或工具集后的精确边界未在本次官方文档中建立，不据此做清理捷径。[英文规则与 Turn 2 代码](https://api-docs.deepseek.com/guides/thinking_mode/)、[中文同义规则](https://api-docs.deepseek.com/zh-cn/guides/thinking_mode/)

固定 Harness 源码 `f3803c96974ad4a94195fb97e5c637e9c2a3afe3` 的 Messages 适配器会把 reasoning 重新序列化为 thinking，并附回可用的 signature。replay envelope 记录模型和块顺序，目标模型不同时不复用原 metadata。replay envelope 只带签名等元数据，reasoning 正文仍保存在 Harness 的消息内容块中。仅清理 replayState 不会删除正文；仅保存 replayState 也不足以恢复。这是可读源码行为，尚未完成真实协议验证；签名字段的存在不证明思考内容真实、完整或获授权。[serialize.ts](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/llm/llm-deepseek/src/serialize.ts#L21-L33)、[replay.ts](https://github.com/deepseek-ai/deepseek-harness/blob/f3803c96974ad4a94195fb97e5c637e9c2a3afe3/packages/llm/llm-deepseek/src/replay.ts#L26-L59)

旧文章需要标版本。R1 的 `deepseek-reasoner` 是历史 API 名称；changelog 记载旧 `deepseek-chat/reasoner` 于 2026-07-24 停用。V3.2 官方参考 encoder 默认 `drop_thinking=True`，会删除最后用户消息之前的 reasoning。这属于旧模型编码器行为，不能覆盖今天托管 API 的全史回传要求。[R1 发布页](https://api-docs.deepseek.com/news/news250120/)、[别名停用记录](https://api-docs.deepseek.com/updates/)、[V3.2 编码器](https://huggingface.co/deepseek-ai/DeepSeek-V3.2/raw/main/encoding/encoding_dsv32.py)

## 3. 可以何时清理私有 continuation

以下为应用设计建议，不是 DeepSeek 提供的存储功能。每个业务任务开始一个新的 epoch/conversation；同一任务内的多轮思考和工具调用保留完整 continuation。需要跨进程恢复，就隔离保存原字段及消息顺序，同时记录模型身份与来源版本，设置明确的短期保留策略。用户可见内容不混入 reasoning，向量记忆、搜索索引和正文审计也不收录 raw reasoning。

任务完成并关闭恢复入口后，可清除该 run 的本地续接数据。任务取消或授权撤销，来源得到更正，或模型与任务边界发生变化时，应终止旧会话，从当前获授权原文与仍有效的 Memory 构建新会话。这样不会在原 tools 链中删掉必需 reasoning 后继续调用。若继续同一工具会话，仅仅“用户这一轮结束”不构成清理依据。

审计另存授权版本和工具名，并保留经校验的参数与操作 ID；还需记录派发时间、工具系统返回的回执与结果，以及状态核对过程。可以保存私有 blob 的引用和完整性 hash。Memory 收用户明确给出的事实、注明来源的理解与可撤销摘要。模型思考不能给某个动作补授权，也不能证明外部状态已改变。这套边界是从无状态 API、工具分工和续接规则推导的设计。[会话机制](https://api-docs.deepseek.com/guides/multi_round_chat/)、[工具分工](https://api-docs.deepseek.com/guides/tool_calls/)

## 4. 工具、结构化输出与静默兼容

普通 function call 由调用方执行；模型生成的参数仍须校验。Chat 不支持向会话中途插入非模型生成的 tool calls，Messages 与 Responses 支持。Responses 只支持特定内置工具：`web_search` 文档限 Pro，Flash 会忽略；`file_search/code_interpreter/computer_use/mcp` 等不能据同名 OpenAI 参数推定可用。[工具历史规则](https://api-docs.deepseek.com/guides/tool_calls/)、[Responses 工具表](https://api-docs.deepseek.com/guides/responses_api/)

Chat 的输出格式只列 `text/json_object`。JSON 指南要求提示中写 `json` 并提供示例，保证足够输出额度；仍可能空内容或截断。Responses 的 `text.format` 已明确支持 `json_schema`，需要 `name/schema`。工具 `strict` 则为 Beta 参数约束，要求 `/beta`、每个 function 开 `strict`，并使用受支持的 Schema 子集。这三项不能互相替代，也都不证明事实或执行结果正确。[JSON 指南](https://api-docs.deepseek.com/guides/json_mode/)、[Responses schema](https://api-docs.deepseek.com/api/create-response/)、[工具 strict](https://api-docs.deepseek.com/guides/tool_calls/)

兼容参数的静默忽略会影响应用控制。Responses 把 `developer` 当作 `user`；`parallel_tool_calls` 恒启用，`max_tool_calls` 被忽略，`context_management/truncation` 不支持，超上下文直接 400。Messages 的 `container/mcp_servers/cache_control/is_error/disable_parallel_tool_use` 有忽略项。因此高优先级规则应按该协议放进 system/instructions，工具步数和副作用并发由应用约束；工具失败还应写进结果正文的状态字段。[Responses 兼容表](https://api-docs.deepseek.com/guides/responses_api/)、[Messages 兼容表](https://api-docs.deepseek.com/guides/anthropic_api/)

## 5. 流式、错误和结果未知

Chat 使用 data-only SSE，以 `[DONE]` 结束；`reasoning_content/content/tool_calls` 分开累积。当前文档的 usage 在最后带非空 `finish_reason` 的 chunk 中，没有额外的 usage-only chunk。Responses 使用带 `sequence_number` 的语义事件，以 `response.completed/incomplete/failed` 结束，没有 `[DONE]`。Messages 有其原生块流，不能复用前两者的终结符判断。[Chat streaming](https://api-docs.deepseek.com/api/create-chat-completion/)、[Responses streaming](https://api-docs.deepseek.com/guides/responses_api/)

断线、截断和工具完成应分别处理。Chat 的 `length/content_filter/insufficient_system_resource/aborted` 不能按正常 `stop` 解释；`tool_calls` 表示请求执行工具。Responses 的 `completed` 表示本次生成完成，仍可能携带等待调用方处理的 function call。调用须有完整参数和有效终结状态，还要通过 Schema 与业务校验，才能进入工具执行器；这是应用设计约束。[Chat 终结原因](https://api-docs.deepseek.com/api/create-chat-completion/)、[Responses 状态](https://api-docs.deepseek.com/api/create-response/)

工具写动作已派发、结果尚未持久化时断线，状态应记为 `uncertain`。先按操作 ID/幂等键向真实工具系统查询，不自动重复写入。推理请求可退避重试不代表副作用可重做。本次官方文档未建立通用工具幂等或 exactly-once 保证；示例中的操作台账是应用方案。

错误表列出 400/401/402/422/429/500/503，分别涉及格式、认证、余额、参数、限速、服务错误和过载。当前账号并发上限为 Flash 2500、Pro 500，各 Key 合并计数；429 也可涉及 QPS。等待期间，非流式可有空行，流式可有 `: keep-alive`；10 分钟未开始推理会断开。心跳不证明工具或任务有进展。[错误表](https://api-docs.deepseek.com/quick_start/error_codes/)、[限流与保活](https://api-docs.deepseek.com/quick_start/rate_limit/)

## 6. 缓存、费用与保留边界

磁盘 KV 缓存默认开启。当前机制以已持久化的完整前缀单元匹配；单元可来自请求边界、公共前缀识别和固定 token 间隔。命中仅复用计算状态，输出仍会推理生成；请求仍须携带所需上下文。缓存是 best-effort，构建需秒级，不再使用后通常在数小时到数天自动清理。旧材料若把缓存描述成任意公共前缀立即命中，应注明旧版本。[当前缓存规则](https://api-docs.deepseek.com/guides/kv_cache/)

Chat usage 分别记录 cache hit/miss，Responses 在 `input_tokens_details.cached_tokens` 记录命中。按每百万 token 定价时，可估算 `费用=(命中量×命中价+未命中量×未命中价+输出量×输出价)/1,000,000`。reasoning 是输出细分，不重复加一次。峰谷价格和独立搜索抓取费用另算；价格表明确可能变更。[usage](https://api-docs.deepseek.com/api/create-chat-completion/)、[价格与扣费](https://api-docs.deepseek.com/quick_start/pricing/)

业务用户隔离有官方字段：Chat 的 `user_id`、Messages 的 `metadata.user_id`、Responses 的 `user` 可隔离 KVCache。ID 应为不带真实身份信息的标识。它不替代应用鉴权，也不构成删除请求。[user_id 隔离](https://api-docs.deepseek.com/quick_start/rate_limit/)

本次资料未建立固定 API 数据保留期，也未建立默认不训练或通用零保留保证；逐请求缓存禁用及立即 purge 也缺少公开保证。Responses 的 cache retention 控制不支持，Messages 的 `cache_control` 被忽略。API 的 stateless 与 `store:false` 只说明会话续接/响应存储能力，不能推出缓存或日志不存在。公开隐私政策还明确排除开发者下游终端用户数据处理规则；相应条款和合作方义务需单独确认。[缓存兼容](https://api-docs.deepseek.com/guides/responses_api/)、[开放平台条款 3.3、5.5](https://cdn.deepseek.com/policies/en-US/deepseek-open-platform-terms-of-service.html)、[隐私政策适用范围](https://cdn.deepseek.com/policies/en-US/deepseek-privacy-policy.html)

所有样本均为虚构，见 [protocol-examples.json](protocol-examples.json)。它们没有密钥，未发送 API，也不是协议实测证据。
