/**
 * [macro-fusion 0.2.138] 取代链可视：一条记忆现在处在链上的哪个位置。
 *
 * 为什么要有这个：0.2.117 起 supersedes 会把旧条目标 stale 并在正文末尾留一句话
 * 「（已被取代：<新 id>「<开头>」，<日期>）」。话留下了，但**没有人在读它**——
 * 你 memory_update 一条旧条目时，回执只说「已更新」，你看不出这条其实早就退位了；
 * 你写新条目时也说不出「我这一条接的是谁的手」。于是库里有一条真实的谱系，
 * 却只能靠人肉 grep 才看得见。可追溯性不是「写过」，是「读的时候能顺着走」。
 *
 * 三个约束（这也是这一版只做两行的原因）：
 *  1. **只在真有链时才说话**：绝大多数更新/读取没有谱系，多一行就是多花 token。
 *  2. **不改任何数据**：链是读出来的，不是维护出来的——不新增列、不新增索引、
 *     不回头补写旧条目（那会把已经很长的库再改一遍，收益抵不上风险）。
 *  3. **拿不到就闭嘴**：没工作区 / 没库 / 读失败一律返回空串，绝不猜一段链出来，
 *     也绝不为了一句提示去 `getDb` 建一个空库（先 existsSync 判存在）。
 *
 * [macro-fusion 0.2.139] 链是近似出来的，那就得把近似说清楚。8 位前缀有两个盲区：
 *  ① 接手它的那条可能已经不在库里（删了、搬走了）——只念一个 id 会让人以为还能改到它；
 *  ② 同秒写入的条目前缀会撞——念一个 id 会让人以为那是唯一一条。
 * 现在的做法：前缀在库里命中几条就如实说几条（exact / absent / ambiguous），
 * 「我接手的」那一侧也一样，前缀撞车时提醒下面几条可能不是记着我。
 *
 * 但撞车根本不是罕见情况：meow 的 id 前半段就是写入时刻（`0mwpxnnu-…`），**同一秒写的条目全撞**。
 * 所以光有三态不够——取代句里还写着接手者的开头（`「…」`），那是天然的消歧键：
 * 前缀命中多条时，拿开头再筛一遍（`headMatch`，两边都是截断过的，用 startsWith 互认）。
 * 筛到唯一就还是 exact；筛完仍不唯一才算 ambiguous。`hits` 记的永远是「前缀命中几条」，
 * 与 `state` 分开——「撞了几条」是事实，「能不能确定」是结论。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { LEVELS } from './shared.js'
import { clipText } from './clip.js'
import { shortIdsOf, shortenId } from './shortid.js'

/** 与 defs/remember.js 的 SUPERSEDE_MARK 必须是同一个串（那边写、这边读）。 */
export const SUPERSEDE_MARK = '（已被取代：'
/** meow 的 id 形如 `0mwowj2h2-<32 hex>`，取代句里只留前 8 位。 */
const SHORT = 8
/** 链上一行最多点几条：谱系再长，读者也只需要「有这件事」+ 几个把手。 */
const SHOW_MAX = 5
/** 抬头从哪里截：够认出是哪条，又不会把一整段正文塞进回执。 */
const HEAD_MAX = 28

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

// [0.45.0] 取代链也是读：别人的 private 条目不能从「谁接手了谁」里露出来。
// [local-patch 2026-12-16 P365] hidden 是完整 id 集合，链里的 mark.id8 是前缀；只查 s.startsWith(h) 会漏。
function isHiddenId(set, id) {
  if (set === null || set === undefined) return false
  const s = String(id ?? '')
  if (s === '') return false
  if (typeof set.has === 'function' && set.has(s)) return true
  for (const h of set) {
    const one = String(h ?? '')
    if (one === '') continue
    if (s.startsWith(one) || (s.length >= SHORT && one.startsWith(s))) return true
  }
  return false
}

/** id 的前 8 位——取代句、去重判断、跨条匹配全用这一个口径。 */
export function shortId(id) {
  return String(id ?? '').slice(0, SHORT)
}

/**
 * 一个前缀在库里命中几条。0 = 那条已经不在了，1 = 唯一，≥2 = 撞车。
 * 抽成纯函数是为了能单测：真库里造两条同前缀的 id 很难，判据本身不该难测。
 */
export function prefixState(ids, prefix) {
  const want = String(prefix ?? '').trim()
  if (want.length < SHORT) return 0
  let n = 0
  for (const id of Array.isArray(ids) ? ids : []) if (String(id ?? '').startsWith(want)) n++
  return n
}

function headOf(text) {
  const first = String(text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? ''
  return clipText(first, HEAD_MAX)
}

/**
 * 两段开头是不是同一段：两边都截断过（取代句里 24 字、这里 28 字，还带个省略号），
 * 所以只认「谁以谁开头」，不认相等。
 */
export function headMatch(a, b) {
  const x = String(a ?? '').replace(/…$/, '').trim()
  const y = String(b ?? '').replace(/…$/, '').trim()
  if (x === '' || y === '') return false
  return x.startsWith(y) || y.startsWith(x)
}

/**
 * 从正文里读出「我已被谁接手」。
 * 取代句的形态是 `（已被取代：<id8>「<开头>」，<日期>）`，开头和日期都可能缺——
 * 缺的就不编：解析不出来就返回 null，让调用方当作「没有这段谱系」。
 */
export function supersededBy(content) {
  const text = String(content ?? '')
  const at = text.indexOf(SUPERSEDE_MARK)
  if (at < 0) return null
  const rest = text.slice(at + SUPERSEDE_MARK.length)
  const idm = /^\s*([0-9a-z][0-9a-z-]{2,}[0-9a-z])/.exec(rest)
  if (idm === null) return null
  const headm = /^\s*[0-9a-z][0-9a-z-]{2,}[0-9a-z]「([^」]*)」/.exec(rest)
  const daym = /[，,]\s*(\d{4}-\d{1,2}-\d{1,2})\s*[）)]/.exec(rest)
  return { id8: idm[1], head: headm?.[1] ?? '', day: daym?.[1] ?? '' }
}

/**
 * 一条记忆在链上的位置：`mine` = 谁接手了它，`killed` = 它接手过谁。
 * missing 三态照老规矩分开（no-workspace / no-db / read-failed），但它只用于内部判断，
 * 对外一律闭嘴——「读不到链」不等于「这条没有链」，可两者对读者都只能是「没有可说的」。
 */
// [local-patch 2026-12-13 P85] 读 as_of 那一版时，「谁接手了它」也得按那一刻算：
// 否则回溯到取代发生之前，回执照旧说「你手上是退位的那条」——那一刻它还是当着朝。
// [local-patch 2026-12-20 P643] 取代句的开头是写入时的证据。改标题、合并旧条只增加新版本，不能抹掉旧证据或把新关系倒灌到过去。
function chainViewAt(db, row, cut) {
  if (!(cut > 0)) return row
  try {
    const ver = Meow.validityAt(db, String(row.id ?? ''), cut, { ensure: false })
    if (ver === null || ver === undefined || ver.content == null) return null
    return { ...row, content: String(ver.content), status: String(ver.status ?? row.status ?? '') }
  } catch {
    return null
  }
}

function historyHeadMatches(db, row, markHead, cut) {
  if (markHead === '') return true
  let known = false
  try {
    const versions = Meow.validityHistory(db, String(row.id ?? ''), { ensure: false })
    for (const ver of Array.isArray(versions) ? versions : []) {
      if (cut > 0 && (Number(ver.valid_from) || 0) > cut) continue
      known = true
      if (headMatch(headOf(ver.content), markHead)) return true
    }
  } catch {}
  if (!known) {
    const view = chainViewAt(db, row, cut)
    return view !== null && headMatch(headOf(view.content), markHead)
  }
  return false
}

export function successionOf({ workspace = '', dir = '.dsh-meow', id = '', hidden = null, asOf = 0 } = {}) {
  const cut = Number(asOf) > 0 ? Number(asOf) : 0
  const out = { mine: null, killed: [], selfHits: 0, missing: '' }
  const want = String(id ?? '').trim()
  if (want === '') {
    out.missing = 'bad-arg'
    return out
  }
  if (typeof workspace !== 'string' || workspace.length === 0) {
    out.missing = 'no-workspace'
    return out
  }
  if (!existsSync(dbFile(workspace, dir))) {
    out.missing = 'no-db'
    return out
  }
  try {
    // 自己那一条：短 id 当输入时 readRowsByIds 可能回好几条（同秒同前缀），只认前缀对得上的。
    const read = Meow.readRowsByIds(workspace, dir, [want])
    const mineRows = (Array.isArray(read.rows) ? read.rows : []).filter((r) => !isHiddenId(hidden, r.id))
    const self = mineRows.find((r) => String(r.id ?? '').startsWith(want)) ?? mineRows[0] ?? null
    // 全库只扫一遍：三个判断（接手者是否还在、自己前缀撞不撞、谁记着我）共用这张表。
    const db = Meow.getDb(workspace, dir)
    const shortIndex = shortIdsOf(db)
    const universe = []
    const all = []
    for (const level of LEVELS) {
      const list = db.list(level, {})
      for (const r of Array.isArray(list) ? list : []) {
        if (cut !== 0 && (Number(r.created_at) || 0) > cut) continue
        const item = { level, row: r }
        universe.push(item)
        if (!isHiddenId(hidden, r.id)) all.push(item)
      }
    }
    const ids = all.map((one) => one.row.id)
    // [local-patch 2026-12-13 P85] 退位标记是「当时那一版正文里有没有」，不是现在这条有没有
    const selfView = self === null ? null : chainViewAt(db, self, cut)
    const selfText = selfView === null ? '' : String(selfView.content ?? '')
    if (self !== null) {
      const mark = supersededBy(selfText)
      if (mark !== null) {
        const markId = String(mark.id8 ?? '')
        // [local-patch 2026-12-20 P685] 碰撞必须在全库上数：只数可见行会把同前缀的公开条目误当接手者，也看不见真正同头的私密接手者。
        // 开头仍只用于消歧；exact 只能落在当前可见且唯一命中的那一条上。
        const samePrefix = universe.filter((one) => String(one.row.id ?? '').startsWith(markId))
        let matched = samePrefix
        if (samePrefix.length > 1 && mark.head !== '')
          matched = samePrefix.filter((one) => historyHeadMatches(db, one.row, mark.head, cut))
        const visibleMatched = matched.filter((one) => !isHiddenId(hidden, one.row.id))
        // [local-patch 2026-12-20 P712] 猜测不足 8 位时隐藏行不参与计数或归因，免得 P685 的整库碰撞重新变成私有存在性侧信道。
        const known = markId.length >= SHORT ? matched.length : visibleMatched.length
        const state = known === 1
          ? (visibleMatched.length === 1 ? 'exact' : 'hidden')
          : known === 0 ? 'absent' : 'ambiguous'
        out.mine = {
          ...mark,
          hits: markId.length >= SHORT ? samePrefix.length : visibleMatched.length,
          state,
          level: state === 'exact' ? visibleMatched[0].level : '',
          short: state === 'exact' ? shortenId(shortIndex, visibleMatched[0].row.id) : '',
        }
      }
    }
    const targetId = self !== null ? String(self.id) : String(want)
    out.selfHits = prefixState(ids, shortId(targetId))
    for (const one of all) {
      if (String(one.row.id ?? '') === targetId) continue // 自己不算「我接手的」（同前缀的兄弟条要靠开头分辨）
      const view = chainViewAt(db, one.row, cut)
      if (view === null) continue
      const mark2 = supersededBy(view.content)
      if (mark2 === null) continue
      const mark2Id = String(mark2.id8 ?? '')
      const pointsHere =
        targetId.length >= SHORT
          ? targetId.startsWith(mark2Id) || (mark2Id.length > targetId.length && mark2Id.startsWith(targetId))
          : mark2Id.startsWith(targetId)
      if (!pointsHere) continue
      // 记着我的那条，开头也得对得上：同秒撞前缀时，这是唯一能证明「它说的是我」的证据。
      if (self !== null && !historyHeadMatches(db, self, mark2.head, cut)) continue
      out.killed.push({
        level: one.level,
        id: String(one.row.id ?? ''),
        short: shortenId(shortIndex, one.row.id),
        status: String(view.status ?? ''),
        head: headOf(view.content),
      })
    }
    return out
  } catch (e) {
    out.missing = `read-failed: ${e instanceof Error ? e.message : String(e)}`
    return out
  }
}

/**
 * 回执里那两行（可能只有一行、也可能一行都没有）。
 * 语气分开是有意的：`mine` 是警告（你手上这条已经退位了），`killed` 是史证（旧的那些别再用）。
 */
export function successionNote({ workspace = '', dir = '.dsh-meow', id = '', hidden = null, asOf = 0 } = {}) {
  const chain = successionOf({ workspace, dir, id, hidden, asOf })
  if (chain.missing.length > 0) return ''
  const lines = []
  if (chain.mine !== null && chain.mine.id8.length > 0) {
    const who = `${chain.mine.short || chain.mine.id8}${chain.mine.head ? `「${chain.mine.head}」` : ''}`
    const when = chain.mine.day ? `${chain.mine.day} 写下` : '不知道哪天写下'
    if (chain.mine.state === 'absent') {
      lines.push(
        `⛓ 这条写着被 ${who} 接手（${when}），可那条现在不在库里——它被删了或搬走了，你想改也改不到；这次结论要准，就让这条带 supersedes 重写一次。`,
      )
    } else if (chain.mine.state === 'hidden') {
      lines.push(
        `⛓ 这条写着被 ${who} 接手（${when}），可那条现在藏在别人的 private 里——不在你能看到的范围。别照着前缀去改（改了可能改错人）；要出新结论，就让这条带 supersedes 重写一次。`,
      )
    } else if (chain.mine.state === 'ambiguous') {
      lines.push(
        `⛓ 这条写着被 ${who} 接手，可这个前缀在库里有 ${chain.mine.hits} 条（id 前 8 位撞了），认不出是哪一条——按开头那句自己去核对，别照着前缀改错人。`,
      )
    } else {
      lines.push(
        `⛓ 这条已被人接手：${who}（${when}）。你手上是退位的那条——检索时说话的是接手它的那条；这次结论才准，就去改那条，或者让这条带 supersedes 重写一次。`,
      )
    }
  }
  if (chain.killed.length > 0) {
    const shown = chain.killed
      .slice(0, SHOW_MAX)
      .map((k) => `${k.level} ${k.short || shortId(k.id)}${k.status !== '' && k.status !== 'active' ? `（${k.status}）` : ''}`)
    const more = chain.killed.length > SHOW_MAX ? `，另有 ${chain.killed.length - SHOW_MAX} 条` : ''
    const blur =
      chain.selfHits > 1
        ? `（注意：库里还有 ${chain.selfHits - 1} 条 id 前 8 位也是 ${shortId(id)}——上面这几条按开头核对过，可它们只是「以你开头」的那些里认出来的）`
        : ''
    lines.push(
      `⛓ 这条接手过 ${chain.killed.length} 条：${shown.join('、')}${more}——旧的那几条只作史证，别拿它们的结论用。${blur}`,
    )
  }
  return lines.join('\n')
}
