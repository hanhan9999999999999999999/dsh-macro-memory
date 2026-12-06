/**
 * [0.51.12 · W6 / F15] 高频问句预计算页。
 *
 * 只做一件事：同一个「本地检索问句 + 同一组参数」在 30 天内被问满 3 次后，
 * 把这一问的回执正文与命中 id 序列缓存下来；下一次完全相同的问句直接返回缓存。
 *
 * 失效条件写死三条：
 *   ① 任一命中条目被更新（updated_at 变）或归档（status 不再是 active）；
 *   ② dream 封存过一轮（dream_log 的 run_at 比缓存建立时新）；
 *   ③ 超过 30 天窗口。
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

const FILE_VERSION = 1
const WINDOW_MS = 30 * 24 * 60 * 60 * 1000
const HIT_THRESHOLD = 3
const MAX_STATS = 500
const MAX_ENTRIES = 200
const MAX_BODY_CHARS = 24000
const MAX_HITS = 24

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

function readStore() {
  try {
    const file = precomputedFile()
    if (!existsSync(file)) return emptyStore()
    const got = JSON.parse(readFileSync(file, 'utf8'))
    if (!got || got.version !== FILE_VERSION || typeof got.stats !== 'object' || typeof got.entries !== 'object') {
      return emptyStore()
    }
    return { version: FILE_VERSION, stats: got.stats, entries: got.entries }
  } catch {
    return emptyStore()
  }
}

function writeStore(store) {
  try {
    const file = precomputedFile()
    mkdirSync(dirname(file), { recursive: true })
    const text = JSON.stringify(store)
    const tmp = `${file}.${process.pid}.tmp`
    writeFileSync(tmp, text, 'utf8')
    try {
      renameSync(tmp, file)
    } catch {
      // Windows 上目标被占用时 rename 可能失败：退一步原地写，至少不丢这次更新。
      writeFileSync(file, text, 'utf8')
      try {
        rmSync(tmp, { force: true })
      } catch {}
    }
  } catch {
    // 缓存是优化，不是主路径：写失败就当这次没缓存。
  }
}

/** 稳定的问句键：参数排序后再哈希，避免同一组参数因键序不同被当成两问。 */
export function precomputedKey(args, workspace = '') {
  if (!args || typeof args !== 'object') return null
  if (typeof args.query !== 'string' || args.query.trim() === '') return null
  if (typeof args.docScope === 'string' && args.docScope.trim() !== '') return null
  if (typeof args.mode === 'string' && args.mode.trim() !== '' && args.mode.trim() !== 'local') return null
  if (typeof args.as_of === 'string' && args.as_of.trim() !== '') return null
  // 相对时间窗会随「今天」漂移，不放进预计算。
  if (args.days !== undefined && args.days !== null && args.days !== '') return null
  if (typeof args.status === 'string' && args.status.trim() !== '' && args.status.trim() !== 'active') return null
  const canonical = { workspace: String(workspace ?? '') }
  for (const key of Object.keys(args).sort()) {
    const value = args[key]
    if (value === undefined) continue
    canonical[key] = key === 'query' ? String(value).trim() : value
  }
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
    return latestDreamAt(Meow.getDb(workspace, dir))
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
  const dir = typeof meowDir === 'function' ? meowDir() : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  try {
    const db = Meow.getDb(workspace, dir)
    if (Number(record.dream_at ?? 0) < latestDreamAt(db)) return false
    for (const hit of record.hits) {
      const id = String(hit?.id ?? '')
      if (id === '') return false
      const got = db.findById(id)
      if (!got) return false
      const row = got.row ?? {}
      if (String(row.status ?? '') !== 'active') return false
      if (Number(row.updated_at ?? 0) !== Number(hit.updated_at ?? 0)) return false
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
  store.stats[pre.key] = { q: String(pre.query ?? '').slice(0, 200), first, last: now, count }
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
  try {
    const db = Meow.getDb(workspace, dir)
    dreamAt = watermark === null ? latestDreamAt(db) : (Number(watermark) || 0)
    for (const id of ids) {
      const got = db.findById(id)
      if (!got) return false
      const row = got.row ?? {}
      if (String(row.status ?? '') !== 'active') return false
      hits.push({ id: String(row.id ?? id), updated_at: Number(row.updated_at ?? 0) })
    }
  } catch {
    return false
  }
  const store = readStore()
  store.entries[pre.key] = {
    q: String(pre.query ?? '').slice(0, 200),
    at: Date.now(),
    workspace,
    dream_at: dreamAt,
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
