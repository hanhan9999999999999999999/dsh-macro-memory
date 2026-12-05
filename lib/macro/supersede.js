// [macro-fusion 0.4.0] P3：自动 supersedes（默认只给建议，apply 才动库）。
//
// 病：`conflictCandidates`（vendor/meow-memory/lib/index.js:3692）已经在写侧认出「同一件事的另一种说法」，
// 但只印一句 ⚠️ 提醒，要不要标 stale 全靠人。长期库里最伤的不是重复措辞，是**旧结论冒充现状**：
// 四条 fact 并排写着「当前版本是 X」，检索时读到哪条算数没有答案。
//
// 为什么在 macro 侧判、而不是把 meow 的那个函数搬过来用：融合层只能通过 `flow.call` 走工具面，
// 拿不到 vendor 的内部函数。所以这里按同一套硬事实（版本号 / 日期 / 状态词 / 数值 / 路径）重写一份判据，
// 用两条判据把「漂移」钉住：①两处正则字面量必须逐字相同（verify 的 as: 块）；
// ②同一批 fixture 在两处跑出同一结论（tools/probe-supersede.mjs 的一致性对照）。
//
// 判据刻意窄（宁可漏，不可误杀）：只报「它写 A，你这次写 B」这种硬事实；相似度门槛 0.3；
// 数值与路径两类还要求逐字重复度 ≥ 0.5——同一句话的改写才比数字，否则「3 条」跟「5 条」到处撞。

export const SUPERSEDE_ROWS = 20
export const SUPERSEDE_MAX = 3
export const SUPERSEDE_SIM = 0.3
export const SUPERSEDE_REPEAT = 0.5

// 与 vendor/meow-memory/lib/index.js:3669-3670 逐字相同（verify 的 as: 块钉着这两行）。
const VERSION_TOKEN = /(?:^|[^\w.])(\d+\.\d+(?:\.\d+){0,2})(?![\w.])/g
const DATE_TOKEN = /(?:^|\D)(\d{4}-\d{2}-\d{2})(?!\d)/g
// 路径：`D:\a\b`、`./x/y`、`tools/foo.mjs` 都收；判据是「同一个文件名、不同目录」。
const PATH_TOKEN = /(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|[\w.-]+[\\/])[\w.\\/-]+/g
// 数值 + 单位：只说「同一个单位下两个不同的数」，跨单位不比（27 支 vs 26 条不是同一件事）。
const NUM_UNIT = /(\d[\d,]*)\s*(支|条|个|次|毫秒|ms|秒|%|B|KB|MB)/g
const DONE_WORDS = ['已落地', '已完成', '已合并', '已修复', '已上线', '开着', '启用着']
const TODO_WORDS = ['未开始', '未做', '未落地', '还没做', '关着', '禁用']

function numOf(text) {
  const n = Number(String(text).replace(/,/g, ''))
  return Number.isFinite(n) ? n : null
}

function basenameOf(path) {
  const parts = String(path).split(/[\\/]/).filter((one) => one !== '' && one !== '.' && one !== '..')
  return parts.length === 0 ? '' : parts[parts.length - 1]
}

export function tokensOf(text) {
  const s = String(text ?? '')
  const versions = new Set()
  const dates = new Set()
  const nums = new Map()
  const bases = new Map()
  let m
  VERSION_TOKEN.lastIndex = 0
  while ((m = VERSION_TOKEN.exec(s))) versions.add(m[1])
  DATE_TOKEN.lastIndex = 0
  while ((m = DATE_TOKEN.exec(s))) dates.add(m[1])
  NUM_UNIT.lastIndex = 0
  while ((m = NUM_UNIT.exec(s))) {
    const unit = m[2]
    const value = numOf(m[1])
    if (value === null) continue
    if (!nums.has(unit)) nums.set(unit, new Set())
    nums.get(unit).add(value)
  }
  PATH_TOKEN.lastIndex = 0
  while ((m = PATH_TOKEN.exec(s))) {
    const path = m[0].replace(/[.。，,;；:：]+$/, '')
    const base = basenameOf(path)
    if (base === '') continue
    if (!bases.has(base)) bases.set(base, new Set())
    bases.get(base).add(path)
  }
  return { versions, dates, nums, bases }
}

const only = (x, y) => [...x].filter((v) => !y.has(v))

function stateOf(text) {
  const s = String(text ?? '')
  const done = DONE_WORDS.find((w) => s.includes(w))
  const todo = todoHit(s)
  if (done && !todo) return { side: 'done', word: done }
  if (todo && !done) return { side: 'todo', word: todo }
  return null
}

function todoHit(s) {
  return TODO_WORDS.find((w) => s.includes(w))
}

// 主体闸门：两段话都带同一类硬事实，不代表它们在说同一个对象。
// 例：`插件版本 0.4.1` 与 `宿主版本 0.3.2` 都命中版本号，但主体不同，判成冲突就是误杀。
// 这里只在**两边都抽得出明确主体**时收窄；一边没主体（`当前 0.4.1`）就放行，宁可漏、不可误杀。
const SUBJECT_LEAD = /^(?:当前|现在|目前|这次|本次|这个|那个|这些|那些|其实|已经|刚刚|刚才|今天|昨天|明天|本|该|其|此)\s*/
const SUBJECT_TAIL =
  /(?:的|之|版本号|版本|日期|时间|数值|数量|条数|测试|用例|断言|结果|状态|进度|大小|体积|路径|位置|落点|发布|回滚|上线|下线|升级|降级|修复|变更|更新|迁移|为|是|在|有|达到|变成|改成|更新到|升到|降到|从|到)\s*$/
const SUBJECT_LOC = /\s+(?:上|里|中|下)\s*$/
const SUBJECT_STOP = new Set([
  '当前', '现在', '目前', '这次', '本次', '这个', '那个', '这些', '那些', '已经', '刚刚', '刚才',
  '今天', '昨天', '明天', '版本', '版本号', '日期', '时间', '数值', '数量', '条数', '测试', '用例',
  '断言', '结果', '状态', '进度', '大小', '体积', '路径', '位置', '落点', '项目', '文件', '工具',
  '内容', '东西', '事情', '情况', '问题', '功能', '值', '数',
  'the', 'a', 'an', 'and', 'or', 'of', 'for', 'with', 'from', 'to', 'in', 'on', 'at', 'is', 'are',
  'was', 'were', 'be', 'been', 'has', 'have', 'had', 'this', 'that', 'these', 'those', 'current',
  'now', 'latest', 'version', 'date', 'time', 'test', 'tests', 'suite', 'result', 'status', 'size',
  'path', 'file', 'project', 'tool', 'value', 'number', 'count',
])
const EVENT_WORDS = [
  '发布', '回滚', '上线', '下线', '升级', '降级', '合并', '拆分', '修复', '新增',
  '删除', '启用', '禁用', '迁移', '替换', '重写', '改版', '更新',
]

function firstFactIndex(text) {
  const s = String(text ?? '')
  let at = s.length
  const take = (re) => {
    re.lastIndex = 0
    const m = re.exec(s)
    if (m === null) return
    const off = m[0].indexOf(m[1])
    at = Math.min(at, m.index + (off < 0 ? 0 : off))
  }
  take(VERSION_TOKEN)
  take(DATE_TOKEN)
  take(NUM_UNIT)
  PATH_TOKEN.lastIndex = 0
  const path = PATH_TOKEN.exec(s)
  if (path !== null) at = Math.min(at, path.index)
  for (const word of [...DONE_WORDS, ...TODO_WORDS]) {
    const i = s.indexOf(word)
    if (i >= 0) at = Math.min(at, i)
  }
  return at === s.length ? -1 : at
}

function subjectTokensOf(text) {
  const s = String(text ?? '')
  const at = firstFactIndex(s)
  if (at <= 0) return []
  let head = s
    .slice(0, at)
    .replace(/[，。；：、！？,.;:!?「」『』（）()【】\[\]"'`]/g, ' ')
    .trim()
  // 反复剥掉「当前」「的」「版本」「发布」这类没有区分度的前后缀，直到剥不动。
  for (let i = 0; i < 4; i += 1) {
    const before = head
    head = head.replace(SUBJECT_LEAD, '').replace(SUBJECT_TAIL, '').replace(SUBJECT_LOC, '').trim()
    if (head === before) break
  }
  if (head === '') return []
  const out = []
  for (const raw of head.match(/[A-Za-z][A-Za-z0-9_.-]*/g) ?? []) {
    // 单个小写字母多半是冠词；单个大写字母是「项目 A / 方案 B」这种真主体。
    if (raw.length === 1 && raw !== raw.toUpperCase()) continue
    const one = raw.toLowerCase()
    if (!SUBJECT_STOP.has(one)) out.push(one)
  }
  for (const run of head.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (!SUBJECT_STOP.has(run)) out.push(run)
    // 长主体补双字：`记忆插件` 与 `记忆系统` 至少能在「记忆」上对上。
    if (run.length > 3) {
      for (let i = 0; i < run.length - 1; i += 1) {
        const bigram = run.slice(i, i + 2)
        if (!SUBJECT_STOP.has(bigram)) out.push(bigram)
      }
    }
  }
  return [...new Set(out)]
}

function relatedToken(a, b) {
  return a === b || (a.length >= 2 && b.includes(a)) || (b.length >= 2 && a.includes(b))
}

function subjectCompatible(content, oldText) {
  const A = subjectTokensOf(content)
  const B = subjectTokensOf(oldText)
  // 抽不出主体就不拦：这是「不知道」，不是「不同」。
  if (A.length === 0 || B.length === 0) return true
  // 只比中心词。`DSH 插件` 与 `DSH 宿主` 共享 DSH，但中心词不同，仍不是同一个主体。
  return relatedToken(A[A.length - 1], B[B.length - 1])
}

function eventCompatible(content, oldText) {
  const A = EVENT_WORDS.filter((word) => String(content ?? '').includes(word))
  const B = EVENT_WORDS.filter((word) => String(oldText ?? '').includes(word))
  if (A.length === 0 || B.length === 0) return true
  return A.some((word) => B.includes(word))
}

// 返回 null 或 { kind, mine, theirs }：mine 是「这次写的」，theirs 是「库里那条写的」。
export function conflictOf(content, oldText) {
  const c = hardConflictOf(content, oldText)
  if (c === null) return null
  if (!subjectCompatible(content, oldText)) return null
  if (!eventCompatible(content, oldText)) return null
  return c
}

function hardConflictOf(content, oldText) {
  const A = tokensOf(content)
  const B = tokensOf(oldText)
  // 版本号：两侧都有、且各不相同。
  const mineV = only(A.versions, B.versions)
  const theirV = only(B.versions, A.versions)
  if (mineV.length > 0 && theirV.length > 0) return { kind: '版本', mine: mineV, theirs: theirV }
  // 日期：同上。
  const mineD = only(A.dates, B.dates)
  const theirD = only(B.dates, A.dates)
  if (mineD.length > 0 && theirD.length > 0) return { kind: '日期', mine: mineD, theirs: theirD }
  // 状态词反转：一边说做完了、另一边说没做——这是结论互斥，比数字更要紧。
  const a = stateOf(content)
  const b = stateOf(oldText)
  if (a && b && a.side !== b.side) return { kind: '状态', mine: [a.word], theirs: [b.word] }
  // 数值：同一个单位、两侧都有、集合不相交。
  for (const [unit, setA] of A.nums) {
    const setB = B.nums.get(unit)
    if (!setB || setB.size === 0) continue
    const mineN = only(setA, setB)
    const theirN = only(setB, setA)
    if (mineN.length > 0 && theirN.length > 0) {
      return { kind: '数值', unit, mine: mineN.map(String), theirs: theirN.map(String) }
    }
  }
  // 路径：同一个文件名、不同目录（「同一主语换了地方」）。
  for (const [base, setA] of A.bases) {
    const setB = B.bases.get(base)
    if (!setB || setB.size === 0) continue
    const mineP = only(setA, setB)
    const theirP = only(setB, setA)
    if (mineP.length > 0 && theirP.length > 0) return { kind: '路径', mine: [...mineP], theirs: [...theirP] }
  }
  return null
}

export function supersedeMode(config = {}) {
  const raw = config?.autoSupersede
  // 与 consolidateMode 同一条纪律：没配就是默认那一档（suggest）；显式写错退到 off（不动库最安全）。
  if (raw === undefined || raw === null) return 'suggest'
  const mode = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return mode === 'off' || mode === 'suggest' || mode === 'apply' ? mode : 'off'
}

export function conflictCandidatesOf({ hits = [], content = '', newId = '', skipIds = [], max = SUPERSEDE_MAX } = {}) {
  const skip = new Set([newId, ...skipIds].filter((one) => typeof one === 'string' && one !== ''))
  const out = []
  for (const h of hits) {
    if (!h || typeof h.id !== 'string' || h.id === '') continue
    // 人已经点名要取代的那几条不重复建议——短 id 与完整 id 两种写法都认。
    if (skip.has(h.id) || skip.has(h.id.slice(0, 8))) continue
    const sim = Number(h.similarity ?? h.sim ?? NaN)
    if (!Number.isFinite(sim) || sim < SUPERSEDE_SIM) continue
    const rep = Number(h.repeat ?? NaN)
    const c = conflictOf(content, String(h.content ?? ''))
    if (!c) continue
    // 数值与路径两类天生容易撞（「3 条」「tools/x.mjs」满库都是），要求两条本来就是同一句话的改写。
    if ((c.kind === '数值' || c.kind === '路径') && !(Number.isFinite(rep) && rep >= SUPERSEDE_REPEAT)) continue
    out.push({
      id: h.id,
      id8: h.id.slice(0, 8),
      level: String(h.level ?? ''),
      sim: Math.round(sim * 1e3) / 1e3,
      repeat: Number.isFinite(rep) ? Math.round(rep * 1e3) / 1e3 : null,
      kind: c.kind,
      mine: c.mine,
      theirs: c.theirs,
      why: 'conflict',
    })
  }
  out.sort((a, b) => b.sim - a.sim)
  return out.slice(0, max)
}

function oneLine(c) {
  const where = c.level ? `${c.level} ` : ''
  if (c.why === 'duplicate') {
    return `- ${where}${c.id8}（${c.kind}）：它那一条和你要写的几乎是同一句话（重合 ${Math.round((c.sim || 0) * 100)}%）`
  }
  const mine = c.mine.join('/')
  const theirs = c.theirs.join('/')
  const unit = c.unit ? `${c.unit} ` : ''
  return `- ${where}${c.id8}（${c.kind}）：它写 ${unit}${theirs}，你这次写 ${unit}${mine}`
}

export function supersedeSuggestNote(cands = []) {
  if (cands.length === 0) return ''
  const lines = [
    `⚠️ 库里已经有几条在讲同一件事（autoSupersede: suggest——只建议，一个字没动库）：`,
    ...cands.map(oneLine),
    `确认要被取代就重写一次带 supersedes: [${cands.map((c) => `'${c.id8}'`).join(', ')}]（旧条会标 stale 并留一句「已被取代」，不删除）；若说的是不同对象，忽略这段。`,
  ]
  return lines.join('\n')
}

// apply 态：真正动库前先说清「要动谁、为什么」，动完由调用方把 markSuperseded 的结果接在后面。
export function supersedeApplyLead(cands = []) {
  if (cands.length === 0) return ''
  return [
    `自动取代（autoSupersede: apply）：${cands.length} 条旧说法要被降格（不删除，可 memory_update(status:'active') 反悔）`,
    ...cands.map(oneLine),
  ].join('\n')
}

// [macro-fusion 0.32.4] 冗余候选：和「冲突」是两件事。
//
// conflict 判的是「两条话互相矛盾」（数值/路径/状态对不上），前提是它们本来就说了同一件事；
// 可库里更常见的是另一种：同一件事被反复写成好几条，彼此并不矛盾，只是一遍遍重说。
// 这种条目不会被 conflict 判据收下，于是每次写都新增一条，重复越滚越多——
// 实测这个库里单是一句目标就存了 42 份，召回时前五名被同一句话的副本占满。
//
// 判据只认两种最硬的相似：开头 60 字一模一样，或者一条完整包含另一条且长度差不到六成。
// 宁可漏判，也不把「同一主题的两条不同内容」并掉——那是删用户的记忆，代价比留下重复大得多。
export const DUP_HEAD = 60

// meow 库把正文开头截成标题，长度就是这个数（`目标：让 dsh-macro-memory 真正跑起来并逐步上位平替所有记忆插件` = 42 字）。
export const DUP_TITLE = 42

function normText(input) {
  return String(input ?? '')
    .replace(/\s+/g, ' ')
    .replace(/[，。；：、！？,.;:!?「」『』（）()【】\[\]"'`]/g, '')
    .trim()
    .toLowerCase()
}

export function duplicateCandidatesOf({ hits = [], content = '', newId = '', skipIds = [], max = SUPERSEDE_MAX } = {}) {
  const skip = new Set([newId, ...skipIds].filter((one) => typeof one === 'string' && one !== ''))
  const mineRaw = normText(content)
  // 太短的正文（「好的」「收到」）没有判别力，任何两条都像，直接不判。
  if (mineRaw.length < 12) return []
  const mineHead = mineRaw.slice(0, DUP_HEAD)
  const out = []
  for (const h of hits) {
    if (!h || typeof h.id !== 'string' || h.id === '') continue
    if (skip.has(h.id) || skip.has(h.id.slice(0, 8))) continue
    // 命中项通常只有 title/preview（图节点与检索命中都不带全文），三层依次退着取。
    const oldRaw = normText(h.content || h.preview || h.title || '')
    // 标题相同是最硬的证据：新条目还没写进去、拿不到 title，但 meow 库的 title 就是正文开头截出来的，
    // 所以「旧标题是这次正文的前缀」等价于「两条的标题会是同一个」。
    const oldTitle = normText(h.title || '')
    const sameTitle = oldTitle.length >= 8 && (mineRaw.startsWith(oldTitle) || oldTitle === mineRaw.slice(0, DUP_TITLE))
    if (oldRaw.length < 12 && !sameTitle) continue
    const headSame = oldRaw.slice(0, DUP_HEAD) === mineHead
    const short = mineRaw.length <= oldRaw.length ? mineRaw : oldRaw
    const long = mineRaw.length <= oldRaw.length ? oldRaw : mineRaw
    const contained = short.length >= 20 && long.includes(short) && short.length / long.length >= 0.6
    if (!sameTitle && !headSame && !contained) continue
    out.push({
      id: h.id,
      id8: h.id.slice(0, 8),
      level: String(h.level ?? ''),
      sim: sameTitle ? 1 : Math.round((short.length / long.length) * 1e3) / 1e3,
      kind: sameTitle ? '同题' : headSame ? '同句' : '包含',
      mine: [],
      theirs: [],
      why: 'duplicate',
    })
  }
  out.sort((a, b) => b.sim - a.sim)
  return out.slice(0, max)
}

// 打一枪同层近邻检索（internal: true：这是我自己判「要不要取代」用的，不替用户记账、不抬召回次数）。
export async function supersedeAdvice({ flow, exec, content = '', project = '', level = '', keywords = [], newId = '', skipIds = [] } = {}) {
  const words = [...new Set((Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim()).filter(Boolean))]
  const query = words.length > 0 ? words.join(' ') : String(content).slice(0, 60).trim()
  if (query === '') return []
  const base = { query, level: level || 'fact', k: SUPERSEDE_ROWS, status: 'active', content_max: 0, internal: true }
  const proj = typeof project === 'string' ? project.trim() : ''
  if (proj !== '') base.project = proj
  // 没有 flow（纯脚本 / 单测 / 独立 CLI 路径）时这一步直接跳过：取代建议是锦上添花，
  // 缺了它写入照样成功，不能因为它抛错把整次写入带崩。
  if (typeof flow?.tryCall !== 'function') return []
  let got = null
  try {
    got = await flow.tryCall('memory_search', base, exec, '取代检查：同层近邻')
  } catch {
    return []
  }
  const hits = Array.isArray(got?.value?.hits) ? got.value.hits : []
  const conflicts = conflictCandidatesOf({ hits, content, newId, skipIds })
  const dups = duplicateCandidatesOf({ hits, content, newId, skipIds })
  // 冲突优先：一条既能判冲突又能判重复时，说「它和这次对不上」比说「它重复了」更有信息量。
  const seen = new Set(conflicts.map((c) => c.id))
  return [...conflicts, ...dups.filter((d) => !seen.has(d.id))]

}
