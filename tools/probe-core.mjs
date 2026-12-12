/**
 * 验收：core 层（不依赖 DSH 的那半）真的能独立跑，并且与 DSH 侧共用同一份库。
 *
 * 这一支检的是「0.8.0 全 agent 适配」的地基，全部在临时目录里做，不碰真实库：
 *   C0 五个文件在位（engine / paths / trust / mini-host / config）
 *   C1 装配就绪：ready.meow && ready.nebula，融合层收下 17 个子工具
 *   C2 闭环：remember 写入 → search 命中 → read 读回原文
 *   C3 库位置：workspace 库落在 <ws>/.dsh-meow/memory.db（与 DSH 同一位置），dataDir 里没有库
 *   C4 信任门：陌生库（目录里有别人的文件）auto 策略拒绝写；trust 之后能写
 *   C5 注入：L0 ≤ 1,300 字符，且含 memory_remember（模型要知道有这工具）
 *   C6 MCP：initialize 回协议版本、tools/list 8 个、未知方法 -32601、坏 JSON -32700
 *   C7 CLI：--help 退出 0 且列出 mcp 子命令
 *   C8 平台：dataDir 三分支（Windows / macOS / Linux）与 MACRO_MEMORY_HOME 覆盖各自正确
 *   C9 关闭：close 之后引擎不再工作（不留后台句柄）
 *   C10 全局库同源：装了 DSH 就落 <DSH_HOME>/storages/meow-memory，没装退 ~/.dsh-meow
 *   C11 裸包：把运行面复制到一个没有 node_modules 的目录，仍能装配（vendor 自足 + compat 层）
 *   C12 npx 口径：文档里的命令必须能真的被执行（包名 ≠ bin 名这坑只踩一次）
 *   C13 库版本门：库 schema 比适配层新 → 只读并说清出路；v0 老库 migrate 到 v1 照旧能写
 *
 * 用法：node tools/probe-core.mjs
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-core-'))
const wsA = join(tmp, 'ws-a')
const wsB = join(tmp, 'ws-b')
const home = join(tmp, 'home')
const dataDir = join(tmp, 'data')
for (const d of [wsA, wsB, home, dataDir]) mkdirSync(d, { recursive: true })

/**
 * 关键隔离：meow 的 `switchHomeDir()` 在全局目录被换成另一个空目录时，会把旧库
 * copy/rename 过去，并**把指针文件写进 `<DSH_HOME>/storages/meow-memory-home.json`**。
 * 本支为了测「全局库与 workspace 库分离」必须换一个临时 home——不隔离 DSH_HOME 的话，
 * 跑一次自检就把宿主真实的全局库指针改到临时目录（temp 一删，宿主就找不到库了）。
 * 所以在本进程内把 DSH_HOME 指到临时目录：指针落在那儿，随 temp 一起消失。
 */
process.env.DSH_HOME = join(tmp, 'dsh-home')
// 再把「当前全局目录」指到本支的临时 home：`switchHomeDir()` 在目标 ≠ 当前目录时
// 会从旧目录复制一份过来（并在 stderr 留一条 warn）。指针一写，两边一致，迁移不发生，
// 探针输出就干净了——顺手也证明「指针文件就是唯一真相」。
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
// [0.28.1] 统一护栏：DSH_HOME 不是临时目录就抛错，不再静默改生产指针。
writeHomePointer(home)

// ── C0 文件在位 ────────────────────────────────────────────────
const files = [
  'lib/core/engine.js',
  'lib/core/paths.js',
  'lib/core/trust.js',
  'lib/core/mini-host.js',
  'lib/core/config.js',
  'lib/core/migrate.js',
  'lib/core/fence.js',
  'lib/core/agents-file.js',
  'lib/mcp/server.js',
  'bin/macro-memory.mjs',
]
const missing = files.filter((f) => !existsSync(join(root, f)))
check('C0 core 十个文件在位（engine/paths/trust/mini-host/config/migrate/fence/agents-file/mcp/cli）', missing.length === 0, missing.join(',') || '全在')

/** C8 平台：纯函数，先测（与装配无关） */
{
  const { defaultDataDir } = await mod('lib/core/paths.js')
  const win = defaultDataDir({ platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, home: 'C:\\Users\\u' })
  const mac = defaultDataDir({ platform: 'darwin', env: {}, home: '/Users/u' })
  const linux = defaultDataDir({ platform: 'linux', env: {}, home: '/home/u' })
  const override = defaultDataDir({ platform: 'linux', env: { MACRO_MEMORY_HOME: '/opt/mm' }, home: '/home/u' })
  const ok = win.replace(/\\/g, '/').endsWith('AppData/Roaming/macro-memory') &&
    mac === '/Users/u/Library/Application Support/macro-memory' &&
    linux === '/home/u/.local/share/macro-memory' &&
    override === '/opt/mm'
  check('C8 dataDir 三分支 + MACRO_MEMORY_HOME 覆盖（Windows 用 %APPDATA%）', ok, `${win} | ${mac} | ${linux}`)
}

/**
 * C10 全局库同源：装了 DSH 的机器上，core 的缺省全局库必须落在
 * `<DSH_HOME>/storages/meow-memory`（DSH 侧 meow 用的就是这份），而不是 `~/.dsh-meow`——
 * 两个都叫「全局库」但内容不同，「一份真身」在全局层就断了。
 */
{
  const { detectHomeDir } = await mod('lib/core/paths.js')
  const withStorage = detectHomeDir({
    platform: 'win32',
    env: { DSH_HOME: 'C:\\dsh' },
    home: 'C:\\Users\\u',
    exists: (p) => p.replace(/\\/g, '/').toLowerCase().includes('storages/meow-memory'),
  })
  const onlyLegacy = detectHomeDir({
    platform: 'win32',
    env: { DSH_HOME: 'C:\\dsh' },
    home: 'C:\\Users\\u',
    exists: (p) => p.replace(/\\/g, '/').toLowerCase().endsWith('.dsh-meow'),
  })
  const neither = detectHomeDir({
    platform: 'win32',
    env: { DSH_HOME: 'C:\\dsh' },
    home: 'C:\\Users\\u',
    exists: () => false,
  })
  check('C10 有 DSH storages 时全局库与 DSH 同源', withStorage.replace(/\\/g, '/').toLowerCase() === 'c:/dsh/storages/meow-memory', withStorage)
  check('C10 没有 DSH storages 时退 meow 的 ~/.dsh-meow', onlyLegacy.replace(/\\/g, '/').toLowerCase() === 'c:/users/u/.dsh-meow', onlyLegacy)
  check('C10 两个都没建时优先 DSH 位置（装 DSH 是主流路径）', neither.replace(/\\/g, '/').toLowerCase() === 'c:/dsh/storages/meow-memory', neither)
}

// ── 装引擎（服务都挂上） ─────────────────────────────────────
const { createMacroEngine } = await mod('lib/core/engine.js')
const eng = await createMacroEngine({ dataDir, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })

check('C1 装配就绪：meow 与 nebula 两边都挂上', eng.ready.meow === true && eng.ready.nebula === true, JSON.stringify(eng.ready))
check('C1 融合层收下 17 个子工具（nebula 9 + meow 8）', eng.stats().captured === 17, String(eng.stats().captured))
check('C1 对外只有 9 个 memory_* 工具', eng.tools.length === 9 && eng.tools.every((t) => t.name.startsWith('memory_')), eng.tools.map((t) => t.name).join(','))

const exec = { cwd: wsA, agentId: 'probe', sessionId: 'probe-1' }

// ── C2 闭环 ─────────────────────────────────────────────────
const wrote = await eng.call('memory_remember', {
  content: '探针：预发库只读，改数据走主库（core 闭环用）',
  project: '探针',
  keywords: ['预发', '只读', '主库', '探针'],
  importance: 2,
  level: 'fact',
}, exec)
// 回执自 0.9.0 起印**完整** id（`<base36 时间戳>-<26 位 hex>`），所以这里要放连字符进来：
// 只取 8 位前缀的话，同一 36 ms 窗口里连写两条就会拿到同一个字符串（Linux CI 上真撞过）。
const id = /id=([0-9a-z][0-9a-z-]{5,})/.exec(wrote.text)?.[1] ?? ''
check('C2 remember 写入成功并回 id', wrote.refused !== true && id.length > 0, id || wrote.text.slice(0, 60))

const found = await eng.call('memory_search', { query: '预发库 只读', budget: 300 }, exec)
check('C2 search 能命中刚写的那条', found.text.includes('预发库只读') && found.text.includes(id), id)

const read = await eng.call('memory_read', { id, neighbors: 0 }, exec)
check('C2 read 读回原文（一字不改）', read.text.includes('预发库只读，改数据走主库'), read.text.split('\n')[0])

// ── C3 库位置：与 DSH 同位置，dataDir 只放派生物 ───────────────
const wsDb = join(wsA, '.dsh-meow', 'memory.db')
const inDataDir = readdirSync(dataDir).filter((f) => f.endsWith('.db') || f === 'db')
check('C3 workspace 库落在 <ws>/.dsh-meow/memory.db（与 DSH 同一文件）', existsSync(wsDb), wsDb)
check('C3 dataDir 里没有记忆库（只放配置/派生物）', inDataDir.length === 0, inDataDir.join(',') || '空')

// ── C4 信任门 ────────────────────────────────────────────────
// 造一个「看起来像从别处搬来的」库目录：里面有不是本插件产生的文件
mkdirSync(join(wsB, '.dsh-meow'), { recursive: true })
writeFileSync(join(wsB, '.dsh-meow', 'notes.txt'), 'not mine\n')
const guardB = eng.trustState(wsB)
const refused = await eng.call('memory_remember', {
  content: '探针：这条不该被写进陌生库',
  project: '探针',
  keywords: ['探针', '信任门'],
  importance: 1,
}, { cwd: wsB })
check('C4 陌生库 auto 策略拒绝写（refused，且不抛异常）', refused.refused === true && guardB.trusted === false, `${guardB.reason} / ${refused.refused}`)
check('C4 拒绝话术说清目录 + 给一条能粘的命令', refused.text.includes('trust') && refused.text.includes(wsB), refused.text.split('\n')[0])
const trustedB = eng.trust(wsB)
const wroteB = await eng.call('memory_remember', {
  content: '探针：信任之后这条能写进来',
  project: '探针',
  keywords: ['探针', '信任后'],
  importance: 1,
}, { cwd: wsB })
check('C4 trust 之后同一个库能写（不需要重启引擎）', trustedB.trusted === true && wroteB.refused !== true, String(wroteB.refused))

// ── C13 库版本门（P0-5 / U8）：库比适配层新就只读，不猜新字段 ────────
// 造一个「被更新版本写过」的库：user_version 抬到 99。meow 自己从不碰这个值
// （`grep user_version vendor/meow-memory/lib/index.js` 零命中），所以它是安全的记账位。
const MeowC = await mod('vendor/meow-memory/lib/index.js')
const wsC = join(tmp, 'ws-c')
mkdirSync(wsC, { recursive: true })
MeowC.getDb(wsC, '.dsh-meow').db.exec('PRAGMA user_version = 99')
const newerWrite = await eng.call('memory_remember', {
  content: '探针：这条不该被写进 v99 的库',
  project: '探针',
  keywords: ['探针', '版本门'],
  importance: 1,
}, { cwd: wsC })
check(
  'C13 库 schema 比适配层新时拒绝写（refused，不抛异常，不猜字段）',
  newerWrite.refused === true && /schema v99/.test(newerWrite.text) && newerWrite.schema?.readOnly === true,
  newerWrite.text.split('\n')[0],
)
const migNewer = eng.migrateSchema(wsC, { dryRun: true })
const v0State = eng.schemaState(wsA)
const migOld = eng.migrateSchema(wsA, {})
const v1State = eng.schemaState(wsA)
const wroteAfterMig = await eng.call('memory_remember', {
  content: '探针：迁移只动 user_version，写路径照旧',
  project: '探针',
  keywords: ['探针', '迁移后'],
  importance: 1,
}, { cwd: wsA })
check(
  'C13 拒绝话术给两条真出路、不降级；v0 老库 migrate 到 v1 后照旧写得进去',
  newerWrite.text.includes('npm i -g dsh-macro-memory@latest') &&
    newerWrite.text.includes('macro-memory migrate') &&
    migNewer.reason === 'db-newer' &&
    v0State.dbVersion === 0 &&
    migOld.reason === 'stamped' && migOld.to === 1 && Boolean(migOld.backup) &&
    v1State.dbVersion === 1 &&
    wroteAfterMig.refused !== true,
  `新版不降级=${migNewer.reason} / v0→v${migOld.to}（副本 ${migOld.backup ? '有' : '无'}）`,
)

// ── C5 注入 ─────────────────────────────────────────────────
const inj = eng.injection()
check('C5 L0 注入 ≤1,300 字符', inj.length <= 1300, `${inj.length} 字符`)
check('C5 L0 里点了 memory_remember 的名字（模型得知道有这工具）', inj.includes('memory_remember'), '')

// ── C7 CLI（独立进程，与引擎无关） ────────────────────────────
{
  let out = ''
  let code = 0
  try {
    out = execFileSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), '--help'], {
      encoding: 'utf8',
      env: { ...process.env, MACRO_MEMORY_HOME: dataDir },
    })
  } catch (err) {
    code = err.status ?? 1
    out = String(err.stdout ?? '')
  }
  check('C7 CLI --help 退出 0 且列出 mcp 子命令', code === 0 && out.includes('mcp') && out.includes('所有 agent'), `exit=${code}`)
  check('C7 CLI --help 写明 project 的 * 是项目索引（0.49.2 能力不能在门面上缺席）', out.includes('project <项目名|*>'), 'project 行')
}

// ── C14 CLI search：参数要真的透传，过滤不能把别的项目带回来 ─────────
// [0.50.1] 这三条命令以前只能从工具面用：CLI 的 cmdSearch 只送 query/budget/k，
// `--project` 被丢了；补上之后又发现默认星图扩散会把别的项目混进来。这里把两条边界
// 一起钉住：参数要到得了引擎，带过滤时星图缺席也不能静默混入。
// [0.51.4] 过滤不再一刀切掉扩散：星图接上时先按本地行核对再融合（probe-graphfilter）；
// 星图缺席（--no-nebula）时仍只给本地结果，并明确说「过滤已在本地生效」。
{
  const runCli = (argv) => {
    let stdout = ''
    let status = 0
    try {
      stdout = execFileSync(process.execPath, [join(root, 'bin', 'macro-memory.mjs'), ...argv], {
        encoding: 'utf8',
        cwd: wsA,
        env: { ...process.env, MACRO_MEMORY_HOME: dataDir },
      })
    } catch (err) {
      status = err.status ?? 1
      stdout = String(err.stdout ?? '')
    }
    return { status, stdout }
  }
  // 第一条 C2 已经写在「探针」项目里；这里只补一条别的项目，CLI 只跑两次搜索，
  // 避免为了造数据多起两个子进程（每起一次都要重新装引擎）。
  const other = await eng.call('memory_remember', {
    content: '另一个项目的预发库说明（CLI 过滤回归）',
    project: '别的',
    keywords: ['预发', '只读'],
    importance: 2,
    level: 'fact',
  }, exec)
  const filtered = runCli(['search', '预发库 只读', '--cwd', wsA, '--project', '探针', '--json', '--k', '5', '--no-nebula'])
  let filteredText = ''
  try { filteredText = String(JSON.parse(filtered.stdout).text ?? '') } catch { /* 非 JSON 时用原文兜底 */ }
  if (filteredText === '') filteredText = filtered.stdout
  check(
    'C14 CLI search 把 --project 送到引擎；星图缺席时过滤只在本地生效，不混入别的项目',
    other.refused !== true && filtered.status === 0 &&
      id.length > 0 &&
      filteredText.includes('预发库只读') &&
      !filteredText.includes('另一个项目的预发库说明') &&
      filteredText.includes('已在本地结果上生效'),
    `status=${filtered.status} / 另一项目=${filteredText.includes('另一个项目的预发库说明')}`,
  )

  const similar = runCli(['search', '预发库 只读', '--cwd', wsA, '--mode', 'similar', '--id', id, '--json', '--k', '5', '--no-nebula'])
  let similarText = ''
  try { similarText = String(JSON.parse(similar.stdout).text ?? '') } catch { /* 同上 */ }
  if (similarText === '') similarText = similar.stdout
  check(
    'C14 CLI search 把 --mode similar 与 --id 送到引擎',
    similar.status === 0 && similarText.includes('相似'),
    `status=${similar.status} / ${similarText.slice(0, 60)}`,
  )
}

/**
 * C12 npx 口径——两次教训的两面，所以判据不能盯着字面。
 *
 * 0.8.0 那刀：npm 包叫 `dsh-macro-memory`、bin 叫 `macro-memory`。`npx -y macro-memory …`
 * 被 npx 当成「去找一个叫 macro-memory 的包」，npm 上没有 → `is not recognized`。
 * 0.9.0 那刀（P2-2 双包）：`macro-memory` **真的成为包名**之后，同一句话又变成正确写法。
 *
 * 所以这里不认字面，认实体：命令里 npx 要装的那个包名，必须 ∈ 本仓真的会发布的名字
 * （根 `package.json` 的 name + 双包模板的 name）；写了 `-p <包> <命令>` 时，
 * `<命令>` 还必须落在那两个包的 `bin` 里——否则 npx 装得到包、却找不到命令。
 */
{
  const docs = ['README.md', 'docs/CHANGELOG.md', 'bin/macro-memory.mjs', 'lib/core/engine.js']
  // md 只扫代码块里的行：正文里写出来的命令例子是叙述，不是「照抄就翻车」的安装指引。
  const commandLines = (f, text) => {
    const lines = text.split('\n')
    if (!f.endsWith('.md')) return lines.map((l, i) => [i + 1, l])
    const out = []
    let fence = false
    for (let i = 0; i < lines.length; i++) {
      if (/^\s*```/.test(lines[i])) { fence = !fence; continue }
      if (fence) out.push([i + 1, lines[i]])
    }
    return out
  }

  const rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const dualPkg = JSON.parse(readFileSync(join(root, 'packages/macro-memory/package.json'), 'utf8'))
  const published = new Set([rootPkg.name, dualPkg.name].filter(Boolean))
  const knownBins = new Set([...Object.keys(rootPkg.bin ?? {}), ...Object.keys(dualPkg.bin ?? {})])

  const bad = []
  let seen = 0
  for (const f of docs) {
    const text = readFileSync(join(root, f), 'utf8')
    for (const [no, line] of commandLines(f, text)) {
      const m = line.match(/npx\s+(?:-y|--yes)\s+(?:-p\s+(\S+)\s+)?([^\s`]+)/)
      if (!m) continue
      seen += 1
      const [, pinned, first] = m
      const target = pinned ?? first
      const where = `${f}:${no}: ${line.trim().slice(0, 80)}`
      if (!published.has(target)) {
        bad.push(`${where} —— npx 要找的包「${target}」不在会发布的名单里（${[...published].join(' / ')}）`)
        continue
      }
      // `-p <包> <命令>`：命令名必须真在那个包的 bin 里，否则装到了也起不来
      if (pinned && !knownBins.has(first.replace(/@.*$/, ''))) {
        bad.push(`${where} —— -p ${pinned} 后面的「${first}」不在 bin 里（${[...knownBins].join(' / ')}）`)
      }
    }
  }
  check(
    'C12 npx 要装的包名真的是会发布的那个（-p <包> <命令> 的命令也必须落在 bin 里）',
    bad.length === 0,
    bad[0] ?? `${seen} 处命令，包名集合 ${[...published].join(' / ')}`,
  )

  const bins = Object.keys(rootPkg.bin ?? {})
  check('C12 package.json 的 bin 里带包名本身（npx -y <包名> 才找得到命令）', bins.includes(rootPkg.name), bins.join(', '))
}

/**
 * C11 裸包（0.8.1）：包的运行面里不能出现「装 DSH 才有」的裸依赖。
 * 0.8.0 的 meow 顶部 `import '@deepseek-ai/dsh-llm'`，干净机器上直接 ERR_MODULE_NOT_FOUND——
 * 这条把运行面复制到没有 node_modules 的目录里跑一遍 doctor，把这个洞焊死。
 */
{
  const bare = join(tmp, 'bare')
  // 把全局库与指针都圈进临时目录：否则 meow 的 autoMigrate 会把宿主真实的
  // `~/.dsh-meow` 复制进来（只是多读一次 + 一条 warn，但探针不该有这种噪音）。
  const dshHome = join(tmp, 'dsh-home-bare')
  const bareHome = join(dshHome, 'storages', 'meow-memory')
  mkdirSync(bareHome, { recursive: true })
  // [0.28.1] 走统一护栏：dshHome 必须是临时目录，写生产指针会被当场拒绝。
  writeHomePointer(bareHome, { dshHome })
  for (const d of ['bin', 'lib', 'vendor']) {
    cpSync(join(root, d), join(bare, d), {
      recursive: true,
      filter: (src) => !src.split(/[\\/]/).includes('node_modules'),
    })
  }
  cpSync(join(root, 'package.json'), join(bare, 'package.json'))
  let out = ''
  let code = 0
  try {
    out = execFileSync(process.execPath, [join(bare, 'bin', 'macro-memory.mjs'), 'doctor', '--no-nebula'], {
      encoding: 'utf8',
      cwd: bare,
      env: {
        ...process.env,
        DSH_HOME: dshHome,
        MACRO_MEMORY_HOME: join(tmp, 'bare-home'),
        MACRO_MEMORY_WORKSPACE: join(tmp, 'bare-ws'),
      },
    })
  } catch (err) {
    code = err.status ?? 1
    out = String(err.stdout ?? '')
  }
  const engineLine = out.split('\n').find((l) => l.includes('引擎')) || ''
  check(
    'C11 裸包（没有 node_modules）仍能装配：引擎就绪 + 8 工具 + L0 注入',
    !existsSync(join(bare, 'node_modules')) && out.includes('meow=就绪') && out.includes('memory_remember'),
    `exit=${code} ${engineLine.trim()}`,
  )
  check(
    'C11 宿主包不再靠天吃饭：vendor 自带 schemastery/cosmokit + compat 层替 dsh-llm',
    existsSync(join(bare, 'vendor', 'schemastery', 'lib', 'index.mjs')) &&
      existsSync(join(bare, 'vendor', 'cosmokit', 'lib', 'index.js')) &&
      existsSync(join(bare, 'lib', 'core', 'compat', 'dsh-llm.js')),
    '',
  )
}

// ── C6 MCP（最后跑：serveStdio 结束会关引擎） ──────────────────
{
  const { serveStdio } = await mod('lib/mcp/server.js')
  const input = new PassThrough()
  const output = new PassThrough()
  let buf = ''
  output.on('data', (d) => {
    buf += d.toString('utf8')
  })
  const done = serveStdio({ engine: eng, version: 'probe', name: 'macro-memory', input, output, log: () => {} })
  const send = (obj) => input.write(`${JSON.stringify(obj)}\n`)
  send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'probe', version: '0' } } })
  send({ jsonrpc: '2.0', method: 'notifications/initialized' })
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
  send({ jsonrpc: '2.0', id: 3, method: 'nope' })
  input.write('{ 这不是 JSON\n')
  await new Promise((r) => setTimeout(r, 600))
  input.end()
  await done
  const lines = buf.trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
  const byId = new Map(lines.map((m) => [m.id, m]))
  const init = byId.get(1)
  const list = byId.get(2)
  const tools = list?.result?.tools ?? []
  check('C6 initialize 回协议版本与 serverInfo', init?.result?.protocolVersion === '2025-06-18' && init?.result?.serverInfo?.name === 'macro-memory', init?.result?.protocolVersion)
  check('C6 tools/list 列出 9 个工具且每个都有 inputSchema', tools.length === 9 && tools.every((t) => t.inputSchema && t.inputSchema.type === 'object'), String(tools.length))
  check('C6 未知方法回 -32601', byId.get(3)?.error?.code === -32601, String(byId.get(3)?.error?.code))
  check('C6 坏 JSON 回 -32700（连接不断）', lines.some((m) => m.error?.code === -32700), '')
}

// ── C9 关闭 ─────────────────────────────────────────────────
// 判据不是「必须抛异常」：关掉之后工具可能抛、也可能回一句「尚未就绪」，
// 两者都算健康——真正要防的是**静默成功**（关了还在读写，说明有句柄没释放）。
let closed = false
let afterText = ''
try {
  const r = await eng.call('memory_search', { query: '关闭后', budget: 100 }, exec)
  afterText = r?.text ?? ''
} catch (err) {
  closed = true
  afterText = String(err?.message ?? err)
}
const healthy = closed || /尚未就绪|已关闭|已停|不可用/.test(afterText)
check('C9 close 之后不再静默成功（抛错或明说不可用）', healthy, closed ? '抛错' : afterText.slice(0, 60))

// ── C14 配置文件：BOM 可读、并发写不共踩同一个 tmp ─────────────────────────────
{
  const cfg = await mod('lib/core/config.js')
  const cdir = join(tmp, 'c14')
  mkdirSync(cdir, { recursive: true })
  const cfile = join(cdir, 'config.json')
  // 记事本 / PowerShell 5 写出来的 UTF-8 带 BOM；JSON.parse 见到 EF BB BF 直接抛，init 会永久失败。
  writeFileSync(cfile, `\uFEFF${JSON.stringify({ bandExpose: false })}\n`, 'utf8')
  const bomRead = cfg.loadConfig({ dir: cdir })
  check('C14a 带 BOM 的 config.json 能读（与 agents-file 的 readTarget 同口径）', bomRead.config.bandExpose === false, JSON.stringify(bomRead.config))

  const written = cfg.saveConfig({ dir: cdir }, { homeDir: 'D:/x' })
  const readBack = cfg.loadConfig({ dir: cdir })
  check('C14b saveConfig 合并后读得回新值，且没有 .tmp 残留', readBack.config.homeDir === 'D:/x'
    && !readdirSync(cdir).some((n) => n.endsWith('.tmp')), readdirSync(cdir).join(','))
  const src = readFileSync(join(root, 'lib', 'core', 'config.js'), 'utf8')
  check('C14c 临时文件名带 pid + 随机后缀（两个写者不共踩一个 .tmp）', /\.\$\{process\.pid\}\.\$\{Date\.now\(\)\.toString\(36\)\}/.test(src), written)
  check('C14d saveConfig 在读到写之间文件被改过时报错而不是静默覆盖', /mtimeMs !== after\.mtimeMs/.test(src), '')
}

// ── C15 401：发现文件与在跑的服务令牌对不上时，不许自己开库 ───────────────────
{
  const { createServer } = await import('node:http')
  const cdir = join(tmp, 'c15')
  mkdirSync(cdir, { recursive: true })
  const srv = createServer((req, res) => {
    res.statusCode = 401
    res.end('unauthorized')
  })
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve))
  const port = srv.address().port
  const cl = await mod('lib/core/client.js')
  cl.writeServeInfo(cdir, { url: `http://127.0.0.1:${port}`, token: 'wrong-token', pid: process.pid, version: '8.8.8' })
  const disc = await cl.discover(cdir)
  check('C15 401 不当 standalone（只读收场，绝不自己开库）', disc.mode !== 'standalone' && disc.reason === 'unauthorized', `${disc.mode}/${disc.reason}`)
  const call = await cl.sharedCall({ dataDir: cdir, tool: 'memory_read', args: { id: 'x' } })
  check('C15b sharedCall 回 readonly，并说清是令牌对不上', call.mode === 'readonly' && call.reason === 'unauthorized' && /令牌/.test(String(call.text)), `${call.mode}/${call.reason}`)
  await new Promise((resolve) => srv.close(resolve))
}

await eng.close().catch(() => {})
try {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
} catch {
  /* Windows 上库句柄偶尔还没松手，临时目录留着不判红（系统 temp 会自己清） */
}

console.log('')
console.log(`${pass} PASS / ${fail} FAIL`)
if (fail > 0) process.exitCode = 1
