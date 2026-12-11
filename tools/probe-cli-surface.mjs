#!/usr/bin/env node
/**
 * probe-cli-surface —— CLI 参数面自洽（静态扫描，不启动引擎）
 *
 * 判据四条，都指向同一类事故：**功能写了，用户用不了**。
 *
 *   S1 代码读到的参数，必须在 KNOWN 白名单里。
 *      漏登记的后果不是报错，而是 `--新参数 值` 被 parseArgv 判成「不认识的参数」，
 *      吞掉值退 2（用户看到的是「--xxx 不认识，最接近的是 …」），功能形同不存在。
 *
 *   S2 KNOWN 里的键必须真被用到（源码出现 ≥2 次：表里 1 次 + 使用处 ≥1）。
 *      只出现在表里的键是死键：用户传了它，CLI 收下、什么也不做——比报错更难查。
 *
 *   S3 HELP 里宣传的 `--x` 必须都在 KNOWN 里。
 *      这条防的是反向漂移：帮助文本先写了新参数，代码还没登记，用户照抄就退 2。
 *      `systemd --user` 这类外部命令自带的参数走 ALLOW_HELP_ONLY 白名单，逐条写理由。
 *
 *   S4 KNOWN 的每个键都必须在 HELP 里以 `--键` 的形式露面。
 *      这是 S3 的反面，也是可用性缺口：参数收得下、代码也真读，但帮助里一个字没有，
 *      用户只能靠猜或翻源码。与 S2 的分工——S2 管「传了没人接」，S4 管「接了没人知」。
 *      确实不该宣传的内部键走 ALLOW_KNOWN_ONLY 白名单，逐条写理由。
 *
 * 只读文件，不 spawn 子进程，百毫秒级；适合挂在 check-all 里。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { root as ROOT } from './_root.mjs'

const SRC_PATH = join(ROOT, 'bin', 'macro-memory.mjs')
const src = readFileSync(SRC_PATH, 'utf8')

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) pass += 1
  else fail += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

/** 取出 `const X = new Set([...])` 里的字符串字面量 */
function setBlock(name) {
  const m = src.match(new RegExp(`const ${name} = new Set\\(\\[([\\s\\S]*?)\\]\\)`))
  if (!m) throw new Error(`源码里找不到 const ${name} = new Set([...])`)
  return m[1]
}
const literals = (text) => [...text.matchAll(/'([^']+)'/g)].map((m) => m[1])

const booleanKeys = literals(setBlock('BOOLEAN'))
const knownKeys = [...new Set([...literals(setBlock('KNOWN')), ...booleanKeys])]
const known = new Set(knownKeys)

// ── S1：代码读到的键 ⊆ KNOWN ──────────────────────────────
const readKeys = new Map()
const note = (k) => readKeys.set(k, (readKeys.get(k) ?? 0) + 1)
for (const m of src.matchAll(/\bargs\.([A-Za-z][A-Za-z0-9-]*)/g)) note(m[1])
for (const m of src.matchAll(/\bargs\['([^']+)'\]/g)) note(m[1])
// 辅助函数形态：cliNumber(args, 'content-max', …) / cliBool(args, 'expand')。
// 只认名单里的辅助：泛化成 `f(args, 'x')` 会把 writeAgentsFiles(args, 'init') 这种
// 「第二个参数是命令名」的分发调用一起抓进来，误报成漏登记参数。
const HELPERS = ['cliNumber', 'cliBool']
for (const m of src.matchAll(new RegExp(`\\b(?:${HELPERS.join('|')})\\(\\s*args\\s*,\\s*'([^']+)'`, 'g'))) note(m[1])
readKeys.delete('_')
readKeys.delete('__unknown')

// 辅助名单自检：源码里每个 `function cliXxx(...)` 都得在 HELPERS 里，
// 否则新加的辅助函数读的参数不会被 S1 扫到，判据就成了摆设。
const declaredHelpers = [...src.matchAll(/function (cli[A-Za-z]+)\s*\(/g)].map((m) => m[1])
const uncoveredHelpers = declaredHelpers.filter((n) => !HELPERS.includes(n))
check(
  'S0 参数辅助函数都在扫描名单里（新增 cli* 辅助要同步 HELPERS）',
  uncoveredHelpers.length === 0,
  uncoveredHelpers.length ? `未覆盖：${uncoveredHelpers.join(', ')}` : `辅助：${declaredHelpers.join(' / ')}`,
)

const leaked = [...readKeys.keys()].filter((k) => !known.has(k)).sort()
check(
  'S1 代码读到的参数都在 KNOWN 里（漏登记会让用户传了就被判未知）',
  leaked.length === 0,
  leaked.length ? `漏登记：${leaked.join(', ')}` : `读了 ${readKeys.size} 个键，全部已登记`,
)

// ── S2：KNOWN 的键都得真被用到 ────────────────────────────
// 数「表外」的出现次数：把 KNOWN / BOOLEAN 两段定义本身剔掉，再看有没有人引用。
const withoutTables = src.replace(setBlock('KNOWN'), '').replace(setBlock('BOOLEAN'), '')
const dead = knownKeys.filter((k) => {
  const escaped = k.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&')
  const re = new RegExp(`(?:args\\.${escaped}\\b|args\\['${escaped}'\\]|\\(\\s*args\\s*,\\s*'${escaped}'|--${escaped}\\b|'${escaped}'|\\\`${escaped}\\\`)`)
  return !re.test(withoutTables)
})
check(
  'S2 KNOWN 里没有死键（只在表里、谁来传都没人接）',
  dead.length === 0,
  dead.length ? `死键：${dead.join(', ')}` : `${knownKeys.length} 个键都有使用处`,
)

// ── S3：HELP 宣传的 `--x` ⊆ KNOWN ─────────────────────────
const ALLOW_HELP_ONLY = new Set([
  // `launchd / systemd --user / 计划任务`：--user 是 systemd 自己的参数，不是本 CLI 的
  'user',
])
const helpStart = src.indexOf('const HELP = `')
if (helpStart < 0) throw new Error('源码里找不到 const HELP = `')
const helpEnd = src.indexOf('`', helpStart + 'const HELP = `'.length)
const helpText = src.slice(helpStart + 'const HELP = `'.length, helpEnd)
const helpFlags = new Set(
  [...helpText.matchAll(/--([a-z][a-z0-9-]*)/g)]
    .map((m) => m[1])
    .filter((k) => k !== 'help' && !ALLOW_HELP_ONLY.has(k)),
)
const ghosts = [...helpFlags].filter((k) => !known.has(k)).sort()
check(
  'S3 帮助里宣传的参数都认（照抄帮助不该退 2）',
  ghosts.length === 0,
  ghosts.length ? `帮助有、实现没有：${ghosts.join(', ')}` : `帮助提到 ${helpFlags.size} 个参数，全部已登记`,
)

// ── S4：KNOWN 的键都得在帮助里露面 ────────────────────────
const ALLOW_KNOWN_ONLY = new Set([])
const undocumented = knownKeys.filter((k) => !ALLOW_KNOWN_ONLY.has(k) && !helpText.includes(`--${k}`)).sort()
check(
  'S4 KNOWN 的每个键都在帮助里出现过（能敲却查不到 = 等于没写文档）',
  undocumented.length === 0,
  undocumented.length ? `帮助里没有：${undocumented.join(', ')}` : `${knownKeys.length} 个键全在帮助里`,
)

// ── 汇总 ─────────────────────────────────────────────────
const total = pass + fail
if (fail === 0) {
  console.log(`\nALL PASS  probe-cli-surface：${total}/${total}`)
  process.exit(0)
}
console.log(`\n${pass} PASS / ${fail} FAIL  probe-cli-surface`)
process.exit(1)
