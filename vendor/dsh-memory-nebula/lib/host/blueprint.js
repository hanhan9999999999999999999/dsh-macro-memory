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
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { openStore } from './store.js'
import { LEVELS } from './adapters/meow.js'

export const NODE_LEVELS = LEVELS
const MAX_IMPORT_NODES = 2000
const MAX_CONTENT = 20000
const MAX_TITLE = 200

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
  return s.length > max ? s.slice(0, max) : s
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

function parseJson(raw, fallback) {
  try {
    const value = JSON.parse(String(raw ?? ''))
    return value ?? fallback
  } catch {
    return fallback
  }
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

export function listBlueprints() {
  const db = openStore()
  const rows = db
    .prepare(
      `SELECT b.*, (SELECT COUNT(*) FROM blueprint_nodes n WHERE n.blueprint_id = b.id) AS node_count
       FROM blueprints b ORDER BY b.updated_at DESC`,
    )
    .all()
  return rows.map((r) => ({
    id: String(r.id),
    title: String(r.title),
    project: String(r.project ?? ''),
    workspace: String(r.workspace ?? ''),
    status: String(r.status ?? 'draft'),
    nodeCount: Number(r.node_count) || 0,
    createdAt: Number(r.created_at) || 0,
    updatedAt: Number(r.updated_at) || 0,
  }))
}

export function createBlueprint(input = {}) {
  const title = text(input.title, MAX_TITLE) || '未命名蓝图'
  const project = text(input.project, 80)
  const workspace = text(input.workspace, 400)
  const id = newId()
  const ts = now()
  openStore()
    .prepare(
      'INSERT INTO blueprints (id, title, project, workspace, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(id, title, project, workspace, 'draft', ts, ts)
  return getBlueprint(id)
}

export function updateBlueprint(id, input = {}) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row) throw bad('蓝图不存在', 404)
  const title = input.title === undefined ? String(row.title) : text(input.title, MAX_TITLE) || String(row.title)
  const project = input.project === undefined ? String(row.project ?? '') : text(input.project, 80)
  const workspace = input.workspace === undefined ? String(row.workspace ?? '') : text(input.workspace, 400)
  db.prepare('UPDATE blueprints SET title = ?, project = ?, workspace = ?, updated_at = ? WHERE id = ?').run(
    title,
    project,
    workspace,
    now(),
    String(id),
  )
  return getBlueprint(id)
}

export function deleteBlueprint(id) {
  const db = openStore()
  db.prepare('DELETE FROM blueprint_nodes WHERE blueprint_id = ?').run(String(id))
  db.prepare('DELETE FROM blueprints WHERE id = ?').run(String(id))
  return { ok: true }
}

export function getBlueprint(id) {
  const db = openStore()
  const row = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(id))
  if (!row) throw bad('蓝图不存在', 404)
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
      title: head || body.slice(0, 40),
      content: body || head,
      level: levelOf(n.level),
      importance: clampInt(n.importance, 1, 4, 2),
      keywords: keywordList(n.keywords),
      project: text(n.project, 80) || null,
      subcategory: text(n.subcategory, 40) || null,
      goal: text(n.goal, 400) || null,
    }
    idMap.set(node.key, newId(ts + cleaned.length))
    cleaned.push(node)
  })
  if (!cleaned.length) throw bad('节点都缺正文和标题，没东西可导入')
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
  if (existing && Number(existing.adopt) === 1) {
    // 借来的节点：正文归记忆库，蓝图只能改它挂在哪儿。
    const touchesContent = ['content', 'title', 'level', 'importance', 'keywords', 'project', 'subcategory', 'goal'].some(
      (k) => input[k] !== undefined,
    )
    if (touchesContent) throw bad('这是从记忆库借来的节点：正文请到记忆库里改，蓝图这边只能挪位置')
  }
  const content = text(input.content ?? existing?.content, MAX_CONTENT)
  if (!content) throw bad('节点正文不能为空')
  const title = text(input.title ?? existing?.title, MAX_TITLE) || content.slice(0, 40)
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
  const ts = now()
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
    db.prepare(
      `UPDATE blueprint_nodes SET parent_id = ?, ord = ?, title = ?, content = ?, level = ?, importance = ?,
       keywords = ?, project = ?, subcategory = ?, goal = ?, updated_at = ? WHERE id = ?`,
    ).run(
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
    )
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

function memoryDbPath(bpRow, dirName) {
  const workspace = String(bpRow.workspace || '').trim()
  if (!workspace) throw bad('蓝图没有指定工作区：先在设置里选一个')
  return join(workspace, text(dirName, 80) || '.dsh-meow', 'memory.db')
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

/** 收编候选：在工作区记忆库里按字面搜标题与正文。 */
export function candidates(blueprintId, query, limit = 20) {
  const db = openStore()
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const q = text(query, 100).replace(/[%_\\]/g, '')
  if (!q) return { candidates: [] }
  const dbPath = memoryDbPath(bpRow)
  if (!existsSync(dbPath)) return { candidates: [] }
  const cap = clampInt(limit, 1, 30, 20)
  const like = `%${q}%`
  const src = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const out = []
    for (const level of NODE_LEVELS) {
      const has = src.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(level)
      if (!has) continue
      const rows = src
        .prepare(`SELECT id, title, content, importance, updated_at FROM ${level} WHERE title LIKE ? OR content LIKE ? ORDER BY updated_at DESC LIMIT ?`)
        .all(like, like, cap)
      for (const r of rows) {
        const body = String(r.content ?? '')
        out.push({
          id: String(r.id),
          level,
          title: String(r.title ?? '') || body.slice(0, 40),
          snippet: body.slice(0, 120),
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
    String(row.title ?? '') || body.slice(0, 40),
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
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const nodes = db
    .prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ?')
    .all(String(blueprintId))
    .map(rowToNode)
  const blockers = []
  const counts = { create: 0, update: 0, adopt: 0, links: 0 }
  const plan = []
  if (nodes.length === 0) blockers.push('蓝图是空的，没有可发布的节点')
  const workspace = String(bpRow.workspace || '').trim()
  const dirName = text(opts.dirName, 80) || '.dsh-meow'
  let target = null
  if (!workspace) {
    blockers.push('还没有选工作区')
  } else {
    const dbPath = join(workspace, dirName, 'memory.db')
    if (!existsSync(dbPath)) blockers.push(`工作区里没有记忆库：${dbPath}`)
    else {
      try {
        target = new DatabaseSync(dbPath, { readOnly: true })
      } catch (err) {
        blockers.push(`打不开记忆库：${err.message}`)
      }
    }
  }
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
  if (target) target.close()
  return {
    ok: true,
    canPublish: blockers.length === 0,
    blockers: [...new Set(blockers)],
    workspace,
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
  const db = openStore()
  const bpRow = db.prepare('SELECT * FROM blueprints WHERE id = ?').get(String(blueprintId))
  if (!bpRow) throw bad('蓝图不存在', 404)
  const workspace = String(bpRow.workspace || '').trim()
  if (!workspace) throw bad('蓝图没有指定工作区：先在设置里选一个')
  const dirName = text(opts.dirName, 80) || '.dsh-meow'
  const dbPath = join(workspace, dirName, 'memory.db')
  if (!existsSync(dbPath)) throw bad(`工作区里没有记忆库：${dbPath}`, 409)
  const nodes = db
    .prepare('SELECT * FROM blueprint_nodes WHERE blueprint_id = ?')
    .all(String(blueprintId))
    .map(rowToNode)
  if (nodes.length === 0) throw bad('蓝图是空的，没有可发布的节点')

  const target = new DatabaseSync(dbPath)
  const written = []
  const backups = []
  let createdCount = 0
  let updatedCount = 0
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
        title: node.title || content.slice(0, 40),
        content,
        importance: clampInt(node.importance, 1, 4, 2),
        keywords: JSON.stringify(keywordList(node.keywords)),
        status: 'active',
        updated_at: ts,
      }
      if (existingId) {
        const row = target.prepare(`SELECT * FROM ${level} WHERE id = ?`).get(existingId)
        if (row) {
          backups.push({ nodeId: node.id, memoryId: existingId, level, adopted: false, created: false, before: row })
          target
            .prepare(`UPDATE ${level} SET title = ?, content = ?, importance = ?, keywords = ?, status = ?, updated_at = ? WHERE id = ?`)
            .run(payload.title, payload.content, payload.importance, payload.keywords, payload.status, payload.updated_at, existingId)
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
        backups.push({ nodeId: node.id, memoryId: id, level, adopted: false, created: true, before: null })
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
    target.exec('COMMIT')
    db.prepare("UPDATE blueprints SET status = 'published', updated_at = ? WHERE id = ?").run(ts, String(blueprintId))
    const publishId = `pub_${ts}_${Math.random().toString(36).slice(2, 8)}`
    db.prepare(
      'INSERT INTO blueprint_publishes (id, blueprint_id, published_at, written, created, updated, linked, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(
      publishId,
      String(blueprintId),
      ts,
      written.length,
      createdCount,
      updatedCount,
      written.filter((item) => item.memoryId).length,
      JSON.stringify({
        written: written.map((item) => ({ nodeId: item.nodeId, memoryId: item.memoryId, level: item.level })),
        backup: { dbPath, edges, rows: backups },
      }),
    )
    return { ok: true, published: written.length, created: createdCount, updated: updatedCount, publishId, written }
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
  const dbPath = String(backup.dbPath || '')
  if (!dbPath || !existsSync(dbPath)) throw bad(`快照对应的记忆库不在了：${dbPath}`, 409)

  const publishedAt = Number(pub.published_at) || 0
  const stamp = now()
  let restoredEdges = 0
  let restoredRows = 0
  let archivedRows = 0
  let skipped = 0
  const target = new DatabaseSync(dbPath)
  try {
    target.exec('PRAGMA busy_timeout = 5000')
    target.exec('PRAGMA journal_mode = WAL')
    ensureMemoryTree(target)
    target.exec('BEGIN IMMEDIATE')
    target.prepare('DELETE FROM memory_tree WHERE blueprint_id = ?').run(String(blueprintId))
    const insertEdge = target.prepare(
      'INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)',
    )
    for (const edge of backup.edges) {
      if (!edge || !edge.child_id) continue
      insertEdge.run(String(edge.child_id), String(edge.parent_id ?? ''), String(blueprintId), Number(edge.created_at) || stamp)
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
      if (Number(current.updated_at) > publishedAt) {
        skipped += 1
        continue
      }
      if (item.created) {
        target
          .prepare(`UPDATE ${level} SET status = 'archived', updated_at = ? WHERE id = ?`)
          .run(stamp, String(item.memoryId))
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
      target
        .prepare(`UPDATE ${level} SET ${fields.map((f) => `${f} = ?`).join(', ')} WHERE id = ?`)
        .run(...fields.map((f) => item.before[f]), String(item.memoryId))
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
  return { ok: true, restoredEdges, restoredRows, archivedRows, skipped, publishId: String(publishId) }
}

/** 发布历史：这份蓝图每次发布一行，新→旧。 */
export function listPublishes(blueprintId, limit = 20) {
  const db = openStore()
  const rows = db
    .prepare('SELECT * FROM blueprint_publishes WHERE blueprint_id = ? ORDER BY published_at DESC LIMIT ?')
    .all(String(blueprintId), clampInt(limit, 1, 100, 20))
  return {
    publishes: rows.map((r) => {
      const parsed = parseJson(r.detail, [])
      const backup = parsed && !Array.isArray(parsed) ? parsed.backup : null
      const detail = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.written) ? parsed.written : []
      return {
        id: String(r.id),
        publishedAt: Number(r.published_at) || 0,
        written: Number(r.written) || 0,
        created: Number(r.created) || 0,
        updated: Number(r.updated) || 0,
        linked: Number(r.linked) || 0,
        detail,
        canRollback: Boolean(backup && Array.isArray(backup.edges) && Array.isArray(backup.rows)),
      }
    }),
  }
}

/** 供面板读取：某工作区里已经发布的树（父 → 子）。 */
export function publishedTree(workspace, dirName = '.dsh-meow') {
  if (!workspace) return { edges: [] }
  const dbPath = join(workspace, dirName, 'memory.db')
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
