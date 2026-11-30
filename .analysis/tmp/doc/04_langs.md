## 4.4 三语对照：zh / en / pt-br

三个语言包目录结构完全同构：11 个同名文件。但「同构」只保证**键能对上**，不保证**规格一样**。这一节把差异分成三级：键集差异（致命）、语义差异（实质不同）、行文差异（翻译腔/单位）。

### 4.4.1 总表

| 槽位 | zh 行/字符 | en 行 | pt-br 行 | 差异等级 | 一句话 |
|------|-----------:|------:|---------:|----------|--------|
| `system-guide` | 118 / 3396 | 120 | 120 | **语义** | en/pt-br 多两条英文分词细则；`fact` 上限换了单位；全局标记换了字面值 |
| `reflect` | 30 / 998 | 31 | 31 | **语义** | en/pt-br 在 keywords 段多一条 stemming+stopword |
| `dream-header` | 9 / 252 | 9 | 9 | 翻译 | 逐行对应 |
| `dream-atomic` | 30 / 1948 | 30 | 30 | **语义** | 第 9 条内嵌了分词器说明 |
| `dream-topic` | 22 / 1170 | 22 | 22 | 翻译 | 逐行对应 |
| `dream-project-summary` | 18 / 1003 | 12 | 12 | **语义（大幅删减）** | en/pt-br 把 10 条压成 6 条，丢掉字数上限与目录分层 |
| `welcome-guide` | 12 / 613 | 12 | 12 | **语义冲突** | zh：分词与语言无关；en：条目必须与分词器同语言 |
| `first-create-notice` | 8 / 292 | 8 | 8 | **未翻译** | 三语文件 SHA256 完全相同（en/pt-br 目录里放的是中文文件） |
| `external-memory-notice` | 8 / 366 | 8 | 8 | 翻译 | 逐行对应 |
| `labels` | 52 行 / 50 键 | 50 键 | 50 键 | 键集一致 | 键名一一对应，缺/多均为 0 |
| `tools` | 74 行 / 48 键 | 48 键 | 48 键 | 键集一致 + 4 处语义 | 键名一一对应；单位、全局标记、示例项目名不同 |
| **合计** | **381 行 / 17668 字符 / 36781 字节** | 378 行 / 39251 字符 / 39738 字节 | 378 行 / 42852 字符 / 44422 字节 | | en +2 行，pt-br 最长（葡语展开） |

「同一份模板在 en 与 pt-br 行数完全相同」这件事本身是个信号：pt-br 是从 en **机械翻译**来的（连 en 新增的两条分词细则都照搬），而不是从 zh 独立成文。§4.4.7 与 §4.4.8 会看到机械翻译留下的两类硬伤：语义冲突与漏译。

### 4.4.2 段落级对照：`system-guide`

zh 是「一、记忆数据总览 / 二、你能用的记忆工具 / 三、记忆写作准则」三段。en 同样是三段（`[Memory system] meow-memory gives you cross-session memory.` 开头，第 7 行 level 定义，第 94 行 keywords 段，第 118-119 行 project 段），段序、条数、编号全部一一对应。差异只有三处，但三处都不是修辞：

| # | zh 原文位置 | en 原文 | 性质 |
|---|-------------|---------|------|
| 1 | `fact = 细碎的小事实（一句话直陈 ≤60 字）`（zh:8） | `fact = small atomic facts (one plain sentence, ≤30 words)`（en:8） | **单位不同**：60 个汉字 vs 30 个英文词。中文 60 字的信息量大致相当于英文 30–45 词，所以这是「近似对齐」而不是「等值换算」。中英混写的库里，同一条 fact 会得到两种红线的判定 |
| 2 | keywords 准则段**只有 6 条**（zh:94-99） | 多出两条：`Write keywords in their plain dictionary form — the tokenizer stems English words (running/ran -> run, caches -> cach), so a singular noun already matches its plural. Don't burn slots on both forms; spend them on distinct concepts instead.`（en:99）与 `Skip stopwords (the, and, is, with, ...) — the tokenizer drops them, so they retrieve nothing.`（en:100） | **能力差异**：这两条只有英文有意义（`normalizeEn` 只对 `lang==='en'` 生效，见 §4.6 D6）。zh 包里没写，因为中文侧确实没有 stemming 与 stopword 这回事——这是**按语言分叉的规格**，不是漏译 |
| 3 | `project 填"全局"`（zh:7、zh:116） | `take project "global"`（en:7）、`set project to "global"`（en:118） | **字面值不同，且与代码耦合**：`globalProjectMarker()` 读 labels 的 `project.global` 决定当前语言的标记字面值（zh=`全局`、en=`global`），`isGlobalProject` 同时认 `全局`/`global`/当前语言写法三种（`db.ts:93-99`）。所以这一处三语差异是**必须**的。但 system-guide 里的「全局」是**写死的正文**，不随 labels 变——覆盖层只改 labels 不改 system-guide 时，两处字面值会不一致（D14） |

### 4.4.3 段落级对照：`tools`（48 键）

48 个键名三语完全一致（`<tool>.description` / `.param.*` / `.out.*`），所以**不会因为换语言而缺键 throw**。差异集中在 4 个键的值里：

| 键 | zh | en | pt-br |
|----|----|----|-------|
| `memory_remember.param.content` | `fact/lesson 一句话 ≤60 字；topic ≤300 字` | `one sentence <=30 words; topic <=180 words` | 同 en 结构（`<=30 palavras` / `<=180 palavras`） |
| `memory_remember.param.project` | `全局适用的信息填"全局"` | `use "global" for globally applicable information` | 同 en |
| `memory_remember.param.keywords` | `不传则自动 bigram 提取` | `auto bigram extraction when omitted`（同义） | 同 en |
| `memory_remember.param.description`（示例项目名） | `项目名如 femo/meow-memory/meow-eyes/dsh` | `e.g. femo/meow-memory/meow-eyes/dsh` | **`femwa/meow-memory/meow-eyes/dsh`**；另一处 `"dsh,femwa"` |

pt-br 把用户的真实项目名 `femo` 拼成了 `femwa`（`tools.md` 第 6、9、23 行共 3 处，en 与 zh 都是 `femo`）。这不是排版错误——`memory_remember.param.project` 的示例是模型「照抄」的模板，葡语用户写出的 project 字段会带一个不存在的项目名，然后那个项目会真的在 `projectList` 里长出来，`memory_project` 也会为它建一个空段落。**示例值也是规格的一部分。**

另一处值得一提的行文差异：`memory_remember.description` 在 zh 里是一整行 500 余字的长句（参数、level 分类、铁律、去重、成功回执五件事挤在一行），en/pt-br 同样是单行超长句，只是更啰嗦（英文天然长 20–30%）。这行是模型读工具定义时最先看到的东西，密度过高导致模型只会记住开头与结尾（§4.5.2 分析）。

### 4.4.4 段落级对照：`reflect`

zh 30 行、en 31 行。段序：

1. 标题 + 「回顾聊天历史」（zh 2 行 / en 2 行）
2. `[1]` 上次反思以来有没有新东西要记：`{projectList}` 在段首句里（zh / en 同位置）
3. `[2]` 回看本上下文注入过的记忆、判断要不要更新（4 小条：过时 → 改；错/误导 → 改或
   archived；todo/topic 完成 → stale；注入时机不合理 → 关键词不准）
4. `[3]` 写作通用要求（写作规则在 system prompt、keywords 标准、最后一问「没事就说
   no memory needed」）
5. 结尾固定句「一轮可调用多个工具…」

差异只有一条：en 在 `[3]` 的 keywords 段多一行`Plain dictionary form: the tokenizer stems English words, so a singular noun already matches its plural; skip stopwords, they retrieve nothing.`（en:28，pt-br:28 同位置）。这与 `system-guide` 的第 2 处差异是**同一件事在两份模板里各写一遍**——说明作者知道这条对英文检索至关重要，重要到要在两个入口重复。zh 两份都没有对应句。

### 4.4.5 段落级对照：`dream-atomic`

zh 30 行含 14 条带编号的核查项 + 【归档豁免】+ 结尾两句行为约束。en 30 行，**第 9 条（keywords）内嵌了分词器说明**：

> `Don't use the project name as a keyword; use words specific to the entry. Prefer core entities, the semantic center, proper nouns. Plain dictionary form — the tokenizer stems English words, so a singular noun already matches its plural, and stopwords retrieve nothing. 8-13 of them.`（en:15）

也就是说 en 的 14 条里，第 9 条比 zh 多出「dictionary form / stemming / stopword」三层信息，但仍压在同一行——这是**信息密度换行数**的取舍：作者不愿为一条语言特性多开一行，代价是这条最容易在长段落里被模型忽略（§4.6 D11）。

en 还有两处值得对照的段落（zh 对应位置意思相同，措辞更松）：

- 第 7 条 importance 复核：`don't mark things important lightly — work-in-progress entries are usually 1, at most 2; only something serious deserves 3`（en:13）。这句在 zh 里是「返工条目一般是 1，最多 2」的语气，en 加了 `at most` 后更硬。
- 结尾段（en:21）：`The first turn injects only: soul / user / global rules (importance>=2). To get something into the first turn: …`——这条把「首轮注入什么」讲成了可操作的目标，zh 的对应段落是解释性的。**这是 en 唯一一处比 zh 更有执行性的地方**，也说明 en 包不是纯翻译，有作者后来补的经验。

### 4.4.6 `dream-project-summary`：被砍掉的一半

zh 18 行 11 条，en 12 行 6 条。en 的 6 条是：可能啰嗦要压缩 / 写几条你自己判断 /这将成为项目的长期记忆（讲 stakes）/ 逐条写、选对子类、8-13 关键词 / 完成后归档被替代的旧条目（含「decisions 只有在结论真的被吸收后才归档」的例外）/ 结尾带 `{groupMarker}`、不要调其他工具。

被 en **丢掉**或压缩掉的内容（zh 有，en 无或只剩半句）：

1. 「总长度应在 5000 字以下」这类**量化上限**——en 只剩「如果太啰嗦就压缩」的定性判断
   （`If it really is bloated, you must condense it into new, tighter entries`，en:5）；
2. 项目记忆的**目录/架构索引**要求（把 path、模块结构写进 structure 子类）；
3. 「近期完成的放前面、远期结论归档」这类**时序分层**；
4. 其余被 11 条压 6 条时并掉的分辨条目（子类之间的取舍细则）。

前三项都不是修辞，而是直接决定 summary 的信息结构。英文用户拿到的是一份「写短点、讲清楚、归档旧的」的宽松指令，中文用户拿到的是一份带字数与目录结构的规格书。同一份dream 结果，两种语言的产出形态会明显不同（§4.6 D9）。pt-br 与 en 完全同步（12 行、同样 6 条），所以这不是「en 落后一版」，而是**en 被当作基准、zh 是超集**——与「zh 是 DEFAULT_LANG 兜底语言」的直觉相反。

### 4.4.7 `welcome-guide`：同一件事的两种相反说法

这是三语里唯一一处**语义直接冲突**的地方，而且冲突的是检索机制这种基础事实。

- zh 版本的立场：BM25 分词自 v0.20.0 起**与语言无关**，任何语种的条目都能被检索到，
  所以选语言主要是为了**文案与注入块的语言一致**。
- en 版本第 4 行原文：

  > `One step is left: the plugin needs to know which language the user normally speaks to you in. Memory entries must be in the same language as the BM25 tokenizer, otherwise keyword retrieval hits far less often — so getting this right matters.`（en:4）

  pt-br 在这一行是它的直译（同样是 `devem estar no mesmo idioma do tokenizador BM25`）。

代码事实（`bm25.ts:47-82`）：分词主干**语言无关**——CJK 走相邻 bigram、字母数字走整词
+ 小写，`lang` 只用于一个钩子：`return lang === 'en' ? normalizeEn(out) : out`（`bm25.ts:81`）。
`normalizeEn` 做停用词过滤 + Porter 词干（`bm25.ts:113` 起）。所以：

- zh 的说法**基本正确**（主干无关），但漏掉了 en 分支的归一化；
- en 的说法**方向对、理由错**：真正决定「命中率」的不是「条目语言是否等于分词器语言」，
  而是「查询与条目是否落在同一个 token 空间」——中文条目 + 英文查询，bigram 与 word
  两套 token 天然不重叠，命中为 0；这跟 stemmer 没关系，也不是「far less often」而是
  「几乎为零」。反过来，英文条目 + 英文查询在 `lang=zh` 下也能命中（只是没有 stemming，
  单复数不合并）。

一句话：**两份文案各说对了一半，而它们互相矛盾**。用户按 zh 的理解写中文条目、又切到en 语言包工作，就同时吃到两套说法。

### 4.4.8 `first-create-notice`：三语逐字节相同

审计（SHA256 比对）结果：`zh/first-create-notice.md`、`en/first-create-notice.md`、`pt-br/first-create-notice.md` 三者哈希完全一致（8 行 / 292 字符 / 655 字节），即 en 与 pt-br 目录下放的是**未翻译的中文文件**。这是 11 个槽位里唯一一个三语完全相同的文件，也是唯一一个明显的**漏译**（§4.6 D10）。

影响面：非中文用户在库第一次创建时会收到一段中文提示。工具描述与 system-guide 都是英文，唯独这条提示是中文——语气断裂在这里最明显。

### 4.4.9 键集与占位符审计结论

| 审计项 | 结果 |
|--------|------|
| `labels` 键数 | zh 50 / en 50 / pt-br 50，**缺/多均为 0** |
| `tools` 键数 | zh 48 / en 48 / pt-br 48，**缺/多均为 0** |
| 整段槽位占位符集合 | 三语完全一致（同一槽位出现的 `{xxx}` 名字相同） |
| labels 值内占位符 | 三语一致（`{label}` `{list}` `{name}` `{n}` `{global}` `{received}`） |
| 三语完全相同的文件 | 仅 `first-create-notice.md` |
| 因缺键触发回退/throw 的风险 | **内置三语为 0**；覆盖层可制造（只写一半的 `labels.md`） |

审计脚本：`.analysis\tmp\prompts-audit.cjs`（逐槽位 bytes/chars/lines、占位符集合、键集diff、labels 值内占位符、三语哈希）。结论：**内置语言包在「结构」上是齐的**，差异全部落在「规格」与「语义」上——这正是最难被工具发现的一类不一致。

### 4.4.10 小结：语言包不是翻译层，是分叉的规格书

把三语差异按「谁更严」排一下，会得到一个反直觉的结论：

- `system-guide`：en 更严（多两条关键词规则），zh 更松；
- `tools`：zh 更严（`topic ≤300 字` vs `<=180 words` 的实际容量），en 更松；
- `dream-project-summary`：zh 是超集（多 4 项结构要求），en 是子集；
- `welcome-guide`：zh 与 en 互斥；
- `first-create-notice`：en 根本不存在（漏译）。

也就是说，**换语言会换掉模型遵守的规格**，不只是换措辞。一个跨语言协作的团队（中文用户
+ 英文 repo）会看到同一个模型在不同语言下表现出不同的记忆写作习惯——这不是模型不稳定，
是 prompt 规格本身分叉了。
