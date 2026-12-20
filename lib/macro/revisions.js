/**
 * [macro-fusion 0.2.157] 改前留一版：可更新性的另一半是「改坏了能退回来」。
 *
 * 为什么有这一层：0.2.156 让读者看清「这条谁写的、还有人用吗」，但一眼看不见的是
 * 「它被改过什么」。真库体检：513 条 active 里 **412 条** `updated_at` 明显晚于
 * `created_at`（其中 lesson 260 条），而正文里带「（已被取代：…）」的只有 2 条——
 * 说明绝大多数「改」是**正文被重写**，不是取代。重写是破坏性的：旧正文当场就没了，
 * 事后一句「我改错了」没有任何退路。
 *
 * 所以这里只做三件事，一件都不多：
 *  1. `saveRevision`：每次要写正文之前，把**旧正文**留底（同一条最多留 3 版，
 *     与上一版逐字相同时不重复记——留底不是记流水账）。
 *  2. `revisionContent`：按「上 N 版」取回一份旧正文，给 `memory_update(restore:N)` 用。
 *  3. `revisionNote`：给回执一行「改过几次、最近一次是什么时候」，让「这条在演进」
 *     和「这条一直没动」在阅读时就能分开。
 *
 * 纪律（与 chain.js / provenance.js 同源，都是被同一批教训换来的）：
 *  - **没库不说话、也不建库**：先 `existsSync`，读不到就返回 null / 空串。
 *  - **只读不写地读**：`revisionNote` 不 markAccessed、不动 hit_count。
 *  - **留底有上限**：`REVISION_KEEP = 3`，常量只有一个出口（写侧清理与读侧范围都读它）。
 *  - **纯度优先**：`applyPatches` / `appendTo` / `shrinkGuard` 是纯函数，不碰库——
 *    这样「按句改」的判据可以在探针里逐条量，不用先造一个库。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { cutHead, charCount } from './clip.js'

const REVISION_KEEP = 3
const TABLE = 'memory_revisions'
const REVISION_EXPIRY_TABLE = 'memory_revision_expiry'
const EXPIRY_TABLE = 'memory_expiry'
/** 结果比原文短到这个比例以下，必须显式 `allowShrink` 才许写（防「按句改」变成「整段删」）。 */
const SHRINK_FLOOR = 0.7

function hasTable(db, name) {
  try {
    return db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?`).get(name)?.name === name
  } catch {
    return false
  }
}

// [local-patch 2026-12-16 P403] 版本留底不只留正文：那一版当时挂着的到期旁表也要留一份，
// 否则 restore:N 只能按旧正文重推到期（显式 expires_hint 的旧账会丢，或把后来加的提醒清错）。
function ensureRevisionExpiryTable(db) {
  db.p(`CREATE TABLE IF NOT EXISTS ${REVISION_EXPIRY_TABLE} (
  revision_id INTEGER PRIMARY KEY,
  memory_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  hint TEXT,
  source TEXT,
  saved_at INTEGER NOT NULL DEFAULT 0
)`).run()
  db.p(`CREATE INDEX IF NOT EXISTS ${REVISION_EXPIRY_TABLE}_memory ON ${REVISION_EXPIRY_TABLE}(memory_id, revision_id DESC)`).run()
}

function cleanupRevisionExpiry(db) {
  try {
    if (!hasTable(db, REVISION_EXPIRY_TABLE)) return
    db.p(`DELETE FROM ${REVISION_EXPIRY_TABLE} WHERE revision_id NOT IN (SELECT id FROM ${TABLE})`).run()
  } catch {
    // 旁表清理失败不影响正文留底与回退
  }
}

function snapshotOf(db, revisionId) {
  try {
    if (!hasTable(db, REVISION_EXPIRY_TABLE)) return { has: false, expiry: null }
    const row = db.p(`SELECT expires_at, hint, source, saved_at FROM ${REVISION_EXPIRY_TABLE} WHERE revision_id = ?`).get(revisionId)
    if (!row) return { has: false, expiry: null }
    return {
      has: true,
      expiry: {
        at: Number(row.expires_at ?? 0),
        hint: String(row.hint ?? ''),
        source: String(row.source ?? ''),
        saved_at: Number(row.saved_at ?? 0),
      },
    }
  } catch {
    return { has: false, expiry: null }
  }
}

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function hasDb(workspace, dir) {
  if (typeof workspace !== 'string' || workspace === '') return false
  return existsSync(dbFile(workspace, dir))
}

// [macro-memory 0.19.0 · PLAN-HISTORY] 建表搬到 vendor：合并路径（applyMerge）也要往这张表里写，
// 两处各留一份 DDL 迟早会漂。这里只借那个出口，表名仍由 TABLE 统一。
function readyDb(workspace, dir) {
  const db = Meow.getDb(workspace, dir)
  Meow.ensureRevisionTable(db)
  return db
}

// [local-patch 2026-12-14 P176] private 时期留下的旧正文（memory_revisions 留底 + memory_validity
// 历史区间）在改成 workspace/global 之后会被别的工作区成员读到；可见范围只是「现在这条」的边界，
// 不该顺手把私下草稿一起公开。改范围时把两本账里这条的旧版清掉，回执里说明清了几段。
export function dropPrivateEraHistory({ workspace = '', dir = '.dsh-meow', id = '', since = 0 } = {}) {
  const want = String(id ?? '').trim()
  const from = Number(since) > 0 ? Number(since) : 0
  const out = { revisions: 0, validity: 0, ok: true, error: '' }
  if (want === '' || !hasDb(workspace, dir)) return out
  let db
  try {
    db = readyDb(workspace, dir)
  } catch (err) {
    out.ok = false
    out.error = String(err?.message ?? err)
    return out
  }
  const where = from > 0 ? 'memory_id = ? AND saved_at >= ?' : 'memory_id = ?'
  const binds = from > 0 ? [want, from] : [want]
  try {
    db.tx(() => {
      out.revisions = Number(db.p(`DELETE FROM ${TABLE} WHERE ${where}`).run(...binds).changes ?? 0)
      cleanupRevisionExpiry(db)
      const there = db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_validity'`).get()?.name
      if (there) out.validity = Number(db.p(`DELETE FROM memory_validity WHERE ${where}`).run(...binds).changes ?? 0)
    })
  } catch (err) {
    out.revisions = 0
    out.validity = 0
    out.ok = false
    out.error = String(err?.message ?? err)
  }
  return out
}

// [local-patch 2026-12-14 P177] 清掉 private 那一段后，版本账可能停在「上一版」上：
// 把还开着的区间闭合，再按当前正文补一段，别让历史说的「当前」和真正的正文打架。
export function resyncValidityCurrent({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return false
  const cur = currentRow({ workspace, dir, id: want })
  if (cur.missing.length > 0 || cur.row === null) return false
  const db = readyDb(workspace, dir)
  try {
    const there = db.p(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_validity'`).get()?.name
    if (!there) return false
    const now = Date.now()
    db.p(`UPDATE memory_validity SET valid_until = ? WHERE memory_id = ? AND valid_until IS NULL`).run(now, want)
    const row = cur.row
    // [local-patch 2026-12-16 P415] 版本账的 doc 要和 vendor 的 validityDocOf 同形：
    // 只写 id/level/title/content/status/project 会丢掉 keywords / importance 等语义字段，
    // 之后 as_of 回溯时项目过滤、关键词打分与显示都会拿到一份残缺版本。
    const doc = Meow.validityDocOf(row)
    db.p(`INSERT INTO memory_validity (memory_id, level, valid_from, valid_until, doc, reason, saved_at) VALUES (?,?,?,NULL,?,?,?)`)
      .run(want, String(row.level ?? ''), now, doc, 'scope-public', now)
    return true
  } catch {
    return false
  }
}

function fmtTs(ms) {  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  if (Number.isNaN(d.getTime())) return ''
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 当前这一条的正文与层（给「按句改」当底稿）。读不到就说读不到，不编。 */
export function currentRow({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const out = { missing: '', row: null }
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
    const read = Meow.readRowsByIds(workspace, dir, [want])
    const rows = Array.isArray(read.rows) ? read.rows : []
    const matches = rows.filter((r) => String(r.id ?? '').startsWith(want))
    // [local-patch 2026-12-16 P416] 短 id 命中多条时必须交给调用方停手；静默取第一条会让
    // scope-only 绕过上游歧义守卫改错条目，也会让按句改先给错条目留底。
    if (matches.length > 1) {
      out.missing = `ambiguous:${matches.length}`
      return out
    }
    const row = matches[0] ?? null
    if (row === null) {
      out.missing = 'not-found'
      return out
    }
    out.row = {
      id: String(row.id ?? ''),
      level: String(row.sessionLevel ?? ''),
      title: row.title == null ? null : String(row.title),
      content: String(row.content ?? ''),
      status: String(row.status ?? ''),
      importance: Number(row.importance ?? 1),
      keywords: Array.isArray(row.keywords) ? row.keywords : [],
      corrected: Number(row.corrected ?? 0),
      project: row.project == null ? null : String(row.project),
      subcategory: row.subcategory == null ? null : String(row.subcategory),
      goal: row.goal == null ? null : String(row.goal),
      source_session: row.source_session == null ? null : String(row.source_session),
      hit_count: Number(row.hit_count ?? 0),
      created_at: Number(row.created_at ?? 0),
      updated_at: Number(row.updated_at ?? 0),
      last_accessed_at: row.last_accessed_at == null ? null : Number(row.last_accessed_at),
    }
    return out
  } catch (e) {
    out.missing = `read-failed: ${e instanceof Error ? e.message : String(e)}`
    return out
  }
}

/**
 * 按句改：`patches` = `[{ find, replace }]`。
 *  **唯一命中**才算数：0 次＝这段不在这一版正文里（可能已经改过或被改写）；多次＝
 *  这句话不足以定位，要人补上下文。两种情况都**一个字都不写**，把理由原样说出来。
 * 补丁按顺序作用（后一条看得到前一条的结果），这样「先改 A 再改 B」的直觉不会被推翻。
 */
// [local-patch 2026-12-15 P309] 错误回执引用 find 时超过 40 字要当场说明截断与总长，
// 免得用户把前 40 字当成完整的 find 再抄一遍还是失败。
// [local-patch 2026-12-20 P715] 40 字、总字数都按码点；码元截法会留下孤立代理并多报字数。
function findLabel(find) {
  const full = String(find ?? '')
  const n = charCount(full)
  return n > 40 ? `${cutHead(full, 40)}…（共 ${n} 字）` : full
}

export function applyPatches(content, patches) {
  let next = String(content ?? '')
  const list = Array.isArray(patches) ? patches : []
  if (list.length === 0) return { ok: false, why: 'patch 是空的：一条 {find, replace} 都没有' }
  let changed = 0
  for (let i = 0; i < list.length; i += 1) {
    const one = list[i] ?? {}
    const find = typeof one.find === 'string' ? one.find : ''
    const replace = typeof one.replace === 'string' ? one.replace : ''
    if (find === '') return { ok: false, why: `第 ${i + 1} 条 patch 的 find 是空串（空串会命中每一处，等于没定位）` }
    const parts = next.split(find)
    const hits = parts.length - 1
    if (hits === 0) {
      return { ok: false, why: `第 ${i + 1} 条 patch 要找的「${findLabel(find)}」在这一版正文里找不到——可能已经改过，或者原文不是这几个字` }
    }
    if (hits > 1) {
      return { ok: false, why: `第 ${i + 1} 条 patch 要找的「${findLabel(find)}」出现了 ${hits} 次，定位不到唯一一处——把上下文带长一点再改` }
    }
    next = parts.join(replace)
    changed += 1
  }
  return { ok: true, content: next, changed }
}

/** 追加一段：放在正文末尾，中间空一行（追一段不该把上一段连成一句）。 */
export function appendTo(content, extra) {
  const before = String(content ?? '').replace(/\s+$/, '')
  const add = String(extra ?? '').trim()
  if (add === '') return { ok: false, why: 'append 是空的：没有要追加的内容' }
  return { ok: true, content: before === '' ? add : `${before}\n\n${add}` }
}

/**
 * 防误删闸门：按句改的本意是「改一句」，不该顺手把整段删光。
 * 比原文短到 `SHRINK_FLOOR` 以下、又没有 `allowShrink: true`，就拒绝写。
 * 短文本（< 40 字）不设闸——一句话本来就可以被改短，20 字砍到 8 字也未必是事故。
 */
export function shrinkGuard(before, after, allowShrink = false) {
  // [local-patch 2026-12-20 P698] “字”按码点计；码元数会双重惩罚 emoji，误放删除也误拦正常改写。
  const b = charCount(String(before ?? ''))
  const a = charCount(String(after ?? ''))
  if (allowShrink === true) return { ok: true }
  if (b < 40) return { ok: true }
  if (a >= Math.ceil(b * SHRINK_FLOOR)) return { ok: true }
  return {
    ok: false,
    why: `改完只剩 ${a} 字，原文 ${b} 字（少了 ${b - a} 字，超过三成）——这看着像整段被删，不像改一句。真要删就带 allowShrink: true 再调一次。`,
  }
}

/**
 * lesson 重写闸（0.58.0 · PLAN-GAIN P1-2）：lesson 是「下次怎么做事」的正文，
 * 整段重写会把判据、失效边界、踩过的坑一起换掉；那些正是下一个人最需要的部分。
 * 所以 lesson 超过 `REWRITE_MIN` 字时，整段替换必须显式带 `rewrite: true`；
 * 不带就用 patch / append 增量改（那两条本来就走 shrinkGuard 与留底）。
 * 其它层不设闸：fact 一句话、topic 是事件，重写本来就是常态。
 */
export const REWRITE_MIN = 120

export function rewriteGuard(before, after, { level = '', rewrite = false } = {}) {
  if (rewrite === true) return { ok: true }
  if (level !== 'lesson') return { ok: true }
  const b = String(before ?? '')
  // [local-patch 2026-12-13 P70] 「120 字」按码点数：emoji 不该被算成两个字。
  const bChars = charCount(b)
  if (bChars < REWRITE_MIN) return { ok: true }
  if (String(after ?? '') === b) return { ok: true }
  return {
    ok: false,
    why: `这条 lesson 有 ${bChars} 字，整段替换会把里面的判据与坑一起换掉（不是改一句）。要么用 patch 改那几句、用 append 补新的一段；确实要重写就带 rewrite: true 再调一次。`,
  }
}

/** 留底。只留旧正文，不覆盖任何东西；同一条最多 `REVISION_KEEP` 版。 */
export function saveRevision({ workspace = '', dir = '.dsh-meow', id = '', level = '', title = '', content = '', reason = '' } = {}) {
  const want = String(id ?? '').trim()
  const body = String(content ?? '')
  if (want === '' || body === '') return { saved: false, why: '空 id 或空正文，没什么可留的' }
  if (!hasDb(workspace, dir)) return { saved: false, why: 'no-db' }
  try {
    const db = readyDb(workspace, dir)
    const newest = db.p(`SELECT content FROM ${TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 1`).get(want)
    if (newest && String(newest.content ?? '') === body) {
      // 上一版跟这一版逐字一样：再记一条只是流水账，读的人还得自己分辨哪条才是「上一版」。
      return { saved: false, why: 'same-as-last', kept: revisionCount({ workspace, dir, id: want }) }
    }
    const inserted = db.p(`INSERT INTO ${TABLE} (memory_id, level, title, content, reason, saved_at) VALUES (?,?,?,?,?,?)`).run(
      want,
      String(level ?? ''),
      String(title ?? ''),
      body,
      String(reason ?? ''),
      Date.now(),
    )
    // [local-patch 2026-12-16 P403] 在改写前把这条当前的到期旁表状态与旧正文一起留底；
    // 没有到期也留一行 expires_at=0，restore 时才能和「旧版当时没记到期」区分开。
    let expirySnapshotFailed = ''
    try {
      ensureRevisionExpiryTable(db)
      const revisionId = Number(inserted?.lastInsertRowid ?? 0)
      if (revisionId > 0) {
        const exp = hasTable(db, EXPIRY_TABLE)
          ? db.p(`SELECT expires_at, hint, source, saved_at FROM ${EXPIRY_TABLE} WHERE memory_id = ?`).get(want)
          : null
        db.p(
          `INSERT OR REPLACE INTO ${REVISION_EXPIRY_TABLE} (revision_id, memory_id, expires_at, hint, source, saved_at) VALUES (?,?,?,?,?,?)`,
        ).run(
          revisionId,
          want,
          Number(exp?.expires_at ?? 0),
          String(exp?.hint ?? ''),
          String(exp?.source ?? ''),
          Number(exp?.saved_at ?? 0),
        )
      }
    } catch (e) {
      expirySnapshotFailed = e instanceof Error ? e.message : String(e)
    }
    // [local-patch 2026-12-13 P155 · issue #2 B3] 写入与轮转分开报：原先整段包在一个 try 里，轮转那
    // 条 DELETE 失败会被当成「正文一条都没留成底」，其实旧版已经写进去了——回执把人往错的方向推。
    let rotateFailed = ''
    try {
      db.p(
        `DELETE FROM ${TABLE} WHERE memory_id = ? AND id NOT IN (SELECT id FROM ${TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT ${REVISION_KEEP})`,
      ).run(want, want)
      cleanupRevisionExpiry(db)
    } catch (e) {
      rotateFailed = e instanceof Error ? e.message : String(e)
    }
    const keptNow = revisionCount({ workspace, dir, id: want })
    const out = rotateFailed === ''
      ? { saved: true, kept: keptNow }
      : { saved: true, kept: keptNow, rotateFailed, why: `rotate-failed: ${rotateFailed}` }
    if (expirySnapshotFailed !== '') out.expirySnapshotFailed = expirySnapshotFailed
    return out
  } catch (e) {
    return { saved: false, why: `save-failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export function revisionCount({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return 0
  try {
    const row = Meow.getDb(workspace, dir).p(`SELECT COUNT(*) AS n FROM ${TABLE} WHERE memory_id = ?`).get(want)
    return Number(row?.n ?? 0)
  } catch {
    return 0
  }
}

/** 由新到旧列出留底的版本（不含正文，正文用 `revisionContent` 取）。 */
export function listRevisions({ workspace = '', dir = '.dsh-meow', id = '', limit = REVISION_KEEP } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return []
  try {
    const rows = Meow.getDb(workspace, dir)
      .p(`SELECT id, level, title, reason, saved_at, length(content) AS bytes FROM ${TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT ?`)
      .all(want, Math.max(1, Math.min(REVISION_KEEP, Number(limit) || REVISION_KEEP)))
    return (Array.isArray(rows) ? rows : []).map((r) => ({
      id: Number(r.id ?? 0),
      level: String(r.level ?? ''),
      title: String(r.title ?? ''),
      reason: String(r.reason ?? ''),
      saved_at: Number(r.saved_at ?? 0),
      bytes: Number(r.bytes ?? 0),
    }))
  } catch {
    return []
  }
}

/**
 * 上 `back` 版的正文 + 那一版留底时的到期快照（back=1 就是改之前那一版）。没有就 null。
 * `expirySnapshot.has === false` 表示旧版留底没有快照（老版本功能上线前留下的底），不能把 null 当「当时没有到期」。
 */
export function revisionRecord({ workspace = '', dir = '.dsh-meow', id = '', back = 1 } = {}) {
  const want = String(id ?? '').trim()
  const n = Number(back)
  if (want === '' || !hasDb(workspace, dir)) return null
  if (!Number.isInteger(n) || n < 1 || n > REVISION_KEEP) return null
  try {
    const db = Meow.getDb(workspace, dir)
    const row = db
      .p(`SELECT id, content FROM ${TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?`)
      .get(want, n - 1)
    if (!row) return null
    return {
      content: String(row.content ?? ''),
      expirySnapshot: snapshotOf(db, Number(row.id ?? 0)),
    }
  } catch {
    return null
  }
}

/** 上 `back` 版的正文（back=1 就是改之前那一版）。没有就 null。 */
export function revisionContent({ workspace = '', dir = '.dsh-meow', id = '', back = 1 } = {}) {
  const rec = revisionRecord({ workspace, dir, id, back })
  return rec === null ? null : rec.content
}

/**
 * 回执里那一行：只在真留过底的时候出现，说清「手里有几版能退、最近一次什么时候」。
 *
 * [0.60.1 · AUDIT F] 旧文案写「改过 N 次」，N 却是 `LIMIT 3` 的行数——第 4 次起永远报 3，
 * 等于用留底条数冒充历史次数。真实总次数没有落盘（每条只留 `REVISION_KEEP` 行，
 * 表又是全表共用的 AUTOINCREMENT），所以这里只报拿得到的事实，不猜。
 */
export function revisionNote({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const want = String(id ?? '').trim()
  if (want === '' || !hasDb(workspace, dir)) return ''
  let row = null
  try {
    row = Meow.getDb(workspace, dir)
      .p(`SELECT COUNT(*) AS n, MAX(saved_at) AS last FROM ${TABLE} WHERE memory_id = ?`)
      .get(want)
  } catch {
    return ''
  }
  const kept = Number(row?.n ?? 0)
  if (!Number.isFinite(kept) || kept === 0) return ''
  const last = fmtTs(row.last)
  return `🕘 手里留着最近 ${kept} 版旧正文能退回去${last ? `（最近 ${last}）` : ''}`
}

export { REVISION_KEEP, SHRINK_FLOOR }
