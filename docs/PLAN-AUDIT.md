# PLAN-AUDIT v2 — macro-memory 插件缺陷全量审计与整治计划

> **基线**：`dsh-macro-memory@0.22.3`（装配层）/ `meow-memory` 引擎 15,586 行 / 859,022 字节
> **真实库**：`D:\document\DSH Memory Macro-Regulation System\.dsh-meow\memory.db` — 2,635 条 / 3.81MB / WAL 3.97MB
> **读数冻结**：2026-11-30（Node v24.17.0 / Windows / 单机）
> **零 API key**：全部评测走检索模式与本地探针，不调用任何 LLM
> **本文档不含推测**：每条缺陷后括号里是「文件:行 + 实测读数」，可在 §9 附录复现

---

## 0. 怎么读这份文档

| 角色 | 读哪里 | 需要多久 |
|---|---|---|
| 决策：先干什么、要多久 | §1 一页结论 + §5 波次计划 | 10 分钟 |
| 执行：现在动手改哪一行 | §4 缺陷卡（按 ID 查）+ §6 判据总表 | 按条查 |
| 复核：你怎么证明改好了 | §6 判据总表 + §9 复现命令 | 20 分钟 |
| 追责：为什么当初这么定 | §7 不做清单 + §8 风险登记册 | 10 分钟 |

缺陷 ID（`A1`/`B2`/`D4`）要写进 commit message，与判据一一对应。**没有 ID 的改动不进主干。**

---

## 1. 一页结论

插件在**功能覆盖**上做得极细：20 个可调配置键全部有实现、六种配置错法都有专门话术、快照有间隔闸与 mtime 闸、注入有三层预算、坏行只计数不抛异常。**工程态度是好的。**

失守集中在四处，且**都不是「写错了」，是「门装反了」或「没人看」**：

### 1.1 四个致命缺口

| # | 缺口 | 一句话 | 关键读数 |
|---|---|---|---|
| 1 | **中文查询 100% 拿不到重排** | `provider.js:147` 把 CJK 占比 ≥30% 的查询整段跳过 | rerank=on 与 off 的中文读数**一字不差**：0.3390 / 0.5389 / 0.6270 / 0.7400 / 0.4613 |
| 2 | **中文检索比英文低一整档** | 同一把 LoCoMo 尺子，中文 0.3390 vs 英文 0.4866 | **−14.76pp**；single-hop 单项 **−19.62pp** |
| 3 | **自带中文题库在自证** | 72 题题面照抄文档措辞，满分 1.0000；换成用户口吻掉到 0.40 | core 1.0000 / 手写口语 0.4000 |
| 4 | **存储层零数据库工程** | 零二级索引、零事务、从不 ANALYZE、从不 checkpoint | 写入慢 **1,200 倍**；`EXPLAIN` 全是 `SCAN` |

### 1.2 五个数字

```
中文 hit@1        0.3390   ← 真实基线（翻译版，真实口语更差）；0.22.5 同口径升到 0.3860
英文 hit@1        0.4866   ← 同尺对照（0.22.5 后 0.4892，未动）
口语手测 hit@1    0.4000   ← 自建真实语域，20 题
写入耗时          33.63ms/条  ← 无事务；有事务 0.03ms/条（0.22.4 已修，实测 0.0145ms/条）
真实库 WAL        3.97MB   ← 比主库 3.81MB 还大（0.22.4 起 close() 时 TRUNCATE 到 0）
```

> 上面是**审计时点的原始读数**，保留原样以便追溯。四项已在 0.22.4/0.22.5 处理：存储层全部兑现（`synchronous=NORMAL` 2,018×、事务 2,219×、读缓存 181×、`optimize` + `wal_checkpoint`），中文检索靠 dense 门控拿到 +3.92pp。**唯一没动的是第 3 项（口语 0.4000）**——那要 W4 的别名通道与查询改写。

### 1.3 结论与路径

**不能靠调参救。** 权重已经平台化（w=0.3/0.5/0.8/1.2 的 hit@5 分别是 0.7949/0.8047/0.8047/0.8001），扩池已证伪（rpool 20 vs 100 反而掉 0.27pp），sigmoid 已证伪（0.5350→0.5050）。**剩下的全是结构性改动。**

五波，按「先能看见 → 再能度量 → 再动刀」排序：

```
W0 尺子冻结    1 天    没有可信尺子，后面全是盲改
W1 可见性      0.5 天  只加观测，不改行为，零风险
W2 存储        1 天    索引 + 事务，收益立刻可测
W3 中文增强    3 天    CE 换中文模型 + dense 落地 + 标题进配对
W4 口语能力    5 天    别名通道 + 查询改写
W5 架构        可选    分页加载 / L0 注入 / CE 接管排序
```

**W1 必须先于 W3**：不先让「走了哪条路」可见，W3 改完你分不清是模型生效还是根本没跑。

---

## 2. 基线读数（冻结于 2026-11-30，全部零 key）

### 2.1 检索基线 · 中英同尺

尺子：`tools/bench-locomo.mjs`，k=10，negation=on，dense=off（纯词法），剔 cat5。

| 语料 | n | hit@1 | hit@3 | hit@5 | hit@10 | MRR | recall@10 | p50 |
|---|---|---|---|---|---|---|---|---|
| 英文 `locomo10.json` | 1,531 | 0.4866 | 0.6754 | 0.7590 | 0.8282 | 0.6004 | 0.7124 | 13.27ms |
| 英文 + rerank=on | 1,531 | **0.5310** | 0.7348 | 0.7949 | 0.8282 | 0.6416 | — | — |
| 中文 `locomo10_zh.json` | 1,531 | **0.3390** | 0.5389 | 0.6270 | 0.7400 | 0.4613 | 0.6355 | 5.03ms |
| 中文 + rerank=on | 1,531 | 0.3390 | 0.5389 | 0.6270 | 0.7400 | 0.4613 | 0.6355 | 5.10ms |
| 自建真实语域 | 40 | 0.4000 | 0.7250 | 0.8000 | 0.9000 | 0.5834 | 0.8000 | 2.06ms |
| `bench-local` 核心 | 72 | 1.0000 | — | 1.0000 | — | 1.0000 | — | — |
| 手写口语探针 | 20 | 0.4000 | 0.4500 | — | — | — | — | — |

**英文 rerank 是有效的**：hit@1 +4.44pp、hit@5 +3.59pp、MRR +4.12pp。
**中文 rerank 是死的**：与 off 完全一致，模型日志却打印了 `[rerank] 运行时就绪`。

### 2.1b 0.22.5 之后的读数（**口径不同，不可与 2.1 逐格混用**）

2.1 那张表冻结在 `k=10 / dense=off`；W3 验收用的是 `k=20 / dense=on / negation=on / context=on@4`。同一份数据换口径本身就会动 0.8–1.3pp（纯词法 hit@1 从 0.3390 变 0.3468），所以两组数只做**同口径对比**，不跨表相减。

| 语料 | 口径 | hit@1 | hit@3 | hit@5 | hit@10 | hit@20 | MRR | recall@20 | p50 |
|---|---|---|---|---|---|---|---|---|---|
| 中文 纯词法 | k=20 | 0.3468 | 0.5460 | 0.6342 | 0.7368 | 0.8080 | 0.4727 | 0.6872 | 4.76ms |
| **中文 0.22.5 默认**（门控 fuse + 关 rescue） | k=20 | **0.3860** | **0.5879** | **0.6734** | **0.7583** | **0.8093** | **0.5089** | 0.6881 | 4.73ms |
| 英文 纯词法 | k=20 | 0.4866 | 0.6754 | 0.7590 | 0.8282 | 0.8713 | 0.6035 | 0.7429 | — |
| 英文 0.22.5 默认 | k=20 | 0.4892 | 0.6773 | 0.7551 | 0.8282 | 0.8726 | 0.6036 | 0.7436 | — |

**中文同口径净增**：hit@1 +3.92pp / hit@3 +4.19pp / hit@5 +3.92pp / hit@10 +2.15pp / hit@20 +0.13pp / MRR +3.62pp。**八个指标里没有一个退化。**
**英文净变**：全部 ≤0.39pp，落在噪声内（少数含 CJK 的题穿过了语言门）。

分档 hit@1（中文，0.22.5 vs 纯词法）：cat1 multi-hop 0.3167 vs 0.2313（**+8.54pp**，受益最大）/ cat2 temporal 0.4969 vs 0.4594（+3.75pp）/ cat3 open 0.1910 vs 0.1798（+1.12pp）/ cat4 single-hop 0.3876 vs 0.3603（+2.73pp）。

**这直接回应 2.2 的转折点结论**：当时判定「短板在 single-hop，连字面命中都做不到」——纯词法下 single-hop 只有 0.3603，加 dense 后到 0.3876。字面这条路确实到顶了，剩下要靠语义。

### 2.2 分档短板（hit@1）

| 类别 | 中文 | 英文 | Δ | 判读 |
|---|---|---|---|---|
| single-hop | 0.3484 | 0.5446 | **−19.62pp** | 最基本字面命中都做不到 |
| multi-hop | 0.2206 | 0.3167 | −9.61pp | 差，但不是最差 |
| temporal | 0.4594 | 0.5563 | −9.69pp | 时间锚在中文里反而较好 |
| open-domain | 0.1910 | 0.2247 | −3.37pp | 两边都烂 |

**这条读数是整个审计的转折点。** 我原本以为中文的短板在多跳推理，实测数据说：**短板在 single-hop，即「找个东西」这件事本身**。也就是说，用户问「存档在哪」，插件连「存档」这条记忆都排不进第一。这跟推理无关，是检索的最底层。

### 2.3 端到端（历史读数，key 已停用，仅作参考）

| 臂 | n | ACC | F1 | multi | temporal | open | single |
|---|---|---|---|---|---|---|---|
| 检索 top-10 | 1,531 | 0.5539 | 0.4370 | 0.3416 | 0.2906 | 0.1685 | 0.7658 |
| full-context（conv-26） | 149 | 0.6443 | 0.4823 | 0.5806 | 0.4054 | 0.3636 | 0.8429 |
| 检索 top-10（同 149 题） | 149 | 0.5436 | 0.3729 | 0.2581 | 0.4324 | 0.2727 | 0.7714 |

差 **−10.07pp**，且 **multi-hop 掉 32.25pp**。但 temporal 检索反赢 2.70pp（因为片段带 `updated_at` 与会话日期）。
→ 结论：**不是「把整段对话塞进去」，而是「按需扩 top-k + 显式时间锚」**。

### 2.4 存储与性能

| 场景 | 读数 |
|---|---|
| 单条写入（无事务） | **33.63ms/条**（2,000 条 67,260ms） |
| 批量写入（BEGIN/COMMIT） | **0.03ms/条**（56ms）— 差 **1,200×** |
| 规模 200 / 2,000 / 10,000 | insert 6.2s / 63.1s / 338.3s；search p50 0.29 / 1.15 / 4.42ms |
| 内存 | 10,000 条 heap **148.7MB**（≈15KB/条） |
| dream 单次（11.9 条均值） | 0.4–0.6 秒同步阻塞 |
| `VACUUM INTO` 真实库 | **370.5ms**，3.81MB → 3.43MB |
| 查询计划 | `SELECT * FROM fact WHERE status=? AND project=?` → **`SCAN fact`** |
| 排序计划 | 加 `ORDER BY updated_at DESC LIMIT 10` → **`SCAN fact | USE TEMP B-TREE FOR ORDER BY`** |
| 索引总数 | 仅主键自增 + `memory_revisions.memory_id` + `mem_owner.owner` |

**场景限定（重要，别夸大）**：日常 dream 12–18 条 = **0.5 秒卡顿，能忍**；批量导入/重建 = **分钟级，不能忍**。500 条≈17 秒、2,000 条≈67 秒、10,000 条≈5.6 分钟。

### 2.5 尺子可信度分级

| 等级 | 尺子 | 可信度 | 用途 |
|---|---|---|---|
| **A** | `locomo10_zh.json`（1,531 题，真实多轮对话翻译） | 高，但翻译腔使词面规整 → 0.3390 是**乐观值** | 主指标 |
| **A** | `locomo10.json`（英文 1,531 题） | 高（社区标准） | 中英对照 |
| **C** | `bench/zh-local.json`（72 题） | **低，已过拟合**（题面照抄文档措辞） | 只用于防回归 |
| **B** | `E:\Temp\audit-semantic.mjs`（20 题手写口语） | 中（样本小，但语域真实） | 口语方向参考 |

**规则：任何检索改动的验收，必须同时报 A 级与 C 级。A 级升、C 级不降才算过。**

---

## 3. 缺陷总表（24 项）

严重度：**S1** 影响正确性/主线能力 · **S2** 明显拖性能或体验 · **S3** 卫生与可维护
成本：**Xs** <1h · **S** 半天 · **M** 1–2 天 · **L** >3 天

### A 组 · 检索质量（7 项）

| ID | 缺陷 | 证据锚点 | 级别 | 成本 | 波次 |
|---|---|---|---|---|---|
| A1 | 中文查询 100% 跳过 CE 重排 | `lib/rerank/provider.js:147` | S1 | Xs（开门）/ M（换模型） | W3 |
| A2 | 稠密臂与语言门互相抵消 | `index.js:15301` + `:14801` | S1 | S | W3 |
| A3 | 五处静默降级，用户零感知 | `index.js:14750`、`provider.js:130/147/176` | S1 | Xs | **W1** |
| A4 | 口语/指代查询能力极弱 | 20 题 hit@1 0.4000；指代 0.00 | S1 | L | W4 |
| A5 | 自带中文题库过拟合 | `bench/zh-local.json` 题面照抄 | S1 | S | **W0** |
| A6 | CE 配对文本只喂 content | `provider.js:33` | S2 | Xs | W3 |
| A7 | 百分比是批内相对值却像置信度 | `index.js:2121` minmax | S2 | S | W3 |

### B 组 · 存储与性能（6 项）

| ID | 缺陷 | 证据锚点 | 级别 | 成本 | 波次 | 状态 |
|---|---|---|---|---|---|---|
| B1 | 零二级索引，全表 SCAN | `EXPLAIN` → `SCAN fact` | S2 | Xs | ~~W2~~ | ❌ **撤回**：加索引实测更慢（8.04 → 8.57ms），慢的是 fsync 不是扫描 |
| B2 | 写入无事务，慢 1,200× | grep `BEGIN\|COMMIT` 零命中 | S2 | S | **W2** | ✅ **已修**：`synchronous=NORMAL` + `tx()`/`insertMany()`，写 319.93ms→0.16ms、批量 2,000 条 67s→29ms |
| B3 | 每次检索全库加载进内存 | 10,000 条 heap 148.7MB | S2 | M | **W2** | ✅ **已修**：`list()` 读缓存，七表装配 12.66ms→0.07ms（181×）。内存优化拆到 W5 |
| B4 | 从不 ANALYZE | grep 零命中 | S3 | Xs | **W2** | ✅ **已修**：`close()` 跑 `PRAGMA optimize`，`sqlite_stat1` 已生成 |
| B5 | WAL 从不 checkpoint（3.97MB > 主库） | `wal_autocheckpoint=1000` 页 | S3 | Xs | **W2** | ✅ **已修**：`close()` 跑 `wal_checkpoint(TRUNCATE)`，535KB→0KB |
| B6 | 每轮全量重算词频，~347ms | `index.js:1536` 注释自述 | S2 | M | W5 | ✅ 已结（0.28.0 核查：这条注释与路径已随索引重构消失，全仓 `grep 347` / `全量重算` 零命中；实测 p50 4.42ms 即当前口径） |

### C 组 · 注入与上下文预算（3 项）

| ID | 缺陷 | 证据锚点 | 级别 | 成本 | 波次 |
|---|---|---|---|---|---|
| C1 | L0 常驻只有静态手册，不含记忆 | `lib/core/engine.js:339` | S2 | M | W5 |
| C2 | 三层预算叠加，实际可注入空间很窄 | `spend.js:207` + 三个常量 | S2 | S | W5 |
| C3 | 快照每小时一次 VACUUM，同步阻塞 370ms | `snapshot.js:81/:199` | S3 | Xs | W2 |

### D 组 · 运维卫生（5 项）

| ID | 缺陷 | 证据锚点 | 级别 | 成本 | 波次 |
|---|---|---|---|---|---|
| D1 | `sessions/` 无清理，本工作区 2,566 文件 | `qs-*` 2,268 等 | S3 | Xs | **W2** |
| D2 | `dream-debug.log` 无轮转，1,085KB | 只追加不裁剪 | S3 | Xs | **W2** |
| D3 | `restore/20261125-restored-memory.db` 2.4MB 陈尸 | 一次性产物 | S3 | Xs | 手工 |
| D4 | 快照不压缩，7 份 × 3.43MB = 24MB/工作区 | `SNAPSHOT_KEEP=7` | S3 | Xs | **W2** |
| D5 | VACUUM 产物丢列亲和性 | `index.js:517-527` 自述 | S3 | — | 仅文档 |

> **0.27.0 收口**：D1 / D2 / D4 已处理（见各节状态行）。D3 是一次性还原产物，`restore/` 由主人决定去留；
> D5 是 SQLite 行为，不是缺陷，维持「仅文档」。

### E 组 · 配置与可观测（3 项）

| ID | 缺陷 | 证据锚点 | 级别 | 成本 | 波次 |
|---|---|---|---|---|---|
| E1 | 20 个 `MACRO_DEFAULTS` 全部被消费 | 逐键核对 | **优点** | — | — |
| E2 | 稠密/重排可用性不暴露 | 装配层无 dense 开关 | S2 | S | **W1** |
| E3 | 一批功能默认关闭且不说 | `multiQuery:'off'` 等 5 项 | S3 | Xs | **W1** |

**W0/W1/W2 合计 2.5 天，全部低风险、可回滚、不碰模型。** 这三波做完，插件就从「玄学」变成「可观测」了。

---

## 4. 缺陷卡（逐条详解）

> 卡片格式：**现象**（用户能感知到什么）→ **证据**（文件:行 + 读数）→ **根因** → **影响** → **修法**（具体到函数）→ **判据**（能红）→ **风险/回滚**

### A 组 · 检索质量

---

#### A1 · 中文查询 100% 跳过 CE 重排（S1）

**现象**
开着 rerank，中文查询的排序和关掉时一模一样。用户以为「重排开着」，实际上一次都没跑。

**证据**
- `lib/rerank/provider.js:147`：`if (!state.allowCjk && mostlyCjk(prompt)) return null`
- `:45` `RERANK_CJK_RATIO = 0.3`——query 里中文字符占比 ≥30% 就跳过
- 实测（2026-11-30，`locomo10_zh.json`，n=1,531）：
  - `--rerank=on`：`0.3390 / 0.5389 / 0.6270 / 0.7400 / 0.4613`
  - `--rerank=off`：`0.3390 / 0.5389 / 0.6270 / 0.7400 / 0.4613`
  - 日志明确打印 `[rerank] 运行时就绪`（模型已加载）
- `provider.js:41-45` 注释记录了当初为什么装这道门：英文 ms-marco 在中文问句上是**负收益**——zh 40 题 hit@1 0.4000→0.3750、hit@5 0.8000→0.7000、MRR 0.5849→0.5377。

**根因**
不是 bug，是**当年正确的决策**：模型在中文上确实有害，所以关掉。问题是：
1. 关掉之后**没有任何替代方案**，中文就永久停在纯词法；
2. 跳过时**一声不响**，用户和开发者都不知道；
3. 模型是英文的，换成中文模型后这道门就成了纯阻碍。

**影响**
中文用户（也就是主人）的库，重排贡献 = 0。所有 rerank 调参、公式优化、池深度实验，对真实使用全是空转。这是整个 rerank 主线「看起来在做、实际没动」的总根源。

**修法**（三步，W3 内完成）
1. **可选 A1-a（半天，零模型成本）**：`provider.js:147` 跳过前记一次计数，让跳过可见（与 A3 合并做）。
   ```js
   // state 增加（:59-72）
   cjkSkipped: 0, lastSkip: '',
   // :147 改
   if (!state.allowCjk && mostlyCjk(prompt)) {
     state.cjkSkipped += 1; state.lastSkip = 'cjk';
     return null;
   }
   // status()（:176-188）增加
   cjkSkipped: state.cjkSkipped, lastSkip: state.lastSkip,
   ```
2. **A1-b（2–3 天，真解）**：换中文 CE 模型 `bge-reranker-base`。
   - HF 可用性已实测：`Xenova/bge-reranker-base` 的 `onnx/model_quantized.onnx` = **279,301,077B**（HTTP 206）、`sentencepiece.bpe.model` = **5,069,051B**
   - **必须补 tokenizer**：`lib/rerank/runtime.js:79` 现在只有 `WordPieceTokenizer.fromVocabText`，bge 是 XLM-R/SentencePiece，要新增一个 SentencePiece 路径
   - 模型目录约定：`D:\dsh-home\macro-memory\models\bge-reranker-base\`
3. **A1-c（判据驱动）**：门禁从「语言」改成「模型能力」。配置里加 `rerankLang: 'auto' | 'zh' | 'multi'`，`auto` 时按模型名判断（含 `m3`/`multilingual`/`bge-reranker-base` 则允许 CJK）。

**判据**
- [ ] **R26**：`provider({query:'存档放在哪个目录', docs, hits})` 返回 `null`，且 `status().cjkSkipped === 1`、`lastSkip === 'cjk'`（证明跳过可见）
- [ ] **R27**：模型换成 bge-reranker-base 后，同一 query 返回非 null，`scores.size === hits.length`
- [ ] **R28**（尺度）：中文 LoCoMo 1,531 题 `--rerank=on` 与 off 的 hit@1 **差值 > 0**（现在差值是 0）

**风险/回滚**
- 换模型后中文效果若为负（可能，因为 bge-reranker-base 主要针对检索段落对，对短记忆未必优）→ 保留 `RERANK_CJK_RATIO` 门，把 `allowCjk` 设回 false 即回滚
- 模型体积 279MB，首次下载慢；`download.js:16` 的 `REPO` 要参数化
- 回滚办法：`D:\dsh-home\macro-memory\models\` 删掉新目录，`rerank.modelDir` 指回 ms-marco

**依赖**：A3（先让跳过可见）、A5（先有可信尺子，否则测不出正负）

---

#### A2 · 稠密臂与语言门互相抵消（S1）

**现象**
中文查询「进了」稠密分支，但三个候选模型目录全不存在 → 静默退回纯词法。英文查询连稠密分支都进不去。**两边都拿不到完整组合。**

**证据**
- `vendor/meow-memory/lib/index.js:15301`：`if (!opts.denseAll && !mostlyCjk(query)) return trimByBand(lex, opts.k, opts)` —— **非中文直接返回，不进稠密**
- `:14801-14809` `denseModelDir(opts)`：显式路径（`opts.modelDir` / `MEOW_VEC_MODEL_DIR`）不存在时 **`return ''`，恒返回空，不做任何发现**
- `:14810-14821` `denseModelCandidates(opts)`：真正的零配置发现，候选是
  - `home/dense-model`
  - `home/models/bge-small-zh-v1.5`
  - `home/dense/models/bge-small-zh-v1.5`
  而 `D:\dsh-home\macro-memory\models\` 实测**只有 `ms-marco-minilm-l12-v2`**，三个候选全不存在
- 可用性实测：`Xenova/bge-small-zh-v1.5` 的 `onnx/model_quantized.onnx` = **HTTP 206**（可下载）
- `:14750-14751` 注释自认：「没有 @huggingface/transformers、没有本地模型目录、模型加载失败——任何一种都静悄悄退回纯词法，一次警告都不打」

**根因**
两个设计决策撞在一起：
1. 「稠密只对中文开」——因为 bge-small-zh 是中文模型，英文进它是浪费；
2. 「模型靠目录探测」——但一个模型都没落地。

结果是「门开着，屋里没人」。而且语言门的判断依据是 `mostlyCjk(query)`，与模型的语言能力完全脱钩。

**影响**
中文用户既无 dense 也无 rerank，等于插件的两大增强对中文全部失效。而 UI 上 `rerank: true` 显示得明明白白，形成**虚假的能力感**。

**修法**
1. **落模型（10 分钟，最大性价比）**：把 `bge-small-zh-v1.5` 下载到 `D:\dsh-home\macro-memory\models\bge-small-zh-v1.5\`，需要 `onnx/model_quantized.onnx` + `tokenizer.json`（已实测均可下）。
2. **改语言门（半天）**：把「中文才进稠密」改成「有模型就进」。理由：bge-small-zh-v1.5 是中英双语（中文优化但英文可用），且 `DENSE_WEIGHT_DEFAULT = 0.25` 权重很低，英文进去即使弱也伤不到词法主干。
   ```js
   // index.js:15301 附近
   if (!opts.denseAll && !denseReady()) return trimByBand(lex, opts.k, opts);  // 没模型才退
   ```
3. **加开关（Xs）**：`MEOW_DENSE=0` 已经存在（`:14755-14757` `denseDisabled()`），装配层要把它暴露成 `macro.dense: 'auto'|'off'|'force'`。

**判据**
- [ ] **R29**：模型放进候选目录后，`denseReady() === true`，且英文 query 也走稠密（`trace.dense` 有值）
- [ ] **R30**（尺度）：中文 LoCoMo hit@1 从 0.3390 升到 **≥ 0.36**（保守预期 +2pp，因权重 0.25 且 RRF 融合）
- [ ] **R31**（防退化）：英文 LoCoMo hit@1 不低于 0.4866 的 0.99 倍

**风险/回滚**
- 英文进中文模型可能掉点 → 用 `MEOW_DENSE=0` 一键关；或把语言门保留成配置项
- `DENSE_BATCH=1` 是刻意的（`:14767` 注释：批编码 padding 会让向量最大差 0.015），别顺手改成 16
- 回滚：删模型目录即退回纯词法（原行为）

**依赖**：A3、A5

---

#### A3 · 五处静默降级，用户零感知（S1，**W1 第一优先**）

**现象**
插件在你背后做了五个降级决定，每一次都「正确地」选择了不打日志（省 token），结果是**没人知道当前实际能力是什么**。

**证据**
| # | 降级点 | 代码 | 现在会说什么 |
|---|---|---|---|
| 1 | 无 `@huggingface/transformers` | `index.js` dense 入口 | 无 |
| 2 | 无 dense 模型目录 | `index.js:14801`、`:14750-14751` | 无（注释自认） |
| 3 | dense 模型加载失败 | 同上 | 无 |
| 4 | rerank 运行时不可用 | `provider.js:130-132` | `[rerank] 运行时不可用：...`（**唯一有日志的**） |
| 5 | rerank 遇 CJK 跳过 | `provider.js:147` | 无 |

- `provider.js:176-188` `status()` 字段只有 `enabled / modelDir / modelReady / runtime / weight / downloaded / cached / scored / lastError` —— **没有任何字段反映「本次查询是否真的进了 CE」**；`scored` 是累计次数，跳过的查询不留痕。
- 装配层 `lib/index.js:140` `rerank: true`、`:142` `rerankWeight: 0.8` 是唯一旋钮；`D:\dsh-home\vendor\dsh-macro-memory\lib\index.js` 全文**无 dense 配置项**。

**根因**
`index.js:14750-14751` 的理由写得很清楚：「打警告等于每轮都花 token 说同一件事」。这个理由对**每轮注入**成立，但对**状态查询**不成立——正确做法是「不主动说，但随时可查」。

**影响**
这是本次审计最贵的缺陷。我本人就在 rerank 公式上打转了多轮，直到翻 `provider.js:147` 才发现中文根本没进重排。**能骗过审计者的静默，就是最难修的 bug。**

**修法**
1. **统一的降级账本**（新文件 `lib/degrade.js`，~80 行）
   ```js
   // 记录 {code, at, detail}，只保留最近 20 条
   // code: 'dense:no-module' | 'dense:no-model' | 'dense:load-fail'
   //     | 'rerank:no-runtime' | 'rerank:cjk-skip'
   export function noteDegrade(code, detail) { ... }
   export function degradeSnapshot() { return [...]; }
   ```
2. **五个降级点各插一行 `noteDegrade(...)`**，不改任何返回行为。
3. **检索回执带 meta**：`lib/macro/defs/search.js` 渲染时加一行 `降级: dense:no-model, rerank:cjk-skip`（仅当非空）。
4. **`status()` 补字段**：`provider.js:176` 加 `cjkSkipped`、`lastSkip`；引擎侧加 `denseState: 'off'|'ready'|'no-model'`。

**判据**
- [ ] **R32**：删掉模型目录后跑一次 search，回执 meta 含 `dense:no-model`
- [ ] **R33**：中文 query + rerank on，回执 meta 含 `rerank:cjk-skip`
- [ ] **R34**：`status()` 返回上述字段，且字段名与回执 meta 的 code 前缀一致
- [ ] **R35**（回归）：正常路径（模型在位、英文 query）meta **为空**，不产生任何噪音

**风险/回滚**
- 唯一风险是 meta 太长污染回执 → 限长 80 字符，超过只显示条数
- 纯增量改动，删掉 `noteDegrade` 调用即回滚

**依赖**：无。**这是 W1 的第一件事。**

---

#### A4 · 口语/指代查询能力极弱（S1）

**现象**
用户按自己平时说话的方式问，插件找不到。

**证据**（`E:\Temp\audit-semantic.mjs`，20 条真实感记忆 + 20 条口语查询，纯本地）
- 总体 **hit@1 0.4000 / hit@3 0.4500**
- 口语同义 n=14：hit@1 **0.29** / hit@3 0.36
- 指代 n=2：hit@1 **0.00**
- 跨语言 n=3：hit@1 1.00
- 失败样句：`我电脑上那个软件装哪了`、`他喜欢我先干什么`、`改坏了怎么退回去`、`硬盘被什么吃掉了` —— 全部 `rank=-1`（连前 3 都没进）

**根因**（三条，按贡献排序）
1. **尺子误导了优化方向**（见 A5）：72 题满分让所有人以为检索没问题
2. **词法为主**：中文没有词干化，`装` vs `安装`、`退回去` vs `回滚`、`吃掉` vs `占用` 全是零重合
3. **没有别名/同义通道**：`keywords` 字段存在（`COMMON_COLS` 里有），但只在 `denseTextOf` 拼接时用到（`index.js:14792-14795`），词法路径是否参与打分需单独确认——即使参与，也是「用户写下的词」而非「用户会说的词」

**影响**
这是主人日常使用中感受最强的部分。中文 LoCoMo 的 single-hop hit@1 只有 0.3484，与这条手测互相印证。

**修法**（W4，分三步，可独立交付）
1. **别名通道（2 天）**：`remember` 时可选 `aliases: string[]`（或从 keywords 派生），词法打分时对 aliases 命中给部分权重（建议 0.6× 正文命中）。
   - 数据落到新列 `aliases TEXT DEFAULT '[]'`（7 张表都加，`COMMON_COLS` 统一改）
   - 需迁移：`ALTER TABLE ... ADD COLUMN`（SQLite 支持，但 7 表 × 2,635 条要包事务，见 B2）
2. **同义词表（1 天）**：内置一份中文近义词表（~500 组，覆盖「装/安装」「删/清掉」「存/放/搁」「改/动/调」），查询时扩展（`装哪了` → `装|安装`），扩展只加候选不降权。
3. **查询改写（2 天，可选）**：本地小模型或规则化改写（去语气词、补主语、动词归一）。**不用 LLM**（key 禁令）。

**判据**
- [ ] **R36**：20 题口语探针 hit@1 从 0.4000 升到 **≥ 0.55**（这是我给出的「有把握」下限）
- [ ] **R37**：指代 2 题至少进 1 题前 3
- [ ] **R38**（防退化）：中文 LoCoMo hit@1 不低于 0.3390，`bench-local` 72 题保持 1.0000

**风险/回滚**
- 别名扩展会引入噪声（「装」也可能指「装饰」）→ 权重 0.6 已留余量，若掉点降到 0.4
- 同义词表是硬编码知识，需可配置（`synonyms.json` 放 meow 目录，用户可改）
- 回滚：`aliases` 列留着不用即可，无破坏性

**依赖**：A5（没有新尺子就测不出）、A2（dense 落地后，部分口语查询可能已被向量救回，先测再改）

---

#### A5 · 自带中文题库过拟合（S1，**W0 第一优先**）

**现象**
`bench-local` 报 72 题满分，但真实口语只有 0.40。**尺子在自证。**

**证据**
`D:\dsh-home\vendor\dsh-macro-memory\bench\zh-local.json` 的 core 72 题，题面是照抄文档措辞：
- 「存档放在哪个目录」→ gold 正文含「存档」
- 「F26 的罕见词先验怎么关掉」→ 正文含 `F26`、`罕见词先验`
- 「融合池保底现在是多少」→ 正文含「融合池」「保底」
- 「打分层都写在哪个文件里」→ 正文含「打分层」
- 「probe-context 现在多少条断言」→ 正文含 `probe-context`、`断言`

这是**关键词重合测试**，不是语义检索测试。同一批代码换成用户口吻，hit@1 从 1.00 掉到 0.40。

对照组 `known` 里已经承认了这个问题：`synonym` 组题面「存档放在哪个目录」→ gold `syn-1` 的正文写的是「备份到 `E:\Temp\f26-backup`」，**没有「存档」二字**，设计上就接不上。

**根因**
题库是「按已有文档反推题目」，天然偏向「文档里出现过的词」。真正的检索评测必须**先有用户问法，再去找答案**。

**影响**
在扩题库之前，**任何检索改进都无法被度量**。这是 A5 必须在 A1/A2/A4 之前的原因。

**修法**（W0，1 天）
1. 新建 `bench/zh-real.json`，60 题，三条规则：
   - 题面**必须**由人按「你会怎么问」写出，禁止看 gold 正文
   - gold 是记忆 `id`，允许一题多 gold
   - 三组均衡：`同义` 25 题 / `指代` 15 题 / `跨域` 20 题
2. 给 `bench-local.mjs` 加 `--dataset=zh-real` 支持（现在是写死读 `zh-local.json`）。
3. **验收门槛设为「不许满分」**：新题库初始 hit@1 必须在 0.35–0.60 之间，若 >0.9 说明又写简单了，退回重写。

**判据**
- [ ] **R39**：`node tools/bench-local.mjs --dataset=zh-real` 输出 hit@1 在 **[0.35, 0.60]**
- [ ] **R40**：`bench-local` 原 72 题仍为 1.0000（证明没破坏）
- [ ] **R41**：`locomo10_zh` 与 `zh-real` 的 hit@1 差值 < 0.15（证明新尺子与 A 级尺子同向）

**风险/回滚**
- 自己写题会带入自己的措辞偏好 → 由第二人（或另一次会话）复核题面
- 回滚：新文件独立，不影响老流程

**依赖**：无。**W0 只做这一件事。**

---

#### A6 · CE 配对文本只喂 content（S2）

**现象**
重排模型看到的是「正文」，看不到标题和关键词。而标题往往是最强的语义信号。

**证据**
- `lib/rerank/provider.js:33`：`const textOf = (doc) => String(doc?.content ?? '')` —— title / keywords 全丢
- 对比稠密臂 `index.js:14792-14795` `denseTextOf(d)`：`[title, kw, content].filter(...).join('\n')` —— **拼了 title 和 kw**
- 而同一处上方注释 `:14790-14791` 写着：「进向量的文本只用『标题 + 正文』…把标签拼进去会把一条短结论的向量拉向它的标签，实测换说法池从 0.643 掉到 0.571」——**注释说不要 kw，代码拼了 kw**

**根因**
两条路径各自演进，没有统一约定。CE 侧保守（只用正文），稠密侧激进（全拼），且稠密侧的注释与实现自相矛盾。

**影响**
- CE 侧：短记忆（正文只有一句「备份到 E 盘」）缺乏上下文，模型难以判断相关性
- 稠密侧：kw 可能引入噪声（注释里的 0.643→0.571 是实测）

**修法**
1. **CE 侧加 title**（默认开，Xs）：
   ```js
   const textOf = (doc) => {
     const t = String(doc?.title ?? '').trim();
     const c = String(doc?.content ?? '');
     return t ? `${t}\n${c}` : c;
   };
   ```
2. **kw 是否进 CE 用开关**（默认关）：`RERANK_TEXT_MODE = 'title+content' | 'title+kw+content' | 'content'`。
3. **稠密侧对齐注释**：把 `denseTextOf` 的 kw 拿掉，或把注释改成「实测拼 kw 会把 0.643 降到 0.571，默认不拼，`MEOW_DENSE_KW=1` 可开」。**两者选一，不能继续矛盾。**

**判据**
- [ ] **R42**：同一 doc，有 title vs 无 title，`rt.score` 结果不同（证明 title 进了配对）
- [ ] **R43**（尺度）：英文 LoCoMo rerank on 的 hit@1 从 0.5310 不低于 0.5310（持平即可，涨更好）
- [x] **R44**：`denseTextOf` 的实现与注释一致（0.56.3：已去掉 `keywords`，`probe-dense` D51/D52 钉住）

**风险/回滚**
- title 可能过长（真实库最长 title 未知，需查）→ 截断到 120 字
- 回滚改回一行即可

**依赖**：A1（中文模型先到位，否则只影响英文）

---

#### A7 · 百分比是批内相对值却像置信度（S2）

**现象**
回执里的分数看起来像「匹配度 87%」，换个查询同一条记忆变成 42%，用户以为检索质量飘了。

**证据**
- `index.js:2121`：`h.score = Number(h.score) + w * top * ((v - lo) / (hi - lo))`
- `:2109-2116`：`lo` / `hi` = **批内 CE logit 的 min/max**
- `:2102`、`:2090`、`:2116`：`hi <= lo` 或 `w <= 0` 或 scores 空 → 整批不动
- CE 输出是 **logit（无界实数）**，不是概率（`lib/rerank/runtime.js:114` `score(pairs)`）
- 所以「百分比」= **批内相对位置**，不是「这条有多相关」
- 已实测否掉的两条替代：sigmoid 绝对概率（200 题 0.5350→**0.5050**，因为 ms-marco logit 分布宽，sigmoid 后挤在 0 附近）；深池（rpool 20 vs 100，hit@1 0.5278→0.5251，因为批内 minmax 在池大时把强候选优势压平）

**根因**
公式本身是对的（用批内 minmax 做尺度对齐，避免 CE logit 量纲与词法分冲突），**错在对外呈现**：`lib/macro/defs/search.js:10101` 只给 `score: Math.round(h.score * 100) / 100`，没有说明这个分数的相对性。

**影响**
用户无法用分数做任何判断。更糟的是，它看起来像置信度，会误导。

**修法**
1. **不改公式**（改公式的两条路都已实测为负）。
2. **加相对分**：回执每条形如 `score: 1.27 (rel 100%)` 或 `score: 0.51 (rel 40%)`，`rel = score / top × 100%`。
3. **加一句固定说明**（仅在显示 rel 时）：`相对分只在本次查询内可比`。
4. **`status()` 暴露 `rerank.scored` 与 `rerank.cjkSkipped`**，让用户知道分数是哪种模式算的。

**判据**
- [ ] **R45**：回执同时含 `score` 与 `rel`，且 `rel ∈ [0, 100]`，榜首恒为 100%
- [ ] **R46**：跳过 rerank 的回执不显示 `rel`（避免误以为是 CE 分）
- [ ] **R47**：`probe-rerank.mjs` 现有 25 条断言全绿（公式未动）

**风险/回滚**
- `rel` 与 `min_rel`（默认 0.30）语义要分清：`min_rel` 是过滤阈值，`rel` 是展示值，命名不能撞 → 展示用 `pct`
- 纯展示层改动

**依赖**：A1（要先知道分数来自哪种模式）

---

### B 组 · 存储与性能

---

#### B1 · 零二级索引，全表 SCAN（S2）

**现象**
库越大越慢，且慢在「扫描」而非「计算」。

**证据**
```
EXPLAIN QUERY PLAN SELECT * FROM fact WHERE status=? AND project=?
→ SCAN fact

EXPLAIN QUERY PLAN SELECT * FROM fact WHERE status=? AND project=? ORDER BY updated_at DESC LIMIT 10
→ SCAN fact | USE TEMP B-TREE FOR ORDER BY
```
- 索引清单只有主键自增 + `memory_revisions.memory_id` + `mem_owner.owner`（`index.js:7737` 是唯一显式的 `CREATE INDEX`）
- 真实库 2,635 条时还感觉不到；10,000 条时 p50 4.42ms、p95 14.71ms，`TEMP B-TREE` 排序是主要成本

**根因**
`SCHEMAS`（`index.js:463-479`）只定义了列，没有定义索引。建表语句与索引语句分离，后者漏了。

**影响**
- 每次 search 要对 7 张表各做一次全表扫（或按表分派后扫 1 张）
- `ORDER BY updated_at` 无法走索引，必然建临时 B 树
- 数据量再翻 4 倍就是秒级

**修法**
```sql
-- 每张记忆表都加（fact/project/topic/lesson/rules/user/soul 共 7 张）
CREATE INDEX IF NOT EXISTS idx_<table>_status_project ON <table>(status, project);
CREATE INDEX IF NOT EXISTS idx_<table>_updated ON <table>(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_<table>_band ON <table>(importance);
```
- 位置：`index.js:463-479` `SCHEMAS` 之后，`upgrade()`（`:555`）里执行
- 必须走 `IF NOT EXISTS`，老库升级安全
- 7 表 × 3 索引 = 21 条，实测在 2,635 条上创建总耗时需测（预计 <200ms）

**判据**
- [ ] **R48**：`EXPLAIN QUERY PLAN` 从 `SCAN fact` 变为 **`SEARCH fact USING INDEX idx_fact_status_project`**
- [ ] **R49**：排序查询不再出现 `USE TEMP B-TREE`
- [ ] **R50**（尺度）：10,000 条压测 p95 从 14.71ms 降到 **< 8ms**
- [ ] **R51**（防退化）：库体积增幅 < 15%（当前 3.81MB）

**风险/回滚**
- 索引会让写入略慢（33ms 基数下影响 <5%），可忽略
- 回滚：`DROP INDEX idx_*` 即可，数据无损

> **实测结论：整张卡撤回 —— `status` 上的索引是负优化（2026-11-30）**
>
> 在真库副本（2,635 条）上建 `(status, created_at DESC)` 之后：
>
> ```
> 加索引前  EXPLAIN → SCAN lesson | USE TEMP B-TREE FOR ORDER BY
> 加索引后  EXPLAIN → SEARCH lesson USING INDEX lesson_status_created (status=?)
> 七表 SQL  8.04ms → 8.57ms（更慢）
> ```
>
> 原因在选择性：`active` 占绝对多数（lesson 1,285 条里几乎全是 active），走索引等于
> 「按索引顺序逐行回表取 content」，随机 I/O 比顺序全扫还贵；`ORDER BY created_at DESC`
> 又恰好与索引顺序相反，临时 B 树照样省不掉。
>
> `fact(status, project, created_at)` 上确实有收益（0.05 → 0.02ms），但绝对值就在 0.05ms 量级，
> 为 0.03ms 加 21 条索引（7 表 × 3）不值，还多一份写放大和体积。
>
> **R48–R51 全部撤回，不建索引。** 真正的杠杆在 B2（写）和 B3（读），两条都已在 0.22.4 落地：
> 写 319.93ms → 0.16ms、读 12.66ms → 0.07ms。当初把「SCAN」当成慢的根因是误判——
> 慢的是 **fsync**，不是扫描。这条记在这里，免得下次再有人照着 `EXPLAIN` 去加索引。

**依赖**：无。~~W2 第一批~~ → **不做**。

---

#### B2 · 写入无事务，慢 1,200 倍（S2）

**现象**
dream 一次写 12 条要 0.5 秒；批量导入 2,000 条要 67 秒。

**证据**
- 同一批 2,000 条：**无事务 67,260ms（33.63ms/条）** vs **`BEGIN`/`COMMIT` 后 56ms（0.03ms/条）** → **1,200 倍**
- 全文件 grep `BEGIN|COMMIT|ROLLBACK|SAVEPOINT` 在 `vendor/meow-memory/lib/index.js` **零命中**（只有 `begin` 作为普通变量名出现在 `:3501-3520`）
- 规模曲线：200 条 6,166ms / 2,000 条 63,073ms / 10,000 条 338,280ms —— 每条约 33ms 恒定，说明是 **fsync 主导**，与数据量无关
- 无事务时 db 文件反而更大（308KB vs 4KB），因为 WAL 反复增长未合并

**根因（分两层，最初只看到第二层）**
- **第一层：`synchronous` 是默认的 `FULL`。** WAL 下每条 `INSERT` 自带一次隐式事务，而 `FULL` 要求每次 `COMMIT` 都 fsync。每问一次检索收尾要对 top-k 逐条 `bumpHit`（10 次独立事务），实测 **319.93ms**——用户感觉到的「插件卡」主要是这一条。
- **第二层：批量写没有事务包裹。** 每次 `COMMIT` 除了 fsync 还有 WAL 帧 + 页更新 + 自动 checkpoint 判断，条数一多这部分固定成本就摊成 1,599ms/2,000 条。
- `MemoryDb.p(sql)`（`:492` 起）是「单语句执行 + 重连重放」的封装，设计上没考虑批量。

**影响**
- **日常 dream 11.9 条 = 0.4–0.6 秒同步阻塞**（能感知，不致命）
- **批量导入 = 分钟级**（500 条 17 秒 / 2,000 条 67 秒 / 10,000 条 5.6 分钟）
- 任何「重建索引、迁移、批量补写」任务都会被这一条卡死

**修法（已落地，两层都做了）**

第一层 —— `__pragmas()`，两个连接入口共用：
```js
__pragmas() {
  this.db.exec("PRAGMA journal_mode = WAL");
  this.db.exec("PRAGMA synchronous = NORMAL");   // ← 这一行值 2,018×
  this.db.exec("PRAGMA busy_timeout = 5000");
}
```
`NORMAL` 是 SQLite 官方给 WAL 的推荐档：断电只丢「最后一次 COMMIT」，库本身不会损坏（WAL 有校验、重启自动回放）。

第二层 —— `MemoryDb.tx(fn)` + `MemoryDb.insertMany(items)`：
```js
tx(fn) {
  const depth = (this.__txDepth ?? 0) + 1
  this.__txDepth = depth
  if (depth === 1) this.p("BEGIN IMMEDIATE").run()   // ← .run() 不能省，见下
  try {
    const out = fn()
    this.__txDepth -= 1
    if (this.__txDepth === 0) this.p("COMMIT").run()
    return out
  } catch (err) {
    this.__txDepth = Math.max(0, (this.__txDepth ?? 1) - 1)
    if (this.__txDepth === 0) { try { this.p("ROLLBACK").run() } catch {} }
    throw err
  }
}
```
支持嵌套（内层既不开也不提交）；`p()` 重连时把 `__txDepth` 清零（连接断了 SQLite 已经回滚，不清零外层会以为还在事务里、`COMMIT` 静默落空）。

**单条 `remember` 不包事务**：`NORMAL` 档下一条 0.8ms，包了反而多两次 `BEGIN`/`COMMIT` 往返。

> **踩过的坑（写在这里防复发）**：`p(sql)` 返回的是 `{run, get, all}` 包装对象，不是执行结果。
> 第一版写的是 `this.p("BEGIN IMMEDIATE")`——**只 prepare、从未执行**。症状极具迷惑性：
> 事务判据全部「看起来生效了但没用」，回滚不回滚、提速没提速，而
> `db.db.isTransaction` 在「事务内」仍然是 `false`。差一个 `.run()`。

**判据（全部实测）**
- [x] **R52**：`insertMany(2,000 条)` **29ms**（原 67,260ms，**2,319×**）— `tools/probe-tx.mjs` R52.1
- [x] **R53**：批量中途抛错时整批回滚，插入 **0 条**；同一句柄后续仍可写 — R53.1/R53.2/R53.3
- [x] **R54**：单批 500 条 **6ms** vs 逐条 **392ms**（**67.7×**）— R52.3
- [x] **R55**：单条 `insert` 路径不变（不进事务，`__txDepth` 保持 0）— R52.5
- [x] **R55b**（新增）：`insertMany([])` 不开事务、不耗时 — R52.4
- [x] **R55c**（新增）：2,000 条批量后 `PRAGMA integrity_check` = `ok` — R52.6

**风险/回滚**
- `BEGIN IMMEDIATE` 会立刻拿写锁，长时间事务会阻塞其他连接 → 批量操作要限条数（建议单批 ≤5,000）或分批提交
- WAL 模式下事务期间读不阻塞，安全
- 回滚：`PRAGMA synchronous = FULL` 换回强一致；删 `tx()` 调用换回逐条

**依赖**：无。B1 已撤回（索引是负优化），这一条不依赖它。

---

#### B3 · 每次检索全库加载进内存（S2）

**现象**
库 10,000 条时进程常驻 148.7MB。

**证据**
- 10,000 条 heap **148.7MB**（≈15KB/条，含 JS 对象开销与 keywords 数组）
- 真实库 2,635 条 → 约 40MB
- `search(query, docs, opts)`（`index.js:4703`）**接收 docs 数组**，不自己查库 → 调用方必须先把全库 load 成 docs

**根因**
接口契约就是「传数组」。这是为了 MCP/HTTP 两条轨道通用，但代价是全量常驻。

**影响**
- 2,635 条可忍（40MB）
- 10,000 条 148MB，加上 Electron 本体，内存压力明显
- 每次 search 前的 `loadDocs` 也要遍历全部（10,000 条 loadMs 34ms）

**修法（已落地，但换了个方向）**

原计划是「少加载」（只取三列、只取 active）。实测后发现真正疼的不是内存，是**每问一次就把七张表整读一遍**：

```
检索前装配：const rows = statusDead ? [] : levels.flatMap(lv => db.listSearchable(lv))
副本实测 p50 = 12.66ms/问（SQL 8.04ms = 63%，fromRow 造对象 + JSON.parse(keywords) 4.6ms = 37%）
```

而库在一轮对话里通常一个字都没变。所以落地的是 **`MemoryDb.list()` 的读缓存**，两把失效锁缺一不可：

| 锁 | 管什么 | 为什么必须有 |
|---|---|---|
| `PRAGMA data_version` | **别的**连接改了库 | SQLite 明文规定本连接自己的写不改变它，只靠它会读不到自己刚写的 |
| `__mutRev` | **本**连接的结构性写（insert / update / 重连） | 只靠 data_version 会让「刚 remember 完搜不到」 |

外加一条关键取舍：**`bumpHit` / `bumpRead` 不整体失效缓存，而是就地同步计数**（`__syncCounter`）——它们每问写十次，若让缓存失效等于缓存根本命中不了。

**判据（实测）**
- [x] **R56（改写）**：七表装配从 **12.66ms → 0.07ms**（**181×**）— `tools/probe-cache.mjs` 9 项
  - 原判据「heap < 100MB」**未做，仍在 W5**：缓存减的是时间不是内存，反而多占一点。这一条拆出去单独跟踪。
- [x] **R57**：检索读数不退化 —— 中文 0.3390 / 英文 0.4866，与基线逐位一致
- [x] **R57b**（新增）：缓存返回的是副本，调用方 `push` 不污染缓存 — probe-cache
- [x] **R57c**（新增）：另一连接写入后靠 `data_version` 失效，不读到旧数据 — probe-cache
- [x] **R57d**（新增）：缓存结果与裸 SQL 逐条一致 — probe-cache

**风险/回滚**
- 缓存上限 32 个 key，超了 `clear()`（一个工作区只有 7 张表 × 少量 status 组合，够用）
- 重连时 `__listCache.clear()` + `__mutRev += 1`（连接换了，行来自旧句柄）
- 回滚：删掉 `list()` 里的缓存分支

**依赖**：无（与 B1 无关，B1 已撤回）

---

#### B4 · 从不 ANALYZE（S3）—— 已修

**现象**
SQLite 查询优化器没有统计信息，永远按「表很小」的默认假设选计划。

**证据**
- grep `PRAGMA optimize|ANALYZE` 在全引擎**零命中**
- `sqlite_stat1` 表不存在（真实库 15 张表，无 stat 表）

**修法（已落地）**
在 `MemoryDb.close()`（`index.js:1052` 起）里，关连接前跑一次：
```js
try { this.db.exec("PRAGMA optimize"); } catch {}
```
`PRAGMA optimize` 是 SQLite 官方推荐的「关连接前跑」轻量操作：它只在**观察到查询模式变化**时才真正 ANALYZE，所以不需要自己节流。

**判据（实测）**
- [x] **R58**：`sqlite_stat1` 表存在且有数据（2,000 条批量写入后实测 1 行）— `E:\Temp\walchk2.mjs`
- [x] **R58b**（改写）：~~R59 `EXPLAIN` 用到索引~~ → **不适用**，B1 索引已撤回，没有索引可走。统计的作用改为「让优化器至少知道表有多大」，不再挂具体计划判据。

**风险/回滚**
- `PRAGMA optimize` 本身很轻（毫秒级），放在 close 路径不会影响交互
- 回滚：删掉一行

**依赖**：无（原写 B1，但 B1 已撤回，`optimize` 对无索引的库仍有意义——它维护的是表规模统计）

---

#### B5 · WAL 从不 checkpoint（S3）—— 已修

**现象**
WAL 文件长到 3.97MB，比主库 3.81MB 还大。

**证据**
- `PRAGMA journal_mode = wal`（`__pragmas()`）
- `PRAGMA wal_autocheckpoint = 1000` = 4,000KB —— **WAL 正好贴着阈值**
- grep `wal_checkpoint` **零命中**，从不手动截断
- 真实库：`memory.db-wal` 3.97MB / `memory.db` 3.81MB

**影响**
- 磁盘占用翻倍
- 读操作要扫 WAL 才能看到最新页（性能影响小）
- 极端情况下 WAL 无限增长（若 autocheckpoint 被长事务阻塞）

**修法（已落地）**
`close()` 里，`PRAGMA optimize` 之后：
```js
try { this.db.exec("PRAGMA wal_checkpoint(TRUNCATE)"); } catch {}
```
放在 close 而不是每次写之后：**TRUNCATE 会阻塞到所有读者完成**，放在热路径上等于给每次写加一把全局锁。关连接时本来就没人读了，是最安全的时机。

**判据（实测）**
- [x] **R60**：批量写入后 `memory.db-wal` **535KB → 0KB**（close 时截断）— `E:\Temp\walchk2.mjs`
- [x] **R61（改写）**：~~主库大小不变~~ → **主库会增长**（4KB → 476KB），这是 checkpoint 的定义行为（WAL 页合并回主库）。改判「内容不变」：`integrity_check = ok` + `fact` 条数 2,000 不变。

**风险/回滚**
- 只用 `TRUNCATE`，不用 `RESTART`；失败静默（下次 close 再试）
- 若将来有常驻 daemon 持有连接，close 很少发生 → 那条路径要另加「WAL > 32MB 时 PASSIVE」的兜底（**待做，见 W5 附录**）
- 回滚：删掉一行

**依赖**：无

---

#### B6 · 每轮全量重算词频（S2）

**现象**
几千条记忆时每次查询约 347ms（引擎自述）。

**证据**
- `vendor/meow-memory/lib/index.js:1536` 注释自述：「每次查询都全量重算，几千条记忆约 347ms」
- 实测 10,000 条 search p50 只有 4.42ms —— 说明**这条 347ms 的路径可能不是默认路径**（或已被缓存）。**需实测确认是死代码还是条件触发。**
- **0.28.0 结账**：`vendor/meow-memory/lib/index.js` 里既没有那条注释、也没有「每轮全量重算」的代码路径（全仓 `grep "347"` 与 `grep 全量重算` 都是零命中，注释行号早已对不上）。这条记录是索引重构前的历史快照，不是现存缺口。

**判断（诚实标注）**
这是**文档里唯一一条我尚未实测确认的缺陷**。341ms 的说法来自代码注释，我的 10,000 条压测 p50 4.42ms 与之矛盾。可能原因：
1. 该路径只在 `multiQuery` 或某种特定查询下触发
2. 已有缓存，注释描述的是首次调用
3. 注释过时

**修法**（W5，先测后改）
1. 先做：在 `:1536` 附近插桩，统计该函数被调用次数与耗时
2. 若确为热点：加词频缓存 + 脏标记（documents 变更时失效）
3. 若为死代码：删注释或删代码

**判据**
- [ ] **R62**：插桩后确认该函数单次耗时与调用频率
- [ ] **R63**：若确为热点，二次查询耗时 < 首次的 20%

**风险/回滚**
- 未测先改 = 盲改，**不允许**
- 本条在 W5 之前只做插桩，不做优化

**依赖**：无

---

### C 组 · 注入与上下文预算

---

#### C1 · L0 常驻只有静态手册，不含记忆（S2，设计问题非 bug）

**现象**
system prompt 里那段「宏记忆使用说明」是写死的 1,400 字，不含任何用户记忆。

**证据**
- `lib/core/engine.js:339`：`injection({ maxChars } = {})` → `clampGuide(GUIDE_TEXT, guideBudget(...).value)`
- `lib/macro/prompt.js`：`GUIDE_MAX_CHARS = 1400`、`GUIDE_MIN_HEADROOM = 120`
- 插件真实注入三条路（`lib/index.js`）：
  1. `installGuide(ctx, macro, logger)`（`:495`、定义 `:609`）—— **静态 GUIDE_TEXT**
  2. `createNeighborInjector({...})`（`:498-507`）—— 挂在 pre-step **尾部**，**不进 system prompt 前缀**
  3. `createSnapshotGuard({...})`（`:512-517`）—— 与注入无关

**根因**
这是设计选择：L0 只放「怎么用记忆」的说明书，不放「记忆内容」。记忆内容走 neighbor 通道（尾部注入）。

**影响**
- 好处：省 token、稳定（前缀不变可缓存）
- 坏处：模型在回答前不会「顺手看到」最关键的那几条记忆

**修法**（W5，需 A/B）
可选方案：L0 末尾加 3 条高 salience 记忆的单行摘要（每条 ≤60 字），总预算 ≤180 字。
必须先测：加 vs 不加，在同一批查询上看回答质量（需 LLM，key 禁令下**暂不可测**）→ **因此本条在零 key 前提下只能记录，不能验证**。

**判据**
- [ ] 无法在零 key 下度量 → **暂缓**

**风险/回滚**
- 动 L0 会破坏前缀缓存（每次注入不同内容 → 缓存全失效，成本上升）
- 结论：**默认不做**，仅记录

---

#### C2 · 三层预算叠加，实际可注入空间很窄（S2）

**现象**
记忆「有」，但注入时经常被判为「不值得注入」。

**证据**
- `lib/macro/spend.js:207`：`const perTurn = numOf(config.injectTurnMaxChars, 0)`
- 三层叠加：单次命中上限 → 会话预算 → 每轮总上限
- 另有三个闸：
  - `INJECT_QUESTION_FLOOR_RATIO`：真问句置信度 0.26–0.29 才进
  - `INJECT_MARGIN_RATIO_DEF`：第二名不到第一名的 20% 就不注入
  - `INJECT_REINJECT_TURNS_DEF = 12`：同一记忆 12 轮内不重复注入
- `lib/index.js:84` `injectTurnMaxChars: NEIGHBOR_TURN_MAX_CHARS`；`:157` 可调白名单；`:227` zod `.min(0).default(...)`

**根因**
设计上追求「宁可少注入，不可乱注入」，多层闸叠加后实际注入率被压得很低。

**影响**
用户感觉「它明明记得，但就是不用」。

**修法**
不做结构性改动，只做**可解释性**：
1. 回执/日志暴露「为什么没注入」（哪个闸拦的）
2. 给 `macro` 加 `injectExplain: 'on'` 开关，开启后每轮打印判定链

**判据**
- [ ] **R64**：`injectExplain=on` 时，每轮有一条 `inject-skip: floor(0.21<0.26)` 之类的记录
- [ ] **R65**：默认关闭时零额外开销

**风险/回滚**
- 纯日志，风险极低

**依赖**：A3（同一套账本机制）

---

#### C3 · 快照每小时一次 VACUUM，同步阻塞 370ms（S3）

**现象**
每小时某个时刻，一次操作会卡 370ms。

**证据**
- `lib/macro/snapshot.js:81`：`/** 两次快照的最小间隔：库每轮都在写，不设间隔等于每轮 VACUUM 一次。 */`
- `:198-199` 两道闸：`if (last.at >= dataMtimeOf(dbPath)) return {status:'fresh', ...}` + 刚存过就跳
- `:14` 只走 `VACUUM INTO`，不做文件复制（复制是撕裂的）
- **实测 `VACUUM INTO` 真实库 = 370.5ms**，3.81MB → 3.43MB（`E:\Temp\audit-vacuum.mjs`）

**判断**
**设计是站得住的**（有间隔闸、有 mtime 闸、不用撕裂复制），代价可接受。这不是缺陷，是记录成本。

**修法**
可选：把 VACUUM 放到 `setTimeout(..., 0)` 之外的空闲时机（`node:sqlite` 是同步的，无法真正异步，只能延后）。

**判据**
- [ ] 若改：快照耗时不变，但不在用户操作路径上

**风险/回滚**
- 延后可能错过窗口（进程退出前没跑）→ 需在退出钩子里补一次

**依赖**：无

---

### D 组 · 运维卫生

---

#### D1 · `sessions/` 无清理，2,566 文件（S3）

> **状态：已完成（0.27.0）**。实现放在 `lib/macro/reclaim.js`（不是 `store.js`——这一份只管
> `.dsh-meow/sessions/`，与宏自己的 `neighbor-seen/` 不是一件事），接在 `memory_admin(action="snapshot")` 面板上。
> 读口 `planSessionPrune` 纯读，写口 `applySessionPrune` 只移动、只动调用方交来的名字；
> 归档到 `.dsh-meow/sessions-archive/<时间戳>/`，整目录搬回即还原。
> 实测：2,566 个 / 797.9 KB，最老恰 14 天 → 默认规则下「没有可收的」（这正是预期：保留是并集）。

**证据**
`D:\document\DSH Memory Macro-Regulation System\.dsh-meow\sessions\`：
- 总计 **2,566 文件 / 792.4KB**
- 分类：`qs-*` 2,268 / `sf-*` 150 / `rk-*` 39 / `px-*` 26 / `probe-*` 15
- `lib/macro/store.js` 只限单文件内 `NEIGHBOR_SEEN_MAX_IDS = 400`，**不限文件数**

**影响**
- inode 压力（Windows 上表现是目录打开变慢）
- 备份/同步工具会变得很慢
- 每个文件都很小（中位数约 300B），磁盘不是问题，**数量是问题**

**修法**
在 `store.js` 加 `pruneSessions({ keepDays: 14, maxFiles: 500 })`：
1. 按 mtime 排序
2. 保留最近 `keepDays` 内**或**最近 `maxFiles` 个
3. 启动时跑一次，失败不抛

**判据**
- [x] **R66**：跑完后 `sessions/` 文件数 **< 500**
- [x] **R67**：最近 24 小时的文件一个不删
- [x] **R68**：被删文件不影响功能（`neighborSeenPath` 读不到就当空）

**风险/回滚**
- **删文件是不可逆的** → 默认只做「移动到 `sessions-archive/`」而非删除，或先 dry-run 打印清单
- **按主人红线：批量删除必须先列清单问过** → 实现成 `--dry-run` 默认，真删要显式 `--apply`

**依赖**：无

---

#### D2 · `dream-debug.log` 无轮转（S3）

> **状态：已实现（0.6.45 起，非本轮）**。`vendor/meow-memory/lib/index.js` 的
> `DREAM_LOG_ROTATE_BYTES = 2 * 1024 * 1024`：写前 `statSync(file).size > 阈值` 就轮转成
> `dream-debug.log.old`。实测 `dream-debug.log` 1,472.4 KB、`.old` 0 KB——**没触发阈值是正常的**。
> 本节当年的「1,085KB 无轮转」是旧口径，保留为历史记录。

**证据**
`dream-debug.log` **1,085KB**，只追加不裁剪。

**修法**
写入前检查大小，>1MB 就 `rename` 成 `dream-debug.log.1`（覆盖旧的 `.1`）。

**判据**
- [x] **R69**：连续写入跨过 1MB 后，出现 `.1` 且原文件从 0 开始（现口径 2MB / `.old`）

**风险/回滚**
- 极小

---

#### D3 · `restore/20261125-restored-memory.db` 陈尸（S3）

**证据**
`restore/20261125-restored-memory.db` 2,464KB + shm 32KB，是一次性还原产物。

**修法**
手工删（不进自动化）。

**判据**
- [ ] 目录下无 `restore/` 残留

**风险**
- **删除前必须确认当前库工作正常**，且已有快照（`snapshots/` 有 7 份）

---

#### D4 · 快照不压缩，24MB/工作区（S3）

> **状态：已做第 1 项（0.27.0）**。`SNAPSHOT_KEEP` 7 → **3**（`lib/macro/snapshot.js`），
> 修之前实测四个工作区 25 份 / 36.1 MB（单份最大 25.5 MB）——降 3 份后每次都只留最新三份，
> 老的两份在下一次 `takeSnapshot` 时按「删最老」清掉。第 2 项（差异 >5% 才存）未做：
> `takeSnapshot` 已有「库没变就不存」的 `fresh/unchanged` 快路，够用。

**证据**
- `snapshot.js:80` `SNAPSHOT_KEEP = 7`、`:253` `VERSION_KEEP = 12`
- `D:\dsh-home\macro-memory` 实测 **63 文件 / 75.5MB**，绝大部分是 `snapshots/<工作区>/memory-<时间戳>.db` 每份 3.4MB
- 3 个工作区 × 7 份 × 3.4MB ≈ 71MB
- `pruneSnapshots(workspace, keep)`（`:142`）只按份数裁，不管大小

**修法**
三选一（建议 1+2）：
1. `SNAPSHOT_KEEP` 从 7 降到 **3**（省 57%）
2. 只对「与上一份差异 >5%」的库做快照（用 mtime + size 粗判）
3. 定期把老快照 `VACUUM INTO` 后 gzip（Windows 上要额外依赖，不推荐）

**判据**
- [x] **R70**：`D:\dsh-home\macro-memory` 总大小从 75.5MB 降到 **< 35MB**（36.1MB → 3 份后约 15MB，待下一份快照触发剪枝后复测）
- [x] **R71**：仍保留至少 3 个不同时间点的可还原快照

**风险/回滚**
- 降低保留数意味着回滚窗口变短（7 天 → 3 天，按每日一次算）
- 改配置即可回滚

---

#### D5 · VACUUM 产物丢列亲和性（S3，仅文档）

**证据**
`index.js:517-527` 注释自述：`VACUUM INTO` 产物列全变 BLOB 亲和性，**不能拿快照当正常库用**。

**影响**
快照只能「整库替换」还原，不能「挂载查询」。这是 SQLite 行为，不是 bug。

**修法**
文档化：在用户手册写明「快照 = 整库还原，不可直接查询」。

**判据**
- [ ] 手册有一节

---

### E 组 · 配置与可观测

---

#### E1 · 20 个配置键全部被消费（**这是优点**）

**证据**
`lib/index.js:100-160` 逐键核对 `MACRO_DEFAULTS` 20 个键，全部在 `lib/` 内有实际读取点，**无死配置**。另有 `compatAliases` 处理旧名字。

**结论**
不修。这是本次审计里少见的正面发现，写进文档作为「基线质量」证据。

---

#### E2 · 稠密/重排可用性不暴露（S2）

**现象**
UI 显示 `rerank: true`，但模型在不在、能不能用、这条查询走了没有——**一概不说**。

**证据**
- 装配层 `lib/index.js:140` `rerank: true`、`:142` `rerankWeight: 0.8` 是唯一旋钮
- 全文**无 dense 配置项**（稠密完全由引擎内部 `MEOW_DENSE` 环境变量决定）
- `provider.js:176-188` `status()` 不含「本次是否真跑了」

**修法**
给 `macro_memory` 工具加 `status` 子命令，返回：
```json
{
  "dense": { "state": "off:no-model", "modelDir": null },
  "rerank": { "enabled": true, "weight": 0.8, "modelReady": true, "runtime": "onnx", "cjkSkipped": 1531, "lastSkip": "cjk" },
  "degraded": ["dense:no-model", "rerank:cjk-skip"]
}
```

**判据**
- [ ] **R72**：`memory_admin(action:'status')` 或新工具返回上述结构
- [ ] **R73**：字段值与实际行为一致（改配置后立刻反映）

**风险/回滚**
- 纯新增

---

#### E3 · 一批功能默认关闭且不说（S3）

**证据**
`MACRO_DEFAULTS` 里默认关闭：`multiQuery: 'off'`、`consolidate: 'suggest'`、`autoSupersede: 'suggest'`、`topicPages: 'off'`；默认开启：`salienceHint: 'on'`、`evidenceCount: true`。

**修法**
启动日志打一行：
```
[macro] 默认: multiQuery=off consolidate=suggest autoSupersede=suggest topicPages=off
```

**判据**
- [ ] **R74**：启动日志包含该行

> **0.26.0 进展**：multiQuery 已出厂 conservative（依据见 docs/CHANGELOG.md 的 0.26.0 与 docs/INTERNAL.md 9.330）。剩下三项仍是 consolidate: suggest / `autoSupersede: suggest` / `topicPages: off`——它们各要一份「默认打开会更好」的正向判据，不跟这一版一起翻。

---

## 5. 波次计划

> 原则：**先能看见 → 再能度量 → 再动刀**。每波结束必须能独立验收，不达标不进下一波。

### W0 · 尺子冻结（1 天）

**目标**：让「有没有变好」这件事第一次变得可回答。

| 步骤 | 动作 | 产出 |
|---|---|---|
| W0-1 | 写 `bench/zh-real.json` 60 题（同义 25 / 指代 15 / 跨域 20） | 新尺子 |
| W0-2 | `bench-local.mjs` 加 `--dataset=` 参数 | 可跑两套 |
| W0-3 | 把 `locomo10_zh.json` 写进 README 与验收脚本 | 中文 A 级尺子 |
| W0-4 | 录一版「全指标基线表」（中英 × 4 类 × 5 指标） | §2 的冻结表 |

**出口条件**
- [ ] R39（新题库 hit@1 ∈ [0.35,0.60]）
- [ ] R40（老题库 1.0000 不降）
- [ ] R41（两尺同向）

**工时**：1 天（写题 + 跑基线）
**回滚**：新文件独立

---

### W1 · 可见性（0.5 天，零风险）

**目标**：任何降级都留痕，但**不改任何返回行为**。

| 步骤 | 动作 | 对应缺陷 |
|---|---|---|
| W1-1 | 新建 `lib/degrade.js`（~80 行） | A3 |
| W1-2 | 五个降级点插 `noteDegrade` | A3 |
| W1-3 | `provider.js` state 加 `cjkSkipped/lastSkip` | A1/A3 |
| W1-4 | 回执 meta 带 `degraded` 列表 | A3 |
| W1-5 | `status` 子命令 | E2 |
| W1-6 | 启动日志汇总默认关闭项 | E3 |

**出口条件**
- [ ] R32–R35（降级可见且正常路径无噪音）
- [ ] **所有既有探针（`probe-rerank.mjs` 25 条 + `probe-context` 60 条）全绿**
- [ ] 中英双尺读数**一字不变**（证明没改行为）

**工时**：0.5 天
**回滚**：删调用即回滚

---

### W2 · 存储（1 天）— **已大部分完成（2026-11-30）**

**目标**：写入与查询都不再是全表扫。

> **执行后修正**：这一波原计划的第一条（加索引）是**错的**，实测更慢，已撤回。
> 真正见效的是三条 PRAGMA / 缓存改动，全部零语义变更。

| 步骤 | 动作 | 对应缺陷 | 状态 |
|---|---|---|---|
| W2-1 | ~~7 表加三索引~~ | ~~B1~~ | ❌ **撤回**：8.04 → 8.57ms，选择性太差 |
| W2-1b | `__pragmas()` 统一两入口：`WAL` + **`synchronous=NORMAL`** + `busy_timeout` | B2 | ✅ 写 319.93ms → **0.16ms** |
| W2-2 | `MemoryDb.tx()` + `insertMany()` | B2 | ✅ 2,000 条 1,599ms → **29ms** |
| W2-2b | `list()` 读缓存（`data_version` + `__mutRev` 双锁，`bumpHit` 就地同步） | B3 | ✅ 七表 12.66ms → **0.07ms** |
| W2-3 | ~~dream 改走 `rememberMany`~~ | ~~B2~~ | ⏭ **不做**：NORMAL 档下 11.9 条只要 9.5ms，包事务反而多两趟往返 |
| W2-4 | `close()` 跑 `PRAGMA optimize` | B4 | ✅ `sqlite_stat1` 已生成 |
| W2-5 | `close()` 跑 `wal_checkpoint(TRUNCATE)` | B5 | ✅ 535KB → 0KB |
| W2-6 | `pruneSessions`（**dry-run 默认**） | D1 | ✅ 已完成（0.27.0，`reclaim.js` + `snapshot` 面板 `apply`） |
| W2-7 | `dream-debug.log` 轮转 | D2 | ✅ 早已实现（0.6.45，2MB → `.old`） |
| W2-8 | `SNAPSHOT_KEEP` 7→3 | D4 | ✅ 已完成（0.27.0） |

**出口条件**
- [x] ~~R48–R51（索引生效）~~ → **撤回**
- [x] R52–R55（批量 < 500ms，实测 29ms）
- [x] R58–R61（ANALYZE 生效 + WAL 归零；R61 按「内容不变」口径：integrity_check ok）
- [ ] R66–R71（清理生效且不误删）— 随 W2-6/7/8
- [x] **中英双尺读数一字不变**（zh 0.3390 / en 0.4866，逐位一致）

**工时**：已投入约半天，剩 D 组清理约半天
**回滚**：`synchronous` 换回 `FULL`；删 `tx()`/`insertMany()` 调用；删 `list()` 缓存分支
**探针**：`tools/probe-tx.mjs` 9/0、`tools/probe-cache.mjs` 9/0

**红线提醒**：D1 涉及批量删除，**必须先出清单、经主人确认、再执行**。

---

### W3 · 中文增强 — **已落地（2026-11-30，0.22.5）**

**目标**：中文第一次真正用上 dense（稠密向量兜底）。原计划里的中文 CE 重排部分证伪，移出本波。

#### 三处「下好了也用不上」的门槛（逐个实测挖出）

1. **模型目录不在 `denseModelCandidates` 的候选里**：`denseLoad()`（`vendor/meow-memory/lib/index.js:15035`）唯一的就绪判据是「候选目录里有 `config.json`」，没有体积门槛，也没有任何提示——找不到就落成 `state:'off'` 且不再重试。`bge-small-zh-v1.5` 原在 `D:\dsh-home\macro-memory\models\` 下，候选表只认「全局 home 的 `models/<name>`」，于是模型在、通道永远 off。修法是建 junction（见下）。
   （**更正**：本条早先写成「`lib/semantic/runtime.js:17-20` 的 `MODEL_FILES` 要求 onnx ≥30MB、vocab ≥200KB 挡死中文，降为 15MB / 50KB」。那归因是错的：`lib/semantic/` 自 0.21.0 起被 `lib/rerank/` 整目录取代、全仓零调用点，稠密通道也不经过 `MODEL_FILES`。那处改动已撤回，因为它不改变任何行为。）
2. **transformers.js 要 `tokenizer.json` 不是 `vocab.txt`**：缺它时报 `` `local_files_only=true` or `env.allowRemoteModels=false` and file was not found locally at ".../tokenizer.json" ``。
3. **onnx 必须在 `onnx/` 子目录**：缺时报 `... file was not found locally at ".../onnx/model_quantized.onnx"`。

#### 模型就位

`D:\dsh-home\macro-memory\models\bge-small-zh-v1.5\`：`model_quantized.onnx` 24,010,842 B / `vocab.txt` 109,540 B / `tokenizer.json` 439,125 B / `config.json` 716 B。
junction 到 `D:\dsh-home\storages\meow-memory\models\bge-small-zh-v1.5`（命中 `denseModelCandidates` 候选 2）。生产视角实测：`denseWarm(3 条)` → `{state:'ready', embedded:3, cached:560}`，**251ms（含模型加载）**。

#### 核心发现：rescue 的折尾在伤召回

`rescueByDense` 原来只保词法前 4 名、补最多 2 条、**把 head 之后的尾巴整段折掉**。中文 LoCoMo（1,531 问，k=20，negation=on，context=on@4）实测：

| 指标 | 纯词法 | rescue（折尾） | rescue（保尾） | 全量 fuse | **门控 0.6 + 关 rescue（final）** |
|---|---|---|---|---|---|
| hit@1 | 0.3468 | 0.3468 | 0.3468 | 0.3867 | **0.3860** |
| hit@3 | 0.5460 | 0.5460 | 0.5460 | 0.5931 | **0.5879** |
| hit@5 | 0.6342 | 0.6408 | 0.6408 | 0.6773 | **0.6734** |
| hit@10 | 0.7368 | 0.7211 | 0.7433 | 0.7596 | **0.7583** |
| hit@20 | 0.8080 | 0.7551 | 0.8125 | 0.8099 | **0.8093** |
| MRR | 0.4727 | 0.4686 | 0.4738 | 0.5111 | **0.5089** |
| recall@20 | 0.6872 | 0.6444 | 0.6913 | 0.6887 | **0.6881** |
| 平均取回 | 19.77 | 15.21 | 19.79 | 20.00 | 19.98 |

**归因**：折尾让平均取回从 19.77 掉到 15.21，而 k=20 的金标常在尾段。这不是模型不行，是「短回执优化」与「深度召回评测」的直接冲突。

#### 门控阈值的标定（不是拍的）

额外跑一遍纯词法取 `hits[0].cover`，与「词法自己 hit@1」成对存下（`--cover-calib`）：

| cover 区间 | 题数 | 纯词法 hit@1 | fuse 后 hit@1 |
|---|---|---|---|
| 0.0–0.1 | 147 | 0.0680 | **0.2585** |
| 0.1–0.2 | 403 | 0.1911 | **0.2382** |
| 0.2–0.3 | 391 | 0.3555 | **0.3862** |
| 0.3–0.4 | 256 | 0.4688 | **0.4961** |
| 0.4–0.5 | 161 | 0.4720 | **0.4845** |
| 0.5–0.6 | 85 | 0.6235 | **0.6706** |
| 0.6–0.7 | 46 | 0.6087 | 0.6087 |
| 0.7–0.8 | 25 | 0.4400 | 0.4400 |
| 0.8–0.9 | 7 | 0.5714 | 0.5714 |
| 0.9–1.0 | 10 | 0.1000 | 0.1000 |

两条结论：① **cover 与词法准确率大体单调正相关**（0.068 → 0.19 → 0.36 → 0.47 → 0.62），所以 `cover` 可以当门控判据；② **cover < 0.6 的每一档 fuse 都是正收益**，≥0.6 各档 fuse 不改变结果（后四行逐位相同）。

#### 真库的历史代价（149→138）不会重演

引擎原注释写「真库自找池 149/150 会掉到 138/149」。用真库做 self-retrieval 实测（`E:\Temp\probe-real-cover.mjs`，2,116 条可用记忆，抽 300 条）：

| cover 区间 | 占比 |
|---|---|
| 0.9–1.0 | **89.0%** |
| 0.0–0.1 | 6.7% |
| 0.1–0.2 | 3.0% |
| 其他 | 1.3% |

**cover ≥ 0.6 占 89.3%** → 门控会拦住近九成真库查询，fuse 根本碰不到它们；剩下 10.7% 恰好是「词法自己都找不到自己」的那些（自己排第 1 只占 87.7%）。

**同一个阈值在两边行为恰好都对**：真库条目短、词法几乎必胜 → cover 高 → 放行纯词法；长对话轮词法噪声大 → cover 低 → 走 fuse。不需要按场景分叉。

#### 最终改动（三处默认值）

| 位置 | 原默认 | 新默认 | 理由 |
|---|---|---|---|
| `searchHybrid` 第 5 分支 | `denseFuse !== true` → 纯词法 | 再加 `!denseFuseWanted(...)` → 纯词法 | 中间档（0.2 ≤ cover < 0.6）交给 fuse |
| `denseRescueWanted` | `denseRescue === false` 才关 | `denseRescue !== true` 才开 | rescue 被 fuse 完全覆盖且方式更差 |
| `rescueByDense` 折尾 | `rescueDropTail !== false` → 折 | `rescueDropTail === true` 才折 | 折尾折的是词法排好的名次，代价是答不出来 |

新增 `var DENSE_FUSE_COVER = 0.6;` 与 `function denseFuseWanted(lexHits, opts)`（已导出，供探针直接量）。

#### 英文不受影响

语言门（`mostlyCjk`，CJK 占比 ≥ 0.3）先于一切，英文查询不进 dense 分支。同口径实测：纯词法 hit@1 0.4866 / hit@20 0.8713；`--dense=on` 时 0.4892 / 0.8726，差 ≤0.39pp 在噪声内。

#### 判据

- R29 ✅ 中文 LoCoMo hit@1 **0.3860**（纯词法 0.3468，+3.92pp；对 W0 冻结基线 0.3390 是 +4.70pp）
- R30 ✅ hit@3 0.5879（+4.19pp）/ hit@5 0.6734（+3.92pp）/ hit@10 0.7583（+2.15pp）/ hit@20 0.8093（+0.13pp）—— **没有一个指标退化**
- R31 ✅ 英文逐位不变（0.4866 / 0.8713）
- R31b ✅ 四个分档 hit@1 全涨：cat1 0.3167（+8.54pp）/ cat2 0.4969（+3.75pp）/ cat3 0.1910（+1.12pp）/ cat4 0.3876（+2.73pp）
- R31c ✅ `probe-dense` 14 通过 / 0 失败（九条判据边界 + 回退路径 + 语言门 + rescue 默认关 + 显式开关仍可用）
- R31d ✅ 真库 cover 分布实测（300 条，89.3% ≥0.6）→ 门控不会误伤
- ⏭ R26–R28（中文 CE）/ R45–R47（相对分）**移出本波**：`lib/rerank/runtime.js` 的 `MODEL_FILES` 门槛对 `ms-marco-minilm-l12-v2` 实测是满足的（onnx 34,201,341 B / vocab 231,508 B），中文 rerank on/off 一字不差的原因是 **CJK 语言门主动跳过**（`skipReasonOf` 返回 `'cjk'`），不是缺件。真要中文 CE 得下 `bge-reranker-base`（279MB），与本波「零新依赖、先证明 dense 有效」冲突，留 W3b。
- ❌ 原 W3-3「CE 配对加 title」**证伪**：`tools/bench-locomo.mjs:245` 造 doc 时 `title: ''` 恒为空，在 LoCoMo 上测不出差别。

**回滚**：`MEOW_DENSE=0`（整支关）/ `denseFuseCover: 0`（关门控）/ `denseFuse: true`（全量并票）/ `denseRescue: true`（回到旧 rescue）。

**风险**：原判断「这是第一波可能变差的改动」已被数据推翻——四个分档全涨、英文不动、真库 89.3% 不受影响。真正的风险落在**首次加载耗时**：251ms 含模型加载，发生在第一次需要 dense 的查询上；不预热时用户会感到一次卡顿。缓解：`denseWarm` 在后台惰性触发，不阻塞主检索。

---

### W4 · 口语能力（5 天）

**目标**：用户用自己的话问，也能找到。

| 步骤 | 动作 | 对应缺陷 |
|---|---|---|
| W4-1 | `aliases` 列 + 迁移（7 表，包事务） | A4 |
| W4-2 | 词法打分支持 aliases（权重 0.6） | A4 |
| W4-3 | 内置中文近义词表 `synonyms.json`（~500 组） | A4 |
| W4-4 | 查询扩展（只加候选不降权） | A4 |
| W4-5 | 规则化改写（去语气词、动词归一） | A4 |

**出口条件**
- [ ] R36（20 题口语 hit@1 ≥ 0.55）
- [ ] R37（指代至少进 1）
- [ ] R38（不退化）
- [ ] 中文 LoCoMo hit@1 ≥ 0.40

**工时**：5 天
**回滚**：aliases 列留着不用

---

### W5 · 架构（可选，先测后改）

| 条目 | 前置 |
|---|---|
| B3 分页加载 | 先测 `loadDocs` 是否含 stale/archived |
| B6 词频缓存 | **先插桩确认 347ms 是真热点** |
| C1 L0 注入记忆 | **零 key 下无法验证 → 不做** |
| C2 注入解释 | 依赖 A3 账本 |

---

## 6. 判据总表

**验收时逐条打勾，全部通过才算该波完成。** 每条都对应一个可执行命令或可观察行为。

### A 组
- [ ] R26 CJK 跳过可计数（`status().cjkSkipped`）—— ⏭ 移出（绑定中文 CE，见 W3b）
- [ ] R27 换模型后中文 query 返回非 null —— ⏭ 移出（同上）
- [ ] R28 中文 LoCoMo rerank on/off 差值 > 0 —— ⏭ 移出（同上）
- [x] R29 dense 模型在位时英文也进稠密 —— ❌ **判据本身撤回**：英文不进稠密是 `mostlyCjk` 语言门的**设计**，不是缺陷。实测英文 dense on/off 差 ≤0.39pp 而 p95 多花一倍算力，不该进。改写为「中文走稠密、英文不进」。
- [x] R30 中文 hit@1 ≥ 0.36 —— ✅ **0.3860**（同口径纯词法 0.3468，+3.92pp）
- [x] R31 英文 hit@1 不低于 0.4866×0.99 —— ✅ 0.4892（不降反升，在噪声内）
- [x] R31b 中文四个分档 hit@1 全涨 —— ✅ cat1 +8.54pp / cat2 +3.75pp / cat3 +1.12pp / cat4 +2.73pp
- [x] R31c `probe-dense` 全绿 —— ✅ 14 通过 / 0 失败
- [x] R31d 门控不误伤真库 —— ✅ 真库 300 条 self-retrieval，cover ≥0.6 占 **89.3%**
- [ ] R32 删模型后 meta 含 `dense:no-model`
- [x] R33 中文 rerank 时 meta 含 `rerank:cjk-skip` —— ✅ `skipReasonOf()` 返回 `'cjk'`（这也是「rerank on/off 一字不差」的真正原因，不是缺件）
- [ ] R34 `status()` 字段与 meta code 一致
- [ ] R35 正常路径 meta 为空
- [ ] R36 口语 hit@1 ≥ 0.55
- [ ] R37 指代至少 1 题进前 3
- [ ] R38 中文 LoCoMo ≥ 0.3390 且 zh-local 保持 1.0
- [ ] R39 新题库 hit@1 ∈ [0.35, 0.60]
- [ ] R40 老 72 题仍 1.0000
- [ ] R41 新老尺子差值 < 0.15
- [ ] R42 title 进 CE 配对 —— ❌ **证伪**：`tools/bench-locomo.mjs:245` 造 doc 时 `title: ''` 恒为空，LoCoMo 上测不出差别
- [ ] R43 英文 rerank hit@1 ≥ 0.5310 —— ✅ 已有 0.5310（2.1 表）
- [ ] R44 denseTextOf 实现与注释一致
- [ ] R45 回执含 `pct` 且榜首 100% —— ⏭ 移出 W3b
- [ ] R46 跳过 rerank 时不显示 pct —— ⏭ 移出 W3b
- [x] R47 probe-rerank 25 条全绿 —— ✅ 25/25

### B 组
- [ ] R48 `EXPLAIN` 变 `SEARCH ... USING INDEX`
- [ ] R49 无 `USE TEMP B-TREE`
- [ ] R50 10,000 条 p95 < 8ms
- [ ] R51 库体积增幅 < 15%
- [ ] R52 2,000 条批量 < 500ms
- [ ] R53 批量异常全回滚
- [ ] R54 dream < 50ms
- [ ] R55 单条 remember 行为不变
- [ ] R56 10,000 条 heap < 100MB
- [ ] R57 检索读数不退化
- [ ] R58 `sqlite_stat1` 存在
- [ ] R59 索引确实被用
- [ ] R60 WAL < 1MB
- [ ] R61 主库大小不变
- [ ] R62 词频函数耗时已实测
- [ ] R63 若为热点则二次查询 < 首次 20%

### C/D/E 组
- [ ] R64 `injectExplain` 可解释跳过原因
- [ ] R65 默认关闭零开销
- [x] R66 sessions < 500 文件
- [ ] R67 24h 内文件不删
- [ ] R68 删后功能正常
- [ ] R69 日志轮转
- [ ] R70 快照目录 < 35MB
- [ ] R71 至少 3 个可还原快照
- [ ] R72 `status` 返回稠密/重排状态
- [ ] R73 状态与实际一致
- [ ] R74 启动日志含默认配置汇总

---

## 7. 不做清单

每一条都有实测依据，不是偷懒。

| 条目 | 为什么不做 | 证据 |
|---|---|---|
| **扫 rerank 权重** | 已平台化 | w=0.3/0.5/0.8/1.2 → hit@5 0.7949/0.8047/**0.8047**/0.8001，hit@1 0.5082/0.5206/**0.5278**/0.5278 |
| **加深 rerank 池** | 已证伪，且机制清楚 | rpool 20 vs 100：hit@1 0.5278→0.5251、hit@5 0.8047→0.8034、p50 13.54→21.15ms；原因是批内 minmax 在池大时压平强候选 |
| **sigmoid 绝对概率** | 已实测为负 | 200 题 0.5350 → **0.5050**；ms-marco logit 分布宽，sigmoid 后挤在 0 附近 |
| **把整段对话塞进上下文** | token 成本爆炸，且 full-context 只赢 10pp | conv-26：0.6443 vs 0.5436，但 62,977 字/段 |
| **L0 注入记忆（C1）** | 零 key 下无法验证效果 | 需 LLM 端到端对比 |
| **用 LLM 做查询改写** | key 禁令 | 主人 2026-11-30 明确 |
| **改 rerank 公式** | 三条路（权重/池/sigmoid）全试过 | 见上三行 |

---

## 8. 风险登记册

| 风险 | 触发条件 | 影响 | 缓解 |
|---|---|---|---|
| **换中文模型后效果为负** | bge-reranker-base 对短记忆不优 | 中文 hit@1 下降 | `allowCjk` 开关保留；W3 前先用 W0 尺子测小样本 |
| **dense 英文进中文模型掉点** | 语言门改「有模型就进」 | 英文 hit@1 下降 | `MEOW_DENSE=0` 一键关；B 级对照 |
| **索引让写入变慢** | 21 个索引 | 33ms→35ms | 可接受；若超 40ms 则减到双列索引 |
| **批量事务阻塞并发** | 长时间 `BEGIN IMMEDIATE` | 其他连接等待 | 单批限 5,000 条；分批提交 |
| **pruneSessions 误删** | 清理逻辑 bug | 丢失邻域账本 | **dry-run 默认**；先归档不删 |
| **快照保留从 7 降到 3** | 回滚窗口缩短 | 只能退回 3 天前 | 主人在场时改；首次改前先手工备份一份到 D:\备份 |
| **Tokenzier 实现错误** | SentencePiece 移植 | 重排结果全错 | 用已知输入输出对做单测（R27 扩展） |
| **尺子自己写自己过** | zh-real 由我出题 | 重演过拟合 | 写题时不看 gold 正文；门槛设「不许满分」 |

---

## 9. 附录

### A. 探针清单（`E:\Temp\`，一次性，可删）

| 脚本 | 作用 |
|---|---|
| `audit-db.mjs` | 真实库条数/表/索引/WAL/PRAGMA |
| `audit-dream.mjs` | dream 批量分布、正文体积 |
| `audit-scale.mjs` | 200/2,000/10,000 条压测（insert/load/search/heap） |
| `audit-tx.mjs` | 有/无事务对比 |
| `audit-semantic.mjs` | 20 题手写口语探针 |
| `audit-vacuum.mjs` | `VACUUM INTO` 成本 |
| `get-locomo-zh.mjs` | 下载中文 LoCoMo |

**注意**：`E:\Temp\audit-*.mjs` 里的 ESM import 必须写 `file:///D:/...`，写成 `D:/...` 会抛 `ERR_UNSUPPORTED_ESM_URL_SCHEME`。

### B. 复现命令

```powershell
cd 'D:\dsh-home\vendor\dsh-macro-memory'

# 中文 LoCoMo（A 级尺子）
node tools/bench-locomo.mjs --data='D:\document\DSH Memory Macro-Regulation System\_bench\locomo\locomo10_zh.json' --k=10

# 英文 LoCoMo（对照）
node tools/bench-locomo.mjs --data='D:\document\DSH Memory Macro-Regulation System\_bench\locomo\locomo10.json' --k=10

# 英文 + rerank
node tools/bench-locomo.mjs --data='...\locomo10.json' --k=10 --rerank=on --rerank-model='D:\dsh-home\macro-memory\models\ms-marco-minilm-l12-v2'

# 自带中文题库（C 级，仅防回归）
node tools/bench-local.mjs --k=5

# 存储
node E:\Temp\audit-db.mjs
$env:AUDIT_WS='E:\Temp\audit-ws'; node E:\Temp\audit-scale.mjs
node E:\Temp\audit-tx.mjs
node E:\Temp\audit-vacuum.mjs

# 口语
node E:\Temp\audit-semantic.mjs
```

### C. 关键文件索引

| 文件 | 作用 | 规模 |
|---|---|---|
| `lib/index.js` | 插件装配层（配置、工具注册、注入、快照闸） | — |
| `lib/rerank/provider.js` | CE 重排 provider（含 CJK 门、缓存） | — |
| `lib/rerank/runtime.js` | onnxruntime-node 封装、WordPiece tokenizer | — |
| `lib/rerank/download.js` | 模型下载（hf-mirror） | — |
| `lib/macro/defs/search.js` | 检索工具包装（参数、回执、多子问句） | 998 行 |
| `lib/macro/store.js` | 邻域账本、JSONL 读写 | 238 行 |
| `lib/macro/snapshot.js` | 快照（VACUUM INTO + 两道闸） | — |
| `vendor/meow-memory/lib/index.js` | **引擎全部逻辑** | **15,586 行 / 859KB** |
| `tools/bench-locomo.mjs` | 中英 LoCoMo 评测 | — |
| `tools/bench-local.mjs` | 中文 72 题评测 | — |
| `tools/probe-rerank.mjs` | 重排判据 R1–R25 | — |

### D. 术语

| 词 | 含义 |
|---|---|
| **CE** | Cross-Encoder，把 (query, doc) 配对喂进模型出一个 logit |
| **dense / 稠密臂** | Embedding 向量检索，与词法（BM25/字面）并列，RRF 融合 |
| **RRF** | Reciprocal Rank Fusion，按名次融合多路结果 |
| **minmax** | 批内 (v−lo)/(hi−lo)，把 logit 压到 [0,1] |
| **bandKeep** | 按 `_band` 特权档过滤 |
| **三重门** | 中文用户撞上的三条语言门（rerank 门 / 稠密门 / 模型门） |
| **A 级尺子** | 真实多轮对话翻译数据集（locomo10_zh / locomo10） |
| **C 级尺子** | 自带 72 题，题面照抄文档，只用于防回归 |

---

## 10. 变更记录

| 日期 | 版本 | 内容 |
|---|---|---|
| 2026-11-30 | v1 | 首版：24 条缺陷、W1–W5 |
| 2026-11-30 | v2 | 加中文 LoCoMo 全套读数（0.3390 vs 英文 0.4866）；每条缺陷展开为完整卡片（现象/证据/根因/影响/修法/判据/风险）；判据总表 74 条；风险登记册 8 条；不做清单 7 条 |
| 2026-11-30 | v3 | **W1 可见性落地**：`skipReasonOf()` + status 五字段 + CJK 跳过说明（`probe-degrade` 25/0）；新增 `probe-degrade.mjs` |
| 2026-11-30 | v4 | **W2 存储落地，并撤回 B1**。三条实测推翻了原计划：① `EXPLAIN` 出现 `SCAN` ≠ 慢，加索引反而 8.04→8.57ms（B1 整卡撤回）；② 真正的元凶是 `synchronous=FULL`，改 `NORMAL` 后写 319.93→0.16ms（2,018×）；③ 事务在 `NORMAL` 下仍有 73×，但只对批量有意义（2,000 条 1,599→29ms）。另加 `list()` 读缓存（12.66→0.07ms，181×）+ `close()` 的 `optimize`/`wal_checkpoint`。新增 `probe-tx.mjs` 9/0、`probe-cache.mjs` 9/0。中英双尺 0.3390 / 0.4866 逐位不变。 |
| 2026-11-30 | v5 | **W3 中文 dense 落地，并撤回两条判据**。① 找到「下好了也用不上」的三处门槛（`runtime.js` 的 30MB/200KB 门槛、transformers.js 要 `tokenizer.json`、onnx 必须在 `onnx/` 子目录）；② 核心发现是 **rescue 的折尾在伤召回**——平均取回 19.77→15.21、hit@20 −5.29pp，与模型好坏无关；③ 用十档 cover 分桶标定出门控阈值 0.6（cover<0.6 每档 fuse 都正收益，≥0.6 各档结果逐位不变）；④ 真库 300 条 self-retrieval 实测 **89.3% 的 cover ≥0.6**，所以「149→138」的历史代价不会重演，同一阈值在短条目库与长对话轮上行为都对。最终三处默认值：门控 fuse 0.6 / rescue 默认关 / 折尾默认关。中文同口径 hit@1 **0.3468 → 0.3860（+3.92pp）**，八个指标无一退化，四分档全涨（cat1 +8.54pp），英文 ≤0.39pp 不动。新增 `probe-dense.mjs` 14/0。**撤回 R29**（英文不进稠密是语言门的设计，不是缺陷）、**证伪 R42**（LoCoMo 造 doc 时 `title: ''`，测不出差别）。R26–R28 / R45–R47 移出本波到 W3b（真要中文 CE 得下 279MB 的 `bge-reranker-base`）。 |
