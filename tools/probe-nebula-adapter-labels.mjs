import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const load = (name) => import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host', name)).href)
const U = await load('adapters/util.js')
const N = await load('adapters/notes.js')
const I = await load('adapters/ingest.js')
const S = await load('adapters/sqlite.js')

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
const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const bad = (s) => lone.test(String(s)) || String(s).includes(String.fromCharCode(0xfffd))

const oldHome = process.env.DSH_HOME
const dir = mkdtempSync(join(tmpdir(), 'nebula-label-probe-'))
process.env.DSH_HOME = join(dir, 'home')
mkdirSync(process.env.DSH_HOME)
try {
  // [local-patch 2026-12-20 P693] 自动标题与三类适配器标签按完整字素簇截，不再留下孤立代理。
  const auto = '甲'.repeat(45) + '😀尾巴'
  const derived = U.firstLine(auto, 46)
  check('P693a firstLine 的 46 码元边界落在 emoji 中间时整枚退让，保留原有省略号', derived === '甲'.repeat(45) + '…' && !bad(derived), JSON.stringify(derived.slice(-3)))
  const fits = U.firstLine('甲'.repeat(44) + '😀尾巴', 46)
  check('P693b 正对照：44 甲加完整 emoji 恰为 46 码元，仍完整保留', fits === '甲'.repeat(44) + '😀…' && !bad(fits), JSON.stringify(fits.slice(-3)))
  const ascii = U.firstLine('a'.repeat(47), 46)
  check('P693c 正对照：ASCII 仍取前 46 字符并加省略号', ascii === 'a'.repeat(46) + '…', String(ascii.length))

  const notesDir = join(dir, 'notes')
  mkdirSync(notesDir)
  const explicit = '乙'.repeat(41) + '👍🏽尾巴'
  writeFileSync(join(notesDir, 'p693.json'), JSON.stringify([
    { content: auto },
    { title: explicit, content: '显式标题正文' },
    { title: '丙'.repeat(40) + '😀', content: '恰好放得下的标题' },
    { title: 'd'.repeat(46), content: 'ASCII 长标题' },
  ]))
  const notes = N.scan({ path: notesDir, key: 'notes', title: 'notes', provider: 'notes', id: 'notes:p693', config: { exts: ['.json'] } }).nodes
  const autoNode = notes.find((n) => n.content === auto)
  check('P693d 笔记无显式标题时，从正文派生的标题与标签都保住完整字符', autoNode?.title === '甲'.repeat(45) + '…' && autoNode?.label === '甲'.repeat(42) + '…' && !bad(autoNode?.title) && !bad(autoNode?.label), JSON.stringify({ title: autoNode?.title.slice(-3), label: autoNode?.label.slice(-3) }))
  const explicitNode = notes.find((n) => n.content === '显式标题正文')
  check('P693e 笔记显式标题的 42 码元标签遇肤色修饰符时整簇退让，不劈开代理对', explicitNode?.title === explicit && explicitNode?.label === '乙'.repeat(41) + '…' && !bad(explicitNode?.label), JSON.stringify(explicitNode?.label.slice(-3)))
  const exactNode = notes.find((n) => n.content === '恰好放得下的标题')
  const asciiNode = notes.find((n) => n.content === 'ASCII 长标题')
  check('P693f 正对照：恰好 42 码元的 emoji 标题不误截，ASCII 标签仍为前 42 字符加省略号', exactNode?.label === '丙'.repeat(40) + '😀' && asciiNode?.label === 'd'.repeat(42) + '…' && !bad(exactNode?.label) && !bad(asciiNode?.label), `${exactNode?.title.length}/${asciiNode?.label.length}`)

  const rich = '丁'.repeat(41) + '👩🏽\u200d💻尾巴'
  const pushed = I.appendIngest('p693', [{ uid: 'U', content: rich }], { maxBytes: 1024 * 1024 })
  const incoming = I.scan({ path: pushed.file, key: 'p693', title: 'p693', provider: 'p693' }).nodes[0]
  check('P693g 真实推送落盘再扫描：内容原样保留，标签遇 ZWJ 连字整簇退让且无孤立代理', incoming?.content === rich && incoming?.label === '丁'.repeat(41) + '…' && !bad(incoming?.label), JSON.stringify(incoming?.label.slice(-4)))

  const dbPath = join(dir, 'external.db')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE memories (id INTEGER PRIMARY KEY, body TEXT, heading TEXT)')
  const insert = db.prepare('INSERT INTO memories (id, body, heading) VALUES (?, ?, ?)')
  insert.run(1, '正文保持原样', '戊'.repeat(41) + '😀尾巴')
  insert.run(2, '己'.repeat(41) + '🇨🇳尾巴', '')
  db.close()
  const [store] = S.detect({ path: dbPath, table: 'memories', columns: { id: 'id', content: 'body', title: 'heading' } })
  const external = S.scan(store).nodes
  const titled = external.find((n) => n.uid === '1')
  const untitled = external.find((n) => n.uid === '2')
  check('P693h 外部 SQLite 标题列的标签保住完整 emoji', titled?.title === '戊'.repeat(41) + '😀尾巴' && titled?.label === '戊'.repeat(41) + '…' && !bad(titled?.label), JSON.stringify(titled?.label.slice(-3)))
  check('P693i 外部 SQLite 无标题回退正文时，国旗标签不留下半枚区域指示符', untitled?.label === '己'.repeat(41) + '…' && !bad(untitled?.label) && untitled?.content === '己'.repeat(41) + '🇨🇳尾巴', JSON.stringify(untitled?.label.slice(-3)))
} finally {
  rmSync(dir, { recursive: true, force: true })
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
