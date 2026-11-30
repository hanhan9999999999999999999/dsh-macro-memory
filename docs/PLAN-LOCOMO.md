# PLAN-LOCOMO — 用 LoCoMo 量我们的记忆系统：怎么测、测什么、哪些数不能混引

- 状态：**方案（只调研，未跑正式评测）**
- 日期：2026-11-27
- 数据集指纹：`locomo10.json` 2,805,274 B / sha256 前 12 位 `79fa87e90f04`
- 依据来源：`snap-research/LoCoMo`（main 分支）源码逐条读 + 本机脚本实测。论文 = ACL 2024 / arXiv **2402.17753**《Evaluating Very Long-Term Conversational Memory of LLM Agents》。
- 本文件里的**每一个数字都是我在这台机器上算出来的**（脚本见 §9），不是抄 README，也不是抄记忆里的旧读数。

---

## 0. 一句话结论

LoCoMo 能给我们三样东西，但**只有第一样现在就能用**：

| 用途 | 现在能不能用 | 说明 |
|---|---|---|
| ① 英文长跨度**检索**量尺（无 LLM、零网络、25s） | ✅ 已经在用 | `tools/bench-locomo.mjs`，读数见 §3 |
| ② 官方 **QA 端到端**（检索 → 回答 → 官方 token-F1） | ⚠️ 能跑但绝对值很差，只能做**同尺横向对比** | 官方 F1 对「证据是长对话、答案是短词」这种形态极不友好，满分天花板实测只有 **0.134**（§5） |
| ③ event summarization / multimodal dialog generation | ❌ 官方**没有评测脚本**（README 写 Coming soon），只有数据 + prompt 样例 | 要测就得自己写 scorer，写出来的就不是官方口径了 |

所以本方案的主张是：**把 LoCoMo 当「检索量尺 + 失败模式探测器」用，不当「准确率广告」用**。凡是引用 LoCoMo 分数的地方，必须写清是 §3 的纯检索，还是 §5 的端到端，两套数不许比大小。

---

## 1. LoCoMo 到底是什么（三条任务）

README 定义三条任务：

1. **Question Answering**（有官方评测代码）：给整段对话 / 或检索上下文，回答问题。1,986 题 5 个类别（见 §2.2）。
2. **Event Summarization**：按 session、按说话人，把这段时间内「他/她做了什么」摘成事件列表 + 日期。金标就是数据里的 `event_summary`。
3. **Multimodal Dialog Generation**：生成带图片（发图 + 图片理解）的长对话。这一条是**造数据**的任务，跟「测记忆系统」关系最小。

**对我们有用的只有第 1 条**，第 2 条只能自建 scorer（金标有限，见 §4.3）。

---

## 2. 数据集实测形状（我跑出来的，不是估的）

### 2.1 规模

| 项 | 实测值 |
|---|---|
| 对话数 | **10** 段（`conv-26/30/41/42/43/44/47/48/49/50`） |
| session 数 | **288**（每段 19–32，p50 = 29） |
| 对话轮 | **5,882** 轮 |
| 总字符 | **726,756**（≈ 191,913 token，按 ÷4 估） |
| 单段 token（÷4 估） | 11,404 – 23,510，**p50 = 20,470** |
| 塞进 16k 上下文的比例 | **2 / 10 段** |
| 每 session 轮数 | 10 – 47，p50 = 20 |
| 带图轮 | **1,226 / 5,882 = 20.8%**（`img_url` + `blip_caption`，图片本体不发布，只有 BLIP 生成的文字描述） |
| QA 总数 | **1,986**，带 evidence 的 1,982 |

→ **第一层结论**：整段对话塞不进上下文（8/10 段会截断），LoCoMo 天生是「检索/记忆系统」题，不是「长上下文」题。这也是我们该测它的理由。

### 2.2 QA 分类（官方 `category` 字段）

| cat | 名字 | 题数 | 官方判分方式 |
|---|---|---|---|
| 1 | multi-hop | **282** | 答案按逗号拆子答案，`mean over gold of max over preds` 的 token-F1（答一半给一半分） |
| 2 | temporal | **321** | 单答案 token-F1 |
| 3 | open-domain | **96** | 单答案 token-F1（代码里会先 `answer.split(';')[0]`） |
| 4 | single-hop | **841** | 单答案 token-F1 |
| 5 | adversarial | **446** | 二值：输出含 `no information available` / `not mentioned` 得 1，否则 0 |
| — | 合计 | **1,986** | 剔 cat5 后 **1,540** 题进 F1 |

其它实测特征：

- 问题平均 **10.2** 词（p50 10 / p90 14 / max 25）；答案平均 **3.8** 词（p50 3 / max 57）。
- cat1 答案含逗号（多子答案）的：**169 / 282 = 60%**——这就是「答一半给一半分」的由来。
- cat2 答案含年月日字面：**255 / 321**；含相对时间词（morning / week / year…）：113 题。cat2 答案均 3.3 词、p50 = 3。
- **证据跨 session 的题：329 / 1,532 = 21.5%**。
- cat1 证据跳数分布：2 跳 134 / 3 跳 57 / 4 跳 45 / 5 跳 20 / 1 跳 5 / ≥6 跳 20 / 最多 19 跳。
- **证据在时间轴上的位置几乎均匀**（按「最早 evidence 的 session 序号 / 总会话数」分 11 档：99/304/223/176/188/210/151/154/191/174/108）——**越久远的信息也照问**，考的是全跨度留存，不是最近窗口。

### 2.3 数据脏点（写进代码，别靠正则直觉）

1. **`evidence` 格式脏**：约 6 种非规范写法，实测样例 `'D8:6; D9:17'`、`'D'`、`'D:11:26'`、`'D9:1 D4:4 D4:6'`、`'D22:1 D22:2 D9:10 D9:11'`。**只用 `^D(\d+):(\d+)$` 正则取**，直接 `split(':')` 会 `ValueError: invalid literal for int() with base 10: ''`。
2. **cat2 的 `answer` 有 int 类型**（不是字符串）。任何 `.split()` / `.lower()` 都要先 `str()`。我在 `oracle.py` 第一版就栽在这上面：`AttributeError: 'int' object has no attribute 'split'`。
3. **cat5 没有 `answer` 字段**，只有 `adversarial_answer`；446 题里**0 题**自带 `no information available` 字样（所以 cat5 的 1 分必须靠「模型自己说不知道」，没有白送的题）。
4. **9 题没有任何可解析 evidence**，做 recall 分母时要单独剔掉，否则分母含「永远不可能命中」的题。
5. 可解析 evidence 引用总数 **2,809** 条。

### 2.4 自带的派生层（可白用的三张库）

| 字段 | 形态 | 规模 |
|---|---|---|
| `observation` | `{session_N_observation: {speaker: [[观察句, dia_id], …]}}` | 每 session 观察，**带 dia_id** |
| `session_summary` | `{session_N_summary: 文本}` | 288 条，p50 614 字符 / max 1,423 / 合计 177,696 字符 |
| `event_summary` | `{events_session_N: {Speaker: [...], date: '8 May, 2023'}}` | 272 个 session，**669 条事件** |

→ 三张库直接对应官方 RAG 模式的三种检索粒度，不用我们自己做摘要就能跑「dialog / observation / summary」对照。

---

## 3. 我们现在已有的这条链（§3 = 能立刻引用的读数）

**`tools/bench-locomo.mjs`**：把原始对话轮直接当记忆条 `{id: dia_id, title:'', content:'Speaker: text', keywords:[], session}`，走 `Meow.search` 基础路径、`bandKeep:false`、`k=20`、剔 cat5。零 LLM 零网络，约 25s。

```powershell
cd 'D:\document\DSH Memory Macro-Regulation System'
node tools/bench-locomo.mjs --data='D:\document\DSH Memory Macro-Regulation System\_bench\locomo\locomo10.json'
```

2026-11-27 复跑（本次，数据指纹 `79fa87e90f04`）：

```
hit@1 0.3932  hit@5 0.6192  hit@10 0.6924  hit@20 0.7511  MRR 0.4958  recall@20 0.6322  平均取回 17.8  空回 0.0000
cat1 n=281 hit@1 0.2491 hit@20 0.7438
cat2 n=320 hit@1 0.5094 hit@20 0.7781
cat3 n=89  hit@1 0.1685 hit@20 0.4944
cat4 n=841 hit@1 0.4209 hit@20 0.7705
gold1 n=1122 hit@20 0.7567 recall@20 0.7567
gold2+ n=409 hit@20 0.7359 recall@20 0.2906
docs201-400 n=81 hit@20 0.7778 ；docs>400 n=1450 hit@20 0.7497
```

**这把尺子的三个已知短板**（引用时必须带，见 EVAL-CLAIMS §A2.2）：

1. **gold2+ 的 recall@20 只有 0.2906**——多证据题的「凑齐」能力弱，而 hit@20 看起来 0.7359 很好看。**单看 hit 会高估多跳能力**。
2. **cat3 open-domain 明显掉队**（hit@20 0.4944 vs 全场 0.7511）——推理型/开放题不是检索能救的。
3. **只有检索，没有回答**。top-20 命中 ≠ 答对。

### 3.1 尺子 v2（2026-11-27，脚本层加层，引擎零改动）

同一份数据、同一口径（`k=20`），**上面那一整块读数逐位不变**，另加九个维度：

| 维度 | 读数 | 怎么读 |
|---|---|---|
| 空位浪费率 | **0.1100** | 20 个位里 2.2 个白拿（cap / 去重 / 填充策略的体检数） |
| 首命中位置 | #1 **0.3932** / #2–5 **0.2260** / #6–19 **0.1319** / 未中 **0.2489** | 「命中了但排很后」的残废命中占 13.19%，比单看 MRR 更能看出排序质量 |
| k 曲线（同趟切片） | k=1 0.3932 · k=5 0.6192 · k=10 0.6924 · k=20 0.7511 | 到 20 位还在涨（+0.0587 / 后 10 位），说明**位还不够**而不是排序到底了 |
| 时间切片 | early(前1/3) **0.7268** / mid **0.7698** / late(后1/3) **0.7672** | **越久远的信息越吃亏**：最早那 1/3 比中段低 4.3 pt、比最尾低 4.0 pt |
| 跨 session | cross **0.7317** / single **0.7564**（recall 0.2753 vs 0.7295） | 跨 session 的题「命中至少一条」只低 2.5 pt，但**凑齐率掉到 1/3 以下**——真正断在合成，不在检索 |
| 跳数 | hops1 full **0.7567** / hops2 **0.3377** / hops3+ **0.0884** | 全命中率随跳数断崖：3 跳以上几乎不可能全凑齐 |
| gold2+ 全命中率 | **0.2274**（vs hit 0.7359） | 把「命中一条」和「全凑齐」分开后，多跳能力的真相露出来了 |
| cat5 空手率（独表） | **0.0000**，平均取回 18.1 / k=20 | 446 道 adversarial 题**一次都没空手**：库里根本没有答案，我们仍然硬塞 18 条。这是最刺眼的一条，且不参与任何 hit 聚合 |
| 恒失败清单 | **381 / 1,531 = 24.89%** | 与首命中「未中」0.2489 逐位对上，可导出成冻结清单做「救活了没有」的追踪 |
| 确定性 | `--repeat=2` → **两趟逐位相同** | 每次运行都重新读盘解析，证明的是「同输入同输出」，不是「同一批对象算两遍」 |

**381 道恒失败题里真正能怪谁**（`E:\Temp\locomo-eval\hard_analysis.py`）：

- **gold 字面就在证据行里的只有 129 题（33.9%）**——剩下的 66% 字面不在，本来就抽不出来；
- **问句与答案零实词重叠的有 320 题（84.0%）**——问「identity」、答「Transgender woman」，纯词面检索根本没有信号。

→ 这两条把「恒失败」拆成了两部分：**129 题是我们该救的（字面在、却没排进前 20）**，其余 252 题属于「词面尺子量不到」的范畴。**以后每次改动先看那 129 题救活了几道**，比看总分涨 0.002 有诊断力。

### 3.2 一个必须记住的口径坑：`k` ≠ `depth`

v2 第一版为了「一趟跑完 k 曲线」，把向引擎要的条数抬到 50，结果 `recall@20` 从 **0.6322 变 0.6783**、`平均取回` 从 **17.8 变 37.33**——引擎没变，是「交了 50 条，所以前 20 位里能凑到的证据更多」。

所以现在分成两个参数：

- **`--k`**：评测截止位（默认 20，历史读数全按这个口径）；
- **`--depth`**：向引擎要多少条（默认 = `k`；要曲线才显式 `--depth=50`）。

**任何跨版本对比都必须在 `depth` 相同的前提下比**。`--depth=50` 下的曲线（k=20 0.7511 → k=30 0.7792 → k=50 0.8080）只能当「还有多少没被捞到」的诊断，不能写进任何互比表。

### 3.3 引擎不按 `opts.k` 截断（量出来的一个引擎事实）

`Meow.search(q, docs, { k: 5, bandKeep: false })` 实测**返回 9.44 条**（k=5 那一跑：`平均取回 9.44`、`溢出 0.8882`），`k=20` 时返回 18.1 条——引擎交回的条数**不等于** `k`。所以：

- 尺子的 `hit@k` / `recall@k` **只按名次截断**（`rank < k` 才记命中），不能拿 `hits.length` 当 k 用；
- `--k=5` 那跑的 `waste` 显示 **0.0000** 是「没浪费」，不是「刚好」——真实状态写在 `overflow 0.8882`（交了 9.44 条，比要的 5 条多 88.8%）；
- 这个事实以前被 `平均取回 17.8 / k=20` 掩盖了（看起来像「没填满」），换成 `--k=5` 才露出来。**引用 `平均取回` 时必须同时说清当时的 `k`。**


---

## 4. 该怎么测（三档，成本从低到高）

### 档 A｜纯检索（现在就能跑，零成本）— 建议每次改动都跑

目的：**发现失败模式**，不做准确率广告。

要点：

1. 固定 `--k=20`、`bandKeep:false`。`bandKeep` 一旦用默认（按置信档收口），实测会出现 hit@5 ≡ hit@10 ≡ hit@20 的假象（INTERNAL.md 11167–11173 记录过）。
2. **两个数必须一起报**：`hit@20` 和 **`recall@20 on gold2+`**。只报前者等于把「凑齐」问题藏起来。
3. 必须额外报**按证据时间位置分档**的 hit（2.2 那条均匀分布的发现才有用武之地）：把「最早 evidence 在对话前 1/4 / 中段 / 后 1/4」分开算，才能回答「久远信息是不是被亏待」。
4. 输出要能落 JSON（`--json`）以便逐版横比。

建议再补两个衍生读数（**需写代码，本次未做**）：

- **k 曲线**：`k=5/10/20/50` 四点的 hit + recall，画「加预算还有没有用」。
- **答案浪费率**：`平均取回 17.8 / k=20` 说明 20 个位里有 2.2 个空位浪费——把它单列成指标，比总分更能反映 cap/去重策略好坏。

### 档 B｜端到端 QA（能跑，但要花 key，绝对值只能比不能引）

链路：**ingestion → search（出 top-k 上下文）→ LLM 回答 → 官方 `evaluation.py` 判分**。

已有的两条现成实现：

| 链 | 位置 | 特点 |
|---|---|---|
| OmniMemEval 协议链 | `E:\Temp\omni\OmniMemEval-main` + `E:\Temp\omni-eval\sidecar.mjs` + `score_locomo.py` | 重（ingestion ≈6m40s），但历史读数全，且能顺带跑别的数据集 |
| 官方 `task_eval/evaluate_qa.py` | 上游仓库，需 `--retriever dragon`、`--model gpt-3.5-turbo` | 官方口径，但我们没有 dragon retriever，要自己接 |

**本机硬约束**：没有 bash，`scripts/*.sh` 跑不了，必须直接调 python 模块；入口要 `$env:OMNIMEMEVAL_ENV_FILE='.env.macromem'`，否则 `utils/env.py` 直接 `sys.exit(1)`。

回答侧必须照抄官方的三个约束，否则数不可比：

- **prompt 用「short phrase + exact words from the context」**（`gpt_utils.py:26`），`temperature=0`，`num_tokens_request=32`。
- **cat2 改写问句**：`question + ' Use DATE of CONVERSATION to answer with an approximate date.'`。
- **cat5 给二选一**：把 `'Not mentioned in the conversation'` 和 `adversarial_answer` 随机排成 `(a)/(b)` 让模型选，再用 `get_cat_5_answer` 折回。**不给选项直接问，cat5 的 1 分就是白送**（模型默认会闭嘴说不知道），会让总数虚高。

### 档 C｜event summarization（要自己写 scorer，不建议现在做）

金标是 `event_summary`：272 session / **669 条事件**，平均每 session 2.5 条。官方无评测脚本。

要做得先定三件官方没定的事：

1. **对齐单位**：一条生成事件 ↔ 哪条金标事件？（没有 id，只能靠语义匹配）
2. **判分器**：BERTScore / 人工 / LLM-judge？（官方在 QA 里留了 `bert_score` 函数，可复用，但那是句级相似，不是事件级）
3. **漏报惩罚**：669 条金标 vs 我们生成的条数不一致时怎么算 P/R？

→ 结论：**在官方脚本出来前，这条只能做定性 demo**（贴几个 session 的生成结果给人看），不进任何数字表。

---

## 5. 为什么「官方 F1」的绝对数不能当准确率用（我算的两个天花板）

这是我这次调研最有价值的一段，也是决定「要不要花 key 跑档 B」的关键。

### 5.1 天花板一：把金标证据行**原文**当回答 → F1 **0.134**

（脚本 `E:\Temp\locomo-eval\oracle.py`，逻辑：取该题所有可解析 evidence 对应的对话轮全文拼起来，直接当 prediction 去跑官方 F1。）

| cat | F1 | n |
|---|---|---|
| 1 multi-hop | **0.074** | 282 |
| 2 temporal | **0.034** | 321 |
| 3 open-domain | **0.036** | 96 |
| 4 single-hop | **0.204** | 841 |
| **overall** | **0.134** | 1,540 |

即：**一个「完美检索器」把答案所在的原句一字不改地递上去，官方 F1 也只有 0.134**。原因有两层：

1. 证据行是长对话（几十词），答案是短词（p50 = 3 词）→ token-F1 的分母被证据全文撑大，精确率惨；
2. **multi-hop 的答案根本不在任何单条证据里**——要跨行合成。最极端的例子：`What activities does Melanie partake in?` → `pottery, camping, painting, swimming`，证据是 D5:4 / D9:1 / D1:12 / D1:18 **四个不同 session**。

### 5.2 天花板二：**理想句级抽取** → F1 **0.131**

（脚本 `E:\Temp\locomo-eval\peek12.py`，逻辑：只在证据行里找出**包含 gold 字面**的那一句，答这一句，其余答空。）

| cat | F1 |
|---|---|
| 1 | 0.046 |
| 2 | 0.019 |
| 3 | 0.010 |
| 4 | 0.215 |
| **overall** | **0.131** |

**跟 5.1 几乎一样（0.134 → 0.131）**。说明：把上下文压缩到「只含答案的那一句」**不会提高官方 F1**——因为 token-F1 的分母是「prediction 的词数」，答一长句和答一行全文一样亏。**官方指标本身奖励的是「输出短、且词面命中」，不是「找到对的信息」。**

### 5.3 由此得到的判据

1. **`gold 字面出现在证据行内` 的只有 519 / 1,540 = 33.7%**——三分之二的题，答案的字面压根不在证据原句里（要推断、要算、要聚合）。所以端到端 F1 的**理论上界大约就是 0.34**（假设抽取器完美且只答字面命中的题）。
2. 因此：**LoCoMo 官方 F1 低于 0.35 时，说明不了「我们的记忆差」**；它只适合做「同一把尺子前后比」。
3. 真要对外说「准确率」，得走 **LLM-judge**（OmniMemEval 那套 `score_locomo.py`），但那已经**不是官方口径**，必须标注「自写 scorer」，且不能跟公开榜 LoCoMo 数字并列。

---

## 6. 我们该接哪条链（决策建议）

| 场景 | 用哪条 | 理由 |
|---|---|---|
| 日常改动回归（每次 merge 前） | **档 A**（`tools/bench-locomo.mjs`） | 25s、零 key、可 `--json` 存档，能当场发现退化 |
| 发版前的横向对比表（对齐主人要求的「冻结语料只换引擎」） | **档 A 为主 + 档 B 一档（仅 overall + 4 类）** | 档 A 是硬检索证据，档 B 只作「回答端没崩」的旁证 |
| 对外宣传 / README 数字 | **只引档 A，且必须带 §3 的三条短板** | 档 B 的绝对值会被同行用官方脚本打脸（他们的天花板也是 0.134） |
| event summarization | **暂不接** | 没官方 scorer，做了也不是官方口径 |

---

## 7. 成本与坑

### 7.1 成本（**预测值 + 历史实测值，两者分开标注**）

- **档 A**：25s，零 token，零网络。
- **档 B**：历史实测（EVAL-CLAIMS §D，2026-11-20 那次）ingestion 7m42s / search 30s / answer ≈2m / judge ≈2m30s；三次 answer 合计 prompt **5.51M** + completion **0.15M** token，**约 ¥20**。→ **预测**：1,540 题 × top-20 上下文（平均 5,947 字符 ≈ 1,487 token）× 1 次 = **≈2.3M prompt token/轮**，按 deepseek-chat 现价一轮约 **¥3–8**（不含 judge）。这些都是**预算参考**，不是报价。
- **档 C**：无官方脚本，自建 scorer 若用 LLM-judge，≈1,540 次判分，与档 B 同量级。

### 7.2 已踩过的坑（全部来自实测记录）

1. **`bandKeep` 默认收口** → hit@5 ≡ hit@10 ≡ hit@20。必须显式 `bandKeep:false`。
2. **`--version` 是 store 名的一部分** → ingestion 与 search 不一致 = 问空库，且**空库不报错**（`avg_retrieved 0.0`、`status: success_empty`）。
3. **结果缓存按 version 复用** → 改评测逻辑后必须把 `results/.../tmp/` 移到 `tmp_stale_band/` 才会重算。
4. **`answer` 有 int**、**`evidence` 有脏格式**（§2.3）。
5. **本机没有 bash**，官方 `scripts/*.sh` 全部不可执行。
6. **GitHub 直连不通**（`Test-NetConnection github.com -Port 443` = False，代理端口全关），要拉东西走 `https://gh-proxy.com/<原始URL>`。
7. **数据集的 CJK 词形桥对纯英文结构上不生效**（EVAL-CLAIMS §A2.1）：`tokenize()` 对拉丁段只投整词、`buildCoocForms()` 里 `if (f === word) continue;` 使 `coocForms` 恒空 → `searchAdaptive` 走 `sameOrder` 短路。**所以在 LoCoMo 上看到的任何「没变化」都不能当成「桥接没价值」**，那条收益要去中文集（`tools/probe-adapt.mjs`）量。

---

## 8. 待决策项（等主人点头才动）

| # | 决策 | 选项 | 我的建议 |
|---|---|---|---|
| D1 | 要不要跑**档 B 端到端**？ | 跑 / 不跑 | 建议**先不跑**。§5 证明官方 F1 天花板 0.134，跑出来的一串 0.0x–0.1x 数字对外没法用，对内也只是「没崩」。真要跑就只为一条：**证明回答端接入后 cat5 不被白送、cat2 时间题不掉坑**。 |
| D2 | 端到端用哪套判分 | 官方 token-F1 / 自写 LLM-judge | 官方 token-F1 做「回归闸门」，LLM-judge 做「质量旁证」，两套数字**分表存**，绝不混引 |
| D3 | 是否新增「按证据时间位置分档」的读数 | 加 / 不加 | **加**。这是 LoCoMo 唯一别的尺子没有的东西，且代码改动小（在 `bench-locomo.mjs` 里多一层 groupBy） |
| D4 | 是否把档 A 挂进 `check-all` | 挂 / 手动 | **不挂**。25s 对 30 项断言闸门太重，保持 `tools/manual-tools.mjs` 手动账本 |
| D5 | event summarization 要不要做 | 做 / 不做 | **不做**，等官方 scorer |

---

## 9. 复现脚本清单（本节所有数字的出处）

| 脚本 | 干什么 | 关键提醒 |
|---|---|---|
| `tools/bench-locomo.mjs`（**仓库内**） | 档 A 全量检索读数 | `--data=<locomo10.json>`；`--k=20`；`--json` 存档 |
| `E:\Temp\locomo_evaluation.py` 等（上游源码副本） | 官方判分/提示词/cat5 折叠逻辑 | 与 `main` 分支一致，逐条读过 |
| `E:\Temp\locomo-eval\oracle.py` | §5.1 天花板一：证据原文当回答 | 先 `str()` 再碰字符串 |
| `E:\Temp\locomo-eval\peek12.py` | §5.2 天花板二：理想句级抽取 | 同上 |
| `E:\Temp\locomo-eval\peek3.py` | cat2 答案形态 / 证据跨 session 比例 | 同上 |
| `E:\Temp\locomo-eval\peek5.py` | session 数 / 每段 QA 数 / 摘要规模 / 图轮数 | 同上 |
| `E:\Temp\locomo-eval\peek10.py` | `event_summary` 事件总数（669） | 注意跳过 `date` 键 |

---

## 10. 引用纪律（写进 README / 汇报前的自查）

1. **`0.7511`（档 A，`tools/bench-locomo.mjs`，原始对话轮当记忆）与 `0.7546`（A2.1，ingestion + sidecar + `Meow.searchAdaptive`）不是一把尺子**，同句出现必须各自带口径，否则两个数都作废。档 B 的端到端 F1（§5）是第三种口径，与前两者都不可比。
2. 说「提升 N pt」必须附：题数、分母、前后两次数值、跑的是档 A 还是档 B。
3. 说「准确率」必须注明是**官方 token-F1** 还是**自写 scorer**；后者不许与公开榜并列。
4. **端到端 LLM 评测每跑一次都要主人点头**（EVAL-CLAIMS §D），本文件只是方案，未执行。
