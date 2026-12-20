/**
 * 探针：记忆库快照（0.6.68）
 *
 * 为什么要有这一支：9.267 那次事故里，插件的记忆库被一个开发脚本用自己的空壳 fixture 盖掉，
 * 2,613 条只剩一个空 schema——而事故前**一个备份都没有**（引擎的 `backupMemoryDb()` 默认关闭，
 * 且只留一份 `.bak`，连续两次写坏就一起没了）。这一支守的是新加的保险：
 *
 *  - 快照必须是**一致**的（`VACUUM INTO`，不是文件复制）：拿快照库数得出原来的条数；
 *  - 便宜：库没变、或距上一份没满间隔，就不写盘（`fresh/unchanged`、`fresh/gap`）；
 *  - 会轮转：只留最近 `keep` 份，删的是最老的；
 *  - 读得出来：面板给份数、大小、复原命令（且指向 `node tools/restore-live-db.mjs --source`）；
 *  - 不反咬：坏库时只回 `error` 不抛，面板照常念出旧快照；
 *  - 不越界：快照落在 `$DSH_HOME/macro-memory/snapshots/`，一个字节都不写进 `.dsh-meow`；
 *  - 守卫：`agent/pre-step` 透传 decision，并按 payload 的工作区存快照。
 *
 * 一个坑记在这里：`Meow.closeAllDbs()` 关的是**全部**缓存连接，顺手把 WAL checkpoint 进
 * `memory.db`，库的 mtime 就变新了——于是「库没变」那条闸会误判成「库变了」。所以这一支里
 * 谁都不在中途关库：句柄一直开到脚本末尾，只有 S16 要覆写坏库那一步才关。
 */
import { root } from './_root.mjs'
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawn } from 'node:child_process'

// W 段的夹具版本号（历史值，与插件当前版本无关）
const V_A = '0.0.2'
const V_B = '0.0.1'

const tmpRoot = mkdtempSync(join(tmpdir(), 'macro-probe-snapshot-'))
process.env.DSH_HOME = join(tmpRoot, 'home')

const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'snapshot.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { createAdmin } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'admin.js')).href)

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

const HOUR = 60 * 60 * 1000
function wsWith(rows = 2) {
  const ws = mkdtempSync(join(tmpRoot, 'ws-'))
  const db = Meow.getDb(ws, '.dsh-meow')
  for (let i = 0; i < rows; i++) {
    db.insert({ level: 'fact', content: `快照样本第 ${i} 条：${'正文'.repeat(30)}`, project: '全局' })
  }
  return { ws, db }
}

// ── S1 首份：真存下来，且是一份能读的库 ────────────────────────────────────
const { ws, db } = wsWith(3)
const first = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow' })
ok('S1 首份快照落盘（taken，字节数>0）', first.status === 'taken' && first.bytes > 0, JSON.stringify(first))

// ── S3 第一条闸：库没变就别再存 ───────────────────────────────────────────
ok(
  'S3 库没变 → fresh/unchanged，不再写盘',
  (() => {
    const r = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow' })
    return r.status === 'fresh' && r.skipped === 'unchanged' && S.listSnapshots(ws).length === 1
  })(),
)

// ── S4 第二条闸：变了但没到间隔，也不存 ───────────────────────────────────
ok(
  'S4 库变了但没到间隔 → fresh/gap',
  (() => {
    db.insert({ level: 'fact', content: '又写了一条'.repeat(20), project: '全局' })
    const r = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow', now: Date.now() + HOUR / 4 })
    return r.status === 'fresh' && r.skipped === 'gap' && S.listSnapshots(ws).length === 1
  })(),
)

// ── S5–S6 到点就存 + 新→旧排序 ─────────────────────────────────────────────
{
  const r = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow', now: Date.now() + 2 * HOUR })
  const list = S.listSnapshots(ws)
  ok('S5 库变了且满间隔 → 存第二份', r.status === 'taken' && list.length === 2, JSON.stringify(r))
  ok('S6 清单新→旧（按文件名里的时间戳排）', list[0].stamp >= list[1].stamp, list.map((x) => x.name).join(','))
}

// ── S7 轮转只留最新 ───────────────────────────────────────────────────────
{
  db.insert({ level: 'fact', content: '再写一条给轮转用'.repeat(20), project: '全局' })
  const r = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow', keep: 1, gapMs: 0, now: Date.now() + 4 * HOUR })
  const list = S.listSnapshots(ws)
  ok(
    'S7 keep=1：删掉更老的 2 份，只剩最新 1 份',
    r.status === 'taken' && r.removed === 2 && list.length === 1,
    JSON.stringify({ removed: r.removed, left: list.length }),
  )
}

// ── S8–S9 面板：份数口径 + 复原入口 ──────────────────────────────────────
{
  const panel = S.readSnapshotPanel({ workspace: ws, dir: '.dsh-meow', keep: 7, limit: 7 })
  ok(
    'S8 面板念出库大小、份数与复原入口',
    panel.body.includes('快照（1/1 份') &&
      panel.body.includes('复原（先退出 DSH') &&
      panel.body.includes('restore-live-db.mjs --source'),
    panel.body.split('\n').slice(0, 2).join(' | '),
  )
  ok('S9 口径尾注带「最多留 N 份」与间隔', panel.scope.includes('最多留 7 份') && panel.scope.includes('间隔 60 分钟'), panel.scope)
}

// ── S2 一致快照：把快照当库打开，条数必须对得上 ────────────────────────────
{
  const latest = S.listSnapshots(ws)[0]
  const probeWs = mkdtempSync(join(tmpRoot, 'readback-'))
  mkdirSync(join(probeWs, '.dsh-meow'), { recursive: true })
  copyFileSync(latest.file, join(probeWs, '.dsh-meow', 'memory.db'))
  const readBack = Meow.getDb(probeWs, '.dsh-meow')
  const n = readBack.db.prepare('SELECT COUNT(*) AS n FROM fact').get().n
  ok('S2 快照是可读的一致库（fact 表里 5 条，含轮转前的写入）', n === 5, `n=${n}`)
}

// ── S10–S11 边界：没有库 / 没有工作区 ─────────────────────────────────────
ok('S10 工作区没有库 → no-db（不是 error）', S.takeSnapshot({ workspace: mkdtempSync(join(tmpRoot, 'empty-')) }).status === 'no-db')
ok('S11 拿不到工作区 → no-ws', S.takeSnapshot({ workspace: '   ' }).status === 'no-ws')

// ── S12 不越界：快照不进 .dsh-meow ────────────────────────────────────────
{
  const inside = readdirSync(join(ws, '.dsh-meow'))
  const stray = inside.filter((n) => n.includes('snapshot') || n.endsWith('.bak'))
  ok(
    'S12 快照落 $DSH_HOME/macro-memory/snapshots，不往 .dsh-meow 里塞东西',
    stray.length === 0 && S.snapshotDir(ws).startsWith(join(tmpRoot, 'home')),
    `stray=${JSON.stringify(stray)} dir=${S.snapshotDir(ws)}`,
  )
}

// ── S28 非 ASCII 工作区不许撞目录：撞了就是跨库删快照（0.59.2 · P1）────
{
  const wsAt = (name) => {
    const base = join(tmpRoot, name)
    mkdirSync(base, { recursive: true })
    const db = Meow.getDb(base, '.dsh-meow')
    db.insert({ level: 'fact', content: `跨库样本：${'正文'.repeat(30)}`, project: '全局' })
    return base
  }
  const wA = wsAt('项目-甲')
  const wB = wsAt('项目-乙')
  ok(
    'S28 两个中文工作区拿到不同快照目录',
    S.snapshotDir(wA) !== S.snapshotDir(wB),
    `${S.snapshotDir(wA)} | ${S.snapshotDir(wB)}`,
  )
  const t0 = Date.now() + 10 * HOUR
  S.takeSnapshot({ workspace: wA, dir: '.dsh-meow', now: t0, force: true })
  const bTake = S.takeSnapshot({ workspace: wB, dir: '.dsh-meow', now: t0 + 1, force: true })
  // takeSnapshot 的回执里没有文件名（只有 status/bytes），要按目录读回这一份叫什么。
  const bName = S.listSnapshots(wB)[0]?.name ?? ''
  // 甲按 keep=1 轮转：只该删甲自己的那份。乙那份必须一个字节都没动。
  S.takeSnapshot({ workspace: wA, dir: '.dsh-meow', now: t0 + 2, force: true, keep: 1 })
  const stillThere = bName !== '' && S.listSnapshots(wB).some((x) => x.name === bName)
  ok(
    'S28b 甲轮转后乙的快照还在（旧代码会被甲当最老的删掉）',
    bTake.status === 'taken' && stillThere,
    JSON.stringify({ b: bName, leftA: S.listSnapshots(wA).map((x) => x.name), leftB: S.listSnapshots(wB).map((x) => x.name) }),
  )
}

// ── S13–S15 守卫：透传 decision、按 payload 的工作区干活 ──────────────────
{
  let handler = null
  const logs = []
  const guard = S.createSnapshotGuard({
    ctx: {
      on: (ev, fn) => {
        handler = fn
        return () => {
          handler = null
        }
      },
    },
    meowDir: () => '.dsh-meow',
    logger: (m) => logs.push(m),
    gapMs: 0,
  })
  const gws = wsWith(2).ws
  const decision = { kind: 'enter', messages: [] }
  const out = await handler({ agent: { session: { header: { cwd: gws } } }, sessionId: 's-guard' }, async () => decision)
  ok('S13 守卫原样透传 decision（快照绝不改写这一轮）', out === decision)
  ok(
    'S14 守卫按 payload 的 cwd 存下快照，并落一行日志',
    S.listSnapshots(gws).length === 1 && logs.some((m) => m.includes('库快照已存')),
    logs.join(' / '),
  )
  guard.dispose()
  ok('S15 dispose 真的把监听器摘了', handler === null)
}

// ── S16–S17 坏库：只回 error，不抛；面板照常念旧快照 ──────────────────────
{
  const { ws: bws } = wsWith(2)
  S.takeSnapshot({ workspace: bws, dir: '.dsh-meow' })
  // 覆写之前必须把缓存连接关掉（Windows 上开着句柄写不进同一个文件）；
  // 这也是本支唯一一次 closeAllDbs，所以它之前没有任何「库没变」类的断言。
  Meow.closeAllDbs?.()
  writeFileSync(join(bws, '.dsh-meow', 'memory.db'), Buffer.alloc(4096, 0x41))
  const r = S.takeSnapshot({ workspace: bws, dir: '.dsh-meow', force: true })
  const panel = S.readSnapshotPanel({ workspace: bws, dir: '.dsh-meow' })
  ok('S16 库坏了 → status=error、带原话、不抛', r.status === 'error' && String(r.error).length > 0, JSON.stringify(r).slice(0, 120))
  ok('S17 库坏了面板仍念得出旧快照（退得回去）', panel.body.includes('快照（1/1 份'))
}

// ── S18 面板动作与动作表对得上：admin(snapshot) 能出正文 ─────────────────
{
  const { ws: aws } = wsWith(2)
  const admin = createAdmin({
    flow: { flushNow: async () => ({}) },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: {},
    meowDir: () => '.dsh-meow',
  })
  const r = await admin.execute({ action: 'snapshot' }, { agent: { session: { header: { cwd: aws } } } })
  const body = String(r ?? '')
  ok(
    'S18 memory_admin(snapshot)：出正文，并写明这次有没有存',
    body.includes('库：') && body.includes('快照（') && /这次存了一份|这次没多存|这次没存/.test(body),
    body.split('\n').slice(0, 2).join(' | '),
  )
}

// ── S19–S25 退之前先看清楚要退掉什么（0.6.69 对比） ───────────────────────
{
  const { ws: cws, db: cdb } = wsWith(2)
  S.takeSnapshot({ workspace: cws, dir: '.dsh-meow' })
  cdb.insert({ level: 'fact', content: '快照之后新写的 fact', project: '全局' })
  cdb.insert({ level: 'lesson', content: '快照之后新写的 lesson', project: '全局' })
  const cmp = S.compareWithLive({ workspace: cws, dir: '.dsh-meow' })
  const lines = S.compareLines(cmp, { stamp: '2026-11-25 18:50' })
  ok(
    'S19 对比：快照 2 条 → 现库 4 条，新写 2 条并按层分开数',
    cmp.status === 'ok' && cmp.added.total === 2 && cmp.removed.total === 0 && cmp.added.byLevel.fact === 1 && cmp.added.byLevel.lesson === 1,
    JSON.stringify({ s: cmp.status, a: cmp.added?.byLevel, r: cmp.removed?.total }),
  )
  ok('S20 新写的那几条给得出标题（不然读者还得自己去翻）', lines.some((l) => l.includes('新写的例如：') && l.includes('fact')), lines.join(' | '))

  // 面板：只读地比一次，库的 mtime 不能动
  const before = statSync(join(cws, '.dsh-meow', 'memory.db')).mtimeMs
  const panel = S.readSnapshotPanel({ workspace: cws, dir: '.dsh-meow' })
  ok('S21 面板出对比行，且对比不写库（mtime 没变）', panel.body.includes('快照 2 条 → 现库 4 条') && statSync(join(cws, '.dsh-meow', 'memory.db')).mtimeMs === before)

  // 丢了一条：退回去会把它带回来
  const row = cdb.db.prepare('SELECT id FROM fact LIMIT 1').all()
  cdb.db.prepare('DELETE FROM fact WHERE id = ?').run(row[0].id)
  const cmp2 = S.compareWithLive({ workspace: cws, dir: '.dsh-meow' })
  const lines2 = S.compareLines(cmp2)
  ok(
    'S22 现库丢了一条 → 对比说出来「退回去会带回来」',
    cmp2.removed.total === 1 && cmp2.removed.byLevel.fact === 1 && lines2.some((l) => l.includes('退到这一份会把它们带回来')),
    lines2.join(' | '),
  )

  // 坏的那份正好是最新的：跳过它，复原命令指向还读得动的那一份
  const fake = join(S.snapshotDir(cws), 'memory-20990101-000000.db')
  writeFileSync(fake, Buffer.alloc(2048, 0x42))
  const cmp3 = S.compareWithLive({ workspace: cws, dir: '.dsh-meow' })
  const panel3 = S.readSnapshotPanel({ workspace: cws, dir: '.dsh-meow' })
  ok(
    'S23 最新那份坏了 → 自动跳过，仍能拿旧的那份做对比',
    cmp3.status === 'ok' && cmp3.skipped.length === 1 && cmp3.file.endsWith('.db') && !cmp3.file.includes('2099'),
    JSON.stringify({ s: cmp3.status, skip: cmp3.skipped?.length }),
  )
  ok(
    'S24 面板点名哪份读不出来、复原命令不指向它',
    panel3.body.includes('已跳过') && panel3.body.includes('（读不出来）') && panel3.body.includes('拷回快照：') && !/拷回快照：[^\n]*memory-2099/.test(panel3.body),
    panel3.body.split('\n').filter((l) => l.includes('已跳过') || l.includes('拷回快照：')).join(' | ').slice(0, 200),
  )

  // 4,096 字节的合法空库（9.267 现场那种空壳）：读得动但一条都没有
  const emptyDb = join(tmpRoot, 'empty-shape.db')
  {
    const h = new DatabaseSync(emptyDb)
    h.exec('PRAGMA user_version = 0')
    h.close()
  }
  const cmp4 = S.compareWithLive({ workspace: cws, dir: '.dsh-meow', file: emptyDb })
  ok(
    'S25 空 schema 的快照 → 单独报 snapshot-empty（退它等于清库），不报成「之后新写 N 条」',
    cmp4.status === 'snapshot-empty' && S.compareLines(cmp4).some((l) => l.includes('退它等于把现库')),
    String(cmp4.status),
  )

  // P55：快照对比的「例如」不许把别人 private 条目的标题念出来
  {
    const { ws: hws, db: hdb } = wsWith(2)
    S.takeSnapshot({ workspace: hws, dir: '.dsh-meow' })
    hdb.insert({ level: 'fact', content: '快照之后新写的可见条目 7f3a', project: '全局' })
    hdb.insert({ level: 'fact', content: '别人的私事：发布窗口在凌晨两点，别念出来 9c1b', project: '全局' })
    const hidRow = hdb.db.prepare("SELECT id FROM fact WHERE content LIKE '%别人的私事%'").get()
    const hid = String(hidRow?.id ?? '')
    const open = S.compareWithLive({ workspace: hws, dir: '.dsh-meow' })
    const blind = S.compareWithLive({ workspace: hws, dir: '.dsh-meow', hidden: new Set([hid]) })
    ok(
      'S27 隐藏账里的新写不算进对比、标题也不进样本（全 id/短 id 前缀都算）',
      open.added.total === 2 && blind.added.total === 1 && blind.added.byLevel.fact === 1 && !blind.added.sample.some((x) => String(x.title).includes('别人的私事')),
      JSON.stringify({ open: open.added?.total, blind: blind.added?.total, sample: blind.added?.sample?.map((x) => x.title) }),
    )
    const blindPanel = S.readSnapshotPanel({ workspace: hws, dir: '.dsh-meow', hidden: new Set([hid]) })
    const openPanel = S.readSnapshotPanel({ workspace: hws, dir: '.dsh-meow' })
    ok(
      'S28 快照面板：隐藏条目的标题一个字都不出现，可见的照常念',
      !blindPanel.body.includes('别人的私事') && blindPanel.body.includes('可见条目') && openPanel.body.includes('别人的私事'),
      blindPanel.body.split('\n').filter((l) => l.includes('新写的例如')).join(' | ').slice(0, 160),
    )

    // [P141] 加了/少了多少条也按可见性算：原来 live.total 是整库 4 条，
    // 「一致：4 条」里混着别人的 private，既多报数又和「新写 1 条」对不上账。
    ok(
      'P141a 对比的总数按可见性收窄：现库 3 条 / 快照 2 条，并标 scoped',
      blind.live.total === 3 && blind.snapshot.total === 2 && blind.scoped === true && open.live.total === 4 && !open.scoped,
      JSON.stringify({ blindLive: blind.live?.total, blindSnap: blind.snapshot?.total, scoped: blind.scoped, openLive: open.live?.total }),
    )
    const blindLines = S.compareLines(blind).join('\n')
    const openLines = S.compareLines(open).join('\n')
    ok(
      'P141b 面板说清条数口径，且不再出现整库的 4 条',
      blindLines.includes('按你能看到的算') && !blindLines.includes('现库 4 条') && openLines.includes('现库 4 条'),
      blindLines.slice(0, 200),
    )
    ok(
      'P141c 没有隐藏账时不加口径说明（正对照）',
      !openLines.includes('按你能看到的算') && openLines.includes('之后新写 2 条'),
      openLines.slice(0, 160),
    )
  }

  // P623：空快照的分支也必须用可见口径；不然「零条可见快照 + 新写可见条」漏报清空，
  // 「空快照 + 只有隐藏条」又会把隐藏条的存在念给别的执行者听。
  {
    const { ws: p623iso, db: p623db } = wsWith(0)
    p623db.insert({ level: 'fact', content: 'P623 别人的私密快照底稿：内部窗口 8f21', project: '全局' })
    const aId = String(p623db.db.prepare("SELECT id FROM fact WHERE content LIKE '%P623 别人的私密%'").get()?.id ?? '')
    const snap = S.takeSnapshot({ workspace: p623iso, dir: '.dsh-meow' })
    p623db.insert({ level: 'fact', content: 'P623 可见的新事实：公开结果 4bc7', project: '全局' })
    const openIso = S.compareWithLive({ workspace: p623iso, dir: '.dsh-meow' })
    const blindIso = S.compareWithLive({ workspace: p623iso, dir: '.dsh-meow', hidden: new Set([aId]) })
    const blindIsoLines = S.compareLines(blindIso).join('\n')
    ok(
      'P623a 快照物理上只有隐藏条、之后新写可见条：可见口径看到快照 0 条 / 现库 1 条',
      Boolean(aId) && snap.status === 'taken' && openIso.snapshot.total === 1 && openIso.live.total === 2 && blindIso.scoped === true && blindIso.snapshot.total === 0 && blindIso.live.total === 1,
      JSON.stringify({ snap: snap.status, aId, open: [openIso.snapshot?.total, openIso.live?.total], blind: [blindIso.snapshot?.total, blindIso.live?.total] }),
    )
    ok(
      'P623b 可见快照为空且现库还有可见新条 → 跟真空壳一样给 snapshot-empty，不能只报新写',
      blindIso.status === 'snapshot-empty' && blindIso.scoped === true && blindIso.live.total === 1 && blindIso.snapshot.total === 0 && blindIsoLines.includes('你能看到的') && blindIsoLines.includes('全清掉'),
      JSON.stringify({ status: blindIso.status, line: blindIsoLines }),
    )
    ok(
      'P623c 可见口径只说可见的 1 条且不念隐藏底稿；不隐藏的正对照仍看到快照 1 条、现库 2 条',
      !blindIsoLines.includes('私密快照底稿') && !blindIsoLines.includes(aId) && !blindIsoLines.includes('现库 2 条') && blindIsoLines.includes('你能看到的 1 条') && openIso.status === 'ok' && openIso.added.total === 1,
      blindIsoLines.slice(0, 240),
    )

    const { ws: p623ghost, db: p623gdb } = wsWith(0)
    const ghostSnap = S.takeSnapshot({ workspace: p623ghost, dir: '.dsh-meow' })
    p623gdb.insert({ level: 'fact', content: 'P623 空壳快照之后只落了别人的私密记录：9e4a', project: '全局' })
    const gId = String(p623gdb.db.prepare("SELECT id FROM fact WHERE content LIKE '%空壳快照之后%'").get()?.id ?? '')
    const openGhost = S.compareWithLive({ workspace: p623ghost, dir: '.dsh-meow' })
    const blindGhost = S.compareWithLive({ workspace: p623ghost, dir: '.dsh-meow', hidden: new Set([gId]) })
    const blindGhostLines = S.compareLines(blindGhost).join('\n')
    ok(
      'P623d 前提：这是同 schema 合法空快照，随后库里只多了隐藏条；看不见它的执行者可见库是 0 条',
      ghostSnap.status === 'taken' && Boolean(gId) && openGhost.status === 'snapshot-empty' && openGhost.live.total === 1 && blindGhost.live.total === 0 && blindGhost.snapshot.total === 0,
      JSON.stringify({ ghostSnap: ghostSnap.status, gId, open: [openGhost.status, openGhost.live?.total], blind: [blindGhost.status, blindGhost.live?.total] }),
    )
    ok(
      'P623e 看不见的私密行不触发「退空壳会把 Visible 库清空」的告警，也不借状态泄露隐藏条存在',
      blindGhost.status === 'ok' && blindGhost.scoped === true && blindGhost.added.total === 0 && blindGhost.removed.total === 0 && !blindGhostLines.includes('清掉') && !blindGhostLines.includes('空 schema') && blindGhostLines.includes('一致：0 条'),
      JSON.stringify({ status: blindGhost.status, line: blindGhostLines }),
    )
    ok(
      'P623f 正对照：不隐藏时仍走原 snapshot-empty 文案，真正的空壳风险没有被改没',
      openGhost.status === 'snapshot-empty' && openGhost.scoped === false && S.compareLines(openGhost).join('\n').includes('退它等于把现库 1 条全清掉'),
      S.compareLines(openGhost).join('\n'),
    )

    const { ws: p623both, db: p623bdb } = wsWith(0)
    p623bdb.insert({ level: 'fact', content: 'P623 快照里外都只有隐藏条：c85d', project: '全局' })
    const bId = String(p623bdb.db.prepare("SELECT id FROM fact WHERE content LIKE '%快照里外都只有隐藏%'").get()?.id ?? '')
    S.takeSnapshot({ workspace: p623both, dir: '.dsh-meow' })
    p623bdb.insert({ level: 'fact', content: 'P623 第二条隐藏账：d96e', project: '全局' })
    const bSecond = String(p623bdb.db.prepare("SELECT id FROM fact WHERE content LIKE '%第二条隐藏账%'").get()?.id ?? '')
    const blindBoth = S.compareWithLive({ workspace: p623both, dir: '.dsh-meow', hidden: new Set([bId, bSecond]) })
    const blindBothLines = S.compareLines(blindBoth).join('\n')
    ok(
      'P623g 两边可见都为零时不虚报清空：一致 0 条，隐藏新写也不计数',
      blindBoth.status === 'ok' && blindBoth.scoped === true && blindBoth.live.total === 0 && blindBoth.snapshot.total === 0 && blindBoth.added.total === 0 && blindBothLines.includes('一致：0 条') && !blindBothLines.includes('全清掉'),
      JSON.stringify({ status: blindBoth.status, line: blindBothLines }),
    )
  }

  // 一份都没有 / 一份都打不开
  const { ws: nws } = wsWith(1)
  ok('S26 没有快照的工作区 → no-snapshot，不出对比行', S.compareWithLive({ workspace: nws, dir: '.dsh-meow' }).status === 'no-snapshot')
  const { ws: jws } = wsWith(1)
  mkdirSync(S.snapshotDir(jws), { recursive: true })
  writeFileSync(join(S.snapshotDir(jws), 'memory-20200101-000000.db'), Buffer.alloc(1024, 0x7a))
  const jcmp = S.compareWithLive({ workspace: jws, dir: '.dsh-meow' })
  const jpanel = S.readSnapshotPanel({ workspace: jws, dir: '.dsh-meow' })
  ok(
    'S27 快照全坏 → no-usable-snapshot，面板直说「没有能退的东西」且不给命令',
    jcmp.status === 'no-usable-snapshot' && jpanel.body.includes('一份都打不开') && !jpanel.body.includes('拷回快照：'),
    String(jcmp.status),
  )
}

// ── V：版本档（0.19.0 · PLAN-HISTORY H5/H6）────────────────────────────────
// 快照按小时滚动、只留 7 份；「0.18.0 那会儿库是什么样」几个版本之后就没了。
// 版本档换一个轴：按插件版本各留一份，不参与滚动清理。
{
  // 夹具版本号是「造出来的历史」，不是插件当前版本。抽成常量有两个理由：
  // ①`probe-monotone` 的 M2 规则会把 `version === '0.x.y'` 认成「拿当前版本比等值」，
  // 而这里比的是刚写进去的夹具条目（值恒等于自己，跟插件版本推进无关）——写成常量，
  // 扫描器就不会把夹具误判成体量断言；②下一版改夹具时只改一处。
  const V_OLD = '0.18.0'
const V_A = '0.0.2'
const V_B = '0.0.1'
  const V_NEW = '0.19.0'
  const V_NEXT = '0.19.1'
  const { ws: vws } = wsWith(2)
  const a1 = S.archiveVersion({ workspace: vws, dir: '.dsh-meow', version: V_OLD, now: Date.now() - 3000 })
  ok(
    'V1 版本档落盘（archived，字节 > 0，索引里有这一版）',
    a1.status === 'archived' && a1.bytes > 0 && S.listVersionArchives(vws)[0]?.version === V_OLD,
    JSON.stringify({ s: a1.status, n: S.listVersionArchives(vws).length }),
  )
  const again = S.archiveVersion({ workspace: vws, dir: '.dsh-meow', version: V_OLD })
  ok(
    'V2 同一版本再问一次 → same-version，不重复落盘',
    again.status === 'same-version' && S.listVersionArchives(vws).length === 1,
    again.status,
  )
  const a2 = S.archiveVersion({ workspace: vws, dir: '.dsh-meow', version: V_NEW })
  ok(
    'V3 版本变了才存新的一份，清单按新→旧',
    a2.status === 'archived' && S.listVersionArchives(vws).map((e) => e.version).join(',') === [V_NEW, V_OLD].join(','),
    S.listVersionArchives(vws).map((e) => e.version).join(','),
  )
  const capped = S.archiveVersion({ workspace: vws, dir: '.dsh-meow', version: V_NEXT, keep: 2 })
  ok(
    'V4 上限只留 keep 份，删的是最老的',
    capped.status === 'archived' && capped.removed === 1 && S.listVersionArchives(vws).length === 2 && !S.listVersionArchives(vws).some((e) => e.version === V_OLD),
    `${S.listVersionArchives(vws).map((e) => e.version).join(',')} / removed ${capped.removed}`,
  )
  const newest = S.listVersionArchives(vws)[0]
  const snapDb = new DatabaseSync(newest.file)
  const snapRows = Number(snapDb.prepare('SELECT COUNT(*) AS n FROM fact').get().n)
  snapDb.close()
  ok('V5 版本档是完整的库（只读打开数得出的条数与活库一致）', snapRows === 2, `${snapRows} 条`)
  const vpanel = S.readSnapshotPanel({ workspace: vws, dir: '.dsh-meow' })
  ok(
    'V6 面板把版本档列出来，并说清「不随快照清理」与只读打开',
    vpanel.body.includes('版本档（2 份') && vpanel.body.includes('不随快照清理') && vpanel.body.includes('只读打开'),
    vpanel.body.split('\n').filter((l) => l.includes('版本档')).join(' | ').slice(0, 160),
  )
  ok(
    'V7 版本档落在 $DSH_HOME/macro-memory/versions/，一个字节都没写进 .dsh-meow',
    !existsSync(join(vws, '.dsh-meow', 'versions')) && S.versionDir(vws).includes(join('macro-memory', 'versions')),
    S.versionDir(vws),
  )
}

// ── W1 keep 不是有限正数时不许删任何一份（NaN 曾经等于「全删」）────────────────
{
  const { ws: kws } = wsWith(2)
  S.takeSnapshot({ workspace: kws, dir: '.dsh-meow', force: true, now: Date.now() })
  S.takeSnapshot({ workspace: kws, dir: '.dsh-meow', force: true, now: Date.now() + 1 })
  S.takeSnapshot({ workspace: kws, dir: '.dsh-meow', force: true, now: Date.now() + 2 })
  const before = S.listSnapshots(kws).length
  const nanRemoved = S.pruneSnapshots(kws, NaN)
  const negRemoved = S.pruneSnapshots(kws, -1)
  const zeroRemoved = S.pruneSnapshots(kws, 0)
  const after = S.listSnapshots(kws).length
  ok(
    'W1 keep=NaN/-1/0 一份都不删（NaN 曾经被 slice 当成 0，删光整个工作区）',
    before === 3 && nanRemoved === 0 && negRemoved === 0 && zeroRemoved === 0 && after === 3,
    `before ${before} → after ${after}，removed ${nanRemoved}/${negRemoved}/${zeroRemoved}`,
  )
  const oneRemoved = S.pruneSnapshots(kws, 1)
  ok('W2 正常 keep 只留 1 份，删掉其余 2 份', oneRemoved === 2 && S.listSnapshots(kws).length === 1, `removed ${oneRemoved}`)
}

// ── W3 按人写的时间戳找回快照：秒位缺省时不许 no-match ─────────────────────
{
  const { ws: sws } = wsWith(2)
  const at = new Date(2026, 10, 28, 10, 18, 42).getTime()
  S.takeSnapshot({ workspace: sws, dir: '.dsh-meow', force: true, now: at })
  const byMinute = S.pickByStamp(sws, '2026-11-28 10:18')
  ok('W3a 「2026-11-28 10:18」（12 位，秒位缺省）能找回这一分钟的快照', byMinute.status === 'ok' && /101842/.test(byMinute.item?.name ?? ''), `${byMinute.status} ${byMinute.item?.name ?? ''}`)
  const byFull = S.pickByStamp(sws, 'memory-20261128-101842.db')
  ok('W3b 完整文件名 / 全时间戳照样命中', byFull.status === 'ok', byFull.status)
  const tooShort = S.pickByStamp(sws, '20261128')
  ok('W3c 少于 12 位数字 → no-match（不许把一天当一分钟）', tooShort.status === 'no-match', tooShort.status)
}

// ── W4 版本档索引里的 name 不许越界（name 来自 JSON，join 之后能指到目录外）──
{
  const { ws: xws } = wsWith(2)
  const dir = S.versionDir(xws)
  mkdirSync(dir, { recursive: true })
  const victim = join(tmpRoot, 'victim-keep.txt')
  writeFileSync(victim, 'do not delete', 'utf8')
  writeFileSync(join(dir, 'memory-20260101-000000-v0.0.1.db'), 'x', 'utf8')
  writeFileSync(join(dir, 'memory-20260102-000000-v0.0.2.db'), 'x', 'utf8')
  writeFileSync(join(dir, 'versions.json'), JSON.stringify({
    keep: 12,
    entries: [
      { version: '0.0.2', name: 'memory-20260102-000000-v0.0.2.db', bytes: 1, at: 2 },
      { version: '0.0.1', name: 'memory-20260101-000000-v0.0.1.db', bytes: 1, at: 1 },
      { version: 'evil', name: '../../../../victim-keep.txt', bytes: 1, at: 0 },
    ],
  }), 'utf8')
  const listed = S.listVersionArchives(xws)
  ok(
    'W4a 版本档索引里越界的 name 被丢掉（不许 statSync/rmSync 指到目录外）',
    !listed.some((e) => e.name.includes('/') || e.name.includes('\\') || e.name.includes('victim')),
    listed.map((e) => e.name).join(',') || '无条目',
  )
  ok('W4b 正当的版本档照常列出来', listed.length === 2 && existsSync(victim), `${listed.length} 份`)
}

// ── P124 索引没了，盘上的版本档还在：不许念成 0 份、也不许每次启动再存一份 ────
{
  const { ws: vws } = wsWith(2)
  const dir = S.versionDir(vws)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'memory-20260101-000000-v0.0.1.db'), 'x', 'utf8')
  writeFileSync(join(dir, 'memory-20260102-000000-v0.0.2.db'), 'x', 'utf8')
  const withoutIndex = S.listVersionArchives(vws)
  ok(
    'W5 索引不存在时，盘上的版本档照样列出来（版本号从文件名认）',
    withoutIndex.length === 2 && withoutIndex[0].version === V_A && withoutIndex[1].version === V_B,
    JSON.stringify(withoutIndex.map((x) => [x.name, x.version])),
  )
  const same = S.archiveVersion({ workspace: vws, version: '0.0.2', dir: '.dsh-meow' })
  const afterSame = S.listVersionArchives(vws)
  ok(
    'W5b 最新那份就是这个版本时不再重复存档（索引丢了也一样）',
    same.status === 'same-version' && afterSame.length === 2,
    `${same.status} ${afterSame.length}`,
  )
  const rolled = S.archiveVersion({ workspace: vws, version: '0.0.3', dir: '.dsh-meow', keep: 2 })
  const afterRoll = S.listVersionArchives(vws)
  ok(
    'W6 轮转看得见盘上的旧档：keep=2 时删掉最老那份，剩两份',
    rolled.status === 'archived' && rolled.removed === 1 && afterRoll.length === 2 && !afterRoll.some((x) => x.name.includes('20260101')),
    `${rolled.status} removed=${rolled.removed} left=${afterRoll.map((x) => x.version).join(',')}`,
  )
}

// ── P125 老快照里没有那几张表：不许念成「快照之后新写 N 条」 ──────────────────
{
  const { ws: ows, db: odb } = wsWith(2)
  odb.insert({ level: 'rules', content: '规则甲：先备份再动手', project: '全局' })
  odb.insert({ level: 'rules', content: '规则乙：删之前列清单', project: '全局' })
  const snapDir = S.snapshotDir(ows)
  mkdirSync(snapDir, { recursive: true })
  const oldFile = join(snapDir, 'memory-20260101-000000.db')
  const old = new DatabaseSync(oldFile)
  old.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, title TEXT, content TEXT, updated_at INTEGER)')
  const facts = odb.db.prepare('SELECT id, title, content, updated_at FROM fact').all()
  const ins = old.prepare('INSERT INTO fact (id, title, content, updated_at) VALUES (?,?,?,?)')
  for (const f of facts) ins.run(f.id, f.title ?? '', f.content ?? '', Number(f.updated_at) || 0)
  old.close()
  const cmp = S.compareWithLive({ workspace: ows, dir: '.dsh-meow', file: oldFile })
  ok(
    'P125a 老快照缺 rules 表：这两条进 liveWithoutTable，不算「之后新写」',
    cmp.status === 'ok' && cmp.liveWithoutTable?.total === 2 && cmp.added?.total === 0,
    JSON.stringify({ added: cmp.added?.total, without: cmp.liveWithoutTable?.total, missing: cmp.snapshot?.missing }),
  )
  const text = S.compareLines(cmp, { stamp: '2026-01-01 00:00' }).join('\n')
  ok('P125b 面板说清「快照里根本没这几张表」，不许出现「之后新写」', text.includes('快照没有的层里') && !text.includes('之后新写'), text)
  // 正对照：一份齐全 schema 的快照不该出现这句话
  const good = S.takeSnapshot({ workspace: ows, dir: '.dsh-meow', force: true })
  const cmp2 = S.compareWithLive({ workspace: ows, dir: '.dsh-meow', file: good.file })
  const text2 = S.compareLines(cmp2, { stamp: '齐全' }).join('\n')
  ok(
    'P125c 齐全 schema 的快照不多这句（正对照）',
    cmp2.status === 'ok' && cmp2.liveWithoutTable === undefined && !text2.includes('快照没有的层里'),
    text2,
  )

  // ── P126 还原方案要交代「缺的那几层会整层丢掉」 ────────────────────────────
  const plan = S.restorePlan({ workspace: ows, dir: '.dsh-meow', stamp: 'memory-20260101-000000.db' })
  ok(
    'P126a 缺表的快照：方案里带 missing 与「现库这几层多少条」',
    plan.status === 'ok' && (plan.snapshot?.missing ?? []).includes('rules') && plan.missingLive?.total === 2,
    JSON.stringify({ missing: plan.snapshot?.missing, missingLive: plan.missingLive?.total, status: plan.status }),
  )
  const missNote = S.restoreMissingNote(plan)
  const missNoteFull = S.restoreMissingNote(S.restorePlan({ workspace: ows, dir: '.dsh-meow', stamp: good.stamp }))
  ok(
    'P126b 方案里明说「缺的层」会整层没了，齐全快照不多这句',
    missNote.includes('缺的层') && missNote.includes('rules') && missNote.includes('就没了') && missNoteFull === '',
    JSON.stringify({ missNote, missNoteFull }),
  )
}

// ── P123 最新那份快照坏了，不许继续拿它当「库没变」的基线 ─────────────────────
{
  const { ws: bws, db: bdb } = wsWith(2)
  const one = S.takeSnapshot({ workspace: bws, dir: '.dsh-meow', now: Date.now() })
  ok('S27 夹具：先有一份好快照', one.status === 'taken' && one.brokenNewest === undefined, JSON.stringify(one))
  // 把最新那份写成一段文本（模拟拷贝中断 / 磁盘满 / 被别的程序覆盖）
  writeFileSync(one.file, 'not a database at all', 'utf8')
  const listed = S.listSnapshots(bws)
  ok('S27b 清单当场标出 broken，不静默跳过', listed.length === 1 && listed[0].broken === true, JSON.stringify(listed.map((x) => [x.name, x.broken])))
  const again = S.takeSnapshot({ workspace: bws, dir: '.dsh-meow', now: Date.now() + 5 * 60 * 1000 })
  ok(
    'S28 坏快照当不了基线：照样存一份新的，并点名坏的那份',
    again.status === 'taken' && again.brokenNewest === listed[0].name,
    JSON.stringify(again),
  )
  const after = S.listSnapshots(bws)
  ok(
    'S28b 坏的那份留在盘上（证据不删），新的一份是好的',
    after.length === 2 && after.some((x) => x.name === listed[0].name) && after.some((x) => x.broken === false && x.bytes > 1024),
    JSON.stringify(after.map((x) => [x.name, x.broken])),
  )
  // 轮转不拿坏文件占名额：keep=1 时留下的应该是最新那份好快照，而不是因为坏份占位把好的删掉
  const bdb2 = S.takeSnapshot({ workspace: bws, dir: '.dsh-meow', keep: 1, gapMs: 0, force: true, now: Date.now() + 6 * 60 * 1000 })
  const kept = S.listSnapshots(bws)
  const healthyKept = kept.filter((x) => x.broken === false)
  ok(
    'S29 keep=1 时坏文件不占名额：好快照仍在，坏的那份也没被当成最新',
    bdb2.status === 'taken' && healthyKept.length === 1 && kept.some((x) => x.broken === true),
    JSON.stringify(kept.map((x) => [x.name, x.broken])),
  )
  // 面板：compare=false 时也要把文件头坏掉的那份标出来
  const panel = S.readSnapshotPanel({ workspace: bws, dir: '.dsh-meow', compare: false })
  ok('S30 面板不对比时也标「文件头不是 SQLite」', panel.body.includes('文件头不是 SQLite'), panel.body.split('\n').slice(-6).join(' | '))
}

// ── P480 同一秒并发强制快照：临时文件与目标文件名都不能撞 ─────────────────────
{
  const croot = mkdtempSync(join(tmpdir(), 'macro-probe-p480-'))
  const cws = join(croot, 'ws')
  mkdirSync(cws, { recursive: true })
  const cdb = join(cws, 'memory.db')
  writeFileSync(cdb, 'x')
  const barrier = join(croot, 'barrier')
  mkdirSync(barrier, { recursive: true })
  const snapUrl = pathToFileURL(join(root, 'lib', 'macro', 'snapshot.js')).href
  const childCode = (tag) => `
    import { takeSnapshot } from ${JSON.stringify(snapUrl)}
    import { existsSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const wait = new Int32Array(new SharedArrayBuffer(4))
    const meow = {
      memoryDbPath: () => ${JSON.stringify(cdb)},
      getDb: () => ({
        vacuumInto(tmp) {
          writeFileSync(join(${JSON.stringify(barrier)}, 'arrive-${tag}'), '1')
          const start = Date.now()
          while (!(existsSync(join(${JSON.stringify(barrier)}, 'arrive-a')) && existsSync(join(${JSON.stringify(barrier)}, 'arrive-b')))) {
            if (Date.now() - start > 8000) throw new Error('barrier timeout')
            Atomics.wait(wait, 0, 0, 10)
          }
          writeFileSync(tmp, 'snap-${tag}')
        },
      }),
    }
    const r = takeSnapshot({ workspace: ${JSON.stringify(cws)}, dir: '.dsh-meow', force: true, now: 1900000000000, keep: 5, meow })
    console.log(JSON.stringify({ result: r, file: r.file ?? '', status: r.status, error: r.error ?? '' }))
  `
  const run = (tag) => new Promise((resolve) => {
    const ch = spawn(process.execPath, ['--input-type=module', '-e', childCode(tag)], {
      env: { ...process.env, DSH_HOME: join(croot, 'home') },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    ch.stdout.on('data', (d) => { out += String(d) })
    ch.stderr.on('data', (d) => { err += String(d) })
    ch.on('close', (code) => {
      let json = null
      try { json = JSON.parse(out.trim().split(/\r?\n/).pop()) } catch {}
      resolve({ tag, code, json, err })
    })
  })
  const [ra, rb] = await Promise.all([run('a'), run('b')])
  const rows = [ra, rb]
  const files = rows.map((x) => x.json?.file ?? '').filter(Boolean)
  ok(
    'P480 同一秒并发强制快照都成功，且各自落到不同文件',
    rows.every((x) => x.code === 0 && x.json?.status === 'taken') &&
      files.length === 2 && new Set(files).size === 2 && files.every((f) => existsSync(f)),
    JSON.stringify(rows.map((x) => ({ tag: x.tag, code: x.code, status: x.json?.status, error: x.json?.error, file: x.json?.file, stderr: x.err.slice(-200) }))),
  )
  try { rmSync(croot, { recursive: true, force: true }) } catch {}
}

// [local-patch 2026-12-17 P485] vendor meow 的 backupMemoryDb 也不能共用固定 .bak.tmp：
// 第一次 rename 到 .bak 时重入一次 backupMemoryDb，复现两个备份互相删临时文件。
{
  const p485ws = join(tmpRoot, 'p485-ws')
  mkdirSync(join(p485ws, '.dsh-meow'), { recursive: true })
  const p485db = Meow.getDb(p485ws, '.dsh-meow')
  p485db.insert({ level: 'fact', content: 'P485 meow 备份并发样本', project: '全局' })
  const p485dir = join(p485ws, '.dsh-meow')
  const p485bak = join(p485dir, 'memory.db.bak')
  let innerOk = null
  let active = false
  const origRename = fs.renameSync
  fs.renameSync = function (src, dst) {
    const isBackupRename = String(dst) === p485bak && String(src).includes('.bak') && String(src).endsWith('.tmp')
    if (!active && isBackupRename) {
      active = true
      try {
        innerOk = Meow.backupMemoryDb(p485ws, '.dsh-meow')
      } finally {
        active = false
      }
    }
    return origRename.call(fs, src, dst)
  }
  syncBuiltinESMExports()
  let outerOk = false
  try {
    outerOk = Meow.backupMemoryDb(p485ws, '.dsh-meow')
  } finally {
    fs.renameSync = origRename
    syncBuiltinESMExports()
  }
  const tmpLeft = readdirSync(p485dir).filter((n) => n.includes('.tmp'))
  let bakRows = -1
  try {
    const chk = new DatabaseSync(p485bak)
    bakRows = Number(chk.prepare('SELECT COUNT(*) AS n FROM fact').get().n)
    chk.close()
  } catch {}
  ok(
    'P485 meow backupMemoryDb 并发备份不共用固定 .bak.tmp',
    innerOk === true && outerOk === true && bakRows === 1 && tmpLeft.length === 0,
    JSON.stringify({ innerOk, outerOk, bakRows, tmpLeft }),
  )
}

// [local-patch 2026-12-20 P687] 快照对比里的「新写的例如」同样只做展示，不能切坏 emoji。
{
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const emoji = '😀'
  const cmp = (sample) => ({ status: 'ok', snapshot: { total: 1 }, live: { total: 2 }, added: { total: 1, byLevel: { fact: 1 }, sample }, removed: { total: 0, byLevel: {} }, liveWithoutTable: { total: 0, byLevel: {} } })
  const p687a = S.compareLines(cmp([{ title: `${'甲'.repeat(23)}${emoji}标题尾巴` }])).join('\n')
  ok(
    'P687e 快照对比的新写标题在第 24 个 UTF-16 码元遇到 emoji：保留完整 emoji 再加省略号，不留下孤立高代理',
    p687a.includes(`${'甲'.repeat(23)}${emoji}…`) && !lone.test(p687a) && !p687a.includes('\uFFFD'),
    JSON.stringify({ line: p687a.split('\n').find((x) => x.includes('甲甲甲')) ?? '' }),
  )
  const p687b = S.compareLines(cmp([{ title: emoji.repeat(24) }])).join('\n')
  const p687c = S.compareLines(cmp([{ title: emoji.repeat(25) }])).join('\n')
  ok(
    'P687f 24 个 emoji（48 个 UTF-16 码元）原样保留不误截，25 个才取前 24 个加省略号',
    p687b.includes(`新写的例如：${emoji.repeat(24)}`) && !p687b.includes(`${emoji}…`) && p687c.includes(`${emoji.repeat(24)}…`) && !lone.test(p687c),
    JSON.stringify({ exactTail: p687b.slice(-5), overTail: p687c.slice(-5) }),
  )
  const p687d = S.compareLines(cmp([{ title: 'b'.repeat(24) }, { title: 'c'.repeat(25) }])).join('\n')
  ok(
    'P687g ASCII 标题正对照：24 位原样保留，25 位取前 24 位加省略号',
    p687d.includes(`新写的例如：${'b'.repeat(24)} / ${'c'.repeat(24)}…`) && !p687d.includes('c'.repeat(25)),
    p687d.split('\n').find((x) => x.includes('新写的例如')) ?? '',
  )
}

// [local-patch 2026-12-20 P729] 版本档轮转只把真正删掉的文件算作已清理；删不掉要留账，恢复后能继续清。
{
  const ws729 = mkdtempSync(join(tmpRoot, 'p729-'))
  const db729 = Meow.getDb(ws729, '.dsh-meow')
  db729.insert({ level: 'fact', content: 'P729 版本档轮转只报告实际删除的旧档', project: '全局' })
  const base729 = Date.now() - 60000
  const a729First = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: '9.1.1', now: base729 + 1000 })
  const a729Second = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: '9.1.2', now: base729 + 2000 })
  const a729Third = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: '9.1.3', now: base729 + 3000 })
  const origRm729 = fs.rmSync
  let blocked729 = 0
  fs.rmSync = function (target, options) {
    if (String(target) === a729First.file) {
      blocked729 += 1
      const err = new Error('EPERM: P729 injected old archive unlink failure')
      err.code = 'EPERM'
      throw err
    }
    return origRm729.call(this, target, options)
  }
  syncBuiltinESMExports()
  const guardLogs729 = []
  let failed729 = null
  try {
    failed729 = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: '9.1.4', now: base729 + 4000, keep: 2 })
    ok(
      'P729a 旧档删除报 EPERM：另一份仍成功清掉，但 removed 只算成功的 1 份并如实带回 1 份删除失败',
      failed729.status === 'archived' && failed729.removed === 1 && failed729.removeFailed === 1 && failed729.removeErrors?.length === 1 && String(failed729.removeErrors[0]?.file).includes('-v9.1.1.db') && String(failed729.removeErrors[0]?.error).includes('EPERM') && existsSync(a729First.file) && S.listVersionArchives(ws729).length === 3,
      JSON.stringify({ status: failed729?.status, removed: failed729?.removed, removeFailed: failed729?.removeFailed, errors: failed729?.removeErrors, oldExists: existsSync(a729First.file), count: S.listVersionArchives(ws729).length }),
    )
    for (let i = 5; i <= 13; i += 1) {
      const ready729 = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: `9.1.${i}`, now: base729 + i * 1000 })
      if (ready729.status !== 'archived') throw new Error(`P729 guard fixture archive ${i}: ${JSON.stringify(ready729)}`)
    }
    const beforeGuard729 = S.listVersionArchives(ws729).length
    const guard729 = S.createSnapshotGuard({ ctx: null, meowDir: '.dsh-meow', logger: (line) => guardLogs729.push(String(line)) })
    guard729.attempt({ agent: { session: { header: { cwd: ws729 } } } })
    const versionLog729 = guardLogs729.find((line) => line.includes('版本档已存')) ?? ''
    ok(
      'P729b 守卫已存新档但旧档没删成：日志披露 1 份删除失败、EPERM 与仍在磁盘上，不谎称清掉旧档',
      beforeGuard729 === 12 && versionLog729.includes('有 1 份旧版本档没删成') && versionLog729.includes('EPERM') && versionLog729.includes('仍在磁盘上') && !/清掉 \d+ 份更老的/.test(versionLog729) && existsSync(a729First.file),
      JSON.stringify({ beforeGuard: beforeGuard729, log: versionLog729, oldExists: existsSync(a729First.file) }),
    )
  } finally {
    fs.rmSync = origRm729
    syncBuiltinESMExports()
  }
  const beforeRecovery729 = S.listVersionArchives(ws729).length
  const recovered729 = S.archiveVersion({ workspace: ws729, dir: '.dsh-meow', version: '9.1.14', now: base729 + 30000, keep: 2 })
  const afterRecovery729 = S.listVersionArchives(ws729)
  ok(
    'P729c 解除删除故障后再归档：实际删除 12 份，失败归零，只留最近 2 份且最早旧档已不在',
    beforeRecovery729 === 13 && recovered729.status === 'archived' && recovered729.removed === 12 && recovered729.removeFailed === 0 && recovered729.removeErrors?.length === 0 && afterRecovery729.length === 2 && !existsSync(a729First.file) && !afterRecovery729.some((e) => e.name === a729First.name) && blocked729 === 2,
    JSON.stringify({ beforeRecovery: beforeRecovery729, status: recovered729.status, removed: recovered729.removed, removeFailed: recovered729.removeFailed, errors: recovered729.removeErrors, left: afterRecovery729.map((e) => e.version), oldExists: existsSync(a729First.file), blocked: blocked729 }),
  )
}

// 句柄不关，Windows 上删不掉临时目录（EPERM）；关完也可能被别的进程短暂占着，
// 重试几次就够了——清不掉临时目录不该让这一支变成失败。
Meow.closeAllDbs?.()
for (let i = 0; i < 5; i++) {
  try {
    rmSync(tmpRoot, { recursive: true, force: true })
    break
  } catch {
    await new Promise((r) => setTimeout(r, 120))
  }
}

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-snapshot：${pass}/${pass}`)
}
