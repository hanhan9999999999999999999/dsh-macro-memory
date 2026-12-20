/**
 * 探针：注入额度账（0.6.70）。
 *
 * 问的是同一件事的三个面：
 *  1. 数对不对——`hit_count × 正文字数` 会不会算错、排的序对不对（次数多 ≠ 贵：一条 1,105 字
 *     被注入 5 次就是 5,525 字，比 185 字被注入 10 次的 1,850 字贵三倍）；
 *  2. 话对不对——每条后面那句出路是不是**能直接执行**的命令（带本条 id），归档 / 拆条 /
 *     降权三种各归各位；两个口子（注入了却没人读、单条超长）数得上；
 *  3. 手干净不干净——面板是纯读：`memory.db` 一个字节不动、`.dsh-meow` 里不多出文件。
 *     这一条最容易悄悄坏掉（顺手开个写句柄、顺手建个表），所以它单独一条断言。
 *
 * 也测三种「不装成 0」：没库（一行都没花过 ≠ 花的都是 0）、没工作区、库读不出来（指向
 * `action="snapshot"`，而不是甩个 SQLite 报错）；另测缺表的半张 schema 不让整份读数作废。
 */
import { mkdirSync, mkdtempSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const tmpRoot = mkdtempSync(join(tmpdir(), 'macro-probe-spend-'))
process.env.DSH_HOME = join(tmpRoot, 'home')

const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'spend.js')).href)
const { createAdmin } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'admin.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)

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

const wsOf = (ws) => ({ agent: { session: { header: { cwd: ws } } } })
const adminOf = () =>
  createAdmin({
    flow: { flushNow: async () => ({}) },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: { injectTurnMaxChars: 8000, injectMaxChars: 0, injectBodyMax: 240 },
    meowDir: () => '.dsh-meow',
  })

// ── 造库：贵而短的、长而少见的、没注入过的、已归档的、同额不同长的 ─────────
const ws = mkdtempSync(join(tmpRoot, 'ws-'))
const db = Meow.getDb(ws, '.dsh-meow')
db.insert({ level: 'fact', content: `贵的短条：${'字'.repeat(180)}`, project: '全局' }) // 185 字 × 10 次
db.insert({ level: 'fact', content: `长的条目：${'长'.repeat(1100)}`, project: '全局' }) // 1,105 字 × 5 次
db.insert({ level: 'lesson', content: `没人碰的新条：${'新'.repeat(100)}`, project: '全局' })
db.insert({ level: 'fact', content: `归档掉的：${'旧'.repeat(100)}`, project: '全局' })
db.insert({ level: 'fact', content: `也归档了：${'废'.repeat(100)}`, project: '全局' })
db.insert({ level: 'fact', content: `同额的短：${'短'.repeat(245)}`, project: '全局' }) // 250 字 × 4 次
db.insert({ level: 'fact', content: `同额的长：${'长'.repeat(495)}`, project: '全局' }) // 500 字 × 2 次
const h = db.db
h.exec(`UPDATE fact SET hit_count = 10, read_count = 0 WHERE content LIKE '贵的短条%'`)
h.exec(`UPDATE fact SET hit_count = 5, read_count = 2 WHERE content LIKE '长的条目%'`)
h.exec(`UPDATE fact SET hit_count = 4, read_count = 3 WHERE content LIKE '同额的短%'`)
h.exec(`UPDATE fact SET hit_count = 2, read_count = 3 WHERE content LIKE '同额的长%'`)
h.exec(`UPDATE fact SET status = 'archived' WHERE content LIKE '归档掉的%' OR content LIKE '也归档了%'`)

const dbPath = Meow.memoryDbPath(ws, '.dsh-meow')
const dirPath = join(ws, '.dsh-meow')
const before = { size: statSync(dbPath).size, mtime: statSync(dbPath).mtimeMs, files: readdirSync(dirPath).length }

const p = S.readSpendPanel({ workspace: ws, config: { injectTurnMaxChars: 8000, injectMaxChars: 0, injectBodyMax: 240 } })
const rank = p.body.slice(p.body.indexOf('最吃额度的'))
const line = (n) => rank.split('\n').find((x) => x.trim().startsWith(`${n}. `)) ?? ''

// ── K1–K2 接线：admin 认这个 action，抬头与口径都在 ───────────────────────
{
  const body = String(await adminOf().execute({ action: 'budget' }, wsOf(ws)) ?? '')
  ok(
    'K1 memory_admin(action="budget") 出正文：抬头「注入额度账」+ 库路径',
    body.includes('注入额度账') && body.includes('库：') && body.includes('估算累计注入'),
    body.split('\n')[0],
  )
  ok(
    'K2 抬头带口径（几条 / 列了几条）',
    /\d+ 条 · 列了 \d+ 条/.test(body),
    (body.match(/\d+ 条 · 列了 \d+ 条[^\n]*/) ?? [''])[0],
  )
}
// ── K3 顶部合计：归档单独计、不进榜 ───────────────────────────────────────
ok(
  'K3 合计 5 条（2 条归档只报数不计），估 5,525+1,850+1,000+1,000 = 9,375 字',
  p.body.includes('5 条 ·') && p.body.includes('估算累计注入 9,375 字（另有 2 条已归档，不进榜也不计）'),
  p.body.split('\n')[1].trim(),
)
// ── K4 两把尺子不混：估算是上界，实测指向 inject ──────────────────────────
ok(
  'K4 写明「估算 = 注入计数 × 本条字数，是上界」并把实测指给 memory_admin(action="inject")',
  p.body.includes('估算 = 注入计数 × 本条字数，是上界') && p.body.includes('memory_admin(action="inject")'),
)
// ── K5 配额行读 config（0 印「不限」，给数就印数） ────────────────────────
{
  const q = (cfg) => S.readSpendPanel({ workspace: ws, config: cfg }).body.split('\n').find((x) => x.startsWith('配额（面板读设置')) ?? ''
  ok(
    'K5 配额行读的是 config：默认全 0 → 全「不限」',
    q({}).includes('每轮 不限 · 单次命中 不限 · 每条基准 240 字'),
    q({}),
  )
  ok(
    'K6 设了就得原样念出来（不吃默认）',
    q({ injectTurnMaxChars: 12345, injectMaxChars: 678, injectBodyMax: 300 }).includes('每轮 12,345 字 · 单次命中 678 字 · 每条基准 300 字'),
    q({ injectTurnMaxChars: 12345, injectMaxChars: 678, injectBodyMax: 300 }),
  )
}
// ── K7 排序按估算，不按次数：5 次 × 1,105 字 压过 10 次 × 185 字 ─────────
ok(
  'K7 榜首是「5 次 × 1,105 字 = 5,525 字」，第 2 名才是「10 次 × 185 字 = 1,850 字」',
  line(1).includes('5,525 字（估） · fact · 1,105 字/条 × 5 次') && line(2).includes('1,850 字（估） · fact · 185 字/条 × 10 次'),
  `${line(1).trim()} | ${line(2).trim()}`,
)
// ── K8 每条带 id，且命令里的 id 就是本条 id ──────────────────────────────
{
  const block = rank.split('\n')
  const idLine = block.find((x) => x.trim().startsWith('id=') && x.includes('0m')) ?? ''
  const id = idLine.trim().replace(/^id=/, '')
  const exitLine = block[block.indexOf(idLine) + 1] ?? ''
  ok(
    'K8 每条给 id=…，下一行的命令里用的是同一个 id（复制就能跑）',
    id.length > 8 && exitLine.includes(`id="${id}"`) && /memory_(update|read)\(/.test(exitLine),
    `${id} → ${exitLine.trim().slice(0, 48)}`,
  )
}
// ── K9 三条出路各归各位 ──────────────────────────────────────────────────
{
  const byTitle = (word) => {
    const rows = p.body.split('\n')
    const i = rows.findIndex((x) => x.includes(word))
    return rows[i + 2] ?? ''
  }
  ok('K9 从没读过（≥3 次）→ 归档，给整条 memory_update 命令', byTitle('贵的短条').includes('从没读过：memory_update(id=') && byTitle('贵的短条').includes('status="archived"'), byTitle('贵的短条').trim().slice(0, 60))
  ok('K10 比基准长 4.6 倍 → 先 memory_read 看全文，再压短或拆条', byTitle('长的条目').includes('长 4.6 倍') && byTitle('长的条目').includes('memory_read(id='), byTitle('长的条目').trim().slice(0, 60))
  ok('K11 又读过又不超长 → 降权（importance=1），不劝归档', byTitle('同额的短').includes('嫌贵就降权') && !byTitle('同额的短').includes('status="archived"'), byTitle('同额的短').trim().slice(0, 60))
}
// ── K12 已归档的一个字都不进统计 ────────────────────────────────────────
ok(
  'K12 归档条目不进榜、不进「没读过」名单（正文里「归档掉的 / 也归档了」一句都不出现）',
  !p.body.includes('归档掉的') && !p.body.includes('也归档了') && p.body.includes('另有 2 条已归档'),
)
// ── K12b 按层合计必须等于正文合计（归档既不进榜也不进层账） ────────────────
{
  const raw = S.readSpend(db.db)
  const sumCount = raw.byLevel.reduce((a, b) => a + b.count, 0)
  const sumChars = raw.byLevel.reduce((a, b) => a + b.chars, 0)
  const rowChars = raw.rows.reduce((a, r) => a + r.chars, 0)
  ok(
    'K12b 按层「几条 / 多少字」与正文合计同口径：归档的 2 条两面都不算',
    sumCount === raw.rows.length && sumChars === rowChars && raw.archived === 2,
    `层 ${sumCount} 条/${sumChars} 字 vs 正文 ${raw.rows.length} 条/${rowChars} 字，归档 ${raw.archived}`,
  )
}
// ── K13 两个口子的数与占比自洽 ──────────────────────────────────────────
{
  const waste = /注入了却没人读：(\d+) 条，估 ([\d,]+) 字（占 (\d+)%）/.exec(p.body)
  const okWaste = waste !== null && waste[1] === '1' && waste[2] === '1,850' && waste[3] === '20'
  ok('K13 口子一：1 条 / 1,850 字 / 占 9,375 的 20%，并指给 hygiene kind="unused"', okWaste && p.body.includes('hygiene", kind="unused"'), waste === null ? '没匹配到' : waste[0])
  ok('K14 口子二：超长的 2 条（1,105 与 500 都 > 480），最长 1,105 字', p.body.includes('单条超长（> 480 字）：2 条，最长 1,105 字'), (p.body.match(/单条超长（[^\n]*/) ?? [''])[0])
}
// ── K15 纯读：库与目录都没被动过 ────────────────────────────────────────
{
  const after = { size: statSync(dbPath).size, mtime: statSync(dbPath).mtimeMs, files: readdirSync(dirPath).length }
  ok(
    'K15 纯读：memory.db 字节与 mtime 都不变、.dsh-meow 里文件数不变（没建表没写 WAL）',
    after.size === before.size && after.mtime === before.mtime && after.files === before.files,
    `${before.size} B / ${before.files} 个文件`,
  )
}
// ── K16 limit：生效、提示后面还有、超上限夹住 ────────────────────────────
{
  const one = S.readSpendPanel({ workspace: ws, limit: 1 })
  ok('K16 limit=1 只列一条并说「后面还有 3 条」', one.body.includes('最吃额度的 1 条：') && one.body.includes('…后面还有 3 条（加大 limit 看全）'))
  const many = S.readSpendPanel({ workspace: ws, limit: 999 })
  ok('K17 limit 超上限夹到 50，一条不落也不炸', many.body.includes('最吃额度的 4 条（全库只有 4 条注入过）'))
  // [local-patch 2026-12-15 P270] limit=0 曾被抬成 1 条，仍把榜单端出来。
  const zero = S.readSpendPanel({ workspace: ws, limit: 0 })
  ok(
    'K17b limit=0 时榜单一条都不列，统计照算',
    zero.body.includes('按 limit=0 这次榜单一条都不列（全库有 4 条注入过）') &&
      zero.body.includes('注入过 4 条') &&
      zero.body.includes('两个口子：') &&
      !zero.body.includes('最吃额度的') &&
      !zero.body.includes('同额的长') &&
      zero.scope.includes('列了 0 条'),
    zero.body.split('\n').slice(0, 2).join(' / '),
  )
  const zOne = S.readSpendPanel({ workspace: ws, limit: 1 })
  ok(
    'K17c 正对照：limit=1 仍列 1 条并说后面还有 3 条',
    zOne.body.includes('最吃额度的 1 条：') && zOne.body.includes('…后面还有 3 条（加大 limit 看全）') && zOne.scope.includes('列了 1 条'),
    zOne.scope,
  )
}
// ── K18 同额按字数降序（估算相同再比正文长度） ──────────────────────────
{
  const body = S.readSpendPanel({ workspace: ws, limit: 50 }).body
  const iLong = body.indexOf('同额的长')
  const iShort = body.indexOf('同额的短')
  ok('K18 同额（1,000 字）时正文长的排前面：500 字 × 2 在 250 字 × 4 之前', iLong > 0 && iShort > 0 && iLong < iShort)
}
// ── K19 一条都没注入过 ──────────────────────────────────────────────────
{
  const fresh = mkdtempSync(join(tmpRoot, 'fresh-'))
  Meow.getDb(fresh, '.dsh-meow').insert({ level: 'fact', content: '还没被注入过的一条', project: '全局' })
  const r = S.readSpendPanel({ workspace: fresh })
  ok('K19 全 0 → 明说「还没有条目被注入过」，不出空榜单', r.body.includes('还没有条目被注入过') && !r.body.includes('最吃额度的') && r.body.includes('1 条 ·'))
}
// ── K20 没库：一行都没花过 ≠ 花的都是 0 ─────────────────────────────────
{
  const empty = mkdtempSync(join(tmpRoot, 'empty-'))
  const r = S.readSpendPanel({ workspace: empty })
  ok('K20 没库 → 说「还没有记忆库 / 一行额度都还没花过」，scope 为空', r.body.includes('还没有记忆库') && r.body.includes('一行额度都还没花过') && r.scope === '')
}
// ── K21 没工作区 ────────────────────────────────────────────────────────
ok('K21 拿不到工作区 → 独立文案，不装成「没花过」', S.readSpendPanel({ workspace: '' }).body.includes('拿不到工作区'))
// ── K22 库坏了：照实说 + 指向 snapshot，而且不去动它 ────────────────────
{
  const broken = mkdtempSync(join(tmpRoot, 'broken-'))
  mkdirSync(join(broken, '.dsh-meow'), { recursive: true })
  const f = join(broken, '.dsh-meow', 'memory.db')
  writeFileSync(f, Buffer.alloc(4096, 0x41))
  const r = S.readSpendPanel({ workspace: broken })
  ok('K22 坏库 → 「读不出来」并指向 memory_admin(action="snapshot")', r.body.includes('但读不出来') && r.body.includes('action="snapshot"'), r.body.split('\n')[1].slice(0, 40))
  ok('K23 坏库时「纯读」也兑现：文件字节没变（没被顺手打开写一遍）', statSync(f).size === 4096)
}
// ── K24 半张 schema：缺一层不让整份读数作废 ──────────────────────────────
{
  const part = mkdtempSync(join(tmpRoot, 'partial-'))
  const d = Meow.getDb(part, '.dsh-meow')
  d.insert({ level: 'fact', content: '只在这一层有东西'.repeat(3), project: '全局' })
  d.db.exec(`UPDATE fact SET hit_count = 2`)
  d.db.exec('DROP TABLE lesson')
  const spend = S.readSpend(Meow.getDb(part, '.dsh-meow').db)
  const r = S.readSpendPanel({ workspace: part })
  ok(
    'K24 缺 lesson 表 → missing 点名、榜单照出、面板写明「这 1 层没有表」',
    spend.missing.includes('lesson') && spend.rows.length === 1 && r.body.includes('最吃额度的 1 条') && r.body.includes('这 1 层没有表'),
    `missing=${spend.missing.join(',')}`,
  )
}

// ── K25–K27 可见范围：别处 private 的条目不进这本账 ──────────────────────
{
  // [local-patch 2026-12-14 P196] 额度账原来只按工作区读全库：标题、id、注入次数都会印出来
  const row = db.p("SELECT id FROM fact WHERE content LIKE '贵的短条%'").get()
  const one = S.readSpendPanel({ workspace: ws, hidden: new Set([row.id]) })
  ok(
    'K25 hidden 里的条目连标题带数字都不进榜、不进合计（5 条 9,375 → 4 条 7,525）',
    !one.body.includes('贵的短条') && !one.body.includes('1,850 字（估）') && one.body.includes('4 条 ·') && one.body.includes('7,525 字'),
    one.body.split('\n')[1]?.trim(),
  )
  const viaAdmin = String(await adminOf().execute({ action: 'budget' }, { ...wsOf(ws), visibility: { hidden: new Set([row.id]) } }) ?? '')
  ok(
    'K26 memory_admin(action="budget") 按 exec.visibility.hidden 过滤，不是只在直调时生效',
    !viaAdmin.includes('贵的短条') && viaAdmin.includes('4 条 ·'),
    viaAdmin.split('\n')[1]?.trim(),
  )
  // [local-patch 2026-12-20 P790] id 前 8 位是约 36ms 的时间桶；等 20ms 仍可能同桶，等过整桶再单造一行。
  await new Promise((r) => setTimeout(r, 48))
  db.insert({ level: 'fact', content: '短 id 用例：单独一行', project: '全局' })
  const freshId = db.p("SELECT id FROM fact WHERE content = '短 id 用例：单独一行'").get().id
  const short = S.readSpendPanel({ workspace: ws, hidden: new Set([freshId.slice(0, 8)]) })
  ok('K27 隐藏账里存 8 位短 id 也挡得住（回执印的就是短 id），且不误伤别人', !short.body.includes('短 id 用例') && short.body.includes('贵的短条') && short.body.includes('5 条 ·'), `${freshId.slice(0, 8)} | ${short.body.split('\n')[1]?.trim()}`)
}

// ── P639 日志实测也要按执行者的可见范围结账，不能从旁边的聚合数旁路 ─────────────
{
  const scopedWs = mkdtempSync(join(tmpRoot, 'scoped-'))
  const scopedDb = Meow.getDb(scopedWs, '.dsh-meow')
  scopedDb.insert({ level: 'fact', content: 'P639 别人的私密：保险柜第二层密码。', project: 'p639', scope: 'private' })
  scopedDb.insert({ level: 'fact', content: 'P639 公开乙：周五交稿。', project: 'p639' })
  scopedDb.insert({ level: 'fact', content: 'P639 公开丙：周一评审。', project: 'p639' })
  scopedDb.p("UPDATE fact SET hit_count = 2 WHERE content LIKE 'P639 公开乙%'").run()
  const privateId = String(scopedDb.p("SELECT id FROM fact WHERE content LIKE 'P639 别人的私密%'").get().id)
  const privateTag = privateId.slice(0, 8)
  const publicTag = 'p639pubb'
  const thirdTag = 'p639pubc'
  const logPath = join(scopedWs, '.dsh-meow', 'dream-debug.log')
  const hitLine = (sid, len, picks) =>
    `[2026-12-20T02:00:00.000Z] hit-chain pid=1 sid=${sid} textLen=${len} hit=yes floor=0 qfloor=0 gated=0 body=240 bodyCut=0 sim=1 repeated=0 margin=0 released=0 reinject=0 picks=${picks} drops=- spent=${len}/∞\n`
  writeFileSync(
    logPath,
    hitLine('p639-private', 100, `${privateTag}:77:full:0`) +
      hitLine('p639-mixed', 180, `${privateTag}:77:full:0,${publicTag}:50:full:0`) +
      hitLine('p639-public', 130, `${publicTag}:50:full:0,${thirdTag}:60:full:0`) +
      hitLine('p639-legacy', 70, '-'),
  )
  const cfg = { injectTurnMaxChars: 8000, injectMaxChars: 0, injectBodyMax: 240 }
  const all = S.readSpendPanel({ workspace: scopedWs, config: cfg })
  ok(
    'P639a 不给隐藏范围时保留原实测口径：四轮（含一行无按条记录）共 480 字、五条次',
    all.body.includes('4 轮命中注入共 480 字 / 平均 120 字每轮') && all.body.includes('5 条次'),
    all.body.split('\n').find((x) => x.includes('日志实测：')),
  )
  const own = S.readSpendPanel({ workspace: scopedWs, config: cfg, hidden: new Set([privateId]) })
  ok(
    'P639b 隐藏别人的 private 后，日志实测只计可见：两轮共 160 字（50+110）、三条次，不把整行混合注入或旧行算进去',
    own.body.includes('2 轮命中注入共 160 字 / 平均 80 字每轮') && own.body.includes('3 条次') &&
      !own.body.includes('4 轮命中注入') && !own.body.split('\n').find((x) => x.includes('日志实测')).includes('480 字'),
    own.body.split('\n').find((x) => x.includes('日志实测')),
  )
  ok(
    'P639c 过滤后明说这是日志中可见条目的字数、缺归属的旧行不推算；私密标题和 id 都不出现，公开条目仍在榜单',
    own.body.includes('只计日志中可见的条目字数') && own.body.includes('缺按条记录') &&
      !own.body.includes('保险柜') && !own.body.includes(privateId) && own.body.includes('P639 公开乙'),
    own.body.split('\n').find((x) => x.includes('日志实测')),
  )
  const onlyPrivateWs = mkdtempSync(join(tmpRoot, 'private-only-'))
  const onlyDb = Meow.getDb(onlyPrivateWs, '.dsh-meow')
  onlyDb.insert({ level: 'fact', content: 'P639 唯一私密正文', project: 'p639', scope: 'private' })
  const onlyId = String(onlyDb.p("SELECT id FROM fact WHERE content LIKE 'P639 唯一私密正文%'").get().id)
  writeFileSync(join(onlyPrivateWs, '.dsh-meow', 'dream-debug.log'), hitLine('p639-only', 100, `${onlyId.slice(0, 8)}:77:full:0`))
  const onlyBody = S.readSpendPanel({ workspace: onlyPrivateWs, hidden: new Set([onlyId]) }).body
  const viaPrivate = String(await adminOf().execute({ action: 'budget' }, { ...wsOf(onlyPrivateWs), visibility: { hidden: new Set([onlyId]) } }) ?? '')
  ok(
    'P639d 只有别人私密的日志轮次时，面板不声称「还没有一轮注入成功」，也不报 1 轮或 100 字；admin 接线同样过滤',
    onlyBody.includes('你的可见范围内没有可计入的注入轮次') && !onlyBody.includes('还没有一轮注入成功') && !onlyBody.includes('1 轮命中注入') && !onlyBody.includes('100 字') &&
      viaPrivate.includes('你的可见范围内没有可计入的注入轮次') && !viaPrivate.includes('P639 唯一私密正文'),
    onlyBody.split('\n').find((x) => x.includes('日志实测：')),
  )
  const shortHidden = S.readSpendPanel({ workspace: scopedWs, config: cfg, hidden: new Set([privateTag]) })
  const emptyHidden = S.readSpendPanel({ workspace: scopedWs, config: cfg, hidden: new Set() })
  // [local-patch 2026-12-20 P790] 只对账「日志实测」行；估算区的「单条超长（> 480 字）」随可见条目出现，不是实测值。
  const shortMeasured = shortHidden.body.split('\n').find((x) => x.includes('日志实测')) ?? ''
  const emptyMeasured = emptyHidden.body.split('\n').find((x) => x.includes('日志实测')) ?? ''
  ok(
    'P639e 隐藏账存八位短 id 也能滤掉对应 picks；空隐藏集则保留全部实测',
    shortMeasured.includes('2 轮命中注入共 160 字') && !shortMeasured.includes('480 字') &&
      emptyMeasured.includes('4 轮命中注入共 480 字'),
    shortMeasured,
  )
}

// [local-patch 2026-12-20 P687] 面板摘要是给人看的，不是截断任意 UTF-16 码元。
{
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const emoji = '😀'
  const titleWs = mkdtempSync(join(tmpRoot, 'unicode-title-'))
  const titleDb = Meow.getDb(titleWs, '.dsh-meow')
  titleDb.insert({ level: 'fact', content: 'P687 成本榜标题测试正文', project: 'p687' })
  titleDb.p("UPDATE fact SET hit_count = 2, title = ? WHERE content LIKE 'P687 成本榜标题测试正文%'").run(`${'甲'.repeat(27)}${emoji}标题尾巴`)
  const titlePanel = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  const titleLine = titlePanel.split('\n').find((x) => x.includes('甲甲甲'))?.trim() ?? ''
  ok(
    'P687a 成本榜标题在第 28 个 UTF-16 码元遇到 emoji：保留完整 emoji 再加省略号，不留下孤立高代理',
    titleLine === `${'甲'.repeat(27)}${emoji}…` && !lone.test(titlePanel) && !titlePanel.includes('\uFFFD'),
    JSON.stringify({ tail: titleLine.slice(-4), units: titleLine.length }),
  )
  const titleAdmin = String(await adminOf().execute({ action: 'budget' }, wsOf(titleWs)) ?? '')
  ok(
    'P687b 成本榜经 memory_admin(action="budget") 接线后同样保留完整标题',
    titleAdmin.includes(`${'甲'.repeat(27)}${emoji}…`) && !lone.test(titleAdmin),
    titleAdmin.split('\n').find((x) => x.includes('甲甲甲'))?.trim() ?? '',
  )
  titleDb.p("UPDATE fact SET title = '' WHERE content LIKE 'P687 成本榜标题测试正文%'").run()
  const fallback = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  ok(
    'P687c 标题为空时回退到正文首句，也按完整码点收口',
    fallback.includes('P687 成本榜标题测试正文') && !lone.test(fallback),
    fallback.split('\n').find((x) => x.includes('P687 成本榜'))?.trim() ?? '',
  )
  titleDb.p('UPDATE fact SET title = ?, hit_count = 2 WHERE content LIKE ?').run(emoji.repeat(28), 'P687 成本榜标题测试正文%')
  const exact = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  titleDb.p('UPDATE fact SET title = ? WHERE content LIKE ?').run(emoji.repeat(29), 'P687 成本榜标题测试正文%')
  const over = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  titleDb.p('UPDATE fact SET title = ? WHERE content LIKE ?').run('b'.repeat(28), 'P687 成本榜标题测试正文%')
  const asciiExact = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  titleDb.p('UPDATE fact SET title = ? WHERE content LIKE ?').run('b'.repeat(29), 'P687 成本榜标题测试正文%')
  const asciiOver = S.readSpendPanel({ workspace: titleWs, config: {} }).body
  ok(
    'P687d 28 个 emoji 不因占 56 个 UTF-16 码元而被误截；29 个才留前 28 个加省略号，ASCII 28/29 边界保持原样',
    exact.includes(emoji.repeat(28)) && !exact.includes(`${emoji}…`) && over.includes(`${emoji.repeat(28)}…`) && !lone.test(over) &&
      asciiExact.includes('b'.repeat(28)) && !asciiExact.includes(`${'b'.repeat(28)}…`) && asciiOver.includes(`${'b'.repeat(28)}…`) && !asciiOver.includes('b'.repeat(29)),
    JSON.stringify({ exact: exact.includes(`${emoji}…`), overEmoji: over.includes(`${emoji.repeat(28)}…`), asciiTail: asciiOver.split('\n').find((x) => x.trim().startsWith('bbbb'))?.trim().slice(-4) }),
  )
}

// [local-patch 2026-12-20 P705] 日志存在但读不出来，不能冒充「没有日志」或静默漏算。
{
  const entry = (len) => `[2026-12-20T14:00:00.000Z] hit-chain sid=aaaa1111 textLen=${len} hit=yes floor=0 gated=0 picks=deadbeef:${len}:full spent=${len}`
  const logWs = (label) => {
    const w = mkdtempSync(join(tmpRoot, `log-${label}-`))
    const d = Meow.getDb(w, '.dsh-meow')
    d.insert({ level: 'fact', content: `P705 日志读取测试 ${label}`, project: 'p705' })
    d.db.exec('UPDATE fact SET hit_count = 1')
    return w
  }
  const measuredLine = (body) => body.split('\n').find((x) => x.includes('日志实测')) ?? ''

  const allBad = logWs('all-bad')
  mkdirSync(join(allBad, '.dsh-meow', 'dream-debug.log'), { recursive: true })
  const allBadBody = S.readSpendPanel({ workspace: allBad, config: {} }).body
  const allBadLine = measuredLine(allBadBody)
  ok(
    'P705a 当前注入日志存在但读不出来：明确报读不出来，不说还没有日志或还没有成功轮次',
    allBadLine.includes('读不出来') && allBadLine.includes('dream-debug.log') && !allBadLine.includes('还没有注入日志') && !allBadBody.includes('还没有一轮注入成功'),
    allBadLine,
  )

  const oldBad = logWs('old-bad')
  mkdirSync(join(oldBad, '.dsh-meow', 'dream-debug.log.old'), { recursive: true })
  const oldBadBody = S.readSpendPanel({ workspace: oldBad, config: {} }).body
  const oldBadLine = measuredLine(oldBadBody)
  ok(
    'P705b 只有旧注入日志且读不出来：同样报读不出来并指出是 .old，不说这个工作区没有日志',
    oldBadLine.includes('读不出来') && oldBadLine.includes('dream-debug.log.old') && !oldBadLine.includes('还没有注入日志') && !oldBadBody.includes('还没有一轮注入成功'),
    oldBadLine,
  )

  const partial = logWs('partial')
  mkdirSync(join(partial, '.dsh-meow', 'dream-debug.log.old'), { recursive: true })
  writeFileSync(join(partial, '.dsh-meow', 'dream-debug.log'), `${entry(120)}\n`, 'utf8')
  const partialBody = S.readSpendPanel({ workspace: partial, config: {} }).body
  const partialLine = measuredLine(partialBody)
  ok(
    'P705c 旧日志读不出来、当前日志可读：照计已知 1 轮 120 字，同时注明另有 1 份读不出来，省略不等于没有',
    partialBody.includes('1 轮命中注入共 120 字') && partialBody.includes('另有 1 份日志读不出来（dream-debug.log.old') && partialBody.includes('这里只念读得到的部分，不把省略读成没有'),
    partialLine,
  )

  const bothOk = logWs('both-ok')
  writeFileSync(join(bothOk, '.dsh-meow', 'dream-debug.log.old'), `${entry(80)}\n`, 'utf8')
  writeFileSync(join(bothOk, '.dsh-meow', 'dream-debug.log'), `${entry(120)}\n`, 'utf8')
  const bothOkBody = S.readSpendPanel({ workspace: bothOk, config: {} }).body
  ok(
    'P705d 正对照：两代日志都可读时照旧合并统计 2 轮 200 字，不出现读不出来提示',
    bothOkBody.includes('2 轮命中注入共 200 字') && !measuredLine(bothOkBody).includes('读不出来') && !bothOkBody.includes('另有 1 份日志读不出来'),
    measuredLine(bothOkBody),
  )
}

// [local-patch 2026-12-20 P726] 额度账的「字」按 Unicode 码点结，不按 UTF-16 代理对个数虚增。
{
  const ws726 = mkdtempSync(join(tmpRoot, 'p726-'))
  const db726 = Meow.getDb(ws726, '.dsh-meow')
  const h726 = db726.db
  const text726 = ['😀', '甲乙🚀😀丙丁', '😀'.repeat(300), '甲'.repeat(481)]
  for (const content of text726) db726.insert({ level: 'fact', content, project: '全局' })
  const id726 = text726.map((content) => String(h726.prepare('SELECT id FROM fact WHERE content = ?').get(content)?.id ?? ''))
  const hit726 = [5, 4, 1, 1]
  const read726 = [2, 1, 1, 1]
  for (let i = 0; i < id726.length; i++) h726.prepare('UPDATE fact SET hit_count = ?, read_count = ? WHERE id = ?').run(hit726[i], read726[i], id726[i])
  const raw726 = S.readSpend(h726)
  const row726 = (i) => raw726.rows.find((r) => r.id === id726[i]) ?? {}
  const box726 = raw726.byLevel.find((b) => b.level === 'fact') ?? {}
  ok(
    'P726a 正文字数按码点结：单个表情 1 字、混合正文 6 字，每条估算与分层合计都按这个数',
    row726(0).chars === 1 && row726(0).spend === 5 && row726(1).chars === 6 && row726(1).spend === 24 &&
      box726.count === 4 && box726.chars === 788 && box726.spend === 810,
    `单表情 ${row726(0).chars} 字×${row726(0).hits}；混合 ${row726(1).chars} 字×${row726(1).hits}；层 ${box726.chars} 字/${box726.spend} 估算`,
  )
  const panel726 = String(await adminOf().execute({ action: 'budget' }, wsOf(ws726)) ?? '')
  ok(
    'P726b memory_admin(budget) 合计：4 条 · 788 字，估算累计注入 810 字（不是 UTF-16 的 1,091 / 1,123）',
    panel726.includes('4 条 · 788 字 · 注入过 4 条，估算累计注入 810 字'),
    panel726.split('\n')[1]?.trim(),
  )
  const meta726 = ['481 字（估） · fact · 481 字/条 × 1 次', '300 字（估） · fact · 300 字/条 × 1 次', '24 字（估） · fact · 6 字/条 × 4 次', '5 字（估） · fact · 1 字/条 × 5 次']
  const at726 = meta726.map((x) => panel726.indexOf(x))
  ok(
    'P726c 榜单逐条按码点字数估算并排序：481 → 300 → 24 → 5，混合正文显示 6 字/条 × 4 次',
    at726.every((x) => x >= 0) && at726.every((x, i) => i === 0 || x > at726[i - 1]),
    meta726.map((x, i) => `${at726[i]}:${x}`).join(' | '),
  )
  ok(
    'P726d 超长门槛也按码点：300 个表情不算超过 480，真正的 481 字仍被点出且最长只报 481',
    panel726.includes('单条超长（> 480 字）：1 条，最长 481 字') && panel726.includes('嫌贵就降权'),
    (panel726.match(/单条超长（[^\n]*/) ?? [''])[0],
  )
}

Meow.closeAllDbs?.()
if (fail > 0) {
  console.log('\n失败清单：\n  - ' + bad.join('\n  - '))
}
console.log(`\n${fail === 0 ? 'ALL PASS' : fail + ' 条失败'}：${pass}/${pass + fail} 条`)
process.exit(fail === 0 ? 0 : 1)
