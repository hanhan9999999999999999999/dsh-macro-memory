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
import { LEVELS, hiddenHit } from './shared.js'
import { clipText } from './clip.js'
// [local-patch 2026-12-16 P358] 蓝图树回执同样给出可抄的 id；8 位前缀撞车时用最短唯一前缀。
import { shortIdsOf, shortenId } from './shortid.js'
import { assertDirectoryChain } from './reclaim.js'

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
  return clipText(first, HEAD_MAX)
}

/**
 * 一条记忆在蓝图树里的位置：父（可能多个）、子、层级（根 = 1）。
 * `missing` 只用于内部判断（no-workspace / no-db / no-table / read-failed），对外闭嘴。
 */
export function treeOf({ workspace = '', dir = '.dsh-meow', id = '', hidden = null } = {}) {
  const out = { parent: '', parents: [], children: [], depth: 0, missing: '' }
  const want = String(id ?? '').trim()
  if (want === '') {
    out.missing = 'bad-arg'
    return out
  }
  if (typeof workspace !== 'string' || workspace.length === 0) {
    out.missing = 'no-workspace'
    return out
  }
  let db = null
  try {
    assertDirectoryChain(dbFile(workspace, dir), { workspace, label: '记忆库存储', code: 'MACRO_STORAGE_LINKED' })
    if (!existsSync(dbFile(workspace, dir))) {
      out.missing = 'no-db'
      return out
    }
    db = new DatabaseSync(dbFile(workspace, dir))
    const table = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_tree'")
      .get()
    if (!table) {
      out.missing = 'no-table'
      return out
    }
    // [local-patch 2026-12-16 P397] memory_read 接收最短唯一前缀；树边查询也按同一口径解析节点，撞车时不猜。
    const matches = db
      .prepare(`SELECT DISTINCT node_id FROM (
        SELECT child_id AS node_id FROM memory_tree WHERE child_id <> ''
        UNION
        SELECT parent_id AS node_id FROM memory_tree WHERE parent_id <> ''
      ) WHERE substr(node_id, 1, length(?)) = ?`)
      .all(want, want)
      .map((one) => String(one.node_id ?? ''))
      .filter(Boolean)
    const nodeId = matches.includes(want) ? want : matches.length === 1 ? matches[0] : ''
    if (nodeId === '') {
      out.missing = matches.length > 1 ? 'ambiguous' : 'not-found'
      return out
    }
    const parentRows = db
      .prepare('SELECT parent_id FROM memory_tree WHERE child_id = ? ORDER BY created_at, parent_id')
      .all(nodeId)
    const parentAll = parentRows.map((one) => String(one.parent_id ?? ''))
    const rootMark = parentAll.some((one) => one === '')
    // [local-patch 2026-12-16 P398] 蓝图树附带信息也要按可见性过滤，private 父/子的标题和 id 都不能漏。
    out.parents = [
      ...new Set(parentAll.filter((one) => one !== '' && !hiddenHit(hidden, one))),
    ]
    // `parent` 留一个单数入口给老调用方；多父时它只是第一个，别拿它当全部。
    out.parent = out.parents[0] ?? ''
    const kids = db
      .prepare('SELECT DISTINCT child_id FROM memory_tree WHERE parent_id = ? ORDER BY created_at, child_id')
      .all(nodeId)
    out.children = kids
      .map((one) => String(one.child_id ?? ''))
      .filter((one) => one !== '' && !hiddenHit(hidden, one))
    // 层级：从每个父往上找，取最短的那条（多父时「离根最近的位置」才是它的高度）。
    // 有一条边的父端是空串，说明它同时被摆成根——那就是第 1 层。
    // 广度优先，第一次走到没有父的节点就是最短高度；环由 seen 挡住，MAX_DEPTH 兜底。
    let depth = 1
    if (!rootMark) {
      let frontier = out.parents.slice()
      let level = 1
      const seen = new Set([nodeId])
      outer: while (frontier.length > 0 && level < MAX_DEPTH) {
        level++
        const next = []
        for (const one of frontier) {
          if (seen.has(one) || hiddenHit(hidden, one)) continue
          seen.add(one)
          // [local-patch 2026-12-20 P718] 祖先和起点一样：有空父边就已到根，其他父边不能再把层数推远。
          const around = db
            .prepare('SELECT parent_id FROM memory_tree WHERE child_id = ?')
            .all(one)
            .map((up) => String(up.parent_id ?? ''))
          if (around.some((up) => up === '')) {
            depth = level
            break outer
          }
          const ups = around.filter((up) => up !== '' && !hiddenHit(hidden, up))
          if (ups.length === 0) {
            depth = level
            break outer
          }
          next.push(...ups)
        }
        frontier = next
      }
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
export function treeNote({ workspace = '', dir = '.dsh-meow', id = '', hidden = null } = {}) {
  const tree = treeOf({ workspace, dir, id, hidden })
  if (tree.missing.length > 0) return ''
  const hasParent = tree.parents.length > 0
  const kids = tree.children
  if (!hasParent && kids.length === 0) return ''

  const ids = [...tree.parents, ...kids].filter(Boolean)
  const rows = new Map()
  let db = null
  let shortIndex = null
  try {
    assertDirectoryChain(dbFile(workspace, dir), { workspace, label: '记忆库存储', code: 'MACRO_STORAGE_LINKED' })
    // 不借 meow 的 `getDb` 缓存：那一支会把连接留在进程里，Windows 上临时库就删不掉了。
    // 这里自己开一条只读连接，读七层表拿抬头，读完立刻关。
    db = new DatabaseSync(dbFile(workspace, dir), { readOnly: true })
    shortIndex = shortIdsOf({ p: (sql) => db.prepare(sql) })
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
    return `${shortenId(shortIndex, one)}${head ? `「${head}」` : ''}`
  }

  const parts = [`蓝图树：第 ${tree.depth} 层`]
  if (hasParent) {
    const shown = tree.parents.slice(0, 3).map(label).join('、')
    const more = tree.parents.length > 3 ? ` 等 ${tree.parents.length} 个位置` : ''
    const many = tree.parents.length > 1 ? `（${tree.parents.length} 个位置）` : ''
    parts.push(`父 ${shown}${more}${many}`)
  }
  if (kids.length > 0) {
    const shown = kids.slice(0, SHOW_CHILDREN).map(label).join('、')
    const more = kids.length > SHOW_CHILDREN ? ` 等 ${kids.length} 条` : ''
    parts.push(`子 ${kids.length} 条：${shown}${more}`)
  } else {
    parts.push('没有子节点')
  }
  return `${parts.join('；')}（树边由蓝图发布维护；改正文照常用 memory_update）`
}
