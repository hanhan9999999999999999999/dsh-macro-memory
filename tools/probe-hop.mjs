#!/usr/bin/env node
// [0.19.0 · F48] 第二跳发起器（`hopTermsOf` / `hopTwoPrior`）的闸。
//
// 这条先验干的事：拿首跳前 3 条的正文，挑出「问句里没有、但库里稀有」的词（`HOP2_TERMS` 个），
// 拼回问句再搜一遍；**只给两跳都命中的条目**加 `HOP2_W × 第二跳分`，再把首跳榜首钉回 0 位。
// 词源、加成面、钉榜首、回滚、少样本、重复调用这六件事各自都会悄悄坏，所以分开钉：
//   H1 词源：拼出来的词必须来自首跳正文、且不在问句里（问句回声不算词源）
//   H2 共识加成：两跳都命中的条目分数涨、回执集合不变（第二跳独有的条目一律不进榜）
//   H3 榜首钉住：加成之后第一名还是首跳第一名（第二跳只换位、不换谁是第一）
//   H4 阴性对照：`hop2:false` 与 `hop2W:0` 逐位相同（能退回去），且关掉后 h2 的名次严格更差
//   H5 少样本不触发：候选不足 `HOP2_SEED` 条时一分不加（没有足够证据时不猜）
//   H6 连跑不串味：同一条问句连跑两次逐位相同（命中对象会被引擎复用，跨调用不许留记号）
//   H7 出口切回 k：池按 `HOP2_POOL` 放宽，回执长度仍等于调用方要的 k
//
// 语料口径：一律带 `bandKeep: false`。默认出口会按档位裁掉弱档尾巴，而这里要量的是「名次怎么变」，
// 裁过之后 h2 那条本来就落在弱档外（实测 k=20 时它排第 14、默认出口一条都不给），量不出抬升幅度。
import { root as ROOT } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const Meow = await import(pathToFileURL(join(ROOT, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const engine = Meow.default ?? Meow

// 两跳链：h1 是问句直命中的那条（带出稀有词「翠鸟」），h2 是只靠这个词才该被看见的答案。
// 干扰条与问句共享 `北极星代号表`，把 h2 压到尾巴上——没有第二跳它排第 14，有了排第 2。
const CHAIN = [
  { id: 'h1', content: '北极星代号叫翠鸟。' },
  { id: 'h2', content: '北极星代号表在 D 盘备份里，翠鸟项目负责。' },
]
const FILLER = Array.from({ length: 12 }, (_, i) => ({
  id: `f${String(i + 1).padStart(2, '0')}`,
  content: `北极星代号表第 ${i + 1} 版，讲仓库备份收口。`,
}))
const DOCS = [...CHAIN, ...FILLER]
const Q = '北极星代号是什么'
const BASE = { k: 20, bandKeep: false }

const ids = (hits) => hits.map((h) => h.id)
const pack = (hits) => hits.map((h) => `${h.id}@${Number(h.score ?? 0).toFixed(6)}`).join(',')
const rankOf = (hits, id) => hits.findIndex((h) => h.id === id)

const off = engine.search(Q, DOCS, { ...BASE, hop2: false })
const zero = engine.search(Q, DOCS, { ...BASE, hop2W: 0 })
const on = engine.search(Q, DOCS, { ...BASE, hop2: true })
const on2 = engine.search(Q, DOCS, { ...BASE, hop2: true })

// ── H1 词源 ──
{
  const withExplain = engine.search(Q, DOCS, { ...BASE, hop2: true, explain: true })
  const terms = withExplain.find((h) => h.id === 'h1')?.explain?.hop2Terms ?? null
  ok('H1 词源：拼出来的词全部来自首跳正文、且不在问句里（问句回声不算词源）',
    Array.isArray(terms) && terms.length > 0 && terms.every((t) => CHAIN[0].content.includes(t) && !Q.includes(t)),
    Array.isArray(terms) ? `拼词 ${terms.join(',')}` : '回执没带词源（explain.hop2Terms 缺省）')
}

// ── H2 共识加成 + 集合不变 ──
{
  const sameSet = [...ids(off)].sort().join(',') === [...ids(on)].sort().join(',')
  const got = on.find((h) => h.id === 'h1')?.score
  const was = off.find((h) => h.id === 'h1')?.score
  ok('H2 共识加成：两跳都命中的条目分数涨、回执集合不变（第二跳独有的条目一律不进榜）',
    sameSet && Number(got ?? 0) > Number(was ?? 0),
    `集合${sameSet ? '一致' : '变了'}；h1 ${Number(was ?? 0).toFixed(4)}→${Number(got ?? 0).toFixed(4)}`)
}

// ── H3 榜首钉住 ──
ok('H3 榜首钉住：加成之后第一名仍是首跳第一名（第二跳只换位、不换谁是第一）',
  ids(on)[0] === ids(off)[0],
  `off#1=${ids(off)[0] ?? '(空)'} on#1=${ids(on)[0] ?? '(空)'}`)

// ── H4 阴性对照 + 目标条目确实被抬 ──
{
  const rOff = rankOf(off, 'h2')
  const rOn = rankOf(on, 'h2')
  ok('H4 阴性对照：`hop2:false` 与 `hop2W:0` 逐位相同（能退回去）',
    pack(off) === pack(zero),
    pack(off) === pack(zero) ? '两档逐位一致' : '两档分数/顺序有差')
  ok('H4b 目标条目确实被第二跳抬上来：h2 在 on 档的名次严格好于 off 档',
    rOn >= 0 && rOff >= 0 && rOn < rOff,
    `h2 名次 off=${rOff + 1} → on=${rOn + 1}`)
}

// ── H5 少样本不触发 ──
{
  const tiny = [CHAIN[0], { id: 'x1', content: '另一件事：文档写完了。' }]
  const a = engine.search(Q, tiny, { k: 5, bandKeep: false, hop2: true })
  const b = engine.search(Q, tiny, { k: 5, bandKeep: false, hop2: false })
  ok('H5 少样本不触发：候选不足 3 条时一分不加（没有足够证据时不猜）',
    pack(a) === pack(b),
    pack(a) === pack(b) ? '两档逐位一致' : '两档有差')
}

// ── H6 连跑不串味 ──
ok('H6 连跑不串味：同一条问句连跑两次逐位相同（命中对象复用也不留记号）',
  pack(on) === pack(on2),
  pack(on) === pack(on2) ? '两次一致' : '两次有差')

// ── H7 出口切回 k ──
{
  const small = engine.search(Q, DOCS, { k: 5, bandKeep: false, hop2: true })
  ok('H7 出口切回 k：池按 20 放宽，回执长度仍等于调用方要的 5',
    small.length === 5,
    `k=5 回执 ${small.length} 条`)
}

console.log(fail === 0 ? `\nALL PASS  probe-hop：${pass}/${pass}` : `\nFAIL ${fail} / PASS ${pass}`)
process.exit(fail === 0 ? 0 : 1)
