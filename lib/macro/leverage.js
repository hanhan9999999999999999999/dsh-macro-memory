/**
 * [macro-fusion 0.58.0] 注入增益账（leverage）：这几百字到底换回了什么。
 *
 * 病：注入账（`action="inject"`）把「花了多少字」记得很清楚，却答不出**换回了什么**。
 * 于是调旋钮只能靠感觉：字数越压越短、条数越带越少，谁也说不清少掉的那部分是不是
 * 本来就没人读。库里其实一直有账——`read_count` 只在 `memory_read` 打开正文时 +1，
 * 引擎 0.58.0 起又把「注入当时的 read_count」写进 `picks=` 的第四段（`rc0`）：
 * 两者一减，就是「这批字后来真的被读了几次」。
 *
 * 三条口径（与 spend.js / injectledger.js 同一套自觉）：
 *  ① 这是**事后实测**，不是预测：只数已经发生的读，不猜「将来会不会读」。
 *     所以最近一轮通常还没被读——窗口给到 200 轮，别拿最后一轮下结论。
 *  ② `rc0` 缺席（0.57.2 及以前的日志）与 `rc0 = -1`（读不到库/缺列）都不进分母，
 *     单列一句说清「这几轮没有基线」——把缺数据读成 0 读，会把好条目冤枉成白花。
 *  ③ 同一个 id 在多轮各算各的：它可能第一轮被读了、第三轮又被读一次，
 *     面板算的是「条次」，不是「去重条数」；要按条目看，看末尾那三行。
 *
 * 纯读：库用 `openReadOnly` 打开，不建表、不迁移、不写一行。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { parseInjectLog } from './injectledger.js'
import { SNAPSHOT_LEVELS, openReadOnly } from './snapshot.js'

/** 出厂窗口：最近多少轮注入进账（0.58.0 起 `picks=` 才带基线）。 */
export const LEVERAGE_WINDOW_DEF = 200

const comma = (n) => Number(n).toLocaleString('en-US')

function numOf(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

/** 「一次读」对应的千字成本：reads / (chars/1000)，保留一位小数。 */
function etaText(reads, chars) {
  if (!(chars > 0)) return '—'
  return ((reads * 1000) / chars).toFixed(1)
}

/**
 * 从日志事件里摊出「条次」：每条都带注入时的 chars 与 read_count 基线。
 * @returns {{rows: object[], rounds: number, legacyTurns: number, legacyEntries: number, noBaseEntries: number}}
 */
export function leverageRows(events, { window = LEVERAGE_WINDOW_DEF } = {}) {
  const win = Math.min(2000, Math.max(1, numOf(window, LEVERAGE_WINDOW_DEF)))
  const hits = events.filter((e) => e.kind === 'hit' && e.hit === 'yes')
  const picked = hits.slice(-win)
  const rows = []
  let legacyTurns = 0
  let legacyEntries = 0
  let noBaseEntries = 0
  for (const e of picked) {
    let sawLegacy = false
    let sawBase = false
    for (const p of e.picks) {
      if (p.rc0 === null || p.rc0 === undefined) {
        legacyEntries += 1
        sawLegacy = true
        continue
      }
      if (p.rc0 < 0) {
        noBaseEntries += 1
        continue
      }
      rows.push({ id: p.id, level: p.level, chars: Math.max(0, numOf(p.chars)), rc0: p.rc0, at: e.at })
      sawBase = true
    }
    if (sawLegacy && !sawBase) legacyTurns += 1
  }
  return { rows, rounds: picked.length, legacyTurns, legacyEntries, noBaseEntries }
}

/**
 * 现库的 `read_count`。只查日志里出现过的 id，按层合并成一次 IN 查询。
 * 读不出来就返回 `{ counts: null, why }`——调用方据此说「读不到」，不编数。
 */
function countsFromDb(workspace, dir, rows) {
  let dbPath = ''
  try {
    dbPath = Meow.memoryDbPath(String(workspace ?? ''), String(dir || '.dsh-meow'))
  } catch {
    dbPath = ''
  }
  if (dbPath === '' || !existsSync(dbPath)) return { counts: null, why: '库不在（或被移到别处）' }
  const probe = openReadOnly(dbPath)
  if (probe.status !== 'ok') return { counts: null, why: probe.status === 'no-file' ? '库文件不在了' : (probe.error ?? '读不出来') }
  const byLevel = new Map()
  for (const r of rows) {
    const level = SNAPSHOT_LEVELS.includes(r.level) ? r.level : ''
    if (level === '') continue
    if (!byLevel.has(level)) byLevel.set(level, new Set())
    byLevel.get(level).add(r.id)
  }
  const counts = new Map()
  const missing = new Set()
  for (const [level, ids] of byLevel) {
    const all = [...ids]
    for (let i = 0; i < all.length; i += 100) {
      const chunk = all.slice(i, i + 100)
      const marks = chunk.map(() => '?').join(',')
      try {
        // 日志里只有 id 的前 8 位（引擎写日志时就这么截的），所以按前缀比，不能直接 id=?。
        const got = probe.db.prepare(`SELECT id, read_count FROM ${level} WHERE substr(id, 1, 8) IN (${marks})`).all(...chunk)
        for (const row of got) counts.set(String(row.id).slice(0, 8), Math.max(0, numOf(row.read_count)))
      } catch {
        for (const id of chunk) missing.add(id)
      }
    }
    for (const id of all) if (!counts.has(id)) missing.add(id)
  }
  return { counts, missing, why: '' }
}

/**
 * 面板正文。`counts` 可注入（探针用），生产走库。
 * @returns {{body: string, scope: string}}
 */
export function readLeveragePanel({ workspace, dir, config = {}, counts = null, now = Date.now() } = {}) {
  const win = Math.min(2000, Math.max(1, numOf(config.injectLeverageWindow, LEVERAGE_WINDOW_DEF)))
  const base = join(String(workspace ?? ''), String(dir || '.dsh-meow'))
  const parts = []
  for (const name of ['dream-debug.log.old', 'dream-debug.log']) {
    const file = join(base, name)
    if (!existsSync(file)) continue
    try {
      statSync(file)
      parts.push(readFileSync(file, 'utf8'))
    } catch {
      /* 这一段读不出来就当它没有；账照样用已经读到的算 */
    }
  }
  if (parts.length === 0) {
    return {
      body: `增益：还没有注入账（找的是 ${join(base, 'dream-debug.log')}），算不出「换回了什么」。`,
      scope: '',
    }
  }
  const { events } = parseInjectLog(parts.join('\n'))
  const { rows, rounds, legacyTurns, legacyEntries, noBaseEntries } = leverageRows(events, { window: win })
  if (rounds === 0) {
    return { body: `增益：最近 ${win} 轮里没有「真注入」的轮，先有注入才谈得上换回什么。`, scope: '' }
  }
  if (rows.length === 0) {
    const why =
      legacyEntries > 0
        ? `这 ${rounds} 轮的 \`picks=\` 还是三段式（0.57.2 及以前）：里面没有注入时的 read_count 基线（rc0）。`
        : `这 ${rounds} 轮没有可用的基线（rc0 = -1：注入时读不到库或缺 read_count 列）。`
    return {
      body: `增益：${why}\n跑一轮 0.58.0 之后的注入再看——基线是从那时起才记的，老日志补不出来。`,
      scope: `增益窗口 ${win} 轮`,
    }
  }

  let source = counts
  let missing = new Set()
  let dbWhy = ''
  if (!(source instanceof Map)) {
    const got = countsFromDb(workspace, dir, rows)
    source = got.counts
    missing = got.missing ?? new Set()
    dbWhy = got.why ?? ''
  }
  if (!(source instanceof Map)) {
    return {
      body:
        `增益：有 ${rows.length} 条次带基线，但现库读不出来（${dbWhy}）。\n` +
        '这一节要读 read_count，读不到就只报「读不到」——不拿 0 读冒充「没人读」。',
      scope: `增益窗口 ${win} 轮`,
    }
  }

  const byId = new Map()
  let chars = 0
  let reads = 0
  let entries = 0
  let readEntries = 0
  let unknown = 0
  for (const r of rows) {
    const cur = source.get(r.id)
    if (cur === undefined || missing.has(r.id)) {
      unknown += 1
      continue
    }
    const delta = Math.max(0, cur - r.rc0)
    entries += 1
    chars += r.chars
    reads += delta
    if (delta > 0) readEntries += 1
    const box = byId.get(r.id) ?? { id: r.id, level: r.level, times: 0, chars: 0, reads: 0, lastAt: 0 }
    box.times += 1
    box.chars += r.chars
    box.reads += delta
    if (r.at >= box.lastAt) box.lastAt = r.at
    byId.set(r.id, box)
  }
  if (entries === 0) {
    return {
      body: `增益：${rows.length} 条次的 id 在当前库里都查不到（被删/归档到别的库了？）——这一节不出数，也不猜。`,
      scope: `增益窗口 ${win} 轮`,
    }
  }

  const rate = Math.round((readEntries / entries) * 100)
  const lines = [
    `增益：最近 ${rounds} 轮里 ${entries} 条次共 ${comma(chars)} 字，之后真被读到 ${comma(reads)} 次` +
      `（η = ${etaText(reads, chars)} 次每千字）`,
    `- 覆盖：${entries} 条次里 ${readEntries} 条次之后被读过（${rate}%）；同一条在多轮各算一次，不是去重条数`,
  ]

  const list = [...byId.values()]
  const waste = list
    .filter((b) => b.reads === 0 && b.times >= 2)
    .sort((a, b) => b.chars - a.chars || b.times - a.times || a.id.localeCompare(b.id))
  const worth = list
    .filter((b) => b.reads > 0)
    .sort((a, b) => b.reads / Math.max(1, b.chars) - a.reads / Math.max(1, a.chars) || b.reads - a.reads || a.id.localeCompare(b.id))
  if (worth.length > 0) {
    lines.push(
      `- 最划算：${worth
        .slice(0, 3)
        .map((b) => `${b.id} ${b.times} 次注入 / ${comma(b.chars)} 字 → ${b.reads} 次读`)
        .join(' · ')}`,
    )
  }
  if (waste.length > 0) {
    lines.push(
      `- 白花（注入 ≥2 次、之后一次没读）：${waste
        .slice(0, 3)
        .map((b) => `${b.id} ${b.times} 次 / ${comma(b.chars)} 字`)
        .join(' · ')}${waste.length > 3 ? `（另有 ${waste.length - 3} 条）` : ''}`,
    )
    lines.push('  处方：先 memory_read 那条看全文，再决定压短、降 importance 还是归档——别按注入次数一刀切')
  }
  // 「这一窗一次读都没发生」与「有白花」是两件事：前者可能是窗口太靠前（读发生在更早那批），
  // 后者是条目本身没人要。两句都要说，别让一句盖掉另一句。
  if (reads === 0) {
    lines.push('- 这窗口里一次读都没发生：要么条目确实没用（压短或归档），要么窗口太靠前（读的是更早那批）——先把窗口调大再说')
  }
  if (unknown > 0) lines.push(`- 另有 ${unknown} 条次的 id 现在查不到（删了/换库了），不进分母`)
  if (legacyEntries > 0) lines.push(`- 另有 ${legacyEntries} 条次是老格式（没有 rc0 基线，${legacyTurns} 轮），不进分母`)
  if (noBaseEntries > 0) lines.push(`- 另有 ${noBaseEntries} 条次注入时读不到库（rc0=-1），不进分母`)
  lines.push('- 口径：读 = 之后真的 `memory_read` 打开过正文；注入当轮就被读的也算。每轮 `picks=` 最多 8 条，超出部分从没进过账')
  return { body: lines.join('\n'), scope: `增益窗口 ${win} 轮` }
}
