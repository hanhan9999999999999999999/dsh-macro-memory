#!/usr/bin/env node
/**
 * 版本号一次落全（0.35.1）。
 *
 * 为什么需要这一支：0.33.0 / 0.34.0 / 0.34.1 三次发版，`README.md` 的门面版本号一次都没改
 * ——「当前版本 **0.32.4**」在首页挂了整整三个版本。版本号分散在多个门面与基线文件里，靠记性必然漏；
 * 而对外门面写错版本号，读者看到的就是一句假话。所以把「哪些地方必须跟着动」写成数据，
 * 一处没中就不写盘（原子），改完把该跑的下一支也印出来。
 *
 * 用法：
 *   node tools/bump-version.mjs 0.36.0                 演练：逐条报命中，不写盘
 *   node tools/bump-version.mjs 0.36.0 --apply         真写盘
 *   node tools/bump-version.mjs --check                只校验现在是否一致（退出码即结论）
 *   node tools/bump-version.mjs 0.36.0 --apply --nebula 1.11.80
 *                                                      连融合引擎版本一起改（改完要重跑 manifest）
 *
 * 它不碰 CHANGELOG 正文：里程碑是给人读的判断，不是能抽出来的模板；但会校验新版本段已经存在
 * （标题必须是 `**x.y.z 里程碑**` 或 `**x.y.z 修复**`，`tools/probe-platform.mjs` 的 P21 认这两个词）。
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SEMVER = /^\d+\.\d+\.\d+$/

const argv = process.argv.slice(2)
const APPLY = argv.includes('--apply')
const CHECK = argv.includes('--check')
function usageFail(message) {
  console.error(message)
  console.error('用法：node tools/bump-version.mjs <插件 x.y.z> [--apply] [--nebula <引擎 x.y.z>] | --check')
  process.exit(1)
}
let nebulaVer = ''
let sawNebula = false
const positional = []
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i]
  if (arg === '--apply' || arg === '--check') continue
  if (arg === '--nebula') {
    if (sawNebula) usageFail('--nebula 只能出现一次')
    sawNebula = true
    const next = argv[i + 1]
    if (!SEMVER.test(next ?? '')) usageFail('--nebula 后面要紧跟独立的三段引擎版本号，例如 --nebula 1.11.80')
    nebulaVer = next
    i += 1
    continue
  }
  if (SEMVER.test(arg)) {
    positional.push(arg)
    continue
  }
  usageFail(`不认识的参数：${arg}`)
}
if (CHECK && (APPLY || sawNebula || positional.length > 0)) usageFail('--check 只核对当前主版本的九处版本号，不接受版本参数、--apply 或 --nebula')
if (!CHECK && positional.length !== 1) usageFail('要给出且只给出一个插件主版本号，例如 0.78.0')
const ver = positional[0] ?? ''

/** 每条规则：file、人读的 label、定位用的正则、以及怎么把命中的那一段换成新版本号。 */
const RULES = [
  {
    file: 'package.json',
    label: 'package.json 的 version',
    re: /"version": "\d+\.\d+\.\d+"/,
  },
  {
    file: 'lib/index.js',
    label: 'lib/index.js 的 export const version',
    re: /export const version = '\d+\.\d+\.\d+'/,
  },
  {
    file: 'tools/baselines.json',
    label: 'tools/baselines.json 的 version',
    re: /"version": "\d+\.\d+\.\d+"/,
  },
  {
    file: 'packaging/homebrew/macro-memory.rb',
    label: 'Homebrew formula 的 version',
    re: /version "\d+\.\d+\.\d+"/,
  },
  {
    file: 'README.md',
    label: 'README 首段「当前版本」',
    re: /当前版本 \*\*\d+\.\d+\.\d+\*\*/,
  },
  {
    file: 'README.md',
    label: 'README 门面表格的「版本」行',
    re: /\| 版本 \| \d+\.\d+\.\d+ \|/,
  },
  {
    file: 'README.en.md',
    label: 'README.en 首段「Current version」',
    re: /Current version \*\*\d+\.\d+\.\d+\*\*/,
  },
  {
    file: 'docs/README.md',
    label: 'docs/README 的「当前版本」',
    re: /^- 当前版本：`\d+\.\d+\.\d+`$/m,
  },
  {
    file: 'docs/EVAL-CLAIMS.md',
    label: 'EVAL-CLAIMS 健康基线行的版本列（倒数第二格，后面永远跟着复现命令）',
    // 这一行长这样：`| 健康基线 | 114 支 suite / **5,942 断言** / … | 2026-12-04 | 0.35.1 | `node tools/check-all.mjs` |`
    // 版本不一定是行尾，所以按列号改：倒数第二格。末尾那格是命令，别碰。
    re: /^\| 健康基线 \|.*\| \d+\.\d+\.\d+ \| `node tools\/check-all\.mjs` \|$/m,
    apply: (m, v) => m.replace(/ \| \d+\.\d+\.\d+ \| `node tools\/check-all\.mjs` \|$/, ` | ${v} | \`node tools/check-all.mjs\` |`),
  },
]

const NEBULA_RULE = {
  file: 'vendor/dsh-memory-nebula/package.json',
  label: '融合引擎 vendor/dsh-memory-nebula 的 version',
  re: /"version": "\d+\.\d+\.\d+"/,
}

const count = (s, re) => (s.match(new RegExp(re.source, re.flags.replace('g', '') + 'g')) ?? []).length
const swapDefault = (m, v) => m.replace(/\d+\.\d+\.\d+/, v)

/** 演练/落盘前先把所有文件读进来，任何一条对不上就整批不写。 */
function plan(rules, target) {
  const rows = []
  const files = new Map()
  for (const rule of rules) {
    const desired = rule.target ?? target
    const p = join(ROOT, rule.file)
    if (!existsSync(p)) {
      rows.push({ ...rule, state: 'missing', hits: 0 })
      continue
    }
    if (!files.has(rule.file)) files.set(rule.file, readFileSync(p, 'utf8'))
    const text = files.get(rule.file)
    const hits = count(text, rule.re)
    if (hits === 1) {
      // 正则命中不等于「已经对齐」：要按这条规则真的试改一次。
      // 不能只看命中串里有没有目标版本号——EVAL-CLAIMS 的长行正文里可能已经提到 0.56.2，
      // 但版本列还是 0.56.1；includes(target) 会把这一处误判成 already，版本列就漏改。
      const one = text.match(new RegExp(rule.re.source, rule.re.flags))[0]
      const applied = (rule.apply ?? swapDefault)(one, desired)
      rows.push({ ...rule, state: applied === one ? 'already' : 'change', hits })
    } else if (hits === 0 && text.includes(desired)) rows.push({ ...rule, state: 'already', hits })
    else rows.push({ ...rule, state: hits === 0 ? 'anchor-gone' : 'ambiguous', hits })
  }
  return { rows, files }
}

function write(rules, target) {
  const byFile = new Map()
  for (const rule of rules) {
    const desired = rule.target ?? target
    const p = join(ROOT, rule.file)
    const text = byFile.has(rule.file) ? byFile.get(rule.file) : readFileSync(p, 'utf8')
    const next = text.replace(new RegExp(rule.re.source, rule.re.flags), (m) => (rule.apply ?? swapDefault)(m, desired))
    byFile.set(rule.file, next)
  }
  for (const [file, text] of byFile) writeFileSync(join(ROOT, file), text)
  return [...byFile.keys()]
}

// ── --check：只看现状是否一致 ───────────────────────────────────────────────
if (CHECK) {
  const cur = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version
  const { rows } = plan(RULES, cur)
  const bad = rows.filter((r) => r.state !== 'already')
  for (const r of rows) {
    const ok = r.state === 'already'
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${r.label}${ok ? '' : `  （${r.state}，命中 ${r.hits}）`}`)
  }
  console.log(bad.length === 0 ? `\n版本号一致：${cur}` : `\n版本号不一致 ${bad.length} 处（当前 ${cur}）`)
  process.exit(bad.length === 0 ? 0 : 1)
}

const current = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version

const rules = [
  ...RULES.map((rule) => ({ ...rule, target: ver })),
  ...(nebulaVer ? [{ ...NEBULA_RULE, target: nebulaVer }] : []),
]
const { rows } = plan(rules, ver)
let bad = 0
for (const r of rows) {
  const tag = r.state === 'change' || r.state === 'already' ? 'OK  ' : 'FAIL'
  if (tag === 'FAIL') bad += 1
  const note =
    r.state === 'change'
      ? `命中 1 次 → ${r.target ?? ver}`
      : r.state === 'already'
        ? `已经是目标版本 ${r.target ?? ver}`
        : r.state === 'missing'
          ? '文件不存在'
          : r.state === 'anchor-gone'
            ? '找不到要改的那一处'
            : `命中 ${r.hits} 次，无法确定改哪个`
  console.log(`${tag}  ${r.label}  （${note}）`)
}

// CHANGELOG 里必须先有这一版的段，且标题叫得出「里程碑」或「修复」
const clPath = join(ROOT, 'docs', 'CHANGELOG.md')
const head = new RegExp(`> \\*\\*${ver.replace(/\./g, '\\.')} (?:里程碑|修复)\\*\\*`)
const hasHead = existsSync(clPath) && head.test(readFileSync(clPath, 'utf8'))
console.log(`${hasHead ? 'OK  ' : 'FAIL'}  CHANGELOG 有 ${ver} 段，标题含「里程碑」或「修复」`)
if (!hasHead) bad += 1

if (bad > 0) {
  console.log(`\n有 ${bad} 处对不上，一个文件都没写。先把 CHANGELOG 段和上面的锚点补齐再来。`)
  process.exit(1)
}
if (!APPLY) {
  console.log(`\n演练通过：${rules.length} 处都能改到。加 --apply 才写盘。`)
  process.exit(0)
}

const touched = write(rules, ver)
console.log(`\n已写盘 ${touched.length} 个文件：${touched.join('、')}`)
if (nebulaVer) console.log('引擎版本动了 → 必须跑 node tools/make-vendor-manifest.mjs 再同步两棵树')
console.log('下一步：node tools/doctor.mjs && node tools/check-all.mjs')
