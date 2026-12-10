/**
 * 项目全景的预算账（0.6.63）。
 *
 * 量的是什么：`memory_project` 是全部工具里最大的一支回执（真库账本 30 次调用平均
 * **11,581 字**，见 cost.jsonl），0.6.63 给它加了「目录 + 每条首句」的压缩视图。
 * 这个探针盯三件事：
 *   · **不削弱**：回执本来就短（≤ 上限）时逐字节原样返回；`budget=0` 逐字节等于旧行为；
 *     三类「空回答」（名字对不上 / 别的层还有 / 真没有）一个字都不压。
 *   · **压缩真发生**：超过上限时按组列目录，每条留完整 id + 层 + 首句，尾巴自报压了多少。
 *   · **出口都在**：`group=` 只看一组、`limit=` 每组几条、极小上限时不许假装是全景。
 *
 * 夹具自己建库（临时工作区 + 真 meow 引擎写表），不碰任何运行中的库。
 */
import { mkdtempSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const P = await import(pathToFileURL(join(root, 'lib/macro/defs/project.js')).href)
const Projects = await import(pathToFileURL(join(root, 'lib/macro/projects.js')).href)
const S = await import(pathToFileURL(join(root, 'lib/macro/shortid.js')).href)
const C = await import(pathToFileURL(join(root, 'lib/macro/contract.js')).href)
const R = await import(pathToFileURL(join(root, 'lib/macro/defs/remember.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)

const WS = mkdtempSync(join(tmpdir(), 'probe-project-'))
mkdirSync(join(WS, '.dsh-meow'), { recursive: true })
const DIR = '.dsh-meow'
const PROJECT = '探针项目'
const NOW = Date.UTC(2026, 10, 25, 6, 0, 0)

const db = Meow.getDb(WS, DIR)
const insert = (table, row) =>
  db
    .p(
      `INSERT INTO ${table} (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at${table === 'project' ? ', project, subcategory' : ', project'}) VALUES (?,?,?,?,?,?,?,?,?,?${table === 'project' ? ',?,?' : ',?'})`,
    )
    .run(
      row.id,
      row.title ?? '',
      row.content,
      row.importance ?? 2,
      '["探针"]',
      row.status ?? 'active',
      0,
      0,
      NOW,
      NOW,
      row.project ?? PROJECT,
      ...(table === 'project' ? [row.subcategory ?? 'overview'] : []),
    )

// 决策 4 条 / 结构 2 条 / 待办 1 条 / 已完结待办 1 条 / 准则 1 条 —— 目录行加起来超过 3000 字。
for (let i = 1; i <= 4; i += 1) insert('project', { id: `0mprojdec${i}`, subcategory: 'decisions', content: `第 ${i} 条决策的第一句。后面还有一句不该出现在目录里。` })
for (let i = 1; i <= 2; i += 1) insert('project', { id: `0mprojstr${i}`, subcategory: 'structure', content: `第 ${i} 条结构说明。第二句同样不进目录。` })
insert('project', { id: '0mprojtod1', subcategory: 'todo', content: '还没做完的一件事。细节在这里。' })
insert('project', { id: '0mprojtod2', subcategory: 'todo', status: 'stale', content: '已经做完的一件事。细节在这里。' })
insert('project', { id: '0mprojov1', subcategory: 'overview', content: '探针项目的定位：用来验证项目画像。' })
insert('project', { id: '0mprojops1', subcategory: 'ops', content: '0.51.0 发布：项目画像进入 memory_project 顶部。' })
insert('project', { id: '0mprojver1', subcategory: 'decisions', content: '0.50.0 发布：CLI search 参数面补齐。' })
insert('rules', { id: '0mprojrul1', content: '这个项目的准则第一条。' })
// 只读项目索引的夹具：一个近义名、一个归档项目、一个待隐藏的事实。
insert('fact', { id: '0mprojfac1', project: `${PROJECT}旧名`, content: '旧名项目的一条事实。' })
insert('project', { id: '0mprojarc1', project: '归档项目', status: 'archived', subcategory: 'overview', content: '归档项目不该出现在索引里。' })
insert('project', { id: '0mprojen1', project: '宏记忆插件', subcategory: 'overview', content: '中英近义名的夹具。' })

const exec = { agent: { session: { header: { cwd: WS } } } }
/** 桩 flow：`memory_project` 的引擎回执由这里给（真库那份引擎渲染太短，撑不满压缩条件）。 */
const LONG = '【探针项目】全景原文。'.repeat(700) // ≈ 7700 字
const flow = (text) => ({ call: async () => ({ text }) })
// 配置走真实插件的形状：`projectMaxChars` 由 zod 默认值填进来，探针这里显式给同一个值。
const tool = (text, config = { projectMaxChars: P.PROJECT_MAX_CHARS }) => P.createProject({ flow: flow(text), config, meowDir: () => DIR })

let failures = 0
const ok = (cond, label, detail) => {
  if (!cond) failures += 1
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `  ${detail}` : ''}`)
}
const run = async (text, args, config) => String(await tool(text, config).execute({ project: PROJECT, ...args }, exec))

// P1 不削弱：老出口 `profile:false` 对短回执逐字节原样；默认画像另算 P1b。
const short = '【探针项目】这个项目只有一句话。'
ok((await run(short, { profile: false })) === short, 'P1 短回执 profile=false 逐字节原样（压缩只在超上限时发生）')
const shortProfile = await run(short, {})
ok(shortProfile.startsWith('【项目画像：探针项目】') && shortProfile.includes(short), 'P1b 短回执默认先给画像，原文不丢')

// P2 压缩：超上限时按组列目录，每条留 id / 层 / 首句。
const big = await run(LONG, {})
ok(big.length <= P.PROJECT_MAX_CHARS + 120, 'P2 压缩回执不超上限', `${big.length} 字 ≤ ${P.PROJECT_MAX_CHARS}+尾巴`)
ok(/§ 决策 5 条/.test(big) && /§ 结构 2 条/.test(big) && /§ 准则 1 条/.test(big), 'P2 分组标题带条数（决策/结构/准则）')
ok(big.includes('[0mprojdec1]') && big.includes('[0mprojru]'), 'P2 每条留 id（0.6.64 最短唯一前缀，仍是 memory_read 的把手）')
ok(!/[\[（]0mprojde[\]）]/.test(big) && !/[\[（]0mprojst[\]）]/.test(big), 'P2 会撞车的前缀必须加长到能唯一定位（8 位切法在这里指两条）')
ok(big.includes('project ') || big.includes(' rules '), 'P2 每条留层名')
ok(!big.includes('后面还有一句不该出现在目录里'), 'P2 目录只留首句，不带第二句')
ok(/原文 \d+ 字 → 这份 \d+ 字/.test(big), 'P2 尾巴自报「原文多少 → 这份多少」')
ok(big.includes('budget=0') && big.includes('memory_read('), 'P2 尾巴给出全量与全文两条出口')

// P3 budget=0 逐字节等于旧行为。
ok((await run(LONG, { budget: 0 })) === LONG, 'P3 budget=0 逐字节原样（旧行为）')

// P4 group 只看一组。
const only = await run(LONG, { group: 'decisions' })
ok(/§ 决策 5 条/.test(only) && !/§ 结构/.test(only) && !only.includes('0mprojstr1'), 'P4 group=decisions 只列这一组')
ok(only.length < big.length, 'P4 只看一组比全组目录更短', `${only.length} < ${big.length}`)

// P5 limit 每组最多几条。
const lim = await run(LONG, { group: 'decisions', limit: 1 })
ok((lim.match(/^- \[0mprojdec\d\]/gm) ?? []).length === 1, 'P5 limit=1 每组只列一条')

// P6 极小上限：不许假装是全景。
const tiny = await run(LONG, { budget: 200 })
ok(/明细被预算收掉/.test(tiny) || /连一条目录都排不下/.test(tiny) || /还有 \d+ 条没列/.test(tiny), 'P6 上限过小时明说「明细装不下 / 还有几条没列」')
ok(tiny.length < 500, 'P6 极小上限的回执也短', `${tiny.length} 字`)

// P7 三类空回答本身不压缩；nameNotFound 会另加近似项目提示（P15）。
for (const [tag, mark] of [
  ['别的层还有', C.PROJECT_OTHER_LAYERS_MARK],
  ['真没有', C.PROJECT_TRULY_EMPTY_MARK],
]) {
  const text = `${LONG.slice(0, 4200)}\n${mark}`
  ok((await run(text, {})) === text, `P7 ${tag}：空回答不压缩`)
}
{
  const text = `${LONG.slice(0, 4200)}\n${C.PROJECT_NAME_NOT_FOUND_MARK}`
  ok((await run(text, { project: '完全不存在' })) === text, 'P7 名字对不上且没有相近项目：原样返回')
}

// P8 设置里关掉（projectMaxChars: 0）＝ 逐字节原样。
ok((await run(LONG, {}, { projectMaxChars: 0 })) === LONG, 'P8 projectMaxChars=0 退回原样全量')

// P9 组名写错：给原样 + 一句「这次没按组筛」，不许静默换组。
const bad = await run(LONG, { group: 'nothing' })
ok(bad.startsWith(LONG) && bad.includes('这次没按组筛'), 'P9 group 写错：原样 + 明说没筛')

// P10 首句口径：多句只取第一句；无句末标点的长句截断加省略号。
ok(P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0mx', content: '第一句。第二句。' }, level: 'project' }]]]), cap: 3000 }).text.includes('第一句。')
  && !P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0mx', content: '第一句。第二句。' }, level: 'project' }]]]), cap: 3000 }).text.includes('第二句'),
  'P10 目录只取首句')
const noStop = P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0my', content: '甲'.repeat(200) }, level: 'project' }]]]), cap: 3000 }).text
ok(noStop.includes('…'), 'P10 无句末标点时截断加省略号')

// P11 已完结待办单独一档（与引擎 project.todoDone 同义）。
ok(/§ 已完结待办 1 条/.test(big) && big.includes('0mprojtod2'), 'P11 已完结待办单独列')

// P12 装不下时自报条数，不静默变短。
const capped = await run(LONG, { budget: 400, profile: false })
ok(/还有 \d+ 条没列/.test(capped), 'P12 装不下时自报「还有 N 条没列」', capped.split('\n').pop().slice(0, 40))

// P13 最短唯一前缀本身（0.6.64）：撞车的加长、唯一的压到 8 位、短 id 能反查回那条。
const idx = S.shortIdsOf(db)
ok(idx !== null && S.shortenId(idx, '0mprojdec1') === '0mprojdec1', 'P13 撞车的 id 加长到能唯一定位', S.shortenId(idx, '0mprojdec1'))
ok(S.shortenId(idx, '0mprojrul1') === '0mprojru', 'P13 唯一的 id 压到 8 位', S.shortenId(idx, '0mprojrul1'))
ok(S.shortenId(idx, '0mprojdec') === '0mprojde', 'P13 短 id 撞车时不替它挑一条（原样退回）', S.shortenId(idx, '0mprojdec'))
ok(S.shortenId(idx, '0mprojr') === '0mprojru', 'P13 短 id 只命中一条时解析回那条再取前缀', S.shortenId(idx, '0mprojr'))
ok(S.shortenId(null, '0mwvkk15w-7ea683b10ad5432b89ac03e91e') === '0mwvkk15', 'P13 没有索引时退回 8 位切法（行为不变）')

// P14 只读项目索引：跨层聚合、逗号拆名、跳过 archived、尊重 hidden。
const secret = '0mprojfac1'
const index = Projects.projectIndex({ workspace: WS, dir: DIR })
const byName = new Map(index.map((one) => [one.name, one]))
ok(byName.get(PROJECT)?.count >= 9, 'P14 项目索引按项目名聚合多条（project 层 9 条）', `${byName.get(PROJECT)?.count}`)
ok(byName.get(`${PROJECT}旧名`)?.count === 1 && byName.get(`${PROJECT}旧名`)?.levels.includes('fact'), 'P14 事实层也计入项目索引')
ok(!byName.has('归档项目'), 'P14 archived 不进项目索引')
const hiddenIndex = Projects.projectIndex({ workspace: WS, dir: DIR, hidden: new Set([secret]) })
ok(!hiddenIndex.some((one) => one.name === `${PROJECT}旧名`), 'P14 hidden 的那条不进项目索引')
ok(Projects.suggestProjects('探针', index, 5).some((one) => one.name === PROJECT), 'P14 近似名只按 normalize 后的包含关系命中')
ok(Projects.suggestProjects('探针', index, 5)[0]?.name === PROJECT, 'P14 精确/更短的匹配排在前面')
ok(Projects.canonicalProjectName('dsh-macro-memory') === Projects.canonicalProjectName('宏记忆'), 'P14 中英近义名归一化到同一段')
ok(Projects.suggestProjects('macro-memory', index, 5).some((one) => one.name === '宏记忆插件'), 'P14 英文近义名能命中中文项目')

// P15 project="*"：只读索引，不调用引擎。
let starCalls = 0
const starTool = P.createProject({
  flow: { call: async () => { starCalls += 1; throw new Error('project="*" 不应调用引擎') } },
  config: { projectMaxChars: P.PROJECT_MAX_CHARS },
  meowDir: () => DIR,
})
const star = String(await starTool.execute({ project: '*' }, exec))
const empty = String(await starTool.execute({ project: '' }, exec))
ok(starCalls === 0 && empty === star, 'P15 project="*" 与空串都不调用引擎，且回执一致')
ok(star.includes('项目索引') && star.includes(PROJECT) && star.includes(`${PROJECT}旧名`) && empty.includes('项目索引'), 'P15 project="*" / 空串列出全部项目名')
ok(!star.includes('归档项目') && !empty.includes('归档项目'), 'P15 project="*" / 空串不列 archived')

// P18 项目索引不能把 stale 混进「点进去能看到几条」：索引给 active/stale 分桶，
// 否则用户看到 48 条、项目全景只有 45 条，会以为索引或全景少读了。
const projectLine = star.split('\n').find((line) => line.startsWith(`- ${PROJECT} `)) ?? ''
const factLine = star.split('\n').find((line) => line.startsWith(`- ${PROJECT}旧名 `)) ?? ''
ok(byName.get(PROJECT)?.active === 11 && byName.get(PROJECT)?.stale === 1, 'P18 索引分开聚合 active / stale', `${byName.get(PROJECT)?.active} / ${byName.get(PROJECT)?.stale}`)
ok(projectLine.includes('active 11') && projectLine.includes('stale 1'), 'P18 索引行写出 active / stale 分桶', projectLine.slice(0, 120))
ok(factLine.includes('active 1') && !factLine.includes('stale 0'), 'P18 没有 stale 的项目不硬塞 stale 0', factLine.slice(0, 120))
ok(star.includes('active') && star.includes('stale') && star.includes('不含 archived'), 'P18 索引抬头说明状态口径', star.split('\n')[0])

// P16 nameNotFound：原回执一字不改，只在后面追加最接近的项目名。
const notFound = `${C.PROJECT_NAME_NOT_FOUND_MARK}：库里没有「探针」这个项目。`
const hint = String(await tool(notFound).execute({ project: '探针' }, exec))
ok(hint.startsWith(notFound), 'P16 近似提示不覆盖原回执')
ok(hint.includes('最接近') && hint.includes(PROJECT) && hint.includes(`${PROJECT}旧名`), 'P16 近似提示给出候选项目名')
ok(hint.includes('project="*"'), 'P16 近似提示给出查看全部项目的出口')

// P17 写入侧：新项目名和库里已有的项目名近义时，只提示，不自动改归属，也不自动合并。
let wroteProject = ''
const writeFlow = {
  async call(name, args) {
    if (name === 'memory_remember') {
      wroteProject = String(args.project ?? '')
      return { text: '✅ 记忆已写入（fact）', value: { id: '0mwritealias0000000000000000000000' } }
    }
    return { text: '', value: {} }
  },
  async applyLinks() {
    return ''
  },
}
const writeTool = R.createRemember({
  flow: writeFlow,
  config: { autoSupersede: 'off', consolidate: 'off', salienceHint: 'off', expiry: false },
  meowDir: () => DIR,
})
const aliasWrite = String(
  await writeTool.execute(
    {
      content: '写入侧项目名近义提示的探针。',
      project: 'DSH 宏记忆插件',
      keywords: ['探针', '项目', '近义', '写入'],
      importance: 1,
    },
    exec,
  ),
)
ok(wroteProject === 'DSH 宏记忆插件', 'P17 写入侧提示不改 caller 给的项目名', wroteProject)
ok(aliasWrite.includes('项目名提示') && aliasWrite.includes('「DSH 宏记忆插件」') && aliasWrite.includes('「宏记忆插件」'), 'P17 写入侧对近义项目名给出提示')
ok(aliasWrite.includes('没有自动合并') && aliasWrite.includes('memory_update'), 'P17 写入侧提示只给出并名办法，不自动合并')

const exactWrite = String(
  await writeTool.execute(
    {
      content: '精确项目名不提示的探针。',
      project: '宏记忆插件',
      keywords: ['探针', '项目', '精确'],
      importance: 1,
    },
    exec,
  ),
)
ok(!exactWrite.includes('项目名提示'), 'P17 精确项目名不再提示（避免每次写入都啰嗦）')

// P19 默认画像：六段齐全、每行带 id、版本线只认发布记录。
const profile = await run(LONG, { budget: 12000 })
for (const heading of ['定位：', '最近：', '已实现：', '版本线：', '待办：', '体检：']) {
  ok(profile.includes(heading), `P19 默认画像包含「${heading}」`)
}
ok(profile.startsWith('【项目画像：探针项目】'), 'P19 画像标题在回执最前面')
ok(profile.includes('探针项目的定位') && profile.includes('0mprojov'), 'P19 定位取 overview 并带最短 id')
ok(profile.includes('0mprojop') && profile.includes('0.51.0'), 'P19 最近取 ops，版本号可读')
ok(profile.includes('0mprojdec1') && profile.includes('0mprojstr1'), 'P19 已实现从 structure/decisions 取条目')
ok(/版本线：[\s\S]*0\.51\.0[\s\S]*0\.50\.0/.test(profile), 'P19 版本线按版本倒序给出 0.51.0 / 0.50.0')
ok(!profile.includes('4.0.3') && !profile.includes('NaN'), 'P19 章节号与坏版本号不进版本线')
ok(profile.includes('0mprojtod1') && profile.includes('已完结 1 条'), 'P19 待办给 active 条目并报已完结数')
ok(profile.includes('体检：active 11 条'), 'P19 体检报 active 总数')
ok(profile.includes('\n\n') && profile.includes(LONG), 'P19 画像后面仍保留原全景（短回执不压）')

// P20 老出口：profile=false 逐字节回退。
ok((await run(short, { profile: false })) === short, 'P20 profile=false 逐字节退回旧输出')

// P21 hidden：画像和明细走同一份 rowsOf，不能从画像侧门泄漏 private。
const hiddenExec = { agent: { session: { header: { cwd: WS } } }, visibility: { hidden: new Set(['0mprojver1']) } }
const hiddenOut = String(await tool(LONG).execute({ project: PROJECT }, hiddenExec))
ok(!hiddenOut.includes('0mprojver1') && !hiddenOut.includes('0.50.0'), 'P21 hidden 条目不在画像或明细里出现')
ok(hiddenOut.includes('0.51.0'), 'P21 hidden 只挡指定条目，其他版本线仍在')

// P22 小预算：先保画像六段，明细明确说被收掉。
const small = await run(LONG, { budget: 400 })
ok(small.startsWith('【项目画像：探针项目】') && small.includes('明细被预算收掉'), 'P22 小预算保留画像并明说明细被收掉')
ok(small.length <= 400, 'P22 小预算不超上限', `${small.length} 字`)

// P23 写入口的提示不能只说「名字像」：要附一条正文例句 + 库锚点，读者才判断得了是不是同一个项目。
const dbFile = Meow.memoryDbPath(WS, DIR)
ok(aliasWrite.includes('例：'), 'P23 写入侧近义提示附一条正文例句', aliasWrite.split('\n').slice(-2).join(' | ').slice(0, 160))
ok(aliasWrite.includes(`库：${dbFile}`), 'P23 写入侧提示带库锚点（名字只在这个工作区有效）')
ok(!exactWrite.includes('例：'), 'P23 精确项目名既不提示也不塞例句')

// P24 索引：撞车的近义名才附例句，不撞车不添噪音；锚点可关。
ok(star.includes(`库：${dbFile}`), 'P24 项目索引头带库锚点')
const soloIndex = [{
  name: '独名项目',
  count: 2,
  active: 2,
  stale: 0,
  other: 0,
  levels: ['fact'],
  lastAt: NOW,
  sample: { id: '0msample01', level: 'fact', text: '独名项目的首句。', at: NOW },
}]
const soloText = Projects.projectIndexText(soloIndex, { anchor: '' })
ok(!soloText.includes('例：') && !soloText.includes('库：'), 'P24 没有近义名冲突时不塞例句、无锚点不写库行', soloText)
const twinText = Projects.projectIndexText(
  [
    { ...soloIndex[0], name: '宏记忆' },
    { ...soloIndex[0], name: 'dsh-macro-memory', sample: { id: '0msample02', level: 'fact', text: '英文名的首句。', at: NOW } },
  ],
  {},
)
ok(twinText.includes('例：') && twinText.includes('近义名'), 'P24 归一化撞车的两个名字都附例句并说明没有合并', twinText.split('\n').slice(-1)[0])

// P25 读侧零命中：候选要能自证，也要说清「名字像不等于内容对上」。
ok(hint.includes('例：'), 'P25 零命中候选附例句')
ok(hint.includes('只是名字接近'), 'P25 零命中候选明说名字像不代表内容对得上')
ok(hint.includes(`库：${dbFile}`), 'P25 零命中提示带库锚点')

// P26 画像第一行之后就是库锚点：这个项目名属于哪个库，一眼可见。
ok(profile.startsWith(`【项目画像：探针项目】\n库：${dbFile}`), 'P26 画像紧跟标题给出库锚点', profile.split('\n').slice(0, 2).join(' | '))

console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`)
if (failures !== 0) process.exitCode = 1
