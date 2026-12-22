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
import { createHash } from 'node:crypto'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { LEVELS } from './shared.js'
import { hiddenHit } from './visibility.js'
import { readExpiries } from './expiry.js'
import { splitProjectNames } from './projects.js'
import { charCount } from './clip.js'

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
  // [local-patch 2026-12-20 P708] “字”按码点计；先看码元数会把 emoji 误判为超长并凭空加省略号。
  const chars = Array.from(t)
  if (chars.length <= max) return t
  let head = chars.slice(0, Math.max(0, max - 1)).join('')
  // 截断点落在标点上会留下「…（2026-…」这种半截括号：先把尾巴的标点削干净再补省略号。
  head = head.replace(/[（(「【、,，·\-—:：]+$/, '')
  return `${head}…`
}

/**
 * [local-patch 2026-12-13 P65] 按码点切：`slice` 数的是 UTF-16 码元，切点落在代理对中间
 * 就会把 emoji 劈成半个字符（注入文本里出现 U+FFFD）。这里先摊成码点再拼回去。
 */
export function cutByCodePoint(text, n) {
  const s = String(text ?? '')
  const chars = Array.from(s)
  const cap = Math.max(0, Math.floor(Number(n) || 0))
  return chars.length <= cap ? s : chars.slice(0, cap).join('')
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

function ambientRows(db, level) {
  if (LEVELS.includes(level) && typeof db.p === 'function') {
    const cols = ['id', 'created_at', 'updated_at']
    if (level === 'rules') cols.push('importance', 'title')
    else if (level === 'project') cols.push('importance', 'project', 'subcategory', 'title')
    try {
      const got = db.p(`SELECT ${cols.join(', ')} FROM ${level} WHERE status = 'active'`).all()
      if (Array.isArray(got)) return got
    } catch {
      // 真实库没有这张表或测试替身缺列：回落 db.list，行为与旧版一致。
    }
  }
  try {
    const list = db.list(level, { status: 'active' }) ?? []
    return Array.isArray(list) ? list : []
  } catch {
    return []
  }
}

function fillTitlelessContent(db, rows) {
  if (typeof db.p !== 'function') return
  const byLevel = new Map()
  for (const { level, row } of rows) {
    if (level !== 'rules' && level !== 'project') continue
    if (row?.title !== null && row?.title !== undefined && row?.title !== '') continue
    if (row?.content !== undefined) continue
    const id = String(row?.id ?? '')
    if (id === '') continue
    const bucket = byLevel.get(level) ?? []
    bucket.push(id)
    byLevel.set(level, bucket)
  }
  for (const [level, ids] of byLevel) {
    const found = new Map()
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500)
      try {
        const got = db.p(`SELECT id, content FROM ${level} WHERE id IN (${chunk.map(() => '?').join(', ')})`).all(...chunk)
        for (const one of got ?? []) found.set(String(one.id), one.content)
      } catch {
        // 读不到正文就按空串处理，和旧版缺 content 的行一致。
      }
    }
    for (const item of rows) {
      if (item.level !== level) continue
      const id = String(item.row?.id ?? '')
      if (found.has(id)) item.row = { ...item.row, content: found.get(id) }
    }
  }
}

/**
 * 纯函数：拿一个「像 meow db」的东西算出一段现状；有 `p()` 时走元数据查询，只有
 * `list(level, {status})` 时仍按旧路回退。探针直接对着它写判据，不必起宿主。
 *
 * @param {{ list: Function, p?: Function }} db 库
 * @param {{ maxChars?: number, now?: number, levels?: string[], hidden?: Set<string>|string[], workspace?: string, dir?: string }} [opts]
 * @returns {{ text: string, total: number, byLevel: Record<string, number>, recent: number, projects: Array<{name: string, count: number}>, rules: string[], todos: string[] }}
 */
export function buildAmbient(db, opts = {}) {
  // 同一把尺子：函数 / 数字 / 非法值 / 负数 / 超过硬上沿，全走 liveNum。
  const maxChars = liveNum(opts.maxChars, AMBIENT_MAX_CHARS)
  const caps = listCaps(maxChars)
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const levels = Array.isArray(opts.levels) && opts.levels.length > 0 ? opts.levels : LEVELS
  // [local-patch 2026-12-13 P14] 现状串每轮都进上下文：别的 agent 标了 private 的条目不能在这里露标题，也不能算进条数。
  const hiddenIds = opts.hidden instanceof Set ? opts.hidden : new Set(Array.isArray(opts.hidden) ? opts.hidden.map(String) : [])
  const empty = { text: '', total: 0, byLevel: {}, recent: 0, projects: [], rules: [], todos: [] }
  if (maxChars <= 0 || db === null || typeof db !== 'object' || typeof db.list !== 'function') return empty

  const byLevel = {}
  const rows = []
  for (const level of levels) {
    let list = ambientRows(db, level)
    // [local-patch 2026-12-13 P51] 隐藏账里可能是 8 位短 id（回执印的就是短 id）：只按全 id 判等于没挡住，
    // 与 chain.js / 主题页 / 项目画像统一走 visibility.js 的 hiddenHit。
    const visible = hiddenIds.size > 0 ? list.filter((row) => !hiddenHit(hiddenIds, row?.id)) : list
    if (visible.length > 0) byLevel[level] = visible.length
    for (const row of visible) rows.push({ level, row })
  }
  fillTitlelessContent(db, rows)
  const total = rows.length
  if (total === 0) return empty

  const recent = rows.filter(({ row }) => now - stampOf(row) <= RECENT_WINDOW).length

  // 「你的规矩」：rules 层按重要度、再按新旧排。只列提示行（标题优先，没标题才用正文开头）。
  // 用的是上面那一趟已经读出来的行，不再多查一次库。
  // [local-patch 2026-12-15 P304] 按条数上限截断后要说明余量，别让「只列前几条」看起来像全部。
  const ruleAll = rows
    .filter(({ level }) => level === 'rules')
    .map(({ row }) => row)
    .slice()
    .sort((a, b) => (Number(b?.importance ?? 0) - Number(a?.importance ?? 0)) || (stampOf(b) - stampOf(a)))
    .map((row) => clip(row?.title || row?.content || '', AMBIENT_RULE_CHARS))
    .filter((line) => line.length > 0)
  const rules = ruleAll.slice(0, caps.rules)
  const ruleHidden = ruleAll.length - rules.length

  // 项目：project 层每条就是一组，按条数排；多项目条目按逗号拆开、每个项目名各算一次。
  const counts = new Map()
  for (const { level, row } of rows) {
    if (level !== 'project') continue
    // [local-patch 2026-12-15 P295] 与检索/项目索引同口径：按英文逗号拆开，同一行里同名只算一次。
    // [local-patch 2026-12-16 P338] 全局标记（含 promptLang 自定义）不是项目名，不列进项目分布。
    for (const name of new Set(splitProjectNames(row?.project).filter((one) => !Meow.isGlobalProject(one)))) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }
  const allProjects = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
  const projects = allProjects.slice(0, caps.projects)
  const projectHidden = allProjects.length - projects.length

  // 「还没收尾」：project 层里 subcategory=todo 且还在用的条——这是主人自己写下的待办，
  // 每轮摊一条在眼前，比让模型去猜「他刚才说的那件事做完了没」靠谱。
  const todoRows = rows
    .filter(({ level, row }) => level === 'project' && String(row?.subcategory ?? '') === 'todo')
    .filter(({ row }) => now - stampOf(row) <= AMBIENT_TODO_FRESH_DAYS * 864e5)
    .slice()
    .sort((a, b) => (Number(b.row?.importance ?? 0) - Number(a.row?.importance ?? 0)) || (stampOf(b.row) - stampOf(a.row)))
  // [local-patch 2026-12-13 P81] 到期日过了的待办不再摊进「还没收尾」：它昨天就过期了，
  // 每轮还摆在眼前，模型只会去追一件早该作废的事（与检索降权、read 的「已过期」同口径）。
  const todoExpiries = String(opts.workspace ?? '') === ''
    ? new Map()
    : readExpiries({ workspace: String(opts.workspace), dir: String(opts.dir || '.dsh-meow'), ids: todoRows.map(({ row }) => row?.id) })
  const todoExpired = ({ row }) => {
    const at = Number(todoExpiries.get(String(row?.id ?? ''))?.at ?? 0)
    return at > 0 && at <= now
  }
  const expiredTodos = todoRows.filter(todoExpired).length
  const todoAll = todoRows
    .filter((one) => !todoExpired(one))
    .map(({ row }) => {
      const title = clip(row?.title || row?.content || '', AMBIENT_TODO_CHARS)
      if (title === '') return ''
      const age = agoText(stampOf(row), now)
      return age === '' ? title : `${title}（${age}）`
    })
    .filter((line) => line.length > 0)
  const todos = todoAll.slice(0, caps.todos)
  const todoHidden = todoAll.length - todos.length
  const todoNotes = []
  if (todoHidden > 0) todoNotes.push(`${todoHidden} 条未列`)
  if (expiredTodos > 0) todoNotes.push(`${expiredTodos} 条已过期，不再列`)
  const todoMore = todoNotes.length > 0 ? `（另有 ${todoNotes.join('；')}）` : ''

  const parts = Object.entries(byLevel).map(([level, n]) => `${level} ${n}`)
  const lines = [`【宏记忆 · 现状】共 ${total} 条在用（${parts.join(' · ')}）${recent > 0 ? `；近 7 天更新 ${recent} 条` : ''}。`]
  const ruleMore = ruleHidden > 0 ? `（共 ${ruleAll.length} 条，另 ${ruleHidden} 条未列）` : ''
  const projectMore = projectHidden > 0 ? `（共 ${allProjects.length} 个项目，另 ${projectHidden} 个未列）` : ''
  if (rules.length > 0) lines.push(`你的规矩：${rules.map((r, i) => `${'①②③④⑤'[i] ?? `${i + 1}.`}${r}`).join(' ')}${ruleMore}`)
  if (todos.length > 0 || expiredTodos > 0) {
    lines.push(`还没收尾：${todos.length > 0 ? todos.join(' · ') : '0 条'}${todoMore}`)
  }
  if (projects.length > 0) lines.push(`项目：${projects.map((p) => `${p.name} ${p.count}`).join(' · ')}${projectMore}`)

  let text = lines.join('\n')
  // [local-patch 2026-12-20 P708] 预算按码点比较；切函数按码点算，门槛也必须同一把尺。
  if (charCount(text) > maxChars) {
    const room = maxChars - charCount(AMBIENT_TAIL_MARK) - 1
    text = room > 0 ? `${cutByCodePoint(text, room)}\n${AMBIENT_TAIL_MARK}` : cutByCodePoint(text, maxChars)
  }
  return { text, total, byLevel, recent, projects, rules, todos, expiredTodos }
}

/** Versioned compact resident state: schema changes must bump this prefix. */
export const RESIDENT_VERSION = 'v1'

/**
 * Build the small, stable state that is worth carrying every turn:
 * active rules (identity / preferences / red lines) and open, unexpired todos.
 *
 * This is deliberately narrower than buildAmbient (kept for diagnostics and
 * backward compatibility): historical counts, "updated in last 7 days", project
 * distribution and relative ages are not resident instructions. They either
 * change on unrelated writes or age without any user edit, causing the host's
 * runtime-context snapshot to churn. All of that stays available on demand.
 *
 * Deterministic ordering and a displayed-content hash make an unchanged state
 * byte-identical across turns. The version describes this returned view; it is
 * not a promise that the host will send only a delta (runtime-context replaces
 * the whole snapshot when any provider changes).
 */
export function buildResident(db, opts = {}) {
  const maxChars = liveNum(opts.maxChars, AMBIENT_MAX_CHARS)
  const caps = listCaps(maxChars)
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const hiddenIds = opts.hidden instanceof Set ? opts.hidden : new Set(Array.isArray(opts.hidden) ? opts.hidden.map(String) : [])
  const empty = { text: '', version: '', rules: [], todos: [], ruleTotal: 0, todoTotal: 0, expiredTodos: 0 }
  if (maxChars <= 0 || db === null || typeof db !== 'object' || typeof db.list !== 'function') return empty

  const rows = []
  for (const level of ['rules', 'project']) {
    const list = ambientRows(db, level)
    const visible = hiddenIds.size > 0 ? list.filter((row) => !hiddenHit(hiddenIds, row?.id)) : list
    for (const row of visible) rows.push({ level, row })
  }
  fillTitlelessContent(db, rows)

  const idOf = (row) => String(row?.id ?? '')
  const byPriority = (a, b) => (Number(b.row?.importance ?? 0) - Number(a.row?.importance ?? 0)) ||
    (stampOf(b.row) - stampOf(a.row)) || idOf(a.row).localeCompare(idOf(b.row), 'en')

  // Sort rows first, then map titles, so both selection and priority are stable.
  const ruleRows = rows.filter(({ level }) => level === 'rules').slice().sort(byPriority)
  const ruleTitles = ruleRows.map(({ row }) => clip(row?.title || row?.content || '', AMBIENT_RULE_CHARS)).filter(Boolean)
  const rules = ruleTitles.slice(0, caps.rules)
  const ruleHidden = ruleTitles.length - rules.length

  const todoRows = rows
    .filter(({ level, row }) => level === 'project' && String(row?.subcategory ?? '') === 'todo')
    .slice()
    .sort(byPriority)
  const todoExpiries = String(opts.workspace ?? '') === ''
    ? new Map()
    : readExpiries({ workspace: String(opts.workspace), dir: String(opts.dir || '.dsh-meow'), ids: todoRows.map(({ row }) => row?.id) })
  const todoTitles = []
  let expiredTodos = 0
  for (const { row } of todoRows) {
    const at = Number(todoExpiries.get(idOf(row))?.at ?? 0)
    if (at > 0 && at <= now) {
      expiredTodos++
      continue
    }
    // Keep the project name on an open todo: it is stable, tells the model
    // where the work belongs, and lets operator/agent visibility views show
    // which projects actually have unfinished work.
    const project = String(row?.project ?? '').trim()
    const title = clip(`${project ? `[${project}] ` : ''}${row?.title || row?.content || ''}`, AMBIENT_TODO_CHARS)
    if (title.length > 0) todoTitles.push(title)
  }
  const todos = todoTitles.slice(0, caps.todos)
  const todoHidden = todoTitles.length - todos.length
  const ruleMore = ruleHidden > 0 ? `（共 ${ruleTitles.length} 条，另 ${ruleHidden} 条未列）` : ''
  const todoOmitted = []
  if (todoHidden > 0) todoOmitted.push(`另有 ${todoHidden} 条未列`)
  if (expiredTodos > 0) todoOmitted.push(`另有 ${expiredTodos} 条已过期`)
  const todoMore = todoOmitted.length > 0 ? `（${todoOmitted.join('，')}）` : ''

  const lines = []
  if (rules.length > 0) lines.push(`你的规矩：${rules.map((r, i) => `${'①②③④⑤'[i] ?? `${i + 1}.`}${r}`).join(' ')}${ruleMore}`)
  if (todos.length > 0) lines.push(`还没收尾：${todos.join(' · ')}${todoMore}`)
  if (lines.length === 0) return empty

  const header = (hash) => `〔常驻 ${RESIDENT_VERSION}#${hash}〕\n`
  const placeholder = '00000000'
  const roomForBody = maxChars - charCount(header(placeholder))
  const body = lines.join('\n')
  let shown = body
  if (roomForBody <= 0) shown = ''
  else if (charCount(shown) > roomForBody) {
    const room = roomForBody - charCount(AMBIENT_TAIL_MARK) - 1
    shown = room > 0 ? `${cutByCodePoint(shown, room)}\n${AMBIENT_TAIL_MARK}` : cutByCodePoint(shown, roomForBody)
  }
  // Extremely small configured budgets cannot carry both a version and content.
  if (shown === '') return { ...empty, text: cutByCodePoint(body, maxChars), rules, todos, ruleTotal: ruleTitles.length, todoTotal: todoTitles.length, expiredTodos }
  const hash = createHash('sha256').update(shown).digest('hex').slice(0, 8)
  const version = `${RESIDENT_VERSION}#${hash}`
  return { text: `${header(hash)}${shown}`, version, rules, todos, ruleTotal: ruleTitles.length, todoTotal: todoTitles.length, expiredTodos }
}

/** 从宿主给的 assemble 上下文里取工作区：与会话头同一个口径（header.cwd）。 */
function workspaceOfContext(context) {
  const cwd = context?.agent?.session?.header?.cwd
  if (typeof cwd === 'string' && cwd !== '') return cwd
  const direct = context?.cwd
  return typeof direct === 'string' ? direct : ''
}


const EMPTY_HIDDEN = new Set()

/** hiddenOf 可能抛、可能给 null：拿不到就按「没有隐藏」放行（可见性只做减法，不能让现状串整段消失）。 */
function hiddenSet(hiddenOf, context) {
  if (hiddenOf === null) return EMPTY_HIDDEN
  try {
    const got = hiddenOf(context)
    if (got instanceof Set) return got
    if (Array.isArray(got)) return new Set(got.map(String))
  } catch {
    /* 读不到归属账就放行，和 visibility.js 的降级口径一致 */
  }
  return EMPTY_HIDDEN
}

function hiddenSig(ids) {
  if (ids.size === 0) return '0'
  // [local-patch 2026-12-19 P618] 指纹相等会让不同可见性的人共用私密快照；长度与边界由 JSON 编码保留。
  const sorted = [...new Set([...ids].map(String))].sort()
  const digest = createHash('sha256').update(JSON.stringify(sorted)).digest('hex')
  return `${sorted.length}:${digest}`
}

/**
 * 造一个可注册的 context 声明。宿主拿 `text(context)` 同步取值：
 * 有库就返回现状，没库 / 关掉 / 读失败就返回空串（空段由宿主丢掉，不留一行噪声）。
 *
 * @param {{ enabled?: boolean|string|Function, maxChars?: number|Function, ttlMs?: number, dirOf?: () => string|undefin
 *           meow?: typeof Meow, existsSync?: (p: string) => boolean, now?: () => number, log?: (msg: string) => void,
 *           hiddenOf?: (context: unknown) => Set<string>|string[]|null }} [opts]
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
  const hiddenOf = typeof opts.hiddenOf === 'function' ? opts.hiddenOf : null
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
      // [local-patch 2026-12-13 P14] 隐藏账随 agent 变：缓存键要把指纹算进去，否则换人/改可见性后 20 秒内还念旧标题。
      const hiddenIds = hiddenSet(hiddenOf, context)
      // [local-patch 2026-12-13 P152 · issue #2 B1] 同一个工作区可以配不同的 projectDir：
      // 键里不带 dir 时，先问的那个目录的结果会在 ttl 内冒充另一个目录的注入。
      const key = `${workspace}\u0000${dir ?? ''}\u0000${maxChars}\u0000${hiddenSig(hiddenIds)}`
      const now = clock()
      const hit = cache.get(key)
      if (hit !== undefined && now - hit.at < ttlMs) return hit.text
      // 先判库在不在：绝不为了一句提示新建空库（chain.js:15 同一条规矩）。
      const file = typeof meow.memoryDbPath === 'function' ? meow.memoryDbPath(workspace, dir) : ''
      if (file === '' || !exists(file)) {
        remember(key, now, '')
        return ''
      }
      // [local-patch 2026-12-16 P390] 到期表读取依赖 workspace/dir：不传的话 P81 的过期待办过滤
      // 只在直调 buildAmbient 的探针里成立，生产注入路径永远读不到 expiry。
      const built = buildResident(meow.getDb(workspace, dir), { maxChars, now, hidden: hiddenIds, workspace, dir })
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
