/**
 * 探针：快照四门的 CLI 形态（0.16.0 / W2）
 *
 * 为什么要有这一支：`snapshot.js` 那一层早就有 20 条断言（probe-snapshot），
 * 但它守的是**函数**。W2 要给外面开四道门（`macro-memory snapshot list|now|diff|restore`），
 * 门是可以开错的：参数认错、认错快照、dry-run 却写了盘、`--apply` 太松就动了活库。
 * 所以这一支一律**真起子进程**跑 CLI，不 import 函数——函数对而命令错，是这一支要抓的病。
 *
 * 三条硬口径：
 *  1) `restore` 不带 `--apply` 时**一个字节都不写**（库文件 mtime + 内容 sha 双证）；
 *  2) 裸 `--apply` 与 `--apply --yes` 一律拒绝（exit≠0），且不许因为拒了就把方案也吞掉；
 *  3) `--apply=<stamp>` 只认 `list` 印出来的那一串，抄错一位就 exit≠0，对上也不覆盖活库。
 *
 * 隔离：每个用例自己 mkdtemp 一份 `DSH_HOME`，既给子进程 env，也写回本进程——
 * 只在子进程 env 里设，会让探针自己和 CLI 算出两个不同的快照根（这个坑 2026-11-28 踩过）。
 */
import { root } from './_root.mjs'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const bin = join(root, 'bin', 'macro-memory.mjs')
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'snapshot.js')).href)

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

const made = []
function sandbox(tag = 'cli') {
  const home = mkdtempSync(join(tmpdir(), `macro-cli-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-cli-${tag}-ws-`))
  made.push(home, ws)
  // 关键：**两个进程都要认这份 home**。只写进子进程 env，本进程里的 snapshotDir()
  // 还会算到 D:\dsh-home\macro-memory 去，于是「CLI 说存了、探针说没有」。
  process.env.DSH_HOME = home
  return { home, ws }
}

/** 真起子进程跑 CLI；返回 {code, text}，不抛。 */
function run(ctx, argv) {
  const env = { ...process.env, DSH_HOME: ctx.home, MACRO_MEMORY_WORKSPACE: ctx.ws }
  try {
    const text = execFileSync(process.execPath, [bin, ...argv, '--cwd', ctx.ws, '--no-nebula'], {
      encoding: 'utf8',
      env,
      timeout: 120000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, text }
  } catch (e) {
    return { code: e.status ?? -1, text: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}

/** 先在**本进程**里把库建起来（CLI 的 remember 一次一条太慢，也不测它）。 */
function seed(ctx, rows) {
  const db = Meow.getDb(ctx.ws, '.dsh-meow')
  for (let i = 0; i < rows; i++) db.insert({ level: 'fact', content: `CLI 四门样本第 ${i} 条：${'正文'.repeat(20)}`, project: '全局' })
  Meow.closeAllDbs?.()
}

function fingerprint(ctx) {
  const p = join(ctx.ws, '.dsh-meow', 'memory.db')
  try {
    const buf = readFileSync(p)
    return { exists: true, mtime: statSync(p).mtimeMs, sha: createHash('sha256').update(buf).digest('hex').slice(0, 16) }
  } catch {
    return { exists: false, mtime: 0, sha: '-' }
  }
}

// ── C1 没有库 / 没有快照：四门各自要有话说，而不是抛栈 ──────────────────────
{
  const ctx = sandbox('empty', 0)
  const list = run(ctx, ['snapshot', 'list'])
  ok('C1 空工作区 `snapshot list` 正常退出并说「没有快照」', list.code === 0 && /没有|一份/.test(list.text), `${list.code} ${list.text.split('\n')[0]}`)
  const diff = run(ctx, ['snapshot', 'diff'])
  // 「抛栈没有」不靠正则认栈帧（正则里的裸词会撞上 probe-tools 的自由变量探测），
  // 靠两条更硬的：有没有 `Error:` / `    at ` 开头的行、以及正文是不是那句设计好的话。
  const stackLines = diff.text.split('\n').filter((l) => l.trim().startsWith('Error:') || /^\s{4}\S+\s+\(?file:/.test(l))
  ok(
    'C2 空工作区 `snapshot diff` 不抛栈，明说「一份快照都没有——没有可比的」并 exit≠0',
    diff.code !== 0 && diff.text.includes('没有可比的') && stackLines.length === 0,
    `${diff.code} ${diff.text.split('\n')[0]}`,
  )
  const rest = run(ctx, ['snapshot', 'restore', 'memory-20200101-000000.db'])
  ok('C3 空工作区 `snapshot restore` 认不出快照 → exit≠0 且不吞理由', rest.code !== 0 && rest.text.trim().length > 0, String(rest.code))
}

// ── C4 `snapshot now` 真存，`list` 念得出来，且行里有可抄的 stamp ────────────
const ctx = sandbox('main', 3)
seed(ctx, 3)
const before = fingerprint(ctx)
const now = run(ctx, ['snapshot', 'now'])
ok('C4 `snapshot now` 退出 0 且报出存了 1 份', now.code === 0 && /已存|存了/.test(now.text), `${now.code} ${now.text.split('\n')[0]}`)
const snaps = S.listSnapshots(ctx.ws)
ok('C5 快照真落在 DSH_HOME 下、不在工作区里', snaps.length === 1 && snaps[0].file.startsWith(ctx.home) && !snaps[0].file.includes(join(ctx.ws, '.dsh-meow')), snaps[0]?.file ?? 'none')
const stamp = snaps[0]?.name ?? ''
const afterNow = fingerprint(ctx)
ok('C6 `now` 只读活库、不改它（sha 与 mtime 都不变）', afterNow.sha === before.sha && afterNow.mtime === before.mtime, `${before.sha} → ${afterNow.sha}`)

const list = run(ctx, ['snapshot', 'list'])
ok(
  'C7 `snapshot list` 印出份数、文件名与「与最新快照一致」的对比行',
  list.code === 0 && list.text.includes(stamp) && /一致|条/.test(list.text),
  `${list.code}`,
)
const listJson = run(ctx, ['snapshot', 'list', '--json'])
let parsed = null
try {
  parsed = JSON.parse(listJson.text)
} catch {
  parsed = null
}
ok(
  'C8 `snapshot list --json` 是能 parse 的对象（count/keep/items/compare），items 里那份就是盘上那份',
  parsed !== null &&
    parsed.count === 1 &&
    parsed.keep === S.SNAPSHOT_KEEP &&
    Array.isArray(parsed.items) &&
    parsed.items[0]?.name === stamp &&
    parsed.compare !== null,
  listJson.text.slice(0, 60),
)

// ── C9 库变了才看得出 diff；没变就说没变 ────────────────────────────────────
const sameDiff = run(ctx, ['snapshot', 'diff'])
ok('C9 库没变时 `diff` 说「没有新写、也没丢」而不是空输出', sameDiff.code === 0 && /没有|一致|0 条/.test(sameDiff.text), sameDiff.text.split('\n')[0])
{
  const db = Meow.getDb(ctx.ws, '.dsh-meow')
  db.insert({ level: 'lesson', content: '快照之后新写的一条，用来验 diff 方向', project: '全局' })
  Meow.closeAllDbs?.()
}
const moved = run(ctx, ['snapshot', 'diff'])
ok(
  'C10 写入一条后 `diff` 报「现库 4 条、新写 1 条」，方向不反（不是报丢了 1 条）',
  moved.code === 0 && /新写\s*1/.test(moved.text) && /4 条/.test(moved.text),
  moved.text.split('\n')[0],
)
const byStamp = run(ctx, ['snapshot', 'diff', stamp])
ok('C11 `diff <stamp>` 用同一份快照给出同样的方向', byStamp.code === 0 && /新写\s*1/.test(byStamp.text), byStamp.text.split('\n')[0])

// ── C12 restore 的三种 --apply 形态，逐条守死 ──────────────────────────────
const liveBefore = fingerprint(ctx)
const dry = run(ctx, ['snapshot', 'restore', stamp])
ok(
  'C12 `restore <stamp>` 不给 --apply：印完整方案（含会先删 -wal/-shm 与现成脚本行）',
  dry.code === 0 && /还原方案/.test(dry.text) && /memory\.db-wal/.test(dry.text) && /restore-live-db\.mjs/.test(dry.text),
  String(dry.code),
)
const liveAfterDry = fingerprint(ctx)
ok(
  'C13 dry-run 一个字节都不写：库 sha 与 mtime 都不变',
  liveAfterDry.sha === liveBefore.sha && liveAfterDry.mtime === liveBefore.mtime,
  `${liveBefore.sha} → ${liveAfterDry.sha}`,
)
ok('C14 dry-run 也不多存一份快照、不删旧的', S.listSnapshots(ctx.ws).length === 1)

const bare = run(ctx, ['snapshot', 'restore', stamp, '--apply'])
ok(
  'C15 裸 `--apply` 被拒：exit≠0，且反对理由里点了「不接受裸」',
  bare.code !== 0 && /不接受裸/.test(bare.text),
  `${bare.code} ${bare.text.split('\n')[0]}`,
)
const bareYes = run(ctx, ['snapshot', 'restore', stamp, '--apply', '--yes'])
ok('C16 裸 `--apply --yes` 同样被拒（不接受拿 --yes 当确认）', bareYes.code !== 0 && !/本进程到此为止/.test(bareYes.text), String(bareYes.code))

const wrong = run(ctx, ['snapshot', 'restore', stamp, '--apply=memory-19990101-000000.db'])
ok('C17 `--apply=<抄错的 stamp>` 被拒：exit≠0 而且把现有清单列出来', wrong.code !== 0 && wrong.text.includes(stamp), String(wrong.code))

const right = run(ctx, ['snapshot', 'restore', stamp, `--apply=${stamp}`])
ok(
  'C18 `--apply=<stamp>` 对上：exit 0，明说「覆盖活库不在这里做」并指向 restore-live-db',
  right.code === 0 && /不在这里做/.test(right.text) && /restore-live-db\.mjs/.test(right.text),
  String(right.code),
)
const liveAfterApply = fingerprint(ctx)
ok(
  'C19 连 `--apply=<stamp>` 都不动活库（CLI 只算方案，覆盖交给有人看着的脚本）',
  liveAfterApply.sha === liveBefore.sha && liveAfterApply.mtime === liveBefore.mtime,
  `${liveBefore.sha} → ${liveAfterApply.sha}`,
)

// ── C20 空 stamp：不能默认「退最新那份」，必须让人点名 ──────────────────────
const noStamp = run(ctx, ['snapshot', 'restore'])
ok(
  'C20 `restore` 不给 stamp：exit≠0，且把可选的清单与示例一起给出来',
  noStamp.code !== 0 && noStamp.text.includes(stamp) && /restore/.test(noStamp.text),
  String(noStamp.code),
)
// 强断言：空 stamp **绝不能**滑进「出方案」或「真做」——只断言 exit≠0 不够，
// 一条后面再撞上别的出口的路径照样能给非零退出码（M52 就是这么漏的）。
ok(
  'C20b 空 stamp 不许出还原方案、更不许走到 --apply 那个出口',
  !/还原方案/.test(noStamp.text) && !/不在这里做/.test(noStamp.text) && /要指定退哪一份/.test(noStamp.text),
  noStamp.text.split('\n')[0],
)

// ── C21 抗手滑：文件名 / 全路径 / 只写时间戳，三种抄法都认 ────────────────────
const byPath = run(ctx, ['snapshot', 'diff', snaps[0].file])
ok('C21 `diff <全路径>` 也认（把路径剥成 14 位数字再比）', byPath.code === 0 && /新写\s*1/.test(byPath.text), String(byPath.code))
const bareStamp = stamp.replace(/^memory-/, '').replace(/\.db$/, '')
const byBare = run(ctx, ['snapshot', 'diff', bareStamp])
ok(
  'C21b `diff <20261128-102347>`（只写时间戳、去掉 memory- 与 .db）同样认',
  byBare.code === 0 && /新写\s*1/.test(byBare.text),
  `${bareStamp} → ${byBare.code}`,
)
// 反证：这几种写法要是都「反正认不出、反正 exit 1」，上面两条就测不出东西——
// 所以必须有一条真认不出的做对照，且它的报错**不是**空手那种话术。
// 踩过一次：原先用「秒位倒序」造错，可时间戳常常以 `00` 结尾，`00` 倒过来还是 `00`，
// 变形是恒等的——「抄错一位」压根没抄错，CLI 正确地认了出来，判据反而红。
// 现在改成把秒两位换成 `99`：`:99` 不可能是真实秒数，一定认不出。
const mangled = stamp.replace(/(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})\d{2}/, '$1$2$3-$4$599')
if (mangled === stamp) throw new Error(`C22 的变形没生效（stamp=${stamp}）——判据会变成假绿`)
const byMangled = run(ctx, ['snapshot', 'diff', mangled])
ok(
  'C22 抄错一位 → 认不出，且报的是「盘上没有对得上」而不是「一份都没有」',
  byMangled.code !== 0 && /盘上没有对得上/.test(byMangled.text) && !/一份快照都没有/.test(byMangled.text),
  `${mangled} → ${byMangled.code} ${byMangled.text.split('\n')[0]}`,
)

// ── C23 帮助文本里要有四门，不然用户根本找不到 ─────────────────────────────
const help = run(ctx, ['help'])
ok(
  'C23 `help` 里有 snapshot 四门（list / now / diff / restore）',
  /snapshot/.test(help.text) && /restore/.test(help.text) && /--apply=/.test(help.text),
  String(help.code),
)

// ── C24 隔离自检：两个 DSH_HOME 之间互不串门 ────────────────────────────────
{
  const other = sandbox('other', 0)
  const otherList = run(other, ['snapshot', 'list'])
  ok('C24 另开一个 DSH_HOME → 看不到上面那份快照（隔离真的成立）', !otherList.text.includes(stamp) && otherList.code === 0)
}

Meow.closeAllDbs?.()

// ── C25–C28 假现场：doctor 那四条的判定函数，喂假事实时必须各自报对 ────────────
// 这一组不跑 CLI：判据是纯函数，直接喂「四种假现场」的事实。
// 之所以放在这一支而不是新开一支：它们是同一件事的两端——W2 要「四种假现场各自报对」，
// CLI 那端管「能不能退回去」，这端管「退之前有没有人提醒你」。
{
  const fakes = await import(pathToFileURL(join(root, 'lib', 'macro', 'fakesites.js')).href)

  // ① 空库：三态必须分开。最关键的是「有历史 WAL 的 0 条」判 FAIL——
  //    那是「曾经有东西、现在没了」的形状，按 WARN 放过就是等它继续被写。
  const e1 = fakes.judgeEmptyDb({ exists: true, total: 0, walBytes: 0, dirExists: true })
  const e2 = fakes.judgeEmptyDb({ exists: true, total: 0, walBytes: 4096, dirExists: true })
  const e3 = fakes.judgeEmptyDb({ exists: true, total: 12, walBytes: 4096, dirExists: true })
  ok(
    'C25 空库三态分开：全新空库 WARN、有历史 WAL 的 0 条 FAIL、有数据 PASS',
    e1.level === 'WARN' && e2.level === 'FAIL' && e3.level === 'PASS',
    `${e1.level}/${e2.level}/${e3.level}`,
  )

  // ② 版本漂移：只有「不相等」才 FAIL，缺值不许判红（单进程直连本来就没有两个口）。
  const v1 = fakes.judgeVersionDrift({ write: '0.16.0', read: '0.16.0' })
  const v2 = fakes.judgeVersionDrift({ write: '0.16.0', read: '0.15.0' })
  const v3 = fakes.judgeVersionDrift({ write: null, read: null })
  ok(
    'C26 版本漂移：同版 PASS、不同版 FAIL、两边都缺值 PASS（别把「没有两个口」判成故障）',
    v1.level === 'PASS' && v2.level === 'FAIL' && v3.level === 'PASS',
    `${v1.level}/${v2.level}/${v3.level}`,
  )

  // ③ 配置未生效：只有「磁盘比载入的新」才 WARN；同秒不算（写盘读盘常常同秒）。
  const c1 = fakes.judgeConfigStale({ diskMtimeMs: 2_000_000, loadedMtimeMs: 2_000_000 })
  const c2 = fakes.judgeConfigStale({ diskMtimeMs: 2_003_000, loadedMtimeMs: 2_000_000 })
  const c3 = fakes.judgeConfigStale({ diskMtimeMs: null, loadedMtimeMs: null })
  ok(
    'C27 配置未生效：同秒 PASS、磁盘更新 WARN、没有配置 PASS',
    c1.level === 'PASS' && c2.level === 'WARN' && c3.level === 'PASS',
    `${c1.level}/${c2.level}/${c3.level}`,
  )

  // ④ MCP 工作区：三种「像有人在用」的凭据命中任一就 PASS；都不命中才 WARN，且只警告不改行为。
  const m1 = fakes.judgeMcpWorkspace({ workspace: 'E:\\proj', isGit: true })
  const m2 = fakes.judgeMcpWorkspace({ workspace: 'E:\\proj', hasDocs: true })
  const m3 = fakes.judgeMcpWorkspace({ workspace: 'C:\\Windows\\System32' })
  ok(
    'C28 MCP 工作区：是 git 仓库或含 docs/ 的放行，两样都没有的 WARN 并点出 process.cwd() 这个来路',
    m1.level === 'PASS' && m2.level === 'PASS' && m3.level === 'WARN' && m3.why.includes('process.cwd()'),
    `${m1.level}/${m2.level}/${m3.level}`,
  )
}

for (const dir of made) {
  for (let i = 0; i < 5; i++) {
    try {
      rmSync(dir, { recursive: true, force: true })
      break
    } catch {
      await new Promise((r) => setTimeout(r, 120))
    }
  }
}

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-snapshot-cli：${pass}/${pass}`)
}
