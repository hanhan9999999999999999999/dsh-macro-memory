import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const adapter = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/adapters/sqlite.js')).href)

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

const dir = mkdtempSync(join(tmpdir(), 'nebula-sqlite-probe-'))
try {
  const dbPath = join(dir, 'custom.db')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE memories (id INTEGER PRIMARY KEY, body TEXT, heading TEXT, tags TEXT, mem_kind TEXT, kind TEXT, active INTEGER)')
  db.exec('CREATE TABLE lessons (id INTEGER PRIMARY KEY, body TEXT, mem_kind TEXT)')
  const insert = db.prepare('INSERT INTO memories (id, body, heading, tags, mem_kind, kind, active) VALUES (?, ?, ?, ?, ?, ?, ?)')
  insert.run(1, '构建前先跑测试', '发布流程', '构建,测试', ' Lesson ', 'fact', 1)
  insert.run(2, '部署后核对产物', '上线核对', '部署', 'project', 'fact', 1)
  insert.run(3, '回滚前保存现场', '', '', null, 'fact', 1)
  db.prepare('INSERT INTO lessons (id, body, mem_kind) VALUES (?, ?, ?)').run(4, '先查日志再改代码', 'fact')
  db.close()

  const scan = (overrides = {}) => {
    const [store] = adapter.detect({
      path: dbPath,
      table: 'memories',
      columns: { id: 'id', content: 'body', title: 'heading', keywords: 'tags', status: 'active' },
      ...overrides,
    })
    return adapter.scan(store)
  }
  const nodes = scan({ levelField: 'mem_kind' })
  const first = nodes.nodes.find((n) => n.uid === '1')
  const second = nodes.nodes.find((n) => n.uid === '2')
  check('P663a 单表 levelField 读取自定义列并规范化层名', first?.level === 'lesson' && first?.id === 'sqlite:custom:lesson:1' && second?.level === 'project', `${first?.id} / ${second?.id}`)

  const conflict = scan({ levelField: 'mem_kind' })
  const third = conflict.nodes.find((n) => n.uid === '3')
  const clash = third?.level
  check('P663b 显式 levelField 优先于自动猜测的通用 kind 列', first?.level === 'lesson' && first?.id !== 'sqlite:custom:fact:1' && second?.level === 'project', `${first?.level}/${third?.level}; title=${first?.title}; tags=${first?.keywords?.join(',')}`)

  const explicit = scan({ levelField: 'mem_kind', columns: { id: 'id', content: 'body', level: 'kind', title: 'heading', keywords: 'tags' } })
  const mapped = explicit.nodes.find((n) => n.uid === '1')
  check('P663c 已声明的 columns.level 映射保持最高优先级', mapped?.level === 'fact' && mapped?.id === 'sqlite:custom:fact:1', mapped?.id)

  const auto = scan({})
  const autos = auto.nodes.find((n) => n.uid === '1')
  check('P663d 未配置 levelField 时继续按通用列名自动识别', autos?.level === 'fact' && autos?.id === 'sqlite:custom:fact:1', autos?.id)

  const fallback = scan({ levelField: 'mem_kind', defaultLevel: ' Topic ' })
  const missing = fallback.nodes.find((n) => n.uid === '3')
  check('P663e 自定义列值为空时回落到 defaultLevel', missing?.level === 'topic' && missing?.id === 'sqlite:custom:topic:3', missing?.id)

  const normal = scan({ levelField: 'mem_kind' })
  const n1 = normal.nodes.find((n) => n.uid === '1')
  check('P663f 内容、标题、关键词与状态映射保持原样', normal.nodes.length === 3 && n1?.title === '发布流程' && n1?.content === '构建前先跑测试' && n1?.keywords?.join(',') === '构建,测试' && n1?.status === '1', `${normal.nodes.length} rows`)

  const [multiStore] = adapter.detect({
    path: dbPath,
    tables: { lesson: 'lessons' },
    levelField: 'mem_kind',
    columns: { id: 'id', content: 'body' },
  })
  const multi = adapter.scan(multiStore).nodes[0]
  check('P663g 多表模式的层名仍由表映射决定', multi?.level === 'lesson' && multi?.id === 'sqlite:custom:lesson:4', multi?.id)

  const [onlyLevel] = adapter.detect({ path: dbPath, table: 'memories', columns: { id: 'id', content: 'body', level: 'mem_kind', title: 'heading', keywords: 'tags', status: 'active' } })
  const legacy = adapter.scan(onlyLevel).nodes.find((n) => n.uid === '2')
  check('P663h 只配置 columns.level 的旧写法继续生效', legacy?.level === 'project' && legacy?.id === 'sqlite:custom:project:2', legacy?.id)
} finally {
  rmSync(dir, { recursive: true, force: true })
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
