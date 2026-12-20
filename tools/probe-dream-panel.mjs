import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as Meow from '../vendor/meow-memory/lib/index.js'
import { hiddenToken, readDreamPanel } from '../lib/macro/dreamledger.js'

let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${name}${detail === '' ? '' : ` · ${detail}`}`) }
  else { fail += 1; console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`) }
}

const ws = mkdtempSync(join(tmpdir(), 'probe-dream-panel-'))
const db = Meow.getDb(ws, '.dsh-meow')
for (const [runAt, summary] of [[1_790_000_000_000, '第一轮整理'], [1_790_000_100_000, '第二轮整理'], [1_790_000_200_000, '第三轮整理']]) {
  db.db.prepare("INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, '')").run(runAt, summary, JSON.stringify({ plan: { projects: ['p1'] } }))
}
db.db.prepare("INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, '')").run(
  1_790_000_300_000,
  '第四轮整理（覆盖账）',
  JSON.stringify({ plan: { rows: 20, rounds: 3, groups: 5, dup: 2, cover: 1, conflicts: 0, projects: ['p1'] }, stamped: 4 }),
)
db.db.prepare("INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, '')").run(
  1_790_000_400_000,
  '第五轮整理（无变化）',
  JSON.stringify({ plan: { rows: 0, rounds: 0, groups: 0, dup: 0, cover: 0, conflicts: 0 }, stamped: 0 }),
)

const panel = (opts = {}) => readDreamPanel({ workspace: ws, dir: '.dsh-meow', ...opts })
const scopeOf = (opts) => String(panel(opts).scope || '')

const big = scopeOf({ limit: 200 })
ok('D1 limit 超过 50 要说清被夹到 50', big.includes('一次最多列 50 条') && big.includes('这次按 50 条列'), JSON.stringify(big.slice(0, 80)))
ok('D1b 「你要的是」写用户给的那个数，不写夹完的数', big.includes('你要的是 200 条') && !big.includes('你要的是 50 条'), JSON.stringify(big.slice(0, 120)))

const word = scopeOf({ limit: 'abc' })
ok('D2 limit 不是数字要说清按默认 5 条', word.includes('不是数字') && word.includes('按默认 5 条'), JSON.stringify(word.slice(0, 80)))

const neg = scopeOf({ limit: -3 })
ok('D3 limit 负数要说清没有「从后往前数」', neg.includes('是负数') && neg.includes('从后往前数'), JSON.stringify(neg.slice(0, 80)))

const frac = scopeOf({ limit: 2.9 })
ok('D4 limit 小数要说清按 2 条算', frac.includes('条数只能是整数') && frac.includes('按 2 条算'), JSON.stringify(frac.slice(0, 80)))

const pWord = scopeOf({ page: 'x' })
ok('D5 page 不是数字要说清按第 1 页', pWord.includes('page 给的是') && pWord.includes('第 1 页'), JSON.stringify(pWord.slice(0, 80)))

const pZero = scopeOf({ page: 0 })
ok('D6 page=0 要说清页码从 1 起', pZero.includes('页码从 1 起') && pZero.includes('第 1 页'), JSON.stringify(pZero.slice(0, 80)))

const clean = scopeOf({ limit: 2, page: 1 })
ok('D7 合法 limit / page 不许多话', !clean.includes('最多列 50 条') && !clean.includes('不是数字') && !clean.includes('是负数') && !clean.includes('只能是整数') && clean.includes('列最近 2 次整理记录'), JSON.stringify(clean.slice(0, 100)))

// [local-patch 2026-12-15 P270] limit=0 曾被打回默认 5 条，抬头说「一条都不列」却仍列出账目。
const zeroPanel = panel({ limit: 0 })
const zeroBody = String(zeroPanel.body ?? '')
const zeroScope = String(zeroPanel.scope ?? '')
ok(
  'D8a limit=0 真的一条账都不列，总量仍照报',
  zeroBody.includes('账本里一共 5 条整理记录') &&
    zeroBody.includes('按 limit=0 这次一条账都不列') &&
    !/^#\d/m.test(zeroBody),
  zeroBody.split('\n').slice(0, 3).join(' / '),
)
ok(
  'D8b limit=0 的 scope 说明不列口径，正对照 limit=1 仍列出 #1',
  zeroScope.includes('limit 给的是 0') && zeroScope.includes('账本共 5 条') && /^#1/m.test(String(panel({ limit: 1 }).body ?? '')),
  zeroScope,
)

// [local-patch 2026-12-15 P271] 纯空白 limit 曾接到 limitOf 的 Number("   ")=0，被当成「你要一条都不列」。
const blankPanel = panel({ limit: '   ' })
const blankBody = String(blankPanel.body ?? '')
const blankScope = String(blankPanel.scope ?? '')
ok(
  'D9 纯空白 limit 按没给处理，走默认 5 条并照常列账',
  blankBody.includes('#1') && blankBody.includes('#5') && !blankScope.includes('limit 给的是 0') &&
    blankScope.includes('账本里一共 5 次整理记录'),
  blankScope.slice(0, 120),
)

// [local-patch 2026-12-13 P163 · issue #3 F7] 覆盖账：程序收集与封存分开念，
// 模型自称写了几条不许冒充成写入数；全零要说「无变化跳过」而不是让读者自己数 0。
const cover = String(panel({ id: '#2' }).body ?? '')
ok('F7a 覆盖账给出程序收集条数与轮次', cover.includes('程序收集 20 条') && cover.includes('3 轮 / 5 组'), cover.split('\n').find((l) => l.startsWith('整理覆盖')) ?? cover.slice(0, 100))
ok('F7b 重复候选分逐字 / 详写两档', cover.includes('重复候选 3 对（逐字 2 / 详写 1）'), cover.split('\n').find((l) => l.includes('重复候选')) ?? '')
ok('F7c 封存条数照实念（不再只写成「落库 是」）', cover.includes('封存 4 条'), cover.split('\n')[0])
ok('F7d 明说账本没有「模型自称写了几条」这一格', cover.includes('模型自称写了几条') && cover.includes('别把收集条数当成写入条数'), '')
const zero = String(panel({ id: '#1' }).body ?? '')
ok('F7e 全零的一轮明说「无变化跳过」', zero.includes('无变化跳过') && zero.includes('程序收集 0 条'), zero.split('\n').find((l) => l.startsWith('整理覆盖')) ?? '')

const ws362 = mkdtempSync(join(tmpdir(), 'probe-dream-panel-p362-'))
const db362 = Meow.getDb(ws362, '.dsh-meow')
const row362 = (id, content) => ({
  id, level: 'fact', content, keywords: ['p362', '唯一短id'], status: 'active',
  updated_at: 1600000000000, created_at: 1600000000000, importance: 2, project: null, title: null,
})
db362.insert(row362('0mp362aa-11111111111111111111111111', 'P362 甲条目正文。'))
db362.insert(row362('0mp362aa-22222222222222222222222222', 'P362 乙条目正文。'))
const plan362 = (list) => ({
  rounds: 1, groups: 1, rows: 2, dup: 0, cover: 0, missing: 0, projects: 0,
  conflicts: list.length, conflictPairs: list,
})
db362.logDream('window dream done: sess-p362-prev stamped=true', {
  stamped: true, groups: 1,
  plan: plan362([{
    kind: 'conflict', a: '0mp362aa-1', b: '0mp362aa-2', levelA: 'fact', levelB: 'fact',
    shared: ['p362'], sharedTotal: 1, onlyA: ['0.1'], onlyB: ['0.2'], onlyACount: 1, onlyBCount: 1,
    newer: 'a', newerAt: 1600000000000,
  }]),
}, 'P362 上一轮')
db362.logDream('window dream done: sess-p362-now stamped=true', { stamped: true, groups: 1, plan: plan362([]) }, 'P362 这一轮')
const p362Body = String(readDreamPanel({ workspace: ws362, dir: '.dsh-meow', id: '#1' }).body ?? '')
ok(
  'P362 账里唯一短 id 超过 8 位时，上一轮条目还在且没动过应说「没动过」而不是「查不到了」',
  p362Body.includes('上一轮（第 2 轮）报了 1 对，这一轮不再报的有 1 对：') &&
    p362Body.includes('0mp362aa-1 没动过') && p362Body.includes('0mp362aa-2 没动过') &&
    p362Body.includes('两条都还在、也都没动过') && !p362Body.includes('查不到了'),
  p362Body.split('\n').filter((l) => l.includes('上一轮') || l.includes('⇄') || l.includes('两条都还在')).join(' | '),
)

const full619 = '0mp619aa-11112222333344445555666677778888'
const other619 = '0mp619aa-99998888777766665555444433332222'
const short619 = full619.slice(0, 8)
ok('P619a 完整隐藏 id 能挡住梦境对子账里的短 id', hiddenToken(new Set([full619]), short619))
ok('P619b 短隐藏 id 仍能挡住完整 id', hiddenToken(new Set([short619]), full619))
ok('P619c 同前缀的另一条完整 id 不误判为隐藏', !hiddenToken(new Set([full619]), other619))
ok('P619d 完整 id 对自身保持隐藏', hiddenToken(new Set([full619]), full619))

// [local-patch 2026-12-20 P645] 空区间也要按可见范围报覆盖，实时整理不能绕过隐藏集。
const ws645 = mkdtempSync(join(tmpdir(), 'probe-dream-panel-p645-'))
const db645 = Meow.getDb(ws645, '.dsh-meow')
const hidden645 = '0mp645aa-11112222333344445555666677778888'
const visibleAt645 = new Date(2030, 0, 2, 10, 0, 0, 0).getTime()
const hiddenAt645 = new Date(2031, 11, 25, 9, 30, 0, 0).getTime()
const insert645 = db645.db.prepare('INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)')
insert645.run(visibleAt645, 'window dream done: sess-visible645 stamped=true', JSON.stringify({ plan: { projects: ['公开项目'] } }), '')
insert645.run(hiddenAt645, `window dream done: sess-hidden645 ${hidden645}`, JSON.stringify({ plan: { projects: ['私密项目'] } }), '')
const hiddenSet645 = new Set([hidden645])
const range645 = { since: '2031-12-25', until: '2031-12-25' }
const open645 = String(readDreamPanel({ workspace: ws645, dir: '.dsh-meow', ...range645 }).body ?? '')
ok('P645a 无隐藏集的同库正对照仍列出该日整理记录', open645.includes('12-25 09:30') && open645.includes('#1') && !open645.includes('2031-12-25 这段时间里没有'), open645.split('\n')[0])
const scoped645 = String(readDreamPanel({ workspace: ws645, dir: '.dsh-meow', ...range645, hidden: hiddenSet645 }).body ?? '')
ok('P645b 隐藏掉唯一命中后，覆盖范围不得带出私密记录的日期', scoped645.includes('账本覆盖 01-02 10:00 → 01-02 10:00') && !scoped645.includes('12-25 09:30'), scoped645.split('\n')[0])
const ws646 = mkdtempSync(join(tmpdir(), 'probe-dream-panel-p646-'))
const db646 = Meow.getDb(ws646, '.dsh-meow')
db646.db.prepare('INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)').run(hiddenAt645, `window dream done: sess-only-hidden ${hidden645}`, JSON.stringify({ plan: { projects: ['私密项目'] } }), '')
const onlyHidden645 = String(readDreamPanel({ workspace: ws646, dir: '.dsh-meow', ...range645, hidden: hiddenSet645 }).body ?? '')
ok('P645c 可见范围一条都没有时不许拿隐藏记录报覆盖范围', !onlyHidden645.includes('12-25 09:30') && onlyHidden645.includes('可见范围里还没有任何一条'), onlyHidden645.split('\n')[0])
db646.claimDream('sess645-foreign-live', 'probe-p645-owner', Date.now(), 30 * 60 * 1000)
db646.setDreamMeta('dreamdigest:sess645-foreign-live', JSON.stringify({ rounds: 7, rows: 42, dup: 3, cover: 2, missing: 0 }))
const liveOpen645 = String(readDreamPanel({ workspace: ws646, dir: '.dsh-meow', limit: 1 }).body ?? '')
ok('P645d 无隐藏集时实时进度正对照仍显示', liveOpen645.includes('整理进行中：7 轮 / 42 条'), liveOpen645.split('\n')[0])
const liveScoped645 = String(readDreamPanel({ workspace: ws646, dir: '.dsh-meow', limit: 1, hidden: hiddenSet645 }).body ?? '')
ok('P645e 有隐藏范围时面板不得透出其他会话正在整理的规模', !liveScoped645.includes('整理进行中') && !liveScoped645.includes('7 轮 / 42 条'), liveScoped645.split('\n')[0])

// [local-patch 2026-12-20 P704] 本地日末不是固定 24 小时后：拨快一天 23 小时，回拨一天 25 小时。
{
  const savedTZ = process.env.TZ
  const ws704 = mkdtempSync(join(tmpdir(), 'probe-dream-panel-p704-'))
  try {
    process.env.TZ = 'America/New_York'
    const db704 = Meow.getDb(ws704, '.dsh-meow')
    const ins704 = db704.db.prepare('INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)')
    const add704 = (at, label) => ins704.run(at, `window dream done: p704-${label}`, JSON.stringify({ stamped: true, plan: {} }), '')
    const spring2026 = new Date(2026, 2, 8, 23, 30).getTime()
    const afterSpring2026 = new Date(2026, 2, 9, 0, 30).getTime()
    const fall2026 = new Date(2026, 10, 1, 23, 30).getTime()
    add704(spring2026, 'spring-inside')
    add704(afterSpring2026, 'spring-outside')
    add704(fall2026, 'fall-inside')
    const springPanel = readDreamPanel({ workspace: ws704, dir: '.dsh-meow', since: '2026-03-08', until: '2026-03-08' })
    ok(
      'P704a 春季拨快日按本地整天筛，只含当天 23:30，不含次日 00:30',
      springPanel.scope.includes('筛：1 条（全账本 3 条）') && springPanel.body.includes('03-08 23:30') && !springPanel.body.includes('03-09 00:30'),
      `${springPanel.scope.split('；')[0]} | ${springPanel.body.split('\n')[0]}`,
    )
    const fallPanel = readDreamPanel({ workspace: ws704, dir: '.dsh-meow', since: '2026-11-01', until: '2026-11-01' })
    ok(
      'P704b 秋季回拨日的 23:30 仍属于当天，不误报这段时间没有记录',
      fallPanel.scope.includes('筛：1 条（全账本 3 条）') && fallPanel.body.includes('11-01 23:30') && !fallPanel.body.includes('这段时间里没有'),
      `${fallPanel.scope.split('；')[0]} | ${fallPanel.body.split('\n')[0]}`,
    )
  } finally {
    if (savedTZ === undefined) delete process.env.TZ
    else process.env.TZ = savedTZ
    Meow.closeAllDbs?.()
    rmSync(ws704, { recursive: true, force: true })
  }
}

console.log(fail === 0 ? 'ALL PASS' : `FAILURES: ${fail}`)
try { rmSync(ws, { recursive: true, force: true }) } catch {}
try { rmSync(ws362, { recursive: true, force: true }) } catch {}
try { rmSync(ws645, { recursive: true, force: true }) } catch {}
try { rmSync(ws646, { recursive: true, force: true }) } catch {}
process.exit(fail === 0 ? 0 : 1)
