/**
 * analyze-miss.mjs —— miss 题四维分桶（R0 第二件）。
 *
 * 为什么单独一支：`bench-locomo` 只报「hit@20 0.8713」，把 197 道没命中的题当成一个整体，
 * 于是「改排序」和「改召回」两类完全不同的病因被混在一起。这一支只吃 `--rows` 的逐题行，
 * 不动引擎、不重跑检索，把没命中的题按四个方向拆开：
 *
 *   ① 分类别（cat1 multi-hop / cat2 temporal / cat3 open-domain / cat4 single-hop）
 *   ② 金标条数（1 条 = 单跳 / 2 条 = 双跳 / 3+ 条 = 多跳，越多越吃块粒度）
 *   ③ 首命中位置（#1 / 2-5 / 6-19 / 未中）——前两桶是排序可救，第三桶是深度不够
 *   ④ 可救性：**必须给第二份深池行**（`--pool-rows=`，如 `--k=20 --depth=300` 跑出来的）才有信息量。
 *      只给一份 k=20 的行时，「gold 在不在返回里」恒等于「命不命中」——返回就 20 条，
 *      这个维度会假报 100% 召回问题。有了深池，「k=20 漏、深池 20..N 名」就是可救（排序/深度），
 *      「深池也没有」才是真召回缺口（改块粒度/改写）。
 *
 * 用法：
 *   node tools/analyze-miss.mjs --rows=_bench/rows-r0-baseline.json --pool-rows=_bench/rows-depth300-off.json
 *   node tools/analyze-miss.mjs --rows=... --k=20 --json --out=_bench/miss-r0.json
 *
 * 口径：`rank` 是 gold 里最优名次（0 起），`-1` = 一条都没召回。
 * 只读输入；`--out` 才写一个结果文件。
 */
import { readFileSync, writeFileSync } from 'node:fs'

const argv = process.argv.slice(2)
const flag = (name, dflt) => {
  const hit = argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return dflt
  const eq = hit.indexOf('=')
  return eq < 0 ? true : hit.slice(eq + 1)
}

const ROWS = String(flag('rows', ''))
if (!ROWS) {
  console.error('需要逐题行：node tools/analyze-miss.mjs --rows=_bench/rows-r0-baseline.json')
  console.error('  生成：node tools/bench-locomo.mjs --data=_bench/locomo/locomo10.json --rerank=off --rows=rows.json')
  process.exit(2)
}
const POOL_ROWS = String(flag('pool-rows', ''))
const K = Number(flag('k', 20))
const JSON_OUT = flag('json', false) === true
const OUT = flag('out', '')

const CAT_NAME = { 1: 'multi-hop', 2: 'temporal', 3: 'open-domain', 4: 'single-hop', 5: 'adversarial' }
const catLabel = (c) => {
  const n = Number(c)
  return CAT_NAME[n] ? `cat${n}·${CAT_NAME[n]}` : `cat${c}`
}

const data = JSON.parse(readFileSync(ROWS, 'utf8'))
const rows = data.rows ?? []
if (!rows.length) {
  console.error(`${ROWS} 里没有 rows`)
  process.exit(2)
}

// 深池行：key = 对话序号 + 问句原文（同一份数据集下唯一）
let poolRankOf = null
let poolLen = 0
if (POOL_ROWS) {
  const pool = JSON.parse(readFileSync(POOL_ROWS, 'utf8'))
  const prow = pool.rows ?? []
  poolRankOf = new Map(prow.map((r) => [`${r.s}\u0000${r.q}`, Number(r.rank)]))
  poolLen = prow.length ? Math.max(...prow.map((r) => (Array.isArray(r.ids) ? r.ids.length : 0))) : 0
}

const bump = (m, key, n = 1) => m.set(key, (m.get(key) ?? 0) + n)
const hitAt = (rank, k) => rank >= 0 && rank < k

const dims = { category: new Map(), goldCount: new Map(), firstRank: new Map(), recoverable: new Map() }
const cross = { cat: new Map(), gold: new Map() }
let n = 0
let miss1 = 0
let miss5 = 0
let missK = 0
let rankNone = 0

for (const r of rows) {
  const rank = Number(r.rank)
  const gold = Array.isArray(r.gold) ? r.gold : []
  n += 1
  if (!hitAt(rank, 1)) miss1 += 1
  if (!hitAt(rank, 5)) miss5 += 1
  if (!hitAt(rank, K)) missK += 1
  if (rank < 0) rankNone += 1

  bump(dims.category, catLabel(r.c))
  const gh = gold.length === 1 ? 'h1' : gold.length === 2 ? 'h2' : 'h3+'
  bump(dims.goldCount, gh)
  const fp = rank === 0 ? '#1' : rank > 0 && rank < 5 ? '2-5' : rank >= 5 && rank < K ? `6-${K - 1}` : `miss@${K}`
  bump(dims.firstRank, fp)

  // ④ 可救性：只统计 k=20 漏掉的题
  if (!hitAt(rank, K)) {
    if (!poolRankOf) {
      bump(dims.recoverable, '未给深池·无法判定')
      continue
    }
    const pr = poolRankOf.get(`${r.s}\u0000${r.q}`)
    // 三类：深池里排在 k..N（可救）/ 深池里就在前 k（同一份行自相矛盾）/ 深池也没有（真死）
    const tag =
      pr === undefined
        ? '深池缺这题·无法判定'
        : pr >= 0 && pr < K
          ? '深池前k内·口径矛盾'
          : pr >= K
            ? `可救·深池排 ${K}-${pr}名`
            : '真死·深池也无'
    const kind = tag.startsWith('可救') ? 'deep' : tag.startsWith('真死') ? 'void' : 'unknown'
    bump(dims.recoverable, kind === 'deep' ? '可救（深池内，排序/深度问题）' : kind === 'void' ? '真死（深池也无，召回缺口）' : tag)
    bump(cross.cat, `${catLabel(r.c)}|${kind}`)
    bump(cross.gold, `${gh}|${kind}`)
  }
}

const pct = (a, b) => (b > 0 ? `${((a / b) * 100).toFixed(1)}%` : '—')
const dump = (m, denom) =>
  [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}=${v}(${pct(v, denom)})`).join('  ')

const result = {
  tool: 'analyze-miss',
  rows: ROWS,
  poolRows: POOL_ROWS || null,
  poolLen,
  datasetSha: data.datasetSha,
  k: K,
  n,
  hit: { at1: n - miss1, at5: n - miss5, atK: n - missK, noneRecalled: n - rankNone },
  miss: { at1: miss1, at5: miss5, atK: missK, neverRecalled: rankNone },
  dims: Object.fromEntries(Object.entries(dims).map(([k, m]) => [k, Object.fromEntries(m)])),
  cross: Object.fromEntries(Object.entries(cross).map(([k, m]) => [k, Object.fromEntries(m)])),
}

if (JSON_OUT) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(`miss 分桶：${ROWS.split(/[\\/]/).pop()}${POOL_ROWS ? ` + 深池 ${POOL_ROWS.split(/[\\/]/).pop()}(${poolLen} 条)` : ''} · ${n} 题 · k=${K}`)
  console.log(`  未命中：hit@1 漏 ${miss1} / hit@5 漏 ${miss5} / hit@${K} 漏 ${missK}（rank=-1 共 ${rankNone}）`)
  console.log(`  ① 分类别      ${dump(dims.category, n)}`)
  console.log(`  ② 金标条数    ${dump(dims.goldCount, n)}`)
  console.log(`  ③ 首命中位置  ${dump(dims.firstRank, n)}`)
  console.log(`  ④ 可救性（分母=漏 ${missK} 题）  ${dump(dims.recoverable, missK)}`)
  console.log(`     × 分类别   ${dump(cross.cat, missK)}`)
  console.log(`     × 金标条数 ${dump(cross.gold, missK)}`)
  if (!POOL_ROWS) console.log('  ⚠ 没给 --pool-rows：第四维会假报「100% 召回问题」，必须配一份 --depth=300 的行')
}

if (OUT) {
  writeFileSync(OUT, JSON.stringify(result, null, 2) + '\n', 'utf8')
  console.error(`→ ${OUT}`)
}

// 自检：前三维分母 = 全体题数；第四维分母 = 漏题数
const sum = (m) => [...m.values()].reduce((s, v) => s + v, 0)
const okSum = sum(dims.category) === n && sum(dims.goldCount) === n && sum(dims.firstRank) === n
const okRec = sum(dims.recoverable) === missK
if (!okSum || !okRec) {
  console.error(`分桶自检失败：cat=${sum(dims.category)} gold=${sum(dims.goldCount)} rank=${sum(dims.firstRank)} rec=${sum(dims.recoverable)} vs n=${n} miss=${missK}`)
  process.exit(1)
}
