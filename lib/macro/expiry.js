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
import { withReadOnly } from './snapshot.js'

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

// [local-patch 2026-12-16 P392] 截止词不再全文裸匹配：必须和日期/相对日期绑在同一截止句式里，
// 这样「到期旁表 + 历史发布日期」不会被当成到期日。
const DATE_TOKEN = String.raw`(?:\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*[日号]?(?:\s+\d{1,2}:\d{2})?|\d{1,2}\s*月\s*\d{1,2}\s*[日号]?)`
const REL_TOKEN = String.raw`(?:大后天|后天|明天|明日|今天|今日|今晚|(?:本|这|下)(?:周|星期|礼拜)(?:[一二三四五六日天])?|周末|本周|这周|下周|(?:本|这|下)?个?月(?:底|末)|下个?年(?:底|末)?|今年|本年|年底|年末|(?:this|next)\s+week|(?:this|next)\s+(?:sunday|monday|tuesday|wednesday|thursday|friday|saturday)|end\s+of\s+(?:the\s+)?(?:month|year)|\d+\s*(?:天|周|星期|礼拜|个?月)\s*(?:后|内|之后|以内)|in\s+\d+\s+(?:days?|weeks?|months?)|today|tonight|tomorrow)`
const LEAD_CUE = String.raw`(?:截至|截止|到期|有效期(?:至|到)?|deadline|due(?:\s+date)?|expires?|valid\s+until|最后期限|最晚|期限|\bby\b)`
const LEAD_LINK = String.raw`\s*(?:日期|时间|日|截止日)?\s*(?:是|为|到|在|至|:|：|is|on|at|by)?\s*`
/** 真正把日期和截止语义绑在一起的三种句式。 */
const DEADLINE_BOUND = [
  new RegExp(`${LEAD_CUE}${LEAD_LINK}(${DATE_TOKEN}|${REL_TOKEN})`, 'i'),
  new RegExp(`(${DATE_TOKEN}|${REL_TOKEN})\\s*(?:之前|以前|前)?\\s*(?:到期(?!旁表|提醒|账|字段|逻辑|语义|机制|状态|记录|日志|表|问题|bug)|截止(?!词|语义|句式|逻辑|记录)|deadline\\b|due\\b|expires?\\b)`, 'i'),
  new RegExp(`(${DATE_TOKEN}|${REL_TOKEN})\\s*(?:之前|以前|前)\\s*(?:要|需要?|得|完成|交付|上线|发布|提交|开会|做|处理|回复|确认|检查|复盘|面试|约|交|发|搞定|收尾|验收)`, 'i'),
]
/** 相对日期只有跟着「要做的事」才像到期；「今天天气很好」不算。 */
// [local-patch 2026-12-20 P681] 中文动作只收常见承诺说法，不含过去式，免得把已完成日记当作到期。
// [local-patch 2026-12-20 P683] 中文任务词会被「发现 / 交通 / 大约」误中，也会把完成时当承诺；只认具体动作，完成态另闸。
const ACTION_CUE = /(?:完成|交付|上线|发布|提交|开会|做(?!梦|主|作|法|客)|处理|回复|确认|检查|复盘|面试|(?<!大)约|交(?!通|流|换|易|友|际|叉|往|涉|替|代|割)|发(?!现|明|生|觉|热|烧|言|挥|呆|芽|楞)|搞定|收尾|验收|准备(?!工作)|(?:要|需要?|得|准备|打算|计划)[^，。；！？\n]{0,12}?(?:写|买|联系|安排|去))/
const CHINESE_DONE_CUE = /(?:已经?|刚(?:刚)?|方才|早已|早就)(?:把[^，。；！？\n]{0,16})?(?:完成|交付|上线|发布|提交|做|处理|回复|确认|检查|复盘|面试|搞定|收尾|验收|准备|写|发|交|约)|(?<![要把快就])(?:完成|交付|上线|发布|提交|做|处理|回复|确认|检查|复盘|面试|搞定|收尾|验收|准备|写|发|交|约)(?:完毕|完成|出去|出来|下来|下去|完|好|成|到|过|出|掉|妥|清|现|去)?了/
// [local-patch 2026-12-20 P688] 「已经写好的报告」是名词定语，不是主句做过的事；先去掉带「的」的完成定语，再看主句是否完成。
const CHINESE_DONE_MODIFIER = /(?:已经?|刚(?:刚)?|方才|早已|早就)(?:完成|交付|上线|发布|提交|做|处理|回复|确认|检查|复盘|面试|搞定|收尾|验收|准备|写|发|交|约)(?:完毕|完成|出去|出来|下来|下去|完|好|成|到|过|出|掉|妥|清|现|去)?的/g
// [local-patch 2026-12-20 P682] 英语的 release/review/meeting 等常是事件名词；只在明确的意愿、义务、
// 情态、进行时、请求，或带宾语的祈使句里认作要做的事。宁可漏记，别把事件复盘变成到期承诺。
const EN_ACTION_BASE = String.raw`(?:submit|finish|complete|deliver|release|deploy|launch|ship|send|reply|respond|confirm|review|check|meet|interview|prepare|present|renew|attend|handle|follow\s+up|wrap\s+up|turn\s+in)`
const EN_ACTION_ING = String.raw`(?:submitting|finishing|completing|delivering|releasing|deploying|launching|shipping|sending|replying|responding|confirming|reviewing|checking|meeting|interviewing|preparing|presenting|renewing|attending|handling|following\s+up|wrapping\s+up|turning\s+in)`
const EN_ACTION_CUE = new RegExp([
  String.raw`\b(?:needs?|plans?|wants?)\s+to\s+${EN_ACTION_BASE}\b`,
  String.raw`\b(?:have|has)\s+to\s+${EN_ACTION_BASE}\b`,
  String.raw`\b(?:going|gonna)\s+(?:to\s+)?${EN_ACTION_BASE}\b`,
  String.raw`\b(?:will|would|shall|should|must|can|could|may|might)\s+${EN_ACTION_BASE}\b`,
  String.raw`\b(?:am|is|are|been|be|being)\s+${EN_ACTION_ING}\b`,
  String.raw`\b(?:please|kindly)\s+${EN_ACTION_BASE}\b`,
  String.raw`^\s*${EN_ACTION_BASE}\s+(?:(?:the|a|an|my|our|your|their|his|her|its|this|that|these|those|it|them|me|us|him|to|with|for|by|on)\b)`,
].join('|'), 'i')
/** 相对日期本身：只用于「相对日期 + 动作」的第二道闸门。 */
// [local-patch 2026-12-20 P681] 与 parseExpiryHint 共用 REL_TOKEN，免得解析认得的星期写法在闸门上被漏掉。
const RELATIVE_CUE = new RegExp(REL_TOKEN, 'i')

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
  const d = new Date(ts)
  // 按本地日历翻页：回拨日的 24 小时可能仍落在同一天。
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 23, 59, 59, 999).getTime()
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
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - dow).getTime()
}

function weekEnd(ts, weeks = 0, weekday = 0) {
  const monday = startOfWeek(ts)
  return addDaysEnd(monday, weeks * 7 + (weekday === 0 ? 6 : weekday - 1))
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
  if (!m) return undefined
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const h = Number(m[4])
  const mi = Number(m[5])
  const at = new Date(y, mo - 1, d, h, mi, 0, 0).getTime()
  if (!Number.isFinite(at)) return null
  const probe = new Date(at)
  if (probe.getFullYear() !== y || probe.getMonth() !== mo - 1 || probe.getDate() !== d || probe.getHours() !== h || probe.getMinutes() !== mi) return null
  return at
}

/**
 * 解析一段「到期提示」。显式参数和正文共用一套；解析不出来返回 null，不猜。
 * 返回本地时区的当天 23:59:59.999（带具体钟点的 ISO 除外）。
 */
function parseExpiryHintRaw(hint, base = Date.now()) {
  const text = norm(hint)
  if (text === '') return null
  const at = baseOf(base)

  const exact = isoDateTime(text)
  if (exact !== undefined) return exact

  const date = isoDate(text)
  if (date !== null) return date

  // [local-patch 2026-12-20 P681] 英文时间副词常放句尾，不能只认句首；用词边界避免吃掉单词内部。
  if (/^(?:今天|今日|今晚)/.test(text) || /\b(?:today|tonight)\b/i.test(text)) return endOfDay(at)
  if (/^(?:明天|明日)/.test(text) || /\btomorrow\b/i.test(text)) return addDaysEnd(at, 1)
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
  // [local-patch 2026-12-20 P678] 月份词不可省，否则「年底/年末」会先被这里的裸「底/末」截成当月月底。
  if (/(?:本|这)?个?月(?:底|末)/i.test(text)) return addMonthsEnd(at, 0)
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

// [local-patch 2026-12-20 P722] 日历运算溢出会得到 NaN；那不是到期日，也不能让写入端把它误判成旁表故障。
export function parseExpiryHint(hint, base = Date.now()) {
  const at = parseExpiryHintRaw(hint, base)
  return Number.isFinite(at) ? at : null
}

/** 只从正文推断；截止词和日期没绑在一起就返回 null。 */
export function inferExpiry(content, base = Date.now()) {
  const text = norm(content)
  if (text === '') return null
  const at = baseOf(base)
  for (const re of DEADLINE_BOUND) {
    const m = text.match(re)
    if (m === null) continue
    const said = parseExpiryHint(m[1] ?? m[0], at)
    if (said !== null) return said
  }
  for (const chunk of text.split(/[\n。！？!?；;]+/)) {
    if (!RELATIVE_CUE.test(chunk)) continue
    const cnAction = ACTION_CUE.test(chunk) && !CHINESE_DONE_CUE.test(chunk.replace(CHINESE_DONE_MODIFIER, ''))
    if (!(cnAction || EN_ACTION_CUE.test(chunk))) continue
    const said = parseExpiryHint(chunk, at)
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

// [local-patch 2026-12-13 P83] 回溯「当时」时，到期账也得按当时算：日期取当天结束，
// 与 vendor 的 as_of 语义一致；认不出来（坏日期）返回 null，交回调用方按现在算。
export function expiryClockOf(asOf) {
  const raw = typeof asOf === 'string' ? asOf.trim() : ''
  if (raw === '') return null
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw)
  if (day) {
    const y = Number(day[1])
    const m = Number(day[2])
    const d = Number(day[3])
    const ms = new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
    const back = new Date(ms)
    if (back.getFullYear() !== y || back.getMonth() !== m - 1 || back.getDate() !== d) return null
    return ms
  }
  const ms = Date.parse(raw)
  return Number.isFinite(ms) ? ms : null
}

// [local-patch 2026-12-20 P724] 到期说明按本地日历日差算；日终到期后到零点虽不足 24 小时，也已是昨天而非 0 天。
function calendarDay(ts) {
  const d = new Date(ts)
  const day = new Date(0)
  day.setUTCHours(0, 0, 0, 0)
  day.setUTCFullYear(d.getFullYear(), d.getMonth(), d.getDate())
  return day.getTime()
}

export function expiryStateOf(at, now = Date.now()) {
  const n = Number(at)
  const t = baseOf(now)
  if (!Number.isFinite(n)) return null
  const expired = n < t
  return {
    at: n,
    expired,
    days: Math.abs(Math.round((calendarDay(t) - calendarDay(n)) / DAY)),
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
    // [local-patch 2026-12-20 P717] 单条读与批量读同口径：只读，不替没有到期表的老库建表。
    const read = withReadOnly(dbFile(workspace, dir), (db) => {
      if (!db.prepare('SELECT 1 AS ok FROM sqlite_master WHERE name = ?').get(TABLE)) return null
      const exact = db.prepare(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE memory_id = ?`).get(want)
      if (exact) return { exact, list: [] }
      // [local-patch 2026-12-13 P22] 原来是 `memory_id LIKE ?` + `${want}%`：入参里的 `%` / `_`
      // 会被当通配符，拿到并不存在的短 id 也能命中别的行、把别人的到期时间印在这条上。
      // 与 slots / meow 的 findById 同口径：按长度截断比较，语义就是纯前缀。
      const list = db
        .prepare(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE substr(memory_id, 1, length(?)) = ?`)
        .all(want, want)
      return { exact: null, list: Array.isArray(list) ? list : [] }
    })
    if (read.status !== 'ok') {
      out.missing = read.status === 'no-file' ? 'no-db' : `read-failed: ${read.error ?? read.status}`
      return out
    }
    if (read.value === null) {
      out.missing = 'not-found'
      return out
    }
    if (read.value.list.length > 1) {
      out.missing = 'ambiguous'
      return out
    }
    const row = read.value.exact ?? read.value.list[0] ?? null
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
export function readExpiries({ workspace = '', dir = '.dsh-meow', ids = [], strict = false } = {}) {
  const map = new Map()
  const list = [...new Set((Array.isArray(ids) ? ids : []).map((one) => String(one ?? '').trim()).filter((one) => one !== ''))]
  if (list.length === 0 || !hasDb(workspace, dir)) return map
  // [local-patch 2026-12-17 P456] 一条 SQL 最多 32766 个变量；列表读到几万条时整批 IN 会报错，
  // 异常被吞掉后所有过期标记静默消失。按 500 个 id 一批读，结果与单批完全一致。
  const CHUNK = 500
  try {
    const db = Meow.getDb(workspace, dir)
    // [local-patch 2026-12-17 P489] 读到期表不能顺手建表；老库没有 memory_expiry 时按空表处理。
    const exists = db.db.prepare('SELECT 1 AS ok FROM sqlite_master WHERE name = ?').get(TABLE)
    if (!exists) return map
    for (let start = 0; start < list.length; start += CHUNK) {
      const chunk = list.slice(start, start + CHUNK)
      const marks = chunk.map(() => '?').join(', ')
      const rows = db.p(`SELECT memory_id, expires_at, hint, source, saved_at FROM ${TABLE} WHERE memory_id IN (${marks})`).all(...chunk)
      for (const row of Array.isArray(rows) ? rows : []) {
        map.set(String(row.memory_id ?? ''), {
          id: String(row.memory_id ?? ''),
          at: Number(row.expires_at ?? 0),
          hint: String(row.hint ?? ''),
          source: String(row.source ?? ''),
          saved_at: Number(row.saved_at ?? 0),
        })
      }
    }
  } catch (err) {
    // [local-patch 2026-12-17 P489] 导出传 strict=true：表存在但读失败时不能静默丢到期日。
    if (strict) throw new Error(`到期表 ${TABLE} 读不出来，导出暂停：${err instanceof Error ? err.message : String(err)}`)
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
 * [local-patch 2026-12-16 P403] 把到期旁表恢复成某个版本留底时的状态。
 * `snapshot` 为对象时 `at>0` 写回原时间/hint/source；`at<=0` 表示那一版当时没有到期，清掉后来加上的。
 * 回执只在旁表真的变了时开口，且明说是恢复旧版的到期提醒。
 */
export function restoreExpirySnapshot({ workspace = '', dir = '.dsh-meow', id = '', snapshot = null, now = Date.now() } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || snapshot === null || typeof snapshot !== 'object') return ''
  const had = readExpiry({ workspace, dir, id: want })
  const at = Number(snapshot.at ?? 0)
  if (Number.isFinite(at) && at > 0) {
    const hint = norm(snapshot.hint ?? '')
    const source = String(snapshot.source ?? '') || 'explicit'
    const same = had.expiry !== null && had.expiry.at === at && had.expiry.hint === hint && had.expiry.source === source
    if (same) return ''
    if (!saveExpiry({ workspace, dir, id: want, at, hint, source, now })) {
      return '⚠️ 这一版当时的到期提醒这次没恢复：到期表写不进去；正文已恢复，当前到期提醒保持原样。'
    }
    return `⏳ 已恢复这一版当时的到期提醒：${fmtDate(at)}（只提醒，不删除）。`
  }
  if (had.expiry !== null) {
    if (!clearExpiry({ workspace, dir, id: want })) {
      return '⚠️ 这一版当时没有到期提醒，但这次没能清掉后来加上的到期提醒：到期表写不进去，旧提醒仍然生效。'
    }
    return '⏳ 这一版当时没有到期提醒，已清掉后来加上的到期提醒。'
  }
  return ''
}

/**
 * 写后：落旁表并给一句回执。显式提示认不出来时明说，不静默吞掉调用方的意图。
 */
export function expiryAfterWrite({ workspace = '', dir = '.dsh-meow', id = '', content = '', explicit = '', at = Date.now(), inferText = null, keepWhenNoDate = false } = {}) {
  const hint = norm(explicit)
  const source = typeof inferText === 'string' ? inferText : content
  const got = expiryOf(source, hint, at)
  if (got === null) {
    const had = readExpiry({ workspace, dir, id })
    if (hint !== '') {
      const kept = had.expiry !== null
        ? `旧到期提醒（${fmtDate(had.expiry.at)}）仍在、仍会生效；要清掉就传 expires_hint:"none"。`
        : ''
      return `⚠️ expires_hint 没认出日期（收到「${hint}」）：这条照常写入了，但没有记到期时间。${kept}`
    }
    if (keepWhenNoDate) {
      if (had.expiry !== null && had.expiry.source === 'inferred' && inferExpiry(content, at) === null) {
        if (!clearExpiry({ workspace, dir, id })) {
          return '⚠️ 正文里已经没有截止日期了，但这次没能清掉旧的到期提醒：到期表写不进去，旧提醒仍然生效。'
        }
        return '⏳ 正文里已经没有截止日期，顺手清掉了旧的到期提醒。'
      }
      return ''
    }
    // 正文里已经没有日期了：旁表里那行必须一起清掉，否则之后读这条还在念「已过期」
    if (had.expiry !== null) {
      if (!clearExpiry({ workspace, dir, id })) {
        return '⚠️ 正文里已经没有截止日期了，但这次没能清掉旧的到期提醒：到期表写不进去，旧提醒仍然生效。'
      }
      return '⏳ 正文里已经没有截止日期，顺手清掉了旧的到期提醒。'
    }
    return ''
  }
  if (got.clear) {
    // [local-patch 2026-12-20 P652] DELETE 影响 0 行是「本来就没有」，不是写旁表失败。
    const existing = readExpiry({ workspace, dir, id })
    if (existing.expiry === null && ['not-found', 'no-db', 'bad-arg'].includes(existing.missing)) return ''
    if (!clearExpiry({ workspace, dir, id })) {
      return '⚠️ 这次没清掉到期提醒：到期表写不进去，旧提醒仍然生效。'
    }
    return '⏳ 已清除这条的到期提醒。'
  }
  if (!saveExpiry({ workspace, dir, id, at: got.at, hint: got.hint || hint, source: got.source, now: at })) {
    return '⚠️ 到期时间这次没记上：到期表写不进去；正文照常写入，但不会按这个时间提醒。'
  }
  const how = got.source === 'explicit' ? '按你给的时间' : '从正文认出'
  return `⏳ 记下到期时间：${fmtDate(got.at)}（${how}，只提醒，不删除）。`
}
