/**
 * L0.5「现状快照」：每轮把宏记忆的现状追加在**消息尾部**，不写进系统提示前缀。
 *
 * 为什么需要它：L0 那段手册（prompt.js 的 GUIDE_TEXT）只讲工具怎么调，它不知道这个人的库里
 * 有什么——于是模型每一轮要么盲查，要么干脆不查；而「主人的准则」这种一读就该生效的东西
 * 埋在几千条里，等它搜到已经跑偏了。现状快照把「有多少、哪些层、哪几条规矩、哪几个项目」
 * 摊在眼前，模型第一句话就有底。
 *
 * 三条硬约束（每一条都有代价，所以写在这里）：
 *  1. **不许进系统提示前缀**。docs/ARCHITECTURE.md:347 与 DECISIONS.md:208 是同一条：
 *     变化的内容进了前缀，每轮都让整段 prompt 缓存失效一次。宿主本来就有正好的位置——
 *     `systemPrompt.context` 的产物由 dsh-agent-loop 追加到 messages 尾部
 *     （`[...claimed, context]`，见 dsh-agent-loop/lib/index.js:710-715），并且带着
 *     「This snapshot supersedes earlier runtime-context snapshots」的语义，天然可替换。
 *  2. **同步、且便宜**。宿主 `renderContextSections` 不 await（返回 Promise 会变成
 *     "[object Promise]"），所以 text() 必须是同步函数：读 meow 的进程内库（`Meow.getDb`
 *     在 apply 时已经装载），不新开连接、不跑检索、不碰星图。再加 20 秒 TTL，
 *     同一轮里就算被问两次也只算一次。
 *  3. **不建空库、不猜**。先 `existsSync(memoryDbPath)` 再 getDb——沿用 chain.js:15 那条规矩：
 *     绝不为了一句提示凭空造一个库出来。读失败就返回空串，宿主会把空 context 丢掉。
 */
import { existsSync } from 'node:fs'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { LEVELS } from './shared.js'

/** 注入段的注册名（宿主按名去重，重名会抛）。 */
export const AMBIENT_NAME = 'macro-memory:ambient'
/** 排在星图规则（nebula 的 960）前面：先看「库里有什么」，再看「图怎么用」。 */
export const AMBIENT_ORDER = 940
/** 一段最多多少字符。默认 420 ≈ 二百多汉字，是「每轮都带」还能接受的水位。 */
export const AMBIENT_MAX_CHARS = 420
/**
 * 上限的硬上沿（0.53.1）。默认 420 是「每轮都带」的水位，但设置页是给用户填的——
 * 手滑多打两个零就是每轮十万字进请求，而且**没有任何报错**：宿主照收，账单自己涨。
 * 所以配置值再大也按这个数封顶（≈2,400 汉字），CLI 的 `--chars` 走同一把尺。
 * 想更大就改这里，而不是让某一个人的配置悄悄决定每一轮的成本。
 */
export const AMBIENT_MAX_CHARS_HARD = 4000
/** 同一工作区的现状多久重算一次（毫秒）。 */
export const AMBIENT_TTL_MS = 20000
/** 「你的规矩」最多列几条。 */
export const AMBIENT_RULE_MAX = 3
/** 每条规矩截到多少字——列的是提示，不是全文（全文走 memory_read）。 */
export const AMBIENT_RULE_CHARS = 40
/** 项目最多列几个。 */
export const AMBIENT_PROJECT_MAX = 3
/** 「还没收尾」最多列几条、每条多少字——待办是给人看的提醒，不是待办清单。 */
export const AMBIENT_TODO_MAX = 2
export const AMBIENT_TODO_CHARS = 24
/** 待办只看 7 天内动过的：库里两个月前写的 todo 十有八九早做完了，摊出来只会让模型去追已完的事。 */
export const AMBIENT_TODO_FRESH_DAYS = 7
/** 被上限切掉时的尾巴：说清楚是「没了」还是「还有」。 */
export const AMBIENT_TAIL_MARK = '…（现状已按上限截断）'
/**
 * 预算够宽时列得更细（0.53.1）。在此之前「快照字数上限」是个会说谎的旋钮：
 * 用户从 420 拉到 1200，看到的还是那 3 条规矩、3 个项目——因为条数是写死的常量，
 * 上限只负责「截短」，不负责「多列」。现在两件事分开：
 *   预算 < 900：每段只列最要紧的几条（默认口径，420 那一档就是这个）；
 *   预算 ≥ 900：规矩 3→6、待办 2→4、项目 3→5——用户想要更全，就把钱花在他自己选的额度里。
 */
export const AMBIENT_WIDE_CHARS = 900
const CAPS_NARROW = { rules: AMBIENT_RULE_MAX, todos: AMBIENT_TODO_MAX, projects: AMBIENT_PROJECT_MAX }
const CAPS_WIDE = { rules: 6, todos: 4, projects: 5 }
function listCaps(maxChars) {
  return maxChars >= AMBIENT_WIDE_CHARS ? CAPS_WIDE : CAPS_NARROW
}
/** 「近 7 天」的窗口。 */
const RECENT_WINDOW = 7 * 864e5
/** 缓存最多记几个工作区。 */
const CACHE_MAX = 32

/** 开关只认 on / off（大小写、前后空格不敏感）；写别的值一律当关——配错必须安静。 */
export function ambientAllowed(raw) {
  if (raw === true || raw === false) return raw
  const s = String(raw ?? '').trim().toLowerCase()
  if (s === 'on') return true
  if (s === 'off') return false
  return false
}

/** 开关/上限都可以是函数：设置页改完不必重挂插件，下一轮就按新值走。 */
function liveFlag(raw, fallback) {
  if (typeof raw === 'function') {
    try {
      const got = raw()
      return got === undefined ? fallback : ambientAllowed(got)
    } catch {
      return fallback
    }
  }
  return raw === undefined ? fallback : ambientAllowed(raw)
}

function liveNum(raw, fallback, cap = AMBIENT_MAX_CHARS_HARD) {
  let got = raw
  if (typeof raw === 'function') {
    try {
      got = raw()
    } catch {
      got = undefined
    }
  }
  const n = Number(got)
  // 读不出来 → 回默认；读出来一律夹在 [0, cap]：负数、NaN、手滑多打的两个零都在这里落地。
  return Number.isFinite(n) ? Math.min(Math.max(0, Math.floor(n)), cap) : fallback
}

/**
 * 开关口径的对外开口：CLI 的 `ambient`、面板、注入层要念同一个数。
 *
 * 为什么单开一个导出而不是让调用方照抄 `liveFlag`：一把尺子抄两遍，漂是迟早的事
 * （0.2.35 的老账）。读不出来的值一律按「关」——配错必须安静地关掉，不能猜一个开。
 */
export function ambientEnabledOf(raw) {
  return liveFlag(raw, true)
}

/** 上限口径的对外开口（函数 / 字符串数字 / 非法值 / 0 全按注入层同一套规则走）。 */
export function ambientCharsOf(raw) {
  return liveNum(raw, AMBIENT_MAX_CHARS)
}

function clip(text, max) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return t
  // 截断点落在标点上会留下「…（2026-…」这种半截括号：先把尾巴的标点削干净再补省略号。
  const head = t.slice(0, Math.max(0, max - 1)).replace(/[（(「【、,，·\-—:：]+$/, '')
  return `${head}…`
}

/** 相对时间：只到「天」，用来告诉读的人这条待办有多旧。 */
function agoText(ts, now) {
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const days = Math.floor((now - ts) / 864e5)
  if (days <= 0) return '今天'
  if (days === 1) return '昨天'
  return `${days} 天前`
}

/** meow 的行是 snake_case（vendor 的 fromRow），宏层别处给的是 camelCase：两边都认。 */
function stampOf(row) {
  const t = Number(row?.updatedAt ?? row?.updated_at ?? row?.createdAt ?? row?.created_at)
  return Number.isFinite(t) ? t : 0
}

/**
 * 纯函数：拿一个「像 meow db」的东西（只要有 `list(level, {status})`）算出一段现状。
 * 探针直接对着它写判据，不必起宿主。
 *
 * @param {{ list: Function }} db 库
 * @param {{ maxChars?: number, now?: number, levels?: string[] }} [opts]
 * @returns {{ text: string, total: number, byLevel: Record<string, number>, recent: number, projects: Array<{name: string, count: number}>, rules: string[], todos: string[] }}
 */
export function buildAmbient(db, opts = {}) {
  // 同一把尺子：函数 / 数字 / 非法值 / 负数 / 超过硬上沿，全走 liveNum。
  const maxChars = liveNum(opts.maxChars, AMBIENT_MAX_CHARS)
  const caps = listCaps(maxChars)
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const levels = Array.isArray(opts.levels) && opts.levels.length > 0 ? opts.levels : LEVELS
  const empty = { text: '', total: 0, byLevel: {}, recent: 0, projects: [], rules: [], todos: [] }
  if (maxChars <= 0 || db === null || typeof db !== 'object' || typeof db.list !== 'function') return empty

  const byLevel = {}
  const rows = []
  for (const level of levels) {
    let list = []
    try {
      list = db.list(level, { status: 'active' }) ?? []
    } catch {
      list = []
    }
    if (!Array.isArray(list)) list = []
    if (list.length > 0) byLevel[level] = list.length
    for (const row of list) rows.push({ level, row })
  }
  const total = rows.length
  if (total === 0) return empty

  const recent = rows.filter(({ row }) => now - stampOf(row) <= RECENT_WINDOW).length

  // 「你的规矩」：rules 层按重要度、再按新旧排。只列提示行（标题优先，没标题才用正文开头）。
  // 用的是上面那一趟已经读出来的行，不再多查一次库。
  const rules = rows
    .filter(({ level }) => level === 'rules')
    .map(({ row }) => row)
    .slice()
    .sort((a, b) => (Number(b?.importance ?? 0) - Number(a?.importance ?? 0)) || (stampOf(b) - stampOf(a)))
    .slice(0, caps.rules)
    .map((row) => clip(row?.title || row?.content || '', AMBIENT_RULE_CHARS))
    .filter((line) => line.length > 0)

  // 项目：project 层每条就是一组，按条数排；同名（多项目条目）算各自一次。
  const counts = new Map()
  for (const { level, row } of rows) {
    if (level !== 'project') continue
    const name = String(row?.project ?? '').trim()
    if (name === '') continue
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  const projects = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, caps.projects)

  // 「还没收尾」：project 层里 subcategory=todo 且还在用的条——这是主人自己写下的待办，
  // 每轮摊一条在眼前，比让模型去猜「他刚才说的那件事做完了没」靠谱。
  const todos = rows
    .filter(({ level, row }) => level === 'project' && String(row?.subcategory ?? '') === 'todo')
    .filter(({ row }) => now - stampOf(row) <= AMBIENT_TODO_FRESH_DAYS * 864e5)
    .slice()
    .sort((a, b) => (Number(b.row?.importance ?? 0) - Number(a.row?.importance ?? 0)) || (stampOf(b.row) - stampOf(a.row)))
    .slice(0, caps.todos)
    .map(({ row }) => {
      const title = clip(row?.title || row?.content || '', AMBIENT_TODO_CHARS)
      if (title === '') return ''
      const age = agoText(stampOf(row), now)
      return age === '' ? title : `${title}（${age}）`
    })
    .filter((line) => line.length > 0)

  const parts = Object.entries(byLevel).map(([level, n]) => `${level} ${n}`)
  const lines = [`【宏记忆 · 现状】共 ${total} 条在用（${parts.join(' · ')}）${recent > 0 ? `；近 7 天更新 ${recent} 条` : ''}。`]
  if (rules.length > 0) lines.push(`你的规矩：${rules.map((r, i) => `${'①②③④⑤'[i] ?? `${i + 1}.`}${r}`).join(' ')}`)
  if (todos.length > 0) lines.push(`还没收尾：${todos.join(' · ')}`)
  if (projects.length > 0) lines.push(`项目：${projects.map((p) => `${p.name} ${p.count}`).join(' · ')}`)

  let text = lines.join('\n')
  if (text.length > maxChars) {
    const room = maxChars - AMBIENT_TAIL_MARK.length - 1
    text = room > 0 ? `${text.slice(0, room)}\n${AMBIENT_TAIL_MARK}` : text.slice(0, maxChars)
  }
  return { text, total, byLevel, recent, projects, rules, todos }
}

/** 从宿主给的 assemble 上下文里取工作区：与会话头同一个口径（header.cwd）。 */
function workspaceOfContext(context) {
  const cwd = context?.agent?.session?.header?.cwd
  if (typeof cwd === 'string' && cwd !== '') return cwd
  const direct = context?.cwd
  return typeof direct === 'string' ? direct : ''
}

/**
 * 造一个可注册的 context 声明。宿主拿 `text(context)` 同步取值：
 * 有库就返回现状，没库 / 关掉 / 读失败就返回空串（空段由宿主丢掉，不留一行噪声）。
 *
 * @param {{ enabled?: boolean|string|Function, maxChars?: number|Function, ttlMs?: number, dirOf?: () => string|undefined,
 *           meow?: typeof Meow, existsSync?: (p: string) => boolean, now?: () => number, log?: (msg: string) => void }} [opts]
 */
export function createAmbient(opts = {}) {
  const meow = opts.meow ?? Meow
  const exists = typeof opts.existsSync === 'function' ? opts.existsSync : existsSync
  const clock = typeof opts.now === 'function' ? opts.now : () => Date.now()
  // 开关与上限都允许是函数：设置页改完，下一轮就按新值走（不必重挂插件）。
  const enabledNow = () => liveFlag(opts.enabled, true)
  const maxNow = () => liveNum(opts.maxChars, AMBIENT_MAX_CHARS)
  const ttlMs = Number.isFinite(opts.ttlMs) ? Math.max(0, Math.floor(opts.ttlMs)) : AMBIENT_TTL_MS
  const log = typeof opts.log === 'function' ? opts.log : () => {}
  /** workspace -> { at, text } */
  const cache = new Map()
  let complained = false

  const text = (context) => {
    const maxChars = maxNow()
    if (!enabledNow() || maxChars <= 0) return ''
    try {
      const workspace = workspaceOfContext(context)
      if (workspace === '') return ''
      const dir = typeof opts.dirOf === 'function' ? opts.dirOf() : undefined
      const key = `${workspace}\u0000${maxChars}`
      const now = clock()
      const hit = cache.get(key)
      if (hit !== undefined && now - hit.at < ttlMs) return hit.text
      // 先判库在不在：绝不为了一句提示新建空库（chain.js:15 同一条规矩）。
      const file = typeof meow.memoryDbPath === 'function' ? meow.memoryDbPath(workspace, dir) : ''
      if (file === '' || !exists(file)) {
        remember(key, now, '')
        return ''
      }
      const built = buildAmbient(meow.getDb(workspace, dir), { maxChars, now })
      remember(key, now, built.text)
      return built.text
    } catch (err) {
      if (!complained) {
        complained = true
        log(`[macro-memory] 现状快照读不出来（不影响记忆本身）：${err instanceof Error ? err.message : String(err)}`)
      }
      return ''
    }
  }

  function remember(key, at, value) {
    cache.set(key, { at, text: value })
    if (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next()
      if (!oldest.done) cache.delete(oldest.value)
    }
  }

  return {
    decl: { name: AMBIENT_NAME, order: AMBIENT_ORDER, text },
    /** 写完记忆想让下一轮立刻看到，就清一下缓存。 */
    clear() {
      cache.clear()
    },
    get size() {
      return cache.size
    },
    get enabled() {
      return enabledNow()
    },
  }
}
