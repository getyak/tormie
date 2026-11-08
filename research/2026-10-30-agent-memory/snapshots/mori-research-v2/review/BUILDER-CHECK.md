# v2 草案的第二次检查

已读主任务的 `ARCHITECTURE-v2.md` 与 `CACHE-SPEC.md`，没有修改主目录。本次判断针对设计是否补上机制，不能代替实现验收。

| 原发现 | v2 当前状态 | 实施前应保留的条件 |
|---|---|---|
| R1 提交序与快照 | 已提出所有写入口先锁tenant barrier、事务counter和不可变events；bootstrap物化revision清单 | H与清单必须来自同一一致DB快照；token过期不得清空本地outbox |
| R2 发布与缓存屏障 | 已提出epoch、source叶依赖和主库eligibility | 最终正文读取把epoch与eligibility放在同一SQL一致快照或显式读租约内，不能先查epoch后无条件回缓存正文 |
| R3 复合租户边 | 文字约束已补，仍需DB实施 | `invariants.sql`仅是未执行的模式示意；循环与节点类型检查不能由示意FK自行完成 |
| R4 编码与来源 | 已区分raw和NFC，旧UTF-16兼容待机器草案 | 旧源不可证时标legacy_unverified，不按当前body回填历史引用 |
| R5 主张确认 | 已拆ClaimRevision和adoption/eligibility，确认不继承 | 确认存revision与内容/证据hash；时间另保留原表达、精度、unresolved与解析依据 |
| R6 工具恢复 | 已补sweeper→reconciliation和unknown；承认网络非原子 | claimed未开始可重领，started后未知不得盲重试；provider幂等保留窗口也要记录 |
| R7 授权闭包 | 已补selector与resolved scope manifest | 出站时展开派生摘要、消息、附件的所有source leaves，证明全集是授权范围子集；exact grant不继承到新revision |
| R8 删除与共享媒体 | 已提出检查同账户活引用及按对象版本删除 | 检查与GC/新manifest提交共享对象锁和GC lease；否则仍有check-delete竞态。删除请求先冻结清除manifest |
| R9 journal恢复 | 已补old/new hash三态、staging和phase | before_hash比较与replace放在现有NSFileCoordinator范围；多日文件/外部修改不能被整文件replay覆盖 |
| R10 缓存与预算 | CACHE-SPEC已给层、key、容量/淘汰与min_visible_seq | 缓存数字为试验预算。API批次/字节/递归/扇出及worker预算需版本化常量和负例 |

主任务已收到上述补充建议。v2可作为后续实施设计继续推进，条件是把这些边界同步到机器schema、接口前置条件与验收用例，再由真实数据库和设备证明。
