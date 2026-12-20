/**
 * 探针：注入增益账（0.58.0 · P0-1）。
 *
 * 病：注入账记得住「花了多少字」，记不住「换回了什么」。这一版让引擎在 `picks=` 里
 * 多写一段注入当时的 `read_count`（`rc0`），面板拿现库的 `read_count` 相减，得到
 * 「这批字后来真被读了几次」。探针按四层问：
 *
 *  1. 解析层：三 / 四 / 五段写法各归各位——**没有基线（null）与基线为 -1 是两件事**，
 *     把老日志读成「一次没读」是这一版最可能的谎；
 *  2. 算账层：7 读 / 3 不读必须报成 7 与 3；按 hit_count 判会变成全读，这一条要能红；
 *  3. 口吻层：白花、最划算、窗口、全 0 读、库读不出来——每种都要说人话，且不编 0；
 *  4. 手干净：面板纯读，日志字节与 mtime 不动、目录不多文件；开关关着时正文逐字回到旧版。
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const tmpRoot = mkdtempSync(join(tmpdir(), 'macro-probe-leverage-'))
process.env.DSH_HOME = join(tmpRoot, 'home')

const LV = await import(pathToFileURL(join(root, 'lib', 'macro', 'leverage.js')).href)
const IL = await import(pathToFileURL(join(root, 'lib', 'macro', 'injectledger.js')).href)

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + (detail ? '  ' + detail : ''))
    console.log('FAIL ' + name + (detail ? '  ' + detail : ''))
  }
}

const dir = '.dsh-meow'
const stampOf = (i) => new Date(Date.UTC(2026, 11, 10, 8, 0, i)).toISOString()

function hitLine(i, picks) {
  return (
    `[${stampOf(i)}] hit-chain pid=1 sid=s1 textLen=200 hit=yes floor=0.35 qfloor=0.6 gated=0 ` +
    `body=240 bodyCut=0 sim=0.25 repeated=0 margin=0 released=0 reinject=12 picks=${picks} drops=- spent=200/∞`
  )
}

function makeWs(name, lines) {
  const ws = join(tmpRoot, name)
  mkdirSync(join(ws, dir), { recursive: true })
  writeFileSync(join(ws, dir, 'dream-debug.log'), lines.join('\n') + '\n', 'utf8')
  return ws
}

// ── 1. 解析层：三段 / 四段 / 五段 ────────────────────────────────────────
{
  const text = [
    hitLine(0, 'aaaaaaaa:100:full'),
    hitLine(1, 'bbbbbbbb:120:squeezed:5'),
    hitLine(2, 'cccccccc:140:full:0:fact'),
  ].join('\n')
  const { events } = IL.parseInjectLog(text)
  const hits = events.filter((e) => e.kind === 'hit')
  ok('P1 三段老写法读成「没有基线」（null），不是 0', hits[0].picks[0].rc0 === null, String(hits[0].picks[0].rc0))
  ok('P2 四段读成 rc0=5', hits[1].picks[0].rc0 === 5, String(hits[1].picks[0].rc0))
  ok('P3 五段带层名 fact', hits[2].picks[0].level === 'fact', hits[2].picks[0].level)
}

// ── 2. 算账层：7 读 / 3 不读 ─────────────────────────────────────────────
const counts = new Map()
const lines = []
for (let i = 0; i < 7; i += 1) {
  const id = `r${i}0000000`.slice(0, 8)
  counts.set(id, 1)
  lines.push(hitLine(i, `${id}:100:full:0:fact`))
}
// w1 / w2 各注入两次、一次没读；w3 一次
counts.set('w1000000', 0)
counts.set('w2000000', 0)
counts.set('w3000000', 0)
lines.push(hitLine(7, 'w1000000:100:full:0:fact'))
lines.push(hitLine(8, 'w2000000:100:full:0:fact'))
lines.push(hitLine(9, 'w1000000:100:full:0:fact,w2000000:100:full:0:fact,w3000000:100:full:0:fact'))
const wsMain = makeWs('main', lines)

{
  const { body } = LV.readLeveragePanel({ workspace: wsMain, dir, config: {}, counts })
  ok('P4 十二个条次、1,200 字', body.includes('12 条次共 1,200 字'), body.split('\n')[0])
  ok('P5 真被读到 7 次（按 hit_count 判会变成 12）', body.includes('真被读到 7 次'), body.split('\n')[0])
  ok('P6 覆盖率 58%', body.includes('（58%）'), body.split('\n')[1])
  ok('P7 η = 5.8 次每千字', body.includes('η = 5.8 次每千字'), body.split('\n')[0])
  ok('P8 白花只点名「注入两次以上、零读」的 w1/w2', body.includes('白花（注入 ≥2 次、之后一次没读）') && body.includes('w1000000 2 次') && !body.includes('w3000000 1 次'), body.split('\n').find((l) => l.includes('白花')) ?? '')
  ok('P9 最划算给的是读过的条目', body.includes('最划算：') && body.includes('r0000000 1 次注入 / 100 字 → 1 次读'), body.split('\n').find((l) => l.includes('最划算')) ?? '')
  // [local-patch 2026-12-15 P286] 最划算也只列 3 条，原先不报余量；白花早已报「另有 N 条」。
  const worthLine = body.split('\n').find((l) => l.includes('最划算')) ?? ''
  ok('P286a 最划算超过 3 条时报余量：7 条 worthy 里列 3 条，另有 4 条', worthLine.includes('（另有 4 条）') && !worthLine.includes('（另有 3 条）'), worthLine)
}

{
  const counts3 = new Map([['g0000000', 1], ['g1000000', 1], ['g2000000', 1]])
  const ws3 = makeWs('worth3', [hitLine(0, 'g0000000:100:full:0:fact,g1000000:100:full:0:fact,g2000000:100:full:0:fact')])
  const { body } = LV.readLeveragePanel({ workspace: ws3, dir, config: {}, counts: counts3 })
  const worthLine = body.split('\n').find((l) => l.includes('最划算')) ?? ''
  ok('P286b 正对照：最划算恰好 3 条时不报余量', worthLine.includes('g0000000') && worthLine.includes('g2000000') && !worthLine.includes('另有'), worthLine)
}

// ── 3. 口吻层 ────────────────────────────────────────────────────────────
{
  // 老格式
  const ws = makeWs('legacy', [hitLine(0, 'dddddddd:90:full')])
  const { body } = LV.readLeveragePanel({ workspace: ws, dir, config: {}, counts: new Map() })
  ok('P10 老格式明说「没有基线」，不读成 0 读', body.includes('没有注入时的 read_count 基线') || body.includes('三段式'), body)
  ok('P11 老格式不编数字：正文里没有「0 次每千字」', !body.includes('次每千字'), body)
}
{
  // rc0 = -1
  const ws = makeWs('nobase', [hitLine(0, 'eeeeeeee:90:full:-1:fact')])
  const { body } = LV.readLeveragePanel({ workspace: ws, dir, config: {}, counts: new Map() })
  ok('P12 rc0=-1 说「注入时读不到库」，不进分母', body.includes('rc0 = -1'), body)
}
{
  // 窗口
  const { body } = LV.readLeveragePanel({ workspace: wsMain, dir, config: { injectLeverageWindow: 2 }, counts })
  ok('P13 窗口=2 只算最后两轮', body.includes('最近 2 轮') && body.includes('4 条次共 400 字'), body.split('\n')[0])
  ok('P14 全 0 读时给可执行的一句', body.includes('一次读都没发生'), body.split('\n').find((l) => l.includes('一次读都没发生')) ?? '')
}
{
  // 库读不出来：不传 counts、工作区没有 memory.db
  const { body } = LV.readLeveragePanel({ workspace: wsMain, dir, config: {} })
  ok('P15 库不在时说「读不出来」，不拿 0 读冒充', body.includes('现库读不出来'), body.split('\n')[0])
  ok('P16 读不出来时不出现 η 数字', !body.includes('次每千字'), body)
}

// ── 4. 开关与手干净 ──────────────────────────────────────────────────────
{
  const adminSrc = readFileSync(join(root, 'lib', 'macro', 'defs', 'admin.js'), 'utf8')
  ok('P17 开关关着时正文原样（三目只加不减）', adminSrc.includes('config.injectLeverage === true') && adminSrc.includes('gain === null ? panel.body :'), '')
  const engSrc = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')
  ok('P18 引擎写 rc0 与层名', engSrc.includes(':${rcBaseOf(p)}') && engSrc.includes('SELECT read_count FROM'), '')
  ok('P19 引擎仍按 8 条截断、仍截前 8 位 id', engSrc.includes('hit.picks.slice(0, 8)') && engSrc.includes('String(p.id).slice(0, 8)'), '')
}
{
  const file = join(wsMain, dir, 'dream-debug.log')
  const before = { size: statSync(file).size, mtime: statSync(file).mtimeMs, files: readdirSync(join(wsMain, dir)).length }
  LV.readLeveragePanel({ workspace: wsMain, dir, config: {}, counts })
  const after = { size: statSync(file).size, mtime: statSync(file).mtimeMs, files: readdirSync(join(wsMain, dir)).length }
  ok('P20 面板纯读：日志字节与 mtime 没动、目录不多文件', before.size === after.size && before.mtime === after.mtime && before.files === after.files, `${before.size}/${after.size} B`)
}

// ── P373：真实引擎写的是四段 picks（没有层名），增益账必须能读真实库 ─────────
{
  const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
  const ws373 = makeWs('p373', [hitLine(0, '0mp373aa:100:full:0')])
  const db373 = Meow.getDb(ws373, dir)
  const id373 = '0mp373aa-' + '1'.repeat(32)
  db373.insert({ id: id373, level: 'fact', title: 'P373 真实四段', content: 'P373 真实日志四段 picks。', project: 'p373', keywords: ['p373'], importance: 2, status: 'active', created_at: Date.parse('2026-12-16T04:00:00.000Z') })
  db373.p('UPDATE fact SET read_count = 2 WHERE id = ?').run(id373)
  const body373 = LV.readLeveragePanel({ workspace: ws373, dir, config: {} }).body
  ok('P373a 真实四段日志 + 真实库：增益面板算出读书，不再恒报查不到',
    body373.includes('1 条次共 100 字') && body373.includes('真被读到 2 次') && !body373.includes('都查不到'),
    body373.split('\n')[0])

  const ws373b = makeWs('p373b', [hitLine(0, '0mp373bb:100:full:0')])
  const db373b = Meow.getDb(ws373b, dir)
  const id373b1 = '0mp373bb-' + '1'.repeat(32)
  const id373b2 = '0mp373bb-' + '2'.repeat(32)
  db373b.insert({ id: id373b1, level: 'fact', title: 'P373 撞车甲', content: 'P373 撞车甲。', project: 'p373b', keywords: ['p373b'], importance: 2, status: 'active', created_at: Date.parse('2026-12-16T04:01:00.000Z') })
  db373b.insert({ id: id373b2, level: 'fact', title: 'P373 撞车乙', content: 'P373 撞车乙。', project: 'p373b', keywords: ['p373b'], importance: 2, status: 'active', created_at: Date.parse('2026-12-16T04:02:00.000Z') })
  db373b.p('UPDATE fact SET read_count = 1 WHERE id = ?').run(id373b1)
  db373b.p('UPDATE fact SET read_count = 5 WHERE id = ?').run(id373b2)
  const body373b = LV.readLeveragePanel({ workspace: ws373b, dir, config: {} }).body
  ok('P373b 同 8 位前缀两条时不当成任意一条的读数，明说撞车不出数',
    !body373b.includes('真被读到') && /撞车|归属不明/.test(body373b), body373b.split('\n')[0])
  Meow.closeAllDbs?.()
}

// ── P644：同一 id 多轮注入，按相邻基线划分读增量，终值不能每轮各减一遍 ──
{
  const wsA = makeWs('p644a', [hitLine(0, 'p644aaaa:100:full:0:fact'), hitLine(1, 'p644aaaa:100:full:0:fact')])
  const bodyA = LV.readLeveragePanel({ workspace: wsA, dir, config: {}, counts: new Map([['p644aaaa', 1]]) }).body
  ok('P644a 两次注入同一条、只读一次：只记 1 次读与 1/2 条次覆盖', bodyA.includes('2 条次共 200 字，之后真被读到 1 次') && bodyA.includes('2 条次里 1 条次之后被读过（50%）') && bodyA.includes('p644aaaa 2 次注入 / 200 字 → 1 次读'), bodyA)

  const wsB = makeWs('p644b', [hitLine(0, 'p644bbbb:100:full:0:fact'), hitLine(1, 'p644bbbb:100:full:1:fact')])
  const bodyB = LV.readLeveragePanel({ workspace: wsB, dir, config: {}, counts: new Map([['p644bbbb', 2]]) }).body
  ok('P644b 基线由 0→1、终值 2：两段各得 1 次读，共 2 次', bodyB.includes('2 条次共 200 字，之后真被读到 2 次') && bodyB.includes('2 条次里 2 条次之后被读过（100%）') && bodyB.includes('p644bbbb 2 次注入 / 200 字 → 2 次读'), bodyB)

  const wsC = makeWs('p644c', [hitLine(0, 'p644cccc:100:full:0:fact,p644dddd:120:full:0:fact'), hitLine(1, 'p644cccc:100:full:0:fact')])
  const bodyC = LV.readLeveragePanel({ workspace: wsC, dir, config: {}, counts: new Map([['p644cccc', 1], ['p644dddd', 3]]) }).body
  ok('P644c 重复条目与单次条目混合：总读 4 次、3 条次中 2 条次覆盖，逐条归因不串账', bodyC.includes('3 条次共 320 字，之后真被读到 4 次') && bodyC.includes('3 条次里 2 条次之后被读过（67%）') && bodyC.includes('p644cccc 2 次注入 / 200 字 → 1 次读') && bodyC.includes('p644dddd 1 次注入 / 120 字 → 3 次读'), bodyC)

  const wsD = makeWs('p644d', [hitLine(0, 'p644eeee:100:full:5:fact'), hitLine(1, 'p644eeee:100:full:0:fact'), hitLine(2, 'p644eeee:100:full:2:fact')])
  const bodyD = LV.readLeveragePanel({ workspace: wsD, dir, config: {}, counts: new Map([['p644eeee', 3]]) }).body
  ok('P644d 基线回退 5→0→2、终值 3：只计相邻基线的正向增量 2+1=3', bodyD.includes('3 条次共 300 字，之后真被读到 3 次') && bodyD.includes('3 条次里 2 条次之后被读过（67%）') && bodyD.includes('p644eeee 3 次注入 / 300 字 → 3 次读'), bodyD)

  const wsE = makeWs('p644e', [hitLine(0, 'p644ffff:100:full:0:fact'), hitLine(1, 'p644ffff:100:full:1:fact'), hitLine(2, 'p644ffff:100:full:2:fact')])
  const bodyE = LV.readLeveragePanel({ workspace: wsE, dir, config: { injectLeverageWindow: 2 }, counts: new Map([['p644ffff', 3]]) }).body
  ok('P644e 窗口取末两轮基线 1、2，终值 3：窗口内只算 1+1=2 次', bodyE.includes('最近 2 轮里 2 条次共 200 字，之后真被读到 2 次') && bodyE.includes('2 条次里 2 条次之后被读过（100%）') && bodyE.includes('p644ffff 2 次注入 / 200 字 → 2 次读'), bodyE)
}

// ── P646：隐藏条先出账，再取窗口；私有的轮次、条次、字数不能挤掉可见增益 ──
{
  const h1 = 'p646hid1-' + '1'.repeat(32)
  const h2 = 'p646hid2-' + '2'.repeat(32)
  const h3 = 'p646hid3-' + '3'.repeat(32)
  const H = new Set([h1, h2, h3])
  const onlyHidden = makeWs('p646-hidden-only', [hitLine(0, 'p646hid1:100:full:0:fact'), hitLine(1, 'p646hid1:100:full:0:fact')])
  const bodyA = LV.readLeveragePanel({ workspace: onlyHidden, dir, config: {}, hidden: H, counts: new Map([['p646hid1', 2]]) }).body
  ok('P646a 只有隐藏条：不报私有轮数/条次/字数或 id，只说明可见范围里没有可核对记录',
    /可见范围/.test(bodyA) && /省略不等于没发生/.test(bodyA) && !/2 轮|2 条次|100 字|真被读到|p646hid1/.test(bodyA), bodyA)

  const mixed = makeWs('p646-mixed', [
    hitLine(0, 'p646hid1:100:full:0:fact'),
    hitLine(1, 'p646vis1:200:full:0:fact'),
    hitLine(2, 'p646hid2:77:full'),
    hitLine(3, 'p646hid3:99:full:-1'),
    hitLine(4, 'p646vis2:66:full'),
    hitLine(5, 'p646vis3:55:full:-1'),
  ])
  const countsB = new Map([['p646vis1', 1]])
  const scopedB = LV.readLeveragePanel({ workspace: mixed, dir, config: {}, hidden: H, counts: countsB })
  ok('P646b 混合日志只算 3 个可见轮；可见条的已读、老格式 1 条、缺基线 1 条，均不含私有条',
    scopedB.body.includes('最近 3 轮里 1 条次共 200 字，之后真被读到 1 次') &&
      scopedB.body.includes('另有 1 条次是老格式（没有 rc0 基线，1 轮）') &&
      scopedB.body.includes('另有 1 条次注入时读不到库（rc0=-1）') &&
      !/6 轮|2 条次是老格式|2 条次注入时读不到库|p646hid|p646vis2|p646vis3/.test(scopedB.body) && /仅可见/.test(scopedB.scope),
    scopedB.body + '\n' + scopedB.scope)

  const crowded = makeWs('p646-crowded', [
    hitLine(0, 'p646vis1:100:full:0:fact'),
    hitLine(1, 'p646hid1:100:full:0:fact'),
    hitLine(2, 'p646hid1:100:full:0:fact'),
  ])
  const bodyC = LV.readLeveragePanel({ workspace: crowded, dir, config: { injectLeverageWindow: 2 }, hidden: H, counts: countsB }).body
  ok('P646c 窗口只数可见轮：后来的两条私有记录不把较早的可见增益挤出末 2 轮',
    bodyC.includes('最近 1 轮里 1 条次共 100 字，之后真被读到 1 次') && !/2 轮|2 条次|p646hid/.test(bodyC), bodyC)

  const plain = LV.readLeveragePanel({ workspace: mixed, dir, config: {}, hidden: null, counts: countsB }).body
  const empty = LV.readLeveragePanel({ workspace: mixed, dir, config: {}, hidden: new Set(), counts: countsB }).body
  ok('P646d 正对照：没有隐藏范围与空隐藏集仍按全量旧口径，6 轮、2 条老格式、2 条缺基线',
    plain === empty && plain.includes('最近 6 轮里 1 条次共 200 字') && plain.includes('另有 2 条次是老格式（没有 rc0 基线，2 轮）') && plain.includes('另有 2 条次注入时读不到库（rc0=-1）'), plain)

  const bodyE = LV.readLeveragePanel({ workspace: onlyHidden, dir, config: {}, hidden: new Set(['p646hid1']), counts: new Map([['p646hid1', 2]]) }).body
  ok('P646e 隐藏账只给短 id 也先过滤，不泄漏私有轮数或字数', /可见范围/.test(bodyE) && !/2 轮|2 条次|100 字|真被读到|p646hid1/.test(bodyE), bodyE)

  const legacyHidden = makeWs('p646-hidden-legacy', [hitLine(0, 'p646hid2:77:full'), hitLine(1, 'p646hid3:99:full:-1')])
  const bodyF = LV.readLeveragePanel({ workspace: legacyHidden, dir, config: {}, hidden: H, counts: countsB }).body
  ok('P646f 只有隐藏的老格式或缺基线记录时，不借旧格式诊断泄露其存在、轮数或读数', /可见范围/.test(bodyF) && !/三段式|rc0 = -1|2 轮|1 轮|77|99|p646hid/.test(bodyF), bodyF)
}

// ── P706：读失败与没日志分离，部分可读保留真账并示警 ──────────────────────
{
  const p706Counts = new Map([['p706vis1', 3]])
  const wsBad = join(tmpRoot, 'p706-bad')
  mkdirSync(join(wsBad, dir, 'dream-debug.log'), { recursive: true })
  const bodyA = LV.readLeveragePanel({ workspace: wsBad, dir, config: {}, counts: p706Counts }).body
  ok('P706a 当前日志读不出来：明说读不出来，不报还没有注入账或算不出换回了什么',
    bodyA.includes('读不出来') && bodyA.includes('dream-debug.log：') && bodyA.includes('不编「换回了什么」') && !bodyA.includes('还没有注入账') && !bodyA.includes('算不出「换回了什么」'), bodyA)

  const wsOldBad = join(tmpRoot, 'p706-old-bad')
  mkdirSync(join(wsOldBad, dir, 'dream-debug.log.old'), { recursive: true })
  const bodyB = LV.readLeveragePanel({ workspace: wsOldBad, dir, config: {}, counts: p706Counts }).body
  ok('P706b 仅旧一代读不出来：明确点名 .old，不当成没有日志',
    bodyB.includes('读不出来') && bodyB.includes('dream-debug.log.old：') && !bodyB.includes('还没有注入账'), bodyB)

  const wsPartial = makeWs('p706-partial', [hitLine(0, 'p706vis1:180:full:1:fact')])
  mkdirSync(join(wsPartial, dir, 'dream-debug.log.old'), { recursive: true })
  const bodyC = LV.readLeveragePanel({ workspace: wsPartial, dir, config: {}, counts: p706Counts }).body
  ok('P706c 旧代读不出来、当前可读：保留真实 1 轮/180 字/2 次读，并提醒另有 1 份读不出来',
    bodyC.includes('最近 1 轮里 1 条次共 180 字，之后真被读到 2 次') && bodyC.includes('另有 1 份日志读不出来') && bodyC.includes('dream-debug.log.old：') && bodyC.includes('不把省略读成没有'), bodyC)

  const wsBoth = makeWs('p706-both', [hitLine(1, 'p706vis1:180:full:1:fact')])
  writeFileSync(join(wsBoth, dir, 'dream-debug.log.old'), hitLine(0, 'p706vis1:120:full:0:fact') + '\n', 'utf8')
  const bodyD = LV.readLeveragePanel({ workspace: wsBoth, dir, config: {}, counts: p706Counts }).body
  ok('P706d 正对照：两代都可读仍合并算成 2 轮/2 条次/300 字/3 次读，无读取告警',
    bodyD.includes('最近 2 轮里 2 条次共 300 字，之后真被读到 3 次') && !bodyD.includes('读不出来'), bodyD)

  const wsOldOnlyGood = makeWs('p706-legacy-partial', [hitLine(0, 'p706vis1:100:full')])
  mkdirSync(join(wsOldOnlyGood, dir, 'dream-debug.log.old'), { recursive: true })
  const bodyE = LV.readLeveragePanel({ workspace: wsOldOnlyGood, dir, config: {}, counts: p706Counts }).body
  ok('P706e 部分可读但只有老格式：仍说明缺基线，同时保留读失败提醒',
    bodyE.includes('三段式') && bodyE.includes('另有 1 份日志读不出来') && bodyE.includes('dream-debug.log.old：'), bodyE)
}

// ── P713：增益账读现库只借一个只读句柄，读完就还；Windows 上不占住库文件 ──
{
  const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
  const ws713 = makeWs('p713', [hitLine(0, 'p713aaaa:100:full:0:fact')])
  const db713 = Meow.getDb(ws713, dir)
  const id713 = 'p713aaaa-' + '7'.repeat(32)
  db713.insert({ id: id713, level: 'fact', title: 'P713 只读句柄', content: 'P713 增益读数正确也要归还只读句柄。', project: 'p713', keywords: ['p713'], importance: 2, status: 'active', created_at: Date.parse('2026-12-20T07:00:00.000Z') })
  db713.p('UPDATE fact SET read_count = 2 WHERE id = ?').run(id713)
  Meow.closeAllDbs?.()
  const dbPath713 = join(ws713, dir, 'memory.db')
  const body713 = LV.readLeveragePanel({ workspace: ws713, dir, config: {} }).body
  ok('P713a 正对照：真实库读到 2 次阅读，增益数值不变', body713.includes('最近 1 轮里 1 条次共 100 字，之后真被读到 2 次'), body713.split('\n')[0])
  let moved713 = true
  let err713 = ''
  try {
    renameSync(dbPath713, dbPath713 + '.handoff')
  } catch (err) {
    moved713 = false
    err713 = String(err?.code || err?.message || err)
  }
  ok('P713b 成功读数后只读句柄已归还：临时真实库可以改名，不被 EBUSY 占住', moved713, err713)

  const ws713bad = join(tmpRoot, 'p713-query-fails')
  mkdirSync(join(ws713bad, dir), { recursive: true })
  writeFileSync(join(ws713bad, dir, 'dream-debug.log'), hitLine(0, 'p713bbbb:100:full:0:fact') + '\n', 'utf8')
  const malformed = new DatabaseSync(join(ws713bad, dir, 'memory.db'))
  malformed.exec('CREATE TABLE fact (id TEXT PRIMARY KEY)')
  malformed.close()
  const badPath713 = join(ws713bad, dir, 'memory.db')
  let bodyBad713 = ''
  let badThrew713 = false
  try {
    bodyBad713 = LV.readLeveragePanel({ workspace: ws713bad, dir, config: {} }).body
  } catch (err) {
    badThrew713 = true
    bodyBad713 = String(err?.message || err)
  }
  ok('P713c 正对照：缺 read_count 列时仍如实报查不到，不编阅读数也不把面板打崩', !badThrew713 && bodyBad713.includes('都查不到') && !bodyBad713.includes('真被读到'), bodyBad713)
  let movedBad713 = true
  let errBad713 = ''
  try {
    renameSync(badPath713, badPath713 + '.handoff')
  } catch (err) {
    movedBad713 = false
    errBad713 = String(err?.code || err?.message || err)
  }
  ok('P713d 查询报错分支也归还句柄：库结构不全会失败，临时库仍可改名', movedBad713, errBad713)
  Meow.closeAllDbs?.()
}

console.log('')
console.log(`ALL PASS：${pass}/${pass + fail}`)
if (fail > 0) {
  console.log(bad.join('\n'))
  process.exitCode = 1
}
