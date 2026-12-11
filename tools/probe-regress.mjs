#!/usr/bin/env node
/*
 * [0.59.11] 分类回归与并发池：`--tag` / `--jobs` 一旦被改坏，最坏的结局不是红，而是「少跑一批却报绿」。
 *
 * 全量 150 支约 10 分钟，改一个面板文件也要等十分钟；于是 0.59.11 加了两件事：
 * ① `--tag=<分类>` 只跑这一块（组内并集 + 地基五支）；② `--jobs=N` 把这一块拆成 N 桶并发。
 *
 * 这两件事都属于「机制」，机制坏了没人会当场看见——它会静悄悄少跑、或者并发跑出来的
 * 结果和串行不一样。所以这一支不测业务，只测机制本身：
 *
 *   R1–R4  分组账对不对：150 支全部有归属、没有幽灵支、地基五支都在、别名指向真组；
 *   R5–R9  参数面：未知分类与四组互斥组合都必须退 2（宁可当面打回，也不静默跑全量）；
 *   R10–R11 出声：少跑就要说少跑了多少、这不是验收；并发要真并发（spawn + Promise.all）；
 *   R12–R13 两个踩过的坑：JSON 必须同步写 fd 1（管道会丢）、子进程不许给 cwd: root；
 *   R14   `--exact` 必须精确匹配（`--only` 是子串，分桶时会两支抢同一个桶）。
 *
 * 判据都指向源码里的一句话或一次真跑，红的时候能读出是哪一条坏了。
 */
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root } from './_root.mjs'

let pass = 0
let failed = 0
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail === '' ? '' : `  ${detail}`}`)
  if (ok) pass += 1
  else failed += 1
}
const read = (p) => readFileSync(join(root, p), 'utf8')
const src = read('tools/check-all.mjs')

/** 跑一次 check-all，只关心「退几」和「说了什么」；这些调用都在挑支之前就退出，几百毫秒。 */
const run = (...args) => {
  const r = spawnSync(process.execPath, ['tools/check-all.mjs', ...args], { cwd: root, encoding: 'utf8', timeout: 60_000 })
  return { code: r.status, out: `${r.stdout ?? ''}`, err: `${r.stderr ?? ''}` }
}

// ── R1–R4 分组账 ──────────────────────────────────────────────────────────
// STEPS 的条目有两种写法：单行 `['tools/probe-x.mjs', '说明']` 与多行（长说明会换行，
// `[` 后面直接是换行）。只按行首 `['` 找会漏掉后者——这里先切出 STEPS 块再跨行找。
// （verify.mjs 里同一条正则有同一个盲点，2026-12-11 一并修了。）
const sStart = src.indexOf('const STEPS = [')
const sEnd = src.indexOf('const GROUPS')
const stepsBlock = sStart >= 0 && sEnd > sStart ? src.slice(sStart, sEnd) : ''
const stepsList = [...stepsBlock.matchAll(/\[\s*'([^']+\.mjs)'/g)].map((m) => m[1])
const gStart = src.indexOf('const GROUPS = {')
const gEnd = src.indexOf('const ALWAYS = [')
const gBlock = gStart >= 0 && gEnd > gStart ? src.slice(gStart, gEnd) : ''
const groupNames = [...gBlock.matchAll(/^ {2}"([a-z]+)": \[/gm)].map((m) => m[1])
const groupFiles = new Set([...gBlock.matchAll(/"([^"]+\.mjs)"/g)].map((m) => m[1]))

check('R1 分区表存在且 STEPS 找得到', stepsList.length > 0 && groupNames.length > 0, `${stepsList.length} 支 / ${groupNames.length} 组`)

const uncovered = stepsList.filter((f) => !groupFiles.has(f))
check('R1b 每一支都有归属（并集覆盖 STEPS，少一支就等于「改这块永远不会跑到它」）', covered(stepsList), uncovered.join(',') || `${stepsList.length}/${stepsList.length}`)
function covered(list) {
  return list.every((f) => groupFiles.has(f))
}

const ghosts = [...groupFiles].filter((f) => !stepsList.includes(f))
check('R1c 没有幽灵支（组里点名了、STEPS 里没有：拼错名字就会静默少跑）', ghosts.length === 0, ghosts.join(',') || '0 个')

const aStart = src.indexOf('const ALWAYS = [')
const aEnd = aStart < 0 ? -1 : src.indexOf(']', aStart)
const always = aStart < 0 || aEnd < aStart ? [] : [...src.slice(aStart, aEnd).matchAll(/'([^']+\.mjs)'/g)].map((m) => m[1])
const alwaysMissing = always.filter((f) => !stepsList.includes(f))
check(
  'R2 地基支都在 STEPS 里（否则不带 --tag 时的「地基五支」全是空指针）',
  always.length >= 3 && alwaysMissing.length === 0,
  `${always.length} 支${alwaysMissing.length > 0 ? ` 缺 ${alwaysMissing.join(',')}` : ''}`,
)

const emptyGroups = groupNames.filter((name) => {
  const one = new RegExp(`^ {2}"${name}": \\[([\\s\\S]*?)\\n {2}\\]`, 'm').exec(gBlock)
  return one === null || !one[1].includes('.mjs')
})
check('R3 每组都非空（空组 = 选了它只跑地基，看起来像跑过）', groupNames.length > 0 && emptyGroups.length === 0, emptyGroups.join(',') || `${groupNames.length} 组都非空`)

const aliasBlock = (() => {
  const s = src.indexOf('const TAG_ALIAS = {')
  if (s < 0) return ''
  const e = src.indexOf('\n}', s)
  return src.slice(s, e < 0 ? s + 400 : e)
})()
const aliasNames = [...aliasBlock.matchAll(/([a-z]+):/g)].map((m) => m[1])
const aliasRefs = [...aliasBlock.matchAll(/'([a-z]+)'/g)].map((m) => m[1])
const aliasBad = aliasRefs.filter((a) => !groupNames.includes(a))
check(
  'R4 别名只指向真组（写错一个名字就等于「--tag=search 跑了半个库」）',
  aliasNames.length >= 1 && aliasBad.length === 0 && /all:\s*Object\.keys\(GROUPS\)/.test(aliasBlock),
  aliasBad.join(',') || `${aliasNames.join('/')} → ${aliasRefs.join('/')}`,
)

// ── R5–R9 参数面：该退 2 的必须退 2 ───────────────────────────────────────
{
  const r = run('--tag=nonsense')
  check(
    'R5 未知分类退 2 并列出可选（不许把拼错的分类当成全量悄悄跑一遍）',
    r.code === 2 && r.err.includes('没有这个名字的分类') && r.err.includes('nebula'),
    `exit=${r.code}`,
  )
}
{
  const r = run('--tag=nebula', '--only=probe-core')
  check('R6 --tag 与 --only 同时给要打回（选的是两件事，混着给只能靠猜）', r.code === 2 && r.err.includes('别同时给'), `exit=${r.code}`)
}
{
  const r = run('--exact=verify.mjs', '--tag=nebula')
  check('R7 --exact 不许与人挑的参数混用（它是并发池内部通道）', r.code === 2 && r.err.includes('内部参数'), `exit=${r.code}`)
}
{
  const r = run('--only=verify.mjs', '--update-baselines', '--jobs=2')
  check('R8 --jobs 不许与 --update-baselines 同时（并发记账会互相覆盖）', r.code === 2 && r.err.includes('互相覆盖'), `exit=${r.code}`)
}
{
  const r = run('--only=verify.mjs', '--json', '--jobs=2')
  check('R9 --jobs 不许与 --json 同时（stdout 只有一份，拼不出合法 JSON）', r.code === 2 && r.err.includes('stdout'), `exit=${r.code}`)
}

// ── R10–R11 出声与真并发 ─────────────────────────────────────────────────
check(
  'R10 分类跑必须说清「跑了什么、跳过了几支、这不是验收」',
  src.includes('分类跑：--tag=') && src.includes('跳过 ${') && src.includes('这不是验收'),
)
check(
  'R11 并发是真并发（spawn + Promise.all + 每桶独立 --exact）',
  /\bspawn\(/.test(src) && src.includes('Promise.all(') && src.includes('`--exact=${'),
)
check('R11b 并发跑完要报墙钟与串行基线（不说省了多少，就没人知道该不该用）', src.includes('墙钟 ${wall}s') && src.includes('串行基线约'))

// ── R12–R14 三个踩过的坑 ──────────────────────────────────────────────────
// 坑①：子进程的 console.log 走管道，紧跟的 process.exit() 会把没 flush 的 JSON 整份丢掉
//      ——第一次并发跑，三个桶全都「没交出 JSON」。同步写 fd 1 才不会丢。
check('R12 JSON 同步写 fd 1（管道 + process.exit 会把没 flush 的 JSON 吞掉）', /writeFileSync\(\s*\n\s*1,/.test(src) && src.includes(") + '\\n',"))

// 坑②：verify.mjs 有一条判据叫「check-all 用中性 cwd 跑每一支（不替被检查者补环境）」。
//      并发池里写 `cwd: root` 直接把它顶红——自己给自己补环境，测出来的绿是假的。
//      判据先剥掉两种注释：check-all 里恰好用 `cwd: root` 讲这条坑（块注释一处、行注释一处）。
const srcNoComment = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
check(
  'R13 跑子进程不许写死 cwd: root（verify 的「中性 cwd」判据会当场红）',
  !/cwd:\s*root/.test(srcNoComment) && src.includes('cwd: process.cwd()'),
)

// 坑③：`--only` 是子串匹配，`verify.mjs` 会连 `probe-verify.mjs` 一起选中；分桶时两支抢同一桶，
//      墙钟与断言数都会对不上。`--exact` 只认完全相同的文件名。
check('R14 --exact 精确匹配（--only 的子串语义会把一支塞进两个桶）', src.includes('exact.includes(file)') && src.includes("opt('exact')"))

check('R14b --jobs 默认 1：不写这个参数时行为与 0.59.10 完全一样', src.includes("opt('jobs') ?? '1'") && src.includes('jobs > 1'))
check('R14c 没回来的支当红处理（桶挂了不许让它悄悄消失）', src.includes('并发池：这一支没有返回'))
check('R14d 并发池每桶有超时墙（串行路径每支都有 timeout: budget，并发不能没有——卡死会永远挂住）', src.includes('budgetOf') && src.includes("child.kill('SIGKILL')") && src.includes('killed ? -1 : code'))

console.log(`\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}  ${pass} 条`)
if (failed > 0) process.exitCode = 1
