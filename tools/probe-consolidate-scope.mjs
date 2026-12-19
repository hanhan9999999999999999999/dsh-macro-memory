// probe-consolidate-scope · 巩固摘要的可见范围要跟着材料走。
// P195：摘要以前按层默认（topic→workspace）落库，材料里只要有一条 private，私密正文就被带进工作区。
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const results = []
const ok = (cond, name, detail = '') => {
  results.push(!!cond)
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || detail === '' ? '' : `  <-- ${String(detail).slice(0, 320)}`}`)
}

const home = mkdtempSync(join(tmpdir(), 'p195-home-'))
const ws = mkdtempSync(join(tmpdir(), 'p195-ws-'))
process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { createOwnerStore } = await import(pathToFileURL(join(root, 'lib', 'core', 'owner.js')).href)
const { consolidateSummary } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'remember.js')).href)
const { contentHashOf } = await import(pathToFileURL(join(root, 'lib', 'macro', 'anchors.js')).href)
const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false, consolidate: 'write' } })
await eng.trust(ws)
const A = { cwd: ws, agentId: 'A', sessionId: 'sa' }
const B = { cwd: ws, agentId: 'B', sessionId: 'sb' }
const text = (r) => String(r?.text ?? r ?? '')
const call = async (name, args, who) => {
  try { return text(await eng.call(name, args, who)) } catch (e) { return `⚠️ ${String(e?.message ?? e)}` }
}
const kw = ['青柠', '尾巴', '巩固']

const bodies = [
  'P195 私密一：青柠尾巴的雨伞落在七号站台的长椅上',
  'P195 私密二：青柠尾巴把蓝色钥匙借给了隔壁修车铺',
  'P195 私密三：青柠尾巴周二改了报表里的税率列',
  'P195 私密四：青柠尾巴决定把仓库搬到地下室',
]
let last = ''
for (const body of bodies) {
  last = await call('memory_remember', { content: body, level: 'lesson', project: 'p195', keywords: kw, importance: 3, scope: 'private' }, A)
}
ok(last.includes('已自动落一条巩固摘要'), 'P195a private 材料也真的落了摘要', last.slice(-400))

const bHits = await call('memory_search', { query: '青柠尾巴' }, B)
ok(!bHits.includes('青柠尾巴'), 'P195b 别人搜不到这些 private 正文', bHits.slice(0, 260))
const bSummary = await call('memory_search', { query: '巩固', status: 'all' }, B)
ok(!bSummary.includes('巩固（'), 'P195c 摘要本身也不在别人眼里', bSummary.slice(0, 260))

const aSummary = await call('memory_search', { query: '巩固', status: 'all' }, A)
ok(aSummary.includes('巩固（'), 'P195d 写它的 agent 自己看得到摘要（正对照）', aSummary.slice(0, 260))

const pubKw = ['柠檬皮', '公开', '巩固']
const pubBodies = [
  'P195 公开一：柠檬皮的采购单贴在茶水间门口',
  'P195 公开二：柠檬皮的供应商换了新的联系人',
  'P195 公开三：柠檬皮的折扣只在大宗订单里给',
  'P195 公开四：柠檬皮的验收标准写在第二页',
]
let pubLast = ''
for (const body of pubBodies) {
  pubLast = await call('memory_remember', { content: body, level: 'lesson', project: 'p195pub', keywords: pubKw, importance: 2, scope: 'workspace' }, B)
}
ok(pubLast.includes('已自动落一条巩固摘要'), 'P195e 公开材料照常落摘要（正对照）', pubLast.slice(-300))
const aPub = await call('memory_search', { query: '柠檬皮' }, A)
ok(aPub.includes('巩固（') && aPub.includes('柠檬皮'), 'P195f 公开摘要仍然跨 agent 可见（正对照）', aPub.slice(0, 300))

// P367：巩固摘要按材料变成 private 时，不能把它的 id / 首行写进公开旧条。
const kw367 = ['火龙果', '海岸', '巩固']
const write367 = (body, scope) => call('memory_remember', { content: body, level: 'lesson', project: 'p367', keywords: kw367, importance: 2, scope }, A)
await write367('P367 公开一：火龙果海岸的潮汐表贴在门口', 'workspace')
await write367('P367 公开二：火龙果海岸的补给船每周三靠岸', 'workspace')
await write367('P367 私密：火龙果海岸的暗号是蓝鲸三号', 'private')
const db367 = Meow.getDb(ws, '.dsh-meow')
const rowsBefore367 = db367.p("SELECT id, content FROM lesson WHERE project = ? AND content LIKE 'P367%'").all('p367')
const pub1Before367 = rowsBefore367.find((r) => r.content.includes('P367 公开一'))
const pub2Before367 = rowsBefore367.find((r) => r.content.includes('P367 公开二'))
const last367 = await write367('P367 公开四：火龙果海岸的补给清单更新了', 'workspace')
const rowsAfter367 = db367.p("SELECT id, content FROM lesson WHERE project = ? AND content LIKE 'P367%'").all('p367')
const afterOf = (needle) => rowsAfter367.find((r) => r.content.includes(needle))
const pub1After367 = afterOf('P367 公开一')
const pub2After367 = afterOf('P367 公开二')
const privAfter367 = afterOf('P367 私密')
const summaryRow367 = db367.p("SELECT id, content FROM topic WHERE project = ? AND content LIKE '%巩固（%' ORDER BY created_at DESC").get('p367')
ok(last367.includes('已自动落一条巩固摘要'), 'P367 前置：混合材料确实触发了巩固摘要', last367.slice(-300))
ok(!!pub1Before367 && !!pub2Before367 && !!pub1After367 && !!pub2After367 && pub1After367.content === pub1Before367.content && pub2After367.content === pub2Before367.content, 'P367a private 摘要不写进公开旧条', (pub1After367?.content ?? '').slice(-200))
ok(!!privAfter367 && privAfter367.content.includes('已巩固进'), 'P367b 同一个人的 private 旧条仍可收到巩固句（正对照）', (privAfter367?.content ?? '').slice(-200))
const bSearch367 = await call('memory_search', { query: '火龙果', status: 'all', project: 'p367' }, B)
ok(!!summaryRow367 && !bSearch367.includes('已巩固进') && !bSearch367.includes(String(summaryRow367.id ?? '')), 'P367c 别人搜不到 private 摘要 id 与巩固句', bSearch367.slice(0, 320))
ok(last367.includes('不能写进公开旧条'), 'P367d 回执说明公开旧条为什么没动', last367.slice(-400))

// P464：归属表读不出来时，不能把「查不到 private」当成「材料全是公开」。
await call('memory_remember', { content: 'P464 旧公共条目：菠萝港的灯塔维修记录', level: 'lesson', project: 'p464old', keywords: ['菠萝', '灯塔', '旧'], importance: 2, scope: 'workspace' }, A)
const oldRow464 = db367.p("SELECT id, content FROM lesson WHERE project = 'p464old' AND content LIKE 'P464 旧公共条目%'").get()
db367.p('DROP TABLE IF EXISTS mem_owner').run()
db367.p('CREATE VIEW mem_owner AS SELECT * FROM __p464_missing_owner_source__').run()
const kw464 = ['菠萝', '灯塔', '巩固']
let last464 = ''
for (const body of [
  'P464 材料一：菠萝港灯塔的旧灯罩换了新螺丝',
  'P464 材料二：菠萝港灯塔的值班表改成两班倒',
  'P464 材料三：菠萝港灯塔的蓄电池下周送检',
  'P464 材料四：菠萝港灯塔的备用钥匙放在值班室',
]) {
  last464 = await call('memory_remember', { content: body, level: 'lesson', project: 'p464', keywords: kw464, importance: 2, scope: 'workspace' }, A)
}
const summaries464 = db367.p("SELECT id FROM topic WHERE project = 'p464' AND content LIKE '%巩固（%'").all()
ok(last464.includes('归属账暂时读不出来') && last464.includes('没有自动落巩固摘要') && summaries464.length === 0, 'P464a 归属账读不出来时不自动落巩固摘要（不把未知当公开）', last464.slice(-360))

const oldBefore464 = db367.p('SELECT content FROM lesson WHERE id = ?').get(oldRow464?.id)?.content ?? ''
const new464 = await call('memory_remember', { content: 'P464 新私密结论：菠萝港灯塔暂停开放', level: 'lesson', project: 'p464old', keywords: ['菠萝', '灯塔', '新'], importance: 2, scope: 'private', supersedes: [oldRow464?.id] }, A)
const oldAfter464 = db367.p('SELECT content FROM lesson WHERE id = ?').get(oldRow464?.id)?.content ?? ''
ok(!!oldBefore464 && oldBefore464 === oldAfter464 && new464.includes('归属账暂时读不出来') && new464.includes('还没动'), 'P464b 归属账读不出来时，private 新条不替旧条退位', new464.slice(-360))

// P468：私密巩固摘要归属记账失败时，摘要不能 active 无主留在库里。
db367.p('DROP VIEW IF EXISTS mem_owner').run()
const owner468 = createOwnerStore(db367)
if (!owner468.available) throw new Error('P468 夹具没能重建 mem_owner')
const kw468 = ['P468', '私密', '巩固']
const write468 = (body, scope) => call('memory_remember', { content: body, level: 'lesson', project: 'p468', keywords: kw468, importance: 2, scope }, A)
await write468('P468 材料一：海獭把备用钥匙藏在码头第三块木板下', 'private')
await write468('P468 材料二：海獭每周二给值班船加满淡水', 'private')
await write468('P468 材料三：海獭把潮汐表贴在仓库门后', 'private')
const trig468 = 'p468_block_owner_insert'
db367.p(`DROP TRIGGER IF EXISTS ${trig468}`).run()
db367.p(`CREATE TRIGGER ${trig468} BEFORE INSERT ON mem_owner BEGIN SELECT RAISE(ABORT, 'p468 owner unavailable'); END`).run()
let last468 = ''
try {
  last468 = await write468('P468 材料四：海獭把补给清单交给了夜班管理员', 'workspace')
} finally {
  db367.p(`DROP TRIGGER IF EXISTS ${trig468}`).run()
}
const sum468 = db367.p("SELECT id, status FROM topic WHERE project = 'p468' AND content LIKE '%巩固（%'").get()
const own468 = sum468 ? owner468.ownersOf([sum468.id]) : new Map()
const ownOne468 = own468.size === 1 ? [...own468.values()][0] : null
const b468 = await call('memory_search', { query: 'P468', project: 'p468', status: 'all' }, B)
ok(!!sum468 && sum468.status === 'archived' && ownOne468?.scope === 'private' && !b468.includes('巩固（') && !b468.includes(String(sum468.id ?? '')),
  'P468a 私密巩固摘要归属没记上时自动归档，别人搜不到它', JSON.stringify({ status: sum468?.status, ownerScope: ownOne468?.scope, text: last468.slice(-260) }))

const rows468 = db367.p("SELECT content FROM lesson WHERE project = 'p468'").all()
ok(rows468.every((r) => !r.content.includes('已巩固进')) && last468.includes('私密归属这次没有记上') && last468.includes('没有给旧条追加巩固句'),
  'P468b 归属没记上时不再给旧条追加巩固句，回执说明原因', last468.slice(-320))

// P471：隔离账 mem_owner_lost 里的 private 也是 private；ownerLookup 不能只认主表。
const kw471 = ['P471', '潮汐', '巩固']
const lost471Id = 'p471lost0001'
const now471 = Date.now()
db367.p("INSERT INTO lesson (id, title, content, importance, keywords, status, project, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
  .run(lost471Id, null, 'P471 私密材料：潮汐观测站的暗号是蓝鲸四号', 2, JSON.stringify(kw471), 'active', 'p471', now471, now471)
db367.p('INSERT INTO mem_owner_lost (id, owner, scope, level, created_at, updated_at) VALUES (?,?,?,?,?,?)')
  .run(lost471Id, 'A', 'private', 'lesson', now471, now471)
let last471 = ''
for (const body of [
  'P471 公开材料一：潮汐观测站今天换班',
  'P471 公开材料二：潮汐观测站的风速仪检修',
  'P471 公开材料三：潮汐观测站的备用电池到货',
]) {
  last471 = await call('memory_remember', { content: body, level: 'lesson', project: 'p471', keywords: kw471, importance: 2, scope: 'workspace' }, A)
}
const sum471 = db367.p("SELECT id, content FROM topic WHERE project = 'p471' AND content LIKE '%巩固（%' ORDER BY created_at DESC").get()
const b471 = await call('memory_search', { query: 'P471 潮汐 巩固', project: 'p471', status: 'all' }, B)
ok(!!sum471 && last471.includes('已自动落一条巩固摘要') && !b471.includes('蓝鲸四号') && !b471.includes('巩固（'),
  'P471 隔离账里的 private 材料不能把巩固摘要带进工作区', JSON.stringify({ sum: !!sum471, last: last471.slice(-200), b: b471.slice(0, 200) }))

// P612：自动巩固的 private 摘要也是私密写入；上游合并不能把它塞进别人已有的公开 topic。
const bodies612 = [
  '蓝鲸计划周三凌晨换用离线恢复密钥，口令片段是潮汐一号。',
  '发布前必须核对校验和，否则回滚包会损坏，值班人是鲸落。',
  '数据库备份保存在隔离盘，恢复演练由海沟小组在午后执行。',
  '客户名单只留在本地沙箱，外部同步通道已经全部关闭。',
]
const kw612 = ['p612alpha', 'p612beta']
const at612 = new Date()
const predicted612 = consolidateSummary({
  rows: [bodies612[1], bodies612[2], bodies612[0]].map((content) => ({ head: content })),
  project: 'p612',
  keywords: kw612,
  at: at612,
})
// 乙预先写的那版只有占位口令“九号”，并不知道甲后来记入的“一号”；高相似合并会把真实口令写进公开行。
const attackerText612 = predicted612.replace('潮汐一号', '潮汐九号')
const seedB612 = await call('memory_remember', { content: attackerText612, level: 'topic', project: 'p612', importance: 1, keywords: ['decoy'], scope: 'workspace' }, B)
const attacker612 = db367.p("SELECT id, content, keywords, importance, updated_at FROM topic WHERE project = 'p612' AND status = 'active' ORDER BY id").all()[0]
const attackerOwn612 = attacker612 ? owner468.ownersOf([attacker612.id]).get(attacker612.id) : null
ok(seedB612.includes('记忆已写入') && !!attacker612 && attackerOwn612?.owner === 'B' && attackerOwn612?.scope === 'workspace',
  'P612 前置：乙已有公开 topic，可被相同摘要命中', JSON.stringify({ seed: seedB612.slice(0, 100), owner: attackerOwn612 }))

let last612 = ''
for (const content of bodies612) {
  last612 = await call('memory_remember', { content, level: 'fact', project: 'p612', importance: 2, keywords: kw612, scope: 'private' }, A)
}
const topics612 = db367.p("SELECT id, content, keywords, importance, updated_at FROM topic WHERE project = 'p612' AND status = 'active' ORDER BY id").all()
const attackerAfter612 = topics612.find((r) => r.id === attacker612?.id)
ok(last612.includes('已自动落一条巩固摘要'), 'P612a 甲的四条私密事实仍触发自动巩固（正对照）', last612.slice(-300))
ok(!!attacker612 && !!attackerAfter612 && attackerAfter612.content === attacker612.content && attackerAfter612.keywords === attacker612.keywords
  && attackerAfter612.importance === attacker612.importance && attackerAfter612.updated_at === attacker612.updated_at,
  'P612b 私密摘要不合并、不改写乙的公开 topic', JSON.stringify({ before: attacker612, after: attackerAfter612 }))
const fresh612 = topics612.find((r) => r.id !== attacker612?.id)
const freshOwn612 = fresh612 ? owner468.ownersOf([fresh612.id]).get(fresh612.id) : null
ok(!!fresh612 && freshOwn612?.owner === 'A' && freshOwn612?.scope === 'private' && freshOwn612?.visibility === 'private'
  && fresh612.content.includes('潮汐一号') && fresh612.content.includes('巩固（p612）'),
  'P612c 私密摘要另落甲自己的 private topic，材料不丢', JSON.stringify({ fresh: !!fresh612, owner: freshOwn612, content: fresh612?.content?.slice(0, 120) }))
const bReadAttacker612 = await call('memory_read', { id: attacker612?.id ?? 'missing' }, B)
ok(!bReadAttacker612.includes('潮汐一号') && bReadAttacker612.includes('潮汐九号'), 'P612d 乙读回自己的公开 topic 时看不到甲的私密材料', bReadAttacker612.slice(0, 360))
const bReadFresh612 = await call('memory_read', { id: fresh612?.id ?? 'missing' }, B)
ok(!!fresh612 && !bReadFresh612.includes('潮汐一号') && !bReadFresh612.includes('海沟小组'), 'P612e 乙按 id 也读不到新建的私密摘要', bReadFresh612.slice(0, 300))
const aReadFresh612 = await call('memory_read', { id: fresh612?.id ?? attacker612?.id ?? 'missing' }, A)
ok(!!fresh612 && aReadFresh612.includes('潮汐一号') && aReadFresh612.includes('巩固（p612）'), 'P612f 甲自己仍能读到完整私密摘要（正对照）', aReadFresh612.slice(0, 300))

// P613：取代句和巩固句都是给原条目追一句，不是发布一个新版本；引用里出现别的版本标签不能把原条目留在 active。
const old613 = 'P613 旧版发布清单：生产部署采用版本 1.2.3，发布窗口是周五。'
const new613 = 'P613 改用 ver 2.0.0 交付：灰度小组把构建包发到隔离仓库。'
await call('memory_remember', { content: old613, level: 'fact', project: 'p613sup', keywords: ['鲸歌', '发布'], importance: 2, scope: 'workspace' }, A)
const beforeSup613 = db367.p("SELECT id, content, status FROM fact WHERE project = 'p613sup' ORDER BY id").all()
const oldRow613 = beforeSup613[0]
const oldAnchor613 = oldRow613 ? db367.p('SELECT hash, saved_at FROM memory_anchors WHERE memory_id = ?').get(oldRow613.id) : null
const superseded613 = await call('memory_remember', { content: new613, level: 'fact', project: 'p613sup', keywords: ['鲸歌', '发布'], importance: 2, scope: 'workspace', supersedes: [oldRow613?.id] }, A)
const afterSup613 = db367.p("SELECT id, content, status FROM fact WHERE project = 'p613sup' ORDER BY id").all()
const newRow613 = afterSup613.find((r) => r.id !== oldRow613?.id && r.content === new613)
const oldAfter613 = afterSup613.find((r) => r.id === oldRow613?.id)
const oldMark613 = `（已被取代：${String(newRow613?.id ?? '').slice(0, 8)}`
const oldExpected613 = `${old613} ${oldMark613}`
const oldAnchorAfter613 = oldRow613 ? db367.p('SELECT hash, saved_at FROM memory_anchors WHERE memory_id = ?').get(oldRow613.id) : null
ok(beforeSup613.length === 1 && oldRow613?.status === 'active' && !!newRow613 && newRow613.id !== oldRow613.id && superseded613.includes('接管这些条目的位置'),
  'P613a 前置：带新版本号的取代词另写新条，并指向旧条', superseded613.slice(-280))
ok(!!oldAfter613 && oldAfter613.status === 'stale' && oldAfter613.content.startsWith(oldExpected613) && oldAfter613.content.includes(newRow613.id.slice(0, 8)),
  'P613b 旧条本尊就地追取代句并变 stale，不是只改一份副本', JSON.stringify({ old: oldAfter613, rows: afterSup613.length }))
ok(afterSup613.length === 2 && afterSup613.filter((r) => r.status === 'stale').length === 1, 'P613c 取代后只有新旧两条，不留下额外 stale 副本', JSON.stringify(afterSup613))
ok(!!oldAnchorAfter613 && !!oldAfter613 && oldAnchorAfter613.hash === contentHashOf(oldAfter613.content) && oldAnchorAfter613.saved_at !== oldAnchor613?.saved_at,
  'P613d 旧条更新后的正文指纹对齐库里实际内容', JSON.stringify({ anchor: oldAnchorAfter613, expected: contentHashOf(oldAfter613?.content) }))
const readOld613 = await call('memory_read', { id: oldRow613?.id ?? 'missing' }, A)
ok(readOld613.includes(oldMark613) && !readOld613.includes('正文指纹对不上'), 'P613e 读旧条能看到取代句，指纹一致', readOld613.slice(0, 420))
const oldOwn613 = oldRow613 ? owner468.ownersOf([oldRow613.id]).get(oldRow613.id) : null
ok(oldOwn613?.owner === 'A' && oldOwn613?.scope === 'workspace', 'P613f 就地改写保留旧条归属与可见范围', JSON.stringify(oldOwn613))

const publicNext613 = new613.replace('ver 2.0.0', 'ver 3.0.0')
const publicReply613 = await call('memory_update', { id: newRow613?.id ?? 'missing', content: publicNext613 }, A)
const afterPublic613 = db367.p("SELECT id, content, status FROM fact WHERE project = 'p613sup' ORDER BY id").all()
const publicNew613 = afterPublic613.find((r) => r.id !== oldRow613?.id && r.id !== newRow613?.id)
const oldNewAfter613 = afterPublic613.find((r) => r.id === newRow613?.id)
ok(afterPublic613.length === 3 && publicReply613.includes('版本并存') && !!publicNew613 && publicNew613.content === publicNext613 && oldNewAfter613?.content === new613 && oldNewAfter613?.status === 'active',
  'P613g 正对照：对外显式更新正文换版本号，仍按原规则另存并存', JSON.stringify({ reply: publicReply613.slice(0, 220), rows: afterPublic613 }))

const tagged613 = 'v1.2.3'
const kwTag613 = ['鲸歌', '旧标签', '巩固']
const tagBodies613 = [
  'P613 北岸浮标在版本 1.0.0 用太阳能电池，夜间采样鲸歌。',
  'P613 南岸水听器在版本 1.0.0 每十分钟上传一次频谱。',
  'P613 东岸记录仪在版本 1.0.0 把压缩文件留在本地。',
  'P613 西岸值守船在版本 1.0.0 只负责回收存储卡。',
]
for (const content of tagBodies613.slice(0, 3)) {
  await call('memory_remember', { content, level: 'fact', project: tagged613, keywords: kwTag613, importance: 2, scope: 'workspace' }, A)
}
const tagBefore613 = db367.p('SELECT id, content, status FROM fact WHERE project = ? ORDER BY created_at, id').all(tagged613)
const lastTag613 = await call('memory_remember', { content: tagBodies613[3], level: 'fact', project: tagged613, keywords: kwTag613, importance: 2, scope: 'workspace' }, A)
const summary613 = db367.p("SELECT id, content, status FROM topic WHERE project = ? AND content LIKE '%巩固（v1.2.3）%' ORDER BY created_at DESC").get(tagged613)
ok(tagBefore613.length === 3 && tagBefore613.every((r) => r.status === 'active' && !r.content.includes('（已巩固进：')) && lastTag613.includes('已自动落一条巩固摘要') && !!summary613,
  'P613h 前置：同项目同关键词的旧材料触发自动巩固摘要', lastTag613.slice(-360))
const afterTag613 = db367.p('SELECT id, content, status FROM fact WHERE project = ? ORDER BY created_at, id').all(tagged613)
const tagExpected = tagBefore613.map((before) => ({ before, after: afterTag613.find((r) => r.id === before.id) }))
const tagMark613 = `（已巩固进：${String(summary613?.id ?? '').slice(0, 8)}`
ok(tagExpected.every(({ before, after }) => after?.content.startsWith(`${before.content} ${tagMark613}`) && after.status === 'active'),
  'P613i 三条旧材料本尊仍 active，分别在末尾收到指向摘要的巩固句', JSON.stringify(tagExpected.map(({ after }) => ({ id: after?.id, status: after?.status, tail: after?.content?.slice(-120) }))))
ok(afterTag613.length === tagBodies613.length && tagExpected.every(({ after }) => after !== undefined),
  'P613j 巩固后仍只有原来的四条事实，没有被拆出额外副本', JSON.stringify(afterTag613.map((r) => ({ id: r.id, status: r.status, tail: r.content.slice(-72) }))))
const tagAnchors613 = tagExpected.map(({ after }) => ({ id: after?.id, got: db367.p('SELECT hash FROM memory_anchors WHERE memory_id = ?').get(after?.id)?.hash, want: contentHashOf(after?.content) }))
ok(tagAnchors613.every((one) => one.got === one.want), 'P613k 三条巩固后的旧材料，正文指纹都对齐实际落库的新正文', JSON.stringify(tagAnchors613))
const readTag613 = await call('memory_read', { id: tagBefore613[0]?.id ?? 'missing' }, A)
ok(readTag613.includes(tagMark613) && !readTag613.includes('正文指纹对不上'), 'P613l 读巩固过的旧材料能看到巩固句，指纹一致', readTag613.slice(0, 420))
const tagOwners613 = tagBefore613.map((r) => owner468.ownersOf([r.id]).get(r.id))
ok(tagOwners613.every((own) => own?.owner === 'A' && own?.scope === 'workspace'), 'P613m 旧材料就地追加后归属和共享范围不变', JSON.stringify(tagOwners613))

await eng.close()
try { rmSync(home, { recursive: true, force: true }); rmSync(ws, { recursive: true, force: true }) } catch {}
const passed = results.filter(Boolean).length
console.log(`\n结果：${passed}/${results.length} PASS`)
process.exit(passed === results.length ? 0 : 1)
