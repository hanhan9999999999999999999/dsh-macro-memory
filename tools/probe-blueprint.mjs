/**
 * 蓝图探针：草稿 → 发布 → 树边 → 重复发布不重复写。
 *
 * 全程在临时目录里跑：自建一个只有表结构的假记忆库，不碰任何真实工作区。
 * 运行：node tools/probe-blueprint.mjs
 */
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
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
  // 只建旧结构：没有 adopt 列，也没有 deleted_at。openStore 必须自己补齐。
  legacy.exec(`CREATE TABLE IF NOT EXISTS blueprints (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    project TEXT NOT NULL DEFAULT '',
    workspace TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`)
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

async function okAsync(name, fn) {
  try {
    await fn()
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

function makeMemoryDb(ws, dirName = '.dsh-meow') {
  const dir = join(ws, dirName)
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
  return join(dir, 'memory.db')
}

function makeWorkspace(name, dirName = '.dsh-meow') {
  const ws = join(tmp, name)
  makeMemoryDb(ws, dirName)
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
const { openStore } = await import(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'store.js')).href)
const { registerRoutes } = await import(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'http.js')).href)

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

ok('老 sidecar 打开后自动补上 adopt / deleted_at 列', () => {
  const db = new DatabaseSync(legacyFile, { readOnly: true })
  try {
    const cols = db.prepare('PRAGMA table_info(blueprint_nodes)').all().map((c) => String(c.name))
    assert.ok(cols.includes('adopt'), '旧库应当被 ALTER 出 adopt 列')
    const bpCols = db.prepare('PRAGMA table_info(blueprints)').all().map((c) => String(c.name))
    assert.ok(bpCols.includes('deleted_at'), '旧库应当被 ALTER 出回收站标记列')
  } finally {
    db.close()
  }
})

ok('模板目录含四类起点', () => {
  const ids = blueprint.TEMPLATES.map((t) => t.id)
  assert.deepEqual(ids, ['blank', 'project-profile', 'lesson-tree', 'from-memory'])
  assert.ok(blueprint.TEMPLATES.every((t) => t.name && t.description), '每类都要有展示文案')
})

ok('空白模板只建一个根节点', () => {
  const made = blueprint.createFromTemplate({ template: 'blank', title: '空白模板', project: 'demo', workspace: ws })
  assert.equal(made.nodes.length, 1)
  assert.equal(made.nodes[0].parentId, null)
  assert.equal(made.nodes[0].level, 'project')
  blueprint.deleteBlueprint(made.blueprint.id)
})

ok('项目画像模板：根 + 五段 project 子节点', () => {
  const made = blueprint.createFromTemplate({
    template: 'project-profile',
    title: '项目画像模板',
    project: '画像项目',
    workspace: ws,
  })
  assert.equal(made.nodes.length, 6)
  const root = made.nodes.find((n) => n.parentId === null)
  const kids = made.nodes.filter((n) => n.parentId === root.id)
  assert.equal(kids.length, 5)
  assert.deepEqual(
    kids.map((n) => n.subcategory).sort(),
    ['decisions', 'ops', 'overview', 'structure', 'todo'],
  )
  assert.ok(kids.every((n) => n.level === 'project' && n.project === '画像项目'))
  blueprint.deleteBlueprint(made.blueprint.id)
})

ok('经验树模板：根 + 三支 lesson', () => {
  const made = blueprint.createFromTemplate({ template: 'lesson-tree', title: '经验模板', project: 'demo', workspace: ws })
  assert.equal(made.nodes.length, 4)
  const root = made.nodes.find((n) => n.parentId === null)
  assert.equal(made.nodes.filter((n) => n.parentId === root.id && n.level === 'lesson').length, 3)
  blueprint.deleteBlueprint(made.blueprint.id)
})

ok('从记忆库导入：借正文不复制，缺失与归档的记忆跳过', () => {
  const tplWs = makeWorkspace('ws-templates')
  const tplDb = join(tplWs, '.dsh-meow', 'memory.db')
  const ts = Date.now()
  const seed = new DatabaseSync(tplDb)
  try {
    const insert = seed.prepare(
      'INSERT INTO fact (id, title, content, importance, keywords, status, created_at, updated_at, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    insert.run('tpl-mem-1', '模板借来的事实', '这段正文属于记忆库。', 3, '["模板"]', 'active', ts, ts, 'demo')
    insert.run('tpl-mem-2', '模板借来的第二条', '第二条正文。', 2, '[]', 'active', ts + 1, ts + 1, 'demo')
    insert.run('tpl-mem-archived', '已经归档的事实', '不该被借走。', 2, '[]', 'archived', ts + 2, ts + 2, 'demo')
  } finally {
    seed.close()
  }
  const made = blueprint.createFromTemplate({
    template: 'from-memory',
    title: '记忆导入模板',
    project: 'demo',
    workspace: tplWs,
    memoryIds: ['tpl-mem-1', 'tpl-mem-2', 'tpl-mem-archived', 'tpl-mem-missing'],
  })
  assert.equal(made.nodes.length, 3, '根 + 两条借来的记忆')
  const borrowed = made.nodes.find((n) => n.memoryId === 'tpl-mem-1')
  assert.ok(borrowed)
  assert.equal(borrowed.adopted, true)
  assert.equal(borrowed.content, '这段正文属于记忆库。')
  assert.equal(made.nodes.filter((n) => n.adopted).length, 2)
  assert.deepEqual(made.skipped, ['tpl-mem-archived', 'tpl-mem-missing'])
  blueprint.deleteBlueprint(made.blueprint.id)

  assert.throws(
    () =>
      blueprint.createFromTemplate({
        template: 'from-memory',
        title: '全是归档',
        project: 'demo',
        workspace: tplWs,
        memoryIds: ['tpl-mem-archived', 'tpl-mem-missing'],
      }),
    /都不在库里/,
  )
})

ok('从记忆库导入缺 memoryIds 时返回语义错误', () => {
  assert.throws(
    () => blueprint.createFromTemplate({ template: 'from-memory', project: 'demo', workspace: ws }),
    /至少一条记忆/,
  )
})

ok('模板创建失败不留下半张蓝图', () => {
  const before = blueprint.listBlueprints().length
  assert.throws(
    () =>
      blueprint.createFromTemplate({
        template: 'project-profile',
        title: '会失败',
        project: 'demo',
        workspace: join(tmp, 'no-such-workspace'),
      }),
    /工作区不存在/,
  )
  assert.equal(blueprint.listBlueprints().length, before, '失败后蓝图数量不应变化')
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

ok('节点乐观锁：旧版本回 409 且不覆盖，新版本才放行', () => {
  const childId = childNode.id
  const base = childNode.updatedAt
  const first = blueprint.upsertNode(bpId, {
    id: childId,
    content: '第一次并发修改。',
    expectedUpdatedAt: base,
  })
  const afterFirst = first.nodes.find((n) => n.id === childId)
  assert.ok(afterFirst.updatedAt > base, '保存后版本必须往前走，哪怕同一毫秒')
  let conflict = null
  assert.throws(
    () =>
      blueprint.upsertNode(bpId, {
        id: childId,
        content: '拿着旧版本的第二次修改。',
        expectedUpdatedAt: base,
      }),
    (err) => {
      conflict = err
      return err && err.status === 409 && err.code === 'BLUEPRINT_CONFLICT'
    },
  )
  assert.equal(conflict.current.content, '第一次并发修改。', '409 要带服务器当前正文')
  assert.equal(blueprint.getBlueprint(bpId).nodes.find((n) => n.id === childId).content, '第一次并发修改。', '冲突不得写入')
  const second = blueprint.upsertNode(bpId, {
    id: childId,
    content: '拿新版本的第三次修改。',
    expectedUpdatedAt: afterFirst.updatedAt,
  })
  const afterSecond = second.nodes.find((n) => n.id === childId)
  assert.equal(afterSecond.content, '拿新版本的第三次修改。')
  assert.ok(afterSecond.updatedAt > afterFirst.updatedAt, '连续保存的版本必须单调递增')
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

ok('发布后不许换工作区：旧记忆 id 不属于新库', () => {
  const wA = makeWorkspace('ws-lock-a')
  const wB = makeWorkspace('ws-lock-b')
  const id = blueprint.createBlueprint({ title: '锁定工作区', project: 'lock', workspace: wA }).blueprint.id
  blueprint.upsertNode(id, { title: '锁定根', content: '换库后这条记忆在新库里查不到。', level: 'fact' })
  blueprint.publishBlueprint(id)
  assert.throws(
    () => blueprint.updateBlueprint(id, { workspace: wB }),
    (err) => err.status === 409 && err.code === 'BLUEPRINT_WORKSPACE_LOCKED',
    '发布后换工作区应当被 409 拦住',
  )
  assert.equal(blueprint.getBlueprint(id).blueprint.workspace, wA, '被拒后工作区不能变')
  assert.equal(count(join(wB, '.dsh-meow', 'memory.db'), 'fact'), 0, '新库不该多出记忆')
  const renamed = blueprint.updateBlueprint(id, { title: '锁定工作区（改名）', project: 'lock-2' })
  assert.equal(renamed.blueprint.title, '锁定工作区（改名）', '标题仍可改')
  assert.equal(renamed.blueprint.project, 'lock-2', '项目仍可改')

  const draftId = blueprint.createBlueprint({ title: '空白草稿', project: 'lock', workspace: wA }).blueprint.id
  const moved = blueprint.updateBlueprint(draftId, { workspace: wB })
  assert.equal(moved.blueprint.workspace, wB, '空白草稿仍可换库')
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
    const insert = src.prepare(
      'INSERT INTO fact (id, title, content, importance, keywords, status, created_at, updated_at, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    insert.run('borrowed-1', '外来的事实', '这是记忆库里原有的正文。', 3, '["借用"]', 'active', ts, ts, 'demo')
    insert.run('borrowed-archived', '归档的旧事实', '归档的正文不该被搜到。', 2, '[]', 'archived', ts, ts, 'demo')
  } finally {
    src.close()
  }
  const hits = blueprint.candidates(bpId, '原有的正文').candidates
  assert.equal(hits.length, 1, '关键词应当搜到那条记忆')
  assert.equal(hits[0].id, 'borrowed-1')
  const byWorkspace = blueprint.candidatesInWorkspace(ws, '归档').candidates
  assert.equal(byWorkspace.length, 0, '归档记忆不进候选')
  assert.throws(() => blueprint.adoptNode(bpId, { memoryId: 'borrowed-archived' }), /已归档/)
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

ok('导入拒绝重复节点 id：不建半张图，也不抛 SQLite 约束错', () => {
  const before = blueprint.listBlueprints().length
  assert.throws(
    () =>
      blueprint.importBlueprint({
        title: '重复 id 文件',
        nodes: [
          { id: 'dup', title: 'A', content: 'A 正文' },
          { id: 'dup', title: 'B', content: 'B 正文' },
        ],
      }),
    (err) => err.status === 400 && err.code === 'BLUEPRINT_IMPORT_DUPLICATE_ID',
    '重复 id 应在落库前被语义错误拒绝',
  )
  assert.equal(blueprint.listBlueprints().length, before, '失败导入不应留下蓝图')
  assert.ok(!blueprint.listBlueprints().some((b) => b.title === '重复 id 文件'))
})

ok('导入拒绝父子环和自指：不会生成发不出去的图', () => {
  const before = blueprint.listBlueprints().length
  for (const nodes of [
    [
      { id: 'a', parentId: 'b', title: 'A', content: 'A 正文' },
      { id: 'b', parentId: 'a', title: 'B', content: 'B 正文' },
    ],
    [{ id: 'self', parentId: 'self', title: '自指', content: '自己挂自己' }],
  ]) {
    assert.throws(
      () => blueprint.importBlueprint({ title: '环文件', nodes }),
      (err) => err.status === 400 && err.code === 'BLUEPRINT_IMPORT_CYCLE',
      '环或自指应在落库前被语义错误拒绝',
    )
  }
  assert.equal(blueprint.listBlueprints().length, before, '失败导入不应留下蓝图')
  assert.ok(!blueprint.listBlueprints().some((b) => b.title === '环文件'))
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

ok('发布预演抛错也要关闭目标库（Windows 句柄）', () => {
  const w = join(tmp, 'ws-preview-close')
  const dir = join(w, '.dsh-meow')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'memory.db')
  const broken = new DatabaseSync(file)
  broken.exec('CREATE TABLE fact (body TEXT)')
  broken.close()

  const id = blueprint.createBlueprint({ title: '坏库预演', project: 'close', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(id, { title: '坏库节点', content: '坏库正文。', level: 'fact' }).nodes[0]
  openStore().prepare('UPDATE blueprint_nodes SET memory_id = ? WHERE id = ?').run('missing-id', node.id)

  assert.throws(
    () => blueprint.previewPublish(id),
    /no such column: id/,
    '坏库应当在预演中途抛错，而不是静默放过',
  )

  let removed = false
  try {
    unlinkSync(file)
    removed = true
  } catch {
    removed = false
  }
  assert.equal(removed, true, '预演抛错后目标库必须已关闭；Windows 上句柄未释放会 EPERM')
  blueprint.deleteBlueprint(id)
})

ok('发布预演关闭失败不许盖掉原始校验错误', () => {
  const w = join(tmp, 'ws-preview-close-error')
  const dir = join(w, '.dsh-meow')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'memory.db')
  const broken = new DatabaseSync(file)
  broken.exec('CREATE TABLE fact (body TEXT)')
  broken.close()

  const id = blueprint.createBlueprint({ title: '关闭失败预演', project: 'close', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(id, { title: '关闭失败节点', content: '关闭失败正文。', level: 'fact' }).nodes[0]
  openStore().prepare('UPDATE blueprint_nodes SET memory_id = ? WHERE id = ?').run('missing-id', node.id)

  // 真 node:sqlite 的 close 可以被替换；这里让它抛错，模拟关闭本身失败。
  // 预演必须把最初的 no such column 抛给用户，而不是 close boom。
  const realClose = DatabaseSync.prototype.close
  let attempts = 0
  DatabaseSync.prototype.close = function closeBoom() {
    attempts += 1
    realClose.call(this)
    throw new Error('close boom')
  }
  try {
    assert.throws(
      () => blueprint.previewPublish(id),
      /no such column: id/,
      '关闭失败不许覆盖原始校验错误',
    )
  } finally {
    DatabaseSync.prototype.close = realClose
  }
  assert.equal(attempts, 1, '预演抛错时仍然要尝试关闭一次')
  blueprint.deleteBlueprint(id)
})

ok('发布闸门：预览后草稿变了，旧 revision 必须 409，不能重复建记忆', () => {
  const w = makeWorkspace('ws-publish-gate')
  const file = join(w, '.dsh-meow', 'memory.db')
  const gid = blueprint.createBlueprint({ title: '闸门样例', project: 'gate', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(gid, { title: '闸门节点', content: '第一版。', level: 'fact', project: 'gate' }).nodes[0]
  const first = blueprint.previewPublish(gid)
  assert.match(first.revision, /^[a-f0-9]{16}$/, '预演必须给出可携带的 revision')

  // 预览之后草稿又改了：旧 revision 不能继续发布。
  blueprint.upsertNode(gid, { id: node.id, content: '第二版。' })
  const stale = blueprint.previewPublish(gid)
  assert.notEqual(stale.revision, first.revision, '正文变了，revision 也必须变')
  assert.throws(
    () => blueprint.publishBlueprint(gid, { expectedRevision: first.revision }),
    (err) => err?.status === 409 && err?.code === 'BLUEPRINT_STALE',
    '旧 revision 必须被 409 拦住',
  )
  const countRows = () => {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return db.prepare('SELECT COUNT(*) AS n FROM fact').get().n
    } finally {
      db.close()
    }
  }
  assert.equal(countRows(), 0, '被拦下的发布不能写入任何记忆')

  // 拿最新 revision 才能发；同一 revision 再发一次也必须被拦，避免两次点击重复建行。
  const published = blueprint.publishBlueprint(gid, { expectedRevision: stale.revision })
  assert.equal(published.created, 1)
  assert.throws(
    () => blueprint.publishBlueprint(gid, { expectedRevision: stale.revision }),
    (err) => err?.status === 409 && err?.code === 'BLUEPRINT_STALE',
    '发布完成后旧 revision 必须失效',
  )
  assert.equal(countRows(), 1, '重复点击不能建出第二条记忆')
  blueprint.deleteBlueprint(gid)
})

ok('发布 journal：正常发布成功后不留恢复文件', () => {
  const w = makeWorkspace('ws-journal-ok')
  const file = join(w, '.dsh-meow', 'memory.db')
  const jid = blueprint.createBlueprint({ title: 'journal 正常样例', project: 'journal', workspace: w }).blueprint.id
  blueprint.upsertNode(jid, { title: 'journal 节点', content: '正常发布。', level: 'fact', project: 'journal' })
  blueprint.publishBlueprint(jid, { expectedRevision: blueprint.previewPublish(jid).revision })
  assert.equal(existsSync(join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')), false, '成功后必须删掉 journal')
  assert.equal(count(file, 'fact'), 1, '正常发布只应有一行')
  blueprint.deleteBlueprint(jid)
})

ok('发布 journal：侧车短暂失败时，发布内当场恢复并返回成功', () => {
  const w = makeWorkspace('ws-journal-inline')
  const file = join(w, '.dsh-meow', 'memory.db')
  const iid = blueprint.createBlueprint({ title: 'journal 当场恢复', project: 'journal', workspace: w }).blueprint.id
  blueprint.upsertNode(iid, { title: '当场恢复节点', content: '只写一次。', level: 'fact', project: 'journal' })
  const revision = blueprint.previewPublish(iid).revision
  const store = openStore()
  const realExec = store.exec.bind(store)
  let failed = false
  store.exec = (sql) => {
    if (!failed && String(sql).trim().toUpperCase() === 'COMMIT') {
      failed = true
      throw new Error('侧车第一次提交失败')
    }
    return realExec(sql)
  }
  let out = null
  try {
    out = blueprint.publishBlueprint(iid, { expectedRevision: revision })
  } finally {
    store.exec = realExec
  }
  assert.equal(out.recovered, true, '发布内当场恢复应当报告 recovered')
  assert.equal(out.created, 1)
  assert.equal(count(file, 'fact'), 1, '当场恢复不能重复建记忆')
  assert.equal(existsSync(join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')), false, '当场恢复后也要清掉 journal')
  assert.equal(blueprint.getBlueprint(iid).blueprint.status, 'published')
  blueprint.deleteBlueprint(iid)
})

ok('发布 journal：侧车提交失败后，恢复补齐发布记录且不重复建记忆', () => {
  const w = makeWorkspace('ws-journal-recover')
  const file = join(w, '.dsh-meow', 'memory.db')
  const gid = blueprint.createBlueprint({ title: 'journal 恢复样例', project: 'journal', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(gid, { title: 'journal 恢复节点', content: '只应写一次。', level: 'fact', project: 'journal' }).nodes[0]
  const revision = blueprint.previewPublish(gid).revision
  const journalFile = join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')
  const store = openStore()
  const realExec = store.exec.bind(store)
  let armed = true
  store.exec = (sql) => {
    // 第一次提交失败后，发布内的当场恢复还会再提交一次；两次都让路，
    // 才能验证 journal 留在盘上、下一次启动能接手。
    if (armed && String(sql).trim().toUpperCase() === 'COMMIT') throw new Error('侧车提交故意失败')
    return realExec(sql)
  }
  try {
    assert.throws(
      () => blueprint.publishBlueprint(gid, { expectedRevision: revision }),
      /侧车提交故意失败/,
      '模拟失败必须从发布里冒出来',
    )
  } finally {
    armed = false
    store.exec = realExec
  }
  assert.equal(existsSync(journalFile), true, '目标库已提交时必须留下 journal 证据')
  const pending = JSON.parse(readFileSync(journalFile, 'utf8'))
  assert.equal(pending.blueprintId, gid)
  assert.match(pending.publishId, /^pub_/)
  assert.equal(pending.phase, 'target-committed')
  assert.equal(pending.written.length, 1, 'journal 要记住写了哪条记忆')
  assert.equal(count(file, 'fact'), 1, '失败后目标库只有一份记忆')
  assert.equal(
    store.prepare('SELECT COUNT(*) AS n FROM blueprint_publishes WHERE blueprint_id = ?').get(gid).n,
    0,
    '失败后发布记录还没落',
  )
  assert.ok(!blueprint.getBlueprint(gid).nodes.find((n) => n.id === node.id).memoryId, '失败后节点还不该有 memoryId')

  const recovered = blueprint.recoverPublishJournal()
  assert.equal(recovered.recovered, true, '下次启动或发布必须自动补齐')
  assert.equal(recovered.publishId, pending.publishId)
  assert.equal(store.prepare('SELECT COUNT(*) AS n FROM blueprint_publishes WHERE blueprint_id = ?').get(gid).n, 1)
  assert.equal(blueprint.getBlueprint(gid).blueprint.status, 'published', '恢复后蓝图状态应当变成已发布')
  assert.equal(blueprint.getBlueprint(gid).nodes.find((n) => n.id === node.id).memoryId, pending.written[0].memoryId, '恢复后节点要指回那条记忆')
  assert.equal(count(file, 'fact'), 1, '恢复不能重复建记忆')
  assert.equal(existsSync(journalFile), false, '恢复成功后 journal 必须删掉')
  assert.equal(blueprint.recoverPublishJournal().recovered, false, '没有 journal 时恢复是空操作')
  blueprint.deleteBlueprint(gid)
})

ok('发布 journal：注册 HTTP 路由时隔离字段不全的 journal，不挡路由', () => {
  const journalFile = join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')
  writeFileSync(
    journalFile,
    JSON.stringify({
      v: 1,
      blueprintId: 'missing',
      dbPath: dbFile,
      written: [],
    }),
  )
  let registered = false
  const prefix = registerRoutes({ register: () => { registered = true } }, {}, () => {}, { mode: 'host' })
  assert.equal(prefix, '/api/memory-nebula')
  assert.equal(registered, true, '启动恢复不该挡住路由注册')
  assert.equal(existsSync(journalFile), false, '字段不全的 journal 必须从原位移走，不能堵住下次发布')
  const nebulaDir = join(process.env.DSH_HOME, 'memory-nebula')
  const orphans = readdirSync(nebulaDir).filter((name) => name.startsWith('publish-journal.json.orphan-'))
  assert.equal(orphans.length >= 1, true, '隔离文件要留在 memory-nebula 下，现场可查')
  for (const name of orphans) rmSync(join(nebulaDir, name), { force: true })
})

ok('发布 journal：蓝图在回收站时补记历史，不丢发布记录', () => {
  const w = makeWorkspace('ws-journal-trashed')
  const file = join(w, '.dsh-meow', 'memory.db')
  const tid = blueprint.createBlueprint({ title: '回收站 journal', project: 'journal', workspace: w }).blueprint.id
  blueprint.upsertNode(tid, { title: '回收站节点', content: '发布后进回收站。', level: 'fact', project: 'journal' })
  blueprint.publishBlueprint(tid, { expectedRevision: blueprint.previewPublish(tid).revision })
  const target = new DatabaseSync(file, { readOnly: true })
  const factId = String(target.prepare('SELECT id FROM fact LIMIT 1').get().id)
  target.close()
  blueprint.deleteBlueprint(tid)

  const journalFile = join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')
  writeFileSync(
    journalFile,
    JSON.stringify({
      v: 1,
      phase: 'target-committed',
      publishId: 'pub_probe_trashed',
      blueprintId: tid,
      dbPath: file,
      ts: Date.now() + 1000,
      written: [{ nodeId: 'probe-node', memoryId: factId, level: 'fact' }],
      edges: [],
    }),
  )
  const out = blueprint.recoverPublishJournal()
  assert.equal(out.recovered, true, '回收站里的蓝图仍应补记发布历史')
  assert.equal(existsSync(journalFile), false, '补记成功后 journal 必须清掉')
  assert.equal(blueprint.listPublishes(tid).publishes[0].id, 'pub_probe_trashed', '新发布记录要排在历史最前')
  blueprint.restoreBlueprintFromTrash(tid)
  assert.equal(blueprint.getBlueprint(tid).blueprint.status, 'published', '恢复后状态应为已发布')
  blueprint.deleteBlueprint(tid)
  blueprint.purgeBlueprint(tid)
})

ok('发布 journal：蓝图已永久删除时隔离 journal，后续发布不被堵住', () => {
  const w = makeWorkspace('ws-journal-purged')
  const file = join(w, '.dsh-meow', 'memory.db')
  const pid = blueprint.createBlueprint({ title: '永久删除 journal', project: 'journal', workspace: w }).blueprint.id
  blueprint.upsertNode(pid, { title: '永久删除节点', content: '发布后永久删除。', level: 'fact', project: 'journal' })
  blueprint.publishBlueprint(pid, { expectedRevision: blueprint.previewPublish(pid).revision })
  const target = new DatabaseSync(file, { readOnly: true })
  const factId = String(target.prepare('SELECT id FROM fact LIMIT 1').get().id)
  target.close()
  blueprint.deleteBlueprint(pid)
  blueprint.purgeBlueprint(pid)

  const journalFile = join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')
  writeFileSync(
    journalFile,
    JSON.stringify({
      v: 1,
      phase: 'target-committed',
      publishId: 'pub_probe_orphan',
      blueprintId: pid,
      dbPath: file,
      ts: Date.now() + 1000,
      written: [{ nodeId: 'probe-node', memoryId: factId, level: 'fact' }],
      edges: [],
    }),
  )
  const out = blueprint.recoverPublishJournal()
  assert.equal(out.quarantined, true, '蓝图物理删除后 journal 只能隔离留证')
  assert.equal(out.reason, '蓝图已永久删除')
  assert.equal(existsSync(journalFile), false, '隔离后原 journal 不能继续堵住发布')
  assert.ok(out.file && existsSync(out.file), 'orphan 文件要留在盘上，现场可查')

  const nid = blueprint.createBlueprint({ title: '隔离后继续发布', project: 'journal', workspace: w }).blueprint.id
  blueprint.upsertNode(nid, { title: '后续节点', content: '隔离不能影响后续发布。', level: 'fact', project: 'journal' })
  const next = blueprint.publishBlueprint(nid, { expectedRevision: blueprint.previewPublish(nid).revision })
  assert.equal(next.ok, true, '隔离掉孤儿 journal 后，后续发布必须能继续')
  assert.equal(existsSync(out.file), true, '后续发布不能顺手删掉 orphan 证据')
  if (out.file) rmSync(out.file, { force: true })
  blueprint.deleteBlueprint(nid)
  blueprint.purgeBlueprint(nid)
})


await okAsync('发布 journal：另一个进程正在发布时，恢复必须等锁再读，不能删别人的 ready journal', async () => {
  const journalFile = join(process.env.DSH_HOME, 'memory-nebula', 'publish-journal.json')
  writeFileSync(
    journalFile,
    JSON.stringify({
      v: 1,
      phase: 'ready',
      publishId: 'pub_probe_live',
      blueprintId: 'missing',
      dbPath: dbFile,
      written: [{ level: 'fact', memoryId: 'not-committed-yet' }],
      edges: [],
    }),
  )
  const worker = join(tmp, 'recover-worker.mjs')
  writeFileSync(
    worker,
    `import { recoverPublishJournal } from ${JSON.stringify(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'blueprint.js')).href)}
try {
  console.log(JSON.stringify(recoverPublishJournal()))
} catch (err) {
  console.log(JSON.stringify({ ok: false, status: err?.status, code: err?.code, message: String(err?.message || err) }))
  process.exit(2)
}
`,
  )

  const lock = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  lock.exec('PRAGMA busy_timeout = 5000')
  lock.exec('BEGIN IMMEDIATE')
  const child = spawn(process.execPath, [worker], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => (stdout += d))
  child.stderr.on('data', (d) => (stderr += d))
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)))
  await new Promise((resolve) => setTimeout(resolve, 350))
  const early = child.exitCode !== null
  lock.exec('COMMIT')
  lock.close()
  const code = await exited
  assert.equal(early, false, 'sidecar 锁还没放，恢复进程不能提前结束：' + stdout + stderr)
  assert.equal(code, 0, '放锁后恢复应当正常结束：' + stdout + stderr)
  assert.equal(existsSync(journalFile), false, '目标库没有这次写入，恢复后应清掉 ready journal')
})

await okAsync('发布闸门：另一个进程占着 sidecar 写锁时，发布必须等锁而不是抢跑', async () => {
  const w = makeWorkspace('ws-publish-lock')
  const file = join(w, '.dsh-meow', 'memory.db')
  const lid = blueprint.createBlueprint({ title: '锁样例', project: 'lock', workspace: w }).blueprint.id
  blueprint.upsertNode(lid, { title: '锁节点', content: '锁正文。', level: 'fact', project: 'lock' })
  const preview = blueprint.previewPublish(lid)
  const worker = join(tmp, 'publish-worker.mjs')
  writeFileSync(
    worker,
    `import { publishBlueprint } from ${JSON.stringify(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'blueprint.js')).href)}
const [id, revision] = process.argv.slice(2)
try {
  const out = publishBlueprint(id, { expectedRevision: revision })
  console.log(JSON.stringify({ ok: true, created: out.created }))
} catch (err) {
  console.log(JSON.stringify({ ok: false, status: err?.status, code: err?.code, message: String(err?.message || err) }))
  process.exit(2)
}
`,
  )

  const lock = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  lock.exec('PRAGMA busy_timeout = 5000')
  lock.exec('BEGIN IMMEDIATE')
  const child = spawn(process.execPath, [worker, lid, preview.revision], {
    cwd: process.cwd(),
    env: { ...process.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (d) => (stdout += d))
  child.stderr.on('data', (d) => (stderr += d))
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)))
  await new Promise((resolve) => setTimeout(resolve, 350))
  const early = child.exitCode !== null
  lock.exec('COMMIT')
  lock.close()
  const code = await exited
  assert.equal(early, false, '锁还没放，发布进程不能提前结束：' + stdout + stderr)
  assert.equal(code, 0, '放锁后发布应当成功：' + stdout + stderr)
  assert.match(stdout, /"ok":true/)

  const check = new DatabaseSync(file, { readOnly: true })
  try {
    assert.equal(check.prepare('SELECT COUNT(*) AS n FROM fact').get().n, 1, '并发发布只能建一条记忆')
  } finally {
    check.close()
  }
  blueprint.deleteBlueprint(lid)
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

ok('发布回滚：同一毫秒内的外部改动也要跳过', () => {
  const w = makeWorkspace('ws-rollback-same-ms')
  const file = join(w, '.dsh-meow', 'memory.db')
  const rid = blueprint.createBlueprint({ title: '同毫秒回滚', project: 'demo', workspace: w }).blueprint.id
  const node = blueprint.upsertNode(rid, { title: '同毫秒事实', content: '第一版。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.publishBlueprint(rid)
  const mem = blueprint.getBlueprint(rid).nodes[0].memoryId
  blueprint.upsertNode(rid, { id: node.id, content: '第二版。' })
  const p2 = blueprint.publishBlueprint(rid)
  const pub = blueprint.listPublishes(rid).publishes.find((x) => x.id === p2.publishId)
  const read = () => {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      return db.prepare('SELECT content, status, updated_at FROM fact WHERE id = ?').get(mem)
    } finally {
      db.close()
    }
  }

  // 外部改动把 updated_at 写成了与 published_at 完全相同的毫秒：只看 > 会误判成“没人动过”。
  const db = new DatabaseSync(file)
  try {
    db.prepare('UPDATE fact SET content = ?, updated_at = ? WHERE id = ?').run('同毫秒改过。', pub.publishedAt, mem)
  } finally {
    db.close()
  }
  const skipped = blueprint.rollbackPublish(rid, p2.publishId)
  assert.equal(skipped.skipped, 1, '同一毫秒的外部改动也必须跳过')
  assert.equal(read().content, '同毫秒改过。', '跳过时正文保持外部改动')

  // 把内容拨回发布后的快照、时间仍停在同一毫秒：这时才是没人动过，可以恢复。
  const reset = new DatabaseSync(file)
  try {
    reset.prepare('UPDATE fact SET content = ?, updated_at = ? WHERE id = ?').run('第二版。', pub.publishedAt, mem)
  } finally {
    reset.close()
  }
  const restored = blueprint.rollbackPublish(rid, p2.publishId)
  assert.equal(restored.restoredRows, 1, '快照未变时仍应恢复')
  assert.equal(read().content, '第一版。', '正文应当回到第二次发布前')
  blueprint.deleteBlueprint(rid)
})

ok('回收站：删除只打标记，恢复节点完整，永久删除才清掉', () => {
  const sidecar = join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db')
  const tid = blueprint.createBlueprint({ title: '回收站样例', project: 'demo', workspace: ws }).blueprint.id
  const root = blueprint.upsertNode(tid, { title: '根', content: '根正文。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.upsertNode(tid, { parentId: root.id, title: '子', content: '子正文。', level: 'fact', project: 'demo' })
  const nodesBefore = count(sidecar, 'blueprint_nodes')

  const deleted = blueprint.deleteBlueprint(tid)
  assert.equal(deleted.trashed, true, '删除应当返回回收站标记')
  assert.equal(deleted.id, tid)
  assert.ok(deleted.deletedAt > 0, '应当记录删除时间')
  assert.ok(!blueprint.listBlueprints().some((b) => b.id === tid), '回收站里的蓝图不能出现在正常列表')
  const row = blueprint.listTrash().find((b) => b.id === tid)
  assert.ok(row, '回收站列表应当包含它')
  assert.equal(row.nodeCount, 2, '回收站要显示节点数')
  assert.ok(row.deletedAt > 0)
  assert.throws(
    () => blueprint.getBlueprint(tid),
    (err) => err?.status === 404,
    '已删除蓝图按 id 读取应当 404',
  )

  const back = blueprint.restoreBlueprintFromTrash(tid)
  assert.equal(back.blueprint.id, tid)
  assert.equal(back.nodes.length, 2, '恢复后两个节点都要回来')
  assert.ok(back.nodes.some((n) => n.parentId === root.id), '父子边也要回来')
  assert.ok(blueprint.listBlueprints().some((b) => b.id === tid), '恢复后回到正常列表')
  assert.ok(!blueprint.listTrash().some((b) => b.id === tid), '恢复后离开回收站')

  assert.throws(
    () => blueprint.purgeBlueprint(tid),
    /回收站/,
    '正常列表里的蓝图不能被永久删除',
  )
  blueprint.deleteBlueprint(tid)
  assert.equal(count(sidecar, 'blueprint_nodes'), nodesBefore, '软删除本身不能删节点')
  const purged = blueprint.purgeBlueprint(tid)
  assert.equal(purged.purged, true)
  assert.equal(count(sidecar, 'blueprint_nodes'), nodesBefore - 2, '永久删除才清节点')
  assert.throws(() => blueprint.restoreBlueprintFromTrash(tid), (err) => err?.status === 404)
})

ok('永久删除清掉发布树边，保留已发布记忆', () => {
  const w = makeWorkspace('ws-purge-edges')
  const f = join(w, '.dsh-meow', 'memory.db')
  const id = blueprint.createBlueprint({ title: '清树边', project: 'demo', workspace: w }).blueprint.id
  const root = blueprint.upsertNode(id, { title: '根', content: '根正文。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.upsertNode(id, { parentId: root.id, title: '子', content: '子正文。', level: 'fact', project: 'demo' })
  blueprint.publishBlueprint(id)
  assert.equal(count(f, 'memory_tree'), 2, '发布后应当有两条树边')
  const factBefore = count(f, 'fact')

  blueprint.deleteBlueprint(id)
  const purged = blueprint.purgeBlueprint(id)
  assert.equal(purged.purged, true)
  assert.equal(count(f, 'memory_tree'), 0, '永久删除应当清掉这张图的树边')
  assert.equal(count(f, 'fact'), factBefore, '已经发布出去的记忆不能被删')
  assert.equal(blueprint.publishedTree(w).edges.length, 0, '面板不再返回孤儿树边')
})

ok('永久删除清掉自定义目录的树边', () => {
  const w = makeWorkspace('ws-purge-custom', '.dsh-custom')
  const f = join(w, '.dsh-custom', 'memory.db')
  const id = blueprint.createBlueprint({ title: '自定义目录', project: 'demo', workspace: w }).blueprint.id
  const root = blueprint.upsertNode(id, { title: '根', content: '自定义目录正文。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.upsertNode(id, { parentId: root.id, title: '子', content: '自定义子正文。', level: 'fact', project: 'demo' })
  blueprint.publishBlueprint(id, { dirName: '.dsh-custom' })
  assert.equal(count(f, 'memory_tree'), 2, '自定义目录发布后应当有两条树边')
  const factBefore = count(f, 'fact')

  blueprint.deleteBlueprint(id)
  const purged = blueprint.purgeBlueprint(id)
  assert.equal(purged.edgeCleanup.cleaned.length, 1, '应当从发布明细找到自定义目标库')
  assert.equal(purged.edgeCleanup.cleaned[0].edges, 2, '应当清掉两条自定义目录树边')
  assert.equal(count(f, 'memory_tree'), 0, '自定义目录的树边也要清掉')
  assert.equal(count(f, 'fact'), factBefore, '自定义目录里已发布的记忆不能被删')
})

ok('永久删除清掉换过目录的每一份树边', () => {
  const w = makeWorkspace('ws-purge-multi')
  const a = makeMemoryDb(w, '.dsh-a')
  const b = makeMemoryDb(w, '.dsh-b')
  const id = blueprint.createBlueprint({ title: '换目录', project: 'demo', workspace: w }).blueprint.id
  const root = blueprint.upsertNode(id, { title: '根', content: '换目录正文。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.upsertNode(id, { parentId: root.id, title: '子', content: '换目录子正文。', level: 'fact', project: 'demo' })

  blueprint.publishBlueprint(id, { dirName: '.dsh-a' })
  blueprint.publishBlueprint(id, { dirName: '.dsh-b' })
  assert.equal(count(a, 'memory_tree'), 2, 'A 目录应当有两条树边')
  assert.equal(count(b, 'memory_tree'), 2, 'B 目录应当有两条树边')
  const factsA = count(a, 'fact')
  const factsB = count(b, 'fact')

  blueprint.deleteBlueprint(id)
  const purged = blueprint.purgeBlueprint(id)
  assert.equal(purged.edgeCleanup.cleaned.length, 2, '两个目标库都应当被清边')
  assert.equal(count(a, 'memory_tree'), 0, 'A 目录树边要清掉')
  assert.equal(count(b, 'memory_tree'), 0, 'B 目录树边要清掉')
  assert.equal(count(a, 'fact'), factsA, 'A 目录记忆保留')
  assert.equal(count(b, 'fact'), factsB, 'B 目录记忆保留')
})

ok('永久删除不会跟着发布明细跑到工作区外', () => {
  const w = makeWorkspace('ws-purge-outside')
  const insideFile = join(w, '.dsh-meow', 'memory.db')
  const id = blueprint.createBlueprint({ title: '工作区外', project: 'demo', workspace: w }).blueprint.id
  blueprint.upsertNode(id, { title: '根', content: '工作区内正文。', level: 'fact', project: 'demo' })
  blueprint.publishBlueprint(id)

  const outsideDir = join(tmp, 'outside-purge')
  mkdirSync(outsideDir, { recursive: true })
  const outsideFile = join(outsideDir, 'memory.db')
  const outside = new DatabaseSync(outsideFile)
  try {
    outside.exec(`CREATE TABLE memory_tree (
      child_id TEXT NOT NULL,
      parent_id TEXT NOT NULL DEFAULT '',
      blueprint_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (child_id, parent_id, blueprint_id)
    )`)
    outside
      .prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)')
      .run('outside-child', '', id, Date.now())
  } finally {
    outside.close()
  }

  const pub = blueprint.listPublishes(id).publishes[0]
  const side = openStore()
  side
    .prepare('UPDATE blueprint_publishes SET detail = ? WHERE id = ?')
    .run(JSON.stringify({ written: [], backup: { dbPath: outsideFile, edges: [], rows: [] } }), pub.id)

  blueprint.deleteBlueprint(id)
  const purged = blueprint.purgeBlueprint(id)
  assert.equal(purged.purged, true)
  assert.equal(count(outsideFile, 'memory_tree'), 1, '工作区外的库不能被碰')
  assert.equal(count(insideFile, 'memory_tree'), 0, '默认目录的树边仍要清掉')
})

ok('回滚不会跟着快照明细跑到工作区外', () => {
  const w = makeWorkspace('ws-rollback-outside')
  const id = blueprint.createBlueprint({ title: '回滚越界', project: 'demo', workspace: w }).blueprint.id
  blueprint.upsertNode(id, { title: '根', content: '工作区内正文。', level: 'fact', project: 'demo' })
  const published = blueprint.publishBlueprint(id)

  const outsideDir = join(tmp, 'outside-rollback')
  mkdirSync(outsideDir, { recursive: true })
  const outsideFile = join(outsideDir, 'memory.db')
  const outside = new DatabaseSync(outsideFile)
  try {
    outside.exec(`CREATE TABLE memory_tree (
      child_id TEXT NOT NULL,
      parent_id TEXT NOT NULL DEFAULT '',
      blueprint_id TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (child_id, parent_id, blueprint_id)
    )`)
    outside
      .prepare('INSERT INTO memory_tree (child_id, parent_id, blueprint_id, created_at) VALUES (?, ?, ?, ?)')
      .run('outside-child', '', id, Date.now())
  } finally {
    outside.close()
  }

  openStore()
    .prepare('UPDATE blueprint_publishes SET detail = ? WHERE id = ?')
    .run(JSON.stringify({ written: [], backup: { dbPath: outsideFile, edges: [], rows: [] } }), published.publishId)

  assert.throws(
    () => blueprint.rollbackPublish(id, published.publishId),
    (err) => {
      assert.equal(err.status, 409, '越界回滚应当明确拒绝')
      assert.match(err.message, /工作区/, '错误里要说清目标库不在当前工作区')
      return true
    },
    '回滚只能写当前工作区的记忆库',
  )
  assert.equal(count(outsideFile, 'memory_tree'), 1, '工作区外的树边不能被碰')
})

ok('目标库被锁时拒绝永久删除，蓝图留在回收站', () => {
  const w = makeWorkspace('ws-purge-locked')
  const f = join(w, '.dsh-meow', 'memory.db')
  const id = blueprint.createBlueprint({ title: '锁住的目标库', project: 'demo', workspace: w }).blueprint.id
  const root = blueprint.upsertNode(id, { title: '根', content: '锁住正文。', level: 'fact', project: 'demo' }).nodes[0]
  blueprint.upsertNode(id, { parentId: root.id, title: '子', content: '锁住子正文。', level: 'fact', project: 'demo' })
  blueprint.publishBlueprint(id)
  assert.equal(count(f, 'memory_tree'), 2, '发布后应当有两条树边')

  const lock = new DatabaseSync(f)
  lock.exec('PRAGMA busy_timeout = 0')
  lock.exec('BEGIN IMMEDIATE')
  try {
    blueprint.deleteBlueprint(id)
    assert.throws(
      () => blueprint.purgeBlueprint(id),
      (err) => {
        assert.equal(err.status, 409)
        assert.match(err.message, /树边没清掉/)
        return true
      },
      '目标库被锁时必须拒绝永久删除',
    )
    const row = openStore().prepare('SELECT deleted_at FROM blueprints WHERE id = ?').get(id)
    assert.ok(row, '蓝图不能被删掉')
    assert.ok(Number(row.deleted_at) > 0, '蓝图要留在回收站')
    assert.equal(count(f, 'memory_tree'), 2, '锁住的库树边仍在，不能被静默丢掉')
  } finally {
    lock.exec('ROLLBACK')
    lock.close()
  }

  const purged = blueprint.purgeBlueprint(id)
  assert.equal(purged.purged, true)
  assert.equal(count(f, 'memory_tree'), 0, '解锁后重试要能清干净')
})

ok('工作区记忆库路径围栏：dirName 只能是单段目录名，不能跑出工作区', () => {
  const guardWs = makeWorkspace('ws-guard')
  const guardFile = join(guardWs, '.dsh-meow', 'memory.db')
  const guardBp = blueprint.createBlueprint({ title: '路径围栏', project: 'guard', workspace: guardWs }).blueprint.id
  blueprint.upsertNode(guardBp, { title: '根', content: '围栏正文。', level: 'fact', project: 'guard' })
  const before = count(guardFile, 'fact')
  const escaped = join(tmp, 'escape', 'memory.db')
  const badNames = [
    '..\\escape',
    '../escape',
    'C:\\escape',
    'nested/memory',
    'CON',
    'con.txt',
    'NUL',
    'COM1',
    'LPT9',
    'CONIN$',
    'foo.',
    'foo ',
    '...',
    'a\nb',
  ]

  for (const bad of badNames) {
    assert.throws(
      () => blueprint.candidatesInWorkspace(guardWs, 'x', 5, bad),
      (err) => err?.status === 400,
      `候选检索必须拒绝 dirName=${bad}`,
    )
    assert.throws(
      () => blueprint.previewPublish(guardBp, { dirName: bad }),
      (err) => err?.status === 400,
      `预演必须拒绝 dirName=${bad}`,
    )
  }

  assert.throws(
    () => blueprint.publishBlueprint(guardBp, { dirName: '..\\escape' }),
    (err) => err?.status === 400,
    '发布必须拒绝跑出工作区的目录名',
  )
  assert.throws(
    () => blueprint.publishBlueprint(guardBp, { dirName: 'CON' }),
    (err) => err?.status === 400,
    '发布必须拒绝 Windows 保留设备名',
  )
  assert.equal(count(guardFile, 'fact'), before, '被拒的发布不能往原工作区写行')
  assert.equal(existsSync(escaped), false, '被拒的发布不能在工作区外建库')

  // 围栏不是把正常目录名也挡住：只是名字里带 con/com 不算保留名。
  for (const good of ['conifer', 'console', 'com10', 'foo.bar', 'a-b', '.dsh-meow']) {
    assert.equal(
      blueprint.candidatesInWorkspace(guardWs, 'x', 5, good).candidates.length,
      0,
      `合法目录名必须照常放行：${good}`,
    )
  }

  assert.throws(
    () => blueprint.createFromTemplate({
      template: 'from-memory',
      title: '坏目录名',
      project: 'guard',
      workspace: guardWs,
      memoryIds: ['whatever'],
      dirName: '..\\escape',
    }),
    (err) => err?.status === 400,
    '从记忆库导入必须拒绝坏目录名',
  )
  assert.throws(
    () => blueprint.adoptNode(guardBp, { memoryId: 'whatever', dirName: '..\\escape' }),
    (err) => err?.status === 400,
    '收编必须拒绝坏目录名',
  )
  assert.throws(
    () => blueprint.publishedTree(guardWs, '..\\escape'),
    (err) => err?.status === 400,
    '树读取必须拒绝坏目录名',
  )

  // 合法的单段目录名照旧能走通，围栏不是把正常路径也挡住。
  assert.equal(blueprint.previewPublish(guardBp).canPublish, true)
  assert.equal(blueprint.candidatesInWorkspace(guardWs, 'x', 5, '.dsh-meow').candidates.length, 0)
  blueprint.deleteBlueprint(guardBp)
  blueprint.purgeBlueprint(guardBp)
})

// [0.62.11 · P1-2] 发布是第二个写者：覆盖正文必须留底，且不许顺手改人的判断。
ok('P1-2 发布覆盖正文留底、不复活、不降级、关键词取并集', () => {
  const p12ws = makeWorkspace('ws-p1-2')
  const p12db = join(p12ws, '.dsh-meow', 'memory.db')
  const bp = blueprint.createBlueprint({ title: 'P1-2', project: 'p12', workspace: p12ws }).blueprint.id
  blueprint.upsertNode(bp, { title: '根', content: '第一版正文。', level: 'fact', importance: 1, keywords: '蓝图词' })
  const firstPub = blueprint.publishBlueprint(bp)
  const nodeId = blueprint.getBlueprint(bp).nodes[0].id
  const memId = firstPub.written[0].memoryId
  assert.ok(memId, '第一次发布应当写出记忆 id')

  const seed = new DatabaseSync(p12db)
  try {
    seed
      .prepare(`UPDATE fact SET content = ?, status = ?, importance = ?, keywords = ? WHERE id = ?`)
      .run('人工润色过的正文。', 'archived', 4, JSON.stringify(['人工', '保留']), memId)
  } finally {
    seed.close()
  }

  blueprint.upsertNode(bp, { id: nodeId, content: '蓝图第二版正文。', importance: 1, keywords: '蓝图新词' })
  blueprint.publishBlueprint(bp)

  const check = new DatabaseSync(p12db, { readOnly: true })
  try {
    const row = check.prepare('SELECT content, status, importance, keywords FROM fact WHERE id = ?').get(memId)
    assert.equal(row.content, '蓝图第二版正文。', '正文应当被发布覆盖')
    assert.equal(row.status, 'archived', '已归档的记忆不该被发布静默复活')
    assert.equal(Number(row.importance), 4, '蓝图不该把人工调过的权重拍回 1')
    const kw = JSON.parse(String(row.keywords))
    for (const want of ['人工', '保留', '蓝图新词']) assert.ok(kw.includes(want), `关键词应当是并集，缺 ${want}：${row.keywords}`)
    const rev = check
      .prepare('SELECT content FROM memory_revisions WHERE memory_id = ? ORDER BY id DESC')
      .all(memId)
    assert.ok(
      rev.some((one) => String(one.content) === '人工润色过的正文。'),
      `覆盖之前必须留底，实际 revisions=${JSON.stringify(rev)}`,
    )
  } finally {
    check.close()
  }
  blueprint.deleteBlueprint(bp)
  blueprint.purgeBlueprint(bp)
})

const { closeStore } = await import(pathToFileURL(at('vendor', 'dsh-memory-nebula', 'lib', 'host', 'store.js')).href)
closeStore()
rmSync(tmp, { recursive: true, force: true })
console.log(`probe-blueprint: ${passed} 项判据全部通过`)
