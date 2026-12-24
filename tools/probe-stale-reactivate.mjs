#!/usr/bin/env node
// P801：退位旧条不能原地复活。临时库跑真实 memory_* 工具面，不连主人的库。
// 锁的是「状态/正文/检索」三者一致：拒绝与继任者并存的 active，同时留出追加式恢复的路。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
const home = mkdtempSync(join(tmpdir(), 'probe-stale-reactivate-'))
const priorDshHome = process.env.DSH_HOME
process.env.DSH_HOME = home
const ws = join(home, 'ws')
mkdirSync(join(ws, '.dsh-meow'), { recursive: true })
const dbPath = join(ws, '.dsh-meow', 'memory.db')
const idOf = (text) => String(text ?? '').match(/\b[0-9a-z][0-9a-z-]{20,}\b/i)?.[0] ?? ''
let eng
let pass = 0
let fail = 0
const check = (label, ok, extra = '') => {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra ? `  ${extra}` : ''}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra ? `  ${extra}` : ''}`)
  }
}
try {
  eng = await createMacroEngine({ dataDir: join(home, 'data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await eng.trust(ws)
  const exec = { cwd: ws, agentId: 'probe-reactivate', sessionId: 'probe-reactivate' }
  const call = async (name, args) => String((await eng.call(name, args, exec))?.text ?? '')
  const rows = () => {
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      const all = db.prepare('SELECT id,status,content,importance,updated_at FROM fact').all()
      return Object.fromEntries(all.map((row) => [row.id, row]))
    } finally {
      db.close()
    }
  }
  const oldText = '部署策略（当前）：发布必须走每周五的整包窗口，灰度只开百分之五。'
  const newText = '部署策略（当前）：发布改为每日滚动窗口，灰度先开百分之二十。'
  const base = { project: 'p801', keywords: ['部署', '灰度'], importance: 3 }
  const oldId = idOf(await call('memory_remember', { ...base, content: oldText }))
  const newId = idOf(await call('memory_remember', { ...base, content: newText, supersedes: [oldId] }))
  assert.ok(oldId && newId && oldId !== newId, '夹具须真建出两条记忆')
  const seeded = rows()
  check('P801a 夹具：旧条退位且留谱系句，新条在用', seeded[oldId]?.status === 'stale'
    && seeded[oldId]?.content.includes('（已被取代：') && seeded[newId]?.status === 'active'
    && seeded[newId]?.content === newText)

  const beforeStatus = JSON.stringify(rows()[oldId])
  const beforeNew = JSON.stringify(rows()[newId])
  const deniedStatus = await call('memory_update', { id: oldId, status: 'active' })
  check('P801b 只改 status=active 被拒，库与 updated_at 都没动', deniedStatus.startsWith('这次没改：')
    && JSON.stringify(rows()[oldId]) === beforeStatus && JSON.stringify(rows()[newId]) === beforeNew)
  check('P801c 回执点名实际继任者，并给出追加恢复的 supersedes 路线', deniedStatus.includes(newId.slice(0, 8))
    && deniedStatus.includes('memory_remember') && deniedStatus.includes('supersedes') && deniedStatus.includes('旧条继续保留作历史'))

  const deniedCombo = await call('memory_update', { id: oldId, content: oldText, status: 'active' })
  check('P801d 同时换正文并改 active 也被拒，旧条与新条原样', deniedCombo.startsWith('这次没改：')
    && JSON.stringify(rows()[oldId]) === beforeStatus && JSON.stringify(rows()[newId]) === beforeNew)

  const deniedErase = await call('memory_update', { id: oldId, patch: [{ find: '（已被取代：', replace: '' }] })
  check('P801e stale 旧条改正文时擦掉谱系标记也被拒，不能先洗掉标记再激活', deniedErase.startsWith('这次没改：')
    && JSON.stringify(rows()[oldId]) === beforeStatus, JSON.stringify(deniedErase.slice(0, 150)))

  const annotated = await call('memory_update', { id: oldId, append: '\n历史注记：只供追溯，不代表当前策略。' })
  const afterNote = rows()[oldId]
  check('P801f 允许给退位旧条补历史注记，保留 stale 与谱系句', afterNote.status === 'stale'
    && afterNote.content.includes('（已被取代：') && afterNote.content.includes('历史注记'), annotated.split('\n')[0])
  const meta = await call('memory_update', { id: oldId, importance: 2 })
  const afterMeta = rows()[oldId]
  check('P801g 退位旧条仍可整理元数据，不被迫复活', meta.includes('已更新') && afterMeta.status === 'stale'
    && afterMeta.importance === 2 && afterMeta.content.includes('（已被取代：'), meta.split('\n')[0])
  const activeAfterBlocks = rows()
  check('P801h 连续被拒/允许的旁路更新之后，p801 在用者仍只有原继任者', activeAfterBlocks[oldId].status === 'stale'
    && activeAfterBlocks[newId].status === 'active' && activeAfterBlocks[newId].content === newText)

  const searchDenied = await call('memory_search', { query: '部署策略 灰度', project: 'p801', status: 'active' })
  check('P801i 被拒后检索只给继任者，不再把旧条当当前事实', searchDenied.includes(newId) && !searchDenied.includes(oldId)
    && searchDenied.includes('每日滚动窗口') && !searchDenied.includes('每周五'))

  const restored = await call('memory_remember', { ...base, content: oldText, supersedes: [newId] })
  const restoreId = idOf(restored)
  const finalRows = rows()
  check('P801j 追加式恢复成功：新条 active、原继任者 stale 并指向新条、旧条仍保留', !!restoreId && restoreId !== oldId && restoreId !== newId
    && finalRows[restoreId]?.status === 'active' && finalRows[restoreId]?.content === oldText
    && finalRows[newId]?.status === 'stale' && finalRows[newId]?.content.includes(`（已被取代：${restoreId.slice(0, 8)}`)
    && finalRows[oldId]?.status === 'stale' && finalRows[oldId]?.content.includes(`（已被取代：${newId.slice(0, 8)}`)
    && finalRows[oldId]?.content.includes('历史注记'), `restore=${restoreId.slice(0, 8)}`)
  const searchFinal = await call('memory_search', { query: '部署策略 灰度', project: 'p801', status: 'active' })
  check('P801k 恢复后只检索到唯一当前说法（每周五），旧继任者和退位旧条都不混进来', searchFinal.includes(restoreId)
    && searchFinal.includes('每周五') && !searchFinal.includes('每日滚动窗口') && !searchFinal.includes(`[${oldId}]`))

  const goneA = idOf(await call('memory_remember', { project: 'p801gone', keywords: ['清理', '批处理'], importance: 3, content: '清理策略：只在每周日停机维护。' }))
  const goneB = idOf(await call('memory_remember', { project: 'p801gone', keywords: ['清理', '批处理'], importance: 3, content: '清理策略：改为每日增量处理。', supersedes: [goneA] }))
  await call('memory_update', { id: goneB, status: 'archived' })
  const beforeGoneA = JSON.stringify(rows()[goneA])
  const stillDenied = await call('memory_update', { id: goneA, status: 'active' })
  check('P801l 继任者已退位/找不到时，仍不把带谱系句的旧条原地改活', stillDenied.startsWith('这次没改：')
    && stillDenied.includes('已退位或找不到') && JSON.stringify(rows()[goneA]) === beforeGoneA && rows()[goneA].status === 'stale')
  const restoredGone = await call('memory_remember', { project: 'p801gone', keywords: ['清理', '批处理'], importance: 3, content: '清理策略：只在每周日停机维护。' })
  const goneC = idOf(restoredGone)
  check('P801m 继任者已退位时，写一条新当前说法即可恢复，不必也无法复活旧条', !!goneC && goneC !== goneA && rows()[goneC]?.status === 'active'
    && rows()[goneA]?.status === 'stale' && rows()[goneB]?.status === 'archived' && restoredGone.includes('已写入'), `new=${goneC.slice(0, 8)}`)

  const openA = idOf(await call('memory_remember', { project: 'p801open', keywords: ['普通', '开关'], importance: 2, content: '普通状态测试：这条没有取代谱系。' }))
  await call('memory_update', { id: openA, status: 'stale' })
  const reopened = await call('memory_update', { id: openA, status: 'active' })
  check('P801n 没有取代谱系的普通条目仍可 stale→active，状态开关未被一刀切', rows()[openA]?.status === 'active' && reopened.includes('已更新'))

  const archivedOld = idOf(await call('memory_remember', { project: 'p801arch', keywords: ['归档', '旧说法'], importance: 3, content: '归档测试（当前）：旧口径只在周一执行。' }))
  const archivedNew = idOf(await call('memory_remember', { project: 'p801arch', keywords: ['归档', '旧说法'], importance: 3, content: '归档测试（当前）：改为周三执行。', supersedes: [archivedOld] }))
  await call('memory_update', { id: archivedOld, status: 'archived' })
  const beforeArchivedGone = JSON.stringify(rows()[archivedOld])
  const archivedDenied = await call('memory_update', { id: archivedOld, status: 'active' })
  check('P801o 带取代谱系的旧条归档后仍不能原地复活', rows()[archivedOld]?.status === 'archived'
    && archivedDenied.startsWith('这次没改：') && JSON.stringify(rows()[archivedOld]) === beforeArchivedGone)
  const archivedPath = await call('memory_link', { action: 'path', a: archivedOld, b: archivedNew })
  check('P801p 连线路径遇到归档的退位旧条，给追加恢复路线而不是改回 active',
    archivedPath.includes('退位') && archivedPath.includes('memory_remember') && archivedPath.includes('supersedes')
      && !archivedPath.includes('先 memory_update 把 status 改回 active'), archivedPath.split('\n')[0])
  const archivedMute = await call('memory_link', { action: 'mute', a: archivedOld, b: archivedNew })
  check('P801q 连线其它动作遇到归档的退位旧条，也给同一条追加恢复路线',
    archivedMute.includes('退位') && archivedMute.includes('memory_remember') && archivedMute.includes('supersedes')
      && !archivedMute.includes('先 memory_update 把 status 改回 active'), archivedMute.split('\n')[0])

  await call('memory_update', { id: openA, status: 'archived' })
  const ordinaryArchivedPath = await call('memory_link', { action: 'path', a: openA, b: restoredGone })
  check('P801r 无取代谱系的普通归档条目仍给 status 改回 active 的路线', ordinaryArchivedPath.includes('先 memory_update 把 status 改回 active'))
  const archivedReopened = await call('memory_update', { id: openA, status: 'active' })
  check('P801s 无取代谱系的普通归档条目仍可 archived→active', rows()[openA]?.status === 'active' && archivedReopened.includes('已更新'))
} finally {
  try { await eng?.close?.() } catch {}
  if (priorDshHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = priorDshHome
  try { rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch {}
}
console.log('')
if (fail > 0) {
  console.log(`${fail} FAILED / ${pass} passed`)
  process.exit(1)
}
console.log(`${pass} passed  ${new Date().toISOString().slice(11, 19)}`)
