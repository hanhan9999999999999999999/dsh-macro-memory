/**
 * DSH 桌面端的可见性接线（0.47.0）。
 *
 * 为什么需要这一层：0.9 之后 private 过滤一直挂在 `exec.visibility.hidden` 上，但那份账
 * 只有 core 引擎（CLI/MCP）会现算；DSH 插件入口直接 `ctx.tools.register`，宿主不知道
 * `mem_owner` 这张旁表，于是 `exec.visibility` 在桌面端根本不存在——0.45/0.46 的过滤
 * 只对命令行生效，桌面端等于没开。
 *
 * 这一层不重写过滤：它只做「按当前 agent 现算 hidden，再挂到 exec 上」，下游仍然走
 * 各引擎自己的 filterSearchable / filterRecallResult / filterDetail。归属账打不开、
 * 库还不存在、agent 认不出来，都原样放行——可见性是增强，不能变成「记忆全看不见」。
 */
import fs from 'node:fs'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { buildVisibility, createOwnerStore } from '../core/owner.js'
import { foreignPrivateIds } from '../core/foreign-private.js'
import { defaultDshHome } from './platform.js'

const storeCache = new Map()

function cwdOf(exec) {
  const fromAgent = exec?.agent?.session?.header?.cwd
  if (typeof fromAgent === 'string' && fromAgent !== '') return fromAgent
  const direct = exec?.cwd
  return typeof direct === 'string' && direct !== '' ? direct : ''
}

function agentOf(exec) {
  const id = exec?.agent?.id ?? exec?.agentId
  return typeof id === 'string' && id !== '' ? id : ''
}

function storeFor(cwd, dir) {
  let file
  try {
    file = Meow.memoryDbPath(cwd, dir)
  } catch {
    return null
  }
  if (!fs.existsSync(file)) return null
  if (storeCache.has(file)) return storeCache.get(file)
  try {
    const store = createOwnerStore(Meow.getDb(cwd, dir))
    storeCache.set(file, store)
    return store
  } catch {
    return null
  }
}

function unionHidden(a, b) {
  const out = new Set()
  for (const one of a ?? []) out.add(String(one))
  for (const one of b ?? []) out.add(String(one))
  return out
}

/** 当前 exec 对应的归属账；库还没建、agent 认不出来时返回 null（可见性降级，不报错）。 */
export function ownerStoreFor(exec, meowDir = () => '.dsh-meow') {
  const cwd = cwdOf(exec)
  if (cwd === '') return null
  let dir = '.dsh-meow'
  try {
    const got = typeof meowDir === 'function' ? meowDir() : meowDir
    if (typeof got === 'string' && got !== '') dir = got
  } catch {
    /* 配置读不出来就按默认目录，不阻断调用 */
  }
  return storeFor(cwd, dir)
}

/**
 * 写侧：`memory_remember` 成功拿到完整 id 后记一条归属。
 * 与 core 引擎 `recordOwnership` 同一口径：owner 只认服务端 agent，scope 缺省按层。
 */
export function recordOwnerFor(exec, meowDir, { id, level, scope, visibility } = {}) {
  const self = agentOf(exec)
  if (typeof id !== 'string' || id === '' || self === '') return false
  const store = ownerStoreFor(exec, meowDir)
  if (!store) return false
  try {
    return store.record(id, {
      owner: self,
      level,
      // 没传就原样交给归属账：新条目按 level 取默认，已有条目保留原边界。
      scope,
      visibility,
    })
  } catch {
    return false
  }
}

/** [P606] 版本另存换 id，仍延续原条目的归属；显式写到新 id 的边界优先，不覆盖。 */
export function inheritOwnerFor(exec, meowDir, fromId, toId, { level } = {}) {
  const self = agentOf(exec)
  if (typeof fromId !== 'string' || fromId === '' || typeof toId !== 'string' || toId === '' || toId === fromId || self === '') return { ok: false, inherited: false }
  const store = ownerStoreFor(exec, meowDir)
  if (!store) return { ok: false, inherited: false }
  try {
    const dest = typeof store.ownerLookup === 'function' ? store.ownerLookup([toId]) : { ok: true, map: store.ownersOf([toId]) }
    if (!dest.ok) return { ok: false, inherited: false }
    if (dest.map.get(toId)) return { ok: true, inherited: false }
    const source = typeof store.ownerLookup === 'function' ? store.ownerLookup([fromId]) : { ok: true, map: store.ownersOf([fromId]) }
    if (!source.ok) return { ok: false, inherited: false }
    const old = source.map.get(fromId)
    const owner = typeof old?.owner === 'string' ? old.owner.trim() : ''
    if (owner === '') return { ok: true, inherited: false }
    const saved = store.record(toId, { owner, scope: old.scope, level: level ?? old.level, editor: self })
    return { ok: saved === true, inherited: saved === true }
  } catch {
    return { ok: false, inherited: false }
  }
}

/** 写侧：`memory_update` 只换 last_editor，不动 owner / scope / visibility。 */
export function touchOwnerFor(exec, meowDir, id) {
  const self = agentOf(exec)
  if (typeof id !== 'string' || id === '' || self === '') return false
  const store = ownerStoreFor(exec, meowDir)
  if (!store) return false
  try {
    return store.touch(id, { editor: self })
  } catch {
    return false
  }
}

/**
 * 给一次工具调用算可见性；已经有 `exec.visibility` 的（CLI/MCP）只做并集，不覆盖。
 * 返回原 exec 或一份浅拷贝，调用方不需要知道是哪一种。
 */
export function visibilityFor(exec, meowDir = () => '.dsh-meow') {
  const cwd = cwdOf(exec)
  const self = agentOf(exec)
  if (cwd === '' || self === '') return exec
  // [local-patch 2026-12-13 P158] 星图会把别的工作区的库一起索引，别处的 private
  // 不在本工作区的归属账里——这里并进 hidden，详见 core/foreign-private.js。
  let dirName = '.dsh-meow'
  try {
    const got = typeof meowDir === 'function' ? meowDir() : meowDir
    if (typeof got === 'string' && got !== '') dirName = got
  } catch {
    /* 配置读不出来就按默认目录，与 ownerStoreFor 同一口径 */
  }
  const store = ownerStoreFor(exec, meowDir)
  const foreign = foreignPrivateIds({ home: defaultDshHome(), cwd, meowDir: dirName })
  // [local-patch 2026-12-17 P461] 本工作区还没有 memory.db 时 store 为 null，但别的
  // 工作区里的 private 仍然要挡：空 store 只意味着本地隐藏集为空，不是整份可见性不算。
  if (!store && foreign.length === 0) return exec
  const own = buildVisibility(store, self, foreign)
  const old = exec?.visibility
  if (!old) return { ...exec, visibility: own }
  const scopes = own.scopes instanceof Map && own.scopes.size > 0 ? own.scopes : old.scopes
  return {
    ...exec,
    visibility: {
      ...old,
      ...own,
      hidden: unionHidden(old.hidden, own.hidden),
      ...(scopes ? { scopes } : {}),
    },
  }
}

/** 把可见性包在任意工具定义外面；不碰 args、不碰返回值。 */
export function withVisibility(def, meowDir) {
  if (!def || typeof def.execute !== 'function') return def
  return {
    ...def,
    async execute(args, exec) {
      return def.execute(args, visibilityFor(exec, meowDir))
    },
  }
}

/**
 * [local-patch 2026-12-13 P45] 隐藏判定：全 id 或 8 位短 id 前缀都算。
 *
 * 隐藏账里可能存短 id（回执上印的就是短 id），只按全 id 判等等于没挡住。
 * 与 meow 的 isHidden、取代链、主题页、项目画像同一个口径。
 */
export function hiddenHit(hidden, id) {
  if (hidden === null || hidden === undefined) return false
  const full = String(id ?? '')
  if (full === '') return false
  // [local-patch 2026-12-16 P389] 生产 hidden 账存的是完整 id，调用方有时传唯一短前缀；
  // 只认 full.startsWith(s) 会漏判，反向也要认（与 shared.js 同口径）。
  const hit = (one) => {
    const s = String(one ?? '')
    if (s === '') return false
    return full.startsWith(s) || (full.length >= 8 && s.startsWith(full))
  }
  if (typeof hidden.has === 'function') {
    if (hidden.has(full)) return true
    for (const one of hidden) if (hit(one)) return true
    return false
  }
  if (Array.isArray(hidden)) {
    return hidden.some((one) => full === String(one ?? '') || hit(one))
  }
  return false
}
