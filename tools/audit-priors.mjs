#!/usr/bin/env node
/**
 * audit-priors.mjs —— 留一审计（F53）：把每一道先验单独关掉，量它自己的边际贡献。
 *
 * 为什么要它：0.19.0 的先验是一道一道加上来的，每次只证明「加上它以后读数没变差」——
 * 从来没有反方向问过「拿掉它，会少什么」。F52 补齐了八道硬关（`opts.<name> === false`
 * 在打分前就返回 0），这才有了能把某一道先验彻底摘掉、而不是「把权重调小」的开关。
 * 本工具就是把这套开关跑成一张表：**关掉 → 与默认档做配对 McNemar**（同一把尺子、
 * 同一批题，`tools/bench-fold.mjs` 的 `compareRows`），Δ>0 才说明这道先验在这批题上有用。
 *
 * 两个刻度必须分开看，混着看一定得出错结论：
 *   --bench=local   `bench/zh-local.json`（中文，72 题，k=5）——order / enum / rel-time / causal /
 *                   version-ref 这五道**只在这里有刻度**：它们的闸认的是中文词（`ORDER_Q`、
 *                   `ENUM_Q`、`REL_RECENT_RE`、`CAUSAL_DOC_RE`、`VER_NEW_RE`），英文问句根本不开闸。
 *   --bench=locomo  LoCoMo10（英文，1,531 题，k=20）——上面五道在这里应当**逐位相同**；
 *                   如果哪天不同了，说明闸漏了中文词进英文语料，那是缺陷不是本事。
 *
 * 判据沿用 `bench-fold` 四条（主指标 hit@5 p<α 且为正、护栏无显著负向、折间同号、单档非负），
 * α 默认 0.01。**「零差异」不是「这道先验没用」**：它只说明这批题不需要它——题太容易（当地
 * 中文题库 hit@1 已经 1.0000，天花板效应）或者语种不对。要下结论得先把题加到有刻度余量。
 *
 * 用法：
 *   node tools/audit-priors.mjs --bench=local
 *   node tools/audit-priors.mjs --bench=locomo --data=E:/Temp/omni/OmniMemEval-main/data/locomo/locomo10.json
 *   node tools/audit-priors.mjs --bench=local --reuse      （复用 --rows-dir 里已有的行，只重算表）
 *   node tools/audit-priors.mjs --bench=local --json
 */
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { compareRows } from './bench-fold.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}
const flag = (name) => process.argv.includes(`--${name}`)
const BENCH = arg('bench', 'local')
const DATA = arg('data', '')
const ROWS_DIR = resolve(arg('rows-dir', join(tmpdir(), 'macro-audit-rows')))
const PALPHA = Number(arg('palpha', 0.01))
const REUSE = flag('reuse')
const JSON_OUT = flag('json')

const PLAN = {
  local: {
    k: 5,
    // 本地中文题库的主指标是 hit@1：hit@5 在这批题上恒为 1.0000（关掉任何一道先验都不掉），
    // 拿它当主指标等于拿一把没有刻度的尺子判案子。这条口径写进 bench/README.md。
    primary: 'hit1',
    cmd: 'tools/bench-local.mjs',
    priors: ['statement', 'prox', 'order', 'enum', 'hop2', 'context', 'negation', 'rel-time', 'causal', 'version-ref'],
  },
  locomo: {
    k: 20,
    // LoCoMo 沿用 F49 的 hit@5：它在这批题上还有余量（0.74），且是历史判定的同一口径。
    primary: 'hit5',
    cmd: 'tools/bench-locomo.mjs',
    priors: ['statement', 'prox', 'order', 'enum', 'hop2', 'rel-time', 'causal', 'version-ref'],
  },
}
const plan = PLAN[BENCH]
if (!plan) {
  console.error(`--bench 只认 ${Object.keys(PLAN).join(' / ')}，收到：${JSON.stringify(BENCH)}`)
  process.exit(2)
}
if (BENCH === 'locomo' && !DATA && !REUSE) {
  console.error('locomo 档需要 --data=<locomo10.json>（与 bench-locomo 的入口同一个参数；--reuse 重算表时不需要）')
  process.exit(2)
}

mkdirSync(ROWS_DIR, { recursive: true })
const run = (extra, out) => {
  if (REUSE && existsSync(out)) return true
  const args = [join(ROOT, plan.cmd), ...(DATA ? [`--data=${DATA}`] : []), ...extra, `--rows=${out}`]
  const r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`跑失败了（exit ${r.status}）：${plan.cmd} ${extra.join(' ')}`)
    process.exit(1)
  }
  return true
}

const baseRows = join(ROWS_DIR, `${BENCH}-base.json`)
run([], baseRows)
const base = JSON.parse(readFileSync(baseRows, 'utf8')).rows

const rowsOf = (prior) => {
  const out = join(ROWS_DIR, `${BENCH}-off-${prior}.json`)
  run([`--${prior}=off`], out)
  return JSON.parse(readFileSync(out, 'utf8')).rows
}

const fmt = (x) => `${x >= 0 ? '+' : ''}${x}`
const table = []
for (const prior of plan.priors) {
  const off = rowsOf(prior)
  const res = compareRows(off, base, { k: plan.k, primary: plan.primary, pAlpha: PALPHA })
  const m = res.metrics
  table.push({
    prior,
    n: res.n,
    hit1: { delta: m.hit1.delta, wins: m.hit1.wins, losses: m.hit1.losses, p: m.hit1.p },
    hit5: { delta: m.hit5.delta, wins: m.hit5.wins, losses: m.hit5.losses, p: m.hit5.p },
    hitK: { delta: m.hitK.delta, wins: m.hitK.wins, losses: m.hitK.losses, p: m.hitK.p },
    mrr: { delta: m.mrr.delta, wins: m.mrr.wins, losses: m.mrr.losses, ci95: m.mrr.ci95 },
    // 「有刻度」= 关掉它以后至少有一道题掉下来；这是「这批题需要它」，不是「它有用」的证据强度
    touched: m.hit1.losses + m.hitK.losses + m.mrr.losses,
    adopt: res.adopt,
  })
}

if (JSON_OUT) {
  console.log(JSON.stringify({ bench: BENCH, k: plan.k, pAlpha: PALPHA, n: base.length, table }, null, 2))
} else {
  console.log(`留一审计 · ${BENCH}（${base.length} 题，k=${plan.k}，主指标 ${plan.primary}，α=${PALPHA}）——A=关掉该先验，B=默认档`)
  console.log('先验'.padEnd(13) + 'hit@1 Δ(赢/输,p)'.padEnd(26) + 'hit@5 Δ(赢/输,p)'.padEnd(26) + 'MRR Δ'.padEnd(24) + '判定（主指标）')
  for (const r of table) {
    const cell = (x) => `${fmt(x.delta)}(${x.wins}/${x.losses},p=${x.p ?? '-'})`
    console.log(
      r.prior.padEnd(13) +
      cell(r.hit1).padEnd(26) +
      cell(r.hit5).padEnd(26) +
      `${fmt(r.mrr.delta)} [${r.mrr.ci95[0]}, ${r.mrr.ci95[1]}]`.padEnd(24) +
      (r.adopt ? '留（关掉显著掉分）' : '无证据'),
    )
  }
  const touched = table.filter((r) => r.touched > 0).map((r) => `${r.prior}(${r.touched})`)
  console.log(`\n有刻度：${touched.length ? touched.join('、') : '无——这批题没有任何一道需要这些先验'}`)
  console.log('零差异的含义：题太容易或语种不对，**不是**「这道先验没用」；两种结论都不许从零差异推出来。')
}
