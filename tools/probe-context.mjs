#!/usr/bin/env node
/**
 * W5 · F21 会话上下文两段式（0.19.0）
 *
 * 量什么：同一 session 内「问句的词在隔壁那一轮、金标这一轮字面上什么都没有」时，
 * 两段式（宽榜管召回 + 原榜管精度）能不能把金标捞进前排；关掉开关能不能逐位退回。
 *
 * 为什么用真引擎而不是假的：这里动的是 `search` 的排序主路（导出函数，纯函数，
 * 不碰库不碰 HOME），端到端跑一遍比在任何一层打桩都可信。
 */
import { root as ROOT } from './_root.mjs'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const require = createRequire(join(ROOT, 'tools', 'bench-locomo.mjs'))
const Meow = require(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js'))

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

// ── 语料：一个 session 24 轮，金标那轮字面上一个问句词都没有，词全在下一轮 ──
const FILLER = [
  'Alice: I finished the pottery class on Thursday.',
  'Bob: My sourdough starter finally doubled.',
  'Alice: The museum had a photography exhibit.',
  'Bob: I repainted the hallway a pale green.',
  'Alice: Our book club read a long novel.',
  'Bob: The bike chain keeps slipping on hills.',
  'Alice: I planted tomatoes along the fence.',
  'Bob: The concert was louder than expected.',
  'Alice: We watched a documentary about volcanoes.',
  'Bob: My sister visited from Osaka last month.',
  'Alice: The new bakery opens at seven.',
  'Bob: I finally fixed the leaking faucet.',
  'Alice: The choir practice moved to Wednesdays.',
  'Bob: I bought a secondhand cello.',
  'Alice: The trail was muddy after the rain.',
  'Bob: My laptop battery drains too fast.',
  'Alice: We adopted a greyhound from the shelter.',
  'Bob: The bakery ran out of rye by noon.',
  'Alice: I started learning watercolor basics.',
  'Bob: The ferry was late because of fog.',
]
const docsOf = (withSession = true, field = 'session') => {
  const rows = []
  FILLER.forEach((line, i) => rows.push({ id: `D1:${i + 1}`, title: '', content: line, keywords: [] }))
  // 金标：字面上没有任何问句词
  rows.push({ id: 'D1:g', title: '', content: 'Bob: It was last spring, right after the cherry blossoms.', keywords: [] })
  // 邻轮：问句的三个词全在这里
  rows.push({ id: 'D1:n', title: '', content: 'Alice: So you moved to Kyoto last spring? That is exciting.', keywords: [] })
  return rows.map((d) => (withSession ? { ...d, [field]: 'session_1' } : d))
}
const QUESTION = 'When did Bob move to Kyoto?'
const rankOf = (hits, id) => hits.findIndex((h) => h.id === id)
const idsOf = (hits) => hits.map((h) => h.id)
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i])

// C1 关掉时金标进不了前排（这是「有差别」的证据，没有它后面全是空话）
const offDocs = docsOf()
const off = Meow.search(QUESTION, offDocs, { prox: false, k: 10, context: false })
const offRank = rankOf(off, 'D1:g')
ok('C1 关掉两段式：金标进不了前 5（问句词全在隔壁那轮）', offRank < 0 || offRank >= 5, `rank=${offRank}`)

// C2 打开后金标进前 3，且邻轮不会顶掉它（精度那一半在干活）
const onDocs = docsOf()
const on = Meow.search(QUESTION, onDocs, { prox: false, k: 10 })
const onRank = rankOf(on, 'D1:g')
ok('C2 打开两段式：金标进前 3', onRank >= 0 && onRank < 3, `rank=${onRank} 榜首=${on[0]?.id}`)

// C3 降权不是过滤：两条都还在榜上
ok('C3 两条都还在榜上（不是把邻轮裁掉换成金标）', rankOf(on, 'D1:n') >= 0, idsOf(on).slice(0, 4).join(','))

// C4 空手纪律：底榜空就是空，宽榜不许凑出回执
const none = Meow.search('量子色动力学的渐近自由怎么算', onDocs, { prox: false, k: 10 })
ok('C4 底榜空 → 仍然空手（宽榜不凑数）', none.length === 0, `${none.length} 条`)

// C5 回滚面逐位相同：同一条路跑两遍，id 顺序与分数都要一样
const off2 = Meow.search(QUESTION, docsOf(), { prox: false, k: 10, context: false })
ok('C5 context:false 两次逐位相同（顺序 + 分数）',
  same(idsOf(off), idsOf(off2)) && off.every((h, i) => Number(h.score) === Number(off2[i].score)),
  idsOf(off).slice(0, 3).join(','))

// C6 不改变 k
ok('C6 返回条数不出 k', on.length <= 10 && off.length <= 10, `${on.length}/${off.length}`)

// C7 没有 session 字段 → 两段式不触发，开关两档逐位相同
const plain = docsOf(false)
const plainOn = Meow.search(QUESTION, plain, { prox: false, k: 10 })
const plainOff = Meow.search(QUESTION, plain, { prox: false, k: 10, context: false })
ok('C7 无 session 字段：两档逐位相同（这条是「不误伤」的证据）',
  same(idsOf(plainOn), idsOf(plainOff)) && plainOn.every((h, i) => Number(h.score) === Number(plainOff[i].score)),
  `${plainOn.length}/${plainOff.length}`)

// C8 小库整段跳过（< 20 条）——不然每条小库检索都要付两遍
const tiny = docsOf().slice(0, 8)
const tinyOn = Meow.search(QUESTION, tiny, { prox: false, k: 5 })
const tinyOff = Meow.search(QUESTION, tiny, { prox: false, k: 5, context: false })
ok('C8 小库（<20 条）两档逐位相同', same(idsOf(tinyOn), idsOf(tinyOff)), `${tinyOn.length}/${tinyOff.length}`)

// C9 生产字段 source_session 一样认（LoCoMo 那份数据用的是 session）
const prodDocs = docsOf(true, 'source_session')
const prod = Meow.search(QUESTION, prodDocs, { prox: false, k: 10 })
ok('C9 source_session 也分组（生产行就是这个字段）', rankOf(prod, 'D1:g') >= 0 && rankOf(prod, 'D1:g') < 3, `rank=${rankOf(prod, 'D1:g')}`)

// C10 window=0 等于关掉
const zero = Meow.search(QUESTION, docsOf(), { prox: false, k: 10, contextWindow: 0 })
ok('C10 contextWindow:0 与 context:false 逐位相同', same(idsOf(zero), idsOf(off)))

// C11 缓存不许让同一个数组的第二次调用变样，也不许串到别的窗口
const again = Meow.search(QUESTION, onDocs, { prox: false, k: 10 })
ok('C11 同一个 docs 数组第二次调用逐位相同（缓存不串味）', same(idsOf(on), idsOf(again)))
const win1 = Meow.search(QUESTION, docsOf(), { prox: false, k: 10, contextWindow: 1 })
ok('C11b 换窗口拿到不同结果（缓存按窗口隔离）',
  !same(idsOf(win1), idsOf(zero)) || win1.every((h, i) => Number(h.score) === Number(zero[i].score)) === false,
  `win1=${idsOf(win1).slice(0, 3).join(',')}`)

// C12 不引新 id：所有命中都在语料里
const known = new Set(docsOf().map((d) => d.id))
ok('C12 命中全部来自语料（不凭空造条）', on.every((h) => known.has(h.id)))

// C13/C14 结构：出厂默认 + resolveConfig 必须显式带出来（漏键的开关等于恒开，这条 F4 吃过一次）
const engineSrc = readFileSync(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')
ok('C13 出厂默认 contextExpand=true、contextWindow=4',
  Meow.CONFIG_DEFAULTS.contextExpand === true && Meow.CONFIG_DEFAULTS.contextWindow === 4,
  `${Meow.CONFIG_DEFAULTS.contextExpand}/${Meow.CONFIG_DEFAULTS.contextWindow}`)
const slice = engineSrc.slice(engineSrc.indexOf('function resolveConfig('), engineSrc.indexOf('function workspaceOfAgent('))
ok('C14 resolveConfig 里两个键都显式带出来（漏键=开关恒开）',
  slice.includes('typeof c.contextExpand === "boolean"') && slice.includes('Number.isFinite(c.contextWindow)'))

// C15 一份逻辑一个出口：常数只有一处，且是实测值
const wCount = (engineSrc.match(/const CONTEXT_W = PRIOR_STRONG_W;/g) ?? []).length
ok('C15 融合权重只在一处，且绑到共用强度 PRIOR_STRONG_W（值 0.5 只写一次）',
  wCount === 1 && /const PRIOR_STRONG_W = 0\.5;/.test(engineSrc), `${wCount} 处`)

// ── F22：提问轮的下一轮是回答轮（只在上下文扩展打开时生效）──
// 语料：同一个 session 里，提问轮「Bob: Did you teach the pottery class at the community center, Alice?」
// 紧跟着回答轮「Alice: Yes, I taught the pottery class at the community center.」。
// 对照一律用 `answerW: 0`（同一段路、只把这一招关掉），这样断言不依赖别的排序细节。
const qaDocs = (qBody, aBody) => {
  const rows = FILLER.map((line, i) => ({ id: `D2:${i + 1}`, title: '', content: line, keywords: [], session: 'session_2' }))
  rows.push({ id: 'D2:q', title: '', content: qBody, keywords: [], session: 'session_2' })
  rows.push({ id: 'D2:a', title: '', content: aBody, keywords: [], session: 'session_2' })
  return rows
}
const QA_Q = 'Bob: Did you teach the pottery class at the community center, Alice?'
const QA_A = 'Alice: Yes, I taught the pottery class at the community center.'
const QA_QUERY = 'Who taught the pottery class at the community center?'
const scoreOf = (hits, id) => {
  const h = hits.find((x) => x.id === id)
  return h === void 0 ? null : Number(h.score)
}
const qaOff = Meow.search(QA_QUERY, qaDocs(QA_Q, QA_A), { prox: false, k: 10, answerW: 0, statementW: 1 })
const qaOn = Meow.search(QA_QUERY, qaDocs(QA_Q, QA_A), { prox: false, k: 10, statementW: 1 })
const aOff = scoreOf(qaOff, 'D2:a')
const aOn = scoreOf(qaOn, 'D2:a')
const qOff = scoreOf(qaOff, 'D2:q')
const qOn = scoreOf(qaOn, 'D2:q')
ok('C16 提问轮的下一轮被加上 0.6 × 提问轮的分（只加不减）',
  aOn !== null && aOff !== null && qOff !== null && Math.abs(aOn - (aOff + 0.6 * qOff)) < 1e-6,
  `a ${aOff?.toFixed(4)}→${aOn?.toFixed(4)} / q ${qOff?.toFixed(4)}`)
ok('C17 提问轮自己的分不动（不是两边一起抬）', qOn !== null && qOff !== null && Math.abs(qOn - qOff) < 1e-9, `${qOff?.toFixed(4)}→${qOn?.toFixed(4)}`)
ok('C18 answerW:0 = 把这一招关掉（回滚面）',
  same(idsOf(qaOff), idsOf(Meow.search(QA_QUERY, qaDocs(QA_Q, QA_A), { prox: false, k: 10, answerW: 0, statementW: 1 }))))

// 三道闸：时间类问句 / 提问轮自己带日期 / 长句末尾的问号修辞 —— 都退回「没加成」那一档
// `statementW: 1` 是同一个道理：这里量的是 F22，先把 F25 那一乘关掉，断言才不掺别的排序因子。
const gateSame = (label, query, qBody) => {
  const docs = qaDocs(qBody, QA_A)
  const off = Meow.search(query, docs, { prox: false, k: 10, answerW: 0, statementW: 1 })
  const on = Meow.search(query, docs, { prox: false, k: 10, statementW: 1 })
  ok(label, same(idsOf(on), idsOf(off)) && on.every((h, i) => Math.abs(Number(h.score) - Number(off[i].score)) < 1e-9), idsOf(on).slice(0, 3).join(','))
}
gateSame('C19 时间类问句整题不加成（金标常与事件同轮）', 'When did Alice teach the pottery class?', QA_Q)
gateSame('C20 提问轮自己已带日期 → 不算提问轮', QA_QUERY, 'Bob: Did you teach the pottery class yesterday, Alice?')
gateSame('C21 长句末尾的问号是修辞（> 200 字符不算提问轮）', QA_QUERY,
  'Bob: ' + 'I was thinking about the community center and the pottery class you mentioned, and about how the kiln schedule works, and about whether the glaze we ordered ever arrived, and about the parking situation there, and about the fee, and about the roster, and whether the class fills up fast, and whether Alice would teach it again next term, honestly?')

// C22 不凭空造条、不出 k
ok('C22 命中全部来自语料且不出 k', qaOn.length <= 10 && qaOn.every((h) => h.id === 'D2:q' || h.id === 'D2:a' || /^D2:\d+$/.test(h.id)))
// C23 加成只落在「提问轮的下一轮」这一个 id 上
const changed = qaOn.filter((h) => {
  const was = scoreOf(qaOff, h.id)
  return was === null || Math.abs(Number(h.score) - was) > 1e-9
}).map((h) => h.id)
ok('C23 只有提问轮的下一轮分数变了', changed.length === 1 && changed[0] === 'D2:a', changed.join(',') || '无')
// C24 系数与阈值各只有一处，且是实测值
ok('C24 加成系数 0.6 与长度阈值 200 各只有一处',
  (engineSrc.match(/const ANSWER_BOOST_W = /g) ?? []).length === 1 &&
  /const ANSWER_BOOST_W = 0\.6;/.test(engineSrc) &&
  (engineSrc.match(/const ANSWER_TURN_MAX = /g) ?? []).length === 1 &&
  /const ANSWER_TURN_MAX = 200;/.test(engineSrc))

// ── F23：答案形态先验（问句要日期/时长/数/地点时，正文带那个形状的加分）──
// 语料：同一 session 里两条都在讲同一件事，只有一条正文带日期。对照一律 `answerTypeW: 0`
// （同一段路只把这一招关掉），断言不依赖别的排序细节。
const shapeDocs = () => {
  const rows = FILLER.map((line, i) => ({ id: `D3:${i + 1}`, title: '', content: line, keywords: [], session: 'session_3' }))
  rows.push({ id: 'D3:d', title: '', content: 'Bob: We adopted a greyhound from the shelter in March 2022.', keywords: [], session: 'session_3' })
  rows.push({ id: 'D3:x', title: '', content: 'Bob: We adopted a greyhound from the shelter near the bakery down the road.', keywords: [], session: 'session_3' })
  return rows
}
const WHENS = 'When did Bob adopt the greyhound from the shelter?'
// [0.29.0 · P1] 这两臂要读「形态先验实际看到的文本」：它跑在第二段（wide）命中上，看到的仍是
// ±win 轮拼起来的邻域正文；0.29.0 起回执默认只给单轮（`contextText: "turn"`），若照默认读
// `h.content` 就会按「自己没日期」算期望，而先验其实被邻居的日期加过分。这里显式取旧形态，
// 断言的是先验的算术，不是回执长相。
const whenOff = Meow.search(WHENS, shapeDocs(), { prox: false, k: 10, answerTypeW: 0, statementW: 1, contextText: 'blob' })
const whenOn = Meow.search(WHENS, shapeDocs(), { prox: false, k: 10, statementW: 1, contextText: 'blob' })
const maxWhenOff = Math.max(...whenOff.map((h) => Number(h.score)), 0)
const DATE_IN = /\b(19\d{2}|20\d{2})\b|\b(january|february|march|april|may|june|july|august|september|october|november|december)\b/i
const expectOf = (h) => Number(h.score) + (DATE_IN.test(String(h.content)) ? 0.125 * maxWhenOff : 0)
ok('C25 when 型问句：正文带日期的加 0.125 × 榜首分，其余一分不动',
  whenOn.length === whenOff.length && whenOn.every((h) => {
    const was = whenOff.find((x) => x.id === h.id)
    return was !== void 0 && Math.abs(Number(h.score) - expectOf(was)) < 1e-6
  }),
  `max=${maxWhenOff.toFixed(4)} 带日期条 ${whenOn.filter((h) => DATE_IN.test(String(h.content))).length}`)
ok('C26 answerTypeW:0 = 把这一招关掉（同一档两次逐位相同，且等于 C25 的对照）',
  same(idsOf(whenOff), idsOf(Meow.search(WHENS, shapeDocs(), { prox: false, k: 10, answerTypeW: 0, statementW: 1 }))) &&
  whenOff.every((h, i) => Math.abs(Number(h.score) - Number(Meow.search(WHENS, shapeDocs(), { prox: false, k: 10, answerTypeW: 0, statementW: 1 })[i].score)) < 1e-9))
// C27 普通问句（没有形态可判）→ 两档逐位相同：这一招对绝大多数题是空操作
const shapePlainOn = Meow.search(QA_QUERY, qaDocs(QA_Q, QA_A), { prox: false, k: 10, statementW: 1 })
const shapePlainOff = Meow.search(QA_QUERY, qaDocs(QA_Q, QA_A), { prox: false, k: 10, answerTypeW: 0, statementW: 1 })
ok('C27 非形态问句两档逐位相同（对普通问句是空操作）',
  same(idsOf(shapePlainOn), idsOf(shapePlainOff)) && shapePlainOn.every((h, i) => Math.abs(Number(h.score) - Number(shapePlainOff[i].score)) < 1e-9),
  idsOf(shapePlainOn).slice(0, 3).join(','))
// C28 系数与四个问句形态各只有一处，且是实测值
ok('C28 系数 0.125 与四种问句形态各只有一处',
  (engineSrc.match(/const ANSWER_TYPE_W = PRIOR_WEAK_W;/g) ?? []).length === 1 &&
  /const PRIOR_WEAK_W = 0\.125;/.test(engineSrc) &&
  ['ANSWER_TYPE_WHEN_Q', 'ANSWER_TYPE_DUR_Q', 'ANSWER_TYPE_NUM_Q', 'ANSWER_TYPE_WHERE_Q']
    .every((n) => (engineSrc.match(new RegExp(`const ${n} = `, 'g')) ?? []).length === 1))

// ── F25：陈述句先验（问句的答案不该是另一个问句）────────────────────────────
// 语料：同一 session 里一问一答，两条词面几乎一样，只有句末问号不同。
const stmtDocs = () => {
  const rows = FILLER.map((line, i) => ({ id: `D5:${i + 1}`, title: '', content: line, keywords: [], session: 'session_5' }))
  rows.push({ id: 'D5:q', title: '', content: 'Ann: Did you go hiking last weekend?', keywords: [], session: 'session_5' })
  rows.push({ id: 'D5:s', title: '', content: 'Ann: I went hiking last weekend with my sister.', keywords: [], session: 'session_5' })
  return rows
}
const STMT_Q = 'Did Ann go hiking last weekend?'
ok('S1 looksLikeQuestion：问号结尾与 wh/助动词开头都算提问，命令式不算',
  Meow.looksLikeQuestion(STMT_Q) === true &&
  Meow.looksLikeQuestion('what did Ann do last weekend') === true &&
  Meow.looksLikeQuestion('部署脚本') === false &&
  Meow.looksLikeQuestion('') === false &&
  Meow.looksLikeQuestion('  ') === false,
  `W=${Meow.STATEMENT_W}`)
const stmtHits = [
  { id: 'D5:s', content: 'Ann: I went hiking last weekend with my sister.', score: 2 },
  { id: 'D5:q', content: 'Ann: Did you go hiking last weekend?', score: 2 },
]
const stmtDocsPure = stmtDocs()
const stmtN = Meow.statementPrior(stmtHits, stmtDocsPure, STMT_Q, { statementW: Meow.STATEMENT_W })
ok('S2 只乘陈述句：陈述条 ×1.1，问句条一分不动',
  stmtN === 1 && Math.abs(stmtHits[0].score - 2.2) < 1e-9 && Math.abs(stmtHits[1].score - 2) < 1e-9,
  `改了 ${stmtN} 条 / ${stmtHits[0].score} vs ${stmtHits[1].score}`)
const stmtHits2 = stmtHits.map((h) => ({ ...h, score: 2 }))
const stmtSkip = Meow.statementPrior(stmtHits2, stmtDocsPure, '部署脚本', { statementW: Meow.STATEMENT_W })
ok('S3 问句不像提问就整段跳过（真库里的命令式检索不吃这一招）',
  stmtSkip === 0 && stmtHits2.every((h) => Math.abs(h.score - 2) < 1e-9),
  `改了 ${stmtSkip} 条`)
const stmtHits3 = stmtHits.map((h) => ({ ...h, score: 2 }))
ok('S4 w≤1 等于关档（回滚面是乘数，不是另一条代码路）',
  Meow.statementPrior(stmtHits3, stmtDocsPure, STMT_Q, { statementW: 1 }) === 0 && stmtHits3.every((h) => Math.abs(h.score - 2) < 1e-9) &&
  Meow.statementPrior([], stmtDocsPure, STMT_Q, { statementW: Meow.STATEMENT_W }) === 0)
// S4b 硬关优先于数值：`statement:false` 必须和 `statementW:1` 同解，哪怕同时传了更大的 w。
// 这条是 F52 加出口时补的——`hop2` 那次栈溢出就是「只判数值、不判硬关」踩出来的。
const stmtHits4 = stmtHits.map((h) => ({ ...h, score: 2 }))
ok('S4b `statement: false` 是硬关：与 `statementW: 1` 同解，分数一分不动（大 w 也压不住它）',
  Meow.statementPrior(stmtHits4, stmtDocsPure, STMT_Q, { statement: false, statementW: 5 }) === 0 &&
  stmtHits4.every((h) => Math.abs(h.score - 2) < 1e-9))
// 端到端只验「乘到了谁身上、乘了几倍」：这两句都走 `context: false`，把上下文两段式那条路摘掉，
// 免得 F22 的加成掺进乘积里（两段式那条路由 S5c 单独验：关档比 1.1 只是近似，因为宽榜那一份也乘过）。
const stmtOn = Meow.search(STMT_Q, stmtDocs(), { k: 10, context: false })
const stmtOff = Meow.search(STMT_Q, stmtDocs(), { k: 10, context: false, statementW: 1 })
const stmtScore = (hits, id) => Number(hits.find((h) => h.id === id)?.score ?? 0)
ok('S5 端到端（单段路）：陈述条 ×1.1、问句条 ×1，成员与关档逐位相同',
  same([...idsOf(stmtOn)].sort(), [...idsOf(stmtOff)].sort()) &&
  Math.abs(stmtScore(stmtOn, 'D5:s') - stmtScore(stmtOff, 'D5:s') * 1.1) < 1e-6 &&
  Math.abs(stmtScore(stmtOn, 'D5:q') - stmtScore(stmtOff, 'D5:q')) < 1e-6,
  `s ${stmtScore(stmtOff, 'D5:s').toFixed(3)}→${stmtScore(stmtOn, 'D5:s').toFixed(3)} / q ${stmtScore(stmtOff, 'D5:q').toFixed(3)}→${stmtScore(stmtOn, 'D5:q').toFixed(3)}`)
// S5c 两段式那条路：开档也要按同一方向抬陈述条（宽榜的归一化会吃掉一点倍数，所以这里只看方向与序）
const stmtCtxOn = Meow.search(STMT_Q, stmtDocs(), { k: 10 })
const stmtCtxOff = Meow.search(STMT_Q, stmtDocs(), { k: 10, statementW: 1 })
ok('S5c 两段式：陈述条仍被抬起（序不变，分更高）',
  stmtScore(stmtCtxOn, 'D5:s') > stmtScore(stmtCtxOff, 'D5:s') &&
  Math.abs(stmtScore(stmtCtxOn, 'D5:q') - stmtScore(stmtCtxOff, 'D5:q')) < 1e-6,
  `s ${stmtScore(stmtCtxOff, 'D5:s').toFixed(3)}→${stmtScore(stmtCtxOn, 'D5:s').toFixed(3)}`)
const stmtBig = Meow.search(STMT_Q, stmtDocs(), { k: 10, statementW: 3 })
const stmtRank = (hits, id) => hits.findIndex((h) => h.id === id)
ok('S5b 倍数够大时方向必须成立：陈述条翻到问句条前面',
  stmtRank(stmtBig, 'D5:s') >= 0 && stmtRank(stmtBig, 'D5:q') >= 0 && stmtRank(stmtBig, 'D5:s') < stmtRank(stmtBig, 'D5:q'),
  `s#${stmtRank(stmtBig, 'D5:s')} q#${stmtRank(stmtBig, 'D5:q')}`)
ok('S6 系数 1.1 只有一处，两个纯函数都在导出表里',
  (engineSrc.match(/const STATEMENT_W = /g) ?? []).length === 1 &&
  /const STATEMENT_W = 1\.1;/.test(engineSrc) &&
  /\n  statementPrior,/.test(engineSrc) && /\n  looksLikeQuestion,/.test(engineSrc))

// ── F26：罕见词 + 相邻词组，只在前 20 条内部重排 ─────────────────────────────
// 纯函数直接喂 `df`：`df.get(tok)` 就是「这个词出现在几条里」，所以探针能精确算乘数，
// 不用造一个整库来凑词频。
ok('P1 proxPairs 只取相邻的两个实词：虚词对不算，全是虚词时为空',
  same(Meow.proxPairs('Kyoto pottery'), ['kyoto pottery']) &&
  same(Meow.proxPairs('did the of and'), []) &&
  same(Meow.proxPairs(''), []),
  `${JSON.stringify(Meow.proxPairs('did the of and'))}`)
const proxDf = new Map([['kyoto', 1], ['pottery', 1]])
const proxMake = () => [
  { id: 'a', content: 'Bob took the pottery class in Kyoto last year.', score: 1 },
  { id: 'b', content: 'Alice: Kyoto pottery is famous here.', score: 1 },
  { id: 'c', content: 'Nothing about that topic at all.', score: 1 },
]
const proxHits = proxMake()
const proxN = Meow.proximityPrior(proxHits, [], 'Kyoto pottery', proxDf, {})
ok('P2 两个罕见词各加 0.08，相邻再叠 0.30，无关条一分不动',
  proxN === 2 &&
  Math.abs(proxHits[0].score - (1 + 0.08 * 2)) < 1e-9 &&
  Math.abs(proxHits[1].score - (1 + 0.08 * 2 + 0.3)) < 1e-9 &&
  Math.abs(proxHits[2].score - 1) < 1e-9,
  `a ${proxHits[0].score.toFixed(2)} / b ${proxHits[1].score.toFixed(2)} / c ${proxHits[2].score}`)
// 中文问句：切出来全是二元组，「两个词挨着出现」不可判。只要库里这些二元组都不罕见（df 高），
// 整段就该跳过——这正是真库里中文检索不吃 F26 的原因。
const zhDf = new Map(Meow.tokenize('量子色动力学的渐近自由怎么算').map((t) => [t, 99]))
const zhHits = proxMake()
const zhN = Meow.proximityPrior(zhHits, [], '量子色动力学的渐近自由怎么算', zhDf, {})
ok('P3 中文问句且二元组都不罕见时整段跳过（不替中文猜「挨着」）',
  zhN === 0 && zhHits.every((h) => Math.abs(h.score - 1) < 1e-9),
  `改了 ${zhN} 条 / ${zhHits.map((h) => h.score).join(',')}`)
const deadHits = [{ id: 'x', content: 'Alice: I like cats.', score: 1 }]
ok('P4 阴性对照：问句有罕见词但候选正文里一个都没有 → 一分不动',
  Meow.proximityPrior(deadHits, [], 'Kyoto pottery', proxDf, {}) === 0 &&
  Math.abs(deadHits[0].score - 1) < 1e-9)
// 深度只到 20：第 21 条之后哪怕整句都是罕见词也不改分（20 位之后换位换不出判据边界）。
const deepHits = Array.from({ length: 25 }, (_, i) => ({
  id: `h${i}`,
  content: i === 0 || i === 24 ? 'Alice: Kyoto pottery is famous here.' : 'Alice: something else entirely.',
  score: 1,
}))
Meow.proximityPrior(deepHits, [], 'Kyoto pottery', proxDf, {})
ok('P5 只动前 20 条：第 1 条乘过、第 25 条一分不动',
  deepHits[0].score > 1 && Math.abs(deepHits[24].score - 1) < 1e-9,
  `h0 ${deepHits[0].score.toFixed(2)} / h24 ${deepHits[24].score}`)
ok('P6 三根系数各只有一处、出厂值 0.08/0.30/df≤2，池深 80 也可覆盖',
  (engineSrc.match(/const PROX_RARE_W = /g) ?? []).length === 1 &&
  /const PROX_RARE_W = 0\.08;/.test(engineSrc) &&
  /const PROX_ADJ_W = 0\.3;/.test(engineSrc) &&
  /const PROX_RARE_DF = 2;/.test(engineSrc) &&
  (engineSrc.match(/const CONTEXT_DEEP = /g) ?? []).length === 1 &&
  /const CONTEXT_DEEP = 80;/.test(engineSrc) &&
  /Number\.isFinite\(opts\.contextDeep\)/.test(engineSrc) &&
  /\n  proximityPrior,/.test(engineSrc) && /\n  proxPairs,/.test(engineSrc))

// ── F28：顺序意图（问「先/后」时，正文在陈述顺序的那条加分）─────────────────
// 纯函数直接喂 hits：榜首分是加分的基数，所以探针能精确算「加了多少」。
const orderMake = () => [
  { id: 'plan', content: '发版顺序别换：先跑 verify，再跑 make-vendor-manifest，然后 sync-trees。', score: 10 },
  { id: 'list', content: '三个命令：verify / make-vendor-manifest / sync-trees，各自管一件事。', score: 10 },
]
const orderHits = orderMake()
const orderN = Meow.orderPrior(orderHits, [], 'doctor 之前要跑哪几个命令', {})
ok('Q1 顺序问句：正文在陈述顺序的那条 += 0.7×榜首分，照清单列命令的一分不动',
  orderN === 1 &&
  Math.abs(orderHits[0].score - 17) < 1e-9 &&
  Math.abs(orderHits[1].score - 10) < 1e-9,
  `plan ${orderHits[0].score} / list ${orderHits[1].score}`)
const orderHits2 = orderMake()
Meow.orderPrior(orderHits2, [], 'doctor 之前要跑哪几个命令', {})
orderHits2.sort((a, b) => b.score - a.score)
ok('Q2 加分后真的翻过来（不是只标了个分）：排序后 plan 在前', orderHits2[0].id === 'plan', orderHits2.map((h) => h.id).join('>'))
const plainHits = orderMake()
ok('Q3 闸：问句不是在问顺序（`部署脚本在哪`）就整段跳过，一分不动',
  Meow.orderPrior(plainHits, [], '部署脚本在哪', {}) === 0 && plainHits.every((h) => h.score === 10))
const orderOff = orderMake()
ok('Q4 回滚面：`order: false` 与 `orderW: 0` 都一分不动',
  Meow.orderPrior(orderOff, [], 'doctor 之前要跑哪几个命令', { order: false }) === 0 &&
  Meow.orderPrior(orderOff, [], 'doctor 之前要跑哪几个命令', { orderW: 0 }) === 0 &&
  orderOff.every((h) => h.score === 10))
const deadOrder = [{ id: 'x', content: 'Alice: I like cats.', score: 5 }]
ok('Q5 阴性对照：问句有顺序意图但候选正文里没有顺序连接词 → 一分不动',
  Meow.orderPrior(deadOrder, [], '发版顺序是什么', {}) === 0 && deadOrder[0].score === 5)
ok('Q6 只加分不造条目：hits 长度与成员都不变',
  (() => { const hs = orderMake(); const before = hs.map((h) => h.id).join(','); Meow.orderPrior(hs, [], '先跑哪个再跑哪个', {}); return hs.length === 2 && hs.map((h) => h.id).join(',') === before })())
ok('Q7 系数只有一处且 =0.7；两处调用（上下文段 + 纯函数路）都在；三个符号在导出表',
  (engineSrc.match(/var ORDER_W = /g) ?? []).length === 1 &&
  /var ORDER_W = 0\.7;/.test(engineSrc) &&
  /opts\.order === false/.test(engineSrc) &&
  (engineSrc.match(/orderPrior\(boosted, docs, query, opts\)/g) ?? []).length === 1 &&
  (engineSrc.match(/orderPrior\(outHits, docs, query, opts\)/g) ?? []).length === 1 &&
  /\n  orderPrior,/.test(engineSrc) && /\n  ORDER_Q,/.test(engineSrc) && /\n  ORDER_DOC,/.test(engineSrc))

// ── F30：枚举意图（问「哪些/分别」时，正文真的枚举了多条的那条加分）──────────
// 强度是排版事实：反引号标识符个数、顿号/逗号分句数，各 >=2 才算，取大、封顶 4。
const enumMake = () => [
  { id: 'one', content: '只讲 `verify.mjs` 的 MT068 计数，数字要跟着涨。', score: 10 },
  { id: 'many', content: '四类：`bench-locomo` 读数、`bench-local` 题库、`probe-*` 断言、`doctor` 体检。', score: 10 },
]
ok('R1 枚举强度是排版事实：两个反引号 = 2；四个 = 4；一句没枚举 = 0',
  Meow.enumStrength({ content: '`a` 与 `b` 两件事' }) === 2 &&
  Meow.enumStrength({ content: '`a`、`b`、`c`、`d` 四件' }) === 4 &&
  Meow.enumStrength({ content: '只讲一件事，没有列表。' }) === 0,
  `${Meow.enumStrength({ content: '`a` 与 `b` 两件事' })} / ${Meow.enumStrength({ content: '`a`、`b`、`c`、`d` 四件' })} / ${Meow.enumStrength({ content: '只讲一件事，没有列表。' })}`)
const enumHits = enumMake()
const enumN = Meow.enumPrior(enumHits, [], '读数和断言分别用哪些脚本', {})
ok('R2 精确倍数：强度 4 的 += 0.125×榜首分，强度 0 的一分不动',
  enumN === 1 &&
  Math.abs(enumHits[0].score - 10) < 1e-9 &&
  Math.abs(enumHits[1].score - 11.25) < 1e-9,
  `one ${enumHits[0].score} / many ${enumHits[1].score}`)
const enumHits2 = [
  { id: 'nz', content: '只讲 `verify.mjs` 的数字。', score: 10 },
  { id: 'tools', content: '读数、断言、批量、体检四类，各是 `a`、`b`、`c`、`d`。', score: 9.5 },
]
Meow.enumPrior(enumHits2, [], '读数和断言分别用哪些脚本', {})
enumHits2.sort((a, b) => b.score - a.score)
ok('R3 加分后真的翻过来：枚举条从 9.5 到 12 之上，压过只讲一条的 10', enumHits2[0].id === 'tools', enumHits2.map((h) => `${h.id}:${h.score}`).join('>'))
const plainEnum = enumMake()
ok('R4 闸：问句不是在问枚举（`部署脚本在哪`）就整段跳过，一分不动',
  Meow.enumPrior(plainEnum, [], '部署脚本在哪', {}) === 0 && plainEnum.every((h) => h.score === 10))
const offEnum = enumMake()
ok('R5 回滚面：`enum: false` 与 `enumW: 0` 都一分不动',
  Meow.enumPrior(offEnum, [], '读数和断言分别用哪些脚本', { enum: false }) === 0 &&
  Meow.enumPrior(offEnum, [], '读数和断言分别用哪些脚本', { enumW: 0 }) === 0 &&
  offEnum.every((h) => h.score === 10))
const deadEnum = [{ id: 'x', content: 'Alice: I like cats.', score: 5 }]
ok('R6 阴性对照 + 不造条目：正文没枚举就一分不动，hits 长度与成员不变',
  Meow.enumPrior(deadEnum, [], '哪些脚本', {}) === 0 && deadEnum[0].score === 5 &&
  (() => { const hs = enumMake(); const before = hs.map((h) => h.id).join(','); Meow.enumPrior(hs, [], '哪些脚本', {}); return hs.length === 2 && hs.map((h) => h.id).join(',') === before })())
ok('R7 系数只有一处，且绑到共用弱档 PRIOR_WEAK_W；两处调用（上下文段 + 纯函数路）都在；四个符号在导出表',
  (engineSrc.match(/var ENUM_W = PRIOR_WEAK_W;/g) ?? []).length === 1 &&
  /const PRIOR_WEAK_W = 0\.125;/.test(engineSrc) &&
  /opts\.enum === false/.test(engineSrc) &&
  (engineSrc.match(/enumPrior\(boosted, docs, query, opts\)/g) ?? []).length === 1 &&
  (engineSrc.match(/enumPrior\(outHits, docs, query, opts\)/g) ?? []).length === 1 &&
  /\n  enumPrior,/.test(engineSrc) && /\n  enumStrength,/.test(engineSrc) && /\n  ENUM_Q,/.test(engineSrc))

// ── F52：先验强度只有两档（参数绑定）+ 八道先验各有硬关 ─────────────────────
// 这两条钉的是**结构**，不是读数：六个槽位原本各自写死一个数字，等于给「只把 causalPrior
// 从 0.5 调到 0.6」这种定向拟合留了门（R5 那一圈扫描就是这么来的）。绑成两档之后，
// 谁想再单独调一个先验，就必须先把这两条断言改掉——改动会留在 diff 里，藏不住。
{
  const bound = [
    'const CONTEXT_W = PRIOR_STRONG_W;',
    'var REL_W = PRIOR_STRONG_W;',
    'var CAUSAL_W = PRIOR_STRONG_W;',
    'var VER_W = PRIOR_STRONG_W;',
    'const ANSWER_TYPE_W = PRIOR_WEAK_W;',
    'var ENUM_W = PRIOR_WEAK_W;',
  ]
  const once = (lit) => (engineSrc.match(new RegExp(lit.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) ?? []).length === 1
  ok('F52 六个先验强度槽位全部绑到两档，0.5 与 0.125 各只写一处（单点定向拟合被结构挡住）',
    bound.every(once) &&
    (engineSrc.match(/const PRIOR_STRONG_W = 0\.5;/g) ?? []).length === 1 &&
    (engineSrc.match(/const PRIOR_WEAK_W = 0\.125;/g) ?? []).length === 1,
    `绑 ${bound.filter(once).length}/6`)
  // 硬关：八道先验一个都不能少。缺一道，LOO 审计就没法量它的边际贡献。
  const offs = ['statement', 'prox', 'order', 'enum', 'relTime', 'causal', 'versionRef', 'hop2']
  ok('F52b 八道先验各有 `opts.<name> === false` 硬关出口（硬关优先于数值旋钮）',
    offs.every((n) => new RegExp(`opts\\.${n} === false`).test(engineSrc)),
    offs.filter((n) => !new RegExp(`opts\\.${n} === false`).test(engineSrc)).join(',') || '八道齐')
}

// ── [0.29.0 · P1] 回执形态：命中条目只给自己的正文，邻域只参与打分 ──
// 病根：第二段（wide）命中的 content 是 ±win 轮拼成的邻域全文，第一段的是单轮——
// 同一次检索里片段忽长忽短（实测同一问前 10 条：5 条 75–358 字、4 条 1,757–1,895 字，
// 其中三条还是同段对话的重叠窗口）。修法只动出口，不动任何一次打分，所以两档的
// ids 与分数必须逐位相同；这条判据就是「它真的只是展示修复」的证据。
{
  const docsOf = shapeDocs()
  const ownOf = new Map(docsOf.map((d) => [String(d.id), String(d.content ?? '')]))
  const opt = { prox: false, k: 10, statementW: 1 }
  const turnOn = Meow.search(WHENS, docsOf, opt)
  const blobOn = Meow.search(WHENS, docsOf, { ...opt, contextText: 'blob' })
  ok('P1a 出厂回执每条只给自己的正文',
    turnOn.length > 1 && turnOn.every((h) => String(h.content ?? '') === ownOf.get(String(h.id))),
    `${turnOn.length} 条，最长 ${Math.max(...turnOn.map((h) => String(h.content ?? '').length))} 字`)
  const blobLonger = blobOn.filter((h) => String(h.content ?? '').length > String(ownOf.get(String(h.id)) ?? '').length)
  ok('P1b `contextText:"blob"` 退回旧形态（有命中带着邻居正文）',
    blobLonger.length > 0,
    `带邻居的 ${blobLonger.length}/${blobOn.length} 条`)
  const sig = (list) => list.map((h) => `${String(h.id)}:${Number(h.score).toFixed(9)}`).join(',')
  ok('P1c 两档 ids 与分数逐位相同（只改回执、不改排序）',
    sig(turnOn) === sig(blobOn),
    sig(turnOn) === sig(blobOn) ? '逐位相同' : '分叉')
  // 隔离阀：环境变量能整段退回旧形态（探针要拿旧回执逐字对照时用）。
  const saved = process.env.MEOW_CONTEXT_TEXT
  process.env.MEOW_CONTEXT_TEXT = 'blob'
  const envBlob = Meow.search(WHENS, docsOf, opt)
  if (saved === void 0) delete process.env.MEOW_CONTEXT_TEXT
  else process.env.MEOW_CONTEXT_TEXT = saved
  ok('P1d `MEOW_CONTEXT_TEXT=blob` 是隔离阀（不传 opts 也退回旧形态）',
    envBlob.some((h) => String(h.content ?? '').length > String(ownOf.get(String(h.id)) ?? '').length),
    `带邻居的 ${envBlob.filter((h) => String(h.content ?? '').length > String(ownOf.get(String(h.id)) ?? '').length).length} 条`)
}

console.log(fail === 0 ? `\nALL PASS  probe-context：${pass}/${pass}` : `\nFAIL ${fail} / PASS ${pass}`)
process.exit(fail === 0 ? 0 : 1)
