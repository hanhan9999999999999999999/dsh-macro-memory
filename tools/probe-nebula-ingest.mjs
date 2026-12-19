import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { appendIngest, ingestDir, scan } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/adapters/ingest.js')).href)

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`)
  }
}

const oldHome = process.env.DSH_HOME
const home = mkdtempSync(join(tmpdir(), 'nebula-ingest-probe-'))
process.env.DSH_HOME = home
const body = (tag) => `${tag}:` + 'x'.repeat(220)
const item = (uid, tag) => ({ uid, title: uid, content: body(tag) })
const readStore = (provider) => {
  const file = join(ingestDir(), `${provider}.jsonl`)
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  const result = scan({ path: file, key: provider, title: provider, id: `ingest:${provider}`, provider })
  return { file, lines, result, nodes: result.nodes }
}

try {
  const small = appendIngest('p666-small', [item('A', 'old'), item('B', 'old'), item('A', 'new')], { maxBytes: 1024 * 1024 })
  const smallDisk = readStore('p666-small')
  check('P666a 未超限时同批重复 uid 合并，保留最后内容并如实报告重复', small.written === 2 && small.duplicates === 1 && small.compacted === false && smallDisk.lines.length === 2 && smallDisk.nodes.length === 2 && smallDisk.nodes.find((n) => n.uid === 'A')?.content === body('new'), `written=${small.written} duplicates=${small.duplicates} lines=${smallDisk.lines.length}`)

  const singleLimit = 520
  const only = appendIngest('p666-only', [item('A', 'first'), item('B', 'middle'), item('A', 'last')], { maxBytes: singleLimit })
  const onlyDisk = readStore('p666-only')
  check('P666b 同批 A、B、A 超限只容一条：按最后出现顺序淘汰 A 的旧位，B 才是较旧记录', only.compacted === true && only.evicted === 1 && only.written === 1 && only.bytes <= singleLimit && onlyDisk.nodes.length === 1 && onlyDisk.nodes[0].uid === 'A' && onlyDisk.nodes[0].content === body('last'), `kept=${onlyDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} evicted=${only.evicted} written=${only.written}`)

  const many = appendIngest('p666-many', [item('A', 'a1'), item('B', 'b1'), item('A', 'a2'), item('C', 'c1'), item('B', 'b2'), item('B', 'b3')], { maxBytes: singleLimit })
  const manyDisk = readStore('p666-many')
  check('P666c 多次重复交错时，最后出现的 B 是最新记录并存活', many.compacted === true && many.written === 1 && manyDisk.nodes.length === 1 && manyDisk.nodes[0].uid === 'B' && manyDisk.nodes[0].content === body('b3'), `kept=${manyDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} written=${many.written}`)

  const refresh = appendIngest('p666-refresh', [item('A', 'previous')], { maxBytes: 1024 * 1024 })
  const refreshed = appendIngest('p666-refresh', [item('B', 'incoming'), item('A', 'refreshed')], { maxBytes: singleLimit })
  const refreshDisk = readStore('p666-refresh')
  check('P666d 正对照：后一批刷新旧 uid 仍排在最前，可挤掉另一条新批次旧记录', refresh.compacted === false && refreshed.compacted === true && refreshed.written === 1 && refreshDisk.nodes.length === 1 && refreshDisk.nodes[0].uid === 'A' && refreshDisk.nodes[0].content === body('refreshed'), `kept=${refreshDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} written=${refreshed.written}`)

  const separate = appendIngest('p666-separate', [item('X', 'x'), item('Y', 'y'), item('Z', 'z')], { maxBytes: 1024 * 1024 })
  const separateDisk = readStore('p666-separate')
  check('P666e 正对照：不同 uid 无重复时仍各自保存且不丢数据', separate.written === 3 && separate.duplicates === 0 && separateDisk.lines.length === 3 && separateDisk.nodes.map((n) => n.uid).join(',') === 'X,Y,Z', `written=${separate.written} lines=${separateDisk.lines.length}`)

  const replay = appendIngest('p666-replay', [item('A', 'v1'), item('B', 'v2')], { maxBytes: 1024 * 1024 })
  const replayDisk = readStore('p666-replay')
  check('P666f 正对照：不同 uid 未超限仍走普通追加，原顺序和各自正文不变', replay.written === 2 && replay.duplicates === 0 && replay.compacted === false && replayDisk.lines.length === 2 && replayDisk.nodes.length === 2 && replayDisk.nodes[0].content === body('v1') && replayDisk.nodes[1].content === body('v2'), `written=${replay.written} lines=${replayDisk.lines.length}`)
} finally {
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  rmSync(home, { recursive: true, force: true })
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
