/**
 * probe-offline-queue：服务失联时的待补交队列（0.60.2 · P1）
 *
 * 要钉住四件事：
 *   1. 同一笔写反复离线只排一条，且沿用最早的 requestId；
 *   2. 服务回来后先补交旧账，再执行当前调用；
 *   3. 用户重试的那一笔正好在队列里时，复用补交回执，不再发第二遍；
 *   4. 旧账没清完时，新写只排队不抢跑；只读调用不被这条闸拦住。
 *
 * 队列与 serve.json 都落在临时目录，绝不碰真库。
 */
import http from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const client = await import(pathToFileURL(join(root, 'lib', 'core', 'client.js')).href)

let pass = 0
let fail = 0
function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${detail ? `  ${detail}` : ''}`)
  }
}

function newDir(label) {
  return mkdtempSync(join(tmpdir(), `queue-${label}-`))
}

function reply(res, body) {
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify(body))
}

async function serve(handler) {
  const calls = []
  const srv = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
    })
    req.on('end', () => {
      if (req.url === '/stats') return reply(res, { ok: true })
      let body = null
      try {
        body = raw ? JSON.parse(raw) : null
      } catch {
        body = null
      }
      calls.push(body)
      reply(res, handler(body, calls.length))
    })
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  return {
    calls,
    info: { url: `http://127.0.0.1:${srv.address().port}`, token: 'probe-token-1234', pid: process.pid },
    close: () => new Promise((resolve) => srv.close(resolve)),
  }
}

// ── A 入队去重 ────────────────────────────────────────────────────────────────
const dA = newDir('dup')
client.enqueuePending(dA, {
  requestId: 'dup-a',
  tool: 'memory_remember',
  args: { content: '同一笔', keywords: ['x', 'y'] },
  cwd: 'ws',
})
client.enqueuePending(dA, {
  requestId: 'dup-b',
  tool: 'memory_remember',
  args: { keywords: ['x', 'y'], content: '同一笔' },
  cwd: 'ws',
})
const qA = client.readPending(dA)
ok(
  'A1 同一 cwd + 工具 + 参数（键序不同）只排一条，requestId 沿用最早的',
  qA.length === 1 && qA[0].requestId === 'dup-a',
  JSON.stringify(qA.map((e) => e.requestId)),
)
client.enqueuePending(dA, {
  requestId: 'dup-c',
  tool: 'memory_remember',
  args: { content: '同一笔', keywords: ['x', 'y'] },
  cwd: 'ws2',
})
ok('A2 cwd 不同算两笔，不许合并', client.readPending(dA).length === 2)
client.enqueuePending(dA, {
  requestId: 'dup-d',
  tool: 'memory_update',
  args: { content: '同一笔', keywords: ['x', 'y'] },
  cwd: 'ws',
})
ok('A3 工具不同算两笔，不许合并', client.readPending(dA).length === 3)

// ── B 先补交、再执行 ─────────────────────────────────────────────────────────
const dB = newDir('order')
client.enqueuePending(dB, {
  requestId: 'old-1',
  tool: 'memory_remember',
  args: { content: '旧写' },
  cwd: 'ws',
})
const sB = await serve((body) =>
  body?.requestId === 'old-1' ? { ok: true, text: 'OLD-OK' } : { ok: true, text: 'NEW-OK' },
)
client.writeServeInfo(dB, sB.info)
const rB = await client.sharedCall({
  dataDir: dB,
  tool: 'memory_remember',
  args: { content: '新写' },
  cwd: 'ws',
})
ok(
  'B1 旧账先发、当前写后发（顺序不再倒）',
  sB.calls.length === 2 && sB.calls[0].requestId === 'old-1' && sB.calls[1].requestId === rB.requestId,
  JSON.stringify(sB.calls.map((c) => c.requestId)),
)
ok('B2 当前写拿到自己的回执，队列清空', rB.text === 'NEW-OK' && client.pendingCount(dB) === 0, rB.text)
await sB.close()

// ── C 重试同一笔：复用补交回执，不再发第二遍 ─────────────────────────────────
const dC = newDir('retry')
client.enqueuePending(dC, {
  requestId: 'same-1',
  tool: 'memory_remember',
  args: { content: '同一件事' },
  cwd: 'ws',
})
const sC = await serve(() => ({ ok: true, text: 'SAME-OK', value: { id: 'same' } }))
client.writeServeInfo(dC, sC.info)
const rC = await client.sharedCall({
  dataDir: dC,
  tool: 'memory_remember',
  args: { content: '同一件事' },
  cwd: 'ws',
})
ok(
  'C1 只发了一次，且回执来自队列里那笔',
  sC.calls.length === 1 && rC.requestId === 'same-1' && rC.text === 'SAME-OK',
  `${sC.calls.length} / ${rC.requestId}`,
)
ok('C2 队列清空，没有第二条同内容写入', client.pendingCount(dC) === 0)
await sC.close()

// ── D 旧账没清完：新写只排队，不许抢跑 ──────────────────────────────────────
const dD = newDir('block')
client.enqueuePending(dD, {
  requestId: 'fail-1',
  tool: 'memory_remember',
  args: { content: '永远失败的旧写' },
  cwd: 'ws',
})
const sD = await serve((body) =>
  body?.requestId === 'fail-1' ? { ok: false, error: 'boom' } : { ok: true, text: 'SHOULD-NOT' },
)
client.writeServeInfo(dD, sD.info)
const rD = await client.sharedCall({
  dataDir: dD,
  tool: 'memory_remember',
  args: { content: '新写' },
  cwd: 'ws',
})
ok(
  'D1 旧账失败时当前写一次都没发出去',
  sD.calls.length === 1 && sD.calls[0].requestId === 'fail-1',
  JSON.stringify(sD.calls.map((c) => c.requestId)),
)
ok(
  'D2 回执说清「没执行、已排到队尾」，不是假装成功',
  rD.refused === true && rD.reason === 'pending-left' && rD.queued === true && /这次没有执行/.test(rD.text),
  `${rD.reason} / ${rD.text?.split('\n')[0]}`,
)
const qD = client.readPending(dD)
ok(
  'D3 新写排在旧账后面，下一轮先补旧账',
  qD.length === 2 && qD[0].requestId === 'fail-1' && qD[1].args.content === '新写',
  JSON.stringify(qD.map((e) => e.requestId)),
)
await sD.close()

// ── E 只读调用不被旧账闸门拦住 ───────────────────────────────────────────────
const dE = newDir('readonly')
client.enqueuePending(dE, {
  requestId: 'fail-ro',
  tool: 'memory_remember',
  args: { content: '旧写' },
  cwd: 'ws',
})
const sE = await serve((body) =>
  body?.requestId === 'fail-ro' ? { ok: false, error: 'boom' } : { ok: true, text: 'SEARCH-OK' },
)
client.writeServeInfo(dE, sE.info)
const rE = await client.sharedCall({
  dataDir: dE,
  tool: 'memory_search',
  args: { query: '查一下' },
  cwd: 'ws',
})
ok(
  'E1 旧账没清完也照常检索，不被写闸误伤',
  sE.calls.length === 2 && rE.text === 'SEARCH-OK' && client.pendingCount(dE) === 1,
  `${sE.calls.length} / ${rE.text}`,
)
await sE.close()

// ── F 服务失联时反复调用同一笔：队列仍只有一条 ───────────────────────────────
const dF = newDir('offline')
client.writeServeInfo(dF, { url: 'http://127.0.0.1:1', token: 'probe-token-1234', pid: 1 })
const rF1 = await client.sharedCall({
  dataDir: dF,
  tool: 'memory_remember',
  args: { content: '离线写' },
  cwd: 'ws',
})
const rF2 = await client.sharedCall({
  dataDir: dF,
  tool: 'memory_remember',
  args: { content: '离线写' },
  cwd: 'ws',
})
ok(
  'F1 两次离线调用都如实说没写，但队列只留一条',
  rF1.refused === true && rF2.refused === true && client.pendingCount(dF) === 1,
  `pending ${client.pendingCount(dF)}`,
)
ok('F2 队列里的 requestId 是第一次那笔', client.readPending(dF)[0]?.requestId === rF1.requestId)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
