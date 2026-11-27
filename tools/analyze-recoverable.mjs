// 从 381 道恒失败题里分出「可救」与「救不回来」两批，导出成可作回归基线的 JSON。
//
// 为什么要分：PLAN §9 V3 记的「可救 129 题」用的是「gold 那一行里至少出现一个问句实词」这条口径。
// 实测那条口径太松——它把「问句里有 the、那行里也有 the」算成可救，127/381 道全过。
// 换一条能分清性质的尺子：问句里「稀有词」（全库文档频率不超过中位数）被 gold 行覆盖的比例。
// 实测分布是两极的：178 道覆盖率 = 1，203 道覆盖率 = 0，中间几乎没有。
// 两极意味着这批题本来就分两类，混在一起报一个「未命中 381」无法指导后续工作。
//
// 用法：node tools/analyze-recoverable.mjs
//   可选 --data= --hard= --out=（默认读 _bench/locomo 下的两个文件）
// 纯 Node，无依赖，只读输入、只写一个结果文件。

import { readFileSync, writeFileSync } from 'node:fs'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const argv = process.argv.slice(2)
const argOf = (name, dflt) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}

const benchDir = argOf('bench', 'D:/document/DSH Memory Macro-Regulation System/_bench/locomo')
const dataPath = resolve(argOf('data', `${benchDir}/locomo10.json`))
const hardPath = resolve(argOf('hard', `${benchDir}/hard-cases.json`))
const outPath = resolve(argOf('out', `${benchDir}/recoverable.json`))

const dataset = JSON.parse(readFileSync(dataPath, 'utf8'))
const hard = JSON.parse(readFileSync(hardPath, 'utf8'))

// 切词与 stop 表跟 bench-locomo.mjs 必须同源，否则「可救」与「引擎该救回来」不是一把尺子。
const STOP = new Set(('a an the and or but if then than that this these those is are was were be been being ' +
  'do does did doing have has had having i you he she it we they me him her us them my your his its our their ' +
  'of in on at to for with from by about as into over after before between during through up down out off ' +
  'again further once here there when where why how all any both each few more most other some such no nor ' +
  'not only own same so too very can will just should now what which who whom whose').split(/\s+/))
const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w))

// 全库文档频率：一个词出现在多少轮里。用来判「这个词稀有吗」——稀有词才承载问题。
const idx = new Map()
const df = new Map()
for (const sample of dataset) {
  const map = new Map()
  for (const [k, v] of Object.entries(sample.conversation || {})) {
    if (!/^session_\d+$/.test(k) || !Array.isArray(v)) continue
    for (const turn of v) {
      if (!turn || !turn.dia_id) continue
      map.set(turn.dia_id, String(turn.text || ''))
      for (const w of new Set(words(turn.text))) df.set(w, (df.get(w) || 0) + 1)
    }
  }
  idx.set(sample.sample_id, map)
}
const dfs = [...df.values()].sort((a, b) => a - b)
const MEDIAN_DF = dfs[Math.floor(dfs.length / 2)]

const rows = []
for (const c of hard.cases) {
  const map = idx.get(c.sample)
  const qWords = [...new Set(words(c.question))]
  const goldText = (c.gold || []).map((g) => (map ? map.get(g) || '' : ''))
  const goldSet = new Set(words(goldText.join(' ')))
  if (!qWords.length || !goldText.every((t) => t !== '')) continue

  // 只看稀有词：常见词（the / went / very）出现在哪一行都不说明问题。
  const rareQ = qWords.filter((w) => (df.get(w) || 0) <= MEDIAN_DF)
  const rareHit = rareQ.filter((w) => goldSet.has(w))
  const coverage = rareQ.length ? rareHit.length / rareQ.length : 1

  rows.push({
    sample: c.sample,
    category: c.category,
    question: c.question,
    gold: c.gold,
    goldText,
    rareQ,
    rareHit,
    coverage: Number(coverage.toFixed(4)),
  })
}

// 三档：全盖上 / 一半以上 / 一半以下。中间那档才是「改排序可能有戏」的灰度区。
const full = rows.filter((r) => r.coverage >= 1)
const half = rows.filter((r) => r.coverage >= 0.5 && r.coverage < 1)
const none = rows.filter((r) => r.coverage < 0.5)

const byCat = (list) => {
  const m = {}
  for (const r of list) m[r.category] = (m[r.category] || 0) + 1
  return m
}

const out = {
  generatedBy: 'tools/analyze-recoverable.mjs',
  note: '从 hard-cases.json 的恒失败题里分出可救 / 救不回。判据是「问句稀有词被 gold 行覆盖的比例」，' +
    '不再用旧口径「至少一个实词」——那条口径 127/381 全过，分不出性质。',
  dataset: { path: dataPath, sha256_12: hard.dataset?.sha256_12, params: hard.params },
  medianDf: MEDIAN_DF,
  total: rows.length,
  summary: {
    fullCoverage: { n: full.length, byCategory: byCat(full) },
    partial: { n: half.length, byCategory: byCat(half) },
    noCoverage: { n: none.length, byCategory: byCat(none) },
  },
  fullCoverage: full.sort((a, b) => a.question.localeCompare(b.question)),
  partial: half.sort((a, b) => b.coverage - a.coverage),
  noCoverage: none.sort((a, b) => a.question.localeCompare(b.question)),
}
writeFileSync(outPath, JSON.stringify(out, null, 2) + '\n', 'utf8')

const pct = (n) => `${((n / rows.length) * 100).toFixed(1)}%`
console.log(`恒失败题 ${rows.length} 道（中位文档频率 = ${MEDIAN_DF}）`)
console.log(`  全覆盖（问句稀有词全在 gold 行里）：${full.length} 道（${pct(full.length)}）  分类：${JSON.stringify(byCat(full))}`)
console.log(`  部分覆盖（一半以上）：            ${half.length} 道（${pct(half.length)}）  分类：${JSON.stringify(byCat(half))}`)
console.log(`  无覆盖（答案词根本不在那行）：    ${none.length} 道（${pct(none.length)}）  分类：${JSON.stringify(byCat(none))}`)
console.log(`→ ${outPath}`)
