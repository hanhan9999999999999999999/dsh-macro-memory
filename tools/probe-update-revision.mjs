import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const { listRevisions, revisionCount, revisionRecord } = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)
const { slotsOf } = await import(pathToFileURL(join(root, 'lib', 'macro', 'slots.js')).href)
const { importJsonl } = await import(pathToFileURL(join(root, 'lib', 'macro', 'portability.js')).href)
const { readExpiry } = await import(pathToFileURL(join(root, 'lib', 'macro', 'expiry.js')).href)
const { readEvidence } = await import(pathToFileURL(join(root, 'lib', 'macro', 'assurance.js')).href)

let pass = 0
const fails = []
const check = (cond, name, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${name}`) }
  else { fails.push(name); console.log(`FAIL ${name}${detail ? ` ${detail}` : ''}`) }
}
const idOf = (text) => String(text ?? '').match(/\b[0-9a-z][0-9a-z-]{20,}\b/i)?.[0] ?? ''
const home = mkdtempSync(join(tmpdir(), 'probe-update-revision-'))
const priorDshHome = process.env.DSH_HOME
process.env.DSH_HOME = home
const ws = join(home, 'ws')
mkdirSync(join(ws, '.dsh-meow'), { recursive: true })
const dbPath = join(ws, '.dsh-meow', 'memory.db')
let eng
try {
  eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'update-revision', sessionId: 'update-revision' }
  const call = async (name, args) => String((await eng.call(name, args, exec))?.text ?? '')
  const remember = (content, project, keywords) => call('memory_remember', { content, project, keywords, importance: 2 })
  const readAll = (sql, ...params) => {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try { return db.prepare(sql).all(...params) } finally { db.close() }
  }
  const stored = (id, table = 'fact') => readAll(`SELECT content FROM ${table} WHERE id = ?`, id)[0]?.content

  const oldText = '版本 0.1.0 的做法：旧版字段保留。'
  const newText = '版本 0.2.0 的做法：新版字段保留。'
  const seeded = await remember(oldText, 'p589-split', ['版本', '并存'])
  const oldId = idOf(seeded)
  check(oldId !== '' && stored(oldId) === oldText, 'P589a 版本并存夹具先落一条旧版事实', seeded.slice(0, 120))
  const splitReply = await call('memory_update', { id: oldId, content: newText })
  const p589Rows = readAll('SELECT id, content FROM fact WHERE project = ?', 'p589-split')
  const newId = p589Rows.find((row) => row.content === newText)?.id ?? ''
  check(splitReply.includes('版本并存') && oldId !== '' && newId !== '' && newId !== oldId, 'P589b 版本号变更由上游另存新条', splitReply.slice(0, 180))
  check(stored(oldId) === oldText, 'P589c 版本并存不覆盖旧条正文')
  check(revisionCount({ workspace: ws, dir: '.dsh-meow', id: oldId }) === 0, 'P589d 没被改写的老条不留底', `old=${revisionCount({ workspace: ws, dir: '.dsh-meow', id: oldId })}`)
  check(revisionCount({ workspace: ws, dir: '.dsh-meow', id: newId }) === 0, 'P589e 上游直接新建的新条不继承一份假留底', `new=${revisionCount({ workspace: ws, dir: '.dsh-meow', id: newId })}`)
  check(!/留底了|退 \d+ 版/.test(splitReply), 'P589f 版本并存回执不声称旧条可退或新条已有留底', splitReply.slice(0, 320))
  const splitRestore = await call('memory_update', { id: newId, restore: 1 })
  check(splitRestore.includes('没有第 1 版可退') || splitRestore.includes('只留了 0 版底'), 'P589g 新条 restore:1 如实说没有可退版本', splitRestore.slice(0, 160))

  const failOld = 'P589 失败注入：旧正文保持原样，核对留底不能凭空增长。'
  const failNew = 'P589 失败注入改后正文：这次更新应当被测试触发器拒绝，旧正文与旁表都保持原样。'
  const failSeed = await remember(failOld, 'p589-fail', ['失败注入', '留底'])
  const failId = idOf(failSeed)
  check(failId !== '' && stored(failId) === failOld, 'P589h 失败注入夹具先写入可识别的旧正文', failSeed.slice(0, 120))
  const triggerDb = new DatabaseSync(dbPath)
  try {
    triggerDb.exec("CREATE TRIGGER p589_refuse BEFORE UPDATE ON fact WHEN NEW.content LIKE 'P589 失败注入改后正文%' BEGIN SELECT RAISE(ABORT, 'fixture forced refusal'); END")
  } finally { triggerDb.close() }
  let failure = ''
  try { failure = await call('memory_update', { id: failId, content: failNew }) }
  catch (error) { failure = `THREW ${error instanceof Error ? error.message : String(error)}` }
  check(failure !== '', 'P589i 数据库拒绝写入时调用方明确收到失败或异常', failure.slice(0, 160))
  check(stored(failId) === failOld, 'P589j 写入被拒后数据库仍是旧正文', String(stored(failId)).slice(0, 120))
  const orphan = listRevisions({ workspace: ws, dir: '.dsh-meow', id: failId })
  check(orphan.length === 0 && revisionCount({ workspace: ws, dir: '.dsh-meow', id: failId }) === 0, 'P589k 写入失败不留无法对应改写的假旧版', JSON.stringify(orphan).slice(0, 180))
  const failedRestore = await call('memory_update', { id: failId, restore: 1 })
  check(failedRestore.includes('没有第 1 版可退') || failedRestore.includes('只留了 0 版底'), 'P589l 失败之后 restore:1 不提供一个假退路', failedRestore.slice(0, 160))

  const goodOld = 'P589 正对照：旧正文在正常改写前完整留底。'
  const goodNew = 'P589 正对照：正常改写后旧正文应当恰好留底一版。'
  const goodSeed = await remember(goodOld, 'p589-ok', ['正对照', '留底'])
  const goodId = idOf(goodSeed)
  const goodReply = await call('memory_update', { id: goodId, content: goodNew })
  const goodVersions = listRevisions({ workspace: ws, dir: '.dsh-meow', id: goodId })
  check(stored(goodId) === goodNew && revisionCount({ workspace: ws, dir: '.dsh-meow', id: goodId }) === 1 && goodVersions[0]?.bytes === goodOld.length && goodReply.includes('留底了') && !goodReply.includes('没有可退'), 'P589m 正对照：真正就地改写仍先留旧正文一版并如实回执', `${JSON.stringify(goodVersions).slice(0, 140)} :: ${goodReply.slice(0, 220)}`)

  const p590Old = '小王 昨天 把旧构建脚本从 npm 换成了 yarn，因为旧缓存总是冲突'
  const p590New = '小李 今天 把发布脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
  const p590Before = slotsOf(p590Old)
  const p590After = slotsOf(p590New)
  check(p590Before !== null && p590After !== null && p590Before.subject === '小王' && p590After.subject === '小李', 'P590a 槽位夹具：首尾带空白的写入前后都能切出不同解读')
  const p590Seed = await remember(p590Old, 'p590-persisted', ['落库正文', '槽位', '指纹', '首尾空白'])
  const p590Id = idOf(p590Seed)
  const p590Reply = await call('memory_update', { id: p590Id, content: `  \n${p590New}\n   ` })
  const p590Slots = () => readAll('SELECT subject, conclusion FROM memory_slots WHERE memory_id = ?', p590Id)
  const p590Read = await call('memory_read', { id: p590Id, neighbors: 0, budget: 2000 })
  check(stored(p590Id) === p590New, 'P590b 对照：上游落库的是去掉首尾空白后的新正文', JSON.stringify(stored(p590Id)))
  check(revisionCount({ workspace: ws, dir: '.dsh-meow', id: p590Id }) === 1 && revisionRecord({ workspace: ws, dir: '.dsh-meow', id: p590Id, back: 1 })?.content === p590Old, 'P590c 成功就地改写仍留底旧正文，P589 不因输入带空白而改变', JSON.stringify({ count: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p590Id }), saved: revisionRecord({ workspace: ws, dir: '.dsh-meow', id: p590Id, back: 1 })?.content }))
  check(p590Reply.includes('槽位：') && p590Reply.includes('主体 小李') && p590Reply.includes('结论 锁文件总是冲突'), 'P590d 带首尾空白写入成功后，回执给出的是实际落库新正文的槽位', JSON.stringify(p590Reply.split('\n').filter((l) => /槽位|留底|指纹/.test(l))))
  check(p590Slots().length === 1 && p590Slots()[0].subject === '小李' && p590Slots()[0].conclusion === '锁文件总是冲突', 'P590e memory_slots 随实际落库正文更新，不保留旧解读', JSON.stringify(p590Slots()))
  check(p590Read.includes('槽位：主体 小李') && p590Read.includes('结论 锁文件总是冲突') && !p590Read.includes('结论 旧缓存总是冲突'), 'P590f memory_read 展示的槽位与实际落库正文一致', JSON.stringify(p590Read.split('\n').filter((l) => /槽位|指纹/.test(l))))
  check(/正文指纹 [0-9a-f]{12}（与宏层写入时一致）/.test(p590Read) && !p590Read.includes('正文指纹对不上'), 'P590g 指纹按实际落库正文记录，读回不报“被改过”', JSON.stringify(p590Read.split('\n').filter((l) => /指纹/.test(l))))

  const p590PatchOld = '小周 今天 把缓存目录从 /tmp 换到 /var/cache，因为旧目录总会清理失败'
  const p590PatchNew = '小周 今天 把缓存目录从 /tmp 换到 /var/cache，因为新目录从未出现清理失败'
  const p590PatchSeed = await remember(p590PatchOld, 'p590-patch', ['局部修改', '槽位', '指纹', '尾部空白'])
  const p590PatchId = idOf(p590PatchSeed)
  const p590PatchReply = await call('memory_update', { id: p590PatchId, patch: [{ find: '旧目录总会清理失败', replace: '新目录从未出现清理失败   ' }] })
  check(stored(p590PatchId) === p590PatchNew, 'P590h 对照：局部 patch 的替换尾部空白同样由上游落库时去掉', JSON.stringify(stored(p590PatchId)))
  check(p590PatchReply.includes('槽位：') && p590PatchReply.includes('结论 新目录从未出现清理失败') && !p590PatchReply.includes('结论 旧目录总会清理失败'), 'P590i 局部 patch 的结果也按实际落库正文更新槽位，不沿用旧结论', JSON.stringify(p590PatchReply.split('\n').filter((l) => /槽位|留底|指纹/.test(l))))
  const p590PatchSlots = readAll('SELECT subject, conclusion FROM memory_slots WHERE memory_id = ?', p590PatchId)
  check(p590PatchSlots.length === 1 && p590PatchSlots[0].conclusion === '新目录从未出现清理失败', 'P590j 局部 patch 后槽位表里是新结论', JSON.stringify(p590PatchSlots))

  // P591：上游先 trim 再落库，守卫、旧文案比较、留底和证据必须拿同一份「实际会落库的正文」判断。
  const p591Fact = 'P591 规范化对照：旧读数已经校准。'
  const p591FactId = idOf(await remember(p591Fact, 'p591-normalize', ['规范化', '对照', '尾随空白']))
  const factStamp = () => readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591FactId)[0]
  const p591FactBefore = factStamp()
  const p591FactReply = await call('memory_update', { id: p591FactId, content: `  \n${p591Fact}\t   ` })
  const p591FactAfter = factStamp()
  check(p591FactReply.includes('这次没改') && p591FactAfter?.content === p591FactBefore?.content && p591FactAfter?.updated_at === p591FactBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591FactId }) === 0, 'P591a 整段正文只多首尾空白，规范化后没改：不写库、不拨更新时间、不留假版本', JSON.stringify({ reply: p591FactReply.slice(0, 200), before: p591FactBefore, after: p591FactAfter, revisions: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591FactId }) }))

  const p591PatchBefore = factStamp()
  const p591PatchReply = await call('memory_update', { id: p591FactId, patch: [{ find: '已经校准。', replace: '已经校准。   \n ' }] })
  const p591PatchAfter = factStamp()
  check(p591PatchReply.includes('这次没改') && p591PatchAfter?.content === p591PatchBefore?.content && p591PatchAfter?.updated_at === p591PatchBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591FactId }) === 0, 'P591b 局部替换的结果只有尾随空白：同样当无改动，不生成可退的重复旧版', JSON.stringify({ reply: p591PatchReply.slice(0, 200), before: p591PatchBefore, after: p591PatchAfter, revisions: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591FactId }) }))

  const p591Long = 'P591 防误删：这是一条超过四十字的运维事实，包含交接步骤、原始日志、回滚检查、健康读数以及复核记录，任何压缩都不能把关键约束删掉。'
  const p591Short = '只留一小段。'
  const p591DirectId = idOf(await remember(p591Long, 'p591-shrink', ['防误删', '整段', '首尾空白']))
  const p591DirectBefore = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591DirectId)[0]
  const p591DirectReply = await call('memory_update', { id: p591DirectId, content: p591Short + ' '.repeat(240) })
  const p591DirectAfter = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591DirectId)[0]
  check(p591DirectReply.includes('这次没改') && p591DirectReply.includes('少了') && p591DirectAfter?.content === p591Long && p591DirectAfter?.updated_at === p591DirectBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591DirectId }) === 0, 'P591c 整段换短稿再用尾随空白垫长，不能穿过防误删闸门', JSON.stringify({ reply: p591DirectReply.slice(0, 240), before: p591DirectBefore, after: p591DirectAfter }))

  const p591PatchGuardId = idOf(await remember(p591Long, 'p591-shrink-patch', ['防误删', '局部', '尾随空白']))
  const p591PatchGuardBefore = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591PatchGuardId)[0]
  const p591PatchGuardReply = await call('memory_update', { id: p591PatchGuardId, patch: [{ find: p591Long, replace: p591Short + '\n'.repeat(80) }] })
  const p591PatchGuardAfter = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591PatchGuardId)[0]
  check(p591PatchGuardReply.includes('这次没改') && p591PatchGuardReply.includes('少了') && p591PatchGuardAfter?.content === p591Long && p591PatchGuardAfter?.updated_at === p591PatchGuardBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591PatchGuardId }) === 0, 'P591d 局部替换把整段砍短再用换行垫长，同样受防误删闸门保护', JSON.stringify({ reply: p591PatchGuardReply.slice(0, 240), before: p591PatchGuardBefore, after: p591PatchGuardAfter }))

  const p591EvBefore = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591DirectId)[0]
  const p591EvReply = await call('memory_update', { id: p591DirectId, content: ` ${p591Long}\n`, evidence_level: 'verified', evidence_ref: 'P591 独立复核读数 B-9' })
  const p591EvRow = readAll('SELECT grade, ref FROM memory_evidence WHERE memory_id = ?', p591DirectId)[0]
  const p591EvLog = readAll('SELECT reason FROM memory_evidence_log WHERE memory_id = ? ORDER BY id DESC LIMIT 1', p591DirectId)[0]
  const p591EvFact = readAll('SELECT content, updated_at FROM fact WHERE id = ?', p591DirectId)[0]
  check(p591EvReply.includes('只更新了宏层证据等级') && p591EvRow?.grade === 'verified' && p591EvRow?.ref === 'P591 独立复核读数 B-9' && p591EvLog?.reason === 'update' && p591EvFact?.content === p591Long && p591EvFact?.updated_at === p591EvBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p591DirectId }) === 0, 'P591e 正文实际没变但显式附新依据：只更新证据旁表，不声称重写正文或留假版本', JSON.stringify({ reply: p591EvReply.slice(0, 260), ev: p591EvRow, log: p591EvLog, before: p591EvBefore, after: p591EvFact }))
  // P592：正文没变只该省掉文字重写，同一调用里的状态、归属等修改仍须交给上游处理。
  const p592Same = 'P592 合并更新对照：旧条目正文保持不变。'
  const p592StatusId = idOf(await remember(p592Same, 'p592-status', ['合并更新', '状态']))
  const p592StatusReply = await call('memory_update', { id: p592StatusId, content: p592Same, status: 'stale' })
  const p592StatusRow = readAll('SELECT content, status FROM fact WHERE id = ?', p592StatusId)[0]
  check(p592StatusRow?.status === 'stale' && p592StatusRow?.content === p592Same && !p592StatusReply.includes('这次没改'), 'P592a 相同正文搭 status：状态真的更新，不因正文无改动丢掉状态字段', JSON.stringify({ reply: p592StatusReply.slice(0, 220), row: p592StatusRow }))

  const p592ProjectText = 'P592 归属对照：这条只迁移项目，正文不变。'
  const p592PaddedId = idOf(await remember(p592ProjectText, 'p592-project-old', ['合并更新', '项目']))
  const p592PaddedBefore = readAll('SELECT content, project, updated_at FROM fact WHERE id = ?', p592PaddedId)[0]
  const p592PaddedReply = await call('memory_update', { id: p592PaddedId, content: ` \n${p592ProjectText}\t `, project: 'p592-project-new' })
  const p592PaddedAfter = readAll('SELECT content, project, updated_at FROM fact WHERE id = ?', p592PaddedId)[0]
  check(p592PaddedAfter?.project === 'p592-project-new' && p592PaddedAfter?.content === p592PaddedBefore?.content && p592PaddedAfter?.updated_at !== p592PaddedBefore?.updated_at && !p592PaddedReply.includes('这次没改'), 'P592b 仅多空白的相同正文搭 project：仍执行项目迁移，正文保持原值', JSON.stringify({ reply: p592PaddedReply.slice(0, 220), before: p592PaddedBefore, after: p592PaddedAfter }))

  const p592MetaText = 'P592 元数据对照：重要性提高，关键词重新标记。'
  const p592MetaId = idOf(await remember(p592MetaText, 'p592-meta', ['合并更新', '元数据']))
  const p592MetaReply = await call('memory_update', { id: p592MetaId, content: p592MetaText, importance: 4, keywords: ['合并更新', '元数据', '保留'] })
  const p592MetaRow = readAll('SELECT content, importance, keywords FROM fact WHERE id = ?', p592MetaId)[0]
  check(p592MetaRow?.importance === 4 && String(p592MetaRow?.keywords ?? '').includes('保留') && !p592MetaReply.includes('这次没改'), 'P592c 正文相同搭重要性和关键词：两项都随同一次调用生效', JSON.stringify({ reply: p592MetaReply.slice(0, 220), row: p592MetaRow }))

  const p592EvText = 'P592 证据对照：正文保留，状态归档并附上新的核验记录。'
  const p592EvId = idOf(await remember(p592EvText, 'p592-evidence', ['合并更新', '证据']))
  const p592EvReply = await call('memory_update', { id: p592EvId, content: ` ${p592EvText}\n`, status: 'archived', evidence_level: 'verified', evidence_ref: 'P592 同行复核记录 C-3' })
  const p592EvRow = readAll('SELECT content, status FROM fact WHERE id = ?', p592EvId)[0]
  const p592EvGrade = readAll('SELECT grade, ref FROM memory_evidence WHERE memory_id = ?', p592EvId)[0]
  check(p592EvRow?.status === 'archived' && p592EvRow?.content === p592EvText && p592EvGrade?.grade === 'verified' && p592EvGrade?.ref === 'P592 同行复核记录 C-3' && !p592EvReply.includes('只更新了宏层证据等级'), 'P592d 相同正文搭显式证据和 status：证据与状态都生效，不提前返回只记证据', JSON.stringify({ reply: p592EvReply.slice(0, 300), row: p592EvRow, evidence: p592EvGrade }))

  const p592RepeatText = 'P592 重复对照：请求值与库里每一项相同。'
  const p592RepeatId = idOf(await remember(p592RepeatText, 'p592-repeat', ['合并更新', '重复']))
  const p592RepeatBefore = readAll('SELECT content, status, updated_at FROM fact WHERE id = ?', p592RepeatId)[0]
  const p592RepeatReply = await call('memory_update', { id: p592RepeatId, content: p592RepeatText, status: 'active' })
  const p592RepeatAfter = readAll('SELECT content, status, updated_at FROM fact WHERE id = ?', p592RepeatId)[0]
  check(p592RepeatAfter?.updated_at === p592RepeatBefore?.updated_at && p592RepeatAfter?.status === 'active' && p592RepeatReply.includes('这次没改'), 'P592e 对照：正文与状态都已是请求值时不写库、不拨更新时间，仍如实说没改', JSON.stringify({ reply: p592RepeatReply.slice(0, 220), before: p592RepeatBefore, after: p592RepeatAfter }))

  const p592EvidenceOnlyText = 'P592 仅证据对照：正文不变，只补一份核验。'
  const p592EvidenceOnlyId = idOf(await remember(p592EvidenceOnlyText, 'p592-evidence-only', ['合并更新', '仅证据']))
  const p592EvidenceOnlyReply = await call('memory_update', { id: p592EvidenceOnlyId, content: `  ${p592EvidenceOnlyText}\t`, evidence_level: 'verified', evidence_ref: 'P592 仅证据复核 D-4' })
  const p592EvidenceOnlyGrade = readAll('SELECT grade, ref FROM memory_evidence WHERE memory_id = ?', p592EvidenceOnlyId)[0]
  check(p592EvidenceOnlyGrade?.grade === 'verified' && p592EvidenceOnlyGrade?.ref === 'P592 仅证据复核 D-4' && p592EvidenceOnlyReply.includes('只更新了宏层证据等级'), 'P592f 对照：相同正文只搭证据且无其他字段，保留只更新证据的回执', JSON.stringify({ reply: p592EvidenceOnlyReply.slice(0, 240), evidence: p592EvidenceOnlyGrade }))

  const p592LinkText = 'P592 关联对照：正文不变，同一次调用补一条邻居边。'
  const p592LinkId = idOf(await remember(p592LinkText, 'p592-link-source', ['合并更新', '关联']))
  const p592LinkTargetId = idOf(await remember('P592 关联目标：被同一调用的 links 指向。', 'p592-link-target', ['合并更新', '目标']))
  const p592LinkReply = await call('memory_update', { id: p592LinkId, content: p592LinkText, links: [p592LinkTargetId] })
  const p592LinkRow = readAll('SELECT content FROM fact WHERE id = ?', p592LinkId)[0]
  const p592Queued = readFileSync(join(home, 'macro-memory', 'pending-links.jsonl'), 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line)).some((entry) => entry.a === p592LinkId && entry.b === p592LinkTargetId)
  check(p592LinkRow?.content === p592LinkText && p592Queued && p592LinkReply.includes('关联已排队 1 条') && !p592LinkReply.includes('这次没改'), 'P592g 相同正文搭 links：关联旁表照常写入，正文不变也能连邻居', JSON.stringify({ reply: p592LinkReply.slice(0, 300), row: p592LinkRow, queued: p592Queued }))
  // P593：P592 放行的元数据更新不是正文重写。槽位/指纹与到期推导不能因同文回显被再次触发。
  const p593SlotsText = '小李 今天 把发布脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
  const p593SlotsId = idOf(await remember(p593SlotsText, 'p593-metadata-slots', ['P593', '元数据', '槽位', '指纹']))
  const p593SlotsRow = () => readAll('SELECT content, status, updated_at FROM fact WHERE id = ?', p593SlotsId)[0]
  const p593SlotSidecar = () => readAll('SELECT subject, conclusion, saved_at FROM memory_slots WHERE memory_id = ?', p593SlotsId)[0]
  const p593AnchorSidecar = () => readAll('SELECT hash, saved_at FROM memory_anchors WHERE memory_id = ?', p593SlotsId)[0]
  await new Promise((resolve) => setTimeout(resolve, 25))
  const p593SlotsBefore = p593SlotsRow()
  const p593SlotBefore = p593SlotSidecar()
  const p593AnchorBefore = p593AnchorSidecar()
  const p593RevBefore = revisionCount({ workspace: ws, dir: '.dsh-meow', id: p593SlotsId })
  const p593SlotsReply = await call('memory_update', { id: p593SlotsId, content: ` \n${p593SlotsText}\t `, status: 'stale' })
  const p593SlotsAfter = p593SlotsRow()
  const p593SlotAfter = p593SlotSidecar()
  const p593AnchorAfter = p593AnchorSidecar()
  check(p593SlotBefore?.subject === '小李' && p593AnchorBefore?.hash && p593SlotsAfter?.status === 'stale' && p593SlotsAfter?.content === p593SlotsBefore?.content && p593SlotsAfter?.updated_at !== p593SlotsBefore?.updated_at && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p593SlotsId }) === p593RevBefore, 'P593a 同文回显搭 status 仍更新元数据：库内状态变了，正文与版本史不变', JSON.stringify({ reply: p593SlotsReply.slice(0, 380), before: p593SlotsBefore, after: p593SlotsAfter, slotBefore: p593SlotBefore, anchorBefore: p593AnchorBefore, revisionsBefore: p593RevBefore, revisionsAfter: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p593SlotsId }) }))
  check(!/正文改了|槽位跟着重算|槽位已清掉/.test(p593SlotsReply), 'P593b 元数据更新回执不声称正文改了或槽位重算', JSON.stringify({ reply: p593SlotsReply.slice(0, 420), sidecar: p593SlotAfter }))
  check(p593SlotAfter?.saved_at === p593SlotBefore?.saved_at && p593AnchorAfter?.saved_at === p593AnchorBefore?.saved_at && p593AnchorAfter?.hash === p593AnchorBefore?.hash, 'P593c 同文元数据更新不重写槽位或刷新正文指纹时间', JSON.stringify({ slotBefore: p593SlotBefore, slotAfter: p593SlotAfter, anchorBefore: p593AnchorBefore, anchorAfter: p593AnchorAfter }))

  const p593ExpiryText = 'P593 到期对照：2026-12-31 到期，要交发布验收报告。'
  const p593ExpiryId = idOf(await remember(p593ExpiryText, 'p593-metadata-expiry', ['P593', '到期提醒', '发布验收']))
  const p593ExpiryOf = () => readAll('SELECT expires_at, source, saved_at FROM memory_expiry WHERE memory_id = ?', p593ExpiryId)[0]
  const p593ExpirySeeded = p593ExpiryOf()
  const p593ExpiryClearedReply = await call('memory_update', { id: p593ExpiryId, expires_hint: 'none' })
  const p593ExpiryCleared = p593ExpiryOf()
  check(p593ExpirySeeded?.source === 'inferred' && p593ExpiryCleared === undefined && p593ExpiryClearedReply.includes('已清除'), 'P593d 到期对照夹具：先由正文认出提醒，再由调用方明确清除', JSON.stringify({ seeded: p593ExpirySeeded, cleared: p593ExpiryCleared, reply: p593ExpiryClearedReply.slice(0, 220) }))
  await new Promise((resolve) => setTimeout(resolve, 25))
  const p593ExpiryBefore = readAll('SELECT content, importance, updated_at FROM fact WHERE id = ?', p593ExpiryId)[0]
  const p593ExpiryReply = await call('memory_update', { id: p593ExpiryId, content: `  ${p593ExpiryText}\n`, importance: 4 })
  const p593ExpiryAfter = p593ExpiryOf()
  const p593ExpiryRowAfter = readAll('SELECT content, importance, updated_at FROM fact WHERE id = ?', p593ExpiryId)[0]
  check(p593ExpiryRowAfter?.importance === 4 && p593ExpiryRowAfter?.content === p593ExpiryText && p593ExpiryRowAfter?.updated_at !== p593ExpiryBefore?.updated_at, 'P593e 对照前提：正文未变但 importance 是真实元数据写入', JSON.stringify({ reply: p593ExpiryReply.slice(0, 300), before: p593ExpiryBefore, after: p593ExpiryRowAfter }))
  check(p593ExpiryAfter === undefined && !p593ExpiryReply.includes('记下到期时间'), 'P593f 已清除的到期提醒不因同文元数据更新被重新推断或恢复', JSON.stringify({ expiry: p593ExpiryAfter ?? null, reply: p593ExpiryReply.slice(0, 380) }))
  // P594：上游会规范化 project/importance/keywords/goal。请求归一后等于库里现值时，不能把重复赋值当成真实更新。
  const tick = () => new Promise((resolve) => setTimeout(resolve, 15))
  const p594Fact = (id) => readAll('SELECT content, status, project, importance, keywords, updated_at FROM fact WHERE id = ?', id)[0]
  const p594Kw = (id, table = 'fact') => JSON.parse(String(readAll(`SELECT keywords FROM ${table} WHERE id = ?`, id)[0]?.keywords ?? '[]'))
  const p594AId = idOf(await remember('P594 项目同值：仍是这个项目，不该再拨一次更新时间。', 'p594-project-same', ['P594', '项目同值']))
  await tick()
  const p594ABefore = p594Fact(p594AId)
  const p594AReply = await call('memory_update', { id: p594AId, project: 'p594-project-same' })
  const p594AAfter = p594Fact(p594AId)
  check(p594ABefore?.project === 'p594-project-same' && p594AAfter?.project === p594ABefore?.project && p594AAfter?.updated_at === p594ABefore?.updated_at && p594AReply.includes('这次没改') && !p594AReply.includes('✅ 已更新'), 'P594a 项目归属完全同值：不写库、不拨 updated_at，也不回执已更新', JSON.stringify({ reply: p594AReply.slice(0, 260), before: p594ABefore, after: p594AAfter }))

  const p594BId = idOf(await remember('P594 项目别名：书写变体归一到已存项目后没有变化。', 'p594-alias-case', ['P594', '项目归一']))
  await tick()
  const p594BBefore = p594Fact(p594BId)
  const p594BReply = await call('memory_update', { id: p594BId, project: ' P594_ALIAS_CASE ' })
  const p594BAfter = p594Fact(p594BId)
  check(p594BAfter?.project === p594BBefore?.project && p594BAfter?.updated_at === p594BBefore?.updated_at && p594BReply.includes('这次没改') && !p594BReply.includes('✅ 已更新') && !p594BReply.includes('项目名已归一'), 'P594b 项目别名归一后仍是库里的写法：不重复写，也不补一条并未发生的归一说明', JSON.stringify({ reply: p594BReply.slice(0, 260), before: p594BBefore, after: p594BAfter }))

  const p594CId = idOf(await remember('P594 重要性同值：已经是 2，再给 2 不算调整。', 'p594-importance-same', ['P594', '重要性同值']))
  await tick()
  const p594CBefore = p594Fact(p594CId)
  const p594CReply = await call('memory_update', { id: p594CId, importance: 2 })
  const p594CAfter = p594Fact(p594CId)
  check(p594CAfter?.importance === 2 && p594CAfter?.updated_at === p594CBefore?.updated_at && p594CReply.includes('这次没改') && !p594CReply.includes('✅ 已更新'), 'P594c importance 与现值相同：不写库、不拨更新时间', JSON.stringify({ reply: p594CReply.slice(0, 260), before: p594CBefore, after: p594CAfter }))

  const p594DId = idOf(await remember('P594 关键词规范化：空白与分隔符归一后跟原来一致。', 'p594-keywords-same', ['alpha', 'beta']))
  await tick()
  const p594DBefore = p594Fact(p594DId)
  const p594DReply = await call('memory_update', { id: p594DId, keywords: [' alpha ', 'beta\n'] })
  const p594DAfter = p594Fact(p594DId)
  check(JSON.stringify(p594Kw(p594DId)) === JSON.stringify(['alpha', 'beta']) && p594DAfter?.updated_at === p594DBefore?.updated_at && p594DReply.includes('这次没改') && !p594DReply.includes('✅ 已更新'), 'P594d 关键词经 trim/分隔符归一后次序和内容都没变：不写库、不拨更新时间', JSON.stringify({ reply: p594DReply.slice(0, 260), before: p594DBefore, keywords: p594Kw(p594DId), after: p594DAfter }))

  const p594BaseKw = Array.from({ length: 24 }, (_, i) => `p594kw${String(i + 1).padStart(2, '0')}`)
  const p594EId = idOf(await remember('P594 关键词上限：第 24 个之后的新词没有进入有效补丁。', 'p594-keywords-cap', p594BaseKw))
  await tick()
  const p594EBefore = p594Fact(p594EId)
  const p594EReply = await call('memory_update', { id: p594EId, keywords: [...p594BaseKw.map((k) => ` ${k} `), 'p594kw25', 'p594kw26'] })
  const p594EAfter = p594Fact(p594EId)
  check(JSON.stringify(p594Kw(p594EId)) === JSON.stringify(p594BaseKw) && p594EAfter?.updated_at === p594EBefore?.updated_at && p594EReply.includes('这次没改') && !p594EReply.includes('✅ 已更新'), 'P594e 超过 24 个的新词会被上游截掉，归一后的有效关键词完全同值时不空写', JSON.stringify({ reply: p594EReply.slice(0, 260), before: p594EBefore, count: p594Kw(p594EId).length, after: p594EAfter }))

  const p594FId = idOf(await call('memory_remember', { content: 'P594 目标同值：发布验收的目标句保留，不重复写。', level: 'topic', project: 'p594-goal-same', keywords: ['P594', '目标同值'], importance: 2, goal: '发布验收' }))
  await tick()
  const p594FTopic = () => readAll('SELECT goal, updated_at FROM topic WHERE id = ?', p594FId)[0]
  const p594FBefore = p594FTopic()
  const p594FReply = await call('memory_update', { id: p594FId, goal: '  发布验收  ' })
  const p594FAfter = p594FTopic()
  check(p594FBefore?.goal === '发布验收' && p594FAfter?.goal === p594FBefore?.goal && p594FAfter?.updated_at === p594FBefore?.updated_at && p594FReply.includes('这次没改') && !p594FReply.includes('✅ 已更新'), 'P594f topic 目标句去首尾空白后同值：不改库、不拨更新时间', JSON.stringify({ reply: p594FReply.slice(0, 260), before: p594FBefore, after: p594FAfter }))

  const p594GId = idOf(await remember('P594 清除归属：第一次真正清空，重复清除不该再算一次改动。', 'p594-clear-project', ['P594', '清空归属']))
  await tick()
  const p594GBefore = p594Fact(p594GId)
  const p594GClear = await call('memory_update', { id: p594GId, project: '   ' })
  const p594GCleared = p594Fact(p594GId)
  await tick()
  const p594GRepeat = await call('memory_update', { id: p594GId, project: ' \n ' })
  const p594GAfter = p594Fact(p594GId)
  check(p594GCleared?.project === null && p594GCleared?.updated_at !== p594GBefore?.updated_at && p594GAfter?.project === null && p594GAfter?.updated_at === p594GCleared?.updated_at && p594GRepeat.includes('这次没改') && !p594GRepeat.includes('✅ 已更新'), 'P594g 归属为空时再次清空：第一次是真改，第二次不写库也不拨更新时间', JSON.stringify({ clear: p594GClear.slice(0, 180), repeat: p594GRepeat.slice(0, 220), before: p594GBefore, cleared: p594GCleared, after: p594GAfter }))

  const p594HId = idOf(await remember('P594 混合更新：只有状态和重要性真的变，同值字段不该混进已更新列表。', 'p594-mixed', ['mix-a', 'mix-b']))
  await tick()
  const p594HBefore = p594Fact(p594HId)
  const p594HReply = await call('memory_update', { id: p594HId, project: 'p594-mixed', importance: 4, keywords: [' mix-a ', 'mix-b\n'], status: 'stale' })
  const p594HAfter = p594Fact(p594HId)
  check(p594HAfter?.status === 'stale' && p594HAfter?.importance === 4 && p594HAfter?.updated_at !== p594HBefore?.updated_at && p594HAfter?.project === p594HBefore?.project && JSON.stringify(p594Kw(p594HId)) === JSON.stringify(['mix-a', 'mix-b']) && p594HReply.includes('status') && p594HReply.includes('importance') && !p594HReply.includes('project') && !p594HReply.includes('keywords'), 'P594h 同一调用混有真实状态/重要性修改和同值项目/关键词：只写并只报真实变化的两项', JSON.stringify({ reply: p594HReply.slice(0, 300), before: p594HBefore, after: p594HAfter }))

  const p594IText = 'P594 同文同行：正文和元数据都保持原样，不能靠回显拨动更新时间。'
  const p594IId = idOf(await remember(p594IText, 'p594-holo-same', ['keep-a', 'keep-b']))
  await tick()
  const p594IBefore = p594Fact(p594IId)
  const p594IReply = await call('memory_update', { id: p594IId, content: p594IText, status: 'active', project: 'p594-holo-same', importance: 2, keywords: ['keep-a', 'keep-b'] })
  const p594IAfter = p594Fact(p594IId)
  check(p594IAfter?.updated_at === p594IBefore?.updated_at && p594IAfter?.content === p594IText && p594IReply.includes('这次没改') && !p594IReply.includes('✅ 已更新'), 'P594i 同正文加全部同值元数据：不写库、不拨更新时间，如实说没改', JSON.stringify({ reply: p594IReply.slice(0, 300), before: p594IBefore, after: p594IAfter }))

  const p594JId = idOf(await remember('P594 同值元数据加新证据：库字段不写，证据旁表仍要更新。', 'p594-evidence-only', ['P594', '证据同值']))
  await tick()
  const p594JBefore = p594Fact(p594JId)
  const p594JReply = await call('memory_update', { id: p594JId, importance: 2, evidence_level: 'verified', evidence_ref: 'P594 独立复核读数 E-8' })
  const p594JAfter = p594Fact(p594JId)
  const p594JEv = readAll('SELECT grade, ref FROM memory_evidence WHERE memory_id = ?', p594JId)[0]
  const p594JLog = readAll('SELECT reason FROM memory_evidence_log WHERE memory_id = ? ORDER BY id DESC LIMIT 1', p594JId)[0]
  check(p594JAfter?.updated_at === p594JBefore?.updated_at && p594JEv?.grade === 'verified' && p594JEv?.ref === 'P594 独立复核读数 E-8' && p594JLog?.reason === 'update' && p594JReply.includes('证据等级') && !p594JReply.includes('✅ 已更新'), 'P594j 只给同值 importance 和显式证据：证据真的更新且记 update，行本身不写也不拨时间', JSON.stringify({ reply: p594JReply.slice(0, 320), evidence: p594JEv, log: p594JLog, before: p594JBefore, after: p594JAfter }))

  const p594KId = idOf(await remember('P594 同值元数据加新关联：库字段不写，连线照常排队。', 'p594-link-only', ['P594', '关联同值']))
  const p594KTarget = idOf(await remember('P594 关联目标：用于核对同值元数据混合更新时旁表仍工作。', 'p594-link-target', ['P594', '目标同值']))
  await tick()
  const p594KBefore = p594Fact(p594KId)
  const p594KReply = await call('memory_update', { id: p594KId, importance: 2, links: [p594KTarget] })
  const p594KAfter = p594Fact(p594KId)
  const p594KQueued = readFileSync(join(home, 'macro-memory', 'pending-links.jsonl'), 'utf8').trim().split(/\r?\n/).map((line) => JSON.parse(line)).some((entry) => entry.a === p594KId && entry.b === p594KTarget)
  check(p594KAfter?.updated_at === p594KBefore?.updated_at && p594KQueued && p594KReply.includes('关联已排队 1 条') && !p594KReply.includes('✅ 已更新'), 'P594k 只给同值 importance 和 links：关联排队，库行不写不拨时间', JSON.stringify({ reply: p594KReply.slice(0, 320), before: p594KBefore, after: p594KAfter, queued: p594KQueued }))

  const p594LId = idOf(await remember('P594 关键词顺序：顺序是有效值，交换顺序不是同值更新。', 'p594-keywords-order', ['alpha', 'beta']))
  await tick()
  const p594LBefore = p594Fact(p594LId)
  const p594LReply = await call('memory_update', { id: p594LId, keywords: ['beta', 'alpha'] })
  const p594LAfter = p594Fact(p594LId)
  check(JSON.stringify(p594Kw(p594LId)) === JSON.stringify(['beta', 'alpha']) && p594LAfter?.updated_at !== p594LBefore?.updated_at && p594LReply.includes('keywords') && !p594LReply.includes('这次没改'), 'P594l 关键词只交换顺序：归一后确实不同，仍写库并如实报告 keywords', JSON.stringify({ reply: p594LReply.slice(0, 260), before: p594LBefore, after: p594LAfter }))

  const p594MId = idOf(await remember('P594 关键词重复：上游保留重复项，多给一个重复词确实是变化。', 'p594-keywords-dupe', ['alpha', 'beta']))
  await tick()
  const p594MBefore = p594Fact(p594MId)
  const p594MReply = await call('memory_update', { id: p594MId, keywords: ['alpha', 'beta', 'beta'] })
  const p594MAfter = p594Fact(p594MId)
  check(JSON.stringify(p594Kw(p594MId)) === JSON.stringify(['alpha', 'beta', 'beta']) && p594MAfter?.updated_at !== p594MBefore?.updated_at && p594MReply.includes('keywords') && !p594MReply.includes('这次没改'), 'P594m 多一个重复关键词：保留上游不去重的语义，真实写入不误判成同值', JSON.stringify({ reply: p594MReply.slice(0, 260), before: p594MBefore, after: p594MAfter }))

  const p594NId = idOf(await call('memory_remember', { content: 'P594 目标实际修改：从发布验收改成上线验收，必须真的写进去。', level: 'topic', project: 'p594-goal-real', keywords: ['P594', '目标修改'], importance: 2, goal: '发布验收' }))
  await tick()
  const p594NTopic = () => readAll('SELECT goal, updated_at FROM topic WHERE id = ?', p594NId)[0]
  const p594NBefore = p594NTopic()
  const p594NReply = await call('memory_update', { id: p594NId, goal: ' 上线验收 ' })
  const p594NAfter = p594NTopic()
  check(p594NAfter?.goal === '上线验收' && p594NAfter?.updated_at !== p594NBefore?.updated_at && p594NReply.includes('goal') && !p594NReply.includes('这次没改'), 'P594n topic 目标句确实变了：去空白后照常写入、更新时间并回执 goal', JSON.stringify({ reply: p594NReply.slice(0, 260), before: p594NBefore, after: p594NAfter }))
  // P595：版本号不同会另存新条；调用方明确给的状态必须写到真正的新条上，不能被另存分支丢掉。
  const p595Row = (id) => {
    const row = readAll('SELECT id, content, status, importance, keywords, project, updated_at FROM fact WHERE id = ?', id)[0]
    return row ? { ...row, keywords: JSON.parse(row.keywords) } : undefined
  }
  const p595Split = async (project, oldText, newText, status, initialStatus = status ?? 'stale') => {
    const oldId = idOf(await remember(oldText, project, ['旧版词', '状态']))
    const before = p595Row(oldId)
    if (initialStatus !== 'active') await call('memory_update', { id: oldId, status: initialStatus })
    const ready = p595Row(oldId)
    const reply = await call('memory_update', { id: oldId, content: newText, ...(status === undefined ? {} : { status }) })
    const rows = readAll('SELECT id, content, status, importance, keywords, project, updated_at FROM fact WHERE project = ?', project).map((row) => ({ ...row, keywords: JSON.parse(row.keywords) }))
    return { oldId, before, ready, reply, newRow: rows.find((row) => row.id !== oldId), rows }
  }

  const p595Old = '版本 0.1.0 的发布检查：旧版逐项核对。'
  const p595New = '版本 0.2.0 的发布检查：新版逐项核对。'
  const p595Seed = await remember(p595Old, 'p595-explicit-stale', ['旧版词', '状态'])
  const p595OldId = idOf(p595Seed)
  await tick()
  const p595Before = p595Row(p595OldId)
  const p595Reply = await call('memory_update', { id: p595OldId, content: p595New, status: 'stale', importance: 4, keywords: ['新版词', '状态'] })
  const p595RowsAfter = readAll('SELECT id, content, status, importance, keywords, project, updated_at FROM fact WHERE project = ?', 'p595-explicit-stale').map((row) => ({ ...row, keywords: JSON.parse(row.keywords) }))
  const p595NewRow = p595RowsAfter.find((row) => row.id !== p595OldId)
  check(p595Before?.status === 'active' && p595Before?.content === p595Old && p595NewRow?.content === p595New && p595NewRow?.id !== p595OldId && p595Reply.includes('版本并存'), 'P595a 夹具与正对照：版本号改变确实另存新条，新正文落在新条', JSON.stringify({ reply: p595Reply.slice(0, 240), rows: p595RowsAfter }).slice(0, 600))
  check(p595NewRow?.status === 'stale', 'P595b 版本另存时调用方明确要求 stale：真正新建的新条必须是 stale', JSON.stringify({ requested: 'stale', got: p595NewRow?.status, reply: p595Reply.slice(0, 240) }))
  check(p595NewRow?.importance === 4 && JSON.stringify(p595NewRow?.keywords) === JSON.stringify(['新版词', '状态']), 'P595c 版本另存同调的重要性与关键词也要写入新条，不能只更新正文', JSON.stringify({ importance: p595NewRow?.importance, keywords: p595NewRow?.keywords }))
  check(JSON.stringify(p595Row(p595OldId)) === JSON.stringify(p595Before), 'P595d 版本另存不动旧条：正文、状态、重要性、关键词和更新时间全部保持原样', JSON.stringify({ before: p595Before, after: p595Row(p595OldId) }))

  const p595Same = await p595Split('p595-explicit-same-stale', '版本 0.1.0 的收尾清单：旧版待复核。', '版本 0.2.0 的收尾清单：新版待复核。', 'stale')
  check(p595Same.ready?.status === 'stale' && p595Same.newRow?.status === 'stale', 'P595e 旧条已经 stale、调用方又明确给 stale：新建的新版本仍须是 stale，不能因与旧条同值就被省略成默认 active', JSON.stringify({ ready: p595Same.ready?.status, got: p595Same.newRow?.status, reply: p595Same.reply.slice(0, 220) }))

  const p595Default = await p595Split('p595-default-active', '版本 0.1.0 的归档清单：旧版不活跃。', '版本 0.2.0 的归档清单：新版继续处理。')
  check(p595Default.newRow?.status === 'active' && p595Default.newRow?.importance === 2, 'P595f 未给 status 的版本另存保持原有默认 active，不擅自继承旧条的 stale', JSON.stringify({ oldBefore: p595Default.before?.status, ready: p595Default.ready?.status, got: p595Default.newRow?.status }))

  const p595Active = await p595Split('p595-explicit-active', '版本 0.1.0 的发布单：旧版已结束。', '版本 0.2.0 的发布单：新版开始交付。', 'active', 'stale')
  check(p595Active.ready?.status === 'stale' && p595Active.newRow?.status === 'active', 'P595g 旧条 stale、调用方明确恢复 active：新的版本行要写 active，旧条仍是 stale', JSON.stringify({ ready: p595Active.ready?.status, got: p595Active.newRow?.status }))

  const p595ArchiveId = idOf(await remember('版本 0.1.0 的废止方案：旧文保留备查。', 'p595-explicit-archived', ['废止', '版本']))
  await tick()
  const p595ArchiveReply = await call('memory_update', { id: p595ArchiveId, content: '版本 0.2.0 的废止方案：新文替代并归档。', status: 'archived' })
  const p595ArchiveRows = readAll('SELECT id, status, content FROM fact WHERE project = ?', 'p595-explicit-archived')
  const p595ArchiveNew = p595ArchiveRows.find((row) => row.id !== p595ArchiveId)
  check(p595ArchiveNew?.status === 'archived' && p595ArchiveRows.find((row) => row.id === p595ArchiveId)?.status === 'active', 'P595h status=archived 与版本另存同调时也要写进新条，旧条保持原状态', JSON.stringify({ rows: p595ArchiveRows, reply: p595ArchiveReply.slice(0, 180) }))

  const p595PatchOld = '版本 0.1.0 的巡检要点：先核对旧表。'
  const p595PatchId = idOf(await remember(p595PatchOld, 'p595-patch-same-stale', ['巡检', '版本']))
  await call('memory_update', { id: p595PatchId, status: 'stale' })
  await tick()
  const p595PatchBefore = p595Row(p595PatchId)
  const p595PatchReply = await call('memory_update', { id: p595PatchId, patch: [{ find: '版本 0.1.0', replace: '版本 0.2.0' }], status: 'stale' })
  const p595PatchRows = readAll('SELECT id, status, content FROM fact WHERE project = ?', 'p595-patch-same-stale')
  const p595PatchNew = p595PatchRows.find((row) => row.id !== p595PatchId)
  check(p595PatchBefore?.status === 'stale' && p595PatchNew?.content === '版本 0.2.0 的巡检要点：先核对旧表。' && p595PatchNew?.status === 'stale' && p595Row(p595PatchId)?.content === p595PatchOld, 'P595i 局部 patch 改版本号也会另存：显式 stale 要落到新条，旧条状态与正文都不动', JSON.stringify({ rows: p595PatchRows, reply: p595PatchReply.slice(0, 220) }))
  // P596：长文条目改版本号后另存的新条仍是同一篇文档的成员，文档归属不能丢。
  const p596Row = (id) => readAll('SELECT id, content, title, doc_id, doc_title, status, importance, keywords, project, updated_at FROM fact WHERE id = ?', id)[0]
  const p596DocId = 'p596-field-handbook'
  const p596DocTitle = '巡检发布手册'
  const p596Old = '版本 0.1.0 的巡检要点：先核对旧表。'
  const p596New = '版本 0.2.0 的巡检要点：先核对旧表。'
  const p596OldId = idOf(await call('memory_remember', { content: p596Old, level: 'fact', project: 'p596-doc-split', keywords: ['巡检', '发布手册'], importance: 2, docId: p596DocId, docTitle: p596DocTitle }))
  const p596Before = p596Row(p596OldId)
  check(p596Before?.doc_id === p596DocId && p596Before?.doc_title === p596DocTitle, 'P596a 夹具：带文档归属的旧版条目先完整落库', JSON.stringify(p596Before))
  const p596Reply = await call('memory_update', { id: p596OldId, content: p596New })
  const p596Rows = readAll('SELECT id, content, title, doc_id, doc_title, status, importance, keywords, project, updated_at FROM fact WHERE project = ?', 'p596-doc-split')
  const p596NewRow = p596Rows.find((row) => row.id !== p596OldId)
  check(p596Reply.includes('版本并存') && p596NewRow?.content === p596New && p596NewRow?.id !== p596OldId, 'P596b 对照：改版本号确实另存新条，新正文在新条', JSON.stringify({ reply: p596Reply.slice(0, 220), rows: p596Rows }))
  check(p596NewRow?.doc_id === p596DocId && p596NewRow?.doc_title === p596DocTitle, 'P596c 另存的新版本继承原条目的 doc_id 与 doc_title，不脱离所属长文', JSON.stringify({ expected: { doc_id: p596DocId, doc_title: p596DocTitle }, got: p596NewRow }))
  check(JSON.stringify(p596Row(p596OldId)) === JSON.stringify(p596Before), 'P596d 版本另存保留新条文档归属的同时，旧条的文档字段和其余字段原样不动', JSON.stringify({ before: p596Before, after: p596Row(p596OldId) }))
  const p596Scope = await call('memory_search', { docScope: p596DocId })
  check(p596Scope.includes('共 2 条') && p596Scope.includes(p596Old) && p596Scope.includes(p596New), 'P596e 按 docId 整篇取回同时包含旧版与另存的新版', p596Scope.slice(0, 480))
  const p596TitleScope = await call('memory_search', { docScope: p596DocTitle })
  check(p596TitleScope.includes('共 2 条') && p596TitleScope.includes(p596Old) && p596TitleScope.includes(p596New), 'P596f 按文档标题也能取回同篇的旧版与新版', p596TitleScope.slice(0, 420))
  const p596PlainId = idOf(await remember('版本 0.1.0 的独立要点：不属于任何文档。', 'p596-plain-split', ['独立', '版本']))
  const p596PlainReply = await call('memory_update', { id: p596PlainId, content: '版本 0.2.0 的独立要点：不属于任何文档。' })
  const p596PlainNew = readAll('SELECT title, doc_id, doc_title FROM fact WHERE project = ? AND id <> ?', 'p596-plain-split', p596PlainId)[0]
  check(p596PlainReply.includes('版本并存') && p596PlainNew?.doc_id === null && p596PlainNew?.doc_title === null && p596PlainNew?.title === null, 'P596g 无文档归属的版本另存仍保持空文档字段，不虚构归属', JSON.stringify({ reply: p596PlainReply.slice(0, 180), got: p596PlainNew }))
  // P597：入库检测账本必须指向真正记住敏感正文的落库行，不能沿用旧条 id 或调用方输入的短前缀。
  const secretLedger = () => readFileSync(join(ws, '.dsh-meow', 'secret-hits.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line))
  const p597Key = 'sk-proj-AbCdEf0123456789AbCdEf0123456789'
  const p597OldId = idOf(await remember('版本 0.1.0 的接入说明：先核对测试环境。', 'p597-split-secret', ['接入', '测试环境']))
  const p597NewText = `版本 0.2.0 的接入说明：测试凭据 ${p597Key} 仅用于隔离夹具。`
  const p597SplitReply = await call('memory_update', { id: p597OldId, content: p597NewText })
  const p597NewRow = readAll('SELECT id, content FROM fact WHERE project = ? AND id <> ?', 'p597-split-secret', p597OldId)[0]
  const p597SplitHit = p597NewRow ? secretLedger().findLast((entry) => entry.kinds?.includes('openai')) : null
  check(p597NewRow?.id !== p597OldId && p597NewRow?.content === p597NewText && p597SplitReply.includes('入库检测') && p597SplitHit?.id === p597NewRow.id, 'P597a 版本另存后的入库检测账记录新条的实际 id，不记在没有装入新正文的旧条名下', JSON.stringify({ oldId: p597OldId, persisted: p597NewRow?.id, ledger: p597SplitHit, reply: p597SplitReply.slice(-220) }))
  check(p597SplitReply.includes('入库检测') && p597SplitReply.includes(p597Key) === false && JSON.stringify(p597SplitHit ?? {}).includes(p597Key) === false, 'P597b 入库检测回执与账本照旧只报类型和行号，不复述测试密钥', JSON.stringify({ ledger: p597SplitHit }))
  const p597InlineId = idOf(await remember('接入说明：先核对测试环境，再保存巡检结果。', 'p597-inline-secret', ['接入', '巡检结果']))
  const p597InlineShort = p597InlineId.slice(0, 12)
  const p597InlineText = `接入说明：测试凭据 ${p597Key} 仅用于隔离夹具；先核对测试环境。`
  const p597InlineReply = await call('memory_update', { id: p597InlineShort, content: p597InlineText })
  const p597InlineRow = readAll('SELECT id, content, status FROM fact WHERE id = ?', p597InlineId)[0]
  const p597InlineHit = secretLedger().findLast((entry) => entry.kinds?.includes('openai'))
  check(p597InlineRow?.content === p597InlineText && p597InlineReply.includes('入库检测') && p597InlineHit?.id === p597InlineId, 'P597c 短前缀就地更新成功时，账本仍记实际落库的完整 id，短前缀只用于查找', JSON.stringify({ asked: p597InlineShort, persisted: p597InlineId, ledger: p597InlineHit, stored: p597InlineRow?.content?.slice(0, 30), reply: p597InlineReply.slice(-160) }))
  // P604：导入保留原文首尾空白；回退到这份旧版是真实变化，但再回退到同一份旧版时上游会 trim 成当前正文。
  const p604Id = 'p604restorepadded01'
  const p604Old = 'P604 导入保留的原版事实，带首尾空白。'
  const p604New = 'P604 后来更新的事实，用来产生第一份可回退旧版。'
  const p604Line = JSON.stringify({ id: p604Id, level: 'fact', content: ` \t\n${p604Old}\n  `, project: 'p604-restore-space', importance: 2, keywords: ['回退', '原文空白'], created_at: Date.now() }) + '\n'
  const p604Stamp = importJsonl({ workspace: ws, dir: '.dsh-meow', text: p604Line, dryRun: true }).stamp
  const p604Import = importJsonl({ workspace: ws, dir: '.dsh-meow', text: p604Line, dryRun: false, apply: p604Stamp })
  const p604Row = () => readAll('SELECT content, updated_at FROM fact WHERE id = ?', p604Id)[0]
  check(p604Import.status === 'imported' && p604Row()?.content === ` \t\n${p604Old}\n  `, 'P604a 真实导入保留带首尾空白的原正文，作为回退来源', JSON.stringify({ status: p604Import.status, content: p604Row()?.content }))
  const p604FirstReply = await call('memory_update', { id: p604Id, content: p604New })
  check(p604Row()?.content === p604New && revisionRecord({ workspace: ws, dir: '.dsh-meow', id: p604Id, back: 1 })?.content === ` \t\n${p604Old}\n  `, 'P604b 对照：更新保存的旧版留底就是导入时的带空白原文', JSON.stringify({ stored: p604Row()?.content, saved: revisionRecord({ workspace: ws, dir: '.dsh-meow', id: p604Id, back: 1 })?.content }))
  const p604BeforeFirstRestore = p604Row()
  const p604RestoreFirst = await call('memory_update', { id: p604Id, restore: 1 })
  const p604FirstRestored = p604Row()
  check(p604FirstRestored?.content === p604Old && p604FirstRestored.updated_at > p604BeforeFirstRestore.updated_at && p604RestoreFirst.includes('已更新'), 'P604c 对照：第一次回退到带空白旧版，trim 后的正文确实从新版变回旧版，属于真实改写', JSON.stringify({ before: p604BeforeFirstRestore, after: p604FirstRestored, reply: p604RestoreFirst.slice(0, 120) }))
  const p604Slots = () => readAll('SELECT subject, conclusion, saved_at FROM memory_slots WHERE memory_id = ?', p604Id)
  const p604BeforeRepeat = { row: p604Row(), revs: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p604Id }), slots: JSON.stringify(p604Slots()) }
  await new Promise((resolve) => setTimeout(resolve, 25))
  const p604Repeat = await call('memory_update', { id: p604Id, restore: 2 })
  const p604AfterRepeat = { row: p604Row(), revs: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p604Id }), slots: JSON.stringify(p604Slots()) }
  check(p604AfterRepeat.row.content === p604BeforeRepeat.row.content && p604Repeat.includes('这次没改') && !p604Repeat.includes('已更新'), 'P604d 再次回退到按落库规则等同于当前正文的旧版，不冒充已更新', JSON.stringify({ before: p604BeforeRepeat.row.content, reply: p604Repeat.slice(0, 220) }))
  check(p604AfterRepeat.row.updated_at === p604BeforeRepeat.row.updated_at && p604AfterRepeat.revs === p604BeforeRepeat.revs && p604AfterRepeat.slots === p604BeforeRepeat.slots, 'P604e 等同于当前正文的旧版回退不拨 updated_at、不增加留底、不重算槽位', JSON.stringify({ before: p604BeforeRepeat, after: p604AfterRepeat }))
  const p604MetaId = 'p604metarestore01'
  const p604MetaLine = JSON.stringify({ id: p604MetaId, level: 'fact', content: ` \n${p604Old}\n`, project: 'p604-meta-restore', importance: 2, keywords: ['回退', '到期'], expires_at: Date.now() + 30 * 86400000, created_at: Date.now() }) + '\n'
  const p604MetaStamp = importJsonl({ workspace: ws, dir: '.dsh-meow', text: p604MetaLine, dryRun: true }).stamp
  const p604MetaImport = importJsonl({ workspace: ws, dir: '.dsh-meow', text: p604MetaLine, dryRun: false, apply: p604MetaStamp })
  await call('memory_update', { id: p604MetaId, content: p604New })
  await call('memory_update', { id: p604MetaId, restore: 1 })
  const p604LaterExpiry = await call('memory_update', { id: p604MetaId, expires_hint: '2027-03-15 到期' })
  const p604ExpiryBefore = readExpiry({ workspace: ws, dir: '.dsh-meow', id: p604MetaId }).expiry
  const p604MetaRevsBefore = revisionCount({ workspace: ws, dir: '.dsh-meow', id: p604MetaId })
  const p604MetaRestore = await call('memory_update', { id: p604MetaId, restore: 2, importance: 4 })
  const p604ExpiryAfter = readExpiry({ workspace: ws, dir: '.dsh-meow', id: p604MetaId }).expiry
  const p604MetaRow = readAll('SELECT content, importance FROM fact WHERE id = ?', p604MetaId)[0]
  check(p604MetaImport.status === 'imported' && p604ExpiryBefore !== null && p604MetaRow?.content === p604Old && p604MetaRow.importance === 4 && revisionCount({ workspace: ws, dir: '.dsh-meow', id: p604MetaId }) === p604MetaRevsBefore, 'P604f 同有效正文的旧版回退还带真实元数据修改时，只写重要度、不新增留底', JSON.stringify({ status: p604MetaImport.status, before: p604MetaRevsBefore, after: revisionCount({ workspace: ws, dir: '.dsh-meow', id: p604MetaId }), row: p604MetaRow, expiryReply: p604LaterExpiry.slice(-120) }))
  check(p604ExpiryAfter !== null && p604ExpiryAfter.at === p604ExpiryBefore.at, 'P604g 正文没有改写的回退不顺带倒回较早的到期快照，保留用户后来单独设置的到期日', JSON.stringify({ before: p604ExpiryBefore, after: p604ExpiryAfter, reply: p604MetaRestore.slice(0, 260) }))

  const p605Plain = await remember('天是蓝的。', 'p605-no-prior-slots', ['天空', '颜色', '蓝色', '自然'])
  const p605PlainId = idOf(p605Plain)
  const p605PlainBefore = stored(p605PlainId)
  const p605PlainReply = await call('memory_update', { id: p605PlainId, content: '海是咸的。' })
  const p605PlainAfter = stored(p605PlainId)
  const p605PlainSlots = readAll('SELECT * FROM memory_slots WHERE memory_id = ?', p605PlainId)
  check(p605PlainBefore === '天是蓝的。' && p605PlainAfter === '海是咸的。' && p605PlainSlots.length === 0 && !/槽位已清掉|槽位这次没清掉|槽位这次没更新/.test(p605PlainReply), 'P605a 原文与改后正文都没有槽位时，不谎称清掉了旧槽位或删除失败', JSON.stringify({ before: p605PlainBefore, after: p605PlainAfter, slots: p605PlainSlots, reply: p605PlainReply }))

  const p605Rich = await remember('小李 今天 把发布脚本从 npm 换成了 pnpm，因为锁文件总是冲突', 'p605-clears-existing-slots', ['发布脚本', 'npm', 'pnpm', '锁文件', '冲突', '小李', '今天'])
  const p605RichId = idOf(p605Rich)
  const p605RichBefore = readAll('SELECT * FROM memory_slots WHERE memory_id = ?', p605RichId)
  const p605RichReply = await call('memory_update', { id: p605RichId, content: '天是蓝的。', allowShrink: true })
  const p605RichAfter = stored(p605RichId)
  const p605RichSlots = readAll('SELECT * FROM memory_slots WHERE memory_id = ?', p605RichId)
  check(p605RichBefore.length === 1 && p605RichAfter === '天是蓝的。' && p605RichSlots.length === 0 && /槽位已清掉/.test(p605RichReply), 'P605b 原有槽位遇到无法重算的新正文时仍真正删除，并如实报告已清掉', JSON.stringify({ before: p605RichBefore, after: p605RichSlots, content: p605RichAfter, reply: p605RichReply }))

  // P611：remember 的合并可能只改元数据；contentKept 表示“请求正文没覆盖旧正文”，不是“这次没改正文”。
  const p611Fact = (id) => readAll('SELECT content, importance, keywords, updated_at FROM fact WHERE id = ?', id)[0]
  const p611Slot = (id) => readAll('SELECT subject, conclusion, saved_at FROM memory_slots WHERE memory_id = ?', id)[0]
  const p611Anchor = (id) => readAll('SELECT hash, saved_at FROM memory_anchors WHERE memory_id = ?', id)[0]
  const p611Text = '小李 今天 把发布脚本从 npm 换成了 pnpm，因为锁文件总是冲突。'
  const p611Id = idOf(await remember(p611Text, 'p611-meta', ['旧标签']))
  const p611Seeded = p611Fact(p611Id)
  const p611SlotSeeded = p611Slot(p611Id)
  const p611AnchorSeeded = p611Anchor(p611Id)
  check(p611Id !== '' && p611Seeded?.content === p611Text && p611SlotSeeded?.subject === '小李' && p611AnchorSeeded?.hash, 'P611c 新条目正对照：首次 remember 正常建立槽位与正文指纹', JSON.stringify({ id: p611Id, row: p611Seeded, slot: p611SlotSeeded, anchor: p611AnchorSeeded }))
  await tick()
  const p611Reply = await call('memory_remember', { content: p611Text, project: 'p611-meta', importance: 4, keywords: ['新标签'], scope: 'workspace' })
  const p611Merged = p611Fact(p611Id)
  const p611SlotAfter = p611Slot(p611Id)
  const p611AnchorAfter = p611Anchor(p611Id)
  check(idOf(p611Reply) === p611Id && p611Merged?.content === p611Text && p611Merged?.importance === 4 && p611Merged?.keywords.includes('新标签') && p611Merged?.updated_at !== p611Seeded?.updated_at, 'P611a 同正文 remember 仍真实合并元数据：重要度与关键词落库、更新时间前进', JSON.stringify({ reply: p611Reply.slice(0, 360), before: p611Seeded, after: p611Merged }))
  check(!p611Reply.includes('槽位：') && JSON.stringify(p611SlotAfter) === JSON.stringify(p611SlotSeeded) && JSON.stringify(p611AnchorAfter) === JSON.stringify(p611AnchorSeeded), 'P611b 同正文合并只改元数据：不输出槽位、不重写槽位或刷新指纹时间', JSON.stringify({ reply: p611Reply.slice(-260), slotBefore: p611SlotSeeded, slotAfter: p611SlotAfter, anchorBefore: p611AnchorSeeded, anchorAfter: p611AnchorAfter }))

  const p611ExpiryText = 'P611 到期复核：2026-12-31 到期，要交发布验收报告。'
  const p611ExpiryId = idOf(await remember(p611ExpiryText, 'p611-expiry', ['P611', '到期复核']))
  const p611ExpirySeeded = readExpiry({ workspace: ws, dir: '.dsh-meow', id: p611ExpiryId }).expiry
  await call('memory_update', { id: p611ExpiryId, expires_hint: 'none' })
  await tick()
  const p611ExpiryBefore = p611Fact(p611ExpiryId)
  const p611ExpirySlotBefore = p611Slot(p611ExpiryId)
  const p611ExpiryAnchorBefore = p611Anchor(p611ExpiryId)
  const p611ExpiryReply = await call('memory_remember', { content: p611ExpiryText, project: 'p611-expiry', importance: 4, keywords: ['同文元数据'], scope: 'workspace' })
  const p611ExpiryAfter = readExpiry({ workspace: ws, dir: '.dsh-meow', id: p611ExpiryId }).expiry
  const p611ExpiryRowAfter = p611Fact(p611ExpiryId)
  check(p611ExpirySeeded?.source === 'inferred' && p611ExpiryRowAfter?.importance === 4 && p611ExpiryRowAfter?.updated_at !== p611ExpiryBefore?.updated_at, 'P611d 到期对照前提：首次推断提醒，明确清除后同正文合并仍真实写入元数据', JSON.stringify({ seeded: p611ExpirySeeded, before: p611ExpiryBefore, after: p611ExpiryRowAfter }))
  check(p611ExpiryAfter === null && !p611ExpiryReply.includes('记下到期时间') && !p611ExpiryReply.includes('槽位：') && JSON.stringify(p611Slot(p611ExpiryId)) === JSON.stringify(p611ExpirySlotBefore) && JSON.stringify(p611Anchor(p611ExpiryId)) === JSON.stringify(p611ExpiryAnchorBefore), 'P611e 已清除的到期提醒不因同正文合并恢复，槽位与指纹时间保持原样', JSON.stringify({ expiry: p611ExpiryAfter, reply: p611ExpiryReply.slice(-360) }))

  const p611RewriteOld = 'P611 近文改写对照：发布脚本已经从 npm 切换为 pnpm，因为锁文件总是发生冲突。'
  const p611RewriteNew = 'P611 近文改写对照：发布脚本已经从 npm 切换为 pnpm，因为锁文件总是发生冲突！'
  const p611RewriteId = idOf(await remember(p611RewriteOld, 'p611-rewrite', ['P611', '对照']))
  await tick()
  const p611RewriteSlotBefore = p611Slot(p611RewriteId)
  const p611RewriteAnchorBefore = p611Anchor(p611RewriteId)
  const p611RewriteReply = await call('memory_remember', { content: p611RewriteNew, project: 'p611-rewrite', importance: 2, keywords: ['对照'], scope: 'workspace' })
  const p611RewriteSlotAfter = p611Slot(p611RewriteId)
  const p611RewriteAnchorAfter = p611Anchor(p611RewriteId)
  check(idOf(p611RewriteReply) === p611RewriteId && p611RewriteReply.includes('合并') && stored(p611RewriteId) === p611RewriteNew, 'P611f 近文改写正对照：标点确实改变落库正文，仍走已有条目合并', JSON.stringify({ reply: p611RewriteReply.slice(0, 280), stored: stored(p611RewriteId) }))
  check(p611RewriteSlotAfter?.saved_at !== p611RewriteSlotBefore?.saved_at && p611RewriteAnchorAfter?.saved_at !== p611RewriteAnchorBefore?.saved_at && p611RewriteAnchorAfter?.hash !== p611RewriteAnchorBefore?.hash && p611RewriteAnchorAfter?.hash === p611Anchor(p611RewriteId)?.hash, 'P611g 真正改变正文的近文合并照常重算槽位、刷新指纹时间与摘要', JSON.stringify({ slotBefore: p611RewriteSlotBefore, slotAfter: p611RewriteSlotAfter, anchorBefore: p611RewriteAnchorBefore, anchorAfter: p611RewriteAnchorAfter }))

  const p611HoldOld = '小陈 今晚 把发布流水线从旧仓库迁移到新集群，因为旧磁盘经常报错，还整理了回滚清单。'
  const p611HoldNew = '小陈 今晚 把发布流水线从旧仓库迁移到集群，因为旧磁盘经常报错，还整理了回滚清单。'
  const p611HoldId = idOf(await remember(p611HoldOld, 'p611-hold', ['P611', '保留旧稿']))
  await tick()
  const p611HoldSlotBefore = p611Slot(p611HoldId)
  const p611HoldAnchorBefore = p611Anchor(p611HoldId)
  const p611HoldReply = await call('memory_remember', { content: p611HoldNew, project: 'p611-hold', importance: 2, keywords: ['新增标签'], scope: 'workspace' })
  const p611HoldRow = p611Fact(p611HoldId)
  check(stored(p611HoldId) === p611HoldOld && p611HoldRow?.keywords.includes('新增标签') && p611HoldReply.includes('内容没换'), 'P611h 被拒短稿没有覆盖旧正文，但关键词的真实元数据合并照常完成', JSON.stringify({ reply: p611HoldReply.slice(0, 360), row: p611HoldRow }))
  check(!p611HoldReply.includes('槽位：') && JSON.stringify(p611Slot(p611HoldId)) === JSON.stringify(p611HoldSlotBefore) && JSON.stringify(p611Anchor(p611HoldId)) === JSON.stringify(p611HoldAnchorBefore), 'P611i 被拒短稿合并元数据也不重算旧槽位、不刷新旧正文指纹时间', JSON.stringify({ reply: p611HoldReply.slice(-280), slotBefore: p611HoldSlotBefore, slotAfter: p611Slot(p611HoldId), anchorBefore: p611HoldAnchorBefore, anchorAfter: p611Anchor(p611HoldId) }))

  const p611SecretText = 'P611 入库检测去重：恢复用的测试令牌 sk-proj-AbCdEf0123456789AbCdEf0123456789 已放进保险箱，日常写入只记类型与行号。'
  const p611SecretReply = await remember(p611SecretText, 'p611-secret', ['P611', '入库检测'])
  const p611SecretId = idOf(p611SecretReply)
  const p611SecretLines = () => {
    try { return readFileSync(join(ws, '.dsh-meow', 'secret-hits.jsonl'), 'utf8').trim().split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line)).filter((one) => one.id === p611SecretId) } catch { return [] }
  }
  await tick()
  const p611SecretBefore = p611SecretLines().length
  const p611SecretAnchorBefore = p611Anchor(p611SecretId)
  const p611SecretAgain = await call('memory_remember', { content: p611SecretText, project: 'p611-secret', importance: 4, keywords: ['不重复记账'], scope: 'workspace' })
  check(p611SecretId !== '' && p611SecretReply.includes('入库检测') && p611SecretBefore === 1 && p611SecretAgain.includes('合并') && p611Fact(p611SecretId)?.importance === 4 && p611SecretLines().length === 1 && JSON.stringify(p611Anchor(p611SecretId)) === JSON.stringify(p611SecretAnchorBefore), 'P611j 同正文合并只改元数据：敏感入库账不重复记，正文指纹不刷新', JSON.stringify({ first: p611SecretReply.slice(-140), again: p611SecretAgain.slice(0, 280), ledgerBefore: p611SecretBefore, ledgerAfter: p611SecretLines().length }))

  await tick()
  const p611EvidenceSlotBefore = p611Slot(p611Id)
  const p611EvidenceAnchorBefore = p611Anchor(p611Id)
  const p611EvidenceReply = await call('memory_remember', { content: p611Text, project: 'p611-meta', importance: 4, keywords: ['新标签'], scope: 'workspace', evidence_level: 'verified', evidence_ref: 'P611 同正文独立复核 A-1' })
  const p611Evidence = readEvidence({ workspace: ws, dir: '.dsh-meow', id: p611Id })
  check(idOf(p611EvidenceReply) === p611Id && p611Evidence.row?.grade === 'verified' && p611Evidence.row?.ref === 'P611 同正文独立复核 A-1' && !p611EvidenceReply.includes('槽位：'), 'P611k 同正文合并不妨碍显式证据独立落账，仍不触发槽位重算', JSON.stringify({ reply: p611EvidenceReply.slice(-340), evidence: p611Evidence }))
  check(JSON.stringify(p611Slot(p611Id)) === JSON.stringify(p611EvidenceSlotBefore) && JSON.stringify(p611Anchor(p611Id)) === JSON.stringify(p611EvidenceAnchorBefore), 'P611l 显式证据更新独立于正文改写，不刷新槽位或正文指纹时间', JSON.stringify({ slotBefore: p611EvidenceSlotBefore, slotAfter: p611Slot(p611Id), anchorBefore: p611EvidenceAnchorBefore, anchorAfter: p611Anchor(p611Id) }))

  const p641Old = '小王 昨天 把旧构建脚本从 npm 换成了 yarn，因为旧缓存总是冲突'
  const p641New = '小李 今天 把发布脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
  const p641Seed = await remember(p641Old, 'p641-asof-slots', ['历史读取', '槽位', '版本'])
  const p641Id = idOf(p641Seed)
  await tick()
  const p641Cut = Date.now()
  await tick()
  const p641Update = await call('memory_update', { id: p641Id, content: p641New })
  const p641Current = await call('memory_read', { id: p641Id, neighbors: 0, budget: 2000 })
  const p641Past = await call('memory_read', { id: p641Id, neighbors: 0, budget: 2000, as_of: new Date(p641Cut).toISOString() })
  check(idOf(p641Seed) !== '' && stored(p641Id) === p641New && p641Current.includes(p641New) && p641Current.includes('槽位：主体 小李') && p641Current.includes('结论 锁文件总是冲突'), 'P641a 正对照：当前版正文与当前槽位一致', JSON.stringify({ current: p641Current.slice(0, 800) }))
  check(p641Past.includes(p641Old) && !p641Past.includes(p641New), 'P641b 回溯读确实返回旧正文而不是当前版', JSON.stringify({ past: p641Past.slice(0, 800), update: p641Update.slice(0, 120) }))
  check(p641Past.includes(p641Old) && !/槽位：|主体 小李|结论 锁文件总是冲突/.test(p641Past), 'P641c 回溯读不把当前正文切出的槽位贴在旧正文下', JSON.stringify({ past: p641Past.slice(-600) }))
} finally {
  if (eng) await eng.close()
  if (priorDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = priorDshHome
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
}
console.log(fails.length === 0 ? `ALL PASS — ${pass} passed` : `${fails.length} failed — ${pass} passed`)
process.exit(fails.length === 0 ? 0 : 1)
