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
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs'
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

console.log(`\n${fail === 0 ? 'ALL PASS' : `${fail} FAILURE(S)`} (${pass} pass, ${fail} fail)`)
console.log(`临时目录：${tmp}`)
process.exit(fail === 0 ? 0 : 1)
