/**
 * [macro-memory 0.49.0 · W6 F9] 新鲜度过期：只提醒、只压后，永不删除。
 *
 * 为什么单独一层：
 *  - vendor 的七层表是「记忆本身」，到期是**宏层对这条记忆的解读**。给 vendor 加列意味着
 *    每次升级都迁移；旁表坏了整表删掉重来，记忆还在（与 memory_slots / memory_revisions 同路数）。
 *  - 解析只用规则、不调模型。认不出就闭嘴，绝不把普通历史日期当到期日。
 *
 * 三条纪律：
 *  1. 显式 `expires_hint` 优先；没有显式值才从正文推断。
 *  2. 推断只认「截止语义」或「相对日期 + 要做的事」；`0.48.0 在 2026-12-05 发布` 这类
 *     历史陈述不许变成到期提醒。
 *  3. 到期不删除、不改 status：读侧给一行提醒，检索榜把过期条往后压，内容仍在。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'

const TABLE = 'memory_expiry'
const DAY = 86400000

/** 独立开关：默认开；关掉后不读旁表、不写旁表，回执逐字退回 0.48。 */
export function expiryOn(config) {
  return config?.expiry !== false
}

const DDL = `CREATE TABLE IF NOT EXISTS ${TABLE} (
  memory_id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  hint TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'explicit',
  saved_at INTEGER NOT NULL
)`

const CN_WEEKDAY = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 }
const EN_WEEKDAY = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
}

/** 截止语义：这些词出现时才允许从正文里找日期。 */
const DEADLINE_CUE =
  /(?:截止|到期|deadline|due\b|expires?\b|valid\s+until|最后期限|最晚|之前|以前|前完成|前交付|前上线|前提交|前搞定|前处理|前回复|前确认|前交|by\b)/i
/** 相对日期只有跟着「要做的事」才像到期；「今天天气很好」不算。 */
const ACTION_CUE =
  /(?:要|需要?|得|准备|完成|交付|上线|发布|提交|开会|做|处理|回复|确认|检查|复盘|面试|约|交|发|搞定|收尾|验收)/i
/** 相对日期本身：只用于「相对日期 + 动作」的第二道闸门。 */
const RELATIVE_CUE =
  /(?:今天|今日|今晚|明天|明日|后天|大后天|周末|本周|这周|下周|月底|月末|下月底|年底|年末|today|tonight|tomorrow|this\s+week|next\s+week|end\s+of\s+(?:the\s+)?(?:month|year)|\d+\s*(?:天|周|星期|礼拜|个月|月)(?:后|内|之后|以内))/i

function norm(raw) {
  return String(raw ?? '')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

function baseOf(base) {
  const n = base instanceof Date ? base.getTime() : Number(base)
  return Number.isFinite(n) ? n : Date.now()
}

function startOfDay(ts) {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

function endOfDay(ts) {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime()
}

function dayEnd(y, m, d) {
  const probe = new Date(y, m - 1, d)
  if (probe.getFullYear() !== y || probe.getMonth() !== m - 1 || probe.getDate() !== d) return null
  return new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
}

function addDaysEnd(ts, n) {
  return endOfDay(startOfDay(ts) + n * DAY)
}

function addMonthsEnd(ts, n) {
  const d = new Date(ts)
  const first = new Date(d.getFullYear(), d.getMonth() + n, 1)
  const last = new Date(first.getFullYear(), first.getMonth() + 1, 0)
  return dayEnd(last.getFullYear(), last.getMonth() + 1, last.getDate())
}

function startOfWeek(ts) {
  const d = new Date(ts)
  const dow = (d.getDay() + 6) % 7 // 0 = Monday
  return startOfDay(ts) - dow * DAY
}

function weekEnd(ts, weeks = 0, weekday = 0) {
  const monday = startOfWeek(ts) + weeks * 7 * DAY
  const day = weekday === 0 ? monday + 6 * DAY : monday + (weekday - 1) * DAY
  return endOfDay(day)
}

function cnMonthDay(text, base) {
  const m = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/)
  if (!m) return null
  const month = Number(m[1])
  const date = Number(m[2])
  let year = new Date(base).getFullYear()
  let at = dayEnd(year, month, date)
  if (at === null) return null
  // 只写月日、且已经过去一个月以上：多半指下一年（12 月写「1 月 5 日」）。
  if (at < startOfDay(base) - 30 * DAY) {
    year += 1
    at = dayEnd(year, month, date)
  }
  return at
}

function isoDate(text) {
  const m = text.match(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/)
  if (!m) return null
  return dayEnd(Number(m[1]), Number(m[2]), Number(m[3]))
}

function isoDateTime(text) {
  const m = text.match(/(\d{4})\s*[-/]\s*(\d{1,2})\s*[-/]\s*(\d{1,2})[T\s]+(\d{1,2}):(\d{2})/)
  if (!m) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), 0, 0).getTime()
  return Number.isFinite(at) ? at : null
}

/**
 * 解析一段「到期提示」。显式参数和正文共用一套；解析不出来返回 null，不猜。
 * 返回本地时区的当天 23:59:59.999（带具体钟点的 ISO 除外）。
 */
export function parseExpiryHint(hint, base = Date.now()) {
  const text = norm(hint)
  if (text === '') return null
  const at = baseOf(base)

  const exact = isoDateTime(text)
  if (exact !== null) return exact

  const date = isoDate(text)
  if (date !== null) return date

  if (/^(?:今天|今日|今晚)/.test(text) || /^(?:today|tonight)\b/i.test(text)) return endOfDay(at)
  if (/^(?:明天|明日)/.test(text) || /^tomorrow\b/i.test(text)) return addDaysEnd(at, 1)
  if (/^后天/.test(text)) return addDaysEnd(at, 2)
  if (/^大后天/.test(text)) return addDaysEnd(at, 3)

  let m = text.match(/(\d+)\s*天\s*(?:后|内|之后|以内)/i)
  if (m) return addDaysEnd(at, Number(m[1]))
  m = text.match(/(\d+)\s*(?:周|星期|礼拜)\s*(?:后|内|之后|以内)/i)
  if (m) return addDaysEnd(at, Number(m[1]) * 7)
  m = text.match(/(\d+)\s*个?\s*月\s*(?:后|内|之后|以内)/i)
  if (m) return addMonthsEnd(at, Number(m[1]))
  m = text.match(/in\s+(\d+)\s+days?/i)
  if (m) return addDaysEnd(at, Number(m[1]))
  m = text.match(/in\s+(\d+)\s+weeks?/i)
  if (m) return addDaysEnd(at, Number(m[1]) * 7)
  m = text.match(/in\s+(\d+)\s+months?/i)
  if (m) return addMonthsEnd(at, Number(m[1]))

  m = text.match(/(?:本|这|下)(?:周|星期|礼拜)\s*([一二三四五六日天])?/)
  if (m) {
    const next = /^下/.test(m[0])
    const weekday = m[1] ? CN_WEEKDAY[m[1]] : 0
    return weekEnd(at, next ? 1 : 0, weekday)
  }
  if (/(?:周末|本周|这周)/i.test(text)) return weekEnd(at, 0, 0)
  if (/下周/i.test(text)) return weekEnd(at, 1, 0)

  if (/下个?月(?:底|末)/i.test(text)) return addMonthsEnd(at, 1)
  if (/(?:本月|这个月)?(?:底|末)/i.test(text)) return addMonthsEnd(at, 0)
  if (/下个?年(?:底|末)?/i.test(text)) {
    const y = new Date(at).getFullYear() + 1
    return dayEnd(y, 12, 31)
  }
  if (/(?:今年|本年|年底|年末)/i.test(text)) return dayEnd(new Date(at).getFullYear(), 12, 31)

  m = text.match(/end\s+of\s+(?:the\s+)?month/i)
  if (m) return addMonthsEnd(at, 0)
  m = text.match(/end\s+of\s+(?:the\s+)?year/i)
  if (m) return dayEnd(new Date(at).getFullYear(), 12, 31)
  m = text.match(/(?:this|next)\s+week/i)
  if (m) return weekEnd(at, /^next/i.test(m[0]) ? 1 : 0, 0)
  m = text.match(/(?:this|next)\s+(sunday|monday|tuesday|wednesday|thursday|friday|saturday)/i)
  if (m) return weekEnd(at, /^next/i.test(m[0]) ? 1 : 0, EN_WEEKDAY[m[1].toLowerCase()] ?? 0)

  const cn = cnMonthDay(text, at)
  if (cn !== null) return cn
  return null
}

/** 只从正文推断；没有明确截止语义就返回 null。 */
export function inferExpiry(content, base = Date.now()) {
  const text = norm(content)
  if (text === '') return null
  const at = baseOf(base)
  if (DEADLINE_CUE.test(text)) {
    const said = parseExpiryHint(text, at)
    if (said !== null) return said
  }
  if (RELATIVE_CUE.test(text) && ACTION_CUE.test(text)) {
    const said = parseExpiryHint(text, at)
    if (said !== null) return said
  }
  return null
}

/**
 * 写入端统一入口：显式提示优先；没有显式提示才推断。
 * `clear` 表示调用方明确要清除到期时间（`expires_hint:"none"`）。
 */
export function expiryOf(content, explicit = '', base = Date.now()) {
  const hint = norm(explicit)
  if (hint !== '') {
    if (/^(?:never|none|不到期|永不到期|清除|删掉|无)$/i.test(hint)) return { clear: true, at: null, source: 'clear', hint }
    const at = parseExpiryHint(hint, base)
    return at === null ? null : { at, source: 'explicit', hint }
  }
  const at = inferExpiry(content, base)
  return at === null ? null : { at, source: 'inferred', hint: '' }
}

export function expiryStateOf(at, now = Date.now()) {
  const n = Number(at)
  const t = baseOf(now)
  if (!Number.isFinite(n)) return null
  const expired = n < t
  const diff = Math.abs(t - n)
  return {
    at: n,
    expired,
    days: Math.floor(diff / DAY),
    today: startOfDay(n) === startOfDay(t),
  }
}

export function expiryDateOf(at) {
  return fmtDate(at)
}

function fmtDate(at) {
  const d = new Date(Number(at))
  if (!Number.isFinite(d.getTime())) return ''
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** 读侧一行：到期/过期只说事实，并明说「未删除」。 */
export function expiryNote(at, now = Date.now()) {
  const st = expiryStateOf(at, now)
  if (st === null) return ''
  const date = fmtDate(st.at)
  if (!st.expired) {
    if (st.today) return `⏳ 这条今天（${date}）到期，仅提醒。`
    return `⏳ 这条写着 ${date} 到期（还有 ${st.days} 天，仅提醒）。`
  }
  if (st.today) return `⏳ 这条今天（${date}）已过期，仅提醒，未删除。`
  return `⏳ 这条写着 ${date} 到期（已过期 ${st.days} 天，仅提醒，未删除）。`
}

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function hasDb(workspace, dir) {
  return typeof workspace === 'string' && workspace !== '' && existsSync(dbFile(workspace, dir))
}

function readyDb(workspace, dir) {
  const db = Meow.getDb(workspace, dir)
  db.p(DDL).run()
  return db
}

/** 写入/替换一条到期时间。失败静默：提醒是装饰，不能把主写入带走。 */
export function saveExpiry({ workspace = '', dir = '.dsh-meow', id = '', at = 0, hint = '', source = 'explicit', now = Date.now() } = {}) {
  const want = String(id ?? '').trim()
  const when = Number(at)
  if (want === '' || !Number.isFinite(when) || when <= 0) return false
  try {
    const db = readyDb(workspace, dir)
    db.p(
      `INSERT INTO ${TABLE} (memory_id, expires_at, hint, source, saved_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(memory_id) DO UPDATE SET expires_at=excluded.expires_at, hint=excluded.hint,
         source=excluded.source, saved_at=excluded.saved_at`,
    ).run(want, when, norm(hint), String(source ?? 'explicit'), Number(now) || Date.now())
    return true
  } catch {
    return false
  }
}

export function clearExpiry({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return false
  try {
    const db = readyDb(workspace, dir)
    return Number(db.p(`DELETE FROM ${TABLE} WHERE memory_id = ?`).run(want)?.changes ?? 0) > 0
  } catch {
    return false
  }
}

/**
 * 按 id 读一条。短 id 走前缀，命中多条不猜（`ambiguous`）。
 * 返回 `{ missing, expiry }`；`expiry` 为 null 时看 `missing`。
 */
export function readExpiry({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const out = { missing: '', expiry: null }
  const want = String(id ?? '').trim()
  if (want === '') {
    out.missing = 'bad-arg'
    return out
  }
  if (!hasDb(workspace, dir)) {
    out.missing = 'no-db'
    return out
  }
  try {
    const db = readyDb(workspace, dir)
    const exact = db.p(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE memory_id = ?`).get(want)
    let row = exact ?? null
    if (row === null) {
      const list = db.p(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE memory_id LIKE ?`).all(`${want}%`)
      if (list.length > 1) {
        out.missing = 'ambiguous'
        return out
      }
      row = list[0] ?? null
    }
    if (row === null) {
      out.missing = 'not-found'
      return out
    }
    out.expiry = {
      id: String(row.memory_id ?? ''),
      at: Number(row.expires_at ?? 0),
      hint: String(row.hint ?? ''),
      source: String(row.source ?? ''),
      saved_at: Number(row.saved_at ?? 0),
    }
    return out
  } catch (e) {
    out.missing = `read-failed: ${e instanceof Error ? e.message : String(e)}`
    return out
  }
}

/** 批量读：检索回执只认完整 id；没有行就不进 Map。 */
export function readExpiries({ workspace = '', dir = '.dsh-meow', ids = [] } = {}) {
  const map = new Map()
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((one) => String(one ?? '').trim()).filter((one) => one !== ''))]
  if (list.length === 0 || !hasDb(workspace, dir)) return map
  try {
    const db = readyDb(workspace, dir)
    const marks = list.map(() => '?').join(', ')
    const rows = db.p(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE memory_id IN (${marks})`).all(...list)
    for (const row of Array.isArray(rows) ? rows : []) {
      map.set(String(row.memory_id ?? ''), {
        id: String(row.memory_id ?? ''),
        at: Number(row.expires_at ?? 0),
        hint: String(row.hint ?? ''),
        source: String(row.source ?? ''),
        saved_at: Number(row.saved_at ?? 0),
      })
    }
  } catch {
    return map
  }
  return map
}

/** 读侧：没有这一行（旧条 / 没认出来）就返回空串。 */
export function expiryNoteFor({ workspace = '', dir = '.dsh-meow', id = '', now = Date.now() } = {}) {
  const got = readExpiry({ workspace, dir, id })
  return got.expiry === null ? '' : expiryNote(got.expiry.at, now)
}

/**
 * 写后：落旁表并给一句回执。显式提示认不出来时明说，不静默吞掉调用方的意图。
 */
export function expiryAfterWrite({ workspace = '', dir = '.dsh-meow', id = '', content = '', explicit = '', at = Date.now() } = {}) {
  const hint = norm(explicit)
  const got = expiryOf(content, hint, at)
  if (got === null) {
    if (hint !== '') return `⚠️ expires_hint 没认出日期（收到「${hint}」）：这条照常写入了，但没有记到期时间。`
    // 正文里已经没有日期了：旁表里那行必须一起清掉，否则之后读这条还在念「已过期」
    const had = readExpiry({ workspace, dir, id })
    if (had.expiry !== null) {
      clearExpiry({ workspace, dir, id })
      return '⏳ 正文里已经没有截止日期，顺手清掉了旧的到期提醒。'
    }
    return ''
  }
  if (got.clear) {
    clearExpiry({ workspace, dir, id })
    return '⏳ 已清除这条的到期提醒。'
  }
  if (!saveExpiry({ workspace, dir, id, at: got.at, hint: got.hint || hint, source: got.source, now: at })) return ''
  const how = got.source === 'explicit' ? '按你给的时间' : '从正文认出'
  return `⏳ 记下到期时间：${fmtDate(got.at)}（${how}，只提醒，不删除）。`
}
