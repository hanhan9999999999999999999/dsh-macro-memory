// issue #2 B3：留底写成功、只是轮转清理没做成时，回执必须说「能退 N 版」，不能说成「一条都没留成底」。
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const box = mkdtempSync(join(tmpdir(), 'macro-revrot-'))
const ws = join(box, 'ws')
let pass = 0
let fail = 0
const ok = (cond, name, extra = '') => {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${extra === '' ? '' : `  ${extra}`}`)
  }
}

const Meow = await import(pathToFileURL(at('vendor', 'meow-memory', 'lib', 'index.js')).href)
const Rev = await import(pathToFileURL(at('lib', 'macro', 'revisions.js')).href)
const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)

const eng = await createMacroEngine({ dataDir: box, homeDir: box, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
await eng.trust(ws)
const exec = { cwd: ws, agentId: 'revrot', sessionId: 'revrot-s1' }
const call = (name, args) => eng.call(name, args, exec)

const first = await call('memory_remember', {
  content: 'B3 留底：轮转失败不能冒充「一条都没留成底」',
  level: 'fact',
  project: 'revrot',
  keywords: ['B3', '留底', '轮转'],
  importance: 3,
})
const idMatch = /id=([0-9a-z-]+)/.exec(String(first.text ?? ''))
const id = idMatch ? idMatch[1] : ''
ok(id !== '', 'B3a 先有一条记忆可改', String(first.text ?? '').slice(0, 160))

const raw = Meow.getDb(ws, '.dsh-meow').db
// 先把表凑到满（REVISION_KEEP=3）：BEFORE DELETE 只在真删到行时才触发，
// 只有 1 版时 DELETE 影响 0 行，触发器一声不响，探针会假失败。
for (let i = 0; i < 4; i += 1) {
  Rev.saveRevision({ workspace: ws, dir: '.dsh-meow', id, level: 'fact', title: '', content: `B3 铺底第 ${i} 版`, reason: 'probe-fill' })
}
ok(Rev.revisionCount({ workspace: ws, dir: '.dsh-meow', id }) >= 3, 'B3a2 表里先有三版', String(Rev.revisionCount({ workspace: ws, dir: '.dsh-meow', id })))
raw.prepare(`CREATE TRIGGER revrot_block_del BEFORE DELETE ON memory_revisions BEGIN SELECT RAISE(ABORT, 'rotate blocked by probe'); END`).run()

const saved1 = Rev.saveRevision({ workspace: ws, dir: '.dsh-meow', id, level: 'fact', title: '', content: 'B3 上一版正文', reason: 'probe' })
ok(saved1.saved === true && saved1.kept >= 1, 'B3b 写入成功要报 saved:true 与 kept', JSON.stringify(saved1))
ok(typeof saved1.rotateFailed === 'string' && saved1.rotateFailed !== '', 'B3c 轮转失败要单独报 rotateFailed', JSON.stringify(saved1))
ok(String(saved1.why ?? '').startsWith('rotate-failed'), 'B3d why 标成 rotate-failed，不是 save-failed', String(saved1.why ?? ''))

const upd = await call('memory_update', { id, content: 'B3 换一版正文，看回执怎么说' })
const said = String(upd.text ?? '')
ok(said.includes('清理旧版没做成'), 'B3e 回执点明轮转没做成', said.slice(0, 200))
ok(said.includes('能退'), 'B3f 同一句还要说清能退几版', said.slice(0, 200))
ok(!said.includes('没留成底'), 'B3g 不许说成「没留成底」', said.slice(0, 200))

raw.prepare('DROP TRIGGER revrot_block_del').run()
raw.prepare(`CREATE TRIGGER revrot_block_ins BEFORE INSERT ON memory_revisions BEGIN SELECT RAISE(ABORT, 'insert blocked by probe'); END`).run()
const saved2 = Rev.saveRevision({ workspace: ws, dir: '.dsh-meow', id, level: 'fact', title: '', content: 'B3 插不进去的那一版', reason: 'probe' })
ok(saved2.saved === false && String(saved2.why ?? '').startsWith('save-failed'), 'B3h 真写不进去才算 save-failed', JSON.stringify(saved2))
const upd2 = await call('memory_update', { id, content: 'B3 再换一版，这次留底写不进去' })
const said2 = String(upd2.text ?? '')
ok(said2.includes('没留成底') && said2.includes('退不回上一版'), 'B3i 真失败时回执照旧警告', said2.slice(0, 220))

raw.prepare('DROP TRIGGER revrot_block_ins').run()

// ── [local-patch 2026-12-15 P310] 留底/轮转失败的长错误原文被静默切开 ──
const longIns = `insert-blocked-${'x'.repeat(220)}`
const insWhy = `save-failed: ${longIns}`
raw.prepare(`CREATE TRIGGER revrot_long_ins BEFORE INSERT ON memory_revisions BEGIN SELECT RAISE(ABORT, '${longIns}'); END`).run()
const updLongIns = await call('memory_update', { id, content: 'B3 再换一版，这次底层错误很长' })
const saidLongIns = String(updLongIns.text ?? '')
ok(
  saidLongIns.includes('没留成底') && saidLongIns.includes(`…（共 ${insWhy.length} 字）`),
  'P310a 留底失败的长错误要带省略号与总长',
  saidLongIns.slice(-260),
)
raw.prepare('DROP TRIGGER revrot_long_ins').run()

const longDel = `rotate-blocked-${'y'.repeat(220)}`
raw.prepare(`CREATE TRIGGER revrot_long_del BEFORE DELETE ON memory_revisions BEGIN SELECT RAISE(ABORT, '${longDel}'); END`).run()
const updLongDel = await call('memory_update', { id, content: 'B3 再换一版，这次轮转错误很长' })
const saidLongDel = String(updLongDel.text ?? '')
ok(
  saidLongDel.includes('清理旧版没做成') && saidLongDel.includes(`…（共 ${longDel.length} 字）`),
  'P310b 轮转失败的长错误要带省略号与总长',
  saidLongDel.slice(-260),
)
raw.prepare('DROP TRIGGER revrot_long_del').run()

// [local-patch 2026-12-20 P721] 失败原话里的 emoji 按码点截断计数，不劈开代理对。
const p721Lone = (s) => /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s)
const p721LongIns = `insert-blocked-${'😀'.repeat(180)}`
const p721InsWhy = `save-failed: ${p721LongIns}`
raw.prepare(`CREATE TRIGGER revrot_p721_ins BEFORE INSERT ON memory_revisions BEGIN SELECT RAISE(ABORT, '${p721LongIns}'); END`).run()
const p721UpdIns = await call('memory_update', { id, content: 'P721 留底失败原话含 emoji 的这一版' })
const p721SaidIns = String(p721UpdIns.text ?? '')
const p721InsCount = Array.from(p721InsWhy).length
ok(
  p721SaidIns.includes('没留成底') && p721SaidIns.includes(`…（共 ${p721InsCount} 字）`) && !p721Lone(p721SaidIns),
  'P721h 留底失败的 emoji 原话按码点截断、准确报总字数且不留孤立代理',
  p721SaidIns.slice(-320),
)
raw.prepare('DROP TRIGGER revrot_p721_ins').run()

const p721LongDel = `rotate-blocked-${'😀'.repeat(180)}`
raw.prepare(`CREATE TRIGGER revrot_p721_del BEFORE DELETE ON memory_revisions BEGIN SELECT RAISE(ABORT, '${p721LongDel}'); END`).run()
const p721UpdDel = await call('memory_update', { id, content: 'P721 轮转失败原话含 emoji 的这一版' })
const p721SaidDel = String(p721UpdDel.text ?? '')
const p721DelCount = Array.from(p721LongDel).length
ok(
  p721SaidDel.includes('清理旧版没做成') && p721SaidDel.includes(`…（共 ${p721DelCount} 字）`) && !p721Lone(p721SaidDel),
  'P721i 轮转失败的 emoji 原话按码点截断、准确报总字数且不留孤立代理',
  p721SaidDel.slice(-320),
)
raw.prepare('DROP TRIGGER revrot_p721_del').run()

try {
  rmSync(box, { recursive: true, force: true })
} catch {}
console.log(fail === 0 ? `\nALL PASS — ${pass} passed` : `\n${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
