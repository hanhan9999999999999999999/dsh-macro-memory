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
import { resolveProjectName } from './project-registry.js'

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
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return '—'
  try {
    const d = new Date(n)
    if (Number.isNaN(d.getTime())) return '—'
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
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

// [0.77.0 · P582] 版本号必须属于「这次发布」本身。不再用整行出现过发布动词，
// 就给「版本 / 升级 / 修复」后面的任意语义号发通行证：那条路会把发布计划、
// 依赖升级和受影响的旧版本一起塞进版本线。这里只收主语明确的发布陈述。
const VERSION_AFTER_RELEASE_RE = /(?:正式|稳定|公开|对外|官方)?(?:发布|发版|上线|推出)(?:了|过)?\s*(?:版本\s*)?(?:到|为|至|[:：])?\s*v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/gi
const VERSION_BEFORE_RELEASE_RE = /(?<![0-9A-Za-z.])v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*(?:已|已经)?\s*(?:正式|稳定|公开|对外|官方)?\s*(?:发布|发版|上线|推出|released|release|changelog)(?!\s*(?:计划|安排|草案|草稿|预告|预案|前|准备|待定))/gi
const MILESTONE_RELEASE_RE = /里程碑\s*(?:已|已经)?\s*(?:升级|更新|发布|迭代)\s*(?:到|为|至|[:：])?\s*v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/gi
const RELEASE_LABEL_RE = /版本\s*v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})\s*[:：][^。；;！？!?\n]{0,16}(?:发布记录|发布说明|发布公告|版本说明|更新记录|更新说明|release notes?|changelog)/gi
const VERSION_CONTINUATION_RE = /(?:后续|随后|之后|其后|依次|相继|以及)(?:的)?\s*(?:(?:发布|发版|版本)\s*)?(?:版本\s*)?[:：]\s*v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/gi
const EXTERNAL_BEFORE = /(?:node(?:\.js)?|npm|pnpm|yarn|electron|chromium|chrome|firefox|safari|windows|win(?:10|11)|linux|ubuntu|macos|osx|android|ios|react|vue|angular|svelte|typescript|javascript|python|java|kotlin|swift|docker|sqlite|postgres(?:ql)?|mysql|redis|vite|webpack|esbuild|rollup|babel|openssl|git|vscode|dsh)\s*$/i
const PLANNED_BEFORE = /(?:尚未|还未|暂未|并未|还没|没有|没能|未能|不会|不能|不再|并不|并非|未|禁止|严禁|暂缓|暂不|谢绝|拒绝|否决|不予|无法|取消|撤销|撤回|停止|暂停|终止|推迟|延期|放弃|计划|规划|预计|预定|拟|打算|准备|等待|待|即将|将要|将在|将于|将|不|没|别|勿)[^。；;！？!?\n]{0,18}$/
const NON_SUBJECT_BEFORE = /(?:修复|回滚|撤销|撤回|兼容|影响|针对|误发|废弃|弃用|移除|删除|替换|降级)(?:了|过)?\s*(?:旧版|旧版本|版本)?\s*$/
const UNSHIPPED_AFTER = /^[\s：:·\-—]*[（(]?\s*(?:的)?\s*(?:尚未|还未|暂未|还没|并未|未发布|未上线|未推出|未发版|未正式发布|未经验收|待发布|待发版|待上线|待开发|待定|待评审|待验收|即将|将要|将在|将于|计划|规划|预计|预定|拟|打算|准备|草案|草稿|候选稿|候选|开发中|进行中|测试中|验收中|正在(?:开发|评审|测试|验收|准备|规划)|发布计划|发布安排|发布预案|发布前|发布准备|发布草案|发布草稿|发布候选)/

function versionFrom(m) {
  return `${Number(m[1])}.${Number(m[2])}.${Number(m[3])}`
}

function clauseBefore(text, index) {
  const prefix = text.slice(0, index)
  let cut = -1
  for (const mark of ['。', '；', ';', '，', ',', '！', '？', '!', '?', '\n']) cut = Math.max(cut, prefix.lastIndexOf(mark))
  return prefix.slice(cut + 1)
}

function leadingVersion(text, { title = false } = {}) {
  const cleaned = text.replace(/^[>*_#\s-]+/, '')
  const m = cleaned.match(/^(?:版本\s*)?v?(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![0-9A-Za-z.])/i)
  if (m === null) return null
  const rest = cleaned.slice(m[0].length)
  if (UNSHIPPED_AFTER.test(rest)) return null
  if (title) return versionFrom(m)
  const explicitHeading = /^v\d/i.test(cleaned) && !/^版本/i.test(cleaned)
  return explicitHeading || /^[\s：:·\-—]*(?:(?:正式|稳定|公开)?(?:发布|发版|上线|推出)|里程碑|更新|修复|新增|升级|release|changelog)/i.test(rest) ? versionFrom(m) : null
}

// [0.77.0 · P584] 记录属于 A，不代表句中每个发布动作的主语都是 A。复盘、规划、跨项目
// 笔记会写「B 的 1.2.3 已发布」；按行归属直接收下，就会把别的项目版本接进 A 的版本线。
function projectOwnerKey(value) {
  return String(value ?? '').normalize('NFKC').toLowerCase().replace(/[\s_.@/\\-]+/g, '')
}

function releaseOwnership(row, options = {}) {
  const owners = new Set()
  const ownNames = []
  const known = []
  const addOwn = (name) => {
    const raw = String(name ?? '').normalize('NFKC').trim().toLowerCase()
    const key = projectOwnerKey(raw)
    if (key === '') return
    owners.add(key)
    if (!ownNames.some((one) => one.key === key)) ownNames.push({ raw, key })
  }
  const registry = options?.registry ?? null
  const resolve = (name) => (registry ? resolveProjectName(name, registry) || name : name)
  const addOwnAndCanonical = (name) => {
    addOwn(name)
    if (registry) addOwn(resolve(name))
  }
  const rowNames = String(row?.project ?? '').split(/[,，]/)
  for (const name of rowNames) addOwnAndCanonical(name)
  for (const name of Array.isArray(options?.ownerAliases) ? options.ownerAliases : []) addOwnAndCanonical(name)
  if (registry) {
    const ownTargets = new Set(rowNames.map((name) => projectOwnerKey(resolve(name))).filter(Boolean))
    for (const [key, entry] of Object.entries(registry.aliases ?? {})) {
      for (const name of [key, entry?.from, entry?.canonical]) {
        if (typeof name !== 'string' || name.trim() === '') continue
        if (ownTargets.has(projectOwnerKey(resolve(name)))) addOwn(name)
      }
    }
  }
  for (const name of Array.isArray(options?.knownProjects) ? options.knownProjects : []) {
    const raw = String(name ?? '').normalize('NFKC').trim().toLowerCase()
    const key = projectOwnerKey(raw)
    if (key === '' || owners.has(key) || known.some((one) => one.key === key)) continue
    known.push({ raw, key })
  }
  return { owners, ownNames, known }
}

function tailReleaseActor(lead, { owners, ownNames, known }) {
  const tail = String(lead ?? '').replace(/[\s`"'“”‘’]+$/, '').replace(/的$/, '').trimEnd()
  const token = tail.match(/([A-Za-z0-9@][A-Za-z0-9_.@/-]*)$/)?.[1] ?? ''
  const key = projectOwnerKey(token)
  if (key !== '' && owners.has(key)) return 'owner'
  if (key !== '' && known.some((one) => one.key === key)) return 'foreign'
  if (/[_.@/-]/.test(token)) return 'foreign'
  const lower = tail.toLowerCase()
  const names = [...known.map((one) => ({ ...one, actor: 'foreign' })), ...ownNames.map((one) => ({ ...one, actor: 'owner' }))]
    .sort((a, b) => b.raw.length - a.raw.length)
  for (const one of names) {
    if (one.raw === '' || !lower.endsWith(one.raw)) continue
    const before = tail.slice(0, tail.length - one.raw.length)
    if (/^[a-z0-9]/.test(one.raw) && /[a-z0-9_@/-]$/.test(before.toLowerCase())) continue
    return one.actor
  }
  return null
}

function leadingReleaseActor(clause, { owners, ownNames, known }) {
  const text = String(clause ?? '').normalize('NFKC').trim()
    .replace(/^(?:[\s>*_#-]+|(?:另外|此外|同时|随后|然后|后来|之后|接着|最终|又|也|还|再|并且|并|且|但|不过|而|据悉|公告|消息|官方|已经|已)\s*)+/u, '')
  if (text === '') return null
  if (/^(?:(?:本项目|本插件|本鲸|本系统|我们|我方|咱们|当前项目|自己|自身)|(?:this project|this plugin|our team|we)(?![a-z]))/i.test(text)) return 'owner'
  const lower = text.toLowerCase()
  const names = [...known.map((one) => ({ ...one, actor: 'foreign' })), ...ownNames.map((one) => ({ ...one, actor: 'owner' }))]
    .sort((a, b) => b.raw.length - a.raw.length)
  for (const one of names) {
    if (one.raw === '' || !lower.startsWith(one.raw)) continue
    const after = lower.slice(one.raw.length)
    if (/^[a-z0-9]/.test(one.raw) && /^[a-z0-9_@/.-]/.test(after)) continue
    return one.actor
  }
  const leadToken = text.match(/^([A-Za-z0-9@][A-Za-z0-9_.@/-]*)/)?.[1] ?? ''
  if (/[_.@/-]/.test(leadToken) && !owners.has(projectOwnerKey(leadToken))) return 'foreign'
  return null
}

// 主语后的时间、地点和方式修饰语不改变动作归属；逗号并列后省略的主语继承前句。
// 先看紧邻发布动作的尾词，再看同句各分句的主语；把别家放进「修复了 B 的兼容性」这类宾语位置不当成主语。
function foreignReleaseSubject(text, index, ownership) {
  const prefix = String(text ?? '').slice(0, index)
  const direct = tailReleaseActor(clauseBefore(prefix, prefix.length), ownership)
  if (direct !== null) return direct === 'foreign'
  let cut = -1
  for (const mark of ['。', '！', '？', '!', '?', '\n']) cut = Math.max(cut, prefix.lastIndexOf(mark))
  let actor = null
  for (const clause of prefix.slice(cut + 1).split(/[，,：:；;]/)) {
    const found = leadingReleaseActor(clause, ownership)
    if (found !== null) actor = found
  }
  return actor === 'foreign'
}

function addReleaseVersions(text, found, { title = false, ownership = { owners: new Set(), known: [] } } = {}) {
  const leading = leadingVersion(text, { title })
  if (leading !== null) found.add(leading)
  let m
  let foreignSeen = false
  VERSION_AFTER_RELEASE_RE.lastIndex = 0
  while ((m = VERSION_AFTER_RELEASE_RE.exec(text)) !== null) {
    const lead = clauseBefore(text, m.index)
    if (foreignReleaseSubject(text, m.index, ownership)) { foreignSeen = true; continue }
    if (PLANNED_BEFORE.test(lead) || EXTERNAL_BEFORE.test(lead)) continue
    if (UNSHIPPED_AFTER.test(text.slice(m.index + m[0].length))) continue
    found.add(versionFrom(m))
  }
  VERSION_BEFORE_RELEASE_RE.lastIndex = 0
  while ((m = VERSION_BEFORE_RELEASE_RE.exec(text)) !== null) {
    const lead = clauseBefore(text, m.index)
    if (foreignReleaseSubject(text, m.index, ownership)) { foreignSeen = true; continue }
    if (EXTERNAL_BEFORE.test(lead) || NON_SUBJECT_BEFORE.test(lead)) continue
    found.add(versionFrom(m))
  }
  MILESTONE_RELEASE_RE.lastIndex = 0
  while ((m = MILESTONE_RELEASE_RE.exec(text)) !== null) {
    const lead = clauseBefore(text, m.index)
    if (foreignReleaseSubject(text, m.index, ownership)) { foreignSeen = true; continue }
    if (PLANNED_BEFORE.test(lead) || EXTERNAL_BEFORE.test(lead)) continue
    if (UNSHIPPED_AFTER.test(text.slice(m.index + m[0].length))) continue
    found.add(versionFrom(m))
  }
  RELEASE_LABEL_RE.lastIndex = 0
  while ((m = RELEASE_LABEL_RE.exec(text)) !== null) {
    if (foreignReleaseSubject(text, m.index, ownership)) { foreignSeen = true; continue }
    if (/(?:草稿|草案|计划|待定|尚未|未发布|拟|预计)/.test(m[0])) continue
    found.add(versionFrom(m))
  }
  if (found.size === 0 || foreignSeen) return
  VERSION_CONTINUATION_RE.lastIndex = 0
  while ((m = VERSION_CONTINUATION_RE.exec(text)) !== null) {
    if (UNSHIPPED_AFTER.test(text.slice(m.index + m[0].length)) || foreignReleaseSubject(text, m.index, ownership)) continue
    found.add(versionFrom(m))
  }
}

/**
 * 只认绑定到发布动作的版本号。项目运维条目也会写依赖核验（如「Node.js 版本 22.11.0」），
 * 它们不是本项目的里程碑；顺带提到的依赖版本或受影响旧版本也不能混进真实发布记录的版本线。
 * 宁可不把含混的句子算作发布，也不凭一个语义号把尚未交付的计划排到正式版前面。
 */
export function releaseVersions(row, options = {}) {
  const found = new Set()
  const ownership = releaseOwnership(row, options)
  addReleaseVersions(flatText(row?.title), found, { title: true, ownership })
  addReleaseVersions(flatText(row?.content), found, { ownership })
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
export function buildProjectProfile({ project, groups, maxChars = PROFILE_MAX_CHARS, anchor = '', registry = null, knownProjects = [] }) {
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
    const versions = releaseVersions(one.row, { registry, knownProjects })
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
    // [local-patch 2026-12-20 P684] 预算按 UTF-16 码元算，但收口退一位，别把完整 emoji 切出孤立代理。
    let end = Math.max(0, cap - 1)
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
    const cut = text.slice(0, end)
    const at = cut.lastIndexOf('\n')
    text = `${at > 0 ? cut.slice(0, at) : cut}…`
  }
  return text
}
