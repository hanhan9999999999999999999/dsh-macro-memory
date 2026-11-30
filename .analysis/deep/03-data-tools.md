# 03 · 存储模型与工具面：从 DDL 到 8 个工具的完整解剖

> 本章只读分析。源码取自 `D:\document\DSH Memory Macro-Regulation System\.analysis\meow-memory-src\`（`db.ts` 887 行、`tools.ts` 926 行、`dream.ts` 1132 行、`bm25.ts` 488 行、`home-dir.ts` 216 行、`index.ts` 2247 行），
> 实测数据取自 `D:\document\DSH Live2D\.dsh-meow\memory.db` 的**只读副本** `.analysis/tmp/probe/memory.db`，探针脚本 `.analysis/deep/probe-db.mjs`、`.analysis/deep/dump-ddl.cjs`。
> 全文所有结论都带 `文件:行号`；SQL 与代码块逐字照抄，未做格式化美化（包含原模板拼接留下的换行逗号）。

---

## 0. 一页速览

| 维度 | 事实 | 出处 |
|---|---|---|
| 存储引擎 | `node:sqlite` 的 `DatabaseSync`（同步 API，直接阻塞事件循环） | `db.ts:1-14`、`db.ts:241` |
| 分表策略 | 每个 level 一张表，共 7 张记忆表（soul/user/project/fact/lesson/topic/rules） | `db.ts:182-198` |
| 辅助表 | `dream_log` / `windows` / `dream_meta` / `dream_skip`（+ `sqlite_sequence`） | `db.ts:249-277` |
| 索引 | **一条 `CREATE INDEX` 都没有**；只有主键自带的 10 个 `sqlite_autoindex_*` | 实测 `sqlite_master`，见 §1.5 |
| 主键 | 36 字符：9 位 base36 毫秒 + `-` + 26 位 hex 随机 | `db.ts:162-165` |
| 写并发 | `busy_timeout=5000`，无显式事务（全库 0 处 `BEGIN`/`COMMIT`） | `db.ts:247`，实测 grep |
| 自愈 | `p(sql)` 捕获 `disk I/O`/`database is locked`/`not open` 后**关连接重开再重放** | `db.ts:214-237` |
| 工具数 | 7 个记忆工具 + 1 个 `memory_dream`（另有 `/dream` 命令面，不在本章） | `tools.ts:917-926`、`dream.ts:510` |
| 检索器 | BM25 × 艾宾浩斯近期权重，前 5 条"盲取"绕过已读过滤 | `bm25.ts:1-13`、`tools.ts:483` |
| 去重 | token 集合 Jaccard ≥ 0.8 即合并，只跟 `active` 条目比 | `tools.ts:180-189`、`tools.ts:279-313` |

---

## 1. 存储布局：文件、表、列、索引

### 1.1 库文件路径与连接缓存

```ts
// db.ts:201-203
export function memoryDbPath(workspace: string, dir = '.dsh-meow'): string {
  return join(workspace, dir, 'memory.db')
}
```

即：**一个工作区一个库**，落在工作区根的 `.dsh-meow/memory.db`（`dir` 由配置 `projectDir` 覆盖）。同一工作区的 `-wal`、`-shm` 就在旁边。

连接按 `workspace + dir` 二元组缓存（`db.ts:837-851`）：

```ts
const key = `${workspace}\u0000${dir}`          // db.ts:840
const creating = !existsSync(memoryDbPath(workspace, dir))   // db.ts:846
```
`creating === true` 说明这是**本机第一次**为该工作区建库，此时调用 `registerCreatedWorkspace`（`db.ts:849`）登记"本机创建"，供信任门（`#64`）区分"自己建的库"与"别人塞进来的库"。这条登记是 §7 门控 `isUntrustedMemoryWorkspace` 的数据来源。

### 1.2 全部 DDL 逐字（取自实库 `sqlite_master`）

实库共 11 张表（含 `sqlite_sequence`）。以下 `sql` 字段原样输出，包含模板拼接留下的 `last_accessed_at INTEGER\n,\n    ...` 这种"换行逗号"形态——这不是排版错误，而是 `COMMON_COLS` 末尾**没有逗号**（`db.ts:179`）、追加列靠模板里自带的前置逗号（`db.ts:184-196`）拼出来的结果。

#### soul / user（无追加列）

```sql
CREATE TABLE soul (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
)
```

```sql
CREATE TABLE user (
  ... 与 soul 完全相同 ...
)
```
（`user` 表 DDL 与 `soul` 逐字一致，此处省略重复。）两表都由 `COMMON_COLS` 原样构成（`db.ts:182-183`）。

#### project（`project TEXT NOT NULL` + `subcategory TEXT`）

```sql
CREATE TABLE project (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
,
    project TEXT NOT NULL,
    subcategory TEXT)
```

#### fact（`project TEXT` 可空）

```sql
CREATE TABLE fact (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
,
    project TEXT)
```

#### lesson（`corrected INTEGER NOT NULL DEFAULT 0` + `project TEXT`）

```sql
CREATE TABLE lesson (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
,
    corrected INTEGER NOT NULL DEFAULT 0,
    project TEXT)
```

#### topic（`goal TEXT` + `project TEXT`）

```sql
CREATE TABLE topic (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
,
    goal TEXT,
    project TEXT)
```

#### rules（只有 `project TEXT`）

```sql
CREATE TABLE rules (
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
,
    project TEXT)
```
`db.ts:197` 的注释明确：`rules.project` 可空，`null` 表示全局准则——这也是 `getMemoryScope`/注入链里"全局准则全量注入"的依据。

#### dream_log（AUTOINCREMENT 自增主键）

```sql
CREATE TABLE dream_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_at INTEGER NOT NULL,
      summary TEXT,
      changes TEXT,
      note TEXT
    )
```
`changes` 是 `JSON.stringify` 后的字符串（`db.ts:529`），列类型是 `TEXT`，与写入一致。`AUTOINCREMENT` 让 SQLite 额外维护 `sqlite_sequence` 表（`CREATE TABLE sqlite_sequence(name,seq)`），这是全库唯一的隐式表。

#### windows（dream 租约状态机）

```sql
CREATE TABLE windows (
      session_id TEXT PRIMARY KEY,
      workspace TEXT,
      last_event_time INTEGER,
      last_dream_time INTEGER,
      dream_owner TEXT,
      dream_started_at INTEGER,
      dream_progress_at INTEGER,
      dream_group_idx INTEGER,
      dream_T INTEGER
    )
```
后 5 列（`dream_owner` / `dream_started_at` / `dream_progress_at` / `dream_group_idx` / `dream_T`）是租约机制上线时 `ALTER TABLE` 补的（`db.ts:312-320`），旧的 `dream_pending` 列已废弃并迁出（`db.ts:322` 把老 `dream_pending=1` 的行翻译成 `dream_owner='legacy-pending'`）。

#### dream_meta（KV，`value` 声明 INTEGER）

```sql
CREATE TABLE dream_meta (
      key TEXT PRIMARY KEY,
      value INTEGER
    )
```
⚠ 这张表被当成"什么都能存"的杂货铺用：既存 `last_check` 毫秒时间戳（整数，正常），也存 `dreamplan:<sessionId>` 的整份 JSON 计划快照（**文本塞进 INTEGER 列**，见 §9 疑点 1）。

#### dream_skip（记忆参与三档开关）

```sql
CREATE TABLE dream_skip (
      session_id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      skip_dream INTEGER NOT NULL DEFAULT 1,
      skip_inject INTEGER NOT NULL DEFAULT 0,
      skip_write INTEGER NOT NULL DEFAULT 0
    )
```
注意 `skip_dream` 的 `DEFAULT 1` 是历史遗留（早期只有"暂停 dream"一档，建行即视为暂停）；现行 `setMemoryScopeField` 在插入时**显式写 0** 再改目标列（`db.ts:715-725`），所以这个 DEFAULT 只服务老行迁移。

### 1.3 表 → 追加列 → 用途 对照表

| 表 | 追加列（相对 COMMON_COLS） | NOT NULL / DEFAULT | 语义 | 出处 |
|---|---|---|---|---|
| `soul` | — | — | AI 自身设定，全量注入首轮，不参与关键词检索 | `db.ts:182`、`tools.ts:455` |
| `user` | — | — | 用户基本信息与偏好，同样只在显式 `level` 时被搜 | `db.ts:183` |
| `project` | `project`、`subcategory` | `project NOT NULL`（无 DEFAULT）；`subcategory` 可空 | 项目条目；`subcategory ∈ {overview,structure,decisions,quotes,ops,todo}` | `db.ts:29`、`db.ts:184-186` |
| `fact` | `project` | 可空 | 原子事实（要求一句话 ≤60 字） | `db.ts:187-188` |
| `lesson` | `corrected`、`project` | `corrected NOT NULL DEFAULT 0` | 经验/被纠正的教训；`corrected=1` 标记"是用户纠正的" | `db.ts:189-191` |
| `topic` | `goal`、`project` | 均可空 | 话题：起因经过结果 ≤300 字，建议填目标句 | `db.ts:192-194` |
| `rules` | `project` | 可空（null = 全局准则） | 设计原则/行为准则；`project='全局'` 且 `importance≥2` 全量注入 | `db.ts:195-197` |
| `dream_log` | 独立表 | `run_at NOT NULL` | dream 运行流水（summary/changes/note） | `db.ts:249-255` |
| `windows` | 独立表 | 仅主键 | 每会话活跃度 + dream 租约 + 轮询游标 | `db.ts:256-266` |
| `dream_meta` | 独立表 | 仅主键 | KV：`last_check`、`dreamplan:<sid>`、`dreamfail_c/t:<sid>` | `db.ts:267-270` |
| `dream_skip` | 独立表 | `created_at NOT NULL` | 三档开关（dream/inject/write），无行 = 全开 | `db.ts:271-277` |
| `sqlite_sequence` | SQLite 隐式 | — | 记录 `dream_log` 的 AUTOINCREMENT 水位 | 实测 |

### 1.4 索引：一条 `CREATE INDEX` 都没有

| 检查项 | 结果 |
|---|---|
| 源码中 `CREATE INDEX` / `CREATE UNIQUE INDEX` 出现次数 | **0**（在 `.analysis/meow-memory-src\` 全目录 grep 无命中） |
| 源码中 `BEGIN` / `COMMIT` / `ROLLBACK` / `SAVEPOINT` | **0**（同样是 0 命中） |
| 源码中 `REFERENCES` / `ON DELETE` / `FOREIGN KEY` | **0** |
| 实库 `sqlite_master` 中 `type='index'` 总数 | 10 |
| 其中 `sql` 字段非空（人工建的） | **0**；10 条全是 `sql=null` 的 `sqlite_autoindex_<table>_1` |

10 个 autoindex 分别来自 `soul / user / project / fact / lesson / topic / rules / windows / dream_meta / dream_skip` 的 `TEXT PRIMARY KEY`（SQLite 对非 `INTEGER PRIMARY KEY` 的主键自动建唯一索引）。`dream_log` 因为主键是 `INTEGER PRIMARY KEY AUTOINCREMENT`（就是 rowid），**不**产生 autoindex。

结论很硬：**除主键点查外，所有查询都是全表扫描**。这在小库（584 行 / 750 KB）下"感觉不到"，但代价结构已经写死在执行计划里。

### 1.5 全表扫的实际代价（EXPLAIN QUERY PLAN + 计时）

实测环境：`.analysis/tmp/probe/memory.db`，`file=749568B page_size=4096 page_count=183 freelist=0`，打开前 `-wal=4120032B`，检查点后 `0B`。

| 语句（调用点） | `EXPLAIN QUERY PLAN` 结果 | 是否全表扫 |
|---|---|---|
| `select * from fact where status='active' order by created_at desc`（`db.ts:481`，即 `list`） | `SCAN fact` + `USE TEMP B-TREE FOR ORDER BY` | ✅ 扫 + 临时 B 树排序 |
| `select * from lesson where id like 'abc123%'`（`db.ts:410`，`findById` 前缀） | `SCAN lesson` | ✅ 前缀 LIKE 无法走索引（`LIKE` 只有 `case_sensitive_like` + 前缀列索引才可能优化，此处无索引） |
| `select * from project where status='stale' and subcategory='todo'`（`db.ts:499`，`listSearchable`） | `SCAN project` | ✅ |
| `select id from lesson where source_session='x'`（`db.ts:788`，`idsBySession`） | `SCAN lesson` | ✅ 7 张表各扫一遍 |
| `select project from fact where project is not null and project != ''`（`db.ts:521`，`listProjectNames`） | `SCAN fact` | ✅ 5 张表各扫一遍 |
| `update fact set hit_count=hit_count+1, last_accessed_at=? where id='x'`（`db.ts:505`，`bumpHit`） | `SEARCH fact USING INDEX sqlite_autoindex_fact_1 (id=?)` | ❌ 主键定位 |
| `select value from dream_meta where key='last_check'`（`db.ts:644`，`getDreamMeta`） | `SEARCH dream_meta USING INDEX sqlite_autoindex_dream_meta_1 (key=?)` | ❌ 主键定位 |
| `select * from windows order by last_event_time desc`（`db.ts:776`，`listWindows`） | `SCAN windows` + `USE TEMP B-TREE FOR ORDER BY` | ✅ |

耗时（重复 200 次取中位，Node v24.17.0）：

| 阶段 | 耗时 | 说明 |
|---|---|---|
| ① 4 层 `select *`（373 行全表扫） | **1.32 ms** | 磁盘已在 page cache，纯解码开销 |
| ② 对 373 条 content 全量 `tokenize` | **4.91 ms** | 与"无索引"无关，是 BM25 的固有成本 |
| ③ BM25 打分 + 排序（近似实现） | **7.49 ms** | |
| ④ 单条 search 近似总耗时 | **13.72 ms** | 其中约 90% 花在分词与打分，取数只占 10% |
| 200 次 `bumpHit` | 201.52 ms（≈1 ms/次） | 主键定位，写入成本可接受 |
| 200 次 `bumpHit` 之外的隐式成本 | — | `bumpHit` 不 touch `updated_at`，不会引发额外排序 |

**代价推演**：`listSearchable` 被 `search` 调用 4 次（一次一层），每次 `SELECT *` 全表；命中后再逐条 `bumpHit`（`k` 条，最多 50 次单行 UPDATE，每次约 1 ms）。因此单次 `memory_search` 的写入成本上限约 50 ms，读成本随行数线性增长。若某工作区记忆涨到 1 万行，仅"取数 + 分词"就会进入 200 ms 量级（线性外推 13.72 ms × 27），此时重复调用 `bumpHit` 的 50 次写会叠加上来——**没有任何索引能救分词，但 `status`/`project`/`source_session` 的过滤本可以用索引降到常数级，现在不行**。

---

## 2. id 生成、排序与模糊解析

### 2.1 `newId()` 逐行

```ts
// db.ts:162-165
export function newId(now = Date.now()): string {
  const t = now.toString(36).padStart(9, '0')
  return t + '-' + randomUUID().replace(/-/g, '').slice(0, 26)
}
```

逐行拆解：

| 行 | 代码 | 含义 |
|---|---|---|
| 1 | `now.toString(36)` | 毫秒时间戳转 36 进制，字符集 `0-9a-z`（小写），字典序 = 数值序 |
| 2 | `.padStart(9, '0')` | 固定 9 位。`36^9 - 1 = 101,559,956,668,415 ms ≈ 1.0×10¹⁴ ms`，约公元 5138 年才溢出，**所以 `padStart` 永远不会截断，只会左侧补 0** |
| 3 | `'-'` | 分隔符，也是"时间前缀"的可判别边界：`upgrade()` 用 `/^[0-9a-z]{9}-/` 判断旧 UUID id（`db.ts:303`） |
| 4 | `randomUUID().replace(/-/g,'')` | 122 bit → 去掉 4 个连字符后 32 个 hex 字符 |
| 5 | `.slice(0, 26)` | 只留前 26 位 = **104 bit 随机**（丢掉 6 位 = 24 bit 熵） |

总长固定 36 字符（9 + 1 + 26）。为什么是 36？因为 `findById` 的模糊判定就是 `id.length < 36`（`db.ts:408`）——长度即契约，任何手工构造的 35 字符 id 都会被当成前缀。

### 2.2 字典序 ≈ 创建序

时间前缀定长、base36、左补 0 ⇒ 字符串比较等价于数值比较 ⇒ **id 的字典序与 `created_at` 单调同序**（同一毫秒内除外）。这带来两个实用性质：

1. `ORDER BY id` 可替代 `ORDER BY created_at`（虽然代码里没用，实际都用 `created_at`）。
2. 前缀 LIKE `id LIKE '0mwkvj4e%'` 天然是"某毫秒区间"的扫描，尽管物理上仍是全表扫（§1.5）。

破坏点：同一毫秒内生成的多条 id，后 26 位随机，**彼此之间无序**。因此"同毫秒 N 条"的内部顺序不稳定；`upgrade()` 重写旧 id 时用 `newId(created)`（`db.ts:304`），同一 `created_at` 的一批旧记忆会共享同一时间前缀，顺序随机。

### 2.3 碰撞概率

| 层级 | 位数 | 说明 |
|---|---|---|
| 完整 id | 104 bit 随机 | 生日界：约 2⁵² ≈ 4.5×10¹⁵ 条才有一半概率撞一次，实际不可能 |
| 同毫秒同库 | 104 bit | 同毫秒内撞 id 的概率同样可忽略 |
| **8 位前缀**（工具 render 里 `id.slice(0,8)`，`tools.ts:305`） | 5 + 26 混合 | 8 位 = 9 位时间前缀的前 8 位（约 36⁸ ≈ 2.8×10¹² ms 粒度 → 实际是"毫秒除以 36 的窗口"）+ 0 位随机。**前缀 = 时间窗口，与条数强相关**：同一 36 进制毫秒窗口内建的条目共享 8 位前缀 |

实测（584 条记忆）：**唯一 8 位前缀 569 个，碰撞 13 个**，其中最狠的 `0mwj7l2y` 撞了 **4 条**。这是 `memory_read` 静默读错条目的真实通道（见 §2.5）。

### 2.4 `findById`：前缀 LIKE，首个命中即返回

```ts
// db.ts:405-415（含原注释）
  /** 跨表定位（UUID 全局唯一，扫描全部表）。id 支持 8 位前缀匹配
   *  （快照/检索结果给的是截断 id；前缀碰撞时取第一个）。 */
  findById(id: string): { row: MemoryRow; level: Level } | undefined {
    const prefix = id.length < 36
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`
      const r = this.p(sql).get(prefix ? `${id}%` : id) as Record<string, unknown> | undefined
      if (r) return { row: this.fromRow(level, r), level }
    }
    return undefined
  }
```

规则：

1. `id.length < 36` → 走 `LIKE '${id}%'`；否则精确等值。
2. 按 `LEVELS` 顺序（`soul → user → project → fact → lesson → topic → rules`，`db.ts:26`）逐层查，**第一个非空就 return**。
3. 同层多命中、跨层多命中，**一律不判歧义**——静默取字典序最小那行（SQLite 无 `ORDER BY` 时按 rowid 顺序返回）。

后果：`memory_read` 传 8 位前缀 `0mwj7l2y`，只会读回 4 条中最早建的那条，**且没有任何提示**。`memory_read` 的 render 直接展示内容，用户无法察觉读错了。

### 2.5 `findByIdAll` 与歧义拒绝

```ts
// db.ts:417-429（含原注释）
  /** 短 id 全量解析（#62）：返回全部前缀命中（跨表）。findById 首条语义只配只读展示；
   *  写路径必须走这里做歧义拒绝——findById 首条 + 拿解析出的全 id 去 update，会绕过
   *  update 内部的 LIKE 歧义守卫，静默改错条目。 */
  findByIdAll(id: string): Array<{ row: MemoryRow; level: Level }> {
    const prefix = id.length < 36
    const out: Array<{ row: MemoryRow; level: Level }> = []
    for (const level of LEVELS) {
      const sql = prefix ? `SELECT * FROM ${level} WHERE id LIKE ?` : `SELECT * FROM ${level} WHERE id = ?`
      const rows = this.p(sql).all(prefix ? `${id}%` : id) as Record<string, unknown>[]
      for (const r of rows) out.push({ row: this.fromRow(level, r), level })
    }
    return out
  }
```
不排序、不去重，收集全部命中。它是**写路径专用**的：注释 `db.ts:418-419` 写得很直白——

> 写路径必须走这里做歧义拒绝——findById 首条 + 拿解析出的全 id 去 update，会绕过 update 内部的 LIKE 歧义守卫，静默改错条目。

歧义拒绝有两处，文案不同：

| 位置 | 触发 | 文案（逐字） | 行为 |
|---|---|---|---|
| `tools.ts:758-764` | `db.findByIdAll(id)` 命中 >1 | ``memory_update: 短 id "${id}" 命中 ${matches.length} 条（${list}），请改用完整 id`` | `throw new Error(...)`，其中 `list` 由 `${m.level}:${m.row.id.slice(0,8)} ${m.row.title \|\| m.row.content.slice(0,40)}` 以 `；` 连接 |
| `db.ts:458-462` | 短 id 先 `SELECT id FROM ${level} WHERE id LIKE ?` 命中 >1 | `[meow-memory] update 拒绝歧义短 id：${level} 前缀 "${id}" 命中 ${matches.length} 行，请用完整 id` | `console.warn` + `return false`（**静默失败，调用方只看到 ok:false**） |

**⚠ 关于 `AMBIGUOUS`**：全源码 grep `AMBIGUOUS` **零命中**。歧义拒绝没有错误码/常量，就是上面两句自由文本；上层也没有 `code` 字段可供程序判别（`tools.ts` 抛的 `Error` 只带 `message`）。如果下游文档或测试在找 `AMBIGUOUS` 这个符号，那是二手转述，不是源码事实。

### 2.6 `upgrade()` 里的 id 重写

```ts
// db.ts:299-305
      // 旧 UUID（不以 9 位时间前缀开头）→ 按 created_at 重写 id
      const legacy = this.p(`SELECT id FROM ${level}`).all() as Array<{ id: string }>
      for (const { id } of legacy) {
        if (/^[0-9a-z]{9}-/.test(id)) continue
        const created = (this.p(`SELECT created_at FROM ${level} WHERE id = ?`).get(id) as { created_at: number }).created_at
        this.p(`UPDATE ${level} SET id = ? WHERE id = ?`).run(newId(created), id)
      }
```
旧版是 UUID v4（36 字符但含连字符、非 base36 前缀）。重写是**逐行 UPDATE、无事务**：中途崩溃会留下"一半新 id 一半旧 id"的库，虽然不影响读（两种形态都能精确命中），但 `id.length < 36` 的前缀语义对 UUID 也成立（UUID 也是 36 字符，恰好不触发前缀分支）。

## 3. `MemoryDb` 方法全解剖

`MemoryDb` 是一个类（`db.ts:206` 起），字段只有两个：`path` 和 `db`（`DatabaseSync` 实例）。所有读写最终都落到 `this.p(sql)` 或 `this.db.prepare(sql)`——**前者带自愈，后者不带**，这个区别在 §4 详述。

### 3.1 CRUD 组

| 方法 | 签名 | 主要 SQL | 返回 | 副作用 / 备注 | 行号 |
|---|---|---|---|---|---|
| `insert` | `insert(row: { level: Level; content: string } & Partial<MemoryRow>): MemoryRow` | 见下方代码块（按 level 动态拼列） | 补全后的 `MemoryRow`（含生成的 id） | 不 touch 任何已有行；**走 `this.db.prepare` 而非 `p()`，无自愈** | `db.ts:351-403` |
| `update` | `update(level: Level, id: string, patch: MemoryPatch): boolean` | `UPDATE ${level} SET ${sets.join(', ')} WHERE id = ?` | `res.changes > 0` | 无条件刷新 `updated_at = Date.now()`；短 id 先解析、歧义拒绝 | `db.ts:431-468` |
| `bumpHit` | `bumpHit(level: Level, id: string): void` | `UPDATE ${level} SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?` | `void` | **只动 `hit_count`/`last_accessed_at`，不动 `updated_at`**——这是"记忆时间戳"与"使用时间戳"分离的关键 | `db.ts:504-509` |
| `stampDream` | `stampDream(level, id, t): void` | `UPDATE ${level} SET updated_at = MAX(updated_at, ?) WHERE id = ?` | `void` | 逐条 UPDATE，无批量 | `db.ts:796-802` |
| `vacuumInto` | `vacuumInto(target: string): void` | `VACUUM INTO '${target.replace(/'/g, "''")}'` | `void` | 单引号转义防注入；备份路径 | `db.ts:347-349` |
| `close` | `close(): void` | — | — | 异常吞掉（`db.ts:541-547`） | `db.ts:541-547` |

`insert` 的动态拼列逻辑（这是全章唯一"按 level 变形"的写语句）：

```ts
// db.ts:371-401
    this.db
      .prepare(
        `INSERT INTO ${full.level} (id, title, content, importance, keywords, status, source_session, hit_count, created_at, updated_at, last_accessed_at
          ${full.level === 'project' ? ', project, subcategory' : ''}
          ${full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? ', project' : ''}
          ${full.level === 'lesson' ? ', corrected' : ''}
          ${full.level === 'topic' ? ', goal, project' : ''}
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
          ${full.level === 'project' ? ', ?, ?' : ''}
          ${full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? ', ?' : ''}
          ${full.level === 'lesson' ? ', ?' : ''}
          ${full.level === 'topic' ? ', ?, ?' : ''}
        )`,
      )
      .run(
        full.id,
        full.title,
        full.content,
        full.importance,
        JSON.stringify(full.keywords),
        full.status,
        full.source_session,
        full.hit_count,
        full.created_at,
        full.updated_at,
        full.last_accessed_at,
        ...(full.level === 'project' ? [full.project ?? '', full.subcategory] : []),
        ...(full.level === 'fact' || full.level === 'lesson' || full.level === 'rules' ? [full.project] : []),
        ...(full.level === 'lesson' ? [full.corrected] : []),
        ...(full.level === 'topic' ? [full.goal, full.project] : []),
      )
```

两个细节：`project` 层 `full.project ?? ''`——因为 DDL 是 `project TEXT NOT NULL`，缺省不能写 `NULL`，于是写入**空字符串**；这就是实库里 `project` 表 `project=''` 计数为 0、而 `fact` 层允许 `NULL` 的原因（`fact.project` 可空）。

`update` 的白名单顺序与"哪些字段只对某些层生效"：

| patch 字段 | 生效条件 | 行号 |
|---|---|---|
| `content` / `title` / `importance` / `keywords`（JSON 序列化） / `status` | 无条件 | `db.ts:438-442` |
| `corrected` | `level === 'lesson'` | `db.ts:443` |
| `project` | `level ∈ {project, fact, lesson, rules}` | `db.ts:444-446` |
| `subcategory` | `level === 'project'` | `db.ts:447` |
| `goal` | `level === 'topic'` | `db.ts:448` |
| `project`（topic 专用分支） | `level === 'topic'` | `db.ts:449` |
| `updated_at = Date.now()` | **只要 sets 非空就追加** | `db.ts:450-451` |

注意 `status` **没有任何取值校验**——`update` 层信任调用方；校验发生在 `tools.ts` 的 `update`（只收白名单三值，`tools.ts:769-772`）。直接调 `db.update(level, id, { status: '删了' as Status })` 会原样写进去，且实库里目前**没有 CHECK 约束**兜底。

### 3.2 查询组

| 方法 | 签名 | SQL | 返回 | 排序 / 过滤 | 行号 |
|---|---|---|---|---|---|
| `findById` | `(id: string)` | 前缀 `LIKE` 或等值，跨 7 表 | `{row, level} \| undefined` | `LEVELS` 顺序，首个命中即返回 | `db.ts:405-415` |
| `findByIdAll` | `(id: string)` | 同上，`all()` | `Array<{row, level}>` | 不排序 | `db.ts:417-429` |
| `list` | `(level, opts: {status?, project?})` | `SELECT * FROM ${level}[ WHERE status = ? [AND project = ?]] ORDER BY created_at DESC` | `MemoryRow[]` | 见下方代码块 | `db.ts:470-484` |
| `allActive` | `()` | 每层 `list(level, {status:'active'})` | `Record<Level, MemoryRow[]>` | — | `db.ts:486-491` |
| `listSearchable` | `(level)` | active + project 层 todo-stale | `MemoryRow[]` | 见 §5 | `db.ts:493-502` |
| `count` | `(level)` | `SELECT COUNT(*)` | `number` | — | `db.ts:511-514` |
| `listProjectNames` | `()` | 5 表 `SELECT project ...` | `string[]`（展开、去重、`localeCompare` 排序） | 见 §6.6 | `db.ts:518-525` |
| `idsBySession` | `(sessionId)` | 7 表 `SELECT id FROM ${level} WHERE source_session = ?` | `Array<{level,id}>` | 无索引 → 7 次全表扫 | `db.ts:785-792` |
| `snapshot` | `(level, opts)` | `list` 别名 | `MemoryRow[]` | — | `db.ts:550-552` |

```ts
// db.ts:470-484
  list(level: Level, opts: { status?: Status; project?: string } = {}): MemoryRow[] {
    const where: string[] = []
    const args: unknown[] = []
    if (opts.status) {
      where.push('status = ?')
      args.push(opts.status)
    }
    if (opts.project !== undefined && (level === 'project' || level === 'fact' || level === 'lesson' || level === 'rules')) {
      where.push('project = ?')
      args.push(opts.project)
    }
    const sql = `SELECT * FROM ${level}${where.length ? ' WHERE ' + where.join(' AND ') : ''} ORDER BY created_at DESC`
    const rows = this.p(sql).all(...args) as Record<string, unknown>[]
    return rows.map((r) => this.fromRow(level, r))
  }
```

⚠ `opts.project` 用的是**精确等值** `project = ?`。而 `MemoryRow.project` 允许 `'dsh,dsh-live2d'` 这种多值（`projectList` 会按逗号拆，`db.ts:112-115`）。实测该库 `lesson` 层就有 7 条 `dsh-live2d,全局`、2 条 `dsh,dsh-live2d`，用 `list('lesson', {project:'dsh-live2d'})` **查不到**它们。这也是 `memory_search` 不走 `list(project:)`、而用 JS 侧 `projectCovers` 过滤的原因（`tools.ts:130-143`）。

### 3.3 窗口组（`windows` 表：活跃度 + 租约）

| 方法 | 签名 | SQL（逐字） | 返回 | 行号 |
|---|---|---|---|---|
| `touchWindow` | `(sessionId, workspace, t)` | `INSERT INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, ?, ?, NULL) ON CONFLICT(session_id) DO UPDATE SET workspace = excluded.workspace, last_event_time = MAX(last_event_time, excluded.last_event_time)` | `void` | `db.ts:556-561` |
| `setWindowDream` | `(sessionId, t)` | `UPDATE windows SET last_dream_time = ? WHERE session_id = ?` | `void` | `db.ts:563-565` |
| `getWindow` | `(sessionId)` | `SELECT * FROM windows WHERE session_id = ?` | 行或 `undefined` | `db.ts:769-773` |
| `listWindows` | `()` | `SELECT * FROM windows ORDER BY last_event_time DESC` | 行数组 | `db.ts:775-782` |
| `isDreamPending` | `(sessionId)` | `SELECT dream_owner FROM windows WHERE session_id = ?` | `row?.dream_owner != null` | `db.ts:653-658` |

`MAX(last_event_time, excluded.last_event_time)` 是"单调递增"的实现——乱序事件（多进程/补发）不会把活跃度写回过去。

### 3.4 dream 租约组（状态机的存储层）

租约模型：`dream_owner` 非空即"有人在整理"；`dream_progress_at` 是心跳/租约时间戳；`dream_group_idx` 是轮询游标；`dream_T` 是"整理范围时间界"（本轮 dream 要处理的时间上界）。

| 方法 | 签名 | SQL（逐字） | 返回 | 副作用 | 行号 |
|---|---|---|---|---|---|
| `claimDream` | `(sessionId, owner, T, leaseMs)` | ① `INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL)` ② `UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ? WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)` | `changes === 1`（抢到） | 会把新窗口行的 `last_event_time` 置 `0` 哨兵值（`dream.ts:406` 的注释专门为此兜底） | `db.ts:570-583` |
| `getDreamLease` | `(sessionId)` | `SELECT dream_owner, dream_started_at, dream_progress_at, dream_group_idx, dream_T FROM windows WHERE session_id = ?` | `{owner, started_at, progress_at, group_idx, T} \| null` | 所有字段 `?? 0` 兜底 | `db.ts:661-675` |
| `advanceDreamLease` | `(sessionId, prevIdx, t)` | `UPDATE windows SET dream_group_idx = dream_group_idx + 1, dream_progress_at = ? WHERE session_id = ? AND dream_group_idx = ? AND dream_owner IS NOT NULL AND dream_progress_at > ?` | `changes === 1` | CAS：游标或租约被别人推进则失败 | `db.ts:678-688` |
| `touchDreamLease` | `(sessionId, t)` | `UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL` | `void` | 心跳续租 | `db.ts:693-697` |
| `finishDream` | `(sessionId, t)` | `UPDATE windows SET dream_owner = NULL, dream_started_at = NULL, dream_progress_at = NULL, dream_group_idx = NULL, dream_T = NULL, last_dream_time = ? WHERE session_id = ?` | `void` | 再 `clearDreamFailure` + `delDreamMeta('dreamplan:<sid>')` | `db.ts:586-593` |
| `releaseDream` | `(sessionId)` | 同上但**不含 `last_dream_time`** | `void` | 再清 plan 快照；"失败不封存"（`db.ts:595-599` 注释：2026-09-05 一次断网吞掉整夜 dream 的教训） | `db.ts:600-605` |
| `recordDreamFailure` | `(sessionId, T)` | 两条独立 upsert：`INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value` | `void` | `dreamfail_c:<sid>` 计数、`dreamfail_t:<sid>` 记录 T；**两次写无事务** | `db.ts:616-629` |
| `clearDreamFailure` | `(sessionId)` | `DELETE FROM dream_meta WHERE key = ?`（两条） | `void` | — | `db.ts:632-635` |
| `claimCheckGate` | `(minIntervalMs)` | ① `INSERT OR IGNORE INTO dream_meta (key, value) VALUES ('last_check', 0)` ② `UPDATE dream_meta SET value = ? WHERE key = 'last_check' AND value <= ?` | `changes === 1` | 全库级"检查节流闸"，参数 `now` 与 `now - minIntervalMs` | `db.ts:759-767` |

`claimDream` 的 `INSERT OR IGNORE ... VALUES (?, NULL, 0, NULL)` 里 `last_event_time = 0` 是不得已：该列没有 DEFAULT，而 `NOT NULL` 约束不存在，所以塞 0 当哨兵；`dream.ts:406` 明确写了"这里兜底 0"，否则 `touchWindow` 的 `MAX()` 永远停在 0，窗口看起来永远不活跃。

`getDreamLease` 的 `T: row.dream_T ?? 0` 是个语义坑：`dream_T` 为 `NULL` 时返回 **0**，之后 `startWindowDream` 会拿 0 当"整理范围上界"，把整库记忆都排除在外（`T=0` 意味着"只整理 before 1970 的记忆"）。正常路径下 `claimDream` 一定写 `dream_T`，只有手工删空该列或老 `legacy-pending` 行（`dream_T = last_event_time`，可能为 0）会踩到。

### 3.5 维护 / 元数据组

| 方法 | 签名 | SQL | 返回 | 行号 |
|---|---|---|---|---|
| `isFresh` | `()` | `SELECT COUNT(*) AS n FROM soul` | `n === 0` | `db.ts:340-343` |
| `setDreamMeta` | `(key, value: string)` | `INSERT INTO dream_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value` | `void` | `db.ts:639-641` |
| `getDreamMeta` | `(key)` | `SELECT value FROM dream_meta WHERE key = ?` | `typeof r?.value === 'string' ? r.value : undefined` | `db.ts:643-646` |
| `delDreamMeta` | `(key)` | `DELETE FROM dream_meta WHERE key = ?` | `void` | `db.ts:648-650` |
| `getMemoryScope` | `(sessionId)` | `SELECT skip_dream, skip_inject, skip_write FROM dream_skip WHERE session_id = ?` | `{dream, inject, write}`，**无行 = 三档全 false** | `db.ts:705-711` |
| `setMemoryScopeField` | `(sessionId, col, value)` | 三步：INSERT OR IGNORE（显式 0,0,0）→ `UPDATE dream_skip SET ${col} = ? WHERE session_id = ?` → 全 false 则 `DELETE FROM dream_skip WHERE session_id = ?` | 读回后的 scope | `db.ts:715-725` |
| `listMemoryScopes` | `()` | `SELECT * FROM dream_skip WHERE skip_dream = 1 OR skip_inject = 1 OR skip_write = 1` | 行数组 | `db.ts:728-734` |
| `logDream` | `(summary, changes, note='')` | `INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)` | `void` | `db.ts:527-531` |
| `recentDream` | `(hours)` | `SELECT run_at FROM dream_log ORDER BY run_at DESC LIMIT 1` | `boolean`（最近一次是否在 `hours` 内） | `db.ts:533-539` |
| `backupMemoryDb`（自由函数） | `(workspace, dir)` | `VACUUM INTO` + `renameSync` | `boolean` | `db.ts:862-878` |

`getDreamMeta` 的类型判据是 `typeof value === 'string'`——这意味着**任何以 INTEGER 存进 `dream_meta.value` 的值都取不出来**，会被当成"没设置"。这解释了为什么 `claimCheckGate` 不用 `setDreamMeta`（它是数值闸门，直接走 SQL，`db.ts:759-767`），也解释了 `recordDreamFailure` 为什么自己拼 SQL 而不复用它：`dreamfail_c` 是数值，走 `getDreamMeta` 会读成 `undefined`，所以那边用 `Number(prev.value)` 兜（`db.ts:620-623`）。

`setMemoryScopeField` 的三步无事务：INSERT OR IGNORE 成功、UPDATE 失败时，`dream_skip` 会留下一行 `(0,0,0)`——语义上等价于"无行"（`getMemoryScope` 无行也是全 false），所以危害有限；但如果 UPDATE 成功、DELETE 失败，会留下一行全 0，同样等价。这是**少见的"无事务但幂等"设计**，可以接受。

---

## 4. 自愈 `p(sql)` 与四个 pragma

### 4.1 `p()` 逐字

```ts
// db.ts:214-237
  private p(sql: string): { run: (...a: unknown[]) => unknown; get: (...a: unknown[]) => unknown; all: (...a: unknown[]) => unknown } {
    const exec = (m: 'run' | 'get' | 'all', args: unknown[]): unknown => {
      try {
        return this.db.prepare(sql)[m](...args)
      } catch (e) {
        const msg = String((e as Error)?.message ?? e)
        if (!/disk I\/O|database is locked|not open/i.test(msg)) throw e
        try { this.db.close() } catch { /* 死连接关闭失败不阻塞重连 */ }
        this.db = new DatabaseSync(this.path)
        this.db.exec('PRAGMA journal_mode = WAL')
        this.db.exec('PRAGMA busy_timeout = 5000')
        return this.db.prepare(sql)[m](...args)
      }
    }
    return {
      run: (...a: unknown[]) => exec('run', a),
      get: (...a: unknown[]) => exec('get', a),
      all: (...a: unknown[]) => exec('all', a),
    }
  }
```

### 4.2 什么错误会触发重建

触发条件是**错误消息的正则**，只有三类：

| 正则分支 | 典型来源 | 真实成因 |
|---|---|---|
| `disk I\/O` | 网络盘断开、文件被删/替换、磁盘错误 | 连接已不可用 |
| `database is locked` | 另一个进程/连接持有写锁超过 `busy_timeout` | 多实例共用同一 `.dsh-meow`、或长事务 |
| `not open` | 连接已被 `close()`，后续语句在死句柄上跑 | 重复关闭 / 关闭后重用 |

任何其他错误（SQL 语法、约束冲突、`SQLITE_CORRUPT`、`SQLITE_READONLY`）都**直接抛出**，不重建。

### 4.3 重建做了什么、丢了什么（危险点）

重建动作只有四步：`close()` → `new DatabaseSync(path)` → 重放两条 PRAGMA → 重放**同一条语句**。

后果清单：

1. **未提交的隐式事务被丢弃。** 由于全库没有显式事务，"一条语句 = 一个隐式事务"，影响面小；但 `recordDreamFailure`（两次 upsert）、`setMemoryScopeField`（三步）、`upgrade()`（逐行 UPDATE）这类**多语句逻辑单元**若在第一句之后触发重建，前一句已提交、后一句重放，中间状态会留下（例如"计数 +1 但 T 未写"）。
2. **重放是"单条语句"级，不是"调用"级。** `p()` 每次调用只包一条语句，所以调用方看到的是"这条语句成功"，并不知道连接被换过；`this.db` 已被替换，调用方后续的 `this.db.prepare(...)` 会用新连接——**语义上安全，但任何缓存了旧连接的地方会失效**。
3. **`busy_timeout` 被重放、`journal_mode` 被重放，但 `foreign_keys` 没被重放。** 插件本身没设 `foreign_keys`，靠 node:sqlite 的驱动默认值（实测 `PRAGMA foreign_keys = 1`）。重建后仍由驱动默认兜住，所以当前无实际差异；但这属于"依赖驱动默认值"的隐性契约。
4. **`database is locked` 也会触发重建**——这是最值得警惕的一条：写锁冲突本应"等 5 秒再失败"，但一旦失败，代码不是重试，而是**关掉连接重开**。多实例场景下这会形成"抢锁 → 失败 → 重连 → 再抢"的抖动，且每次重连都会重放 `journal_mode = WAL`（该 PRAGMA 在已 WAL 的库上是幂等读，代价很低，但会拿一次文件锁）。
5. **重建失败没有兜底**：`new DatabaseSync(this.path)` 若抛（文件被删、目录只读），异常直接从 `p()` 冒出，调用方看到的是原始错误，不是"自愈失败"。

### 4.4 四个 pragma 逐个说明

| pragma | 设置值 | 在哪设 | 实测 | 含义与取舍 |
|---|---|---|---|---|
| `journal_mode` | `WAL` | `db.ts:243`（构造）+ `db.ts:230`（自愈重放） | `wal` | 读写不互斥；代价是 `-wal`/`-shm` 文件与检查点。实测该库 `-wal` 曾达 **4,120,032 B**（`page_count` 仅 183，即 750 KB 主库），说明写入churn 远大于库本身——主要是 58 KB 的 `dreamplan` 快照反复覆盖同一页 |
| `busy_timeout` | `5000`（ms） | `db.ts:247`（构造）+ `db.ts:231`（自愈重放） | — | 注释 `db.ts:245-246` 明确：node:sqlite 默认 `busy_timeout=0`，写锁冲突 **0 ms 直接抛** `database is locked`（2026-09-10 实测）|
| `synchronous` | **未设置** | — | `2`（FULL） | 用 SQLite 默认 FULL：每次提交 fsync，最安全最慢。没有显式设 `NORMAL` |
| `foreign_keys` | **未设置** | — | `1`（ON） | 由 node:sqlite 驱动默认开启。但 schema 里 **0 处 `REFERENCES`**，所以这个开关完全空转——没有任何级联、没有任何引用完整性检查 |

`user_version = 0`：库没有版本号，迁移全靠 `PRAGMA table_info` 探测列（`upgrade()`），这也意味着**没有"降级"路径**——旧版本插件打开新库时不会报错，只会忽略不认识的列。

---

## 5. `listSearchable`：为什么 project 的 stale+todo 要参与检索

```ts
// db.ts:493-502（含原注释）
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

语义链条：

1. `status` 三值是 **active / archived / stale**（`db.ts:24`）。`archived` = 明确作废；`stale` = "完结/过时"。
2. 对 `todo` 子分类而言，"过时"恰等于"这件事做完了"（`stale` = done）。如果把它排除出检索，模型问"上次那个迁移任务后来怎样了"就永远查不到结论——**完成态才是最有价值的信息**。
3. 对其他子分类（overview/structure/decisions/quotes/ops），`stale` 意味着"被新版本取代"，参与检索只会污染结果，所以排除。
4. 实现上只对 `project` 层做这个特判，其余 6 层一律只返回 `active`。

同一语义在 `memory_project` 视图里以另一种形态出现：那里把 todo-stale 归到"已完成："段、按 `updated_at` 取最近 5 条（`tools.ts:799-805` 的规格注释，构造在 `buildProjectSectionText`）。两处必须同步，否则"能搜到但项目视图里看不到"。

实测影响：该库 `project` 层 `stale=3` 条、`subcategory='todo'` 共 10 条（stale 3 + active 7）——即 `listSearchable('project')` 比 `list('project', {status:'active'})` 多出 3 条。

## 6. 工具面：8 个工具逐个解剖

### 6.0 清单与注册

```ts
// tools.ts:917-926（结构）
export function registerMemoryTools(register: (t: ToolDefinition) => void, dir = '.dsh-meow'): void {
  // 依次 register：remember / search / findSimilar / read / update / project / home
}
```
`dir`（即配置里的 `projectDir`）被前 7 个工具共享；`memory_home` 是唯一**不接 dir** 的（它管的是"全局目录"本身，与工作区无关）。第 8 个工具 `memory_dream` 不在这个文件，由 `dreamTool(...)` 注册（`index.ts:1264`、`dream.ts:508-565`）。

| 工具 | 读写 | 过 gate | 必填参数 | 定义位置 |
|---|---|---|---|---|
| `memory_remember` | 写 | ✅ `refuseOrThrow('write')` | `content`,`project`,`keywords`,`importance` | `tools.ts:195-336` |
| `memory_search` | 读 + 写（`bumpHit`） | ✅ `refuseOrThrow('read')` | `query` | `tools.ts:349-531` |
| `memory_find_similar` | 读 | ✅ `refuseOrThrow('read')` | `id` | `tools.ts:539-631` |
| `memory_read` | 读 + 写（`markAccessed`） | ✅ `refuseOrThrow('read')` | `id` | `tools.ts:633-711` |
| `memory_update` | 写 | ✅ `refuseOrThrow('write')` | `id` | `tools.ts:713-797` |
| `memory_project` | 读 + 写（`markProjectQueried`） | ✅ `refuseOrThrow('read')` | `project` | `tools.ts:799-859` |
| `memory_home` | 写（切目录） | ❌ **不过 gate** | 无 | `tools.ts:861-915` |
| `memory_dream` | 写（占租约） | ❌ **不过 gate**（自己查 disabled/untrusted） | 无 | `dream.ts:508-565` |

### 6.1 `memory_remember`

#### 参数 schema（逐项）

| 参数 | 类型 | 约束 | 默认 | 必填 | 原文位置 |
|---|---|---|---|---|---|
| `content` | `string` | 非空（trim 后） | — | ✅ | `tools.ts:197` |
| `level` | `string` | `enum: LEVELS` | `'fact'` | ❌ | `tools.ts:198` |
| `project` | `string` | 非空（trim 后） | — | ✅ | `tools.ts:199` |
| `subcategory` | `string` | `enum: PROJECT_SUBCATEGORIES` | — | ❌ | `tools.ts:200` |
| `goal` | `string` | — | — | ❌ | `tools.ts:201` |
| `importance` | `integer` | — | `1` | ✅ | `tools.ts:202` |
| `corrected` | `boolean` | — | `false` | ❌ | `tools.ts:203` |
| `keywords` | `array<string>` | 非空（解析后） | — | ✅ | `tools.ts:204` |

`additionalProperties: false`（`tools.ts:213`）——多余字段直接拒绝。

#### 校验顺序与报错文案（逐字，全部来自 `lib/prompts/zh/labels.md`）

| 序 | 触发条件 | 文案（逐字，`{global}` 由 `globalProjectMarker()` 填充，中文包为 `全局`） | 行号 |
|---|---|---|---|
| 0 | — | `refuseOrThrow('write', exec)` 先行，门控拒绝优先于一切参数校验 | `tools.ts:240` |
| 1 | `content.trim() === ''` | `memory_remember: content 参数必填，请补充要记住的内容后重试` | `tools.ts:245` |
| 2 | `project.trim() === ''` | `memory_remember: project 参数必填——全局信息填"{global}"，具体项目填项目名（多个项目用英文逗号分隔），请补充后重试` | `tools.ts:247` |
| 3a | `keywords` **没传** | `memory_remember: keywords 参数必填——请总结 8-13 个内容关键词供检索（不要用项目名当关键词），请补充后重试` | `tools.ts:256` |
| 3b | `keywords` 传了但解析不出 | `memory_remember: keywords 参数收到了、但解析不出任何关键词（收到 {received}）——请传字符串数组，或逗号分隔的关键词文本，重试即可` | `tools.ts:257` |
| 4 | `importance` 不可强制为有限数 | `memory_remember: importance 参数必填——请评估重要性：4=致命红线/健康安全，3=用户强调/全局适用，2=用户决策抽象总结，1=琐碎，请补充后重试` | `tools.ts:260` |
| 5 | 无 workspace | `memory_remember: 无法确定工作区（会话无 cwd）——记忆工具需在有工作区 cwd 的会话内调用，外部/无会话调用链不受支持（#94）` | `tools.ts:273` |

3a/3b 的分流靠 `describeArg(parsed.keywords)`（`tools.ts:61-66`）区分"字段缺失"与"字段存在但解不出"——这是 #24 参数通道兜底的产物：模型有时把数组塞成字符串 `"[a,b]"`、有时塞成 `"a,b"`、有时塞成 `{...}`，`normalizeKeywords`（`tools.ts:72-105`）全部尝试解析，解析为空才报 3b。

`level` 非法值**静默回落 `fact`**（`tools.ts:261-263`），不报错；`importance` 走 `Math.round`（`tools.ts:264`），所以 `1.6` → `2`、`-3` 原样存 `-3`（无范围钳制）。

#### 去重：用的是什么向量

```ts
// tools.ts:180-187
  const sa = new Set(tokenize(a))
  const sb = new Set(tokenize(b))
  if (sa.size === 0 || sb.size === 0) return 0
  let inter = 0
  for (const t of sa) if (sb.has(t)) inter++
  return inter / (sa.size + sb.size - inter)
```

- **不是字符 bigram**，也不是 TF-IDF 余弦，而是 **token 集合的 Jaccard**。
- token 来自 `bm25.ts` 的 `tokenize()`（`bm25.ts:56-82`）：NFKC 归一后按 Unicode script 切 run，**中文/日文 run 取相邻二元组（bigram），单字段丢弃**；拉丁/数字 run 整段小写作为一个 token；英文再走停用词 + Porter 词干（`bm25.ts:98-120`）。
- 因此中文的"相似"粒度是 **2 字窗口集合**，英文是 **整词集合**。

```ts
// tools.ts:189
const DEDUP_THRESHOLD = 0.8
```

#### 去重循环与"只认 active"

```ts
// tools.ts:279-289（含注释要点）
// 去重：同 level 找相似条目 → 合并更新。只认 active（#99）：archived/stale 是被 dream/用户
// 有意降档的条目，新内容合进去会继承隐藏状态、注入检索都不可见（=新记忆被吞）；
// 想复活归档条目走 memory_update 显式操作。
const existing = db.list(level, { status: 'active' })
for (const merged of existing) {
  if (similarity(merged.content, content) >= DEDUP_THRESHOLD) break
}
```

三个限定：

1. **只在同一 level 内比**——跨层（fact vs lesson）永不合并，即使内容几乎一样。
2. **只在同层的 `active` 里比**——`stale`/`archived` 不参与（#99 的理由见注释：合并进隐藏条目 = 新记忆被吞）。
3. **取第一个命中**（顺序是 `list` 的 `ORDER BY created_at DESC`，即**从最新往旧找**），不做"全局最优匹配"。

#### 合并时哪些字段被覆盖、哪些被保留

| 字段 | 合并后取值 | 依据 |
|---|---|---|
| `content` | **新内容**（覆盖） | `tools.ts:292` |
| `importance` | `Math.max(旧, 新)`（取大） | `tools.ts:293` |
| `keywords` | **显式关键词全覆盖**（`patch.keywords = keywords`）——不并集、不保留旧词 | `tools.ts:299` |
| `project` | 仅 `level ∈ {project,fact,lesson,topic,rules}` 且新值非空时覆盖 | `tools.ts:294-296` |
| `subcategory` | 仅 `project` 层且传了才覆盖 | `tools.ts:295` |
| `goal` | 仅 `topic` 层且传了才覆盖 | `tools.ts:296` |
| `corrected` | 仅 `lesson` 层且新值为真时置 1 | `tools.ts:297` |
| `status` | **不动**（保持 active；也正因为原条目必须 active 才会被选中） | 设计前提 |
| `title` / `created_at` / `source_session` / `hit_count` | **全部保留旧值** | `update` 白名单里没有它们 |
| `updated_at` | 刷新为 `Date.now()`（`db.ts:451` 无条件） | `db.ts:451` |

合并后返回（`tools.ts:305-312`）：

```json
{ "ok": true, "id": "<完整 36 字符 id>", "level": "lesson", "merged": true,
  "keywords": ["..."], "project": "dsh-live2d" }
```
`keywords` 取**读回值**（`after?.keywords ?? merged.keywords`）——因为 `update` 会把数组 `JSON.stringify` 再 `fromRow` 解析回来，读回值才是库里的真相；`project` 为空串时该键**整个不出现**（`...(after?.project ? {...} : {})`）。

新建路径返回（`tools.ts:315-335`）：

```json
{ "ok": true, "id": "<36 字符>", "level": "fact", "merged": false,
  "keywords": ["..."], "project": "全局" }
```

两条路径都调用 `markWritten(...)`（本会话"写过的记忆"账本，供压缩后重注入），失败路径不写。

#### 实测：阈值在真实语料上几乎不触发

| 指标 | 实测值 |
|---|---|
| 同 level `active` 两两 bigram Jaccard ≥ 0.5 的对数 | **1** |
| ≥ 0.8（会被合并）的对数 | **0** |
| 唯一接近的一对 | `lesson` `0mvycjx6`「pixi v8 里 `model.width` = `abs(sca…」 ↔ `0mvydcb4`「`pixi v8` 里 `model.width` 是 `Math.…」，sim = **0.510** |

也就是说：**两条语义几乎重复的 lesson 并存于库中，因为 0.510 < 0.8 没被合并**。这符合"只抑制字面近重复"的设计意图，但也说明 0.8 对中文长句偏严（长句的 bigram 集合大，交集被稀释）。

### 6.2 `memory_search`

| 参数 | 类型 | 范围 | 默认 | 必填 |
|---|---|---|---|---|
| `query` | `string` | 非空 | — | ✅ |
| `level` | `string` | 逗号多选，**无 enum**（逐项过滤非法值） | `fact,lesson,topic,rules` | ❌ |
| `project` | `string` | 逗号多选，支持 `全局` | — | ❌ |
| `status` | `string` | `active\|archived\|stale\|all`，逗号多选 | 内部 `listSearchable` | ❌ |
| `days` | `integer` | 1–3650 | — | ❌ |
| `k` | `integer` | 1–50 | `10` | ❌ |
| `content_max` | `integer` | 0–5000（0 = 全文） | `300` | ❌ |
| `explain` | `boolean` | — | `false` | ❌ |

（`tools.ts:349-362`）

query 为空的报错（逐字，`tools.ts:429`）：

```
memory_search: query 必填且不能为空（例：{"query": "关键词"}）；浏览项目全貌请用 memory_project
```

#### 取数的四条分支（这是 `status` 语义的全部分歧点）

| 条件 | 取数 | 语义 | 行号 |
|---|---|---|---|
| `status` 含 `all` | `db.list(lv)` | 全量，不过滤状态 | `tools.ts:456` |
| 单一非 active（如 `archived`） | `db.list(lv, { status })` | 只看该状态 | `tools.ts:457` |
| 多值（如 `active,stale`） | `db.list(lv)` 后 `filterSearchable` | 交集过滤 | `tools.ts:458` |
| 缺省 | `db.listSearchable(lv)` | active + project 的 todo-stale | `tools.ts:463` |

注释 `tools.ts:457-459` 记了 #68 的由来：`all` 曾经走 `listSearchable`，导致"传 all 也查不到 archived"，名不符实。

#### 排名：前 5 条盲取 + 之后才避让已读

```ts
// tools.ts:482-491（结构逐字）
const ranked = search(query, docs, { k: docs.length, explain })
const blindCount = Math.min(5, k)
const blind = ranked.slice(0, blindCount)
// 循环 ranked.slice(blindCount)：满 k - blindCount 停；命中 seen 的跳过
```

- `blind`：前 `min(5,k)` 条**无条件进入结果**，不管本会话是否已读过。这是"最高分记忆必须出现"的保证。
- `fresh`：第 6 名之后，跳过本会话已注入/已检索过的 id（`readSeen` 账本），补齐到 `k`。
- 结果最后**按 `updated_at` 升序重排**（旧 → 新，`tools.ts:495`），让"发展脉络"读起来顺；`score` 仍在字段里，但顺序不再代表相关度。

每个命中都 `db.bumpHit(level, id)`（`tools.ts:492`）——即**一次 search 最多 50 次单行 UPDATE**，全部走主键定位。

#### 零命中时的 note

```ts
// tools.ts:496-502
const BASE_NOTE = '如果冲突，以最新的为准。时间戳较旧的条目可作为事情发展过程的参考。如果你确实需要更多细节，可以直接去聊天记录里搜索相关关键词。'
// 零命中且未显式传 level 时追加：
// 本次零命中：默认检索范围是 fact/lesson/topic/rules，soul 与 user 层不参与关键词检索
// （要查它们请显式传 level，如 {"level":"soul,user"}）；若记忆库刚启用，也可能确实还没有可检索的记忆。
```

#### 返回形状

```json
{
  "note": "如果冲突，以最新的为准。……",
  "hits": [
    { "id": "0mwk…", "level": "lesson", "title": "", "content": "…（≤300 字）",
      "keywords": ["…"], "project": "dsh-live2d", "score": 8.31, "updated_at": 1763…,
      "explain": { "bm25": 8.31, "importance": 3, "recencyWeight": 1, "status": "active" } }
  ]
}
```
`score` 是 `Math.round(score*100)/100`（`tools.ts:513`）；`explain` 仅在 `explain===true` 时出现。

### 6.3 `memory_read`

参数只有 `id`（`string`，必填，`tools.ts:640`）。流程：`refuseOrThrow('read')` → `id` 空则 `memory_read: id 不能为空`（`tools.ts:682`）→ `db.findById(id)` → 未找到**直接返回** `{ "found": false }`（`tools.ts:686`，**不抛异常**）→ 找到则 `markAccessed` 记账 → 返回：

```json
{ "found": true, "id": "…", "level": "lesson", "title": "", "content": "全文（不截断）",
  "importance": 3, "status": "active", "keywords": ["…"], "project": "…",
  "goal": "", "corrected": false, "created_at": 1763…, "updated_at": 1763… }
```
注意 `corrected` 在库里是 `INTEGER 0/1`，这里被转成 `boolean`（`row.corrected === 1`）。`content` **不受 `content_max` 约束**，永远全文——这也是 `read` 与 `search` 的分工：search 给摘要，read 给全文。

render 未找到时：`未找到该记忆。` + `如果你确实需要更多细节，可以直接去聊天记录里搜索相关关键词。`

⚠ `read` 用的是 `findById`（首个命中），不做歧义拒绝——实测 8 位前缀 `0mwj7l2y` 命中 4 条时，只会读出最早那条，**静默错**（见 §2.5、§8.4）。

### 6.4 `memory_update`

| 参数 | 类型 | 约束 |
|---|---|---|
| `id` | `string` | 必填 |
| `content` | `string` | 非空才收（trim） |
| `status` | `string` | `enum: active \| archived \| stale` |
| `importance` | `integer` | `Math.round` |
| `goal` | `string` | **仅 topic 层生效** |
| `project` | `string` | 空串 = 清空（写 `null`） |
| `keywords` | `array<string>` | 解析后长度 > 0 才收 |

（`tools.ts:714-740`）

关键实现点：

1. **写路径歧义拒绝**：`db.findByIdAll(id)`，多命中直接抛（文案见 §2.5 表格），列候选供人挑（`tools.ts:758-764`）。
2. **找不到不抛**：`return { "ok": false, "id": id, "level": "" }`（`tools.ts:765-766`）。
3. **空 patch 视为成功**：`Object.keys(patch).length > 0 ? db.update(...) : true`（`tools.ts:787`）——即"只传 id"返回 `ok:true` 但什么都不改，也**不刷新 `updated_at`**。
4. `keywords` 传 `[]` 会被丢弃（注释 `tools.ts:780`：防 AI 用空数组清空关键词）；想清空目前没有通道。
5. `project` 非空且非全局且不含逗号 → 顺手 `setCurrentProject`（"当前项目"记忆，供注入链用）。

**status 迁移是否合法？** ——**任意 → 任意，无状态机、无守卫**。

| 迁移 | 是否允许 | 后果 |
|---|---|---|
| `active → archived` | ✅ | 立即从 `listSearchable` 消失（除 project.todo 的 stale），检索不可见、注入不回放 |
| `archived → active` | ✅ | "复活"：这是 `#99` 指定的唯一正道（remember 不会碰 archived） |
| `active → stale` | ✅ | 同上；若是 `project.todo` 则仍可检索（= done） |
| `stale → archived` | ✅ | 彻底隐没 |
| 任意 → 非法字符串 | ❌（工具层 enum）/ ✅（直接调 `db.update`） | 库里可能出现 `status='删了'`，此后所有 `status='active'` 查询都看不到它 |

对检索的影响精确地说：`archived` 只在 `status:'all'` 或显式 `status:'archived'` 时可搜到；`stale` 除 project.todo 外同理。注入链用 `allActive()`（`db.ts:486-491`），也只取 active。

### 6.5 `memory_find_similar`

| 参数 | 类型 | 范围 | 默认 |
|---|---|---|---|
| `id` | `string` | 必填 | — |
| `k` | `integer` | 1–20 | `5` |
| `content_max` | `integer` | 0–5000 | `200` |

（`tools.ts:540-560`）

流程：`refuseOrThrow('read')` → `id` 空抛 `memory_find_similar: id 不能为空` → `db.findById(id)`（首个命中）→ 未找到抛 ``memory_find_similar: 未找到记忆 ${id.slice(0, 12)}``（`tools.ts:593`）→ 候选集 = **除 soul/user 外的 5 层 `listSearchable`**（`tools.ts:601`）→ 过滤掉自身、本会话已见、**同 `source_session`** 的条目（`tools.ts:602`）→ `findSimilar(content, docs, k)`（`bm25.ts` 侧，向量同 §6.1）→ `markSearched` 记账 → 返回：

```json
{ "hits": [ { "id": "…", "level": "lesson", "title": "", "content": "…（≤200 字）", "similarity": 0.51 } ] }
```
`soul`/`user` 被排除的理由：它们不是"同类记忆"，找相似没有意义，且会把隐私型设定反复带出。

### 6.6 `memory_project`

参数只有 `project`（`string`，必填，`tools.ts:806`），空则抛 `memory_project: project 不能为空`（`tools.ts:837`）。

分组与排序的规格（`tools.ts:799-805` 文档注释逐字要点）：

| 规则 | 内容 |
|---|---|
| 非 todo 子标签 | `active` 全部，按 `subcategory` 分到 overview/structure/decisions/quotes/ops |
| `todo` 子标签 | `active` 全部 → "To do list："；`stale`（已完成）按 `updated_at` **取最近 5 条** → "已完成：" |
| 组内排序 | 按记忆时间戳（`created_at`/`updated_at`）**旧 → 新** |
| 段落构造 | `buildProjectSectionText(db, workspace, project, dir)`，与压缩后重注入**共用同一函数**（v0.21.0 起） |

"最近 5 条"的实现要点：先 `filter(status==='stale')`，再按 `updated_at` 降序 `slice(0,5)`，最后翻回升序输出（保证"已完成"段里也是旧→新）。这里是**先全量取再内存切片**，所以 project 层的 142 条 archived 不影响（archived 不参与），但 173 行仍要全扫一遍。

无数据时返回（`tools.ts:850`）：

```json
{ "project": "dsh-live2d", "text": "【项目：dsh-live2d】该项目暂无记忆条目。" }
```
`text === null` 是"该项目完全没有条目"的信号，由 `buildProjectSectionText` 返回 `null` 触发，而不是空串——这是为了避免"空段落"与"没有条目"混淆。

副作用：`markProjectQueried(workspace, sessionId, project, dir)`（`tools.ts:847`）——把查过的项目记进会话账本，压缩后重注入会把该项目的全景段一并带回。注释 `tools.ts:844-846` 明确："全局标记不记、多项目逗号拆开逐个记"。

### 6.7 `memory_home`

唯一的参数是可选 `target`（`string`，`tools.ts:862-873`）。**不过 gate、不解析 workspace**（`tools.ts:887`：`async execute(args: unknown)` 只取 args）。

三个预设（`home-dir.ts:87-93`）：

| 标记 | 落点 | 出处 |
|---|---|---|
| `default` | `os.homedir()/.dsh-meow`（Windows = `C:\Users\<u>\.dsh-meow`） | `home-dir.ts:21` |
| `dsh-storage` | `${DSH_HOME}/storages/meow-memory`（`DSH_HOME` 缺省 `~/.dsh`） | `home-dir.ts:77-79`、`:90` |
| `plugin-root` | `<插件根>/storage`（`lib/` 的上一级） | `home-dir.ts:82-84`、`:91` |

指针文件（`#70`，`home-dir.ts:41-43`）：

```
$DSH_HOME/storages/meow-memory-home.json
```
内容由 `switchHomeDir` 写入（`home-dir.ts:186-190`）：`{ homeDir, migratedFrom, migratedAt, mode, files }`。读回时三重校验（`home-dir.ts:45-55`）：必须是字符串、必须 `isAbsolute`、且不能是盘根/用户主目录本身、且**目标必须已存在**，任一不满足静默回退——"文件缺失/损坏/目标已删/非法路径一律静默回退，绝不影响启动"（`home-dir.ts:39-40`）。

优先级链（`home-dir.ts:57-60`）：

```
显式配置 > MEOW_MEMORY_HOME env > 指针文件 > 平台默认
```

切换的六种结果（`home-dir.ts:111-122` 的 `HomeDirSwitch`，`tools.ts:908-912` 的文案分支）：

| `mode` | 条件 | 行为 | render 文案（要点） |
|---|---|---|---|
| `same` | `to === from` | 不动 | `全局数据目录本就是 ${to}，未变更。` |
| `reused-nonempty` | 目标已存在且非空 | **直接启用，绝不覆盖** | `已切换为 ${to}（目标目录已有内容，直接启用、未覆盖）。旧目录 ${from} 原样保留。` |
| `rename` | 同盘 `renameSync` 成功 | 源目录随之消失（瞬移） | `已切换为 ${to}：自 ${from} 移动 ${files} 项完成（同盘移动）。…` |
| `copy` | 跨盘/占用，降级 `cpSync` | **源目录保留不删** | `已切换为 ${to}：自 ${from} 复制 ${files} 项（跨盘复制为快照）。旧目录 ${from} 保留未删，确认无误后可手动删除；…` |
| `failed` | 任一步抛错 | 留在原目录 | `切换失败：${error}。仍使用 ${from}，数据未受影响，可稍后重试。` |
| 非法 target | `target === resolveHomeDir(undefined) && !LEGAL.includes(raw)` | 不切换 | `无法识别的 target："${raw}"（可用预设标记或绝对路径）。当前目录未变：${activeHomeDir()}` |

三条安全红线写在 `home-dir.ts:11-14`：迁移绝不删旧目录、目标非空绝不覆盖、任何一步失败留在原地照常跑。`LEGAL = ['default','dsh-storage','plugin-root']`（`tools.ts:900`）只用于识别"退化成默认值"的非法输入——因为 `resolveHomeDir` 对非法值也会返回 `fallbackHomeDir()`，若不比对就会把"写错路径"当成"用户想用默认"。

### 6.8 `memory_dream`

```ts
// dream.ts:508-517
export function dreamTool(ctx: Context, dir = '.dsh-meow', onDreamState?: DreamStateCallback,
  rulesReviewDays: number | (() => number) = DEFAULT_RULES_REVIEW_DAYS,
  workspaceDisabled?: (ws: string) => boolean, memoryUntrusted?: (ws: string) => boolean): ToolDefinition {
  return {
    name: 'memory_dream',
    description: keyedValue('tools', 'memory_dream.description'),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
    },
```
**参数为空对象**（`properties: {}`）——无法从工具调用里指定"整理哪个项目/多少天"，全部读活配置。

输出 schema：`required: ['ok']`，`ok: boolean` + `note: string`（`dream.ts:517-526`）。render：

```ts
// dream.ts:527-530
return [{ type: 'text' as const, text: v.ok ? `🧠 dream 已安排。${String(v.note ?? '')}` : `dream 未启动：${String(v.note ?? '')}` }]
```

execute 的守卫顺序（每一步都是"返回 `{ok:false, note}`"而非抛错，除了前两条）：

| 序 | 条件 | 行为 | 行号 |
|---|---|---|---|
| 1 | 无 workspace | **throw** `memory_dream: 无法确定工作区（会话无 cwd）——记忆工具需在有工作区 cwd 的会话内调用，外部/无会话调用链不受支持（#94）` | `dream.ts:534` |
| 2 | 无 `exec.agent` | **throw** `memory_dream: 无法确定当前 agent` | `dream.ts:535` |
| 3 | 子代理会话 | `{ok:false, note:'当前是子代理会话，没有独立的记忆窗口；记忆整理归父窗口负责，无需（也不能）在此触发 dream。'}` | `dream.ts:536-542` |
| 4 | 工作区停用 | `{ok:false, note:'该工作区已停用记忆（disabledWorkspaces 名单）：dream 不可用。'}` | `dream.ts:546` |
| 5 | 未信任的外部库 | `{ok:false, note:'此工作区自带未信任的外部记忆库（.dsh-meow 非本机创建）：dream 不可用。确认这是自己的项目，请让用户执行 /meow-trust。'}` | `dream.ts:548` |
| 6 | 正常 | `startWindowDream(...)`（后台跑），成功 `{ok:true, note:'整理任务已在后台启动，会话流中的任务气泡会显示进度与完成状态。'}` | `dream.ts:550-551` |
| 7 | 启动失败 | 有租约 → `'本窗口已有 dream 任务在进行中（或待补收尾）。'`；无租约 → `'本窗口没有需要整理的记忆。'` | `dream.ts:552-559` |

`rulesReviewDays` 支持 `number | (() => number)` 双形态（`dream.ts:543-549`）：注册期传 getter，每次手动触发现读现用（issue #26 活配置）。

---

## 7. gate：谁能用这些工具

### 7.1 注入方式

```ts
// index.ts:1227-1243（结构逐字）
setMemoryToolGate({
  refuseRead: (ws, sid) => {
    if (workspaceDisabled(ws)) return '记忆对该工作区已停用（disabledWorkspaces 名单）：memory 工具不可用，请更换工作区或调整配置。'
    if (isUntrustedMemoryWorkspace(ws)) return '此工作区自带未信任的外部记忆库（.dsh-meow 非本机创建，#64）：memory 工具已暂停。确认这是自己的项目，请让用户执行 /meow-trust 恢复。'
    if (sid === null || !existsSync(memoryDbPath(ws, resolved.projectDir))) return null
    return getDb(ws, resolved.projectDir).getMemoryScope(sid).inject ? '此窗口已停止读入记忆（记忆参与开关）：注入与检索均已关闭。' : null
  },
  refuseWrite: (ws, sid) => { ... 同构，末尾多一行 ... },
})
```

`setMemoryToolGate` 只是给模块级变量赋值（`tools.ts:36-40`）：

```ts
let toolGate: MemoryToolGate | undefined
export function setMemoryToolGate(gate: MemoryToolGate | undefined): void { toolGate = gate }
```
注释 `tools.ts:37`：host 在 apply 时注入门控判定器——**活配置闭包**，随插件重载重建。因为它是模块级单变量，"最后 apply 的那份配置"说了算；`index.ts:1223-1226` 用 `toolDisposers` 收集注销函数，避免热重载后旧工具残留。

### 7.2 `refuseOrThrow` 抛什么

```ts
// tools.ts:43-50（逐字）
function refuseOrThrow(kind: 'read' | 'write', exec: ToolRunContext): void {
  if (toolGate === undefined) return
  const workspace = workspaceOf(exec)
  if (workspace === undefined) return
  const refusal = kind === 'read' ? toolGate.refuseRead?.(workspace, sessionIdOf(exec)) : toolGate.refuseWrite?.(workspace, sessionIdOf(exec))
  if (refusal !== null && refusal !== undefined) throw new Error(refusal)
}
```
抛的是**普通 `Error`，message 就是门控返回的中文句子**，没有 code/cause。上层（宿主）把 message 直接展示给模型，模型据此知道"被停用了/要 /meow-trust"。两个"直接放行"分支很重要：`toolGate` 未注入（测试/裸调用）、`workspace` 解析不出——这两种情况不拦。

### 7.3 为什么 `dream` / `home` 不过 gate

| 工具 | 不过 gate 的理由 |
|---|---|
| `memory_home` | 它操作的是**全局数据目录**（进程级 `active`），与"某个工作区是否停用记忆"正交；`HomeDirSwitch` 自己有三条安全红线（不删旧目录/不覆盖非空/失败留原地），且 `execute` 根本不解析 workspace（`tools.ts:887`）。 |
| `memory_dream` | 它做的是**调度**（占租约、投递后台任务），不是读写记忆。若套 `refuseWrite`，会话切到"停止写入"档后就连 dream 也无法安排，而 dream 恰是清账的手段；改用**自己的两条检查**（`workspaceDisabled` / `memoryUntrusted`）更精确：停用工作区就不烧 token，未信任库就不整理。见 `dream.ts:546-548`。 |

### 7.4 "整理轮豁免"如何传入

```ts
// index.ts:1236-1242
  refuseWrite: (ws, sid) => {
    if (workspaceDisabled(ws)) return '…'
    if (isUntrustedMemoryWorkspace(ws)) return '…'
    if (sid === null || !existsSync(memoryDbPath(ws, resolved.projectDir))) return null
    if (isPluginTurn.get(sid) === true) return null // 整理轮豁免：整理轮写入跟随整理档（#38 联动）
    return getDb(ws, resolved.projectDir).getMemoryScope(sid).write ? '此窗口已停止写入记忆（记忆参与开关）。' : null
  },
```

`isPluginTurn` 是 `index.ts` 里的 `Map<string, boolean>`（`index.ts:1311`），由事件链维护：

| 事件 | 动作 | 行号 |
|---|---|---|
| `turn/start` | `set(sid, false)` 重置 | `index.ts:1341-1343` |
| `user/message` 且 `source.kind !== 'user'` 且文本含 `REFLECT_MARKER`/`DREAM_MARKER`/`REFLECT_DELEGATE_MARKER`/`DREAM_DELEGATE_MARKER`/`REFLECT_DONE_DELEGATE_MARKER` | `set(sid, true)` 并 `return`（**不刷新活跃度**） | `index.ts:1360-1375` |
| 其它 `user/message`（含用户亲手发的，`source.kind === 'user'`） | 不置位（防引用标记误伤） | `index.ts:1358-1360` |

所以"整理轮豁免"是**事件驱动的会话级标记**，不是参数传递：dream/reflect 轮的用户消息带特殊 marker → 该轮 `isPluginTurn=true` → 同一轮内 `refuseWrite` 直接放行（尽管用户可能开了"停止写入"）→ 整理结果才能落库。副作用是：`isPluginTurn` 也为 `turn/end` 的失败归因服务（`index.ts:1387-1413`：插件轮 error 或"裸轮"error 时 `releaseDream` 或 `handleMemoryTurnFailure`），以及 `index.ts:1415` 的 `if (isPluginTurn.get(sid)) return // 插件轮内：不 touchWindow`——**否则 dream 轮自身的事件会把 `last_event_time` 顶到 dream 时刻，让窗口永远"需要 dream"**（注释 `index.ts:1307-1309`）。

---

## 8. 实测：真实库的数据画像

样本：`D:\document\DSH Live2D\.dsh-meow\memory.db` 的只读副本（`.analysis/tmp/probe/memory.db`）。探针 `.analysis/deep/probe-db.mjs`，DDL 导出 `.analysis/deep/dump-ddl.cjs`。运行环境 Node v24.17.0 + `node:sqlite`。

### 8.1 文件与页

| 指标 | 值 |
|---|---|
| 文件大小 | 749,568 B |
| `page_size` | 4,096 |
| `page_count` | 183（= 749,568 B，无空洞） |
| `freelist_count` | 0（无空闲页） |
| `-wal` 打开前 | 4,120,032 B |
| `-wal` 检查点后 | 0 B |

`-wal` 一度是主库的 5.5 倍，这不是"数据多"，而是**同一页被反复改写**：`dreamplan:<sid>` 每次 dream 轮都整份覆盖写入（58 KB），加上 `windows` 的高频 `touchWindow`。检查点后归零，说明这些是未合并的增量页。

### 8.2 各表行数与 payload 占比

| 表 | 行数 | payload（字节） | 占 payload | 说明 |
|---|---:|---:|---:|---|
| `lesson` | 320 | 173,534 | **39.1%** | 最大表，单条均 542 B |
| `project` | 173 | 133,081 | **30.0%** | 单条均 769 B（含 ops/decisions 长文） |
| `dream_meta` | **2** | 74,924 | **16.9%** | ⚠ 两条行吃掉近 1/6 的库 |
| `topic` | 28 | 27,562 | 6.2% | 单条均 984 B（最长） |
| `fact` | 37 | 20,984 | 4.7% | |
| `rules` | 16 | 7,540 | 1.7% | |
| `user` | 10 | 5,149 | 1.2% | |
| `dream_log` | 10 | 783 | 0.2% | |
| `windows` | 9 | 594 | 0.1% | |
| `dream_skip` | 0 | 0 | 0% | 三档全开时不建行 |
| `soul` | 0 | 0 | 0% | 该工作区从未写过 soul |
| **合计** | **584 记忆行** | **444,151** | 100% | 占文件 59.3%，其余是页头/空闲/索引页 |

记忆总行数 584，其中**可检索（active + todo-stale）约 402 行**——见下节。

### 8.3 status 与 subcategory 分布

| 表 | active | archived | stale | 可检索占比 |
|---|---:|---:|---:|---:|
| `user` | 9 | 1 | 0 | 90% |
| `project` | 28 | **142** | 3 | 18%（28 + 3 todo-stale） |
| `fact` | 32 | 5 | 0 | 86% |
| `lesson` | 308 | 12 | 0 | 96% |
| `topic` | 21 | 2 | 5 | 81% |
| `rules` | 12 | 4 | 0 | 75% |
| `soul` | 0 | 0 | 0 | — |

`project` 层 **82% 是 archived**（142/173）。`listSearchable('project')` 每次 `SELECT *` 都要把这 142 行读出来再丢掉，且这类条目正文最长（均 769 B）——**这是"无索引 + 只按 status 过滤"的最贵一次全扫**。

`project.subcategory` 分布：`ops=67`、`structure=38`、`decisions=34`、`quotes=13`、`overview=11`、`todo=10`。

### 8.4 8 位前缀碰撞（短 id 风险）

| 指标 | 值 |
|---|---:|
| 记忆条数 | 584 |
| 唯一 8 位前缀 | 569 |
| 碰撞前缀数 | **13** |
| 碰撞明细（部分） | `0mwkvj4e×2`、`0mwkvvfj×2`、`0mwl2aj6×2`、`0mwl53j3×2`、**`0mwj7l2y×4`** |

后果分级：

| 工具 | 行为 | 风险 |
|---|---|---|
| `memory_read` | `findById` 取首个命中 | ❌ **静默读错条目**，无任何提示 |
| `memory_find_similar` | 同上 | ❌ 相似度分析的基准条目可能错 |
| `memory_update` | `findByIdAll` 多命中即 throw | ✅ 安全（报错让模型改用完整 id） |
| `search` 输出 | 返回完整 id | ✅ 无影响 |

`id.slice(0,8)` 出现在 render 文案里（`tools.ts:305` 附近的 `✅ 记忆已写入（${level}，id=${id.slice(0,8)}）`）——模型看到 8 位 id 后回填给 `read`/`update` 是常规操作，这就是碰撞被踩中的通道。

### 8.5 类型 / 约束漂移体检

对 7 张记忆表逐行检查（探针 §6）：

| 检查项 | 违例行数 |
|---|---:|
| `length(id) != 36` | 0 |
| `importance` 非整数 | 0 |
| `keywords` 非法 JSON | 0 |
| `status` 不在三值内 | 0 |
| `updated_at < created_at` | 0 |
| `project = ''`（空串而非 NULL） | 0 |
| `subcategory` 越界（project 层） | 0 |
| `corrected` 越界（lesson 层） | 0 |

**唯一越界项在 `dream_meta`**：

| key | `typeof(value)` | 长度 | 内容头 |
|---|---|---:|---|
| `last_check` | `integer` | 13 | `1795007440398` |
| `dreamplan:session-2dc4c379-7399-4da2-9717-ac800942b8e2` | **`text`** | **58,284** | `[{"kind":"atomic","groups":[{"name":"aaaagent","rows":[{"id"…` |

即：**声明为 `INTEGER` 的列里躺着 58 KB 的 JSON 文本**（SQLite 动态类型允许，不报错）。这条数据同时解释了 §8.1 的 WAL 膨胀与 §8.2 的 payload 占比。

### 8.6 重复度（去重阈值是否够用）

| 指标 | 值 |
|---|---:|
| 同 level `active` 两两对数（近似穷举） | 数千对 |
| Jaccard ≥ 0.5 | 1 对 |
| Jaccard ≥ 0.8（会被 `remember` 合并） | **0 对** |
| 最高一对 | `lesson` `0mvycjx6` ↔ `0mvydcb4`，**0.510** |

结论：真实语料下 `DEDUP_THRESHOLD=0.8` **基本不触发**；两条语义重复的 lesson 正常共存。若要提高合并率，阈值需降到 0.5 附近，但那会误合并"同主题不同结论"的条目——这是产品取舍，不是 bug。

### 8.7 project 取值分布（多值问题）

| 表 | 取值分布 |
|---|---|
| `project` | `dsh-live2d=171`、`dafeiyu=1`、`aaaagent=1` |
| `fact` | `dsh-live2d=32`、`大肥鱼=1`、`全局=1`、`dsh,dsh-live2d=1`、`dafeiyu=1`、`aaaagent,dsh-live2d=1` |
| `lesson` | `dsh-live2d=264`、`全局=38`、`dsh-live2d,全局=7`、`大肥鱼=4`、`dsh-live2d,aaaagent=2`、`dsh,dsh-live2d=2` |
| `topic` | `dsh-live2d=26`、`dafeiyu-desk=2` |
| `rules` | `全局=8`、`dsh-live2d=8` |

三个观察：

1. **同一实体的多种写法并存**：`dafeiyu` / `dafeiyu-desk` / `大肥鱼`（中文名与拼音各一份），说明 `setCurrentProject` 之外没有归一化。
2. **多值 `project` 真实存在**（9 条），它们对 `list(project: '…')` 的精确等值过滤是**不可见的**。
3. `project` 表的 171 条 `dsh-live2d` 与 `lesson` 的 264 条不同源——`project` 表是"项目知识库"，`lesson` 是"经验"，两者的 project 归属各自维护。

---

## 9. ⚠ 疑点与风险清单

按严重度排序。每条都给证据与影响面。

### 9.1 🔴 `dream_meta.value` 声明 `INTEGER`，实际存 58 KB 文本

- 证据：DDL `value INTEGER`（`db.ts:267-270`）vs 实测 `typeof='text' len=58284`；`setDreamMeta(key, value: string)` 的签名本身就是 `string`（`db.ts:639`）。
- 双向不一致：写入侧当 TEXT 用，读取侧 `getDreamMeta` 却用 `typeof r?.value === 'string'` 判真（`db.ts:643-646`）——**恰好**能读回文本，但读不回整数（`last_check` 走 `claimCheckGate` 自己的 SQL，绕开了）。
- 影响：① 1/6 的库体积；② WAL 膨胀到 4 MB；③ 任何未来的 `WHERE value > ?` 比较会按 TEXT 亲和性出错；④ 若有人给该列加 `CHECK(typeof(value)='integer')` 会直接锁死 dream。
- 建议（只读分析，未实施）：把 `dreamplan:<sid>` 挪到独立表 `dream_plan(session_id TEXT PRIMARY KEY, plan TEXT, updated_at INTEGER)`，`dream_meta` 只留真正的小整数。

### 9.2 🔴 多步写无事务

| 位置 | 步骤 | 崩溃后残留 | 严重度 |
|---|---|---|---|
| `recordDreamFailure`（`db.ts:616-629`） | upsert `dreamfail_c` → upsert `dreamfail_t` | 计数 +1 但 T 未更新 → 下一轮把"不同 T"当成同一 T 继续累加，提前封存 | 中 |
| `clearDreamFailure`（`db.ts:632-635`） | 两条 DELETE | 残留半份失败计数 | 低 |
| `setMemoryScopeField`（`db.ts:715-725`） | INSERT OR IGNORE → UPDATE → 可能 DELETE | 留下 `(0,0,0)` 行，语义等价无行 | 低 |
| `finishDream`（`db.ts:586-593`） | UPDATE 清租约 → clearDreamFailure → delDreamMeta | 租约清了但 plan 快照残留（下次 claim 会覆盖） | 低 |
| `claimDream`（`db.ts:570-583`） | INSERT OR IGNORE → UPDATE | 留下 `last_event_time=0` 的空窗口行 | 低（但见 9.8） |
| `upgrade()`（`db.ts:283-337`） | 逐层、逐行 `UPDATE ... SET id` + 多处 `ALTER TABLE` | **半迁移状态**：一部分 id 已重写、一部分没有 | 中（一次性，且幂等可重跑） |

全源码 0 处 `BEGIN`/`COMMIT`（实测 grep），所有"多步"都靠 SQLite 的语句级原子性硬撑。

### 9.3 🟠 删除无级联，`foreign_keys` 空转

- schema 里 **0 处 `REFERENCES`**；`PRAGMA foreign_keys` 实测为 `1`（node:sqlite 驱动默认），但没有外键可检查，等于摆设。
- 后果：删一条记忆不会清 `windows`/`dream_meta` 里对它的任何引用；删一个会话不会清 `dream_skip`/`windows` 行（代码里也没有删除 API，只有 sweep 逻辑在 `index.ts`）。
- 现实表现：该库 `windows` 9 行、`dream_meta` 2 行，其中 `dreamplan:session-2dc4c379-…` 的 session 是否还活跃无从判断——**孤儿行永远留着**。

### 9.4 🟠 `status` / `subcategory` / `corrected` 无 DB 层约束

`db.update` 不校验 `status`（`db.ts:442` 直接 `push('status', patch.status)`）。工具层有 enum（`tools.ts:716`），但任何内部调用（dream 走的是 `db.update` 而非工具）都能写进任意字符串。一旦写坏，后续所有 `status='active'` 查询都看不见它，且没有任何巡检会发现。

### 9.5 🟠 `list(project:)` 精确等值与多值 `project` 冲突

见 §3.2 与 §8.7。实测 9 条多值行对精确过滤不可见。`memory_search` 用 JS 侧 `projectCovers` 绕过了，但 `allActive`/注入链里的 `list(project:)` 若被用到就会漏。

### 9.6 🟠 8 位前缀碰撞 → `memory_read` 静默读错

见 §2.5、§8.4。13 个碰撞前缀、1 个撞 4 条。`read` 不判歧义是设计选择（"快照/检索结果给的是截断 id；前缀碰撞时取第一个"，`db.ts:405-406` 注释），但**用户无从察觉**。最低成本修复：`read` 改用 `findByIdAll`，多命中时返回 `{found:true, ambiguous:true, candidates:[…]}`。

### 9.7 🟠 `p()` 自愈覆盖不全

用 `this.db.prepare` 直连、**不走 `p()`** 的方法（实测逐处确认）：`insert`（`db.ts:371-384`）、`logDream`（`:527-531`）、`recentDream`（`:533-539`）、`getWindow`（`:769-773`）、`listWindows`（`:775-782`）、`getDreamLease`（`:661-675`）、`upgrade` 里的 `this.db.exec`（`:290-291`、`:294`、`:297`、`:319`、`:322`）、构造器里的建表（`:249-277`）。

后果：连接被别处 `close()` 后，这些调用抛 `not open`——而 `not open` 正是 `p()` 会捕获并重建的三类之一。**即"最该自愈的地方恰好不自愈"**。其中 `insert` 尤其关键：写入路径失败会直接冒泡到工具层。

### 9.8 🟡 `claimDream` 的 `last_event_time=0` 哨兵与 `T ?? 0`

`INSERT OR IGNORE INTO windows (...) VALUES (?, NULL, 0, NULL)`（`db.ts:571-573`）给新窗口行写 `last_event_time=0`。`dream.ts:406` 有注释专门兜底，但任何**绕过 `touchWindow`** 读到该行的地方（`listWindows` → 会话列表排序）都会把它当成"1970 年活跃"。同理 `getDreamLease` 的 `T: row.dream_T ?? 0` 把缺失 T 变成"整理范围为空"。

### 9.9 🟡 无索引 + 82% archived = 最贵的全扫

`project` 层 173 行里 142 行 archived，每次 `listSearchable('project')` 全读全丢。三个索引就能把这块从 O(n) 降到 O(active)：

```sql
-- 建议（本章只读，未在任何库上执行）
CREATE INDEX IF NOT EXISTS idx_fact_status_created   ON fact(status, created_at);
CREATE INDEX IF NOT EXISTS idx_project_status_sub    ON project(status, subcategory, updated_at);
CREATE INDEX IF NOT EXISTS idx_lesson_source_session ON lesson(source_session);
```
（其余 4 层同构。`source_session` 索引服务于 `idsBySession` 的 7 次全扫。）

### 9.10 🟡 `keywords` 的 JSON 解析失败被静默吞掉

```ts
// db.ts:806-810（结构）
let keywords: string[] = []
try { keywords = JSON.parse(String(r.keywords ?? '[]')) as string[] } catch { /* 吞掉 */ }
```
非法 JSON → `[]`，**无日志、无告警**。关键词是检索的主入口，丢了就是"这条记忆从此搜不到"。实测当前库 0 例，但这是靠写入侧 `JSON.stringify` 保证的，没有 DB 层 `json_valid()` 检查。

### 9.11 🟡 两条时间轴分离，容易被误读为 bug

| 字段 | 谁在写 | 语义 |
|---|---|---|
| `updated_at` | `insert`、**任何** `update`（`db.ts:451`）、`stampDream` | 记忆内容时间戳（排序、dream 范围界） |
| `last_accessed_at` | 只有 `bumpHit`（`db.ts:504-509`） | 最后被检索/读取时间（艾宾浩斯衰减权重） |

风险点：`memory_update` 改了内容却**不更新** `last_accessed_at`，于是一条"刚被修正"的记忆可能顶着两年前的 `last_accessed_at`，衰减权重极低；反过来 `memory_search` 命中就 `bumpHit`，会让"只是被搜到"的记忆权重上升（这是设计意图，但 `search` 的副作用对调用方是隐式的）。

### 9.12 🟡 `project NOT NULL` + 写空串 → 被当成"全局"

`project` 层 DDL 是 `project TEXT NOT NULL`，`insert` 缺省写 `''`（`db.ts:397`）；而 `isGlobalScope` 把 `null`/`''`/全局标记**都**算作全局（`db.ts:105-109`）。所以一条"没填项目"的 project 记忆，会被注入链当成**全局准则**全量注入。实测该库 `project=''` 为 0 行（因为工具层强制 `project` 必填），但这是一条"靠上层校验活着"的隐性契约。

### 9.13 🟡 `title` 可空，`fromRow` 不做 null→'' 归一

`MemoryRow.title: string | null`（`db.ts:132`），工具层到处 `h.title ?? ''`（`tools.ts:508`）。少写一处就是 `null` 泄进 JSON 输出（schema 声明 `title: {type:'string'}`，会违反自己的 schema）。当前实测 `title` 全为 `null`（没有人写过标题），所以这条一直在"没炸"的状态。

---

## 10. 小结：这一层的 10 条硬结论

1. **7 张记忆表 + 4 张辅助表，全部 `CREATE TABLE IF NOT EXISTS`，零索引、零外键、零事务、零 CHECK。** 存储层的正确性完全由应用层（`tools.ts` / `dream.ts`）保证，DB 只当"带主键的 KV"用。（`db.ts:182-198`、`db.ts:249-277`；实测 `sqlite_master`）
2. **除主键点查外全是全表扫**：`list`、前缀 `LIKE`、`idsBySession`、`listProjectNames`、`listSearchable` 的 todo 分支，`EXPLAIN QUERY PLAN` 一律 `SCAN`（+ 临时 B 树排序）。584 行下代价可忽略，1 万行时 `search` 会进 200 ms 级。
3. **id = 9 位 base36 毫秒 + `-` + 26 位 hex**，长度 36 是模糊匹配的判定阈值（`id.length < 36`）。切 8 位前缀后碰撞率不低：584 条里 13 个前缀撞车，最狠的撞 4 条。
4. **`findById` 静默取首条、`findByIdAll` 才判歧义**；歧义拒绝只有两句自然语言文案，源码里**不存在 `AMBIGUOUS` 这个符号**。写路径（`update`）安全，读路径（`read`/`find_similar`）不安全。
5. **`p(sql)` 的自愈是"识别三类错误 → 关连接重开 → 重放这一条语句"**，粒度是语句不是调用；`insert`/`logDream`/`getDreamLease`/`upgrade` 等 8 处直连 `prepare`，恰好绕过了自愈。
6. **`listSearchable` 只给 project 层的 todo-stale 开后门**：`stale` 对 todo 等于"做完了"，是检索价值最高的一类；其余子标签的 stale 一律排除（`db.ts:493-502`，用户拍板）。
7. **去重是 token 集合 Jaccard（中文 bigram / 英文整词）× 阈值 0.8，只跟同层 active 比，合并时 keywords 全量覆盖、importance 取 max、status 不动**（`tools.ts:180-189`、`tools.ts:279-313`）。真实语料下 0.8 几乎不触发（实测最高 0.51）。
8. **`status` 任意→任意可迁移**，`archived` 是"检索不可见"的唯一开关；`stale` 对 todo 例外。`db.update` 不校验取值，工具层才有 enum。
9. **`memory_home` 与 `memory_dream` 不过 gate**：前者管全局目录、有三条安全红线，后者是调度器且自带 disabled/untrusted 检查；写档的"整理轮豁免"靠 `isPluginTurn` 会话级标记（`index.ts:1240`），不是参数。
10. **最大的单点风险是 `dream_meta` 这口杂货铺**：58 KB 的 `dreamplan` JSON 塞在 `INTEGER` 列里、占全库 1/6、把 WAL 顶到 4 MB，且没有任何清理路径（`finishDream`/`releaseDream` 才删，session 消失后成孤儿）。

### 10.1 若要改动，最小切口（按性价比）

| 优先级 | 改动 | 收益 |
|---|---|---|
| P0 | 给 `dream_meta` 的 `dreamplan` 换表/换列型（TEXT），并加 session 清理 | 库体积 -17%，WAL 不再膨胀 |
| P1 | `memory_read` 改用 `findByIdAll`，多命中返回候选 | 消除 13 个前缀碰撞的静默错读 |
| P1 | `insert` 等 8 处直连 `prepare` 改走 `p()` | 自愈覆盖写路径 |
| P2 | 三个 `CREATE INDEX`（status+created_at / project+subcategory+updated_at / source_session） | 全扫 → 索引扫 |
| P2 | `recordDreamFailure` 两次 upsert 包一层事务 | 失败计数不再错乱 |
| P3 | `keywords` 加 `CHECK(json_valid(keywords))` 或写入侧校验 | 关键词不再静默丢 |

---

*本章所有结论可复现：`node .analysis\deep\probe-db.mjs` 与 `node .analysis\deep\dump-ddl.cjs`（需先把 `memory.db` 只读复制到 `.analysis\tmp\probe\`）。源文件未做任何修改。*
