import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
const tmp = mkdtempSync(join(tmpdir(), 'p567-versions-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
const dataDir = join(tmp, 'data')
for (const dir of [ws, home, dataDir, join(tmp, 'dsh-home', 'storages')]) mkdirSync(dir, { recursive: true })
process.env.DSH_HOME = join(tmp, 'dsh-home')
process.env.MEOW_DENSE = '0'

let passed = 0
let failed = 0
function check(name, ok, detail = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || detail === '' ? '' : ` :: ${detail}`}`)
}

const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const eng = await createMacroEngine({ dataDir, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false }, withNebula: false })
const as = { cwd: ws, agentId: 'probe-p567' }
try {
  const fixtureDate = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10)
  const seeds = [
    ['project', { subcategory: 'ops', content: `dsh-macro-memory 正式发布 0.75.0。截至 ${fixtureDate}，正式发布 0.75.0：人工审核经验收件箱。发布证据与版本说明见里程碑。`, keywords: ['dsh-macro-memory', '发布', '发版', '版本', '里程碑', '0.75.0'], importance: 4, project: 'dsh-macro-memory' }],
    ['project', { subcategory: 'ops', content: '版本 0.74.1 发布，修复公告和 API 兼容，版本说明与发布记录。', keywords: ['发布', '版本', '发版', '里程碑', '0.74.1'], importance: 4, project: 'dsh-macro-memory' }],
    ['project', { subcategory: 'ops', content: '版本 0.74.0 发布，升级证据等级与检索版本。', keywords: ['发布', '版本', '发版', '版本线', '0.74.0'], importance: 4, project: 'dsh-macro-memory' }],
    ['fact', { content: '版本号 0.75.0 依赖 Node.js 24，测试环境使用 npm 包版本 0.75.0。', keywords: ['版本', '环境', '0.75.0'], importance: 3, project: 'fixture-other' }],
    ['lesson', { content: '升级到 0.75.0 前先备份，并在临时目录里运行 0.75.0 的回归验证。', keywords: ['升级', '备份', '0.75.0'], importance: 3, project: 'fixture-other' }],
    ['fact', { content: 'npm 包的版本字段是 0.75.0，安装器要求锁定版本。', keywords: ['版本', '0.75.0'], importance: 3, project: 'fixture-app' }],
    ['fact', { content: '报告环境里服务进程为 0.75.0，数据库结构保持兼容。', keywords: ['环境', '0.75.0'], importance: 2, project: 'fixture-app' }],
    ['lesson', { content: '备份前先确认目标目录和可恢复副本，再开始批量操作。', keywords: ['备份', '恢复', '目录'], importance: 3, project: 'fixture-other' }],
  ]
  const ids = []
  for (const [level, args] of seeds) {
    const result = await eng.call('memory_remember', { level, ...args }, as)
    const id = result.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
    if (!id) throw new Error(`seed failed: ${result.text.slice(0, 200)}`)
    ids.push(id)
  }
  const [latest, previous1, previous0, nodeFact, backupFact] = ids

  async function search(args) {
    const result = await eng.call('memory_search', { expand: false, k: 8, ...args }, as)
    const rows = result.text.split(/\r?\n/).filter((line) => /^\[\d+\] \[/.test(line)).map((line) => {
      const m = line.match(/^\[\d+\] \[([^\]]+)\] \[([^\]]+)\]/)
      return { raw: line, scope: m?.[1] ?? '', id: m?.[2] ?? '' }
    })
    return { text: result.text, rows }
  }
  const top = (r) => r.rows[0]?.id ?? ''
  const summary = (r) => r.rows.map((x) => x.id).join(',') || r.text.slice(0, 180)

  const a = await search({ query: '0.75.0', explain: true })
  check('P567a 裸版本号默认召回项目层发布记录', top(a) === latest && a.rows[0]?.scope.includes('project'), summary(a))
  const av = await search({ query: 'v0.75.0' })
  check('P567a v 前缀同样归一查找发布记录', top(av) === latest, summary(av))

  const b = await search({ query: '0.75.0 有什么变化' })
  check('P567b 版本号加变化问法把对应发布记录排第一', top(b) === latest, summary(b))
  const bn = await search({ query: '0.75.0 正式发布' })
  check('P567b 版本号加正式发布定位里程碑', top(bn) === latest, summary(bn))
  const bOld = await search({ query: '0.74.1 更新了什么？' })
  check('P567b 指定旧版本优先匹配该版本而非一律选最新', top(bOld) === previous1, summary(bOld))

  for (const [name, query] of [
    ['P567c1', '这一版和上一版比，修了什么？'],
    ['P567c2', '我们之前都发过什么版本？'],
    ['P567c3', 'dsh-macro-memory 最近发布了哪些版本？'],
    ['P567c4', '版本历史'],
    ['P567c5', '这个项目的版本线是怎样的'],
    ['P567c6', 'What versions were released recently?'],
  ]) {
    const r = await search({ query })
    if (process.env.P567_DEBUG) console.log(r.text)
    const firstThree = r.rows.slice(0, 3).map((x) => x.id)
    check(`${name} 口语版本史识别并优先列出发布记录（最新在前）`, firstThree.length === 3 && firstThree.every((id, i) => id === [latest, previous1, previous0][i]), summary(r))
  }

  const factOnly = await search({ query: '0.75.0', level: 'fact' })
  check('P567d 显式 level 保持调用者选择的层', factOnly.rows.length > 0 && factOnly.rows.every((row) => row.scope.includes(': fact')), summary(factOnly))
  const factQuestion = await search({ query: '0.75.0 依赖哪个 Node.js' })
  check('P567e 问运行依赖时不改写成版本史', top(factQuestion) === nodeFact, summary(factQuestion))
  const ordinary = await search({ query: '备份前先确认什么' })
  check('P567f 普通查询不切换到项目发布记录', ordinary.rows.length > 0 && ordinary.rows.every((row) => !row.scope.includes(': project')), summary(ordinary))
  const docsOnly = await search({ query: '版本历史', docScope: '不存在的文档' })
  check('P567g docScope 路径不套版本检索', docsOnly.rows.length === 0, summary(docsOnly))
  const versionPolicy = await import(pathToFileURL(join(root, 'lib', 'macro', 'version-recall.js')).href)
  const allowsExpand = versionPolicy.versionAllowsExpand
  check('P567h 版本检索默认不混入星图独有项，显式 expand 与非版本查询仍可扩散', typeof allowsExpand === 'function' && allowsExpand({ kind: 'history' }, {}) === false && allowsExpand({ kind: 'version' }, undefined) === false && allowsExpand({ kind: 'version' }, { expand: true }) === true && allowsExpand({ kind: 'history' }, { expand: true }) === true && allowsExpand(null, {}) === true)
  const searchSource = readFileSync(join(root, 'lib', 'macro', 'defs', 'search.js'), 'utf8')
  check('P567i 默认扩散开关实际使用版本检索的决策', /versionAllowsExpand\(versionPlan,\s*args\)/.test(searchSource))

  for (const [name, query] of [
    ['P569a1', '记忆插件现在最新正式版是哪个'],
    ['P569a2', '目前最新的正式发布是什么'],
    ['P569a3', '这套插件现在对外稳定版是哪个'],
    ['P569b1', 'What is the latest official release?'],
    ['P569b2', 'Which version is the current stable release?'],
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    const r = await search({ query })
    check(`${name} 自然问最新正式发布能识别意图并优先返回最新里程碑`, plan?.kind === 'current' && top(r) === latest, `${JSON.stringify(plan)} / ${summary(r)}`)
  }

  for (const query of ['当前版本依赖哪个 Node.js？', '当前版本的安装包放在哪里？', 'What Node.js version does the current release require?', '当前版本的兼容性如何？']) {
    const plan = versionPolicy.planVersionRecall(query)
    check(`P569c 技术属性问法保持普通检索：${query}`, plan === null, JSON.stringify(plan))
  }
  const currentExpandPlan = versionPolicy.planVersionRecall('现在最新正式版是哪个')
  check('P569d 当前状态检索默认不扩散，显式 expand 仍有效', currentExpandPlan?.kind === 'current' && !versionPolicy.versionAllowsExpand(currentExpandPlan, {}) && versionPolicy.versionAllowsExpand(currentExpandPlan, { expand: true }))
  const noBand = versionPolicy.versionSearchArgs({ query: '记忆插件现在最新正式版是哪个' })
  check('P569e 当前状态检索不丢发布记录，交由版本排序处理', noBand.band_keep === false && noBand.min_rel === 0 && String(noBand.level).includes('project'))

  for (const [name, query] of [
    ['P570a1', '历代版本更迭'],
    ['P570a2', '记忆插件一路升级都加了啥'],
    ['P570a3', '这插件从早期到现在的版本变化'],
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    const r = await search({ query })
    const firstThree = r.rows.slice(0, 3).map((x) => x.id)
    check(`${name} 真实口语问法走版本演进意图并列出里程碑`, plan?.kind === 'history' && firstThree.join(',') === [latest, previous1, previous0].join(','), `${JSON.stringify(plan)} / ${summary(r)}`)
  }

  for (const query of [
    '请梳理这个项目历代的更新脉络',
    '这个项目一路迭代至今，新增了哪些能力？',
    '从最初版本到现在，它主要改过什么？',
    '这个小工具每次发版都带来了哪些改进？',
    '软件这些年的升级主线是什么？',
    '帮我回顾一下它各个版本的演进。',
    '这个项目的各个版本都有哪些重要变化？',
    'How have these releases changed over the years?',
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    check(`P570b 未出现在盲测里的演进改写也按意图识别：${query}`, plan?.kind === 'history', JSON.stringify(plan))
  }

  for (const query of [
    '升级后一直报错，应该怎么回退？',
    '每次更新后配置都会丢失，是什么原因？',
    '这个模块每次升级都重载缓存，为什么？',
    '这个版本依赖哪个 Node.js？',
    '历代版本依赖哪个运行时？',
    '更新的文件有哪些？',
    '版本号有哪些数字？',
    '从早期到现在这个项目有哪些安全设计？',
    '这个函数从早期到现在的代码演进是怎样的？',
    '请解释语义化版本比较规则',
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    check(`P570c 升级故障、技术属性、泛变化不外推成发版史：${query}`, plan === null, JSON.stringify(plan))
  }

  for (let i = 1; i <= 8; i += 1) {
    await eng.call('memory_remember', {
      level: 'lesson',
      content: `第${i}条通用排查笔记：版本历史、发布记录、发版、里程碑、版本线、变更、更新和 release changelog 都要核对，但不能当作某个正式版本已经发布的证据。`,
      keywords: ['版本历史', '发布记录', '发版', '里程碑', '版本线', '变更', '更新'],
      importance: 4,
      project: 'fixture-noise',
    }, as)
  }
  for (const query of ['历代版本更迭', '软件这些年的升级主线是什么？']) {
    const r = await search({ query })
    const firstThree = r.rows.slice(0, 3).map((x) => x.id)
    check(`P570d 大库词面噪声不能顶掉真正的项目里程碑：${query}`, firstThree.join(',') === [latest, previous1, previous0].join(','), summary(r))
  }
  const { includeVersionRecords } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'search.js')).href)
  const { planVersionRecall } = await import(pathToFileURL(join(root, 'lib', 'macro', 'version-recall.js')).href)
  const sparse = {
    text: '普通词面命中',
    value: { note: '', hits: [{ id: 'noise-only', level: 'lesson', content: '通用排查笔记', keywords: ['版本历史'], project: 'fixture-noise', score: 50, updated_at: Date.now() }] },
  }
  const readingAs = { agent: { session: { header: { cwd: ws } } } }
  const merged = includeVersionRecords({ main: sparse, args: { query: '历代版本更迭', k: 3 }, plan: planVersionRecall('历代版本更迭'), exec: readingAs, meowDir: '.dsh-meow' })
  const mergedIds = (merged.value?.hits ?? []).slice(0, 3).map((hit) => hit.id)
  check('P570e 首轮只有高词面噪声时，仍从真实项目层补入最新发布记录', merged !== sparse && mergedIds.join(',') === [latest, previous1, previous0].join(','), mergedIds.join(',') || merged.text.slice(0, 120))
  const excluded = includeVersionRecords({ main: sparse, args: { query: '历代版本更迭', k: 3, level: 'fact' }, plan: planVersionRecall('历代版本更迭'), exec: readingAs, meowDir: '.dsh-meow' })
  check('P570e 显式只查 fact 层时不可擅自把项目发布记录塞回结果', excluded === sparse)
  const hiddenMain = includeVersionRecords({ main: sparse, args: { query: '历代版本更迭', k: 3 }, plan: planVersionRecall('历代版本更迭'), exec: { ...readingAs, visibility: { hidden: [latest] } }, meowDir: '.dsh-meow' })
  check('P570e 补充读取同样遵守调用者 hidden 隐藏规则', !(hiddenMain.value?.hits ?? []).some((hit) => hit.id === latest), JSON.stringify((hiddenMain.value?.hits ?? []).map((hit) => hit.id)))

  const otherResult = await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'other-app 正式发布 2.0.0：独立应用的正式版本记录。', keywords: ['other-app', '发布', '版本', '2.0.0', '里程碑'], importance: 4, project: 'other-app' }, as)
  const otherRelease = otherResult.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!otherRelease) throw new Error(`other release seed failed: ${otherResult.text.slice(0, 200)}`)
  await new Promise((resolve) => setTimeout(resolve, 15))
  const quietResult = await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'v0.12.0：核销队列切成异步双写，历史记录另行归档。', keywords: ['核销', '异步'], importance: 4, project: 'quiet-app' }, as)
  const quietRelease = quietResult.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!quietRelease) throw new Error(`quiet release seed failed: ${quietResult.text.slice(0, 200)}`)

  const namedDsh = await search({ query: 'dsh-macro-memory 的版本历史', k: 5 })
  const namedDshIds = namedDsh.rows.map((x) => x.id)
  check('P571a 指定项目的版本历史只按该项目的版本排序，不被别的项目更高版本号顶掉', namedDshIds.slice(0, 3).join(',') === [latest, previous1, previous0].join(',') && !namedDshIds.includes(otherRelease), summary(namedDsh))
  const namedOther = await search({ query: 'other-app 的版本历史', k: 5 })
  const namedOtherIds = namedOther.rows.map((x) => x.id)
  check('P571b 指定另一个项目时，只列该项目的发布记录', namedOtherIds[0] === otherRelease && !namedOtherIds.includes(latest) && !namedOtherIds.includes(previous1), summary(namedOther))
  const namedCurrent = await search({ query: 'dsh-macro-memory 现在最新正式版是哪个', k: 5 })
  const namedCurrentIds = namedCurrent.rows.map((x) => x.id)
  check('P571c 指定项目问当前正式版，返回该项目的最高版本而不是别的项目', top(namedCurrent) === latest && !namedCurrentIds.includes(otherRelease), summary(namedCurrent))
  const explicitDsh = await search({ query: '版本历史', project: 'dsh-macro-memory', k: 5 })
  const explicitDshIds = explicitDsh.rows.map((x) => x.id)
  check('P571d 显式 project 过滤后仍只返回该项目的发布记录', explicitDshIds.slice(0, 3).join(',') === [latest, previous1, previous0].join(',') && !explicitDshIds.includes(otherRelease), summary(explicitDsh))
  const quietReal = await search({ query: '版本历史', project: 'quiet-app', k: 3 })
  check('P571e 显式 project 的词面不匹配时，仍从项目层补入该项目的真实发布记录', top(quietReal) === quietRelease, summary(quietReal))
  const explicitOther = includeVersionRecords({ main: sparse, args: { query: '历代版本更迭', k: 2, project: 'other-app' }, plan: planVersionRecall('历代版本更迭'), exec: readingAs, meowDir: '.dsh-meow', query: '历代版本更迭' })
  const explicitOtherIds = (explicitOther.value?.hits ?? []).map((hit) => hit.id)
  check('P571f 补充读取按显式 project 过滤而不是整个关掉', explicitOtherIds.join(',') === otherRelease, JSON.stringify(explicitOtherIds))
  const explicitWins = await search({ query: 'other-app 的版本历史', project: 'dsh-macro-memory', k: 5 })
  const explicitWinsIds = explicitWins.rows.map((x) => x.id)
  check('P571g 问句提到别的项目但显式 project 给了本项目时，以显式 project 为准', top(explicitWins) === latest && !explicitWinsIds.includes(otherRelease), summary(explicitWins))

  await new Promise((resolve) => setTimeout(resolve, 15))
  const tinyResult = await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'tiny-app 正式发布 0.0.1：刚上线的首个正式版本。', keywords: ['tiny-app', '发布', '版本', '0.0.1', '里程碑'], importance: 4, project: 'tiny-app' }, as)
  const tinyRelease = tinyResult.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!tinyRelease) throw new Error(`tiny release seed failed: ${tinyResult.text.slice(0, 200)}`)
  const crossCurrent = await search({ query: '现在最新正式版是哪个', k: 5 })
  check('P572a 无项目限定的最新正式版跨项目按最近发布记录排，不拿 2.0.0 和 0.75.0 直接比大小', top(crossCurrent) === tinyRelease, summary(crossCurrent))
  const crossHistory = await search({ query: '版本历史', k: 8 })
  const crossIds = crossHistory.rows.map((x) => x.id)
  const at = (id) => crossIds.indexOf(id)
  check('P572b 无项目限定的版本历史跨项目按记录更新时间排，较新的 0.12.0 / 0.0.1 不被旧 2.0.0 压住', at(tinyRelease) === 0 && at(quietRelease) > at(tinyRelease) && at(quietRelease) < at(otherRelease) && at(otherRelease) < at(latest), summary(crossHistory))

  const registryModule = await import(pathToFileURL(join(root, 'lib', 'macro', 'project-registry.js')).href)
  const aliasRegistry = { aliases: {
    [registryModule.projectVariantKey('pantry')]: { canonical: 'other-app', source: 'manual', updatedAt: Date.now() },
    [registryModule.projectVariantKey('legacy-tool')]: { canonical: 'other-app', source: 'manual', updatedAt: Date.now(), from: 'legacy-tool' },
  } }
  const savedRegistry = registryModule.writeProjectRegistry({ workspace: ws, dir: '.dsh-meow' }, aliasRegistry)
  if (!savedRegistry.ok) throw new Error(`alias registry seed failed: ${savedRegistry.error}`)
  const explicitAlias = await search({ query: '版本历史', project: 'pantry', k: 5 })
  const explicitAliasIds = explicitAlias.rows.map((x) => x.id)
  check('P573a 显式 project 使用已登记的旧别名时只返回该别名指向项目的版本', top(explicitAlias) === otherRelease && !explicitAliasIds.includes(latest) && !explicitAliasIds.includes(tinyRelease), summary(explicitAlias))
  const namedAlias = await search({ query: 'pantry 的版本历史', k: 5 })
  const namedAliasIds = namedAlias.rows.map((x) => x.id)
  check('P573b 问句点名已登记别名时只返回它指向项目的版本', namedAliasIds.join(',') === otherRelease, summary(namedAlias))
  const persistedAlias = registryModule.readProjectRegistry({ workspace: ws, dir: '.dsh-meow' })?.aliases?.[registryModule.projectVariantKey('legacy-tool')]
  check('P573c 别名表保留用户登记的原始写法，不只留下归一键', persistedAlias?.from === 'legacy-tool', JSON.stringify(persistedAlias))
  const hyphenAlias = await search({ query: 'legacy-tool 的版本历史', k: 5 })
  check('P573d 带分隔符的旧别名在自然问句里仍能定位到同一项目', hyphenAlias.rows.map((x) => x.id).join(',') === otherRelease, summary(hyphenAlias))

  const compared = await search({ query: 'other-app 和 tiny-app 的版本历史', k: 5 })
  const comparedIds = compared.rows.map((x) => x.id)
  check('P574a 同时点名两个项目时都列出，并按各自记录时间排新近而非拿 2.0.0 压 0.0.1', comparedIds.join(',') === [tinyRelease, otherRelease].join(','), summary(compared))
  const explicitMulti = await search({ query: '版本历史', project: 'other-app, tiny-app', k: 5 })
  const explicitMultiIds = explicitMulti.rows.map((x) => x.id)
  check('P574b 显式多项目过滤列出两个项目的版本，并按时间排新近', explicitMultiIds.join(',') === [tinyRelease, otherRelease].join(','), summary(explicitMulti))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const globalResult = await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: '全局平台正式发布 9.0.0：公共依赖升级。', keywords: ['全局', '发布', '版本', '9.0.0', '里程碑'], importance: 4, project: '全局' }, as)
  const globalRelease = globalResult.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!globalRelease) throw new Error(`global release seed failed: ${globalResult.text.slice(0, 200)}`)
  const mixedResult = await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'dsh-macro-memory,全局 版本 0.73.9：多项目发布记录。', keywords: ['dsh-macro-memory', '发布', '版本', '0.73.9'], importance: 4, project: 'dsh-macro-memory,全局' }, as)
  const mixedRelease = mixedResult.text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!mixedRelease) throw new Error(`mixed release seed failed: ${mixedResult.text.slice(0, 200)}`)

  const namedGlobal = await search({ query: 'dsh-macro-memory 的版本历史', k: 8 })
  const namedGlobalIds = namedGlobal.rows.map((x) => x.id)
  check('P576a 点名项目查版本史时，更晚发布的全局项目记录不混入也不压住本项目版本', namedGlobalIds.slice(0, 3).join(',') === [latest, previous1, previous0].join(',') && !namedGlobalIds.includes(globalRelease) && namedGlobalIds.includes(mixedRelease), summary(namedGlobal))
  const namedGlobalCurrent = await search({ query: 'dsh-macro-memory 现在最新正式版是哪个', k: 5 })
  check('P576b 点名项目问当前正式版时，全局公告的更高版本号不顶掉本项目最高版本', top(namedGlobalCurrent) === latest && !namedGlobalCurrent.rows.some((x) => x.id === globalRelease), summary(namedGlobalCurrent))
  const explicitGlobal = await search({ query: '版本历史', project: 'dsh-macro-memory', k: 8 })
  const explicitGlobalIds = explicitGlobal.rows.map((x) => x.id)
  check('P576c 显式 project 过滤同样排除全局项目记录，并保留共享真实项目的多项目发布记录', explicitGlobalIds.slice(0, 3).join(',') === [latest, previous1, previous0].join(',') && !explicitGlobalIds.includes(globalRelease) && explicitGlobalIds.includes(mixedRelease), summary(explicitGlobal))
  const globalOnly = await search({ query: '版本历史', project: 'global', k: 8 })
  const globalOnlyIds = globalOnly.rows.map((x) => x.id)
  check('P576d 显式查询 global 时只列全局口径的发布记录，不混入具体项目，且中文全局标记与之同口径', top(globalOnly) === globalRelease && !globalOnlyIds.includes(latest) && !globalOnlyIds.includes(mixedRelease), summary(globalOnly))

  const depRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'dep-app 正式发布 1.4.0：稳定版交付。', keywords: ['dep-app', '发布', '版本', '1.4.0', '里程碑'], importance: 4, project: 'dep-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const depNote = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: '升级 Node.js 依赖：Node.js 版本 22.11.0 通过兼容性验证，未发布插件新版本。', keywords: ['Node.js', '依赖', '22.11.0', '兼容性'], importance: 3, project: 'dep-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!depRelease || !depNote) throw new Error('dependency fixture seed failed')
  const depCurrent = await search({ query: 'dep-app 现在最新正式版是哪个', k: 8 })
  check('P577a 项目 ops 里的 Node.js 版本号不是插件发布记录，更晚的依赖核验不能顶掉真实最新版', top(depCurrent) === depRelease && !depCurrent.rows.some((x) => x.id === depNote), summary(depCurrent))
  const depHistory = await search({ query: 'dep-app 的版本历史', k: 8 })
  check('P577b 点名项目查版本史，不把依赖核验列成该项目的发布版本', !depHistory.rows.some((x) => x.id === depNote), summary(depHistory))
  const PP = await import(pathToFileURL(join(root, 'lib', 'macro', 'projectprofile.js')).href)
  const depTitleVersions = PP.releaseVersions({ title: '升级 Node.js 依赖到 22.11.0 的兼容性验证', content: '验证环境与依赖升级，未发布插件新版本。' })
  const depBodyVersions = PP.releaseVersions({ title: '', content: '升级 Node.js 依赖：Node.js 版本 22.11.0 通过兼容性验证。' })
  const noteInRelease = PP.releaseVersions({ title: '0.76.0 发布记录', content: '0.76.0 正式发布：兼容 Node.js 版本 22.11.0，并修复旧版工具。' })
  check('P577c 标题与正文里的外部产品版本不算项目发布，真实发布记录里顺带提到的依赖版本也不混入', depTitleVersions.length === 0 && depBodyVersions.length === 0 && noteInRelease.join(',') === '0.76.0', JSON.stringify({ depTitleVersions, depBodyVersions, noteInRelease }))

  const planNote = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: '计划发布 2.0.0：草稿仍在评审，尚未发布。', keywords: ['dep-app', '发布', '版本', '2.0.0', '计划'], importance: 4, project: 'dep-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!planNote) throw new Error('planned release fixture seed failed')
  const plannedCurrent = await search({ query: 'dep-app 现在最新正式版是哪个', k: 8 })
  check('P582a 更晚的发布计划不能顶掉该项目已经落地的正式版', top(plannedCurrent) === depRelease, summary(plannedCurrent))
  const plannedHistory = await search({ query: 'dep-app 的版本历史', k: 8 })
  check('P582b 发布计划不是发布记录，版本史先列已落地版本', top(plannedHistory) === depRelease && plannedHistory.rows[0]?.id !== planNote, summary(plannedHistory))
  const unshipped = [
    { title: '0.77.0 尚未发布（候选草稿）', content: '仍在验收。' },
    { title: '', content: '计划发布 0.77.0，目前仍在验收。' },
    { title: '', content: '将于下个迭代发布 0.77.0，还未进入发版流程。' },
    { title: '0.77.0 发布计划', content: '待评审。' },
    { title: '', content: '正式发布 0.77.0 的草案还在评审，等待确认。' },
    { title: 'v0.77.0 正在开发，尚未发布。', content: '' },
    { title: '', content: '计划发布 v0.78.0，等待评审。' },
  ].map((row) => PP.releaseVersions(row))
  check('P582c 草稿、候选和计划中的版本不算已发布版本', unshipped.every((versions) => versions.length === 0), JSON.stringify(unshipped))
  const incidental = [
    { title: '0.76.0 发布记录', content: '0.76.0 正式发布：Node.js 运行时升级到 22.11.0，并修复旧版工具。' },
    { title: '', content: '本版本 0.76.0 正式发布，同时将 Electron 运行时升级到 38.1.0。' },
    { title: '', content: '0.76.0 正式发布，修复版本 0.75.0 的兼容问题。' },
    { title: '', content: '0.76.0 正式发布，之前版本 0.75.0 有缺陷。' },
  ].map((row) => PP.releaseVersions(row))
  check('P582d 发布记录的依赖升级、受影响旧版本只是旁述，不占用该记录的发布版本', incidental.every((versions) => versions.join(',') === '0.76.0'), JSON.stringify(incidental))
  const mixedProfile = PP.buildProjectProfile({
    project: 'mixed-release',
    groups: new Map([['ops', [{ level: 'project', short: 'mixed01', row: { id: 'mixed01', title: '0.76.0 发布记录', content: '0.76.0 正式发布：Node.js 运行时升级到 22.11.0，并修复旧版工具。', subcategory: 'ops', status: 'active', updated_at: Date.now() } }]]]),
    maxChars: 1200,
  })
  check('P582e 项目画像的版本线只出现该项目本次发布的 0.76.0，不把依赖或旧缺陷版本列为里程碑', mixedProfile.includes('- 0.76.0 ·') && !mixedProfile.includes('- 22.11.0 ·') && !mixedProfile.includes('- 0.75.0 ·'), mixedProfile.split('\n').filter((line) => line.startsWith('- ') || line.includes('版本线')).join(' | ').slice(0, 280))
  const shipped = [
    { title: '', content: '已经发布了 v0.76.0，修复旧版工具。' },
    { title: '', content: 'v0.76.0 已正式上线，并提供版本说明。' },
    { title: '', content: '0.76.0 里程碑：交付新版本。' },
    { title: '', content: '项目里程碑升级到 v0.76.0。' },
    { title: '', content: '版本 0.76.0：发布记录与升级说明。' },
    { title: '', content: '截至 2026-12-12 的记录，1.6.13 已发布到 GitHub Release；后续状态要重新核实。' },
  ].map((row) => PP.releaseVersions(row))
  const shippedExpected = ['0.76.0', '0.76.0', '0.76.0', '0.76.0', '0.76.0', '1.6.13']
  check('P582f 明确说明已经发布、已上线、里程碑升级或发布记录的版本仍被识别，收紧规则不靠一律丢句', shipped.length === shippedExpected.length && shipped.every((versions, i) => versions.join(',') === shippedExpected[i]), JSON.stringify(shipped))

  const alphaOverview = (await eng.call('memory_remember', { level: 'project', subcategory: 'overview', content: 'alpha-fixture 里程碑：正式发布 9.9.0，提供稳定版核心能力，版本历史从这里开始。', keywords: ['alpha-fixture', '正式发布', '版本历史', '历代版本', '里程碑', '版本线'], importance: 4, project: 'alpha-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 30))
  const betaMixed = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'beta-fixture 正式发布 0.12.0，版本历史新增检索，历代版本更迭由此记录，最新版本。', keywords: ['beta-fixture', '正式发布', '版本历史', '历代版本', '里程碑', '版本线'], importance: 4, project: 'beta-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!alphaOverview || !betaMixed) throw new Error('mixed seed fixture failed')
  const mixedSeed = await search({ query: '版本历史', project: 'alpha-fixture, beta-fixture', k: 5 })
  const mixedSeedIds = mixedSeed.rows.map((x) => x.id)
  check('P578a 两个项目范围内，主检索带回的旧高版本概览与本次补入的新低版本发布记录按时间排，不让 9.9.0 压住更新发布的 0.12.0', mixedSeedIds.indexOf(betaMixed) >= 0 && mixedSeedIds.indexOf(betaMixed) < mixedSeedIds.indexOf(alphaOverview), summary(mixedSeed))
  const deltaOverview = (await eng.call('memory_remember', { level: 'project', subcategory: 'overview', content: 'delta-fixture 里程碑：正式发布 0.5.0，交付稳定版核心能力。', keywords: ['delta-fixture', '正式发布', '版本历史', '里程碑'], importance: 4, project: 'delta-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!deltaOverview) throw new Error('overview-only fixture failed')
  const seedOnly = await search({ query: '版本历史', project: 'alpha-fixture, delta-fixture', k: 5 })
  const seedOnlyIds = seedOnly.rows.map((x) => x.id)
  check('P578b 主检索已有两个项目的发布概览、且没有可补的 ops 记录时，也按记录时间排新近而不是按跨项目版本号', seedOnlyIds.join(',') === [deltaOverview, alphaOverview].join(','), summary(seedOnly))

  for (const [name, query, expected] of [
    ['P579a', '0.75.0 修了什么', latest],
    ['P579b', '0.74.1 改了啥', previous1],
    ['P579c', '0.74.0 改了哪些', previous0],
    ['P579d', '0.75.0 有哪些改进', latest],
    ['P579e', '0.74.1 改进了什么', previous1],
    ['P579f', '0.74.0 优化了哪些', previous0],
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    const r = await search({ query, k: 5 })
    check(`${name} 点名版本的口语改动问法仍优先返回对应正式发布记录：${query}`, plan?.kind === 'release' && plan.versions.length === 1 && top(r) === expected && r.rows[0]?.scope.includes('project'), `${JSON.stringify(plan)} / ${summary(r)}`)
  }
  for (const [name, query, expected] of [
    ['P579g', 'What did 0.75.0 fix?', latest],
    ['P579h', 'What was fixed in 0.74.1?', previous1],
    ['P579i', 'What did 0.74.0 improve?', previous0],
    ['P579j', 'Which bugs were fixed in 0.75.0?', latest],
  ]) {
    const plan = versionPolicy.planVersionRecall(query)
    const r = await search({ query, k: 5 })
    check(`${name} 英文点名版本的口语修复/改进问法仍优先返回对应发布记录：${query}`, plan?.kind === 'release' && plan.versions.length === 1 && top(r) === expected && r.rows[0]?.scope.includes('project'), `${JSON.stringify(plan)} / ${summary(r)}`)
  }
  check('P579k 问某版本升级了哪些依赖仍是技术属性问法，不套发布记录改写', versionPolicy.planVersionRecall('Which dependencies did 0.75.0 upgrade?') === null)

  const negated = [
    '未发布 0.77.0：仍在评审。',
    '未正式发布 v0.77.0。',
    '从未发布 0.77.0。',
    '未曾发布过 v0.77.0。',
    '禁止发布 0.77.0。',
    '暂缓发布 0.77.0。',
    '计划在本周里程碑升级到 0.77.0。',
  ].map((content) => PP.releaseVersions({ title: '', content }))
  check('P583a 未、从未、禁止、暂缓以及计划中的里程碑都不是已交付版本', negated.every((versions) => versions.length === 0), JSON.stringify(negated))

  const unaffected = [
    { text: '本周未安排额外会议，随后正式发布 0.76.0。', expected: '0.76.0' },
    { text: '团队未受影响，今天正式发布 0.76.0。', expected: '0.76.0' },
    { text: '旧计划未完成，后来发布了 0.76.0 稳定版。', expected: '0.76.0' },
  ].map(({ text, expected }) => ({ expected, got: PP.releaseVersions({ title: '', content: text }) }))
  check('P583b 前一个分句的未安排、未受影响、旧计划不妨碍后面明确发生的发布', unaffected.every(({ got, expected }) => got.join(',') === expected), JSON.stringify(unaffected))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const negBase = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'neg-app 正式发布 1.0.0：稳定版交付。', keywords: ['neg-app', '正式发布', '最新正式版', '版本历史'], importance: 4, project: 'neg-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const negDraft = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'neg-app 未正式发布 2.1.0：仍在评审。', keywords: ['neg-app', '正式发布', '最新正式版', '版本历史'], importance: 4, project: 'neg-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!negBase || !negDraft) throw new Error('negated release fixture failed')
  const negCurrent = await search({ query: 'neg-app 现在最新正式版是哪个', k: 5 })
  const negHistory = await search({ query: 'neg-app 的版本历史', k: 6 })
  check('P583c 真实检索中更晚的未发布草稿不能顶掉该项目的已交付正式版', top(negCurrent) === negBase && negCurrent.rows[0]?.id !== negDraft, summary(negCurrent))
  check('P583d 真实版本史先列已交付版，未发布的草稿不作为该项目发布记录', top(negHistory) === negBase && negHistory.rows[0]?.id !== negDraft, summary(negHistory))

  const foreignAudit = PP.releaseVersions({ project: 'dsh-macro-memory', title: '项目复盘', content: '审计补记：新增 dsh-live2d 的1.6.13已发布到 GitHub Release正例，原 dsh-macro-memory 0.76.0 两条保留。' })
  check('P584a 本项目的复盘提到另一个项目已发布，不把外部版本记到本项目', foreignAudit.length === 0, JSON.stringify(foreignAudit))
  const ownExplicit = PP.releaseVersions({ project: 'dsh-macro-memory', title: '', content: 'dsh-macro-memory 正式发布 0.76.0。' })
  check('P584b 发布陈述的主语就是记录所属项目时照常识别', ownExplicit.join(',') === '0.76.0', JSON.stringify(ownExplicit))
  const mixedOwnership = PP.releaseVersions({ project: 'dsh-macro-memory', title: '', content: '外部例证：dsh-live2d 的1.6.13已发布到 GitHub Release。本插件真实交付以 dsh-macro-memory 正式发布 0.76.0 为准。' })
  check('P584c 同一记录并列外项目例证和本项目发布，只收本项目的版本', mixedOwnership.join(',') === '0.76.0', JSON.stringify(mixedOwnership))
  const namedSubjects = [
    { project: 'notes-app', title: '', content: 'other-app 正式发布 2.4.0。' },
    { project: 'notes-app', title: '', content: 'other_app 的 v2.4.0 已发布。' },
    { project: 'notes-app', title: '', content: 'pantry 正式发布 2.4.0。' },
  ]
  const subjectVersions = namedSubjects.map((row) => PP.releaseVersions(row, { knownProjects: ['notes-app', 'other-app', 'other_app', 'pantry'] }))
  check('P584d 正式发布、已发布和已知的普通项目名都按明示主语判定，不能都归给当前记录', subjectVersions.every((versions) => versions.length === 0), JSON.stringify(subjectVersions))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const foreignShipped = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'foreign-app 正式发布 1.6.13：稳定版交付。', keywords: ['foreign-app', '正式发布', '最新正式版', '版本历史'], importance: 4, project: 'foreign-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const auditNote = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '项目复盘：新增 dsh-live2d 的1.6.13已发布到 GitHub Release正例，原 dsh-macro-memory 0.76.0 两条保留。', keywords: ['dsh-macro-memory', '版本历史', '正式发布', '最新正式版', '里程碑', 'release'], importance: 4, project: 'dsh-macro-memory' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!foreignShipped || !auditNote) throw new Error('foreign release fixture failed')
  const foreignCurrent = await search({ query: 'dsh-macro-memory 现在最新正式版是哪个', k: 5 })
  const foreignHistory = await search({ query: 'dsh-macro-memory 的版本历史', k: 12 })
  check('P584e 真实检索中复盘引用别家版本，不能成为本项目当前正式版', foreignShipped && top(foreignCurrent) === latest && foreignCurrent.rows[0]?.id !== auditNote, summary(foreignCurrent))
  check('P584f 真实版本史中复盘引用不参与发布排序；已知的已交付版本仍排在前', top(foreignHistory) === latest && !foreignHistory.rows.slice(0, 4).some((row) => row.id === auditNote || row.id === foreignShipped), summary(foreignHistory))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const ledgerRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'ledger 正式发布 0.3.0：对账导出已交付。', keywords: ['ledger', '正式发布', '最新正式版', '版本历史'], importance: 4, project: 'ledger' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  const orchardRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'orchard 正式发布 1.8.0：新包装线已交付。', keywords: ['orchard', '正式发布', '里程碑'], importance: 4, project: 'orchard' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const ledgerAudit = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '对照复盘：orchard 正式发布 1.8.0，记录交付节奏。', keywords: ['ledger', '正式发布', '版本历史', '里程碑', 'release'], importance: 4, project: 'ledger' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!ledgerRelease || !orchardRelease || !ledgerAudit) throw new Error('plain project name fixture failed')
  const plainNameHistory = await search({ query: 'ledger 当前最新正式版是哪个', k: 8 })
  check('P584g 真实检索认识库中无分隔符的项目名，更晚的对照复盘不把别家版本塞给本项目', top(plainNameHistory) === ledgerRelease && plainNameHistory.rows[0]?.id !== ledgerAudit && plainNameHistory.rows[0]?.id !== orchardRelease, summary(plainNameHistory))
  const inheritedForeign = PP.releaseVersions({ project: 'dsh-macro-memory', title: '', content: '本项目已发布 0.76.0。dsh-live2d 正式发布 1.6.13，随后版本：1.7.0。' })
  check('P584h 别家发布的续列版本不能借本项目前一句的真实发布混进版本线', inheritedForeign.join(',') === '0.76.0', JSON.stringify(inheritedForeign))

  const actorOptions = { knownProjects: ['dsh-macro-memory', 'dsh-live2d', 'ledger', 'orchard'] }
  const actorRow = (content) => ({ project: 'dsh-macro-memory', title: '项目复盘', content })
  const actorCases = [
    '交付复盘：dsh-live2d 昨天在 GitHub 正式发布 1.6.13。',
    'dsh-live2d 于12月18日正式发布了 1.6.13。',
    'ledger 上周正式发布 2.4.0。',
    'dsh-live2d 先完成回归测试，随后正式发布 1.6.13。',
  ].map((content) => PP.releaseVersions(actorRow(content), actorOptions))
  check('P585a 外部主语与发布动词之间有时间、地点或方式修饰语时仍不归给本项目', actorCases.every((versions) => versions.length === 0), JSON.stringify(actorCases))
  const inheritedOwn = PP.releaseVersions(actorRow('本项目已完成回归测试，随后正式发布 0.76.1。'), actorOptions)
  check('P585b 本项目主语跨逗号继承，后续真实发布仍识别', inheritedOwn.join(',') === '0.76.1', JSON.stringify(inheritedOwn))
  const overriddenOwn = PP.releaseVersions(actorRow('dsh-live2d 先完成回归测试，随后 dsh-macro-memory 正式发布 0.76.1。'), actorOptions)
  check('P585c 前句主语是别家、发布分句明确换成本项目时只认后者', overriddenOwn.join(',') === '0.76.1', JSON.stringify(overriddenOwn))
  const objectNotSubject = PP.releaseVersions(actorRow('本项目修复了 dsh-live2d 的兼容性问题，随后正式发布 0.76.1。'), actorOptions)
  check('P585d 前句把别家项目作为宾语或议题，不阻断本项目随后真实发布', objectNotSubject.join(',') === '0.76.1', JSON.stringify(objectNotSubject))
  const ownAlias = PP.releaseVersions({ project: 'other-app', title: '', content: 'pantry 上周正式发布 2.4.0。' }, { ownerAliases: ['pantry'], knownProjects: ['other-app', 'pantry'] })
  check('P585e 发布句主语是本项目的已登记别名时照常归给同一项目', ownAlias.join(',') === '2.4.0', JSON.stringify(ownAlias))
  const actorAliasRegistry = { aliases: { pantry: { canonical: 'other-app', from: 'pantry' } } }
  const resolvedOwnAlias = versionPolicy.versionEvidence({ project: 'other-app', title: '', content: 'pantry 上周正式发布 2.4.0。' }, { registry: actorAliasRegistry, knownProjects: ['pantry', 'other-app', 'notes-app'] })
  const resolvedForeignAlias = versionPolicy.versionEvidence({ project: 'notes-app', title: '', content: 'pantry 上周正式发布 2.4.0。' }, { registry: actorAliasRegistry, knownProjects: ['pantry', 'other-app', 'notes-app'] })
  check('P585f versionEvidence 把同身份别名视为本项目、别家项目使用同名别名仍排除', resolvedOwnAlias.join(',') === '2.4.0' && resolvedForeignAlias.length === 0, JSON.stringify({ resolvedOwnAlias, resolvedForeignAlias }))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const studioRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'studio-app 正式发布 0.4.0：基础版交付。', keywords: ['studio-app', '正式发布', '最新正式版', '版本历史', '里程碑', 'release'], importance: 4, project: 'studio-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const studioAudit = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '项目复盘：dsh-live2d 昨天在 GitHub 正式发布 1.6.13。', keywords: ['studio-app', '正式发布', '最新正式版', '版本历史', '里程碑', 'release'], importance: 4, project: 'studio-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!studioRelease || !studioAudit) throw new Error('studio audit fixture failed')
  await new Promise((resolve) => setTimeout(resolve, 20))
  const studioCurrent = await search({ query: 'studio-app 当前最新正式版是哪个', k: 6 })
  const studioHistory = await search({ query: 'studio-app 的版本历史', k: 10 })
  check('P585g 真实检索中带修饰语的外部发布复盘不能成为本项目的当前正式版', top(studioCurrent) === studioRelease && studioCurrent.rows[0]?.id !== studioAudit, JSON.stringify({ studioRelease, studioAudit, rows: studioCurrent.rows }))
  check('P585h 真实版本史中该复盘不参与项目发布排序，本项目的已交付版本仍排在前', top(studioHistory) === studioRelease && studioHistory.rows[0]?.id !== studioAudit, JSON.stringify({ studioRelease, studioAudit, rows: studioHistory.rows }))

  await new Promise((resolve) => setTimeout(resolve, 20))
  const aliasAppRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'global-app 正式发布 3.2.0：交付新版。', keywords: ['alias-notes', 'global-app', '正式发布', '版本历史'], importance: 4, project: 'global-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  const aliasNotesAudit = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '项目复盘：global-app 上周正式发布 3.2.0。', keywords: ['alias-notes', '正式发布', '版本历史'], importance: 4, project: 'alias-notes' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!aliasAppRelease || !aliasNotesAudit) throw new Error('plain-name attribution fixture failed')
  const plainActorHistory = await search({ query: 'alias-notes 的版本历史', k: 8 })
  check('P585i 真实检索中无分隔符外部项目名后跟修饰语，同样不从另一项目的复盘生成发布记录', top(plainActorHistory) !== aliasNotesAudit, summary(plainActorHistory))

  const profileVersionBlock = (text) => String(text ?? '').match(/版本线：[\s\S]*?(?=\r?\n(?:待办：|体检：))/)?.[0] ?? ''
  await new Promise((resolve) => setTimeout(resolve, 20))
  const profileRelease = (await eng.call('memory_remember', { level: 'project', subcategory: 'ops', content: 'profile-fixture 正式发布 1.2.0：交付项目全景。', keywords: ['profile-fixture', '正式发布', '版本线'], importance: 4, project: 'profile-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  await new Promise((resolve) => setTimeout(resolve, 20))
  const profileAudit = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '项目回看：ledger 上周正式发布 2.4.0。', keywords: ['profile-fixture', '正式发布', '版本线'], importance: 4, project: 'profile-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  const aliasForeignAudit = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: '对照记录：pantry 上周正式发布 2.4.0。', keywords: ['report-fixture', '正式发布', '版本线'], importance: 4, project: 'report-fixture' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  const aliasOwn = (await eng.call('memory_remember', { level: 'project', subcategory: 'decisions', content: 'pantry 上周正式发布 2.4.1。', keywords: ['other-app', '正式发布', '版本线'], importance: 4, project: 'other-app' }, as)).text.match(/id=([a-zA-Z0-9_-]+)/)?.[1]
  if (!profileRelease || !profileAudit || !aliasForeignAudit || !aliasOwn) throw new Error('profile version context fixture failed')
  const profileMain = await eng.call('memory_project', { project: 'profile-fixture', budget: 800 }, as)
  const pfLine = profileVersionBlock(profileMain.text)
  check('P586a 项目画像版本线不把已识别为别家的发布算成本项目版本', pfLine.includes('1.2.0') && !pfLine.includes('2.4.0'), JSON.stringify({ pfLine, text: profileMain.text.slice(0, 700) }))
  const profileAliasForeign = await eng.call('memory_project', { project: 'report-fixture', budget: 800 }, as)
  const pfForeignLine = profileVersionBlock(profileAliasForeign.text)
  check('P586b 项目画像认识登记别名的真正归属，别家别名发布不生成自己的版本线', !pfForeignLine.includes('2.4.0'), pfForeignLine || profileAliasForeign.text.slice(0, 360))
  const profileAliasOwn = await eng.call('memory_project', { project: 'other-app', budget: 800 }, as)
  const pfOwnLine = profileVersionBlock(profileAliasOwn.text)
  check('P586c 项目画像仍把同身份登记别名明示发布算进本项目版本线', pfOwnLine.includes('2.4.1'), pfOwnLine || profileAliasOwn.text.slice(0, 360))
  const profileSearch = await search({ query: 'profile-fixture 的版本历史', k: 8 })
  check('P586d 同一更新时点下检索与画像都不把外部发布复盘当当前项目发布', top(profileSearch) === profileRelease && profileSearch.rows[0]?.id !== profileAudit, summary(profileSearch))
} finally {
  await eng.close()
  rmSync(tmp, { recursive: true, force: true })
}
console.log(`${passed} passed, ${failed} failed`)
process.exitCode = failed === 0 ? 0 : 1
