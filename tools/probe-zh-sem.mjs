#!/usr/bin/env node
// bench/zh-sem.json 的闸：语义能力尺的「硬度」与结构。
//
// 为什么另开一把尺子而不是往 zh-local 里加题：zh-local 是**回归尺**——72 题全绿、每组 hit@5 全中，
// 它挡的是「改坏了」。它已经没有分辨力：读数一直是 1.0000，量不出「换个说法还能不能找到」。
// 这里放的是**能力尺**：题面故意绕开金标的字，词法必然错；只钉词法上界（越改越软就红），
// 稠密读数不进来钉——稠密要模型，check-all 不能假设每台机器都装着。
import { root as ROOT } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const read = (p) => readFileSync(join(ROOT, p), 'utf8')
const data = JSON.parse(read('bench/zh-sem.json'))
const Meow = await import(pathToFileURL(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const engine = Meow.default ?? Meow
// 与 bench-local 同口径：数据集钉了 `now` 就跟着用（相对时间先验按它算窗口）。
const NOW = data.dataset?.now ? Date.parse(data.dataset.now) : NaN
const SEARCH = { ...(Number.isFinite(NOW) ? { now: NOW } : {}) }

const groups = data.groups ?? []
const noise = data.noise ?? []
const K = 5
const nQ = groups.reduce((a, g) => a + (g.qs ?? []).length, 0)

// ── S1 ──
ok('S1 数据集头与规模：name=zh-sem、version≥1、note 交代用途、3 组 16 题、noise ≥ 20、known 空',
  data.dataset?.name === 'zh-sem' &&
  Number(data.dataset?.version) >= 1 &&
  String(data.dataset?.note ?? '').length > 40 &&
  groups.length === 3 && nQ === 16 && noise.length >= 20 && (data.known ?? []).length === 0,
  `${groups.length} 组 / ${nQ} 题 / noise ${noise.length}`)

// ── S2 ──
const all = new Map()
const dup = []
for (const d of [...noise, ...groups.flatMap((g) => g.docs ?? [])]) {
  if (all.has(d.id)) dup.push(d.id)
  all.set(d.id, d)
}
const unreachable = []
for (const g of groups) {
  const pool = new Set([...(g.docs ?? []).map((d) => d.id), ...noise.map((d) => d.id)])
  for (const q of g.qs ?? []) for (const gold of q.gold ?? []) if (!pool.has(gold)) unreachable.push(`${g.id}:${gold}`)
}
ok('S2 id 全局唯一、每个 gold 在自己组（含 noise）里可达、每组都写了 note',
  dup.length === 0 && unreachable.length === 0 && groups.every((g) => String(g.note ?? '').length >= 8),
  `文档 ${all.size} 条；重复 ${dup.join(',') || '0'}；够不着 ${unreachable.join(',') || '0'}`)

// ── S3 ──
// 词法上界：这些题的设计目标就是词法答不上。上界钉的是「别把题改软」——
// 有人为了让读数好看往问句里补了金标的词，这条就会红（实测 0.5000 / 0.6250）。
const rows = []
for (const g of groups) {
  const docs = [...(g.docs ?? []), ...noise]
  for (const q of g.qs ?? []) {
    const hits = engine.search(String(q.q), docs, { k: K, ...SEARCH })
    const rank = (q.gold ?? []).map((id) => hits.findIndex((h) => h.id === id)).filter((r) => r >= 0)
    rows.push({ g: g.id, q: q.q, rank: rank.length === 0 ? null : Math.min(...rank) + 1 })
  }
}
const hit1 = rows.filter((r) => r.rank === 1).length / rows.length
const hitK = rows.filter((r) => r.rank !== null && r.rank <= K).length / rows.length
ok('S3 词法上界（题够硬）：核心 hit@1 ≤ 0.60、hit@5 ≤ 0.70',
  hit1 <= 0.6 && hitK <= 0.7,
  `实测 hit@1 ${hit1.toFixed(4)} / hit@${K} ${hitK.toFixed(4)}`)

// ── S4 ──
// 分组硬度：不许靠一组撑起全部难度——至少两组各自有 ≥2 题金标不是第一名。
const perGroup = groups.map((g) => {
  const own = rows.filter((r) => r.g === g.id)
  return { id: g.id, miss: own.filter((r) => r.rank !== 1).length, n: own.length }
})
ok('S4 分组硬度：至少两组各自 ≥2 题词法拿不到第一名（不许一组撑全场）',
  perGroup.filter((g) => g.miss >= 2).length >= 2,
  perGroup.map((g) => `${g.id} ${g.miss}/${g.n}`).join(' · '))

// ── S5 ──
// 文档在位：一条尺子如果没有跑法与读数，下一个人只会以为它是个数据文件。
const benchReadme = read('bench/README.md')
const claims = read('docs/EVAL-CLAIMS.md')
const changelog = read('docs/CHANGELOG.md')
ok('S5 文档在位：bench/README.md 写了 zh-sem 的跑法与读数、EVAL-CLAIMS 与 CHANGELOG 都提到它',
  /zh-sem/.test(benchReadme) && /bench-local\.mjs --data=bench[\/\\]zh-sem\.json/.test(benchReadme) &&
  /zh-sem/.test(claims) && /zh-sem/.test(changelog))

// ── S6 ──
ok('S6 check-all 挂上了 probe-zh-sem 这一步', /tools\/probe-zh-sem\.mjs/.test(read('tools/check-all.mjs')))

console.log(fail === 0 ? `\nALL PASS  probe-zh-sem：${pass}/${pass}` : `\nFAIL ${fail} / PASS ${pass}`)
process.exit(fail === 0 ? 0 : 1)
