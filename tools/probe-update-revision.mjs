import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const { listRevisions, revisionCount, revisionRecord } = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)
const { slotsOf } = await import(pathToFileURL(join(root, 'lib', 'macro', 'slots.js')).href)

let pass = 0
const fails = []
const check = (cond, name, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${name}`) }
  else { fails.push(name); console.log(`FAIL ${name}${detail ? ` ${detail}` : ''}`) }
}
const idOf = (text) => String(text ?? '').match(/\b[0-9a-z][0-9a-z-]{20,}\b/i)?.[0] ?? ''
const home = mkdtempSync(join(tmpdir(), 'probe-update-revision-'))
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
} finally {
  if (eng) await eng.close()
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
}
console.log(fails.length === 0 ? `ALL PASS — ${pass} passed` : `${fails.length} failed — ${pass} passed`)
process.exit(fails.length === 0 ? 0 : 1)
