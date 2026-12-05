#!/usr/bin/env node
// bench/zh-local.json 的闸：题库本身的结构 + 当前读数地板 + 文档口径。
//
// 为什么要有它：本地题库是照着自己的口味出的题，最容易出的两个事故是
//   ① 题目/金标写错（gold 指向不存在的 id、两组撞 id）——跑分永远是满分，什么都没量到；
//   ② 悄悄掉分（改引擎把某组打翻，没人发现，因为 bench-local 不参与回归）。
// 所以这里既查结构，也钉住读数地板：核心 hit@1 ≥ 0.80、每组 hit@5 全中。
// 只钉地板不钉逐位相等：题库会长，读数会涨，钉死逐位会让每次加题都红。
//
// 查的二十五件事（L1–L15，带 b/c 展开）：
//   L1 数据集头（名字/版本/note）与规模（组数、题数、known 组数）
//   L2 id 全局唯一、每个 gold 在自己组里可达
//   L3 核心读数地板 + 每组 hit@5 全中（k=5）
//   L4 known 段不计分：core.n 只等于 groups 的题数；每组 known 都写了 note
//   L5 bench-local.mjs 真的混了 noise、k 默认 5、--json 出口带 dataset/core/known
//   L6 check-all 挂了这个探针
//   L7 文档在位：bench/README.md 写了跑法与读数，EVAL-CLAIMS / CHANGELOG 都提到 zh-local
//   L8 组内可答：摘掉噪声后每题金标都是 #1（题与金标本身不含糊；nz18 与 pref-2
//      说过同一句话那次就是「组内两份都对」，规矩写进了 bench/README.md 的加题条款）
//   L9 声明桥：有 `A＝B` 时问 A 取得到，摘掉声明取不回
//   L10 相对时间窗口（F38）：五个相对词各命中自己那天；关掉 relTime 后「上个月」不再命中
//   L11 因果意图（F40）：问「为什么」时讲缘由的那条第一；关掉 causal 回落；不问缘由的不外溢
//   L12 版本相对指代（F42）：问「上一版 / 最新版」时版本号对得上的那条第一；关掉 versionRef 回落；不问版本的不外溢
//       三个方向分叉、k=5 也看得见最旧那条（L12d–L12f，F46）
//   L13 相对时间三档（F47）：六题各命中自己那条、关掉 relTime 后回落、换写法也认（L13b/L13c）
//   L14 留一审计的行口（F53）：`bench-local --rows=` 吐 72 条计分题、字段与 bench-fold 同形、params 十项
//   L15 审计接线（F53）：十档开关都在 bench-local 上（L15）；audit-priors 复用 compareRows 且被账本登记（L15b）
import { root as ROOT } from './_root.mjs'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const data = JSON.parse(read('bench/zh-local.json'))
const Meow = await import(pathToFileURL(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const engine = Meow.default ?? Meow
// [0.19.0 · F38] 与 tools/bench-local.mjs 同口径：数据集钉了 `now` 就跟着用（相对时间组的窗口
// 不能随日历漂），没钉就交给引擎自己取。
const NOW = data.dataset?.now ? Date.parse(data.dataset.now) : NaN
const SEARCH = { ...(Number.isFinite(NOW) ? { now: NOW } : {}) }

const groups = data.groups ?? []
const known = data.known ?? []
const noise = data.noise ?? []
const nQ = groups.reduce((a, g) => a + (g.qs ?? []).length, 0)

// ── L1 ──
ok('L1 数据集头与规模：name=zh-local、version≥14、25 组 72 题、known 2 组、noise ≥ 20',
  data.dataset?.name === 'zh-local' &&
  Number(data.dataset?.version) >= 14 &&
  String(data.dataset?.note ?? '').length > 20 &&
  groups.length === 25 && nQ === 72 && known.length === 2 && noise.length >= 20,
  `${groups.length} 组 / ${nQ} 题 / known ${known.length} / noise ${noise.length}`)

// ── L2 ──
const docIds = (g) => new Set((g.docs ?? []).map((d) => d.id))
const all = new Map()
const dup = []
for (const d of [...noise, ...groups.flatMap((g) => g.docs ?? []), ...known.flatMap((g) => g.docs ?? [])]) {
  if (all.has(d.id)) dup.push(d.id)
  all.set(d.id, d)
}
const unreachable = []
for (const g of [...groups, ...known]) {
  const pool = new Set([...docIds(g), ...noise.map((d) => d.id)])
  for (const q of g.qs ?? []) for (const gold of q.gold ?? []) if (!pool.has(gold)) unreachable.push(`${g.id}:${gold}`)
}
const totalDocs = noise.length +
  groups.reduce((a, g) => a + (g.docs ?? []).length, 0) +
  known.reduce((a, g) => a + (g.docs ?? []).length, 0)
ok('L2 id 全局唯一、每个 gold 在自己组（含 noise）里可达',
  dup.length === 0 && unreachable.length === 0 && all.size === totalDocs,
  `共 ${all.size} 条文档；重复 ${dup.length}；够不着 ${unreachable.join(',') || '0'}`)

// ── L3 ──
const K = 5
const rankOf = (hits, id) => hits.findIndex((h) => h.id === id)
// 多跳题（q.need）：每一条都要落进前 K，才算这一题答上（rank 记 1）——
// 与 tools/bench-local.mjs 的判法逐字一致，两处不齐就会一边算中一边算漏。
const runGroup = (g) => {
  const docs = [...(g.docs ?? []), ...noise]
  return (g.qs ?? []).map((q) => {
    const hits = engine.search(String(q.q), docs, { k: K, ...SEARCH })
    if (Array.isArray(q.need) && q.need.length > 0) {
      const got = hits.slice(0, K).map((h) => h.id)
      const missing = q.need.filter((id) => !got.includes(id))
      return { q: q.q, rank: missing.length === 0 ? 1 : null, missing }
    }
    let best = -1
    for (const gold of q.gold ?? []) {
      const r = rankOf(hits, gold)
      if (r >= 0 && (best < 0 || r < best)) best = r
    }
    return { q: q.q, rank: best < 0 ? null : best + 1 }
  })
}
const coreRows = groups.flatMap((g) => runGroup(g))
const hit1 = coreRows.filter((r) => r.rank === 1).length / coreRows.length
const perGroup = groups.map((g) => {
  const rows = runGroup(g)
  return { id: g.id, hitK: rows.filter((r) => r.rank !== null && r.rank <= K).length / rows.length }
})
ok('L3 读数地板：核心 hit@1 ≥ 0.92、每组 hit@5 全中',
  hit1 >= 0.92 && perGroup.every((g) => g.hitK === 1),
  `hit@1 ${hit1.toFixed(4)}；掉组的 ${perGroup.filter((g) => g.hitK < 1).map((g) => g.id).join(',') || '无'}`)

// ── L4 ──
const knownRows = known.flatMap((g) => runGroup(g))
ok('L4 known 段不计分：核心只数 groups 的题、known 每组都有 note',
  coreRows.length === nQ && knownRows.length > 0 &&
  known.every((g) => String(g.note ?? '').length >= 8) &&
  groups.every((g) => String(g.note ?? '').length >= 8),
  `core ${coreRows.length} 题 / known ${knownRows.length} 题`)

// ── L5 ──
const benchSrc = read('tools/bench-local.mjs')
ok('L5 bench-local.mjs：混 noise 只一处、k 默认 5、--json 出口带 dataset/core/known',
  (benchSrc.match(/\.\.\.\(data\.noise \?\? \[\]\)/g) ?? []).length === 1 &&
  /const K = Number\(arg\('k', 5\)\)/.test(benchSrc) &&
  /dataset: data\.dataset/.test(benchSrc) &&
  /core: \{ \.\.\.core/.test(benchSrc) &&
  /known: \{ \.\.\.gapSum/.test(benchSrc))

// ── L6 ──
const checkAll = read('tools/check-all.mjs')
ok('L6 check-all 挂上了 probe-local-bench 这一步', /tools\/probe-local-bench\.mjs/.test(checkAll))

// ── L7 ──
const readme = read('bench/README.md')
const claims = read('docs/EVAL-CLAIMS.md')
const changelog = read('docs/CHANGELOG.md')
ok('L7 文档在位：README 有跑法与读数、EVAL-CLAIMS 与 CHANGELOG 都提到 zh-local',
  /bench-local\.mjs/.test(readme) && /hit@1/.test(readme) && /probe-local-bench\.mjs/.test(readme) &&
  /zh-local/.test(claims) &&
  /zh-local/.test(changelog))

// ── L8 ──
// 组内可答：把噪声摘掉，只看本组自己的条目，金标必须 #1。红了说明题或金标本身含糊
// （「同一件事在库里有两份」「问句没指向那一条」），不是引擎不行——这种题上了榜只会
// 白记失败。nz18 与 pref-2 说过同一句话那次，就是靠人工回看才发现的，规矩写进了
// `bench/README.md` 的加题条款；这里是能自动化的那一半。
const soloMiss = []
for (const g of groups) {
  const docs = g.docs ?? []
  for (const q of g.qs ?? []) {
    const hits = engine.search(String(q.q), docs, { k: K, ...SEARCH })
    const got = hits.slice(0, K).map((h) => h.id)
    if (Array.isArray(q.need) && q.need.length > 0) {
      // 多跳题没有「唯一金标」，判法退化成本组小库里每条 need 都得在前 K
      const lost = q.need.filter((id) => !got.includes(id))
      if (lost.length > 0) soloMiss.push(`${g.id}:${q.q}→缺 ${lost.join(',')}`)
      continue
    }
    // `skipSolo`：这组的题靠「声明桥」而不是词面取回。桥对落脚词有 df 上限（n × SYN_MAX_DF_RATIO），
    // 5 条小库里「备份」df=2 已超限、按设计不许当桥——组内单跑必然取不回，那是判据用错了地方。
    // 这组由 L9 钉（有声明取得到、摘掉取不到），L3 钉含噪声全库那一路。
    if (g.skipSolo === true) continue
    const top = hits[0]?.id
    if (!(q.gold ?? []).includes(top)) soloMiss.push(`${g.id}:${q.q}→${top ?? '(空)'}`)
  }
}
ok('L8 组内可答：摘掉噪声后每题金标都是 #1（声明桥组只要求金标在榜）、多跳题每条 need 都在前 K（题与金标本身不含糊）', soloMiss.length === 0, soloMiss.slice(0, 3).join(' | ') || '全中')

// ── L9 ──
// 声明桥两侧都要有：库里写着 `A＝B` 时，问 A 能取回只写了 B 的那条（能力在）；
// 把这条声明摘掉之后必须取不回（能证明是声明起的作用，不是碰巧同义）。
// 这一条钉的是「桥有没有接上」，与 L3 的地板互补——地板管「本来就该接上的」，
// L9 管「只有靠声明才接得上的」。
{
  const g = groups.find((x) => x.id === 'bridge')
  const q = g?.qs?.[0]
  if (g === void 0 || q === void 0) {
    ok('L9 声明桥：库里有 `A＝B` 时问 A 能取回只写 B 的那条，摘掉声明就取不回', false, '没有 bridge 组')
  } else {
    const withDecl = engine.search(String(q.q), [...g.docs, ...noise], { k: K, ...SEARCH }).map((h) => h.id)
    const bare = (g.docs ?? []).filter((x) => !/＝|=/.test(String(x.content ?? '')))
    const without = engine.search(String(q.q), [...bare, ...noise], { k: K, ...SEARCH }).map((h) => h.id)
    const hitWith = (q.gold ?? []).every((id) => withDecl.includes(id))
    const hitWithout = (q.gold ?? []).some((id) => without.includes(id))
    ok('L9 声明桥：库里有 `A＝B` 时问 A 能取回只写 B 的那条，摘掉声明就取不回',
      hitWith && !hitWithout,
      `有声明 ${hitWith ? '在' : '不在'}榜（${withDecl.slice(0, 3).join(',')}）/ 摘掉后 ${hitWithout ? '仍在榜（阴性对照失效）' : '已经取不回'}`)
  }
}

// ── L10 ──
// [0.19.0 · F38] 相对时间窗口：rel-time 组五条正文一字不差、只有 updated_at 不同，
// 词面分必然并列，全靠这条先验把窗口内那条顶上来。两个方向都钉：
//   ① 五个相对词各命中自己那天；② `relTime:false` 之后「上个月」必须不再指向 rt-m10
//      ——阴性对照，证明名次变化来自这条先验，不是时间戳衰减碰巧。
{
  const g = groups.find((x) => x.id === 'rel-time')
  const docs = [...(g?.docs ?? []), ...noise]
  const cases = (g?.qs ?? []).map((q) => ({
    q: String(q.q),
    want: (q.gold ?? [])[0],
    top: engine.search(String(q.q), docs, { k: K, ...SEARCH })[0]?.id,
  }))
  const bad = cases.filter((c) => c.top !== c.want)
  const off = cases.find((c) => /上个月/.test(c.q))
  const offTop = off === void 0 ? void 0 : engine.search(off.q, docs, { k: K, ...SEARCH, relTime: false })[0]?.id
  ok('L10 相对时间窗口：昨天/前天/上周/上个月/最近一次各命中自己那天；关掉 relTime 后「上个月」不再命中',
    cases.length === 5 && bad.length === 0 && off !== void 0 && offTop !== off.want,
    bad.length > 0
      ? bad.map((c) => `${c.q}→${c.top ?? '(空)'} 要 ${c.want}`).join(' | ')
      : `五条全中；relTime:false 时「上个月」→${offTop ?? '(空)'}（要 ${off?.want}）`)
}

// ── L10b ──
// [0.24.1] 相对时间「最近一次」不再按时间戳一刀切给满额。
// 病根：老实现给**同一时间戳的每一条**都加 `w × 榜首分`，而 LoCoMo 里一个 session 整段共用一个
// 时间戳——最新那段里只要沾到问句的十条一起浮上来，正解被自己人挤掉。中文 LoCoMo 上量到
// 0 赢 15 输、p=0.0001（`--rel-time=off` 反而更好），但真库 72 题里这一层是唯一显著有用的先验，
// 所以不能关，只能改口径：时间不是证据，只在「本来就更相关」时按相关度平方给分。
// 三个夹具正文不同、时间戳两新一旧，判据只比相对关系，不写死绝对分：
//   ① 新的强命中应该拿到比新的弱命中更多的加分（老实现里两者一模一样）；
//   ② 弱的那条加分 = 0.5 × 榜首分 × (它自己分数 / 榜首分)²——平方项在位；
//   ③ 旧的那条一分不加（窗口外）。
{
  const DAY = 86400000
  // 必须跟 `SEARCH` 里冻结的 `now` 同尺：用真实 `Date.now()` 造夹具，两条「今天」的条目会落在
  // `t <= now` 那道门之外，maxTs 退到 40 天前那条，读数看起来像「旧条目拿满额、今天的一条不加」——
  // 判据会红，但红的不是先验，是夹具（这一版就栽在这）。
  const now = Number.isFinite(NOW) ? NOW : Date.now()
  const strong = '收口 备份 备份目录 脚本 收口 备份'
  const docs = [
    { id: 'rt-now-strong', title: '', content: strong, keywords: [], updated_at: now },
    { id: 'rt-now-weak', title: '', content: '备份放在别处，和这件事关系不大', keywords: [], updated_at: now },
    { id: 'rt-old-strong', title: '', content: strong, keywords: [], updated_at: now - 40 * DAY },
    { id: 'rt-filler', title: '', content: '今天海面很平静，没什么可记的', keywords: [], updated_at: now - 3 * DAY },
  ]
  const q = '最近一次收口备份放哪了'
  const on = engine.search(q, docs, { k: 4, ...SEARCH })
  const off = engine.search(q, docs, { k: 4, ...SEARCH, relTime: false })
  const at = (hits, id) => hits.find((h) => h.id === id)?.score ?? NaN
  const dStrong = at(on, 'rt-now-strong') - at(off, 'rt-now-strong')
  const dWeak = at(on, 'rt-now-weak') - at(off, 'rt-now-weak')
  const dOld = at(on, 'rt-old-strong') - at(off, 'rt-old-strong')
  const topBefore = Math.max(...off.map((h) => Number(h.score ?? 0)))
  const relWeak = at(off, 'rt-now-weak') / topBefore
  ok('L10b 最近一次：同一天里弱命中按相关度平方拿分（不是一刀切满额），窗口外一分不加',
    dStrong > 0 && dWeak > 0 && dStrong > dWeak && Math.abs(dWeak - 0.5 * topBefore * relWeak * relWeak) < 1e-9 && dOld === 0,
    `强 +${dStrong.toFixed(4)} 弱 +${dWeak.toFixed(4)}（满额 ${(0.5 * topBefore).toFixed(4)}，按平方该 ${(0.5 * topBefore * relWeak * relWeak).toFixed(4)}）旧 +${dOld.toFixed(4)}`)
}

// ── L10c ──
// [0.42.0] 状态词也是时间意图：「现在 / 目前 / 当前」问的是同一件事的**最新值**，不是「最近发生」。
// 病根（中文 40 题题库 cat2）：《现在几点睡？》《截的图现在存在哪？》两条一直是 -1——库里 D7 是旧版本、
// D8 是新版本，词面两边一样像，缺的只是「谁更新」；而 `REL_RECENT_RE` 只收「最近 / 上次」，问句根本
// 不开闸。扩词表后 40 题上 hit@1 0.4000→0.4500、cat2 hit@1 0.2857→0.5714；中文 LoCoMo 1,531 问
// 0.7590→0.7590（@10 逐位相同、@20 少 1 题属噪声），英文零字节影响。
// 判据三件事：① `现在` 走 recent 支路、最新那条加分、旧条不加；② 同一句去掉状态词（`当时`）一分开都不加
// ——阴性对照，证明分差来自词表而不是时间戳衰减；③ 英文 `now` 不开闸（词表只收中文，英文语料逐位不变）。
{
  const DAY = 86400000
  const now = Number.isFinite(NOW) ? NOW : Date.now()
  const strong = '收口 备份 备份目录 脚本 收口 备份'
  const docs = [
    { id: 'rt-now-strong', title: '', content: strong, keywords: [], updated_at: now },
    { id: 'rt-now-weak', title: '', content: '备份放在别处，和这件事关系不大', keywords: [], updated_at: now },
    { id: 'rt-old-strong', title: '', content: strong, keywords: [], updated_at: now - 40 * DAY },
    { id: 'rt-filler', title: '', content: '今天海面很平静，没什么可记的', keywords: [], updated_at: now - 3 * DAY },
  ]
  const delta = (q) => {
    const on = engine.search(q, docs, { k: 4, ...SEARCH })
    const off = engine.search(q, docs, { k: 4, ...SEARCH, relTime: false })
    const at = (hits, id) => hits.find((h) => h.id === id)?.score ?? NaN
    const nan2zero = (x) => (Number.isFinite(x) ? x : 0)
    return { dStrong: nan2zero(at(on, 'rt-now-strong') - at(off, 'rt-now-strong')), dOld: nan2zero(at(on, 'rt-old-strong') - at(off, 'rt-old-strong')), dWeak: nan2zero(at(on, 'rt-now-weak') - at(off, 'rt-now-weak')), same: on.map((h) => h.id).join() === off.map((h) => h.id).join() }
  }
  const state = delta('现在收口备份放哪了')
  const past = delta('当时收口备份放哪了')
  const en = delta('where is the backup now')
  ok('L10c 状态词（现在/目前/当前）走「最新值」支路：最新那条加分、旧条不加；去掉状态词与英文 now 都不开闸',
    state.dStrong > 0 && state.dOld === 0 && state.dWeak > 0 && state.dWeak < state.dStrong
      && past.dStrong === 0 && past.dWeak === 0 && past.dOld === 0
      && en.dStrong === 0 && en.dWeak === 0 && en.dOld === 0 && en.same,
    `现在 +${state.dStrong.toFixed(4)}/${state.dWeak.toFixed(4)} 旧 +${state.dOld.toFixed(4)}`
    + ` | 当时 +${past.dStrong.toFixed(4)}/+${past.dWeak.toFixed(4)} | now(英文) +${en.dStrong.toFixed(4)}`)
}


// [0.19.0 · F40] 因果意图：`ca-rule-d` 与 `ca-why-d` 只差「因此 C 盘只剩旧残留」这半句，
// 问「为什么备份只留 D 盘」时前者的词面（备份 / 只留 / D 盘）更贴、标题关键词也更密，
// 先验没上来之前 20.44 压过金标 14.59。三件事一起钉：
//   ① 五题金标都是 #1；② `causal:false` 之后第一题必须回落 ca-rule-d（阴性对照，
//      证明名次变化来自这条先验）；③ 两题不问缘由的问句在开关两档下 top 完全不变（先验不外溢）。
{
  const g = groups.find((x) => x.id === 'causal')
  const docs = [...(g?.docs ?? []), ...noise]
  const cases = (g?.qs ?? []).map((q) => ({
    q: String(q.q),
    want: (q.gold ?? [])[0],
    top: engine.search(String(q.q), docs, { k: K, ...SEARCH })[0]?.id,
  }))
  const bad = cases.filter((c) => c.top !== c.want)
  ok('L11 因果意图：问「为什么」时正文在讲缘由的那条顶上来，五题金标都是 #1',
    cases.length === 5 && bad.length === 0,
    bad.length > 0
      ? bad.map((c) => `${c.q}→${c.top ?? '(空)'} 要 ${c.want}`).join(' | ')
      : '五条全中')
  const flip = cases.find((c) => /为什么备份只留/.test(c.q))
  const offTop = flip === void 0 ? void 0 : engine.search(flip.q, docs, { k: K, ...SEARCH, causal: false })[0]?.id
  ok('L11b 因果意图的阴性对照：`causal:false` 之后「为什么备份只留 D 盘」回落到只讲规则的 ca-rule-d',
    flip !== void 0 && offTop === 'ca-rule-d',
    flip === void 0 ? '没有这一题' : `关掉后第一名 ${offTop ?? '(空)'}（要 ca-rule-d）`)
  const still = cases.filter((c) => !/为什么|为何/.test(c.q))
  const moved = still.filter((c) => {
    const off = engine.search(c.q, docs, { k: K, ...SEARCH, causal: false })[0]?.id
    return off !== c.top
  })
  ok('L11c 因果先验不外溢：不问缘由的问句在 causal 开 / 关两档下第一名一模一样',
    still.length === 2 && moved.length === 0,
    moved.length > 0 ? moved.map((c) => `${c.q} 换位了`).join(' | ') : '两条都对得上')
}

// ── L12 ──
// [0.19.0 · F42] 版本相对指代：`vr-018` 与 `vr-019` 措辞逐字对称（只有份数不同），问「上一版备份保留几份」
// 时两者 3.12 对 3.12 并列、新版靠 updated_at 赢。三件事一起钉：
//   ① 四条金标都是 #1；② `versionRef:false` 之后第一题回落 vr-019（翻位来自这条先验）；
//   ③ 不问版本的阴性对照（备份只留哪个盘）在两档下 top 完全不变（先验不外溢）。
{
  const g = groups.find((x) => x.id === 'version-ref')
  const docs = [...(g?.docs ?? []), ...noise]
  const cases = (g?.qs ?? []).map((q) => ({
    q: String(q.q),
    want: (q.gold ?? [])[0],
    top: engine.search(String(q.q), docs, { k: K, ...SEARCH })[0]?.id,
  }))
  const bad = cases.filter((c) => c.top !== c.want)
  ok('L12 版本指代：问「上一版 / 老版本 / 最新版」时版本号对得上的那条顶上来，四题金标都是 #1',
    cases.length === 4 && bad.length === 0,
    bad.length > 0
      ? bad.map((c) => `${c.q}→${c.top ?? '(空)'} 要 ${c.want}`).join(' | ')
      : '四条全中')
  const flip = cases.find((c) => /上一版/.test(c.q))
  const offTop = flip === void 0 ? void 0 : engine.search(flip.q, docs, { k: K, ...SEARCH, versionRef: false })[0]?.id
  ok('L12b 版本指代的阴性对照：`versionRef:false` 之后「上一版备份保留几份」回落到新版 vr-019',
    flip !== void 0 && offTop === 'vr-019',
    flip === void 0 ? '没有这一题' : `关掉后第一名 ${offTop ?? '(空)'}（要 vr-019）`)
  const still = cases.filter((c) => !/上一版|老版本|最新版|新版本|当前版本/.test(c.q))
  const moved = still.filter((c) => {
    const off = engine.search(c.q, docs, { k: K, ...SEARCH, versionRef: false })[0]?.id
    return off !== c.top
  })
  ok('L12c 版本指代不外溢：不问版本的问句在开关两档下第一名一模一样',
    still.length === 1 && moved.length === 0,
    moved.length > 0 ? moved.map((c) => `${c.q} 换位了`).join(' | ') : '一条对得上')
}
// [0.19.0 · F46] 三条以上版本条目时才分方向的 `ver-scale`（0.13.0 … 0.20.0 八条近重复、分数咬死）：
//   ① 方向必须分叉——「上一版」= 次新 vs-19、「老版本」= 最旧 vs-13、「最新版」= 最大 vs-20；
//   ② 候选池跟着 k 长，k=5 时最旧那条常落到第 6 名、连分都没算过 → 版本问句内部按 VER_POOL 取池，
//      出口再切回 k，所以 k=5 也要看见它；③ 阴性对照：`versionRef:false` 时不提权，第一名退回新版。
{
  const g = groups.find((x) => x.id === 'ver-scale')
  const docs = [...(g?.docs ?? []), ...noise]
  const dirs = [['上一版备份保留几份', 'vs-19', '次新'], ['老版本备份保留几份', 'vs-13', '最旧'], ['最新版备份保留几份', 'vs-20', '最大']]
  const got = dirs.map(([q, want, name]) => ({ q, want, name, top: engine.search(q, docs, { k: K, ...SEARCH })[0]?.id }))
  const wrong = got.filter((c) => c.top !== c.want)
  ok('L12d 三个方向各自对得上：上一版=次新、老版本=最旧、最新版=最大（三档都 #1）',
    g !== void 0 && wrong.length === 0,
    wrong.length > 0 ? wrong.map((c) => `${c.name}→${c.top ?? '(空)'} 要 ${c.want}`).join(' | ') : '三条全中')
  const small = engine.search('老版本备份保留几份', docs, { k: 5, ...SEARCH })
  ok('L12e k=5 也看得见最旧那条：版本问句内部按 20 取池，出口切回 5，最旧版仍是 #1',
    small.length === 5 && small[0]?.id === 'vs-13',
    `k=5 回执 ${small.length} 条，第一名 ${small[0]?.id ?? '(空)'}（要 vs-13）`)
  const offOld = engine.search('老版本备份保留几份', docs, { k: K, ...SEARCH, versionRef: false })[0]?.id
  ok('L12f 版本指代的阴性对照：`versionRef:false` 之后「老版本」退回新版（翻位来自这条先验）',
    offOld !== 'vs-13',
    `关掉后第一名 ${offOld ?? '(空)'}（不该是 vs-13）`)
}

// [0.19.0 · F47] 相对时间的周 / 月 / 年三档（`rel-scale`，v14 从 known 提进 core）：
//   ① 六个相对词各命中自己那条；② `relTime:false` 之后「2 周前」不再指向 rs-w2（阴性对照）；
//   ③ 同一句话换个写法（「两个星期前」≈「2 周前」）也落到同一条，证明认的是窗口不是字面。
{
  const g = groups.find((x) => x.id === 'rel-scale')
  const docs = [...(g?.docs ?? []), ...noise]
  const cases = (g?.qs ?? []).map((q) => ({
    q: String(q.q),
    want: (q.gold ?? [])[0],
    top: engine.search(String(q.q), docs, { k: K, ...SEARCH })[0]?.id,
  }))
  const bad = cases.filter((c) => c.top !== c.want)
  ok('L13 相对时间三档：N 周前 / N 个月前 / N 年前 / N 天前各自命中那条，六题全中',
    g !== void 0 && cases.length === 6 && bad.length === 0,
    bad.length > 0 ? bad.map((c) => `${c.q}→${c.top ?? '(空)'} 要 ${c.want}`).join(' | ') : '六条全中')
  const offTop = g === void 0 ? void 0 : engine.search('2 周前那次收口把备份放哪了', docs, { k: K, ...SEARCH, relTime: false })[0]?.id
  ok('L13b 相对时间的阴性对照：`relTime:false` 之后「2 周前」不再指向 rs-w2（窗口先验起的作​用）',
    offTop !== void 0 && offTop !== 'rs-w2',
    `关掉后第一名 ${offTop ?? '(空)'}（不该是 rs-w2）`)
  const alt = engine.search('两个星期前那次收口把备份放哪了', docs, { k: K, ...SEARCH })[0]?.id
  ok('L13c 换写法也认：「两个星期前」与「2 周前」落到同一条（认的是窗口，不是字面）',
    alt === 'rs-w2',
    `换写法后第一名 ${alt ?? '(空)'}（要 rs-w2）`)
}

// [0.19.0 · F53] 留一审计的接线：`bench-local --rows=` 必须真的吐出 bench-fold 认的行
// （`s` / `q` / `ids` / `gold`），且只吐计分题（72 条，不含 known 那两段）；十档开关的名字
// 必须都在——这套东西掉一个，`tools/audit-priors.mjs` 就会静默退化成「每档都零差异」，
// 而零差异恰恰是最容易被误读成「先验没用」的读数。
{
  const tmp = mkdtempSync(join(tmpdir(), 'macro-bench-rows-'))
  const out = join(tmp, 'rows.json')
  const r = spawnSync(process.execPath, [join(ROOT, 'tools', 'bench-local.mjs'), `--rows=${out}`], { cwd: ROOT, stdio: 'ignore' })
  let rows = []
  let head = {}
  try {
    const parsed = JSON.parse(readFileSync(out, 'utf8'))
    rows = parsed.rows ?? []
    head = parsed
  } catch {
    rows = []
  }
  const shape = rows[0] ?? {}
  ok('L14 `bench-local --rows=` 吐 bench-fold 认的行：72 条计分题（不含 known）、字段 s/q/ids/gold 齐、params 十项',
    r.status === 0 &&
      head.tool === 'bench-local-rows' &&
      head.n === 72 && rows.length === 72 &&
      ['s', 'q', 'ids', 'gold'].every((key) => key in shape) &&
      Array.isArray(shape.ids) && Array.isArray(shape.gold) &&
      Object.keys(head.params ?? {}).length === 10,
    `exit=${r.status} n=${rows.length} params=${Object.keys(head.params ?? {}).length}`)
  rmSync(tmp, { recursive: true, force: true })
  const benchSrc = read('tools/bench-local.mjs')
  const switches = ['statement', 'prox', 'order', 'enum', 'hop2', 'context', 'negation', 'rel-time', 'causal', 'version-ref']
  const missing = switches.filter((name) => !benchSrc.includes(`ONOFF('${name}', 'on')`))
  ok('L15 十档开关都在 bench-local 上（漏一档，那种先验的边际贡献就永远量不到）',
    missing.length === 0,
    missing.length > 0 ? `缺：${missing.join('、')}` : '十档齐')
  const auditSrc = read('tools/audit-priors.mjs')
  const manual = read('tools/manual-tools.mjs')
  ok('L15b 审计工具在位且被账本登记：audit-priors 复用 compareRows、两档都列了先验、manual-tools 有它',
    /from '\.\/bench-fold\.mjs'/.test(auditSrc) &&
      /compareRows\(/.test(auditSrc) &&
      /local: \{/.test(auditSrc) && /locomo: \{/.test(auditSrc) &&
      /tools\/audit-priors\.mjs/.test(manual),
    `compareRows=${/compareRows\(/.test(auditSrc)} 账本=${/tools\/audit-priors\.mjs/.test(manual)}`)
}

console.log(fail === 0 ? `\nALL PASS  probe-local-bench：${pass}/${pass}` : `\nFAIL ${fail} / PASS ${pass}`)
process.exit(fail === 0 ? 0 : 1)
