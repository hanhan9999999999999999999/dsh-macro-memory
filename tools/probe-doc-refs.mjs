#!/usr/bin/env node
/**
 * probe-doc-refs.mjs — 文档里「可以照着敲」的脚本引用，必须真能敲到。
 *
 * 为什么只扫代码块：文档里的路径有两种性质——
 *   · **可执行指引**：``` 块里的 `node tools/foo.mjs`，读者会直接复制粘贴；
 *   · **叙述性提及**：「这一轮删掉了 tools/probe-semantic.mjs」「不是 node tools/verify.mjs」，
 *     指的是当时存在过的东西、或者专门用来当反例。这些名字本来就不该存在。
 * 一把抓会把 20 处叙述判成红，真正该管的 179 处反而淹了——所以只认围栏块里的行。
 *
 * 判据四条（R1–R4）：
 *   R1 围栏块里引用的每个 tools/*.mjs 都存在。
 *   R2 根脚本（`node build.mjs` / `node verify.mjs` 这类不带目录的）也存在。
 *   R3 引用数地板：至少 100 处。正则写坏、目录读错、`docs/` 整个没读到，都会让缺口无声归零——
 *      这条让「什么都没查」和「什么都对」看起来不一样。
 *   R4 判别力自测：把一段假围栏块喂给同一个解析函数，必须报出缺失。
 *      没有这条，R1 的绿只说明「扫描器没崩」，不说明它还能抓到东西。
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { root as ROOT } from './_root.mjs'

let pass = 0
let fail = 0
const check = (name, ok, detail) => {
  if (ok) {
    pass++
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail++
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

/** 围栏块里的引用：`tools/x.mjs`（可带前置 `node`/`$`/反引号）与裸根脚本 `node x.mjs`。 */
const REF_RE = /(?:^|[\s`$])(?:node\s+)?(tools\/[A-Za-z0-9_.-]+\.mjs)/g
const ROOT_RE = /(?:^|[\s`$])node\s+([A-Za-z0-9_.-]+\.mjs)\b/g

/**
 * 纯函数：喂一段 markdown，返回 { checked, missing }。
 * R4 直接复用它，所以这里不许碰磁盘以外的状态（resolve 由调用方注入）。
 */
export function scanRefs(text, exists = (p) => existsSync(join(ROOT, p))) {
  const missing = []
  let checked = 0
  let fence = false
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fence = !fence
      continue
    }
    if (!fence) continue
    for (const m of line.matchAll(REF_RE)) {
      const p = m[1]
      if (p.includes('xxx')) continue
      checked++
      if (!exists(p)) missing.push(p)
    }
    for (const m of line.matchAll(ROOT_RE)) {
      const p = m[1]
      checked++
      if (!exists(p)) missing.push(p)
    }
  }
  return { checked, missing }
}

const DOCS = [
  'README.md',
  'AGENTS.md',
  ...(() => {
    try {
      return readdirSync(join(ROOT, 'docs')).filter((f) => f.endsWith('.md')).map((f) => `docs/${f}`)
    } catch {
      return []
    }
  })(),
].filter((f) => existsSync(join(ROOT, f)))

const bad = []
let checked = 0
for (const f of DOCS) {
  const r = scanRefs(readFileSync(join(ROOT, f), 'utf8'))
  checked += r.checked
  for (const p of r.missing) bad.push(`${f} → ${p}`)
}

check(
  'R1 围栏块里引用的脚本都存在（读者会直接复制粘贴）',
  bad.length === 0,
  bad.length ? `${bad.length} 处缺失：${bad.slice(0, 4).join('；')}${bad.length > 4 ? ' …' : ''}` : `${DOCS.length} 份文档里 ${checked} 处引用全部落地`,
)

const rootScripts = new Set()
for (const f of DOCS) {
  const text = readFileSync(join(ROOT, f), 'utf8')
  let fence = false
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) {
      fence = !fence
      continue
    }
    if (!fence) continue
    for (const m of line.matchAll(ROOT_RE)) rootScripts.add(m[1])
  }
}
const rootMissing = [...rootScripts].filter((p) => !existsSync(join(ROOT, p)))
if (rootScripts.size === 0) checked += 0
check(
  'R2 围栏块里 `node 根脚本.mjs` 都存在',
  rootMissing.length === 0,
  rootMissing.length ? `缺：${rootMissing.join(', ')}` : `${rootScripts.size} 个根脚本引用（build / verify / …）都在`,
)

check(
  'R3 引用数地板（扫描器坏掉时不许静默归零）',
  checked >= 100,
  `本趟扫到 ${checked} 处（地板 100）`,
)

const fixture = '```bash\nnode tools/__definitely_not_here__.mjs\nnode __no_root_script__.mjs\n```\n'
const fr = scanRefs(fixture, () => false)
check(
  'R4 判别力自测（假引用必须被报出来）',
  fr.missing.length === 2,
  fr.missing.length === 2 ? `两条假引用都报出：${fr.missing.join(', ')}` : `只报出 ${fr.missing.length} 条：${fr.missing.join(', ')}`,
)

console.log(fail === 0 ? `ALL PASS  probe-doc-refs：${pass}/${pass}` : `${pass} PASS / ${fail} FAIL  probe-doc-refs`)
process.exit(fail === 0 ? 0 : 1)
