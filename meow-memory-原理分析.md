# meow-memory v0.32.8 原理全解

> 对象：`D:\dsh-home\profiles\desktop\node_modules\meow-memory`（v0.32.8）
> 方式：只读分析。源码由 `lib/index.js.map` / `lib/client.js.map` 的 `sourcesContent` 还原到 `.analysis/meow-memory-src/`（宿主 17 个 TS 文件 + 客户端 18 个），再逐文件阅读；另在真实记忆库副本上用 `node:sqlite` 核对表结构与统计。
> 本文只描述现状，不含修改建议以外的任何改动。

---

## 0. 一句话定位

meow-memory 是 DSH 的**插件式长期记忆层**：它用「每个工作区一个 SQLite 库」存七类记忆，用 **合成消息注入**（不改写用户 prompt）把记忆塞进上下文，用 **BM25 变体检索**决定塞哪几条，用 **反思轮**（交给主 agent 自己写）负责写入，用 **按窗口 dream**（空闲 3 小时后同一 agent 分三轮整理）负责沉淀与去重，并配一套**信任门 / 三档开关 / 客户端折叠 UI** 让这套自动行为可控可关。

三条最关键的设计决定，后面全部实现都围绕它们展开：

1. **注入 = 追加消息，不是改 prompt**。`agent/pre-step` 里往 `messages` 数组插入一条 `source.form='snapshot'` 的合成 user 消息，真实用户消息原样不动。好处是可追溯、可折叠、可回放、不污染 prompt 缓存。
2. **写入 = 让 agent 自己决定**。插件不解析对话做抽取，而是在「单任务连续 ≥7 个工具步骤」后插入一条反思提示，由主 agent 调 `memory_remember` 写入。好处是语义质量由模型负责；代价是写入时机依赖启发式。
3. **全链路 fail-open**。注入/检索/反思/dream 任何异常都被吞掉并写日志，绝不影响宿主 turn 的语义与可用性。

---

## 1. 装配：它怎么进到 DSH 里

### 1.1 包与装配方式

- `package.json`：`"type": "module"`，`main: lib/index.js`，`exports` 额外暴露 `./client`（`lib/client.js`）与 `./cordis.patch.yml`。
- `cordis.patch.yml` 只有一句：
  ```yaml
  - insert:
      - id: meow-memory
        name: 'meow-memory'
  ```
  即把插件以 `id=meow-memory` 插进 profile 的 cordis 层栈。
- 依赖：`peerDependencies` = `@deepseek-ai/schemastery ^3.18.1`、`@deepseek-ai/dsh-llm`（optional，由宿主解析）；`devDependencies` = esbuild ^0.25、jsdom ^26。**没有原生模块**，SQLite 用宿主自带的 `node:sqlite`。
- 构建：esbuild 打成两个单文件 —— `lib/index.js`（243 KB）、`lib/client.js`（150 KB）。
- 文案资源在 `lib/prompts/{zh,en,pt-br}/`，共 11 个 md 槽位：`system-guide / tools / labels / reflect / dream-header / dream-atomic / dream-topic / dream-project-summary / welcome-guide / first-create-notice / external-memory-notice`。

### 1.2 入口与生命周期

- `index.ts:75-76`：`export const name = 'meow-memory'`；`export const inject = ['tools']` —— 只硬依赖 tools 服务，其余（settings / systemPrompt / webServer / commands / sessionPersistence / connection）全部按需探测。
- `apply` 整体包 try/catch（`index.ts:604-617`），异常先写 `apply-error.log` 再 rethrow。
- `dispose`（`index.ts:2071-2103`）逐项回收：工具 disposer、路由 disposer、命令 disposer、定时器、`stopDream()`、`disposeDreamHeartbeats()`、SSE `broadcast.dispose()`、`closeAllDbs()`。

### 1.3 拿到的宿主能力（全部做能力探测）

| 能力 | 用途 | 缺失时的行为 |
|---|---|---|
| `settings` | 读用户配置层、注册设置页 | 等 250 ms（`SETTINGS_SOURCE_WAIT_MS`）后按纯代码配置继续 |
| `systemPrompt` | 注册静态 guide section | 每 1 s 重试，最多 20 次，仍失败就放弃（不影响其余功能） |
| `webServer` | 三个 HTTP 路由 | 重试 20 次后放弃，客户端 UI 退化为只有命令可用 |
| `commands` | `/dream`、`/meow-trust` | 同上 |
| `sessionPersistence` | 枚举会话以补全 session→workspace 映射 | 只用内存 `windowIndex` 与磁盘 `window-index.json` |
| `connection` | 路由鉴权（`requestRejection` / `trustedHosts`） | 降级为环回 Host fence（见 §9） |
| `agent.model.select` | 记忆轮切模型 | 缺失时改 `agent/request` 的 route（见 §6.4） |

---

## 2. 数据层：一个工作区一个 SQLite

### 2.1 位置解析

- 工作区库：`memoryDbPath(ws, dir='.dsh-meow')` = `<ws>/.dsh-meow/memory.db`（`db.ts:201`）。
- 本机全局目录（日志、指针、信任名单、prompts 覆盖层）：由 `home-dir.ts` 解析，优先级
  **显式配置 > `MEOW_MEMORY_HOME` > 指针文件 > 平台默认**；
  默认 `~/.dsh-meow`，指针文件 `$DSH_HOME/storages/meow-memory-home.json`。
- 本机实际值（`D:\dsh-home\storages\meow-memory-home.json`）：
  ```json
  {"homeDir":"D:\\dsh-home\\storages\\meow-memory",
   "migratedFrom":"C:\\Users\\Administrator\\.dsh-meow",
   "migratedAt":"2026-11-16T09:29:35.719Z","mode":"copy","files":6}
  ```
  目录内是 `perf.log`、`settings-diag.log`、`apply-error.log`、`window-index.json`、`trusted-workspaces/`、`home-dir.json`、`migrate-v0-state.json`。

### 2.2 七层表结构

`LEVELS = ['soul','user','project','fact','lesson','topic','rules']`（`db.ts:26`），**一层一张表**，表名由常量插值，无 level 列、无 view。

公共列（`COMMON_COLS`，`db.ts:167-179`）：

```sql
id TEXT PRIMARY KEY, title TEXT, content TEXT NOT NULL,
importance INTEGER NOT NULL DEFAULT 1,
keywords TEXT NOT NULL DEFAULT '[]',
status TEXT NOT NULL DEFAULT 'active',
source_session TEXT, hit_count INTEGER NOT NULL DEFAULT 0,
created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_accessed_at INTEGER
```

各层追加列：

| 表 | 追加列 |
|---|---|
| `soul` / `user` | 无 |
| `project` | `project TEXT NOT NULL`, `subcategory TEXT` |
| `fact` | `project TEXT` |
| `lesson` | `corrected INTEGER NOT NULL DEFAULT 0`, `project TEXT` |
| `topic` | `goal TEXT`, `project TEXT` |
| `rules` | `project TEXT` |

要点：

- **没有任何 `CREATE INDEX`**。检索全靠把整层 `SELECT *` 读进内存再打分。唯一的物理索引是 `id` 的主键索引。
- 无外键、无 CHECK、无 UNIQUE（附属表主键除外）。
- `subcategory` 无枚举约束，取值由 JS 侧 `PROJECT_SUBCATEGORIES = ['overview','structure','decisions','quotes','ops','todo']`（`db.ts:29`）把关，读取时按 `r.subcategory ?? 'overview'` 归组。
- `project` 在 fact/lesson/topic/rules 里**可空 = 全局适用**；在 project 表里必填。

附属表（`db.ts:249-277`）：

```sql
dream_log(id INTEGER PRIMARY KEY AUTOINCREMENT, run_at INTEGER NOT NULL,
          summary TEXT, changes TEXT, note TEXT)
windows(session_id TEXT PRIMARY KEY, workspace TEXT, last_event_time INTEGER,
        last_dream_time INTEGER, dream_owner TEXT, dream_started_at INTEGER,
        dream_progress_at INTEGER, dream_group_idx INTEGER, dream_T INTEGER)
dream_meta(key TEXT PRIMARY KEY, value INTEGER)     -- 实际存字符串，靠 SQLite 动态类型
dream_skip(session_id TEXT PRIMARY KEY, created_at INTEGER NOT NULL,
           skip_dream INTEGER NOT NULL DEFAULT 1,
           skip_inject INTEGER NOT NULL DEFAULT 0,
           skip_write INTEGER NOT NULL DEFAULT 0)
```

### 2.3 id、status、时间

- `newId()`（`db.ts:162-165`）= `毫秒.toString(36).padStart(9,'0')` + `-` + `randomUUID()` 去横线前 26 位 → 36 字符。**字典序 ≈ 创建序**，这是「按 id 排序即可按时间排序」的基础。
- `Status = 'active' | 'archived' | 'stale'`（`db.ts:24`）：
  - `active` 正常；
  - `stale` = 完结（todo 完成算 done，**仍参与检索**）；
  - `archived` = 删除/作废（`listSearchable` 排除）。
- 所有时间戳是毫秒整数；`relativeTime()`（`db.ts:47-55`）把相对时间转成「刚刚 / N 分钟前 / N 小时前 / N 天前」，超过 30 天直接给 `YYYY-MM-DD`（UTC）。

### 2.4 连接、自愈、备份

- 构造（`db.ts:243-247`）：`new DatabaseSync(path)` → `PRAGMA journal_mode = WAL` → `PRAGMA busy_timeout = 5000` → 建表 → `upgrade()`。
- 语句包装 `private p(sql)`（`db.ts:214-237`）：捕获 `disk I/O` / `database is locked` / `not open` → `close()` 重连后**重放本条语句**（#104 死连接自愈）。
- 短 id 支持：`findById` 长度 <36 时用 `id LIKE '${id}%'`（`db.ts:407-415`）；写路径用 `findByIdAll` 做歧义拒绝（多命中就报错列出候选，绝不猜）。
- 备份 `backupMemoryDb()`（`db.ts:862-878`）：比较 `memory.db` 与 `memory.db-wal` 的 mtime 取较新者，若 `memory.db.bak` 已不旧于它则跳过；否则 `VACUUM INTO '<bak>.tmp'` → `rename`。任何异常返回 `false`，绝不影响主流程。由 dream 收尾触发（`index.ts:1259`，仅当 `backup.enabled`）。

### 2.5 真实库实测（`D:\document\DSH Live2D\.dsh-meow\memory.db` 只读副本）

- 表在、结构与代码一致；行数：`soul 0 / user 10 / project 173 / fact 37 / lesson 320 / topic 28 / rules 16`，`windows 9`、`dream_log 10`、`dream_meta 2`、`dream_skip 0`。
- id 样例：`0mvxhsjae-525dbe22275840498873f4d43e` —— 前缀 `0mvxhsjae` 是 base36 毫秒，确实随创建递增。
- `dream_log` 真实记录：`window dream done: cbf7f567 groups=1 stamped=2 T=2026-11-16T09:27:39.194Z`（`stamped` = 本轮更新了多少条记忆的时间戳，`groups` = 分组数）。
- 该工作区目录还并列 `sessions/*.json`（每会话一个注入状态文件）、`dream-debug.log`、`memory.db.bak-20261108`。全盘 12 个工作区各有独立 `.dsh-meow`，其中 `DSH Live2D`(745 KB) 与 `Memory Universe`(499 KB)、`Remote Connect DSH`(704 KB) 最大。

---

## 3. 检索层：BM25 的两个变体

### 3.1 tokenize（`bm25.ts:56-82`）—— 中英混排的要点在这里

1. `normalize('NFKC')` 后用 `Array.from` 按 code point 迭代（不切 surrogate pair）。
2. 单字符分三类：
   - `CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u`（含 々、ー）；
   - `WORD = /[\p{L}\p{N}]/u`（拉丁/西里尔/谚文/全角）；
   - 其余（标点、emoji）→ 丢弃。
3. 同类连续 run 的处理：
   - CJK 段 → **相邻 bigram**，长度 <2 的 run 直接丢弃（单字不进索引，防噪音）；
   - word 段 → **整词 + `toLowerCase()`**。
4. 仅当 `lang === 'en'` 时：过 `EN_STOPWORDS`（约 180 个功能词 + `s/t/d/ll/ve/re/m` 撇号碎片），纯 `^[a-z]+$` 的 token 走 `stemEn`（Porter 1980 零依赖移植，Step1a~5）。

**中文没有停用词表、不做 unigram、不做 stemming**。所以「的/了/是」这类高频 bigram 也会进索引，靠 IDF 自然压低。

### 3.2 BM25 主搜索（`bm25.ts:253-317`）

```ts
k1 = 1.5, b = 0.75
idf = ln(1 + (n - df + 0.5) / (df + 0.5))
score += idf * (f * (k1 + 1)) / (f + k1 * (1 - b + b * len / avgdl))
```

- `n` 是**传入的候选数**，不是全库；
- 文档文本 = `title + content + keywords.join(' ')`；
- `raw <= 0` 丢弃；`score = raw * recencyWeight`；排序后 `slice(0, k)`（默认 k=5）。

### 3.3 recencyWeight（`bm25.ts:213-224`）—— 阶梯而不是指数

以「多久没被访问」为自变量（基址 `last_accessed_at ?? updated_at`）：

| 年龄 | <1d | <2d | <4d | <7d | <15d | <30d | <60d | <180d | ≥180d |
|---|---|---|---|---|---|---|---|---|---|
| 权重 | 1.0 | 0.9 | 0.8 | 0.65 | 0.5 | 0.35 | 0.25 | 0.15 | 0.08 |

两个豁免（`bm25.ts:297`）：`importance >= 3` **或** `raw >= 0.85 * maxRaw`（超级匹配）→ 权重强制 1，不让高频重要条目被时间压下去。

### 3.4 keywordHitScore（每消息命中链路专用，`bm25.ts:329-394`）

```
score = raw(交集 IDF 加权) × coverage(命中词/文档词数)
        × recencyWeight × importanceWeight × titleBonus
importanceWeight = 1 + (importance - 1) * 0.25
titleBonus = 标题命中 ? 1.2 : 1
```

- query 与文档 token 都过 `length >= 2` 过滤（#103，避免单字误命中）；
- 默认 `k = 2` —— **每轮最多注入 2 条**。

### 3.5 相似度与话题漂移

- `findSimilar`（`bm25.ts:433`）：词频向量 + 余弦（用较小 Map 迭代做点积）。因为 CJK token 就是 bigram，实践上等价「bigram 余弦」。
- 记忆去重用的是另一套：`similarity()`（`tools.ts:180-187`）= token **集合**的 **Jaccard**，阈值 `DEDUP_THRESHOLD = 0.8`。
- `topicDrift()`（`bm25.ts:467`）：`DRIFT_THRESHOLD = 0.3`，topic 数 <3 视为冷启动；最高质心余弦 <0.3 且非冷启动 → `suggestsNew = true`（提示「该开新话题了」）。

---

## 4. 写入与维护：工具层

`registerMemoryTools()`（`tools.ts:917`）注册 7 个工具：`remember / search / find_similar / read / update / project / home`；`memory_dream` 不在本文件，在 `dream.ts:508` 单独注册（`index.ts:1264`）。所有工具描述文本外置在 `prompts/<lang>/tools.md`（键约定 `<tool>.description` / `<tool>.param.<name>` / `<tool>.out.<path>`，缺键直接 throw）。

### 4.1 门控（`tools.ts:31-50`）

```ts
setMemoryToolGate({ refuseRead?, refuseWrite? })
```
`refuseOrThrow(kind, exec)`：gate 返回非空字符串 → `throw new Error(refusal)`（复用工具错误通道）。读档工具被拒 → search/read/find_similar/project 全不可用；写档被拒 → remember/update 不可用。`memory_dream`、`memory_home` **不过 gate**。

### 4.2 remember（`tools.ts:191-343`）

必填 `content / project / keywords / importance`，`additionalProperties: false`。执行顺序：

1. 门控 → content 去空校验 → project 非空校验（错误文案里会给出全局标记写法）；
2. `normalizeKeywords`（`tools.ts:72`）：兼容数组、JSON 文本、`a,b` 分隔、嵌套；解析出 0 个时区分「没传」与「传了但解析不出」两种错误；
3. **去重合并**：同 level、`status='active'` 全量比对，首个 `Jaccard >= 0.8` 命中即合并（`tools.ts:282-289`，注释 #99：绝不往 archived/stale 里合，否则新记忆会继承隐藏状态）；
   合并规则：`content` 用新文本覆盖、`importance = max(旧,新)`、`project/subcategory/goal/corrected` 仅本次显式传值且 level 匹配时覆盖、`keywords` **必覆盖**；
4. 未合并则 `db.insert`；
5. 两条路径都 `markWritten`（重注入时会把「本会话写过的记忆」带上）；
6. 返回 `{ok,id,level,merged,keywords,project?}`。

`setCurrentProject` 副作用：project 为单值且非全局、且不含逗号时才把当前会话锚到该项目（`tools.ts:277`）。

### 4.3 search（`tools.ts:345-537`）

- 取数策略（`tools.ts:456-464`）：
  - `status` 含 `all` → `db.list(lv)` 全量；
  - 单一非 active → 按该 status；
  - 多选 → 全量后过滤；
  - 默认 → `db.listSearchable(lv)`（active + `project` 层的 stale-todo）。
- 默认层 `['fact','lesson','topic','rules']`（soul/user 不进检索，只能靠首轮注入与 project 全景看到）。
- 选取算法（`tools.ts:482-491`）：
  ```
  全量排名 → 前 min(5,k) 条无脑取（不排除已见）
           → 余下从第 blindCount 名起跳过 seen（injected ∪ searched ∪ accessed）补齐
  ```
  这是「先给最相关，再给没读过」的双段式，保证既有质量又有新鲜度。
- 命中后逐条 `bumpHit` + `markSearched`；结果按 `updated_at` 旧→新重排（营造「有发展过程」的阅读顺序）。
- 零命中且未显式指定 level 时，note 里会提示「soul/user 不参与检索」，避免用户误以为记忆丢了。

### 4.4 read / update / find_similar / project / home

- `read`：命中即 `markAccessed`（dream 第一轮「查阅过什么」的数据源），返回全字段。
- `update`：先用 `findByIdAll` 做**歧义守卫**（多命中就报错并列出候选，绝不猜），patch 为空视为成功但不写；非空则 `db.update` 成功才 `markWritten`。
- `find_similar`：候选 = 除 soul/user 外各层 `listSearchable`，排除自己、`seen`、**本会话写入的条目**，再走余弦；命中记 `markSearched`。
- `project`：输出由 `buildProjectSectionText`（`inject.ts:433`）拼装，顺序是「项目设计原则（rules）→ 六个 subcategory 分组（todo 组内先「已完成」最近 5 条、再 `To do list`）」，组内按 `updated_at` 旧→新；**不 markAccessed、不 markSearched**（看全景不算「用过某条」），但会 `markProjectQueried`（决定压缩后重注入带哪些项目全景）。
- `home`：三个预设 `default / dsh-storage / plugin-root`；非法输入**不切换**并明确报错；`switchHomeDir` 返回 `same / failed / reused-nonempty / rename / copy` 逐分支给文案。

---

## 5. 注入管线：记忆怎么进入上下文

### 5.1 消息形状

- 快照消息（`index.ts:79-101`）：
  ```ts
  createUserMessage({
    content: [{type:'text', text}],
    source: {...PLUGIN_SOURCE, form:'snapshot',
             sections:[{name:'__meta__', text: JSON(meta)},
                       {name:'长期记忆', text}]}
  })
  ```
  `meta = {kind:'initial'|'hit'|'reinjection'|'welcome', ids?:string[]}`。
- 通知消息（`index.ts:103-116`）：`form:'notice'` + `summary: boundContextSummary(...)`（≤120 字符），用于 welcome / first-create / external-memory 提示。
- 客户端据此把整块折叠成一条横条；`__meta__` 是机器可读的那一节，人类读到的是第二节。

### 5.2 挂载点：`agent/pre-step`

`index.ts:1446-1633`，`ctx.on('agent/pre-step', async ({agent,messages,signal}, next) => { await next(); ... })`：

1. 先 `await next()` 拿到原 decision；
2. `preStepInject` 里做全部判断；**插件自身任何异常 → fail-open 放行原 decision**；
3. 前置短路：`decision.kind !== 'enter'`、已 aborted、`messages` 为空 → 不动；
4. `agent.session.header.origin === 'subagent'` → 不注入（注意：不能只看 `parentSession`，GUI fork 也有 parent）；
5. 过滤 `source.kind === 'user'` 的真实用户消息，为空（纯工具轮）→ 不注入；
6. 外部记忆库未信任 → 首个用户消息前插一次 `external-memory-notice`，然后 **整条注入链 return**；
7. `memoryReadOff(ws,sid)` → 全跳过；
8. 有重注入待办 → 注入 `reinjection` 快照并 return（**本轮不跑命中链**）；
9. 首轮（扫事件里真实 `user/message` 计数为 0）→ 注入 `initial` 快照；首轮**不跑命中**；
10. 否则 → 命中链，注入 `hit` 快照。

### 5.3 首轮快照 `buildInjection`（`inject.ts:316-330`）

内容顺序固定：

1. `soul`（active）全量；
2. `user`（active）全量；
3. `rules` 中 `isGlobalScope(project) && importance >= 2` 的条目；
4. 记忆导引（只有当 `db.listProjectNames()` 非空才出，项目名按 `titleMax=40` 截断）；
5. 尾部固定 `labels.inject.end` + `labels.inject.boundary`（#115：防止模型把「记忆块」和紧随其后的用户需求连读成一句话）。

各层**不做排序**（直接用 `db.list` 返回顺序）、正文不截断、条数无上限 —— 因为首轮快照是「这个小本子的目录+骨干」，宁全勿缺。渲染成 `- ${content}` 一行一条，所有 id 记入 `markInjected`。

### 5.4 命中注入 `buildHitInjection`（`inject.ts:588-619`）

- 触发：**第二条真实用户消息起**，每次 pre-step 一次。
- query = 最后一条用户消息文本，`slice(0, 500)`。
- 候选过滤（`inject.ts:551-560`）：
  ```
  status = active，level ∈ {fact, lesson, rules, topic}
  且 (isGlobalScope(project) || (currentProject !== null && projectCovers(project, currentProject)))
  且 source_session !== 本会话
  且 !injected.includes(id)
  ```
  注意是**先排除已注入再取 topK**（#67），否则 topK 会被旧条目占满导致永远注不进新的。
- 匹配面 = `keywords.join(' ')`，无 keywords 回退正文前 100 字 —— 即「按关键词命中，不按全文命中」。这是刻意的：关键词是作者（模型）手写的语义锚，比正文更稳。
- 渲染：表头 + 每条 `[项目 : level] [id] 时间 [相对时间]` + 次行完整正文 + 空行，尾 `boundary`。
- 记账：`markInjected(ids)` + 每条 `bumpHit`（注入即视为使用，#91）。

### 5.5 压缩后重注入 `buildReinjection`（`inject.ts:489-534`）

信号链（`index.ts:1321-1338`）：

```
compaction/summary | compaction/start  → releaseSeen(cwd, sid, dir)   // 只清 injected/searched
compaction/end 且 !data.error          → markReinjectPending
下次 pre-step 见到 pending             → 注块 + clearReinjectPending，本轮不跑命中
```

三块内容：

1. 首轮快照（`buildInjectionBody`）；
2. 「本会话查阅过的项目全景」——`readProjectQueried()`，最多 `MAX_REINJECT_PROJECTS = 8` 个；
3. 「本会话写过的记忆」——`readWritten() ∪ db.idsBySession(sid)`，去重、只留 active、最多 `MAX_REINJECT_WRITTEN = 20` 条。

`releaseSeen` 的取舍很关键：只清 `injected`/`searched`，**保留** `accessed`、`projectsQueried`、`written`、`currentProject`、`reinjectPending` —— 压缩后允许同样的记忆再被命中一次，但「用过/查过/写过」的事实不丢。

### 5.6 会话状态文件：`<ws>/.dsh-meow/sessions/<safe-sid>.json`

（`inject.ts:32,87-95`；`safe` 把非 `[A-Za-z0-9._-]` 字符百分号编码，解决 `lark-link:dm:…` 这类 id 的 ENOENT）

```json
{"injected":[],"searched":[],"accessed":[],"written":[],
 "projectsQueried":[],"reinjectPending":false,"currentProject":null}
```

整文件一次读写，读失败一律回空值（fail-open）。`currentProject` 是「隐式锚定」：search/remember/update/project 只要出现单值非全局项目名就把它写成当前项目，之后命中链只捞 `全局 ∪ 当前项目` 的记忆 —— 这让同一个窗口里的话题不会跨项目乱窜。

### 5.7 静态 guide：`systemPrompt.section`

`index.ts:1278-1303`：

```ts
systemPrompt.section({ name: 'meow-memory:guide', order: 130, text: getMemoryGuide() })
```

文本恒定（`resolveSlotText('system-guide')`），注册一次，服务未就绪每 1 s 重试最多 20 次。恒定文本的目的写在 README：**KV 缓存友好** —— system prompt 前缀每次都一样，缓存命中率不受记忆内容变化影响。

---

## 6. 反思（reflect）：谁来写记忆

### 6.1 触发条件（`index.ts:1635-1755`）

在 `turn/end` 里做，条件是一条**与门**，全部满足才排队一条反思消息：

| 条件 | 判定 | 依据 |
|---|---|---|
| 非子代理 | `header.origin !== 'subagent'` | 防递归 |
| 正常结束 | `endReason` 不是 aborted/interrupted | 中断的轮不值得记 |
| 非 dream 轮 | `wasDreamTurn === false` | dream 有自己的收尾路径 |
| 未越权 | 工作区未停用、已信任、`scope.dream` 未关 | §8 |
| 开关 | `resolved.reflect === true` | 配置 |
| 本轮有工具调用 | `scanTurn().sawToolCall` | 纯聊天不触发 |
| 本轮没反思过 | `!sawReflect` | 防连环反思 |
| 本轮没排过 | `!reflectQueuedTurn.has(sid+turn)` | 防重复排队 |
| 最后一个工具不是记忆工具 | `!lastToolName.startsWith('memory_')` | 模型已经在写了 |
| 连续工具步数够 | `consecutiveToolSteps(turn) >= resolved.reflectTurns`（默认 7） | 说明这轮干了实事 |

满足后用 `sendMemoryTurn(agent, buildReflectMessage(ws, turnText, dir))` 把一条合成 user 消息塞进**当前会话自己的队列**：

```ts
if (typeof agent.followup === 'function') { agent.followup(msg); hook?.(agent); return true }
return safeSteer(agent, msg)   // 回退 agent.steer，抛错吞掉
```

不新建会话、不 fork 子代理、无工具白名单 —— 消息就是普通 user 消息，模型拿着全部记忆工具在**主线**里完成回写。`delegate.model` 只改这一轮的**模型路由**（§6.4 已述），不改变执行主体。

### 6.2 消息形态与标识

- 文本带固定前缀 `REFLECT_MARKER = '[meow-memory-reflect]'`（`reflect.ts`），source 走 `PLUGIN_SOURCE`。
- 宿主侧靠这个 marker 把该轮标成 `isPluginTurn`（`index.ts:1330-1345`）：**插件轮不刷新活跃度、不触发 dream、写入豁免 gate**。
- 上限 `MAX_REFLECT_TRACKED = 512`（Map 落满先清一半，防长会话内存涨）。

### 6.3 与 context 的关系

反思消息进的是**同一会话**，所以它会消耗该会话上下文 —— 这是「让主 agent 自己写」的固有成本。插件用三道闸控成本：`reflectTurns` 阈值、每 turn 至多一条、最后一个工具是 `memory_*` 就跳过。

### 6.4 可选：记忆轮换模型（`delegate.model` / `delegate.effort`）

配置 `delegate.model = 'provider/model'` 后，**反思轮与 dream 轮**会切到指定模型执行，人类轮次不受影响。`parseModelSpec`（`delegate.ts:28`）按第一个 `/` 拆成 `{provider, model}`。

三条通路同时装（`index.ts:1757-1897`）：

| 通路 | 时机 | 行为 |
|---|---|---|
| `setMemoryTurnEnqueuedHook` | 记忆消息入队瞬间 | `model.select(delegate)`，并记下主模型 |
| `agent/pre-step` | 每个 step | `isMemoryTaskTurn(...)` 为真 → `select(delegate)`；非记忆轮且当前路由仍是 delegate → 还原主模型 |
| `agent/request` waterfall | 发请求前 | 宿主**没有** `agent.model.select`（≤0.2.1.x）时改 route；有则只透传（0.2.2+ 禁止插件改 route） |

两个保护：

- `delegateRestore`（`Map<sid, {main, route}>`，上限 512）负责配对还原，避免记忆轮结束后模型被永久改掉；
- `userSelectedAfterOverride(...)` 反向扫描：如果用户在覆盖之后**手动选过**模型，就不再自动还原（尊重人的选择）。

`effort` 语义（issue #98）：空串 `''` → `undefined`，表示**剥离**主会话的 `reasoningEffort`（记忆整理不需要深思）；`'inherit'` 显式继承；其他字符串原样下发。

---

## 7. dream：按窗口的后台封存

`dream.ts` 1132 行 / 68,552 B，是全仓最大的模块。它做的事一句话概括：**当某个会话空闲够久、且不在峰时，把「你在这个窗口里写过、看过、检索过的记忆」重新喂给这个窗口的 agent，让它分三轮自己整理（改内容、拆条目、合并重复、更新 todo 状态）**。

### 7.1 调度链

```
applyInner → scheduleDream(ctx, cfg, dir, windowIndex, signalDreamState, blocked)   // index.ts:1903
           → 自调度 setTimeout(unref)  ← 每 checkMinutes（默认 15）一次
           → dreamSweepTick(ctx, cfg, …)      // dream.ts:1042  闸门
           → dreamSweepOnce(…)                // dream.ts:970   遍历 + 挑一个
           → startWindowDream(…)              // dream.ts:393   抢租约 + 发第 0 组
```

`dreamSweepTick` 的闸门依次是：

1. `cfg` 取不到或 `!enabled` → return；
2. `isDreamSuppressed(cfg, now)` → return（峰时）；
3. `claimCheckGate(60_000)`（`dream_meta.last_check` 的 CAS）失败 → return —— **多实例/多线程下只允许一个 tick 开跑**；
4. 进程挂起检测：若距上次 tick 的间隔 `> checkMinutes*60_000*1.5 + 60_000`，本轮视为「刚睡醒」直接跳过，5 分钟后重排（避免休眠恢复瞬间把一堆窗口同时开火）。

`dreamSweepOnce` 按 `windowIndex` 的 workspace 去重排序遍历，跳过清单：

| 跳过原因 | 判定 |
|---|---|
| 已归档会话 | `workspaceRegistry.archivedSessionIds` |
| 工作区停用 | `workspaceDisabled`（§8.2） |
| resume 后 header 不可用 | `autoDreamSkipWindows` 永久跳过缓存 |
| 会话关了整理 | `getMemoryScope(sid).dream === false` |
| 窗口不需要整理 | `windowNeedsDream` 为假（见 7.2） |
| 还在活动 | `now - last_event_time < idleMinutes*60_000`（默认 180 分钟） |
| 已有有效租约 | `dream_owner` 非空且未过期 |
| 是子代理 | `header.origin === 'subagent'` 或 `delegationDepth > 0` |

**每轮 sweep 最多开工一个窗口**：`startWindowDream` 返回 true 立即 return。这是刻意的节流 —— 整理很贵（一条 dream 消息带全组记忆正文），绝不能批量并发。

### 7.2 判据 `windowNeedsDream`（`dream.ts:263`）

三条否据，任一成立就不整理：

1. `now - last_event_time > 24h` —— 太旧的窗口不值得整理（`STALE_WINDOW_MS`）；
2. `last_dream_time >= last_event_time` —— 上次整理之后没有新活动；
3. `last_dream_time > 0 && now - last_dream_time < 6h` —— 冷却期内不重复（`DREAM_RETRIGGER_COOLDOWN_MS`）。

**一个值得注意的实现细节**：`noteActivity()`（`dream.ts:1127`）写的是模块级 `lastActivityAt`，但它在全仓只有一处调用（`index.ts:1315`），且 `lastActivity()` **没有任何消费方** —— 也就是说「空闲时长」实际度量的是数据库里的 `windows.last_event_time`，`noteActivity` 是重构后遗留的死代码。真正的活跃度写入在 `index.ts:1430`：

```ts
db.touchWindow(sid, cwd, event.time)   // MAX() 取大
```

只对 `user/message`、`turn/end`、`assistant/message`、`tool/result` 四类事件写，同窗口 5 秒节流（`lastWindowWrite`）；**插件自己的轮次不刷新**（否则 dream 会把自己叫醒）。

### 7.3 峰时抑制

`isDreamSuppressed(cfg, date)`（`dream.ts:751`）：

- `minutesInTimeZone(tz, date)` → 0–1439 的分钟数（`Intl.DateTimeFormat.formatToParts` 取 hour/minute，取不到回退 `date.getHours()`）；
- 每个窗口 `HH:MM-HH:MM` 用 `/^(\d{1,2}):(\d{2})$/` 解析，`from = (start - suppressLeadMinutes + 1440) % 1440`（默认提前 15 分钟）；
- `from === end` → 整天抑制；`from < end` → `m >= from && m < end`；跨午夜 → `m >= from || m < end`。

默认 `Asia/Shanghai` 的 `09:00–12:00` 与 `14:00–18:00`，提前 15 分钟生效 —— 即 08:45–12:00、13:45–18:00 不整理。设计意图：别在主人正常干活的时间抢上下文。

### 7.4 整理范围：这个窗口「写过 ∪ 看过」

`collectDreamRounds(db, sid, ws, dir, rulesReviewDays)`（`dream.ts:122`）：

```
seen = readSeen(ws,sid) ∪ readWritten(ws,sid)      // injected + searched + accessed + written
候选 = 各层中 source_session === sid 或 seen.has(id) 的条目
rules 层额外过滤：now - updated_at > rulesReviewDays*86400_000 的跳过（默认 2 天）
```

也就是说：**只有「跟这个窗口真正发生过关系」的记忆才会被拿去整理** —— 别人窗口写的、你没碰过的条目不会被动。这既省 token，也避免 A 窗口擅自改 B 窗口的记忆。

`rulesReviewDays = 2` 的额外含义：规则类记忆每两天复查一次即可，不必每次 dream 都重新审视。

### 7.5 三轮结构

| 轮 | kind | 取层 | 是否恒发 |
|---|---|---|---|
| 1 | `atomic` | project / fact / lesson / rules / soul / user | 非空才发 |
| 2 | `topic` | topic | **恒发**（空也发，让模型按指导新建） |
| 3 | `project-summary` | 由前两轮的 `projectList` 并集决定 | 并集非空才发 |

组内按 `groupByProject` 分块：键 = `projectList[0] || ''`，无 project 的段排最后，块内按 `level → created_at` 排序。这样模型一次只面对一个项目的同层记忆，认知负荷小。

### 7.6 消息形态

`buildDreamMessage`（`dream.ts:175`）：

```
[meow-memory-dream] 记忆整理任务（dream）

<dream-header 槽位>
  本窗口记忆封存时间戳：{timestamp}
  时间戳规则：展示的都是「最后更新时间」；"几小时前"不可靠，要看绝对时间
  第 {idx}/{total} 组 - {roundKind}

<groupMarker + 本组清单>
```

- `groupMarker = [meow-dream-group {idx+1}/{total} {轮名}]`，模板要求**回复第一行必须原样包含**，作为「这一组确实处理完了」的完成标记；客户端也用它切分小节（§10.2）。
- 正文槽位三选一：`dream-atomic` / `dream-topic` / `dream-project-summary`，参数 `{list | projects, groupMarker}`。
- 行格式（`formatRow`，`dream.ts:158`）：
  ```
  - [level sub 《title》 status id 时间] 正文
    关键词: …
  ```
  组头 `【project：{name}】`，无 project 用「未标注」。

为什么把 `id` 和 `status` 都印出来：dream 的核心动作是 `memory_update(id, …)` 与 `memory_update(id, status:'stale'|'archived')`，模型必须有 id 才改得动；把 `status` 印出来才能判断「这条已经完结了，要不要合并/归档」。

### 7.7 租约：防重复整理的唯一机制

状态全在 SQLite，**进程内没有权威状态**（重启后照样能续）：

| 位置 | 字段 |
|---|---|
| `windows` | `dream_owner`（`${pid}:${8位随机}`）、`dream_started_at`、`dream_progress_at`、`dream_group_idx`、`dream_T` |
| `dream_meta` | `dreamplan:<sid>`（整份 `rounds` JSON 快照）、`dreamfail_t:<sid>` / `dreamfail_c:<sid>`（失败计数） |

流程：

1. `claimDream(sid, owner, T, leaseMs)` —— 先 `INSERT OR IGNORE` 占位行，再 `UPDATE ... WHERE dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= now - leaseMs`，`.changes === 1` 即抢到；
2. 写 `dreamplan:<sid>` 快照（这样重启后不必重算范围，保证三轮面对的是同一批条目）；
3. 发第 0 组；心跳每 60 s `touchDreamLease`（上限 6 小时，防僵尸轮永续）；
4. 每组结束 `advanceDreamLease(sid, 旧idx, leaseMs)` —— CAS 语义 `SET dream_group_idx = dream_group_idx + 1 WHERE ... AND dream_group_idx = ? AND dream_progress_at > ?`，成功才发下一组；
5. `nextIdx >= rounds.length` → `finalizeDream(..., 'done')`：`stampDream` 把本会话条目的 `updated_at` 抬到 `T`（**这就是 dream-header 里那个「封存时间戳」**）、`finishDream` 清租约 + 清失败计数 + 删 `dreamplan`。

**`T` 到底是什么**（`dream.ts:407`）：

```ts
const T = win && win.last_event_time > 0 ? win.last_event_time : Date.now()
```

不是「本轮开始时间」，而是**这个窗口最后一次活动的时间**。语义上更准：把窗口「截至它安静下来那一刻」的内容封存起来。所以本机能看到 `T=2026-11-17T22:11Z` 而租约是 2026-11-18 才建立的 —— 那个会话昨天安静，dream 今天才轮到它。

`stampDream` 为什么重要：它把「这一批记忆在这个时刻被整体审视过」写成可比较的绝对时间，下一次 dream 看到 `updated_at > T` 就知道「这条在封存之后又被改过」。

`DREAM_LEASE_MS = 30 分钟`：单组超 30 分钟没动静即视为死轮。

### 7.8 失败、中断、退避

| 情形 | 处理 |
|---|---|
| 用户打断 / turn aborted | `abortDream` → `finalizeDream(...,'aborted')`：清租约但**不 stamp**（内容没整理完，不能声称封存过） |
| 插件轮报错 `TRANSPORT` / `CONTEXT_WINDOW_EXCEEDED` / 网络类 | `releaseDream` 但**不计数**（不是模型的错），广播 `active` |
| 其它错误 | `handleMemoryTurnFailure`：`recordDreamFailure` 累加，`< 3` 次只 release 等下次，`>= 3` 才放弃并 warn |
| 进程崩溃留下孤儿租约 | `recoverInterruptedDream`：有进展（`group_idx > 0`）→ 直接 stamp + finish；零进展 → 记失败，累积到 3 次封存 |
| resume 失败 | `RESUME_BACKOFF_MS = 6 小时` 退避 + `resumeInFlight` 去重 |

`DREAM_MAX_ATTEMPTS = 3` + `DREAM_RETRIGGER_COOLDOWN_MS = 6h` 的组合意思是：**同一个窗口最多努力三次，失败后 6 小时内不再试**，绝不无限重试烧 token。

### 7.9 状态广播

`collectDreamStates(sessions)`（`dream-signal.ts:54`）产出两态：

- `dreaming`：有有效租约（`now - dream_progress_at <= 30min`）—— 最高优先级；
- `dreamed`：`last_dream_time` 非空且 `last_event_time <= last_dream_time`（整理后没新活动）。

`/dreamed-sessions` 返回这两个数组，客户端画月牙（§10.4）。`DreamStateBroadcast` 另提供 SSE：`event: dream\ndata: {sessionId,state,field?,value?}`，`state ∈ dreamed|dreaming|active|skip|unskip|scope`。

### 7.10 一个诚实的说明：delegate 已经是历史

`delegate.ts` 只剩 47 行，三个常量：`REFLECT_DELEGATE_MARKER='【记忆反思标记】'`、`DREAM_DELEGATE_MARKER='【记忆整理标记】'`、`REFLECT_DONE_DELEGATE_MARKER='【记忆反思完成标记】'`，以及 `parseModelSpec`。**v0.24 起「fork 子代理执行记忆轮」的实现已经移除**，改成「同一会话内换模型路由执行」（§6.4）。

这三个 marker 仍被 `index.ts` 用来识别**旧会话里遗留的**delegate 消息；客户端 §10.3 的「隐藏 meow-memory 子代理行」也主要是为了兼容历史上由 fork 产生的那些行。读代码时不要把这两块当成仍在生效的主路径。

---

## 8. 权限、信任与开关：四层闸门

meow-memory 的自动行为很多（自动注入、自动反思、自动整理），所以它做了**四个互相独立的闸门**，任何一层都能把某个工作区/某个会话关掉。

### 8.1 第一层：全局 `enabled`

`config.enabled === false` → `applyInner` 在装完配置后直接 `return`（`index.ts:1211`）：不注册工具、不注册 guide、不装注入链、不起 dream。只留日志与配置读取。

### 8.2 第二层：工作区黑名单 `disabledWorkspaces`

- `workspaceDisabledMatch(list, ws)`（`index.ts:718-721`）：对两边都做 `normalizeWorkspacePath` 后**精确比较**（不区分大小写、统一分隔符），不做前缀/包含匹配 —— 避免 `D:\a` 把 `D:\a2` 也关掉。
- 命中后：`memoryReadOff` 恒真、dream sweep 整片跳过（`dreamSweepBlocked`）、工具 gate 全拒。

### 8.3 第三层：会话三档 `dream / inject / write`

存在 `dream_skip` 表，一行一个会话，三列各自 0/1：

| 列 | 关掉后 | 现象 |
|---|---|---|
| `skip_dream` | 不再自动整理 | 会话列表不出现月亮图标 |
| `skip_inject` | 不再自动注入 | 首轮快照、命中、重注入全不出现 |
| `skip_write` | 不再写入 | `remember`/`update` 被 gate 拒绝，提示可解除 |

- 语义统一为「`1` = 已关闭」（`getMemoryScope` 返回 `{dream,inject,write}` 的 **true = 开启**，取反存在一处，客户端也是反向语义）。
- `setMemoryScopeField` 写完后若三列全 0 就 **删行**（表只保留有状态的会话，`dream_skip` 长期为 0 行是常态）。
- 三档都通过 `setMemoryToolGate` 落到工具层（`index.ts:1229-1247`）：`refuseRead = memoryReadOff`、`refuseWrite = memoryWriteOff`；**整理轮（`isPluginTurn`）写入豁免**，否则 dream 自己会被 `skip_write` 关死。
- 客户端入口：会话「…」菜单里一项「记忆参与度」，弹出插件自绘面板两个开关（`inject` / `dream`），见 §10.4。

### 8.4 第四层：外部记忆库信任门（issue #64）

**问题**：工作区目录里可能带着别人预置的 `.dsh-meow/`（clone 外部仓库时）。如果无脑信任，仓库作者预置的"记忆"就会以用户长期记忆的身份被注入 —— 这是提示注入的现成通道。

**判定**：

- 一个工作区是「可疑外部库」= `.dsh-meow/memory.db` 存在，但 `trusted-workspaces/<sha256(normalizeWorkspacePath(ws))>.json` 不存在（`isUntrustedMemoryWorkspace`）。
- 信任标记文件名是 **路径的 sha256**（不是把路径塞进文件名），内容 `{path, trustedAt?, trustedSource?, noticedAt?}`，tmp+rename 原子写。
- `trustedSource` 三值记录来源：`'created-empty'`（插件自己新建的空库，见下）、`'window-index-seed'`（从 `window-index.json` 反推出来的历史工作区）、`'meow-trust'`（用户手动敲命令）。

**自动信任的两种情况**：

1. `getDb()` 新建库时调 `registerCreatedWorkspace()` —— **空库是插件自己造的，天然可信**；判定"空"时忽略 `CREATION_DIR_IGNORE = {memory.db, memory.db-wal, memory.db-shm, memory.db.tmp, dream-debug.log}`，即目录里只有这些文件才算「刚创建」。
2. `seedTrustedWorkspaces()`：启动时从 `window-index.json` + 各库 `windows` 表反推"插件确实在这用过"的工作区，补标记。

**未信任时的行为**（`index.ts:1490-1508`）：

- 首条真实用户消息前插一次 `external-memory-notice` 通知（文案说明「此工作区自带记忆库，已暂停；如是你自己的项目，输入 `/meow-trust` 恢复」）；
- `hasExternalNoticeShown` / `markExternalNoticeShown` 保证**整个进程只提示一次**；
- 之后所有注入链 return，工具 gate 全拒，dream 不跑。

**恢复**：`/meow-trust` 命令 → `trustWorkspace(ws)` 写标记（`trustedSource:'meow-trust'`）→ `enableWorkspaceTrust()` 打开全局闸 → 立刻生效，无需重启。反向的 `disableWorkspaceTrust()` 只给测试用。

### 8.5 闸门的组合语义

```
能否注入 = enabled ∧ ¬workspaceDisabled ∧ ¬untrusted ∧ ¬scope.inject
能否写入 = enabled ∧ ¬workspaceDisabled ∧ ¬untrusted ∧ ¬scope.write   （整理轮豁免）
能否整理 = enabled ∧ dream.enabled ∧ ¬workspaceDisabled ∧ ¬untrusted ∧ ¬scope.dream
```

四条都 fail-closed（拿不准就当关），但**每一条都有自己的日志与客户端可见反馈**，不留"静默失效"。

---

## 9. HTTP 与命令面

### 9.1 三条路由（`index.ts:1908-2033`）

全部经 `authGateLazy`（`auth-gate.ts`）：每个请求现取 `connection` 服务，有鉴权就复用它（`requestRejection` 数字原样返回、`401 → 'unauthorized'`）；服务缺失时降级为**环回 Host fence**（只接受本机回环地址，否则 403）；连降级条件都不满足时 503 `meow-memory: authentication service unavailable`。`onDegraded` 只警告一次，避免刷日志。

| 方法 | 路径 | 响应 | 用途 |
|---|---|---|---|
| GET | `/meow-memory/dreamed-sessions` | `{sessionIds, dreamingIds}` | 会话列表月亮图标；`collectDreamStates(sessionPersistence.list())` 读 `windows` 表 |
| GET | `/meow-memory/dream-events` | SSE 流 | 状态变更推送（`broadcast.handle`） |
| GET | `/meow-memory/skip-dreams` | `{sessionIds, scopes:[{sessionId,dream,inject,write}]}` | 客户端初始化三档开关状态 |
| POST | `/meow-memory/skip-dreams` | `{ok, field, value}` | 改三档开关 |

POST 细节：

- 请求体两种形态：新 `{sessionId, field:'dream'|'inject'|'write', value:boolean}`；旧 `{sessionId, skip:boolean}`（等价 `field='dream'`）。
- `readJsonBody(req, 65_536)`：超 64 KB 直接 reject `request body too large`；空 body 当 `{}`；非法 JSON 报 400。
- 错误码：400（缺 sessionId / 非法 field）、404（`resolveWorkspaceForSession` 找不到该会话）、500（其余）。
- 成功后 `broadcast('skip'|'unskip')` + `broadcastScope(field,value)`，客户端据此即时更新图标与面板。

### 9.2 命令

- `/dream`：手动对本窗口发起一次整理。会走与自动调度相同的租约流程（`claimDream`），所以并发点两次不会双跑。
- `/meow-trust`：信任当前工作区的外部记忆库（§8.4）。
- 两者都通过 `commands` 服务注册，1 s × 20 次重试，`ctx.effect` 自动注销。

### 9.3 一个关键取舍：客户端不用 SSE

`/dream-events` 这个 SSE 端点在宿主侧仍然存在，但**客户端 v0.32.8 已经不用它**：改成「所有订阅者共享一条 60 s 轮询」（`client-dream-events.ts`，首个订阅者起 `setInterval`，末个离开即清）。原因写在头注：每页开一条 `EventSource` 在 Electron 多视图/多次刷新下会泄漏连接；轮询 diff 简单、可复用、失败静默。SSE 保留给未来的客户端或外部集成。

---

## 10. 客户端：全部靠 DOM 后置装饰

客户端产物 `lib/client.js` 只导出四项：`MemoryFoldDock`、`apply`、`inject`、`mountMemoryFoldView`。DSH 只消费 `apply` 与 `inject` 两个契约点。

### 10.1 契约与注册

- `export const inject = ['slots', 'sessions', 'remote.settings']`（`client.ts:854`）。
  **故意不声明** `settingsScope` / `configForms`（0.1.6 与 0.1.7 各只有其一，写进 inject 会让缺该服务的宿主整插件 pending）；`remote.settings` 必须声明，否则 cordis 的 rejectGuard 让属性访问直接抛。
- `apply` 里四件事，各自 try/catch 隔离（宿主对 entry 激活失败的处理是「web boot 致命错误」，所以必须逐包隔离）：i18n → 四个后台管理器（dream 图标、delegate 状态同步、skip 管理、菜单月亮）→ 设置页 → 全局 `<style data-meow-memory-css>`（注入前先删旧 style，防热重载规则堆积）。
- 两个槽位：
  - `conversation.composer.dock`（order 90）→ `MemoryFoldDock`，一个 `display:none` 的隐形哨兵，只用来拿「本会话滚动区」；
  - `conversation.session.header.actions`（order 200）→ delegate 隐身逻辑。
  **不挂** `conversation.session.header.lineage`：那是 single 槽、被官方 `SubagentHeaderLineage` 独占，同槽注册抛错、顶替则毁官方 UI。
- 设置页走顶级 `settings.section`（order 35），`label` 是函数（外壳不订阅 locale，所以语言切换时插件自己重注册）。

### 10.2 注入消息折叠

- 识别三重条件：`node.kind ∈ {context, turn-trigger}` + `isMeowSource(source)`（认 `plugin:meow-memory` 与旧的 `{kind:'plugin', plugin:'meow-memory'}`）+ 文本**前 40 字符**含 `[meow-memory-reflect]` / `[meow-memory-dream]`。只看开头是刻意的：防"记忆正文里提到 marker"造成自我误判。
- meta 优先：读 `sections` 里 `name === '__meta__'` 的 `kind`（`initial|reinjection|hit|reflect-marker|reflect-done-marker|dream-marker`）；无 meta 则对老格式做文本嗅探（`===== 长期记忆 =====`、`可能相关的记忆，仅供参考：`、`本轮用户prompt：` 及其英文等价），用 `lastIndexOf` 拆出「注入部分」与「用户 prompt」。
- 渲染：把原行打 `data-meow-memory-folded="true"` 隐藏，之前插一条胶囊横条 + 一个 `max-height:70vh` 的展开体。注入横条右对齐、`max-width:82%`，视觉上归到用户气泡一侧。
- **幂等是这套设计的命门**：元素只创建一次，文本 `if (bar.textContent !== label)` 才写，`title` 同理。注释直言：重复写文本会触发自己的 MutationObserver → 自我循环，「横条被反复替换，点击必然丢失」。
- 展开体是原始行 `cloneNode(true)` 后删掉 flow key / anchor key（防被当原始行重复处理）；因为宿主详情行是 React 条件渲染（折叠时不在 DOM、事件也不复制），所以另用快照数据补 `data-meow-detail-body` 并挂原生 click 切换。dream 分组按 `[meow-dream-group n/total · label]` 切小节。
- **0.2.x 兼容点**：只有 `start.exact === true` 才隐藏原行 —— 回退行可能是用户消息或 turn 首行，绝不能藏（issue #72）。
- 刷新：MutationObserver（80 ms 防抖）+ 语言切换重放 + delegate 状态变更重放；每次先清理「不再属于任何组」的 folded 标记；折叠导致变矮且原本贴底（≤160 px）时把 `scrollTop` 拉回底部（issue #109）。

### 10.3 delegate 行的隐藏

在 v0.24 之前，配置 `delegate.model` 会把反思/dream **fork 成子代理**执行，于是 DSH 会话头部的「子代理」列表会冒出 `meow-memory …` 条目 —— 插件实现细节不该给用户看。v0.24 起执行体已改回同一会话內换模型路由（§7.10），但**旧会话里遗留的子代理条目仍然存在**，且 delegate 的三个历史 marker 常量还在被识别，所以这段隐身逻辑保留至今。

宿主三条路都堵死（descriptor 无隐藏字段、`subagents.list` 无过滤参数、无删除会话 API），所以只能在 DOM 层隐身：

- 全页扫 `[role="treeitem"]`，`aria-label` 以 `meow-memory ` 开头 → 打 `data-meow-vanish-row` 并 `display:none`，失配则还原；
- 当 `othersCount === 0 && mineCount > 0 && lineageTotal <= mineCount`（列表里只有我的子代理）时，把整个 trigger 也藏掉；
- 任何异常 → `console.warn(... 'fail-open，保持官方显示')`，宁可见也不误藏。

### 10.4 会话列表月亮图标 + 记忆参与度面板

- 三态：`dreamed`（金黄月牙）、`dreaming`（呼吸动画）、`skipped`（灰月牙+斜杠，SVG mask id 每次随机防多图标互染）。优先级 `dreaming > skipped > dreamed`。
- 插入点：`div[role="treeitem"][class*="_sessionRow"]` 内的 `[class$="_slot"]`（必须 `class*=`，`class$=` 遇 `_selected` 追加类必失配）；无 slot 时行首内联。
- 数据：轮询 `/dreamed-sessions` + `/skip-dreams`，60 s 一次，首个订阅者起、末个停；DOM 侧再挂 120 ms 防抖 observer 兜底重放。
- 菜单项：在会话「…」菜单 `[role="menu"]` 里 clone 第一个 `menuitem` 注成「记忆参与度 · <状态>」，点击 `capture + stopPropagation` 打开插件自绘面板（`z-index:2147483647`），两行开关直接 `POST /meow-memory/skip-dreams`，失败**本地回滚并重渲染**。
- 会话 id 解析双路：优先 `[class*="_sessionRow"][class*="_menuOpen"]`，兜底点击捕获的 `pendingSid` + 1500 ms 时间窗；页面上没有 menuOpen 会话行时返回 `null`（工作区行同样带 `_menuOpen`，issue #8）。

### 10.5 设置页

- 字段表 `FIELDS` 覆盖：`enabled`、`hitTopK`、`titleMax`、`reflect`、`reflectTurns`、`delegate.model`、`delegate.effort`、`dream.*`（7 项）、`promptLang`、`projectDir`、`homeDir`（三预设 + 自定义）、`autoMigrate`。
- 读写两条腿：有 `settingsScope`（0.1.6）就 `bind({namespace})`；否则轮询 `configForms.get('meow-memory')`（0.1.7，400 ms × 75 次 ≈ 30 s 后放弃并留日志）。
- `scope.set` 的 path 是**单层键**，所以子字段（如 `dream.idleMinutes`）要把 user 层的父对象整体合成后 `set(sub, parent)` —— 否则徽章会全变「已覆盖」，并触发过「改完弹回」的旧 bug。
- `scope.set` 永不 reject，成功与否只能回读 `getSnapshot().user` 判定（`landed()`），失败给 300 ms 追赶期再判。
- 恢复默认：有出厂默认就**写入出厂默认值**，无默认才删 user 层键 —— 只删键会把 `cordis.patch.yml` 手编值当成「默认」。
- `snap.mode === 'memory'`（0.1.7 非 loopback）直接亮「只读镜像」横幅并拒绝写入；`!snap.writable` 显示只读。
- 设置页**不做「已生效」的假提示**：配置在 apply 时解析，写进 `settings.yaml` 的 user 层需要热重载/重启插件才生效，这一点写在页顶摘要里。

### 10.6 i18n

- 三语言 zh / en / pt-br，`FALLBACK_CHAIN = {zh:['zh','en'], en:['en'], 'pt-br':['pt-br','en']}`，默认 zh。
- 语言服务**探测式获取**（`ctx.get('locale')`），绝不写进 `inject` —— 否则无 locale 的宿主整插件挂起。无服务时读 `navigator.languages`，`pt_BR` 归一到 `pt-br`；冷启动竞态（服务已存在但未注册）用 1 s × 30 重试补装。
- 字典三套各 96 条，`UiKey` 由 `client-keys.ts` 的 `UI_KEYS` 推导，缺键/多键**编译期报错**，运行期还有 `missingKeys()` / `extraKeys()` 两道校验。
- 纯 DOM 装饰模块（菜单项、面板、横条）在语言切换时必须**重放**：`registerUiReplayer(fn)` + `replayUiForLocale()`，否则会出现「切成英文、菜单还是中文」。

### 10.7 为什么全是 DOM hack

因为 DSH 的客户端扩展点只有 slots + 少量 hooks，没有「自定义消息渲染器」「会话列表装饰槽」「子代理列表过滤器」。插件要做的三件视觉工作（折叠注入块、隐藏自己的子代理行、给会话打标记）恰好都在这三处盲区，所以只能：**用稳定数据属性定位 → 建自己的节点 → 幂等写入 → fail-open**。所有宿主选择器都写死字符串并附注释说明为什么这么选（`class*=` 而非 `class$=`、`aria-label` 取最后一个整数、不依赖内容哈希类名），这是这类 UI 唯一的生存策略。

---

## 11. 工程细节：兼容、日志、迁移、home

### 11.1 六处能力探测（这是代码量的大头）

插件要在 dsh 0.1.2 – 0.2.x 之间都能跑，所以几乎每个服务都写了「有就走 A、没有就走 B」：

| 服务 | 探测点 | 降级 |
|---|---|---|
| `settings` | `installSection`（0.1.3+）/ `register`（0.1.2-）/ 只有 `describe`（0.1.7） | 等 250 ms 后按纯代码配置继续 |
| `settings.describe` / `write` | 无 `installSection` 时**改写原型**：`describe` 现场重算 `mergeConfigLayer(base, user)`；`write` 成功后 `hotSwitchHomeDir` + `refreshPromptLang` | 只在 0.1.7 盲区生效 |
| `systemPrompt` | `section()` | 1 s × 20 重试后放弃 |
| `webServer` | `route()` | 同上，客户端 UI 退化 |
| `commands` | `register()` | 同上 |
| `agent.model.select` | 属性是否存在 | 改 `agent/request` 的 route |

`installSettingsSectionCompat`（`index.ts:638-693`）是最绕的一段：它要同时兼容三种宿主形态，还要检查 `fiber.state` 是否已是 `DISPOSED(4)` / `UNLOADING(5)`（此时不再回填，否则会往将死的 fiber 上挂东西）。

**取证壳**：`ctx.inject(['settings'], …)` 里还装了三层诊断 —— `settings.write` 抛异常写 `settings-diag.log`、`configEditor.entries/edit` 记录取证、`describe` 三层 dump（一次即时 + 一次 5 s 后）。这是为了让「设置页显示的值和实际生效的值不一致」这类问题有据可查。

### 11.2 日志与自清理

| 文件 | 内容 | 策略 |
|---|---|---|
| `<home>/perf.log` | apply 计数、事件吞吐、注入耗时 | 每 5 s 一条；超 5 MB 轮转为 `perf.log.old`（保一代） |
| `<home>/apply-error.log` | apply 阶段异常堆栈 | 48 h 后由 `sweepHomeLogs` 删除 |
| `<home>/settings-diag.log` | 设置读写异常 | 同上 |
| `<ws>/.dsh-meow/dream-debug.log` | dream 轮失败细节 | 不在清理白名单（属工作区数据） |

`sweepHomeLogs()` 只删 `HOME_LOGS` 白名单里的文件，且按 mtime 超 48 h —— 它**不会**碰 `window-index.json`、`trusted-workspaces/`、`home-dir.json` 这些状态文件。

### 11.3 两代迁移器

**`migrate.ts`（PROJECT.md → SQLite，一次性）**

- 门槛：`db.isFresh() && existsSync(PROJECT.md)`，否则返回 null；
- 解析：`## 标题 (category)` 分节，`- ` 开头为条目；
- 路由表：`fact→fact`、`mistake→lesson(corrected=1)`、`preference→user`、`user_said→project`、`lesson→lesson`、`detail→project`（detail 内部再按「路径/端口/结构/插件/API」等关键词分 project 还是 fact）；
- 项目启发式：`femm*→femo`、`meow-eyes→meow-eyes`、`meow-memory→meow-memory`、`dsh/3080/3081→dsh`，兜底 `dsh`；
- 收尾把原文件 `rename` 成 `PROJECT.md.imported`（**不删**）；
- 触发点：会话**首条真实用户消息**且 `autoMigrate=true`（默认 true）。

**`migrate-v0.ts`（会话日志内的 memory 字段改写）**

- 目的：老版本把记忆塞在会话事件的 `memory` 字段里，新版本要求 `sections:[{name:'__meta__',…}]`。它直接改 `session.jsonl.zstd` 的字节。
- 做法：手写 zstd 帧/块边界扫描（`ZSTD_MAGIC = 0xfd2fb528`），逐帧解压 → 改行 → 重新切帧（帧 1 = header 行独立，帧 2 = 其余合并）→ 每帧带 checksum → `writeFileSync(tmp)` + `rename` 原子替换。
- 安全阀：只碰含 `"plugin":"meow-memory"` 且含 `"memory":` 的行；改前 `JSON.parse` 全行、改后再 parse 校验；任何不认识的行原样放过；`locateNextMemory` 50 次、`migrateLine` 10 次循环守卫。
- 备份：`$DSH_HOME/pre-migrate-backup/<相对路径>`，只写一次、绝不删原文件。
- 幂等：状态文件 `migrate-v0-state.json` 的 `migrated:true` 即跳过；**只有零错误时才置位**，有错下次启动重试。
- 本机 `migrate-v0-state.json` 90 B，说明这条迁移已经跑过并置位。

### 11.4 home 目录切换（`switchHomeDir`）

| 情形 | 行为 |
|---|---|
| 目标 = 源 | `{changed:false, mode:'same'}` |
| 目标已存在且非空 | 直接启用，`mode:'reused-nonempty'`，**绝不覆盖** |
| 目标是空壳 | 先 `rmdir` 拆掉，再走复制 |
| 同盘 | `renameSync(from, to)` 整目录瞬移，`mode:'rename'`（**源随之消失**） |
| 跨盘 / 被占用 | `cpSync(recursive)`，`mode:'copy'`，**源目录保留不删** |
| 失败 | `mode:'failed'`，active 留在原处 |

成功后写两处：指针 `$DSH_HOME/storages/meow-memory-home.json`（含 `migratedFrom/migratedAt/mode/files`）与目标目录内 `home-dir.json`。两处写失败都不影响切换本身。

本机就是 `mode:'copy'`：从 `C:\Users\Administrator\.dsh-meow` 复制到 `D:\dsh-home\storages\meow-memory`，C 盘原目录**仍在**（符合「copy 不删源」的语义）。

### 11.5 fail-open 的三层

1. **消息层**：注入链任何异常 → `next()` 的原 decision 原样返回，人类这条消息照发；
2. **工具层**：gate 拒绝走 `throw new Error(refusal)`，是「工具报错」不是「插件崩溃」；
3. **UI 层**：客户端所有 DOM 操作 try/catch，`console.warn('… fail-open，保持官方显示')`，宁可多显示也不误藏。

### 11.6 性能上的实际做法

- 每次检索都是**全表读入 + 内存打分**，没有索引、没有 FTS。以本机最大库（320 条 lesson）测算，这个量级完全够用；十万条级别会明显变慢，这是明确的容量边界。
- 事件侧 5 秒节流写窗口、DOM 侧 80/120 ms 防抖、perf 日志 5 秒一条，都是为了不让插件本身成为热点。
- `perf.log` 里 `注入耗时 > 10 ms` 才记一条，说明正常路径是亚毫秒级（纯内存）。

---

## 12. 评价：这套设计好在哪、代价在哪

### 12.1 三个真正聪明的点

1. **注入用合成消息而非改 prompt**。副作用全在 message 数组里，会话日志可回放、客户端可折叠、压缩后还能重注入；system prompt 恒定则 KV 缓存不受影响。这条决定了整个插件的可维护性。
2. **写入交给 agent 自己**。插件不做 NER、不做摘要抽取，只在「干完一件事」时递上一句「要不要记一笔」。记忆质量等于模型质量，插件只负责时机、去重、落库。`DEDUP_THRESHOLD=0.8` 的 Jaccard 合并 + 「只合 active」是这套轻量写入的关键护栏。
3. **dream 用「租约 + 快照 + CAS」而不是内存状态**。整理是长事务（三轮、可能跨小时），全部状态落在 `windows` + `dream_meta`，重启可续、并发只有一个、失败三次放弃、`stampDream` 给出可比较的封存时间戳。这套东西比多数「后台任务」实现得更严谨。

### 12.2 明确的代价

| 代价 | 来源 | 表现 |
|---|---|---|
| 反思/dream 都吃**主会话上下文** | 不自建子会话（v0.24 后的选择） | 长会话里记忆整理的成本 = 一次完整上下文的推理 |
| 检索容量上限 | 无索引、全表扫 | 万条以上会慢；靠 `status` 与 project 过滤缓解 |
| 客户端极脆 | 全靠 DOM 选择器 | 宿主改类名/结构就可能失效，只能靠 `data-*` 与 `aria-label` 兜 |
| 双版本兼容代码占比高 | 支持 0.1.2–0.2.x | `index.ts` 里一半篇幅在处理宿主差异 |
| 注入可能"喂偏" | 命中基于关键词而非全文 | 关键词写得差 → 该命中的不命中；`hitTopK=2` 又限制了召回 |

### 12.3 观察到的几处「历史沉淀」

- `noteActivity()` 是死代码（§7.2）：idle 判定早已改用 `windows.last_event_time`。
- `delegate.ts` 只剩常量与 `parseModelSpec`（§7.10）：fork 子代理执行体在 v0.24 已移除，客户端的「隐藏子代理行」主要服务历史会话。
- `source.memory` 与 `{kind:'plugin', plugin:'meow-memory'}` 是旧格式兼容读法，与新的 `sections.__meta__` / `plugin:meow-memory` 并存。
- `setDreamSkip` / `isDreamSkipped` / `listDreamSkips` 是 `dream` 单档时代的兼容层，现在委托到三档 `getMemoryScope`。
- `dream_meta.value` 声明 `INTEGER` 却存字符串 —— 依赖 SQLite 动态类型，能跑但不严谨。

这些都不是 bug，是「一个已经迭代 30 多个小版本的插件」的正常沉积。判断它们是否还该留，要看对应旧版本是否还在支持范围内。

### 12.4 一句话总结

> meow-memory 的本质是**一套给 agent 用的「笔记本 + 索引卡 + 定期归档」工作流**，只不过笔记本是 SQLite、索引卡是关键词、归档是让 agent 自己重读一遍再改。它把「记忆」这件事拆成四个可独立关闭的动作（注入 / 检索 / 写入 / 整理），每个动作都 fail-open，每个动作都有刹车 —— 这比「做一个向量数据库再塞进 prompt」要笨，但可控得多。

---

## 附录 A：默认配置与关键常量

```yaml
enabled: true
projectDir: .dsh-meow
homeDir: ''                      # '' | default | dsh-storage | plugin-root | 绝对路径
hitTopK: 2                       # 0..10
titleMax: 40                     # 10..200
reflect: true
reflectTurns: 7                  # 1..50
autoMigrate: true
promptLang: ''                   # 空=未设置（会出一次 welcome 提示）
disabledWorkspaces: []
backup.enabled: false
delegate: { model: '', effort: '' }
dream:
  enabled: true
  idleMinutes: 180
  suppressWindows: ['09:00-12:00', '14:00-18:00']
  suppressLeadMinutes: 15
  checkMinutes: 15
  timeZone: Asia/Shanghai
  rulesReviewDays: 2
```

| 常量 | 值 | 出处 |
|---|---|---|
| BM25 `k1` / `b` | 1.5 / 0.75 | `bm25.ts:278` |
| 衰减豁免 | `importance >= 3` 或 `raw >= 0.85*maxRaw` | `bm25.ts:297` |
| 去重阈值（Jaccard） | 0.8 | `tools.ts:189` |
| 命中 query 截断 | 500 字符 | `inject.ts` |
| 无 keywords 回退 | 正文前 100 字 | `inject.ts` |
| 重注入上限 | 项目 8 / 记忆 20 | `inject.ts:60,63` |
| dream 租约 | 30 分钟 | `dream.ts:232` |
| dream 最大尝试 | 3 次 | `dream.ts:239` |
| dream 重触发冷却 | 6 小时 | `dream.ts:260` |
| dream 旧窗阈值 | 24 小时 | `dream.ts:263` |
| dream 心跳 | 60 秒（上限 6 小时） | `dream.ts:357` |
| tick 全局闸 | 60 秒 CAS | `dream.ts:1057` |
| resume 退避 | 6 小时 | `dream.ts:846` |
| reflect turnText | 截断 2000 字符 | `reflect.ts:20` |
| reflect 排队上限 | 512 | `index.ts:1740` |
| HTTP body 上限 | 64 KB | `index.ts:2117` |
| 日志保留 / 轮转 | 48 h / 5 MB | `index.ts:165-199` |
| 设置源等待 | 250 ms | `index.ts:697` |
| 事件写窗口节流 | 5 秒 | `index.ts:1427` |
| 客户端折叠防抖 | 80 ms | `client.ts:685` |
| 客户端图标防抖 | 120 ms | `dream-icon.ts:254` |
| dream 事件轮询 | 60 秒 | `dream-events.ts` |

## 附录 B：模块职责一览

| 文件 | 行数 / 体积 | 职责 |
|---|---|---|
| `index.ts` | 135 KB | 装配、配置、注入链、turn 收尾、模型覆盖、HTTP、命令、dispose |
| `db.ts` | 43 KB / 887 行 | SQLite 七层表、CRUD、窗口与 dream 租约、备份 |
| `dream.ts` | 68.5 KB / 1132 行 | dream 调度、轮次、租约推进、失败恢复 |
| `tools.ts` | 48 KB | 7 个记忆工具 + 去重合并 + gate |
| `inject.ts` | 32 KB | 首轮快照 / 命中 / 重注入 / 项目全景 / 会话状态文件 |
| `bm25.ts` | 20 KB / 488 行 | tokenize、BM25、衰减、相似度、话题漂移 |
| `migrate-v0.ts` | 16.5 KB / 378 行 | 会话日志 zstd 帧改写 |
| `auth-gate.ts` | 9.5 KB | 路由鉴权与降级 |
| `trust.ts` | 9.4 KB | 信任标记（sha256 文件名）与播种 |
| `home-dir.ts` | 8.6 KB / 216 行 | home 解析、切换、指针 |
| `prompt-loader.ts` | 7 KB | 槽位模板渲染与语言回退 |
| `dream-signal.ts` | 6.3 KB / 140 行 | 三态收集、SSE 广播 |
| `reflect.ts` | 5.8 KB / 136 行 | scanTurn、连续工具步、反思消息 |
| `migrate.ts` | 5.3 KB / 146 行 | PROJECT.md 一次性导入 |
| `defaults.ts` | 3.2 KB | 默认配置 |
| `delegate.ts` | 2.6 KB / 47 行 | `parseModelSpec` + 三个历史 marker |
| `source.ts` | 2 KB | 插件消息来源标识 |
| `client.ts` 等 18 个 | 190 KB | 折叠、图标、面板、设置页、i18n |

## 附录 C：本机实测

- home：`D:\dsh-home\storages\meow-memory\`（`mode:'copy'`，来源 `C:\Users\Administrator\.dsh-meow`，2026-11-16 迁移，6 个文件）
- 工作区库：12 个，最大 `DSH Live2D`（memory.db 745 KB + WAL 4.1 MB，lesson 320 条、project 173 条）
- `sessions/*.json` 每会话一个，记录 injected/searched/accessed/written/projectsQueried
- `dream_log` 显示该工作区至少跑过 10 次整理，单次 `groups=3 stamped=24` 表示 24 条记忆被重新封存时间戳
- 全机 `memory.db.bak-20261108` 一份 —— 手动备份命名（插件自己只写 `memory.db.bak`，不带日期）

---

*本文件为只读分析产物，未对插件做任何修改。分析基于 v0.32.8 源码（sourcemap 还原）与本机运行时数据。*
