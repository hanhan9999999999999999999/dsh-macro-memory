# AUDIT-2026-12-11 · dsh-macro-memory 0.60.1 复审（补交队列 / 死链修复）

- 审查对象：`D:\document\DSH Memory Macro-Regulation System`（dsh-macro-memory **0.60.1**，HEAD `dcfc140`）
- 审查范围：`lib/core/`（client / serve / engine）、`lib/macro/defs/`（link / search / read / admin / dream）、`lib/macro/`（links / linkflow / snapshot / store）、`vendor/` 关键调用面
- 方法：读码 + 隔离数据目录的最小复现；复现脚本放在 `.tmp-audit/`，不触碰 `D:\dsh-home\` 与真实记忆库
- 结论：**新发现 2 条缺陷**。1 条 P1（离线补交会重复/乱序写库），1 条 P2（`memory_link(action="fixDebt")` 必抛错）。其余抽查未发现新的确定缺陷。

> 基线说明：本次后台 `node tools/check-all.mjs` 的日志只留下最后 20 支探针（0 失败），进程退出后没留下完整汇总与退出码，因此本报告不以「全量回归全绿」作为前提；两条缺陷都由独立探针直接复现，不依赖回归结论。

---

## 一、结论摘要

| # | 严重度 | 位置 | 一句话 |
| --- | --- | --- | --- |
| 1 | **P1** | `lib/core/client.js:412-417`、`:334-370` | 服务恢复后**先执行当前写入、再补交旧队列**，与离线回执承诺相反；重试会重复落库，旧写入还会覆盖新写入 |
| 2 | P2 | `lib/macro/defs/link.js:321-335` + `lib/macro/links.js:494` | `memory_link(action="fixDebt")` 把 async 函数交给同步计划器，必抛 `TypeError`，队列一条都修不了 |

---

## 二、逐条详述

### 1 · P1：补交顺序反了，重试会重复/乱序写库

**位置**

- `lib/core/client.js:412-417`（`sharedCall`）：当前请求先 `request(...)` 成功，之后才 `flushPending(dataDir, info)`。
- `lib/core/client.js:334-344`（`offlineText`）：回执明确写着「直接再调一次同一件事，服务在的话**先补交再执行**」。
- `lib/core/client.js:358-370`（`offline`）：每次离线调用都 `enqueuePending`，不按 `tool + args + cwd` 合并；每次 `makeRequestId()` 都是新 id。

**实测**（`.tmp-audit/probe-flush-order.mjs`：假服务记录 `/call` 的 `requestId` 顺序，队列预置 `OLD-1`、`OLD-2`）

```
order    = ["i7s-mxj311bg-d1e0508d","OLD-1","OLD-2"]
expected = ["OLD-1","OLD-2","(new request)"]
newFirst = true
flushed  = 2
```

当前请求 `i7s-…` 排在两条旧写入之前。服务端只按 `requestId` 去重，而重试拿到的是新 `requestId`，所以旧队列项不会被去重。

**实测**（`.tmp-audit/probe-offline-dupe.mjs`：服务不可达时同一笔 `memory_remember` 连调 3 次）

```
pending = 3
requestIds = ["fts-mxj311eq-8ab43997","fts-mxj311et-f4438550","fts-mxj311ev-72523db4"]
allSamePayload = true
```

**后果**

1. **重复写**：离线时排了 1 条，用户照回执「再调一次」——服务恢复后这次重试先写一遍，随后队列里的同一笔再补交一遍，得到两条内容相同的记忆。离线期间重试 N 次就排 N 条，恢复后一次补交 N 条。
2. **乱序覆盖**：排队的旧 `memory_update`（整段 `content` 替换）会在更新的写入之后重放，把新内容改回旧内容；`append/patch` 也会以「新内容 → 旧增量」的倒序拼接。
3. 回执与行为不一致：`offlineText` 说「先补交再执行」，代码是「先执行再补交」。

**建议修法**

1. `sharedCall` 在发当前请求**之前**，若 `pendingCount(dataDir) > 0` 先 `await flushPending(...)`；补交失败也继续执行当前请求，但把补交结果带进回执。
2. 入队前按 `tool + args + cwd` 合并相同待补项（保留最早那条的 `requestId`）；当前调用与待补项完全相同时，复用待补项的 `requestId` 再发，让服务端 `memo` 去重，避免「重试 + 补交」双写。
3. 修正 `offlineText` 的第 2 条建议：要么明说「不要重试，队列会自动补交」，要么按第 2 点做请求合并。
4. 补一支探针：假服务记录顺序，断言旧队列项先于当前请求；同一载荷离线调 3 次，恢复后服务端只能看到 1 次写。

---

### 2 · P2：`fixDebt` 把 async 结果交给同步计划器，必抛 TypeError

**位置**

- `lib/macro/defs/link.js:321`：`known = (id) => flow.resolveKnownId(id)` —— 没传 `exec`。
- `lib/macro/defs/link.js:323`：`heirsOf = (id) => flow.supersededBy(id)` —— 同样没传 `exec`。
- `lib/macro/defs/link.js:332-335`：`exists = (id) => answerOf(id) === 'yes'`，而 `answerOf` 缓存的是 `known(id)` 返回的 **Promise**；`planFixDebts` 是同步函数。
- `lib/macro/links.js:494`：`(supersededBy(e.b) ?? []).filter(...)` —— 对 Promise 调 `.filter`。

`resolveKnownId(id, exec)` / `supersededBy(id, exec)` 都需要 `exec` 才能读当前会话工作区的库（`lib/macro/linkflow.js:475`、`:493`）。

**实测**（`.tmp-audit/probe-fixdebt-async.mjs`：真实 `createLinkFlow` + 假 bridge + 临时 DSH_HOME）

```
runFixDebt err = TypeError: (supersededBy(...) ?? []).filter is not a function
exec seen by bridge = memory_read:undefined, memory_read:ok
pending after = 1
```

第一次 `memory_read` 确实没带 `exec`；异常发生在落盘前，队列没被误删，但一条也修不了。

**影响面**

- `memory_link(action="fixDebt")` 直接抛错（工具调用失败）。
- `memory_dream` 在 `relinkPass:'on'` 时由 `lib/macro/defs/dream.js:44` 的 try/catch 兜住，回执追加一行「这次没跑成：supersededBy(...).filter is not a function」。默认 `relinkPass:'off'`（`lib/index.js:174`），所以平时不触发。

**为什么现有测试没红**

- `tools/probe-relink-pass.mjs:42-58` 的假 flow 把 `resolveKnownId` / `supersededBy` 写成**同步**返回，与真实 linkflow 的 async 形态不一致。
- `tools/probe-debt-fix.mjs` 的 F4 只用正则匹配 `runFixDebt(flow, exec)`，F5 只断言两个方法存在；没有用真实 `createLinkFlow` 跑一遍。

**建议修法**

`runFixDebt` 先把队列里所有 `b` 预解析成同步 `Map`（逐个 `await flow.resolveKnownId(b, exec)`、`await flow.supersededBy(b, exec)`，单个失败记为 `'unknown'`），再把同步查表函数交给 `planFixDebts`；`known/heirsOf` 的 `exec` 一并补上。`planFixDebts` 的同步契约不用改。

补一支「真实 `createLinkFlow` + async + 有 `exec`」的端到端探针：队列 1 条目标已删、1 条目标已被取代，断言改指/摘除/再等三种结果与队列落盘一致。

---

## 三、抽查过但未发现新缺陷的面

- `lib/core/serve.js`：`/call` 的 `ok:true/false` 与 `refused` 回执形状一致，`flushPending` 的新判据能正确区分成功、失败、拒写。
- `lib/core/client.js`：`readPending` 保留 `attempts`，死信按 5 次上限转出；只读工具不排队的分支与 `engine.call` 的 `refused` 透传一致。
- `lib/macro/defs/search.js`：`rerankDegradeNote` 的 `engineError` 分支、`fitBudget` 二分收紧、`graph` 回退路径未见新的确定缺陷。
- `lib/macro/defs/read.js` / `admin.js` / `dream.js`：参数计数、面板 limit、relink 兜底路径与文档口径一致。
- `vendor/dsh-memory-nebula/lib/host/http.js`：静态文件白名单、Origin/JSON 校验、`sendFile` 调用点未发现目录穿越。
- `lib/macro/store.js`：`pruneNeighborSeen` 只删 `neighbor-seen/*.json`，路径由 `readdirSync` 结果拼出，不接用户输入。

---

## 四、复现脚本

| 脚本 | 验证 | 关键输出 |
| --- | --- | --- |
| `.tmp-audit/probe-flush-order.mjs` | 补交顺序 | `order` 首项是当前请求，`OLD-1/OLD-2` 在其后 |
| `.tmp-audit/probe-offline-dupe.mjs` | 离线重试重复入队 | `pending = 3`，三条载荷相同、`requestId` 各不相同 |
| `.tmp-audit/probe-fixdebt-async.mjs` | fixDebt | `TypeError: (supersededBy(...) ?? []).filter is not a function` |

脚本均使用 `mkdtemp` 临时目录 + 假 HTTP 服务 / 假 bridge，结束后自清理，不触碰真实 `DSH_HOME`、记忆库与快照。
