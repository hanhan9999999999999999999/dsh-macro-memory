# 06 · 装配与运行时行为（meow-memory）

> 只读源码深挖。源码根：`D:\document\DSH Memory Macro-Regulation System\.analysis\meow-memory-src\`
> 覆盖文件：`index.ts`(2247 行)、`home-dir.ts`(216)、`trust.ts`(202)、`auth-gate.ts`(188)、`migrate.ts`(146)、`migrate-v0.ts`(378)、`source.ts`(48)、`defaults.ts`(68)，以及 `dream.ts` 中 `/dream` 命令、心跳、调度器相关段落。
> 本文主线：**装配顺序、失败降级、热更新边界**；注入链（首轮快照/命中/重注入）只在与装配耦合处点到。

---

## 0 · 总览：一次 apply 到底装了些什么

| 层 | 装配物 | 生效粒度 |
|---|---|---|
| 配置 | settings 命名空间 + 0.1.7 describe/write 壳 | 字段级热更 / 部分需重载 |
| 环境 | `activeHomeDir()` 模块级状态 + 指针文件 | 进程内即时 |
| 持久面 | `windowIndex` Map、`trusted-workspaces/` 注册表 | apply 期装载 |
| 工具 | `memory_remember/search/read/update/dream` | 注册期定型 |
| 指南 | systemPrompt `meow-memory:guide` 段 | 注册期定型 |
| 事件 | `session/event`、`agent/pre-step`(×2)、`agent/turn-stopping`、`agent/request` | 热路径 |
| 后台 | `scheduleDream` 扫描定时器、dream 租约心跳 | 进程内 |
| 网络 | `/meow-memory/*` 三条路由 | 必需 webServer |
| 命令 | `/dream`、`/meow-trust` | 必需 commands 服务 |

`apply` 本体只有 14 行，真正的装配在 `applyInner`（`index.ts:818`）。

```ts
// index.ts:603-617
/** apply 包装：错误落盘（homedir/.dsh-meow/apply-error.log），排查 fiber 启动失败。 */
export async function apply(ctx: Context, config: unknown): Promise<void> {
  try {
    return await applyInner(ctx, config)
  } catch (e) {
    try {
      const errFile = join(activeHomeDir(), 'apply-error.log')
      mkdirSync(dirname(errFile), { recursive: true })
      appendFileSync(errFile, `[${new Date().toISOString()}] ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`)
    } catch {
      /* 日志失败忽略 */
    }
    throw e
  }
}
```

失败行为一句话：**落盘 + 原样抛出**（fiber 启动失败，插件整块不生效）。所以 `applyInner` 内部所有"可能失败但不必死"的段都自带 `try/catch`——外层 catch 只兜真正致命的错误。

---

## 1 · apply 全流程时序

### 1.1 时序总表

| # | 步骤 | 位置 | 失败行为 |
|---|---|---|---|
| 1 | 合成 settingsBase（CONFIG_DEFAULTS⊕patch⊕presets） | 831 | 抛错 → 整块失败（`homeDirPresets()` 自身已 try 兜底，`index.ts:203-209`） |
| 2 | `ctx.inject(['settings'])` 受理 | 856 | `ctx.inject` 不存在/抛错 → catch → warn + `settings-register-error.log`，降级为 patch 层配置（1081-1092） |
| 2a | write 取证壳（`proto.write`） | 865-890 | 静默跳过 |
| 2b | configEditor entries/edit 取证壳 | 892-933 | 静默跳过 |
| 2c | describe 三层 dump（立即 + 5s 后） | 937-982 | 静默跳过（内部再 catch） |
| 2d | **0.1.7 盲区补丁**（describe 壳 + write 壳） | 999-1059 | 静默跳过 → value 冻结但不崩 |
| 2e | `installSettingsSectionCompat` | 1060-1078 | 0.1.3+ 走 installSection；0.1.2- 走 register；0.1.7 无二者但 `proto.describe` 存在 → **静默 return**；其余 warn（669-673） |
| 2f | `sourceWaitArmed = true` | 1080 | 仅当 inject 已受理才等 |
| 3 | `ctx.inject(['configEditor'])` 二次取证 | 1097-1117 | 0.1.6 无此服务 → 回调不触发，天然跳过 |
| 4 | 全局 `settings.write` 取证壳（`ctx.get` 路径） | 1122-1149 | 静默跳过；`__writeProbe` 幂等 |
| 5 | **有界等待 sourceReady（250ms 上限）** | 1152-1157 | 超时继续，不挂起 |
| 6 | 配置解析：merge → liveReader → resolved → applyLiveConfig | 1158-1165 | `liveConfigReader` 内 try 包裹源读取，读失败按"无 user 层"处理（734-738） |
| 6a | 冷启动竞态告警 | 1166-1168 | warn |
| 7 | 门控定义：`workspaceDisabled` / `memoryReadOff` | 1173-1182 | `memoryReadOff` 内 try → fail-open（1180） |
| 8 | **home 切换**（必须先于 sweep/loadWindowIndex） | 1185 | `switchHomeDir` 自身全 catch → 返回 `failed`，继续用旧目录（205-215） |
| 9 | 启动诊断日志（sourceReady=…） | 1188 | — |
| 10 | `enabled=false` 短路 | 1189-1192 | `return`（**dispose 监听器尚未注册**，见 §11） |
| 11 | `setPromptLang` | 1195 | 无返回，缺省 zh |
| 12 | `applyCount++` + perf | 1196-1197 | perf 内部 swallow |
| 13 | **日志 sweep**（48h + 5MB 轮转） | 1198-1201 | 单文件失败静默跳过（173-199） |
| 14 | **window-index 装载** | 1202 | 文件缺失/损坏 → 跳过；单 workspace 库坏 → 跳过（2185-2211） |
| 15 | **trust 启用 + 播种** | 1209-1213 | 注册表目录建不了 → 门不启用（fail-open，48-56） |
| 16 | v0 会话迁移（fire-and-forget） | 1218-1220 | `.catch` → warn，不致命 |
| 17 | **工具注册** + 门控器 | 1229-1265 | `ctx.tools.register` 抛错 → 冒泡到 apply catch（整块失败） |
| 18 | broadcast + dream 收尾钩子 + `memory_dream` | 1250-1266 | 同上 |
| 19 | **guide section**（systemPrompt） | 1276-1303 | 未就绪 1s×20 重试；注册异常 → warn 并放弃（1296-1300） |
| 20 | **session/event 订阅** | 1313-1436 | 监听器内逐段容错；`touchWindow` 未包 try（1429-1435） |
| 21 | **pre-step 注入**（fail-open 包装） | 1451-1462 | 插件逻辑抛错 → 吞掉放行原始 decision |
| 22 | **turn-stopping**（反思/dream 推进） | 1649-1755 | 同步 try/catch → warn |
| 23 | **模型覆盖**（pre-step select + request waterfall） | 1800-1897 | 能力探测失败 → 不接管 |
| 24 | **dream 调度** | 1903-1906 | 返回 stop 函数，登记进 dispose |
| 25 | **HTTP 三路由** | 1916-2033 | 未就绪 1s×20；单路由注册失败 → warn（1937-1939） |
| 26 | **命令 ×2** | 2040-2069 | 未就绪 1s×20；注册失败 → warn |
| 27 | **dispose 登记** | 2071-2103 | 每项独立 try |

### 1.2 与任务书列表的差异（装配真实次序）

任务书给的顺序是「settings → 取证壳 → 盲区补丁 → sourceReady → …」，实际代码里 **取证壳有四个独立入口**，且 `configEditor` / 全局 `write` 探针排在 `applyInner` 顶层、与 `ctx.inject(['settings'])` **并列**而不是嵌套：

```
applyInner
├─ ① ctx.inject(['settings'], cb)      // 异步回调，内部：write探针 → configEditor探针 → describe dump → 盲区补丁 → compat注册
├─ ② ctx.inject(['configEditor'], cb)  // 二次探针（0.1.7 才有）
├─ ③ ctx.get('settings').write 探针     // 全局兜底（proto 已带 __writeProbe 时跳过）
├─ ④ await Promise.race([sourceReady, 250ms])
└─ ⑤ 解析 → 门控 → home → sweep → index → trust → …
```

`sourceReady` 有两个 `resolve` 触发点，这是冷启动行为的关键：

```ts
// index.ts:1064-1067  —— 旧版 register 路径
setSource: (get: () => unknown): void => {
  settingsGet = get
  markSourceReady?.() // 回填即就绪：唤醒下面的有界等待
},
```

```ts
// index.ts:1029-1035  —— 0.1.7 describe 壳路径
settingsGet = (): unknown => {
  const rows = (svcAny.describe as (...args: unknown[]) => unknown)() as Array<Record<string, unknown>>
  const row = Array.isArray(rows) ? rows.find((r) => r?.ns === SETTINGS_NS) : undefined
  return row?.value
}
markSourceReady?.()
```

0.1.7 路径在**壳装配成功的同一微任务内**就 resolve，因此有界等待几乎不耗时；真正会等满 250ms 的只剩「settings 服务本身缺失/回调不触发」。

### 1.3 事件订阅的次序敏感性

- `session/event`（1313）先于 `pre-step`（1451）注册，但两者在宿主侧是不同平面：前者是日志广播，后者是 agent-loop 决策链。
- `turn-stopping`（1649）注册在 `pre-step` 之后、模型覆盖（1800）之前——但 `turnStoppingCore` 通过闭包引用 `delegateRestore`（1775），而 `delegateRestore` 的 `const` 声明在 1775 行。**这是 TDZ 隐患**：若宿主在 apply 尚未执行到 1775 行时就同步触发 `agent/turn-stopping`，`turnStoppingCore` 内 `delegateRestore.has(...)` 会抛 `Cannot access 'delegateRestore' before initialization`，被 1652 的 catch 吞成一条 warn。实际不会发生（apply 是同步推进的，事件只在后续 tick 到来），但这是唯一一处"注册早于依赖声明"的地方。

---

## 2 · 配置系统

### 2.1 schema 逐字段（`index.ts:211-287`）

| 字段 | 类型/约束 | 默认 | 备注 |
|---|---|---|---|
| `enabled` | `boolean` | `true` | `false` 时注入/反思/工具全停（1189） |
| `projectDir` | `string` | `'.dsh-meow'` | 相对工作区；绝对路径被 user 层校验拒绝（377） |
| `homeDir` | `string`，`required(false)` | 无（`undefined`） | `'default'`/`'dsh-storage'`/`'plugin-root'`/绝对路径/`''` |
| `homeDirPresets` | `dict(string)` | `homeDirPresetsDefault()` | **只读 meta**，不是配置项；见 2.1.1 |
| `hitTopK` | `number` `.min(0).max(10)` | `2` | 0 = 关闭命中注入 |
| `titleMax` | `number` `.min(10).max(200)` | `40` | 导引标题截断 |
| `reflect` | `boolean` | `true` | 自动反思总开关 |
| `reflectTurns` | `number` `.min(1).max(50)` | `7` | 连续工具 step 阈值 |
| `autoMigrate` | `boolean` | `true` | 首次 `PROJECT.md` 迁移 |
| `promptLang` | `string`，`required(false)` | 无 | 缺席=未设置（触发首用引导），运行时兜底 `zh` |
| `dream.enabled` | `boolean` | `true` | |
| `dream.idleMinutes` | `number` `.min(1)` | `180` | |
| `dream.suppressWindows` | `array({start,end:string})` | `[{09:00,12:00},{14:00,18:00}]` | 正则只校验 user 层：`/^\d{1,2}:\d{2}$/`（310） |
| `dream.suppressLeadMinutes` | `number` `.min(0).max(120)` | `15` | |
| `dream.checkMinutes` | `number` `.min(1)` | `15` | 扫描周期 |
| `dream.timeZone` | `string` | `'Asia/Shanghai'` | |
| `dream.rulesReviewDays` | `number` `.min(0)` | `DEFAULT_RULES_REVIEW_DAYS`=2（`defaults.ts:20`） | 0 = 不过滤 |
| `disabledWorkspaces` | `array(string)` | `[]` | cwd 归一精确匹配 |
| `backup.enabled` | `boolean` | `false` | 注册期消费 → 需重载 |
| `delegate.model` | `string`，`required(false)` | 无 | `'provider/model'` 或 `'model'` |

#### 2.1.1 `meta.volatile` 与 `homeDirPresets` 的存在理由

```ts
// index.ts:289-292
// DSH settings requires a volatile root schema. Legacy parsers return a plain
// object; current Hosts provide a get() reference. Config merging and the live
// reader accept both shapes and track replacement values behind the reference.
Object.assign(config.meta, { volatile: true })
```

- `volatile: true` 是**宿主解析契约**：根 schema 标 volatile → 宿主允许"引用被替换"（0.1.3+ 传 `() => scope.get()` 的 getter 引用，0.1.7 传 describe 树），而不是要求配置对象本身不可变。这也是 `readConfigRoot`（395-398）必须双形态的原因。
- 注意：代码注释自己承认 **meta.volatile 在 cordis 中"无实现（死标记）"**（702 行注释）。所以它只对 dsh-settings 生效，不是 cordis 的机制。
- `homeDirPresets` 被塞进 schema（229）纯粹因为 0.1.7 的 base 视图是「宿主按 schema 键投影」——不在 schema 声明的键会被剥掉，而设置页 radio 需要显示三个预设的真实落点。它**不进 `CONFIG_DEFAULTS`**（注释 227-228：否则"恢复默认"会把它当字段写进 user 层），也不被 `resolveConfig` 读取。

### 2.2 `validateConfigUserLayer`（316-392）逐条

| 断言 | 消息 | 行 |
|---|---|---|
| 顶层必须是对象 | `配置必须是对象` | 318 |
| `enabled/projectDir/homeDir/hitTopK/titleMax/reflect/reflectTurns/autoMigrate/promptLang` 类型 | `${k} 必须是布尔/字符串/数字` | 331-339 |
| `dream` 必须是对象 | `dream 必须是对象` | 342 |
| `dream.enabled` bool | `dream.enabled 必须是布尔` | 344 |
| `dream.idleMinutes` 有限数 | `dream.idleMinutes 必须是数字` | 346（345 行的 `reqNum('dream.idleMinutes')` 是死调用，注释自认"顶层校验器只认顶层键"） |
| `suppressLeadMinutes/checkMinutes/rulesReviewDays` | `dream.${k} 必须是数字` | 347-349 |
| `dream.timeZone` string | `dream.timeZone 必须是字符串` | 350 |
| `suppressWindows` 数组 + 每项 `{start,end}` 且匹配 `HH:MM` | `dream.suppressWindows 每项必须是 { start: "HH:MM", end: "HH:MM" }` | 351-359 |
| `delegate` 必须是对象 | `delegate 必须是对象` | 363 |
| `delegate.model` string | `delegate.model 必须是字符串` | 367 |
| `delegate.effort` string | `delegate.effort 必须是字符串` | 369 |
| `projectDir` 非绝对路径 | 见下方 | 377-379 |
| `disabledWorkspaces` 非空字符串数组 | `disabledWorkspaces 每项必须是非空字符串` | 381-386 |
| `backup` 对象 + `enabled` bool | `backup 必须是对象` / `backup.enabled 必须是布尔值` | 387-391 |

`projectDir` 的绝对路径拦截是本文件最有价值的一条防御（373-379）：

```ts
// index.ts:377-379
if (/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(v.projectDir.trim())) {
  throw new Error('projectDir 必须是相对工作区的路径（如 .dsh-meow）——记忆库按工作区隔离是设计内行为，跨工作区共享记忆暂无支持')
}
```

理由（注释 373-376）：Windows 的 `path.join('D:\\ws', 'C:\\Users\\x')` **不会**让绝对段覆盖前缀，而是拼出 `D:\ws\C:\Users\x` 这种非法路径，报错只有难自查的 ENOENT。

**为什么不用 zod 校验 user 层**（三条，都能从代码结构反推）：

1. **`z.object().default()` 会产出值**。user 层必须保留"未设置"语义：`promptLang` 缺席 = 触发首用引导（1591）、`homeDir` 缺席/`''` = 回落预设（`home-dir.ts:100-102`）。zod 解析会补默认值，语义直接丢。
2. **zod 会剥掉未知键**。user 层允许历史残留（如 v0.24 移除的 `delegate.reflect/dream`，注释 365-366 明确"只忽略不报错"）——手编 yaml 宽容是设计目标。
3. **手写校验只断言、不 transform**：返回 `void`，调用点 `validate` 直接抛（1061-1063），写入链路拿到的是"过/不过"，原始对象不被改写。

### 2.3 `readConfigRoot` 的双形态（395-398）

```ts
function readConfigRoot(value: unknown): unknown {
  const ref = value as { get?: () => unknown } | null | undefined
  return ref !== null && typeof ref === 'object' && typeof ref.get === 'function' ? ref.get() : value
}
```

- 形态 A（0.1.6-）：plain object，直接返回。
- 形态 B（0.1.7+）：`{ get(): unknown }` 的 volatile 根引用，调 `get()` 取当前快照。
- 两个消费点都包了它：`mergeConfigLayer`（405-406）与 `liveConfigReader`（735、739）。

### 2.4 `mergeConfigLayer` 的浅合并边界（404-423）

```ts
// index.ts:410-422
if (user === undefined || user === null || typeof user !== 'object') return patch
const base = (typeof patch === 'object' && patch !== null ? { ...(patch as Record<string, unknown>) } : {}) as Record<string, unknown>
for (const [key, value] of Object.entries(user)) {
  if (key === 'dream' || key === 'delegate') {
    // 子对象浅合并：用户只改一个子字段不丢 patch 里的其余键
    const pv = (base[key] ?? {}) as Record<string, unknown>
    const uv = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
    base[key] = { ...pv, ...uv }
  } else {
    base[key] = value
  }
}
```

| 边界 | 行为 |
|---|---|
| 顶层 | 整键替换（`base[key] = value`） |
| `dream` / `delegate` | **一层**浅合并（不递归） |
| `backup` | 整键替换（只有 `enabled` 一个键，无实际风险） |
| `user === null` | 直通 patch（407-410 注释：YAML 空段 `meow-memory:` 解析成 `null`，`typeof null === 'object'` 会漏过类型判断，随后 `Object.entries(null)` 抛 TypeError 崩掉 `applyInner`） |
| `user` 是非对象（字符串/数字） | 直通 patch |

**为什么 dream/delegate 必须浅合并**：patch 层（`cordis.patch.yml`）常只写一两个子键（如 `dream: { enabled: false }`），设置页 user 层也常只改一个子键（如 `dream.idleMinutes`）。整键替换会让任一侧的其余子键**静默回落到 schema 默认值**——用户会看到自己没碰过的字段被改掉。反例：`backup` 不浅合并是安全的，因为它只有一个键，且 `resolveConfig` 对 `bk.enabled ?? false` 做兜底（483）。

### 2.5 `resolveConfig` 的派生（445-486）

| 派生 | 规则 | 行 |
|---|---|---|
| `homeDir` | 非 string → `undefined`（**不 trim、不校验**，交给 `resolveHomeDir`） | 453 |
| `promptLang` | `trim()` 后空 → `undefined` | 459 |
| `disabledWorkspaces` | `String(p).trim()` 过滤空串 | 479-481 |
| `delegate.modelSpec` | `parseModelSpec(dg.model)`（`delegate.ts`：`'provider/model'` → 两者；`'model'` → 仅 model） | 477 |
| `delegate.effort` | `trim()` 后空串 → `undefined` | 476-477 |

`effort` 的三态语义（注释 472-475）：

| 配置值 | `ResolvedConfig.delegate.effort` | 覆盖行为 |
|---|---|---|
| 未设置 / `''` | `undefined` | **剥离**主会话 `reasoningEffort` |
| `'inherit'` | `'inherit'` | 透传主会话 effort（旧行为） |
| 其他非空（`'high'`） | 原样 | 原样下发 |

剥离的理由写在 472-475：`ReasoningEffortId` 是目标模型声明的不透明值，覆盖点无法探测目标模型支持什么，带着 effort 会在发出前被宿主 `UNSUPPORTED_REASONING_EFFORT` 拒掉，dream 同组会反复投递直到预算耗尽。

### 2.6 热更新机制（`applyLiveConfig` + `liveConfigReader`）

```ts
// index.ts:725-748
export function liveConfigReader(patch: unknown, getSource: () => Record<string, unknown> | undefined, minIntervalMs: number): () => ResolvedConfig {
  let lastSource: Record<string, unknown> | undefined
  let lastPatch: unknown
  let lastAt = Number.NEGATIVE_INFINITY
  let cached: ResolvedConfig | undefined
  return (): ResolvedConfig => {
    const now = Date.now()
    if (cached !== undefined && now - lastAt < minIntervalMs) return cached
    let source: Record<string, unknown> | undefined
    try {
      source = readConfigRoot(getSource()) as Record<string, unknown> | undefined
    } catch {
      source = undefined // 源读失败按「无 user 层」处理（patch 层兜底），绝不抛进事件链
    }
    const currentPatch = readConfigRoot(patch)
    if (cached === undefined || source !== lastSource || currentPatch !== lastPatch) {
      lastSource = source
      lastPatch = currentPatch
      cached = resolveConfig(mergeConfigLayer(currentPatch, source))
    }
    lastAt = now
    return cached
  }
}
```

四条设计要点：

1. **引用相等做变更检测**。前提（注释 705-707）：0.1.3+ 的 `installSection` 作用域在写入提交前返回**同一个 frozen 对象**，commit 时才换引用 → 引用没变即未变，读取近乎零成本。
2. **节流兜底最坏路径**。0.1.7 describe 壳每次调用全量重建对象（引用恒新）→ 引用相等永远失效，靠 `minIntervalMs` 限流。生产传 `SETTINGS_SOURCE_WAIT_MS`=250（1163），即最坏每秒 4 次全量 `resolveConfig`。
3. **`lastAt` 在返回前无条件刷新**（745）。意味着**连续读取会持续推迟重算**：若某个热路径每 10ms 读一次 `resolved.hitTopK`，`now - lastAt < 250` 恒成立，配置改动会被无限期饿死。当前调用点（pre-step 每条用户消息、turn-stopping 每轮）间距远大于 250ms，所以没暴露；但这是可被新消费点打破的隐式约束。
4. **防自引用递归**：

```ts
// index.ts:756-773
export function applyLiveConfig(resolved: ResolvedConfig, readLiveConfig: () => ResolvedConfig): ResolvedConfig {
  const defineLive = <O extends object, K extends keyof O>(obj: O, key: K, live: () => O): void => {
    const fallback = obj[key]
    Object.defineProperty(obj, key, {
      configurable: true,
      enumerable: true,
      get: () => {
        const cur = live()
        return cur === obj ? fallback : cur[key]
      },
    })
  }
  for (const key of LIVE_CONFIG_KEYS) defineLive(resolved, key, readLiveConfig)
  const dreamView = {} as DreamConfig
  for (const key of LIVE_DREAM_KEYS) defineLive(dreamView, key, (): DreamConfig => readLiveConfig().dream)
  Object.defineProperty(resolved, 'dream', { configurable: true, enumerable: true, get: () => dreamView })
  return resolved
}
```

- `cur === obj ? fallback : cur[key]`：若误把读取器缓存自身传进来，getter 会读回同一对象 → 无限递归。防御是"回退 defineProperty 前的原值"，代价是热字段在下次源变化前不再更新（注释 752-754）。
- `dream` 整体换成**引用稳定的 `dreamView`**：`scheduleDream` 在 1903 捕获 `resolved.dream`，若每次 getter 返回新对象，调度器手里的 cfg 就失活。
- 接线坑（708-710）：`settingsGet` 本身是函数，**外层必须再包 thunk** `() => settingsGet?.()`；直接把函数本体当源传入，引用恒定 → 缓存永不失效 → 单测全绿而实机按启动默认值跑。生产代码在 1163 正是 `() => settingsGet?.() as ...`。

### 2.7 能热更 / 必须重启

| 字段 | 判定 | 依据 |
|---|---|---|
| `hitTopK` `titleMax` `reflect` `reflectTurns` `autoMigrate` `disabledWorkspaces` | **热更** | `LIVE_CONFIG_KEYS`（714） |
| `promptLang` | **半热更**：运行时 `T()` 文案随 `refreshPromptLang`（847-850、1048、1076）切换；工具描述与 system prompt 手册段在注册期定型（1074-1075 注释） | |
| `dream.*`（7 个键） | **热更** | `LIVE_DREAM_KEYS`（715） |
| `enabled` | **需重载**（`applyInner` 在 1189 就 `return`，之后无消费点） | |
| `projectDir` | **需重载**（注册期下传进 40+ 调用点的闭包） | 注释 711-712 |
| `homeDir` | **热切换**（不进 LIVE 列表，但 onChange/write 壳调 `hotSwitchHomeDir`） | 791-816 |
| `delegate.model` / `delegate.effort` | **需重载**（`if (resolved.delegate.modelSpec !== undefined)` 在 1800 求值一次） | |
| `backup.enabled` | **需重载**（`signalDreamState` 读 `resolved.backup.enabled`，`backup` 不在 LIVE 列表） | 1255 |

---

## 3 · 五处宿主兼容层

DSH 0.1.2 → 0.1.7 之间服务面反复变形，插件用"能力探测 + 降级"而不是版本判断。

### 3.1 settings（三形态）

探测逐字（`index.ts:650-693`）：

```ts
const sctx = settingsCtx as {
  settings: SettingsServiceLike
  effect: (fn: () => () => void) => unknown
}
const settings = sctx.settings

// 新版（dsh 0.1.3+）：官方服务方法 installSection。
if (typeof settings.installSection === 'function') {
  settings.installSection(ownerCtx, ns, schema, entry, hooks as unknown as Record<string, unknown>)
  return
}

// 旧版（dsh 0.1.2 及以下）：复刻 installSettingsSection 的 register + effect + watch。
const register = settings.register
if (typeof register !== 'function') {
  // 0.1.7+：SettingsForms 已删 installSection/register，设置页由 Config schema 的
  // describe 自动表单渲染，值读写走上方 describe/write 兼容腿——本函数无可注册项，
  // 静默跳过。其余未知宿主：设置页本就不可用，warn 留痕（与注册失败 catch 路径同
  // 口径）。原实现在此 throw，但它落在 inject 回调里、外层 catch 接不住，只会每轮
  // 装配刷一条误导性 error（issue #34：功能其实全部正常），故一律不再抛。
  const proto = Object.getPrototypeOf(settings) as { describe?: unknown } | null
  if (proto !== null && typeof proto.describe === 'function') return
  ownerCtx.logger.warn('meow-memory: settings 服务无 installSection/register（非 0.1.7+ 形态），跳过设置区注册（配置走 patch 层）')
  return
}
```

| 形态 | 判据 | 走法 | 降级后果 |
|---|---|---|---|
| 0.1.3+ | `typeof settings.installSection === 'function'` | 直接调官方方法 | — |
| 0.1.2- | `typeof settings.register === 'function'` | `register(ns, schema, {base, validate})` + `effect` + `watch` | — |
| 0.1.7+ | 二者皆无，但 `proto.describe` 存在 | **静默 return**（值读写由 2d 盲区补丁承担） | 无标签页表单元数据；`base` 靠 schema 深填 |
| 未知 | 三者皆无 | `logger.warn` | 设置页不可用，配置只走 patch 层 |

旧版路径的 `fiber.state` 保护（硬编码 4/5）：

```ts
// index.ts:680-692
sctx.effect(() => () => {
  // fiber 收尾中（值镜像 cordis FiberState：4=DISPOSED / 5=UNLOADING）不再回填。
  const state = (ownerCtx as unknown as { fiber?: { state?: number } }).fiber?.state
  if (state === 4 || state === 5) return
  hooks.setSource(() => entry)
  hooks.onChange()
})
hooks.onChange()
scope.watch(() => {
  const state = (ownerCtx as unknown as { fiber?: { state?: number } }).fiber?.state
  if (state === 4 || state === 5) return
  hooks.onChange()
})
```

为什么需要：dispose 时 effect 的清理函数会把 source 回填成 `entry` 并触发 `onChange` → `onChange` 里有 `hotSwitchHomeDir`（fire-and-forget 的 `Promise.then`）。若在 fiber 收尾中执行，会在已销毁的 ctx 上做目录搬迁与日志写入。**数字硬编码**是这里最脆的一处（见 §12）。

### 3.2 systemPrompt

```ts
// index.ts:1278-1302
const tryRegisterGuideSection = (attempt: number): void => {
  if (guideRegistered) return
  const svc = (ctx as { get?: (name: string) => unknown }).get?.('systemPrompt') as
    | { section?: (section: { name: string; order: number; text: string }) => unknown }
    | undefined
  if (svc === undefined || typeof svc.section !== 'function') {
    if (attempt < 20) {
      guideTimer = setTimeout(() => tryRegisterGuideSection(attempt + 1), 1000) as unknown as number
    } else {
      ctx.logger.warn('meow-memory: systemPrompt 服务 20s 内未就绪，记忆手册未挂进 system prompt（memory_* 工具不受影响）')
    }
    return
  }
  try {
    const dispose = svc.section({ name: 'meow-memory:guide', order: 130, text: getMemoryGuide() })
    guideRegistered = true
    if (typeof dispose === 'function') toolDisposers.push(dispose)
    ctx.logger.info('meow-memory: guide section registered into system prompt')
  } catch (e) {
    ctx.logger.warn(`meow-memory: guide section 注册失败（记忆手册缺失，不影响其余功能）: ${e instanceof Error ? e.message : String(e)}`)
    guideRegistered = true
  }
}
```

| 探测 | 降级 |
|---|---|
| `ctx.get('systemPrompt')` 存在且 `section` 是函数 | 正常注册 `order: 130`（工具指南区间末尾，与 `tool:*` 100–116 同列） |
| 服务缺失/晚到 | 1s × 20 重试，超时 warn；**工具不受影响** |
| `section()` 抛错（同名重复） | **不重试**（`guideRegistered = true` 直接放弃）——注释 1297：旧代未 dispose 时再试还是撞 |

`toolDisposers.push(() => clearTimeout(guideTimer))`（1303）：即使定时器还在跑，dispose 也会清掉。

### 3.3 webServer

```ts
// index.ts:1919-1922
const ws = (ctx as { get?: (name: string) => unknown }).get?.('webServer') as
  | { register?: (route: { kind: 'exact'; path: string; handler: (req: unknown, res: unknown) => void }) => () => void }
  | undefined
if (ws !== undefined && typeof ws.register === 'function') {
```

```ts
// index.ts:1934-1940
const registerOne = (route: { kind: 'exact'; path: string; handler: (req: unknown, res: unknown) => void }): void => {
  try {
    routeDisposers.push(ctx.effect(() => ws.register(route)))
  } catch (e) {
    ctx.logger.warn(`meow-memory: route ${route.path} 注册失败: ${e instanceof Error ? e.message : String(e)}`)
  }
}
```

| 探测 | 降级 |
|---|---|
| `ctx.get('webServer')` + `register` 函数 | 三条路由挂 `ctx.effect` 自动注销 |
| 未就绪 | 1s × 20（2027-2031） |
| 单路由注册抛错 | warn 跳过（该路由失效，其余继续） |
| 20s 未就绪 | warn，SPA fallback 接管（`/meow-memory/*` 返回 404/HTML） |

`ctx.effect(() => ws.register(route))` 是热重载契约：裸注册在 fiber dispose 时残留 → 下次 apply duplicate 报错（注释 1914-1915、2038-2039）。

### 3.4 commands

```ts
// index.ts:2043-2061
const commands = (ctx as { get?: (name: string) => unknown }).get?.('commands') as
  | { register?: (definition: unknown) => unknown }
  | undefined
if (commands !== undefined && typeof commands.register === 'function') {
  try {
    commandDisposers.push(ctx.effect(() => commands.register(dreamCommandDefinition(ctx, resolved.projectDir, signalDreamState, () => resolved.dream.rulesReviewDays, workspaceDisabled, isUntrustedMemoryWorkspace))))
    ctx.logger.info('meow-memory: /dream user command registered')
  } catch (e) {
    ctx.logger.warn(`meow-memory: /dream 命令注册失败: ${e instanceof Error ? e.message : String(e)}`)
  }
  try {
    commandDisposers.push(ctx.effect(() => commands.register(trustCommandDefinition())))
    ctx.logger.info('meow-memory: /meow-trust user command registered')
  } catch (e) {
    ctx.logger.warn(`meow-memory: /meow-trust 命令注册失败: ${e instanceof Error ? e.message : String(e)}`)
  }
  return
}
```

注意签名：**`register(definition)` 单参数**，definition 是 `{ name, description, handler }` 对象——不是 `(name, description, run)` 三参。

### 3.5 sessionPersistence / events（`ownEvents()` vs `events`）

```ts
// index.ts:520-527
export function sessionEventsOf(session: { events?: readonly unknown[]; ownEvents?: () => readonly unknown[] } | undefined | null): readonly unknown[] {
  if (typeof session?.ownEvents === 'function') {
    const evs = session.ownEvents()
    return Array.isArray(evs) ? evs : []
  }
  const evs = session?.events
  return Array.isArray(evs) ? evs : []
}
```

- **函数形态优先**：0.1.2-alpha.4 起 `Session.events` 属性被移除，改 `ownEvents()` 方法（返回剔除 fork 继承前缀的本会话事件，与旧版语义等价）。
- 两者都缺 → `[]`，**fail-closed**：绝不抛 `events is not iterable`。
- 消费点：`wasDreamTurn`（530）、`isMemoryTaskTurn`（550）、`userSelectedAfterOverride`（581）、`lastTurnEndReason`（594）、`turnStoppingCore`（1685-1686）、`scanTurn`/`consecutiveToolSteps`（1726、1735）、`preStepInject` 首轮判定（1531）。

`sessionPersistence` 是可选服务，形状只用到 `list()`：

```ts
// index.ts:1947-1950
const sessionPersistence = (ctx as { get?: (name: string) => unknown }).get?.('sessionPersistence') as
  | { list?: () => Promise<ReadonlyArray<PersistedSessionLike>> }
  | undefined
const sessions = typeof sessionPersistence?.list === 'function' ? await sessionPersistence.list() : []
```

缺失时 `[]` → `collectDreamStates([])` → 空快照 200，不是错误（1950-1952）。`resolveWorkspaceForSession` 同样以 `[]` 兜底（2160）。

---

## 4 · 0.1.7 盲区补丁

### 4.1 为什么要改写 `proto.describe` / `proto.write`

原始病因逐字（`index.ts:983-998`）：

```ts
// ── 0.1.7 宿主盲区补丁（2026-09-25 radio 冻结案）────────────────────────
// 0.1.7 的 SettingsForms（无 installSection/register）有三处盲区：
// ① write 只落盘+发 document-updated，**从不重载 entry**——describe 的 value
//    恒为 entry 启动时的解析值（entry.fiber.config），user 层（override）却是
//    新鲜的。设置页 radio（只认已保存镜像值）因此永远停在旧位置；bool/num/str
//    靠「保存后保留 draft」掩盖了同一冻结（实车 value=user=plugin-root vs
//    user=default 分裂实证）。→ describe 壳：meow 行现场重算 value=base⊕user。
// ② installSection 缺席 → base 没有 homeDirPresets，radio 旁看不到实际路径。
//    → describe 壳顺手注入（只进 base 不进 value：client 只从 base 读预设，
//    value 要过 configForms 的 schema decode，未知键有 decode 失败风险）。
// ③ scope.watch 缺席 → onChange 热切换不触发，改 homeDir 只落库不切换。
//    → write 壳：meow-memory 写入成功后补跑 hotSwitchHomeDir（与 0.1.6
//    onChange 同语义；get 走 describe 壳的现场合并值，天然含最新 user 层）。
```

归纳成表：

| 宿主缺口 | 表现 | 补丁 |
|---|---|---|
| `write` 不重载 entry | `describe().value` 冻结在启动值，user 层是新的 → radio/bool/num 显示旧值 | describe 壳：`row.value = mergeConfigLayer(cleanBase, row.user)` |
| 无 `installSection` | base 里没有 `homeDirPresets` | describe 壳：注入进 `row.base`（**不进 value**，避免 schema decode 失败） |
| 无 `scope.watch` | 改 `homeDir` 只落库，不切目录 | write 壳：写入成功后 `hotSwitchHomeDir` + `refreshPromptLang` |

### 4.2 describe 壳逐字（1003-1035）

```ts
// index.ts:1003-1026
if (proto !== null && typeof proto.describe === 'function' && proto.__meowValueRefresh !== true) {
  proto.__meowValueRefresh = true
  const rawDescribe = (proto.describe as (...args: unknown[]) => unknown).bind(svcAny)
  proto.describe = (...args: unknown[]): unknown => {
    const rows = rawDescribe(...args) as Array<Record<string, unknown>>
    try {
      if (Array.isArray(rows)) {
        const row = rows.find((r) => r?.ns === SETTINGS_NS) as
          | { base?: Record<string, unknown>; user?: Record<string, unknown>; value?: unknown }
          | undefined
        if (row !== undefined && row.base !== undefined && row.base !== null && typeof row.base === 'object') {
          // 幂等：行对象跨多次 describe 复用，必须先剥掉上次注入的 presets
          // 再合成，否则第二轮 value 就带上了未知键（decode 失败风险）。
          const cleanBase = { ...row.base }
          delete cleanBase.homeDirPresets
          row.base = { ...cleanBase, homeDirPresets: homeDirPresets() }
          row.value = mergeConfigLayer(cleanBase, row.user as Record<string, unknown> | undefined)
        }
      }
    } catch {
      /* 修正失败退回宿主原值（冻结但不崩） */
    }
    return rows
  }
```

| 细节 | 说明 |
|---|---|
| `__meowValueRefresh` 幂等标记 | 挂在 proto 上，**进程级只装一次**（热重载后新 fiber 也不再装，见 §12） |
| `rawDescribe` 先 `.bind(svcAny)` | 保留 `this` |
| 只改 `ns === 'meow-memory'` 行 | 其他命名空间原样透传 |
| 先剥 `homeDirPresets` 再注入 | 行对象跨多次调用复用；不剥会让第二轮 `value` 带上未知键 |
| `row.value` 用 `cleanBase` 而非 `row.base` | 避免 presets 进入 value（decode 风险） |
| revision/raw 指纹不碰 | `edit` 的写入围栏还要读它（997 注释） |

### 4.3 write 壳逐字（1036-1055）

```ts
// index.ts:1036-1055
if (proto !== null && typeof proto.write === 'function' && proto.__meowWriteHook !== true) {
  proto.__meowWriteHook = true
  const rawWriteHooked = (proto.write as (...args: unknown[]) => unknown).bind(svcAny)
  proto.write = (...args: unknown[]): unknown => {
    const result = rawWriteHooked(...args)
    if (result instanceof Promise) {
      return result.then((v: unknown) => {
        if (String(args[0]) === SETTINGS_NS) {
          ctx.logger.info('meow-memory: 配置已通过设置页更新（重载/重启插件后生效）')
          hotSwitchHomeDir(ctx, config, settingsGet)
          // promptLang 热字段刷新（issue #26）——0.1.7 无 installSection，
          // 这层 write 壳就是 onChange 的等位出口。
          refreshPromptLang()
        }
        return v
      })
    }
    return result
  }
}
```

`String(args[0]) === SETTINGS_NS`：write 的第一个参数是命名空间（与 878 行的 `write(ns=...)` 取证一致）。

### 4.4 `markSourceReady` 的两个触发点与"250ms 之后才可用"的后果

| 触发点 | 时机 | 行 |
|---|---|---|
| `setSource(get)` 回填 | 0.1.2-/0.1.3+ 的 compat 注册路径 | 1066 |
| describe 壳装配成功后同步 resolve | 0.1.7 路径 | 1034 |

**若 settings 在 250ms 之后才可用**（真机实测重 profile 上命名空间晚 5.5s，注释 700-702）：

1. `resolved = applyLiveConfig(resolveConfig(merged), …)` 已按 **patch 层**算完（1158-1164）。
2. 注册期消费的字段**本次启动不纠正**：`projectDir`、`homeDir`、`enabled`、`delegate.modelSpec`；`setPromptLang(resolved.promptLang ?? 'zh')`（1195）也按 patch 层定。
3. 热字段会在命名空间就绪后的**下一次读取**自动纠正（`liveConfigReader` 源引用变化）——`hitTopK/titleMax/reflect/reflectTurns/autoMigrate/disabledWorkspaces/dream.*`。
4. `promptLang` 另有 `refreshPromptLang()` 出口：0.1.6 由 `onChange` 调（1076），0.1.7 由 write 壳调（1048）。但 **guide section 文本（1292）与工具描述已经定型**，不会随热更新改。
5. 若 patch 层 `enabled: false` 而 user 层 `true`：1189 直接 `return`，整块不启动 → 设置页对它完全无意义。这是"门控在配置解析之后、热字段读取之前"的必然结果。

告警文案（1167）：

```
meow-memory: settings 服务在有界等待内未就绪——注册期字段本次启动按 patch 层默认值生效（需重载纠正）；热字段（注入/反思/dream）会在命名空间就绪后自动纠正（issue #26）
```

### 4.5 `settings-diag.log` 记录什么

| 内容 | 格式 | 行 |
|---|---|---|
| describe 形状 | `describe shape: {"isArray":…,"keys":…,"length":…,"nsList":[…]}` | 951 |
| meow 行三层 | `meow view: {"revision":…,"value":…,"base":…,"user":…}` | 954-959 |
| schema 键面 | `meow schema: {"schemaKeys":…,"homeDirDeclared":…,"schemaFull":"<前 3000 字符>"}` | 963-967 |
| dump 异常 | `describe dump err: <String(e)>` | 971 |
| write 被拒 | `write(ns=<ns>) rejected: <message>\n<stack>` | 878 |
| configEditor 清单 | `configEditor entries: [{"id","state","parent","hasRuntimeConfig","configRaw"}]` | 907（另 1110 一份精简版：`hasConfig`） |
| edit 成功/失败 | `edit OK ns=<id>` / `edit THREW ns=<id>: <message>\n<stack 1-4 行>` | 926 / 919 |

`settings-register-error.log` 与它分开：前者只记"命名空间注册失败"（1086-1088），后者是写入排障取证。

`settings-diag.log` **不在 `HOME_LOGS` 白名单**（167），因此永不被 48h 清扫——这是刻意的（排障证据要留），但会让目录缓慢膨胀（见 §10、§12）。

---

## 5 · HTTP 三条路由

### 5.1 路由表

| 路径 | 方法 | 响应体 | 行 |
|---|---|---|---|
| `/meow-memory/dreamed-sessions` | GET | `{"sessionIds": string[], "dreamingIds": string[]}` | 1941-1958 |
| `/meow-memory/dream-events` | GET (SSE) | 事件流，由 `broadcast.handle` 接管 | 1959-1963 |
| `/meow-memory/skip-dreams` | GET | `{"sessionIds": string[], "scopes": [{sessionId, dream, inject, write}]}` | 2000-2017 |
| `/meow-memory/skip-dreams` | POST | `{"ok":true,"field":"dream|inject|write","value":boolean}` | 1977-1998 |

三条全部 `kind: 'exact'`，全部包 `gated()`。

### 5.2 鉴权：`authGateLazy`

```ts
// index.ts:1928-1933
const gated = <R,>(handler: (req: unknown, res: R) => void): ((req: unknown, res: R) => void) =>
  authGateLazy<R>(ctx, handler, {
    onDegraded: () => {
      ctx.logger.warn('meow-memory: connection 服务不可用，/meow-memory/* 路由降级为环回 fence（#78：无 cookie 认证，跨站读写仍全挡）')
    },
  })
```

**每次请求现取 connection**（`auth-gate.ts:169-187`）：

```ts
return (req, res) => {
  const connection = connectionAuthOf(ctx)
  if (connection === undefined) {
    if (!degradedWarned) {
      degradedWarned = true
      opts.onDegraded?.()
    }
    // 环回 fence：trustedHosts 空表 = 只认 loopback Host（无 LAN 配置可达——
    // 降级路径拿不到宿主 trustedHosts；LAN 场景下官方闸可用时走不到这里）。
    if (!legacyHostFence(req, [])) {
      res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' })
      res.end('forbidden')
      return
    }
    handler(req, res)
    return
  }
  authGate(connection, handler)(req, res)
}
```

三级判定：

| 条件 | 结果 | 文案 | 行 |
|---|---|---|---|
| `connection.requestRejection(req)` 返回数字 | 原样写回（`401`/`403`） | `unauthorized` / `forbidden` | `auth-gate.ts:122-126` |
| connection 存在但无 `requestRejection`（≤0.1.2） | 复刻旧版官方 Host fence | `forbidden` | 133-137 |
| connection 缺失（0.2.x 结构性不可见） | **降级环回 fence** | `forbidden` | 178-182 |
| `authGate` 显式传 `undefined` | 保守 503 | `meow-memory: authentication service unavailable` | 141-142 |

注意最后一行：生产注册走 `authGateLazy`，**503 这条路径在 0.2.x 上不可达**（这是 #78 的修复点：缺失不再 503，否则三条路由全灭、dream 小月亮消失）。503 只存在于直接调 `authGate(undefined, …)` 的场景（测试/其他插件复用）。

`requestRejection` 映射细节：`rejection === 401 ? 'unauthorized' : 'forbidden'`——除 401 外的一切数字（400/403/405…）都写 `forbidden`，body 与状态码可能语义不一致，但状态码本身照宿主原样。

`legacyHostFence` 三重校验（`auth-gate.ts:92-102`）：

```ts
function legacyHostFence(req: unknown, trustedHosts: readonly string[]): boolean {
  const host = fenceHeader((req as { headers?: unknown })?.headers, 'host')
  if (host === undefined) return false
  const hostUrl = parseAuthority(host)
  if (hostUrl === undefined) return false
  if (!isLoopbackHostname(hostUrl.hostname) && !isTrustedAuthority(hostUrl, trustedHosts)) return false
  if (fenceHeader((req as { headers?: unknown })?.headers, 'sec-fetch-site') === 'cross-site') return false
  const origin = fenceHeader((req as { headers?: unknown })?.headers, 'origin')
  if (origin === undefined) return true
  try { return new URL(origin).host === hostUrl.host } catch { return false }
}
```

降级路径的残留面（注释 156-159 自述）：**损失 cookie 认证**，本机非浏览器进程可直连（与任何无认证 localhost 服务同级）。

### 5.3 请求体 64KB 限制与解析失败

```ts
// index.ts:2117-2145
/** 读 POST JSON body（64KB 上限；空 body = {}）。 */
function readJsonBody(req: unknown, maxBytes = 65_536): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const r = req as { on?: (ev: string, cb: (chunk?: unknown) => void) => void }
    const chunks: Buffer[] = []
    let size = 0
    r.on?.('data', (chunk: Buffer | string) => {
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      size += buf.length
      if (size > maxBytes) {
        reject(new Error('request body too large'))
        return
      }
      chunks.push(buf)
    })
    r.on?.('end', () => {
      if (chunks.length === 0) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)))
      }
    })
    r.on?.('error', (e: unknown) => reject(e instanceof Error ? e : new Error(String(e))))
  })
}
```

| 情况 | 结果 |
|---|---|
| body 为空 | `resolve({})` → 后续 `sessionId === ''` → 400 `sessionId required` |
| > 64KB | `reject('request body too large')` → 被外层 catch 成 **500** `{ok:false, error:'request body too large'}` |
| JSON 解析失败 | reject → **500**，error 为原始 `SyntaxError` 的 message |
| `req.on` 缺失 | `r.on?.()` 全链 no-op → Promise **永不 settle**（挂住请求）。仅当宿主传非 EventEmitter 形状时发生 |

注意：**没有 413**。超限与语法错误都塌缩成 500，客户端无法区分"太大"与"太烂"。

### 5.4 错误码触发条件（skip-dreams POST）

| 码 | 条件 | 逐字 body | 行 |
|---|---|---|---|
| 400 | `sessionId` 非字符串或空 | `{"ok":false,"error":"sessionId required"}` | 1980 |
| 400 | `field` 存在但不是三档之一 | `{"ok":false,"error":"field must be dream|inject|write"}` | 1986-1988 |
| 404 | `resolveWorkspaceForSession` 返回 null | `{"ok":false,"error":"unknown session (no workspace)"}` | 1993 |
| 500 | 任何抛错（含 body 超限/JSON 错/DB 写失败） | `{"ok":false,"error":"<message>"}` | 2019 |
| 200 | 成功 | `{"ok":true,"field":"<f>","value":<bool>}` | 1998 |

GET 分支没有 400/404：它遍历 `windowIndex` 的 workspace 集合，无库跳过、单库损坏跳过（2007-2015）。

### 5.5 `windowIndex` 在 `resolveWorkspaceForSession` 里的两条回退

```ts
// index.ts:2153-2172
async function resolveWorkspaceForSession(ctx: Context, sessionId: string): Promise<string | null> {
  const direct = windowIndex.get(sessionId)
  if (typeof direct === 'string' && direct.length > 0) return direct
  try {
    const sp = (ctx as { get?: (name: string) => unknown }).get?.('sessionPersistence') as
      | { list?: () => Promise<ReadonlyArray<PersistedSessionLike>> }
      | undefined
    const sessions = typeof sp?.list === 'function' ? await sp.list() : []
    // 双版本形状（2026-09-10）：0.1.2- 扁平 SessionHeader / 0.1.3+ Snapshot{header}，headerOf 统一取。
    const hit = sessions.map(headerOf).find((h) => h.id === sessionId)
    if (hit && typeof hit.cwd === 'string' && hit.cwd.length > 0) {
      windowIndex.set(sessionId, hit.cwd)
      persistWindowIndex()
      return hit.cwd
    }
  } catch {
    /* sessionPersistence 不可用 */
  }
  return null
}
```

| 回退 | 来源 | 代价 | 副作用 |
|---|---|---|---|
| ① 直查 `windowIndex`（模块级 Map，apply 时由 `loadWindowIndex` 从文件 + windows 表恢复） | 内存 | O(1) | 可能指向**已删除目录**（索引只增不减，见 §12） |
| ② `sessionPersistence.list()` + `headerOf` 按 id 匹配 | 宿主持久层 | O(会话数)，**每次请求全量 list** | 命中后回填索引并 `persistWindowIndex()`（读-合并-写整个 JSON） |
| ③ 都没有 | — | — | `null` → 404 |

`headerOf` 兼容两种快照形状（`dream-signal.ts`）：0.1.2- 扁平 header / 0.1.3+ `{header}`。

---

## 6 · 命令

### 6.1 `/dream`

注册参数（`dream.ts:591-626`）：

```ts
export function dreamCommandDefinition(ctx: Context, dir = '.dsh-meow', onDreamState?: DreamStateCallback, rulesReviewDays: number | (() => number) = DEFAULT_RULES_REVIEW_DAYS, workspaceDisabled?: (ws: string) => boolean, memoryUntrusted?: (ws: string) => boolean): DreamCommandDefinition {
  return {
    name: 'dream',
    description: '手动唤起一次记忆整理（dream）：逐轮回顾本窗口建立/提取过的会话记忆并封存。与 memory_dream 工具相同，手动触发不受峰时抑制。',
    handler(invocation) {
```

| 成员 | 值 |
|---|---|
| `name` | `'dream'` |
| `description` | `'手动唤起一次记忆整理（dream）：逐轮回顾本窗口建立/提取过的会话记忆并封存。与 memory_dream 工具相同，手动触发不受峰时抑制。'` |
| `handler(invocation)` | 返回 `{kind:'success'|'error', text}` 或 Promise（`DreamCommandDefinition` 575-582） |
| 参数 | `invocation.agent.session.header.{id, cwd, origin}` —— 无位置参数、无 flag 解析 |

守卫顺序与逐字文案（`dream.ts:596-623`）：

| 顺序 | 条件 | kind | 文案 |
|---|---|---|---|
| 1 | 无 `agent` | error | `/dream 无法确定当前窗口的会话。` |
| 2 | `header.origin === 'subagent'` | error | `/dream 只能在主会话使用：子代理没有独立的记忆窗口。` |
| 3 | 无 `cwd` | error | `/dream 无法确定当前窗口的工作区（会话无 cwd）。` |
| 4 | 无 `id` | error | `/dream 无法确定当前窗口的会话 id。` |
| 5 | `workspaceDisabled(ws)` | error | `该工作区已停用记忆（disabledWorkspaces 名单）：/dream 不可用。` |
| 6 | `memoryUntrusted(ws)` | error | `此工作区自带未信任的外部记忆库（.dsh-meow 非本机创建）：/dream 不可用。确认这是自己的项目，请先执行 /meow-trust。` |
| 7 | `startWindowDream` 成功 | success | `🧠 dream 已触发：整理任务已在后台运行，会话流中的任务气泡会显示进度与完成状态。` |
| 8 | 失败且 `getDreamLease(id) !== null` | error | `本窗口已有 dream 任务在进行中（或待补收尾），未重复启动。` |
| 9 | 失败且无租约 | error | `本窗口没有需要整理的记忆（本窗口建立/提取过的记忆为空）。` |

`rulesReviewDays` 是 `number | (() => number)` 双模式（注释 609、543-545）：注册期传 `() => resolved.dream.rulesReviewDays`（`index.ts:2048`），手动触发时**现读现用**。

### 6.2 `/meow-trust`

```ts
// trust.ts:182-201
export function trustCommandDefinition(): { name: string; description: string; handler: (invocation: unknown) => { kind: 'success' | 'error'; text: string } } {
  return {
    name: 'meow-trust',
    description: '信任当前工作区自带的记忆库（.dsh-meow 非本机创建时,meow-memory 会暂停注入/检索/整理;执行本命令恢复,即刻生效,无需重启）。',
    handler(invocation) {
      const agent = (invocation as { agent?: { session?: { header?: { cwd?: unknown } } } })?.agent
      const cwd = agent?.session?.header?.cwd
      if (typeof cwd !== 'string' || cwd.length === 0) {
        return { kind: 'error', text: '/meow-trust 无法确定当前窗口的工作区（会话无 cwd）。' }
      }
      if (markersDir === null) {
        return { kind: 'error', text: '/meow-trust 不可用：信任门未启用（本实例未完成装配）。' }
      }
      if (isTrustedWorkspace(cwd)) return { kind: 'success', text: '此工作区的记忆库已在信任名单中，无需重复信任。' }
      const ok = trustWorkspace(cwd, 'meow-trust')
      return ok
        ? { kind: 'success', text: '已信任此工作区的记忆库：注入 / 检索 / 整理 / 写入即刻恢复，无需重启。' }
        : { kind: 'error', text: '/meow-trust 写入信任注册表失败（全局目录不可写？），请检查 meow-memory 全局目录权限。' }
    },
  }
}
```

无参数。`markersDir === null`（门未启用）时**拒绝而不是 fail-open 通过**——命令语义是"登记"，门都没开就没得登记。

### 6.3 1s × 20 重试机制（同一套模式在三处复用）

```ts
// index.ts:2063-2067
if (attempt < 20) {
  commandTimer = setTimeout(() => tryRegisterDreamCommand(attempt + 1), 1000) as unknown as number
} else {
  ctx.logger.warn('meow-memory: commands 服务 20s 内未就绪，/dream 用户命令未注册（memory_dream 工具不受影响）')
}
```

| 调用点 | 服务 | 定时器变量 | 超时文案 |
|---|---|---|---|
| 1278-1302 | `systemPrompt` | `guideTimer` | `systemPrompt 服务 20s 内未就绪，记忆手册未挂进 system prompt（memory_* 工具不受影响）` |
| 1918-2032 | `webServer` | `routeTimer` | `webServer 服务 20s 内未就绪，会话列表 dream 图标数据路由未注册` |
| 2042-2068 | `commands` | `commandTimer` | `commands 服务 20s 内未就绪，/dream 用户命令未注册（memory_dream 工具不受影响）` |

三处共同点：**首次尝试同步**（`try(0)`），失败每 1s 重试，20 次后放弃；定时器 id 存外层变量，dispose 时 `clearTimeout`（2093-2094、1303）；注册体都挂 `ctx.effect`（除 systemPrompt 的 `section()` 返回自身 disposer，1294）。

---

## 7 · home-dir

### 7.1 模块级状态与优先级链

```ts
// home-dir.ts:57-67
/** 无显式配置时的回落链：env > 稳定位置指针 > 平台默认。 */
function fallbackHomeDir(): string {
  return envHomeDir() ?? readHomePointer() ?? DEFAULT_HOME_DIR
}

let active = fallbackHomeDir()

/** 当前生效的全局目录（所有消费方唯一取值口）。 */
export function activeHomeDir(): string {
  return active
}
```

**优先级（完整五级）**：显式配置（`resolveHomeDir`）> `MEOW_MEMORY_HOME` env > 指针文件 > 平台默认。

注意一个不对称：`resolveHomeDir('')` / `'default'` 走的是 `fallbackHomeDir()`（100-102），也就是 **`'default'` 预设并不等于 `DEFAULT_HOME_DIR`**，而是"env > 指针 > 平台默认"。用户点"默认"但设了 env 时，生效的是 env。

### 7.2 三个入口

| 入口 | 规则 | 行 |
|---|---|---|
| `MEOW_MEMORY_HOME` | `trim()` → `resolve()`；空/`undefined` → 忽略；**盘根或 homedir 本身 → 拒绝（返回 undefined）** | 28-34 |
| 指针文件 `$DSH_HOME/storages/meow-memory-home.json` | 读 `{homeDir}`；必须是 string、`resolve` 后绝对、非盘根、非 homedir、**且路径存在**；任一不满足 → undefined | 45-55 |
| 平台默认 | `join(homedir(), '.dsh-meow')` | 21 |

指针文件位置选在 `$DSH_HOME/storages/`（41-43 注释）：**不随目录搬走**——否则切换后指针跟着新目录跑，旧位置的指针丢失，重启回到默认。

`dshHomeDir()`（77-79）：`process.env.DSH_HOME || join(homedir(), '.dsh')`。`pluginRootDir()`（82-84）：`resolve(dirname(fileURLToPath(import.meta.url)), '..')`。

### 7.3 三预设实际落点

```ts
// home-dir.ts:87-93
export function homeDirPresets(): Record<string, string> {
  return {
    default: DEFAULT_HOME_DIR,
    'dsh-storage': join(dshHomeDir(), 'storages', 'meow-memory'),
    'plugin-root': join(pluginRootDir(), 'storage'),
  }
}
```

| 键 | 本机实际值（按 DSH_HOME=D:\dsh-home） | 性质 |
|---|---|---|
| `default` | `C:\Users\<u>\.dsh-meow` | 跨平台 homedir |
| `dsh-storage` | `D:\dsh-home\storages\meow-memory` | 跟 DSH 数据根走 |
| `plugin-root` | `<插件根>\storage` | 跟安装位置走，**升级会被覆盖/清空**（隐含风险） |

`homeDirPresetsDefault()`（`index.ts:203-209`）在 schema 构建时取一次快照，异常回空表——"meta 缺席只损失设置页 radio 旁的预设路径显示，绝不弄崩插件加载"。

### 7.4 `resolveHomeDir` 的拒绝规则

```ts
// home-dir.ts:99-109
export function resolveHomeDir(value: unknown): string {
  if (typeof value !== 'string') return fallbackHomeDir()
  const v = value.trim()
  if (v === '' || v === 'default') return fallbackHomeDir()
  if (v === 'dsh-storage' || v === 'plugin-root') return homeDirPresets()[v]
  if (!isAbsolute(v)) return fallbackHomeDir()
  const r = resolve(v)
  if (r === dirname(r)) return fallbackHomeDir() // 盘根（dirname(盘根)==盘根）
  if (r === resolve(homedir())) return fallbackHomeDir() // 用户主目录本身
  return r
}
```

| 输入 | 结果 | 理由 |
|---|---|---|
| 非 string | 回落链 | |
| `''` / `'default'` | 回落链 | |
| 预设标记 | 预设路径 | |
| 相对路径 | 回落链 | 相对路径的基准不明（cwd？插件根？），迁移会搬错地方 |
| 盘根（`D:\`、`/`） | 回落链 | `dirname(盘根) === 盘根`，用这个等式判定；盘根做目标等于把整个盘当数据家 |
| homedir 本身 | 回落链 | 同上，迁移会把用户目录内容当插件数据 |
| 其他绝对路径 | 原样 | |

返回值**不做 `existsSync` 校验**——`switchHomeDir` 负责创建。

### 7.5 `switchHomeDir` 五种结局

```ts
// home-dir.ts:142-215
export function switchHomeDir(target: string, now = new Date().toISOString()): HomeDirSwitch {
  const from = active
  const to = resolve(target)
  if (to === from) return { changed: false, migrated: false, mode: 'same', files: 0, from, to }
  try {
    if (existsSync(to) && readdirSync(to).length > 0) {
      active = to
      return { changed: true, migrated: false, mode: 'reused-nonempty', files: 0, from, to }
    }
    let files = 0
    try {
      files = countFiles(from)
    } catch {
      /* 源不可读（本就没建过）：0 项可搬 */
    }
    // 空壳目标先拆掉，让同盘 rename 路径统一可用；拆不掉（权限）则 copy 路径原地复用
    if (existsSync(to)) {
      try {
        rmdirSync(to)
      } catch {
        /* 保留空壳，走 copy */
      }
    }
    let mode: 'rename' | 'copy' = 'copy'
    if (!existsSync(to)) {
      mkdirSync(dirname(to), { recursive: true })
      try {
        renameSync(from, to)
        mode = 'rename'
      } catch {
        /* 跨盘/占用：降级复制 */
      }
    }
    if (mode === 'copy') {
      mkdirSync(to, { recursive: true })
      cpSync(from, to, { recursive: true, force: false, errorOnExist: false })
    }
    active = to
```

判定顺序与副作用：

| # | 判定 | mode | `changed` | `migrated` | `files` | **源目录** |
|---|---|---|---|---|---|---|
| 1 | `resolve(target) === active` | `same` | false | false | 0 | 不动 |
| 2 | 目标存在且非空 | `reused-nonempty` | true | false | 0 | **原样保留**（不搬不删） |
| 3 | 目标不存在/空壳，`renameSync` 成功 | `rename` | true | true | `countFiles(from)` | **消失**（同盘瞬移） |
| 4 | `renameSync` 失败（EXDEV/占用），`cpSync` 成功 | `copy` | true | true | 同上 | **保留**（双份数据） |
| 5 | 任意抛错 | `failed` | false | false | 0 | 不动（`active` 未改） |

补充细节：

- **空壳目标先 `rmdirSync`**（158-164）：让"目标已存在但为空"统一走 rename 路径。拆不掉（权限/非空竞态）→ 保留空壳 → `existsSync(to)` 为 true → 跳过 rename → 走 copy（`force: false, errorOnExist: false`，即**不覆盖已存在文件、也不报错**）。
- **`cpSync` 的 `force:false / errorOnExist:false`**：目标里同名文件保留旧内容，产生"部分新部分旧"的混合目录。因为空壳已被 rmdir，实际只在 rmdir 失败时出现。
- `files` 统计的是**源目录**的文件数（151-156），copy 模式下等于搬运数；`reused-nonempty` 恒为 0。

### 7.6 写指针与 `home-dir.json` 的失败容忍

```ts
// home-dir.ts:180-203
    // 稳定位置指针（#70）：跨重启持久化本次切换。基址非绝对路径（env 被污染成垃圾值）
    // 或写失败都不影响切换本身。
    try {
      const ptr = homePointerFile()
      if (isAbsolute(ptr)) {
        mkdirSync(dirname(ptr), { recursive: true })
        writeFileSync(
          ptr,
          JSON.stringify({ homeDir: to, migratedFrom: from, migratedAt: now, mode, files }, null, 1),
          'utf8',
        )
      }
    } catch {
      /* 指针失败不影响切换 */
    }
    try {
      writeFileSync(
        join(to, 'home-dir.json'),
        JSON.stringify({ migratedFrom: from, migratedAt: now, mode, files }, null, 1),
        'utf8',
      )
    } catch {
      /* 标记失败不影响切换 */
    }
```

| 文件 | 位置 | 内容 | 失败后果 |
|---|---|---|---|
| 指针 | `$DSH_HOME/storages/meow-memory-home.json` | `{homeDir, migratedFrom, migratedAt, mode, files}` | `active` 已切换（内存态生效），**重启回退** |
| 标记 | `<to>/home-dir.json` | `{migratedFrom, migratedAt, mode, files}`（**无 homeDir**） | 仅供用户辨认来源；无功能影响 |

两处都不重试、不抛。`isAbsolute(ptr)` 是防御：`DSH_HOME` 被污染成相对路径时 `join` 出来的指针位置不稳定，宁可不写。

### 7.7 `countFiles` 统计口径

```ts
// home-dir.ts:124-132
/** 递归数文件（不含目录）。 */
function countFiles(dir: string): number {
  let n = 0
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) n += countFiles(join(dir, e.name))
    else n++
  }
  return n
}
```

- **只数文件，不数目录**（`files` 字段语义见 117：「搬动的文件数（目录不计数）」）。
- 不区分符号链接/设备文件：`e.isDirectory()` 为 false 的一切都 +1（symlink 计 1，不跟随）。
- 源目录不存在 → `readdirSync` 抛 → 外层 catch → `files = 0`（154-156）。
- 无深度上限、无排除名单：`node_modules` 之类会全量递归（当前 home 目录只有小 JSON 与日志，实际开销可忽略；`plugin-root` 预设若指向插件根同级则需注意）。

---

## 8 · trust（工作区记忆库信任门）

### 8.1 为什么用 `sha256(normalizeWorkspacePath)` 做文件名

```ts
// trust.ts:63-66
function markerPath(ws: string): string {
  const hash = createHash('sha256').update(normalizeWorkspacePath(ws)).digest('hex')
  return join(markersDir as string, `${hash}.json`)
}
```

| 方案 | 问题 |
|---|---|
| 单清单文件（`trusted.json` 数组） | 读-改-写竞态：两个进程同时 `/meow-trust` 会丢一条；需要锁或 CAS；文件大了要全量解析；损坏一个字节全表失效 |
| 每工作区一个文件（本方案） | 写入是 `writeFileSync(tmp)` + `renameSync`（原子，79-84）；O(1) 查询；并发登记互不干扰；单条损坏只影响该工作区 |

选哈希而非"路径转义成文件名"的原因：Windows 路径含 `:` `\` `/` 与保留字（`CON`、`NUL`）、长度上限 260——哈希把任意路径压成 64 hex，**恒定长度、字符集安全、大小写归一后同槽**。

同一哈希还天然实现"大小写不敏感 + 斜杠归一"：

```ts
// trust.ts:33-35
export function normalizeWorkspacePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}
```

`D:\Work\X`、`d:/work/x/`、`D:\work\x\\` 都落到同一 marker——与 `disabledWorkspaces` 匹配同口径（注释 30-32）。

### 8.2 marker JSON 逐字段

```ts
// trust.ts:37-42
interface TrustMarker {
  path: string
  trustedAt?: number
  trustedSource?: 'created-empty' | 'window-index-seed' | 'meow-trust'
  noticedAt?: number
}
```

| 字段 | 类型 | 何时写 | 语义 |
|---|---|---|---|
| `path` | string | 每次 `writeMarker` 必写 | **归一前的原始路径**（不是 hash），用于人工排查"这个 hash 是哪个目录" |
| `trustedAt` | number（epoch ms） | `trustWorkspace` | 存在且是 number = **已信任**（`isTrustedWorkspace` 的唯一判据，90） |
| `trustedSource` | 三枚举 | `trustWorkspace` | 登记来源，排障用 |
| `noticedAt` | number | `markExternalNoticeShown` | 外部库一次性提示已发 |

`readMarker` 只校验 `path` 是 string（71），其余字段靠使用点类型判断——`trustedAt` 不是 number 就当未信任。

### 8.3 `CREATION_DIR_IGNORE` 与 WAL/SHM

```ts
// trust.ts:111-133
/** 建库时刻的登记判定：memory.db 不存在即将由本插件创建——当时 .dsh-meow 目录
 *  为空/不存在才算「本机从零创建」；目录里已有任何文件（预置 PROJECT.md /
 *  sessions/ / memory.db.bak / 任意伪装）都不登记 → 未信任。
 *  注意本函数在 MemoryDb 构造**之后**调用（getDb 顺序），目录里必然已有刚建的
 *  memory.db 及其 WAL/SHM 运行残留——它们全在排除集里。真正的预置 memory.db
 *  走不到这里（文件存在 → getDb 判 creating=false → 本函数不被调用）。 */
const CREATION_DIR_IGNORE = new Set(['memory.db', 'memory.db-wal', 'memory.db-shm', 'memory.db.tmp', 'dream-debug.log'])

export function registerCreatedWorkspace(workspace: string, dir: string): void {
  if (markersDir === null) return
  if (isTrustedWorkspace(workspace)) return
  try {
    const dirPath = join(workspace, dir)
    if (existsSync(dirPath)) {
      for (const entry of readdirSync(dirPath)) {
        if (!CREATION_DIR_IGNORE.has(entry)) return // 目录非空（预置内容）→ 不登记
      }
    }
    trustWorkspace(workspace, 'created-empty')
  } catch {
    /* 判定失败不登记（fail-closed 只影响这一个新工作区，不影响既有信任） */
  }
}
```

**为什么必须忽略 WAL/SHM**：这函数在 `MemoryDb` 构造**之后**调用。SQLite 一旦打开写事务就会生成 `memory.db-wal` / `memory.db-shm`，调试日志也可能已落 `dream-debug.log`。不忽略的话，**本插件自己刚建的空库**会被自己的残留文件判成"预置内容"→ 永不登记 → 新工作区第一次用就进未信任态，`/meow-trust` 才能救。这是典型的"自证清白被自己的脚印绊倒"。

反方向的守卫同样重要：真正的预置 `memory.db` 根本走不到这里，因为 `getDb` 看到文件存在就判 `creating = false`，不会调 `registerCreatedWorkspace`。

### 8.4 `trustedSource` 三态分别何时写入

| 来源 | 写入点 | 触发场景 |
|---|---|---|
| `created-empty` | `registerCreatedWorkspace`（129） | `getDb` 新建 `memory.db` 且同目录（除忽略集）为空 |
| `window-index-seed` | `seedTrustedWorkspaces`（175） | apply 期从 `window-index.json` 播种（升级前打开过的工作区） |
| `meow-trust` | `trustCommandDefinition`（196）/ `trustWorkspace` 默认参数（99） | 用户手动执行 `/meow-trust` |

`trustWorkspace` 的幂等（102-103）：已有 `trustedAt` 直接返回 true，**不覆盖来源**——所以"先 seed 后手动 trust"仍记 `window-index-seed`。

### 8.5 `seedTrustedWorkspaces` 的安全含义

```ts
// trust.ts:156-178
export function seedTrustedWorkspaces(
  indexFile: string = join(activeHomeDir(), 'window-index.json'),
): { trusted: number; listed: number } {
  if (markersDir === null) return { trusted: 0, listed: 0 }
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(indexFile, 'utf8'))
  } catch {
    return { trusted: 0, listed: 0 }
  }
  if (parsed === null || typeof parsed !== 'object') return { trusted: 0, listed: 0 }
  const workspaces = new Set<string>()
  for (const ws of Object.values(parsed as Record<string, unknown>)) {
    if (typeof ws === 'string' && ws.length > 0) workspaces.add(ws)
  }
  let trusted = 0
  for (const ws of workspaces) {
    if (trustWorkspace(ws, 'window-index-seed')) trusted += 1
  }
  return { trusted, listed: workspaces.size }
}
```

**为什么不降低安全性**（三条论证）：

1. **数据源在 home 目录**（`activeHomeDir()/window-index.json`），与注册表同处一地。仓库作者能写工作区里的 `.dsh-meow/`，但碰不到 `~/.dsh-meow/window-index.json`——这文件只由本插件写（1435 的 `persistWindowIndex`、2165 的 `resolveWorkspaceForSession`）。
2. **只有"本机实际打开过"的工作区才会进索引**：条目来自真实 `session/event`（1434）或宿主 `sessionPersistence.list()` 的 cwd（2164）。要污染它，攻击者需要先让受害者在自己的机器上打开该工作区——此时"打开过"本身就是信任依据。
3. **播种是单向的、只增不减**：它把历史工作区从"未信任"提升为"信任"，不改变任何**新**工作区的默认值（仍未信任）。攻击面等价于"升级前版本的既有行为"——而升级前的版本**完全没有门**，所以播种只是"不倒退"，不是"新增信任"。

代价：若攻击者曾诱导用户在恶意仓库里打开过一次会话（旧版本无门时代），那条 cwd 会永久留在索引里，升级后被自动播种。这是**已知的、被接受的**历史遗留面——注释 1204-1208 明确"升级前本机实际打开过 = 已知可信，老用户零摩擦"。清理方式是删 home 目录里的 marker 文件（无 UI）。

### 8.6 `hasExternalNoticeShown` / `markExternalNoticeShown`

```ts
// trust.ts:135-154
/** 外部库一次性提示是否已发过（放注册表而非工作区 seen 文件——后者可预置）。 */
export function hasExternalNoticeShown(ws: string): boolean {
  if (markersDir === null) return true
  return typeof readMarker(ws)?.noticedAt === 'number'
}

export function markExternalNoticeShown(ws: string): void {
  if (markersDir === null) return
  try {
    const existing = readMarker(ws)
    if (existing === undefined) {
      // 未信任且从未登记：先落一个「仅记提示」的 marker，/meow-trust 时补 trustedAt
      writeMarker(ws, { path: ws, noticedAt: Date.now() })
    } else if (typeof existing.noticedAt !== 'number') {
      writeMarker(ws, { ...existing, noticedAt: Date.now() })
    }
  } catch {
    /* 提示记账失败 → 最坏情况下重复提示一次，不影响门本身 */
  }
}
```

| 点 | 说明 |
|---|---|
| 存储位置 | **注册表 marker**（home 目录），不是工作区的 `sessions/<id>.json` seen 痕迹——后者可随仓库预置，等于把"提示已发"这件事交给攻击者 |
| 一次性语义 | `noticedAt` 是 number 即不再提示；每工作区一次（跨会话、跨重启） |
| 门未启用 | `hasExternalNoticeShown` 返回 **true**（不提示），与 `isTrustedWorkspace` 的 fail-open 一致 |
| 与信任的关系 | **正交**：`noticedAt` 与 `trustedAt` 可各自独立存在。信任后 `trustWorkspace` 用 `{...existing, …}` 保留 `noticedAt`（104 注释"信任后不重发外部库提示"） |
| 写失败 | 最坏重复提示一次，不影响门 |

### 8.7 `isUntrustedMemoryWorkspace` 的判定链

```
isUntrustedMemoryWorkspace(ws)                      // trust.ts:94
└─ !isTrustedWorkspace(ws)                          // trust.ts:87
   ├─ markersDir === null  → return true（fail-open：门未启用，当已信任）
   └─ readMarker(ws)                                   // trust.ts:68
      ├─ 文件不存在/不可读/非 JSON          → undefined
      ├─ parsed 非对象 or path 非 string    → undefined
      └─ marker 存在
         └─ typeof marker.trustedAt === 'number'  → true（已信任）
            else → false（未信任：有 marker 但只有 noticedAt）
```

调用点与"活检查"性质：

| 调用点 | 行 | 门控效果 |
|---|---|---|
| 工具门控 `refuseRead` / `refuseWrite` | 1232 / 1238 | 读写全拒，文案指明 `/meow-trust` |
| pre-step 注入 | 1486 | 未信任 → 插一次性提示后**直接 return**（不读库） |
| turn-stopping 反思门 | 1718 | 未信任 → 不反思 |
| dream sweep 门控 `dreamSweepBlocked` | 1902 | 不进 sweep |
| `memory_dream` 工具 | `dream.ts:548` | 拒绝 |
| `/dream` 命令 | `dream.ts:614` | 拒绝 |

因为每次调用都重新读 marker 文件（无缓存），`/meow-trust` 后**下一轮即刻恢复**，无需重启或热重载（注释 1483-1485）。

---

## 9 · 两代迁移器

### 9.1 `migrate.ts`：PROJECT.md → SQLite

#### 触发条件与幂等

```ts
// migrate.ts:107-110
/** 执行迁移。返回导入条数；无需迁移返回 null。 */
export function migrateLegacy(db: MemoryDb, workspace: string, dir = '.dsh-meow'): number | null {
  const projectFile = join(workspace, dir, 'PROJECT.md')
  if (!db.isFresh() || !existsSync(projectFile)) return null
```

三重门：`isFresh()`（库刚建、无任何条目）+ 文件存在 + 调用点受 `resolved.autoMigrate` 控制（`index.ts:1545`）。只在**会话首条用户消息**时尝试（1540-1548），不是 apply 期。

#### 解析语法

```ts
// migrate.ts:74-100
function parseLegacy(text: string): { core: string[]; entries: Array<{ category: string; content: string }> } {
  const core: string[] = []
  const entries: Array<{ category: string; content: string }> = []
  let current: string | null = null // null = 核心区
  const lines = text.split(/\r?\n/)
  for (const raw of lines) {
    const line = raw.trimEnd()
    const sec = line.match(/^##\s+.+\(([a-z_]+)\)\s*$/)
    if (sec) {
      current = sec[1]
      continue
    }
    if (line.startsWith('- ')) {
      const content = line.slice(2).trim()
      if (!content) continue
      if (current) entries.push({ category: current, content })
      else core.push(content)
      continue
    }
    // 核心区里的非空非标题行（描述性段落）也收进 core
    if (!current) {
      const t = line.trim()
      if (t && !t.startsWith('#') && !t.startsWith('>') && !t.startsWith('=====')) core.push(t)
    }
  }
  return { core, entries }
}
```

| 语法 | 正则/规则 | 说明 |
|---|---|---|
| 分类标题 | `/^##\s+.+\(([a-z_]+)\)\s*$/` | **必须以小写分类名结尾的括号收尾**，如 `## 事实 (fact)`；`## 事实（fact）`（全角括号）不匹配 → 该节条目全部落核心区 |
| 条目 | 行首 `- `（连字符+空格） | `slice(2).trim()` 取内容；空内容跳过；`* ` / `• ` 不认 |
| 核心区判定 | `current === null` 时 | 首个 `## (xxx)` 之前的一切 |
| 核心区非条目行 | 非空、不以 `#`/`>`/`=====` 开头 | 描述性段落也导入 |
| 缩进/续行 | **不支持** | 多行条目只有第一行被收 |

#### 分类路由表

```ts
// migrate.ts:20-27
const CATEGORY_TO_LEVEL: Record<string, { level: Level; corrected?: number }> = {
  fact: { level: 'fact' },
  mistake: { level: 'lesson', corrected: 1 },
  preference: { level: 'user' },
  user_said: { level: 'project' },
  lesson: { level: 'lesson' },
  detail: { level: 'project' },
}
```

```ts
// migrate.ts:43-68
/** detail 含项目结构/接口信息 → project，否则细碎事实 → fact。 */
function routeDetail(content: string): Level {
  return /路径|仓库|端口|目录|结构|junction|文件|package\.json|\.dsh|node_modules|http|127\.0\.0\.1|api|ctx\.|插件|引擎|路由/i.test(
    content,
  )
    ? 'project'
    : 'fact'
}

/** user_said：被纠正语义 → lesson(corrected=1)，否则 project（原话保留）。 */
function routeUserSaid(content: string): { level: Level; corrected?: number } {
  return /纠正|教训|错了|错了|改口|拍板|确认/i.test(content)
    ? { level: 'lesson', corrected: 1 }
    : { level: 'project' }
}

function routeCategory(cat: string, content: string): { level: Level; corrected?: number } {
  switch (cat) {
    case 'detail':
      return { level: routeDetail(content) }
    case 'user_said':
      return routeUserSaid(content)
    default:
      return CATEGORY_TO_LEVEL[cat] ?? { level: 'fact' }
  }
}
```

| 旧分类 | 目标 level | 二次判定 |
|---|---|---|
| `fact` | `fact` | — |
| `mistake` | `lesson`，`corrected = 1` | — |
| `preference` | `user` | — |
| `user_said` | `project` | 含 `纠正|教训|错了|改口|拍板|确认` → `lesson(corrected=1)` |
| `lesson` | `lesson` | — |
| `detail` | `project` | 含路径/端口/结构/API 等关键词 → `project`，否则 `fact` |
| 未知分类 | `fact` | `?? { level: 'fact' }` 兜底 |
| 核心区行 | `soul` 或 `user` | 见下 |

`routeUserSaid` 的正则里 `错了` 出现两次（54 行）——无害重复，可视为笔误。

#### 核心区 → soul / user

```ts
// migrate.ts:102-105
function splitCoreLine(line: string): Level {
  // 含 AI/模型/我 行为语义 → soul；否则 user（红线/工作方式/环境事实归 user）
  return /ai|模型|我应该|作为|身份|自我|soul/i.test(line) ? 'soul' : 'user'
}
```

小写 `ai` 会匹配 `email`、`domain` 等含 `ai` 的英文词——**误判为 soul**。旧文件以中文为主，实际影响小，但是可复现的启发式缺陷。

#### 项目启发式

```ts
// migrate.ts:29-41
const PROJECT_HINTS: Array<[RegExp, string]> = [
  [/femwa|femo|femgen|fe4m/i, 'femo'],   // 匹配词保留 femwa/femGen（老 PROJECT.md 里的写法），输出名统一 femo
  [/meow-eyes|猫眼/i, 'meow-eyes'],
  [/meow-memory|memory-meow/i, 'meow-memory'],
  [/dsh-meow|dsh 本体|3080|3081|known-event|agentPreset|apiproxy/i, 'dsh'],
]

function guessProject(content: string): string {
  for (const [re, name] of PROJECT_HINTS) {
    if (re.test(content)) return name
  }
  return 'dsh'
}
```

**首个命中即返回**（数组顺序 = 优先级）；无法判定 → `'dsh'` 兜底（注释 13："dream 复核分拣"）。只有 `level ∈ {project, fact, lesson}` 才计算 project（125-126），`soul/user` 恒为 `null`。

#### importance 与写库

| 来源 | importance | corrected | project | created_at |
|---|---|---|---|---|
| 核心区行（119） | `3` | 默认 0 | 无 | 同一 `now` |
| 分类条目（127-135） | `1` | `routed.corrected ?? 0` | `guessProject(content)` 或 null | 同一 `now` |

`source_session: 'migration'` 用于事后分辨。

#### rename 成 `.imported`

```ts
// migrate.ts:139-145
  // 留底不删
  try {
    renameSync(projectFile, projectFile + '.imported')
  } catch {
    /* 改名失败不阻塞迁移 */
  }
  return imported
}
```

- 改名失败**仍然返回条数**（数据已入库）→ 下次 `isFresh()` 为 false，不会重复导入（幂等的真正保障是 `isFresh`，不是改名）。
- 文件名冲突（`.imported` 已存在）在 Windows 上 `renameSync` 会覆盖，在 POSIX 上也会覆盖——旧留底被新一次覆盖。因为只跑一次，实际不会发生。

### 9.2 `migrate-v0.ts`：多帧 zstd 会话日志手术

#### v1 的两个致命错误（历史）

`migrate-v0.ts:4-8` 逐字：

```
 * v1 的两个致命问题（真机实证）：
 *  1. zstdDecompressSync(whole file) 只解第一个 zstd 帧 —— dsh 的 .jsonl.zstd 是多帧容器
 *     （帧1=header 行、帧2+=事件批次），v1 于是"看不到"任何事件，files 恒 0（侥幸未写坏数据）；
 *  2. 写回时整体重压缩成单帧 —— 破坏 dsh 的 assertZstdHeaderFrame 物理校验，启动即
 *     "corrupt Zstandard session log"（独立脚本版就是这个原因写坏了 35 个文件，已全部从备份恢复）。
```

#### 常量

```ts
// migrate-v0.ts:25-32
const PLUGIN = 'meow-memory'
const META_SECTION_NAME = '__meta__'
const PLUGIN_MARKER = `"plugin":"${PLUGIN}"`
const MEMORY_KEY = '"memory":'
const SECTIONS_KEY = '"sections":['
const STATE_FILE = 'migrate-v0-state.json'
const ZSTD_MAGIC = 0xfd2fb528 // 4247762216 LE
const CHECKSUM_OPTIONS = { params: { [constants.ZSTD_c_checksumFlag]: 1 } }
```

| 常量 | 值 | 用途 |
|---|---|---|
| `ZSTD_MAGIC` | `0xfd2fb528`（LE 读 4 字节 = `28 b5 2f fd`） | 帧边界扫描起点 |
| `PLUGIN_MARKER` | `"plugin":"meow-memory"` | 明文预筛（压缩层找不到，必须先解压） |
| `MEMORY_KEY` | `"memory":` | 待搬迁成员 |
| `SECTIONS_KEY` | `"sections":[` | 插入目标 |
| `CHECKSUM_OPTIONS` | `ZSTD_c_checksumFlag: 1` | 与 dsh `CHECKSUM_OPTIONS` 一致 |

#### 帧边界扫描算法（逐字）

```ts
// migrate-v0.ts:68-109
export function scanFrames(buf: Buffer): Frame[] {
  const frames: Frame[] = []
  let offset = 0
  while (offset < buf.length) {
    const start = offset
    if (buf.length - offset < 4) throw new Error('torn frame header')
    if (buf.readUInt32LE(offset) !== ZSTD_MAGIC) throw new Error(`invalid frame magic at byte ${offset}`)
    offset += 4
    if (offset === buf.length) throw new Error('torn frame after magic')
    const descriptor = buf.readUInt8(offset)
    offset += 1
    if ((descriptor & 24) !== 0) throw new Error('reserved frame-header bit')
    const contentSizeFlag = descriptor >>> 6
    const singleSegment = (descriptor & 32) !== 0
    const checksum = (descriptor & 4) !== 0
    const dictionaryFlag = descriptor & 3
    const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
    const contentSizeBytes = contentSizeFlag === 0 ? (singleSegment ? 1 : 0) : 1 << contentSizeFlag
    const remainingHeaderBytes = (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
    if (buf.length - offset < remainingHeaderBytes) throw new Error('torn frame header fields')
    offset += remainingHeaderBytes
    for (;;) {
      if (buf.length - offset < 3) throw new Error('torn block header')
      const blockHeader = buf.readUIntLE(offset, 3)
      offset += 3
      const lastBlock = (blockHeader & 1) !== 0
      const blockType = (blockHeader >>> 1) & 3
      const blockSize = blockHeader >>> 3
      if (blockType === 3) throw new Error('reserved block type')
      const payloadBytes = blockType === 1 ? 1 : blockSize
      if (buf.length - offset < payloadBytes) throw new Error('torn block payload')
      offset += payloadBytes
      if (lastBlock) break
    }
    if (checksum) {
      if (buf.length - offset < 4) throw new Error('torn checksum')
      offset += 4
    }
    frames.push({ start, end: offset })
  }
  return frames
}
```

位域还原（zstd 帧头规范）：

| 位 | 含义 | 代码 |
|---|---|---|
| `descriptor & 24`（bit 3/4） | 保留位，必须为 0 | 79 |
| `descriptor >>> 6` | `Frame_Content_Size_flag`（2 bit） | 80 |
| `descriptor & 32` | `Single_Segment_flag` | 81 |
| `descriptor & 4` | `Content_Checksum_flag` | 82 |
| `descriptor & 3` | `Dictionary_ID_flag`（0/1/2/3 → 0/1/2/4 字节） | 83-84 |
| `contentSizeFlag === 0` | SS=1 → 1 字节，SS=0 → 0 字节 | 85 |
| 块头 3 字节 LE | `last=bit0`、`type=bit1-2`、`size=bit3+` | 91-95 |
| `blockType === 1`（RLE） | payload 只有 **1 字节** | 97 |

关键点：**扫描必须精确跳块**，不能用"找下一个魔数"的朴素搜索——压缩载荷里可能出现 `28 b5 2f fd` 的字节序列。这里逐块解析长度，是唯一定位可靠的算法。

```ts
// migrate-v0.ts:111-118
/** 逐帧解压整个容器，返回拼接明文（等价 zstd CLI -d -c）。
 *  导出共享：dream 的 resume 路由恢复（issue #36）读会话日志同用此解压器。 */
export function decompressAllFrames(buf: Buffer): Buffer {
  const frames = scanFrames(buf)
  const parts: Buffer[] = []
  for (const f of frames) parts.push(zstdDecompressSync(buf.subarray(f.start, f.end)))
  return Buffer.concat(parts)
}
```

#### 行手术：`migrateLine` 的 4 道防线

```ts
// migrate-v0.ts:224-262
function migrateLine(line: string): { line: string; changed: number; note?: string } {
  if (!line.includes(PLUGIN_MARKER) || !line.includes(MEMORY_KEY)) return { line, changed: 0 }
  let parsed: unknown
  try { parsed = JSON.parse(line) } catch { return { line, changed: 0, note: 'unparsable-line' } }
  const pre: MemoryHit[] = []
  collectPluginMemories(parsed, pre)
  if (pre.length === 0) return { line, changed: 0 }
  const preCanons = new Set(pre.map((p) => JSON.stringify(p.memory)))

  let out = line
  let changed = 0
  for (let guard = 0; guard < 10; guard++) {
    const loc = locateNextMemory(out)
    if (!loc) break
    if (loc.refusal) return { line, changed, note: 'refused:' + loc.refusal }
    let memVal: unknown
    try { memVal = JSON.parse(loc.valueText) } catch { return { line, changed, note: 'memory-value-unparsable' } }
    if (!preCanons.has(JSON.stringify(memVal))) return { line, changed, note: 'byte-structure-mismatch' }
    ...
```

| 防线 | 机制 | 失败 note |
|---|---|---|
| ① 廉价预筛 | 行内必须同时含 `"plugin":"meow-memory"` 与 `"memory":` | — |
| ② JSON 可解析 | `JSON.parse(line)` | `unparsable-line` |
| ③ 语义确认 | `collectPluginMemories` 递归找 `{kind:'plugin', plugin:'meow-memory', memory}` | （`pre.length===0` 静默返回） |
| ④ **字节结构校验** | 手写括号匹配取出的 `valueText` 再 `JSON.parse`，其 canonical 必须落在 `preCanons` 集合里 | `byte-structure-mismatch` |
| ⑤ 后置校验 | 改写后重新 `JSON.parse`，且 `collectPluginMemories` 必须为空 | `post-parse-failed` / `post-memory-remains` |

第 ④ 道是核心：字符串手术（不重新序列化整行）必须保证"我定位到的 `memory` 值"和"JSON 解析出的 memory 值"是同一份字节语义。canonical 比对（`JSON.stringify` 规范化）正好拦下"括号匹配错位但恰好合法"的情况。

`locateNextMemory` 的拒绝分支（186-216）：

| refusal | 条件 |
|---|---|
| `sections-array-but-no-key-after-memory` | `sections` 是数组，但 `memory` 之后找不到 `"sections":[` |
| `sections-before-memory` | `sections` 键出现在 `memory` 之前（插入点会错位） |

改写动作三态（243-252）：

| 形态 | 动作 |
|---|---|
| 有 `sections` 且 `form === 'snapshot'` | 在 `sections` 数组头插入 `{"name":"__meta__","text":<memory 值>}`，再删 `memory` 成员 |
| `form === 'notice'` | 直接删 `memory` 成员（通知没有 sections 概念） |
| 其他 | 放弃该行（`unsupported-form-…`） |

`removeMemberAt`（218-222）处理三种逗号情形：尾随逗号 / 前导逗号 / 唯一成员——避免留下 `{,"a":1}` 或 `{"a":1,}` 这类非法 JSON。

#### 为什么要"帧 1 单独"

```ts
// migrate-v0.ts:319-327
  // 帧级重编码（dsh encodeMaterialization 同构）：帧1 = header 行（独立、含尾\n），帧2 = 事件体
  // 明文行结构：lines[0] 必为 header 行（含尾随空元素——split 产物）。重建时保留原始行集合，
  // 仅确保 header 独立成帧、其余行合为一帧；行间 \n 与原文件一致（split/join 抵消）。
  const headerLine = outLines[0] ?? ''
  const bodyText = outLines.length > 1 ? outLines.slice(1).join('\n') : ''
  const headerFrame = compressFrame(Buffer.from(headerLine + '\n', 'utf8'))
  const frames: Buffer[] = [headerFrame]
  if (bodyText.length > 0) frames.push(compressFrame(Buffer.from(bodyText, 'utf8')))
  const outBuf = Buffer.concat(frames)
```

dsh 的 `assertZstdHeaderFrame` 校验"**第一帧解压后只有一行 header（含尾 `\n`）**"。v1 把全部内容压成单帧 → 第一帧里混入事件行 → 启动报 `corrupt Zstandard session log`。v2 严格两帧：帧 1 = `header\n`，帧 2 = 其余行（`join('\n')` 后**不带**尾 `\n`，因为 split 产物最后一个空元素已承担）。

副作用：**多帧结构被压平成 2 帧**。原文若有很多事件帧，改写后只剩 2 帧——这是可接受的（dsh 只校验第一帧，其余帧内容等价），但**帧数信息丢失**，反查时不能依赖帧数。

#### checksum、原子替换、备份、幂等

```ts
const compressFrame = (input: Buffer): Buffer => zstdCompressSync(input, CHECKSUM_OPTIONS)   // :120
```

| 机制 | 实现 | 行 |
|---|---|---|
| checksum | 每帧带 `ZSTD_c_checksumFlag=1`（与 dsh 一致；不带会被判格式不符） | 32、120 |
| 原子替换 | 写 `file + '.migrated.tmp.zst'` → `renameSync(tmp, file)` | 329-331 |
| 备份 | `$DSH_HOME/pre-migrate-backup/<relative(home,file)>`；`!existsSync(backup)` 才 `copyFileSync`（**不覆盖首次备份**） | 285-289、315-317 |
| 越界备份 | `relative(home,file)` 以 `..` 开头（文件不在 home 下）→ 落到 `file + '.pre-migrate.bak'` 同目录 | 287 |
| 幂等置位 | `errors.length === 0` 才写 `{migrated:true, migratedAt, files, lines}` | 366-372 |
| 失败重试 | 有错误 → **不置位** → 下次启动重跑（已迁移的文件因 `raw.includes(PLUGIN_MARKER)` 为假而快速跳过） | 373-375 |
| 扫描范围 | `<DSH_HOME>/sessions/*/<sid>/session.jsonl.zstd` + `<DSH_HOME>/archived-sessions/*/…` | 266-283 |
| 提前退出 | `state.migrated === true` → `{ran:false, reason:'already-migrated'}` | 340 |
| home 缺失 | `!existsSync(home)` → `no-home` | 342-345 |

```ts
// migrate-v0.ts:365-375
  // 置位门槛：全部干净（无迁移对象 OR 全成功且零错误）才置 true；有错误 -> 不置位，下次启动重试
  if ((report.errors?.length ?? 0) === 0) {
    writeMigrateState({
      migrated: true,
      migratedAt: new Date().toISOString(),
      files: report.filesMigrated,
      lines: report.linesMigrated,
    })
  } else {
    log(`meow-memory migrate-v0: ${report.errors!.length} file(s) failed; NOT setting migrated flag (will retry next boot)`)
  }
```

状态文件位置：`activeHomeDir()/migrate-v0-state.json`（46-48）——**动态取**，用户切全局目录后标记跟着走（随目录搬迁）。

---

## 10 · 日志与自清理

### 10.1 日志清单

| 文件 | 位置 | 写入点 | 内容格式 |
|---|---|---|---|
| `perf.log` | `activeHomeDir()` | `perf()` 140-148；`perfEvent()` 150-158 | `[ISO] <msg>`；事件吞吐每 5s 一条 `evt total=N elapsed=Xs rate=Y/s` |
| `perf.log.old` | 同上 | `renameSync(perf.log → perf.log.old)` | 上一代（只保一代） |
| `settings-register-error.log` | 同上 | 1086-1088 | `[ISO] <msg 含 stack>` |
| `apply-error.log` | 同上 | 609-611 | `[ISO] <e.stack ?? e.message>` |
| `settings-diag.log` | 同上 | 878、907、919、926、951、954、963、971、1110 | 见 §4.5；**不在清扫白名单** |
| `migrate-v0-state.json` | 同上 | 58-62 | 状态，非日志 |
| `window-index.json` | 同上 | 2214-2229 | sid→workspace 映射 |
| `dream-debug.log` | `<ws>/<projectDir>/` | 1406、1537、1622、1690 | dream/命中链排障 |
| `home-dir.json` | `<home>/` | `home-dir.ts:196-200` | 迁移标记 |

`perf` 的健壮性（141-147）：整个函数体 `try/catch` 吞掉一切——**日志失败不阻塞**。`perf()` 每次都动态 `activeHomeDir()`（142 注释："全局目录热切换后下一笔即落新目录"）。

```ts
// index.ts:136-158
let applyCount = 0
let evtCount = 0
let perfBoot = Date.now()
let lastPerfLog = Date.now()
function perf(msg: string): void {
  try {
    const file = join(activeHomeDir(), 'perf.log') // 动态取：全局目录热切换后下一笔即落新目录
    mkdirSync(dirname(file), { recursive: true })
    appendFileSync(file, `[${new Date().toISOString()}] ${msg}\n`)
  } catch {
    /* 日志失败不阻塞 */
  }
}
/** 事件吞吐统计：每 5 秒落一条（同步追加，不阻塞）。 */
function perfEvent(): void {
  evtCount++
  const now = Date.now()
  if (now - lastPerfLog >= 5000) {
    const elapsed = (now - perfBoot) / 1000
    perf(`evt total=${evtCount} elapsed=${elapsed.toFixed(1)}s rate=${(evtCount / Math.max(elapsed, 0.001)).toFixed(1)}/s`)
    lastPerfLog = now
  }
}
```

`applyCount` 是模块级累加（136）——**热重载不重置**（模块只初始化一次）。日志里 `apply #N` 的 N 异常跳跃/重复，说明 handler 叠加（注释 134-135）。

### 10.2 `sweepHomeLogs`：白名单 + 48h + 5MB 轮转

```ts
// index.ts:165-199
const LOG_RETENTION_MS = 48 * 60 * 60 * 1000
const PERF_LOG_ROTATE_BYTES = 5 * 1024 * 1024
const HOME_LOGS = ['perf.log', 'perf.log.old', 'settings-register-error.log', 'apply-error.log']

/** 启动清扫：白名单日志距上次写入超 48h 的删除；perf.log 超 5MB 轮转成 .old
 *  （覆盖上一代，历史保一代）。只在 apply（启动/热重载）时跑——废弃日志只有
 *  进程都停了才会变老，下次启动清扫即完备；disabled 时不跑。dir/now 参数化供
 *  测试隔离（测试绝不触真实全局目录）。返回值交调用方落 perf，自身零副作用日志。 */
export function sweepHomeLogs(dir = activeHomeDir(), now = Date.now()): { swept: string[]; rotated: boolean } {
  const swept: string[] = []
  const cutoff = now - LOG_RETENTION_MS
  for (const name of HOME_LOGS) {
    if (!name.endsWith('.log')) continue // 防御断言：名单误配也只可能是 .log
    try {
      const file = join(dir, name)
      if (statSync(file).mtimeMs < cutoff) {
        unlinkSync(file)
        swept.push(name)
      }
    } catch {
      /* 不存在/占用/权限：跳过 */
    }
  }
  let rotated = false
  try {
    const cur = join(dir, 'perf.log')
    if (statSync(cur).size > PERF_LOG_ROTATE_BYTES) {
      renameSync(cur, join(dir, 'perf.log.old')) // 覆盖上一代（MOVEFILE_REPLACE_EXISTING）
      rotated = true
    }
  } catch {
    /* 不存在（刚被 48h 清掉）/被另一实例占用：跳过，下次启动再轮转 */
  }
  return { swept, rotated }
}
```

| 规则 | 细节 |
|---|---|
| 白名单精确点名 | 绝不 glob：`~/.dsh-meow` 下还住着 `window-index.json`、`migrate-v0-state.json(.bak)`、`prompts/`（注释 161-164） |
| `.log` 防御断言 | 名单误配也不会误删非日志（177） |
| 48h 判据 | **文件 mtime**（append 天然维护，恒等于最后一行时刻，零解析） |
| 双实例安全 | 活跃实例持续刷新 mtime → 天然防误删活日志 |
| 轮转 | `perf.log` > 5MB → 覆盖 `perf.log.old`（只保一代） |
| 执行时机 | 只在 `apply`（1198），`disabled` 时不跑（1189 早退） |
| 单文件失败 | 静默跳过，下次启动再试 |

**盲点**：`settings-diag.log` 与 `dream-debug.log` 不在白名单 →
- `settings-diag.log` 永不清理（每次 apply 都追加 dump，含 3KB schema JSON）；
- `dream-debug.log` 住在**工作区**里，每轮 pre-step / turn-stopping 都追加 → 长期工作区会积累几十 MB，且它是 `.dsh-meow` 目录里的"非忽略集"文件（`CREATION_DIR_IGNORE` 里有 `dream-debug.log`，所以不影响信任判定，但**会阻碍"纯空目录"判定**——实际上忽略集包含它正是为了这个）。

### 10.3 `apply-error.log` 的堆栈格式

```ts
appendFileSync(errFile, `[${new Date().toISOString()}] ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`)
```

- 单行记录：`[ISO] <完整 stack>`（stack 自带换行，因此实际是多行块）。
- 非 Error 抛出（字符串/对象）→ `String(e)`。
- 与 `settings-diag.log` 的 `write rejected` 区分：后者是**设置写入**被拒，前者是 **fiber 启动**失败。

---

## 11 · dispose

### 11.1 逐项清理对象

```ts
// index.ts:2071-2103
ctx.on('dispose', () => {
  for (const dispose of toolDisposers) {
    try {
      dispose()
    } catch {
      /* 注销失败不阻塞 */
    }
  }
  for (const dispose of routeDisposers) {
    try {
      dispose()
    } catch {
      /* 注销失败不阻塞 */
    }
  }
  for (const dispose of commandDisposers) {
    try {
      dispose()
    } catch {
      /* 注销失败不阻塞 */
    }
  }
  clearTimeout(routeTimer)
  clearTimeout(commandTimer)
  stopDream()
  disposeDreamHeartbeats() // 热重载不残留 dream 租约心跳定时器
  broadcast.dispose()
  try {
    closeAllDbs()
  } catch {
    /* 关库失败不阻塞清理链 */
  }
})
```

| 清理对象 | 收集点 | 内容 | 漏掉会怎样 |
|---|---|---|---|
| `toolDisposers` | 1226，push 于 1246 / 1265 / 1294 / 1303 | 4 个 `memory_*` 工具的 disposer、guide `section()` 的 disposer、`clearTimeout(guideTimer)` | 热重载后工具**重复注册**同名 → 抛异常 → 新 apply 中断（注释 1223-1225）；guide 段重复 insert 抛错 |
| `routeDisposers` | 1916，push 于 1936 | 三条路由的 `ctx.effect` disposer | 路由残留 → 下次 apply `duplicate` 报错（注释 1914-1915） |
| `commandDisposers` | 2040，push 于 2048 / 2056 | `/dream`、`/meow-trust` 的 effect disposer | 命令重复注册 / 旧闭包残留（旧 `ctx` 已死，命令仍指向它） |
| `routeTimer` / `commandTimer` | 1917 / 2041 | 1s×20 重试定时器 id | 定时器继续跑，重新注册到已销毁的 ctx → 抛错/warn 刷屏 |
| `stopDream` | 1903 | `scheduleDream` 返回的停止函数 | 扫描定时器叠加：热重载 N 次就有 N 个 sweep 并发 → dream 重复触发（注释 1051-1053 明确"dispose 未必清理旧 setInterval"是历史根因） |
| `disposeDreamHeartbeats` | `dream.ts:389` | 所有 dream 租约心跳 `setInterval` | 心跳定时器泄漏，对已释放租约持续 touch（`changes=0` 空转），进程退出前不释放 |
| `broadcast.dispose` | 1250 创建 | SSE 长连接与内部 `setInterval` | SSE 连接不关、客户端收到已死插件的推送；句柄泄漏 |
| `closeAllDbs` | `db.ts` | 所有 `MemoryDb` 句柄 | SQLite 句柄泄漏 + WAL 不 checkpoint；Windows 上文件被占用 → 备份/删除失败 |

### 11.2 顺序为何如此

1. **先注销对外注册（tools/routes/commands），再停内部定时器**：避免"注销瞬间事件触发回调"的竞态窗口。
2. **`stopDream` 先于 `disposeDreamHeartbeats`**：调度器停了才不会在心跳清空后新起一轮。
3. **`closeAllDbs` 最后**：前面所有清理都可能写库（如 dream 收尾落 `last_dream_time`），先关库会让这些写失败。
4. **每项独立 `try/catch`**：一处失败不阻断后续——但代价是**静默降级**（日志都没有）。

### 11.3 未登记进 dispose 的状态（漏洞面）

| 残留 | 后果 |
|---|---|
| `firstUserHandled`（1446） | 每次 apply 重建，无害（新 Set） |
| `isPluginTurn` / `turnHadMessage` / `lastWindowWrite`（1310-1312） | 同上，随 apply 作用域重建 |
| `delegateRestore`（1775） / `reflectQueuedTurn`（1646） | 同上 |
| **`proto.describe` / `proto.write` 的壳**（1005、1038） | **进程级，永不卸载**（`__meowValueRefresh` 标记永久为 true）→ 热重载后新 fiber 不再装壳，但旧壳闭包仍引用**旧的** `settingsGet` / `ctx` / `config`。旧 `ctx` 已 dispose，`hotSwitchHomeDir(ctx, …)` 里的 `ctx.logger` 仍在用 → 日志写到已销毁 logger（多数实现仍能写，但语义已错） |
| `setMemoryToolGate` 的闭包（1229） | 被 `tools.ts` 模块级变量持有，热重载后指向旧 `resolved`/旧 `projectDir`，直到新 apply 覆盖（覆盖发生于 1229，早于工具注册，所以实际安全） |
| `windowIndex`（2179） | **模块级**，热重载不重置 → 旧条目保留（也算一种"自愈"，但换个工作区打开后会漂移，见 §12） |
| `markersDir`（`trust.ts:45`） | 模块级，热重载后仍是旧 home 的注册表路径，直到新 apply 的 `enableWorkspaceTrust()`（1209）覆盖 |
| `applyCount` / `perfBoot` / `lastPerfLog` | 模块级，热重载后 `elapsed` 从进程启动算起（语义正确，因为是进程级吞吐） |

### 11.4 `enabled: false` 时 dispose 监听器不存在

`applyInner` 在 1189-1192 早退：

```ts
if (!resolved.enabled) {
  ctx.logger.info('meow-memory: disabled by config')
  return
}
```

此时 **`ctx.on('dispose')` 还没注册**（2071 在后）。后果：没有资源需要清理（工具/路由/命令都没注册），所以**当前无害**。但如果未来在 1189 之前加了任何全局副作用（比如 1163 的 `liveConfigReader` 持有引用、1209 的 trust 启用——注意 **1209 在 1210 之后才有 return 吗？不，1209 在 1210 之后、1189 之前？** 实际顺序：1189 早退发生在 1185 home 切换之后、1202 `loadWindowIndex` 之前）。

精确地说，早退时**已经发生**的副作用：
- 1185 `switchHomeDir`（已执行，可能搬了目录）——**需要清理吗？不需要，这是期望行为**（注释 1183-1184："disabled 检查之前执行：插件停用时配置变更也要生效"）。
- `sourceReady` Promise、settings 命名空间注册（1060）——命名空间注册走 `ctx.inject` 的子 fiber，fiber dispose 由宿主管，**不是本 dispose 的职责**。
- 1118-1149 的 `proto.write` 探针——**进程级泄漏**（同 §11.3）。

这是可接受的（禁用态的插件也在宿主里留下了一个原型壳），但值得记录。

---

## 12 · ⚠ 疑点

### 12.1 原型改写对宿主的影响面（高）

| 疑点 | 证据 | 风险 |
|---|---|---|
| `proto.describe` / `proto.write` 是**服务单例原型**，改它影响所有命名空间 | 1005、1038 直接 `proto.describe = …` | 其他插件的 `describe()` 也会穿过本壳（虽然只改 `ns === 'meow-memory'` 行，但**每次调用都多一层函数 + try/catch + Array.find**） |
| 多个插件都装 describe 壳时，**包装顺序决定行为** | 各自 `proto.__xxx !== true` 幂等标记互不感知 | 后装者包住先装者；若先装者返回非数组（旧版对象形态），后装者 `Array.isArray(rows)` 为假 → 静默不修正 |
| 壳**永不卸载**，且 `__meowValueRefresh=true` 永久 | 1003-1004 | 热重载后旧壳闭包持有已 dispose 的 `ctx`。`hotSwitchHomeDir(ctx, config, settingsGet)`（1045）在写入时调 `ctx.logger.info` → 已销毁 ctx 的 logger |
| 探针 `__writeProbe` / `__editProbe` 同样永久 | 869、911、1127 | 只能装一次；先装的是**最早那个 fiber**，后续 reload 的改进版本不会生效（除非改代码里的标记名） |
| 三层壳叠加（writeProbe → meowWriteHook → describe 壳） | 865、1036、1005 | 一次 write 经过 2 层包装 + 1 层 describe 调用（describe 壳在 `hotSwitchHomeDir` 里间接调 `settingsGet` → 又调 describe）→ 写路径开销 = O(全命名空间 describe) |

### 12.2 250ms 等待的竞态（中高）

| 场景 | 结果 |
|---|---|
| settings ≤250ms 就绪 | 正常 |
| settings 5.5s 才就绪（注释 700 实测值） | `resolved` 按 patch 层算；热字段靠后续读取纠正；`promptLang` 靠 `refreshPromptLang` 纠正；**`guide` 文本、工具描述、`projectDir`、`enabled`、`delegate` 不纠正** |
| patch 层 `enabled:false`、user 层 `true` | 1189 早退 → 整块不启动，设置页对它完全失效 |
| `sourceWaitArmed` 为 false（`ctx.inject` 本身不存在） | 不等待，直接按 patch 层跑（1080 注释） |
| 0.1.7 且 describe 壳装配失败 | `markSourceReady` 永不调用 → 等满 250ms；`settingsGet` 恒 undefined → 全按 patch 层 |

`liveConfigReader` 的 `lastAt` 无条件刷新（745）是更深一层竞态：**高频读取会让配置改动饿死**（§2.6 第 3 点）。当前消费点间距够大，但这是隐式约束，不是设计保证。

### 12.3 window-index 与真实会话漂移（中）

| 漂移源 | 机制 | 后果 |
|---|---|---|
| 只增不减 | `persistWindowIndex` 只 `merged[sid] = ws`，从不删（2224） | 文件单调增长；删除的工作区条目永久残留 |
| 无锁读-合并-写 | 2214-2229：读 JSON → 合并 → `writeFileSync` | 两实例并发写 → 后写覆盖前写，丢条目；进程崩溃在写一半 → JSON 截断 → 下次 `readFileSync` 抛 → **整份索引丢失**（catch 后从 windows 表重建，但仅限该次 load 能触及的 workspace） |
| 目录已删 | `resolveWorkspaceForSession` 直查返回不校验 `existsSync`（2154-2155） | 返回不存在路径 → `getDb` 会**新建** `.dsh-meow/memory.db`（若上游没做 `existsSync` 守卫；POST 路径 1994 直接 `getDb(ws, …)`）→ 在已删目录路径上重建库 |
| 会话迁移/换机器 | sid 稳定但 cwd 变 | 直查命中旧 cwd → 读写错库 |
| `loadWindowIndex` 只 merge 不 clear | 2189-2194 | 热切换 home 后新旧 index 混合（注释 2175-2177 说"merge 进内存"是期望，但旧条目不清 → 跨 home 脏数据） |

### 12.4 copy 模式留下源目录 → 双份数据（中高）

| 问题 | 细节 |
|---|---|
| 双份写入 | `copy` 后 `active` 指向新目录，但**旧目录仍在**。若另一 dsh 实例仍用旧目录（注释 778 明确提醒"若多个 dsh 实例共享旧目录，请同步修改"），两实例各写一份 → `memory.db` 是 per-workspace 的（不受影响），但 `window-index.json`、`perf.log`、`migrate-v0-state.json` **永久分叉** |
| 备份/恢复歧义 | 用户手动删旧目录时若新目录 copy 不完整（`force:false, errorOnExist:false` + rmdir 失败）→ 数据丢失 |
| `files` 计数误导 | `files` 是**源**文件数，不是复制成功数——copy 失败时仍报 N |
| 指针与标记不同步 | 指针写成功、`home-dir.json` 写失败 → 用户看不到迁移记录但实际已切 |

### 12.5 `fiber.state` 数字硬编码（中）

```ts
const state = (ownerCtx as unknown as { fiber?: { state?: number } }).fiber?.state
if (state === 4 || state === 5) return
```

- 4/5 是**按值镜像** cordis `FiberState`（注释 681）。枚举顺序一旦调整（如插入新状态），保护静默失效：dispose 中回填 source → `onChange` → `hotSwitchHomeDir` 在已销毁 ctx 上异步搬目录。
- 更稳的写法是 `state >= 4` 或导入枚举；但那样又引入宿主版本耦合。当前是"两害相权"的选择，需要在升级时人工核对。
- 同类硬编码还有 `trust.ts` 无、`migrate-v0.ts` 无——只有这一处。

### 12.6 `delegate.effort` 不在 schema（中）

| 事实 | 位置 |
|---|---|
| schema 的 `delegate` 只声明 `model` | 280-286 |
| `validateConfigUserLayer` 却校验 `delegate.effort` | 369 |
| `CONFIG_DEFAULTS.delegate` 含 `effort: ''` | `defaults.ts:43` |
| `resolveConfig` 读 `dg.effort` | 476 |

推论：0.1.7 的 base 视图是"宿主按 schema 键投影"，`effort` **不在 schema → 会被剥掉**。所以设置页"恢复默认"写入 `effort: ''` 后，base 里看不到它，用户无法在 UI 上回显/编辑该字段——只能靠 patch 层或手编 yaml。行为上没错（`''` → `undefined` → 剥离），但**schema 与 defaults/validate 三者不一致**，是明显的演化残留。

### 12.7 其他

| 疑点 | 位置 | 说明 |
|---|---|---|
| HTTP 超限返回 500 而非 413 | 2126-2128 | 客户端无法区分"太大"与"太烂" |
| `readJsonBody` 在非 EventEmitter 上永不 settle | 2120-2144 | `r.on?.()` 全 no-op → Promise pending → 请求挂住（无超时） |
| `settings-diag.log` 无清理 | 167 白名单 | 每次 apply 追加 3KB+ schema JSON，永不删 |
| `routeUserSaid` 正则 `错了` 重复 | `migrate.ts:54` | 无害笔误 |
| `splitCoreLine` 的 `ai` 匹配 `email` | `migrate.ts:104` | 英文词误判为 soul |
| `migrate-v0` 把 `memory` 复制进 `sections.__meta__` | 245 | 会话日志体积近似翻倍（原 `memory` 值被复制一份，`memory` 成员删除 → 净增 meta 包装 + 重复一次内容？实际是**移动**：改写后 `memory` 被删、`sections` 里新增同内容 → 净增约 40 字节包装，不是翻倍） |
| `migrate-v0` 压平帧数 | 319-327 | 原 N 帧 → 固定 2 帧 |
| `windowIndex` 模块级不随 dispose 清 | 2179 | 跨 apply 保留（有意），但跨 home 切换会混合 |
| `ensureV0SessionsMigrated` fire-and-forget | 1218-1220 | 与 apply 并发跑；若用户立刻操作会话，可能读到迁移中的文件（原子 rename 兜底，读到的是旧或新，不会是半截） |
| `hotSwitchHomeDir` 的 `Promise.resolve().then` 无 await | 797-812 | 保存链路不阻塞（有意）；但两次快速保存可能触发两次并发搬移 → `switchHomeDir` 无并发保护（`active` 读改写竞态） |

---

## 附录 A · 装配自检清单（按日志判断）

| 日志行 | 含义 | 缺失说明 |
|---|---|---|
| `meow-memory: config resolved (sourceReady=…)` | 配置解析完成 | apply 死在 1158 之前 |
| `meow-memory: disabled by config` | enabled=false 早退 | 正常 |
| `meow-memory: memory_remember/search/read/update + memory_dream registered` | 工具注册完成（1266） | 死在工具注册 |
| `meow-memory: guide section registered into system prompt` | systemPrompt 挂载成功（1295） | 服务 20s 未就绪 |
| `meow-memory: dream scheduled (idle …)` | 调度器起来了（1904） | 死在 1903 前 |
| `meow-memory: /dream user command registered` | 命令注册成功（2049） | commands 服务缺失 |
| `meow-memory: workspace trust gate on (seeded X/Y from window-index)` | 信任门启用+播种（1212） | 注册表目录建不了（fail-open） |
| `meow-memory: connection 服务不可用，/meow-memory/* 路由降级为环回 fence` | 鉴权降级（1931） | 0.2.x 常态 |
| `apply #N pid=…`（perf.log） | apply 计数 | N 跳号 = handler 叠加 |

## 附录 B · 关键常量速查

| 常量 | 值 | 位置 |
|---|---|---|
| `SETTINGS_NS` | `'meow-memory'` | `index.ts:303` |
| `SETTINGS_SOURCE_WAIT_MS` | `250` | 697 |
| `LOG_RETENTION_MS` | `48h` | 165 |
| `PERF_LOG_ROTATE_BYTES` | `5MB` | 166 |
| `SETTINGS_SOURCE_WAIT_MS`（作节流） | `250`（1163 传入 liveConfigReader） | 1163 |
| `MAX_REFLECT_TRACKED` | `512` | 1647 |
| `MAX_DELEGATE_TRACKED` | `512` | 1776 |
| 窗口写节流 | `5000ms` | 1427 |
| 事件吞吐落盘间隔 | `5000ms` | 153 |
| 命令/路由/指南重试 | `20 × 1000ms` | 1285 / 2028 / 2064 |
| HTTP body 上限 | `65_536` | 2118 |
| `ZSTD_MAGIC` | `0xfd2fb528` | `migrate-v0.ts:31` |
| `DEFAULT_RULES_REVIEW_DAYS` | `2` | `defaults.ts:20` |
| `guide` section order | `130` | 1292 |
| 信任哈希 | `sha256(normalizeWorkspacePath)` | `trust.ts:64` |
