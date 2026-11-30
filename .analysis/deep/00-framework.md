# 第 0 章 全景：它到底在解决什么，以及靠什么解决

## 0.1 问题定义

一个 LLM agent 在 DSH 里工作，天然受三个约束：

| 约束 | 具体表现 | meow-memory 的应对 |
|---|---|---|
| 无状态 | 新会话不记得上次说过什么 | 每个工作区一个 SQLite，跨会话落盘 |
| 上下文有限 | 塞不进所有历史 | 只注入「此刻相关」的少量条目，其余靠工具按需读 |
| 上下文会丢 | 压缩后早期内容被摘要替换 | 检测压缩事件，下一轮重注入 |

它没有发明新范式，做的是把这三件事工程化：**存得住、找得回、进得去、改得动**。

## 0.2 四个动作，彼此解耦

整套东西可以拆成四个能独立开关的动作（这也是「三档闸门」`dream / inject / write` 的来源）：

```
        ┌──────────┐         ┌──────────┐
        │  WRITE   │         │  INJECT  │
        │  写记忆  │         │  进上下文 │
        └────┬─────┘         └────┬─────┘
             │                    │
        ┌────┴────────────────────┴────┐
        │        STORE (SQLite)        │
        │  soul/user/project/fact/     │
        │  lesson/topic/rules          │
        └────┬─────────────────────────┘
             │
        ┌────┴─────┐
        │  DREAM   │
        │  整理归档 │
        └──────────┘
```

- **WRITE**：`memory_remember / update`，以及 reflect 轮里模型自己判断要写什么；
- **INJECT**：`pre-step` 里把文本拼进消息数组，三条路径（首轮快照 / 每消息命中 / 压缩重注入）；
- **DREAM**：空闲窗口里把相关条目重新喂给模型，让它改内容、拆条目、合并重复、改状态；
- **STORE**：唯一权威数据源，所有状态（含 dream 租约）都落在这里，进程内无权威状态。

## 0.3 模块依赖图

宿主源码 17 个文件，依赖是干净的树，没有循环（`index.ts` 是唯一的编排者）：

```
                         ┌──────────┐
                         │ index.ts │  装配 / 事件 / 注入链 / HTTP / 命令
                         └────┬─────┘
        ┌──────────┬──────────┼──────────┬───────────┬──────────┐
        │          │          │          │           │          │
    ┌───┴───┐  ┌───┴───┐  ┌───┴───┐  ┌───┴────┐  ┌───┴───┐  ┌───┴────┐
    │ db.ts │  │inject │  │ tools │  │ dream  │  │trust  │  │home-dir│
    │       │  │  .ts  │  │  .ts  │  │  .ts   │  │  .ts  │  │  .ts   │
    └───┬───┘  └───┬───┘  └───┬───┘  └───┬────┘  └───┬───┘  └───┬────┘
        │          │          │          │           │          │
        │      ┌───┴───┐      │      ┌───┴────┐      │          │
        │      │bm25.ts│◄─────┘      │reflect │      │          │
        │      └───────┘             │  .ts   │      │          │
        │                            └───┬────┘      │          │
        │                        ┌───────┴────┐      │          │
        │                        │dream-signal│      │          │
        │                        └────────────┘      │          │
   ┌────┴─────┐  ┌──────────┐  ┌──────────┐   ┌──────┴─────┐  ┌─┴────────┐
   │migrate   │  │migrate-v0│  │prompt-   │   │auth-gate   │  │defaults  │
   │  .ts     │  │   .ts    │  │loader.ts │   │   .ts      │  │  .ts     │
   └──────────┘  └──────────┘  └──────────┘   └────────────┘  └──────────┘
                                    ▲
                              ┌─────┴──────┐
                              │source.ts   │  delegate.ts
                              └────────────┘
```

三条隐含约定：

1. **`db.ts` 不认识上层**：它只提供 CRUD 与租约原语，不知道「注入」「dream 轮」是什么；
2. **`inject.ts` 只产出文本**：它不做 splice，splice 在 `index.ts`；
3. **`tools.ts` 不直接写库前的语义判断**：去重、合并、状态语义都在工具层，`db.ts` 只管存。

## 0.4 一次对话的完整时间线

把宿主事件按真实顺序摊开（`session/event` 与 `agent/pre-step` 两条流并行）：

```
[用户输入]
   │
   ├─ session/event: user/message ──► 判定是否插件消息 → isPluginTurn
   │                                  非插件 → turnHadMessage=true
   │
   ├─ agent/pre-step(enter) ────────► preStepInject
   │      ① 未信任外部库？→ 插 external-memory-notice，结束
   │      ② 有 reinjectPending？→ 插 reinjection 快照，结束
   │      ③ priorUser===0（首轮）？→ migrateLegacy + 插 initial 快照
   │                                + 首次建库提示 first-create-notice
   │                                + 未设语言时 welcome-guide
   │      ④ 否则 → buildHitInjection → 插 hit 快照
   │
   ├─ 模型推理 ← 看到 [长期记忆] 或 [可能相关的记忆] 段落
   │
   ├─ 工具调用（memory_search / remember / ...）
   │      └─ session/event: tool/result → touchWindow（5s 节流）
   │
   ├─ assistant/message ─────────────► touchWindow
   │
   └─ turn/end ──────────────────────► turnStoppingCore
          ① 还原 delegate 模型路由
          ② 是 dream 轮？→ advanceDream / finalizeDream
          ③ 反射门控：工具步 ≥7 且最后一步不是 memory_* → 投递 reflect 消息
          └─ 否则什么都不做
                 │
                 ▼
        [空闲 3 小时 + 非峰时]
                 │
        dreamSweepTick → claimDream → 第 1/2/3 组 → 模型回写 → stampDream
```

## 0.5 三条读取路径

| 路径 | 触发 | 内容 | 上限 | 代码 |
|---|---|---|---|---|
| 首轮快照 | 该会话第一条真实用户消息 | soul + user + 全局 rules + 记忆导引 | 全量（但 soul/user 本就少） | `inject.ts:316` |
| 每消息命中 | 第二条用户消息起，每条 | fact/lesson/topic/rules 的 top-K | `hitTopK=2` | `inject.ts:588` |
| 压缩重注入 | 压缩结束后的下一轮 | 快照 + 本会话查过的项目全景 + 写过的记忆 | 项目 8 / 记忆 20 | `inject.ts:489` |

三者互斥：一次 `pre-step` 只会走其中一条（`index.ts:1446-1633` 的顺序 return）。

## 0.6 三条写入路径

| 路径 | 谁决定写 | 时机 | 质量 |
|---|---|---|---|
| 人类显式 | 用户说「记一下」→ 模型调 `memory_remember` | 任意轮 | 最高，人有明确意图 |
| reflect 自动 | 模型被追问「有没有值得记的」 | 连续 ≥7 工具步的 turn 末尾 | 中，取决于模型自觉 |
| dream 整理 | 模型被要求重读相关条目 | 空闲窗口 | 修正性，负责改/合/归档 |

三条路径都走同一套工具（`memory_*`），所以去重、gate、状态语义只有一份实现。

## 0.7 状态存放地总表

这是排查问题时最有用的一张表 —— 出问题先看状态在哪：

| 状态 | 位置 | 生命周期 |
|---|---|---|
| 记忆条目 | `<ws>/.dsh-meow/memory.db` 七张表 | 永久，除非显式删 |
| 窗口活跃度 / dream 租约 | 同库 `windows` 表 | 永久行，字段滚动更新 |
| dream 进度快照 | 同库 `dream_meta` 的 `dreamplan:<sid>` | 一次整理期间 |
| dream 失败计数 | 同库 `dream_meta` 的 `dreamfail_*` | 到成功或放弃 |
| 整理历史 | 同库 `dream_log` | 永久（无清理） |
| 本会话注入账本 | `<ws>/.dsh-meow/sessions/<safe-sid>.json` | 随会话，压缩时部分释放 |
| 会话 → 工作区映射 | `<home>/window-index.json` | 跨重启 |
| home 位置 | `$DSH_HOME/storages/meow-memory-home.json` + `<home>/home-dir.json` | 永久 |
| 工作区是否可信 | `<home>/trusted-workspaces/<sha256>.json` | 永久 |
| 迁移幂等位 | `<home>/migrate-v0-state.json` | 永久 |
| v0 迁移备份 | `$DSH_HOME/pre-migrate-backup/` | 永久（不自动删） |
| 语言偏好 / 提示已读 | 同库（`__welcomeGuide__` 等标记走 accessed 账本） | 永久 |
| 运行日志 | `<home>/perf.log`、`settings-diag.log`、`apply-error.log` | 48h 自动清理 |

**注意**：`window-index.json` 是唯一的「跨库索引」，它坏了不会丢记忆，只是接口查不到会话对应的工作区（`resolveWorkspaceForSession` 会回退到 `sessionPersistence.list()`）。

## 0.8 一次命中的调用栈

以第二条用户消息为例，实际执行的函数链（深度优先）：

```
ctx.on('agent/pre-step')
 └─ preStepInject(agent, messages)
     ├─ messages.filter(source.kind === 'user')          // index.ts:1498
     ├─ isUntrustedMemoryWorkspace(ws)                    // trust.ts
     ├─ isReinjectPending(ws, sid, dir)                   // inject.ts
     ├─ priorUser 计数（扫 session events）                // index.ts:1545
     └─ buildHitInjection(db, ws, sid, query, opts, dir)  // inject.ts:588
         ├─ readSeen(ws, sid, dir)                        // 已注入/已检索集合
         ├─ db.listSearchable()                           // 七表联查（全表读）
         ├─ keywordHitScore(row, tokens, ...)             // bm25.ts:329
         ├─ 去重（seen 过滤）+ 排序 + 取 topK
         ├─ markSearched / markInjected / markAccessed    // 写会话账本
         └─ 拼 markdown 文本
     └─ messages.splice(idx, 0, createMemorySnapshotMessage(text, meta))
```

这条链上任何一步抛异常，都会被 `preStepInject` 外层 try/catch 吞掉并 `return decision`（fail-open），人类消息照发。

## 0.9 三个「不变量」

读代码时抓住这三条，其余细节都可推导：

1. **插件永不改写用户消息**：只向数组插入新消息，且新消息 `source.kind !== 'user'`；
2. **插件轮永不触发插件轮**：`isPluginTurn` 一旦为真，不刷新活跃度、不排反思、不触发 dream（防自激）；
3. **同一个 turn 最多一条反思**：`reflectQueuedTurn` 以 `sid → turn` 记录，跨 turn 才重置。

## 0.10 名词表

| 名词 | 含义 |
|---|---|
| 快照（snapshot） | 一条合成的 user 消息，`source.form='snapshot'`，内含 `__meta__` 段供客户端折叠 |
| 通知（notice） | 同上但 `form='notice'`，带 ≤120 字摘要，用于欢迎/建库/外部库提示 |
| 命中（hit） | 按当条消息关键词检索出的少量条目 |
| 重注入（reinjection） | 压缩后补回上下文的那一批 |
| 窗口（window） | 一个会话在 `windows` 表里的一行，记录活跃时间与 dream 租约 |
| 封存（stamp） | dream 结束时把本会话条目的 `updated_at` 抬到本轮时间戳 T |
| 插件轮 | 由插件自己投递的 user 消息所开启的 turn（reflect / dream） |
| 三档 | 会话级的 `dream` / `inject` / `write` 三个开关 |
| 信任门 | 工作区自带 `.dsh-meow` 但非本机创建时，暂停一切记忆行为 |
