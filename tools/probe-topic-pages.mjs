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
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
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

rmSync(sandboxHome, { recursive: true, force: true })
console.log(`\n合计 ${pass + fail} 条：PASS ${pass} / FAIL ${fail}`)
if (fail > 0) {
  console.log(`失败：${failures.join('、')}`)
  process.exitCode = 1
}
