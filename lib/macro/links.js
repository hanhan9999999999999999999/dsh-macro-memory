/**
 * 待补连线队列：$DSH_HOME/macro-memory/pending-links.jsonl
 *
 * 为什么需要它：星图是「可重建索引」，新写入的条目要等一轮建图（引擎 12s 巡检）才变成节点。
 * 写记忆时顺手连线的请求如果因为「节点还没入图」或「星图模块这次没接上」而失败，
 * 直接丢掉等于用户白写；把请求落盘排队，之后每次读操作顺手补连，系统就能自愈——
 * 不需要模型记得回来补，也不用等用户在 12 秒后重新说一遍。
 *
 * 三条铁律：
 *   1. 队列坏了不影响记忆主功能（所有 IO 吞异常）；
 *   2. 任何一条连线最多重试到 TTL 到期，不制造无限增长的垃圾；
 *   3. 只排队「用户明确要求过」的连线，绝不自己发明关系。
 */
import { randomBytes } from 'node:crypto'
import { closeSync, mkdirSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { macroHome, normalizePathText, pendingPath, readJsonl, readJsonlDetail } from './store.js'
import { hiddenHit } from './shared.js'
import { LINKED_MARK, MISSING_PAIR_MARK, SELF_PAIR_MARK, NOT_READY_MARK } from './contract.js'

export { pendingPath }

/**
 * 待补队列的「理由」只有一份（0.2.33）。
 *
 * 面板按理由分组之后，一个状况两种写法就会多出一个组：同样是「连线失败」，
 * 写记忆那条路以前记 `连线失败待重试`，`memory_link` 那条路记 `memory_link 失败待重试`——
 * 用户看到「2 条连线失败 + 1 条 memory_link 失败」，会以为这是两件不同的事。
 * 所以字面量只许在这里出现一次，其余地方一律用常量。
 */
export const PENDING_REASONS = {
  /** 星图模块没接上（子插件未装配 / 被配置关闭） */
  notReady: '星图未装配',
  /** 记忆刚写完，星图那轮建图还没跑到它 */
  notBuilt: '节点待入图',
  /** 星图这次太慢，我们按期限掐断了 */
  slow: '星图太慢待重试',
  /** 连线本身失败（不是「太慢」也不是「没入图」） */
  failed: '连线失败待重试',
  /** 一次写太多 / 一批的总账用完，排到下一轮 */
  deferred: '本次没轮到待补',
}

/** 面板里理由的固定顺序：越靠前越「正常」，越靠后越「要人管」。 */
export const REASON_ORDER = [
  PENDING_REASONS.deferred,
  PENDING_REASONS.notBuilt,
  PENDING_REASONS.slow,
  PENDING_REASONS.failed,
  PENDING_REASONS.notReady,
]

/** 理由归组：认识的按 `REASON_ORDER`，不认识的照原样单列（旧队列里可能留着老写法）。 */
export function reasonCounts(list) {
  const seen = new Map()
  for (const e of list) {
    const key = typeof e.reason === 'string' && e.reason.length > 0 ? e.reason : ''
    seen.set(key, (seen.get(key) ?? 0) + 1)
  }
  const known = REASON_ORDER.filter((r) => seen.has(r)).map((r) => ({ reason: r, count: seen.get(r) }))
  const rest = [...seen.entries()]
    .filter(([r]) => r !== '' && !REASON_ORDER.includes(r))
    .map(([reason, count]) => ({ reason, count }))
  const blank = seen.has('') ? [{ reason: '', count: seen.get('') }] : []
  return [...known, ...rest, ...blank]
}

/** 队列上限：满了就拒绝新条，不挤掉已经答应补连的旧条，防止坏掉的星图把磁盘撑满。 */
export const PENDING_MAX = 500
/** 队列满时给调用方统一的回执用词。 */
export const PENDING_FULL_TEXT = `补连队列已满（${PENDING_MAX} 条），这条没有排上`
/** 一条待补连线的存活时间：过了就认为用户已经不在乎了。 */
export const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000
/**
 * 「星图说找不到这两条记忆」的宽限期（0.2.30）。
 *
 * 星图的这句 404 有两种含义，光看字分不出来：
 *   1. 节点还没建进图——记忆刚写完，引擎 12s 巡检还没跑到它（`vendor/dsh-memory-nebula/lib/host/nebula.js:79`）；
 *   2. 记忆真的没了——被删、被合并、id 写错。
 * 前者等一轮就好，后者重试一万次也一样。既然字面分不出来，就用**年龄**分：
 * 排队不足 `MISSING_GRACE_MS` 的一律先留着（建图一轮 12s；200k 条库实测建一次 24.5 秒，
 * 给 10 分钟是「再大的库也建完了」的量级），超过才摘。
 *
 * 旧行为（0.2.29 及之前）是把这句一律当永久失败摘掉：用户刚写完一条记忆、顺手连了邻居，
 * 紧接着读一次记忆触发补连 → 星图还没建到节点 → 说「找不到」→ 队列清零。**用户的连线白写**，
 * 而且没有任何报错。
 */
export const MISSING_GRACE_MS = 10 * 60 * 1000

function valid(entry) {
  return (
    entry &&
    typeof entry === 'object' &&
    typeof entry.a === 'string' &&
    entry.a.length > 0 &&
    typeof entry.b === 'string' &&
    entry.b.length > 0
  )
}

// [local-patch 2026-12-16 P401] 待补队列放在 $DSH_HOME，是所有工作区共用的一份文件；
// 条目没带归属时，B 工作区的补连轮会把 A 的欠账当成「本区 missing」摘掉。
function normWorkspace(value) {
  const text = String(value ?? '').trim()
  if (text === '') return ''
  const norm = normalizePathText(text)
  return /^[a-z]:\//.test(norm) || norm.startsWith('//') ? norm.toLowerCase() : norm
}

/** 旧条目没有 ws：任何工作区都能处理（兼容老队列）；带 ws 的只归自己的工作区。 */
export function belongsToWorkspace(entry, workspace = '') {
  const want = normWorkspace(workspace)
  if (want === '') return true
  if (!entry || typeof entry !== 'object') return false
  const own = normWorkspace(entry.ws)
  return own === '' || own === want
}

/** 读全队列（坏行直接跳过；顺手清掉过期条目）。 */
// 这一轮因为「不在你的可见范围」而没碰的条数（P138）。flushPending 的返回形状被离线判据钉着，
// 数字从这条口子取，不去改那个对象。
export function hiddenPendingCount(hidden = null, workspace = '') {
  if (hidden === null) return 0
  return readPending()
    .filter((e) => belongsToWorkspace(e, workspace))
    .filter((e) => hiddenHit(hidden, e.a) || hiddenHit(hidden, e.b)).length
}

export function readPending(now = Date.now()) {
  const out = []
  for (const entry of readJsonl(pendingPath())) {
    if (!valid(entry)) continue
    const ts = Number(entry.ts) || 0
    if (ts > 0 && now - ts > PENDING_TTL_MS) continue
    const item = {
      a: entry.a,
      b: entry.b,
      note: typeof entry.note === 'string' ? entry.note : '',
      ts: ts || now,
      reason: typeof entry.reason === 'string' ? entry.reason : '',
    }
    const ws = normWorkspace(entry.ws)
    if (ws !== '') item.ws = ws
    out.push(item)
  }
  return out
}

// 0.2.55：队列写不进去原来也是无声的（约定：不打断记忆主功能）。后果比账本更糟——
// 这条连线被排队了、返回 true，其实一个字都没落盘，下次读记忆也不会补；
// 而面板照旧报「0 条，都连上了，没有欠账」。这里留一份最小的失败账，只够面板说实话
// （写成功就清零：旧账不该冒充现在的状态）。
const writeFail = { failures: 0, error: '' }

/** 整体重写队列（先写临时文件再改名，避免半截文件）。 */
function writePending(list) {
  let tmp = ''
  try {
    mkdirSync(macroHome(), { recursive: true })
    const file = pendingPath()
    // 两个写者共踩一个 `.tmp` 时，后写的 rename 可能把前一个的半截文件搬上台面。
    tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
    const text = list.map((e) => JSON.stringify(e)).join('\n')
    writeFileSync(tmp, text.length > 0 ? `${text}\n` : '', 'utf8')
    renameSync(tmp, file)
    writeFail.failures = 0
    writeFail.error = ''
    return true
  } catch (err) {
    writeFail.failures += 1
    writeFail.error = String(err?.message ?? err)
    try { if (tmp !== '') unlinkSync(tmp) } catch {}
    return false
  }
}

/**
 * 队列的读-改-写必须串行：「读出来 → 过滤 → 写回去」中间进来一条，就会被旧快照盖掉，
 * 而调用方早已收到「排队成功」的回执。用 `wx` 锁文件把这一段关起来；等不到锁时交给
 * 调用方明确回报「这次没排上」，绝不无锁硬做读-改-写。
 */
const PENDING_LOCK_WAIT_MS = 2000
const PENDING_LOCK_STALE_MS = 10000
function withPendingLock(fn, onBusy = () => null) {
  const lock = `${pendingPath()}.lock`
  const started = Date.now()
  let fd = null
  let token = ''
  try {
    mkdirSync(macroHome(), { recursive: true })
  } catch {}
  while (fd === null) {
    const mine = `${process.pid}:${Date.now().toString(36)}:${randomBytes(6).toString('hex')}`
    try {
      const opened = openSync(lock, 'wx')
      try {
        writeFileSync(opened, mine, 'utf8')
      } catch (err) {
        try { closeSync(opened) } catch {}
        try { unlinkSync(lock) } catch {}
        throw err
      }
      fd = opened
      token = mine
    } catch {
      try {
        if (Date.now() - statSync(lock).mtimeMs > PENDING_LOCK_STALE_MS) {
          unlinkSync(lock)
          continue
        }
      } catch {}
      if (Date.now() - started > PENDING_LOCK_WAIT_MS) return onBusy()
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
    }
  }
  try {
    return fn()
  } finally {
    try { closeSync(fd) } catch {}
    try {
      if (readFileSync(lock, 'utf8') === token) unlinkSync(lock)
    } catch {}
  }
}

/** 把一次入队结果说清楚：满队列、写盘失败、参数缺失不能混成同一句。 */
export function pendingQueueFailText(res) {
  if (res && res.code === 'full') return PENDING_FULL_TEXT
  if (res && res.code === 'write-failed') {
    const why = res.error ? `（${res.error}）` : ''
    return `补连队列写入失败${why}，这条没有排上`
  }
  return '这条补连请求缺少端点，没有排上'
}

/** 排一条并返回原因码：{ok:true,code:'queued'} 或 {ok:false,code:'invalid'|'full'|'write-failed'}。 */
export function queuePendingEx(a, b, note = '', reason = '', workspace = '') {
  const anchor = String(a ?? '').trim()
  const target = String(b ?? '').trim()
  const rawWs = String(workspace ?? '').trim()
  const ws = normWorkspace(rawWs)
  if (anchor.length === 0 || target.length === 0 || anchor === target) return { ok: false, code: 'invalid' }
  const now = Date.now()
  return withPendingLock(() => {
    const list = readPending(now)
    const item = { a: anchor, b: target, note, ts: now, reason }
    if (rawWs !== '') item.ws = rawWs
    const same = list.findIndex((e) => e.a === anchor && e.b === target && normWorkspace(e.ws) === ws)
    if (same >= 0) {
      list[same] = item
      return writePending(list)
        ? { ok: true, code: 'queued' }
        : { ok: false, code: 'write-failed', error: writeFail.error || '' }
    }
    if (list.length >= PENDING_MAX) return { ok: false, code: 'full' }
    list.push(item)
    return writePending(list)
      ? { ok: true, code: 'queued' }
      : { ok: false, code: 'write-failed', error: writeFail.error || '' }
  }, () => ({ ok: false, code: 'write-failed', error: `待补连线队列正被另一个进程占用，等了 ${PENDING_LOCK_WAIT_MS / 1000} 秒还没拿到锁；这次没有入队，稍后重试` }))
}

/** 排一条（同 a→b 已存在就不重复排，只刷新时间与理由）。 */
export function queuePending(a, b, note = '', reason = '', workspace = '') {
  return queuePendingEx(a, b, note, reason, workspace).ok
}

/** 连线成功后把这条从队列里摘掉（手工补连也算）。不传 workspace 时保持旧的全删行为。 */
export function dropPendingEx(a, b, workspace = undefined) {
  const anchor = String(a ?? '').trim()
  const target = String(b ?? '').trim()
  const wildcard = workspace === undefined
  const ws = wildcard ? '' : normWorkspace(workspace)
  if (anchor === '' || target === '') return { ok: false, code: 'invalid', dropped: false }
  return withPendingLock(() => {
    const list = readPending()
    const kept = list.filter((e) => !(e.a === anchor && e.b === target && (wildcard || normWorkspace(e.ws) === ws)))
    if (kept.length === list.length) return { ok: true, code: 'absent', dropped: false }
    if (!writePending(kept)) return { ok: false, code: 'write-failed', dropped: false, error: writeFail.error || '' }
    return { ok: true, code: 'dropped', dropped: true }
  }, () => ({
    ok: false,
    code: 'busy',
    dropped: false,
    error: `待补连线队列正被另一个进程占用，等了 ${PENDING_LOCK_WAIT_MS / 1000} 秒还没拿到锁`,
  }))
}

/** 布尔包装：旧调用方仍用；需要区分「本来没有」和「锁忙没撤成」时用 dropPendingEx。 */
export function dropPending(a, b, workspace = undefined) {
  return dropPendingEx(a, b, workspace).dropped === true
}

export function pendingCount() {
  return readPending().length
}

/**
 * 预算哨兵：不是失败，只是「这一轮没来得及」，条目原样留在队列里下轮再补。
 * 用一个独立 Symbol 而不是 `null`/`{timedOut:true}`，是为了让「超时」和「归不出 id」
 * 在代码上根本不可能被混淆——前者要留，后者要摘。
 */
const TIMED_OUT = Symbol('macro-memory:budget-timeout')

/**
 * 给一次 await 套上剩余预算。
 *
 * 为什么不能只靠 `tryCall` 的 timeoutMs：那个数只管「等子插件把工具注册出来」，
 * 工具一旦已注册，`execute` 本身慢多久都照等（nebula_link 在建图争锁时能到几十秒）。
 * 而读路径最怕这个——一次 `memory_search` 被补连带住，用户感觉是「记忆坏了」。
 * 最小预算 `MIN_STEP_MS`：剩几毫秒时不再发请求，直接收工，省得白发一次。
 */
export const MIN_STEP_MS = 120

/**
 * 前台一次写连线的上限（0.2.31）。
 *
 * 0.2.28 的预算只管后台补连（`flushLinks` 1.2s / `flushNow` 1.5s）；前台
 * `memory_link` / 写记忆时顺手连线是**用户在等**的那条路，却一直裸等 `execute`：
 * 星图在建图争锁时能跑几十秒，工具调用就跟着挂几十秒，宿主那边看起来像卡死。
 * 20 秒是「建图 24.5s 那条实测」与「人还能忍」之间的折中：超过它就先记账排队。
 * 排队安全的前提是星图 `addLink` 用 `INSERT … ON CONFLICT(id) DO UPDATE`，重复连同一条边幂等。
 */
export const LINK_CALL_MS = 20 * 1000

/**
 * 一次写入最多当场连几条（0.2.32）。
 *
 * 超过的部分**不许悄悄丢掉**：以前 `applyLinks` 里写的是 `items.slice(0, 12)`，
 * 模型给了 15 条 links，后 3 条既没连、也没排队、文案里一个字都没提——
 * 用户的意图就这么消失了，而且看起来一切正常。现在超出的部分一律进队列（读记忆时自动补），
 * 文案里要说清「另有 N 条排着」。
 */
export const LINKS_PER_WRITE = 12

/**
 * 一批前台连线的总时长上限（0.2.32）。
 *
 * `LINK_CALL_MS` 只管**单条**。12 条各挂 20 秒，一次写记忆能卡 4 分钟——
 * 用户在等的那条路还是能挂死，只是挂了四次。所以一批也要有总账：到点就把剩下的排队走人。
 */
export const LINK_BATCH_MS = 30 * 1000

/**
 * 掐断的那次调用是不是「预算到点」，而不是真的拿到了结果。
 * 哨兵不外泄（Symbol 留在本模块），调用方只能通过这个谓词问，避免各写一份 `===`。
 */
export function isTimedOut(x) {
  return x === TIMED_OUT
}

/**
 * 把毫秒说成人话：「20 秒」而不是「20000 毫秒」，「200 毫秒」而不是「0 秒」。
 * 超时文案里这个数必须真，否则用户按它去判断「要不要再等等」时会看错。
 */
export function describeMs(ms) {
  const n = Math.max(0, Math.round(Number(ms) || 0))
  if (n >= 1000) {
    const sec = n / 1000
    return `${Number.isInteger(sec) ? sec : Math.round(sec)} 秒`
  }
  return `${n} 毫秒`
}

export function withBudget(promise, ms) {
  if (!(ms >= MIN_STEP_MS)) return Promise.resolve(TIMED_OUT)
  let timer
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms)
    // 不让这个计时器把进程（或一次读）多留一秒
    if (typeof timer.unref === 'function') timer.unref()
  })
  const work = Promise.resolve(promise).catch(() => ({ entry: undefined, text: '' }))
  return Promise.race([work, guard]).finally(() => clearTimeout(timer))
}

/**
 * 补连一轮。判据由调用方给（`tryCall` 与 `isLinked`），这里只管顺序与预算：
 *   - 星图整体不可用时立刻停手，别把队列当靶子打（每次调用只探一次）；
 *   - 单条失败只是留在队列里，不影响别的条目；
 *   - `budgetMs` 是**真的**：每一次 await（含短 id 归一那两次 memory_read）都按剩余预算掐断，
 *     掐断即停手、条目留着。宁可不补，也不能把一次读操作拖成几十秒。
 *
 * [macro-fusion 0.2.54] `resolve` 现在可以回一个带 kind 的结构（`resolveIdDetail`），
 * 也能回老的 `完整 id / null`。三种「归不出来」必须分开处理：
 *   - `ambiguous`（短 id 撞车，记忆明明在，只是前缀不够）→ **留着**，摘掉等于永远不补；
 *   - `unavailable`（memory_read 没接上，连有没有都不知道）→ **留着**；
 *   - `missing`（这个工作区真没有 / 已被合并）→ 才摘。
 * 原来一律 `resolve(...) === null` 就摘，并报「清掉 N 条永远连不上的（记忆已合并/删除）」——
 * 一次 meow 超时就能把用户辛苦写的连线整批清掉，而且理由说的是另一回事。
 */
export async function flushPending({ tryCall, isLinked, resolve, budgetMs = 1200, limit = 8, exec, workspace = '' } = {}) {
  const started = Date.now()
  const remaining = () => budgetMs - (Date.now() - started)
  const norm = (x) => (x && typeof x === 'object' && typeof x.kind === 'string' ? x : { kind: x === null ? 'missing' : 'ok', id: x })
  // [local-patch 2026-12-13 P138] 这一轮补连也按调用者的眼睛看队列：别人 private 的一对解析出来
  // 会是 missing/ambiguous，照旧处理就会把别人的欠账连上或摘掉。过滤掉，只报数。
  // [local-patch 2026-12-16 P401] 队列文件全局共用，先按工作区收窄；旧无 ws 条目保持兼容。
  const own = (e) => belongsToWorkspace(e, workspace)
  const queue = readPending().filter(own)
  const hidden = exec?.visibility?.hidden ?? null
  const list = hidden === null ? queue : queue.filter((e) => !hiddenHit(hidden, e.a) && !hiddenHit(hidden, e.b))
  if (list.length === 0)
    return { tried: 0, linked: 0, dropped: 0, ambiguous: 0, unavailable: 0, left: 0, stopped: 'empty', budgetMs, limit, cleanupFailed: 0 }

  const done = []
  let linked = 0
  let dropped = 0
  let ambiguous = 0
  let unavailable = 0
  let tried = 0
  let stopped = ''
  for (const entry of list.slice(0, limit)) {
    if (remaining() < MIN_STEP_MS) {
      stopped = 'budget'
      break
    }
    tried += 1
    let a = entry.a
    let b = entry.b
    if (typeof resolve === 'function') {
      const rawA = await withBudget(resolve(entry.a, exec), remaining())
      const rawB = rawA === TIMED_OUT ? TIMED_OUT : await withBudget(resolve(entry.b, exec), remaining())
      if (rawA === TIMED_OUT || rawB === TIMED_OUT) {
        stopped = 'budget'
        tried -= 1
        break
      }
      const da = norm(rawA)
      const db = norm(rawB)
      if (da.kind === 'ambiguous' || db.kind === 'ambiguous') {
        // 记忆在，只是 id 给短了：留着等下一次（或用户把 id 补全），绝不摘
        ambiguous += 1
        continue
      }
      if (da.kind === 'unavailable' || db.kind === 'unavailable') {
        // 这次没查成 ≠ 这条不存在：留着，下一轮再试
        unavailable += 1
        continue
      }
      if (da.kind !== 'ok' || db.kind !== 'ok') {
        dropped += 1
        done.push(entry)
        continue
      }
      a = da.id
      b = db.id
    }
    const r = await withBudget(tryCall('nebula_link', { action: 'link', a, b, note: entry.note }, exec, '星图连线'), remaining())
    if (r === TIMED_OUT) {
      stopped = 'budget'
      // 这条根本没动过手，别算进 tried（0.2.28 的语义：tried = 真的动过几条）
      tried -= 1
      break
    }
    // 判据顺序不能反（0.2.30）：成功 → 真永久 → 「找不到」（要按年龄分）→ 桥没接上。
    // 旧顺序把「找不到」并进「永久失败」，把「刚写完、节点还没建进图」也摘掉了。
    if (isLinked(r.text)) {
      linked += 1
      done.push(entry)
      continue
    }
    if (isSelfPairText(r.text)) {
      // 自己连自己：换多少时间都一样，当场摘
      dropped += 1
      done.push(entry)
      continue
    }
    if (saysMissingNodes(r.text)) {
      // 可能是「还没建进图」，也可能是「真的没了」——只按年龄区分
      if (Date.now() - entry.ts >= MISSING_GRACE_MS) {
        dropped += 1
        done.push(entry)
      }
      continue
    }
    if (r.entry === undefined) {
      // 工具本身上下线了（桥没拿到）/ 调用炸了：这一轮别再打它
      stopped = 'unavailable'
      break
    }
    // 其余（节点还没入图、引擎说稍后再试）留着，等下一轮。
  }
  let cleanupFailed = 0
  if (done.length > 0) {
    const keyOf = (e) => `${e.a}\u0000${e.b}\u0000${normWorkspace(e.ws)}`
    const drop = new Set(done.map(keyOf))
    // 与 queuePending/dropPending 共用同一把锁：这一轮补连期间新排进来的条目不能被旧快照盖掉。
    const saved = withPendingLock(() => writePending(readPending().filter((e) => !drop.has(keyOf(e)))), () => false)
    // [local-patch 2026-12-20 P733] 星图连线与队列清账是两笔写入；清账没落盘，摘除数就不能算成功。
    if (saved !== true) {
      cleanupFailed = done.length
      dropped = 0
    }
  }
  // tried = 真的动过几条（被预算掐断的那条不算动过）；旧写法报 min(len,limit) 会把「没来得及试」也算成试过
  // budgetMs / limit 一起交出去（0.2.36）：面板要能说出「这一轮最多补多久、几条」，
  // 否则被掐断时用户只看到「还剩 N 条」，不知道这个 N 是被 1.5 秒掐的，还是被 20 条掐的。
  return { tried, linked, dropped, ambiguous, unavailable, left: readPending().filter(own).length, stopped, budgetMs, limit, cleanupFailed }
}

/** 面板用：队列概况（不触发补连，纯读）。 */
// [local-patch 2026-12-13 P137] 队列是全局的，别人 private 的一对也会排在里面：
// 面板以前把 id 原样印出来，等于告诉调用者「库里有这两条」。按 hidden 过滤，少了几条要说清。
export function pendingReport(limit = 20, hidden = null, workspace = '') {
  const detail = readJsonlDetail(pendingPath())
  const now = Date.now()
  // [local-patch 2026-12-20 P696] 过期提示只报本区当前视角的账；外区与隐藏端点不能混进「另有」。
  const expired = detail.entries.filter((e) => valid(e)
    && belongsToWorkspace(e, workspace)
    && (hidden === null || (!hiddenHit(hidden, e.a) && !hiddenHit(hidden, e.b)))
    && Number(e.ts) > 0 && now - Number(e.ts) > PENDING_TTL_MS).length
  const all = readPending(now)
  const queue = all.filter((e) => belongsToWorkspace(e, workspace))
  const foreign = all.length - queue.length
  const list = hidden === null ? queue : queue.filter((e) => !hiddenHit(hidden, e.a) && !hiddenHit(hidden, e.b))
  const withheld = queue.length - list.length
  const foreignNote = foreign > 0 ? `\n另有 ${foreign} 条欠账属于其他工作区，本区不处理、也不列 id。` : ''
  // [local-patch 2026-12-20 P719] 旧账成功列出来，不代表后来的新请求也落了盘。
  const writeNote = writeFail.failures > 0
    ? `\n注意：最近 ${writeFail.failures} 次写队列都失败了（${writeFail.error}）——这里只列已经排上的旧欠账，没列出来的新请求没有排上，别把列表当成全部请求。`
    : ''
  if (queue.length > 0 && list.length === 0) {
    return `待补连线：队列里有 ${queue.length} 条，但一条都不在你这个视角的可见范围里（别人 private 的记忆，或别的库留下的）——不列 id，也别去补它们。队列：${pendingPath()}${foreignNote}${writeNote}`
  }
  if (list.length === 0) {
    const p = pendingPath()
    if (foreign > 0) {
      const warn = writeFail.failures > 0 ? `\n最近 ${writeFail.failures} 次写队列都失败了（${writeFail.error}）。` : ''
      return `待补连线：本工作区 0 条；另有 ${foreign} 条欠账属于其他工作区，本区不处理、也不列 id。${warn}\n队列：${p}`
    }
    // 0.2.55：「0 条」有四种来路，一种都不是「星图那边都连上了」
    if (writeFail.failures > 0) {
      return (
        `待补连线：一条都没存下来——最近 ${writeFail.failures} 次写队列都失败了（${writeFail.error}）。\n` +
        `这不是「没有欠账」：该排队的连线确实发生过，只是没落到盘上，读记忆时也补不了。队列：${p}`
      )
    }
    if (detail.unreadable) {
      return `待补连线：队列在，但这次读不出来（${detail.error}）——不是「都连上了、没有欠账」。队列：${p}`
    }
    if (detail.badLines > 0) {
      return `待补连线：队列里有 ${detail.lines} 行，但一行都解析不出来（${detail.badLines} 行坏行）——不是没有欠账，是这份队列坏了。队列：${p}`
    }
    if (detail.entries.length > 0) {
      // 解析出来了却一条都用不上：要么过期了，要么缺 a/b。两种可能都摆出来，不替人挑。
      const expiredHere = expired > 0 ? `其中 ${expired} 条已超过 ${Math.round(PENDING_TTL_MS / 86400000)} 天有效期，不再自动补连。` : ''
      return `待补连线：队列里有 ${detail.entries.length} 条记录，但这次一条都用不上（要么过期了，要么缺 a/b）。${expiredHere}队列：${p}`
    }
    return '待补连线：0 条（星图那边都连上了，没有欠账）。'
  }
  // 0.2.61：limit=0 照办 0，但要说清队列里其实有多少条（不然正文看着像「没有欠账」）
  const cap = Number(limit)
  if (Number.isFinite(cap) && cap <= 0) {
    return `按你给的 limit=${cap} 这次一条都不列（队列里其实有 ${list.length} 条，不是没有欠账）。队列：${pendingPath()}${foreignNote}${writeNote}`
  }
  const lines = list.slice(0, cap).map((e, i) => {
    // 本地时间（sv-SE 恰好是 "YYYY-MM-DD HH:mm"），别让面板显示成 UTC 让人误判「过期」
    const when = new Date(e.ts).toLocaleString('sv-SE', { hour12: false }).slice(0, 16)
    const why = e.reason ? `（${e.reason}）` : ''
    return `${i + 1}. ${e.a} ↔ ${e.b}　${when}${why}`
  })
  const more = list.length > cap ? `\n… 还有 ${list.length - cap} 条` : ''
  // 先给一句「按理由」的账（0.2.33）：一串逐条明细看不出「是星图慢，还是我们没轮到」，
  // 也看不出「这 6 条其实是一件事」。不认识的旧理由照原样列出，不吞。
  const groups = reasonCounts(list)
    .map((g) => `${g.reason === '' ? '未记理由' : g.reason} ${g.count}`)
    .join(' · ')
  const hiddenNote = withheld > 0 ? `\n另有 ${withheld} 条不在你的可见范围里（别人 private 的记忆，或别的库留下的），已略去 id` : ''
  const expiredNote = expired > 0 ? `\n另有 ${expired} 条已超过 ${Math.round(PENDING_TTL_MS / 86400000)} 天有效期，不再自动补连（下次写队列时会清掉）。` : ''
  const fullNote = queue.length >= PENDING_MAX ? `\n队列已满（${PENDING_MAX} 条）：新的补连请求暂时排不进来，已有欠账照常补。` : ''
  return `待补连线：${list.length} 条（读记忆时会自动补，过期 ${Math.round(PENDING_TTL_MS / 86400000)} 天丢弃）\n按理由：${groups}\n${lines.join('\n')}${more}${hiddenNote}${foreignNote}${expiredNote}${fullNote}${writeNote}`
}

/**
 * 星图**连线成功**的文案（原文见 `vendor/dsh-memory-nebula/lib/index.js` 的 `已固化连线`）。
 *
 * 它和下面几个一样是「跨插件的文字契约」：那边是另一个仓库、另一套版本节奏，
 * 我们只能认字。所以字面量统一放在 `contract.js` 里各写一遍，
 * 再由 verify 拿它们去对 vendor 源码——对面哪天改词，断言先红。
 */
export { LINKED_MARK, MISSING_PAIR_MARK, SELF_PAIR_MARK, NOT_READY_MARK } from './contract.js'

/** 是否真的连上了（nebula_link 的成功文案）。 */
export function isLinkedText(text) {
  return typeof text === 'string' && text.includes(LINKED_MARK)
}

/**
 * 重试也不会变的失败：星图说「不能和自己配对」
 * （原文见 `vendor/dsh-memory-nebula/lib/host/nebula.js:90` 的 `new Error(...)`）。
 *
 * 注意「找不到这两条记忆」**不在**这里（0.2.30）：那句话有两种含义——节点还没建进图（等一轮就好）
 * 与记忆真的没了（重试无用）。混进来的后果是刚写完的连线被当场摘掉，见 `MISSING_GRACE_MS`。
 */
export function isSelfPairText(text) {
  return String(text ?? '').includes(SELF_PAIR_MARK)
}

/**
 * 星图说「找不到这两条记忆」（`vendor/dsh-memory-nebula/lib/host/nebula.js:79`）。
 *
 * 这句**不代表永久失败**：记忆刚写完时节点还没建进图，星图同样这么回。
 * 调用方必须自己决定「留还是摘」，判据是年龄（`MISSING_GRACE_MS`）或结构（再 inspect 一次）。
 */
export function saysMissingNodes(text) {
  return String(text ?? '').includes(MISSING_PAIR_MARK)
}

/**
 * 星图**没接上**（没装配 / 被配置关掉 / 引擎还没起），而不是「星图说这一步不行」。
 *
 * 判据是 bridge 在工具未注册时抛的那句（`lib/macro/bridge.js` 的 `call()`）。分出来的用途：
 * 这两种失败的**措辞**不一样——没接上属于环境问题，说「星图这次没接上」就够了；说不行属于内容问题，
 * 得把星图的原话转告。混在一起写的后果是成功路径上漏出内部错误（0.2.12 修的就是这个）。
 * 那句文案本身在 `contract.js` 起名（`NOT_READY_MARK`），bridge 抛、这里认，两边同一个字。
 */

/** 这条失败文案是不是「星图没接上」。 */
export function isNotReady(text) {
  const s = String(text ?? '')
  if (s.includes(NOT_READY_MARK)) return true
  // [0.36.5] 第二类「没接上」：引擎门面在未就绪时漏了方法，抛出来的是
  // `nebula.<某方法> is not a function`。它和「工具没注册」是同一件事的两副面孔——
  // 都属于环境没就绪，不是「星图说这一步不行」。0.36.5 实测过一次真实后果：
  // liveFacade 的兜底名单漏了 ensureFresh，memory_link 把
  // 「nebula.ensureFresh is not a function」原样转述给了用户（probe-delete D2 报红），
  // 正好违反这一段开头那条规矩。根因已在 host/live.js 补上，这里再加一道防线：
  // 以后哪个方法再漏，用户看到的也只是「星图这次没接上」，而不是内部方法名。
  return /nebula\.\w+ is not a function/.test(s)
}


/**
 * [macro-memory 0.9.3 · W7 / F18] 二次 pass 的**计划**部分：把队列里的死链算成「改指 / 摘除 / 再等」三堆。
 *
 * 为什么纯函数：这个决定要能被离线钉住（不连星图、不落盘），而真正动手的
 * {@link retargetPending} 只做 IO。判据是 Anthropic 那次二次 pass 的做法：
 * 一次 dreaming 之后 9 条链接指向不存在的 escrow-agreement，第二遍把它们改指到
 * **已存在**的 buyer-form-escrow-agreement，并补 3 页。我们抄「改指」这一条，
 * 但**不抄「补页」**：不许凭空建条目（D12）。
 *
 * 三堆（外加一堆「这次没查成」）的规矩：
 *   - 改指：目标不存在、但恰好有一条活着的新条目接手了它（正文写着「已被取代：」），
 *     而且「起点 + 新目标」这一对不在队列里 → 改指。两条都声称接手时不挑，摘掉并记账。
 *   - 摘除：目标不存在，且没有任何可接手它的（被删了、合并了、根本没写过）。
 *   - 再等：目标**在**（星图那边的问题，不是记忆的问题）→ 队列留着，下一轮再补。
 *   - 没查成：读记忆这一次没读成（bridge 抖了 / 撞车）——**不是死链**，原样留着，绝不摘。
 *
 * @param {Array<{a:string,b:string,note?:string,ts:number,reason?:string}>} list 待补队列
 * @param {(id:string)=>string[]} supersededBy 旧 id → 接手它的新 id（可能为空数组）
 * @param {(id:string)=>boolean} exists 这条记忆现在还在不在（含非 active）
 *
 * exists 还带一个可选的 `unknown(id)`：**这一条这次没查成**。有它、且它说有，就不许摘——
 * 「查不出来」与「查着了、没有」是两件事，混在一起就会把用户写过的连线当成死链删掉。
 */
export function planFixDebts(list, supersededBy, exists) {
  const retarget = []
  const drop = []
  const wait = []
  const unsure = []
  const all = list ?? []
  const seen = new Set(all.map((e) => `${e.a}\u0000${e.b}`))
  for (const e of all) {
    if (exists(e.b)) { wait.push(e); continue }
    // exists 只说「不在」。可「不在」有两种来路：读着了说没有（能摘），跟这次根本没读成
    // （bridge 抖一下）。后一种要摘就是误删用户写过的连线——所以再问一句「查得了吗」。
    if (typeof exists.unknown === 'function' && exists.unknown(e.b) === true) { unsure.push(e); continue }
    const heirs = (supersededBy(e.b) ?? []).filter((id) => typeof id === 'string' && id !== '' && id !== e.b && exists(id))
    // 只认「恰好一条」：两条都声称接手时改指谁都是猜，宁可摘掉并记账。
    if (heirs.length !== 1 || seen.has(`${e.a}\u0000${heirs[0]}`)) { drop.push(e); continue }
    retarget.push({ from: e, to: heirs[0] })
    seen.add(`${e.a}\u0000${heirs[0]}`)
  }
  return { retarget, drop, wait, unsure, total: all.length }
}

/**
 * [macro-memory 0.9.3 · W7 / F18] 把「改指」这一堆落盘：一条 a→b 变成 a→heir，note 里留一句改指的话。
 *
 * 队列是用户写过的东西，改指要留痕（否则下次有人看队列会以为用户当初就写的 heir）。
 * 同一对已经在队列里的就不重复排（用 queuePending 的去重）。
 */
export function retargetPendingEx(retarget, shortOf = null) {
  const shorten = typeof shortOf === 'function' ? (id) => String(shortOf(id)) : (id) => String(id ?? '').slice(0, 8)
  const want = []
  for (const { from, to } of retarget ?? []) {
    const anchor = String(from?.a ?? '').trim()
    const oldTarget = String(from?.b ?? '').trim()
    const target = String(to ?? '').trim()
    if (anchor === '' || oldTarget === '' || target === '' || anchor === target) continue
    const ws = normWorkspace(from?.ws)
    // 用户当初写的那句话要留着（它记的是「为什么想连」），改指这件事追加在后面。
    const mark = `原目标 ${shorten(oldTarget)} 已被取代，改指到 ${shorten(target)}`
    const note = from?.note && from.note !== '' ? `${from.note}（${mark}）` : mark
    want.push({ anchor, oldTarget, target, ws, note })
  }
  if (want.length === 0) return { ok: true, code: 'absent', retargeted: 0, done: [], skipped: [], failed: [] }
  return withPendingLock(() => {
    const now = Date.now()
    let list = readPending(now)
    const done = []
    const skipped = []
    const failed = []
    for (const w of want) {
      const before = list.slice()
      list = list.filter((e) => !(e.a === w.anchor && e.b === w.oldTarget && normWorkspace(e.ws) === w.ws))
      const item = { a: w.anchor, b: w.target, note: w.note, ts: now, reason: PENDING_REASONS.deferred }
      if (w.ws !== '') item.ws = w.ws
      const same = list.findIndex((e) => e.a === w.anchor && e.b === w.target && normWorkspace(e.ws) === w.ws)
      if (same >= 0) {
        list[same] = item
      } else if (list.length >= PENDING_MAX) {
        list = before
        failed.push({ ...w, code: 'full' })
        continue
      } else {
        list.push(item)
      }
      done.push({ from: { a: w.anchor, b: w.oldTarget, ws: w.ws }, to: w.target })
    }
    if (done.length === 0) {
      return { ok: failed.length === 0, code: failed.length ? 'failed' : 'absent', retargeted: 0, done, skipped, failed }
    }
    if (!writePending(list)) {
      return {
        ok: false,
        code: 'write-failed',
        retargeted: 0,
        done: [],
        skipped,
        failed: failed.concat(done.map((x) => ({ anchor: x.from.a, oldTarget: x.from.b, target: x.to, code: 'write-failed' }))),
        error: writeFail.error || '',
      }
    }
    return { ok: failed.length === 0, code: failed.length ? 'partial' : 'retargeted', retargeted: done.length, done, skipped, failed }
  }, () => ({
    ok: false,
    code: 'busy',
    retargeted: 0,
    done: [],
    skipped: [],
    failed: want.map((w) => ({ ...w, code: 'busy' })),
    error: `待补连线队列正被另一个进程占用，等了 ${PENDING_LOCK_WAIT_MS / 1000} 秒还没拿到锁；这次没有改指，稍后重试`,
  }))
}

export function retargetPending(retarget, shortOf = null) {
  return retargetPendingEx(retarget, shortOf).retargeted
}

/** 摘掉一堆「再也连不上」的：返回真摘掉的条数与失败明细。 */
export function dropDeadPendingEx(drop) {
  const done = []
  const failed = []
  for (const e of drop ?? []) {
    const res = dropPendingEx(e.a, e.b, normWorkspace(e.ws))
    if (res.dropped) done.push(e)
    else if (!res.ok) failed.push({ ...e, code: res.code, error: res.error || '' })
  }
  return { ok: failed.length === 0, done, failed }
}

export function dropDeadPending(drop) {
  return dropDeadPendingEx(drop).done.length
}
