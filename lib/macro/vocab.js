/**
 * 只读词表索引与「最近词」提示。
 *
 * 为什么需要它：引擎在 `noSuchWord` 时已经说清「这个词一次都没出现过，换词再查」，
 * 但不会说库里实际用的是什么词。用户只能去翻 `memory_list` / `memory_project`，
 * 或者干脆换一个同义说法再试一次——两种做法都把一次便宜的检索变成一次贵的猜。
 *
 * 这个模块只做两件事，全部只读：
 *   1. 从七层 active 条目的 keywords、project、短 title 里收集真实词面，按出现条数计数；
 *   2. 给一个没命中的问句，按字面相似度列最多 3 个最接近的词，不改查询、不写库。
 *
 * 不碰正文：正文里的词太多，拿它当词表会把「这句话里出现过的任意片段」都当成候选，
 * 反而把真正的条目名 / 关键词淹掉。候选只来自人写过的结构化字段。
 */
import fs from 'node:fs'
import * as Meow from '../../vendor/meow-memory/lib/index.js'

/** 与引擎七层同一套名字；顺序不影响提示，只影响同分时的稳定序。 */
export const VOCAB_LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']

/** 大库也不让一次空结果扫描无限长；词表按出现条数取前 N 个。 */
export const VOCAB_INDEX_LIMIT = 6000

/** 太短的词（单字）信息量不够，太长的多半是标题句，不做候选。 */
const MIN_TERM_CHARS = 2
const MAX_TERM_CHARS = 40

/** 低于这条线不提示：宁可不说，也不要把不相干的词硬塞给用户。 */
export const MIN_SUGGEST_SCORE = 0.42

function hiddenHas(hidden, id) {
  if (hidden === null || hidden === undefined) return false
  if (typeof hidden.has === 'function') return hidden.has(id)
  if (Array.isArray(hidden)) return hidden.includes(id)
  return false
}

/**
 * 把 keywords 的几种历史形态都读成字符串数组：
 * 真数组、逗号/顿号/分号分隔的一整串、JSON 字符串。坏值一律当空，不抛。
 */
export function keywordsOf(raw) {
  if (Array.isArray(raw)) return raw.map((one) => String(one ?? '').trim()).filter((one) => one !== '')
  if (typeof raw !== 'string') return []
  const text = raw.trim()
  if (text === '') return []
  try {
    const parsed = JSON.parse(text)
    if (Array.isArray(parsed)) return parsed.map((one) => String(one ?? '').trim()).filter((one) => one !== '')
  } catch {
    // 不是 JSON，按分隔符串处理。
  }
  return text
    .split(/[,，;；、\n]+/)
    .map((one) => one.trim())
    .filter((one) => one !== '')
}

/** 候选词面清洗：去首尾引号/括号/空白，过滤纯数字和超长句。 */
export function cleanTerm(raw) {
  let text = String(raw ?? '').replace(/\s+/g, ' ').trim()
  text = text.replace(
    /^[\s"'“”‘’「」『』()（）[\]【】<>《》]+|[\s"'“”‘’「」『』()（）[\]【】<>《》]+$/g,
    '',
  ).trim()
  if (text.length < MIN_TERM_CHARS || text.length > MAX_TERM_CHARS) return ''
  if (/^[\d\s.,:;!?%+\-*/=]+$/.test(text)) return ''
  return text
}

/** 项目名按英文逗号拆，与引擎 `projectList` 同口径；`*` 与 `全局` 不是词。 */
function projectNamesOf(raw) {
  return String(raw ?? '')
    .split(',')
    .map((one) => one.trim())
    .filter((one) => one !== '' && one !== '*' && one !== '全局')
}

/** 把一段文本压成「字面 shingle」：CJK 与拉丁字母都按 2-gram，拉丁单词另留整词。 */
function shinglesOf(raw) {
  const text = String(raw ?? '').toLowerCase()
  const out = new Set()
  for (const match of text.matchAll(/[a-z0-9][a-z0-9'_-]*/g)) {
    if (match[0].length >= 2) out.add(match[0])
  }
  const compact = text.replace(/[^\p{L}\p{N}]+/gu, '')
  if (compact.length === 1) out.add(compact)
  for (let i = 0; i + 2 <= compact.length; i += 1) out.add(compact.slice(i, i + 2))
  return out
}

function charSetOf(raw) {
  return new Set([...String(raw ?? '').toLowerCase()].filter((ch) => /[\p{L}\p{N}]/u.test(ch)))
}

function dice(a, b) {
  if (a.size === 0 || b.size === 0) return 0
  let common = 0
  for (const one of a) if (b.has(one)) common += 1
  return (2 * common) / (a.size + b.size)
}

/** 经典 Levenshtein；词长 ≤40，只在通过字面粗筛的少数候选上跑。 */
function levenshtein(a, b) {
  const left = [...a]
  const right = [...b]
  if (left.length === 0) return right.length
  if (right.length === 0) return left.length
  let prev = Array.from({ length: right.length + 1 }, (_, i) => i)
  for (let i = 1; i <= left.length; i += 1) {
    const row = [i]
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost)
    }
    prev = row
  }
  return prev[right.length]
}

function normalizeForCompare(raw) {
  return String(raw ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * 字面相似度：先看包含关系，再算 bigram / 字符 / 编辑距离的加权分。
 * 只用于「给候选排序」，不是语义相似度，也不参与检索打分。
 */
export function termScore(query, term) {
  const q = normalizeForCompare(query)
  const t = normalizeForCompare(term)
  if (q === '' || t === '') return 0
  if (q === t) return 1
  const short = q.length <= t.length ? q : t
  const long = q.length <= t.length ? t : q
  if (short.length >= 2 && long.includes(short)) return 0.95 + 0.05 * (short.length / long.length)

  const bg = dice(shinglesOf(q), shinglesOf(t))
  const cg = dice(charSetOf(q), charSetOf(t))
  if (bg === 0 && cg === 0) return 0
  const rough = 0.6 * bg + 0.4 * cg
  // 粗筛：字面几乎没有重叠的候选不配跑编辑距离（大库 6,000 词时这是主要开销）。
  if (rough < 0.12) return rough
  const distance = levenshtein(q, t)
  const ed = 1 - distance / Math.max(q.length, t.length)
  const score = 0.55 * bg + 0.25 * cg + 0.2 * ed
  // 两个字的词差一个字（发板 / 发版）时 bigram 会全断，纯加权分只有 0.225；
  // 这不代表它们不像，只代表 2-gram 在短词上没有分辨率。同长、首字相同、只差一字
  // 是强信号，给一条短词地板；长词和换位/多字差异不享受这条规则。
  if (q.length === t.length && q.length <= 4 && q[0] === t[0] && distance === 1) {
    return Math.max(score, 0.45)
  }
  return score
}

/**
 * 聚合词表（只读）。
 *
 * @param {{workspace?: string, dir?: string, hidden?: Set<string>|string[]|null, limit?: number,
 *   levels?: string[]|null, project?: string, status?: string}} opts
 * @returns {Array<{term: string, count: number}>}
 */
export function vocabIndex({
  workspace = '',
  dir = '.dsh-meow',
  hidden = null,
  limit = VOCAB_INDEX_LIMIT,
  levels = null,
  project = '',
  status = 'active',
} = {}) {
  if (typeof workspace !== 'string' || workspace === '') return []
  // 只读路径不建库：库不存在时直接回空，别因为一次空结果就生成一个空库。
  try {
    const file = Meow.memoryDbPath(workspace, dir)
    if (!fs.existsSync(file)) return []
  } catch {
    return []
  }
  let db
  try {
    db = Meow.getDb(workspace, dir)
  } catch {
    return []
  }

  // 候选必须落在用户这次真的会查的范围里：项目 / 层 / 状态各收一次。
  // 否则「项目里没这个词」会推荐另一个项目的词，拿回去再查仍然零命中。
  const wantedLevels = Array.isArray(levels) && levels.length > 0
    ? VOCAB_LEVELS.filter((one) => levels.includes(one))
    : VOCAB_LEVELS
  const wantedProjects = projectNamesOf(project)
  const statusFilter = typeof status === 'string' && status !== '' ? status : 'active'
  const listOpts = statusFilter === 'all' ? {} : { status: statusFilter }

  const counts = new Map()
  for (const level of wantedLevels) {
    let rows = []
    try {
      rows = db.list(level, listOpts) ?? []
    } catch {
      continue
    }
    for (const row of rows) {
      if (statusFilter !== 'all' && row?.status !== statusFilter) continue
      if (wantedProjects.length > 0) {
        const rowProjects = projectNamesOf(row?.project)
        if (!rowProjects.some((one) => wantedProjects.includes(one))) continue
      }
      if (hiddenHas(hidden, row?.id)) continue
      const seen = new Set()
      for (const raw of keywordsOf(row?.keywords)) {
        const term = cleanTerm(raw)
        if (term !== '') seen.add(term)
      }
      for (const raw of projectNamesOf(row?.project)) {
        const term = cleanTerm(raw)
        if (term !== '') seen.add(term)
      }
      const title = cleanTerm(row?.title)
      // 标题常常是整句；只收短标题，长标题已经由 keywords 概括过了。
      if (title !== '' && title.length <= 24) seen.add(title)
      for (const term of seen) counts.set(term, (counts.get(term) ?? 0) + 1)
    }
  }

  const cap = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : VOCAB_INDEX_LIMIT
  return [...counts.entries()]
    .map(([term, count]) => ({ term, count }))
    .sort((a, b) => b.count - a.count || a.term.localeCompare(b.term, 'zh-CN'))
    .slice(0, cap)
}

/**
 * 给一个没命中的问句找字面最接近的词。
 *
 * @param {string} query
 * @param {Array<{term: string, count: number}>} index
 * @param {number} limit
 */
export function suggestTerms(query, index, limit = 3) {
  const q = cleanTerm(query)
  if (q === '' || !Array.isArray(index) || index.length === 0) return []
  const scored = []
  for (const entry of index) {
    if (entry === null || typeof entry !== 'object') continue
    const term = cleanTerm(entry.term)
    if (term === '' || term === q) continue
    // 窄否定守卫：只有「不/没/无/未/别 + 候选词」这一种整句形态才跳过，
    // 避免把「不存在」推成「存在」。「没有折光率」这类带上下文的问句不在此列——
    // 那里「折光率」正是该找的词。
    const negated = /^[不没无未别](.+)$/u.exec(q)
    if (negated !== null && normalizeForCompare(negated[1]) === normalizeForCompare(term)) continue
    const score = termScore(q, term)
    if (score < MIN_SUGGEST_SCORE) continue
    scored.push({ term, count: Number(entry.count) || 0, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || b.count - a.count || a.term.length - b.term.length || a.term.localeCompare(b.term, 'zh-CN'))
    .slice(0, Math.max(1, Math.floor(limit) || 3))
}

/**
 * `noSuchWord` 回执尾部追加的候选句；没有足够像的词时回空串。
 * 只列事实，不替用户改写查询，也不承诺「这就是答案」。
 */
export function termMissText(query, index, limit = 3) {
  const matches = suggestTerms(query, index, limit)
  if (matches.length === 0) return ''
  const marks = ['①', '②', '③', '④', '⑤']
  const items = matches
    .map((one, i) => `${marks[i] ?? `${i + 1}.`}「${one.term}」${one.count} 条`)
    .join('；')
  return `（字面最接近的说法是：${items}。先拿这些词再查一次；如果都不是，说明库里确实没写过这个说法。）`
}
