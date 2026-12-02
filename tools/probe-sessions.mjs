/**
 * 探针：会话账的占地与回收（0.27.0）。
 *
 * 为什么要有这一支：`.dsh-meow/sessions/` 只进不出（实测 2,566 个文件 / 797.9 KB），
 * 备份、同步、列目录都跟着慢，而没有任何一处会删它。0.27.0 给了「算一遍」与「挪一批」，
 * 但这两件事的风险不对称——算错了只是数字难看，挪错了是文件不见。所以这一支只守四件事：
 *
 *  - **算得对**：只认 `*.json`、只认普通文件；目录/子目录/别的扩展名一个都不算进去；
 *  - **守得住**：24 小时内一律不动；保留是并集（够新 或 够近），不是交集；
 *  - **动得少**：默认只算不动；`apply` 只动调用方交来的名字，越界名字（`../x.json`）直接拒；
 *  - **退得回**：挪进 `sessions-archive/<时间戳>/`，源目录少几个、归档就多几个，字节对得上；
 *    同名先到的不会被盖掉，而是加 `-1` 后缀。
 *
 * 另有两处接线断言（S11/S12）：面板真的把这段话说出来，且「没说 apply」时一个文件都没动。
 */
import { root } from './_root.mjs'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tmpRoot = mkdtempSync(join(tmpdir(), 'macro-probe-sessions-'))
process.env.DSH_HOME = join(tmpRoot, 'home')

const R = await import(pathToFileURL(join(root, 'lib', 'macro', 'reclaim.js')).href)
const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'snapshot.js')).href)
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

/** 一个只有 `.dsh-meow/sessions/` 的工作区。 */
function wsWithSessions() {
  const ws = mkdtempSync(join(tmpRoot, 'ws-'))
  const dir = join(ws, '.dsh-meow', 'sessions')
  mkdirSync(dir, { recursive: true })
  return { ws, dir }
}

/** 写一份会话账，并把 mtime 调到 `ago` 毫秒之前。 */
function seed(dir, name, { size = 40, ago = 0 } = {}) {
  const file = join(dir, name)
  writeFileSync(file, 'x'.repeat(size), 'utf8')
  const at = (Date.now() - ago) / 1000
  utimesSync(file, at, at)
  return file
}

// ── S1–S3 只看该看的：路径状态与文件类型 ─────────────────────────────────
{
  const miss = R.planSessionPrune({ root: join(tmpRoot, 'nope-' + Date.now()) })
  ok('S1 目录还不存在 → no-dir（不是 error），文本说「0 个文件」', miss.status === 'no-dir' && R.reclaimText(miss).includes('0 个文件'), miss.status)
  const nows = R.planSessionPrune({ root: '   ' })
  ok('S2 拿不到工作区 → no-workspace，文本说「没统计」', nows.status === 'no-workspace' && R.reclaimText(nows).includes('没统计'), nows.status)

  const { dir } = wsWithSessions()
  seed(dir, 'a.json', { ago: 1000 })
  seed(dir, 'b.txt', { ago: 1000 })
  seed(dir, 'c.db', { ago: 1000 })
  mkdirSync(join(dir, 'sub.json'), { recursive: true })
  const p = R.planSessionPrune({ root: dir })
  ok('S3 只认 *.json 且只认文件：一个 .txt、一个 .db、一个同名目录都不算', p.scanned === 1 && p.move.length === 0, `scanned=${p.scanned} bytes=${p.bytes}`)
}

// ── S4–S6 保留规则：并集 + 24 小时保护 ───────────────────────────────────
{
  const { dir } = wsWithSessions()
  for (const [i, name] of ['n1.json', 'n2.json', 'n3.json'].entries()) seed(dir, name, { ago: i * 60 * 1000 })
  const fresh = R.planSessionPrune({ root: dir, keepDays: 0, maxFiles: 0 })
  ok('S4 keepDays=0 且 maxFiles=0，但都是 24 小时内 → 一个都不挪', fresh.move.length === 0 && fresh.keep === 3, `move=${fresh.move.length}`)

  const old = wsWithSessions()
  seed(old.dir, 'o1.json', { ago: 50 * HOUR })
  seed(old.dir, 'o2.json', { ago: 49 * HOUR })
  seed(old.dir, 'o3.json', { ago: 48 * HOUR })
  const p = R.planSessionPrune({ root: old.dir, keepDays: 0, maxFiles: 2 })
  ok(
    'S5 三天前的那批 + maxFiles=2 → 只挪最老的一个，而且从最老开始',
    p.move.length === 1 && p.move[0].name === 'o1.json',
    p.move.map((x) => x.name).join(','),
  )

  const union = wsWithSessions()
  seed(union.dir, 'aged-but-recent.json', { ago: 50 * HOUR })
  seed(union.dir, 'other.json', { ago: 51 * HOUR })
  const pu = R.planSessionPrune({ root: union.dir, keepDays: 0, maxFiles: 1 })
  ok(
    'S6 保留是并集：最老的那个只要落在「最近 maxFiles 个」里就不挪',
    pu.move.length === 1 && pu.move[0].name === 'other.json',
    pu.move.map((x) => x.name).join(','),
  )
}

// ── S7–S10 真的挪：少几个、多几个、重名不盖、越界拒绝 ────────────────────
{
  const { ws, dir } = wsWithSessions()
  seed(dir, 'a.json', { ago: 50 * HOUR, size: 100 })
  seed(dir, 'b.json', { ago: 49 * HOUR, size: 200 })
  const plan = R.planSessionPrune({ root: dir, keepDays: 0, maxFiles: 0 })
  const archive = R.sessionsArchiveRoot(ws, '.dsh-meow')
  const applied = R.applySessionPrune({ root: dir, archiveRoot: archive, names: plan.move.map((x) => x.name) })
  ok(
    'S7 apply 之后：源目录 0 个、归档 2 个，挪走的字节等于两家之和',
    applied.moved === 2 &&
      applied.bytes === 300 &&
      readdirSync(dir).length === 0 &&
      readdirSync(archive).length === 2 &&
      statSync(join(archive, 'a.json')).size === 100,
    `moved=${applied.moved} bytes=${applied.bytes}`,
  )
  ok('S8 面板在「挪完」时说清挪不是删', R.reclaimText(plan, { applied }).includes('挪不是删'), '')

  const dup = wsWithSessions()
  seed(dup.dir, 'same.json', { ago: 50 * HOUR })
  const dupArchive = R.sessionsArchiveRoot(dup.ws, '.dsh-meow')
  mkdirSync(dupArchive, { recursive: true })
  writeFileSync(join(dupArchive, 'same.json'), 'older', 'utf8')
  const ad = R.applySessionPrune({ root: dup.dir, archiveRoot: dupArchive, names: ['same.json'] })
  ok(
    'S9 归档里已有同名 → 加 -1 后缀，谁也不覆盖',
    ad.moved === 1 && existsSync(join(dupArchive, 'same.json')) && existsSync(join(dupArchive, 'same-1.json')),
    readdirSync(dupArchive).join(','),
  )

  const escDir = join(tmpRoot, 'never-' + Date.now())
  const esc = R.applySessionPrune({ root: dir, archiveRoot: archive, names: ['../escape.json', 'no-such.json'] })
  ok(
    'S10 名字里带分隔符一律不动（记 bad-name），不存在的记跳过',
    esc.errors.some((e) => e.startsWith('bad-name')) && esc.moved === 0 && esc.skipped === 1,
    esc.errors.join('；'),
  )

  const nodir = R.applySessionPrune({ root: dir, archiveRoot: escDir, names: [] })
  ok('S11 空清单：一个不动，也不白建归档目录', nodir.moved === 0 && nodir.errors.length === 0 && !existsSync(escDir), '')
}

// ── S12–S15 接线：面板说出来、没说 apply 就一个不动 ──────────────────────
{
  const { ws, dir } = wsWithSessions()
  // 「可收」在默认规则下需要两件事同时成立：超过 14 天，且不在「最近 500 个」里。
  // 所以先铺 500 个新鲜账（占满 maxFiles），再放 2 个 20 天前的老账——它们必然落在 500 之外。
  seed(dir, 'old-a.json', { ago: 20 * 24 * HOUR, size: 64 })
  seed(dir, 'old-b.json', { ago: 20 * 24 * HOUR + 1000, size: 32 })
  for (let i = 0; i < 500; i++) seed(dir, `qs-${i}.json`, { ago: (i + 1) * 1000, size: 8 })
  const admin = createAdmin({
    flow: { flushNow: async () => ({}) },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: {},
    meowDir: () => '.dsh-meow',
  })
  const exec = { agent: { session: { header: { cwd: ws } } } }

  const dry = await admin.execute({ action: 'snapshot' }, exec)
  const dryText = String(dry ?? '')
  ok(
    'S12 面板把会话账摆出来（个数、规则、可收几个）',
    dryText.includes('会话账：') && dryText.includes('规则：最近') && dryText.includes('可收：2 个'),
    dryText.split('\n').filter((l) => l.includes('会话账') || l.includes('可收')).join(' | ').slice(0, 180),
  )
  ok(
    'S13 没说 apply → 一个文件都没动（默认只算不动）',
    existsSync(join(dir, 'old-a.json')) && readdirSync(dir).length === 502,
    String(readdirSync(dir).length),
  )

  const wet = await admin.execute({ action: 'snapshot', apply: true }, exec)
  const wetText = String(wet ?? '')
  const arch = join(ws, '.dsh-meow', 'sessions-archive')
  const stamps = existsSync(arch) ? readdirSync(arch) : []
  const inner = stamps.length === 1 ? readdirSync(join(arch, stamps[0])) : []
  ok(
    'S14 apply=true 之后：两本老账挪进 sessions-archive/<时间戳>/，近 500 份原地不动',
    !existsSync(join(dir, 'old-a.json')) &&
      existsSync(join(dir, 'qs-0.json')) &&
      readdirSync(dir).length === 500 &&
      stamps.length === 1 &&
      inner.length === 2 &&
      wetText.includes('已经挪走'),
    `dir=${readdirSync(dir).length} stamps=${stamps.length} inner=${inner.join(',')}`,
  )
  ok(
    'S15 挪走这件事在抬头（note）里也说了一遍，不用往下翻正文',
    /会话账这次挪走 2 个/.test(wetText),
    '',
  )
}

// ── S16–S17 参数与口径 ───────────────────────────────────────────────────
{
  const { dir } = wsWithSessions()
  seed(dir, 'qs-1.json')
  seed(dir, 'sf-1.json')
  seed(dir, 'noprefix.json')
  const p = R.planSessionPrune({ root: dir })
  const g = p.groups
  ok(
    'S16 分组按「-」前缀统计，没有前缀的归 other',
    g['qs'] === 1 && g['sf'] === 1 && g['other'] === 1,
    JSON.stringify(g),
  )
  ok('S17 默认只留 3 份快照（0.27.0 从 7 收紧）', S.SNAPSHOT_KEEP === 3, String(S.SNAPSHOT_KEEP))
  ok(
    'S18 默认保留口径写死在面板里：14 天 / 500 个',
    R.SESSIONS_KEEP_DAYS === 14 && R.SESSIONS_MAX_FILES === 500,
    `${R.SESSIONS_KEEP_DAYS} / ${R.SESSIONS_MAX_FILES}`,
  )
}

try {
  rmSync(tmpRoot, { recursive: true, force: true })
} catch {
  /* Windows 上偶发占用，删不掉不影响结论 */
}

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-sessions（${pass}/${pass}）`)
}
