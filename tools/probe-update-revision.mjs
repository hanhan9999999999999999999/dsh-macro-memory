import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const { listRevisions, revisionCount } = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)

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
} finally {
  if (eng) await eng.close()
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
}
console.log(fails.length === 0 ? `ALL PASS — ${pass} passed` : `${fails.length} failed — ${pass} passed`)
process.exit(fails.length === 0 ? 0 : 1)
