// P137：待补连线队列是工作区级的，别人 private 的一对也会排在里面。
// 以前谁调 memory_audit(scope:"links") 都能拿到那两条 8 位 id。
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const ws = mkdtempSync(join(tmpdir(), 'probe-audit-hidden-'))
const eng = await createMacroEngine({ dataDir: ws, homeDir: ws, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
eng.trust(ws)
const as = (who) => ({ cwd: ws, agentId: who })
const idOf = (r) => String(r?.text ?? '').match(/id=([0-9a-z-]+)/)?.[1] ?? ''
const text = (r) => String(r?.text ?? '')

let pass = 0
const fails = []
const check = (name, fn) => {
  try { fn(); pass += 1; console.log('PASS', name) } catch (err) { fails.push(name); console.log('FAIL', name, String(err?.message ?? err).split('\n')[0]) }
}

try {
  const h1 = idOf(await eng.call('memory_remember', { content: '甲的私密一：代号海豚。', level: 'fact', project: 'p137', scope: 'private', keywords: ['甲','私密','代号','p137h','x','y','z','w'], importance: 2 }, as('A')))
  const h2 = idOf(await eng.call('memory_remember', { content: '甲的私密二：交付在周四。', level: 'fact', project: 'p137', scope: 'private', keywords: ['甲','私密','交付','p137h','x','y','z','w'], importance: 2 }, as('A')))
  await eng.call('memory_remember', { content: '乙的公开事实：周四开会。', level: 'fact', project: 'p137', keywords: ['乙','公开','开会','p137h','x','y','z','w'], importance: 1 }, as('B'))
  const made = text(await eng.call('memory_link', { action: 'link', a: h1, b: h2, note: '私密关联' }, as('A')))
  assert.match(made, /排队/, 'A 的连线应该进待补队列：' + made.slice(0, 120))

  const own = text(await eng.call('memory_audit', { scope: 'links' }, as('A')))
  const other = text(await eng.call('memory_audit', { scope: 'links' }, as('B')))

  check('L1 主人自己看队列，两条 8 位 id 都在', () => {
    assert.ok(own.includes(h1.slice(0, 8)) && own.includes(h2.slice(0, 8)), own.slice(0, 200))
  })
  check('L2 别人 private 的那一对，id 一个字都不许出现在别人的审计里', () => {
    assert.ok(!other.includes(h1.slice(0, 8)), '漏出 h1：' + other.slice(0, 240))
    assert.ok(!other.includes(h2.slice(0, 8)), '漏出 h2：' + other.slice(0, 240))
  })
  check('L3 队列整批都不可见时，要说清是别人的 private，而不是「没有欠账」', () => {
    assert.match(other, /涉及别人的 private 记忆/)
    assert.match(other, /不列 id/)
    assert.match(other, /补不了/)
    assert.doesNotMatch(other, /0 条（星图那边都连上了/)
  })
  check('L4 主人自己那份不许出现「不在你的可见范围」', () => {
    assert.doesNotMatch(own, /不在你的可见范围/)
  })
  const ownPanel = text(await eng.call('memory_admin', { action: 'links' }, as('A')))
  const otherPanel = text(await eng.call('memory_admin', { action: 'links' }, as('B')))
  check('L6 面板这条门也一样：别人看不到那两条 id', () => {
    assert.ok(!otherPanel.includes(h1.slice(0, 8)), '面板漏出 h1：' + otherPanel.slice(0, 240))
    assert.ok(!otherPanel.includes(h2.slice(0, 8)), '面板漏出 h2：' + otherPanel.slice(0, 240))
  })
  check('L7 面板少列了要说清是可见范围之外，不是「没有欠账」', () => {
    assert.match(otherPanel, /不在你的可见范围/)
    assert.doesNotMatch(otherPanel, /待补连线：0 条/)
  })
  // 自己那一轮会顺手补连，队列可能被消化掉——所以这里钉的是「不把可见的算成不可见」，
  // 而不是「一定还列着这两条」。是否列得出来由 L1 的审计面板负责。
  check('L8 主人自己的面板不把看得见的条目说成可见范围之外', () => {
    assert.doesNotMatch(ownPanel, /不在你的可见范围/)
  })

  const ownFix = text(await eng.call('memory_link', { action: 'fixDebt' }, as('A')))
  const otherFix = text(await eng.call('memory_link', { action: 'fixDebt' }, as('B')))
  check('L9 别人跑 fixDebt 不许碰、也不许点名你看不见的那一对', () => {
    assert.ok(!otherFix.includes(h1.slice(0, 8)), 'fixDebt 漏出 h1：' + otherFix.slice(0, 240))
    assert.ok(!otherFix.includes(h2.slice(0, 8)), 'fixDebt 漏出 h2：' + otherFix.slice(0, 240))
  })
  check('L10 fixDebt 少扫了要说清是可见范围之外、一条都没动', () => {
    assert.match(otherFix, /不在你的可见范围/)
    assert.match(otherFix, /一条都没动/)
  })

  check('L5 别人那份不许把这些欠账算成「你这个工作区的待补连线」', () => {
    assert.doesNotMatch(other, /条连线还在待补队列里/)
  })

  // [local-patch 2026-12-19 P617] 密钥扫描的截断统计也必须只看调用者可见的行。
  // 模板相同的批量 memory_remember 会被上游合并，这里用真实引擎建甲私密行，再直接播种
  // 乙的 2000 条公开历史记录，把 fact 层的真实可见扫描额度刚好顶到上限。
  const { DatabaseSync } = await import('node:sqlite')
  const vault617 = 'p617-vault-sentinel'
  const vaultReply617 = await eng.call('memory_remember', {
    content: 'P617 甲的私密资料：代号虎鲸，密钥 ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789。',
    level: 'fact', project: vault617, scope: 'private',
    keywords: ['虎鲸', '私密', '代号', '密钥', '审计', '统计', '边界', 'p617'], importance: 2,
  }, as('A'))
  const vaultId617 = idOf(vaultReply617)
  assert.ok(vaultId617 !== '', '甲私密夹具应成功落库：' + text(vaultReply617).slice(0, 120))
  const raw617 = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'))
  const ins617 = raw617.prepare('INSERT INTO fact (id, content, importance, keywords, status, created_at, updated_at, project) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  const base617 = Date.now() + 10000
  raw617.exec('BEGIN')
  for (let i = 0; i < 2000; i += 1) {
    const content617 = i === 1999
      ? 'P617 乙的公开工作记录 1999：密钥 ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 只在这个可见夹具里。'
      : `P617 乙的公开工作记录 ${String(i).padStart(4, '0')}。`
    ins617.run(`vis617-${String(i).padStart(16, '0')}`, content617, 1, '[]', 'active', base617 + i, base617 + i, 'p617-visible-control')
  }
  raw617.exec('COMMIT')
  raw617.close()

  const bMemo617 = text(await eng.call('memory_audit', { scope: 'secret', limit: 50 }, as('B')))
  const bOne617 = text(await eng.call('memory_audit', { scope: 'secret', limit: 1 }, as('B')))
  const aMemo617 = text(await eng.call('memory_audit', { scope: 'secret', limit: 50 }, as('A')))
  check('P617a 乙的审计仍会检查可见行的密钥（正对照）', () => {
    assert.ok(bMemo617.includes('vis617-0000000000001999') && bMemo617.includes('secret_in_memory'), bMemo617.slice(0, 260))
  })
  check('P617b 别人的私密项目名和条目不出现在乙的默认统计', () => {
    assert.ok(!bMemo617.includes(vault617) && !bMemo617.includes(vaultId617), bMemo617.slice(0, 500))
  })
  check('P617c 隐藏行不占乙的扫描额度：2001 条可见只漏 1 条，不是把 2 条私密也算未看', () => {
    assert.ok(bMemo617.includes('未看 1 条') && !bMemo617.includes('未看 3 条'), bMemo617.match(/未看[^\n]*/)?.[0] ?? bMemo617.slice(0, 260))
  })
  check('P617d limit=1 的压缩回执同样只统计可见未扫数，不漏私密项目名', () => {
    assert.ok(bOne617.includes('未扫 1 条') && !bOne617.includes('未扫 3 条') && !bOne617.includes(vault617), bOne617.slice(0, 360))
  })
  check('P617e 正对照：甲看自己的私密项目仍可见，自己可见的 4 条未扫照常计入', () => {
    assert.ok(aMemo617.includes('未看 4 条') && aMemo617.includes(vault617), aMemo617.match(/未看[^\n]*/)?.[0] ?? aMemo617.slice(0, 260))
  })

  // [local-patch 2026-12-19 P629] 来源归属直读旧 dream_log：甲引用自己私密 id 的旧账
  // 不应被乙的 memory_why 选中，更不能把该轮摘要当作乙公开条目的整理来源。
  const bobReply629 = await eng.call('memory_remember', {
    content: 'P629 乙的公开交付：先校验证据，再记录验收结果。', level: 'fact', project: 'p629-visible',
    keywords: ['公开', '交付', '证据', '验收', '记录', '检查', '边界', 'p629'], importance: 1,
  }, as('B'))
  const bobId629 = idOf(bobReply629)
  assert.ok(bobId629 !== '', '乙公开夹具应成功落库：' + text(bobReply629).slice(0, 120))
  const raw629 = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'))
  const created629 = Number(raw629.prepare('SELECT created_at FROM fact WHERE id = ?').get(bobId629)?.created_at ?? 0)
  assert.ok(created629 > 0, '公开夹具应带写入时间')
  const insLog629 = raw629.prepare('INSERT INTO dream_log (run_at, summary, changes, note) VALUES (?, ?, ?, ?)')
  insLog629.run(created629 + 1000, `window dream done: legacy-alice-p629 groups=1 stamped=1 ref ${h1}`, '{}', '')
  insLog629.run(created629 + 2000, 'window dream done: visible-bob-p629 groups=2 stamped=2', '{}', '')
  raw629.close()
  const aliceWhy629 = text(await eng.call('memory_admin', { action: 'why', id: bobId629 }, as('A')))
  const bobWhy629 = text(await eng.call('memory_admin', { action: 'why', id: bobId629 }, as('B')))
  check('P629a 正对照：甲看得到引用自己私密 id 的旧账，仍用最早的整理来源', () => {
    assert.ok(aliceWhy629.includes('legacy-alice-p629'), aliceWhy629.split('\n').filter((x) => x.includes('整理归属')).join('\n'))
  })
  check('P629b 乙的 memory_why 不引用含别人私密 id 的旧账，更不把它的摘要当来源', () => {
    assert.ok(!bobWhy629.includes('legacy-alice-p629') && !bobWhy629.includes(h1), bobWhy629.split('\n').filter((x) => x.includes('整理归属')).join('\n'))
  })
  check('P629c 乙仍能看到过滤后第一份可见整理账，不是把全部来源说明抹掉', () => {
    assert.ok(bobWhy629.includes('visible-bob-p629'), bobWhy629.split('\n').filter((x) => x.includes('整理归属')).join('\n'))
  })
} finally {
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
}
console.log(`\n${pass} passed, ${fails.length} failed`)
if (fails.length > 0) process.exit(1)
