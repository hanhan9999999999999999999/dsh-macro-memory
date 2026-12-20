/**
 * [0.51.12 · W6 / F15] 高频问句预计算页。
 *
 * 只做一件事：同一个「本地检索问句 + 同一组参数」在 30 天内被问满 3 次后，
 * 把这一问的回执正文与命中 id 序列缓存下来；下一次完全相同的问句直接返回缓存。
 *
 * 失效条件写死三条：
 *   ① 任一命中条目被更新（updated_at 变）或归档（status 不再是 active）；
 *   ② dream 封存过一轮（dream_log 的 run_at 比缓存建立时新）；
 *   ③ 超过 30 天窗口；
 *   ④ 库的写水位变了（P54：任何一条新写/改动/归档/删除都算）——新写一条更准的记忆，
 *      旧的缓存回执不能继续装作没看见；
 *   ⑤ 命中条目的到期时间变了，或从「未过期」跨到「已过期」（P391：到期在旁表，时间也会自己走）。
 *   ⑥ 影响检索输出的配置变了（P393：multiQuery / expiry / topicPages / evidenceCount 进键）。
 *   ⑦ 影响检索输出的 meow 开关、重排/稠密能力变了（P402：六个 view 开关、上下文窗口、
 *      重排权重/模型/运行时就绪状态、稠密模型状态进键；按次提示仍每次现算，不固化）。
 *
 * 为什么每条只记 id 与 updated_at、不复制每条记忆的全文：正文在缓存里只留这一份回执，
 * 校验时重新读库比对 updated_at；条目改过就整条失效，旧正文不会留在第二处。
 *
 * 默认关：`precomputed` 只有 `on` 才开。关着时本模块一个字节都不读不写。
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { macroHome } from './store.js'
import { workspaceOfExec } from './dreamledger.js'
import { readExpiries, expiryStateOf } from './expiry.js'
import { cutHead } from './clip.js'

// v2: 缓存正文不再固化按次的降级/兜底提示，旧正文升级后自动作废
// v3: 键新增检索开关与重排/稠密能力指纹（P402），旧键整体作废
const FILE_VERSION = 3
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const HIT_THRESHOLD = 3
const MAX_STATS = 500
const MAX_ENTRIES = 200
const MAX_BODY_CHARS = 24000
const MAX_HITS = 24

// [local-patch 2026-12-13 P54] 七层表名固定；用来给整个库拍一张「有多少条、最后改于何时」的快照。
const LEVEL_TABLES = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']

/**
 * [local-patch 2026-12-13 P54] 库的写水位：条数 + 最大 updated_at。
 * 任何一条新写、改动、归档、删除都会让这张快照变样——缓存正是靠它作废。
 */
function libraryStamp(db) {
  let count = 0
  let at = 0
  for (const table of LEVEL_TABLES) {
    try {
      const row = db.p(`SELECT COUNT(*) AS c, MAX(updated_at) AS m FROM ${table}`).get()
      count += Number(row?.c ?? 0)
      at = Math.max(at, Number(row?.m ?? 0))
    } catch {
      // 老库可能还没有某一层的表：缺一层就当它 0 条、0 水位。
    }
  }
  return { count, at }
}

/**
 * [local-patch 2026-12-13 P16] 隐藏集的稳定指纹。
 * 同一个工作区里不同 agent 的可见集不同，缓存必须按人分开；空集/拿不到一律回 ''。
 */
export function hiddenSignature(exec) {
  const hidden = exec?.visibility?.hidden
  const list = hidden instanceof Set ? [...hidden] : Array.isArray(hidden) ? hidden : []
  const ids = list.map((one) => String(one ?? '').trim()).filter((one) => one !== '').sort()
  if (ids.length === 0) return ''
  return createHash('sha256').update(ids.join('\n')).digest('hex').slice(0, 16)
}

/** 只认 on；写别的值一律当关。 */
export function precomputedMode(config) {
  return String(config?.precomputed ?? '').trim().toLowerCase() === 'on' ? 'on' : 'off'
}

/** 缓存文件位置（跟 cost.jsonl 同一个 macro-memory 目录）。 */
export function precomputedFile() {
  return join(macroHome(), 'precomputed.json')
}

function emptyStore() {
  return { version: FILE_VERSION, stats: {}, entries: {} }
}

function isMap(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readStore() {
  try {
    const file = precomputedFile()
    if (!existsSync(file)) return emptyStore()
    const got = JSON.parse(readFileSync(file, 'utf8'))
    if (!got || got.version !== FILE_VERSION || !isMap(got.stats) || !isMap(got.entries)) {
      return emptyStore()
    }
    return { version: FILE_VERSION, stats: got.stats, entries: got.entries }
  } catch {
    return emptyStore()
  }
}

function writeStore(store) {
  let tmp = ''
  try {
    const file = precomputedFile()
    mkdirSync(dirname(file), { recursive: true })
    const text = JSON.stringify(store)
    tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
    writeFileSync(tmp, text, 'utf8')
    renameSync(tmp, file)
  } catch {
    // 缓存是优化，不是主路径：写失败就保留上一份缓存，下一次再重写；绝不原地覆盖。
    try { if (tmp !== '') rmSync(tmp, { force: true }) } catch {}
  }
}

function numericOrNull(value) {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : String(value)
}

/**
 * [local-patch 2026-12-16 P402] 重排/稠密提供方里会改变检索结果的「能力指纹」。
 * 只收开关、模型、就绪状态与权重/池；engineError、lastSkip、last.arm 这些按次提示不进指纹，
 * 它们仍由 execute 每次现算（P394），能力一变才必须重查并换缓存。
 */
export function precomputedRuntime(rerankState, denseState) {
  const read = (source) => {
    try {
      return typeof source === 'function' ? source() : source
    } catch {
      return null
    }
  }
  const rr = read(rerankState)
  const dd = read(denseState)
  const hasRerank = rr && typeof rr === 'object'
  const hasDense = dd && typeof dd === 'object'
  if (!hasRerank && !hasDense) return null
  const out = { rerank: null, dense: null }
  if (hasRerank) {
    out.rerank = {
      enabled: rr.enabled === true,
      modelDir: String(rr.modelDir ?? ''),
      modelReady: rr.modelReady === true,
      runtime: String(rr.runtime ?? ''),
      weight: numericOrNull(rr.weight),
      cjkModelDir: String(rr.cjkModelDir ?? ''),
      cjkModelReady: rr.cjkModelReady === true,
      cjkRuntime: String(rr.cjkRuntime ?? ''),
      cjkWeight: numericOrNull(rr.cjkWeight),
      cjkPool: numericOrNull(rr.cjkPool),
      pool: numericOrNull(rr.pool),
    }
  }
  if (hasDense) {
    const st = dd.status && typeof dd.status === 'object' ? dd.status : {}
    out.dense = {
      state: String(st.state ?? ''),
      model: String(st.model ?? ''),
      dim: Number.isFinite(Number(st.dim)) ? Number(st.dim) : 0,
      modelDirs: Array.isArray(st.modelDirs) ? st.modelDirs.map((one) => String(one)) : [],
    }
  }
  return out
}

/** 稳定的问句键：参数排序后再哈希，避免同一组参数因键序不同被当成两问。 */
export function precomputedKey(args, workspace = '', hiddenSig = '', config = {}, runtime = null) {
  if (!args || typeof args !== 'object') return null
  if (typeof args.query !== 'string' || args.query.trim() === '') return null
  // [local-patch 2026-12-16 P396] 星图扩散结果随星图重建/link/mute 变化，缓存只覆盖显式本地检索。
  if (args.expand !== false) return null
  if (typeof args.docScope === 'string' && args.docScope.trim() !== '') return null
  if (typeof args.mode === 'string' && args.mode.trim() !== '' && args.mode.trim() !== 'local') return null
  if (typeof args.as_of === 'string' && args.as_of.trim() !== '') return null
  // 相对时间窗会随「今天」漂移，不放进预计算。
  if (args.days !== undefined && args.days !== null && args.days !== '') return null
  if (typeof args.status === 'string' && args.status.trim() !== '' && args.status.trim() !== 'active') return null
  // [local-patch 2026-12-13 P16] 隐藏集进键：同一句问话在不同 agent 眼里是不同的结果集，
  // 不分开就会让先问的那个把别人的 private 命中留在缓存里给对方。
  const canonical = { workspace: String(workspace ?? ''), hidden: String(hiddenSig ?? '') }
  for (const key of Object.keys(args).sort()) {
    const value = args[key]
    if (value === undefined) continue
    canonical[key] = key === 'query' ? String(value).trim() : value
  }
  const mq = typeof config?.multiQuery === 'string' ? config.multiQuery.trim().toLowerCase() : ''
  canonical.config = {
    multiQuery: mq === 'conservative' ? 'conservative' : 'off',
    expiry: config?.expiry !== false,
    topicPages: config?.topicPages === 'on' ? 'on' : 'off',
    evidenceCount: config?.evidenceCount !== false,
    abstract: config?.abstract !== false,
    bandExpose: config?.bandExpose !== false,
    hitWords: config?.hitWords !== false,
    negationBoost: config?.negationBoost !== false,
    contextExpand: config?.contextExpand !== false,
    contextWindow: Number.isFinite(config?.contextWindow) ? config.contextWindow : 4,
    emptyGuard: config?.emptyGuard === true,
  }
  canonical.runtime = runtime ?? null
  const digest = createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
  return { key: digest, query: String(args.query).trim() }
}

function latestDreamAt(db) {
  try {
    const rows = db.recentDreams(1)
    return Number(rows?.[0]?.runAt) || 0
  } catch {
    return 0
  }
}

/**
 * 在检索**之前**取一次 dream 水位。若检索过程中正好有一轮 dream 封存，
 * 缓存里记的是旧水位，下一次读取会被新 dream 判失效——不会把整理前的回执留在缓存里。
 */
export function precomputedWatermark(exec, meowDir) {
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return 0
  const dir = typeof meowDir === 'function' ? meowDir() : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  try {
    return latestDreamAt(Meow.readDb(workspace, dir).db)
  } catch {
    return 0
  }
}

/**
 * 缓存是否还活着。任何一步读不到都按「不活」处理：宁可多查一次，不返回旧回执。
 */
export function precomputedValid(record, exec, meowDir) {
  if (!record || !Array.isArray(record.hits) || record.hits.length === 0) return false
  if (Number(record.at) <= 0 || Date.now() - Number(record.at) > WINDOW_MS) return false
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return false
  if (String(record.workspace ?? '') !== workspace) return false
  // [local-patch 2026-12-13 P16] 纵深一道：键里已经按隐藏集分开了，这里再把命中的隐藏 id 挡一遍，
  // 老缓存文件（键里没有 hidden 那一段）与手工写坏的条目都不会把别人的 private 正文交出去。
  const hidden = exec?.visibility?.hidden
  const hiddenSet = hidden instanceof Set ? hidden : new Set(Array.isArray(hidden) ? hidden.map(String) : [])
  const dir = typeof meowDir === 'function' ? meowDir() : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  try {
    const db = Meow.readDb(workspace, dir).db
    if (Number(record.dream_at ?? 0) < latestDreamAt(db)) return false
    // [local-patch 2026-12-13 P54] 命中条目之外的变化也要作废：新写一条更贴题的记忆、
    // 或者别的条目被改过，旧的命中序列就不再是「现在最好的答案」。
    const stamp = libraryStamp(db)
    if (Number(record.lib_count ?? -1) !== stamp.count) return false
    if (Number(record.lib_at ?? -1) !== stamp.at) return false
    const expiryMap = readExpiries({ workspace, dir, ids: record.hits.map((hit) => String(hit?.id ?? '')) })
    const now = Date.now()
    for (const hit of record.hits) {
      const id = String(hit?.id ?? '')
      if (id === '') return false
      // 与 meow 的 isHidden 同口径：账本里可能存 8 位短 id，命中 id 是全长，按前缀也算隐藏。
      if (hiddenSet.size > 0 && (hiddenSet.has(id) || [...hiddenSet].some((one) => id.startsWith(String(one))))) return false
      const got = db.findById(id)
      if (!got) return false
      const row = got.row ?? {}
      if (String(row.status ?? '') !== 'active') return false
      if (Number(row.updated_at ?? 0) !== Number(hit.updated_at ?? 0)) return false
      const ex = expiryMap.get(id)
      const expiryAt = ex ? Number(ex.at) : 0
      const expiryExpired = ex ? expiryStateOf(expiryAt, now)?.expired === true : false
      if (Number(hit.expiry_at ?? 0) !== expiryAt) return false
      if ((hit.expiry_expired === true) !== expiryExpired) return false
    }
    return true
  } catch {
    return false
  }
}

/**
 * 取一份活缓存。命中时返回正文；不命中（没有 / 过期 / 条目变了 / dream 跑过）返回 null。
 * 不命中时顺手删掉坏条目，避免文件越积越大。
 */
export function precomputedLookup(pre, exec, meowDir) {
  if (!pre || typeof pre.key !== 'string') return null
  const store = readStore()
  const record = store.entries[pre.key]
  if (!record) return null
  if (!precomputedValid(record, exec, meowDir)) {
    delete store.entries[pre.key]
    writeStore(store)
    return null
  }
  if (typeof record.body !== 'string') return null
  return { body: record.body, budgetNote: typeof record.budget_note === 'string' ? record.budget_note : '' }
}

/**
 * 记一次问句使用。返回 30 天窗口内的次数；窗口从第一次问起算，过窗就重新计数。
 * 只写计数，不写正文。
 */
export function precomputedBump(pre) {
  if (!pre || typeof pre.key !== 'string') return 0
  const now = Date.now()
  const store = readStore()
  const old = store.stats[pre.key]
  let first = Number(old?.first) || now
  let count = Number(old?.count) || 0
  if (now - first > WINDOW_MS) {
    first = now
    count = 0
  }
  count += 1
  store.stats[pre.key] = { q: cutHead(String(pre.query ?? ''), 200), first, last: now, count }
  // 计数表只留最近 500 条：高频问句才是目标，长尾不该把文件撑大。
  const rows = Object.entries(store.stats).sort((a, b) => Number(b[1]?.last ?? 0) - Number(a[1]?.last ?? 0))
  if (rows.length > MAX_STATS) {
    store.stats = Object.fromEntries(rows.slice(0, MAX_STATS))
  }
  writeStore(store)
  return count
}

/**
 * 存一份缓存。只有命中 id 非空、正文不太大、计数已满 3 次时才写。
 * `hitIds` 来自 `runSearch` 的 flags，顺序就是回执里的命中顺序。
 */
export function precomputedStore(pre, exec, meowDir, body, hitIds, watermark = null, budgetNote = '') {
  if (!pre || typeof pre.key !== 'string') return false
  const text = typeof body === 'string' ? body : ''
  if (text.trim() === '' || text.length > MAX_BODY_CHARS) return false
  const ids = [...new Set((Array.isArray(hitIds) ? hitIds : []).map((one) => String(one ?? '')).filter((one) => one !== ''))]
  // 命中太多就不缓存：只记前 N 个 id 会让后面的条目改了也判不出来，宁可整条放弃。
  if (ids.length === 0 || ids.length > MAX_HITS) return false
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return false
  const dir = typeof meowDir === 'function' ? meowDir() : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  let hits = []
  let dreamAt = 0
  let stamp = { count: 0, at: 0 }
  const now = Date.now()
  try {
    const db = Meow.readDb(workspace, dir).db
    dreamAt = watermark === null ? latestDreamAt(db) : (Number(watermark) || 0)
    stamp = libraryStamp(db)
    const expiryMap = readExpiries({ workspace, dir, ids })
    for (const id of ids) {
      const got = db.findById(id)
      if (!got) return false
      const row = got.row ?? {}
      if (String(row.status ?? '') !== 'active') return false
      const ex = expiryMap.get(String(row.id ?? id))
      const expiryAt = ex ? Number(ex.at) : 0
      hits.push({
        id: String(row.id ?? id),
        updated_at: Number(row.updated_at ?? 0),
        expiry_at: expiryAt,
        expiry_expired: ex ? expiryStateOf(expiryAt, now)?.expired === true : false,
      })
    }
  } catch {
    return false
  }
  const store = readStore()
  store.entries[pre.key] = {
    q: cutHead(String(pre.query ?? ''), 200),
    at: now,
    workspace,
    dream_at: dreamAt,
    lib_count: stamp.count,
    lib_at: stamp.at,
    hits,
    body: text,
    budget_note: typeof budgetNote === 'string' ? budgetNote : '',
  }
  const rows = Object.entries(store.entries).sort((a, b) => Number(b[1]?.at ?? 0) - Number(a[1]?.at ?? 0))
  if (rows.length > MAX_ENTRIES) {
    store.entries = Object.fromEntries(rows.slice(0, MAX_ENTRIES))
  }
  writeStore(store)
  return true
}

export const PRECOMPUTED_HIT_THRESHOLD = HIT_THRESHOLD
export const PRECOMPUTED_WINDOW_MS = WINDOW_MS
