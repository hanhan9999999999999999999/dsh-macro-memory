# 01 · 检索算法与注入排版（meow-memory v0.32.8 源码解剖）

## 0. 材料、口径与可复现性

本文件解剖两个模块，全部结论落 `文件:行号`：

| 模块 | 路径 | 行数 | 职责 |
|---|---|---|---|
| 检索层 | `.analysis/meow-memory-src/bm25.ts` | 488 | 分词 / BM25 / 艾宾浩斯衰减 / 关键词命中分 / 余弦相似 / 话题漂移 |
| 注入层 | `.analysis/meow-memory-src/inject.ts` | 622 | 会话状态文件、首轮快照、命中块、项目全景、压缩重注入 |

上游调用点（只读引用，不改）：`tools.ts`（`memory_search` / `memory_find_similar`）、`db.ts`（`list` / `listSearchable` / `bumpHit` / 项目作用域函数）、`index.ts`（pre-step 注入时序、压缩信号）。

关于实测的**口径**：源码是 TypeScript，且 `import` 指向编译产物 `./prompt-loader.js`、`./db.js`（`bm25.ts:15`、`inject.ts:14-17`），直接 `node` 加载不可行；为不污染插件目录（不加 `tsx`、不写 `node_modules`），实测走**等价复现**：`.analysis/deep/probe-bm25.mjs` 把 `tokenize` / `stemEn` / `recencyWeight` / `search` / `keywordHitScore` 按源码逐行搬成 ESM（`probe-bm25.mjs:24-326`），`getPromptLang()` 用 `setLang()` 模拟（`probe-bm25.mjs:34-36`），数据取 `D:\document\DSH Live2D\.dsh-meow\memory.db` 的**副本**（db + wal + shm 复制到 `.analysis\tmp\bm25-probe\`，只读打开，原库未触碰）。文中所有数字均出自该复现，凡涉及 `search` / `keywordHitScore` 的结论都标注「实测」。

样本库规模（`node:sqlite` 只读统计）：`user 10 / project 173 / fact 37 / lesson 320 / topic 28 / rules 16`；可检索全集（active 的 fact+lesson+rules+topic，等价 `listSearchable`）共 **373** 条。该库属 `dsh-live2d` 项目（lesson 里 `dsh-live2d` 264 条、`全局` 38 条），**不含** dream / 租约 / SSE / 重连 相关语义——这一点在第 9 节会变成一条实测发现，而不是缺陷。

---

## 1. tokenize：类别路由 + 相邻 bigram

### 1.1 三个字符类

```ts
// bm25.ts:34-36
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u
// 字母/数字类：é ü ñ、西里尔、希腊、谚文、全角英数（NFKC 后）……一切语言的字母数字
const WORD = /[\p{L}\p{N}]/u
```

```ts
// bm25.ts:41-45
function classify(cp: string): CharClass {
  if (CJK.test(cp)) return 'cjk'
  if (WORD.test(cp)) return 'word'
  return 'skip'
}
```

三类的处置完全不同：

- `cjk`（汉字 + 平假名 + 片假名 + `々` U+3005 + `ー` U+30FC）：**相邻 bigram**，不整词。
- `word`（`\p{L}` 或 `\p{N}`，即所有语言的字母与数字）：**整段 run 作为一个 token**，统一小写。
- `skip`（标点 / 空白 / 符号 / emoji / 下划线 / 连字符 / `@`）：**直接丢弃**，不产生 token。

`々` 与 `ー` 之所以被单独塞进 CJK 类，注释写得很清楚（`bm25.ts:32-33`）：它们在 Unicode 里是 `Script=Common`，若落进 `skip`，`人々` 会被切成 `人`（单字，丢弃）+ 空，`タワー` 会变成 `タワ`。

### 1.2 主循环

```ts
// bm25.ts:56-82
export function tokenize(text: string): string[] {
  // 主语言码（'en-US' → 'en'）：只用于 en 归一化钩子，分词主干仍语言无关
  const lang = getPromptLang().toLowerCase().split(/[-_]/)[0]
  const cps = Array.from(text.normalize('NFKC'))
  const out: string[] = []
  let i = 0
  while (i < cps.length) {
    const cls = classify(cps[i])
    if (cls === 'skip') {
      i++
      continue
    }
    let j = i + 1
    while (j < cps.length && classify(cps[j]) === cls) j++
    const run = cps.slice(i, j)
    if (cls === 'cjk') {
      // 连续 CJK → 相邻 bigram（单字不成词，避免噪音）
      if (run.length >= 2) {
        for (let k = 0; k + 1 < run.length; k++) out.push(run[k] + run[k + 1])
      }
    } else {
      out.push(run.join('').toLowerCase())
    }
    i = j
  }
  return lang === 'en' ? normalizeEn(out) : out
}
```

逐条硬事实：

1. **归一化在分词之前**：`text.normalize('NFKC')`（`bm25.ts:59`）。全角 `ＢＭ２５` → `bm25`，半角片假名 → 全角片假名，全角数字 → 半角数字。
2. **按 code point 迭代**：`Array.from`（`bm25.ts:59`），emoji（surrogate pair）与 Ext-B 汉字不会被切半。
3. **run 的边界 = 类别变化或 skip**：`classify(cps[j]) === cls` 才继续（`bm25.ts:69`）。因此汉字与假名同属 `cjk`，`行く` / `食べる` 会连成一个 run `行く`、`食べる`——这是注释里的「汉字-假名交界不断 run」（`bm25.ts:50`）。
4. **CJK 单字不成词**：`run.length >= 2` 才产出（`bm25.ts:73`）；一个孤立汉字产出 **零个 token**。
5. **CJK bigram 有重叠**：长度 L 的 run 产出 L−1 个 token（`bm25.ts:74`）。
6. **非 CJK 一律整段**：`run.join('').toLowerCase()`（`bm25.ts:77`），所以 `hello_world` 会被 `_`（skip）切成 `hello`、`world` 两个 run；`한국어` 整体一个 token（谚文是 `\p{L}`）。
7. **大小写**：只有 `word` 分支小写化；CJK 分支原样（汉字无所谓大小写，但注意**假名与汉字不会被 case-fold**）。
8. **停用词**：**只有 `en` 语言包分支有**（`bm25.ts:81` 的三元）。中文、日文、韩文、以及其他任何 `promptLang`，一个停用词都不删。
9. **纯数字**：不特殊处理，`10` 保留为 token（长度 2，能穿过第 4 节 `keep()` 的 ≥2 过滤）；单数字符 `8` 也保留（长度 1，通不过 `keep()`，但在 BM25 里是活的——见 §10 疑点 D3）。
10. **`lang` 从配置读**：`getPromptLang().toLowerCase().split(/[-_]/)[0]`（`bm25.ts:58`），`en-US` → `en`，`zh-CN` → `zh`。

### 1.3 输入 → 输出对照表（实测，`probe-bm25.mjs tokenize`）

| # | 输入 | promptLang | 输出 | 关键机制 |
|---|---|---|---|---|
| 1 | `dream 租约机制` | zh | `["dream","租约","约机","机制"]` | 空格断 run；「租约机制」4 字 → 3 个重叠 bigram |
| 2 | `客户端折叠 animation` | zh | `["客户","户端","端折","折叠","animation"]` | 「客户端折叠」5 字 → 4 bigram，含跨词垃圾 `端折` |
| 3 | `SSE 重连 reconnect` | zh | `["sse","重连","reconnect"]` | 拉丁 run 小写；CJK run 2 字 → 1 bigram |
| 4 | `ＢＭ２５ 全角` | zh | `["bm25","全角"]` | NFKC：全角字母数字 → 半角，「ＢＭ２５」整段一个 token |
| 5 | `10.11 版本` | zh | `["10","11","版本"]` | `.` 是 skip → 断 run；`10`/`11` 各自成 token |
| 6 | `记忆插件v0.32.8` | zh | `["记忆","忆插","插件","v0","32","8"]` | 汉字 run（记忆插件）3 bigram；`v0` 是字母+数字混排，整段；`8` 单字符但属 word 分支照样产出 |
| 7 | `人々のタワー` | zh | `["人々","々の","のタ","タワ","ワー"]` | `々`+`ー` 归 CJK → 整段 6 字一个 run → 5 bigram（若归 skip 会碎掉） |
| 8 | `hello_world-2` | zh | `["hello","world","2"]` | `_` 与 `-` 都是 skip |
| 9 | `🚀 emoji 火箭` | zh | `["emoji","火箭"]` | emoji 是 skip；「火箭」2 字 → 1 bigram |
| 10 | `한국어 테스트` | zh | `["한국어","테스트"]` | 谚文/谚文文字走 word 分支，整词（不是 bigram） |
| 11 | `e-mail: a@b.com` | zh | `["e","mail","a","b","com"]` | `-` `:` `@` `.` 全 skip；`e`/`a`/`b` 单字符 token 照出 |
| 12 | `ＤＲＥＡＭ ＬＥＡＳＥ` | zh | `["dream","lease"]` | NFKC 全角→半角 + 小写 |
| 13 | `caching caches cached` | **en** | `["cach","cach","cach"]` | 停用词不过滤，Porter Step1b/1a 归并到同词干 |
| 14 | `user's memory` | **en** | `["user","memori"]` | 撇号 skip → `user`+`s`；`s` 是停用词被删；`memory` → `memori`（Step 1c y→i） |
| 15 | `The quick brown fox` | **en** | `["quick","brown","fox"]` | `the` 命中 EN_STOPWORDS（`bm25.ts:106`） |
| 16 | `的 书` | zh | `[]` | 两个孤立汉字，各产出 0 token → 空数组 |

`#16` 值得单独记住：**一两个汉字的查询在中文分支下打分恒为 0**。第 9 节实测里 `折叠` 这种 2 字词能出 1 个 token（`["折叠"]`），单字查不了。

### 1.4 en 分支：停用词 + Porter

```ts
// bm25.ts:113-120
function normalizeEn(tokens: string[]): string[] {
  const out: string[] = []
  for (const t of tokens) {
    if (EN_STOPWORDS.has(t)) continue
    out.push(/^[a-z]+$/.test(t) ? stemEn(t) : t)
  }
  return out
}
```

- 停用词表 108 项（`bm25.ts:98-110`），除标准 NLTK 式功能词外，专门收了撇号切分碎片 `s` / `t` / `d` / `ll` / `ve` / `re` / `m`（`bm25.ts:101-106`）——因为 `user's` → `user`+`s`，`I'll` → `i`+`ll`。
- **只对 `^[a-z]+$` 走词干**（`bm25.ts:117`）：含数字（`2024` / `v0` / `sha256`）、含大写（不会，前面已小写）、含非 ASCII 的 token 原样保留。
- 词干是 Porter 1980 原始算法（`bm25.ts:124-206`），Step1a/1b/1c/2/3/4/5 全实现，`MGR0`/`MEQ1`/`MGR1`/`HAS_VOWEL` 四个正则（`bm25.ts:134-141`）控制 m 值条件。

实测词干（`probe-bm25.mjs stem`）：

| 输入 | 输出 | 触发规则 |
|---|---|---|
| `caches` / `caching` / `cached` | `cach` | Step1a `(ss\|i)es$`、Step1b `ing$\|ed$` |
| `connection` / `connections` | `connect` | Step1a + Step4 `(s\|t)(ion)$` |
| `relational` | `relat` | Step2 `ational→ate`，再 Step5 去 e |
| `rational` | `ration` | Step2 `ational→ate` 需 MGR0 成立但结果落在 `ration`（保留 n） |
| `generously` | `gener` | Step1c y→i + Step2 `ousli→ous` + Step4 `ous$` |
| `ponies` | `poni` | Step1a + Step1c |
| `caresses` | `caress` | Step1a `(ss\|i)es$` → `caress`（不再吃 `s`） |
| `hopping` | `hop` | Step1b + 双写辅音去一 |
| `hoped` | `hope` | Step1b `at\|bl\|iz` 都不命中 → `*o` 条件补 `e` |
| `filing` | `file` | Step1b `*o` 条件补 `e` |
| `happy` | `happi` | Step1c |
| `agreed` | `agre` | Step1b `eed$` + MGR0 → 去一个 `d`，Step5 去 `e` |
| `disable` | `disabl` | Step5 去 e |
| `controlled` | `control` | Step1b + 双写去一 |
| `sky` | `sky` | `y$` 但 `HAS_VOWEL(stem='sk')` 假 → 不动 |
| `2024` / `sha256` / `v0` | 原样 | 非纯字母，跳过词干（`bm25.ts:117`） |

词干只用于**匹配**，不入库不展示——所以 `cach` 这种非词形态无害（`bm25.ts:122-123` 注释）。

### 1.5 一个必须澄清的直觉误区

注释反复强调「分词主干语言无关，promptLang 只贡献 en 归一化」（`bm25.ts:47-55`、`bm25.ts:57`）。实测核对：`zh` 模式下 `dream 租约机制` 与 `en` 模式的差异**仅**在拉丁 token 是否过停用词/词干，CJK 部分完全一致。也就是说：

- 中文记忆库切 `en` 语言包 **不会** 破坏 CJK bigram 索引；
- 但会导致写入侧（曾用 zh 分词写入 `keywords`）与检索侧（en 词干后）**词形不一致**——`keywords` 是写入时用 `extractKeywords()`（`tools.ts:167-177`，内部也调 `tokenize`）落库的**原始字符串**，检索侧一旦按 en 归一化，`caching` 入库、查询 `caches`→`cach`，而库里存的是 `caching` 原文 → 再经 `tokenize('caching')`→`cach` 仍能对上（因为匹配面也会重新分词，见 `inject.ts:566`）。这条链是自洽的，`bm25.ts:86-87` 的注释说的就是这件事。

---

## 2. BM25 主搜索（`search`）

### 2.1 字段如何进入索引：没有字段权重

```ts
// bm25.ts:208-210
function docText(d: Doc): string {
  return [d.title ?? '', d.content, ...d.keywords].join(' ')
}
```

这是整个检索层最关键的一行，也是最容易被误读的一行：

- **title、content、keywords 各算 1 次，拼成一条扁平的字符串**，再整体 `tokenize`（`bm25.ts:260`）。**不存在** BM25F 那种「每字段独立 tf/长度、加权求和」。
- 拼接用**空格**（`join(' ')`），空格属 `skip` 类 → **字段边界天然切断 CJK bigram**。所以不会出现「标题末尾的汉字 + 正文开头的汉字」拼成的假 bigram。
- 反作用：`len`（长度归一化分母）是**三字段合计 token 数**。关键词写得多的条目 `len` 更大，正文词被 b=0.75 的长度惩罚稀释；同时 `keywords` 里的词与正文里的词共享同一个 `tf`，多写几遍关键词等于**人为加权**（写入侧可以靠重复关键词提权，见 §10 疑点 D5）。

结论一句话：**字段权重 = 通过「往 keywords 里堆词」隐式实现**，代码层面没有任何 per-field 权重参数。

### 2.2 完整公式

设候选集 $D$（$N=|D|$），文档 $d$ 的分词结果长度 $|d|$，平均长度 $\text{avgdl}$，查询 token 序列 $q$（**含重复，不去重**）：

$$
\text{idf}(t)=\ln\!\left(1+\frac{N-\text{df}(t)+0.5}{\text{df}(t)+0.5}\right)
$$

$$
\text{raw}(d)=\sum_{t\in q}\text{idf}(t)\cdot\frac{f(t,d)\,(k_1+1)}{f(t,d)+k_1\left(1-b+b\cdot\frac{|d|}{\text{avgdl}}\right)},\qquad k_1=1.5,\;b=0.75
$$

$$
\text{score}(d)=\text{raw}(d)\times w(d),\qquad w(d)=
\begin{cases}
1 & \text{importance}\ge 3 \ \lor\ \text{raw}(d)\ge 0.85\max\text{raw}\ \lor\ now=null\\
\text{recencyWeight}(now-\text{lastUsed}(d)) & \text{otherwise}
\end{cases}
$$

$\text{lastUsed}(d)=\text{last\_accessed\_at}\ \text{??}\ \text{updated\_at}$。

### 2.3 逐字代码

IDF 的具体形式——**是** `ln(1+(N-df+0.5)/(df+0.5))`，即 Lucene 的 `idf, sum` 变体的「+1」防负版本：

```ts
// bm25.ts:286
const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
```

单 term 打分（标准 Okapi 饱和度 + 长度归一化）：

```ts
// bm25.ts:287
s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / avgdl)))
```

参数与平均长度：

```ts
// bm25.ts:278-279
const k1 = 1.5
const b = 0.75
```

```ts
// bm25.ts:259-261
const n = docs.length
const docToks = docs.map((d) => tokenize(docText(d)))
const avgdl = docToks.reduce((s, t) => s + t.length, 0) / n || 1
```

`|| 1` 兜的是「全部文档都空」→ `0/1 = 0` → 换 1，避免除零。

df/tf 构建（df 按「文档内去重」计，即标准 df，不是 cf）：

```ts
// bm25.ts:263-276
const df = new Map<string, number>()
const tf: Array<Map<string, number>> = []
for (const toks of docToks) {
  const m = new Map<string, number>()
  const seen = new Set<string>()
  for (const t of toks) {
    m.set(t, (m.get(t) ?? 0) + 1)
    if (!seen.has(t)) {
      seen.add(t)
      df.set(t, (df.get(t) ?? 0) + 1)
    }
  }
  tf.push(m)
}
```

查询侧不过滤、不去重：

```ts
// bm25.ts:256
const q = tokenize(query)
```

```ts
// bm25.ts:283-288
for (const term of q) {
  const f = tf[di].get(term)
  if (!f) continue
  const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
  s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / avgdl)))
}
```

`q` 是**数组**，`for...of` 逐元素累加：查询里同一个 bigram 出现两次，该项**翻倍**。这与 §4 `keywordHitScore` 用 `qTf`（频次表）再乘 `f` 是同一个数学结果，两套实现风格不同但等价。

排序与截断：

```ts
// bm25.ts:315-316
hits.sort((a, b) => b.score - a.score)
return hits.slice(0, k)
```

`k` 默认 5（`bm25.ts:254`），但工具层传 `k: docs.length` 做全量排名（`tools.ts:482`），`k=5` 只在直接调用该 API 时生效——见 §5.4 与 §10 疑点 D6。

### 2.4 早退与零分剪枝

```ts
// bm25.ts:257
if (q.length === 0 || docs.length === 0) return []
```

```ts
// bm25.ts:295
if (raw[di] <= 0) continue
```

零分文档不进入 `hits`。注意 `maxRaw` 是在**剪枝之前**、对**全量** `raw` 取的（`bm25.ts:292`）：

```ts
// bm25.ts:292
const maxRaw = Math.max(...raw)
```

这带来两个后果（详见 §10 疑点 D1、D2）：单命中查询的 `maxRaw` 恒等于该条自己的 raw → `raw >= 0.85*maxRaw` 恒真 → **衰减被完全旁路**；以及 `Math.max(...raw)` 是展开调用，数万条候选时有实参上限风险。

### 2.5 explain 字段

```ts
// bm25.ts:310-312
...(opts.explain === true
  ? { explain: { bm25: Math.round(raw[di] * 1000) / 1000, importance: docs[di].importance, recencyWeight: Math.round(w * 1000) / 1000, score: Math.round(raw[di] * w * 1000) / 1000 } }
  : {}),
```

`explain` 只加字段不改排序（`bm25.ts:245-246` 注释）。工具层再补 `status`（`tools.ts:518-527`），因为状态过滤是检索前的二值过滤、不进分数。

---

## 3. 阶梯衰减 `recencyWeight`

### 3.1 逐字实现

```ts
// bm25.ts:212-224
/** 艾宾浩斯复习间隔分桶（年龄天数 → 权重）。 */
export function recencyWeight(ageMs: number): number {
  const days = ageMs / 86_400_000
  if (days < 1) return 1.0
  if (days < 2) return 0.9
  if (days < 4) return 0.8
  if (days < 7) return 0.65
  if (days < 15) return 0.5
  if (days < 30) return 0.35
  if (days < 60) return 0.25
  if (days < 180) return 0.15
  return 0.08
}
```

### 3.2 分段表（9 档，左闭右开）

| 天数区间 $[a,b)$ | 权重 | 相对 1 天档 |
|---|---|---|
| $[0,1)$ | **1.00** | 1.00× |
| $[1,2)$ | 0.90 | 0.90× |
| $[2,4)$ | 0.80 | 0.80× |
| $[4,7)$ | 0.65 | 0.65× |
| $[7,15)$ | 0.50 | 0.50× |
| $[15,30)$ | 0.35 | 0.35× |
| $[30,60)$ | 0.25 | 0.25× |
| $[60,180)$ | 0.15 | 0.15× |
| $[180,\infty)$ | **0.08** | 0.08× |

边界实测（`probe-bm25.mjs recency`，输入小时数换算成天）：

| ageMs 对应 | days | 输出 |
|---|---|---|
| 0.5 天 | 0.5 | 1.0 |
| 1 天 | 1.0 | 0.9 |
| 2 天 | 2.0 | 0.8 |
| 3.9 天 | 3.9 | 0.8 |
| 4 天 | 4.0 | 0.65 |
| 7 天 | 7.0 | 0.5 |
| 15 天 | 15.0 | 0.35 |
| 30 天 | 30.0 | 0.25 |
| 60 天 | 60.0 | 0.15 |
| 180 天 | 180.0 | 0.08 |

注意：`ageMs` 为**负**（时间戳在未来，比如换了系统时钟）时 `days < 1` → 1.0，不会报错也不会放大。函数没做下界保护，但落进了最高档，行为安全。

### 3.3 豁免条件的确切判定顺序

```ts
// bm25.ts:296-301
let w = 1
if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
  // #91：艾宾浩斯按"最后使用时间"（last_accessed_at，从未被用回退 updated_at）——
  // updated_at 只在编辑时刷新，长期在用但没人改的记忆会被误判成过期。
  w = recencyWeight(now - (docs[di].last_accessed_at ?? docs[di].updated_at))
}
```

短路顺序（`&&` 从左到右）：

1. `now !== null`：`opts.now === null` 时**完全不衰减**（`bm25.ts:243-244` 定义为「测试/手动检索可关」）。默认 `now = Date.now()`（`bm25.ts:255`），所以生产环境永远开。
2. `importance < 3`：**3 星及以上永不衰减**。判定用 `< 3`，即 `importance = 3` 起豁免——与注释 `#51`「importance≥3 豁免」一致。
3. `!(raw >= 0.85 * maxRaw)`：**超级匹配豁免**。只要本条原始分达到本轮最高分的 85%，权重直接锁 1。

被豁免时 `w` 保持初值 `1`（不是 `recencyWeight(0)`，虽然两者数值相同，但语义是「跳过计算」）。

两个非直觉点：

- `maxRaw` 是在**全量候选**（含 importance≥3 者）上取的（`bm25.ts:292`）。高分条目若恰好是 4 星，会把门槛抬高，反而让 2 星条目更难享受超级匹配豁免。
- 分数比较对象是 **raw（未乘权重）**，不是最终分。也就是说豁免判定发生在衰减**之前**，且与 importance 无关的部分只看「词面匹配得有多好」。

---

## 4. `keywordHitScore`：每消息命中专用打分

### 4.1 用途与调用链

唯一调用点：`inject.ts:569`，位于 `hitQuery()` 内部（`inject.ts:541-578`），服务「每条用户消息的关键词命中注入」（`inject.ts:588-619`）。`memory_search` **不用**它（`tools.ts:13` 只 import 了 `findSimilar` / `search` / `tokenize`）。

```ts
// inject.ts:568-569
// 命中专用打分：交集×覆盖率×艾宾浩斯(updated_at)×importance×title 加成（艾宾浩斯开着）。
const hits = keywordHitScore(query, docs, { k: o.hitTopK })
```

`k` 来自 `InjectOptions.hitTopK`，默认 **2**（`inject.ts:26`）——**每条用户消息最多注入 2 条记忆**。

### 4.2 公式

$$
\text{raw}(d)=\sum_{t\in q}\text{idf}(t)\cdot c_q(t)\quad(\text{仅当 } t\in d)
$$
$$
\text{coverage}(d)=\frac{|\{t\in q: t\in d\}|}{|d|}
$$
$$
\text{score}(d)=\text{raw}(d)\cdot\text{coverage}(d)\cdot w(d)\cdot(1+0.25(\text{importance}-1))\cdot[\text{titleHit}]\times 1.2
$$

$c_q(t)$ 是 $t$ 在 query 中的频次，$|d|$ 是**该条匹配面的 token 总数**（不是 query 长度），$w(d)$ 与 §3.3 完全同款，`[titleHit]` 为 1/0 指示。

### 4.3 逐字

```ts
// bm25.ts:330-337
const k = opts.k ?? 2
const now = opts.now === undefined ? Date.now() : opts.now
// #103：过滤单字符 token。tokenize 按字符类别切分，"10.11"→"10"/"."/"11"、URL 的
// "?spm_id_from=333.1391.0.0" 切出 "."/"_"/"0" 这类单字符碎片——raw>0 即入候选、
// 无最低分阈值，任何带 URL/版本号的消息必然撞上含点号/下划线关键词的记忆。
// CJK bigram 恒 ≥2 字符不受影响；英文单词字母被剪掉的只有 "a"/"I" 这类停用词级碎片。
const keep = (ts: string[]): string[] => ts.filter((t) => t.length >= 2)
const q = keep(tokenize(query))
```

```ts
// bm25.ts:339-340
const qTf = new Map<string, number>()
for (const t of q) qTf.set(t, (qTf.get(t) ?? 0) + 1)
```

```ts
// bm25.ts:343
const docToks = docs.map((d) => keep(tokenize([d.content, d.title ?? ''].join(' '))))
```

匹配面 = **`d.content` + 标题**，两侧都过 `keep()`（≥2 字符）。注意调用方已经把 `content` 换成了关键词串（`inject.ts:563-567`）：

```ts
// inject.ts:565-566
// 匹配面 = 条目关键词（LLM 提取或自动 bigram；无关键词的旧条目回退内容前 100 字）。
content: d.keywords.length > 0 ? d.keywords.join(' ') : d.content.slice(0, 100),
```

IDF（与 `search` 同一个公式，但 `n` 是**候选集大小**，不是全库）：

```ts
// bm25.ts:358-359
const idf = (t: string): number =>
  Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5))
```

交集分——**没有** k1/b 饱和项，也没有长度归一化：

```ts
// bm25.ts:361-367
const raw: number[] = docs.map((_, di) => {
  let s = 0
  for (const [t, f] of qTf) {
    if (tf[di].has(t)) s += idf(t) * f
  }
  return s
})
```

覆盖率——分母是该条记忆的 token 数：

```ts
// bm25.ts:372-375
const len = docToks[di].length
let overlap = 0
for (const t of qTf.keys()) if (tf[di].has(t)) overlap++
const coverage = len > 0 ? overlap / len : 0
```

权重与加成：

```ts
// bm25.ts:376-381
let w = 1
if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
  w = recencyWeight(now - (docs[di].last_accessed_at ?? docs[di].updated_at)) // #91 同 search：按最后使用时间衰减
}
const impW = 1 + (docs[di].importance - 1) * 0.25
const titleHit = tokenize(docs[di].title ?? '').some((t) => qTf.has(t))
```

最终合成：

```ts
// bm25.ts:389
score: raw[di] * coverage * w * impW * (titleHit ? 1.2 : 1),
```

### 4.4 三个参数的确切含义

**k = 2**（`bm25.ts:330`、`inject.ts:26`）：命中链路的预算。默认每条用户消息最多 2 条自动注入；`index.ts:1617-1620` 用 `resolved.hitTopK` 覆盖（设置项）。设计意图在 `inject.ts:536-540`：全文匹配噪音大，只取极少数。

**importance 步长 0.25**（`bm25.ts:380`）：`impW = 1 + (im-1)×0.25`，得

| importance | 1 | 2 | 3 | 4 |
|---|---|---|---|---|
| impW | 1.00 | 1.25 | 1.50 | 1.75 |

它同时与 §3.3 的豁免叠加：im≥3 的条目既拿 `impW≥1.5`，又**不衰减**——3 星与 1 星在同分下的最终分差可达 `1.5 / (1×0.08) ≈ 18.75` 倍（180 天未使用时）。这是一个非常激进的「重要性优先」设计。

**title 加成 1.2**（`bm25.ts:381`、`bm25.ts:389`）：`titleHit` 用**未过滤**的 `tokenize(title)`（注意没有 `keep()`），与 `qTf` 的 key 比对；命中即整体乘 1.2。由于标题通常短，1.2 的乘数在乘法链末端，等价于「同样的交集与覆盖率，标题命中的条目排名前移约 20%」。

### 4.5 与 BM25 的区别，以及为什么必须两套

| 维度 | `search`（BM25） | `keywordHitScore` |
|---|---|---|
| 匹配面 | `title + content + keywords` 全文（`bm25.ts:209`） | `content`（调用方已换成 keywords 串）+ `title`（`bm25.ts:343`） |
| 单字符 token | **不过滤**（`bm25.ts:256`） | 查询侧与文档侧都过滤（`bm25.ts:336-337`、`343`） |
| tf 饱和 | 有 k1=1.5、b=0.75（`bm25.ts:287`） | **无**，线性 `idf*f`（`bm25.ts:364`） |
| 长度归一化 | 有（avgdl） | 无，改为 `coverage` 惩罚 |
| 额外因子 | 无 | `coverage` × `impW` × `titleHit` |
| 默认 k | 5（工具层传全量） | 2 |
| 分数区间（实测） | 3 ~ 26 | 0.09 ~ 0.28 |
| 候选集 | 工具层 `filterSearchable` 后全量（实测 373 条） | 工具层过滤 + injected 排除 + 项目锚定（实测 45 条） |

为什么要两套（源码给出的理由 + 实测印证）：

1. **噪音面不同**。命中链路每轮都跑、每轮只注入 2 条，一条误报就是永久污染上下文；BM25 全文里 `"10"`、`"0"`、`"37"` 这类碎片在长记忆里遍地都是，`bm25.ts:332-334` 的注释直接点了这个坑（`#103`：任何带 URL/版本号的消息必然撞上含点号下划线的记忆）。
2. **要做「防单词碰瓷」**。`coverage` 是唯一的否决项（`bm25.ts:325` 注释）：只命中 1 个 query 词、但该条记忆有 40 个关键词 → coverage 0.025，排名自然沉底。实测 `客户端 状态 串味` 里 `0mw9y0fr2-06` 就是 `1/44 → 0.023`。
3. **不需要「长文靠出现次数取胜」**。命中链路要的是「这条记忆的**关键词清单**是否覆盖了用户这句话」，短清单比长清单更可信——与 BM25 的直觉正好相反。

代价是**两套打分的名次几乎不重叠**：实测「A∩B(前 10)」在 6 个查询里分别为 0/0/1/1/1/0（§9）。同一批数据，同一句话，两条链路给出完全不同的 top 结果——这是设计如此，不是 bug（详见 §10 疑点 D4 对 IDF 分母的讨论）。

---

## 5. `search` 的过滤与排序（工具层 + 库层）

`bm25.ts` 的 `search()` 不懂 status、不懂 project、不懂 seen——所有范围语义都在 `tools.ts` 与 `db.ts`。

### 5.1 status 过滤：三档取值 + project 的 todo 特例

```ts
// tools.ts:456-464
const rows = levels.flatMap((lv) => {
  // 'all' = 不过滤 → 全量直出（#68：listSearchable 只出 active+todo-stale，
  // archived 在 db 层就被滤掉，"all" 名不符实）。单一非默认 status → db 层过滤；
  // 多选 → 全量取出后 filterSearchable 过滤；默认 active（+todo stale）。
  if (statusList.includes('all')) return db.list(lv)
  if (statusList.length === 1 && statusList[0] !== 'active') return db.list(lv, { status: statusList[0] as MemoryRow['status'] })
  if (statusList.length > 1) return db.list(lv)
  return db.listSearchable(lv)
})
```

四种分支：

1. 含 `'all'` → `db.list(lv)` 全量（**含 archived**）。
2. 单个非 `active`（如 `stale`）→ 库层 `WHERE status='stale'`。
3. 多选 → 全量取出，交给 `filterSearchable` 用 `includes` 过滤。
4. 缺省（`active`）→ `db.listSearchable(lv)`。

第 4 分支的特殊语义在库层：

```ts
// db.ts:493-502
/** 可检索条目：active 全部；project.subcategory='todo' 的 stale 视为 done 参与检索。
 *  （用户拍板：todo 过时=finish 可检索，其他类别过时不检索。） */
listSearchable(level: Level): MemoryRow[] {
  const active = this.list(level, { status: 'active' })
  if (level !== 'project') return active
  const todoDone = (
    this.p(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo'`).all() as Record<string, unknown>[]
  ).map((r) => this.fromRow('project', r))
  return [...active, ...todoDone]
}
```

**只有 `project` 层的 `stale + subcategory='todo'` 被当作可检索**（= 已完成的待办）。其他层、其他子类的 stale 一律不见——语义是「todo 过时 = 做完了，可以看；其他过时 = 作废，别看」。

`filterSearchable` 里的 status/days 判定：

```ts
// tools.ts:134-142
return rows.filter((r) => {
  // project 多选（OR 语义）：任一项目覆盖即通过；"全局"/未标记天然覆盖。
  if (opts.project && opts.project.length > 0 && !opts.project.some((p) => projectCovers(r.project, p))) return false
  // status 多选（OR 语义）：'all' 表示不过滤。
  const statuses = opts.status?.filter((s) => s !== 'all') ?? []
  if (statuses.length > 0 && !statuses.includes(r.status)) return false
  if (opts.days && Date.now() - r.created_at > opts.days * 86_400_000) return false
  return true
})
```

`days` 用的是 **`created_at`**（不是 `updated_at`、"最近 N 天编辑过"会得不到预期结果，见 §10 疑点 D8）。

### 5.2 project 锚定：两种语义要分清

- **搜索过滤（显式参数）**：`project` 多选 OR，`projectCovers` 放行全局与未标记（`tools.ts:136`）。
- **锚定（会话状态）**：单值且非全局时写 `currentProject`（`tools.ts:440-441`）：

```ts
// tools.ts:440-441
// 锚定当前 project（命中检索限定"全局+当前项目"）；单值才锚定，"全局"不锚定。
if (projectList.length === 1 && !isGlobalProject(projectList[0])) setCurrentProject(workspace, sessionId ?? 'unknown', projectList[0], dir)
```

这个锚定**只影响命中链路**（`inject.ts:557`），不影响 `memory_search` 自己的过滤。命中链路的限定条件：

```ts
// inject.ts:556-560
  .filter((r) =>
    (isGlobalScope(r.project) || (currentProject !== null && projectCovers(r.project, currentProject)))
    && r.source_session !== sessionId // 本 session 建立的记忆在上下文里，不命中
    && !seenState.injected.includes(r.id), // 已注入先排除再截断（#67）：先 hitTopK 后过滤，
  ) // top-K 被旧命中占满时本轮会颗粒无收，注入数恒低于上限
```

即：`全局条目 OR (有锚定 && 条目覆盖锚定项目)`，再排除「本会话建的」与「本会话已注入的」。实测该过滤把 373 条候选砍到 45 条——这正是 §4 里 A 表分数极小的结构性原因（IDF 的 N 只有 45）。

作用域函数本体（`db.ts:93-128`）的判定链：`isGlobalScope(null)=true`、`''=true`、否则 `isGlobalProject`（trim 后等于 `'全局'` / `'global'` / 当前语言 marker）；`projectCovers(null)=true`、全局 `=true`、否则比较名单成员；`projectList` 把逗号分隔多值拆成数组（全局/空 → `[]`）。

### 5.3 k 与「前 5 无脑取」

```ts
// tools.ts:448-449
const kRaw = coerceNumber(parsed.k)
const k = kRaw !== undefined ? Math.max(1, Math.min(50, Math.round(kRaw))) : 10
```

```ts
// tools.ts:479-491
// 全量排名（分高到低）后分段选取（用户拍板 2026-08-19）：
//   前 5 条无脑取（不排除任何记忆，含已见/本 session 建立的）；
//   第 6 名起逐个往下，绕开已见（injected+searched）的记忆补足，保证新信息。
const ranked = search(query, docs, { k: docs.length, explain })
const blindCount = Math.min(5, k)
const blind = ranked.slice(0, blindCount)
const fresh: RankedHit[] = []
for (const h of ranked.slice(blindCount)) {
  if (fresh.length >= k - blindCount) break
  if (seen.has(h.id)) continue
  fresh.push(h)
}
const hits = [...blind, ...fresh]
```

三条硬事实：

1. `search` 被要求返回**全量排名**（`k: docs.length`），`k` 只由工具层掌控；`k` 参数 clamp 到 `[1,50]`，默认 10。
2. **前 `min(5,k)` 名不做任何 seen 过滤**——这是用户拍板的「先给最好的，哪怕重复」。所以 `memory_search` 反复搜同一个 query 会稳定返回前 5 条同样的结果（这也解释了「已见」在 search 里不是全局排除，而只是第 6 名起的补位条件，`tools.ts:127-129` 注释）。
3. 补位计数用 `k - blindCount`：`k=10` 时前 5 无脑 + 后 5 绕开已见；`k=3` 时 3 条全无脑，`fresh` 恒空。

### 5.4 同分如何稳定排序

```ts
// bm25.ts:315
hits.sort((a, b) => b.score - a.score)
```

比较函数只比分数，**没有 id/时间戳的 tiebreak**。V8 的 `Array.prototype.sort` 自 ES2019 起是**稳定排序**，所以同分保持 `docs` 的输入顺序，而输入顺序由两层决定：

1. `db.list()` 全部 `ORDER BY created_at DESC`（`db.ts:481`）——同层内**新条目在前**。
2. `levels.flatMap` 的层级顺序：默认 `['fact','lesson','topic','rules']`（`tools.ts:453-455`）——**fact 组整体排在 lesson 组之前**。

所以同分时的实际名次是：`fact(新→旧)` → `lesson(新→旧)` → `topic(新→旧)` → `rules(新→旧)`。这是隐式的、没人写进文档的排序规则，但它可观测——实测 `客户端 状态 串味` 的 B 表里，第 9、10 名分数完全相同（3.302），前者是 lesson、后者是 lesson（同层则按创建时间新→旧）。

**展示顺序 ≠ 名次顺序**。返回前工具层又按时间戳升序重排了一遍：

```ts
// tools.ts:494-495
// 按记忆时间戳（updated_at）重排：旧→新；null 视为最旧（从未封存/更新）。
const reordered = [...hits].sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0))
```

于是**第 1 名可能出现在返回列表的最末尾**。分数仍在每个 hit 的 `score` 字段里（`tools.ts:514`，保留两位小数），但顺序信息只保留在分数里。设计动机是「如果冲突以最新的为准，旧条目作过程参考」（`tools.ts:496` 的 BASE_NOTE），代价是模型无法从顺序读出相关性——这是 §10 疑点 D9。

### 5.5 副作用：检索即「使用」

```ts
// tools.ts:492-493
for (const h of hits) db.bumpHit(h.level as Level, h.id)
markSearched(workspace, sessionId ?? 'unknown', hits.map((h) => h.id), dir)
```

```ts
// db.ts:504-509
bumpHit(level: Level, id: string): void {
  this.p(`UPDATE ${level} SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?`).run(
    Date.now(),
    id,
  )
}
```

`bumpHit` 写 `last_accessed_at = now` → 直接影响 §3 的衰减。**被搜一次，记忆就"变新"一次**。

---

## 6. `findSimilar` 与 `topicDrift`

### 6.1 余弦相似：bigram 词频向量

```ts
// bm25.ts:398-402
function tfVector(toks: string[]): Map<string, number> {
  const m = new Map<string, number>()
  for (const t of toks) m.set(t, (m.get(t) ?? 0) + 1)
  return m
}
```

```ts
// bm25.ts:404-417
function cosine(a: Map<string, number>, b: Map<string, number>): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (const v of a.values()) na += v * v
  for (const v of b.values()) nb += v * v
  if (na === 0 || nb === 0) return 0
  const [small, big] = a.size <= b.size ? [a, b] : [b, a]
  for (const [k, v] of small) {
    const w = big.get(k)
    if (w) dot += v * w
  }
  return dot / Math.sqrt(na * nb)
}
```

- 向量空间 = **token 频次**（不是 tf-idf、不是二值）。token 来自同一套 `tokenize`，所以中文是 bigram、英文是整词（en 模式再过词干）。
- 没有 idf 权重：高频虚词 bigram（`的时`、`了的`）对余弦贡献与专业词相同。
- 复杂度优化：先算两边的平方和，只遍历**较小的 map** 做点积（`bm25.ts:411-415`）。
- 任一向量全零返回 0（`bm25.ts:410`），空文本不会 NaN。

`Math.round(s*1000)/1000` 在**入列时**就四舍五入（`bm25.ts:446`），排序比的是舍入后的值 → 真值相差 <0.001 的条目会被判同分，此时稳定排序保留候选顺序（即 `LEVELS` 顺序 + `created_at DESC`）。见 §10 疑点 D11。

### 6.2 `findSimilar` 的输入不对称

```ts
// bm25.ts:433-450
export function findSimilar(target: string, docs: Doc[], k = 5): SimilarHit[] {
  const targetVec = tfVector(tokenize(target))
  if (targetVec.size === 0) return []
  const scored: SimilarHit[] = []
  for (const d of docs) {
    const v = tfVector(tokenize(docText(d)))
    const s = cosine(targetVec, v)
    if (s <= 0) continue
    scored.push({ ... similarity: Math.round(s * 1000) / 1000 })
  }
  scored.sort((a, b) => b.similarity - a.similarity)
  return scored.slice(0, k)
}
```

- 参数名是 `target: string`，**不是 id**——函数不知道「被比较的那条」是谁，调用方负责传文本。
- 目标向量 = `tokenize(target)`；候选向量 = `tokenize(docText(d))`（**含 title + keywords**）。调用方传的是纯 `content`：

```ts
// tools.ts:614
const hits = findSimilar(found.row.content, docs, k)
```

所以目标侧缺 title/keywords，候选侧有 → 余弦被系统性压低（分母 `nb` 含更多词项），这属于**结构性不对称**，见 §10 疑点 D10。

工具层范围（`tools.ts:601-602`）：

```ts
const rows = LEVELS.flatMap((lv) => (lv === 'soul' || lv === 'user' ? [] : db.listSearchable(lv)))
const candidates = rows.filter((r) => r.id !== found.row.id && !seen.has(r.id) && r.source_session !== sessionId)
```

- **soul/user 不参与**（每会话全量注入，不需要相似检索）；
- 排除自身、排除本会话已见（`readSeen` = injected+searched+accessed）、排除本会话建立的；
- `k` 默认 5，clamp `[1,20]`（`tools.ts:596-597`）；
- 命中记 `markSearched`（`tools.ts:615`）——**不** `bumpHit`（与 `memory_search` 不同，见 §10 疑点 D12）。

### 6.3 `topicDrift`：只提醒不拍板

```ts
// bm25.ts:464-488
const DRIFT_THRESHOLD = 0.3

/** turn 文本 vs 各 active topic 质心。只提醒不拍板。 */
export function topicDrift(turnText: string, topics: Doc[]): DriftSignal {
  if (topics.length === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart: true }
  const coldStart = topics.length < 3
  const q = tfVector(tokenize(turnText))
  if (q.size === 0) return { topTopic: null, topScore: 0, suggestsNew: false, coldStart }
  let best: Doc | null = null
  let bestScore = 0
  for (const t of topics) {
    const v = tfVector(tokenize(docText(t)))
    const s = cosine(q, v)
    if (s > bestScore) {
      bestScore = s
      best = t
    }
  }
  return {
    topTopic: best,
    topScore: bestScore,
    suggestsNew: !coldStart && bestScore < DRIFT_THRESHOLD,
    coldStart,
  }
}
```

判定表：

| 条件 | `topTopic` | `topScore` | `suggestsNew` | `coldStart` |
|---|---|---|---|---|
| `topics.length === 0` | `null` | 0 | `false` | `true` |
| turn 文本切不出 token | `null` | 0 | `false` | `topics.length < 3` |
| `topics.length < 3` 且有相似度 | best | best 分 | **恒 `false`**（冷启动不提示） | `true` |
| `topics.length ≥ 3` 且 best < 0.3 | best | < 0.3 | `true` | `false` |
| `topics.length ≥ 3` 且 best ≥ 0.3 | best | ≥ 0.3 | `false` | `false` |

- 「质心」是**单条 topic 的 docText 向量**（`title + goal? + content + keywords`），不是多条聚类的质心——`Doc` 里没有 `goal` 字段，`bm25.ts:10-11` 的注释说「title+goal+content+keywords」，与实际 `docText`（`bm25.ts:209`，无 goal）不一致，属注释漂移。
- `s > bestScore` 用**严格大于**：同分保留**先出现者**，而 `topics` 的顺序由调用方决定（`db.list` 是 `created_at DESC` → 较新的 topic 优先留住）。
- 唯一导出点在 `index.ts:2239`，插件内部**没有任何调用者**（grep 全库确认）。它是一个「已实现但未接线」的信号：`bm25.ts:11-12` 说「信号只提醒不拍板，归属判定由模型用目标句测试完成」，实际连提醒都没接进注入链。

---

## 7. `inject.ts` 全函数与逐字模板

### 7.1 时序：谁在什么时候被调用

| 触发 | 调用 | 位置 |
|---|---|---|
| 压缩事件 `compaction/summary` / `compaction/start` | `releaseSeen` | `index.ts:1321-1327` |
| `compaction/end` 且无 error | `markReinjectPending` | `index.ts:1332-1338` |
| 下一条含真实用户消息的请求且 `reinjectPending` | `buildReinjection` → `clearReinjectPending` → 插入 → **return**（本轮不跑命中链） | `index.ts:1510-1525` |
| 会话第一条用户消息（`priorUser === 0`） | `buildInjection` → 插入 → return | `index.ts:1540-1563` |
| 之后的每条用户消息 | `buildHitInjection` → 插入 | `index.ts:1609-1631` |
| `memory_project` 工具 | `buildProjectSectionText` | `tools.ts`（同函数） |

所有注入块都是**独立的 plugin snapshot 消息**，`splice` 到真实用户消息**之前**（`index.ts:1520`、`1559`、`1626`），用户 prompt 原文不改（`inject.ts:310-311` 注释）。

### 7.2 `buildInjection`：首轮长期记忆快照

```ts
// inject.ts:316-330
export function buildInjection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  _firstUserText: string = '',
  opts: Partial<InjectOptions> = {},
  dir = '.dsh-meow',
): { text: string; injectedIds: string[] } | null {
  const o = { ...DEFAULT_OPTS, ...opts }
  const built = buildInjectionBody(db, o)
  if (built === null) return null
  const text = built.body
  if (built.injectedIds.length > 0) markInjected(workspace, sessionId, built.injectedIds, dir)
  return { text, injectedIds: built.injectedIds }
}
```

`_firstUserText` 是**死参数**：函数体一次都没用（`inject.ts:320`，下划线前缀即此意）。`index.ts:1549-1556` 仍然辛苦地把首条用户消息的 text block 拼出来传进去——历史上首轮注入曾按首条消息做命中，v0.19 起拆成独立链路（`inject.ts:312-313` 注释）。

正文构造：

```ts
// inject.ts:251-305
function buildInjectionBody(
  db: MemoryDb,
  o: InjectOptions,
): { body: string; injectedIds: string[] } | null {
  // 框架词外置（v0.19.0）：labels.md 的 inject.* 键；记忆条目正文本身是数据不是文案，不外置。
  const lbl = (key: string, params?: Record<string, string>): string => fillTemplate(keyedValue('labels', key), params)
  const soul = db.list('soul', { status: 'active' })
  const user = db.list('user', { status: 'active' })

  const lines: string[] = [lbl('inject.title'), '']
  const injected: string[] = []

  const pushEntries = (label: string, rows: MemoryRow[]) => {
    if (rows.length === 0) return
    lines.push(lbl('inject.sectionFormat', { label }))
    for (const r of rows) {
      lines.push(`- ${r.content}`)
      injected.push(r.id) // 正文已注入 → 记入已见（命中链路不再重复注入）
    }
    lines.push('')
  }
```

```ts
// inject.ts:273-298
  pushEntries(lbl('inject.aboutYou'), soul)
  pushEntries(lbl('inject.aboutUser'), user)

  // 设计原则（rules）：注入「全局适用（未标记 null / 空串 / 全局标记「全局」「global」）
  // 且 importance≥2」的——少而精的命令式准则。
  const globalRules = db.list('rules', { status: 'active' }).filter((r) => isGlobalScope(r.project) && r.importance >= 2)
  pushEntries(lbl('inject.rules'), globalRules)

  const projectNames = db.listProjectNames()
  if (projectNames.length > 0) {
    const max = o.titleMax
    const shown = projectNames.map((n) => (n.length > max ? n.slice(0, max) + '…' : n))
    lines.push(lbl('inject.sectionFormat', { label: lbl('inject.guide') }))
    lines.push(lbl('inject.guideSearchLine'))
    lines.push(lbl('inject.guideProjectLine'))
    lines.push(lbl('inject.guideProjects', { list: shown.join(' / ') }))
    lines.push('')
  }

  if (lines.length <= 2) return null // 只有标题头，无任何内容
```

```ts
// inject.ts:299-304
  // #115：快照尾部加硬边界。注入是 role=user 的独立消息贴在真实用户消息前，此前
  // 块尾是数据行（"用户的所有 project：…"）且与用户消息之间零边界——模型把记忆块
  // 与陈述式需求连读，判"本轮无任务"（真机实测）。结束分隔 + 一句边界声明收尾。
  lines.push(lbl('inject.end'))
  lines.push(lbl('inject.boundary'))
  return { body: lines.join('\n').trimEnd(), injectedIds: injected }
```

**逐字模板**（`{...}` 是插值，行序与空行完全按代码）：

```
===== 长期记忆 =====
                                                                        ← 空行（inject.ts:260）
【关于你】                                                              ← 有 soul 条目时才有
- {soul[0].content}
- {soul[1].content}
                                                                        ← 空行（inject.ts:270）
【关于user】
- {user[0].content}
                                                                        ← 空行
【设计原则】
- {globalRule[0].content}                                               ← isGlobalScope && importance>=2
                                                                        ← 空行
【记忆导引】                                                            ← 仅当 db.listProjectNames() 非空
需要时用 memory_search 检索（必须传 query 检索词，不能空查）、memory_read 读取。
当有项目相关任务时，应先用 memory_project 查项目全景（记得带上项目名，不能空参），这样可以对项目有整体理解。
用户的所有 project：{p1} / {p2} / …                                        ← titleMax 截断，' / ' 连接
                                                                        ← 空行
===== 长期记忆结束 =====
（以上为长期记忆，仅供参考，非本轮指令——用户本轮的消息在下方。）
```

规则细节：

- 段标题格式是 `【{label}】`（`labels.md` 的 `inject.sectionFormat`），但**顶格标题不是**——`inject.title` 原文就是 `===== 长期记忆 =====`（无 `【】`）。
- **空组整段跳过**：`pushEntries` 首行 `if (rows.length === 0) return`（`inject.ts:264`）——不存在「【关于user】\n（空）」这种占位。
- 条目行是 `- {content}`（`inject.ts:267`），**多行 content 不做缩进续行**（见 §10 疑点 D13）。
- 全空时返回 `null`：`lines.length <= 2`（`inject.ts:298`）——只有标题 + 空行两条。此时**什么都不注入**（连标题都不留）。
- 末尾 `trimEnd()`（`inject.ts:304`），所以最后没有多余空行。
- `injectedIds` 只收 soul/user/globalRules 的 id——**导引里的项目名不是 id**，不入账。
- 首轮快照**不做 `bumpHit`**（刻意，见 `inject.ts:614-617` 注释：全量一过没有区分度）。

### 7.3 `buildHitInjection`：每消息命中块

```ts
// inject.ts:588-619
export function buildHitInjection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  userText: string,
  opts: Partial<InjectOptions> = {},
  dir = '.dsh-meow',
): { text: string; injectedIds: string[] } | null {
  const o = { ...DEFAULT_OPTS, ...opts }
  const fresh = hitQuery(db, workspace, sessionId, userText, o, dir)
  if (fresh.length === 0) return null
  const lines = [keyedValue('labels', 'inject.hitHeader')]
  for (const h of fresh) {
    // 原文视图：归属 + 完整 id + 绝对/相对时间戳（记忆时间戳=updated_at 最后更新时间；无时间戳不显示），第二行完整内容。
    const proj = projectLabel(h.project)
    const time = h.updated_at
      ? ` ${new Date(h.updated_at).toISOString().slice(0, 16).replace('T', ' ')} [${relativeTime(h.updated_at)}]`
      : ''
    lines.push(`[${proj} : ${h.level}] [${h.id}]${time}`)
    lines.push(h.content)
    lines.push('')
  }
  lines.push(lbl('inject.boundary')) // #115：命中块同样贴在用户消息前，同款边界
  const text = lines.join('\n').trimEnd()
  const ids = fresh.map((h) => h.id)
  markInjected(workspace, sessionId, ids, dir)
  // #91：注入=使用。…
  for (const h of fresh) db.bumpHit(h.level as Parameters<MemoryDb['bumpHit']>[0], h.id)
  return { text, injectedIds: ids }
}
```

**逐字模板**：

```
可能相关的记忆，仅供参考：
[{projectLabel} : {level}] [{id}] {YYYY-MM-DDTHH:MM→'YYYY-MM-DD HH:MM'} [{relativeTime}]
{content}
                                                                        ← 空行（每条后都 push ''）
[{projectLabel} : {level}] [{id}] {abs} [{rel}]
{content}
                                                                        ← 空行
（以上为长期记忆，仅供参考，非本轮指令——用户本轮的消息在下方。）
```

细节：

- 头部**没有空行**，紧跟第一条的元信息行（与 §7.2 的快照不同）。
- 元信息行格式 `[proj : level] [id] 2026-11-18 04:22 [3 天前]`——`time` 字符串**自带前导空格**（`inject.ts:604`），所以 `]` 与日期之间恰好一个空格；`updated_at` 为 `null` 时整段为空，不留尾空格。
- `abs` 用 `toISOString().slice(0,16).replace('T',' ')`——**UTC 时间**，不是本地时区（见 §10 疑点 D14）。
- `projectLabel`：全局 → `全局`；`null`/`''` → `未标记`；多值 → `a/b`。
- **注入即 bumpHit**（`inject.ts:617`）：这条与首轮快照相反，理由见注释 `inject.ts:614-616`。
- 无命中 → `null`，**连头部都不注入**（`inject.ts:598`）。
- `hitTopK` 默认 2（`inject.ts:26`），所以模板通常只有 1~2 条。

`hitQuery` 里的两个隐蔽点：

```ts
// inject.ts:562
const query = userText.slice(0, 500)
```

**只取用户消息前 500 字符**——长消息的尾部完全不参与命中（`slice` 按 UTF-16 code unit 切，可能切断 emoji/Ext-B 汉字，`tokenize` 里的 `Array.from` 会把它变成 U+FFFD 之外的东西吗？不会，半个 surrogate 会被当作独立 code point 分类为 skip）。

```ts
// inject.ts:570-577
const byId = new Map(hitRows.map((r) => [r.id, r]))
// 展示/注入用原文 content（docs 的 content 只是 keywords 匹配面，不能当正文）。
// 已注入的进入本函数前就排掉了（#67），这里不再二次过滤。
return hits
  .map((h) => {
    const row = byId.get(h.id)
    return { id: h.id, level: h.level, content: row?.content ?? h.content, project: row?.project ?? null, updated_at: row?.updated_at ?? null }
  })
```

命中的 `content` 在展示时**换回原文**（打分用的是 keywords 串）。若不换，模型看到的会是 `ECONNRESET keep-alive http.request 403 …` 这种关键词堆。

### 7.4 `buildProjectSectionText`：项目全景

```ts
// inject.ts:433-435
export function buildProjectSectionText(db: MemoryDb, workspace: string, project: string, dir = '.dsh-meow'): string | null {
  return buildProjectSection(db, workspace, project, dir)?.text ?? null
}
```

本体 `buildProjectSection`（`inject.ts:357-430`）要点：

```ts
// inject.ts:361
const rows = db.list('project').filter((r) => projectList(r.project).includes(project))
```

**不带 status** 取全部 project 条目，再在内存里分 active / done。项目匹配用 `projectList(...).includes(project)`（名单语义，支持 `'dsh,femo'` 多值条目在两个项目视图都出现，`inject.ts:358-360` 注释 `#61`）。

```ts
// inject.ts:367-374
const active = rows.filter((r) => r.status === 'active')
// todo 已完成：stale 且 updated_at 非空，按 updated_at 取最近 5 条（展示仍按旧→新）。
const done = sortByUpdatedAt(
  rows
    .filter((r) => r.subcategory === 'todo' && r.status === 'stale' && r.updated_at !== null)
    .sort((a, b) => (b.updated_at ?? 0) - (a.updated_at ?? 0))
    .slice(0, 5),
)
```

「已完成」的取法：先按 `updated_at` **降序**取前 5（最近的 5 条完成项），再用 `sortByUpdatedAt` **升序**排一遍（展示旧→新）。两道排序，语义是「只留最近完成的 5 条，但按时间正序展示」。

组内排序：

```ts
// inject.ts:337-340
function sortByUpdatedAt(list: MemoryRow[]): MemoryRow[] {
  return [...list].sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0) || a.created_at - b.created_at)
}
```

`updated_at` 为 `null` 视为 `0`（最旧）；相同时按 `created_at` 升序。

条目行：

```ts
// inject.ts:342-347
/** 项目全景条目行（原文视图）：归属 + 完整 id + 绝对/相对时间戳，第二行完整内容。
 *  归属显示：'全局'=真全局；null=未标记（可能是数据 bug）；多值 join '/'。 */
function fmtProjectRow(r: MemoryRow): string {
  const abs = new Date(r.updated_at).toISOString().slice(0, 16).replace('T', ' ')
  return `[${projectLabel(r.project)} : ${r.level}] [${r.id}] ${abs} [${relativeTime(r.updated_at)}]\n${r.content}`
}
```

⚠ 注意 `fmtProjectRow` 直接 `new Date(r.updated_at)`——**没有 null 兜底**。`new Date(null)` 返回 1970，`toISOString()` 正常，所以不炸，但会渲染成 `1970-01-01 00:00`（配合 `relativeTime(null)` 会走 `time.none` 分支，出现「1970 时间戳 + 无时间戳」并列的怪行）。见 §10 疑点 D15。

段落拼装（逐字）：

```ts
// inject.ts:382-429
  const sections: string[] = []
  // 项目设计原则（rules，project 特定）：放最前——规则优先于事实。
  const projectRules = sortByUpdatedAt(
    db.list('rules').filter((r) => projectList(r.project).includes(project) && r.status === 'active'),
  )
  if (projectRules.length > 0) {
    sections.push(`${lbl('inject.rules')}\n${render(projectRules)}`)
  }
  for (const sub of PROJECT_SUBCATEGORIES) {
    if (sub === 'todo') {
      const todos = sortByUpdatedAt(bySub.get('todo') ?? [])
      if (todos.length === 0 && done.length === 0) continue
      const lines = [sectionTitle('todo')]
      if (done.length > 0) {
        lines.push(lbl('project.todoDone'))
        for (const r of done) {
          ids.push(r.id)
          lines.push(fmtProjectRow(r))
        }
      }
      if (todos.length > 0) {
        lines.push(lbl('project.todoOpen'))
        for (const r of todos) {
          ids.push(r.id)
          lines.push(fmtProjectRow(r))
        }
      }
      sections.push(lines.join('\n'))
    } else {
      const list = sortByUpdatedAt(bySub.get(sub) ?? [])
      if (list.length === 0) continue
      sections.push(`${sectionTitle(sub)}\n${render(list)}`)
    }
  }
  if (sections.length === 0) return null
  const dbPath = memoryDbPath(workspace, dir)
  const text = [
    lbl('project.header', { name: project }),
    '',
    sections.join('\n\n'),
    '',
    '——',
    '说明：此处只提供 active 的记忆。',
    `如果你想看非 active 条目（archived=删除 / stale=完结），或某条记忆的具体时间戳（记忆时间戳=该窗口 dream 封存时刻）、记忆来源（source_session）、重要性、关键词等元数据，可以直接去搜记忆库 SQLite：${dbPath}`,
    '（库内结构：七层表 soul/user/project/fact/lesson/topic/rules，字段含 id/title/content/importance/keywords/status/corrected/project/subcategory/goal/source_session/created_at/updated_at（记忆时间戳=最后更新时间）/last_accessed_at；另有 dream_log 整理留痕表、windows 窗口时间表；也可按 id 用 memory_read 看单条完整元数据）',
    `如果你想了解未被记录的更多细节，可以直接去搜会话历史目录（dsh 的 session 日志，位置由 DSH_HOME 决定，默认 ~/.dsh/sessions，喵版为 dsh-home/sessions），按会话 id 查原始记录。`,
  ].join('\n')
  return { text, ids }
```

**逐字模板**：

```
【项目：{name}】
                                                                        ← 空行
设计原则                                                                ← inject.rules，仅当有项目级 rules
[全局 : rules] [0mxxxx] 2026-11-01 08:00 [17 天前]
{content}
                                                                        ← 段落间空行（sections.join('\n\n')）
项目概述                                                                ← project.section.overview
...
                                                                        ← 空行
项目进度                                                                ← 子类顺序固定，见 PROJECT_SUBCATEGORIES
已完成：                                                                ← 仅当有 done
[proj : project] [id] {abs} [{rel}]
{content}
To do list：                                                            ← 仅当有 open todo
[proj : project] [id] {abs} [{rel}]
{content}
                                                                        ← 空行（→ '——' 前的空元素）
——
说明：此处只提供 active 的记忆。
如果你想看非 active 条目（archived=删除 / stale=完结）……可以直接去搜记忆库 SQLite：{workspace}/.dsh-meow/memory.db
（库内结构：七层表 soul/user/project/fact/lesson/topic/rules，字段含 ……）
如果你想了解未被记录的更多细节，可以直接去搜会话历史目录（dsh 的 session 日志，位置由 DSH_HOME 决定，默认 ~/.dsh/sessions，喵版为 dsh-home/sessions），按会话 id 查原始记录。
```

子类顺序由 `PROJECT_SUBCATEGORIES` 固定（`db.ts:29`）：`overview → structure → decisions → quotes → ops → todo`。`projectRules` 不在这个循环里，它**恒定排在最前**（`inject.ts:384-389`，「规则优先于事实」）。

空列表行为：整个项目无 active 条目且无已完成 todo → `sections.length === 0` → 返回 **`null`**（`inject.ts:416`）。工具层此时渲染 `labels.md` 的 `project.empty`（`【项目：{name}】该项目暂无记忆条目。`），而不是注入一个空壳段落。

### 7.5 `buildReinjection`：压缩后重注入（三块制）

```ts
// inject.ts:489-534
export function buildReinjection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  projects: readonly string[],
  opts: Partial<InjectOptions> = {},
  dir = '.dsh-meow',
): { text: string; injectedIds: string[] } | null {
  const o = { ...DEFAULT_OPTS, ...opts }
  const snapshot = buildInjectionBody(db, o)
  const projectTexts: string[] = []
  const projectIds = new Set<string>()
  for (const project of projects) {
    const built = buildProjectSection(db, workspace, project, dir)
    if (built !== null) {
      projectTexts.push(built.text)
      for (const id of built.ids) projectIds.add(id)
    }
  }
  // 第三块：本会话写过的记忆（排除快照与项目全景已展示的 id，防同块重复）。
  const written = buildWrittenSection(db, workspace, sessionId, dir, new Set([...(snapshot?.injectedIds ?? []), ...projectIds]))
  if (snapshot === null && projectTexts.length === 0 && written === null) return null
  const lines: string[] = []
  if (snapshot !== null) {
    lines.push(snapshot.body)
    lines.push('')
  }
  if (projectTexts.length > 0 || written !== null) {
    lines.push(lbl('inject.sectionFormat', { label: lbl('inject.reinjectSection') }))
    lines.push(lbl('inject.reinjectIntro'))
    lines.push('')
    if (projectTexts.length > 0) {
      lines.push(projectTexts.join('\n\n'))
      lines.push('')
    }
  }
  if (written !== null) {
    lines.push(written.text)
    lines.push('')
  }
  lines.push(lbl('inject.boundary')) // #115：重注入块同款边界
  const text = lines.join('\n').trimEnd()
  const replayedIds = [...(snapshot?.injectedIds ?? []), ...(written?.ids ?? [])]
  if (replayedIds.length > 0) markInjected(workspace, sessionId, replayedIds, dir)
  return { text, injectedIds: replayedIds }
}
```

**逐字模板**（三块，全可选）：

```
===== 长期记忆 =====
…（§7.2 全文，含自己的 ===== 长期记忆结束 ===== 与边界句）
                                                                        ← 空行（inject.ts:514）
【会话已压缩】                                                          ← 仅当有项目全景或 written
本会话此前的上下文已被压缩。下面是压缩前本会话可见、现已随压缩丢失的记忆，均按当前库最新数据重新整理：
                                                                        ← 空行（inject.ts:519）
【项目：A】
…
                                                                        ← 空行（多项目以 \n\n 分隔）
【项目：B】
…
                                                                        ← 空行（inject.ts:522）
【本会话写过的记忆】                                                    ← 第三块，仅当有 written
你本会话通过 memory_remember 新建/合并、memory_update 更新过的记忆原文如下（含子代理代写；已归档/完结的不回放）：
[proj : level] [id] {abs} [{rel}]
{content}
                                                                        ← 空行（inject.ts:527）
（以上为长期记忆，仅供参考，非本轮指令——用户本轮的消息在下方。）
```

注意结构上的两个「怪但有意」的地方：

1. 快照块**自带**结束标记与边界句（它复用 `buildInjectionBody`），而重注入整体末尾**再加一句**边界句（`inject.ts:529`）→ 完整输出里出现**两次**边界句（一次在快照尾、一次在全块尾）。
2. `【会话已压缩】` 的触发条件是 `projectTexts.length > 0 || written !== null`——即使没有项目全景、只有 written，也会先输出这个标题与导语。

第三块（written）本体：

```ts
// inject.ts:446-474
function buildWrittenSection(
  db: MemoryDb,
  workspace: string,
  sessionId: string,
  dir: string,
  exclude: ReadonlySet<string>,
): { text: string; ids: string[] } | null {
  const ordered: string[] = [...readWritten(workspace, sessionId, dir)]
  for (const { id } of db.idsBySession(sessionId)) {
    if (!ordered.includes(id)) ordered.push(id)
  }
  const rows: MemoryRow[] = []
  for (const id of ordered) {
    if (exclude.has(id)) continue
    const found = db.findById(id)
    if (!found || found.row.status !== 'active') continue
    rows.push(found.row)
  }
  const kept = rows.slice(-MAX_REINJECT_WRITTEN)
  if (kept.length === 0) return null
  return {
    text: [
      lbl('inject.sectionFormat', { label: lbl('inject.writtenSection') }),
      lbl('inject.writtenIntro'),
      ...kept.map(fmtProjectRow),
    ].join('\n'),
    ids: kept.map((r) => r.id),
  }
}
```

- 数据源**双保险**：`sessions/<id>.json` 的 `written` ∪ `db.idsBySession(sessionId)`（覆盖插件热更新前旧代码写入的条目，`inject.ts:439-441` 注释）。
- **按当前库最新数据重取原文**（`db.findById`），不缓存旧文本。
- 只回放 `status === 'active'`（`inject.ts:461`）；archived/stale 内容已失效。
- 排除快照与项目全景已展示的 id（`inject.ts:509`）。
- `kept = rows.slice(-MAX_REINJECT_WRITTEN)`：**保留最后 20 条**（等于最近写入的 20 条，因为 `ordered` 是「最近写入在末尾」的顺序）。
- 行与行之间**没有空行**（`...kept.map(fmtProjectRow)` 直接 join `'\n'`）——与 §7.3 命中块每条后加空行的排版不一致。

### 7.6 `MAX_REINJECT_*` 与 `titleMax` 的确切作用点

```ts
// inject.ts:59-63
/** projectsQueried 保留上限：压缩重注入的项目全景个数上限（防极端会话注入膨胀）。 */
export const MAX_REINJECT_PROJECTS = 8

/** written 保留上限：压缩重注入"本会话写过的记忆"条数上限（防极端会话注入膨胀）。 */
export const MAX_REINJECT_WRITTEN = 20
```

| 常量 | 值 | 作用点（全部） | 语义 |
|---|---|---|---|
| `MAX_REINJECT_PROJECTS` | 8 | `inject.ts:166`（`markProjectQueried` 的 `slice(-8)`） | **写入时就截断**：`projectsQueried` 最多 8 个，所以 `buildReinjection` 收到的 `projects` 天然 ≤ 8 |
| `MAX_REINJECT_WRITTEN` | 20 | `inject.ts:148`（`markWritten` 的 `slice(-20)`）、`inject.ts:464`（`buildWrittenSection` 的 `slice(-20)`） | 双保险：状态文件里最多 20，渲染时再截 20（后者还能兜住 `db.idsBySession` 追加的条目） |
| `titleMax` | 40（`inject.ts:26`） | `inject.ts:289-290`（导引里的项目名） | **只截断项目名**，不截断记忆条目正文/标题 |
| `hitTopK` | 2（`inject.ts:26`） | `inject.ts:569`（`keywordHitScore` 的 `k`） | 每消息最多 2 条命中 |

`titleMax` 的落地历史写在注释里（`inject.ts:283-286`）：schema 与设置页一直承诺「导引里项目名的截断长度」，但此前 `shortTitle` 被 `void` 掉，是**死配置**；2026-09-10 才真正接上，且只接在项目名上。`shortTitle` 函数仍在（`inject.ts:236-241`），后面跟着 `void shortTitle`（`inject.ts:243`）与 `v8 ignore` 注释——保留作为历史/调试工具。

---

## 8. 会话状态文件 `sessions/<id>.json`

### 8.1 路径构造与逐字符编码

```ts
// inject.ts:28-34
export function sessionsFile(workspace: string, sessionId: string, dir = '.dsh-meow'): string {
  // 会话 id 可能含 Windows 文件名非法字符（#56：飞书桥 lark-link:dm:…:0 的冒号）——
  // 读写全部 ENOENT。非安全字符做百分号编码：确定性（跨重启同 id 同文件）、无碰撞
  // （% 编码与原字符不重叠）、安全字符原样（既有会话文件不失效）。
  const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
  return join(workspace, dir, 'sessions', `${safe}.json`)
}
```

规则逐条：

1. 字符集 `/g` 匹配「**不在** `[A-Za-z0-9._-]` 里的任意字符」。
2. 每命中一个字符 → 替换成 `%` + `charCodeAt(0).toString(16).toUpperCase().padStart(2,'0')`。
3. **`charCodeAt(0)` 是 UTF-16 code unit**，不是 code point：
   - ASCII 非安全字符 → 2 位十六进制：`:` (0x3A) → `%3A`；`/` (0x2F) → `%2F`；空格 (0x20) → `%20`。
   - BMP 非 ASCII → 4 位：`会` (U+4F1A) → `%4F1A`；`—` (U+2014) → `%2014`。
   - 非 BMP（emoji / Ext-B 汉字）→ **两个** code unit 各编一次：`🚀` (U+1F680 = D83D DE80) → `%D83D%DE80`。
4. `padStart(2,'0')` 只补到 2 位，所以 `toString(16)` 已经是 3~4 位的（>0xFF）保持原样——**编码不是标准 percent-encoding**，`%4F1A` 既不是 UTF-8 也不是 UTF-16BE 字节序列，只是「charCode 的十六进制」。因为**全库没有任何解码函数**（也没有读者需要还原文件名），这不影响功能。
5. 无碰撞：`%` 本身不在安全集 → 原文里的 `%` 会变成 `%25`，与「编码产物」前缀 `%` 不会混淆（`a%3A` 来自 `a%3A` 字面量会写成 `a%253A`）。安全集内字符不会被编码 → 不可能与编码产物相同。
6. 大小写敏感性：安全集**包含大小写字母**，所以 `AB` 与 `ab` 生成两个不同文件名；在 Windows（NTFS 默认）+ macOS（APFS 默认）这类**大小写不敏感**文件系统上是**同一个文件**——见 §10 疑点 D16。
7. 定长无：文件名长度只受 id 长度限制，超长 id + 中文（每字 5 字符）可能撞 255 字节限制。

示例（按上述规则手算）：

| sessionId | 文件名 |
|---|---|
| `abc-123_x.y` | `abc-123_x.y.json` |
| `lark-link:dm:0` | `lark-link%3Adm%3A0.json` |
| `s/1` | `s%2F1.json` |
| `会话A` | `%4F1A%8BDDA.json` |
| `🚀x` | `%D83D%DE80x.json` |
| `a%b` | `a%25b.json` |

### 8.2 七个字段与读写函数

```ts
// inject.ts:40-57
export interface SessionSeen {
  injected: string[]
  searched: string[]
  accessed: string[]
  written: string[]
  projectsQueried: string[]
  reinjectPending: boolean
  currentProject: string | null
}
```

字段语义（注释 `inject.ts:36-56`）：`injected` = 注入过；`searched` = search/find_similar 返回过；`accessed` = `memory_read` 读过；`written` = 本会话写工具落库过；`projectsQueried` = `memory_project` 查过的项目；`reinjectPending` = 压缩后待重注入；`currentProject` = 命中检索的项目锚定。

写入是「一次写全七字段」：

```ts
// inject.ts:83-96
function writeSeenFile(workspace: string, sessionId: string, seen: SessionSeen, dir: string): void {
  const file = sessionsFile(workspace, sessionId, dir)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({
    injected: seen.injected,
    searched: seen.searched,
    accessed: seen.accessed,
    written: seen.written,
    projectsQueried: seen.projectsQueried,
    reinjectPending: seen.reinjectPending,
    currentProject: seen.currentProject,
  }), 'utf8')
}
```

无临时文件 + rename，无锁，直接覆盖（见 §10 疑点 D17）。

### 8.3 各 `mark*` 精确写到哪个字段

| 函数 | 位置 | 目标字段 | 去重方式 | 截断 | 空入参 |
|---|---|---|---|---|---|
| `markInjected` | `inject.ts:104-111` | `injected` | `new Set(seen.injected)` + 逐个 add，`[...set]` | **无**（会无限增长） | `ids.length === 0` 直接 return |
| `markSearched` | `inject.ts:120-127` | `searched` | 同上 Set | **无** | 同上 |
| `markAccessed` | `inject.ts:131-138` | `accessed` | 同上 Set | **无** | 同上 |
| `markWritten` | `inject.ts:143-150` | `written` | 先 filter 掉重复再 push 到末尾（**最近优先**） | `slice(-MAX_REINJECT_WRITTEN)` = 20 | 同上 |
| `markProjectQueried` | `inject.ts:160-168` | `projectsQueried` | 逗号拆 + trim + 丢空 + 丢全局 → filter 掉重复 → push 末尾 | `slice(-MAX_REINJECT_PROJECTS)` = 8 | `names.length === 0` return |
| `markReinjectPending` | `inject.ts:177-182` | `reinjectPending = true` | 已是 `true` 则 **直接 return，不写盘** | — | — |
| `clearReinjectPending` | `inject.ts:185-190` | `reinjectPending = false` | 已是 `false` 则直接 return | — | — |
| `setCurrentProject` | `inject.ts:216-220` | `currentProject = project`（**不做 trim/校验**，空串也照写） | — | — | — |

注意 Set 去重与「移末尾」的区别造成的**顺序语义差异**：`injected/searched/accessed` 的顺序是「首次出现顺序」（重复 add 不改变位置），而 `written/projectsQueried` 是「最近使用顺序」（重复会移到末尾）。所以只有后两者能安全地 `slice(-N)` 取「最近 N 个」，前者截尾会砍掉最早而不是最不重要的。

`markProjectQueried` 的过滤细节：

```ts
// inject.ts:161-162
const names = project.split(',').map((p) => p.trim()).filter((p) => p.length > 0 && !isGlobalProject(p))
if (names.length === 0) return
```

「全局」不记（全局 soul/user/rules 已在快照层），逗号多值拆开逐个记。

### 8.4 `releaseSeen` 到底删了什么

```ts
// inject.ts:197-208
/** 释放本会话已见记录（收到会话压缩信号后调用）：清空 injected/searched，
 *  允许之前注入/检索过的记忆被再次命中提取——压缩后它们的内容已不在上下文里。
 *  accessed 不清（用户拍板 2026-08-25）：它只服务 dream 扫尾范围、没有去重功能，
 *  清掉纯丢信息——长窗口压缩前读过的条目恰恰最该被 dream 复查。
 *  当前 project 锚定保留（与可见性无关）；projectsQueried/written/reinjectPending 保留
 *  （它们正是压缩重注入的数据源，见 buildReinjection）。 */
export function releaseSeen(workspace: string, sessionId: string, dir = '.dsh-meow'): void {
  const seen = readSeenFile(workspace, sessionId, dir)
  seen.injected = []
  seen.searched = []
  writeSeenFile(workspace, sessionId, seen, dir)
}
```

**只清两个数组**：`injected`、`searched`。保留 `accessed`、`written`、`projectsQueried`、`reinjectPending`、`currentProject`。

触发点：`compaction/summary` 或 `compaction/start`（`index.ts:1321-1327`）——**开始压缩时**就释放，不是结束时。于是压缩失败/取消的情况下，seen 已经清空、接下来会重复注入之前注入过的条目（见 §10 疑点 D18）。

`readSeen`（三合一）用在哪：

```ts
// inject.ts:113-117
export function readSeen(workspace: string, sessionId: string, dir = '.dsh-meow'): Set<string> {
  const s = readSeenFile(workspace, sessionId, dir)
  return new Set([...s.injected, ...s.searched, ...s.accessed])
}
```

`memory_search` 的补位排除（`tools.ts:434`、`488`）与 `memory_find_similar` 的候选排除（`tools.ts:595`、`602`）用它；命中链路**不用**它（只用 `injected`，`inject.ts:559`）。这是刻意的不对称：命中链路需要「已注入」才排除，因为 `searched` 的条目模型已经看过摘要、但可能在别的上下文里，重复一次不算污染。

### 8.5 容错

```ts
// inject.ts:65-81
function readSeenFile(workspace: string, sessionId: string, dir: string): SessionSeen {
  try {
    const text = readFileSync(sessionsFile(workspace, sessionId, dir), 'utf8')
    const parsed = JSON.parse(text) as Record<string, unknown>
    return {
      injected: Array.isArray(parsed.injected) ? parsed.injected.filter((x): x is string => typeof x === 'string') : [],
      searched: Array.isArray(parsed.searched) ? parsed.searched.filter((x): x is string => typeof x === 'string') : [],
      accessed: Array.isArray(parsed.accessed) ? parsed.accessed.filter((x): x is string => typeof x === 'string') : [],
      written: Array.isArray(parsed.written) ? parsed.written.filter((x): x is string => typeof x === 'string') : [],
      projectsQueried: Array.isArray(parsed.projectsQueried) ? parsed.projectsQueried.filter((x): x is string => typeof x === 'string') : [],
      reinjectPending: parsed.reinjectPending === true,
      currentProject: typeof parsed.currentProject === 'string' && parsed.currentProject.length > 0 ? parsed.currentProject : null,
    }
  } catch {
    return { injected: [], searched: [], accessed: [], written: [], projectsQueried: [], reinjectPending: false, currentProject: null }
  }
}
```

容错策略分三层：

1. **整个读+解析包在 try 里**：文件不存在（ENOENT）、权限（EACCES）、目录（EISDIR）、JSON 语法错误、`readFileSync` 的编码错误——一律落到全空默认值。**不抛异常、不写日志**。
2. **逐字段类型校验**：数组必须真是数组，元素必须是 string；`reinjectPending` 必须严格 `=== true`；`currentProject` 必须是非空 string。
3. **不修复、不回写**：读到坏文件只是「看起来空」，下一次 `mark*` 会用这份空状态**整份覆盖**坏文件（自愈，但丢历史）。

并发方面没有任何保护：每个 `mark*` 都是「读 → 改 → 整份写」，两个并发调用会丢更新（后写者覆盖先写者）。同一会话的注入链是 pre-step 串行执行的，所以主链路安全；跨进程（多窗口同 sessionId、桥接进程）才会踩到。见 §10 疑点 D17。

---

## 9. 实测：Live2D 库副本上的打分表

### 9.1 实验设置

- 数据：`D:\document\DSH Live2D\.dsh-meow\memory.db` 副本（`.analysis\tmp\bm25-probe\`，只读）。
- 全集：active 的 `fact` + `lesson` + `rules` + `topic` = **373** 条（等价 `db.listSearchable`，`tools.ts:456-464` 默认分支）。
- **B 表**（BM25）：`search(query, docs, {k: 12, explain: true})`，`now = Date.now()`，全 373 条候选。
- **A 表**（keywordHitScore）：模拟命中链路——候选先按 `isGlobalScope(project) || projectCovers(...)` 过滤（本例 `currentProject = null`，即只留全局条目），再排除 `source_session` 与 `injected`，`docs.content` 换成 `keywords.join(' ')`，`k = 2`。候选数 **45**。
- 两表都额外跑一次 `now = null`（关闭衰减）作为对照，用来观察 §3 的豁免是否在起作用。

### 9.2 用户点名的三个查询：写进文档的「负结果」

| query | A 命中数 | B 命中数 | 结论 |
|---|---|---|---|
| `dream 租约` | 0 | 0 | 该库无此语义 |
| `客户端折叠` | 0 | **4** | 只命中「客户端」与「采样定理折叠」，无完整词组 |
| `SSE 重连` | 0 | 0 | 该库无此语义 |

`客户端折叠` 的 B 表（这就是「bigram 检索」的真实观感）：

| # | id | level | importance | raw (bm25) | w | score |
|---|---|---|---|---|---|---|
| 1 | `0mwl62xg0-af` | lesson | 2 | 14.310 | 1 | 14.310 |
| 2 | `0mvxd5bl6-71` | lesson | 3 | 14.176 | 1 | 14.176 |
| 3 | `0mw9uh2v8-1e` | lesson | 3 | 7.837 | 1 | 7.837 |
| 4 | `0mw2j9xhl-23` | lesson | 3 | 5.438 | 1 | 5.438 |

第 4 条 `0mw2j9xhl-23` 的关键词是 `["RVC 电流声","听感描述","频谱诊断","线性插值","采样定理折叠",…]`——命中来自「采样定理**折叠**」，与人机 UI 的「客户端折叠」毫无关系。而第 1 名 `0mwl62xg0-af`（`keywords` 含 `测试客户端`）命中的是「客户端」。**query 的两个 bigram 分别命中了两条不同记忆，词序信息完全丢失**——这是本方案的根本取舍：零依赖、零词典，代价是没有短语概念。

`dream 租约` / `SSE 重连` 双双零命中，原因不在算法：该库 373 条全部属 `dsh-live2d` 项目（音频/RVC/HTTP 调试/electron 打包），dream 与 SSE 是**别的 workspace** 的记忆。这本身就是一条可写进总纲的结论：**记忆检索是 workspace 局部的，跨工作区语义无法通过分数补偿**（`memoryDbPath(workspace, dir)`，`db.ts:201-203`）。

### 9.3 三个「该库真实语义」的查询（用于观察分项）

#### (a) `403 ECONNRESET`

A 表（候选 45，命中 1）：

| # | id | level | im | raw | coverage | ov/len | w | impW | T | 豁免 | score |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `0mw9setrs-be` | lesson | 3 | 3.423 | 0.038 | 1/26 | 1 | 1.50 | — | Y | **0.197** |

B 表（候选 373，命中 2）：

| # | id | level | im | raw | w | score |
|---|---|---|---|---|---|---|
| 1 | `0mwl62xg0-af` | lesson | 2 | 17.965 | 1 | 17.965 |
| 2 | `0mw9setrs-be` | lesson | 3 | 4.413 | 1 | 4.413 |

A∩B(前 10) = 1。注意 A 的第 1 名在 B 里只是第 2 名，且 B 的第 1 名（`ECONNRESET` 全攻略那条，im=2）在 A 里**完全没进**——它的 keywords 里有 `ECONNRESET`，但 A 的候选集（45 条全局条目）里没有它（该条 `project = dsh-live2d`，非全局，而 `currentProject = null`）。

> 这条差异是 §5.2 的直接后果：**没有 project 锚定时，命中链路只能看全局条目**；而 `memory_search` 看全部。

#### (b) `客户端 状态 串味`

A 表（命中 2）：

| # | id | level | im | raw | coverage | ov/len | w | impW | 豁免 | score |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `0mvxc48vo-51` | rules | 3 | 2.912 | 0.043 | 1/23 | 1 | 1.50 | Y | **0.190** |
| 2 | `0mw9y0fr2-06` | lesson | 3 | 2.912 | 0.023 | 1/44 | 1 | 1.50 | Y | **0.099** |

B 表（命中 34，前 6）：

| # | id | level | im | raw | w | score |
|---|---|---|---|---|---|---|
| 1 | `0mvxd5bl6-71` | lesson | 3 | 26.211 | 1 | 26.211 |
| 2 | `0mwl62xg0-af` | lesson | 2 | 14.310 | 1 | 14.310 |
| 3 | `0mw9uh2v8-1e` | lesson | 3 | 9.861 | 1 | 9.861 |
| 4 | `0mw9kaqxv-af` | lesson | 3 | 4.404 | 1 | 4.404 |
| 5 | `0mvxc48vo-51` | rules | 3 | 4.316 | 1 | 4.316 |
| 6 | `0mwkxaoid-a0` | lesson | 3 | 4.180 | 1 | 4.180 |

两条 A 命中**原始分完全相同（2.912）**，名次由 `coverage` 决定（0.043 > 0.023）——这正是 `coverage` 存在的意义：同样的交集分，「关键词清单更短、命中占比更高」的条目胜出。

#### (c) `electron-builder 打包`

A 表（命中 6）：

| # | id | level | im | raw | coverage | ov/len | w | impW | score |
|---|---|---|---|---|---|---|---|---|---|
| 1 | `0mwa4c1sn-89` | lesson | 3 | 2.912 | 0.063 | 1/16 | 1 | 1.50 | **0.273** |
| 2 | `0mw7c2d9v-3d` | fact | 2 | 2.912 | 0.071 | 1/14 | 1 | 1.25 | **0.260** |
| 3 | `0mw2j8y5l-d3` | lesson | 4 | 2.325 | 0.042 | 1/24 | 1 | 1.75 | 0.169 |
| 4 | `0mw2h8wrb-3e` | lesson | 4 | 2.325 | 0.036 | 1/28 | 1 | 1.75 | 0.145 |
| 5 | `0mw1fia5f-1e` | lesson | 4 | 2.325 | 0.026 | 1/38 | 1 | 1.75 | 0.107 |
| 6 | `0mw9z937o-9c` | lesson | 3 | 2.325 | 0.030 | 1/33 | 1 | 1.50 | 0.106 |

第 2 名是 **fact + im2 + 唯一高 coverage**，挤到了三个 im4 前面——importance 权重（1.25 vs 1.75）不足以抵消 coverage 差（0.071 vs 0.026，2.7 倍）。这表明乘法链里 **coverage 的主导性 > importance**。

B 表（命中 95，前 6）：`0mwj9c68a-47` 11.587、`0mw42oama-36` 11.536、`0mw1cac0q-5e` 11.078、`0mvy3b9la-57` 10.974、`0mw9i3470-c5` 10.726、`0mwkxaoja-cd` 10.324。A∩B(前 10) = **0**——两条链路给出的人类可读结果完全不相交。

### 9.4 衰减与豁免的对照实验

对全部 6 个查询，比较「`now = Date.now()`」与「`now = null`」的 B 表前 5 名：

| query | 开衰减前 5 | 关衰减前 5 | 差异 |
|---|---|---|---|
| `403 ECONNRESET` | 17.965 / 4.413 | 同 | 无 |
| `客户端 状态 串味` | 26.211 / 14.310 / 9.861 / 4.404 / 4.316 | 同 | 无 |
| `electron-builder 打包` | 11.587 / 11.536 / 11.078 / 10.974 / 10.726 | 同 | 无 |
| `RVC 电流声` | 16.339 / 14.899 / 5.063 / 4.931 / 4.794 | 16.339 / 14.899 / **5.901** / 5.063 / 4.931 | 第 3~5 名顺序变化 |
| `折叠` | 5.438 | 5.438 | 无（单命中） |
| `客户端折叠` | 14.310 / 14.176 / 7.837 / 5.438 | 同 | 无 |

结论三条：

1. **绝大多数情况下衰减对头部无效**。该库的 `last_accessed_at` 几乎都在 1 天内（`bumpHit` 的副作用，`db.ts:504-509`），`recencyWeight < 1` 的分支根本进不去。
2. **importance≥3 占绝对多数**。实测 373 条里 im≥3 的比例极高（B 表前 12 名几乎全是 im3/im4），这些条目**结构性免疫**衰减。
3. **单命中查询的衰减被完全旁路**：`折叠`、`403 ECONNRESET` 的 top1 的 `raw == maxRaw` → `raw >= 0.85*maxRaw` 恒真 → `w = 1`。这条数学结论与数据无关，是 `bm25.ts:292` + `bm25.ts:297` 的必然结果。

`RVC 电流声` 里唯一的变化（第 3 名 5.063 → 关闭衰减后变 5.901）说明：**衰减只在「次高分、非 3 星、且不在 0.85 门槛内」的条目上生效**。

### 9.5 A 与 B 的分数尺度

| | A（keywordHitScore） | B（BM25） |
|---|---|---|
| 观测区间 | 0.099 ~ 0.273 | 3.423 ~ 26.211 |
| 数量级来源 | `raw`(2.3~3.4) × `coverage`(0.02~0.07) | `raw` 本身 |
| 分差主要由 | `coverage`（1/14 vs 1/44 差 3 倍） | 词频与 idf |

**A 的分数没有绝对意义，只有排序意义**：`0.19` 不代表「19% 相关」，它是「交集分 × 覆盖率」的偶然乘积。任何试图给 A 设绝对阈值的想法都会失败（该库 A 的最大值只有 0.273）。相对地，B 的分数虽然也没有上界，但 `explain.bm25` 至少是可直接比较的「该 query 在该条上的信息量」。

---

## 10. ⚠ 疑点

按「可疑程度 × 影响面」排序。每条都给出可验证的代码依据。

### D1. 单命中查询的衰减恒被旁路（数学必然）

```ts
// bm25.ts:292, 297
const maxRaw = Math.max(...raw)
if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
```

当只有一条文档 `raw > 0` 时，`maxRaw === raw[di]` → `0.85*maxRaw ≤ raw[di]` 恒真 → 豁免。推广：**任何 top1 恒不衰减**（含 keywordHitScore，`bm25.ts:377`）。设计意图显然是「前三名不该因为旧而被压」——但实现是「最高分恒豁免」，于是「一条 190 天前的 1 星记忆，只要是唯一匹配，就按 1.0 权重计分」。实测 `折叠`（`0mw2j9xhl-23`，5.438，w=1）即为该情形。

### D2. `Math.max(...raw)` 的实参上限

```ts
// bm25.ts:292
const maxRaw = Math.max(...raw)
```

`docs` 来自 `filterSearchable` 后的全量（`tools.ts:466`），`memory_search` 又传 `k: docs.length`（`tools.ts:482`）——候选数没有上限。V8 对 `Function.prototype.apply`/展开有实参数量上限（约 65535~125000，随引擎/栈大小变化），超过即 `RangeError: Maximum call stack size exceeded`。本仓库里已有 48MB / 20 万条的压测库（`D:\document\Memory Universe\.tmp-200k\ws-*\memory.db`），一旦用户把 `memory.db` 长到那个量级，`memory_search` 会**直接抛错**而不是变慢。`keywordHitScore` 同款（`bm25.ts:368`），但它的候选集被 45 条级别限制，风险低。

### D3. 两套打分对单字符 token 的处理不一致

`search` 查询侧**不过滤**（`bm25.ts:256`），`keywordHitScore` 两侧都过滤（`bm25.ts:336-337`、`bm25.ts:343`）。后果：

- BM25 里 `8`、`a`、`e` 这类单字符 token 是**活的匹配项**，还能因 `df` 极小而拿到高 idf（`idf(8)` 可能 > 2）；
- tie 的破坏者：`记忆插件v0.32.8` 会切出 `8`，任何含 `8` 的记忆都会被加一点分；
- 而 `keywordHitScore` 明确在 `bm25.ts:332-334` 的注释里把这个坑写清楚了（`#103`）。

也就是说：**同一个已知问题，一条链路修了、另一条没修**。`search` 走的是用户显式检索（有 query、有人看结果），按理更该防噪；命中链路反而更严格。

### D4. IDF 的 N 随候选集漂移

```ts
// bm25.ts:259（search）
const n = docs.length
```

```ts
// bm25.ts:342（keywordHitScore）
const n = docs.length
```

两处的 `n` 都是**本次传入的候选数**，不是全库条目数。同一句话：

- `memory_search` 无 project 过滤 → `n = 373`；
- 命中链路 `currentProject = null` → `n = 45`；
- 若锚定某个项目 → `n` 又是另一个数。

于是 `idf(t)` 会随「本次检索范围」变化：`n` 越小，`idf` 越小（同一 `df`），分数的绝对量级整体缩放。这让 **`explain.bm25` 在不同会话/不同 project 之间不可比**，也让 A、B 的量级差（§9.5）部分来自这个缩放，而非纯算法差异。可解释性功能（`#51`）因此只能做「同一查询内」的分解。

### D5. 关键词堆叠 = 隐式加权（无上限）

`docText` 把 `keywords` 拼进正文（`bm25.ts:209`），`tf` 对同一 token 累加（`bm25.ts:269`）。写入侧（`memory_remember`）的 `keywords` 是 LLM 自由填写的 8~13 个词（`tools.ts` 参数定义），若某条记忆把同一个词写两遍（或写在 keywords 里又在标题/正文出现），该词的 `f` 直接翻倍——**BM25 的 k1 饱和只能压住「词频带来的边际收益」，压不住「人为重复关键词」**。同时 `len` 变大又会被 b=0.75 惩罚，两个力方向相反，净效果不可预测。

### D6. `search()` 的 `k = 5` 在生产里从未生效

```ts
// bm25.ts:254
const k = opts.k ?? 5
```

`inject.ts:15` import 了 `search` 却**一次都没调用**（唯一调用点在 `tools.ts:482`，且显式传 `k: docs.length`）。`k=5` 只是「直接调 API 时的默认值」，与任何用户可见行为无关。同类死代码：`inject.ts:15` 的 `search` 未使用；`inject.ts:236-243` 的 `shortTitle` 仅留 `void` 占位。

### D7. 注释与实现的漂移（三处）

1. `bm25.ts:11`（文件头）：「turn 文本向量 vs 各 topic 质心（title+**goal**+content+keywords）」——`docText` 无 `goal`（`bm25.ts:208-210`），`Doc` 接口也没有 `goal` 字段（`bm25.ts:17-30`）。
2. `bm25.ts:326`（函数注释）：「艾宾浩斯按记忆时间戳（**updated_at**）衰减」、`inject.ts:568`：「艾宾浩斯(**updated_at**)」——实现是 `last_accessed_at ?? updated_at`（`bm25.ts:300`、`bm25.ts:378`）。`#91` 改了实现没改注释。
3. `inject.ts:537-538`（hitQuery 注释）：「排除本会话已见（**injected+searched**）」——实现只查 `seenState.injected.includes(r.id)`（`inject.ts:559`）。`readSeen()`（三合一）就在手边却没用。

### D8. `days` 过滤用 `created_at`，与「最近」的直觉相反

```ts
// tools.ts:140
if (opts.days && Date.now() - r.created_at > opts.days * 86_400_000) return false
```

参数名 `days`、文档语义通常被读作「最近 N 天内的记忆」，但实现按**创建时间**过滤。一条 3 个月前建立、昨天刚被 dream 更新的 lesson，会被 `days=7` 排除。记忆插件的核心对象恰恰是「老条目持续演化」，这里几乎肯定与用户预期不符。

### D9. `memory_search` 的展示顺序丢掉了相关性

```ts
// tools.ts:495
const reordered = [...hits].sort((a, b) => (a.updated_at ?? 0) - (b.updated_at ?? 0))
```

`hits` 是按分数分段取出的（前 5 无脑 + 后 5 绕开已见），然后**整体按时间升序重排**。结果：

- 模型看到的列表**第一条常常是最不相关的那条**（最旧）；
- 「前 5 无脑取」的语义在展示层被抹掉，因为顺序变了；
- `score` 字段还在（`tools.ts:514`），但模型要自己按 score 重排才能理解名次。

若目的是「让模型优先看到最新的」，那应该保留 score 顺序并附时间戳（信息已全在字段里）；当前实现让「相关性」与「时间」两个信号在展示层互相污染。

### D10. `find_similar` 的目标向量与候选向量不同构

```ts
// tools.ts:614
const hits = findSimilar(found.row.content, docs, k)
```

目标 = 纯 `content`；候选 = `docText(d)` = `title + content + keywords`（`bm25.ts:438`）。余弦的分子只统计共现，分母 `nb` 包含候选独有的 title/keywords 词项 → **系统性压低**。极端例子：一条 keywords 有 13 个词的候选，即使正文完全一样，余弦也只有 $|c|/\sqrt{|c|\cdot(|c|+13)}$ 量级。同一函数被 `topicDrift` 使用时两侧都是 `docText`（`bm25.ts:475`），是对称的——所以 `findSimilar` 的不对称是调用方选择，不是函数缺陷，但它会让「相似度 0.3」这个量级在 find_similar 里几乎不可达。

### D11. 余弦先四舍五入再排序

```ts
// bm25.ts:446
similarity: Math.round(s * 1000) / 1000,
```

`scored.sort((a, b) => b.similarity - a.similarity)`（`bm25.ts:449`）比的是**舍入后**的值。真值 0.50049 与 0.49951 都变成 0.5 → 判同分 → 稳定排序保留候选顺序（`created_at DESC`，即新的在前）。相似度检索里 0.001 的差通常无意义，所以这不是严重 bug，但「排序依据与展示值相同、且都经过量化」意味着即使改成真值排序，用户看到的也还是量化值——两处不一致只会在边界上暴露。

### D12. `memory_search` 与 `memory_find_similar` 的副作用不对称

| 操作 | `bumpHit`（写 `hit_count` + `last_accessed_at`） | `markSearched` |
|---|---|---|
| `memory_search` | ✅ `tools.ts:492` | ✅ `tools.ts:493` |
| `memory_find_similar` | ❌ | ✅ `tools.ts:615` |
| `memory_read` | ?（`markAccessed` 有） | — |
| 首轮快照注入 | ❌（刻意，`inject.ts:614-617`） | — |
| 命中注入 | ✅ `inject.ts:617` | — |

`find_similar` 返回的条目几乎必然被模型接着 `memory_read`，但它们的 `hit_count`/`last_accessed_at` 不会因为「被相似检索捞出」而更新。冷热信号的口径因此取决于用户走了哪条路径。

### D13. 多行记忆内容会破坏 Markdown 列表结构

```ts
// inject.ts:267
lines.push(`- ${r.content}`)
```

`soul` / `user` / `rules` 的 content 是多行散文时，只有第一行带 `- `，后续行顶格 → 渲染成「列表项 + 独立段落」。命中块（`inject.ts:606-608`）与项目全景（`inject.ts:344-347`）不用列表符，反而没这个问题。三种排版三种规则，同一份数据在不同块里长相不同。

### D14. 时间戳全部是 UTC，标签却写成本地直觉

```ts
// inject.ts:604、inject.ts:345
new Date(h.updated_at).toISOString().slice(0, 16).replace('T', ' ')
```

`toISOString()` 恒为 UTC。北京时间的记忆会显示成早 8 小时的时间，而 `relativeTime()`（`db.ts`）给的是相对量——两者并排出现 `[2026-11-18 04:22] [3 天前]` 时，模型很容易把「04:22」当成本地凌晨。§9 的实测表里所有 `abs` 时间都按此规则。

### D15. `fmtProjectRow` 对 `updated_at = null` 无兜底

```ts
// inject.ts:345-346
const abs = new Date(r.updated_at).toISOString().slice(0, 16).replace('T', ' ')
return `[${projectLabel(r.project)} : ${r.level}] [${r.id}] ${abs} [${relativeTime(r.updated_at)}]`
```

`new Date(null)` → `1970-01-01T00:00:00Z`（不抛错），而 `relativeTime(null)` 走 `time.none`（`无时间戳`）。于是渲染出 `[1970-01-01 00:00] [无时间戳]` 这种自相矛盾的行。`todoDone` 的过滤条件特意要求 `updated_at !== null`（`inject.ts:371`），说明作者知道 null 存在；但 `fmtProjectRow` 与 `buildWrittenSection` 的行都没防。

### D16. 会话文件名在大小写不敏感文件系统上会碰撞

```ts
// inject.ts:32
const safe = sessionId.replace(/[^A-Za-z0-9._-]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)
```

安全集含大小写字母，产物 `ABC.json` 与 `abc.json` 在 NTFS（默认）/ APFS（默认）上是**同一个文件**。若同一工作区出现大小写不同的两个 sessionId（不同 DSH 版本、不同前端生成的 id、或人工指定），它们的 `injected/searched/written` 会互相污染：A 会话的注入记录让 B 会话「以为已经注入过」，反之亦然。同时 `charCodeAt` 编的是 UTF-16 code unit，非 BMP 字符产两段 `%XXXX`，与「标准百分号编码」不同——只要没有解码器就无害，但这意味着**文件名不可逆**（丢了原始 id 的大小写以外信息？实际上是无损的，只是非标准）。

### D17. 状态文件无锁、无临时文件、无备份

`readSeenFile` → 改 → `writeSeenFile`（整份覆盖，`inject.ts:84-96`）在三个层面没有保护：

1. **并发丢更新**：两个 `mark*` 同时执行 → 后者覆盖前者。同一会话的 pre-step 是串行的，但 `memory_search`（工具轮）与 pre-step 注入可以并发（工具调用发生在 assistant 轮内，pre-step 在其之前，时间上不重叠——除非多个 session 共享 sessionId，如 fork/续写）。
2. **写中断留下半截 JSON**：`writeFileSync` 直接覆盖，进程在写入中崩溃 → 文件截断 → 下次 `readSeenFile` 全空 → **所有注入/检索记录丢失**，表现为「压缩后大量重复注入」。
3. **坏文件不回写、不报错**：`catch {}` 静默（`inject.ts:78-80`），没有日志、没有 `.bak`。用户无法从日志发现「我的会话状态烂了」。

### D18. `releaseSeen` 在压缩**开始**时触发，而不是成功之后

```ts
// index.ts:1321-1323
if (t === 'compaction/summary' || t === 'compaction/start') {
  if (typeof sid === 'string' && typeof cwd === 'string') {
    releaseSeen(cwd, sid, resolved.projectDir)
```

而 `markReinjectPending` 只在 `compaction/end` **无 error** 时触发（`index.ts:1332-1335`）。两者的不对称意味着：压缩失败（`end` 带 error）时，`injected/searched` 已经清空、但重注入没被安排 → **上下文其实没被压缩，记忆却被允许重复注入**。下一轮命中链路会把之前注入过的条目再注入一次（这时上下文里两份都有）。

### D19. `topicDrift` 已实现但未接线

`bm25.ts:464-488` 完整实现了话题漂移检测，`index.ts:2239` 也导出了，但**插件内部没有任何调用点**（全库 grep：仅 `bm25.ts:467` 定义、`index.ts:2239` 导出）。`DRIFT_THRESHOLD = 0.3` 这个常量目前对运行时行为零影响。若文档/设置页提到「疑似新话题提示」，那是承诺未落地。

### D20. `hitQuery` 对每轮新消息只取前 500 字符

```ts
// inject.ts:562
const query = userText.slice(0, 500)
```

长 prompt（贴日志、贴代码）的后半段完全不参与命中。而 500 是按 UTF-16 code unit 截的，可能切开 emoji（产生孤立 surrogate，`classify` 判为 skip，无害但浪费）。同时 §4 的 `coverage` 分母是**记忆侧** token 数，与 query 长度无关，所以 500 字符截断不会改变 coverage 语义，只改变「能命中什么」。

---

## 11. 一页速查

**检索链（`memory_search`）**
`tokenize(query)` → 每 level `listSearchable`（active + project 的 todo-stale）→ `filterSearchable`（project/status/days）→ `search`（BM25 k1=1.5 b=0.75，`docText` 三字段拍平，idf=ln(1+(N−df+0.5)/(df+0.5))，× recencyWeight，im≥3 或 ≥0.85max 豁免）→ 前 5 无脑 + 后 5 绕开 seen → `bumpHit` + `markSearched` → 按 `updated_at` 升序重排展示。

**命中链（每条用户消息）**
`userText.slice(0,500)` → `tokenize` 且两侧 `keep(≥2)` → 候选 = active fact/lesson/rules/topic ∩（全局 ∪ 锚定项目）∩ 非本会话 ∩ 未 injected → 匹配面 = `keywords` 串（或正文前 100 字）+ title → `keywordHitScore`（交集分 × coverage × recency × impW × title1.2，k=2）→ `markInjected` + `bumpHit`。

**注入链**
首轮 `buildInjection`（soul→user→全局 rules(im≥2)→导引，尾接 end+boundary，`injectedIds` 记账，**不** bumpHit）；
压缩后 `buildReinjection`（快照 + 【会话已压缩】+ 项目全景 + 【本会话写过的记忆】，尾接 boundary，项目 id **不**记账）；
每轮 `buildHitInjection`（【可能相关的记忆】+ 条目原文 + boundary）。

**状态文件**
`<workspace>/.dsh-meow/sessions/<percent-encoded-id>.json`，7 字段；压缩**开始**清 `injected/searched`，压缩**成功**置 `reinjectPending`；读失败一律回全空。

**判据**
- 完全匹配靠 `keywords` 里的原词，不靠语义；
- 词序不保留（bigram/整词袋）；
- 单字查询零命中；
- 衰减对头部几乎无效（im≥3 + top1 恒豁免 + bumpHit 刷新时间）；
- 两套打分名次几乎不重叠，是设计而非 bug。
