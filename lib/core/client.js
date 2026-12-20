/**
 * core 的共享层客户端（PLAN 第 5、6 节 / P1-1 / U7 / U9）。
 *
 * 三档模式：
 *   standalone  没有 `serve.json`（没装服务）→ 直连本地库，一切照旧
 *   shared      `serve.json` 在、探得通 → 读写都交给服务（它是唯一写连接）
 *   readonly    `serve.json` 在、探不通（服务被 kill 了 / 还没起来）→ 不写库，
 *               这一条先落 `pending.jsonl`，服务回来自动补交
 *
 * 「探不通也排队」而不是「探不通就自己写」，是因为：有 `serve.json` 说明这台机器
 * 上**本来**有个单写者，两个写者同时开库才是真正会丢数据的那种坏。宁可让用户
 * 多敲一次 `macro-memory serve`，也不让两条连接各写一半。
 *
 * 只有一条例外：令牌对不上（`401`）→ 当成「这不是我们的服务」，回落直连。
 * 否则换个用户、换个 dataDir 的旧 `serve.json` 会把整台机器锁成只读。
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { readJsonl } from '../macro/store.js'
import { appendLine } from './jsonl.js'
import { isWindows } from '../macro/platform.js'

/** 服务发现文件（与数据目录同级，跟着 dataDir 隔离——探针各用各的临时目录）。 */
export const SERVE_FILE = 'serve.json'
/** 服务不通时待补交的写队列：一行一条 JSON，先来先补。 */
export const PENDING_FILE = 'pending.jsonl'
/** 探测超时：本机回环，300 ms 还没应就算不通。 */
const PROBE_TIMEOUT_MS = 300
/** 正常调用超时：写一条记忆不该慢过这个数。 */
const CALL_TIMEOUT_MS = 30000
/** `requestId` 记忆上限：服务端去重窗口，够覆盖一次重连的重发量。 */
export const DEDUP_WINDOW = 5000
/** 补交尝试上限：同一行连续失败这么多次就转死信，不再无限重试。 */
const FLUSH_MAX_ATTEMPTS = 5
/** 死信文件：补交彻底失败（或服务端明确拒写）的行留在这里，供人工核对。 */
export const DEAD_FILE = 'pending.dead.jsonl'
/**
 * 只读工具：服务失联时不该进补交队列——重放一次检索没有意义，
 * 而且会把队列撑大、让真正的写入排在后面（0.60.0 审计 D）。
 */
const READONLY_TOOLS = new Set(['memory_search', 'memory_read', 'memory_graph', 'memory_project', 'memory_audit'])

export function serveFilePath(dataDir) {
  return path.join(dataDir, SERVE_FILE)
}

export function pendingFilePath(dataDir) {
  return path.join(dataDir, PENDING_FILE)
}

// [local-patch 2026-12-17 P481] 补交队列的读-改-写要串行：补交在等网络时别处新排的写不能被旧快照覆盖。
const PENDING_LOCK_WAIT_MS = 2000
const PENDING_LOCK_STALE_MS = 10000
function withPendingQueueLock(dataDir, fn, onBusy = () => null) {
  const lock = `${pendingFilePath(dataDir)}.lock`
  const token = `${process.pid}:${Date.now().toString(36)}:${crypto.randomBytes(6).toString('hex')}`
  const started = Date.now()
  let fd = null
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true })
  } catch {}
  while (fd === null) {
    try {
      const opened = fs.openSync(lock, 'wx')
      try {
        fs.writeFileSync(opened, token, 'utf8')
        fd = opened
      } catch {
        try {
          fs.closeSync(opened)
        } catch {}
        try {
          fs.rmSync(lock, { force: true })
        } catch {}
      }
    } catch {
      try {
        if (Date.now() - fs.statSync(lock).mtimeMs > PENDING_LOCK_STALE_MS) {
          const before = fs.readFileSync(lock, 'utf8')
          const stale = `${lock}.stale.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}`
          if (fs.readFileSync(lock, 'utf8') === before) {
            fs.renameSync(lock, stale)
            try {
              fs.rmSync(stale, { force: true })
            } catch {}
            continue
          }
        }
      } catch {}
    }
    if (fd !== null) break
    if (Date.now() - started > PENDING_LOCK_WAIT_MS) return onBusy()
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 15)
  }
  try {
    return fn()
  } finally {
    try {
      fs.closeSync(fd)
    } catch {}
    try {
      if (fs.readFileSync(lock, 'utf8') === token) fs.rmSync(lock, { force: true })
    } catch {}
  }
}

function pendingKeyOfLine(item) {
  return typeof item?.requestId === 'string' && item.requestId !== ''
    ? `id:${item.requestId}`
    : `raw:${JSON.stringify(item ?? null)}`
}

function writePendingFile(dataDir, items) {
  const file = pendingFilePath(dataDir)
  if (items.length === 0) {
    fs.rmSync(file, { force: true })
    return
  }
  const tmp = `${file}.${process.pid}.${Date.now().toString(36)}.${Math.random().toString(36).slice(2, 8)}.tmp`
  fs.writeFileSync(tmp, items.map((it) => JSON.stringify(it)).join('\n') + '\n', 'utf8')
  try {
    fs.renameSync(tmp, file)
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {}
    throw err
  }
}

/** 读 `serve.json`；没有、坏掉、不是对象一律 null（坏文件不该让整个进程起不来）。 */
export function readServeInfo(dataDir) {
  try {
    const raw = fs.readFileSync(serveFilePath(dataDir), 'utf8')
    const info = JSON.parse(raw)
    if (!info || typeof info !== 'object') return null
    if (typeof info.token !== 'string' || info.token.length < 8) return null
    if (typeof info.url !== 'string' && typeof info.socketPath !== 'string') return null
    return info
  } catch {
    return null
  }
}

export function writeServeInfo(dataDir, info, opts = {}) {
  // publish=false：不落发现文件（管理界面临时起的服务没有资格换掉别人的 serve.json）。
  if (opts.publish === false) return null
  fs.mkdirSync(dataDir, { recursive: true })
  const file = serveFilePath(dataDir)
  // 先写临时文件再 rename：别的进程任何时刻读到的要么是旧内容、要么是完整新内容，
  // 不会读到写了一半的 JSON（发现文件坏掉表现为「服务明明活着却探不到」）。
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(info, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    fs.renameSync(tmp, file)
  } catch (err) {
    try {
      fs.rmSync(tmp, { force: true })
    } catch {
      // 清不掉临时文件不影响被发现文件写失败这件事
    }
    throw err
  }
  if (!isWindows()) {
    try {
      fs.chmodSync(file, 0o600)
    } catch {
      // 文件系统不支持 chmod 时不算失败（Windows 挂载盘、某些网络盘）
    }
  }
  return file
}

/** 只在 token 对得上时删——别把别人（另一个 dataDir/用户）的发现文件撤了。 */
export function removeServeInfo(dataDir, token) {
  const info = readServeInfo(dataDir)
  if (!info) return false
  if (typeof token === 'string' && token.length > 0 && info.token !== token) return false
  try {
    fs.unlinkSync(serveFilePath(dataDir))
    return true
  } catch {
    return false
  }
}

export function makeRequestId() {
  return `${process.pid.toString(36)}-${Date.now().toString(36)}-${crypto.randomBytes(4).toString('hex')}`
}

/** UDS 连不上时可以安全回退 TCP 的错误码：都是「这一条路不通」，不是业务错。 */
const UDS_FALLBACK_CODES = new Set(['ENOENT', 'ECONNREFUSED', 'EACCES', 'ENOTSOCK', 'EPERM', 'EINVAL', 'ENAMETOOLONG'])

/** 一次 HTTP 往返（不含选路）。 */
function requestOnce(options, payload) {
  return new Promise((resolve, reject) => {
    let settled = false
    const ok = (value) => {
      if (settled) return
      settled = true
      resolve(value)
    }
    const fail = (err) => {
      if (settled) return
      settled = true
      reject(err)
    }
    const req = http.request(options, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      // [local-patch 2026-12-16 P427] 服务在响应中途断开时 req 不会报错，res 也收不到 end；
      // 旧实现只等 end，Promise 会永远挂着，连 timeout 都不会再触发。
      res.on('aborted', () => fail(new Error('响应中途断开')))
      res.on('error', fail)
      res.on('close', () => {
        if (!res.complete) fail(new Error('响应中途断开'))
      })
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try {
          json = text.length > 0 ? JSON.parse(text) : null
        } catch {
          json = null
        }
        ok({ status: res.statusCode ?? 0, text, json })
      })
    })
    req.on('timeout', () => {
      req.destroy(new Error(`超时（${options.timeout} ms）`))
    })
    req.on('error', fail)
    if (payload) req.write(payload)
    req.end()
  })
}

/**
 * 一次 HTTP 往返。Windows 走 `url`（127.0.0.1）；Unix 优先 `socketPath`，
 * UDS 这条路不通（socket 被删、权限变了、路径超长）时自动回退到同一份 serve.json 里的 TCP。
 */
export function request(info, method, urlPath, body, opts = {}) {
  const timeout = Number(opts.timeout ?? CALL_TIMEOUT_MS)
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8')
  const headers = {
    authorization: `Bearer ${info.token}`,
    accept: 'application/json',
  }
  if (payload) {
    headers['content-type'] = 'application/json'
    headers['content-length'] = String(payload.length)
  }
  const base = { method, path: urlPath, headers, timeout }
  const tcpOptions = () => {
    const u = new URL(info.url)
    return { ...base, host: u.hostname, port: Number(u.port || 80) }
  }
  const hasTcp = typeof info.url === 'string' && info.url.length > 0
  const useUds = !isWindows() && typeof info.socketPath === 'string' && info.socketPath.length > 0
  if (!useUds) return requestOnce(tcpOptions(), payload)
  return requestOnce({ ...base, socketPath: info.socketPath }, payload)
    .catch((err) => {
      if (!hasTcp || !UDS_FALLBACK_CODES.has(err?.code)) throw err
      return requestOnce(tcpOptions(), payload)
    })
    // 401 也算「这条路不是我们的」：同一路径上可能蹲着另一个实例的 socket（12-11 CI：
    // UDS 回 401「token 不对」，同一份发现文件走 TCP 回 200）。令牌是不是真的不对，
    // 要拿同一份发现文件再问 TCP 一次才算数——否则一条被别人占住的路会把整台机器判成只读。
    .then((res) => (res.status === 401 && hasTcp ? requestOnce(tcpOptions(), payload) : res))
}

/**
 * 探一次服务：`/stats` 回 200 才算通。
 * @returns {Promise<{mode:'standalone'|'shared'|'stale', info?:object, stats?:object, reason?:string}>}
 */
export async function discover(dataDir) {
  const info = readServeInfo(dataDir)
  if (!info) return { mode: 'standalone', reason: 'no-serve-json' }
  try {
    const res = await request(info, 'GET', '/stats', undefined, { timeout: PROBE_TIMEOUT_MS })
    // 401 = 发现文件里的 token 与在跑的服务对不上（换过 token / 拷贝过目录）。
    // 不许当 standalone：那样本进程会自己开库写，同一份库两个写者、计数互不可见。
    // 归到 stale（→ readonly）并保留 unauthorized 这个原因，让上层给出可修的说法。
    if (res.status === 401) return { mode: 'stale', info, reason: 'unauthorized' }
    if (res.status !== 200 || !res.json) return { mode: 'stale', info, reason: `stats ${res.status}` }
    return { mode: 'shared', info, stats: res.json }
  } catch (err) {
    return { mode: 'stale', info, reason: String(err?.message ?? err) }
  }
}

// ── 待补交队列 ────────────────────────────────────────────────────────────────

/** 待补交项的内容指纹：同一笔写重复离线时只留一条（requestId 也沿用最早那条）。 */
function pendingKeyOf(item) {
  const stable = (value) => {
    if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
    if (value && typeof value === 'object') {
      return `{${Object.keys(value)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
        .join(',')}}`
    }
    return JSON.stringify(value ?? null)
  }
  // 归属也算指纹的一部分：两个 agent 在同一个 cwd 写下同样的内容，是两笔写入，
  // 不能因为参数一样就少写一笔（回执里的 owner 也会张冠李戴）。
  return stable([item.cwd ?? null, item.tool ?? '', item.args ?? null, item.agent ?? null, item.session ?? null])
}

export function enqueuePending(dataDir, item) {
  try {
    return withPendingQueueLock(dataDir, () => {
      // 服务失联时用户可能反复点同一个动作：每点一次都排一条、各带一个新 requestId，
      // 服务回来后就会被当成多笔不同的写。同一 cwd + 工具 + 参数只留最早那条。
      const key = pendingKeyOf(item)
      const same = readPending(dataDir).find((it) => pendingKeyOf(it) === key)
      if (same) return true
      return appendLine(pendingFilePath(dataDir), JSON.stringify(item)).ok === true
    }, () => false)
  } catch {
    return false
  }
}

export function readPending(dataDir) {
  // 逐行解析只许有一份（doctor 的「jsonl 逐行解析没有第二份」盯着这条）：
  // 这里直接借 store.js 的读法——空行跳过、坏行丢掉、文件不在就空。
  return readJsonl(pendingFilePath(dataDir)).filter(
    (item) => item && typeof item === 'object' && typeof item.tool === 'string',
  )
}

/** 整份重写（原子替换），补交失败的行留下。 */
export function rewritePending(dataDir, items) {
  try {
    withPendingQueueLock(dataDir, () => writePendingFile(dataDir, items), () => false)
  } catch {
    // 写不回去也不能崩：队列是尽力而为
  }
}

export function pendingCount(dataDir) {
  return readPending(dataDir).length
}

/**
 * [local-patch 2026-12-13 P78] 死信只有写、没有读：一行进了 pending.dead.jsonl 之后，
 * 没有任何回执、面板或 doctor 提过它 —— 用户以为「排进队列会补交」，其实那次写已经没了。
 */
export function deadLetterCount(dataDir) {
  return readJsonl(path.join(dataDir, DEAD_FILE)).length
}

function deadLetterNote(dataDir, count) {
  return (
    `\n\n另有 ${count} 笔补交彻底失败（服务端拒写，或重试 ${FLUSH_MAX_ATTEMPTS} 次仍不行），` +
    `已经移进 ${path.join(dataDir, DEAD_FILE)}：不会自动重试，也不会自己写进库。` +
    '确认内容还要，就重新提交一次；不要了可以直接删掉那个文件。'
  )
}

/**
 * 死信：补交彻底失败、或服务端明确拒写的行，按原样追加到 `pending.dead.jsonl`。
 * 留着是为了「不静默丢数据」，也方便事后核对到底哪一条没写进去。
 */
export function appendDeadLetter(dataDir, item) {
  try {
    fs.mkdirSync(dataDir, { recursive: true })
    return appendLine(path.join(dataDir, DEAD_FILE), JSON.stringify(item)).ok === true
  } catch {
    return false
  }
}

/**
 * 只读工具在服务失联时的回执（0.60.1 · AUDIT D）。
 * 检索/读取排队重放没有意义：结果会过期，队列还会挡住真正的写。所以不排队、不写库，只说真话。
 */
export function readOnlyOfflineText(info) {
  const where = typeof info?.url === 'string' ? info.url : info?.socketPath ?? '服务'
  return [
    `服务连不上（${where}，pid ${info?.pid ?? '?'}），**这次没有查到**（只读操作，不写库、也不进补交队列）。`,
    '',
    '等 `macro-memory serve` 回来后重试这一次调用即可；记忆库没有任何改动。',
  ].join('\n')
}

/**
 * 把待补交的写补上。服务端按 `requestId` 去重，所以「补交时其实已经写进去了」
 * 不会变成两条——这也是队列里必须存原始 id 的原因。
 *
 * [0.60.1 · AUDIT E] 服务端把「执行失败」也包在 HTTP 200 里（serve.js 的 catch），
 * 旧逻辑只看状态码，会把失败当成功从队列删掉——那是真的丢写。现在按 `ok` 判，
 * 拒写（refused）直接归死信，其余累积 attempts，到上限也归死信，不再无限重试。
 * @returns {Promise<{sent:number, left:number, failed:number, refused:number, dead:number}>}
 */
export async function flushPending(dataDir, info) {
  const items = readPending(dataDir)
  if (items.length === 0) return { sent: 0, left: 0, failed: 0, refused: 0, dead: 0, delivered: new Map() }
  const left = []
  const delivered = new Map()
  const removeKeys = new Set()
  const replacements = new Map()
  let sent = 0
  let refused = 0
  let dead = 0
  for (const item of items) {
    const key = pendingKeyOfLine(item)
    let res = null
    let netError = ''
    try {
      res = await request(info, 'POST', '/call', {
        requestId: item.requestId,
        tool: item.tool,
        args: item.args ?? {},
        cwd: item.cwd,
        agent: item.agent,
        session: item.session,
      })
    } catch (err) {
      netError = String(err?.message ?? err)
    }
    const body = res && res.json
    if (res && res.status === 200 && body && body.ok === true && body.refused !== true) {
      sent += 1
      removeKeys.add(key)
      // 留下回执：调用方刚重试的那一笔如果正好在队列里，直接复用它，别再发一次。
      delivered.set(item.requestId, body)
      continue
    }
    const attempts = (Number(item.attempts) || 0) + 1
    const record = {
      ...item,
      attempts,
      lastTriedAt: Date.now(),
      lastError: body && body.error ? String(body.error) : netError || (res ? `status ${res.status}` : 'request-failed'),
    }
    // 拒写（信任门/版本门/schema 门）是稳定结论：重试不会变，直接归死信。
    if (body && body.refused === true) {
      refused += 1
      if (appendDeadLetter(dataDir, record)) {
        dead += 1
        removeKeys.add(key)
      } else {
        left.push(record)
        replacements.set(key, record)
      }
      continue
    }
    if (attempts >= FLUSH_MAX_ATTEMPTS) {
      if (appendDeadLetter(dataDir, record)) {
        dead += 1
        removeKeys.add(key)
      } else {
        left.push(record)
        replacements.set(key, record)
      }
      continue
    }
    left.push(record)
    replacements.set(key, record)
  }
  // [local-patch 2026-12-17 P481] 只按 requestId 摘掉这次确实处理完/已转死信的条目，
  // 并更新失败重试计数；等待网络期间别人新排进来的写入原样保留。
  try {
    withPendingQueueLock(dataDir, () => {
      const live = readPending(dataDir)
      const out = []
      const seen = new Set()
      for (const entry of live) {
        const key = pendingKeyOfLine(entry)
        if (removeKeys.has(key) || seen.has(key)) continue
        seen.add(key)
        out.push(replacements.has(key) ? replacements.get(key) : entry)
      }
      writePendingFile(dataDir, out)
    }, () => false)
  } catch {
    // 写不回去也不能崩：队列是尽力而为
  }
  return { sent, left: left.length, failed: left.length, refused, dead, delivered }
}

// ── 给引擎用的那一层 ─────────────────────────────────────────────────────────

const MODE_NOTE = {
  standalone: '直连本地库',
  shared: '读写都走服务（唯一写连接）',
  readonly: '服务不在了：这次没写进库，先排队等补交',
}

export function modeNote(mode) {
  return MODE_NOTE[mode] ?? mode
}

/** 服务不通时的回执：说清「没写进去」「排在第几条」「怎么补」。 */
export function offlineText(info, queuedCount, dataDir) {
  const where = typeof info?.url === 'string' ? info.url : info?.socketPath ?? '服务'
  return [
    `服务连不上（${where}，pid ${info?.pid ?? '?'}），**这次没有写进库**。`,
    `已经排进待补交队列：${path.join(dataDir, PENDING_FILE)} 现在第 ${queuedCount} 条。`,
    '',
    '三条路，挑一条：',
    '  1. `macro-memory serve` 起服务——下次调用会自动补交（服务端按 requestId 去重，不会写两遍）；',
    '  2. 直接再调一次同一件事，服务在的话先补交再执行；',
    '  3. `macro-memory detach` 认输，回到直连模式（之后写库由本进程负责）。',
  ].join('\n')
}

function offlineQueueFailText(info) {
  const where = typeof info?.url === 'string' ? info.url : info?.socketPath ?? '服务'
  return [
    `服务连不上（${where}，pid ${info?.pid ?? '?'}），**这次没有写进库**。`,
    '待补交队列这次也没排上（队列正被另一个进程占用，或队列文件写不进去）。',
    '',
    '这次写入没有进队列，不会自动补交；等队列恢复后重新调用同一件事。',
  ].join('\n')
}

function backlogQueueFailText(info, left) {
  const where = typeof info?.url === 'string' ? info.url : info?.socketPath ?? '服务'
  return [
    `服务是通的（${where}），但待补交队列里还有 ${left} 条旧写入没补成功。`,
    '同时这次写入也没排进待补交队列（队列正被另一个进程占用，或队列文件写不进去）。',
    '',
    '**这次没有执行，也不会自动补交**；等队列恢复后再重新调用。',
  ].join('\n')
}

/** 队列还有旧账没补完时的回执：服务是通的，但这次写入不许抢跑。 */
export function backlogText(info, queuedCount, dataDir, left) {
  const where = typeof info?.url === 'string' ? info.url : info?.socketPath ?? '服务'
  return [
    `服务是通的（${where}），但待补交队列里还有 ${left} 条旧写入没补成功。`,
    `为避免旧写入晚到、覆盖这次的新内容，**这次没有执行**，已经排进队尾：${path.join(dataDir, PENDING_FILE)} 现在第 ${queuedCount} 条。`,
    '',
    '等旧账补交成功（或转死信）后，下次调用会按顺序补上；死信清单见 `macro-memory doctor`。',
  ].join('\n')
}

/**
 * 引擎的共享层入口：`standalone` 就返回 `{mode:'standalone'}` 让调用方直连，
 * 否则直接把结果（或只读回执）交给上层。
 */
export async function sharedCall({ dataDir, tool, args, cwd, agentId, sessionId }) {
  const found = await discover(dataDir)
  if (found.mode === 'standalone') return { mode: 'standalone', reason: found.reason }
  const info = found.info
  // [0.60.1 · AUDIT D] 只读工具失联时不排队：重放一次检索没有意义，还会把队列撑大，
  // 让真正的写入排在后面。写工具照旧排队等补交。
  const readonly = READONLY_TOOLS.has(String(tool ?? ''))
  const queueIt = (requestId, error) => {
    if (readonly) return false
    return enqueuePending(dataDir, {
      requestId,
      tool,
      args,
      cwd,
      agent: agentId,
      session: sessionId,
      at: Date.now(),
      error,
    })
  }
  const offline = (reason, requestId, error) => {
    const enqueued = queueIt(requestId, error)
    const queued = enqueued ? pendingCount(dataDir) : 0
    return {
      mode: 'readonly',
      refused: true,
      queued: enqueued,
      reason,
      requestId,
      text: readonly ? readOnlyOfflineText(info) : enqueued ? offlineText(info, queued, dataDir) : offlineQueueFailText(info),
      value: null,
    }
  }
  if (found.mode === 'stale') {
    // 「服务不在」与「服务在、但我的令牌不对」是两种事：后者的处置是重写发现文件或重启 serve，
    // 按「serve 挂了」说会把人引到错误的方向（本进程也绝不因此自己开库）。
    if (found.reason === 'unauthorized') {
      return {
        mode: 'readonly',
        refused: true,
        queued: false,
        reason: 'unauthorized',
        text:
          `发现文件里的令牌与在跑的 serve 对不上（${info?.url || info?.socketPath || '未知地址'}）。` +
          '为避免同一份库出现两个写者，这次没有自己开库：确认要换令牌就停掉旧 serve（或删掉 serve.json 让它下次启动重写），再重试。',
        value: null,
      }
    }
    return offline('serve-down', makeRequestId(), found.reason)
  }
  const requestId = makeRequestId()
  // [0.60.2 · P1] 先补交更早的写入，再发当前这一笔。旧逻辑反着来：当前写先落库，
  // 队列里的旧写随后补上，于是一次 update 会被旧内容覆盖，append 也会倒序。
  let flushed = 0
  let deadNote = ''
  const backlog = pendingCount(dataDir)
  const samePending =
    backlog > 0
      ? readPending(dataDir).find(
          (it) => pendingKeyOf(it) === pendingKeyOf({ tool, args, cwd, agent: agentId, session: sessionId }),
        )
      : null
  if (backlog > 0) {
    const done = await flushPending(dataDir, info)
    flushed = done.sent
    if (done.dead > 0) deadNote = deadLetterNote(dataDir, done.dead)
    // 用户「再点一次同一件事」时，刚才补交的其实就是这一笔：复用它的回执，别再写第二遍。
    if (samePending && samePending.requestId && done.delivered.has(samePending.requestId)) {
      const body = done.delivered.get(samePending.requestId)
      return {
        mode: 'shared',
        requestId: samePending.requestId,
        text: (body.text ?? '') + deadNote,
        value: body.value ?? null,
        deduped: body.deduped === true,
        flushed,
      }
    }
    // 旧账没清完：当前写如果抢跑，稍后旧账补上仍会覆盖它。写入排到队尾，等下一轮。
    if (!readonly && done.left > 0) {
      const enqueued = queueIt(requestId, `队列还有 ${done.left} 条没补交成功`)
      return {
        mode: 'readonly',
        refused: true,
        queued: enqueued,
        reason: 'pending-left',
        text: enqueued
          ? backlogText(info, pendingCount(dataDir), dataDir, done.left) + deadNote
          : backlogQueueFailText(info, done.left) + deadNote,
        value: null,
        flushed,
      }
    }
  }
  let res
  try {
    res = await request(info, 'POST', '/call', {
      requestId,
      tool,
      args,
      cwd,
      agent: agentId,
      session: sessionId,
    })
  } catch (err) {
    return offline('serve-down', requestId, String(err?.message ?? err))
  }
  if (res.status === 401) {
    return {
      mode: 'readonly',
      refused: true,
      queued: false,
      reason: 'unauthorized',
      text:
        `服务拒绝了这次请求的令牌（${info?.url || info?.socketPath || '未知地址'}，401）。` +
        '这次没有自己开库，避免同一份库出现两个写者；确认 serve 的令牌后再重试。',
      value: null,
    }
  }
  if (res.status !== 200 || !res.json) {
    return offline(`serve-${res.status}`, requestId, `status ${res.status}`)
  }
  // 服务端把执行失败也包在 200 里：这里必须如实回执，别把错误当「空结果」返回。
  if (res.json.ok === false) {
    return {
      mode: 'shared',
      requestId,
      failed: true,
      text: res.json.error ? `服务端执行失败：${res.json.error}` : '服务端执行失败（未给原因）',
      value: null,
    }
  }
  return {
    mode: 'shared',
    requestId,
    text: (res.json.text ?? '') + deadNote,
    value: res.json.value ?? null,
    refused: res.json.refused === true,
    deduped: res.json.deduped === true,
    flushed,
  }
}
