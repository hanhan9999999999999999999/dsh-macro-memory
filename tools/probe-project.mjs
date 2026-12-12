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
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const P = await import(pathToFileURL(join(root, 'lib/macro/defs/project.js')).href)
const Projects = await import(pathToFileURL(join(root, 'lib/macro/projects.js')).href)
const S = await import(pathToFileURL(join(root, 'lib/macro/shortid.js')).href)
const C = await import(pathToFileURL(join(root, 'lib/macro/contract.js')).href)
const R = await import(pathToFileURL(join(root, 'lib/macro/defs/remember.js')).href)
const U = await import(pathToFileURL(join(root, 'lib/macro/defs/update.js')).href)
const A = await import(pathToFileURL(join(root, 'lib/macro/defs/admin.js')).href)
const Audit = await import(pathToFileURL(join(root, 'lib/macro/defs/audit.js')).href)
const D = await import(pathToFileURL(join(root, 'lib/macro/defs/dream.js')).href)
const G = await import(pathToFileURL(join(root, 'lib/macro/project-registry.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)

const WS = mkdtempSync(join(tmpdir(), 'probe-project-'))
mkdirSync(join(WS, '.dsh-meow'), { recursive: true })
const DIR = '.dsh-meow'
const PROJECT = '探针项目'
const NOW = Date.UTC(2026, 10, 25, 6, 0, 0)

const db = Meow.getDb(WS, DIR)
const insert = (table, row) => {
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
      row.updatedAt ?? NOW,
      row.project ?? PROJECT,
      ...(table === 'project' ? [row.subcategory ?? 'overview'] : []),
    )
  db.__mutRev = (db.__mutRev ?? 0) + 1
}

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

// P17 写入侧：可证明同一项目的变体先归一；语义近名仍只提示，不自动合并。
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
ok(wroteProject === '宏记忆插件', 'P17 写入侧把可证明变体归到库里已有的项目名', wroteProject)
ok(aliasWrite.includes('项目名已归一') && aliasWrite.includes('「DSH 宏记忆插件」→「宏记忆插件」'), 'P17 归一提示写明原名与目标名')
ok(aliasWrite.includes('按已有项目写法归并') && !aliasWrite.includes('正文与时间没动'), 'P17 新建记忆时不说正文与时间没动')

const nearWrite = String(
  await writeTool.execute(
    {
      content: '语义近名只提示、不自动并的探针。',
      project: '探针项',
      keywords: ['探针', '近名', '提示'],
      importance: 1,
    },
    exec,
  ),
)
ok(wroteProject === '探针项', 'P17 语义近名不自动改归属')
ok(nearWrite.includes('例：') && nearWrite.includes(`库：${Meow.memoryDbPath(WS, DIR)}`), 'P17 语义近名仍给例句与库锚点')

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
ok(nearWrite.includes('例：'), 'P23 写入侧近义提示附一条正文例句', nearWrite.split('\n').slice(-2).join(' | ').slice(0, 160))
ok(nearWrite.includes(`库：${dbFile}`), 'P23 写入侧提示带库锚点（名字只在这个工作区有效）')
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

// P27 变体键只能证明「写法不同、项目相同」；语义近名不在这里硬并。
ok(G.projectVariantKey('dsh-macro-memory') === G.projectVariantKey('DSH 宏记忆插件'), 'P27 中英/前缀/插件后缀落到同一变体键')
ok(G.projectVariantKey('dsh-live2d') === G.projectVariantKey('DSH Live2D'), 'P27 大小写与 dsh- 前缀可归并')
ok(G.projectVariantKey('探针项目') !== G.projectVariantKey('探针项目旧名'), 'P27 语义近名不共享变体键')

// P28 语义近名只进 near，不进自动修复计划。
const nearPlan = G.projectRepairPlan({ workspace: WS, dir: DIR })
ok(nearPlan.rows.length === 0, 'P28 语义近名不被自动归并')
ok(nearPlan.near.some((one) => one.from === '探针项目旧名' || one.to === '探针项目旧名'), 'P28 语义近名作为候选列出')

// P29 查询变体：引擎只认「探针项目」时，按变体组把「DSH 探针项目」的行也读回来。
insert('project', { id: '0mprojvar1', project: 'DSH 探针项目', content: '变体行的正文不能动。', subcategory: 'structure', updatedAt: NOW + 7 })
const variantTool = P.createProject({
  flow: { call: async () => ({ text: `${C.PROJECT_NAME_NOT_FOUND_MARK}：库里没有「DSH 探针项目」这个项目。` }) },
  config: { projectMaxChars: P.PROJECT_MAX_CHARS },
  meowDir: () => DIR,
})
const variantOut = String(await variantTool.execute({ project: 'DSH 探针项目', profile: false, budget: 0 }, exec))
ok(variantOut.includes('[0mprojva]'), 'P29 变体查询能看到组内另一写法的行')
ok(variantOut.includes('变体归并'), 'P29 变体查询自报「引擎没找到、按组归并」')

// P30 修复计划：只列可证明变体，保留 before/after 供核对。
const repairPlan = G.projectRepairPlan({ workspace: WS, dir: DIR })
const variantRow = repairPlan.rows.find((one) => one.id === '0mprojvar1')
ok(variantRow?.before === 'DSH 探针项目' && variantRow?.after === '探针项目', 'P30 修复计划把变体指向已有项目名', JSON.stringify(variantRow))

// P31 memory_admin 默认 dry-run：给出计划，但一行不改。
const admin = A.createAdmin({
  flow: { call: async () => ({ text: '' }), applyLinks: async () => '' },
  bridge: {},
  config: {},
  meowDir: () => DIR,
})
const dryOut = String(await admin.execute({ action: 'projects' }, exec))
const rowBefore = db.p('SELECT project, content, updated_at FROM project WHERE id = ?').get('0mprojvar1')
ok(rowBefore.project === 'DSH 探针项目', 'P31 admin projects 默认不改库')
ok(dryOut.includes('待归一') && dryOut.includes('未写库'), 'P31 dry-run 明说未写库')
ok(
  repairPlan.rows.length > 0 && dryOut.includes(`${repairPlan.rows.length} 条记忆`),
  'P31b 干跑按计划条数报，不把没给 appliedCount 误报成 0 条',
  dryOut.split('\n')[1] ?? dryOut,
)
ok(rowBefore.content === '变体行的正文不能动。' && Number(rowBefore.updated_at) === NOW + 7, 'P31 dry-run 不碰正文与 updated_at')

// P32 memory_audit 只读：能报出变体与修复入口，但同样一行不改。
const audit = Audit.createAudit({ flow: {}, config: {}, meowDir: () => DIR })
const auditOut = String(await audit.execute({ scope: 'project' }, exec))
const rowAudit = db.p('SELECT project FROM project WHERE id = ?').get('0mprojvar1')
ok(auditOut.includes('project_variant_duplicates'), 'P32 审计报出项目名变体')
ok(auditOut.includes('memory_admin') && auditOut.includes('"apply": true'), 'P32 审计给出可执行的修复入口')
ok(rowAudit.project === 'DSH 探针项目', 'P32 审计不改库')

// P33 admin apply：先快照，再只改 project；正文与 updated_at 逐字保留。
const applyOut = String(await admin.execute({ action: 'projects', apply: true }, exec))
const rowAfter = db.p('SELECT project, content, updated_at FROM project WHERE id = ?').get('0mprojvar1')
ok(rowAfter.project === '探针项目', 'P33 admin apply 把变体改成组内 canonical')
ok(rowAfter.content === '变体行的正文不能动。' && Number(rowAfter.updated_at) === NOW + 7, 'P33 改名不碰正文与 updated_at')
ok(applyOut.includes('项目名已归一') && applyOut.includes('已改 1 条'), 'P33 apply 回执说清改了几条')

// P34 memory_update 写 project 也归一；空串仍是清空，不被填回别的名字。
let updatedProject = ''
const updateFlow = {
  async call(name, args) {
    if (name === 'memory_update') {
      updatedProject = String(args.project ?? '')
      return { text: '✅ 已更新', value: { id: '0mprojov1' } }
    }
    return { text: '', value: {} }
  },
  async applyLinks() {
    return ''
  },
}
const updateTool = U.createUpdate({ flow: updateFlow, config: {}, meowDir: () => DIR })
const updateOut = String(await updateTool.execute({ id: '0mprojov1', project: 'DSH 宏记忆插件' }, exec))
ok(updatedProject === '宏记忆插件', 'P34 update 写入口归一项目名', updatedProject)
ok(updateOut.includes('项目名已归一'), 'P34 update 回执说明项目名归一')
await updateTool.execute({ id: '0mprojov1', project: '' }, exec)
ok(updatedProject === '', 'P34 project 空串仍是清空，不被归一填回')

// P35 dream 收尾自动修：不需要用户再调 admin。
insert('fact', { id: '0mprojvar2', project: 'DSH 探针项目', content: 'dream 自动修的正文不能动。', updatedAt: NOW + 9 })
const dream = D.createDream({
  flow: { call: async () => ({ text: '✅ 整理完成' }), applyLinks: async () => '' },
  config: { projectRepair: 'on' },
  meowDir: () => DIR,
})
const dreamOut = String(await dream.execute({}, exec))
const rowDream = db.p('SELECT project, content, updated_at FROM fact WHERE id = ?').get('0mprojvar2')
ok(rowDream.project === '探针项目', 'P35 dream 自动归一项目名')
ok(rowDream.content === 'dream 自动修的正文不能动。' && Number(rowDream.updated_at) === NOW + 9, 'P35 dream 不改正文与 updated_at')
ok(dreamOut.includes('项目名归一') && dreamOut.includes('已改 1 条'), 'P35 dream 回执附带项目修复结果')

// P44 dream 只有近名候选、没有可改行时也要把项目名审计交给回执，不能静默。
insert('fact', { id: '0mprojnear1', project: '梦审近名', content: 'dream 近名候选夹具一。', updatedAt: NOW + 10 })
insert('fact', { id: '0mprojnear2', project: '梦审近名网站', content: 'dream 近名候选夹具二。', updatedAt: NOW + 10 })
const nearDream = D.createDream({
  flow: { call: async () => ({ text: '✅ 整理完成' }), applyLinks: async () => '' },
  config: { projectRepair: 'on' },
  meowDir: () => DIR,
})
const nearDreamOut = String(await nearDream.execute({}, exec))
ok(
  nearDreamOut.includes('项目名审计') && nearDreamOut.includes('梦审近名') && nearDreamOut.includes('梦审近名网站'),
  'P44 dream 回执附带近名候选审计',
  nearDreamOut,
)
const nearRows = db
  .p("SELECT project FROM fact WHERE id IN ('0mprojnear1','0mprojnear2') ORDER BY id")
  .all()
ok(
  nearRows.map((one) => one.project).join(',') === '梦审近名,梦审近名网站',
  'P44 近名候选只报告不自动并',
  JSON.stringify(nearRows),
)

// P44b 路径形项目名同样交给 dream 回执；它只提示，不按路径末段自动改名。
insert('fact', { id: '0mprojpath1', project: 'D:\\梦审\\路径项目', content: 'dream 路径形项目名夹具。', updatedAt: NOW + 10 })
const pathDream = D.createDream({
  flow: { call: async () => ({ text: '✅ 整理完成' }), applyLinks: async () => '' },
  config: { projectRepair: 'on' },
  meowDir: () => DIR,
})
const pathDreamOut = String(await pathDream.execute({}, exec))
ok(
  pathDreamOut.includes('路径形项目名') && pathDreamOut.includes('D:\\梦审\\路径项目'),
  'P44b dream 回执附带路径形项目名审计',
  pathDreamOut,
)
const pathRow = db.p('SELECT project FROM fact WHERE id = ?').get('0mprojpath1')
ok(pathRow.project === 'D:\\梦审\\路径项目', 'P44b 路径形项目名只报告不自动并', pathRow.project)

// P36 显式别名：同键也要能落盘（宏记忆插件 → 宏记忆），否则人工修正永远写不进去。
const manual = G.writeProjectRegistry(
  { workspace: WS, dir: DIR },
  { aliases: { [G.projectVariantKey('宏记忆插件')]: { canonical: '宏记忆', source: 'manual' } } },
)
ok(manual.ok, 'P36 同变体键的人工别名能写盘', manual.error)
const reread = G.readProjectRegistry({ workspace: WS, dir: DIR })
ok(reread.aliases[G.projectVariantKey('宏记忆插件')]?.canonical === '宏记忆', 'P36 同变体键别名能读回')
const normalizedManual = G.canonicalizeProjectField('DSH 宏记忆插件', { workspace: WS, dir: DIR })
ok(normalizedManual.value === '宏记忆', 'P36 人工别名参与写入口归一', normalizedManual.value)

// P36b 别名链：写入、修复计划、分组画像都必须落到最后一跳，不能停在中间名。
const chainRegistry = {
  aliases: {
    [G.projectVariantKey('链甲')]: { canonical: '链乙', source: 'manual' },
    [G.projectVariantKey('链乙')]: { canonical: '链丙', source: 'manual' },
  },
}
const spacedRaw = ' 探针项目 , 探针项目 '
const spacedWrite = G.canonicalizeProjectField(spacedRaw, { workspace: WS, dir: DIR })
ok(spacedWrite.value === spacedRaw.trim() && spacedWrite.changes.length === 0, 'P36a 没有别名变化时原样保留 project 写法', spacedWrite.value)
const chainWritten = G.writeProjectRegistry({ workspace: WS, dir: DIR }, chainRegistry)
ok(chainWritten.ok, 'P36b 别名链能写盘', chainWritten.error)
insert('fact', { id: '0mprojchain1', project: '链甲', content: '别名链的夹具。' })
const chainPlan = G.projectRepairPlan({ workspace: WS, dir: DIR })
const chainRow = chainPlan.rows.find((one) => one.id === '0mprojchain1')
ok(chainRow?.after === '链丙', 'P36b 修复计划沿别名链走到最后一跳', chainRow?.after)
const chainGroups = G.projectGroups(
  [{ name: '链甲', count: 1, active: 1, lastAt: NOW }],
  G.readProjectRegistry({ workspace: WS, dir: DIR }),
)
ok(chainGroups[0]?.canonical === '链丙', 'P36b 分组画像沿别名链走到最后一跳', chainGroups[0]?.canonical)
const chainWrite = G.canonicalizeProjectField('链甲', { workspace: WS, dir: DIR })
ok(chainWrite.value === '链丙', 'P36b 写入口沿别名链走到最后一跳', chainWrite.value)
// P36c 别名只写表、行还没改时，按目标名查询也要把来源名的行并回来。
insert('project', { id: '0mprojchainq', project: '链甲', subcategory: 'overview', content: '别名链查询夹具。' })
const aliasQueryEngine = '这个名字在库里一条都对不上。'
const aliasQueryOut = String(
  await tool(aliasQueryEngine, { projectMaxChars: P.PROJECT_MAX_CHARS }).execute(
    { project: '链丙', profile: false, budget: 0 },
    exec,
  ),
)
ok(
  aliasQueryOut.includes('[0mprojchainq]') && aliasQueryOut.includes('引擎没找到「链丙」'),
  'P36c 按别名目标查询会并回来源名的行',
  aliasQueryOut,
)
// P36d 同一行里重复写同一个项目名时，组内「几条记忆」不能按出现次数虚增。
insert('project', { id: '0mprojdup1', project: '重复名, 重复名', subcategory: 'overview', content: '重复项目名夹具。' })
const dupPlan = G.projectRepairPlan({
  workspace: WS,
  dir: DIR,
  aliases: [{ from: '重复名', to: '唯一目标' }],
})
const dupChange = dupPlan.changes.find((one) => one.key === G.projectVariantKey('重复名'))
ok(dupChange?.rows === 1, 'P36d 组内条数按行数算，不按重复出现次数算', dupChange?.rows)
insert('fact', { id: '0mprojdup2', project: '重复计数名, 重复计数名', content: '重复索引计数夹具。' })
const dupIndex = Projects.projectIndex({ workspace: WS, dir: DIR }).find((one) => one.name === '重复计数名')
ok(dupIndex?.count === 1 && dupIndex?.active === 1, 'P36e 项目索引同一行里重复的名字只计一次', JSON.stringify(dupIndex))

// P37 别名表损坏：计划可以看，但绝不能猜着写库或把坏文件覆盖成空表。
insert('project', { id: '0mprojvar3', project: 'DSH 探针项目', content: '坏别名表时这行不能动。', subcategory: 'structure', updatedAt: NOW + 11 })
const registryFile = G.projectRegistryPath({ workspace: WS, dir: DIR })
writeFileSync(registryFile, '{ 这不是 JSON', 'utf8')
const brokenPlan = G.projectRepairPlan({ workspace: WS, dir: DIR })
ok(brokenPlan.invalid === true && brokenPlan.rows.length > 0, 'P37 坏别名表仍能给出只读计划')
const brokenApply = G.applyProjectRepair(brokenPlan)
const brokenRow = db.p('SELECT project FROM project WHERE id = ?').get('0mprojvar3')
ok(brokenApply.applied === 0 && brokenApply.error.includes('拒绝写库'), 'P37 坏别名表拒绝写库', brokenApply.error)
ok(brokenRow.project === 'DSH 探针项目', 'P37 拒绝写库时一行不改')
ok(readFileSync(registryFile, 'utf8') === '{ 这不是 JSON', 'P37 拒绝写库时坏别名文件原样保留')
ok(G.projectRepairText(brokenPlan).includes('不会写库'), 'P37 计划文本明说坏表时不会写库')
const brokenExplicit = G.projectRepairPlan({
  workspace: WS,
  dir: DIR,
  aliases: [{ from: '链甲', to: '链丙' }],
})
const brokenExplicitOut = G.projectRepairText(brokenExplicit, { applied: true, aliasWritten: true })
ok(brokenExplicitOut.includes('重写') && !brokenExplicitOut.includes('原样没动'), 'P37b 坏表被显式别名重写时文案说实话', brokenExplicitOut.split('\n')[0])

const WS2 = mkdtempSync(join(tmpdir(), 'probe-project-empty-'))
mkdirSync(join(WS2, '.dsh-meow'), { recursive: true })
Meow.getDb(WS2, DIR)
const onlyAliasPlan = G.projectRepairPlan({
  workspace: WS2,
  dir: DIR,
  aliases: [{ from: '仅别名', to: '唯一目标' }],
})
ok(onlyAliasPlan.rows.length === 0 && onlyAliasPlan.aliasesDirty === true, 'P37c 只写别名的计划没有行要改')
const onlyAliasOut = G.projectRepairText(onlyAliasPlan, { applied: true })
ok(onlyAliasOut.includes('别名表已更新') && onlyAliasOut.includes('没有需要改'), 'P37c 只写别名时回执不漏报', onlyAliasOut)
const emptyExec = { agent: { session: { header: { cwd: WS2 } } } }
const onlyAliasAdminOut = String(
  await admin.execute(
    { action: 'projects', apply: true, aliases: [{ from: '只写别名', to: '别名目标' }] },
    emptyExec,
  ),
)
ok(onlyAliasAdminOut.includes('别名表已写') && !onlyAliasAdminOut.includes('已改 0 条'), 'P37c admin 只写别名时不报「已改 0 条」', onlyAliasAdminOut)

// P37d 坏别名表 + 没有待改行：apply 也要明确报「没改完」，不能因为空计划就静默成功。
const emptyRegistryFile = G.projectRegistryPath({ workspace: WS2, dir: DIR })
writeFileSync(emptyRegistryFile, '{ 坏表', 'utf8')
const badEmptyAdminOut = String(await admin.execute({ action: 'projects', apply: true }, emptyExec))
ok(
  badEmptyAdminOut.includes('别名表损坏') && badEmptyAdminOut.includes('这次没改完'),
  'P37d 坏别名表且无待改行时 apply 不静默成功',
  badEmptyAdminOut,
)
ok(readFileSync(emptyRegistryFile, 'utf8') === '{ 坏表', 'P37d 坏别名表原样保留')
G.writeProjectRegistry({ workspace: WS2, dir: DIR }, { aliases: {} })

// P38 没有工作区时，scope=project 不能报成「0 项干净」。
const noWorkspaceOut = String(await audit.execute({ scope: 'project' }, { agent: { session: { header: {} } } }))
ok(
  noWorkspaceOut.includes('workspace_unknown') && noWorkspaceOut.includes('没有工作区路径'),
  'P38 无工作区的项目审计明确报读不了，不装成 0 项',
  noWorkspaceOut,
)
ok(!noWorkspaceOut.includes('这次没发现需要处理的问题'), 'P38 无工作区时不说“没发现问题”')

// P39 update 失败时不能补“项目名已归一”：那会让用户以为失败的行被改了。
const restored = G.writeProjectRegistry({ workspace: WS, dir: DIR }, { aliases: {} })
ok(restored.ok, 'P39 恢复探针别名表，供失败回执测试', restored.error)
const failUpdate = U.createUpdate({
  flow: {
    async call() {
      return { text: '⚠️ 没找到这条记忆', value: { ok: false } }
    },
    async applyLinks() {
      return ''
    },
  },
  config: {},
  meowDir: () => DIR,
})
const failUpdateOut = String(
  await failUpdate.execute({ id: '0mnoexist', project: 'DSH 探针项目' }, exec),
)
ok(!failUpdateOut.includes('项目名已归一'), 'P39 update 失败回执不冒充项目名已归一', failUpdateOut)

// P40 中文包含关系也要进 near 候选；它仍然只提示，不自动改行。
const db2 = Meow.getDb(WS2, DIR)
const insertFact2 = (id, project, content) => {
  db2
    .p(
      'INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(id, '', content, 2, '["探针"]', 'active', 0, 0, NOW, NOW, project)
  db2.__mutRev = (db2.__mutRev ?? 0) + 1
}
insertFact2('0mprojcjk1', '图像管线', '中文包含关系的夹具一。')
insertFact2('0mprojcjk2', '管线', '中文包含关系的夹具二。')
const cjkPlan = G.projectRepairPlan({ workspace: WS2, dir: DIR })
const cjkNear = cjkPlan.near.find(
  (one) => (one.from === '图像管线' && one.to === '管线') || (one.from === '管线' && one.to === '图像管线'),
)
ok(cjkNear, 'P40 中文包含关系进入 near 候选', JSON.stringify(cjkPlan.near))
ok(cjkPlan.rows.length === 0, 'P40 中文包含关系仍不自动改行')

// P40b 一组多个同源变体都要报，不能因为 seen 只报一对；路径形单独报。
const WS5 = mkdtempSync(join(tmpdir(), 'probe-project-multivariant-'))
mkdirSync(join(WS5, '.dsh-meow'), { recursive: true })
const db5 = Meow.getDb(WS5, DIR)
const insertFact5 = (id, project) => {
  db5
    .p(
      'INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(id, '', '多变体夹具。', 2, '["探针"]', 'active', 0, 0, NOW, NOW, project)
  db5.__mutRev = (db5.__mutRev ?? 0) + 1
}
for (let i = 1; i <= 6; i += 1) insertFact5(`0mprojmulti${i}`, '数境')
for (const [id, project] of [
  ['0mprojmulti7', '数境网站'],
  ['0mprojmulti8', '数境数学网站'],
  ['0mprojmulti9', '数境网站打磨'],
  ['0mprojmulti10', '数学网站'],
  ['0mprojmulti11', 'D:\\document\\数学网站'],
  ['0mprojmulti12', '数境,全局'],
  ['0mprojmulti13', 'DSH 数境'],
]) insertFact5(id, project)
const multiPlan = G.projectRepairPlan({ workspace: WS5, dir: DIR })
const nearPairs = new Set(multiPlan.near.map((one) => `${one.from}=>${one.to}`))
for (const pair of [
  '数境网站=>数境',
  '数境数学网站=>数境',
  '数境网站打磨=>数境',
  '数学网站=>数境数学网站',
]) {
  ok(nearPairs.has(pair), `P40b 多变体近名不漏报：${pair}`, JSON.stringify(multiPlan.near))
}
ok(
  multiPlan.near.every((one) => !String(one.from).includes('\\') && !String(one.to).includes('\\')),
  'P40b 路径形不混进近名候选',
  JSON.stringify(multiPlan.near),
)
ok(
  Array.isArray(multiPlan.pathNames) &&
    multiPlan.pathNames.some((one) => one.from === 'D:\\document\\数学网站' && one.to === '数学网站'),
  'P40b 路径形项目名单独报出末段名',
  JSON.stringify(multiPlan.pathNames),
)
for (const [input, expected] of [
  ['D:\\document\\数学网站', '数学网站'],
  ['D:/document/数学网站', '数学网站'],
  ['\\\\server\\share\\数学网站', '数学网站'],
  ['/home/user/数学网站', '数学网站'],
  ['数学网站', ''],
  ['relative/数学网站', ''],
  ['C:\\', ''],
]) {
  ok(G.projectPathBareName(input) === expected, `P40b 路径末段识别：${input}`, G.projectPathBareName(input))
}
const multiAudit = String(
  await audit.execute({ scope: 'project' }, { agent: { session: { header: { cwd: WS5 } } } }),
)
ok(multiAudit.includes('project_near_duplicates'), 'P40b 审计列出多变体近名')
ok(multiAudit.includes('project_path_like_name'), 'P40b 审计列出路径形项目名')

// P42 计划生成后行被别的会话删掉：回执要按真实 UPDATE 数报，不能照计划条数虚报。
insertFact2('0mprojrace1', 'DSH 竞态项目', '竞态夹具一。')
insertFact2('0mprojrace2', '竞态项目', '竞态夹具二。')
const racePlan = G.projectRepairPlan({ workspace: WS2, dir: DIR })
const raceRow = racePlan.rows.find((one) => one.id === '0mprojrace1')
ok(raceRow?.after === '竞态项目' && racePlan.rows.length === 1, 'P42 竞态计划只指一条变体', JSON.stringify(racePlan.rows))
db2.p('DELETE FROM fact WHERE id = ?').run('0mprojrace1')
db2.__mutRev = (db2.__mutRev ?? 0) + 1
const raceApply = G.applyProjectRepair(racePlan)
ok(raceApply.applied === 0 && raceApply.planned === 1, 'P42 行被删后 applied 按真实 UPDATE 数报', JSON.stringify(raceApply))
const raceText = G.projectRepairText(racePlan, { applied: true, appliedCount: raceApply.applied })
ok(raceText.includes('实际只写进 0 条') && raceText.includes('计划 1 条'), 'P42 计划与实际不一致时回执点明差额', raceText)

// P41 库打不开时不能伪装成「别名表损坏」，也不能把「空计划」说成没有变体。
const WS3 = mkdtempSync(join(tmpdir(), 'probe-project-baddb-'))
mkdirSync(join(WS3, '.dsh-meow', 'memory.db'), { recursive: true })
const badPlan = G.projectRepairPlan({ workspace: WS3, dir: DIR })
ok(badPlan.dbError !== '' && badPlan.rows.length === 0, 'P41 库打不开时计划记 dbError，不伪造行', badPlan.dbError)
ok(badPlan.invalid === false && badPlan.registryError === '', 'P41 库故障不污染别名表状态')
const badApply = G.applyProjectRepair(badPlan)
ok(badApply.applied === 0 && badApply.registryWritten === false && badApply.error.includes('记忆库读不了'), 'P41 库打不开时拒绝写库', badApply.error)
ok(!existsSync(badPlan.registryPath), 'P41 库打不开时不留下别名表文件')
const badText = G.projectRepairText(badPlan)
ok(badText.includes('记忆库这次没读成') && !badText.includes('没有可证明的变体'), 'P41 库故障文案不说「没有变体」', badText)
const badAudit = String(
  await audit.execute({ scope: 'project' }, { agent: { session: { header: { cwd: WS3 } } } }),
)
ok(badAudit.includes('project_scan_failed') && !badAudit.includes('这次没发现需要处理的问题'), 'P41 审计报项目扫描失败，不装成干净', badAudit)
const badExec = { agent: { session: { header: { cwd: WS3 } } } }
const badAdminOut = String(await admin.execute({ action: 'projects', apply: true }, badExec))
ok(badAdminOut.includes('记忆库读不了') && badAdminOut.includes('这次没改完'), 'P41 admin apply 遇到坏库明确报没改完', badAdminOut)
const badDream = D.createDream({
  flow: { call: async () => ({ text: '整理完了。' }) },
  config: { projectRepair: 'on' },
  meowDir: () => DIR,
})
const badDreamOut = String(await badDream.execute({}, badExec))
ok(badDreamOut.includes('项目名归一') && badDreamOut.includes('记忆库读不了'), 'P41 dream 自动归一遇到坏库不静默', badDreamOut)

// P43 库能开、但有一层缺表时也必须失败关闭：不能拿剩下的层继续归一。
const WS4 = mkdtempSync(join(tmpdir(), 'probe-project-partialdb-'))
mkdirSync(join(WS4, '.dsh-meow'), { recursive: true })
const db4 = Meow.getDb(WS4, DIR)
const insertPartial = (id, project) =>
  db4
    .p(
      'INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    )
    .run(id, '', '缺表夹具。', 2, '["探针"]', 'active', 0, 0, NOW, NOW, project)
insertPartial('0mprojpartial1', 'DSH 缺表项目')
insertPartial('0mprojpartial2', '缺表项目')
db4.p('DROP TABLE topic').run()
const partialPlan = G.projectRepairPlan({ workspace: WS4, dir: DIR })
ok(partialPlan.dbError.includes('topic') && partialPlan.rows.length === 0, 'P43 有一层缺表时计划记 dbError，不按剩下的层出修复', JSON.stringify({ dbError: partialPlan.dbError, rows: partialPlan.rows.length }))
const partialApply = G.applyProjectRepair(partialPlan)
ok(partialApply.applied === 0 && partialApply.error.includes('记忆库读不了'), 'P43 缺表时拒绝写库', partialApply.error)
const partialAudit = String(
  await audit.execute({ scope: 'project' }, { agent: { session: { header: { cwd: WS4 } } } }),
)
ok(partialAudit.includes('project_scan_failed') && !partialAudit.includes('这次没发现需要处理的问题'), 'P43 缺表时审计报扫描失败，不装成干净', partialAudit)

console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`)
if (failures !== 0) process.exitCode = 1
