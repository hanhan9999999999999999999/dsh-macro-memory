/**
 * 项目专题页：人工/agent 明示保存的策展摘要，不是第七条记忆表的新副本。
 * 正文只在工作区已有 memory.db 的旁表中留 immutable revisions；每条主张必须引用现存记忆，
 * 引证记录写作时的正文指纹与证据等级，读回时重验。摘要可能过时，陈旧会明说。
 */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { contentHashOf } from './anchors.js'
import { evidenceLabel } from './assurance.js'
import { clipText } from './clip.js'

export const PAGE_MAX_CLAIMS = 16
export const PAGE_MAX_CITES = 6
export const PAGE_KEY_MAX = 64
export const PAGE_TEXT_MAX = 280
export const PAGE_TITLE_MAX = 96
export const PAGE_TOPIC_MAX = 64
export const PAGE_PROJECT_MAX = 120
export const PAGE_REASON_MAX = 160
const LEVELS = ['project', 'rules', 'fact', 'lesson', 'topic', 'user', 'soul']
const META = 'memory_project_pages'
const REVS = 'memory_project_page_revisions'
const DDL = [
  `CREATE TABLE IF NOT EXISTS ${META} (id TEXT PRIMARY KEY, project TEXT NOT NULL, topic TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', current_rev INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(project, topic))`,
  `CREATE TABLE IF NOT EXISTS ${REVS} (page_id TEXT NOT NULL, rev INTEGER NOT NULL, title TEXT NOT NULL, claims_json TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, PRIMARY KEY(page_id, rev))`,
]

function clean(raw, max) {
  return clipText(String(raw ?? '').normalize('NFKC').replace(/\s+/g, ' ').trim(), max)
}

function whyOf(error) {
  return clipText((error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim(), 180)
}

function fileOf(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function pageIdOf(project, topic) {
  return `pg-${createHash('sha256').update(`${project}\t${topic}`, 'utf8').digest('hex').slice(0, 16)}`
}

function readOpen(workspace, dir) {
  if (typeof workspace !== 'string' || workspace === '' || !existsSync(fileOf(workspace, dir))) return null
  try {
    const opened = Meow.readDb(workspace, dir)
    return opened?.p ? opened : null
  } catch {
    return null
  }
}

function hasTable(opened, name) {
  return Boolean(opened.db.p("SELECT name FROM sqlite_master WHERE type='table' AND name = ?").get(name))
}

function hiddenHit(id, hidden) {
  if (!hidden) return false
  const ids = hidden instanceof Set ? hidden : Array.isArray(hidden) ? hidden : []
  for (const raw of ids) {
    const one = String(raw ?? '').trim()
    if (one === '') continue
    if (id === one || (one.length >= 8 && id.startsWith(one)) || (id.length >= 8 && one.startsWith(id))) return true
  }
  return false
}

function memoryIndex(opened, hidden) {
  const rows = new Map()
  const ev = new Map()
  for (const level of LEVELS) {
    for (const row of opened.db.list(level, {}) ?? []) {
      if (row?.id && !hiddenHit(String(row.id), hidden)) rows.set(String(row.id), { row, level })
    }
  }
  if (hasTable(opened, 'memory_evidence')) {
    for (const one of opened.db.p('SELECT memory_id, grade, ref, hash FROM memory_evidence').all()) ev.set(String(one.memory_id), one)
  }
  return { rows, ev }
}

function currentGrade(index, id, content) {
  const one = index.ev.get(id)
  return one && String(one.hash) === contentHashOf(content) ? String(one.grade) : ''
}

function parseClaims(raw) {
  try {
    const list = JSON.parse(raw)
    if (!Array.isArray(list) || list.length === 0 || list.length > PAGE_MAX_CLAIMS) return null
    return list.every((one) => one && typeof one.key === 'string' && typeof one.text === 'string' && Array.isArray(one.cites) && one.cites.length > 0 && one.cites.length <= PAGE_MAX_CITES && one.cites.every((c) => c && typeof c.id === 'string' && typeof c.hash === 'string' && typeof c.grade === 'string')) ? list : null
  } catch {
    return null
  }
}

/** 同一争点 key 下，不同文字即并存立场；不自动投票或判真假。 */
export function classifyPageClaims(claims = []) {
  const byKey = new Map()
  for (const one of claims) {
    let stances = byKey.get(one.key)
    if (!stances) {
      stances = new Set()
      byKey.set(one.key, stances)
    }
    stances.add(one.text)
  }
  return { points: byKey.size, conflicts: [...byKey.values()].filter((stances) => stances.size > 1).length }
}

function hydrate(claims, index) {
  const out = []
  let stale = 0
  for (const one of claims) {
    const cites = one.cites.map((cite) => {
      const got = index.rows.get(cite.id)
      let state = 'current'
      let grade = ''
      let ref = ''
      if (!got) state = 'missing'
      else if (got.row.status !== 'active') state = 'inactive'
      else if (contentHashOf(got.row.content) !== cite.hash) state = 'changed'
      else {
        const ev = index.ev.get(cite.id)
        if (ev && String(ev.hash) === cite.hash) {
          grade = String(ev.grade)
          ref = String(ev.ref ?? '')
        }
        if (grade !== cite.grade) state = 'evidence-changed'
      }
      if (state !== 'current') stale += 1
      return { ...cite, state, grade: state === 'current' ? grade : cite.grade, currentGrade: state === 'evidence-changed' ? grade : '', ref: state === 'current' ? ref : '' }
    })
    out.push({ key: one.key, text: one.text, cites, stale: cites.some((c) => c.state !== 'current') })
  }
  return { claims: out, stale }
}

function pageMeta(row) {
  return {
    id: String(row.id), project: String(row.project), topic: String(row.topic), status: String(row.status),
    currentRev: Number(row.current_rev), createdAt: Number(row.created_at), updatedAt: Number(row.updated_at),
  }
}

export function listProjectPages({ workspace, dir = '.dsh-meow', project = '', hidden = null } = {}) {
  const opened = readOpen(workspace, dir)
  if (!opened) return { ok: true, pages: [], missing: 'no-db', error: '' }
  try {
    if (!hasTable(opened, META) || !hasTable(opened, REVS)) return { ok: true, pages: [], missing: 'no-table', error: '' }
    const wanted = clean(project, PAGE_PROJECT_MAX).toLowerCase()
    const rows = opened.db.p(`SELECT m.*, r.title, r.claims_json FROM ${META} m JOIN ${REVS} r ON r.page_id = m.id AND r.rev = m.current_rev WHERE m.status = 'active' ORDER BY m.updated_at DESC, m.id ASC`).all()
    const pages = []
    for (const row of rows) {
      if (wanted !== '' && String(row.project).toLowerCase() !== wanted) continue
      const claims = parseClaims(row.claims_json)
      if (claims === null) continue
      if (hidden && claims.some((c) => c.cites.some((cite) => hiddenHit(cite.id, hidden)))) continue
      pages.push({ ...pageMeta(row), title: String(row.title), claims, ...classifyPageClaims(claims) })
    }
    return { ok: true, pages, missing: '', error: '' }
  } catch (error) {
    return { ok: false, pages: [], missing: 'read-failed', error: whyOf(error) }
  }
}

export function readProjectPage({ workspace, dir = '.dsh-meow', id = '', hidden = null, history = false } = {}) {
  const opened = readOpen(workspace, dir)
  if (!opened) return { ok: false, missing: 'no-db', error: '这个工作区还没有记忆库' }
  try {
    if (!hasTable(opened, META) || !hasTable(opened, REVS)) return { ok: false, missing: 'no-table', error: '还没有保存过专题页' }
    const row = opened.db.p(`SELECT m.*, r.title, r.claims_json, r.reason, r.created_at AS rev_at FROM ${META} m JOIN ${REVS} r ON r.page_id = m.id AND r.rev = m.current_rev WHERE m.id = ?`).get(String(id))
    if (!row) return { ok: false, missing: 'not-found', error: '没有这张专题页' }
    const claims = parseClaims(row.claims_json)
    if (claims === null) return { ok: false, missing: 'corrupt', error: '这张页的当前版本损坏，未把它当成有效摘要' }
    if (hidden && claims.some((c) => c.cites.some((cite) => hiddenHit(cite.id, hidden)))) return { ok: false, missing: 'not-found', error: '没有这张专题页' }
    const index = memoryIndex(opened, hidden)
    const page = { ...pageMeta(row), title: String(row.title), reason: String(row.reason ?? ''), ...hydrate(claims, index) }
    if (history) {
      page.history = opened.db.p(`SELECT rev, title, reason, created_at, claims_json FROM ${REVS} WHERE page_id = ? ORDER BY rev DESC`).all(String(id)).map((r) => {
        if (hidden) {
          const oldClaims = parseClaims(r.claims_json)
          if (oldClaims === null || oldClaims.some((c) => c.cites.some((cite) => hiddenHit(cite.id, hidden)))) return { rev: Number(r.rev), hidden: true }
        }
        return { rev: Number(r.rev), title: String(r.title), reason: String(r.reason), at: Number(r.created_at) }
      })
    }
    return { ok: true, page, missing: '', error: '' }
  } catch (error) {
    return { ok: false, missing: 'read-failed', error: whyOf(error) }
  }
}

export function saveProjectPage({ workspace, dir = '.dsh-meow', project = '', topic = '', title = '', claims = null, reason = 'manual-save', expectedRev = null, at = Date.now() } = {}) {
  const proj = clean(project, PAGE_PROJECT_MAX)
  const top = clean(topic, PAGE_TOPIC_MAX)
  const name = clean(title, PAGE_TITLE_MAX)
  if (proj === '' || proj === '*' || Meow.isGlobalProject(proj)) return { ok: false, error: '专题页要挂在一个具体项目名下' }
  if (top === '' || name === '') return { ok: false, error: '专题页需要非空的 topic 和 title' }
  if ([project, topic, title].some((v) => typeof v !== 'string')) return { ok: false, error: 'project、topic、title 都要给字符串' }
  if (Array.from(String(project).trim()).length > PAGE_PROJECT_MAX || Array.from(String(topic).trim()).length > PAGE_TOPIC_MAX || Array.from(String(title).trim()).length > PAGE_TITLE_MAX) return { ok: false, error: '专题页的 project、topic 或 title 超出长度上限，请删减后再存' }
  if (!Array.isArray(claims) || claims.length === 0 || claims.length > PAGE_MAX_CLAIMS) return { ok: false, error: `claims 要给 1–${PAGE_MAX_CLAIMS} 条，每条含 key、text、cites` }
  if (expectedRev !== null && expectedRev !== undefined && (!Number.isInteger(expectedRev) || expectedRev < 0)) return { ok: false, error: 'expectedRev 要给非负整数' }
  const opened = readOpen(workspace, dir)
  if (!opened) return { ok: false, error: '工作区还没有记忆库，先写一条真实记忆才能建立有引证的专题页' }
  let normalized
  let index
  try {
    index = memoryIndex(opened, null)
  } catch (error) {
    return { ok: false, error: `引证暂时核验不了：${whyOf(error)}` }
  }
  const seen = new Set()
  normalized = []
  for (const [i, raw] of claims.entries()) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: `第 ${i + 1} 条主张形状不对` }
    const key = clean(raw.key, PAGE_KEY_MAX)
    const txt = clean(raw.text, PAGE_TEXT_MAX)
    if (key === '' || txt === '') return { ok: false, error: `第 ${i + 1} 条主张的 key 与 text 都要非空` }
    if (typeof raw.key !== 'string' || typeof raw.text !== 'string' || Array.from(raw.key.trim()).length > PAGE_KEY_MAX || Array.from(raw.text.trim()).length > PAGE_TEXT_MAX) return { ok: false, error: `第 ${i + 1} 条主张的 key/text 类型不对或超出长度上限，请删减后再存` }
    if (!Array.isArray(raw.cites) || raw.cites.length === 0 || raw.cites.length > PAGE_MAX_CITES) return { ok: false, error: `第 ${i + 1} 条主张要列 1–${PAGE_MAX_CITES} 个记忆 ID` }
    const identity = `${key}\u0000${txt.toLowerCase()}`
    if (seen.has(identity)) return { ok: false, error: `争点「${key}」下有一字不差的重复立场，请合并引证` }
    seen.add(identity)
    const cites = []
    for (const rawId of raw.cites) {
      if (typeof rawId !== 'string') return { ok: false, error: 'cites 里只收记忆 ID 字符串' }
      const id = rawId.trim()
      const got = index.rows.get(id)
      if (!got || got.row.status !== 'active') return { ok: false, error: `引证 ${id || '（空）'} 不是当前 active 的记忆，整页未保存` }
      if (cites.some((c) => c.id === id)) return { ok: false, error: `第 ${i + 1} 条主张重复引用 ${id}` }
      const hash = contentHashOf(got.row.content)
      cites.push({ id, hash, grade: currentGrade(index, id, got.row.content) })
    }
    normalized.push({ key, text: txt, cites })
  }
  const topicKey = top.toLowerCase()
  const projKey = proj.toLowerCase()
  const id = pageIdOf(projKey, topicKey)
  const stamp = Number(at) || Date.now()
  let db
  try {
    db = Meow.getDb(workspace, dir)
    for (const ddl of DDL) db.p(ddl).run()
    db.p('BEGIN IMMEDIATE').run()
    const old = db.p(`SELECT * FROM ${META} WHERE id = ?`).get(id)
    const current = old ? Number(old.current_rev) : 0
    if (expectedRev !== null && expectedRev !== undefined && expectedRev !== current) {
      db.p('ROLLBACK').run()
      return { ok: false, conflict: true, currentRev: current, error: `专题页已到 v${current}，与预期的 v${expectedRev} 不一致；整页未覆盖，请重读后再决定` }
    }
    const next = current + 1
    const reasonText = clean(reason, PAGE_REASON_MAX) || 'manual-save'
    if (!old) db.p(`INSERT INTO ${META} (id, project, topic, status, current_rev, created_at, updated_at) VALUES (?, ?, ?, 'active', ?, ?, ?)`).run(id, proj, top, next, stamp, stamp)
    else db.p(`UPDATE ${META} SET project = ?, topic = ?, current_rev = ?, updated_at = ? WHERE id = ?`).run(proj, top, next, stamp, id)
    db.p(`INSERT INTO ${REVS} (page_id, rev, title, claims_json, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(id, next, name, JSON.stringify(normalized), reasonText, stamp)
    db.p('COMMIT').run()
    return { ok: true, id, project: proj, topic: top, title: name, currentRev: next, ...classifyPageClaims(normalized) }
  } catch (error) {
    if (db) { try { db.p('ROLLBACK').run() } catch {} }
    return { ok: false, error: `专题页没存成：${whyOf(error)}` }
  }
}

export function rollbackProjectPage({ workspace, dir = '.dsh-meow', id = '', toRev = 0, reason = '', at = Date.now() } = {}) {
  if (!Number.isInteger(toRev) || toRev < 1) return { ok: false, error: 'toRev 要给正整数版本号' }
  const opened = readOpen(workspace, dir)
  if (!opened) return { ok: false, error: '这个工作区还没有记忆库' }
  let db
  try {
    if (!hasTable(opened, META) || !hasTable(opened, REVS)) return { ok: false, error: '没有这张专题页' }
    db = Meow.getDb(workspace, dir)
    db.p('BEGIN IMMEDIATE').run()
    const old = db.p(`SELECT * FROM ${META} WHERE id = ?`).get(String(id))
    if (!old) { db.p('ROLLBACK').run(); return { ok: false, error: '没有这张专题页' } }
    const target = db.p(`SELECT * FROM ${REVS} WHERE page_id = ? AND rev = ?`).get(String(id), toRev)
    if (!target) { db.p('ROLLBACK').run(); return { ok: false, error: `这张页没有 v${toRev}，没有回滚` } }
    const next = Number(old.current_rev) + 1
    const stamp = Number(at) || Date.now()
    const why = `回滚到 v${toRev}${reason ? `：${clean(reason, PAGE_REASON_MAX - 16)}` : ''}`
    db.p(`INSERT INTO ${REVS} (page_id, rev, title, claims_json, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(String(id), next, target.title, target.claims_json, why, stamp)
    db.p(`UPDATE ${META} SET current_rev = ?, updated_at = ? WHERE id = ?`).run(next, stamp, String(id))
    db.p('COMMIT').run()
    return { ok: true, id: String(id), currentRev: next, restoredFrom: toRev, title: String(target.title), reason: why }
  } catch (error) {
    if (db) { try { db.p('ROLLBACK').run() } catch {} }
    return { ok: false, error: `专题页没回滚成：${whyOf(error)}` }
  }
}

/** 给 memory_project 的短索引；不正文引用，不自行核验，所以只报版本与争点数。 */
export function projectPagesNote(pages = [], max = 3) {
  const list = Array.isArray(pages) ? pages : []
  if (list.length === 0) return ''
  const shown = list.slice(0, Math.max(1, max))
  const lines = ['专题页（人工维护，摘要非原始记忆）：']
  for (const p of shown) lines.push(`· ${p.id} ${clipText(p.title, 28)}（v${p.currentRev}，${p.points} 个争点${p.conflicts > 0 ? `，${p.conflicts} 处立场并存` : ''}）`)
  if (list.length > shown.length) lines.push(`…另有 ${list.length - shown.length} 张未列`)
  lines.push('查全文：macro-memory pages show <id> --cwd <工作区>（引证会实时核对）')
  return lines.join('\n')
}

const STATE_NOTE = { missing: '来源已找不到', inactive: '来源已停用', changed: '来源正文已变化，旧摘要需复核', 'evidence-changed': '来源证据等级已变化，旧摘要需复核' }

export function formatProjectPage(page) {
  if (!page) return ''
  const lines = [`专题页 ${page.id} · ${page.title}`, `项目：${page.project} · 主题：${page.topic} · v${page.currentRev}`]
  lines.push(page.stale > 0 ? `⚠ ${page.stale} 项引证已变化或失联：摘要是旧文字，不是现行结论；回滚只恢复摘要版本，不会让失效引证重新有效。` : '引证与保存时一致；这只是有依据的策展摘要，具体事实仍以原记忆为准。')
  const grouped = new Map()
  for (const claim of page.claims) {
    if (!grouped.has(claim.key)) grouped.set(claim.key, [])
    grouped.get(claim.key).push(claim)
  }
  for (const claims of grouped.values()) {
    const n = new Set(claims.map((c) => c.text)).size
    lines.push(`争点：${claims[0].key}${n > 1 ? `（${n} 种立场并存）` : ''}`)
    for (const claim of claims) {
      lines.push(`- ${claim.text}`)
      for (const c of claim.cites) {
        const status = c.state === 'current'
          ? `已核验等级：${evidenceLabel(c.grade)}${c.ref ? `；依据：${c.ref}` : ''}`
          : c.state === 'evidence-changed'
            ? `保存时等级为「${evidenceLabel(c.grade)}」，现在是「${evidenceLabel(c.currentGrade)}」；${STATE_NOTE[c.state]}`
            : STATE_NOTE[c.state] ?? c.state
        lines.push(`  引证 [${c.id}] ${status}`)
      }
    }
  }
  lines.push('只是明示保存的摘要；原文用 memory_read，改摘要用 pages save，改写原记忆不会自动重写本页。')
  return lines.join('\n')
}
