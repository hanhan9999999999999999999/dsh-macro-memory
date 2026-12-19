// P139：注入账本（dream-debug.log）是按工作区落盘的，行里写的是 id8 / picks / drops。
// 同一个工作区的另一个 agent 打开 memory_admin(action="inject") 时，会看到别人 private 条目的 id。
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const { createAdmin } = await import(pathToFileURL(at('lib', 'macro', 'defs', 'admin.js')).href)
const { readInjectPanel } = await import(pathToFileURL(at('lib', 'macro', 'injectledger.js')).href)
const ws = mkdtempSync(join(tmpdir(), 'probe-inject-hidden-'))
const eng = await createMacroEngine({ dataDir: ws, homeDir: ws, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
eng.trust(ws)
const as = (who) => ({ cwd: ws, agentId: who })
const idOf = (r) => String(r?.text ?? '').match(/id=([0-9a-z-]+)/)?.[1] ?? ''
const text = (r) => String(r?.text ?? '')

let pass = 0
const fails = []
const check = (name, fn) => {
  try { fn(); pass += 1; console.log('PASS', name) } catch (err) { fails.push(name); console.log('FAIL', name, String(err?.message ?? err).replace(/\s*\n\s*/g, ' | ')) }
}

try {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const secret = idOf(await eng.call('memory_remember', { content: 'P139 甲的秘密：抽屉钥匙在花盆底下。', level: 'fact', project: 'p139', scope: 'private', keywords: ['甲', '秘密', '钥匙', 'p139i', 'x', 'y', 'z', 'w'], importance: 3 }, as('A')))
  // 两条 id 都带毫秒时间戳；同一毫秒写下的两条前 8 位会撞，遮掉别人那条时会把公开那条一起遮掉。
  await sleep(30)
  const open = idOf(await eng.call('memory_remember', { content: 'P139 乙的公开事：周会改到周四。', level: 'fact', project: 'p139', keywords: ['乙', '公开', '周会', 'p139i', 'x', 'y', 'z', 'w'], importance: 1 }, as('B')))
  assert.ok(secret !== '' && open !== '', '两条记忆都要写进库')
  assert.ok(secret.slice(0, 8) !== open.slice(0, 8), `两条 id 前缀要能分开，实得 ${secret.slice(0, 8)} / ${open.slice(0, 8)}`)

  mkdirSync(join(ws, '.dsh-meow'), { recursive: true })
  const line =
    `[2026-12-13T09:40:00.000Z] hit-chain sid=sess-A textLen=400 hit=yes floor=0.2 gated=0 ` +
    `picks=${secret.slice(0, 8)}:120:full:0:fact,${open.slice(0, 8)}:80:full:0:fact ` +
    `drops=${secret.slice(0, 8)}:0.30:floor,${open.slice(0, 8)}:0.20:floor\n` +
    `[2026-12-13T09:40:01.000Z] hit-chain sid=sess-A textLen=400 hit=yes floor=0.2 gated=0 ` +
    `picks=${secret.slice(0, 8)}:120:full:0:fact,${open.slice(0, 8)}:80:full:0:fact drops=-\n`
  writeFileSync(join(ws, '.dsh-meow', 'dream-debug.log'), line, 'utf8')

  const aPanel = text(await eng.call('memory_admin', { action: 'inject' }, as('A')))
  const bPanel = text(await eng.call('memory_admin', { action: 'inject' }, as('B')))

  check('I1 别人 private 的 id8 一个字都不许出现在我的注入账本里', () => {
    assert.ok(!bPanel.includes(secret.slice(0, 8)), 'B 的面板漏出 secret id8：' + bPanel.slice(0, 300))
  })
  check('I2 少了几处 id 要说清是可见范围之外，不是「没有」', () => {
    assert.match(bPanel, /不在你的可见范围/)
    assert.match(bPanel, /略去/)
  })
  check('I3 主人自己那份照旧能看见这几条', () => {
    assert.ok(aPanel.includes(secret.slice(0, 8)), 'A 的面板应当列出自己的 id8：' + aPanel.slice(0, 300))
    assert.doesNotMatch(aPanel, /不在你的可见范围/)
  })
  check('I4 同一条日志里看得见的条目照旧列出（别整段遮掉）', () => {
    assert.ok(bPanel.includes(open.slice(0, 8)), 'B 自己的 id8 应当还在：' + bPanel.slice(0, 300))
  })
  check('I5 遮掉的是 id，不是把这一轮说成没注入', () => {
    assert.match(bPanel, /注入 \d+ 字/)
    assert.doesNotMatch(bPanel, /没注入（/)
  })

  const adminOf = () =>
    createAdmin({
      flow: { flushNow: async () => ({}) },
      bridge: { call: async () => ({ text: '' }), tryCall: async () => ({ text: '' }), promptDeclarations: () => [] },
      config: { injectLeverage: true, injectLeverageWindow: 200 },
      meowDir: () => '.dsh-meow',
    })
  const adminExec = (hidden = null) => ({
    agent: { session: { header: { cwd: ws } } },
    visibility: { hidden },
  })
  const aGain = String(await adminOf().execute({ action: 'inject' }, adminExec()))
  const bGain = String(await adminOf().execute({ action: 'inject' }, adminExec(new Set([secret]))))

  check('P355a 增益账同样不许露出别人 private 的 id8', () => {
    assert.ok(!bGain.includes(secret.slice(0, 8)), 'B 的增益账漏出 secret id8：' + bGain.slice(-500))
  })
  check('P355b 增益账里自己看得见的条目照旧列出（不整段清空）', () => {
    assert.ok(bGain.includes(open.slice(0, 8)), 'B 的增益账应当保留 open id8：' + bGain.slice(-500))
  })
  check('P355c 正对照：主人自己仍能在增益账看到自己的条目', () => {
    assert.ok(aGain.includes(secret.slice(0, 8)), 'A 的增益账应当列出自己的 id8：' + aGain.slice(-500))
    assert.ok(aGain.includes(open.slice(0, 8)), 'A 的增益账应当列出 open id8：' + aGain.slice(-500))
  })
  check('P355d 增益账略去隐藏条次时要说清是可见范围之外', () => {
    const gainPart = bGain.includes('增益：') ? bGain.slice(bGain.indexOf('增益：')) : ''
    assert.match(gainPart, /不在你的可见范围/)
    assert.match(gainPart, /略去/)
  })

  writeFileSync(
    join(ws, '.dsh-meow', 'dream-debug.log'),
    line + `[2026-12-13T09:40:02.000Z] hit-chain sid=sess-A textLen=10 hit=yes floor=0.2 gated=0 picks=ghost.id:10:full:0:fact drops=-\n`,
    'utf8',
  )
  const dotBody = String(await adminOf().execute({ action: 'inject' }, adminExec(new Set(['ghost.id']))))
  check('P385 隐藏 id 含正则元字符时也要照样遮掉，不能因转义失效漏出去', () => {
    assert.ok(!dotBody.includes('ghost.id'), '带点的隐藏 id 漏出面板：' + dotBody.slice(0, 500))
    assert.match(dotBody, /不在你的可见范围/)
  })

  // P640：共享日志的计数与字数同样来自别人的 private；只在隐藏 id 上打码不够。
  const hide = secret.slice(0, 8)
  const openId = open.slice(0, 8)
  const scopedLog = [
    `[2026-12-13T10:00:10.000Z] hit-chain sid=private-session textLen=360 hit=yes floor=0.2 gated=1 bodyCut=1 repeated=1 released=7 picks=${hide}:220:full:0:fact drops=${hide}:0.41:private-leak-reason`,
    '[2026-12-13T10:00:10.100Z] neighbor-chain sid=private-session ids=7 chars=999 weak=1 offtopic=0 flagged=0 deduped=0 max=3 cap=0 turnCap=9000 turnSpent=0',
    `[2026-12-13T10:00:11.000Z] hit-chain sid=mixed-session textLen=400 hit=yes floor=0.2 gated=2 bodyCut=1 repeated=1 released=3 picks=${hide}:180:full:0:fact,${openId}:40:full:0:fact drops=${hide}:0.42:private-leak-reason,${openId}:0.31:floor`,
    '[2026-12-13T10:00:11.100Z] neighbor-chain sid=mixed-session ids=4 chars=888 weak=0 offtopic=0 flagged=0 deduped=0 max=3 cap=0 turnCap=9000 turnSpent=0',
    `[2026-12-13T10:00:12.000Z] hit-chain sid=visible-session textLen=120 hit=yes floor=0.2 gated=0 picks=${openId}:60:squeeze:0:fact drops=${openId}:0.32:budget`,
    '[2026-12-13T10:00:12.500Z] hit-chain sid=legacy-session textLen=777 hit=yes',
    `[2026-12-13T10:00:13.000Z] hit-skip sid=skip-session reason=floor gated=4 drops=${hide}:0.20:floor`,
    '[2026-12-13T10:00:14.000Z] neighbor-fix sid=private-session a=private-session b=secret-peer via=mute cleared=5',
  ].join('\n') + '\n'
  writeFileSync(join(ws, '.dsh-meow', 'dream-debug.log'), scopedLog, 'utf8')
  const scopedConfig = { injectFloor: 0.12, injectBodyMax: 77, injectSessionBudget: 0, injectRepeatSim: 0.01, injectReinjectTurns: 3, hitTopK: 1 }
  const readScoped = (hidden) => readInjectPanel({ workspace: ws, dir: '.dsh-meow', limit: 20, config: scopedConfig, hidden })
  const panel = readScoped(new Set([secret]))
  const scopedBody = panel.body

  check('P640a 隐藏范围下，注入账只汇总可按条确认可见的 picks', () => {
    assert.equal(panel.stats.scoped, true)
    assert.equal(panel.stats.rounds, 2)
    assert.equal(panel.stats.hits, 2)
    assert.equal(panel.stats.chars, 100)
    assert.deepEqual(panel.stats.byPick, [{ id: openId, times: 2, chars: 100 }])
    assert.equal(panel.chars, 100)
    assert.equal(panel.rounds, 2)
    assert.ok(scopedBody.includes(openId), '可见条目应保留：' + scopedBody.slice(0, 500))
    assert.match(scopedBody, /注入 40 字/)
    assert.match(scopedBody, /注入 60 字/)
  })

  check('P640b 别人的 private 条次、字数与落选原因都不出现在正文或结构化读数', () => {
    const structured = JSON.stringify(panel.stats)
    for (const leaked of [hide, secret, '220', '180', 'private-leak-reason', 'private-session']) {
      assert.ok(!scopedBody.includes(leaked), `正文漏出 ${leaked}：` + scopedBody.slice(0, 800))
      assert.ok(!structured.includes(leaked), `stats 漏出 ${leaked}：` + structured)
    }
  })

  check('P640c 整轮开销、邻域与无按条归属的旧账不推算，也不计入可见总数', () => {
    const structured = JSON.stringify(panel.stats)
    for (const raw of ['360', '400', '777', '999', '888', '9000', 'gated=4', '邻域注入：', 'mixed-session', 'visible-session', 'legacy-session']) {
      assert.ok(!scopedBody.includes(raw), `正文仍报整轮数 ${raw}：` + scopedBody.slice(0, 900))
      assert.ok(!structured.includes(raw), `stats 仍报整轮数 ${raw}：` + structured)
    }
    assert.equal(panel.stats.neighbor, null)
    assert.match(scopedBody, /按条/)
    assert.match(scopedBody, /略去/)
    assert.match(scopedBody, /不等于/)
  })

  check('P640d 可见落选条按条统计，隐藏落选与它所在的整轮不混进来', () => {
    assert.equal(panel.stats.drops.rounds, 2)
    assert.equal(panel.stats.drops.items, 2)
    assert.equal(panel.stats.drops.unique, 1)
    assert.deepEqual(panel.stats.drops.byReason, [{ reason: 'budget', count: 1 }, { reason: 'floor', count: 1 }])
    assert.ok(scopedBody.includes('落选') && scopedBody.includes(openId))
  })

  check('P640e 隐藏短前缀同样收口；空范围保持原口径作为对照', () => {
    const short = readScoped(new Set([hide]))
    assert.equal(short.stats.scoped, true)
    assert.equal(short.stats.chars, 100)
    assert.ok(!short.body.includes(hide))
    for (const none of [null, new Set()]) {
      const full = readScoped(none)
      assert.equal(full.stats.scoped, undefined)
      assert.equal(full.stats.chars, 1657)
      assert.equal(full.stats.injected, 4)
      assert.equal(full.stats.neighbor.chars, 1887)
      assert.equal(full.stats.drops.items, 5)
      assert.ok(full.body.includes(hide))
    }
  })
} finally {
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}

console.log(`${pass} passed, ${fails.length} failed`)
if (fails.length > 0) process.exit(1)
