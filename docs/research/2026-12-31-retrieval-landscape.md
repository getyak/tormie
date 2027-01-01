# 检索能力调研与后续架构选项

日期：2026-12-31

## 当前已实现与已验证

- 笔记：字面/分词/拼写容错、hybrid 本地双语概念、People 姓名/别名双向解析、显式多路扩展、附件文件名、媒体类型、地点关联、相对时间窗口；另有可选的本地 loopback embedding 召回分支（`note_semantic` 派生向量索引、失败自动降级、不改变 literal/selected/account 边界）。
- 聊天：账户与本地阅读器共用词项查询计划，支持分词、口语填充词和多词 AND。
- 联系人/文库/页面：多词与字段匹配、别名解析、页面正文搜索与摘录。
- Memory：运行时与 MCP 共用查询计划；运行时支持别名。
- 评测：`scripts/agent-eval/experience-replay.mjs` 提供小型确定性诊断；`scripts/agent-eval/retrieval-holdout.mjs` 提供留出风格合成集；`scripts/agent-eval/retrieval-scenarios.mjs` 提供面向真实日常使用场景的脱敏合成基准（工作、家庭、健康、旅行、关系、影音、沟通、Memory、页面与合集），记录召回、完整命中、额外返回、负例、延迟、调用次数和语义子集。
- 语义召回：当配置本地 loopback embedding 服务时，Agent 卡片搜索对无确定性命中或同标签的跨语言标题追加高置信语义结果；已用本机 `qwen3-embedding:0.6b` 做单变量对照。

尚未解决的关键能力：没有本地 embedding 配置时的词表外语义改写仍缺失；配置本地 embedding 后，低置信度的描述性改写（例如仅凭情节描述找动画片）仍可能漏召回；图片像素/扫描 PDF 等附件正文 OCR、真机与完整浏览器验收仍待完成。

## 外部资料要点

- 混合检索常见做法是并行执行稀疏（BM25）与稠密（embedding）召回，再按排名融合（RRF，常见 k=60），而不是直接相加不同量纲的分数；融合后可接交叉编码器重排，候选深度通常远大于最终展示数。来源：[Hybrid search for RAG](https://pradhumngupta.com/writing/hybrid-search-bm25-dense-rrf)、[Qdrant hybrid queries](https://qdrant.tech/documentation/concepts/hybrid-queries/)。
- Agent 长期记忆框架（Mem0、Zep/Graphiti、Letta、LangMem）分别强调混合抽取、时间知识图谱、分层记忆和框架内集成；它们的基准数字依赖数据集与评测口径，不应直接当作产品效果承诺。来源：[Agent Memory in 2026](https://maidul-haque.vercel.app/blog/agent-memory-architectures-2026)。
- 个人知识体常见本地优先形态是“统一 ingest + 关系/实体图 + 向量索引 + 查询编排”，文本抽取（PDF/Office/OCR）与原始文件分离保存，保留来源路径与时间。来源：[Build Your Own Private Knowledge Graph](https://curiousmag.com/?p=98176)。
- `sqlite-vec` 可在 SQLite 内做本地向量检索并跨平台运行，但目前为 pre-v1，升级可能破坏兼容性；若采用必须隔离为可重建的派生索引。来源：[sqlite-vec README](https://raw.githubusercontent.com/asg017/sqlite-vec/main/README.md)。

## 方案权衡

1. **继续确定性检索（现状）**：零模型成本、可离线、来源清晰；无法覆盖概念词表外改写和任意跨语言标题。适合作为默认路径和降级路径长期保留。
2. **本地向量索引**：隐私最佳且可离线；需要选择/下载本地 embedding 模型、同步 SQLite 扩展与多端（服务端/Mac/Web）构建，存储与重建成本高，模型版本变化需要重建索引。
3. **服务端或用户配置的 embedding 提供方**：覆盖多语言和语义改写最直接；但必须遵守现有 AI 处理披露与同意、处理失败/撤销/删除、成本和延迟，并保持异步索引与搜索降级。建议仅在用户明确启用后作为额外召回路，不替换字面路径。
4. **Agent 自主扩展（已上线接口）**：通过 `expansions` 与检索指引由 Agent 提供译名/同义词；无需新索引，但每次检索可能增加模型调用，效果取决于模型是否主动使用。后续可在评估中统计使用率与命中增益。
5. **重排序**：只有在多路召回（字面、概念、别名、向量、Agent 扩展）存在后再引入；可用本地轻量排序或模型重排，必须以离线评测集验证收益，避免只看单一查询样例。
6. **附件正文抽取**：PDF 文本、平台 OCR 结果应保存为独立派生文本层（与 original_text/derived_transcript 同级的来源标注），可重新生成、可删除、不能回写原文；文件名与媒体类型匹配保留为无需模型的第一层。
7. **关系/多跳**：现有 People 别名、已保存链接、地点关联已提供确定性边；后续多跳应优先使用显式或用户确认的关系，推断关系需明确标记，避免把共现当成事实。

## 下一步建议与验收口径

优先顺序建议：

1. **场景评测基准（已添加脱敏场景派生版本）**：`scripts/agent-eval/retrieval-scenarios.mjs` 覆盖工作、家庭、健康、旅行、关系、影音、附件、Memory、对话、页面与合集等真实使用任务，固定 held-out 查询并输出召回/完整/额外/延迟/调用次数；仍建议在 owner-authorized 私有工作区上用真实查询补充验证，数据不入 Git。
2. 先补齐附件正文的可撤销派生文本层（PDF/OCR），纳入现有索引与权限/撤销测试，再评估是否需要向量召回。
3. **本地向量召回（已实现可选分支）**：默认保持确定性路径；配置本地 loopback embedding 端点后，向量作为独立可重建 `note_semantic` 分支按置信度/标签上下文筛选，失败自动降级，并在场景评测上完成单变量对照（55/67 → 65/67，+0 extra）。远程 embedding、跨设备索引和向量索引扩展仍未实施。
4. 跨语言作品名现在可由本地 embedding 召回补充，Agent 显式 `expansions` 与用户确认别名仍是重要补充；不要用无限膨胀的静态词表伪装语义检索。
