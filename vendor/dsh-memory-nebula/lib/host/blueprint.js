/**
 * 人造记忆蓝图：草稿、发布、树边。
 *
 * 设计边界：
 * - 草稿存在 nebula 自己的 sidecar（nebula.db）：未发布的东西还不是记忆，
 *   不该出现在召回里，也不该被 AI 读到。
 * - 发布才写各工作区的 `.dsh-meow/memory.db`：一行一条真实记忆，AI 立刻能检索、
 *   能修改；同时写 `memory_tree` 记录父子边，树结构因此对 AI 可见。
 * - 只写自己新建的行（memory_id 记在草稿节点上），不碰任何已有记忆。
 * - 例外是「借用」：节点标 adopt=1 时它引用一条已有记忆，发布只补 memory_tree 边，
 *   正文一个字都不改（那是人家的记忆，不是这张蓝图的产物）。
 */
import { DatabaseSync } from 'node:sqlite'
import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, basename, isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { getMeta, openStore, setMeta } from './store.js'
import { nebulaHome } from './sources.js'
import { LEVELS } from './adapters/meow.js'
import { cut } from './text.js'

export const NODE_LEVELS = LEVELS
const MAX_IMPORT_NODES = 2000
const MAX_CONTENT = 20000
const MAX_TITLE = 200

/** 新建蓝图的起点。id 是客户端与 HTTP 的稳定契约，name/description 只用于展示。 */
export const TEMPLATES = [
  {
    id: 'blank',
    name: '空白蓝图',
    description: '一张白纸，只放一个根节点，适合从第一条记忆开始写。',
    hint: '根节点会用蓝图名称作为项目名。',
    requiresProject: false,
    nodeCount: 1,
  },
  {
    id: 'project-profile',
    name: '项目画像',
    description: '根节点下按概览、结构、决策、运行、待办五段展开。',
    hint: '需要填写项目名；五段都是 project 层记忆。',
    requiresProject: true,
    nodeCount: 6,
  },
  {
    id: 'lesson-tree',
    name: '经验树',
    description: '把可复用经验、踩过的坑、纠正记录分成三支。',
    hint: '适合复盘一个项目后立刻沉淀。',
    requiresProject: false,
    nodeCount: 4,
  },
  {
    id: 'from-memory',
    name: '从记忆库导入',
    description: '把工作区里已有的记忆借成一棵树，发布时只补树边。',
    hint: '需要项目名和至少一条记忆。',
    requiresProject: true,
    nodeCount: 0,
  },
]

const now = () => Date.now()

/** 与 meow 的 newId 逐字一致：9 位 base36 时间戳 + 26 位 hex。 */
function newId(ts = Date.now()) {
  return ts.toString(36).padStart(9, '0') + '-' + randomUUID().replace(/-/g, '').slice(0, 26)
}

function bad(message, status = 400) {
  const err = new Error(message)
  err.status = status
  return err
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.round(n)))
}

function text(value, max) {
  const s = String(value ?? '').trim()
  return cut(s, max)
}

function keywordList(value) {
  const raw = Array.isArray(value) ? value : String(value ?? '').split(/[,，、\s]+/)
  const out = []
  for (const item of raw) {
    const s = text(item, 40)
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 13) break
  }
  return out
}

function levelOf(value) {
  const s = String(value ?? 'fact')
  return NODE_LEVELS.includes(s) ? s : 'fact'
}

function parseKeywords(raw) {
  try {
    const list = JSON.parse(String(raw ?? '[]'))
    return Array.isArray(list) ? list.map(String) : []
  } catch {
    return []
  }
}

// [0.62.11 · P1-2] 「重新发布把归档行激活」这条旧行为只对它自己造成的归档成立：
// 回滚把本图新建的行归档时在这里登记，发布时只对登记过的 id 复活；
// 人工/别处归档的记忆不许被一张蓝图悄悄拉回检索。
function archivedKey(blueprintId) {
  return `blueprint_archived:${String(blueprintId)}`
}
function archivedSetOf(blueprintId) {
  try {
    const parsed = JSON.parse(String(getMeta(archivedKey(blueprintId), '[]')))
    return new Set(Array.isArray(parsed) ? parsed.map(String) : [])
  } catch {
    return new Set()
  }
}
function markArchivedByBlueprint(blueprintId, memoryId) {
  const set = archivedSetOf(blueprintId)
  set.add(String(memoryId))
  setMeta(archivedKey(blueprintId), JSON.stringify([...set]))
}
function unmarkArchivedByBlueprint(blueprintId, memoryId) {
  const set = archivedSetOf(blueprintId)
  if (!set.delete(String(memoryId))) return
  setMeta(archivedKey(blueprintId), JSON.stringify([...set]))
}

// [0.62.11 · P1-2] 发布覆盖正文之前，先把旧正文落进 memory_revisions —— 那是
// memory_update(restore:N) 读的表。蓝图是第二个写者，不留底就等于把退路抹掉。
const REVISION_TABLE = 'memory_revisions'
// [local-patch 2026-12-16 P405] 蓝图发布是 memory_revisions 的第二个写者：
// 留底时也要把当时到期旁表写进 memory_revision_expiry，轮转时清掉孤儿快照。
const REVISION_EXPIRY_TABLE = 'memory_revision_expiry'
const EXPIRY_TABLE = 'memory_expiry'
function savePublishRevision(target, row, level, reason = 'blueprint-publish') {
  const body = String(row?.content ?? '')
  if (!row?.id || !body) return
  target.exec(`CREATE TABLE IF NOT EXISTS ${REVISION_TABLE} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL,
  level TEXT,
  title TEXT,
  content TEXT NOT NULL,
  reason TEXT,
  saved_at INTEGER NOT NULL
)`)
  const newest = target
    .prepare(`SELECT content FROM ${REVISION_TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 1`)
    .get(String(row.id))
  if (newest && String(newest.content ?? '') === body) return
  const inserted = target
    .prepare(`INSERT INTO ${REVISION_TABLE} (memory_id, level, title, content, reason, saved_at) VALUES (?,?,?,?,?,?)`)
    .run(String(row.id), level, String(row.title ?? ''), body, String(reason), Date.now())
  try {
    target.exec(`CREATE TABLE IF NOT EXISTS ${REVISION_EXPIRY_TABLE} (
  revision_id INTEGER PRIMARY KEY,
  memory_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0,
  hint TEXT,
  source TEXT,
  saved_at INTEGER NOT NULL DEFAULT 0
)`)
    target.exec(`CREATE INDEX IF NOT EXISTS ${REVISION_EXPIRY_TABLE}_memory ON ${REVISION_EXPIRY_TABLE}(memory_id, revision_id DESC)`)
    const revisionId = Number(inserted?.lastInsertRowid ?? 0)
    if (revisionId > 0) {
      const expiryExists = target.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(EXPIRY_TABLE)
      const exp = expiryExists
        ? target.prepare(`SELECT expires_at, hint, source, saved_at FROM ${EXPIRY_TABLE} WHERE memory_id = ?`).get(String(row.id))
        : null
      target
        .prepare(
          `INSERT OR REPLACE INTO ${REVISION_EXPIRY_TABLE} (revision_id, memory_id, expires_at, hint, source, saved_at) VALUES (?,?,?,?,?,?)`,
        )
        .run(
          revisionId,
          String(row.id),
          Number(exp?.expires_at ?? 0),
          String(exp?.hint ?? ''),
          String(exp?.source ?? ''),
          Number(exp?.saved_at ?? 0),
        )
    }
  } catch {
    // 到期快照写不进去时不拦发布，restore 会按旧留底口径保留现有到期。
  }
  target
    .prepare(
      `DELETE FROM ${REVISION_TABLE} WHERE memory_id = ? AND id NOT IN (SELECT id FROM ${REVISION_TABLE} WHERE memory_id = ? ORDER BY id DESC LIMIT 3)`,
    )
    .run(String(row.id), String(row.id))
  try {
    target
      .prepare(
        `DELETE FROM ${REVISION_EXPIRY_TABLE} WHERE memory_id = ? AND revision_id NOT IN (SELECT id FROM ${REVISION_TABLE} WHERE memory_id = ?)`,
      )
      .run(String(row.id), String(row.id))
  } catch {
    // 老库没有快照表时无需清理。
  }
}

// [local-patch 2026-12-16 P409] 槽位与到期是宏层按正文生成的旁表；蓝图直改正文时不归它重算，
// 但旧解读/旧提醒必须失效，否则 memory_read 会把上一版正文的槽位与到期印在新正文上。
// 发布快照带上当时的旁表行（没有就是 null），回滚恢复旧正文时一起还原；老快照没有这两项时保守清掉。
const SLOTS_TABLE = 'memory_slots'
const SLOTS_COLUMNS = ['memory_id', 'level', 'subject', 'event', 'time', 'conclusion', 'saved_at']
const EXPIRY_COLUMNS = ['memory_id', 'expires_at', 'hint', 'source', 'saved_at']
const ANCHORS_TABLE = 'memory_anchors'
const ANCHORS_COLUMNS = ['memory_id', 'quote', 'ref', 'hash', 'saved_at']
function tableExists(target, name) {
  try {
    return Boolean(target.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
  } catch {
    return false
  }
}
function sidecarOf(target, table, id) {
  try {
    if (!tableExists(target, table)) return null
    const row = target.prepare(`SELECT * FROM ${table} WHERE memory_id = ?`).get(String(id))
    return row ?? null
  } catch {
    return null
  }
}
function sidecarsOf(target, id) {
  return { slots: sidecarOf(target, SLOTS_TABLE, id), expiry: sidecarOf(target, EXPIRY_TABLE, id), anchors: sidecarOf(target, ANCHORS_TABLE, id) }
}
function restoreSidecar(target, table, columns, id, row) {
  try {
    if (!tableExists(target, table)) return
    target.prepare(`DELETE FROM ${table} WHERE memory_id = ?`).run(String(id))
    if (!row || typeof row !== 'object') return
    const present = new Set(
      target
        .prepare(`PRAGMA table_info(${table})`)
        .all()
        .map((c) => String(c.name)),
    )
    const keys = columns.filter((k) => present.has(k) && Object.prototype.hasOwnProperty.call(row, k))
    if (!keys.length) return
    target
      .prepare(`INSERT OR REPLACE INTO ${table} (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`)
      .run(...keys.map((k) => row[k]))
  } catch {
    // 旁表写不进去不拦发布/回滚；主正文已经恢复，旁表最坏是保持现状等宏层下次重写
  }
}
function restoreSidecars(target, id, snapshot) {
  restoreSidecar(target, SLOTS_TABLE, SLOTS_COLUMNS, id, snapshot?.slots ?? null)
  restoreSidecar(target, EXPIRY_TABLE, EXPIRY_COLUMNS, id, snapshot?.expiry ?? null)
  restoreSidecar(target, ANCHORS_TABLE, ANCHORS_COLUMNS, id, snapshot?.anchors ?? null)
}

// [local-patch 2026-12-13 P74] 蓝图发布是第二个往 meow 主表写正文的人（见 AGENTS.md 不变量 1），
// 但它原先只写 memory_revisions、不碰 memory_validity，于是 as_of 回溯看不到这次发布：
// 从没被工具改过的条目没有版本账，validityAt() 退成「当前正文」（历史被静默改写）；
// 被工具改过的条目开放区间还停在旧正文，as_of 在发布之后仍读到旧版（旧版被无限续命）。
// 这里按 meow 的同一套 schema 与语义补写：无账先补 baseline（改动前那一行）、
// 有开放区间先闭合，再开一版 reason='blueprint'。
const VALIDITY_TABLE = 'memory_validity'
const VALIDITY_FIELDS = [
  'id', 'level', 'title', 'content', 'keywords', 'project', 'subcategory', 'goal',
  'status', 'importance', 'corrected', 'source_session', 'hit_count',
  'created_at', 'updated_at', 'last_accessed_at',
]
const VALIDITY_SEMANTIC = [
  'content', 'title', 'status', 'importance', 'keywords', 'project',
  'subcategory', 'goal', 'corrected',
]
function ensureValidityTable(target) {
  target.exec(`CREATE TABLE IF NOT EXISTS ${VALIDITY_TABLE} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL,
  level TEXT,
  valid_from INTEGER NOT NULL,
  valid_until INTEGER,
  doc TEXT NOT NULL,
  reason TEXT,
  saved_at INTEGER NOT NULL
)`)
  target.exec(`CREATE INDEX IF NOT EXISTS ${VALIDITY_TABLE}_memory_from ON ${VALIDITY_TABLE}(memory_id, valid_from DESC, id DESC)`)
}
/** sqlite 原始行 → meow 的 fromRow 形状（keywords 解成数组、数字归一），版本账里存的就是这个形状。 */
function validityRowOf(level, row) {
  if (!row) return null
  return {
    id: String(row.id),
    level,
    title: row.title == null ? null : String(row.title),
    content: String(row.content ?? ''),
    importance: Number(row.importance ?? 1),
    keywords: Array.isArray(parseJson(row.keywords, [])) ? parseJson(row.keywords, []) : [],
    status: String(row.status ?? 'active'),
    corrected: Number(row.corrected ?? 0),
    project: row.project == null ? null : String(row.project),
    subcategory: row.subcategory == null ? null : String(row.subcategory),
    goal: row.goal == null ? null : String(row.goal),
    source_session: row.source_session == null ? null : String(row.source_session),
    hit_count: Number(row.hit_count ?? 0),
    created_at: Number(row.created_at) || 0,
    updated_at: Number(row.updated_at) || 0,
    last_accessed_at: row.last_accessed_at == null ? null : Number(row.last_accessed_at),
  }
}
function validityDocOf(row) {
  const doc = {}
  for (const key of VALIDITY_FIELDS) {
    if (row?.[key] !== void 0) doc[key] = row[key]
  }
  return JSON.stringify(doc)
}
function validityChanged(prior, next) {
  if (!prior || !next) return false
  return VALIDITY_SEMANTIC.some(
    (key) => JSON.stringify(prior[key] ?? null) !== JSON.stringify(next[key] ?? null),
  )
}
/** 调用方已在事务里：这里只发三条语句，不再自己 BEGIN。 */
function saveValidityChange(target, prior, next, now, reason = 'blueprint') {
  const want = String(prior?.id ?? '').trim()
  if (want === '') return false
  ensureValidityTable(target)
  const existing = target.prepare(`SELECT id FROM ${VALIDITY_TABLE} WHERE memory_id = ? LIMIT 1`).get(want)
  if (!existing) {
    const from = Math.min(Number(prior.created_at) || now, now)
    target
      .prepare(`INSERT INTO ${VALIDITY_TABLE} (memory_id, level, valid_from, valid_until, doc, reason, saved_at) VALUES (?,?,?,?,?,?,?)`)
      .run(want, String(prior.level ?? ''), from, now, validityDocOf(prior), 'baseline', now)
  } else {
    target.prepare(`UPDATE ${VALIDITY_TABLE} SET valid_until = ? WHERE memory_id = ? AND valid_until IS NULL`).run(now, want)
  }
  target
    .prepare(`INSERT INTO ${VALIDITY_TABLE} (memory_id, level, valid_from, valid_until, doc, reason, saved_at) VALUES (?,?,?,?,?,?,?)`)
    .run(want, String(next.level ?? prior.level ?? ''), now, null, validityDocOf(next), String(reason), now)
  return true
}

function parseJson(raw, fallback) {
  try {
    const value = JSON.parse(String(raw ?? ''))
    return value ?? fallback
  } catch {
    return fallback
  }
}

/** 整行指纹：键排序后哈希，用来分辨“发布后没动过”和“同一毫秒内被改过”。 */
function rowDigest(row) {
  const keys = Object.keys(row).sort()
  return createHash('sha256').update(JSON.stringify(keys.map((key) => [key, row[key]]))).digest('hex')
}

function rowToNode(row) {
  return {
    id: String(row.id),
    blueprintId: String(row.blueprint_id),
    parentId: row.parent_id == null ? null : String(row.parent_id),
    ord: Number(row.ord) || 0,
    title: String(row.title ?? ''),
    content: String(row.content ?? ''),
    level: String(row.level ?? 'fact'),
    importance: Number(row.importance) || 1,
    keywords: parseKeywords(row.keywords),
    project: row.project == null ? null : String(row.project),
    subcategory: row.subcategory == null ? null : String(row.subcategory),
    goal: row.goal == null ? null : String(row.goal),
    memoryId: row.memory_id == null ? null : String(row.memory_id),
    adopted: Number(row.adopt) === 1,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  }
}

function rowToBlueprint(row) {
  return {
    id: String(row.id),
    title: String(row.title),
    project: String(row.project ?? ''),
    workspace: String(row.workspace ?? ''),
    status: String(row.status ?? 'draft'),
    nodeCount: Number(row.node_count) || 0,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
    deletedAt: Number(row.deleted_at) || 0,
  }
}

/**
 * 蓝图内容指纹：预演时给客户端，真发布时带回来。
 * 不只依赖 updated_at：同一毫秒内的两次改动、或外部恢复快照，都要让旧预演失效。
 */
function revisionOf(bpRow, nodes) {
  const payload = {
    id: String(bpRow.id),
    title: String(bpRow.title ?? ''),
    project: String(bpRow.project ?? ''),
    workspace: String(bpRow.workspace ?? ''),
    status: String(bpRow.status ?? ''),
    updatedAt: Number(bpRow.updated_at) || 0,
    nodes: nodes
      .map((node) => ({
        id: node.id,
        parentId: node.parentId ?? null,
        ord: node.ord,
        title: node.title,
        content: node.content,
        level: node.level,
        importance: node.importance,
        keywords: node.keywords,
        project: node.project ?? null,
        subcategory: node.subcategory ?? null,
        goal: node.goal ?? null,
        memoryId: node.memoryId ?? null,
        adopted: node.adopted ? 1 : 0,
        updatedAt: Number(node.updatedAt) || 0,
      }))
      .sort((a, b) => String(a.id).localeCompare(String(b.id))),
  }
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16)
}

function staleRevision(revision) {
  const err = bad('蓝图在预演后已经改过了，请重新预演再发布', 409)
  err.code = 'BLUEPRINT_STALE'
  err.revision = revision
  return err
}

/**
 * 发布 journal：两个 SQLite 库没法一起原子提交，目标库提交后 sidecar 再失败
 * 就会留下「记忆写了、发布记录没落」的窗口。journal 在目标库提交之前落盘，
 * 下一次打开或下一次发布时按它核对：目标库真有一整批写入就补记 sidecar，
 * 没写成就把 journal 丢掉。它只在发布进行中存在，成功后立刻删除。
 */
function publishJournalPath() {
  return join(nebulaHome(), 'publish-journal.json')
}

function writePublishJournal(data) {
  const file = publishJournalPath()
  const tmp = `${file}.${process.pid}.tmp`
  mkdirSync(dirname(file), { recursive: true })
  try {
    writeFileSync(tmp, JSON.stringify(data), 'utf8')
    // 先落盘再改名：崩溃时要么看到旧 journal，要么看到完整的新 journal。
    const fd = openSync(tmp, 'r+')
    try {
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, file)
  } catch (err) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 临时文件可能都没建出来 */
    }
    throw err
  }
  return file
}

function removePublishJournal() {
  try {
    unlinkSync(publishJournalPath())
  } catch (err) {
    // 已经删掉是正常路径；其它删除失败也不该把一次成功发布说成失败，
    // 下次打开时看到发布记录还在，会再清一次。
    if (err?.code !== 'ENOENT') return false
  }
  return true
}

function readPublishJournal() {
  const file = publishJournalPath()
  if (!existsSync(file)) return null
  let raw = ''
  try {
    raw = readFileSync(file, 'utf8')
  } catch (err) {
    throw bad(`发布 journal 读不出来：${err?.message || err}`, 409)
  }
  let data = null
  try {
    data = JSON.parse(raw)
  } catch {
    throw bad('发布 journal 不是合法 JSON：先别重发，检查 memory-nebula/publish-journal.json', 409)
  }
  if (!data || data.v !== 1) throw bad('发布 journal 版本不认识：先别重发', 409)
  return { file, data }
}

/**
 * 无法重放的 journal 不静默删除：改名留在 memory-nebula 下，现场还能查。
 * 只有结构上已经不可能补齐的情况才走这里——字段不全、蓝图已被物理清除。
 * 目标库写入与 journal 对不上仍然抛 409，交给人工核对，不在这里吞掉。
 */
function quarantinePublishJournal(reason) {
  const file = publishJournalPath()
  if (!existsSync(file)) return null
  const target = `${file}.orphan-${now()}-${process.pid}.json`
  renameSync(file, target)
  return { file: target, reason }
}

/** 发布崩溃后的对账恢复；没有 journal 时不会碰数据库。 */
export function recoverPublishJournal() {
  if (!existsSync(publishJournalPath())) return { ok: true, recovered: false }
  const db = openStore()
  db.exec('PRAGMA busy_timeout = 5000')
  // 先拿 sidecar 写锁，再读 journal：正在发布的进程从 BEGIN IMMEDIATE 到删 journal
  // 一直持有这把锁，启动恢复必须等它结束。否则会把别人刚写下、目标库还没提交的
  // ready journal 当成“没写成”的空壳删掉，等对方真提交时反而没有证据可补。
  db.exec('BEGIN IMMEDIATE')
  let settled = false
  try {
    const entry = readPublishJournal()
    if (!entry) {
      db.exec('COMMIT')
      settled = true
      return { ok: true, recovered: false }
    }
    const j = entry.data
    const publishId = String(j.publishId || '')
    const blueprintId = String(j.blueprintId || '')
    const dbPath = String(j.dbPath || '')
    if (!publishId || !blueprintId || !dbPath) {
      db.exec('COMMIT')
      settled = true
      const orphan = quarantinePublishJournal('journal 缺少关键字段')
      return {
        ok: true,
        recovered: false,
        quarantined: Boolean(orphan),
        reason: 'journal 缺少关键字段',
        file: orphan?.file || null,
      }
    }
    const already = db.prepare('SELECT id FROM blueprint_publishes WHERE id = ?').get(publishId)
    if (already) {
      db.exec('COMMIT')
      settled = true
      removePublishJournal()
      return { ok: true, recovered: false, already: true, publishId }
    }
    if (!existsSync(dbPath)) {
      // 目标工作区库都没了，无法核验也无法补记；和蓝图被物理清除一样隔离留证，
      // 否则这份全局 journal 会让每一次 publishBlueprint 都先在这里 409。
      db.exec('COMMIT')
      settled = true
      const orphan = quarantinePublishJournal('目标记忆库不存在')
      return {
        ok: true,
        recovered: false,
        quarantined: Boolean(orphan),
        reason: '目标记忆库不存在',
        file: orphan?.file || null,
      }
    }
    const target = new DatabaseSync(dbPath)
    try {
      target.exec('PRAGMA busy_timeout = 5000')
      const written = Array.isArray(j.written) ? j.written : []
      if (!written.length) throw bad('发布 journal 没有记录写了哪些记忆', 409)
      // 目标库的整批写入是原子的：所有记忆 id 都在，才说明那次 COMMIT 真的落了。
      for (const item of written) {
        const level = levelOf(item?.level)
        const memoryId = String(item?.memoryId || '')
        if (!memoryId) throw bad('发布 journal 里的记忆 id 是空的', 409)
        if (!target.prepare(`SELECT id FROM ${level} WHERE id = ?`).get(memoryId)) {
          // 目标库没提交：sidecar 已经回滚，journal 只是上一次崩溃留下的空壳。
          db.exec('COMMIT')
          settled = true
          removePublishJournal()
          return { ok: true, recovered: false, discarded: true, publishId, reason: '目标库没有这次写入' }
        }
      }
      const edges = Array.isArray(j.edges) ? j.edges : []
      for (const edge of edges) {
        const found = target
          .prepare('SELECT 1 AS ok FROM memory_tree WHERE child_id = ? AND parent_id = ? AND blueprint_id = ?')
          .get(String(edge?.child_id ?? ''), String(edge?.parent_id ?? ''), blueprintId)
        if (!found) throw bad('目标库里的树边和发布 journal 对不上：先别重发，检查这张蓝图', 409)
      }
      // 回收站里的蓝图也要补记：目标库已经提交，历史不能因为 deleted_at 丢掉；
      // 只有物理清除（行都不在了）才隔离 journal，避免它堵死后续所有发布。
      const bp = db.prepare('SELECT id, COALESCE(deleted_at, 0) AS deleted_at FROM blueprints WHERE id = ?').get(blueprintId)
      if (!bp) {
        // 目标库已经提交，但蓝图被永久清掉了：sidecar 里没有可落的历史，
        // 也不该让这一份 journal 永远堵住后续发布。隔离留证，人工可查 orphan 文件。
        db.exec('COMMIT')
        settled = true
        const orphan = quarantinePublishJournal('蓝图已永久删除')
        return {
          ok: true,
          recovered: false,
          quarantined: Boolean(orphan),
          reason: '蓝图已永久删除',
          file: orphan?.file || null,
        }
      }
      const ts = Number(j.ts) || now()
      for (const item of Array.isArray(j.nodeMemory) ? j.nodeMemory : []) {
        const nodeId = String(item?.nodeId || '')
        const memoryId = String(item?.memoryId || '')
        if (!nodeId || !memoryId) continue
        db.prepare('UPDATE blueprint_nodes SET memory_id = ? WHERE id = ? AND blueprint_id = ?').run(memoryId, nodeId, blueprintId)
      }
      db.prepare("UPDATE blueprints SET status = 'published', updated_at = ? WHERE id = ?").run(ts, blueprintId)
      const detail = j.detail || { written, backup: { dbPath, edges, rows: j.rows || [] } }
      db.prepare(
        'INSERT INTO blueprint_publishes (id, blueprint_id, published_at, written, created, updated, linked, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        publishId,
        blueprintId,
        ts,
        written.length,
        Number(j.created) || 0,
        Number(j.updated) || 0,
        Number(j.linked) || written.length,
        JSON.stringify(detail),
      )
      db.exec('COMMIT')
      settled = true
      removePublishJournal()
      return { ok: true, recovered: true, publishId, published: written.length }
    } finally {
      try {
        target.close()
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    if (!settled) {
      try {
        db.exec('ROLLBACK')
      } catch {
        /* 事务可能已经自己结束了 */
      }
    }
    throw err
  }
}

export function listBlueprints() {
  const db = openStore()
  const rows = db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM blueprint_nodes n WHERE n.blueprint_id = b.id) AS node_count
       FROM blueprints b WHERE COALESCE(b.deleted_at, 0) = 0 ORDER BY b.updated_at DESC`,
    )
    .all()
  return rows.map(rowToBlueprint)
}

/** 回收站：只列软删除的蓝图，连带节点数，供“最近删除”面板恢复或永久删除。 */
export function listTrash() {
  const db = openStore()
  const rows = db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM blueprint_nodes n WHERE n.blueprint_id = b.id) AS node_count
       FROM blueprints b WHERE COALESCE(b.deleted_at, 0) > 0 ORDER BY b.deleted_at DESC`,
    )
    .all()
  return rows.map(rowToBlueprint)
}

export function createBlueprint(input = {}) {
  const title = text(input.title, MAX_TITLE) || '未命名蓝图'
  const project = text(input.project, 80)
  const workspace = text(input.workspace, 400)
  // [local-patch 2026-12-11 P2-3] 建草稿时先挡掉不可用的工作区，免得到发布才发现
  // 目标在盘根或系统目录（发布时 workspaceDbPath 还会再挡一次）。
  if (workspace) assertUsableWorkspace(workspace)
  const id = newId()
  const ts = now()
  openStore()
    .prepare(
      'INSERT INTO blueprints (id, title, project, workspace, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, title, project, workspace, 'draft', ts, ts)
  return getBlueprint(id)
}

/**
 * 从模板建一张蓝图：蓝图与所有节点在同一个事务里落盘，失败不会留下半张图。
 * 空白/项目画像/经验树只写草稿；从记忆库导入额外把已有记忆标成 borrow（adopt=1）。
 */
export function createFromTemplate(input = {}) {
  const templateId = text(input.template, 40) || 'blank'
  const tpl = TEMPLATES.find((item) => item.id === templateId)
  if (!tpl) throw bad(`未知模板：${templateId}`)
  const title = text(input.title, MAX_TITLE) || (templateId === 'blank' ? '未命名蓝图' : tpl.name)
  const project = text(input.project, 80)
  const workspace = text(input.workspace, 400)
  const dirName = safeDirName(input.dirName)
  if (tpl.requiresProject && !project) throw bad('这个模板需要项目名：先填项目，再创建。')
  if (workspace && !existsSync(workspace)) throw bad(`工作区不存在：${workspace}`, 400)

  let imported = []
  let skipped = []
  if (templateId === 'from-memory') {
    const ids = Array.isArray(input.memoryIds) ? input.memoryIds : []
    const memoryIds = []
    for (const raw of ids) {
      const id = text(raw, 80)
      if (id && !memoryIds.includes(id)) memoryIds.push(id)
      if (memoryIds.length >= MAX_IMPORT_NODES) break
    }
    if (memoryIds.length === 0) throw bad('从记忆库导入需要至少一条记忆')
    if (!workspace) throw bad('从记忆库导入需要先选工作区')
    const dbPath = workspaceDbPath(workspace, dirName)
    if (!existsSync(dbPath)) throw bad(`工作区里没有记忆库：${dbPath}`, 409)
    for (const memoryId of memoryIds) {
      const found = readMemoryAt(dbPath, memoryId)
      if (!found || String(found.row.status ?? '') === 'archived') {
        skipped.push(memoryId)
        continue
      }
      imported.push({ memoryId, ...found })
    }
    if (imported.length === 0) throw bad('选中的记忆都不在库里（可能已归档），没有可导入的内容', 409)
  }

  const projectRoot = cut(project || title, 80)
  const nodes = []
  const addNode = (node) => {
    nodes.push({
      parentId: null,
      ord: 0,
      title: '',
      content: '',
      level: 'fact',
      importance: 2,
      keywords: [],
      project: null,
      subcategory: null,
      goal: null,
      adopt: 0,
      memoryId: null,
      ...node,
    })
  }

  if (templateId === 'blank') {
    addNode({
      title: projectRoot || '项目根',
      content: `从这里开始，写下「${projectRoot || '这个项目'}」的第一条记忆。`,
      level: 'project',
      importance: 3,
      project: projectRoot || null,
    })
  } else if (templateId === 'project-profile') {
    addNode({
      title: project,
      content: `项目「${project}」的画像根节点：向下展开概览、结构、决策、运行与待办。`,
      level: 'project',
      importance: 3,
      project,
    })
    const sections = [
      ['overview', '项目概览', '这个项目是什么、服务谁、现在走到哪一步了。'],
      ['structure', '结构地图', '关键目录、模块、依赖和数据流分别在哪里。'],
      ['decisions', '关键决策', '做过哪些取舍，为什么选它，放弃了什么。'],
      ['ops', '运行与操作', '常用命令、部署方式、数据位置和容易踩的坑。'],
      ['todo', '待办与下一步', '接下来要做什么，卡在哪里，谁在等结果。'],
    ]
    for (const [subcategory, name, content] of sections) {
      addNode({
        title: name,
        content,
        level: 'project',
        importance: 2,
        project,
        subcategory,
        parentId: '__root__',
      })
    }
  } else if (templateId === 'lesson-tree') {
    addNode({
      title: `${projectRoot || title} 经验树`,
      content: '把可复用的经验、踩过的坑和纠正记录分开，下次遇到同类问题先看这里。',
      level: 'project',
      importance: 3,
      project: projectRoot || null,
    })
    const branches = [
      ['可复用经验', '哪些做法真的有效？写清触发条件、步骤和结果。'],
      ['踩过的坑', '什么地方失败过？当时的症状、根因和绕过办法。'],
      ['纠正记录', '主人纠正过我什么？原来的错误判断和新的准则。'],
    ]
    for (const [name, content] of branches) {
      addNode({
        title: name,
        content,
        level: 'lesson',
        importance: 2,
        project: projectRoot || null,
        parentId: '__root__',
      })
    }
  } else {
    addNode({
      title: `${project} 记忆树`,
      content: `从工作区记忆库借来的记忆，共 ${imported.length} 条；发布时只补父子边，不改原文。`,
      level: 'project',
      importance: 3,
      project,
    })
    for (const item of imported) {
      const row = item.row
      const body = String(row.content ?? '')
      addNode({
        title: String(row.title ?? '') || cut(body, 40),
        content: body,
        level: item.level,
        importance: clampInt(row.importance, 1, 4, 2),
        keywords: parseKeywords(row.keywords),
        project: row.project == null ? null : String(row.project),
        subcategory: row.subcategory == null ? null : String(row.subcategory),
        goal: row.goal == null ? null : String(row.goal),
        parentId: '__root__',
        adopt: 1,
        memoryId: item.memoryId,
      })
    }
  }

  const db = openStore()
  const id = newId()
  const ts = now()
  const rootId = nodes[0].id || newId(ts)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'INSERT INTO blueprints (id, title, project, workspace, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, title, project, workspace, 'draft', ts, ts)
    const insert = db.prepare(
      `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance,
       keywords, project, subcategory, goal, adopt, memory_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    nodes.forEach((node, index) => {
      const nodeId = node.id || (index === 0 ? rootId : newId(ts + index))
      const parentId = node.parentId === '__root__' ? rootId : null
      insert.run(
        nodeId,
        id,
        parentId,
        Number(node.ord) || 0,
        text(node.title, MAX_TITLE) || cut(text(node.content, MAX_TITLE), 40) || '未命名节点',
        text(node.content, MAX_CONTENT),
        levelOf(node.level),
        clampInt(node.importance, 1, 4, 2),
        JSON.stringify(keywordList(node.keywords)),
        node.project == null ? null : text(node.project, 80) || null,
        node.subcategory == null ? null : text(node.subcategory, 40) || null,
        node.goal == null ? null : text(node.goal, 400) || null,
        node.adopt ? 1 : 0,
        node.memoryId == null ? null : String(node.memoryId),
        ts,
        ts,
      )
    })
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ...getBlueprint(id), skipped }
}

export function updateBlueprint(id, input = {}) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row || Number(row.deleted_at) > 0) throw bad('蓝图不存在或已删除', 404)
  const title = input.title === undefined ? String(row.title) : text(input.title, MAX_TITLE) || String(row.title)
  const project = input.project === undefined ? String(row.project ?? '') : text(input.project, 80)
  const workspace = input.workspace === undefined ? String(row.workspace ?? '') : text(input.workspace, 400)
  // 已发布节点里的 memory_id 属于旧工作区；直接换库会让下一次发布在新库里查不到它们。
  // 这不是可自动修复的冲突：要么留在原库，要么新建一张蓝图重新收编。
  if (workspace !== String(row.workspace ?? '')) {
    const pinned = db
      .prepare('SELECT 1 AS n FROM blueprint_nodes WHERE blueprint_id = ? AND memory_id IS NOT NULL LIMIT 1')
      .get(String(id))
    if (pinned || String(row.status || '') === 'published') {
      const err = bad('这张蓝图已经发布过，工作区不能直接换；要换目标请新建一张蓝图重新收编。', 409)
      err.code = 'BLUEPRINT_WORKSPACE_LOCKED'
      throw err
    }
  }
  db.prepare('UPDATE blueprints SET title = ?, project = ?, workspace = ?, updated_at = ? WHERE id = ?').run(
    title,
    project,
    workspace,
    now(),
    String(id),
  )
  return getBlueprint(id)
}

/** 软删除：只打回收站标记，节点、父子边与发布历史都留着，恢复才不丢东西。 */
export function deleteBlueprint(id) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row) throw bad('蓝图不存在', 404)
  if (Number(row.deleted_at) > 0) {
    return { ok: true, id: String(id), trashed: true, deletedAt: Number(row.deleted_at), already: true }
  }
  const ts = now()
  db.prepare('UPDATE blueprints SET deleted_at = ?, updated_at = ? WHERE id = ?').run(ts, ts, String(id))
  return { ok: true, id: String(id), trashed: true, deletedAt: ts }
}

/** 从回收站恢复：节点与发布历史原样还在，只需把标记清掉。 */
export function restoreBlueprintFromTrash(id) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row) throw bad('蓝图不存在', 404)
  if (!(Number(row.deleted_at) > 0)) throw bad('这张蓝图不在回收站里', 409)
  db.prepare('UPDATE blueprints SET deleted_at = 0, updated_at = ? WHERE id = ?').run(now(), String(id))
  return getBlueprint(id)
}

/** 发布历史里的目标库路径必须仍在蓝图工作区里，且文件名只能是 memory.db。 */
function safePublishedDbPath(workspace, dbPath) {
  const ws = String(workspace || '').trim()
  const file = String(dbPath || '').trim()
  if (!ws || !file) return ''
  try {
    const root = resolve(ws)
    const full = resolve(file)
    if (basename(full).toLowerCase() !== 'memory.db') return ''
    const rel = relative(root, full)
    if (!rel || rel.startsWith('..') || isAbsolute(rel)) return ''
    const parts = rel.split(sep)
    if (parts.length !== 2 || !parts[0] || parts[1].toLowerCase() !== 'memory.db') return ''
    return workspaceDbPath(ws, parts[0])
  } catch {
    return ''
  }
}

/** 一次发布只记一个目标库；同一张蓝图换过目录重发时，要逐个库清边。 */
function publishedDbPaths(row) {
  const db = openStore()
  const found = new Set()
  for (const item of db.prepare('SELECT detail FROM blueprint_publishes WHERE blueprint_id = ?').all(String(row.id))) {
    const parsed = parseJson(item.detail, null)
    const backup = parsed && !Array.isArray(parsed) ? parsed.backup : null
    const safe = safePublishedDbPath(row.workspace, backup?.dbPath)
    if (safe) found.add(safe)
  }
  // 老版本发布没有 backup；默认目录仍可能是它的落点。按 blueprint_id 删只会命中本图。
  try {
    const fallback = safePublishedDbPath(row.workspace, workspaceDbPath(row.workspace, '.dsh-meow'))
    if (fallback) found.add(fallback)
  } catch {
    /* 工作区不可用时没有可清的目标库 */
  }
  return [...found]
}

/**
 * 永久删除前清掉目标库里的树边。记忆行本身保留（界面承诺“已发布记忆不删”），
 * 只删这张图对树的所有权；目标库被锁或损坏时记入 skipped，调用方据此拒绝永久删除，
 * 避免留下无法重试的孤儿边。
 */
function cleanupPublishedEdges(row) {
  const cleaned = []
  const skipped = []
  for (const dbPath of publishedDbPaths(row)) {
    if (!existsSync(dbPath)) continue
    let target
    try {
      target = new DatabaseSync(dbPath)
      target.exec('PRAGMA busy_timeout = 5000')
      target.exec('BEGIN IMMEDIATE')
      const hasTree = target
        .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'memory_tree'")
        .get()
      if (!hasTree) {
        target.exec('ROLLBACK')
        continue
      }
      const info = target.prepare('DELETE FROM memory_tree WHERE blueprint_id = ?').run(String(row.id))
      target.exec('COMMIT')
      cleaned.push({ dbPath, edges: Number(info.changes) || 0 })
    } catch (err) {
      try {
        target?.exec('ROLLBACK')
      } catch {
        /* 事务没开成时回滚也会抛，忽略 */
      }
      skipped.push({ dbPath, reason: String(err?.message || err) })
    } finally {
      try {
        target?.close()
      } catch {
        /* ignore */
      }
    }
  }
  return { cleaned, skipped }
}

/** 永久删除只对回收站里的蓝图开放，且把节点与发布历史一起清掉。 */
export function purgeBlueprint(id) {
  const db = openStore()
  db.exec('BEGIN IMMEDIATE')
  try {
    // 状态检查放进事务：另一个进程刚把它恢复时，这里必须拒绝硬删。
    const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
    if (!row) throw bad('蓝图不存在', 404)
    if (!(Number(row.deleted_at) > 0)) throw bad('只有回收站里的蓝图才能永久删除', 409)
    // 先清目标库的树边，再删 sidecar。清不干净就整笔拒绝，蓝图留在回收站里可重试；
    // 不能带着孤儿树边把记录删掉，否则用户连重试的入口都没有了。
    const edgeCleanup = cleanupPublishedEdges(row)
    if (edgeCleanup.skipped.length > 0) {
      const detail = edgeCleanup.skipped.map((item) => item.dbPath).join('、')
      throw bad(`有 ${edgeCleanup.skipped.length} 个目标库的树边没清掉，先别永久删除：${detail}`, 409)
    }
    db.prepare('DELETE FROM blueprint_publishes WHERE blueprint_id = ?').run(String(id))
    db.prepare('DELETE FROM blueprint_nodes WHERE blueprint_id = ?').run(String(id))
    db.prepare('DELETE FROM blueprints WHERE id = ?').run(String(id))
    db.exec('COMMIT')
    return { ok: true, id: String(id), purged: true, edgeCleanup }
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
}

export function getBlueprint(id) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row || Number(row.deleted_at) > 0) throw bad('蓝图不存在或已删除', 404)
  const nodes = db
    .prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ? ORDER BY ord ASC, created_at ASC')
    .all(String(id))
    .map(rowToNode)
  return {
    blueprint: {
      id: String(row.id),
      title: String(row.title),
      project: String(row.project ?? ''),
      workspace: String(row.workspace ?? ''),
      status: String(row.status ?? 'draft'),
      createdAt: Number(row.created_at) || 0,
      updatedAt: Number(row.updated_at) || 0,
    },
    nodes,
  }
}

export function duplicateBlueprint(id, input = {}) {
  const db = openStore()
  const src = getBlueprint(id)
  const title = text(input.title, MAX_TITLE) || `${src.blueprint.title}（副本）`
  const copyId = newId()
  const ts = now()
  const idMap = new Map()
  for (const n of src.nodes) idMap.set(n.id, newId(ts + idMap.size))
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'INSERT INTO blueprints (id, title, project, workspace, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(copyId, title, src.blueprint.project, src.blueprint.workspace, 'draft', ts, ts)
    const ins = db.prepare(
      `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance,
       keywords, project, subcategory, goal, adopt, memory_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
    )
    for (const n of src.nodes) {
      // 副本是草稿：借来的节点在这里落成普通节点，发布时不会去动原记忆的树边
      ins.run(
        idMap.get(n.id),
        copyId,
        n.parentId ? idMap.get(n.parentId) ?? null : null,
        n.ord,
        n.title,
        n.content,
        n.level,
        n.importance,
        JSON.stringify(n.keywords || []),
        n.project ?? null,
        n.subcategory ?? null,
        n.goal ?? null,
        ts,
        ts,
      )
    }
    db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, copyId)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return getBlueprint(copyId)
}

export function exportBlueprint(id) {
  const src = getBlueprint(id)
  return {
    format: 'dsh-memory-nebula/blueprint',
    version: 1,
    title: src.blueprint.title,
    project: src.blueprint.project,
    exportedAt: now(),
    // 只带结构：借来的记忆与已发布状态不导出，导入后是一张干净的草稿
    nodes: src.nodes.map((n) => ({
      id: n.id,
      parentId: n.parentId,
      ord: n.ord,
      title: n.title,
      content: n.content,
      level: n.level,
      importance: n.importance,
      keywords: n.keywords,
      project: n.project,
      subcategory: n.subcategory,
      goal: n.goal,
    })),
  }
}

export function importBlueprint(payload = {}, input = {}) {
  const list = Array.isArray(payload.nodes) ? payload.nodes : []
  if (!list.length) throw bad('这份文件里没有节点')
  if (list.length > MAX_IMPORT_NODES) throw bad(`节点太多：一次最多导入 ${MAX_IMPORT_NODES} 个`)
  const db = openStore()
  const title = text(input.title ?? payload.title, MAX_TITLE) || '导入的蓝图'
  const project = text(input.project ?? payload.project, 80)
  const ts = now()
  const id = newId()
  const idMap = new Map()
  const cleaned = []
  list.forEach((raw, i) => {
    const n = raw && typeof raw === 'object' ? raw : {}
    const body = text(n.content, MAX_CONTENT)
    const head = text(n.title, MAX_TITLE)
    if (!body && !head) return
    const node = {
      key: String(n.id ?? i),
      parentKey: n.parentId === undefined || n.parentId === null ? null : String(n.parentId),
      ord: clampInt(n.ord, 0, 100000, i),
      title: head || cut(body, 40),
      content: body || head,
      level: levelOf(n.level),
      importance: clampInt(n.importance, 1, 4, 2),
      keywords: keywordList(n.keywords),
      project: text(n.project, 80) || null,
      subcategory: text(n.subcategory, 40) || null,
      goal: text(n.goal, 400) || null,
    }
    if (idMap.has(node.key)) {
      const err = bad(`导入文件里有重复的节点 id：${cut(node.key, 120)}`)
      err.code = 'BLUEPRINT_IMPORT_DUPLICATE_ID'
      throw err
    }
    idMap.set(node.key, newId(ts + cleaned.length))
    cleaned.push(node)
  })
  if (!cleaned.length) throw bad('节点都缺正文和标题，没东西可导入')
  const byKey = new Map(cleaned.map((n) => [n.key, n]))
  const visiting = new Set()
  const done = new Set()
  const visit = (key) => {
    if (done.has(key)) return
    if (visiting.has(key)) {
      const err = bad(`导入文件里的父子关系有环：${cut(key, 120)}`)
      err.code = 'BLUEPRINT_IMPORT_CYCLE'
      throw err
    }
    visiting.add(key)
    const parentKey = byKey.get(key)?.parentKey
    if (parentKey && byKey.has(parentKey)) visit(parentKey)
    visiting.delete(key)
    done.add(key)
  }
  for (const n of cleaned) visit(n.key)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare(
      'INSERT INTO blueprints (id, title, project, workspace, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(id, title, project, '', 'draft', ts, ts)
    const ins = db.prepare(
      `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance,
       keywords, project, subcategory, goal, adopt, memory_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
    )
    for (const n of cleaned) {
      ins.run(
        idMap.get(n.key),
        id,
        n.parentKey && idMap.get(n.parentKey) ? idMap.get(n.parentKey) : null,
        n.ord,
        n.title,
        n.content,
        n.level,
        n.importance,
        JSON.stringify(n.keywords),
        n.project,
        n.subcategory,
        n.goal,
        ts,
        ts,
      )
    }
    db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, id)
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return getBlueprint(id)
}

export function upsertNode(blueprintId, input = {}) {
  const db = openStore()
  const bp = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bp) throw bad('蓝图不存在', 404)
  const id = input.id ? String(input.id) : newId()
  const existing = input.id ? db.prepare('SELECT * FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?').get(id, String(blueprintId)) : null
  const expectedVersion =
    existing && input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== null && input.expectedUpdatedAt !== ''
      ? Number(input.expectedUpdatedAt)
      : null
  const hasVersionLock = Number.isFinite(expectedVersion) && expectedVersion > 0
  const versionConflict = (row) => {
    const conflict = bad('这个节点已在另一处更新，请先处理冲突再保存', 409)
    conflict.code = 'BLUEPRINT_CONFLICT'
    conflict.current = rowToNode(row)
    return conflict
  }
  // 客户端拿的是上次读到的版本；不等就说明另一处已经改过。只做“拒绝 + 把当前值带回去”，
  // 不替用户猜该合并谁——静默 last-write-wins 才是真正会丢内容的那条路。
  if (hasVersionLock && Number(existing.updated_at) !== expectedVersion) throw versionConflict(existing)
  if (existing && Number(existing.adopt) === 1) {
    // 借来的节点：正文归记忆库，蓝图只能改它挂在哪儿。
    const touchesContent = ['content', 'title', 'level', 'importance', 'keywords', 'project', 'subcategory', 'goal'].some(
      (k) => input[k] !== undefined,
    )
    if (touchesContent) throw bad('这是从记忆库借来的节点：正文请到记忆库里改，蓝图这边只能挪位置')
  }
  const content = text(input.content ?? existing?.content, MAX_CONTENT)
  if (!content) throw bad('节点正文不能为空')
  const title = text(input.title ?? existing?.title, MAX_TITLE) || cut(content, 40)
  const level = levelOf(input.level ?? existing?.level)
  const parentId =
    input.parentId === undefined ? (existing?.parent_id ?? null) : input.parentId === null || input.parentId === '' ? null : String(input.parentId)
  if (parentId && parentId === id) throw bad('节点不能把自己当父节点')
  if (parentId) {
    const parent = db.prepare('SELECT blueprint_id FROM blueprint_nodes WHERE id = ?').get(parentId)
    if (!parent || String(parent.blueprint_id) !== String(blueprintId)) throw bad('父节点不属于这张蓝图')
    // 往上走一趟：父若是自己的子孙，挂上去就成环了。
    let cursor = parentId
    for (let i = 0; cursor && i < 1000; i++) {
      if (cursor === id) throw bad('不能把节点挂到自己的子孙下面')
      const up = db.prepare('SELECT parent_id FROM blueprint_nodes WHERE id = ?').get(cursor)
      cursor = up && up.parent_id ? String(up.parent_id) : null
    }
  }
  const baseTs = now()
  // updated_at 同时充当乐观锁版本：同一毫秒内连改两次也要产生新值，否则后一次会拿旧版本通过。
  const ts = existing ? Math.max(baseTs, Number(existing.updated_at) + 1) : baseTs
  const fields = {
    id,
    blueprint_id: String(blueprintId),
    parent_id: parentId,
    ord: clampInt(input.ord ?? existing?.ord, 0, 100000, 0),
    title,
    content,
    level,
    importance: clampInt(input.importance ?? existing?.importance, 1, 4, 2),
    keywords: JSON.stringify(keywordList(input.keywords ?? parseKeywords(existing?.keywords))),
    project: input.project === undefined ? (existing?.project ?? null) : text(input.project, 80) || null,
    subcategory: input.subcategory === undefined ? (existing?.subcategory ?? null) : text(input.subcategory, 40) || null,
    goal: input.goal === undefined ? (existing?.goal ?? null) : text(input.goal, 400) || null,
    updated_at: ts,
  }
  if (existing) {
    // 真正的并发闸门放在 UPDATE 的 WHERE 里：两个进程同时读到旧版本时，
    // 只有一个能改到行，另一个 changes=0，再拿当前行回 409。
    const info = db
      .prepare(
        `UPDATE blueprint_nodes SET parent_id = ?, ord = ?, title = ?, content = ?, level = ?, importance = ?,
         keywords = ?, project = ?, subcategory = ?, goal = ?, updated_at = ?
         WHERE id = ? AND blueprint_id = ?${hasVersionLock ? ' AND updated_at = ?' : ''}`,
      )
      .run(
        fields.parent_id,
        fields.ord,
        fields.title,
        fields.content,
        fields.level,
        fields.importance,
        fields.keywords,
        fields.project,
        fields.subcategory,
        fields.goal,
        fields.updated_at,
        id,
        String(blueprintId),
        ...(hasVersionLock ? [expectedVersion] : []),
      )
    if (hasVersionLock && info.changes === 0) {
      const current = db.prepare('SELECT * FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?').get(id, String(blueprintId))
      if (current) throw versionConflict(current)
      throw bad('节点不存在', 404)
    }
  } else {
    db.prepare(
      `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance,
       keywords, project, subcategory, goal, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      fields.id,
      fields.blueprint_id,
      fields.parent_id,
      fields.ord,
      fields.title,
      fields.content,
      fields.level,
      fields.importance,
      fields.keywords,
      fields.project,
      fields.subcategory,
      fields.goal,
      ts,
      ts,
    )
  }
  db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, String(blueprintId))
  return getBlueprint(blueprintId)
}

export function deleteNode(blueprintId, nodeId) {
  const db = openStore()
  // 子节点上提一层，避免删中间节点时整棵子树消失得无影无踪。
  const target = db.prepare('SELECT parent_id FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?').get(String(nodeId), String(blueprintId))
  if (!target) throw bad('节点不存在', 404)
  db.prepare('UPDATE blueprint_nodes SET parent_id = ? WHERE parent_id = ? AND blueprint_id = ?').run(
    target.parent_id ?? null,
    String(nodeId),
    String(blueprintId),
  )
  db.prepare('DELETE FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?').run(String(nodeId), String(blueprintId))
  db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(now(), String(blueprintId))
  return getBlueprint(blueprintId)
}

/**
 * 用一份完整节点快照恢复蓝图——给编辑器的撤销/重做用。
 *
 * 和逐节点 upsert 的区别：这里允许把已删除的普通节点按原 id 放回去，
 * 所以父子边能完整复原；借来的节点不重建（记忆可能已不在），只在原行存在时挪位置。
 */
export function restoreBlueprint(blueprintId, input = {}) {
  const db = openStore()
  const bp = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bp) throw bad('蓝图不存在', 404)
  if (!Array.isArray(input.nodes)) throw bad('恢复快照需要 nodes')

  const snapshot = input.nodes.map((node, index) => {
    const id = text(node && node.id, 80)
    if (!id) throw bad(`快照第 ${index + 1} 个节点缺 id`)
    return {
      id,
      parentId: node.parentId == null || node.parentId === '' ? null : String(node.parentId),
      ord: clampInt(node.ord, 0, 100000, index),
      title: text(node.title, MAX_TITLE),
      content: text(node.content, MAX_CONTENT),
      level: levelOf(node.level),
      importance: clampInt(node.importance, 1, 4, 2),
      keywords: keywordList(node.keywords),
      project: text(node.project, 80) || null,
      subcategory: text(node.subcategory, 40) || null,
      goal: text(node.goal, 400) || null,
      createdAt: Number(node.createdAt) || 0,
      adopted: node.adopted === true || Number(node.adopt) === 1,
    }
  })
  if (snapshot.length > 5000) throw bad('快照节点太多')

  const byId = new Map()
  for (const node of snapshot) {
    if (byId.has(node.id)) throw bad(`快照里有重复节点：${node.id}`)
    if (!node.content) throw bad(`节点正文不能为空：${node.id}`)
    byId.set(node.id, node)
  }
  for (const node of snapshot) {
    if (node.parentId && !byId.has(node.parentId)) throw bad(`父节点不在快照里：${node.id}`)
    if (node.parentId === node.id) throw bad('节点不能把自己当父节点')
    let cursor = node.parentId
    for (let i = 0; cursor && i <= snapshot.length; i++) {
      if (cursor === node.id) throw bad('快照里的父子关系成环了')
      cursor = byId.get(cursor)?.parentId ?? null
    }
  }

  const current = db.prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ?').all(String(blueprintId))
  const currentById = new Map(current.map((row) => [String(row.id), row]))
  for (const node of snapshot) {
    const existing = currentById.get(node.id)
    if (!existing && node.adopted) throw bad(`借来的节点已不存在，不能按快照恢复：${node.title || node.id}`)
  }

  const ts = now()
  db.exec('BEGIN IMMEDIATE')
  try {
    const del = db.prepare('DELETE FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?')
    for (const row of current) {
      if (!byId.has(String(row.id))) del.run(String(row.id), String(blueprintId))
    }
    for (const node of snapshot) {
      const existing = currentById.get(node.id)
      if (existing) {
        if (Number(existing.adopt) === 1) {
          // 借来的记忆正文归记忆库，撤销也只能恢复它挂在哪儿。
          db.prepare('UPDATE blueprint_nodes SET parent_id = ?, ord = ?, updated_at = ? WHERE id = ? AND blueprint_id = ?').run(
            node.parentId,
            node.ord,
            ts,
            node.id,
            String(blueprintId),
          )
        } else {
          db.prepare(
            `UPDATE blueprint_nodes SET parent_id = ?, ord = ?, title = ?, content = ?, level = ?, importance = ?,
             keywords = ?, project = ?, subcategory = ?, goal = ?, updated_at = ? WHERE id = ? AND blueprint_id = ?`,
          ).run(
            node.parentId,
            node.ord,
            node.title || cut(node.content, 40),
            node.content,
            node.level,
            node.importance,
            JSON.stringify(node.keywords),
            node.project,
            node.subcategory,
            node.goal,
            ts,
            node.id,
            String(blueprintId),
          )
        }
      } else {
        db.prepare(
          `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance,
           keywords, project, subcategory, goal, adopt, memory_id, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?, ?)`,
        ).run(
          node.id,
          String(blueprintId),
          node.parentId,
          node.ord,
          node.title || cut(node.content, 40),
          node.content,
          node.level,
          node.importance,
          JSON.stringify(node.keywords),
          node.project,
          node.subcategory,
          node.goal,
          node.createdAt || ts,
          ts,
        )
      }
    }
    db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, String(blueprintId))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return getBlueprint(blueprintId)
}

/** 同层排序：和上/下一个兄弟换位，整层重排成 0..n-1，顺手消掉并列 ord 与空洞。 */
export function moveNode(blueprintId, input = {}) {
  const db = openStore()
  const id = String(input.id || '')
  const direction = input.direction === 'down' ? 'down' : 'up'
  const nodes = db.prepare('SELECT id, parent_id, ord, created_at FROM blueprint_nodes WHERE blueprint_id = ?').all(String(blueprintId))
  const target = nodes.find((n) => String(n.id) === id)
  if (!target) throw bad('节点不存在', 404)
  const keyOf = (v) => (v ? String(v) : '')
  const siblings = nodes
    .filter((n) => keyOf(n.parent_id) === keyOf(target.parent_id))
    .sort((a, b) => Number(a.ord) - Number(b.ord) || Number(a.created_at) - Number(b.created_at))
  const index = siblings.findIndex((n) => String(n.id) === id)
  const swapAt = direction === 'up' ? index - 1 : index + 1
  if (index < 0 || swapAt < 0 || swapAt >= siblings.length) {
    return { ok: true, moved: false, reason: direction === 'up' ? '已经在最前了' : '已经在最后了', ...getBlueprint(blueprintId) }
  }
  const reordered = siblings.slice()
  ;[reordered[index], reordered[swapAt]] = [reordered[swapAt], reordered[index]]
  const ts = now()
  const update = db.prepare('UPDATE blueprint_nodes SET ord = ?, updated_at = ? WHERE id = ?')
  db.exec('BEGIN IMMEDIATE')
  try {
    reordered.forEach((n, i) => update.run(i, ts, String(n.id)))
    db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, String(blueprintId))
    db.exec('COMMIT')
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  }
  return { ok: true, moved: true, ...getBlueprint(blueprintId) }
}

/** 拓扑序：父先于子；同一层按 ord。孤岛（父不存在）当根处理。 */
function orderNodes(nodes) {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const children = new Map()
  const roots = []
  for (const n of nodes) {
    const parent = n.parentId && byId.has(n.parentId) ? n.parentId : null
    if (!parent) {
      roots.push(n)
      continue
    }
    const list = children.get(parent) ?? []
    list.push(n)
    children.set(parent, list)
  }
  const out = []
  const seen = new Set()
  const walk = (n, depth) => {
    if (seen.has(n.id)) return
    seen.add(n.id)
    out.push({ node: n, depth })
    for (const child of (children.get(n.id) ?? []).sort((a, b) => a.ord - b.ord || a.createdAt - b.createdAt)) {
      walk(child, depth + 1)
    }
  }
  for (const root of roots.sort((a, b) => a.ord - b.ord || a.createdAt - b.createdAt)) walk(root, 0)
  for (const n of nodes) walk(n, 0)
  return out
}

function tableColumns(db, level) {
  return new Set(db.prepare(`PRAGMA table_info(${level})`).all().map((c) => String(c.name)))
}

/**
 * Windows 的设备名不是普通文件名：`CON`、`NUL`、`COM1` 这些名字会被
 * Win32 设备层截走，`name.` / `name ` 又会在落盘时被系统悄悄去掉尾点或尾空格。
 * 蓝图可能跨机器迁移，所以这里按 Windows 规则统一收紧，不按当前平台放行。
 */
const WIN_RESERVED = /^(con|prn|aux|nul|clock\$|conin\$|conout\$|com[1-9]|lpt[1-9])(?:\.|$)/i

function reservedDirName(value) {
  const raw = String(value ?? '')
  if (/[. ]$/.test(raw)) return '结尾不能是点或空格'
  if (/[\x00-\x1f\x7f]/.test(raw)) return '不能带控制字符'
  if (WIN_RESERVED.test(raw)) return '不能用 Windows 保留设备名'
  return ''
}

/**
 * 工作区记忆库路径的唯一入口。
 *
 * `dirName` 是配置里的「目录名」，不是路径：一旦放 `/`、`\`、`..` 或盘符进来，
 * `join(workspace, dirName, 'memory.db')` 就会跑出工作区，甚至打开另一张库。
 * 这里先按目录名收口，再用 `relative` 复核解析结果仍在工作区内；发布、预演、
 * 候选检索、收编、树读取都必须走这一处，避免各写各的拼接。
 */
function safeDirName(value) {
  const rawName = String(value ?? '')
  const name = text(value, 80) || '.dsh-meow'
  const reserved = (rawName.trim() ? reservedDirName(rawName) : '') || reservedDirName(name)
  if (reserved) throw bad(`记忆目录名不合法：${reserved}`, 400)
  if (
    name === '.' ||
    name === '..' ||
    isAbsolute(name) ||
    /[\\/]/.test(name) ||
    /[\x00-\x1f\x7f:*?"<>|]/.test(name)
  ) {
    throw bad('记忆目录名不合法：只能是工作区下的一个目录名，不能带路径分隔符', 400)
  }
  return name
}

function realWorkspaceRoot(workspace) {
  const abs = assertUsableWorkspace(workspace)
  let real = abs
  try {
    real = realpathSync.native(abs)
  } catch (err) {
    if (err?.code !== 'ENOENT') throw err
  }
  if (real === parse(real).root || systemDirBlocked(real)) {
    throw bad(`记忆库不能放在盘根或系统目录：${real}`, 400)
  }
  return real
}

function linkedDbTarget(shown, kind) {
  return bad(`记忆库${kind}不能是符号链接或目录联接：${shown}`, 400)
}

function workspaceDbPath(workspace, dirName) {
  // [local-patch 2026-12-11 P2-3] workspace 来自请求体，以前只挡 dirName 跑出工作区，
  // 工作区本身可以是盘根或系统目录。发布是要往里写 memory.db 的，目标必须先过一道。
  // 词法围栏之后还要按真实路径复核：工作区里的目录联接或文件符号链接能越出工作区。
  const ws = realWorkspaceRoot(workspace)
  const name = safeDirName(dirName)
  const dbPath = join(ws, name, 'memory.db')
  const rel = relative(ws, dbPath)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) {
    throw bad('记忆目录名不合法：解析后跑出了工作区', 400)
  }
  const dirStat = lstatSync(join(ws, name), { throwIfNoEntry: false })
  if (dirStat?.isSymbolicLink()) throw linkedDbTarget(join(ws, name), '目录')
  if (dirStat && !dirStat.isDirectory()) throw bad(`记忆目录路径不是目录：${join(ws, name)}`, 400)
  const dbStat = lstatSync(dbPath, { throwIfNoEntry: false })
  if (dbStat?.isSymbolicLink()) throw linkedDbTarget(dbPath, '文件')
  if (dbStat && !dbStat.isFile()) throw bad(`记忆库路径不是普通文件：${dbPath}`, 400)
  return dbPath
}

/** Windows 系统目录（含其子目录）：绝不允许当记忆库落点。 */
const SYSTEM_DIR_ENV = ['SystemRoot', 'windir', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData']

function systemDirBlocked(abs) {
  if (process.platform !== 'win32') return false
  const low = abs.toLowerCase()
  for (const key of SYSTEM_DIR_ENV) {
    const raw = process.env[key]
    if (!raw) continue
    const root = resolve(raw).toLowerCase().replace(/[\\/]+$/, '')
    if (!root) continue
    if (low === root || low.startsWith(root + sep)) return true
  }
  return false
}

/**
 * 校验「蓝图要写入哪个工作区」。返回解析后的绝对路径：
 * - 空 → 报错（原行为）
 * - 盘根 / Windows 系统目录 → 报错；其余保持原样放行，不改变正常用法
 */
function assertUsableWorkspace(workspace) {
  const raw = String(workspace || '').trim()
  if (!raw) throw bad('蓝图没有指定工作区：先在设置里选一个')
  // [local-patch 2026-12-13 P3-12] UNC 与设备路径在 resolve() 后仍保持原形，
  // 紧接着的 existsSync() 就会发起 SMB 连接（Windows 会带上当前用户的 NTLM
  // 凭据）。工作区只能是本机路径，\\\\host\\share 与 \\\\?\\C:… 一律拒绝。
  if (/^[\\/]{2}/.test(raw)) {
    throw bad('记忆库不能用网络路径或设备路径：请选本机磁盘上的工作区', 400)
  }
  const abs = resolve(raw)
  if (/^[\\/]{2}/.test(abs)) {
    throw bad('记忆库不能用网络路径或设备路径：请选本机磁盘上的工作区', 400)
  }
  if (abs === parse(abs).root) throw bad('记忆库不能直接放在盘根：请选一个具体工作区', 400)
  if (systemDirBlocked(abs)) throw bad(`记忆库不能放在系统目录：${abs}`, 400)
  return abs
}

function memoryDbPath(bpRow, dirName) {
  return workspaceDbPath(bpRow.workspace, dirName)
}

/** 在七层表里按 id 找一条记忆；找不到返回 null。 */
function readMemoryAt(dbPath, memoryId) {
  const src = new DatabaseSync(dbPath, { readOnly: true })
  try {
    for (const level of NODE_LEVELS) {
      const has = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(level)
      if (!has) continue
      const row = src.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(String(memoryId))
      if (row) return { level, row }
    }
    return null
  } finally {
    try {
      src.close()
    } catch {
      /* ignore */
    }
  }
}

/** 在工作区记忆库里按字面搜标题与正文；归档条目不参与收编。 */
function searchCandidatesAt(dbPath, query, limit) {
  const q = text(query, 100).replace(/[%_\\]/g, '')
  if (!q) return { candidates: [] }
  const cap = clampInt(limit, 1, 30, 20)
  const like = `%${q}%`
  const src = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const out = []
    for (const level of NODE_LEVELS) {
      const has = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(level)
      if (!has) continue
      const rows = src
        .prepare(`SELECT id, title, content, importance, status, updated_at FROM ${level} WHERE title LIKE ? OR content LIKE ? ORDER BY updated_at DESC LIMIT ?`)
        .all(like, like, cap)
      for (const r of rows) {
        if (String(r.status ?? '') === 'archived') continue
        const body = String(r.content ?? '')
        out.push({
          id: String(r.id),
          level,
          title: String(r.title ?? '') || cut(body, 40),
          snippet: cut(body, 120),
          importance: Number(r.importance) || 1,
          updatedAt: Number(r.updated_at) || 0,
        })
      }
    }
    out.sort((a, b) => b.updatedAt - a.updatedAt)
    return { candidates: out.slice(0, cap) }
  } finally {
    try {
      src.close()
    } catch {
      /* ignore */
    }
  }
}

/** 收编候选：按蓝图已绑定的工作区搜索。 */
export function candidates(blueprintId, query, limit = 20) {
  const db = openStore()
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const dbPath = memoryDbPath(bpRow)
  if (!existsSync(dbPath)) return { candidates: [] }
  return searchCandidatesAt(dbPath, query, limit)
}

/** 新建导入蓝图前还没有蓝图 id：直接按工作区路径搜候选。 */
export function candidatesInWorkspace(workspace, query, limit = 20, dirName = '') {
  const ws = text(workspace, 400)
  if (!ws) throw bad('需要 workspace')
  if (!existsSync(ws)) throw bad(`工作区不存在：${ws}`, 400)
  const dbPath = workspaceDbPath(ws, dirName)
  if (!existsSync(dbPath)) return { candidates: [] }
  return searchCandidatesAt(dbPath, query, limit)
}

/** 从某个父节点往上走，看看这条记忆是不是已经在祖先链上——挂进去会成环。 */
function memoryInAncestors(db, blueprintId, parentId, memoryId) {
  const seen = new Set()
  let cur = parentId
  while (cur) {
    if (seen.has(cur)) break
    seen.add(cur)
    const row = db.prepare('SELECT parent_id, memory_id FROM blueprint_nodes WHERE id = ? AND blueprint_id = ?').get(cur, String(blueprintId))
    if (!row) break
    if (row.memory_id != null && String(row.memory_id) === memoryId) return true
    cur = row.parent_id == null || row.parent_id === '' ? null : String(row.parent_id)
  }
  return false
}

/** 借用一条已有记忆：节点只引用它，发布时补树边、不改正文。 */
export function adoptNode(blueprintId, input = {}) {
  const db = openStore()
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const memoryId = text(input.memoryId, 80)
  if (!memoryId) throw bad('需要 memoryId')
  const dbPath = memoryDbPath(bpRow, input.dirName)
  if (!existsSync(dbPath)) throw bad(`工作区里没有记忆库：${dbPath}`, 409)
  const found = readMemoryAt(dbPath, memoryId)
  if (!found) throw bad('记忆库里找不到这条记忆', 404)
  if (String(found.row.status ?? '') === 'archived') throw bad('这条记忆已归档，不能收编', 409)
  const parentId = input.parentId === undefined || input.parentId === null || input.parentId === '' ? null : String(input.parentId)
  // 同一条记忆可以挂在两个不同的父下面（多父）；同一个父下只能有一处——发布时树边主键会撞。
  const dup = db
    .prepare("SELECT id FROM blueprint_nodes WHERE blueprint_id = ? AND memory_id = ? AND COALESCE(parent_id, '') = COALESCE(?, '')")
    .get(String(blueprintId), memoryId, parentId)
  if (dup) throw bad('这条记忆已经在这个位置上了', 409)
  if (parentId) {
    const parent = db.prepare('SELECT blueprint_id FROM blueprint_nodes WHERE id = ?').get(parentId)
    if (!parent || String(parent.blueprint_id) !== String(blueprintId)) throw bad('父节点不属于这张蓝图')
    // 同一条记忆挂在它的下游会成环：树从这条边往上走，会再遇到它自己。
    if (memoryInAncestors(db, blueprintId, parentId, memoryId)) throw bad('同一记忆不能挂在自己的下面', 409)
  }
  const maxOrd = db.prepare('SELECT COALESCE(MAX(ord), -1) AS m FROM blueprint_nodes WHERE blueprint_id = ?').get(String(blueprintId))
  const row = found.row
  const body = String(row.content ?? '')
  const ts = now()
  db.prepare(
    `INSERT INTO blueprint_nodes (id, blueprint_id, parent_id, ord, title, content, level, importance, keywords,
     project, subcategory, goal, memory_id, adopt, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
  ).run(
    newId(ts),
    String(blueprintId),
    parentId,
    clampInt(input.ord ?? Number(maxOrd?.m) + 1, 0, 100000, 0),
    String(row.title ?? '') || cut(body, 40),
    body,
    found.level,
    clampInt(row.importance, 1, 4, 2),
    String(row.keywords ?? '[]'),
    row.project == null ? null : String(row.project),
    row.subcategory == null ? null : String(row.subcategory),
    row.goal == null ? null : String(row.goal),
    memoryId,
    ts,
    ts,
  )
  db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(ts, String(blueprintId))
  return getBlueprint(blueprintId)
}

/**
 * 发布预演：只读，不写任何东西。告诉人「真按下去会发生什么」。
 * @param {string} blueprintId
 * @param {{dirName?: string}} [opts]
 */
export function previewPublish(blueprintId, opts = {}) {
  const db = openStore()
  const bpRow = db
    .prepare('SELECT * FROM blueprints WHERE id = ? AND COALESCE(deleted_at, 0) = 0')
    .get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在或已删除', 404)
  const nodes = db
    .prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ?')
    .all(String(blueprintId))
    .map(rowToNode)
  const blockers = []
  const counts = { create: 0, update: 0, adopt: 0, links: 0 }
  const plan = []
  if (nodes.length === 0) blockers.push('蓝图是空的，没有可发布的节点')
  const workspace = String(bpRow.workspace || '').trim()
  let target = null
  if (!workspace) {
    blockers.push('还没有选工作区')
  } else {
    const dbPath = workspaceDbPath(workspace, opts.dirName)
    if (!existsSync(dbPath)) blockers.push(`工作区里没有记忆库：${dbPath}`)
    else {
      try {
        target = new DatabaseSync(dbPath, { readOnly: true })
      } catch (err) {
        blockers.push(`打不开记忆库：${err.message}`)
      }
    }
  }
  try {
    const tables = new Set()
    if (target) {
      for (const row of target.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()) tables.add(String(row.name))
    }
    for (const node of nodes) {
      const level = levelOf(node.level)
      const project = text(node.project ?? bpRow.project, 80)
      let action = node.adopted ? 'adopt' : node.memoryId ? 'update' : 'create'
      if (level === 'project' && !project) blockers.push(`项目层节点「${node.title}」必须填项目名`)
      if (target && !tables.has(level)) blockers.push(`记忆库缺少 ${level} 表`)
      if (target && node.memoryId) {
        const exists = tables.has(level) && target.prepare(`SELECT id FROM ${level} WHERE id = ?`).get(node.memoryId)
        if (!exists) {
          if (node.adopted) blockers.push(`借用的记忆已经不在了：${node.title}（${node.memoryId}）`)
          action = node.adopted ? 'missing' : 'create'
        }
      }
      if (node.parentId) counts.links += 1
      if (action === 'update') counts.update += 1
      else if (action === 'adopt') counts.adopt += 1
      else if (action === 'create') counts.create += 1
      plan.push({ nodeId: node.id, title: node.title, level, action })
    }
  } finally {
    if (target) {
      try {
        target.close()
      } catch {
        /* 关闭失败不覆盖原始校验异常；只读连接也没有待提交内容。 */
      }
    }
  }
  return {
    ok: true,
    canPublish: blockers.length === 0,
    blockers: [...new Set(blockers)],
    workspace,
    revision: revisionOf(bpRow, nodes),
    counts: { ...counts, total: nodes.length },
    plan,
    blueprint: { id: String(bpRow.id), title: String(bpRow.title), status: String(bpRow.status ?? 'draft') },
  }
}

/**
 * [blueprint 0.2.0] 树边表：一条记忆可以挂多个位置。
 *
 * 0.54.4 之前 `memory_tree.child_id` 是主键——一条记忆只能有一个父。
 * 那等于把「多父」判成脏数据，可人造记忆里「这条约束同时属于两枝」是正常结构。
 * 现在主键换成 (child_id, parent_id, blueprint_id)：
 *  - 同一张图里，同一条记忆可以挂在两个不同的父下面；
 *  - 两张图可以各挂各的，互不覆盖；
 *  - 根节点用空串当父端，SQLite 的复合主键里 NULL 不参与去重，空串才安全。
 *
 * 老库在这里一次性迁移：新建表、按 COALESCE 搬行、换名、补索引。
 * 迁移在发布事务之前自己开一个事务；中途失败回滚，老表原样留着。
 */
const MEMORY_TREE_DDL = `CREATE TABLE memory_tree (
  child_id TEXT NOT NULL,
  parent_id TEXT NOT NULL DEFAULT '',
  blueprint_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (child_id, parent_id, blueprint_id)
)`

function ensureMemoryTree(target) {
  const row = target.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'memory_tree'").get()
  if (!row) {
    target.exec(MEMORY_TREE_DDL)
    target.exec('CREATE INDEX IF NOT EXISTS idx_memory_tree_parent ON memory_tree(parent_id)')
    return
  }
  const sql = String(row.sql || '')
  if (/PRIMARY\s+KEY\s*\(\s*child_id\s*,\s*parent_id/i.test(sql)) return
  target.exec('BEGIN IMMEDIATE')
  try {
    target.exec(MEMORY_TREE_DDL.replace('CREATE TABLE memory_tree', 'CREATE TABLE memory_tree_next'))
    target.exec(`INSERT INTO memory_tree_next (child_id, parent_id, blueprint_id, created_at)
      SELECT child_id, COALESCE(parent_id, ''), COALESCE(blueprint_id, ''), created_at FROM memory_tree`)
    target.exec('DROP TABLE memory_tree')
    target.exec('ALTER TABLE memory_tree_next RENAME TO memory_tree')
    target.exec('CREATE INDEX IF NOT EXISTS idx_memory_tree_parent ON memory_tree(parent_id)')
    target.exec('COMMIT')
  } catch (err) {
    try {
      target.exec('ROLLBACK')
    } catch {
      /* 事务没开成时回滚也会抛，忽略 */
    }
    throw err
  }
}

/**
 * 发布：把草稿节点写成真实记忆。
 * @param {string} blueprintId
 * @param {{dirName?: string}} [opts]
 */
export function publishBlueprint(blueprintId, opts = {}) {
  // 上一次发布如果在 sidecar 提交前崩了，先按 journal 补齐，再按最新状态预演/发布。
  recoverPublishJournal()
  const db = openStore()
  // sidecar 的写锁是跨进程发布闸门：两个 DSH 进程同时点发布时，
  // 后一个必须等前一个提交完，再拿 revision 复核；否则两边都读到旧草稿会各建一份记忆。
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('BEGIN IMMEDIATE')
  try {
    const bpRow = db
      .prepare('SELECT * FROM blueprints WHERE id = ? AND COALESCE(deleted_at, 0) = 0')
      .get(String(blueprintId))
    if (!bpRow) throw bad('蓝图不存在或已删除', 404)
    const workspace = String(bpRow.workspace || '').trim()
    if (!workspace) throw bad('蓝图没有指定工作区：先在设置里选一个')
    const dbPath = workspaceDbPath(workspace, opts.dirName)
    if (!existsSync(dbPath)) throw bad(`工作区里没有记忆库：${dbPath}`, 409)
    const nodes = db
      .prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ?')
      .all(String(blueprintId))
      .map(rowToNode)
    if (nodes.length === 0) throw bad('蓝图是空的，没有可发布的节点')
    // HTTP 层强制必填；模块层保留可选，内部脚本可在明确知道风险时复用。
    const expectedRevision = text(opts.expectedRevision, 80)
    const currentRevision = revisionOf(bpRow, nodes)
    if (expectedRevision && expectedRevision !== currentRevision) throw staleRevision(currentRevision)

    const target = new DatabaseSync(dbPath)
    const written = []
    const backups = []
    let createdCount = 0
    let updatedCount = 0
    let journalWritten = false
    let targetCommitted = false
    try {
      target.exec('PRAGMA busy_timeout = 5000')
      target.exec('PRAGMA journal_mode = WAL')
      ensureMemoryTree(target)

      target.exec('BEGIN IMMEDIATE')
      // 这张图对树边的所有权是整批的：重发时先把本图上次留下的边清掉，
      // 再按当前草稿重建。节点被删、被换父，旧边都不会变成孤儿。
      target.prepare('DELETE FROM memory_tree WHERE blueprint_id = ?').run(String(blueprintId))
      const ts = now()
      const memoryIdOf = new Map()
      for (const { node } of orderNodes(nodes)) {
        const level = levelOf(node.level)
        const cols = tableColumns(target, level)
        if (cols.size === 0) throw bad(`记忆库缺少 ${level} 表`, 409)
        const project = text(node.project ?? bpRow.project, 80)
        if (level === 'project' && !project) throw bad(`项目层节点「${node.title}」必须填项目名`)
        const content = node.content.trim()
        const existingId = node.memoryId
        let id = existingId
        if (node.adopted) {
          // 借来的记忆：只在树上挂位置，正文一个字都不改。
          if (!existingId) throw bad(`借用节点「${node.title}」缺少记忆 id`)
          const row = target.prepare(`SELECT id FROM ${level} WHERE id = ?`).get(existingId)
          if (!row) throw bad(`借用的记忆已经不在了：${node.title}（${existingId}）`, 409)
          memoryIdOf.set(node.id, existingId)
          backups.push({ nodeId: node.id, memoryId: existingId, level, adopted: true, created: false, before: null })
          const parentMemory = node.parentId ? memoryIdOf.get(node.parentId) : null
          target
            .prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)')
            .run(existingId, parentMemory ?? '', String(blueprintId), ts)
          written.push({ nodeId: node.id, memoryId: existingId, level, adopted: true })
          continue
        }
        const payload = {
          title: node.title || cut(content, 40),
          content,
          importance: clampInt(node.importance, 1, 4, 2),
          keywords: JSON.stringify(keywordList(node.keywords)),
          status: 'active',
          updated_at: ts,
        }
        if (existingId) {
          const row = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(existingId)
          if (row) {
            savePublishRevision(target, row, level)
            const beforeSidecars = sidecarsOf(target, existingId)
            // [0.62.11 · P1-2] 覆盖正文是发布的本身目的，另外三样不是：
            // status 属于人的判断（写死 active 会把已归档/已失效的记忆静默复活、重回检索），
            // importance 只升不降（蓝图不该把人工调过的权重拍回默认 2），
            // keywords 取并集（整批替换会把库里已有的检索词换掉）。
            const mergedKeywords = JSON.stringify(
              keywordList([...parseKeywords(row.keywords), ...keywordList(node.keywords)]),
            )
            const keepImportance = Math.max(clampInt(row.importance, 1, 4, payload.importance), payload.importance)
            let nextStatus = row.status ?? payload.status
            if (nextStatus !== 'active' && archivedSetOf(blueprintId).has(String(existingId))) {
              nextStatus = 'active'
              unmarkArchivedByBlueprint(blueprintId, existingId)
            }
            target
              .prepare(`UPDATE ${level} SET title = ?, content = ?, importance = ?, keywords = ?, status = ?, updated_at = ? WHERE id = ?`)
              .run(payload.title, payload.content, keepImportance, mergedKeywords, nextStatus, payload.updated_at, existingId)
            if (String(row.content ?? '') !== payload.content) restoreSidecars(target, existingId, null)
            const after = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(existingId)
            // [local-patch 2026-12-13 P74] 语义字段真的变了才记一版；记不上也不让这次发布失败
            // （版本账是保险，不是发布的前置条件——与 meow 的 db.update 同一口径）。
            try {
              const priorDoc = validityRowOf(level, row)
              const nextDoc = validityRowOf(level, after)
              if (validityChanged(priorDoc, nextDoc)) saveValidityChange(target, priorDoc, nextDoc, ts)
            } catch {
              // 版本账写不进去时，发布照旧；as_of 会退回旧口径，但记忆本身没丢。
            }
            backups.push({
              nodeId: node.id,
              memoryId: existingId,
              level,
              adopted: false,
              created: false,
              before: row,
              beforeSlots: beforeSidecars.slots,
              beforeExpiry: beforeSidecars.expiry,
              beforeAnchors: beforeSidecars.anchors,
              afterHash: rowDigest(after),
            })
            updatedCount += 1
          } else {
            id = null
          }
        }
        if (!id) {
          id = newId(ts)
          createdCount += 1
          const fields = ['id', 'title', 'content', 'importance', 'keywords', 'status', 'created_at', 'updated_at']
          const values = [id, payload.title, payload.content, payload.importance, payload.keywords, payload.status, ts, ts]
          if (level === 'project') {
            fields.push('project', 'subcategory')
            values.push(project, node.subcategory || null)
          } else if (level === 'fact' || level === 'lesson' || level === 'rules') {
            fields.push('project')
            values.push(project || null)
          } else if (level === 'topic') {
            fields.push('goal', 'project')
            values.push(node.goal || null, project || null)
          }
          if (level === 'lesson') {
            fields.push('corrected')
            values.push(0)
          }
          const placeholders = fields.map(() => '?').join(', ')
          target.prepare(`INSERT INTO ${level} (${fields.join(', ')}) VALUES (${placeholders})`).run(...values)
          const after = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(id)
          backups.push({ nodeId: node.id, memoryId: id, level, adopted: false, created: true, before: null, afterHash: rowDigest(after) })
        }
        memoryIdOf.set(node.id, id)
        const parentMemory = node.parentId ? memoryIdOf.get(node.parentId) : null
        target
          .prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)')
          .run(id, parentMemory ?? '', String(blueprintId), ts)
        written.push({ nodeId: node.id, memoryId: id, level })
        db.prepare('UPDATE blueprint_nodes SET memory_id = ? WHERE id = ?').run(id, node.id)
      }
      // 树边是这次发布的最终结果；连同上面的 before 快照一起存进发布明细，
      // 回滚时才有东西可恢复。旧版本发布的明细里没有 backup，退回 409。
      const edges = target
        .prepare('SELECT child_id, parent_id, created_at FROM memory_tree WHERE blueprint_id = ?')
        .all(String(blueprintId))
      const writtenDetail = written.map((item) => ({ nodeId: item.nodeId, memoryId: item.memoryId, level: item.level }))
      const detail = { written: writtenDetail, backup: { dbPath, edges, rows: backups } }
      const publishId = `pub_${ts}_${Math.random().toString(36).slice(2, 8)}`
      const journal = {
        v: 1,
        phase: 'ready',
        publishId,
        blueprintId: String(blueprintId),
        workspace,
        dbPath,
        ts,
        expectedRevision: currentRevision,
        written: writtenDetail,
        nodeMemory: [...memoryIdOf.entries()].map(([nodeId, memoryId]) => ({ nodeId, memoryId })),
        created: createdCount,
        updated: updatedCount,
        linked: writtenDetail.filter((item) => item.memoryId).length,
        edges,
        rows: backups,
        detail,
      }
      // 先把「准备写哪一批」落盘，再提交目标库；sidecar 失败时下一次启动
      // 就能凭这份 journal 判断目标库到底提交没有，并补记发布记录。
      writePublishJournal(journal)
      journalWritten = true
      target.exec('COMMIT')
      targetCommitted = true
      journal.phase = 'target-committed'
      writePublishJournal(journal)
      db.prepare("UPDATE blueprints SET status = 'published', updated_at = ? WHERE id = ?").run(ts, String(blueprintId))
      db.prepare(
        'INSERT INTO blueprint_publishes (id, blueprint_id, published_at, written, created, updated, linked, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(
        publishId,
        String(blueprintId),
        ts,
        written.length,
        createdCount,
        updatedCount,
        writtenDetail.filter((item) => item.memoryId).length,
        JSON.stringify(detail),
      )
      // 两个 SQLite 库没法一起原子提交：先提交记忆库，再提交 sidecar。
      // 并发由上面的 BEGIN IMMEDIATE 串行化；最后一步失败时 journal 留在盘上，
      // 下一次打开或下一次发布由 recoverPublishJournal() 补记，不再靠人工核对。
      db.exec('COMMIT')
      removePublishJournal()
      return { ok: true, published: written.length, created: createdCount, updated: updatedCount, publishId, written }
    } catch (err) {
      // 目标库没提交成功，transaction 会整批回滚，journal 只是空壳，删掉。
      // 已经提交成功但 sidecar 失败时先当场恢复一次；恢复也失败才保留 journal。
      if (journalWritten && targetCommitted) {
        try {
          db.exec('ROLLBACK')
        } catch {
          /* 事务可能已经自己结束了 */
        }
        try {
          const recovered = recoverPublishJournal()
          if (recovered?.recovered) {
            return {
              ok: true,
              published: written.length,
              created: createdCount,
              updated: updatedCount,
              publishId: recovered.publishId,
              written,
              recovered: true,
            }
          }
        } catch {
          /* 保留 journal，交给下一次启动或下一次发布 */
        }
      }
      if (journalWritten && !targetCommitted) removePublishJournal()
      try {
        target.exec('ROLLBACK')
      } catch {
        /* 事务没开成时回滚也会抛，忽略 */
      }
      throw err
    } finally {
      try {
        target.close()
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    try {
      db.exec('ROLLBACK')
    } catch {
      /* 事务没开成时回滚也会抛，忽略 */
    }
    throw err
  }
}

/**
 * 回滚到某次发布：树边按那次发布的快照重建；新建的行归档，更新过的行恢复发布前的值。
 * 发布之后又被人改过的行（updated_at 晚于那次发布）一律跳过，不覆盖更新的改动。
 */
export function rollbackPublish(blueprintId, publishId) {
  const db = openStore()
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const pub = db
    .prepare('SELECT * FROM blueprint_publishes WHERE id = ? AND blueprint_id = ?')
    .get(String(publishId), String(blueprintId))
  if (!pub) throw bad('找不到这次发布', 404)
  const parsed = parseJson(pub.detail, null)
  const backup = parsed && !Array.isArray(parsed) ? parsed.backup : null
  if (!backup || !Array.isArray(backup.edges) || !Array.isArray(backup.rows)) {
    throw bad('这次发布没有回滚快照（旧版本发布只记了明细，不能回滚）', 409)
  }
  // 发布明细是 sidecar 里的自由 JSON；回滚写目标库之前必须重新过工作区围栏。
  // 旧版本没有这条防线，篡改/搬迁后的 dbPath 可以把回滚带到工作区外。
  const rawDbPath = String(backup.dbPath || '')
  const dbPath = rawDbPath ? safePublishedDbPath(String(bpRow.workspace || ''), rawDbPath) : ''
  if (!dbPath) {
    throw bad(`回滚快照的目标库不在当前工作区，拒绝写入：${rawDbPath || '（空路径）'}`, 409)
  }
  if (!existsSync(dbPath)) throw bad(`快照对应的记忆库不在了：${dbPath}`, 409)

  const publishedAt = Number(pub.published_at) || 0
  const stamp = now()
  let restoredEdges = 0
  let skippedEdges = 0
  let restoredRows = 0
  let archivedRows = 0
  let skipped = 0
  const target = new DatabaseSync(dbPath)
  try {
    target.exec('PRAGMA busy_timeout = 5000')
    target.exec('PRAGMA journal_mode = WAL')
    ensureMemoryTree(target)
    target.exec('BEGIN IMMEDIATE')
    const liveIds = new Set()
    for (const level of LEVELS) {
      if (tableColumns(target, level).size === 0) continue
      for (const row of target.prepare(`SELECT id FROM ${level}`).all()) liveIds.add(String(row.id))
    }
    target.prepare('DELETE FROM memory_tree WHERE blueprint_id = ?').run(String(blueprintId))
    const insertEdge = target.prepare(
      'INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)',
    )
    for (const edge of backup.edges) {
      const child = String(edge?.child_id ?? '')
      const parent = String(edge?.parent_id ?? '')
      if (!child || !liveIds.has(child) || (parent && !liveIds.has(parent))) {
        skippedEdges += 1
        continue
      }
      insertEdge.run(child, parent, String(blueprintId), Number(edge.created_at) || stamp)
      restoredEdges += 1
    }
    for (const item of backup.rows) {
      if (!item || item.adopted) continue
      if (!item.memoryId || !LEVELS.includes(item.level)) {
        skipped += 1
        continue
      }
      const level = item.level
      const cols = tableColumns(target, level)
      if (cols.size === 0) {
        skipped += 1
        continue
      }
      const current = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(String(item.memoryId))
      if (!current) {
        skipped += 1
        continue
      }
      // 发布之后又改过：回滚不该把后来的改动吞掉。
      const currentStamp = Number(current.updated_at) || 0
      if (currentStamp > publishedAt) {
        skipped += 1
        continue
      }
      // 同毫秒内改过时时间戳看不出来，再用发布后的整行指纹分辨；
      // 老快照没有 afterHash，只能沿用原来的时间戳判断。
      if (currentStamp === publishedAt && item.afterHash && rowDigest(current) !== item.afterHash) {
        skipped += 1
        continue
      }
      if (item.created) {
        target
          .prepare(`UPDATE ${level} SET status = 'archived', updated_at = ? WHERE id = ?`)
          .run(stamp, String(item.memoryId))
        try {
          const archived = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(String(item.memoryId))
          const priorDoc = validityRowOf(level, current)
          const nextDoc = validityRowOf(level, archived)
          if (validityChanged(priorDoc, nextDoc)) saveValidityChange(target, priorDoc, nextDoc, stamp, 'blueprint-rollback')
        } catch {
          /* 版本账写不进去时回滚照旧；正文与状态已经恢复 */
        }
        // 归档是本图自己干的：登记下来，下次发布才允许把它拉回 active。
        try {
          markArchivedByBlueprint(blueprintId, item.memoryId)
        } catch {
          /* sidecar 写不进去不影响回滚本身，最坏是下次发布不复活这一条 */
        }
        archivedRows += 1
        continue
      }
      if (!item.before) {
        skipped += 1
        continue
      }
      const fields = Object.keys(item.before).filter((k) => k !== 'id' && k !== 'created_at' && cols.has(k))
      if (fields.length === 0) {
        skipped += 1
        continue
      }
      try {
        savePublishRevision(target, current, level, 'blueprint-rollback')
      } catch {
        /* 留底写不进去时回滚照旧，不能让人困在被回滚的版本里 */
      }
      const contentChanged = String(item.before.content ?? '') !== String(current.content ?? '')
      const hasSidecarSnapshot =
        Object.prototype.hasOwnProperty.call(item, 'beforeSlots') ||
        Object.prototype.hasOwnProperty.call(item, 'beforeExpiry') ||
        Object.prototype.hasOwnProperty.call(item, 'beforeAnchors')
      target
        .prepare(`UPDATE ${level} SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`)
        .run(...fields.map((f) => item.before[f]), String(item.memoryId))
      if (contentChanged) {
        if (hasSidecarSnapshot) {
          restoreSidecars(target, item.memoryId, { slots: item.beforeSlots ?? null, expiry: item.beforeExpiry ?? null, anchors: item.beforeAnchors ?? null })
        } else {
          restoreSidecars(target, item.memoryId, null)
        }
      }
      try {
        const restored = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(String(item.memoryId))
        const priorDoc = validityRowOf(level, current)
        const nextDoc = validityRowOf(level, restored)
        if (validityChanged(priorDoc, nextDoc)) saveValidityChange(target, priorDoc, nextDoc, stamp, 'blueprint-rollback')
      } catch {
        /* 版本账写不进去时回滚照旧；正文与状态已经恢复 */
      }
      restoredRows += 1
    }
    target.exec('COMMIT')
  } catch (err) {
    try {
      target.exec('ROLLBACK')
    } catch {
      /* 事务没开成时回滚也会抛，忽略 */
    }
    throw err
  } finally {
    try {
      target.close()
    } catch {
      /* ignore */
    }
  }
  db.prepare('UPDATE blueprints SET updated_at = ? WHERE id = ?').run(now(), String(blueprintId))
  return { ok: true, restoredEdges, skippedEdges, restoredRows, archivedRows, skipped, publishId: String(publishId) }
}

/** 发布历史：这份蓝图每次发布一行，新→旧。 */
export function listPublishes(blueprintId, limit = 20, opts = {}) {
  const includeDetail = opts?.includeDetail === true
  const db = openStore()
  const rows = db
    .prepare('SELECT * FROM blueprint_publishes WHERE blueprint_id = ? ORDER BY published_at DESC LIMIT ?')
    .all(String(blueprintId), clampInt(limit, 1, 100, 20))
  return {
    publishes: rows.map((r) => {
      const parsed = parseJson(r.detail, [])
      const backup = parsed && !Array.isArray(parsed) ? parsed.backup : null
      const detail = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.written) ? parsed.written : []
      const item = {
        id: String(r.id),
        publishedAt: Number(r.published_at) || 0,
        written: Number(r.written) || 0,
        created: Number(r.created) || 0,
        updated: Number(r.updated) || 0,
        linked: Number(r.linked) || 0,
        canRollback: Boolean(backup && Array.isArray(backup.edges) && Array.isArray(backup.rows)),
      }
      if (includeDetail) item.detail = detail
      return item
    }),
  }
}

/** 供面板读取：某工作区里已经发布的树（父 → 子）。 */
export function publishedTree(workspace, dirName = '.dsh-meow') {
  if (!workspace) return { edges: [] }
  const dbPath = workspaceDbPath(workspace, dirName)
  if (!existsSync(dbPath)) return { edges: [] }
  const src = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const exists = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_tree'").get()
    if (!exists) return { edges: [] }
    const rows = src.prepare('SELECT child_id, parent_id, blueprint_id FROM memory_tree').all()
    return {
      edges: rows.map((r) => ({
        child: String(r.child_id),
        parent: r.parent_id ? String(r.parent_id) : null,
        blueprint: r.blueprint_id ? String(r.blueprint_id) : null,
      })),
    }
  } finally {
    try {
      src.close()
    } catch {
      /* ignore */
    }
  }
}
