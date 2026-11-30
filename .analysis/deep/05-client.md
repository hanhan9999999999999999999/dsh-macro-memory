# 第 5 章 客户端：在没有 DOM 契约的宿主上长出界面

meow-memory 的服务端可以在 apply 时拿到自己想要的每一样东西：config、DB、工具注册表、prompt 装配点。
客户端没有这种待遇。DSH 的桌面端 UI 是 React + CSS Modules，**没有任何一处承诺类名、结构或数据属性稳定**：

- 类名是 `[hash]_[local]` 的哈希产物（`Rows.module.css` → `2s3f1_sessionRow`），升级一次就换；
- 会话行 DOM 上没有 `data-session-id`，插件拿不到"这一行是哪个会话"；
- 消息行的渲染是 React 条件渲染，折叠状态下的 think/tool 内容**根本不在 DOM 里**；
- 注入的 context 节点在 0.2.x 被 `chat-visibility.ts` 排除出可见流，连"自己的行"都没有。

本章讲的 18 个文件（约 4,955 行，含注释与空行）就是在这四条前提下把界面做出来的全部手法。产物是一个 UMD bundle，通过 `window.__ModuleLoader__.load` 注册进宿主；宿主只认一个 `apply(ctx)` 导出和一个 `inject` 声明，其余全是插件自己的事。

一句话概括这层工程的性质：**它不是"调用宿主的 UI API"，而是"用快照算语义、用 DOM 找落点、用幂等对抗重渲染"。** 三者缺一不可——

| 支柱 | 解决什么 | 失效后果 |
|---|---|---|
| 快照（ConversationSnapshot） | 知道"该折叠什么" | 算不出组，界面不出现（fail-closed，不报错） |
| DOM 锚点（data 属性 / 哈希类名 / fiber） | 知道"插在哪" | 找不到就跳过（fail-open），功能静默消失 |
| 幂等（只写差异值、只建一次节点） | 不被 MutationObserver 自激、不被 React 冲掉 | 自循环 → 横条闪烁、点击丢失 |

---

## 5.1 模块图：18 个文件、两条依赖脊、一个装配顺序

### 5.1.1 文件职责表

> 行数为 `read` 视角的总行数（含注释/空行）。文件名前缀 `client-` 是打包器给客户端 entry 加的；源码内部 import 用的是去掉前缀后的名字（例如 `import { computeFoldGroups } from './client-fold.ts'`）。

| 文件 | 行数 | 职责 | 关键导出 |
|---|---|---|---|
| `client-client.ts` | 944 | **入口**：`inject` 常量、`apply()`、两个 slot 组件（`MemoryFoldDock` / `DelegateVanishDock`）、折叠 DOM 层、注入折叠层、turn 导航隐藏 | `inject`、`apply`、`MemoryFoldDock`、`mountMemoryFoldView` |
| `client-fold.ts` | 460 | **纯计算**（零 DOM）：识别反思/dream 轮、算组范围、数记忆调用、横条文案、工具详情、注入组识别、时钟格式 | `computeFoldGroups`、`computeInjectionGroups`、`foldLabel`、`memoryTurnNumbers`、`toolCallDetail`、`blocksToText`、`formatInjectionClock` |
| `client-conversation-dom.ts` | 13 | DOM 作用域工具：只在"本视图实例"的消息流里找元素 | `chatFlows`、`flowElements` |
| `client-dream-icon.ts` | 313 | 会话列表小月牙（三态）+ React fiber 读 session id | `startDreamIconManager`、`applyDreamIcons`、`mergeIconStates`、`readSessionId`、`MOON_SVG`、三个属性常量 |
| `client-dream-events.ts` | 152 | dream 状态**共享 60s 轮询 + 快照 diff**（替代三路 SSE） | `subscribeDreamEvents`、`pollDreamEventsOnce` |
| `client-dream-skip.ts` | 469 | 会话「…」菜单的"记忆参与"项 + 三档门控面板（插件自有 DOM） | `startDreamSkipManager`、`injectSkipItem`、`resolveMenuSessionId`、`participationLabel` |
| `client-delegate-notice.ts` | 373 | delegate 打点气泡（状态化文案）+ dream 状态表 | `startDelegateStateSync`、`computeDelegateNotices`、`applyDelegateNotices`、`onDelegateStateChange` |
| `client-delegate-vanish.ts` | 220 | header 子代理行隐身 + lineage trigger 隐藏 | `computeVanishDecision`、`applyVanishDom`、`startVanishObserver`、`SENTINEL_ATTR` |
| `client-menu-dream.ts` | 142 | `/` 指令菜单里 dream 行换官方脸（图标+中文名+短描述） | `startMenuDreamFace` |
| `client-settings-page.ts` | 822 | 设置页「喵记忆」分区（React，唯一走 slot 的 UI） | `applySettingsPage`、`MemorySettingsSection`、`parseSuppressWindows`、`probeMutationRejection` |
| `client-core.ts` | 367 | i18n 核心：locale 服务探测/注册、回退链、晚到重试、`t()` | `installI18n`、`t`、`onUiLocaleChange`、`getUiLocale`、`NS` |
| `client-keys.ts` | 128 | 键集真源（96 键），编译期双向校验 | `UI_KEYS`、`UiKey`、`missingKeys`、`extraKeys` |
| `client-zh.ts` / `client-en.ts` / `client-pt-br.ts` | 124 / 135 / 126 | 三语字典，各 96 键 | `zh`、`en`、`ptBr` |
| `client-defaults.ts` | 68 | 出厂默认（host/client 共用，禁 import 宿主依赖） | `CONFIG_DEFAULTS`、`factoryDefaultOf` |
| `client-source.ts` | 48 | 生产者身份（v4 会话格式准入） | `PLUGIN_KIND`、`isMeowSource` |
| `client-i18n-replay.ts` | 51 | 纯 DOM 界面的语言切换重放注册表 | `registerUiReplayer`、`replayUiForLocale` |

### 5.1.2 依赖图：一条数据脊 + 一条文案脊

```
                        ┌──────────────────────┐
                        │   client-client.ts   │  ← 入口 / apply()
                        └───┬───────┬───────┬──┘
      ┌─────────────────────┘       │       └────────────────────┐
      ▼                             ▼                            ▼
 client-fold.ts            client-dream-icon.ts          client-settings-page.ts
 (纯计算)                   client-dream-skip.ts          (React, slot)
   │  ▲                       delegate-notice.ts            │
   │  │                          │                          ▼
   ▼  │                          ▼                    client-defaults.ts
 source.ts  ◄──────────── client-dream-events.ts      (出厂默认)
 (isMeowSource)              (共享 60s 轮询)
                                   ▲
 client-conversation-dom.ts ───────┘（fold / notice 共用作用域工具）

 文案脊（所有模块 → core）：
 client-core.ts ──► en.ts / zh.ts / pt-br.ts / keys.ts
      ▲
      └── client-i18n-replay.ts（注册表挂 onUiLocaleChange）
```

要点：

1. **`client-fold.ts` 与 `client-source.ts` 是"能单测的部分"**。它们不 import React、不碰 DOM（`client-fold.ts:2` 头注"与 DOM 无关，可单测"；`client-source.ts:14` 只 type-import `@deepseek-ai/dsh-llm`）。所以折叠的全部判定逻辑可以在 node 里用假快照跑。
2. **`client-dream-events.ts` 是唯一"跨管理器"的单例**：三个消费者（图标 `:274`、菜单 `:435`、气泡 `:359`）共享一个 `setInterval`。
3. **`client-i18n-replay.ts` 是唯一"反向注册"的模块**：管理器把重放函数塞进去，i18n 层统一调用（见 §5.7.3）。
4. **没有循环依赖**。`client-dream-skip.ts` 从 `client-dream-icon.ts` 借 `readSessionId` 与 `MOON_SVG`（`:26`），但图标模块不反向依赖菜单——这是刻意的：fiber 读法只有一份实现。

### 5.1.3 `apply()` 的装配顺序（`client-client.ts:857-944`）

| # | 行号 | 动作 | 失败处理 | 为什么在这个位置 |
|---|---|---|---|---|
| 1 | `:862-866` | `installI18n(ctx)` | try/catch → `console.warn` + 退回默认语言 | 后面每个模块的第一次渲染都要查表，必须最先 |
| 2 | `:878` | `safePush('dream 图标', startDreamIconManager)` | 单独 try/catch | 不依赖 slots，独立启动 |
| 3 | `:880` | `safePush('delegate 气泡同步', startDelegateStateSync)` | 同上 | 提供 dream 状态表，折叠重放要用 |
| 4 | `:882` | `safePush('dream 跳过菜单', startDreamSkipManager)` | 同上 | 依赖 `readSessionId`（模块级），无顺序要求 |
| 5 | `:884` | `safePush('菜单 dream 脸', startMenuDreamFace)` | 同上 | 纯 DOM 装饰，天然幂等 |
| 6 | `:887-891` | `applySettingsPage(ctx)` | try/catch，只警告 | 注册 `settings.section`，可能因服务未就绪而走轮询 |
| 7 | `:896-904` | 移除旧 `style[data-meow-memory-css]` → 注入 `FOLD_CSS` | 无 | 必须自报家门 `style.dataset.plugin='meow-memory'`（`:902`），否则 0.1.6 加载器"认领无主 style"时连坐删除 |
| 8 | `:909-916` | `slots.inject('conversation.composer.dock', … order: 90, MemoryFoldDock)` | `slots` 缺失只警告（`:906-908`） | 折叠需要 CSS 已在（第 7 步） |
| 9 | `:926-933` | `slots.inject('conversation.session.header.actions', … order: 200, makeDelegateVanishDock)` | 同上 | 两处 slot 注册互不依赖 |
| 10 | `:935-943` | 返回 disposer：逐个 `try/catch` 调用 | 清理失败不阻塞 | 卸载时必须让位给下一次热重载 |

`#105` 的设计要点在 `:867-876`：

```ts
// 以下四个客户端子系统各自独立降级（#105）：宿主对 entry 激活失败的处理是
// 「web boot 致命错误、应用打不开」——任何一处抛错都会连带整个应用。每个
// 包 try/catch，失败只丢对应功能，绝不阻断 entry 激活。
```

也就是说：**`apply()` 里不允许有"未捕获的初始化异常"**。宿主把 entry 激活失败当致命错误，一个 `undefined is not a function` 就能让整个 DSH 桌面端打不开。这条纪律在客户端层被反复提及（`:337-339` 单行增强失败兜住、`client-fold.ts:321-322` 绝不抛进 slot 渲染、`client-menu-dream.ts:125-131` 装饰失败静默）。

### 5.1.4 `inject = ['slots', 'sessions', 'remote.settings']` —— 为什么不能再加两个

`client-client.ts:854`：

```ts
export const inject = ['slots', 'sessions', 'remote.settings']
```

紧跟的注释（`:845-853`）把理由写死了：

| 服务 | 是否进 `inject` | 理由 |
|---|---|---|
| `slots` | ✅ | 必需：两个 slot 注册点（dock / header.actions）+ 设置页注册 |
| `sessions` | ✅ | 必需：`refreshSubagents`（`:922-925`），不给就 fail-open |
| `remote.settings` | ✅ | 必需**只因为诊断探针**：写入被拒时 `probeMutationRejection` 要直调 `remote.settings` 拿宿主拒因原文 |
| `settingsScope` | ❌ | 0.1.6 有、0.1.7 已移除 → 写进清单会让 0.1.7 上整个插件 `pending` |
| `configForms` | ❌ | 0.1.7 有、0.1.6 没有 → 同上，0.1.6 上整个插件 `pending` |
| `locale` | ❌ | 老宿主/受限动态包没有 → 整个插件挂起（`client-core.ts:99-105` 把它列为"红线"） |

**`pending` 的代价为什么是"整个插件"而不是"某个功能"**：cordis 的 entry 激活是原子的——`inject` 声明的服务有一个缺席，entry 就停在 `waiting for service: <name>`，`apply()` 根本不被调用。折叠、图标、菜单、设置页全都没有。所以清单里每多一个"某一版才有"的服务，就等于在另一版上自杀。

正确做法是**软取**（`client-settings-page.ts:606-609`）：

```ts
function softService(ctx: any, name: string): any {
  if (typeof ctx?.get === 'function') return ctx.get(name)
  try { return ctx?.[name] } catch { return undefined }
}
```

这个函数存在本身就是一个坑的化石：cordis 的 `rejectGuard` 对**未声明服务**的属性访问直接抛（`ctx.remote` 会抛 "without inject"），可选链 `ctx?.settingsScope` 防不住——只有 `ctx.get()` 不抛。`remote.settings` 的特殊之处在于它是**复合键**：`ctx.get('remote')` 能过，但 `.settings` 仍然被拦（`:851-852` 的实证记录），所以必须整体声明进 `inject`；好在两版宿主都提供它，没有 `pending` 风险。

---

## 5.2 折叠：一条消息从"DOM 出现"到"一条横条"

这是全套里最复杂的状态机，跨三个文件：`client-fold.ts`（算什么）、`client-client.ts:574-709`（写到哪）、`client-conversation-dom.ts`（作用域）。

### 5.2.1 识别：三重条件，缺一不可

`client-fold.ts:115-120` 逐字：

```ts
function isMemoryPrompt(node: ChatNode): boolean {
  if (node.kind !== 'context' && node.kind !== 'turn-trigger') return false
  const source = (node.data as ContextLike).source
  if (!isMeowSource(source)) return false
  return promptVariantHead(contextText(node)) !== undefined
}
```

| 条件 | 判定 | 为什么必须是它 |
|---|---|---|
| ① 节点类型 | `kind === 'context'` **或** `'turn-trigger'` | 反思/dream prompt 靠 followup 触发新一轮，宿主 `buildViewNode` 会把"被本轮领取"的 context 改标成 `turn-trigger`（界面是"收到执行请求" chip）。只认 `context` 时锚点永远找不到、横条不出现（`:105-110` 记录 2026-10-08 本机复现） |
| ② 生产者身份 | `isMeowSource(source)` | `source.ts:43-48`：`kind === 'plugin:meow-memory'`（v4 格式）或退役形态 `kind === 'plugin' && plugin === 'meow-memory'`（历史日志） |
| ③ 头部标记 | `promptVariantHead(contextText(node)) !== undefined` | 区分 reflect 与 dream，并且**只认开头 40 字符** |

第 ③ 条的实现（`:124-129`）：

```ts
function promptVariantHead(text: string): FoldVariant | undefined {
  const head = text.trimStart().slice(0, 40)
  if (head.includes(REFLECT_MARKER)) return 'reflect'
  if (head.includes(DREAM_MARKER)) return 'dream'
  return undefined
}
```

标记常量：`REFLECT_MARKER = '[meow-memory-reflect]'`（`:37`）、`DREAM_MARKER = '[meow-memory-dream]'`（`:38`）。

**为什么是 40 字符头而不是全文匹配**（`:111-114`，issue #93 问题四）：记忆库里只要有一条记忆的正文写了 `[meow-memory-reflect]`（比如把这条 issue 的讨论记成了记忆），全文匹配就会把整块长期记忆注入误判成反思提示词——自我毒性。真 prompt 恒以标记开头（host 端 `buildReflectMessage` / `buildDreamMessage` 都是 `${MARKER} …`）。

### 5.2.2 同一轮合并：一个 dream 任务只出一根横条

`computeFoldGroups`（`:204-268`）的顺序是这样的：

1. `chatKeyOrder(snapshot)` 取键序（`:173-197`）：先按 `chat.order`，再用 `chat.nodes.values()` 补齐不在 order 里的节点（按 `anchorSeq ?? data.seq` 稳定排序）。补齐这一步是 0.2.x 的救命稻草——`chat-visibility.ts` 把"无工具变更的普通 context"排除出可见 order，0.1.x 时代写入的注入/反思 prompt 整类消失，只遍历 order 会一个锚点都找不到（`:167-171`，`#72` 探针实证 order 164 vs nodes 185）。
2. 扫出锚点（`:214-224`）：`Map` 的键是 `` `${turn}:${variant}` ``，同轮同变体**只保留第一个 prompt**。这就是"一个 dream 任务一个 turn 一根横条"（2026-09-10 用户拍板）的实现。
3. 定组范围（`:229-248`）：

```ts
const scanned = order.filter((key) => {
  const node = nodes.get(key)
  return node !== undefined && turnOf(node) === anchor.turn
})
const turnKeys = scanned.length > 0 ? scanned : snapshot.chat.locations.getTurn(anchor.turn)
const startIdx = turnKeys.indexOf(anchor.key)
const ownsTurn = startIdx === 0
```

| 情形 | `startIdx` | 折叠范围 | 为什么 |
|---|---|---|---|
| 独立 memory 轮（host 走 followup） | `0` | 整个 turn，**含 turn-tail** | 这一轮全是记忆的，footer 也是它的 |
| 共享轮（旧数据 / 宿主回退 steer） | `>0` | prompt 之后、排除 `user`/`steering`，**保留 turn-tail** | turn-tail 与正常轮工作汇报共用，藏掉会连复制/点赞行一起消失（`:236-240`） |

4. 计数与状态（`:249-265`）：`countMemoryCalls` 递归 `root.subCalls`（PTC 会话里 `memory_*` 嵌在 `run_code` 根卡片里，`:143-165`），按 `callId` 去重；`assistant` 节点 `status === 'running'` → `running`，`'interrupted'` → `interrupted`，否则 `done`。

横条文案（`:289-300`）有五种形态，优先级：进行中 > 中断 > 新增记忆 > 已更新 > 无需记忆。

```ts
if (group.status === 'running') {
  const hint = group.variant === 'dream' ? t('fold.hint.running') : ''
  return `${arrow} ${t('fold.status.running', { title })}${hint}`
}
```

dream 运行期多一句"（插话会拼进本轮）"（issue #20）——因为 dream 轮全程在做整理，用户插话会被 host steering 拼进本轮，明说避免"问题被吞了"的困惑。

### 5.2.3 落点：`foldAnchorRow` 的三级回退链

`client-client.ts:166-178` 逐字：

```ts
function foldAnchorRow(container: HTMLElement, group: FoldGroup): HTMLElement | null {
  const exact = flowRow(container, group.id)
  if (exact !== null) return exact
  for (const key of group.keys) {
    const row = flowRow(container, key)
    if (row !== null) return row
  }
  if (typeof group.turn === 'number') {
    const turnRow = flowElements(container, `[data-chat-turn="${group.turn}"]`).find((row) => row.closest(`[${BODY_ATTR}]`) === null) ?? null
    if (turnRow !== null) return turnRow
  }
  return null
}
```

| 级 | 依据 | 命中场景 | 命中后做什么 |
|---|---|---|---|
| 1 | `[data-chat-flow-key="${group.id}"]` | 0.1.x：注入的 context 有自己的行 | 插在它前面 + **隐藏它** |
| 2 | 组内第一个有 DOM 的节点 | 锚点节点没渲染，但同组其它节点在 | 插在它前面（不隐藏） |
| 3 | `[data-chat-turn="${group.turn}"]` | 0.2.x：整轮节点都被排除/虚拟滚动未挂载 | 插在 turn 首行前面（不隐藏） |
| — | `null` | 三轮都不是视口内 | 静默跳过，等 observer 再来 |

`flowRow`（`:152-155`）自带两条防护：`CSS.escape(key)`（key 可能含特殊字符），以及 `.closest('[data-meow-memory-body]') === null`（**展开卡片里的克隆行不算原始行**，否则会拿克隆体去当锚点，形成自我引用）。

### 5.2.4 锚点幂等：`ensureAnchor`

`client-client.ts:180-233`。幂等键就是 **`data-meow-memory-anchor = group.id`** 本身：

```ts
let anchor = anchorOf(container, group.id)
if (anchor === null) {
  const startRow = foldAnchorRow(container, group)
  if (startRow === null || startRow.parentElement === null) return
  anchor = document.createElement('div')
  anchor.setAttribute(ANCHOR_ATTR, group.id)
  startRow.parentElement.insertBefore(anchor, startRow)
}
```

四层"只写差异"：

| 层 | 判定 | 后果 |
|---|---|---|
| 锚点 | `anchorOf(...)` 命中即复用 | 不复用 → 每轮重建 → observer 自激 |
| 按钮 | `anchor.querySelector(':scope > button')` 命中即复用 | 事件只挂一次（`:208`），否则点击回调累积 |
| 文本 | `if (bar.textContent !== label)` | 无条件写会触发 characterData 变更 → observer → 无限循环 |
| tooltip | `if (bar.title !== hint)` | 语言切换后靠这里校正（`:213-215`） |
| body | `:scope > [data-meow-memory-body]` 命中即复用 | body 内容只在 toggle 时动（`:300-359`） |

注释把代价写明了（`:180-182`）：

```ts
/** 构建/更新一个折叠组的锚点（细条 bar + 展开卡片 body）。
 *  幂等：元素只创建一次，文本仅在变化时写入——重建/反复写文本会触发
 *  MutationObserver → 自我循环（横条被反复替换，点击必然丢失）。 */
```

### 5.2.5 展开 / 收起：签名自愈的克隆卡片

`applyFoldState`（`:574-607`）每次重放都做三件事：隐藏原始行、保证锚点在、按需同步卡片。

```ts
for (const key of group.keys) {
  const row = flowRow(container, key)
  if (row === null) continue
  row.setAttribute(FOLDED_ATTR, 'true')          // 原始行永远隐藏
}
ensureAnchor(container, group, expanded.has(group.id), onToggle)
if (expanded.has(group.id)) {
  const sig = sigOf(container, group.keys)
  const body = anchorOf(container, group.id)?.querySelector<HTMLElement>(`:scope > [${BODY_ATTR}]`)
  if (body && bodySigs.get(body) !== sig) fillBody(container, group.id, true, group.keys, session)
} else {
  const body = ...
  if (body && body.style.display !== 'none') fillBody(container, group.id, false, [], session)
}
```

**自愈的判据是文本签名**（`:147-149`）：

```ts
function sigOf(container: HTMLElement, keys: readonly string[]): string {
  return keys.map((key) => flowRow(container, key)?.textContent ?? '').join('\u0001')
}
```

签名记在 `WeakMap<HTMLElement, string>`（`:144` `bodySigs`），键是 body 元素本身——body 被销毁/重建则签名自然丢失，强制重填。注释解释了"为什么用全文而不是截断"（`:146`）：流式补全是尾部追加，截断会漏检。

`fillBody`（`:301-359`）的克隆清理是一串有讲究的动作：

| 动作 | 行号 | 目的 |
|---|---|---|
| `body.replaceChildren()` | `:306` | 先清空（唯一允许重建 body 的地方） |
| `clone.removeAttribute(FOLDED_ATTR)` | `:318` | 克隆体不能带着"隐藏"标记进卡片 |
| `removeAttribute('data-chat-flow-key' / 'data-chat-anchor-key' / 'data-chat-flow-kind')` | `:319-321` | 卡片内展示用，不再被当作原始行匹配 |
| 整块剔除 `[data-chat-call-id]` | `:326-330` | #93 问题二/五：展开区只留正文，剔掉宿主"已调用工具并运行了代码"外壳与工具调用行 |
| 删纯空白子节点 | `:331-335` | 剔除后留下的空行 |
| `try { enhanceClone(...) } catch {}` | `:340-344` | #86-②/#92：单行增强失败降级为未增强行——抛进 `useLayoutEffect` 会被外壳按"slot 崩溃"处理，整个 dock 拆除（症状：折叠条整块消失） |
| 空卡片占位 | `:349-356` | #100：虚拟滚动下组内行都不在 DOM → `display:block` 的空卡片；给"正文暂未加载"提示，行挂载后签名失配自动吞掉 |
| `segmentDreamGroups(body)` | `:357` | #95：按回复首行的组标记切段加小标题 |
| `bodySigs.set(body, sigOf(...))` | `:358` | 记下本轮的签名 |

`enhanceClone`（`:259-298`）解决一个 React 层面的硬问题：think 全文 / tool 详情是**条件渲染**（`open && children`），折叠状态不在 DOM 里，纯 DOM 克隆会永久丢失，且 React 事件不复制 → "点不开"。做法是按快照数据把详情补进克隆 DOM，用原生 click 切换 `data-open` + `display`：

```ts
if (node.kind === 'assistant-step') {
  const blocks = (node.data as AssistantChatData).blocks ?? []
  const reasoning = blocks.filter((b): b is ... => b.kind === 'reasoning')
  const toolCalls = blocks.filter((b): b is ... => b.kind === 'tool-call')
  const thinkRows = Array.from(clone.querySelectorAll<HTMLElement>('[data-variant="think"]'))
```

注意 `:261-263` 的教训：assistant 节点注册的 kind 是 `'assistant-step'` 而不是 `'assistant'`（宿主 `conversation-nodes/assistant.ts`），写错则 think 增强永不生效。

`segmentDreamGroups`（`:380-409`）是 dream 专属：三组产出挤在同一条可见回复里时，按 `[meow-dream-group N/M 标签]` 切段，每段插一个小标题，并把标记文本从展示里剥掉（`stripGroupMarker`，`:365-374`）。**没有任何标记 → 一行都不动**（兼容旧会话与 AI 忘写标记）。

### 5.2.6 注入折叠：另一种形态，另一套落点

`computeInjectionGroups`（`client-fold.ts:386-438`）与折叠组是平行的两条线（首轮长期记忆、每消息关键词命中）。识别顺序是**元数据优先、文本兜底**：

```ts
const meta = extractMetaFromSections(source.sections) ?? source.memory
const memKind = meta?.kind
if (memKind === 'initial' || memKind === 'reinjection') { /* kind: 'first' */ }
if (memKind === 'hit') { /* kind: 'hit' */ }
if (meta !== undefined) continue   // 已知机器元数据但非注入组（welcome / delegate 打点）→ 权威跳过
```

`__meta__` 是 `source.sections` 里名字为 `__meta__` 的那一节，`text` 是 JSON（`:80-87`）。

**无 `__meta__` 时的三条文本嗅探规则**（`user` 节点路径，`:424-431` 逐字）：

```ts
let kind: InjectionKind | null = null
if (text.startsWith(FIRST_INJECTION_MARKER) || text.includes('LONG-TERM MEMORY') || text.includes('===== 长期记忆 =====')) kind = 'first'
else if (text.startsWith(HIT_INJECTION_MARKER) || text.includes('Possibly relevant memories') || text.includes('可能相关的记忆')) kind = 'hit'
if (kind === null) continue
const sep = text.includes(PROMPT_SEPARATOR) ? PROMPT_SEPARATOR : (text.includes(EN_PROMPT_SEPARATOR) ? EN_PROMPT_SEPARATOR : null)
if (sep === null) continue // 没有分隔标记（异常数据）：不折叠
```

对应常量（`:355-361`）：

| 常量 | 值 |
|---|---|
| `FIRST_INJECTION_MARKER` | `'===== 长期记忆 ====='` |
| `HIT_INJECTION_MARKER` | `'可能相关的记忆，仅供参考：'` |
| `PROMPT_SEPARATOR` | `'本轮用户prompt：'` |
| `EN_PROMPT_SEPARATOR` | `"This turn's user prompt:"` |

三条规则的语义：**①首轮是否命中 → ②命中注入是否命中 → ③有没有分隔标记**。第三条是硬门槛——没有分隔符说明这条 user 消息不是"注入+prompt"拼接，宁可不折也不能把用户正文切掉。切分用 `lastIndexOf`（`:430`），`userText = text.slice(sepIdx + sep.length).replace(/^\n+/, '')`。

另有 `source.form === 'snapshot'` 分支（`:411-415`）处理"新格式独立 context 但没写 meta"的中间态；带附件（`content.some(b => b.type !== 'text')`）的 user 消息不折（`:420`）。

`applyInjectionFold`（`client-client.ts:470-569`）与折叠组共用属性纪律，但多两个元素：

- **用户 prompt 假气泡**：`[data-meow-injection-prompt] > [data-meow-inj-bubble]`，尺寸/token 对齐宿主 `UserStyleBubble`（`MessageItem.module.css` 的 `.userStack/.bubble`，CSS `:87-99`）；
- **操作行**：时间标签（hover 才显，`:115-124`）+ 复制按钮（`copyInjectionText`，`:419-447`，clipboard 失败回退 `execCommand`，图标切对勾 1s）。

### 5.2.7 `start.exact === true` 才隐藏（issue #72）

`injectionRow`（`:453-464`）返回的不是元素，而是 `{ row, exact }`：

```ts
const exact = flowRow(container, group.id)
if (exact !== null) return { row: exact, exact: true }
if (typeof group.turn === 'number') {
  const turnRow = flowElements(container, `[data-chat-turn="${group.turn}"]`).find(...)
  if (turnRow !== null) return { row: turnRow, exact: false }
}
```

调用点（`:485-487`）：

```ts
// 原行隐藏仅限"注入块自己的行"（旧宿主独立行）。0.2.x 回退行是用户消息/
// turn 首行——绝不能藏，否则用户消息会整行消失（#72 描述与实现的矛盾处修正）。
if (start.exact) start.row.setAttribute(FOLDED_ATTR, 'true')
```

这就是 #72 的实质：**回退拿到的行不是"我的行"，是用户的行。** 0.2.x 上注入 context 被并进用户消息（`chat-visibility.ts` 排除），回退到 turn 首行时若照样隐藏，用户消息整行消失——看起来像"我的提问被吃了"。加 `exact` 布尔把"隐藏"和"定位"两个职责分开，是这一处修法的全部内容。

### 5.2.8 属性常量全表（`client-client.ts` 顶部 `:39-45`）

| 常量 | 值 | 语义 | 谁写 | 谁读 |
|---|---|---|---|---|
| `FOLDED_ATTR` | `data-meow-memory-folded` | 原始行隐藏标记 | `:593`、`:487` | CSS `:47`、清理 `:672`、dispose `:703` |
| `ANCHOR_ATTR` | `data-meow-memory-anchor` | 折叠横条锚点（值=组 id） | `:194` | `anchorOf` `:159`、清理 `:585` |
| `BODY_ATTR` | `data-meow-memory-body` | 展开卡片容器 | `:219` | `:304`、`flowRow` 排除 `:154` |
| `INJ_ANCHOR_ATTR` | `data-meow-injection-anchor` | 注入横条锚点 | `:492` | `:479`、`:489` |
| `INJ_BODY_ATTR` | `data-meow-injection-body` | 注入全文容器 | `:516` | CSS `:67` |
| `INJ_PROMPT_ATTR` | `data-meow-injection-prompt` | 假 prompt 气泡列 | `:534` | CSS `:81`/`:120` |
| `data-meow-detail-body` | （字面量） | 克隆行补出的 think/tool 详情 | `:247` | CSS `:48`/`:62` |
| `data-meow-memory-unloaded` | （字面量） | 未挂载占位 | `:351` | — |
| `data-meow-dream-section` | （字面量） | dream 分段小标题 | `:386` | — |
| `data-meow-inj-bubble` / `-actions` / `-time` / `-copy` | （`dataset` camelCase） | 气泡/操作行/时钟/复制按钮 | `:536-545` | CSS `:89`/`:100`/`:107`/`:125` |
| `data-meow-memory-css` | （`dataset`） | 折叠 CSS 标签标记 | `:900` | 去重清理 `:896` |
| `data-meow-memory-dock` | （字面量） | 隐形 dock 哨兵 | `:781` | — |
| `data-meow-memory-nav-display` | （字面量） | turn 导航刻度原 display 备份 | `:631` | 恢复 `:635` |
| `--turn-rail-inset` | CSS 变量名 | 识别宿主 turn 导航框 | `:610` | `:622` |

### 5.2.9 MutationObserver：80ms 防抖，以及"为什么必须重放"

`mountMemoryFoldView`（`:655-709`）在一个 `[data-conversation-scroll]` 上挂一个 observer：

```ts
let timer = 0
const observer = new MutationObserver(() => {
  window.clearTimeout(timer)
  timer = window.setTimeout(apply, 80)
})
observer.observe(root, { childList: true, subtree: true, characterData: true })
const offLocale = onUiLocaleChange(apply)
const offState = onDelegateStateChange(apply)
apply()
```

三条触发通道，各有各的理由：

| 通道 | 行号 | 触发原因 | 不重放会怎样 |
|---|---|---|---|
| MutationObserver（80ms 防抖） | `:685-689` | React 重渲染、视图重建、流式追加、行被宿主恢复 | 横条消失、原始行复活 |
| `onUiLocaleChange` | `:690` | 用户切语言 | 横条文案停在旧语言（DOM 不是 React 渲染的，没有 re-render） |
| `onDelegateStateChange` | `:691` | dream 状态变化 | 气泡文案卡"进行中" |

为什么需要重放，注释写在 `:14-15` 与 `:768`：

- **视图切换**：`chat ↔ trajectory` 只替换 scroll 区里的消息视图，`useLayoutEffect` 不会重跑（依赖是 `[]`，`:778`），靠 observer 发现新 flow；
- **locale 切换**：横条是纯 DOM 写入，语言变化不会触发任何 React 更新；
- **元素重建**：宿主 React 重渲染会把行/槽位恢复成原样，插进去的节点被冲掉（`client-dream-icon.ts:297` 同款理由）。

80ms 这个数字的取舍：折叠重放要读大量 `textContent`（`sigOf` 对每个 key 读全文），太快会在流式输出时把主线程压死，太慢会看到明显滞后。同一套 80ms 在 delegate 气泡（`client-client.ts:679` 间接触发）与 vanish observer（`client-delegate-vanish.ts:210`）复用；图标与菜单用 120ms（`client-dream-icon.ts:300`、`client-dream-skip.ts:374`）——它们扫的是 `document.body`，代价更高。

**防自循环的三条不变量**（`:16-17`、`:571-573`）：

1. `applyFoldState` 只做属性写入与元素存在性判断，**不重建、不碰卡片内容**；
2. 卡片内容只在 `expanded` 变化或签名失配时由 `fillBody` 重建；
3. 因为每次 `fillBody` 后立刻 `bodySigs.set(...)`，下一轮 `sigOf` 相等 → 不再重建。

### 5.2.10 #109：折叠后视口留白

`:659-683` 逐字：

```ts
// #109：折叠把行 display:none 后容器高度骤减，但滚动区不重算 scrollHeight——
// 折叠时用户贴底的话视口留在原 scrollTop，下方留一整片空白（刷新才恢复）。
const before = root.scrollHeight
const nearBottom = before - root.clientHeight - root.scrollTop <= 160
...
const after = root.scrollHeight
if (after < before && nearBottom) root.scrollTop = root.scrollHeight
```

| 要素 | 值 | 含义 |
|---|---|---|
| 阈值 | `<= 160`（px） | "贴底"的判定窗口，容忍宿主的 padding/尾部 footer |
| 前置 | `after < before` | 只有变矮才动；变高（展开）不抢滚动位置 |
| 动作 | `root.scrollTop = root.scrollHeight` | 直接贴回真底 |
| 反向保护 | `nearBottom === false` | 用户正在上面读历史 → **不动视口** |

注释里"读属性本身逼浏览器重排"是关键细节：`scrollHeight` 的读取强制 layout，所以 `after` 拿到的是隐藏后的真值。

### 5.2.11 卸载：`dispose` 必须把 DOM 还回去

`:695-708`：

```ts
dispose: () => {
  disposed = true
  window.clearTimeout(timer)
  observer.disconnect()
  offLocale()
  offState()
  for (const container of chatFlows(root)) {
    for (const anchor of flowElements(container, `[${ANCHOR_ATTR}], [${INJ_ANCHOR_ATTR}]`)) anchor.remove()
    for (const row of flowElements(container, `[${FOLDED_ATTR}]`)) row.removeAttribute(FOLDED_ATTR)
  }
  applyDelegateNotices(chatFlows(root), [])
  applyTurnNavHiding(root, new Set())
}
```

顺序有意义：先置 `disposed`（挡住迟到的定时器回调，`:660` 首行检查），再断 observer、退订、清 DOM。`applyDelegateNotices(containers, [])` 用"空组"驱动一次清理（`:275-288` 的 stale 分支会把隐藏标记全摘掉），比手写一套还原逻辑更不容易漏。

### 5.2.12 顺带做的一件事：隐藏 turn 导航刻度

`applyTurnNavHiding`（`:619-640`）不长，但它是"零契约"的典型样本——宿主导航框的类名是哈希、`aria-label` 文案随语言变，能用的只有两个弱信号：

```ts
for (const nav of root.querySelectorAll<HTMLElement>('nav[style]')) {
  if (nav.closest('[data-conversation-scroll]') !== root) continue
  if (nav.style.getPropertyValue(TURN_NAV_FRAME_VAR) === '') continue // 只处理宿主 turn 导航框
  for (const btn of nav.querySelectorAll('button[aria-label]')) {
    const nums = (btn.getAttribute('aria-label') ?? '').match(/\d+/g)
    if (nums === null) continue
    const turn = Number(nums[nums.length - 1])
```

| 信号 | 用法 | 为什么可用 |
|---|---|---|
| `nav[style]` + `--turn-rail-inset` | 认出"宿主的 turn 导航框"（`:610` 注释：类名哈希不可依赖，aria-label 随语言变） | 内联变量是语义命名，不是哈希 |
| `aria-label` 里的数字 | 取最后一个数字当 turn 号 | 数字不随语言变 |
| `data-meow-memory-nav-display` | 备份原 `display` 再置 `none`（`:630-633`） | 反向恢复需要原值 |

原 display 存在属性里而不是内存里，是为了抗重渲染：React 重建 slot 后属性随元素消失，隐藏也一起消失，天然一致。

---

## 5.3 dream 图标：三态月牙与 fiber 读 id

### 5.3.1 行定位：为什么是 `class*=` 而不是 `class$=`

`client-dream-icon.ts:146`：

```ts
export const SESSION_ROWS_SEL = 'div[role="treeitem"][class*="_sessionRow"]'
```

注释（`:144-145`）给了实测理由：

```ts
/** 会话行默认扫描选择器。必须子串匹配：行类按 clsx 顺序拼接（sessionRow,
 *  selected, menuOpen…），结尾匹配会让选中/菜单打开中的行失配丢图标。 */
```

宿主的 className 是 `clsx(sessionRow, selected && 'selected', menuOpen && 'menuOpen')` 拼出来的，`_selected`/`_menuOpen` 排在 `_sessionRow` **之后** → `[class$="_sessionRow"]` 对当前选中行必然失配。这个坑在 `client-dream-skip.ts:40-44` 被再记一次（2026-08-26 实测：「对当前选中的会话点 … 永远捕获不到 id，注入时灵时不灵」）。

### 5.3.2 插入点：状态槽位里的"只追加"

```ts
const slot = row.querySelector('[class$="_slot"]')   // :184
...
const cur = slot.querySelector(ANY_ICON_SEL)
const consistent = cur !== null && wantAttr !== null && cur.getAttribute(wantAttr) === 'true'
if (state !== undefined && !consistent) {
  cur?.remove()
  slot.insertBefore(makeIcon(state), slot.firstChild)   // :193 插到状态点左侧
}
```

`[class$="_slot"]` 这里**用结尾匹配是对的**——slot 是该元素的最后一个类（`2s3f1_slot`），不像行那样会追加状态类。

`insertBefore(..., slot.firstChild)` 而不是 `replaceChildren`，理由写在头注（`:8-11`）：

```ts
/** ……只追加/只移除自有节点，绝不改写 React 拥有的子节点：replaceChildren 会拔掉
 *  React 渲染的状态点而虚拟 DOM 仍持其引用，下一个触及该槽的 commit 在 removeChild
 *  时抛 NotFoundError，React 把错误边界内的树整体卸载（侧边栏「工作区」以下整块
 *  空白的根因，2026-09-06 修复）。 */
```

**这是整章最贵的一条教训**：`DOM 与 React 共管同一父节点时，唯一安全的方向是"追加/移除自己的节点"**。反例的代价不是图标错位，而是整块侧边栏空白。

无槽位（flat 无状态视图）时退化为行首内联（`:197-209`），并打上 `data-meow-inline-icon` 以便区分。

### 5.3.3 三态与优先级

```ts
export type DreamIconState = 'dreamed' | 'dreaming' | 'skipped'
```

| 态 | 属性 | 视觉 | 语义 |
|---|---|---|---|
| `dreamed` | `data-meow-dreamed` | 淡黄月牙（`#e9c46a`, `opacity .9`） | 整理过且之后无新活动 |
| `dreaming` | `data-meow-dreaming` | 白→金呼吸（`2.4s ease-in-out infinite`） | dream 进行中 |
| `skipped` | `data-meow-skip-dream` | 灰调月牙+斜杠（`#94a3b8`） | 该窗口"不做梦"（跳过整理） |

CSS 全表（`:68-89`）：

```css
[data-meow-dreamed], [data-meow-dreaming], [data-meow-skip-dream] {
  display: inline-flex; flex: none; align-items: center; justify-content: center;
  width: 10px; height: 10px; margin-right: 4px;
}
[data-meow-dreamed] { color: #e9c46a; opacity: 0.9; }
[data-meow-dreaming] { color: #f2c14e; animation: meow-dream-breathe 2.4s ease-in-out infinite; }
@keyframes meow-dream-breathe {
  0%, 100% { color: #fff8e6; opacity: 0.55; }
  50% { color: #f2c14e; opacity: 1; }
}
[data-meow-skip-dream] { color: #94a3b8; opacity: 0.85; }
```

合并优先级（`:153-163`）：

```ts
export function mergeIconStates(dreamStates, skippedIds): Map<string, DreamIconState> {
  const merged = new Map<string, DreamIconState>()
  for (const [id, state] of dreamStates) merged.set(id, state)
  for (const id of skippedIds) {
    if (merged.get(id) !== 'dreaming') merged.set(id, 'skipped')
  }
  return merged
}
```

`dreaming > skipped > dreamed`：进行中的 dream 不被打断（呼吸灯最优先）；跳过压过已整理；皆无 → `undefined` → 移除图标。

### 5.3.4 SVG 与 mask id 随机化

- 常驻月牙 `MOON_SVG`（`:46`）：Lucide moon 路径，`viewBox="0 0 24 24"`、渲染 `10×10`——矢量缩放，小尺寸仍清晰；
- 跳过态 `makeSkipMoonSvg`（`:58-66`）：macOS 勿扰同款，实心月牙被斜杠穿过、斜杠周围留缝。留缝靠 `mask` 挖一条 `stroke-width: 4.4` 的黑线：

```ts
const id = `meow-skip-${Math.random().toString(36).slice(2, 10)}`
return `<svg width="10" height="10" viewBox="0 0 24 24" aria-hidden="true">`
  + `<defs><mask id="${id}"><rect width="24" height="24" fill="#fff"/>`
  + `<path d="${SKIP_SLASH_PATH}" fill="none" stroke="#000" stroke-width="4.4" stroke-linecap="round"/></mask></defs>`
  + `<g mask="url(#${id})"><path fill="currentColor" d="${SKIP_MOON_PATH}"/></g>`
```

**为什么每次生成随机 id**（`:52-57`）：会话列表会同时存在多个该图标，`<mask id>` 是文档全局命名空间，共享 id 会互相污染遮罩（后定义的覆盖先定义的，第一个图标就丢缝）。这是 SVG in HTML 的经典陷阱，一行注释把它钉住了。

### 5.3.5 数据来源：60 秒轮询 diff，不是 SSE

`startDreamIconManager`（`:217-313`）有三条数据入口：

| 入口 | 行号 | 频率 | 作用 |
|---|---|---|---|
| `GET /meow-memory/dreamed-sessions` | `:249-270` | 挂载时一次 | 全量对账 `{ sessionIds: 已整理, dreamingIds: 进行中 }` |
| `GET /meow-memory/skip-dreams` | `:226-246` | 挂载时一次 | 全量对账 `{ sessionIds }` 或 v0.30.0 `{ scopes: [{sessionId, dream, inject, write}] }` |
| `subscribeDreamEvents` | `:274-282` | 60s 轮询 diff | 增量：`dreamed` / `dreaming` / `active` / `skip` / `unskip` / `scope` |

为什么从 SSE 改成轮询，`client-dream-events.ts:1-19` 交代得很直白：三个管理器各开一条 `EventSource('/meow-memory/dream-events')` = 单页 3 条 HTTP/1.1 长连接，加上官方 `events.mux` / `events.host` 两条 ws，同源连接池（每域 6 条）只剩 1 条余量——**同源第二个标签页或刷新会被饿死**（前端"第二个窗口打不开 / 刷新打不开 / 越来越卡"的直接原因）。dream 状态是小时级低频信号，60s 延迟对 UI 不敏感。

订阅者计数与 `setInterval` 生命周期（`client-dream-events.ts:139-152`）：

```ts
export function subscribeDreamEvents(listener: DreamListener): () => void {
  listeners.add(listener)
  if (listeners.size === 1 && pollTimer === 0) {
    pollTimer = window.setInterval(() => { void pollDreamEventsOnce() }, 60_000)
    void pollDreamEventsOnce()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && pollTimer !== 0) {
      window.clearInterval(pollTimer)
      pollTimer = 0
    }
  }
}
```

三个消费者（图标 `:274`、菜单 `:435`、气泡 `:359`）共享同一个定时器：**0→1 启动、1→0 停止**。首轮 poll 只建基线不 emit（`hasBaseline`，`:92-98`）——库里几百个已 dream 会话时，把存量当增量发出去等于几百次幂等 DOM 重放。

### 5.3.6 120ms 防抖与自愈

```ts
const observer = new MutationObserver(() => {
  window.clearTimeout(timer)
  timer = window.setTimeout(replay, 120)
})
observer.observe(document.body, { childList: true, subtree: true })
```

扫的是 `document.body`（不是某个 scroll 区），因为会话列表在侧边栏、会话视图在中间，两者没有共同祖先除了 body。代价是任何 DOM 变动都会排一次全表扫描 → 120ms 比折叠的 80ms 更保守。自愈靠 `applyDreamIcons` 的幂等判定（`:190` `consistent`），一致就一个字节都不动。

---

## 5.4 记忆参与度面板：克隆宿主菜单项，弹出插件自有面板

### 5.4.1 为什么是 clone + 自有面板，而不是子菜单

`client-dream-skip.ts:16-19` 给了产品级理由：

```ts
 * 注入方式（零 dsh 改动，与 v0.18.0 相同）：dsh Rows.tsx 在菜单打开期间给行挂
 * menuOpen 类 → 读行 fiber key 得 session id；MutationObserver 双路注入 + 防抖自愈；
 * cloneNode 模板像素级对齐本体菜单。点击 capture+stopPropagation：React 委托不会
 * 误触发原生三项；面板打开期间把菜单 portal 暂时隐藏（visibility），关面板恢复。
```

以及 `:6-7`：**"点击弹出一个插件自有 DOM 面板（不是子菜单——不赌宿主 Menu 组件的嵌套支持）"**。

### 5.4.2 菜单项 clone 的选择器与手法

| 步骤 | 选择器 / API | 行号 | 说明 |
|---|---|---|---|
| 找模板 | `menu.querySelector('[role="menuitem"]')` | `:170` | 拿第一个原生项当模板 |
| 去 id | `item.removeAttribute('id')` + 后代 `[id]` 全删 | `:173-174` | 防 DOM id 重复（宿主可能用 id 关联 aria-activedescendant） |
| 改文案 | 自己写的 `retitleLeaf(item, participationLabel(...))` | `:177` | 见下 |
| 换图标 | `item.querySelector('svg')` → `outerHTML = MOON_SVG` | `:181-182` | 固定月牙=面板入口 |
| 打标记 | `data-meow-skip-item="true"` + `data-meow-session-id` | `:178-179` | 幂等锚点 + 绑定会话 |
| 拦截点击 | `item.addEventListener('click', onClick, true)` + `pointerdown` stopPropagation | `:184-190` | capture 阶段截停，别让 React 委托关菜单 |

`retitleLeaf`（`:105-119`）是全文件最巧的一段：它不假设"文案在哪个 span"，而是**找最深的同时满足「无元素子节点且 trim 后文本非空」的后代，多个时取最后一个**（模板项 icon 在前、label 在后）：

```ts
const walk = (el: Element): void => {
  let hasElementChild = false
  for (const c of el.children) { hasElementChild = true; walk(c) }
  if (!hasElementChild && (el.textContent ?? '').trim().length > 0) leaf = el
}
```

返回 `false` 时 `injectSkipItem` 直接放弃（`:177` 注释："文案替换必须成功才继续——失败路径不留下任何半配置状态（属性/监听器都还没挂）"）。这是"要么完整注入、要么什么都不做"的原子性纪律。

幂等键（`:166-169`）：

```ts
for (const old of Array.from(menu.querySelectorAll(`[${SKIP_ITEM_ATTR}]`))) {
  if (old.getAttribute('data-meow-session-id') === sessionId) return null // 已注入过，本菜单完成
  old.remove() // 容器复用残留的别会话旧项：拆掉
}
```

**为什么必须带 sessionId 判等**：宿主 menu portal 容器跨开关复用，里面可能残留上一次（另一个会话）的注入项。不拆就会"A 会话的菜单显示 B 的状态"。

### 5.4.3 面板 DOM 结构与 z-index

`buildScopePanel`（`:222-285`）造的是一个**完全无类名**的 `div`，全部行内样式：

```ts
panel.setAttribute('data-meow-scope-panel', 'true')
panel.style.cssText =
  'position:fixed;z-index:2147483647;background:#0f172a;color:#e2e8f0;border:1px solid #334155;' +
  'border-radius:8px;padding:8px 8px 6px;font-size:12px;line-height:1.6;min-width:276px;' +
  'box-shadow:0 8px 24px rgba(0,0,0,0.45);font-family:inherit;'
```

| 项 | 值 | 说明 |
|---|---|---|
| `position` | `fixed` | 挂 `document.body`，逃出菜单 portal 的裁剪/层叠上下文 |
| `z-index` | `2147483647` | int32 上限，压过宿主任何 overlay（含菜单 portal、对话框） |
| 配色 | 硬编码深色（`#0f172a` / `#e2e8f0` / `#334155`） | **不跟随主题**——见 §5.9 疑点 |
| `min-width` | `276px` | 容纳"自动注入（首轮、每轮、压缩后重注入）"这类长标签 |
| 结构 | 标题行（`t('part.menu')` + `✕`）→ 两行开关 | `:234-271` |

两行开关的定义（`:247-250`）：

```ts
const rows: Array<{ field: keyof MemoryScope; key: UiKey }> = [
  { field: 'inject', key: 'part.panel.inject' },
  { field: 'dream', key: 'part.panel.consolidate' },
]
```

注意 `write` 档**不在面板里**（`:63-64` 注释："写档（skip_write）不参与命名——面板不露出，仅工作区停用与存量数据仍生效"）。

状态列语义是反的（`:273-281`）：`readScope(sid)[field]` 为 `true` 表示"该能力**被停用**"，所以显示 `t('part.panel.off')`；为 `false` 显示 `t('part.panel.on')`。

### 5.4.4 三档开关的 POST 契约与失败本地回滚

```ts
const resp = await fetch('/meow-memory/skip-dreams', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ sessionId, field, value }),
})
if (!resp.ok) throw new Error(String(resp.status))
} catch {
  writeScopeField(sessionId, field, !value) // 网络/路由失败：本地还原
  panelRerender?.()
  syncOpenMenuLabels()
}
```

| 项 | 值 | 位置 |
|---|---|---|
| 端点 | `POST /meow-memory/skip-dreams` | `:381` |
| body | `{ sessionId, field, value }` | `:384` |
| `field` 取值 | `'dream' \| 'inject' \| 'write'` | `:57-61` |
| 成功判据 | `resp.ok`（不看 body） | `:386` |
| 失败动作 | 乐观写本地表 → 回滚 `!value` → 重渲染 → 同步菜单文案 | `:388-390` |

这是**乐观 UI + 本地回滚**：`onClick` 里先 `writeScopeField(sid, field, next)` 再 `post`（`:257-263`），所以点击立即生效；网络失败时用 `!value` 还原。共享轮询的 `scope` 事件随后会对账兜底（`:437-438`）。

### 5.4.5 `pendingSid` / 1500ms 兜底的真实语义

```ts
const MENU_WINDOW_MS = 1500   // :54
let pendingSid: string | null = null   // :336
let pendingAt = 0                      // :337
...
const withinWindow = pendingSid !== null && Date.now() - pendingAt <= MENU_WINDOW_MS
const sid = resolveMenuSessionId(document, withinWindow ? pendingSid : null)   // :347-348
```

`resolveMenuSessionId`（`:132-140`）的优先级是**反的**——先读 `menuOpen` 行，读不到 fiber 才回落 `fallback`：

```ts
const openRow = doc.querySelector(MENU_OPEN_ROW_SEL)
if (openRow === null) return null
const sid = readSessionId(openRow as HTMLElement)
return sid !== null ? sid : fallback
```

| 场景 | 结果 |
|---|---|
| 有 `menuOpen` 行 + fiber 可读 | 用行上的 id（确定性锚点） |
| 有 `menuOpen` 行 + fiber 读失败 | 用 1.5s 内点击捕获的 `pendingSid` |
| **没有** `menuOpen` 行 | 返回 `null` → 不注入（即使窗口内有 `pendingSid`） |

第三行是关键设计（`:121-128`）：

> 页面上**没有** menuOpen 会话行时返回 null——此时开着的菜单若存在必属非会话行（工作区行同样挂 menuOpen，issue #8），绝不能把点击窗口残留的会话 id 注进别行的菜单（1.5s 内先点会话 … 再开工作区菜单的串味防护）。menuOpen 锚点整体失效（dsh 改类名）时本功能降级为不注入——好过错注入 + 垃圾数据落库。

所以"1500ms 兜底"兜的是**fiber 读失败**，不是**锚点失效**。锚点失效时是 fail-closed（功能消失），这是刻意的取舍：错注入会把 workspace id 当 session id 写进库（`:48-51` 记录过这个回归）。

### 5.4.6 `MENU_OPEN_ROW_SEL` 的匹配策略

```ts
export const MENU_OPEN_ROW_SEL = '[role="treeitem"][class*="_sessionRow"][class*="_menuOpen"]'
```

三个条件缺一不可：

| 条件 | 排除什么 |
|---|---|
| `[role="treeitem"]` | 普通 div |
| `[class*="_sessionRow"]` | **工作区行 `_projectRow`**（issue #8：它同样是 treeitem，共用同一 CSS Modules 的 `_menuOpen` 类） |
| `[class*="_menuOpen"]` | 所有没开菜单的行 |

这张选择器的价值不在"能匹配"，而在"**匹配得够窄**"——三个子串约束把误注入的概率压到接近零，代价是宿主改类名时功能整体消失（可接受）。

### 5.4.7 面板在滚动 / 重渲染时如何存活

答案是**它不存活，它只是不跟随**。

| 事件 | 行为 | 行号 |
|---|---|---|
| 打开 | 用 `anchor.getBoundingClientRect()` 算一次坐标，越界收进视口 | `:301-309` |
| 打开时 | 所属菜单 `menu.style.visibility = 'hidden'` | `:312` |
| 滚动 / resize | **无监听** | — |
| 外部 pointerdown（面板外） | 关闭 | `:313-315` |
| Escape | 关闭 | `:316-318` |
| 关闭 | `panel.remove()`、菜单 visibility 复位、摘两个监听 | `:205-219` |

因为 `position: fixed` + 一次性坐标，**页面一滚面板就与菜单项脱位**；但任何点击（包括滚动条拖动结束后的点击）都会触发 `pointerdown` 外部关闭，所以观感是"点一下就没了"，而不是"浮在错地方"。菜单被 React 重渲染时，`menu.style.visibility` 是内联样式、不在 React 的 props 里，React 不会主动改写它，所以"隐藏"状态能维持到关闭；如果菜单整个被卸载，`:207-213` 的 `try/catch` 允许静默跳过。

---

## 5.5 delegate 行隐藏：三个数与一个判据

### 5.5.1 背景：宿主不给隐藏口

`client-delegate-vanish.ts:1-34`（摘要）：delegate 模式下反思/dream 在 fork 子代理里跑，header 的 `SubagentHeaderLineage` 会把它们列出来。host 侧无解——`listChildren` 只按 `origin === 'subagent' && parentSession` 过滤，**不读归档集合**；descriptor 没有隐藏字段，list API 没有过滤参数。

而且 `conversation.session.header.lineage` 是 **single 槽**：官方 `SubagentHeaderLineage` 已以 priority 0 独占，同槽再注册直接抛错，顶替则毁掉官方 UI（`client-client.ts:917-921`）。所以插件改挂同 header 的**叠加** `actions` 槽（list），放一个隐形 `span` 当 DOM 锚点：

```ts
return createElement('span', {
  [SENTINEL_ATTR]: '1',
  style: { display: 'none' },
  ref: sentinelRef,
})
```

### 5.5.2 `aria-label` 前缀匹配

```ts
export const DELEGATE_LABEL_PREFIX = 'meow-memory '   // :39，带尾随空格
export function isMeowDelegateLabel(label: unknown): boolean {
  return typeof label === 'string' && label.startsWith(DELEGATE_LABEL_PREFIX)   // :43
}
```

行隐藏（`:164-177`）：

```ts
const rows = root.querySelectorAll('[role="treeitem"]')
...
const match = isMeowDelegateLabel(row.getAttribute('aria-label'))
const marked = row.getAttribute(ROW_ATTR) === '1'
if (match && !marked) { row.setAttribute(ROW_ATTR, '1'); row.style.display = 'none' }
else if (!match && marked) { row.removeAttribute(ROW_ATTR); row.style.display = '' }
```

| 要素 | 值 | 说明 |
|---|---|---|
| 行选择器 | `[role="treeitem"]` | 子代理列表与工作区树共用 role |
| 判定 | `aria-label` 前缀 `'meow-memory '` | 尾随空格防 `meow-memory-foo` 误伤 |
| 幂等键 | `data-meow-vanish-row="1"` | 有标记才隐藏 → 条件可逆 |
| 恢复 | `style.display = ''` | 不写 `block`，交还宿主 |

前缀来自 host 端给 delegate 子代理命名时的固定前缀（`label` 以 `meow-memory ` 开头），所以这是**宿主侧字符串契约**，不是 DOM 契约——比选择器稳，但仍需 host 端配合。

### 5.5.3 三个数的来源

```ts
const catalog = state?.subagentsByParent?.[current]
const entries = catalog?.state === 'ready' ? (catalog.entries ?? []).filter((e) => e?.kind === 'child') : []
if (catalog?.state !== 'ready') return { known: false, hideTrigger: false, mineCount: 0, othersCount: 0 }
const mine = entries.filter((e) => isMeowDelegateLabel(e.label))
const others = entries.length - mine.length
const lineageTotal = indexSubagentDescendantCount(state?.byId, current)
const hideTrigger = others === 0 && mine.length > 0 && lineageTotal <= mine.length
```

| 数 | 来源 | 含义 |
|---|---|---|
| `mineCount` | `catalog.entries` 里 `kind === 'child'` 且 label 前缀命中 | 目录里**自家**子代理条目数 |
| `othersCount` | `entries.length - mine.length` | 目录里**别人家**条目数（用户自己 fork 的、其它插件的） |
| `lineageTotal` | `indexSubagentDescendantCount(byId, current)`（`:91-111`） | 官方 `byId` 谱系里挂在本会话下的后代总数（复刻官方 `indexSubagentDescendants`，沿 `parentId` 上溯、`seen` 防环） |

`catalog?.state !== 'ready'` 时整体 fail-open（不隐藏、不认领）——目录还没被官方 UI 请求过时，宁可不做事。

### 5.5.4 "只有我的子代理时才连 trigger 一起藏"

判据就是那一行三个 `&&`：

```ts
const hideTrigger = others === 0 && mine.length > 0 && lineageTotal <= mine.length
```

| 条件 | 防什么 |
|---|---|
| `others === 0` | 用户自己还有 fork 的子代理在跑 → **trigger 必须留着**，否则用户看不到自己的子代理列表 |
| `mine.length > 0` | 没有任何自家条目 → 不碰 trigger（本来就没东西可藏） |
| `lineageTotal <= mine.length` | 官方谱系里的后代不超过自家条目数 → 说明这个 parent 下全是我们的 |

三个条件同时成立才成立，任一条不满足就只藏行、不藏 trigger。`lineageTotal` 用 `<=` 而不是 `===`，是为了容忍目录与谱系之间的投影延迟（目录可能还没收录某个子代理）。

trigger 的定位（`:146-157`）：

```ts
const candidates = scope.querySelectorAll<HTMLElement>(':scope [class*="_root"]')
...
if (candidate.querySelector(':scope [class*="_trigger"]') !== null) return candidate
```

从哨兵向上最多 5 跳（`:148`），每层找 `[class*="_root"]` 且**内部含 `[class*="_trigger"]`** 的容器——双条件是为了防撞别的 CSS module 的 `_root`（`:142-143` 注释）。跳过 `candidate.contains(sentinel)` 的（自己的锚点不算）。

### 5.5.5 fail-open 的 warn 文案

`:192-199`：

```ts
export function applyVanishDom(decision: VanishDecision, sentinel: HTMLElement | null): void {
  try {
    vanishRows()
    if (decision.known) applyTriggerVisibility(locateLineageRoot(sentinel), decision.hideTrigger)
  } catch (e) {
    console.warn('[meow-memory] vanish DOM 应用失败（fail-open，保持官方显示）：', e)
  }
}
```

异常时**官方行照常显示**——这是"藏"类功能唯一正确的失败方向（多显示一条比少显示一条安全）。80ms observer 只在 `current` 变化时重挂（`client-client.ts:818-830`，依赖 `[current]`），并顺手 `refreshSubagents(current)` 拉一次目录。

---

## 5.6 设置页：唯一"正规"的 UI，以及它踩过的四个坑

设置页是 18 个文件里唯一走 slot、唯一用 React、唯一有真实表单的界面，也是唯一**不需要 DOM 契约**的——但它踩的坑最多，因为它的对手是"设置写入是异步 RPC，且宿主会静默吞噬失败"。

### 5.6.1 `FIELDS` 全字段表（`client-settings-page.ts:84-138`）

| 组（i18n key） | 字段 key | `sub` | type | 出厂默认 | 标签 i18n key |
|---|---|---|---|---|---|
| `settings.group.base` | `enabled` | — | bool | `true` | `settings.field.enabled.label` |
| `settings.group.inject` | `hitTopK` | — | num | `2` | `settings.field.hitTopK.label` |
| | `titleMax` | — | num | `40` | `settings.field.titleMax.label` |
| `settings.group.reflect` | `reflect` | — | bool | `true` | `settings.field.reflect.label` |
| | `reflectTurns` | — | num | `7` | `settings.field.reflectTurns.label` |
| `settings.group.delegate` | `model` | `delegate` | str | `''` | `settings.field.delegateModel.label`（placeholder 是 i18n key） |
| | `effort` | `delegate` | str | `''` | `settings.field.delegateEffort.label`（同上） |
| `settings.group.dream` | `enabled` | `dream` | bool | `true` | `settings.field.dreamEnabled.label` |
| | `idleMinutes` | `dream` | num | `180` | `settings.field.dream.idleMinutes.label` |
| | `suppressWindows` | `dream` | str（特殊解析） | `[{start:'09:00',end:'12:00'},{start:'14:00',end:'18:00'}]` | `settings.field.dream.suppressWindows.label` |
| | `suppressLeadMinutes` | `dream` | num | `15` | `settings.field.dream.suppressLeadMinutes.label` |
| | `checkMinutes` | `dream` | num | `15` | `settings.field.dream.checkMinutes.label` |
| | `timeZone` | `dream` | str | `'Asia/Shanghai'` | `settings.field.dream.timeZone.label` |
| | `rulesReviewDays` | `dream` | num | `2`（`DEFAULT_RULES_REVIEW_DAYS`） | `settings.field.dream.rulesReviewDays.label` |
| `settings.group.language` | `promptLang` | — | str | **无**（=未设置语义） | `settings.field.promptLang.label` |
| `settings.group.storage` | `projectDir` | — | str | `'.dsh-meow'` | `settings.field.projectDir.label` |
| | `homeDir` | — | homeDir（radio 三预设+自定义） | `''` | `settings.field.homeDir.label` |
| | `autoMigrate` | — | bool | `true` | `settings.field.autoMigrate.label` |

字段规格类型（`:70-77`）：

```ts
interface FieldSpec {
  key: string
  sub?: string
  label: UiKey
  type: 'bool' | 'num' | 'str' | 'homeDir'
  hint?: UiKey
  placeholder?: string
}
```

`label`/`hint`/`placeholder` 存的是 **i18n 键而不是文案**（`:65-69`）：渲染时才查表，语言切换自动跟随（页面订阅 `onUiLocaleChange` 重渲染）。`placeholder` 允许两种形态（`:140-146`）：是已知键则翻译（`settings.field.delegateModel.placeholder`），否则原样（`'.dsh-meow'`、`'09:00-12:00, 14:00-18:00'`）。

**没有 `min`/`max`**：数字输入只做了 `Number.isFinite` + 与旧值比较（`:486-495`），范围校验在 host 的 zod schema 里。越界值时客户端会先乐观显示，写入被拒后回滚（见 5.6.5）。

### 5.6.2 峰时窗口：`SUPPRESS_RE` 与真实解析器

```ts
const SUPPRESS_RE = /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/          // :148

export function parseSuppressWindows(text: string): { value?: Array<{start:string;end:string}>; error?: string } {
  const trimmed = text.trim()
  if (trimmed === '') return { value: [] }
  const out: Array<{ start: string; end: string }> = []
  for (const part of trimmed.split(/[,，]/)) {
    const seg = part.trim()
    if (!seg) continue
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(seg)
    if (!m) return { error: t('settings.suppress.format', { value: seg }) }
    out.push({ start: m[1], end: m[2] })
  }
  if (out.length === 0) return { error: t('settings.suppress.atLeastOne') }
  return { value: out }
}
```

| 规则 | 行为 |
|---|---|
| 全空字符串 | `{ value: [] }`——**允许清空**（=不抑制任何时段），不是错误 |
| 分隔符 | `,` 或中文 `，`（`:155` 的 `/[,，]/`） |
| 段内 | 允许 `-` 两侧有空格（`\s*-\s*`） |
| 格式 | `HH:MM-HH:MM`，小时 1–2 位、分钟固定 2 位 |
| 不校验 | 小时 <24、分钟 <60、start < end、跨零点——**都不管**（交给 host 端语义） |
| 归一化 | **不做**：`9:00-12:00` 原样保留为 `9:00`，不回填前导零 |
| 编辑态 | 只有 `suppressText !== null` 才算编辑态；`onBlur` 才解析+保存（`:497-513`） |
| 错误展示 | 输入框加 `meowmm_set_input_err` 红边（`:501`）+ 行内红字（`:564-566`） |

注意 `SUPPRESS_RE` 声明后**再没有被引用**——真正的校验用的是 `:158` 里另一条带捕获组的正则。两套规则不一致（前者不允许空格，后者允许），是重构残留（见 §5.9-E3）。

### 5.6.3 `apply()`：单层键 → 父对象

宿主的 `scope.set` 只接受**单层键名**（客户端实现写死 `path: [field]`），而 dream/delegate 是嵌套对象。所以 `apply` 的合成逻辑是（`:269-278`）：

```ts
if (spec.sub === undefined) {
  setOk = await scope.set(spec.key, newValue)
} else {
  const user = scope.getSnapshot().user as Record<string, unknown> | undefined
  const parent = { ...((user?.[spec.sub] as Record<string, unknown>) ?? {}) }
  parent[spec.key] = newValue
  setOk = await scope.set(spec.sub, parent)
}
```

三个"不能"（注释 `:251-257`）：

| 做法 | 为什么不行 |
|---|---|
| 基于**合成值**（`snap.value`）合成父对象 | 会把 base 预填值整个搬进 user 层 → 所有徽章变"已覆盖" |
| 取 `mergedValue[key]` | 取的是**顶层同名键**（`dream.enabled` 会取到顶层 `enabled`）或 `undefined`——2026-09-03 弹回 bug 的根因 |
| 用渲染闭包里的 `snap` | 连续改同一子对象两个字段时闭包快照滞后 → 第二次 patch 丢掉第一次写入（`:272-273`），所以读 `scope.getSnapshot()` |

`scope.set` 永不 reject（`:255-256`）：校验被拒时 client 静默 recover 重载镜像，所以**成功与否只能回读判定**。

### 5.6.4 `landed()`：写完怎么确认真的生效

```ts
const landed = (): boolean => {
  const v = scope.getSnapshot().user as Record<string, unknown> | undefined
  const cur = spec.sub === undefined ? v?.[spec.key] : (v?.[spec.sub] as Record<string, unknown> | undefined)?.[spec.key]
  return jsonEqual(cur, newValue)
}
if (landed()) { flashSaved(); return true }
await new Promise((resolve) => window.setTimeout(resolve, 300))
if (landed()) { flashSaved(); return true }
clearDraft(spec)
setError(t('settings.saveNotApplied'))
if (spec.sub === undefined) void probeMutationRejection(spec.key, newValue)
return false
```

| 要素 | 值 | 说明 |
|---|---|---|
| 判定口径 | `user` 层字段 **结构相等**（`jsonEqual`，`:192-203`） | 镜像值是冻结快照的深拷贝，引用必不同 → 只能按结构比 |
| 首次复查 | 立即 | 大多数写入同步可见 |
| 补偿 | `300ms` 后二次复查 | "写入被后续写排队 supersede 时镜像尚未 publish"（`:301`） |
| 失败 | 清草稿 + `settings.saveNotApplied` + 探针 | 清草稿才能真正回落服务器值（`:307-309`） |
| 诊断留痕 | `console.info('[meow-memory] settings write', …)` | 一次看全 `mode` / `setReturned` / `userNow`（`:285-289`） |

`jsonEqual` 是手写的（不能 `JSON.stringify` 比，键序不稳）——数组按元素递归、对象按键数+每键递归。

### 5.6.5 `mode === 'memory'`：只读镜像是什么意思

dsh 0.1.7 在**非 loopback 连接**下把 `configForms` 的 `persistence` 降为 `'memory'`：`describe` 仍然报 `writable: true`，但所有写入在客户端本地丢弃、**根本不达宿主**。这是最恶劣的一种失败——UI 显示可写、点了"保存"、值也变了，但重启即丢。

插件的应对是**提前亮牌**（双保险）：

```ts
if (snap.mode === 'memory') {         // :263-266
  setError(t('settings.mirrorReadonly'))
  return false
}
```

```ts
snap.mode === 'memory' ? el('div', { className: 'meowmm_set_mirrornote' }, t('settings.mirrorReadonly')) : null   // :586
```

| 层 | 位置 | 效果 |
|---|---|---|
| 页面级 | 顶部橙色横幅（`meowmm_set_mirrornote`，CSS `:58`） | 打开页面就知道"这是只读镜像" |
| 字段级 | `apply()` 首行拦截 | 不再走"保存未生效"的误导文案，直接给精准原因 |

zh 文案（`client-zh.ts:85`）："当前为非本机连接：dsh 将设置页降为只读镜像，任何修改都不会被保存。请在宿主本机通过 127.0.0.1 访问 dsh 后再修改配置。"

### 5.6.6 `reset()`：出厂默认值的来源

```ts
const def = factoryDefaultOf(spec)
if (def === undefined) { /* 删 user 层该字段（父对象空了才 unset 父键） */ }
else {
  const value = JSON.parse(JSON.stringify(def))   // 深拷贝：suppressWindows 是数组
  ...
}
```

| 分支 | 行号 | 行为 |
|---|---|---|
| `def !== undefined` | `:343-353` | **写入出厂默认值**（不是删键） |
| `def === undefined`（只有 `promptLang`） | `:331-342` | 删字段 → 回落 base（语义=未设置） |
| 子字段 + 要删 | `:336-341` | `scope.unset` 只认单层键，`unset` 父键会连坐整个子对象 → 先 clone 父对象删该键，空了才 `unset` 父键 |

为什么不是"删掉 user 层、显示回落 base"（`:317-326`）：

> base = 出厂默认 + patch 基线（cordis.patch.yml），patch 里手编的非默认值会被当成"默认"还给用户——2026-09-10 猫猫实证踩到：patch 写死的 `zai-coding-cn/glm-5.3-flash` 成了「反思/梦境换模型」的恢复默认结果，而他期望这里为空（=主模型）。

`factoryDefaultOf`（`client-defaults.ts:62-68`）从 `CONFIG_DEFAULTS` 取，取不到返回 `undefined`——调用方据此区分"有出厂默认"与"语义=未设置"两条分支。`client-defaults.ts:14-16` 还立了条硬约束：**本文件不得 import 任何 host 依赖**（它会被打进 client bundle）。

"已覆盖"徽章的判定也跟着改（`:385-389`）：

```ts
const def = factoryDefaultOf(spec)
const overridden = def === undefined ? inUserLayer(snap.user, spec) : !jsonEqual(raw, def)
```

有出厂默认的字段看"当前生效值 ≠ 出厂默认"（patch 基线的非默认值同样算覆盖），与 `reset` 写入出厂默认的语义对齐。

### 5.6.7 错误提示的展示方式

| 场景 | 展示 | 位置 |
|---|---|---|
| 保存被拒 | 页面级红字 `meowmm_set_err`（`#f43f5e`, `12px`） | `:589`，CSS `:57` |
| 峰时格式错 | 输入框红边 + 行内红字（实时，随输入） | `:501`、`:564-566` |
| 只读镜像 | 橙色横幅 | `:586` |
| 不可写 | `settings.readonly` 灰字 | `:587` |
| 保存成功 | 绿字 `settings.saved`，4s 后消失（`flashSaved`，`:236-239`） | `:588` |
| 加载中 / 不可用 | 单行灰字 | `:376-381` |

`flashSaved` 的定时器没有清理（`setSavedAt` 在卸载后调用会警告）——见 §5.9-B3。

### 5.6.8 挂载：两条腿 + 短轮询

```ts
const settingsScope = softService(ctx, 'settingsScope')
if (settingsScope !== undefined) return mountWithScope(settingsScope.bind({ namespace: SETTINGS_NS }))
// 0.1.7 腿：等 configForms 提供方就绪
const configForms = softService(ctx, 'configForms')
if (configForms === undefined || typeof configForms.get !== 'function') return
mountDisposer = mountWithScope(configForms.get(SETTINGS_NS))
```

| 腿 | 版本 | 取得 scope 的方式 | 形状 |
|---|---|---|---|
| ① | 0.1.6 | `settingsScope.bind({ namespace: 'meow-memory' })` | `getSnapshot` 的 `status/value/base/user/writable/mode` + `subscribe` + 单层 `set/unset` |
| ② | 0.1.7 | `configForms.get('meow-memory')` | **同构**（注释 `:10-13`："其 getSnapshot/subscribe/set/unset 与组件消费的 scope 形状同构，组件零改动"） |

轮询（`:695-699`、`:801-810`）：

```ts
const pollMs = opts?.pollMs ?? 400
const maxPollAttempts = opts?.maxPollAttempts ?? 75
...
pollTimer = setInterval(() => {
  attach()
  attempts += 1
  if (mountDisposer === null && attempts >= maxPollAttempts) {
    stopPoll()
    console.info('[meow-memory] configForms 服务未就绪（0.1.7 设置页未注册；插件其余功能不受影响）')
  }
}, pollMs)
```

`400ms × 75 ≈ 30s` 后放弃并留一行日志。为什么不用 `inject` 等它——同 §5.1.4。

slot 注册（`:733-763`）有一个细节：`settings.section` 在 `sidebar.settings` 的 children 表里，外壳未挂载前注册会抛 `slot settings.section is not declared`。所以用 **`slots.inject(...)` 回调作为"就绪信号"**：

```ts
let slotReady = false
const disposeInjection = ctx.slots.inject('settings.section', () => {
  slotReady = true
  registerSection()
})
const unsubscribeLocale = onUiLocaleChange(() => {
  if (!slotReady) return
  registerSection()
})
```

以及 `label` 是"注册者本地化"的文案（`:720-722`）：外壳不订阅 locale，所以每次语言切换都**销毁重注册**整条 section（`disposeEntry?.()` → 再 `register`）。

### 5.6.9 写入被拒的取证探针

0.1.7 的 `configForms.set` 只回 `false`，把服务端错误 envelope 整个吞掉，且宿主拒写零日志。所以 `probeMutationRejection`（`:622-677`）在失败后**用同 ops 直发一次** `remote.mutate`，把 envelope 打到 console：

| 步骤 | API | 判读 |
|---|---|---|
| 取 revision | `remote.describe()` → `view.namespaces.find(ns === 'meow-memory')` | 注意 typert 信封是 `{ok, value:{namespaces}}`，直读 `.namespaces` 恒 `undefined`（`:635-637` 记录首版探针的坑） |
| 重放写入 | `remote.mutate('meow-memory', [{ op: 'set', path: [field], value }], ns.revision)` | `ok=true` → 之前拒因是 revision 围栏；`ok=false` → envelope.error 即真拒因 |
| 二分实验 | `remote.update('meow-memory', { [field]: value }, ns.revision)` | `update ok=true` → 拒因锁在 mutate 专属段 |

探针的副作用见 §5.9-E4（它可能把写入"顺手"补上）。

---

## 5.7 i18n：96 个键、三种语言、一条回退链

### 5.7.1 键集与三语覆盖

`client-keys.ts:10-114` 是唯一的键集真源，`UI_KEYS` 数组 + `UiKey` 类型：

```ts
export type UiKey = (typeof UI_KEYS)[number]
```

三语包的类型是 `Record<UiKey, string>`（`client-zh.ts:12`），所以**少一个键编译不过、多一个键也是类型错误**（`client-keys.ts:4-8`）。运行时另有 `missingKeys` / `extraKeys`（`:120-127`）供测试与外部语言包校验。

| 语言 | 键数 | 行数 | 组注释行号 |
|---|---|---|---|
| zh | 96 | 124 | `:13` 折叠 / `:23` 注入 / `:33` 气泡 / `:40` 菜单 / `:51` 设置 / `:121` 日期 |
| en | 96 | 135 | `:24` / `:34` / `:44` / `:51` / `:62` / `:132` |
| pt-br | 96 | 126 | `:15` / `:25` / `:35` / `:42` / `:53` / `:123` |

### 5.7.2 `FALLBACK_CHAIN`

`client-core.ts:51-55`：

```ts
const FALLBACK_CHAIN: Readonly<Record<string, readonly string[]>> = {
  zh: ['zh', 'en'],
  en: ['en'],
  'pt-br': ['pt-br', 'en'],
}
```

`staticTranslate`（`:180-192`）按链查，最后兜到 `DICTS.en[key] ?? key`：

```ts
const chain = FALLBACK_CHAIN[locale] ?? [locale, 'en']
let template: string | undefined
for (const lang of chain) {
  const hit = DICTS[lang]?.[key]
  if (hit !== undefined) { template = hit; break }
}
if (template === undefined) template = DICTS.en[key] ?? key
return fill(template, params)
```

| 场景 | 结果 |
|---|---|
| pt-br 缺某键 | 落 en（DSH 侧也是 `fallback: 'en'`，注册时声明 `addLanguage({ id:'pt-br', …, fallback:'en' })`，`:242`） |
| 所有字典都缺 | 显示**键名本身**（`'fold.title.dream'`），绝不空串 |
| 未知 locale | `FALLBACK_CHAIN[locale] ?? [locale, 'en']` → 落 en |

`fill`（`:195-202`）用 `replaceAll(name, () => String(value))`——函数形式，正文里的 `$&` / `$1` 不被特殊解释。占位符形态是 `{name}`（如 `fold.status.remembered` 的 `{title} · 新增记忆 {n} 条`）。

`t()` 是双路径（`:355-367`）：有 locale 服务时走 `service.bind(NS)`，返回键名则视为"服务里没这个键"落静态查表；服务抛异常也落静态查表。

### 5.7.3 `registerUiReplayer` / `replayUiForLocale`

存在的理由（`client-i18n-replay.ts:3-13`）：

```ts
 * 为什么需要：插件的大部分界面不是 React 渲染的，而是纯 DOM 原位插入（折叠横条、
 * 打点气泡、会话菜单项）。那些节点只在「应用一次」时写入文本，语言切换（DSH
 * 设置 → 通用 → 语言）不会自动重放它们。
 *
 * 机制：各管理器把自己的「用当前语言重放可见 UI」函数注册进来；i18n 层的
 * onUiLocaleChange 触发时统一调用一遍。要求重放函数幂等——与 MutationObserver
 * 自愈同款纪律（只写差异值，不重建节点），所以重放不会自我循环。
```

实现只有 20 行：

```ts
const replayers = new Set<() => void>()
export function registerUiReplayer(fn: () => void): () => void {
  replayers.add(fn)
  return () => { replayers.delete(fn) }
}
export function replayUiForLocale(): void {
  for (const fn of [...replayers]) {
    try { fn() } catch (error) { console.error('[meow-memory] UI 语言重放失败：', error) }
  }
}
onUiLocaleChange(() => { replayUiForLocale() })   // :49-51 模块级订阅
```

**调用点清单**：

| 后台 | 注册点 | 重放内容 |
|---|---|---|
| 会话菜单项 | `client-dream-skip.ts:455-457` `registerUiReplayer(() => syncOpenMenuLabels())` | 已注入菜单项的文案（`retitleLeaf` 再跑一遍） |
| 折叠横条 | `client-client.ts:690` `onUiLocaleChange(apply)` | `ensureAnchor` 里的 `foldLabel` + `bar.title` |
| 注入横条 | 同上（`applyInjectionFold` 在同一 `apply` 里） | `t('inject.bar')` + 复制按钮 title/aria-label |
| 设置页 | `client-settings-page.ts:208-211` `useUiLocale()` + `:760-763` | 整页重渲染 + `settings.section` 重注册（`label` 需换语言） |
| 气泡 | `client-delegate-notice.ts:359`（状态事件触发 `apply`） | 文案在 `applyDelegateNotices` 里按 `t()` 取 |

为什么只有菜单项用 `registerUiReplayer` 而不是各自订阅：折叠/注入已经有 `apply` 这条幂等通道（observer 会不停调用），直接复用；菜单项的注入是"按需一次性"的，没有等价的常驻重放通道，所以单独注册。

### 5.7.4 冷启动 1s×30 重试

问题（`client-core.ts:95-105`）：

> 冷启动时序：client apply 可能跑在宿主 locale 服务之前——`installI18n` 首次探测拿不到服务，走一次性回退（`browserLocale` 定格）且原实现永不纠正 → 冷启动后 UI 整会话卡英文（#32 桌面端实测，#33 重复报告）。

修复**区分两种"没服务"**：

| 情形 | 判据 | 行为 |
|---|---|---|
| ctx 本身没有 `get` 能力（老宿主/受限动态包） | `typeof ctx?.get !== 'function'` | 永久回退，`stopLocaleRetry()`，不重试 |
| `ctx.get` 存在但 locale 未注册（纯时序） | `typeof ctx?.get === 'function'` | `armLocaleRetry(ctx, warn)` 有界轮询 |

```ts
let localeRetryMs = 1_000
let localeRetryMax = 30
...
const tick = (): void => {
  localeRetryTimer = undefined
  localeRetryAttempts++
  let svc: LocaleServiceLike | null = null
  try { svc = probeLocaleService(ctx) } catch { svc = null }
  if (svc !== null) { installI18n(ctx, warn); return }   // 幂等重入：注册 + subscribe + notify
  if (localeRetryAttempts >= localeRetryMax) return       // 封顶放弃
  localeRetryTimer = setTimeout(tick, localeRetryMs)
}
```

30 次 × 1s ≈ 30s 上限，**定时器有界自灭、不挂 dispose**（`:104-105`）。就绪后重入 `installI18n`，幂等靠 `registeredLocales` / `registeredDicts`（`:89-92`）——重复 install 只跳过，宿主侧"已注册"错误（含 `already` 字样）按幂等成功处理（`:246-252`，#54）。

`probeLocaleService`（`:112-116`）要求 `getLocale` + `register` 两个方法都在才算数，避免拿到半个服务。

### 5.7.5 缺键时的表现

| 层 | 行为 | 位置 |
|---|---|---|
| 编译期 | `Record<UiKey, string>` 缺键即类型错误 | `client-zh.ts:12` |
| 运行时（服务路径） | `translate(key)` 返回键名 ⇒ 落静态查表 | `client-core.ts:361` |
| 运行时（静态路径） | 链上都没有 ⇒ `DICTS.en[key] ?? key` | `:190` |
| 测试 | `missingKeys` / `extraKeys` 双向校验 | `client-keys.ts:120-127` |

### 5.7.6 zh 全部键名（按组）

| 组 | 键 |
|---|---|
| 折叠横条（8） | `fold.title.reflect` `fold.title.dream` `fold.status.running` `fold.hint.running` `fold.status.interrupted` `fold.status.remembered` `fold.status.updated` `fold.status.nothing` |
| 注入横条（8） | `inject.bar` `inject.kind.first` `inject.kind.hit` `inject.expand` `inject.collapse` `inject.copy` `inject.copied` `inject.result` |
| delegate 气泡（5） | `notice.reflect.running` `notice.reflect.done` `notice.dream.running` `notice.dream.done` `notice.dream.interrupted` |
| 会话菜单（9） | `part.menu` `part.state.active` `part.state.writeonly` `part.state.readonly` `part.state.exited` `part.panel.inject` `part.panel.consolidate` `part.panel.on` `part.panel.off` |
| 设置页·框架（16） | `settings.title` `settings.summary` `settings.loading` `settings.unavailable` `settings.readonly` `settings.saved` `settings.badge.override` `settings.badge.default` `settings.reset` `settings.saveFailed` `settings.saveNotApplied` `settings.resetFailed` `settings.resetNotApplied` `settings.suppress.format` `settings.suppress.atLeastOne` `settings.mirrorReadonly` |
| 设置页·分组（7） | `settings.group.base` `settings.group.inject` `settings.group.reflect` `settings.group.delegate` `settings.group.dream` `settings.group.language` `settings.group.storage` |
| 设置页·字段（41） | `settings.field.enabled.label/hint`、`projectDir.label/hint`、`homeDir.label/hint`、`homeDir.preset.default/dshStorage/pluginRoot/custom`、`autoMigrate.label/hint`、`hitTopK.label/hint`、`titleMax.label/hint`、`reflect.label/hint`、`reflectTurns.label/hint`、`delegateModel.label/hint/placeholder`、`delegateEffort.label/hint/placeholder`、`dreamEnabled.label`、`dream.idleMinutes.label/hint`、`dream.suppressWindows.label/hint`、`dream.suppressLeadMinutes.label`、`dream.checkMinutes.label`、`dream.timeZone.label/hint`、`dream.rulesReviewDays.label/hint`、`promptLang.label/hint/placeholder` |
| 折叠占位（1） | `fold.body.unloaded`（插在字段组里，`client-keys.ts:96`） |
| 日期时间（2） | `datetime.ymd` `datetime.ymdFull` |

合计 8+8+5+9+16+7+41+1+2 = 96。

---

## 5.8 与宿主的耦合点总表（本章最重要的一张表）

这张表列出客户端层**全部**对宿主 UI 的隐式依赖。每一条都是"宿主改一行，这边静默失效"的候选。

### 5.8.1 DOM 选择器

| # | 选择器 | 位置 | 用途 | 失效后果 | fail-open? |
|---|---|---|---|---|---|
| 1 | `[data-conversation-scroll]` | `client-client.ts:770`、`:621`；`client-conversation-dom.ts:4`、`:6` | 折叠根的定位（`sentinel.closest(...)`） | 找不到 → 不挂载折叠（`useLayoutEffect` 直接 return） | ✅（完全不做事） |
| 2 | `[data-chat-flow]` | `client-conversation-dom.ts:3`、`:6`、`:12` | 消息流容器 | 无容器 → 全部 DOM 写入跳过 | ✅ |
| 3 | `[data-chat-flow-key="..."]` | `client-client.ts:153`、`:290`、`:673`；`delegate-notice:287` | 行匹配（折叠/注入/隐藏判定） | 行找不到 → 不折叠、不隐藏、气泡不更新 | ✅ |
| 4 | `[data-chat-turn="N"]` | `client-client.ts:174`、`:460` | 锚点回退（0.2.x） | 回退失效 → 横条不出现 | ✅ |
| 5 | `[data-chat-call-id]` | `client-client.ts:326-330` | 展开卡片里剔除工具块 | 不剔除 → 卡片里多出工具外壳（脏但不坏） | ✅（视觉降级） |
| 6 | `[data-chat-anchor-key]` / `[data-chat-flow-kind]` | `client-client.ts:320-321` | 克隆体去属性 | 不去 → 克隆体可能被宿主再次匹配（潜在重复渲染） | ⚠️ |
| 7 | `[data-variant="think"]` / `[data-disclosure-row]` | `client-client.ts:268-274` | think/tool 详情增强 | 找不到 → 克隆行展开无内容（"点不开"） | ✅（已有内容仍在） |
| 8 | `nav[style]` + `--turn-rail-inset` + `button[aria-label]` | `client-client.ts:620-626` | 隐藏 memory 轮的导航刻度 | 找不到 → 刻度照常显示（用户困扰回归） | ✅ |
| 9 | `div[role="treeitem"][class*="_sessionRow"]` | `client-dream-icon.ts:146`；`client-dream-skip.ts:45` | 会话行 | 失效 → 无月牙、菜单项不注入 | ✅ |
| 10 | `[class$="_slot"]`（行内） | `client-dream-icon.ts:184` | 状态槽插入点 | 无槽 → 退化行首内联（`:197-209`） | ✅（有降级） |
| 11 | `[class*="_rowActions"]` | `client-dream-skip.ts:39` | 判断点击是否落在"…"按钮 | 失效 → `captureSessionIdFromTarget` 恒 null → 无 `pendingSid`（只影响兜底） | ✅ |
| 12 | `[role="treeitem"][class*="_sessionRow"][class*="_menuOpen"]` | `client-dream-skip.ts:52` | 认出"菜单开着的会话行" | 失效 → 功能整体消失（**故意 fail-closed**，防错注入） | ❌（按设计消失） |
| 13 | `[role="menu"]` / `[role="menuitem"]` | `client-dream-skip.ts:170`、`:298`、`:350`、`:363` | 菜单容器 / 模板项 | 无模板 → 不注入；`role=menu` 改名 → 不注入 | ✅ |
| 14 | `[class*="_root"]` + 内部 `[class*="_trigger"]` | `client-delegate-vanish.ts:149`、`:152`、`:185` | 定位 lineage trigger | 找不到 → 只藏行、不藏 trigger | ✅ |
| 15 | `[role="treeitem"]` + `aria-label` 前缀 `'meow-memory '` | `client-delegate-vanish.ts:165-167` | 子代理行隐藏 | 前缀变 → 行照常显示 | ✅ |
| 16 | `[data-trigger-menu]` + `button[id^="dsh-slash-option-command-"]` | `client-menu-dream.ts:32`、`:34`、`:48`、`:59` | `/` 菜单 dream 行装饰 | 失效 → 0.1.6 菜单天然不命中；0.1.7 改名则装饰失效 | ✅ |
| 17 | `button[id^=...] > span` 的 `textContent === 'dream'` | `client-menu-dream.ts:51`、`:87` | 认出 dream 行 | 描述文案改 → 认不出（装饰静默失效） | ✅ |
| 18 | `style[data-meow-memory-css]` / `style[data-meow-dream-icon-css]` / `style[data-plugin-css="..."]` | `client-client.ts:896-902`；`dream-icon:287-294`；`delegate-notice:256-265`；`settings-page:685-692` | 样式去重/热重载清理 | 不去重 → 多代规则堆积（旧规则以同等特异性命中新 DOM） | ⚠️ |

### 5.8.2 React 内部结构

| # | 依赖 | 位置 | 用法 | 失效后果 | fail-open? |
|---|---|---|---|---|---|
| 19 | `__reactFiber$` 前缀属性 | `client-dream-icon.ts:92`（`FIBER_KEY_RE = /^__reactFiber\$/`） | 找行元素的 fiber | React 改内部属性名 → 读不到 id | ✅（`:29` "找不到 fiber → 该行跳过，静默降级"） |
| 20 | fiber `.return` 链 ≤ 8 跳 + 第一个字符串 `key` | `client-dream-icon.ts:109-113` | 取 `key` = session id（渲染时 `key={node.id}`） | 层级变深 / key 不再用 id → 恒 null | ✅ |
| 21 | `state.current` / `state.byId` / `state.subagentsByParent` | `client-client.ts:802-804` | 读官方 sessions store | 字段改名 → 决策 fail-open（`known:false`） | ✅ |
| 22 | `catalog.state === 'ready'` + `entries[].kind === 'child'` | `client-delegate-vanish.ts:121-124` | 目录就绪判定 | 形状变 → 不藏 trigger | ✅ |
| 23 | `useChat(selector)` / `props.session` 双形态 | `client-client.ts:726-740` | 取 chat 快照 | 两版都拿不到 → 不折叠（`computeFoldGroups` 返回 `[]`） | ✅ |

### 5.8.3 数据属性与 CSS 变量（插件写、宿主读或反之）

| # | 名称 | 方向 | 位置 | 说明 |
|---|---|---|---|---|
| 24 | `data-meow-*`（全部 20+ 个，见 §5.2.8/§5.3.3/§5.4.2/§5.5.2） | 插件写 | 各自模块 | 命名空间隔离，宿主不认也不冲突 |
| 25 | `[data-conversation-scroll]` 上的 `scrollHeight`/`clientHeight`/`scrollTop` | 宿主提供 | `client-client.ts:666-682` | #109 滚动修复的输入 |
| 26 | `--dsw-alias-label-secondary` / `--dsw-specific-bubble` 等 token | 宿主提供 | `client-client.ts:56`、`:93-94`、`:204`；`settings-page` CSS 全文 | 主题化依赖；token 改名 → 回退硬编码色（`var(..., rgba(...))` 两参形态） |
| 27 | `nav.style.getPropertyValue('--turn-rail-inset')` | 宿主写 | `client-client.ts:622` | 唯一可用的"这是宿主导航框"信号 |
| 28 | `slot` 名 `conversation.composer.dock` / `conversation.session.header.actions` / `settings.section` | 宿主定义 | `client-client.ts:909`、`:926`；`settings-page:743` | slot 名改 → `slots.inject` 抛/空转，对应功能全失 |
| 29 | `settings.section` 条目契约 `{ id, order, label, inject }` | 宿主定义 | `settings-page:741-750` | 契约改 → 设置页注册失败（只警告） |
| 30 | `scope.getSnapshot()` 形状 `{status,value,base,user,writable,mode}` | 宿主定义 | `settings-page:219-226` | 缺字段 → 渲染 `undefined`，字段全空 |
| 31 | `remote.settings.describe/mutate/update` | 宿主定义 | `settings-page:634-663` | 探针失效（只影响取证，不影响功能） |
| 32 | `GET /meow-memory/dreamed-sessions`、`GET|POST /meow-memory/skip-dreams` | 插件自己的路由 | `dream-icon:228`、`:251`；`dream-events:62-63`；`dream-skip:381`、`:411` | 路由缺失（旧 host） → 静默降级，图标/气泡/面板退化为静态 |
| 33 | `aria-label`/`title` 文案（宿主菜单项、导航刻度） | 宿主提供 | `client-client.ts:624`（取数字）；`settings-page` 不依赖 | 文案本地化不影响数字提取 |

### 5.8.4 失败后果分级

| 级别 | 定义 | 本章条目 |
|---|---|---|
| L1 静默降级（推荐） | 功能消失，应用正常 | #1-#6、#8-#11、#13-#17、#19-#23、#31-#32 |
| L2 视觉降级 | 功能在但不好看/不全 | #7、#12（内联图标）、#27 |
| L3 脏 DOM / 重复渲染 | 可能出现重复节点 | #6、#18 |
| L4 功能性错误 | 数据写错 / 用户内容丢失 | 无（`exact` 修掉的就是这一类，见 §5.2.7） |
| L5 应用崩溃 | 整树卸载 / 打不开 | 无（`#105` 的 try/catch 与"只追加不 replaceChildren"就是为堵这两条） |

---

## 5.9 疑点：脆弱点、泄漏、重复渲染、竞态

### A. 脆弱点（宿主改版即失效）

**A1. `_sessionRow` / `_slot` / `_menuOpen` / `_rowActions` / `_root` / `_trigger` 六个 CSS Modules local 名。**
全部靠 `class*=` 子串匹配。宿主把这些 local 名改掉（例如 `sessionRow` → `sessionItem`），月牙、菜单项、trigger 隐藏同时失效，且**没有任何日志**——用户只会觉得"这插件突然没反应了"。缓解手段只有注释里那句"升级 hash 变化仍稳定"（`client-dream-icon.ts:175-177`）：hash 变了没事，local 名变了就完。

**A2. `data-chat-*` 五个属性 + `data-conversation-scroll`。**
折叠是整套里最依赖宿主 DOM 的功能：`[data-chat-flow-key]` 没了就找不到行，`[data-chat-turn]` 没了就没有回退，两者都没 → 横条不出现、原行照常显示（fail-open，但功能等于没有）。`chatKeyOrder` 用 `store.values()` 做鸭子类型探测（`client-fold.ts:182-183`），宿主换 store 实现（`Map` 换成自研结构且不暴露 `values()`）→ 回退为"只按 order"，0.2.x 上会漏掉被隐藏的 context 节点（`#53/#58/#72` 会复发）。

**A3. React fiber 内部属性。**
`__reactFiber$` 是 React 17+ 的实现细节，不是公开 API。React 19 仍在，但一旦改名（或引入 Offscreen/Fragment 包装让 `key` 上移/下沉），`readSessionId` 恒 `null` → 月牙与菜单项**整体消失**（`client-dream-skip.ts` 还会因为 `resolveMenuSessionId` 拿不到 id 而 fail-closed）。这是全章最脆弱的一条：它依赖的不是"文档没承诺"，而是"实现没承诺"。

**A4. `aria-label` 前缀 `'meow-memory '`。**
这是唯一一条**跨 host/client 的字符串契约**：host 端给 delegate 子代理起名时必须用这个前缀。改 host 命名规则 → 隐藏功能静默失效。它比选择器"稳"，但稳定性来自 host 是自己的代码，不是来自契约。

**A5. `/` 菜单的中文硬编码。**
`client-menu-dream.ts:36-40`：

```ts
const DREAM_SHORT = '手动唤起一次记忆整理'
const DREAM_LABEL = '记忆整理'
const DREAM_LONG_PREFIX = '手动唤起一次记忆整理（dream）'
```

**这个文件一行 i18n 都没 import**（全文件无 `import` 语句）。后果有三层：
1. en/pt-br 用户看到中文名（`记忆整理`）与中文短描述；
2. `DREAM_LONG_PREFIX` 匹配的是 host 注册的 description 全文前缀——若 `promptLang` 或宿主目录按语言注册描述，前缀不匹配 → 描述不被替换（长文截断问题回归）；
3. `findDreamRow` 靠 `span.textContent === 'dream'` 认行（`:51`），装饰后 nameSpan 变成 `记忆整理`、注释说"已装饰=别名 span"（`:46`）——**再跑一次时靠别名 span 的 `'dream'` 认行**。这意味着重放路径依赖"我们自己插的那个 span 还在"，一旦 React 重渲染只保留名字不保留别名，`findDreamRow` 返回 null，装饰整体失效且无法自愈（`:77` 的 `decorateRow` 只有在 `findDreamRow` 命中后才会被调用）。

**A6. `--turn-rail-inset` 内联变量。**
宿主若改用 `<div>` 而非 `<nav>`、或去掉内联变量改 CSS 类，导航刻度隐藏失效（用户原本拍板要隐藏的困扰回归）。

### B. 内存泄漏 / 未清理资源

| # | 资源 | 是否 dispose | 位置 | 风险 |
|---|---|---|---|---|
| B1 | 折叠 MutationObserver | ✅ `disconnect()` | `client-client.ts:698` | — |
| B2 | 折叠 80ms timer | ✅ `clearTimeout` | `:697` | — |
| B3 | `flashSaved` 的 4s `setTimeout` | ❌ **未清理** | `settings-page:236-239` | 设置页卸载后触发 `setSavedAt` → React 警告（不会崩，但不是干净卸载） |
| B4 | 设置页 configForms 轮询 | ✅ `stopPoll()` | `:812` | — |
| B5 | 设置页共享表单实例 | ❌ **刻意不 dispose** | `:708-709` 注释 | `configForms` 内部缓存该实例；dispose 后热重载 `get` 会拿到死表单 |
| B6 | 图标 observer / timer / 订阅 | ✅ 三者都清 | `dream-icon:306-312` | 还额外移除已注入图标与 style |
| B7 | dream 轮询 `setInterval` | ✅ 计数归零即停 | `dream-events:145-151` | 但 `hasBaseline` 是模块级，热重载后新实例仍带旧基线（见 B11） |
| B8 | 菜单 observer / listener / 注入项 | ✅ 全清 | `dream-skip:459-468` | 面板也 `closeScopePanel()` |
| B9 | **菜单面板的全局单例** | ⚠️ 部分 | `dream-skip:196-201` | `openPanel`/`openPanelMenu`/两个 handler/`panelRerender` 都是**模块级**。热重载起新模块实例时旧实例的 DOM 面板若还开着，新实例的 `closeScopePanel` 拿不到它（变量不同）→ **僵尸面板留在 DOM**，且它的 pointerdown 监听仍在。dispose 路径覆盖了正常卸载，但热重载顺序（旧 dispose 是否被调用）不由插件决定 |
| B10 | 气泡 CSS style 标签 | ❌ 不删 | `delegate-notice:250-266` | 刻意：`ensureCss` 内容一致即复用、不一致才重建；dispose 不删（与折叠 CSS 同策略，靠"注入前先删旧"收敛） |
| B11 | `dreamStateBySession`（气泡状态表） | ✅ `clear()` | `delegate-notice:371` | 但 `hasBaseline`/`lastStates` 等轮询基线不清（`dream-events` 无 dispose 钩子），热重载后新旧模块实例各有一份轮询状态——旧实例的 `setInterval` 已停，只是内存里留一份快照，可接受 |
| B12 | `bodySigs` WeakMap | ✅ 随元素回收 | `client-client.ts:144` | body 被移除即释放 |
| B13 | `scopes` Map（门控状态） | ❌ `clear()` 在 refresh 里，dispose 不清 | `dream-skip:414`、`:459-468` | 模块级 Map 随模块实例存活；热重载后新实例从 `refresh()` 重建，旧 Map 随旧模块被 GC（前提是旧模块没有其他引用） |

### C. 重复渲染 / 自激风险

**C1. 折叠：`fillBody` 在流式输出期间的重复克隆。**
`expanded` 的组每 80ms 就可能因 `sigOf` 变化触发一次 `fillBody`，而 `fillBody` 是"清空 + 全量克隆 + 逐行增强"。一个 dream 组可能有几十个节点，每个节点的 `textContent` 都在流式追加 → **每 80ms 一次 O(n) 克隆**。注释里对这点是知情的（`:571-573` "展开组的卡片在原始行内容变化时按签名自愈重克隆"），但没有任何节流/增量策略。实际影响：展开一个正在运行的 dream 卡片时，CPU 会有可见抖动。

**C2. 折叠：`bodySigs` 与 `segmentDreamGroups` 的交互。**
`fillBody` 先克隆 → 再 `segmentDreamGroups(body)` 重排 → 最后 `bodySigs.set(body, sigOf(container, keys))`。签名取自**原始行**，不含分段标题，所以分段操作不会污染签名——这一点是对的。但 `segmentDreamGroups` 里的 `body.replaceChildren(rebuild)` 会**再触发一次 childList mutation**，导致下一轮 `apply`（虽被 80ms 合并）。若某次 `sigOf` 恰好在 `replaceChildren` 与 `set` 之间……不可能（同步执行）。这一条无实际缺陷，只是重放次数 +1。

**C3. 图标：`applyDreamIcons` 的 `insertBefore` 自激。**
插入图标 → mutation → 120ms 后重扫 → `consistent` 为真 → 不动。收敛。但 `cur?.remove()` + `insertBefore` 在"状态翻转"时是**两个 mutation**（删+插），若状态在两次扫描间来回翻转（dream 与 active 抖动），会看到图标闪烁。共享轮询 60s 一次，抖动概率低。

**C4. 菜单装饰：`queueMicrotask` + `scheduled` 标志。**
`startMenuDreamFace` 用 `scheduled` 布尔做 microtask 合并（`:133-137`），比 80ms 防抖更激进（每个 mutation 批次一次）。它靠"条件不满足才动手"收敛（`:22-24`）。风险在于**它写的是 React 拥有的文本节点**：`nameSpan.textContent = DREAM_LABEL`（`:92`）会让 React 的 vdom 与实际文本失同步；React 下次 commit 若 diff 该文本，可能写回 `'dream'`（→ 我们再写一次，震荡）或抛 hydration 类警告。注释里只论证了"`nodeValue` 写入是无害空转，区别于 `removeChild` 撞 `NotFoundError`"（`:26-28`），没有论证 textContent 覆写的收敛性。

**C5. 设置页：`MemorySettingsSection` 的 `useSyncExternalStore` 订阅。**
`subscribe` 由 `React.useCallback(..., [scope])` 包（`:217`），`getSnapshot` 同理。若宿主每次渲染返回**新的 scope 对象**，`useCallback` 依赖变化 → 退订再订阅 → 每次渲染都重订阅（`useSyncExternalStore` 会处理，但会造成额外订阅抖动）。0.1.6 腿用 `settingsScope.bind(...)` 的返回值（`applySettingsPage` 里只调用一次，`:781`），稳定；0.1.7 腿 `configForms.get(...)` 同样只调用一次（`:797`）。所以实际稳定。

### D. 竞态

**D1. 面板打开时行/菜单被重渲染。**
面板坐标只在 `openScopePanel` 里算一次（`:301-309`），之后**没有任何 scroll/resize/mutation 跟随**。若宿主在面板打开期间重渲染菜单（例如收到 scope 事件、或 React 自身状态变化），`anchor` 元素可能被卸载 → 面板停在旧坐标，而菜单已经消失或换位。关闭只能靠用户点击面板外或 Escape。

**D2. `pendingSid` 的 1.5s 窗口与工作区菜单。**
`onPointerDown` 在任何 `_rowActions` 内的点击都记 `pendingSid`（`:401-406`）。若用户在 1.5s 内先点会话「…」（记下 A），再点工作区「…」并打开工作区菜单：`resolveMenuSessionId` 找不到 `_sessionRow._menuOpen` → 返回 `null` → 不注入。**这是设计正确的行为**（`:121-128` 明确写了防串味）。但反过来的竞态没有防线：若工作区菜单先开、会话菜单后开，`pendingSid` 仍是 A，此时 `MENU_OPEN_ROW_SEL` 命中 A 行 → 注入正确。看起来安全。

**D3. `scope.set` 的连续写。**
连续改同一子对象的两个字段时，第二次 patch 基于 `scope.getSnapshot().user`（`:274`）——注释说这是为了避开"闭包快照滞后"。但 `getSnapshot` 是**镜像**，而镜像的 publish 是异步的（`:301` 注释"写入被后续写排队 supersede 时镜像尚未 publish"）。所以两次快速输入（如 delegate.model 与 delegate.effort 在 100ms 内各 blur 一次）仍可能第二次读到旧镜像 → **丢掉第一个字段**。缓解是 `landed()` 的 300ms 二次复查（能发现"没落地"，但不会自动重试补写）。

**D4. 面板 toggle 的乐观更新与轮询对账。**
点击 → 本地写 → POST。若 POST 失败，回滚 `!value`。但若此时恰好收到 60s 轮询的 `scope` 事件（服务器旧值），`writeScopeField` 会再写一次（`:437-438`）——顺序取决于到达时刻。极端情况下：用户点击（本地 true）→ 轮询事件（服务器 false，本地被写回 false）→ POST 成功（服务器 true）→ 界面显示 false 但服务器是 true，直到下一轮 60s 对账才纠正。这是"乐观 UI + 低频对账"的固有窗口，最长 60s。

**D5. 设置页 `reset` 与 `apply` 并发。**
两者都做"读 user 父对象 → 改 → set 父键"。用户点"恢复默认"的同时另一个字段 blur 保存，两次 patch 基于同一份 user 快照 → 后写覆盖前写（丢字段）。没有互斥锁。

### E. 逻辑可疑点（读代码时值得追问的地方）

**E1. `enhanceClone` 的索引匹配。**
`thinkRows.forEach((root, i) => reasoning[i])`（`client-client.ts:269-273`）假设"DOM 里第 i 个 think 块 = blocks 里第 i 个 reasoning 块"。虚拟滚动/宿主重排/部分渲染都会破坏这个假设，届时会把 A 段的思考内容贴到 B 段下面。没有校验（比如比对首行文本）。同理 `toolRows` 与 `toolCalls`（`:274-279`）。

**E2. 折叠卡片里克隆到"已隐藏的 delegate 行"。**
`applyFoldState` 在 `applyDelegateNotices` **之前**执行（`:676-679`）。若某个 delegate 打点行同时落在折叠组范围内，它此时已带 `data-meow-delegate-hidden="true"`（上一轮写的）→ `cloneNode(true)` 会把这个属性一起带进卡片 → 卡片里出现一条 `display:none` 的空行（CSS `[data-meow-delegate-hidden="true"]{display:none!important}`）。克隆清理只删了 `FOLDED_ATTR` 与三个 `data-chat-*`（`:318-321`），**没有删 `data-meow-delegate-hidden`**。影响：卡片里少一行（视觉上可能无感，因为 delegate 打点本来就要隐藏），但如果该行是组内唯一内容，会出现"空卡片"。

**E3. `SUPPRESS_RE` 是死常量。**
`client-settings-page.ts:148` 声明后全文再无引用；真正解析用 `:158` 的另一条正则。两条规则不一致（`:148` 不允许空格、`:158` 允许），未来有人"顺手用 `SUPPRESS_RE` 做预校验"就会引入 bug。建议删或统一。

**E4. 探针会真的写一次。**
`probeMutationRejection`（`:622-677`）在正常写入判定失败后，用 `mutate` 重放一次，失败再 `update` 一次。而注释自己承认（`:659-663`）：

> 若 update ok=true → 拒因锁死在 mutate 专属段，且**写入已补上**

也就是说：一次"保存失败"可能因为探针的 `update` 而部分成功。此时 UI 已经显示"保存未生效"，而服务器实际写入了 → 用户下次打开页面会看到一个"自己没改过"的值。**探针不该在写路径上复用真实写操作**（应只读 `describe` 或用 dry-run），这是本章唯一一条"诊断影响状态"的地方。

**E5. `dreamRunning` 是死函数。**
`client-delegate-notice.ts:174-181` 定义后紧跟 `void dreamRunning`（`:181`）显式标记为"弃用但保留"。它已被 `computeDelegateNotices` 的三态判定取代。留着不影响行为，但会让读者以为有两套判定。

**E6. `CSS_ID = 'meow-meow-delegate-notice-css'`（`client-delegate-notice.ts:56`）。**
`meow-` 前缀写了两次。纯 cosmetic，但说明这行是复制粘贴产物。

**E7. `FOLD_CSS` 里 `[data-meow-detail-body]` 是全局规则。**
`:48-61` 的 CSS 选中的是**任意**带该属性的元素，不只插件 DOM。属性名带 `meow` 前缀，冲突概率极低，但这是全章唯一一条"污染全局命名空间"的样式（其余都用 `data-meow-*` 命名空间隔离）。

**E8. `delegate-notice` 的 `running` 判定对 `reflect` 用"最后一条"。**
`:221-224` 取 `lastReflectIdx`，再判 `i === lastReflectIdx && now - time < 30min`。若同一会话有两条并发 reflect（理论上被 in-flight 防重入挡住），最后一条之前的会显示"已完成"。依赖 host 端的防重入假设，注释里写明了（`:17-19`）。

### F. 小结：这套写法的可复用清单

如果要在另一个插件里复刻，这七条是必须继承的：

1. **能算的都从快照算**，DOM 只用来定位（`client-fold.ts` 零 DOM 依赖）；
2. **所有 DOM 写入必须幂等**：锚点查存在性、文本比较后写、事件只挂一次；
3. **作用域必须收窄**：`chatFlows` / `flowElements` 两层过滤（`client-conversation-dom.ts`）；
4. **绝不 replaceChildren React 拥有的节点**，只 append/remove 自己的；
5. **每个子系统独立 try/catch**，初始化抛错等于应用打不开（`#105`）；
6. **fail-open 的方向要选对**：隐藏类功能异常时"多显示"，折叠类异常时"不折叠"；
7. **每个隐式依赖都写注释记下失效后果**，因为失效时是静默的。

---

## 5.10 附：全章行号索引

| 主题 | 文件:行 |
|---|---|
| 入口 / inject / 装配 | `client-client.ts:854`、`:857-944`、`:862-891`、`:896-904`、`:909-933` |
| 折叠 DOM 层 | `client-client.ts:144-359`（锚点/卡片）、`:574-607`（状态）、`:655-709`（挂载） |
| 注入折叠 | `client-client.ts:453-464`（落点）、`:470-569`（应用） |
| 折叠纯计算 | `client-fold.ts:115-129`（识别）、`:204-268`（组）、`:289-300`（文案）、`:386-438`（注入） |
| 作用域工具 | `client-conversation-dom.ts:2-13` |
| 图标 | `client-dream-icon.ts:146`（行选择器）、`:178-211`（应用）、`:217-313`（管理器） |
| 轮询 | `client-dream-events.ts:56-131`（diff）、`:139-152`（生命周期） |
| 门控面板 | `client-dream-skip.ts:165-193`（注入项）、`:222-321`（面板）、`:335-469`（管理器） |
| 气泡 | `client-delegate-notice.ts:208-247`（计算）、`:275-319`（应用）、`:330-373`（状态同步） |
| 子代理隐身 | `client-delegate-vanish.ts:120-131`（决策）、`:164-199`（DOM） |
| 菜单装饰 | `client-menu-dream.ts:32-44`（常量）、`:77-117`（上脸）、`:120-142`（管理器） |
| 设置页 | `client-settings-page.ts:84-138`（FIELDS）、`:258-315`（apply）、`:327-374`（reset）、`:715-822`（挂载） |
| i18n | `client-core.ts:51-55`（回退链）、`:106-144`（重试）、`:212-287`（安装）、`:355-367`（t） |
| 重放 | `client-i18n-replay.ts:20-51` |
| 键集 | `client-keys.ts:10-127` |
