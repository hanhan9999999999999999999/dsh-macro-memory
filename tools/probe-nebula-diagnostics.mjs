import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { root } from './_root.mjs'

const { buildDiagnostics, formatDiagnostics } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/diagnostics.js')).href)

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

const winStack = 'D:\\Users\\Alice Smith\\Private Diary\\plugin.js:17:3'
const winPlain = 'C:\\Users\\Alice Smith\\My Documents\\memory.bin'
const unixStack = '/home/alice/My Secret/Diary/plugin.js:17:3'
const unc = '\\\\fileserver\\Team Share\\Alice\\notes.md:2'
const sampleVersion = '0.78.0'
const report = buildDiagnostics({
  version: sampleVersion,
  mode: 'probe',
  nebula: {
    graph: { nodes: [], edges: [], stats: {}, builtAt: 0 },
    lastError: `Error: boom\n    at read (${winStack})\n    at scan (${unixStack})`,
    stores: [{ key: 'ws-a', title: 'A', size: 123 }],
    storeErrors: [
      { store: 'ws-a', id: 'ws-a', error: `unable to open ${winStack}: permission denied` },
      { store: 'all', error: `ENOENT: no such file or directory, open '${unixStack}'` },
      { store: 'unc', error: `cannot read ${unc} (share offline)` },
    ],
  },
})
const last = report.graph.lastError
const errors = report.errors
const typed = formatDiagnostics(report)
const leaks = /Alice|Smith|Private|Secret|Diary|plugin\.js|fileserver|Team Share|My Documents/
check('P653a Windows/Unix带空格堆栈均保留错误语义且完整脱敏', last.startsWith('Error: boom\n    at read ([路径]') && last.includes('at scan ([路径]') && !leaks.test(last), JSON.stringify(last))
check('P653b 来源错误给路径加引号时也不留目录残片', errors[0]?.error === 'unable to open [路径]:17:3: permission denied' && !leaks.test(errors[1]?.error || ''), JSON.stringify(errors.slice(0, 2)))
check('P653c Unix带引号路径只换为一个路径占位符', errors[1]?.error === "ENOENT: no such file or directory, open '[路径]:17:3'", errors[1]?.error)
check('P653d UNC共享名含空格同样不露服务器或目录名', errors[2]?.error === 'cannot read [路径]:2 (share offline)' && !leaks.test(errors[2]?.error || ''), errors[2]?.error)
check('P653e 人读诊断文本逐处应用同一脱敏边界', typed.includes('at read ([路径]') && typed.includes('at scan ([路径]') && typed.includes('open \'[路径]:17:3\'') && typed.includes('cannot read [路径]:2 (share offline)') && !leaks.test(typed), 'formatDiagnostics')
const plain = buildDiagnostics({ version: '0.78.0', nebula: { lastError: 'failed C:\\Users\\Alice\\secret.bin and /home/alice/private.js:9 plus backup.sqlite3', storeErrors: [], stores: [] } })
check('P653f 无空格绝对路径和裸数据库文件名维持原占位行为', plain.graph.lastError === 'failed [路径] and [路径]:9 plus [数据库]', plain.graph.lastError)
const prose = buildDiagnostics({ version: '0.78.0', nebula: { lastError: 'ENOENT: missing file; retry in 5 seconds (not a path)', storeErrors: [], stores: [] } })
check('P653g 普通错误说明与数字不被扩大匹配', prose.graph.lastError === 'ENOENT: missing file; retry in 5 seconds (not a path)', prose.graph.lastError)
check('P653h 诊断报告保留来源计数与版本信度', report.version === sampleVersion && report.sources.length === 1 && report.errors.length === 3 && typed.startsWith('memory-nebula diagnostics'), `${report.errors.length} errors`)

const apostrophe = buildDiagnostics({ version: '0.78.0', nebula: { lastError: "cannot open D:\\Users\\O'Brien\\Private Diary\\notes.txt:3: access denied", storeErrors: [], stores: [] } })
check('P653i 目录名里的撇号不会截断路径', apostrophe.graph.lastError === 'cannot open [路径]:3: access denied', apostrophe.graph.lastError)
const reversed = buildDiagnostics({ version: '0.78.0', nebula: { lastError: `failed ${unixStack} and ${winStack}; retry`, storeErrors: [], stores: [] } })
check('P653j Unix在前、Windows在后的同句两条路径各自脱敏并保留连接词', reversed.graph.lastError === 'failed [路径]:17:3 and [路径]:17:3; retry', reversed.graph.lastError)
const unixPair = buildDiagnostics({ version: '0.78.0', nebula: { lastError: 'failed /home/alice/My Secret/a.js and /opt/other/My Logs/b.js (done)', storeErrors: [], stores: [] } })
check('P653k 同句两条Unix空格路径不合并且保留括号内说明', unixPair.graph.lastError === 'failed [路径] and [路径] (done)', unixPair.graph.lastError)

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
