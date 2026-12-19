/**
 * 验收：单写者服务 `serve`（PLAN-UNIVERSAL §5、§6 / P1-1 / 判据 U7、U9）。
 *
 * 检的是「多 agent 共用一个库时，写只有一条队列」：
 *   V1 没有 `serve.json` = 没装服务：共享层直接返回 standalone，一次连接都不建
 *   V2 起服务后 `serve.json` 落在数据目录里，`/stats` 带对令牌能读
 *   V3 经服务写的条目真的进了库；`requestId` 重发同一条只算一次（幂等）
 *   V4 两个**独立进程**各写 200 条 → 库里 400 条、内容 400 种（U7：不丢不重）
 *   V5 令牌不对 → 401，且服务不改任何状态
 *   V6 服务被 kill（`serve.json` 留着）→ 写不进库、回执说清、落 pending（U9 前半）
 *   V7 服务回来 → 下次调用先补交，库里多出那一条，pending 清空（U9 后半）
 *   V8 服务正常关闭 → `serve.json` 自己消失、端口不再接受连接，回落 standalone
 *   V9 `noServe` 的调用不被自己的服务截走（否则 serve 里会无限递归）
 *   V10 `/events` 是 SSE：先来一条 hello，再有心跳（UI 就靠这条）
 *
 * 全部在临时目录里做，不碰真实库、不占固定端口（`port: 0`）。
 * 用法：node tools/probe-serve.mjs
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import fs from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { spawn } from 'node:child_process'
import http from 'node:http'
import { PassThrough, Writable } from 'node:stream'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
// [0.28.1] 指针只许写临时 DSH_HOME：见 tools/_home-pointer.mjs 文件头（12-02 生产指针被污染的教训）。
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)
const here = (p) => join(root, p)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-serve-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
const dataDir = join(tmp, 'data')
for (const d of [ws, home, dataDir]) mkdirSync(d, { recursive: true })

process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const { createMacroEngine } = await mod('lib/core/engine.js')
const { startServe } = await mod('lib/core/serve.js')
const { readServeInfo, pendingCount, request, SERVE_FILE, PENDING_FILE } = await mod('lib/core/client.js')
const Meow = await mod('vendor/meow-memory/lib/index.js')

const engineOpts = { dataDir, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } }
const serveFile = join(dataDir, SERVE_FILE)
const as = (agentId) => ({ cwd: ws, agentId })
const factCount = () => {
  const db = Meow.getDb(ws, '.dsh-meow')
  const row = db.p('SELECT COUNT(*) AS n FROM fact').get()
  return Number(row?.n ?? Object.values(row ?? {})[0] ?? 0)
}
const contents = () => {
  const db = Meow.getDb(ws, '.dsh-meow')
  return db.p('SELECT content FROM fact').all().map((r) => String(r.content ?? ''))
}
const remember = (eng, content, who = 'codex') =>
  eng.call('memory_remember', { content, level: 'fact', keywords: ['serve'], importance: 2, project: 'serve' }, as(who))

// V1：没装服务时一次连接都不建
const eng = await createMacroEngine(engineOpts)
const before = await eng.shareState()
check('V1 没有 serve.json 就是 standalone', before.mode === 'standalone' && !existsSync(serveFile), `${before.mode} / ${before.reason}`)
const first = await remember(eng, '直连写的第一条')
check('V1b 直连照常可写（不装服务不付代价）', eng.shareState !== undefined && !first.refused && factCount() === 1, `库里 ${factCount()} 条`)

// V2：起服务
const srv = await startServe({ ...engineOpts, cwd: ws })
const info = readServeInfo(dataDir)
check('V2 serve.json 落在数据目录', info !== null && info.pid === srv.pid && typeof info.token === 'string', `pid ${info?.pid}`)
const statsRes = await request(info, 'GET', '/stats', undefined, { timeout: 2000 })
check('V2b /stats 带对令牌能读', statsRes.status === 200 && statsRes.json?.pid === srv.pid, `status ${statsRes.status}`)

// V2c [2026-12-13 P36] 已经有活着的 serve 时不许再起第二个：两份写连接正是这套设计要避免的坏。
let secondErr = null
try {
  await startServe({ ...engineOpts, cwd: ws })
} catch (err) {
  secondErr = err
}
const stillSame = await request(info, 'GET', '/stats', undefined, { timeout: 2000 })
check(
  'V2c 第二个 serve 被拒绝，原服务不受影响',
  secondErr !== null &&
    /已经有一个 serve 在跑/.test(String(secondErr.message)) &&
    stillSame.status === 200 &&
    stillSame.json?.pid === srv.pid,
  secondErr ? String(secondErr.message).slice(0, 60) : '第二个居然起来了',
)

// V3：经服务写 + requestId 幂等
const w = await remember(eng, '经服务写的一条')
check('V3 经服务写真的进库', w.share?.mode === 'shared' && factCount() === 2, `mode ${w.share?.mode} / 库里 ${factCount()} 条`)
const dupId = 'probe-fixed-request-id'
const body = { requestId: dupId, tool: 'memory_remember', args: { content: '同一条 id 重发', level: 'fact', keywords: ['serve'], importance: 2, project: 'serve' }, cwd: ws, agent: 'codex' }
const r1 = await request(info, 'POST', '/call', body)
const r2 = await request(info, 'POST', '/call', body)
check(
  'V3b requestId 重发只算一次写',
  r1.status === 200 && r2.status === 200 && r2.json?.deduped === true && factCount() === 3,
  `deduped=${r2.json?.deduped} / 库里 ${factCount()} 条`,
)

// P510：同一个 requestId 并发到达时，去重要在队列里生效，而不是只在入队前查一次。
const before510 = factCount()
const concId = 'probe-concurrent-request-id'
const concBody = {
  requestId: concId,
  tool: 'memory_remember',
  args: { content: '并发同一个 requestId 只该写一条', level: 'fact', keywords: ['serve'], importance: 2, project: 'serve' },
  cwd: ws,
  agent: 'codex',
}
const filler510 = request(info, 'POST', '/call', {
  requestId: 'probe-p510-filler',
  tool: 'memory_remember',
  args: { content: 'P510 队列垫片', level: 'fact', keywords: ['serve'], importance: 2, project: 'serve', links: ['deadbeef'] },
  cwd: ws,
  agent: 'codex',
})
await new Promise((r) => setTimeout(r, 25))
const concRs = await Promise.all(Array.from({ length: 24 }, () => request(info, 'POST', '/call', concBody)))
await filler510
const concOk = concRs.filter((r) => r.status === 200 && r.json?.ok === true)
const concPlain = concOk.filter((r) => r.json?.deduped !== true)
check(
  'P510 同一 requestId 并发到达只执行一次',
  concOk.length === 24 && concPlain.length === 1 && factCount() === before510 + 2,
  `ok=${concOk.length} / 实际执行=${concPlain.length} / 库里 ${before510}→${factCount()} 条`,
)

// V4：两个独立进程各写 200 条（U7）
const child = join(tmp, 'writer.mjs')
writeFileSync(
  child,
  `
import { readFileSync } from 'node:fs'
import http from 'node:http'
const [serveFile, tag] = process.argv.slice(2)
const info = JSON.parse(readFileSync(serveFile, 'utf8'))
const u = new URL(info.url)
const send = (i) => new Promise((resolve, reject) => {
  const payload = Buffer.from(JSON.stringify({
    requestId: tag + '-' + i,
    tool: 'memory_remember',
    args: { content: tag + '-内容-' + i, level: 'fact', keywords: ['serve', tag], importance: 1, project: 'concurrent' },
    agent: tag,
  }))
  const req = http.request({ host: u.hostname, port: Number(u.port), method: 'POST', path: '/call',
    headers: { authorization: 'Bearer ' + info.token, 'content-type': 'application/json', 'content-length': String(payload.length) } },
    (res) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => resolve(res.statusCode)) })
  req.on('error', reject)
  req.write(payload)
  req.end()
})
for (let i = 0; i < 200; i += 1) await send(i)
process.exit(0)
`,
  'utf8',
)
const runWriter = (tag) =>
  new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [child, serveFile, tag], { stdio: ['ignore', 'ignore', 'pipe'] })
    const err = []
    p.stderr.on('data', (d) => err.push(d))
    p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${tag} exit ${code}: ${Buffer.concat(err).toString()}`))))
  })
const beforeU7 = factCount()
await Promise.all([runWriter('pa'), runWriter('pb')])
const all = contents()
const mine = all.filter((c) => c.startsWith('pa-内容-') || c.startsWith('pb-内容-'))
const distinct = new Set(mine)
check(
  'V4 两进程各写 200 条：400 条不丢不重',
  mine.length === 400 && distinct.size === 400 && factCount() === beforeU7 + 400,
  `新增 ${mine.length} 条 / 去重 ${distinct.size} 种 / 库里 ${factCount()} 条`,
)
const maxQueue = srv.stats().maxQueue
check('V4b 写是排队进的（队列见过峰值）', maxQueue >= 1, `maxQueue ${maxQueue}`)

// V5：令牌不对
const bad = await request({ ...info, token: 'x'.repeat(48) }, 'GET', '/stats', undefined, { timeout: 2000 })
check('V5 令牌不对一律 401', bad.status === 401, `status ${bad.status}`)

// V5b/V5c：跨站 Origin 拦截（浏览器带着用户 cookie/页面上下文打本机端口时）
function rawGet(u, pathname, headers) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: u.hostname, port: Number(u.port), method: 'GET', path: pathname, headers }, (res) => {
      let buf = ''
      res.setEncoding('utf8')
      res.on('data', (d) => { buf += d })
      res.on('end', () => resolve({ status: res.statusCode, buf }))
    })
    req.on('error', reject)
    req.setTimeout(3000, () => req.destroy(new Error('timeout')))
    req.end()
  })
}
const uInfo = new URL(info.url)
const crossOrigin = await rawGet(uInfo, '/stats', { authorization: `Bearer ${info.token}`, origin: 'https://evil.example' })
check('V5b Origin 是外站 → 403（不再只看 token）', crossOrigin.status === 403, `status ${crossOrigin.status}`)
const sameOrigin = await rawGet(uInfo, '/stats', { authorization: `Bearer ${info.token}`, origin: info.url })
check('V5c Origin 与服务同源 → 照常 200', sameOrigin.status === 200, `status ${sameOrigin.status}`)

// V6：服务被 kill，serve.json 留着 → 不写库、落队列
const snapshot = readServeInfo(dataDir)
await srv.close('probe-simulate-kill')
writeFileSync(serveFile, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
const killed = await remember(eng, '服务不在时写的')
check(
  'V6 服务不在：这条没进库',
  killed.share?.mode === 'readonly' && killed.share?.queued === true && !contents().includes('服务不在时写的'),
  `mode ${killed.share?.mode} / pending ${pendingCount(dataDir)}`,
)
check('V6b 回执说清「没写进库」+ 三条路', /没有写进库/.test(String(killed.text)) && /macro-memory serve/.test(String(killed.text)) && /detach/.test(String(killed.text)), String(killed.text).split('\n')[0])
check('V6c 待补交队列里有这一条', pendingCount(dataDir) === 1 && readFileSync(join(dataDir, PENDING_FILE), 'utf8').includes('服务不在时写的'), `pending ${pendingCount(dataDir)}`)

// V6d：只读工具在服务失联时不进补交队列（0.60.1 · AUDIT D）——重放检索没有意义，还会挡住真写。
const ro = await eng.call('memory_search', { query: '服务不在时写的', k: 5 }, as('codex'))
check(
  'V6d 只读工具失联：不排队、不写库、只说实话',
  ro.share?.mode === 'readonly' &&
    ro.share?.queued === false &&
    pendingCount(dataDir) === 1 &&
    /这次没有查到/.test(String(ro.text)),
  `queued=${ro.share?.queued} / pending ${pendingCount(dataDir)}`,
)

// V6e/V6f：补交的判定看 `ok`，不看 HTTP 状态（0.60.1 · AUDIT E）。
// 服务端把执行失败包在 200 里，旧逻辑当成功删队列；拒写则重试不会好转，应转死信。
const client = await import(pathToFileURL(join(root, 'lib', 'core', 'client.js')).href)
let roguePhase = 'fail'
const rogue = http.createServer((req, res) => {
  req.resume()
  req.on('end', () => {
    const body = JSON.stringify(
      roguePhase === 'fail' ? { ok: false, error: 'boom' } : { ok: true, refused: true },
    )
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(body)
  })
})
await new Promise((resolve) => rogue.listen(0, '127.0.0.1', resolve))
const rogueInfo = { url: `http://127.0.0.1:${rogue.address().port}`, token: 'probe-token' }
const pendingDir = join(tmp, 'pending-e')
mkdirSync(pendingDir, { recursive: true })
client.enqueuePending(pendingDir, { requestId: 'probe-e-1', tool: 'memory_remember', args: {}, at: Date.now() })
const flushFail = await client.flushPending(pendingDir, rogueInfo)
const afterFail = client.readPending(pendingDir)
check(
  'V6e 补交遇到 HTTP 200 + ok:false：留在队列、记一次失败',
  flushFail.sent === 0 && flushFail.failed === 1 && afterFail.length === 1 && Number(afterFail[0].attempts) === 1,
  `sent=${flushFail.sent} left=${flushFail.left} attempts=${afterFail[0]?.attempts}`,
)
roguePhase = 'refused'
const flushRefused = await client.flushPending(pendingDir, rogueInfo)
check(
  'V6f 服务端拒写：转死信、不无限重试',
  flushRefused.refused === 1 &&
    flushRefused.dead === 1 &&
    client.readPending(pendingDir).length === 0 &&
    existsSync(join(pendingDir, client.DEAD_FILE)),
  `refused=${flushRefused.refused} dead=${flushRefused.dead}`,
)
// V9 [2026-12-13 P78] 死信不能只写不读：补交彻底失败的行要数得出来，
// 下一次调用的回执也得自己说清「这几笔已经没写进库」，别等人以为队列迟早会补上。
const deadDir = join(tmp, 'pending-f')
mkdirSync(deadDir, { recursive: true })
client.writeServeInfo(deadDir, { ...rogueInfo, pid: 424242 })
client.enqueuePending(deadDir, { requestId: 'probe-f-1', tool: 'memory_remember', args: {}, at: Date.now() })
const deadCall = await client.sharedCall({
  dataDir: deadDir,
  tool: 'memory_search',
  args: { query: '死信探针' },
  cwd: ws,
  agentId: 'codex',
  sessionId: 'probe-p78',
})
check('V9 死信条数数得出来', client.deadLetterCount(deadDir) === 1, `dead=${client.deadLetterCount(deadDir)}`)
check(
  'V9b 回执自己说清死信',
  /另有 1 笔补交彻底失败/.test(String(deadCall.text)) && /pending\.dead\.jsonl/.test(String(deadCall.text)),
  String(deadCall.text).split('\n').slice(-2).join(' / '),
)
await new Promise((resolve) => rogue.close(resolve))

// V7：服务回来 → 补交
const srv2 = await startServe({ ...engineOpts, cwd: ws })
const back = await eng.call('memory_search', { query: '服务不在时写的', k: 20 }, as('codex'))
check(
  'V7 服务回来先补交：库里有了、队列空了',
  back.share?.mode === 'shared' && back.share?.flushed === 1 && contents().includes('服务不在时写的') && pendingCount(dataDir) === 0,
  `flushed ${back.share?.flushed} / pending ${pendingCount(dataDir)}`,
)

// V7c [2026-12-13 P41] 补交成功要写进回执：上一笔的回执停在「这次没写进库」，
// 用户不该自己去猜队列清空了没有。
check(
  'V7c 补交成功后回执明说补了几条',
  /补上了/.test(String(back.text)) && /1 条/.test(String(back.text)),
  String(back.text).split('\n').slice(-2).join(' / '),
)

// V7b [2026-12-13 P40] 幂等账要活过 serve 重启：V3 那次 `dupId` 写在旧进程里，srv2 是新进程，
// 内存 memo 已经没了；只靠内存时这里会再写一条，落盘的 requestId 账才挡得住补交重发。
const beforeReplay = factCount()
const replay = await request(srv2.info, 'POST', '/call', body)
check(
  'V7b serve 重启后同一 requestId 仍只算一次写',
  replay.status === 200 && replay.json?.deduped === true && factCount() === beforeReplay,
  `deduped=${replay.json?.deduped} / 库里 ${beforeReplay}→${factCount()} 条`,
)

// V7b2 [2026-12-13 P56] 盘上只留了成败、没留回执；补交命中时不能拿一片空白糊过去。
// 用户得知道「这笔早就写进去了、没有写第二遍、回执原文没留底」。
check(
  'V7b2 重启后命中去重时，回执说明这笔早已写进库、没有写第二遍',
  typeof replay.json?.text === 'string' && replay.json.text.includes('已经写进库') && replay.json.text.includes('去重') && replay.json?.replayed === true,
  JSON.stringify(replay.json?.text ?? null).slice(0, 120),
)

// V9：noServe 不被自己的服务截走（serve 内部就是这么调的，否则递归）
const direct = await eng.call('memory_remember', { content: 'noServe 直连', level: 'fact', keywords: ['serve'], importance: 1, project: 'serve' }, { ...as('codex'), noServe: true })
check('V9 noServe 时即使服务在也直连', direct.share === undefined && !direct.refused, `share=${String(direct.share)}`)

// V10：SSE
const sse = await new Promise((resolve) => {
  const u = new URL(srv2.info.url)
  const req = http.request(
    { host: u.hostname, port: Number(u.port), path: '/events', headers: { authorization: `Bearer ${srv2.token}` } },
    (res) => {
      let buf = ''
      res.on('data', (d) => {
        buf += d.toString()
        if (buf.includes('event: hello')) {
          res.destroy()
          resolve({ status: res.statusCode, buf })
        }
      })
    },
  )
  req.on('error', () => resolve({ status: 0, buf: '' }))
  req.end()
})
check('V10 /events 是 SSE，先来 hello', sse.status === 200 && /^event: hello/m.test(sse.buf), sse.buf.split('\n')[0])

// V8：正常关闭 → 文件消失、端口不再连
const urlBefore = srv2.info.url
await srv2.close('probe-done')
const after = await eng.shareState()
let portDead = false
try {
  await request({ ...srv2.info, token: srv2.token }, 'GET', '/stats', undefined, { timeout: 400 })
} catch {
  portDead = true
}
check('V8 正常关闭后 serve.json 自己消失、回落 standalone', after.mode === 'standalone' && !existsSync(serveFile), `mode ${after.mode}`)
check('V8b 端口不再接受连接', portDead, urlBefore)

// V9 卸载守护服务时不许删掉「活着的」serve 的发现文件（P2-3）
{
  const daemon = await mod('lib/core/daemon.js')
  const cl = await mod('lib/core/client.js')
  const ddir = join(tmp, 'v9')
  mkdirSync(ddir, { recursive: true })
  cl.writeServeInfo(ddir, { url: 'http://127.0.0.1:1', token: 'probe-token-123', pid: process.pid, version: 'x' })
  const refused = daemon.uninstallDaemon({ dataDir: ddir, skipOs: true })
  check('V11 发现文件指向活进程时卸载拒绝删它（避免同库两个写者）',
    refused.ok === false && String(refused.error ?? '').includes('pid') && existsSync(cl.serveFilePath(ddir)),
    `ok=${refused.ok} · ${String(refused.error ?? '').slice(0, 60)}`)
  const forced = daemon.uninstallDaemon({ dataDir: ddir, skipOs: true, force: true })
  check('V11b 只有 --force 才删发现文件', forced.ok === true && !existsSync(cl.serveFilePath(ddir)), `ok=${forced.ok}`)
}

// V12 [local-patch 2026-12-16 P427] 响应发了一半连接被断开：request 必须拒绝，
// 不能既不 resolve 也不 reject 把调用方永远挂着。
{
  const abortServer = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.write('{"partial":')
    setTimeout(() => res.destroy(), 20)
  })
  await new Promise((resolve) => abortServer.listen(0, '127.0.0.1', resolve))
  const abortPort = abortServer.address().port
  const abortInfo = { token: 'abort-token-123', url: `http://127.0.0.1:${abortPort}` }
  const started = Date.now()
  let timer = null
  let outcome = ''
  try {
    outcome = await Promise.race([
      request(abortInfo, 'GET', '/stats', undefined, { timeout: 500 }).then(
        () => 'resolved',
        (err) => `rejected:${err?.code || err?.message || err}`,
      ),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve('hung'), 1500)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
  check(
    'V12 响应中途断开必须拒绝，不能挂着',
    outcome.startsWith('rejected:') && Date.now() - started < 1200,
    `${outcome} / ${Date.now() - started}ms`,
  )
  await new Promise((resolve) => abortServer.close(resolve))
}

// V13 [2026-12-17 P511] 两个进程/调用同时 startServe 时，启动前的「已有服务」检查与写
// serve.json 之间必须有互斥：否则两边都查不到对方、都起成写者，单写者承诺被打破。
{
  const raceData = join(tmp, 'race-data')
  const raceWs = join(tmp, 'race-ws')
  mkdirSync(raceData, { recursive: true })
  mkdirSync(raceWs, { recursive: true })
  const raceOpts = { ...engineOpts, dataDir: raceData, cwd: raceWs }
  const settled = await Promise.allSettled([startServe(raceOpts), startServe(raceOpts)])
  const oks = settled.filter((r) => r.status === 'fulfilled')
  const bads = settled.filter((r) => r.status === 'rejected')
  const lockGone = !existsSync(`${join(raceData, SERVE_FILE)}.lock`)
  check(
    'P511 并发启动只允许一个 serve',
    oks.length === 1 && bads.length === 1 && /已经有一个 serve 在跑/.test(String(bads[0]?.reason?.message ?? '')) && lockGone,
    `ok=${oks.length} / rejected=${bads.length} / err=${String(bads[0]?.reason?.message ?? '').slice(0, 40)} / lockGone=${lockGone}`,
  )
  for (const r of oks) {
    try {
      await r.value.close('probe-race')
    } catch {}
  }
}

// P513 [2026-12-17] 幂等账追加写失败时不能静默：服务重启后同一 requestId 会重做一遍。
{
  const idemData = join(tmp, 'p513-data')
  const idemWs = join(tmp, 'p513-ws')
  mkdirSync(idemData, { recursive: true })
  mkdirSync(idemWs, { recursive: true })
  const idemSrv = await startServe({ ...engineOpts, dataDir: idemData, cwd: idemWs })
  const idemFile = join(idemData, 'serve-requests.jsonl')
  const realAppend = fs.appendFileSync
  fs.appendFileSync = (file, ...rest) => {
    if (String(file) === idemFile) {
      const err = new Error('P513 idem log blocked')
      err.code = 'EIO'
      throw err
    }
    return realAppend.call(fs, file, ...rest)
  }
  syncBuiltinESMExports()
  const body513 = {
    requestId: 'p513-idem-1',
    tool: 'memory_remember',
    args: { content: 'P513 幂等账写失败仍要写正文并警告', level: 'fact', keywords: ['p513'], importance: 2, project: 'serve' },
    cwd: idemWs,
    agent: 'codex',
  }
  let res513
  try {
    res513 = await request(idemSrv.info, 'POST', '/call', body513)
  } finally {
    fs.appendFileSync = realAppend
    syncBuiltinESMExports()
  }
  const text513 = String(res513?.json?.text ?? '')
  check(
    'P513 幂等账追加失败时回执明确警告',
    res513?.status === 200 && res513?.json?.ok === true && /幂等/.test(text513) && /(没落盘|没写进|写不进去|没存)/.test(text513) && res513?.json?.idemSaved === false,
    `ok=${res513?.json?.ok} idemSaved=${res513?.json?.idemSaved} text=${JSON.stringify(text513.slice(-80))}`,
  )
  const again513 = await request(idemSrv.info, 'POST', '/call', body513)
  check(
    'P513b 幂等账写失败仍保留进程内去重',
    again513?.status === 200 && again513?.json?.deduped === true,
    `deduped=${again513?.json?.deduped}`,
  )
  await idemSrv.close('probe-p513')
}

// P530 [2026-12-17] 后台服务把 stdout/stderr 追加到 serve.log；启动横幅印出完整写库令牌时，
// 任何能读日志的人都能拿凭据写记忆。让实际 CLI 子进程照后台配置的 stdio 跑，查日志是否含令牌。
{
  const { daemonSpec } = await mod('lib/core/daemon.js')
  const { once } = await import('node:events')
  const quietData = join(tmp, 'p530-data')
  const quietWs = join(tmp, 'p530-ws')
  mkdirSync(quietData, { recursive: true })
  mkdirSync(quietWs, { recursive: true })
  const entry = here('bin/macro-memory.mjs')
  const spec = daemonSpec({ dataDir: quietData, cwd: quietWs, entryScript: entry })
  const logFile = join(quietData, 'serve.log')
  let child = null
  let fd = null
  let info530 = null
  let logged530 = ''
  try {
    fd = fs.openSync(logFile, 'a')
    child = spawn(spec.programArgs[0], spec.programArgs.slice(1), { cwd: quietWs, env: process.env, stdio: ['ignore', fd, fd], windowsHide: true })
    for (let i = 0; i < 100; i += 1) {
      info530 = readServeInfo(quietData)
      if (info530 || child.exitCode !== null) break
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    await new Promise((resolve) => setTimeout(resolve, 150))
    logged530 = existsSync(logFile) ? readFileSync(logFile, 'utf8') : ''
    const leaked = !!info530?.token && logged530.includes(info530.token)
    check('P530a 后台启动日志不得含令牌', info530 !== null && !leaked, `started=${info530 !== null} logChars=${logged530.length} leaked=${leaked}`)
    let live = false
    if (info530) live = (await request(info530, 'GET', '/stats', undefined, { timeout: 2000 })).status === 200
    check('P530c 静默启动仍写发现文件，带令牌可用', live, `live=${live}`)
  } finally {
    if (child && child.exitCode === null) {
      const exited = once(child, 'exit')
      child.kill()
      let timer
      await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, 3000); timer.unref?.() })])
      clearTimeout(timer)
      if (child.exitCode === null) child.kill('SIGKILL')
    }
    if (fd !== null) fs.closeSync(fd)
  }
  const specs530 = ['darwin', 'linux', 'win32'].map((platform) => daemonSpec({ platform, dataDir: join(tmp, 'p530-spec'), entryScript: entry, ...(platform === 'win32' ? { home: join(tmp, 'home') } : { home: join(tmp, 'home') }) }))
  check('P530b 三平台后台启动参数都启用 --quiet', specs530.every((s) => s.programArgs.includes('--quiet')), specs530.map((s) => s.programArgs.includes('--quiet')).join(','))
}

// P531 [2026-12-17] requestId 只能重放同一笔调用；不能把它当成跨 agent 偷回执的入口。
{
  const bindData = join(tmp, 'p531-data')
  const bindWs = join(tmp, 'p531-ws')
  mkdirSync(bindData, { recursive: true })
  mkdirSync(bindWs, { recursive: true })
  const p531Marker = 'P531 PRIVATE 珊瑚钥匙只在甲的抽屉'
  let bindSrv = null
  try {
    bindSrv = await startServe({ ...engineOpts, dataDir: bindData, cwd: bindWs })
    const made = await bindSrv.engine.call('memory_remember', {
      content: p531Marker, level: 'fact', project: 'p531', keywords: ['P531'], importance: 2, scope: 'private',
    }, { cwd: bindWs, agentId: 'alice' })
    const secretId = /id=([0-9a-z-]+)/i.exec(String(made.text ?? ''))?.[1] ?? ''
    const bindCall = (body) => request(bindSrv.info, 'POST', '/call', { cwd: bindWs, ...body })
    const readArgs = { id: secretId, neighbors: 0 }
    const aliceRead = await bindCall({ requestId: 'p531-read-once', tool: 'memory_read', args: readArgs, agent: 'alice' })
    const bobBody = { requestId: 'p531-read-once', tool: 'memory_read', args: readArgs, agent: 'bob' }
    const bobReplay = await bindCall(bobBody)
    check('P531 红测存在：甲读私密，乙复用同键拿到正文', secretId !== '' && aliceRead.json?.ok === true && String(aliceRead.json?.text ?? '').includes(p531Marker), `id=${secretId !== ''} alice=${aliceRead.json?.ok}`)
    check('P531a 乙复用甲的 requestId 不得拿到私有回执', bobReplay.json?.conflict === true && bobReplay.json?.ok === false && bobReplay.json?.deduped !== true && !JSON.stringify(bobReplay.json ?? {}).includes(p531Marker), `conflict=${bobReplay.json?.conflict === true} ok=${bobReplay.json?.ok} leaked=${JSON.stringify(bobReplay.json ?? {}).includes(p531Marker)}`)
    const aliceOther = await bindCall({ requestId: 'p531-read-once', tool: 'memory_search', args: { query: '无关的查询' }, agent: 'alice' })
    check('P531b 同身份换工具或参数也不得复用旧回执', aliceOther.json?.conflict === true && aliceOther.json?.ok === false && !JSON.stringify(aliceOther.json ?? {}).includes(p531Marker), `conflict=${aliceOther.json?.conflict === true} ok=${aliceOther.json?.ok}`)
    const aliceAgain = await bindCall({ requestId: 'p531-read-once', tool: 'memory_read', args: { neighbors: 0, id: secretId }, agent: 'alice' })
    check('P531c 同键同调用换参数键顺序仍可幂等重放', aliceAgain.json?.ok === true && aliceAgain.json?.deduped === true && String(aliceAgain.json?.text ?? '').includes(p531Marker), `ok=${aliceAgain.json?.ok} deduped=${aliceAgain.json?.deduped}`)
    await bindSrv.close('probe-p531-restart')
    bindSrv = await startServe({ ...engineOpts, dataDir: bindData, cwd: bindWs })
    const bobAgain = await bindCall(bobBody)
    const bobFresh = await bindCall({ requestId: 'p531-bob-fresh', tool: 'memory_read', args: readArgs, agent: 'bob' })
    check('P531d 服务重启后旧 requestId 仍绑定原调用，乙既不能重放也不能直读', bobAgain.json?.conflict === true && !JSON.stringify(bobAgain.json ?? {}).includes(p531Marker) && !JSON.stringify(bobFresh.json ?? {}).includes(p531Marker), `conflict=${bobAgain.json?.conflict === true} leakedReplay=${JSON.stringify(bobAgain.json ?? {}).includes(p531Marker)} leakedFresh=${JSON.stringify(bobFresh.json ?? {}).includes(p531Marker)}`)
    await bindSrv.close('probe-p531-legacy')
    appendFileSync(join(bindData, 'serve-requests.jsonl'), `${JSON.stringify({ id: 'p531-legacy', tool: 'memory_remember', ok: true, at: Date.now() })}\n`, { encoding: 'utf8', mode: 0o600 })
    bindSrv = await startServe({ ...engineOpts, dataDir: bindData, cwd: bindWs })
    const legacy = await bindCall({ requestId: 'p531-legacy', tool: 'memory_search', args: { query: '无关' }, agent: 'bob' })
    check('P531e 旧版无指纹的幂等账也不能当同调用重放', legacy.json?.conflict === true && legacy.json?.ok === false && legacy.json?.deduped !== true, `conflict=${legacy.json?.conflict === true} ok=${legacy.json?.ok} deduped=${legacy.json?.deduped}`)
  } finally {
    if (bindSrv) await bindSrv.close('probe-p531')
  }
}

// P534：启动锁过了 30 秒不等于持锁进程已经死了。慢启动不能被后来者当成死锁删掉；
// 只有确认原 PID 已退出才回收旧锁。测试里拨快时钟，避免真的等 15 秒。
{
  const liveData = join(tmp, 'p534-live-data')
  const liveWs = join(tmp, 'p534-live-ws')
  mkdirSync(liveData, { recursive: true })
  mkdirSync(liveWs, { recursive: true })
  const liveLock = join(liveData, `${SERVE_FILE}.lock`)
  const liveToken = `${process.pid}:p534:still-starting`
  writeFileSync(liveLock, liveToken, 'utf8')
  const old = new Date(Date.now() - 60000)
  fs.utimesSync(liveLock, old, old)
  const realNow = Date.now
  let liveSrv = null
  let liveError = ''
  const starting = startServe({ ...engineOpts, dataDir: liveData, cwd: liveWs }).then((srv) => {
    liveSrv = srv
    return 'started'
  }, (err) => {
    liveError = String(err?.message ?? err)
    return 'rejected'
  })
  try {
    let outcome = await Promise.race([starting, new Promise((resolve) => setTimeout(() => resolve('waiting'), 120))])
    if (outcome === 'waiting') {
      Date.now = () => realNow() + 60000
      outcome = await starting
    }
    const intact = existsSync(liveLock) && readFileSync(liveLock, 'utf8') === liveToken
    check('P534a 超龄但持锁 PID 仍存活，后来者不得删锁启动', outcome === 'rejected' && intact && /正在启动|启动锁/.test(liveError), `outcome=${outcome} intact=${intact} err=${liveError.slice(0, 48)}`)
  } finally {
    Date.now = realNow
    if (liveSrv) {
      try { await liveSrv.close('probe-p534-live') } catch {}
    }
    try { fs.rmSync(liveLock, { force: true }) } catch {}
  }
  const deadData = join(tmp, 'p534-dead-data')
  const deadWs = join(tmp, 'p534-dead-ws')
  mkdirSync(deadData, { recursive: true })
  mkdirSync(deadWs, { recursive: true })
  const child = spawn(process.execPath, ['-e', ''])
  await new Promise((resolve) => child.once('exit', resolve))
  const deadLock = join(deadData, `${SERVE_FILE}.lock`)
  writeFileSync(deadLock, `${child.pid}:p534:exited`, 'utf8')
  fs.utimesSync(deadLock, old, old)
  let recovered = null
  try {
    recovered = await startServe({ ...engineOpts, dataDir: deadData, cwd: deadWs })
    check('P534b 超龄且原 PID 已退出，旧锁仍可回收', recovered?.pid === process.pid && !existsSync(deadLock), `pid=${recovered?.pid} lockGone=${!existsSync(deadLock)}`)
  } finally {
    if (recovered) await recovered.close('probe-p534-dead')
  }
}

// P649：共享调用必须把服务端拒写/执行失败带到引擎与 MCP，不能把错误回执当成功结果。
{
  const { serveStdio } = await mod('lib/mcp/server.js')
  let p649Phase = 'refused'
  const p649Srv = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      const reply = p649Phase === 'refused'
        ? { ok: true, tool: 'memory_search', refused: true, text: 'P649 服务端拒写回执', value: null }
        : { ok: false, tool: 'memory_search', error: 'p649-service-boom', text: '服务端原始失败说明', value: null }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(reply))
    })
  })
  await new Promise((resolve) => p649Srv.listen(0, '127.0.0.1', resolve))
  const p649Data = join(tmp, 'p649-data')
  mkdirSync(p649Data, { recursive: true })
  const p649Info = { url: `http://127.0.0.1:${p649Srv.address().port}`, token: 'p649-probe-token', pid: process.pid, version: 'probe' }
  client.writeServeInfo(p649Data, p649Info)
  const sharedEng = await createMacroEngine({ ...engineOpts, dataDir: p649Data })
  const p649Args = { query: 'p649 status', k: 1 }
  try {
    const rawRefused = await client.sharedCall({ dataDir: p649Data, tool: 'memory_search', args: p649Args, cwd: ws, agentId: 'codex' })
    check('P649a 共享客户端保留服务端拒写标记', rawRefused.mode === 'shared' && rawRefused.refused === true, `mode=${rawRefused.mode} refused=${String(rawRefused.refused)}`)
    const engRefused = await sharedEng.call('memory_search', p649Args, as('codex'))
    check('P649b 引擎调用保留共享层拒写标记', engRefused.share?.mode === 'shared' && engRefused.refused === true, `refused=${String(engRefused.refused)} text=${String(engRefused.text).slice(0, 24)}`)

    p649Phase = 'failed'
    const rawFailed = await client.sharedCall({ dataDir: p649Data, tool: 'memory_search', args: p649Args, cwd: ws, agentId: 'codex' })
    check('P649d 共享客户端保留服务端执行失败标记', rawFailed.mode === 'shared' && rawFailed.failed === true && !rawFailed.refused, `failed=${String(rawFailed.failed)} refused=${String(rawFailed.refused)}`)
    const engFailed = await sharedEng.call('memory_search', p649Args, as('codex'))
    check('P649e 引擎调用保留共享层执行失败标记', engFailed.share?.mode === 'shared' && engFailed.failed === true, `failed=${String(engFailed.failed)} shareFailed=${String(engFailed.share?.failed)} text=${String(engFailed.text).slice(0, 24)}`)

    p649Phase = 'refused'
    const input = new PassThrough()
    let stdout = ''
    const output = new Writable({ write(chunk, _enc, cb) { stdout += String(chunk); cb() } })
    const serving = serveStdio({ engine: sharedEng, input, output, cwd: ws })
    const ask = (id, query) => input.write(`${JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'memory_search', arguments: { query, k: 1 } } })}\n`)
    const awaitReply = async (id) => {
      for (let i = 0; i < 200; i += 1) {
        const line = stdout.split('\n').find((raw) => raw.includes(`"id":${JSON.stringify(id)}`))
        if (line) return JSON.parse(line).result
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      return null
    }
    ask('p649-mcp-refused', 'p649 status')
    const mcpRefused = await awaitReply('p649-mcp-refused')
    p649Phase = 'failed'
    ask('p649-mcp-failed', 'p649 status')
    const mcpFailed = await awaitReply('p649-mcp-failed')
    input.end()
    await serving
    check('P649c MCP 把共享服务拒写标成工具错误', mcpRefused?.isError === true && /拒写回执/.test(String(mcpRefused?.content?.[0]?.text ?? '')), `isError=${String(mcpRefused?.isError)}`)
    check('P649f MCP 把共享服务执行失败标成工具错误', mcpFailed?.isError === true && /执行失败/.test(String(mcpFailed?.content?.[0]?.text ?? '')), `isError=${String(mcpFailed?.isError)} text=${String(mcpFailed?.content?.[0]?.text ?? '').slice(0, 32)}`)
  } finally {
    try { await sharedEng.close() } catch {}
    await new Promise((resolve) => p649Srv.close(resolve))
  }
}

await eng.close()
try {
  rmSync(tmp, { recursive: true, force: true })
} catch {
  // Windows 上 SQLite 句柄可能还没放，临时目录留给系统清
}

console.log(`\n合计 ${pass + fail} 条：PASS ${pass} / FAIL ${fail}`)
process.exit(fail === 0 ? 0 : 1)
