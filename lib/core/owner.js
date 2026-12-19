/**
 * 归属账（PLAN-UNIVERSAL §4.1 / P1-2 的第一半）——**这条记忆是谁写的、能给谁看**。
 *
 * 为什么要单独一张旁表而不是给 meow 的七张层表加列：
 *   · meow 的层表是它自己的资产，`ALTER TABLE` 一次就是一次真迁移，七张表七个 ALTER；
 *   · 旁表用 `CREATE TABLE IF NOT EXISTS` 就能存在，老库第一次写入时自动补上，
 *     不写在库里的条目就是「没有归属记录」，读的时候照旧、不报错；
 *   · 归属是**我们这一层**的概念（`agentId` 只有宿主知道），meow 不该被迫知道。
 *
 * 三条纪律：
 *   1. `owner` 只能由服务端填（`exec.agent.id`），工具的入参改不动它——否则「谁写的」可以伪造；
 *   2. 记不上不许影响写入：归属是增强，把记忆写坏才是事故，所有异常吞掉并回一条 note；
 *   3. `update` 不改 `owner`，只把 `last_editor` 换人（PLAN U6）。
 */

/** 作用域三态。 */
export const SCOPES = ['private', 'workspace', 'global']

/** 层 → 默认 scope（PLAN §4.3）。人格是自己的，规矩与事实是工作区的。 */
export const DEFAULT_SCOPE_BY_LEVEL = {
  soul: 'private',
  user: 'private',
  rules: 'workspace',
  fact: 'workspace',
  lesson: 'workspace',
  topic: 'workspace',
  project: 'workspace',
}

const CREATE_SQL = `CREATE TABLE IF NOT EXISTS mem_owner (
  id TEXT PRIMARY KEY,
  owner TEXT,
  scope TEXT,
  visibility TEXT,
  level TEXT,
  last_editor TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  private_since INTEGER
)`

const CREATE_IDX = `CREATE INDEX IF NOT EXISTS mem_owner_owner ON mem_owner(owner, scope)`

// [local-patch 2026-12-17 P468] 归属写入失败时兜底记住「这条仍是 private」的隔离账。
const CREATE_LOST_SQL = `CREATE TABLE IF NOT EXISTS mem_owner_lost (
  id TEXT PRIMARY KEY,
  owner TEXT,
  scope TEXT,
  last_editor TEXT,
  level TEXT,
  created_at INTEGER,
  updated_at INTEGER,
  private_since INTEGER
)`

// [local-patch 2026-12-17 P462] 建表失败只冷却一会儿，不能把归属账判死刑：瞬时锁库恢复后要能自己好。
const OWNER_RETRY_MS = 2000

/** meow 的 MemoryDb（有 p/exec 风格）与裸 node:sqlite 都能跑。 */
function prepareOf(db) {
  if (!db) return null
  if (typeof db.p === 'function') return db.p.bind(db)
  if (typeof db.prepare === 'function') return db.prepare.bind(db)
  return null
}

export function defaultScopeOf(level) {
  return DEFAULT_SCOPE_BY_LEVEL[String(level ?? '')] ?? 'workspace'
}

/** 把入参里的 scope 收敛成三态之一；给不出合法值就退回该层的默认值（不猜、不报错）。 */
export function normalizeScope(asked, level) {
  const v = typeof asked === 'string' ? asked.trim().toLowerCase() : ''
  return SCOPES.includes(v) ? v : defaultScopeOf(level)
}

/**
 * 造一个归属账读写口。
 * @param {object} db meow 的库句柄（有 `p()`）
 */
export function createOwnerStore(db, { clock = Date.now, retryMs = OWNER_RETRY_MS } = {}) {
  let ready = false
  let broken = null
  let retryAt = 0
  const waitMs = Number.isFinite(retryMs) && retryMs >= 0 ? retryMs : OWNER_RETRY_MS
  const hiddenCache = new Map()
  let scopesCache = null

  function ensure() {
    if (ready) return true
    if (broken) return false
    try {
      db.exec?.(CREATE_SQL) ?? db.db?.exec?.(CREATE_SQL)
      if (!db.exec && !db.db?.exec) throw new Error('这个库句柄没有 exec()')
      return (ready = true)
    } catch (err) {
      broken = String(err?.message ?? err)
      return false
    }
  }

  // 建表偶尔成功、偶尔失败：两种句柄的 exec 在不同版本里可能只存在一个，这里两种都试。
  function ensureTable() {
    if (ready) return true
    if (broken && (typeof clock === 'function' ? clock() : Date.now()) < retryAt) return false
    try {
      if (typeof db.exec === 'function') db.exec(CREATE_SQL)
      else if (typeof db.db?.exec === 'function') db.db.exec(CREATE_SQL)
      else throw new Error('这个库句柄没有 exec()')
      // [local-patch 2026-12-17 P477] 索引只是加速；同名旧对象占住索引名时不能让整张归属账不可用。
      try {
        if (typeof db.exec === 'function') db.exec(CREATE_IDX)
        else db.db.exec(CREATE_IDX)
      } catch {}
      if (typeof db.exec === 'function') db.exec(CREATE_LOST_SQL)
      else db.db.exec(CREATE_LOST_SQL)
      // [local-patch 2026-12-14 P177] 老库补 private_since：记「从什么时候起是 private」，
      // 改回公开时只清这一段里留的旧正文，别把 private 之前的公开历史一起删掉。
      try {
        if (typeof db.exec === 'function') db.exec('ALTER TABLE mem_owner ADD COLUMN private_since INTEGER')
        else db.db.exec('ALTER TABLE mem_owner ADD COLUMN private_since INTEGER')
      } catch {
        // 列已存在
      }
      // [local-patch 2026-12-14 P179] 只 ALTER 不补值，老库里已有的 private 行 private_since 是 NULL：
      // 一旦被改成 workspace，调用方按 since=0 清账，P177 之前的行为又回来了。老账分不清哪段是
      // private 时期，只能按「这条记录最早出现的时间」当起点——宁可多清，不能把私密草稿留在历史里。
      try {
        const backfill = "UPDATE mem_owner SET private_since = COALESCE(created_at, updated_at, CAST(strftime('%s','now') AS INTEGER) * 1000) WHERE scope = 'private' AND private_since IS NULL"
        if (typeof db.exec === 'function') db.exec(backfill)
        else db.db.exec(backfill)
      } catch {
        // 补不上就维持 NULL（调用方保守清全部，见 revisions.js）
      }
      // [local-patch 2026-12-17 P472] 隔离账同样要记 private 起点；老库补列并回填。
      try {
        if (typeof db.exec === 'function') db.exec('ALTER TABLE mem_owner_lost ADD COLUMN private_since INTEGER')
        else db.db.exec('ALTER TABLE mem_owner_lost ADD COLUMN private_since INTEGER')
      } catch {
        // 列已存在
      }
      try {
        const backfillLost = "UPDATE mem_owner_lost SET private_since = COALESCE(created_at, updated_at, CAST(strftime('%s','now') AS INTEGER) * 1000) WHERE scope = 'private' AND private_since IS NULL"
        if (typeof db.exec === 'function') db.exec(backfillLost)
        else db.db.exec(backfillLost)
      } catch {
        // 补不上就维持 NULL（调用方保守清全部，见 revisions.js）
      }
      try {
        if (typeof db.exec === 'function') db.exec('ALTER TABLE mem_owner_lost ADD COLUMN last_editor TEXT')
        else db.db.exec('ALTER TABLE mem_owner_lost ADD COLUMN last_editor TEXT')
      } catch {
        // 列已存在
      }
      try {
        const backfillLostEditor = 'UPDATE mem_owner_lost SET last_editor = owner WHERE last_editor IS NULL'
        if (typeof db.exec === 'function') db.exec(backfillLostEditor)
        else db.db.exec(backfillLostEditor)
      } catch {
        // 补不上就按 owner 兜底展示
      }
      ready = true
      broken = null
      retryAt = 0
      return true
    } catch (err) {
      broken = String(err?.message ?? err)
      retryAt = (typeof clock === 'function' ? clock() : Date.now()) + waitMs
      return false
    }
  }

  const p = prepareOf(db)
  const lookupOwners = (ids = []) => {
    const want = [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x !== ''))]
    const map = new Map()
    if (want.length === 0) return { ok: true, map }
    if (!p || !ensureTable()) return { ok: false, map }
    try {
      // [local-patch 2026-12-13 P22] 原来写 `id LIKE ?` + `${x}%`，注释里假设 want 只含
      // `[0-9a-z-]`——导入路径（portability）只要求 id 是非空字符串，`_` / `%` 进得来，
      // 于是拿 `w_ld-2` 能命中 `wXld-2`，把别人的归属标在这条上。substr 比较是纯前缀。
      const clause = want.map(() => 'substr(id, 1, length(?)) = ?').join(' OR ')
      const args = want.flatMap((x) => [x, x])
      for (const row of p(`SELECT id, owner, scope, visibility, last_editor, private_since FROM mem_owner WHERE ${clause}`).all(...args)) {
        map.set(row.id, row)
      }
      // [local-patch 2026-12-17 P471] 主账写不进去时，P468 把 private 记进 mem_owner_lost；
      // 读归属也要合并隔离表，否则巩固/取代会把这条 private 当成「没有归属」而按公开处理。
      for (const row of p(`SELECT id, owner, last_editor, private_since FROM mem_owner_lost WHERE ${clause}`).all(...args)) {
        if (map.has(row.id)) continue
        map.set(row.id, {
          id: row.id,
          owner: row.owner,
          scope: 'private',
          visibility: 'private',
          last_editor: row.last_editor ?? row.owner,
          private_since: row.private_since,
        })
      }
      return { ok: true, map }
    } catch {
      return { ok: false, map }
    }
  }

  return {
    /** 表在不在（只读）。 */
    get available() {
      return p !== null && (ready || ensureTable())
    },
    get error() {
      return broken
    },
    /**
     * 记一条归属。已存在时只更新 `last_editor` / `scope` / `visibility`，**不动 `owner`**。
     * @returns {boolean} 记上了没有（失败不影响调用方继续写记忆）
     */
    record(id, { owner, scope, visibility, level, editor, privateSince } = {}) {
      if (!id || !p) return false
      const now = Date.now()
      const own = typeof owner === 'string' && owner.trim() !== '' ? owner.trim() : null
      const askedScope = typeof scope === 'string' && SCOPES.includes(scope.trim().toLowerCase())
      const askedVisibility = typeof visibility === 'string' && SCOPES.includes(visibility.trim().toLowerCase())
      let priorScope = ''
      let priorSince = 0
      let priorOwner = ''
      const tableOk = ensureTable()
      try {
        if (!tableOk) throw new Error('owner table unavailable')
        const row = p('SELECT owner, scope, visibility, private_since FROM mem_owner WHERE id = ?').get(id)
        priorScope = String(row?.scope ?? '')
        priorSince = Number(row?.private_since ?? 0) || 0
        priorOwner = typeof row?.owner === 'string' ? row.owner.trim() : ''
        // [P607] 合并写入可能复用别的 agent 的共享条目；它给的 scope 不能收窄或放宽原主人的边界。
        const keepsOwnerBoundary = Boolean(row && priorOwner !== '' && priorOwner !== (own ?? ''))
        // 合并写入常常不重复传 scope：已有条目要保留原边界，不能拿“没传”当成“改成默认”。
        const sc = keepsOwnerBoundary
          ? (row.scope || row.visibility)
          : askedScope
            ? normalizeScope(scope, level)
            : askedVisibility
              ? normalizeScope(visibility, level)
              : row
                ? row.scope
                : normalizeScope(scope, level)
        // [local-patch 2026-12-16 P422] scope 与 visibility 是同一个可见范围的两列，读侧只认 scope；
        // 改 scope 时把旧 visibility 留下会让导出/导入带着自相矛盾的归属，这里始终同步写入。
        const vis = sc
        // 进 private 时记起点；离开时清掉。普通更新（scope 没变）沿用原起点。
        const wasPrivate = String(row?.scope ?? '') === 'private'
        const keptSince = Number(privateSince) > 0 ? Number(privateSince) : 0
        const since = sc === 'private' ? (wasPrivate ? Number(row?.private_since ?? 0) || now : keptSince || now) : null
        if (row) {
          // owner 只在空着时补写：合并写入不能把别人写的条目“接管”过去。
          p('UPDATE mem_owner SET owner = COALESCE(NULLIF(owner, \'\'), ?), scope = ?, visibility = ?, last_editor = ?, updated_at = ?, private_since = ? WHERE id = ?')
            .run(own, sc, vis, editor ?? own, now, since, id)
        } else {
          p('INSERT INTO mem_owner (id, owner, scope, visibility, level, last_editor, created_at, updated_at, private_since) VALUES (?,?,?,?,?,?,?,?,?)')
            .run(id, own, sc, vis, String(level ?? ''), editor ?? own, now, now, since)
        }
        try { p('DELETE FROM mem_owner_lost WHERE id = ?').run(id) } catch {}
        return true
      } catch {
        // [local-patch 2026-12-17 P477] ensureTable 失败也不能直接放弃：先尽力保证隔离表存在，
        // 让主表建表/建索引失败时 private 仍能落进隔离账。
        if (!tableOk) {
          try {
            if (typeof db.exec === 'function') db.exec(CREATE_LOST_SQL)
            else if (typeof db.db?.exec === 'function') db.db.exec(CREATE_LOST_SQL)
          } catch {}
        }
        // [local-patch 2026-12-17 P468] 主归属表写不进去时，用隔离账保住「别人不可见」这条边界。
        try {
          const wanted = askedScope
            ? normalizeScope(scope, level)
            : askedVisibility
              ? normalizeScope(visibility, level)
              : priorScope || normalizeScope(undefined, level)
          if (wanted === 'private' && own) {
            let lostSince = now
            if (priorScope === 'private') lostSince = priorSince > 0 ? priorSince : null
            else {
              try {
                const oldLost = p('SELECT private_since FROM mem_owner_lost WHERE id = ?').get(id)
                const oldValue = Number(oldLost?.private_since ?? 0) || 0
                if (oldValue > 0) lostSince = oldValue
              } catch {}
            }
            p('INSERT INTO mem_owner_lost (id, owner, scope, level, created_at, updated_at, private_since, last_editor) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET owner = excluded.owner, scope = excluded.scope, level = excluded.level, updated_at = excluded.updated_at, private_since = COALESCE(excluded.private_since, mem_owner_lost.private_since), last_editor = excluded.last_editor')
              .run(id, own, 'private', String(level ?? ''), now, now, lostSince, editor ?? own)
          }
        } catch {}
        return false
      }
    },
    /**
     * 只换「谁最后动过」，不碰 owner / scope / visibility。
     * `memory_update` 走这条：改内容不等于改主人，也不该顺手把别人设的边界改回默认。
     */
    touch(id, { editor } = {}) {
      if (!id || !p || !ensureTable()) return false
      try {
        let changed = 0
        const at = Date.now()
        changed += Number(p('UPDATE mem_owner SET last_editor = ?, updated_at = ? WHERE id = ?').run(editor ?? null, at, id)?.changes ?? 0)
        try {
          changed += Number(p('UPDATE mem_owner_lost SET last_editor = ?, updated_at = ? WHERE id = ?').run(editor ?? null, at, id)?.changes ?? 0)
        } catch { /* 隔离表不可写时仍以主表命中为准 */ }
        return changed > 0
      } catch {
        return false
      }
    },
    /**
     * 按 id 批量取归属。查不到的不出现在返回里（不是错误，是「没有归属记录」）。
     *
     * **前缀也算命中**：调用方（`tagOwners`）是从回执/检索文本里认 id 的，那里可能是完整 id，
     * 也可能是 8 / 9 位的行首短形态。而这里存的是**完整 id**——meow 的 id 是
     * `<base36 毫秒时间戳>-<26 位 hex>`。只做精确匹配等于让短形态一条都查不到，标签全掉。
     * 所以查询一律走 `id LIKE '片段%'`。
     *
     * 前缀撞了（同一 36 ms 窗口里连写几条）怎么办：这里照实返回**所有**候选，由 `tagOwners`
     * 决定——owner/scope 一致的照标，不一致的不标。标记是展示层增强，宁可不标，也不说假话。
     */
    /** 归属查询的严格版：`ok:false` 专指表不可读，调用方要把它和「确实没有记录」分开。 */
    ownerLookup(ids = []) {
      return lookupOwners(ids)
    },
    ownersOf(ids = []) {
      return lookupOwners(ids).map
    },
    /**
     * 对 `selfId` 来说**看不见**的条目 id 集合：别人写的 private。
     *
     * 三条口径，都是有意的：
     *   · 只挡 `private`。`workspace` / `global` 就是拿来共享的，挡掉等于把功能关掉；
     *   · `owner` 为空的 private **不挡**——那是没有归属记录的老条目（0.9 之前写的全是），
     *     一挡就等于把历史记忆整库藏起来，这不是隐私，这是事故；
     *   · 查表失败返回空集：宁可多看见一条，不可让检索整支崩掉（同 record 的纪律）。
     */
    hiddenFor(selfId) {
      const out = new Set()
      const self = typeof selfId === 'string' && selfId !== '' ? selfId : null
      if (self === null || !p) return out
      const cached = () => {
        const one = hiddenCache.get(self)
        return one ? new Set(one) : new Set()
      }
      if (!ensureTable()) return cached()
      try {
        for (const row of p(`SELECT id FROM mem_owner
                              WHERE scope = 'private' AND owner IS NOT NULL AND owner <> ?
                              UNION
                              SELECT id FROM mem_owner_lost
                              WHERE scope = 'private' AND owner IS NOT NULL AND owner <> ?
                                AND NOT EXISTS (SELECT 1 FROM mem_owner m WHERE m.id = mem_owner_lost.id)`).all(self, self)) {
          out.add(String(row.id))
        }
        hiddenCache.set(self, new Set(out))
      } catch {
        return cached()
      }
      return out
    },
    /** [local-patch P177] 这条从什么时候起是 private（0 表示不知道/不是 private）。 */
    privateSinceOf(id) {
      if (!id || !p || !ensureTable()) return 0
      try {
        const row = p('SELECT private_since FROM mem_owner WHERE id = ?').get(id)
        if (row) return Number(row?.private_since ?? 0) || 0
        // [local-patch 2026-12-17 P472] 隔离账里的 private 也要有起点，改范围时只清 private 时期历史。
        const lost = p('SELECT private_since FROM mem_owner_lost WHERE id = ?').get(id)
        return Number(lost?.private_since ?? 0) || 0
      } catch {
        return 0
      }
    },
    /**
     * 全库「短 id → scope」的表（窄：只有两列，不碰正文）。
     *
     * 给三段召回用：检索时要把候选按 `private` / `workspace` / `global` 分三段各自打分，
     * 而 scope 只记在这张旁表里——引擎（meow）不认识 `mem_owner`，也不该认识。
     * 为什么给全表而不是按候选 id 现查：一段 `SELECT ... WHERE id IN (?,?,…)` 也要拼几百个占位符，
     * 而这条窄 SELECT 一次就能读完（几千行、几十 KB），比两遍查询更便宜也更好解释。
     * 读失败返回空表 = 三段退化成一段 = 单池旧行为（同 hiddenFor 的纪律：降级成能看，不降成看不见）。
     */
    scopeMapFor() {
      const out = new Map()
      if (!p) return out
      if (!ensureTable()) return scopesCache ? new Map(scopesCache) : out
      try {
        for (const row of p('SELECT id, scope FROM mem_owner').all()) {
          if (!row || !row.id) continue
          out.set(String(row.id), String(row.scope ?? 'workspace'))
        }
        for (const row of p('SELECT id, scope FROM mem_owner_lost').all()) {
          if (!row || !row.id) continue
          const key = String(row.id)
          if (!out.has(key)) out.set(key, String(row.scope ?? 'workspace'))
        }
        scopesCache = new Map(out)
      } catch {
        if (scopesCache) return new Map(scopesCache)
      }
      return out
    },
    /** 谁在这个库里写过东西（UI / 面板用）。 */
    agents() {
      if (!p || !ensureTable()) return []
      try {
        // [local-patch 2026-12-17 P473] 隔离账里的 private 也要算进「谁写过」；同 id 时主表优先。
        return p(`SELECT owner, COUNT(*) AS n, MIN(created_at) AS first, MAX(updated_at) AS last
                    FROM (
                      SELECT owner, created_at, updated_at FROM mem_owner WHERE owner IS NOT NULL
                      UNION ALL
                      SELECT owner, created_at, updated_at FROM mem_owner_lost
                        WHERE owner IS NOT NULL AND id NOT IN (SELECT id FROM mem_owner)
                    ) GROUP BY owner ORDER BY n DESC`).all()
      } catch {
        return []
      }
    },
    /**
     * 一张只读的分布账（UI 概览 / 共享矩阵用）：总数、三档 scope 各几条、七层各几条。
     *
     * 与 `agents()` 的区别：那条是「谁写的」，这条是「按什么分」。**不建表**——UI 打开
     * 一个还没有归属记录的老库时不该顺手写盘（只读面板一次写都不该有）。
     */
    census() {
      const out = { total: 0, scopes: { private: 0, workspace: 0, global: 0 }, layers: {}, matrix: {}, owners: 0 }
      if (!p) return out
      const seen = new Set()
      const hasTable = (name) => {
        try {
          return Boolean(p("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))
        } catch {
          return false
        }
      }
      const rows = []
      if (hasTable('mem_owner')) {
        try {
          rows.push(...p('SELECT scope, level, owner, COUNT(*) AS n FROM mem_owner GROUP BY scope, level, owner').all())
        } catch {}
      }
      // [local-patch 2026-12-17 P473] 隔离账里的 private 也要计入分布；只读检查，不能顺手建表。
      if (hasTable('mem_owner_lost')) {
        try {
          const sql = hasTable('mem_owner')
            ? "SELECT scope, level, owner, COUNT(*) AS n FROM mem_owner_lost WHERE id NOT IN (SELECT id FROM mem_owner) GROUP BY scope, level, owner"
            : 'SELECT scope, level, owner, COUNT(*) AS n FROM mem_owner_lost GROUP BY scope, level, owner'
          rows.push(...p(sql).all())
        } catch {}
      }
      for (const row of rows) {
        const n = Number(row?.n ?? 0)
        out.total += n
        const sc = SCOPES.includes(String(row?.scope)) ? String(row?.scope) : 'workspace'
        out.scopes[sc] += n
        const lv = String(row?.level ?? '?')
        out.layers[lv] = (out.layers[lv] ?? 0) + n
        const cell = out.matrix[lv] ?? (out.matrix[lv] = { private: 0, workspace: 0, global: 0 })
        cell[sc] += n
        if (row?.owner) seen.add(String(row.owner))
      }
      out.owners = seen.size
      return out
    },
  }
}

/**
 * 给行里的 id 加来源标签（PLAN U6：A 写的条目，B 读到时带 `agent:A`）。
 *
 * 这是**文本层**的做法，故意的：meow 的七层渲染有十几处，改它等于把「回执文案」这条资产
 * 重新过一遍；而「哪个 id 属于谁」是查表得来的事实，标签只是把它印在 id 旁边。
 *
 * 认两种形态，都是实测出来的：
 *   1. 回执行里的方括号 id：`[0mwxux1f6-709dde1a98df49729b9f192c10]`（8 位短 id + `-` + 32 位）
 *   2. 行首裸短 id：`- 0mwxux1f（fact）`
 * 正文里同形的 8 位串（构建号、哈希）不会被标——它们不在方括号里，也不在行首。
 */
const BRACKET_ID = /\[([0-9a-z]{8}[0-9a-z-]{0,32})\]/g
// 行首裸 id 也要**整段**吃下：meow 的前缀是 9 位（`Date.now().toString(36).padStart(9,'0')`），
// 只抓 8 位会把标签插进 id 中间（`- 0mzzzzzz`[agent:codex]`z（fact）`）——0.9.0 实测踩到。
const LINE_ID = /(^|\n)([ \t]*(?:[-*+]\s+|\d+\.\s+)?)([0-9a-z]{8}[0-9a-z-]*)(?=[\]（(\s，,）)]|$)/g

export function tagOwners(text, store, selfId) {
  let out = String(text ?? '')
  if (out === '' || !store) return out
  const ids = new Set()
  for (const m of out.matchAll(BRACKET_ID)) ids.add(m[1])
  for (const m of out.matchAll(LINE_ID)) ids.add(m[3])
  if (ids.size === 0) return out
  const owners = store.ownersOf([...ids])
  if (owners.size === 0) return out
  /**
   * 精确 id 优先；只剩 8 位形态（老回执、行首裸短 id）才按前缀找。
   *
   * 前缀撞车（同一 36 ms 窗口里连写几条）时**只有在撞的那几条 owner/scope 完全一致**才敢用
   * ——那种情况标哪条都一样。owner 或 scope 不一致就返回 null（不加标签）：
   * 不标是「没说」，标错是「说错话」，后者更坏。0.9.0 之前这里随手取第一条，
   * Linux CI 上就出现了「私事被标成 [global]」这种假话（docs/INTERNAL.md 9.292）。
   */
  const find = (idLike) => {
    const exact = owners.get(idLike)
    if (exact) return exact
    const hits = []
    for (const [full, row] of owners) if (full.startsWith(idLike)) hits.push(row)
    if (hits.length === 0) return null
    const first = hits[0]
    return hits.every((r) => r.owner === first.owner && r.scope === first.scope) ? first : null
  }
  out = out.replace(BRACKET_ID, (whole, id) => {
    const row = find(id)
    if (!row) return whole
    const tag = labelOf(row, selfId)
    return tag ? `${whole}${tag}` : whole
  })
  out = out.replace(LINE_ID, (whole, lead, indent, idLike) => {
    const row = find(idLike)
    if (!row) return whole
    const tag = labelOf(row, selfId)
    return tag ? `${lead}${indent}${idLike}${tag}` : whole
  })
  return out
}

/** `[self]` / `[agent:x]` / `[global]`；没有归属记录就不加标签（不写「未知」，那是假话）。 */
export function labelOf(row, selfId) {
  const owner = typeof row?.owner === 'string' ? row.owner : ''
  const scope = typeof row?.scope === 'string' ? row.scope : ''
  if (scope === 'global') return '`[global]`'
  if (owner === '') return ''
  if (selfId && owner === selfId) return '`[self]`'
  return `\`[agent:${owner}]\``
}

/**
 * 算这一轮调用要给引擎看的可见性（挂在 `exec.visibility` 上）。
 *
 * 为什么要现算：写完一条 private 的下一次调用就该挡，改 scope 的下一次也该放开。
 * 一条 `SELECT id` 很轻，不值得缓存——缓存错了就是「刚写的私密条目被人搜到」。
 *
 * `scopes` 是三段召回的分段账（`短 id → scope`）：没有它，引擎只能把七层的候选塞进一个池子
 * 打分，`private` / `workspace` / `global` 三种不同可比性的条目就被当成同一把尺子量。
 * 拿不到这张表（老库、表坏了）就是空表，引擎按单池跑——行为与 0.9 之前逐位一致。
 *
 * @returns {{self: string, hidden: Set<string>, scopes: Map<string,string>}}
 */
export function buildVisibility(store, selfId, extraHidden = null) {
  const self = typeof selfId === 'string' && selfId !== '' ? selfId : 'core'
  const own = store && typeof store.hiddenFor === 'function' ? store.hiddenFor(self) : new Set()
  // [local-patch 2026-12-13 P158] 别的工作区的 private 条目并进来：星图索引所有工作区，
  // 本工作区的归属账看不到别处的 private，不并就等于没挡（见 core/foreign-private.js）。
  let hidden = own
  if (extraHidden && extraHidden.length > 0) {
    hidden = new Set(own ?? [])
    for (const id of extraHidden) {
      const one = String(id ?? '').trim()
      if (one !== '') hidden.add(one)
    }
  }
  const scopes = store && typeof store.scopeMapFor === 'function' ? store.scopeMapFor() : new Map()
  return { self, hidden, scopes }
}
