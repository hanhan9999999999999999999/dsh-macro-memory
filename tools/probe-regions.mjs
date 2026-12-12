// 手动星图区域（star_regions）专项探针。
// 只碰临时 DSH_HOME：起一个内存 HTTP，把 store / 路由 / 校验 / 演示只读一次走完。
import http from 'node:http'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = mkdtempSync(join(tmpdir(), 'nebula-regions-'))
process.env.DSH_HOME = home

const { registerRoutes } = await import('../vendor/dsh-memory-nebula/lib/host/http.js')
const store = await import('../vendor/dsh-memory-nebula/lib/host/store.js')

let handler = null
registerRoutes({ register: (d) => { handler = d.handler } }, null, () => {}, { mode: 'standalone' })
const server = http.createServer((req, res) => handler(req, res))
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const port = server.address().port
const origin = `http://127.0.0.1:${port}`
const base = `${origin}/api/memory-nebula`

const results = []
function ok(name, cond, extra) {
  results.push({ name, ok: !!cond })
  if (cond) console.log('PASS ' + name)
  else console.error('FAIL ' + name + (extra === undefined ? '' : '  ' + JSON.stringify(extra)))
}

async function call(method, path, body, opts = {}) {
  const headers = {}
  if (opts.origin === undefined) headers.origin = origin
  else if (opts.origin !== null) headers.origin = opts.origin
  if (body !== undefined) headers['content-type'] = opts.contentType || 'application/json'
  const res = await fetch(base + path, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
  let json = null
  try { json = await res.json() } catch { /* 空响应或非 JSON 都当 null */ }
  return { status: res.status, json }
}

const points = [{ x: 0.1, y: 0.2 }, { x: 0.9, y: 0.2 }, { x: 0.5, y: 0.95 }]
const square = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]

/* ---------- 静态接线：表、路由、客户端入口都在 ---------- */
const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8')
const storeSrc = read('../vendor/dsh-memory-nebula/lib/host/store.js')
const httpSrc = read('../vendor/dsh-memory-nebula/lib/host/http.js')
const apiSrc = read('../vendor/dsh-memory-nebula/lib/web/api.js')
const renderSrc = read('../vendor/dsh-memory-nebula/lib/web/render.js')
const appSrc = read('../vendor/dsh-memory-nebula/lib/web/app.js')

ok('store 建 star_regions 表', /CREATE TABLE IF NOT EXISTS star_regions/.test(storeSrc))
ok('store 导出三个区域方法', /export function (getRegions|putRegion|deleteRegion)/.test(storeSrc))
ok('http 三条 /star/regions 路由', (httpSrc.match(/\/star\/regions/g) || []).length >= 3)
ok('/ingest 进限速表（脚本循环 POST 不再能把宿主钉在建图上）', /'\/ingest':\s*300/.test(httpSrc) && /请求太频繁/.test(httpSrc))
ok('api 有 regions/saveRegion/resetRegion', /regions:\s*\(/.test(apiSrc) && /saveRegion:/.test(apiSrc) && /resetRegion:/.test(apiSrc))
ok('render 暴露 setRegions 与编辑入口', /setRegions\s*[:(]/.test(renderSrc) && /beginRegionEdit/.test(renderSrc))
ok('手动轮廓优先于自动凹包', /manual\s*=\s*true/.test(renderSrc) && /state\.regions\.get/.test(renderSrc))
ok('app 保存 / 复位 / 编辑守卫生效', /API\.saveRegion/.test(appSrc) && /API\.resetRegion/.test(appSrc) && /state\.regionEdit/.test(appSrc))

/* ---------- 写入与读回 ---------- */
let r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'proj-a', points })
ok('PUT 200', r.status === 200, r)
ok('PUT 回显同一组点', JSON.stringify(r.json?.region?.points) === JSON.stringify(points), r.json)

r = await call('GET', '/star/regions')
ok('GET 全部读到 1 条', r.status === 200 && r.json?.regions?.length === 1, r)
ok('GET 点序不丢', JSON.stringify(r.json?.regions?.[0]?.points) === JSON.stringify(points), r.json)

r = await call('GET', '/star/regions?workspace=ws-a')
ok('GET 按 workspace 读到', r.status === 200 && r.json?.regions?.length === 1, r)
r = await call('GET', '/star/regions?workspace=ws-none')
ok('GET 别的 workspace 为空', r.status === 200 && r.json?.regions?.length === 0, r)

r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'square', points: square })
ok('4 点轮廓可写', r.status === 200, r)
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'min3', points: points })
ok('正好 3 点可写', r.status === 200, r)
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'max64', points: Array.from({ length: 64 }, (_, i) => ({ x: (i % 8) / 7, y: Math.floor(i / 8) / 7 })) })
ok('正好 64 点可写', r.status === 200, r)

/* ---------- 写接口只认同源：别的 loopback 端口不算自己 ---------- */
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'evil', points }, { origin: 'http://127.0.0.1:1' })
ok('跨端口的 loopback Origin 写 → 403', r.status === 403, r)
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'evil2', points }, { origin: 'http://localhost:3000' })
ok('localhost 别的端口的 Origin 写 → 403', r.status === 403, r)
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'evil3', points }, { origin: 'null' })
ok('Origin: null 的写 → 403', r.status === 403, r)
r = await call('PUT', '/star/regions', { workspace: 'ws-a', project: 'script', points }, { origin: null })
ok('无 Origin 的本机脚本写 → 200', r.status === 200, r)
r = await call('GET', '/star/regions')
ok('被拒的写没有落库', r.status === 200 && !(r.json?.regions || []).some((x) => ['evil', 'evil2', 'evil3'].includes(x.project)), r.json)

/* ---------- 事件表：被拒的写与成功的写都留痕，且能被读回 ---------- */
r = await call('GET', '/events?limit=50')
const evts = r.json?.events || []
ok(
  '被拒的跨站写记了一条 write.reject（带 origin）',
  r.status === 200 && evts.some((e) => e.kind === 'write.reject' && /127\.0\.0\.1:1|localhost:3000/.test(e.payload)),
  evts.filter((e) => e.kind === 'write.reject').slice(0, 2),
)
ok(
  '成功的区域写记了一条 region.save（点数对得上）',
  evts.some((e) => e.kind === 'region.save' && e.payload.includes('"points":3')),
  evts.filter((e) => e.kind === 'region.save').slice(0, 2),
)
ok(
  '事件 kind 全部符合 <域>.<动作> 契约',
  evts.length > 0 && evts.every((e) => /^[a-z]{2,}\.[a-z]{2,}$/.test(e.kind)),
  evts.map((e) => e.kind).slice(0, 6),
)

/* ---------- 坏形状统一 400，不抛栈 ---------- */
const bad = [
  ['2 点', { workspace: 'ws-a', project: 'bad2', points: points.slice(0, 2) }],
  ['65 点', { workspace: 'ws-a', project: 'bad65', points: Array.from({ length: 65 }, () => ({ x: 0.5, y: 0.5 })) }],
  ['NaN', { workspace: 'ws-a', project: 'badnan', points: [{ x: 'x', y: 0 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }] }],
  ['越界', { workspace: 'ws-a', project: 'badrange', points: [{ x: 1.2, y: 0 }, { x: 0.2, y: 0.2 }, { x: 0.3, y: 0.3 }] }],
  ['空对象', { workspace: 'ws-a', project: 'badobj', points: {} }],
  ['空 workspace', { workspace: '', project: 'badws', points }],
  ['空 project', { workspace: 'ws-a', project: '', points }],
]
for (const [label, body] of bad) {
  r = await call('PUT', '/star/regions', body)
  ok('坏点拒绝：' + label, r.status === 400 && !String(r.json?.stack || '').includes('at '), r)
}
r = await call('PUT', '/star/regions', '{"workspace":')
ok('坏 JSON 400', r.status === 400, r)
r = await call('DELETE', '/star/regions?workspace=ws-a')
ok('DELETE 缺 project 400', r.status === 400, r)

/* ---------- 演示模式只读 ---------- */
r = await call('PUT', '/star/regions?demo=1', { workspace: 'ws-a', project: 'demo', points })
ok('demo PUT 403', r.status === 403, r)
r = await call('GET', '/star/regions?demo=1')
ok('demo GET 回空且不读真库', r.status === 200 && r.json?.regions?.length === 0, r)
r = await call('DELETE', '/star/regions?demo=1&workspace=ws-a&project=proj-a')
ok('demo DELETE 403', r.status === 403, r)
r = await call('GET', '/star/regions?workspace=ws-a')
ok('demo 写没有误伤真库', r.status === 200 && r.json?.regions?.some((x) => x.project === 'proj-a'), r)

/* ---------- 删除回退自动 ---------- */
r = await call('DELETE', '/star/regions?workspace=ws-a&project=proj-a')
ok('DELETE 200 deleted=true', r.status === 200 && r.json?.deleted === true, r)
r = await call('GET', '/star/regions?workspace=ws-a')
ok('DELETE 后读不到该项目', r.status === 200 && !r.json?.regions?.some((x) => x.project === 'proj-a'), r)
r = await call('DELETE', '/star/regions?workspace=ws-a&project=proj-a')
ok('重复 DELETE deleted=false', r.status === 200 && r.json?.deleted === false, r)

/* ---------- 表真的落在 sidecar；重启 store 后还在 ---------- */
const d = store.openStore()
const table = d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='star_regions'").get()
ok('star_regions 表存在', !!table, table)
const busy = Number(d.prepare('PRAGMA busy_timeout').get().timeout)
ok('sidecar 连接带 busy_timeout=3000（发布持锁时其它写不再立刻 SQLITE_BUSY）', busy === 3000, `${busy}ms`)
store.closeStore()
const reopened = store.openStore()
ok('重开库仍能读到已存轮廓', !!reopened.prepare('SELECT 1 FROM star_regions WHERE workspace=? AND project=?').get('ws-a', 'square'))
ok('store 直接写会拦坏点', (() => { try { store.putRegion('ws-a', 'bad', points.slice(0, 2)); return false } catch (e) { return e?.status === 400 } })())
store.closeStore()

server.close()
rmSync(home, { recursive: true, force: true })

const failed = results.filter((x) => !x.ok)
console.log(`\n结果：${results.length - failed.length}/${results.length} PASS`)
process.exit(failed.length ? 1 : 0)
