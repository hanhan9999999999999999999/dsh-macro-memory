/**
 * [macro-fusion 0.2.87] 合并账本探针：真 vendor 引擎 + 合成语料，不启动 DSH、不碰真记忆库。
 *
 *   M0 语料：一条长内容（含尾句细节）+ 一次同义再写，重复度落进 0.8 阈值
 *   M1 关键词取并集：合并不会把旧关键词换掉（旧的一条不剩 = 检索会漏）
 *   M2 归属不搬：这次给的 project 与旧的冲突时保留旧的，并在回执里说明
 *   M3 内容变短且非逐字：默认不换，旧细节原样留着，回执给出 overwrite 出口
 *   M4 overwrite: true 时才换（逃生口是真的能用，不是写了不生效）
 *   M5 更长的内容照旧替换（保护只对「变短」生效，不误挡正常更新）
 *   M6 importance 取大、corrected 保留、回执承认这是「合并」
 *   M7 阴性对照：旧写法（直接 db.update 覆盖 content+keywords）在同一语料上
 *      确实会丢关键词、把内容截短——说明 M1/M3 抓得到，不是恒 PASS 的注释
 *   M8 参数面：schema 里有 overwrite（boolean，默认 false），三语文案都有这个键
 *
 * 用法：node tools/probe-merge.mjs
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-merge-home-'))
process.env.DSH_HOME = home

const stubDir = mkdtempSync(join(tmpdir(), 'macro-merge-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(
  stubFile,
  `export function createUserMessage(init) { return { role: 'user', ...init } }
export function boundContextSummary(text) { return String(text).slice(0, 120) }
export default { createUserMessage, boundContextSummary }
`,
  'utf8',
)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-llm') return { url: pathToFileURL(stubFile).href, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

let failures = 0
function check(label, ok, extra) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : '  ' + extra}`)
  if (!ok) failures++
}

const V = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const T = new Map()
V.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow')
check(
  'M0 工具注册齐（remember / update / search 三件必须有）',
  ['memory_remember', 'memory_update', 'memory_search'].every((n) => T.has(n)),
  `${T.size} 个`,
)

const workspace = join(home, 'ws')
mkdirSync(workspace, { recursive: true })
const exec = { agent: { session: { header: { cwd: workspace, id: 'sess-merge' } } } }
const call = (name, args) => T.get(name).execute(args, exec)
const row = (id) => V.getDb(workspace, '.dsh-meow').findById(id)?.row
const flat = (v) => String(v ?? '').replace(/\n+/g, ' / ')

// 语料：一句「长、含尾句细节」的铁律。短版把「也不许只备份配置文件」砍掉——
// 长度差 11 字，重复度仍在 0.8 以上，正好落进合并分支（M3 要拦的就是这一步）。
const LONG =
  '部署之前一定先备份：把 DSH_HOME 整个目录复制到备份盘的「日期-任务名」子目录，确认字节数一致再动代码；备份没成功就不许上线，也不许只备份配置文件。'
const SHORT = LONG.replace('，也不许只备份配置文件。', '。')
check('M0 语料长度：短版确实更短（否则 M3 无从谈起）', SHORT.length < LONG.length, `${LONG.length} → ${SHORT.length}`)

// ── M1 / M2 / M6：同一句话再写一遍 ────────────────────────────────────────
const first = await call('memory_remember', {
  content: LONG,
  level: 'lesson',
  keywords: ['部署', '备份', '铁律'],
  importance: 4,
  project: '甲项目',
  corrected: true,
})
check('M0 首次写入是「新写」不是「合并」', first.merged === false, first.id?.slice(0, 8))

const second = await call('memory_remember', {
  content: `${LONG}（第 2 次）`,
  level: 'lesson',
  keywords: ['上线'],
  importance: 2,
  project: '乙项目',
})
check('M1 同义再写走到合并分支（不是又写了一条）', second.merged === true && second.id === first.id, second.id?.slice(0, 8))
const rowA = row(second.id)
check(
  'M1 关键词取并集：旧的三条一条不剩才算丢（并集里旧的、新的都在）',
  ['部署', '备份', '铁律', '上线'].every((k) => (rowA?.keywords ?? []).includes(k)),
  JSON.stringify(rowA?.keywords),
)
check(
  'M2 归属不搬：这次给「乙项目」也不改掉旧的「甲项目」',
  rowA?.project === '甲项目',
  String(rowA?.project),
)
const noteA = String(second.note ?? '')
check(
  'M2 归属冲突要说出来，并给出换归属的正路（先归档再重写）',
  noteA.includes('归属没改') && noteA.includes('甲项目') && noteA.includes('乙项目') && noteA.includes('归档'),
  flat(noteA).slice(0, 150),
)
check(
  'M6 importance 取两者较大值，corrected 不被合并抹掉',
  rowA?.importance === 4 && Number(rowA?.corrected) === 1,
  `importance=${rowA?.importance} corrected=${rowA?.corrected}`,
)
check('M6 回执承认这是「合并」而不是「已写入」', noteA.includes('这是「合并」'), flat(noteA).slice(0, 60))
check(
  'M6 回执逐项说清并了什么（关键词条数 + importance 结论都在）',
  /关键词/.test(noteA) && /importance/.test(noteA),
  flat(noteA).slice(0, 120),
)

// ── M3：更短且非逐字 → 默认拒换 ───────────────────────────────────────────
const b1 = await call('memory_remember', { content: LONG, level: 'fact', keywords: ['部署', '备份'], importance: 2, project: '全局' })
const b2 = await call('memory_remember', { content: SHORT, level: 'fact', keywords: ['部署'], importance: 2, project: '全局' })
check('M3 变短的同义内容仍算合并（重复度过了阈值）', b2.merged === true && b2.id === b1.id, b2.id?.slice(0, 8))
const rowB = row(b2.id)
check('M3 内容没被换掉：旧的那句原样在', rowB?.content === LONG, `${String(rowB?.content ?? '').length} 字`)
check('M3 旧尾句细节还在（这正是「变短就覆盖」会吃掉的东西）', String(rowB?.content ?? '').includes('也不许只备份配置文件'))
const noteB = String(b2.note ?? '')
check(
  'M3 拒换要说清理由（长度对比 + 不是逐字同一句）',
  noteB.includes('内容没换') && noteB.includes(`${LONG.length} 字`) && noteB.includes(`${SHORT.length} 字`),
  flat(noteB).slice(0, 150),
)
check('M3 拒换要给逃生口 overwrite: true（不然就没法压缩了）', noteB.includes('overwrite: true'))

// ── M4：overwrite 才换 ────────────────────────────────────────────────────
const c1 = await call('memory_remember', { content: LONG, level: 'rules', keywords: ['部署', '备份'], importance: 3, project: '全局' })
const c2 = await call('memory_remember', { content: SHORT, level: 'rules', keywords: ['部署'], importance: 3, project: '全局', overwrite: true })
check('M4 overwrite: true 时短版真的换进去了（逃生口不是摆设）', c2.merged === true && row(c2.id)?.content === SHORT, `${String(row(c2.id)?.content ?? '').length} 字`)
check('M4 换了要说「已替换」并报长度变化', /内容已替换/.test(String(c2.note ?? '')) && String(c2.note ?? '').includes(`${SHORT.length} 字`), flat(c2.note).slice(0, 120))

// ── M5：更长 → 正常替换（保护不误挡）────────────────────────────────────
const d1 = await call('memory_remember', { content: LONG, level: 'topic', keywords: ['部署', '备份'], importance: 2, project: '全局' })
const LONGER = LONG.replace('。', '，也不许跳过校验。')
const d2 = await call('memory_remember', { content: LONGER, level: 'topic', keywords: ['校验'], importance: 2, project: '全局' })
check('M5 更长的内容照旧替换（保护只对变短生效）', d2.merged === true && row(d2.id)?.content === LONGER, `${String(row(d2.id)?.content ?? '').length} 字`)
check('M5 更长时也并进新关键词（并集不分长短）', (row(d2.id)?.keywords ?? []).includes('校验'), JSON.stringify(row(d2.id)?.keywords))

// ── M7：阴性对照——旧写法在同一语料上确实会丢东西 ─────────────────────────
// 这一条刻意用 user 层：上面 fact / lesson / rules / topic 都已经有同内容条目，
// 换个层才不会被合并吸进去（探针自己踩过一次：M7 和 M3 撞成同一条，判据就恒真）。
const e1 = await call('memory_remember', { content: LONG, level: 'user', keywords: ['部署', '备份', '铁律'], importance: 2, project: '甲项目' })
const db = V.getDb(workspace, '.dsh-meow')
db.update('user', e1.id, { content: SHORT, keywords: ['上线'], project: '乙项目' })
const rowOld = row(e1.id)
check(
  'M7 阴性对照：旧写法（content/keywords 直接覆盖）会只剩 1 个关键词、内容被截短',
  (rowOld?.keywords ?? []).length === 1 && rowOld?.content === SHORT,
  `${JSON.stringify(rowOld?.keywords)} / ${String(rowOld?.content ?? '').length} 字`,
)
check(
  'M7 阴性对照：同样一次合并，新写法的关键词数与内容长度都不同（判据抓得到差异）',
  (row(rowA.id)?.keywords ?? []).length !== (rowOld?.keywords ?? []).length && row(rowB.id)?.content?.length !== rowOld?.content?.length,
  `${(row(rowA.id)?.keywords ?? []).length} vs ${(rowOld?.keywords ?? []).length}`,
)

// ── H：合并换正文之前要留底（0.19.0 · PLAN-HISTORY）────────────────────────
// 为什么单独一段：M4/M5 证明「换得对」，但换下去的那一版**去哪了**以前没人问。
// 版本迭代期最贵的信息恰恰是旧版本的说法，所以这一段只量「旧正文还在不在」。
const revRows = (id) => {
  try {
    return db.p(`SELECT content, reason FROM memory_revisions WHERE memory_id = ? ORDER BY id DESC`).all(id)
  } catch {
    return []
  }
}
const revC = revRows(c2.id)
check('H1 合并换掉的旧正文进了留底表（reason=merge-overwrite）', revC.length >= 1 && revC[0]?.content === LONG && revC[0]?.reason === 'merge-overwrite', `${revC.length} 版 / ${String(revC[0]?.content ?? '').length} 字`)
check('H2 回执要说出来（留底了几句、怎么退回去）', /旧正文留底了/.test(String(c2.note ?? '')) && String(c2.note ?? '').includes('restore:1'), flat(c2.note).slice(0, 140))

const s1 = await call('memory_remember', { content: LONG, level: 'soul', keywords: ['部署', '备份'], importance: 2, project: '全局' })
for (let i = 1; i <= 4; i += 1) {
  await call('memory_remember', { content: `${LONG}，第 ${i} 版补充。`, level: 'soul', keywords: ['部署'], importance: 2, project: '全局', overwrite: true })
}
check('H3 连改四次只留 3 版（留底有上限，不是流水账）', revRows(s1.id).length === 3, `${revRows(s1.id).length} 版`)

const beforeSame = revRows(s1.id).length
const sameNow = row(s1.id)?.content ?? ''
await call('memory_remember', { content: sameNow, level: 'soul', keywords: ['部署'], importance: 2, project: '全局', overwrite: true })
check('H4 与当前正文逐字相同的合并不再记一版（同版不重复留）', revRows(s1.id).length === beforeSame, `${beforeSame} → ${revRows(s1.id).length}`)

// H5 阴性对照：同一行（c2 已有 1 版留底）改用 db.update 直接改正文，留底数不变——
// 说明判据量的是「合并这条路」，不是「表里恰好有东西」。
const beforeDirect = revRows(c2.id).length
db.update('rules', c2.id, { content: `${SHORT}（直接被改）` })
check('H5 阴性对照：直接 db.update（绕过合并路径）不会留底', beforeDirect === 1 && revRows(c2.id).length === beforeDirect, `${beforeDirect} → ${revRows(c2.id).length}`)

// ── M8：参数面 —— schema 与三语文案 ───────────────────────────────────────
const remember = T.get('memory_remember')
const prop = remember?.parameters?.properties?.overwrite
check('M8 schema 里 overwrite 是 boolean、默认 false', prop?.type === 'boolean' && prop?.default === false, JSON.stringify(prop?.default))
for (const lang of ['zh', 'en', 'pt-br']) {
  const md = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'prompts', lang, 'tools.md'), 'utf8')
  check(`M8 ${lang} 文案里有 memory_remember.param.overwrite（缺了 T() 会直接抛）`, md.includes('- memory_remember.param.overwrite:'), `${md.length} 字符`)
}

// ── M9–M11：版本并存（0.19.0 · F41）──────────────────────────────────────
// 为什么单独一段：版本迭代期两条记录常常逐字只差版本号，重复度过 0.8 就被合并，
// 旧版本那段「当时怎么想、读数多少」直接被顶掉（留底只保 3 版，检索也翻不回来）。
// 这一段的判据只认硬事实：两边都写了版本号、且不是同一组 → 各存一条。
const V1 = '版本 0.18.0 的做法：摘要按 3 版折叠，超出就丢最旧那版，读数 hit@1 0.4762。'
const V2 = '版本 0.19.0 的做法：摘要按 3 版折叠，超出就丢最旧那版，读数 hit@1 0.4762。'
const vFirst = await call('memory_remember', { content: V1, level: 'fact', keywords: ['版本', '摘要'], importance: 2, project: '全局' })
const vSecond = await call('memory_remember', { content: V2, level: 'fact', keywords: ['版本', '摘要'], importance: 2, project: '全局' })
check('M9 版本号不同就不合并（0.18.0 与 0.19.0 各存一条）', vSecond.merged === false && vSecond.id !== vFirst.id, `${vFirst.id?.slice(0, 8)} / ${vSecond.id?.slice(0, 8)}`)
const vRows = V.getDb(workspace, '.dsh-meow').list('fact', { status: 'active' }).filter((r) => r.content === V1 || r.content === V2)
check('M9 两条都还在库里且都是 active（旧版本没被顶成 stale/archived）', vRows.length === 2, `${vRows.length} 条`)
const noteV = String(vSecond.note ?? '')
check('M10 回执要说清「版本并存」并报出两个版本号', noteV.includes('版本并存') && noteV.includes('0.18.0') && noteV.includes('0.19.0'), flat(noteV).slice(0, 140))
const vAgain = await call('memory_remember', { content: `${V2}（复述）`, level: 'fact', keywords: ['版本'], importance: 2, project: '全局' })
check('M10 同一个版本号再写仍走合并（保护只对「版本不同」生效，不误挡同版更新）', vAgain.merged === true && vAgain.id === vSecond.id, vAgain.id?.slice(0, 8))
const plain1 = await call('memory_remember', { content: '摘要折叠只留 3 版，超出就丢最旧那版。', level: 'fact', keywords: ['摘要'], importance: 2, project: '全局' })
const plain2 = await call('memory_remember', { content: '摘要折叠只留 3 版，超出就丢最旧那版，其余不动。', level: 'fact', keywords: ['摘要'], importance: 2, project: '全局' })
check('M11 阴性对照：不带版本号的近似句照旧合并（判据没把普通去重一起关掉）', plain2.merged === true && plain2.id === plain1.id, plain2.id?.slice(0, 8))
// M11b：读数是小数不是版本号——两条只有读数不同，仍应合并（否则每次更新读数都会多一条）
const metric1 = await call('memory_remember', { content: '本地题库当前读数 hit@1 为 0.4762，其余不变。', level: 'fact', keywords: ['读数'], importance: 2, project: '全局' })
const metric2 = await call('memory_remember', { content: '本地题库当前读数 hit@1 为 0.4801，其余不变。', level: 'fact', keywords: ['读数'], importance: 2, project: '全局' })
check('M11b 只差读数（0.4762 → 0.4801）不算版本不同，照旧合并', metric2.merged === true && metric2.id === metric1.id, metric2.id?.slice(0, 8))

// ── M12：版本沿革（0.19.0 · F43）────────────────────────────────────────
// F41 让不同版本的记录各存一条，可「读一条时看不见旁边还有几版」——想回溯得先搜到另一条。
// 读路径补 `note` 里的「版本沿革」：同层、同项目、各自正文各带一个三段式版本号，按版本号升序（含本条）。
const read1 = await call('memory_read', { id: vFirst.id })
const note1 = String(read1.note ?? '')
check('M12 读 0.18.0 那条时回执列出同一项目的整条版本沿革，按版本号升序', /^版本沿革：0\.18\.0（.+，本条）\s*→\s*0\.19\.0（.+）$/.test(note1), flat(note1))
check('M12b 沿革里标出「本条」（读哪条，「本条」就落在哪条后面）',
  note1.includes(`0.18.0（${vFirst.id.slice(0, 8)}，本条）`) && !note1.includes(`0.19.0（${vSecond.id.slice(0, 8)}，本条）`),
  flat(note1))
const read2 = await call('memory_read', { id: vSecond.id })
const note2 = String(read2.note ?? '')
check('M12c 读 0.19.0 那条给出同一条链（顺序不随「读哪条」变，只是「本条」换了位置）',
  /^版本沿革：0\.18\.0（.+）\s*→\s*0\.19\.0（.+，本条）$/.test(note2), flat(note2))
const readPlain = await call('memory_read', { id: plain1.id })
check('M13 阴性对照：读一条不带版本号的记忆时没有版本沿革（不打扰普通条目）', readPlain.found === true && readPlain.note === void 0, JSON.stringify(readPlain.note))
const other1 = await call('memory_remember', { content: '版本 0.18.0 的做法：别的项目的摘要按 5 版折叠。', level: 'fact', keywords: ['版本'], importance: 2, project: '乙项目' })
const read3 = await call('memory_read', { id: other1.id })
check('M13b 只在同一项目里串版本沿革（另一个项目的 0.18.0 不算同一条链）', read3.found === true && read3.note === void 0, JSON.stringify(read3.note))

// ── M14：就地改也不许抹掉旧版本（0.19.0 · F44）──────────────────────────
// F41 挡住的是 remember 的合并路径；提示词最常引导的 `memory_update` 反而能把旧版本整段覆盖掉。
// 规则同一把尺：两边正文都带三段式版本号且不同 → 不覆盖，新版本另建一条、旧条一字不动。
const V3 = '版本 0.20.0 的做法：摘要按 3 版折叠，超出就丢最旧那版，读数 hit@1 0.4801。'
const upd = await call('memory_update', { id: vFirst.id, content: V3 })
const afterUpd = V.getDb(workspace, '.dsh-meow').list('fact', { status: 'active' })
const oldStill = afterUpd.find((r) => r.id === vFirst.id)
const newRow = afterUpd.find((r) => r.id === upd.id)
check('M14 就地改成新版本号时旧条不被覆盖，新版本另存一条',
  upd.ok === true && upd.id !== vFirst.id && oldStill?.content === V1 && newRow?.content === V3,
  `${String(upd.id ?? '').slice(0, 8)} / 旧条原样 ${oldStill?.content === V1}`)
const noteUpd = String(upd.note ?? '')
check('M14 回执说清「版本并存」、给出旧条 id 与两个版本号',
  noteUpd.includes('版本并存') && noteUpd.includes(vFirst.id.slice(0, 8)) && noteUpd.includes('0.18.0') && noteUpd.includes('0.20.0'),
  flat(noteUpd).slice(0, 160))
const readOld = await call('memory_read', { id: vFirst.id })
check('M14b 旧条没被孤立：版本沿革把 0.20.0 也串进来（0.18.0 → 0.19.0 → 0.20.0）',
  /^版本沿革：0\.18\.0（.+，本条）\s*→\s*0\.19\.0（.+）\s*→\s*0\.20\.0（.+）$/.test(String(readOld.note)),
  flat(String(readOld.note)))
const sameV = await call('memory_update', { id: vFirst.id, content: '版本 0.18.0 的做法：摘要按 3 版折叠，超出就丢最旧那版（措辞微调）。' })
const sameRow = V.getDb(workspace, '.dsh-meow').list('fact', { status: 'active' }).find((r) => r.id === vFirst.id)
check('M14c 阴性对照：版本号没变时仍就地改（保护只认「版本不同」，不误挡措辞修订）',
  sameV.ok === true && sameV.id === vFirst.id && sameRow?.content.includes('措辞微调') === true,
  `${String(sameV.id ?? '').slice(0, 8)} / ${String(sameRow?.content ?? '').slice(-12)}`)
const statusOnly = await call('memory_update', { id: vSecond.id, importance: 4 })
const countV = V.getDb(workspace, '.dsh-meow').list('fact', { status: 'active' }).filter((r) => String(r.content).includes('0.19.0')).length
check('M14d 阴性对照：不带 content 的更新照旧（不会凭空多一条同版本记录）',
  statusOnly.ok === true && statusOnly.id === vSecond.id && countV === 1, `${countV} 条含 0.19.0`)

const stateA = await call('memory_remember', { content: '交付态快照：0.2.135 的 check-all 读数。', level: 'fact', keywords: ['交付态'], importance: 2, project: '全局' })
const stateB = await call('memory_update', { id: stateA.id, content: '交付态快照：0.2.140 的 check-all 读数。' })
check('M14e 阴性对照：`0.2.135 交付态`这种快照更新仍就地改（只有「版本标记」才触发保护）',
  stateB.ok === true && stateB.id === stateA.id, `${String(stateB.id ?? '').slice(0, 8)} / ${stateB.id === stateA.id}`)

// ── M15–M18：同题换代（0.26.7）──────────────────────────────────────────
// 为什么单独一段：去重尺子是「逐字重复度 ≥ 0.8」，可同一件事的旧版与新版往往只共享开头——
// 178 字 → 491 字 → 1,116 字，重复度掉到三四成，于是同一件事留下三份 active。
// 这段只量「整段包含」这一种关系，以及三条不该动的边界（跨版本号、跨项目、谁更长）。
const CORE = '台账脚本每天 03:10 跑一次，先扫 pending 队列再把结果写回 dream_log，失败重试两次；扫到的行按 id 升序处理，坏了的第一时间记一笔。'
const TAIL =
  '补充：扫描时按 id 升序，遇到 status 为 stale 的行先跳过；写回前比对 content 的哈希，哈希相同就不写，避免制造假的更新时间；重试间隔 2 秒、8 秒，三次都失败就记 incident-ledger 并把该行标成 notReady；早上第一件事是看 incident-ledger 有没有新增，再看 dream_log 的尾部三行。'
const GROWN = `${CORE}${TAIL}`
check('M15 语料前提：短版是长版的整段前缀', GROWN.startsWith(CORE) && CORE.length >= 60, `${CORE.length} → ${GROWN.length} 字`)
const m15Level = 'lesson'
const countOf = (level) => V.getDb(workspace, '.dsh-meow').list(level, { status: 'active' }).length
const beforeGrow = countOf(m15Level)
const g1 = await call('memory_remember', { content: CORE, level: m15Level, keywords: ['台账', '重试'], importance: 2, project: '台账项目' })
const g2 = await call('memory_remember', { content: GROWN, level: m15Level, keywords: ['哈希'], importance: 2, project: '台账项目' })
check('M15 旧版整段被新版包含时走「同题换代」而不是新开一条', g2.merged === true && g2.id === g1.id, `${g1.id?.slice(0, 8)} → ${g2.id?.slice(0, 8)}`)
check('M15b 就地换成新正文（长版整段进来，不是只并了关键词）', row(g2.id)?.content === GROWN, `${String(row(g2.id)?.content ?? '').length} 字`)
check('M15c 条目数只 +1（首写那一条；换代没有再加一行）', countOf(m15Level) === beforeGrow + 1, `${beforeGrow} → ${countOf(m15Level)}`)
check('M15d 回执说清这是换代（不是「已写入」）、并给出旧短版字数', String(g2.note ?? '').includes('同题换代') && String(g2.note ?? '').includes(`${CORE.length} 字`), flat(g2.note).slice(0, 150))
check('M15e 换代前的旧正文进了留底表（reason=merge-overwrite）', revRows(g1.id).some((r) => r.content === CORE && r.reason === 'merge-overwrite'), `${revRows(g1.id).length} 版`)
// 反方向：先长后短 —— 短版不许把长版压回去
const beforeShort = countOf('rules')
const r1 = await call('memory_remember', { content: GROWN, level: 'rules', keywords: ['台账'], importance: 2, project: '台账项目' })
const r2 = await call('memory_remember', { content: CORE, level: 'rules', keywords: ['重试'], importance: 2, project: '台账项目' })
check('M16 短版命中「已有更全版本」时不新开一条', r2.merged === true && r2.id === r1.id, `${r1.id?.slice(0, 8)} → ${r2.id?.slice(0, 8)}`)
check('M16b 长版正文原样保留（短版没把细节压掉）', row(r2.id)?.content === GROWN, `${String(row(r2.id)?.content ?? '').length} 字`)
check('M16c 回执明说按「短版不覆盖长版」处理，并给出压短的正路', String(r2.note ?? '').includes('短版不覆盖长版') && String(r2.note ?? '').includes('memory_update'), flat(r2.note).slice(0, 150))
check('M16d 条目数只 +1（第二个项目那一条也不重复）', countOf('rules') === beforeShort + 1, `${beforeShort} → ${countOf('rules')}`)
// 边界一：两边版本号不同 → 各存一条（历史版本不覆写，即便整段包含）
const VSHORT = '版本 0.18.0 的台账脚本：每天 03:10 扫 pending 队列，失败重试两次。'
const VLONG = `${VSHORT}补充：版本 0.19.0 起改成按哈希比对写回，重试间隔 2 秒、8 秒，三次失败记 incident-ledger 并标 notReady，早上先看账本尾部三行再决定要不要补跑。`
const beforeV = countOf('fact')
const v1 = await call('memory_remember', { content: VSHORT, level: 'fact', keywords: ['版本', '台账'], importance: 2, project: '版本项目' })
const v2 = await call('memory_remember', { content: VLONG, level: 'fact', keywords: ['哈希'], importance: 2, project: '版本项目' })
check('M17 阴性对照：版本号不同时即便整段包含也不换代（历史版本另存一条）', v2.merged === false && v2.id !== v1.id, `${v1.id?.slice(0, 8)} / ${v2.id?.slice(0, 8)}`)
check('M17b 两条正文各自原样在库里（新版没被并进旧版）', V.getDb(workspace, '.dsh-meow').list('fact', { status: 'active' }).some((r) => r.content === VLONG), '')
check('M17c 条目数 +2（两条都新开）', countOf('fact') === beforeV + 2, `${beforeV} → ${countOf('fact')}`)
// 边界二：不同项目 → 不换代（同名脚本在两个项目里各说各的）
const beforeX = countOf('topic')
const x1 = await call('memory_remember', { content: CORE, level: 'topic', keywords: ['台账'], importance: 2, project: '甲台账' })
const x2 = await call('memory_remember', { content: GROWN, level: 'topic', keywords: ['哈希'], importance: 2, project: '乙台账' })
check('M18 阴性对照：跨项目的整段包含不换代（各项目各存一条）', x2.merged === false && x2.id !== x1.id, `${x1.id?.slice(0, 8)} / ${x2.id?.slice(0, 8)}`)
check('M18b 条目数 +2，两条都在', countOf('topic') === beforeX + 2, `${beforeX} → ${countOf('topic')}`)

for (const dir of [home, stubDir]) {
  try {
    rmSync(dir, { recursive: true, force: true })
  } catch {
    console.log(`（临时目录没清掉，交给系统回收：${dir}）`)
  }
}
console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
if (failures !== 0) process.exitCode = 1
