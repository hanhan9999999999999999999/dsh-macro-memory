/**
 * 统一注入账本 —— 「哪些记忆已经给模型看过了」
 *
 * 为什么需要它：星图不是唯一的记忆来源。meow-memory 每轮注入它自己的条目，
 * hindsight / openviking 也可能注入，星图再注入「邻居」时如果不知道别人已经喂过什么，
 * 就会重复、抢预算、把上下文塞满同一件事。
 *
 * 这一层把三路信号合成一个集合：
 *
 *   1. meow 的会话账本      <cwd>/.dsh-meow/sessions/<sid>.json（只读，别人的）
 *   2. 星图自己的注入记录   $DSH_HOME/memory-nebula/injected/<sid>.json（可写）
 *   3. 外部插件的声明       同目录下 <sid>.json 里的 external 段（别人可以往里写）
 *
 * 另外维护一个跨会话冷却表：
 *
 *   $DSH_HOME/memory-nebula/injected/_global.json  { uid: lastInjectedAt }
 *
 * 冷却的意义：一条高价值邻居不该每个新会话都占一次预算。默认 7 天内不再主动推同一条，
 * 除非它被显式检索（那是用户/模型自己要点，不冷却）。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { nebulaHome } from './adapters/util.js'

export const GLOBAL_COOLDOWN_MS = 7 * 24 * 3600 * 1000
/** 单文件最大读取（防呆：账本不该有几十 MB） */
const MAX_LEDGER_BYTES = 4 * 1024 * 1024
// [local-patch 2026-12-20 P654] 保留窗口约束所有已见集合，不是只裁展示用的数组。
const MAX_LEDGER_ITEMS = 2000

function boundedLedger(raw) {
  const map = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {})
  const seen = map(raw.seen)
  const external = map(raw.external)
  const injectedAll = Array.isArray(raw.injected) ? raw.injected.filter((u) => typeof u === 'string' && u.length > 0) : []
  const pos = new Map()
  for (let i = 0; i < injectedAll.length; i++) pos.set(injectedAll[i], i)
  const ids = new Set([...Object.keys(seen), ...Object.keys(external), ...pos.keys()])
  let kept = ids
  if (ids.size > MAX_LEDGER_ITEMS) {
    const stamp = (v) => {
      const n = Number(v)
      return Number.isFinite(n) && n > 0 ? n : 0
    }
    const ranked = [...ids].map((uid, seq) => ({
      uid,
      at: Math.max(stamp(seen[uid]), stamp(external[uid])),
      pos: pos.has(uid) ? pos.get(uid) : -1,
      seq,
    }))
    ranked.sort((a, b) => a.at - b.at || a.pos - b.pos || a.seq - b.seq)
    kept = new Set(ranked.slice(-MAX_LEDGER_ITEMS).map((x) => x.uid))
  }
  const seenOut = {}
  const externalOut = {}
  for (const uid of Object.keys(seen)) if (kept.has(uid)) seenOut[uid] = seen[uid]
  for (const uid of Object.keys(external)) if (kept.has(uid)) externalOut[uid] = external[uid]
  const injected = []
  const added = new Set()
  for (const uid of injectedAll) {
    if (!kept.has(uid) || added.has(uid)) continue
    injected.push(uid)
    added.add(uid)
  }
  return { seen: seenOut, external: externalOut, injected }
}

export function injectedDir() {
  return join(nebulaHome(), 'injected')
}

export function ledgerFile(sessionId) {
  const safe = String(sessionId || 'unknown').replace(/[^\w.@-]+/g, '%')
  return join(injectedDir(), safe + '.json')
}

function globalFile() {
  return join(injectedDir(), '_global.json')
}

function readJson(file) {
  try {
    if (!existsSync(file)) return null
    const st = statSync(file)
    if (!st.isFile() || st.size > MAX_LEDGER_BYTES) return null
    return JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

// [local-patch 2026-12-11] 原实现直接 writeFileSync 到目标文件：进程在写入中途被杀、或磁盘满，
// 文件会被截断成半截 JSON，而 readJson 把它 catch 成 null —— 本会话的「已见」与跨会话冷却
// 就整份归零（表现为同一批邻居重复注入、冷却失效），且没有任何报错。改成先写 .tmp 再 rename：
// 要么是旧的完整文件，要么是新的完整文件，不存在半截状态。
function writeJson(file, value) {
  const body = JSON.stringify(value)
  const tmp = `${file}.${process.pid}.tmp`
  try {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(tmp, body, 'utf8')
    renameSync(tmp, file)
    return true
  } catch {
    try {
      if (existsSync(tmp)) unlinkSync(tmp)
    } catch {
      /* 清理失败不影响下面兜底 */
    }
    // 兜底：rename 失败（跨盘、权限、目标被占）时退回直接写，至少别把这次的账丢了
    try {
      writeFileSync(file, body, 'utf8')
      return true
    } catch {
      return false
    }
  }
}

/**
 * 读本会话的星图账本。
 * @returns {{seen: Record<string, number>, injected: string[], external: Record<string, number>, updatedAt: number}}
 */
export function readLedger(sessionId) {
  const raw = readJson(ledgerFile(sessionId)) || {}
  const bounded = boundedLedger(raw)
  return {
    ...bounded,
    updatedAt: Number(raw.updatedAt) || 0,
  }
}

/**
 * 把一批 uid 记为「已见」。
 * @param {string} sessionId
 * @param {string[]} uids
 * @param {string} by 来源标记：nebula:inject / nebula:tool / external:<name>
 */
export function markSeen(sessionId, uids, by = 'nebula:inject') {
  const list = (uids || []).map((u) => String(u || '').trim()).filter(Boolean)
  if (list.length === 0) return { marked: 0 }
  const file = ledgerFile(sessionId)
  const cur = readJson(file) || {}
  const now = Date.now()
  const base = boundedLedger(cur)
  const external = String(by).startsWith('external')
  for (const uid of list) {
    base.seen[uid] = now
    if (external) base.external[uid] = now
    base.injected = base.injected.filter((one) => one !== uid)
    base.injected.push(uid)
  }
  const next = boundedLedger(base)
  cur.seen = next.seen
  cur.external = next.external
  cur.injected = next.injected
  cur.updatedAt = now
  cur.sessionId = String(sessionId || '')
  writeJson(file, cur)
  return { marked: list.length }
}

/**
 * 合并「谁已经看过什么」，得到本轮可用的已见集合。
 *
 * @param {string} sessionId
 * @param {{injected?: string[], searched?: string[], accessed?: string[], written?: string[]}} meowLedger
 *        meow 的会话账本（可空）
 * @returns {Set<string>} uid 集合
 */
export function seenSet(sessionId, meowLedger = null) {
  const out = new Set()
  const add = (v) => {
    if (v === null || v === undefined) return
    const s = String(v).trim()
    if (!s) return
    out.add(s)
    // 兼容完整 id：同时收裸 uid
    const parts = s.split(':')
    if (parts.length > 1) out.add(parts[parts.length - 1])
  }
  for (const key of ['injected', 'searched', 'accessed', 'written']) {
    const list = meowLedger && Array.isArray(meowLedger[key]) ? meowLedger[key] : []
    for (const v of list) add(v)
  }
  const mine = readLedger(sessionId)
  for (const uid of Object.keys(mine.seen)) add(uid)
  for (const uid of Object.keys(mine.external)) add(uid)
  return out
}

/** 读全局冷却表：uid → lastInjectedAt */
export function readCooldown() {
  const raw = readJson(globalFile()) || {}
  const map = new Map()
  const now = Date.now()
  for (const [uid, at] of Object.entries(raw)) {
    const t = Number(at) || 0
    if (t && now - t < GLOBAL_COOLDOWN_MS) map.set(uid, t)
  }
  return map
}

/** 写冷却表（顺手裁掉过期项）。 */
export function markCooldown(uids) {
  const list = (uids || []).map((u) => String(u || '').trim()).filter(Boolean)
  if (list.length === 0) return { marked: 0 }
  const now = Date.now()
  const cur = readJson(globalFile()) || {}
  const next = {}
  for (const [uid, at] of Object.entries(cur)) {
    const t = Number(at) || 0
    if (t && now - t < GLOBAL_COOLDOWN_MS) next[uid] = t
  }
  for (const uid of list) next[uid] = now
  writeJson(globalFile(), next)
  return { marked: list.length }
}

/** 体检用：账本规模。 */
export function ledgerStats() {
  const dir = injectedDir()
  let files = []
  try {
    files = readdirSync(dir).filter((n) => n.endsWith('.json'))
  } catch {
    files = []
  }
  return { dir, sessions: files.filter((n) => n !== '_global.json').length, cooldown: readCooldown().size }
}
