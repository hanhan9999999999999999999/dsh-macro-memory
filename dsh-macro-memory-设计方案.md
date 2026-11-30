# dsh-macro-memory 设计方案

> 写于 2026-11-18 深夜，交接给下一个会话。
> 读者设定：已经会改 DSH 插件、看得懂 cordis、不需要再解释「什么是记忆插件」。
> 前置文档（按顺序读，别跳）：
> 1. `D:\document\DSH Memory Macro-Regulation System\meow-memory-彻底剖析.md`（10,385 行，meow 内部机理）
> 2. `D:\document\DSH Memory Macro-Regulation System\meow-memory-改造就绪手册.md`（构建链逐字配方、改动面地图）
> 3. `D:\dsh-home\vendor\dsh-macro-memory\README.md`（当前这个壳怎么拼起来的）

---

## 0. 一句话现状

两套插件已经被装进同一个壳 `dsh-macro-memory` 里**并排运行**（`ctx.plugin` 各自独立 fiber，vendor 副本原样承载，原两个包一字节未动）。
它们现在**互不知道对方存在**：两套工具名、两套注入、两份存储、两张图。壳只负责"一起启动"，不负责"一起思考"。

这一阶段是有意为之——主人要求「先不要融合，就是拼到一起」。本文档定义**下一步怎么真的融合**，以及为什么那样融合能省钱。

---

## 1. 现状盘点：缺点什么

### 1.1 结构（现在的样子）

```
                    ┌──────────────────────────────────────────┐
   宿主 ctx ────────▶│ dsh-macro-memory  lib/index.js (组合器)   │
                    │   ctx.plugin(Meow)   ctx.plugin(Nebula)  │
                    └────────┬──────────────────────┬──────────┘
                             │                      │
              ┌──────────────▼─────────┐  ┌─────────▼──────────────┐
              │ vendor/meow-memory     │  │ vendor/dsh-memory-nebula│
              │ 8 工具 memory_*        │  │ 9 工具 nebula_*         │
              │ systemPrompt order 130 │  │ systemPrompt order 960  │
              │ SQLite (.dsh-meow)     │  │ 星图 JSON (memory-nebula)│
              │ 首轮注入全文记忆       │  │ 每轮注入 RULE + 邻域     │
              └────────────────────────┘  └─────────────────────────┘
                   ▲                                    │
                   └───────── adapters/meow.js ─────────┘
                        （nebula 只读 meow 库当数据源）
```

关键事实：**依赖是单向的**。nebula 有 `lib/host/adapters/meow.js`（11,374 B）能读 meow 的 SQLite；meow 完全不知道 nebula 存在。这一点决定了后面 D1（主库选谁）。

### 1.2 成本现状（全部实测，非估算）

| 组成 | 体积 | 何时发送 | 缓存友好度 |
|---|---|---|---|
| meow 8 个工具 schema | **35,866 B**（35.0 KB，工厂返回字面量实测） | 每次请求 | 稳定 → 可命中 |
| nebula 9 个工具 schema | **20,893 B**（20.4 KB，`tools.register` 字面量实测） | 每次请求 | 稳定 → 可命中 |
| meow 手册 `system-guide.md` | **3,396 字符**，`order: 130`（`lib/index.js:4883`） | 每次请求 | 稳定 → 可命中 |
| nebula 常驻 `RULE` | **689 字符**，`order: 960`（`lib/index.js:36-45`, `:603-604`） | 每次请求 | 稳定 → 可命中 |
| nebula 邻域补充 | ≤900 字符/批 × 最多 2 批 = **≤1,800 字符** | 每轮（节流后） | **每轮内容不同 → 打碎前缀缓存** |
| meow 首轮快照 | ~700 字符（随库增长；当前 soul 0 / user 283 / 全局 rules 241） | 会话首轮 | 稳定 |
| 工具返回（检索/召回正文） | 不定 | 调用时 | 尾部，不伤前缀 |

**稳态固定税 ≈ 17–19 K token/请求**（工具 schema 字面量合计 **56,759 B / 55.4 KB**，按混合中英 3.5–4 字符/token 粗估 **14–16 K token**，加注入约 3 K），其中约 **84% 是 17 个工具的 JSON schema**。单是 meow 的 8 个工具（35.0 KB）就比 nebula 的 9 个（20.4 KB）更贵——`memory_search` 一个就 9,384 B。
用户原话（m01738）：「这个插件的目的就是上位平替所有记忆插件 还有可视化记忆神经网络；要达到的最终目的就是给agent记忆 **并且极致省钱省token**」。

→ 省 token 的第一刀不在注入文本上（注入才 4 K 字符），**在工具面（17 → 8）**。
→ 第二刀在**注入位置**：nebula 把每轮变化的内容塞进 system prompt（`order: 960`），等于每轮把整个前缀缓存废掉。动态内容必须挪出前缀。

实测脚本（可直接跑，输出现状数字）：

```powershell
node D:\dsh-home\vendor\dsh-macro-memory\tools\cost-baseline.mjs
node D:\dsh-home\vendor\dsh-macro-memory\tools\probe-toolsize.mjs
```

### 1.3 四个结构性问题

| # | 问题 | 后果 |
|---|---|---|
| P1 | 注入双写：meow guide（130）+ nebula RULE（960）各讲一套用法 | 模型要在两套术语间切换，4 K 字符里约 30% 是重复的"该怎么用" |
| P2 | 工具面重复：`memory_search` 与 `nebula_recall` 语义重叠；`memory_read` 与 `nebula_inspect` 重叠；`nebula_path`/`nebula_stats`/`nebula_hygiene` 三个诊断工具 | 17 个 schema 每次都发；模型选错工具的概率上升 |
| P3 | 星图**不含 meow 自己的节点**：nebula 把 meow 当 adapter 数据源，但 meow 的记忆没有边 | "可视化记忆神经网络"只画出了半张网 |
| P4 | 没有成本可见性：谁花了多少 token、注入占多大比例，全黑箱 | 无法验证"极致省钱"是否做到，也无法回归 |

---

## 2. 目标与不变量

### 2.1 五个目标（一句话版）

1. **一套存储** —— 记忆只有一处真相（canonical），另一处是可重建的索引。
2. **一套工具** —— 对外 8 个动词，内部路由到两套引擎。
3. **一份注入** —— system prompt 里只有一个记忆段落，且**只放稳定内容**。
4. **一张图** —— meow 的记忆就是星图节点，nebula 算出的边就是边，一张网。
5. **一本账** —— 每轮注入/调用/整理花了多少，落盘可查、可回归。

### 2.2 不变量（改坏了就是事故）

- **I1 原两个包只读**：`node_modules\meow-memory` 与 `node_modules\dsh-memory-nebula` 一字节不动，随时能回滚到独立加载。
- **I2 用户记忆不可丢**：任何迁移前先 `Copy-Item` 整库备份到 `D:\备份\<ts>-macro-migrate\`；SQLite 用 `.backup`，不要 `Copy-Item` 正在写的 WAL 库。
- **I3 降级即透明**：星图坏掉/未建好时，检索必须退回纯 BM25 并**照常返回结果**，不许抛错。
- **I4 注入可关**：`config.inject.enabled=false` 时插件仍能工作（只是不主动喂上下文）。
- **I5 幂等**：重复 `remember` 同内容仍走 DEDUP_THRESHOLD=0.8 合并（`vendor/meow-memory/lib/index.js:2322`），不许因统一层产生重复条目。
- **I6 可回滚到拼接态**：每个 M 阶段都有 `package.json` + `cordis.patch.yml` 的备份与还原脚本。
- **I7 不动 DSH 进程**：所有验证用独立 node 进程 + stub，绝不重启主人的 DSH（红线）。
- **I8 术语不倒退**：七层（soul/user/project/fact/lesson/topic/rules）与六子类（overview/structure/decisions/quotes/ops/todo）保持不变，这是主人用熟的。

---

## 3. 目标架构

### 3.1 四层

```
┌──────────────────────────────────────────────────────────────┐
│ Surface（对外）  memory_* 8 个工具 · 设置页 · 折叠条 · 星图面板 │
├──────────────────────────────────────────────────────────────┤
│ Policy（决策）   InjectionPolicy · ToolRouter · Budget          │
│                  决定「这一轮该喂什么、喂多少、放哪里」          │
├──────────────────────────────────────────────────────────────┤
│ Index（索引）    Graph：节点=记忆，边=关联，可完全重建          │
├──────────────────────────────────────────────────────────────┤
│ Kernel（内核）   Store：七层 SQLite = 唯一真相                  │
└──────────────────────────────────────────────────────────────┘
        ▲ 依赖方向单一：上层依赖下层，Kernel 不知道任何人
```

和现状的差别：现在是「两个平行业务插件」，目标是「一个内核 + 一层索引 + 一层策略 + 一层外壳」。**Kernel 与 Index 仍然是 meow 与 nebula 的代码**——我们不重写它们，只重新安排它们的角色。

### 3.2 三条数据流

**写路径**
```
memory_remember → Kernel.write(层, 内容) → 返回 id
                                    └→ Index.touch(id)    （标脏，异步增量重建）
```

**读路径**
```
memory_search(query) ─┬→ Kernel.bm25(query)      → 候选集 A（0.5–0.8 ms）
                      └→ Index.diffuse(query)    → 候选集 B（带边证据）
                          ↓ 合并打分 score = 0.6·bm25 + 0.4·edgeWeight，去重
                        返回：正文 + 为什么被带出来（边缘证据）
```

**注入路径（关键）**
```
每轮 systemPrompt：
  ┌ 稳定层 L0（永远不变，缓存友好）───────────────────────────┐
  │ 一段合并后的用法说明（≤1,200 字符，替掉 guide+RULE 的 4,085）│
  └───────────────────────────────────────────────────────────┘
  ┌ 会话层 L1（只在首轮，或记忆有变化时）──────────────────────┐
  │ 差分快照：soul + user + 全局 rules + 项目名 + (新增/变更条目)│
  └───────────────────────────────────────────────────────────┘
动态层 L2（邻域补充 / 相关记忆）：**不进 system prompt**
  → 出现在 memory_search 的返回里，作为「顺带读到的」段落
```

**这一条是整个方案省钱的核心**：把每轮变化的 1,800 字符从 system prompt 挪进工具返回，前缀从"每轮变"变成"整会话不变"，缓存命中率从 ~0 变成 ~100%。

### 3.3 八个统一工具（17 → 8）

| 新工具 | 合并了谁 | 关键参数 | 备注 ||---|---|---|---|
| `memory_remember` | meow 同名 | content / project / level / subcategory / keywords / importance / **links[]** | `links` 是新增：写完顺手连边 |
| `memory_search` | meow `memory_search` + nebula `nebula_recall` + `nebula_bridge` | query / level / project / k / **expand**(bool) / memory_ids[] | `expand=true` 时星图扩散，结果附「为什么相关」 |
| `memory_read` | meow `memory_read` + nebula `nebula_inspect` | id / **neighbors**(bool, 默认 true) | 单条 + 邻居 + 每条边的证据 |
| `memory_link` | nebula `nebula_link` + `nebula_path` | action(link/unlink/mute/unmute/path) / a / b | `action="path"` 走最短证据链 |
| `memory_update` | meow 同名 | id / content / importance / status / project / keywords | status: active/stale/archived |
| `memory_project` | meow `memory_project` + `memory_find_similar` | project / **similarTo**(id) | 传 similarTo 时等价 find_similar |
| `memory_dream` | meow 同名 | （无参） | 整理/封存 |
| `memory_admin` | meow `memory_home` + nebula `nebula_stats`/`nebula_hygiene`/`nebula_sources`/`nebula_ingest` | action(home/stats/hygiene/sources/ingest/cost) | 运维面收进一个口 |

**兼容别名**：`nebula_*` 与 `memory_find_similar` 默认**不注册**（省 schema），配置 `compatAliases: true` 时以一句话描述重新注册。默认关，因为模型看到 17 个工具时选择成本高。

端口示意（`lib/index.js` 未来形态）：

```js
export const name = 'macro-memory'
export const inject = []
export function apply(ctx, config) {
  const kernel = createKernel(ctx, config)      // 挂 meow 的 store/tools（不注册 systemPrompt）
  const index  = createIndex(ctx, config)       // 挂 nebula 的 graph（不注册 systemPrompt）
  const policy = createPolicy({ kernel, index, config })
  mountSurface(ctx, { kernel, index, policy })  // 8 个统一工具 + 一个 systemPrompt 段
}
```

---

## 4. 关键决策（含为什么不选另一条）

### D1 主库 = meow 的七层 SQLite；星图 = 可重建索引
**理由**：① nebula 已经有 `adapters/meow.js` 能读 meow 库，反向不存在——顺着已有依赖走成本最低；② 七层表有 `status`/`importance`/`keywords` 等语义，星图节点只有 id+文本，表达力弱；③ 星图可以全量重建（`LiveEngine.ensure()` 就是干这个的），主库丢一条就永远丢了。
**被否**：以星图为真相（nebula 存储格式是 JSON/图缓存，无事务、无去重语义）。

### D2 工具面收敛到 8 个，默认不注册 17 个旧名
**理由**：17 个 schema 实测 56,759 B（55.4 KB）≈ 14–16 K token，占固定税约 84%。且 `memory_search`/`nebula_recall` 语义重叠会诱发选错工具。
**代价**：外部脚本或旧习惯调 `nebula_*` 会失效 → 用 `compatAliases` 兜。

### D3 注入单点：system prompt 里只留一段 ≤1,200 字符的稳定说明
现状 `meow guide 3,396 + nebula RULE 689 = 4,085`，其中重复的"该怎么用"约 1,200 字符。合并后目标 1,200。
**三条实现路线（M1 的 spike 要选一条）**：

| 路线 | 做法 | 风险 | 我倾向 |
|---|---|---|---|
| A. Proxy ctx | 给 `Meow.apply/apply` 传包装 ctx，拦截 `systemPrompt.context/section` 与 `tools.register` | cordis 内部可能按对象身份比较；需 `bind` 原对象 | 先试，改动最小 |
| B. 改 vendor 三行 | vendor 副本是我们自己的，把注入包 `if (!globalThis.__MACRO_POLICY__)` | 侵入 vendor，升级 vendor 时要重打 | 备选 |
| C. 配置关 | nebula `inject.json` 设 `maxRounds: 0`（只剩 689 字符 RULE）；meow guide 无开关 | 只能减一半，做不到合并 | 保底 |

**验收**：system prompt 里记忆段落字符数 ≤1,300；两套文档不再各说一套。

### D4 注入分三层（L0 稳定 / L1 差分 / L2 按需）
- L0：常量字符串，整会话不变 → 100% 可缓存。
- L1：首轮全量，之后只讲**增量**（新写入、被更新的条目），没变化就一个字符都不发。
- L2：不进 prompt，走工具返回。
**理由**：缓存按前缀算，只要前缀稳，重复部分几乎免费。

### D5 邻域注入默认关（`maxRounds: 0`），改由 `memory_search(expand:true)` 承担
**理由**：用户真正需要"顺带读到的邻居"的时刻，是他已经在查记忆的时候；不需要每轮无脑塞。这条单改配置就能生效，**不改一行代码**，是 M1 里最先落地、可立刻量化的收益。

### D6 星图节点统一：meow 的每条记忆 = 一个节点
现状 nebula 通过 adapter 读到 meow 记忆，但只在**召回时**用，节点身份可能用 `provider:uid` 拼。要统一成 `ws:level:id` 的规范 id，让 3D 页面能同时画 meow 节点与 nebula 自有节点。
**风险**：id 规范一改，历史边全废 → 需要一次性重建（`LiveEngine.ensure()` 可重算），并保留旧 id 的别名映射。

### D7 成本账本落盘：`$DSH_HOME/macro-memory/cost.jsonl`
每轮一行：`{ts, session, promptChars:{l0,l1,tools}, injectedIds, toolCalls, dreamChars}`。
**理由**：没有账就没法回答"到底省了多少"，也没法设回归阈值。

### D8 一切改动留在组合层（facade），vendor 保持只读（除 D3 路线 B 例外）
**理由**：vendor 是复制品，改了就与上游脱钩；组合层坏了可以回滚到拼接态（I6）。

---

## 5. 路线图 M0–M5

每个阶段都能单独发布、单独回滚。**顺序即收益顺序**。

### M0 · 测量（0.5 天，已完成 70%）
- 已做：`tools/cost-baseline.mjs`、`tools/probe-toolsize.mjs`。
- 待做：meow 每轮注入的真实字符（把它在 stub 环境跑一次 `buildInjection`）、缓存命中率基线（从 DSH 日志或 API 返回的 usage 里取）。
- **产出**：一张"改造前"账，写进本文档 §1.2 的表。
- 验收：数字可复现（同一脚本两次跑出同样结果）。

### M1 · 注入单点（2–3 天，收益最大）

> **2026-11-18 22:05 已落地一半**：nebula 侧不走配置、直接改 vendor —— `systemPrompt.context` 恒返回 689 字符 `RULE`，自动邻域注入与 `injectcfg` 依赖一并删除，邻域能力移到 `nebula_recall` / `nebula_bridge` 工具（详见 `README.md` 第 8 节、重放脚本 `tools/patch-nebula-noinject.mjs`、验收 `tools/probe-inject.mjs`）。
> 因此下面第 3 步（`inject.json` 写 `maxRounds: 0`）不再需要，`inject.json` 从此不影响任何行为；`D5`「邻域注入默认关」已以更强的方式实现（不是关掉开关，是没有开关）。
> 剩下的 M1 = 压 meow 侧 3,396 字符 guide + 首轮全文注入（第 1、2、4 步）。

改动点：
1. `lib/index.js` 增加 `policy/inject.js`：合并 guide+RULE 成 L0 文本（≤1,200 字符）。
2. 走 D3 选定路线，屏蔽 vendor 的 `systemPrompt.section/context` 注册。
3. `$DSH_HOME/memory-nebula/inject.json` 写 `maxRounds: 0`（即使路线失败也有保底）。
4. L1 差分：首轮调 meow 的 `buildInjection`（`vendor/meow-memory/lib/index.js:2020`），后续比对 `injectedIds` 与库内 `updated_at`，只发变化。
验收：
- system prompt 记忆段 ≤1,300 字符；
- 同一会话第 2 轮起前缀字节数稳定（可用 `verify.mjs` 扩展一项断言）；
- 检索功能不退化（跑 10 条已知 query，命中数与改造前一致）。
回滚：删 `policy/`、还原 `index.js`、`inject.json` 改回 `maxRounds: 2`。

### M2 · 工具面收敛（3–4 天）
- 新增 `surface/tools.js`：注册 8 个统一工具，内部调 vendor 暴露的函数。
- meow 侧可直接复用：`rememberTool/searchTool/...` 是 `lib/index.js:2323+` 的工厂函数，但**未在包导出里**（导出见 `:5578` 附近）→ 需要时用 `ctx.tools.register` 的原始定义对象，或在 vendor 加一行 `export`。
- nebula 侧：9 个工具定义在 `vendor/dsh-memory-nebula/lib/index.js:169/203/245/302/344/379/445/495/545`，是内联对象字面量 → 需要在 vendor 抽成可复用函数（**这属于改 vendor，需主人点头**），或者通过 `ctx.tools.register` 拦截拿到定义后改写 name/description 再注册。
验收：`tools` 数组里只剩 8 个 `memory_*`；schema 总量 ≤20 KB（8 个工具，参数更多但描述更短）；同一组任务（写 3 条、查 2 次、看图）工具调用次数不增加。
回滚：`compatAliases: true` 先救急，再整体还原。

### M3 · 星图并入 meow 节点（3 天）
- 统一 id 规范 `ws:level:<id>`（D6），改 `adapters/meow.js` 的 id 生成。
- 重建一次图，核对节点数 = meow active 行数 + nebula 自有行数。
- 3D 页面按 level 着色。
验收：随手打开 3D 页，能看到本轮刚写的记忆节点，且它与至少一条边相连。

### M4 · 存储收敛（2 天）
- nebula 图缓存降级为纯派生：删掉图上任何"只有图里才有"的信息（当前应该没有，需核）。
- 提供 `memory_admin(action:"rebuild")`：删缓存 → `LiveEngine.ensure()` 重建。
验收：删掉 `$DSH_HOME/memory-nebula/` 下的图缓存后，重建出来的召回结果与删前一致（除时间戳）。

### M5 · 成本看板 + 自动降级（2 天）
- `cost.jsonl`（D7）+ 设置页一个「本周记忆开销」小组件。
- 自动降级：当 L1 增量 > 2,000 字符时，改为只发"有 3 条以上变化的层"。
验收：连续 3 天真实使用，账本无空洞；单轮注入中位数 ≤800 字符。

**总量估计：12–16 个工作日**（按每天 4 小时有效投入算约一个月）。

---

## 6. 省钱账（改造前 vs 改造后）

| 项 | 改造前 | 改造后 | 省 |
|---|---|---|---|
| 工具 schema | 17 个 = 56.8 KB | 8 个 ≤20 KB | −65% |
| system prompt 记忆段 | 4,085 字符（含重复） | ≤1,200 字符 | −70% |
| 每轮动态注入 | ≤1,800 字符进前缀 | 0（挪进工具返回） | −100% 前缀污染 |
| 前缀缓存命中 | 被动态注入打碎 | 整会话稳定 | 命中部分按缓存价计费 |
| 首轮快照 | 全量 | 全量（不变） | — |

保守估计：**稳态固定税从 ~17 K token 降到 ~6 K token，且几乎全部命中缓存**。按 DeepSeek 缓存命中价（约为未命中的 1/10）粗算，实际计费开销降一个量级。

---

## 7. 风险与对策

| # | 风险 | 触发条件 | 对策 |
|---|---|---|---|
| R1 | Proxy ctx 破坏 cordis 生命周期 | D3 路线 A 试验时 `ctx.effect` 的 dispose 不执行 | 立刻退回路线 C（maxRounds:0），再试 B |
| R2 | 统一工具层丢掉 meow 的 DEDUP/去重语义 | 自写 remember 而未复用 vendor 函数 | 强制走 vendor 的 `rememberTool`，禁止重写写路径 |
| R3 | id 规范变更导致历史边全废 | M3 上线 | 保留 `legacyIdMap`，重建期间双读 |
| R4 | 两个 vendor 都要读 `$DSH_HOME` 下各自目录，homeDir 配置不一致 | 配置漂移 | macro 层统一解析 `homeDir` 后注入给两侧（现 meow 走 `config.meow.homeDir`，nebula 写死读 `$DSH_HOME/memory-nebula`） |
| R5 | 主人重启后发现功能缺失 | 任何 M 阶段 | 每个阶段先在 `verify.mjs` 扩展断言再交付；备份 + 一条回滚命令 |
| R6 | nebula 后台建图与 meow 写库并发 | 高频写入 | 接受最终一致；写入后标脏而非同步重建 |

---

## 8. 验收标准（整体）

1. `verify.mjs` 全绿（现有 26 项 + M1/M2 新增断言）。
2. system prompt 记忆段 ≤1,300 字符，且第 2 轮起字节稳定。
3. `tools` 数组只有 8 个 `memory_*`。
4. 10 条基准 query 的召回结果与改造前一致或更好（列出对比表）。
5. 3D 页面能看到 meow 节点与边。
6. `cost.jsonl` 连续 3 天无空洞。
7. 一键回滚到拼接态，再一键回滚到两个独立插件。

---

## 9. 交接清单（新会话第一步）

1. **先确认运行状态**：主人是否已重启 DSH？日志里应有 `macro-memory` 的挂载记录。若未重启，插件尚未生效，先别改任何代码。
2. **读三份前置文档**（见页首），再读本文。
3. **跑一次基线**：
   ```powershell
   node D:\dsh-home\vendor\dsh-macro-memory\tools\cost-baseline.mjs
   node D:\dsh-home\vendor\dsh-macro-memory\tools\probe-toolsize.mjs
   node D:\dsh-home\vendor\dsh-macro-memory\verify.mjs
   ```
   三个结果与本文 §1.2 / §8 对上再动手。
4. **从 M1 开始**，先做 D3 路线 A 的 spike（半小时内能判断成败）。
5. **任何落盘前先备份**到 `D:\备份\<YYYYMMDD-HHMMSS>-macro-<阶段>\`，回滚命令写进交付回执。

### 关键定位索引

| 要看什么 | 去哪 |
|---|---|
| 组合器（当前实现） | `D:\dsh-home\vendor\dsh-macro-memory\lib\index.js` |
| 客户端三 id 注册 | `D:\dsh-home\vendor\dsh-macro-memory\lib\client.js`（由 `build.mjs` 生成，勿手改） |
| meow 工具工厂 | `vendor\meow-memory\lib\index.js:2323`（`rememberTool`）、`:2968-2974`（批量 register） |
| meow 首轮注入 | `vendor\meow-memory\lib\index.js:1986`（`buildInjectionBody`）、`:2020`（`buildInjection`） |
| meow guide 挂载 | `vendor\meow-memory\lib\index.js:4883`（`systemPrompt.section`, order 130） |
| meow 去重阈值 | `vendor\meow-memory\lib\index.js:2322`（`DEDUP_THRESHOLD = 0.8`） |
| nebula RULE | `vendor\dsh-memory-nebula\lib\index.js:36-45` |
| nebula 每轮注入 | `vendor\dsh-memory-nebula\lib\index.js:593-660`（`systemPrompt.context`, order 960） |
| nebula 注入预算 | `vendor\dsh-memory-nebula\lib\host\injectcfg.js`（`INJECT_DEFAULTS` / `INJECT_LIMITS`） |
| nebula 9 个工具 | `vendor\dsh-memory-nebula\lib\index.js:169,203,245,302,344,379,445,495,545` |
| nebula 读 meow 库 | `vendor\dsh-memory-nebula\lib\host\adapters\meow.js`（11,374 B） |
| 接线脚本 | `D:\dsh-home\vendor\dsh-macro-memory\tools\wire-profile.mjs`（`--status` / `--apply`） |
| 备份（拼接态） | `D:\备份\20261118-215337-macro-memory\` |

### 当前配置（`cordis.patch.yml` 里的 macro-memory 条目）

```yaml
- id: macro-memory
  name: 'dsh-macro-memory'
  disabled: false
  config:
    meow:
      homeDir: dsh-storage
      reflectTurns: 5
      promptLang: zh
      delegate: { model: "", effort: "" }
    nebula: {}
```

未来的配置会长成（M1/M2 之后）：

```yaml
    inject:
      enabled: true
      l0Budget: 1200      # 稳定段字符上限
      l1Diff: true        # 只发增量
      neighborhood: false # L2 不进 prompt（等价 maxRounds:0）
    tools:
      compatAliases: false
    cost:
      ledger: true
```

---

## 10. 一句话总结给下一个人

这个壳已经把两条鲸鱼装进来了，但它们还没学会一起呼吸。
下一步不是重写，是**重新分工**：meow 当内核（真相），nebula 当索引（线索），中间加一层策略决定"这一轮喂什么、喂多少、放哪里"，最后把 17 个工具收成 8 个、把 4,085 字符的说明收成 1,200、把每轮变化的注入从 system prompt 挪到工具返回。
做完这三件事，固定开销从 ~17 K token 掉到 ~6 K，并且全部命中缓存——这才是"极致省钱"能落地的地方。
