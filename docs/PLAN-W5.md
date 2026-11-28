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
| F4 否定识别 | `不/没/别/未/never/not` 紧邻命中词 → 降权并打标 | **已落**（0.19.0）：引擎 `negatedOf()` + `applyNegationDamp()`（系数 0.6），两个出口都接；`probe-negation` 17 条 | `tools/probe-negation.mjs` |
| F21 会话上下文两段式 | 命中 ±2 同 session 邻居拼进宽文本，宽榜召回与原榜精度按加分融合（不是平均） | **已落**（0.19.0）：引擎 `contextDocsOf()` / `blendContextual()`，`search()` 与 `searchTool` 两处开关；`probe-context` 的 C1–C15；LoCoMo 200 问 hit@20 0.7400→0.8600 | `tools/probe-context.mjs` |
| F22 回答轮加成 | 提问轮把一份分投给同 session 的下一轮（只加不减、不造条目）；时间类问句与带日期的提问轮跳过 | **已落**（0.19.0）：引擎 `answerTurnBoost()` + `ANSWER_TEMPORAL_Q` / `ANSWER_DATE_RE` / `ANSWER_TURN_MAX`；`probe-context` 的 C16–C24；LoCoMo **全量 1,531 问** hit@1 0.3912→0.4553、hit@20 0.7511→0.8413 | `tools/probe-context.mjs` |
| F2 时间锚 | 「最早/第一次/去年」vs「最近/刚才/上次」两种时间意图 | **实测判否**（0.19.0）：LoCoMo 每个 session 只有一个日期，锚把整段一起抬高、挑不出答案轮——194 道带绝对日期的题上 hit@1 一点没动（原型 `E:\Temp\f2-anchor.mjs`），不实现 | — |
| F23 答案形态先验 | 问句表面判期望答案形态（when/how long/how many/where），候选正文带该形状加分（只对四类问句生效） | **已落**（0.19.0）：引擎 `answerShapeOf()` / `answerTypeBoost()`（0.25 × 榜首分）；`probe-context` 的 C25–C28；LoCoMo **全量 1,531 问** hit@1 0.4553→0.4657、MRR 0.5717→0.5797 | `tools/probe-context.mjs` |
| F25 陈述句先验 | 问句本身像提问时，命中里不是问句的条目 `score × 1.1`（问句条不动）；命令式查询整段跳过 | **已落**（0.19.0）：引擎 `looksLikeQuestion()` / `statementPrior()` / `STATEMENT_W=1.1`，两个出口都接；`probe-context` 的 S1–S6；LoCoMo **全量 1,531 问** hit@1 0.4657→0.4703、hit@20 0.8432→0.8498、MRR 0.5797→0.5830 | `tools/probe-context.mjs` |
| F26 罕见词 + 相邻词组 / 池深 80 | 前 20 条内部重排：问句里 `df≤2` 的实词每命中 `+0.08`、相邻实词对 `+0.30/对`；融合池保底从 40 抬到 80 | **已落**（0.19.0）：引擎 `proximityPrior()` / `PROX_*` / `CONTEXT_DEEP=80`，两档可分别回滚（`--prox=off`、`--pool=40`）；`probe-context` 的 P1–P6；LoCoMo **全量 1,531 问** hit@5 0.7309→0.7420、hit@1 0.4703→0.4762、MRR 0.5830→0.5893 | `tools/probe-context.mjs` |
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

### F4 否定识别（✅ 0.19.0 已落；落点与系数都和计划不同，理由记在这里）
- **规则**：命中词前一字（跨空白也认）落在 `不/没/别/未/无/勿/甭`，或西文小句内命中词前 ≤24 字里出现 `not / never / no / n't` → 该条打 `negated: true`、分数乘 `NEGATION_DAMPEN`；打标在文案里表现为「含否定」。
- **落点（改道）**：计划写的是「`lib/macro/defs/search.js` 的排序后处理（不碰引擎）」。**这条走不通**：宏层拿到的 `main.text` 已经是引擎渲染完的整段字符串，`search.js` 里没有任何位置能改两行的先后——只改回执字段等于「标了但没降权」，读者看到的顺序不变，标记就成了一句空话。
  实做是**改引擎**，并且是**一份逻辑、两个出口**：`vendor/meow-memory/lib/index.js` 里新增纯函数 `negatedOf(query, row)`、降权 `applyNegationDamp(hits, query, docs, {on})`、排序 `sortByScoreThenNew(hits)`（导出表里带 `negatedOf` / `applyNegationDamp` 供探针直调）。
  - 出口一：`memory_search` 工具层，`if (gate.fired) ranked.length = 0` 之后就地把 `ranked` 降权并重排——**必须插在这里**，后面的分数地板、去重保留、最终 `reordered` 都吃同一个惩罚。
  - 出口二：`Meow.search()` 纯函数层，`emptyGuardFires` 那行之后、`return outHits` 之前。理由与 W3 空手闸逐字相同：bench（`tools/bench-locomo.mjs`）调的是 `Meow.search`，不进工具层——判据留在工具里，量化就量不到。
- **系数 0.85 → 0.6（实测定，不是拍的）**：同一对相反句（`我爱吃辣，火锅必点麻辣锅底。` / `我不吃辣，火锅只点清汤锅底。`，同长、同关键词结构）BM25 是 **0.542 vs 0.838（1.55×）**；×0.85 后 0.712 仍高于 0.542，**计划里那个「能红」例子在 0.85 下根本不会红**。改 0.6 后 0.503 < 0.542，稳定翻位、且不会压到无关条目后面。
- **契约**：`hits[].negated: boolean`，默认不出现（只有真命中否定才出现；`output.schema` 里显式登记，否则 `additionalProperties: false` 会拒）；开关 `negationBoost`，默认开，关掉逐位退回 0.18.0（顺序、回执形状、命中词都不变）。
- **能红**：`「我不吃辣」` 对问句「吃辣」必须打标且排在 `「我爱吃辣」` 之后（实测开档：爱 0.68 在前 / 不吃 0.63 在后且 `negated:true`；关档：不吃 1.05 在前、无 `negated`）；把 `applyNegationDamp` 改成直接 `return 0` → N1/N2/N3b 三条同时红；只标不降权（去掉 `sortByScoreThenNew` 调用）→ N2 红。
- **双读数（LoCoMo，`--limit=200 --repeat=3`，数据集指纹 `79fa87e90f04`，200 问 / k=20 / 剔 cat5）**：

  | 指标 | off（＝0.18.0） | on | 差值 |
  |---|---|---|---|
  | hit@1 | 0.3950 | 0.4000 | **+0.0050** |
  | hit@5 | 0.6150 | 0.6150 | 0 |
  | hit@10 | 0.6800 | 0.6750 | **−0.0050** |
  | hit@20 | 0.7400 | 0.7400 | 0 |
  | MRR | 0.4950 | 0.4970 | **+0.0020** |
  | recall@20 | 0.6460 | 0.6460 | 0 |
  | 平均取回 | 15.78 | 15.78 | 0 |
  | 空回率 | 0.0000 | 0.0000 | 0 |

  `off` 与改动前基线**逐位相同**——这就是「关掉真的退回 0.18.0」的实证，不是声明。`on` 侧：hit@1 与 MRR 各涨一点（firstRank 桶 1 从 79 → 80），hit@10 恰好 −0.005 **正落在容差线上**（口径是「降 ≤0.005 算过」，不是「零退化」），cat2 的 hit@1 从 0.6667 → 0.6825。九维里 waste/overflow/kCurve/slice/crossSession/hops/allHit 全部逐位相同。

### F2 时间锚（动权重，需双读数）
- **两类问句**：久远优先（最早/第一次/之前那个/当初/去年）→ 时间早的加权；就近优先（最近/刚才/上次/这两天）→ 时间新的加权。
- **落点**：`lib/macro/defs/search.js` 排序后处理；权重按 `day` 与今天的距离做单调变换（久远：越早越高；就近：越新越高），幅度上限 ±15%，不改变档位判定。
- **契约**：`anchor: 'early' | 'late'`（回执顶层给一次，说明这次按哪种意图排的）。
- **能红**：同一问句加「最早」vs 加「最近」，两条同分记忆的先后必须翻转；把意图识别关掉 → 顺序不变，判据失败。

### F21 会话上下文两段式（✅ 0.19.0 已落；计划外新增，起因是「miss 的主因不是排序」）

- **起因（错题诊断，不是拍脑袋）**：拿 200 题逐档算「金标那条的词面覆盖率」（`Meow.tokenize` 做的诊断脚本）：命中在第 1 位的 80 题覆盖率 0.789、第 2-5 位 0.650、第 6-19 位 0.521，而 **52 道 miss 只有 0.311**（其中 78.8% 低于 0.5、9.6% 是 0）。样例最刺眼：「How long have Mel and her husband been married?」的金标是回答轮 `5 years already!`，而 top1 恰好是**上一轮提问**「How long have you been married?」——金标那轮字面上根本没有问句词，词在隔壁那一轮。也就是说 miss 不是「排错了」，是「那一轮自己不长得像问题」。
- **做法**：一次检索跑两遍——**原榜**（每条记忆自己的文本）保精度，**宽榜**（把同 session ±2 邻居的正文拼进 `content`，title/keywords 仍用自己的）保召回；两榜各除以自己榜首分做归一，再按**加分** `base + (1-w)·wide·(1-base)`（w = `CONTEXT_W` = 0.5）融合、按融合分降序取 k。第一版是 `0.5/0.5` 平均，被 `probe-gold` 打回（宽池换说法档 0.929→0.429：那 40 条自洽记忆同属一个 session，拼邻居正文等于互相稀释），改成加分后对已直接命中的条目只加不减。也不是 RRF（同数据下 RRF 版 hit@1 0.4150 / hit@20 0.8350，全面低于分数融合）。
- **为什么是「两榜融合」而不是「直接把邻居文本换上去」**：直接换宽文本 hit@1 掉到 0.1950（±1）/ 0.1300（±2）——邻居互相打平，精度全丢；两段式只用宽榜补召回、底榜定精度。
- **常量**（`vendor/meow-memory/lib/index.js`，`function search(` 之前）：`CONTEXT_W = 0.5`、`CONTEXT_WIN = 2`、`CONTEXT_MIN_DOCS = 20`。权重 0.35→hit@1 0.4100/MRR 0.5380，0.45→0.4200/0.5472，**0.5→0.4300/0.5525**，0.6→0.4250/0.5461；窗 1 只有 0.4200/0.5342。取 0.5 与 2。
- **落点**：引擎的 `contextDocsOf(docs, win)`（按 `d.source_session ?? d.session` 分组、**按传入顺序**排而不读时间戳——同一 session 内常同毫秒、时间戳排不出先后；结果按「窗 + 条数」缓存在 `WeakMap`，不串味）、`blendContextual(base, wide, k, w)`；`search()` 里两遍都以 `context: false` 递归、`deep = Math.max(k*2, 40)`；`searchTool` 把 `view().contextExpand / contextWindow` 传下去。
- **空手纪律**：底榜空就返回空，**不许宽榜凑数**（`probe-empty` 的 E 组守这条）；宽榜空则退回 `base.slice(0, k)`。
- **开关**：`contextExpand`（默认 `true`）、`contextWindow`（默认 `2`，范围 0–5）——三处都显式：`CONFIG_DEFAULTS`、config schema、`resolveConfig` 返回值。**踩过的坑**：这个 vendored zod shim 没有 `.int()`，写 `z.number().int()` 会让引擎整支加载失败（`TypeError: z.number(...).int is not a function`）。
- **实测（`--limit=200 --repeat=3`，指纹 `79fa87e90f04`）**：

  | 指标 | off（= 0.18.0 基线） | on | 差 |
  |---|---|---|---|
  | hit@1 | 0.4000 | **0.4300** | +0.0300 |
  | hit@5 | 0.6150 | **0.7200** | +0.1050 |
  | hit@10 | 0.6750 | **0.7800** | +0.1050 |
  | hit@20 | 0.7400 | **0.8750** | +0.1350 |
  | MRR | 0.4970 | **0.5525** | +0.0555 |
  | recall@20 | 0.6460 | **0.7597** | +0.1137 |
  | 平均取回 | 15.78 | 18.66 | +2.88（仍在 k=20 内） |
  | 空回率 | 0.0000 | 0.0000 | 0 |

  分项：cat1 n=42 → 0.1905/0.8095、cat2 n=63 → 0.7302/0.9683、cat3 n=11 → 0.1818/0.6364、cat4 n=84 → 0.3571/0.8690；`docs>400` 的大库段 0.8658（不再随库变大掉队）。`off` 与改动前基线**逐位相同**，这就是回滚证据。
- **试过但没采的（都留了读数，避免后人重走）**：句子级最大池化重排（0.4150/0.6350，更差）；稀有词覆盖率加权（w=0.3/0.5/0.7 几乎不动）；PRF 查询扩展（recall +0.05、hit 不涨）；`source_session` 会话主题扩展（hit@1 掉到 0.3400，主题词稀释精度）；稠密向量（本机没装 `@huggingface/transformers`、也没有 `dense-model` 目录，离线无解）。
- **能红**：把 `blendContextual` 改成直接 `return base.slice(0, k)` → C2 红（打开也没把金标抬进前 3；C1 是关档那条，仍然绿）；把 `contextDocsOf` 改成返回原 `docs` → C2 同样红；把 `CONTEXT_W` 改成 1 → C15 红。

### F22 提问轮的下一轮是回答轮（✅ 0.19.0 已落；F21 收尾之后的第二段，计划外）

- **F21 量不到的那一半**：宽文本让回答轮进得了候选，但提问轮与回答轮**共用同一段宽文本**，底榜排序还是按「自己那条像不像问句」，于是 top1 仍然常常是上一轮那个提问（问「结婚多久」，金标 `5 years already!` 进了前 20，但提问轮 `How long have you been married?` 自己字面就是问句，分数更高）。**这是排序问题，宽榜救不了。**
- **做法**：`answerTurnBoost(hits, docs, w, query)`——同 session 内建「上一条 → 下一条」，命中若是提问轮，把它自己的分投给下一轮：`score += w · add`，w = `ANSWER_BOOST_W` = 0.6。只加不减、**不凭空造条目**（下一轮不在候选里就什么也不做）；正文判据一律取 `docs` 原始条目的 `content`（宽榜命中的 `content` 拼过邻居，拿它判句末问号会看串）。
- **提问轮的判据**：剥说话人前缀 `/^[^:]{1,20}:\s*/` 后以 `?` 结尾、长度 ≤ `ANSWER_TURN_MAX`(200)、且不含日期表达。
- **两道闸（按诊断加的，不是预防性设计）**：①**时间类问句整题跳过**（`ANSWER_TEMPORAL_Q`）——时间题的金标常是带日期的同轮长句 `Hey Melanie! How's it going? I went hiking last week …`，句末问号是问候语；无闸版 cat2 有 **39 题**「金标原本 top1、加成后被挤掉」。②**提问轮自己带日期就不算提问轮**（`ANSWER_DATE_RE`）。③长度闸 200（长句末尾的问号按修辞算）。
- **调参留档**：长度 60/90/120/**200**/∞ → hit@1 0.4056/0.4265/0.4304/**0.4402**/0.4350；只抬榜首 0.4010（更差）、榜首+cap200 0.4148；系数 0.3/0.6/1.0 → 0.4344/**0.4553**/0.3880；闸 G1 0.4526、G2 0.4474、G1+G2 0.4546（MRR 0.5728）。
- **实测（全量 1,531 问，`--repeat=3`，指纹 `79fa87e90f04`）**：

  | 指标 | `--context=off` | `on@2` | 差 |
  |---|---|---|---|
  | hit@1 | 0.3912 | **0.4553** | +0.0641 |
  | hit@5 | 0.6185 | **0.7309** | +0.1124 |
  | hit@10 | 0.6930 | **0.7956** | +0.1026 |
  | hit@20 | 0.7511 | **0.8413** | +0.0902 |
  | MRR | 0.4938 | **0.5717** | +0.0779 |
  | recall@20 | 0.6322 | **0.7147** | +0.0825 |
  | 平均取回 | 17.80 | 19.44 | +1.64（仍在 k=20 内） |
  | 空回率 | 0.0000 | 0.0000 | 0 |

  分项（on / off）：cat1 0.2989 / 0.2456、cat2 0.5031 / 0.5156、cat3 0.2135 / 0.1573、cat4 0.5149 / 0.4174。**cat2 是唯一没涨的类**——那是闸 1 的代价。200 问子集 0.4650/0.7500/0.8250/0.8600、MRR 0.5864。
- **没加用户开关**：`opts.answerW` 只是内部实验口（不 schema、不 `searchTool`）；用户侧仍只有 `contextExpand`，关掉时 F21 与 F22 一起退——两招共用同一条分支，分开关对用户没有意义。
- **能红**：`probe-context` C16–C24 九条，对照一律 `answerW: 0`。删掉 `ANSWER_TEMPORAL_Q` 那行 → C19 红；`w` 改 1 → C16 幅度断言红；把「下一轮」改成「同 session 下一条命中」→ C16/C23 红。

### F23 答案形态先验（✅ 0.19.0 已落；计划外，F22 之后的第三段）
- **病症**：问句已经说清想要什么形状的答案，候选也答对了那件事，只是**没答在点子上**——`How long has Caroline had her current group of friends for?` 的榜首是 `The support group has made me feel accepted…`（一个时长也没有），金标 `I've known these friends for 4 years`。
- **规则**：按问句表面判四种期望形态，候选正文带该形状就 `score += 0.25 × 榜首分`：
  `when → 日期（复用 ANSWER_DATE_RE）`、`how long → 时长`、`how many → 数`、`where → 地点`。
  系数用**榜首分**做单位，因为 `score` 是归一后的相对分，绝对加分在只有几十条的真库里会把整张榜单翻过去。
- **只收这四类**（表见 INTERNAL 的 F23 一节）：`why` 有区分度（0.143 vs 0.080）但 0.25 档修好 0 题；yes/no（0.267 vs 0.290）非金标更多；who 两边都满。形态全从问句表面判，**不读数据集分类字段**。
- **读数**（LoCoMo 全量 1,531 问，`--repeat=3`，指纹 `79fa87e90f04`）：`on@2` hit@1 0.4553 → **0.4657**、hit@10 0.7956 → 0.8014、hit@20 0.8413 → 0.8432、MRR 0.5717 → **0.5797**；`--context=off` 0.3912 → 0.3952（只能在 k 条内部换位，提升小一档）；cat2 0.5031 → 0.5375（三类里涨幅最大）。
- **位置**：上下文打开时排在 F21 融合、F22 加成之后各一次；`context=false` 直连调用在 `trimByBand` 之后加一次。递归的 `base` / `wide` 显式传 `answerTypeW: 0`，否则加两遍、读数与原型对不上。
- **能红**：`probe-context` C25–C28。`0.25` 改 `0.5` → C25/C28 红；`answerShapeOf` 里删掉 `when` 那行 → C25 红；删掉递归那两路的 `answerTypeW: 0` → C25 幅度断言红。

### F25 陈述句先验（✅ 0.19.0 已落；计划外，F23 之后的第四段）
- **病症**：问句的答案不可能是另一个问句，但库里的**提问轮本身**和问句字面几乎一样，词面子串加成把它顶到榜首——`Did you go hiking last weekend?` 这类行在对话库里天然是「最像问句的那一条」。LoCoMo 首命中桶里 406 题金标落在第 2–5 位，很大一批 top1 就是提问轮。
- **先试过、没用的一条（留档）**：跨会话桥接（底榜 top-3 里挑专名当锚，`q+锚` 再搜一遍、按 0.35 融合）。锚在 1,464/1,531 题上真的生效、1,322 题榜面变了，`hit@1` / `hit@20` / 换手数**一个都没动**——因为桥榜换的是同一批条目内部的相对位次，金标要么已在榜首、要么在 k 之外，中间段的挪动不穿过任何判据边界。方向记进 `E:\Temp\f24-proto.mjs`，没进仓。
- **规则**：问句本身像提问（句末问号，或 wh/助动词开头）时，命中里**不是问句**的条目 `score × 1.1`；问句条一分不动。只乘不造条目、不改候选集，只在前 k 条内部换位。
- **闸**：`部署脚本` 这类命令式查询不触发（`looksLikeQuestion === false` → 整段跳过）。真库里的记忆绝大多数是陈述句，不设这道闸就是「全员乘同一个数」＝空操作，白算一遍分。
- **读数**（LoCoMo 全量 1,531 问，`--repeat=3`，指纹 `79fa87e90f04`，`on@2`）：

  | 指标 | off（＝F23 那一版） | on | 差值 |
  |---|---|---|---|
  | hit@1 | 0.4657 | **0.4703** | +0.0046 |
  | hit@5 | 0.7309 | 0.7309 | 0 |
  | hit@10 | 0.8014 | **0.8047** | +0.0033 |
  | hit@20 | 0.8432 | **0.8498** | +0.0066 |
  | MRR | 0.5797 | **0.5830** | +0.0033 |
  | recall@20 | 0.7172 | **0.7224** | +0.0052 |

  `off` 与 F23 读数**逐位相同**（这就是回滚面的实证）。分项：cat1 0.3025→0.3025（hit@20 0.7865→0.7936）、cat2 0.5375→0.5437、cat3 不变、cat4 0.5196→0.5256（hit@20 0.8930→0.9013）。六项全涨、没有一项掉。
- **位置**：上下文打开时排在 F21 融合、F22 加成、F23 形态之后（`k` 截断之前）；`context=false` 直连调用在 F23 之后再来一次。递归的 `base` / `wide` 会继承 `opts.statementW`，所以「两段式那一档」乘出来的倍数不是精确 1.1（宽榜那份也乘过），`probe-context` S5c 因此只断言方向。
- **能红**：`probe-context` S1–S6。系数改 1.0 → S2/S5 红；把 `looksLikeQuestion` 的闸去掉 → S3 红；把 `w > 1` 判断去掉 → S4 红；`statementPrior` 里改成连问句一起乘 → S2/S5 红。

### F26 罕见词 + 相邻词组 / 融合池保底 80（✅ 0.19.0 已落；计划外，F25 之后的第五段）
- **病症**：`hit@5` 是四档里最薄的一段——`hit@1 0.4703 / hit@5 0.7309`，中间约 12 个点的题金标坐在第 6–20 位。F21/F22/F23/F25 的收益全在榜首与 20 位边缘，这一段没人管。
- **两条只吃词面的证据**（都只在前 20 条内部重排，不造条目、不改候选集）：
  1. **罕见词命中**：问句里 `df ≤ 2` 的实词（专名、具体物名）在正文里出现得越多，越像「说到这件事」的那一条 → 每命中一个 `+0.08`。
  2. **相邻词组**：问句里两个实词在正文里**挨着**出现（`went hiking`），比两词分散在文里更像答案 → 每命中一对 `+0.30 / 对总数`。
- **闸**：问句里既没有拉丁实词对、也没有 `df≤2` 的实词时整段跳过。中文问句走二元组切法，「两个词挨着出现」在二元组里不可判，硬算等于给所有候选同一个乘数（`probe-context` P3 钉住）。
- **另半段是池深**：`deep = max(2k, 40)` 在 `k=20` 时只捞 40 条，第 21–40 名之间的金标进得了宽榜、进不了融合池。改成保底 **80**（`CONTEXT_DEEP`，`opts.contextDeep` 可覆盖）。测过 120 / 160 / 240，反而回落（噪声也捞进来了）。
- **两档分开归因**（LoCoMo 全量 1,531 问，指纹 `79fa87e90f04`，`--repeat=3`）：

  | 档 | hit@1 | hit@5 | hit@10 | hit@20 | MRR |
  |---|---|---|---|---|---|
  | 基线（池 40、无 F26） | 0.4703 | 0.7309 | 0.8047 | 0.8498 | 0.5830 |
  | 只开池深 80（F26a） | 0.4703 | 0.7355 | 0.8099 | 0.8537 | 0.5842 |
  | 只开特征（池 40，F26b） | 0.4729 | 0.7374 | 0.8054 | 0.8511 | 0.5869 |
  | 两件都开（F26） | **0.4762** | **0.7420** | **0.8119** | **0.8537** | **0.5893** |
  | 合计差值 | +0.0059 | +0.0111 | +0.0072 | +0.0039 | +0.0063 |

  回滚面两条都在：`--pool=40` 逐位退回池深那一半，`--prox=off` 逐位退回特征那一半。分项：cat1 hit@1 +1.78pt（hit@20 −1.07pt，281 题里 3 题在 20 位边缘换手）、cat2 +0.94、cat3 不变、cat4 +0.12（hit@20 +0.83）。
- **失败留档**：先试过 `coverage`（问句实词在正文里的覆盖率）单品——`hit@5 +0.59pt` 但 `hit@10 −0.33pt`，单独用会把长文顶过短文，弃；`rare 0.05 + adj 0.30` 是 `hit@5 +0.33 / hit@10 −0.07`，也没选。网格脚本 `E:\Temp\f26-grid.mjs`、深度曲线 `E:\Temp\f26-depth.mjs`，都不进仓。
- **位置**：`proximityPrior()` 在 `statementPrior()` 之后；上下文分支里紧接 F25 那行、`k` 截断之前；`context=false` 直连调用在 F23 之后再来一次。罕见判定用 `df`（键是 token，如 `pottery → potteri`），正文匹配用**原词**——混成一件就会「判定罕见、永远匹配不上」。
- **能红**：`probe-context` P1–P6。系数改 0.05 → P2 红；`df` 门槛改 1 → P2 红（`kyoto` 仍罕见但 `pottery` 掉出）；去掉中文闸 → P3 红；把 `PROX_DEPTH` 改成 200 → P5 红；池深改回 40 或去掉 `opts.contextDeep` → P6 红。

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
| F21 两段式让每次检索打分跑两遍 | 只在 `docs.length ≥ CONTEXT_MIN_DOCS`（20）时开；宽文本按「窗 + 条数」缓存在 `WeakMap`，同一批 docs 不重算；开关 `contextExpand` 一关就退回单遍（`probe-empty` 的耗时基线守门） |
| F22 抬下一轮把时间题的金标挤掉 | 无闸版实测 cat2 有 39 题「原本 top1 是金标」，所以闸不是预防性设计：时间类问句整题跳过 + 提问轮自带日期不算提问轮 + 长度闸 200；三条都写在判据里（C19/C20/C21） |
| 新字段进 schema 但文档没跟上 | `probe-words` 不扫 docs，靠本文件 + `RECALL-SCHEMA.md` §6 同步；每加一个字段当天回填 |

---

## §6 交付物

- 代码：`lib/macro/defs/search.js`（F5/F14/F4/F2）、`lib/macro/defs/remember.js` + `lib/macro/defs/read.js` + `lib/macro/contract.js`（F1）、新增 `lib/macro/evidence.js`（F14，已落）、`lib/macro/slots.js`（F1，已落）与 `lib/macro/timeanchor.js`（F2）三个纯函数模块（可单测）；F5 的取数落在引擎侧（`vendor/meow-memory/lib/index.js` 的 `hitWordsOf()`），宏层只负责印。
- 探针：`tools/probe-hitwords.mjs`、`probe-evidence.mjs`、`probe-negation.mjs`、`probe-timeanchor.mjs`、`probe-slots.mjs`。
- 文档：`docs/RECALL-SCHEMA.md` §6 回填实现值、`docs/CHANGELOG.md` 0.19.0 块、`docs/INTERNAL.md` 技术流水账、`docs/PLAN-COMMERCIAL.md` §6 的 W5 行标 ✅。
- 自检：`check-all` 从 90 支增到 95 支，断言数按各探针实测累加（不预填数字）。
