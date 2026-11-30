/**
 * 真引擎端到端探针：删除（归档）到底彻不彻底。
 *
 * 为什么要有这一支：`memory_update status=archived` 在本项目里是软删——条目还留在库里，
 * 召回侧靠 status 过滤「假装看不见」。可星图是**另一份**索引，它建图时不看 status，
 * 于是「删了」的记忆还带着边留在图上：inspect 的连接数、link path 的证据链、
 * 体检的 hubs 都还指着它。PLAN §3.2 B（P7 修订）要求三条正向判据，这里就是它的机器验：
 *   ① 用原关键词检索（本地 / 星图 / 相似）不许再出现被删条目；
 *   ② 被删 id 在建图层面的入度=出度=0（建图直接跳过 archived/deleted）；
 *   ③ `link path A→B` 必经被删 id 时必须说「路径不存在」，不许拐弯说「还没建到」。
 *
 * 另外顺手卡一条启动竞态：引擎刚起来、liveFacade 还没绑实例时，`nebula_link` 曾经
 * 抛 `nebula.link is not a function`——那句错误会把人引向「版本不对」，方向全错。
 *
 * 做法：临时 DSH_HOME + 临时工作区，按生产布局建 `.dsh-meow/memory.db`、把工作区登记进
 * `storages/workspace.json`，然后只通过统一工具面操作，最后直接问建图适配器与星图。
 * 只读断言、不碰真实 DSH_HOME，跑完删临时目录。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-delete-home-'))
process.env.DSH_HOME = home

// meow 依赖 @deepseek-ai/dsh-llm 的两个纯函数；探针里不需要真模型
const stubDir = mkdtempSync(join(tmpdir(), 'macro-delete-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(
  stubFile,
  'export function createUserMessage(init){return {role:"user",...init}}\nexport function boundContextSummary(t){return String(t).slice(0,120)}\nexport default {createUserMessage, boundContextSummary}\n',
)
registerHooks({ resolve: (s, c, next) => (s === '@deepseek-ai/dsh-llm' ? { url: pathToFileURL(stubFile).href, shortCircuit: true } : next(s, c)) })

let failures = 0
let checks = 0
function check(name, ok, detail = '') {
  checks += 1
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

const noop = () => {}

const tools = new Map()
const services = {
  tools: { register: (d) => (tools.set(d.name, d), () => tools.delete(d.name)), get: (n) => tools.get(n), list: () => [...tools.keys()] },
  systemPrompt: { section: noop, context: noop, tools: noop, variable: noop },
}
const makeCtx = () => {
  const base = {
    get: (n) => services[n],
    effect(fn) {
      const d = typeof fn === 'function' ? fn() : undefined
      return typeof d === 'function' ? d : () => {}
    },
    on: () => noop,
    inject(deps, cb) {
      return typeof cb === 'function' ? cb(makeCtx()) : makeCtx()
    },
    plugin(mod, cfg) {
      const a = typeof mod === 'function' ? mod : mod?.apply
      if (typeof a === 'function') {
        try {
          return a(makeCtx(), cfg)
        } catch (e) {
          console.log('  (子插件抛错)', mod?.name, e.message)
        }
      }
    },
    tools: services.tools,
    systemPrompt: services.systemPrompt,
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    webServer: { registerRoutes: () => noop, route: () => noop },
    connection: { on: () => noop },
    settings: { get: () => undefined, set: noop, watch: () => noop },
    configEditor: { register: () => noop },
    reflect: { get: () => undefined },
    session: null,
  }
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) })
}

const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
const meowHome = join(home, 'storages', 'meow-memory')
mkdirSync(meowHome, { recursive: true })

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
Meow.getDb(ws, '.dsh-meow')
// 信任门：window-index 里登记过的窗口启动时会被 seed 成受信任工作区
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-delete': ws }), 'utf8')
// 星图的工作区来源 = 注册表（生产就是这个文件）
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-delete': { path: ws, title: 'probe-delete' } } } }),
  'utf8',
)

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
await host.apply(makeCtx(), { meow: { promptLang: 'zh', homeDir: meowHome }, nebula: {}, flushThrottleMs: 0 })

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-delete' } } } }
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
async function run(name, args) {
  const def = tools.get(name)
  if (!def) throw new Error(`工具缺失：${name}`)
  return def.execute(args, exec)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// 星图首轮建图是后台任务：先等它建起来，别把「还没建」判成「没连上」
async function waitForGraph(label, timeoutMs = 60000) {
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < timeoutMs) {
    last = text(await run('memory_admin', { action: 'stats' }))
    if (!last.includes('星图现在还是空的') && /记忆/.test(last)) return last
    await sleep(2000)
  }
  console.log(`  (等不到 ${label}：${last.split('\n')[0]})`)
  return last
}

// ---------- D1 写入两条记忆 ----------
const ra = text(await run('memory_remember', {
  content: '删除彻底性探针甲：部署脚本用 rsync 同步到 staging',
  project: '删除探针',
  keywords: ['鲸落甲', 'rsync', 'staging', '部署', '同步', '探针', '删除', '星图', '归档'],
  importance: 2,
  level: 'fact',
}))
const rb = text(await run('memory_remember', {
  content: '删除彻底性探针乙：staging 回滚只要把 symlink 切回去',
  project: '删除探针',
  keywords: ['鲸落乙', 'symlink', '回滚', '部署', '探针', '删除', '星图', '归档', '连线'],
  importance: 2,
  level: 'fact',
}))
const idA = (ra.match(/id=([0-9a-z][0-9a-z-]{5,})/) ?? [])[1]
const idB = (rb.match(/id=([0-9a-z][0-9a-z-]{5,})/) ?? [])[1]
check('D1 两条记忆写入', Boolean(idA && idB), `${idA} / ${idB}`)
// 回执里的短 id 是「最短唯一前缀」（`lib/macro/shortid.js` 的 `shortIdsOf`：8 位起，撞车就往下加长）。
// 这里不能硬切 8 位——同一批写入的两条 id 前缀常常在 8 位上撞车（都是同一个 base36 时间戳开头），
// 那样 A 的 8 位前缀正好是 B 唯一前缀的前缀，检索结果里出现 B 就会被判成「返回了已归档的 A」。
// 探针的库是干净的临时库，只有这两条，所以「B 不以它为前缀」就是最短唯一前缀。
let sidLen = 8
const idAStr = String(idA ?? '')
while (sidLen < idAStr.length && String(idB ?? '').startsWith(idAStr.slice(0, sidLen))) sidLen += 1
const sidA = idAStr.slice(0, sidLen)

await waitForGraph('首轮建图', 60000)

// ---------- D2 启动竞态：link 不许报 is not a function ----------
const linked = text(await run('memory_link', { action: 'link', a: idA, b: idB, note: '删除探针：先连上再删' }))
check('D2 link 不再报 is not a function', !/is not a function/.test(linked), linked.split('\n')[0])
check('D2 link 固化成功', /已固化连线/.test(linked), linked.split('\n')[0])

// ---------- D3 路径存在 ----------
const pathBefore = text(await run('memory_link', { action: 'path', a: idA, b: idB }))
check('D3 A→B 有路径', !/路径不存在|没有连上|还没建到|图是空的/.test(pathBefore), pathBefore.split('\n')[0])

// ---------- D4 归档 A ----------
const arch = text(await run('memory_update', { id: idA, status: 'archived' }))
check('D4 A 归档成功', /已更新/.test(arch), arch.split('\n')[0])

// ---------- D5 本地检索 / 相似检索当场就不许再出现它 ----------
const local = text(await run('memory_search', { query: '鲸落甲', mode: 'local', k: 5 }))
check('D5 本地检索不再返回被删条目', sidA.length > 0 && !local.includes(sidA), local.split('\n')[0])
const similar = text(await run('memory_search', { query: '', mode: 'similar', id: idB, k: 5 }))
check('D5 相似检索不再返回被删条目', !similar.includes(sidA), similar.split('\n')[0])

// ---------- D6 建图层面：归档条目被跳过（入度=出度=0） ----------
const adapter = await import(pathToFileURL(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'adapters', 'meow.js')).href)
const store = adapter.detect().find((s) => s.path === ws)
const scanned = store ? adapter.scan(store) : { nodes: [] }
const nodes = Array.isArray(scanned) ? scanned : (scanned.nodes ?? [])
check('D6 建图跳过归档条目（入度=出度=0）', nodes.length > 0 && !nodes.some((n) => String(n.uid) === idA), `节点 ${nodes.length}`)
check('D6 建图仍收活跃条目', nodes.some((n) => String(n.uid) === idB), `节点 ${nodes.length}`)

// ---------- D7 等一轮 12s 巡检：图里节点真的掉到 1 个，召回也不再出现它 ----------
// 弱写法只要「召回里没有这个 id」就能过——可图还是归档前的旧快照时也可能恰好不匹配，
// 那就等于没验。所以先盯着节点数从 2 掉到 1，证明这一轮重建真的跳过了归档条目。
const num = (s, label) => Number(new RegExp(`${label}\\s*(\\d+)`).exec(s)?.[1] ?? -1)
const t0 = Date.now()
let statsBody = ''
while (Date.now() - t0 < 40000) {
  statsBody = text(await run('memory_admin', { action: 'stats' }))
  if (num(statsBody, '记忆') === 1) break
  await sleep(2000)
}
check('D7 重建后图里只剩活跃的那条（2→1）', num(statsBody, '记忆') === 1, `记忆 ${num(statsBody, '记忆')}`)
const graphRecall = text(await run('memory_search', { query: '鲸落甲', mode: 'graph', k: 5 }))
check('D7 星图召回不再返回被删条目', !graphRecall.includes(sidA), graphRecall.split('\n')[0])

// ---------- D8 路径必经已删节点 ⇒ 必须说「路径不存在」 ----------
const pathAfter = text(await run('memory_link', { action: 'path', a: idA, b: idB }))
check('D8 A→B 路径不存在', /路径不存在/.test(pathAfter), pathAfter.split('\n')[0])
check('D8 文案说清「归档不等于删除」', /归档不等于删除/.test(pathAfter), pathAfter.split('\n')[0])
// 软删的正向另一半：正文还在，memory_read 仍读得到
const reread = text(await run('memory_read', { id: idA }))
check('D8 归档后正文仍读得到（软删不是真删）', /rsync/.test(reread) && /已归档|archived/.test(reread), reread.split('\n')[0])

console.log(failures === 0 ? 'PASS 删除彻底性三条判据全过' : `FAIL ${failures}/${checks} 条不成立`)
try { Meow.closeAllDbs?.() } catch {}
try { rmSync(home, { recursive: true, force: true, maxRetries: 1, retryDelay: 10 }) } catch {}
try { rmSync(stubDir, { recursive: true, force: true, maxRetries: 1, retryDelay: 10 }) } catch {}
process.exit(failures === 0 ? 0 : 1)
