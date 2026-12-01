// [macro-fusion 0.20.0 · F55] 绝对日期锚的探针。
//
// 守的是什么：问句点名了某一天/某个月时，只有**时间戳落在这一天/这个月**的条目才加分，
// 加的量恰好是 `权重 × 榜首分（加分前的榜首分）`；问句里没有绝对日期、或条目没有时间戳、
// 或显式 `dateAnchor:false` 时，排序与分数**逐位**等于老行为。
//
// 这一条和 F54 的语义通道一样：它是「有时间戳的库才吃到」的先验，绝大多数老库没有时间戳，
// 一旦「没时间戳也动了顺序」，就是全线静默回归。
//
// 跑法：node tools/probe-date-anchor.mjs
import { createRequire } from 'node:module'
import { at } from './_root.mjs'

const require = createRequire(import.meta.url)
const ENGINE = at('vendor', 'meow-memory', 'lib', 'index.js')
const Meow = require(ENGINE)

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`PASS  ${name}${detail ? `  ${detail}` : ''}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${detail ? `  ${detail}` : ''}`)
  }
}

// 本地时间构造：先验用本地日历取年月日，夹具必须同尺，否则 UTC+8 下会差一天。
const at_ = (y, m, d) => new Date(y, m, d, 12, 0, 0).getTime()
// 五条都含 painting / Melanie（保证都进候选），差别只在日期与词面强弱：
// D1:3 词面最强（不加日期锚时就是榜首），D1:1 与 D1:3 同一天，D1:2 / D1:4 是别的日子，D1:5 没有时间戳。
const docs = [
  { id: 'D1:1', title: '', content: 'Melanie: Here is a painting I made for the show.', keywords: [], updated_at: at_(2023, 4, 8) },
  { id: 'D1:2', title: '', content: 'Melanie: My painting class meets on weekends.', keywords: [], updated_at: at_(2023, 4, 2) },
  { id: 'D1:3', title: '', content: 'Melanie: Here is the painting I did, inspired by the sunsets.', keywords: [], updated_at: at_(2023, 4, 8) },
  { id: 'D1:4', title: '', content: 'Melanie: That painting hangs in the museum now.', keywords: [], updated_at: at_(2023, 4, 9) },
  { id: 'D1:5', title: '', content: 'Melanie: I sold a painting to a neighbor.', keywords: [] },
]
const base = { k: 5, bandKeep: false, expose: true, negation: false, context: false, hop2: false }
const run = (q, extra = {}) => Meow.search(q, docs, { ...base, ...extra })
const ids = (hits) => hits.map((h) => h.id).join(',')
const topOf = (hits) => Math.max(...hits.map((h) => h.score))
const scoreIn = (hits, id) => hits.find((h) => h.id === id)?.score ?? NaN

// 问句本身不含日期时，日期锚必须完全空转（含「有没有时间戳」这一层）。
const plain = 'Which painting did Melanie show inspired by sunsets?'
const plainOn = run(plain)
const plainOff = run(plain, { dateAnchor: false })
check('D1 无日期问句：开/关逐位相同', ids(plainOn) === ids(plainOff) && plainOn.every((h, i) => h.score === plainOff[i].score))
check('D2 无日期问句：没有条目被打上 dateAnchor 标记', plainOn.every((h) => !h.explain || h.explain.dateAnchor === undefined))

// 日精度：`8 May, 2023` 只该抬 5 月 8 日那两条，抬的量 = 0.6 × 加分前的榜首分。
const dayQ = 'Which painting did Melanie show on 8 May, 2023?'
const dayOn = run(dayQ)
const dayOff = run(dayQ, { dateAnchor: false })
const topBefore = topOf(dayOff)
const gainOf = (id) => scoreIn(dayOn, id) - scoreIn(dayOff, id)
const g1 = gainOf('D1:1')
const g3 = gainOf('D1:3')
check('D3 日精度：当天两条都加分', g1 > 0 && g3 > 0, `D1:1 +${g1.toFixed(4)} D1:3 +${g3.toFixed(4)}`)
check('D4 日精度：加的分 = 0.6 × 加分前榜首分', Math.abs(g1 - 0.6 * topBefore) < 1e-9 && Math.abs(g3 - 0.6 * topBefore) < 1e-9, `期望 ${(0.6 * topBefore).toFixed(4)}`)
check('D5 日精度：同月不同日不加分', gainOf('D1:4') === 0 && gainOf('D1:2') === 0, `D1:2 +${gainOf('D1:2')} D1:4 +${gainOf('D1:4')}`)
check('D6 日精度：无时间戳的条目永不加分', gainOf('D1:5') === 0)
check('D7 关掉之后一条都不加分', dayOff.every((h) => h.explain?.dateAnchor === undefined) && g1 > 0)

// 三种写法必须解析成同一个目标（同日同月不同写法不许分叉）。
const alt1 = ids(run('Which painting did Melanie show on May 8, 2023?'))
const alt2 = ids(run('Which painting did Melanie show on May 8th 2023?'))
check('D8 `8 May, 2023` / `May 8, 2023` / `May 8th 2023` 同解', ids(dayOn) === alt1 && ids(dayOn) === alt2)

// 月精度：`May 2023` 抬当月每一条（4 条），量 = 0.3 × 加分前榜首分。
const monQ = 'Which painting did Melanie show in May 2023?'
const monOn = run(monQ)
const monOff = run(monQ, { dateAnchor: false })
const monTop = topOf(monOff)
const monGain = (id) => scoreIn(monOn, id) - scoreIn(monOff, id)
check(
  'D9 月精度：同月任意一天都加分，量 = 0.3 × 加分前榜首分',
  ['D1:1', 'D1:2', 'D1:3', 'D1:4'].every((id) => Math.abs(monGain(id) - 0.3 * monTop) < 1e-9),
  `期望 ${(0.3 * monTop).toFixed(4)} 实得 ${['D1:1', 'D1:2', 'D1:3', 'D1:4'].map((id) => monGain(id).toFixed(4)).join('/')}`,
)
check('D10 月精度：无时间戳的条目不加分', monGain('D1:5') === 0)
check('D11 月精度：问句里没有年份就不认（`in May` 不产生月锚）', run('Which painting did Melanie show in May?').every((h) => h.explain?.dateAnchor === undefined))

// 权重 0 = 纯空转（给人一条「不想用就归零」的路，不用改布尔值）。
const w0 = run(dayQ, { dateAnchorW: 0 })
check('D12 权重 0：逐位等于关掉', ids(w0) === ids(dayOff) && w0.every((h, i) => h.score === dayOff[i].score))

// 幂等：连跑两次同一问句，读数不许漂（先验只读文档，不写回）。
const twice = run(dayQ)
check('D13 幂等：连跑两次逐位相同', ids(twice) === ids(dayOn) && twice.every((h, i) => h.score === dayOn[i].score))

// ── [0.24.1] 中文绝对日期 ────────────────────────────────────────────────
// 守的是什么：`2023年5月8日` 这类问句原先一条都不认（英文月名表里没有它），
// 于是中文库上这一层先验恒等于关掉。中文 LoCoMo 1,531 问里 237 问带日期，
// `--date-anchor=off` 与开着逐位相同就是这么来的。现在要求：
//   · 与英文写法解析成同一个目标（同一天、同一档权重）；
//   · `5月8日` 不带年份时年份未知（`y:null`），只比月日——别的年份同月日照样命中；
//   · `2023年5月` 月精度要年年份，2022 年那条不许被抬；
//   · `5月8`（没有「日 / 号」）不认，避免把「5 月 8 个」这类数字当日期。
// 第六条的日期是 2022-05-08：与夹具里的 2023-05-08 同月同日、不同年，专门用来分「比不比年」。
const docs2 = [...docs, { id: 'D1:6', title: '', content: 'Melanie: A painting from the spring show.', keywords: [], updated_at: at_(2022, 4, 8) }]
// 这一组必须 `k: 6`：六条全在视野里，才看得出「谁抬了、谁没抬」——用 k=5 时 2022 那条被挤出榜，
// 断言只能拿到 NaN，看起来像先验失效（第一版就栽在这）。另外 `explain.dateAnchor` 只在
// `search` 的另一条出口（`vendor/meow-memory/lib/index.js:7288` 那个 outHits 分支）挂上，
// 这里的主路径不挂标记，所以判据一律用「同问句关掉前后的加分差」，不读 explain。
const run2 = (q, extra = {}) => Meow.search(q, docs2, { ...base, k: 6, ...extra })
const gainsOf = (q) => {
  const on = run2(q)
  const off = run2(q, { dateAnchor: false })
  const m = new Map()
  for (const h of on) {
    const o = off.find((x) => x.id === h.id)
    m.set(h.id, (h.score ?? 0) - (o?.score ?? NaN))
  }
  return { gain: m, topBefore: topOf(off) }
}
const raised = ({ gain }) => [...gain.entries()].filter(([, v]) => v > 0).map(([id]) => id).sort().join(',')

const enDay = gainsOf(dayQ)
const cnDay = gainsOf('Which painting did Melanie show on 2023年5月8日?')
check('D14 中文 `2023年5月8日` 与 `8 May, 2023` 同解（抬的条一模一样）', raised(cnDay) === raised(enDay) && raised(cnDay) === 'D1:1,D1:3', `英 ${raised(enDay)} / 中 ${raised(cnDay)}`)
check('D15 中文四种写法同解（`8号` / 全角空格 / `日` / 补零）', ['2023年5月8号', '2023 年 5 月 8 日', '2023年05月08日', '2023年5月8日'].every((q) => raised(gainsOf(`Which painting did Melanie show on ${q}?`)) === 'D1:1,D1:3'))

const cnNoYear = gainsOf('Which painting did Melanie show on 5月8日?')
check('D16 中文只有月日：年份未知时同年同月日照抬，量仍是 0.6 × 加分前榜首分',
  ['D1:1', 'D1:3'].every((id) => Math.abs(cnNoYear.gain.get(id) - 0.6 * cnNoYear.topBefore) < 1e-9),
  `期望 ${(0.6 * cnNoYear.topBefore).toFixed(4)} 实得 ${['D1:1', 'D1:3'].map((id) => cnNoYear.gain.get(id).toFixed(4)).join('/')}`)
check('D17 中文只有月日：不同年份的同一月日也命中（不比年份，只比月日）', cnNoYear.gain.get('D1:6') > 0, `D1:6 +${cnNoYear.gain.get('D1:6').toFixed(4)}`)

const cnMon = gainsOf('Which painting did Melanie show in 2023年5月?')
check('D18 中文月精度：当月四条抬 0.3 × 加分前榜首分，2022 年那条不抬',
  ['D1:1', 'D1:2', 'D1:3', 'D1:4'].every((id) => Math.abs(cnMon.gain.get(id) - 0.3 * cnMon.topBefore) < 1e-9) && cnMon.gain.get('D1:6') === 0,
  `期望 ${(0.3 * cnMon.topBefore).toFixed(4)}；2022 那条 +${cnMon.gain.get('D1:6').toFixed(4)}`)
check('D19 中文没有「日 / 号」不算日期（`5月8` 不产生锚）', raised(gainsOf('Which painting did Melanie show on 5月8?')) === '')

// 英文侧不许被中文规则顺手改掉：年份明确时，2022 年那条依旧不命中。
check('D20 英文侧逐位未变：`8 May, 2023` 不抬 2022 年那条', enDay.gain.get('D1:6') === 0 && raised(enDay) === 'D1:1,D1:3')

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
