/**
 * 项目画像：把 `memory_project` 的六类条目压成「是什么 / 做到哪 / 版本线 / 还剩什么」。
 *
 * 三条硬规矩：
 *   1. **不生成新事实**：每一行都来自库里的 active 条目，行尾带 id，正文只取首句；
 *      画像本身不写库，也不调用模型，避免把「总结」变成第二份会漂移的记忆。
 *   2. **不藏缺口**：没有 overview、没有版本号、没有待办，都直说「还没记」；
 *      这比编一句通顺的项目简介有用，下一轮 dream 也知道该补哪一类。
 *   3. **预算内收口**：默认最多 1,200 字；超了按行截断，绝不把半条 id 卖给调用方。
 *
 * 与 `project.js` 的分工：那边管「目录 + 首句」的压缩，这边只管画像。
 * 两者共用同一份 `rowsOf()` 结果，所以 hidden / private 过滤只需要在取数处做一次。
 */

import { clipText } from './clip.js'

/** 画像默认上限。1,200 字约等于 12–16 行，足够回答四件事，又不会把全景挤掉。 */
export const PROFILE_MAX_CHARS = 1200

/** 与 `project.js` 的组顺序一致；画像只读其中六类 + 准则。 */
export const PROFILE_GROUP_ORDER = ['rules', 'overview', 'structure', 'decisions', 'quotes', 'ops', 'todo']

const GROUP_LABEL = {
  rules: '准则',
  overview: '概览',
  structure: '结构',
  decisions: '决策',
  quotes: '原话',
  ops: '运维',
  todo: '待办',
}

/** 每条正文最多留多少字：够认出是哪条，又不把第二句带进画像。 */
const HEAD_CHARS = 88

/** 版本号只认 1–3 位主版本，避免把 2026.12.05 这种日期当成版本。 */
const VERSION_RE = /\b(\d{1,3})\.(\d{1,3})\.(\d{1,3})\b/g

function flatText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim()
}

/** 首句 + 截断；没有句末标点时整段截断。 */
export function profileHead(value, max = HEAD_CHARS) {
  const flat = flatText(value)
  if (flat === '') return '（正文为空）'
  const stop = flat.match(/^[\s\S]*?[。！？；!?;]/)
  const first = stop === null ? flat : stop[0]
  return clipText(first, max)
}

function timeOf(one) {
  const n = Number(one?.row?.updated_at ?? one?.row?.created_at ?? 0)
  return Number.isFinite(n) ? n : 0
}

function newest(list) {
  return [...list].sort((a, b) => timeOf(b) - timeOf(a) || String(a?.row?.id ?? '').localeCompare(String(b?.row?.id ?? '')))
}

function idOf(one) {
  return String(one?.short ?? one?.row?.id ?? '')
}

function groupOf(one) {
  if (one?.level === 'rules') return 'rules'
  const sub = String(one?.row?.subcategory ?? 'overview')
  return Object.prototype.hasOwnProperty.call(GROUP_LABEL, sub) ? sub : 'overview'
}

function lineOf(one, { withGroup = true, max = HEAD_CHARS } = {}) {
  const id = idOf(one)
  const group = groupOf(one)
  const label = withGroup ? `${GROUP_LABEL[group]} · ` : ''
  return `${label}${profileHead(one?.row?.content, max)}${id === '' ? '' : ` [${id}]`}`
}

function isoDay(ms) {
  if (!(ms > 0)) return '—'
  try {
    return new Date(ms).toISOString().slice(0, 10)
  } catch {
    return '—'
  }
}

/** 从一段文字里取版本号；日期会被 `major <= 999` 挡掉。 */
export function versionsIn(value) {
  const text = flatText(value)
  const found = []
  let m
  VERSION_RE.lastIndex = 0
  while ((m = VERSION_RE.exec(text)) !== null) {
    const major = Number(m[1])
    if (major > 999) continue
    found.push(`${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`)
  }
  return [...new Set(found)]
}

const RELEASE_ACTION = /(?:正式|稳定|公开|对外)?(?:发布|发版|上线|推出)|里程碑\s*(?:已)?(?:升级|更新|发布|迭代)|release(?:d| notes?)?|changelog|what(?:'s| is) new|更新(?:日志|记录|公告)/i
const NEGATED_RELEASE = /(?:尚未|还未|暂未|没有|没|未|不|别|勿)\s*(?:正式|公开|对外)?\s*(?:发布|发版|上线|推出)/g
const VERSION_AFTER_RE = /(?:发布|发版|版本|里程碑|升级|修复|release|bump)\s*(?:到|为|至|[:：])?\s*v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/gi
const VERSION_BEFORE_RE = /(?<![0-9A-Za-z.])v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*(?:正式发布|发布记录|发布|发版|上线|里程碑|release notes?|release|changelog)/gi
const EXTERNAL_BEFORE = /(?:node(?:\.js)?|npm|pnpm|yarn|electron|chromium|chrome|firefox|safari|windows|win(?:10|11)|linux|ubuntu|macos|osx|android|ios|react|vue|angular|svelte|typescript|javascript|python|java|kotlin|swift|docker|sqlite|postgres(?:ql)?|mysql|redis|vite|webpack|esbuild|rollup|babel|openssl|git|vscode|dsh)\s*$/i
const WEAK_MARKERS = new Set(['版本', '里程碑', '升级', '修复', 'release', 'bump'])

function versionFrom(m) {
  return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`
}

function positiveReleaseText(text) {
  return text.replace(NEGATED_RELEASE, ' ')
}

function leadingVersion(text, { bareTitle = false } = {}) {
  const cleaned = text.replace(/^[>*_#\s-]+/, '')
  const m = cleaned.match(/^(?:版本\s*)?v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/i)
  if (m === null) return null
  if (bareTitle) return versionFrom(m)
  const rest = cleaned.slice(m[0].length)
  const explicitHeading = /^v\d/i.test(cleaned) && !/^版本/i.test(cleaned)
  return explicitHeading || /^[\s：:·\-—]*(?:(?:正式|稳定|公开)?(?:发布|发版|上线|推出)|里程碑|更新|修复|新增|升级|release|changelog)/i.test(rest) ? versionFrom(m) : null
}

function addContextualVersions(text, found, evidence, { title = false } = {}) {
  const leading = leadingVersion(text, { bareTitle: title })
  if (leading !== null) found.add(leading)
  let m
  VERSION_AFTER_RE.lastIndex = 0
  while ((m = VERSION_AFTER_RE.exec(text)) !== null) {
    const marker = m[0].match(/^(?:发布|发版|版本|里程碑|升级|修复|release|bump)/i)[0].toLowerCase()
    const before = text.slice(Math.max(0, m.index - 40), m.index)
    if (WEAK_MARKERS.has(marker) && !evidence) continue
    if (WEAK_MARKERS.has(marker) && marker !== '里程碑' && EXTERNAL_BEFORE.test(before)) continue
    found.add(versionFrom(m))
  }
  VERSION_BEFORE_RE.lastIndex = 0
  while ((m = VERSION_BEFORE_RE.exec(text)) !== null) {
    const before = text.slice(Math.max(0, m.index - 40), m.index)
    if (EXTERNAL_BEFORE.test(before)) continue
    found.add(versionFrom(m))
  }
}

/**
 * 只认绑定到发布动作的版本号。项目运维条目也会写依赖核验（如「Node.js 版本 22.11.0」），
 * 它们不是本项目的里程碑；顺带提到的依赖版本也不能混进真实发布记录的版本线。
 */
export function releaseVersions(row) {
  const title = flatText(row?.title)
  const content = flatText(row?.content)
  const evidence = RELEASE_ACTION.test(positiveReleaseText(title)) || RELEASE_ACTION.test(positiveReleaseText(content))
  const found = new Set()
  addContextualVersions(title, found, evidence, { title: true })
  addContextualVersions(content, found, evidence)
  return [...found]
}

function compareVersion(a, b) {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pb[i] - pa[i]
  }
  return a.localeCompare(b)
}

/**
 * 生成项目画像。
 *
 * @param {{project: string, groups: Map<string, Array<{row: object, level: string, short?: string}>>, maxChars?: number}} opts
 * @returns {string} 空项目返回空串；调用方据此退回引擎原文。
 */
export function buildProjectProfile({ project, groups, maxChars = PROFILE_MAX_CHARS, anchor = '' }) {
  if (!(groups instanceof Map)) return ''
  const cap = Math.max(180, Math.floor(Number(maxChars) || PROFILE_MAX_CHARS))
  // 预算紧时把每条压到 40 字、每类只留两条；预算宽时留 64 字和完整版本线。
  // 先按预算挑条数，再逐行装，避免像旧逻辑那样在「已实现」中间被截断。
  const compact = cap < 1200
  const headMax = compact ? 40 : 64
  const copyMax = compact ? 60 : 120
  const shippedLimit = compact ? 2 : 3
  const versionLimit = compact ? 2 : 4
  const todoLimit = compact ? 2 : 3
  const get = (key) => (Array.isArray(groups.get(key)) ? groups.get(key) : [])
  const active = PROFILE_GROUP_ORDER.flatMap((key) => get(key))
  if (active.length === 0) return ''

  const overview = newest(get('overview'))
  const ops = newest(get('ops'))
  const structure = newest(get('structure'))
  const decisions = newest(get('decisions'))
  const todos = newest(get('todo'))
  const done = get('done')
  // [local-patch 2026-12-13 P19] rowsOf 只抽最近 DONE_MAX 条列进 groups；真总数挂在 groups.doneTotal。
  // 不读它就会把「已完结 12 条」说成「已完结 5 条」——上限不是总数。
  const doneAll = Number(groups.doneTotal)
  const doneCount = Number.isFinite(doneAll) && doneAll > done.length ? doneAll : done.length
  const used = new Set()

  const lines = [`【项目画像：${project}】`]
  // 锚点：项目名只是字符串，同一个名字在别的工作区可能是另一个项目；画像第一行就说清这个库在哪。
  const anchorText = String(anchor ?? '').trim()
  if (anchorText !== '') lines.push(`库：${anchorText}`)

  // 定位：overview 是「这个项目是什么」的专用抽屉；没有就说没有。
  if (overview.length > 0) {
    const one = overview[0]
    used.add(idOf(one))
    lines.push(`定位：${profileHead(one.row.content, copyMax)} [${idOf(one)}]`)
  } else {
    lines.push('定位：还没记 overview（这个项目是做什么的、仓库在哪）——画像这里是空白。补一条 project+overview 写清仓库路径与入口文档，别的会话才认得它。')
  }

  // 最近：优先 ops，其次决策；和定位同一条就不重复。
  const current = [ops[0], decisions[0], structure[0]].find((one) => one !== undefined && !used.has(idOf(one)))
  if (current !== undefined) {
    used.add(idOf(current))
    const date = compact ? '' : ` · ${isoDay(timeOf(current))}`
    lines.push(`最近：${lineOf(current, { max: headMax })}${date}`)
  }

  // 已实现：结构 + 决策里最近的几条，去掉定位/最近已用过的。
  // [local-patch 2026-12-15 P291] 只列前几条时把没列的总数说出来，不能把摘要当全量。
  const shippedAll = [...structure, ...decisions]
    .filter((one) => !used.has(idOf(one)))
    .sort((a, b) => timeOf(b) - timeOf(a))
  const shipped = shippedAll.slice(0, shippedLimit)
  if (shipped.length > 0) {
    lines.push('已实现：')
    for (const one of shipped) {
      used.add(idOf(one))
      lines.push(`- ${lineOf(one, { max: headMax })}`)
    }
    if (shippedAll.length > shipped.length) {
      lines.push(`- …还有 ${shippedAll.length - shipped.length} 条没列（共 ${shippedAll.length} 条）`)
    }
  } else {
    lines.push('已实现：还没记 structure / decisions 条目。')
  }

  // 版本线：只从 overview / decisions / ops 里取发布记录，按版本倒序；同一版本只留最近一条。
  // todo 里的「0.38.0 只接了…」是进度，不是发布记录，不能混进版本线。
  const byVersion = new Map()
  for (const one of [...active]) {
    if (!['overview', 'decisions', 'ops'].includes(groupOf(one))) continue
    const versions = releaseVersions(one.row)
    for (const version of versions) {
      const prev = byVersion.get(version)
      if (prev === undefined || timeOf(one) > timeOf(prev)) byVersion.set(version, one)
    }
  }
  const versionAll = [...byVersion.entries()].sort((a, b) => compareVersion(a[0], b[0]))
  const versionLine = versionAll.slice(0, versionLimit)
  if (versionLine.length > 0) {
    lines.push('版本线：')
    for (const [version, one] of versionLine) {
      lines.push(`- ${version} · ${lineOf(one, { max: headMax })}`)
    }
    if (versionAll.length > versionLine.length) {
      lines.push(`- …还有 ${versionAll.length - versionLine.length} 个版本没列（共 ${versionAll.length} 个）`)
    }
  } else {
    lines.push('版本线：还没记到版本号。')
  }

  // 待办：active 的几条；已完结只报数，不占正文。
  if (todos.length > 0) {
    const picks = todos.slice(0, todoLimit)
    const todoMore = todos.length > picks.length ? `；另有 ${todos.length - picks.length} 条 active 待办没列（共 ${todos.length} 条）` : ''
    const tail = doneCount > 0 ? `；已完结 ${doneCount} 条` : ''
    lines.push(`待办：${picks.map((one) => lineOf(one, { withGroup: false, max: headMax })).join('；')}${todoMore}${tail}`)
  } else if (doneCount > 0) {
    lines.push(`待办：没有 active 待办；已完结 ${doneCount} 条。`)
  } else {
    lines.push('待办：没有 active 待办。')
  }

  // 体检：条数按组摊开，最后给最近更新时间。零条组不占字。
  const counts = PROFILE_GROUP_ORDER
    .map((key) => [GROUP_LABEL[key], get(key).length])
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `${label} ${n}`)
  const lastAt = Math.max(0, ...active.map((one) => timeOf(one)))
  const health = compact
    ? `体检：active ${active.length} 条 · 最近 ${isoDay(lastAt)}`
    : `体检：active ${active.length} 条（${counts.join(' / ')}）· 最近 ${isoDay(lastAt)}`
  lines.push(health)

  // 只读声明放在最后；预算不够时先牺牲它，不牺牲四件事。
  if (!compact && lines.join('\n').length + 34 <= cap) {
    lines.push('只读 active 条目；行尾 id 可交给 memory_read 看全文。')
  }

  let text = lines.join('\n')
  if (text.length > cap) {
    const cut = text.slice(0, Math.max(0, cap - 1))
    const at = cut.lastIndexOf('\n')
    text = `${at > 0 ? cut.slice(0, at) : cut}…`
  }
  return text
}
