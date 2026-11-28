# 召回结果字段契约（RECALL SCHEMA）

> W5 的前置件。W5 要给回执加东西（命中词、证据计数、摘要、时间锚、否定标记），
> 加之前先把**现在已经有什么、什么是稳定的、什么只是内部记账**写死。
> 不写这一页的后果很具体：加字段的人不知道 `band` 只能是三个中文词、不知道 `_di` 一旦可枚举
> 就会污染一整批序列化断言、也不知道删字段要跨两个版本。
>
> 本页只描述**契约**；具体取值怎么算（BM25、档位、RRF 融合）在 `docs/INTERNAL.md` 与
> `vendor/meow-memory/lib/index.js` 的注释里，不在这里重复。

---

## §1 两条召回路径

| 路径 | 入口 | 返回形态 | 排序核心 |
|---|---|---|---|
| 本地榜 | `memory_search`（默认） | 渲染成文本回执；`--json` / `format=json` 给结构化 | `Meow.search`（词法打分 + 重要度/新鲜度/状态权重） |
| 星图榜 | `memory_search mode=graph` → `nebula_recall` | 同上 | `nebula` 扩散打分（直接命中 + 关联扩散） |
| 融合榜 | `memory_search`（默认两路都开） | 同上，抬头写「融合榜…RRF k=60」 | 两路按**名次**融合（RRF，k=60），重复条目只出现一次 |

**稳定承诺**：融合榜的抬头必须同时报「两路各命中几条 / 本地独有 / 星图独有」——否则用户无法判断
某条结果是检索到的还是图里扩散来的。

---

## §2 本地榜：单条命中（对外契约）

| 字段 | 类型 | 语义 | 备注 |
|---|---|---|---|
| `id` | string | 记忆 id（36 位左右，`0m…` 开头） | 回执正文里常只印前 8 位；结构化里是完整 id |
| `level` | string | 七层之一：`soul/user/project/fact/lesson/topic/rules` | 层级决定专属字段是否存在 |
| `title` | string | 标题，没有就是空串 | 不返回 `undefined` |
| `content` | string | 正文；`content_max` > 0 时按字符截断 | 截断时**必须**同时给 `truncated: true` |
| `truncated` | boolean | 只在真截断时出现 | 「字段缺席 ≠ 空」是本仓铁律 |
| `day` | string | 关键词里的日期，没有就退化成 `updated_at` 的那天 | 用于「上周怎么定的」这类问句 |
| `context` | object | `context=N` 时才出现：同层前后各 N 条 | 缺席表示没要，不表示没有邻居 |
| `keywords` | string[] | 关键词表（永远是数组，脏数据也归一化） | 逗号串会被切成数组，坏的丢 |
| `project` | string | 项目名，没有就是空串 | 只对 project/fact/lesson/rules 有意义 |
| `score` | number | 词法分（保留两位） | **不是概率**，跨查询不可比 |
| `band` | `"强"｜"中"｜"弱"` | 与榜首同一量级的档位 | 见 §2.1；`bandExpose:false` 时**整个字段不出现** |
| `updated_at` | number | 毫秒时间戳 | 并列时的第二排序键 |
| `explain` | object | `explain=true` 才出现 | 见 §2.2 |

### §2.1 档位（`band`）的三条硬规矩

1. **只有三个值**：`强` / `中` / `弱`。档号（`0`=与榜首同档、`-1`=指认命中、`≥2`=弱）是内部量，
   不外泄；翻译只在一处（`bandLabelOf`）。
2. **档号缺失时整个字段不出现**，不许编一个「强」出来。`bandize` 在 `hits.length < 2` 时直接返回，
   所以**高分也可能无档**——这是设计，不是 bug。
3. **回滚面切在「读出」一侧**：`bandExpose:false` 只让 `band` 字段与头行「· 强/中/弱」消失，
   排序、分数、`_verdict` 一个字不动。判据载体 `_bandOut` 无条件写。

### §2.2 `explain` 分项（`explain=true`）

| 键 | 含义 |
|---|---|
| `bm25` | 词法主分 |
| `importance` / `importanceWeight` | 重要度原值与权重 |
| `recencyWeight` | 新鲜度权重 |
| `statusWeight` / `status` | 状态权重与原状态（`active` / `stale` / `archived`） |

**注意**：状态过滤发生在检索**之前**（二值过滤），不进打分；`statusWeight` 只对 `stale` 这类
「还在库、但不该等权」的条目起作用。归档条目不会进榜（见 §5）。

---

## §3 星图榜：单条命中（对外契约）

| 字段 | 语义 |
|---|---|
| `id` | 完整节点 id：`meow:<工作区短键>:<层>:<裸 id>` |
| `uid` | 裸 id（`id.split(':').pop()`），工具入参用它 |
| `ws` | 工作区标题（短键来源） |
| `level` / `label` / `title` / `preview` | 层级、标签、标题、正文预览（≤220 字） |
| `importance` / `project` / `status` / `keywords` | 与本地榜同义；`keywords` 最多 8 个 |
| `score` / `direct` / `spread` | 总分、直接命中分、扩散得分（均三位小数） |
| `why` | 一句人话：`直接命中查询词` / `经由「X」(id8)的<类型>关联扩散而来` / `关联扩散` |
| `across` | 是否跨工作区扩散而来 |
| `chain` | 证据链（走过的边），数组，可为空 |

**顶层**：`{ query, seeds[], unknown[], hits[], scanned, hops{asked,used,stoppedAt,skippedNeighbors,dynamic}, entities[], nodes }`。

三个数必须一起报：`scanned`（算进候选的条数）、`nodes`（图里一共多少节点）、`hits.length`。
理由：**空命中要能分清「图是空的」和「图里真没有」**——只报 `scanned: 0` 会把两种情形混成一种。

---

## §4 内部字段：绝不出现在回执里

| 字段 | 为什么不能出去 |
|---|---|
| `_band` / `_bandOut` | 档号是内部量；`_band` 以**不可枚举**属性挂着，`JSON.stringify`/`Object.keys` 看不见，只有同模块 render 能按名读 |
| `_di` | 文档下标，泄漏会让调用方以为它是稳定 id |
| `_raw` / `_subj` | 扫描期缓冲引用，无对外语义 |
| `_verdict` | 空手判定的判据载体，只给内部与探针看 |
| `trimmed` | 水化标记（瘦回执 → 入选后再补全），不是内容属性 |

守这条的探针：`probe-hydrate`（两条完整路逐字节对拍、`_di` 不泄漏）、`probe-band-switch`
（序列化回执里不出现 `band` 键）、`probe-verdict`（记账字段不进 JSON）。

---

## §5 生命周期与可见性（W4 之后的新事实）

| 状态 | 本地榜 | 星图榜 | `memory_read` | 导出 |
|---|---|---|---|---|
| `active` | 可见 | 可见 | 可见 | 可见 |
| `stale` | 可见（权重降低） | 可见（状态系数 0.？见 `bridge.js`） | 可见 | 可见 |
| `archived` | **不可见** | **不可见**（建图直接跳过，入度=出度=0） | **可见**（并标 `archived`） | 可见（默认 `status=all`） |

「归档不等于删除」这句话有两半，缺一半就是谎：检索看不见它 **且** 正文还读得回来。
两半都由 `probe-delete.mjs` 的 D5–D8 守着。

---

## §6 W5 计划新增（先占位，实现时按此表落）

> 规划中的字段**一律可选**：不传不出现，出现即有意义。开关默认值在实现那一版定，定完回填本表。

| 字段 | 来源 | 语义 | 开关 |
|---|---|---|---|
| `matched` | F5 命中词 | 本条命中了问句里的哪几个词（数组，最多 6 个） | ✅ 0.19.0 已落：默认**开**，开关 `hitWords`（`false` 即字段与那行一起消失，命中顺序一条不变） |
| `abstract` | F13 摘要层 | 超 400 字的条目给 60–100 字摘要，正文仍走 `memory_read` | `abstract` |
| `evidence` | F14 证据计数 | 该条在星图里的连接数（度数；`0` 也显示——「还孤立着」本身是信息） | ✅ 0.19.0 已落：默认**开**，开关 `evidenceCount`（`false` 即整行证据数消失，命中顺序、分数、其余字节一条不变）。取不到（星图没接上 / 这条还没入图）就**一个字不加**——把「这次没算」印成 `0` 是在编数字 |
| `negated` | F4 否定识别 | 命中词被「不/没/别/never」紧邻修饰时打标并降权 | `negationBoost` |
| `anchor` | F2 时间锚 | `最早/第一次/去年` 与 `最近/刚才/上次` 两种时间意图的落点 | `timeAnchor` |
| `pack` | F3 邻居打包 | 命中 ±1 条同 session 邻居一起进回执，标「上下文」 | `neighborPack` |
| `slots` | F1 写入端结构化 | 主体/事件/时间/结论四槽位（**只对新写入生效**，存量不迁移） | ✅ **0.19.0 已落**：宏层自有表 `memory_slots`（vendor 表未加列），纯规则切分，切不出整条进 `body`；写入回执与 `memory_read` 印同一行 `槽位：主体 X ｜ 事件 Y ｜ 时间 Z ｜ 结论 W`；`tools/probe-slots.mjs` 25 条 |

**验收口径**（沿用 §1.3）：LoCoMo 正题按「不许更差」验收——hit@20 / MRR / recall@20 各降 ≤0.005；
七条判据各自要能红（台账见 `PLAN-COMMERCIAL.md` §12.3）。

---

## §7 兼容纪律

1. **加字段**：可选、默认不出现、不改变任何既有字段的值与顺序；加完必须跑 `probe-hydrate` 的逐字节对拍。
2. **删字段 / 改语义**：跨**两个**版本——先标「已弃用」并保留一版，下一版才删；CHANGELOG 两处都要写。
3. **改排序**：属于「用户可见行为变更」，必须有 `probe-determinism` + 质量子表（`EVAL-CLAIMS.md`）两处读数，
   且要能说清「为什么这版更准」。
4. **开关**：一律切在「读出」一侧（`bandExpose` 的教训：切在算出侧会让判据静默退化）。
5. 本页与实现不一致时，**以实现为准并当天回填本页**——`probe-words.mjs` 会把「文档提到但代码里没有」抓出来。
