#!/usr/bin/env node
// P689：自动巩固与自动取代写入的派生文字，要保留完整 Unicode 字符。
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

if (process.env.P689_FIXTURE_CHILD !== '1') {
  const home = mkdtempSync(join(tmpdir(), 'p689-home-'))
  const ws = mkdtempSync(join(tmpdir(), 'p689-ws-'))
  const run = spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { stdio: 'inherit', env: { ...process.env, P689_FIXTURE_CHILD: '1', P689_HOME: home, P689_WS: ws } })
  for (const p of [home, ws]) { try { rmSync(p, { recursive: true, force: true }) } catch {} }
  const left = [home, ws].filter(existsSync)
  if (left.length > 0) console.error(`LEFTOVER ${left.join(' | ')}`)
  process.exit(run.status ?? 1)
}

const home = process.env.P689_HOME
const ws = process.env.P689_WS
const LONE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
const REPLACEMENT = '\uFFFD'
const at = new Date(2026, 11, 20, 12, 0, 0)
const checks = []
function ok(name, cond, detail = '') {
  checks.push(!!cond)
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${cond || detail === '' ? '' : `  ${String(detail).slice(0, 360)}`}`)
}

process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { consolidateSignals, consolidateSummary, consolidateLineOf } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'remember.js')).href)
const { consolidatedNote } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'read.js')).href)
const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false, consolidate: 'write', autoSupersede: 'off' } })
let open = false
try {
  await eng.trust(ws)
  open = true
  const who = { cwd: ws, agentId: 'P689', sessionId: 's689' }
  const call = (name, args) => eng.call(name, args, who)
  const db = Meow.getDb(ws, '.dsh-meow')

  const keys = ['猕猴桃', '海盐']
  const hits = [1, 2, 3].map((n) => ({ id: `0old${n}0000aaaa`, level: 'fact', created_at: '2026-12-20T01:00:00Z', keywords: [...keys, '边界'], content: '甲'.repeat(39) + '😀尾巴' + n }))
  const signal = consolidateSignals({ hits, semanticHits: [], newId: '0new0000aaaa', keywords: keys })
  const rowHead = '甲'.repeat(39) + '😀'
  ok('P689a 巩固材料的小标题按码点保留完整表情', signal.kind === 'fire' && signal.rows.every((r) => r.head === rowHead), JSON.stringify(signal.rows.map((r) => ({ head: r.head, lone: LONE.test(r.head), units: r.head.length }))))

  const short = consolidateSummary({ rows: signal.rows, project: '项目', keywords: keys, at })
  ok('P689b 普通巩固摘要不拆表情，三条材料都能读回', !LONE.test(short) && !short.includes(REPLACEMENT) && signal.rows.every((r) => short.includes(`- ${r.head}`)), JSON.stringify(short))

  const rows = [1, 2, 3].map((n) => ({ head: `第${n}条普通摘要材料` }))
  const projected = consolidateSummary({ rows, project: '😀'.repeat(320), keywords: ['约定'], at })
  ok('P689c 摘要首行过长时按码点收口，表情不被切半', !LONE.test(projected) && !projected.includes(REPLACEMENT) && /首行太长，截掉 \d+ 字没写/.test(projected) && [...projected].length <= 300, JSON.stringify({ head: projected.slice(0, 90), tail: projected.slice(-80), lone: LONE.test(projected) }))

  const project = 'p689-auto'
  const bodies = [1, 2, 3].map((n) => '甲'.repeat(39) + '😀' + `尾巴${n}的摘要边界`)
  for (const content of bodies) await call('memory_remember', { content, level: 'lesson', project, keywords: [...keys, '巩固'], importance: 2, scope: 'workspace' })
  await call('memory_remember', { content: '第四条：猕猴桃海盐的新事实，触发自动巩固。', level: 'lesson', project, keywords: [...keys, '巩固'], importance: 2, scope: 'workspace' })
  const summaryRow = db.p('SELECT id, content FROM topic WHERE project = ? ORDER BY created_at DESC, rowid DESC').get(project)
  ok('P689d 自动落库的巩固摘要保留三处完整表情，没有替换字符', !!summaryRow && !LONE.test(summaryRow.content) && !summaryRow.content.includes(REPLACEMENT) && summaryRow.content.includes(`- ${rowHead}`), JSON.stringify(summaryRow))

  const oldRows = db.p('SELECT id, content, status FROM lesson WHERE project = ? ORDER BY created_at, rowid').all(project).slice(0, 3)
  const mark = `（已巩固进：${String(summaryRow?.id ?? '').slice(0, 8)}`
  ok('P689e 正对照：旧材料仍是原文、状态未变，并追加可读的巩固句', oldRows.length === 3 && oldRows.every((r, i) => r.status === 'active' && r.content.startsWith(`${bodies[i]} ${mark}`) && !r.content.includes(REPLACEMENT)), JSON.stringify(oldRows.map((r) => ({ status: r.status, tail: r.content.slice(-95) }))))

  await call('memory_remember', { content: 'P689 取代测试：旧条目保留，等待新版本接手。', level: 'fact', project: 'p689-supersede', keywords: ['蓝莓', '取代测试'], importance: 2, scope: 'workspace' })
  const oldId = String(db.p('SELECT id FROM fact WHERE project = ? ORDER BY rowid DESC LIMIT 1').get('p689-supersede')?.id ?? '')
  const newBody = '乙'.repeat(23) + '😀尾巴继续'
  const superseded = await call('memory_remember', { content: newBody, level: 'fact', project: 'p689-supersede', keywords: ['蓝莓', '取代测试'], importance: 2, scope: 'workspace', supersedes: [oldId] })
  const oldRow = oldId ? db.p('SELECT content, status FROM fact WHERE id = ?').get(oldId) : null
  if (!oldRow) console.log('DEBUG p689f', JSON.stringify({ oldId, superseded: superseded?.text ?? superseded }))
  const wantedHead = '乙'.repeat(23) + '😀'
  ok('P689f 自动取代句落库后引用完整，旧条仍正常标成 stale', !!oldRow && oldRow.status === 'stale' && oldRow.content.includes(`（已被取代：`) && oldRow.content.includes(`「${wantedHead}」，`) && !LONE.test(oldRow.content) && !oldRow.content.includes(REPLACEMENT), JSON.stringify(oldRow))

  const markOut = consolidateLineOf({ newId: '0abc1234deadbeef', newHead: '😀'.repeat(24), at, shortOf: (id) => String(id).slice(0, 8) })
  const note = consolidatedNote(`旧材料。${markOut}`)
  ok('P689g 新写出的长表情巩固句仍能被 memory_read 识别为历史材料', markOut.includes('「' + '😀'.repeat(24) + '」') && note.includes('0abc1234「' + '😀'.repeat(24) + '」') && note.includes('2026-12-20') && !LONE.test(markOut) && !markOut.includes(REPLACEMENT), JSON.stringify({ mark: markOut, note }))
} finally {
  if (open) await eng.close()
}
const passed = checks.filter(Boolean).length
console.log(passed === checks.length ? `ALL PASS probe-maintenance-unicode: ${passed}/${checks.length}` : `FAILED ${checks.length - passed} / passed ${passed} / total ${checks.length}`)
process.exit(passed === checks.length ? 0 : 1)
