# 补充研究：编辑、陪伴、权限与开源实现

这组参照解决传统日记之外的问题：一次 AI 编辑怎样撤销、长期关系怎样延续、数据怎样出站、服务退出后怎样带走原资料。2026-10-30 直接核读以下官方资料，没有登录测试。内部实现只在官方技术文档明确披露时说明，厂商指标不当作 Mori 的性能保证。

## Supernotes：建议是差异，查找是规则

Card Vision 对既有卡片提出修改。Collection Creator 把自然语言变成可再编辑的过滤条件，符合规则的新卡会自动进入集合。AI 首次启用需要同意，通常只发送当前卡与标签。相比输出一段“我替你整理好了”，可编辑规则更容易检查，也能用确定性数据库查询复用。[官方功能](https://help.supernotes.app/en/articles/9386640-ai-superpowers)

Mori 可把“最近一周关于林可的记录”先编译成日期、实体、排除范围等筛选条件，再检索固定版本。模型不能凭过滤语句获得新权限。小改动提供 diff 与选择，长期事实需要本人确认。代价是多一步审阅。对不涉及含义的格式修正可成组接受，避免机械复制逐词点击。

## Craft：整组动作可撤销

Explore 先提议，Execute 才直接改原生文档。最后一次助手动作可以整体 undo。官方当前编辑页列出 macOS、iOS、Windows、Web，早先 Notion 笔记只明确 Apple 两端，不能继续沿用旧平台限制。[编辑说明](https://support.craft.do/en/ai-assistant/editing)

Mori 应给内部整理 operation_group，把新增与修改的版本集中成一个可检查结果。撤销生成反向操作，不删除历史。若对象又被人编辑则预览冲突。日记原话不因 Agent 整理被直接覆盖，外部邮件也不能用 ⌘Z 假装已经撤回。

## Tolan：每轮重新组织“现在需要的记忆”

公开工程案例披露每轮结合近期摘要、人物设定、检索记忆和即时信号组织上下文，另有夜间压缩与矛盾处理。它披露所用 embedding 和向量存储，但这是一篇厂商合作案例，不能证明未来所有版本、账户和实测延迟一致。[工程案例](https://openai.com/index/tolan/)

Mori 借鉴上下文重建与有限记忆，不复制夜间自动裁定事实。压缩只处理可再生成的理解，原记录不动。每轮检索重新核对时间、来源与授权，用户纠错后旧摘要不得因 prompt cache 命中再次出现。角色的声音和动画不能代替“确实记对”的证据。

## Meta Muse：授权权威独立于主 Agent

官方工程文说明主 Agent 运行环境与凭据、许可服务分开，Sentinel 对 connector 动作和网络出站作许可，用户批准直接进入独立权限状态。真实凭据在边界注入。它是公开的具体实现机制，而非仅靠 prompt 提醒 Agent 自律。[安全工程](https://research.meta.ai/blog/security-and-safety-for-ai-agents-our-approach-with-muse)

Mori 首发先采用无任意 shell 的受限 Tools，授权 broker 掌握凭据和出站。只有将来开放自写代码，才评估更重的 VM 与网络隔离。这里借鉴权威分离，不把对方的 Secure VM 或保密模式变成本产品已实现能力。

## Heptabase：范围开关与权限不能混同

官方帮助明确说，关闭 Space search 仍可能使用对话已有、当前页面或用户明确提及资料。它不是阻止 AI 读取特定卡片的系统权限。来源链接也不是全部数据访问日志。[数据范围解释](https://support.heptabase.com/en/articles/13009956-what-space-content-can-the-ai-agent-access)

Mori 的“只看本条”必须生成服务端可强制的 resolved scope，过滤阅读工具和模型 payload。若会话里已有别的私人材料，要提示本次处理会包含什么，不能仅把检索开关关掉。对敏感材料提供真正 deny policy，影响原文、摘要、向量和导出。

## Notion：定时任务有独立对象

Custom Agents 把可重复工作做成配置与权限单独管理的 Agent，和当次对话不同。[官方文档](https://www.notion.com/help/custom-agents)。对 Mori 的启发是：用户满意一次回顾后，可将其保存成 Skill/automation 草稿。指令、资料范围、时区、触发和暂停都可检查，发布新版本不悄悄改过去的运行结果。本轮没有创建 Notion Agent，也未改工作空间。

## Raycast：本地模型不代表所有附属处理本地

官方隐私文分开说明模型、附件与记忆的数据路径。自动化则依赖运行设备和应用状态。[隐私与安全](https://manual.raycast.com/ai/raycast-ai-privacy-security)、[自动化](https://manual.raycast.com/ai/automations)。Mori 需要按任务能力决定 location：本地录音、云端 ASR、服务端回顾或 macOS 本地任务，分别显示。界面不能只写一个“使用本地模型”，却把附件或长期 Memory 送到云端。

## Dot：服务退出也是设计的一部分

New Computer 官网的结束运营公告给了告别与 Request your data 出口。[停运公告](https://new.computer/)。这是历史案例，不推荐为今天可购买的新服务。Mori 必须允许在模型不可用、订阅结束或公司停止运营时导出原资料与理解，不能把人的经历只存在远端会话里。

## Joplin：可以审查的模块分工

官方架构文明确客户端使用本地 SQLite，服务端使用 API、Postgres 元数据和对象存储。同步器与目标适配器分层。Mori 可复用这条抽象边界，把 host UI、文件存储、sync transport 与 Memory 编译拆开。[架构](https://joplinapp.org/help/dev/spec/architecture/)、[同步](https://joplinapp.org/help/dev/spec/sync/)

加密规范另描述分块、同步序列化与多主密钥情况。[规范](https://joplinapp.org/help/dev/spec/e2ee/)。因此 E2EE 是协议与恢复工程，不能把一个 AES 字段贴进 schema 就算完成。Mori 保留原 Markdown 兼容，不照搬 Joplin 的 SQLite 作为原资料权威。

## Memos：先把时间线作为完整产品

官方开源仓库把它定位为自托管的个人思绪时间线，并允许用户选择私有或分享。[仓库](https://github.com/usememos/memos)。本轮只核读仓库入口与公开定位，没有逐文件审计、运行部署或确定某版本数据库配置。可借鉴低结构捕捉，但自托管不自动保证账户隔离、备份和网络安全。Mori 不需要在捕捉前强制决定对象类型。

## stoic：引导在需要时出现

官网展示晨晚反思、可选问题、情绪趋势与习惯反馈，并明示启用 AI 会向提供方发送日记资料。[官网](https://www.getstoic.com/)。Mori 可在用户主动打开回顾时给一个可跳过的问题，首页保持自由录入。不上连续打卡惩罚，不把情绪趋势包装成治疗效果。Mori 的无障碍、真实等待和失败恢复不能被轻柔视觉掩盖。
