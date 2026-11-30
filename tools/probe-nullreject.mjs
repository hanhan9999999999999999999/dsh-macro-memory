#!/usr/bin/env node
// [R0 · 2026-11-29] 阴性对照：证明 hit@k 这把尺子**不是恒真**的。
//
// 为什么要它：一个读数若对「任意金标」都给高分，它就什么都没量到——而这件事从正读数里看不出来。
// 三份真实风险都出在这里：①`rankOf` 把不存在的 id 判成命中（越界 / 类型错）；
// ②k 大于组内文档数时，任何 gold 都必然在池里；③题太容易，正常与错配读数都贴天花板。
//
// 判据（任一条红 = 尺子不可信，后面所有读数作废）：
//   N1 不存在的 id（`__nope__`）必须一条都命中不了 —— 测实现，不测统计
//   N2 正常读数有地板（hit@1 ≥ 0.80）—— 否则 N3 的「掉一半」是假阴性
//   N3 同组 gold 循环右移一位后 hit@1 掉到正常的一半以下 —— 测「金标是特异性的」
//   N4 错配后的 hit@1 不得高于正常（单调性，防「错配反而更好」这种荒谬）
//
// 用法：node tools/probe-nullreject.mjs
// 纯本地、不花 key、毫秒级；语料是本仓 `bench/zh-local.json`（72 题真实中文题）。
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root as ROOT } from './_root.mjs'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`)
  }
}

const K = 5
const data = JSON.parse(readFileSync(join(ROOT, 'bench', 'zh-local.json'), 'utf8'))
const Meow = await import(pathToFileURL(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const engine = Meow.default ?? Meow
const NOW = data.dataset?.now ? Date.parse(data.dataset.now) : NaN
const SEARCH = { ...(Number.isFinite(NOW) ? { now: NOW } : {}) }

const rankOf = (hits, id) => {
  for (let i = 0; i < hits.length; i += 1) if (hits[i].id === id) return i
  return -1
}

// 一次跑完所有计分题（多跳题 `need` 不参与：它没有单一 gold，混进来会污染「错配」的定义）
const run = (goldPicker) => {
  let n = 0
  let hit1 = 0
  let hitK = 0
  for (const g of data.groups ?? []) {
    const docs = [...g.docs, ...(data.noise ?? [])]
    const golds = (g.qs ?? []).filter((q) => !Array.isArray(q.need))
    for (let i = 0; i < golds.length; i += 1) {
      const q = golds[i]
      const hits = engine.search(String(q.q), docs, { k: K, ...SEARCH })
      const gold = goldPicker(q, golds, i) ?? q.gold ?? []
      let best = -1
      for (const gid of gold) {
        const r = rankOf(hits, gid)
        if (r >= 0 && (best < 0 || r < best)) best = r
      }
      n += 1
      if (best === 0) hit1 += 1
      if (best >= 0 && best < K) hitK += 1
    }
  }
  return { n, hit1: n ? hit1 / n : 0, hitK: n ? hitK / n : 0 }
}

const normal = run(() => null)
// N1：把 gold 换成一定不存在的 id（实现正确性）
const ghost = run(() => ['__nope__'])
// N3：同组内 gold 循环右移一位（组内只有 1 题时退回原 gold，无法错配）
const shift = run((q, golds, i) => (golds.length > 1 ? (golds[(i + 1) % golds.length].gold ?? []) : (q.gold ?? [])))

const pct = (x) => `${(x * 100).toFixed(1)}%`
console.log(
  `读数：正常 hit@1 ${pct(normal.hit1)} / hit@${K} ${pct(normal.hitK)}（n=${normal.n}）· ` +
    `错配 hit@1 ${pct(shift.hit1)} / hit@${K} ${pct(shift.hitK)} · 幽灵 id hit@1 ${pct(ghost.hit1)} / hit@${K} ${pct(ghost.hitK)}`,
)

ok('N1 不存在的 id 一条都命中不了（尺子不会把幽灵判成命中）', ghost.hitK === 0, `hit@${K} ${pct(ghost.hitK)}`)
ok('N2 正常读数有地板：hit@1 ≥ 0.80（否则错配对照是假阴性）', normal.hit1 >= 0.8, `hit@1 ${pct(normal.hit1)}`)
ok(
  `N3 同组错配后 hit@1 掉到正常的一半以下（金标是特异性的）`,
  normal.hit1 > 0 && shift.hit1 <= normal.hit1 / 2,
  `${pct(normal.hit1)} → ${pct(shift.hit1)}（阈值 ≤ ${pct(normal.hit1 / 2)}）`,
)
ok('N4 错配读数不得高于正常（单调性）', shift.hit1 <= normal.hit1, `${pct(shift.hit1)} vs ${pct(normal.hit1)}`)

console.log(`\n${fail === 0 ? '全部通过' : `${fail} 条失败`}：${pass} 条 PASS / ${fail} 条 FAIL`)
process.exit(fail === 0 ? 0 : 1)
