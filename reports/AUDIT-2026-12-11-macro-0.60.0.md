# AUDIT-2026-12-11 · dsh-macro-memory 0.60.0 全插件缺陷审查

- 审查对象：`D:\document\DSH Memory Macro-Regulation System`（dsh-macro-memory **0.60.0**）
- 子插件：`vendor/meow-memory` **0.33.0**、`vendor/dsh-memory-nebula` **1.11.79**
- 构建基线：`node tools/skeleton.mjs --check` exit 0；`node tools/check-client-bundle.mjs` ALL PASS（`lib/client.js` 241,855 B，sha256 `190f907a…4db81ec`）
- 回归基线：`node tools/check-all.mjs` **exit 0**（147 支探针、2037 条断言）
- 结论：**现有探针全绿，但下面 7 条缺陷都在探针覆盖之外**。其中 2 条 P1、3 条 P2、2 条 P3，全部为读码 + 最小实测复现，未改任何源码。

> 说明：`reports/AUDIT-2026-12-11.md` 针对的是 nebula 旧版 0.2.160（22 条 P1–P3 已按 `reports/FIX-2026-12-11-P1.md` 全部闭环）。本报告是 0.60.0 的独立复审，不复用旧结论。

---

## 一、结论摘要

| # | 严重度 | 位置 | 一句话 |
| --- | --- | --- | --- |
| C | **P1** | `vendor/meow-memory/lib/index.js`（重排并集分支） | 语义重排默认开启却**从未真正执行**，错误只落在 `RERANK_LAST_ERROR` |
| E | **P1** | `lib/core/client.js:244` | 补交队列只看 HTTP 200，**执行失败的写入被当作成功丢弃** |
| D | P2 | `lib/core/client.js:284` / `:289` | 只读检索也被排队，且回执谎称「这次没有写进库」 |
| A | P2 | `lib/index.js:732,740,754` | `buildSurface` 引用 apply 内局部量，设置页 ambient 开关**永久冻结** |
| B | P2 | `lib/macro/defs/search.js:443` | 「没做语义重排」的降级说明**永远不出现** |
| F | P3 | `lib/macro/revisions.js:253,261` | 修订次数**封顶 3**，第 4 次起永远报 3 次 |
| G | P3 | `lib/macro/fusion.js:74` | 用 `startsWith` 判同一条，互为前缀的不同 id 会被合并 |

---

## 二、逐条详述

### C · P1：语义重排整条链路默认静默失效

**位置**：`vendor/meow-memory/lib/index.js`，检索工具 `execute(args, exec)` 内 `if (RERANK_PROVIDER !== null && ranked.length > 1)` 分支中的并集池代码（`let unionIds = opts.rerankExtraHits;` 一带）。该分支位于 0.41.0 提交 `d9cc670`「CE 打分池改并集」。

**成因**：该分支引用了作用域内不存在的 `opts`（函数签名是 `execute(args, exec)`），执行到即抛 `ReferenceError: opts is not defined`；外层 `catch (err) { RERANK_LAST_ERROR = String(...) }` 把异常吞掉，`crossRerank` 一次也没被调用。

**实测**（`.tmp-audit/probe-opts-rerank.mjs`：注册假 provider、隔离库副本 `E:\Temp\meow-opts-4fa7165f\.dsh-meow\`、两条以上命中）：

```
provider_calls = 0
rerank_error   = "opts is not defined"
hits           = 4   （纯词法结果照常返回）
```

**影响**：`lib/index.js:547-549` 无条件 `Meow.setRerankProvider(...)`，所以**默认配置即命中**。用户以为重排在跑，实际排序完全由词法分决定；错误仅存于 `RERANK_LAST_ERROR` / `rerankProviderError()`，插件侧没有任何出口展示。这是「默认开启的核心能力整体失效」，不是边缘分支。

**附带核对**：插件侧 provider 签名（`lib/rerank/provider.js:384` `async function provider({ query, docs, hits, k, extra })`）与 meow 调用形状 `RERANK_PROVIDER({ query, docs, hits: pool, k, extra: extraCount })` 匹配，修好 `opts` 后不会二次错位。

**修法**：把并集开关从 `opts` 改为该函数作用域内真实存在的参数（`args.rerankExtraHits` / `args.rerankUnion`），或在使用前 `const opts = args ?? {}`；并在 catch 中把错误透出到搜索回执（与 B 一起做）。

**回归探针**：真 provider 计数 > 0；故意让 provider 抛错，回执必须出现降级说明。

---

### E · P1：补交队列把「执行失败」当成功丢弃（静默丢写）

**位置**：`lib/core/client.js:229 flushPending`，判定在 `:244`：

```js
if (res.status === 200) sent += 1
```

**成因**：服务端 `lib/core/serve.js:152 handleCall` 的失败路径返回的是 **HTTP 200 + `{ok:false,…}`**（`:186`），拒写路径返回 **HTTP 200 + `{ok:true, refused:true}`**（`:177-183`）。客户端只认状态码，不看 `ok` / `refused`，于是把这两类都移出队列、不再重试。

**实测**（`.tmp-audit/probe-flush-drop.mjs`：本机假 HTTP 服务统一回 200 + `{"ok":false}`）：

```
BEFORE=2
FLUSH={"sent":2,"left":0,"failed":0}
AFTER=0
```

**触发场景**：serve 掉线期间排队的写，在以下情况重放时被吞——库 schema 比服务端新（`schemaGate` 只读）、信任门拒写（`refused`）、DB 锁/IO 报错。用户看到的是「已补交」，实际记忆没落库，且队列已清空，事后无法追。

**修法**：
1. `flushPending` 解析响应体，仅当 `json?.ok === true && json?.refused !== true` 才计 `sent`；
2. `ok:false` 与 `refused` 分别计 `failed` / `refused`，保留在队列（或落 `pending.dead.jsonl` 并给出明确提示）；
3. 队列项加 `attempts`，超过阈值转入死信文件，避免永久阻塞。

**回归探针**：假服务回 `{ok:false}` 后 `left` 必须仍为 2；回 `{ok:true,refused:true}` 必须标 `refused` 而非 `sent`。

---

### D · P2：只读检索被排队，并谎称「这次没有写进库」

**位置**：`lib/core/client.js:284 sharedCall`（对所有工具一视同仁）→ `:289 enqueuePending` → 离线回执 `offlineText`（`:267`）。

**成因**：serve stale 时，`sharedCall` 不区分读写：`memory_search`、`memory_read`、`memory_project` 也被塞进 `pending.jsonl`，队列会随每次检索线性增长（`enqueuePending` 无上限；`pendingCount` 每次整文件读取，`:220`），且回执首行固定写「服务连不上（…），**这次没有写进库**。」——对一次纯读操作，这句话是错的。

**实测**（`.tmp-audit/probe-readonly-queue.mjs`：临时 dataDir + `writeServeInfo` 指向 `127.0.0.1:9`）：

```
SEARCH_MODE=readonly
SEARCH_REFUSED=true
首行=服务连不上（…），这次没有写进库。
PENDING_COUNT=2
PENDING_TOOLS=memory_search,memory_remember
```

**影响**：① 离线时检索直接不可用（本可走本地直连 `noServe` 兜底）；② 队列被读请求污染，恢复后还会把检索请求重放一遍；③ 文案误导用户以为发生了写入。

**修法**：
1. 维护只读工具白名单（`memory_search` / `memory_read` / `memory_project` / `memory_audit` / `memory_admin` 的只读动作），stale 时走直连或明确回「服务不在，检索暂不可用」，**不入队**；
2. 离线文案按读写分叉：读 → 「服务不在，这次没查到」；写 → 「没写进库，已排队等补交」；
3. `pending.jsonl` 加上限（如 5,000 条）+ 单文件大小上限，超限拒绝入队并提示。

---

### A · P2：设置页 ambient 开关与上限被冻结

**位置**：`lib/index.js:732 function buildSurface(ctx, bridge, macro, logger)` 是**模块级**函数，内部：

- `lib/index.js:740` `rerankState: () => rerank.status()` —— `rerank` 是 apply 内 `:517` 的 `const rerank = createRerank(...)`；
- `lib/index.js:754` `getCfg: () => macroCfg` —— `macroCfg` 是 apply 内 `:454` 的 `let macroCfg`。

两者调用即 `ReferenceError`。`getCfg` 由 `installGuide`（`:877`，`:882` 取、`:885-886` 传给 `createAmbient` 的 `enabled`/`maxChars`）每轮 `context.text()` 调用；`lib/macro/ambient.js:82 liveFlag` / `:94 liveNum` 内部 try/catch 吞掉后回落 fallback（`enabled=true`、`maxChars=420`）。

**影响**：快照照常工作，所以**不会崩**；真实后果是设置页改 `ambient` / `ambientMaxChars` **永远不生效**，直到重挂插件。这也是它比最初判断（每轮抛错）低一档的原因。

**修法**：把 `buildSurface` 改为在 apply 内接收 `{ getCfg, rerankState }` 的闭包工厂（`buildSurface(ctx, bridge, macro, logger, deps)`），或把两处改为通过 `macro` 句柄取值；不要依赖模块级作用域捕获局部量。

**回归探针**：改 `ambientMaxChars` 后，下一轮 `context.text()` 的字符上限必须变化；`rerankState()` 不抛错。

---

### B · P2：「没做语义重排」的降级说明永远不出现

**位置**：`lib/macro/defs/search.js:443 rerankDegradeNote`。

```js
try { st = rerankState() } catch { return '' }
```

`rerankState` 本身因缺陷 A 抛错，异常被这里二次吞掉，直接 `return ''`。另外该函数只判断「配置里没开 / 没 provider」，**没有**判断「provider 抛错」（即 `RERANK_LAST_ERROR` 那条路）。

**影响**：即使 A 修好，引擎侧重排失败（如缺陷 C）仍然不会在回执里说一句「这次是词法排序」。用户对结果的可信度判断失去依据——这正是 0.60.0 强调的「功能诚实性」缺口。

**修法**：`rerankState()` 返回值中带上 `lastError`；`rerankDegradeNote` 增加分支：`lastError` 非空 → 「重排失败（<err>），本次按词法排序」。catch 分支改为返回「重排状态未知」而不是空串。

---

### F · P3：修订次数封顶 3

**位置**：`lib/macro/revisions.js:28 REVISION_KEEP = 3`；`revisionNote`（`:247`）用 `SELECT saved_at … LIMIT 3`（`:253`）后以 `list.length` 报数（`:261`）。

**影响**：同一条记忆被改第 4 次起，回执永远写「🕘 改过 3 次」。留底上限 3 是设计，但**次数**不应等于留底条数。

**修法**：改用已有的 `revisionCount()`（`:198`，`COUNT(*)` 不受 LIMIT 影响）取总数，`list[0].saved_at` 只取最近时间。

---

### G · P3：前缀判定把两条不同记忆当成同一条

**位置**：`lib/macro/fusion.js:71 function sameMem(a, b)`：

```js
return a.startsWith(b) || b.startsWith(a)
```

**影响**：融合层用它把本地命中与星图节点对齐。两个互为前缀的不同 id（短 id、截断 id、测试/迁移数据）会被合并为一条，导致 RRF 名次错位或丢行。全 UUID 场景下概率极低。

**修法**：只允许**一方是短 id 且长度 ≥ 8** 时前缀匹配，或统一在入口把 id 规范化成完整形态再比较。

---

## 三、候选问题（未定性，未单列编号）

| 位置 | 现象 | 建议 |
| --- | --- | --- |
| `lib/macro/snapshot.js:377` | 删除名取自版本索引 `e.name`，索引文件在工作区、可手改，`../` 可越出归档目录 | `basename(e.name) === e.name` 校验后再删 |
| `vendor/dsh-memory-nebula/lib/host/http.js:451,491` | `jsonBody` 固定 256 KB 上限，`/blueprint/import` 也走它，大蓝图导入被 413 | 导入端点单独放宽上限并给明确错误 |
| `vendor/dsh-memory-nebula/lib/host/http.js:1270,1290` | `Number(...) || 20`，`limit=-1` 时 `-1 || 20 === -1`，SQLite `LIMIT -1` 等于不设限 | 显式 `Math.max(1, Math.min(200, n))` |
| `lib/core/client.js:186,220` | `pending.jsonl` 无条数/体积上限，`pendingCount` 每次全文件解析 | 与缺陷 D 一并加上限 |

---

## 四、已复核、未发现问题的面

- **破坏性操作**：`lib/core/daemon.js:221` 唯一 `spawnSync` 为数组参数、无 shell；`lib/macro/store.js:169,182` 只 unlink 目录内 `*.json`；`lib/core/agents-file.js:106` 仅在 `removeBlock` 且 `looksEmpty` 时删文件；`lib/macro/reclaim.js` 的 `applySessionPrune` 先拒含 `/`、`\`、`.`、`..` 的名字，只 `renameSync` 不删除，归档目录与被收目录同级、整目录搬回即还原。
- **导入解析**：`lib/macro/portability.js:440-529 parseJsonl` 对 `level`、`id`、`status` 均有白名单/形状校验；表名拼接不构成注入。小瑕疵：`importance` 无上下限（`:494`）、`last_accessed_at` 直接 `Number()`（`:506`）可为 NaN。
- **路由安全**：nebula `Host` 先校验 `isLoopbackHost`；`/unlock` 带本机 Origin；写接口过 `allowWrite`；`static` 走白名单；`/share` 的 `safeJson`（`vendor/dsh-memory-nebula/lib/host/share.js:61-66`）转义 `<`、U+2028/2029，未发现快照 XSS。
- **共享服务**：`lib/core/daemon.js:142-146` 的 `programArgs` 只含 execPath/entryScript/serve/`--data-dir`/`--cwd`/`--port`，**token 不走 argv**（serve 生成后写 `serve.json`，权限 0600）。
- **只读语义**：`lib/macro/defs/read.js` 预算不足只返回骨架、绝不截正文；`lib/macro/defs/update.js` 的 `content` 与 `patch/append/restore` 互斥，改前 `saveRevision` 留底，`shrinkGuard`/`rewriteGuard` 防整段删。
- **蓝图发布事务**：`vendor/dsh-memory-nebula/lib/host/blueprint.js` 的 `publishBlueprint` 用 `BEGIN IMMEDIATE` + journal + `recoverPublishJournal`，目标库先清 `blueprint_id` 再按草稿重建，未发现事务缺口。
- **自由变量扫描**：用 `@babel/parser` + `@babel/traverse`（`.tmp-audit/check-undef.mjs`）扫 `lib/` 82 文件，仅 A（`macroCfg`、`rerank`）与 vendor 两处（`opts`、`svc`）命中；client bundle 无发现。

---

## 五、建议的修复顺序

1. **C**（P1，默认功能整体失效，一处赋值即可）
2. **E**（P1，静默数据丢失，判定条件两行）
3. **D / A / B**（P2，均在 `lib/core/client.js` 与 `lib/index.js` 的接线层，可一并做）
4. **F / G**（P3）
5. 第三节候选与第四节小瑕疵随版本顺手收

每条修完请补一支会红的探针（本报告已给出判据），并把 `node tools/check-all.mjs` 的断言数从 2037 往上加——这 7 条能穿过现有全量回归，说明探针的盲区在「异常被吞掉的路径」，而不是功能主干。

---

## 附：复现脚本

| 脚本 | 验证 | 关键输出 |
| --- | --- | --- |
| `.tmp-audit/probe-opts-rerank.mjs` | C | `provider_calls=0`、`rerank_error="opts is not defined"` |
| `.tmp-audit/probe-flush-drop.mjs` | E | `{"sent":2,"left":0,"failed":0}` |
| `.tmp-audit/probe-readonly-queue.mjs` | D | `PENDING_TOOLS=memory_search,memory_remember` |
| `.tmp-audit/check-undef.mjs` | A/B/C/D | 自由变量清单 |

脚本均在仓库 `.tmp-audit/` 下，使用临时 dataDir 与隔离库副本，不触碰 `D:\dsh-home\` 与真实记忆库。
