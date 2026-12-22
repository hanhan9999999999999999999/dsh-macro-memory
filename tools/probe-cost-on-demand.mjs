/**
 * 成本维护探针：按需读、三态星图扩散、每进程一次的重排降级说明、稳定常驻状态。
 * 真 vendor + 真宏引擎，只落临时目录，不打开主人的记忆库。
 */
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const home = mkdtempSync(join(tmpdir(), 'probe-cost-on-demand-'))
process.env.DSH_HOME = home

let pass = 0
let fail = 0
const check = (name, cond, detail = '') => {
  if (cond) {
    pass += 1
    console.log(`PASS ${name}`)
  } else {
    fail += 1
    console.log(`FAIL ${name}${detail === '' ? '' : ` · ${detail}`}`)
  }
}
const load = async (...parts) => import(pathToFileURL(at(...parts)).href)
const { excerptOriginal } = await load('vendor', 'meow-memory', 'lib', 'excerpt.js')
const { autoExpandReason, rerankDegradeNote } = await load('lib', 'macro', 'defs', 'search.js')
const { versionAllowsExpand } = await load('lib', 'macro', 'version-recall.js')
const { buildResident, RESIDENT_VERSION } = await load('lib', 'macro', 'ambient.js')
const { createLinkFlow } = await load('lib', 'macro', 'linkflow.js')

// [cost-on-demand] 证据装饰把 8000ms+标签交给 flow.tryCall；适配层必须原样转发。
// 旧实现把 8000 当标签吞掉、固定等 30s：不挂星图时首次强命中检索因此白等满半分钟。
const forwarded = []
const fakeBridge = {
  call: async (name, args, exec, timeoutMs) => { forwarded.push(`call:${timeoutMs}:`); return {} },
  tryCall: async (name, args, exec, timeoutMs, label) => { forwarded.push(`try:${timeoutMs}:${label ?? ''}`); return { entry: undefined } },
}
const linkFlow = createLinkFlow({ bridge: fakeBridge, config: { toolWaitMs: 4321 } })
await linkFlow.tryCall('nebula_stats', {}, {}, 80, '星图连接数')
await linkFlow.tryCall('nebula_recall', {}, {}, '旧标签')
await linkFlow.call('memory_search', {}, {}, 123)
check('OD30 连线适配层保留调用方的毫秒预算与标签，旧式标签和 call 预算也照常转发',
  forwarded.join('|') === 'try:80:星图连接数|try:4321:旧标签|call:123:',
  forwarded.join('|'))

// ── 1. 原文摘录不编摘要：每段都是 source.slice(start,end) ───────────────────
const source = [
  '🐋'.repeat(12),
  '前文只交代背景，没有答案。',
  '关键条件：海沟校验标记=7，仅在满月且 gate=open 时启用；不要把它当成永久规则。',
  '中间夹着别的说明🧭🧭🧭。',
  '收尾另有一段历史原话，供精确展开。',
].join('')
const budgets = [24, 25, 27, 31, 40, 57, 64, 99, 100, 101, 160, 320]
const boundaryErrors = []
for (const maxChars of budgets) {
  for (const terms of [['海沟校验标记'], ['满月', 'gate', '历史原话'], ['完全不存在']]) {
    const got = excerptOriginal(source, terms, { maxChars })
    if (got.text.length > maxChars) boundaryErrors.push(`${maxChars}:超长`)
    if (typeof got.text.isWellFormed === 'function' && !got.text.isWellFormed()) boundaryErrors.push(`${maxChars}:坏代理对`)
    for (const r of got.excerpts ?? []) {
      if (source.slice(r.start, r.end) !== r.text) boundaryErrors.push(`${maxChars}:片段被改写`)
    }
    if (got.kind === 'excerpt') {
      if (got.text !== got.excerpts.map((r) => r.text).join('\n…\n')) boundaryErrors.push(`${maxChars}:拼接不符`)
      if (!terms.some((t) => got.text.includes(t))) boundaryErrors.push(`${maxChars}:没带命中词`)
    }
  }
}
check('OD1 原文摘录每个码点边界都合法、不超预算、逐字等于 source.slice', boundaryErrors.length === 0, boundaryErrors.slice(0, 4).join('；'))
const hitExcerpt = excerptOriginal(source, ['海沟校验标记'], { maxChars: 48 })
check('OD2 词面命中时围绕关键词给原文，不是改写后的摘要',
  hitExcerpt.kind === 'excerpt' && hitExcerpt.text.includes('海沟校验标记') && hitExcerpt.excerpts.length >= 1,
  `${hitExcerpt.kind} len=${hitExcerpt.text.length}`)
const headExcerpt = excerptOriginal(source, ['完全不存在'], { maxChars: 48 })
check('OD3 没有词面命中只给开头原文并明确标 head',
  headExcerpt.kind === 'head' && headExcerpt.text.length > 0 && source.slice(headExcerpt.excerpts[0].start, headExcerpt.excerpts[0].end) === headExcerpt.text)
const shortSource = '短原文🐋原样保留'
const shortExcerpt = excerptOriginal(shortSource, ['不存在'], { maxChars: 48 })
check('OD4 短于预算的正文原样全给', shortExcerpt.kind === 'full' && shortExcerpt.full === true && shortExcerpt.text === shortSource)
const dottedSource = `${'İ'.repeat(20)}前文背景，关键标记在这句话里，后面还有很长的一段历史说明用于验证真实偏移不会因大小写折叠而漂移。`
const dottedHit = excerptOriginal(dottedSource, ['关键标记'], { maxChars: 36 })
check('OD4b 大小写折叠改变长度时，摘录偏移仍指向原文真实命中位置',
  dottedHit.kind === 'excerpt' && dottedHit.text.includes('关键标记') &&
  dottedHit.excerpts.every((r) => dottedSource.slice(r.start, r.end) === r.text) &&
  dottedHit.text.length <= 36,
  `kind=${dottedHit.kind} len=${dottedHit.text.length}`)

// ── 2. 自动扩散三态：强/中本地证据不扩散；证据不足或有起点才升级 ──────────────
const strongHits = [{ band: '强' }]
const mediumHits = [{ band: '中' }]
const weakHits = [{ band: '弱' }]
const autoCases = [
  ['显式 expand:true 永远放行', { expand: true }, { hits: strongHits }, {}, 'explicit'],
  ['显式 expand:false 永远关闭', { expand: false }, { hits: [] }, {}, ''],
  ['memory_ids 是关系起点，自动扩散', { memory_ids: ['0mabc'] }, { hits: strongHits }, {}, 'memory-ids'],
  ['本地零命中升级去星图找', { query: 'x' }, { hits: [] }, {}, 'no-local-hits'],
  ['命中全过期时升级找现有线索', { query: 'x' }, { hits: [{ band: '强' }] }, { expiredAll: true }, 'all-hits-expired'],
  ['无置信档且无词面证据的命中不冒充强证据', { query: 'x' }, { hits: [{}] }, {}, 'unclassified-hits'],
  ['单条命中无档但命中词覆盖整条查询时，按高相关收口', { query: '海沟校验标记' }, { hits: [{ matched: ['海沟校验标记'] }] }, {}, ''],
  ['命中词被标点分词包围但覆盖整条查询，仍按高相关收口', { query: '「海沟 校验标记」？' }, { hits: [{ matched: ['海沟', '校验标记'] }] }, {}, ''],
  ['关闭置信档展示时，完整词面证据仍可收口', { query: '深蓝鲸鱼娘' }, { hits: [{ matched: ['深蓝鲸鱼娘'] }] }, {}, ''],
  ['无档但只碰到长查询的一小段，不冒充高相关', { query: '请问潮汐记录里海沟校验标记到底说明什么条件' }, { hits: [{ matched: ['海沟校验标记'] }] }, {}, 'unclassified-hits'],
  ['已有明确弱档时不用局部词面覆盖翻案', { query: '海沟校验标记' }, { hits: [{ band: '弱', matched: ['海沟校验标记'] }] }, {}, 'weak-hits-only'],
  ['只有弱、劣命中时升级', { query: 'x' }, { hits: [{ band: '弱' }, { band: '劣' }] }, {}, 'weak-hits-only'],
  ['单条强命中不扩散', { query: 'x' }, { hits: strongHits }, {}, ''],
  ['单条中命中不扩散', { query: 'x' }, { hits: mediumHits }, {}, ''],
  ['弱命中混在强命中里仍按已有强证据收口', { query: 'x' }, { hits: [...weakHits, ...strongHits] }, {}, ''],
]
for (const [label, args, local, flags, want] of autoCases) {
  const got = autoExpandReason(args, local, flags)
  check(`OD5 ${label}`, got === want, `got=${JSON.stringify(got)} want=${JSON.stringify(want)}`)
}
check('OD6 版本检索计划为 null 时默认允许自动扩散',
  versionAllowsExpand(null, {}) === true && versionAllowsExpand({ kind: 'current' }, { expand: true }) === true)
check('OD7 版本检索计划存在时 auto 不扩，显式布尔才越过',
  versionAllowsExpand({ kind: 'current' }, {}) === false && versionAllowsExpand({ kind: 'history' }, { expand: false }) === true)

// ── 3. 重排缺模型提醒：每个模型目录每进程只提一次；就绪后重置 ────────────────
const dirA = join(home, 'rerank-model-A')
const dirB = join(home, 'rerank-model-B')
const cjkQuery = '中文重排提醒检查'
const cjkState = (dir) => ({
  enabled: true,
  runtime: 'ready',
  modelReady: false,
  lastSkip: 'cjk',
  lastQuery: cjkQuery,
  cjkModelDir: dir,
})
const noteA1 = rerankDegradeNote(() => cjkState(dirA), cjkQuery)
const noteA2 = rerankDegradeNote(() => cjkState(dirA), cjkQuery)
const noteB1 = rerankDegradeNote(() => cjkState(dirB), cjkQuery)
check('OD8 同目录中文模型缺失首次说明原因与修法，第二次不再重复', noteA1.includes('中文重排模型') && noteA1.includes('DSH_RERANK_CJK_MODEL_DIR') && noteA2 === '', `第二次长度=${noteA2.length}`)
check('OD9 换了模型目录仍是新问题，允许再说明一次', noteB1.includes('中文重排模型') && noteA2 === '')
const readyNote = rerankDegradeNote(() => ({ ...cjkState(dirA), modelReady: true, lastSkip: '' }), cjkQuery)
const noteA3 = rerankDegradeNote(() => cjkState(dirA), cjkQuery)
check('OD10 模型就绪时清掉旧提醒；后来缺模型会重新提醒而不是永久沉默', readyNote === '' && noteA3.includes('中文重排模型'))

// ── 4. 稳定常驻状态：只认被展示的规则与待办，普通记忆变化不换版本 ──────────────
const stamp = 1_760_000_000_000
const now = stamp + 86_400_000
const rows = {
  rules: [{ id: 'rule-1', title: '永远先备份再改配置', importance: 4, updated_at: stamp, status: 'active' }],
  project: [
    { id: 'todo-1', title: '把记忆读取默认改为按需展开', project: 'dsh-macro-memory', subcategory: 'todo', importance: 3, updated_at: stamp, status: 'active' },
    { id: 'overview-1', title: '普通项目概览不该常驻', project: 'noise', subcategory: 'overview', importance: 4, updated_at: stamp, status: 'active' },
  ],
  fact: [{ id: 'fact-1', title: '普通事实只留在可检索长期记忆', importance: 4, updated_at: stamp, status: 'active' }],
}
const db = { list(level) { return rows[level] ?? [] } }
const first = buildResident(db, { maxChars: 900, now })
check('OD11 常驻状态首行有内容寻址版本号，并带规则与未收尾待办',
  first.text.startsWith(`〔常驻 ${RESIDENT_VERSION}#`) && first.text.includes('永远先备份再改配置') && first.text.includes('[dsh-macro-memory] 把记忆读'),
  first.text.slice(0, 160))
check('OD12 不把普通事实与项目概览塞进每轮常驻状态', !first.text.includes('普通事实只留在') && !first.text.includes('普通项目概览不该常驻'))
const sameAgain = buildResident(db, { maxChars: 900, now: now + 1000 })
rows.fact.push({ id: 'fact-2', title: '普通事实更新不换常驻版本', importance: 4, updated_at: now, status: 'active' })
const afterFact = buildResident(db, { maxChars: 900, now })
check('OD13 同样正文版本稳定；新增普通事实不会让每轮快照换版本',
  sameAgain.text === first.text && afterFact.version === first.version && afterFact.text === first.text,
  `${first.version}/${sameAgain.version}/${afterFact.version}`)
rows.rules[0].title = '永远先备份再改配置（新决策）'
const changed = buildResident(db, { maxChars: 900, now })
rows.rules[0].title = '永远先备份再改配置'
const restored = buildResident(db, { maxChars: 900, now })
check('OD14 真正展示的规则变化才换版本；改回原文版本也回来',
  changed.version !== first.version && changed.text.includes('新决策') && restored.version === first.version && restored.text === first.text)
const hiddenRule = buildResident(db, { maxChars: 900, now, hidden: new Set(['rule-1']) })
const hiddenTodo = buildResident(db, { maxChars: 900, now, hidden: new Set(['todo-1']) })
check('OD15 被隐藏的规则、待办正文与计数都不进常驻状态，版本随可见正文变',
  !hiddenRule.text.includes('永远先备份再改配置') && hiddenRule.ruleTotal === 0 && hiddenRule.version !== first.version &&
  !hiddenTodo.text.includes('把记忆读取默认改为按需展开') && !hiddenTodo.text.includes('dsh-macro-memory') && hiddenTodo.todoTotal === 0 && hiddenTodo.version !== first.version)
const defaultCap = buildResident(db, { now })
const tight = buildResident(db, { maxChars: 36, now, hidden: new Set(['rule-1']) })
check('OD16 默认上限与紧预算都硬封顶；紧预算明确标截断',
  Array.from(defaultCap.text).length <= 420 && Array.from(tight.text).length <= 36 && tight.text.includes('截断'),
  `default=${Array.from(defaultCap.text).length} tight=${Array.from(tight.text).length}`)

// ── 5. 真引擎端到端：长文检索先给摘录，memory_read 才按需给全文/章节 ─────────
const { createMacroEngine } = await load('lib', 'core', 'engine.js')
const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
const eng = await createMacroEngine({ dataDir: home, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
eng.trust(ws)
const as = (agentId = 'cost-probe') => ({ cwd: ws, agentId })
const raw = (r) => (typeof r?.value === 'string' ? r.value : String(r?.text ?? ''))
const long = [
  '# 结论',
  '潮汐记录只是背景，不含待取数字。'.repeat(12),
  '关键条件：海沟校验标记是 7 号；只有满月且 gate=open 才启用，禁止当成永久规则。',
  '这里是摘录和全文之间的缓冲区，不应默认整段进入提示。'.repeat(8),
  '# 回滚',
  '回滚步骤：先停新入口，再用备份恢复；验证命令 node verify.mjs --deep，并核对 💎 标记。',
  '历史原话：宁可慢一轮，不可错一刀。'.repeat(6),
  '# 附录',
  '尾部暗号 ONLY-TAIL-9f3c，只应在明确展开全文时出现。',
].join('\n')
const kw = ['海沟', '校验', '摘录', '回滚', '测试', '成本', '按需', '长文']
const wroteLong = await eng.call('memory_remember', {
  content: long, level: 'topic', project: 'cost-probe', keywords: kw, importance: 2,
}, as())
const wroteShort = await eng.call('memory_remember', {
  content: '短条原文：立即返回。', level: 'fact', project: 'cost-probe',
  keywords: ['短条', '原文', '立即', '返回', '成本', '探针', '测试', '按需'], importance: 2,
}, as())
check('OD17 临时真实引擎写入长文和短条都成功', wroteLong.value?.length > 0 && wroteShort.value?.length > 0 && !wroteLong.refused && !wroteShort.refused)

const searched = await eng.call('memory_search', { query: '海沟校验标记', content_max: 300, budget: 1800 }, as())
const searchText = raw(searched)
const idFromSearch = searchText.match(/0m[a-z0-9]+(?:-[a-z0-9]+)+/i)?.[0]
  ?? raw(wroteLong).match(/0m[a-z0-9]+(?:-[a-z0-9]+)+/i)?.[0]
check('OD18 默认检索命中给词附近的原文摘录，并标原文摘录/read 展开入口；不默认倒整篇',
  searchText.includes('海沟校验标记') && !searchText.includes('ONLY-TAIL-9f3c') &&
  /memory_read/.test(searchText) && /原文摘录/.test(searchText) && !searchText.includes('星图现在还是空的'),
  searchText.slice(0, 500))
const fullSearch = await eng.call('memory_search', { query: '海沟校验标记', abstract: false, content_max: 2000, budget: 4000 }, as())
const fullSearchText = raw(fullSearch)
check('OD19 abstract:false 仍可按需回全文，旧兼容开关有效',
  fullSearchText.includes('ONLY-TAIL-9f3c') && fullSearchText.includes('海沟校验标记') && fullSearchText.length > searchText.length,
  `default=${searchText.length} full=${fullSearchText.length}`)

if (!idFromSearch) {
  check('OD20 能从写入/检索回执拿到记忆 id', false, `write=${raw(wroteLong).slice(0, 220)} search=${searchText.slice(0, 220)}`)
} else {
  const id = idFromSearch
  const readFull = raw(await eng.call('memory_read', { id, mode: 'full', neighbors: 0 }, as()))
  const readDefault = raw(await eng.call('memory_read', { id, neighbors: 0 }, as()))
  check('OD20 memory_read 默认只给摘录与全文入口，不倾倒长文尾部',
    readDefault.includes('原文摘录') && readDefault.includes('海沟校验标记') && readDefault.includes('原文共') &&
    readDefault.includes('未给定位词') && !readDefault.includes('无词面命中') &&
    readDefault.includes('mode:"full"') && !readDefault.includes('ONLY-TAIL-9f3c') && readDefault.length < readFull.length,
    `default=${readDefault.length} full=${readFull.length}`)
  check('OD21 mode:"full" 保留精确正文、数字、条件、否定和历史原话',
    readFull.includes(long) && readFull.includes('禁止当成永久规则') && readFull.includes('ONLY-TAIL-9f3c') && readFull.includes('宁可慢一轮，不可错一刀'),
    readFull.slice(0, 240))
  const readSection = raw(await eng.call('memory_read', { id, section: '回滚', neighbors: 0 }, as()))
  check('OD22 指定章节只带该节原文与出处，不给别的章节或默认全文',
    readSection.includes('原文章节：回滚') && readSection.includes('回滚步骤：先停新入口') && readSection.includes('原文 UTF-16') &&
    !readSection.includes('ONLY-TAIL-9f3c') && !readSection.includes('潮汐记录只是背景') && readSection.includes('mode:"full"'),
    readSection.slice(0, 320))
  const readQuery = raw(await eng.call('memory_read', { id, query: '历史原话', neighbors: 0 }, as()))
  check('OD23 按词定位只给命中原句的原文摘录，并留全文/章节入口',
    readQuery.includes('原文摘录') && readQuery.includes('历史原话') && readQuery.includes('宁可慢一轮') &&
    !readQuery.includes('ONLY-TAIL-9f3c') && !readQuery.includes('回滚步骤：先停新入口') && readQuery.includes('section:"'),
    readQuery.slice(0, 320))
  const readNoTerm = raw(await eng.call('memory_read', { id, query: '完全不存在XYZ', neighbors: 0 }, as()))
  check('OD24 按词没有命中时明说只给开头片段，不偷偷扩成全文',
    readNoTerm.includes('无词面命中') && readNoTerm.includes('海沟校验标记') && !readNoTerm.includes('ONLY-TAIL-9f3c') && readNoTerm.includes('mode:"full"'),
    readNoTerm.slice(0, 260))
  const missing = raw(await eng.call('memory_read', { id, section: '不存在的章节', neighbors: 0 }, as()))
  check('OD25 章节定位失败明确返回缺口、可用章节和展开入口，而非空成功',
    missing.includes('没有找到章节') && missing.includes('可用章节') && missing.includes('结论') && missing.includes('回滚') &&
    missing.includes('mode="full"') && !missing.includes('ONLY-TAIL-9f3c'),
    missing.slice(0, 360))
  const tightRead = raw(await eng.call('memory_read', { id, neighbors: 0, budget: 80 }, as()))
  check('OD25b read 第一层回执超预算时只给指路骨架，不返半截正文；说明与摘录/全文分层一致',
    tightRead.includes('这份回执共') && tightRead.includes('没有裁出半截正文') && tightRead.includes('mode:"full"') &&
    !tightRead.includes('ONLY-TAIL-9f3c') && !tightRead.includes('潮汐记录只是背景'),
    tightRead.slice(0, 260))
}

const plain = ['第一段：开场背景，不能拿来冒充第二段。', '', '第二段：潮汐表 alpha=3，只在满月启用。', '', '第三段：附录收尾。'].join('\n')
const wrotePlain = await eng.call('memory_remember', {
  content: plain, level: 'fact', project: 'cost-probe',
  keywords: ['段落', '潮汐表', '定位', '按需', '原文', '摘录', '成本', '测试'], importance: 2,
}, as())
const plainId = raw(wrotePlain).match(/0m[a-z0-9]+(?:-[a-z0-9]+)+/i)?.[0]
if (plainId) {
  const plainP2 = raw(await eng.call('memory_read', { id: plainId, section: 'p2', neighbors: 0 }, as()))
  check('OD27 纯文本 pN 按段落定位，不能把全文当成第一段',
    plainP2.includes('原文章节：第 2 段') && plainP2.includes('潮汐表 alpha=3') &&
    !plainP2.includes('第一段：开场背景') && !plainP2.includes('第三段：附录收尾'),
    plainP2.slice(0, 300))
  const plainWord = raw(await eng.call('memory_read', { id: plainId, section: '潮汐表', neighbors: 0 }, as()))
  check('OD28 纯文本按段落关键词定位，仍只给命中的那一段原文',
    plainWord.includes('原文章节：含「潮汐表」的段落') && plainWord.includes('潮汐表 alpha=3') &&
    !plainWord.includes('第一段：开场背景') && !plainWord.includes('第三段：附录收尾'),
    plainWord.slice(0, 300))
  const plainOut = raw(await eng.call('memory_read', { id: plainId, section: 'p9', neighbors: 0 }, as()))
  check('OD29 超出段号的定位返回缺口、pN/关键词入口，不返回其他段冒充',
    plainOut.includes('没有找到章节') && plainOut.includes('pN') && plainOut.includes('mode="full"') &&
    !plainOut.includes('潮汐表 alpha=3') && !plainOut.includes('第三段：附录收尾'),
    plainOut.slice(0, 300))
} else {
  check('OD27 纯文本探针条目能拿到 id', false, raw(wrotePlain).slice(0, 220))
}

const shortSearch = raw(await eng.call('memory_search', { query: '短条原文', budget: 1200 }, as()))
const shortId = shortSearch.match(/0m[a-z0-9]+(?:-[a-z0-9]+)+/i)?.[0] ?? raw(wroteShort).match(/0m[a-z0-9]+(?:-[a-z0-9]+)+/i)?.[0]
if (shortId) {
  const shortRead = raw(await eng.call('memory_read', { id: shortId, neighbors: 0 }, as()))
  check('OD26 短于摘录预算的条目默认仍原样返回，不为省字多一次往返',
    shortRead.includes('短条原文：立即返回。') && !shortRead.includes('原文摘录（'), shortRead.slice(0, 260))
} else {
  check('OD26 短条能拿到 id 以验证默认放行', false, shortSearch.slice(0, 240))
}
await eng.close()

console.log(`\n${pass} PASS / ${fail} FAIL`)
try { rmSync(home, { recursive: true, force: true }) } catch {}
process.exit(fail === 0 ? 0 : 1)
