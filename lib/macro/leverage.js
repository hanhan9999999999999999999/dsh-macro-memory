/**
 * [macro-fusion 0.58.0] 注入增益账（leverage）：这几百字到底换回了什么。
 *
 * 病：注入账（`action="inject"`）把「花了多少字」记得很清楚，却答不出**换回了什么**。
 * 于是调旋钮只能靠感觉：字数越压越短、条数越带越少，谁也说不清少掉的那部分是不是
 * 本来就没人读。库里其实一直有账——`read_count` 只在 `memory_read` 打开正文时 +1，
 * 引擎 0.58.0 起又把「注入当时的 read_count」写进 `picks=` 的第四段（`rc0`）：
 * 两者一减，配合后续注入的基线，就能量出「这批字后来真的被读了几次」。
 *
 * 三条口径（与 spend.js / injectledger.js 同一套自觉）：
 *  ① 这是**事后实测**，不是预测：只数已经发生的读，不猜「将来会不会读」。
 *     所以最近一轮通常还没被读——窗口给到 200 轮，别拿最后一轮下结论。
 *  ② `rc0` 缺席（0.57.2 及以前的日志）与 `rc0 = -1`（读不到库/缺列）都不进分母，
 *     单列一句说清「这几轮没有基线」——把缺数据读成 0 读，会把好条目冤枉成白花。
 *  ③ 同一个 id 在多轮各算各的「条次」，但一次阅读只归一段：每轮量到下一次注入的基线，
 *     末次才量到现库值；不能拿同一个终值把历史上的阅读重复算给每一轮。要按条目看，看末尾那三行。
 *
 * 纯读：库用 `openReadOnly` 打开，不建表、不迁移、不写一行。
 */
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { parseInjectLog } from './injectledger.js'
import { SNAPSHOT_LEVELS, withReadOnly } from './snapshot.js'

/** 出厂窗口：最近多少轮注入进账（0.58.0 起 `picks=` 才带基线）。 */
export const LEVERAGE_WINDOW_DEF = 200

const comma = (n) => Number(n).toLocaleString('en-US')

function numOf(v, fallback = 0) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

// [local-patch 2026-12-16 P355] 日志里的 picks 只存 id8；隐藏账里可能是全 id 或短 id，
// 两种都要挡住，才能和注入账本（P139）的可见范围一致。
function hiddenIn(hidden, id) {
  if (hidden === null || hidden === undefined) return false
  const short = String(id ?? '')
  if (short === '') return false
  for (const one of hidden) {
    const key = String(one ?? '')
    if (key === '') continue
    if (key === short || key.slice(0, 8) === short || short.startsWith(key)) return true
  }
  return false
}

// [local-patch 2026-12-20 P646] 与 injectledger 的可见账同口径：空集/未传保持旧全量账。
function hasHiddenKeys(hidden) {
  if (hidden === null || hidden === undefined) return false
  if (!Array.isArray(hidden) && typeof hidden.has !== 'function') return false
  for (const one of hidden) if (String(one ?? '') !== '') return true
  return false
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
export function leverageRows(events, { window = LEVERAGE_WINDOW_DEF, hidden = null } = {}) {
  const win = Math.min(2000, Math.max(1, numOf(window, LEVERAGE_WINDOW_DEF)))
  const scoped = hasHiddenKeys(hidden)
  let filtered = false
  const hits = []
  for (const e of events) {
    if (e.kind !== 'hit' || e.hit !== 'yes') continue
    if (!scoped) {
      hits.push(e)
      continue
    }
    const picks = e.picks.filter((p) => {
      if (!hiddenIn(hidden, p.id)) return true
      filtered = true
      return false
    })
    if (picks.length > 0) hits.push({ at: e.at, picks })
  }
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
  return { rows, rounds: picked.length, legacyTurns, legacyEntries, noBaseEntries, scoped, filtered }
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
  // [local-patch 2026-12-20 P713] 只借自己打开的只读句柄，成功与查错路径都要归还，不能占住库文件。
  const probe = withReadOnly(dbPath, (db) => {
    const byLevel = new Map()
    for (const r of rows) {
      // [local-patch 2026-12-16 P373] 引擎写的是四段 picks，没有层名；空层名不能直接丢掉，
      // 要在七层里按前缀找唯一那条，撞车则归入 ambiguous。
      const level = SNAPSHOT_LEVELS.includes(r.level) ? r.level : '*'
      if (!byLevel.has(level)) byLevel.set(level, new Set())
      byLevel.get(level).add(r.id)
    }
    const counts = new Map()
    const missing = new Set()
    const ambiguous = new Set()
    for (const [level, ids] of byLevel) {
      const all = [...ids]
      const levels = level === '*' ? SNAPSHOT_LEVELS : [level]
      for (let i = 0; i < all.length; i += 100) {
        const chunk = all.slice(i, i + 100)
        const marks = chunk.map(() => '?').join(',')
        const found = new Map()
        let broke = false
        for (const lv of levels) {
          try {
            // 日志里只有 id 的前 8 位（引擎写日志时就这么截的），所以按前缀比，不能直接 id=?。
            const got = db.prepare(`SELECT id, read_count FROM ${lv} WHERE substr(id, 1, 8) IN (${marks})`).all(...chunk)
            for (const row of got) {
              const key = String(row.id).slice(0, 8)
              if (!found.has(key)) found.set(key, [])
              found.get(key).push(Math.max(0, numOf(row.read_count)))
            }
          } catch {
            broke = true
          }
        }
        for (const id of chunk) {
          const hits = found.get(id) ?? []
          if (hits.length === 1 && !broke) counts.set(id, hits[0])
          else if (hits.length > 1) ambiguous.add(id)
          else missing.add(id)
        }
      }
    }
    return { counts, missing, ambiguous, why: '' }
  })
  if (probe.status !== 'ok') return { counts: null, why: probe.status === 'no-file' ? '库文件不在了' : (probe.error ?? '读不出来') }
  return probe.value
}

/**
 * 面板正文。`counts` 可注入（探针用），生产走库。
 * @returns {{body: string, scope: string}}
 */
export function readLeveragePanel({ workspace, dir, config = {}, counts = null, now = Date.now(), hidden = null } = {}) {
  const win = Math.min(2000, Math.max(1, numOf(config.injectLeverageWindow, LEVERAGE_WINDOW_DEF)))
  const base = join(String(workspace ?? ''), String(dir || '.dsh-meow'))
  const parts = []
  const errors = []
  for (const name of ['dream-debug.log.old', 'dream-debug.log']) {
    const file = join(base, name)
    if (!existsSync(file)) continue
    try {
      // [local-patch 2026-12-20 P706] 读失败不能当成没日志或静默少算；部分可读只按读到的算，并明确示警。
      statSync(file)
      parts.push(readFileSync(file, 'utf8'))
    } catch (err) {
      errors.push(`${name}：${String(err?.code || err?.message || err)}`)
    }
  }
  if (parts.length === 0) {
    if (errors.length === 0) {
      return {
        body: `增益：还没有注入账（找的是 ${join(base, 'dream-debug.log')}），算不出「换回了什么」。`,
        scope: '',
      }
    }
    return {
      body: `增益：工作区的注入日志读不出来（${errors.join('；')}）——没读到就不编「换回了什么」，也别把它当成没有注入。`,
      scope: '',
    }
  }
  const unreadableNote = errors.length > 0
    ? `另有 ${errors.length} 份日志读不出来（${errors.join('；')}）；这里只按读得到的部分算，不把省略读成没有。`
    : ''
  const withNote = (body, scope) => (unreadableNote === '' ? { body, scope } : { body: `${body}\n${unreadableNote}`, scope })
  const { events } = parseInjectLog(parts.join('\n'))
  const { rows, rounds, legacyTurns, legacyEntries, noBaseEntries, scoped, filtered } = leverageRows(events, { window: win, hidden })
  const scope = `增益窗口 ${win} 轮${scoped ? '（仅可见按条记录）' : ''}`
  if (rounds === 0) {
    if (scoped) {
      return withNote('增益：可见范围内没有带可核对条次的注入记录——可能真的没有注入，也可能记录不在你的可见范围；省略不等于没发生。', scope)
    }
    return withNote(`增益：最近 ${win} 轮里没有「真注入」的轮，先有注入才谈得上换回什么。`, '')
  }
  if (rows.length === 0) {
    const why =
      legacyEntries > 0
        ? `这 ${rounds} 轮的 \`picks=\` 还是三段式（0.57.2 及以前）：里面没有注入时的 read_count 基线（rc0）。`
        : `这 ${rounds} 轮没有可用的基线（rc0 = -1：注入时读不到库或缺 read_count 列）。`
    return withNote(`增益：${why}\n跑一轮 0.58.0 之后的注入再看——基线是从那时起才记的，老日志补不出来。`, scope)
  }

  let source = counts
  let missing = new Set()
  let ambiguous = new Set()
  let dbWhy = ''
  if (!(source instanceof Map)) {
    const got = countsFromDb(workspace, dir, rows)
    source = got.counts
    missing = got.missing ?? new Set()
    ambiguous = got.ambiguous ?? new Set()
    dbWhy = got.why ?? ''
  }
  if (!(source instanceof Map)) {
    return withNote(
      `增益：有 ${rows.length} 条次带基线，但现库读不出来（${dbWhy}）。\n` +
        '这一节要读 read_count，读不到就只报「读不到」——不拿 0 读冒充「没人读」。',
      scope,
    )
  }

  const byId = new Map()
  let chars = 0
  let reads = 0
  let entries = 0
  let readEntries = 0
  let unknown = 0
  let ambiguousRows = 0
  // P644：rc0 是注入当时的累计读次数。对同一条，越过后续的 rc0 才算这一轮的增量；
  // 末次才减现库值。反向扫一遍找各条的下一个观察值，回退按 0 计，不把后来的读倒灌给旧轮。
  const known = (r) => {
    const cur = source.get(r.id)
    return cur !== undefined && !missing.has(r.id) && !ambiguous.has(r.id)
  }
  const deltas = new Array(rows.length)
  const nextRc0 = new Map()
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const r = rows[i]
    if (!known(r)) continue
    const end = nextRc0.has(r.id) ? nextRc0.get(r.id) : source.get(r.id)
    deltas[i] = Math.max(0, end - r.rc0)
    nextRc0.set(r.id, r.rc0)
  }
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i]
    if (!known(r)) {
      unknown += 1
      if (ambiguous.has(r.id)) ambiguousRows += 1
      continue
    }
    const delta = deltas[i]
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
    const why =
      ambiguousRows > 0
        ? `${rows.length} 条次里有 ${ambiguousRows} 条次因 8 位短 id 撞车（日志没记层名，分不清是哪条）——这一节不出数，也不猜。`
        : `${rows.length} 条次的 id 在当前库里都查不到（被删/归档到别的库了？）——这一节不出数，也不猜。`
    return withNote(`增益：${why}`, scope)
  }

  const rate = Math.round((readEntries / entries) * 100)
  const lines = [
    `增益：最近 ${rounds} 轮里 ${entries} 条次共 ${comma(chars)} 字，之后真被读到 ${comma(reads)} 次` +
      `（η = ${etaText(reads, chars)} 次每千字）`,
    `- 覆盖：${entries} 条次里 ${readEntries} 条次之后被读过（${rate}%）；同条多轮按相邻注入基线分段，一次读增量只归一轮，条次不是去重条数`,
  ]

  const list = [...byId.values()]
  const waste = list
    .filter((b) => b.reads === 0 && b.times >= 2)
    .sort((a, b) => b.chars - a.chars || b.times - a.times || a.id.localeCompare(b.id))
  const worth = list
    .filter((b) => b.reads > 0)
    .sort((a, b) => b.reads / Math.max(1, b.chars) - a.reads / Math.max(1, a.chars) || b.reads - a.reads || a.id.localeCompare(b.id))
  if (worth.length > 0) {
    // [local-patch 2026-12-15 P286] 只列前 3 条时要像白花一样报余量，别让读者以为只有 3 条。
    lines.push(
      `- 最划算：${worth
        .slice(0, 3)
        .map((b) => `${b.id} ${b.times} 次注入 / ${comma(b.chars)} 字 → ${b.reads} 次读`)
        .join(' · ')}${worth.length > 3 ? `（另有 ${worth.length - 3} 条）` : ''}`,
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
  if (unknown > 0) lines.push(`- 另有 ${unknown} 条次的 id 现在归属不明（删了/换库了，或 8 位短 id 撞车），不进分母`)
  if (legacyEntries > 0) lines.push(`- 另有 ${legacyEntries} 条次是老格式（没有 rc0 基线，${legacyTurns} 轮），不进分母`)
  if (noBaseEntries > 0) lines.push(`- 另有 ${noBaseEntries} 条次注入时读不到库（rc0=-1），不进分母`)
  lines.push('- 口径：读 = 之后真的 `memory_read` 打开过正文；注入当轮就被读的也算。每轮 `picks=` 最多 8 条，超出部分从没进过账')
  if (scoped && filtered) lines.push('- 口径：这里的轮数、条次、字数与阅读增量只统计当前可见的按条记录；不在你的可见范围或无法归属的记录已略去、未计入，省略不等于没发生。')
  return withNote(lines.join('\n'), scope)
}
