#!/usr/bin/env node
// 写入端通胀体检的量尺（0.4.0 P2.5 / PLAN-0.4 §5 P2.5）。
//
// 为什么要有这一支：verify 的 A58d 钉的是「三条新类的判据写在源码里、纯函数判得对」，
// 但它拿不到「真库里的读次数到底有没有被记」——而 P2.5 里最容易骗人的一格正是这个：
// 只要 read_count 永远是 0，`unused` 就会把整库报成「召回过没人读」，而且看起来完全正常。
// 所以这一支用真 sqlite 建临时库、真跑 registerMemoryTools，数真列上的数。
//
// 三条量的是三件事：
//   selfecho  关键词有多少逐字出现在正文里（自证率）——样本太小不算，0.67 不算
//   unused    hit_count > 0 且 read_count = 0——「排进过候选」与「真被读过」是两件事
//   inflate   近 30 天 fact 增速 vs 结论层增速（比值，不是绝对量）
//
// 不做的事：不连主人的真库（全在 tmpdir 里建）、不看时间（age 由样本自己给）。
import { root } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const hy = await import(pathToFileURL(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'graph.js')).href)
const graphSrc = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'graph.js'), 'utf8')
const meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const rd = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'read.js')).href)

const GREEN = (s) => `\u001b[32m${s}\u001b[0m`
const RED = (s) => `\u001b[31m${s}\u001b[0m`
let pass = 0
let fail = 0

function check(label, ok, extra) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}

const DAY = 86400000
const NOW = Date.now()

/** 一条星图节点。reads 不给就是「这个源没有这个字段」，与「记过 0 次」必须能分开。 */
function node(id, level, keywords, content, { hits = 0, reads, ageDays = 1, status = 'active' } = {}) {
  const one = {
    id,
    level,
    label: String(content).slice(0, 24),
    content,
    keywords,
    hits,
    status,
    importance: 2,
    createdAt: NOW - ageDays * DAY,
    updatedAt: NOW - ageDays * DAY,
  }
  if (reads !== undefined) one.reads = reads
  return one
}

function audit(nodes, edges = []) {
  const it = hy.auditHygieneSteps({ nodes, edges })
  let r = it.next()
  while (!r.done) r = it.next()
  return r.value
}

// ── 1. 十一类元数据：新类不是只加 key ─────────────────────────────────────────────
// 0.26.2：mirror（跨工作区副本）进元数据表——它是「同一份被复制过去」，处置与
// 「疑似重复」相反，hint 必须说清这件事，不能只给一句标签。
check(
  'H1 体检十三类都有 label 与 hint，且新类的 hint 要说清「为什么这是病」（不是一句标签）',
  Object.keys(hy.HYGIENE_META).length === 13 &&
    ['dup', 'stale', 'thin', 'oversize', 'unread', 'orphan'].every((k) => hy.HYGIENE_META[k]?.hint.length > 10) &&
    ['contain', 'mirror', 'selfecho', 'unused', 'inflate', 'plainkw', 'deadend'].every((k) => hy.HYGIENE_META[k]?.label.length > 0 && hy.HYGIENE_META[k]?.hint.length > 30),
  Object.keys(hy.HYGIENE_META).length + ' 类',
)

// ── 2. 关键词自证 ────────────────────────────────────────────────────────────────
// 阳性：4 个关键词全部逐字出现在正文里——挑词挑到自己身上，扩召回面等于没扩。
const echoYes = node('p-echo', 'fact', ['插件', '检索', '预算', '星图'], '这个插件用检索吃预算，星图连着插件。')
// 阴性一：只有 2 个关键词。1/2 = 50% 也能顶到「高」，但样本太小的比例不是信号。
const echoFew = node('p-echo-few', 'fact', ['插件', '检索'], '这个插件用检索吃预算。')
// 阴性二：3 个词里 2 个在正文，0.67 < 0.7。
const echoPart = node('p-echo-part', 'fact', ['插件', '检索', '不存在的词'], '这个插件用检索吃预算。')
const echoOut = audit([echoYes, echoFew, echoPart])
check(
  'H2 自证只抓「全部关键词都在正文里」：2 个词不判、0.67 不算（比例要配样本量）',
  echoOut.items.selfecho.length === 1 && echoOut.items.selfecho[0].id === 'p-echo',
  JSON.stringify(echoOut.items.selfecho.map((x) => [x.id, x.rate, `${x.echo}/${x.kws}`])),
)
check(
  'H3 自证率报到两位小数、并给分子分母（用户要能自己验一遍，而不是信一个百分比）',
  echoOut.items.selfecho[0]?.rate === 1 && echoOut.items.selfecho[0]?.echo === 4 && echoOut.items.selfecho[0]?.kws === 4,
  JSON.stringify(echoOut.items.selfecho[0]),
)

// ── 3. 召回过没人读 ─────────────────────────────────────────────────────────────
// 这条守的是「hit ≠ read」：bumpHit 在检索命中时加，bumpRead 只在 memory_read 成功时加。
const unusedYes = node('p-unused', 'fact', ['预算'], '预算的事。', { hits: 5, reads: 0, ageDays: 2 })
const unusedRead = node('p-read', 'fact', ['预算'], '预算的事。', { hits: 5, reads: 1, ageDays: 2 })
// 没命中过的归 unread（太久没人碰），不归这里——两类混起来，「召回过没人读」就失去意义。
const unusedNoHit = node('p-nohit', 'fact', ['预算'], '预算的事。', { hits: 0, reads: 0, ageDays: 9 })
// 别的适配器没有 read_count：不能凭 hits 一有就全报成 unused。
const unusedNoField = node('p-nofield', 'fact', ['预算'], '别的源', { hits: 9, ageDays: 1 })
const unusedOut = audit([unusedYes, unusedRead, unusedNoHit, unusedNoField])
check(
  'H4 只抓「命中过且一次没读」：读过的、没命中的都不算',
  unusedOut.items.unused.length === 1 && unusedOut.items.unused[0].id === 'p-unused' && unusedOut.items.unused[0].hits === 5,
  JSON.stringify(unusedOut.items.unused.map((x) => [x.id, x.hits])),
)
check(
  'H5 源里没有 reads 字段就整类不参与（否则别的适配器 hits 一有就全假阳）',
  !unusedOut.items.unused.some((x) => x.id === 'p-nofield'),
  '',
)
check(
  'H6 没命中过的那条落在 unread、不在 unused（两类各管一件事）',
  unusedOut.items.unread.some((x) => x.id === 'p-nohit') && !unusedOut.items.unused.some((x) => x.id === 'p-nohit'),
  `unread=${unusedOut.items.unread.map((x) => x.id).join(',')}`,
)

// ── 4. 层通胀（比值，不是绝对量）──────────────────────────────────────────────────
const facts8 = Array.from({ length: 8 }, (_, i) => node(`p-f${i}`, 'fact', ['x'], `原子事实 ${i}`, { ageDays: i + 1 }))
const inflateOut = audit(facts8)
check(
  'H7 近 30 天 fact 8 条 / 结论层 0 条 → 报（写得多、收得少）',
  inflateOut.counts.inflate === 1 && inflateOut.items.inflate.length === 1,
  inflateOut.items.inflate[0]?.label,
)
// 阴性对照：6 fact / 2 结论 = 恰好 3×，不报——门槛是「严格大于 3×」。
const balanced = [
  node('p-r1', 'rules', ['x'], '准则', { ageDays: 1 }),
  node('p-l1', 'lesson', ['x'], '教训', { ageDays: 2 }),
  ...Array.from({ length: 6 }, (_, i) => node(`p-g${i}`, 'fact', ['x'], `事实 ${i}`, { ageDays: i + 1 })),
]
check(
  'H8 阴性对照：6 / 2 = 恰好 3× 不报（比值要严格大于 3，否则「正常写作节奏」也会天天红）',
  audit(balanced).counts.inflate === 0,
  '',
)
check(
  'H9 通胀是整库一个判断：只给一行汇总、id 留空（面板不许把它当成一条记忆去跳）',
  inflateOut.items.inflate[0]?.id === '' && /fact \d+ 条 \/ 结论层 \d+ 条/.test(inflateOut.items.inflate[0]?.label ?? ''),
  JSON.stringify(inflateOut.items.inflate[0]?.id),
)
check(
  'H10 counts 九类齐、total 等于九类之和（少一类 total 就对不上，抬头写「共 N 项」却只画八行）',
  ['dup', 'stale', 'thin', 'oversize', 'unread', 'orphan', 'selfecho', 'unused', 'inflate'].every((k) => k in inflateOut.counts) &&
    inflateOut.total === Object.values(inflateOut.counts).reduce((a, b) => a + b, 0),
  `total=${inflateOut.total}`,
)

// ── 5. 真库：read_count 只由 memory_read 记 ──────────────────────────────────────
// 这一节是整支的重点：前面的判据都能在纯函数上满足，而「谁来记这个数」只能真跑一次。
const ws = mkdtempSync(join(tmpdir(), 'probe-hygiene-'))
const tools = {}
meow.registerMemoryTools((t) => {
  tools[t.name] = t
}, '.dsh-meow')
const exec = { agent: { session: { header: { cwd: ws, id: 'probe-hygiene' } } } }
const db = new meow.MemoryDb(join(ws, '.dsh-meow', 'memory.db'))
const reads = (id) => db.findById(id).row.read_count
const hitsOf = (id) => db.findById(id).row.hit_count

try {
  const w = await tools['memory_remember'].execute(
    { content: '体检量尺：这条会被读两次', level: 'fact', project: '宏记忆', keywords: ['体检', '读两次'], importance: 2 },
    exec,
  )
  const id = w?.id ?? w?.value?.id
  check('H11 真库：刚写完 read_count = 0', !!id && reads(id) === 0, String(id))

  await tools['memory_read'].execute({ id }, exec)
  check('H12 真库：读一次 → read_count = 1', reads(id) === 1, String(reads(id)))
  await tools['memory_read'].execute({ id }, exec)
  check('H13 真库：再读一次 → 2（累加，不是覆盖成 1）', reads(id) === 2, String(reads(id)))

  await tools['memory_search'].execute({ query: '体检' }, exec)
  check(
    'H14 真库：检索命中只加 hit_count，不许冒充「读过」',
    reads(id) === 2 && hitsOf(id) >= 1,
    `reads=${reads(id)} hits=${hitsOf(id)}`,
  )

  const before = reads(id)
  await tools['memory_read'].execute({ id: 'ffffffff' }, exec)
  check('H15 真库：读一个不存在的 id 一个字都不记（失败不产生信号）', reads(id) === before, `${before} → ${reads(id)}`)

  // 老库补列：手工建一张没有 read_count 的 fact 表，再让 MemoryDb 打开它。
  // 补出来的列必须是 0——「没记过」不许被当成「读过 0 次」以外的任何东西。
  const oldWs = mkdtempSync(join(tmpdir(), 'probe-hygiene-old-'))
  const { DatabaseSync } = await import('node:sqlite')
  const { mkdirSync } = await import('node:fs')
  mkdirSync(join(oldWs, '.dsh-meow'), { recursive: true })
  const raw = new DatabaseSync(join(oldWs, '.dsh-meow', 'memory.db'))
  raw.exec(
    "CREATE TABLE fact (id TEXT PRIMARY KEY, title TEXT, content TEXT NOT NULL, importance INTEGER NOT NULL DEFAULT 1, keywords TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active', source_session TEXT, hit_count INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_accessed_at INTEGER, project TEXT)",
  )
  raw
    .prepare('INSERT INTO fact (id, content, created_at, updated_at, hit_count) VALUES (?,?,?,?,?)')
    .run('old-hit-7', '老库的一条', NOW, NOW, 7)
  raw.close()
  const oldDb = new meow.MemoryDb(join(oldWs, '.dsh-meow', 'memory.db'))
  const oldRow = oldDb.list('fact')[0]
  check(
    'H16 老库自动补列，补出来是 0：命中 7 次的老条目不会被当成「读过」（否则 unused 整类假阳）',
    oldRow.read_count === 0 && oldRow.hit_count === 7,
    `reads=${oldRow.read_count} hits=${oldRow.hit_count}`,
  )
  oldDb.db.close()
  // meow 的 dbCache 与 WAL 句柄还会握着这两个目录，删不掉是常态；临时目录交给系统清理。
  // 清理失败绝不判红——这一支量的是「读次数有没有被记」，不是磁盘卫生。
  try {
    rmSync(oldWs, { recursive: true, force: true, maxRetries: 3 })
  } catch {}
} finally {
  db.db.close()
  try {
    rmSync(ws, { recursive: true, force: true, maxRetries: 3 })
  } catch {}
}

// ── 6. 读回执的抬头：巩固句要说「这是材料」───────────────────────────────────────
const line = rd.consolidatedNote('正文\n（已巩固进：0coNEW00「摘要头」，2026-11-22）')
check(
  'H17 读到带巩固句的记忆：抬头点明「没作废，但结论在别处」（不许说成已删除）',
  line.includes('0coNEW00') && line.includes('没作废'),
  line,
)
check('H18 没有巩固句就一个字都不加（否则每条读回执都多一行噪音）', rd.consolidatedNote('正文') === '', '')
// ── 7. 关键词夹泛词（0.22.3）：泛词不靠黑名单，按文档频率现算 ───────────────────────
// 为什么不用黑名单：「用户」「项目」「问题」这类词在英文里能列，在中文里列不全，而且
// 每个库的泛词不一样（一个只写插件的库，「插件」自己就是泛词）。文档频率是现算的，
// 库变了它就跟着变，不需要维护词表。
const plain5 = ['部署', '延迟', '缓存', '回滚', '审计'].map((w, i) =>
  node(`pk${String(i + 1)}`, 'fact', ['项目', '用户', '问题', w], `第 ${String(i + 1)} 条：这一段里只有 ${w} 是有信息量的，别的词在库里到处都是。`),
)
const plainR = audit(plain5)
const plainTop = (plainR.items.plainkw ?? [])[0]
check(
  'H19 泛词按文档频率现算：「项目/用户/问题」5 条全有 → 每条 3/4 个词没有区分力（不是查词表）',
  plainR.items.plainkw.length === 5 &&
    plainTop !== undefined &&
    plainTop.n === 3 &&
    plainTop.kws === 4 &&
    ['项目', '用户', '问题'].includes(plainTop.words[0].k) &&
    plainTop.words[0].rate === 1,
  `${String(plainR.items.plainkw.length)} 条 / 榜首 ${String(plainTop?.n ?? '-')}/${String(plainTop?.kws ?? '-')} · ${String(plainTop?.words?.[0]?.k ?? '-')}`,
)
check(
  'H20 样本太小不算：只有 3 条时一条也不报（比例在 3 个样本上没有意义，和 selfecho 同一条纪律）',
  audit(plain5.slice(0, 3)).items.plainkw.length === 0,
  '',
)
const plain2 = plain5.map((n, i) => ({ ...n, keywords: ['项目', '用户', `专属${String(i + 1)}`, `另${String(i + 1)}`] }))
check(
  'H21 泛词不够 3 个也不报：只剩 2 个泛词时还留着 2 个特征词，额度没被占满',
  audit(plain2).items.plainkw.length === 0,
  '',
)
check(
  'H22 元信息：plainkw 有中文名，hint 说清「为什么这是病」（泛词占额度，不是一句标签）',
  (hy.HYGIENE_META.plainkw?.label ?? '').length > 0 && (hy.HYGIENE_META.plainkw?.hint ?? '').length > 30,
  hy.HYGIENE_META.plainkw?.label ?? 'missing',
)

// ── 10. 同题旧账（contain）：一条的整段正文原样躺在另一条里 ────────────────────────
// 与 dup 是两把尺子：同一件事写成三版时逐字相似度掉到三四成，dup（稀有词签名 0.86）看不见，
// 但读的人会连着读到三份。0.26.7 起写侧会就地换代，这些是更早的旧账，只能在面板上列出来。
const CORE = '同题旧账这一条要能查出来：一条的整段正文原样包含在另一条里，两边的字面相似度却不高的那种情形也要能查出来，否则旧账永远没人处理。'
const TAILTEXT = '后面这段是后来补的，补完之后旧版就整段躺在里面了，而两条的逐字相似度只有三成多一点——dup 那一类看不见它。'
const longBody = CORE + TAILTEXT
check('P0 语料够长（去掉空白 ≥60 字，否则会被 CONTAIN_MIN 挡下）', CORE.replace(/\s+/g, '').length >= 60, String(CORE.replace(/\s+/g, '').length))
const cShort = { ...node('c-short', 'fact', ['旧账'], CORE), project: '同题' }
const cLong = { ...node('c-long', 'fact', ['旧账'], longBody), project: '同题' }
const cProj = { ...node('c-proj', 'fact', ['旧账'], longBody), project: '别的项目' }
const cVerShort = { ...node('c-ver-a', 'fact', ['旧账'], `0.18.0 的旧版：${CORE}`), project: '同题' }
// 版本冲突只在「长的那条又写进了另一个版本号」时才出现：短的那条的版本号必然也在长的里面，
// 不额外提一版就永远同版本——这也是真库里 `why=version` 很少的原因（不是漏判）。
const cVerLong = { ...node('c-ver-b', 'fact', ['旧账'], `0.18.0 的旧版：${CORE}${TAILTEXT}后来升到 0.19.0 了。`), project: '同题' }
const cCrossLevel = node('c-level', 'lesson', ['旧账'], longBody)
const cTiny = { ...node('c-tiny', 'fact', ['旧账'], '太短的一条。'), project: '同题' }
const containR = audit([cShort, cLong, cProj, cVerShort, cVerLong, cCrossLevel, cTiny, { ...node('c-tiny-host', 'fact', ['旧账'], `前缀${'太短的一条。'}后缀${TAILTEXT}`), project: '同题' }])
const cPair = (containR.items.contain || []).find((x) => x.id === 'c-short' && x.other === 'c-long')
check(
  'H23 整段包含能查出来：短条 ≥60 字、同层同项目 → 一对，why=mergeable',
  cPair !== undefined && cPair.why === 'mergeable' && cPair.short === CORE.replace(/\s+/g, '').length,
  JSON.stringify(cPair ?? null),
)
check(
  'H24 跨项目不报「可合并」：标注 why=project（当初就各存一条，照面板合并会少一份）',
  (containR.items.contain || []).some((x) => x.id === 'c-short' && x.other === 'c-proj' && x.why === 'project'),
  JSON.stringify((containR.items.contain || []).filter((x) => x.other === 'c-proj').map((x) => x.why)),
)
check(
  'H25 版本号不同标 why=version（版本沿革各存一条是既定行为，不能当重复合并）',
  (containR.items.contain || []).some((x) => x.id === 'c-ver-a' && x.other === 'c-ver-b' && x.why === 'version'),
  JSON.stringify((containR.items.contain || []).filter((x) => x.other === 'c-ver-b').map((x) => x.why)),
)
check(
  'H26 跨层不算（同层才比）· 短于 60 字不算：两类假阳都挡住',
  !(containR.items.contain || []).some((x) => x.other === 'c-level') &&
    !(containR.items.contain || []).some((x) => x.id === 'c-tiny' || x.other === 'c-tiny' || x.other === 'c-tiny-host'),
  `${String(containR.counts.contain)} 对 / 列出 ${String(containR.items.contain.length)}`,
)
check(
  'H27 计数用全量、列表只留前 40 条：counts.contain 与 items 条数是两本账，不能混',
  typeof containR.counts.contain === 'number' && containR.counts.contain >= containR.items.contain.length,
  `${String(containR.counts.contain)} vs ${String(containR.items.contain.length)}`,
)

// ── 3. 死路台账（0.58.0 · P0-3）：四要素缺哪个报哪个 ────────────────────────────
// 判据要能红：把 graph.js 里「判据」那一行删掉，H28 必须从 1 条变成 0 条（四要素表少一项，
// 缺判据的死路就被当成齐的），H31 也会跟着红——它不是文案检查，是「表里有这一项」。
const deadFull = '[死路]\n任务：改 X 的注入闸\n上下文：0.58 分支、真库\n判据：probe 仍红\n重试：等读完账再改'
const deadMissPit = '[死路]\n任务：改 Z\n上下文：W 会话里那个 bug\n重试：先看日志'
const deadFull2 = '[死路]\n- 任务：a\n- 上下文：b\n- 判据：c\n- 重试：d'
const deadNotPrefixed = '这条讲判据，但正文不是以 [死路] 开头，不算。'
const deadR = audit([
  node('d-full', 'lesson', [], deadFull),
  node('d-miss', 'lesson', [], deadMissPit),
  node('d-full2', 'topic', [], deadFull2),
  node('d-plain', 'lesson', [], deadNotPrefixed),
])
check(
  'H28 死路只认 [死路] 前缀：四条里只有缺判据那条被点名',
  deadR.counts.deadend === 1 && deadR.items.deadend[0]?.id === 'd-miss',
  `${String(deadR.counts.deadend)} 条 / ${deadR.items.deadend.map((x) => x.id).join(',')}`,
)
check(
  'H29 缺的正是「判据」：不把齐的报成缺的，也不漏项',
  (deadR.items.deadend[0]?.missing ?? []).join(',') === '判据',
  (deadR.items.deadend[0]?.missing ?? []).join(','),
)
check(
  'H30 四要素齐的那条不进列表（它不是病，不吵）',
  !deadR.items.deadend.some((x) => x.id === 'd-full' || x.id === 'd-full2'),
  deadR.items.deadend.map((x) => x.id).join(','),
)
const deadMissTwo = audit([node('d-two', 'lesson', [], '[死路]\n任务：只写了任务')])
check(
  'H31 四要素表就在源码里（判据这一项删掉，H28/H31 一起红）',
  /\[\s*'判据'\s*,\s*\/\(\?:\^\|\\n\)/.test(graphSrc) &&
    deadMissTwo.items.deadend[0].missing.includes('上下文') &&
    deadMissTwo.items.deadend[0].missing.includes('判据'),
  (deadMissTwo.items.deadend[0].missing ?? []).join(','),
)

console.log('')
if (fail === 0) {
  console.log(GREEN(`ALL PASS（${pass} 条）`))
} else {
  console.log(RED(`${fail} FAILED / ${pass} passed`))
  process.exitCode = 1
}
