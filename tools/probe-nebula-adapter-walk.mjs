import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const host = join(root, 'vendor/dsh-memory-nebula/lib/host')
const walk = await import(pathToFileURL(join(host, 'adapters/util.js')).href)
const notes = await import(pathToFileURL(join(host, 'adapters/notes.js')).href)
const adapters = await import(pathToFileURL(join(host, 'adapters/index.js')).href)

let passed = 0
let failed = 0
function check(label, ok, detail) {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`)
  }
}

const dir = mkdtempSync(join(tmpdir(), 'nebula-walk-probe-'))
try {
  let fixture = 0
  const makeDir = (files) => {
    const base = join(dir, `case-${++fixture}`)
    mkdirSync(base, { recursive: true })
    for (const [name, text] of files) {
      const file = join(base, name)
      mkdirSync(join(file, '..'), { recursive: true })
      writeFileSync(file, text)
    }
    return base
  }
  const stat = {}
  const scanWalk = (base, maxFiles) => {
    Object.keys(stat).forEach((key) => delete stat[key])
    const files = walk.walkFiles(base, { exts: ['.md'], maxFiles, maxDepth: 2, stats: stat })
    return { files, ...stat }
  }

  const exact = makeDir([
    ['a.md', '# A'], ['b.md', '# B'], ['c.md', '# C'],
    ['ignored.txt', 'text'], ['.hidden/d.md', '# D'], ['node_modules/e.md', '# E'],
  ])
  const atCap = scanWalk(exact, 3)
  check('P665a 恰好读完上限内的全部匹配文件，不标截断', atCap.files.length === 3 && atCap.scanned === 3 && atCap.truncated === false, `files=${atCap.files.length} scanned=${atCap.scanned} truncated=${atCap.truncated}`)

  const below = makeDir([['a.md', '# A'], ['b.md', '# B']])
  const under = scanWalk(below, 3)
  check('P665b 少于上限：照常读完全部并保持未截断', under.files.length === 2 && under.scanned === 2 && under.truncated === false, `files=${under.files.length} truncated=${under.truncated}`)

  const over = makeDir([['a.md', '# A'], ['b.md', '# B'], ['c.md', '# C'], ['d.md', '# D']])
  const beyond = scanWalk(over, 3)
  check('P665c 确有第四个匹配文件：只读三个并报告截断', beyond.files.length === 3 && beyond.scanned === 3 && beyond.truncated === true, `files=${beyond.files.length} truncated=${beyond.truncated}`)

  const deep = makeDir([['a.md', '# A'], ['one/b.md', '# B'], ['one/two/three/c.md', '# C']])
  const depthCapped = scanWalk(deep, 2)
  check('P665d 超出深度的文件不算被数量上限截断', depthCapped.files.length === 2 && depthCapped.truncated === false, `files=${depthCapped.files.length} truncated=${depthCapped.truncated}`)

  const nestedOver = makeDir([['one/a.md', '# A'], ['one/b.md', '# B'], ['z.md', '# Z']])
  const nestedCap = scanWalk(nestedOver, 2)
  check('P665e 子目录额度用完后兄弟目录仍有匹配文件：报告截断', nestedCap.files.length === 2 && nestedCap.truncated === true, `files=${nestedCap.files.length} truncated=${nestedCap.truncated}`)

  const notesExact = makeDir([['a.md', '# Alpha\n第一份笔记'], ['b.md', '# Beta\n第二份笔记']])
  const [storeExact] = notes.detect({ id: 'exact', title: '精确配额', path: notesExact, maxFiles: 2 })
  const scannedExact = notes.scan(storeExact)
  const aggregateExact = adapters.scanAll([storeExact])
  check('P665f notes 恰好两个文件、上限二：来源与扫描都不标截断', storeExact?.fileCount === 2 && storeExact.truncated === false && scannedExact.nodes.length === 2 && scannedExact.truncated === false, `count=${storeExact?.fileCount} store=${storeExact?.truncated} scan=${scannedExact.truncated}`)
  check('P665g 星图聚合不给完整的精确配额来源发截断警告', aggregateExact.nodes.length === 2 && aggregateExact.warnings.length === 0, `nodes=${aggregateExact.nodes.length} warnings=${aggregateExact.warnings.length}`)

  const notesOver = makeDir([['a.md', '# Alpha\n第一份笔记'], ['b.md', '# Beta\n第二份笔记'], ['c.md', '# Gamma\n第三份笔记']])
  const [storeOver] = notes.detect({ id: 'over', title: '超过配额', path: notesOver, maxFiles: 2 })
  const scannedOver = notes.scan(storeOver)
  const aggregateOver = adapters.scanAll([storeOver])
  const warning = aggregateOver.warnings[0]
  check('P665h notes 确有三个文件、上限二：来源与扫描标截断且只收两份', storeOver.truncated === true && storeOver.maxFiles === 2 && scannedOver.truncated === true && scannedOver.nodes.length === 2, `count=${storeOver.fileCount} store=${storeOver.truncated} nodes=${scannedOver.nodes.length}`)
  check('P665i 星图聚合保留真实截断警告及上限说明', aggregateOver.nodes.length === 2 && aggregateOver.warnings.length === 1 && warning?.code === 'truncated' && warning?.maxFiles === 2 && warning?.message?.includes('前 2 个文件'), JSON.stringify(warning))
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
