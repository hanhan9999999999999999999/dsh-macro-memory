/**
 * 只读项目索引（0.49.2）。
 *
 * 为什么需要它：项目名在库里是字符串，历史上按写入时的写法存，同一个项目常被写成
 * `宏记忆` / `宏记忆插件` / `macro-memory` / `dsh-macro-memory` 几种近义名。
 * 0.61.0 起写入口会归并可证明的变体，查询也会按变体组回库归并；索引本身仍只读，
 * 不改历史写法。名字对不上时如果只回一句「一条都对不上」，调用方很容易误判成
 * 「这个项目没有记忆」，然后再新建一个同义项目，把库越拆越碎。
 *
 * 这个模块只做三件事，全部只读：
 *   1. 扫 project / fact / lesson / rules / topic 五层，按项目名聚合条数、层分布、最近更新时间；
 *   2. 给一个查询名，按 normalize 后的精确 / 前缀 / 包含关系找最接近的项目名；
 *   3. 把索引和候选渲染成一段短文本，供 `memory_project` 的 `project="*"` 与
 *      `nameNotFound` 回执使用。
 *
 * 索引本身不写库、不改名；0.61.0 的可证明变体归并由 `project-registry.js` 在写入和 dream 里做。
 */
import fs from 'node:fs'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { hiddenHit } from './visibility.js'
import { clipText } from './clip.js'
import { shortIdsOf, shortenId } from './shortid.js'

/** 带项目归属的五层；soul / user 没有这一格。顺序也是面板里的显示顺序。 */
export const PROJECT_INDEX_LEVELS = ['project', 'fact', 'lesson', 'rules', 'topic']

/** `project="*"` 一次最多列多少个项目名（防止大库把回执撑爆）。 */
export const PROJECT_INDEX_LIMIT = 60

/** 项目名按英文逗号拆（与引擎 `projectList` 同口径）。 */
export function splitProjectNames(raw) {
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

/** 一条记忆最近被碰过的时间（毫秒）；解析不出来回 0。 */
function timeOf(row) {
  const raw = row?.updated_at ?? row?.updatedAt ?? row?.created_at ?? row?.createdAt
  const num = Number(raw)
  if (Number.isFinite(num) && num > 0) return num
  const parsed = Date.parse(String(raw ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

function hiddenHas(hidden, id) {
  // [local-patch 2026-12-13 P45] 隐藏账里可能是 8 位短 id：按前缀认（与 P44/P43 同口径）。
  return hiddenHit(hidden, id)
}

/** `11-25 06:00`；面板只给到分钟，秒在这里没有信息量。 */
function stampOf(at) {
  const num = Number(at)
  if (!Number.isFinite(num) || num <= 0) return '时间不明'
  const d = new Date(num)
  const p = (n) => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

/** 记忆正文的首句（压平换行、最多 42 字）：提示句里的「证据」，让人一眼看出这个名字记的是什么。 */
function firstSentence(value, max = 42) {
  const flat = String(value ?? '').replace(/\s+/g, ' ').trim()
  if (flat === '') return ''
  const stop = flat.match(/^[\s\S]*?[。！？；!?;]/)
  const head = stop === null ? flat : stop[0]
  return clipText(head, max)
}

/**
 * 库锚点：项目名只存在于**这个工作区**的库文件里（`<工作区>/.dsh-meow/memory.db`）。
 * 换个工作区就是另一个库、另一套名字；提示句带上路径，读者才知道这个名字属于哪个仓库，
 * 而不是又一次面对「有个近似名字的项目」却无从判断。
 *
 * @param {{workspace?: string, dir?: string}} opts
 * @returns {string} 库文件路径；拿不到时回空串（不编一个假路径）。
 */
export function projectAnchor({ workspace = '', dir = '.dsh-meow' } = {}) {
  if (typeof workspace !== 'string' || workspace === '') return ''
  try {
    const file = Meow.memoryDbPath(workspace, dir)
    return typeof file === 'string' && file !== '' ? file : ''
  } catch {
    return ''
  }
}

/** 锚点那一行；没有锚点就整行不出现，不留「库：」空壳。 */
export function projectAnchorLine(anchor) {
  const path = String(anchor ?? '').trim()
  if (path === '') return ''
  return `库：${path}（项目名只在这个工作区的库里有效；别处同名不代表同一条记忆）`
}

/** 候选后面那句证据；没有正文可摘就不写，不拿「无」占位。 */
function sampleText(sample) {
  if (sample === null || sample === undefined) return ''
  const text = String(sample.text ?? '')
  if (text === '') return ''
  const id = String(sample.shortId || String(sample.id ?? '').slice(0, 8))
  return id === '' ? `；例：${text}` : `；例：${text} [${id}]`
}

/** 采样取「active 优先、同状态取最新」；只有这一条规则，不按分数挑。 */
function betterSample(cand, cur) {
  if (cur === null || cur === undefined) return true
  if (cand.active !== cur.active) return cand.active
  return cand.at > cur.at
}

/**
 * 项目名归一化：只用于**找候选**，绝不用于判定「这是同一个项目」。
 *
 * - 小写、去掉分隔符与标点；
 * - 去掉开头的 `dsh-`；
 * - 把常见的英文词换成中文：`macro`→`宏`、`memory`→`记忆`、`plugin`→`插件`。
 *   这样 `dsh-macro-memory` 与 `宏记忆插件` 至少能共享「宏记忆」这一段。
 *
 * 注意：normalize 只影响提示排序；真正落到 `memory_project` 的仍然是原始项目名。
 */
export function canonicalProjectName(raw) {
  let s = String(raw ?? '').toLowerCase().trim()
  s = s.replace(/^dsh[-_\s]*/, '')
  s = s.split('macro').join('宏')
  s = s.split('memory').join('记忆')
  s = s.split('plugin').join('插件')
  return s.replace(/[^\p{L}\p{N}]+/gu, '')
}

/** 只取库存项目名（只读、去重、按需排除不可见行）；只要名字，不读取正文、计数或隐藏名单。 */
export function storedProjectNames({ workspace = '', dir = '.dsh-meow', hidden = null } = {}) {
  if (typeof workspace !== 'string' || workspace === '') return []
  try {
    if (!fs.existsSync(Meow.memoryDbPath(workspace, dir))) return []
  } catch {
    return []
  }
  let db
  try {
    db = Meow.getDb(workspace, dir)
  } catch {
    return []
  }
  const names = new Set()
  for (const level of PROJECT_INDEX_LEVELS) {
    let rows = null
    if (typeof db.p === 'function') {
      try {
        rows = db.p(`SELECT id, project FROM ${level} WHERE project IS NOT NULL AND project != ''`).all()
      } catch {
        rows = null
      }
    }
    if (rows === null) {
      try {
        rows = db.list(level, {}) ?? []
      } catch {
        rows = []
      }
    }
    for (const row of rows) {
      if (hiddenHit(hidden, row?.id)) continue
      for (const name of splitProjectNames(row?.project)) {
        if (!Meow.isGlobalProject(name)) names.add(name)
      }
    }
  }
  return [...names]
}

/**
 * 聚合项目索引（只读）。
 *
 * @param {{workspace?: string, dir?: string, hidden?: Set<string>|string[]|null}} opts
 * @returns {Array<{name: string, count: number, active: number, stale: number, other: number, levels: string[], lastAt: number}>}
 */
export function projectIndex({ workspace = '', dir = '.dsh-meow', hidden = null } = {}) {
  if (typeof workspace !== 'string' || workspace === '') return []
  // 只读路径不建库：库文件不存在时直接回空，别因为一次查看就生成一个空库。
  try {
    const file = Meow.memoryDbPath(workspace, dir)
    if (!fs.existsSync(file)) return []
  } catch {
    return []
  }
  let db
  try {
    db = Meow.getDb(workspace, dir)
  } catch {
    return []
  }
  const shortIndex = shortIdsOf(db)

  const map = new Map()
  for (const level of PROJECT_INDEX_LEVELS) {
    let rows = []
    try {
      rows = db.list(level, {}) ?? []
    } catch {
      continue
    }
    for (const row of rows) {
      if (row?.status === 'archived') continue
      if (hiddenHas(hidden, row?.id)) continue
      const names = [...new Set(splitProjectNames(row?.project).filter((name) => !Meow.isGlobalProject(name)))]
      if (names.length === 0) continue
      const at = timeOf(row)
      // 索引数的是「项目归属」，但项目全景只展示 active。把 stale 混进同一条数里，
      // 用户会看到「索引 48 条、点进去 45 条」这种像少读了的错觉；分桶后两个口径都留着。
      const status = String(row?.status ?? 'active')
      const bucket = status === 'active' ? 'active' : status === 'stale' ? 'stale' : 'other'
      for (const name of names) {
        let entry = map.get(name)
        if (entry === undefined) {
          entry = { name, count: 0, active: 0, stale: 0, other: 0, levels: new Set(), lastAt: 0, sample: null }
          map.set(name, entry)
        }
        entry.count += 1
        entry[bucket] += 1
        entry.levels.add(level)
        if (at > entry.lastAt) entry.lastAt = at
        // 每个项目名留一条「它记的是什么」的样本：只摘正文首句，不生成新事实。
        const text = firstSentence(row?.content)
        const cand = { active: bucket === 'active', at, level, id: String(row?.id ?? ''), text }
        if (text !== '' && betterSample(cand, entry.sample)) entry.sample = cand
      }
    }
  }

  return [...map.values()]
    .map((one) => ({
      name: one.name,
      count: one.count,
      active: one.active,
      stale: one.stale,
      other: one.other,
      levels: PROJECT_INDEX_LEVELS.filter((level) => one.levels.has(level)),
      lastAt: one.lastAt,
      sample: one.sample === null
        ? null
        : {
            id: one.sample.id,
            shortId: shortenId(shortIndex, one.sample.id),
            level: one.sample.level,
            text: one.sample.text,
            at: one.sample.at,
          },
    }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}

/** 两个归一化名字的公共前缀长度（只用于很弱的候选）。 */
function commonPrefix(a, b) {
  const n = Math.min(a.length, b.length)
  let i = 0
  while (i < n && a[i] === b[i]) i += 1
  return i
}

/**
 * 给查询名找最接近的项目名。排序：精确 > 前缀 > 包含 > 反向包含 > 公共前缀；
 * 同分按条数多、名字短、字典序。只回提示，不替调用方选。
 *
 * @param {string} query
 * @param {ReturnType<typeof projectIndex>} index
 * @param {number} limit
 */
export function suggestProjects(query, index, limit = 5) {
  const q = canonicalProjectName(query)
  if (q === '' || !Array.isArray(index) || index.length === 0) return []
  const out = []
  for (const entry of index) {
    const n = canonicalProjectName(entry.name)
    if (n === '') continue
    let score = 0
    if (n === q) score = 100
    else if (q.length >= 2 && n.startsWith(q)) score = 80
    else if (q.length >= 2 && n.includes(q)) score = 70
    else if (q.length >= 2 && q.includes(n)) score = 60
    else if (q.length >= 3 && n.length >= 3) {
      const prefix = commonPrefix(n, q)
      if (prefix >= 3) score = 30 + prefix
    }
    if (score > 0) out.push({ ...entry, score })
  }
  // [local-patch 2026-12-15 P308] 候选被 limit 截短时把总数挂在返回数组上，
  // 让 projectSuggestionText 能说明还有多少个近似名没列；不可枚举，不改变数组比较/序列化。
  const sorted = out.sort(
    (a, b) => b.score - a.score || b.count - a.count || a.name.length - b.name.length || a.name.localeCompare(b.name, 'zh-CN'),
  )
  const shown = sorted.slice(0, Math.max(1, Math.floor(limit) || 5))
  Object.defineProperty(shown, 'total', { value: sorted.length, enumerable: false })
  return shown
}

/** 项目索引面板正文。只列事实，不替用户判断哪些近义名「应该合并」。 */
export function projectIndexText(index, { limit = PROJECT_INDEX_LIMIT, anchor = '' } = {}) {
  if (!Array.isArray(index) || index.length === 0) {
    return '项目索引：这个工作区的记忆库里还没有带项目归属的记忆。'
  }
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : PROJECT_INDEX_LIMIT
  const total = index.reduce((sum, one) => sum + (Number(one.count) || 0), 0)
  const active = index.reduce((sum, one) => sum + (Number(one.active) || 0), 0)
  const stale = index.reduce((sum, one) => sum + (Number(one.stale) || 0), 0)
  const other = index.reduce((sum, one) => sum + (Number(one.other) || 0), 0)
  const shown = index.slice(0, cap)
  const bucketText = `active ${active} / stale ${stale}${other > 0 ? ` / 其他 ${other}` : ''}`
  const lines = [`项目索引：共 ${index.length} 个项目名、${total} 条归属；${bucketText}（不含 archived）。`]
  const anchorText = projectAnchorLine(anchor)
  if (anchorText !== '') lines.push(anchorText)
  // 只有归一化后撞车的行才附例句：名字不撞的时候，条数已经够判断，多一句示例只是噪音。
  const keyOf = new Map(index.map((one) => [one.name, canonicalProjectName(one.name)]))
  const shared = new Map()
  for (const key of keyOf.values()) shared.set(key, (shared.get(key) ?? 0) + 1)
  let withEvidence = 0
  for (const one of shown) {
    const levelText = one.levels.length > 0 ? one.levels.join(' / ') : '层级不明'
    // 没有 stale 的项目不写「stale 0」：那不是信息，只是把每行都撑长。
    const statusText =
      Number(one.stale) > 0 || Number(one.other) > 0
        ? `active ${one.active} / stale ${one.stale}${Number(one.other) > 0 ? ` / 其他 ${one.other}` : ''}`
        : `active ${one.active}`
    const ambiguous = (shared.get(keyOf.get(one.name)) ?? 0) > 1
    const ev = ambiguous ? sampleText(one.sample) : ''
    if (ev !== '') withEvidence += 1
    lines.push(`- ${one.name} · ${one.count} 条（${statusText}；${levelText}；最近 ${stampOf(one.lastAt)}${ev}）`)
  }
  if (index.length > shown.length) {
    lines.push(`（还有 ${index.length - shown.length} 个项目名没列；limit=${shown.length}。）`)
  }
  lines.push('项目名按可证明变体归并查询；索引里的历史写法仍各记各的；一条记忆挂多个项目会在多个名字下各计一次。')
  if (withEvidence > 0) {
    lines.push(`带「例：」的 ${withEvidence} 行是归一化后撞车的近义名（各记各的，没有合并）：先看例句确认是不是同一件事；合并只能人决定，用 memory_update 改 project。`)
  }
  return lines.join('\n')
}

/**
 * [local-patch 2026-12-13 P163 · issue #3 F6] 项目 scope 的可观测说明。
 *
 * 只回答三个会被反复问的问题：当前项目从哪来、别名表里有什么、四个入口各自
 * 怎么对待 project。不推断调用方意图，也不替谁选项目。
 */
export function projectScopeText({ registry = null, anchor = '' } = {}) {
  const reg = registry && typeof registry === 'object' ? registry : null
  const aliases = reg && reg.aliases && typeof reg.aliases === 'object' ? Object.entries(reg.aliases) : []
  const lines = ['项目通路（只读）：']
  lines.push(
    '- 当前项目：不「粘住」——每个调用自己带 project；不传就是不带项目归属，不继承上一次、也不读某个默认项目。',
  )
  if (aliases.length === 0) {
    lines.push(
      '- 别名表：还没有条目。要登记就 memory_admin({action:"projects", aliases:[{from:"旧名", to:"目标名"}], apply:true})；只写别名不会改行。',
    )
  } else {
    const at = Number(reg.updatedAt ?? 0)
    const shown = aliases
      .slice(0, 5)
      .map(([key, one]) => `${key} → ${String(one?.canonical ?? '')}`)
      .join('；')
    lines.push(
      `- 别名表：${aliases.length} 条${at > 0 ? `，最近更新 ${stampOf(at)}` : ''}（${shown}${aliases.length > 5 ? '；…' : ''}）。写进去之后要 apply=true 才改行；旧名在你看不见的范围里时不会替你改，也不会假称有。`,
    )
  }
  lines.push(
    '- 四个入口：remember 写 project 字段（scope 按层默认）；update 也能改 project，会按别名归一；search 的 project 只筛返回条目、不改变库；project 读全景，group="docs" 读长文。',
  )
  const anchorText = projectAnchorLine(anchor)
  if (anchorText !== '') lines.push(anchorText)
  return lines.join('\n')
}

/**
 * 写入侧的项目名提示：这次用的名字在库里没有原样出现过，但和已有名字归一化后同名/很像时，
 * 提醒调用方「你正在新建一个近义名」。只提示，不改 caller 的 project，也不自动合并。
 *
 * 精确原样名不提示；`全局` 不是项目，不提示；没有足够像的候选也不提示。
 *
 * @param {string} project 本次写入的 project 参数（可含逗号分隔多个名字）
 * @param {ReturnType<typeof projectIndex>} index
 * @param {{limit?: number}} opts
 * @returns {string}
 */
export function projectAliasNote(project, index, { limit = 2, anchor = '' } = {}) {
  if (!Array.isArray(index) || index.length === 0) return ''
  const names = splitProjectNames(project)
  if (names.length === 0) return ''
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 2
  const lines = []
  const skipped = []
  for (const name of names) {
    if (Meow.isGlobalProject(name)) continue
    // 原样名已经在库里：这就是用户选的那个项目，不再教育他一次。
    if (index.some((one) => one.name === name)) continue
    const near = suggestProjects(name, index, 5).filter((one) => one.name !== name)
    // 归一化后同名是最强信号（dsh-macro-memory / macro-memory / 宏记忆）；
    // 前缀/包含只在前缀候选至少两条时才提示，避免给一次性的短名字添噪音。
    const strong = near.find((one) => one.score === 100)
    const loose = near.find((one) => one.score >= 80 && one.count >= 2)
    const hit = strong ?? loose
    if (hit === undefined) continue
    // [local-patch 2026-12-15 P306] 截到上限的其余近名要留着，末尾点名报出余量，不能静默吞掉。
    if (lines.length >= cap) {
      skipped.push(name)
      continue
    }
    const why = hit.score === 100 ? '归一化后同名' : '名字相近'
    lines.push(
      `项目名提示：「${name}」和已有的「${hit.name}」（${hit.count} 条${sampleText(hit.sample)}）${why}；这次仍按「${name}」存，没有自动合并。要并到旧名字，用 memory_update 改那条的 project。`,
    )
  }
  if (skipped.length > 0) {
    lines.push(`（还有 ${skipped.length} 个项目名没提示：${skipped.join('、')}；这次最多先提示 ${cap} 个项目名，要逐个看可拆开 project 分别写。）`)
  }
  const anchorText = projectAnchorLine(anchor)
  if (lines.length > 0 && anchorText !== '') lines.push(anchorText)
  return lines.join('\n')
}

/** `nameNotFound` 后面追加的候选提示；没有候选时回空串。 */
export function projectSuggestionText(query, matches, { anchor = '' } = {}) {
  if (!Array.isArray(matches) || matches.length === 0) return ''
  const marks = ['①', '②', '③', '④', '⑤']
  const items = matches
    .map((one, i) => `${marks[i] ?? `${i + 1}.`}「${one.name}」${one.count} 条${sampleText(one.sample)}`)
    .join('；')
  const total = Number.isInteger(matches.total) && matches.total > matches.length ? matches.total : matches.length
  const more = total > matches.length ? `；还有 ${total - matches.length} 个近似名字没列；limit=${matches.length}` : ''
  const tail = `（库里没有精确叫「${query}」的项目。最接近的是：${items}${more}。以上只是名字接近，不代表内容对得上——确认用 memory_project(project="名") 看它记了什么；传 project="*" 看全部。）`
  const anchorText = projectAnchorLine(anchor)
  return anchorText === '' ? tail : `${tail}\n${anchorText}`
}

/**
 * 检索侧的项目名候选（0.51.9）。
 *
 * 引擎在 project 过滤零命中时已经会说「project 是硬过滤、项目名可能写错」，但不会说
 * 正确名字是什么；用户只能再去翻 memory_project，或者干脆新建一个同义项目。
 * 这里只列库里真实存在的近似名，不改过滤条件、不替调用方切换项目。
 *
 * 精确原样名已经在库里时不提示：那次零命中是 status / days / query 造成的，不是拼写，
 * 再列一遍项目名只会把「过滤条件太窄」误读成「项目名写错了」。
 *
 * @param {string} query 本次 memory_search 的 project 参数（可含逗号分隔多个名字）
 * @param {ReturnType<typeof projectIndex>} index
 * @param {number} limit
 */
export function projectSearchMissText(query, index, limit = 5, { anchor = '' } = {}) {
  if (!Array.isArray(index) || index.length === 0) return ''
  const names = splitProjectNames(query).filter((name) => name !== '*' && !Meow.isGlobalProject(name))
  if (names.length === 0) return ''
  const exact = new Set(index.map((one) => one.name))
  const missing = names.filter((name) => !exact.has(name))
  if (missing.length === 0) return ''
  const requested = new Set(names)
  const seen = new Set()
  const matches = []
  // [local-patch 2026-12-15 P307] 每个 miss 名先按全量候选合并再统一截到 limit；
  // 以前每名各自截 limit，既会让前一个名字的高分候选把后一个名字挤光，也报不出真实余量。
  for (const name of missing) {
    for (const one of suggestProjects(name, index, Math.max(index.length, 1))) {
      // 请求里已经精确给过的名字不再当作「候选」：用户知道它存在，缺的是别的原因。
      if (requested.has(one.name) || seen.has(one.name)) continue
      seen.add(one.name)
      matches.push(one)
    }
  }
  if (matches.length === 0) return ''
  matches.sort(
    (a, b) =>
      b.score - a.score ||
      b.count - a.count ||
      a.name.length - b.name.length ||
      a.name.localeCompare(b.name, 'zh-CN'),
  )
  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 5
  const marks = ['①', '②', '③', '④', '⑤']
  const shown = matches.slice(0, cap)
  const items = shown
    .map((one, i) => `${marks[i] ?? `${i + 1}.`}「${one.name}」${one.count} 条${sampleText(one.sample)}`)
    .join('；')
  const more = matches.length > shown.length ? `；还有 ${matches.length - shown.length} 个近似项目名没列；limit=${cap}` : ''
  const tail = `（这次 project=「${missing.join(', ')}」在库里没有精确对上。最接近的项目名是：${items}${more}。项目名按可证明变体归并查询；这只是名字像，不是这次筛出来的内容；要看全部项目名用 memory_project(project="*")。）`
  const anchorText = projectAnchorLine(anchor)
  return anchorText === '' ? tail : `${tail}\n${anchorText}`
}
