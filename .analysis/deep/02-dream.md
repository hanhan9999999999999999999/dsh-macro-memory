# 02 · dream 与 reflect：状态机与时序

> 代码基线：`meow-memory` **0.32.8**（`D:\dsh-home\profiles\desktop\node_modules\meow-memory\lib\index.js`，243188 B，构建于 2026-11-16），逐字对应的未压缩源码在 `.analysis\meow-memory-src\`。
> 本文所有行号均指该目录下的 `.ts` 文件：`dream.ts`(1132) / `reflect.ts`(136) / `db.ts`(887) / `index.ts`(2247) / `prompt-loader.ts`(149) / `inject.ts`(622) / `dream-signal.ts`(140) / `delegate.ts`(47)。
> 实证数据来自**只读副本** `.analysis\tmp\live2d-db\memory.db`（原件 `D:\document\DSH Live2D\.dsh-meow\memory.db`，未触碰），采样时刻 2026-11-18 21:26 (+08)。

---

## 0. 三个执行体与它们的分工

| 执行体 | 触发源 | 进入函数 | 写入的记忆 | 是否新 turn |
|---|---|---|---|---|
| 自动 dream | `scheduleDream` 自调度 `setTimeout`（默认 15 min） | `dreamSweepTick` → `dreamSweepOnce` → `startWindowDream` | 第 1/2/3 轮全套整理 + `stampDream` | 第 0 组用 `followup` **另起 turn**；第 1..n 组用 `steer` 挂在同一 turn |
| 手动 dream | `memory_dream` 工具 / `/dream` 命令 | 直接 `startWindowDream` | 同上 | 同上，且不吃峰时抑制、不吃空闲检查 |
| 自动 reflect | 宿主 `agent/turn-stopping` | `turnStoppingCore` → `buildReflectMessage` → `sendMemoryTurn` | 只做「原子记忆」增改（topic 归 dream） | `followup` 另起 turn |

两条关键设计前提（写在注释里，是后面所有分支的根据）：

1. **dream 没有独立执行体**。`dream.ts:45-50`：

```ts
// ── 执行体（steer，主窗口） ─────────────────────────────────────────────────
//
// dream 的组推进由主会话 turn-stopping 驱动：组消息 steer 进主会话（prompt、模型
// 回应、工具调用都落主 log，折叠 UI 负责视觉收纳）。独立 fork 子代理执行体已随
// v0.24 移除（猫猫拍板：反思/梦境永远在主窗口执行，不再提供独立执行选项）。
// 换模型需求由 agent/request waterfall 承接（index.ts：插件轮请求覆盖模型）。
```

2. **状态不放在模块内存里**，全部落在 `windows` 表 + `dream_meta` KV（`dream.ts:220-222`）：

```ts
/** dream 租约：进行中任务的权威状态（落库，替换旧的模块级 currentDream + dream_pending 布尔）。
 *  owner/progress_at 组合成「租约」——progress_at 超时 = 主人已死，可补收尾；
 *  group_idx / T 落库后，推进/收尾不再依赖任何模块内存，跨实例、热重载、中止都安全。 */
```

后果：进程崩溃/热重载不会丢进度，但也意味着**任何进程**只要看到 `dream_owner` 非空且未过期，就不会再 start——包括写这条租约的那个已经死掉的进程（见 §6、§9）。

---

## 1. 全景时序

### 1.1 一次自动 dream 的完整链路

```
index.ts:1903  apply(): const stopDream = scheduleDream(ctx, resolved.dream, resolved.projectDir,
                                    windowIndex, signalDreamState, dreamSweepBlocked)
   │
   │   dreamSweepBlocked = workspaceDisabled(ws) || isUntrustedMemoryWorkspace(ws)      index.ts:1902
   │   windowIndex: Map<sessionId, workspace>   ← 由事件监听填 · 落盘 window-index.json
   ▼
scheduleDream (dream.ts:1073)
   ├─ arm(minutes): setTimeout(tick, minutes*60_000); timer.unref()                     :1085-1090
   │                                   ▲                                   ↑
   │                                   │  finally arm(deferred?5:checkMinutes)   :1108-1110
   ▼                                   │                                        │
tick (dream.ts:1091) ──────────────────┴────────────────────────────────────────┘
   ├─ gapMs = Date.now() - lastTickAt                                                  :1094
   ├─ c = read()    （cfg 可以是 getter：每 tick 现读配置）                            :1097
   ├─ c.enabled !== lastEnabled → ctx.logger.info('dream 调度器启用/停用')             :1098-1101
   ├─ G1: gapMs > checkMinutes*60_000*1.5 + 60_000  → deferred=true，本 tick 不投递      :1102-1104
   │       （#106 系统挂起：唤醒后网络未恢复，投出去必 TRANSPORT）→ 5 min 后重试
   └─ 否则 → dreamSweepTick(...)                                                       :1106
        │
        ▼
dreamSweepTick (dream.ts:1042)   —— 整体 try/catch，异常只 warn('dream sweep failed')  :1060-1062
   ├─ G2: !c.enabled → return                                                          :1045
   ├─ G3: isDreamSuppressed(c) → return（北京时间默认 09:00-12:00 / 14:00-18:00，含前 15 min）:1049
   ├─ G4: gateWorkspaces = [...]sort(); claimCheckGate(60_000) 失败 → return              :1057-1058
   └─ dreamSweepOnce(ctx, c, dir, windowIndex, onDreamState, workspaceDisabled)          :1059
        │
        ▼
dreamSweepOnce (dream.ts:970)   —— for (const [sessionId, workspace] of windowIndex)
   ├─ G5: archived.has(sid) → continue（workspaceRegistry.archivedSessionIds）           :982
   ├─ G6: workspaceDisabled(ws) → continue                                              :983
   ├─ G7: autoDreamSkipWindows.has(sid) → continue（子代理/不可恢复，进程级缓存）          :984
   ├─ G8: db.isDreamSkipped(sid) → continue（用户侧三档门控的 dream 档）                  :989
   ├─ w = db.getWindow(sid); G9: !w || !windowNeedsDream(w) → continue                   :990-991
   ├─ dreamLog('check sid=… active=… idle=…s')                                          :993
   ├─ lease = db.getDreamLease(sid)
   │    ├─ lease !== null:
   │    │    ├─ G10: now - progress_at > DREAM_LEASE_MS(30min) → recoverInterruptedDream  :996-997
   │    │    │        └─ 广播 dreamed / active（看 last_dream_time 是否被置上）             :999-1000
   │    │    └─ continue（活跃租约：别处正在 dream）                                        :1002
   ├─ G11: now - w.last_event_time < idleMinutes*60_000 → continue（默认 idle 180 min）    :1008
   ├─ agent = liveAgents.get(sid) ?? ctx.get('agents').get(sid)                          :1012-1014
   │    ├─ 缺失 → void resumeAndDream(...)（fire-and-forget）+ continue                   :1015-1022
   │    └─ isSubagentAgent(agent) → autoDreamSkipWindows.add + continue                 :1024-1030
   └─ started = startWindowDream(...); if (started) return   —— 一轮只 start 一个窗口       :1031-1032
        │
        ▼
startWindowDream (dream.ts:393)
   ├─ sessionId = agent.session.header.id；无 → false                                    :394-395
   ├─ rounds = collectDreamRounds(db, sid, ws, dir, rulesReviewDays)                     :397
   ├─ E1: rounds.length === 0 → db.finishDream(sid, Date.now()) + log 'dream skip-empty'
   │        + onDreamState('dreamed') + return false                                     :398-404
   ├─ T = win.last_event_time > 0 ? win.last_event_time : Date.now()                     :407
   ├─ E2: db.claimDream(sid, newDreamOwner(), T, DREAM_LEASE_MS) 失败 → return false      :408
   ├─ db.setDreamMeta(`dreamplan:${sid}`, JSON.stringify(rounds))    ← #69 计划快照         :412
   ├─ onDreamState(sid, 'dreaming')                                                      :413
   ├─ msg = buildDreamMessage(db, sid, T, rounds, 0)                                     :414
   ├─ E3: sendMemoryTurn(...) 失败 → db.releaseDream(sid) + return false                 :415-419
   ├─ armDreamHeartbeat(sid, ws, dir)                                                    :420
   └─ dreamLog('dream start pid=… rounds=… T=…') + return true                           :421-422
        │
        ▼   （消息进入主会话，宿主跑一轮；组内模型自己调 memory_* 工具）
        │
agent/turn-stopping (index.ts:1649) → turnStoppingCore (index.ts:1660)
   ├─ G12: agent.session.header.origin === 'subagent' → return                            :1662
   ├─ registerLiveAgent(agent)   —— liveAgents.set(sid, agent)                           :1663
   ├─ #110：轮末把主模型 select 还原（cur 等于 delegate 路由才还原）                        :1669-1684
   ├─ endReason = lastTurnEndReason(events)；dreamTurn = wasDreamTurn(events)             :1685-1686
   ├─ appendFileSync(dream-debug.log, 'turn-stopping pid=… reason=… wasDream=…')          :1690
   ├─ B1: endReason ∈ {aborted, interrupted} → dreamTurn && abortDream(...); return       :1695-1698
   ├─ B2: dreamTurn && endReason === 'error' → releaseDream(sid); return                 :1699-1708
   ├─ B3: dreamTurn → advanceDream(agent, projectDir, signalDreamState, rulesReviewDays); return  :1709
   └─ 非 dream 轮 → 门控（untrusted/停用/dream 档）→ reflect 判定链（见 §7）
        │
        ▼
advanceDream (dream.ts:434)
   ├─ lease = getDreamLease；null → return                                               :439-440
   ├─ E4: now - lease.progress_at > DREAM_LEASE_MS → recoverInterruptedDream + 广播 + return  :442-451
   ├─ rounds = getDreamMeta('dreamplan:'+sid) ?? collectDreamRounds(...)                 :455-458
   ├─ nextIdx = lease.group_idx + 1                                                      :459
   ├─ nextIdx < rounds.length:
   │    ├─ E5: advanceDreamLease(sid, group_idx, LEASE) 失败（CAS 输给别的实例）→ return     :462
   │    ├─ armDreamHeartbeat（幂等补挂）                                                   :463
   │    ├─ msg = buildDreamMessage(db, sid, lease.T, rounds, nextIdx)                    :464
   │    └─ safeSteer(agent, msg, ...) → 成功则 log 'dream group N/M steered'              :467
   └─ 否则（末轮完成）→ finalizeDream(db, sid, ws, dir, lease.T, 'done', rounds.length)   :472
        │
        ▼
finalizeDream (dream.ts:476)
   ├─ stopDreamHeartbeat(sid)                       —— 心跳立刻退役（不等 60s 自愈）      :477
   ├─ stamped = db.stampDream(sid, T)              —— 本窗口条目 updated_at = MAX(…, T)  :479
   ├─ db.finishDream(sid, Date.now())              —— 清 5 字段 + last_dream_time + 清计数 + 删快照 :480
   ├─ db.logDream('window dream done: … groups=… stamped=… T=…', {stamped, groups})      :481-486
   ├─ dreamLog('dream done session=… groups=… stamped=…')                                :487
   └─ onDreamState(sid, 'dreamed')     ；catch → 只记日志，不抛                        :488-491
```

### 1.2 每一步的守卫与失败出口（速查）

| 序号 | 位置 | 守卫 / 条件 | 不满足时走向 |
|---|---|---|---|
| G1 | `dream.ts:1102` | tick 间隔 ≤ 1.5×check + 60s | `deferred=true`，5 min 后重排，不投递 |
| G2 | `dream.ts:1045` | `c.enabled` | 静默 return |
| G3 | `dream.ts:1049` | 不在抑制时段（含前推 lead） | 静默 return |
| G4 | `dream.ts:1058` | 60s 全局检查门抢到 | 静默 return（另一实例/另一 tick 在跑） |
| G5 | `dream.ts:982` | 未归档 | continue |
| G6 | `dream.ts:983` | 工作区未停用 | continue |
| G7 | `dream.ts:984` | 不在子代理/不可恢复缓存 | continue |
| G8 | `dream.ts:989` | 用户未关本窗口 dream | continue |
| G9 | `dream.ts:991` | `windowNeedsDream(w)` | continue |
| G10 | `dream.ts:996` | 活跃租约未过期 | 过期则补收尾；否则跳过 |
| G11 | `dream.ts:1008` | 空闲 ≥ `idleMinutes` | continue |
| G12 | `index.ts:1662` | 非子代理 | return（连 liveAgents 都不登记） |
| E1 | `dream.ts:398` | 有可整理内容 | `finishDream` + 'dreamed' + false |
| E2 | `dream.ts:408` | CAS 抢到租约 | false（别处活跃） |
| E3 | `dream.ts:415` | 消息送达 | `releaseDream` + false |
| E4 | `dream.ts:442` | 推进时租约未过期 | 补收尾（recover）+ 广播 |
| E5 | `dream.ts:462` | CAS 推进成功 | 静默 return（别的实例已推进） |
| B1 | `index.ts:1695` | 非 aborted/interrupted | 用户中止 → `abortDream` 封存 |
| B2 | `index.ts:1700` | 非 error | 失败 → 只 `releaseDream`（不封存、不计数） |

### 1.3 时间轴（实证）

取自 `D:\document\DSH Live2D\.dsh-meow\dream-debug.log` 尾部与库内 `windows` 行：

| 时刻 (UTC) | 事件 | 证据 |
|---|---|---|
| 2026-11-18T13:10:40.403Z | `check sid=2dc4c379 active=false idle=53957s`（≈15 h 空闲，触发） | dream-debug.log |
| 13:10:40.428Z | `dream start pid=11380 session=2dc4c379 rounds=3 T=1794953483522` | dream-debug.log |
| 13:10:40.416Z | `dream_started_at = dream_progress_at = 1795007440416`，`group_idx=0`，快照写入 | `windows` / `dream_meta` |
| 13:12:40Z | `turn-stopping pid=408 … wasDream=false`（**换了个进程号**） | dream-debug.log |
| 13:23:42Z / 13:24:14Z | 又两次 `turn-stopping wasDream=false` | dream-debug.log |
| 13:26:00Z | `check sid=2dc4c379 active=true idle=138s`（sweep 看到活跃租约，跳过） | dream-debug.log |
| 采样时 | `progress_at` 仍是 13:10:40（**13 分钟没动过**），`last_event_time=1795008208865`（13:23:28Z，比 claim 晚 12 min） | `windows` |

结论：`pid=11380` 那次 dream 的第 0 组从未被推进（`group_idx=0`），心跳随进程消失而停摆；新进程（pid 408/4892/…）在 13:10:57 之后启动，它的 sweep 只会看到一个「未过期但已死」的租约，要等 `progress_at + 30min`（≈13:40:40Z）才会 `recoverInterruptedDream` 收尾。这与 §6 的「零进展中断」路径完全对应，是后文失败矩阵的现实样本。

---

## 2. 导出函数逐个拆

### 2.1 `windowNeedsDream` — 窗口是否需要整理

```ts
// dream.ts:263
export function windowNeedsDream(w: { last_event_time: number; last_dream_time: number | null }, now = Date.now()): boolean {
  if (now - w.last_event_time > 24 * 3600_000) return false // 超过 24h 的旧窗口不碰
  const lastDream = w.last_dream_time ?? 0
  if (lastDream >= w.last_event_time) return false // 已 dream 过（收尾后无新活动）
  if (lastDream > 0 && now - lastDream < DREAM_RETRIGGER_COOLDOWN_MS) return false // 冷却期内不重复
  return true
}
```

| 分支 | 判据 | 语义 |
|---|---|---|
| 24h 死线 | `now - last_event_time > 24h` | 老窗口彻底放弃（不追历史） |
| 已整理 | `last_dream_time >= last_event_time` | 收尾后无新活动 |
| 冷却 | `last_dream_time > 0 && now - last_dream_time < 6h` | `DREAM_RETRIGGER_COOLDOWN_MS`（`dream.ts:260`）防「dream 轮打点把 last_event_time 顶新 → 又一轮 dream」的烧钱循环 |

注意三条判据都只看 `windows` 两个时间列，**不看租约**——租约在 sweep 里单独判（`dream.ts:992-1003`），两套判据相互独立。

### 2.2 `isDreamSuppressed` / `hourInTimeZone` / `minutesInTimeZone`

```ts
// dream.ts:711
export function hourInTimeZone(timeZone: string, date = new Date()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: false }).formatToParts(date)
    const h = parts.find((p) => p.type === 'hour')?.value
    if (h !== undefined) return parseInt(h, 10) % 24
  } catch {
    /* 无效时区 */
  }
  return date.getHours()
}
```

```ts
// dream.ts:724
export function minutesInTimeZone(timeZone: string, date = new Date()): number { /* 同上，返回 (h%24)*60+m */ }
```

```ts
// dream.ts:751
export function isDreamSuppressed(cfg: DreamConfig, date = new Date()): boolean {
  const m = minutesInTimeZone(cfg.timeZone, date)
  const lead = Math.max(0, Math.floor(cfg.suppressLeadMinutes))
  for (const w of cfg.suppressWindows) {
    const start = parseMinute(w.start)
    const end = parseMinute(w.end)
    if (start === null || end === null || start === end) continue // 非法/空时段跳过
    const from = (start - lead + 1440) % 1440
    if (from === end) return true // lead 覆盖整天
    if (from < end) {
      if (m >= from && m < end) return true
    } else if (m >= from || m < end) {
      return true // 前推或时段跨午夜
    }
  }
  return false
}
```

| 参数 | 默认（`DreamConfig`，`dream.ts:690-704`） | 说明 |
|---|---|---|
| `timeZone` | `Asia/Shanghai` | 用户系统是美区时间，必须显式指定时区 |
| `suppressWindows` | `09:00-12:00`、`14:00-18:00` | API 峰谷电价峰时 |
| `suppressLeadMinutes` | `15` | 峰时开始前 15 min 也不算 |
| `checkMinutes` | `15` | 自调度周期 |
| `idleMinutes` | `180` | 窗口空闲 3 h 才 dream |
| `rulesReviewDays` | `2`（`defaults.ts`） | rules 防 churn |

`parseMinute`（`dream.ts:738`）用 `/^(\d{1,2}):(\d{2})$/`，非法返回 `null`；`start===end` 视为空区间跳过，`from===end` 视为 lead 把整天覆盖掉（返回 true）。**`isDreamSuppressed` 只挡自动触发**，`/dream` 与 `memory_dream` 不过它（`dream.ts:586-588` 注释）。

### 2.3 `dreamSweepTick`

```ts
// dream.ts:1042
export function dreamSweepTick(ctx: Context, cfg: DreamConfig | (() => DreamConfig | undefined), dir: string, windowIndex: Map<string, string>, onDreamState?: DreamStateCallback, workspaceDisabled?: (ws: string) => boolean): void {
  try {
    const c = typeof cfg === 'function' ? cfg() : cfg
    if (c === undefined || !c.enabled) return
    if (isDreamSuppressed(c)) return
    const gateWorkspaces = [...new Set(windowIndex.values())].sort()
    if (gateWorkspaces.length === 0 || !getDb(gateWorkspaces[0], dir).claimCheckGate(60_000)) return
    dreamSweepOnce(ctx, c, dir, windowIndex, onDreamState, workspaceDisabled)
  } catch (error: unknown) {
    console.warn(`[meow-memory] dream sweep failed: ${error instanceof Error ? error.message : String(error)}`)
  }
}
```

要点：
- `cfg` 支持 **getter**（活配置 #26）：每 tick 现读，`enabled=false` 时在**任何 DB 操作之前**短路（`dream.ts:1037-1038` 注释）。
- 全局检查门挑**字典序第一个**工作区（`dream.ts:1057` 的 `.sort()`），注释解释了为什么不能按插入序：两个实例的 `windowIndex` 插入序不同 → 会各抢各的库门 → 门失效（2026-09-10 复核）。
- 整体 catch 是「最后一道保险」：定时器里的未捕获异常会杀掉整个 dsh 进程（实测过一次，`dream.ts:1039-1041`）。

### 2.4 `dreamSweepOnce`

签名（`dream.ts:970`）与全部守卫见 §1.2。需要单独说明的是租约分支：

```ts
// dream.ts:995-1003
    if (lease !== null) {
      if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
        recoverInterruptedDream(db, sessionId, workspace, dir)
        // 零进展释放（issue #36）≠ 整理完成：去月亮（active）；封存路径照旧 dreamed。
        const wAfter = db.getWindow(sessionId)
        onDreamState?.(sessionId, wAfter !== undefined && wAfter.last_dream_time !== null ? 'dreamed' : 'active')
      }
      continue
    }
```

以及 agent 解析的两级回退（`dream.ts:1012-1022`）：`liveAgents`（本进程 turn-stopping 登记过的 agent）→ `ctx.get('agents').get(sid)` → 都没有就 `void resumeAndDream(...)` 异步恢复。`resumeAndDream` 是 fire-and-forget，不占本轮；`resumeInFlight` 防同一 id 被并发恢复（`dream.ts:890`）。

### 2.5 `startWindowDream`

```ts
// dream.ts:393
export function startWindowDream(ctx: Context, agent: { session?: { header?: { id?: string } } }, workspace: string, dir = '.dsh-meow', onDreamState?: DreamStateCallback, rulesReviewDays: number = DEFAULT_RULES_REVIEW_DAYS): boolean {
```

关键代码（`dream.ts:397-422`）：

```ts
  const rounds = collectDreamRounds(db, sessionId, workspace, dir, rulesReviewDays)
  if (rounds.length === 0) {
    // 无本窗口记忆（建立的 ∪ 提取过的都无）：也推进 last_dream_time（= 本窗口无可整理），避免 need=true 恒成立、每轮空扫到 24h
    db.finishDream(sessionId, Date.now())
    dreamLog(workspace, dir, `dream skip-empty sid=${shortSessionId(sessionId)}`)
    onDreamState?.(sessionId, 'dreamed')
    return false
  }
  const win = db.getWindow(sessionId)
  // claimDream 的 INSERT OR IGNORE 会给新窗口行造出 last_event_time=0 哨兵，这里兜底 0
  const T = win && win.last_event_time > 0 ? win.last_event_time : Date.now()
  if (!db.claimDream(sessionId, newDreamOwner(), T, DREAM_LEASE_MS)) return false // 别处活跃租约未过期
  db.setDreamMeta(`dreamplan:${sessionId}`, JSON.stringify(rounds))
  onDreamState?.(sessionId, 'dreaming')
  const msg = buildDreamMessage(db, sessionId, T, rounds, 0)
  if (!sendMemoryTurn(agent, msg, workspace, dir, `dream start sid=${shortSessionId(sessionId)}`)) {
    // 没送达：释放租约让下个周期自然重试，不把窗口卡在"进行中"。
    db.releaseDream(sessionId)
    return false
  }
  armDreamHeartbeat(sessionId, workspace, dir)
```

注意顺序：**先 claim 再算消息**。`collectDreamRounds` 在 claim 之前跑（`dream.ts:397`），因此「另一实例刚 claim 成功」这件事不会阻止本实例花一次全库扫描——只是最终 claim 会失败。

### 2.6 `resumeAndDream`

```ts
// dream.ts:887
export async function resumeAndDream(ctx: Context, sessionId: string, workspace: string, dir: string, onDreamState: DreamStateCallback | undefined, cfg: DreamConfig): Promise<void> {
```

五段结构：

1. 幂等闸：`resumeInFlight`（`:890`）与 `resumeBackoffActive`（`:891`，6h 退避，见 §6）。
2. **优先走 ordinary-session owner**（`dream.ts:896-917`）：

```ts
    const sessionsSvc = (ctx as { get?: (name: string) => unknown }).get?.('sessionController') as
      | { resolveAgent?: (id: string) => Promise<{ agent: unknown } | { error: { message: string } }> }
      | undefined
```

   注释说明了原因（`dream.ts:894-895`）：`The ordinary-session owner restores model selection, the preset and its tools. Raw factory resume, even with a model, omits the preset and scoped tools.`
3. **形状守卫**（`:908-915`）：只认 `{agent}` / `{error}`，其它形状记一次日志、本周期跳过、**不进任何缓存表**：

```ts
      if (r === null || typeof r !== 'object' || (!('agent' in r) && !('error' in r))) {
        if (!resumeShapeWarned.has(sessionId)) {
          resumeShapeWarned.add(sessionId)
          const keys = r !== null && typeof r === 'object' ? Object.keys(r).join(',') : String(r)
          log(`check resume owner sid=${sid} 未识别的 resolveAgent 返回形状（keys=${keys}）-> 本周期跳过，不记永久跳过`)
        }
        return
      }
```

4. legacy 宿主回退（`:918-935`）：`ctx.get('agents').resume({ resumeSessionId, ...(route ? {agentOptions} : {}) })`，路由由 `resolveResumeRoute` 给出（会话日志 → 部署默认选择 → null）。
5. 恢复后再判一次资格（`:950-955`）：`windowNeedsDream` → idle → `getDreamLease !== null` 时 return（"恢复期间别处已启动 dream"）→ `startWindowDream`。

### 2.7 `advanceDream`

```ts
// dream.ts:434
export function advanceDream(agent: unknown, dir = '.dsh-meow', onDreamState?: DreamStateCallback, rulesReviewDays: number = DEFAULT_RULES_REVIEW_DAYS): void {
```

```ts
  if (Date.now() - lease.progress_at > DREAM_LEASE_MS) {
    // 租约过期 = 主人已死：补收尾（不再推进），防止窗口永久 need=true 反复 start
    recoverInterruptedDream(db, sessionId, ws, dir)
    dreamLog(ws, dir, `advanceDream expired-recover sid=${shortSessionId(sessionId)}`)
    ...
```

```ts
  const nextIdx = lease.group_idx + 1
  if (nextIdx < rounds.length) {
    // CAS 推进：多实例同收 turn-stopping 时只有一个成功，其余跳过
    if (db.advanceDreamLease(sessionId, lease.group_idx, DREAM_LEASE_MS)) {
      armDreamHeartbeat(sessionId, ws, dir) // 热重载后新模块实例没有旧心跳：推进时补挂（幂等）
      const msg = buildDreamMessage(db, sessionId, lease.T, rounds, nextIdx)
      const tag = `dream group ${nextIdx + 1}/${rounds.length}`
      // 后续组用 steer（非 followup）：连在 dream 自己的 turn 里，多组不分轮
      if (safeSteer(agent, msg, ws, dir, tag)) dreamLog(ws, dir, `${tag} steered`)
    }
    return
  }
  finalizeDream(db, sessionId, ws, dir, lease.T, 'done', rounds.length, onDreamState)
```

三个设计点：
- **推进不校验 owner**（`dream.ts:428` 注释自己写明：「推进按「sessionId + 租约未过期」判定，不校验 owner（owner 只用于抢占判断 + 诊断）」）。多实例同收 turn-stopping 时靠 `advanceDreamLease` 的 CAS 兜住（`db.ts:678-688`）。
- 轮次计划**用快照**，不重算（`dream.ts:453-458`）；快照缺失才回退 `collectDreamRounds`（升级瞬间旧 dream 在途 / meta 丢失）。
- 后续组走 `safeSteer` 而不是 `sendMemoryTurn`：`dream.ts:430-432` 解释「多组不分轮——只有第 0 组经 sendMemoryTurn 另起 turn，整个 dream 任务一个 turn、一根折叠横条」。

### 2.8 `abortDream`

```ts
// dream.ts:496
export function abortDream(agent: unknown, dir = '.dsh-meow', onDreamState?: DreamStateCallback): void {
  ...
  const lease = db.getDreamLease(sessionId)
  if (lease === null) return // 没有进行中 dream
  finalizeDream(db, sessionId, ws, dir, lease.T, 'aborted', lease.group_idx + 1, onDreamState)
}
```

语义：**用户中止 = 按已完成封存**（`finishDream` 会写 `last_dream_time`），`groupsCount` 取「已进入的组数」= `group_idx + 1`。与失败路径（`releaseDream`，不写 `last_dream_time`）严格区分，这是 2026-09-05 的教训（`db.ts:595-599`）。

### 2.9 `recoverInterruptedDream`

```ts
// dream.ts:637
export function recoverInterruptedDream(db: ReturnType<typeof getDb>, sessionId: string, workspace: string, dir = '.dsh-meow'): number {
  const lease = db.getDreamLease(sessionId)
  const w = db.getWindow(sessionId)
  const T = lease ? lease.T : w && w.last_event_time > 0 ? w.last_event_time : Date.now()
  const progressed = lease !== null && lease.group_idx > 0
  if (!progressed) {
    const fails = db.recordDreamFailure(sessionId, T)
    if (fails < DREAM_MAX_ATTEMPTS) {
      db.releaseDream(sessionId)
      dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`)
      return 0
    }
    dreamLog(workspace, dir, `dream recovered zero-progress session=${shortSessionId(sessionId)} fails=${fails} -> sealed (cap reached)`)
    console.warn(`[meow-memory] dream 连续失败 ${fails} 次后中断（窗口 ${shortSessionId(sessionId)}），按封存收尾不再自动重试；该窗口正常对话产生新活动后可重新自动整理，或手动 /dream`)
  }
  const stamped = db.stampDream(sessionId, T)
  db.finishDream(sessionId, Date.now())
```

判定「有进展」的唯一标准是 `group_idx > 0`——**第 0 组组内已经写了很多记忆但还没推进**，仍算零进展会被 release 后重跑一次（幂等由 dedup 合并兜底，`dream.ts:632-634`）。

### 2.10 `handleMemoryTurnFailure`

```ts
// dream.ts:671
export function handleMemoryTurnFailure(db: ReturnType<typeof getDb>, sessionId: string, workspace: string, dir = '.dsh-meow'): 'released' | 'sealed' | 'none' {
  stopDreamHeartbeat(sessionId) // 无害：无心跳时空操作；有则立刻退役（release 后 touch 必 changes=0）
  const lease = db.getDreamLease(sessionId)
  if (lease === null) return 'none'
  const fails = db.recordDreamFailure(sessionId, lease.T)
  if (fails >= DREAM_MAX_ATTEMPTS) { ... return 'sealed' }
  db.releaseDream(sessionId)
  dreamLog(workspace, dir, `dream turn-failed sid=${shortSessionId(sessionId)} fails=${fails}/${DREAM_MAX_ATTEMPTS} -> released (retry next sweep)`)
  return 'released'
}
```

上游调用条件很窄（`index.ts:1387-1412`）：只有 `pluginTurn || nakedTurn` **且** 非 TRANSPORT/context-window 类错误才走到这里；环境性失败直接 `releaseDream` **不计数**（§6）。

### 2.11 `finalizeDream`

```ts
// dream.ts:476
function finalizeDream(db: ReturnType<typeof getDb>, sessionId: string, workspace: string, dir: string, T: number, reason: 'done' | 'aborted', groupsCount: number, onDreamState?: DreamStateCallback): void {
  stopDreamHeartbeat(sessionId) // 租约即清，心跳立刻退役（不等下一个 60s tick 自愈）
  try {
    const stamped = db.stampDream(sessionId, T)
    db.finishDream(sessionId, Date.now())
```

未导出（`function`，不是 `export function`）——只有 `advanceDream` / `abortDream` 能调它。`catch` 只 `dreamLog('dream done finish error: …')`，不向上抛：收尾失败时租约可能残留，靠 30 min 过期自愈。

### 2.12 `collectDreamRounds` / `buildDreamMessage` / `formatRow`

见 §4 与 §5（篇幅大，单独成节）。

### 2.13 `sendMemoryTurn` / `setMemoryTurnEnqueuedHook`

```ts
// dream.ts:334
export function sendMemoryTurn(agent: unknown, msg: unknown, workspace: string, dir: string, tag: string): boolean {
  const followup = (agent as { followup?: (m: unknown) => void } | undefined)?.followup
  if (typeof followup !== 'function') return safeSteer(agent, msg, workspace, dir, tag)
  try {
    followup.call(agent, msg)
    memoryTurnEnqueuedHook?.(agent) // #110：turn 入口 select，首步即 delegate
    return true
  } catch (error: unknown) {
    ...
    return false
  }
}
```

| 宿主能力 | 走的分支 | 消息落点 | hook 是否触发 |
|---|---|---|---|
| 有 `agent.followup`（≥0.1.2） | followup（inbox "next-turn"） | 新 turn，AI 汇报保持展开 | **是**（成功入队后） |
| 只有 `agent.steer` | `safeSteer`（inbox "next-step"） | 延续当前 turn，汇报被折叠 | **否** |
| 两者都无 / steer 抛错 | 返回 false | 消息丢弃 | 否 |

`followup` 与 `steer` 的语义差写在 `dream.ts:306-319`：

```ts
 * followup() = inbox "next-turn"：turn 正常收尾（AI 汇报 = 本 turn 最终答案，
 * 保持展开可见），memory 以全新 turn 落盘。
 * 使用范围：reflect（单轮任务）与 dream 的第 0 组。dream 的后续组走 steer 连在
 * dream 自己的 turn 里（多组不分轮，一个 dream 任务一个 turn 一根横条）。
```

`setMemoryTurnEnqueuedHook`（`dream.ts:328`）注册的是 `(agent) => void`；`index.ts:1806-1820` 里注册的实现会在 turn 入口 `agent.model.select(...)` 切到 delegate 路由，并 `rememberOverride(sid, cur, route)` 记住主模型。**为什么必须在入队时切**（`dream.ts:321-325`）：

```ts
 * /** #110 复测问题 1：宿主 0.2.2 在 pre-step waterfall 之前就 current() 定死本步路由，
 *  pre-step 里 select() 只对下一步生效——首步永远跑主模型。修法：把 select 提前到
 *  **turn 入口**（sendMemoryTurn 入队成功后立刻调），第 1 步的 current() 即读到
 *  delegate。钩子由 index.ts 的 delegate 块注入（spec/effort 在那里）；dream.ts
 *  保持 spec 无关。
```

### 2.14 `isSubagentAgent`

```ts
// dream.ts:866
export function isSubagentAgent(agent: unknown): boolean {
  const header = (agent as { session?: { header?: { origin?: unknown; delegationDepth?: unknown } } })
    ?.session?.header
  if (header === undefined || header === null) return false
  if (header.origin === 'subagent') return true
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
}
```

双重判定，注释给了真机踩坑（`dream.ts:863-865`）：**不能只看 `parentSession`**——GUI fork/续写出来的主会话也有 `parentSession`，2026-08-17 `fca10feb` 因此被误判成子代理、跳过 dream。`origin === 'subagent'` 是 dsh 权威标记，`delegationDepth > 0` 作双保险。

### 2.15 `collectDreamStates`（`dream-signal.ts:54`）

```ts
export function collectDreamStates(sessions, dir = '.dsh-meow')
```

按 cwd 去重 → `existsSync(memoryDbPath)` 才开库 → 每库一次 `listWindows()`，然后每窗口判：

| 判定顺序 | 条件 | 广播 state |
|---|---|---|
| 1 | `lease !== null && now - progress_at <= DREAM_LEASE_MS` | `dreaming` |
| 2 | `last_dream_time !== null && (last_event_time ?? 0) <= last_dream_time` | `dreamed` |
| 3 | 其它 | 不广播（客户端保持现状） |

单库 `try/catch`：坏库不影响其它工作区的图标。

---

## 3. 租约状态机

### 3.1 五个字段

```sql
-- db.ts:256-266（升级补列同源 db.ts:312-320）
CREATE TABLE windows (
  session_id TEXT PRIMARY KEY,
  workspace TEXT,
  last_event_time INTEGER,
  last_dream_time INTEGER,
  dream_owner TEXT,          -- 写者 token，仅诊断/抢占用，推进不校验
  dream_started_at INTEGER,  -- claim 时刻（只诊断，从不参与判定）
  dream_progress_at INTEGER, -- 心跳/推进刷新；过期判定唯一依据
  dream_group_idx INTEGER,   -- 已进入的组下标；NULL=无租约
  dream_T INTEGER            -- 本次整理的封存时间戳（= claim 时窗口最后发言时刻）
)
```

### 3.2 全部状态组合

`dream_owner` × `dream_progress_at` × `dream_group_idx` 的实际取值域（由 `getDreamLease` 的 `?? 0` 收敛，`db.ts:667-674`）：

| # | owner | progress_at | group_idx | last_dream_time | 含义 | 谁写到这里 | sweep 行为 | turn-stopping 行为 |
|---|---|---|---|---|---|---|---|---|
| S0 | NULL | NULL | NULL | 任意 | 从未 dream / 已收尾 | 初始、`finishDream`、`releaseDream` | 走 idle 判定 → 可 start | `wasDreamTurn=false`，无动作 |
| S1 | token | =started | 0 | 任意 | 刚 claim，第 0 组在途，**零进展** | `claimDream` | 未过期→跳过；过期→recover（计数+1，`fails<3` 则 release） | `advanceDream` 推组 1 |
| S2 | token | >started | 0 | 任意 | 第 0 组在途 + 心跳在跳（或热重载补挂） | `touchDreamLease` | 跳过 | 同上 |
| S3 | token | 任意 | ≥1 | 任意 | 已有进展（至少推进过一次） | `advanceDreamLease` | 过期→recover 走封存路径 | 推进下一组 |
| S4 | token | < now-30min | 任意 | 任意 | **僵尸租约**（写者已死） | 无人（心跳停了） | `recoverInterruptedDream` | `advanceDream` 内先 recover 再 return |
| S5 | `'legacy-pending'` | 0 | 0 | 任意 | 老库迁移残留（`dream_pending=1` → 迁移写死 `started=progress=0`） | `db.ts:321-323` 迁移 | `now-0 > 30min` 恒真 → 立刻 recover：零进展 → 计数 1 次后 release | — |
| S6 | NULL | 非 NULL | 非 NULL | — | **不可达**（`finishDream`/`releaseDream` 一次清五列） | — | — | — |

S5 值得展开：迁移把老 `dream_pending=1` 写成 `dream_owner='legacy-pending', dream_started_at=0, dream_progress_at=0, dream_group_idx=0, dream_T=last_event_time`。因为 `progress_at=0`，第一次 sweep 就会判过期 → 零进展 → `recordDreamFailure` + `releaseDream`。这是**有意的**：老 pending 状态无法判定真实进度，宁可多跑一轮也不卡死。

### 3.3 CAS 逐字 SQL 与语义

抢占（`db.ts:570-583`）：

```sql
INSERT OR IGNORE INTO windows (session_id, workspace, last_event_time, last_dream_time) VALUES (?, NULL, 0, NULL);

UPDATE windows SET dream_owner = ?, dream_started_at = ?, dream_progress_at = ?, dream_group_idx = 0, dream_T = ?
 WHERE session_id = ? AND (dream_owner IS NULL OR dream_progress_at IS NULL OR dream_progress_at <= ?)
--                                                        ↑ now - leaseMs
-- 返回 .changes === 1 才算抢到
```

| 条件项 | 含义 | 风险 |
|---|---|---|
| `dream_owner IS NULL` | 无租约 | — |
| `dream_progress_at IS NULL` | 有 owner 但没时间戳（异常写入） | 直接允许抢占，等于忽略该租约 |
| `dream_progress_at <= now - leaseMs` | 已过期 | 与心跳的竞态见 §9-2 |

推进（`db.ts:678-688`）：

```sql
UPDATE windows SET dream_group_idx = dream_group_idx + 1, dream_progress_at = ?
 WHERE session_id = ? AND dream_group_idx = ? AND dream_owner IS NOT NULL AND dream_progress_at > ?
--                          ↑ 期望的旧值（CAS）              ↑ now - leaseMs
```

三个 AND 缺一不可：`group_idx = ?` 是 CAS 比较项（多实例只有一个能成功）、`dream_owner IS NOT NULL` 防「已收尾了还在推进」、`dream_progress_at > now-leaseMs` 防「租约已过期还被推进」。

心跳（`db.ts:693-697`）：

```sql
UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL
```

**没有过期条件**。作者在注释里说「只 touch 活跃租约」（`db.ts:690-692`），实际上「活跃」= `dream_owner IS NOT NULL`，而僵尸租约的 owner 也非空——所以一个还没被 recover 的僵尸租约，只要有心跳存活，就会被无限续命（§9-2）。

### 3.4 30 分钟租约 vs 60 秒心跳

| 常量 | 值 | 定义处 | 作用 |
|---|---|---|---|
| `DREAM_LEASE_MS` | 30 min | `dream.ts:232` | 过期判死的唯一阈值；必须 > 单组最长处理时间 |
| `DREAM_HEARTBEAT_MS` | 60 s | `dream.ts:357` | 心跳间隔 |
| `HEARTBEAT_MAX_MS` | 6 h | `dream.ts:358` | 单次 dream 的心跳续命上限，到顶放过期 |

心跳实现（`dream.ts:361-379`）：

```ts
function armDreamHeartbeat(sessionId: string, workspace: string, dir: string): void {
  if (dreamHeartbeats.has(sessionId)) return // 一次 dream 只挂一个心跳（advanceDream 重入幂等）
  const startedAt = Date.now()
  const timer = setInterval(() => {
    const hb = dreamHeartbeats.get(sessionId)
    if (hb === undefined) return
    try {
      if (Date.now() - hb.startedAt > HEARTBEAT_MAX_MS || !getDb(workspace, dir).touchDreamLease(sessionId)) {
        stopDreamHeartbeat(sessionId) // 到封顶 或 租约已不在（收尾/释放/被别实例接管）→ 停表
      }
    } catch {
      stopDreamHeartbeat(sessionId) // 库已关（热重载 dispose）/瞬时锁错误：心跳退役，绝不带崩宿主
    }
  }, DREAM_HEARTBEAT_MS)
  if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') timer.unref()
```

为什么需要心跳（`dream.ts:349-356`）：

```ts
// 心跳原本只在轮边界刷（advanceDreamLease 的 CAS 推进），LEASE=30min 必须 > 单组
// 最长处理时间；单组一旦超 30min（LLM 停顿/重试），扫描线程按过期租约判死收尾 →
// 剩余组永不 steered，但 UI 已广播 dreamed，且新租约可被立刻抢占并发双跑。
```

`unref()` 是硬要求（#60）：未 unref 的 `setInterval` 会让桌面端 graceful teardown 退不出去。

时间关系：

```
t=0        claim: progress_at = T0, group_idx = 0
t=60s      touch: progress_at = T0+60s          （changes=1）
t=120s     touch: ...
   ...     每 60s 一次，lease 永不过期（直到 HEARTBEAT_MAX_MS = 6h）
t=组完成    turn-stopping → advanceDreamLease: group_idx=1, progress_at=now
t=末组完成  turn-stopping → finalizeDream: stopDreamHeartbeat + finishDream（五列清空）
```

反例（僵尸）：`touchDreamLease` 在 owner 非空时永远返回 1，所以「旧进程还没死透但 LLM 卡住 6 h」→ 心跳续命到 `HEARTBEAT_MAX_MS` → 停表 → 再等 30 min 过期 → 才被 recover。最坏 6.5 h 才收尾，这是有意的上限取舍。

### 3.5 `dreamplan:<sid>` 快照

写入点只有一处（`dream.ts:412`），删除点两处（`db.ts:592` finish、`db.ts:604` release）。结构就是 `DreamRound[]` 的 JSON：

```ts
// dream.ts:79-84
export interface DreamRound {
  kind: 'atomic' | 'topic' | 'project-summary'
  groups: DreamGroup[]
  /** 仅 project-summary 轮：本窗口涉及的项目名清单（AI 逐个调 memory_project 复查）。 */
  projects?: string[]
}
// dream.ts:73-76
export interface DreamGroup {
  name: string // project 名；'' = 无项目标签
  rows: MemoryRow[]
}
```

真实快照（只读副本，`dream_meta` 里唯一一条 text 记录，**58284 字符 / 74847 字节**）：

```json
[
  { "kind": "atomic", "groups": [
      { "name": "aaaagent",    "rows": [ /* 1 条 */ ] },
      { "name": "dafeiyu",     "rows": [ /* 2 条 */ ] },
      { "name": "dsh-live2d",  "rows": [ /* 76 条 */ ] },
      { "name": "",            "rows": [ /* 3 条 */ ] } ] },
  { "kind": "topic",         "groups": [ { "name": "dsh-live2d", "rows": [ /* 4 条 */ ] } ] },
  { "kind": "project-summary", "groups": [], "projects": ["aaaagent","dafeiyu","dsh-live2d","全局"] }
]
```

单条 row 的字段（快照是全字段快照，含正文）：

```
id,level,title,content,importance,keywords,status,corrected,project,subcategory,goal,
source_session,hit_count,created_at,updated_at,last_accessed_at
```

**为什么要快照**（`dream.ts:409-411`）：

```ts
  // 轮次计划快照（#69）：group_idx 是纯位置下标，advance 每轮重算 collectDreamRounds
  // 会让「整理中新建的记忆」改变 rounds 长度/顺序——索引漂移 = 重复 topic、跳过 atomic。
  // 快照后每条目标条目恰好被访问一次；整理中新建的记忆留给下一次 dream。
```

用大白话说：`group_idx` 是数组下标，而 dream 过程本身在**增删记忆**（归档、拆分、合并），重算 `collectDreamRounds` 会让同一个下标指向另一组——第 2 轮可能被跳过、第 1 轮可能被重做。快照把「这次要整理什么」钉死，代价是快照里是**旧正文**（模型看到的是发车瞬间的内容），且快照体积随窗口记忆量线性增长（上例 58 KB；一个 500 条记忆的窗口会很可观，全部塞进 `dream_meta` 单行）。

### 3.6 `dream_meta` 的读写点

| key | 值类型（实际） | 写入 | 读取 | 删除 |
|---|---|---|---|---|
| `dreamplan:<sid>` | TEXT（JSON） | `dream.ts:412` `setDreamMeta` | `dream.ts:455` `getDreamMeta`（`typeof === 'string'` 守卫，`db.ts:643-646`） | `finishDream`（`db.ts:592`）、`releaseDream`（`db.ts:604`） |
| `dreamfail_t:<sid>` | INTEGER（=整理范围 T） | `db.ts:624` | `db.ts:617` 比对 T 是否变化 | `clearDreamFailure`（`db.ts:633`） |
| `dreamfail_c:<sid>` | INTEGER（连续失败次数） | `db.ts:627` | `db.ts:618` | `clearDreamFailure`（`db.ts:634`） |
| `last_check` | INTEGER（毫秒时间戳） | `db.ts:760` 首次插 0；`db.ts:764` 抢门时写 now | 同一条 UPDATE 的 WHERE | 从不删 |

DDL 写的是 `value INTEGER`（`db.ts:267`），但 `dreamplan` 存的是 JSON 文本：SQLite 是动态类型，列亲和性 INTEGER 只对能转数字的值生效，字符串照存 TEXT。`getDreamMeta` 用 `typeof r?.value === 'string'` 来区分——**如果某条 JSON 恰好是纯数字字符串（不可能，`[` 开头）或被 SQLite 转成数字，读回就是 `undefined`**。这是个靠「JSON 一定以 `[` 开头」兜住的隐式约定。

失败计数的「同 T 累加」语义（`db.ts:616-629`）：

```ts
    const count = prevT !== undefined && prevT.value === T && prevC !== undefined && typeof prevC.value === 'number' && prevC.value >= 1
      ? prevC.value + 1
      : 1
```

T 变了（窗口有了新活动 → 新一轮整理范围不同）自动从 1 重计；`finishDream` 里 `clearDreamFailure` 清零。所以「连续失败 3 次」的准确语义是「**同一整理范围 T 下**连续失败 3 次」。

---

## 4. 三轮的切分与排序

### 4.1 取数逻辑全貌

```ts
// dream.ts:122-154
export function collectDreamRounds(
  db: ReturnType<typeof getDb>,
  sessionId: string,
  workspace: string,
  dir = '.dsh-meow',
  rulesReviewDays: number = DEFAULT_RULES_REVIEW_DAYS,
): DreamRound[] {
  const seen = new Set([...readSeen(workspace, sessionId, dir), ...readWritten(workspace, sessionId, dir)])
  const atomic: MemoryRow[] = []
  const topic: MemoryRow[] = []
  for (const level of ['project', 'fact', 'lesson', 'rules', 'soul', 'user'] as const) {
    for (const r of db.list(level)) {
      if (!(r.source_session === sessionId || seen.has(r.id))) continue
      if (level === 'rules' && rulesReviewDays > 0 && Date.now() - r.updated_at > rulesReviewDays * 86_400_000) continue
      atomic.push(r)
    }
  }
  for (const r of db.list('topic')) {
    if (r.source_session === sessionId || seen.has(r.id)) topic.push(r)
  }
  const rounds: DreamRound[] = []
  if (atomic.length > 0) rounds.push({ kind: 'atomic', groups: groupByProject(atomic) })
  rounds.push({ kind: 'topic', groups: groupByProject(topic) })
  const projects = new Set<string>()
  for (const r of [...atomic, ...topic]) for (const p of projectList(r.project)) projects.add(p)
  if (projects.size > 0) rounds.push({ kind: 'project-summary', groups: [], projects: [...projects].sort() })
  return rounds
}
```

### 4.2 `seen` 的具体来源

`readSeen`（`inject.ts:114`）= `injected ∪ searched ∪ accessed`，`readWritten`（`inject.ts:153`）= `written`（上限 20）。四类语义：

| 集合 | 谁写 | 含义 |
|---|---|---|
| `injected` | `markInjected` | 首轮快照注入过的 |
| `searched` | `markSearched` | `memory_search` 命中过的 |
| `accessed` | `markAccessed` | `memory_read` 单条读过的（注释：只服务 dream 扫尾范围，不参与命中去重） |
| `written` | `markWritten` | 本窗口**写**过的（v0.23.0 补的漏记口子：`memory_project` 全景不标记，看完再 update 会没有任何旧痕迹） |

`memory_project` 全景**刻意不标记**（`inject.ts` 注释），第三轮项目总结专门复查它。

### 4.3 两个判定关系

| 位置 | 表达式 | 语义 |
|---|---|---|
| 原子层 `dream.ts:137` | `r.source_session === sessionId \|\| seen.has(r.id)` | 本窗口**建立**的 ∪ 本窗口**提取/读过/写过**的 |
| topic 层 `dream.ts:143` | 同上（无 rules 过滤） | 同上 |
| 第三轮 `dream.ts:151` | `for (const p of projectList(r.project))` | 候选条目的项目并集（`projectList` 滤掉全局标记与空） |

rules 的特殊过滤（`dream.ts:138`）：

```ts
      if (level === 'rules' && rulesReviewDays > 0 && Date.now() - r.updated_at > rulesReviewDays * 86_400_000) continue
```

注释给了理由（`dream.ts:118-121`）：**每轮重审稳定准则 = 低价值劳动 + 诱发无意义 update**；全局高 importance 的 rules 每会话首轮都在注入，真有矛盾会当场被 update、`updated_at` 刷新后自动回到审查队列。注意这个过滤**只作用于原子轮的 rules**，topic 轮不过滤。

### 4.4 `groupByProject` 的键与排序

```ts
// dream.ts:92-110
function groupByProject(rows: MemoryRow[]): DreamGroup[] {
  const byProject = new Map<string, MemoryRow[]>()
  for (const r of rows) {
    const list = projectList(r.project)
    const key = list.length > 0 ? list[0] : ''
    ...
  for (const list of byProject.values()) {
    list.sort((a, b) => {
      const l = LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]
      if (l !== 0) return l
      return a.created_at - b.created_at
    })
  }
  return [...byProject.entries()]
    .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
    .map(([name, rows]) => ({ name, rows }))
}
```

| 维度 | 规则 | 行号 |
|---|---|---|
| 组键 | `projectList(r.project)[0]`；空列表 → `''`（无项目段） | `dream.ts:95-96` |
| 组内排序 | `LEVEL_ORDER`（project 0 / topic 1 / fact 2 / lesson 3 / rules 4 / soul 5 / user 6）→ 再 `created_at` 升序 | `dream.ts:71`、`101-105` |
| 组间排序 | 空名 `''` **永远最后**，其余 `localeCompare` | `dream.ts:108` |

`localeCompare` 在中文环境按拼音排，因此组顺序在不同 ICU/区域设置下可能不同——它只影响可读性，不影响正确性（快照保证不再重排）。

### 4.5 真实库样本（只读副本）

窗口 `session-2dc4c379-…`，采样 2026-11-18 21:26 (+08)：

**sessions 文件**（`D:\document\DSH Live2D\.dsh-meow\sessions\session-2dc4c379-….json`）：

| 集合 | 条数 |
|---|---|
| `injected` | 2 |
| `searched` | 16 |
| `accessed` | 46 |
| `written` | 20 |
| `projectsQueried` | 5 |

**复算 collectDreamRounds（当前库状态）**：

| 轮 | 组（组键:条数） | 合计 |
|---|---|---|
| atomic | `大肥鱼:3` · `dafeiyu:4` · `dsh-live2d:77` · `'':5` | 89 |
| topic | `dafeiyu-desk:1` · `dsh-live2d:6` | 7 |
| project-summary | `dafeiyu` · `dafeiyu-desk` · `dsh-live2d` · `全局` · `大肥鱼` | 5 个项目名 |

其中 atomic 的 89 条里 **75 条来自 `source_session`、14 条来自 `seen`**；topic 7 条里 2 条 own、5 条 seen——这组数字直接说明「dream 范围远大于本窗口写入范围」。

**本轮真实快照（21:10:40 写入，早于上面的复算）**：atomic 82 条（`aaaagent:1` · `dafeiyu:2` · `dsh-live2d:76` · `'':3`）、topic 4 条（`dsh-live2d:4`）、projects 4 个（`aaaagent` · `dafeiyu` · `dsh-live2d` · `全局`）。两次差异来自采样期间窗口又有新写入 + 组名解析差异（见 §9-7）。

**全库层行数**：`project=173` · `topic=28` · `fact=37` · `lesson=320` · `rules=16` · `soul=0` · `user=10`。`rules=16` 里**只有 3 条**落在本窗口范围（`0mw99vti0`、`0mwl2aj6m`、`0mwl2aloq`），其余 13 条 `inScope=false`——rules 池主要靠首轮注入覆盖，不靠 dream 清单，与 `dream.ts:118-121` 的设计一致。

`dream_log` 历史（证明 stamped 计数语义）：

| id | run_at (UTC) | summary | changes |
|---|---|---|---|
| 10 | 2026-11-16T12:42:06Z | `window dream done: cbf7f567 groups=1 stamped=2 T=2026-11-16T09:27:39.194Z` | `{"stamped":2,"groups":1}` |
| 9 | 2026-11-12T16:55:07Z | `window dream done: e09dc299 groups=3 stamped=24 T=…` | `{}` ← #108 修前的空对象 |
| 8 | 2026-11-11T22:08:51Z | `… groups=3 stamped=10 …` | `{}` |
| 7 | 2026-11-11T04:21:55Z | `… groups=3 stamped=35 …` | `{}` |
| 6 | 2026-11-10T13:34:53Z | `… groups=3 stamped=77 …` | `{}` |
| 5 | 2026-11-09T16:22:38Z | `… groups=3 stamped=16 …` | `{}` |

`stamped` 是 `stampDream` 的 `.changes` 累加（`db.ts:796-802`），即「实际被 UPDATE 命中的条目数」，不等于清单条数（`WHERE id=?` 只命中 `source_session` 本窗口的条目，见 §9-5）。

---

## 5. 消息文本

### 5.1 `buildDreamMessage` 逐字结构

```ts
// dream.ts:175-216
export function buildDreamMessage(
  db: ReturnType<typeof getDb>,
  sessionId: string,
  T: number,
  rounds: DreamRound[],
  idx: number,
): ReturnType<typeof createUserMessage> {
  const round = rounds[idx]
  const lbl = (key: string, params?: Record<string, string>): string => fillTemplate(keyedValue('labels', key), params)
  const groupMarker = `[meow-dream-group ${idx + 1}/${rounds.length} ${lbl(`dream.round.${round.kind}`)}]`
  const lines: string[] = [
    `${DREAM_MARKER} ${lbl('dream.title')}`,
    '',
    ...resolveSlotText('dream-header', {
      timestamp: formatTime(T),
      idx: String(idx + 1),
      total: String(rounds.length),
      roundKind: lbl(`dream.round.${round.kind}`),
    }).split('\n'),
    '',
  ]
  if (round.kind === 'project-summary') {
    lines.push(...resolveSlotText('dream-project-summary', { projects: (round.projects ?? []).join('、'), groupMarker }).split('\n'))
  } else {
    const kwLabel = lbl('dream.row.keywordsLabel')
    const noneLabel = lbl('dream.row.none')
    const groupsText = round.groups
      .map((g) => {
        const name = g.name === '' ? lbl('dream.groupUnlabeled') : g.name
        return `${lbl('dream.groupHeader', { name })}\n${g.rows.map((r) => formatRow(r, kwLabel, noneLabel)).join('\n')}`
      })
      .join('\n\n')
    const listBlock = round.groups.length === 0 ? `\n${lbl('dream.topic.empty')}` : `\n\n${groupsText}`
    lines.push(...resolveSlotText(round.kind === 'topic' ? 'dream-topic' : 'dream-atomic', { list: listBlock, groupMarker }).split('\n'))
  }
  return createUserMessage({ content: [{ type: 'text', text: lines.join('\n') }], source: PLUGIN_SOURCE })
}
```

**槽位顺序（逐字）**：

| 行 | 内容 | 来源 |
|---|---|---|
| 1 | `[meow-memory-dream] 记忆整理任务（dream）` | `DREAM_MARKER`（`dream.ts:53`）+ `labels.md: dream.title` |
| 2 | 空行 | `dream.ts:190` |
| 3-10 | `本窗口记忆封存时间戳：{timestamp}` … `第 {idx}/{total} 组 - {roundKind}` | `dream-header.md`（9 行） |
| 11 | 空行 | `dream.ts:197` |
| 12+ | 轮次正文（原子/topic/项目总结） | `dream-atomic.md` / `dream-topic.md` / `dream-project-summary.md` |

**groupMarker 格式**（`dream.ts:187`）：

```
[meow-dream-group 1/3 原子记忆条目]
[meow-dream-group 2/3 topic记忆条目]
[meow-dream-group 3/3 项目总结]
```

`idx + 1 / rounds.length` + `dream.round.<kind>` 的本地化名。它的用途写在 `dream.ts:184-186`：AI 的本组终稿回复第一行必须原样携带它，客户端按它切折叠条段；此前第 2/3 组走 steer 不渲染，产出被埋没在过渡话里（#95）。

### 5.2 `formatRow`

```ts
// dream.ts:158-169
function formatRow(r: MemoryRow, kwLabel: string, noneLabel: string): string {
  const head = r.content.replace(/\s+/g, ' ').trim()
  const meta = [r.level]
  if (r.level === 'project' && r.subcategory) meta.push(r.subcategory)
  if (r.title) meta.push(`《${r.title}》`)
  if (r.status !== 'active') meta.push(r.status)
  meta.push(`${r.id} ${formatTime(r.updated_at)}`) // 完整 id + 绝对时间戳（最后更新时间）
  const kw = (r.keywords ?? []).filter((k) => typeof k === 'string' && k.length > 0)
  const kwLine = kw.length > 0 ? kw.join(', ') : noneLabel
  return `- [${meta.join(' ')}] ${head}\n  ${kwLabel} ${kwLine}`
}
```

产出的每一行长这样：

```
- [lesson 0mwl2aj6m-db21427457ca453baf23b6685a 2026-11-18 05:12] 正文压成一个空格…
  关键词: dream, 租约, 心跳
```

元数据顺序：`level` → (`project` 才是) `subcategory` → `《title》` → (`status !== 'active'` 才写) `status` → `id` → `formatTime(updated_at)`。`formatTime`（`dream.ts:87`）是 `toISOString().slice(0,16).replace('T',' ')`，即 **UTC 分钟级**，不带时区后缀——`dream-header.md` 特意交代「所有时间戳都是最后更新时间，看绝对值判断新旧」。

### 5.3 空组文案

两种「空」要区分：

| 情形 | `round.groups.length` | `listBlock` | 实际渲染 |
|---|---|---|---|
| topic 轮无目标（默认触发） | 0 | `` `\n${lbl('dream.topic.empty')}` `` | `【本组记忆】：（本组暂无已建立的 topic 记忆——回顾对话历史，如有新 topic 请按下方指导 2 创建）` |
| 有组 | >0 | `` `\n\n${groupsText}` `` | 组头 + 行，组间空行 |

`dream-atomic.md` 从不出现空组（atomic 轮只在 `atomic.length > 0` 时才 push，`dream.ts:146`），所以「空轮文案」实质只服务 topic 轮——这正是 `dream.ts:147` 注释「topic 轮默认触发（空轮也让 AI 回顾建新 topic）」的下游表现。

### 5.4 `SLOT_PARAMS`：三种轮次各传哪些参数

```ts
// prompt-loader.ts:74-80
export const SLOT_PARAMS: Partial<Record<SlotName, readonly string[]>> = {
  reflect: ['projectList'],
  'dream-header': ['timestamp', 'idx', 'total', 'roundKind'],
  'dream-topic': ['list'],
  'dream-project-summary': ['projects'],
  'welcome-guide': ['homePath'],
}
```

| 槽位 | 必需占位符（校验） | 实际传入（`buildDreamMessage`） | 未校验但模板里用到的 |
|---|---|---|---|
| `dream-header` | `timestamp` `idx` `total` `roundKind` | 四个都传（`dream.ts:191-196`） | — |
| `dream-atomic` | **无**（不在表里） | `{ list, groupMarker }`（`dream.ts:213`） | `{list}`、`{groupMarker}` |
| `dream-topic` | `list` | `{ list, groupMarker }`（同上） | `{groupMarker}` |
| `dream-project-summary` | `projects` | `{ projects, groupMarker }`（`dream.ts:201`） | `{groupMarker}` |

这个不对称是一处真实隐患：`dream-atomic` 不在 `SLOT_PARAMS` 里，所以模板里漏写/写错 `{list}` 不会被 `resolveSlotText` 挡下（`prompt-loader.ts:132-135` 只校验表里列出的键），而 `dream-topic` 同样正文却会被校验。`{groupMarker}` 三个槽位全部未校验。

`resolveSlotText` 的校验与填充（`prompt-loader.ts:131-137`）：

```ts
export function resolveSlotText(slot: SlotName, params: Readonly<Record<string, string>> = {}, lang: string = getPromptLang()): string {
  const required = SLOT_PARAMS[slot] ?? []
  for (const p of required) {
    if (!(p in params)) throw new Error(`[meow-memory] 槽位 ${slot} 缺少必需占位符 {${p}}`)
  }
  return fillTemplate(readSlotFile(slot, lang), params)
}
```

槽位文本来源三级回退（`prompt-loader.ts:82-99`）：实例覆盖层 `homedir/.dsh-meow/prompts/<lang>/` → 内置 `<lang>` → 内置 zh。读入后 `replace(/\s+$/,'')` 去尾空白、`replace(/\\_/g,'_')` 反转义（md 里写 `memory\_project`，模型看到裸工具名）。

### 5.5 一条完整的第 1 组消息（按上述规则拼接的复原样本）

> 这是按 `buildDreamMessage` 的拼接顺序 + `zh` 槽位文件复原的骨架（正文行内容用省略号压缩，其余逐字）。原库中该消息未保存（消息只存在于会话日志）。

```
[meow-memory-dream] 记忆整理任务（dream）

本窗口记忆封存时间戳：2026-11-18 06:11
如果其他窗口在此时间戳之后有新进展，你是不知道的。所以如果遇到记忆和你所知的上下文冲突，你需要根据时间戳来判断，是那条记忆错了，还是你信息落后了，来考虑要不要修改它。

时间戳规则：
所有展示给你的时间戳，都是那条记忆的**最后更新**时间戳。
因为你现在看到的是很长时间的完整上下文，所以"几小时前"这种相对时间戳其实一直在变，不值得参考。此时你需要看的是绝对时间戳来判断记忆信息的新旧。


第 1/3 组 - 原子记忆条目

【本组记忆】：

【project：dsh-live2d】
- [project 结构 0mwl2aj6m-db21427457ca453baf23b6685a 2026-11-18 05:12] 正文…
  关键词: dream, 租约, 心跳
- [lesson …] … 
  关键词: …

【project：dafeiyu】
- [fact …] …
  关键词: …
（…以此类推，约 82 行条目）

## 如何判断该更新——逐条核查上面的清单，你现在觉得：
1. 有没有当时记录错误或片面、过时、信息需要更新…
…
14. 【归档豁免】…

说明：
重要：务必逐条检查，把过时记忆、误导你的记忆归档，或者修改——两者优先选择归档。
…
完成后直接回复，回复的第一行必须原样包含组标记 [meow-dream-group 1/3 原子记忆条目]（逐字复制…）
```

注意两处细节：①`第 {idx}/{total} 组 - {roundKind}` 前面是 `dream-header.md` 的两个空行（文件内 `:7-8` 是空行），加上 `dream.ts:197` 的空行，所以正文前实际有 3 个空行；②空组路径下 `【本组记忆】：` 与提示语之间只有 1 个换行，不是 2 个。

---

## 6. 失败矩阵

分组原则：**封存（finish，写 `last_dream_time`）** vs **释放（release，保留待整理）** vs **什么都不做**。

| # | 触发条件 | 代码入口 | 租约处理 | 失败计数 | 广播 | 下次何时重试 |
|---|---|---|---|---|---|---|
| F1 | 消息打包后 `followup`/`steer` 抛错或都不可用 | `startWindowDream` `dream.ts:415-419` | `releaseDream`（清 5 列，删快照） | 不变 | `dreaming` 已发，无 `active` 补偿 | 下个 sweep：租约空 + `windowNeedsDream` 仍真 → 立刻再试 |
| F2 | dream 轮 `turn/end` reason=error（非环境性） | `index.ts:1700-1708` | `releaseDream` | 不变（**这一支不计数**） | 无 | 下个 sweep |
| F3 | dream 轮 `turn/end` reason=error 且走 `turn/end` 兜底（首步前失败） | `index.ts:1410` → `handleMemoryTurnFailure` | `releaseDream` 或 `finishDream` | +1；到 3 → 封存 | `active` | 下个 sweep（`fails<3`） |
| F4 | `TRANSPORT`（断网/睡眠唤醒补发） | `index.ts:1403-1408` | `releaseDream` | **不计数** | `active` | 下个 sweep |
| F5 | `CONTEXT_WINDOW_EXCEEDED` 或 message 匹配 context window | 同上 | `releaseDream` | **不计数** | `active` | 下个 sweep（但同一长会话会必然复现，日志建议换模型/手动 /dream） |
| F6 | 用户 aborted / interrupted | `index.ts:1695-1698` → `abortDream` | `finishDream`（**封存**） | 清零 | `dreamed` | 不重试（等窗口有新活动） |
| F7 | 进程崩溃/热重载，心跳消失，租约过期（`progress_at` 超 30 min） | sweep `dream.ts:996-1001` 或 `advanceDream` `dream.ts:442` | `progress>0` 组 → `finishDream`；`group_idx=0` → 计数后 `releaseDream` | 零进展才 +1 | `dreamed`（封存）或 `active`（释放） | 释放后下个 sweep；封存后等新活动 |
| F8 | 同上但连续失败达 3 次（同 T） | `dream.ts:642-651` | `finishDream`（封存止损）+ warn | 不清零（`finishDream` 会清） | `dreamed` | 不自动重试 |
| F9 | 「裸轮」error：claim 后未及落盘就装配崩溃（本 turn 零 user/message） | `index.ts:1387-1412`（`nakedTurn`） | 同 F3/F4 | 同 F3/F4 | `active` | 同上 |
| F10 | `resumeAndDream`：`resolveAgent` 返回 `{error}` | `dream.ts:916` throw → catch | 无租约（还没 claim） | 不变 | 无 | 下个 sweep；只有 message 含 `not found` 才 6h 退避 |
| F11 | `resumeAndDream`：`resume` 抛 `session not found`（跨实例/已删会话） | `dream.ts:960` `markResumeFailed` | 无 | 不变 | 无 | **6h 后**（`RESUME_BACKOFF_MS`，进程级 Map，重启清零） |
| F12 | `resumeAndDream`：resolveAgent 返回形状不认识 | `dream.ts:908-915` | 无 | 不变 | 无 | 下个 sweep（**不进任何缓存表**，只记一次日志） |
| F13 | `resumeAndDream`：恢复出的 agent 无可用 header（实测=子代理） | `dream.ts:938-943` | 无 | 不变 | 无 | 不重试（`autoDreamSkipWindows`，进程级，重启清零） |
| F14 | `resumeAndDream`：`isSubagentAgent` 为真 | `dream.ts:945-949` | 无 | 不变 | 无 | 同上 |
| F15 | `dreamSweepOnce` 里发现 agent 是子代理 | `dream.ts:1024-1030` | 无 | 不变 | 无 | 同上（缓存后循环顶部直接跳过，不再打 check 日志） |
| F16 | `startWindowDream` 无可整理内容 | `dream.ts:398-404` | `finishDream(sid, Date.now())` | 清零 | `dreamed` | 不重试（`last_dream_time >= last_event_time`） |
| F17 | CAS 推进失败（别的实例已推进/租约过期） | `dream.ts:462` | 不动 | 不变 | 无 | 别的实例继续；本实例静默 |
| F18 | 第 0 组 steer 成功但模型没回复就结束（模型空答） | 无显式分支 | 租约留在 group_idx=0 | 不变 | 无 | 30 min 后按 F7 零进展处理 |
| F19 | `finalizeDream` 内 `stampDream`/`finishDream` 抛错 | `dream.ts:489-491` catch | **可能残留**（事务性无保证） | 不变 | 无（`dreamed` 未发） | 30 min 后按 F7 过期处理 |
| F20 | 系统挂起后唤醒（tick gap 超 1.5×周期+60s） | `dream.ts:1102-1104` | 不动 | 不变 | 无 | 5 min 后（`arm(deferred ? 5 : …)`） |

补充说明三条：

1. **F2 与 F3 的差别是「谁先看到 error」**。`agent/turn-stopping` 只在某个 step 成功完成后发射（`index.ts:1377-1386` 注释），所以首步之前失败的 dream 轮永远走不到 `turnStoppingCore` 的 dream 分支，只能靠 `turn/end` 事件的兜底。兜底路径要求 `pluginTurn || nakedTurn` 且 `memory.db` 存在（`index.ts:1390`）。
2. **F4/F5 是「不烧预算」的显式豁免**（#106/#110）：环境性失败重试必然复现或与语义无关，所以 `releaseDream` 且不 `recordDreamFailure`。
3. **`releaseDream` 不写 `last_dream_time`** 是整个失败设计的支点（`db.ts:595-599`）：失败窗口保持「待整理」，下个周期 `windowNeedsDream` 仍为真；若误用 `abortDream` 封存，一次断网就会吞掉所有窗口的 dream 且永不重试。

---

## 7. reflect 侧

### 7.1 `scanTurn`：本 turn 有没有工具调用

```ts
// reflect.ts:20-33
export function scanTurn(events: readonly unknown[]): {
  sawToolCall: boolean
  lastToolName?: string
  sawReflect: boolean
  turnText: string
} {
  let startIdx = 0
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i] as { type?: string }
    if (e?.type === 'turn/start') {
      startIdx = i
      break
    }
  }
```

只有最后一个 `turn/start` 之后的事件参与判定（找不到 `turn/start` 时 `startIdx=0`，即**整段事件流**——会话恢复/老宿主形状可能踩到）。

三类事件的处理：

| 事件 | 处理 | 行号 |
|---|---|---|
| `user/message` 且 `isMeowSource(src) && msgText.includes(REFLECT_MARKER)` | `sawReflect = true`，**不收集正文** | `reflect.ts:53-54` |
| `user/message` 其它 | 把 text block 收进 `texts` | `reflect.ts:56` |
| `assistant/message` 的 `tool-call` | `sawToolCall = true; lastToolName = block.name` | `reflect.ts:60-62` |
| `assistant/message` 的 `text` | 收进 `texts` | `reflect.ts:63-65` |
| `tool/ptc-dispatch` | `sawToolCall = true; lastToolName = data.name`（#85 PTC 顶层恒为 run_code，真实工具名只在子调用落定事件里） | `reflect.ts:67-77` |

返回值（`reflect.ts:79`）：

```ts
  return { sawToolCall, lastToolName, sawReflect, turnText: texts.join('\n').slice(-2000) }
```

### 7.2 `consecutiveToolSteps`：从事件数组倒推连续步数

```ts
// reflect.ts:91-121
export function consecutiveToolSteps(events: readonly unknown[]): number {
  ...（同样定位最后一个 turn/start）
  let best = 0
  let cur = 0
  for (let i = startIdx; i < events.length; i++) {
    ...
    if (e?.type === 'tool/ptc-dispatch') {
      if (typeof e.data?.name === 'string' && e.data.name.startsWith('memory_')) cur = 0
      continue
    }
    if (e?.type !== 'assistant/message') continue
    for (const b of e.data?.message?.content ?? []) {
      if (b.type !== 'tool-call' || typeof b.name !== 'string') continue
      if (b.name.startsWith('memory_')) cur = 0
      else {
        cur++
        if (cur > best) best = cur
      }
    }
  }
  return best
}
```

| 规则 | 实现 | 为什么 |
|---|---|---|
| 每个 `tool-call` 计 1 step | `cur++`（同一 `assistant/message` 内的并行调用逐个计） | 一个 step 可能并发多工具 |
| `memory_*` 把 `cur` 归零 | `if (b.name.startsWith('memory_')) cur = 0` | 已经主动记忆过，不需要再反思（注释 `reflect.ts:85-86`） |
| PTC 子调用**不计 step** | `tool/ptc-dispatch` 分支只做 `memory_` 归零，然后 `continue` | 一个 `run_code` 可能派发几十个子调用，全算会瞬间打满阈值（`reflect.ts:87-89`） |
| 取最大段长 | `best = max(best, cur)` | 「连续」指任意一段，不要求发生在末尾 |

返回的是**本 turn 内最长连续非 memory 工具段**，上游拿它和 `resolved.reflectTurns`（默认 7）比较（`index.ts:1735`）。

### 7.3 turnText：截 2000 却没用上

```ts
  return { sawToolCall, lastToolName, sawReflect, turnText: texts.join('\n').slice(-2000) }
```

`slice(-2000)` 取的是**尾部 2000 字符**（最近的输出），不是前 2000。然后：

```ts
// reflect.ts:123-129
export function buildReflectMessage(workspace: string, turnText: string, dir = '.dsh-meow'): ReturnType<typeof createUserMessage> {
  const db = getDb(workspace, dir)
  // 文案外置（v0.19.0）：prompts/zh/reflect.md，{projectList} 占位符填充；改文件下一次反思即生效。
  const prompt = resolveSlotText('reflect', { projectList: projectNamesText(db.listProjectNames()) })
  const text = `${REFLECT_MARKER} ${prompt}`
  return createUserMessage({ content: [{ type: 'text', text }], source: PLUGIN_SOURCE })
}
```

`turnText` 参数**从头到尾没有被使用**——函数体里只用了 `workspace` / `dir`。上游还在认真算它并传进来（`index.ts:1726` 解构、`index.ts:1736` 传入），属于典型的历史残留：v0.19.0 把文案外置到 `reflect.md` 后，正文改为「请回顾你的聊天历史」的通用指令，工具输出摘要这个变量就废了。`reflect.ts:79` 的 `slice(-2000)` 因此是纯浪费（每次 turn-stopping 都 join 一遍全部文本再切尾）。

### 7.4 `buildReflectMessage` 逐字模板

```
[meow-memory-reflect] 记忆反思任务
请回顾你的聊天历史。

【一】从上次【记忆反思任务】，到现在，中间这么多轮次里，有值得跨会话记住的新记忆吗？使用memory_remember添加新记忆条目。
1. 当前记忆库中已有的 project：{projectList}。你认为是否有新的 project 需要添加？ → 请添加新 project 的记忆。
2. 是否存在被用户纠正？被用户表扬？是否踩了什么坑，最后又是如何解决的？你要将这些存入 lesson 记忆。
- 犯的错误要记，自己的优秀表现也要记，踩的坑要记，最后如何聪明的解决了问题也要记。
- 如果是用户纠正的内容，需保留 corrected 标记；
3. 如存在以下情况，你可以酌情添加记忆条目：
- 用户是否提出了交流/工作/代码偏好 → 全局偏好记录进user；项目特定偏好进 project。
- 用户是否提出了某些设计原则/行为准则？ → 记录进rules。
- 有没有用户介绍项目设计思路、框架、决策理由时说的话？ → 保留用户原话，记录进正确的层级。
- 有没有重要的事实、结论或决定？

【二】回看上下文中注入的所有记忆，结合你的最新进展，请你判断，是否有需要更新的记忆？
1. 是否有哪条记忆，你现在非常确定它的信息已经过时了（比如由用户亲口否定或改变主意）？ → 你应该及时更新它的内容，不要放着不管。
2. 你是否发现有哪条记忆信息是错的，甚至误导了你？ → 更新为正确信息，或者标 archived（视为 delete）；
3. 是否有哪些todo或topic已被完成？ → 标 stale（视为 done）；
4. 你是否发现有那条记忆注入时机非常不合理，和当前任务一点关系也没有？→ 这是因为关键词不准，更新它的关键词；

【三】写记忆时的通用要求
1. 写记忆的规则见系统提示词。你应该把记忆归类在正确的level和标签之下。
2. 强调一下关键词拟定标准:
- 提取 8-13 个关键词供检索
- 反向思考："在用户prompt提及哪些词的时候，你希望这条记忆能被检索到？"
- 非项目名，针对记忆本身的细节。
- 优先提取核心实体、语义中心、专有名词。
3. 如果你认为没有什么重要信息，不需要添加和更新记忆，直接回复"无需记忆"即可，不要调用任何工具。

一轮可调用多个工具，请你尽量在一次输出中完成本任务所有的工具调用。
```

（`{projectList}` 由 `projectNamesText` 填充：`db.listProjectNames().join(' / ')`，空清单用 `labels.md: reflect.noProjects` = `（暂无）`，`reflect.ts:132-134`。）

上游触发链（`index.ts:1713-1753`）按顺序过闸，任一不过即 return：

| 顺序 | 条件 | 行号 |
|---|---|---|
| 1 | 工作区未信任 / 停用 / 本窗口 dream 档 → return（fail-open：读门控抛错则放行） | `1716-1722` |
| 2 | `!resolved.reflect`（配置关闭） | `1723` |
| 3 | 无 workspace | `1725` |
| 4 | `scanTurn().sawReflect` → 清 `reflectQueuedTurn` 并 return | `1727-1730` |
| 5 | 本 turn 已排过（`reflectQueuedTurn.get(sid) === turn`） | `1732` |
| 6 | `!sawToolCall`（纯聊天） | `1733` |
| 7 | `lastToolName.startsWith('memory_')`（已主动记忆） | `1734` |
| 8 | `consecutiveToolSteps < reflectTurns` | `1735` |
| 9 | `sendMemoryTurn` 失败 → warn，本轮不反思，下轮重试 | `1751-1753` |
| 10 | 成功 → `reflectQueuedTurn.set(sid, turn)`，Map 上限 512 | `1741-1749` |

---

## 8. 与宿主的交互面

### 8.1 `followup` / `steer` 的顺序与回退

| 调用点 | 用的方法 | 参数 | 失败回退 |
|---|---|---|---|
| dream 第 0 组（`dream.ts:415`） | `sendMemoryTurn` | `createUserMessage`（PLUGIN_SOURCE） | `releaseDream` + false |
| dream 第 1..n 组（`dream.ts:467`） | `safeSteer` | 同上 | 只记 log（`dream.ts:300`），租约 30 min 过期自愈 |
| reflect（`index.ts:1740`） | `sendMemoryTurn` | 同上 | warn，下轮重试 |

`safeSteer` 的兜底理由（`dream.ts:282-291`）：

```ts
function safeSteer(agent: unknown, msg: unknown, workspace: string, dir: string, tag: string): boolean {
  const steer = (agent as { steer?: (m: unknown) => void } | undefined)?.steer
  if (typeof steer !== 'function') return false
  try {
    steer.call(agent, msg)
    return true
  } catch (error: unknown) {
```

注释：dsh 0.1.5 起 agent 的 inbox 从内存对象改成 session projection，读不到 state 时 `ReactLoopInbox.current()` **直接抛错**；而 dream 的调用点在 `setInterval` 里，未捕获异常 = **整个 dsh 进程退出**。所以「插件绝不能把宿主带崩」是这条 try/catch 的唯一理由。

### 8.2 为什么不 fork

`delegate.ts:28-47` 与 `dream.ts:45-50` 两处注释给出完整的决策链：

| 时期 | 做法 | 弃用原因 |
|---|---|---|
| ≤ v0.23 | `agent.delegate` fork 子代理跑 dream/reflect | fork 出的子代理会话**自己也有 memory 窗口** → dream 子代理 → 进 `windows` 表 → 又被 dream → depth 无限套娃（`dream.ts:874-881` 实证 `8fbc5d59→2f47c15b→63dad87b`） |
| v0.24+ | 永远主窗口执行；换模型不靠 fork，靠 `agent/request` waterfall / `agent/pre-step` select | `delegate.ts:44-46` 注释：v0.24 起反思/梦境永远主窗口执行、fork 链路移除、换模型走 waterfall |

代价：记忆整理会占用主会话的一个 turn（用户能看见折叠条、能中断），换来的是「产出落在主 log、可被折叠 UI 收纳、可被用户停止」。

### 8.3 `setMemoryTurnEnqueuedHook` 的钩子语义

```ts
// dream.ts:326-332
type MemoryTurnEnqueuedHook = (agent: unknown) => void
let memoryTurnEnqueuedHook: MemoryTurnEnqueuedHook | undefined
export function setMemoryTurnEnqueuedHook(fn: MemoryTurnEnqueuedHook | undefined): void {
  memoryTurnEnqueuedHook = fn
}
/** 测试接点（与 setDreamStatesForTest 同款惯例）。 */
export const setMemoryTurnEnqueuedHookForTest = setMemoryTurnEnqueuedHook
```

| 维度 | 语义 |
|---|---|
| 触发时机 | `followup.call(agent, msg)` 成功之后，`return true` 之前（`dream.ts:338-340`） |
| 触发次数 | 每成功入队一次（dream 只在第 0 组触发；后续组走 steer 不触发） |
| 注册条件 | `resolved.delegate.modelSpec !== undefined` 才注册（`index.ts:1800-1806`） |
| 副作用 | `agent.model.select(delegate 路由)` + `rememberOverride(sid, 主模型, delegate)`（`index.ts:1809-1818`） |
| 未注册时 | `memoryTurnEnqueuedHook?.(agent)` 空操作，宿主用主模型跑完整 dream |

模块级单例（不是每 agent 一份），所以**一个进程只能有一套 delegate 配置**——与配置是单例这件事一致。

### 8.4 换模型的三条通路（互斥）

| 宿主能力 | 通路 | 代码 |
|---|---|---|
| 有 `agent.model.select`（≥0.2.2） | turn 入口 hook + `agent/pre-step` 里 select | `index.ts:1806-1861` |
| 无 `agent.model.select`（≤0.2.1.x） | `agent/request` waterfall 改返回值 | `index.ts:1862-1895` |
| 两者都在 | pre-step 承担，waterfall **只透传**（改 route 会整轮失败） | `index.ts:1865-1867` 注释与早退 |

```ts
// index.ts:1862-1867
    ctx.on('agent/request', async (payload: { agent?: { model?: { select?: unknown }; session?: { header?: SessionHeaderLike } } }, next: () => Promise<unknown>) => {
      const config = await next() as ModelRoute
      const agent = payload?.agent
      // #110：0.2.2+ 宿主（有 agent.model.select）禁止 waterfall 改 route——路由由
      // 上方 pre-step select 承担，此处只透传（改了会整轮失败）。
      if (agent === undefined || typeof (agent as { model?: { select?: unknown } }).model?.select === 'function') return config
```

### 8.5 `isSubagentAgent` 的双重判定与三处调用

| 调用点 | 目的 | 命中后行为 |
|---|---|---|
| `dreamTool`（`dream.ts:536`） | `memory_dream` 工具 | 返回 `ok:false` + 说明，**不进 `windows` 表** |
| `dreamCommandDefinition`（`index.ts:599` 用 `header.origin`） | `/dream` 命令 | `{kind:'error'}`，不是把 /dream 发给模型 |
| `resumeAndDream`（`dream.ts:945`）/ `dreamSweepOnce`（`dream.ts:1024`） | 自动 dream | `autoDreamSkipWindows.add` + skip |
| `turnStoppingCore`（`index.ts:1662`） | 一切 turn 收尾 | 直接 return（连 `registerLiveAgent` 都不做） |

`/dream` 命令侧只看 `header.origin`（`dream.ts:599`），与 `isSubagentAgent` 的双重判定不是同一口径——手工命令没有 `agent` 对象可查 `delegationDepth`，是能力差异而非笔误。

---

## 9. ⚠ 疑点

### 9-1 `touchDreamLease` 不判过期：心跳能给僵尸租约续命

`db.ts:690-697` 注释说「只 touch 梦的活跃租约……僵尸 dream 永远不会被心跳续命」，但 SQL 条件是 `dream_owner IS NOT NULL`——**僵尸租约的 owner 同样非空**。

```sql
UPDATE windows SET dream_progress_at = ? WHERE session_id = ? AND dream_owner IS NOT NULL
```

真实后果链：进程 A 的 dream 第 0 组卡住（LLM 无响应但进程活着）→ 心跳每 60s 刷新 `progress_at` → sweep 永远判「未过期」→ 不 recover、不重试 → 直到 `HEARTBEAT_MAX_MS`（6 h）停表后再等 30 min。这与注释宣称的「收尾后 changes=0 自动停表」只对「已 finish/release」成立，对「逻辑已死但进程还在」不成立。修法只需加 `AND dream_progress_at > ?`（now - lease），让心跳与推进用同一过期口径。

### 9-2 抢占与心跳的竞态窗口

`claimDream` 的判据是 `dream_progress_at <= now - leaseMs`；`touchDreamLease` 无判据。两者并发时：时刻 T 心跳读到旧 `progress_at`（已过期）→ 另一实例在 T+ε 用 `claimDream` 抢到并重置 `group_idx=0` → 原实例的心跳在 T+2ε 执行 `touchDreamLease`，**给新租约刷了一次 progress**——无害但会掩盖「新租约刚起步」的时间戳；更糟的形状是两个实例交替心跳，谁都不判过期，两个 turn 在同一窗口上各推一组。`advanceDreamLease` 的 CAS 能挡住重复推进，但挡不住「两个 turn 都在跑模型」的重复烧钱。

### 9-3 `projectList` 只判整串，多值里夹 `全局` 会变成假项目

实证（`.analysis\tmp\live2d-db`，`lesson` 表）：8 条记录的 `project` 是多值字符串 `dsh-live2d,全局`、`dafeiyu,全局`。

```ts
// db.ts:112-115
export function projectList(field: string | null): string[] {
  if (!field || isGlobalProject(field)) return []
  return field.split(',').map((s) => s.trim()).filter((s) => s.length > 0)
}
```

`isGlobalProject(field)` 判的是**整串**，`dsh-live2d,全局` ≠ `全局` → 保留整个值列表 → 逐个值进 `projects` 集合 → 第 3 轮消息里出现 `本组涉及的项目：dafeiyu、dafeiyu-desk、dsh-live2d、全局`（真实快照的 `projects` 同样含 `全局`）。模型随后会对一个叫「全局」的项目调 `memory_project`，拿到空结果，白烧一次工具调用。修法：`split` 之后再逐值 `filter((s) => s && !isGlobalProject(s))`。

### 9-4 `buildReflectMessage` 的 `turnText` 是死参数

`reflect.ts:123` 收下 `turnText`，`reflect.ts:126-127` 完全不用；上游 `index.ts:1726`、`1736` 仍然计算并传入。`scanTurn` 里 `texts.join('\n').slice(-2000)`（`reflect.ts:79`）因此是纯开销——每 turn-stopping 都把本 turn 所有正文拼一遍再切尾。要么把摘要真正注入模板（`reflect.md` 加 `{turnText}` 槽位并登记进 `SLOT_PARAMS`），要么删掉参数与计算。

### 9-5 `stampDream` 只封 `source_session` 条目，seen/written 来的条目不封

```ts
// db.ts:785-792
  idsBySession(sessionId: string): Array<{ level: Level; id: string }> {
    ...
      const rows = this.p(`SELECT id FROM ${level} WHERE source_session = ?`).all(sessionId) as Array<{ id: string }>
```

而整理范围是 `source_session ∪ seen ∪ written`（`dream.ts:132`、`137`）。后果：**跨窗口条目被 dream 读过、改过，但 `updated_at` 不会被 `stampDream` 推进到 T**。`finishDream` 写下的 `last_dream_time` 表示「这窗口整理完了」，可那些被修改的借来条目仍留着旧 `updated_at`——下一次别的窗口 dream 时，它们会因为 `updated_at` 看起来更旧而被重复纳入审查。实证：本窗口 89 条原子记忆里 14 条来自 `seen`，这些条目本次 dream 收尾后不会得到 `updated_at = T`（`dream_log` 的 `stamped=2/10/16/24/35/77` 都远小于清单条数，与此一致）。

### 9-6 `startWindowDream` 空轮分支用 `finishDream(sid, Date.now())`

`dream.ts:400` 在「无任何可整理内容」时写 `last_dream_time = Date.now()`，而正常收尾写的是 `last_dream_time = 收尾时刻`（也是 now）——这一处其实一致。真正的不一致在 **T 的语义**：正常路径 `T = win.last_event_time`（窗口最后发言时刻，封存用），空轮路径根本没有 T。若窗口在本次 sweep 之后又有新发言，`last_dream_time`（now）会**大于** `last_event_time`（更早），`windowNeedsDream` 判「已整理」→ 该发言永远不会被整理，直到用户再有活动把 `last_event_time` 顶到 `last_dream_time` 之后。对「空窗口」无害（本来就没内容），但若空轮判定是因为 rules 全被 `rulesReviewDays` 滤掉这种边界情形，就会静默跳过一轮真实内容。

### 9-7 组名解析：同一份数据在不同时刻算出不同组

同一条记录上，我在 21:26 复算得到 `大肥鱼:3 / dafeiyu:4 / dsh-live2d:77 / '':5`，而 21:10:40 的真实快照是 `aaaagent:1 / dafeiyu:2 / dsh-live2d:76 / '':3`。差异有两类原因：

1. **窗口在 13 分钟内又有写入**（`last_event_time` 从 claim 时的 1794953483522 变成 1795008208865）——`windowIndex`/`seen` 都变了；
2. **同一项目存在多个写法**：`大肥鱼` 与 `dafeiyu`、`dafeiyu-desk` 并存，说明 project 字段没有规范化，同一个项目被拆成 2–3 个组，模型会在多个组里重复看到同一项目。

第 2 类是真实数据质量问题，dream 侧没有任何归一化逻辑（`groupByProject` 直接拿 `projectList()[0]` 当键，`dream.ts:96`）。

### 9-8 `dreamplan` 快照体积无上限

`dream_meta.value` 是 TEXT 列，快照是**全字段 + 全正文**的 JSON（实证 58 KB / 74847 字节，82 条）。窗口记忆越多，快照越大，且它会在第 0 组发出前被 `JSON.stringify` 一次、之后每次 `advanceDream` 被 `JSON.parse` 一次（`dream.ts:457`）。500 条量级的窗口会产生数百 KB 的单行写入 + 每轮解析。更省的做法是只存 `{kind, projects, ids[]}` 并让 `formatRow` 在发消息时再查库（代价是正文可能是新的，与「快照钉死」的初衷冲突——所以这是个取舍，不是 bug，但值得记一笔：当前实现把「范围稳定性」和「内容快照」绑在一起了）。

### 9-9 `SLOT_PARAMS` 漏登记 `dream-atomic`

见 §5.4：`dream-topic` 被校验 `{list}`，`dream-atomic` 不在表里所以不校验；`{groupMarker}` 三个槽位全不校验。模板改错时（比如把 `{list}` 写成 `{lists}`）atomic 轮会**静默**把字面量 `{lists}` 发给模型，而 topic 轮会抛 `[meow-memory] 槽位 dream-topic 缺少必需占位符 {list}`。不对称的校验面 = 一半的模板错误静默、一半报错。

### 9-10 注释与行为不符清单

| 位置 | 注释说 | 实际 |
|---|---|---|
| `db.ts:690-692` | 「僵尸 dream 永远不会被心跳续命」 | 心跳只看 owner 非空，僵尸同样被续（§9-1） |
| `dream.ts:354` | 「touchDreamLease 只 touch 活跃租约」 | 「活跃」= owner 非空，含僵尸 |
| `dream.ts:428` | 「推进按 sessionId + 租约未过期判定，不校验 owner（这是设计）」 | 属实，但与 `claimDream` 的 owner 语义合起来看，多实例可交叉推进 |
| `reflect.ts:123` | 签名收 `turnText` | 函数体从不使用（§9-4） |
| `dream.ts:446-447` | 「零进展释放 ≠ 整理完成：去月亮（active）」 | 成立，但 `advanceDream` 的广播判据是 `last_dream_time !== null`，对「有过历史 dream」的窗口永远判 dreamed（历史 `last_dream_time` 不会因 release 清空） |

最后一条展开：`dream.ts:448-449` 与 `dream.ts:999-1000` 都写

```ts
    const wAfter = db.getWindow(sessionId)
    onDreamState?.(sessionId, wAfter !== undefined && wAfter.last_dream_time !== null ? 'dreamed' : 'active')
```

`releaseDream` **不清** `last_dream_time`（有意设计），所以只要该窗口历史上 dream 成功过，这次「零进展释放」就会被广播成 `dreamed`——月亮图标亮起，而实际上这一轮什么都没整理。真正的判据应该是「本次 recover 是否走了封存分支」（`stamped` 是否发生），用一个返回值就能区分，现在只能靠 `last_dream_time` 猜，而它被历史污染了。

---

## 10. 附：本文的复现命令

全部只读，跑在副本上：

```powershell
# 1) 复制库（绝不打开原库）
$src = 'D:\document\DSH Live2D\.dsh-meow\memory.db'
$dst = 'D:\document\DSH Memory Macro-Regulation System\.analysis\tmp\live2d-db\memory.db'
New-Item -ItemType Directory -Force (Split-Path $dst) | Out-Null
Copy-Item $src $dst -Force

# 2) 看 windows / dream_meta / dream_log / 复算分组
cd 'D:\document\DSH Memory Macro-Regulation System\.analysis\tmp'
node probe-samples.mjs      # windows 行、dream_meta 键、dream_log 末 6 条、复算 atomic/topic 分组
node probe-plan.mjs         # dreamplan 快照结构（rounds/kinds/groups/projects/row 字段）
node probe-global.mjs       # 多值 project 里夹「全局」的条目（§9-3 的证据）
```

三个脚本都只在副本上工作（`new DatabaseSync(path, { readOnly: true })`），没有写入原库，也没有触及 `D:\dsh-home\profiles\desktop\node_modules\meow-memory\` 下任何文件。
