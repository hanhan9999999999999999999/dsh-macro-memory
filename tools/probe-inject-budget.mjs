/**
 * 探针：工作区级运行时注入预算
 *
 * 守六条底线：
 *  ① 没文件时逐位回到配置/编译默认，source=config；
 *  ② 只写显式给的段，不把默认值顺手写进文件（否则「只调 replay」会改掉 initial）；
 *  ③ 子段不得大于 replay，夹取要说出来，不悄悄改；
 *  ④ 真构建立即生效（initial / replay 各按各的上限），并落 inject-snapshot 日志；
 *  ⑤ 坏 JSON fail-open：注入照跑，source=runtime-invalid，面板说「读不出来」而不是「没有注入」；
 *  ⑥ dream 只给水位建议、不自动改；reset 只删预算文件，记忆库一条不动。
 *
 * 全部在临时目录里做，不碰真实库。用法：node tools/probe-inject-budget.mjs
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, appendFileSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

const tmp = mkdtempSync(join(tmpdir(), 'macro-inject-budget-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
for (const d of [ws, home]) mkdirSync(d, { recursive: true })
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const Meow = await mod('vendor/meow-memory/lib/index.js')
const Budget = await mod('lib/macro/injectbudget.js')
const { createUnifiedTools } = await mod('lib/macro/tools.js')
const dir = '.dsh-meow'
const db = Meow.getDb(ws, dir)
const budgetPath = join(ws, dir, 'inject-budget.json')
const logPath = join(ws, dir, 'dream-debug.log')
const config = { injectMaxChars: 4800, injectMode: 'compiler' }

// 库里放一条，后面用来证明 reset 不动记忆库
const keep = db.insert({
  level: 'fact',
  title: 'reset 不许动库',
  content: 'RESET_KEEP：reset 只删注入预算文件，这条必须还在。',
  importance: 3,
  keywords: ['reset', '预算'],
})

// ── 一、默认与没文件 ───────────────────────────────────────────────────────────
check(
  'B1 五段默认值就是编译期水位',
  JSON.stringify(Meow.INJECT_BUDGET_DEFAULTS) === JSON.stringify({ initial: 6000, replay: 4200, snapshot: 2800, project: 2200, written: 900 }),
  JSON.stringify(Meow.INJECT_BUDGET_DEFAULTS),
)
check('B2 没文件时读出来是 null（不是一份假覆盖）', Meow.readRuntimeInjectBudget(ws, dir) === null)
const base = Meow.resolveRuntimeInjectOpts(ws, dir, { injectMaxChars: 4800 }, 'replay')
check('B3 没文件时 source=config，首轮/重放按配置', base.injectBudgetSource === 'config' && base.injectMaxChars === 4800, `${base.injectBudgetSource}/${base.injectMaxChars}`)
const noFilePanel = Budget.readInjectionBudgetPanel({ workspace: ws, dir, config })
check('B4 面板说清「还没有覆盖文件」与配置值', noFilePanel.body.includes('还没有运行时覆盖文件') && noFilePanel.body.includes('injectMaxChars=4800'), noFilePanel.body.split('\n')[0])
check(
  'B4b 没文件时不许说「继承」：数字来自配置或编译默认，标「生效」',
  !noFilePanel.body.includes('（继承）') && /4800 字（生效）/.test(noFilePanel.body),
  noFilePanel.body.split('\n').slice(1, 3).join(' / '),
)

// ── 二、只写显式字段，不污染其它段 ─────────────────────────────────────────────
const saved = Meow.writeRuntimeInjectBudget(ws, dir, { replay: 3600, project: 1800 }, { reason: '探针：只调重放与项目段', source: 'memory_admin' })
const raw = JSON.parse(readFileSync(budgetPath, 'utf8'))
check('B5 文件里只有这次显式给的两段', raw.replay === 3600 && raw.project === 1800 && raw.initial === undefined && raw.snapshot === undefined && raw.written === undefined, Object.keys(raw).join(','))
const cur = Meow.readRuntimeInjectBudget(ws, dir)
check('B6 present 只记这两段', JSON.stringify(cur.present) === JSON.stringify(['replay', 'project']), JSON.stringify(cur.present))
const resolved = Meow.resolveRuntimeInjectOpts(ws, dir, { injectMaxChars: 4800 }, 'replay')
check(
  'B7 initial 继续继承配置 4800，replay 用覆盖 3600，project 用 1800',
  resolved.injectMaxChars === 3600 && Budget.readInjectionBudgetPanel({ workspace: ws, dir, config }).body.includes('首轮 4800 字 / 重放 3600 字'),
  `replay=${resolved.injectMaxChars} project=${resolved.injectProjectMaxChars}`,
)
check('B8 子段没覆盖时继承，不被写成默认值', resolved.injectSnapshotMaxChars === 2800 && resolved.injectWrittenMaxChars === 900, `${resolved.injectSnapshotMaxChars}/${resolved.injectWrittenMaxChars}`)
check('B9 source=runtime 且带文件路径', resolved.injectBudgetSource === 'runtime' && resolved.injectBudgetPath === budgetPath, resolved.injectBudgetSource)

// ── 三、子段夹取要出声 ─────────────────────────────────────────────────────────
const clamped = Meow.writeRuntimeInjectBudget(ws, dir, { replay: 2000, snapshot: 5000, written: 3000, project: 5000 }, { reason: '探针：夹取', source: 'memory_admin' })
check(
  'B10 project/snapshot 大于 replay 时夹到 2000，并在 adjustments 里说出来',
  clamped.project === 2000 && clamped.snapshot === 2000 && clamped.written === 2000 && clamped.adjustments.length === 3,
  JSON.stringify(clamped.adjustments),
)
const clampPanel = Budget.setInjectionBudget({ workspace: ws, dir, inject: { replay: 2100, project: 9999 }, config })
check('B11 写面板把「这次夹过」印出来', clampPanel.body.includes('这次夹过') && clampPanel.body.includes('project'), clampPanel.body.split('\n').slice(-2).join(' / '))

// ── 四、真构建立即生效 + 日志 ──────────────────────────────────────────────────
db.insert({
  level: 'soul',
  title: '探针灵魂',
  content: `SOUL_BUDGET ${'S'.repeat(600)}`,
  importance: 3,
  keywords: ['预算'],
})
db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'alpha',
  title: 'Alpha 预算总览',
  content: `ALPHA_BUDGET ${'A'.repeat(600)}`,
  importance: 3,
  keywords: ['预算'],
})
Meow.writeRuntimeInjectBudget(ws, dir, { initial: 3000, replay: 1600, snapshot: 700, project: 800, written: 300 }, { reason: '探针：真构建', source: 'memory_admin' })
const first = Meow.buildInjection(db, ws, 's-budget', '', { injectMode: 'compiler', injectMaxChars: 4800 }, dir)
const replay = Meow.buildReinjection(db, ws, 's-budget', ['alpha'], { injectMode: 'compiler', injectMaxChars: 4800, currentProject: 'alpha' }, dir)
check('B12 首轮按运行时 initial=3000 封顶', first?.budget?.cap === 3000 && first.text.length <= 3000, `${first?.budget?.cap}/${first?.text.length}`)
check('B13 重放按运行时 replay=1600 封顶', replay?.budget?.cap === 1600 && replay.text.length <= 1600, `${replay?.budget?.cap}/${replay?.text.length}`)
check('B14 两次构建的 source 都是 runtime', first?.budget?.source === 'runtime' && replay?.budget?.source === 'runtime', `${first?.budget?.source}/${replay?.budget?.source}`)
const logLines = readFileSync(logPath, 'utf8').split(/\r?\n/).filter((l) => l.includes('inject-snapshot'))
check('B15 两种快照都落账，且带 cap / source / mode', logLines.some((l) => l.includes('kind=initial') && l.includes('cap=3000') && l.includes('source=runtime')) && logLines.some((l) => l.includes('kind=replay') && l.includes('cap=1600')), `${logLines.length} 行`)

// ── 五、dream 水位：只给建议、不自动改 ────────────────────────────────────────
const beforeDream = readFileSync(budgetPath, 'utf8')
appendFileSync(logPath, '[2026-12-10 12:00:00] inject-snapshot kind=replay chars=1520 cap=1600 source=runtime mode=compiler ids=8\n')
appendFileSync(logPath, '[2026-12-10 12:10:00] inject-snapshot kind=replay chars=1580 cap=1600 source=runtime mode=compiler ids=9\n')
const dream = Budget.injectBudgetDreamReport({ workspace: ws, dir })
check('B16 连续两次重放 ≥95% 时给出调法（抬 replay / 压 project）', dream.includes('连续两次重放 ≥95%') && dream.includes('把 replay 抬 200–400 字'), dream.split('\n').slice(-2).join(' / '))
check('B17 建议段明说「不自动改」', dream.includes('只给建议，不自动改'))
check('B18 dream 报告一个字都没改预算文件', readFileSync(budgetPath, 'utf8') === beforeDream)
writeFileSync(logPath, '[2026-12-10 12:20:00] inject-snapshot kind=replay chars=400 cap=1600 source=runtime mode=compiler ids=2\n')
const cool = Budget.injectBudgetDreamReport({ workspace: ws, dir })
check('B19 水位不到 80% 时说「先别抬」', cool.includes('都不到 80%') && cool.includes('先别抬'))

// ── 六、坏 JSON fail-open ─────────────────────────────────────────────────────
writeFileSync(budgetPath, '{ this is not json', 'utf8')
const bad = Meow.readRuntimeInjectBudget(ws, dir)
check('B20 坏 JSON 读成 invalid，不抛、不假装没文件', bad?.invalid === true && Boolean(bad.error), String(bad?.error).slice(0, 40))
const badOpts = Meow.resolveRuntimeInjectOpts(ws, dir, { injectMaxChars: 4800 }, 'replay')
check('B21 坏文件时退回配置值，source=runtime-invalid', badOpts.injectMaxChars === 4800 && badOpts.injectBudgetSource === 'runtime-invalid', `${badOpts.injectMaxChars}/${badOpts.injectBudgetSource}`)
const badBuild = Meow.buildInjection(db, ws, 's-bad', '', { injectMode: 'compiler', injectMaxChars: 4800 }, dir)
check('B22 注入照跑（不会因为坏文件消失）', Boolean(badBuild?.text) && badBuild.budget.source === 'runtime-invalid', badBuild?.budget?.source)
const badPanel = Budget.readInjectionBudgetPanel({ workspace: ws, dir, config })
check('B23 面板说「读不出来」并给出 reset 修法', badPanel.body.includes('读不出来') && badPanel.body.includes('"reset":true'))
check('B24 坏文件时 dream 报告不硬编水位', Budget.injectBudgetDreamReport({ workspace: ws, dir }) === '')

// ── 七、reset 只删文件 ───────────────────────────────────────────────────────
const resetPanel = Budget.setInjectionBudget({ workspace: ws, dir, inject: { reset: true }, config })
check('B25 reset 删掉预算文件并明说库与配置没动', !existsSync(budgetPath) && resetPanel.body.includes('库和配置都没动'))
check('B26 reset 后记忆库那条还在', db.list('fact').some((r) => r.id === keep.id))
check('B27 reset 后读回 null、source 回 config', Meow.readRuntimeInjectBudget(ws, dir) === null && Meow.resolveRuntimeInjectOpts(ws, dir, { injectMaxChars: 4800 }, 'replay').injectBudgetSource === 'config')

// ── 八、工具口与工作区缺失 ───────────────────────────────────────────────────
const tools = createUnifiedTools({ bridge: { call: async () => ({ text: '' }), exec: async () => ({}) }, config })
const admin = tools.find((t) => t.name === 'memory_admin')
const exec = { agent: { session: { header: { cwd: ws } } } }
const toolText = (r) => (typeof r === 'string' ? r : String(r?.text ?? r?.body ?? ''))
const toolRead = toolText(await admin.execute({ action: 'inject_budget' }, exec))
check('B27b 工具口（不给 inject）走只读面板，并说出「还没有覆盖文件」', toolRead.includes('还没有运行时覆盖文件') && toolRead.includes('inject_budget'))
const toolWrite = toolText(await admin.execute({ action: 'inject_budget', inject: { replay: 2400, reason: '探针：工具口' } }, exec))
check('B27c 工具口（给 inject）真的写盘，且回执给出回滚路', toolWrite.includes('已写入') && toolWrite.includes('reset') && JSON.parse(readFileSync(budgetPath, 'utf8')).replay === 2400, toolWrite.split('\n')[0])
const dreamAfterTool = Budget.injectBudgetDreamReport({ workspace: ws, dir })
check('B27d 工具口写入后 dream 报告立刻读得到水位', dreamAfterTool.includes('— 注入水位 —') && dreamAfterTool.includes('最近'))
const injectSchema = admin?.parameters?.properties?.inject
check('B28 memory_admin 的 action 枚举里有 inject_budget', admin?.parameters?.properties?.action?.enum?.includes('inject_budget'))
check(
  'B29 schema 里的五段与 reset 都在，且没有多余键',
  injectSchema && ['initial', 'replay', 'snapshot', 'project', 'written', 'reason', 'reset'].every((k) => k in injectSchema.properties) && injectSchema.additionalProperties === false,
  Object.keys(injectSchema?.properties ?? {}).join(','),
)
const noWs = Budget.readInjectionBudgetPanel({ workspace: '', dir, config })
check('B30 拿不到工作区时只读面板说清「说不清位置」', noWs.body.includes('拿不到工作区') && noWs.body.includes('注入本身还在用配置值跑'))
let threw = false
try {
  Budget.setInjectionBudget({ workspace: '', dir, inject: { replay: 2000 }, config })
} catch (e) {
  threw = /拿不到工作区/.test(String(e?.message ?? e))
}
check('B31 拿不到工作区时写入口拒绝，不写到别处', threw)

// ── 九、P151：配置里的 injectMaxChars 要能进面板（meow 段 → 工具视图） ────────
const { resolveConfig, surfaceConfig } = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const rc = resolveConfig({ injectMaxChars: 9000 })
check('B32 配置解析把 injectMaxChars 归到 meow 段', rc.meow.injectMaxChars === 9000 && rc.macro.injectMaxChars === undefined)
const merged = surfaceConfig(rc.macro, rc.meow)
check('B33 工具视图并进这个值，macro 段原有的键一个不少', merged.injectMaxChars === 9000 && merged.ambient !== undefined && merged.ambientMaxChars !== undefined)
const dir2 = '.dsh-meow'
const wsClean = join(tmp, 'clean-ws')
mkdirSync(join(wsClean, dir2), { recursive: true })
const panelConfigured = Budget.readInjectionBudgetPanel({ workspace: wsClean, dir: dir2, config: { injectMaxChars: 9000 } })
check('B34 面板照配置值念 9000，不再说「没设」', panelConfigured.body.includes('injectMaxChars=9000') && !panelConfigured.body.includes('injectMaxChars 没设'), panelConfigured.body.split('\n')[2] ?? '')
const zeroPanel = Budget.readInjectionBudgetPanel({ workspace: wsClean, dir: dir2, config: { injectMaxChars: 0 } })
check('B35 显式 0 说清「= 不按字数截 / 不限」，不冒充「没设」', zeroPanel.body.includes('injectMaxChars=0') && zeroPanel.body.includes('不按字数截') && zeroPanel.body.includes('不限') && !zeroPanel.body.includes('没单独设') && !zeroPanel.body.includes('injectMaxChars 没设'), zeroPanel.body.split('\n')[2] ?? '')

// [issue #2 B4] 面板念的数必须就是执行侧解析出来的那个数：两边读同一份合并配置。
const panelMerged = Budget.readInjectionBudgetPanel({ workspace: wsClean, dir: dir2, config: merged })
check('B36 面板的生效值 = 执行 resolver 的值', panelMerged.body.includes('9000 字（生效）') && Meow.resolveRuntimeInjectOpts(wsClean, dir2, { injectMaxChars: merged.injectMaxChars }, 'initial').injectMaxChars === 9000, panelMerged.body.split('\n')[2] ?? '')
// 没有覆盖文件时，子段没有覆盖可言：面板要写「默认」，不许把编译默认说成「生效」或「继承」。
const projLine = panelMerged.body.split('\n').find((one) => one.includes('重放·项目段')) ?? ''
check('B37 没有覆盖文件时子段标「默认」，不冒充生效/继承', projLine.includes('（默认）') && !projLine.includes('（生效）') && !projLine.includes('（继承）'), projLine)

// ── 十、P293：小数预算不许静默取整 ─────────────────────────────────────────────
const budgetPathFor = (w) => join(w, dir, 'inject-budget.json')
const wsFrac = join(tmp, 'frac-ws')
mkdirSync(join(wsFrac, dir), { recursive: true })
const fracIn = Meow.writeRuntimeInjectBudget(wsFrac, dir, { replay: 2500.5 }, { reason: 'P293：范围内小数' })
const fracInNote = fracIn.adjustments.join('；')
check(
  'P293a 范围内小数 replay=2500.5 取整为 2501，并说清原值、只认整数与四舍五入',
  fracIn.replay === 2501 && fracInNote.includes('replay 给的是 2500.5') && fracInNote.includes('注入预算只认整数') && fracInNote.includes('四舍五入') && fracInNote.includes('2501'),
  fracInNote,
)
const fracOut = Meow.writeRuntimeInjectBudget(wsFrac, dir, { written: 50.5 }, { reason: 'P293：越界小数' })
const fracOutNote = fracOut.adjustments.join('；')
check(
  'P293b 越界小数 written=50.5 保留原值并同时说明取整 51 与封顶 300',
  fracOut.written === 300 && fracOutNote.includes('written 给的是 50.5') && fracOutNote.includes('四舍五入后是 51') && fracOutNote.includes('按 300 算') && !fracOutNote.includes('written 从 51 夹到 300'),
  fracOutNote,
)
writeFileSync(budgetPathFor(wsFrac), JSON.stringify({ version: 1, replay: 2500.5, reason: 'P293：手改小数' }), 'utf8')
const fracReadPanel = Budget.readInjectionBudgetPanel({ workspace: wsFrac, dir, config })
check(
  'P293c 手改文件里的小数在只读面板里说明「读入时夹过」与原值 2500.5',
  fracReadPanel.body.includes('读入时夹过') && fracReadPanel.body.includes('replay 给的是 2500.5') && fracReadPanel.body.includes('注入预算只认整数'),
  fracReadPanel.body.split('\n').filter((l) => l.includes('夹过') || l.includes('replay：')).join(' / '),
)
const wsFracTool = join(tmp, 'frac-tool-ws')
mkdirSync(join(wsFracTool, dir), { recursive: true })
const fracExec = { agent: { session: { header: { cwd: wsFracTool } } } }
const fracToolOut = toolText(await admin.execute({ action: 'inject_budget', inject: { replay: 2400.4, reason: 'P293：工具口' } }, fracExec))
check(
  'P293d 工具口 replay=2400.4 回执带小数说明并落 2400',
  fracToolOut.includes('这次夹过') && fracToolOut.includes('replay 给的是 2400.4') && fracToolOut.includes('注入预算只认整数') && fracToolOut.includes('2400') && JSON.parse(readFileSync(budgetPathFor(wsFracTool), 'utf8')).replay === 2400,
  fracToolOut.split('\n').filter((l) => l.includes('夹过')).join(' / '),
)
const wsPlain = join(tmp, 'plain-int-ws')
mkdirSync(join(wsPlain, dir), { recursive: true })
const plainInt = Meow.writeRuntimeInjectBudget(wsPlain, dir, { replay: 2400 }, { reason: 'P293：整数对照' })
check(
  'P293e 整数预算正对照：不报四舍五入，也不带夹过说明',
  plainInt.replay === 2400 && plainInt.adjustments.length === 0 && !plainInt.adjustments.join('；').includes('只认整数'),
  JSON.stringify(plainInt.adjustments),
)
const fracStr = Meow.writeRuntimeInjectBudget(wsFrac, dir, { replay: '2500.5' }, { reason: 'P293：字符串小数' })
check(
  'P293f 字符串小数也保留原样「2500.5」并说明取整到 2501',
  fracStr.replay === 2501 && fracStr.adjustments.join('；').includes('replay 给的是「2500.5」') && fracStr.adjustments.join('；').includes('2501'),
  fracStr.adjustments.join('；'),
)

// ── 十一、P294：写回执要带 present，刚写的覆盖值不能标成「继承」 ──────────────────
const wsPresentA = join(tmp, 'present-a-ws')
mkdirSync(join(wsPresentA, dir), { recursive: true })
const savedPresentA = Meow.writeRuntimeInjectBudget(wsPresentA, dir, { replay: 2300 }, { reason: 'P294：覆盖标签' })
check(
  'P294a 写预算的回执带 present 且含刚写入的 replay',
  Array.isArray(savedPresentA.present) && savedPresentA.present.includes('replay'),
  JSON.stringify(savedPresentA.present),
)
const setPresentA = Budget.setInjectionBudget({ workspace: wsPresentA, dir, inject: { replay: 2300 }, config })
check(
  'P294b 工具口写完后，刚写的 replay 标「覆盖」而不是「继承」',
  setPresentA.body.includes('重放总上限（replay）：2300 字（覆盖）') && !setPresentA.body.includes('2300 字（继承）'),
  setPresentA.body.split('\n').find((one) => one.includes('重放总上限')) ?? '',
)
const wsPresentB = join(tmp, 'present-b-ws')
mkdirSync(join(wsPresentB, dir), { recursive: true })
Meow.writeRuntimeInjectBudget(wsPresentB, dir, { initial: 3000 }, { reason: 'P294：先前覆盖' })
const savedPresentB = Meow.writeRuntimeInjectBudget(wsPresentB, dir, { replay: 2400 }, { reason: 'P294：合并覆盖' })
const setPresentB = Budget.setInjectionBudget({ workspace: wsPresentB, dir, inject: { replay: 2400 }, config })
check(
  'P294c 多次写入时 present 保留旧覆盖段并并入新段',
  Array.isArray(savedPresentB.present) && savedPresentB.present.includes('initial') && savedPresentB.present.includes('replay') && setPresentB.body.includes('首轮总上限（initial）：3000 字（覆盖）') && setPresentB.body.includes('重放总上限（replay）：2400 字（覆盖）'),
  JSON.stringify(savedPresentB.present),
)
const wsPresentC = join(tmp, 'present-c-ws')
mkdirSync(join(wsPresentC, dir), { recursive: true })
const cleanPresentPanel = Budget.readInjectionBudgetPanel({ workspace: wsPresentC, dir, config })
check(
  'P294d 正对照：没有覆盖文件时显示「生效」，不冒出「覆盖」',
  cleanPresentPanel.body.includes('首轮总上限（initial）：4800 字（生效）') && !cleanPresentPanel.body.includes('（覆盖）'),
  cleanPresentPanel.body.split('\n').find((one) => one.includes('首轮总上限')) ?? '',
)

// ── 十二、P419：省略 reason 沿用旧理由，显式空串才清掉 ─────────────────────────
const wsReason = join(tmp, 'reason-ws')
mkdirSync(join(wsReason, dir), { recursive: true })
Budget.setInjectionBudget({ workspace: wsReason, dir, inject: { replay: 3000, reason: 'P419：先写理由' }, config })
const setReasonB = Budget.setInjectionBudget({ workspace: wsReason, dir, inject: { project: 1200 }, config })
const readReasonB = Meow.readRuntimeInjectBudget(wsReason, dir)
check(
  'P419a 省略 reason 再写预算时沿用旧理由，不在回执里偷偷消失',
  readReasonB.reason === 'P419：先写理由' && setReasonB.body.includes('理由：P419：先写理由'),
  `reason=${JSON.stringify(readReasonB.reason)} / ${setReasonB.body.split('\n').find((one) => one.includes('理由')) ?? '(无理由行)'}`,
)
const setReasonC = Budget.setInjectionBudget({ workspace: wsReason, dir, inject: { written: 700, reason: '' }, config })
const readReasonC = Meow.readRuntimeInjectBudget(wsReason, dir)
check(
  'P419b 显式给空串 reason 才把旧理由清掉，回执也不再印理由',
  readReasonC.reason === '' && !setReasonC.body.includes('理由：'),
  `reason=${JSON.stringify(readReasonC.reason)}`,
)

// ── 十三、P546：预算的读、写、重置都要守住工作区的目录边界 ───────────────────
const p546Base = join(tmp, 'p546-links')
const p546Outside = join(p546Base, 'outside')
const p546Ws = join(p546Base, 'ws')
mkdirSync(p546Outside, { recursive: true })
mkdirSync(p546Ws, { recursive: true })
const p546File = join(p546Outside, 'inject-budget.json')
const p546Original = JSON.stringify({ version: 1, replay: 2500, reason: 'P546-EXTERNAL-私有理由' })
writeFileSync(p546File, p546Original, 'utf8')
symlinkSync(p546Outside, join(p546Ws, dir), 'junction')
const p546Exec = { agent: { session: { header: { cwd: p546Ws } } } }
const p546Panel = Budget.readInjectionBudgetPanel({ workspace: p546Ws, dir, config })
check(
  'P546a 联接后预算面板不读取外部文件，不吐外部理由',
  p546Panel.body.includes('符号链接') && p546Panel.body.includes('这次没读') && !p546Panel.body.includes('P546-EXTERNAL-私有理由'),
  p546Panel.body.split('\n')[0],
)
const p546Write = toolText(await admin.execute({ action: 'inject_budget', inject: { replay: 3100, reason: 'P546-WRITTEN-OUTSIDE' } }, p546Exec))
check(
  'P546b 联接后工具口不写外部预算，外部原文件逐字节不动',
  p546Write.includes('这次没改注入预算') && p546Write.includes('符号链接') && readFileSync(p546File, 'utf8') === p546Original,
  `outside=${JSON.stringify(readFileSync(p546File, 'utf8'))} reply=${p546Write.split('\n')[0]}`,
)
writeFileSync(p546File, p546Original, 'utf8')
const p546Reset = toolText(await admin.execute({ action: 'inject_budget', inject: { reset: true } }, p546Exec))
check(
  'P546c 联接后 reset 不删除外部预算，仍保留原文并明确拒绝',
  p546Reset.includes('这次没改注入预算') && p546Reset.includes('符号链接') && existsSync(p546File) && readFileSync(p546File, 'utf8') === p546Original,
  `exists=${existsSync(p546File)} reply=${p546Reset.split('\n')[0]}`,
)
const p546DirectRead = Meow.readRuntimeInjectBudget(p546Ws, dir)
const p546DirectClear = Meow.clearRuntimeInjectBudget(p546Ws, dir)
writeFileSync(p546File, p546Original, 'utf8')
let p546DirectWriteBlocked = false
try {
  Meow.writeRuntimeInjectBudget(p546Ws, dir, { replay: 3200 }, { reason: 'P546-VENDOR-WRITE' })
} catch {
  p546DirectWriteBlocked = true
}
const p546DirectText = existsSync(p546File) ? readFileSync(p546File, 'utf8') : ''
check(
  'P546d 底层预算读写同样不穿透联接：读不到、删不掉、写不进',
  p546DirectRead === null && p546DirectClear === false && p546DirectWriteBlocked && p546DirectText === p546Original,
  `read=${p546DirectRead === null ? 'null' : 'external'} clear=${p546DirectClear} writeBlocked=${p546DirectWriteBlocked} outside=${p546DirectText === p546Original ? 'same' : 'changed'}`,
)
const p546Plain = join(tmp, 'p546-plain-ws')
mkdirSync(p546Plain, { recursive: true })
const p546PlainExec = { agent: { session: { header: { cwd: p546Plain } } } }
const p546PlainFile = join(p546Plain, dir, 'inject-budget.json')
const p546PlainWrite = toolText(await admin.execute({ action: 'inject_budget', inject: { replay: 3100, reason: 'P546 正常写入' } }, p546PlainExec))
const p546PlainSaved = existsSync(p546PlainFile) ? JSON.parse(readFileSync(p546PlainFile, 'utf8')) : null
const p546PlainReset = toolText(await admin.execute({ action: 'inject_budget', inject: { reset: true } }, p546PlainExec))
check(
  'P546e 正对照：普通工作区仍可写入、读回并 reset',
  p546PlainWrite.includes('已写入') && p546PlainSaved?.replay === 3100 && p546PlainReset.includes('已删除') && !existsSync(p546PlainFile),
  `saved=${p546PlainSaved?.replay} resetRemoved=${!existsSync(p546PlainFile)}`,
)

// ── 十四、P637：分步覆盖仍须守住父子关系，面板只把实际生效值说成生效 ─────────────
const wsP637a = join(tmp, 'p637-single-child-ws')
mkdirSync(join(wsP637a, dir), { recursive: true })
Meow.writeRuntimeInjectBudget(wsP637a, dir, { replay: 1800 }, { reason: 'P637a 先设重放' })
const p637aSaved = Meow.writeRuntimeInjectBudget(wsP637a, dir, { project: 5000 }, { reason: 'P637a 再调项目' })
const p637aRaw = JSON.parse(readFileSync(budgetPathFor(wsP637a), 'utf8'))
check(
  'P637a 已有 replay=1800 时单改 project=5000：落盘夹到1800并报告调整，不把继承默认值写进文件',
  p637aSaved.project === 1800 && p637aRaw.project === 1800 && p637aRaw.replay === 1800 && p637aRaw.snapshot === undefined && p637aRaw.written === undefined && p637aSaved.adjustments.some((s) => s.includes('project') && s.includes('1800')),
  `project=${p637aRaw.project} adjustments=${JSON.stringify(p637aSaved.adjustments)}`,
)
const p637aOpts = Meow.resolveRuntimeInjectOpts(wsP637a, dir, {}, 'replay')
check(
  'P637b 落盘值与执行解析一致：project/replay 都是1800，未写的 written 仍按默认/上限继承',
  p637aOpts.injectProjectMaxChars === 1800 && p637aOpts.injectMaxChars === 1800 && p637aOpts.injectWrittenMaxChars === 900,
  `project=${p637aOpts.injectProjectMaxChars} replay=${p637aOpts.injectMaxChars} written=${p637aOpts.injectWrittenMaxChars}`,
)
const p637Tool = toolText(await admin.execute({ action: 'inject_budget', inject: { replay: 1800, reason: 'P637c 先设重放' } }, { agent: { session: { header: { cwd: wsP637a } } } }))
const p637ToolChild = toolText(await admin.execute({ action: 'inject_budget', inject: { project: 5000, reason: 'P637c 单改项目' } }, { agent: { session: { header: { cwd: wsP637a } } } }))
check(
  'P637c 工具口分步写回执念的是1800，并明确带着这次夹过说明',
  p637Tool.includes('已写入') && p637ToolChild.includes('重放·项目段（project）：1800 字（覆盖）') && p637ToolChild.includes('这次夹过') && p637ToolChild.includes('project 不能大于 replay') && JSON.parse(readFileSync(budgetPathFor(wsP637a), 'utf8')).project === 1800,
  p637ToolChild.split('\n').filter((l) => l.includes('project') || l.includes('夹过')).join(' / '),
)
const wsP637d = join(tmp, 'p637-lower-replay-ws')
mkdirSync(join(wsP637d, dir), { recursive: true })
Budget.setInjectionBudget({ workspace: wsP637d, dir, inject: { replay: 4000, snapshot: 3600, project: 3000 }, config: { injectMaxChars: 6000, injectMode: 'compiler' } })
const p637d = Budget.setInjectionBudget({ workspace: wsP637d, dir, inject: { replay: 2000, reason: 'P637d 只降重放' }, config: { injectMaxChars: 6000, injectMode: 'compiler' } })
const p637dRaw = JSON.parse(readFileSync(budgetPathFor(wsP637d), 'utf8'))
const p637dOpts = Meow.resolveRuntimeInjectOpts(wsP637d, dir, {}, 'replay')
check(
  'P637d 已有明确子段时只降 replay：落盘、回执、解析都把 snapshot/project 收到2000，并逐项报告',
  p637dRaw.replay === 2000 && p637dRaw.snapshot === 2000 && p637dRaw.project === 2000 && p637dOpts.injectSnapshotMaxChars === 2000 && p637dOpts.injectProjectMaxChars === 2000 && p637d.body.includes('这次夹过') && p637d.body.includes('snapshot 不能大于 replay') && p637d.body.includes('project 不能大于 replay'),
  `raw=${p637dRaw.replay}/${p637dRaw.snapshot}/${p637dRaw.project} adjustments=${JSON.stringify(p637dRaw.adjustments ?? [])}`,
)
const wsP637e = join(tmp, 'p637-config-cap-ws')
mkdirSync(join(wsP637e, dir), { recursive: true })
const p637Cfg = { injectMaxChars: 3000, injectMode: 'compiler' }
const p637e = Budget.setInjectionBudget({ workspace: wsP637e, dir, inject: { project: 5000, reason: 'P637e 配置更小' }, config: p637Cfg })
const p637eRaw = JSON.parse(readFileSync(budgetPathFor(wsP637e), 'utf8'))
const p637eOpts = Meow.resolveRuntimeInjectOpts(wsP637e, dir, { injectMaxChars: 3000 }, 'replay')
const p637ePanel = Budget.readInjectionBudgetPanel({ workspace: wsP637e, dir, config: p637Cfg })
check(
  'P637e 配置总上限3000盖住请求的 project=5000：保留请求覆盖3000以上，但写回执和只读面板都明确实际生效3000',
  p637eRaw.project === 5000 && p637eOpts.injectProjectMaxChars === 3000 && p637e.body.includes('重放·项目段（project）：5000 字（覆盖；实际生效 3000 字）') && p637e.body.includes('项目段 5000 → 3000 字') && p637ePanel.body.includes('实际生效 3000 字'),
  p637e.body.split('\n').filter((l) => l.includes('project') || l.includes('约束')).join(' / '),
)

// ── 十五、P707：dream 水位日志读失败不许冒充没有快照 ────────────────────────────
const wsP707read = join(tmp, 'p707-unreadable-ws')
const wsP707miss = join(tmp, 'p707-missing-ws')
const wsP707empty = join(tmp, 'p707-empty-ws')
for (const w of [wsP707read, wsP707miss, wsP707empty]) {
  mkdirSync(join(w, dir), { recursive: true })
  Meow.writeRuntimeInjectBudget(w, dir, { replay: 2500 }, { reason: 'P707：水位日志读取边界' })
}
mkdirSync(join(wsP707read, dir, 'dream-debug.log'), { recursive: true })
writeFileSync(join(wsP707empty, dir, 'dream-debug.log'), '', 'utf8')
const p707read = Budget.injectBudgetDreamReport({ workspace: wsP707read, dir })
check(
  'P707a 日志读不出来：明确报错并点名 dream-debug.log / EISDIR，不冒充还没有 inject-snapshot 记录',
  p707read.includes('注入水位') && p707read.includes('读不出来') && p707read.includes('dream-debug.log') && p707read.includes('EISDIR') && !p707read.includes('还没有 inject-snapshot 记录') && !p707read.includes('先跑一轮注入再看'),
  p707read.split('\n').slice(1).join(' / '),
)
const p707miss = Budget.injectBudgetDreamReport({ workspace: wsP707miss, dir })
check(
  'P707b 正对照：覆盖文件在而日志确实没生成，仍明说还没有 inject-snapshot 记录',
  p707miss.includes('覆盖文件在') && p707miss.includes('还没有 inject-snapshot 记录'),
  p707miss.split('\n').slice(1).join(' / '),
)
const p707empty = Budget.injectBudgetDreamReport({ workspace: wsP707empty, dir })
check(
  'P707c 正对照：日志真读到了但没有任何快照，仍给原来的无记录提示而不是读失败',
  p707empty.includes('还没有 inject-snapshot 记录') && !p707empty.includes('读不出来'),
  p707empty.split('\n').slice(1).join(' / '),
)

console.log(`\n${fail === 0 ? 'ALL PASS' : `${fail} FAILURE(S)`} (${pass} pass, ${fail} fail)`)
console.log(`临时目录：${tmp}`)
process.exit(fail === 0 ? 0 : 1)
