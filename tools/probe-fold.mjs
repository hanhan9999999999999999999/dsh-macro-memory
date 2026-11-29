#!/usr/bin/env node
// [0.19.0 · F49] 配对检验尺子（`tools/bench-fold.mjs`）的闸。
//
// 为什么需要一支探针：这把尺子是用来**否决**改动的，它自己判错一次，代价比引擎改错还大——
// 会拦掉真提升，或者放过噪声（我这一轮就差点被「hit@10 +0.07pp」说服）。
// 所以每个判据都要有「只该弄红一条」的现场，而且精确 p 值要对得上手算。
//
//   M1 精确值：McNemar 双尾 p 的解析值（0/7 不一致 = 0.015625；3/3 = 1；0/0 = 1）
//   M2 折切分：`fold = s % folds`，10 段对话 × 30 题必须落成每折 60 题（切错了「折间同号」就是假的）
//   S1 同一份行 → 没有不一致 → 不采纳（「没变化」不许被当成赢）
//   S2 全局一致前进 1 名 → 采纳（真提升必须能过）
//   S3 只有 3/5 折改善 → 拒收（折间不同号 = 噪声）
//   S4 主指标涨但 hit@20 全灭 → 拒收（护栏一票否决）
//   S5 一致退化 → 拒收
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root as ROOT } from './_root.mjs'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const mod = await import(pathToFileURL(join(ROOT, 'tools', 'bench-fold.mjs')).href)
const { compareRows, binomTwoSided } = mod

// ── M1 精确 p 值 ──
{
  const a = binomTwoSided(0, 7)
  const b = binomTwoSided(3, 3)
  const c = binomTwoSided(0, 0)
  ok('M1 McNemar 双尾 p 的解析值：0/7 → 0.015625、3/3 → 1、0/0 → 1',
    Math.abs(a - 0.015625) < 1e-12 && b === 1 && c === 1,
    `拿到 ${a} / ${b} / ${c}`)
}

const mk = (s, q, rank) => ({ s, q, c: 1, rank, gold: [`g${s}-${q}`], ids: Array.from({ length: 20 }, (_, i) => (i === rank ? `g${s}-${q}` : `x${s}-${q}-${i}`)) })
const base = []
for (let s = 0; s < 10; s += 1) for (let q = 0; q < 30; q += 1) base.push(mk(s, q, q % 20))

// ── M2 折切分 ──
{
  const r = compareRows(base, base)
  const ns = r.folds.map((f) => f.n)
  ok('M2 折切分：10 段对话 × 30 题 → 5 折各 60 题（切错了「折间同号」就是假的）',
    ns.length === 5 && ns.every((x) => x === 60),
    `各折 n = ${ns.join(',')}`)
}

// ── S1 同一份行 ──
{
  const r = compareRows(base, base)
  ok('S1 同一份行 → 没有不一致、不采纳（「没变化」不许被当成赢）',
    r.adopt === false && r.metrics.hit5.wins === 0 && r.metrics.hit5.losses === 0,
    `adopt=${r.adopt} 赢${r.metrics.hit5.wins}/输${r.metrics.hit5.losses}`)
}

// ── S2 全局一致前进 1 名 ──
{
  const better = base.map((r) => (r.rank > 0 ? mk(r.s, r.q, r.rank - 1) : r))
  const r = compareRows(base, better)
  ok('S2 全局一致前进 1 名 → 采纳（真提升必须能过）', r.adopt === true, `hit5 Δ${r.metrics.hit5.delta} p=${r.metrics.hit5.p}`)
}

// ── S3 只有 3 折改善 ── 注意 s<3 才是「折 0/1/2」，s<6 会覆盖全部 5 折（这条构造本身踩过坑）
{
  const partial = base.map((r) => (r.s < 3 ? mk(r.s, r.q, Math.max(0, r.rank - 3)) : r))
  const r = compareRows(base, partial)
  ok('S3 只有 3/5 折改善 → 拒收（折间不同号 = 噪声）', r.adopt === false, `折间 ${r.folds.map((f) => f.delta).join(',')}`)
}

// ── S4 主指标涨但 hit@20 全灭 ──
{
  const hurtK = base.map((r) => (r.rank < 3 ? r : { ...r, rank: -1, ids: [] }))
  const r = compareRows(base, hurtK)
  ok('S4 主指标涨但 hit@20 全灭 → 拒收（护栏一票否决）',
    r.adopt === false && r.checks.find((c) => c.id.startsWith('②')).ok === false,
    `guard ${r.checks.find((c) => c.id.startsWith('②')).detail}`)
}

// ── S5 一致退化 ──
{
  const worse = base.map((r) => (r.rank < 8 ? mk(r.s, r.q, r.rank + 12) : r))
  const r = compareRows(base, worse)
  ok('S5 一致退化 → 拒收', r.adopt === false, `hit5 Δ${r.metrics.hit5.delta}`)
}

console.log(fail === 0 ? `\nALL PASS  probe-fold：${pass}/${pass}` : `\nFAIL ${fail} 条`)
process.exit(fail === 0 ? 0 : 1)
