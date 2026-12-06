#!/usr/bin/env node
/**
 * probe-locomo-bench.mjs —— 给 `bench-locomo.mjs --curve` 的九维加层上判据（§9 V1）。
 *
 * 为什么要有它：九维读数是**手测 + `--repeat` 得出的**，`bench-locomo.mjs` 又在手动账本里
 * （`smoke:false`，因为要外部数据集）。谁改了 `slice` 的切分、`firstRank` 的桶边界、
 * `waste/overflow` 的分母，**没有任何东西会红**。这直接违反本仓铁律「每条判据必须被证明能红」。
 *
 * 做法：造 **20 条假 Q&A + 60 条假对话轮**，写进临时 JSON（形状与 `locomo10.json` 一致），
 * 跑一遍 `bench-locomo.mjs --curve --json`，断言九维之间的**算术关系**——不是断言具体读数
 * （具体读数随引擎变，断言会腐坏），而是断言「这些数必须自相吻合」：
 *
 *   C1. `firstRank` 四桶之和 == n（有人漏加一桶，这条红）
 *   C2. `waste + overflow` == |1 - retrieved/k|（两个方向必须互补，不许合成一个可能为负的数）
 *   C3. `depth > k` 时 `overflow > 0`（溢出方向真的被数到了）
 *   C4. `slice` 三档 n 之和 == n（时间切片没漏题）
 *   C5. `hops` 三桶 n 之和 == n（跳数分层没漏题）
 *   C6. `cross.n + single.n` == n（跨 session 拆分是完备的）
 *   C7. `kCurve` 单调不减，且 `@k==K` 必须等于总计 `hitAt[K]`
 *   C8. `allHitAtK <= hitAt[K]`（全命中不可能比「至少命中一条」高）
 *   C9. 每个 hop 桶 `allHitAtK <= hitAtK`
 *  C10. 默认口径（不加 `--curve`）的六个老读数与 `--curve` 的六个老读数**逐位相同**
 *       —— 这是「加层不改口径」的守门，任何一次改动让加层污染老读数，这条就红
 *  C13. `depth>k` 时 `(诊断口径)` 标记必须真的出现在读数行里，`depth==k` 时不许出现
 *       —— 光有 DIAG 布尔量不算数，标记被删掉时上面所有算术断言仍然全绿（§9 V4）
 *
 * 能红证明：不靠手工，已固化为 `tools/mutate-probe.mjs` 的 12 条变异（12/12 全抓）：
 *   M1 删/并桶 → C1c/C1d；M3 overflow 不累加 → C3/C2c；M4 kCurve 不看名次 → C7a；
 *   M5 slice 全落 early → C4b；M6/M10 allHit 退化 → C8/C9；M7/M7b 丢上界 → C12e/C1；
 *   M8 #1 桶吞全部 → C1c；M10 allIn 恒真 → C9；M11 删诊断标记 → C13a；M12 反向恒打 → C13c。
 *   注意：`waste` 半量那一类变异（C2 原式）**抓不到**，因为 C2 已从等式改成方向断言——
 *   见文件内 C2a/C2b/C2c 的注释（原式 `waste+overflow == |1-retrieved/k|` 数学上不成立）。
 *
 * 零数据集、零网络、零 LLM：全部语料在这里生成，跑完删临时目录。
 *
 * 用法：node tools/probe-locomo-bench.mjs [--verbose]
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from './_root.mjs'

const VERBOSE = process.argv.includes('--verbose')
// 两套口径：
//   小 K（K=5）跑得快，验主路径与 #2-5 桶；
//   大 K（K=20）让 #6-k 区间（5 ≤ best < K）真的非空，否则那条分桶分支永远测不到。
// 深位题材在 K=5 下结构上不可能落进 #6-k（空区间），所以必须用大 K 单验一次。
const SMALL = { k: 5, depth: 8 }
const BIG = { k: 20, depth: 24 }
const K = SMALL.k
const DEPTH = SMALL.depth

let pass = 0
const fails = []
const ok = (name, cond, detail) => {
  if (cond) {
    pass += 1
    if (VERBOSE) console.log(`PASS  ${name}`)
  } else {
    fails.push(`${name}${detail ? ' — ' + detail : ''}`)
    console.log(`FAIL  ${name}${detail ? ' — ' + detail : ''}`)
  }
}
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps

/* ── 造语料：3 段假对话，形状与 locomo10.json 一致 ─────────────────────── */

/** 每段：session 数、每 session 轮数。刻意让 slice 三档都有题落进去。 */
const SAMPLES = [
  { id: 'probe-a', sessions: 6, turnsPer: 4 },
  { id: 'probe-b', sessions: 3, turnsPer: 5 },
  { id: 'probe-c', sessions: 9, turnsPer: 3 },
]

/** 题目模板：靠 `evidence` 落在哪个 session 控制 slice 分档，靠条数控制 hops 分层。 */
const buildSample = (spec) => {
  const conversation = {}
  const allDia = []
  for (let s = 1; s <= spec.sessions; s += 1) {
    const turns = []
    for (let t = 1; t <= spec.turnsPer; t += 1) {
      const dia = `D${s}:${t}`
      const text = `topic${s} detail${t} marker${(s * 7 + t * 3) % 11} alpha${t % 3} beta${s % 4}`
      turns.push({ speaker: s % 2 ? 'Ann' : 'Bob', dia_id: dia, text })
      allDia.push({ dia, session: s })
    }
    conversation[`session_${s}`] = turns
  }
  const qa = []
  const bySession = (s) => allDia.filter((d) => d.session === s).map((d) => d.dia)

  // 每题都问一个真实存在的词，保证会命中；evidence 决定金标位置。
  const push = (question, evidence, category) => qa.push({ question, evidence, category, answer: 'x' })

  // 单金标题：覆盖 early / mid / late 三档 + 命中与未命中
  for (const s of [1, 2, 3]) push(`topic${s} detail1`, [bySession(s)[0] ?? 'D1:1'], 4)
  for (const s of [Math.ceil(spec.sessions / 2)]) push(`topic${s} detail2`, [bySession(s)[1] ?? 'D1:1'], 4)
  push(`topic${spec.sessions} detail1`, [bySession(spec.sessions)[0] ?? 'D1:1'], 4)
  // 多金标题（hops2 / hops3+），含跨 session
  push('topic1 detail1', [bySession(1)[0], bySession(1)[1] ?? bySession(1)[0]], 1)
  push('topic1 detail1', [bySession(1)[0], bySession(1)[1] ?? bySession(1)[0], bySession(1)[2] ?? bySession(1)[0]], 1)
  push('topic1 detail1', [bySession(1)[0], bySession(2)[0] ?? bySession(1)[0]], 1)
  // **recall 口径题（0.36.1）**：3 条金标全部进榜。专属词只出现在这 3 轮里，所以它们必然
  // 占据榜首三位 → 真 recall（进前 K 的条数 / 金标条数）= 1.0；旧口径 `best >= 0 ? 1/|gold|`
  // 会把这题记成 1/3。两个口径在这里分叉，于是「公式被改回去」这件事有了不依赖 LoCoMo 的判据。
  const hit3Word = `gold3probe${spec.id}`
  const hit3Set = [1, 2, 3].map((s) => allDia.find((d) => d.session === s)).filter(Boolean)
  hit3Set.forEach((d) => {
    const turn = conversation[`session_${d.session}`].find((x) => x.dia_id === d.dia)
    if (turn) turn.text = `${turn.text} ${hit3Word}`
  })
  if (hit3Set.length === 3) push(hit3Word, hit3Set.map((d) => d.dia), 4)
  // 一条刻意问不中的题（造 miss 桶）
  push('zzzznonexistenttoken', [bySession(1)[0]], 4)

  // **模糊题**：问句里混进「普遍出现」的词 + 一个只在末尾出现的词，让目标不是榜首。
  // 目的：把首命中推到 #2-5 与 #6-k 两桶，否则 C1c 永远看不到这两条分支被走到
  // （第一版就因为 24 题全落 #1、3 题全落 miss，两桶为 0，变异 M1 没红）。
  const tail = allDia.slice(-Math.min(12, allDia.length))
  tail.forEach((d, i) => {
    // 问句只含 tail 里靠后那只的独有词 → 榜首是别的轮，金标落在 #2..#k 之间
    const target = tail[(i + 4) % tail.length]
    push('alpha1 beta0 topic', [target.dia], 4)
  })

  // **深位题（#6-k 桶）**：把金标推到第 6~19 名。
  // 三次失败路径，写下来免得再走：
  //   ① 用通用词命中几十条 → 金标跌出前 k，全进 miss（实测 miss 29→53、#6-k 仍 0）
  //   ② 用「8 条共享一个稀罕词」→ 8 条同分，排序把金标排到 #1，桶不变
  //   ③ 给前 7 条塞满问句词、金标只沾一个 → 在 3 段大语料里被其它题搅乱，实测仍 0
  // 已用最小复现单独验证：#6-k 能造出来（1 题时 firstRank 6-k=1、hitAt 10/20 各 1）。
  // 关键：这条题必须**自成一组**，用带 sample-id 后缀的专属词，绝不与其它题共享词。
  const deepWord = `depthprobe${spec.id}x`
  const deepSet = allDia.slice(0, Math.min(9, allDia.length))
  deepSet.forEach((d, i) => {
    const turn = conversation[`session_${d.session}`].find((x) => x.dia_id === d.dia)
    // 前 8 条各塞 3 遍，最后一条只塞 1 遍 → 金标必然垫在后面
    if (turn) turn.text = `${turn.text} ${i < deepSet.length - 1 ? `${deepWord} ${deepWord} ${deepWord}` : deepWord}`
  })
  const deepTarget = deepSet[deepSet.length - 1]
  if (deepTarget) push(deepWord, [deepTarget.dia], 4)

  // **远处未中题（miss 桶）**：让金标排到远超 K 的位置，专门喂 miss 桶。
  // 注意：这条**抓不住 M7**（M7 要看 `K ≤ best < depth` 的窗口，这里金标排第 10，
  // 在 k=5 下必然出局、在 k=20 下又进前不算远），抓 M7 的是下面的 ultraprobe。
  // 保留它是因为 C1d/C12c 需要 miss 桶有稳定样本，且它同时是「k=5 下真会出局」的样本来源。
  const farWord = `farprobe${spec.id}x`
  const farSet = allDia.slice(0, Math.min(10, allDia.length))
  farSet.forEach((d, i) => {
    const turn = conversation[`session_${d.session}`].find((x) => x.dia_id === d.dia)
    // 前 9 条都塞满 → 金标（最后一条）排在第 10 名，k=5 时必然出局
    if (turn) turn.text = `${turn.text} ${Array(i < farSet.length - 1 ? 4 : 1).fill(farWord).join(' ')}`
  })
  const farTarget = farSet[farSet.length - 1]
  if (farTarget) push(farWord, [farTarget.dia], 4)

  // **超远未中题（抓 M7）**：金标名次必须恰好落在 `K <= best < depth` 这个窗口里。
  // 为什么需要它：M7 变异（丢掉上界 `best < K`）只有在「best ≥ K 且 rankOf 仍能找到它」时才有副作用。
  //   · depth == k 时 hits 长度 ≤ K，best 恒 < K → M7 是空变异，永远抓不到；
  //   · depth > k 但金标排到 depth 之外时 rankOf 返回 -1（best = -1），`best >= 5` 为假 → 也抓不到；
  //   · **只有 rankOf 能看见、且名次 ≥ K 时**才会被错算进 #6-k。所以金标要钉在这个窗口内。
  // 参数：K=20、depth=24 → 让金标排第 21 名（20 ≤ 21 < 24），既可见又 ≥ K。
  // 上一版取 26 条共享轮，金标排第 26 > depth=24，rankOf 直接返回 -1，M7 照样隐身（实测三次都没红）。
  const ultWord = `ultraprobe${spec.id}x`
  const ultRank = BIG.k + 1 // 排第 K+1 名，正好落在 [K, depth) 窗口
  const ultNeed = Math.min(ultRank, allDia.length)
  const ultSet = allDia.slice(0, ultNeed)
  ultSet.forEach((d, i) => {
    const turn = conversation[`session_${d.session}`].find((x) => x.dia_id === d.dia)
    // 前 ultRank-1 条各塞 5 遍，最后一条只塞 1 遍 → 金标垫底，名次 = ultRank-1（0 基）
    if (turn) turn.text = `${turn.text} ${Array(i < ultSet.length - 1 ? 5 : 1).fill(ultWord).join(' ')}`
  })
  const ultTarget = ultSet[ultSet.length - 1]
  if (ultTarget && ultSet.length >= ultRank) push(ultWord, [ultTarget.dia], 4)
  return { sample_id: spec.id, conversation, qa, observation: {}, session_summary: {}, event_summary: {} }
}

const dir = mkdtempSync(join(tmpdir(), 'probe-locomo-'))
const dataPath = join(dir, 'fake-locomo.json')
try {
  writeFileSync(dataPath, JSON.stringify(SAMPLES.map(buildSample)), 'utf8')

  const run = (extra) => {
    const r = spawnSync(
      process.execPath,
      [join(root, 'tools/bench-locomo.mjs'), `--data=${dataPath}`, '--json', ...extra],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    const out = (r.stdout || '').replace(/^\uFEFF/, '').trim()
    if (r.status !== 0) {
      console.log(`  子进程退出码 ${r.status}：${(r.stderr || '').slice(0, 400)}`)
      return null
    }
    try {
      return JSON.parse(out.slice(out.indexOf('{')))
    } catch (e) {
      console.log(`  JSON 解析失败：${e.message}；前 200 字：${out.slice(0, 200)}`)
      return null
    }
  }

  const rowsPath = join(dir, 'rows.json')
  const curved = run(['--curve', `--k=${K}`, `--depth=${DEPTH}`, `--rows=${rowsPath}`])
  const plain = run([`--k=${K}`, `--depth=${DEPTH}`])

  if (!curved || !plain) {
    console.log('FAIL  子进程没跑通 —— 后面全部无法判定')
    process.exit(1)
  }

  const t = curved.total
  const d = curved.nineDims
  const n = t.n

  ok('前置：n>0 且 nineDims 存在', n > 0 && !!d, `n=${n} nineDims=${!!d}`)

  // C1 四桶之和 == n
  const frSum = d.firstRank['1'] + d.firstRank['2-5'] + d.firstRank['6-k'] + d.firstRank.miss
  ok('C1 firstRank 四桶之和 == n', frSum === n, `和=${frSum} n=${n}`)
  ok('C1b 输出里自带的 sumCheck 与 n 一致', d.firstRank.sumCheck === n, `sumCheck=${d.firstRank.sumCheck}`)
  // C1c：**每桶都得有样本**。只验「和 == n」有盲区——删掉一个桶、把题并进邻桶，
  // 和依然对，判据照样绿。第一版探针就栽在这里（变异 M1 没红）。
  const frBuckets = ['1', '2-5', '6-k', 'miss']
  const nonEmpty = frBuckets.filter((b) => d.firstRank[b] > 0)
  ok(
    'C1c firstRank 四桶至少 3 桶非空（切分逻辑真被走到）',
    nonEmpty.length >= 3,
    `非空桶=${nonEmpty.join(',') || '无'} 全桶=${JSON.stringify(frBuckets.map((b) => [b, d.firstRank[b]]))}`,
  )
  // C1d/C1e：**每个可能非空的桶都得有样本**。
  // 陷阱：`#6-k` 的区间是 5 ≤ best < K。当 K ≤ 5 时这是**空区间**，天然为 0，
  // 拿它当「必须有样本」的判据本身就是错的（本探针 K=5 时正是如此）。
  // 所以先算出「结构上可能非空」的桶，只对它们要求非空。
  const frPossible = frBuckets.filter((b) => {
    if (b === '1') return true // best === 0 恒可能
    if (b === '2-5') return K > 2 // 1 ≤ best < 5 且 best < K
    if (b === '6-k') return K > 5 // 5 ≤ best < K
    return true // miss 恒可能
  })
  ok(
    'C1d firstRank 每个可能非空的桶都有样本',
    frPossible.every((b) => d.firstRank[b] > 0),
    `可能非空=${frPossible.join(',')} k=${K} 实况=${JSON.stringify(frBuckets.map((b) => [b, d.firstRank[b]]))}`,
  )
  // C1e：相邻两桶不得恒等——若分桶表达式被合并成一个累加目标，两桶计数会完全一样。
  // 同样只在两桶都可能非空时才有意义（K=5 时 #6-k 恒 0，#2-5 恒非 0，天然不等，判据无信息量）。
  const comparable = frPossible.includes('2-5') && frPossible.includes('6-k')
  ok(
    'C1e #2-5 与 #6-k 未合并到一个累加目标',
    !comparable || d.firstRank['2-5'] !== d.firstRank['6-k'],
    `#2-5=${d.firstRank['2-5']} #6-k=${d.firstRank['6-k']} 可比=${comparable} k=${K}`,
  )

  // C2：waste 与 overflow 是「逐题 |1 - hits/k| 的平均」按方向拆开的两半。
  // 口径铁律：这两半之和 == 逐题绝对偏差的平均（**不是** |1 - 平均取回/k|，那是先平均后取绝对值，
  // Jensen 不等式下与先取绝对值再平均不相等——本探针第一版就栽在这里）。
  // 可判据的方式：两半都非负，且「净偏差」= overflow - waste 必须与平均取回同号：
  //   waste>0 说明多数题没填满（avgRetrieved<K 的题多），overflow>0 说明多数题交了多的。
  // 这里断言三条能锁死方向与量级的关系。
  ok(
    'C2a waste 与 overflow 都非负',
    d.wasteRate >= 0 && d.overflowRate >= 0,
    `waste=${d.wasteRate} overflow=${d.overflowRate}`,
  )
  ok(
    'C2b waste>0 当且仅当平均取回<K 的题存在',
    !(d.wasteRate > 0) || t.avgRetrieved < K || d.overflowRate > 0,
    `waste=${d.wasteRate} avgRetrieved=${t.avgRetrieved} k=${K}`,
  )
  ok(
    'C2c depth>k 时平均取回必须 >k 且 overflow 记到了量',
    DEPTH <= K || (t.avgRetrieved > K && d.overflowRate > 0),
    `avgRetrieved=${t.avgRetrieved} overflow=${d.overflowRate} depth=${DEPTH} k=${K}`,
  )

  // C3 depth > k 时 overflow > 0
  ok('C3 depth>k 时 overflow > 0', d.overflowRate > 0, `overflow=${d.overflowRate} depth=${DEPTH} k=${K}`)

  // C4 slice 三档之和 == n
  const slSum = d.slice.early.n + d.slice.mid.n + d.slice.late.n
  ok('C4 slice 三档 n 之和 == n', slSum === n, `和=${slSum} n=${n}`)
  // C4b：**三档都得有样本**。只验「和 == n」有盲区——全落 early 档时和也等于 n，
  // 但三档切分根本没工作（变异 M5 就是这样逃过去的）。
  const slBands = ['early', 'mid', 'late']
  ok(
    'C4b slice 三档都有样本（时间切分真在工作）',
    slBands.every((b) => d.slice[b].n > 0),
    `全档=${JSON.stringify(slBands.map((b) => [b, d.slice[b].n]))}`,
  )
  // C4c：三档的 n 不能完全相等——说明不是把同一批题复制三份（分档没在分）
  ok(
    'C4c slice 三档 n 不全相等（排除同一批题被重复计入）',
    !(d.slice.early.n === d.slice.mid.n && d.slice.mid.n === d.slice.late.n && n > 3),
    `early=${d.slice.early.n} mid=${d.slice.mid.n} late=${d.slice.late.n}`,
  )

  // C5 hops 三桶之和 == n
  const hpSum = d.hops.h1.n + d.hops.h2.n + d.hops.h3.n
  ok('C5 hops 三桶 n 之和 == n', hpSum === n, `和=${hpSum} n=${n}`)

  // C6 cross + single == n
  const csSum = d.crossSession.n + d.crossSession.singleN
  ok('C6 cross + single == n', csSum === n, `和=${csSum} n=${n}`)

  // C7 kCurve 单调不减，且 @k==K 等于 hitAt[K]
  const curveKeys = Object.keys(d.kCurve)
    .map(Number)
    .sort((a, b) => a - b)
  let mono = true
  for (let i = 1; i < curveKeys.length; i += 1) {
    if (d.kCurve[curveKeys[i]] < d.kCurve[curveKeys[i - 1]] - 1e-9) mono = false
  }
  ok('C7a kCurve 单调不减', mono, `keys=${curveKeys.join(',')}`)
  ok(
    'C7b kCurve@K == hitAt[K]',
    near(d.kCurve[K] ?? -1, t.hitAt[String(K)] ?? -2, 1e-9),
    `kCurve@${K}=${d.kCurve[K]} hitAt=${t.hitAt[String(K)]}`,
  )

  // C8 allHit <= hit
  ok('C8 allHitAtK <= hitAt[K]', d.allHitAtK <= (t.hitAt[String(K)] ?? 0) + 1e-9, `all=${d.allHitAtK} hit=${t.hitAt[String(K)]}`)

  // C9 每桶 allHit <= hit
  let hopsOk = true
  for (const h of ['h1', 'h2', 'h3']) {
    if (d.hops[h].allHitAtK > d.hops[h].hitAtK + 1e-9) hopsOk = false
  }
  ok('C9 每个 hop 桶 allHitAtK <= hitAtK', hopsOk, JSON.stringify(d.hops))

  // C10 加层不改老口径：六个老读数逐位相同
  const same = ['hitAt', 'mrr', `recallAt${K}`, 'avgRetrieved', 'emptyRate'].every((key) => {
    const a = JSON.stringify(t[key])
    const b = JSON.stringify(plain.total[key])
    return a === b
  })
  ok('C10 --curve 与默认的六个老读数逐位相同', same, `curve=${JSON.stringify(t.hitAt)} plain=${JSON.stringify(plain.total.hitAt)}`)

  // 额外守门：n 在两种模式下必须相等（加层不许改变题集）
  ok('C11 --curve 与默认的 n 相同', t.n === plain.total.n, `curve n=${t.n} plain n=${plain.total.n}`)

  /* ── C13：V4「提示不拦等于没拦」的文面守门 ───────────────────────────
   * 光有 DIAG 这个布尔量不算数：`(诊断口径)` 前缀如果哪天被删掉，读数照出、
   * 表格照抄，而上面所有算术断言**全都还是绿的**（它们只看数、不看文面）。
   * 这一条直接去读**给人看的那几行**（非 --json 输出），锁死三件事：
   *   C13a depth>k 时诊断标记必须出现，且至少 3 行带它（recall / 平均取回 / 空位浪费 …）
   *   C13b depth>k 时口径行必须写出 depth= 与 k=，读者能看见两个口径不同
   *   C13c depth==k 时**不许**出现诊断标记（正口径被污染同样是错的）
   * 变异 M11（把 pre 恒置为空串）会直接打红 C13a。
   */
  const textOf = (extra) => {
    const r = spawnSync(
      process.execPath,
      [join(root, 'tools/bench-locomo.mjs'), `--data=${dataPath}`, ...extra],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
    )
    return ((r.stdout || '') + (r.stderr || '')).replace(/^\uFEFF/, '')
  }
  const MARK = '(诊断口径)'
  const diagText = textOf(['--curve', `--k=${K}`, `--depth=${DEPTH}`])
  const diagLines = diagText.split(/\r?\n/).filter((l) => l.includes(MARK))
  ok(
    'C13a depth>k 时诊断标记必须出现在读数行里（至少 3 行）',
    DEPTH <= K || diagLines.length >= 3,
    `带标记的行数=${diagLines.length}（depth=${DEPTH} k=${K}）`,
  )
  ok(
    'C13b depth>k 时口径行同时写出 depth= 与 k=',
    DEPTH <= K || (diagText.includes(`depth=${DEPTH}`) && diagText.includes(`k=${K}`)),
    `含 depth=${DEPTH}: ${diagText.includes(`depth=${DEPTH}`)}；含 k=${K}: ${diagText.includes(`k=${K}`)}`,
  )
  const flatText = textOf(['--curve', `--k=${K}`, `--depth=${K}`])
  ok(
    'C13c depth==k 时不得出现诊断标记（正口径不许被标记污染）',
    !flatText.includes(MARK),
    `depth=k 输出里出现了 ${flatText.split(MARK).length - 1} 次 ${MARK}`,
  )

  /* ── 大 K 单验：#6-k 分桶分支 ─────────────────────────────────────────
   * k=5 时 `#6-k` 区间（5 ≤ best < K）是空集，那条分支永远走不到，
   * 于是「把 #2-5 并进 #6-k」这种变异在 k=5 下完全隐形（实测 M1/M7 漏网）。
   * 这里用 k=20 重跑一次，专验 #6-k 非空且与邻桶不等。
   */
  const big = run(['--curve', `--k=${BIG.k}`, `--depth=${BIG.depth}`])
  if (!big || !big.nineDims) {
    ok('C12 大 K 口径能跑通', false, '子进程失败或没有 nineDims')
  } else {
    const bd = big.nineDims
    const bfr = bd.firstRank
    const bn = big.total.n
    ok('C12 大 K 下四桶之和 == n', bfr['1'] + bfr['2-5'] + bfr['6-k'] + bfr.miss === bn, `和=${bfr['1'] + bfr['2-5'] + bfr['6-k'] + bfr.miss} n=${bn}`)
    ok(
      'C12b 大 K 下 #6-k 桶非空（5 ≤ best < 20 的分支真被走到）',
      bfr['6-k'] > 0,
      `#6-k=${bfr['6-k']} 全桶=${JSON.stringify([bfr['1'], bfr['2-5'], bfr['6-k'], bfr.miss])}`,
    )
    ok(
      'C12c 大 K 下 #6-k 桶与 miss 桶都不为空（两条分支各自有样本）',
      bfr['6-k'] > 0 && bfr.miss > 0,
      `#6-k=${bfr['6-k']} miss=${bfr.miss}`,
    )
    ok(
      'C12d 大 K 下 #2-5 桶也不为空（中段两桶同时有样本，说明边界在两个不同位置）',
      bfr['2-5'] > 0,
      `#2-5=${bfr['2-5']} 全桶=${JSON.stringify([bfr['1'], bfr['2-5'], bfr['6-k'], bfr.miss])}`,
    )
    // C12e：**分桶与 depth 无关**。四桶判据是「名次是否落在 1 / 2-5 / 5..K-1 / 出局」，
    // 只看名次与 K 的关系，跟「向引擎要了多少条」无关。
    // 所以 depth=k 与 depth>k 两次跑的 firstRank 必须**完全一致**。
    // 这条能抓住「丢掉上界 best < K」的变异（M7）：depth>k 时它会把 best≥K 的题错算进 #6-k，
    // 而 depth=k 时 hits 里没有那些题，分桶不变 → 两次结果出现差异，红了。
    const kOnly = run(['--curve', `--k=${BIG.k}`, `--depth=${BIG.k}`])
    if (!kOnly || !kOnly.nineDims) {
      ok('C12e depth=k 与 depth>k 的 firstRank 一致', false, 'depth=k 那一路没跑通')
    } else {
      const a = big.nineDims.firstRank
      const b = kOnly.nineDims.firstRank
      const sameBuckets = ['1', '2-5', '6-k', 'miss'].every((x) => a[x] === b[x])
      ok(
        'C12e depth=k 与 depth>k 的 firstRank 四桶完全一致（分桶只依赖名次与 k）',
        sameBuckets,
        `depth>k=${JSON.stringify([a['1'], a['2-5'], a['6-k'], a.miss])} depth=k=${JSON.stringify([b['1'], b['2-5'], b['6-k'], b.miss])}`,
      )
    }
  }

  /* ── C14 recall 口径：命中条数必须进分子 ──────────────────────────────
   * 0.36.0 及以前的写法是 `best >= 0 ? 1 / gold.length`：只要命中一条就记 1/|gold|，
   * 命中几条根本没参与。于是 gold 五条命中四条也记 1/5，报出来的 recall 比 hitAny 还低，
   * 既不是 recall（命中条数/金标条数）也不是 hitAny（0 或 1）。
   * PLAN-SCORE.md:77 把它写成「多跳题按『任一条进池』算」，可按那个定义该记 1 ——
   * 文档与实现一直对不上，读数（gold2+ 0.3212）也就没有可解释的含义。
   * 语料里那 3 道「gold3probe* 金标三条全进榜」的题就是为了让两个口径分叉：
   * 真口径记 1.0，旧口径记 1/3。公式一旦被改回去，C14c 立刻红。
   */
  const rNew = t[`recallAt${K}`]
  const rOld = t[`recallOldAt${K}`]
  ok(
    'C14 recall@K 与旧口径都出现在 total 里',
    typeof rNew === 'number' && typeof rOld === 'number',
    `new=${rNew} old=${rOld}`,
  )
  ok(
    'C14b 旧口径恒不高于真口径（命中条数 ≥「至少命中一条」，同除以 |gold|）',
    typeof rNew === 'number' && typeof rOld === 'number' && rOld <= rNew + 1e-9,
    `old=${rOld} new=${rNew}`,
  )
  ok(
    'C14b2 聚合上真口径也严格更高（不含分母一致的单金标题）',
    typeof rNew === 'number' && typeof rOld === 'number' && rNew > rOld,
    `new=${rNew} old=${rOld}`,
  )
  {
    // 逐题取证比聚合值硬：语料里那 3 道 gold3probe 题，金标三条全部落在前 K 名。
    // 手算真 recall = 3/3 = 1.0、旧口径 = 1/3 —— 差 0.6667，比任何聚合噪声都大。
    // 上一版这条用聚合值判（差 > 0.05），实测只有 0.0405：语料里单金标题占绝大多数，
    // 它们的两个口径本来就相等，把差距摊薄了。所以改成题目级。
    let rowsArr = []
    try {
      rowsArr = JSON.parse(readFileSync(rowsPath, 'utf8')).rows ?? []
    } catch {
      rowsArr = []
    }
    const hit3 = rowsArr.filter((r) => String(r.q).startsWith('gold3probe'))
    const topOf = (r) => (r.ids ?? []).slice(0, K)
    const hitsOf = (r) => (r.gold ?? []).filter((g) => topOf(r).includes(g)).length
    const all3In = hit3.length > 0 && hit3.every((r) => (r.gold ?? []).length === 3 && hitsOf(r) === 3)
    ok(
      'C14c 三条金标全进榜的题逐题核对：gold=3 且前 K 名命中 3 条',
      all3In,
      hit3.length === 0
        ? 'rows 里找不到 gold3probe 题（--rows 没写出来？）'
        : hit3.map((r) => `${r.q}: gold=${(r.gold ?? []).length} 命中=${hitsOf(r)}`).join(' | '),
    )
    const realAvg = hit3.length ? hit3.reduce((s, r) => s + hitsOf(r) / ((r.gold ?? []).length || 1), 0) / hit3.length : 0
    const oldAvg = hit3.length
      ? hit3.reduce((s, r) => s + ((r.rank ?? -1) >= 0 ? 1 / ((r.gold ?? []).length || 1) : 0), 0) / hit3.length
      : 0
    ok(
      'C14c2 同一批题两个口径分叉（真 1.0 vs 旧 1/3，差 > 0.6）',
      hit3.length > 0 && realAvg - oldAvg > 0.6,
      `真=${realAvg.toFixed(4)} 旧=${oldAvg.toFixed(4)} 差=${(realAvg - oldAvg).toFixed(4)} 题数=${hit3.length}`,
    )
    // C14c3：**逐题手算的值必须等于 bench 自己报出来的聚合值**。
    // 这条才是抓「公式被改回去」的主判据：变异回 `1/|gold|` 时手算仍是真口径，
    // 而 total 变成旧口径，两者对不上就红。上一版只算子集分叉（手算 vs 手算），
    // 恒成立、抓不到任何变异——记在这里免得再写一次这种假判据。
    const rowsTruth = rowsArr.length
      ? rowsArr.reduce((s, r) => s + hitsOf(r) / ((r.gold ?? []).length || 1), 0) / rowsArr.length
      : 0
    ok(
      'C14c3 逐题手算的真 recall 平均值 == total.recall@K（输出与取证同一份数据）',
      rowsArr.length > 0 && Math.abs(rowsTruth - rNew) <= 1e-4,
      `手算=${rowsTruth.toFixed(6)} 输出=${rNew} 行数=${rowsArr.length} n=${t.n}`,
    )
  }
  ok(
    'C14d 真口径不超过 hitAny（recall ≤ hit@K 恒成立）',
    typeof rNew === 'number' && rNew <= (t.hitAt[String(K)] ?? 0) + 1e-9,
    `recall=${rNew} hit@${K}=${t.hitAt[String(K)]}`,
  )
  {
    const g2 = curved.byGoldCount['gold2+']
    ok(
      'C14e gold2+ 的真 recall 也在 [>0, hitAt] 区间内',
      !!g2 && g2[`recallAt${K}`] > 0 && g2[`recallAt${K}`] <= g2[`hitAt${K}`] + 1e-9,
      g2 ? `recall=${g2[`recallAt${K}`]} hit=${g2[`hitAt${K}`]} old=${g2[`recallOldAt${K}`]}` : '没有 gold2+ 档',
    )
  }
  {
    // C15：bench 的 union 实验必须把 `k` / `extra` 交给 provider，与生产同形。
    // 不显式给 `--rerank-cfg-pool` 时 provider 默认不截断，这两个参数不影响读数；
    // 但实验者一旦把 `cfgPool` 钉在 40，少了 `extra` 就会把并集候选裁掉——
    // 那时 `--union=dense` 会变成“并集进了候选、却没进 CE”的假实验。这条静态断言
    // 不需要模型，专门守“未来又有人把接线改回去”。
    const benchSrc = readFileSync(join(root, 'tools', 'bench-locomo.mjs'), 'utf8')
    ok(
      'C15 bench rerank 调用同时传 k 与 extra（显式 cfgPool 时并集候选仍能被 CE 打分）',
      benchSrc.includes('k: K, extra: unionIds.length'),
      '缺少 `k: K, extra: unionIds.length`，显式 cfgPool 下 union 读数会变成假绿',
    )
    ok(
      'C15b bench 有并集缺分守卫',
      benchSrc.includes('条并集候选没有 CE 分'),
      '缺少 provider 返回后的并集缺分告警',
    )
    ok(
      'C16 bench 的 --union=dense 在稠密未就绪时默认失败（不静默退化为纯 CE）',
      benchSrc.includes("if (UNION === 'dense' && UNION_STRICT && DENSE_STATE !== 'ready')") && benchSrc.includes('process.exit(3)'),
      '缺少 UNION_STRICT 早退，稠密没就绪时会安静地跑成纯 CE 并集假实验',
    )
    // C17：不只读源码。真的把稠密关掉跑一次，进程必须以 3 退出；
    // 否则「注释里写了守门、运行起来照跑」这种假绿还会漏过去。
    const strictRun = spawnSync(
      process.execPath,
      [join(root, 'tools/bench-locomo.mjs'), `--data=${dataPath}`, '--union=dense', '--limit=1'],
      { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, timeout: 120_000, env: { ...process.env, MEOW_DENSE: '0' } },
    )
    ok(
      'C17 稠密关闭时 --union=dense 真的以退出码 3 拒绝运行',
      strictRun.status === 3 && `${strictRun.stderr || ''}`.includes('稠密未就绪'),
      `退出码=${strictRun.status} stderr=${(strictRun.stderr || '').slice(0, 200)}`,
    )
  }
} finally {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    /* 临时目录删不掉不影响判定 */
  }
}

console.log(`\n结果：${fails.length === 0 ? 'ALL PASS' : `${fails.length} FAILED`}（PASS ${pass}）`)
if (fails.length > 0) {
  for (const f of fails) console.log(`  - ${f}`)
  process.exit(1)
}
