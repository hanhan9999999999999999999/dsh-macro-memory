/**
 * 占地与回收：把「谁在悄悄长大」摊开，并且在动一个文件之前先把清单交出来。
 *
 * 为什么单开一份（0.27.0）：PLAN-AUDIT 的 D1 记着 `.dsh-meow/sessions/` 2,566 个文件、
 * 只进不出——每个都是几十到几百字节的会话账（meow 按会话记「给过哪些条、搜过什么」），
 * 宿主重启、子代理、探针都会各留一份。磁盘不是问题，**数量**是问题：目录越来越大，
 * 备份/同步/列目录都跟着慢，而没有任何一处会删它。
 *
 * 三条约束（写死在这里，不靠调用方自觉）：
 *   1. **只碰 `<root>/*.json`**。别的扩展名、子目录、符号链接一个都不动。
 *   2. **默认只算不动**。`planSessionPrune` 纯读，返回「会挪哪些」；真正的移动只有
 *      `applySessionPrune` 干，且只接受调用方显式交进来的名字清单——它自己不去列目录，
 *      于是「算了什么」和「动了什么」不可能各说各的。
 *   3. **移动不是删除**。挪到 `sessions-archive/<时间戳>/` 下原样保留，想退回来直接挪回去；
 *      meow 读不到某个会话账时按空账处理（`readSeenFile` 里 catch 到就当没有），
 *      所以这一步不会让任何功能出错，最多少一次「这个会话已经带过哪条」的记忆。
 *
 * 保留规则是**并集**，不是交集：最近 `keepDays` 天的算新，最近 `maxFiles` 个也算新，
 * 只要满足一条就留下；另外 24 小时内的一律不动——「刚重启完就被清掉」是最难解释的一类意外。
 */
import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, renameSync } from 'node:fs'
import { isAbsolute, join, parse, relative, resolve, sep } from 'node:path'
import { currentPlatform } from './platform.js'

/** 会话账目录名（与 meow 的 `sessions/<sessionId>.json` 对齐）。 */
export const SESSIONS_DIR = 'sessions'
/** 回收站目录名：与被挪的文件同级，便于整目录搬回。 */
export const SESSIONS_ARCHIVE_DIR = 'sessions-archive'
/** 默认保留天数。 */
export const SESSIONS_KEEP_DAYS = 14
/** 默认保留个数（最近这么多份）。 */
export const SESSIONS_MAX_FILES = 500
/** 无论别的规则怎么说，24 小时内的一律不动。 */
export const SESSIONS_PROTECT_MS = 24 * 60 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

function msgOf(err) {
  return String(err instanceof Error ? err.message : err)
}

function linkedSessionsError(shown, label = '会话账', code = 'MACRO_SESSIONS_LINKED') {
  const err = new Error(`${label}路径经过符号链接或目录联接，已拒绝读取、移动或归档：${shown}`)
  err.code = code
  return err
}

export function assertDirectoryChain(target, { workspace = '', label = '会话账', code = 'MACRO_SESSIONS_LINKED' } = {}) {
  const abs = resolve(target)
  const ws = String(workspace ?? '').trim()
  let current
  let parts
  if (ws !== '') {
    const wsAbs = resolve(ws)
    const rel = relative(wsAbs, abs)
    if (rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
      current = realpathSync.native(wsAbs)
      parts = rel.split(sep)
    }
  }
  if (current === undefined) {
    const fsRoot = parse(abs).root
    current = fsRoot
    parts = abs.slice(fsRoot.length).split(sep).filter(Boolean)
    if (currentPlatform() === 'darwin' && parts.length > 0 && ['var', 'tmp', 'etc'].includes(parts[0])) {
      const alias = join(fsRoot, parts[0])
      const aliasStat = lstatSync(alias, { throwIfNoEntry: false })
      if (aliasStat?.isSymbolicLink()) {
        current = realpathSync.native(alias)
        parts.shift()
      }
    }
  }
  for (const part of parts) {
    current = join(current, part)
    const st = lstatSync(current, { throwIfNoEntry: false })
    if (!st) break
    if (st.isSymbolicLink()) throw linkedSessionsError(target, label, code)
    if (!st.isDirectory()) break
  }
}

/** `<workspace>/<dir>/sessions` —— 面板与探针都从这里取路径，少一处各写各的。 */
export function sessionsRoot(workspace, dir = '.dsh-meow') {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return ''
  const d = String(dir ?? '').trim()
  return join(ws, d === '' ? '.dsh-meow' : d, SESSIONS_DIR)
}

/** `20261202-222100`：本地时间，一眼能对上是哪一次收的。 */
export function stampText(now = Date.now()) {
  const d = new Date(Number(now) || Date.now())
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * `<workspace>/<dir>/sessions-archive/<时间戳>` —— 回收站目录。
 *
 * 故意和被收的东西同级（不在 `sessions/` 里面）：一块目录搬回去就是全部退回，
 * 也不会让 meow 的 `readdirSync(sessions)` 多看到一层子目录。
 */
export function sessionsArchiveRoot(workspace, dir = '.dsh-meow', now = Date.now()) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return ''
  const d = String(dir ?? '').trim()
  return join(ws, d === '' ? '.dsh-meow' : d, SESSIONS_ARCHIVE_DIR, stampText(now))
}

/** `1234` → `1,234`；面板里数字一多，逗号比什么都省读者的眼睛。 */
function comma(n) {
  return String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** 前缀分组（`qs-` / `sf-` / `rk-` …）：只用来回答「这些文件是谁写的」，不参与保留判断。 */
function groupOf(name) {
  const i = name.indexOf('-')
  return i > 0 ? name.slice(0, i) : 'other'
}

/**
 * 纯读地算一遍：哪些留下、哪些可以挪、一共多大。
 *
 * @param {{root?: string, keepDays?: number, maxFiles?: number, now?: number}} opts
 * @returns {{root: string, scanned: number, bytes: number, keepDays: number, maxFiles: number,
 *   keep: number, move: {name: string, size: number, at: number}[], moveBytes: number,
 *   groups: Record<string, number>, oldestAt: number, newestAt: number, status: string, error: string}}
 */
export function planSessionPrune(opts = {}) {
  const keepDays = Number.isFinite(opts.keepDays) ? Math.max(0, opts.keepDays) : SESSIONS_KEEP_DAYS
  const maxFiles = Number.isFinite(opts.maxFiles) ? Math.max(0, Math.floor(opts.maxFiles)) : SESSIONS_MAX_FILES
  const now = Number.isFinite(opts.now) ? opts.now : Date.now()
  const root = String(opts.root ?? '').trim()
  const out = {
    root,
    scanned: 0,
    bytes: 0,
    keepDays,
    maxFiles,
    keep: 0,
    move: [],
    moveBytes: 0,
    groups: {},
    oldestAt: 0,
    newestAt: 0,
    status: 'ok',
    error: '',
  }
  if (root === '') {
    out.status = 'no-workspace'
    return out
  }
  try {
    assertDirectoryChain(root, { workspace: opts.workspace })
  } catch (err) {
    if (err?.code === 'MACRO_SESSIONS_LINKED') {
      out.status = 'linked'
      out.error = msgOf(err)
      return out
    }
    throw err
  }
  let names = []
  try {
    names = readdirSync(root)
  } catch (err) {
    // 目录还不存在不是错误：没写过会话账的工作区本来就该是「0 个」。
    out.status = err && err.code === 'ENOENT' ? 'no-dir' : 'error'
    if (out.status === 'error') out.error = msgOf(err)
    return out
  }
  const rows = []
  for (const name of names) {
    if (!name.toLowerCase().endsWith('.json')) continue
    const full = join(root, name)
    try {
      const st = lstatSync(full)
      if (!st.isFile()) continue
      rows.push({ name, size: st.size, at: st.mtimeMs })
    } catch {
      /* 单个文件读不到就跳过：这不是「目录坏了」，不值得让整个面板失败 */
    }
  }
  out.scanned = rows.length
  for (const r of rows) {
    out.bytes += r.size
    out.groups[groupOf(r.name)] = (out.groups[groupOf(r.name)] || 0) + 1
    if (out.oldestAt === 0 || r.at < out.oldestAt) out.oldestAt = r.at
    if (r.at > out.newestAt) out.newestAt = r.at
  }
  if (rows.length === 0) return out

  const sorted = rows.slice().sort((a, b) => b.at - a.at)
  const keepNames = new Set()
  const agedFrom = now - keepDays * DAY_MS
  const protectFrom = now - SESSIONS_PROTECT_MS
  for (const r of sorted) {
    if (r.at >= agedFrom) keepNames.add(r.name)
    if (r.at >= protectFrom) keepNames.add(r.name)
  }
  for (const r of sorted.slice(0, maxFiles)) keepNames.add(r.name)
  const move = rows.filter((r) => !keepNames.has(r.name)).sort((a, b) => a.at - b.at)
  out.keep = rows.length - move.length
  out.move = move
  out.moveBytes = move.reduce((s, r) => s + r.size, 0)
  return out
}

/**
 * 真正动文件：把 `names` 里列的这些从 `root` 挪进 `archiveRoot`。
 *
 * 为什么让调用方交名字而不是自己再算一遍：算与动之间隔着一次用户的「确认」，
 * 中间目录可能变了（新会话写进来、旧文件被别的进程挪走）。再算一遍会让面板说的
 * 「要挪 N 个」与实际挪走的不是同一批；交名字则最多是「那一份刚好不见了」，报出来即可。
 *
 * @param {{root?: string, archiveRoot?: string, names?: string[], now?: number}} opts
 * @returns {{moved: number, bytes: number, archive: string, skipped: number, errors: string[]}}
 */
export function applySessionPrune(opts = {}) {
  const names = Array.isArray(opts.names) ? opts.names.filter((x) => typeof x === 'string' && x !== '') : []
  const root = String(opts.root ?? '').trim()
  const archiveRoot = String(opts.archiveRoot ?? '').trim()
  const out = { moved: 0, bytes: 0, archive: archiveRoot, skipped: 0, errors: [] }
  if (names.length === 0) return out
  if (root === '' || archiveRoot === '') {
    out.errors.push('root-or-archive-empty')
    return out
  }
  try {
    assertDirectoryChain(root, { workspace: opts.workspace })
    assertDirectoryChain(archiveRoot, { workspace: opts.workspace })
  } catch (err) {
    if (err?.code === 'MACRO_SESSIONS_LINKED') {
      out.errors.push(msgOf(err))
      return out
    }
    throw err
  }
  let archiveReady = false
  for (const name of names) {
    // [local-patch 2026-12-16 P421] 只认 root 这一层的 *.json 普通文件：越界、别的扩展名、目录、符号链接一个都不动
    if (
      name.includes('/') ||
      name.includes('\\') ||
      name === '.' ||
      name === '..' ||
      !name.toLowerCase().endsWith('.json')
    ) {
      out.errors.push('bad-name: ' + name)
      continue
    }
    const from = join(root, name)
    let st
    try {
      st = lstatSync(from)
    } catch (err) {
      // 算完之后又被别人挪走/删掉：记一笔跳过，不让整批停在这里。
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) out.skipped++
      else out.errors.push(name + ': ' + msgOf(err))
      continue
    }
    if (!st.isFile()) {
      out.errors.push('not-file: ' + name)
      continue
    }
    if (!archiveReady) {
      try {
        mkdirSync(archiveRoot, { recursive: true })
      } catch (err) {
        // [local-patch 2026-12-20 P728] 建归档目录失败也按待挪文件逐份记，面板才能报真实失败份数并点名。
        out.errors.push(name + ': mkdir: ' + msgOf(err))
        continue
      }
      archiveReady = true
    }
    let to = join(archiveRoot, name)
    let n = 1
    while (existsSync(to) && n < 1000) {
      to = join(archiveRoot, name.replace(/\.json$/i, '') + '-' + n + '.json')
      n++
    }
    if (existsSync(to)) {
      out.errors.push('archive-exhausted: ' + name)
      continue
    }
    try {
      renameSync(from, to)
      out.moved++
      out.bytes += st.size
    } catch (err) {
      // 算完之后又被别人挪走/删掉：记一笔跳过，不让整批停在这里。
      if (err && (err.code === 'ENOENT' || err.code === 'ENOTDIR')) out.skipped++
      else out.errors.push(name + ': ' + msgOf(err))
    }
  }
  return out
}

/** 面板里的一段时间：只到分钟，够用且不啰嗦。 */
function agoText(at, now) {
  if (!at) return '—'
  const d = Math.max(0, now - at)
  if (d < 60 * 1000) return '刚刚'
  if (d < 60 * 60 * 1000) return Math.round(d / 60000) + ' 分钟前'
  if (d < DAY_MS) return Math.round(d / 3600000) + ' 小时前'
  return Math.round(d / DAY_MS) + ' 天前'
}

function bytesText(n) {
  const b = Number(n) || 0
  if (b < 1024) return b + ' B'
  if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB'
  return (b / (1024 * 1024)).toFixed(1) + ' MB'
}

/**
 * 面板文本：一行读数 + 一行规则 + 一行「能不能收」。
 *
 * 空目录也要说话：`0 个` 与「读不到」是两件事，前者是好消息，后者要人去看路径。
 */
export function reclaimText(plan, { now = Date.now(), applied = null } = {}) {
  if (!plan || plan.status === 'no-workspace') {
    return '会话账：拿不到工作区——这次没统计（不是「没有」）。'
  }
  if (plan.status === 'linked') {
    return `${plan.error}——这次会话账没统计，也一个都没挪。`
  }
  if (plan.status === 'error') {
    return `会话账：读不到 ${plan.root}（${plan.error}）——这次没统计。`
  }
  if (plan.status === 'no-dir') {
    return '会话账：这个工作区还没有 sessions/ 目录（meow 第一次给某个会话记账时才会建）——0 个文件。'
  }
  const head = `会话账：${comma(plan.scanned)} 个文件 · ${bytesText(plan.bytes)} · 最新 ${agoText(plan.newestAt, now)} / 最老 ${agoText(plan.oldestAt, now)}`
  if (plan.scanned === 0) return head + '\n  目录是空的。'
  const groupEntries = Object.entries(plan.groups).sort((a, b) => b[1] - a[1])
  const top = groupEntries
    .slice(0, 5)
    .map(([k, v]) => `${k}- ${comma(v)}`)
    .join(' / ')
  // [local-patch 2026-12-15 P289] 分组与失败明细截断都要报余量，别让前 5 组/前 3 条冒充全部。
  const groupMore = groupEntries.length > 5 ? `…还有 ${groupEntries.length - 5} 组没列（共 ${groupEntries.length} 组）` : ''
  const rule = `  规则：最近 ${plan.keepDays} 天或最近 ${comma(plan.maxFiles)} 个，取并集；24 小时内一律不动`
  const lines = [head, `  分组：${top}${groupMore}`, rule]
  if (applied) {
    const errorMore =
      applied.errors.length > 3 ? `…还有 ${applied.errors.length - 3} 个没列（共 ${applied.errors.length} 个）` : ''
    lines.push(
      `  已经挪走 ${comma(applied.moved)} 个 · ${bytesText(applied.bytes)} → ${applied.archive}` +
        (applied.skipped > 0 ? `（另有 ${comma(applied.skipped)} 个在算完之后不在了，跳过）` : '') +
        (applied.errors.length > 0 ? `；${applied.errors.length} 个没挪成：${applied.errors.slice(0, 3).join('；')}${errorMore}` : ''),
    )
    lines.push('  挪不是删：想退回来，把文件从 sessions-archive 挪回 sessions/ 即可。')
  } else if (plan.move.length > 0) {
    lines.push(
      `  可收：${comma(plan.move.length)} 个 · ${bytesText(plan.moveBytes)}（按最老先收，一个都还没动）`,
    )
    lines.push('  要真的收：memory_admin(action="snapshot", apply=true)——只移动，不删除。')
  } else {
    lines.push('  没有可收的：全部落在保留规则里。')
  }
  return lines.join('\n')
}
