/**
 * [0.52.0] memory_search mode="list" 的探针。
 *
 * 钉的是「按条件浏览」这一层的边界：
 *   ① 默认只列 active，project / level / status / days 都是硬过滤；
 *   ② recent / created / importance 三种排序稳定，offset + k 不重不漏；
 *   ③ 列表只读当前状态，不跑关键词检索、不读写预计算缓存；
 *   ④ 空结果、越界 offset、非法参数都要说清原因，不能静默返回空；
 *   ⑤ `query` 与 list 互斥——想按词查就回到 local，不能把列表伪装成检索。
 */
import { mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
let fail = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : `  ${detail}`}`)
  } else {
    fail += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail === '' ? '' : `  ${detail}`}`)
  }
}

const sandboxHome = mkdtempSync(join(tmpdir(), 'dsh-list-'))
process.env.DSH_HOME = sandboxHome
const workspace = join(sandboxHome, 'workspace')
const dir = '.dsh-meow'
const NOW = Date.parse('2026-12-06T12:00:00Z')
const ID = {
  a: 'ls000001aaaaaaaaaaaaaaaaaaaaaaaaaaa',
  b: 'ls000002aaaaaaaaaaaaaaaaaaaaaaaaaaa',
  c: 'ls000003aaaaaaaaaaaaaaaaaaaaaaaaaaa',
  d: 'ls000004aaaaaaaaaaaaaaaaaaaaaaaaaaa',
  e: 'ls000005aaaaaaaaaaaaaaaaaaaaaaaaaaa',
  f: 'ls000006aaaaaaaaaaaaaaaaaaaaaaaaaaa',
}
const short = (id) => id.slice(0, 8)

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { runList } = await import(pathToFileURL(join(root, 'lib', 'macro', 'list.js')).href)
const { createSearch } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'search.js')).href)

const db = Meow.getDb(workspace, dir)
const at = (day) => Date.parse(`2026-12-${String(day).padStart(2, '0')}T08:00:00Z`)
db.insert({ id: ID.a, level: 'fact', title: 'Alpha 最新', content: 'Alpha 最新正文。这一条用来验证 recent 排序。', importance: 4, project: 'alpha', keywords: ['alpha', 'recent'], status: 'active', created_at: at(1), updated_at: at(6) })
db.insert({ id: ID.b, level: 'fact', title: 'Alpha 次新', content: 'Alpha 次新正文。', importance: 2, project: 'alpha', keywords: ['alpha'], status: 'active', created_at: at(5), updated_at: at(5) })
db.insert({ id: ID.c, level: 'fact', title: 'Beta', content: 'Beta 正文。', importance: 3, project: 'beta', keywords: ['beta'], status: 'active', created_at: at(4), updated_at: at(4) })
db.insert({ id: ID.d, level: 'fact', title: 'Alpha 已归档', content: '已归档正文。', importance: 4, project: 'alpha', keywords: ['alpha'], status: 'archived', created_at: at(4), updated_at: at(4) })
db.insert({ id: ID.e, level: 'lesson', title: 'Alpha 旧教训', content: '旧教训正文。', importance: 1, project: 'alpha', keywords: ['alpha'], status: 'stale', created_at: at(3), updated_at: at(3) })
db.insert({ id: ID.f, level: 'topic', title: 'Alpha 主题', content: 'Alpha 主题正文。', importance: 3, project: 'alpha', keywords: ['alpha', 'topic'], goal: '验证列表排序', status: 'active', created_at: at(2), updated_at: at(2) })

const base = { workspace, dir, now: NOW }

// ── P0 默认只列 active，project 硬过滤 ─────────────────────────────
{
  const text = runList({ ...base, project: 'alpha', sort: 'recent', limit: 10 })
  check('P0a 默认只列 active：共 3 条', text.includes('共 3 条'), text.split('\n')[0])
  check('P0b project=alpha 不混入 beta', !text.includes(short(ID.c)))
  check('P0c 已归档条目不在默认列表里', !text.includes(short(ID.d)))
  check('P0d stale 条目不在默认列表里', !text.includes(short(ID.e)))
  check('P0e 主题层条目会被列表读到', text.includes(short(ID.f)))
  check('P0f 列表首行带 mode=list 的身份', text.includes('mode=list'))
}

// ── P1 recent 排序：updated_at 优先 ────────────────────────────────
{
  const text = runList({ ...base, project: 'alpha', sort: 'recent', limit: 10 })
  const ia = text.indexOf(short(ID.a))
  const ib = text.indexOf(short(ID.b))
  const iv = text.indexOf(short(ID.f))
  check('P1a recent 按 updated_at：A > B > F', ia >= 0 && ib >= 0 && iv >= 0 && ia < ib && ib < iv, `${ia}/${ib}/${iv}`)
}

// ── P2 created / importance 排序 ───────────────────────────────────
{
  const text = runList({ ...base, project: 'alpha', sort: 'created', limit: 10 })
  const ib = text.indexOf(short(ID.b))
  const iv = text.indexOf(short(ID.f))
  const ia = text.indexOf(short(ID.a))
  check('P2a created 按创建时间：B > F > A', ib >= 0 && iv >= 0 && ia >= 0 && ib < iv && iv < ia)
  const byImp = runList({ ...base, project: 'alpha', sort: 'importance', limit: 10 })
  const ia2 = byImp.indexOf(short(ID.a))
  const iv2 = byImp.indexOf(short(ID.f))
  const ib2 = byImp.indexOf(short(ID.b))
  check('P2b importance 按重要度：A(4) > F(3) > B(2)', ia2 >= 0 && iv2 >= 0 && ib2 >= 0 && ia2 < iv2 && iv2 < ib2)
}

// ── P3 level / status / days 过滤 ──────────────────────────────────
{
  const factOnly = runList({ ...base, project: 'alpha', level: 'fact', limit: 10 })
  check('P3a level=fact 只留 fact 层', factOnly.includes(short(ID.a)) && !factOnly.includes(short(ID.f)))
  const allStatus = runList({ ...base, project: 'alpha', status: 'all', limit: 10 })
  check('P3b status=all 共 5 条', allStatus.includes('共 5 条'), allStatus.split('\n')[0])
  check('P3c status=all 标出 archived', allStatus.includes('archived') && allStatus.includes(short(ID.d)))
  check('P3d status=all 标出 stale', allStatus.includes('stale') && allStatus.includes(short(ID.e)))
  const recentDays = runList({ ...base, project: 'alpha', days: 3, limit: 10 })
  check('P3e days=3 按更新时间留 A/B', recentDays.includes(short(ID.a)) && recentDays.includes(short(ID.b)) && !recentDays.includes(short(ID.f)))
}

// ── P4 offset 分页不重不漏 ─────────────────────────────────────────
{
  const first = runList({ ...base, project: 'alpha', sort: 'recent', offset: 0, limit: 2 })
  const second = runList({ ...base, project: 'alpha', sort: 'recent', offset: 2, limit: 2 })
  check('P4a 第一页 2 条并给下一页 offset', first.includes(short(ID.a)) && first.includes(short(ID.b)) && first.includes('offset=2'), first.split('\n').slice(-1)[0])
  check('P4b 第二页只留第 3 条', second.includes(short(ID.f)) && !second.includes(short(ID.a)) && !second.includes(short(ID.b)))
  check('P4c 最后一页说已到底', second.includes('最后一页'))
  const beyond = runList({ ...base, project: 'alpha', offset: 99, limit: 2 })
  check('P4d offset 越界要解释', beyond.includes('超过总数') && beyond.includes('没有条目'), beyond.split('\n')[0])
}

// ── P5 空结果与非法参数 ────────────────────────────────────────────
{
  const empty = runList({ ...base, project: 'none', limit: 10 })
  check('P5a 空结果说明是筛选没命中', empty.includes('没有符合条件') && empty.includes('status=all'))
  let badSort = ''
  try {
    runList({ ...base, sort: 'random' })
  } catch (err) {
    badSort = String(err.message)
  }
  check('P5b 非法 sort 明确报错', badSort.includes('sort') && badSort.includes('recent'))
  let badStatus = ''
  try {
    runList({ ...base, status: 'deleted' })
  } catch (err) {
    badStatus = String(err.message)
  }
  check('P5c 非法 status 明确报错', badStatus.includes('status') && badStatus.includes('active'))
}

// ── P6 接进 memory_search：list 不调用本地检索 ─────────────────────
{
  let calls = 0
  const exec = {
    agent: { session: { header: { cwd: workspace } } },
    visibility: { hidden: null },
  }
  const flow = {
    async flushLinks() {},
    async call() {
      calls += 1
      throw new Error('list 模式不该调用 memory_search')
    },
    async tryCall() {
      calls += 1
      throw new Error('list 模式不该调用星图')
    },
  }
  const tool = createSearch({ flow, config: { precomputed: 'on' }, meowDir: () => dir, rerankState: () => null, denseState: () => null })
  const out = await tool.execute({ mode: 'list', project: 'alpha', k: 2 }, exec)
  check('P6a mode=list 走列表且不调用检索', calls === 0 && out.includes('共 3 条'), `calls=${calls}`)
  check('P6b mode=list 的卡片名是条件列表', tool.presentCall({ mode: 'list' }).title.includes('条件列表'))
  let queryErr = ''
  try {
    await tool.execute({ mode: 'list', query: 'alpha' }, exec)
  } catch (err) {
    queryErr = String(err.message)
  }
  check('P6c list 与 query 互斥并说明去路', queryErr.includes('list') && queryErr.includes('local'))
  check('P6d list 不读写预计算缓存（无 cached）', !out.includes('cached'))
}

// ── P7 超过 50 条时按 k 上限收口，不静默吞 ─────────────────────────
{
  for (let i = 0; i < 55; i += 1) {
    db.insert({ id: `ls1${String(i).padStart(5, '0')}aaaaaaaaaaaaaaaaaaaaaaaaa`, level: 'fact', title: `批量 ${i}`, content: `批量正文 ${i}`, importance: 1, project: 'bulk', status: 'active', created_at: at(1), updated_at: at(1) })
  }
  const text = runList({ ...base, project: 'bulk', k: 999, limit: 999 })
  check('P7a k 超过 50 时只列 50 条', (text.match(/^- \[/gm) ?? []).length === 50, `lines=${(text.match(/^- \[/gm) ?? []).length}`)
}

// ── P8 CLI 也能按条件浏览：无 query 可用，sort / offset 真透传 ─────────
{
  const cli = join(root, 'bin', 'macro-memory.mjs')
  const env = { ...process.env, DSH_HOME: sandboxHome }
  const run = (argv) => spawnSync(process.execPath, [cli, ...argv, '--cwd', workspace, '--no-nebula'], { env, encoding: 'utf8' })
  run(['trust', workspace])
  const first = run(['search', '--mode', 'list', '--project', 'alpha', '--sort', 'recent', '--k', '1', '--json'])
  let parsed = null
  try {
    parsed = JSON.parse(first.stdout)
  } catch {}
  check('P8a CLI 无 query 也能列，JSON 走同一份回执', first.status === 0 && parsed?.text?.includes('mode=list') && parsed.text.includes('Alpha 最新'), `exit=${first.status}`)
  const second = run(['search', '--mode', 'list', '--project', 'alpha', '--sort', 'recent', '--offset', '1', '--k', '1'])
  check('P8b CLI 的 offset 真透传（第二页是 Alpha 次新）', second.status === 0 && second.stdout.includes('Alpha 次新') && !second.stdout.includes('Alpha 最新'))
  const badQuery = run(['search', 'alpha', '--mode', 'list'])
  check('P8c CLI 挡住 list + query 并指回 local', badQuery.status === 1 && badQuery.stdout.includes('按条件浏览') && badQuery.stdout.includes('--mode local'))
  const badSort = run(['search', '--mode', 'list', '--sort', 'random'])
  check('P8d CLI 的非法 sort 非零退出且说清取值', badSort.status !== 0 && badSort.stderr.includes('recent / created / importance'), `exit=${badSort.status}`)
}

db.close?.()
rmSync(sandboxHome, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) {
  console.log(`失败：${failures.join('、')}`)
  process.exit(1)
}
