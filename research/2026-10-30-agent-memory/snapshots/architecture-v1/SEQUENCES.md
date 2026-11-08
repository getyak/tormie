# 三条端到端时序（虚构资料）

这些流程定义目标行为，未连接真实服务。`examples.json` 保存相同场景的机器可读断言。

## 离线语音到跨端 Memory

```mermaid
sequenceDiagram
 participant I as iOS
 participant L as 本地Vault与journal
 participant S as 同步API
 participant O as 私有对象存储
 participant C as 编译worker
 participant W as Web
 I->>L: 原音频+record revision+outbox
 L-->>I: durable；显示已保存
 I->>S: reserve(asset hash, size, realm)
 S-->>I: reservation / 短期端点
 I->>O: PATCH chunks
 Note over I,O: 网络断开，重启后HEAD取可信offset续传
 I->>S: verify asset
 S->>O: 校验长度与sha256
 S-->>I: verified
 I->>S: push(op_id, base=0, manifest)
 Note over S: revision+manifest+event+receipt同事务
 S-->>I: accepted revision=1
 W->>S: pull(cursor)
 S-->>W: record+manifest；媒体尚未本地下载
 Note over C: 无出站grant则停止，不调用ASR或模型
 I->>S: 用户授权指定音频给指定提供方作转写
 S->>C: eligible job
 C->>S: transcript source revision + proposed claims
 Note over S: 核对输入/授权/删除epoch后原子发布
 W->>S: pull
 S-->>W: 转写与Memory草稿，显示原音频依据
 I->>S: 确认指定版本的偏好Memory
```

## 用户纠错与慢任务竞争

```mermaid
sequenceDiagram
 participant U as 用户
 participant S as API与Postgres
 participant A as 旧编译A
 participant B as 新编译B
 participant R as 检索与会话
 A->>S: 固定source v1与epoch1
 U->>S: 转写周四改周五，If-Match v1
 Note over S: 保留原音频和v1；新增v2、更正审计与失效事件
 S->>R: 旧claim及依赖摘要立即不可作当前依据
 S-->>U: 更正已保存，理解更新中
 A->>S: 迟到结果，要求发布v1输出
 S-->>A: 拒绝：输入已过时
 B->>S: 固定v2，读有效来源闭包
 B->>S: 新claim+Daily+dependencies原子发布
 R->>S: 检索当前理解
 S-->>R: 新结果+v2引用，旧版仅供审计
 Note over U,R: 打开笔记只附着引用，未产生user_sent
```

## 删除与离线旧编辑

```mermaid
sequenceDiagram
 participant W as Web
 participant S as API与Postgres
 participant I as 离线iOS
 participant J as 清除worker
 participant C as 慢ASR或模型
 W->>S: DELETE record, If-Match v2
 Note over S: tombstone与deletion epoch3；撤下依赖闭包；停待执行工具
 S-->>W: 不可见，物理清除排队
 I->>S: 旧base=v1的编辑（恢复联网）
 S-->>I: 410 withdrawn；保留本地recovery branch
 C->>S: epoch2迟到结果
 S-->>C: 拒绝发布；清理临时对象
 J->>S: claim删除job，取完整依赖闭包
 J->>J: 清原件/转写/缩略图/向量/摘要/含源内容消息
 J->>S: 各阶段receipt
 I->>S: pull tombstone并应用，ack
 Note over J,S: 备份到期清除；恢复备份先重放删除账本
 Note over W,I: 离线设备和已发送第三方副本未确认前不宣称全部物理消除
```
