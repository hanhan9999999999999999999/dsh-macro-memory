# 架构

本文描述 `dsh-macro-memory` 在 0.77.0 时的结构：有哪些层、每层负责什么、一次工具调用如何穿过它们、哪些边界不能越；历史读数与旧版行为见 [CHANGELOG](CHANGELOG.md)。

工程读数（0.81.1）：10 个 `memory_*` 工具经宿主 `projectToolSchema` 投影后的参数 schema 合计 **21,050 B**。这是内部预算读数，由 `tools/probe-host.mjs` 实测并守住上限；公开说明只讲用户可见能力。

先给结论：

- 它是一个**融合层**，不是又一个记忆引擎。底层是 meow-memory（记忆库）与 nebula（星图），本仓库负责把两者拼成一个对 agent 友好的工具面。
- 它有三张对外面：10 个 `memory_*` 工具、`/dream` 与 `/meow-trust` 命令、两个界面面板。
- 它有一个不依赖 DSH 的内核 `lib/core`，同一个内核同时服务 DSH 插件、MCP 服务、CLI 与独立 UI。
- 它的写路径只有一条：所有写操作最终落到同一个 SQLite 库；读路径有本地检索、星图扩散、融合排序三层。
- 它的注入分四层：常驻的 L0 手册（实测 1,279 字符）、L0.5 版本化常驻状态（只带规则和未完成待办，走消息尾部）、命中注入（本轮检索结果）、每轮可选的星图邻域块（默认开，可关）。

## 1. 全局分层

```mermaid
flowchart TB
  subgraph Host["宿主层"]
    DSH["DSH / Cordis 运行时"]
    MCP["MCP 客户端"]
    CLI["命令行"]
    WEB["浏览器"]
  end

  subgraph Surface["对外面"]
    T["10 个 memory_* 工具"]
    C["/dream · /meow-trust"]
    P["宏记忆 · 星图面板"]
  end

  subgraph Macro["融合层 lib/macro"]
    B["bridge / facade"]
    F["fusion 融合排序"]
    I["prompt 注入"]
    N["neighbor 邻域注入"]
    R["redact 出口脱敏"]
    V["visibility 可见性"]
  end

  subgraph Core["内核 lib/core"]
    E["engine 装配"]
    S["serve 单写者"]
    CT["client 三档连接"]
    TR["trust 信任门"]
    O["owner 归属"]
    M["migrate 版本门"]
    PA["paths 路径解析"]
  end

  subgraph Vendor["随包引擎 vendor"]
    MEOW["meow-memory：七层记忆库"]
    NEB["nebula：星图"]
  end

  subgraph Data["数据"]
    DB[("memory.db<br/>SQLite")]
    GRAPH[("星图索引<br/>可重建")]
    LOG["dream-debug.log / 快照"]
  end

  DSH --> T
  MCP --> T
  CLI --> E
  WEB --> P
  T --> B
  C --> B
  P --> CT
  B --> E
  E --> TR --> O --> M
  E --> MEOW
  E --> NEB
  MEOW --> DB
  NEB --> GRAPH
  E --> LOG
  B --> F
  F --> MEOW
  F --> NEB
  I --> DSH
  N --> NEB
  B --> R
  B --> V
  S --> DB
  CT --> S
```

三条纵向关系要记住：

1. **对外面不直接碰库**。工具、命令、面板都通过内核或 bridge。
2. **融合层不拥有数据**。它只做选择、排序、改写和注入；真正的读写归 meow/nebula。
3. **内核不知道 DSH 的存在**。`lib/core` 只依赖 Node 标准库与 vendor 引擎，所以 CLI/MCP 能复用同一套语义。

## 2. 目录与职责

```text
lib/
  index.js              插件入口：配置、装配、注入、工具面热更新
  core/                 与宿主无关的内核
    engine.js           一次装配的全部依赖与 8 工具
    paths.js            数据目录、记忆库目录、平台差异
    config.js           插件自身配置（与宿主配置分离）
    mini-host.js        最小宿主，供 CLI/MCP/测试使用
    trust.js            工作区信任门
    owner.js            记忆归属（private/workspace/global）
    migrate.js          schema 版本门
    serve.js            单写者共享服务
    client.js           三档连接（standalone/shared/readonly）
    daemon.js           可选的后台常驻
    fence.js            AGENTS.md 等文件的围栏写入
    agents-file.js      宿主指令文件发现与拼接
    breadcrumb.js       崩溃面包屑与自愈护栏
  macro/                融合层
    bridge.js           工具调用桥：执行、渲染、改口、脱敏
    facade.js           只改写 tools/systemPrompt/get/inject/plugin 的 ctx 代理
    tools.js            10 个统一工具与旧名别名
    defs/               每个工具的参数 schema 与说明
    prompt.js           L0 常驻手册与预算
    fusion.js           本地榜 + 星图榜 + RRF 融合
    neighbor.js         每轮星图邻域注入
    redact.js           14 条出口脱敏规则
    secret.js           入库敏感信息提示
    visibility.js       按 agent 计算 hidden 范围
    store.js            融合层自己的账本文件
    injectledger.js     注入账本面板
    spend.js            成本估算与实测
  mcp/                  MCP stdio 服务
  ui/                   本地只读界面
  rerank/               重排（含中文稠密模型）
  dense/                模型下载与缓存
vendor/
  meow-memory/          记忆库引擎（七层、召回、合并、dream）
  nebula/               星图引擎（节点、边、路径、mute）
```

目录边界的原则：

- `lib/core` 不允许 import `lib/macro`，反过来可以。这样内核能被独立打包、独立测试。
- `lib/macro` 不允许直接 `new` 一个数据库连接；所有读写走引擎暴露的接口。
- `vendor/` 是随包发布的第三方代码，改动要同步上游说明与 `THIRD-PARTY-NOTICES.md`，不能当作普通业务代码随手改。
- `tools/` 是开发期脚本，不进入运行时。任何“产品需要的行为”不能只写在 tools 里。

## 3. 插件入口与装配

入口是 `lib/index.js`。

```js
export const name = 'macro-memory'
export const version = '0.51.0'
export const inject = ['tools']
```

`apply(ctx, config)` 的顺序：

1. 关闭宿主自动生成的设置页（本插件自带设置面板）。
2. 创建 bridge，把 `ctx.tools.register` 与 `ctx.systemPrompt` 接管。
3. 用 facade ctx 把 meow/nebula 两个引擎挂进 `engines`。
4. 装配重排器，并设置 `setRerankProvider`。
5. 设置 `setInjectionHiddenProvider`（0.48 起的私密过滤）。
6. 挂 meow/nebula 的注入与工具。
7. 后台补中文稠密模型（失败不阻塞启动）。
8. `buildSurface` 建 8 工具与 L0；配置变化时 `syncSurface` 热更新。

配置解析分三段，顺序不能反：

```text
meow 旧段铺底  →  根键覆盖        （meow 配置）
nebula 原样                       （星图配置）
macro 默认  →  旧 macro 段铺底  →  根键覆盖   （融合层配置）
```

这样做的原因：历史版本把配置写在 `meow:`/`macro:` 段里，新版本允许直接写根键；两套写法必须同时可用，且根键优先。任何“只读根键”或“只读旧段”的改法都会让一部分老用户静默失效。

## 4. 一次工具调用的完整路径

以 `memory_search` 为例：

```mermaid
sequenceDiagram
  participant A as Agent
  participant T as 工具层
  participant B as bridge
  participant E as engine
  participant TR as trust
  participant M as meow
  participant N as nebula
  participant F as fusion
  participant R as redact

  A->>T: memory_search(query, ...)
  T->>T: withRequiredArgs 校验必填
  T->>B: call('memory_search', args)
  B->>E: call(...)
  E->>TR: 信任门（首次/未信任）
  TR-->>E: allow / deny + 说明
  E->>E: schema 版本门
  E->>E: serve 共享层选择
  E->>M: 本地检索
  M-->>F: 本地候选（带分数/命中词）
  E->>N: 星图召回/扩散
  N-->>F: 图候选（带路径/强度）
  F->>F: RRF 融合、分层、截断
  F-->>B: 回执
  B->>R: 出口脱敏（9 个内容工具）
  R-->>B: 改写后的回执
  B-->>A: 文本/结构
```

几个容易误解的点：

- **信任门在引擎里，不在工具层**。所以 CLI、MCP、UI 都受同一条规则约束，绕不过去。
- **版本门在信任门之后**。库比适配层新时进入只读，不是拒绝启动；用户仍能查，但不能写。
- **共享层选择发生在执行前**。有活着的 serve 就转发，没有就本地执行；两者语义一致。
- **脱敏在最后**。它只改“回给模型/用户的文本”，不改库里的原文。这样导出、备份、再次读取都不受出口策略影响。

## 5. 存储模型

一个工作区一个记忆库：

```text
<workspace>/<projectDir>/memory.db        默认 projectDir = .dsh-meow
```

全局库：

```text
<DSH_HOME>/storages/meow-memory/...       装了 DSH 时
~/.dsh-meow/...                           没有 DSH 时
```

`dataDir` 与记忆库是两回事：

- `dataDir` 放配置、注入块、日志、备份指针，不放记忆正文。
- 记忆正文只在 `memory.db`。
- 星图索引可重建，丢了不影响正文，但会影响召回质量与路径查询。

七层与关键列：

| 层 | 用途 | 专属列 |
| --- | --- | --- |
| `soul` | AI 自身设定 | — |
| `user` | 用户与设备环境 | — |
| `project` | 项目记忆 | `project`、`subcategory` |
| `fact` | 原子事实 | `project` |
| `lesson` | 经验教训 | `project`、`corrected` |
| `topic` | 一件事的来龙去脉 | `project`、`goal` |
| `rules` | 准则 | `project` |

公共列包括 `id`、`title`、`content`、`importance`、`keywords`、`status`、`source_session`、`hit_count`、`read_count`、`created_at`、`updated_at`、`last_accessed_at`。

融合层自己的旁表/文件不修改 vendor 的七张表：

- `mem_owner`：归属（private/workspace/global）。
- `memory_expiry`：过期提示。
- `memory_slots`：结构化槽位。
- `memory_anchors`：原文锚点（`quote` / `ref`）与正文指纹（`hash`，`sha256(正文)` 前 12 位，`saved_at`）；写入、改写、取代、巩固时刷新，蓝图发布清掉旧行、回滚还原，JSONL 覆盖导入清掉旧行。读到指纹对不上只报告不算改。
- `memory_revisions`：改前留底。
- 有效性、证据计数等旁路数据。

这样升级 vendor 时不会被自定义列卡住；代价是跨表查询要多一次 join，代码里必须显式处理“旁表没有这行”的情况。

## 6. 读路径：本地榜、星图榜、融合榜

### 6.1 本地榜

meow 负责：

- 关键词/词面匹配；
- 分层过滤（层、状态、项目、时间）；
- 重要度与时间衰减；
- 同层去重与跨层折叠；
- 命中词解释。

它返回的是候选，不是最终顺序。

### 6.2 星图榜

nebula 负责：

- 从查询实体出发找节点；
- 沿边扩散 1–2 跳；
- 给出路径、边类型、强度；
- 支持 `path`、`mute`、`unmute`、`fixDebt`。

星图召回解决的是“问句里没有这个词，但确实相关”的那一路。它也会带来噪声，所以有强度门槛与“未沾词”配额。

### 6.3 融合榜

`lib/macro/fusion.js` 用 RRF（Reciprocal Rank Fusion，`RRF_K = 60`）合并两路：

```text
score(d) = Σ 1 / (k + rank_i(d))
```

融合后做四件事：

1. 按层与状态过滤；
2. 按强度分档（强/中/弱）；
3. 截断到回执预算；
4. 生成“为什么召回”的解释。

RRF 的好处是不用把两路的绝对分数校准到同一量纲；坏处是名次信息被压扁，所以 `explain` 必须保留来源与原始名次，否则无法排查“为什么它排第一”。

## 7. 写路径

写操作的主路径有四类：

- `memory_remember`：新增。
- `memory_update`：修改/合并/归档/恢复。
- `memory_link`：改星图连线。
- `memory_dream`：整理（可能合并、标 stale、补词、修边）。

此外，`memory_admin` 的 `snapshot`/`apply` 会写快照或搬会话账，CLI 的 `import`/`migrate` 会写库；它们属于运维与迁移路径，不是日常写路径，但同样受信任门与版本门约束。

共同约束：

1. **先信任，再写**。未信任的工作区只能读，除非用户显式执行 `/meow-trust` 或 `macro-memory trust`。
2. **先版本门，再写**。库比代码新时只读。
3. **合并前留底**。覆盖正文前写 `memory_revisions`，理由为 `merge-overwrite`；`memory_update(restore:N)` 的 `1` 永远是“改之前那一版”。
4. **归属不因合并改变**。跨层合并时保留原归属；需要改归属必须显式传。
5. **先写库，再更新星图**。星图失败不回滚库；星图可重建，反向不可接受。
6. **自动退位先看当前性**。`memory_remember` 的 `supersedeMode` 默认仍是 `apply`，但冲突候选先过方向闸：只有更高版本、更晚日期、明确的当前状态/回退、带当前措辞的新数值或新落点，以及调用方显式指定的 `supersedes` 才退位旧条。历史记录、方向不明的状态变化、只说了一个新数字或路径、近似重复，只出建议并保留旧条 active；`suggest` 仍全部只建议。这是高精确率优先的保护，不把“新写入”当作“更新事实”。
7. **退位旧条保留谱系，不原地复活**。带「（已被取代：…）」标记的旧条不能经 `memory_update` 改回 active，也不能靠改写正文擦掉谱系句；元数据与带标记的历史注记仍可整理。恢复一种旧说法应 `memory_remember` 追加当前条并 `supersedes` 仍在用的继任者，让继任者正常退位；无取代谱系的普通条目仍保留 stale/archived→active 的状态开关。已归档退位旧条的星图连线拒绝文案同样给追加恢复路线，不指向会被拒绝的更新。

`memory_dream` 是唯一会“批量动很多条”的工具，所以它必须：

- 可预览（默认只建议，不落库）；
- 可回滚（版本档保留 12 份，`VERSION_KEEP=12`）；
- 有账（`dream_log`、`dream_meta`、`dream_skip`）。

## 8. 注入层

### 8.1 L0 常驻手册

`lib/macro/prompt.js` 里的 `GUIDE_TEXT` 是每次会话都在的短说明，实测 1,279 字符，硬上限 `GUIDE_MAX_CHARS = 1400`。检索行写明默认本地摘录、证据弱才扩星图；读取行写明默认摘录、按章节或查询词定位，以及何时用 `mode:"full"` 展开精确原文。

它只回答三件事：

- 有哪些工具、什么时候用；
- 记忆分几层、怎么写；
- 遇到冲突/过期/私密时怎么办。

它不放大段示例，不复制完整参数表。完整手册走 `memory_admin(action="guide")` 按需取（L2）。

超限时的策略是保留尾巴而不是硬截断：`clampGuide` 用 `GUIDE_TAIL_MARK` 标出“后面还有”，因为手册的尾部通常是最关键的“什么时候不要用”。

### 8.2 L0.5 版本化常驻状态

L0 手册说的是「这套东西怎么用」；L0.5 只补每次都要遵守或继续做的事：**当前规则、项目名和未完成且未过期的待办**。普通事实、历史经历、全库计数、近 7 天更新数、项目分布和相对时间都不再常驻，需要时用 `memory_search` / `memory_read` / `memory_project` 按需查。

`lib/macro/ambient.js` 的 `buildResident` 生成这段状态。`buildAmbient` 及其库存诊断仍保留作兼容和排查，但实际注入与 `engine.ambient()` 已统一走 `buildResident`，避免两份口径漂移。

它注册的是**运行时上下文**，不是 system prompt 段：

```
ctx.systemPrompt.context({ name: 'macro-memory:ambient', order: 940, text })
```

宿主把它作为一段 runtime context **追加在消息尾部**（`renderContextSections` → `runtimeContext.project` → 消息数组末位），所以它每轮都能变而不动前缀缓存。**不要把它改回 `section`**——那等于每轮换一个字就废一次缓存，而且不会有任何报错提醒你。同理，`text` 必须是同步函数：宿主对 context 不做 await，返回 Promise 会把 `"[object Promise]"` 塞进请求。

常驻状态形如：

```text
〔常驻 v1#a1b2c3d4〕
你的规矩：①…… ②……
还没收尾：[项目A] …… · [项目B] ……
```

- **有版本号但只发一份稳定状态**：版本 `v1#<hash8>` 是展示正文的 SHA-256 短指纹；同样可见内容、同样配置得到同样字节。`v1` 是视图版本，正文算法变化时要递增。这里不做“只发增量”的协议承诺：宿主若替换 runtime context 段，仍会带完整段；我们只避免内容、排序和相对时间导致的无谓变化。
- **规则**：`rules` 层按重要度、再按新旧稳定排序，标题优先、无标题才用正文开头，每条截 40 字；预算 `< 900` 最多 3 条，`≥ 900` 最多 6 条。被隐藏的规则不参与展示或计数。
- **待办**：`project` 层 `subcategory=todo` 中仍未完成且未到期的条目，不再按 7 天新鲜度过滤；带 `[项目名]` 前缀稳定排序，预算 `< 900` 最多 2 条，`≥ 900` 最多 4 条。真实到期条目继续排除，并在仍有其他待办时注明已过期条数。
- **只读、不新建库**：没有库直接返回空串；读失败跳过，不抛给宿主。整段不超过 `ambientMaxChars`（默认 420，硬顶 4000），按 Unicode 码点裁剪并留 `AMBIENT_TAIL_MARK`；`ambientMaxChars=0` 或 `ambient=false` 关闭。

硬规则：

- **不建库**：先 `existsSync(memoryDbPath(ws, dir))`，没有库直接返回空串。只为一句提示新建空库，会让别处的「这个工作区用过宏记忆吗」全部答错。
- **不抛错**：任何一层读崩了都只跳过那一层；整体失败只 warn 一次并返回空串。宿主会丢掉空段，不留一行噪声。
- **按工作区缓存 20 秒**：键是 `cwd + 上限`，写完记忆想立刻看到就 `memoryAdmin` 之外调 `clear()`。
- 预算默认 420 字符（`AMBIENT_MAX_CHARS`），**硬顶 4000**（`AMBIENT_MAX_CHARS_HARD`）：设置页那格写了 `max: 4000`、`ambientCharsOf` 与 `buildAmbient` 都在同一处封顶——这一格是每轮都付的钱，不能由一个手滑的输入决定它的数量级。超预算按行截断并留尾巴标记；`ambientMaxChars=0` 或 `ambient=false` 等于关掉。开关与上限都走活配置，设置页改完下一轮生效。
- **用户自己也看得见**：`macro-memory ambient [--chars N]`（CLI）与 `engine.ambient({cwd})` 打的就是这一段——同一份 `buildResident`、同一把尺（`ambientCharsOf` / `ambientEnabledOf`），并附工作区分层账与「为什么这次是空的」。注入层只对模型说话，这个出口是给人看的，不要在 CLI 里另算一遍账（两份实现一定漂）。

### 8.3 每轮邻域注入

`lib/macro/neighbor.js` 在 `agent/pre-step` 里做一件事：看这一轮用户的话在星图里连着哪些记忆，把最相关的几条作为一段**追加**到最后一条用户消息后面。

三条硬规则：

1. **变化的内容不进 system prompt 前缀**。否则每轮都失效一次 prompt 缓存。
2. **只查星图，不查全库、不调模型**。每轮成本必须可预测；没有邻居就一个字都不注入。
3. **注入块自报来源**。标题里写明“自动带来的、不是用户说的”，并给出读全文的办法，否则模型会把摘要当用户原话引用。

默认参数：最多 4 条、整块 420 字符、强度门槛 0.35、同一错边连标 3 轮暂停、单条边缘强度 0.55。`injectTurnMaxChars=0` 表示不设“每轮总字数”上限；设成正数时，命中注入先花，邻域只能用剩下的。

### 8.4 命中注入与邻域注入的关系

它们是两个独立的 pre-step 监听器：

- 命中注入负责“这一轮检索到的记忆”；
- 邻域注入负责“检索没命中、但星图连着”的记忆。

同时开启时，优先保证命中注入完整，邻域块在剩余预算内工作；剩余不足 140 字符时整块不带，避免出现“一条邻居 + 半句尾注”的半成品。

## 9. 共享与并发

`lib/core/serve.js` 是单写者模型：

- 一个数据目录最多一个 serve 进程持有写连接；
- serve 负责所有写、所有 dream、所有快照；
- 其他进程通过本机 TCP（`127.0.0.1:0`）连接；非 Windows 额外提供 UDS；
- `serve.json` 存一次性 token（权限 0600），请求带 Bearer；
- serve 挂掉时，客户端把写请求写进 `pending.jsonl`，恢复后按 `requestId` 去重补交。

客户端三档：

| 档 | 何时 | 行为 |
| --- | --- | --- |
| `standalone` | 没有活着的 serve | 自己开库，自己做所有事 |
| `shared` | 探测到 serve | 转发，等待结果 |
| `readonly` | 库版本过高 / 显式只读 | 只读，不写，不 dream |

探测超时 300 ms，调用超时 30 s，去重窗口 5,000 ms。这些数字不是随手写的：探测太慢会拖启动，太快会误判；调用超时太短会把大库的 dream 打断。

### 9.1 自动维护与宿主任务的让路规则

自动 dream 与反思复用原会话的 agent，不另起 worker。在发起自动维护、恢复旧任务或经 turn-stopping 追加维护轮之前，先看宿主要不要继续干活：`goals` 中该 agent 有 `active + armed` 的目标，或 `inbox.nextTurn` / `inbox.nextStep` 还有待处理输入，就把这次维护暂存为 `waiting`，不抢占本轮模型调用。已经开始的维护在用户插话或出错时仍按原租约与持久化报文保留，收尾时同样重新验闸；条件未解除就留在 `waiting`，不能直接续做。让路只推迟，不丢弃教训、报告或目标。条件解除后的普通轮末会继续原任务；手动 `memory_dream` 是用户明确发起，照常执行。旧宿主没有目标或 inbox 字段时沿用原有行为。

## 10. 对外面

### 10.1 工具面

10 个工具，顺序固定：

```text
memory_remember → memory_update → memory_search → memory_read → memory_graph
→ memory_project → memory_link → memory_dream → memory_admin → memory_audit
```

只读的 `memory_graph` 用于沿星图探索邻居与证据：按 id 取正文并附邻域，不写库，也不取代 `memory_project` 的项目全景或 `memory_search` 的检索。

顺序影响两件事：模型看到的工具列表顺序，以及 `withRequiredArgs` 的报错优先级。不要随意重排。

旧名别名（`memory_find_similar`、`memory_home`、`nebula_*` 等 11 个）默认关闭，只有显式开 `compatAliases` 才注册。原因是工具面越大，模型选错的概率越高。

### 10.2 命令面

- `/dream`：触发整理。
- `/meow-trust`：信任当前工作区。

命令与工具走同一套引擎，不存在“命令能绕开信任门”的路径。

### 10.3 面板面

- 「宏记忆」：条目、搜索、项目全景、注入账、成本账。
- 「宏记忆 · 星图」：节点、边、路径、mute/unmute；点项目名打开该项目的六段画像，每条记录可跳回原星。星图宿主新增只读 `GET /project?project=...`，从当前 active 节点现算，不写库、不调模型。

面板不直连库：它探测现有 serve，或临时起一个 `publish:false` 的 serve。关闭面板后进程与端口一起消失，不留常驻。

## 11. MCP 与 CLI

`lib/mcp/server.js` 是手写 MCP stdio 实现，支持 `2025-06-18`、`2025-03-26`、`2024-11-05` 三个协议版本。

约束：

- stdout 只出协议报文，任何日志走 stderr；
- 单请求失败包 `isError`，不拖垮连接；
- 不主动发通知；
- 工具定义与 DSH 插件同源，避免两套参数漂移。

CLI 全入口是 `bin/macro-memory.mjs`：

```text
mcp init trust remember update forget search read project injection ambient refresh
uninstall migrate serve attach detach share ui snapshot export import doctor stats
```

退出码：`0` 成功，`1` 用法错，`2` 运行错——**「一个字都没写」也算运行错**（`这次没改：…`、`找不到这条记忆`、这个工作区没库可改都退 2），**读不到也算运行错**（`read` 的 `notFound / ambiguous / noReply`、`project` 的 `nameNotFound` 都退 2；`project *` 与正常空项目仍退 0），**不认识的参数同样退 2**（点名原参数、给最近似的写法、不执行命令），**不认识的命令退 1**（`没有这个命令：serch（是想写 search 吗？）`，不再倒整页帮助）；脚本化调用时只看退出码，不要解析自然语言输出。

命令帮助与总帮助同源：`COMMAND_NAMES` 是 24 个真命令的名单，`COMMAND_USAGE` 给每个命令一行用法，`COMMAND_SECTIONS` 指定该带哪几段选项；`helpSection()` 从 `HELP` 里按标题整段取，`commandHelp()` 拼成「用法 + 相关选项 + 通用参数 + 看全部命令」，不复制第二份选项表。`<命令> --help`（`search --help`）与 `--help <命令>` 都只给该命令，42 行而不是 118 行（108 行正文）；没有命令位才打完整 `HELP`。未知命令由 `reportUnknownCommand()` 点名，`nearestCommand()` 在名单里按两行编辑距离找最近的（差 ≤2 才建议），再指一句 `macro-memory --help`；命令拼错 + `--help` 也按未知命令退 1。

参数解析只认 `KNOWN` 表（布尔开关 + 带值参数 + 位置参数）：`--k=v` 与 `--k v` 两条路径都查表；未知参数记进 `__unknown` 后继续解析，**不消费下一个 token**（否则 `--typo stats` 会把命令吞掉）；`main()` 在进 switch 前统一拦截。`--` 之后的 token 一律当值。帮助列表里的 `--budget`（search/read）与 `--neighbors`（read，默认 6）与实现同源。

数字参数统一走 `cliNumber()`，且**先于 `loadEngine`**：缺值、空串、非数字、非整数、上下界都退 `1` 并回显原值/范围；负数（`-1`、`-.5`）在 `parseArgv` 里算值，不按开关处理。范围按实现真认的写：`--k 1–50`、`--context 0–3`、`--importance 1–4`、`--restore 1–3`、`--port 0–65535`、`--neighbors 0–40`、`--min-rel 0–1`；`--limit/--hops/--offset/--days/--content-max` 只验非负整数。`remember` 的 `--project` 与 `--keywords` 是必填，缺了在装配引擎前给一句人话，不让工具抛栈。

`stats` 数的是**库**（`lib/macro/list.js:libraryCounts`：三态条数、七层分布、项目分布、库文件大小），星图只作为后面单独一节给「条目之间连过线」的图；图空不等于库空，红字会明说「库里仍有 N 条记忆」。只读：库文件不存在就直接回零账，不为看一眼建出 `.dsh-meow/`。项目名只差大小写时，统计按小写分桶合并成一项，规范名按「条数多 → 小写字母多 → 字典序」选，其余写法进 `projectAliases`；`project` / `search --project` 仍按原名精确匹配，不把大小写写错静默当成同一个项目。`--json` 给机器读的两节，`--no-nebula` 跳过星图调用。

## 12. 边界与不变量

下面这些是架构级不变量。改代码时如果必须破坏其中一条，先写决策记录，再改测试。

1. **单写者**：同一数据目录同时只能有一个写连接。
2. **信任先于写**：未信任工作区不可能通过任何对外面写库。
3. **版本门只读**：库比代码新时，宁可不写，不可猜字段。
4. **正文唯一来源**：`memory.db` 是正文唯一来源；星图、缓存、索引都可重建。
5. **导出无损**：导出再导入，逐字节一致（含 `read_count` 与层专属字段）。
6. **删除彻底**：软删后本地检索、相似、星图召回都不再返回；归档不等于删除。
7. **注入不改变前缀**：任何每轮变化的内容不得写进 system prompt 前缀。
8. **出口脱敏不改库**：脱敏只作用于回执。
9. **面板不常驻**：关闭即释放端口与进程。
10. **文档不冒充现状**：历史文档必须在顶部标明性质。

## 13. 失败模式

| 现象 | 最可能的原因 | 先看哪里 |
| --- | --- | --- |
| 工具能调但总说“没有记忆” | 工作区未信任 / 库路径不对 | `doctor`、`macro-memory stats` |
| 写入报“库版本过高” | 代码旧于库 | `migrate` 的输出、`PRAGMA user_version` |
| 两个进程互相覆盖 | serve 没起或 token 失效 | `serve.json`、`pending.jsonl` |
| 召回突然变差 | 星图索引损坏 / 模型未下载 | `memory_admin(action="stats")`、稠密模型目录 |
| 每轮 token 偏高 | 邻域注入或命中注入预算过大 | `memory_admin(action="inject")` |
| 面板打不开 | 端口被占 / token 过期 | 重新打开面板，必要时 `ui --open` |
| 导出再导入不一致 | 旁表字段未纳入导出 | `probe-export` |

## 14. 扩展点

想加一个新能力时，先判断它属于哪一层：

- **新工具**：`lib/macro/defs/` 加定义，`tools.js` 注册，补 `coverage-audit` 与 `param-audit`。
- **新检索信号**：`lib/macro/fusion.js` 或 vendor meow 的召回层；必须给开关、默认不变、有阴性对照。
- **新存储字段**：优先用旁表，不动 vendor 七表；导出/导入要同步。
- **新对外面**：评估是否真的需要；每多一个面，信任门与可见性就要多覆盖一处。
- **新平台**：`lib/macro/platform.js` 与 `lib/core/paths.js` 一起改，补 `probe-platform` 与 `probe-mac`。

不要做的事：

- 不要在工具层直接读 SQLite；
- 不要在 `lib/core` 里 import DSH 的类型；
- 不要把“临时调试开关”留在默认路径上；
- 不要让新功能默认改变旧行为；默认必须是旧的，开关打开才是新的。

## 15. 一页总结

```text
用户/Agent
   │
   ├─ 工具 10 个 ── bridge ── engine ── trust/version/serve ── meow + nebula
   ├─ 命令 2 个 ── 同一引擎
   └─ 面板 2 个 ── serve/临时 serve ── 只读

读：本地榜 + 星图榜 → RRF 融合 → 分档/截断 → 脱敏 → 回执
写：信任 → 版本门 → 单写者 → 留底 → 库 + 星图
注入：L0 常驻（1,279 字）+ L0.5 常驻状态（≤420 字，只含规则与未完成待办，带版本，走消息尾部）+ 命中注入 + 每轮邻域（可选，默认 4 条/420 字）
数据：memory.db 是唯一正文来源；星图/索引/缓存可重建
```

如果只能记住一句话：**这是一个把“记忆库”和“星图”融合成稳定工具面的薄层，薄的地方在融合与出口，厚的地方在信任、版本与单写者。**
