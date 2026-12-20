/**
 * [0.52.0 · F21] `memory_search` 的条件列表：按项目 / 层级 / 状态 / 时间浏览，
 * 按最近更新、创建时间或重要度排序，用 offset + k 分页。
 *
 * 为什么要单开一层：检索回答的是「哪几条和这句话相关」，但清理旧账、审一个项目的
 * 全部规则、确认某层有没有漏记，问的是「符合这些条件的到底有哪些」。后者如果用关键词
 * 硬凑，会把「没排上来」误读成「库里没有」。列表只读当前状态，不跑打分、不扩星图、
 * 不读写高频问句缓存，也不改任何条目。
 *
 * 三条边界：
 *   ① 只读：不插入、不更新、不删除，连预计算缓存也不碰；
 *   ② 硬过滤：project / level / status / days 都是过滤条件，不是排序偏好；
 *   ③ 不静默：空结果、offset 越界、非法 sort/status/level 都要说清原因。
 */
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import fs from 'node:fs'
import path from 'node:path'
import { shortIdsOf, shortenId } from './shortid.js'
import { hiddenHit } from './visibility.js'
import { readExpiries, expiryDateOf } from './expiry.js'
import { shapeOf } from './shared.js'

/** 七层固定顺序；列表默认全部层级（与检索默认不含 project/soul 不同）。 */
export const LIST_LEVELS = ['soul', 'user', 'rules', 'fact', 'lesson', 'topic', 'project']
export const LIST_SORTS = ['recent', 'created', 'importance']
export const LIST_STATUSES = ['active', 'stale', 'archived', 'all']

export const LIST_DEFAULT_LIMIT = 20
export const LIST_MAX_LIMIT = 50
export const LIST_MAX_OFFSET = 100000
export const LIST_PREVIEW_DEFAULT = 80
export const LIST_PREVIEW_MAX = 200

const SORT_LABELS = { recent: '最近更新', created: '创建时间', importance: '重要度' }

function tokensOf(raw) {
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

/** 项目名统计口径：只把「仅大小写不同」的名字并成一项；项目查询仍按原名精确匹配。 */
function projectCaseKey(name) {
  return name.toLowerCase()
}

/** 平局时偏爱小写更多的写法：`dsh-case` 比 `DSH-CASE` 更像用户日常输入。 */
function projectCaseScore(name) {
  let score = 0
  for (const ch of name) {
    if (ch === ch.toLowerCase() && ch !== ch.toUpperCase()) score++
  }
  return score
}

function canonicalProject(spellings) {
  return [...spellings.entries()]
    .sort((a, b) => b[1] - a[1]
      || projectCaseScore(b[0]) - projectCaseScore(a[0])
      || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))[0][0]
}

function projectMatches(row, wanted) {
  if (wanted.length === 0) return true
  const raw = row?.project
  // [local-patch 2026-12-16 P326] 与引擎 projectCovers 同口径：NULL 与全局标记
  // （全局 / global / promptLang 自定义 project.global）对任意项目过滤可见。
  if (raw === null) return true
  if (typeof raw === 'string' && Meow.isGlobalProject(raw)) return true
  // [local-patch 2026-12-16 P347] 混合字段里的全局标记不是项目成员：与 P345 后的
  // projectList 同口径，避免查询「全局/自定义全局标记」时误收 gamma,全局 这类条目。
  const have = tokensOf(raw).filter((one) => !Meow.isGlobalProject(one))
  return wanted.some((one) => have.includes(one))
}

function stampOf(ts) {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return '—'
  const d = new Date(n)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function oneLine(raw, max) {
  const flat = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat === '') return ''
  // [local-patch 2026-12-13 P68] 按 UTF-16 码元切会把 emoji/生僻字劈成半个代理对，
  // 列表标题与首句里出现 U+FFFD。按码点切，边界上那个字符整个不进标题。
  const chars = Array.from(flat)
  if (max <= 0 || chars.length <= max) return flat
  return `${chars.slice(0, Math.max(1, max - 1)).join('')}…`
}

function titleOf(row) {
  const title = oneLine(row?.title, 48)
  if (title !== '') return title
  return oneLine(row?.content, 36)
}

const NUMBER_UNITS = { days: '天数', k: '条数', limit: '条数', offset: '起始位置（从 0 起）', content_max: '字数' }

function numberArg(raw, name, def, min, max) {
  if (raw === undefined || raw === null || raw === '') return def
  // [local-patch 2026-12-14 P213] Number(true)=1、Number(['3'])=3：布尔和数组以前被悄悄当成
  // 天数/条数/起始位置/字数，回执只字不提。只认数字和数字字符串。
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new Error(`memory_search mode="list"：${name} 要给成数字（${NUMBER_UNITS[name] ?? '数字'}），你给的是 ${shapeOf(raw)}——这跟「没给」不是一回事，这一页没有列。`)
  }
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Error(`memory_search mode="list"：${name} 要给成数字（${NUMBER_UNITS[name] ?? '数字'}），这次给的是「${raw}」。`)
  return Math.min(max, Math.max(min, Math.trunc(n)))
}

function sortRows(rows, sort) {
  const byId = (a, b) => String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
  return rows.sort((a, b) => {
    if (sort === 'created') {
      return (Number(b?.created_at ?? 0) - Number(a?.created_at ?? 0)) || byId(a, b)
    }
    if (sort === 'importance') {
      return (Number(b?.importance ?? 1) - Number(a?.importance ?? 1))
        || (Number(b?.updated_at ?? b?.created_at ?? 0) - Number(a?.updated_at ?? a?.created_at ?? 0))
        || byId(a, b)
    }
    return (Number(b?.updated_at ?? b?.created_at ?? 0) - Number(a?.updated_at ?? a?.created_at ?? 0))
      || (Number(b?.created_at ?? 0) - Number(a?.created_at ?? 0))
      || byId(a, b)
  })
}

const PROJECT_LEVELS = new Set(['project', 'fact', 'lesson', 'topic', 'rules'])

/**
 * [local-patch 2026-12-17 P457] 列表第一趟只取筛选/排序要用的列。
 * 以前走 db.list 会把七层所有正文整表读进内存，只为了筛出 20 条。
 */
function listMetaRows(db, level, status) {
  const projectCol = PROJECT_LEVELS.has(level) ? 'project' : 'NULL AS project'
  const where = status === 'all' ? '' : ' WHERE status = ?'
  const args = status === 'all' ? [] : [status]
  return db.p(`SELECT id, status, ${projectCol}, importance, created_at, updated_at FROM ${level}${where} ORDER BY created_at DESC`)
    .all(...args)
    .map((r) => ({
      id: String(r.id),
      level,
      status: String(r.status),
      project: r.project == null ? null : String(r.project),
      importance: Number(r.importance ?? 1),
      created_at: Number(r.created_at),
      updated_at: Number(r.updated_at),
    }))
}

function filtersOf(opts, levels) {
  const parts = [`status=${opts.status}`, `sort=${opts.sort}`, `level=${levels.length === LIST_LEVELS.length ? '全部' : levels.join(',')}`]
  if (opts.project !== '') parts.push(`project=${opts.project}`)
  if (opts.days > 0) parts.push(`days=${opts.days}（按更新时间）`)
  return parts.join(' · ')
}

/**
 * 读一页。返回结构给 renderListPage；测试也可以只核对 rows/total/offset。
 *
 * `limit` 是内部名，外部 memory_search 用 `k`；两者都给时 `k` 优先。
 */
export function listPage(opts = {}) {
  const workspace = String(opts.workspace ?? '')
  if (workspace === '') {
    throw new Error('memory_search mode="list"：当前工作区为空，读不到记忆库——先确认会话工作区，再来列条目。')
  }
  const dir = String(opts.dir ?? '.dsh-meow')
  const status = String(opts.status ?? 'active').trim().toLowerCase()
  if (!LIST_STATUSES.includes(status)) {
    throw new Error(`memory_search mode="list"：status 只认 ${LIST_STATUSES.join(' / ')}，这次给的是「${opts.status}」。`)
  }
  const sort = String(opts.sort ?? 'recent').trim().toLowerCase()
  if (!LIST_SORTS.includes(sort)) {
    throw new Error(`memory_search mode="list"：sort 只认 ${LIST_SORTS.join(' / ')}，这次给的是「${opts.sort}」。`)
  }

  const levelRaw = String(opts.level ?? '').trim()
  const levels = levelRaw === '' ? LIST_LEVELS.slice() : tokensOf(levelRaw)
  for (const one of levels) {
    if (!LIST_LEVELS.includes(one)) {
      throw new Error(`memory_search mode="list"：level 只认 ${LIST_LEVELS.join(' / ')}（逗号多选），这次给的是「${one}」。`)
    }
  }
  const uniqueLevels = [...new Set(levels)]
  const projectRaw = String(opts.project ?? '').trim()
  const projectLabel = String(opts.projectLabel ?? projectRaw).trim()
  const wantedProjects = projectRaw === '*' ? [] : tokensOf(projectRaw)
  const days = numberArg(opts.days, 'days', 0, 0, 36500)
  // [local-patch 2026-12-15 P258] limit 是 memory_search 已有的分页备用名：k 不在时用它，
  // 报错也要报出用户真正给的那个名字，不能把 limit 的坏形状说成 k。
  const kGiven = opts.k !== undefined && opts.k !== null && opts.k !== ''
  const limitRaw = kGiven ? opts.k : opts.limit
  const limit = numberArg(limitRaw, kGiven ? 'k' : 'limit', LIST_DEFAULT_LIMIT, 1, LIST_MAX_LIMIT)
  const offset = numberArg(opts.offset, 'offset', 0, 0, LIST_MAX_OFFSET)
  const preview = numberArg(opts.content_max, 'content_max', LIST_PREVIEW_DEFAULT, 1, LIST_PREVIEW_MAX)
  // [local-patch 2026-12-13 P20] 列表也是「读」：别人的 private 条目不能从这里整页翻出来。
  // 过滤放在取行之后、计数之前，于是 total / 分页 / 尾部「还有几条」都按可见集算。
  const hidden = opts.hidden instanceof Set
    ? opts.hidden
    : new Set(Array.isArray(opts.hidden) ? opts.hidden.map(String) : [])
  const now = Number.isFinite(Number(opts.now)) && Number(opts.now) > 0 ? Number(opts.now) : Date.now()
  const cutoff = days > 0 ? now - days * 86400000 : 0

  let db
  try {
    db = Meow.readDb(workspace, dir).db
  } catch (err) {
    throw new Error(`memory_search mode="list"：读取记忆库失败（${String(err?.message ?? err)}）。`)
  }

  const rows = []
  for (const level of uniqueLevels) {
    let got = []
    try {
      got = listMetaRows(db, level, status)
    } catch {
      // 某一层还没建表：跳过这一层，不影响其它层。
      continue
    }
    for (const row of got) {
      // [local-patch 2026-12-13 P45] 隐藏账里可能是 8 位短 id：按前缀认（与 P44/P43 同口径）。
      if (hiddenHit(hidden, row?.id)) continue
      if (status !== 'all' && String(row?.status ?? 'active') !== status) continue
      if (!projectMatches(row, wantedProjects)) continue
      if (cutoff > 0 && Number(row?.updated_at ?? row?.created_at ?? 0) < cutoff) continue
      rows.push({ ...row, level })
    }
  }
  sortRows(rows, sort)

  const total = rows.length
  const shortIndex = shortIdsOf(db)
  // [local-patch 2026-12-13 P80] 列表原来把「已过期」的条目印得和活着的一模一样：检索会把它
  // 往后压、memory_read 会说它过期，只有列表这一个面看不出来。这里只读到期账（不写库）。
  const expiries = readExpiries({ workspace, dir, ids: rows.map((row) => row.id) })
  const expiredAtOf = (row) => {
    const got = expiries.get(String(row?.id ?? ''))
    const at = Number(got?.at ?? 0)
    return at > 0 && at <= now ? at : 0
  }
  const expiredTotal = rows.reduce((n, row) => n + (expiredAtOf(row) > 0 ? 1 : 0), 0)
  const picked = rows.slice(offset, offset + limit)
  const idsByLevel = new Map()
  for (const row of picked) {
    const bucket = idsByLevel.get(row.level) ?? []
    bucket.push(row.id)
    idsByLevel.set(row.level, bucket)
  }
  const fullByLevel = new Map()
  for (const [level, ids] of idsByLevel) {
    try {
      const got = db.p(`SELECT * FROM ${level} WHERE id IN (${ids.map(() => '?').join(', ')})`).all(...ids)
      fullByLevel.set(level, new Map(got.map((raw) => {
        const row = db.fromRow(level, raw)
        return [row.id, row]
      })))
    } catch {
      // 条目在元数据与正文两次查询之间被删：退回元数据，不让整页失败。
    }
  }
  const pageRows = picked.map((meta) => {
    const row = fullByLevel.get(meta.level)?.get(meta.id) ?? meta
    return {
      ...row,
      level: meta.level,
      _short: shortenId(shortIndex, meta.id),
      _title: titleOf(row),
      _summary: oneLine(row?.content, preview),
      _expired: expiredAtOf(meta),
    }
  })
  return { rows: pageRows, total, expiredTotal, offset, limit, sort, status, project: projectLabel, level: levelRaw, days, preview, now, levels: uniqueLevels }
}

/**
 * 库概况：只数条数，不读正文。
 *
 * 为什么不让 `macro-memory stats` 走 listPage：那条路会把每一层的全部行（含 content）
 * 读进内存，只为了数个数；库大了纯属浪费。这里直接 GROUP BY status, project 数一次。
 * 老库某一层没有 project 列（或没有 db.p）时退回 db.list，结果一样，只是慢一点。
 *
 * 口径：total = active + stale + archived，**不含**未知状态（出现就并入 active，与列表一致）。
 * 只读：库文件还没建就直接回零账，绝不为了「看一眼」在工作区里建出 `.dsh-meow/`。
 */
export function libraryCounts(workspace, dir = '.dsh-meow') {
  const ws = String(workspace ?? '')
  if (ws === '') {
    throw new Error('macro-memory stats：当前工作区为空，读不到记忆库——先确认目录，再来统计。')
  }
  const dbPath = path.join(ws, dir, 'memory.db')
  if (!fs.existsSync(dbPath)) {
    return { total: 0, status: { active: 0, stale: 0, archived: 0 }, levels: {}, projects: {}, projectAliases: [], exists: false, path: dbPath }
  }
  let db
  try {
    db = Meow.getDb(ws, dir)
  } catch (err) {
    throw new Error(`macro-memory stats：读取记忆库失败（${String(err?.message ?? err)}）。`)
  }
  const status = { active: 0, stale: 0, archived: 0 }
  const levels = {}
  const buckets = new Map()
  for (const level of LIST_LEVELS) {
    let rows = null
    if (typeof db.p === 'function') {
      try {
        rows = db.p(`SELECT status, project, COUNT(*) AS n FROM ${level} GROUP BY status, project`).all()
      } catch {
        rows = null
      }
    }
    if (rows === null) {
      let all = []
      try {
        all = db.list(level, {}) ?? []
      } catch {
        all = []
      }
      rows = all.map((row) => ({ status: row?.status ?? 'active', project: row?.project ?? '', n: 1 }))
    }
    for (const row of rows) {
      // [local-patch 2026-12-20 P727] 库概况只有三态账：旧库的未知状态并入 active，不能另起不计入 total 的桶。
      const rawStatus = String(row?.status ?? 'active')
      const st = rawStatus === 'stale' || rawStatus === 'archived' ? rawStatus : 'active'
      const n = Number(row?.n) || 0
      if (n <= 0) continue
      status[st] = (status[st] || 0) + n
      levels[level] = (levels[level] || 0) + n
      const rawProject = String(row?.project ?? '').trim()
      if (rawProject === '') continue
      // 同一条记忆可能同时挂两个只差大小写的名字：总数只加一次，别名分开记账。
      const seenKeys = new Set()
      const seenNames = new Set()
      for (const one of rawProject.split(',')) {
        const name = one.trim()
        // [local-patch 2026-12-16 P327] 全局标记不是项目名：总条数照数，项目分布与合并别名不收。
        if (name === '' || Meow.isGlobalProject(name)) continue
        const key = projectCaseKey(name)
        let bucket = buckets.get(key)
        if (bucket === undefined) {
          bucket = { total: 0, spellings: new Map() }
          buckets.set(key, bucket)
        }
        if (!seenKeys.has(key)) {
          bucket.total += n
          seenKeys.add(key)
        }
        if (!seenNames.has(name)) {
          bucket.spellings.set(name, (bucket.spellings.get(name) || 0) + n)
          seenNames.add(name)
        }
      }
    }
  }
  const projects = {}
  const projectAliases = []
  for (const bucket of buckets.values()) {
    const canonical = canonicalProject(bucket.spellings)
    projects[canonical] = bucket.total
    for (const [name, count] of bucket.spellings) {
      if (name !== canonical) projectAliases.push({ from: name, to: canonical, count })
    }
  }
  projectAliases.sort((a, b) => (a.to === b.to ? a.from.localeCompare(b.from) : a.to.localeCompare(b.to)))
  // 固定键序：同一个库重复跑 stats --json，输出字节要稳定（便于 diff 与脚本比较）。
  const orderedProjects = {}
  for (const name of Object.keys(projects).sort((a, b) => projects[b] - projects[a] || a.localeCompare(b))) {
    orderedProjects[name] = projects[name]
  }
  const total = status.active + status.stale + status.archived
  return { total, status, levels, projects: orderedProjects, projectAliases, exists: true, path: dbPath }
}

export function renderListPage(page) {
  const { rows, total, expiredTotal = 0, offset, limit, sort, status, project, days, levels } = page
  const start = total === 0 ? 0 : offset + 1
  const end = offset + rows.length
  const range = rows.length === 0 ? `共 ${total} 条` : `共 ${total} 条，第 ${start}–${end} 条`
  const expiredHead = expiredTotal > 0 ? `（其中 ${expiredTotal} 条已过期）` : ''
  const header = `【记忆列表 · mode=list】${filtersOf({ status, sort, project, days }, levels)} · ${range}${expiredHead}`
  if (total === 0) {
    const cond = [project === '' ? '' : `project=${project}`, `status=${status}`, days > 0 ? `days=${days}` : ''].filter(Boolean).join('、')
    return `${header}\n\n没有符合条件的条目（${cond}）。这不是「库里没有记忆」：先放宽 status=all 或去掉 project/days 再看。`
  }
  if (rows.length === 0) {
    return `${header}\n\noffset=${offset} 已超过总数 ${total}；这一页没有条目。想看最后一页，把 offset 调到 ${Math.max(0, total - limit)}。`
  }
  const lines = rows.map((row) => {
    const statusMark = String(row.status ?? 'active') === 'active' ? '' : ` · ${row.status}`
    const projectMark = String(row.project ?? '').trim() === '' ? '' : ` · ${oneLine(row.project, 28)}`
    const summary = row._summary !== '' && row._summary !== row._title ? `：${row._summary}` : ''
    const expiredMark = row._expired > 0 ? ` · 已过期（${expiryDateOf(row._expired)}）` : ''
    return `- [${row._short}] ${row.level} · ★${Number(row.importance ?? 1)} · ${stampOf(row.updated_at ?? row.created_at)}${statusMark}${projectMark}${expiredMark} · ${row._title}${summary}`
  })
  const next = offset + rows.length
  const footer = next < total
    ? `下一页：offset=${next}（还有 ${total - next} 条）`
    : '已到最后一页。'
  return `${header}\n\n${lines.join('\n')}\n\n${footer}`
}

/** 便捷出口：读一页并渲染；memory_search 的 list 分支只调用这一个函数。 */
export function runList(opts = {}) {
  return renderListPage(listPage(opts))
}

/** list 模式不参与的那些检索参数：给出口一句实话，免得读者以为它们生效了。 */
export function listModeNotes(args = {}) {
  // [local-patch 2026-12-13 P60] numberArg 会把脏值夹到合法区间，以前夹完不吭声：
  // days=-3（过滤整个失效）、days=1.9（按 1 天）、offset=-2（按 0）、k=0（按 1 条）
  // 都与「照你说的做了」长得一样。local 模式对 days 是会解释的，list 这里补齐同一口径。
  const notes = []
  const daysRaw = args.days
  if (daysRaw !== undefined && daysRaw !== null && daysRaw !== '') {
    const n = Number(daysRaw)
    if (Number.isFinite(n)) {
      if (n <= 0) {
        notes.push(`days 给的是「${String(daysRaw)}」，不是正数，这个「最近 N 天」的过滤没生效——等于列了全部时段。`)
      } else if (!Number.isInteger(n)) {
        notes.push(`days 给的是「${String(daysRaw)}」，按 ${Math.trunc(n)} 天算（零头不算）。`)
      } else if (n > 36500) {
        notes.push(`days 给的是「${String(daysRaw)}」，超过上限，按 36500 天算。`)
      }
    }
  }
  const kGiven = args.k !== undefined && args.k !== null && args.k !== ''
  const limGiven = args.limit !== undefined && args.limit !== null && args.limit !== ''
  // [local-patch 2026-12-15 P258] k 优先、limit 是未给 k 时的分页备用名：两者同时给要说清
  // limit 没用上；只给 limit 时夹值说明也照旧报 limit。
  if (kGiven && limGiven) notes.push('k 和 limit 都给了，list 模式按 k 分页，limit 这次没用上。')
  const kRaw = kGiven ? args.k : args.limit
  if (kRaw !== undefined && kRaw !== null && kRaw !== '') {
    const n = Number(kRaw)
    if (Number.isFinite(n)) {
      const shown = kGiven ? 'k' : 'limit'
      if (n < 1) notes.push(`${shown} 给的是「${String(kRaw)}」，至少列 1 条，这次按 1 条算。`)
      else if (n > LIST_MAX_LIMIT) notes.push(`${shown} 给的是「${String(kRaw)}」，最多列 ${LIST_MAX_LIMIT} 条，这次按 ${LIST_MAX_LIMIT} 条算。`)
      else if (!Number.isInteger(n)) notes.push(`${shown} 给的是「${String(kRaw)}」，按 ${Math.trunc(n)} 条算（零头不算）。`)
    }
  }
  const offsetRaw = args.offset
  if (offsetRaw !== undefined && offsetRaw !== null && offsetRaw !== '') {
    const n = Number(offsetRaw)
    if (Number.isFinite(n)) {
      if (n < 0) notes.push(`offset 给的是「${String(offsetRaw)}」，按 0 算（不是「从末尾数」）。`)
      else if (n > LIST_MAX_OFFSET) notes.push(`offset 给的是「${String(offsetRaw)}」，超过上限，按 ${LIST_MAX_OFFSET} 算。`)
      else if (!Number.isInteger(n)) notes.push(`offset 给的是「${String(offsetRaw)}」，按 ${Math.trunc(n)} 算（零头不算）。`)
    }
  }
  const cmRaw = args.content_max
  if (cmRaw !== undefined && cmRaw !== null && cmRaw !== '') {
    const n = Number(cmRaw)
    if (Number.isFinite(n)) {
      if (n < 1) notes.push(`content_max 给的是「${String(cmRaw)}」，至少 1 字，这次按 1 算。`)
      else if (n > LIST_PREVIEW_MAX) notes.push(`content_max 给的是「${String(cmRaw)}」，最多 ${LIST_PREVIEW_MAX} 字，这次按 ${LIST_PREVIEW_MAX} 算。`)
      else if (!Number.isInteger(n)) notes.push(`content_max 给的是「${String(cmRaw)}」，按 ${Math.trunc(n)} 字算（零头不算）。`)
    }
  }
  const ignored = ['expand', 'min_rel', 'dedupe', 'pack', 'band_keep', 'rrf', 'private_boost', 'explain', 'context', 'id', 'memory_ids', 'hops', 'entity', 'dynamic_hops', 'chars', 'min_weight', 'abstract']
  const given = ignored.filter((key) => args[key] !== undefined)
  if (given.length > 0) notes.push(`（list 模式只按 sort / offset / 每页条数（k，未给时用 limit）分页；这些检索参数没参与：${given.join('、')}。）`)
  return notes.join('\n')
}
