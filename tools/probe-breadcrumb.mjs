#!/usr/bin/env node
/**
 * [macro-fusion 0.28.1] 崩溃面包屑 + 轮询节流 + 家目录指针护栏。
 *
 * 病根（12-02 取证）：
 *   1. 宿主以 `0x80000003` / `0xC0000005` 直接被带走，Crashpad 只能证明故障落在 `DSH NEXT.exe`
 *      本体；desktop 的内存采样器**完全不覆盖宿主进程**（pid 13124 在 166 个样本里一次没出现），
 *      于是「死前在干什么、进程多大」没有任何历史，每次崩溃只能猜。
 *   2. 星图引擎每 12s 全量重建一次（4599 条 / 28340 条关联 / 850–1718ms），活跃会话下等于常态
 *      烧 10% CPU 去重算同一张图。
 *   3. 同一天 23:38，一次 SEA/探针运行把 `<DSH_HOME>/storages/meow-memory-home.json` 写成了
 *      `E:\Temp\macro-run-…\home`（随后被删）——「库在哪」这个全局真相指向空气。
 *
 * 断言分四组：
 *   A 宿主侧面包屑（lib/core/breadcrumb.js）：格式、转义、成对、异常、心跳、轮转、绝不抛；
 *   B 星图侧（vendor/…/host/crumb.js + watchDecision 节流）：同一份路径常量、只在 refresh 进出
 *     与「该建了」时落盘、只依赖 node 内置模块（副本里跨包 import 会 404）、三档节流不饿死；
 *   C 接线：lib/index.js 真起了心跳、真把 rerank 入口包了一层、卸载时停；
 *   D 护栏：写指针必须是临时 DSH_HOME，生产目录当场拒绝，六支探针全部走护栏。
 *
 * 用法：node tools/probe-breadcrumb.mjs（挂进 check-all；只写临时目录）
 */
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, statSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { root } from './_root.mjs'
import { breadcrumbFile, makeBreadcrumbs, BREADCRUMB_REL } from '../lib/core/breadcrumb.js'
import { crumb, crumbSpan, BREADCRUMB_REL as VENDOR_REL } from '../vendor/dsh-memory-nebula/lib/host/crumb.js'
import { watchDecision, signatureVerdict, ledgerCoalesceVerdict, Nebula } from '../vendor/dsh-memory-nebula/lib/host/nebula.js'
import { writeHomePointer, assertSandboxDshHome, looksProductionDshHome } from './_home-pointer.mjs'

let pass = 0
let fail = 0
const bad = []
function ok(label, cond, extra) {
  if (cond) {
    pass++
    console.log(`PASS  ${label}`)
  } else {
    fail++
    bad.push(label)
    console.log(`FAIL  ${label}${extra ? `  ${extra}` : ''}`)
  }
}
const read = (rel) => readFileSync(join(root, rel), 'utf8')
const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [])

const tmp = mkdtempSync(join(tmpdir(), 'macro-breadcrumb-'))
const sandboxHome = join(tmp, 'sandbox-home')

// ══ A 宿主侧面包屑 ═════════════════════════════════════════════════════════
{
  const file = join(tmp, 'a', 'breadcrumbs.log')
  const b = makeBreadcrumbs({ file, tag: 'host', now: () => 1_700_000_000_000 })
  b.mark('demo', 'enter', { k: 'a b=c' })
  const ls = lines(file)
  ok('A1 mark 追加一行（不覆盖）', ls.length === 1, `lines=${ls.length}`)
  ok(
    'A2 行格式：ISO 时间 + pid + src + op + phase + rss + heap + up',
    /^\[\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z\] pid=\d+ src=host op=demo phase=enter rss=[\d.]+MB heap=[\d.]+MB up=\d+s/.test(ls[0]),
    ls[0],
  )
  ok('A3 字段值里的空格与等号被换成 _（保证一行一条）', ls[0].includes('k=a_b_c'), ls[0])

  const done = b.span('work', { n: 3 })
  done({ ok: 1 })
  const after = lines(file)
  ok(
    'A4 span 进出成对且 exit 带 ms',
    after.length === 3 && after[1].includes('op=work phase=enter') && after[1].includes('n=3') && after[2].includes('op=work phase=exit') && / ms=\d+/.test(after[2]),
    after[2],
  )

  const out = b.wrap('sync-ok', () => 42)
  ok('A5 wrap 同步成功：返回值原样、写 ok=1', out === 42 && lines(file).at(-1).includes('ok=1'), lines(file).at(-1))

  const e = new Error('boom\nsecond line')
  let same = null
  try {
    b.wrap('sync-bad', () => {
      throw e
    })
  } catch (err) {
    same = err
  }
  ok(
    'A6 wrap 同步异常：原样抛出（同一个 Error）、写 ok=0 且只记首行',
    same === e && lines(file).at(-1).includes('ok=0') && lines(file).at(-1).includes('err=boom') && !lines(file).at(-1).includes('second'),
    lines(file).at(-1),
  )

  await b.wrap('async-bad', async () => {
    throw new Error('nope')
  }).then(
    () => ok('A7 wrap 异步异常：reject 原样传回', false),
    (err) => ok('A7 wrap 异步异常：reject 原样传回 + 落 ok=0', err instanceof Error && lines(file).at(-1).includes('ok=0')),
  )

  b.heartbeat({ extra: 'x' })
  ok('A8 heartbeat 写 phase=heartbeat', lines(file).at(-1).includes('phase=heartbeat'), lines(file).at(-1))

  const before = process.listenerCount('exit')
  b.start()
  const mid = process.listenerCount('exit')
  b.start()
  ok(
    'A9 start 幂等：两次只起一份 exit 钩子',
    mid - before === 1 && process.listenerCount('exit') === mid,
    `before=${before} mid=${mid} now=${process.listenerCount('exit')}`,
  )
  ok('A10 start 落 boot 行（带 node 版本）', lines(file).some((l) => l.includes('op=host phase=boot') && l.includes('node=')), '')
  b.stop()
  ok('A11 stop 落 stop 行', lines(file).at(-1).includes('op=host phase=stop'), lines(file).at(-1))
}

// 轮转：cap 很小，写几行就该出现 .1，且新文件重新变小
{
  const file = join(tmp, 'rot', 'breadcrumbs.log')
  const b = makeBreadcrumbs({ file, cap: 120 })
  for (let i = 0; i < 6; i++) b.mark('spin', 'x', { i })
  ok('A12 超过 cap 轮转成 .1（只留一份）', existsSync(file + '.1') && statSync(file).size <= 512, `size=${existsSync(file) ? statSync(file).size : 'n/a'}`)
}

// 绝不抛：把日志指向「父级是文件」的非法路径
{
  const blocker = join(tmp, 'blocker')
  writeFileSync(blocker, 'x')
  const b = makeBreadcrumbs({ file: join(blocker, 'sub', 'breadcrumbs.log') })
  let threw = false
  try {
    b.mark('x', 'y')
    b.span('x', {})()
    b.heartbeat()
  } catch {
    threw = true
  }
  ok('A13 写不进去也绝不抛（诊断设施不许成为新的崩溃源）', threw === false)
}

// 路径常量与默认位置
{
  const old = process.env.DSH_HOME
  process.env.DSH_HOME = sandboxHome
  const f = breadcrumbFile()
  ok('A14 breadcrumbFile 跟着 DSH_HOME 走：<DSH_HOME>/macro-memory/breadcrumbs.log', f === join(sandboxHome, ...BREADCRUMB_REL), f)
  delete process.env.DSH_HOME
  const g = breadcrumbFile()
  ok('A15 没 DSH_HOME 时退回 ~/.dsh', g.endsWith(join('macro-memory', 'breadcrumbs.log')) && g.includes('.dsh'), g)
  if (old === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = old
}

// 进程级去重：同一进程里插件被装配多次也只挂一份 exit 与一份心跳
// （12-03 第一次真跑就写出了三行一模一样的 `op=host phase=exit`，同 pid / 同 up / 同毫秒）。
// 必须在**子进程**里量：本进程前面已经 start 过，钩子早挂上了，再 start 当然「新增 0」。
{
  const mod = pathToFileURL(join(root, 'lib/core/breadcrumb.js')).href
  const code = `
    const { makeBreadcrumbs } = await import(${JSON.stringify(mod)})
    const before = process.listenerCount('exit')
    const a = makeBreadcrumbs({ file: process.env.BR_FILE })
    const b = makeBreadcrumbs({ file: process.env.BR_FILE })
    a.start(); b.start(); a.start()
    process.stdout.write(String(process.listenerCount('exit') - before))
  `
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, BR_FILE: join(tmp, 'dedupe.log') },
    encoding: 'utf8',
  })
  const added = (r.stdout || '').trim()
  ok('A16 同一进程里三次 start 只挂一份 exit 钩子', added === '1', `子进程新增 ${added || '?'} 个 / ${(r.stderr || '').slice(0, 80)}`)
  const s = read('lib/core/breadcrumb.js')
  ok(
    'A17 心跳也走进程级单例（PROC.timer 门控 + stop 里按 pid 回收）',
    /if \(!PROC\.timer\) \{/.test(s) && /PROC\.pid === process\.pid/.test(s) && /PROC\.exitHooked/.test(s),
  )
}

// ══ B 星图侧 ═══════════════════════════════════════════════════════════════
{
  ok('B1 两侧写同一个文件：路径常量逐字一致', JSON.stringify(BREADCRUMB_REL) === JSON.stringify(VENDOR_REL), JSON.stringify([BREADCRUMB_REL, VENDOR_REL]))

  const old = process.env.DSH_HOME
  process.env.DSH_HOME = sandboxHome
  crumb('nebula.refresh', 'enter', { force: 1 })
  const done = crumbSpan('nebula.refresh', { force: 1 })
  done({ ok: 1, nodes: 4599 })
  const ls = lines(join(sandboxHome, 'macro-memory', 'breadcrumbs.log'))
  ok(
    'B2 vendor crumb 写 src=nebula 且字段齐全',
    ls.some((l) => l.includes('src=nebula') && l.includes('op=nebula.refresh') && l.includes('phase=enter') && l.includes('force=1')),
    ls.at(-2) || '',
  )
  ok('B3 vendor crumbSpan 的 exit 带 ms 与计数', /op=nebula\.refresh phase=exit .*force=1 .*nodes=4599 .*ms=\d+/.test(ls.at(-1)), ls.at(-1))
  if (old === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = old

  const src = read('vendor/dsh-memory-nebula/lib/host/nebula.js')
  ok('B4 refresh 进门就落 enter（crumbSpan 在 building=true 之后）', /this\.building = true[\s\S]{0,400}crumbSpan\('nebula\.refresh'/.test(src))
  ok('B5 每轮结束都落 exit（finally 里调 crumbDone，成功/失败都记）', /finally \{[\s\S]{0,300}crumbDone\(\{[\s\S]{0,300}ok: crumbOk \? 1 : 0/.test(src))
  ok('B6 失败会置 crumbOk=false（不让旧错误把成功记成失败）', /catch \(err\) \{\s*\n\s*crumbOk = false/.test(src))
  ok(
    'B7 节流默认关：NEBULA_WATCH_DEBOUNCE 门控；关着时 core 一变就建，只有账本变才攒拍（12s 巡检语义不变）',
    /const debounce = process\.env\.NEBULA_WATCH_DEBOUNCE === '1'/.test(src) &&
      /if \(!debounce\) \{/.test(src) &&
      /why: coreChanged \? 'core' : ledgerOnly \? 'ledger' : 'changed'/.test(src),
  )
  ok(
    'B7b 打开后走 watchDecision 三档（defer/build 都落面包屑，重构期可复盘）',
    /watchDecision\(\{ now: Date\.now\(\), changed, state, base, maxGap, idle \}\)/.test(src) &&
      /crumb\('nebula\.tick', 'defer'/.test(src) &&
      /crumb\('nebula\.tick', 'build'/.test(src),
  )
  ok(
    'B7c 默认路径也有自适应退避：连空转两轮后攒到 maxGap 才建（active 期 95% 重建是白烧）',
    /const WATCH_IDLE_BACKOFF = 2/.test(src) &&
      /if \(idle >= WATCH_IDLE_BACKOFF\) \{\s*\n\s*if \(!state\.pendingSince\) state\.pendingSince = Date\.now\(\)/.test(src) &&
      /crumb\('nebula\.tick', 'defer', \{ idle, waitedMs \}\)/.test(src),
  )
  ok(
    'B7d 空转计数只认「节点/边数没变」（不只是 builtAt 变了就算长东西）',
    /const grew =\s*\n\s*!prevGraph \|\| prevGraph\.nodes\.length !== graph\.nodes\.length \|\| prevGraph\.edges\.length !== graph\.edges\.length/.test(
      src,
    ) && /this\.idleBuilds = grew \? 0 : \(this\.idleBuilds \|\| 0\) \+ 1/.test(src),
  )
  const crumbSrc = read('vendor/dsh-memory-nebula/lib/host/crumb.js')
  const imports = crumbSrc.split('\n').filter((l) => l.startsWith('import ')).join('\n')
  ok(
    'B8 副本可加载：crumb.js 只 import node 内置模块（没有跨包相对路径）',
    /node:fs/.test(imports) && /node:path/.test(imports) && /node:os/.test(imports) && !/\.\.\/\.\.\/\.\.\//.test(imports),
    imports,
  )
  ok('B9 有界：vendor 侧也按 cap 轮转 .1', /BREADCRUMB_CAP/.test(crumbSrc) && /renameSync\(file, file \+ '\.1'\)/.test(crumbSrc))
}

// 节流决策：纯函数，直接把三档语义钉住
{
  const base = 12_000
  const maxGap = 30_000
  const st = { pendingSince: 0, quietTicks: 0 }
  ok('B10 首次变化先攒着（defer，不立刻全量重建）', watchDecision({ now: 1000, changed: true, state: st, base, maxGap }) === 'defer' && st.pendingSince === 1000)
  ok('B11 手停一拍就把攒下的建出来（unchanged + 有欠账 → build）', watchDecision({ now: 13_000, changed: false, state: st, base, maxGap }) === 'build')
  st.pendingSince = 0
  st.quietTicks = 0
  const seq = []
  for (let t = 20_000; t <= 60_000; t += 12_000) seq.push(watchDecision({ now: t, changed: true, state: st, base, maxGap }))
  ok('B12 一直不停笔也不饿死：连拍到 maxGap 才 build', seq.includes('build') && seq.filter((x) => x === 'build').length === 1 && seq[0] === 'defer', seq.join(','))
  st.pendingSince = 0
  st.quietTicks = 0
  ok('B13 build 之后的新变化重新攒（不是每拍重建）', watchDecision({ now: 60_000, changed: true, state: st, base, maxGap }) === 'defer')
  st.pendingSince = 0
  st.quietTicks = 3
  ok('B14 没变化也没欠账 → idle（什么都不写）', watchDecision({ now: 70_000, changed: false, state: st, base, maxGap }) === 'idle')

  // [0.28.2] 自适应退避：连续空转之后的「签名抖动」不再每拍烧 1.1 秒
  const s2 = { pendingSince: 0, quietTicks: 0 }
  ok('B15 空转不足两轮：行为与旧版一致（首次变化照常 defer，攒够 maxGap 就 build）', watchDecision({ now: 1000, changed: true, state: s2, base, maxGap, idle: 1 }) === 'defer')
  const s3 = { pendingSince: 0, quietTicks: 0 }
  ok(
    'B16 空转 ≥2 轮：签名抖了也先不建（defer），且记下待建时刻',
    watchDecision({ now: 5000, changed: true, state: s3, base, maxGap, idle: 2 }) === 'defer' && s3.pendingSince === 5000,
  )
  ok(
    'B17 空转 ≥2 轮但也攒到 maxGap：到点就建（不会饿死）',
    watchDecision({ now: 36_000, changed: true, state: s3, base, maxGap, idle: 5 }) === 'build',
  )
  const s4 = { pendingSince: 0, quietTicks: 0 }
  watchDecision({ now: 1000, changed: true, state: s4, base, maxGap, idle: 3 })
  ok(
    'B18 真长出新东西（idle 归零）：下一拍立刻恢复快速节奏，不再等 maxGap',
    watchDecision({ now: 2000, changed: false, state: s4, base, maxGap, idle: 0 }) === 'build',
  )
}

// [0.32.0] 签名判定：会话目录 mtime 每拍都在抖，但账本 ids 常常一条没加。
{
  const v = (a) => signatureVerdict(a)
  ok(
    'B19 core 变了（库 / WAL / 人工边 / 清单）→ 立刻重建',
    v({ changed: true, coreChanged: true, ledgerSig: 'g1:1', seenLedgerSig: 'g1:1' }) === 'build',
  )
  ok(
    'B20 只有会话目录抖了、账本指纹一致 → 跳过（这就是 2662 次重建风暴的出口）',
    v({ changed: true, coreChanged: false, ledgerSig: 'g7:9', seenLedgerSig: 'g7:9' }) === 'skip',
  )
  ok(
    'B21 账本内容真变了（新增 id）→ 重建',
    v({ changed: true, coreChanged: false, ledgerSig: 'g8:3', seenLedgerSig: 'g7:9' }) === 'build',
  )
  ok(
    'B22 还没记过账（冷启动 / 读盘那份没有账本）→ 宁可多算一次',
    v({ changed: true, coreChanged: false, ledgerSig: 'g1:1', seenLedgerSig: '' }) === 'build' &&
      v({ changed: true, coreChanged: false, ledgerSig: '', seenLedgerSig: 'g1:1' }) === 'build',
  )
  ok('B23 没变化时绝不给出跳过结论（避免把「没问」当成「可以省」）', v({ changed: false, coreChanged: false, ledgerSig: 'g1:1', seenLedgerSig: 'g1:1' }) === 'build')

  const neb = read('vendor/dsh-memory-nebula/lib/host/nebula.js')
  ok(
    'B24 接线：tick 先问 signatureVerdict，跳过时落面包屑并推进签名',
    /signatureVerdict\(\{\s*\n\s*changed,/.test(neb) &&
      /crumb\('nebula\.tick', 'skip', \{ why: 'sessions-mtime-only', idle \}\)/.test(neb) &&
      /this\.signature = sig\s*\n\s*crumb\('nebula\.tick', 'skip'/.test(neb),
  )
  ok(
    'B25 签名分两半：core 里剔掉会话目录项（否则判定永远只会重建）',
    /const sessionParts = \[\]/.test(neb) && /this\.coreSignature = parts\.filter\(\(p\) => !sessionParts\.includes\(p\)\)\.join\('\|'\) \+ tail/.test(neb),
  )
  ok(
    'B26 建图与读盘之后都记账（ledgerSig），下一拍才有得比',
    /this\.ledgerSig = this\.#ledgerSignature\(ledgers\)/.test(neb) && /this\.ledgerSig = this\.#ledgerSignature\(this\.ledgers\)/.test(neb),
  )
  const meowSrc = read('vendor/dsh-memory-nebula/lib/host/adapters/meow.js')
  ok(
    'B27 会话文件按 (size, mtime) 缓存解析结果（2566 个文件不再每拍全量 JSON.parse）',
    /const ledgerFileCache = new Map\(\)/.test(meowSrc) &&
      /if \(hit && hit\.stamp === stamp\) return hit\.rec/.test(meowSrc) &&
      /readSessionFileCached\(join\(sessionsDir, name\)\)/.test(meowSrc),
  )
}

// [0.32.1] 只有账本在长时攒一拍：一段对话里加十条记忆，不该换来十次 1.1 秒的全量重算。
{
  const c = (a) => ledgerCoalesceVerdict(a)
  ok('B28 库/WAL/人工边变了（core）→ 不许攒，立刻建', c({ changed: true, coreChanged: true, now: 1000, pendingSince: 0, gap: 60_000 }) === 'build')
  ok('B29 只有账本变了、窗口还没到 → 攒着（第一次先记时间）', c({ changed: true, coreChanged: false, now: 10_000, pendingSince: 0, gap: 60_000 }) === 'defer' && c({ changed: true, coreChanged: false, now: 30_000, pendingSince: 10_000, gap: 60_000 }) === 'defer')
  ok('B30 攒到窗口上限 → 建（一直不停笔也不饿死）', c({ changed: true, coreChanged: false, now: 70_000, pendingSince: 10_000, gap: 60_000 }) === 'build')
  ok('B31 gap=0 逐字退回 0.32.0（变了就建，留作对照与回滚）', c({ changed: true, coreChanged: false, now: 10_001, pendingSince: 10_000, gap: 0 }) === 'build')
  ok('B32 签名没变时不插手（交给常规分支）', c({ changed: false, coreChanged: false, now: 10_000, pendingSince: 0, gap: 60_000 }) === 'none')
  const neb = read('vendor/dsh-memory-nebula/lib/host/nebula.js')
  ok(
    'B33 接线：tick 里只有账本变才走攒拍，攒的时候落 why=ledger-coalesce',
    /const ledgerOnly = changed && !coreChanged/.test(neb) &&
      /crumb\('nebula\.tick', 'defer', \{ why: 'ledger-coalesce', waitedMs: now - state\.ledgerPendingSince \}\)/.test(neb) &&
      /const ledgerGap = Math\.max\(0, Number\(process\.env\.NEBULA_LEDGER_COALESCE_MS \?\? 60_000\) \|\| 0\)/.test(neb),
  )
  ok(
    'B34 面包屑分得清「谁改了图」：build 的 why 是 core / ledger / changed',
    /why: coreChanged \? 'core' : ledgerOnly \? 'ledger' : 'changed'/.test(neb),
  )
  ok(
    'B35 跳过与建完都要清掉攒拍计时（否则下一次账本变化会被上一轮的旧时间戳提前放行）',
    /state\.ledgerPendingSince = 0\s*\n\s*return/.test(neb) && /^\s*state\.ledgerPendingSince = 0$/m.test(neb),
  )
}

// ══ C 接线 ═════════════════════════════════════════════════════════════════
{
  const idx = read('lib/index.js')
  ok(
    'C1 lib/index.js 引入并启动宿主面包屑',
    /import \{ makeBreadcrumbs \} from '\.\/core\/breadcrumb\.js'/.test(idx) && /makeBreadcrumbs\(\{ tag: 'host' \}\)/.test(idx) && /crumbs\.start\(/.test(idx),
  )
  ok('C2 重排入口被包进面包屑（rerank.ce 在飞时死掉能看出来）', /setRerankProvider\(\(args\) => crumbs\.wrap\('rerank\.ce'/.test(idx))
  ok('C3 预加载也包了一层（onnx 起来那一刻有记录）', /crumbs\s*\n?\s*\.wrap\('rerank\.preload'/.test(idx))
  ok('C4 卸载时停心跳', /crumbs\.stop\(\)/.test(idx))
  ok('C5 没有裸的 provider 直通残留', !/setRerankProvider\(\(args\) => rerank\.provider\(args\)\)/.test(idx))
}

// ══ D 家目录指针护栏 ═══════════════════════════════════════════════════════
{
  ok('D1 looksProductionDshHome 认 D:\\dsh-home', looksProductionDshHome('D:\\dsh-home'))
  ok('D2 looksProductionDshHome 认 ~/.dsh', looksProductionDshHome(join(process.env.USERPROFILE || 'C:\\Users\\x', '.dsh')))

  let refused = ''
  try {
    assertSandboxDshHome('D:\\dsh-home')
  } catch (err) {
    refused = String(err.message)
  }
  ok('D3 生产 DSH_HOME 当场拒绝且说清办法', refused.includes('[probe-guard]') && refused.includes('MACRO_ALLOW_PROD_POINTER=1'), refused.slice(0, 80))

  const allowFile = writeHomePointer(join(tmp, 'home-a'), { dshHome: sandboxHome })
  const back = JSON.parse(readFileSync(allowFile, 'utf8'))
  ok('D4 临时 DSH_HOME 正常写指针', back.homeDir === join(tmp, 'home-a') && allowFile === join(sandboxHome, 'storages', 'meow-memory-home.json'), allowFile)

  let blocked = false
  try {
    writeHomePointer(join(tmp, 'home-b'), { dshHome: 'D:\\dsh-home' })
  } catch {
    blocked = true
  }
  ok('D5 直接写生产指针被拦下（文件没被动过）', blocked)

  const probes = ['probe-core', 'probe-mcp', 'probe-rrf', 'probe-serve', 'probe-share', 'probe-ui']
  const raw = probes.filter((f) => /writeFileSync\(\s*join\(process\.env\.DSH_HOME, 'storages', 'meow-memory-home\.json'\)/.test(read(`tools/${f}.mjs`)))
  ok('D6 六支探针里没有裸写指针的残留', raw.length === 0, raw.join(','))
  const guarded = probes.filter((f) => read(`tools/${f}.mjs`).includes("from './_home-pointer.mjs'") && read(`tools/${f}.mjs`).includes('writeHomePointer('))
  ok('D7 六支探针全部走护栏（import + 调用）', guarded.length === probes.length, `guarded=${guarded.length}/${probes.length}`)

  // D8：spawn 出去的子进程同样是「写指针 + 写面包屑」的当事人。probe-sea 起的是打包产物，
  // 它启动时会按 DSH_HOME 写指针与面包屑——不传沙箱 DSH_HOME，生产文件就被写成临时路径。
  const sea = read('tools/probe-sea.mjs')
  const bothSpawns = sea.split('spawn(').length - 1 + (sea.split('spawnSync(').length - 1)
  const envPinned = (sea.match(/DSH_HOME: /g) || []).length
  ok('D8 probe-sea 的每个子进程都钉住沙箱 DSH_HOME（指针与面包屑不外溢）', envPinned >= 2 && bothSpawns >= 2, `env 钉住 ${envPinned} 处 / spawn 共 ${bothSpawns} 处`)
}

// ══ E 端到端：真库 + 真会话账本（0.32.0 那场重建风暴只有跑一遍才认得出来）══════
{
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const eRoots = join(tmp, 'e-roots')
  const ws = join(eRoots, 'ws')
  const meowDir = join(ws, '.dsh-meow')
  const sessions = join(meowDir, 'sessions')
  mkdirSync(sessions, { recursive: true })
  const db = new DatabaseSync(join(meowDir, 'memory.db'))
  db.exec(
    'CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, title TEXT, content TEXT, project TEXT, keywords TEXT, importance INTEGER, created_at INTEGER, updated_at INTEGER, last_accessed_at INTEGER)',
  )
  const t0 = Date.now()
  for (const id of ['m1', 'm2', 'm3']) {
    db.prepare('INSERT INTO fact VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, 'active', '标题' + id, '内容' + id, 'proj', 'k1,k2', 1, t0, t0, t0)
  }
  db.close()
  const sessFile = join(sessions, 's1.json')
  writeFileSync(sessFile, JSON.stringify({ injected: ['m1', 'm2'], searched: ['m1', 'm3'] }), 'utf8')

  // 面包屑与缓存目录都落在沙箱家目录里：E 段跑完不留痕。
  process.env.DSH_HOME = sandboxHome
  const nb = new Nebula({ roots: [eRoots], log: () => {} })
  await nb.refresh({ force: true })
  const ids = new Set(nb.graph.nodes.map((n) => String(n.uid || n.id).split(':').pop()))
  ok('E1 真库能建图（造的三条记忆都在图里）', ['m1', 'm2', 'm3'].every((x) => ids.has(x)), `nodes=${nb.graph.nodes.length} ids=${[...ids].join(',')}`)
  ok('E2 建图时记下了账本指纹', typeof nb.ledgerSig === 'string' && /^g[1-9]\d*:-?\d+$/.test(nb.ledgerSig), nb.ledgerSig)
  ok('E3 core 签名里不含会话目录项（否则跳过永远不成立）', !/\bs\d+:\d+/.test(nb.coreSignature))

  const builtSig = nb.signature
  const builtAt = nb.lastRefresh?.at
  const future = new Date(Date.now() + 30_000)
  utimesSync(sessFile, future, future)
  ok('E4 只动会话 mtime：签名确实变了（风暴的入口就在这里）', nb.computeSignature() !== builtSig)

  nb.startWatching(4000)
  await sleep(4700)
  nb.stopWatching()
  ok(
    'E5 心跳一拍：账本内容没变 → 不重建（lastRefresh 还停在建图那一次）',
    nb.lastRefresh?.at === builtAt,
    `at=${nb.lastRefresh?.at} builtAt=${builtAt}`,
  )
  ok('E6 跳过后签名被推进（同一件事不会每拍重判）', nb.signature !== builtSig)

  const seenSig = nb.ledgerSig
  writeFileSync(sessFile, JSON.stringify({ injected: ['m1', 'm2', 'm3'], searched: ['m1', 'm3'] }), 'utf8')
  await nb.refresh({ force: true })
  ok('E7 账本真变了：重建并换掉指纹（跳过不等于永久闭眼）', nb.ledgerSig !== seenSig, `${seenSig} → ${nb.ledgerSig}`)

  // [0.32.1] 账本真长了一条 id —— 这是「真变化」，但一段对话里会变几十次，先攒一拍。
  const beforeCoalesce = nb.lastRefresh?.at
  writeFileSync(sessFile, JSON.stringify({ injected: ['m1', 'm2', 'm3'], searched: ['m2', 'm3'] }), 'utf8')
  nb.startWatching(4000)
  await sleep(4700)
  nb.stopWatching()
  ok(
    'E8 只有账本在长时攒一拍：心跳一拍不重建（窗口默认 60s）',
    nb.lastRefresh?.at === beforeCoalesce,
    `at=${nb.lastRefresh?.at} before=${beforeCoalesce}`,
  )
  const crumbs = readFileSync(join(sandboxHome, 'macro-memory', 'breadcrumbs.log'), 'utf8')
  ok(
    'E9 面包屑写清是「攒拍」而不是「没变化」（否则线上分不清省了还是瞎了）',
    /op=nebula\.tick phase=defer .*why=ledger-coalesce/.test(crumbs),
  )
}

console.log('')
console.log(`ALL ${fail === 0 ? 'PASS' : 'FAIL'}（${pass}/${pass + fail}）`)
if (fail > 0) {
  console.log('失败：')
  for (const b of bad) console.log(' - ' + b)
  process.exitCode = 1
}
