## 4.6 ⚠ 疑点：模板承诺与代码实现的对账

先给结论：**11 份模板里，能被代码逐条验证的硬规则大多数是真的**——作者不是拍脑袋写的文档。真正的问题集中在两类：一是**文案承诺了代码没有的行为**（模型会照着做，然后发现做不通），二是**同一个规范在三语/两处模板里写法不同**（换语言就换规格）。

### D0 先确认「对得上的」六条（避免把整章读成挑错）

| 模板原文 | 代码 | 结论 |
|----------|------|------|
| 「默认 top 10 = 前 5 条无脑取 + 后 5 条绕开已注入/已检索」 | `blindCount = Math.min(5, k)`；`ranked.slice(0, blindCount)`；`for (const h of ranked.slice(blindCount)) if (seen.has(h.id)) continue`（`tools.ts:482-491`） | ✅ 逐字对应 |
| 「默认 top k = 10，可选 k = 1-50」 | `Math.max(1, Math.min(50, Math.round(kRaw)))`，缺省 10（`tools.ts:449`） | ✅ |
| 「返回按相关度取 top-k 后按记忆时间戳重排（旧→新）」 | `reordered.sort((a,b) => (a.updated_at ?? 0) - (b.updated_at ?? 0))`（`tools.ts:495`） | ✅ |
| 「窗口空闲 3 小时以上自动触发（北京时间峰时 9-12/14-18 及各自前 15 分钟不触发）」 | `idleMinutes: 180`、`suppressWindows` 09:00-12:00 / 14:00-18:00、`suppressLeadMinutes: 15`、`timeZone: 'Asia/Shanghai'`（`defaults.ts:34-42`）；`Date.now() - w.last_event_time < idleMinutes*60_000 → return`（`dream.ts:953`、`:1008`） | ✅ |
| 「首轮注入只注入 soul / user / 全局 rules（importance≥2）」 | `db.list('rules',{status:'active'}).filter(r => isGlobalScope(r.project) && r.importance >= 2)`（`inject.ts:280`） | ✅ |
| 「stale=完结（todo 完成 → stale 视为 done）；archived=删除」 | `status` 枚举与 `filterSearchable` 的 todo 分支 | ✅ 语义一致 |

也就是说：**检索、注入、调度这三块的行为文案是可信的**。下面 14 条是可信之外的部分。

### D1 `memory_find_similar` 的「余弦」与 `remember` 的「高度重复」不是一把尺子

- 文案（`tools.md` 第 38 行）：「按记忆 id 查找内容相似的条目（**bigram 词频向量余弦**）」，
  输出字段还写着「余弦相似度 0-1」（第 42 行）。
- 代码：`memory_find_similar` 走 `bm25.ts:428` 的 `findSimilar()`，内部 `cosine()`
  （`bm25.ts:404`）对 `tokenize()` 出来的 token 向量做余弦——token 既可能是 CJK bigram，
  也可能是整词。**所以「bigram 词频向量」这个描述对中文近似成立、对英文完全不成立**
  （英文走整词），而「余弦」是对的。
- 但 `memory_remember` 的去重用的是另一个函数：`tools.ts:179-187` 的 `similarity(a,b)` 是
  **bigram Jaccard**（`inter / (sa.size + sb.size - inter)`），阈值 `DEDUP_THRESHOLD = 0.8`
  （`tools.ts:189`），命中即合并（`tools.ts:285`）。
- **后果**：模型读到两个「相似度」会以为是同一口径，于是可能出现「find_similar 说 0.6 不像，
  remember 却把它合并了」的行为。文案没有一处提示这两者不同。

### D2 「不传 keywords 则自动 bigram 提取」——这个缺省行为不存在

- 文案（`tools.md` 第 14 行）：「手动指定关键词（反思/dream 轮要求提取 8-13 个内容词；
  **不传则自动 bigram 提取**）」。
- 代码：`required: ['content','project','keywords','importance']`（`tools.ts:198`），
  execute 里 keywords 为空立即 `throw L('remember.error.keywords')` 或
  `L('remember.error.keywordsEmpty',{received})`（`tools.ts:249-258`）。
  `extractKeywords(content, n=10)`（`tools.ts:167`）只在**旧条目迁移**路径用，不在新建路径。
- **后果**：模型若记住「不传会自动提取」，会省掉 keywords 参数 → 直接吃一条报错。
  这条文案描述的是**旧版本行为**（迁移期），没随 `required` 的收紧而更新。

### D3 「8-13 个关键词」是纯口头约定，没有任何校验

- 文案在四处出现：`system-guide` zh:40、zh:96，`tools` 第 6 行、第 14 行，`dream-atomic`
  第 9 条、`reflect` 的 keywords 段。数字固定为 8-13。
- 代码：`normalizeKeywords`（`tools.ts:72-105`）只做「数组 / JSON 数组文本 / 逗号分隔文本 →
  `string[]`」，**不检查数量、不检查长度、不去重、不检查是否含项目名**。
- **后果**：模型传 1 个关键词也能成功写入。写进库的条目在检索时召回面很窄，而用户看不到
  任何提示。这是全章「最像 bug 的设计」：唯一被重复四次的硬数字，代码里一次都没查。

### D4 `SLOT_PARAMS` 漏登记：两个占位符可以静默漏填

登记表（`prompt-loader.ts:74-80`）只覆盖 `reflect` / `dream-header` / `dream-topic` / `dream-project-summary` / `welcome-guide`。而实际含占位符的槽位有 8 个：

| 槽位 | 占位符 | 登记 | 漏填后果 |
|------|--------|------|----------|
| `dream-atomic` | `{list}` `{groupMarker}` | ❌ | 模板里留字面 `{list}`，模型不知道要整理哪几条 |
| `dream-topic` | `{groupMarker}` | 部分 | 组标记丢失 → 客户端切不动终稿（`client-client.ts:361`） |
| `dream-project-summary` | `{groupMarker}` | 部分 | 同上 |
| `first-create-notice` | `{dbPath}` | ❌ | 提示里没有库路径，等于废话 |

- 为什么会漏：`SLOT_PARAMS` 是**手写白名单**，不是「从模板里扫出来的」。新增槽位/新增
  占位符时没有机制强制同步（`SLOTS` 有注释要求「新增文案槽位须同步此清单」，
  `SLOT_PARAMS` 没有类似的强制）。
- 现有调用点都传了值，所以**当前不会触发**；风险在覆盖层——用户改 `dream-atomic.md`
  时写错一个占位符名，不会有任何报错。

### D5 `prompts/README.md` 与代码/实盘三处不符

| README 说法 | 实际 |
|-------------|------|
| 「Slots（9 个）」 | `SLOTS` 有 **11** 项 |
| 「`dream-atomic.md` 无占位符」 | 实盘 zh 版含 `{list}` 与 `{groupMarker}` |
| 覆盖层路径 `<home>/.dsh-meow/prompts/<lang>/` | 代码是 `join(activeHomeDir(),'prompts')`，默认目录由 `home-dir.ts` 决定，且可在设置页切换（`memory_home`），不是硬编码的 `.dsh-meow` |

README 不参与加载，但它**是社区语言包作者唯一的入口文档**。照着它写，会得到一个「少两个槽位、缺一个占位符、放错目录」的语言包。

### D6 「分词器会做 stemming」只在 en 语言包下成立，而 zh 模板说的是反话

- en/pt-br 模板（`system-guide` en:99-100、`reflect` en:28、`dream-atomic` en:15）反复说
  「the tokenizer stems English words」「stopwords retrieve nothing」。
- zh 模板（`welcome-guide`）说的是「BM25 分词自 v0.20.0 起与语言无关，任何语言的条目都能
  被检索到」。
- 代码：`tokenize()` 主干语言无关（CJK → bigram，字母数字 → 整词小写，`bm25.ts:56-80`），
  唯一分叉是最后一行 `return lang === 'en' ? normalizeEn(out) : out`（`bm25.ts:81`）；
  `normalizeEn` 做停用词 + Porter（`bm25.ts:113` 起）。
- **两边各说对一半**：en 的说法只在 `promptLang='en'` 时成立（这也意味着**切语言会改变
  检索行为**，而模板没提这一点）；zh 的说法忽略了 en 分支。真正的机制是「查询与条目是否
  落在同一个 token 空间」，跟 stemming 无关——中文条目 + 英文查询命中为零，是因为
  bigram 与整词两套 token 不重叠，不是因为没有词干还原。
- 这是本章认为**最该修的一处**：它让用户对「换语言会不会影响检索」得到相反的答案。

### D7 三个「全局」：写死的两处 + 可配置的一处

- `labels.md` 的 `project.global`（zh=`全局`，en=`global`）由 `globalProjectMarker()` 读取，
  **按语言缓存**（`db.ts:64-83`），改了要切语言或重启。
- `system-guide` zh:7 / zh:116、`tools` 第 6/9/23 行的「全局」是**模板正文里写死的字面量**，
  不随 labels 变（它们是整段槽位/键值文案，不是占位符）。
- 于是存在三种不一致路径：
  1. 覆盖层把 `labels.md` 的 `project.global` 改成 `全局适用`（或改 en 为 `global-wide`）
     → `isGlobalProject` 认新值，但 `system-guide` 仍教模型写「全局」/`global`；
  2. 切到 en 包 → labels 变 `global`，`system-guide` en 版也写 `global`，一致（这版对齐了）；
  3. 只覆盖 `system-guide.md` 不改 labels → 同理错位。
- 代码侧有兜底：`isGlobalProject` 同时认 `全局`、`global`、当前语言写法三种，容忍大小写与
  首尾空白（`db.ts:93-99`），所以「模型写错」不会让全局条目退化成假项目；但**文案层没有
  任何机制保证三处字面值同步**。

### D8 `dream-atomic` 末两句自相矛盾

文末连续两行：

> 不要调用其他工具。
>
> 一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。

`dream-project-summary` 是同样的结构（第 16 行「不要调用其他工具」，第 18 行「一轮可调用多个工具」）。作者的意图大概率是「**只调本任务相关的工具，但可以一次多发**」，但字面读是「别调工具」+「多调工具」。模型对末尾两句的注意力最高，而这两句恰好互相抵消——实践中常见的表现是模型只调一个工具就收尾，或者干脆不调工具直接输出结论。

建议改法（供后续维护参考）：合成一句——「本任务只用 `memory_*` 工具；可以在一轮里同时发多个调用，请一次做完」。

### D9 `dream-project-summary` 三语规格不一致（zh 是超集）

zh 11 条 vs en/pt-br 6 条，zh 独有的四项要求（5000 字上限、项目目录架构与 path 索引、近期/远期时序分层、「已完成的一句话带过」）在 en 里没有对应句。详见 §4.4.6。**后果**：同一份 dream 任务，中文窗口产出的是「带目录索引的分层总结」，英文窗口产出的是「一段概况」。这不是翻译差异，是**产出规格差异**。

### D10 `first-create-notice` 三语同哈希 = 漏译

三个语言包里这个文件 SHA256 完全相同（8 行 / 655 字节），en 与 pt-br 目录下放的是中文原文。详见 §4.4.8。**后果**：非中文用户第一次建库时收到一段中文提示，与周围的英文工具描述、英文 system-guide 语气断裂。

### D11 长段落里的关键约束容易被吃掉（可观测的注意力衰减）

`dream-atomic` 用 1948 字符塞了 14 条核查项 + 归档豁免 + 两句行为约束，`tools.md` 的`memory_remember.description` 用单行 500 余字塞了 5 件事。这两处的共同特征是**关键约束不在开头也不在结尾**：

- 「铁律：保留用户原话」在 `memory_remember.description` 的第 3/4 段（整行中后部）；
- 「8-13 个关键词」在 `dream-atomic` 第 9 条（14 条里偏后）；
- 「归档豁免」在第 14 条（最后一条，但前面已经堆了 13 条同类指令）。

这类位置的约束在长上下文里被遵守的概率明显低于开头/结尾（这是 prompt 工程的常识，也是本仓库把「逃生门」放在 `reflect` 最后一条的原因——作者知道末尾权重高）。**建议**：把铁律、8-13、归档豁免三句前置或重复一次。

### D12 文案里混入了「对人类读者说的话」

`memory_search.description` 里写着「结果构成（**用户拍板**）：默认 top 10 = …」。「用户拍板」是对改代码的人说的话（表示这是产品决议、别乱动），模型读到只会当成一段无关的元信息，占用注意力。同类还有 `labels.md` 顶部注释、`system-guide` 里「（用户拍板2026-08-22）」这类日期戳（出现在 dream 相关注释里）。这些注释在 .md 里本该只出现在`#` 行（解析时忽略），但 `用户拍板` 这一处是在**会被模型读到的值里**。

### D13 `{groupMarker}` 的契约只写在注释里

`groupMarker` 的取值是 `[meow-dream-group 2/4 原子记忆条目]`（`dream.ts:187`），客户端靠「AI 终稿首行是否原样携带它」来切分折叠条（`client-client.ts:361` 的注释）。这条契约在代码注释里写得很清楚，但在**模板层面只是一句「第一行必须原样包含组标记`{groupMarker}`」**——而且三份模板里它都没进 `SLOT_PARAMS`（D4）。如果覆盖层把`{groupMarker}` 删掉或写错位置，客户端不会报错，只会「切不动」：三组产出同条可见，第 2/3 组的产出埋在过渡话里（这正是 issue #95 修过的问题，注释里写了「此前第 2/3 组走steering 不渲染，产出埋没在过渡话里」）。

### D14 同一约束的三语三种口径（汇总）

| 约束 | zh | en | pt-br | 问题 |
|------|----|----|-------|------|
| fact 长度 | ≤60 字 | ≤30 words | ≤30 palavras | 单位不同，非等值换算 |
| topic 长度 | ≤300 字 | <=180 words | <=180 palavras | zh 容量约为 en 的 1.5 倍 |
| 项目总结总长 | ≤5000 字 | （无此约束） | （无此约束） | en 侧没有上限 |
| 全局标记 | 全局 | global | global | 与 labels 耦合，见 D7 |
| 示例项目名 | femo | femo | **femwa** | pt-br 拼错，模型会照抄出一个假项目 |
| 分词与语言 | 无关（任何语言都能检索） | 必须同语言 | 必须同语言 | 互斥，见 D6 |

### 4.6.1 优先级建议（如果要修）

1. **D2 + D3**（keywords 缺省行为与 8-13 无校验）：会直接导致「模型照文案做 → 报错」和
   「写进库的条目召不回」，且改动小（文案删一句 / 校验加一层）。
2. **D6**（分词语言论）：两份模板给出相反答案，用户据此决定「要不要换语言」，影响面最大。
3. **D4 + D13**（占位符与组标记不校验）：当前不触发，但覆盖层一改就静默坏，且坏法不可见。
4. **D8**（末两句自相矛盾）：一句话的修改，收益是 dream 的产出完整度。
5. **D9 / D10 / D14**（三语规格与漏译）：需要翻译工作量，但 pt-br 的 `femwa` 是十分钟能
   改完的。
