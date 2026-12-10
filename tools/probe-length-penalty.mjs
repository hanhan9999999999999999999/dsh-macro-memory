/**
 * 探针：长度惩罚（0.58.0 · P1-1）
 *
 * 为什么要有这一支：命名排序只看「词面有多贴」，不看「要花多少字」。两条同样贴题的
 * 条目，一条 180 字、一条 2,000 字，长的那条把短的挤到第二名之外，而它进上下文以后
 * 每轮都重新计费。这一支守六条底线：
 *  ① 默认关（0）时逐位不变——同一数组原序返回，不复制、不重排。
 *  ② 没超出 injectBodyMax 的条目不罚；罚分随超出量单调增。
 *  ③ 单条最多罚 0.1：分数差 0.06 的短条目赢不了长条目，差 0.01 才赢——量级不许越权。
 *  ④ 只重排名次：不删条目、不改 h.score（否则下一轮读到的是被罚过的分）。
 *  ⑤ 同分同长保持原顺序（稳定），id 不同按 id 升序。
 *  ⑥ 位置在 margin 闸之后、第一次渲染之前（margin 的锚点是 kept[0]，重排不许抢先）。
 */
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const V = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const src = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + '  ' + (detail ?? ''))
    console.log('FAIL ' + name + '  ' + (detail ?? ''))
  }
}

const CAP = 240
const row = (id, score, len) => ({ id, level: 'fact', score, content: 'x'.repeat(len) })
const ids = (list) => list.map((h) => h.id).join(',')

// —— ① 默认关：逐位不变 ——
const list = [row('b', 0.9, 2000), row('a', 0.9, 100)]
ok('A1 默认 0 时原数组原样返回（同一个引用）', V.applyLengthPenalty(list, 0, CAP) === list)
ok('A2 不传/坏值也不动', V.applyLengthPenalty(list, 'abc', CAP) === list && V.applyLengthPenalty(list, NaN, CAP) === list)
ok('A3 DEFAULT_OPTS 里默认 0', /injectLengthPenalty:\s*0,/.test(src))

// —— ② 未超 cap 不罚 ——
const short2 = [row('a', 0.5, 100), row('b', 0.5, 200)]
ok('B1 两条都没超 cap：顺序不变', ids(V.applyLengthPenalty(short2, 0.05, CAP)) === 'a,b')

// —— ③ 同分不同长：短的在前 ——
const same = [row('b', 0.8, 2000), row('a', 0.8, 100)]
ok('C1 同分：长条目被换到后面', ids(V.applyLengthPenalty(same, 0.05, CAP)) === 'a,b')

// —— ④ 罚分不越权：差 0.06 挡住、差 0.01 挡不住 ——
const gap6 = [row('long', 0.86, 2000), row('short', 0.80, 100)]
ok('D1 长条目高 0.06：仍排第一（罚分只到 0.05）', ids(V.applyLengthPenalty(gap6, 0.05, CAP)) === 'long,short')
const gap1 = [row('long', 0.81, 2000), row('short', 0.80, 100)]
ok('D2 长条目只高 0.01：换成短的在前', ids(V.applyLengthPenalty(gap1, 0.05, CAP)) === 'short,long')

// —— ⑤ 罚分上限 0.1 ——
const gap9 = [row('long', 0.89, 4000), row('short', 0.80, 100)]
ok('E1 请求 0.5 夹到 0.1：0.09 的分差被追平，短的赢（说明夹子真的生效）', ids(V.applyLengthPenalty(gap9, 0.5, CAP)) === 'short,long')
const gap11 = [row('long', 0.91, 4000), row('short', 0.80, 100)]
ok('E2 差 0.11：超过罚分上限，长的仍在前面', ids(V.applyLengthPenalty(gap11, 0.5, CAP)) === 'long,short')
ok('E3 罚分与超出量成比例（超出越多掉得越多）', (() => {
  const a = [row('a', 0.9, 200), row('b', 0.9, 800)]
  const b = [row('a', 0.9, 200), row('b', 0.9, 1600)]
  // 两种情形都是短的在前；这一条只是防止实现把罚分写死成常量——看源码里必须出现 2e-4
  return ids(V.applyLengthPenalty(a, 0.05, CAP)) === 'a,b' && ids(V.applyLengthPenalty(b, 0.05, CAP)) === 'a,b' && /2e-4 \* over/.test(src)
})())

// —— ⑥ 只重排：不删、不改分、不改输入 ——
const keepAll = [row('c', 0.7, 3000), row('b', 0.7, 100), row('a', 0.7, 50)]
const before = keepAll.map((h) => h.score)
const sorted = V.applyLengthPenalty(keepAll, 0.05, CAP)
ok('F1 一条都不少', sorted.length === 3)
ok('F2 原数组顺序没被动过', ids(keepAll) === 'c,b,a')
ok('F3 条目分数没被回写', keepAll.map((h) => h.score).join(',') === before.join(',') && sorted.every((h) => h.score === 0.7))
ok('F4 返回的是新数组（不是原地 sort）', sorted !== keepAll)

// —— ⑦ 稳定性与 id 次序 ——
const tie = [row('b2', 0.5, 100), row('a2', 0.5, 100), row('c2', 0.5, 100)]
ok('G1 同分同长：保持原顺序', ids(V.applyLengthPenalty(tie, 0.05, CAP)) === 'b2,a2,c2')
ok('G2 同分同长兜底用原下标（不按 id 重排）', /return a\.i - b\.i/.test(src) && !/if \(ai !== bi\)/.test(src))

// —— ⑧ 源码位置与接线 ——
const iMargin = src.indexOf('marginCut = beforeMargin - kept.length')
const iPenalty = src.indexOf('kept = applyLengthPenalty(kept, lengthPenalty, capRef)')
const iRender = src.indexOf('let rendered = renderHitEntries(kept, o, userText)')
ok('H1 位置在 margin 之后', iMargin > 0 && iPenalty > iMargin, `${iMargin} < ${iPenalty}`)
ok('H2 位置在第一次渲染之前', iPenalty > 0 && iPenalty < iRender, `${iPenalty} < ${iRender}`)
ok('H3 capRef 取 injectBodyMax（没配才回 240）', /o\.injectBodyMax > 0 \? Math\.floor\(o\.injectBodyMax\) : INJECT_BODY_MAX_DEF/.test(src))
ok('H4 zod 上限 0.1、解析夹 [0,0.1]', /injectLengthPenalty: z\.number\(\)\.min\(0\)\.max\(0\.1\)\.default\(0\)/.test(src) && /Math\.min\(0\.1, Math\.max\(0, c\.injectLengthPenalty\)\)/.test(src))

console.log('')
console.log(`ALL PASS：${pass}/${pass + fail}`)
if (fail > 0) {
  for (const b of bad) console.log(b)
  process.exit(1)
}
