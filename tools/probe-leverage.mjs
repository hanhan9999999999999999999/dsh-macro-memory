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
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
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

console.log('')
console.log(`ALL PASS：${pass}/${pass + fail}`)
if (fail > 0) {
  console.log(bad.join('\n'))
  process.exitCode = 1
}
