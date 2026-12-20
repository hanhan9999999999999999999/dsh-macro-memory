/**
 * 项目名别名注册表与批量修复（0.61.0）。
 *
 * 为什么放在这里：项目名是 meow 表里的自由文本，同一件事被写成
 * `dsh-live2d` / `DSH Live2D` / `live2d` 时，检索、画像、星图各认一套。
 * 只在提示里说「名字像」不够——下一次写入还会继续造新别名。这个模块做三件事：
 *
 *   1. **可证明的安全归一**：大小写、分隔符、开头的 `dsh-`、结尾的 `plugin/插件`、
 *      `macro/memory` 的中英写法，归一后同名才归并；不做语义猜测。
 *   2. **显式别名**：`memory_admin(action="projects", aliases=[...])` 才把
 *      `宏记忆` 和 `dsh-macro-memory` 这类语义近名并到一起；注册表落在
 *      `<工作区>/.dsh-meow/project-aliases.json`，按工作区隔离，不污染别的库。
 *   3. **先计划后写**：`projectRepairPlan` 只读；`applyProjectRepair` 才改库。
 *      只改 `project` 字段，不动正文，也不动 `updated_at`——改名不是一次内容更新。
 */
import fs from 'node:fs'
import path from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { shapeOf } from './shared.js'
import { PROJECT_INDEX_LEVELS, splitProjectNames } from './projects.js'
import { hiddenHit } from './visibility.js'
import { assertDirectoryChain } from './reclaim.js'
import { liveStoragePath } from './snapshot.js'

export const PROJECT_REGISTRY_FILE = 'project-aliases.json'
export const PROJECT_REGISTRY_VERSION = 1
export const PROJECT_ALIAS_MAX = 500

const SEPARATOR_RE = /[\s\-_./\\]+/g

/**
 * 只用于「判定同一项目」的键。与 `projects.js:canonicalProjectName` 的区分：
 * 那个函数只用于找候选（保留中文/英文差异），这个函数更严格——归一后同名才允许自动归并。
 *
 * 规则顺序很重要：先去掉开头的 `dsh`，再换 `macro/memory/plugin`，最后去分隔符和
 * 结尾的「插件」。这样 `dsh-macro-memory`、`宏记忆插件` 都落到 `宏记忆`。
 */
export function projectVariantKey(raw) {
  let s = String(raw ?? '').normalize('NFKC').toLowerCase().trim()
  if (s === '') return ''
  s = s.replace(/^dsh(?=[\s\-_./\\]|$)/, '')
  s = s.split('macro').join('宏')
  s = s.split('memory').join('记忆')
  s = s.split('plugin').join('插件')
  s = s.replace(SEPARATOR_RE, '')
  s = s.replace(/[^\p{L}\p{N}]+/gu, '')
  s = s.replace(/插件$/u, '')
  return s
}

export function isGlobalProjectName(raw) {
  const s = String(raw ?? '').trim()
  if (s === '') return false
  return Meow.isGlobalProject(s)
}

/**
 * 路径形项目名只取末段，绝不把整条路径当项目身份。
 * 只认绝对路径（盘符、UNC、POSIX 根）；相对目录不猜，免得把普通名字误判。
 */
export function projectPathBareName(raw) {
  const s = String(raw ?? '').trim()
  if (s === '') return ''
  if (!/^(?:[A-Za-z]:[\\/]|\\\\|\/)/.test(s)) return ''
  const parts = s.split(/[\\/]+/).filter((one) => one !== '')
  const base = parts[parts.length - 1] ?? ''
  if (base === '' || /^[A-Za-z]:$/.test(base)) return ''
  return base
}

/** 注册表文件路径；拿不到工作区时回空串。 */
export function projectRegistryPath({ workspace = '', dir = '.dsh-meow' } = {}) {
  if (typeof workspace !== 'string' || workspace === '') return ''
  return path.join(workspace, dir, PROJECT_REGISTRY_FILE)
}

function blankRegistry() {
  return { version: PROJECT_REGISTRY_VERSION, updatedAt: 0, aliases: {} }
}

function registryLinkError(workspace, dir, file) {
  try {
    assertDirectoryChain(file, { workspace, label: '项目别名表', code: 'MACRO_REGISTRY_LINKED' })
    return ''
  } catch (err) {
    return String(err?.message ?? err)
  }
}

/**
 * 读注册表。坏文件不抛：返回 `invalid:true` 和原因，调用方据此降级为「没有别名」，
 * 绝不因为一个旁表坏了就让记忆写入失败。
 */
export function readProjectRegistry({ workspace = '', dir = '.dsh-meow' } = {}) {
  const file = projectRegistryPath({ workspace, dir })
  const empty = { ...blankRegistry(), path: file, invalid: false, error: '' }
  if (file === '') return { ...empty, invalid: true, error: '没有工作区' }
  const linked = registryLinkError(workspace, dir, file)
  if (linked !== '') return { ...empty, invalid: true, error: linked }
  let text
  try {
    if (!fs.existsSync(file)) return empty
    text = fs.readFileSync(file, 'utf8')
  } catch (err) {
    return { ...empty, invalid: true, error: String(err?.message ?? err) }
  }
  let raw
  try {
    raw = JSON.parse(text)
  } catch (err) {
    return { ...empty, invalid: true, error: `JSON 读不出来：${String(err?.message ?? err)}` }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...empty, invalid: true, error: '顶层不是对象' }
  }
  const aliases = {}
  const source = raw.aliases !== null && typeof raw.aliases === 'object' && !Array.isArray(raw.aliases) ? raw.aliases : {}
  let n = 0
  for (const [key, entry] of Object.entries(source)) {
    if (n >= PROJECT_ALIAS_MAX) break
    if (entry === null || typeof entry !== 'object') continue
    const canonical = String(entry.canonical ?? '').trim()
    if (canonical === '') continue
    const normalized = projectVariantKey(key)
    // 允许 key 与 canonical 同键：`宏记忆插件` 和 `宏记忆` 的变体键都是 `宏记忆`，
    // 这条别名正是把前者的显示名拉到后者；对精确的 `宏记忆` 它只是恒等映射。
    if (normalized === '') continue
    aliases[normalized] = {
      canonical,
      from: String(entry.from ?? key).trim() || key,
      source: entry.source === 'manual' ? 'manual' : 'auto',
      updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : 0,
      by: String(entry.by ?? '').trim(),
    }
    n += 1
  }
  return {
    version: PROJECT_REGISTRY_VERSION,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0,
    aliases,
    path: file,
    invalid: false,
    error: '',
  }
}

function atomicWrite(file, text) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true })
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
  try {
    fs.writeFileSync(tmp, text, 'utf8')
    try {
      fs.renameSync(tmp, file)
    } catch {
      // Windows 上 rename 覆盖已存在的文件会 EPERM；退回复制再删临时件。
      fs.copyFileSync(tmp, file)
    }
  } finally {
    try { fs.rmSync(tmp, { force: true }) } catch {}
  }
}

/** 写注册表；`aliases` 会被重新归一，脏条目直接丢掉，不抛。 */
export function writeProjectRegistry({ workspace = '', dir = '.dsh-meow' } = {}, registry) {
  const file = projectRegistryPath({ workspace, dir })
  if (file === '') return { ok: false, path: '', error: '没有工作区' }
  const linked = registryLinkError(workspace, dir, file)
  if (linked !== '') return { ok: false, path: file, error: linked }
  const aliases = {}
  for (const [key, entry] of Object.entries(registry?.aliases ?? {})) {
    if (entry === null || typeof entry !== 'object') continue
    const canonical = String(entry.canonical ?? '').trim()
    const normalized = projectVariantKey(key)
    if (canonical === '' || normalized === '') continue
    aliases[normalized] = {
      canonical,
      from: String(entry.from ?? key).trim() || key,
      source: entry.source === 'manual' ? 'manual' : 'auto',
      updatedAt: Number.isFinite(Number(entry.updatedAt)) ? Number(entry.updatedAt) : Date.now(),
      by: String(entry.by ?? '').trim(),
    }
  }
  const count = Object.keys(aliases).length
  if (count > PROJECT_ALIAS_MAX) {
    return { ok: false, path: file, error: `项目别名表上限 ${PROJECT_ALIAS_MAX} 条，这次有 ${count} 条；整批未写入，原别名文件与记忆行都没动。先清理不用的别名再重试。` }
  }
  const payload = {
    version: PROJECT_REGISTRY_VERSION,
    updatedAt: Date.now(),
    aliases,
  }
  try {
    atomicWrite(file, `${JSON.stringify(payload, null, 2)}\n`)
    return { ok: true, path: file, error: '' }
  } catch (err) {
    return { ok: false, path: file, error: String(err?.message ?? err) }
  }
}

/** 沿注册表解析一个名字；最多 8 跳，环就停。 */
export function resolveProjectName(raw, registry) {
  let name = String(raw ?? '').trim()
  if (name === '' || isGlobalProjectName(name)) return name
  const seen = new Set()
  for (let i = 0; i < 8; i += 1) {
    const key = projectVariantKey(name)
    const next = key === '' ? '' : String(registry?.aliases?.[key]?.canonical ?? '').trim()
    if (next === '' || next === name) break
    if (seen.has(key)) break
    seen.add(key)
    name = next
  }
  return name
}

/**
 * [P575] 把显式 project 过滤展开成库内同一项目的实际写法。
 * 存量里可能同时有旧别名、安全变体和归一新名；只按字面筛会漏掉同一项目的其它写法。
 * 展开只用于查询内部，回执仍显示调用者给的名字；未知且无等价写法的项目保持原样。
 */
export function expandProjectFilter(raw, { workspace = '', dir = '.dsh-meow', index = null, registry = null } = {}) {
  const requested = splitProjectNames(raw)
  if (requested.length === 0) return ''
  const reg = registry ?? readProjectRegistry({ workspace, dir })
  const known = Array.isArray(index) ? index : []
  const resolve = (name) => resolveProjectName(name, reg)
  const out = []
  const add = (value) => {
    const name = String(value ?? '').trim()
    if (name !== '' && !out.includes(name)) out.push(name)
  }
  for (const name of requested) {
    add(name)
    if (isGlobalProjectName(name)) continue
    const canonical = resolve(name)
    add(canonical)
    const key = projectVariantKey(resolve(canonical))
    if (key === '') continue
    for (const entry of known) {
      const candidate = String(entry?.name ?? '').trim()
      if (candidate !== '' && !isGlobalProjectName(candidate) && projectVariantKey(resolve(candidate)) === key) add(candidate)
    }
    for (const entry of Object.values(reg?.aliases ?? {})) {
      if (entry === null || typeof entry !== 'object') continue
      for (const candidate of [entry.from, entry.canonical]) {
        const name = String(candidate ?? '').trim()
        if (name !== '' && projectVariantKey(name) !== '' && projectVariantKey(resolve(name)) === key) add(name)
      }
    }
  }
  return out.join(',')
}

/** 显示用名字的稳定分：越像仓库里常用的写法越高；同分再看条数。 */
function styleScore(name) {
  let score = 0
  if (name === name.toLowerCase()) score += 30
  if (!/\s/.test(name)) score += 20
  if (/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) score += 15
  if (/^dsh-/.test(name)) score += 10
  if (/^[\p{Script=Han}]+$/u.test(name)) score += 8
  score -= name.length * 0.1
  return score
}

function betterCanonical(a, b) {
  const sa = styleScore(a.name) + Math.min(20, Number(a.count) || 0) * 0.2
  const sb = styleScore(b.name) + Math.min(20, Number(b.count) || 0) * 0.2
  if (sa !== sb) return sa > sb ? a : b
  if (a.name.length !== b.name.length) return a.name.length < b.name.length ? a : b
  return a.name.localeCompare(b.name, 'zh-CN') <= 0 ? a : b
}

/**
 * 把索引按「可证明的同一项目」分组。索引项来自 `projectIndex`；调用方也可以传
 * `rowsStats` 把 archived 行一并纳入修复面（索引本身不含 archived）。
 */
export function projectGroups(index, registry) {
  const map = new Map()
  for (const entry of Array.isArray(index) ? index : []) {
    const name = String(entry?.name ?? '').trim()
    if (name === '' || isGlobalProjectName(name)) continue
    const key = projectVariantKey(name)
    if (key === '') continue
    let group = map.get(key)
    if (group === undefined) {
      group = { key, names: [], entries: [], count: 0, active: 0, lastAt: 0 }
      map.set(key, group)
    }
    if (!group.names.includes(name)) group.names.push(name)
    group.entries.push(entry)
    group.count += Number(entry.count) || 0
    group.active += Number(entry.active) || 0
    group.lastAt = Math.max(group.lastAt, Number(entry.lastAt) || 0)
  }
  const out = []
  for (const group of map.values()) {
    const alias = registry?.aliases?.[group.key]
    let canonical = ''
    if (alias !== undefined && String(alias.canonical ?? '').trim() !== '') {
      canonical = resolveProjectName(String(alias.canonical).trim(), registry)
    }
    if (canonical === '') {
      const stats = group.names.map((name) => {
        const entry = group.entries.find((one) => one.name === name) ?? { name, count: 0 }
        return { name, count: Number(entry.count) || 0 }
      })
      canonical = stats.reduce((best, one) => (best === null ? one : betterCanonical(best, one)), null)?.name ?? group.names[0]
    }
    out.push({
      key: group.key,
      canonical,
      names: group.names.slice().sort((a, b) => a.localeCompare(b, 'zh-CN')),
      count: group.count,
      active: group.active,
      lastAt: group.lastAt,
      source: alias === undefined ? 'safe' : alias.source === 'manual' ? 'manual' : 'auto',
    })
  }
  return out.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key))
}

/** 从行里攒一份和 projectIndex 同形的统计，包含 archived。 */
function statsOfRows(rows) {
  const map = new Map()
  for (const row of rows) {
    const names = [...new Set(splitProjectNames(row?.project))]
    for (const name of names) {
      if (isGlobalProjectName(name)) continue
      let entry = map.get(name)
      if (entry === undefined) {
        entry = { name, count: 0, active: 0, stale: 0, other: 0, levels: [], lastAt: 0, sample: null }
        map.set(name, entry)
      }
      entry.count += 1
      const status = String(row?.status ?? 'active')
      if (status === 'active') entry.active += 1
      else if (status === 'stale') entry.stale += 1
      else entry.other += 1
      entry.lastAt = Math.max(entry.lastAt, Number(row?.updated_at) || 0)
    }
  }
  return [...map.values()]
}

function rowCountsByGroup(rows) {
  const counts = new Map()
  for (const row of rows) {
    const keys = new Set(
      splitProjectNames(row?.project)
        .filter((name) => !isGlobalProjectName(name))
        .map((name) => projectVariantKey(name))
        .filter((key) => key !== ''),
    )
    for (const key of keys) {
      let one = counts.get(key)
      if (one === undefined) {
        one = { count: 0, active: 0, lastAt: 0 }
        counts.set(key, one)
      }
      one.count += 1
      if (String(row?.status ?? 'active') === 'active') one.active += 1
      one.lastAt = Math.max(one.lastAt, Number(row?.updated_at) || 0)
    }
  }
  return counts
}

function normalizeAliasInput(aliases) {
  // [local-patch 2026-12-13 P109] 以前这里全是裸 `continue`：`{from:"甲项目"}` 少了 to、
  // 只有半个字符串、把「全局」当项目名——都被悄悄丢掉，回执照旧念「没有可证明的变体」，
  // 读起来像「你给的名字本来就对」，真实是「你给的那几条没被看」。
  const out = []
  const notes = []
  const given = Array.isArray(aliases) ? aliases : []
  if (aliases !== undefined && aliases !== null && !Array.isArray(aliases)) {
    return { list: out, notes: ['aliases 要一个数组（[{from:"旧名",to:"目标名"}]），这次给的形状不对，一条都没看。'] }
  }
  given.forEach((one, i) => {
    const at = `aliases[${i}]`
    if (one === null || one === undefined) {
      notes.push(`${at} 是空的，跳过。`)
      return
    }
    if (typeof one !== 'string') {
      // [local-patch 2026-12-14 P178] 数字/布尔以前被 String() 成「1」「true」写进别名表——
      // 那是形状不对，不是「旧名就叫 1」，得说清并跳过，别往库里落一条谁也念不出来的别名。
      if (one.from !== undefined && one.from !== null && typeof one.from !== 'string') {
        notes.push(`${at} 的 from 要给成字符串，你给的是 ${shapeOf(one.from)}——这条没动（不会把 ${shapeOf(one.from)} 当成项目名写进别名表）。`)
        return
      }
      if (one.to !== undefined && one.to !== null && typeof one.to !== 'string') {
        notes.push(`${at} 的 to 要给成字符串，你给的是 ${shapeOf(one.to)}——这条没动（不会把 ${shapeOf(one.to)} 当成目标名写进去）。`)
        return
      }
    }
    const from = typeof one === 'string' ? one : one.from
    const to = typeof one === 'string' ? '' : one.to
    const source = String(from ?? '').trim()
    const canonical = String(to ?? '').trim()
    if (source === '') {
      notes.push(`${at} 没有 from（旧名），这条没动。`)
      return
    }
    if (canonical === '') {
      notes.push(`${at} 是「${source}」，但没给 to（要改成哪个名字），这条没动——只写 from 等于没说改成什么。`)
      return
    }
    if (isGlobalProjectName(source) || isGlobalProjectName(canonical)) {
      notes.push(`${at} 里出现了「全局」：它不是项目名，别名表不收，这条没动。`)
      return
    }
    const key = projectVariantKey(source)
    // 同上：同键别名有意义（`宏记忆插件`→`宏记忆`），恒等映射无害。
    if (key === '') {
      notes.push(`${at} 的 from「${source}」归一之后是空串（全是分隔符或标记），这条没动。`)
      return
    }
    const prior = out.find((one) => one.key === key)
    if (prior !== undefined) {
      // [local-patch 2026-12-13 P147] 同一个旧名给了两个目标时，以前后一条静默盖掉前一条：
      // 计划里只剩「→ 丙项目」，读者看不出「乙项目」被丢了。
      if (prior.canonical === canonical) {
        notes.push(`${at} 和前面那条一样（「${source}」→「${canonical}」），合并成一条。`)
        return
      }
      notes.push(`${at} 的 from「${source}」前面已经给过一个目标「${prior.canonical}」，这里又是「${canonical}」——一次只能定一个目标，这次按最后这条「${canonical}」算，前面那条被盖住了。`)
      prior.canonical = canonical
      prior.from = source
      return
    }
    out.push({ key, canonical, from: source })
  })
  return { list: out, notes }
}

function mergeAliases(registry, aliases, self = '') {
  // [local-patch 2026-12-13 P146] 别名表是工作区级的：谁写的要留一笔。以前只记
  // `source: 'manual'`，别人写的别名后来改到你的行上，回执看不出这是谁的主意。
  const next = {
    version: PROJECT_REGISTRY_VERSION,
    updatedAt: registry?.updatedAt ?? 0,
    aliases: { ...(registry?.aliases ?? {}) },
  }
  let changed = false
  for (const one of aliases) {
    const prior = next.aliases[one.key]
    if (prior?.canonical === one.canonical) continue
    const who = String(self ?? '').trim()
    next.aliases[one.key] = {
      canonical: one.canonical,
      from: one.from,
      source: 'manual',
      updatedAt: Date.now(),
      ...(who === '' ? {} : { by: who }),
    }
    changed = true
  }
  return { registry: next, changed }
}

/**
 * 只读修复计划。
 *
 * @returns {{
 *   workspace:string, dir:string, dbPath:string, registryPath:string,
 *   registry:object, groups:Array, changes:Array, rows:Array, near:Array, pathNames:Array,
 *   aliasesDirty:boolean, invalid:boolean, registryError:string, dbError:string, rowCount:number
 * }}
 */
export function projectRepairPlan({ workspace = '', dir = '.dsh-meow', aliases = [], hidden = null, self = '' } = {}) {
  const dbPath = workspace === '' ? '' : Meow.memoryDbPath(workspace, dir)
  const registryPath = projectRegistryPath({ workspace, dir })
  const selfId = String(self ?? '').trim()
  const aliasInput = normalizeAliasInput(aliases)
  // 早退分支也要带这份说法，所以先声明、等读到库再填。
  let aliasUnknownTargets = []
  let aliasInvisibleFrom = []
  const base = {
    workspace,
    dir,
    self: selfId,
    dbPath,
    registryPath,
    registry: blankRegistry(),
    groups: [],
    changes: [],
    rows: [],
    near: [],
    pathNames: [],
    aliasesDirty: false,
    aliasNotes: aliasInput.notes,
    aliasUnknownTargets: [],
    aliasInvisibleFrom: [],
    invalid: false,
    registryError: '',
    dbError: '',
    rowCount: 0,
  }
  if (workspace === '') return { ...base, invalid: true, registryError: '没有工作区' }
  const storage = liveStoragePath(workspace, dir, Meow)
  if (storage.error) return { ...base, invalid: true, registryError: storage.error }
  if (!fs.existsSync(dbPath)) return base

  const read = readProjectRegistry({ workspace, dir })
  const merged = mergeAliases(read, aliasInput.list, selfId)
  let db
  try {
    db = Meow.getDb(workspace, dir)
  } catch (err) {
    return {
      ...base,
      registry: merged.registry,
      aliasesDirty: merged.changed,
      aliasUnknownTargets,
      invalid: read.invalid,
      registryError: read.error,
      dbError: String(err?.message ?? err),
    }
  }

  const allRows = []
  const unreadable = []
  for (const level of PROJECT_INDEX_LEVELS) {
    let rows = []
    try {
      rows = db.list(level, {}) ?? []
    } catch (err) {
      unreadable.push(`${level}: ${String(err?.message ?? err)}`)
      continue
    }
    for (const row of rows) {
      if (row?.id === undefined) continue
      // [local-patch 2026-12-13 P45] 隐藏账里可能是 8 位短 id：按前缀认；否则批量改名会改到别人的 private。
      if (hiddenHit(hidden, row.id)) continue
      allRows.push({ ...row, level })
    }
  }
  // 库能打开、但有一层读不出来时不能按剩下的层继续修：那时“没有变体”只是没看见。
  if (unreadable.length > 0) {
    return {
      ...base,
      registry: merged.registry,
      aliasesDirty: merged.changed,
      // 有一层读不出时不能算「目标不存在」：那只是没看见。
      aliasUnknownTargets: [],
      invalid: read.invalid,
      registryError: read.error,
      dbError: `读 ${unreadable.join('；')} 时失败`,
    }
  }

  const groups = projectGroups(statsOfRows(allRows), merged.registry)
  // [local-patch 2026-12-20 P723] 组内拼写先按原始名字累加再分组，同一行的两个拼写会被加两次；行数单独按组去重。
  const rowCounts = rowCountsByGroup(allRows)
  for (const group of groups) {
    const counts = rowCounts.get(group.key)
    if (counts === undefined) continue
    group.count = counts.count
    group.active = counts.active
    group.lastAt = Math.max(group.lastAt, counts.lastAt)
  }
  const knownNames = new Set(groups.map((one) => one.key))
  aliasUnknownTargets = []
  for (const one of aliasInput.list) {
    const key = projectVariantKey(one.canonical)
    if (key === '' || knownNames.has(key)) continue
    if (!aliasUnknownTargets.includes(one.canonical)) aliasUnknownTargets.push(one.canonical)
  }
  const groupByKey = new Map(groups.map((one) => [one.key, one]))
  const aliasByKey = new Map(
    Object.entries(merged.registry.aliases ?? {}).map(([key, one]) => {
      const target = String(one?.canonical ?? '').trim()
      return [key, target === '' ? '' : resolveProjectName(target, merged.registry)]
    }),
  )
  // [local-patch 2026-12-13 P146] 谁写的别名，以及「旧名在你可见范围里根本没有行」：
  // 别名表是工作区级的，这类别名写进去之后会落到别人（或你以后）才看得见的行上。
  const aliasByOf = new Map(
    Object.entries(merged.registry.aliases ?? {}).map(([key, one]) => [key, String(one?.by ?? '').trim()]),
  )
  aliasInvisibleFrom = []
  for (const one of aliasInput.list) {
    if (groupByKey.has(one.key)) continue
    if (!aliasInvisibleFrom.some((x) => x.from === one.from && x.canonical === one.canonical)) {
      aliasInvisibleFrom.push({ from: one.from, canonical: one.canonical })
    }
  }
  const changes = new Map()
  const rows = []
  for (const row of allRows) {
    const names = splitProjectNames(row.project)
    if (names.length === 0) continue
    const targets = []
    let touched = false
    for (const name of names) {
      if (isGlobalProjectName(name)) {
        targets.push(name)
        continue
      }
      const key = projectVariantKey(name)
      const group = groupByKey.get(key)
      const target = String(aliasByKey.get(key) ?? group?.canonical ?? name).trim()
      if (target !== name) {
        touched = true
        const prior = changes.get(key) ?? { key, from: [], to: target, rows: 0, rowIds: new Set(), by: '' }
        if (!prior.from.includes(name)) prior.from.push(name)
        // 只有「这条改名真是别名表决定的」才记作者：组内归一（大小写/空格）没有作者。
        if (prior.by === '' && aliasByKey.has(key)) prior.by = aliasByOf.get(key) ?? ''
        prior.rowIds.add(`${row.level}:${row.id}`)
        changes.set(key, prior)
      }
      targets.push(target)
    }
    const after = [...new Set(targets)].join(', ')
    if (touched && after !== names.join(', ')) {
      rows.push({ level: row.level, id: row.id, before: names.join(', '), after })
    }
  }

  // 近名候选：只看着像，不自动并。每个组都试着找边，同一个目标可以被多个变体指向；
  // 每条无向边只列一次。旧逻辑用 seen 让一个组只配一次，后面的同源变体全被吞掉。
  const paired = new Set()
  const near = []
  for (const one of groups) {
    for (const other of groups) {
      if (other.key === one.key) continue
      const pairKey =
        one.key < other.key ? `${one.key}\u0000${other.key}` : `${other.key}\u0000${one.key}`
      if (paired.has(pairKey)) continue
      if (one.canonical === other.canonical) continue
      let best = null
      for (const a of one.names) {
        if (projectPathBareName(a) !== '') continue
        for (const b of other.names) {
          if (projectPathBareName(b) !== '') continue
          const score = nearScore(a, b)
          if (score === 0) continue
          if (best === null || score > best.score) best = { score, a, b }
        }
      }
      if (best === null) continue
      const target = Number(one.count) >= Number(other.count) ? one.canonical : other.canonical
      const source = target === one.canonical ? other.canonical : one.canonical
      // aCount/bCount 是 from/to 各自的条数，不是两个组的比较顺序；审计文案按名字念。
      const fromCount = target === one.canonical ? other.count : one.count
      const toCount = target === one.canonical ? one.count : other.count
      near.push({
        from: source,
        to: target,
        score: best.score,
        aCount: Number(fromCount) || 0,
        bCount: Number(toCount) || 0,
      })
      paired.add(pairKey)
      break
    }
  }
  near.sort((a, b) => b.score - a.score || b.aCount + b.bCount - (a.aCount + a.bCount))

  // 路径形项目名单独列：它是「不像项目名」的写法，不能混进语义近名里当普通候选。
  const pathNames = []
  for (const one of groups) {
    for (const name of one.names) {
      const bare = projectPathBareName(name)
      if (bare === '') continue
      const targetGroup = groups.find((other) => other.key !== one.key && other.names.includes(bare))
      pathNames.push({
        from: name,
        to: String(targetGroup?.canonical ?? bare).trim(),
        count: Number(one.count) || 0,
        targetCount: Number(targetGroup?.count) || 0,
      })
    }
  }

  return {
    ...base,
    registry: merged.registry,
    groups: groups.filter((one) => one.names.length > 1 || one.canonical !== one.names[0]),
    changes: [...changes.values()]
      .map(({ rowIds, ...one }) => ({ ...one, rows: rowIds.size }))
      .sort((a, b) => b.rows - a.rows || a.key.localeCompare(b.key)),
    rows,
    // [local-patch 2026-12-15 P269] 计划层不提前截近名：先切 12 组会让审计总数和余量都报小，
    // 留给调用方的 limit 统一收口。
    near,
    pathNames,
    aliasesDirty: merged.changed,
    // [local-patch 2026-12-13 P109] 目标名库里一条都没有时点出来：rename 真会落盘，拼错要再改一次。
    aliasUnknownTargets,
    // [local-patch 2026-12-13 P146] 旧名在你可见范围里没有行：别名是工作区级的，写进去会影响别人。
    aliasInvisibleFrom,
    invalid: read.invalid,
    registryError: read.error,
    rowCount: allRows.length,
  }
}

const STOP_TOKENS = new Set(['dsh', 'plugin', 'app', 'project', '项目', '插件'])

function tokensOf(name) {
  const out = String(name ?? '')
    .replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, '$1 $2')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .map((one) => one.trim())
    .filter((one) => one !== '' && !STOP_TOKENS.has(one))
  return new Set(out)
}

function tokenSimilarity(a, b) {
  const sa = tokensOf(a)
  const sb = tokensOf(b)
  if (sa.size === 0 || sb.size === 0) return 0
  let shared = 0
  for (const one of sa) if (sb.has(one)) shared += 1
  return shared / (sa.size + sb.size - shared)
}

/** 两个项目名的近名分；0 表示不够格。与旧逻辑同一套阈值，只抽出来给多名字组复用。 */
function nearScore(a, b) {
  const ka = projectVariantKey(a)
  const kb = projectVariantKey(b)
  if (ka === '' || kb === '' || ka === kb) return 0
  const shorter = ka.length <= kb.length ? ka : kb
  const longer = ka.length <= kb.length ? kb : ka
  const prefix = shorter.length >= 3 && longer.startsWith(shorter)
  const jaccard = tokenSimilarity(a, b)
  // 中文名常没有分隔符，token Jaccard 会把「管线」和「图像管线」算成 0。
  // 这里只做一个 2 字以上的包含候选，仍然只提示、不自动并。
  const cjkContained =
    shorter.length >= 2 &&
    /[\p{Script=Han}]/u.test(shorter) &&
    /[\p{Script=Han}]/u.test(longer) &&
    longer.includes(shorter)
  if (!prefix && !cjkContained && jaccard < 0.7) return 0
  return prefix ? 80 : cjkContained ? 60 : 70
}

/**
 * 执行计划。只改 `project` 列：
 *  - 先打开库（打不开就一条不改，别名表也不动）；
 *  - 再写别名注册表（失败就一条行都不改）；
 *  - 再在事务里逐行 UPDATE，保留 `updated_at` 与正文；
 *  - 手动让 list 缓存失效（自己的写不会改变 `PRAGMA data_version`）。
 */
export function applyProjectRepair(plan, { db = null } = {}) {
  if (plan === null || typeof plan !== 'object' || plan.workspace === '') {
    return { applied: 0, rows: 0, registry: null, registryWritten: false, error: '没有工作区' }
  }
  const planDir = typeof plan.dir === 'string' && plan.dir !== '' ? plan.dir : '.dsh-meow'
  const storage = liveStoragePath(plan.workspace, planDir, Meow)
  if (storage.error) {
    return { applied: 0, rows: 0, registry: plan.registry, registryWritten: false, error: storage.error }
  }
  // 库打不开时连别名表都不写：写表成功会让人以为下一步已经做完了，实际一行没扫。
  if (plan.dbError) {
    return {
      applied: 0,
      rows: 0,
      registry: plan.registry,
      registryWritten: false,
      error: `记忆库读不了，已拒绝写库：${plan.dbError}`,
    }
  }
  if (plan.rows.length === 0 && plan.aliasesDirty === false && plan.invalid !== true) {
    return { applied: 0, rows: 0, registry: plan.registry, registryWritten: false, error: '' }
  }
  // 坏别名表读不出内容时，计划里的 canonical 只是「没有别名」的猜测；这时写库
  // 既可能把人工别名指错，也会在下一步写表时抹掉坏文件里的原内容。先让人修表，
  // 或显式给出 aliases 让 aliasesDirty=true，才允许继续。
  if (plan.invalid === true && plan.aliasesDirty !== true) {
    return {
      applied: 0,
      rows: 0,
      registry: plan.registry,
      registryWritten: false,
      error: `项目别名表损坏，已拒绝写库：${plan.registryError || '读不出来'}。先修好别名表，或显式传 aliases。`,
    }
  }
  let conn = db
  if (plan.rows.length > 0) {
    try {
      conn = conn ?? Meow.getDb(plan.workspace, plan.dir)
    } catch (err) {
      return { applied: 0, rows: 0, registry: plan.registry, registryWritten: false, error: String(err?.message ?? err) }
    }
  }
  const wrote = writeProjectRegistry({ workspace: plan.workspace, dir: plan.dir }, plan.registry)
  if (!wrote.ok) {
    return { applied: 0, rows: 0, registry: plan.registry, registryWritten: false, error: wrote.error }
  }
  if (plan.rows.length === 0) {
    return { applied: 0, rows: 0, registry: plan.registry, registryWritten: true, error: '' }
  }
  let applied = 0
  try {
    conn.tx(() => {
      for (const row of plan.rows) {
        const info = conn.p(`UPDATE ${row.level} SET project = ? WHERE id = ?`).run(row.after, row.id)
        applied += Number(info?.changes ?? 0)
      }
    })
    conn.__mutRev = (conn.__mutRev ?? 0) + 1
    return {
      applied,
      rows: applied,
      planned: plan.rows.length,
      registry: plan.registry,
      registryWritten: true,
      error: '',
    }
  } catch (err) {
    return {
      applied: 0,
      rows: 0,
      planned: plan.rows.length,
      registry: plan.registry,
      registryWritten: true,
      error: `别名表已更新，但记忆行没改：${String(err?.message ?? err)}`,
    }
  }
}

export function projectRepairText(plan, { applied = false, appliedCount = null, limit = 20, aliasWritten = false } = {}) {
  if (plan === null || typeof plan !== 'object') return '项目修复这次没有计划可读。'
  // [local-patch 2026-12-15 P270] 显式 limit=0 要真的一条都不列（以前被当成默认 20）。
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 20
  const lines = []
  const totalRows = Array.isArray(plan.rows) ? plan.rows.length : 0
  const hasAppliedCount =
    appliedCount !== null && appliedCount !== undefined && Number.isFinite(Number(appliedCount))
  const writtenRows = hasAppliedCount ? Math.max(0, Math.floor(Number(appliedCount))) : totalRows
  const aliasesWritten = aliasWritten === true || (applied === true && plan.aliasesDirty === true)
  const scanFailed = String(plan.dbError ?? '') !== ''
  if (scanFailed) {
    lines.push(`记忆库这次没读成：${plan.dbError}。修复计划按空库算，库与别名表都没动。`)
  }
  if (plan.invalid) {
    if (aliasesWritten) {
      lines.push(`项目别名表原来读不成：${plan.registryError}。这次已用你给的 aliases 重写，旧文件里的内容无法保留。`)
    } else {
      lines.push(`项目别名表这次没读成：${plan.registryError}。修复计划按「没有别名」算，别名文件与库都没动。`)
      lines.push('这份计划只供核对：别名表修好、或显式给 aliases 之前不会写库。')
    }
  }
  if (!scanFailed) {
    if (totalRows === 0) {
      lines.push('项目名这次没有可证明的变体需要归一。')
    } else {
      lines.push(`项目名${applied ? '已归一' : '待归一'}：${plan.changes.length} 组、${writtenRows} 条记忆。`)
      for (const one of plan.changes.slice(0, cap)) {
        const by = String(one?.by ?? '').trim()
        const byNote = by !== '' && by !== String(plan.self ?? '').trim() ? `（这条别名是 ${by} 写的）` : ''
        lines.push(`- ${one.from.map((name) => `「${name}」`).join('、')} → 「${one.to}」：${one.rows} 条${byNote}`)
      }
      if (plan.changes.length > cap) lines.push(`（还有 ${plan.changes.length - cap} 组没列；limit=${cap}。）`)
      if (applied && writtenRows < totalRows) {
        lines.push(`计划 ${totalRows} 条，实际只写进 ${writtenRows} 条；差额可能已被别的会话改过或删掉。`)
      }
      if (applied) {
        lines.push('只改了 project 字段：正文、状态、updated_at 都没动。')
        if (aliasesWritten) lines.push('别名表已更新，下一次写入直接归一。')
      } else if (aliasesWritten) {
        lines.push('记忆行没改；别名表已写。确认后执行 memory_admin({action:"projects", apply:true}) 再改行。')
      } else {
        lines.push('未写库。确认后执行 memory_admin({action:"projects", apply:true})；执行前会先存库快照。')
      }
    }
  }
  if (!scanFailed && totalRows === 0 && aliasesWritten) {
    lines.push('别名表已更新；当前没有需要改 project 的记忆。')
  }
  if (!scanFailed && plan.aliasesDirty === true && aliasesWritten === false) {
    lines.push('你给的别名这次只在计划里；apply=true 才写别名表。')
  }
  if (plan.near.length > 0) {
    // [local-patch 2026-12-15 P269] 只列 6 组还不报余量，多出的近名读起来像不存在；改按 limit
    // 列并交代总数/余量。
    const nearShown = plan.near.slice(0, cap)
    const nearBody = nearShown.map((one) => `「${one.from}」→「${one.to}」`).join('；')
    lines.push(`语义近名（只是候选，不自动并；共 ${plan.near.length} 组）${nearBody === '' ? '' : `：${nearBody}`}`)
    if (plan.near.length > nearShown.length) lines.push(`（还有 ${plan.near.length - nearShown.length} 组没列；limit=${cap}。）`)
    lines.push('要给这些名字落别名，用 memory_admin({action:"projects", aliases:[{from:"旧名",to:"目标名"}], apply:true})。')
  }
  if (Array.isArray(plan.pathNames) && plan.pathNames.length > 0) {
    const pathShown = plan.pathNames.slice(0, cap)
    const pathBody = pathShown.map((one) => `「${one.from}」→「${one.to}」`).join('；')
    lines.push(`路径形项目名（像路径，不像项目名；共 ${plan.pathNames.length} 组）${pathBody === '' ? '' : `：${pathBody}`}`)
    if (plan.pathNames.length > pathShown.length) lines.push(`（还有 ${plan.pathNames.length - pathShown.length} 组没列；limit=${cap}。）`)
    lines.push('确认后用同一别名带上 apply:true 重跑；它会先存库快照，再只改 project 字段。')
  }
  // [local-patch 2026-12-13 P109] 你给的别名被丢掉时说出来——以前是裸 continue，回执照旧念
  // 「没有可证明的变体」，读起来像「你给的名字本来就对」，真实是「你那几条没被看」。
  const aliasNotes = Array.isArray(plan.aliasNotes) ? plan.aliasNotes.map((one) => String(one ?? '')).filter((one) => one !== '') : []
  if (aliasNotes.length > 0) {
    const aliasHead = `你给的别名有 ${aliasNotes.length} 条没被采用或被后一条盖住`
    if (cap === 0) lines.push(`${aliasHead}；按 limit=0 这次一条都不列。`)
    else {
      lines.push(`${aliasHead}：`)
      for (const one of aliasNotes.slice(0, cap)) lines.push(`- ${one}`)
      if (aliasNotes.length > cap) lines.push(`（还有 ${aliasNotes.length - cap} 条没列；limit=${cap}。）`)
    }
  }
  // [local-patch 2026-12-13 P146] 旧名在你可见范围里没有行：别名表是工作区级的，写进去会落到
  // 别人（或你以后）才看得见的行上——不拦，但要说清它在改谁。
  const invisibleFrom = Array.isArray(plan.aliasInvisibleFrom) ? plan.aliasInvisibleFrom : []
  if (!scanFailed && invisibleFrom.length > 0) {
    for (const one of invisibleFrom.slice(0, cap)) {
      lines.push(`别名「${String(one?.from ?? '')}」→「${String(one?.canonical ?? '')}」：这个旧名在你可见范围里一条记忆都没有——别名表是工作区级的，写进去之后，别人（或你以后）跑 apply=true 时会按它改名，哪怕那些行你此刻看不见；只是先登记就留着，不确定就先别写。`)
    }
    if (invisibleFrom.length > cap) lines.push(`（还有 ${invisibleFrom.length - cap} 条这类别名没列；limit=${cap}。）`)
  }
  const unknownTargets = Array.isArray(plan.aliasUnknownTargets) ? plan.aliasUnknownTargets.map((one) => String(one ?? '')).filter((one) => one !== '') : []
  if (!scanFailed && unknownTargets.length > 0) {
    lines.push(`别名目标${unknownTargets.map((name) => `「${name}」`).join('、')}现在库里一条记忆都没有——写库会真把现有那组改名过去；如果是拼错，下次还得再改一次。现有项目名见 memory_project（不带 project）。`)
  }
  if (plan.registryPath) lines.push(`别名表：${plan.registryPath}`)
  return lines.join('\n')
}

/** 给审计/写入提示用的一行摘要；没有变更时回空串。 */
export function projectRepairSummary(plan) {
  if (plan === null || typeof plan !== 'object' || plan.rows.length === 0 || plan.dbError) return ''
  const groups = plan.changes.length
  const rows = plan.rows.length
  return `${groups} 组项目变体、${rows} 条记忆可归一（不会自动改：memory_admin 的 projects apply）`
}

/** 把一个 project 字段（可含逗号）按注册表和现有索引归一；返回值与逐项改动。 */
export function canonicalizeProjectField(raw, { workspace = '', dir = '.dsh-meow', index = null, registry = null } = {}) {
  const original = String(raw ?? '').trim()
  if (original === '') return { value: '', changes: [] }
  const read = registry ?? readProjectRegistry({ workspace, dir })
  const reg = read !== null && typeof read === 'object' && read.aliases !== undefined ? read : { aliases: read ?? {} }
  const idx = Array.isArray(index) ? index : []
  const groups = projectGroups(idx, reg)
  const byKey = new Map(groups.map((one) => [one.key, one]))
  const names = splitProjectNames(original)
  const out = []
  const changes = []
  for (const name of names) {
    if (isGlobalProjectName(name)) {
      out.push(name)
      continue
    }
    const key = projectVariantKey(name)
    const rawTarget = String(reg.aliases?.[key]?.canonical ?? byKey.get(key)?.canonical ?? name).trim()
    const target = resolveProjectName(rawTarget, reg) || rawTarget
    if (target !== name) changes.push({ from: name, to: target })
    out.push(target)
  }
  const deduped = [...new Set(out)]
  return { value: changes.length > 0 ? deduped.join(', ') : original, changes }
}

/** 写入回执里的归一说明；只列变化，不重复「项目名」三个字。 */
export function projectCanonicalNote(changes, { repair = true } = {}) {
  if (!Array.isArray(changes) || changes.length === 0) return ''
  const tail = repair ? '只改归属名，正文与时间没动' : '按已有项目写法归并，不改正文'
  return `项目名已归一：${changes.map((one) => `「${one.from}」→「${one.to}」`).join('；')}（${tail}）。`
}
