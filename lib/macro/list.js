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
  const have = tokensOf(row?.project)
  return wanted.some((one) => have.includes(one))
}

function stampOf(ts) {
  const n = Number(ts)
  if (!Number.isFinite(n) || n <= 0) return '—'
  return new Date(n).toISOString().slice(0, 10)
}

function oneLine(raw, max) {
  const flat = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat === '') return ''
  if (max <= 0 || flat.length <= max) return flat
  return `${flat.slice(0, Math.max(1, max - 1))}…`
}

function titleOf(row) {
  const title = oneLine(row?.title, 48)
  if (title !== '') return title
  return oneLine(row?.content, 36)
}

function numberArg(raw, name, def, min, max) {
  if (raw === undefined || raw === null || raw === '') return def
  const n = Number(raw)
  if (!Number.isFinite(n)) throw new Error(`memory_search mode="list"：${name} 要是数字，这次给的是「${raw}」。`)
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
  const wantedProjects = projectRaw === '*' ? [] : tokensOf(projectRaw)
  const days = numberArg(opts.days, 'days', 0, 0, 36500)
  const limitRaw = opts.k !== undefined && opts.k !== null && opts.k !== '' ? opts.k : opts.limit
  const limit = numberArg(limitRaw, 'k', LIST_DEFAULT_LIMIT, 1, LIST_MAX_LIMIT)
  const offset = numberArg(opts.offset, 'offset', 0, 0, LIST_MAX_OFFSET)
  const preview = numberArg(opts.content_max, 'content_max', LIST_PREVIEW_DEFAULT, 1, LIST_PREVIEW_MAX)
  const now = Number.isFinite(Number(opts.now)) && Number(opts.now) > 0 ? Number(opts.now) : Date.now()
  const cutoff = days > 0 ? now - days * 86400000 : 0

  let db
  try {
    db = Meow.getDb(workspace, dir)
  } catch (err) {
    throw new Error(`memory_search mode="list"：读取记忆库失败（${String(err?.message ?? err)}）。`)
  }

  const rows = []
  for (const level of uniqueLevels) {
    let got = []
    try {
      got = db.list(level, status === 'all' ? {} : { status }) ?? []
    } catch {
      // 某一层还没建表：跳过这一层，不影响其它层。
      continue
    }
    for (const row of got) {
      if (status !== 'all' && String(row?.status ?? 'active') !== status) continue
      if (!projectMatches(row, wantedProjects)) continue
      if (cutoff > 0 && Number(row?.updated_at ?? row?.created_at ?? 0) < cutoff) continue
      rows.push({ ...row, level })
    }
  }
  sortRows(rows, sort)

  const total = rows.length
  const shortIndex = shortIdsOf(db)
  const pageRows = rows.slice(offset, offset + limit).map((row) => ({
    ...row,
    _short: shortenId(shortIndex, row.id),
    _title: titleOf(row),
    _summary: oneLine(row?.content, preview),
  }))
  return { rows: pageRows, total, offset, limit, sort, status, project: projectRaw, level: levelRaw, days, preview, now, levels: uniqueLevels }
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
      const st = String(row?.status ?? 'active')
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
        if (name === '') continue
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
  const { rows, total, offset, limit, sort, status, project, days, levels } = page
  const start = total === 0 ? 0 : offset + 1
  const end = offset + rows.length
  const range = rows.length === 0 ? `共 ${total} 条` : `共 ${total} 条，第 ${start}–${end} 条`
  const header = `【记忆列表 · mode=list】${filtersOf({ status, sort, project, days }, levels)} · ${range}`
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
    return `- [${row._short}] ${row.level} · ★${Number(row.importance ?? 1)} · ${stampOf(row.updated_at ?? row.created_at)}${statusMark}${projectMark} · ${row._title}${summary}`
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
  const ignored = ['expand', 'min_rel', 'dedupe', 'pack', 'band_keep', 'rrf', 'private_boost', 'explain', 'context', 'id', 'memory_ids', 'hops', 'entity', 'dynamic_hops', 'chars', 'min_weight', 'abstract']
  const given = ignored.filter((key) => args[key] !== undefined)
  if (given.length === 0) return ''
  return `（list 模式只按 sort / offset / k 分页；这些检索参数没参与：${given.join('、')}。）`
}
