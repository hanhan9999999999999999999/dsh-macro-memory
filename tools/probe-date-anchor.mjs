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

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
