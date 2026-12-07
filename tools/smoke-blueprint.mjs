/**
 * 蓝图 HTTP 冒烟：独立引擎里走一遍 建蓝图 → 加节点 → 发布 → 出现在图里。
 * 运行：node tools/smoke-blueprint.mjs
 */
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, existsSync, openSync, readFileSync, closeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'
// check-all 会故意把 cwd 换到临时空目录：脚本路径从 _root.mjs 取，不靠 process.cwd()、
// 也不自己算 dirname——根只有一个出处。
import { root as REPO } from './_root.mjs'
const ENGINE = join(REPO, 'vendor', 'dsh-memory-nebula', 'lib', 'standalone.mjs')

const ROOT = mkdtempSync(join(tmpdir(), 'nebula-bp-http-'))
const HOME = join(ROOT, 'dsh-home')
const WS = join(ROOT, 'ws')
const PORT = 7913
const ORIGIN = `http://127.0.0.1:${PORT}`
const ENGINE_LOG = join(ROOT, 'engine.log')
const engineLogFd = openSync(ENGINE_LOG, 'a')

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
  id TEXT PRIMARY KEY, title TEXT, content TEXT NOT NULL, importance INTEGER NOT NULL DEFAULT 1,
  keywords TEXT NOT NULL DEFAULT '[]', status TEXT NOT NULL DEFAULT 'active', source_session TEXT,
  doc_id TEXT, doc_title TEXT, hit_count INTEGER NOT NULL DEFAULT 0, read_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_accessed_at INTEGER
`
mkdirSync(join(WS, '.dsh-meow'), { recursive: true })
const seed = new DatabaseSync(join(WS, '.dsh-meow', 'memory.db'))
seed.exec(`CREATE TABLE soul (${COMMON})`)
seed.exec(`CREATE TABLE user (${COMMON})`)
seed.exec(`CREATE TABLE project (${COMMON}, project TEXT NOT NULL, subcategory TEXT)`)
seed.exec(`CREATE TABLE fact (${COMMON}, project TEXT)`)
seed.exec(`CREATE TABLE lesson (${COMMON}, corrected INTEGER NOT NULL DEFAULT 0, project TEXT)`)
seed.exec(`CREATE TABLE topic (${COMMON}, goal TEXT, project TEXT)`)
seed.exec(`CREATE TABLE rules (${COMMON}, project TEXT)`)
const ts = Date.now()
seed
  .prepare('INSERT INTO fact (id, title, content, importance, project, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
  .run('seed-0000001', '种子事实', '让星图里至少有一个工作区节点。', 2, 'demo', ts, ts)
seed.close()

const child = spawn(
  process.execPath,
  [ENGINE, '--port', String(PORT), '--root', ROOT],
  {
    cwd: REPO,
    env: { ...process.env, DSH_HOME: HOME },
    stdio: ['ignore', engineLogFd, engineLogFd],
    windowsHide: true,
  },
)

async function call(path, options = {}) {
  const res = await fetch(ORIGIN + '/api/memory-nebula' + path, {
    ...options,
    headers: {
      origin: ORIGIN,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    data = text
  }
  if (!res.ok) throw new Error(`${path} → ${res.status} ${text.slice(0, 300)}`)
  return data
}

let failed = null
try {
  let ready = false
  for (let i = 0; i < 60; i++) {
    try {
      await call('/ping')
      ready = true
      break
    } catch {
      await sleep(500)
    }
  }
  assert.ok(ready, '独立引擎 30 秒内没有起来')

  const bpId = await (async () => {
    const list = await call('/blueprints')
    ok('新库没有蓝图，但工作区列表里有假工作区', () => {
      assert.equal(list.blueprints.length, 0)
      assert.ok(
        list.workspaces.some((w) => w.path.replace(/[\\/]+$/, '') === WS.replace(/[\\/]+$/, '')),
        '工作区列表应当包含假工作区',
      )
    })
    const created = await call('/blueprints', {
      method: 'POST',
      body: { title: 'HTTP 冒烟', project: 'demo', workspace: WS },
    })
    ok('建蓝图', () => assert.ok(created.blueprint.id))
    return created.blueprint.id
  })()

  const rootId = await (async () => {
    const withRoot = await call('/blueprint/node', {
      method: 'POST',
      body: { blueprintId: bpId, title: '根', content: '根节点正文。', level: 'project', project: 'demo', subcategory: 'overview', importance: 3 },
    })
    ok('加根节点', () => assert.equal(withRoot.nodes.length, 1))
    const id = withRoot.nodes[0].id
    const withChild = await call('/blueprint/node', {
      method: 'POST',
      body: { blueprintId: bpId, parentId: id, title: '子', content: '子节点正文。', level: 'fact', importance: 2 },
    })
    ok('加子节点', () => assert.equal(withChild.nodes.length, 2))
    return id
  })()

  const pub = await call('/blueprint/publish', { method: 'POST', body: { id: bpId } })
  ok('发布两条', () => assert.equal(pub.published, 2))

  ok('记忆真写进工作区库', () => {
    const raw = new DatabaseSync(join(WS, '.dsh-meow', 'memory.db'), { readOnly: true })
    try {
      assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM fact').get().n, 2)
      const edge = raw.prepare('SELECT child_id, parent_id FROM memory_tree WHERE parent_id IS NOT NULL').get()
      assert.ok(edge, '应当有树边')
    } finally {
      raw.close()
    }
  })

  const graph = await call('/graph')
  ok('发布后星图里看得见', () => {
    // /graph 对外只给 label（publicGraph 的 shape()），没有 title 字段。
    const labels = graph.nodes.map((n) => String(n.label || ''))
    assert.ok(labels.some((l) => l.startsWith('根')), '根节点应当出现在星图里')
    assert.ok(labels.some((l) => l.startsWith('子')), '子节点应当出现在星图里')
  })

  ok('星图里画出了蓝图父子边', () => {
    assert.ok(graph.edges.some((e) => e.t === 'tree'), '应当有一条 type=tree 的边')
    assert.ok(graph.nodes.some((n) => n.label && n.label.startsWith('根')), '根节点还在图里')
  })

  const detail = await call('/blueprint?id=' + encodeURIComponent(bpId))
  ok('详情已是 published 且每个节点带 memoryId', () => {
    assert.equal(detail.blueprint.status, 'published')
    assert.ok(detail.nodes.every((n) => n.memoryId))
  })

  const dup = await call('/blueprint/duplicate', { method: 'POST', body: { id: bpId } })
  ok('复制一张：副本是草稿，节点带过来但不带记忆引用', () => {
    assert.match(dup.blueprint.title, /副本/)
    assert.equal(dup.blueprint.status, 'draft')
    assert.equal(dup.nodes.length, 2)
    assert.ok(dup.nodes.every((n) => !n.memoryId && !n.adopted))
    assert.ok(dup.nodes.some((n) => n.parentId), '副本内部父子关系要保留')
  })

  const dump = await call('/blueprint/export?id=' + encodeURIComponent(bpId))
  const imported = await call('/blueprint/import', { method: 'POST', body: JSON.parse(JSON.stringify(dump)) })
  ok('导出再导入：副本是草稿，树上关系还在', () => {
    assert.equal(dump.nodes.length, 2)
    assert.equal(imported.blueprint.status, 'draft')
    assert.equal(imported.nodes.length, 2)
    const top = imported.nodes.find((n) => !n.parentId)
    const kid = imported.nodes.find((n) => n.parentId)
    assert.ok(top && kid, '导入后应当有一对父子')
    assert.equal(kid.parentId, top.id)
    assert.ok(imported.nodes.every((n) => !n.memoryId && !n.adopted))
  })

  const preview = await call('/blueprint/preview?id=' + encodeURIComponent(bpId))
  ok('发布预演：已发布的节点算更新，树边数对得上', () => {
    assert.equal(preview.canPublish, true)
    assert.equal(preview.counts.total, 2)
    assert.equal(preview.counts.update, 2)
    assert.equal(preview.counts.links, 1)
  })

  const hist = await call('/blueprint/publishes?id=' + encodeURIComponent(bpId))
  ok('发布历史经 HTTP 读得出来', () => {
    assert.equal(hist.publishes.length, 1, '应当有一条发布记录')
    assert.equal(hist.publishes[0].written, 2, '这次发布写了两条')
    assert.equal(hist.publishes[0].created, 2, '首次发布两条都是新建')
  })

  const hits = await call('/blueprint/candidates?id=' + encodeURIComponent(bpId) + '&q=' + encodeURIComponent('至少有一个'))
  const adopted = await call('/blueprint/adopt', {
    method: 'POST',
    body: { blueprintId: bpId, memoryId: 'seed-0000001', parentId: rootId },
  })
  const adoptedNode = adopted.nodes.find((n) => n.memoryId === 'seed-0000001')
  ok('收编经 HTTP 挂上已有记忆', () => {
    assert.equal(hits.candidates.length, 1, '应当搜到种子事实')
    assert.equal(hits.candidates[0].id, 'seed-0000001')
    assert.ok(adoptedNode, '收编后应当多一个节点')
    assert.equal(adoptedNode.adopted, true, '节点应当标记为收编')
  })

  const repub = await call('/blueprint/publish', { method: 'POST', body: { id: bpId } })
  ok('收编后发布只补树边，不改原文', () => {
    assert.equal(repub.published, 3, '应当算上收编的那一条')
    const raw = new DatabaseSync(join(WS, '.dsh-meow', 'memory.db'), { readOnly: true })
    try {
      const row = raw.prepare('SELECT content FROM fact WHERE id = ?').get('seed-0000001')
      assert.equal(row.content, '让星图里至少有一个工作区节点。', '原文不得被发布改写')
      assert.ok(raw.prepare('SELECT 1 FROM memory_tree WHERE child_id = ?').get('seed-0000001'), '应当补一条树边')
    } finally {
      raw.close()
    }
  })

  const reordered = await call('/blueprint/reorder', {
    method: 'POST',
    body: { blueprintId: bpId, id: adoptedNode.id, direction: 'up' },
  })
  ok('同层排序经 HTTP 生效', () => {
    assert.equal(reordered.moved, true, '收编节点应当能上移')
    const siblings = reordered.nodes.filter((n) => n.parentId === rootId)
    assert.equal(siblings[0].memoryId, 'seed-0000001', '上移后收编节点排在兄弟最前')
    assert.deepEqual(siblings.map((n) => n.ord), [0, 1], '整层应当重排成 0..n-1')
  })

  const page = await fetch(ORIGIN + '/api/memory-nebula/blueprint.html')
  const html = await page.text()
  ok('蓝图页可打开且是蓝图页', () => {
    assert.equal(page.status, 200)
    assert.ok(html.includes('人造记忆蓝图'), '页面标题应当是人造记忆蓝图')
  })

  const script = await fetch(ORIGIN + '/api/memory-nebula/blueprint.js')
  const js = await script.text()
  ok('蓝图页带节点查找器（输入框 + 命中高亮 + 回车跳转 + 镜头居中）', () => {
    assert.ok(html.includes('id="findInput"'), '页面上应当有查找输入框')
    assert.ok(html.includes('id="findCount"'), '页面上应当有匹配计数')
    assert.ok(js.includes('function findHits'), '客户端应当有 findHits')
    assert.ok(js.includes('function centerOn'), '客户端应当有 centerOn')
    assert.ok(js.includes('function findNext'), '客户端应当有 findNext')
  })

  console.log(`smoke-blueprint: ${passed} 项判据通过（发布 2 条，星图可见）`)
} catch (err) {
  failed = err
  try {
    const log = readFileSync(ENGINE_LOG, 'utf8').trim()
    if (log) console.log('FAIL 引擎日志：\n' + log.slice(-1500))
  } catch {
    /* 日志读不出来不改变结论 */
  }
} finally {
  child.kill()
  await sleep(800)
  try {
    closeSync(engineLogFd)
  } catch {
    /* 已经关了 */
  }
  for (let i = 0; i < 5 && existsSync(ROOT); i++) {
    try {
      rmSync(ROOT, { recursive: true, force: true })
    } catch {
      await sleep(400)
    }
  }
}
if (failed) {
  console.error(failed.stack || failed)
  process.exitCode = 1
}
