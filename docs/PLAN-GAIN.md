# PLAN-GAIN · 从「注入了什么」到「注入有没有用」：增益读数、lesson 三段式与死路台账

- 状态：**方案（只写文档，代码一行未动）**
- 日期：2026-12-10
- 基线：`0.57.2` · 引擎 `vendor/meow-memory/lib/index.js`（18,135 行，**随包源码，可直接改**，该目录没有 `src/` 也没有 `build.mjs`）· 融合层 `lib/macro/`（55 个文件）· 客户端产物 `lib/client.js`（**生成物**，由根 `build.mjs` 拼）
- 上游依据：
  - MedicalRSI（arxiv `2611.26806`，代码 `REAL-Lab-NU/MedicalRSI`，HF `REAL-LAB-NU/MedicalRSI-MedAgentBench-Qwen3.5-9B`）
  - MiniMax《Harness 三层效率》· `mp.weixin.qq.com/s/ZBlZamW3VHxliclZAT2lVQ`
  - Addy Osmani《Your Ambition is your Agent's Bottleneck》· `mp.weixin.qq.com/s/15oEhTEMd21UWjviyejAog`
  - 原文与解析件落在 `.analysis/MedicalRSI/raw/`（`paper.txt` 133,633 字符、`wx1.txt`、`wx2.txt`、`gh-medicalrsi_coevolve.py`、`hf-memory_*.md`）
- 与既有计划的关系：**`PLAN-RECALL` 问「召回够不够」，本文问「注进去的那条到底有没有用」。** 两份不冲突：RECALL 修检索面（三重门、稠密），本文修注入面（增益、长度、死路），互不覆盖对方的判据。

**怎么读这份文档**：§1.3 是全部改动的证据底；§4 每条修复线都按「现状原文 → 改成什么 → 参数 → 能红的判据」写；§11 是逐文件落点清单，实施时只看那两页。数字与行号都会漂，**引用前先跑 §1.2 的取数命令**。

---

## §0 一句话

**我们已经有「注入了什么」的全套账（floor、字数、picks、出口统计），却没有一个数字回答「注入之后它有没有被用上」。** 补齐这件事不需要新概念——`read_count`、`picks`、`injectSeenAt` 三样都在库里；真正缺的是把「注入那一刻的读数」留成基线，以及随后两件纪律：lesson 写成分段可注入的形状，失败路线必须记「卡在哪条判据」。

---

## §1 证据

### 1.1 外来机制与读数（全部来自原文，可复核）

| 机制 | 它解决的问题 | 关键读数 | 对我们的含义 |
|---|---|---|---|
| 反事实增益 `R(H)=mean_case[u(ξ^H)−u(ξ^H0)]−λ(H)`，`u=0.5·outcome+0.5·process` | 证明「有这条记忆」比「没有」更好，而不是证明「有这个文件」 | 未见过 workflow 上 46.2% 失败转成功、0 成功转失败；GRPO 对照仅 20.0% / 反而 1.7% 倒退 | 增益必须相对基线（无记忆）比，不能只报绝对值 |
| 长度惩罚 `λ=min(0.1, 5e-4·max(0,n−1500))` | 长条目不再免费 | 首个 harness 写作 ~10k token、首跑 127k；摊到每个解出任务 20.8k vs 对照 40.4k | 长度要进**排序**，不能只做截断 |
| 替换阈值 `δ=0.03` + 温度 0 重放后确认 | 防噪声让记忆来回翻 | 前五轮 29% 的 harness 比不用更差，后五轮降到 16% | 记忆版本替换要有「必须明显更好」的门槛 |
| revision 从「当前版本的失败」写 | 迭代有起点，不从零重写 | 第一轮冻结的 harness 到后期会落后 | 改写要带上下文，不是重写 |
| case type 等权 | 稀有经验不被多数样本淹没 | 每类平均后再等权；样本 <15 不给奖励 | 指标要按类平均，不能只报总量 |
| Harness Tax | 同模型同任务，harness 决定成本 | 换 harness 成本最高差 **5.1×**；同分下 token 少 57.1% | 注入本身就是一种 harness，开销要单独记账 |
| 「加载但没用 = 负收益」 | 省的是上下文不是能力 | 复用盈亏平衡 `C/S`，用不够次数就是亏 | 一条从没被读的注入条目，每一次注入都是纯成本 |
| 压缩与按需检索不可拆 | 摘要不能替代入口 | 关掉检索，分数 0.65 掉回 0.47 | 压缩必须留 `memory_read` 的指路（我们已有 bodyNote） |
| 失败台账四要素 | 死路要能重跑 | 任务 / 当时 prompt / 提供上下文 / **没通过哪条检查项** | 死路条目没有「判据」这一项就不可复用 |

### 1.2 本机现状读数（2026-12-10 15:1x 一次快照，**会随写入变化**）

取数方式：注入头 `【宏记忆 · 现状】` 一行；或 `memory_admin(action="stats")`。分层条数、近 7 天更新数都以当次为准，本文数字只作量级参考。

| 事实 | 数值 / 行号 | 怎么复核 |
|---|---|---|
| 在用记忆 | 2,407 条（user 42 · project 36 · fact 356 · **lesson 1,578** · topic 364 · rules 31），近 7 天更新 498 条 | 本行即快照；`memory_admin(action="stats")` |
| lesson 占比 | 1,578 / 2,407 = **65.6%**（最容易腐烂的一层，也是最大的一层） | 同上，两个数相除 |
| 每轮最多注入几条 | `hitTopK` 默认 **2**（`index.js:8216` 的 `DEFAULT_OPTS`；名额被陪跑的讨论见 `:10194`） | `Select-String -Path vendor\meow-memory\lib\index.js -Pattern "hitTopK"` |
| 注入闸门 | `injectFloor 0.35`（`:1480`）· 问句打折 `0.6`（`:1483`）· 字面兜底不过闸（`:10103`）· 同话题只补增量（`:10153`）· 相对门槛 `0.2`（`:10203`） | 同上，按常量名搜 |
| 单条正文上限 | `injectBodyMax 240`（`:1486` / `:8198`），超了由 `squeezeBody` 截断（调用点 `:9833`） | 搜 `squeezeBody(` |
| 首轮快照配额 | 总 `6000`（`:8588`）、项目段 `2200`（`:8591`）、稳定段单条 `240`（`:8741`）、规则单条 `160`（`:8742`）；soul 400 / rest 按 6:4 分给 rules 与 user（`:8799-8803`） | 搜 `COMPILER_` |
| 已有账本 | 出口统计（`lib/macro/injectledger.js:412`）、中位字数（`:333`）、按条 `picks`（`:439-456`） | 搜 `出口：` |
| 已有计数器 | `hit_count`（命中，`index.js:958`）、`read_count`（真被读，`index.js:968`） | 搜 `bumpHit(` / `bumpRead(` |
| 轮次记忆 | `injectSeenAt`（id→轮次）与 `injectRound`，写在会话 seen 文件里（`index.js:10267-10279`），仅在 `reinjectTurns > 0` 时维护 | 搜 `injectSeenAt` |
| 体检分类 | 11 类：`dup/contain/stale/thin/oversize/unread/orphan/selfecho/unused/inflate/plainkw`（`lib/macro/defs/admin.js:195`） | 搜 `HYGIENE_KINDS` |
| 写入端纪律 | 只给「提示」不强制规则，理由有实测：强制规则会让记忆增益转负（`lib/macro/defs/remember.js:108-115`） | 搜 `CONSOLIDATE_LEVELS` |
| 版本留底 | `saveRevision`（`revisions.js:148`）/ `listRevisions`（`:189`）/ `revisionContent`（`:210`）；**已有**长度闸 `shrinkGuard`（`:135`，`update.js:132-133` 调用） | 搜 `shrinkGuard` |

**结论：账本在记「花了多少字」，没在记「这些字换回了什么」。** `hit_count` 与 `read_count` 的差（`unused` 类判的就是它，见 `index.js:966`）只是近似，且**没跟注入轮次挂钩**——一次注入之后第 3 轮被 read，和从没注入、用户自己搜到，今天分不开。

### 1.3 代码事实（逐条引原文，行号会漂，**引用前按片段搜**）

| # | 原文（截取） | 位置 | 含义 / 对方案的影响 |
|---|---|---|---|
| F1 | `UPDATE ${level} SET hit_count = hit_count + 1` | `index.js:958 bumpHit` | 注入时对「真渲染出来的那几条」调用（`:10259`），所以 **hit_count≈注入次数**，不是「被需要」 |
| F2 | `UPDATE ${level} SET read_count = read_count + 1` | `index.js:968 bumpRead` | 唯一调用点 `:12446`，在 `memory_read` 打开正文之后；注释写明「检索、注入、面板都不许冒充读」 |
| F3 | `picks: shown.map((h, i) => ({ id, level, chars, mode }))` | `index.js:10283` | 注入结果里带每条**实际进上下文的字数**，但**不带分数、不带 read_count** |
| F4 | `picks=${picksStr}`，`picksStr = ...slice(0, 8).map(p => \`${id8}:${p.chars}:${p.mode}\`)` | `index.js:16318`、`:16323` | 日志按条流水的格式是**三段**、**最多 8 条**；加字段必须让解析端容忍 3 段与 4 段并存 |
| F5 | `const shown = kept.slice(0, rendered.modes.length)` / `for (const h of shown) db.bumpHit(...)` | `index.js:10256-10259` | 「被预算挤掉」的条目不写 seen、不加 hit_count（注释 `:10253-10255`）——**账是诚实的，这部分不用改** |
| F6 | `markInjected` + `injectSeenAt[String(h.id)] = nextRound` | `index.js:10258`、`:10272` | 「这条在第几轮被注入」**已经有账**，η 的窗口可以按轮算而不是按小时猜 |
| F7 | `if (!(cap > 0) && !(bodyMax > 0)) { ...逐位旧拼法... }` | `index.js:9696` | 渲染器有一条「两个上限都关」的整段旧路径，**P0-2 的开关必须挂在这条分支之后的逐条拼装里**，否则改不到 |
| F8 | `const sq = squeezeBody(left.content, per, qTerms)` | `index.js:9833` | 逐条取正文的**唯一**位置，P0-2 就在这里把 `left.content` 换成「按段裁过的正文」 |
| F9 | `below = lexical.filter(h => h.score < effFloor)`，随后 `kept = lexical 减 below` | `index.js:10138-10142` | floor 闸**只做一次比较**（注释 `:10136-10137` 明确要求），长度惩罚不许碰这一处 |
| F10 | margin 闸在 `:10205-10218`，渲染在 `:10225` | `index.js:10205-10225` | P1-1 的插入点是 **`:10218` 的 `}` 之后、`:10222 pushCapped` 之前**；放在 margin 之前会改变「第一名」判定 |
| F11 | `export function shrinkGuard(before, after, allowShrink = false)` 返回 `{ok, why}` | `lib/macro/revisions.js:135`；调用 `lib/macro/defs/update.js:132-133` | 已经有一道**长度**闸：短三成且无 `allowShrink` 就拒写。P1-2 应做成它的**兄弟闸**，复用 `{ok, why}` 形状与回执口径 |
| F12 | 融合层全局搜索 `jaccard|tokenize|wordSet` **无命中** | `lib/macro/**` | 融合层没有通用文本相似度工具；P1-2 若引入「词面重合」判定就是**第二把尺子**（教训 0mwmqhtai），所以默认方案不引入 |
| F13 | `HYGIENE_KINDS = ['dup',...,'plainkw']`；`lib/index.js` 里另有同名单（`vendor/dsh-memory-nebula/lib/index.js:598`） | `admin.js:195`、nebula `:598` | 加一类要改**两处枚举**，否则星图收到不认识的 kind 会静默返回空（注释 `admin.js:190-193` 讲的就是这个坑） |
| F14 | 体检实现在 nebula：`const items = { dup, contain, mirror, oversize, stale, unread, thin, orphan, selfecho, unused, inflate, plainkw }`（`:2069`）、总数（`:2080`）、面板顺序与最小条数 `HORDER/HMIN`（`lib/web/app.js:1057-1058`） | `vendor/dsh-memory-nebula/lib/host/graph.js` | P0-3 实际要改 **4 个文件**（融合层枚举+提示、graph 计算、nebula 枚举、面板顺序） |
| F15 | `hygieneRulerNote` 只在 `kind==='dup'` 时追加口径说明 | `admin.js:212-219` | 新类若也要口径说明，得单独判断，不能指望这条 |

---

## §2 机理：为什么「有注入」不等于「有增益」

### 2.1 支出在注入那一刻结清，收益在之后几轮才可能发生

注入是纯支出：这一轮的 `textLen` 进历史，之后每一轮模型都要为它付输入 token。我们所有闸门都在**支出侧**判断（分数够不够、字数超没超、这轮是不是同话题、比第一名差多远），没有一个闸门在**收益侧**判断。收益只可能发生在之后：模型看完这条，少走一步、少问一句、少犯一次错——而这三件事今天都没有账。

### 2.2 两个可在库里直接看见的后果

1. **长条目的期望收益是负的**。`injectBodyMax 240` 是「按上限截断」不是「按价值排序」：一条 800 字 lesson 与一条 120 字 fact 在闸门里等价，在上下文里前者占 6.7 倍。MedicalRSI 用 λ 把这笔账显式化；我们免费。
2. **1,578 条 lesson 里必然混着有害条目**。论文的 29% 不是医学特有的——任何「一次写完、长期注入」的记忆都带负期望。我们没有机制**发现**它，`hygiene` 只扫形态（重复、超重、没人读），扫不到「注入了但把模型带偏」。

### 2.3 为什么 `hit_count` 不能当「有用」

三个反例，全部来自 F1/F5 的代码事实：

- **注入即 `bumpHit`**（F1）：`hit_count` 涨只能证明「这条被排进了上下文」，与「被用上」无关；
- **陪跑也计数**：`hitTopK=2` 时第二名同样 `bumpHit`，哪怕它一次都没被引用；
- **自证循环**：`hit_count` 高的条目更容易在后续检索里被 rank 抬高（若未来引入热度），越记越像有用。

### 2.4 为什么 `read_count` 单用也不够

它是**生命周期累计值**（F2），没有「哪一次注入带来的」这层归属。`unused` 判的是 `hit_count>0 且 read_count=0`：能抓「从没被读」，抓不到「注入前十次、注入后零次」这种**注入无效**的条目。要算 η，必须在注入那一刻把 `read_count` 抄下来当基线——这是本文最关键的实现决定。

---

## §3 三条缺口（G1 拆成三块，便于分别验收）

| 编号 | 缺口 | 现在有什么 | 缺什么 | 不补的后果 |
|---|---|---|---|---|
| G1a | **分母** | `picks.chars` 逐条字数（F3）、`textLen` 每轮总量 | 一份「窗口内注入总量」的聚合 | 说不清每轮到底花了多少在记忆上 |
| G1b | **基线** | `read_count` 累计值（F2） | 注入那一刻的 `read_count` 快照 | 分不清「注入前读过」与「注入后读的」 |
| G1c | **分子** | `read_count` 现值、`injectSeenAt` 轮次（F6） | 按窗口把读次数归到注入上 | 只有 `unused` 一个二值判断，没有比例 |
| G2 | **长度不参与排序** | 240 字硬截断（F8） | 长条在次序上靠后 | 长条白拿预算，挤掉短而准的条 |
| G3 | **死路不入库** | 11 类体检全是形态问题（F13） | 「试过、失败、卡在哪条判据」的落点 | 同一条死路会被反复重走 |

---

## §4 修复线

### P0-1 · η_leverage 读数（G1a/b/c，0.5 天，不改任何排序行为）

**目标输出**（`memory_admin(action="inject")` 出口段多四行，位置在「按条流水」之后）：

```
杠杆：近 200 轮注入 41,806 字 · 注入 137 条 · 之后被读过 39 条（28.5%）· 每千字 0.93 次读
- 从没被读：98 条（按注入字数排前 3：a1b2c3d4 1,920 字 · e5f6a7b8 1,200 字 · …）
- 最高效：9f8e7d6c 每千字 4.2 次（注入 120 字，被读 1 次）
口径：分子只算「注入之后」的读；分母是实际进上下文的字数（被压过的条只算压过的）
```

**方案 A（推荐，精确到条）：注入时把 `read_count` 基线写进日志**

改 `index.js:16318` 的 `picksStr`（F4），四段格式：

```js
// 现状（三段）
const picksStr = hit === null || !Array.isArray(hit.picks) || hit.picks.length === 0
  ? "-"
  : hit.picks.slice(0, 8).map((p) => `${String(p.id).slice(0, 8)}:${p.chars}:${p.mode}`).join(",");

// 改后（四段，末段是注入那一刻的 read_count）
const rc0Of = (level, id) => {
  try {
    const row = db.p(`SELECT read_count FROM ${level} WHERE id = ?`).get(String(id));
    return Number(row?.read_count ?? 0);
  } catch { return -1; }               // -1 = 取不到，解析端当「无基线」跳过
};
const picksStr = hit === null || !Array.isArray(hit.picks) || hit.picks.length === 0
  ? "-"
  : hit.picks.slice(0, 8)
      .map((p) => `${String(p.id).slice(0, 8)}:${p.chars}:${p.mode}:${rc0Of(p.level, p.id)}`)
      .join(",");
```

解析端 `lib/macro/injectledger.js:226-229` 改成「3 段或 4 段都收」：

```js
const seg = part.split(':');
return {
  id: String(seg[0] ?? ''),
  chars: numOf(seg[1]),
  mode: String(seg[2] ?? ''),
  rc0: seg.length > 3 ? numOf(seg[3]) : null,   // null = 0.57.x 及更早的行，无基线
};
```

聚合（同一文件，出口段之后）：

```
窗口 W = 最近 200 条 hit-chain 事件（可用 config injectLeverageWindow 调）
分母 D = Σ p.chars，只算 rc0 >= 0 的 picks          // 老行不进分母，避免「有分母无分子」
分子 N = Σ max(0, read_count_now(p) - p.rc0)         // 逐 pick 求差再求和
被读率 = 不同 id 中 N>0 的条数 / 不同 id 总数
η = N / (D / 1000)                                   // 每千字换回几次读
```

`read_count_now` 从库里按 `(level, id8)` 取：`SELECT read_count FROM ${level} WHERE id LIKE ?`（id8 是前缀，`LIKE ?||'%'`；一条注入记录最多 8 个 id，200 轮最多 1,600 次查询，**要一次性按 level 分组批量取**，不许逐条查）。

**方案 B（零改引擎，精度差一档）**：在 `.dsh-meow/inject-gain.json` 存「上次报告时的 `id→read_count` 快照」，每次报告算差分；首轮只建基线，回执写「基线已建立，下次开始有数」。
- 优点：不碰引擎日志格式，随时可删文件回滚；
- 缺点：窗口边界只能按「上次报告时间」切，跨窗口的读会被算到后一个窗口；且报告频率决定精度。
- **取舍**：先做 A。B 作为 A 被否时的退路，写在这里是为了不让下一个人以为「必须改引擎」。

**参数**：`injectLeverage: false`（默认关＝输出与 0.57.2 逐字相同）、`injectLeverageWindow: 200`（1–2,000，超了按 2,000 夹）。

**判据（能红证明）**，加进 `tools/probe-picks.mjs`（该探针已有 P8/P9 断言 `picks` 格式与 8 条上限，**这两条要同步改成「3 段或 4 段」**）：

1. 10 轮夹具：7 轮注入后条目被 read、3 轮注入后 0 次 → 必须报 `7 / 3`（红法：把差分成按 `hit_count` 判，立刻变 `10 / 0`）；
2. 全 0 读的夹具 → 必须报「被读 0 条」并给动作句（收窄 floor / 改关键词 / 压短），不许只打数字；
3. 老日志（3 段 picks）与新日志（4 段）混排 → 老行进「无基线」计数，**不许**进分母，也不许报错；
4. 关开关 → 出口段与 0.57.2 快照逐字相同（照抄 `probe-floor.mjs:144` F3 的断言口径）。

**精度边界（写进注释，别让读者以为它是真值）**：
- `picks` 每条最多 8 个（F4），`hitTopK=2` 时实际最多 2 个，够用；若将来调大 `hitTopK>8`，分母会低估；
- 同一 id 多轮注入产生多条 `rc0`，各算各的差，不会重复计（后一条基线 ≥ 前一条）；
- 一条在注入**同一轮内**被 read（模型先看到注入再立刻 `memory_read`）会算进分子，这是真实使用，不剔除；
- 读的**质量**（读完是否真少走一步）仍然没有账，η 只回答「有没有被打开」。

---

### P0-2 · lesson 三段式（G2 的输入端，0.5 天，写入端只加提示）

**格式**（写进 lesson 正文，不改 title）：

```
## 何时用
一句话：什么症状 / 什么命令 / 什么场景会踩到

## 步骤
1) 先做什么（可执行、带确切命令）
2) 再做什么

## 坑
- 别做什么，为什么（只写反例）
```

**裁切规则**（`lessonSection` 打开时）：
- 「何时用」整段保留（上限 60 字，超了截断并加 `…`）；
- 「步骤」只留前 2 条（按行首 `1)`~`9)` 或 `-` 计）；
- 「坑」全部保留，但受 `lessonSectionMax` 约束；
- 超预算时按 **坑 → 步骤 → 何时用** 的顺序丢（先丢反例，最后才丢触发条件）；
- 三段一个都没匹配到 → **走原路径**，逐字不变。

**落点**（F7/F8）：
- 渲染：`index.js:9833` 之前插一行 `const body = lessonBodyOf(left)`，`squeezeBody(body, per, qTerms)`；`lessonBodyOf` 只在 `left.level === 'lesson'` 且开关开时才解析，否则原样返回 `left.content`；
- 正则用 `^##\s*(何时用|步骤|坑)\s*$`（多行、行首独占），**不做模糊匹配**——「何时用上」这种正文句子不许被当成段头；
- 提示文案：`lib/macro/defs/remember.js:128-143`（salience 自检提示旁），沿用 `:108-115` 的结论：**提示，不强制**；
- 老条目：0.57.2 里已经入库的 1,578 条 lesson 一条都不迁移、不改写；它们走原路径。

**参数**：`lessonSection: false`、`lessonSectionMax: 240`（80–600）。

**判据（能红证明）**，新探针 `tools/probe-lesson-format.mjs`：
1. 三条夹具（三段齐 / 老式无段头 / 只有「步骤」）→ 只有第一条的注入正文含到「坑」；
2. 关开关 → 三条输出与 0.57.2 快照逐字相同（`probe-floor.mjs:144` 同款断言）；
3. 红线：除 `injectBodyMax`/`lessonSectionMax` 外**不许**有任何常量变化；`probe-floor` F3 必须仍绿。

**为什么不改写入端强校验**：`remember.js:108-115` 的实测结论就摆在那里——强制规则会让记忆增益转负。三段式是**形状建议**，不是准入门槛。

---

### P1-1 · 长度惩罚进次序（G2，1 天，含 bench）

**插入点**（F10）：`index.js:10218` 的 `}`（margin 闸结束）之后、`:10222` `const pushCapped` 之前。**不许放在 margin 之前**：`margin` 用 `kept[0]` 当「第一名」，提前重排会让相对门槛对着另一条算。

```js
// [macro-fusion 0.6.9x] 长度只影响次序，不影响闸门：闸门（floor/margin）仍按原分判。
const lp = Number.isFinite(o.injectLengthPenalty) ? Math.max(0, Math.min(0.1, o.injectLengthPenalty)) : 0;
if (lp > 0 && kept.length > 1) {
  const capRef = Number.isFinite(o.injectBodyMax) && o.injectBodyMax > 0 ? o.injectBodyMax : 240;
  const pen = (h) => Math.min(lp, (2e-4) * Math.max(0, String(h.content ?? '').length - capRef));
  kept = kept
    .map((h) => ({ h, s: (Number.isFinite(h.score) ? h.score : 0) - pen(h) }))
    .sort((a, b) => b.s - a.s || (Number.isFinite(b.h.score) ? b.h.score : 0) - (Number.isFinite(a.h.score) ? a.h.score : 0))
    .map((x) => x.h);
}
```

**三个必须写进注释的决定**：
1. **闸门用原分**：`below`/`margin` 都在此之前算完，排序不改它们的判定；`after.lastTopScore`（`:10266`）在排序之后读 `kept[0].score`，语义仍是「本轮最高分」，不变。
2. **与 `injectBodyMax` 的关系**：长度按 `min(正文长度, …)` 的参照取 `bodyMax`，即「已经被截到 240 的条不再为超出部分挨罚」——否则截断与惩罚叠成双罚（§9 风险表第 2 行）。
3. **同分裁决**：`score'` 相等时按原分降序，再按 id 稳定排序，保证**同输入同输出**（探针要能逐位比较）。

**参数**：`injectLengthPenalty: 0`（0–0.1，默认 0＝次序与 0.57.2 逐位相同）。

**判据（能红证明）**：
1. 单测：两条 0.60（240 字）/ 0.62（800 字）→ 长条必须掉到后面；系数设 0 → 恢复 0.62 在前（红）；
2. 尺子：`node tools/bench-locomo.mjs`，读数必须**连同数据集指纹**一起报（脚本 `:278` 运行时算 `sha256_12`，`79fa87e90f04` 是 2026-11 那次的读数，**以当次输出为准**）；
   - hit@1 掉 > **0.3pp** 即回滚；hit@20 掉 > **0.2pp** 即回滚；MRR 掉 > 0.005 即回滚；
   - 样本 1,531 问（`:246`/`:556` 记 1,540 的差额与 cat5 剔除口径）；
3. `probe-floor` 前后各跑一次，两次结果必须一致（证明闸门语义没动）。

---

### P0-3 · deadend 体检类（G3，1–1.5 天，**六处代码 + 三处判据**）

**改成什么样**：`hygiene` 多一类 `deadend`——扫 topic/lesson 里带 `[死路]` 前缀的条目，缺四要素任何一项的单独列出来。

```
死路 2 条 · 缺判据 1 条
- [id] 试过 X：缺「卡在哪条判据」
- [id] 试过 Y：四要素齐（任务 / 上下文 / 判据 / 重试条件）
```

**改动面**（缺一处就静默返回空，或者手册断言直接红）：

| # | 文件 | 位置 | 改什么 | 漏了会怎样 |
|---|---|---|---|---|
| 1 | `lib/macro/defs/admin.js` | `:196` `HYGIENE_KINDS` | 加 `'deadend'`（**常开**，见下面「偏离」） | `:505` 的 schema `enum` 由它生成，漏了就连参数都传不进来 |
| 2 | `lib/macro/defs/admin.js` | `:60` `hygiene.hint` | 括号里加第 12 个中文类目「死路」，同时压字保 200 上限 | **`probe-words.mjs:122-126` 把 hint 类目数锁成 schema 枚举长度**，少一个当场红；hint 还有 200 字上限（同一探针的可读性尺），加词要同时删字 |
| 3 | `tools/probe-words.mjs` | `:125` `const HY_KINDS = 11` | 改 12，并同步断言标题里的「十一类」 | 手册断言 `11 vs 12` 必红 |
| 4 | `tools/criteria.mjs` | `:714` 判据 label | 「十一个键」→「十二个键」 | 判据文字与实际枚举不符，读的人被误导 |
| 5 | `tools/criteria.mjs` | `:716` `adminSrcP.includes("const HYGIENE_KINDS = [...]")` | 整行白名单字面量要逐字同步（含顺序） | **这条钉死整行**，加一个 key 就红，且提示只说「体检的类别是枚举」 |
| 6 | `tools/criteria.mjs` | `:1086-1090` good 样板源码字符串 | 样板里那份 `HYGIENE_KINDS` 与 `只认 …` 也要同步 | 样板红：判据说「好代码长这样」，而好代码本身过不了新枚举 |
| 7 | `vendor/dsh-memory-nebula/lib/index.js` | `:598` enum | 加 `'deadend'` | 星图不认这个 kind，按 key 取到空数组，回执变「（0）」 |
| 8 | `vendor/dsh-memory-nebula/lib/host/graph.js` | `:2069` `items`、`:2080` totals | 计算并计数；正文取图谱节点 `content`，照 `selfecho`（`:1981-1997`）的扫描写法 | 面板抬头「共 N 项」但这一行永远 0 |
| 9 | `vendor/dsh-memory-nebula/lib/web/app.js` | `:1057-1058` `HORDER`/`HMIN` | 面板顺序 + 「至少几条才显示」（建议 `HMIN.deadend = 1`） | 面板上看不到这一类 |
| 10 | `lib/macro/defs/admin.js` | `:293-296` 错误回执 | 不用改（用 `HYGIENE_KINDS.join`），但要知道它跟着变 | — |

**顺序**：先 4→5→6（nebula 侧能算），再 1→2→3（融合层才敢把 kind 放进来），最后开关打开。**反过来做会让 `probe-words` 先红、面板后空**，排查时容易误判成两个独立 bug。

**参数**：无开关，**常开**。理由：`deadend` 是纯只读诊断类——不写库、不改排序、不影响注入，开关唯一的作用是「面板里有没有这一类」；而 hint 与 schema 是静态生成的，若默认关就会出现「提示里写了、schema 选不到」的旧病（正是 `probe-words` 那条契约要防的事）。回滚 = 回退代码，不需要配置面。**这是对原计划 `hygieneDeadend: false` 的有意偏离。**

**判据（能红证明）**：`tools/probe-hygiene.mjs` H28–H31——四条夹具（齐 / 缺判据 / 短横线写法 / 无前缀）只报缺判据那一条；H31 额外用正则钉住 `DEADEND_NEEDS` 里的「判据」行，删掉它 H28 与 H31 一起红（实测这一支 32 条全绿）。面板侧未单独起服务，靠 `HORDER`/`HMIN` 的源码接线与 `nebula_hygiene` enum 一致性覆盖。

**为什么不新建 level**：七层是契约（`lib/macro/shared.js LEVELS`），动它要迁移全库 + 面板 + 蓝图；一个前缀 + 一类体检够用。

---

### P1-2 · update 的「整段重写」闸（0.5 天，复用 `shrinkGuard` 的形状）

**现状**：已经有一道**长度**闸（F11）——短三成且无 `allowShrink` 就拒写，返回 `{ok, why}`。缺的是**语义**闸：把一段完全不同的意思整段覆盖掉，长度可能不变，`shrinkGuard` 看不见。

**改成什么样**（只对 `level === 'lesson'` 且原文 ≥ 120 字）：

```
给 content（整段替换）且没带 rewrite: true
  → 不写，退回 append，并回执两条路：
     「要改其中一句用 patch；确实整段重写就带 rewrite: true 再调一次」
带 rewrite: true
  → 照写，并照常 saveRevision 留底
```

**为什么不做「词面重合 <0.6 才拦」**：融合层没有通用词集工具（F12），新写一份 Jaccard 就是第二把尺子，与引擎的 `injectTermsOf` 语义不同源，迟早对不上账。**先要显式意图，不猜相似度**；相似度版本列进 §10 未决。

**落点**：`lib/macro/defs/update.js`——
- schema 加 `rewrite: { type: 'boolean', description: '确认这是整段重写（lesson 原文 ≥120 字时必须显式给）' }`；
- 在 `:142` 留底之前（`hasContent && known` 分支）调同形状的 `rewriteGuard(before, content, { level, rewrite })`（实现放在 `lib/macro/revisions.js`，导出 `REWRITE_MIN = 120`）；
- 回执文案照 `:41` 的约定：一个字都没写时必须以「这次没改：」开头（`updateAnswerKind()` 靠这五个字判 CLI 退出码）。
- CLI 同步：`--rewrite` 进 `BOOLEAN` 表（不然参数解析直接「不认识的参数」退 2）与 `cmdUpdate` 的 payload。

**参数**：无开关，**常开**。理由：闸门只在「显式给 `content` 整段替换 lesson」这一条路上生效，逃生舱是每次调用的 `rewrite: true`；做成全局开关等于默认保留「整段覆盖 lesson」的旧行为，而那条正是要修的病。**这是对原计划 `updateGuard: false` 的有意偏离。**

**判据（能红证明）**：`tools/probe-update-guard.mjs` 14 条——G1–G6 纯函数（拦 / rewrite 放 / fact 放 / 短 lesson 放 / 未变放 / 阈值 120 两端）；G7–G13 真 CLI（被拦后正文一个字没动、带 `--rewrite` 写进去、fact 与短 lesson 不受影响、patch 放行）；G14 钉源码接线（guard 调用、schema 字段、CLI 布尔表）。

---

## §5 参数表（默认全 off，任何一条单独可关）

| 参数 | 默认 | 取值域 | 依据 | 谁读它 |
|---|---|---|---|---|
| `injectLeverage` | `false` | bool | 收益读数必须先有，否则后面全是支出侧盲调 | `injectledger.js` 出口段 |
| `injectLeverageWindow` | `200` | 1–2,000 | 一条 lesson 的寿命以「月」计，200 轮≈一周；再长会把已归档条目算进来 | 同上 |
| `lessonSection` / `lessonSectionMax` | `false` / `240` | bool / 80–600 | 240 与 `injectBodyMax` 同值，避免两套上限打架 | `renderHitEntries` |
| `injectLengthPenalty` | `0` | 0–0.1 | 上限 0.05 量级≈一个档位；照抄论文 0.1 会把整类长条压到 floor 下 | `buildHitInjection` |
| `hygieneDeadend` | —（不设开关） | — | 纯只读诊断类，开关只会制造「提示有、schema 选不到」；常开，回滚靠回代码 | `admin.js` + nebula |
| `updateGuard` | —（不设开关） | — | 只在「显式 content 覆盖 lesson」生效，逃生舱是每次 `rewrite: true`；常开 | `update.js` |

配置解析的坏值待遇照既有规则（`resolveConfig` 注释）：非数字回默认、负数夹 0。

---

## §6 波次与产出物

| 波次 | 做什么 | 产出物 | 为什么这个顺序 |
|---|---|---|---|
| 1 | P0-1 方案 A | 出口段四行 + `probe-picks` 三例 | 没有它，后面四条改动的收益只能靠感觉 |
| 2 | P0-2 三段式 | `probe-lesson-format` + 渲染分支 | 决定注入正文形状，越早铺越多新条目受益 |
| 3 | P1-1 长度惩罚 | 单测 + bench 三档读数 | 需要尺子，且要先有 P0-1 的量级感 |
| 4 | P0-3 deadend | 四文件改动 + 面板 | 跨插件最贵，且要先攒一段真实死路样本 |
| 5 | P1-2 update 闸 | `probe-update-cli` 四例 | 纪律，不是能力 |

每波结束都要：`node tools/skeleton.mjs`（若新增文件/导出）→ 跑本波探针 → 把读数写进本文件 §8 的「实测」列。**不跑 `check-all`**，里程碑才跑。

---

## §7 不做清单（附理由，防重走）

- **不做 grader、不做双角色 RL**：前提是「任务可重放 + 结果可二值判定」，我们两样都没有；硬上只会发明第二个会腐烂的人工分。
- **不改注入位置去追前缀缓存**：wx1 的前缀冻结针对「系统提示词里的工具声明变化」，我们的注入是追加进对话的消息，天然在后缀。
- **不给记忆加新 level**：七层是契约，加一层要迁移全库 + 面板 + 蓝图。
- **不引入 LLM 打分/LLM 判增益**：会把「有没有用」变成「模型觉得有没有用」，且每次注入多一次调用。
- **不把 `importance` 改造成「增益分」**：静态人工分改成动态值会让所有现有排序假设失效。
- **不重算 `hit_count`**：它已经等于「注入次数」，语义清楚；要新读数就新开字段/日志，不改老账。

---

## §8 验收表（一页，含预期字符串）

| 项 | 判据 | 红的样子 | 实测 |
|---|---|---|---|
| P0-1 | 10 轮夹具 7 读/3 不读 → 报 `7 / 3` | 报 `10 / 0`（按 hit_count 判了） | `probe-leverage` P5–P7：12 条次 / 1,200 字 → 7 次（58%）、η 5.8；按 hit_count 会是 12 |
| P0-1 | 3 段与 4 段 picks 混排 → 老行进「无基线」，不报错 | 抛异常或把老行算进分母 | P1–P3、P10：三段读成 null、四段 rc0=5、五段带层名；老格式明说没有基线 |
| P0-1 | 全 0 读 → 有动作句 | 只打数字 | P13–P14：窗口=2 全 0 读 → 「要么条目确实没用…要么窗口太靠前…先把窗口调大再说」 |
| P0-2 | 三段齐的条目注入到「坑」 | 只到「何时用」（裁切顺序错） | `probe-lesson-section` B3/E3：坑两条都在；上限 400 时三段全在，130 只到步骤，40 只剩何时用 |
| P0-2 | 关开关 → 与 0.57.2 快照逐字相同 | 差一个字符即红 | A2/A3/C1：不传 === false 逐字、关态不含三段正文、老 lesson 开与关逐字相同 |
| P1-1 | 长条掉后；bench hit@1 掉 ≤0.3pp | 掉 >0.3pp 即回滚 | **未跑**（要真实注入轮次与主人会话）；罚分单测 `probe-length-penalty` 20/20，排序与夹取都验过 |
| P0-3 | 2 齐 1 缺 → 只报 1 条 | 报 0 或报 3 | `probe-hygiene` H28–H31：只点名缺「判据」那条，齐的不吵，四要素表删一项则 H28/H31 一起红 |
| P1-2 | 无 rewrite 改长 lesson → 以「这次没改：」开头 | 直接覆盖 | `probe-update-guard` G1–G2/G6：拦下并给 `rewrite: true`；带它放行；119 放、120 拦 |
| P0-3 | `node tools/probe-words.mjs` 绿：类目数 12 = 枚举 12 | 手册 `11 vs 12` | ALL PASS（HY_KINDS=12，hint 12 个类目，schema enum 12） |
| 全局 | `node tools/skeleton.mjs --check` 通过 | 文档漂移 | 通过（2026-12-10，含本表改动后重生成） |

---

## §9 风险与回滚（每条都能一句话退回去）

| 风险 | 触发条件 | 回滚 | 谁先发现 |
|---|---|---|---|
| 日志格式改动让老解析器炸 | 4 段 picks 被 3 段解析器读 | 解析端先上（容忍 3/4 段），引擎后上；顺序反了会挂 | `probe-picks` P8/P9 |
| 截断与惩罚双罚 | `injectBodyMax > 0` 时按原文长度罚 | 参照取 `bodyMax`（见 P1-1 第 2 条），或系数设 0 | 单测第 1 例 |
| margin 判定被重排影响 | 长度惩罚插在 margin 之前 | 只在 `:10218` 之后插；`probe-floor` 前后各跑一次 | `probe-floor` |
| 渲染改了但开关关着仍变 | `lessonBodyOf` 在开关外被调用 | 关 `lessonSection`；F3 逐字断言是最后一道闸 | `probe-lesson-format` 第 2 例 |
| 跨插件只改了一半 | 只改 `admin.js` 白名单 | 枚举/计算/面板四处同批；`sync-trees.mjs --apply` 前先 dry-run | 面板点一次 `deadend` |
| update 闸误伤 | 大量「本来就整段重写」被挡 | 默认 off；误伤率 >5% 就不上 | `probe-update-cli` + 真实回执抽查 |
| 读数被当真值 | 有人拿 η 当「记忆质量分」 | 出口文案固定带「口径」一行；本文 §4 列了四条精度边界 | 文案 review |

**公共底线**：每条都走 `tools/probe-*.mjs` 局部探针，先让它红再让它绿；里程碑才跑 `check-all`（450s+）。改动落盘后**告知主人重启**，不自行重启宿主。

---

## §10 未决问题

1. **η 的窗口按轮还是按天**：`injectSeenAt` 能按轮（F6），但跨会话的轮次不连续；建议先按「最近 200 条 hit-chain 事件」切，实施时验证一次跨会话是否失真。
2. **deadend 放 topic 还是 lesson**：lesson 的位置（≤60 字）放不下四要素，可能要写成 topic + `[死路]` 前缀；两层的语义边界要先定，否则同一件事会两边都存。
3. **三段式的采纳率**：老条目占 65.6%，格式提示多久能看出效果？建议上线 2 周后回看「三段式条目占比」与「lesson 平均字数」两条曲线。
4. **长度惩罚的量纲**：`score` 在词法/稠密/并票三种模式下量纲不一致，系数可能要分模式给；先做全局单系数，读数说话。
5. **P1-2 的相似度版本**：要不要在引擎里把「词面重合」做成一个导出函数，供融合层与写侧共用（避免第二把尺子），等 P0-1 落地后再评。

---

## §11 实施清单（逐文件，实施时只看这一页）

| 序号 | 文件 | 落点（按片段搜，不按行号） | 改动性质 | 预估 diff | 需重建 |
|---|---|---|---|---|---|
| 1 | `vendor/meow-memory/lib/index.js` | `picksStr`（`:16318` 附近） | 改：picks 加第四段 `rc0` | ~12 行 | 否 |
| 2 | `lib/macro/injectledger.js` | `picksRaw.split`（`:226`） | 改：解析容忍 3/4 段 | ~6 行 | 否 |
| 3 | `lib/macro/injectledger.js` | 出口段（`:431-484` 之后） | 加：杠杆聚合与四行文案 | ~60 行 | 否 |
| 4 | `vendor/meow-memory/lib/index.js` | `squeezeBody(left.content`（`:9833`） | 改：正文先过 `lessonBodyOf` | ~4 行 + 新函数 ~35 行 | 否 |
| 5 | `lib/macro/defs/remember.js` | salience 提示（`:128-143`） | 加：三段式格式提示 2 行 | ~4 行 | 否 |
| 6 | `vendor/meow-memory/lib/index.js` | margin 之后（`:10218-10222` 之间） | 加：长度重排 | ~14 行 | 否 |
| 7 | `lib/macro/defs/admin.js` | `HYGIENE_KINDS`（`:196`）+ `hygiene.hint`（`:60`） | 加一类 + 加第 12 个中文类目（常开） | ~4 行 | 否 |
| 8 | `tools/probe-words.mjs` | `HY_KINDS = 11`（`:125`）与断言标题「十一类」 | 改 12 | ~3 行 | 否 |
| 9 | `tools/criteria.mjs` | `:714` label、`:716` 白名单字面量、`:1086-1090` good 样板 | 同步十二键 | ~5 行 | 否 |
| 10 | `vendor/dsh-memory-nebula/lib/index.js` | enum（`:598`） | 加一类 | 1 行 | 否 |
| 11 | `vendor/dsh-memory-nebula/lib/host/graph.js` | `items`/totals（`:2069`/`:2080`） | 加计算（照 `selfecho` 写法） | ~30 行 | 否 |
| 12 | `vendor/dsh-memory-nebula/lib/web/app.js` | `HORDER`/`HMIN`（`:1057-1058`） | 加一项 | 2 行 | 否 |
| 13 | `lib/macro/defs/update.js` + `lib/macro/revisions.js` | 留底前（`:142`）/ `shrinkGuard` 后 | 加 `rewriteGuard` + schema + CLI `--rewrite` | ~40 行 | 否 |
| 14 | `tools/probe-picks.mjs` | P8/P9 | 改断言（3/4 段） | ~8 行 | 否 |
| 15 | `tools/probe-lesson-section.mjs` | 新文件 | 新增探针 | ~28 例 | 否 |
| 16 | `tools/probe-update-guard.mjs` + `tools/probe-hygiene.mjs` | 新文件 / H28–H31 | 新增探针 + 死路四例 | ~14 + 4 例 | 否 |
| 17 | `tools/probe-leverage.mjs` / `probe-length-penalty.mjs` | 新文件 | P0-1 与 P1-1 的探针 | 20 + 20 例 | 否 |

**没有任何一项要重建 `lib/client.js`**：全部是服务端注入/工具/账本逻辑，不碰浏览器侧；改完只需重启 DSH。

---

## §12 一句话给下一个会话

**先把 `read_count` 和 `picks` 用「注入那一刻的基线」连起来，给这个插件装上第一个收益读数；在它出来之前，任何「改排序、改阈值、改注入形状」的改动都只是在支出侧调参。**

---

## §13 实施进展账（2026-12-10，0.58.0）

五条线全部落地，**没有一条改动默认行为**（除了两条按设计常开的闸/类，见下）。判据全绿：

| 线 | 代码落点 | 开关 | 探针 | 实测 |
|---|---|---|---|---|
| P0-1 η 读数 | `vendor/meow-memory/lib/index.js` picks 五段（`rc0`+`level`）；`lib/macro/injectledger.js` 解析；`lib/macro/leverage.js` 新模块；`admin.js` 面板接线 | `injectLeverage: false` / `injectLeverageWindow: 200` | `probe-leverage` | 20/20 |
| P0-2 lesson 三段式 | 引擎 `lessonSectionOf` + `renderHitEntries` 分支；`remember.js` 写法建议 | `lessonSection: false` / `lessonSectionMax: 240` | `probe-lesson-section` | 28/28 |
| P1-1 长度惩罚 | 引擎 `applyLengthPenalty`，margin 之后、渲染之前 | `injectLengthPenalty: 0`（0–0.1 夹紧） | `probe-length-penalty` | 20/20 |
| P0-3 deadend | nebula `HYGIENE_META`/扫描/`items`/`full`/enum/面板；`admin.js` 第 12 类 | **无开关，常开** | `probe-hygiene` H28–H31 | 32/32（含 G1–G14 见下） |
| P1-2 lesson 重写闸 | `revisions.js` `rewriteGuard`（`REWRITE_MIN=120`）；`update.js` 接线；CLI `--rewrite` | **无开关，常开** | `probe-update-guard` | 14/14 |

**两处有意偏离原计划**（都在 §4 对应小节里写了理由）：
1. `hygieneDeadend` 取消——只读诊断类做开关会导致 hint 与 schema 不一致（`probe-words` 的契约正是防这个）。
2. `updateGuard` 取消——全局关等于默认保留「整段覆盖 lesson」的旧病；逃生舱放在每次调用的 `rewrite: true`。

**已知的口径边界**：P1-1 未跑 bench 三档（需要真实注入轮次与主人会话配合）；P0-1 的 η 在日志只有三段老格式时明说「没有基线」，不编数。`picks` 最多记 8 条，η 的分母随之有上限——这是 `probe-picks` 钉住的既有契约。

### 收口（2026-12-10 16:5x，0.58.0）

- 全量 `check-all` 146 支绿、只剩 `check-market` 一支红：索引最新条目 0.57.2、包版本 0.58.0，且 0.57.2 的 commit 在本仓历史里不存在（历史被裁过）。这是**发版前应有的状态**，两条都归发版步，不是本轮代码问题。
- `doctor` ALL PASS（INTERNAL 已补 0.58.0 段、别处提到的脚本名逐个核过）；`bump-version --check` 0.58.0 一致；`skeleton --check` 同步。
- 装机树已 `sync-trees --apply`（只增改不删，运行时 `*.db` 按工具约定跳过），覆盖前 53 个文件备份在 `D:\备份\20261210-163130-sync-trees\`。新注入形状与读数**要重启 DSH 才生效**，本轮未重启、未杀任何进程。
- 剩下一件不归本轮：P1-1 的三档 bench 需要真实注入轮次，等主人愿意开一轮会话时再测；测法写在 §8。

