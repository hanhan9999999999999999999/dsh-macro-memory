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
import fs from 'node:fs'
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const PP = await import(pathToFileURL(join(root, 'lib/macro/projectprofile.js')).href)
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
ok(/原文 \d+ 字/.test(tiny), 'P6b 极小上限也要报原文多少字，不假装这就是全景', tiny)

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
ok(bad.includes('不认识') && bad.includes('这次一条都没查'), 'P9 group 写错：点名合法组并说清一条都没查')

// P9b 原文本来就装得下时，组名写错也不许静默忽略（P59）
const shortText = '【探针项目】短原文：这里只有一句话。'
const badShort = await run(shortText, { group: 'nothing' })
ok(badShort.includes('不认识') && badShort.includes('这次一条都没查'), 'P9b 短文 + group 写错：同样点名并说清没查')

// P86 budget/limit 给脏了，不许静默按「全量 / 不限」跑（P86）
const p86a = await run(shortText, { budget: 'abc' })
ok(p86a.includes('不是数字') && p86a.includes('一条都没查'), 'P86a budget 非数字：说清并按没查处理', p86a)
const p86b = await run(shortText, { budget: -5 })
ok(p86b.includes('是负数') && p86b.includes('一条都没查'), 'P86b budget 负数：不许悄悄变成原样全量')
const p86c = await run(shortText, { limit: '3' })
ok(p86c.includes('不是数字') && p86c.includes('limit'), 'P86c limit 非数字：点名叫 limit')
const p86d = await run(shortText, { limit: -1 })
ok(p86d.includes('是负数'), 'P86d limit 负数：不许悄悄变成「不限」')
const p86e = await run(shortText, { budget: 0 })
ok(p86e === shortText, 'P86e budget=0 仍按原样全量（正对照）')

// P10 首句口径：多句只取第一句；无句末标点的长句截断加省略号。
ok(P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0mx', content: '第一句。第二句。' }, level: 'project' }]]]), cap: 3000 }).text.includes('第一句。')
  && !P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0mx', content: '第一句。第二句。' }, level: 'project' }]]]), cap: 3000 }).text.includes('第二句'),
  'P10 目录只取首句')
const noStop = P.compactProject({ project: 'P', groups: new Map([['decisions', [{ row: { id: '0my', content: '甲'.repeat(200) }, level: 'project' }]]]), cap: 3000 }).text
ok(noStop.includes('…'), 'P10 无句末标点时截断加省略号')

// P11 已完结待办单独一档（与引擎 project.todoDone 同义）。
ok(/§ 已完结待办 1 条/.test(big) && big.includes('0mprojtod2'), 'P11 已完结待办单独列')

// P11b 已完结超过 DONE_MAX 时，条数必须还是真总数：抽取上限只该限制「列几条」，
// 不该把「已完结 7 条」说成「已完结 5 条」。另起一个库，免得动上面的夹具。
{
  const WS2 = mkdtempSync(join(tmpdir(), 'probe-project-done-'))
  mkdirSync(join(WS2, '.dsh-meow'), { recursive: true })
  const db2 = Meow.getDb(WS2, DIR)
  const put2 = (id, subcategory, status, content) => {
    db2
      .p('INSERT INTO project (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project, subcategory) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, '', content, 2, '["探针"]', status, 0, 0, NOW, NOW, '多待办项目', subcategory)
    db2.__mutRev = (db2.__mutRev ?? 0) + 1
  }
  for (let i = 1; i <= 7; i += 1) put2(`0mprojd${i}`, 'todo', 'stale', `第 ${i} 条已完结待办。`)
  put2('0mprojopen1', 'todo', 'active', '还没做完的一条。')
  put2('0mprojov2', 'overview', 'active', '多待办项目的定位。')
  const exec2 = { agent: { session: { header: { cwd: WS2 } } } }
  const tool2 = (text) => P.createProject({ flow: flow(text), config: { projectMaxChars: P.PROJECT_MAX_CHARS }, meowDir: () => DIR })
  const prof2 = String(await tool2(LONG).execute({ project: '多待办项目' }, exec2))
  ok(prof2.includes('已完结 7 条'), 'P11b 画像报真总数（7 条，不是抽取上限 5 条）', prof2.split('\n').find((one) => one.startsWith('待办')) ?? '(没有待办行)')
  const dir2 = String(await tool2(LONG).execute({ project: '多待办项目', profile: false }, exec2))
  ok(/§ 已完结待办 7 条/.test(dir2), 'P11b 目录标题报真总数', dir2.split('\n').find((one) => one.includes('已完结待办')) ?? '(没有该组)')
  ok(/还有 [12] 条没列/.test(dir2), 'P11b 只列 5 条时明说还有几条没列', dir2.split('\n').filter((one) => one.includes('还有')).join(' | '))
}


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
// [local-patch 2026-12-13 P45] 隐藏账里给 8 位短 id 也必须挡得住。
const hiddenShortIndex = Projects.projectIndex({ workspace: WS, dir: DIR, hidden: new Set([secret.slice(0, 8)]) })
ok(!hiddenShortIndex.some((one) => one.name === `${PROJECT}旧名`), 'P14b 8 位短 id 也能挡出项目索引')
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

// [local-patch 2026-12-13 P163 · issue #3 F6] 项目 scope 可观测：当前项目怎么来、
// 别名表里有什么、四个入口各自怎么对待 project。索引空/有别名都要说得清。
ok(star.includes('项目通路（只读）') && star.includes('不「粘住」'), 'F6 项目索引带「项目通路」说明，明确当前项目不粘住')
ok(star.includes('四个入口') && star.includes('search 的 project 只筛返回条目'), 'F6 四个入口对 project 的口径写清楚')
ok(star.includes('别名表：还没有条目'), 'F6 没有别名时说「还没有条目」，不假装库里有')
const scopeAlias = Projects.projectScopeText({
  registry: { aliases: { 甲项目: { canonical: '乙项目' }, 丙项目: { canonical: '丁项目' } }, updatedAt: Date.UTC(2026, 11, 13) },
})
ok(scopeAlias.includes('别名表：2 条') && scopeAlias.includes('甲项目 → 乙项目'), 'F6 有别名时给出条数与「旧名 → 目标名」', scopeAlias.split('\n')[2])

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

// P21b [local-patch 2026-12-13 P44] 隐藏账里给的是 8 位短 id，也必须挡得住。
const shortHiddenExec = { agent: { session: { header: { cwd: WS } } }, visibility: { hidden: new Set(['0mprojve']) } }
const shortHiddenOut = String(await tool(LONG).execute({ project: PROJECT }, shortHiddenExec))
ok(!shortHiddenOut.includes('0.50.0'), 'P21b 8 位短 id 也挡得住（画像侧门不许漏 private）')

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
// [local-patch 2026-12-13 P45] 批量改名也必须认短 id，否则会改到别人的 private。
const planShort = G.projectRepairPlan({ workspace: WS, dir: DIR, hidden: new Set(['0mprojva']) })
ok(!planShort.rows.some((one) => one.id === '0mprojvar1'), 'P30b 8 位短 id 也挡得住批量改名')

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
// P723 同一行的两个拼写属于同一个变体组：真实行数只算一次，近名提示与只读审计要同口径。
insert('fact', { id: '0mproj723a', project: 'P723Case, p723case', content: 'P723 一行两个拼写只应算一条。' })
insert('fact', { id: '0mproj723b', project: 'p723casebeta', content: 'P723 近名审计的另一组。' })
const p723Key = G.projectVariantKey('p723case')
const p723Plan = G.projectRepairPlan({ workspace: WS, dir: DIR })
const p723Group = p723Plan.groups.find((one) => one.key === p723Key)
ok(p723Group?.count === 1 && p723Group?.active === 1, 'P723a 同一条记忆里的多个拼写只给组计数贡献一次', JSON.stringify(p723Group))
const p723Near = p723Plan.near.find((one) => G.projectVariantKey(one.from) === G.projectVariantKey('p723casebeta') && G.projectVariantKey(one.to) === p723Key)
ok(p723Near?.aCount === 1 && p723Near?.bCount === 1, 'P723b 近名审计的双方条数也按实际行数', JSON.stringify(p723Near))
const p723AuditText = await Audit.createAudit({ flow: { call: async () => ({ text: '' }) }, config: {}, meowDir: () => DIR }).execute({ scope: 'project', limit: 50 }, exec)
ok(p723AuditText.includes('「p723casebeta」（1 条）和「p723case」（1 条）像同一个项目'), 'P723c 只读审计回执不把同一行的两种写法算成两条', p723AuditText.split('\n').find((one) => one.includes('和「p723case」') && one.includes('像同一个项目')))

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

// ── P13 已过期的待办在项目页上要和活着的不一样（检索会压它、read 会说它过期） ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-ttl-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-ttl-ws-'))
  const eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 's1' }
  await eng.call('memory_remember', { content: '过期的收尾事项：删掉临时脚本', level: 'project', subcategory: 'todo', project: 'ttl', keywords: ['临时'], importance: 2, expires_hint: '2020-01-01' }, exec)
  await eng.call('memory_remember', { content: '活着的收尾事项：留住长期脚本', level: 'project', subcategory: 'todo', project: 'ttl', keywords: ['长期'], importance: 2 }, exec)
  const page = String((await eng.call('memory_project', { project: 'ttl' }, exec))?.text ?? '')
  ok(page.includes('已过期（2020-01-01）'), 'P13a 过期的待办在项目页上标出「已过期（日期）」', page.split('\n').slice(0, 8).join(' / '))
  ok((page.match(/已过期（/g) ?? []).length === 1, 'P13b 过了期的那条没被误标', String((page.match(/已过期（/g) ?? []).length))
  ok(page.includes('留住长期脚本'), 'P13c 没过期的待办照旧列出来', page.split('\n').slice(0, 8).join(' / '))
  eng.close()
  // Windows 上库句柄可能还挂在 Meow 的缓存里：清不掉就算了，探针不该因此变红。
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}


// ── P109 别名输入被悄悄丢掉：缺 to / 目标名库里没有，都要说出来 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-alias-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-alias-ws-'))
  const eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 's1' }
  const kw = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  await eng.call('memory_remember', { content: '别名夹具甲', project: '甲项目', keywords: kw, importance: 2 }, exec)
  await eng.call('memory_remember', { content: '别名夹具乙', project: '乙项目', keywords: kw, importance: 2 }, exec)
  await eng.call('memory_remember', { content: '别名夹具丙', project: '丙项目', keywords: kw, importance: 2 }, exec)
  const admin = (args) => eng.call('memory_admin', args, exec).then((r) => String(r?.text ?? ''))
  const missingTo = await admin({ action: 'projects', aliases: [{ from: '甲项目' }], apply: true })
  ok(missingTo.includes('没被采用') && missingTo.includes('没给 to'), 'P109a 少了 to 的别名要被点出来，不能装作没给', missingTo.split('\n').slice(0, 6).join(' / '))
  const ghost = await admin({ action: 'projects', aliases: [{ from: '乙项目', to: '查无此项目' }], apply: true })
  ok(ghost.includes('一条记忆都没有') && ghost.includes('查无此项目'), 'P109b 目标名库里一条都没有时要提醒（rename 会真落盘）', ghost.split('\n').slice(0, 8).join(' / '))
  const fine = await admin({ action: 'projects', aliases: [{ from: '丙项目', to: '丙项目' }], apply: true })
  ok(!fine.includes('没被采用') && !fine.includes('一条记忆都没有'), 'P109c 合法别名不多话（正对照）', fine.split('\n').slice(0, 4).join(' / '))
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}


// ── P111 group 写错在最前面的几个出口被静默忽略：回执像「这一组是空的」 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-group-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-group-ws-'))
  const eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 's1' }
  const kw = ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  await eng.call('memory_remember', { content: '组名夹具', project: 'projG', keywords: kw, importance: 2 }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const bad = await page({ project: 'projG', group: 'xyz' })
  ok(bad.includes('不认识') && bad.includes('不是「这一组是空的」'), 'P111a group 写错要点名合法组，不许装成「这一组是空的」', bad.split('\n')[0])
  const good = await page({ project: 'projG', group: 'overview' })
  ok(!good.includes('不认识'), 'P111b 合法组名不多话（正对照）', good.split('\n')[0])
  const docs = await page({ project: 'projG', group: 'docs' })
  ok(!docs.includes('不认识'), 'P111c docs 这个特殊组照旧放行（正对照）', docs.split('\n')[0])
  // [local-patch 2026-12-13 P148] group 传数组时以前当「没给」，回执只说画像为空。
  const arr = await page({ project: 'projG', group: ['overview'] })
  ok(arr.includes('要给成字符串') && arr.includes('一条都没查'), 'P148c group 不是字符串时要说清形状不对', arr.split('\n')[0])
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P257 原文装得下时合法 group/limit 被静默忽略；索引分支也要说明未参与的参数 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p257-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p257-ws-'))
  const eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p257' }
  const kw = ['p257', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  await eng.call('memory_remember', { content: 'P257 结构甲 STRUCT-A 的第一句。', project: 'proj257', keywords: kw, importance: 1, level: 'project', subcategory: 'structure' }, exec)
  await eng.call('memory_remember', { content: 'P257 结构乙 STRUCT-B 的第一句。', project: 'proj257', keywords: kw, importance: 1, level: 'project', subcategory: 'structure' }, exec)
  await eng.call('memory_remember', { content: 'P257 决策 DECISION-257 的第一句。', project: 'proj257', keywords: kw, importance: 1, level: 'project', subcategory: 'decisions' }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const all = await page({ project: 'proj257' })
  ok(all.includes('STRUCT-A') && all.includes('DECISION-257'), 'P257 前置：短项目全量同时含结构与决策')
  const only = await page({ project: 'proj257', group: 'structure' })
  ok(only.includes('§ 结构 2 条') && only.includes('STRUCT-A') && only.includes('STRUCT-B') && !only.includes('DECISION-257'), 'P257a 短项目 group=structure 只列结构，不带决策', only.split('\n')[0])
  const one = await page({ project: 'proj257', group: 'structure', limit: 1 })
  ok((one.match(/^- \[/gm) ?? []).length === 1 && (one.includes('STRUCT-A') !== one.includes('STRUCT-B')), 'P257b 短项目 group+limit=1 只留这一组的一条')
  const limAll = await page({ project: 'proj257', limit: 1, profile: false })
  ok(/§ 结构 2 条/.test(limAll) && /§ 决策 1 条/.test(limAll) && (limAll.match(/^- \[/gm) ?? []).length === 2 && limAll.includes('还有 1 条没列（每组最多 1 条，截掉 1 条）'), 'P257c 短项目不分组只给 limit=1：每组最多一条，总数仍报真实条数')
  const withProfile = await page({ project: 'proj257', limit: 1, budget: 3000 })
  ok(withProfile.includes('项目画像：proj257') && (withProfile.match(/^- \[/gm) ?? []).length === 2, 'P257d 画像路径也按 limit 截每组')
  const emptyGroup = await page({ project: 'proj257', group: 'quotes' })
  ok(emptyGroup.includes('还没有条目') && !emptyGroup.includes('连一条目录都排不下'), 'P257e 合法但空的组说「没有条目」，不装成预算不够')
  const idx = await page({ project: '*', group: 'structure', limit: 1, budget: 100 })
  ok(idx.includes('项目索引') && idx.includes('这些参数这次没参与：group、limit、budget'), 'P257f 项目索引明说 group/limit/budget 未参与')
  const plainIdx = await page({ project: '*' })
  ok(plainIdx.includes('项目索引') && !plainIdx.includes('这些参数这次没参与'), 'P257g 纯索引不加多余说明（正对照）')
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P267 项目审计 limit 预截断会让抬头报小总数 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p267-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p267-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p267' }
  const kw = ['p267', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  for (let i = 1; i <= 5; i += 1) {
    for (const tail of ['alpha', 'beta']) {
      await eng.call('memory_remember', { content: `P267 unique body ${i} ${tail}`, project: `p267proj${i}`, keywords: kw, importance: 1, level: 'fact' }, exec)
    }
  }
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'))
  for (let i = 1; i <= 5; i += 1) {
    db.prepare('UPDATE fact SET project = ? WHERE content = ?').run(`p267-proj${i}`, `P267 unique body ${i} alpha`)
  }
  db.close()
  const listed = await eng.call('memory_project', { project: '*' }, exec).then((r) => String(r?.text ?? ''))
  ok(listed.includes('共 10 个项目名'), 'P267 前置：10 个项目名都在库中', listed.split('\n').slice(0, 3).join(' / '))
  const audit = (limit) => eng.call('memory_audit', { scope: 'project', limit }, exec).then((r) => String(r?.text ?? ''))
  const lo = await audit(2)
  ok(lo.includes('共 5 项，先列最重的 2 项') && !lo.includes('共 2 项') && (lo.match(/project_variant_duplicates/g) ?? []).length >= 2, 'P267a project 审计 limit=2 时报真实总数 5 并只列 2 条', lo.split('\n').slice(0, 3).join(' / '))
  const mid = await audit(1)
  ok(mid.includes('共 5 项，先列最重的 1 项') && !mid.includes('共 1 项'), 'P267b project 审计 limit=1 时也不把总数报成 1', mid.split('\n').slice(0, 3).join(' / '))
  const hi = await audit(12)
  ok(hi.includes('共 5 项 · 未执行任何修正') && (hi.match(/project_variant_duplicates/g) ?? []).length >= 5, 'P267c 正对照：limit=12 时 5 条全部列出且总数 5', hi.split('\n').slice(0, 3).join(' / '))
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P269 近名计划被截到 12 组、admin 只列 6 组且不报余量，审计总数缩水 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p269-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p269-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p269' }
  Meow.getDb(ws, DIR)
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'))
  const insertFact269 = (id, content, project) => {
    db.prepare('INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, '', content, 1, '["p269"]', 'active', 0, 0, Date.now(), Date.now(), project)
  }
  for (let i = 0; i < 14; i += 1) {
    const letter = String.fromCharCode(97 + i)
    for (const tail of ['a', 'ax']) insertFact269(`p269near${letter}${tail}`, `P269 near ${letter} ${tail}`, `p269token${letter}${tail}`)
  }
  for (let i = 1; i <= 8; i += 1) {
    insertFact269(`p269path${i}`, `P269 path ${i}`, `D:\\p269\\path${String.fromCharCode(96 + i)}name`)
  }
  db.close()
  const plan = G.projectRepairPlan({ workspace: ws, dir: DIR })
  const near269 = plan.near.filter((one) => String(one.from).startsWith('p269token') || String(one.to).startsWith('p269token'))
  ok(near269.length === 14, 'P269a 计划保留全部 14 组近名，不再提前截到 12', JSON.stringify(plan.near.slice(-3)))
  const path269 = plan.pathNames.filter((one) => String(one.from).startsWith('D:\\p269\\'))
  ok(path269.length === 8, 'P269b 计划保留全部 8 组路径形项目名', JSON.stringify(plan.pathNames.slice(-2)))
  const admin = (limit) => eng.call('memory_admin', { action: 'projects', limit }, exec).then((r) => String(r?.text ?? ''))
  const lo = await admin(6)
  ok(
    lo.includes('语义近名（只是候选，不自动并；共 14 组）') &&
      lo.includes('还有 8 组没列；limit=6') &&
      lo.includes('路径形项目名（像路径，不像项目名；共 8 组）') &&
      lo.includes('还有 2 组没列；limit=6'),
    'P269c admin limit=6 只列 6 组并分别交代近名余 8 组、路径余 2 组',
    lo.split('\n').filter((line) => line.includes('还有') || line.includes('共 ')).join(' | '),
  )
  const all = await admin(20)
  const nearLine = all.split('\n').find((line) => line.startsWith('语义近名')) ?? ''
  const pathLine = all.split('\n').find((line) => line.startsWith('路径形项目名')) ?? ''
  ok(
    all.includes('语义近名（只是候选，不自动并；共 14 组）') &&
      all.includes('路径形项目名（像路径，不像项目名；共 8 组）') &&
      !all.includes('组没列') &&
      (nearLine.match(/→/g) ?? []).length === 14 &&
      (pathLine.match(/→/g) ?? []).length === 8,
    'P269d 正对照：limit=20 列出全部 14 组近名与 8 组路径形，不再报余量',
    `${(nearLine.match(/→/g) ?? []).length}/${(pathLine.match(/→/g) ?? []).length}`,
  )
  const hi = await eng.call('memory_audit', { scope: 'project', limit: 50 }, exec).then((r) => String(r?.text ?? ''))
  ok(
    hi.includes('共 22 项 · 未执行任何修正') &&
      (hi.match(/^- \[low\] project_near_duplicates/gm) ?? []).length === 14 &&
      (hi.match(/^- \[medium\] project_path_like_name/gm) ?? []).length === 8,
    'P269e 项目审计 limit=50 按真实 22 项计数（14 组近名 + 8 组路径形）',
    hi.split('\n').slice(0, 2).join(' / '),
  )
  // [local-patch 2026-12-15 P270] limit=0 曾被当成默认 20，仍把近名/路径形条目列出来。
  const zero = await admin(0)
  ok(
    zero.includes('limit 给的是 0') &&
      zero.includes('语义近名（只是候选，不自动并；共 14 组）') &&
      zero.includes('路径形项目名（像路径，不像项目名；共 8 组）') &&
      zero.includes('还有 14 组没列；limit=0') &&
      zero.includes('还有 8 组没列；limit=0') &&
      !zero.includes('→'),
    'P270a projects limit=0 不列任何候选，仍报近名 14 组 / 路径 8 组与余量',
    zero.split('\n').filter((line) => /共 |还有/.test(line)).join(' | '),
  )
  const zeroOne = await admin(1)
  const nearOne = zeroOne.split('\n').find((line) => line.startsWith('语义近名')) ?? ''
  const pathOne = zeroOne.split('\n').find((line) => line.startsWith('路径形项目名')) ?? ''
  ok(
    (nearOne.match(/→/g) ?? []).length === 1 &&
      (pathOne.match(/→/g) ?? []).length === 1 &&
      zeroOne.includes('还有 13 组没列；limit=1') &&
      zeroOne.includes('还有 7 组没列；limit=1'),
    'P270b 正对照：limit=1 各列 1 组，余量仍为 13 / 7',
    `${(nearOne.match(/→/g) ?? []).length}/${(pathOne.match(/→/g) ?? []).length}`,
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P272 docs 视图 budget 截断时少列文档/行却不报余量 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p272-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p272-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p272' }
  const kw = ['p272', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  for (let i = 0; i < 6; i += 1) {
    await eng.call('memory_remember', {
      content: `P272 DOC ${i} ` + 'alpha beta gamma delta '.repeat(8),
      project: 'p272proj', keywords: kw, importance: 1, level: 'fact',
      docId: `p272-doc-${i}`, docTitle: `第 ${i} 篇很长的文档标题用于测试预算截断`,
    }, exec)
  }
  for (let i = 0; i < 2; i += 1) {
    await eng.call('memory_remember', {
      content: `P272 第 0 篇的补充记录 ${i}：` + (i === 0 ? 'ocean tide moon river star cloud' : 'forest mountain valley stone wind snow'),
      project: 'p272proj', keywords: kw, importance: 1, level: 'fact',
      docId: 'p272-doc-0', docTitle: '第 0 篇很长的文档标题用于测试预算截断',
    }, exec)
  }
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const full = await page({ project: 'p272proj', group: 'docs', budget: 0 })
  ok(
    full.includes('文档视图（6 篇 / 8 条）') &&
      (full.match(/^- /gm) ?? []).length === 6 &&
      full.includes('…另 1 条，整篇读用 memory_search({docScope:"p272-doc-0"})'),
    'P272 前置：两行/多行文档全量时 6 篇都列，doc0 还余 1 条',
    full.split('\n').slice(0, 2).join(' / '),
  )
  const tiny = await page({ project: 'p272proj', group: 'docs', budget: 380 })
  ok(
    tiny.includes('…另 2 条，整篇读用 memory_search({docScope:"p272-doc-0"})') &&
      tiny.includes('还有 5 篇没列（budget 截断前只列了 1 篇）') &&
      !tiny.includes('还有 5 篇没列（limit='),
    'P272a budget=380 只列 1 篇：doc0 明说还余 2 条，尾部报 5 篇被预算截掉',
    tiny.split('\n').filter((line) => line.includes('还有') || line.includes('另 ')).join(' | '),
  )
  const mid = await page({ project: 'p272proj', group: 'docs', budget: 460 })
  ok(
    (mid.match(/^  · \[/gm) ?? []).length === 2 &&
      mid.includes('…另 1 条，整篇读用 memory_search({docScope:"p272-doc-0"})') &&
      mid.includes('还有 5 篇没列（budget 截断前只列了 1 篇）'),
    'P272b budget=460 doc0 两行都在，仍报 5 篇预算截掉',
    mid.split('\n').filter((line) => line.includes('还有') || line.includes('另 ')).join(' | '),
  )
  const wide = await page({ project: 'p272proj', group: 'docs', budget: 540 })
  const docBlocks = []
  for (const line of wide.split('\n')) {
    if (line.startsWith('- ')) docBlocks.push({ head: line, subs: 0, rest: null })
    else if (docBlocks.length === 0) continue
    else if (line.startsWith('  · [')) docBlocks.at(-1).subs += 1
    else if (line.startsWith('  · …另 ')) docBlocks.at(-1).rest = Number(line.match(/另 (\d+) 条/)?.[1] ?? -1)
  }
  const badRows = docBlocks.filter((one) => {
    const n = Number(one.head.match(/ (\d+) 条/)?.[1] ?? -1)
    return n < 1 || one.subs > 2 || one.rest !== (n > one.subs ? n - one.subs : null)
  })
  const cutWide = wide.match(/还有 (\d+) 篇没列（budget 截断前只列了 (\d+) 篇）/)
  ok(
    badRows.length === 0 &&
      cutWide !== null &&
      Number(cutWide[1]) === 6 - docBlocks.length &&
      Number(cutWide[2]) === docBlocks.length,
    'P272c budget=540 每篇缺的行数=总数-已列行数，尾部篇数也对得上实际列出的篇数',
    JSON.stringify({ listed: docBlocks.length, cut: cutWide?.[0] ?? '', bad: badRows.map((one) => one.head) }),
  )
  const empty = await page({ project: 'p272proj', group: 'docs', budget: 200 })
  ok(
    empty.includes('还有 6 篇没列（budget 截断前只列了 0 篇）') && !/^- /m.test(empty),
    'P272d budget=200 一篇都装不下时要报 6 篇全被预算截掉，不装作没有',
    empty.split('\n').slice(-1)[0],
  )
  const byLimit = await page({ project: 'p272proj', group: 'docs', limit: 2, budget: 0 })
  ok(
    byLimit.includes('还有 4 篇没列（limit=2）') && !byLimit.includes('budget 截断'),
    'P272e 正对照：limit=2 仍报 limit 余量，不误说成 budget 截断',
    byLimit.split('\n').slice(-1)[0],
  )
  const zero = await page({ project: 'p272proj', group: 'docs', budget: 0 })
  ok(
    zero.includes('文档视图（6 篇 / 8 条）') && !zero.includes('篇没列') && !zero.includes('budget 截断'),
    'P272f 正对照：budget=0 全量时不加余量说明',
    zero.split('\n').slice(0, 2).join(' / '),
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P273 limit 先把每组切掉再排版，导致标题总数与「原文 N 条」被改小、且不报 limit 截断 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p273-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p273-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p273' }
  const kw = ['p273', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  for (const [content, sub] of [
    ['P273 结构甲 STRUCT-A 的第一句。', 'structure'],
    ['P273 结构乙 STRUCT-B 的第一句。', 'structure'],
    ['P273 决策 DECISION-273 的第一句。', 'decisions'],
  ]) {
    await eng.call('memory_remember', { content, project: 'proj273', keywords: kw, importance: 1, level: 'project', subcategory: sub }, exec)
  }
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const all = await page({ project: 'proj273', profile: false })
  ok(
    all.includes('STRUCT-A') && all.includes('STRUCT-B') && all.includes('DECISION-273'),
    'P273 前置：短项目全量包含结构 2 条与决策 1 条',
    all.split('\n').slice(0, 2).join(' / '),
  )
  const limited = await page({ project: 'proj273', limit: 1, profile: false })
  ok(
    limited.includes('§ 结构 2 条') &&
      !limited.includes('§ 结构 1 条') &&
      limited.includes('§ 决策 1 条') &&
      limited.includes('原文 3 条') &&
      limited.includes('还有 1 条没列（每组最多 1 条，截掉 1 条）') &&
      (limited.match(/^- \[/gm) ?? []).length === 2,
    'P273a limit=1 时总数仍是结构 2 条 / 原文 3 条，并明说 limit 截掉 1 条',
    limited.split('\n').filter((line) => /§ |原文|还有/.test(line)).join(' | '),
  )
  const oneGroup = await page({ project: 'proj273', group: 'structure', limit: 1 })
  ok(
    oneGroup.includes('§ 结构 2 条') &&
      !oneGroup.includes('§ 结构 1 条') &&
      oneGroup.includes('还有 1 条没列（每组最多 1 条，截掉 1 条）'),
    'P273b group=structure limit=1 也保留整组真实 2 条并报 limit 截断',
    oneGroup.split('\n').filter((line) => /§ |原文|还有/.test(line)).join(' | '),
  )
  const withProfile = await page({ project: 'proj273', limit: 1, budget: 3000 })
  ok(
    withProfile.includes('active 3 条（结构 2 / 决策 1）') &&
      withProfile.includes('§ 结构 2 条') &&
      withProfile.includes('原文 3 条') &&
      withProfile.includes('还有 1 条没列（每组最多 1 条，截掉 1 条）'),
    'P273c 画像说 3 条时明细与尾部不再把它改写成 2 条',
    withProfile.split('\n').filter((line) => /§ |原文|还有|体检/.test(line)).join(' | '),
  )
  const two = await page({ project: 'proj273', limit: 2, profile: false })
  ok(
    two.includes('§ 结构 2 条') && !two.includes('条没列') && !two.includes('每组最多'),
    'P273d 正对照：limit=2 装得下全部 3 条时不报余量',
    two.split('\n').filter((line) => /§ |原文|还有/.test(line)).join(' | '),
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── P280 budget 低于最小上限时被抬到 160，却没告诉调用方回执可能超过它给的预算 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p280-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p280-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p280' }
  const kw = ['p280', 'a', 'b', 'c', 'd', 'e', 'f', 'g']
  await eng.call('memory_remember', {
    content: 'P280 项目决策 PROJ-280 ' + 'alpha beta gamma delta '.repeat(20),
    project: 'proj280', keywords: kw, importance: 1, level: 'project', subcategory: 'decisions',
  }, exec)
  await eng.call('memory_remember', {
    content: 'P280 文档 DOC-280 ' + 'ocean tide moon river star cloud '.repeat(20),
    project: 'proj280', keywords: kw, importance: 1, level: 'fact',
    docId: 'p280-doc', docTitle: '第 280 篇文档',
  }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const floorPhrase = '低于项目视图的最小可用上限 160 字'
  const excluded = await page({ project: 'proj280', profile: false, budget: 50 })
  ok(
    excluded.includes('budget 给的是 50') && excluded.includes(floorPhrase) &&
      excluded.includes('这次按 160 字的上限排') && excluded.includes('回执可能超过你给的 50 字') &&
      excluded.length > 50,
    'P280a profile=false budget=50 明说低于最小上限、按 160 排且可能超出 50',
    `len=${excluded.length} ${excluded.split('\n').slice(0, 2).join(' / ')}`,
  )
  const docs = await page({ project: 'proj280', group: 'docs', budget: 50 })
  ok(
    docs.includes('文档视图') && docs.includes('budget 给的是 50') && docs.includes(floorPhrase) &&
      docs.includes('回执可能超过你给的 50 字'),
    'P280b group=docs budget=50 的文档视图同样交代最小上限',
    `len=${docs.length} ${docs.split('\n').slice(0, 2).join(' / ')}`,
  )
  const profile = await page({ project: 'proj280', budget: 50 })
  ok(
    profile.includes('明细被预算收掉') && profile.includes('budget 给的是 50') && profile.includes(floorPhrase),
    'P280c 默认画像路径 budget=50 也交代最小上限',
    `len=${profile.length} ${profile.split('\n')[0]}`,
  )
  const normal = await page({ project: 'proj280', profile: false, budget: 160 })
  const zero = await page({ project: 'proj280', budget: 0 })
  ok(
    !normal.includes(floorPhrase) && !normal.includes('回执可能超过') &&
      !zero.includes(floorPhrase) && zero.includes('PROJ-280'),
    'P280d 正对照：budget=160 / budget=0 不误报最小上限说明',
    `normal=${normal.length} zero=${zero.length}`,
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-15 P291] 项目画像的已实现/版本线/待办截断要报余量 ──
{
  const now = Date.UTC(2026, 11, 15)
  const mk = (i, subcategory, content) => ({
    level: 'project',
    row: { id: `p291-${subcategory}-${i}`, content, subcategory, status: 'active', updated_at: now + i },
  })
  const groups = new Map()
  groups.set('overview', [mk(1, 'overview', 'P291 项目画像截断复现。')])
  groups.set('structure', [1, 2, 3, 4, 5, 6].map((i) => mk(i, 'structure', `结构说明第 ${i} 条。`)))
  const decisions = [1, 2, 3, 4, 5].map((i) => mk(i, 'decisions', `决策说明第 ${i} 条。`))
  for (let i = 0; i < 7; i++) {
    decisions.push({
      level: 'project',
      row: { id: `p291-ver-${i}`, content: `0.6${i}.0 发布了这一项改动。`, subcategory: 'decisions', status: 'active', updated_at: now - 100 + i },
    })
  }
  groups.set('decisions', decisions)
  groups.set('ops', [1, 2, 3, 4, 5, 6].map((i) => mk(i, 'ops', `运维记录第 ${i} 条。`)))
  groups.set('todo', [1, 2, 3, 4, 5].map((i) => mk(i, 'todo', `待办事项第 ${i} 条。`)))
  const profile = PP.buildProjectProfile({ project: 'P291 项目', groups, maxChars: 1200 })
  ok(
    profile.includes('…还有 15 条没列（共 18 条）'),
    'P291a 已实现只列 3 条时，报还有 15 条没列（共 18 条）',
    profile.split('\n').filter((l) => l.includes('已实现') || l.includes('没列')).join(' | ').slice(0, 200),
  )
  ok(
    profile.includes('…还有 3 个版本没列（共 7 个）'),
    'P291b 版本线只列 4 个时，报还有 3 个版本没列（共 7 个）',
    profile.split('\n').filter((l) => l.includes('版本线') || l.includes('个版本')).join(' | ').slice(0, 200),
  )
  ok(
    profile.includes('另有 2 条 active 待办没列（共 5 条）'),
    'P291c 待办只列 3 条时，报另有 2 条 active 待办没列（共 5 条）',
    profile.split('\n').find((l) => l.startsWith('待办：')) ?? '',
  )
  const compact = PP.buildProjectProfile({ project: 'P291 紧凑', groups, maxChars: 800 })
  ok(
    compact.includes('另有 3 条 active 待办没列（共 5 条）') && compact.includes('…还有 5 个版本没列（共 7 个）'),
    'P291d 紧凑档（2 条待办/2 个版本）也报各自余量',
    compact.split('\n').filter((l) => l.includes('待办：') || l.includes('个版本')).join(' | ').slice(0, 220),
  )
  const small = new Map()
  small.set('overview', [mk(1, 'overview', '小项目。')])
  small.set('structure', [1, 2].map((i) => mk(i, 'structure', `结构第 ${i} 条。`)))
  small.set('decisions', [mk(1, 'decisions', '0.50.0 发布记录。')])
  small.set('todo', [mk(1, 'todo', '唯一待办。')])
  const plain = PP.buildProjectProfile({ project: 'P291 小', groups: small, maxChars: 1200 })
  ok(
    !plain.includes('条没列') && !plain.includes('个版本没列') && !plain.includes('待办没列'),
    'P291e 正对照：没被截断时不出现「没列」',
    plain.split('\n').filter((l) => l.includes('没列')).join(' | '),
  )
}

// ── P566：发布动词后面的版本号也必须是数字；不能把整段捕获结果再拆成三个 NaN ──
{
  const afterRelease = PP.releaseVersions({ title: '', content: '截至 2026-12-19，正式发布 0.75.0。' })
  ok(
    afterRelease.length === 1 && afterRelease[0] === '0.75.0',
    'P566a 发布动词后只出现一次的版本号正确提取为 0.75.0，不产生坏版本',
    JSON.stringify(afterRelease),
  )
  const normalized = PP.releaseVersions({ title: '', content: '本里程碑升级 v01.02.003；后续版本：0.74.1。' })
  ok(
    JSON.stringify(normalized) === JSON.stringify(['1.2.3', '0.74.1']),
    'P566b 发布/版本关键词后的前导零与 v 前缀正确归一到同一版本格式',
    JSON.stringify(normalized),
  )
  const releaseAt = Date.UTC(2026, 11, 19)
  const overviews = [{
    level: 'project',
    row: { id: 'p566-overview', content: '截至 2026-12-19，正式发布 0.75.0。其余说明不进版本线。', subcategory: 'overview', status: 'active', updated_at: releaseAt },
  }]
  const groups = new Map([['overview', overviews]])
  const profile = PP.buildProjectProfile({ project: 'P566 项目', groups, maxChars: 1200 })
  const versionLines = profile.split('\n').filter((line) => line.includes('0.75.0') && line.startsWith('-'))
  ok(
    versionLines.length === 1 && versionLines[0].startsWith('- 0.75.0 · 概览 · ') && versionLines[0].includes('[p566-overview]'),
    'P566c 项目画像的版本线显示真实版本号、层级与条目 id',
    versionLines.join(' | ').slice(0, 240),
  )
  ok(!profile.includes('NaN') && !profile.includes('undefined'), 'P566d 项目画像不出现 NaN 或 undefined', profile.split('\n').filter((line) => line.includes('版本线') || line.startsWith('- 0')).join(' | ').slice(0, 240))
}

// ── [local-patch 2026-12-15 P306] 项目名提示最多列 2 个，剩余近名不能静默丢掉 ──
{
  const aliasIdx = [
    { name: 'macro-memory', count: 3, active: 3, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null },
    { name: 'dsh-macro-memory', count: 2, active: 2, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null },
    { name: 'macro_memory', count: 1, active: 1, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null },
  ]
  const manyAlias = Projects.projectAliasNote('MACRO-MEMORY, DSH-MACRO-MEMORY, MACRO_MEMORY', aliasIdx)
  ok(
    manyAlias.includes('项目名提示：「MACRO-MEMORY」') &&
      manyAlias.includes('项目名提示：「DSH-MACRO-MEMORY」') &&
      manyAlias.includes('还有 1 个项目名没提示') &&
      manyAlias.includes('MACRO_MEMORY') &&
      !manyAlias.includes('项目名提示：「MACRO_MEMORY」'),
    'P306a 三个近名只提示前两个时，要报还有 1 个项目名没提示并点名',
    manyAlias.split('\n').join(' / ').slice(0, 260),
  )
  const twoAlias = Projects.projectAliasNote('MACRO-MEMORY, DSH-MACRO-MEMORY', aliasIdx)
  ok(
    twoAlias.includes('项目名提示：「MACRO-MEMORY」') &&
      twoAlias.includes('项目名提示：「DSH-MACRO-MEMORY」') &&
      !twoAlias.includes('没提示'),
    'P306b 正对照：两个近名全列出时不出现「没提示」',
    twoAlias.split('\n').join(' / ').slice(0, 200),
  )
  const oneAlias = Projects.projectAliasNote('MACRO-MEMORY, DSH-MACRO-MEMORY, MACRO_MEMORY', aliasIdx, { limit: 1 })
  ok(
    oneAlias.includes('项目名提示：「MACRO-MEMORY」') &&
      oneAlias.includes('还有 2 个项目名没提示') &&
      oneAlias.includes('DSH-MACRO-MEMORY') &&
      oneAlias.includes('MACRO_MEMORY') &&
      !oneAlias.includes('项目名提示：「DSH-MACRO-MEMORY」'),
    'P306c limit=1 时余下两个近名都点名报出，不再只报一个',
    oneAlias.split('\n').join(' / ').slice(0, 260),
  )
}

// ── [local-patch 2026-12-15 P307] 多个写错项目名时，候选列表超 limit 被截断却不报余量 ──
{
  const missIdx = []
  for (let i = 1; i <= 5; i++) missIdx.push({ name: `projAlpha${i}`, count: 10 - i, active: 10 - i, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null })
  for (let i = 1; i <= 3; i++) missIdx.push({ name: `projBeta${i}`, count: 5 - i, active: 5 - i, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null })
  const miss5 = Projects.projectSearchMissText('projAlph,projBeta', missIdx, 5)
  ok(
    miss5.includes('还有 3 个近似项目名没列；limit=5') &&
      miss5.includes('「projAlpha1」') && miss5.includes('「projAlpha5」') &&
      !miss5.includes('「projBeta1」'),
    'P307a 8 个近似名只列前 5 个时，要报还有 3 个没列',
    miss5.slice(0, 300),
  )
  const miss8 = Projects.projectSearchMissText('projAlph,projBeta', missIdx, 8)
  ok(
    miss8.includes('「projBeta1」') && miss8.includes('「projBeta3」') && !miss8.includes('近似项目名没列'),
    'P307b 正对照：limit=8 装下全部 8 个候选时不报余量',
    miss8.slice(0, 300),
  )
  const miss3 = Projects.projectSearchMissText('projAlph,projBeta', missIdx, 3)
  ok(
    miss3.includes('还有 5 个近似项目名没列；limit=3') &&
      !miss3.includes('「projAlpha4」') && !miss3.includes('「projAlpha5」'),
    'P307c limit=3 时按全部 8 个候选报余 5 个，不按每名各自 limit 预截断误报',
    miss3.slice(0, 300),
  )
}

// ── [local-patch 2026-12-15 P308] memory_project 名字写错时的近似建议只列 5 个，余量不说明 ──
{
  const suggestIdx = []
  for (let i = 1; i <= 7; i++) suggestIdx.push({ name: `projTest${i}`, count: 8 - i, active: 8 - i, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null })
  const near5 = Projects.suggestProjects('projTest', suggestIdx, 5)
  const text5 = Projects.projectSuggestionText('projTest', near5)
  ok(
    text5.includes('还有 2 个近似名字没列；limit=5') &&
      text5.includes('「projTest1」') && text5.includes('「projTest5」') && !text5.includes('「projTest6」'),
    'P308a 7 个近似项目名只列前 5 个时，要报还有 2 个没列',
    text5.slice(0, 320),
  )
  const text7 = Projects.projectSuggestionText('projTest', Projects.suggestProjects('projTest', suggestIdx, 7))
  ok(
    text7.includes('「projTest7」') && !text7.includes('近似名字没列'),
    'P308b 正对照：limit=7 列全 7 个候选时不报余量',
    text7.slice(0, 320),
  )
  const text2 = Projects.projectSuggestionText('projTest', Projects.suggestProjects('projTest', suggestIdx, 2))
  ok(
    text2.includes('还有 5 个近似名字没列；limit=2') &&
      text2.includes('「projTest2」') && !text2.includes('「projTest3」'),
    'P308c limit=2 时按全部 7 个候选报余 5 个',
    text2.slice(0, 320),
  )
}

// ── [local-patch 2026-12-15 P324] 自定义 project.global 标记也要按全局项目对待 ──
{
  const home324 = mkdtempSync(join(tmpdir(), 'probe-project-p324-home-'))
  const ws324 = mkdtempSync(join(tmpdir(), 'probe-project-p324-ws-'))
  mkdirSync(join(home324, 'prompts', 'p324'), { recursive: true })
  const labels = readFileSync(join(root, 'vendor/meow-memory/lib/prompts/zh/labels.md'), 'utf8')
  writeFileSync(
    join(home324, 'prompts', 'p324', 'labels.md'),
    labels.replace(/^- project\.global:.*$/m, '- project.global: 全齐'),
    'utf8',
  )
  Meow.setActiveHomeDir(home324)
  Meow.setPromptLang('p324')
  const marker = Meow.globalProjectMarker()
  const db324 = Meow.getDb(ws324, DIR)
  db324.insert({ id: 'p324g1', level: 'fact', project: marker, content: 'P324 自定义全局条目', keywords: ['p324'], importance: 2 })
  db324.insert({ id: 'p324a1', level: 'fact', project: 'alpha', content: 'P324 普通项目条目', keywords: ['p324'], importance: 2 })
  ok(marker === '全齐' && G.isGlobalProjectName(marker), 'P324a 自定义 project.global 被识别为全局项目名', `marker=${marker}`)
  const plan = G.projectRepairPlan({ workspace: ws324, dir: DIR, aliases: [{ from: marker, to: 'alpha' }] })
  const clean = G.projectRepairPlan({ workspace: ws324, dir: DIR })
  ok(
    plan.rows.length === 0 &&
      !plan.changes.some((one) => one.from.includes(marker)) &&
      plan.aliasNotes.some((one) => one.includes('aliases[0]')) &&
      !clean.groups.some((one) => one.names.includes(marker)),
    'P324b 全局标记不能登记为项目别名，也不能被项目修复改写成普通项目',
    `rows=${plan.rows.length} notes=${plan.aliasNotes.join(' | ')} groups=${clean.groups.map((one) => one.names.join('/')).join(',')}`,
  )
  const idx = [{ name: `${marker}项目`, count: 3, active: 3, stale: 0, other: 0, levels: ['fact'], lastAt: NOW, sample: null }]
  ok(
    Projects.projectSearchMissText(marker, idx, 5) === '' && Projects.projectAliasNote(marker, idx) === '',
    'P324c 全局标记不当作写错的项目名给近名建议或检索候选',
    `search=${Projects.projectSearchMissText(marker, idx, 5)} alias=${Projects.projectAliasNote(marker, idx)}`,
  )
  db324.close()
  Meow.setPromptLang('zh')
  try { rmSync(home324, { recursive: true, force: true }) } catch {}
  try { rmSync(ws324, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P337] 项目索引不把全局标记算成项目名 ──────────────
{
  const home337 = mkdtempSync(join(tmpdir(), 'probe-project-p337-home-'))
  const ws337 = mkdtempSync(join(tmpdir(), 'probe-project-p337-ws-'))
  mkdirSync(join(home337, 'prompts', 'p337'), { recursive: true })
  const labels = readFileSync(join(root, 'vendor/meow-memory/lib/prompts/zh/labels.md'), 'utf8')
  writeFileSync(
    join(home337, 'prompts', 'p337', 'labels.md'),
    labels.replace(/^- project\.global:.*$/m, '- project.global: 全齐'),
    'utf8',
  )
  Meow.setActiveHomeDir(home337)
  Meow.setPromptLang('p337')
  const marker = Meow.globalProjectMarker()
  const db337 = Meow.getDb(ws337, DIR)
  for (const [id, project] of [
    ['p337g', 'global'],
    ['p337c', marker],
    ['p337m', 'Alpha,全局'],
    ['p337a', 'Alpha'],
    ['p337mg', 'Alpha,Gamma'],
  ]) {
    db337.insert({ id, level: 'fact', project, content: `P337 ${id} 条目`, keywords: ['p337'], importance: 2 })
  }
  const idx337 = Projects.projectIndex({ workspace: ws337, dir: DIR })
  const names337 = idx337.map((one) => one.name).sort()
  const text337 = Projects.projectIndexText(idx337, { anchor: '' })
  ok(
    marker === '全齐' && JSON.stringify(names337) === JSON.stringify(['Alpha', 'Gamma']),
    'P337a 项目索引只列真实项目，不列 全局 / global / 自定义全局标记',
    `marker=${marker} names=${names337.join(',')}`,
  )
  const alpha = idx337.find((one) => one.name === 'Alpha')
  const gamma = idx337.find((one) => one.name === 'Gamma')
  ok(
    alpha?.count === 3 && gamma?.count === 1 &&
      text337.includes('共 2 个项目名、4 条归属') && !/全局|global|全齐/i.test(text337),
    'P337b project="*" 文本与计数不展示全局标记，多项目真实成员仍各计一次',
    `alpha=${alpha?.count} gamma=${gamma?.count} text=${text337.slice(0, 260)}`,
  )
  db337.close()
  Meow.setPromptLang('zh')
  try { rmSync(home337, { recursive: true, force: true }) } catch {}
  try { rmSync(ws337, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P348] 索引哨兵搭配 group=docs 不再被当成空项目 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p348-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p348-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p348' }
  const kw = ['p348', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'k8']
  await eng.call('memory_remember', {
    content: 'P348 文档正文：索引哨兵不该变成项目文档。',
    project: 'p348proj', keywords: kw, importance: 1, level: 'fact',
    docId: 'p348-doc', docTitle: 'P348 哨兵文档',
  }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const starDocs = await page({ project: '*', group: 'docs' })
  ok(
    starDocs.includes('项目索引') && starDocs.includes('这些参数这次没参与') && starDocs.includes('group') &&
      !starDocs.includes('文档视图') && !starDocs.includes('这个项目还没有挂到文档的条目'),
    'P348a project=* group=docs 仍列项目索引，并说明 group 没参与',
    starDocs.split('\n').slice(0, 2).join(' / '),
  )
  const emptyDocs = await page({ project: '', group: 'docs' })
  ok(
    emptyDocs.includes('项目索引') && emptyDocs.includes('这些参数这次没参与') && emptyDocs.includes('group') &&
      !emptyDocs.includes('文档视图') && !emptyDocs.includes('这个项目还没有挂到文档的条目'),
    'P348b project="" group=docs 也列项目索引，不假装空项目',
    emptyDocs.split('\n').slice(0, 2).join(' / '),
  )
  const realDocs = await page({ project: 'p348proj', group: 'docs' })
  ok(
    realDocs.includes('文档视图（1 篇 / 1 条）') && realDocs.includes('P348 哨兵文档'),
    'P348c 真实项目 group=docs 仍正常列文档（正对照）',
    realDocs.split('\n').slice(0, 2).join(' / '),
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P350] 全局项目视图不再把全局标记当“查无此名” ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p350-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p350-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p350' }
  const kw = (tag) => ['p350', tag, '全局', '项目', '视图', '回退', '探针', '测试']
  await eng.call('memory_remember', { content: 'P350 全局事实：备份要落在 D 盘。', level: 'fact', project: '全局', keywords: kw('a'), importance: 2 }, exec)
  await eng.call('memory_remember', { content: 'P350 全局教训：先还原再排查。', level: 'lesson', project: 'global', keywords: kw('b'), importance: 2 }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const globalFacts = await page({ project: '全局' })
  ok(
    !globalFacts.includes('这个名字在库里一条都对不上') &&
      globalFacts.includes('在别的层还有 2 条记忆') && globalFacts.includes('fact 1') && globalFacts.includes('lesson 1'),
    'P350a 只有全局 fact/lesson 时，project=全局 报“别的层还有 2 条”而不是查无此名',
    globalFacts.split('\n').slice(0, 3).join(' / '),
  )
  const globalEn = await page({ project: 'global' })
  ok(
    !globalEn.includes('这个名字在库里一条都对不上') &&
      globalEn.includes('在别的层还有 2 条记忆') && globalEn.includes('fact 1') && globalEn.includes('lesson 1'),
    'P350b project=global 与 全局 同口径，也报别的层还有 2 条',
    globalEn.split('\n').slice(0, 3).join(' / '),
  )
  await eng.call('memory_remember', { content: 'P350 混合项目事实：只属于 Alpha。', level: 'fact', project: 'Alpha,全局', keywords: kw('c'), importance: 2 }, exec)
  const globalMixed = await page({ project: '全局' })
  ok(
    globalMixed.includes('在别的层还有 2 条记忆') && !globalMixed.includes('fact 2'),
    'P350c 夹带全局标记的混合项目 Alpha,全局 不计入全局视图',
    globalMixed.split('\n').slice(0, 3).join(' / '),
  )
  const alphaMixed = await page({ project: 'Alpha' })
  ok(
    !alphaMixed.includes('这个名字在库里一条都对不上') && alphaMixed.includes('在别的层还有 1 条记忆'),
    'P350d 普通项目 Alpha 仍认 Alpha,全局 这条混合归属',
    alphaMixed.split('\n').slice(0, 3).join(' / '),
  )
  await eng.call('memory_remember', { content: 'P350 全局项目决策：先备份再动手。', level: 'project', subcategory: 'decisions', project: '全局', keywords: kw('d'), importance: 2 }, exec)
  await eng.call('memory_remember', { content: 'P350 全局准则：删前先列清单。', level: 'rules', project: '全局', keywords: kw('e'), importance: 3 }, exec)
  const globalRows = await page({ project: '全局' })
  ok(
    globalRows.includes('P350 全局项目决策：先备份再动手。') && globalRows.includes('P350 全局准则：删前先列清单。') &&
      !globalRows.includes('这个名字在库里一条都对不上') && !globalRows.includes('引擎没找到'),
    'P350e project=全局 能直接列出 project/rules 行，不再落进未找到回退',
    globalRows.split('\n').slice(0, 6).join(' / '),
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P351] 文档视图的全局查询要跨全局别名命中 ────────
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p351-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p351-ws-'))
  mkdirSync(join(home, 'prompts', 'p351'), { recursive: true })
  const labels = readFileSync(join(root, 'vendor/meow-memory/lib/prompts/zh/labels.md'), 'utf8')
  writeFileSync(
    join(home, 'prompts', 'p351', 'labels.md'),
    labels.replace(/^- project\.global:.*$/m, '- project.global: 全齐'),
    'utf8',
  )
  const oldHome = Meow.activeHomeDir()
  const oldLang = Meow.getPromptLang()
  Meow.setActiveHomeDir(home)
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  const activeHome = Meow.activeHomeDir()
  if (activeHome !== home && String(activeHome).toLowerCase().startsWith(tmpdir().toLowerCase())) {
    mkdirSync(join(activeHome, 'prompts', 'p351'), { recursive: true })
    writeFileSync(
      join(activeHome, 'prompts', 'p351', 'labels.md'),
      labels.replace(/^- project\.global:.*$/m, '- project.global: 全齐'),
      'utf8',
    )
  }
  Meow.setPromptLang('p351')
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p351' }
  const kw = (tag) => ['p351', tag, '全局', '文档', '别名', '探针', '测试', '项目']
  await eng.call('memory_remember', {
    content: 'P351 全局长文事实：备份要先验路径。', level: 'fact', project: '全局',
    keywords: kw('a'), importance: 2, docId: 'p351-doc', docTitle: 'P351 全局长文',
  }, exec)
  await eng.call('memory_remember', {
    content: 'P351 全局长文教训：先还原再排查。', level: 'lesson', project: 'global',
    keywords: kw('b'), importance: 2, docId: 'p351-doc', docTitle: 'P351 全局长文',
  }, exec)
  await eng.call('memory_remember', {
    content: 'P351 自定义全局长文：全齐也是全局。', level: 'fact', project: '全齐',
    keywords: kw('c'), importance: 2, docId: 'p351-custom', docTitle: 'P351 自定义全局长文',
  }, exec)
  await eng.call('memory_remember', {
    content: 'P351 混合项目长文：只属于 Alpha。', level: 'fact', project: 'Alpha,全局',
    keywords: kw('d'), importance: 2, docId: 'p351-mix', docTitle: 'P351 混合项目长文',
  }, exec)
  const page = (args) => eng.call('memory_project', args, exec).then((r) => String(r?.text ?? ''))
  const globalEn = await page({ project: 'global', group: 'docs' })
  ok(
    globalEn.includes('文档视图（2 篇 / 3 条）') && globalEn.includes('P351 全局长文') &&
      globalEn.includes('P351 自定义全局长文') && !globalEn.includes('P351 混合项目长文'),
    'P351a project=global group=docs 看到 全局 / global / 全齐 的文档，不收混合项目长文',
    globalEn.split('\n').slice(0, 3).join(' / '),
  )
  const globalZh = await page({ project: '全局', group: 'docs' })
  ok(
    globalZh.includes('文档视图（2 篇 / 3 条）') && globalZh.includes('P351 全局长文') &&
      globalZh.includes('P351 自定义全局长文') && !globalZh.includes('P351 混合项目长文'),
    'P351b project=全局 group=docs 与 global 同口径',
    globalZh.split('\n').slice(0, 3).join(' / '),
  )
  const globalCustom = await page({ project: '全齐', group: 'docs' })
  ok(
    globalCustom.includes('文档视图（2 篇 / 3 条）') && globalCustom.includes('P351 全局长文') &&
      globalCustom.includes('P351 自定义全局长文') && !globalCustom.includes('P351 混合项目长文'),
    'P351c project=全齐 group=docs 也认全部全局别名',
    globalCustom.split('\n').slice(0, 3).join(' / '),
  )
  const alpha = await page({ project: 'Alpha', group: 'docs' })
  ok(
    alpha.includes('文档视图（1 篇 / 1 条）') && alpha.includes('P351 混合项目长文') &&
      !alpha.includes('P351 全局长文') && !alpha.includes('P351 自定义全局长文'),
    'P351d project=Alpha group=docs 只认混合里的真实成员 Alpha（正对照）',
    alpha.split('\n').slice(0, 3).join(' / '),
  )
  eng.close()
  Meow.setPromptLang(oldLang)
  Meow.setActiveHomeDir(oldHome)
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P354] 文档视图短 id 要按全库算唯一，不只看本次展示的行 ──
{
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home = mkdtempSync(join(tmpdir(), 'probe-project-p354-'))
  const ws = mkdtempSync(join(tmpdir(), 'probe-project-p354-ws-'))
  process.env.DSH_HOME = home
  const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'tester', sessionId: 'p354' }
  const p354db = Meow.getDb(ws, '.dsh-meow')
  const kw = ['p354', '短id', '文档', '项目', '视图', '探针', '测试', '唯一前缀']
  for (const [id, at, text] of [
    ['0mp354aa-aaaaaaaaaaaaaaaaaaaaaaaaaa', 3000, 'P354 展示行一'],
    ['0mp354bb-bbbbbbbbbbbbbbbbbbbbbbbbbb', 2000, 'P354 展示行二'],
    ['0mp354aa-cccccccccccccccccccccccccc', 1000, 'P354 未展示行三'],
  ]) {
    p354db.insert({
      id, level: 'fact', content: `${text}：同一篇文档的短 id 碰撞用例。`, importance: 2,
      keywords: kw, project: 'p354proj', doc_id: 'p354-doc', doc_title: 'P354 短ID碰撞文档',
      created_at: at, updated_at: at,
    })
  }
  const docs = await eng.call('memory_project', { project: 'p354proj', group: 'docs' }, exec).then((r) => String(r?.text ?? ''))
  ok(
    docs.includes('[0mp354aa-a] fact P354 展示行一') && !docs.includes('[0mp354aa] fact P354 展示行一'),
    'P354a 未展示行的短 id 与展示行撞 8 位前缀时，文档视图要印全库唯一前缀',
    docs.split('\n').filter((line) => line.includes('0mp354aa')).join(' | '),
  )
  ok(
    docs.includes('[0mp354bb] fact P354 展示行二'),
    'P354b 没有前缀碰撞的展示行仍用 8 位短 id（正对照）',
    docs.split('\n').filter((line) => line.includes('0mp354bb')).join(' | '),
  )
  eng.close()
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P359] 项目索引样例 id 也要算全库唯一前缀 ──
{
  const ws359 = mkdtempSync(join(tmpdir(), 'probe-project-p359-'))
  mkdirSync(join(ws359, DIR), { recursive: true })
  const d359 = Meow.getDb(ws359, DIR)
  const put359 = (id, project, content) => d359
    .p('INSERT INTO fact (id, title, content, importance, keywords, status, hit_count, read_count, created_at, updated_at, project) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run(id, '', content, 2, '["p359"]', 'active', 0, 0, NOW, NOW, project)
  put359('0mp359aa-11111111111111111111111111', 'Alpha359', 'P359 甲项目正文。')
  put359('0mp359aa-22222222222222222222222222', 'dsh-alpha359', 'P359 乙项目正文。')
  const idx359 = Projects.projectIndex({ workspace: ws359, dir: DIR })
  const txt359 = Projects.projectIndexText(idx359, { anchor: '' })
  const lines359 = txt359.split('\n').filter((line) => line.includes('0mp359aa'))
  ok(
    txt359.includes('近义名') && txt359.includes('[0mp359aa-1]') && txt359.includes('[0mp359aa-2]') &&
      !/\[0mp359aa\]/.test(txt359),
    'P359a 近义项目名索引的样例 id 也要用全库唯一前缀，不能让人照抄 8 位撞车 id',
    lines359.join(' | '),
  )
  const alias359 = Projects.projectAliasNote('alpha359', idx359, { anchor: '' })
  ok(
    alias359.includes('[0mp359aa-1]') && !/\[0mp359aa\]/.test(alias359),
    'P359b 写入侧近名提示的样例 id 同样用唯一前缀',
    alias359.split('\n').slice(-2).join(' | '),
  )
  try { rmSync(ws359, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-16 P425] group:"done" 在运行时合法，schema 枚举不能漏掉它 ──
{
  const schema425 = P.createProject({ flow: flow(''), config: { projectMaxChars: P.PROJECT_MAX_CHARS }, meowDir: () => DIR })
  const enum425 = schema425.parameters?.properties?.group?.enum ?? []
  ok(
    enum425.includes('done'),
    'P425a memory_project 的 group schema 枚举要包含 done（已完结待办）',
    enum425.join(' / '),
  )
  const donePage = await tool('【探针项目】全景原文。', { projectMaxChars: P.PROJECT_MAX_CHARS }).execute(
    { project: PROJECT, group: 'done', profile: false, budget: 0 },
    exec,
  )
  ok(
    donePage.includes('§ 已完结待办 1 条') && donePage.includes('0mprojtod2') &&
      !donePage.includes('§ 决策') && !donePage.includes('§ 概览'),
    'P425b group:"done" 运行时本来就能只列已完结待办（正对照）',
    donePage.split('\n').filter((line) => line.includes('§') || line.includes('0mprojtod2')).join(' / '),
  )
}

// ── [local-patch 2026-12-17 P514] 项目别名表写失败不许留下 .tmp 残件 ──
{
  const ws514 = mkdtempSync(join(tmpdir(), 'probe-project-p514-'))
  const regPath = G.projectRegistryPath({ workspace: ws514, dir: DIR })
  const first = G.writeProjectRegistry({ workspace: ws514, dir: DIR }, { aliases: {} })
  const before514 = readFileSync(regPath, 'utf8')
  const origRename = fs.renameSync
  const origCopy = fs.copyFileSync
  let res514 = null
  try {
    fs.renameSync = () => { throw new Error('P514 rename blocked') }
    fs.copyFileSync = () => { throw new Error('P514 copy blocked') }
    syncBuiltinESMExports()
    res514 = G.writeProjectRegistry(
      { workspace: ws514, dir: DIR },
      { aliases: { 'p514-alias': { canonical: 'P514目标', source: 'manual', by: 'probe' } } },
    )
  } finally {
    fs.renameSync = origRename
    fs.copyFileSync = origCopy
    syncBuiltinESMExports()
  }
  const left514 = existsSync(join(ws514, DIR))
    ? fs.readdirSync(join(ws514, DIR)).filter((name) => name.endsWith('.tmp'))
    : []
  ok(
    first.ok && res514.ok === false && left514.length === 0 && readFileSync(regPath, 'utf8') === before514,
    'P514 项目别名表写入失败要清理自己的临时文件且原表不动',
    `res=${JSON.stringify(res514)} left=${JSON.stringify(left514)}`,
  )
  try { rmSync(ws514, { recursive: true, force: true }) } catch {}
}

// ── [local-patch 2026-12-20 P647] 别名表到上限不许悄悄丢新别名，还回执「已更新」──
{
  const ws647 = mkdtempSync(join(tmpdir(), 'probe-project-p647-'))
  mkdirSync(join(ws647, DIR), { recursive: true })
  const db647 = Meow.getDb(ws647, DIR)
  const now647 = Date.UTC(2026, 11, 20, 4)
  db647.p('INSERT INTO fact (id,title,content,importance,keywords,status,hit_count,read_count,created_at,updated_at,project) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
    .run('p647row-0001', '', '正文保持不变。', 2, '["P647"]', 'active', 0, 0, now647, now647, 'macro647')
  db647.__mutRev = (db647.__mutRev ?? 0) + 1
  const make647 = (count) => {
    const out = {}
    for (let i = 0; i < count; i += 1) {
      const id = String(i).padStart(3, '0')
      out[`seed-${id}`] = { canonical: `target-${id}`, from: `seed-${id}`, source: 'manual', by: 'fixture', updatedAt: now647 }
    }
    return out
  }
  const reg647 = G.projectRegistryPath({ workspace: ws647, dir: DIR })
  const first647 = G.writeProjectRegistry({ workspace: ws647, dir: DIR }, { aliases: make647(G.PROJECT_ALIAS_MAX) })
  const reread647 = G.readProjectRegistry({ workspace: ws647, dir: DIR })
  ok(first647.ok && Object.keys(reread647.aliases).length === G.PROJECT_ALIAS_MAX,
    'P647a 正对照：恰好 500 条别名可以完整落盘，仍保留旧上限', `ok=${first647.ok} count=${Object.keys(reread647.aliases).length}`)

  const before647 = readFileSync(reg647, 'utf8')
  const fullPlan647 = G.projectRepairPlan({ workspace: ws647, dir: DIR, aliases: [{ from: 'macro647', to: 'canonical647' }], self: 'fixture' })
  const fullResult647 = G.applyProjectRepair(fullPlan647)
  const rowFull647 = db647.p('SELECT project, content, updated_at FROM fact WHERE id = ?').get('p647row-0001')
  const rereadFull647 = G.readProjectRegistry({ workspace: ws647, dir: DIR })
  ok(fullResult647.applied === 0 && fullResult647.rows === 0 && fullResult647.registryWritten === false &&
    String(fullResult647.error).includes('500') && rowFull647.project === 'macro647' && rowFull647.content === '正文保持不变。' && rowFull647.updated_at === now647 &&
    readFileSync(reg647, 'utf8') === before647 && Object.keys(rereadFull647.aliases).length === G.PROJECT_ALIAS_MAX &&
    !Object.hasOwn(rereadFull647.aliases, G.projectVariantKey('macro647')),
  'P647b 满 500 条再新增别名：明确报上限，原表字节不变，记忆行与时间原样', JSON.stringify({ applied: fullResult647.applied, registryWritten: fullResult647.registryWritten, error: fullResult647.error, project: rowFull647.project }))
  db647.p('UPDATE fact SET project = ?, updated_at = ? WHERE id = ?').run('macro647', now647, 'p647row-0001')
  db647.__mutRev = (db647.__mutRev ?? 0) + 1
  const admin647 = A.createAdmin({
    flow: { call: async () => ({ text: '' }), applyLinks: async () => '' },
    bridge: {},
    config: {},
    meowDir: () => DIR,
  })
  const overflowReply647 = String(await admin647.execute({ action: 'projects', apply: true, aliases: [{ from: 'macro647', to: 'canonical647' }] }, { agent: { session: { header: { cwd: ws647 } } } }))
  const afterOverflowReply647 = db647.p('SELECT project FROM fact WHERE id = ?').get('p647row-0001')
  ok(overflowReply647.includes('500') && overflowReply647.includes('这次没改完') && !overflowReply647.includes('别名表已更新') && !overflowReply647.includes('项目名已归一') && !overflowReply647.includes('已改 1 条') && afterOverflowReply647.project === 'macro647', 'P647c 溢出失败的真实管理回执说明没改完，不算成功', overflowReply647.split('\n').filter((line) => line.includes('500') || line.includes('没改完')).join(' / '))

  db647.p('UPDATE fact SET project = ?, updated_at = ? WHERE id = ?').run('macro647', now647, 'p647row-0001')
  db647.__mutRev = (db647.__mutRev ?? 0) + 1
  const makeRoom647 = G.writeProjectRegistry({ workspace: ws647, dir: DIR }, { aliases: make647(G.PROJECT_ALIAS_MAX - 1) })
  const roomPlan647 = G.projectRepairPlan({ workspace: ws647, dir: DIR, aliases: [{ from: 'macro647', to: 'canonical647' }], self: 'fixture' })
  const roomResult647 = G.applyProjectRepair(roomPlan647)
  const rowRoom647 = db647.p('SELECT project, updated_at FROM fact WHERE id = ?').get('p647row-0001')
  const rereadRoom647 = G.readProjectRegistry({ workspace: ws647, dir: DIR })
  const nextWrite647 = G.canonicalizeProjectField('macro647', { workspace: ws647, dir: DIR }).value
  ok(makeRoom647.ok && roomResult647.applied === 1 && roomResult647.registryWritten === true && roomResult647.error === '' &&
    rowRoom647.project === 'canonical647' && rowRoom647.updated_at === now647 && Object.keys(rereadRoom647.aliases).length === G.PROJECT_ALIAS_MAX &&
    rereadRoom647.aliases[G.projectVariantKey('macro647')]?.canonical === 'canonical647' && nextWrite647 === 'canonical647',
  'P647d 正对照：499 条时新增第 500 条可同时落表和改行，下一次写入照常归一', JSON.stringify({ applied: roomResult647.applied, count: Object.keys(rereadRoom647.aliases).length, nextWrite: nextWrite647 }))

  const ws647d = mkdtempSync(join(tmpdir(), 'probe-project-p647-direct-'))
  const direct647 = G.writeProjectRegistry({ workspace: ws647d, dir: DIR }, { aliases: make647(G.PROJECT_ALIAS_MAX + 1) })
  ok(direct647.ok === false && String(direct647.error).includes('500') && !existsSync(G.projectRegistryPath({ workspace: ws647d, dir: DIR })),
    'P647e 直接写超过上限也整批拒绝，不截断成前 500 条还报成功', JSON.stringify(direct647))
  try { rmSync(ws647d, { recursive: true, force: true }) } catch {}
}

// ── P684：画像预算收口不得把完整 emoji 切成孤立代理 ──
{
  const unpaired684 = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const glyph684 = '😀'
  const longName684 = glyph684.repeat(87)
  const overview684 = {
    level: 'project',
    row: { id: '0mproj684ov1', content: '长项目名截断检查。', subcategory: 'overview', status: 'active', updated_at: NOW },
  }
  const profile684 = PP.buildProjectProfile({ project: longName684, groups: new Map([['overview', [overview684]]]), maxChars: 180 })
  const want684 = `【项目画像：${glyph684.repeat(86)}…`
  ok(
    profile684 === want684 && !unpaired684.test(profile684) && profile684.length <= 180,
    'P684a 画像构造器的兜底截断保留完整 emoji，不为凑上限切半个代理对',
    JSON.stringify({ length: profile684.length, tail: profile684.slice(-8), units: profile684.charCodeAt(profile684.length - 2).toString(16) }),
  )

  const toolName684 = glyph684.repeat(88)
  insert('project', { id: '0mproj684ov2', project: toolName684, subcategory: 'overview', content: '长项目名的真实工具出口。' })
  const tool684 = P.createProject({
    flow: flow(`【${toolName684}】长项目名原文。`),
    config: { projectMaxChars: P.PROJECT_MAX_CHARS },
    meowDir: () => DIR,
  })
  const reply684 = String(await tool684.execute({ project: toolName684, budget: 180 }, exec))
  ok(
    !unpaired684.test(reply684) && reply684.includes('明细被预算收掉') && reply684.includes('…\n（明细被预算收掉') && reply684.length <= 180,
    'P684b memory_project 拼预算说明前截画像时保留完整 emoji，说明仍在且回执不超预算',
    JSON.stringify({ length: reply684.length, aroundCut: reply684.slice(reply684.indexOf('…') - 4, reply684.indexOf('…') + 8), units: reply684.charCodeAt(reply684.indexOf('…') - 1).toString(16) }),
  )

  const ascii684 = PP.buildProjectProfile({ project: 'a'.repeat(87), groups: new Map([['overview', [overview684]]]), maxChars: 180 })
  const asciiWant684 = `【项目画像：${'a'.repeat(87)}】\n定位：长项目名截断检查。 [0mproj684ov1]\n已实现：还没记 structure / decisions 条目。\n版本线：还没记到版本号。…`
  ok(
    ascii684 === asciiWant684 && ascii684.length === 170 && ascii684.endsWith('…'),
    'P684c 正对照：ASCII 长项目名仍按原边界收口并加省略号，输出逐字不变',
    JSON.stringify({ length: ascii684.length, tail: ascii684.slice(-12) }),
  )
  const short684 = PP.buildProjectProfile({ project: '😀短项目', groups: new Map([['overview', [overview684]]]), maxChars: 180 })
  ok(
    short684.includes('【项目画像：😀短项目】') && short684.includes('长项目名截断检查。') && !short684.endsWith('…') && !unpaired684.test(short684),
    'P684d 正对照：预算内的正常 emoji 项目名和正文保持原样，不出现省略号',
    JSON.stringify({ length: short684.length, head: short684.slice(0, 18) }),
  )
}

// ── P709：画像里的日期是使用者的本地日历日，不是 UTC 的前一天 ──
{
  const localDay709 = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const offset709 = new Date(2027, 0, 5, 12, 0, 0).getTimezoneOffset()
  const boundary709 = new Date(2027, 0, 5, offset709 > 0 ? 23 : 0, 30, 0).getTime()
  const wantDay709 = localDay709(new Date(boundary709))
  const overview709 = { level: 'project', row: { id: '0mproj709ov1', content: '项目定位。', subcategory: 'overview', status: 'active', updated_at: boundary709 - 2 * 864e5 } }
  const ops709 = { level: 'project', row: { id: '0mproj709op1', content: '凌晨记下的近况。', subcategory: 'ops', status: 'active', updated_at: boundary709 } }
  const profile709 = PP.buildProjectProfile({ project: 'P709 日期', groups: new Map([['overview', [overview709]], ['ops', [ops709]]]), maxChars: 1200 })
  const recent709 = profile709.split('\n').find((one) => one.startsWith('最近：')) ?? ''
  const health709 = profile709.split('\n').find((one) => one.startsWith('体检：')) ?? ''
  ok(recent709.endsWith(`· ${wantDay709}`), 'P709a 项目画像「最近」采用本机日历日，不使用 UTC 截断后的日期', JSON.stringify({ timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, wantDay709, recent709 }))
  ok(health709.endsWith(`最近 ${wantDay709}`), 'P709b 项目画像体检的最近日期与本机日历日一致', JSON.stringify({ wantDay709, health709 }))
  const zero709 = PP.buildProjectProfile({ project: 'P709 零时间', groups: new Map([['overview', [{ ...overview709, row: { ...overview709.row, updated_at: 0 } }]]]), maxChars: 1200 })
  ok(zero709.includes('最近 —'), 'P709c 正对照：缺失时间仍显示破折号，不伪造日期', zero709.split('\n').find((one) => one.startsWith('体检：')) ?? '')
  const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const home709 = mkdtempSync(join(tmpdir(), 'probe-project-p709-'))
  const ws709 = mkdtempSync(join(tmpdir(), 'probe-project-p709-ws-'))
  process.env.DSH_HOME = home709
  const eng709 = await createMacroEngine({ homeDir: home709, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  try {
    await eng709.trust(ws709)
    Meow.getDb(ws709, '.dsh-meow').insert({
      id: '0mp709doc-aaaaaaaaaaaaaaaaaaaaaaaaa', level: 'fact', content: '文档视图的本地日期。', importance: 2,
      keywords: ['p709', '日期', '本地', '文档', '项目', '视图', '探针', '边界'], project: 'p709doc',
      doc_id: 'p709doc-doc', doc_title: 'P709 本地日期文档', created_at: boundary709, updated_at: boundary709,
    })
    const reply709 = await eng709.call('memory_project', { project: 'p709doc', group: 'docs' }, { cwd: ws709, agentId: 'tester', sessionId: 'p709' }).then((r) => String(r?.text ?? ''))
    const docLine709 = reply709.split('\n').find((one) => one.includes('P709 本地日期文档')) ?? ''
    ok(docLine709.includes(`· 最近 ${wantDay709}`), 'P709d memory_project 文档视图的「最近」跟随本机日历日', JSON.stringify({ wantDay709, docLine709, docCount: reply709.split('\n')[0] }))
  } finally {
    eng709.close()
    try { rmSync(home709, { recursive: true, force: true }) } catch {}
    try { rmSync(ws709, { recursive: true, force: true }) } catch {}
  }
}

console.log(failures === 0 ? 'ALL PASS' : `FAILURES: ${failures}`)
if (failures !== 0) process.exitCode = 1
