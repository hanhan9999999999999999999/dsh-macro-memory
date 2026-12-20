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
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
const { runList, listPage } = await import(pathToFileURL(join(root, 'lib', 'macro', 'list.js')).href)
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

// ── P457 列表不再整表读正文：先取元数据筛选，只给当页回查全文 ───────────
{
  const origP = db.p.bind(db)
  const origList = db.list.bind(db)
  const seen = []
  const listCalls = []
  db.p = (sql) => {
    seen.push(String(sql))
    return origP(sql)
  }
  db.list = (...args) => {
    listCalls.push(args)
    return origList(...args)
  }
  let page
  try {
    page = listPage({ ...base, project: 'alpha', sort: 'recent', offset: 0, limit: 2 })
  } finally {
    db.p = origP
    db.list = origList
  }
  const fullScans = seen.filter((sql) => /^SELECT \* FROM (soul|user|rules|fact|lesson|topic|project)\b/i.test(sql)
    && !/\bWHERE id\s*(=|IN\s*\()/i.test(sql))
  check('P457a 列表第一趟不整表读正文（不调 db.list，也没有无 id 条件的 SELECT *）',
    listCalls.length === 0 && fullScans.length === 0,
    `db.list ${listCalls.length} 次，全表 SELECT * ${fullScans.length} 条：${fullScans[0] ?? '无'}`)
  const metaScans = seen.filter((sql) => /^SELECT id, status, /i.test(sql) && /\bFROM (soul|user|rules|fact|lesson|topic|project)\b/i.test(sql))
  check('P457b 元数据按层读取，且当页仍带完整正文与摘要',
    metaScans.length > 0 && page.total === 3 && page.rows.length === 2
      && page.rows.every((row) => typeof row.content === 'string' && row.content !== '' && row._summary !== ''),
    `元数据查询 ${metaScans.length} 条，rows=${page.rows.length}`)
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

// ── P9 可见性：mode=list 也是「读」，别人的 private 不能从这里整页翻出来 ─────────
{
  const hidden = new Set([ID.a])
  const text = runList({ ...base, project: 'alpha', hidden })
  check('P9a runList 接受隐藏集：被隐藏的条目既不列也不计数', text.includes('共 2 条') && !text.includes(short(ID.a)), text.split('\n')[0])
  check('P9b 其余条目照常列出', text.includes(short(ID.b)) && text.includes(short(ID.f)))
  const execHidden = {
    agent: { session: { header: { cwd: workspace } } },
    visibility: { hidden },
  }
  const tool = createSearch({ flow: { async flushLinks() {}, async call() { throw new Error('list 模式不该调用检索') }, async tryCall() { throw new Error('list 模式不该调用星图') } }, config: {}, meowDir: () => dir, rerankState: () => null, denseState: () => null })
  const out = await tool.execute({ mode: 'list', project: 'alpha' }, execHidden)
  check('P9c memory_search mode=list 走同一条可见性闸', !out.includes(short(ID.a)) && out.includes('共 2 条'), out.split('\n')[0])
  // [local-patch 2026-12-13 P45] 隐藏账里给 8 位短 id 也必须挡得住。
  const textShort = runList({ ...base, project: 'alpha', hidden: new Set([short(ID.a)]) })
  check('P9d 8 位短 id 也挡得住', textShort.includes('共 2 条') && !textShort.includes(short(ID.a)), textShort.split('\n')[0])
}

// ── P10 被夹过的数字要说出来：days / offset / k 夹完不吭声就等于「照你说的做了」 ─────────
{
  const exec = { agent: { session: { header: { cwd: workspace } } } }
  const run = (args) => createSearch({ flow: { async flushLinks() {}, async call() { throw new Error('list 模式不该调用检索') }, async tryCall() { throw new Error('list 模式不该调用星图') } }, config: {}, meowDir: () => dir, rerankState: () => null, denseState: () => null }).execute({ mode: 'list', project: 'alpha', ...args }, exec)
  const neg = await run({ days: -3 })
  check('P10a days 是负数：过滤没生效要说清，不能悄悄列全部', neg.includes('不是正数') && neg.includes('没生效'), neg.split('\n').slice(-2).join(' / '))
  const frac = await run({ days: 1.9 })
  check('P10b days 带零头：按 1 天算要说一声', frac.includes('按 1 天算'), frac.split('\n').slice(-1)[0])
  const off = await run({ offset: -2 })
  check('P10c offset 是负数：按 0 算要说一声（不能读成从末尾数）', off.includes('按 0 算') && off.includes('不是「从末尾数」'), off.split('\n').slice(-1)[0])
  const kzero = await run({ k: 0 })
  check('P10d k 小于 1：按 1 条算要说一声', kzero.includes('至少列 1 条'), kzero.split('\n').slice(-1)[0])
  const fine = await run({ days: 7 })
  check('P10e 正常值不许多话（days=7 没有夹值说明）', !fine.includes('按 7 天算') && !fine.includes('没生效'), fine.split('\n').slice(-1)[0])
}

// ── P258 list 模式的 limit 是 k 的备用分页名：要给 schema、要让位说明、报错要叫对名字 ─────
{
  const exec = { agent: { session: { header: { cwd: workspace } } } }
  const tool = createSearch({ flow: { async flushLinks() {}, async call() { throw new Error('list 模式不该调用检索') }, async tryCall() { throw new Error('list 模式不该调用星图') } }, config: {}, meowDir: () => dir, rerankState: () => null, denseState: () => null })
  const run = (args) => tool.execute({ mode: 'list', project: 'alpha', ...args }, exec)
  const limDesc = tool.parameters.properties.limit.description
  const kDesc = tool.parameters.properties.k.description
  check('P258a limit 说明写明 list 模式未给 k 时兼作每页条数', limDesc.includes('list') && limDesc.includes('k'), limDesc)
  check('P258b k 说明写明 list 模式 k 优先于 limit', kDesc.includes('list') && kDesc.includes('limit'), kDesc)
  const both = await run({ k: 2, limit: 1 })
  check('P258c k 和 limit 同时给：按 k 分页并说 limit 没用上', both.includes('第 1–2 条') && both.includes('k 和 limit 都给了') && both.includes('limit 这次没用上'), both.split('\n').slice(-2).join(' / '))
  const bothBad = await run({ k: 2, limit: true })
  check('P258d k 在时坏形状的 limit 不参与分页，仍须说明它没用上', bothBad.includes('第 1–2 条') && bothBad.includes('limit 这次没用上') && bothBad.includes('k 和 limit 都给了'), bothBad.split('\n').slice(-2).join(' / '))
  let limErr = ''
  try { await run({ limit: true }) } catch (e) { limErr = String(e?.message ?? e) }
  check('P258e 只给 limit 时坏形状报错要叫 limit，不叫 k', limErr.includes('limit 要给成数字') && limErr.includes('boolean') && !limErr.includes('k 要给成数字'), limErr)
  const limOk = await run({ limit: 2 })
  check('P258f 只给 limit 正常分页，不多话', limOk.includes('第 1–2 条') && !limOk.includes('没用上') && !limOk.includes('给的是「2」'), limOk.split('\n')[0])
  const ignoredNote = await run({ limit: 2, dedupe: false })
  check('P258g ignored 说明把 limit 备用名和 k 一起讲清', ignoredNote.includes('每页条数（k，未给时用 limit）') && ignoredNote.includes('dedupe'), ignoredNote.split('\n').slice(-1)[0])
}

// ── P11 标题/首句按码点截断：不能让 emoji 变成半个代理对 ───────────────
{
  const loneHigh = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/
  const loneLow = /(?:^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/
  const gid = 'ls000007aaaaaaaaaaaaaaaaaaaaaaaaaaa'
  // 47 个字符之后正好是高代理：旧写法 slice(0, 47) 会把它单独留下。
  db.insert({
    id: gid,
    level: 'fact',
    title: `${'A'.repeat(46)}😀掉在边界上`,
    content: `${'B'.repeat(34)}😀首句也被切开`,
    importance: 2,
    project: 'emoji',
    keywords: ['emoji', '边界'],
    status: 'active',
    created_at: at(7),
    updated_at: at(7),
  })
  const text = runList({ ...base, project: 'emoji', limit: 5 })
  check('P11a 标题截断处没有孤立代理（emoji 要么整个留、要么整个走）', !loneHigh.test(text) && !loneLow.test(text), text.split('\n').slice(0, 2).join(' / '))
  check('P11b 截断仍然真的截了（有省略号、没把整段标题塞进去）', text.includes('…') && !text.includes('掉在边界上'), text.split('\n')[1] ?? '')
}


// ── P12 已过期的条目在列表里要和活着的不一样（检索会压它、read 会说它过期，列表不能装看不见）
{
  const gone = 'ls000008bbbbbbbbbbbbbbbbbbbbbbbbbbb'
  const live = 'ls000009ccccccccccccccccccccccccccc'
  db.insert({ id: gone, level: 'fact', title: '临时条款', content: '临时条款：过期的那条。', importance: 1, project: 'ttl', keywords: ['ttl'], status: 'active', created_at: at(8), updated_at: at(8) })
  db.insert({ id: live, level: 'fact', title: '长期条款', content: '长期条款：还活着的那条。', importance: 2, project: 'ttl', keywords: ['ttl'], status: 'active', created_at: at(9), updated_at: at(9) })
  const { saveExpiry } = await import(pathToFileURL(join(root, 'lib', 'macro', 'expiry.js')).href)
  saveExpiry({ workspace, dir, id: gone, at: Date.parse('2020-01-01T00:00:00Z') })
  const text = runList({ ...base, project: 'ttl', limit: 5 })
  check('P12a 过期的条目标出「已过期（日期）」，不装成活着', text.includes('已过期（2020-01-01）'), text.split('\n').slice(0, 6).join(' / '))
  check('P12b 抬头说清这一页里有几条过期', text.includes('其中 1 条已过期'), text.split('\n')[0])
  check('P12c 没过期的那条没被误标', (text.match(/已过期（/g) ?? []).length === 1, String((text.match(/已过期（/g) ?? []).length))
}

// ── P326 全局项目条目对任意 project 过滤可见：list 与检索 / 星图同口径 ─────────
{
  const p326ws = join(sandboxHome, 'workspace-p326')
  const p326id = (n) => `p326${String(n).padStart(4, '0')}${'a'.repeat(28)}`
  const meowHome = join(sandboxHome, 'meow-home')
  const labelsDir = join(meowHome, 'prompts', 'p326')
  mkdirSync(labelsDir, { recursive: true })
  const zhLabels = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'prompts', 'zh', 'labels.md'), 'utf8')
  const customLabels = zhLabels.replace(/^(\s*-?\s*project\.global:\s*).*$/m, '$1全齐')
  if (customLabels === zhLabels) throw new Error('P326 夹具：zh labels 里没找到 project.global 行')
  writeFileSync(join(labelsDir, 'labels.md'), customLabels)
  Meow.setActiveHomeDir(meowHome)
  Meow.setPromptLang('p326')
  check('P326a 自定义语言包的全局标记已生效', Meow.globalProjectMarker() === '全齐' && Meow.isGlobalProject('全齐'), Meow.globalProjectMarker())

  const p326db = Meow.getDb(p326ws, dir)
  const p326row = (n, title, project) => ({
    id: p326id(n),
    level: 'fact',
    title,
    content: `${title} 的正文。`,
    importance: 2,
    ...(project === undefined ? {} : { project }),
    keywords: ['p326'],
    status: 'active',
    created_at: at(5),
    updated_at: at(5),
  })
  p326db.insert(p326row(1, 'P326 Gamma', 'gamma'))
  p326db.insert(p326row(2, 'P326 全局中文', '全局'))
  p326db.insert(p326row(3, 'P326 全局英文', 'global'))
  p326db.insert(p326row(4, 'P326 自定义全局', '全齐'))
  p326db.insert(p326row(5, 'P326 无项目', undefined))
  p326db.insert(p326row(6, 'P326 Beta', 'beta'))

  const gammaList = runList({ workspace: p326ws, dir, now: NOW, project: 'gamma', limit: 20 })
  const shows = (text, n) => text.includes(short(p326id(n)))
  check('P326b project=gamma 仍列出普通 gamma 条目且不混入 beta', shows(gammaList, 1) && !shows(gammaList, 6), gammaList.split('\n')[0])
  check('P326c project=gamma 列出 project=全局 的条目', shows(gammaList, 2))
  check('P326d project=gamma 列出 project=global 的条目', shows(gammaList, 3))
  check('P326e project=gamma 列出 promptLang 自定义全局标记的条目', shows(gammaList, 4))
  check('P326f project=gamma 列出 project=NULL 的全局条目', shows(gammaList, 5))
  const allList = runList({ workspace: p326ws, dir, now: NOW, project: '*', limit: 20 })
  check('P326g project=* 正对照仍列出全部六条', allList.includes('共 6 条') && [1, 2, 3, 4, 5, 6].every((n) => shows(allList, n)), allList.split('\n')[0])

  // [local-patch 2026-12-16 P347] 多项目字段里的全局标记不是项目成员：
  // 查询全局标记时只命中纯全局/空归属条目，不能把挂着真实项目的条目误收进来。
  p326db.insert(p326row(7, 'P347 混合中文', 'gamma,全局'))
  p326db.insert(p326row(8, 'P347 混合自定义', 'gamma,全齐'))
  const globalQuery = runList({ workspace: p326ws, dir, now: NOW, project: '全局', limit: 20 })
  check('P347a project=全局 命中纯全局/自定义全局/空归属，排除混合普通项目',
    [2, 3, 4, 5].every((n) => shows(globalQuery, n)) && !shows(globalQuery, 7) && !shows(globalQuery, 1) && !shows(globalQuery, 6),
    globalQuery.split('\n')[0])
  const customQuery = runList({ workspace: p326ws, dir, now: NOW, project: '全齐', limit: 20 })
  check('P347b project=全齐 不把 gamma,全齐 当成全局条目',
    shows(customQuery, 4) && shows(customQuery, 5) && !shows(customQuery, 8),
    customQuery.split('\n')[0])
  const gammaMixed = runList({ workspace: p326ws, dir, now: NOW, project: 'gamma', limit: 20 })
  check('P347c project=gamma 仍命中 gamma,全局 与 gamma,全齐',
    shows(gammaMixed, 7) && shows(gammaMixed, 8) && shows(gammaMixed, 1) && !shows(gammaMixed, 6),
    gammaMixed.split('\n')[0])
  p326db.close?.()
}

// ── P709：列表行日期跟随使用者的本地日历日 ──
{
  const localDay709 = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const offset709 = new Date(2027, 0, 5, 12, 0, 0).getTimezoneOffset()
  const boundary709 = new Date(2027, 0, 5, offset709 > 0 ? 23 : 0, 30, 0).getTime()
  const wantDay709 = localDay709(new Date(boundary709))
  const p709id = 'p709a001aaaaaaaaaaaaaaaaaaaaaaaa'
  const p709zero = 'p709b002bbbbbbbbbbbbbbbbbbbbbbbb'
  db.insert({ id: p709id, level: 'fact', title: 'P709 本地日期', content: '本地凌晨记下的条目。', importance: 2, project: 'p709-date', keywords: ['p709'], status: 'active', created_at: boundary709, updated_at: boundary709 })
  db.insert({ id: p709zero, level: 'fact', title: 'P709 零时间', content: '没有时间的旧条目。', importance: 2, project: 'p709-date', keywords: ['p709'], status: 'active', created_at: 0, updated_at: 0 })
  const shown709 = runList({ workspace, dir, now: boundary709 + 60000, project: 'p709-date', sort: 'recent', limit: 10 })
  const row709 = shown709.split('\n').find((one) => one.includes(short(p709id))) ?? ''
  const old709 = shown709.split('\n').find((one) => one.includes(short(p709zero))) ?? ''
  check('P709a 列表行按本机日历日显示时间，本地凌晨不会报成昨天', row709.includes(`· ${wantDay709} · p709-date · P709 本地日期`), JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, wantDay709, row709 }))
  check('P709b 正对照：缺失时间仍显示破折号，不借用当天日期', old709.includes('· — · p709-date · P709 零时间'), old709)
}

db.close?.()
rmSync(sandboxHome, { recursive: true, force: true })
console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) {
  console.log(`失败：${failures.join('、')}`)
  process.exit(1)
}
