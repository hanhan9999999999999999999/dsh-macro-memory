import { LEVELS, PROJECT_SUBCATEGORIES, shapeArgError, shapeOf, TEXT_OUT, pick } from '../shared.js'
import { LINKS_SCHEMA } from '../linkflow.js'
import { cardTitle } from '../panel.js'
import {
  supersedeMode,
  supersedeAdvice,
  supersedeSuggestNote,
  supersedeApplyLead,
  partitionAutoSupersede,
  supersedeHoldNote,
  shortenerFor,
} from '../supersede.js'
// [macro-memory 0.19.0 · W5 F1] 写入端四槽位：切得出来就顺手存一份，回执里说一句。
import { workspaceOfExec } from '../dreamledger.js'
import { saveSlots, slotsLineOf, slotsOf } from '../slots.js'
import { currentRow } from '../revisions.js'
// [0.49.0 · W6 F9] 到期提醒：只记在宏层旁表，不碰 vendor 表结构；不删除、不改 status。
import { expiryAfterWrite, expiryOn } from '../expiry.js'
import { anchorSavedNote, saveAnchor } from '../anchors.js'
import { EVIDENCE_LEVELS, evidenceSavedNote, normalizeEvidenceLevel, saveEvidence } from '../assurance.js'
// [0.38.0 · L0] 入库检测：写成功之后说一句「第几行像什么」，正文一个字不动。
import { secretNote } from '../secret.js'
// [0.47.0] DSH 桌面端不走 core 引擎的 recordOwnership：写成功这一层要把 owner/scope 自己落账。
import { recordOwnerFor, hiddenHit, ownerStoreFor } from '../visibility.js'
import { normalizeScope } from '../../core/owner.js'
// [0.49.3] 写入侧项目名近义提示：查询时已经会提示候选，但写的时候还在制造新别名。
import { projectAliasNote, projectAnchor, projectIndex, splitProjectNames } from '../projects.js'
import { canonicalizeProjectField, projectCanonicalNote } from '../project-registry.js'
// [local-patch 2026-12-16 P431] lesson 模式标签：pattern:key 存在 keywords 里，够阈值只提名 rules 候选。
import { collectPatternStats, normalizePatternKey, patternKeywordOf, patternKeysOfKeywords, patternProgressNote } from '../patterns.js'
// [local-patch 2026-12-20 P689] 自动巩固/取代写进库的派生文字也要按完整字符收口。
import { charCount, cutHead } from '../clip.js'

const KEYWORDS_CAP = 24

// [macro-fusion 0.2.117] 取代关系：写新的同时，把被它顶掉的旧的标成 stale 并在正文留一句
// 「（已被取代：<新 id>「<新内容开头>」，<日期>）」。
//
// 为什么要有这个口子：dream 的冲突块从 0.2.114 起每轮都在说「取新的、旧的标『（已被取代：…）』或设
// stale」，但工具面里根本没有一步能同时做到——只能先 remember 再逐条 update，中间忘一步就变成两条并排
// 活着。主人对「遗忘」的态度也很明确：不删，只矫正。所以这里做的是**改写 + 降格**，不是删除：
// 旧条目仍在库里、仍可 memory_read、正文里指得到新的那条。
const SUPERSEDE_MAX = 5
const SUPERSEDE_MARK = '（已被取代：'
const SUPERSEDE_HEAD = 24

// [P587] 自动巩固/取代也是合法改写：按回读的实际正文重记证据，原核验不沿用，
// 失败或从已核验/被反驳降级时必须在本次回执里说出来。
function syncAutoEvidence({ exec, meowDir, id, level, reason }) {
  const workspace = workspaceOfExec(exec)
  const dir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
  const stored = currentRow({ workspace, dir, id }).row
  if (!stored) return evidenceSavedNote({ ok: false, why: '改写后的正文回读不到' })
  const saved = saveEvidence({
    workspace,
    dir,
    id: stored.id,
    content: stored.content,
    level: stored.level || level,
    reason,
  })
  if (!saved.ok) return evidenceSavedNote(saved)
  if (saved.changed && saved.demoted && ['verified', 'disputed'].includes(saved.previous?.grade)) return evidenceSavedNote(saved)
  return ''
}

/** 把 caller 给的 supersedes 归一：去空、去重、限条数，并把「超出的条数」原样报回去（不许静默截断）。 */
function supersedeAskedOf(raw) {
  if (raw === undefined || raw === null) return { ids: [], extra: [], notes: [] }
  const list = Array.isArray(raw) ? raw : [raw]
  const asked = []
  const notes = []
  for (let i = 0; i < list.length; i += 1) {
    const one = list[i]
    if (typeof one !== 'string') {
      // [local-patch 2026-12-14 P188] 以前数字 / 数组项被 continue 吞掉，回执照说「无需重复调用」
      notes.push(
        `supersedes 要给成 id 数组（["旧条 id", …]），${Array.isArray(raw) ? `第 ${i + 1} 项` : '你给的'}是 ${shapeOf(one)}——这一项没算，别的照旧。`,
      )
      continue
    }
    const id = one.trim()
    if (id.length === 0) continue
    if (!asked.includes(id)) asked.push(id)
  }
  return { ids: asked.slice(0, SUPERSEDE_MAX), extra: asked.slice(SUPERSEDE_MAX), notes }
}

function dayStamp(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`
}

/** 那半句取代话：只写「谁顶掉的、什么时候」，不写判决——正文归 caller，我们只加一句事实。 */
function supersedeLineOf({ newId, newHead, at, shortOf = shortId }) {
  const head = headOf(String(newHead ?? ''), SUPERSEDE_HEAD)
  const who = String(shortOf(newId))
  return `${SUPERSEDE_MARK}${who}${head ? `「${head}」` : ''}，${dayStamp(at)}）`
}

function shortId(id) {
  return String(id ?? '').slice(0, 8)
}

// [macro-fusion 0.2.117] 短 id 的尴尬：meow 的 id 形如 `0mwowj2h2-<32 hex>`，前缀是时间编码——
// **同一秒里先后写下的两条，前 8 位会一模一样**。于是「拿刚记住的那条 id 前 8 位去取代它的前一条」
// 这个最自然的用法，恰好会把新条目自己也命中。memory_read 这时回 ambiguous，候选 id 就在它的
// candidates 文字里：把新条目排除掉之后如果只剩一条，那不是「替你挑」，是**排除法**。
const CANDIDATE_ID = /0m[0-9a-z]+-[0-9a-f]{32}/g

function candidateIdsOf(v) {
  const out = []
  for (const one of String(v?.candidates ?? '').match(CANDIDATE_ID) ?? []) if (!out.includes(one)) out.push(one)
  return out
}

/** 歧义回执里到底命中几条：优先数候选 id，捞不到 id 时退回它自己那句「命中了 N 条」。 */
function ambiguousCountOf(v, ids) {
  if (ids.length > 0) return ids.length
  const m = /(\d+)\s*条/.exec(String(v?.note ?? ''))
  return m ? Number(m[1]) : 0
}

/**
 * 逐条把旧条目改写成「已被取代」。
 *
 * 每一种失败都必须单独说一句——尤其「没找到」和「没动它」：这两件事在回执里长得像是成功，
 * 而它们恰恰是「旧条目还活着、还占着召回位」的那种状态。
 */
// ── 写入端巩固（0.4.0 P2 / PLAN-0.4 §5 P2）────────────────────────────────────────────
//
// 为什么不是「同 project 同一天写到第 4 条就触发」：那是数数，不是信号。一天里写四条互不相干的
// 事也会触发，而同一件事连写三条（最该巩固的那种）反而不触发。按 CLS 的「巩固触发」改写为
// 三条件同时成立——
//   ① 重复模式：同 project 内、keywords 交集 ≥ 2 的条目在近 7 天里 ≥ 3 条（同一模式反复暴露）；
//   ② 慢路有空位：该 project 近 7 天语义层（rules / fact）少于 cap 条才准新增；满了应该**并进
//      已有的那条**（memory_update append），而不是再造一条同义摘要；
//   ③ 未巩固：这批条目正文里还没有巩固句（CONSOLIDATE_MARK），防同一批反复触发。
//
// 三档：off（一个字都不变）/ suggest（只贴材料，库里一个字没动）/ write（才自动落那条摘要）。
// 配置写坏一律当 off——退到最保守那一档。
const CONSOLIDATE_MAX = 3
const CONSOLIDATE_DAYS = 7
const CONSOLIDATE_MIN_REPEAT = 3
const CONSOLIDATE_MIN_SHARE = 2
const CONSOLIDATE_SEMANTIC_CAP = 8
const CONSOLIDATE_MARK = '（已巩固进：'
const CONSOLIDATE_HEAD = 40
const CONSOLIDATE_ROWS = 20
const CONSOLIDATE_CHARS = 300
const CONSOLIDATE_LEVELS = ['rules', 'fact']

// [macro-fusion 0.9.3] W7 / F19：写入端 salience 自检（PLAN-COMMERCIAL §12.7 F19）。
//
// 为什么给「提示」不给「规则」：Anthropic 实测把「只记失败」这类固定规则加到写入端，记忆增益会掉成负值
// （Opus 5 −0.234、Opus 4.7 −0.150）——规则强制，提示可忽略，而 salience 判断本就该留给写的那一方。
//
// 两个量纲刻意分开：
//   1) 门槛（HINT_MIN_CHARS = 200）：**只有长条才出声**。40 字的 fact 写完还要挨一句「这值得吗」，
//      等于每写一条都被盘问一次——短条本来就不承担「一次预测未来」的代价。
//   2) 上限（HINT_MAX_CHARS = 600）：回执是给人读的。一条 3,000 字的长 topic 正是最需要这句话的时候，
//      但把那句「哪一句下次会用到」贴多长，跟正文长度无关——所以提示本身在 600 字处收住。
// 为什么上限不是 0（不限）：正文越长回执越长，工具回执的账（cost.jsonl）我们自己盯着，别让同一句话
// 在一条超长条目后面被复制三遍。
const SALIENCE_MIN_CHARS = 200
const SALIENCE_MAX_CHARS = 600

/** 计入「正文多长」的字数：去掉首尾空白后的码点长度（不是字节——中文 1 字 ≠ 3 个字符的位置）。 */
export function salienceLengthOf(text) {
  if (typeof text !== 'string') return 0
  return [...text.trim()].length
}

/**
 * 纯函数：这一条该不该贴 salience 自检提示。不读配置、不起 IO、不看时钟——探针直接钉这里。
 * `mode` 只认 off / on（大小写与前后空格不敏感，写坏当 off）：配错时安静，不多说一句。
 */
export function salienceHintOf({ content = '', mode = 'on', min = SALIENCE_MIN_CHARS, level = '' } = {}) {
  if (mode !== 'on') return ''
  const len = salienceLengthOf(content)
  const floor = Number.isFinite(min) ? Math.max(0, Math.floor(min)) : SALIENCE_MIN_CHARS
  // floor = 0 时连「空正文」也够格——那是配出来的行为，不是 bug：探针要用它证明「阈值调成 0 一定会响」。
  if (len <= 0) return ''
  if (len < floor) return ''
  // [macro-gain 0.58.0] lesson 写法提示：只说一次、只对 lesson、只提示不强制。
  // 理由（沿用同一支探针的实测结论）：写成规则会被当成格式校验去绕过；写成提示，
  // 人自己决定。注入那边认的是 `## 何时用 / ## 步骤 / ## 坑` 三个整行标题，
  // 认不出就原样渲染——所以这里写错、不写，都不会坏，只是少一次「末尾的坑不被截掉」。
  if (level === 'lesson') {
    return [
      `— 顺手自检一句（可以忽略，库里已经写完了，不需要重写）—`,
      `这条 ${len} 字，算长条：它是**结论**还是**过程**？下次真会用到的是哪一句？`,
      `如果只有其中一句会被用到：那条 fact/lesson 更值钱，这条留着当 topic 就行；`,
      `如果通篇都是过程：下次写到同类的事，先想「哪一句会被再查一次」，再动笔。`,
      `写法建议（不强制）：一条 lesson 按 \`## 何时用\` / \`## 步骤\` / \`## 坑\` 三段写——`,
      `注入时会被重排成短块，预算不够先丢「步骤」，「坑」最后才丢，不会被从头截掉。`,
    ].join('\n')
  }
  return [
    `— 顺手自检一句（可以忽略，库里已经写完了，不需要重写）—`,
    `这条 ${len} 字，算长条：它是**结论**还是**过程**？下次真会用到的是哪一句？`,
    `如果只有其中一句会被用到：那条 fact/lesson 更值钱，这条留着当 topic 就行；`,
    `如果通篇都是过程：下次写到同类的事，先想「哪一句会被再查一次」，再动笔。`,
  ].join('\n')
}

export function salienceMode(config = {}) {
  const raw = config?.salienceHint
  // 与 consolidateMode / supersedeMode 同一条纪律：没配就是默认（开）；显式写错退到 off。
  // 这个开关只影响回执里的一行字，一个字都不动库——但口径必须跟别的一致，否则面板上是三套语义。
  if (raw === undefined || raw === null) return 'on'
  const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return mode === 'on' || mode === 'off' ? mode : 'off'
}

export function consolidateMode(config = {}) {
  const raw = config?.consolidate
  // 没配就是默认那一档（write）——与 index.js 的 MACRO_DEFAULTS 对齐，免得「默认自动」只在
  // schema 层成立、函数层回 off，两处说法打架。唯独显式写错才退到 off。
  // [local-patch 2026-12-13 P162] 面板上「自动」这个选项从前传的是 'auto'，而这里只认 write，
  // 于是用户选中自动实际落到 off——一个字都没做。'auto' 现在当 write 的别名收下。
  if (raw === undefined || raw === null) return 'write'
  const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  if (mode === 'auto') return 'write'
  return mode === 'suggest' || mode === 'write' || mode === 'off' ? mode : 'off'
}

function kwOf(list) {
  const out = new Set()
  for (const one of Array.isArray(list) ? list : []) {
    const word = String(one).trim().toLowerCase()
    if (word !== '') out.add(word)
  }
  return out
}

// [local-patch 2026-12-15 P296] 关键词预览只列前 6 个时必须交代总数，别让读者把预览当全部。
function keywordPreviewOf(words, limit = 6) {
  const all = [...words]
  const shown = all.slice(0, limit).join('、')
  return all.length > limit ? `${shown} 等 ${all.length} 个` : shown
}

function keywordCallList(words) {
  return words
    .map((one) => `'${String(one).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`)
    .join(', ')
}

function headOf(text, n = CONSOLIDATE_HEAD) {
  return cutHead(String(text ?? '').replace(/\s+/g, ' ').trim(), n)
}

// [local-patch 2026-12-20 P710] memory_search 给的是 day（已是本机日期）或毫秒时间戳；不能把时间戳前 10 位当日期。
function consolidateDayOf(hit) {
  const handed = String(hit?.day ?? '').trim()
  if (/^\d{4}-\d{2}-\d{2}/.test(handed)) return handed.slice(0, 10)
  const raw = hit?.created_at ?? hit?.createdAt
  if (raw === undefined || raw === null || raw === '') return ''
  const text = String(raw).trim()
  if (/^\d+$/.test(text)) {
    const ms = Number(text)
    if (!Number.isFinite(ms) || ms <= 0) return ''
    const at = new Date(ms)
    return Number.isNaN(at.getTime()) ? '' : dayStamp(at)
  }
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ''
}

/**
 * 纯函数：把检索回执里的 hits 变成巩固信号。不起 IO、不读时钟，判据可以逐条钉。
 * `cap = 0` 表示不限（永远有空位）。
 */
export function consolidateSignals({ hits = [], semanticHits = [], newId = '', keywords = [], cap = CONSOLIDATE_SEMANTIC_CAP, shortOf = shortId } = {}) {
  const mine = kwOf(keywords)
  const shorten = typeof shortOf === 'function' ? shortOf : shortId
  const rows = []
  for (const hit of Array.isArray(hits) ? hits : []) {
    const id = String(hit?.id ?? '')
    if (id === '' || id === String(newId ?? '')) continue
    const shared = [...kwOf(hit?.keywords)].filter((word) => mine.has(word))
    if (shared.length < CONSOLIDATE_MIN_SHARE) continue
    const body = String(hit?.content ?? '')
    rows.push({
      id,
      id8: shorten(id),
      level: String(hit?.level ?? ''),
      day: consolidateDayOf(hit),
      head: headOf(body),
      body,
      consolidated: body.includes(CONSOLIDATE_MARK),
      shared,
    })
  }
  const semanticCount = Array.isArray(semanticHits) ? semanticHits.length : 0
  const repeated = rows.length >= CONSOLIDATE_MIN_REPEAT
  const room = Number(cap) === 0 || semanticCount < Number(cap)
  const pending = rows.some((one) => !one.consolidated)
  const kind = repeated && pending ? (room ? 'fire' : 'merge') : 'none'
  return { rows, repeated, room, pending, semanticCount, cap: Number(cap), kind, fire: kind === 'fire' }
}

function clipSummaryText(text, limit) {
  const total = charCount(text)
  if (total <= limit) return text
  const noteOf = (n) => `…（摘要上限 ${limit} 字，后面 ${n} 字没写）`
  let n = total - limit + charCount(noteOf(0))
  let note = noteOf(n)
  let keep = Math.max(0, limit - charCount(note))
  for (let i = 0; i < 3; i += 1) {
    n = total - keep
    note = noteOf(n)
    keep = Math.max(0, limit - charCount(note))
  }
  return `${cutHead(text, keep)}${noteOf(total - keep)}`
}

function fitSummaryHead(head, rest, limit) {
  const room = limit - charCount(rest) - 1
  if (room <= 24) return clipSummaryText(`${head}\n${rest}`, limit)
  const hc = charCount(head)
  if (hc <= room) return `${head}\n${rest}`
  const noteOf = (n) => `…（首行太长，截掉 ${n} 字没写）`
  let n = hc - room + charCount(noteOf(0))
  let note = noteOf(n)
  let keep = Math.max(0, room - charCount(note))
  for (let i = 0; i < 3; i += 1) {
    n = hc - keep
    note = noteOf(n)
    keep = Math.max(0, room - charCount(note))
  }
  return `${cutHead(head, keep)}${noteOf(hc - keep)}\n${rest}`
}

/** write 态落什么：规则版摘要。事件日期必须在正文开头——temporal 的收益全来自这里。 */
export function consolidateSummary({ rows = [], project = '', keywords = [], at = new Date() } = {}) {
  const words = keywordPreviewOf(kwOf(keywords), 6)
  const shown = rows.slice(0, CONSOLIDATE_MAX)
  const body = shown.map((one) => `- ${one.head}`).join('\n')
  const omitted = rows.length - shown.length
  // [local-patch 2026-12-15 P288] 自动摘要和提示一样不许把前 3 条冒充成全部。
  const more = omitted > 0 ? `- …还有 ${omitted} 条没列（共 ${rows.length} 条）` : ''
  const rest = more === '' ? body : `${body}\n${more}`
  const head = `${dayStamp(at)} · 巩固（${String(project || '全局').trim() || '全局'}）${words ? `：${words}` : ''}`
  return fitSummaryHead(head, rest, CONSOLIDATE_CHARS)
}

/** 巩固句：改动最小的一句话，只写「并进哪条、什么时候」，不写判决（与取代句同款形状）。 */
export function consolidateLineOf({ newId, newHead, at, shortOf = shortId }) {
  const head = headOf(newHead, SUPERSEDE_HEAD)
  return `${CONSOLIDATE_MARK}${String(shortOf(newId))}${head ? `「${head}」` : ''}，${dayStamp(at)}）`
}

/** suggest 那一段材料：只有「该做什么」和现成的调用形状，不含任何已落库的声明。 */
function consolidateNote({ signal, project, keywords }) {
  if (!signal || signal.kind === 'none') return ''
  const rows = signal.rows.slice(0, CONSOLIDATE_MAX)
  const list = rows.map((one) => `${one.id8}（${one.level || '—'}，${one.day || '日期未知'}）「${one.head}」`).join('\n  ')
  // [local-patch 2026-12-15 P285] 只列前 3 条时不许让读者把「这批」当成全部。
  const more = signal.rows.length > rows.length ? `\n  …还有 ${signal.rows.length - rows.length} 条没列（共 ${signal.rows.length} 条）` : ''
  if (signal.kind === 'merge') {
    return [
      `— 该并条，不是再加一条 —`,
      `同 project 近 ${CONSOLIDATE_DAYS} 天里已经有 ${signal.semanticCount} 条语义层（rules/fact），到上限 ${signal.cap} 了。再写一条同义摘要只会让这一层更稀。`,
      `这批：\n  ${list}${more}`,
      `做法：memory_search 找到承载这件事的那条语义条目，用 memory_update append 把这次的增量补进去（不新增条目）。`,
    ].join('\n')
  }
  const ids = rows.map((one) => `'${one.id8}'`).join(', ')
  const allWords = [...kwOf(keywords)]
  return [
    `— 同一件事已经写了 ${signal.rows.length} 条，该巩固了 —`,
    `这批：\n  ${list}${more}`,
    `如果它们讲的是同一件事：写一条 topic（事件日期放正文开头），再用 supersedes 指向上面这几条（旧条不删，只加一句「已巩固进」）。`,
    `  memory_remember(content: '${dayStamp(new Date())} · 谁 / 何时 / 为什么 / 结论', level: 'topic', project: '${String(project || '全局').trim() || '全局'}', keywords: [${keywordCallList(allWords)}], importance: 2, supersedes: [${ids}])`,
    `（这段只是提示：库里这一个字都没动。要自动落，配置项 consolidate 设成 write。）`,
  ].join('\n')
}

async function consolidateAfterWrite({ flow, exec, mode, newId, project, keywords, scope = '', meowDir = () => '.dsh-meow', shortOf = shortId }) {
  const words = [...kwOf(keywords)].join(' ')
  if (words === '') return ''
  // internal: true —— 这两枪是我自己为了判「该不该巩固」打的，不是端给用户看的结果。
  // 不关记账的话，写完一条紧接着问 memory_search({mode:'similar', id}) 会得到「候选一条都没有」
  // （同话题的这批刚被记进 seen），而且 bumpHit 会把 hit_count 抬起来污染通胀体检。
  const base = { query: words, project, k: CONSOLIDATE_ROWS, days: CONSOLIDATE_DAYS, status: 'active', content_max: 0, internal: true }
  const got = await flow.tryCall('memory_search', base, exec, '巩固检查：同话题条目')
  if (!got.value) return ''
  const hits = Array.isArray(got.value.hits) ? got.value.hits : []
  // 语义层条数：检索没有 importance 过滤，所以这里数的是 rules/fact 全部（偏严＝更容易判「有空位」，
  // 但绝不会把一个塞满的层看成空的）。
  const sem = await flow.tryCall('memory_search', { ...base, level: CONSOLIDATE_LEVELS.join(','), k: CONSOLIDATE_ROWS }, exec, '巩固检查：语义层')
  const signal = consolidateSignals({ hits, semanticHits: Array.isArray(sem.value?.hits) ? sem.value.hits : [], newId, keywords, shortOf })
  const note = consolidateNote({ signal, project, keywords })
  if (note === '') return ''
  if (mode !== 'write' || signal.kind !== 'fire') return note
  // merge 态即使配了 write 也只回提示：语义层满了该并进已有那条，但「哪条承载这件事」不是规则能判的，
  // 自动挑一条并进去比不并更糟（会把两件事焊在一起）。
  // write：真落一条 topic，再给被合并的条目加一句巩固句（status 不动——巩固不是作废）。
  const summary = consolidateSummary({ rows: signal.rows, project, keywords })
  // [local-patch 2026-12-14 P195] 巩固摘要以前按层默认（topic → workspace）落库，可它的正文是
  // signal.rows 的小标题——那些行里只要有一条是 private，摘要就把私密正文带进了工作区。
  // 摘要的可见范围跟着材料走：材料里有一条 private（或刚写的这条是 private），摘要就只能是 private。
  const store = ownerStoreFor(exec, meowDir)
  const ids = [String(newId ?? ''), ...signal.rows.map((one) => one.id)].filter((one) => one !== '')
  // [local-patch 2026-12-17 P464] ownersOf() 把表读失败和没有记录都折成空 Map；材料里可能
  // 有 private 行，读不出来时不能猜「全是公开」——连摘要的归属都写不进去，所以直接不自动落。
  const lookup = store
    ? (typeof store.ownerLookup === 'function' ? store.ownerLookup(ids) : { ok: true, map: store.ownersOf(ids) })
    : { ok: true, map: new Map() }
  if (!lookup.ok) {
    return `${note}\n\n（归属账暂时读不出来，无法确认这批材料的可见范围，这次没有自动落巩固摘要；等归属账恢复后再试，或按上面的调用形状手动写一次。）`
  }
  const anyPrivate = String(scope ?? '').trim().toLowerCase() === 'private'
    || ids.some((id) => scopeInLookup(lookup, id) === 'private')
  const summaryScope = anyPrivate ? 'private' : 'workspace'
  const summaryArgs = { content: summary, level: 'topic', project, keywords: [...kwOf(keywords)], importance: 2, scope: summaryScope }
  // [P612] 自动巩固直接走上游，绕过了 memory_remember 的私有合并守卫；私密摘要必须另落新行，不能并进别人（或公开）的既有 topic。
  if (summaryScope === 'private') summaryArgs.__macroPrivateMergeAllowed = () => false
  const wrote = await flow.tryCall('memory_remember', summaryArgs, exec, '落巩固摘要')
  const newOne = String(wrote.value?.id ?? '')
  if (newOne === '') return `${note}\n\n（这条提示没能自动落库：上游没回新条目 id。按上面的调用形状手动写一次即可。）`
  const summaryEvidence = syncAutoEvidence({ exec, meowDir, id: newOne, level: 'topic', reason: 'consolidate' })
  const summaryEvidenceLine = summaryEvidence === '' ? '' : `\n\n${summaryEvidence}`
  const droppedNow = Array.isArray(wrote.value?.dropped) ? wrote.value.dropped.filter((one) => typeof one === 'string' && one !== '') : []
  const droppedLine = droppedNow.length > 0 ? `\n（摘要落库时这些参数没完全生效：${droppedNow.join('；')}）` : ''
  // [local-patch 2026-12-14 P195] flow.tryCall 走的是上游工具本身，不经过本工具的 execute——
  // 归属账不会自动落。以前摘要因此没有 mem_owner 行，读侧只能按默认（workspace）放行。
  // [local-patch 2026-12-17 P468] 归属写不进去时，private 摘要不能以 active 无主状态留在库里。
  let ownerRecorded = recordOwnerFor(exec, meowDir, { id: newOne, level: 'topic', scope: summaryScope })
  if (!ownerRecorded) {
    ownerRecorded = recordOwnerFor(exec, meowDir, { id: newOne, level: 'topic', scope: summaryScope })
  }
  if (!ownerRecorded && summaryScope === 'private') {
    let archived = false
    let archiveNote = ''
    const ownerStore = ownerStoreFor(exec, meowDir)
    const ownerLookupOk = ownerStore && typeof ownerStore.ownerLookup === 'function' ? ownerStore.ownerLookup([newOne]).ok : false
    const ownerWhy = ownerLookupOk ? '归属账暂时写不进去' : '归属账暂时读不出来'
    try {
      await flow.tryCall('memory_update', { id: newOne, status: 'archived' }, exec, '归档归属没记上的私密摘要')
      archived = String(currentRow({ workspace: workspaceOfExec(exec), dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow', id: newOne }).row?.status ?? '') === 'archived'
      if (!archived) archiveNote = '状态没改成功'
    } catch (err) {
      archiveNote = String(err?.message ?? err)
    }
    const failed = archived
      ? `（私密归属这次没有记上（${ownerWhy}）。这条自动落下的巩固摘要已自动标成 archived（id=${newOne}），也没有给旧条追加巩固句。归属账恢复后用 memory_update 把它的 scope 改回 private 并设 status=active。${droppedLine}）`
      : `（私密归属这次没有记上（${ownerWhy}），也没能自动归档${archiveNote ? `（${archiveNote}）` : ''}；摘要仍是 active，别的 agent 可能搜到。请立刻用 memory_update 设 status=archived，修好归属账后再恢复 private。${droppedLine}）`
    return `${note}\n\n${failed}${summaryEvidenceLine}`
  }
  const afterShort = shortenerFor(exec, meowDir)
  const rowsNow = signal.rows.map((one) => ({ ...one, id8: afterShort(one.id) }))
  const lines = [`已自动落一条巩固摘要 ${afterShort(newOne)}：${summary.split('\n')[0]}`]
  for (const one of rowsNow.slice(0, CONSOLIDATE_MAX)) {
    if (one.consolidated) {
      lines.push(`- ${one.id8} 正文里已经有一句「已巩固进」，没重复追加`)
      continue
    }
    if (summaryScope === 'private' && scopeInLookup(lookup, one.id) !== 'private') {
      lines.push(`- ${one.id8}（${one.level || '—'}）是公开条目，这次摘要按材料属于 private，不能写进公开旧条——它还没动`)
      continue
    }
    const next = `${one.body}${one.body.endsWith('\n') || one.body.length === 0 ? '' : ' '}${consolidateLineOf({ newId: newOne, newHead: summary, at: new Date(), shortOf: afterShort })}`
    // content 是「整段正文 + 追一句」，不是改一句：≥120 字的 lesson 会被 rewriteGuard 当成整段重写挡回，
    // 而这里本来就是要追加——带 rewrite 才走得通（0.62.11 P1-5）。
    // [P613] 巩固句只引用摘要的版本标签，不是把这条旧记忆改成新版本。
    const patched = await flow.tryCall('memory_update', { id: one.id, content: next, rewrite: true, __macroAppendOnly: true }, exec, '加巩固句')
    // [0.73.0] 同上：追加巩固句是合法改写，指纹跟着刷新。
    let evidenceWarning = ''
    if (patched.value?.ok === true) {
      saveAnchor({
        workspace: workspaceOfExec(exec),
        dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        id: one.id,
        content: next,
      })
      evidenceWarning = syncAutoEvidence({ exec, meowDir, id: one.id, level: one.level, reason: 'consolidate' })
    }
    lines.push(
      patched.value?.ok === true
        ? `- ${one.id8} 正文末尾加了一句「已巩固进」`
        : `- ${one.id8} 没写进库（它还是原样，别当成已经并进去了）`,
    )
    if (evidenceWarning !== '') lines.push(`  · ${evidenceWarning}`)
  }
  const ownerLine = ownerRecorded ? '' : '\n（归属账这次没记上：摘要已写入，但别人看见时不会带来源标签，scope 也不能算已经确认。）'
  return `${lines.join('\n')}${droppedLine}${ownerLine}${summaryEvidenceLine}`
}

function scopeInLookup(lookup, id) {
  const want = String(id ?? '')
  if (want === '' || !lookup || lookup.ok !== true || !lookup.map) return ''
  let any = ''
  for (const [key, row] of lookup.map) {
    const k = String(key ?? '')
    if (k !== want && !k.startsWith(want)) continue
    const one = String(row?.scope ?? '').trim().toLowerCase()
    if (one === 'private') return 'private'
    if (any === '') any = one
  }
  return any
}

function ownerScopeQuery(store, id) {
  const want = String(id ?? '')
  if (!store) return { ok: false, scope: '' }
  if (want === '') return { ok: true, scope: '' }
  const lookup = typeof store.ownerLookup === 'function'
    ? store.ownerLookup([want])
    : { ok: true, map: store.ownersOf([want]) }
  if (!lookup || lookup.ok !== true) return { ok: false, scope: '' }
  return { ok: true, scope: scopeInLookup(lookup, want) }
}

function ownerScopeOf(store, id) {
  return ownerScopeQuery(store, id).scope
}

async function markSuperseded({ flow, exec, ids, extra, newId, newHead, lead = '', shortOf = shortId, meowDir = () => '.dsh-meow', scope = '' }) {
  const shorten = typeof shortOf === 'function' ? shortOf : shortId
  const store = ownerStoreFor(exec, meowDir)
  const newScope = ownerScopeOf(store, newId) || String(scope ?? '').trim().toLowerCase()
  const newPrivate = newScope === 'private'
  const lines = []
  for (const asked of ids) {
    // 「这条是不是就是刚写的那条」不能靠字符串前缀先判——同一秒写下的两条 id 前 8 位一模一样，
    // 先判就会把真正要处置的旧条目也当自己跳过（0.2.117 探针就是这么红的）。先读，读出来再判。
    const got = await flow.tryCall('memory_read', { id: asked }, exec, '读被取代的旧条目')
    let v = got.value
    let via = ''
    if (v && v.ambiguous === true) {
      const ids = candidateIdsOf(v)
      const others = ids.filter((one) => one !== newId)
      const n = ambiguousCountOf(v, ids)
      if (ids.length > 0 && others.length === 1) {
        const again = await flow.tryCall('memory_read', { id: others[0] }, exec, '读被取代的旧条目')
        if (again.value?.id === others[0]) {
          v = again.value
          via = `短 id ${asked} 先把刚写的 ${shorten(newId)} 也命中了（一共 ${n} 条），把它排除后只剩 ${shorten(others[0])}——按这条办的`
        }
      }
      if (!via) {
        lines.push(`- ${asked} 短 id 命中 ${n} 条，没替你挑一条——换成完整 id 再来一次，这 ${n} 条都还没动`)
        continue
      }
    }
    if (v && v.id === newId) {
      lines.push(`- ${shorten(newId)} 就是这次刚写的那一条，跳过了（一条记忆不能取代自己）`)
      continue
    }
    if (!v || v.found === false || !v.id) {
      // [local-patch 2026-12-13 P96] 别人 private 的条目在 memory_read 那边与「不存在」同形；
      // 这里拿可见性账再分一次，别把「你没有权限」说成「它被归档或删除了」。
      const hiddenNow = exec?.visibility?.hidden ?? null
      const askedKey = String(asked ?? '')
      const otherPrivate = hiddenHit(hiddenNow, askedKey)
      lines.push(
        otherPrivate
          ? `- ${asked} 是另一个 agent 的 private 记忆——你看不到，也不能改它。这次没有动它。`
          : `- ${asked} 没找到（可能已归档、已删除，或者 id 写错了）——它没有被改`,
      )
      continue
    }
    const id8 = shorten(v.id)
    const status = String(v.status ?? 'active')
    if (status === 'archived') {
      lines.push(`- ${id8}（${String(v.level ?? '')}）已经是 archived（作废），没动它`)
      continue
    }
    const oldText = String(v.content ?? '')
    if (oldText.includes(SUPERSEDE_MARK)) {
      lines.push(`- ${id8}（${String(v.level ?? '')}）正文里已经有一句「已被取代」，没重复追加`)
      continue
    }
    if (newPrivate) {
      const oldOwner = ownerScopeQuery(store, v.id)
      if (!oldOwner.ok) {
        lines.push(`- ${id8}（${String(v.level ?? '')}）的归属账暂时读不出来，无法确认它是不是 private；这次新写的是 private，不能冒险改它——它还没动。`)
        continue
      }
      if (oldOwner.scope !== 'private') {
        lines.push(`- ${id8}（${String(v.level ?? '')}）是公开条目，而这次新写的是 private——private 结论只属于你，不能替公开条目退位；这次没有动它。要改公开结论，请让新条用公开范围（workspace）再取代。`)
        continue
      }
    }
    const next = `${oldText}${oldText.endsWith('\n') || oldText.length === 0 ? '' : ' '}${supersedeLineOf({ newId, newHead, at: new Date(), shortOf: shorten })}`
    // [P613] 取代句只引用新条目的版本标签，旧条目要带着这句话就地退位，不能留成 active 再加一份 stale 副本。
    const patched = await flow.tryCall('memory_update', { id: v.id, content: next, status: 'stale', rewrite: true, __macroAppendOnly: true }, exec, '标为已被取代')
    const ok = patched.value?.ok === true
    if (!ok) {
      const why = String(patched.text ?? '').trim()
      lines.push(`- ${id8}（${String(v.level ?? '')}）找到了但没写进库${why ? `：${why.split('\n')[0]}` : ''}——它还是原样，别当成已经处置`)
      continue
    }
    // [0.73.0] 旧条正文被追加了取代句：刷新指纹，否则 memory_read 会把这次合法改写报成「对不上」。
    saveAnchor({
      workspace: workspaceOfExec(exec),
      dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
      id: v.id,
      content: next,
    })
    const evidenceWarning = syncAutoEvidence({ exec, meowDir, id: v.id, level: v.level, reason: 'supersede' })
    lines.push(
      status === 'stale'
        ? `- ${id8}（${String(v.level ?? '')}）本来就是 stale，只补了一句「已被取代」`
        : `- ${id8}（${String(v.level ?? '')}）已标 stale，正文末尾补了一句「已被取代」`,
    )
    if (evidenceWarning !== '') lines.push(`  · ${evidenceWarning}`)
    // 是靠排除法认出来的时候，必须把「为什么是这条」写出来——否则回执读起来像我替你挑了一条。
    if (via) lines.push(`  · ${via}`)
  }
  const head = [`取代（新写的 ${shorten(newId)} 接管这些条目的位置；旧条目一条都没删，只是不再算「在用」）：`]
  const tail = []
  if (extra.length > 0) {
    tail.push(`超出 ${SUPERSEDE_MAX} 条上限的 ${extra.length} 条这次没有处理：${extra.join('、')}——要一起处置就分两次调。`)
  }
  tail.push('反悔办法：旧条目保留作历史，不原地改回 active；用 memory_remember 写一条恢复后的当前说法，把还在用的继任者列进 supersedes，让它正常退位、新条接管。')
  const out = [...(lead ? [lead] : []), ...head, ...lines, ...tail]
  return out.join('\n')
}

/**
 * [macro-memory 0.19.0 · W5 F1] 这条新写的记忆能不能切出四个槽位；能就落库并回一行。
 *
 * 三件事都在这里：切（`slotsOf`，纯规则零 key）、存（`saveSlots`，宏层自己的表 `memory_slots`）、
 * 印（`slotsLineOf`，与 `memory_read` 共用同一行格式）。切不出来返回空串——**不硬切，也不说废话**：
 * 回执与 0.18.0 逐字节一样（判据 S 系列守这条）。
 */
function slotsAfterWrite({ meowDir, exec, id, level, content }) {
  const slots = slotsOf(content)
  if (slots === null) return ''
  const dir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
  const saved = saveSlots({ workspace: workspaceOfExec(exec), dir, id, level, slots })
  return saved ? slotsLineOf(slots) : ''
}

export function createRemember({ flow, config = {}, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_remember',
    description:
      '写入记忆；重复自动合并，links 固化关联。supersedes 标旧条 stale 并追加取代句，不删除。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        content: { type: 'string', description: '要记住的内容。fact/lesson 一句话（≤60 字），topic ≤300 字；涉及用户原话必须保留措辞。' },
        project: { type: 'string', description: "归属：'全局' 或项目名；同时属于多个项目用英文逗号分隔。" },
        keywords: { type: 'array', items: { type: 'string' }, description: '8–13 个检索关键词，按「用户提到哪些词时该召回它」反向想。' },
        importance: { type: 'integer', description: '4=红线致命 3=主人强调/全局适用 2=抽象决策 1=琐碎' },
        level: { type: 'string', enum: LEVELS, description: '记忆层级，默认 fact。' },
        pattern_key: {
          type: 'string',
          description: '仅 lesson：模式键（2–40 位 kebab-case），够阈值只提名 rules。',
        },
        // [local-patch 2026-12-14 P201] 以前 schema 里没有 scope，模型不知道有这个口子；
        // 函数层又对写错的 scope 静默退回默认，别人 private→workspace 就是这么发生的。
        scope: { type: 'string', enum: ['private', 'workspace', 'global'], description: '可见范围：private 只有写它的 agent 看得见；workspace 本工作区（默认）；global 跨工作区。' },
        subcategory: { type: 'string', enum: PROJECT_SUBCATEGORIES, description: 'level=project 专用子类。' },
        goal: { type: 'string', description: 'topic 的目标句（这个窗口要把什么事做成）。' },
        // [0.51.3 · 长文文档] 同一篇长文的每条记忆共用一个 docId，读的时候用 memory_search 的 docScope 整篇取回。
        docId: { type: 'string', description: '文档 id；同篇每条传同一个值。' },
        docTitle: { type: 'string', description: '展示标题；需配 docId。' },
        corrected: { type: 'boolean', description: '是否来自主人纠正（level=lesson 用）。' },
        evidence_level: { type: 'string', enum: EVIDENCE_LEVELS, description: '证据等级：reported=agent自报（默认 fact 等）；candidate=待证候选（默认新 lesson）；verified=已核验；disputed=已被反驳或纠正。后两者必须附 evidence_ref。只记声明的依据，不改正文。' },
        evidence_ref: { type: 'string', description: '证据依据（≤240字）：读过哪份原始输出、跑了什么独立复测、用户纠正了什么。标已核验/被反驳时必填。' },
        // [0.73.0] 原文锚点：引用要能回到原话——可选，存宏层旁表 memory_anchors，memory_read 时印出来。
        source_quote: { type: 'string', description: '可选：原文逐字摘录（≤200 字）。' },
        source_ref: { type: 'string', description: '可选：原文位置（会话/消息 id 等）。' },
        // [macro-fusion 0.2.87] 合并以前是「拿这次的参数把旧条目整条盖掉」：关键词被换掉、归属被搬走、
        // 更短的内容把旧细节吃掉。现在合并只做加法（关键词并集 / 归属不动 / 变短默认不换），
        // 这个开关是「我确实要压缩」的逃生口——不给这个口子，保护就变成了不能更新。
        overwrite: {
          type: 'boolean',
          description: '合并时允许用新内容覆盖旧内容（默认 false：更短且非逐字同句拒换）。',
        },
        // [macro-fusion 0.2.117] 取代不是删除：旧条目留着，只是降格成 stale 并在正文里指向新的那条。
        supersedes: {
          type: 'array',
          items: { type: 'string' },
          description: '被新条顶掉的旧 id（最多 5 条，可短 id）。旧条标 stale 并追加取代句，不删除；恢复请写新条并取代继任者。',
        },
        // [0.49.0 · W6 F9] 「这条什么时候过期」写在旁表里，只提醒、不删除。
        // 不填时只从明确的截止语义推断；普通历史日期不会被当成到期日。
        expires_hint: {
          type: 'string',
          description: '到期提示；none 清除',
        },
        links: LINKS_SCHEMA,
      },
      required: ['content', 'project', 'keywords', 'importance'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      // [local-patch 2026-12-14 P167] 上游对 content: 123 抛「content 参数必填」——
      // 那是一句「没给」的话，可调用方明明给了。形状错在融合层先说清，别让它读成自己漏了字段。
      if (args.content !== undefined && args.content !== null && typeof args.content !== 'string') {
        throw shapeArgError('memory_remember', 'content', args.content, '一条都没写')
      }
      // [local-patch 2026-12-14 P246] subcategory / goal 给非字符串时，上游只看 typeof === 'string'，
      // 静默丢掉后回执照说「记忆已写入」。先把形状拦住，别把丢字段说成写好了。
      for (const field of ['subcategory', 'goal', 'source_quote', 'source_ref']) {
        const value = args[field]
        if (value !== undefined && value !== null && typeof value !== 'string') {
          throw shapeArgError('memory_remember', field, value, '一条都没写')
        }
      }
      // [local-patch 2026-12-14 P221] links 给非数组时以前照样把记忆写进去，到写完才说链接没生效；
      // update 在 P219 已在入口拒绝，同一字段两套口径会让人以为 remember 的链接已排队。先拒再写。
      if (args.links !== undefined && args.links !== null && !Array.isArray(args.links)) {
        return `memory_remember：links 要给成数组（邻居 id，或 {id, note} 对象），你给的是 ${shapeOf(args.links)}——不是数组，这 1 条没法用（这跟「没给 links」不是一回事）；这次一条都没写。把 links 写成数组再调一次。`
      }
      // [local-patch 2026-12-14 P198] expires_hint 给数字 / 布尔时，回执一个字都不提：记忆照写、
      // 到期账没落，用户以为提醒也记下了。update 早已按形状拒绝（P190），这里同一口径。
      if (args.expires_hint !== undefined && args.expires_hint !== null && typeof args.expires_hint !== 'string') {
        throw shapeArgError('memory_remember', 'expires_hint', args.expires_hint, '一条都没写')
      }
      // [P609] 上游先 trim level 再按层决定默认范围；归属与合并守卫必须用同一个落库层，否则带空白的 user/soul 会被当成 workspace。
      const levelAsked = typeof args.level === 'string' ? args.level.trim() : ''
      const effectiveLevel = LEVELS.includes(levelAsked) ? levelAsked : 'fact'
      // [local-patch 2026-12-16 P431] pattern_key 只给 lesson：写错键形状或在非 lesson 上给，都在写入前停手，
      // 别把 pattern:key 塞进 fact/rules 或悄悄丢掉；keywords 已满 24 个也不写，免得新标签被上限挤掉。
      let patternKey = ''
      if (args.pattern_key !== undefined && args.pattern_key !== null) {
        if (typeof args.pattern_key !== 'string') {
          return `这次没写：pattern_key 要给成字符串（kebab-case，如 stale-lock），你给的是 ${shapeOf(args.pattern_key)}——这跟「没给」不是一回事。`
        }
        const parsedKey = normalizePatternKey(args.pattern_key)
        if (!parsedKey.ok) {
          return `这次没写：pattern_key ${parsedKey.reason === 'empty' ? '不能是空字符串' : '只认 2–40 位小写字母/数字/点/下划线/连字符（以字母或数字开头，如 stale-lock）'}，你给的是「${args.pattern_key}」。`
        }
        if (effectiveLevel !== 'lesson') {
          return `这次没写：pattern_key 只给 level="lesson" 用；你这条 level 是「${effectiveLevel}」——把 level 改成 lesson，或去掉 pattern_key 再调一次。`
        }
        const kwNeeded = patternKeywordOf(parsedKey.key)
        if (!Array.isArray(args.keywords)) {
          return `这次没写：pattern_key 要靠 keywords 数组里的 ${kwNeeded} 保存；这次 keywords 给的是 ${shapeOf(args.keywords)}，请改成字符串数组后再带 pattern_key 调一次。`
        }
        const kwList = args.keywords
        const kwHas = kwList.some((k) => typeof k === 'string' && k.trim().toLowerCase() === kwNeeded)
        if (!kwHas && kwList.length >= KEYWORDS_CAP) {
          return `这次没写：keywords 已经有 ${kwList.length} 个（上限 ${KEYWORDS_CAP}），再加 ${kwNeeded} 会被上限挤掉；先删掉一个旧关键词，或把 ${kwNeeded} 直接放进 keywords，再调一次。`
        }
        patternKey = parsedKey.key
      }
      // [local-patch 2026-12-14 P201] scope 写错一个字母，owner 表会静默退回该层默认（fact→workspace），
      // 回执一个字不提，用户以为收窄成 private 了。宽与窄不是同一件事，先拒绝再写。
      if (args.scope !== undefined && args.scope !== null) {
        if (typeof args.scope !== 'string') {
          return `这次没写：scope 要给成字符串（private / workspace / global），你给的是 ${shapeOf(args.scope)}——这跟「没给」不是一回事。`
        }
        const asked = args.scope.trim().toLowerCase()
        if (!['private', 'workspace', 'global'].includes(asked)) {
          return `这次没写：scope 只认 private（只有写它的 agent 看得见）/ workspace（本工作区，默认）/ global（跨工作区），你给的是「${args.scope}」。写错一个字母就会被当成 workspace 让更多人看见，所以这里不猜——按你要的范围改好再调一次。`
        }
      }
      // [local-patch 2026-12-14 P202] docId/docTitle 给数字、overwrite/corrected 给字符串时，
      // 以前既不落库也不吭声：整篇取回分组没建、覆盖开关没拨，回执只说「记忆已写入」。
      for (const [field, kind] of [['docId', 'string'], ['docTitle', 'string'], ['corrected', 'boolean'], ['overwrite', 'boolean']]) {
        const v = args[field]
        if (v !== undefined && v !== null && typeof v !== kind) {
          if (kind === 'boolean') {
            throw new Error(`memory_remember：${field} 要给成 true 或 false（boolean），你给的是 ${shapeOf(v)}——这跟「没给」不是一回事，这次一条都没写。`)
          }
          throw shapeArgError('memory_remember', field, v, '一条都没写')
        }
      }
      // [P559] 证据等级必须先验证，不能等记忆写进去后才说依据字段给错了。
      let evidenceAsked = ''
      let evidenceRef = ''
      if (args.evidence_level !== undefined && args.evidence_level !== null) {
        if (typeof args.evidence_level !== 'string') throw shapeArgError('memory_remember', 'evidence_level', args.evidence_level, '一条都没写')
        evidenceAsked = normalizeEvidenceLevel(args.evidence_level)
        if (evidenceAsked === '') return `这次没写：evidence_level 只认 ${EVIDENCE_LEVELS.join(' / ')}，收到的是「${String(args.evidence_level)}」。没有悄悄退回默认，改好再调一次。`
      }
      if (args.evidence_ref !== undefined && args.evidence_ref !== null) {
        if (typeof args.evidence_ref !== 'string') throw shapeArgError('memory_remember', 'evidence_ref', args.evidence_ref, '一条都没写')
        evidenceRef = args.evidence_ref.trim()
      }
      if (evidenceRef !== '' && evidenceAsked === '') return '这次没写：evidence_ref 要说明哪一级的证据，请同时给 evidence_level（例如 verified）。只给依据时这里不猜该升级还是降级。'
      if ((evidenceAsked === 'verified' || evidenceAsked === 'disputed') && evidenceRef === '' && !(evidenceAsked === 'verified' && args.corrected === true)) {
        return `这次一条都没写：evidence_level=${evidenceAsked} 必须同时给 evidence_ref，说明${evidenceAsked === 'verified' ? '核验了什么、从哪里看到' : '谁纠正了什么、哪里与新证据冲突'}。不能只凭一句自报就记成已核验。`
      }
      // [macro-memory 0.19.0 · F51] keywords 的前置自证已上提到装配层（tools.js 的 withRequiredArgs）：
      // 一处代码按各工具自己声明的 required 查，八支工具共用一份报错格式。这里不再抄第二份。
      // [0.61.0] 写入前先归一 project：同一项目已有别名时，别再制造第二套写法。
      // 只碰这一个字段；正文、层级、关键词与调用方其余参数原样传。
      let writeArgs = args
      let projectChanges = []
      const askedProject = typeof args.project === 'string' ? args.project.trim() : ''
      if (askedProject !== '') {
        try {
          const aliasWorkspace = workspaceOfExec(exec)
          const aliasDir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
          const index = projectIndex({
            workspace: aliasWorkspace,
            dir: aliasDir,
            hidden: exec?.visibility?.hidden ?? null,
          })
          const normalized = canonicalizeProjectField(askedProject, {
            workspace: aliasWorkspace,
            dir: aliasDir,
            index,
          })
          if (normalized.value !== askedProject) {
            writeArgs = { ...args, project: normalized.value }
            projectChanges = normalized.changes
          }
        } catch {
          // 归一失败不能挡住写入：库里的名字原样存，dream/audit 之后还能修。
          writeArgs = args
        }
      }
      const payload = pick(writeArgs, ['content', 'level', 'project', 'subcategory', 'goal', 'docId', 'docTitle', 'importance', 'corrected', 'keywords', 'overwrite'])
      // [P614] 合法层名先归一；无效层名原样交给上游明确告警并落 fact，不能在宏层先悄悄改成 fact。
      payload.level = args.level === undefined ? effectiveLevel : LEVELS.includes(levelAsked) ? levelAsked : args.level
      if (patternKey && Array.isArray(payload.keywords)) {
        const kwNeeded = patternKeywordOf(patternKey)
        const hasNeeded = payload.keywords.some((k) => typeof k === 'string' && k.trim().toLowerCase() === kwNeeded)
        if (!hasNeeded) payload.keywords = [...payload.keywords, kwNeeded]
      }
      // [P608/P610] 显式 private 的增补或逐字同文都只能并入本人拥有的条目。
      // 同文跨所有者合并会把私有标签、重要度、文档写进对方的公开行，且不产生调用者自己的私密副本。
      // 归属账读不出或候选不属于本人时宁可不合并，由上游另落新条后再记录私密归属。
      if (normalizeScope(args.scope, effectiveLevel) === 'private') {
        const mergeSelf = String(exec?.visibility?.self || exec?.agent?.id || exec?.agentId || '').trim()
        const mergeOwnerStore = ownerStoreFor(exec, meowDir)
        payload.__macroPrivateMergeAllowed = (row) => {
          if (!row || typeof row.id !== 'string' || row.id === '') return false
          if (mergeSelf === '' || !mergeOwnerStore) return false
          try {
            const got = typeof mergeOwnerStore.ownerLookup === 'function'
              ? mergeOwnerStore.ownerLookup([row.id])
              : { ok: true, map: mergeOwnerStore.ownersOf([row.id]) }
            const boundary = got?.ok === true && got.map ? got.map.get(row.id) : null
            return boundary?.owner === mergeSelf
          } catch {
            return false
          }
        }
      }
      const main = await flow.call('memory_remember', payload, exec)
      // [macro-fusion 0.2.50] 上游回执空掉时不能把「没写进去」当成功：这里先看一眼有没有字。
      const said = String(main.text ?? '').trim()
      const sup = supersedeAskedOf(args.supersedes)
      if (said.length === 0) {
        const skip =
          sup.ids.length > 0 || sup.extra.length > 0
            ? '\n\n取代这次一条都没做：新条目连 id 都没拿到，不能把旧的指向一个不存在的新条目。'
            : ''
        return `写入这次没有任何回执（既没说写进了哪一层，也没说为什么没写）——这不是「已经记住了」：先 memory_search 查一眼这条内容在不在库里，再决定要不要重试。${skip}`
      }
      const newId = main.value?.id
      const shortOf = newId ? shortenerFor(exec, meowDir) : null
      const workspace = workspaceOfExec(exec)
      const dir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
      const writeRow = newId ? currentRow({ workspace, dir, id: newId }).row : null
      const storedContent = typeof writeRow?.content === 'string'
        ? writeRow.content
        : typeof args.content === 'string' ? args.content : ''
      const askedContent = typeof args.content === 'string' ? args.content.trim() : ''
      // [local-patch 2026-12-16 P408] 合并拒换时库里仍是旧正文；旁表要描述库里那一行，不许拿没入库的入参重算。
      const contentKept = Boolean(newId && writeRow && storedContent !== askedContent)
      // [local-patch 2026-12-19 P611] 回读等于请求正文不代表这次写了正文：合并可只改元数据。由上游按写前旧正文给出真实变化，旁表才跟着正文走。
      const contentChanged = Boolean(newId && !contentKept && main.value?.__macroContentChanged !== false)
      // [0.47.0] 先落归属再拼回执：scope 传 private 时，后续读侧的 hidden 全靠这一条。
      let ownerRecorded = false
      if (newId) {
        ownerRecorded = recordOwnerFor(exec, meowDir, {
          id: newId,
          level: effectiveLevel,
          scope: args.scope,
        })
        if (!ownerRecorded) {
          ownerRecorded = recordOwnerFor(exec, meowDir, {
            id: newId,
            level: effectiveLevel,
            scope: args.scope,
          })
        }
        const wantedScope = normalizeScope(args.scope, effectiveLevel)
        if (!ownerRecorded && wantedScope === 'private') {
          let archived = false
          let archiveNote = ''
          const ownerStore = ownerStoreFor(exec, meowDir)
          const ownerLookupOk = ownerStore && typeof ownerStore.ownerLookup === 'function' ? ownerStore.ownerLookup([newId]).ok : false
          const ownerWhy = ownerLookupOk ? '归属账暂时写不进去' : '归属账暂时读不出来'
          try {
            const cast = await flow.call('memory_update', { id: newId, status: 'archived' }, exec)
            archived = String(currentRow({ workspace, dir, id: newId }).row?.status ?? '') === 'archived'
            if (!archived) archiveNote = String(cast?.text ?? '').slice(0, 120)
          } catch (err) {
            archiveNote = String(err?.message ?? err)
          }
          const skip = []
          if (sup.ids.length > 0 || sup.extra.length > 0) {
            skip.push(`取代这次一条都没做：${ownerWhy}，没法确认新条和旧条的可见范围；这次新写的是 private，不能冒险改旧条——它还没动。`)
          }
          if (Array.isArray(args.links) && args.links.length > 0) skip.push('links 这次也没连：这条还没落稳。')
          const suffix = skip.length > 0 ? `\n\n${skip.join('\n')}` : ''
          if (archived) {
            return `${said}\n\n私密归属这次没有记上（${ownerWhy}）。这条已自动标成 archived（id=${newId}），后续的到期、链接、取代、巩固都没有做。归属账恢复后用 memory_update 把 scope 改回 private 并设 status=active，再继续处理。${suffix}`
          }
          return `${said}\n\n私密归属这次没有记上（${ownerWhy}），也没能自动归档${archiveNote ? `（${archiveNote}）` : ''}；这条仍是 active，别的 agent 可能搜到。请立刻用 memory_update 设 status=archived，修好归属账后再恢复 private。${suffix}`
        }
      }
      const out = [said]
      if (newId && !ownerRecorded) {
        out.push('归属账这次没记上：记忆本身已写入，但别人看见时不会带来源标签，scope 也不能算已经确认。')
      }
      // [macro-memory 0.19.0 · W5 F1] 槽位紧跟正文：它说的是「这一条长什么样」，属于写入这句回执本身，
      // 不属于后面的处置（取代 / 巩固 / 自检）。切不出来就一个字不加。
      if (newId && expiryOn(config) && (contentChanged || typeof args.expires_hint === 'string')) {
        const expiryLine = expiryAfterWrite({
          workspace,
          dir,
          id: newId,
          content: storedContent,
          explicit: typeof args.expires_hint === 'string' ? args.expires_hint : '',
        })
        if (expiryLine) out.push(expiryLine)
      }
      if (newId && contentChanged) {
        const slotLine = slotsAfterWrite({
          meowDir,
          exec,
          id: newId,
          level: typeof writeRow?.level === 'string' && writeRow.level !== '' ? writeRow.level : effectiveLevel,
          content: storedContent,
        })
        if (slotLine) out.push(slotLine)
      }
      // [0.73.0] 原文锚点与正文指纹：新建或真正改写正文时更新指纹；显式补原文位置仍可单独落锚点。
      const anchorQuote = !contentKept && typeof args.source_quote === 'string' ? args.source_quote.trim() : ''
      const anchorRef = !contentKept && typeof args.source_ref === 'string' ? args.source_ref.trim() : ''
      if (newId && (contentChanged || anchorQuote !== '' || anchorRef !== '')) {
        if (saveAnchor({ workspace, dir, id: newId, content: storedContent, quote: anchorQuote || null, ref: anchorRef || null })) {
          const anchorLine = anchorSavedNote({ quote: anchorQuote, ref: anchorRef })
          if (anchorLine) out.push(anchorLine)
        }
      }
      // [P559] 证据等级跟随真正落库的那一版；合并拒换且没显式声明时不碰旧记录。
      const actualLevel = typeof writeRow?.level === 'string' && writeRow.level !== '' ? writeRow.level : effectiveLevel
      const correctedSeed = args.corrected === true && evidenceAsked === '' && actualLevel === 'lesson'
      const explicitEvidence = evidenceAsked !== '' || correctedSeed
      if (newId && (contentChanged || (!contentKept && explicitEvidence))) {
        const evidenceGrade = evidenceAsked !== '' ? evidenceAsked : correctedSeed ? 'verified' : null
        const evidenceWhy = evidenceRef !== '' ? evidenceRef : correctedSeed ? '用户纠正（corrected=true）' : null
        const savedEvidence = saveEvidence({ workspace, dir, id: newId, content: storedContent, level: actualLevel, grade: evidenceGrade, ref: evidenceWhy, reason: 'remember' })
        if (!savedEvidence.ok) out.push(evidenceSavedNote(savedEvidence, { explicit: explicitEvidence }))
        else if (explicitEvidence) out.push(evidenceSavedNote(savedEvidence, { explicit: true }))
        else if (savedEvidence.demoted && ['verified', 'disputed'].includes(savedEvidence.previous?.grade)) out.push(evidenceSavedNote(savedEvidence))
      } else if (newId && contentKept && evidenceAsked !== '') {
        out.push('证据等级没有改：这次提交的是较短的不同正文，上游保留了旧条目；新正文对应的核验或反驳依据没有记到旧正文上。先读回原文核对，要更新旧条目请用 memory_update 明确写入并绑定依据。')
      }
      // [0.38.0 · L0] 入库检测只做提示：命中的行号与类型进回执，正文按原样存。
      // [local-patch 2026-12-16 P428] 合并拒换时库里仍是旧正文，扫 args.content 会拿没入库的
      // 新文字报密钥、写 secret-hits.jsonl；必须扫 storedContent（实际在库那一版）。
      if (newId && contentChanged) {
        const warn = secretNote({
          content: storedContent,
          id: newId,
          workspace: workspaceOfExec(exec),
          dir: typeof meowDir === 'function' ? meowDir() : '.dsh-meow',
        })
        if (warn) out.push(warn)
      }
      // [local-patch 2026-12-16 P431] pattern_key 已写进关键词时数一次复发；只读当前工作区，
      // 只提名 rules 候选，不自动改层级，也不把别人的 private 行算进来。
      if (newId && patternKey) {
        const storedKeys = patternKeysOfKeywords(writeRow?.keywords)
        if (writeRow && !storedKeys.includes(patternKey)) {
          out.push(`- 🧭 pattern_key 这次没留在库里（关键词里没看到 ${patternKeywordOf(patternKey)}）；检查 keywords 是否到上限后，用 memory_update 把它补进去。`)
        } else {
          const stats = collectPatternStats({ workspace, dir, hidden: exec?.visibility?.hidden ?? null })
          const hit = stats.status === 'ok' ? stats.patterns.find((one) => one.key === patternKey) : null
          out.push(
            patternProgressNote({
              key: patternKey,
              status: stats.status,
              error: stats.error,
              total: hit?.total ?? 0,
              tasks: hit?.tasks ?? 0,
            }),
          )
        }
      }
      // [0.49.3] 写入口的项目名提示：以前只提示、不改 caller 的 project，结果下一次还写新别名。
      // [0.61.0] 先归一（能证明同一项目的变体），归一后再看还有没有语义近名可提示。
      if (newId) {
        const canonicalNote = projectCanonicalNote(projectChanges, { repair: false })
        if (canonicalNote) out.push(canonicalNote)
        const finalProject = typeof writeArgs.project === 'string' ? writeArgs.project : ''
        if (canonicalNote === '' && splitProjectNames(finalProject).some((name) => name !== '全局')) {
          const aliasWorkspace = workspaceOfExec(exec)
          const aliasDir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
          const note = projectAliasNote(
            finalProject,
            projectIndex({
              workspace: aliasWorkspace,
              dir: aliasDir,
              hidden: exec?.visibility?.hidden ?? null,
            }),
            { anchor: projectAnchor({ workspace: aliasWorkspace, dir: aliasDir }) },
          )
          if (note) out.push(note)
        }
      }
      if (sup.notes.length > 0) out.push(...sup.notes)
      if (sup.ids.length > 0 || sup.extra.length > 0) {
        if (!newId) {
          out.push('取代这次一条都没做：新条目没拿到 id（上游只回了文字），没有「新 id」可写进取代句。先用 memory_search 找到这条的新 id，再逐条 memory_update。')
        } else if (contentKept) {
          // [local-patch 2026-12-16 P424] 合并拒换时库里仍是旧正文；不能拿 args.content 去把旧条标 stale。
          out.push(`取代这次一条都没做：这次并进已有条目 ${shortOf ? shortOf(newId) : newId} 时正文没换（库里仍是旧版），不能拿没入库的新内容去把旧条标 stale。要真替换正文再取代，请带 overwrite: true 重写一次；旧条目这次一条都没动。`)
        } else {
          out.push(
            await markSuperseded({
              flow,
              exec,
              ids: sup.ids,
              extra: sup.extra,
              newId,
              newHead: typeof args.content === 'string' ? args.content : '',
              shortOf,
              meowDir,
              scope: args.scope,
            }),
          )
        }
      }
      // [macro-fusion 0.4.0] P3：人没点名要取代时，替人看一眼「库里有没有同一件事的旧说法」。
      // 默认 apply，但先过 P800 方向闸：只自动退位有当前性证据的冲突，近似重复与方向不明的候选
      // 降回建议。apply 与 suggest 仍复用同一个 markSuperseded 处置通道。off 连那一枪检索都不打。
      const autoMode = supersedeMode(config)
      if (autoMode !== 'off' && newId && !contentKept) {
        const cands = await supersedeAdvice({
          flow,
          exec,
          content: typeof args.content === 'string' ? args.content : '',
          project: args.project,
          level: effectiveLevel,
          keywords: args.keywords,
          newId,
          // 人已经点名要取代的那几条不再重复建议：他刚刚已经处置过了。
          skipIds: [...sup.ids, ...sup.extra],
          meowDir,
        })
        if (cands.length > 0) {
          if (autoMode === 'apply') {
            const { apply: fresh, held } = partitionAutoSupersede(args.content, cands)
            if (fresh.length > 0) {
              out.push(
                await markSuperseded({
                  flow,
                  exec,
                  ids: fresh.map((one) => one.id),
                  extra: [],
                  newId,
                  newHead: typeof args.content === 'string' ? args.content : '',
                  lead: supersedeApplyLead(fresh),
                  shortOf,
                  meowDir,
                  scope: args.scope,
                }),
              )
            }
            const holdNote = supersedeHoldNote(held)
            if (holdNote) out.push(holdNote)
          } else {
            out.push(supersedeSuggestNote(cands))
          }
        }
      }
      const linked = await flow.applyLinks(newId, args.links, exec, 'remember')
      if (linked) out.push(linked)
      // 巩固放在最后：此时新条已落库、id 已拿到，而且取代已经做完——巩固材料里不该再出现刚被顶掉的那条。
      const mode = consolidateMode(config)
      if (mode !== 'off' && newId) {
        const note = await consolidateAfterWrite({ flow, exec, mode, newId, project: args.project, keywords: args.keywords, scope: args.scope, meowDir, shortOf })
        if (note) out.push(note)
      }
      // [macro-fusion 0.9.3] F19：salience 自检放在**最后**——它只评论这一条，不该夹在取代/巩固中间。
      // 而且只在真拿到 id 时说话：`said` 为空的那条路（上游没回执）已经明确说「这不是已经记住了」，
      // 再贴一句「下次会用到哪一句」等于催人给一条没写进库的东西下判断。
      if (newId) {
        const hint = salienceHintOf({ content: typeof args.content === 'string' ? args.content : '', mode: salienceMode(config), level: effectiveLevel })
        if (hint) out.push(hint)
      }
      return out.join('\n\n')
    },
    presentCall(args) {
      return { card: 'generic', title: cardTitle('写入记忆', args.project), kind: 'write' }
    },
  }
}
