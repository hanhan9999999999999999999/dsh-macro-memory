/**
 * [macro-memory 0.73.0] 原文锚点与正文指纹。
 *
 * 为什么有这一层：`provenance.js` 说清了「从哪来、被读过几次、改过几次」，但它回答不了
 * 「引用的是哪一句原话」与「现在读到的正文还是当时写进去的那一版吗」。前者靠一条可回到
 * 原文的摘录（source_quote + source_ref），后者靠一份写入时算好的 sha256 指纹。
 * `memory_read` 每次重算当前正文的指纹与记录比对：一致就印指纹，对不上就明说改过。
 *
 * 三条纪律（与 slots.js / provenance.js 同源）：
 *  1. **旁表不写 vendor 结构**：`memory_anchors` 与 `memory_revisions` / `memory_slots` 同一个库，
 *     加列迁移的账不落到上游表上。
 *  2. **存量不迁移**：旧条没有这一行，读到时一个字都不多说。
 *  3. **拿不到就闭嘴；写失败静默**：读不到 / 没工作区 / 没库一律空串，锚点坏了不带走主流程。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { cutHead } from './clip.js'
import { withReadOnly } from './snapshot.js'

const TABLE = 'memory_anchors'

const DDL = `CREATE TABLE IF NOT EXISTS ${TABLE} (
  memory_id TEXT PRIMARY KEY,
  quote TEXT,
  ref TEXT,
  hash TEXT,
  saved_at INTEGER NOT NULL
)`

/** 原文摘录上限：再长就不是「摘录」而是把整段抬进了旁表。 */
export const QUOTE_MAX = 200
/** 位置串上限。 */
export const REF_MAX = 200

export function contentHashOf(content) {
  return createHash('sha256').update(String(content ?? ''), 'utf8').digest('hex').slice(0, 12)
}

function oneLine(raw, max) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim()
  if (s === '') return ''
  const head = cutHead(s, max)
  return head === s ? s : `${head}…`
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
 * 写入 / 刷新一条记忆的锚点与指纹。
 *   - quote / ref 给 null 时保留旧值（改正文只刷新 hash，不许把原话抹掉）；
 *   - content 给字符串才刷新 hash；都不给返回 false。
 */
export function saveAnchor({
  workspace = '',
  dir = '.dsh-meow',
  id = '',
  content = null,
  quote = null,
  ref = null,
  at = Date.now(),
} = {}) {
  const want = String(id ?? '').trim()
  if (want === '') return false
  const q = quote === null || quote === undefined ? null : oneLine(quote, QUOTE_MAX) || null
  const r = ref === null || ref === undefined ? null : oneLine(ref, REF_MAX) || null
  const h = typeof content === 'string' ? contentHashOf(content) : null
  if (q === null && r === null && h === null) return false
  try {
    const db = readyDb(workspace, dir)
    db.p(
      `INSERT INTO ${TABLE} (memory_id, quote, ref, hash, saved_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(memory_id) DO UPDATE SET
         quote = COALESCE(excluded.quote, ${TABLE}.quote),
         ref = COALESCE(excluded.ref, ${TABLE}.ref),
         hash = COALESCE(excluded.hash, ${TABLE}.hash),
         saved_at = excluded.saved_at`,
    ).run(want, q, r, h, Number(at) || Date.now())
    return true
  } catch {
    return false
  }
}

/** 按 id 取锚点；短 id 走纯前缀比较（substr，不用 LIKE，% 与 _ 是字面字符）；撞车不猜。 */
export function readAnchor({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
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
    // [local-patch 2026-12-20 P716] 读取走独立只读连接；不能为查锚点替老库建旁表。
    const read = withReadOnly(dbFile(workspace, dir), (db) => db
      .prepare(`SELECT memory_id, quote, ref, hash FROM ${TABLE} WHERE substr(memory_id, 1, length(?)) = ?`)
      .all(want, want))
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
    out.row = {
      id: String(row.memory_id ?? ''),
      quote: typeof row.quote === 'string' ? row.quote : '',
      ref: typeof row.ref === 'string' ? row.ref : '',
      hash: typeof row.hash === 'string' ? row.hash : '',
    }
    return out
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e)
    out.missing = /no such table:\s*memory_anchors\b/i.test(why) ? 'no-table' : `read-failed: ${why}`
    return out
  }
}

function anchorBody({ quote = '', ref = '' } = {}) {
  const where = String(ref ?? '').trim()
  const what = String(quote ?? '').trim()
  if (where === '' && what === '') return ''
  return [where ? `位置 ${where}` : '', what ? `原文「${what}」` : ''].filter(Boolean).join(' · ')
}

/** 写入回执里那一行：只对真的带了原文摘录 / 位置的调用说话。 */
export function anchorSavedNote({ quote = '', ref = '' } = {}) {
  const body = anchorBody({ quote: oneLine(quote, QUOTE_MAX), ref: oneLine(ref, REF_MAX) })
  return body === '' ? '' : `📌 原文锚点已记：${body}`
}

/**
 * 读出回执里那一段：原文锚点一行（有就印），正文指纹一行（有就比对）。
 * 读不到 / 没记录 → 空串；content 不是字符串（如回溯读旧版没带正文）时不比指纹，只印锚点。
 */
export function anchorNote({ workspace = '', dir = '.dsh-meow', id = '', content = null } = {}) {
  const got = readAnchor({ workspace, dir, id })
  if (got.missing.length > 0 || got.row === null) return ''
  const parts = []
  const body = anchorBody({ quote: got.row.quote, ref: got.row.ref })
  if (body !== '') parts.push(`📌 原文锚点：${body}`)
  if (got.row.hash !== '' && typeof content === 'string') {
    const now = contentHashOf(content)
    parts.push(
      now === got.row.hash
        ? `🔒 正文指纹 ${now}（与宏层写入时一致）`
        : `⚠ 正文指纹对不上：宏层记录的是 ${got.row.hash}，现在是 ${now}——这条正文在宏层记录之后被改过`,
    )
  }
  return parts.join('\n')
}
