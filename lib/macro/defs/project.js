/**
 * `memory_project`：项目全景，**按预算列**（0.6.63）。
 *
 * 为什么要有这一支：真库读数（cost.jsonl，30 次调用）显示这个工具平均一次回执
 * **11,581 字**，是全部工具里最大的一支——比命中注入一整轮（~550 字）大二十倍。
 * 全景本身有价值（它就是「这个项目到底记了什么」的目录），但**一次把所有条目的全文
 * 全端出来**是浪费：调用方十次有九次只是想确认「有没有这条、在哪一组」。
 *
 * 三条边界（与注入预算那套同一个口径，见 DESIGN §注入预算）：
 *   1. **默认不砍能力**：`projectMaxChars` 默认 3000，回执本来就短的（小项目）**逐字节
 *      原样返回**——压缩只在「原样超过上限」时发生，老路径一个字节不动。
 *   2. **只压正文，不压身份**：每条都留 id（0.6.64 起是最短唯一前缀，抄回去照样能定位）、
 *      层、首句，要全文用 `memory_read(id)`；
 *      分组标题与条数一条不丢（「有 12 条决策，列了 4 条」必须说出来）。
 *   3. **砍了必须自己说出来**：尾巴报「原文多少字 → 这里多少字、还有几条没列」，
 *      并给出三条出口：`budget=0` 看原样全量、`group=<组>` 只看一组、`memory_read(id)` 取全文。
 *
 * 参数都是可选的，全部省略时行为 = 「默认上限 3000 的压缩视图」，与 0.6.62 的差别只在
 * 大项目的回执长度上。
 */
import { existsSync } from 'node:fs'
import { TEXT_OUT, boolArg, shapeOf } from '../shared.js'
import { cardTitle } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { projectAnswerKind } from '../contract.js'
import { projectAnchor, projectIndex, projectIndexText, projectScopeText, projectSuggestionText, storedProjectNames, suggestProjects } from '../projects.js'
import { versionKnownProjects } from '../version-recall.js'
import { projectGroups, projectVariantKey, readProjectRegistry, resolveProjectName } from '../project-registry.js'
import { shortIdsOf, shortenId } from '../shortid.js'
import { buildProjectProfile, PROFILE_MAX_CHARS } from '../projectprofile.js'
import { listProjectPages, projectPagesNote } from '../project-briefs.js'
import * as Meow from '../../../vendor/meow-memory/lib/index.js'
import { charCount, clipText } from '../clip.js'

/**
 * `memory_project` 一次回执的默认字符上限（0.6.63）。
 *
 * 标定来自真库账本：这个工具平均一次回执 11,581 字（cost.jsonl，30 次调用），
 * 比命中注入一整轮（~550 字）大二十倍。3000 字大约装得下 30 条目录行
 * （每条 id + 层 + 60 字首句 ≈ 85 字），对一个项目的「有什么」够用了；
 * 大项目要全量就给 `budget=0`，只看一组给 `group=`。
 */
export const PROJECT_MAX_CHARS = 3000

/** 组的顺序＝面板顺序：准则在项目层之外，其余是 project 的六个子类。 */
const GROUP_ORDER = ['rules', 'overview', 'structure', 'decisions', 'quotes', 'ops', 'todo']/** 已完结待办单独一档（与引擎 `project.todoDone` 同义），只在列 todo 时跟在后面。 */
const DONE_GROUP = 'done'
const GROUP_LABEL = {
  rules: '准则',
  overview: '概览',
  structure: '结构',
  decisions: '决策',
  quotes: '原话',
  ops: '运维',
  todo: '待办',
  [DONE_GROUP]: '已完结待办',
}
/** 已完结待办最多列这么多条（与引擎 `buildProjectSection` 的 5 条一致）。 */
const DONE_MAX = 5
/** 每条留多少字的首句：够认出是哪条，又不至于把半截正文卖成全貌。 */
const ROW_HEAD = 60
/** 尾巴的预留：压了多少字、还有几条没列、三条出口——排正文时先把它扣掉。 */
const TAIL_RESERVE = 200
/** 上限低于这个数就不再叫「压缩视图」了：至少留得下一行标题 + 两三条目录。 */
const MIN_CAP = 160

// [local-patch 2026-12-15 P280] budget 低于 MIN_CAP 时，内部会按 MIN_CAP 排，
// 以前回执直接把它说成「上限 160 字」，也不说明可能超过调用方给的预算。
function floorCapNote(requested) {
  if (!Number.isFinite(requested) || requested <= 0 || requested >= MIN_CAP) return ''
  return `budget 给的是 ${requested}，低于项目视图的最小可用上限 ${MIN_CAP} 字——这次按 ${MIN_CAP} 字的上限排，回执可能超过你给的 ${requested} 字。`
}

/** 项目名按逗号拆（与引擎 `projectList` 同一个口径：一条记忆可挂多个项目）。 */
function projectList(raw) {
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

// [local-patch 2026-12-16 P351] 局部项目匹配与引擎 projectViewIncludes 同口径：全局查询只认空归属与纯全局标记。
function matchesProjectField(rawProject, project, keys) {
  if (Meow.isGlobalProject(project)) {
    const raw = String(rawProject ?? '').trim()
    return raw === '' || Meow.isGlobalProject(raw)
  }
  return projectList(rawProject).some((name) => (keys === null ? name === project : keys.has(projectVariantKey(name))))
}

/**
 * 把查询名解析到「可证明同一项目」的组：返回展示名 + 该组所有变体的键。
 * 只在查询时读索引；写入路径的归一由 project-registry 自己负责。
 */
function resolveQuery(workspace, dir, project, hidden) {
  if (workspace === '' || project === '' || project === '*') return { name: project, keys: null }
  try {
    const registry = readProjectRegistry({ workspace, dir })
    const key = projectVariantKey(project)
    const index = projectIndex({ workspace, dir, hidden })
    const groups = projectGroups(index, registry)
    const target = resolveProjectName(project, registry) || project
    // 别名可能只写了表、还没改行（memory_admin projects 先计划后写，或只给 aliases）。
    // 这时按目标名查询也要把来源名一起并进来，否则 engine 报 nameNotFound 后
    // 查询端只拿自己的变体键，会把已声明同一项目的旧行漏掉。
    const matched = groups.filter((one) => one.key === key || one.canonical === target)
    const keys = new Set()
    for (const one of matched) for (const name of one.names) keys.add(projectVariantKey(name))
    for (const [aliasKey, entry] of Object.entries(registry.aliases ?? {})) {
      if (resolveProjectName(entry?.canonical, registry) === target) keys.add(aliasKey)
    }
    const targetKey = projectVariantKey(target)
    if (targetKey !== '') keys.add(targetKey)
    const name = matched[0]?.canonical ?? target
    return { name, keys: keys.size === 0 ? null : keys }
  } catch {
    return { name: project, keys: null }
  }
}

/** 首句 + 截断：换行压成空格，句末标点之后的内容不进目录（全文有 id 可取）。 */
function headOf(content) {
  const flat = String(content ?? '')
    .replace(/\s+/g, ' ')
    .trim()
  if (flat === '') return '（正文为空）'
  const m = flat.match(/^[\s\S]*?[。！？；!?;]/)
  const first = m === null ? flat : m[0]
  return clipText(first, ROW_HEAD)
}

/**
 * [local-patch 2026-12-13 P44] 隐藏判断：全 id 或 8 位短 id 前缀都算隐藏。
 *
 * 回执里印的是 8 位短 id，隐藏账因此也接受短 id；只按全 id 判等会让短 id 挡不住条目。
 * 与 meow 的 `isHidden`、取代链、主题页同一口径。
 */
function visibleIn(hidden) {
  if (hidden === null || hidden === undefined) return () => true
  const has = typeof hidden.has === 'function'
  const list = has ? null : Array.isArray(hidden) ? hidden.map((one) => String(one)) : null
  if (!has && list === null) return () => true
  return (row) => {
    const id = String(row?.id ?? '')
    if (id === '') return true
    if (has) {
      if (hidden.has(id)) return false
      for (const one of hidden) {
        if (id.startsWith(String(one))) return false
      }
      return true
    }
    return !list.some((one) => id === one || id.startsWith(one))
  }
}

/**
 * 从库里取这个项目的条目（读失败返回 null，调用方退回引擎原文——压缩绝不许把内容弄丢）。
 */
function rowsOf(workspace, dir, project, hidden = null, keys = null) {
  if (workspace === '') return null
  try {
    if (!existsSync(Meow.memoryDbPath(workspace, dir))) return null
    const db = Meow.getDb(workspace, dir)
    const projectRows = db.list('project', {}) ?? []
    const rulesRows = db.list('rules', {}) ?? []
    // [0.6.64] 目录行只印最短唯一前缀：完整 id 36 字，34 行目录光 id 就吃掉 1,224 字。
    // 读 / 改 / 断边都吃前缀（findByIdAll / update 按 <36 字走 LIKE），抄回去照样能用。
    const short = shortIdsOf(db)
    const mine = (r) => matchesProjectField(r.project, project, keys)
    // [0.51.0] 项目全景也是「读」：压缩路径和画像不能再从侧门把 hidden（别人的 private）
    // 带出来。引擎的 buildProjectSection 已经过滤过一次，这里走 db.list 必须自己再过滤。
    const visible = visibleIn(hidden)
    const active = projectRows.filter((r) => mine(r) && r.status === 'active' && visible(r))
    // [local-patch 2026-12-13 P19] 抽取上限（DONE_MAX）只该决定「列几条」，不该被当成总数：
    // 旧代码把 slice 之后的 5 条同时用于「已完结 N 条」，12 条时也说 5 条。真总数挂在 groups.doneTotal 上。
    const doneAll = projectRows
      .filter((r) => mine(r) && r.subcategory === 'todo' && r.status === 'stale' && Number.isFinite(Number(r.updated_at)) && visible(r))
      .sort((a, b) => Number(b.updated_at) - Number(a.updated_at))
    const done = doneAll.slice(0, DONE_MAX)
    const rules = rulesRows.filter((r) => mine(r) && r.status === 'active' && visible(r))
    const groups = new Map()
    groups.set(
      'rules',
      rules.map((r) => ({ row: r, level: 'rules', short: shortenId(short, r.id) })),
    )
    for (const sub of GROUP_ORDER) {
      if (sub === 'rules') continue
      groups.set(
        sub,
        active
          .filter((r) => (r.subcategory ?? 'overview') === sub)
          .map((r) => ({ row: r, level: 'project', short: shortenId(short, r.id) })),
      )
    }
    groups.set(
      DONE_GROUP,
      done.map((r) => ({ row: r, level: 'project', short: shortenId(short, r.id) })),
    )
    // 抽取上限之外还有多少条：Map 允许挂属性，调用方据此报真总数。
    groups.doneTotal = doneAll.length
    return groups
  } catch {
    return null
  }
}

/**
 * [0.51.3 · 长文文档] 按文档看项目：把七层里同一个 doc_id 的条目聚成一篇。
 *
 * 为什么单独走库、不回引擎：`memory_project` 的引擎视图只认 project 层的六个子类，
 * 而一篇长文的条目通常落在 fact / lesson / topic 里。这里直接扫七层，按 doc_id 分组，
 * 只列「有几篇、每篇几条、最近一条是什么」；要看整篇再用 memory_search({docScope})。
 */
/**
 * [local-patch 2026-12-13 P94] 给一条 id 找出「在这一批里能唯一定位」的最短前缀（至少 8 位）。
 * 同一秒写入的记忆前 8 位可能一模一样，一律 slice(0,8) 会让列表两行印出同一个短 id。
 */
export function uniquePrefixLen(id, ids) {
  const text = String(id)
  for (let n = 8; n < text.length; n++) {
    const head = text.slice(0, n)
    if (ids.filter((x) => String(x).startsWith(head)).length === 1) return n
  }
  return text.length
}

function docsOf(workspace, dir, project, hidden = null, cap = PROJECT_MAX_CHARS, limit = 0, keys = null, floorNote = '') {
  if (workspace === '') return null
  try {
    const lowNote = floorNote || (Number.isFinite(cap) && cap > 0 && cap < MIN_CAP
      ? `上限给的是 ${Math.floor(cap)} 字，低于项目视图的最小可用上限 ${MIN_CAP} 字——这次按 ${MIN_CAP} 字的上限排，回执可能超过你给的 ${Math.floor(cap)} 字。`
      : '')
    if (!existsSync(Meow.memoryDbPath(workspace, dir))) {
      return `【${project}】文档视图（0 篇 / 0 条）\n这个项目还没有挂到文档的条目。写入时给 memory_remember 传 docId，同一篇的每条共用同一个值；之后就能用 memory_search({docScope:"<docId>"}) 整篇读回。${lowNote ? `\n${lowNote}` : ''}`
    }
    const db = Meow.getDb(workspace, dir)
    // [local-patch 2026-12-16 P354] 短 id 的唯一性要按全库算：只拿本次展示行算，未展示的同前缀行会让抄回去的 id 歧义。
    const short = shortIdsOf(db)
    const mine = (r) => matchesProjectField(r.project, project, keys)
    const visible = visibleIn(hidden)
    const byDoc = new Map()
    for (const level of ['project', 'fact', 'lesson', 'topic', 'rules', 'user', 'soul']) {
      let rows = []
      try {
        rows = db.list(level, {}) ?? []
      } catch {
        rows = []
      }
      for (const r of rows) {
        if (r.status !== 'active' || !mine(r) || !visible(r)) continue
        const key = String(r.doc_id ?? '').trim()
        if (key === '') continue
        const one = byDoc.get(key) ?? { id: key, title: '', rows: [] }
        if (one.title === '' && r.doc_title) one.title = String(r.doc_title)
        one.rows.push({ row: r, level })
        byDoc.set(key, one)
      }
    }
    const docs = [...byDoc.values()]
      .map((d) => {
        // 同一毫秒写入的几条 updated_at 会完全相同：只按时间排，选谁进「前两条」就取决于库返回的行序，
        // 换个机器/换个查询计划就换人。同分按 id 升序兜底（id 以毫秒时间戳开头，等价于写入顺序）。
        d.rows.sort(
          (a, b) =>
            Number(b.row.updated_at ?? 0) - Number(a.row.updated_at ?? 0) ||
            String(a.row.id).localeCompare(String(b.row.id)),
        )
        d.latest = Number(d.rows[0]?.row.updated_at ?? 0)
        return d
      })
      .sort((a, b) => b.latest - a.latest)
    const totalRows = docs.reduce((n, d) => n + d.rows.length, 0)
    const head = `【${project}】文档视图（${docs.length} 篇 / ${totalRows} 条）`
    if (docs.length === 0) {
      return `${head}\n这个项目还没有挂到文档的条目。写入时给 memory_remember 传 docId，同一篇的每条共用同一个值；之后就能用 memory_search({docScope:"<docId>"}) 整篇读回。${lowNote ? `\n${lowNote}` : ''}`
    }
    const lines = [head]
    let used = head.length + 1
    // [local-patch 2026-12-13 P94] 同一秒写入的两条 id 前 8 位可能一模一样：原先一律 slice(0,8)，
    // 列表里两行印出同一个短 id，照它去 memory_read 只会得到「这个短 id 不止一条记忆」。
    // [local-patch 2026-12-15 P272] budget 截断时原先只按 limit 算余量，正文悄悄少列文档/行也不说。
    const maxDocs = limit > 0 ? Math.min(limit, docs.length) : docs.length
    let shownDocs = 0
    let budgetCut = false
    for (const d of docs.slice(0, maxDocs)) {
      const shown = d.rows.slice(0, 2)
      const stamp = new Date(d.latest)
      const day = d.latest > 0 && !Number.isNaN(stamp.getTime()) ? `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}` : ''
      const title = d.title !== '' ? `${d.title}（${d.id}）` : d.id
      const line = `- ${title} ${d.rows.length} 条${day !== '' ? ` · 最近 ${day}` : ''}`
      const capNow = cap > 0 ? Math.max(MIN_CAP, cap) : Number.POSITIVE_INFINITY
      if (used + line.length + 1 + TAIL_RESERVE > capNow) {
        budgetCut = true
        break
      }
      lines.push(line)
      used += line.length + 1
      shownDocs += 1
      let shownRows = 0
      for (const one of shown) {
        const sub = `  · [${shortenId(short, one.row.id)}] ${one.level} ${headOf(one.row.content)}`
        if (used + sub.length + 1 + TAIL_RESERVE > capNow) {
          budgetCut = true
          break
        }
        lines.push(sub)
        used += sub.length + 1
        shownRows += 1
      }
      if (d.rows.length > shownRows) {
        const rowNote = `  · …另 ${d.rows.length - shownRows} 条，整篇读用 memory_search({docScope:"${d.id}"})`
        lines.push(rowNote)
        used += rowNote.length + 1
      }
    }
    const unshownDocs = docs.length - shownDocs
    const cutReasons = []
    if (maxDocs < docs.length) cutReasons.push(`limit=${maxDocs}`)
    if (budgetCut) cutReasons.push(`budget 截断前只列了 ${shownDocs} 篇`)
    const cut = unshownDocs > 0
      ? `还有 ${unshownDocs} 篇没列${cutReasons.length > 0 ? `（${cutReasons.join('，')}）` : ''}。`
      : ''
    lines.push(`${cut}整篇读用 memory_search({docScope:"<docId>"})；条目全文用 memory_read("<id>")。`)
    if (lowNote) lines.push(lowNote)
    return lines.join('\n')
  } catch {
    return null
  }
}

/**
 * 压缩视图：分组目录 + 逐条首句，按 cap 装。
 *
 * 返回值故意不带 `text` 以外的状态：调用方只要「是不是还能原样给」这一个判断。
 */
export function compactProject({ project, groups, cap, perGroup = 0, floorNote = '' }) {
  const limit = Math.max(MIN_CAP, Math.floor(cap))
  // [local-patch 2026-12-15 P280] 上限低于 MIN_CAP 时不能悄悄按 MIN_CAP 排，
  // 至少要在回执里说清实际用了几字，以及可能超过调用方给的上限。
  const lowCapNote = floorNote || (Number.isFinite(cap) && cap > 0 && cap < MIN_CAP
    ? `上限给的是 ${Math.floor(cap)} 字，低于项目视图的最小可用上限 ${MIN_CAP} 字——这次按 ${MIN_CAP} 字的上限排，回执可能超过你给的 ${Math.floor(cap)} 字。`
    : '')
  const keepPer = Number.isFinite(perGroup) && perGroup > 0 ? Math.floor(perGroup) : 0
  const order = [...GROUP_ORDER, DONE_GROUP]
  // [local-patch 2026-12-13 P19] 已完结待办有抽取上限，标题与 total 要报真总数；没挂 doneTotal 的外部夹具退回列表长度。
  const countOf = (key) => {
    const shown = groups.get(key)?.length ?? 0
    if (key !== DONE_GROUP) return shown
    const all = Number(groups.doneTotal)
    return Number.isFinite(all) && all > shown ? all : shown
  }
  const total = order.reduce((a, key) => a + countOf(key), 0)
  const head = `【${project}】全景目录`
  if (total === 0) {
    return { text: `${head}\n这个视图里还没有条目（active 0 条）。`, listed: 0, total }
  }
  const lines = [head]
  let used = head.length + 1
  let listed = 0
  let limitSkipped = 0
  let budgetSkipped = 0
  let extractSkipped = 0
  for (const key of order) {
    const list = groups.get(key) ?? []
    const shownTotal = countOf(key)
    if (shownTotal === 0) continue
    const title = `§ ${GROUP_LABEL[key]} ${shownTotal} 条`
    // [local-patch 2026-12-15 P273] limit 只该限制「每组列几条」，不能先把 list 切掉再算总数；
    // 总数和标题始终用完整 groups，截掉的条数单独说明。
    const candidates = keepPer > 0 ? list.slice(0, keepPer) : list
    if (keepPer > 0) limitSkipped += Math.max(0, list.length - candidates.length)
    let titleShown = false
    for (const one of candidates) {
      // [0.6.64] 优先用最短唯一前缀（`rowsOf` 已算好）；外部直接喂 groups 的探针仍吃完整 id。
      const id = String(one.short ?? one.row.id ?? '')
      const line = `- [${id}] ${one.level} ${headOf(one.row.content)}`
      // 尾巴先扣：宁可少列一条，也不许「说好 3000 实际 3200」。
      if (used + line.length + 1 + TAIL_RESERVE > limit) {
        budgetSkipped += 1
        continue
      }
      if (!titleShown) {
        lines.push(title)
        used += title.length + 1
        titleShown = true
      }
      lines.push(line)
      used += line.length + 1
      listed += 1
    }
    // 抽取上限挡掉的那部分也算「没列」：否则标题说 7 条、目录列 5 条，尾巴却不提。
    extractSkipped += Math.max(0, shownTotal - list.length)
  }
  const skipped = limitSkipped + budgetSkipped + extractSkipped
  if (listed === 0) {
    // 一条都装不下的极小上限：只给「有多少条、怎么看」，不假装这是全景。
    const floor = lowCapNote ? `\n${lowCapNote}` : ''
    return { text: `${head}\n共 ${total} 条，上限 ${limit} 字连一条目录都排不下——给更大的 budget，或按 group=<${GROUP_ORDER.join('|')}> 一次看一组。${floor}`, listed: 0, total }
  }
  const reasons = []
  if (limitSkipped > 0) reasons.push(`每组最多 ${keepPer} 条，截掉 ${limitSkipped} 条`)
  if (budgetSkipped > 0) reasons.push(`预算上限 ${limit} 字放不下 ${budgetSkipped} 条`)
  if (extractSkipped > 0) reasons.push(`已完结待办只抽取前 ${DONE_MAX} 条，另有 ${extractSkipped} 条`)
  const cuts = skipped > 0 ? `还有 ${skipped} 条没列（${reasons.join('；')}）。` : ''
  const tail =
    `${cuts}原文 ${total} 条都在这儿记着：全量看给 budget=0，只看一组给 group=<${GROUP_ORDER.join('|')}>，` +
    `某条全文用 memory_read("它的 id")。`
  // [local-patch 2026-12-15 P280] 预算低于 MIN_CAP 的说明也要进目录回执。
  return { text: [...lines, tail, ...(lowCapNote ? [lowCapNote] : [])].join('\n'), listed, total }
}

export function createProject({ flow, config = {}, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_project',
    description:
      '项目全景：默认带画像；profile=false 退回分组；group 只看一组；budget=0 全量。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        project: { type: 'string', description: '项目名（归并查询）；"*" 或空串只列索引。' },
        group: {
          type: 'string',
          enum: [...GROUP_ORDER, DONE_GROUP, 'docs'],
          description: '只看一组；done=已完结待办；docs=文档视图。',
        },
        limit: {
          type: 'integer',
          description: '每组最多几条（默认不限，受 budget 约束）。',
        },
        budget: {
          type: 'integer',
          description: '回执上限；0=全量；默认用 projectMaxChars。',
        },
        profile: {
          type: 'boolean',
          description: '默认 true；false 退回纯全景。',
        },
      },
      required: ['project'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      // [local-patch 2026-12-13 P86] budget/limit 给负数或非数字时，原先是静默按「全量/不限」跑：
      // budget=-5 走 docs 分支被夹到最小上限、走项目分支却成了「原样全量」，同一条命令两种意思。
      // 这里在动库之前就拒绝，并说清合法值——别把「参数没生效」读成「项目就这么大」。
      {
        // [local-patch 2026-12-14 P248] 对象 String() 成 [object Object]、数组 [1,2] 印成「1,2」；按形状说清楚。
        const shown = (raw) => {
          if (typeof raw === 'string') return `「${raw}」`
          if (typeof raw === 'number') return String(raw)
          return shapeOf(raw)
        }
        const bad = (name, raw, why) =>
          `memory_project：${name} 给的是 ${shown(raw)}，${why}——这次一条都没查。\n` +
          `budget 只认 0（原样全量）或正整数（回执上限）；limit 只认 0（不限）或正整数（每组最多几条）。`
        for (const [name, raw] of [['budget', args.budget], ['limit', args.limit]]) {
          if (raw === void 0 || raw === null) continue
          if (typeof raw !== 'number' || !Number.isFinite(raw)) return bad(name, raw, '不是数字')
          if (raw < 0) return bad(name, raw, '是负数')
          if (!Number.isInteger(raw)) return bad(name, raw, '不是整数')
        }
      }
      // [local-patch 2026-12-13 P111] group 写错时，项目小、原文装得下就直接原样返回：
      // P59 只在「压预算」那条路上补了话，画像为空 / 项目名对不上这些更早的出口仍把 group 静默忽略，
      // 回执读起来像「这一组是空的」。这里在动库之前就判一次，把所有出口一起盖住。
      {
        // [local-patch 2026-12-13 P148] group 传数组 / 数字时，以前 typeof 判不是字符串就当「没给」，
        // 回执只说画像为空，读起来像「这一组是空的」。形状不对要在动库之前说清。
        const rawGroup = args.group
        if (rawGroup !== undefined && rawGroup !== null && typeof rawGroup !== 'string') {
          const shown = Array.isArray(rawGroup) ? `数组（${rawGroup.map((one) => JSON.stringify(one)).join('、')}）` : typeof rawGroup
          return `memory_project：group 要给成字符串，你给的是 ${shown}——组名不是列表，一次只看一组。\n` +
            `这次的组过滤没生效，一条都没查。想按组看就写 group: "ops" 这样；不要组过滤就整条去掉 group。`
        }
        const asked = typeof args.group === 'string' ? args.group.trim() : ''
        const legal = [...GROUP_ORDER, DONE_GROUP, 'docs']
        if (asked !== '' && !legal.includes(asked)) {
          return `memory_project：group 「${asked}」不认识——这里只认 ${GROUP_ORDER.join(' / ')} / ${DONE_GROUP}（外加 docs 看长文文档）。\n` +
            '这次一条都没查：不是「这一组是空的」，是这个组名不在上面那几个里面。'
        }
      }
      // [local-patch 2026-12-13 P149] project 收到数组时 String() 会把它拍平成「a,b」，
      // 名字对不上就装成「这个项目没有记忆」。形状不对要先说清。
      {
        const rawProject = args.project
        if (rawProject !== undefined && rawProject !== null && typeof rawProject !== 'string') {
          const shown = Array.isArray(rawProject) ? `数组（${rawProject.map((one) => JSON.stringify(one)).join('、')}）` : typeof rawProject
          return `memory_project：project 要给成字符串，你给的是 ${shown}——一次只看一个项目；要看全部就别传 project。\n` +
            '这次一条都没查。'
        }
      }
      // [local-patch 2026-12-14 P183] profile 的形状在动库之前判：项目为空时更早的出口会先返回，
      // 把校验留在分组分支里等于没校验（含糊的值被静默忽略）。
      const profileFlag = boolArg('memory_project', 'profile', args.profile, true)
      const askedProject = String(args.project ?? '').trim()
      // [local-patch 2026-12-15 P257] 原文装得下时以前直接返回全量，合法 group/limit 被静默忽略。
      const want = typeof args.group === 'string' ? args.group.trim() : ''
      const perGroup = Number.isFinite(args.limit) ? Math.max(0, Math.floor(args.limit)) : 0
      const workspace = workspaceOfExec(exec)
      const dir = typeof meowDir === 'function'
        ? meowDir()
        : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
      const hidden = exec?.visibility?.hidden ?? null
      const resolved = resolveQuery(workspace, dir, askedProject, hidden)
      const project = resolved.name
      const keys = resolved.keys
      // [local-patch 2026-12-15 P280] 低于最小上限的 budget 要在每个出口都说明，而不是把 160 当成用户给的上限。
      const budgetFloor = Number.isFinite(args.budget) ? floorCapNote(args.budget) : ''
      // [0.51.3 · 长文文档] group:"docs" 只读库、不调引擎：引擎的项目视图没有 doc 这个概念。
      // [local-patch 2026-12-16 P348] project="*"/空串是项目索引哨兵，不是真实项目名；别先落进文档视图误报空项目。
      if (want === 'docs' && project !== '' && project !== '*') {
        const rawBudget = Number.isFinite(args.budget) ? Math.floor(args.budget) : NaN
        const docsCap = Number.isFinite(rawBudget) ? rawBudget : Number(config.projectMaxChars ?? PROJECT_MAX_CHARS)
        const docsLimit = Number.isFinite(args.limit) ? Math.max(0, Math.floor(args.limit)) : 0
        const text = docsOf(workspace, dir, project, hidden, docsCap, docsLimit, keys, budgetFloor)
        if (text !== null) return text
      }
      // 0.49.2：`project="*"`（或空串）是只读项目索引，不调用引擎，也不建库。
      // 项目名被写成多种近义写法时，先让人看见库里到底有哪些名字，再决定查哪一个。
      if (project === '' || project === '*') {
        // [local-patch 2026-12-15 P257] 索引分支没有项目分组，也没账单可压：给了这些参数要说清没参与。
        const unused = [
          want !== '' ? 'group' : '',
          Number.isFinite(args.limit) ? 'limit' : '',
          Number.isFinite(args.budget) ? 'budget' : '',
          args.profile !== undefined && args.profile !== null ? 'profile' : '',
        ].filter((one) => one !== '')
        const unusedNote = unused.length > 0
          ? `\n\n（project="${askedProject}" 只列项目索引，没有分组可看；这些参数这次没参与：${unused.join('、')}。）`
          : ''
        // 索引头带上库路径：项目名只在这个工作区的库里有效，换目录就是另一套名字。
        const index = projectIndex({ workspace, dir, hidden })
        const registry = readProjectRegistry({ workspace, dir })
        return `${projectIndexText(index, {
          anchor: projectAnchor({ workspace, dir }),
        })}\n\n${projectScopeText({ registry })}${unusedNote}`
      }
      let r = await flow.call('memory_project', { project }, exec)
      let full = String(r.text ?? '')
      let kind = projectAnswerKind(full)
      let groups = null
      let joinedRows = 0
      // 变体组存在、但引擎只认组里另一个写法时，按组把库里的行取回来。
      // 这不是替调用方「猜」：组是 projectVariantKey 证明过的同一项目。
      if (kind === 'nameNotFound' && keys !== null && workspace !== '') {
        const fallback = rowsOf(workspace, dir, project, hidden, keys)
        if (fallback !== null) {
          joinedRows = [...fallback.values()].reduce((sum, list) => sum + list.length, 0)
          if (joinedRows > 0) {
            groups = fallback
            full = `【${project}】`
            kind = 'ok'
          }
        }
      }
      // 「名字对不上 / 别的层还有 / 真没有」这三类回执是**结论**，不是目录：
      // 它们本来就只有一两句，压缩只会把话说不清（0.2.47 花了整段才把三种情况分开）。
      if (full.length === 0 || kind !== 'ok') {
        // 只有「名字对不上」才可能是拼错 / 近义名：给最接近的项目名，不替调用方切换，
        // 也不把「查无此名」说成「这个项目没有记忆」。
        if (kind === 'nameNotFound' && workspace !== '') {
          const near = suggestProjects(askedProject, projectIndex({ workspace, dir, hidden }), 5)
          const hint = projectSuggestionText(askedProject, near, {
            anchor: projectAnchor({ workspace, dir }),
          })
          if (hint !== '') return `${full}\n\n${hint}`
        }
        return full
      }
      const raw = Number.isFinite(args.budget) ? Math.floor(args.budget) : NaN
      const cap = Number.isFinite(raw) ? raw : Number(config.projectMaxChars ?? 0)
      const lowCapNote = budgetFloor || (cap > 0 && cap < MIN_CAP
        ? `上限给的是 ${Math.floor(cap)} 字，低于项目视图的最小可用上限 ${MIN_CAP} 字——这次按 ${MIN_CAP} 字的上限排，回执可能超过你给的 ${Math.floor(cap)} 字。`
        : '')
      // [local-patch 2026-12-13 P59] 组名写错时以前只有「压到预算里」的那一条路会附一句
      // 「这次没按组筛」；项目小、原文本来就装得下时直接在 456 行原样返回，group 被静默忽略。
      // 统一在算完 want 之后先判一次：不认识的组名一律原样全量 + 明说没筛。
      if (want !== '' && ![...GROUP_ORDER, DONE_GROUP].includes(want)) {
        return `${full}\n\n（group=「${want}」不是这几组之一：${GROUP_ORDER.join(' / ')}。上面是原样全量，这次没按组筛。）`
      }
      // profile 只在「看整个项目、且有预算」时出现；group 是调用方明确要某一组，
      // budget=0 / projectMaxChars=0 是老行为的全量出口，别拿画像抢版面。
      const profileOn = profileFlag && want === '' && cap > 0
      const needGroups = profileOn || (cap > 0 && full.length > cap) || joinedRows > 0 || want !== '' || perGroup > 0
      if (needGroups && workspace !== '' && groups === null) groups = rowsOf(workspace, dir, project, hidden, keys)

      let profile = ''
      if (profileOn && groups !== null) {
        // 画像先拿预算，剩下的给分组明细；至少给画像留 120 字。
        // 不按固定 45% 切：`budget=1200` 时 540 字只够写到「已实现」，
        // 版本线和体检会被挤掉，读者反而看不到最想确认的两件事。
        const profileCap = cap > 0
          ? Math.max(120, Math.min(PROFILE_MAX_CHARS, cap - 80))
          : PROFILE_MAX_CHARS
        const pagesFound = workspace !== '' ? listProjectPages({ workspace, dir, project, hidden }) : null
        const pagesNote = pagesFound?.ok ? projectPagesNote(pagesFound.pages, 2) : ''
        // P561：专题索引只占画像内部的预算；空间不足时宁可不列索引，不挤掉画像或明细。
        const roomForPages = pagesNote !== '' && pagesNote.length + 82 <= profileCap
        const registry = readProjectRegistry({ workspace, dir })
        const knownProjects = versionKnownProjects(storedProjectNames({ workspace, dir, hidden }).map((name) => ({ project: name })), registry)
        const main = buildProjectProfile({
          project,
          groups,
          maxChars: roomForPages ? profileCap - pagesNote.length - 1 : profileCap,
          anchor: projectAnchor({ workspace, dir }),
          registry,
          knownProjects,
        })
        profile = roomForPages && main !== '' ? `${main}\n${pagesNote}` : main
      }

      const pickGroups = () => {
        let picked = groups
        if (want !== '') {
          const keep = [...GROUP_ORDER, DONE_GROUP].includes(want) ? [want] : []
          if (keep.length === 0) return null
          picked = new Map()
          for (const key of keep) picked.set(key, groups.get(key) ?? [])
        }
        return picked
      }

      if (profile === '') {
        if (joinedRows === 0 && want === '' && perGroup === 0 && (!(cap > 0) || full.length <= cap)) return full
        if (groups === null) groups = rowsOf(workspace, dir, project, hidden, keys)
        if (groups === null) {
          if (want !== '' || perGroup > 0) {
            return `${full}\n\n（这次没按 group/limit 筛：取不到当前工作区的分组数据。）`
          }
          return full
        }
        const picked = pickGroups()
        if (picked === null) {
          return `${full}\n\n（group=「${want}」不是这几组之一：${GROUP_ORDER.join(' / ')}。上面是原样全量，这次没按组筛。）`
        }
        const out = compactProject({ project, groups: picked, cap: cap > 0 ? cap : Number.MAX_SAFE_INTEGER, perGroup, floorNote: lowCapNote })
        const joinedNote = joinedRows > 0 ? `\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条。）` : ''
        // 原样多少字、这里多少字：说清「省了」这件事，不然读者以为全景就这么点。
        return joinedRows > 0
          ? `${out.text}${joinedNote}`
          : `${out.text}\n（原文 ${charCount(full)} 字 → 这份 ${charCount(out.text)} 字）`
      }

      // 画像 + 原文还在上限内：逐字给全，不压缩。短项目因此只多一段画像。
      // 变体归并时没有「原文」，必须走目录，不能只给画像 + 一行标题。
      const withProfile = `${profile}\n\n${full}`
      if (joinedRows === 0 && perGroup === 0 && (!(cap > 0) || withProfile.length <= cap)) return withProfile

      // 超了：画像先占住，目录只用剩下的预算；尾巴和统计额外留 48 字。
      const detailCap = Math.floor(cap - profile.length - 2 - 48)
      if (detailCap < MIN_CAP) {
        if (joinedRows > 0) {
          const pickedNow = pickGroups()
          if (pickedNow !== null) {
            const out = compactProject({ project, groups: pickedNow, cap, perGroup, floorNote: lowCapNote })
            return `${out.text}\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条，原文 ${charCount(full)} 字。）`
          }
        }
        const note = `（明细被预算收掉：原文 ${charCount(full)} 字，这里只剩画像；budget=0 看全量，或加 group 一次看一组。${lowCapNote ? ` ${lowCapNote}` : ''}）`
        const only = `${profile}\n${note}`
        if (only.length <= cap) return only
        // 预算紧到连「画像 + 一句交代」都放不下：宁可截画像，也不许把交代吞掉——
        // 否则读者会以为这份短回执就是项目全景（issue #2 B5）。
        const room = cap - note.length - 2
        if (room > 40) {
          // [local-patch 2026-12-20 P684] 给预算说明让位时也按完整代理对收口。
          const last = profile.charCodeAt(room - 1)
          const end = last >= 0xd800 && last <= 0xdbff ? room - 1 : room
          return `${profile.slice(0, end)}…\n${note}`
        }
        return note
      }
      const picked = pickGroups()
      if (picked === null) return withProfile
      const out = compactProject({ project, groups: picked, cap: detailCap, perGroup, floorNote: lowCapNote })
      const withoutStats = `${profile}\n${out.text}`
      if (joinedRows > 0) {
        return `${withoutStats}\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条。）`
      }
      const withCount = `${withoutStats}\n（原文 ${charCount(full)} 字 → 这份 ${charCount(withoutStats)} 字）`
      if (withCount.length <= cap) return withCount
      return withoutStats.length <= cap ? withoutStats : profile
    },
    presentCall(args) {
      const name = typeof args.project === 'string' ? args.project.trim() : ''
      if (name === '' || name === '*') return { card: 'generic', title: cardTitle('项目索引'), kind: 'read' }
      const g = typeof args.group === 'string' && args.group !== '' ? ` · ${args.group}` : ''
      return { card: 'generic', title: cardTitle('项目全景', name === '' ? '' : `${name}${g}`), kind: 'read' }
    },
  }
}
