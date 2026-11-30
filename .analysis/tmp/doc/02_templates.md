## 4.2 十一个模板 zh 全文（逐字）

本节是本章主体。每个槽位先给一段「用途 / 载体 / 谁在读 / 体量 / 陷阱」，紧接着是
```markdown 围栏内的**逐字原文**——由 `build-doc.ps1` 直接从
`lib\prompts\zh\<slot>.md` 读入，未改写、未省略、未重排缩进与空行。阅读时请注意：
围栏里出现的一切，包括 `#` 注释行、`###` 分块标题、行首空格、空行，都是作者写的原文，
其中 `#`/`###` 在加载时被 `parseKeyValueText` 忽略（只影响人读，不影响模型）。

### 4.2.1 `system-guide.md` — 七层记忆的总纪律

- **载体**：整段，无占位符（`SLOT_PARAMS` 未登记，也不需要）。
- **读者**：`index.ts:130` `resolveSlotText('system-guide')`，拼进 system prompt。
- **体量**：118 行 / 3396 字符 / 7456 字节，是全部槽位里最长的单块自然语言。
- **结构**：三段式——「一、记忆数据总览」（7 个 level 的定义 + 6 条结构要求 + 3 条注入
  说明）、「二、你能用的记忆工具」（8 项）、「三、记忆写作准则」（content / keywords /
  importance / status / project 五条）。
- **陷阱**：`fact` 的「≤60 字」是**中文**口径，en/pt-br 包对应位置写的是 `≤30 words`；
  两者不是同一个约束（见 §4.4）。

@@SLOT:system-guide@@

### 4.2.2 `reflect.md` — 周期性自我反思任务书

- **载体**：整段，唯一占位符 `{projectList}`。
- **读者**：`reflect.ts:126`
  `resolveSlotText('reflect', { projectList: projectNamesText(db.listProjectNames()) })`。
  当库里**一个项目都没有**时不走这条路径，改用 `keyedValue('labels','reflect.noProjects')`
  （`reflect.ts:133`）——所以 `{projectList}` 永远不会以空串进模板。
- **频次**：`reflect: true` / `reflectTurns: 7`（`defaults.ts:28-29`），即每 7 轮一次。
- **体量**：30 行 / 998 字符。
- **语气特点**：先给「这不是新任务」的免责，再给三问，末尾明确「允许说无需记忆」——
  见 §4.5.3 的劝服结构分析。

@@SLOT:reflect@@

### 4.2.3 `dream-header.md` — 分轮任务的开场白与时间戳规则

- **载体**：整段，占位符 `{timestamp}` `{idx}` `{total}` `{roundKind}`，四个全部登记校验。
- **读者**：`dream.ts:191`，每轮 dream 开头拼一次。
- **体量**：9 行 / 252 字符——全部整段槽位里最短的一份。
- **注意**：这份模板是 `dream.ts` 传给**子代理**的任务书的头，所以它同时承担
  「锚定时间」与「告知这是第几组」两个职责。`{groupMarker}` 不在这里（见 D15）。

@@SLOT:dream-header@@

### 4.2.4 `dream-atomic.md` — 原子记忆整理（一轮多工具调用）

- **载体**：整段，占位符 `{list}` `{groupMarker}`——**两个都没登记进 `SLOT_PARAMS`**
  （§4.6 D4）。
- **读者**：`dream.ts:213`
  `resolveSlotText(round.kind === 'topic' ? 'dream-topic' : 'dream-atomic', { list: listBlock, groupMarker })`。
- **体量**：30 行 / 1948 字符——正文密度最高的槽位，14 条带编号核查项 + 归档豁免 + 结尾
  两行行为约束。
- **陷阱**：末段「不要调用其他工具」与最后一句「请你尽量在一次输出中完成本任务所有的
  工具调用」并存，读起来自相矛盾（§4.6 D8）。

@@SLOT:dream-atomic@@

### 4.2.5 `dream-topic.md` — 话题（topic）合并与更新

- **载体**：整段，占位符 `{list}`（登记）、`{groupMarker}`（未登记）。
- **读者**：同 `dream-atomic`，`dream.ts:213` 的 `topic` 分支。
- **体量**：22 行 / 1170 字符。
- **差异**：比 atomic 少「删除/归档」的力度，多「合并同一条话题的前因后果」的要求，
  因为 topic 层允许长文本、按事件发展更新。

@@SLOT:dream-topic@@

### 4.2.6 `dream-project-summary.md` — 项目全景的改写规则

- **载体**：整段，占位符 `{projects}`（登记）、`{groupMarker}`（未登记）。
- **读者**：`dream.ts:201`
  `resolveSlotText('dream-project-summary', { projects: (round.projects ?? []).join('、'), groupMarker })`。
- **体量**：18 行 / 1003 字符。
- **转义实例**：原文里的 `memory\_project` 是给 Markdown 渲染器的转义，加载器
  `replace(/\\_/g,'_')` 会还原成 `memory_project`，模型看到的是裸工具名（§4.1.4）。
- **三语反差最大的一份**：zh 19 行 vs en/pt-br 12 行，en 把 10 条压成 6 条并丢掉
  「总长 5000 字以内」与目录分层要求（§4.4.6）。

@@SLOT:dream-project-summary@@

### 4.2.7 `welcome-guide.md` — 首用语言引导（一次性）

- **载体**：整段，占位符 `{homePath}`（登记）。
- **读者**：`index.ts:1597` `resolveSlotText('welcome-guide', { homePath: homedir() })`。
- **触发**：`resolved.promptLang === undefined && ws` 且未见过 `WELCOME_GUIDE_SEEN_ID`
  （`index.ts:1591-1604`），插到**最后一条**用户消息之前——不是首条，因为首条分支
  已经被 `first-create-notice` 占用并 return。
- **体量**：12 行 / 613 字符。
- **三语语义冲突**：zh 说「分词自 v0.20.0 起与语言无关，任何语言的条目都能被检索到」，
  en/pt-br 说「条目必须与分词器同语言，否则命中率大幅下降」（§4.4.7）。

@@SLOT:welcome-guide@@

### 4.2.8 `first-create-notice.md` — 建库提示（一次性）

- **载体**：整段，占位符 `{dbPath}`——**未登记校验**；`index.ts:1572` 还多传了一个
  `homePath`，模板里根本没用到（冗余传参，无害）。
- **触发**：会话首条消息 + `getDb(...).isFresh()` + 未见过 `FIRST_CREATE_NOTICE_SEEN_ID`
  （`index.ts:1569-1577`）。
- **体量**：8 行 / 292 字符——11 份里最短。
- **注意**：这份文件在 `en/` 与 `pt-br/` 目录下**与 zh 逐字节相同**（三语 SHA256 一致），
  即英文用户会收到中文提示（§4.4.8）。

@@SLOT:first-create-notice@@

### 4.2.9 `external-memory-notice.md` — 外部记忆库提示（一次性）

- **载体**：整段，无占位符。
- **读者**：`index.ts:1490` `resolveSlotText('external-memory-notice')`。
- **触发**：`isUntrustedMemoryWorkspace(ws)` 且该工作区未见过
  `hasExternalNoticeShown(ws)` → 插在首条用户消息前，随后 `markExternalNoticeShown`
  （`index.ts:1486-1500`）。被 catch 掉时按「无提示」继续，即提示失败不影响主链路。
- **体量**：8 行 / 366 字符。
- **语义**：触发条件是 `isUntrustedMemoryWorkspace(ws)`——工作区里有一个**不是本机创建**
  的 `.dsh-meow` 记忆库（`trust.ts:94`，issue #64）。此时记忆工具被暂停：`index.ts:1232`
  的拒绝文案是「此工作区自带未信任的外部记忆库（.dsh-meow 非本机创建，#64）：memory 工具
  已暂停。确认这是自己的项目，请让用户执行 /meow-trust 恢复。」这条 notice 就是把这件事
  提前告诉模型，免得它一头撞在工具报错上。

@@SLOT:external-memory-notice@@

### 4.2.10 `labels.md` — 框架词（50 键）

- **载体**：键值。52 行 / 50 键，值内还带 6 类占位符。
- **读者**：`inject.ts:256` / `inject.ts:333` / `db.ts:44` 三处同名 `lbl` 闭包，
  以及 `reflect.ts:133`、`inject.ts:599`、`dream.ts:183`、`tools.ts:21`。
- **定位**：注释说得很清楚——「框架词外置（v0.19.0）：labels.md 的 inject.* 键；
  记忆条目正文本身是数据不是文案，不外置」（`inject.ts:255`）。也就是说这份文件只装
  「壳」，不装「内容」。
- **键域**（按文件顺序，实测 50 键）：`inject.*` **17** 键（注入块骨架：标题/结束标记/
  段名/导引三行/命中块头/边界声明，以及会话压缩重注入的 `reinject*`、本会话写过记忆回放的
  `written*`）、`dream.*` **10** 键（轮次标题、三种轮的名单头、分组标题、无项目占位、
  行内标签、空 topic 提示）、`project.*` **12** 键（`global` 全局标记、`unlabeled`、
  `header`/`empty`、6 个 `section.*` 子标签段标题、`todoDone`/`todoOpen`）、`time.*` **5**
  键（相对时间）、`reflect.noProjects` **1** 键、`remember.error.*` **5** 键（content /
  project / keywords / keywordsEmpty / importance 五条校验文案）。
  注意：工具的成功回执（"✅ 已更新（…）"等）**不在**这份文件里，是 `tools.ts` 里写死的字符串。
- **陷阱**：`project.global` 被 `globalProjectMarker()` 缓存（`db.ts:64-83`），改它要切语言
  或重启才生效；而 system-guide / tools 正文里写死的「全局」不会跟着变（§4.6 D14）。

@@SLOT:labels@@

### 4.2.11 `tools.md` — 工具描述（48 键）

- **载体**：键值。74 行 / 48 键，值内**无**占位符（全部是成品句子）。
- **读者**：`tools.ts:19` `const T = key => keyedValue('tools', key)`——每个工具定义在
  注册时逐键取文案；`dream.ts:511` 单独取 `memory_dream.description` 复用给 dream 子代理。
- **结构**：顶部两行 `#` 注释声明键名契约（`<tool>.description` /
  `<tool>.param.<name>` / `<tool>.out.<path>`，以及「缺键会 throw」），随后按
  `### 工具名` 分块：`memory_remember`、`memory_update`、`memory_project`、
  `memory_search`、`memory_read`、`memory_find_similar`、`memory_dream`、
  `memory_home`。
- **为什么它是本章最值得读的文案**：模型对「记忆怎么写」的全部硬约束——原话保留、
  前 5 + 后 5、8-13 关键词、importance 1-4、k 1-50、零命中提示——都在这 74 行里，
  而且**每一条都能在代码里找到对不上的地方**（§4.6）。它是「文案承诺 vs 实现」的
  最大集中地。

@@SLOT:tools@@
