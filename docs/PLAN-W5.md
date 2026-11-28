# W5 执行计划 —— 用得顺：命中说清楚，答得准一点

> 目标：让「这回为什么取到这几条」从黑箱变成一句话；让时间词、否定词不再被当成普通词。
> 版本：**0.19.0**（计划表原写 0.12.0，编号已被 0.15/0.16/0.17/0.18 越过，按实际下一号发）。
> 上游依据：`docs/PLAN-COMMERCIAL.md` §6 的 W5 行、§12.1 的 F1–F14 定义、§12.3 判据台账；契约依据 `docs/RECALL-SCHEMA.md` §6/§7。
> 本波**不改 `Meow.search` 排序核心**（F3 的老规矩），除 F4/F2 两处必须动权重的，动之前先留双读数。

---

## §1 现状对照（实测，不是估计）

| 项 | 计划要求 | 现状 | 判据 |
|---|---|---|---|
| F3 邻居打包 | 命中 ±1 同 session 邻居进回执，标「上下文」 | **已发**（0.6.x）：`lib/macro/neighbor.js`，`neighborBlockOf()` 在 `:621` | `tools/probe-neighbor.mjs` 133 条 |
| F13 摘要层 | 超阈值条目给摘要，正文走 `memory_read` | **已发**（0.6.40）：`probe-digest` 36 条 | `tools/probe-digest.mjs` |
| F5 命中词 | 每条回执挂 `命中词：X、Y` | **已落**（0.19.0）：引擎 `hitWordsOf()` + 宏层融合榜两处渲染；`probe-hitwords` 18 条 | `tools/probe-hitwords.mjs` |
| F14 证据计数 | 命中行加 `· 证据 N`（度数，0 也显示） | **已落**（0.19.0）：`nebula_stats(ids=[…])` 批量取 + `lib/macro/evidence.js`；`probe-evidence` 32 条 | `tools/probe-evidence.mjs` |
| F4 否定识别 | `不/没/别/未/never/not` 紧邻命中词 → 降权并打标 | **缺**：`negated` 零命中 | 新 `probe-negation.mjs` |
| F2 时间锚 | 「最早/第一次/去年」vs「最近/刚才/上次」两种时间意图 | **缺**：macro 层无时间词逻辑（`最早` 只出现在 dreamledger 的趋势文案） | 新 `probe-timeanchor.mjs` |
| F1 写入端四槽位 | 主体/事件/时间/结论，**只对新写入生效** | **已落**（0.19.0）：宏层自有表 `memory_slots` + 纯规则切分 `lib/macro/slots.js`；`probe-slots` 25 条 | `tools/probe-slots.mjs` |

计数口径：`Select-String -Path lib\*.js,lib\*\*.js -SimpleMatch` 下 `matched`/`evidence`/`negated`/`abstract`/`slots` 全为 0；`anchor` 81 处是注入锚点，与时间锚无关。

---

## §2 五条的做法（按「最便宜先做」排序）

### F5 命中词（最低风险，纯增量）
- **取数**：引擎在 `explain === true` 时已有 `vendor/meow-memory/lib/index.js:2926` 的 `out.seenTerms = seenTerms`；本地命中在 `:4333`、融合命中在 `:5216`、digest 命中在 `:5518` 构造 `explain.bm25`。
- **落点**：`lib/macro/defs/search.js` 渲染命中行处，把 `hit.explain.seenTerms` 里的词按「在正文/标题里真的出现过」过滤，取前 6 个，渲染成 `命中词：A、B`。
- **契约**：`matched: string[]`，最多 6 个；仅在 `explain` 打开或显式 `hitWords` 时出现（默认跟随 `explain`，不额外开开关）。
- **能红**：把问句换成库里没有的词 → `matched` 必须是空数组且整行不出现「命中词」；把过滤去掉 → 会出现「命中词：的」这种虚词，判据按虚词黑名单（的/了/是/在/我/你）直接失败。

### F14 证据计数（✅ 0.19.0 已落；做法与计划不同，记在这里）
- **取数**：计划写的是「走 `memory_link(path)` 同源数据」，实做改成了 `nebula_stats(ids=[…])` 的**一次批量**回执（`- <id> · 连接 N`，按行解析成 `Map<id,度>`，见 `lib/macro/evidence.js`）。
  改道理由：nebula 没有批量度数的现成入口，而 `tools/probe-sea.mjs` 的 S7b 把工具总数钉死为 8 个、不许新增工具；`nebula_inspect` 是单条一问，k 条命中就是 k 次往返。给 `nebula_stats` 加一个可选 `ids` 参数是唯一「不新增工具、也不逐条查」的位置。
- **落点**：融合榜本地命中行尾 ` · 证据 N`（`lib/macro/fusion.js` 的 `fusedText({ degrees })`）；`0` 也显示，取不到（星图没接上 / 这条还没入图）**一个字不加**——把「这次没算」印成 0 就是编数字。
- **契约**：`evidence` 呈现在头行文本里（不进 hits 的结构化字段：那是引擎的 rec，宏层只负责说人话），默认开，开关 `evidenceCount`（`MACRO_DEFAULTS` 与 `Config` 都在，走 `loader/volatile-update` 热更新可切）。
- **能红**：造两条互相连线的记忆，A 的度数必须 ≥1 且与 `memory_link(path)` 报的边数一致；把 `fetchDegrees` 写死返回空 Map → 4 条断言同时红；逐条查 → 「一次检索只问一次星图」红；`degreeFor` 把「查不到」当 0 → E8b 红；拿度数去算分 → E7 红。

### F4 否定识别（动权重，需双读数）
- **规则**：命中词前一字（或前 2 字跨空白）落在 `不/没/别/未/无/never/not/n't` → 该命中打 `negated: true`，分数乘 0.85（参数集中在一个常量）；打标在文案里表现为「含否定」。
- **落点**：`lib/macro/defs/search.js` 的排序后处理（不碰引擎），沿用 F3 的做法。
- **契约**：`negated: boolean`，默认不出现（只有真命中否定才出现）；开关 `negationBoost`，默认开。
- **能红**：`「我不吃辣」` 对问句「吃辣」必须打标且排在 `「我爱吃辣」` 之后；把规则改成只看词面 → 两条同分，判据失败。

### F2 时间锚（动权重，需双读数）
- **两类问句**：久远优先（最早/第一次/之前那个/当初/去年）→ 时间早的加权；就近优先（最近/刚才/上次/这两天）→ 时间新的加权。
- **落点**：`lib/macro/defs/search.js` 排序后处理；权重按 `day` 与今天的距离做单调变换（久远：越早越高；就近：越新越高），幅度上限 ±15%，不改变档位判定。
- **契约**：`anchor: 'early' | 'late'`（回执顶层给一次，说明这次按哪种意图排的）。
- **能红**：同一问句加「最早」vs 加「最近」，两条同分记忆的先后必须翻转；把意图识别关掉 → 顺序不变，判据失败。

### F1 写入端四槽位（✅ 0.19.0 已落；落点与计划不同，记在这里）
- **规则**：`memory_remember` 写入时按标点/连接词切「主体 / 事件 / 时间 / 结论」，纯规则零 key；切不出就整条落 `body`，**不强行切**。
- **落点（改道）**：计划写的是「`remember.js` 写入前处理 + `contract.js` 的字段白名单」，实做是新增 `lib/macro/slots.js` + 宏层自有表 `memory_slots`（与 `lib/macro/revisions.js` 的 `memory_revisions` 同一路数：同一个 `memory.db`、`CREATE TABLE IF NOT EXISTS`、`Meow.getDb(workspace, dir)`）。
  改道理由：vendor 表没有可挂的列（`vendor/meow-memory/lib/index.js` 的 `COMMON_COLS` 在 L453-467，只有 id/title/content/importance/keywords/status/source_session/hit_count/read_count/created_at/updated_at/last_accessed_at，各层另加 project/subcategory/goal/corrected），加列＝改上游 schema + 每次升级重放迁移；旧条天然没有这一行，正好就是「存量不迁移」。`contract.js` 里只放字段白名单 `SLOT_KEYS`（切分、落库、打印、判据都读它，加一格只改这一处）。
- **契约**：`slots: { subject?, event?, time?, conclusion? }`，只对新写入生效，存量**不迁移**（读到旧条就是没有这一行）。写入回执与 `memory_read` 印同一行：`槽位：主体 X ｜ 事件 Y ｜ 时间 Z ｜ 结论 W`（顺序＝`SLOT_KEYS` 的顺序＝读者问的次序）；切不出来就一个字不加。
- **能红**：写「小王 昨天 把 A 项目的构建脚本从 npm 换成了 pnpm，因为锁文件总是冲突」→ 四槽必须各有值且互不相同；写「天是蓝的」→ 允许只落 `body`（判据要的是「不硬切」而不是「必须四槽全有」）；删掉 `memory_slots` 里那一行 → 读回执里槽位行消失而正文还在（存量不迁移的实证）；`slotsAfterWrite` 改成返回空串 → 6 条断言同时红（实测过）。

---

## §3 顺序与依赖

1. **F5 → F14**（纯增量，先拿到「说话有据」的两种最小能力，且互不依赖）。
2. **F4**（开始动权重，先做否定——规则窄、可判据化）。
3. **F2**（同样动权重，但要按问句分类，风险高于 F4）。
4. **F1**（写入端，最后做；动的是写入路径，回滚面最大）。

每步都是「先写 probe 让它红 → 再实现 → 回到绿」，探针插进 `tools/check-all.mjs` 的 `STEPS`（排在 `probe-graph` 之后、`doctor` 之前）。

---

## §4 验收口径

- **七条判据各自能红**：每条探针里至少留一个「变异即失败」的用例（见 §2 的「能红」列），并在探针文件头注释写清变异点。
- **不许更差**：LoCoMo 正题 hit@20 / MRR / recall@20 各降 ≤0.005。重跑要花 token，**动权重之前（F4/F2）必须先得到主人点头**；F5/F14/F1 属纯增量，先用 `probe-hydrate` 逐字节对拍 + 现有 90 支全绿作为门槛。
- **兼容**：按 `RECALL-SCHEMA.md` §7——加字段可选、默认不出现、不改既有字段值；`probe-determinism` 两次读数必须一致。
- **收口顺序**（W4 教训）：改代码/文档 → `sync-trees --apply` → `doctor` → **纯跑** `check-all` → 提交。`--update-baselines` 只在确实要改基线时单独跑一轮，跑完立刻同步 + 再纯跑一遍。

---

## §5 风险与回滚

| 风险 | 处置 |
|---|---|
| F4/F2 改权重把「不许更差」踩了 | 权重幅度写死在小常量、可一键关开关；开关切在读出侧（`bandExpose` 的教训） |
| F1 把一条记忆切碎，反伤检索 | 切不出就整条落 `body`；只对新写入；存量不迁移，`probe-hydrate` 逐字节对拍守旧库 |
| F14 逐个查入度把召回拖慢 | 批量取一次 `Map<id, degree>`，`probe-tools` 的耗时基线守门（超过 1.5× 即算变慢） |
| 新字段进 schema 但文档没跟上 | `probe-words` 不扫 docs，靠本文件 + `RECALL-SCHEMA.md` §6 同步；每加一个字段当天回填 |

---

## §6 交付物

- 代码：`lib/macro/defs/search.js`（F5/F14/F4/F2）、`lib/macro/defs/remember.js` + `lib/macro/defs/read.js` + `lib/macro/contract.js`（F1）、新增 `lib/macro/evidence.js`（F14，已落）、`lib/macro/slots.js`（F1，已落）与 `lib/macro/timeanchor.js`（F2）三个纯函数模块（可单测）；F5 的取数落在引擎侧（`vendor/meow-memory/lib/index.js` 的 `hitWordsOf()`），宏层只负责印。
- 探针：`tools/probe-hitwords.mjs`、`probe-evidence.mjs`、`probe-negation.mjs`、`probe-timeanchor.mjs`、`probe-slots.mjs`。
- 文档：`docs/RECALL-SCHEMA.md` §6 回填实现值、`docs/CHANGELOG.md` 0.19.0 块、`docs/INTERNAL.md` 技术流水账、`docs/PLAN-COMMERCIAL.md` §6 的 W5 行标 ✅。
- 自检：`check-all` 从 90 支增到 95 支，断言数按各探针实测累加（不预填数字）。
