/**
 * 验收：证据等级、依据与正文绑定（P559，assurance.js）。
 * 真实宿主工具 + 真实临时 meow 库；不访问任何真实工作区。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-assurance-home-'))
process.env.DSH_HOME = home
const stubDir = mkdtempSync(join(tmpdir(), 'macro-assurance-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(stubFile, 'export function createUserMessage(init){return {role:"user",...init}}\nexport function boundContextSummary(t){return String(t).slice(0,120)}\nexport default {createUserMessage, boundContextSummary}\n')
registerHooks({ resolve: (s, c, next) => (s === '@deepseek-ai/dsh-llm' ? { url: pathToFileURL(stubFile).href, shortCircuit: true } : next(s, c)) })

let checks = 0
let failures = 0
function check(name, ok, detail = '') {
  checks += 1
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

const noop = () => {}
const tools = new Map()
const listeners = new Map()
const services = {
  tools: { register: (d) => (tools.set(d.name, d), () => tools.delete(d.name)), get: (n) => tools.get(n), list: () => [...tools.keys()] },
  systemPrompt: { section: noop, context: noop, tools: noop, variable: noop },
}
const makeCtx = () => {
  const base = {
    get: (n) => services[n],
    effect(fn) {
      const d = typeof fn === 'function' ? fn() : undefined
      return typeof d === 'function' ? d : noop
    },
    on: (name, fn) => (listeners.set(name, fn), noop),
    inject(deps, cb) { return typeof cb === 'function' ? cb(makeCtx()) : makeCtx() },
    plugin(mod, cfg) {
      const a = typeof mod === 'function' ? mod : mod?.apply
      if (typeof a === 'function') {
        try { return a(makeCtx(), cfg) } catch {}
      }
    },
    tools: services.tools,
    systemPrompt: services.systemPrompt,
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    webServer: { registerRoutes: () => noop, route: () => noop },
    connection: { on: () => noop },
    settings: { get: () => undefined, set: noop, watch: () => noop },
    configEditor: { register: () => noop },
    reflect: { get: () => undefined },
    session: null,
  }
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) })
}

const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
mkdirSync(join(home, 'storages', 'meow-memory'), { recursive: true })
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
Meow.getDb(ws, '.dsh-meow')
const meowHome = join(home, 'storages', 'meow-memory')
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-assurance': ws }), 'utf8')
writeFileSync(join(meowHome, 'workspace.json'), JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-probe': { path: ws, title: 'probe-assurance' } } } }), 'utf8')
const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const CFG = { meow: { promptLang: 'zh', homeDir: meowHome }, nebula: {}, flushThrottleMs: 0 }
host.apply(makeCtx(), CFG)
await new Promise((r) => setTimeout(r, 2000))

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-assurance' } } } }
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
const run = async (name, args) => text(await tools.get(name).execute(args, exec))
const { DatabaseSync } = await import('node:sqlite')
const dbFile = join(ws, '.dsh-meow', 'memory.db')
const q = (sql, ...params) => {
  const db = new DatabaseSync(dbFile)
  try { return db.prepare(sql).all(...params) } finally { db.close() }
}
const evidence = (id) => {
  try { return q('SELECT grade, ref, hash, updated_at FROM memory_evidence WHERE memory_id = ?', id)[0] ?? null } catch { return null }
}
const logOf = (id) => {
  try { return q('SELECT from_grade, to_grade, reason, hash FROM memory_evidence_log WHERE memory_id = ? ORDER BY id', id) } catch { return [] }
}
const hashOf = (s) => createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 12)
const KW = ['证据等级', '核验依据', '候选经验', '自报', '反馈纠正', '正文指纹', '记忆可信度', '探针']
const F1 = 'P559 事实甲：北港潮位仪每小时自动上传一次读数。'
const LESSON = 'P559 教训甲：先核对原始日志里的退出码，再判断测试是否真的失败；不要只根据回显里的英文猜结果，也不要跳过原始证据。'

const w1 = await run('memory_remember', { content: F1, project: '证据探针', keywords: KW, importance: 2 })
const f1 = q('SELECT id, content, updated_at FROM fact WHERE content = ?', F1)[0]
const ev1 = f1 ? evidence(f1.id) : null
const r1text = f1 ? await run('memory_read', { id: f1.id, neighbors: 0 }) : ''
check('E1 新 fact 默认记 agent 自报并绑定正文', ev1?.grade === 'reported' && ev1?.ref === '' && ev1?.hash === hashOf(F1), JSON.stringify({ receipt: w1.slice(-90), ev: ev1 }))
check('E2 读回明确显示自报尚未独立核验', r1text.includes('证据等级：agent自报') && r1text.includes('尚未独立核验') && r1text.includes(hashOf(F1)), r1text.slice(-230))

const w2 = await run('memory_remember', { content: LESSON, level: 'lesson', project: '证据探针', keywords: KW, importance: 2 })
const lesson = q('SELECT id, content, corrected, updated_at FROM lesson WHERE content = ?', LESSON)[0]
const evL = lesson ? evidence(lesson.id) : null
const rL = lesson ? await run('memory_read', { id: lesson.id, neighbors: 0 }) : ''
check('E3 新 lesson 默认是待证候选而非已证实', evL?.grade === 'candidate' && evL?.hash === hashOf(LESSON) && rL.includes('证据等级：待证候选') && rL.includes('先当线索'), JSON.stringify({ receipt: w2.slice(-100), ev: evL }))

const BAD = 'P559 形状错误：这一条没有合法依据，不该写进库。'
const bad = await run('memory_remember', { content: BAD, project: '证据探针', keywords: KW, importance: 2, evidence_level: 'verified' })
check('E4 标已核验却不给依据：拒绝且提 evidence_ref', bad.includes('evidence_ref') && bad.includes('一条都没写'), bad.slice(0, 150))
check('E5 被拒的那条没有落库', q('SELECT id FROM fact WHERE content = ?', BAD).length === 0)

const V1 = 'P559 事实乙：缓存落盘路径在独立温度计读数上得到复核。'
const REF1 = '独立复测：probe-assurance E6 原始读数为 2'
const w3 = await run('memory_remember', { content: V1, project: '证据探针', keywords: KW, importance: 2, evidence_level: 'verified', evidence_ref: REF1 })
const fv = q('SELECT id FROM fact WHERE content = ?', V1)[0]
const evv = fv ? evidence(fv.id) : null
const rv = fv ? await run('memory_read', { id: fv.id, neighbors: 0 }) : ''
check('E6 写入时可附独立依据升级并留底', w3.includes('证据等级已记') && w3.includes('已核验') && evv?.grade === 'verified' && evv?.ref === REF1 && evv?.hash === hashOf(V1), JSON.stringify({ receipt: w3.slice(-160), ev: evv }))
check('E7 读回显示已核验、依据和当前正文指纹', rv.includes('证据等级：已核验') && rv.includes(REF1) && rv.includes(hashOf(V1)), rv.slice(-220))

const beforeReject = f1 ? evidence(f1.id) : null
const beforeRejectRow = f1 ? q('SELECT updated_at FROM fact WHERE id = ?', f1.id)[0] : null
const badUpd = f1 ? await run('memory_update', { id: f1.id, evidence_level: 'disputed' }) : ''
check('E8 标被反驳却不给依据：拒绝并保持原等级', badUpd.includes('这次没改') && badUpd.includes('evidence_ref') && JSON.stringify(evidence(f1.id)) === JSON.stringify(beforeReject) && q('SELECT updated_at FROM fact WHERE id = ?', f1.id)[0].updated_at === beforeRejectRow.updated_at, badUpd.slice(0, 180))

const pureText = f1 ? await run('memory_update', { id: f1.id, evidence_level: 'verified', evidence_ref: '独立复测：人工核对北港潮位仪原始读数' }) : ''
const pureEv = f1 ? evidence(f1.id) : null
const pureRow = f1 ? q('SELECT updated_at FROM fact WHERE id = ?', f1.id)[0] : null
check('E9 只给证据元数据也能落盘，且不改正文/updated_at', pureText.includes('证据等级已记') && pureText.includes('已核验') && pureEv?.grade === 'verified' && pureEv?.hash === hashOf(F1) && !pureText.includes('一个能写进库的字段都没有') && pureRow?.updated_at === beforeRejectRow?.updated_at, pureText.slice(0, 350))
const r1v = f1 ? await run('memory_read', { id: f1.id, neighbors: 0 }) : ''
check('E10 纯元数据升级后读回显示新等级与新依据', r1v.includes('证据等级：已核验') && r1v.includes('人工核对北港潮位仪原始读数'), r1v.slice(-180))

const kwText = f1 ? await run('memory_update', { id: f1.id, keywords: [...KW, '复查'] }) : ''
check('E11 只改关键词/状态一类元数据，证据等级不丢', kwText.includes('已更新') && JSON.stringify(evidence(f1.id)) === JSON.stringify(pureEv), JSON.stringify(evidence(f1.id)))

const editText = f1 ? await run('memory_update', { id: f1.id, append: '补充：仅适用于北港。' }) : ''
const editedF1 = f1 ? q('SELECT content, updated_at FROM fact WHERE id = ?', f1.id)[0] : null
const evEdit = f1 ? evidence(f1.id) : null
const editLog = f1 ? logOf(f1.id).at(-1) : null
check('E12 改正文不沿用已核验：自动退回自报并明确警告', editText.includes('没有自动沿用') && evEdit?.grade === 'reported' && evEdit?.ref === '' && evEdit?.hash === hashOf(editedF1?.content ?? '') && editLog?.from_grade === 'verified' && editLog?.to_grade === 'reported' && editLog?.reason === 'content_changed', editText.slice(-240))
const r1e = f1 ? await run('memory_read', { id: f1.id, neighbors: 0 }) : ''
check('E13 改后读回不再把新正文标成已核验', r1e.includes('证据等级：agent自报') && !r1e.includes('证据等级：已核验'), r1e.slice(-200))

const lessonUp = await run('memory_update', { id: lesson.id, evidence_level: 'verified', evidence_ref: '独立复测：旧日志中确认为 exit 0 误判' })
const lessonEdit = await run('memory_update', { id: lesson.id, append: '复测前先保留原始输出。' })
const evLessonAfter = evidence(lesson.id)
check('E14 lesson 已核验后改正文退回待证候选（不是继续算已证实）', lessonUp.includes('已核验') && lessonEdit.includes('没有自动沿用') && evLessonAfter?.grade === 'candidate' && evLessonAfter?.hash === hashOf(lesson.content + '\n\n复测前先保留原始输出。'), JSON.stringify({ up: lessonUp.slice(-130), edit: lessonEdit.slice(-200), ev: evLessonAfter }))

const disputed = await run('memory_update', { id: lesson.id, evidence_level: 'disputed', evidence_ref: '主人纠正：这条把失败原因说反了，先别用。' })
const evDisputed = evidence(lesson.id)
const rDisputed = await run('memory_read', { id: lesson.id, neighbors: 0 })
check('E15 用户纠正可标为已被反驳并保留纠正依据', disputed.includes('证据等级已记') && disputed.includes('已被反驳或纠正') && evDisputed?.grade === 'disputed' && evDisputed?.ref.includes('主人纠正') && rDisputed.includes('别再当现行结论') && rDisputed.includes('把失败原因说反了'), rDisputed.slice(-220))

const FIXED = 'P559 练习教训修订：先核对原始输出，再判断失败原因，最后运行专项验证。'
const correctedText = await run('memory_update', { id: lesson.id, content: FIXED, rewrite: true, evidence_level: 'verified', evidence_ref: '主人纠正并给出口径：核对原始输出后再复测。' })
const evFixed = evidence(lesson.id)
const rFixed = await run('memory_read', { id: lesson.id, neighbors: 0 })
check('E16 按纠正重写可重新核验，依据与指纹绑定修正后正文', correctedText.includes('已核验') && evFixed?.grade === 'verified' && evFixed?.hash === hashOf(FIXED) && evFixed?.ref.includes('主人纠正') && rFixed.includes('证据等级：已核验') && rFixed.includes(hashOf(FIXED)), JSON.stringify({ out: correctedText.slice(-220), ev: evFixed }))

const db = new DatabaseSync(dbFile)
try { db.prepare('UPDATE lesson SET content = ? WHERE id = ?').run(FIXED + '（绕过宏层的外部改写）', lesson.id) } finally { db.close() }
const tampered = await run('memory_read', { id: lesson.id, neighbors: 0 })
check('E17 绕过宏层改正文：旧证据显示已过期且不继续作证', tampered.includes('证据记录已过期') && tampered.includes(hashOf(FIXED)) && tampered.includes('不再自动适用') && !tampered.includes('证据等级：已核验'), tampered.slice(-260))

const OVER = 'P559 导入覆盖：换成了另一条教训，不能继承旧的已核验标签。'
const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'portability.js')).href)
const overLine = `${JSON.stringify({ id: lesson.id, level: 'lesson', content: OVER })}\n`
const overImported = P.importJsonl({ workspace: ws, text: overLine, dryRun: false, overwrite: true, apply: P.importStamp({ text: overLine, dbPath: P.portableDbPath({ workspace: ws }) }) })
const afterOver = evidence(lesson.id)
const overRead = await run('memory_read', { id: lesson.id, neighbors: 0 })
check('E19 覆盖导入同一 id 会清掉旧证据及日志，新正文不继承已核验', overImported.replaced === 1 && afterOver === null && logOf(lesson.id).length === 0 && overRead.includes(OVER) && !overRead.includes('证据等级：已核验'), JSON.stringify({ replaced: overImported.replaced, ev: afterOver, logs: logOf(lesson.id).length }))

const FIX_LESSON = 'P559 用户纠正教训：先按用户给的口径核对原始输出，再复测，最后报告实际退出码与读数；不能沿用旧结论。'
const correctedRemember = await run('memory_remember', { content: FIX_LESSON, level: 'lesson', project: '证据探针', keywords: KW, importance: 2, corrected: true })
const cf = q('SELECT id, corrected FROM lesson WHERE content = ?', FIX_LESSON)[0]
const cfEv = cf ? evidence(cf.id) : null
check('E20 用户纠正过的新教训可自动记已核验并保留纠正标记和依据', correctedRemember.includes('已核验') && correctedRemember.includes('用户纠正') && cf?.corrected === 1 && cfEv?.grade === 'verified' && cfEv?.ref.includes('corrected=true') && cfEv?.hash === hashOf(FIX_LESSON), JSON.stringify({ receipt: correctedRemember.slice(-170), row: cf, ev: cfEv }))

// P587：自动巩固和自动取代替人合法改写时，证据旁表也必须跟上正文；新生成的摘要不能缺证。
const CKW = ['p587calibration', 'p587coolant', 'p587torque']
const CP = 'p587-consolidate'
const c1Text = 'P587 巩固甲：冷却泵低速档扭矩取三次读数中位数。'
const c2Text = 'P587 巩固乙：冷却泵高速档先预热两分钟。'
const c3Text = 'P587 巩固丙：冷却泵传感器漂移超过阈值即暂停。'
await run('memory_remember', { content: c1Text, level: 'fact', project: CP, keywords: CKW, importance: 2, evidence_level: 'verified', evidence_ref: 'P587 台架复测 A-17' })
await run('memory_remember', { content: c2Text, level: 'fact', project: CP, keywords: CKW, importance: 2 })
await run('memory_remember', { content: c3Text, level: 'fact', project: CP, keywords: CKW, importance: 2 })
const c4Text = 'P587 巩固丁：冷却泵温度梯度用双探头测量。'
const c4Receipt = await run('memory_remember', { content: c4Text, level: 'fact', project: CP, keywords: CKW, importance: 2 })
const cRows = q("SELECT id, content FROM fact WHERE project = ? AND content LIKE 'P587 巩固%' ORDER BY created_at, id", CP)
const c1Row = cRows.find((r) => r.content.startsWith(c1Text))
const c1Ev = c1Row ? evidence(c1Row.id) : null
const c1Log = c1Row ? logOf(c1Row.id).at(-1) : null
const c1Read = c1Row ? await run('memory_read', { id: c1Row.id, neighbors: 0 }) : ''
check('P587a 自动巩固不改写原核验：旧已核验事实随合法追加降为自报、重绑当前指纹并留日志', c4Receipt.includes('已自动落一条巩固摘要') && c4Receipt.includes('没有自动沿用') && c4Receipt.includes('原证据等级「已核验」') && c4Receipt.includes('现在记为「agent自报」') && c1Row?.content !== c1Text && c1Ev?.grade === 'reported' && c1Ev?.ref === '' && c1Ev?.hash === hashOf(c1Row.content) && c1Log?.from_grade === 'verified' && c1Log?.to_grade === 'reported' && c1Log?.reason === 'content_changed', JSON.stringify({ fired: c4Receipt.includes('已自动落一条巩固摘要'), ev: c1Ev, hash: c1Row ? hashOf(c1Row.content) : '', log: c1Log }))
check('P587b 巩固后的旧条按当前正文显示自报等级，读回不再报成旁路过期', c1Read.includes('证据等级：agent自报') && c1Read.includes(hashOf(c1Row.content)) && !c1Read.includes('证据记录已过期') && !c1Read.includes('证据等级：已核验'), c1Read.slice(-230))
const cTouched = cRows.filter((r) => r.content.includes('（已巩固进：'))
check('P587c 自动巩固追加过的三条旧记录证据指纹全部跟随实际正文', cTouched.length === 3 && cTouched.every((r) => evidence(r.id)?.hash === hashOf(r.content)), JSON.stringify(cTouched.map((r) => ({ id: r.id.slice(0, 8), grade: evidence(r.id)?.grade, ok: evidence(r.id)?.hash === hashOf(r.content) }))))
const cTopic = q('SELECT id, content FROM topic WHERE project = ? ORDER BY updated_at DESC, id DESC', CP).find((r) => r.content.includes('P587 巩固（') || r.content.includes(`巩固（${CP}）`))
const cTopicEv = cTopic ? evidence(cTopic.id) : null
const cTopicRead = cTopic ? await run('memory_read', { id: cTopic.id, neighbors: 0 }) : ''
check('P587d 自动生成的巩固摘要登记为自报而不是无证据记录或继承已核验', cTopicEv?.grade === 'reported' && cTopicEv?.ref === '' && cTopicEv?.hash === hashOf(cTopic.content) && cTopicRead.includes('证据等级：agent自报') && cTopicRead.includes(hashOf(cTopic.content)) && logOf(cTopic.id)[0]?.reason === 'consolidate', JSON.stringify({ topic: cTopic?.id?.slice(0, 8), ev: cTopicEv, logs: cTopic ? logOf(cTopic.id) : [] }))

const oldFactText = 'P587 取代甲：冷却水流量上限为八升每分钟。'
await run('memory_remember', { content: oldFactText, level: 'fact', project: 'p587-supersede', keywords: ['p587flow', 'p587limit', 'p587valve'], importance: 2, evidence_level: 'verified', evidence_ref: 'P587 原始计量单 F-3' })
const oldFact = q('SELECT id, content FROM fact WHERE content = ?', oldFactText)[0]
const revisedFactText = 'P587 取代甲：冷却水流量上限修订为十升每分钟。'
const supFactReceipt = oldFact ? await run('memory_remember', { content: revisedFactText, level: 'fact', project: 'p587-supersede', keywords: ['p587flow', 'p587limit', 'p587valve'], importance: 2, supersedes: [oldFact.id] }) : ''
const oldFactNow = oldFact ? q('SELECT id, content, status FROM fact WHERE id = ?', oldFact.id)[0] : null
const oldFactEv = oldFact ? evidence(oldFact.id) : null
const oldFactRead = oldFact ? await run('memory_read', { id: oldFact.id, neighbors: 0 }) : ''
check('P587e 自动取代给旧已核验事实追加退位句时同步降为自报、重绑当前正文并留原因', supFactReceipt.includes('已标 stale') && supFactReceipt.includes('没有自动沿用') && supFactReceipt.includes('原证据等级「已核验」') && supFactReceipt.includes('现在记为「agent自报」') && oldFactNow?.status === 'stale' && oldFactNow.content.includes('（已被取代：') && oldFactEv?.grade === 'reported' && oldFactEv?.ref === '' && oldFactEv?.hash === hashOf(oldFactNow.content) && logOf(oldFact.id).at(-1)?.reason === 'content_changed' && oldFactRead.includes('证据等级：agent自报') && !oldFactRead.includes('证据记录已过期') && !oldFactRead.includes('证据等级：已核验'), JSON.stringify({ receipt: supFactReceipt.slice(-240), ev: oldFactEv, actual: oldFactNow ? hashOf(oldFactNow.content) : '' }))

const oldLessonText = 'P587 取代乙：任何回滚都先核对原始日志再重跑专项。'
await run('memory_remember', { content: oldLessonText, level: 'lesson', project: 'p587-supersede-lesson', keywords: ['p587rollback', 'p587journal', 'p587recheck'], importance: 2, evidence_level: 'verified', evidence_ref: 'P587 复盘签字 L-8' })
const oldLesson = q('SELECT id, content FROM lesson WHERE content = ?', oldLessonText)[0]
const revisedLessonText = 'P587 取代乙：回滚前先保存原始日志，修正后重跑专项并核对读数。'
const supLessonReceipt = oldLesson ? await run('memory_remember', { content: revisedLessonText, level: 'lesson', project: 'p587-supersede-lesson', keywords: ['p587rollback', 'p587journal', 'p587recheck'], importance: 2, supersedes: [oldLesson.id] }) : ''
const oldLessonNow = oldLesson ? q('SELECT id, content, status FROM lesson WHERE id = ?', oldLesson.id)[0] : null
const oldLessonEv = oldLesson ? evidence(oldLesson.id) : null
const oldLessonRead = oldLesson ? await run('memory_read', { id: oldLesson.id, neighbors: 0 }) : ''
check('P587f 教训被自动取代后按层退回待证候选，依据清空且读回不报旁路过期', supLessonReceipt.includes('已标 stale') && supLessonReceipt.includes('没有自动沿用') && supLessonReceipt.includes('原证据等级「已核验」') && supLessonReceipt.includes('现在记为「待证候选」') && oldLessonNow?.status === 'stale' && oldLessonNow.content.includes('（已被取代：') && oldLessonEv?.grade === 'candidate' && oldLessonEv?.ref === '' && oldLessonEv?.hash === hashOf(oldLessonNow.content) && logOf(oldLesson.id).at(-1)?.reason === 'content_changed' && oldLessonRead.includes('证据等级：待证候选') && !oldLessonRead.includes('证据记录已过期') && !oldLessonRead.includes('证据等级：已核验'), JSON.stringify({ receipt: supLessonReceipt.slice(-240), ev: oldLessonEv, actual: oldLessonNow ? hashOf(oldLessonNow.content) : '' }))

// P588：较短的新稿被旧教训包含时，上游合法地保留旧正文；这次没入库的纠正或证据声明不能改写旧行的可信度。
const heldOldText = 'P588 合并纠错：发布前逐项核对配置与回滚点，保留原始日志；变更后检查健康状态，失败立即回滚，不省略任何一步，也不拿旧回执替代本轮复核，并把读数写进交接记录。'
const heldShortText = 'P588 合并纠错：发布前逐项核对配置与回滚点，保留原始日志；变更后检查健康状态，失败立即回滚，不省略任何一步，也不拿旧回执替代本轮复核。'
const heldProject = 'p588-held-correction'
await run('memory_remember', { content: heldOldText, level: 'lesson', project: heldProject, keywords: ['p588check', 'p588rollback', 'p588journal'], importance: 2 })
const heldOld = q('SELECT id, content, corrected FROM lesson WHERE content = ?', heldOldText)[0]
const heldReceipt = heldOld ? await run('memory_remember', { content: heldShortText, level: 'lesson', project: heldProject, keywords: ['p588check', 'p588rollback', 'p588journal'], importance: 2, corrected: true }) : ''
const heldNow = heldOld ? q('SELECT id, content, corrected FROM lesson WHERE id = ?', heldOld.id)[0] : null
const heldEv = heldOld ? evidence(heldOld.id) : null
const heldRead = heldOld ? await run('memory_read', { id: heldOld.id, neighbors: 0 }) : ''
check('P588a 短稿的纠正没写入时，旧正文与 corrected 标记保持原样，证据仍为待证候选', heldReceipt.includes('内容没换') && heldReceipt.includes('纠正没有记到旧条目上') && heldNow?.content === heldOldText && heldNow?.corrected === 0 && heldEv?.grade === 'candidate' && heldEv?.ref === '' && heldEv?.hash === hashOf(heldOldText) && heldRead.includes('证据等级：待证候选') && !heldRead.includes('证据等级：已核验'), JSON.stringify({ receipt: heldReceipt.slice(-360), row: heldNow, ev: heldEv }))

const explicitOldText = 'P588 显式证据：变更前保存配置文件与回滚命令，执行后观察健康检查，异常立即恢复，不以口头确认代替原始记录，并把对照复测结果写进交接记录。'
const explicitShortText = 'P588 显式证据：变更前保存配置文件与回滚命令，执行后观察健康检查，异常立即恢复，不以口头确认代替原始记录，并把结果写进交接记录。'
const explicitProject = 'p588-held-explicit'
await run('memory_remember', { content: explicitOldText, level: 'lesson', project: explicitProject, keywords: ['p588config', 'p588restore', 'p588health'], importance: 2 })
const explicitOld = q('SELECT id, content, corrected FROM lesson WHERE content = ?', explicitOldText)[0]
const explicitReceipt = explicitOld ? await run('memory_remember', { content: explicitShortText, level: 'lesson', project: explicitProject, keywords: ['p588config', 'p588restore', 'p588health'], importance: 2, evidence_level: 'verified', evidence_ref: 'P588 仅复核了短稿 A-2' }) : ''
const explicitNow = explicitOld ? q('SELECT id, content, corrected FROM lesson WHERE id = ?', explicitOld.id)[0] : null
const explicitEv = explicitOld ? evidence(explicitOld.id) : null
check('P588b 显式核验的是未入库短稿时，不改写旧教训的候选等级与依据', explicitReceipt.includes('内容没换') && explicitReceipt.includes('证据等级没有改') && explicitNow?.content === explicitOldText && explicitNow?.corrected === 0 && explicitEv?.grade === 'candidate' && explicitEv?.ref === '' && explicitEv?.hash === hashOf(explicitOldText), JSON.stringify({ receipt: explicitReceipt.slice(-360), row: explicitNow, ev: explicitEv }))

const sameCorrection = heldOld ? await run('memory_remember', { content: heldOldText, level: 'lesson', project: heldProject, keywords: ['p588check', 'p588rollback', 'p588journal'], importance: 2, corrected: true }) : ''
const sameNow = heldOld ? q('SELECT id, corrected FROM lesson WHERE id = ?', heldOld.id)[0] : null
const sameEv = heldOld ? evidence(heldOld.id) : null
check('P588c 对照：原样重申同一条教训仍能记下纠正并绑定这段实际正文', sameCorrection.includes('已核验') && sameNow?.corrected === 1 && sameEv?.grade === 'verified' && sameEv?.ref.includes('corrected=true') && sameEv?.hash === hashOf(heldOldText), JSON.stringify({ receipt: sameCorrection.slice(-220), row: sameNow, ev: sameEv }))

const factCorrectionText = 'P588 事实层不接受纠正标记：这只是 agent 自报的运行读数。'
const factCorrectionReceipt = await run('memory_remember', { content: factCorrectionText, level: 'fact', project: 'p588-fact-correction', keywords: ['p588reading', 'p588fact', 'p588grade'], importance: 2, corrected: true })
const factCorrection = q('SELECT id, content FROM fact WHERE content = ?', factCorrectionText)[0]
const factCorrectionEv = factCorrection ? evidence(factCorrection.id) : null
check('P588d 纠正参数用于 fact 时上游不采纳，证据保持自报而不是已核验', factCorrectionEv?.grade === 'reported' && factCorrectionEv?.ref === '' && factCorrectionEv?.hash === hashOf(factCorrectionText) && !factCorrectionReceipt.includes('证据等级：已核验'), JSON.stringify({ receipt: factCorrectionReceipt.slice(-220), ev: factCorrectionEv }))

const oldDb = new DatabaseSync(dbFile)
try { oldDb.exec('DROP TABLE memory_evidence_log; DROP TABLE memory_evidence;') } finally { oldDb.close() }
const oldRead = await run('memory_read', { id: f1.id, neighbors: 0 })
const tablesAfterRead = q("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'memory_evidence%'")
check('E21 旧库没有证据旁表仍能读正文，只读不补建表也不冒充已核验', oldRead.includes('北港潮位仪') && !oldRead.includes('证据等级：') && tablesAfterRead.length === 0, JSON.stringify(tablesAfterRead))

const schemaR = tools.get('memory_remember')?.parameters?.properties ?? {}
const schemaU = tools.get('memory_update')?.parameters?.properties ?? {}
check('E18 工具 schema 暴露可选证据等级与依据，仍只十个工具', ['reported', 'candidate', 'verified', 'disputed'].every((g) => schemaR.evidence_level?.enum?.includes(g) && schemaU.evidence_level?.enum?.includes(g)) && !!schemaR.evidence_ref && !!schemaU.evidence_ref && tools.size === 10, [...tools.keys()].join(','))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}  ${checks - failures}/${checks}`)
try { rmSync(home, { recursive: true, force: true }); rmSync(stubDir, { recursive: true, force: true }) } catch {}
process.exit(failures === 0 ? 0 : 1)
