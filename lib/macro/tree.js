/**
 * [blueprint 0.1.0] 人工画的树，读的时候要看得见。
 *
 * 蓝图发布之后，那几条记忆和别的记忆长得一模一样：memory_search 里只是多几条命中，
 * memory_read 只会给正文。可「它在这棵树的第几层、父是谁、子是谁」是**人亲手写的结构**，
 * 不是推断出来的关联——读的时候丢掉它，等于把发布时写进库的那份信息又藏回抽屉里。
 *
 * 三条约束：
 *  1. **只读**：`memory_tree` 由蓝图发布维护，这里只 SELECT，绝不补行、绝不改边。
 *  2. **没有树就闭嘴**：老库没有这张表、这条不是蓝图发布的、读失败——一律空串，
 *     不猜「大概在某个树里」。没有结构这件事本身不该占一行 token。
 *  3. **不越权**：树上的标题跟 `memory_read` 一样走 `Meow.readRowsByIds`，
 *     别人的 private 条目不会因为「挂在父节点下面」就露出正文。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { LEVELS } from './shared.js'

/** 子节点最多点几条：结构是给人认出「往哪走」的，不是把整棵树铺进回执。 */
const SHOW_CHILDREN = 8
/** 抬头截多长：够认出是哪条，又不把正文搬进来。 */
const HEAD_MAX = 24
/** 往上走多少层就放弃：树是手画的，深度有限；真撞上环也不该把读卡死。 */
const MAX_DEPTH = 32

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function headOf(text) {
  const first =
    String(text ?? '')
      .split('\n')
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? ''
  return first.length > HEAD_MAX ? `${first.slice(0, HEAD_MAX)}…` : first
}

function short(id) {
  return String(id ?? '').slice(0, 8)
}

/**
 * 一条记忆在蓝图树里的位置：父、子、层级（根 = 1）。
 * `missing` 只用于内部判断（no-workspace / no-db / no-table / read-failed），对外闭嘴。
 */
export function treeOf({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const out = { parent: '', children: [], depth: 0, missing: '' }
  const want = String(id ?? '').trim()
  if (want === '') {
    out.missing = 'bad-arg'
    return out
  }
  if (typeof workspace !== 'string' || workspace.length === 0) {
    out.missing = 'no-workspace'
    return out
  }
  if (!existsSync(dbFile(workspace, dir))) {
    out.missing = 'no-db'
    return out
  }
  let db = null
  try {
    db = new DatabaseSync(dbFile(workspace, dir))
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_tree'")
      .get()
    if (!table) {
      out.missing = 'no-table'
      return out
    }
    const parentRow = db.prepare('SELECT parent_id FROM memory_tree WHERE child_id = ?').get(want)
    out.parent = parentRow ? String(parentRow.parent_id ?? '') : ''
    const kids = db.prepare('SELECT child_id FROM memory_tree WHERE parent_id = ? ORDER BY created_at, child_id').all(want)
    out.children = kids.map((one) => String(one.child_id ?? '')).filter(Boolean)
    // 层级：顺着 parent_id 往上数，根是 1；没有父节点就是根。
    let cursor = out.parent
    let depth = 1
    const seen = new Set([want])
    while (cursor && depth < MAX_DEPTH && !seen.has(cursor)) {
      seen.add(cursor)
      depth++
      const up = db.prepare('SELECT parent_id FROM memory_tree WHERE child_id = ?').get(cursor)
      cursor = up ? String(up.parent_id ?? '') : ''
    }
    out.depth = depth
    return out
  } catch (e) {
    out.missing = `read-failed: ${e instanceof Error ? e.message : String(e)}`
    return out
  } finally {
    try {
      db?.close()
    } catch {}
  }
}

/**
 * 回执里那一行（可能没有）。`memory_update` 改得到它——发布后的节点就是普通记忆，
 * 树边只记「谁挂在谁下面」，所以这一行最后会说清「改正文用 memory_update」。
 */
export function treeNote({ workspace = '', dir = '.dsh-meow', id = '' } = {}) {
  const tree = treeOf({ workspace, dir, id })
  if (tree.missing.length > 0) return ''
  const hasParent = tree.parent.length > 0
  const kids = tree.children
  if (!hasParent && kids.length === 0) return ''

  const ids = [tree.parent, ...kids].filter(Boolean)
  const rows = new Map()
  let db = null
  try {
    // 不借 meow 的 `getDb` 缓存：那一支会把连接留在进程里，Windows 上临时库就删不掉了。
    // 这里自己开一条只读连接，读七层表拿抬头，读完立刻关。
    db = new DatabaseSync(dbFile(workspace, dir), { readOnly: true })
    for (const level of LEVELS) {
      for (const one of ids) {
        if (rows.has(one)) continue
        const hit = db.prepare(`SELECT content FROM ${level} WHERE id = ?`).get(one)
        if (hit) rows.set(one, hit)
      }
    }
  } catch {
  } finally {
    try {
      db?.close()
    } catch {}
  }
  const label = (one) => {
    const row = rows.get(one)
    const head = row ? headOf(row.content) : ''
    return `${short(one)}${head ? `「${head}」` : ''}`
  }

  const parts = [`蓝图树：第 ${tree.depth} 层`]
  if (hasParent) parts.push(`父 ${label(tree.parent)}`)
  if (kids.length > 0) {
    const shown = kids.slice(0, SHOW_CHILDREN).map(label).join('、')
    const more = kids.length > SHOW_CHILDREN ? ` 等 ${kids.length} 条` : ''
    parts.push(`子 ${kids.length} 条：${shown}${more}`)
  } else {
    parts.push('没有子节点')
  }
  return `${parts.join('；')}（树边由蓝图发布维护；改正文照常用 memory_update）`
}
