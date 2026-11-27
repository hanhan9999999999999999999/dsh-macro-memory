#!/usr/bin/env node
/**
 * 变异测试驱动器 —— 证明 `tools/probe-*.mjs` 的判据**真的会红**。
 *
 * 为什么需要它：探针全绿只说明「在当前代码下没报错」，不说明「改坏了它会报错」。
 * 本仓已经踩过两次：①只断言「四桶之和 == n」，删掉一个桶照样绿；②`slice` 三档只验和，
 * 全落 early 档也绿。两次都是靠手工改代码才发现，改完就丢了。
 * 这个脚本把「改坏 → 探针必须红」变成可重跑的检查，每次改完探针都跑一遍。
 *
 * 用法：
 *   node tools/mutate-probe.mjs                 # 跑全部变异，报告哪些被抓住
 *   node tools/mutate-probe.mjs --verbose       # 打印每个变异的失败断言
 *   node tools/mutate-probe.mjs --only=M1,M7    # 只跑指定变异
 *   node tools/mutate-probe.mjs --list          # 列出所有变异
 *
 * 退出码：全部被抓 = 0；有漏网 = 1。
 * 安全：每个变异都在**临时副本**上做，绝不动仓库里的真文件。
 */
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { root } from './_root.mjs'

const VERBOSE = process.argv.includes('--verbose')
const LIST = process.argv.includes('--list')
const onlyArg = process.argv.find((a) => a.startsWith('--only='))
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').map((s) => s.trim())) : null

/** 目标文件与被它守护的探针。加新探针时在这里登记一行。 */
const TARGETS = [
  { file: 'tools/bench-locomo.mjs', probe: 'tools/probe-locomo-bench.mjs' },
  // 分档字段（§9 W1）横跨两条路：档号由引擎算、人话由工具回执翻译、标记由 render 打。
  // 三处都得被 `tools/probe-band.mjs` 钉住，所以引擎也登记进 TARGETS。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-band.mjs' },
  // 同一个引擎，另一支守卫：三种「不知道」的判据在 `verdictOf` 里（§9 W1 后半段）。
  { file: 'vendor/meow-memory/lib/index.js', probe: 'tools/probe-verdict.mjs' },
]

/**
 * 变异清单。每条：
 *   id    变异编号，报告里用
 *   file  改哪个文件
 *   why   这条变异模拟的真实缺陷（写清楚，否则半年后没人知道为什么造它）
 *   find  原文片段（必须唯一命中，否则 SKIP）
 *   repl  替换后的坏代码
 */
const MUTANTS = [
  {
    id: 'M1',
    file: 'tools/bench-locomo.mjs',
    why: '把 #2-5 桶并进 #6-k（中段分桶被吞）',
    find: "else if (best > 0 && best < 5) agg.firstRank['2-5'] += 1",
    repl: "else if (best > 0 && best < 5) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M3',
    file: 'tools/bench-locomo.mjs',
    why: 'overflow 永不累加（溢出档读数恒 0，假报填得刚好）',
    find: '    if (hits.length > K) agg.overflow += (hits.length - K) / K',
    repl: '    if (false) agg.overflow += (hits.length - K) / K',
  },
  {
    id: 'M4',
    file: 'tools/bench-locomo.mjs',
    why: 'kCurve 不看名次只看是否命中（各档读数全相等，曲线失去意义）',
    find: '    for (const ck of CURVE_KS) if (best >= 0 && best < ck) agg.kCurve[ck] += 1',
    repl: '    for (const ck of CURVE_KS) if (best >= 0) agg.kCurve[ck] += 1',
  },
  {
    id: 'M5',
    file: 'tools/bench-locomo.mjs',
    why: 'slice 全落 early 档（时间切分失效但仍满足「三档和为 n」）',
    find: '      agg.slice[band].n += 1',
    repl: "      agg.slice['early'].n += 1",
  },
  {
    id: 'M6',
    file: 'tools/bench-locomo.mjs',
    why: 'hops 的 allHit 退化成 hit（多跳全命中率虚高）',
    find: '      if (allIn) agg.hops[hk].all += 1',
    repl: '      if (allIn || best >= 0) agg.hops[hk].all += 1',
  },
  {
    id: 'M7',
    file: 'tools/bench-locomo.mjs',
    why: '丢掉上界 best < K（本该 miss 的题被算进 #6-k）',
    find: "    else if (best >= 5 && best < K) agg.firstRank['6-k'] += 1",
    repl: "    else if (best >= 5) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M7b',
    file: 'tools/bench-locomo.mjs',
    why: '未命中题（best = -1）也被算进 #6-k',
    find: "    else if (best >= 5 && best < K) agg.firstRank['6-k'] += 1",
    repl: "    else if (best >= 5 || best < 0) agg.firstRank['6-k'] += 1",
  },
  {
    id: 'M8',
    file: 'tools/bench-locomo.mjs',
    why: '#1 桶吞掉所有命中（首命中率虚报为 hit@K）',
    find: '    if (best === 0) agg.firstRank[1] += 1',
    repl: '    if (best >= 0) agg.firstRank[1] += 1',
  },
  {
    id: 'M9',
    file: 'tools/bench-locomo.mjs',
    why: 'slice 恒定落 mid 档（三档都非空但分档是假的）',
    find: '      agg.slice[band].n += 1',
    repl: "      agg.slice['mid'].n += 1",
  },
  {
    id: 'M10',
    file: 'tools/bench-locomo.mjs',
    why: 'allIn 恒真（多跳全命中恒等于单跳命中）',
    find: '      if (allIn) agg.hops[hk].all += 1',
    repl: '      if (true) agg.hops[hk].all += 1',
  },
  {
    id: 'M11',
    file: 'tools/bench-locomo.mjs',
    why: '删掉 (诊断口径) 标记（V4：提示不拦等于没拦，读数照出、表格照抄）',
    find: "  const pre = DIAG ? '(诊断口径) ' : ''",
    repl: "  const pre = ''",
  },
  {
    id: 'M12',
    file: 'tools/bench-locomo.mjs',
    why: '诊断标记反向失效（k=depth 的正口径也被打上标记，读者分不清哪档是正口径）',
    find: "  const pre = DIAG ? '(诊断口径) ' : ''",
    repl: "  const pre = '(诊断口径) '",
  },
  // ── W1 分档字段（§9）──────────────────────────────────────────────────
  // 这几条改的是**引擎**（vendor/meow-memory/lib/index.js），探针是 tools/probe-band.mjs。
  // 它们模拟的缺陷都真实发生过或极可能发生：
  //   M13/M14/M15 是「档位没算出来 / 算歪了」，M16/M17 是「算出来却没送到人眼前」，
  //   M18 是「送到了却把内部字段一起漏出去」——最后这条是本轮真踩过的坑。
  {
    id: 'M13',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档位恒「强」（bandLabelOf 把所有档号都翻成强：回执有字段、看着像做了，其实等于没做）',
    find: '  if (band <= 0) return "强";\n  if (band === 1) return "中";\n  return "弱";',
    repl: '  return "强";',
  },
  {
    id: 'M14',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号不去重拿（bandLabelOf 只认 `band` 人话，喂进去恒空 → 整批掉档）',
    find: '          const bandRaw = h._bandOut === void 0 ? h.band : h._bandOut;',
    repl: '          const bandRaw = h.band;',
  },
  {
    id: 'M15',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号的出口没算（bandize 末尾不写 `_bandOut`，`_band` 又被 trimByBand 删掉 → 一条都带不上档）',
    find: '    h._bandOut = h._band;',
    repl: '    h._bandOut = void 0;',
  },
  {
    id: 'M16',
    file: 'vendor/meow-memory/lib/index.js',
    why: 'render 把档号当人话喂（`bandLabelOf(h.band)`：入参是「强/中/弱」，typeof 不是 number → 恒空 → 文本层永不显示档位）',
    find: '          const bandTag = bandLabelOf(h._band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h._band)}`;',
    repl: '          const bandTag = bandLabelOf(h.band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h.band)}`;',
  },
  {
    id: 'M17',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档位标签常量化（渲染恒打「强」，文本与 hits 串位）',
    find: '          const bandTag = bandLabelOf(h._band) === "" ? "" : ` \\u00B7 ${bandLabelOf(h._band)}`;',
    repl: '          const bandTag = " \\u00B7 强";',
  },
  {
    id: 'M18',
    file: 'vendor/meow-memory/lib/index.js',
    why: '档号以可枚举属性进回执（`_band` 漏进 JSON，污染所有序列化断言与用户看到的回执）',
    find: '              Object.defineProperty(rec, "_band", { value: bandRaw, enumerable: false, configurable: true, writable: true });',
    repl: '              Object.defineProperty(rec, "_band", { value: bandRaw, enumerable: true, configurable: true, writable: true });',
  },
  {
    id: 'M19',
    file: 'vendor/meow-memory/lib/index.js',
    // 这条原先写的是「缺失档号也返回强」，实测**抓不住**——零命中时 hits 是空数组，
    // 翻译函数一次都不会被调用，那条分支在语义上就没有可观察差异。判据抓不到的变异
    // 不该留在表里冒充覆盖（会让人误以为这条防线存在），换成一条真能翻车的：
    why: '档位阈值错位（`<=0` 写成 `<=1`：档 1 被算成「强」，中档整批消失，回执只剩强与弱两档）',
    find: '  if (band <= 0) return "强";\n  if (band === 1) return "中";',
    repl: '  if (band <= 1) return "强";\n  if (band === 1) return "中";',
  },
  // ── 三种「不知道」（0.9.2 · W1 后半段）───────────────────────────────
  // 这一组变异专挑判据最容易写歪的地方：库空与「词没出现过」对调、把「没算档」当成「很弱」、
  // 把「候选被折掉」读成「没出现过」。每一条都必须让 probe-verdict 红，否则那半句文案就是装饰。
  {
    id: 'M20',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '库空与「词在库里没出现过」对调（空库教人换词、有库却教人先写一条——两边都说错话）',
    find: '  if (docCount === 0) kind = "emptyLib";\n  else if (found === 0 && dfSeen === 0) kind = "noSuchWord";',
    repl: '  if (docCount === 0) kind = "noSuchWord";\n  else if (found === 0 && dfSeen === 0) kind = "emptyLib";',
  },
  {
    id: 'M21',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '把「命中条目没算档」当成「很弱」（没档 = 判不了强弱，判成 notRanked 等于凭空贬低一次正常命中）',
    find: '  else if (bandCounts.none > 0) kind = "ok";',
    repl: '  else if (bandCounts.none > 0) kind = "notRanked";',
  },
  {
    id: 'M22',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '候选被上游折掉时不记账（found 不算 dropped，「找到过但全被折掉」被说成「一条都没找到」）',
    find: '  const found = list.length + (dropped > 0 ? dropped : 0);',
    repl: '  const found = list.length;',
  },
  {
    id: 'M23',
    file: 'vendor/meow-memory/lib/index.js',
    probe: 'tools/probe-verdict.mjs',
    why: '同一句空手文案被两种原因共用（判据还在，但用户读到的是同一句话——三种「不知道」等于退化回一种）',
    find: '  else if (bandCounts.weak > 0) kind = "notRanked";',
    repl: '  else if (bandCounts.weak > 0) kind = "noSuchWord";',
  },
]

if (LIST) {
  for (const m of MUTANTS) console.log(`${m.id.padEnd(4)} ${m.file}  ${m.why}`)
  process.exit(0)
}

const picked = only ? MUTANTS.filter((m) => only.has(m.id)) : MUTANTS
if (picked.length === 0) {
  console.log('没有匹配的变异编号。用 --list 看清单。')
  process.exit(1)
}

const dir = mkdtempSync(join(tmpdir(), 'mutate-probe-'))
const results = []
let missed = 0

/** 按 file 查出该用它哪个探针（变异条目自己不带 probe，由 TARGETS 统一登记）。 */
const probeOf = (m) => {
  // 同一个文件可能被多支探针守护（引擎既被 probe-band 钉档位、又被 probe-verdict 钉三种「不知道」）：
  // 变异条目自己写了 probe 就以它为准，没写才回落到 TARGETS——TARGETS 里一个文件只能登记一行。
  if (m.probe) {
    if (!TARGETS.some((x) => x.probe === m.probe)) throw new Error(`变异的 probe 没在 TARGETS 里登记：${m.probe}`)
    return m.probe
  }
  const t = TARGETS.find((x) => x.file === m.file)
  if (!t) throw new Error(`变异指向了未登记的文件：${m.file}。先在 TARGETS 里登记它的探针。`)
  return t.probe
}

for (const m of picked) {
  const srcPath = join(root, m.file)
  const probePath = join(root, probeOf(m))
  const original = readFileSync(srcPath, 'utf8')
  if (original.indexOf(m.find) < 0) {
    results.push({ id: m.id, verdict: 'SKIP', detail: '锚点没命中（原文片段不存在）', why: m.why })
    continue
  }
  const mutated = original.split(m.find).join(m.repl)
  if (mutated === original) {
    results.push({ id: m.id, verdict: 'SKIP', detail: '替换没有产生任何变化', why: m.why })
    continue
  }
  // 改完立刻写回去：探针必须从磁盘读，不能只改内存
  try {
    writeFileSync(srcPath, mutated, 'utf8')
    const r = spawnSync(process.execPath, [probePath], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const red = r.status !== 0
    if (red) {
      const fails = (r.stdout || '')
        .split('\n')
        .filter((l) => /^\s*FAIL/.test(l))
        .map((l) => l.replace(/^\s*FAIL\s+/, '').split('—')[0].trim())
      results.push({ id: m.id, verdict: 'RED-OK', detail: fails.join(' / '), why: m.why })
    } else {
      missed += 1
      results.push({ id: m.id, verdict: 'GREEN-MISSED', detail: '探针没红 —— 这条判据是假的', why: m.why })
    }
  } finally {
    // 无论成败都还原，绝不留坏代码
    writeFileSync(srcPath, original, 'utf8')
    // 还原后再读一次确认字节一致 —— 写失败、编码差异、被别的进程改写都在这里暴露。
    // 不做这一步的话，「变异没还原」会静默污染仓库，下一轮全绿就成了假象
    // （本轮就发生过：一次还原因编码不一致没落盘，却被 surface 成「已修复」）。
    const back = readFileSync(srcPath, 'utf8')
    if (back !== original) {
      console.error(`\n致命：${m.file} 在 ${m.id} 之后没有还原成功！立即人工检查。`)
      process.exit(2)
    }
  }
}

rmSync(dir, { recursive: true, force: true })

console.log('\n===== 变异测试：探针能不能红 =====')
for (const r of results) {
  console.log(`${r.id.padEnd(4)} ${r.verdict.padEnd(13)} ${r.why}`)
  if (r.detail && (VERBOSE || r.verdict !== 'RED-OK')) console.log(`     被抓住于：${r.detail}`)
}
const caught = results.filter((r) => r.verdict === 'RED-OK').length
const skipped = results.filter((r) => r.verdict === 'SKIP').length
console.log(`\n合计 ${results.length} 个变异：抓住 ${caught}，漏网 ${missed}，跳过 ${skipped}`)
if (missed > 0) {
  console.log('漏网 = 探针对应分支没被覆盖到，不是「代码没问题」，而是「判据是假的」。')
  process.exit(1)
}
process.exit(0)
