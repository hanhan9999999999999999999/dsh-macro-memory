#!/usr/bin/env node
/**
 * 追加行的「半行」问题（P66）。
 *
 * 场景：进程在一行写到一半时被杀，文件末尾留下 `{"a":2`。下一次追加如果直接接上去，
 * 新写的那条会跟半行拼成一条坏行——账面上只多了一个「坏行」，实际是**新账丢了**。
 *
 * 判据：
 *   A1 store.appendJsonlDetail 追加后，新条能读到（entries 里有它）
 *   A2 半行仍在（读侧按坏行跳过，不伪造一条完整的）
 *   A3 文件本来以换行结尾时，不额外插空行
 *   A4 文件不存在 / 空文件时，开头不多一个换行
 *   A5 客户端离线队列 pending.jsonl 有半行时，新排的写仍能读回来
 *   A6 六个追加点都不再裸调 appendFileSync（统一走 core/jsonl.js）
 */
import { mkdtempSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from './_root.mjs'

const ROOT = root
const home = mkdtempSync(join(tmpdir(), 'p66-home-'))
process.env.MACRO_MEMORY_HOME = home
process.env.DSH_HOME = join(home, 'dsh-home')

const S = await import('../lib/macro/store.js')
const { appendLine } = await import('../lib/core/jsonl.js')
const C = await import('../lib/core/client.js')
const { makeBreadcrumbs } = await import('../lib/core/breadcrumb.js')

let pass = 0
let fail = 0
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : `  ${detail}`}`)
  } else {
    fail += 1
    console.log(`FAIL ${name}${detail === '' ? '' : `  ${detail}`}`)
  }
}

// A1/A2：半行后面追加，新条必须读得回来
const torn = join(home, 'torn.jsonl')
writeFileSync(torn, '{"a":1}\n{"a":2', 'utf8')
const w1 = S.appendJsonlDetail(torn, { a: 3 })
const after = S.readJsonlDetail(torn)
check('A1 半行之后的追加没被吃掉', w1.ok === true && after.entries.some((e) => e.a === 3), JSON.stringify(after.entries))
check('A2 半行仍按坏行对待（不伪造一条完整的）', after.badLines === 1, `badLines=${after.badLines}`)

// A3：本来就有换行，不许插空行
const clean = join(home, 'clean.jsonl')
writeFileSync(clean, '{"a":1}\n', 'utf8')
appendLine(clean, '{"a":2}')
check('A3 已经是换行结尾时不插空行', readFileSync(clean, 'utf8') === '{"a":1}\n{"a":2}\n', JSON.stringify(readFileSync(clean, 'utf8')))

// A4：新文件与空文件都不许多一个换行
const fresh = join(home, 'nested', 'fresh.jsonl')
appendLine(fresh, '{"a":1}')
const blank = join(home, 'blank.jsonl')
writeFileSync(blank, '', 'utf8')
appendLine(blank, '{"a":1}')
check(
  'A4 新文件/空文件开头不多换行',
  readFileSync(fresh, 'utf8') === '{"a":1}\n' && readFileSync(blank, 'utf8') === '{"a":1}\n',
  `${JSON.stringify(readFileSync(fresh, 'utf8'))} / ${JSON.stringify(readFileSync(blank, 'utf8'))}`,
)

// A5：离线队列的半行不能把新排的写一起吞掉
const dataDir = join(home, 'data')
mkdirSync(dataDir, { recursive: true })
writeFileSync(join(dataDir, 'pending.jsonl'), '{"tool":"remember","args":"半截', 'utf8')
const queued = C.enqueuePending(dataDir, { requestId: 'r-p66', tool: 'remember', args: { text: '新的一条' }, cwd: home })
const pending = C.readPending(dataDir)
check(
  'A5 离线队列有半行时，新排的写仍读得回来',
  queued === true && pending.some((it) => it.requestId === 'r-p66'),
  JSON.stringify(pending),
)

// A6：追加只有一个出口
const files = [
  'lib/macro/store.js',
  'lib/macro/neighbor.js',
  'lib/macro/secret.js',
  'lib/core/client.js',
  'lib/core/serve.js',
  'lib/core/breadcrumb.js',
]
const naked = files.filter((f) => readFileSync(join(ROOT, f), 'utf8').includes('appendFileSync'))
check('A6 六个追加点都走 core/jsonl.js，没有裸的 appendFileSync', naked.length === 0, naked.join(','))

// P680：appendLine 现在用返回值报告失败；还需要结果的调用方不能继续当它会抛异常。
const blocked = join(home, 'append-blocked')
mkdirSync(blocked)
const appendFailed = appendLine(blocked, '{"p680":1}')
check('P680a 追加到目录时 appendLine 明确返回 ok:false', appendFailed.ok === false && statSync(blocked).isDirectory(), JSON.stringify(appendFailed))

const blockedQueue = join(home, 'p680-blocked-queue')
mkdirSync(blockedQueue)
mkdirSync(C.pendingFilePath(blockedQueue))
const p680Item = { requestId: 'p680-q1', tool: 'memory_remember', args: { content: 'P680 must survive' }, cwd: home }
const queuedBlocked = C.enqueuePending(blockedQueue, p680Item)
check('P680b 队列文件写不进去时 enqueuePending 不报成功', queuedBlocked === false && C.pendingCount(blockedQueue) === 0 && statSync(C.pendingFilePath(blockedQueue)).isDirectory(), `returned=${queuedBlocked}, count=${C.pendingCount(blockedQueue)}`)

writeFileSync(join(blockedQueue, 'serve.json'), JSON.stringify({ token: 'p680-token', url: 'http://127.0.0.1:9', pid: 1 }))
const blockedCall = await C.sharedCall({ dataDir: blockedQueue, tool: 'memory_remember', args: { content: 'P680 offline' }, cwd: home })
check('P680c 离线且不能排队时回执如实说没排上', blockedCall.queued === false && blockedCall.text.includes('待补交队列这次也没排上') && !blockedCall.text.includes('已经排进待补交队列'), JSON.stringify({ queued: blockedCall.queued, text: blockedCall.text.split('\n').slice(0, 2) }))

const blockedDead = join(home, 'p680-blocked-dead')
mkdirSync(blockedDead)
mkdirSync(join(blockedDead, 'pending.dead.jsonl'))
const deadReported = C.appendDeadLetter(blockedDead, p680Item)
check('P680d 死信文件写不进去时 appendDeadLetter 返回 false', deadReported === false && C.deadLetterCount(blockedDead) === 0 && statSync(join(blockedDead, 'pending.dead.jsonl')).isDirectory(), `returned=${deadReported}, count=${C.deadLetterCount(blockedDead)}`)

const flushDir = join(home, 'p680-flush')
mkdirSync(flushDir)
C.enqueuePending(flushDir, p680Item)
mkdirSync(join(flushDir, 'pending.dead.jsonl'))
const refusalServer = createServer((req, res) => {
  req.resume()
  req.on('end', () => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: false, refused: true, error: 'P680 fixture refused' }))
  })
})
await new Promise((resolve) => refusalServer.listen(0, '127.0.0.1', resolve))
let flushed
try {
  flushed = await C.flushPending(flushDir, { token: 'p680-token', url: `http://127.0.0.1:${refusalServer.address().port}` })
} finally {
  await new Promise((resolve) => refusalServer.close(resolve))
}
const remaining = C.readPending(flushDir)
check('P680e 转死信失败时保留待补交条目，不能两边都丢', flushed.refused === 1 && flushed.dead === 0 && flushed.left === 1 && C.pendingCount(flushDir) === 1 && C.deadLetterCount(flushDir) === 0 && remaining[0]?.requestId === 'p680-q1' && remaining[0]?.attempts === 1, JSON.stringify({ refused: flushed.refused, dead: flushed.dead, left: flushed.left, pending: remaining, deadCount: C.deadLetterCount(flushDir) }))

const envImport = await import('../lib/macro/secret.js')
const secretWs = join(home, 'p680-secret-ws')
mkdirSync(join(secretWs, '.dsh-meow'), { recursive: true })
writeFileSync(join(secretWs, '.dsh-meow', 'memory.db'), 'P680 fixture marker')
mkdirSync(join(secretWs, '.dsh-meow', 'secret-hits.jsonl'))
const secretReported = envImport.recordSecretHits({ workspace: secretWs, dir: '.dsh-meow', id: 'p680-m1', hits: [{ kind: 'openai', line: 2 }], kinds: ['openai'] })
check('P680f 密钥旁表写不进去时 recordSecretHits 返回 null', secretReported === null && statSync(join(secretWs, '.dsh-meow', 'secret-hits.jsonl')).isDirectory(), JSON.stringify(secretReported))

const blockedCrumb = join(home, 'p680-blocked-crumb')
mkdirSync(blockedCrumb)
const blockedBreadcrumbs = makeBreadcrumbs({ file: blockedCrumb })
blockedBreadcrumbs.mark('p680', 'test')
check('P680g 面包屑写入失败时不计入成功写入数', blockedBreadcrumbs.writes === 0, `writes=${blockedBreadcrumbs.writes}`)

console.log(`\n结果：${pass}/${pass + fail} PASS`)
process.exit(fail === 0 ? 0 : 1)
