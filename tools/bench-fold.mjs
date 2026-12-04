#!/usr/bin/env node
/**
 * bench-fold.mjs —— 配对检验尺子（F49）。**它不改引擎，只改「怎么判定一次实验赢没赢」。**
 *
 * 为什么要有它：`bench-locomo` 把 1,531 题压成一个总分，噪声约 1.1pp（hit@5 的标准差
 * `sqrt(0.74×0.26/1531)`），于是「涨 0.3pp」这种量级根本无法区分是信号还是抖动。
 * 配对比较只看**不一致的题**（A 命中 B 未中 = 赢，反之 = 输），灵敏度比总分高一个量级，
 * 而且不需要新数据。这是 McNemar 符号检验的标准用法。
 *
 * 输入是 `bench-locomo --rows=<out.json>` 落下的**逐题行**（同一批题、同一批文档，只换引擎开关）。
 * 切折按对话序号：`fold = s % folds`（默认 5 折，10 段对话 → 每折 2 段）。
 *
 * ── 采纳判据（四条全中才算赢，任何一条不满足就是拒收）────────────────────
 *   ① 主指标（默认 hit@5）合并后 p < 0.01 且方向为正；
 *   ② 护栏指标（hit@1 / hit@20 / recall@20 / MRR）没有任何一项显著变差（p < α 且为负）；
 *   ③ 5 折里至少 4 折与主指标方向同号（折间不稳定 = 噪声）；
 *   ④ k=5 与 k=20 两档都不为负——这条靠**跑两次**（各自 dump rows）来满足，本工具只管单档。
 *
 * ── 为什么 α 是 0.01（F52）────────────────────────────────────────────
 * 这个窗口累计试过 30~50 个变体，每个都按 0.05 判一次，族错误率 `1 - 0.95^40 ≈ 87%`——
 * 「至少放进来一个假赢」几乎是必然。单次检验自己修正不了族错误率，能做的是把单次门槛
 * 收紧到 0.01（同样 40 次 ≈ 33%），并且永远把「不显著变差」当**没证据**，不当成「有效」。
 * 门槛再紧也只能拒绝，不能证明——别把它当真理。
 *
 * 用法：
 *   node tools/bench-locomo.mjs --data=... --rows=E:\Temp\r\v0.json
 *   node tools/bench-locomo.mjs --data=... --rows=E:\Temp\r\v1.json --proxy-on   （示意：换任一开关）
 *   node tools/bench-fold.mjs --a=E:\Temp\r\v0.json --b=E:\Temp\r\v1.json
 *   node tools/bench-fold.mjs --a=... --b=... --primary=mrr --folds=5 --json
 *
 * 判据本身的闸是 `tools/probe-fold.mjs`（造五种只该弄红一条的现场 + 精确 p 值），
 * 它进 check-all；本文件不跑自检——尺子自己证明自己有罪，不如让独立一支来钉。
 *
 * 口径铁律：
 *   - **不许**用「两次跑出来的总分之差」当证据；本工具只认配对。
 *   - 任何一次判定都要同时给出：赢/输题数、p 值、逐折方向。少一项就是不可复核。
 *   - 判定为「拒收」的原因要写进 `docs/REJECTED.md`，否则半年后一定有人重试一遍。
 */
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const f4 = (x) => Number(x.toFixed(4))
/** 确定性 PRNG（mulberry32）——bootstrap 必须可复现，否则「区间」自己就是噪声。 */
const rngOf = (seed) => {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 二项分布双尾 p（McNemar 精确检验）。n=0 时 p=1（没有不一致 = 没有证据，不是「一样好」）。 */
export const binomTwoSided = (wins, losses) => {
  const n = wins + losses
  if (n === 0) return 1
  const p = 0.5
  const pmf = (k) => {
    let c = 1
    for (let i = 1; i <= k; i += 1) c = (c * (n - k + i)) / i
    return c * p ** k * (1 - p) ** (n - k)
  }
  const lo = Math.min(wins, losses)
  let tail = 0
  for (let k = 0; k <= lo; k += 1) tail += pmf(k)
  return Math.min(1, 2 * tail)
}

/** 一行 → 该题在 k 截断下的读数。`rank` 是金标最早名次（-1 = 没进池）。 */
const metricOf = (row, k) => {
  const ids = (row.ids ?? []).slice(0, k)
  const gold = row.gold ?? []
  let best = -1
  for (const g of gold) {
    const r = ids.indexOf(g)
    if (r >= 0 && (best < 0 || r < best)) best = r
  }
  const rec = gold.length ? gold.filter((g) => ids.includes(g)).length / gold.length : 0
  return { hit1: best === 0 ? 1 : 0, hit: best >= 0 ? 1 : 0, rank: best, mrr: best >= 0 ? 1 / (best + 1) : 0, rec }
}

const keyOf = (row) => `${row.s}|${row.q}`

/** 核心：两组逐题行 → 配对统计。不打印、不退出，便于独立探针复用。 */
export function compareRows(rowsA, rowsB, { folds = 5, k = 20, primary = 'hit5', pAlpha = 0.01, holdout = null, mode = 'superiority', margin = 0.005 } = {}) {
  const mapB = new Map(rowsB.map((r) => [keyOf(r), r]))
  const all = []
  for (const a of rowsA) {
    const b = mapB.get(keyOf(a))
    if (!b) continue
    all.push({ s: a.s, c: a.c, a: metricOf(a, k), b: metricOf(b, k) })
  }
  // [R0 · 2026-11-29] 留出段按**对话序号**整段剔除，不按题均匀切：
  // 同一段对话的题共享三百多条上下文，按题切会把同段信息漏到决策侧。
  // 代价是留出题数由段大小决定（s=5 那一段约 150 题，占 10% 段数），不是「1,531/6 ≈ 255」。
  const holdSet = holdout === null || holdout === undefined || holdout === '' ? null : new Set(String(holdout).split(',').map((x) => Number(x.trim())))
  const pairs = holdSet ? all.filter((p) => !holdSet.has(Number(p.s))) : all
  const holdPairs = holdSet ? all.filter((p) => holdSet.has(Number(p.s))) : []
  const n = pairs.length
  const hitVal = (m, name) =>
    name === 'hit1' ? m.hit1 : name === 'hit5' ? (m.rank >= 0 && m.rank < 5 ? 1 : 0) : name === 'hit10' ? (m.rank >= 0 && m.rank < 10 ? 1 : 0) : m.hit
  const delta = (f) => (n ? pairs.reduce((s, p) => s + f(p), 0) / n : 0)

  const metrics = {}
  for (const name of ['hit1', 'hit5', 'hit10', 'hitK']) {
    const fa = (m) => hitVal(m, name)
    const wins = pairs.filter((p) => fa(p.a) === 1 && fa(p.b) === 0).length
    const losses = pairs.filter((p) => fa(p.a) === 0 && fa(p.b) === 1).length
    const m = { a: f4(delta((p) => fa(p.a))), b: f4(delta((p) => fa(p.b))), wins, losses, p: Number(binomTwoSided(wins, losses).toFixed(4)) }
    m.delta = Number((m.b - m.a).toFixed(4))
    metrics[name] = m
  }
  for (const key of ['mrr', 'rec']) {
    const d = delta((p) => p.b[key] - p.a[key])
    // 配对 bootstrap：按题重采样，估 delta 的 95% 区间
    const rnd = rngOf(20261129)
    const boots = []
    for (let t = 0; t < 2000; t += 1) {
      let s = 0
      for (let i = 0; i < n; i += 1) {
        const p = pairs[Math.floor(rnd() * n)]
        s += p.b[key] - p.a[key]
      }
      boots.push(s / Math.max(1, n))
    }
    boots.sort((x, y) => x - y)
    metrics[key] = {
      a: f4(delta((p) => p.a[key])),
      b: f4(delta((p) => p.b[key])),
      delta: Number(d.toFixed(4)),
      ci95: [Number(boots[Math.floor(0.025 * boots.length)].toFixed(4)), Number(boots[Math.floor(0.975 * boots.length)].toFixed(4))],
      wins: pairs.filter((p) => p.b[key] > p.a[key]).length,
      losses: pairs.filter((p) => p.b[key] < p.a[key]).length,
    }
  }

  const foldStats = []
  for (let f = 0; f < folds; f += 1) {
    const sub = pairs.filter((p) => p.s % folds === f)
    const d = sub.length ? sub.reduce((s, p) => s + (hitVal(p.b, primary) - hitVal(p.a, primary)), 0) / sub.length : 0
    foldStats.push({ fold: f, n: sub.length, delta: Number(d.toFixed(4)) })
  }
  const positive = foldStats.filter((x) => x.delta > 0).length
  const negative = foldStats.filter((x) => x.delta < 0).length

  // 护栏用 hit@1 / hit@20（`hitK`，K 由 --k 定）/ recall / MRR；任一显著负向即拒。
  // [0.36.3] 非劣模式下护栏也跟着放宽到 `margin`：连续量看 **CI 下界**（不是「CI 是否含 0」），
  // 否则「MRR 赢 83 / 输 165、CI 下界 −0.0097」这种有方向的退步会被 p 值糊过去。
  const nonInf = mode === 'noninferiority'
  const guard = ['hit1', 'hitK', 'mrr', 'rec']
  const guardBad = guard.filter((g) => {
    const m = metrics[g]
    if (m.delta >= 0) return false
    if (m.ci95 !== undefined) return nonInf ? m.ci95[0] <= -margin : m.ci95[1] < 0
    return m.p !== undefined ? m.p < pAlpha : false
  })
  const pm = metrics[primary]
  // [0.36.3] 两把尺子。`superiority`（默认，旧行为逐位不变）只认「显著为正」；
  // `noninferiority` 认「没有实质变差」——收缩手调常数、砍参数、换成等价实现这类改动本来就不指望涨分，
  // 拿优效尺子量它们必然一条条判成拒收，等于把「正则化」整条路线封死在工具层。
  // `margin` = 可接受的最大退步（默认 0.5pp：1,531 题上约 8 题）。
  const posNotWorse = foldStats.filter((x) => x.delta > -margin).length
  const badFolds = foldStats.filter((x) => x.delta <= -margin).length
  const sigWorse = pm.p !== undefined ? pm.p < pAlpha && pm.delta < 0 : pm.ci95[0] <= -margin
  const checks = nonInf
    ? [
        { id: `① 主指标不劣于 ${-margin}`, ok: pm.delta > -margin, detail: `${primary} Δ${pm.delta >= 0 ? '+' : ''}${pm.delta}（门槛 ${-margin}）` },
        { id: '② 护栏无显著变差', ok: guardBad.length === 0, detail: guardBad.length ? `变差：${guardBad.join('/')}` : 'hit@1 / hit@20 / recall / MRR 均无显著负向' },
        { id: `③ 折间 ≥ ${folds - 1}/${folds} 不劣于 ${-margin}`, ok: posNotWorse >= folds - 1, detail: `${posNotWorse}/${folds} 折不劣（超门槛 ${badFolds}）` },
        { id: '④ 主指标无显著变差', ok: !sigWorse, detail: pm.p !== undefined ? `p=${pm.p} Δ${pm.delta}` : `CI 下界 ${pm.ci95[0]}（门槛 ${-margin}）` },
      ]
    : [
        { id: '① 主指标显著为正', ok: pm.delta > 0 && pm.p < pAlpha, detail: `${primary} Δ${pm.delta >= 0 ? '+' : ''}${pm.delta} p=${pm.p}` },
        { id: '② 护栏无显著变差', ok: guardBad.length === 0, detail: guardBad.length ? `变差：${guardBad.join('/')}` : 'hit@1 / hit@20 / recall / MRR 均无显著负向' },
        { id: '③ 折间同号 ≥ 4/5', ok: positive >= folds - 1, detail: `${positive}/${folds} 折为正（负 ${negative}）` },
        { id: '④ 单档非负', ok: pm.delta >= 0, detail: `${primary} Δ${pm.delta}` },
      ]
  // 留出段读数：只报告、不参与决策（不进 checks，也不影响 adopt）
  const holdoutStat = holdSet
    ? {
        segments: [...holdSet].sort((x, y) => x - y),
        n: holdPairs.length,
        metrics: Object.fromEntries(
          ['hit1', 'hit5', 'hit10', 'hitK', 'mrr', 'rec'].map((name) => {
            const den = Math.max(1, holdPairs.length)
            if (name === 'mrr' || name === 'rec') {
              const a = holdPairs.reduce((s, p) => s + p.a[name], 0) / den
              const b = holdPairs.reduce((s, p) => s + p.b[name], 0) / den
              return [name, { a: f4(a), b: f4(b), delta: Number((b - a).toFixed(4)) }]
            }
            const fa = (m) => hitVal(m, name)
            const a = holdPairs.reduce((s, p) => s + fa(p.a), 0) / den
            const b = holdPairs.reduce((s, p) => s + fa(p.b), 0) / den
            const wins = holdPairs.filter((p) => fa(p.a) === 1 && fa(p.b) === 0).length
            const losses = holdPairs.filter((p) => fa(p.a) === 0 && fa(p.b) === 1).length
            return [name, { a: f4(a), b: f4(b), delta: Number((b - a).toFixed(4)), wins, losses, p: Number(binomTwoSided(wins, losses).toFixed(4)) }]
          }),
        ),
      }
    : null
  return { n, folds: foldStats, metrics, checks, adopt: checks.every((c) => c.ok), primary, mode, margin, holdout: holdoutStat }
}

// ── CLI（被 import 时不跑）──────────────────────────────────────────────
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  const args = process.argv.slice(2)
  const flag = (name, dflt) => {
    const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
    if (!hit) return dflt
    const eq = hit.indexOf('=')
    return eq < 0 ? true : hit.slice(eq + 1)
  }
  const A = String(flag('a', ''))
  const B = String(flag('b', ''))
  if (!A || !B) {
    console.error('需要两份逐题行：node tools/bench-fold.mjs --a=rowsA.json --b=rowsB.json')
    console.error('  生成：node tools/bench-locomo.mjs --data=<locomo10.json> --rows=rowsA.json')
    process.exit(2)
  }
  const rowsA = JSON.parse(readFileSync(A, 'utf8')).rows
  const rowsB = JSON.parse(readFileSync(B, 'utf8')).rows
  const PALPHA = Number(flag('palpha', 0.01))
  const res = compareRows(rowsA, rowsB, {
    folds: Number(flag('folds', 5)),
    k: Number(flag('k', 20)),
    primary: String(flag('primary', 'hit5')),
    pAlpha: PALPHA,
    holdout: flag('holdout', null),
    mode: String(flag('mode', 'superiority')),
    margin: Number(flag('margin', 0.005)),
  })
  if (flag('json', false) === true) {
    console.log(JSON.stringify(res, null, 2))
  } else {
    console.log(`配对检验：${res.n} 题（A=${A.split(/[\\/]/).pop()} vs B=${B.split(/[\\/]/).pop()}，主指标 ${res.primary}，α=${PALPHA}${res.mode === 'noninferiority' ? `，非劣门槛 ${-res.margin}` : ''}）`)
    for (const [name, m] of Object.entries(res.metrics)) {
      const ci = m.ci95 ? ` [${m.ci95[0]}, ${m.ci95[1]}]` : ''
      const p = m.p === undefined ? '' : ` p=${m.p}`
      console.log(`  ${name.padEnd(5)} A=${m.a} B=${m.b} Δ=${m.delta >= 0 ? '+' : ''}${m.delta}${ci} 赢${m.wins}/输${m.losses}${p}`)
    }
    console.log(`  折间：${res.folds.map((f) => `#${f.fold} ${f.delta >= 0 ? '+' : ''}${f.delta}(n=${f.n})`).join('  ')}`)
    for (const c of res.checks) console.log(`  ${c.ok ? 'PASS' : 'FAIL'}  ${c.id} —— ${c.detail}`)
    if (res.holdout) {
      const H = res.holdout
      console.log(`  ── 留出段（对话 ${H.segments.join(',')}，${H.n} 题，**不参与判定**）──`)
      for (const [name, m] of Object.entries(H.metrics)) {
        const p = m.p === undefined ? '' : ` p=${m.p}`
        const wl = m.wins === undefined ? '' : ` 赢${m.wins}/输${m.losses}`
        console.log(`    ${name.padEnd(5)} A=${m.a} B=${m.b} Δ=${m.delta >= 0 ? '+' : ''}${m.delta}${wl}${p}`)
      }
    }
    console.log(`  判定：${res.adopt ? (res.mode === 'noninferiority' ? '采纳（非劣）' : '采纳') : '拒收'}`)
  }
  process.exit(res.adopt ? 0 : 1)
}
