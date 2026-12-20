/**
 * [macro-memory 0.19.0 · W5 F1] 写入端四槽位：主体 / 事件 / 时间 / 结论。
 *
 * 为什么有这一层：一条记忆写下来，读的人最常问的四件事是「谁」「做了什么」「什么时候」
 * 「所以呢」。这些问题库里一个字段都不回答——正文是一整段，读者只能自己从字里行间抠。
 * 抠出来的东西每次都不一样，而且抠的过程不可见。
 *
 * 三条纪律（与 chain.js / provenance.js / revisions.js 同源）：
 *  1. **纯规则零 key**：不调模型、不猜。规则写在这里、判据写在 `tools/probe-slots.mjs`。
 *  2. **切不出就整条落 body**：宁可没有槽位，也不许硬切——半个错槽位比没有更坏
 *     （「天是蓝的」切成「主体=天 / 事件=蓝的」是把一句陈述读成了两个事实）。
 *  3. **只对新写入生效，存量不迁移**：槽位存在宏层自己的表 `memory_slots` 里（与
 *     `memory_revisions` 同一个库、同一个路数），旧条天然没有这一行，读到就没有这个字段。
 *
 * 为什么不写进 vendor 的表结构：`vendor/meow-memory` 是上游仓库，加列意味着迁移、意味着
 * 每次升级都要重放；而槽位是**宏层的解读**，不是记忆本身。解读坏了可以整表删掉重来，
 * 记忆还在——这是把「装饰」与「事实」分开存的实际收益。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { SLOT_KEYS } from './contract.js'
import { cutHead } from './clip.js'
import { withReadOnly } from './snapshot.js'

const TABLE = 'memory_slots'

const DDL = `CREATE TABLE IF NOT EXISTS ${TABLE} (
  memory_id TEXT PRIMARY KEY,
  level TEXT,
  subject TEXT,
  event TEXT,
  time TEXT,
  conclusion TEXT,
  saved_at INTEGER NOT NULL
)`

/** 槽位最少要有几格才算「切出来了」：一格都不值钱，两格才叫结构。 */
const MIN_SLOTS = 2
/** 事件槽最短：比这更短的多半是把一个词当成了动作。 */
const MIN_EVENT = 4
/** 主体槽上限：再长就不是「谁」而是把整句抬进了主体槽。 */
const MAX_SUBJECT = 16
/** 单句且短于这个长度的，不切（「天是蓝的」）。 */
const MIN_SPLIT_CHARS = 20
/** 时间词：只用相对/绝对时间这一组，不认「最近」这种语气词（它既可以是时间也可以是程度）。 */
const TIME_WORD =
  /(?:\d{4}\s*年\s*(?:\d{1,2}\s*月\s*)?(?:\d{1,2}\s*[日号]\s*)?)|(?:\d{1,2}\s*月\s*\d{1,2}\s*[日号])|(?:去年|前年|今年|明年|当年|当初|当时|刚才|刚刚|前几天|多年前|前几天)|(?:(?:上|下|这|本)(?:周|星期|礼拜)[一二三四五六日天]?)|(?:(?:上|下|这|本)个?(?:月|季度|年))|(?:\d+\s*(?:分钟|小时|天|周|个月|年)前)|(?:半个?(?:小时|天|月|年)前)|(?:早上|上午|中午|下午|傍晚|晚上|夜里|凌晨|周末|昨天|今天|明天|后天|前天)/g
/** 结论领词：这些词后面才是「所以呢」。 */
const CONCLUSION_LEAD = /^(?:所以|因此|于是|结果|导致|结论|最终|最后|从而|也就是说|这就是说|这说明)/
/** 原因领词：没有「所以」时，它就是这句话的结论（一句话只能有一个结论槽）。 */
const REASON_LEAD = /^(?:因为|由于|缘于|原因是)/
/** 主体切点：这些词之前是「谁」，之后是「做了什么」。 */
const SUBJECT_CUT = /[把将给对向从在于和跟同与让使被叫]|已经|正在|一直|总是|从不|觉得|认为|打算|决定|发现|看到/;
/** 结论最长的字数：再长就不是一句结论，是一整段。 */
const MAX_CONCLUSION = 120

function norm(raw) {
  return String(raw ?? '')
    .replace(/[ \t\u3000]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim()
}

/** 按标点把正文切成小句（`、` 也算：列举本身就是分句）。 */
export function clausesOf(text) {
  return norm(text)
    .split(/[，。；！？、,;!?\n]+/)
    .map((one) => one.trim())
    .filter((one) => one.length > 0)
}

/** 这个小句是不是「整句就是时间」：去掉时间词和介词之后什么都不剩。 */
export function timeOnlyOf(clause) {
  const raw = norm(clause)
  if (raw === '') return ''
  const rest = raw.replace(TIME_WORD, '').replace(/[在于的是有\s]/g, '')
  return rest === '' ? raw.match(TIME_WORD)?.join('') ?? '' : ''
}

/** 从一句话里抠出时间词（不认语气词，只认 TIME_WORD 那组）。 */
export function timeInOf(clause) {
  const hits = norm(clause).match(TIME_WORD)
  return hits === null ? '' : hits.join('')
}

/** 结论槽：`所以` 那一族优先；没有它才收 `因为` 那一族（一句话只能有一个结论）。 */
export function conclusionOf(clauses) {
  const so = clauses.find((one) => CONCLUSION_LEAD.test(one))
  if (so !== undefined) return cutHead(so.replace(CONCLUSION_LEAD, '').trim(), MAX_CONCLUSION)
  const why = clauses.find((one) => REASON_LEAD.test(one))
  if (why !== undefined) return cutHead(why.replace(REASON_LEAD, '').trim(), MAX_CONCLUSION)
  return ''
}

/**
 * 正文 → `{ subject?, event?, time?, conclusion? }`；切不出返回 `null`。
 *
 * 返回 `null` 是这个函数最重要的一个返回值：它代表「这一条整条落 body」，
 * 而不是「没切好」。调用方据此**一个字都不写**。
 *
 * [P562] 只解读第一个摘要段（首个空行之前）。append 的补记/台账往往有新的
 * 「所以」「因为」，它们不属于原摘要的主语与事件；首段切不出就保守地返回 null。
 */
export function slotsOf(raw) {
  const rawText = String(raw ?? '').replace(/\r\n?/g, '\n').trim()
  const lead = rawText.split(/\n[ \t]*\n/, 1)[0] ?? ''
  const text = norm(lead)
  if (text.length === 0) return null
  const all = clausesOf(text)
  // 单句、且短：一句话里没有「谁 + 做了什么 + 什么时候 + 所以呢」四层可拆。
  if (all.length === 1 && text.length < MIN_SPLIT_CHARS) return null

  const out = {}
  const timeClause = all.map(timeOnlyOf).find((one) => one !== '')
  if (timeClause !== undefined) out.time = timeClause
  const conclusion = conclusionOf(all)
  if (conclusion !== '') out.conclusion = conclusion

  // 事件小句：既不是时间、也不是结论的那几句里的第一句（越靠前越像主干）。
  const core = all.filter((one) => timeOnlyOf(one) === '' && !CONCLUSION_LEAD.test(one) && !REASON_LEAD.test(one))
  const first = core[0] ?? ''
  if (first !== '') {
    let rest = first
    if (out.time === undefined) {
      const inside = timeInOf(first)
      if (inside !== '') {
        const without = norm(rest.replace(inside, ' '))
        // 抠掉时间词之后还得剩得下一句动作，否则这句本身就是时间
        if (without.length >= MIN_EVENT) {
          out.time = inside
          rest = without
        }
      }
    }
    const at = rest.search(SUBJECT_CUT)
    if (at > 0 && at <= MAX_SUBJECT) {
      const subject = rest.slice(0, at).trim()
      const event = rest.slice(at).trim()
      if (subject.length > 0 && event.length >= MIN_EVENT) {
        out.subject = subject
        out.event = event
      }
    }
    if (out.event === undefined && rest.length >= MIN_EVENT) out.event = rest
  }

  const filled = SLOT_KEYS.filter((k) => typeof out[k] === 'string' && out[k].length > 0)
  if (filled.length < MIN_SLOTS) return null
  // 槽位之间不许逐字相同：同一个词组被塞进两格，等于这一格没算。
  const values = filled.map((k) => out[k])
  if (new Set(values).size !== values.length) return null
  const sorted = {}
  for (const k of SLOT_KEYS) if (typeof out[k] === 'string' && out[k].length > 0) sorted[k] = out[k]
  return sorted
}

/** 打印用的标签：契约字段名 → 人读的中文（两处共用，别各写一套）。 */
export const SLOT_LABELS = {
  subject: '主体',
  event: '事件',
  time: '时间',
  conclusion: '结论',
}

/** 槽位 → 一行；没有槽位就是空串（装饰只在有话说时才出现）。 */
export function slotsLineOf(slots) {
  if (slots === null || typeof slots !== 'object') return ''
  const parts = SLOT_KEYS.filter((k) => typeof slots[k] === 'string' && slots[k].length > 0).map(
    (k) => `${SLOT_LABELS[k]} ${slots[k]}`,
  )
  return parts.length === 0 ? '' : `槽位：${parts.join(' ｜ ')}`
}

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function hasDb(workspace, dir) {
  if (typeof workspace !== 'string' || workspace === '') return false
  return existsSync(dbFile(workspace, dir))
}

function readyDb(workspace, dir) {
  const db = Meow.getDb(workspace, dir)
  db.p(DDL).run()
  return db
}

/**
 * 把一条记忆的槽位写进去。**失败一律静默**：槽位是装饰，装饰坏了不能把这次写入带走。
 * 同一条再写一次就是替换（memory_id 是主键），不会堆出两行互相矛盾的槽位。
 */
export function saveSlots({ workspace = '', dir = '.dsh-meow', id = '', level = '', slots = null, at = Date.now() } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || slots === null || typeof slots !== 'object') return false
  const values = SLOT_KEYS.map((k) => (typeof slots[k] === 'string' && slots[k].length > 0 ? slots[k] : null))
  if (values.every((one) => one === null)) return false
  try {
    const db = readyDb(workspace, dir)
    db.p(
      `INSERT INTO ${TABLE} (memory_id, level, subject, event, time, conclusion, saved_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(memory_id) DO UPDATE SET level=excluded.level, subject=excluded.subject,
         event=excluded.event, time=excluded.time, conclusion=excluded.conclusion, saved_at=excluded.saved_at`,
    ).run(want, String(level ?? ''), ...values, Number(at) || Date.now())
    return true
  } catch {
    return false
  }
}

/**
 * [0.59.2 · P1] 删掉一条记忆的槽位行：正文改到「切不出来」时用。
 *
 * 为什么必须删：槽位是正文的解读，正文换了而解读留着，`memory_read` 就会把一组与正文
 * 无关的「主体/事件/时间/结论」印在读者眼前——那不是缺数据，是**错数据**，而且它挂着
 * 这条记忆的 id，读者没有任何理由怀疑它。切不出来（`slotsOf` 返回 null）时的正确动作
 * 是让这一行消失，不是把旧的那组留着装作还成立。
 *
 * 与 `saveSlots` 同一条纪律：失败一律静默（返回 false），槽位坏了不许把这次写入带走。
 */
export function deleteSlots({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return false
  try {
    const db = readyDb(workspace, dir)
    db.p(`DELETE FROM ${TABLE} WHERE memory_id = ?`).run(want)
    return true
  } catch {
    return false
  }
}

/**
 * 按 id 取槽位。`missing` 非空表示「读不到」，调用方据此闭嘴。
 * 短 id 走前缀匹配；命中不止一条时不猜（`ambiguous`），因为把 A 的槽位印在 B 上是真错。
 */
export function readSlots({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const out = { missing: '', slots: null }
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
    // [local-patch 2026-12-20 P717] 读槽位走独立只读连接，老库没有旁表时不代写入建表。
    const read = withReadOnly(dbFile(workspace, dir), (db) => {
      if (!db.prepare('SELECT 1 AS ok FROM sqlite_master WHERE name = ?').get(TABLE)) return null
      // [local-patch 2026-12-13 P21] 原来写的是 `WHERE memory_id LIKE ?` + `${want}%`：入参里的
      // `%` / `_` 会被当成通配符。库里有一条 `wXld-2` 时，拿并不存在的 `w_ld-2` 去读，LIKE 会命中它、
      // 只剩 1 行又不报 ambiguous，于是把**别人的槽位**印在这条记忆上（meow 的 findById 在
      // 2026-12-11 已按长度截断比较修过同一类问题，这里漏了）。substr 比较语义就是纯前缀。
      return db
        .prepare(`SELECT memory_id, subject, event, time, conclusion FROM ${TABLE} WHERE substr(memory_id, 1, length(?)) = ?`)
        .all(want, want)
    })
    if (read.status !== 'ok') {
      out.missing = read.status === 'no-file' ? 'no-db' : `read-failed: ${read.error ?? read.status}`
      return out
    }
    const list = Array.isArray(read.value) ? read.value : []
    if (list.length === 0) {
      out.missing = 'not-found'
      return out
    }
    if (list.length > 1) {
      out.missing = 'ambiguous'
      return out
    }
    const row = list[0] ?? {}
    const slots = {}
    for (const k of SLOT_KEYS) {
      const v = row[k]
      if (typeof v === 'string' && v.length > 0) slots[k] = v
    }
    out.slots = Object.keys(slots).length > 0 ? slots : null
    if (out.slots === null) out.missing = 'empty'
    return out
  } catch (e) {
    out.missing = `read-failed: ${e instanceof Error ? e.message : String(e)}`
    return out
  }
}

/** 读出侧那一行：没有这一条（旧条 / 没切出来）就返回空串。 */
export function slotsNote({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const got = readSlots({ workspace, dir, id })
  return got.slots === null ? '' : slotsLineOf(got.slots)
}
