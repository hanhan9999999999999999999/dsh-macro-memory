/**
 * [macro-fusion 0.2.153] 效率量尺：检索要花的钱与时间。
 *
 * 前五刀量的都是「准不准」（0.2.149–0.152）。主人的六条标准里还有两条没人量过：
 *   效率：检索快、不拖累当前任务。
 *   抗噪性由 0.2.146/0.151 管，省 token 只被 probe-gold 的「空手」间接碰过一次。
 *
 * 这把尺子只量三件事，都跟「每轮固定开销」有关：
 *   C1 语料规模：40 条真样张，再复制到 400 / 1200 条（真库迟早是这个量级）
 *   C2 单次检索耗时：p50 / p95，只看 search() 本体（不含读库、不含渲染）
 *   C3 规模曲线：1200 / 400 两档的耗时比——线性实现会是 ≈3，次线性才是本事
 * 外加一条静态红线：
 *   C4 正文别被 tokenize 两次（同一段 content 扫两遍就是白烧 CPU）
 * 还有一条行为锁：
 *   C5 结果快照：top-5 的 id 与分数必须与 tools/fixtures/cost-snap.json 逐位相同
 *      —— 优化只许改「花多少时间」，不许改「答什么」。要换代就 node tools/probe-cost.mjs --write-snap
 *
 * 用法：node tools/probe-cost.mjs [--write-snap]
 */
import { root } from './_root.mjs'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

// [0.19.0] F21 隔离阀：这支量的是「每轮固定开销」，C5 是冻结的分数快照。上下文扩展会把
// 分数归一化并拼邻居正文，快照必然换代——那是它自己的尺子（bench-locomo / probe-context）的事。
process.env.MEOW_CONTEXT = '0'

let failures = 0
function check(label, ok, extra) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra === undefined || extra === '' ? '' : `  ${extra}`}`)
  if (!ok) failures++
}

const writeSnap = process.argv.includes('--write-snap')
const fx = JSON.parse(readFileSync(join(root, 'tools', 'fixtures', 'gold-recall.json'), 'utf8'))
const enginePath = join(root, 'vendor', 'meow-memory', 'lib', 'index.js')
const V = await import(pathToFileURL(enginePath).href)
const engineSrc = readFileSync(enginePath, 'utf8')

// ── 语料：真样张打底，复制成大盘 ─────────────────────────────────────────────
function scaleDocs(base, n) {
  const out = []
  let i = 0
  while (out.length < n) {
    const d = base[i % base.length]
    const round = Math.floor(i / base.length)
    out.push(round === 0 ? d : { ...d, id: `${d.id}-r${round}` })
    i++
  }
  return out
}
const qs = fx.queries.map((x) => x.q)
const corpora = {
  40: fx.docs,
  400: scaleDocs(fx.docs, 400),
  1200: scaleDocs(fx.docs, 1200),
}

check('C1 语料三档都成形（40 条真样张 / 复制到 400 / 1200）',
  corpora[40].length === 40 && corpora[400].length === 400 && corpora[1200].length === 1200 &&
    new Set(corpora[1200].map((d) => d.id)).size === 1200,
  `40 / 400 / 1200 条，id 唯一`)

// [0.19.0] F4 的否定降权（命中带否定词 ×0.6）不属于这支的账——本支量的是「每轮固定开销」，
// 分数只作为「答案有没有被顺手改掉」的指纹。所以三条快照路径统一带上同一个基线口径。
// [macro-fusion 0.19.0 · F40] 同一笔账：F38 的相对时间窗口与 F40 的因果意图都只改分数、不改解析，
// 而这支拿分数当「答案有没有被顺手改掉」的指纹——留着它们，一道「为什么」问句就能让 C5 四条快照
// 全部换代，量到的就不再是开销。所以快照路径统一关掉这两道只动分数的先验；要量它们的效果，
// 走 probe-local-bench L10/L11 与 probe-why 那一侧。
// [0.36.2] 疑问框架剥离（`要不要` / `哪一` / `什么时间` …）**不**进这张隔离阀：它虽然也只改分数，
// 但剥完的文本才是进打分的东西，属于解析侧口径。关掉它，快照就退化成「一个字都不剥」的史前口径，
// 以后剥离表再改 C5 也不会红——等于把这道护栏自己摘了。换代的正解是重冻四份快照，
// 再用 C5f 证明「变的那部分只来自新增的 9 个框架词」。
const NB = { negation: false, relTime: false, causal: false, versionRef: false }

// ── 耗时：先热身一遍，再逐问计时 ────────────────────────────────────────────
function bench(corpus, warm = 1) {
  for (let w = 0; w < warm; w++) for (const q of qs) V.search(q, corpus, { k: 5, ...NB })
  const ms = []
  const hitsAll = []
  for (const q of qs) {
    const t0 = process.hrtime.bigint()
    const hits = V.search(q, corpus, { k: 5, ...NB })
    ms.push(Number(process.hrtime.bigint() - t0) / 1e6)
    hitsAll.push(hits)
  }
  const sorted = [...ms].sort((a, b) => a - b)
  const pick = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
  return {
    p50: pick(0.5),
    p95: pick(0.95),
    max: sorted[sorted.length - 1],
    mean: ms.reduce((a, b) => a + b, 0) / ms.length,
    hitsAll,
  }
}

const b40 = bench(corpora[40])
const b400 = bench(corpora[400])
const b1200 = bench(corpora[1200])
const fmt = (b) => `p50=${b.p50.toFixed(1)}ms p95=${b.p95.toFixed(1)}ms max=${b.max.toFixed(1)}ms`

console.log(`      40 条   ${fmt(b40)}`)
console.log(`      400 条  ${fmt(b400)}`)
console.log(`      1200 条 ${fmt(b1200)}`)

check('C2 1200 条时单次检索 p95 不超过 20ms（一屏文字的钱，不该让模型等；0.2.153 前是 121.8ms）',
  b1200.p95 <= 20, fmt(b1200))

const growth = b1200.p50 / Math.max(0.01, b400.p50)
check('C3 规模三倍时耗时不超过 4.5 倍（指纹必须逐条过一遍，这一段注定线性；守的是别出现平方级）',
  growth <= 4.5, `1200/400 = ${growth.toFixed(2)}×`)

// ── C4 正文被 tokenize 两次就是白烧：内容是同一段，扫两遍没有任何新信息 ──────
const contentTokenize = (engineSrc.match(/tokenize\(String\(d\.content/g) || []).length
check('C4 正文只被 tokenize 一次（同一段 content 扫两遍不产生新信息）',
  contentTokenize <= 1, `tokenize(String(d.content…)) 出现 ${contentTokenize} 次`)

// ── C5 结果快照：优化只许改时间，不许改答案 ─────────────────────────────────
const snapPath = join(root, 'tools', 'fixtures', 'cost-snap.json')
const snapOf = (b, corpus) => b.hitsAll.map((hits) => hits.map((h) => `${h.id}:${(h.score ?? 0).toFixed(6)}`))
const nowSnap = { version: (fx.note ?? '').slice(0, 0), docs: {}, m: { 40: snapOf(b40), 1200: snapOf(b1200) } }
if (writeSnap || !existsSync(snapPath)) {
  if (writeSnap) {
    writeFileSync(snapPath, JSON.stringify(nowSnap, null, 1) + '\n', 'utf8')
    console.log(`      结果快照已写入 tools/fixtures/cost-snap.json（${qs.length} 问 × {40,1200} 两档）`)
    check('C5 --write-snap 明确要求时才重冻快照', existsSync(snapPath), snapPath)
  } else {
    // 以前这里会「没有快照就先写一份」，等于把当下的答案自动当基准：成本或召回一漂就被吸收成新基准。
    check('C5 缺结果快照必须红：不许把现状自动当基准', false,
      `${snapPath} 不在；先弄清为什么缺，再用 node tools/probe-cost.mjs --write-snap 人工重冻`)
  }
} else {
  const old = JSON.parse(readFileSync(snapPath, 'utf8'))
  const pairSame = (a, b) => a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((x, j) => x === b[i][j]))
  const same40 = pairSame(old.m['40'], nowSnap.m['40'])
  const same1200 = pairSame(old.m['1200'], nowSnap.m['1200'])
  let firstDiff = ''
  if (!same40 || !same1200) {
    const A = !same40 ? old.m['40'] : old.m['1200']
    const B = !same40 ? nowSnap.m['40'] : nowSnap.m['1200']
    for (let i = 0; i < A.length; i++) {
      if (!pairSame([A[i]], [B[i]])) { firstDiff = `第 ${i + 1} 问「${qs[i]}」旧 ${A[i].join(',')} → 新 ${B[i].join(',')}`; break }
    }
  }
  check('C5 top-5 的 id 与分数与快照逐位相同（只许变快，不许变答案）',
    same40 && same1200, firstDiff || `${qs.length} 问 × 两档全同`)
}

// ── C5b/C5c（0.4.0 P5）换代归因：共现到底改了什么，改的是不是只有它 ─────────
// C5 守的是「同一代之内，改性能不许改答案」。0.4.0 P5 是有意的召回换代（共现自学习），
// 所以快照换代一次是允许的——但必须证明「变的那部分只来自共现通道，不是顺手把打分改了」。
// 做法是给「关掉共现、桥照开」这一态单独冻一份快照（cost-snap-handonly.json）：
//   C5b 关掉共现时，top-5 必须逐位回到那份冻结态 —— 锁住「不打分乱动」；
//   C5c 打开共现时，至少有一问的答案必须与冻结态不同 —— 锁住「通道不空转」。
// 两条合起来才有意义：只锁 C5b 等于允许通道白接，只锁 C5c 等于允许打分浮动。
//
// [macro-decl 0.6.39] 声明对端层（平权 + 字段加成 + 歧义折扣 + 单字桥）是有意的召回换代，
// 快照同样换代一次：旧的两份冻成 `*-0638.json`，新快照用 `--write-snap` 重冻。
// 换代归因的做法与 C5b 同构——把四个开关归位回 0.6.38 口径，读数必须逐位回到旧快照：
//   C5d 四开关归位 → 命中注入侧的 top-5 逐位等于 0.6.38 快照（换代只来自这一层）；
//   C5e 四开关归位 + 关共现 → 逐位等于 0.6.38 的 handonly 快照（两层各归各的账）。
// 只冻新快照不给归因，等于允许「顺手把打分改了」也混过去——所以两条必须成对存在。
const OLD_0638 = { synWLookup: 0.6, bridgeField: false, declDirectW: 1, charBridgeW: 0 }
const handPath = join(root, 'tools', 'fixtures', 'cost-snap-handonly.json')
// [0.19.0 · F36] 两份「归位口径」的基准也一起重冻：它们原来冻的是 0.6.38 引擎跑出来的数，
// 而 F25/F26/F28 加了三层加分、F35/F36 改了并列定序，归位四个开关也回不到 0.6.38 的分数了
// （同一条命中多拿了先验分）。现在这四份快照统一以「当前实现」为基准：
// 它们证明的是「以后改性能 / 改归位开关，读数一位都不许动」，不再证明「与 0.6.38 逐位相同」。
const oldSnapPath = join(root, 'tools', 'fixtures', 'cost-snap-0638.json')
const oldHandPath = join(root, 'tools', 'fixtures', 'cost-snap-handonly-0638.json')
const snapOfOpts = (corpus, opts) => qs.map((q) =>
  V.search(q, corpus, { k: 5, ...NB, ...opts }).map((h) => `${h.id}:${(h.score ?? 0).toFixed(6)}`))
if (writeSnap) {
  const handNow = { version: '', docs: {}, m: { 40: snapOfOpts(corpora[40], { coocLearn: false }), 1200: snapOfOpts(corpora[1200], { coocLearn: false }) } }
  writeFileSync(handPath, JSON.stringify(handNow, null, 1) + '\n', 'utf8')
  console.log('      结果快照（关共现态）已写入 tools/fixtures/cost-snap-handonly.json')
  const backNow = { version: '', docs: {}, m: { 40: snapOfOpts(corpora[40], OLD_0638), 1200: snapOfOpts(corpora[1200], OLD_0638) } }
  const backHandNow = { version: '', docs: {}, m: { 40: snapOfOpts(corpora[40], { ...OLD_0638, coocLearn: false }), 1200: snapOfOpts(corpora[1200], { ...OLD_0638, coocLearn: false }) } }
  writeFileSync(oldSnapPath, JSON.stringify(backNow, null, 1) + '\n', 'utf8')
  writeFileSync(oldHandPath, JSON.stringify(backHandNow, null, 1) + '\n', 'utf8')
  console.log('      归位基准（四开关归位 / 归位 + 关共现）已重冻进 cost-snap-0638.json 与 cost-snap-handonly-0638.json')
}
if (existsSync(handPath)) {
  const hand = JSON.parse(readFileSync(handPath, 'utf8'))
  const offSnap = (corpus) => qs.map((q) =>
    V.search(q, corpus, { k: 5, ...NB, coocLearn: false }).map((h) => `${h.id}:${(h.score ?? 0).toFixed(6)}`))
  const pairSame0 = (a, b) => a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((x, j) => x === b[i][j]))
  const off40 = offSnap(corpora[40])
  const off1200 = offSnap(corpora[1200])
  let diff0 = ''
  for (let i = 0; i < off40.length; i++) {
    if (!pairSame0([hand.m['40'][i]], [off40[i]])) {
      diff0 = `第 ${i + 1} 问「${qs[i]}」冻结态 ${hand.m['40'][i].join(',')} → 现在 ${off40[i].join(',')}`
      break
    }
  }
  check('C5b 换代归因：关掉共现时，top-5 逐位回到「只关共现」那份冻结快照',
    pairSame0(hand.m['40'], off40) && pairSame0(hand.m['1200'], off1200), diff0 || `${qs.length} 问 × 两档全同`)
  let moved = 0
  for (let i = 0; i < off40.length; i++) if (nowSnap.m['40'][i].join(',') !== off40[i].join(',')) moved++
  check('C5c 共现通道不空转：打开共现后至少有一问的答案与关闭时不同（否则这条通道等于白接）',
    moved > 0, `40 条池上 ${moved}/${qs.length} 问答案不同`)

  // ── C5d/C5e 换代归因（0.6.39 声明对端层）：四个开关归位就必须回到归位基准 ──
  if (existsSync(oldSnapPath) && existsSync(oldHandPath)) {
    const oldSnap = JSON.parse(readFileSync(oldSnapPath, 'utf8'))
    const oldHand = JSON.parse(readFileSync(oldHandPath, 'utf8'))
    const back40 = snapOfOpts(corpora[40], OLD_0638)
    const back1200 = snapOfOpts(corpora[1200], OLD_0638)
    let firstBack = ''
    for (let i = 0; i < back40.length; i++) {
      if (!pairSame0([oldSnap.m['40'][i]], [back40[i]])) {
        firstBack = `第 ${i + 1} 问「${qs[i]}」0638 快照 ${oldSnap.m['40'][i].join(',')} → 归位后 ${back40[i].join(',')}`
        break
      }
    }
    check('C5d 换代归因（0.6.39 口径 → 归位基准）：四个开关归位，top-5 逐位回到归位基准（0.19.0 · F36 重冻）',
      pairSame0(oldSnap.m['40'], back40) && pairSame0(oldSnap.m['1200'], back1200),
      firstBack || `${qs.length} 问 × 两档全同`)
    const backHand40 = snapOfOpts(corpora[40], { ...OLD_0638, coocLearn: false })
    const backHand1200 = snapOfOpts(corpora[1200], { ...OLD_0638, coocLearn: false })
    check('C5e 换代归因（0.6.39 口径 → 归位基准）：四开关归位 + 关共现，逐位回到归位的 handonly 基准——两层各归各的账（0.19.0 · F36 重冻）',
      pairSame0(oldHand.m['40'], backHand40) && pairSame0(oldHand.m['1200'], backHand1200),
      `${qs.length} 问 × 两档全同`)
    // 换代确实发生了：新快照至少有一问与 0.6.38 不同，否则这一层等于白接
    let moved0638 = 0
    for (let i = 0; i < nowSnap.m['40'].length; i++) if (nowSnap.m['40'][i].join(',') !== oldSnap.m['40'][i].join(',')) moved0638++
    check('C5d 换代不空转：新快照至少有一问与归位基准不同（声明对端层真的进了召回）',
      moved0638 > 0, `40 条池上 ${moved0638}/${qs.length} 问答案变了`)
  }
}

// ── C5f 换代登记表：每次合法的「答案换代」都要在这里留一行 ──────────────────
// C5/C5b/C5d/C5e 都是「同一代之内一位都不许动」的锁，它们不回答「换代本身合不合法」。
// 这条补的就是另一半：换代必须登记，且登记时说清**允许的换代范围**——
//   words —— 解析侧改动：只有问句含这些词时才允许换（0.36.2 的疑问框架 9 词）；
//   all   —— 打分侧改动：常数 / 先验强度改了，全部问句都会换（0.36.3 的 PRIOR_WEAK_W 减半）。
// 两种都不占却换了代 = 既不是解析也不是打分，必然是顺手改了别的东西 → 红。
// 每条自带 from / to 两份快照：历史项比历史（永远可复核），当前项 to=null 表示「与当前快照比」。
// 换代流程：旧快照另存 cost-snap-<ver>.json → 表尾加一行 → `--write-snap` 重冻。
const COST_SWITCHES = [
  {
    ver: '0.36.2',
    from: 'cost-snap-0361.json',
    to: 'cost-snap-0362.json',
    words: ['什么时间', '多长时间', '怎么样', '要不要', '可不可以', '需不需要', '哪一', '什么叫', '什么是'],
  },
  { ver: '0.36.3', from: 'cost-snap-0362.json', to: null, all: true },
]
for (const sw of COST_SWITCHES) {
  const fromPath = join(root, 'tools', 'fixtures', sw.from)
  if (!existsSync(fromPath)) continue
  const from = JSON.parse(readFileSync(fromPath, 'utf8'))
  const to = sw.to === null ? nowSnap : JSON.parse(readFileSync(join(root, 'tools', 'fixtures', sw.to), 'utf8'))
  const pairSame2 = (a, b) => a.length === b.length && a.every((row, i) => row.length === b[i].length && row.every((x, j) => x === b[i][j]))
  let bad = ''
  let moved = 0
  for (let i = 0; i < to.m['40'].length; i++) {
    if (from.m['40'][i] && pairSame2([from.m['40'][i]], [to.m['40'][i]])) continue
    moved++
    const allowed = sw.all === true || sw.words.some((w) => qs[i].includes(w))
    if (!allowed) {
      bad = `第 ${i + 1} 问「${qs[i]}」不在 ${sw.ver} 登记的换代范围内却换代了 旧 ${(from.m['40'][i] ?? []).join(',')} → 新 ${to.m['40'][i].join(',')}`
      break
    }
  }
  const scope = sw.all === true ? '全部问句（打分侧改动）' : `含 ${sw.words.length} 个登记词的问句（解析侧改动）`
  // 历史项（to 指向具体文件）必须真的换过代：两份快照逐位相同 = 快照拷错了，或引擎被回退，
  // 两种都会让这条登记变成「登记了但什么也没发生」的假护栏。
  if (!bad && sw.to !== null && moved === 0) bad = `${sw.ver} 登记了换代，但 ${sw.from} 与 ${sw.to} 逐位相同——快照拷错或引擎回退`
  check(`C5f 换代登记（${sw.ver}）：换代只发生在登记范围内——${scope}（顺手改打分会在这里露馅）`,
    !bad, bad || `换代 ${moved} 问，全部在登记范围内`)
}
// ── C6 缓存不许答旧库：等长改写（同一秒、字数一模一样）跑不掉 ───────────────
// 指纹原来只看 content.length：改一个词但字数不变、updated_at 又落在同一秒，
// 旧表就会被当成新库用，用户看到的答案是他改之前的。这条专守这个缝——
// 用「蓝绿切换 → 红黑切换」这种等长换词，旧表里根本没有新词，答得出来才算对。
const c6 = [
  { id: 'c6a', project: '全局', content: '发布方式：蓝绿切换，切完观察五分钟', updated_at: '2026-11-21T20:00:00Z' },
  { id: 'c6b', project: '全局', content: '发布方式：金丝雀发布，先放一成流量', updated_at: '2026-11-21T20:00:00Z' },
]
V.clearSearchIndexCache()
const q6 = '红黑切换'
const cold6 = V.search(q6, c6, { k: 2 })
c6[0] = { ...c6[0], content: '发布方式：红黑切换，切完观察五分钟' }
const warm6 = V.search(q6, c6, { k: 2 })
const sig6 = (hits) => JSON.stringify(hits.map((h) => [h.id, (h.score ?? 0).toFixed(6)]))
check('C6 等长改写会被认出来（长度一样、updated_at 同秒，指纹仍要变）',
  V.indexSignature(c6) !== V.indexSignature([{ ...c6[0], content: '发布方式：蓝绿切换，切完观察五分钟' }, c6[1]]),
  `「蓝绿切换」→「红黑切换」同为 ${c6[0].content.length} 字`)
check('C6b 改完立刻问，答的是新库（旧表只认得「切换」两个字，分数会露馅）',
  warm6.length > 0 && warm6[0].id === 'c6a' && sig6(warm6) === sig6(V.search(q6, c6, { k: 2, cache: false })) &&
    (warm6[0].score ?? 0) > (cold6[0]?.score ?? 0),
  `改前 ${(cold6[0]?.score ?? 0).toFixed(3)} / 改后 ${(warm6[0]?.score ?? 0).toFixed(3)}（${warm6.map((h) => h.id).join(',')}）`)

// ── C7 缓存只许省时间：与关掉缓存的答案必须逐位相同 ────────────────────────
V.clearSearchIndexCache()
const t7a0 = process.hrtime.bigint()
const warm7 = qs.map((q) => V.search(q, corpora[1200], { k: 5 }))
const t7a = Number(process.hrtime.bigint() - t7a0) / 1e6
const t7b0 = process.hrtime.bigint()
const cold7 = qs.map((q) => V.search(q, corpora[1200], { k: 5, cache: false }))
const t7b = Number(process.hrtime.bigint() - t7b0) / 1e6
const flat7 = (all) => JSON.stringify(all.map((hits) => hits.map((h) => [h.id, (h.score ?? 0).toFixed(6)])))
check('C7 cache:false 与 cache:true 答案逐位相同（缓存只许省时间）',
  flat7(warm7) === flat7(cold7), `${qs.length} 问全同`)
check('C7b cache:false 明显更慢（否则这条闸门等于没开）',
  t7b > t7a * 2, `开 ${t7a.toFixed(1)}ms / 关 ${t7b.toFixed(1)}ms，${(t7b / Math.max(0.01, t7a)).toFixed(1)}×`)

// ── C8 缓存账要能数：同一张库连问不变多，库一改才 +1 ───────────────────────
V.clearSearchIndexCache()
const c8 = fx.docs.map((d) => ({ ...d }))
V.search('部署', c8, { k: 5 })
V.search('部署', c8, { k: 5 })
V.search('星图', c8, { k: 5 })
const info8a = V.searchIndexCacheInfo()
c8[0] = { ...c8[0], content: `${c8[0].content}（改）` }
V.search('部署', c8, { k: 5 })
const info8b = V.searchIndexCacheInfo()
const cleared8 = V.clearSearchIndexCache()
check('C8 同一张库连问不再建表（size 稳定在 1），改一条后才 +1',
  info8a.size === 1 && info8b.size === 2 && cleared8 === 2 && V.searchIndexCacheInfo().size === 0,
  `连问 3 次 size=${info8a.size} / 改后 size=${info8b.size} / 清掉 ${cleared8} 张`)
check('C8b 缓存有上限（不许无限长内存）', V.searchIndexCacheInfo().max === 4, `max=${V.searchIndexCacheInfo().max}`)

console.log('')
if (failures > 0) {
  console.log(`${failures} FAILURE(S)`)
  process.exit(1)
}
console.log('ALL PASS')
