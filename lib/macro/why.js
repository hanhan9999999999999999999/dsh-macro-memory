/**
 * [macro-memory 0.44.0] 「为什么是这条」：把一条记忆的来源、版本、取代链和同题冲突
 * 一次摊开。它不是新工具（工具面仍是 8 个），而是 `memory_admin(action="why")` 的正文。
 *
 * 为什么需要：`memory_read` 已经能说「谁写的、改过几次、被谁接手」，但那是三段各自为政的
 * 附注——真出现「两条都像答案」时，读者没法在同一页里比较「它们各自是什么时候写的、
 * 哪条退位了、词面到底重不重」。这个入口只做只读拼装，不新增写路径、不改打分。
 *
 * 纪律：
 *  - 只读：不 markAccessed、不动 hit_count、不建版本表（传 ensure:false）；
 *  - 读不到就说读不到，不拿今天的行冒充历史；
 *  - 冲突是启发式（同层同项目 + 词面重叠），阈值写在正文里，不把它说成结论。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { LEVELS } from './shared.js'
import { provenanceOf } from './provenance.js'
import { successionOf, successionNote } from './chain.js'
import { clipText } from './clip.js'
import { splitProjectNames } from './projects.js'
import { shortIdsOf, shortenId } from './shortid.js'

const CONFLICT_FLOOR = 0.35
const CONFLICT_SHOW = 3
const CONFLICT_SCAN = 120

function dbFile(workspace, dir) {
  return join(workspace, dir, 'memory.db')
}

function fmtTs(ms) {
  const n = Number(ms)
  if (!Number.isFinite(n) || n <= 0) return ''
  const d = new Date(n)
  if (Number.isNaN(d.getTime())) return ''
  const p = (x) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function head(text, max = 44) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim()
  return clipText(one, max)
}

function short(id) {
  return String(id ?? '').slice(0, 8)
}

// [0.45.0] why 是直接查库拼出来的「解释」，不是 meow 的 memory_read；
// 别人的 private 必须在这里也挡一次，否则解释来源会变成看私事的后门。
// [local-patch 2026-12-16 P365] hidden 是完整 id 集合，链里的 mark.id8 是前缀；只查 s.startsWith(h) 会漏。
function isHiddenId(set, id) {
  if (set === null || set === undefined) return false
  const s = String(id ?? '')
  if (s === '') return false
  if (typeof set.has === 'function' && set.has(s)) return true
  for (const h of set) {
    const one = String(h ?? '')
    if (one === '') continue
    if (s.startsWith(one) || one.startsWith(s)) return true
  }
  return false
}

/** 中文 bigram + ASCII 词：不依赖分词器，够回答「词面重不重」。 */
function bagOf(text) {
  const raw = String(text ?? '').toLowerCase()
  const out = new Set()
  for (const w of raw.match(/[a-z0-9_./:-]{2,}/g) ?? []) out.add(`w:${w}`)
  const han = raw.replace(/[^\u4e00-\u9fff]+/g, ' ')
  for (const seg of han.split(/\s+/)) {
    for (let i = 0; i + 1 < seg.length; i += 1) out.add(`b:${seg.slice(i, i + 2)}`)
  }
  return out
}

function overlapOf(a, b) {
  const A = bagOf(a)
  const B = bagOf(b)
  if (A.size === 0 || B.size === 0) return 0
  let hit = 0
  for (const one of A) if (B.has(one)) hit += 1
  return hit / (A.size + B.size - hit)
}

function projectKey(value) {
  return String(value ?? '').trim()
}

// [local-patch 2026-12-15 P301] 多项目条目按逗号拆开后求交集，不再拿整串做等值比较。
function sameProject(a, b) {
  const left = splitProjectNames(a)
  const right = splitProjectNames(b)
  if (left.length === 0 || right.length === 0) return left.length === right.length
  // [local-patch 2026-12-16 P344] 全局标记（global / 全局 / promptLang 自定义）彼此是同一口径；
  // 空白归属仍只和空白归属成组（P301c 旧判据），夹带全局标记的多项目按普通成员匹配。
  const leftGlobal = left.every((name) => Meow.isGlobalProject(name))
  const rightGlobal = right.every((name) => Meow.isGlobalProject(name))
  if (leftGlobal || rightGlobal) return leftGlobal && rightGlobal
  // [local-patch 2026-12-16 P352] 混合项目里的全局标记不是共享项目：Alpha,全局 对 Beta,全局 不相遇。
  const leftNames = left.filter((name) => !Meow.isGlobalProject(name))
  const rightNames = right.filter((name) => !Meow.isGlobalProject(name))
  return leftNames.some((name) => rightNames.includes(name))
}

function revisionRows(db, id) {
  try {
    return db
      .p('SELECT title, content, reason, saved_at FROM memory_revisions WHERE memory_id = ? ORDER BY id DESC LIMIT 5')
      .all(String(id)) ?? []
  } catch {
    return []
  }
}

function validityLines(db, id) {
  let versions = []
  try {
    versions = Meow.validityHistory(db, id, { ensure: false })
  } catch {
    versions = []
  }
  if (versions.length === 0) return ['- 没有版本账，也没有当前行可推——这条可能已经不在库里了。']
  return versions.map((v, i) => {
    const from = fmtTs(v.valid_from) || '不知道什么时候'
    const until = v.valid_until === null ? '现在' : fmtTs(v.valid_until)
    const mark = v.virtual === true ? '（按 created_at 推的首版，还没改过）' : ''
    return `- ${i + 1}. ${from} → ${until}${mark}｜${v.status ?? 'active'}｜${head(v.content, 70)}`
  })
}

function conflictRows(db, row, compareRow, limit, hidden = null) {
  let candidates = []
  try {
    candidates = db.list(row.level, { status: 'active' }) ?? []
  } catch {
    candidates = []
  }
  const pool = candidates.filter((other) => String(other.id) !== String(row.id) && !isHiddenId(hidden, other.id))
  // [local-patch 2026-12-20 P711] 同项目筛选须在扫描配额之前，其他项目的新记录不能挤掉本项目的旧冲突。
  const scoped = pool.filter((other) => sameProject(other.project, row.project))
  const scored = []
  for (const other of scoped.slice(0, CONFLICT_SCAN)) {
    const score = overlapOf(row.content, other.content)
    scored.push({ row: other, score })
  }
  scored.sort((a, b) => b.score - a.score || Number(b.row.created_at) - Number(a.row.created_at))
  const out = []
  // [local-patch 2026-12-16 P417] compare 的解析交给 buildWhy 统一做（歧义不挑、隐藏不露、自己不比）。
  if (compareRow && String(compareRow.id) !== String(row.id)) {
    const forced = scored.find((one) => String(one.row.id) === String(compareRow.id))
    out.push(forced ? { ...forced, forced: true } : { row: compareRow, score: overlapOf(row.content, compareRow.content), forced: true })
  }
  // [local-patch 2026-12-15 P264] limit=0 以前被 `|| CONFLICT_SHOW` 吞成 3，limit>8 又静默压到 8。
  const asked = Number(limit)
  const cap = Number.isFinite(asked) ? Math.max(0, Math.min(CONFLICT_SCAN, Math.floor(asked))) : CONFLICT_SHOW
  if (cap === 0) return []
  for (const one of scored) {
    if (out.length >= cap) break
    if (one.score < CONFLICT_FLOOR) break
    if (out.some((x) => String(x.row.id) === String(one.row.id))) continue
    out.push(one)
  }
  return out
}

export function buildWhy({ workspace = '', dir = '.dsh-meow', id = '', compare = '', limit = CONFLICT_SHOW, hidden = null } = {}) {
  const want = String(id ?? '').trim()
  if (want === '') return '用法：memory_admin(action="why", id="<记忆 id>")——要给完整 id，或至少 8 位能唯一命中的前缀。'
  if (typeof workspace !== 'string' || workspace === '' || !existsSync(dbFile(workspace, dir))) {
    return `这个工作区还没有记忆库（${String(dir || '.dsh-meow')}），所以没有可解释的来源。`
  }
  let db = null
  let row = null
  let shortIndex = null
  try {
    db = Meow.getDb(workspace, dir)
    shortIndex = shortIdsOf(db)
    const found = db.findByIdAll(want)
    const visible = found.filter((one) => !isHiddenId(hidden, one.row.id))
    if (visible.length === 0 && found.length > 0 && want.length >= 8) {
      // [local-patch 2026-12-16 P383] 完整 id/唯短前缀命中的 private 条，提示必须印整库唯短前缀；截 8 位会与同前缀公开兄弟条撞成歧义。
      // [local-patch 2026-12-18 P538] 更短的猜测不报 private，按查不到处理，免得成为前缀存在性探针。
      const hiddenShorts = found.slice(0, 6).map((one) => shortenId(shortIndex, one.row.id))
      const hiddenMore = found.length > 6 ? `…还有 ${found.length - 6} 条` : ''
      if (found.length > 1) {
        return `这个前缀「${want}」命中了 ${found.length} 条 private 记忆（${hiddenShorts.join('、')}${hiddenMore}），都不给你看。private 只对写它的那个 agent 开放；要看自己的私事就用自己的 id 查，想共享就让写它的那个 agent 把 scope 改成 workspace。`
      }
      return `这条（${hiddenShorts[0]}）是另一个 agent 的 private 记忆，不给你看。private 只对写它的那个 agent 开放；要看自己的私事就用自己的 id 查，想共享就让写它的那个 agent 把 scope 改成 workspace。`
    }
    if (visible.length > 1) {
      // [local-patch 2026-12-15 P284] 列表截到 6 条时必须说明还有几条没列
      // [local-patch 2026-12-16 P357] 短 id 必须用全库唯一前缀，否则同前缀的行会印成同一个标签。
      const list = visible.slice(0, 6).map((one) => `${one.level} ${shortenId(shortIndex, one.row.id)}`).join('、')
      const more = visible.length > 6 ? `…还有 ${visible.length - 6} 条没列（共 ${visible.length} 条）` : ''
      return `这个前缀「${want}」命中了 ${visible.length} 条：${list}${more}。这次一条都没解释——请照上面列出的唯一前缀（可能比 8 位长），或者直接给整条 id 再问。`
    }
    row = visible[0]?.row ?? null
  } catch (e) {
    return `读这个工作区的记忆库失败：${e instanceof Error ? e.message : String(e)}。没有编造来源。`
  }
  if (row === null) {
    return `这个工作区里查不到「${want}」：可能是拼错了、位数不够，或它建在别的 cwd 会话里（记忆库按工作区分离）。`
  }

  const p = provenanceOf({ workspace, dir, id: String(row.id), hidden })
  const prov = p.row ?? {
    id: String(row.id),
    level: String(row.level ?? ''),
    created_at: Number(row.created_at ?? 0),
    source_session: String(row.source_session ?? ''),
    hit_count: Number(row.hit_count ?? 0),
    last_accessed_at: row.last_accessed_at == null ? null : Number(row.last_accessed_at),
    corrected: Number(row.corrected ?? 0) === 1,
  }
  const lines = []
  lines.push(`## 为什么是这条：${shortenId(shortIndex, row.id)}`)
  const title = String(row.title ?? '').trim()
  lines.push(`- 层级：${String(row.level ?? '')}${title ? `｜标题：${title}` : ''}`)
  lines.push(`- 现状：${String(row.status ?? 'active')}${row.project ? `｜项目：${String(row.project)}` : ''}${row.subcategory ? `｜${String(row.subcategory)}` : ''}`)
  lines.push(`- 正文开头：${head(row.content, 80)}`)

  lines.push('')
  lines.push('### 从哪来')
  lines.push(`- 首次写入：${fmtTs(prov.created_at) || '时间没记'}${prov.source_session ? `｜会话 ${short(prov.source_session.startsWith('session-') ? prov.source_session.slice(8) : prov.source_session)}` : '｜来源会话没记（可能是迁移或早期版本写的）'}`)
  lines.push(`- 被召回（命中）：${prov.hit_count} 次${prov.last_accessed_at ? `，最近一次 ${fmtTs(prov.last_accessed_at)}` : '，还没有人读过全文'}`)
  if (prov.corrected) lines.push('- 被标记过 corrected：这条来自用户纠正，措辞本身是证据，别按自己的话重写。')
  if (p.dream) lines.push(`- 整理归属：推定是 ${fmtTs(p.dream.at)} 那次 dream 封存的${p.dream.summary ? `（${head(p.dream.summary, 60)}）` : ''}。这是按时间窗口推的近似，不是字段直说。`)
  else lines.push('- 整理归属：没有落在任何一次 dream 之后 6 小时内，按「当次会话直接写的」看待。')
  const revisions = revisionRows(db, String(row.id))
  lines.push(`- 改动留底：${revisions.length === 0 ? '还没有旧正文留底（可能从没改过，或第一次改之前）' : `${revisions.length} 版旧正文，最近一次 ${fmtTs(revisions[0]?.saved_at) || '时间没记'}`}`)

  lines.push('')
  const vlines = validityLines(db, String(row.id))
  lines.push(`### 版本沿革（共 ${vlines.length} 版，什么时候生效的是哪一版）`)
  for (const one of vlines) lines.push(one)

  const chain = successionOf({ workspace, dir, id: String(row.id), hidden })
  const chainText = successionNote({ workspace, dir, id: String(row.id), hidden })
  lines.push('')
  lines.push('### 取代链')
  if (chain.missing.length > 0) lines.push(`- 读不到取代链（${chain.missing}），不猜。`)
  else if (chainText === '') lines.push('- 没有取代关系：它没有接手谁，也没有被谁接手。')
  else lines.push(chainText)

  lines.push('')
  lines.push('### 同题冲突')
  // [local-patch 2026-12-16 P417] compare 曾走 scored.find / findByIdAll().find：短 id 多命中取第一条、写主条目自己时列成冲突、找不到时沉默。
  const compareWant = String(compare ?? '').trim()
  let compareRow = null
  let compareNote = ''
  if (compareWant !== '') {
    try {
      const found = db.findByIdAll(compareWant)
      const visible = found.filter((one) => !isHiddenId(hidden, one.row.id))
      if (visible.length === 0) {
        compareNote = found.length > 0
          ? compareWant.length >= 8
            ? `- 对比项「${compareWant}」是另一个 agent 的 private 记忆，不给你看；这次没有拿它作比较。`
            : `- 对比项「${compareWant}」没找到（可能拼错了、位数不够，或建在别的 cwd 会话里）。这次没有拿它作比较。`
          : `- 对比项「${compareWant}」没找到（可能拼错了、位数不够，或建在别的 cwd 会话里）。这次没有拿它作比较。`
      } else if (visible.length > 1) {
        const list = visible.slice(0, 6).map((one) => `${one.level} ${shortenId(shortIndex, one.row.id)}`).join('、')
        const more = visible.length > 6 ? `…还有 ${visible.length - 6} 条没列（共 ${visible.length} 条）` : ''
        compareNote = `- 对比项「${compareWant}」命中了 ${visible.length} 条：${list}${more}。这次没有替你挑一条——请给完整 id 或更长、唯一命中的前缀。`
      } else {
        const only = visible[0].row
        if (String(only.id) === String(row.id)) compareNote = '- 对比项就是这条本身，没有第二条可以拿来对比。'
        else compareRow = only
      }
    } catch (e) {
      compareNote = `- 对比项「${compareWant}」没查成（${clipText(String(e?.message ?? e ?? ''), 60) || '未知错误'}）；这次没有拿它作比较。`
    }
  }
  // [local-patch 2026-12-15 P264] 0 要真不列且不能据此说「没有冲突」；超过扫描上限要把上限说出来。
  const askedLimit = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : CONFLICT_SHOW
  const conflicts = conflictRows(db, row, compareRow, limit, hidden)
  if (compareNote !== '') lines.push(compareNote)
  if (askedLimit === 0) {
    const compareText = compareRow ? '（compare 点名的那条也没列）' : ''
    lines.push(`- 这次 limit=0：同题冲突一条都没列${compareText}——不是没有冲突，是你要一条都不列。`)
  } else if (conflicts.length === 0) {
    lines.push(`- 没有发现同题冲突：同层（${String(row.level ?? '')}）、同项目（${mineProjectLabel(row.project)}）的 active 条目里，没有一条和它词面重叠到 ${Math.round(CONFLICT_FLOOR * 100)}%。`)
  } else {
    for (const one of conflicts) {
      const pct = Math.round(one.score * 100)
      const why = one.forced && one.score < CONFLICT_FLOOR ? '你点名要对比的这条' : `词面重叠 ${pct}%`
      lines.push(`- ${shortenId(shortIndex, one.row.id)}「${head(one.row.title || one.row.content, 38)}」：${why}，${String(one.row.status ?? 'active')}，写于 ${fmtTs(one.row.created_at) || '时间没记'}。`)
    }
    lines.push('- 怎么处理：两条都还在用，检索可能同时端出。保留更符合当前事实的一条，把另一条 `memory_update(id, status:"stale")` 标成完结——不要直接删，旧结论也是史证。')
  }
  if (askedLimit > CONFLICT_SCAN) {
    lines.push(`- 同题冲突最多检查、显示前 ${CONFLICT_SCAN} 条同层、同项目 active 候选；你要的是 ${askedLimit} 条，这次按 ${CONFLICT_SCAN} 条的上限来。`)
  }
  return lines.join('\n')
}

function mineProjectLabel(value) {
  const key = projectKey(value)
  return key === '' ? '全局' : key
}

export default buildWhy
