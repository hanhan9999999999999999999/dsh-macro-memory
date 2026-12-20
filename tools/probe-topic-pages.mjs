/**
 * [0.15.0 · W8 / F20] 主题页 wiki-lite 的探针。
 *
 * 钉的是 `lib/macro/topicpages.js` 与 `defs/search.js` 里那一段导航——按 PLAN §12.7.4 的验收：
 *   ① 30 条同主题记忆 → 聚出 1 个主题页；
 *   ② 页里每个 id 都在库里真实存在；
 *   ③ **膨胀比 ≤ 1.0**（页字节总和 ≤ 被覆盖条目字节总和）；
 *   ④ 把聚页门槛放宽到「1 条/页」时，膨胀比必红（证明判据不是摆设）；
 *   ⑤ `topicPages` 默认关，关着时检索回执一个字都不多。
 *
 * 为什么这几条值得单独钉：Anthropic 那边的反例是 wiki 长到原文 1.77 倍——写了页，
 * 却比不写还费，等于零抽象。所以「页比原文短」不是风格问题，是功能成立与否的分界。
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
let fail = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : `  ${detail}`}`)
  } else {
    fail += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail === '' ? '' : `  ${detail}`}`)
  }
}

const sandboxHome = mkdtempSync(join(tmpdir(), 'dsh-topic-'))
process.env.DSH_HOME = sandboxHome

const T = await import(pathToFileURL(join(root, 'lib', 'macro', 'topicpages.js')).href)

/** 造一条库里的行：一个主题（注入层）挂在同一个 project 下，关键词高度重叠。 */
function row(id, { project = '宏记忆', keywords = [], content = '', updated = '2026-11-27T00:00:00.000Z', level = 'fact', status = 'active' } = {}) {
  return { row: { id, project, keywords, content, updated_at: updated, status }, level, keywords }
}

const INJ = ['注入层', '预算', '索引', '上下文']
/** 30 条同主题（共享 ≥2 关键词）的长正文：平均每条 ~240 字，页要真的比它们短。 */
function longBody(i) {
  return (
    `第 ${i} 条的来龙去脉：注入层这两道闸是 0.9.3 加的，起因是索引段行数没有上限，` +
    `一个库攒到三十条之后，光目录就能吃掉一整轮预算。修法是行数闸与字节闸各自独立，` +
    `谁先到顶谁先停，并在尾注里报出「还有几条没列」。这条记录留给以后查为什么是这个数。`
  )
}
const rows30 = []
for (let i = 0; i < 30; i += 1) {
  rows30.push(row(`inj0000${String(i).padStart(2, '0')}aaaaaaaaaaaaaaaaaaaaaaaa`, { keywords: INJ, content: longBody(i) }))
}
/** 另一主题，只有 2 条：不该成页（成员数 < 3）。 */
const rows2 = [
  row('sm000001aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['星图', '连线'], content: '星图连线的一条。' }),
  row('sm000002aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['星图', '连线'], content: '星图连线的另一条。' }),
]
/** 只有 1 个关键词重叠的：按 minShared=2 不该并进同一组。 */
const rowsWeak = [
  row('wk000001aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['注入层', '甲'], content: '只共享一个词，甲。' }),
  row('wk000002aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['注入层', '乙'], content: '只共享一个词，乙。' }),
  row('wk000003aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['注入层', '丙'], content: '只共享一个词，丙。' }),
]

// ── P0 形状：常量与出口 ─────────────────────────────────────────────
check('P0a 三条门槛是计划里那两个数（共享 ≥2、成员 ≥3）', T.TOPIC_MIN_SHARED_KEYWORDS === 2 && T.TOPIC_MIN_MEMBERS === 3, `shared=${T.TOPIC_MIN_SHARED_KEYWORDS} members=${T.TOPIC_MIN_MEMBERS}`)
check('P0b 十一个出口都是函数', ['topicPagesMode', 'keywordsOf', 'topicRowsOf', 'sharedKeywords', 'buildTopicPages', 'pageBytesOf', 'coveredBytesOf', 'inflateRatioOf', 'topicNavOf'].every((n) => typeof T[n] === 'function'))
check('P0c 开关只有 on 才开，其余一律 off', T.topicPagesMode({ topicPages: 'on' }) === 'on' && T.topicPagesMode({}) === 'off' && T.topicPagesMode({ topicPages: 'yes' }) === 'off' && T.topicPagesMode({ topicPages: 'OFF' }) === 'off')

// ── P1 `keywordsOf`：去空、去重、大小写不敏感 ──────────────────────────
const kw = T.keywordsOf({ keywords: ['注入层', ' 注入层 ', '', 'Budget', 'budget'] })
check('P1a 关键词去空去重且大小写不敏感', kw.length === 2 && kw[0] === '注入层' && kw[1] === 'Budget', JSON.stringify(kw))
check('P1b 关键词是字符串时按逗号拆', T.keywordsOf({ keywords: 'a, b ,, c' }).length === 3)

// ── P2 `sharedKeywords`：门槛之下的不算共享 ────────────────────────────
check('P2a 共享两个词才算共享', T.sharedKeywords(['注入层', '预算'], ['注入层', '预算', '索引']).length === 2)
check('P2b 只共享一个词时返回空', T.sharedKeywords(['注入层', '甲'], ['注入层', '乙']).length === 0)

// ── P3 聚页：30 条同主题 → 1 页 ────────────────────────────────────
const built = T.buildTopicPages([...rows30, ...rows2, ...rowsWeak])
check('P3a 30 条同主题聚成 1 页', built.pages.length === 1, `pages=${built.pages.length}`)
const page = built.pages[0]
check('P3b 这一页收的是那 30 条', page.members.length === 30 || page.members.length === T.TOPIC_PAGE_MEMBER_MAX, `members=${page.members.length}`)
check('P3c 只有 2 条的组不成页（成员数门槛）', built.pages.every((p) => p.members.length >= 3))
check('P3d 页名是组内最高频的关键词之一', INJ.includes(page.title), page.title)
check('P3e 页里每个 id 都真实存在于输入', page.members.every((m) => rows30.some((r) => r.row.id === m.id)))
check('P3f 页里只放 id + 层级 + 一句话，没有正文全文', page.members.every((m) => typeof m.head === 'string' && m.head.length <= T.TOPIC_SUMMARY_MAX), `headLen=${page.members[0].head.length}`)

// ── P4 膨胀比 ≤ 1.0（这一条是功能成立与否的分界）────────────────────
const ratio = T.inflateRatioOf(page, rows30)
check('P4a 膨胀比 ≤ 1.0（页比它覆盖的原文短）', ratio <= 1.0, `ratio=${ratio.toFixed(4)}`)
check('P4b 分母是被覆盖条目的字节总和', T.coveredBytesOf(page, rows30) > 0)
check('P4c 页字节与 `pageBytesOf` 自洽', T.pageBytesOf(page) === page.bytes, `${T.pageBytesOf(page)} / ${page.bytes}`)

// P4d 是这一组里最要紧的一条：**截断不许替判据背书**。30 条成页只印 12 条，
// 膨胀比的分母必须仍是 30 条的字节总和——如果分母偷偷只算印出来的 12 条，
// 截得越狠比值越好看，膨胀比这条判据就等于自己改自己。
const covered30 = rows30.reduce((n, r) => n + Buffer.byteLength(r.row.content, 'utf8'), 0)
check('P4d 分母是这一页覆盖的全部条目，不是印出来的那几条', T.coveredBytesOf(page, rows30) === covered30, `covered=${T.coveredBytesOf(page, rows30)} / all=${covered30}`)
check('P4e 印数上限生效且被如实记下（不静默吞）', page.members.length === T.TOPIC_PAGE_MEMBER_MAX && page.hidden === 30 - T.TOPIC_PAGE_MEMBER_MAX, `印 ${page.members.length} 条 / 藏 ${page.hidden} 条`)
check('P4f 页尾那句「还有 N 条」也进膨胀比的字节', T.pageBytesOf(page) > page.members.reduce((n, m) => n + Buffer.byteLength(`${m.id} [${m.level}] ${m.head}`, 'utf8'), 0))

// ── P5 能红证明：门槛放宽到 1 条/页，膨胀比必红 ───────────────────────
const loose = T.buildTopicPages([...rows30, ...rows2, ...rowsWeak], { minShared: 1, minMembers: 1 })
const loosePages = loose.pages
check('P5a 门槛放宽后页数暴涨', loosePages.length > built.pages.length, `loose=${loosePages.length} strict=${built.pages.length}`)
const looseRatios = loosePages.map((p) => T.inflateRatioOf(p, [...rows30, ...rows2, ...rowsWeak]))
const worst = looseRatios.length > 0 ? Math.max(...looseRatios) : 0
check('P5b 门槛放宽时有页的膨胀比越过 1.0（判据不是摆设）', worst > 1.0, `worst=${worst.toFixed(4)}`)
check('P5c 单条成页时页一定比原文长（id + 层级 + 截断的句子 > 几字正文）', T.inflateRatioOf(T.buildTopicPages([row('tiny0001aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['甲', '乙'], content: '短' })], { minShared: 1, minMembers: 1 }).pages[0], [row('tiny0001aaaaaaaaaaaaaaaaaaaaaaaaaaa', { keywords: ['甲', '乙'], content: '短' })]) > 1.0)

// ── P6 导航段：只报命中页，不改排序 ─────────────────────────────────
const hitIds = page.members.slice(0, 5).map((m) => m.id)
const nav = T.topicNavOf(built.pages, hitIds)
check('P6a 有命中就有导航段', nav.includes('主题页') && nav.includes(page.title), nav.split('\n')[0])
check('P6b 导航段报出命中条数', /本次命中 5 条/.test(nav), nav.split('\n')[1])
check('P6c 零命中时一个字都不出现', T.topicNavOf(built.pages, []) === '')
check('P6d 短前缀也认（回执里印的就是短 id）', T.topicNavOf(built.pages, [page.members[0].id.slice(0, 8)]) !== '')
check('P6e 太短的串不认（认错比不认更糟）', T.topicNavOf(built.pages, [page.members[0].id.slice(0, 4)]) === '')
check('P6f 导航段不改页本身（纯函数）', T.topicNavOf(built.pages, hitIds) === nav && built.pages.length === 1)

// ── [local-patch 2026-12-15 P290] 命中统计按全量成员，标题报真实总数 ─────
// page.members 只印前 12 条；第 13–30 条只在 page.all 里。检索命中它们时，
// 导航不能丢，而且「（N 条）」必须是 30 而不是印出来的 12。
const lateId = page.all[page.all.length - 1].id
const navLate = T.topicNavOf(built.pages, [lateId])
check('P290a 命中没印出来的第 30 条，主题页导航仍出现', navLate !== '' && navLate.includes(page.title), navLate.split('\n')[0])
check(
  'P290b 主题页总数用真实 30 条，不是印出来的 12 条',
  navLate.includes('（30 条，本次命中 1 条）') && !navLate.includes('（12 条'),
  navLate.split('\n')[1] ?? '',
)
const navLateShort = T.topicNavOf(built.pages, [lateId.slice(0, 9)])
check('P290c 用短前缀命中第 30 条也认得', navLateShort.includes('（30 条，本次命中 1 条）'), navLateShort.split('\n')[1] ?? '')
const navBoth = T.topicNavOf(built.pages, [page.members[0].id, lateId])
check('P290d 同时命中第 1 条与第 30 条，计数为 2', navBoth.includes('（30 条，本次命中 2 条）'), navBoth.split('\n')[1] ?? '')

// ── [local-patch 2026-12-15 P292] orphans 要把页内没印出来的成员也算进「已入页」 ──
check(
  'P292a 30 条成页时 orphans 只数页外那 5 条，不把页内未印的 18 条算成孤儿',
  built.orphans === rows2.length + rowsWeak.length,
  `orphans=${built.orphans} expected=${rows2.length + rowsWeak.length}`,
)
check(
  'P292b 30 条全在同一页时 orphans 为 0',
  T.buildTopicPages(rows30).orphans === 0,
  `orphans=${T.buildTopicPages(rows30).orphans}`,
)

// ── P7 接线：search.js 真的调了它、开关真的注册了 ─────────────────────
const searchSrc = readFileSync(join(root, 'lib', 'macro', 'defs', 'search.js'), 'utf8')
check('P7a search.js 引入了 topicpages', /from '\.\.\/topicpages\.js'/.test(searchSrc))
// 导航段现在接在 runSearch 那一层（薄壳的三行不许动，verify 有判据钉着），
// 所以「先页后条」的判据要看 runSearch 壳里的拼法：nav 在前、text 在后。
check(
  'P7b 导航段拼在条目**之前**（先页后条），过期尾注接在最后',
  /const nav = topicNavFor\([\s\S]{0,200}?const head = nav === '' \? text : `\$\{nav\}\\n\\n\$\{text\}`[\s\S]{0,80}?return withExpiryFooter\(head, flags\)/.test(searchSrc),
)
check('P7c 聚页失败一律静默（try/catch 返空串）', /function topicNavFor[\s\S]{0,900}catch \{\s*return ''\s*\}/.test(searchSrc))
// 判据必须是函数体里的**顺序**，不是文件里的位置：变异把两行对调，文本位置一个字节都不动。
const navBody = (() => {
  const at = searchSrc.indexOf('function topicNavFor(')
  if (at < 0) return ''
  const end = searchSrc.indexOf('\n}\n', at)
  return end < 0 ? searchSrc.slice(at) : searchSrc.slice(at, end)
})()
const navGuardAt = navBody.indexOf("topicPagesMode(config) !== 'on'")
const navReadAt = navBody.indexOf('topicRowsOf(')
check(
  'P7d 关着时不读库（开关判断在函数体第一句，读库在它之后）',
  navGuardAt > 0 && navReadAt > navGuardAt,
  `guard@${navGuardAt} read@${navReadAt}`,
)
// 守住「第一句」：开关判断之前除了 function 签名与注释，不该有别的可执行语句。
check(
  'P7d2 开关判断是函数体里的第一句可执行代码',
  /function topicNavFor\([^)]*\) \{\s*if \(topicPagesMode\(config\) !== 'on'\) return ''/.test(searchSrc),
)
const idxSrc = readFileSync(join(root, 'lib', 'index.js'), 'utf8')
check('P7e MACRO_DEFAULTS 里 topicPages 默认 off', /topicPages: 'off',/.test(idxSrc))
// 只认「数组里那一项」：从 'const MACRO_KEYS = [' 起，到行首的 ']' 止，逐项必须是带引号的字面量。
// 注释里提到 topicPages、别处数组里有 topicPages，都不算。
const macroKeys = (() => {
  const at = idxSrc.indexOf('const MACRO_KEYS = [')
  if (at < 0) return null
  const end = idxSrc.indexOf('\n]', at)
  if (end < 0) return null
  const body = idxSrc.slice(at + 'const MACRO_KEYS = ['.length, end)
  const items = []
  for (const m of body.matchAll(/'([A-Za-z][A-Za-z0-9_]*)'/g)) items.push(m[1])
  return items
})()
check(
  'P7f 开关真的在 MACRO_KEYS 数组里（不是注释里提过）',
  Array.isArray(macroKeys) && macroKeys.includes('topicPages') && macroKeys.length >= 17,
  `keys=${Array.isArray(macroKeys) ? macroKeys.length : 'null'}`,
)
check('P7g Config schema 有 topicPages 且默认取 DEFAULTS', /topicPages: z\.string\(\)\.default\(MACRO_DEFAULTS\.topicPages\)/.test(idxSrc))

// ── P8 聚页读库也要过可见性账（[local-patch 2026-12-13 P43]）─────────────
{
  const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
  const ws = mkdtempSync(join(tmpdir(), 'dsh-topic-ws-'))
  const db = Meow.getDb(ws, '.dsh-meow')
  db.insert({ level: 'fact', content: '主题页这一条是我自己的，关键词足够聚成一页。', project: '主题页判据', keywords: ['注入层', '预算', '索引'] })
  db.insert({ level: 'fact', content: '这条是别人的私事：门禁密码后四位 4321，不该出现在主题页里。', project: '主题页判据', keywords: ['注入层', '预算', '索引'] })
  const all = T.topicRowsOf(ws, '.dsh-meow')
  check('P8a 不带隐藏集时两条都在（真库）', Array.isArray(all) && all.length === 2, `rows=${Array.isArray(all) ? all.length : 'null'}`)
  // 同一批写入的 id 会共用前 8 位，所以「短 id 过滤」另起一个只有一条的工作区，
  // 这样它的 8 位前缀是唯一的——同批 id 用它会把可见的那条一起滤掉，测不出区别。
  const solo = mkdtempSync(join(tmpdir(), 'dsh-topic-solo-'))
  const sdb = Meow.getDb(solo, '.dsh-meow')
  const other = sdb.insert({ level: 'fact', content: '这条是别人的私事：门禁密码后四位 4321，不该出现在主题页里。', project: '主题页判据', keywords: ['注入层', '预算', '索引'] })
  const blind = T.topicRowsOf(solo, '.dsh-meow', new Set([String(other.id).slice(0, 8)]))
  const dump = JSON.stringify(blind ?? [])
  check('P8b 隐藏集里的条目（8 位短 id）不进页，且正文不残留', Array.isArray(blind) && blind.length === 0 && !dump.includes('门禁密码后四位'), `rows=${Array.isArray(blind) ? blind.length : 'null'}`)
  const loose = T.topicRowsOf(solo, '.dsh-meow', new Set(['zzzzzzzz']))
  check('P8b2 对不上的前缀不误伤（该看到的还在）', Array.isArray(loose) && loose.length === 1, `rows=${Array.isArray(loose) ? loose.length : 'null'}`)
  check('P8c search.js 把当前 agent 的隐藏集传下去', /topicRowsOf\(workspace, dir, exec\?\.visibility\?\.hidden \?\? null\)/.test(searchSrc))
  for (const [path, handle] of [[ws, db], [solo, sdb]]) {
    handle.close?.()
    try {
      rmSync(path, { recursive: true, force: true })
    } catch {
      /* 库句柄没释放时 Windows 会 EPERM，留给系统临时目录 */
    }
  }
}

// [local-patch 2026-12-16 P346] 全局标记不是主题页的项目边界：纯全局条目不聚成「全局」页，
// 多项目字段夹带全局标记时只按真实项目分桶，不能把条目同时塞进全局桶跨项目成页。
{
  const meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
  const kw = ['注入层', '预算', '索引']
  const mk = (id, project) => row(id, { project, keywords: kw, content: `P346 ${id} 的正文，用来验证主题页项目边界。` })
  const r346a = T.buildTopicPages([
    mk('p346a1', '全局'), mk('p346a2', '全局'), mk('p346a3', '全局'),
    mk('p346a4', 'Alpha,全局'), mk('p346a5', 'Alpha,global'), mk('p346a6', 'Alpha'), mk('p346a7', 'Beta,global'),
  ])
  check(
    'P346a 纯全局与夹带全局标记的多项目只在真实项目内成页，不生成伪全局页',
    r346a.pages.length === 1 && r346a.pages[0].project === 'Alpha' && r346a.pages[0].total === 3 && r346a.orphans === 4,
    `pages=${JSON.stringify(r346a.pages.map((p) => [p.project, p.total]))} orphans=${r346a.orphans}`,
  )
  const oldLang = typeof meow.getPromptLang === 'function' ? meow.getPromptLang() : null
  const oldHome = typeof meow.activeHomeDir === 'function' ? meow.activeHomeDir() : null
  mkdirSync(join(sandboxHome, 'prompts', 'p346'), { recursive: true })
  writeFileSync(
    join(sandboxHome, 'prompts', 'p346', 'labels.md'),
    readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'prompts', 'zh', 'labels.md'), 'utf8').replace('- project.global: 全局', '- project.global: 全齐'),
  )
  meow.setActiveHomeDir(sandboxHome)
  meow.setPromptLang('p346')
  const r346b = T.buildTopicPages([
    mk('p346b1', 'Alpha,全齐'), mk('p346b2', 'Alpha,全齐'), mk('p346b3', 'Alpha,全齐'), mk('p346b4', '全齐'), mk('p346b5', 'Beta,全齐'), mk('p346b6', 'Alpha'),
  ])
  check(
    'P346b 自定义全局标记 全齐 同样不是主题页项目边界',
    r346b.pages.length === 1 && r346b.pages[0].project === 'Alpha' && r346b.pages[0].total === 4 && r346b.orphans === 2,
    `pages=${JSON.stringify(r346b.pages.map((p) => [p.project, p.total]))} orphans=${r346b.orphans}`,
  )
  if (oldLang !== null) meow.setPromptLang(oldLang)
  if (oldHome !== null) meow.setActiveHomeDir(oldHome)
  const r346c = T.buildTopicPages([
    mk('p346c1', 'Beta,Gamma'), mk('p346c2', 'Beta,Gamma'), mk('p346c3', 'Beta,Gamma'),
  ])
  check(
    'P346c 正对照：两个真实项目仍各成一页',
    r346c.pages.length === 2 && r346c.pages.map((p) => p.project).sort().join(',') === 'Beta,Gamma' && r346c.pages.every((p) => p.total === 3),
    JSON.stringify(r346c.pages.map((p) => [p.project, p.total])),
  )
}

// [P635] 主题页要求两两共享门槛；扩张关键词并集不能替代成员之间的两两比较。
{
  const topic = (id, keywords) => row(id, { keywords, content: `P635 ${id} 的正文，用来验证主题页成员边界。` })
  const seed = topic('p635a1-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '预算'])
  const bridge = topic('p635a2-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '预算', '索引'])
  const edge = topic('p635a3-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '索引'])
  const split = T.buildTopicPages([seed, bridge, edge])
  check(
    'P635a 宽词表桥条不能把彼此只共享一词的成员连成一页',
    split.pages.length === 0 && split.orphans === 3,
    `pages=${JSON.stringify(split.pages.map((p) => p.all.map((m) => m.id)))} orphans=${split.orphans}`,
  )
  const trueTrio = [
    topic('p635b1-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '预算', '索引']),
    topic('p635b2-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '预算', '上下文']),
    topic('p635b3-aaaaaaaaaaaaaaaaaaaaaaaa', ['注入层', '索引', '上下文']),
  ]
  const together = T.buildTopicPages(trueTrio)
  check(
    'P635b 正对照：每两两共享至少两词的三条仍聚成一页',
    together.pages.length === 1 && together.pages[0].total === 3 && together.pages[0].all.map((m) => m.id).sort().join(',') === trueTrio.map((r) => r.row.id).sort().join(',') && together.orphans === 0,
    `pages=${together.pages.length} total=${together.pages[0]?.total} orphans=${together.orphans}`,
  )
  const loose = T.buildTopicPages([seed, bridge, edge], { minShared: 1 })
  check(
    'P635c 宽松模式 minShared=1：三条都至少与彼此共享一个词，仍可同页',
    loose.pages.length === 1 && loose.pages[0].total === 3 && loose.orphans === 0,
    `pages=${loose.pages.length} total=${loose.pages[0]?.total} orphans=${loose.orphans}`,
  )
}

// [local-patch 2026-12-20 P699] 未过门槛的临时组不得消耗成员：先凑成的一对会拦住后面本可成页的三条。
{
  const topic = (id, keywords) => row(id, { project: 'P699主题', keywords, content: `P699 ${id} 的正文足够长，用来验证贪心聚页不丢有效主题。` })
  const a = topic('p699a1-aaaaaaaaaaaaaaaaaaaaaaaaaa', ['甲一', '甲二'])
  const b = topic('p699b2-bbbbbbbbbbbbbbbbbbbbbbbbbb', ['甲一', '甲二', '共同一', '共同二'])
  const c = topic('p699c3-cccccccccccccccccccccccccc', ['共同一', '共同二', '丙一', '丙二'])
  const d = topic('p699d4-dddddddddddddddddddddddddd', ['共同一', '共同二', '丁一', '丁二'])
  const valid = [b, c, d]
  const want = valid.map((r) => r.row.id).sort().join(',')
  const first = T.buildTopicPages([a, b, c, d])
  check(
    'P699a 先配对成两人的临时组未成页，之后彼此共享两词的三条仍须成页，只有落单者算孤儿',
    first.pages.length === 1 && first.pages[0].total === 3 && first.pages[0].all.map((m) => m.id).sort().join(',') === want && first.orphans === 1,
    `pages=${JSON.stringify(first.pages.map((p) => [p.total, p.all.map((m) => m.id)]))} orphans=${first.orphans}`,
  )
  const reversed = T.buildTopicPages([d, c, b, a])
  check(
    'P699b 正对照：逆序时本来就能成页，顺序改变不能改变谁够门槛',
    reversed.pages.length === 1 && reversed.pages[0].total === 3 && reversed.pages[0].all.map((m) => m.id).sort().join(',') === want && reversed.orphans === 1,
    `pages=${JSON.stringify(reversed.pages.map((p) => [p.total, p.all.map((m) => m.id)]))} orphans=${reversed.orphans}`,
  )
  const e = topic('p699e5-eeeeeeeeeeeeeeeeeeeeeeeeee', ['甲一', '甲二', '共同一', '共同二', '戊一', '戊二'])
  const quartet = T.buildTopicPages([a, e, c, d, b], { minMembers: 4 })
  const quartetIds = [e, c, d, b].map((r) => r.row.id).sort().join(',')
  check(
    'P699c 门槛可配置：minMembers=4 时先失败的两条不妨碍四条的完整组，落单者仍为孤儿',
    quartet.pages.length === 1 && quartet.pages[0].total === 4 && quartet.pages[0].all.map((m) => m.id).sort().join(',') === quartetIds && quartet.orphans === 1,
    `pages=${JSON.stringify(quartet.pages.map((p) => [p.total, p.all.map((m) => m.id)]))} orphans=${quartet.orphans}`,
  )
}

rmSync(sandboxHome, { recursive: true, force: true })
console.log(`\n合计 ${pass + fail} 条：PASS ${pass} / FAIL ${fail}`)
if (fail > 0) {
  console.log(`失败：${failures.join('、')}`)
  process.exitCode = 1
}
