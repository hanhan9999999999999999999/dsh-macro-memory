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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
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

  const full = wsWithSessions()
  seed(full.dir, 'same.json', { ago: 50 * HOUR })
  writeFileSync(join(full.dir, 'same.json'), 'fresh-source', 'utf8')
  const fullArchive = R.sessionsArchiveRoot(full.ws, '.dsh-meow')
  mkdirSync(fullArchive, { recursive: true })
  writeFileSync(join(fullArchive, 'same.json'), 'original-archive', 'utf8')
  for (let i = 1; i <= 999; i++) writeFileSync(join(fullArchive, `same-${i}.json`), `archive-${i}`, 'utf8')
  const exhausted = R.applySessionPrune({ root: full.dir, archiveRoot: fullArchive, names: ['same.json'] })
  ok(
    'P636a 归档重名后缀耗尽：拒绝移动，不覆盖 occupied 的 same-999.json 或历史归档',
    exhausted.moved === 0 && exhausted.errors.some((e) => e.startsWith('archive-exhausted')) &&
      readFileSync(join(full.dir, 'same.json'), 'utf8') === 'fresh-source' &&
      readFileSync(join(fullArchive, 'same-999.json'), 'utf8') === 'archive-999',
    `moved=${exhausted.moved} errors=${exhausted.errors.join('；')}`,
  )
  const stillFull = R.applySessionPrune({ root: full.dir, archiveRoot: fullArchive, names: ['same.json'] })
  rmSync(join(fullArchive, 'same-100.json'))
  const freeSlot = R.applySessionPrune({ root: full.dir, archiveRoot: fullArchive, names: ['same.json'] })
  ok(
    'P636b 对照：只有空出的后缀才可移动，移后源、旧归档与新归档内容各自保留',
    stillFull.moved === 0 && freeSlot.moved === 1 && !existsSync(join(full.dir, 'same.json')) &&
      readFileSync(join(fullArchive, 'same-100.json'), 'utf8') === 'fresh-source' &&
      readFileSync(join(fullArchive, 'same.json'), 'utf8') === 'original-archive' &&
      readFileSync(join(fullArchive, 'same-999.json'), 'utf8') === 'archive-999',
    `first=${stillFull.moved} second=${freeSlot.moved} errors=${freeSlot.errors.join('；')}`,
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

// ── [local-patch 2026-12-15 P289] 会话账截断也要报余量 ─────────────────────
{
  const { dir } = wsWithSessions()
  for (const [i, p] of ['aa', 'bb', 'cc', 'dd', 'ee', 'ff', 'gg'].entries()) {
    for (let n = 0; n < 7 - i; n++) seed(dir, `${p}-${n}.json`, { size: 8 })
  }
  const plan = R.planSessionPrune({ root: dir })
  const text = R.reclaimText(plan)
  ok(
    'P289a 7 个前缀分组只列前 5 组时，文本报「还有 2 组没列（共 7 组）」',
    text.includes('分组：aa- 7 / bb- 6 / cc- 5 / dd- 4 / ee- 3…还有 2 组没列（共 7 组）') && !text.includes('ff- 2'),
    text.split('\n').find((l) => l.includes('分组：')),
  )
  const few = wsWithSessions()
  seed(few.dir, 'aa-1.json')
  seed(few.dir, 'bb-1.json')
  const fewText = R.reclaimText(R.planSessionPrune({ root: few.dir }))
  ok(
    'P289b 正对照：不超过 5 组时不出现「没列」',
    fewText.includes('分组：aa- 1 / bb- 1') && !fewText.includes('组没列'),
    fewText.split('\n').find((l) => l.includes('分组：')),
  )
  const applied = { moved: 1, bytes: 10, archive: 'archive', skipped: 0, errors: ['a: x', 'b: y', 'c: z', 'd: w', 'e: v'] }
  const errText = R.reclaimText(plan, { applied })
  ok(
    'P289c 5 条没挪成只列前 3 条时，文本报「还有 2 个没列（共 5 个）」',
    errText.includes('5 个没挪成：a: x；b: y；c: z…还有 2 个没列（共 5 个）') && !errText.includes('d: w'),
    errText.split('\n').find((l) => l.includes('没挪成')),
  )
  const threeErrors = R.reclaimText(plan, { applied: { ...applied, errors: ['a: x', 'b: y', 'c: z'] } })
  ok(
    'P289d 正对照：不超过 3 条错误时不出现「没列」',
    threeErrors.includes('3 个没挪成：a: x；b: y；c: z') && !threeErrors.includes('个没列'),
    threeErrors.split('\n').find((l) => l.includes('没挪成')),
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

// ── [local-patch 2026-12-16 P421] apply 也必须守住「只碰 *.json 普通文件」 ──
{
  const { ws, dir } = wsWithSessions()
  const archive = join(ws, '.dsh-meow', 'sessions-archive', 'p421')
  writeFileSync(join(dir, 'notes.txt'), 'not a session', 'utf8')
  mkdirSync(join(dir, 'folder.json'), { recursive: true })
  const target = join(ws, 'link-target')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'inside.txt'), 'keep', 'utf8')
  symlinkSync(target, join(dir, 'link.json'), 'junction')
  const applied = R.applySessionPrune({
    root: dir,
    archiveRoot: archive,
    names: ['notes.txt', 'folder.json', 'link.json'],
  })
  ok(
    'P421a applySessionPrune 只挪 *.json 普通文件：.txt、.json 目录、目录符号链接一个都不动',
    applied.moved === 0 &&
      applied.errors.length === 3 &&
      existsSync(join(dir, 'notes.txt')) &&
      existsSync(join(dir, 'folder.json')) &&
      existsSync(join(dir, 'link.json')) &&
      existsSync(join(target, 'inside.txt')) &&
      (!existsSync(archive) || readdirSync(archive).length === 0),
    `moved=${applied.moved} errors=${applied.errors.join('；')}`,
  )
  ok(
    'P421b 三个名字都被拒：没有一份进了归档，也不先建空归档目录',
    applied.errors.length === 3 && !existsSync(archive),
    `archiveExists=${existsSync(archive)} errors=${applied.errors.length}`,
  )
  const upper = wsWithSessions()
  const upperArchive = join(upper.ws, '.dsh-meow', 'sessions-archive', 'p421')
  seed(upper.dir, 'UPPER.JSON', { ago: 1000 })
  const appliedUpper = R.applySessionPrune({ root: upper.dir, archiveRoot: upperArchive, names: ['UPPER.JSON'] })
  ok(
    'P421c 正对照：普通 .JSON 文件仍会被挪走（大小写与 plan 口径一致）',
    appliedUpper.moved === 1 &&
      !existsSync(join(upper.dir, 'UPPER.JSON')) &&
      existsSync(join(upperArchive, 'UPPER.JSON')),
    `moved=${appliedUpper.moved} errors=${appliedUpper.errors.join('；')}`,
  )
}

// ── [local-patch 2026-12-18 P543] 目录联接不能把回收站变成越界移动/写入 ─────
{
  const base = mkdtempSync(join(tmpRoot, 'p543-'))
  const outside = mkdtempSync(join(base, 'outside-sessions-'))
  const oldFile = seed(outside, 'p543-old.json', { ago: 20 * 24 * HOUR, size: 64 })
  for (let i = 0; i < 500; i++) seed(outside, `p543-fresh-${i}.json`, { ago: (i + 1) * 1000, size: 8 })
  const ws = mkdtempSync(join(base, 'ws-'))
  mkdirSync(join(ws, '.dsh-meow'), { recursive: true })
  const linkedSessions = join(ws, '.dsh-meow', 'sessions')
  symlinkSync(outside, linkedSessions, 'junction')
  const planned = R.planSessionPrune({ root: linkedSessions, workspace: ws })
  ok(
    'P543a plan 发现 sessions 是目录联接就拒绝统计：不把外部文件列成可收',
    planned.status === 'linked' && planned.scanned === 0 && planned.move.length === 0 && existsSync(oldFile),
    `status=${planned.status} scanned=${planned.scanned} move=${planned.move.length}`,
  )
  const admin = createAdmin({
    flow: { flushNow: async () => ({}) },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: {},
    meowDir: () => '.dsh-meow',
  })
  const wet = String(await admin.execute({ action: 'snapshot', apply: true }, { agent: { session: { header: { cwd: ws } } } }))
  ok(
    'P543b 面板 apply=true 也拒绝：外部 501 份原样不动，工作区不建归档，并说明是链接',
    existsSync(oldFile) && readdirSync(outside).length === 501 && !existsSync(join(ws, '.dsh-meow', 'sessions-archive')) && wet.includes('符号链接'),
    `outside=${readdirSync(outside).length} archive=${existsSync(join(ws, '.dsh-meow', 'sessions-archive'))} note=${wet.split('\n').filter((x) => x.includes('会话账')).join(' | ').slice(0, 180)}`,
  )

  const wsArchive = mkdtempSync(join(base, 'ws-archive-'))
  const rootArchive = join(wsArchive, '.dsh-meow', 'sessions')
  mkdirSync(rootArchive, { recursive: true })
  const archiveSource = seed(rootArchive, 'p543-archive.json', { ago: 20 * 24 * HOUR, size: 32 })
  const outsideArchive = mkdtempSync(join(base, 'outside-archive-'))
  symlinkSync(outsideArchive, join(wsArchive, '.dsh-meow', 'sessions-archive'), 'junction')
  const wantedArchive = join(wsArchive, '.dsh-meow', 'sessions-archive', 'p543')
  const crossed = R.applySessionPrune({
    root: rootArchive,
    archiveRoot: wantedArchive,
    names: ['p543-archive.json'],
    workspace: wsArchive,
  })
  ok(
    'P543c 归档目录是联接时一个都不挪：源文件留在工作区，外部目录不出现归档写入',
    crossed.moved === 0 && crossed.errors.length > 0 && existsSync(archiveSource) && readdirSync(outsideArchive).length === 0,
    `moved=${crossed.moved} errors=${crossed.errors.join('；')} outside=${readdirSync(outsideArchive).join(',')}`,
  )

  const wsNormal = mkdtempSync(join(base, 'ws-normal-'))
  const rootNormal = join(wsNormal, '.dsh-meow', 'sessions')
  mkdirSync(rootNormal, { recursive: true })
  seed(rootNormal, 'p543-normal.json', { ago: 20 * 24 * HOUR, size: 32 })
  const wantedNormal = join(wsNormal, '.dsh-meow', 'sessions-archive', 'p543')
  const normal = R.applySessionPrune({
    root: rootNormal,
    archiveRoot: wantedNormal,
    names: ['p543-normal.json'],
    workspace: wsNormal,
  })
  ok(
    'P543d 正对照：真实的普通目录仍照常归档，原文件移走且副本保留',
    normal.moved === 1 && normal.errors.length === 0 && !existsSync(join(rootNormal, 'p543-normal.json')) && existsSync(join(wantedNormal, 'p543-normal.json')),
    `moved=${normal.moved} errors=${normal.errors.join('；')}`,
  )

  const wsParent = mkdtempSync(join(base, 'ws-parent-'))
  const outsideStore = mkdtempSync(join(base, 'outside-store-'))
  mkdirSync(join(outsideStore, 'sessions'), { recursive: true })
  seed(join(outsideStore, 'sessions'), 'p543-parent.json', { ago: 20 * 24 * HOUR, size: 32 })
  symlinkSync(outsideStore, join(wsParent, '.dsh-meow'), 'junction')
  const parentRoot = join(wsParent, '.dsh-meow', 'sessions')
  const guardedParent = R.applySessionPrune({
    root: parentRoot,
    archiveRoot: join(wsParent, '.dsh-meow', 'sessions-archive', 'p543'),
    names: ['p543-parent.json'],
    workspace: wsParent,
  })
  ok(
    'P543e 上一级 .dsh-meow 是联接也在入口拒绝：不把外部库目录当成会话账源',
    guardedParent.moved === 0 && guardedParent.errors.some((x) => x.includes('符号链接')) && existsSync(join(outsideStore, 'sessions', 'p543-parent.json')) && !existsSync(join(outsideStore, 'sessions-archive')),
    `moved=${guardedParent.moved} errors=${guardedParent.errors.join('；')}`,
  )
}

// ── [local-patch 2026-12-18 P544] 快照不能沿工作区联接读写工作区外的库 ──────
{
  const base = mkdtempSync(join(tmpRoot, 'p544-'))
  const outside = mkdtempSync(join(base, 'outside-store-'))
  const ws = mkdtempSync(join(base, 'ws-linked-'))
  symlinkSync(outside, join(ws, '.dsh-meow'), 'junction')
  const untouched = () => readdirSync(outside).length === 0

  const snap = S.takeSnapshot({ workspace: ws, dir: '.dsh-meow', force: true })
  ok(
    'P544a 滚动快照遇到 .dsh-meow 联接在打开库前拒绝，外部目录没有新数据库',
    snap.status === 'error' && String(snap.error).includes('符号链接') && untouched(),
    `status=${snap.status} outside=${readdirSync(outside).join(',')}`,
  )

  const arc = S.archiveVersion({ workspace: ws, dir: '.dsh-meow', version: '0.74.1' })
  ok(
    'P544b 版本归档同样拒绝，不在外部目录建库也不留下版本副本',
    arc.status === 'error' && String(arc.error).includes('符号链接') && untouched() && S.listVersionArchives(ws).length === 0,
    `status=${arc.status} outside=${readdirSync(outside).join(',')}`,
  )

  const cmp = S.compareWithLive({ workspace: ws, dir: '.dsh-meow' })
  ok(
    'P544c 现库对比不打开联接后的库，返回存储路径拒绝',
    cmp.status === 'error' && String(cmp.error).includes('符号链接') && untouched(),
    `status=${cmp.status}`,
  )

  const plan = S.restorePlan({ workspace: ws, dir: '.dsh-meow', stamp: '20261128-101820' })
  ok(
    'P544d 还原预演也不打开联接后的库',
    plan.status === 'error' && String(plan.error).includes('符号链接') && untouched(),
    `status=${plan.status}`,
  )

  const panel = S.readSnapshotPanel({ workspace: ws, dir: '.dsh-meow' })
  ok(
    'P544e 快照面板拒绝读取，不把外部库大小或内容当成本工作区的读数',
    String(panel.body).includes('记忆库存储路径经过符号链接或目录联接') && String(panel.body).includes('没有打开现库') && untouched(),
    `body=${String(panel.body).slice(0, 100)}`,
  )

  const admin = createAdmin({
    flow: { flushNow: async () => ({}), tryCall: async () => ({ text: 'P544不应调用' }) },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: {},
    meowDir: () => '.dsh-meow',
  })
  const exec = { agent: { session: { header: { cwd: ws } } } }
  const snapText = String(await admin.execute({ action: 'snapshot', apply: true }, exec))
  ok(
    'P544f memory_admin snapshot 在预检就拒绝，不先建库、存快照或移动外部会话账',
    snapText.includes('这次没存成') && snapText.includes('符号链接') && untouched(),
    `outside=${readdirSync(outside).join(',')} note=${snapText.split('\n')[0].slice(0, 120)}`,
  )

  let graphCalled = false
  const graphAdmin = createAdmin({
    flow: { flushNow: async () => ({}), tryCall: async () => { graphCalled = true; return { text: 'P544不应调用' } } },
    bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
    config: {},
    meowDir: () => '.dsh-meow',
  })
  const graphText = String(await graphAdmin.execute({ action: 'hygiene' }, exec))
  ok(
    'P544g 星图体检遇到联接时不偷偷打开外部库，也不调用星图读取',
    graphCalled === false && graphText.includes('这次没读') && graphText.includes('链接检查') && untouched(),
    `called=${graphCalled} outside=${readdirSync(outside).join(',')}`,
  )

  const regular = mkdtempSync(join(base, 'ws-regular-'))
  const meowP544 = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
  meowP544.getDb(regular, '.dsh-meow')
  const normalSnap = S.takeSnapshot({ workspace: regular, dir: '.dsh-meow', force: true })
  ok(
    'P544h 正对照：普通工作区里的真实库仍能正常取滚动快照',
    normalSnap.status === 'taken' && Number(normalSnap.bytes) > 0,
    `status=${normalSnap.status} bytes=${normalSnap.bytes ?? 0}`,
  )
  const normalArc = S.archiveVersion({ workspace: regular, dir: '.dsh-meow', version: '0.74.1' })
  ok(
    'P544i 正对照：普通工作区仍能正常归档版本',
    normalArc.status === 'archived' && Number(normalArc.bytes) > 0 && S.listVersionArchives(regular).length === 1,
    `status=${normalArc.status} bytes=${normalArc.bytes ?? 0}`,
  )
}

// ── P728：归档目录建不出来时，每份没挪成的会话账都要落账，面板不把系统错误条数当文件数 ──
{
  const { ws, dir } = wsWithSessions()
  seed(dir, 'p728-a.json', { ago: 60 * HOUR, size: 64 })
  seed(dir, 'p728-b.json', { ago: 59 * HOUR, size: 96 })
  const blocker = join(ws, '.dsh-meow', 'sessions-archive')
  writeFileSync(blocker, 'occupied by a regular file', 'utf8')
  const plan = R.planSessionPrune({ root: dir, workspace: ws, keepDays: 0, maxFiles: 0 })
  const names = plan.move.map((r) => r.name)
  const archive = R.sessionsArchiveRoot(ws, '.dsh-meow')
  const blocked = R.applySessionPrune({ root: plan.root, archiveRoot: archive, names, workspace: ws })
  const blockedText = R.reclaimText(plan, { applied: blocked })
  ok(
    'P728a 两份旧账都因归档目录创建失败而没挪成：各有一条带文件名的 mkdir 错误，不记成一份',
    names.length === 2 && blocked.moved === 0 && blocked.skipped === 0 && blocked.errors.length === names.length &&
      names.every((name) => blocked.errors.some((msg) => msg.startsWith(name + ': mkdir:'))) &&
      names.every((name) => existsSync(join(dir, name))),
    `moved=${blocked.moved} skipped=${blocked.skipped} errors=${JSON.stringify(blocked.errors)}`,
  )
  ok(
    'P728b 面板按真实失败份数报「2 个没挪成」，逐项点名并明说一个都没挪走',
    blockedText.includes('已经挪走 0 个') && blockedText.includes('2 个没挪成：') &&
      !blockedText.includes('1 个没挪成：') &&
      names.every((name) => blockedText.includes(name + ': mkdir:')),
    blockedText.split('\n').find((line) => line.includes('没挪成')) ?? '',
  )
  rmSync(blocker)
  const recovered = R.applySessionPrune({ root: plan.root, archiveRoot: archive, names, workspace: ws })
  ok(
    'P728c 正对照：移除归档路径上的普通文件后，同一批两份照常挪走，原内容保留且无错误',
    recovered.moved === 2 && recovered.skipped === 0 && recovered.errors.length === 0 &&
      names.every((name) => !existsSync(join(dir, name)) && readFileSync(join(archive, name), 'utf8') === (name.includes('-a') ? 'x'.repeat(64) : 'x'.repeat(96))),
    `moved=${recovered.moved} skipped=${recovered.skipped} errors=${recovered.errors.join('；')}`,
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
