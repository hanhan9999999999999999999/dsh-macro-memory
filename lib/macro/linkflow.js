/**
 * 连线流程：写记忆时顺手连线、连不上就排队、读记忆时补。
 *
 * 这里只放「跨工具共用」的那部分（写路径 remember/update 与读路径 search/read/link 都要用），
 * 9 个工具的定义在 `defs/*.js`（DESIGN §16）。
 */
import { dropPending, flushPending, isLinkedText, isSelfPairText, pendingQueueFailText, queuePendingEx, saysMissingNodes, LINK_BATCH_MS, LINK_CALL_MS, LINKS_PER_WRITE, MIN_STEP_MS, PENDING_REASONS, describeMs, isTimedOut, withBudget } from './links.js'
import { NODE_MISSING_MARK, inspectAnswerKind } from './contract.js'
// [local-patch 2026-12-13 P144] 连线是往共享星图上写东西：看不见的目标不许连，也不许排队。
import { hiddenHit } from './shared.js'
// [local-patch 2026-12-16 P401] 待补队列按工作区归属隔离。
import { workspaceOfExec } from './dreamledger.js'

import { clipCounted } from './clip.js'
import { SUPERSEDE_MARK } from './chain.js'

export const LINK_NOTE = 'macro-memory: 写入时顺手固化的关联'

/** links 的入参形状：字符串 id，或 {id, note}（note 直接写进星图连线，留下「为什么连」）。 */
export const LINKS_SCHEMA = {
  type: 'array',
  description: '写入成功后顺手固化进星图的邻居记忆 id：可直接给 id 字符串，也可给 {id, note} 说明为什么要连。',
  items: {
    oneOf: [
      { type: 'string' },
      {
        type: 'object',
        additionalProperties: false,
        properties: {
          id: { type: 'string', description: '邻居记忆 id。' },
          note: { type: 'string', description: '为什么要连（会写进连线，方便以后回看）。' },
        },
        required: ['id'],
      },
    ],
  },
}

/**
 * 把外面的 `links` 拆成「能用的条目」+「丢了几条、为什么」（0.2.78）。
 *
 * [macro-fusion 0.2.78] 旧写法（`const list = Array.isArray(links) ? links : []` 再逐条
 * `continue`）的毛病是：丢的那几条**没有任何人知道**——面板上只剩「已连上 1 条」，
 * 读者会以为 3 条全连了。所以这里把丢弃原因一起交出去，由 `linkDropNote()` 说给读者听。
 */
export function linkArgs(links) {
  const list = Array.isArray(links) ? links : []
  const items = []
  let notArray = 0
  let blank = 0
  let wrongShape = 0
  // [local-patch 2026-12-14 P226] {id, note:5} 的 note 以前被当成「没写」换成默认理由，连都没连上的事一个字不提
  let badNote = 0
  if (links !== undefined && links !== null && !Array.isArray(links)) notArray = 1
  for (const item of list) {
    if (typeof item === 'string') {
      const id = item.trim()
      if (id.length > 0) items.push({ id, note: LINK_NOTE })
      else blank += 1
      continue
    }
    if (item && typeof item === 'object' && typeof item.id === 'string') {
      const id = item.id.trim()
      if (id.length === 0) {
        blank += 1
        continue
      }
      if (item.note !== undefined && item.note !== null && typeof item.note !== 'string') {
        badNote += 1
        continue
      }
      const note = typeof item.note === 'string' && item.note.trim().length > 0 ? item.note.trim() : LINK_NOTE
      items.push({ id, note })
      continue
    }
    wrongShape += 1
  }
  return { items, drop: { notArray, blank, wrongShape, badNote, total: notArray + blank + wrongShape + badNote } }
}

/** links 支持两种写法：`"id"` 或 `{ id, note }`（note 会写进星图连线，方便以后回看为什么连）。 */
export function normalizeLinks(links) {
  return linkArgs(links).items
}

/**
 * 「这次给的 links 有几条根本用不了」要说出口（0.2.78）。
 *
 * 两种情况都会让 `applyLinks()` 早退：条目全被筛掉、或者根本不知道锚点是谁。
 * 早退时不说话＝面板看起来跟没给 links 一样，而模型会认为「我已经连上了」。
 */
export function linkDropNote(drop, anchorMissing = false) {
  const d = drop && typeof drop === 'object' ? drop : {}
  const total = Math.max(0, Math.trunc(Number(d.total) || 0))
  if (total <= 0) return ''
  const bits = []
  if (Math.trunc(Number(d.notArray) || 0) > 0) bits.push('links 给的不是数组（整份用法没生效）')
  const blank = Math.max(0, Math.trunc(Number(d.blank) || 0))
  if (blank > 0) bits.push(`${blank} 条是空 id`)
  const shape = Math.max(0, Math.trunc(Number(d.wrongShape) || 0))
  if (shape > 0) bits.push(`${shape} 条既不是 id 字符串，也不是 {id, note}`)
  const badNote = Math.max(0, Math.trunc(Number(d.badNote) || 0))
  if (badNote > 0) bits.push(`${badNote} 条 note 不是字符串（note 要给成文本，不想写理由就整条去掉 note）`)
  const head = bits.length > 0 ? `links 里这 ${total} 条没法用：${bits.join('；')}` : `links 里这 ${total} 条一条都没连上`
  return anchorMissing
    ? `${head}——而且这次也不知道要连到哪条记忆（写入回执里没给 id），所以连排队都没法排：先用 memory_search 找到 id，再用 memory_link 手动连。`
    : `${head}——这几条一条都没连、也没进排队：补成正经的 id 再试，别当成「已经连上了」。`
}

/**
 * 「这条记忆还没进星图」的判据（0.2.29）。
 *
 * `nebula_inspect` 返回的是**文本**，不是结构，所以这里只能认措辞——这正是它脆的地方：
 * 星图哪天改一句话，我们就从「等 12 秒再连」悄悄退化成「立刻去连、连不上再排队」，
 * 而且**不会报错**，只是队列里多出一堆本该等一等就好的欠账。
 *
 * 字面量统一放在 `lib/macro/contract.js`（跨插件的字只有那一处），
 * 由 verify 拿它去对 vendor 的源码（`vendor/dsh-memory-nebula/lib/index.js` 的 `星图里没有 id=`）——
 * 对面一改措辞，断言先红，而不是等用户发现「怎么老是排队」。
 */
export { NODE_MISSING_MARK } from './contract.js'

/** 星图这次回话是不是「还没这条记忆」。文本通道唯一的判据。 */
export function saysMissing(text) {
  return String(text ?? '').includes(NODE_MISSING_MARK)
}

/**
 * [macro-fusion 0.2.54] 「这条没连上」的三种真相，各一句话。
 *
 * 原来三处（memory_link 的 a/b、remember 的 links 参数、补连队列）共用一句
 * 「找不到这条记忆（id 写错了，或它已经被合并掉）」——可短 id 撞车时它明明在，
 * 只是前缀不够；meow 没接上时连「有没有」都不知道。把「你给短了」和「工具没就绪」
 * 都说成「它没了」，读者只能去重新建一条，于是同一条记忆被写了两遍。
 * 所以：撞车、没查成、真没有，三句分开；真没有那句才允许提「写错了 / 被合并」。
 */
export const LINK_AMBIGUOUS_LINE =
  '这个短 id 不止一条记忆，这次一条都没连——把 id 给够位数（至少 8 位，最好整条）再写一次。连错一条比没连上更难发现'
export const LINK_UNAVAILABLE_LINE =
  '这次没查成（读记忆的工具没接上），没连——这不是「这条记忆不存在」，等它就绪再写一次'
export const LINK_MISSING_LINE =
  '这个工作区里没有这条记忆，没连——id 可能写错了一位，或者它已经被合并/删除，用 memory_search 反查一下'
// [local-patch 2026-12-13 P144] 「看不见」和「不存在」是两回事：连到别人 private 的条目上，
// 等于借这道口子往共享星图里写一条读者自己都看不到的边，事后还会替别人补连。
export const LINK_HIDDEN_LINE =
  '这条不在你的可见范围里（别人 private 的记忆），没连——不是 id 写错了，也不是它不存在；等对方把 scope 改成 workspace 再连'

/**
 * 后台补连与面板补连接的期限（0.2.33）。
 *
 * 这些数以前散在三处：`flushLinks` 里写 `1200, 8`，`flushNow` 的默认参数写 `1500, 20`，
 * 面板还自己再传一遍 `{ budgetMs: 1500, limit: 20 }`——面板改一次要改两处，漂了也没人发现。
 * 现在：常量只在这里，config 可覆盖，面板不写数（`flow.flushNow(exec)` 就是面板口径）。
 */
export const FLUSH_LINKS_BUDGET_MS = 1200
export const FLUSH_LINKS_LIMIT = 8
export const FLUSH_NOW_BUDGET_MS = 1500
export const FLUSH_NOW_LIMIT = 20

/** 等星图建图的轮询粒度：约等于它一轮巡检（12s）的十分之一量级。 */
export const POLL_STEP_MS = 1500

/**
 * 造一套「调用子插件 + 连线」的能力。返回值同时给 `defs/*.js` 用：
 * `call` / `tryCall`（统一超时与失败文案）、`applyLinks`（写路径）、`flushLinks`（读路径节流补连）、
 * `flushNow`（运维面板手动补一轮）。
 */
export function createLinkFlow({ bridge, config = {} }) {
  const toolWaitMs = config.toolWaitMs ?? 30000
  const linkWaitMs = config.linkWaitMs ?? 14000
  const flushThrottleMs = config.flushThrottleMs ?? 30000
  // 前台一次写连线的上限（0.2.31）：用户在等的这条路也必须有个头，不能跟着星图建图一起挂
  const linkCallMs = config.linkCallMs ?? LINK_CALL_MS
  // 一批的总账（0.2.32）与单批条数：单条有期限 ≠ 一批有期限，12 条各挂 20 秒还是 4 分钟
  const linkBatchMs = config.linkBatchMs ?? LINK_BATCH_MS
  const linksPerWrite = config.linksPerWrite ?? LINKS_PER_WRITE
  // 补连的预算与条数（0.2.33）：后台一条、面板一条，两条都不许自己写数
  const flushBudgetMs = config.flushBudgetMs ?? FLUSH_LINKS_BUDGET_MS
  const flushLimit = config.flushLimit ?? FLUSH_LINKS_LIMIT
  const panelBudgetMs = config.panelBudgetMs ?? FLUSH_NOW_BUDGET_MS
  const panelLimit = config.panelLimit ?? FLUSH_NOW_LIMIT
  const pollStepMs = config.pollStepMs ?? POLL_STEP_MS

  // [cost-on-demand] 透传等待预算。fetchDegrees 等调用方把「毫秒数 + 人话标签」传给
  // flow.tryCall；这里以前只收 label，把 8000 当成标签丢掉，实际仍等 toolWaitMs=30s。
  // 装饰性星图查询未装配时会把一次本地检索无缘无故拖满 30 秒。
  const call = (name, args, exec, timeoutMs) => bridge.call(name, args, exec, Number.isFinite(timeoutMs) ? timeoutMs : toolWaitMs)
  const tryCall = (name, args, exec, timeoutOrLabel, maybeLabel) => {
    const timeoutMs = Number.isFinite(timeoutOrLabel) ? timeoutOrLabel : toolWaitMs
    const label = typeof timeoutOrLabel === 'string' ? timeoutOrLabel : maybeLabel
    return bridge.tryCall(name, args, exec, timeoutMs, label)
  }

  /**
   * 星图是「可重建索引」：新写入的条目要等一轮建图（约 12s 巡检）才变成节点。
   * 返回三态：'ready' 已入图 / 'pending' 还没入图（等得起，稍后再连）/ 'unavailable' 星图模块根本没接上。
   * 三态必须分开——退化成二态会把「没装星图」错报成「等 12 秒就好」。
   *
   * 两个判据的性质完全不同，别混：
   *   - 'unavailable' 看的是**结构**（`probe.entry === undefined`，即桥根本没拿到这个工具），稳；
   *   - 'pending' 看的是**措辞**（`inspectAnswerKind`），脆，靠 verify 盯着 vendor 的原文。
   */
  async function graphState(id, exec, deadlineMs = linkWaitMs) {
    const deadline = Date.now() + Math.max(0, deadlineMs)
    // [0.32.2] 第一次探测必须让星图先自检：库刚被写过，图却还停在上一轮，
    // inspect 就会回「图里没有这条」→ 调用方判 pending → 刚写的 links 直接排队。
    // 只在本函数的第一枪强制（后几枪吃 800ms 冷却），代价是一次签名比较。
    let first = true
    for (;;) {
      const probe = await tryCall('nebula_inspect', { id, neighbors: 0, ...(first ? { fresh: true } : {}) }, exec, '星图')
      first = false
      if (probe.entry === undefined) return 'unavailable'
      const text = String(probe.text ?? '')
      // 只有「正常正文」才算 ready（0.2.42）。原来写的是「非空且不含 NODE_MISSING_MARK 就算 ready」，
      // 于是 0.2.42 给 inspect 补的「图还是空的」那一支会被判成 ready：空图上每次写入都先去连、
      // 连不上再落一条「失败」欠账——原因错（应为「节点待入图」），而且要多等一次读才补上。
      if (text.length > 0 && inspectAnswerKind(text) === 'ok') return 'ready'
      if (Date.now() >= deadline) return 'pending'
      // 睡也不能睡过期限：轮询间隔 `pollStepMs` 是「建图一轮」的量级，
      // 但调用方可能只给了 300ms（探针就是这么测的）——按剩余时间取小，别把等待做超。
      await new Promise((r) => setTimeout(r, Math.min(pollStepMs, Math.max(0, deadline - Date.now()))))
    }
  }

  /**
   * 短 id 归一成完整 id。
   *
   * meow 的工具输出与快照只给前 8 位（`findById` 支持前缀），而星图 `resolveIds` 只认完整 id
   * 或 `meow:<store>:<level>:<id>` 形式的节点 id。不归一就会出现「刚写完的记忆，连线说找不到」。
   * 归不出来（记忆已被删/合并）返回 null，调用方据此判定为永久失败，不再排队重试。
   */
  // P548：同一个短前缀在不同工作区可能指向不同条目，解析缓存必须按库分区。
  const idCache = new Map()
  const idCacheKey = (raw, exec) => `${workspaceOfExec(exec)}\u0000${raw}`

  /**
   * [macro-fusion 0.2.54] 归一的结果不能只有「成 / 不成」两态。
   *
   * memory_read 从 0.2.52 起把「短 id 撞车」单独标成 `ambiguous`（列出候选、一条都不读）；
   * 从 0.2.53 起相似检索也这么办。可归一这边原来只回 `null`，于是三件完全不同的事被压成一句话
   * 「找不到这条记忆（id 写错了，或它已经被合并掉）」：
   *   - 真没有（missing）：这句才对；
   *   - 撞车（ambiguous）：这条记忆**在**，只是前缀不够——这么说等于把「你给短了」说成「它没了」；
   *   - 这次没查成（unavailable，meow 没装配/超时/报错）：连「有没有」都不知道，更不该下结论。
   * 更糟的是补连队列：`flushPending` 见 `null` 就当「永远连不上」摘掉，面板还报「清掉 N 条（记忆已合并/删除）」。
   * 所以归一必须回一个带 kind 的结构，让调用方各说各的话。
   */
  async function resolveIdDetail(id, exec, opts = {}) {
    const raw = String(id ?? '').trim()
    if (raw.length === 0) return { kind: 'missing', id: '', note: 'id 是空的' }
    // [local-patch 2026-12-13 P144] 先过可见性：完整 id 以前在这里直接放行，于是「看得见」等于
    // 「id 给得够长」——别人的 private 条目正是全长 id，一路连到星图上。
    if (hiddenHit(exec?.visibility?.hidden ?? null, raw)) return { kind: 'hidden', id: raw, note: '' }
    const fresh = opts.fresh === true
    // 完整 id 平时直接放行（省一次读库）；但当场问的那一对要 fresh——完整 id 也可能已经被归档，
    // 不查就分不出「在图上」和「已经不参与星图」。
    if (raw.length >= 36 && !fresh) return { kind: 'ok', id: raw }
    // [0.18.0 · W4-B] 缓存里只有 id，没有 status——而 status 会变（归档）。
    // 用户当场问的那一对必须现查（fresh=true），否则「刚归档」会被缓存读成「还在」，
    // 转头又报「星图还没建到」。批量补连仍走缓存。
    // P540：短于 8 位的查询不在 hiddenHit 的反向保护范围内，不能吃共享缓存；
    // 即使够长，命中时也按当前调用者的可见性再核一次。
    const hit = fresh || raw.length < 8 ? undefined : idCache.get(idCacheKey(raw, exec))
    if (hit !== undefined) {
      if (hiddenHit(exec?.visibility?.hidden ?? null, hit)) return { kind: 'hidden', id: raw, note: '' }
      return { kind: 'ok', id: hit }
    }
    const r = await tryCall('memory_read', { id: raw }, exec, '记忆')
    const v = r.value
    if (v && typeof v === 'object') {
      if (v.ambiguous === true) {
        // 原样带上 meow 的候选清单：口径只有一处，我们不重写它的措辞
        return { kind: 'ambiguous', id: raw, note: String(v.note ?? '').trim(), candidates: String(v.candidates ?? '') }
      }
      if (v.found === true && typeof v.id === 'string') {
        // [0.18.0 · W4-B] 归档 / 删除的记忆还在库里（软删），但已经不参与星图：
        // 建图时就被跳过，节点和边一起消失。所以「能读到」不等于「能连」——
        // 这里单独给一个 gone，别让它混进 ok 去写一条永远连不上的边。
        const status = String(v.status ?? 'active')
        if (status === 'archived' || status === 'deleted') {
          // P801：归档里也有两种条目。普通归档还能改回 active；带取代谱系句的退位旧条
          // 只能保留作历史，提示必须走「追加新条 + supersedes」的恢复路，不能指去已被拒绝的更新。
          const retired = status === 'archived' && typeof v.content === 'string' && v.content.includes(SUPERSEDE_MARK)
          return { kind: 'gone', id: v.id, status, retired, note: String(v.note ?? '').trim() }
        }
        if (raw.length >= 8) idCache.set(idCacheKey(raw, exec), v.id)
        return { kind: 'ok', id: v.id, status }
      }
      return { kind: 'missing', id: raw, note: String(v.note ?? '').trim() }
    }
    // 没有可用的回执：工具没接上（桥拿不到 / 调用炸了），或者回来一个不是对象的东西。
    // 这两种都只能算「没查成」——「找不到这条记忆」这个结论我们根本还没拿到依据。
    const why = clipCounted(String(r.text ?? '').replace(/^未完成：/, ''), 120)
    // [0.18.0 · W4-B] 但完整 id 不该因为「读不到 status」就连不上：查 status 是 0.18.0 新加的
    // 增强（分「在图上」与「已归档」），不是连线的前置条件。读工具缺席时退回老口径——
    // 完整 id 直接放行，标 degraded，让回执知道自己没验成。否则 stub 环境、桥未就绪、
    // 读工具超时这几种情形都会把一条本来能连的边拦下来。
    if (raw.length >= 36) return { kind: 'ok', id: raw, status: 'unknown', degraded: true, note: why }
    return { kind: 'unavailable', id: raw, note: why }
  }

  /** 兼容旧调用点：只要完整 id 的地方用这个（拿不到就 null）。 */
  async function resolveId(id, exec) {
    const d = await resolveIdDetail(id, exec)
    return d.kind === 'ok' ? d.id : null
  }

  /**
   * 写记忆时顺手连线。三种「这次没连上」的情况都要落盘排队（见 lib/macro/links.js）：
   * 星图没接上 / 节点还没入图 / 单条连线报错。下次读记忆时自动补，不指望模型记得回来补。
   */
  async function applyLinks(anchorId, links, exec, label) {
    const workspace = workspaceOfExec(exec)
    const { items, drop } = linkArgs(links)
    if (items.length === 0 && drop.total === 0) return ''
    // 0.2.78：条目被筛光 / 不知道锚点是谁，这两种早退以前都是 `return ''`——
    // 面板看起来跟没给 links 一样，而调用者以为「已经连上了」。
    if (!anchorId) return linkDropNote({ ...drop, total: drop.total + items.length }, true)
    if (items.length === 0) return linkDropNote(drop)
    const anchor = (await resolveId(anchorId, exec)) ?? String(anchorId)
    const state = await graphState(anchor, exec)
    if (state !== 'ready') {
      let queued = 0
      // [local-patch 2026-12-13 P144] 排队前先认一遍目标：以前不看是谁就写进待补队列，
      // 等所有者下次读记忆时，那条「B 想连 A 的 private」的边会被当成 A 自己的欠账补上。
      const skipLines = []
      for (const target of items) {
        const d = await resolveIdDetail(target.id, exec, { fresh: true })
        if (d.kind === 'hidden') {
          skipLines.push(`- ${target.id}：${LINK_HIDDEN_LINE}`)
          continue
        }
        if (d.kind === 'ambiguous') {
          skipLines.push(`- ${target.id}：${LINK_AMBIGUOUS_LINE}`)
          continue
        }
        // 排队不设条数上限（队列自己有 PENDING_MAX）：星图还没就绪时，用户的每一条都得留下；
        // 但「真没有」不排——「unavailable（没查成）」才排。
        if (d.kind === 'missing' || d.kind === 'gone') {
          skipLines.push(`- ${target.id}：${LINK_MISSING_LINE}`)
          continue
        }
        const queuedResult = queuePendingEx(anchor, target.id, target.note, state === 'unavailable' ? PENDING_REASONS.notReady : PENDING_REASONS.notBuilt, workspace)
        if (queuedResult.ok) queued += 1
        else skipLines.push(`- ${target.id}：${pendingQueueFailText(queuedResult)}。`)
      }
      const why =
        state === 'unavailable'
          ? '星图模块这次没接上（子插件未装配或配置关闭）'
          : '星图还没建到这条记忆（约 12s 一轮巡检）'
      const droppedNote = linkDropNote(drop)
      const queuedText = queued > 0
        ? `关联已排队 ${queued} 条（${why}）：之后读记忆时自动补连，不用你再提醒；也可以现在就 memory_link(action="link", a="${anchor}", b="…") 手动连。`
        : '这次没有一条排进补连队列。'
      const parts = [queuedText]
      if (skipLines.length > 0) parts.push(skipLines.join('\n'))
      if (droppedNote) parts.push(droppedNote)
      return parts.join('\n\n')
    }
    const lines = []
    let queued = 0
    // 单批条数（LINKS_PER_WRITE）与单批总时长（linkBatchMs）两道闸：超出的都排队，一条都不丢
    const head = items.slice(0, linksPerWrite)
    const overflow = items.slice(linksPerWrite)
    const deadline = Date.now() + linkBatchMs
    const later = []
    for (let i = 0; i < head.length; i += 1) {
      const target = head[i]
      const left = deadline - Date.now()
      if (left < MIN_STEP_MS) {
        // 一批的总账到点了：这一条和后面的都排进队列，文案里如实说
        later.push(...head.slice(i))
        break
      }
      const d = await resolveIdDetail(target.id, exec, { fresh: true })
      // 0.2.54：三种「归不出来」各说各的，别一律说成「找不到（id 写错了/已被合并）」
      if (d.kind === 'ambiguous') {
        lines.push(`- ${target.id}：${LINK_AMBIGUOUS_LINE}`)
        continue
      }
      // [local-patch 2026-12-13 P144] 看不见的目标既不连也不排：这条边落在共享星图上，
      // 写下去之后连的是谁的私有节点，只有对方看得见。
      if (d.kind === 'hidden') {
        lines.push(`- ${target.id}：${LINK_HIDDEN_LINE}`)
        continue
      }
      if (d.kind === 'unavailable') {
        const queuedResult = queuePendingEx(anchor, target.id, target.note, PENDING_REASONS.notReady, workspace)
        if (queuedResult.ok) queued += 1
        lines.push(
          `- ${target.id}：${LINK_UNAVAILABLE_LINE}${queuedResult.ok ? '，已排队等补连' : `，${pendingQueueFailText(queuedResult)}`}`,
        )
        continue
      }
      if (d.kind !== 'ok') {
        lines.push(`- ${target.id}：${LINK_MISSING_LINE}`)
        continue
      }
      const full = d.id
      const raw = await withBudget(tryCall('nebula_link', { action: 'link', a: anchor, b: full, note: target.note }, exec, '星图连线'), Math.min(linkCallMs, left))
      if (isTimedOut(raw)) {
        // 掐断不等于失败：星图可能已经把边写进去了（addLink 幂等），所以只说「这次没等到」，
        // 记一条待补——用户填的 links 一个字都不能丢。
        const queuedResult = queuePendingEx(anchor, full, target.note, PENDING_REASONS.slow, workspace)
        if (queuedResult.ok) {
          queued += 1
          lines.push(`- ${target.id}：星图 ${describeMs(Math.min(linkCallMs, left))}内没回应（多半在建图），已排队等补连`)
        } else {
          lines.push(`- ${target.id}：星图 ${describeMs(Math.min(linkCallMs, left))}内没回应（多半在建图），${pendingQueueFailText(queuedResult)}；请稍后重试`)
        }
        continue
      }
      const r = raw
      if (isLinkedText(r.text)) {
        lines.push(`- ${target.id}：已连上`)
        continue
      }
      if (isSelfPairText(r.text)) {
        // 自己连自己：星图明确拒绝，排队也没用，如实转述
        lines.push(`- ${target.id}：${String(r.text).split('\n')[0]}`)
        continue
      }
      // 「找不到这两条记忆」不是永久失败（0.2.30）：记忆刚写完、星图还没建到节点时它也这么回。
      // 这时**必须排队**——否则用户写了 links 等于没写，而且我们还会把责任说成「id 写错了」。
      const notBuilt = saysMissingNodes(r.text)
      const queuedResult = queuePendingEx(anchor, full, target.note, notBuilt ? PENDING_REASONS.notBuilt : PENDING_REASONS.failed, workspace)
      if (queuedResult.ok) {
        queued += 1
        lines.push(`- ${target.id}：${notBuilt ? '星图还没建到它（约 12s 一轮巡检），已排队等补连' : String(r.text).split('\n')[0]}`)
      } else {
        const head = notBuilt ? '星图还没建到它（约 12s 一轮巡检）' : String(r.text).split('\n')[0]
        lines.push(`- ${target.id}：${head}；${pendingQueueFailText(queuedResult)}`)
      }
    }
    // 这一次没轮到的（超出单批条数 / 超出单批总时长）全部排队：宁可晚几分钟补上，也不能悄悄消失
    // [local-patch 2026-12-13 P144] 但看不见的目标连排队都不配：队列是工作区级的，
    // 排进去之后会被所有者当成自己的欠账补连。
    // [local-patch 2026-12-16 P418] 溢出/超时分支与当场分支同口径：撞前缀、不存在、已归档的都不排。
    let queuedOverflow = 0
    let queuedLater = 0
    const queueDeferred = async (targets, isOverflow) => {
      for (const target of targets) {
        const d = await resolveIdDetail(target.id, exec, { fresh: true })
        if (d.kind === 'hidden') {
          lines.push(`- ${target.id}：${LINK_HIDDEN_LINE}`)
          continue
        }
        if (d.kind === 'ambiguous') {
          lines.push(`- ${target.id}：${LINK_AMBIGUOUS_LINE}`)
          continue
        }
        if (d.kind === 'missing' || d.kind === 'gone') {
          lines.push(`- ${target.id}：${LINK_MISSING_LINE}`)
          continue
        }
        const queuedResult = queuePendingEx(anchor, target.id, target.note, PENDING_REASONS.deferred, workspace)
        if (queuedResult.ok) {
          queued += 1
          if (isOverflow) queuedOverflow += 1
          else queuedLater += 1
        } else {
          lines.push(`- ${target.id}：${pendingQueueFailText(queuedResult)}`)
        }
      }
    }
    await queueDeferred(overflow, true)
    await queueDeferred(later, false)
    const notes = []
    // 0.2.78：筛掉的条目也要占一行——否则「连了 1 条」会被读成「3 条都连了」
    const droppedNote = linkDropNote(drop)
    if (droppedNote) notes.push(droppedNote)
    if (queued > 0) notes.push(`另有 ${queued} 条排队等补连（读记忆时自动重试）。`)
    if (overflow.length > 0) {
      if (queuedOverflow === overflow.length) notes.push(`一次最多当场连 ${linksPerWrite} 条，多出来的 ${overflow.length} 条已排队。`)
      else if (queuedOverflow > 0) notes.push(`一次最多当场连 ${linksPerWrite} 条，多出来的 ${overflow.length} 条里有 ${queuedOverflow} 条已排队，其余没连上（见上）。`)
      else notes.push(`一次最多当场连 ${linksPerWrite} 条，多出来的 ${overflow.length} 条都没排队（见上）。`)
    }
    if (later.length > 0) {
      if (queuedLater === later.length) notes.push(`整批最多连 ${describeMs(linkBatchMs)}，没连完的 ${later.length} 条已排队。`)
      else if (queuedLater > 0) notes.push(`整批最多连 ${describeMs(linkBatchMs)}，没连完的 ${later.length} 条里有 ${queuedLater} 条已排队，其余没连上（见上）。`)
      else notes.push(`整批最多连 ${describeMs(linkBatchMs)}，没连完的 ${later.length} 条都没排队（见上）。`)
    }
    const tail = notes.length > 0 ? `\n${notes.join(' ')}` : ''
    return `星图连线（${label}）：\n${lines.join('\n')}${tail}`
  }

  let lastFlush = 0

  /**
   * 读路径顺手补连。节流 30s，预算 `flushBudgetMs`——宁可不补，也不能把一次读拖成几十秒。
   * 星图整体不可用时立刻停手，不把队列当靶子打。
   */
  async function flushLinks(exec) {
    if (Date.now() - lastFlush < flushThrottleMs) return
    lastFlush = Date.now()
    try {
      await flushPending({ tryCall, isLinked: isLinkedText, resolve: resolveIdDetail, exec, workspace: workspaceOfExec(exec), budgetMs: flushBudgetMs, limit: flushLimit })
    } catch {
      /* 补连是锦上添花，失败不影响这次读 */
    }
  }

  /** 运维面板手动补一轮（不节流，但同样有预算上限）。面板不传数，走的是同一条出口。 */
  async function flushNow(exec, opts = {}) {
    lastFlush = Date.now()
    const budgetMs = opts.budgetMs ?? panelBudgetMs
    const limit = opts.limit ?? panelLimit
    return flushPending({ tryCall, isLinked: isLinkedText, resolve: resolveIdDetail, exec, workspace: workspaceOfExec(exec), budgetMs, limit })
  }

  /**
   * [macro-memory 0.9.3 · W7 / F18] 旧 id → 接手它的新 id 索引，一次扫全库建好，进程里缓存。
   *
   * 为什么要全扫：取代关系只写在**旧条目正文末尾**那一句里（引擎 supersedes 时留下的），
   * memory_list 没有「按被取代者反查」的口子。队列最多 PENDING_MAX = 500 条，
   * 一次 list 换来全部答案，比逐条 memory_read 省得多。
   *
   * 三个必须守住的边：
   *   - **扫不到 ≠ 没人接手**：list 失败时返回空索引，但那不是事实，planFixDebts 会
   *     把「目标不在 + 没有接手者」判成摘除——所以 list 失败时要让 exists() 也一律 unknown，
   *     由 runFixDebt 统一说「这次查不了，一条都没动」。
   *   - 只认 8 位以上十六进制/数字短 id（引擎写的句子的形状），别把正文里随便一串当 id。
   *   - 一条旧 id 有两个接手者时两边都留着，planFixDebts 会因「不唯一」而摘除而不是乱猜。
   */
  let supIdx = null
  /**
   * [macro-memory 0.9.3 · W7 / F18] 旧 id → 接手它的新 id 索引（进程级缓存，异步建）。
   *
   * 数据从哪来：引擎取代旧条目时，会在**新条目正文末尾**留一句
   * `（已被取代：<旧 id>「<新内容开头>」，<日期>）`——所以倒过来扫全部条目就能得到
   * 「旧 id 被谁接手」。引擎里没有「按被取代者反查」的接口，这一支也不许自己编。
   *
   * 口径对齐引擎：引擎自己的 chainMarkOf 用 /^\s*([0-9a-z]{4,})/ 抽 id（base36，可能短），
   * 这里不要擅自收紧成十六进制——收紧会让一部分真取代句扫不到，进而把能改指的边误摘。
   *
   * 一条旧 id 出现两个接手者时两边都留着：planFixDebts 会因为「不唯一」而摘除而不是乱猜。
   */
  /** 本条欠账问到的那一轮回答：id -> { mode, heirs, note }。
   *  mode 三种：「继承」有接手者、「并无若」读着了但没提，「未知」没查成/撞车。 */
  /**
   * [macro-memory 0.9.3 · W7 / F18] 「这条旧 id 后来被谁接手了」。
   *
   * 引擎丢一个 id 时**没有**「按被取代者反查」的接口（registerMemoryTools 里只有
   * remember / search / findSimilar / read / update / project / home），所以只剩一条不编造的
   * 路子：拿旧 id 去 `memory_read`，若它已被取代，引擎通常回一条**接手者**（正文末尾带
   * 取代句）或明确说它没了。这里把这句原话读出来，判不判「改指」由 planFixDebts 决定——
   * 这一支只负责带话，不负责猜关系（D12：不许凭空建关系）。
   */
  async function supersededIndex(id, exec) {
    const raw = String(id ?? '').trim()
    if (raw === '') return { mode: '未知', presence: 'unknown', heirs: [], note: 'id 是空的' }
    // P548：接手关系会随取代、恢复、删除改变，还会因工作区与调用者可见性不同而不同。
    // 每次都从当前视角现查，不把某一次（尤其「未知」）的结论留在共享缓存里。
    const d = await resolveIdDetail(raw, exec, { fresh: true })
    if (d.kind === 'ok') {
      if (d.degraded === true || d.status === 'unknown') return { mode: '未知', presence: 'unknown', heirs: [], note: d.note ?? '' }
      if (d.status !== 'stale') return { mode: '并无若', presence: 'yes', heirs: [], note: d.note ?? '' }
      const r = await tryCall('memory_read', { id: d.id }, exec, '记忆')
      if (!r.value || typeof r.value !== 'object') return { mode: '未知', presence: 'unknown', heirs: [], note: String(r.text ?? '') }
      const text = String(r.value.content ?? '')
      const RE = /已被取代[：:]\s*([0-9a-z][0-9a-z-]{2,}[0-9a-z])/gi
      const heirs = []
      let m
      RE.lastIndex = 0
      while ((m = RE.exec(text)) !== null) {
        const h = m[1].toLowerCase()
        if (!heirs.includes(h)) heirs.push(h)
      }
      return { mode: heirs.length > 0 ? '继承' : '并无若', presence: 'yes', heirs, note: '' }
    }
    if (d.kind === 'missing') return { mode: '并无若', presence: 'no', heirs: [], note: d.note ?? '' }
    return { mode: '未知', presence: 'unknown', heirs: [], note: d.note ?? d.kind }
  }

  /**
   * [macro-memory 0.9.3 · W7 / F18] 「这条记忆现在还在不在」——死链二次 pass 用。
   *
   * 与 resolveIdDetail 的区别：那个是为了**去连**（必须落到唯一一条完整 id），
   * 这个是为了**判断该不该摘队列**。所以只回三态：
   *   'yes'     —— 在库里（active / stale / archived 都算在：归档是处置，不是消失）
   *   'no'      —— 读记忆的工具明确说找不到它
   *   'unknown' —— 这次没查成（工具没接上 / 报错）。**这一态绝不能当 'no'**，
   *                否则一次桥抖动就把用户写的连线全摘了。
   */
  async function resolveKnownId(id, exec) {
    const raw = String(id ?? '').trim()
    // 记忆 id 的形状：8 位以上 base36，或带连字符的唯短前缀/完整 id（'0mp369aa-1'）。形状不对的不去问记忆库——
    // 让一次「给的是星图节点 id」把整条边判成「记忆没了」，是最不该发生的那种误删。
    if (!/^[0-9a-z]{8,}(?:-[0-9a-z]+)?$/i.test(raw)) return 'unknown'
    const d = await resolveIdDetail(raw, exec, { fresh: true })
    if (d.kind === 'ok') return d.degraded === true || d.status === 'unknown' ? 'unknown' : 'yes'
    if (d.kind === 'missing') return 'no'
    return 'unknown'
  }

  /**
   * [macro-memory 0.9.3 · W7 / F18] 「谁接手了这条旧 id」。
   *
   * 只看引擎在正文末尾写的那句取代句（`（已被取代：<新 id>「<新内容开头>」，<日期>）`），
   * 没有就回空数组：这一支**不猜**「或许他想连的是关键字相近的那条」（D12 不许凭空建关系，
   * 也不许拿相似度冒充事实）。判据在 links.js 的 planFixDebts 里消费它。
   */
  async function supersededBy(id, exec) {
    const r = await supersededIndex(id, exec)
    return r.mode === '继承' ? r.heirs : []
  }

  return {
    call,
    tryCall,
    resolveKnownId,
    supersededBy,
    supersededReport: supersededIndex,
    toolWaitMs,
    linkWaitMs,
    flushThrottleMs,
    linkCallMs,
    linkBatchMs,
    linksPerWrite,
    flushBudgetMs,
    flushLimit,
    panelBudgetMs,
    panelLimit,
    pollStepMs,
    graphState,
    resolveId,
    resolveIdDetail,
    applyLinks,
    flushLinks,
    flushNow,
  }
}
