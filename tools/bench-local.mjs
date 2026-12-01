#!/usr/bin/env node
// 本机自建中文检索题库的跑分器（不入 LLM、不花 key，纯本地一次跑完）。
//
// 为什么要它：LoCoMo 是英文长对话，量不到主人真实用法的几件事——版本历史并存、
// 项目隔离、偏好层、标识符与数值更新。这些题的分数只在 bench/zh-local.json 里量。
//
// 数据分两段：
//   groups —— 核心题，算命中率（hit@1 / hit@k）
//   known  —— 今天已知接不上的题（同义改写、零词面重叠），单列不计分，当短板靶子
//
// 用法：
//   node tools/bench-local.mjs
//   node tools/bench-local.mjs --k=3 --verbose
//   node tools/bench-local.mjs --group=ver-history
//   node tools/bench-local.mjs --json
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name, dflt) => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}
const flag = (name) => process.argv.includes(`--${name}`)

const DATA = resolve(root, arg('data', 'bench/zh-local.json'))
const K = Number(arg('k', 5))
const ONLY = arg('group', '')
const JSON_OUT = flag('json')
const VERBOSE = flag('verbose') || Boolean(ONLY)
const ROWS_OUT = arg('rows', '')
// [0.24.2 · 稠密] `--dense` 让这把尺子量**线上那条路**（`searchHybrid`：词法 + 稠密并票），
// 与 bench-locomo 同名同义。为什么必须补：72 题金标一直是纯词法在读，而工具层跑的是
// `searchHybrid`——稠密侧的任何改动（并票权重、模型、闸门）在这把尺子上都是隐形的，
// 出了退步也看不见。给 dense 侧加改动之前，先有这个口径当护栏。
const DENSE = flag('dense')
const DENSE_TOP = Number(arg('dense-top', NaN))
const DENSE_W = Number(arg('dense-w', NaN))
// [macro-fusion 0.19.0 · F53] 留一审计的开关面：与 `bench-locomo` 同名同义（`--<名>=on|off`，默认 on）。
// 关掉某一道先验时给引擎传 `false`（F52 补齐的八道硬关），所以这里量的是「这道先验本身」，
// 不是「把它的权重调小」。中文题库是这五道中文专用先验（order / enum / rel-time / causal /
// version-ref）唯一能落到实处的尺子——LoCoMo 的问句是英文，它们的闸根本不开（见 bench/README.md）。
const ONOFF = (name, dflt) => {
  const v = arg(name, dflt)
  if (v === 'on') return true
  if (v === 'off') return false
  console.error(`--${name} 只认 on / off，收到：${JSON.stringify(v)}`)
  process.exit(2)
}
const PRIOR = {
  statement: ONOFF('statement', 'on'),
  prox: ONOFF('prox', 'on'),
  order: ONOFF('order', 'on'),
  enum: ONOFF('enum', 'on'),
  hop2: ONOFF('hop2', 'on'),
  context: ONOFF('context', 'on'),
  negation: ONOFF('negation', 'on'),
  relTime: ONOFF('rel-time', 'on'),
  causal: ONOFF('causal', 'on'),
  versionRef: ONOFF('version-ref', 'on'),
}
const OFF = (on) => (on ? undefined : false)

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const engine = Meow.default ?? Meow
const data = JSON.parse(readFileSync(DATA, 'utf8'))
// [0.19.0 · F38] 题库可以把「现在」钉死（`dataset.now`）：相对时间组（昨天 / 上周 / 上个月）
// 的窗口必须相对一个固定时刻算，否则同一份题今天算「昨天」、明天就算「前天」，读数会随日历漂。
// 没给 `now` 的旧数据集行为不变（引擎自己取 Date.now()）。
const NOW = data.dataset?.now ? Date.parse(data.dataset.now) : NaN
const SEARCH = {
  ...(Number.isFinite(NOW) ? { now: NOW } : {}),
  statement: OFF(PRIOR.statement),
  prox: OFF(PRIOR.prox),
  order: OFF(PRIOR.order),
  enum: OFF(PRIOR.enum),
  hop2: OFF(PRIOR.hop2),
  context: OFF(PRIOR.context),
  negation: OFF(PRIOR.negation),
  relTime: OFF(PRIOR.relTime),
  causal: OFF(PRIOR.causal),
  versionRef: OFF(PRIOR.versionRef),
}

const rankOf = (hits, id) => {
  for (let i = 0; i < hits.length; i += 1) if (hits[i].id === id) return i
  return -1
}
const flat = []
const DENSE_OPTS = {
  ...(Number.isFinite(DENSE_TOP) ? { denseTop: DENSE_TOP } : {}),
  ...(Number.isFinite(DENSE_W) ? { denseWeight: DENSE_W } : {}),
  // 并票开关同名同义；不给就由引擎的闸门自己判。
  ...(arg('dense-fuse', '') === 'off' ? { denseFuse: false } : {}),
  ...(arg('dense-fuse', '') === 'on' ? { denseFuse: true } : {}),
}
const runGroup = async (g, record = false) => {
  const rows = []
  const docs = [...g.docs, ...(data.noise ?? [])]
  if (DENSE && typeof engine.denseWarm === 'function') await engine.denseWarm(docs, {})
  for (const q of g.qs) {
    const hits = DENSE && typeof engine.searchHybrid === 'function'
      ? await engine.searchHybrid(String(q.q), docs, { k: Math.max(K, 1), ...SEARCH, ...DENSE_OPTS })
      : engine.search(String(q.q), docs, { k: Math.max(K, 1), ...SEARCH })
    // 逐题行（`--rows=`）：与 bench-locomo 同形（s / q / ids / gold），bench-fold 只读这两项，
    // 所以中文题库和 LoCoMo 能共用同一把配对检验尺子。多跳题没有单一 gold，`gold` 记 `need`
    // 整组——它在 `hit@k` 上等价于「任一条进池」，真正的「全都要进」由 `rec` 那一列看。
    // 只记计分题（`known` 那两段是已知接不上的靶子，混进来会让每档都固定少一题）。
    if (record) flat.push({ s: flat.length, c: g.id, q: String(q.q), ids: hits.map((h) => h.id), gold: q.gold ?? q.need })
    // 多跳题：`need` 列两条以上，**每一条都要进前 k** 才算答上（一条答案要两条记忆拼）。
    if (Array.isArray(q.need)) {
      const got = hits.slice(0, Math.max(K, 1)).map((h) => h.id)
      const missing = q.need.filter((id) => !got.includes(id))
      rows.push({ q: q.q, need: q.need, rank: missing.length === 0 ? 1 : null, missing, top: hits[0]?.id ?? null })
      continue
    }
    let best = -1
    for (const gold of q.gold) {
      const r = rankOf(hits, gold)
      if (r >= 0 && (best < 0 || r < best)) best = r
    }
    rows.push({ q: q.q, gold: q.gold, rank: best < 0 ? null : best + 1, top: hits[0]?.id ?? null })
  }
  return rows
}

const groups = (data.groups ?? []).filter((g) => !ONLY || g.id === ONLY)
const known = (data.known ?? []).filter((g) => !ONLY || g.id === ONLY)

const scored = []
for (const g of groups) scored.push({ id: g.id, note: g.note, rows: await runGroup(g, true) })
const gaps = []
for (const g of known) gaps.push({ id: g.id, note: g.note, rows: await runGroup(g) })

const summarize = (list) => {
  const rows = list.flatMap((g) => g.rows)
  const n = rows.length
  const at = (k) => (n > 0 ? rows.filter((r) => r.rank !== null && r.rank <= k).length / n : 0)
  const mrr = n > 0 ? rows.reduce((a, r) => a + (r.rank !== null ? 1 / r.rank : 0), 0) / n : 0
  return { n, hit1: at(1), hitK: at(K), mrr }
}
const core = summarize(scored)
const gapSum = summarize(gaps)

if (JSON_OUT) {
  const out = {
    dataset: data.dataset,
    k: K,
    core: { ...core, groups: scored.map((g) => ({ id: g.id, ...summarize([g]) })) },
    known: { ...gapSum, groups: gaps.map((g) => ({ id: g.id, ...summarize([g]) })) },
  }
  console.log(JSON.stringify(out, null, 2))
} else {
  const f = (x) => x.toFixed(4)
  // 口径写在表头上：`--dense` 与纯词法的读数不能混着比，表头必须自己说明是哪条路。
  const mode = DENSE ? `dense${Number.isFinite(DENSE_W) ? ` w=${DENSE_W}` : ''}${Number.isFinite(DENSE_TOP) ? ` top=${DENSE_TOP}` : ''}` : 'lexical'
  console.log(`zh-local v${data.dataset?.version ?? '?'} · ${scored.length} 组 / ${core.n} 题 · k=${K} · 口径 ${mode}`)
  console.log('组'.padEnd(16) + 'n'.padStart(3) + '  hit@1   hit@k   漏')
  for (const g of scored) {
    const s = summarize([g])
    // 多跳题没有 `gold`，报漏时要退回 `need` 的第一条（否则漏一题就把报表整支打崩）。
    const miss = g.rows.filter((r) => r.rank === null || r.rank > K).map((r) => (r.need ?? r.gold)[0])
    console.log(g.id.padEnd(16) + String(s.n).padStart(3) + `  ${f(s.hit1)}  ${f(s.hitK)}   ${miss.length === 0 ? '—' : miss.join(',')}`)
    if (VERBOSE) for (const r of g.rows) console.log(`   ${r.rank === null ? 'miss' : '#' + r.rank}  ${r.q}  →  ${(r.need ?? r.gold).join(',')}${r.missing?.length ? `（缺 ${r.missing.join(',')}）` : ''}`)
  }
  console.log('核心合计'.padEnd(14) + String(core.n).padStart(3) + `  ${f(core.hit1)}  ${f(core.hitK)}   MRR ${f(core.mrr)}`)
  if (gaps.length > 0) {
    console.log('')
    console.log(`已知短板（不计分）${gaps.length} 组 / ${gapSum.n} 题 · 命中 ${gapSum.n === 0 ? '-' : f(gapSum.hitK)}`)
    for (const g of gaps) {
      const s = summarize([g])
      const miss = g.rows.filter((r) => r.rank === null || r.rank > K)
      console.log(`  ${g.id.padEnd(14)} ${f(s.hitK)}  ${miss.length ? '接不上：' + miss.map((r) => r.q).join(' / ') : '已接上'}`)
      if (VERBOSE) for (const r of g.rows) console.log(`   ${r.rank === null ? 'miss' : '#' + r.rank}  ${r.q}${r.missing?.length ? `（缺 ${r.missing.join(',')}）` : ''}`)
    }
  }
}

if (ROWS_OUT) {
  const out = {
    tool: 'bench-local-rows',
    version: 1,
    dataset: data.dataset?.name ?? 'zh-local',
    k: K,
    params: Object.fromEntries(Object.entries(PRIOR)),
    n: flat.length,
    rows: flat,
  }
  writeFileSync(resolve(ROWS_OUT), JSON.stringify(out), 'utf8')
  console.error(`已写出 ${flat.length} 条逐题行 → ${ROWS_OUT}`)
}
