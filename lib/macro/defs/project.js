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
import { TEXT_OUT } from '../shared.js'
import { cardTitle } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { projectAnswerKind } from '../contract.js'
import { projectAnchor, projectIndex, projectIndexText, projectSuggestionText, suggestProjects } from '../projects.js'
import { projectGroups, projectVariantKey, readProjectRegistry, resolveProjectName } from '../project-registry.js'
import { shortIdsOf, shortenId } from '../shortid.js'
import { buildProjectProfile, PROFILE_MAX_CHARS } from '../projectprofile.js'
import * as Meow from '../../../vendor/meow-memory/lib/index.js'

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

/** 项目名按逗号拆（与引擎 `projectList` 同一个口径：一条记忆可挂多个项目）。 */
function projectList(raw) {
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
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
  return first.length <= ROW_HEAD ? first : `${first.slice(0, ROW_HEAD - 1)}…`
}

/**
 * 从库里取这个项目的条目（读失败返回 null，调用方退回引擎原文——压缩绝不许把内容弄丢）。
 */
function rowsOf(workspace, dir, project, hidden = null, keys = null) {
  if (workspace === '') return null
  try {
    const db = Meow.getDb(workspace, dir)
    const projectRows = db.list('project', {}) ?? []
    const rulesRows = db.list('rules', {}) ?? []
    // [0.6.64] 目录行只印最短唯一前缀：完整 id 36 字，34 行目录光 id 就吃掉 1,224 字。
    // 读 / 改 / 断边都吃前缀（findByIdAll / update 按 <36 字走 LIKE），抄回去照样能用。
    const short = shortIdsOf(db)
    const mine = (r) => projectList(r.project).some((name) => (keys === null ? name === project : keys.has(projectVariantKey(name))))
    // [0.51.0] 项目全景也是「读」：压缩路径和画像不能再从侧门把 hidden（别人的 private）
    // 带出来。引擎的 buildProjectSection 已经过滤过一次，这里走 db.list 必须自己再过滤。
    const visible = (r) => {
      if (hidden === null || hidden === undefined) return true
      if (typeof hidden.has === 'function') return !hidden.has(r.id)
      if (Array.isArray(hidden)) return !hidden.includes(r.id)
      return true
    }
    const active = projectRows.filter((r) => mine(r) && r.status === 'active' && visible(r))
    const done = projectRows
      .filter((r) => mine(r) && r.subcategory === 'todo' && r.status === 'stale' && Number.isFinite(Number(r.updated_at)) && visible(r))
      .sort((a, b) => Number(b.updated_at) - Number(a.updated_at))
      .slice(0, DONE_MAX)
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
function docsOf(workspace, dir, project, hidden = null, cap = PROJECT_MAX_CHARS, limit = 0, keys = null) {
  if (workspace === '') return null
  try {
    const db = Meow.getDb(workspace, dir)
    const mine = (r) => projectList(r.project).some((name) => (keys === null ? name === project : keys.has(projectVariantKey(name))))
    const visible = (r) => {
      if (hidden === null || hidden === undefined) return true
      if (typeof hidden.has === 'function') return !hidden.has(r.id)
      if (Array.isArray(hidden)) return !hidden.includes(r.id)
      return true
    }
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
      return `${head}\n这个项目还没有挂到文档的条目。写入时给 memory_remember 传 docId，同一篇的每条共用同一个值；之后就能用 memory_search({docScope:"<docId>"}) 整篇读回。`
    }
    const lines = [head]
    let used = head.length + 1
    const maxDocs = limit > 0 ? Math.min(limit, docs.length) : docs.length
    for (const d of docs.slice(0, maxDocs)) {
      const shown = d.rows.slice(0, 2)
      const day = d.latest > 0 ? new Date(d.latest).toISOString().slice(0, 10) : ''
      const title = d.title !== '' ? `${d.title}（${d.id}）` : d.id
      const line = `- ${title} ${d.rows.length} 条${day !== '' ? ` · 最近 ${day}` : ''}`
      const capNow = cap > 0 ? Math.max(MIN_CAP, cap) : Number.POSITIVE_INFINITY
      if (used + line.length + 1 + TAIL_RESERVE > capNow) break
      lines.push(line)
      used += line.length + 1
      for (const one of shown) {
        const sub = `  · [${String(one.row.id).slice(0, 8)}] ${one.level} ${headOf(one.row.content)}`
        if (used + sub.length + 1 + TAIL_RESERVE > capNow) break
        lines.push(sub)
        used += sub.length + 1
      }
      if (d.rows.length > shown.length) lines.push(`  · …另 ${d.rows.length - shown.length} 条，整篇读用 memory_search({docScope:"${d.id}"})`)
    }
    const cut = maxDocs < docs.length ? `还有 ${docs.length - maxDocs} 篇没列（limit=${maxDocs}）。` : ''
    lines.push(`${cut}整篇读用 memory_search({docScope:"<docId>"})；条目全文用 memory_read("<id>")。`)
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
export function compactProject({ project, groups, cap }) {
  const limit = Math.max(MIN_CAP, Math.floor(cap))
  const order = [...GROUP_ORDER, DONE_GROUP]
  const total = order.reduce((a, key) => a + (groups.get(key)?.length ?? 0), 0)
  const head = `【${project}】全景目录`
  const lines = [head]
  let used = head.length + 1
  let listed = 0
  let skipped = 0
  for (const key of order) {
    const list = groups.get(key) ?? []
    if (list.length === 0) continue
    const title = `§ ${GROUP_LABEL[key]} ${list.length} 条`
    let titleShown = false
    for (const one of list) {
      // [0.6.64] 优先用最短唯一前缀（`rowsOf` 已算好）；外部直接喂 groups 的探针仍吃完整 id。
      const id = String(one.short ?? one.row.id ?? '')
      const line = `- [${id}] ${one.level} ${headOf(one.row.content)}`
      // 尾巴先扣：宁可少列一条，也不许「说好 3000 实际 3200」。
      if (used + line.length + 1 + TAIL_RESERVE > limit) {
        skipped += 1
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
    if (!titleShown) skipped += list.length
  }
  if (listed === 0) {
    // 一条都装不下的极小上限：只给「有多少条、怎么看」，不假装这是全景。
    return { text: `${head}\n共 ${total} 条，上限 ${limit} 字连一条目录都排不下——给更大的 budget，或按 group=<${GROUP_ORDER.join('|')}> 一次看一组。`, listed: 0, total }
  }
  const cuts = skipped > 0 ? `还有 ${skipped} 条没列（上限 ${limit} 字）。` : ''
  const tail =
    `${cuts}原文 ${total} 条都在这儿记着：全量看给 budget=0，只看一组给 group=<${GROUP_ORDER.join('|')}>，` +
    `某条全文用 memory_read("它的 id")。`
  return { text: [...lines, tail].join('\n'), listed, total }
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
          enum: [...GROUP_ORDER, 'docs'],
          description: '只看一组；docs=文档视图。',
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
      const askedProject = String(args.project ?? '').trim()
      const workspace = workspaceOfExec(exec)
      const dir = typeof meowDir === 'function'
        ? meowDir()
        : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
      const hidden = exec?.visibility?.hidden ?? null
      const resolved = resolveQuery(workspace, dir, askedProject, hidden)
      const project = resolved.name
      const keys = resolved.keys
      // [0.51.3 · 长文文档] group:"docs" 只读库、不调引擎：引擎的项目视图没有 doc 这个概念。
      if (String(args.group ?? '').trim() === 'docs') {
        const rawBudget = Number.isFinite(args.budget) ? Math.floor(args.budget) : NaN
        const docsCap = Number.isFinite(rawBudget) ? rawBudget : Number(config.projectMaxChars ?? PROJECT_MAX_CHARS)
        const docsLimit = Number.isFinite(args.limit) ? Math.max(0, Math.floor(args.limit)) : 0
        const text = docsOf(workspace, dir, project, hidden, docsCap, docsLimit, keys)
        if (text !== null) return text
      }
      // 0.49.2：`project="*"`（或空串）是只读项目索引，不调用引擎，也不建库。
      // 项目名被写成多种近义写法时，先让人看见库里到底有哪些名字，再决定查哪一个。
      if (project === '' || project === '*') {
        // 索引头带上库路径：项目名只在这个工作区的库里有效，换目录就是另一套名字。
        return projectIndexText(projectIndex({ workspace, dir, hidden }), {
          anchor: projectAnchor({ workspace, dir }),
        })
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
      const want = typeof args.group === 'string' ? args.group.trim() : ''
      // profile 只在「看整个项目、且有预算」时出现；group 是调用方明确要某一组，
      // budget=0 / projectMaxChars=0 是老行为的全量出口，别拿画像抢版面。
      const profileOn = args.profile !== false && want === '' && cap > 0
      const needGroups = profileOn || (cap > 0 && full.length > cap) || joinedRows > 0
      if (needGroups && workspace !== '' && groups === null) groups = rowsOf(workspace, dir, project, hidden, keys)

      let profile = ''
      if (profileOn && groups !== null) {
        // 画像先拿预算，剩下的给分组明细；至少给画像留 120 字。
        // 不按固定 45% 切：`budget=1200` 时 540 字只够写到「已实现」，
        // 版本线和体检会被挤掉，读者反而看不到最想确认的两件事。
        const profileCap = cap > 0
          ? Math.max(120, Math.min(PROFILE_MAX_CHARS, cap - 80))
          : PROFILE_MAX_CHARS
        profile = buildProjectProfile({
          project,
          groups,
          maxChars: profileCap,
          anchor: projectAnchor({ workspace, dir }),
        })
      }

      const pickGroups = () => {
        let picked = groups
        if (want !== '') {
          const keep = [...GROUP_ORDER, DONE_GROUP].includes(want) ? [want] : []
          if (keep.length === 0) return null
          picked = new Map()
          for (const key of keep) picked.set(key, groups.get(key) ?? [])
        }
        const perGroup = Number.isFinite(args.limit) ? Math.max(0, Math.floor(args.limit)) : 0
        if (perGroup > 0) {
          const sliced = new Map()
          for (const [key, list] of picked) sliced.set(key, list.slice(0, perGroup))
          picked = sliced
        }
        return picked
      }

      if (profile === '') {
        if (joinedRows === 0 && (!(cap > 0) || full.length <= cap)) return full
        if (groups === null) groups = rowsOf(workspace, dir, project, hidden, keys)
        if (groups === null) return full
        const picked = pickGroups()
        if (picked === null) {
          return `${full}\n\n（group=「${want}」不是这几组之一：${GROUP_ORDER.join(' / ')}。上面是原样全量，这次没按组筛。）`
        }
        const out = compactProject({ project, groups: picked, cap: cap > 0 ? cap : Number.MAX_SAFE_INTEGER })
        const joinedNote = joinedRows > 0 ? `\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条。）` : ''
        // 原样多少字、这里多少字：说清「省了」这件事，不然读者以为全景就这么点。
        return joinedRows > 0
          ? `${out.text}${joinedNote}`
          : `${out.text}\n（原文 ${full.length} 字 → 这份 ${out.text.length} 字）`
      }

      // 画像 + 原文还在上限内：逐字给全，不压缩。短项目因此只多一段画像。
      // 变体归并时没有「原文」，必须走目录，不能只给画像 + 一行标题。
      const withProfile = `${profile}\n\n${full}`
      if (joinedRows === 0 && (!(cap > 0) || withProfile.length <= cap)) return withProfile

      // 超了：画像先占住，目录只用剩下的预算；尾巴和统计额外留 48 字。
      const detailCap = Math.floor(cap - profile.length - 2 - 48)
      if (detailCap < MIN_CAP) {
        if (joinedRows > 0) {
          const pickedNow = pickGroups()
          if (pickedNow !== null) {
            const out = compactProject({ project, groups: pickedNow, cap })
            return `${out.text}\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条。）`
          }
        }
        const note = '（明细被预算收掉；budget=0 看全量。）'
        const only = `${profile}\n${note}`
        return only.length <= cap ? only : profile
      }
      const picked = pickGroups()
      if (picked === null) return withProfile
      const out = compactProject({ project, groups: picked, cap: detailCap })
      const withoutStats = `${profile}\n${out.text}`
      if (joinedRows > 0) {
        return `${withoutStats}\n（引擎没找到「${askedProject}」；已按同一项目变体归并 ${joinedRows} 条。）`
      }
      const withCount = `${withoutStats}\n（原文 ${full.length} 字 → 这份 ${withoutStats.length} 字）`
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
