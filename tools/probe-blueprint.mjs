/**
 * 蓝图探针：草稿 → 发布 → 树边 → 重复发布不重复写。
 *
 * 全程在临时目录里跑：自建一个只有表结构的假记忆库，不碰任何真实工作区。
 * 运行：node tools/probe-blueprint.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { treeNote, treeOf } from '../lib/macro/tree.js'
// 仓内路径只有一个出处：临时库建在系统 temp，被测引擎从 _root.mjs 拼。
import { at } from './_root.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'nebula-blueprint-'))
process.env.DSH_HOME = join(tmp, 'dsh-home')

// 老库兼容：先放一个没有 adopt 列的 sidecar，openStore 应当自己补列。
const legacyDir = join(process.env.DSH_HOME, 'memory-nebula')
mkdirSync(legacyDir, { recursive: true })
const legacyFile = join(legacyDir, 'nebula.db')
{
  const legacy = new DatabaseSync(legacyFile)
  legacy.exec(`CREATE TABLE IF NOT EXISTS blueprint_nodes (
    id TEXT PRIMARY KEY,
    blueprint_id TEXT NOT NULL,
    parent_id TEXT,
    ord INTEGER NOT NULL DEFAULT 0,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    level TEXT NOT NULL DEFAULT 'fact',
    importance INTEGER NOT NULL DEFAULT 2,
    keywords TEXT NOT NULL DEFAULT '[]',
    project TEXT,
    subcategory TEXT,
    goal TEXT,
    memory_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`)
  legacy.close()
}

let passed = 0
function ok(name, fn) {
  try {
    fn()
  } catch (err) {
    console.log('FAIL ' + name + ' — ' + (err?.message || err))
    throw err
  }
  passed += 1
  console.log('PASS ' + name)
}

const COMMON = `
  id TEXT PRIMARY KEY,
  title TEXT,
  content TEXT NOT NULL,
  importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'active',
  source_session TEXT,
  doc_id TEXT,
  doc_title TEXT,
  hit_count INTEGER NOT NULL DEFAULT 0,
  read_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_accessed_at INTEGER
`

function makeWorkspace(name) {
  const ws = join(tmp, name)
  const dir = join(ws, '.dsh-meow')
  mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(join(dir, 'memory.db'))
  db.exec(`CREATE TABLE IF NOT EXISTS soul (${COMMON})`)
  db.exec(`CREATE TABLE IF NOT EXISTS user (${COMMON})`)
  db.exec(`CREATE TABLE IF NOT EXISTS project (${COMMON}, project TEXT NOT NULL, subcategory TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS fact (${COMMON}, project TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS lesson (${COMMON}, corrected INTEGER NOT NULL DEFAULT 0, project TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS topic (${COMMON}, goal TEXT, project TEXT)`)
  db.exec(`CREATE TABLE IF NOT EXISTS rules (${COMMON}, project TEXT)`)
  db.close()
  return ws
}

function count(file, table) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n
  } finally {
    db.close()
  }
}

const ws = makeWorkspace('ws-one')
const dbFile = join(ws, '.dsh-meow', 'memory.db')
const blueprint = await import(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'blueprint.js')).href)

let bpId = ''
let rootNode = null
let childNode = null
let first = null

ok('新蓝图没有节点', () => {
  const created = blueprint.createBlueprint({ title: '发布测试', project: 'demo', workspace: ws })
  bpId = created.blueprint.id
  assert.ok(bpId, '应当拿到蓝图 id')
  assert.equal(created.nodes.length, 0, '新蓝图应当没有节点')
})

ok('老 sidecar 打开后自动补上 adopt 列', () => {
  const db = new DatabaseSync(legacyFile, { readOnly: true })
  try {
    const cols = db.prepare('PRAGMA table_info(blueprint_nodes)').all().map((c) => String(c.name))
    assert.ok(cols.includes('adopt'), '旧库应当被 ALTER 出 adopt 列')
  } finally {
    db.close()
  }
})

ok('加根节点（project 层）', () => {
  const detail = blueprint.upsertNode(bpId, {
    title: '项目根',
    content: '这是根节点。',
    level: 'project',
    importance: 3,
    project: 'demo',
    subcategory: 'overview',
    keywords: ['蓝图', '测试'],
  })
  rootNode = detail.nodes[0]
  assert.equal(detail.nodes.length, 1)
  assert.equal(rootNode.level, 'project')
})

ok('加子节点并挂在根上', () => {
  const detail = blueprint.upsertNode(bpId, {
    parentId: rootNode.id,
    title: '子事实',
    content: '这是子节点。',
    level: 'fact',
    importance: 2,
    project: 'demo',
  })
  childNode = detail.nodes.find((n) => n.parentId === rootNode.id)
  assert.ok(childNode, '子节点应当挂在根上')
})

ok('缺项目名的 project 节点在发布时被拒', () => {
  const bare = blueprint.createBlueprint({ title: '无项目', workspace: ws }).blueprint.id
  blueprint.upsertNode(bare, { title: '没有项目', content: 'x', level: 'project' })
  assert.throws(() => blueprint.publishBlueprint(bare), /项目/)
  blueprint.deleteBlueprint(bare)
})

ok('发布两条真实记忆行', () => {
  first = blueprint.publishBlueprint(bpId)
  assert.equal(first.published, 2, '应当发布两条')
  assert.equal(first.created, 2, '第一次发布应当两条都是新建')
  assert.equal(first.updated, 0, '第一次发布不该有更新')
  assert.equal(count(dbFile, 'project'), 1, 'project 表应当有一行')
  assert.equal(count(dbFile, 'fact'), 1, 'fact 表应当有一行')
})

ok('树边指向真实记忆行', () => {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const edge = db.prepare("SELECT child_id, parent_id FROM memory_tree WHERE parent_id <> ''").get()
    assert.ok(edge, '应当写出一条树边')
    const childRow = db.prepare('SELECT id FROM fact').get()
    assert.equal(edge.child_id, childRow.id, '树边子端应当是 fact 行')
    assert.equal(edge.parent_id, first.written.find((w) => w.nodeId === rootNode.id).memoryId, '树边父端应当是 project 行')
  } finally {
    db.close()
  }
})

ok('发布后蓝图状态是 published', () => {
  assert.equal(blueprint.getBlueprint(bpId).blueprint.status, 'published')
})

ok('AI 读得到树：子节点说自己第 2 层、父是谁', () => {
  const childId = first.written.find((w) => w.nodeId === childNode.id).memoryId
  const rootId = first.written.find((w) => w.nodeId === rootNode.id).memoryId
  const note = treeNote({ workspace: ws, dir: '.dsh-meow', id: childId })
  assert.match(note, /蓝图树：第 2 层/, '子节点应当报第 2 层')
  assert.ok(note.includes(rootId.slice(0, 8)), '应当点出父节点 id')
  const parentNote = treeNote({ workspace: ws, dir: '.dsh-meow', id: rootId })
  assert.match(parentNote, /子 1 条/, '根节点应当报出 1 个子节点')
})

ok('没有树边的记忆不占一行', () => {
  assert.equal(treeNote({ workspace: ws, dir: '.dsh-meow', id: 'nosuchid' }), '')
})

ok('重复发布不重复插入', () => {
  const again = blueprint.publishBlueprint(bpId)
  assert.equal(again.published, 2)
  assert.equal(count(dbFile, 'project'), 1, '重复发布不应重复插入 project')
  assert.equal(count(dbFile, 'fact'), 1, '重复发布不应重复插入 fact')
})

ok('发布历史记下每次是新建还是更新', () => {
  const hist = blueprint.listPublishes(bpId)
  assert.equal(hist.publishes.length, 2, '两次发布应当有两行历史')
  const latest = hist.publishes[0]
  assert.equal(latest.written, 2, '最新一次写了两条')
  assert.equal(latest.updated, 2, '第二次发布两条都是更新')
  assert.equal(latest.created, 0, '第二次发布不该有新建')
  const oldest = hist.publishes[hist.publishes.length - 1]
  assert.equal(oldest.created, 2, '第一次发布是两条新建')
  assert.equal(oldest.detail.length, 2, '明细应当记下两条节点')
  assert.ok(latest.publishedAt >= oldest.publishedAt, '历史应当新在前')
})

ok('改内容后发布走更新', () => {
  blueprint.upsertNode(bpId, { id: childNode.id, content: '改过的子节点。' })
  blueprint.publishBlueprint(bpId)
  assert.equal(count(dbFile, 'fact'), 1, '改内容不应新增行')
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    assert.equal(db.prepare('SELECT content FROM fact').get().content, '改过的子节点。', '重复发布应当更新正文')
  } finally {
    db.close()
  }
})

ok('删中间节点后子节点上提', () => {
  blueprint.deleteNode(bpId, rootNode.id)
  assert.equal(blueprint.getBlueprint(bpId).nodes.length, 1)
})

ok('发布后仍只有一条树边', () => {
  const db = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const n = db.prepare('SELECT COUNT(*) AS n FROM memory_tree').get().n
    assert.equal(n, 2, '根与子各一行边记录')
  } finally {
    db.close()
  }
})

ok('publishedTree 读得出父子边', () => {
  const tree = blueprint.publishedTree(ws)
  assert.equal(tree.edges.length, 2, '根与子各一行')
  assert.ok(tree.edges.some((e) => e.parent), '应当有一条带父端')
})

ok('收编已有记忆：正文不被发布改写', () => {
  const src = new DatabaseSync(dbFile)
  const ts = Date.now()
  try {
    src
      .prepare('INSERT INTO fact (id, title, content, importance, keywords, status, created_at, updated_at, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('borrowed-1', '外来的事实', '这是记忆库里原有的正文。', 3, '["借用"]', 'active', ts, ts, 'demo')
  } finally {
    src.close()
  }
  const hits = blueprint.candidates(bpId, '原有的正文').candidates
  assert.equal(hits.length, 1, '关键词应当搜到那条记忆')
  assert.equal(hits[0].id, 'borrowed-1')
  const detail = blueprint.adoptNode(bpId, { memoryId: 'borrowed-1' })
  const borrowed = detail.nodes.find((n) => n.memoryId === 'borrowed-1')
  assert.ok(borrowed, '收编后应当多一个节点')
  assert.equal(borrowed.adopted, true, '收编节点应当带 adopted 标记')
  assert.equal(borrowed.content, '这是记忆库里原有的正文。', '收编时应当带上原正文做展示')
  blueprint.publishBlueprint(bpId)
  const check = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const row = check.prepare('SELECT title, content FROM fact WHERE id = ?').get('borrowed-1')
    assert.equal(row.content, '这是记忆库里原有的正文。', '发布不得改写借来的正文')
    assert.equal(row.title, '外来的事实', '发布不得改写借来的标题')
    const edge = check.prepare('SELECT parent_id FROM memory_tree WHERE child_id = ?').get('borrowed-1')
    assert.ok(edge, '借来的记忆应当补一条树边')
  } finally {
    check.close()
  }
  assert.throws(() => blueprint.upsertNode(bpId, { id: borrowed.id, content: '想偷改' }), /借来的节点/)
  assert.throws(() => blueprint.adoptNode(bpId, { memoryId: 'borrowed-1' }), /已经在这个位置上/)
})

ok('换父节点：借来的节点也能挪位置', () => {
  const borrowed = blueprint.getBlueprint(bpId).nodes.find((n) => n.memoryId === 'borrowed-1')
  const moved = blueprint.upsertNode(bpId, { id: borrowed.id, parentId: null })
  const again = moved.nodes.find((n) => n.id === borrowed.id)
  assert.equal(again.parentId, null, '应当挪到根层')
  assert.equal(again.content, '这是记忆库里原有的正文。', '挪位置不得改正文')
})

ok('拒绝把节点挂到自己的子孙下面', () => {
  const borrowed = blueprint.getBlueprint(bpId).nodes.find((n) => n.memoryId === 'borrowed-1')
  const child = blueprint.upsertNode(bpId, { parentId: borrowed.id, title: '挂上去的孩子', content: '孩子正文。', level: 'fact' })
  const kid = child.nodes.find((n) => n.parentId === borrowed.id)
  assert.ok(kid, '应当先挂上一个孩子')
  assert.throws(() => blueprint.upsertNode(bpId, { id: borrowed.id, parentId: kid.id }), /子孙/)
})

ok('复制整张蓝图：节点全带上，借来的在副本里落成草稿', () => {
  const srcId = blueprint.createBlueprint({ title: '复制源', project: '演示', workspace: ws }).blueprint.id
  const root = blueprint.upsertNode(srcId, { title: '根', content: '根正文。', level: 'topic' }).nodes.find((n) => n.title === '根')
  blueprint.upsertNode(srcId, { parentId: root.id, title: '枝', content: '枝正文。', level: 'fact' })
  blueprint.adoptNode(srcId, { memoryId: 'borrowed-1', parentId: root.id })
  const copy = blueprint.duplicateBlueprint(srcId)
  assert.match(copy.blueprint.title, /副本/, '副本标题应当带「副本」')
  assert.equal(copy.blueprint.project, '演示', '项目要跟着走')
  assert.equal(copy.nodes.length, 3, '三个节点都要复制')
  assert.ok(copy.nodes.every((n) => !n.adopted && !n.memoryId), '借来的节点在副本里应当是普通草稿')
  const copyRoot = copy.nodes.find((n) => n.title === '根')
  const copyKid = copy.nodes.find((n) => n.title === '枝')
  assert.notEqual(copyRoot.id, root.id, '副本节点要有新 id')
  assert.equal(copyKid.parentId, copyRoot.id, '副本内部父子关系要重映射到新 id')
  assert.equal(blueprint.getBlueprint(srcId).nodes.length, 3, '原蓝图不动')
  blueprint.deleteBlueprint(copy.blueprint.id)
  blueprint.deleteBlueprint(srcId)
})

ok('导出再导入：结构、层级、顺序都还在，id 全换新', () => {
  const srcId = blueprint.createBlueprint({ title: '导出源', project: '演示' }).blueprint.id
  const root = blueprint.upsertNode(srcId, { title: '一号', content: '一号正文。', level: 'topic', goal: '把事做成' }).nodes.find((n) => n.title === '一号')
  blueprint.upsertNode(srcId, { parentId: root.id, title: '二号', content: '二号正文。', level: 'fact', importance: 3, keywords: ['往返', '结构'] })
  const dump = blueprint.exportBlueprint(srcId)
  assert.equal(dump.format, 'dsh-memory-nebula/blueprint')
  assert.equal(dump.nodes.length, 2, '导出两个节点')
  assert.ok(dump.nodes.every((n) => !('memoryId' in n) && !('adopted' in n)), '导出不带记忆引用')
  const copy = blueprint.importBlueprint(JSON.parse(JSON.stringify(dump)))
  assert.equal(copy.blueprint.title, '导出源', '标题跟着文件走')
  assert.equal(copy.nodes.length, 2)
  assert.ok(copy.nodes.every((n) => !n.adopted && !n.memoryId))
  const a = copy.nodes.find((n) => n.title === '一号')
  const b = copy.nodes.find((n) => n.title === '二号')
  assert.notEqual(a.id, root.id, '导入要给新 id')
  assert.equal(b.parentId, a.id, '父子关系要按文件里的 id 重映射')
  assert.deepEqual(b.keywords, ['往返', '结构'], '关键词要保留')
  assert.equal(b.importance, 3)
  assert.equal(a.goal, '把事做成')
  blueprint.deleteBlueprint(copy.blueprint.id)
  blueprint.deleteBlueprint(srcId)
})

ok('多父：一条记忆可以同时挂在两张图的父下面', () => {
  const second = blueprint.createBlueprint({ title: '第二张图', project: 'demo', workspace: ws }).blueprint.id
  const a = blueprint.upsertNode(second, { title: '第二张的根 A', content: 'A 枝。', level: 'fact' }).nodes.find((n) => n.title === '第二张的根 A')
  const b = blueprint.upsertNode(second, { title: '第二张的根 B', content: 'B 枝。', level: 'fact' }).nodes.find((n) => n.title === '第二张的根 B')
  const onA = blueprint.adoptNode(second, { memoryId: 'borrowed-1', parentId: a.id }).nodes.find((n) => n.memoryId === 'borrowed-1' && n.parentId === a.id)
  const onB = blueprint.adoptNode(second, { memoryId: 'borrowed-1', parentId: b.id }).nodes.find((n) => n.memoryId === 'borrowed-1' && n.parentId === b.id)
  blueprint.publishBlueprint(second)
  const memA = blueprint.getBlueprint(second).nodes.find((n) => n.id === a.id).memoryId
  const memB = blueprint.getBlueprint(second).nodes.find((n) => n.id === b.id).memoryId
  const parentsOf = () => {
    const db = new DatabaseSync(dbFile, { readOnly: true })
    try {
      return db.prepare('SELECT parent_id FROM memory_tree WHERE child_id = ?').all('borrowed-1').map((r) => String(r.parent_id ?? ''))
    } finally {
      db.close()
    }
  }
  assert.equal(parentsOf().length, 3, '第一张图的根边 + 第二张图的两个父各一条')
  const tree = treeOf({ workspace: ws, id: 'borrowed-1' })
  assert.equal(tree.parents.length, 2, 'treeOf 应当读出两个父')
  assert.equal(tree.depth, 1, '多父取离根最近的高度')
  assert.ok(treeNote({ workspace: ws, id: 'borrowed-1' }).includes('2 个位置'), '回执要说清有几个位置')
  const c = blueprint.upsertNode(second, { title: '第二张的根 C', content: 'C 枝。', level: 'fact' }).nodes.find((n) => n.title === '第二张的根 C')
  blueprint.upsertNode(second, { id: onA.id, parentId: c.id })
  blueprint.publishBlueprint(second)
  const memC = blueprint.getBlueprint(second).nodes.find((n) => n.id === c.id).memoryId
  const afterMove = parentsOf()
  assert.equal(afterMove.length, 3, '换父不该多出边')
  assert.ok(!afterMove.includes(memA), '旧父边应当随重发消失')
  assert.ok(afterMove.includes(memB) && afterMove.includes(memC), '两个新父边都应当在')
  const downstream = blueprint.upsertNode(second, { parentId: onA.id, title: '下游', content: '下游节点。', level: 'fact' }).nodes.find((n) => n.title === '下游')
  assert.throws(() => blueprint.adoptNode(second, { memoryId: 'borrowed-1', parentId: downstream.id }), /自己的下面/, '同一记忆不能挂在自己的下游')
  blueprint.deleteNode(second, onB.id)
  blueprint.publishBlueprint(second)
  assert.equal(parentsOf().length, 2, '删掉副本位置后只剩第一张图的根边与 C 枝')
  assert.equal(treeOf({ workspace: ws, id: 'borrowed-1' }).parents.length, 1)
})

ok('老库的 memory_tree 会就地迁成多父主键', () => {
  const w = new DatabaseSync(dbFile)
  try {
    w.exec('DROP TABLE memory_tree')
    w.exec(`CREATE TABLE memory_tree (
      child_id TEXT PRIMARY KEY,
      parent_id TEXT,
      blueprint_id TEXT,
      created_at INTEGER NOT NULL
    )`)
    w.prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)').run('borrowed-1', null, 'legacy-graph', 1)
  } finally {
    w.close()
  }
  blueprint.publishBlueprint(bpId)
  const check = new DatabaseSync(dbFile, { readOnly: true })
  try {
    const sql = check.prepare("SELECT sql FROM sqlite_master WHERE name = 'memory_tree'").get().sql
    assert.match(sql, /PRIMARY KEY \(child_id, parent_id, blueprint_id\)/, '迁移后主键应当是多父形态')
    const row = check.prepare("SELECT parent_id FROM memory_tree WHERE blueprint_id = 'legacy-graph'").get()
    assert.equal(row.parent_id, '', '老行里的 NULL 父端迁成空串')
  } finally {
    check.close()
  }
})

ok('发布预演：说清会新建/更新/挂位置，没工作区就拦住，且不改状态', () => {
  const dry = blueprint.createBlueprint({ title: '预演样例', project: '演示', workspace: ws }).blueprint.id
  const top = blueprint.upsertNode(dry, { title: '甲', content: '甲正文。', level: 'topic', project: '演示', goal: '演示预演' }).nodes.find((n) => n.title === '甲')
  blueprint.upsertNode(dry, { parentId: top.id, title: '乙', content: '乙正文。', level: 'fact' })
  const preview = blueprint.previewPublish(dry)
  assert.equal(preview.canPublish, true, '两个新节点应当能发布')
  assert.deepEqual(
    [preview.counts.create, preview.counts.update, preview.counts.adopt, preview.counts.links],
    [2, 0, 0, 1],
    '应当是 2 新建 / 0 更新 / 0 挂位置 / 1 条树边',
  )
  assert.equal(preview.plan.length, 2)
  const noWs = blueprint.createBlueprint({ title: '没工作区' }).blueprint.id
  blueprint.upsertNode(noWs, { title: '丙', content: '丙正文。', level: 'fact' })
  const blocked = blueprint.previewPublish(noWs)
  assert.equal(blocked.canPublish, false, '没工作区必须拦住')
  assert.ok(blocked.blockers.some((x) => x.includes('工作区')), '要说明缺什么')
  assert.equal(blueprint.getBlueprint(dry).blueprint.status, 'draft', '预演不许改状态')
  blueprint.deleteBlueprint(dry)
  blueprint.deleteBlueprint(noWs)
})

ok('同层上移/下移：整层重排，越界只提示', () => {
  const fresh = blueprint.createBlueprint({ title: '排序样例', workspace: ws }).blueprint.id
  blueprint.upsertNode(fresh, { title: 'A', content: 'a', level: 'fact' })
  const b = blueprint.upsertNode(fresh, { title: 'B', content: 'b', level: 'fact' })
  const idB = b.nodes.find((n) => n.title === 'B').id
  blueprint.upsertNode(fresh, { title: 'C', content: 'c', level: 'fact' })
  const titles = () => blueprint.getBlueprint(fresh).nodes.map((n) => n.title)
  assert.deepEqual(titles(), ['A', 'B', 'C'])
  const up = blueprint.moveNode(fresh, { id: idB, direction: 'up' })
  assert.equal(up.moved, true, 'B 应当能上移')
  assert.deepEqual(up.nodes.map((n) => n.title), ['B', 'A', 'C'], 'B 应当换到 A 前面')
  assert.deepEqual(up.nodes.map((n) => n.ord), [0, 1, 2], '整层应当重排成 0..n-1')
  const head = blueprint.moveNode(fresh, { id: idB, direction: 'up' })
  assert.equal(head.moved, false, '已经在最前了')
  assert.match(head.reason, /最前/)
  blueprint.moveNode(fresh, { id: idB, direction: 'down' })
  assert.deepEqual(titles(), ['A', 'B', 'C'], '再下移应当回到原序')
  blueprint.deleteBlueprint(fresh)
})

ok('发布回滚：正文回到发布前，发布后改过的跳过，新建的归档', () => {
  const w = makeWorkspace('ws-rollback')
  const file = join(w, '.dsh-meow', 'memory.db')
  const rid = blueprint.createBlueprint({ title: '回滚样例', project: 'demo', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(rid, { title: '会改的事实', content: '第一版正文。', level: 'fact', project: 'demo' }).nodes[0]
  const p1 = blueprint.publishBlueprint(rid)
  const mem = blueprint.getBlueprint(rid).nodes[0].memoryId
  blueprint.upsertNode(rid, { id: node.id, content: '第二版正文。' })
  const p2 = blueprint.publishBlueprint(rid)
  const read = () => {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return db.prepare('SELECT content, status, updated_at FROM fact WHERE id = ?').get(mem)
    } finally {
      db.close()
    }
  }
  assert.equal(read().content, '第二版正文。', '第二次发布应当写入第二版')
  const hist = blueprint.listPublishes(rid)
  assert.equal(hist.publishes[0].canRollback, true, '新发布应当带可回滚快照')

  // 发布之后又被人改过：回滚要跳过，不能把后来的改动吞掉。
  const db = new DatabaseSync(file)
  try {
    db.prepare('UPDATE fact SET content = ?, updated_at = ? WHERE id = ?').run('发布后外部改过。', Date.now() + 10000, mem)
  } finally {
    db.close()
  }
  const skipped = blueprint.rollbackPublish(rid, p2.publishId)
  assert.equal(skipped.skipped, 1, '发布后改过的行应当跳过')
  assert.equal(read().content, '发布后外部改过。', '跳过时正文保持外部改动')

  // 把时间拨回那次发布，模拟没人动过：这时回滚才恢复 before。
  const p2row = blueprint.listPublishes(rid).publishes.find((x) => x.id === p2.publishId)
  const back = new DatabaseSync(file)
  try {
    back.prepare('UPDATE fact SET content = ?, updated_at = ? WHERE id = ?').run('第二版正文。', p2row.publishedAt, mem)
  } finally {
    back.close()
  }
  const restored = blueprint.rollbackPublish(rid, p2.publishId)
  assert.equal(restored.restoredRows, 1, '应当恢复一条正文')
  assert.equal(restored.restoredEdges, 1, '单根节点也应当恢复一条空父树边')
  assert.equal(read().content, '第一版正文。', '正文应当回到第二次发布前')

  // 再往前回滚到第一次发布：那次是新建，回滚应当归档而不是删除。
  const archived = blueprint.rollbackPublish(rid, p1.publishId)
  assert.equal(archived.archivedRows, 1, '第一次发布新建的行应当被归档')
  assert.equal(read().status, 'archived', '归档而不是删行')
  blueprint.publishBlueprint(rid)
  assert.equal(read().status, 'active', '重新发布应当把归档行激活')
  assert.equal(read().content, '第二版正文。', '草稿正文仍是第二版')
  blueprint.deleteBlueprint(rid)
})

const { closeStore } = await import(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'store.js')).href)
closeStore()
rmSync(tmp, { recursive: true, force: true })
console.log(`probe-blueprint: ${passed} 项判据全部通过`)
