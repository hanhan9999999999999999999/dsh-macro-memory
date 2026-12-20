import fs from 'node:fs'
import { existsSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
const fails = []
const ok = (cond, name, extra = '') => {
  if (cond) { pass += 1; console.log('PASS ' + name) }
  else { fails.push(name); console.log('FAIL ' + name + (extra ? ' ' + extra : '')) }
}

const home = mkdtempSync(join(tmpdir(), 'probe-linkp-'))
const ws = mkdtempSync(join(tmpdir(), 'probe-linkp-ws-'))
const ws2 = mkdtempSync(join(tmpdir(), 'probe-linkp-ws2-'))
const oldDshHome = process.env.DSH_HOME
process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const links = await import(pathToFileURL(join(root, 'lib', 'macro', 'links.js')).href)
const eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
await eng.trust(ws)
const exec = { cwd: ws, agentId: 'tester', sessionId: 's1' }
const kw = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
const idOf = (r) => (String(r?.text ?? '').match(/id=([0-9a-z-]+)/i) || [])[1] ?? ''
const say = async (name, args) => String((await eng.call(name, args, exec))?.text ?? '')
const a = idOf(await eng.call('memory_remember', { content: 'P119 甲：断线时必须把待补队列里那一笔撤掉', project: 'p119', keywords: kw, importance: 2 }, exec))
const b = idOf(await eng.call('memory_remember', { content: 'P119 乙：连线与断线要能成对地做完', project: 'p119', keywords: kw, importance: 2 }, exec))
const queued = () => links.readPending().filter((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a)).length

const linked = await say('memory_link', { action: 'link', a, b })
ok(linked.includes('连线已排队') && queued() === 1, 'L1 星图没建到节点时，连线先进待补队列', linked.split('\n')[0].slice(0, 90))
const un = await say('memory_link', { action: 'unlink', a, b })
ok(un.includes('这一笔已经撤掉了') && !un.includes('没有找到这条手工连线'), 'L2 断开时要说清撤掉的是队列里那一笔', un.slice(0, 120))
ok(queued() === 0, 'L3 撤掉之后队列里不许还留着这一对', String(queued()))
const again = await say('memory_link', { action: 'unlink', a, b })
ok(again.includes('没有找到这条手工连线') && !again.includes('已经撤掉了'), 'L4 队列本来就空时不许假称撤过一笔', again.split('\n')[0].slice(0, 100))
await say('memory_link', { action: 'link', a, b })
const un2 = await say('memory_link', { action: 'unlink', a, b })
ok(queued() === 0 && un2.includes('这一笔已经撤掉了'), 'L5 再来一轮仍然撤得干净', un2.split('\n')[0].slice(0, 100))

await eng.trust(ws2)
const exec2 = { cwd: ws2, agentId: 'tester2', sessionId: 's2' }
const c = idOf(await eng.call('memory_remember', { content: 'P401 丙：另一个工作区的待补欠账不能被本区顺手摘掉', project: 'p401', keywords: kw, importance: 2 }, exec2))
const d = idOf(await eng.call('memory_remember', { content: 'P401 丁：另一个工作区的连线也要留在原地等本区主人补', project: 'p401', keywords: kw, importance: 2 }, exec2))
const pendOf = (x, y) => links.readPending().find((e) => e.a === x && e.b === y)
const pendAB = () => links.readPending().find((e) => (e.a === a || a.startsWith(e.a)) && (e.b === b || b.startsWith(e.b)))
links.queuePending(a.slice(0, 12), b.slice(0, 12), 'P401 手工预置', links.PENDING_REASONS.notBuilt, ws)
const eng2 = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
await eng2.call('memory_read', { id: c, neighbors: 0 }, exec2)
ok(Boolean(pendAB()), 'P401b B 工作区读记忆不许摘掉 A 工作区的欠账', `ab=${JSON.stringify(pendAB() ?? null)}`)
const panel2 = String((await eng.call('memory_admin', { action: 'links' }, exec2))?.text ?? '')
ok(Boolean(pendAB()) && !panel2.includes(a.slice(0, 12)) && !panel2.includes(b.slice(0, 12)) && panel2.includes('其他工作区'), 'P401c B 工作区面板不碰也不列 A 的欠账', panel2.replace(/\n/g, ' | ').slice(0, 420))
let calls2 = 0
let tried2 = 0
const r2 = await links.flushPending({
  tryCall: async () => { calls2 += 1; return { entry: {}, text: links.LINKED_MARK } },
  isLinked: links.isLinkedText,
  resolve: async (id) => { tried2 += 1; return { kind: 'ok', id } },
  exec: exec2,
  workspace: ws2,
  budgetMs: 4000,
  limit: 10,
})
ok(r2.tried === 0 && calls2 === 0 && tried2 === 0 && Boolean(pendAB()), 'P401d B 工作区补连轮一条都不碰 A 的欠账', JSON.stringify(r2))
let calls1 = 0
const r1 = await links.flushPending({
  tryCall: async () => { calls1 += 1; return { entry: {}, text: links.LINKED_MARK } },
  isLinked: links.isLinkedText,
  resolve: async (id) => ({ kind: 'ok', id }),
  exec,
  workspace: ws,
  budgetMs: 4000,
  limit: 10,
})
ok(r1.tried === 1 && r1.linked === 1 && calls1 === 1 && !pendAB(), 'P401e A 工作区自己能补掉自己的欠账', JSON.stringify(r1))
await say('memory_link', { action: 'link', a, b })
ok(links.belongsToWorkspace(pendOf(a, b), ws) && String(pendOf(a, b)?.ws ?? '') !== '', 'P401a A 工作区排队的欠账记住自己的工作区', JSON.stringify(pendOf(a, b) ?? null))
links.dropPending(a, b, ws)
await eng.call('memory_link', { action: 'link', a: c, b: d }, exec2)
ok(links.belongsToWorkspace(pendOf(c, d), ws2) && String(pendOf(c, d)?.ws ?? '') !== '', 'P401f B 工作区排队也带自己的归属', JSON.stringify(pendOf(c, d) ?? null))
let calls3 = 0
const r3 = await links.flushPending({
  tryCall: async () => { calls3 += 1; return { entry: {}, text: links.LINKED_MARK } },
  isLinked: links.isLinkedText,
  resolve: async (id) => { calls3 += 1; return { kind: 'ok', id } },
  exec,
  workspace: ws,
  budgetMs: 4000,
  limit: 10,
})
ok(r3.tried === 0 && calls3 === 0 && !pendAB() && Boolean(pendOf(c, d)), 'P401g A 工作区补连轮也不碰 B 的欠账', JSON.stringify(r3))

const fix1 = String((await eng.call('memory_link', { action: 'fixDebt' }, exec))?.text ?? '')
ok(/待补连线：0 条/.test(fix1) && Boolean(pendOf(c, d)), 'P401h A 工作区 fixDebt 也不碰 B 的欠账', fix1.split('\n')[0].slice(0, 180))
const audit1 = String((await eng.call('memory_audit', { scope: 'links' }, exec))?.text ?? '')
ok(!audit1.includes(c.slice(0, 8)) && !audit1.includes(d.slice(0, 8)) && audit1.includes('不属于这个工作区'), 'P401i A 工作区体检不点名 B 的欠账', audit1.replace(/\n/g, ' | ').slice(-260))

const active = links.readPending()
const synthetic = []
for (let i = 0; i < links.PENDING_MAX - active.length; i += 1) {
  synthetic.push({ a: `p323-old-${i}`, b: `p323-to-${i}`, note: '旧账', ts: Date.now(), reason: links.PENDING_REASONS.notBuilt })
}
writeFileSync(links.pendingPath(), `${[...active, ...synthetic].map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
ok(links.readPending().length === links.PENDING_MAX, 'P323pre 夹具：队列正好满 500 条', String(links.readPending().length))
const oldest = synthetic[0]
const refused = links.queuePending('p323-new-a', 'p323-new-b', '', links.PENDING_REASONS.notBuilt)
const afterRefuse = links.readPending()
ok(
  refused === false && afterRefuse.length === links.PENDING_MAX && afterRefuse.some((e) => e.a === oldest.a && e.b === oldest.b) && !afterRefuse.some((e) => e.a === 'p323-new-a'),
  'P323a 队列满时拒绝新条，不挤掉最老欠账',
  String(afterRefuse.length),
)
const refreshed = links.queuePending(oldest.a, oldest.b, '改过备注', links.PENDING_REASONS.slow)
const afterRefresh = links.readPending()
const refreshedRow = afterRefresh.find((e) => e.a === oldest.a && e.b === oldest.b)
ok(
  refreshed === true && afterRefresh.length === links.PENDING_MAX && refreshedRow?.note === '改过备注' && refreshedRow?.reason === links.PENDING_REASONS.slow,
  'P323b 队列满时同一条仍可刷新，不加条不挤别人',
  JSON.stringify(refreshedRow ?? null),
)
const fullPanel = links.pendingReport(3)
ok(fullPanel.includes('队列已满（500 条）'), 'P323c 面板明说队列已满，新请求排不进来', fullPanel.slice(0, 180))
const fullLink = await say('memory_link', { action: 'link', a, b })
ok(fullLink.includes('补连队列已满') && !fullLink.includes('连线已排队'), 'P323d memory_link 满队列时不冒充已排队', fullLink.slice(0, 160))
const fullUpdate = await say('memory_update', { id: a, links: [b] })
ok(fullUpdate.includes('补连队列已满') && !fullUpdate.includes('关联已排队'), 'P323e 写记忆顺手连线满队列时也说清没排上', fullUpdate.slice(0, 200))
const firstAfter = links.readPending()
ok(
  firstAfter.some((e) => e.a === oldest.a && e.b === oldest.b) && !firstAfter.some((e) => e.a === 'p323-new-a'),
  'P323f 两次失败后最老欠账仍在、新条仍没进队',
  String(firstAfter.length),
)
writeFileSync(links.pendingPath(), `${JSON.stringify({ a: 'p323-exp-a', b: 'p323-exp-b', note: '', ts: Date.now() - links.PENDING_TTL_MS - 1000, reason: '' })}\n`, 'utf8')
const expiredPanel = links.pendingReport()
ok(
  links.readPending().length === 0 && expiredPanel.includes('已超过 7 天有效期'),
  'P323g 过期条目不补，面板明确说出过期',
  expiredPanel.replace(/\n/g, ' | ').slice(0, 200),
)
const badHome = join(home, 'not-a-dir')
writeFileSync(badHome, 'x', 'utf8')
process.env.DSH_HOME = badHome
const failResult = links.queuePendingEx('p323-w-a', 'p323-w-b', '', '', '')
process.env.DSH_HOME = home
const failText = links.pendingQueueFailText(failResult)
ok(
  failResult.ok === false && failResult.code === 'write-failed' && /写入失败/.test(failText) && !/队列已满/.test(failText),
  'P323h 写盘失败不冒充队列已满',
  JSON.stringify(failResult) + ' / ' + failText,
)

// P479：工作区路径写法不同（盘符大小写、分隔符、尾斜杠、. 段）仍是同一个区；
// 待补队列的去重、归属判断、按区摘除必须走同一套归一。
const p479a = 'p479-q-a'
const p479b = 'p479-q-b'
const q479one = links.queuePendingEx(p479a, p479b, 'v1', '', 'E:\\p479\\ws')
const q479two = links.queuePendingEx(p479a, p479b, 'v2', '', 'e:/p479/ws/')
const rows479 = links.readPending().filter((e) => e.a === p479a && e.b === p479b)
ok(
  q479one.ok === true && q479two.ok === true && rows479.length === 1 && rows479[0].note === 'v2',
  'P479a 同一工作区的不同路径写法在待补队列里只算一条',
  JSON.stringify(rows479),
)
const drop479 = links.dropPending(p479a, p479b, 'E:/p479/./ws//')
ok(
  drop479 === true && !links.readPending().some((e) => e.a === p479a && e.b === p479b),
  'P479b 按另一种路径写法也能摘掉本区欠账',
  `drop=${drop479} rows=${JSON.stringify(links.readPending().filter((e) => e.a === p479a))}`,
)
ok(
  links.belongsToWorkspace({ a: 'p479-x', b: 'p479-y', ws: 'E:\\P479\\ws' }, 'e:/p479/other/../ws/') === true,
  'P479c 归属判断认同一工作区的不同路径写法',
)

// P491：陈旧锁可被接管，但旧持有者结束时只许释放自己的锁，不能把后来者的锁删掉。
const lock491 = `${links.pendingPath()}.lock`
const realWrite491 = fs.writeFileSync
let fired491 = false
let inner491 = null
let cReady491 = false
try { rmSync(lock491, { force: true }) } catch {}
const hook491 = function (file, data, opts) {
  if (!fired491 && typeof file === 'string' && file.includes(`pending-links.jsonl.${process.pid}.`) && file.endsWith('.tmp')) {
    fired491 = true
    try {
      const old = new Date(Date.now() - 60000)
      utimesSync(lock491, old, old)
      inner491 = links.queuePendingEx('p491-b-a', 'p491-b-b', '', '', '')
      realWrite491.call(fs, lock491, 'C-owner-token', { flag: 'wx' })
      cReady491 = existsSync(lock491) && readFileSync(lock491, 'utf8') === 'C-owner-token'
    } catch (err) {
      inner491 = { ok: false, error: String(err?.message ?? err) }
    }
  }
  return realWrite491.apply(this, arguments)
}
fs.writeFileSync = hook491
syncBuiltinESMExports()
let outer491 = null
let kept491 = false
try {
  outer491 = links.queuePendingEx('p491-a-a', 'p491-a-b', '', '', '')
  kept491 = existsSync(lock491) && readFileSync(lock491, 'utf8') === 'C-owner-token'
} finally {
  fs.writeFileSync = realWrite491
  syncBuiltinESMExports()
  try { rmSync(lock491, { force: true }) } catch {}
}
ok(
  fired491 && inner491?.ok === true && outer491?.ok === true && cReady491 && kept491,
  'P491 旧持有者结束不能删掉新持有者的待补队列锁',
  JSON.stringify({ fired491, inner491, outer491, cReady491, kept491 }),
)

// P496：等不到队列锁时不许无锁做读-改-写；要如实回执「这次没排上」，也不能把队列写坏。
const lock496 = `${links.pendingPath()}.lock`
try { rmSync(lock496, { force: true }) } catch {}
writeFileSync(lock496, 'other-owner', { flag: 'wx' })
let res496 = null
try {
  res496 = links.queuePendingEx('p496-a', 'p496-b', '等锁失败不能硬写', '', '')
} finally {
  try { rmSync(lock496, { force: true }) } catch {}
}
const kept496 = links.readPending().filter((e) => e.a === 'p496-a' && e.b === 'p496-b').length
const fail496 = links.pendingQueueFailText(res496)
ok(
  res496?.ok === false && res496?.code === 'write-failed'
    && /锁|占用|另一个进程/.test(String(res496?.error ?? ''))
    && kept496 === 0 && /没有排上/.test(fail496),
  'P496 等不到锁就不许无锁改队列，要明说这次没排上',
  JSON.stringify({ res496, kept496, fail496 }),
)

// P498：摘队列欠账时，锁忙不能被说成「原本就没有这一笔」。
const lock498 = `${links.pendingPath()}.lock`
try { rmSync(lock498, { force: true }) } catch {}
const q498 = links.queuePendingEx(a, b, 'P498 锁忙撤账', '', ws)
writeFileSync(lock498, 'other-owner', { flag: 'wx' })
let text498 = ''
try {
  text498 = await say('memory_link', { action: 'unlink', a, b })
} finally {
  try { rmSync(lock498, { force: true }) } catch {}
}
const left498 = queued()
ok(
  q498?.ok === true && left498 === 1
    && /没撤|没有撤|待补队列/.test(text498) && !/没有找到这条手工连线吗/.test(text498),
  'P498 队列锁忙时 unlink 必须说清欠账没撤掉',
  JSON.stringify({ q498, text498: text498.slice(0, 160), left498 }),
)

// P506：队列写失败时不许把临时文件留在 macroHome 里。
const origRename506 = fs.renameSync
let blocked506 = false
fs.renameSync = function (from, to) {
  if (!blocked506 && String(to) === String(links.pendingPath())) {
    blocked506 = true
    throw new Error('P506 rename blocked')
  }
  return origRename506.apply(this, arguments)
}
syncBuiltinESMExports()
let res506 = null
try {
  res506 = links.queuePendingEx('p506-a', 'p506-b', 'P506 写失败不留 tmp', '', ws)
} finally {
  fs.renameSync = origRename506
  syncBuiltinESMExports()
}
const leftTmp506 = fs.readdirSync(dirname(links.pendingPath())).filter((n) => n.endsWith('.tmp'))
ok(
  res506?.ok === false && blocked506 && leftTmp506.length === 0,
  'P506 队列写失败后不许留下临时文件',
  JSON.stringify({ res506, blocked506, leftTmp506 }),
)

// P696：过期提示只能统计当前工作区里这个视角看得见的过期欠账，不能把别区或隐藏条目算成「另有」。
const now696 = Date.now()
const old696 = now696 - links.PENDING_TTL_MS - 1000
const active696 = { a: 'p696-active-a', b: 'p696-active-b', note: '', ts: now696, reason: links.PENDING_REASONS.notBuilt, ws }
const expiredRow = (a, b, ownerWs) => ({ a, b, note: '', ts: old696, reason: links.PENDING_REASONS.notBuilt, ws: ownerWs })
const write696 = (rows) => writeFileSync(links.pendingPath(), `${rows.map((e) => JSON.stringify(e)).join('\n')}\n`, 'utf8')
write696([active696, expiredRow('p696-foreign-a', 'p696-foreign-b', ws2)])
const panel696a = links.pendingReport(20, null, ws)
ok(
  panel696a.includes('p696-active-a') && !panel696a.includes('p696-foreign-a') && !panel696a.includes('已超过 7 天有效期'),
  'P696a 别的工作区的过期欠账不计入本区面板的过期提示',
  panel696a.replace(/\n/g, ' | ').slice(0, 400),
)
const hidden696 = new Set(['p696-hidden-a'])
write696([active696, expiredRow('p696-hidden-a', 'p696-hidden-b', ws)])
const panel696b = links.pendingReport(20, hidden696, ws)
ok(
  panel696b.includes('p696-active-a') && !panel696b.includes('p696-hidden-a') && !panel696b.includes('已超过 7 天有效期'),
  'P696b 当前视角隐藏的过期端点不进入面板过期提示',
  panel696b.replace(/\n/g, ' | ').slice(0, 400),
)
write696([active696, expiredRow('p696-own-a', 'p696-own-b', ws)])
const panel696c = links.pendingReport(20, hidden696, ws)
ok(
  panel696c.includes('另有 1 条已超过 7 天有效期'),
  'P696c 正对照：本区可见的过期欠账仍准确报出 1 条',
  panel696c.replace(/\n/g, ' | ').slice(0, 400),
)
write696([
  active696,
  expiredRow('p696-own-a', 'p696-own-b', ws),
  expiredRow('p696-foreign-a', 'p696-foreign-b', ws2),
  expiredRow('p696-hidden-a', 'p696-hidden-b', ws),
])
const panel696d = links.pendingReport(20, hidden696, ws)
ok(
  panel696d.includes('另有 1 条已超过 7 天有效期') && !panel696d.includes('另有 3 条已超过 7 天有效期'),
  'P696d 混合过期账只报本区可见的 1 条，不计别区与隐藏条目',
  panel696d.replace(/\n/g, ' | ').slice(0, 400),
)

// P719：已有旧欠账时，新请求写队列失败不能只报旧账条数；恢复写入后旧失败提示要清零。
write696([])
const q719old = links.queuePendingEx('p719-old-a', 'p719-old-b', '已经排上的旧欠账', links.PENDING_REASONS.notBuilt, ws)
const panel719old = links.pendingReport(20, null, ws)
ok(
  q719old?.ok === true && panel719old.includes('待补连线：1 条') && panel719old.includes('p719-old-a') && !panel719old.includes('次写队列都失败了'),
  'P719a 正对照：已有旧欠账正常列出，写入成功时没有失败提示',
  JSON.stringify(q719old) + ' / ' + panel719old.slice(0, 220),
)
const origRename719 = fs.renameSync
let blocked719 = false
fs.renameSync = function (from, to) {
  if (!blocked719 && String(to) === String(links.pendingPath())) {
    blocked719 = true
    throw new Error('P719 pending rename blocked')
  }
  return origRename719.apply(this, arguments)
}
syncBuiltinESMExports()
let q719new = null
try {
  q719new = links.queuePendingEx('p719-new-a', 'p719-new-b', '这次没落盘的新请求', links.PENDING_REASONS.notBuilt, ws)
} finally {
  fs.renameSync = origRename719
  syncBuiltinESMExports()
}
const after719fail = links.readPending()
const panel719fail = links.pendingReport(20, null, ws)
ok(
  blocked719 && q719new?.ok === false && q719new?.code === 'write-failed' && q719new?.error === 'P719 pending rename blocked'
    && after719fail.some((e) => e.a === 'p719-old-a') && !after719fail.some((e) => e.a === 'p719-new-a'),
  'P719b 写队列失败如实返回，旧欠账仍在、新请求没有入队',
  JSON.stringify({ blocked719, q719new, after: after719fail.map((e) => e.a) }),
)
ok(
  panel719fail.includes('待补连线：1 条') && panel719fail.includes('p719-old-a') && !panel719fail.includes('p719-new-a')
    && panel719fail.includes('最近 1 次写队列都失败了') && panel719fail.includes('P719 pending rename blocked')
    && panel719fail.includes('只列已经排上的旧欠账') && panel719fail.includes('没列出来的新请求没有排上'),
  'P719c 有旧欠账时，面板同时说明新写入失败且旧列表不代表新请求已排上',
  panel719fail.replace(/\n/g, ' | ').slice(0, 520),
)
const q719fixed = links.queuePendingEx('p719-new-a', 'p719-new-b', '恢复后重新入队', links.PENDING_REASONS.notBuilt, ws)
const after719fixed = links.readPending()
const panel719fixed = links.pendingReport(20, null, ws)
ok(
  q719fixed?.ok === true && after719fixed.some((e) => e.a === 'p719-old-a') && after719fixed.some((e) => e.a === 'p719-new-a')
    && panel719fixed.includes('待补连线：2 条') && !panel719fixed.includes('次写队列都失败了'),
  'P719d 下一次写成功后两笔旧账都在，之前失败次数清零不再误报警',
  JSON.stringify({ q719fixed, count: after719fixed.length, panel: panel719fixed.slice(0, 260) }),
)

// P733：星图动作与队列清账是两笔写入。队列清账失败时，不能把仍留在盘上的欠账报成已经补掉或摘除。
const ws733 = join(home, 'p733-workspace')
const own733 = (id) => links.readPending().some((e) => e.a === id || e.b === id)
links.queuePendingEx('p733-link-a', 'p733-link-b', 'P733 已连上但清账失败', links.PENDING_REASONS.notBuilt, ws733)
const origRename733 = fs.renameSync
let block733 = true
let hit733 = 0
fs.renameSync = function (from, to) {
  if (block733 && String(to) === String(links.pendingPath())) {
    hit733 += 1
    throw new Error('P733 pending cleanup blocked')
  }
  return origRename733.apply(this, arguments)
}
syncBuiltinESMExports()
try {
  const linkedBlocked733 = await links.flushPending({
    tryCall: async () => ({ entry: {}, text: links.LINKED_MARK }),
    isLinked: links.isLinkedText,
    resolve: async (id) => ({ kind: 'ok', id }),
    exec: { cwd: ws733 }, workspace: ws733, budgetMs: 4000, limit: 10,
  })
  ok(
    hit733 === 1 && linkedBlocked733.linked === 1 && linkedBlocked733.left === 1 && linkedBlocked733.cleanupFailed === 1
      && own733('p733-link-a'),
    'P733a 星图已连上但队列清账写盘失败：如实报一笔清账失败，旧欠账仍在盘上',
    JSON.stringify({ hit733, result: linkedBlocked733, remains: own733('p733-link-a') }),
  )
  block733 = false
  const linkedRetry733 = await links.flushPending({
    tryCall: async () => ({ entry: {}, text: links.LINKED_MARK }),
    isLinked: links.isLinkedText,
    resolve: async (id) => ({ kind: 'ok', id }),
    exec: { cwd: ws733 }, workspace: ws733, budgetMs: 4000, limit: 10,
  })
  ok(
    linkedRetry733.linked === 1 && (linkedRetry733.cleanupFailed ?? 0) === 0 && linkedRetry733.left === 0 && !own733('p733-link-a'),
    'P733b 写入恢复后清账成功：失败数归零，已经连上的那一笔才从队列消失',
    JSON.stringify({ result: linkedRetry733, remains: own733('p733-link-a') }),
  )
  links.queuePendingEx('p733-drop-a', 'p733-drop-b', 'P733 死链但摘除失败', links.PENDING_REASONS.notBuilt, ws733)
  block733 = true
  hit733 = 0
  const droppedBlocked733 = await links.flushPending({
    tryCall: async () => ({ entry: {} }),
    isLinked: links.isLinkedText,
    resolve: async (id) => ({ kind: id === 'p733-drop-b' ? 'missing' : 'ok', id }),
    exec: { cwd: ws733 }, workspace: ws733, budgetMs: 4000, limit: 10,
  })
  ok(
    hit733 === 1 && droppedBlocked733.dropped === 0 && droppedBlocked733.left === 1 && droppedBlocked733.cleanupFailed === 1
      && own733('p733-drop-a'),
    'P733c 死链摘除的队列写盘失败：不报成已经摘掉，旧欠账仍在盘上等待重试',
    JSON.stringify({ hit733, result: droppedBlocked733, remains: own733('p733-drop-a') }),
  )
  block733 = false
  const droppedRetry733 = await links.flushPending({
    tryCall: async () => ({ entry: {} }),
    isLinked: links.isLinkedText,
    resolve: async (id) => ({ kind: id === 'p733-drop-b' ? 'missing' : 'ok', id }),
    exec: { cwd: ws733 }, workspace: ws733, budgetMs: 4000, limit: 10,
  })
  ok(
    droppedRetry733.dropped === 1 && (droppedRetry733.cleanupFailed ?? 0) === 0 && droppedRetry733.left === 0 && !own733('p733-drop-a'),
    'P733d 写入恢复后死链才真正摘除：盘点数与盘上队列一致',
    JSON.stringify({ result: droppedRetry733, remains: own733('p733-drop-a') }),
  )
} finally {
  block733 = false
  fs.renameSync = origRename733
  syncBuiltinESMExports()
}

eng2.close()
eng.close()
try { rmSync(home, { recursive: true, force: true }) } catch {}
try { rmSync(ws, { recursive: true, force: true }) } catch {}
try { rmSync(ws2, { recursive: true, force: true }) } catch {}
if (oldDshHome === undefined) delete process.env.DSH_HOME
else process.env.DSH_HOME = oldDshHome
console.log(fails.length === 0 ? 'ALL PASS' : 'FAILURES: ' + fails.length)
if (fails.length !== 0) process.exitCode = 1
