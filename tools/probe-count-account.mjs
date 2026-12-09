#!/usr/bin/env node
// probe-count-account —— 断言账本普查（0.35.0）
//
// 背景：`check-all.mjs` 用 `countPass` 数**行首**的 `PASS|WARN`。0.34.1 之前有三支脚本
// 一条都没被数上，账本里静静记着 0：
//   · `tools/check-client-bundle.mjs` —— 11 条真断言，但打印时行首缩进两个空格；
//   · `tools/probe-empty-guard.mjs` —— 100 条真断言，但只在结尾打一行「N 通过 / M 失败」；
//   · `tools/check-yaml.mjs` —— 本机 profile 体检，本来就没有断言，故意不计账。
// 前两支是**漏账**：删掉一半断言也不会有人报红；第三支是故意的，但它原来连红都不会红。
//
// 本探针钉住四件：
//   ① 口径只有一份——`check-all.mjs` 里就那一条 `^(?:PASS|WARN)` 正则；
//   ② 两支漏过账的脚本现在都数得出真数，且与 `tools/baselines.json` 的 counts 一致、大于 0；
//   ③ 「0 条」不许再蒙混：凡是 counts 记 0 的条目，STEP 描述里必须写明「不记账」；
//   ④ 两种数不到的格式真的数不到（行首缩进、只有汇总行），而有 PASS 行的确实数得到。
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
// 根只从 _root.mjs 取（仓规：verify.mjs 的「根」那条钉着这一条）。
import { root as ROOT } from './_root.mjs'

let pass = 0
let fail = 0
const bad = []
const ok = (cond, msg, extra) => {
  if (cond) { pass++; console.log('PASS ' + msg); return }
  fail++
  bad.push(msg + (extra ? '  → ' + extra : ''))
  console.log('FAIL ' + msg + (extra ? '  → ' + extra : ''))
}
const eq = (a, b, msg) => ok(a === b, msg, `实际 ${JSON.stringify(a)} / 期望 ${JSON.stringify(b)}`)

/** 与 check-all 同一口径（探针里复制一份，第 ① 条就是钉「只有一份」）。 */
const countPass = (text) => (text.match(/^(?:PASS|WARN)/gm) ?? []).length

const CHECK_ALL = readFileSync(join(ROOT, 'tools', 'check-all.mjs'), 'utf8')
const BASE = JSON.parse(readFileSync(join(ROOT, 'tools', 'baselines.json'), 'utf8'))
const counts = BASE.counts ?? {}

// ── C1 口径只有一份：check-all 里就是这条正则，别处不许再写一套数法
{
  const n = (CHECK_ALL.match(/\/\^\(\?:PASS\|WARN\)\/gm/g) ?? []).length
  eq(n, 1, 'C1a check-all.mjs 里「行首 PASS|WARN」的正则恰好一处')
  ok(/const countPass = \(text\) => \(text\.match\(\/\^\(\?:PASS\|WARN\)\/gm\)/.test(CHECK_ALL), 'C1b countPass 就是这条正则的直接实现')
  ok(/多跑一支、少跑一支，合计就该跟着变/.test(CHECK_ALL) || /合计 \$\{/.test(CHECK_ALL), 'C1c 一致行按 base 累加（读得懂账本的人能看到合计从哪来）')
}

// ── C2 两支漏过账的脚本：现在数得出真数，且账本记的是同一个数
const measure = (rel) => {
  const r = spawnSync(process.execPath, [join(ROOT, rel)], { cwd: ROOT, encoding: 'utf8', timeout: 120000 })
  return { pass: countPass(String(r.stdout || '') + String(r.stderr || '')), code: r.status, out: String(r.stdout || '') }
}
for (const rel of ['tools/check-client-bundle.mjs', 'tools/probe-empty-guard.mjs']) {
  const got = measure(rel)
  ok(got.code === 0, `C2 跑得过：${rel}`, `exit ${got.code}`)
  ok(got.pass > 0, `C2 数得出断言：${rel}`, `实测 ${got.pass} 条（0 就是漏账）`)
  eq(got.pass, counts[rel], `C2 账本记的是真数：${rel}`)
}

// ── C3 故意不记账的那一支：真的一条 PASS 都不打，且它自己会红
{
  const rel = 'tools/check-yaml.mjs'
  const got = measure(rel)
  eq(got.pass, 0, 'C3a check-yaml 一行 PASS 都不打（不计账）')
  ok(got.code === 0, 'C3b 本机装配正常时 exit 0', `exit ${got.code}`)
  const src = readFileSync(join(ROOT, rel), 'utf8')
  ok(/不计入断言账本/.test(src), 'C3c 源码里写明「不计入断言账本」')
  ok(/process\.exit\(1\)/.test(src), 'C3d 装配不全时它会 exit 1（不记账不等于不报错）')
  ok(/本机没有 profile/.test(src), 'C3e 没有 profile 时说明后跳过，不在 CI 上制造假红')
}

// ── C4 「0 条」必须明写：counts 记 0 的条目，STEP 描述里要有「不记账」
{
  const desc = new Map()
  for (const m of CHECK_ALL.matchAll(/^\s*\['(tools\/[^']+\.mjs)',\s*'([^\n]*?)'\],?\s*$/gm)) desc.set(m[1], m[2])
  const zeros = Object.entries(counts).filter(([, v]) => Number(v) === 0).map(([k]) => k)
  const silent = zeros.filter((k) => desc.has(k) && !/不记账/.test(desc.get(k)))
  const outside = zeros.filter((k) => !desc.has(k))
  eq(silent.length, 0, 'C4a counts 记 0 的 STEP 都写了「不记账」', silent.join('，'))
  ok(outside.length === 0 || outside.every((k) => /verify\.mjs$/.test(k)), 'C4b 记 0 的都在这份清单里（verify.mjs 除外）', outside.join('，'))
  ok(/不记账/.test(desc.get('tools/check-yaml.mjs') ?? ''), 'C4c check-yaml 的 STEP 描述带「不记账」')
}

// ── C5 阴性 / 阳性对照：什么数得到、什么数不到
{
  eq(countPass('  PASS 缩进两格的断言\n'), 0, 'C5a 行首缩进的 PASS 数不到（check-client-bundle 的老写法）')
  eq(countPass('probe-x：100 通过 / 0 失败\n'), 0, 'C5b 只有汇总行的数不到（probe-empty-guard 的老写法）')
  eq(countPass('PASS a\nWARN b\nFAIL c\n'), 2, 'C5c 行首 PASS/WARN 数得到，FAIL 不算一条判定')
  eq(countPass('ALL PASS  probe-y：8/8\n'), 0, 'C5d 裸 ALL PASS 也不算（要断言就得逐条打）')
}

// ── C6 汇总口：增长时不许再说「一致」，且要同时报实测与基线
{
  ok(/grown\.length === 0 && unreported\.length === 0/.test(CHECK_ALL), 'C6a 只有没有增长、没有漏记账时才说「一致」')
  ok(/实测合计 \$\{actualTotal\} 条，基线合计 \$\{baseTotal\} 条/.test(CHECK_ALL), 'C6b 增长行同时报实测合计与基线合计')
}

console.log(`\nprobe-count-account：${pass} 通过 / ${fail} 失败`)
if (fail) {
  console.log('\n失败明细：')
  for (const b of bad) console.log('  · ' + b)
  process.exit(1)
}
console.log('断言账本成立：口径只有一份，漏过账的两支已计入真数，0 条必须写明「不记账」。')
