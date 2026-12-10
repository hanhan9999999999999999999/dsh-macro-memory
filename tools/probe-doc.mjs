/**
 * 长文文档账（0.51.3 · PLAN-SCORE §7.2）。
 *
 * 量的是什么：以前宏记忆只有「一条一条」的概念，没有「一篇文档」。这个探针盯四件事：
 *   · **写得进**：`memory_remember` 的 docId/docTitle 真的落到七层表里，合并路径也会把
 *     文档归属补到旧条目上；只给标题不给 docId 时明说这个标题不生效。
 *   · **整篇读**：`memory_search({docScope})` 按 docId / 标题（大小写不敏感）把同一篇的
 *     条目全部取回，且 k / min_rel / band_keep / dedupe 都裁不掉它；没有 query 时按写入
 *     时间排，有 query 时按文档内相关度排；文档不存在时说的是「这篇没有」而不是「全库没有」。
 *   · **看得见**：`memory_project(group:"docs")` 按项目列出有几篇、每篇几条、最近一条。
 *   · **老库能长出新列**：把 doc_id/doc_title 从临时库删掉再打开，upgrade 会幂等补回，
 *     旧条目的正文一个字不丢（doc 字段为 null）。
 *
 * 全部用临时工作区 + 真 meow 引擎/真插件，不碰任何运行中的库。
 */
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const P = await import(pathToFileURL(join(root, 'lib/macro/defs/project.js')).href)
const R = await import(pathToFileURL(join(root, 'lib/macro/defs/remember.js')).href)
const S = await import(pathToFileURL(join(root, 'lib/macro/defs/search.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)

const WS = mkdtempSync(join(tmpdir(), 'probe-doc-'))
mkdirSync(join(WS, '.dsh-meow'), { recursive: true })
const DIR = '.dsh-meow'
const PROJECT = '长文项目'
const KW = ['长文', '文档', '探针', '整篇', '分组', '条目', '检索', '写入', '标题', '归属']
const exec = { agent: { session: { header: { cwd: WS } } } }

const tools = new Map()
Meow.registerMemoryTools((tool) => tools.set(tool.name, tool), DIR)
const call = (name, args, e = exec) => tools.get(name).execute(args, e)

let failures = 0
const ok = (cond, label, detail) => {
  if (!cond) failures += 1
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`)
}

// D1 七层表真有这两列，而且按文档查的索引也在。
{
  const db = Meow.getDb(WS, DIR)
  const cols = db.db.prepare("PRAGMA table_info('fact')").all().map((c) => c.name)
  const idx = db.db.prepare("PRAGMA index_list('fact')").all().map((x) => x.name)
  ok(cols.includes('doc_id') && cols.includes('doc_title'), 'D1 fact 表有 doc_id / doc_title 两列')
  ok(idx.includes('idx_fact_doc'), 'D1 fact 表有 (doc_id, created_at) 索引', idx.join(','))
}

// D2 写入：同一篇 5 条（跨 fact / lesson / topic），另一篇 2 条。
const write = async (content, extra = {}) => {
  const r = await call('memory_remember', {
    content,
    project: PROJECT,
    keywords: KW,
    importance: 2,
    ...extra,
  })
  return r
}
const docA = []
for (let i = 1; i <= 2; i += 1) docA.push(await write(`长文甲的第 ${i} 条事实。`, { docId: 'doc-a', docTitle: '长文甲' }))
docA.push(await write('长文甲的第 1 条教训。', { level: 'lesson', docId: 'doc-a', docTitle: '长文甲' }))
docA.push(await write('长文甲的第 1 条主题，讲海豚。', { level: 'topic', docId: 'doc-a', docTitle: '长文甲' }))
docA.push(await write('长文甲的第 2 条主题。', { level: 'topic', docId: 'doc-a', docTitle: '长文甲' }))
const docB = []
for (let i = 1; i <= 2; i += 1) docB.push(await write(`Beta 文档的第 ${i} 条。`, { docId: 'doc-b', docTitle: 'Alpha Doc' }))

ok(docA.every((r) => r.docId === 'doc-a' && r.docTitle === '长文甲'), 'D2 同一 docId 的五条都回传文档归属')
ok(docB.every((r) => r.docId === 'doc-b' && r.docTitle === 'Alpha Doc'), 'D2 第二篇的标题也能写进去')
{
  const rendered = tools.get('memory_remember').output.render({}, docA[0])[0].text
  ok(rendered.includes('文档：长文甲（doc-a）') && rendered.includes('无需重复调用本工具'), 'D2 写入回执把文档印出来，干净支不变', rendered.slice(0, 100))
}

// D2b 合并路径：同文再次 remember 会给旧条补上 doc_id，而不是只对新插入生效。
{
  const first = await write('合并挂文档的探针句。', { project: '长文合并项目' })
  const second = await write('合并挂文档的探针句。', { project: '长文合并项目', docId: 'doc-merge', docTitle: '合并篇' })
  ok(second.merged === true && second.docId === 'doc-merge', 'D2b 合并路径也回传 docId', `merged=${second.merged}`)
  const got = await call('memory_search', { docScope: 'doc-merge', k: 1 }, exec)
  ok(got.hits.length === 1 && got.hits[0].id === first.id, 'D2b 合并后旧条目真的挂到了文档上')
}

// D2c 只给 docTitle、不给 docId：标题没有分组键，必须明说没生效。
{
  const orphan = await write('只有标题没有文档 id 的探针句。', { docTitle: '孤儿标题' })
  const text = tools.get('memory_remember').output.render({}, orphan)[0].text
  ok((orphan.dropped ?? []).some((s) => s.includes('docTitle')) && text.includes('这几个参数没生效'), 'D2c 只给 docTitle 时明说它不生效', (orphan.dropped ?? []).join('；'))
  ok(orphan.docId === undefined, 'D2c 没给 docId 时不伪造文档归属')
}

// D3 整篇读：没有 query 时按写入时间排，五条一条不少。
{
  const got = await call('memory_search', { docScope: 'doc-a' }, exec)
  ok(got.hits.length === 5, 'D3 docScope 按 id 取回整篇 5 条', `${got.hits.length} 条`)
  ok(got.hits.every((h) => h.doc_id === 'doc-a' && h.doc_title === '长文甲'), 'D3 每条命中都带文档字段')
  ok(/文档视图：长文甲（doc-a）/.test(got.note) && /按写入时间排序/.test(got.note), 'D3 无 query 时说明按写入时间排')
}

// D4 整篇读绕开所有裁剪：k=1 / min_rel=0.99 / band_keep / dedupe 都不能把它收短。
{
  const got = await call('memory_search', {
    docScope: 'doc-a',
    k: 1,
    min_rel: 0.99,
    band_keep: true,
    dedupe: true,
  }, exec)
  ok(got.hits.length === 5, 'D4 k/min_rel/band_keep/dedupe 都不裁剪整篇', `${got.hits.length} 条`)
  ok(/整篇，不受 k \/ min_rel \/ band_keep \/ dedupe 裁剪/.test(got.note), 'D4 回执自报「整篇不受裁剪」')
}

// D5 标题也认，且大小写不敏感。
{
  const byTitle = await call('memory_search', { docScope: '长文甲' }, exec)
  const byAscii = await call('memory_search', { docScope: 'alpha doc' }, exec)
  ok(byTitle.hits.length === 5 && byTitle.note.includes('长文甲'), 'D5 用中文标题也能整篇取回')
  ok(byAscii.hits.length === 2 && byAscii.hits.every((h) => h.doc_id === 'doc-b'), 'D5 英文标题大小写不敏感', `${byAscii.hits.length} 条`)
}

// D6 有 query 时只在文档内排序，仍然一条不少。
{
  const got = await call('memory_search', { docScope: 'doc-a', query: '海豚', k: 1 }, exec)
  ok(got.hits.length === 5, 'D6 带 query 也只在这篇里排，不把其他条目混进来')
  ok(String(got.hits[0]?.content ?? '').includes('海豚'), 'D6 文档内相关度最高的排第一', String(got.hits[0]?.content ?? '').slice(0, 40))
  ok(/按文档内相关度排序/.test(got.note), 'D6 回执说明这是文档内排序')
}

// D7 找不到这篇：说「这篇没有」，不是「全库没有」。
{
  const got = await call('memory_search', { docScope: 'doc-missing', k: 3 }, exec)
  ok(got.hits.length === 0 && /没有找到「doc-missing」这篇文档/.test(got.note), 'D7 缺失文档有专门提示')
  ok(/不是「全库没有相关记忆」/.test(got.note), 'D7 缺失文档不冒充全库零命中')
}

// D8 插件层白名单：docId/docTitle 与 docScope 必须原样送到引擎。
{
  let rememberPayload = null
  const rememberFlow = {
    async call(name, args) {
      if (name === 'memory_remember') {
        rememberPayload = args
        return { text: '✅ 记忆已写入', value: { id: '0mdocpluginremember000000000000000' } }
      }
      return { text: '', value: {} }
    },
    async applyLinks() { return '' },
  }
  const rememberTool = R.createRemember({
    flow: rememberFlow,
    config: { autoSupersede: 'off', consolidate: 'off', salienceHint: 'off', expiry: false },
    meowDir: () => DIR,
  })
  await rememberTool.execute({ content: '插件层透传文档字段。', project: PROJECT, keywords: KW, importance: 1, docId: 'doc-plugin', docTitle: '插件篇' }, exec)
  ok(rememberPayload?.docId === 'doc-plugin' && rememberPayload?.docTitle === '插件篇', 'D8 createRemember 把 docId/docTitle 透传给引擎')
  ok(rememberTool.parameters.properties.docId && rememberTool.parameters.properties.docTitle, 'D8 createRemember 的参数表声明了文档字段')

  let searchPayload = null
  const searchTool = S.createSearch({
    flow: {
      async call(name, args) {
        if (name === 'memory_search') searchPayload = args
        return { text: '命中 0 条', value: { hits: [] } }
      },
      async flushLinks() {},
    },
    config: {},
    meowDir: () => DIR,
  })
  await searchTool.execute({ docScope: 'doc-a', expand: false }, exec)
  ok(searchPayload?.docScope === 'doc-a', 'D8 createSearch 把 docScope 透传给引擎')
  ok(searchTool.parameters.properties.docScope && !(searchTool.parameters.required ?? []).includes('query'), 'D8 createSearch 声明 docScope，且 query 不再硬必填')
  let spreadCalls = 0
  const scopedTool = S.createSearch({
    flow: {
      async call(name) {
        if (name === 'memory_search') return { text: '命中 1 条', value: { hits: [{ id: 'x', content: '文档内的海豚条目' }] } }
        return { text: '', value: {} }
      },
      async tryCall(name) {
        if (name === 'nebula_recall') spreadCalls += 1
        return { entry: true, text: '星图节点', value: { nodes: [{ id: 'outside', content: '篇外条目' }] } }
      },
      async flushLinks() {},
    },
    config: {},
    meowDir: () => DIR,
  })
  const scopedText = String(await scopedTool.execute({ docScope: 'doc-a', query: '海豚' }, exec))
  ok(spreadCalls === 0 && scopedText.includes('docScope 只读这一篇'), 'D8 docScope 带 query 时不调用星图扩散，并说明只读这一篇')
}

// D9 项目文档视图：按 doc 聚合、带标题/条数/最近日期/整篇出口。
{
  const projectTool = P.createProject({
    flow: { call: async () => ({ text: '引擎的项目视图不该被调用' }) },
    config: { projectMaxChars: P.PROJECT_MAX_CHARS },
    meowDir: () => DIR,
  })
  const projExec = { agent: { session: { header: { cwd: WS } } } }
  const text = String(await projectTool.execute({ project: PROJECT, group: 'docs' }, projExec))
  ok(/文档视图（2 篇 \/ 7 条）/.test(text), 'D9 项目文档视图按 doc 聚合篇数与条数', text.split('\n')[0])
  ok(text.includes('长文甲（doc-a） 5 条') && text.includes('Alpha Doc（doc-b） 2 条'), 'D9 每篇有标题、id、条数')
  ok(/最近 \d{4}-\d{2}-\d{2}/.test(text) && text.includes('memory_search({docScope:"doc-a"})'), 'D9 每篇有最近日期与整篇读出口')
  // 不许钉「最新两条一定是哪两条」：同一毫秒写进来的几条 updated_at 一模一样，靠不靠 id 兜底是产品的事，
  // 这条判的是「每篇只给两条、给的确实是本篇的、余下条数说清楚」。
  const rows = text.split('\n')
  // 篇的先后按「最近」排，doc-b 是后写的、可能排在前面——所以按当前所在的篇逐行归位，不靠段落顺序。
  const subByDoc = { 'doc-a': [], 'doc-b': [] }
  let cur = ''
  for (const l of rows) {
    const m = l.startsWith('- ') ? l.match(/（(doc-[a-z])）/) : null
    if (m) {
      cur = m[1]
      continue
    }
    if (cur !== '' && l.startsWith('  · [') && !l.includes('另 ')) subByDoc[cur].push(l)
  }
  const subA = subByDoc['doc-a']
  const subB = subByDoc['doc-b']
  ok(
    subA.length === 2 && subB.length === 2 && subA.every((l) => l.includes('长文甲')) && text.includes('另 3 条'),
    'D9 每篇给前两条摘要，余下条数说清楚',
    `doc-a ${subA.length} 条 / doc-b ${subB.length} 条；doc-a 首条「${subA[0]?.slice(6, 28) ?? '-'}」`,
  )

  const limited = String(await projectTool.execute({ project: PROJECT, group: 'docs', limit: 1 }, projExec))
  ok((limited.match(/^- .+（doc-/gm) ?? []).length === 1 && limited.includes('还有 1 篇没列'), 'D9 limit 只列一篇，并自报还有几篇')

  const full = String(await projectTool.execute({ project: PROJECT, group: 'docs', budget: 0 }, projExec))
  ok(full.includes('长文甲（doc-a）') && full.includes('Alpha Doc（doc-b）'), 'D9 budget=0 不按上限裁篇')
}

// D10 老库补列：删掉两列再打开，upgrade 补回，旧正文不丢、doc 字段为 null。
{
  const WS2 = mkdtempSync(join(tmpdir(), 'probe-doc-old-'))
  mkdirSync(join(WS2, '.dsh-meow'), { recursive: true })
  const path = join(WS2, '.dsh-meow', 'memory.db')
  const first = new Meow.MemoryDb(path)
  first.insert({ level: 'fact', content: '老库里的一条正文。', project: PROJECT, keywords: KW, importance: 2, doc_id: 'doc-old', doc_title: '旧篇' })
  first.close()

  const raw = new DatabaseSync(path)
  raw.exec('DROP INDEX IF EXISTS idx_fact_doc')
  raw.exec('ALTER TABLE fact DROP COLUMN doc_id')
  raw.exec('ALTER TABLE fact DROP COLUMN doc_title')
  raw.close()

  const reopened = new Meow.MemoryDb(path)
  const cols = reopened.db.prepare("PRAGMA table_info('fact')").all().map((c) => c.name)
  const rows = reopened.list('fact', {})
  ok(cols.includes('doc_id') && cols.includes('doc_title'), 'D10 删掉列后重开，upgrade 幂等补回两列')
  ok(rows.length === 1 && rows[0].content === '老库里的一条正文。' && rows[0].doc_id === null, 'D10 老条目正文不丢，文档字段为 null')
  reopened.close()
}

console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`)
if (failures !== 0) process.exitCode = 1
