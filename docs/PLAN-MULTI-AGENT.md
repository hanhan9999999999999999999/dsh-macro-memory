# PLAN-MULTI-AGENT：宏记忆 × 多子代理协同

> 状态：**方案稿，未开工**。写于 2026-11-28。
> 适用范围：`dsh-macro-memory`（宏记忆）与多子代理编排插件（`dsh-workflow-canvas` 一类）共存时的协同能力。
> 本文档自包含——不看聊天记录也能开工。第 9 节给了交接第一步。

---

## 0. 一句话结论

**宏记忆的多代理优势，来自「状态在磁盘上（库 + 星图）而不是在上下文里」。**

子代理不「接收」上游，而是「去查」。所有具体机制都从这个事实派生：

- 并行度不再受上下文预算约束（每路只查自己需要的几条）；
- 写可以只有一个点（大脑），而视野可以分散（每路都是会提建议的专家）；
- 一次并行任务结束后留下的是可检索的知识，不是一次性日志；
- 「省了多少」可以从上下文体积变成可归因的因果。

编排插件负责「流动」，宏记忆负责「停留」——**这是分工，不是合并。**

### 0.1 三十秒导读（v4 新增：本文档已 700+ 行，先读这 12 行）

| 问题 | 答案 |
|---|---|
| 现在该做哪一步？ | **先跑 §8.0 的四个只读探针**（V1/V7/V8/V9），别写代码。任一未决，对应机制不得实装 |
| 一共要加几个工具？ | **1 个**（`memory_progress`），不是四个——`start`/`done`/`stuck` 都是它的 `state`。见 §4.0.3 |
| 一共要加几个开关？ | **有效开关 6 个**，全部默认 `off`/`allow`，默认行为与 0.17.0 逐字节相同（I1） |
| 最容易错的地方？ | ①钩子时机（§4.M4.1）②写下来的做法在当前代码里跑不起来（v2/v3 各踩一次）③「默认关闭」的判据只写一半 |
| 怎么证明有用？ | §7.4 的 A/B 协议：同一任务跑两档，比 `kind:'yield'` 的命中率与主会话输入 token |
| 验证要不要装画布？ | **不用**。原生 `subagent`/`subagent_fork` 就能造出两路，见 §7.5 |
| 哪三条判据最值钱？ | 「反红」（注释掉判定必须变红）、「成对」（off/on 各测一个值）、「不静默」（截断/降级/猜的都要说出来） |

---

## 1. 前置事实（已核实，不必重新调研）

### 1.1 编排侧（dsh-workflow-canvas 1.7.2，2026-11-26 发布）

- 侧边栏插件，MIT，作者 wasabi2575，`engines.dsh ">=0.2.2-rc.1 <0.3.0-0"`。
- 四类节点：Lead（`id='lead'` 固定入口）/ 子代理（独立子会话，可配 model、`preset: standard|minimal`、`keepSession`、`memoryChildId`）/ Lead 阶段（不建子会话，交回主对话，支持 `need-lead` 暂停）/ 条件裁判（minimal 只读，返回 `{"pass":bool,"reason":...}` 或 `{"branches":[...]}`）。
- 三种连线语义完全不同：`prompt`（上游输出文本拼进下游 brief）/ `structured`（注入 JSON Schema 取 `result.structured`）/ `session-ref`（紫线，下游在**上游同一子会话**里继续跑）。
- 执行器 `executePlan`：Kahn 拓扑校验 → 受控回环（起点必须是 condition、目标必须是严格前向祖先）→ 可达性剪枝 → **动态并发池（默认 4，可调 1–8，依赖满足即启动，不按波次等兄弟）**。
- **上下文裁剪（关键）**：`MAX_UPSTREAM_CHARS = 16000`、`MAX_UPSTREAM_JSON_CHARS = 24000`；`clipUpstreamOutput` 保留**头部 68%**（10,880 字）+ **尾部 25%**（4,000 字），中间折叠成「…[已折叠中间 N 字以节省 Token]…」。
- **它的「记忆」= 子会话续接，不是内容记忆**：两层 LRU，`liveChild`（进程内）+ `childByNode`（落 `<DSH_PROFILE_DIR>/.workflow-canvas-state.json`，键 `sessionId::nodeId`）。
- **它的注入**：只对「● 已启用」且 `sessionId` 严格匹配的**当前主会话**注入画布结构摘要，源码注释写死「绝不泄漏到子代理」。**它没有任何跨会话记忆内容注入机制。**
- 子代理打标：`spec.label = <节点名>#<nodeId>`，前端用 `/#([^\s#]+)$/` 反查状态。

**结论：它在「传得少」，宏记忆在「传得准」，两者正交，可叠加。**

### 1.2 记忆侧（dsh-macro-memory，canonical = `D:\dsh-home\vendor\dsh-macro-memory`）

- 当前 `package.json` / `lib/index.js:37` 都是 `0.17.0`（**未实装**，另一会话在改：canonical HEAD `142e52c`，23 个文件未提交；tag 最新 `v0.16.0`）。
- **工具装配唯一入口**：`lib/macro/tools.js:24 createUnifiedTools({ bridge, config, meowDir })` 返回 8 个 def 的数组，`lib/index.js:424-425` 逐个 `pushTool`，`pushTool`（`:470`）→ `ctx.tools.register(withCost(def.name, def))`。
  8 个 def 各自一个文件：`defs/remember.js:348`、`update.js:43`、`search.js:887`、`read.js:36`、`project.js:174`、`link.js:216`、`dream.js:6`、`admin.js:418`。
- **L0 常驻注入唯一落点**：`lib/index.js:543-587 installGuide` → `ctx.get('systemPrompt')` → `svc.section({ name: GUIDE_NAME 'macro-memory:guide', order 130, text })`。
  文本在 `lib/macro/prompt.js`：`GUIDE_TEXT` `:26`、`GUIDE_MAX_CHARS = 1400` `:20`、`GUIDE_MIN_HEADROOM = 120` `:22`、`GUIDE_TAIL_MARK` `:24`、`guideBudget` `:72`、`clampGuide` `:103`、`buildFullGuide` `:120`、`NAV_TEXT` `:46`。
  **1400 字上限已经被现有正文吃满，新增内容挤不进去** → 见 §4 的落点选择。
- **向量化注入唯一落点**：`lib/macro/neighbor.js:1067` `ctx.on('agent/pre-step', ...)`；`decide` 从 `:878` 起；`logLine('neighbor-skip', reason=...)` 六种出口：`:900 empty-msg`、`:905 subagent`、`:910 short`、`:928 turncap`、`:943 tool`、`:974 empty`、`:1007 edgeturn`、`:1040 llm`。
- **核心障碍（一处）**：`lib/macro/neighbor.js:903-907`

  ```js
  const agent = payload?.agent
  if (agent?.session?.header?.origin === 'subagent') {
    logLine('neighbor-skip', 'reason=subagent')
    return decision
  }
  ```

  `docs/INTERNAL.md:8527` 原话：「子代理会话（`agent.session.header.origin === 'subagent'`）直接跳过：它们有自己的任务上下文，塞主会话的邻域只会干扰」。
  **同类护栏在 `vendor/meow-memory/lib/index.js` 里还有 6 处**（`:12567` window 写入、`:12597` preStepInject、`:12750` turnStoppingCore、`:12895` pre-step model 选择、`:12925` agent/request 路由覆盖）。
- **存储层没有队列/锁/缓存**：`lib/macro/` 下没有 queue / lock / cache / budget 类模块。全部跨轮状态都是按路径的 JSONL 账本，出口只有两个：`store.js:236 appendJsonl(file, entry)` 与 `:225 appendJsonlDetail`。路径工厂：`macroHome() :29`、`ledgerPath() :34`、`pendingPath() :39`、`neighborSeenPath(sessionId) :53`、`neighborSuspectPath(workspace) :70`、`neighborFixesPath(workspace) :86`；`NEIGHBOR_SEEN_MAX_IDS = 400 :100`、`pruneNeighborSeen() :117`、`readJsonlDetail() :181`、`readJsonl() :216`。
  → **加新机制 = 加一种新的 `kind:` 行类型，没有现成基建可复用。**
- **`memory_remember` 的 execute 结构**（`defs/remember.js:381-461`）：`flow.call` 拿主回执 → `supersedes` 处置 → `supersedeAdvice`（`supersedeMode(config)` = off|suggest|apply，`:412-445`）→ `flow.applyLinks` `:446` → `consolidateAfterWrite`（`consolidateMode(config)`，`:449-453`）→ `salienceHintOf`（`salienceMode(config)`，`:457-460`）。
  每个可选行为都走 `xxxMode(config)` 三态（off 连那一枪都不打 / suggest 只出建议 / apply 真动手）——**新建的所有机制都该沿用这个三态开关约定。**
- **已有的「合并/取代」设施**：`markSuperseded`（写「（已被取代：<新 id>「<新内容开头>」，<日期>）」）、`consolidateLineOf`（:266 给旧条加「已巩固进」句）、`CONSOLIDATE_ROWS/DAYS/LEVELS/MAX`。
  `:253-255` 有一条重要判断原话：「merge 态即使配了 write 也只回提示：语义层满了该并进已有那条，但哪条承载这件事不是规则能判的，自动挑一条并进去比不并更糟（会把两件事焊在一起）」。
- **已有事件钩子**：`agent/pre-step`（邻域注入）、`turnStopping`（dream 写入）。画布的 `need-lead` 暂停与受控回环**没有**对应的事件；宏记忆目前只能从「子代理结束了」推断。
- **`client.js:1113 indexSubagentDescendantCount(byId, rootId)`** 已有顺着 `parentId` 往上找 root 的祖先链回溯（`while (node?.origin === "subagent" && typeof node.parentId === "string" && !seen.has(node.id))`），可复用于「这个子代理属于哪个主会话」。

---

## 2. 目标与不变量

### 2.1 目标

1. 子代理**能查**（检索权保留），**不能写**（写权归主 agent）。
2. 一趟并行任务结束后，主 agent 拿到的不是四份互相矛盾的全文，而是**带立场、带证据、带冲突标记**的一束候选。
3. 每趟任务都往库里留一条「这类任务该怎么拆」的 `ops` 记忆，使**下一次的拆分方式自己变好**。
4. 全程可回滚：每个新机制一个 `xxxMode(config)` 开关，默认 `off` 或 `suggest`，行为与现状逐字节不变。

### 2.2 不变量（违反即回滚）

- **I1 默认关闭时，注入内容与工具行为与 0.17.0 逐字节相同。** 判据：同一会话跑两次，`memory_*` 回执 diff 为空、`pre-step` 注入 diff 为空、`createUnifiedTools()` 返回长度 = 8。
- **I2 不新增常驻注入长度。** `GUIDE_TEXT` 已吃满 1400 字（`prompt.js:20/:26`）；任何协同内容的常驻注入必须**替换**现有文本或走按需拉取。
- **I3 不改动 `vendor/meow-memory`。** 它的 6 处 `origin==='subagent'` 早退（`:12567/:12597/:12750/:12895/:12925`）保持原样；所有改动只在 `lib/macro/` 与 `lib/index.js`。
- **I4 不改 `memory.db` schema。** M7 的 `claimBy`/`evidence` 只能落在 JSONL 账本侧，不进 meow 的库。
- **I5 不主动杀进程 / 不重启 DSH。** 改完由主人自己重启。
- **I6 账本与库不做原子假设。** 两套存储（meow 的 `memory.db` + 宏记忆的 JSONL）无法原子写。所有跨两者的写入一律**先库、后账本**，账本行必须带条目 `id`；账本丢失只降级为「丢了证据链」，**绝不能反过来让条目丢失**。
- **I7 所有写入路径都要被管住，包括兼容别名。** `createAliasTools`（`tools.js:43`）打开时会暴露 11 个裸工具（`nebula_ingest` 等），它们走 `bridge.call` 直连 meow，**绕过整个 `lib/macro/` 层**。任何「限制写入」的机制必须显式声明对这条路径无效，或一并覆盖。
- **I8 任何「默认关闭」的判据必须成对写**：`off` 态测什么值、`on` 态测什么值。只写一半的判据在 `on` 态会永远为假地失败，或者在 `off` 态永远为真地放行。

---

## 3. 分工协议（核心设计）

> **编排插件管流动，宏记忆管停留。**

| 维度 | 编排插件负责（会消失） | 宏记忆负责（留下来） |
|---|---|---|
| 谁在跑 | 画布 `children[]`、`spec.label` | `progress` 流水里的 `join` 行 |
| 什么顺序 | `orderNodes` 拓扑排序 | 从 `join` 时序反推，用于记忆预热顺序 |
| 跑到哪 | `subagentTiming`、`.dsh/canvas/<sid>.json` | `progress` 流水行（≤120 字 delta） |
| 何时暂停 | `need-lead` | 触发「合并时刻四问」 |
| 谁被打回 | 回环 `maxIterations` | `supersede` 链 + stale 标记 |
| 怎么拆的 | 节点图结构（一次性的） | `ops` 记忆（可检索、影响下次） |
| 结论是谁的 | 不知道 | `claimBy` + `evidence` |

**一条硬边界**：宏记忆**不去读画布的内部状态文件**（`.workflow-canvas-state.json`、`.dsh/canvas/*.json`）。那会让两个插件的版本互相绑死。所有信息都由**子代理自己通过工具调用上报**——这是唯一稳定的接口。

---

## 4. 机制清单（按落地顺序）

### 4.0 总表

| # | 机制 | 落点 | 成本 | 依赖 | 默认态 |
|---|---|---|---|---|---|
| **M1+M2+M6** | **`memory_progress` 一个工具（`start`/`run`/`done`/`stuck`/`blocked`）+ `kind:'progress'` 行** | 新 def + 复用 `ledgerPath()`（按 workspace 分文件） | 低 | — | `off` |
| **M3a** | **验证 V1（`ctx.tools.register` 装配时机）** | 只读探针，不写代码 | **极低** | — | 无开关 |
| **M3b** | 检索权放行 / 写权剥夺 | `tools.js:24` 索引过滤 **或** `def.execute` 运行时拦截 | 中 | **M3a 结论** | `allow` |
| M4 | 合并时刻四问 | `pre-step` 追加 notice + `memory_admin(action="guide")` 一节 | 低 | **M1+M2**（不是零依赖） | `off` |
| M5 | 候选回传 `memory_propose`（走 B′ 账行） | 新 def + `kind:'proposal'` 行 | 中 | M3b | `off` |
| M7 | `claimBy` / `evidence` 结论归属 | `kind:'claim'` 行 + remember 侧可选参数 | 中 | M5 | `off` |
| M8 | 任务后 `ops` 拆分经验 | **`memory_remember` 回执末尾提示**（不是纯 prompt） | 低 | M1+M2 | `off`（随 `multiAgentLedger`） |
| **M10** | **收益率测量 `kind:'yield'`** | `turnStopping` 汇总 M2 的计数 | 低 | M1+M2 | `off`（随 `multiAgentLedger`） |
| **M11** | **并行超时收口** | `turnStopping` 读 M2 的 `at` 时间戳 | 低 | M1+M2 | `off`（随 `multiAgentLedger`） |
| M9 | 子代理邻域注入 | `neighbor.js:903` 加开关 | 中（风险最高） | M3a | **不进主线**（实验分支，见 §4.0.3 末） |

**推荐落地序（v4 重排）**：**M1+M2（一个工具） → M10 → M3a → M4 → M11+M8 → M3b → M5 → M7**。

理由：①M1+M2 合并后是唯一的新工具，必须先落地，否则没有任何「对象」；②**M10 紧跟其后，因为没有它整套计划无法被证伪**——先有读数，再谈收益；③M3a 是纯只读探针，放在这里是因为 M3b 风险陡增、必须先有结论；④M4/M11/M8 都只读同一份流水，零新基建，可以先做；⑤M3b/M5/M7 是真正改变写入面的部分，放最后，且每步都要 §7.4 的读数支撑。

**M4 依赖表已修正**：原文把 M4 标成「零依赖」，实际它需要 `kind:'progress'` 行（`state:'done'`）才能判断「这一轮有子代理刚交回」。M8 同理（需要知道「这一轮有 N 路并行」才谈得上记 ops）。

### 4.0.1 三处「二者取一」已定（v3：不许把悬念留给下个会话）

v2 里有三处写「二者取一，需定」。**把决定权留给下个会话，等于让它在没有上下文的情况下替我做设计决策**——现在定死：

| 悬念 | 决定 | 理由 |
|---|---|---|
| progress 账落在哪 | **复用 `ledgerPath()`，用 `kind` 区分行类型** | 零新路径、零新 safe 化规则；`ledgerPath()` 本来就是这个插件的通用账本。新增 `progressPath()` 只在「账本行数涨到影响读取」时才考虑（那时 M2 的 prune 已经在管了） |
| 同一 `taskId + nodeId` 重复登记 | **写第二行，并带 `"dup":true`** | 不写 = 丢信息（可能是重启、可能是两路同名）；覆盖 = 破坏 append-only。带标记既能查又能算 |
| `subagentWrite:'deny'` 对兼容别名 | **必须一并拦住**（M3b 完成定义已写） | 声明「未受管」等于承认后门存在且不修；而 `compatAliases` 默认关，最省的做法是**在 `deny` 生效时强制忽略 `compatAliases`**，并在回执说明「deny 期间别名工具被关闭」 |
| **账本按什么隔离多主会话**（v4 新增） | **按 `workspace` 分文件**（`ledgerPath()` 加 workspace 维度，照 `neighborSuspectPath(workspace)` / `neighborFixesPath(workspace)` 的先例） | 不分文件的话，两个主会话同时跑并行会互相算进 `yield` 与超时判断里；分文件读取时天然隔离，不依赖「记得过滤」 |
| **`note` 里出现疑似凭据**（v4 新增） | **打码 + 回执说明**，不静默写入、也不拒绝整个调用 | 拒绝会让子代理放弃上报；静默写入是把凭据落到磁盘账本里，两者都不可接受 |
| **`state:'done'` 之后再发 `run`**（v4 新增） | **默认拒绝**，重开一路应该换新 `nodeId` | 状态机唯一合法流转见 §4.M1+M2；允许重开会让「一路跑了两遍」和「两路同名」在账本里无法区分 |

### 4.0.2 配置键总表（v3 新增：11 个开关必须集中登记，不许散落）

散落的配置键是「默认关闭等于现状」这条不变量的最大威胁：少注册一个，它就读不到配置、永远走默认，看起来关着、实际开着（或反过来）。

| 键 | 取值 | 默认 | 所属机制 |
|---|---|---|---|
| `progressMode` | `off` \| `on` | `off` | M1 + M2 + M6（合并后同一个开关） |
| `progressKeepDays` / `progressMaxRows` | 数字 | `14` / `5000` | M2 清理 |
| `progressMinGapMs` | 毫秒 | `60000` | M2 节流（同一 nodeId 最小间隔） |
| `subagentWrite` | `allow` \| `deny` | `allow` | M3b |
| `joinContract` | `off` \| `suggest` | `off` | M4 |
| `proposeMode` | `off` \| `on` | `off` | M5 |
| `claimMode` | `off` \| `on` | `off` | M7 |
| `multiAgentLedger` | `off` \| `on` | `off` | M8 + M10 + M11（内部记账与提醒，合成一个） |

> **M9 `subagentNeighbor` 不在此表**：v4 起它是实验分支，不进 `config.js` schema、不注册开关（理由见 §4.0.3 末段）。

**三个必做的配套动作**（不做就等于「配了但没人读」）：
1. **全部进 `lib/core/config.js` 的 schema**，非法值按 `countParam` 哲学处理（回默认 + 说出原值为什么被改）；
2. **全部进 `configureSettingsPage`（`lib/index.js:483`）的 `settings.configure({ auto: false })`**，否则主人在面板上根本看不到它们，也就没有「先关掉试试」这条退路；
3. **两个新工具名（`memory_progress` / `memory_propose`）要进 `lib/client.js` 的文案表与改名映射**——仓库有旧名→新名的映射机制（例：`nebula_ingest` 映射到 `memory_admin(action="ingest")`）。漏了这步，面板上会显示空白或旧名，工具本身却能跑，属于「看起来成功了其实没生效」的那类问题。

### 4.0.3 工具面收缩：四个工具并成一个（v4 最重要的一处改动）

主人的验收口径里有一条硬规矩：**「不要加没有用的功能」「宁可少加功能，不许为了好看加没用的东西」**，并要求任何改动都能回答「meow 原有的哪个能力因此变弱了」。拿这条回审 v1–v3 的设计，结论是——**四个新工具里有两个是多余的**：

| 原设计 | 复审结论 | 理由 |
|---|---|---|
| `memory_join({taskId,nodeId,role})` | **并入** `memory_progress`，`state:'start'` | 「我开工了」本身就是一种进度状态；单独立一个工具 = 多一份 schema、多一个开关、多一处回执格式 |
| `memory_progress({state,note,...})` | **保留，成为唯一入口** | 「我还在跑 / 我做完了 / 我卡了」都是它的 `state` |
| `memory_stuck({reason,triedWhat})` | **并入**，`state:'stuck'` | `reason`/`triedWhat` 作为 `state:'stuck'` 时的必填字段；少一个工具名 |
| `memory_propose({items})` | **保留**（M5） | 它有独立语义（写候选账行、不写库），且与进度账是两条不同的消费路径 |
| M10 `yield` / M11 超时 | **不新增工具** | 纯 `turnStopping` 内部记账与判断，模型不需要知道它们存在 |

**收缩后的接口（唯一新增工具的最终形状）**：

```
memory_progress({
  taskId, nodeId, role?,           // state:'start' 时 role 必填
  state: 'start' | 'run' | 'done' | 'stuck' | 'blocked',
  note?,                           // ≤120 字
  searchCount?, hitCount?,          // 累计值，缺省 null（不是 0）
  reason?, triedWhat?               // state:'stuck' 时必填
})
```

**收益（可复核）**：新增工具 **4 → 2**；配置键 **11 → 6**（`progressMode` 吃掉 `joinMode`+`progressMode`+`stuckMode`；`opsHintMode`/`yieldMode`/`stallMode` 都是内部记账与判断，合成一个 `multiAgentLedger`）。**最终主线只有 6 个开关**：`progressMode`、`proposeMode`、`claimMode`、`subagentWrite`、`joinContract`、`multiAgentLedger`（M9 不进主线，见下）。少一个开关，就少一处「漏注册导致默认值走错」的机会。

**逐机制自证（按主人的标准，回答「不加会怎样」）**：

| 机制 | 防住的是哪个**真实会**发生的失败 | 不加会怎样 | 判据 |
|---|---|---|---|
| M1+M2（合并后） | 「子代理跑 40 分钟，中间 39 分钟大脑瞎着」 | 主 agent 只能等超时，无法判断该重开还是接手 | 有 `kind:'progress'` 行且 `state` 流转可见 |
| M3b 写权剥夺 | 「四路同时写，库里出现四条互相矛盾的半成品」 | 主 agent 要花更多 token 清理污染，省下的又还回去 | 子代理写 → 零新增 |
| M4 四问 | 「四份材料被当成四个独立结论直接拼接」 | 冲突被抹平，**事后极难发现** | 注入出现在本次输出前 |
| M5 候选回传 | 「子代理发现了东西，但主 agent 不知道它发现过」 | 要么重复劳动，要么遗漏 | 候选块 ≤600 字可达 |
| M7 claimBy | 「两路矛盾，大脑只能看谁说得有把握」——那是猜 | 结论归属丢失，无法积累「哪路可靠」 | 账本行带 id |
| M8 ops | 「每次拆任务的方式都是重新拍脑袋」 | 十次之后仍在原地 | ops 组有条目（只能人工观察） |
| M10 yield | 「跑完只能说感觉变快了」 | **整套计划无法证伪** | 有 `kind:'yield'` 行 |
| M11 超时 | 「四路都在跑，没有一条会自己停」 | 「跑了半小时什么都没产出」的唯一入口 | 超阈值有提醒 |
| M9 邻域注入 | （**存疑**）它增加子代理上下文，收益未测 | **候选砍掉**——按「不加没用的功能」，它必须先有 §7.4 的 A/B 读数才准上 | 见 §6.5 |

**M9 的处理**：v3 说「最后且默认关」。按主人的口径，**「默认关的可选项」也算加功能**——所以 v4 把它降级为「**实验分支，不进主线**」：不注册开关、不进 config schema，只在本地分支验证；A/B 数据证明它有净收益后，才以开关形式进入主线。这样主线新增面从「11 个开关」缩到「7 个」。

---

### M1 + M2 + M6. 唯一新增工具 `memory_progress`（v4：三条机制并成一个入口）

> **v4 合并决定**：v1–v3 把它们写成三个独立工具（`memory_join` / `memory_progress` / `memory_stuck`）。按主人「不要加没有用的功能」，复审后合并——**`start`、`done`、`stuck` 都是进度状态，不是三种东西**。下面三小节保留各自的设计理由（哪条失败、为什么这样防），但**接口只有一个**。

**统一接口**：

```
memory_progress({
  taskId, nodeId, role?,                    // state:'start' 时 role 必填
  state: 'start' | 'run' | 'done' | 'stuck' | 'blocked',
  note?,                                    // ≤120 字
  searchCount?, hitCount?,                   // 累计值，缺省 null（不是 0）
  reason?, triedWhat?                        // state:'stuck' 时两者必填
})
```

**状态机（唯一合法的流转，非法流转要回执拒绝）**：

```
start ──→ run ──→ done
  │        │  └──→ blocked   （需要大脑决策才能继续）
  │        └────→ stuck      （这条路走不通，体面放弃）
  └────────────→ stuck
done / stuck / blocked 是终态；再写 run 默认拒绝，除非调用方显式给 reopen:true（此时行里带 "reopened":true）
```

**M1 部分（state:'start'）= 自报家门**

**问题**：宏记忆看不见画布节点之间的兄弟关系（`client.js:1113` 只能沿 `parentId` 往上找 root），所以缺一张「开工名单」。没有它，§4.2 的任务级已读账无从建起。

**做法**：`memory_progress({ taskId, nodeId, role, state:'start' })`，子代理开工第一件事调用。写入账本一行：

```json
{"kind":"progress","state":"start","at":1700000000000,"taskId":"canvas-7f3a","sid":"...","nodeId":"api-scanner","role":"扫后端接口","parent":"lead"}
```

**`taskId` 是必填项，不是可选项**（这是原版的漏洞）：每个子代理是**独立子会话**（有自己的 sessionId），而 `session-ref`（紫线）又让下游**复用上游的子会话**（同一 sessionId）。所以「任务级 id」既不能取 sid、也不能取画布 id——只能由**主 agent 在 brief 里显式传下**，子代理原样上报，宏记忆不依赖任何插件内部状态。不给 `taskId` 时回执必须明说「这一行只能按会话归组，`session-ref` 链会把两个节点记成一路」，并允许写入（降级但要说清）。

**但 v3 发现「必填」也有它的问题**：`taskId` 要靠主 agent 写进节点的 `task` 文本里，**而节点可能是用户手画的**（画布 UI 上直接拖一个节点写职责，没有 taskId 这个概念）。那种情况下子代理**根本没地方拿到 taskId**。

**v3 的降级规则（必须实现，否则 M1 在「手画节点」场景彻底失效）**：
1. 子代理没收到 `taskId` → 用自己的 `sessionId` 前 8 位 + 自己的 `nodeId` 作为伪 taskId，并在行里标 `"taskIdSynthetic": true`；
2. 主 agent 读流水时，把「同一主会话下、`join.at` 相差 < 10 分钟、都带 `taskIdSynthetic`」的行**聚成一批**；
3. 回执必须明说「这是按时间窗猜的同批，`session-ref` 链可能把两路算成一路」——**猜就要说出是猜的**，这是 `neighborGapNote` 已经立下的规矩；
4. **聚类的目的只是「让主 agent 知道大概有几路在跑」，不许用它做写入路由或权限判断**——猜出来的批次不能当身份用。

**为什么不能靠输出里写一句话**：输出会被 `clipUpstreamOutput` 裁掉、会被下游误读；工具调用是结构化且必达的。

**回执要求**（沿用 `countParam` 的哲学：改过的就说出为什么）：
- 成功 → `已登记：api-scanner（扫后端接口）。这一轮已登记 N 路：...`
- 重名 → `nodeId api-scanner 已登记过（role=...），这次按「改名」处理` 或拒绝并说明。
- 无 sid → 说明「不知道属于哪个会话，登记在 unknown 下」。

**开关**：不单独设——**它就是 `progressMode`**（`off` 时整个 `memory_progress` 不注册）。**不要三档 `suggest`**——一个工具只有「注册」与「不注册」两态，中间态没有语义（§4.0.2 总表为准）。

**nodeId 的文件名安全化陷阱**：如果 M1 复用 `neighborSeenPath(sessionId)` 那套 safe 逻辑（`store.js:53`，规则是 `[^A-Za-z0-9_.-] → _` 并截 96 字符），**画布的 `spec.label` 是 `<节点名>#<nodeId>`，`#` 会被替换成 `_`**，于是 `开发#a1` 与 `开发#a1b` 可能撞成同一个文件名。**M1 必须做两件事**：①`nodeId` 入库前自校验（只允许 `[A-Za-z0-9_.-]`，否则回执拒绝并说明「这个名字会被 safe 化成 X，和另一路撞车」）；②账本内保留**原始 nodeId**，文件名只是路径，不能当身份。

**判据**（都能红，且**成对写 off/on**，见 I8；v4 起按合并后的 `memory_progress` 写）：
1. **`progressMode='off'`**：`createUnifiedTools()` 返回数组长度为 8 且不含 `memory_progress`；`createAliasTools()` 也不含它。
2. **`progressMode='on'`**：`createUnifiedTools()` 返回长度为 9（**只测 off 的判据在 on 态会永远为假地失败**）。
3. `state:'start'` 调用一次 → 账本末尾多一行 `kind:'progress'`、`state:'start'`，`taskId`/`nodeId`/`role`/`at` 齐全。
4. 同一 `taskId + nodeId` 再发一次 `start` → **写第二行并带 `"dup":true`**（决定见 §4.0.1）。
5. 不给 `taskId` → 行里 `taskId` 为 `null`、`taskIdSynthetic:true`，回执出现「只能按时间窗猜同批」的解释。
6. `nodeId` 给 `a#b` → 回执拒绝并说明「会被 safe 化成 `a_b`，可能和另一路撞车」，**不许静默改写**。
7. **非法流转**：`state:'done'` 之后再发 `state:'run'` → 回执拒绝，或接受但必须带 `"reopened":true`（实现时二选一，默认拒绝——重开一路应该是新 `nodeId`）。
8. 回执中「已登记 N 路」的 N 与账本里同 `taskId`、`state:'start'` 的行数一致。

---

### M2 部分（state:'run' / 'done'）= 阶段闸——让大脑随时看得见

**问题**：现在的模式是子代理跑 40 分钟、一次交 400 字，**中间那 39 分钟主 agent 是瞎的**。

**做法**：同一个 `memory_progress` 工具，`state:'run'` 时追加中间态、`state:'done'` 时收口：

```json
{"kind":"progress","at":...,"taskId":"canvas-7f3a","nodeId":"api-scanner","state":"run","note":"已确认 3 条，卡在 X","chars":87,"searchCount":6,"hitCount":4}
```

**两个计数字段是整套计划的验收依据**：`searchCount` = 这一路到目前为止调了几次 `memory_search` / `memory_read`；`hitCount` = 其中拿到「此前没见过的条目」的次数。没有这两个数，跑完之后只能说「感觉变快了」——而这正是不被接受的说法。

**硬约束**：`note` ≤ 120 字（超了截断并说明「已截掉 N 字，原始长度 M」——不许静默截断，这是 `neighborGapNote` 已经立下的规矩）。

**写入成本与节流（v4 新增：这是 v1–v3 一直没算的账）**：**每一次 `memory_progress` 都是一次完整的模型往返**——子代理要停下来生成一次工具调用，然后拿到回执继续。4 路 × 5 次 = **20 次额外往返**，按一次往返 ~1.5k token 算，光记账就是 3 万 token 开销——**可能比省下的还多**。所以必须节流：

| 规则 | 值 | 违反时 |
|---|---|---|
| 同一 `nodeId` 两次 `run` 的最小间隔 | `progressMinGapMs = 60000` | 回执拒绝并说「距上次仅 N 秒，本次未写入」（`start`/`done`/`stuck` 不受限——它们各只会发生一次） |
| 同一 `nodeId` 的 `run` 行上限 | 8 条 | 超出后回执说「已达上限，后续只记状态变化」并拒绝写 `run`（终态仍可写） |
| 只有「状态真的变了」才值得写 | `note` 与上一行完全相同 → 拒绝 | 回执说「与上一条相同，未重复写入」 |

**权衡说清楚**：节流会让「看得见」变粗（最多每分钟一条），但换来的是**不会为了看得见而把成本推高到净亏**。如果实测发现 8 条不够，可以调，但必须先有 §7.4 的 A/B 数据。

**本质**：「传得早」而不是「传得少」。它解决的不是体积，是**可见性**。而且每条都短到不可能被 `clipUpstreamOutput` 裁掉。

**落点（原版写错，已修正）**：**`progressPath(sessionId)` 不存在**——`store.js` 真实导出只有 `macroHome() :29`、`ledgerPath() :34`、`pendingPath() :39`、`neighborSeenPath(sid) :53`、`neighborSuspectPath(ws) :70`、`neighborFixesPath(ws) :86`。**已决定（§4.0.1）：复用 `ledgerPath()`**，靠 `kind:'progress'|'proposal'|'claim'|'yield'|'prune'` 区分行类型，读者按 `kind` 过滤；写入走 `appendJsonl(file, entry)`（`store.js:236`）。**不复用 `pendingPath()`**——那个是「待入库队列」，语义不同，混用会让 pending 的回放逻辑把进度行当候选处理。

**多主会话隔离（v4 新增，原版会串味）**：主人同时开着多个会话，两个主会话可能**同时**跑并行任务。若所有行写同一个 `ledgerPath()`，`v4 的 yield 汇总`、`M11 的超时判断`、`M4 的「本轮有几路」`都会把别人的行算进来。必须先决定：**账本按 `workspace` 分文件**（`neighborSuspectPath(workspace)` / `neighborFixesPath(workspace)` 已有这个先例，`store.js:70/:86`），或每行强制带 `workspace` + `sid` 且所有读取都按二者过滤。**推荐前者**（分文件，读取时天然隔离，不会因为漏过滤而串味）。这条不修，M4 会在两个会话同时跑并行时把四问注入到错误的一轮里。

**密钥打码（v4 新增，商业产品该有的）**：`note` / 候选正文可能粘进子代理看到的代码片段，其中可能含凭据。写入前扫一遍常见模式（`sk-`、`AKIA`、`ghp_`、`xoxb-`、`-----BEGIN * PRIVATE KEY-----`、长度 ≥32 的高熵串）→ 命中则**打码成 `sk-***` 并在回执说明「检测到疑似凭据，已打码」**。**不许静默写入原文**，也不许直接拒绝整个调用（那会让子代理放弃上报）。

**面板**：可选——渲染端读这个文件画进度条（插件现在完全没有这块界面）。非必须，但它是「传得早」能被看见的唯一方式。

**清理策略（v3 新增，原版漏了，这是会拖垮性能的漏）**：progress 账是**按任务 append、永不删除**的，跑一个月能堆到几万行，每次 `readJsonl` 全量读会把「看得见」变成「读不动」。必须配一条 prune，照 `pruneNeighborSeen`（`store.js:117`）的先例：

- `PROGRESS_KEEP_DAYS = 14`（保留天数）、`PROGRESS_MAX_ROWS = 5000`（总行数硬上限）；
- 触发时机：写入时顺手检查（与 `neighborSeenPath` 同款，不做定时器）；
- 清理规则：**先按 taskId 成组删**（一个 taskId 的所有行一起删，不许留下半组——半组会让 M10 的 yield 汇总算错），再按天数；
- **`kind:'yield'` 行不参与清理**（它是历史读数，价值在长期），单独存或单独保留；
- 清理动作必须留一行 `kind:'prune'` 记录「删了多少条、为什么」，**不许静默删**——这是 `countParam` 与 `neighborGapNote` 一贯的规矩。

**开关**：`progressMode: 'off' | 'on'`，默认 `off`。

**判据**（成对）：
1. **`off`**：工具不注册（`createUnifiedTools()` 长度仍为 8）；**`on`**：长度为 9。
2. `note` 给 200 字 → 文件里的 `note` 长度 ≤ 120，且回执里出现「已截掉」字样。
3. `note` 给空串 → 回执说明「空 note 不算进度」并**不写行**。
4. 连写 3 行后 `readJsonl` 能按 `taskId + nodeId` 正确分组（交错写入不假设顺序）。
5. `searchCount`/`hitCount` 不给 → 行里这两个字段为 `null` 而非 0（**不许把「没上报」当成「零命中」**——那是 `countParam` 哲学的反面）。

---

### M3 总述：四权分离（先别动手，先看 M3a）

> **M3 不是一条能直接落地的机制**：它的落点取决于 §8 V1 的答案，所以拆成 **M3a（只读验证）** 与 **M3b（落地）**。下面这张表是两条路径共用的设计前提。

**核心判断：写、读、裁决、注入 四权分离。**

| 权力 | 工具 | 归属 |
|---|---|---|
| **写** | `memory_remember` / `memory_update` / `memory_link` / `memory_dream` | **只给主 agent** |
| **读** | `memory_search` / `memory_read` / `memory_project` | **必须给子代理**（剥夺等于砍掉省 token 的全部收益） |
| **裁决** | 什么值得记、记哪层、标不标 stale | 只给主 agent |
| **注入** | 决定下一轮带什么进上下文 | 只给主 agent（现状已如此，`neighbor.js:904`） |

**关键**：剥夺的是**写**，不是**读**。这样大脑是唯一的，但眼睛长在每只手上面。

### M3a. 先验证：`ctx.tools.register` 到底在什么时候装配

**为什么单列一条**：原版把 M3 写成一个已定落点（「`lib/index.js:425` 加 origin 过滤」），**那是错的写法**。`apply(ctx, config)` 在插件加载时跑一次，那一刻**没有任何会话**。如果注册是全局的，`isSubagent(ctx)` 在注册时刻永远看不到子代理 → 那段示意代码会**永远为假**，看起来加了权限，实际一行都没拦住。这种「写了但恒不生效」的代码比没写更糟，因为它会让人以为风险已经关掉了。

**做法（只读探针，不改代码）**：
1. 读 DSH 宿主对 `ctx.tools.register` 的实现，看注册表挂在 `ctx`（会话级）还是进程级单例；
2. 起一个子代理会话，打印它的工具清单，看是否包含 `memory_remember`；
3. 结论写成一行落进本文档 §8 V1 的答案位。

**成本**：极低（半天内可完成，不改一行产品代码）。

---

### M3b. 检索权放行 / 写权剥夺（前置：M3a 有结论）

**两条互斥路线，由 M3a 的结论决定**：

| M3a 结论 | M3b 走哪条 | 落点 |
|---|---|---|
| **按会话装配** | 索引过滤（最干净） | `lib/index.js:425` 的 `for (const def of unified)` 里 `continue` |
| **全局装配** | 运行时拦截 | 每个写工具的 `def.execute` 开头查 `exec` 上的 agent/origin |

```js
// 路线一：索引过滤（仅在「按会话装配」成立时可用）
for (const def of unified) {
  if (isSubagent(ctx) && WRITE_TOOLS.has(def.name) && macro.subagentWrite !== 'allow') continue
  pushTool(ctx, cleanups, def, logger)
}
```

**致命补充：兼容别名是未受管的写后门（原版完全漏了）**。`createAliasTools`（`tools.js:43`）一旦打开（`compatAliases === true`），会额外暴露 11 个走 `bridge.call` 直连 meow 的工具——`nebula_ingest`、`nebula_link` 等**完全绕过 `lib/macro/` 这一层**。也就是说：

- 路线一（索引过滤）对它们无效，因为它们是另一批 def；
- 路线二（`def.execute` 运行时拦截）也无效，因为拦的是宏记忆的 def，不是别名 def 内部那次 `bridge.call`。

**所以 M3b 的完成定义必须写成**：「`subagentWrite:'deny'` 时，子代理通过**任一路径**（`memory_remember` / `memory_update` / `memory_link` / `memory_dream` / 11 个兼容别名 / 直接 `bridge.call`）都不能让库新增条目」。做不到就写明「本开关只覆盖统一工具，不覆盖兼容别名」，**不许当成全覆盖交付**。

**开关**：`subagentWrite: 'allow' | 'deny'`，默认 `allow`（= 现状）。

**判据**（成对）：
1. **`allow`**：子代理能调 `memory_remember` 且成功（现状不变）；**`deny`**：回执明确说「子代理没有写权，把发现交回主 agent（memory_propose）」且**库中零新增**。
2. `deny` 时子代理调 `memory_search` **仍然成功**（这条是防止过度剥夺）。
3. `deny` + `compatAliases: true` 时，子代理调 `nebula_ingest` → **必须被拦住**（已决定：`deny` 生效时强制忽略 `compatAliases`，回执说明「deny 期间别名工具被关闭」；见 §4.0.1）。
4. **`deny` 生效位置可验证**：把判定代码注释掉，判据 1 必须变红——不变红说明那段代码在子代理路径上根本没跑到。

---

### M4. 合并时刻四问（ROI 最高，零基建）

**问题**：4 路都完成后，主 agent 最容易犯的错是**把四份材料当成四个独立结论直接拼接交出**。而真实情况往往是：A 确认了 X，B 假设里提了 X，C 推翻了 X。**四份材料之间的冲突才是这轮最有价值的产出，拼接会把它抹平。**

**做法**：主 agent 在「有子代理刚结束」的时刻必须回答四问：

1. **哪两条互相矛盾？**（就算没有也要明说「没有冲突」，不许跳过）
2. **矛盾里谁有证据？**（没证据的一方降级为「待验证」，不许并列呈现）
3. **这轮有没有「库里已有的旧结论被推翻」？** 有 → 立刻 `memory_update` 标 stale 并留取代句。
4. **这四份材料拼得起来吗？** 拼不起来 → 是**拆错了**（四块互相依赖）还是**有人做错了**？**区分这两种，比修任何一条候选都重要。**

**落点（原版写错了触发点，已修正）**：`GUIDE_TEXT` 的 1400 字上限已吃满 → **四问不进常驻注入**，写进 `memory_admin(action="guide")` 的一节（`buildFullGuide`，`prompt.js:120`）。**但「什么时候把这一节塞给主 agent」才是原版的漏洞**：宏记忆根本没有「子代理刚交回结果」这个事件，`pre-step` 只看得见 `messages`，要判断只能正则匹配子代理回执格式——脆且易误判。

真实可用的触发点只有三个，逐个排：

| 触发点 | 可行性 | 判断 |
|---|---|---|
| 画布的 `need-lead` 暂停 | **不可用** | 那是画布内部事件，**没有对外钩子**；用上它就等于违反 §3 的硬边界（读它的私有状态） |
| M1 的 `state:'start'` 行 + 某 node 写了 `state:'done'` | 可用但**依赖子代理自觉** | 子代理忘了写 `done` 就永远不触发 |
| **主 agent 的 `turnStopping`** | **可用且可靠** | 每轮结束都跑；此时读 M2 的流水，本轮若有新增的 `state:'start'` 且（有新 `state:'done'` 行 **或** 该 taskId 下已无活跃路）→ 注入四问 |

**结论（v3 再修一次，v2 的答案也是错的）**：v2 把触发点挂到 `turnStopping`，**那会晚半步**——`turnStopping` 在「模型已经输出完这一轮」之后才跑，注入只能影响**下一轮**；而画布是「一次工具调用带回全部结果」，主 agent 拿到结果那一轮**就是它做总结的那一轮**，下一轮往往不存在。所以挂在 `turnStopping` 等于**把四问塞进一个已经结束的对话**。

**v3 的正确答案：`agent/pre-step` + 识别「工具结果」，不是识别「子代理回执文本」。** v1 说挂 `pre-step` 的理由是错的（它想正则匹配子代理回执格式，脆），但 `pre-step` 这个钩子是对的——只是判据要换成**消息结构**而不是**文本内容**：

| 判据 | 脆/稳 | 说明 |
|---|---|---|
| 正则匹配子代理回执格式 | **脆** | 格式一变就失效；而且主 agent 自己的话里也可能出现同样字眼 |
| **`messages` 末尾存在 `role:'tool'` 且该结果来自画布/子代理调度工具** | **稳** | 结构信息，不依赖任何文本格式；工具名是稳定契约 |

**落地**：`pre-step` 里判断「最后一条是 tool 结果、且 toolName ∈ {`canvas_workflow`, `subagent`, `subagent_fork`}」→ 该 taskId 有 ≥2 路 join → 注入四问。**这条同时解决「注入时机」与「判据脆」两个问题**，而且不需要 M1/M2 之外的任何东西。

**`turnStopping` 仍然有用，但只用于「事后记账」**（M8 的 ops 提醒、M10 的 yield 汇总、M11 的超时提醒）——这些晚一轮没关系，因为它们不需要影响模型当前这一轮。

**一句判断线**：**要影响模型这一次输出的 → 挂 `pre-step`；只是记账与提醒的 → 挂 `turnStopping`。** 这条线以后每个新机制都要先问一次。

**仍然要验（V7）**：`turnStopping` 之后宿主会不会再发一次模型请求？**若不会，所有挂在 `turnStopping` 上的注入机制（M8/M11 的提醒）都会失效**，只能改成 `pre-step` 里的「上一轮标记」。

### 4.M4.1 时机对照（一张表说清三类钩子）

| 钩子 | 跑在什么时候 | 能不能改模型看到的内容 | 适合什么 |
|---|---|---|---|
| `agent/request` | 请求发出前（最外层） | 能（改请求体） | 模型选择、路由覆盖（vendor 已有，`lib/index.js:12925`） |
| **`agent/pre-step`** | **每步之前，messages 已就绪** | **能（追加 messages 末尾）** | **四问、邻域注入、任何「这一次就要生效」的提醒** |
| `turnStopping` | 一轮**输出完之后** | 只能影响下一轮（若还有下一轮） | 记账、汇总、超时判断、下轮才需要知道的提醒 |

**注入形态**：`pre-step` 里走与 `neighbor.js` 相同的 **messages 末尾追加**（`source.kind='macro-memory:contract'`、`form:'notice'`），不碰前缀、不碎缓存；**不进 `systemPrompt.section`**（那是常驻，会违反 I2）。

**为什么 ROI 最高**：零新表、只改一段指令文本 + 一个已有钩子，却防的是「四份材料被抹平」这种**事后极难发现**的错误。

**开关**：`joinContract: 'off' | 'suggest'`，默认 `off`。

**判据**（成对）：
1. **`off`** 时 `buildFullGuide` 输出与现状逐字节相同、`pre-step` 注入 diff 为空；**`suggest`** 时 `memory_admin(action="guide")` 输出里含四问。
2. `suggest` 时 `clampGuide(GUIDE_TEXT)` 长度仍 = 现状（**四问绝不许进常驻注入**）。
3. 触发条件可测：跑一个两路并行的最小任务，**带工具结果的那一次 `pre-step`** 注入里出现四问；单路任务不出现。
4. **反红**：把 `pre-step` 里的触发判断注释掉 → 判据 3 必须变红（不变红说明这个钩子在主会话路径上没跑到）。
5. **时机判据（v3 新增，最容易漏）**：注入必须发生在「模型输出最终总结**之前**」。验证方法——在注入文本里塞一个一次性标记（如 `[M4-TRIGGER-7f3a]`），确认它出现在**同一轮**的模型上下文里，而不是下一轮。**若只出现在下一轮，说明锚点又晚半步了。**

---

### M5. 候选回传 `memory_propose`（四条硬约束）

**四硬约束**（缺一条就会静默失效）：

1. **位置**：必须在子代理输出的**最末尾**。因为 `clipUpstreamOutput` 只保头 68%（10,880 字）+ 尾 25%（4,000 字），候选落中间会被**静默**裁掉且不报错。
2. **体积**：候选块 **≤ 600 字 / ≤ 5 条**（原版写的是 400 字 / 3–8 条，**两个数互相矛盾**：一条标准候选 `[fact] 本仓库用 pnpm 而非 npm —— 我倾向确定，依据 package.json scripts`≈45 字，8 条 = 360 字，再加「另有 N 条未列出」那行就必定超 400）。**现在定死：600 字上限、5 条上限，两条同时生效**——超条数先砍条数（保留置信度最高的），超字数再砍字数并自报砍了什么。
3. **自报筛掉多少**：「另有 N 条低置信度未列出」，否则主代理以为候选就是全部。
4. **不穿过下游**：候选是给大脑的，给下游看会被误当已确认结论，而 `clipUpstreamOutput` 只裁不过滤 → 需要独有分隔符，让编排侧能识别并摘掉。

**实现三选一 —— 但 v3 发现 B 可能根本做不到**：

- A. 靠 `briefFor` 的【要求】加一句 —— 零成本但**会漏**；
- **B. 新工具 `memory_propose(items[])`，由框架在回合末自动拼进交付物末尾 —— v2 说「唯一能保证位置正确」，但这一条有个未验证的前提：插件到底能不能改写子代理的输出文本？**
- C. 主代理事后正则抽取 —— 多一次调用、易漏。

**B 的前提必须验证（V9）**：子代理的最终输出是模型生成的 assistant 消息，**插件有没有「修改别人输出」的权力**？我倾向**没有**——宏记忆现有能力只有「往 messages 追加」和「写账本」，没有「替换某条 message 内容」。如果确实没有，B 就不成立，得换成：

- **B′（推荐降级方案）**：`memory_propose` 不拼输出，而是**写进 `kind:'proposal'` 账行**；主 agent 在 `pre-step` 检测到「有新的 proposal 行」时，**把候选块作为 notice 追加进自己的 messages 末尾**。效果等价（主 agent 一定看得到），位置正确（notice 天然在末尾），而且**不需要动任何人的输出**。代价：候选不再随子代理输出往下游流——这反而正好满足硬约束 4「不穿过下游」。

**B′ 顺带解决了硬约束 4**：既然候选不走上游结果通道，就不需要独有分隔符，也不需要改画布侧 `briefFor`——**两个插件的耦合面从「改画布」降到「零」**。

**候选条目必须带 `sourceState`（v3 新增）**：每条候选记 `{ nodeId, state: 'done' | 'error' | 'stuck' }`。**来自 `error`/`stuck` 节点的候选一律降级**（入库时 `importance` 下调、正文注明「来自失败节点，未复核」），否则失败路的猜测会和成功路的结论混在一个池子里——这正是「半成品污染库」那条风险的具体形态。

**去重指纹（v4 新增：没有它，四路同一结论会写四条）**：v1–v3 一直说「候选自带去重指纹」，但从没定算法。现在定死：

```
fp = sha1(normalize(content)).slice(0, 12)
normalize = 去空白折叠 → 去全半角标点 → 小写 → 去尾部「（已被取代…）」类尾巴
```

- **子代理自己先算**：写候选前用同一算法对自己要提的内容算 `fp`，并在候选里带上；
- **主 agent 入库前查**：`memory_search` / 库内 `fp` 索引任一命中 → 该候选降级为「与已有条目可能重复」并附已有 id，**不静默丢弃**（可能只是措辞不同、确实是新事实）；
- **同一批内去重**：两条候选 `fp` 相同 → 只留置信度高的，回执说「另有 1 条与第 2 条同指纹已合并」；
- **判据**：两条内容仅标点/空白不同 → `fp` 必须相同；「用 pnpm 不用 npm」与「不用 npm，用 pnpm」→ 同 `fp`（顺序不同属于语义相同，算法做不到的部分**必须靠人/模型兜**，所以只降级不丢弃）。

**经济账**（按修定后的 600 字重算）：4 路 × 5 条 × 120 字 ≈ 一轮多 2,400 字实体 + 入库调用，对比省下的是不读 16,000 字上游 → **赚，但不多**。候选放宽到 1,000 字/路**立刻变亏** → 硬上限是经济性要求，不是洁癖。

**格式建议**（每条必须有「我的判断」一栏，不只给事实——这是第 §5.2 条优势能不能榨出来的分水岭）：

```
[记忆候选] 4 条（另有 7 条低置信度未列出）
1. [fact] 本仓库构建用 pnpm 而非 npm —— 我倾向确定，依据 package.json scripts + CI 配置
2. [lesson] 改 lib/client.js 后必须重建产物 —— 我倾向确定，因为 build.mjs 会拼 lib/client.js
```

**开关**：`proposeMode: 'off' | 'on'`，默认 `off`。

**判据**（成对）：
1. **`off`** 时工具不注册、输出末尾无候选块；**`on`** 时末尾有块。
2. 块字符数 ≤ 600 且条数 ≤ 5；超了自动截断并自报「砍掉 N 条 / M 字」。
3. 块前有独有分隔符（如 `[记忆候选]`），编排侧可用正则识别。
4. 模拟 16,000 字上游 → 候选块仍在（验证尾部保留生效）。
5. 给 8 条候选 → 只留 5 条，且回执说明「另有 3 条因条数上限未列入」（不是静默丢弃）。

---

### M6 部分（state:'stuck' / 'blocked'）——体面的放弃

> v4：**不新增 `memory_stuck` 工具**，它是同一个 `memory_progress` 的 `state:'stuck'`（`reason` + `triedWhat` 必填）。原独立开关 `stuckMode` 已并入 `progressMode` 一、这一节只保留设计理由。

**问题**：子代理有三种结束方式：**完成 / 失败 / 卡住**。画布的失败判定只看 `stopReason`（completed / error / max-tokens / refusal）。**「卡住」在画布眼里等于「还在跑」**——没输出、没报错，就挂着，主 agent 等到超时才知道。

**做法**：`memory_progress({ state:'stuck', reason, triedWhat })` → 写 `state:'stuck'` 一行。主 agent 不用等超时，读账本就知哪条路卡住了、它试过什么。

**`blocked` 与 `stuck` 的区别（v4 新增，别混）**：
- **`stuck`** = 这条路自己走不通（技术或信息上不可能），继续投入是浪费 → 大脑该重开一路或自己接手；
- **`blocked`** = 需要**大脑或主人做决定**才能继续（例如「两种方案都可行，选哪个」）→ 大脑该回答，而不是派人重跑。
混用会让大脑做错动作：把「等你选」当成「这条路废了」。

**为什么不能靠自然语言**：卡住的模型往往连一句完整的话都产不出来——**这才是卡住**。能被写进工具调用的状态，比能被写进自然语言的状态更可靠。

**v3 承认这条机制的自相矛盾**：上面那句同时说明——**真正卡死的模型连 `memory_progress(state:'stuck')` 都调不出来**。所以 M6 的真实定位必须缩到：

> **M6 服务的是「体面地放弃」，不是「检测卡死」。** 它覆盖的是「模型还活着、但已经知道这条路走不通」的状态（比如查了 8 次没结果、依赖的工具报错三次）。真正卡死（连 token 都不产）的检测责任**归 M11 超时收口**。

**M11 也有盲区，必须写明**：如果子代理**连 `memory_progress(state:'start')` 都没调就卡死**，宏记忆这一侧**完全不知道它存在**——只能靠画布自己的 subagent 目录。**这是「不读画布私有状态」这条硬边界的代价，必须承认，不许假装覆盖了。** 缓解：把 `memory_progress(state:'start')` 写成子代理 brief 的**第一句要求**（M1 的 brief 模板里排最前），并让 M11 在「主会话有画布工具结果、但流水里零 `state:'start'` 行」时也提醒一次（这条能兜住「全都没报到」的情况）。

**意义**：让「失败」从**沉默**变成**可路由的事件**——主 agent 可以决定重开一路、自己接手、还是带着已知缺口往下走。（**注意**：只有「主动上报」的失败才会变成事件；沉默的卡死仍要靠 M11。）

**开关**：不单独设——`stuck`/`blocked` 与 `start`/`run`/`done` 同一个 `progressMode`（`off` 时整个工具不注册）。

**判据**：
1. 调一次 → 流水多一行 `kind:'stuck'`，含 `reason` 与 `triedWhat`。
2. `reason` 为空 → 回执拒绝并说明「卡住了却说不出卡在哪，等于没上报」。
3. 主 agent 侧能读到「这一轮有 N 路 stuck」。
4. **文档级判据（防止把它当保险）**：本文档任何地方都不许写「M6 能检测卡死」——它只能接收主动上报。

---

### M7. `claimBy` / `evidence`——结论归属与子代理信誉

**问题**：两路分别说「超时 30 秒」「不对，是 60 秒」，大脑只能看谁说得有把握——**这是猜**。

**做法**：`memory_remember` 增加两个可选参数（**只落 JSONL 账本，不改 memory.db schema**）：
- `claimBy`：哪个 nodeId / childId 认领了这条结论；
- `evidence`：它凭哪份文件哪行得出。

冲突处置：
- **有证据压没证据**（不是投票，是谁经得起复核）；
- 两路都有证据 → **不合并**，标 `conflict` 挂起，交主 agent 裁决（这正是 Anthropic §7 的「改一合约一页逐字引用」）；
- 主 agent 判完 → 落 `supersede`，输的那条标 stale 但**保留 claimBy**。

**写入顺序（原版漏了，这是最容易出的故障）**：`claimBy`/`evidence` 落 JSONL 账本，条目本身落 meow 的 `memory.db`——**两套存储，无法原子写**。所以顺序必须死定：

1. **先写库**（`flow.call` 拿回新条目 `id`）；
2. **再写账本**，行里带这个 `id`；
3. 库成功、账本失败 → **只降级为「丢了证据链」**，条目仍在，回执里明说「claim 未落账」；
4. 库失败 → 账本一行都不许写（否则出现「有 claim 没条目」的幽灵行，比丢证据链更糟）。

**禁止反向顺序**：先账本后库时，一旦库失败就会留下一条指向不存在条目的 claim，事后无法判断是「条目被删了」还是「写库崩了」。这是 I6 的具体落地。

**长期价值**：跑十次之后能看出**哪一路 / 哪个模型在哪种问题上可靠**。编排插件永远不会记这个，因为它不留结论。

**开关**：`claimMode: 'off' | 'on'`，默认 `off`。

**判据**（成对）：
1. **`off`** 时 `memory_remember` 参数表里没有这两个字段（schema 不变）；**`on`** 时参数表里有。
2. `on` 时两个条目的 `claimBy` 都落在账本里可查，且账本行的 `id` 能在库里查到对应条目。
3. 制造两条 `evidence` 都非空的矛盾条目 → 出现 `conflict` 标记且**未被自动合并**（对照：现状会走 `consolidate`）。
4. **人为让写库失败**（如只读库）→ 账本零新增（验证「先库后账本」的顺序真的被执行，而不是文档里写着）。

---

### M8. 任务后 `ops` ——把「怎么拆」变成可复用资产

**问题**：`memory_project` 的 `ops` 组**现在空着，没人往那儿写**。

**做法（原版说「纯 prompt 零代码」，那等于没人执行，已修正）**：每趟并行任务结束后，主 agent 应当写一条 `ops` 记忆：

> 「这个项目开并行任务时，按 X 维度拆比较合适，因为 Y；上次 N 路里第 K 路卡在 Z。」

**问题是「谁提醒它写」**。三个可用通道，逐个排：

| 通道 | 会不会被读到 | 判断 |
|---|---|---|
| 塞进 `GUIDE_TEXT` | 常驻、必读 | **不可用**——1400 字已吃满（I2） |
| 在 `memory_admin(action="guide")` 加一节 | 只在主动去读 guide 时才看得到 | 不够，主 agent 不会每轮读 guide |
| **`memory_remember` 的回执末尾** | **回执是唯一 100% 会被读到的通道**（它本来就在回答「刚才记了什么」） | **推荐** |

**落地形态**：`memory_remember` 成功回执的末尾，若本轮流水里存在同 `taskId` 的 ≥2 条 `state:'start'` 且无对应 `kind:'ops-hint'` 行，则追加一句：

> 「这一轮 `taskId=canvas-7f3a` 有 4 路并行。要不要顺手记一条 `ops`「这类任务怎么拆」？（`memory_remember` + `project` + `subcategory: ops`）」

同一 `taskId` 只提示一次（写一行 `kind:'ops-hint'` 防复读）。**开关随 `multiAgentLedger` 一起**（默认 `off`，所以默认行为与现状逐字节相同）。

**为什么这是最便宜的一次改进**：它每一轮都在悄悄改变下一次的拆分方式。**其他机制是在优化一次任务的执行，这一层是在优化所有未来的任务。**

**判据**（成对）：
1. **`multiAgentLedger='off'`**：`memory_remember` 回执与现状逐字节相同；**`'on'`**：有 ≥2 路并行的 taskId 时，回执末尾出现提示句。
2. 单路任务（同 taskId 只有 1 条 `state:'start'`）→ **不出现**提示（避免每轮都念一遍）。
3. 同一 taskId 连调两次 `memory_remember` → 提示只出现一次。
4. 提示句里带**真实**的 `taskId` 与路数，不是占位符。

**取用时只取「做法和坑」，不取结论**——塞结论会让这轮的子代理失去独立判断（更倾向确认旧结论而非重新验证）。这就是 Anthropic「精简胜覆盖」在协同场景的对应：**给过程，不要给答案。**

**最终验收**（这条才是 M8 真正想要的，前面四条只是机制判据）：
5. 一个项目的 `memory_project(group:"ops")` 输出里出现条目。
6. 第二次同类任务时，主 agent 的 brief 里能检索到那条 ops。
**注意**：判据 5/6 测的是「人真的写了」，无法自动红——**它们只能靠跑一次真实任务观察，不许写进 CI 当绿勾**。

---

### M9. 子代理邻域注入（可选，风险最高，默认关）

**做法**：把 `neighbor.js:903-907` 的早退改成开关：

```js
if (agent?.session?.header?.origin === 'subagent' && !subagentNeighborOn(agent)) {
  logLine('neighbor-skip', 'reason=subagent')
  return decision
}
```

**为什么排最后且默认关**：
- `docs/INTERNAL.md:8527` 的原始理由是「塞主会话的邻域只会干扰」——这个理由**没有被证伪**，只是有了预算闸之后风险可控；
- 它会在**子代理侧**直接增加上下文开销，可能比省下的还多（子代理本来只收 300 字，塞 420 字邻域是净亏）；
- 必须配预算闸：按 §5 的思路，只有「邻域命中数 ≥ 2 且字数 ≤ X」才注入。

**开关**：`subagentNeighbor: 'off' | 'on'`，默认 `off`。

**判据**（成对）：
1. **`off`** 时子代理 pre-step 仍落 `reason=subagent`（与现状逐字节一致）；**`on`** 时能注入。
2. `on` 时子代理侧注入字数被预算闸夹住，超了要说出被夹。
3. `on` + 邻域命中只有 1 条 → **不注入**（净亏保护）。
4. **计数口径不打架（v3 新增）**：M9 开启后，**注入进子代理上下文的邻域条数不算进 M2 的 `hitCount`**——`hitCount` 只统计「子代理**主动**调 `memory_search`/`memory_read` 且拿到新条目」的次数。理由：M9 是「送过来的」，M2 记的是「去找的」，混在一起会让 M10 的收益率算不出来（分母是主动检索次数）。两套口径必须分开写进回执说明。

---

### M10. 收益率测量 `kind:'yield'`——让这套计划可被证伪

**问题**：§5 第四层说「记每次检索的收益率」，但原版**没说记在哪、怎么算**。而这是整个计划**唯一能被证伪的部分**——没有它，跑完之后只能说「感觉变快了」。

**做法**：主 agent 的 `turnStopping` 里，对一个刚收口的 `taskId` 汇总一次，写一行：

```json
{"kind":"yield","at":...,"taskId":"canvas-7f3a","routes":4,"searchTotal":23,"hitTotal":9,"proposalKept":7,"proposalDropped":3,"wallMs":1840000}
```

- `routes` = 该 taskId 下 `state:'start'` 行数（去重后的 nodeId 数）；
- `searchTotal` / `hitTotal` = 各 node 最后一条 `state:'run'`/`'done'` 里那两个计数的和（**缺字段的按「未上报」跳过，不当 0**）；
- `proposalKept` / `proposalDropped` = M5 候选实际入库数 / 自报筛掉数；
- `wallMs` = 最早 `state:'start'.at` 到最后一条 `done.at`（或 `turnStopping` 时刻）。

**为什么需要一个独立 kind 而不是塞进 progress**：progress 是**子代理视角**（我在干什么），yield 是**大脑视角**（这一轮值得吗）。混在一起会让「按 nodeId 分组」的读者拿到一行没有 nodeId 的怪数据。

**开关**：随 `multiAgentLedger`（`off` 时 yield/ops-hint/超时提醒全部不写不判，与现状逐字节相同）。

**判据**（成对）：
1. **`off`**：`turnStopping` 不写任何 `kind:'yield'` 行；**`on`**：一轮并行结束写且仅写一行。
2. 某 node 没上报 `searchCount` → `searchTotal` 只加已上报的，且行里带 `"reported":3,"routes":4`（**不许把没上报的数当 0**，那就等于伪造低命中率）。
3. 同一 taskId 重复收口 → 第二行带 `"rev":2`（允许修正，但不许覆盖第一行——账本 append-only）。
4. **反红**：把 `hitTotal` 的累加改成直接赋值 → 多路时数字明显偏小，判据变红。

**怎么用这个数**（这是它存在的意义，不是装饰）：连续三次同一项目的 `hitTotal/searchTotal < 0.2` → 说明这一路检索基本在白查，**该停掉那类检索**（对应 §5 第四层「连续失败就停掉那一类检索」）。

---

### M11. 并行超时收口——「什么时候该收」

**问题**：M2/M6 都在讲「让主 agent 看见」，但**没有一条讲并行什么时候该收**。画布有 `maxIterations` 与并发池，但**一轮并行本身没有时间/成本上限**。4 路都在 progress、主 agent 一直在等，没有任何机制叫停。这是「跑了半小时什么都没产出」的唯一入口。

**做法**：`turnStopping` 里读 M2 流水的时间戳，算「最早一条 `join.at` 距现在多久、该 taskId 下有没有 `done`/`stuck`」：

| 条件 | 动作 |
|---|---|
| 有 `done` 或 `stuck` | 正常，不动 |
| 无 `done` 且 `now - firstJoin.at < stallMs`（默认 20 分钟） | 不动 |
| 无 `done` 且超阈值 | 注入一句到 messages 末尾：「`taskId=X` 的 N 路已跑 M 分钟且无一路交回，考虑用 `memory_progress(state:'stuck')` 收口或直接问主人」 |

**为什么用注入而不是自动终止**：宏记忆**没有权力也**不应该去打断子代理（那是画布的 `canvas-stop` 的职责）。它能做的只是把「该收了」这个判断交给大脑——**给信号，不夺权**。

**开关**：随 `multiAgentLedger`；阈值键名统一为 **`stallMs`**（默认 `1200000`，见 §4.0.2 总表），非法值按 `countParam` 哲学处理（回默认并说出原值为什么被改）。

**判据**（成对）：
1. **`multiAgentLedger='off'`**：不注入；**`'on'`** + 无超时 → 不注入。
2. `on` + 构造一条 21 分钟前、无 `done` 的 `state:'start'` 行 → 注入句出现，且带真实的分钟数与路数。
3. `on` + 有 `stuck` 行 → **不注入**（已经收口了，别再催）。
4. `stallMs` 给负数 → 回默认值，且回执/日志说明「-1 不是有效阈值，已用 1200000」。**M11 绝不终止任何进程**（I5）。

---

## 5. 怎么把优势榨满（正向设计）

| 层 | 优势 | 用到本质的哪部分 | 怎么用到底 | 代价 |
|---|---|---|---|---|
| 一 | **并行度不受上下文预算限制** | 状态在磁盘上，可任意读取 | 并行度按「有几个互不依赖的子问题」定，不被预算绑；8 路时每个下游只读它需要的 3 条 | ①检索吃 CPU（8 路并发 = 8 倍），需要按 query 指纹 + 库版本号做跨会话缓存（现有 `stableDocs` 行缓存思路可扩）；②账本文件并发读，`appendJsonl` 的 O_APPEND 单机原子——**不覆盖**，但**行序会交错**，读者不能假设「后写的在下面」 |
| 二 | **一个大脑 + 多个会提建议的专家** | 裁决权只需单点，视野可分散 | 候选块**每条都带「我的判断 + 证据」**，不只给事实；主 agent 从「做判断」变成「做权衡」 | 需要 M7 的 evidence 字段；格式设计必须强制执行 |
| 三 | **任务从一次性变成可复用资产** | 结论长期留在库里 | **把「怎么拆任务」也记进 ops**，十次之后拆分方式自己变好 | 无（纯 prompt） |
| 四 | **省是可测的** | 账本可以归因 | 记每次检索的收益率（是否命中、命中几条）；**连续失败就停掉那一类检索** | 需要 M2 的 `searchCount`/`hitCount` 承载，由 **M10** 汇总成 `kind:'yield'` 一行；没有这行，本层只是口号 |

---

## 6. 明确不做的事

### 6.1 共享黑板 / 广播

让子代理往一块公共白板写、谁都看得见。听起来协同，其实是灾难：

- **Anthropic 实测：并发写同一页，57 条只剩 41 条**（改成「一合约一页逐字引用」后 57/57，72%→100%）——那就是黑板模式的写实成绩；
- 更糟的是它**制造假共识**：B 看到 A 写的「超时 30 秒」就当既定事实继续推，而 A 那条可能只是猜的。

**并行时最贵的不是信息不够，是信息不知真假。**

### 6.2 只读暂存表（第二个库）

要维护两套 aging、两套去重、两套账本，收益只在于「候选不占输出 token」——那个量级（每条 40 字）根本不值一张表。

### 6.3 读画布的内部状态文件

`.workflow-canvas-state.json` / `.dsh/canvas/*.json` 是它的私有状态，读它等于把两个插件的版本绑死。**所有信息由子代理自己上报。**

### 6.4 动 `vendor/meow-memory`

它的 6 处 `origin==='subagent'` 早退保持原样。宏记忆自己的机制在 `lib/macro/` 里解决。

### 6.5 M9 子代理邻域注入：不进主线（v4 决定）

v1–v3 把它写成「最后一个做、默认关的开关」。按主人的口径 **「不要加没有用的功能」**——「默认关的可选项」也算加功能（多一个 schema 键、多一处面板文案、多一份「关了还会不会漏」的维护面）。它现在的收益只有推测：

- 可能的收益：子代理自己 `memory_search` 时可能查不到「主会话刚聊过、但还没入库」的东西；
- 明确的成本：**每路多注入 420 字 × 4 路 = 1,680 字**，而 §7.4 的 A/B 有没有净收益**从未测过**；
- 已知的反向证据：Anthropic 那条「注入层必须极小（前 200 行 / 25KB）」——420 字 × 4 路不是极小。

**决定**：不进 `config.js`、不注册开关、不进 §4.0.2 总表。**只在本地分支验证**，等 §7.4 的 A/B 数据证明它有净收益（主会话 token 不升、覆盖率上升）之后，才以开关形式进主线。在那之前它连「可选功能」都不算。

---

## 7. 验收与回滚

### 7.0 判据写在哪（v3 新增，原版只说「要有判据」没说放哪）

本仓库的既有惯例是 **一个检查项只写一份实现**，放 `tools/criteria.mjs`，并配 `selfTestChecklist()`：**给每条判据造一个「只该弄红那一条」的输入**，造坏了没红就算这条判据不成立。所以本文档所有机制的判据都要：

1. 落进 `tools/criteria.mjs`（**不要**在 `verify` 与 `doctor` 各写一遍——0.2.35 那次就是这样，两份宽严不同，把旧写法抄回源码时 verify 红、doctor 绿，而绿的那份才是主人会自己跑的）；
2. 每条都有**一个只弄红它的变异输入**（对应本文档反复说的「反红」）；
3. 成对判据（off/on）写成两个独立条目，不许写成一个 `if`；
4. 跑 `check-all` 时**顺序无关、可独立执行**（共享一个临时目录即可，不要串状态）。

### 7.1 每机制的验收口径

- **默认关闭态必须逐字节等于现状**（diff 为空），这是 §2.2 第一不变量；
- 每条判据都要能**红**：写一条特意只弄红它的输入，造坏了没红就算该判据不成立（这是本仓库既有的规矩，见 `tools/criteria.mjs` 的自检思路）；
- 新增判据数、断言数与现有 `verify.mjs` / `doctor` 一并统计，**不许把 1 条断言说成结构性提升**。

### 7.2 回滚路径

1. 每个机制一个 `xxxMode(config)` 开关，`off` 即回到现状；
2. 改动前备份：`D:\备份\<YYYYMMDD-HHMMSS>-multi-agent-stageN\`，回执里写清原路径 / 备份路径 / 还原办法；
3. 分支上先跑 `verify` + `doctor` + 相关 probe，红了先还原再排查。

**回滚的触发条件（v4 新增：原版只说「怎么回滚」，没说「什么时候该回滚」——那不叫可回滚，那叫有备份）**：

| 触发读数 | 判什么 | 动作 |
|---|---|---|
| 连续 3 个任务 `kind:'yield'` 的 `hitTotal/searchTotal < 0.3` | 子代理检索基本是空转，M3 放行检索权亏本 | 关 `progressMode` + `multiAgentLedger`，回到「子代理无记忆」 |
| 主 agent 注入的消息里出现**账本中不存在的记忆 id** | 注入内容被模型编造或串味 | 立刻关 `joinContract`，检查账本按 workspace 分文件是否生效 |
| 同一 `taskId` 下 `state:'start'` 行数与画布实际路数不符 | taskId 传递断了（伪 taskId 聚类失败） | 关 `progressMode`，改回「只靠交付物」 |
| `memory.db` 出现 `SQLITE_BUSY` 且重试 3 次仍失败 | 写入路径没被 M3b 完全管住 | 立即 `subagentWrite:'deny'`，回头查 alias 后门 |
| 账本行数一周内 > `progressMaxRows` 的 80% | 节流没生效或 prune 没跑 | 调 `progressMinGapMs` 或查 prune 触发点 |

**判据**：上面每一行都要有一条能造出来的红测——例如「把 yield 行的手写数据改成 `hitTotal=0, searchTotal=100`，`doctor` 必须报红」。**不能自动判的回滚条件等于没有回滚条件。**

### 7.3 已知风险

| 风险 | 说明 | 缓解 |
|---|---|---|
| 账本并发失真 | 多路同时写同一 JSONL，行序交错 | 读者按 `taskId + nodeId` 分组，不假设顺序；写入保持单行原子（`appendJsonl` 的 O_APPEND） |
| **兼容别名是未受管的写后门** | `createAliasTools`（`tools.js:43`）的 11 个工具走 `bridge.call` 直连 meow，**绕过 `lib/macro/` 整层**；`subagentWrite:'deny'` 对它们无效 | M3b 完成定义必须写「任一路径都不能新增条目」，或显式声明覆盖不到；`compatAliases` 默认关，保持关着是最省的解法 |
| **账本与库不同步** | claim 落账本、条目落 `memory.db`，两套存储无法原子写 | I6 + M7「先库后账本、账本带 id」；库失败则账本零写；账本失败只降级为丢证据链 |
| **「写了但恒不生效」的代码** | M3 若在全局装配下用索引过滤，判定永远为假，看起来加了权限实际没拦 | M3a 先验证；M3b 判据 4 要求「注释掉判定代码则判据变红」 |
| 主 agent 成为瓶颈 | 4 路 × 600 字候选 + 判重 + 写 5–15 条 | 子代理回传自带去重指纹（自己先 `memory_search` 把可能已有的 id 写进候选）——这正是「保留检索权」的真正价值：**检索在替大脑分担判断** |
| 半成品污染库 | 子代理的猜测被当结论 | M3b 写权剥夺 + M7 evidence 必填（无证据降级为「待验证」） |
| 省 token≠省钱 | 下游本来只收 300 字时塞 800 字是净亏 | 600 字硬上限 + 5 条上限 + 命中阈值（邻域命中 < 2 条不注入） |
| 一轮并行永不收口 | 4 路都在 progress，没有时间上限 | M11 超时提醒（只提醒、不终止） |
| **没有读数，无法证伪** | 跑完只能说「感觉变快了」 | M10 `kind:'yield'` 行是整套计划的验收依据 |
| M3 假设可能不成立 | `ctx.tools.register` 可能是全局装配而非按会话 | 见 §8 V1；**M3a 未出结论前 M3b 不准开工** |

### 7.4 A/B 协议——怎么证明「变好了」（v4 新增，整套计划唯一的对外交付物）

主人对发版的要求是「同一份冻结语料、只换引擎」的横比表，涨幅还要标明几题、分母多大。这套计划也必须照这个口径，否则做完只能说「感觉更快」。

**固定的一对任务（跑两遍，只改开关）**：

| 项 | 值 |
|---|---|
| 语料 | 本仓库 `docs/` 任选 3 篇（内容固定、不联网） |
| 任务 | 「从这 3 篇里整理出 X/Y/Z 三类结论，各带出处行号」 |
| 分路 | 原生起 3 个 `subagent`（**不用画布**，见 §7.5），每路 1 篇 |
| A 档 | 全部开关 `off`（现状） |
| B 档 | `progressMode:'on'` + `proposeMode:'on'` + `multiAgentLedger:'on'`，其余 `off` |

**要记的四个数**（缺一个就不算证明）：

1. **主会话输入 token**（A→B 的变化）：这才是「省去上下文开销」的直接读数；
2. **`kind:'yield'` 行的 `searchTotal` / `hitTotal`**：检索有没有真命中，命中率 < 0.3 说明这套东西在做空转；
3. **结论覆盖率**：任务要求的 X/Y/Z 三类结论，A/B 各自拿到几条、错几条（**质量不许下降**——省 token 却答少了是失败，不是优化）；
4. **总 wall time**：记账与检索都吃时间，A→B 变慢多少要写出来。

**汇报格式**（照主人要的横比表）：

| 档 | 主会话输入 token | search/hit | 结论覆盖 | 错误结论 | wall time |
|---|---|---|---|---|---|
| A（全关） | ... | ... | .../3 | ... | ... |
| B（progress+propose+ledger） | ... | ... | .../3 | ... | ... |

**判定线（事先写死，不许事后解释）**：B 档要算「成功」必须同时满足——① 主会话输入 token **下降 ≥ 20%**；② 结论覆盖率**不低于** A；③ 错误结论数**不高于** A。只满足 ①② 但错结论变多 → 是「少读多猜」，按失败处理。

### 7.5 验证不依赖画布（v4 新增：这是最容易漏的一条）

**整套计划的验证都不需要装 `dsh-workflow-canvas`。** 原生 `subagent` / `subagent_fork` 就足以造出「两路并行」：

| 机制 | 不装画布怎么验 |
|---|---|
| M1/M2/M6（进度） | 主 agent 起 2 个 `subagent`，brief 里要求各自先 `memory_progress(state:'start')`、跑中间态发 `run`、完事发 `done` |
| M3b（写权剥夺） | 起一个子代理，brief 里让它**尝试** `memory_remember`，看是否被拒、库内是否零新增 |
| M4（四问） | 主 agent 一次消息里发两个 `subagent` 调用（同一轮），两个结果回来后下一轮看是否收到 notice |
| M5（候选） | 子代理调 `memory_propose`，看主 agent 下一轮是否把候选块追加到 messages 末尾 |
| M10（yield） | 跑完一轮看 `kind:'yield'` 行是否生成、字段是否齐 |
| M11（超时） | 把 `stallMs` 调到 5000，起一个不调 `done` 的子代理，看 5 秒后是否有提醒 |

**与画布解耦后的语义损失**（必须写在纸面，不许假装覆盖）：没有 `nodeId` 的图形语义、没有拓扑序（不能按上游顺序预热记忆）、没有 `need-lead` 暂停点（M4 只能靠「一轮内出现多个 subagent 结果」这个信号）。**但所有「省上下文 / 不打架 / 可测量」的核心能力都成立**——因为它们依赖的是「子代理会自己上报」，而原生子代理一样会上报。

**这条同时是一道门槛**：如果某个机制在不装画布时**验不了**，说明它其实依赖画布的私有语义 → 按 §6.3 的硬边界，它不该进主线。

---

## 8. 开工前必须验证的事（待验证项）

- **V1（M3a 的唯一任务，最高优先）**：`ctx.tools.register` 是「插件 apply 时按会话装配」还是「全局装配」？
  - 若按会话 → `lib/index.js:425` 的 origin 过滤成立（路线一，最干净）；
  - 若全局 → 只能运行时拦截（路线二，在 def 的 `execute` 里查 agent/origin 并回拒），**且必须同时处理 `createAliasTools` 的 11 个别名**。
  - **验证方法**：①读 DSH 宿主对 `ctx.tools.register` 的实现，看注册表挂 `ctx` 还是进程单例；②起一个子代理会话，打印它的工具清单，看是否含 `memory_remember`。
  - **结论写在这里**：`V1 答案 = （待填）`。**M3b 开工前这一行必须有值。**
- **V2**：`agent/pre-step` 的 `payload.agent` 在子代理会话里是否**始终**带 `session.header.origin='subagent'`（现在 `neighbor.js:904` 依赖它，但只验证过「能早退」，没验证过「会不会缺」）。
- **V3**：`pre-step` 的 `decision.messages` 是否允许在**末尾**追加（`neighbor.js` 已这么做，但那是主会话路径）；子代理路径是否同样可用。
- **V4**：画布 `session-ref`（紫线）让下游在**上游同一子会话**里跑——此时「一节点一 nodeId」的假设不成立，`memory_progress(state:'start')` 会登记同一个 nodeId 两次；而 `taskId` 若取 sid 也会把两节点记成一路。**M1 已把 `taskId` 改成必填、由主 agent 从 brief 传下**，但「同一 taskId 下同一 nodeId 出现两次」仍要按 §4.0.1 的 `dup:true` 处理。
- **V6**：`turnStopping` 的 payload 里有没有**会话 id 与消息**？（M8/M10/M11 都挂在它上面）。这条原版没有，是补十条漏洞时发现的。
- **V7（v3 新增，决定一半机制生死）**：`turnStopping` 跑完之后，**宿主会不会再发一次模型请求**？若不会，所有「挂在 `turnStopping` 上的注入」（M8 的 ops 提醒、M11 的超时提醒）都会失效——因为它们只能影响一个不存在的下一轮。**验证方法**：在 `turnStopping` 里注入一个带标记的 notice，看该标记是否出现在下一次 `pre-step` 的 messages 里；若任务已结束、没有下一次，就说明这些机制只能改成「写一个待读标记，由下一次 `pre-step` 消费」。
- **V8（v3 新增）**：`pre-step` 里**能不能看到工具名**？（M4 的判据从「正则匹配文本」改成「识别来自调度工具的 tool 结果」，前提是能看到 `toolName` 或等价标识。看不到就只能退回文本匹配，脆度上升，必须在文档里标注。）
- **V9（v3 新增，决定 M5 实现方式）**：插件**能不能改写子代理的最终输出文本**？我倾向不能（现有能力只有「往 messages 追加」与「写账本」）。若确认不能 → M5 走 **B′**（`kind:'proposal'` 账行 + 主 agent 自己在 `pre-step` 追加），而不是原来说的「框架拼尾段」。**这条没结论之前 M5 不许按 B 实现。**
- **V5**：DSH 版本兼容。画布要求 `>=0.2.2-rc.1 <0.3.0-0`；宏记忆的 `engines.node >=24`。两者在 0.2.x 上共存的实际行为未实测。
- **V10（v4 新增，M1+M2 开工前必答）**：`ledgerPath()`（`store.js:34`）当前**是不是按 workspace 隔离的**？
  - 已经是（路径里含 workspace）→ §4.0.1 的「按 workspace 分文件」直接成立，M1+M2 零额外成本；
  - 不是（全局单文件）→ 要么给它加 workspace 维度（会影响所有既有读者，风险中等，需单独一条判据「老账本仍可读」），要么每行带 `workspace` 且**所有读取路径强制过滤**（更容易漏）。
  - **结论写在这里**：`V10 答案 = （待填）`。**M1+M2 开工前这一行必须有值。**

---

## 9. 交接第一步

**下一个会话接手时，按这个顺序做前三件事：**

1. **读**：本文件 §1.1 / §1.2（事实），确认 `neighbor.js:903-907`、`tools.js:24`/`:43`、`index.js:424-425`、`prompt.js:20/:26` 五处行号仍然对得上（这个仓库在被人改，行号会漂）。
2. **验证 V1 / V6 / V7 / V8 / V9**（§8）：V1 决定 M3 走哪条路；V6 决定 M8/M10/M11 能不能拿到上下文；V7 决定「挂 `turnStopping` 的提醒」会不会落进一个不存在的下一轮；V8 决定 M4 能不能用结构信号而不是文本匹配；V9 决定 M5 走 B 还是 B′。**五条全只读、不改一行产品代码。** 其中 **V1/V7/V9 是「不许开工清单」**：任一未决，对应机制不得实装。
3. **只做 `memory_progress`（M1+M2+M6 合体）**：一个 def + 状态机 + 一处落点（先答 **V10** 定「按 workspace 分文件」怎么落）+ 八条判据（含成对 off/on）。做完跑 `verify` + `doctor`，给主人看七个读数：默认关闭时 `createUnifiedTools()` 长度（应 8）、开启后长度（应 9）、`kind:'progress'` 行数与 `state` 分布、重复 `start` 的 `dup:true`、`taskId` 缺失时的伪 taskId 与 `taskIdSynthetic`、`nodeId` 带 `#` 时的拒绝原文、`note` 超 120 字时的截断说明原文。

**`memory_progress` 做完之前不要碰 M3b/M5/M7**——它们都依赖「能看见这一轮有哪几路」。**M10 不要晚于 `memory_progress` 的下一版**：没有读数，后面每一条改动都无法证明「真的变好了」。

---

## 10. 与既有路线的关系

- 本文档**不动**任何既有计划（`PLAN-0.4.md` / `PLAN-0.6.md` / `PLAN-COMMERCIAL.md` / `PLAN-LOCOMO.md` / `PLAN-UNIVERSAL.md`）。
- 建议挂到下一个空闲波次，**不抢 0.17.0 的档期**：0.17.0 正在被另一会话实装（canonical HEAD `142e52c`，23 个文件未提交），此时插进去必然撞车。
- 本文档对应的记忆条目：`0mx00t9qs`（剥夺写权）、`0mx00xzu8`（三层三药）、`0mx010brd`（claim/progress/budget）、`0mx00y099`（候选四硬约束）、`0mx010c78`（无队列/锁/缓存）、`0mx01b5e0`（本文件结构与本轮修订）。

---

## 11. 修订记录

### v2（2026-11-28，主人「完善计划」后）

第一版（v1）写完之后自查出十条漏洞，v2 全部落进正文。**前三条的严重度不是「细节没写全」，而是「写下来的做法在当前代码里跑不起来」**：

| # | v1 的问题 | v2 怎么改 | 落在哪一节 |
|---|---|---|---|
| 1 | M3 的拦截点可能**永远是假**（`apply` 在插件加载时跑，那时没有会话）；兼容别名是未受管的写后门 | 拆 **M3a**（只读验证）/ **M3b**（落地）；完成定义改成「任一路径都不能新增条目」 | M3a、M3b、I7、§7 |
| 2 | M4 **没有触发事件**（没有「子代理刚交回结果」这个事件）；`need-lead` 无对外钩子 | 触发点改挂 **`turnStopping` + M1/M2 流水**；总表依赖改为 M1+M2 | M4、§4.0 |
| 3 | M8 **没人执行**（不进 guide 就不知道要写 ops） | 执行通道改为 **`memory_remember` 回执末尾提示**（唯一 100% 会被读到的通道） | M8、`opsHintMode` |
| 4 | `progressPath(sessionId)` **不存在**（我编的） | 写明真实导出清单；二选一：复用 `ledgerPath()` 或新增 `progressPath()`，开工前必须定 | M2 落点 |
| 5 | 「任务级 sessionId」在 `session-ref` 下**不成立** | `taskId` 改为**必填**，由主 agent 从 brief 传下；缺失时降级但必须说清 | M1、V4 |
| 6 | M5 的 400 字 / 3–8 条**互相矛盾** | 定为 **600 字 / 5 条**，两条同时生效，超了就自报砍了什么 | M5 |
| 7 | M1 判据**只写了一半**（只测 off 态） | 全部判据成对写 off/on，并立为 **I8** | I8、M1 判据 |
| 8 | **没有收益测量口径** | 新增 **M10**：`searchCount`/`hitCount` → `kind:'yield'` 汇总行 | M2、M10、§5 第四层 |
| 9 | M7 的账本与库**无法原子写** | 立 **I6**：先库后账本、账本带 id、库失败则账本零写 | I6、M7 写入顺序 |
| 10 | **没有「并行该收」的机制** | 新增 **M11**：`turnStopping` 读 `join.at`，超阈值只提醒、不终止 | M11 |

**另外新增的**：M3b 判据 4「注释掉判定代码则判据必须变红」（防「写了但恒不生效」）、§8 **V6**（`turnStopping` 的 payload 是否有会话与消息）、M8 的判据 5/6 标注「只能靠真实任务观察，不许进 CI 当绿勾」、用户视角的 `nodeId` safe 化撞车规则。

**v1 里被判定为错误的三处字面量**（下个会话不许再照抄）：`progressPath(sessionId)` 不存在；「M4 零依赖」不成立；「M3 落点在 `lib/index.js:425`」只在「按会话装配」成立时才对。

### v3（2026-11-28，主人「还有什么不足 继续完善计划」后）

v2 之后又自查出十条，**其中两条是 v2 自己引入的新洞**，比 v2 修掉的那些更隐蔽：

| # | 问题 | v3 的改法 | 落在哪一节 |
|---|---|---|---|
| 1 | **致命：M4 挂 `turnStopping` 会晚半步。** `turnStopping` 在「模型已输出完」之后跑，注入只能影响下一轮；而画布一次工具调用带回全部结果，主 agent 那一轮就是做总结的那一轮，下一轮往往不存在 → **等于把四问塞进一个已结束的对话** | 锚点改回 **`pre-step`**，但判据从「正则匹配子代理回执文本」换成 **「`messages` 末尾是来自 `canvas_workflow`/`subagent`/`subagent_fork` 的 tool 结果」**（结构信号，不依赖文本）。并立一条判断线：**要影响本次输出 → `pre-step`；只记账/提醒 → `turnStopping`** | M4、§4.M4.1 时机对照表、V7 |
| 2 | **致命：M5 的「框架拼尾段」可能根本做不到。** 插件没有改写别人输出的权力（现有能力只有「往 messages 追加」与「写账本」） | 降级方案 **B′**：`memory_propose` 写 `kind:'proposal'` 账行，主 agent 在 `pre-step` 自己追加成 notice。**顺带把硬约束 4 变简单**——候选不走上游通道，就不用改画布 `briefFor`，耦合面降到零 | M5、V9 |
| 3 | 严重：`taskId` 在**用户手绘节点**时无处可塞 | 降级规则：用 `sessionId[:8]+nodeId` 当伪 taskId、标 `taskIdSynthetic`、按 10 分钟时间窗聚类，且**明确不许用猜出来的批次做写入路由或权限判断** | M1 |
| 4 | 严重：**M6 自相矛盾**——真正卡死的模型连 `memory_stuck` 都调不出来 | 把 M6 定位缩到「体面地放弃」，明确「检测卡死归 M11」；并承认 M11 的盲区（连 `join` 都没调就卡死 → 宏记忆完全不知道它存在） | M6 |
| 5 | 中：progress 账**永不删除**，一个月几万行把「看得见」变成「读不动」 | 加 prune：`PROGRESS_KEEP_DAYS=14`、`PROGRESS_MAX_ROWS=5000`、**按 taskId 成组删**（半组会让 yield 算错）、`yield` 行不参与清理、清理必须留 `kind:'prune'` 记录 | M2 |
| 6 | 中：候选**缺来源状态**，失败路的猜测与成功路的结论混在一个池子 | 每条候选带 `{nodeId, state:'done'|'error'|'stuck'}`，来自 error/stuck 的一律降级并注明「未复核」 | M5 |
| 7 | 中：判据**没说写在哪**（verify/doctor 各写一遍的历史教训） | 新增 §7.0：全部进 `tools/criteria.mjs`，每条配一个「只弄红它」的变异输入，成对判据拆成两条不许写成一个 `if` | §7.0 |
| 8 | 中：**11 个配置键没有集中登记**，也没进面板与文案表 | 新增 §4.0.2 配置键总表 + 三个必做配套（`lib/core/config.js` schema、`configureSettingsPage`（`lib/index.js:483`）、`lib/client.js` 文案与改名映射） | §4.0.2 |
| 9 | 轻：M9 与 M2 的**计数口径打架**（注入来的邻域算不算 `hitCount`） | 明确分开：`hitCount` 只统计子代理**主动**检索的命中；M9 是「送来的」不进分母 | M9 判据 4 |
| 10 | 轻：三处「二者取一，需定」把设计决策推给下个会话 | 全部定死（复用 `ledgerPath()` / 重复登记写 `dup:true` / `deny` 时强制关别名） | §4.0.1 |

**v2 里被判定为错误/存疑的三处**（同样不许再照抄）：①「M4 必须挂 `turnStopping`」——会晚半步；②「M5 方案 B 是唯一能保证位置正确的」——前提（能改写输出）未验证，默认走 B′；③「M8 的执行通道是 `memory_remember` 回执末尾」——仍然成立，但它依赖 V7（`turnStopping` 后是否还有下一轮），若没有下一轮，回执这条也要改成「下次 `pre-step` 消费待读标记」。

**新增待验证项**：V7（`turnStopping` 之后还有没有下一轮）、V8（`pre-step` 里能不能看到工具名）、V9（插件能不能改写子代理输出）。**这三条与 V1 一起构成「不许开工清单」——四条任一未决，对应机制不得实装。**

### v4（2026-11-28，主人第三次「继续完善计划」后）

这一轮的方向**不是继续加，而是砍**——因为把主人的验收口径（`0mwmeyus`）摆在桌上重读了一遍：「不要加没有用的功能」「宁可少加功能，不许为了好看加没用的东西」「任何改动都要能回答 meow 原有的哪个能力因此变弱了」。拿这条回审 v1–v3，翻出来的问题大部分是**我自己在加戏**：

| # | 问题 | v4 的改法 | 落在哪一节 |
|---|---|---|---|
| 1 | **四个新工具里有两个是多余的**：`join` 就是 `state:'start'`，`stuck` 就是 `state:'stuck'`。多一个工具 = 多一份 schema、一个开关、一处回执格式 | **合并成一个 `memory_progress`**，附状态机（`start → run → done/blocked/stuck`，终态不许回 `run`）；配置键 **11 → 6** | §4.0.3、§4.M1+M2+M6、§4.0.2 |
| 2 | **M9「默认关的可选项」也违反主人口径** | 降级为**实验分支**：不进 `config.js`、不注册开关、不进总表；等 A/B 数据证明净收益再进主线 | §6.5 |
| 3 | **记账本身可能比省下的还贵**（v1–v3 从没算过）：4 路 × 5 次 `memory_progress` = 20 次额外模型往返 ≈ 3 万 token | 加节流三规则：同 nodeId 最小间隔 60s、`run` 行上限 8 条、`note` 与上一条相同则拒绝 | §4.M2 节流表 |
| 4 | **多主会话会串味**：账本单文件时，两个主会话同时跑并行会互相算进 `yield` 与超时判断 | 按 `workspace` 分文件（照 `neighborSuspectPath(workspace)` 先例）；新增 **V10** 验证 `ledgerPath()` 现状 | §4.0.1、§4.M2、V10 |
| 5 | **候选的「去重指纹」只有名词没有算法** | 定死 `fp = sha1(normalize(content)).slice(0,12)` + normalize 三步；命中只降级不丢弃 | §4.M5 |
| 6 | **账本会记进凭据**（`note`/候选可能粘进 `sk-`、`AKIA`、私钥） | 写入前扫六类模式，**打码 + 回执说明**，不静默写、也不拒绝整个调用 | §4.M2 |
| 7 | **只有回滚路径，没有回滚触发条件**——那不叫可回滚，那叫有备份 | 五条触发读数表（yield 命中率 < 0.3、注入出现账本里没有的 id、行数与实际路数不符、`SQLITE_BUSY` 三次、行数过 80%），每条都要有能造出来的红测 | §7.2 |
| 8 | **整套计划没有 A/B 协议**，做完只能说「感觉更快」 | §7.4：固定三篇语料、三路原生子代理、两档开关，记四个数（主会话输入 token / search-hit / 结论覆盖率 / wall time），判定线事先写死 | §7.4 |
| 9 | **验证被默认绑在画布上**（其实不用装画布） | §7.5：六个机制逐个给「原生 subagent 怎么验」；并立门槛——**不装画布就验不了的机制，说明它依赖画布私有语义，不该进主线** | §7.5 |
| 10 | **文档 700+ 行没有入口**，下个会话要读完全文才知道先做什么 | 新增 §0.1 三十秒导读（七个问答） | §0.1 |

**v3 里被判定为需要修正的三处**（不许再照抄）：①「四个新工具」（现在是**两个**：`memory_progress` + `memory_propose`）；②「M9 默认关的开关」（现在**不进主线**，连开关都没有）；③「`joinMode` 三态讨论过又统一成两态」（`joinMode` 这个键**已经不存在**了，全部并入 `progressMode`）。

**v4 的读数**：文件从 756 行 → 见交付回执；新增/改写 11 处；**新增功能面净减少**（工具 −2、开关 −5、主线机制 −1）。这是本文档第一次「改完比改前更小」的版本。
