/**
 * 探针：压缩后重放的「目录 + 当前项目」模式（0.6.74）
 *
 * 病根不在压缩后的那一次字数，而在重放把 readProjectQueried 里的每个项目都整段重灌：
 * 8 个项目 × 六子类 + todo + 项目尾巴，几千字起步，而且每次压缩都重来。
 * 这一支守三条底线：
 *  ① 默认 lean：当前项目完整保留，其余项目只给「项目名 + 条数 + 最近标题」目录；
 *  ② lean 不是丢功能：primary 正文、本会话写入段照旧，旧 `reinjectMode: "full"` 逐位回退；
 *  ③ 账要记全：primary 的项目条目也必须进 injectedIds，否则下一轮还会再灌一遍。
 *
 * 全部在临时目录里做，不碰真实库。用法：node tools/probe-reinject.mjs
 */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-reinject-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
for (const d of [ws, home]) mkdirSync(d, { recursive: true })
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const Meow = await mod('vendor/meow-memory/lib/index.js')
const dir = '.dsh-meow'
const db = Meow.getDb(ws, dir)

let rejected = false
try { Meow.validateConfigUserLayer({ reinjectMode: 'bogus' }) } catch { rejected = true }
check('C1 用户层写入未知值会被拒绝', rejected)
let accepted = true
try { Meow.validateConfigUserLayer({ reinjectMode: 'full' }) } catch { accepted = false }
check('C2 用户层写入 full 会被接受', accepted)

const alpha = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'alpha',
  title: 'Alpha 项目最近一次决策',
  content: 'ALPHA_BODY：当前项目必须整段保留，不能只剩目录。',
  importance: 3,
  keywords: ['alpha'],
})
const beta = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'beta',
  title: 'Beta 最近进展',
  content: 'BETA_BODY：非当前项目在 lean 下不应整段出现。',
  importance: 2,
  keywords: ['beta'],
})
const gamma = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'gamma',
  title: 'Gamma 最近进展',
  content: 'GAMMA_BODY：没有 currentProject 时应作为最近项目完整保留。',
  importance: 2,
  keywords: ['gamma'],
})
const secret = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'secret',
  title: 'Secret 不该露',
  content: 'SECRET_BODY：hidden 项目不能出现在目录里。',
  importance: 2,
  keywords: ['secret'],
})

const hidden = new Set([secret.id])
const sid = 'sess-lean'
Meow.setCurrentProject(ws, sid, 'alpha', dir)

const lean = Meow.buildReinjection(db, ws, sid, ['beta', 'gamma', 'secret'], {
  reinjectMode: 'lean',
  currentProject: 'alpha',
  hidden,
  injectMaxChars: 0,
}, dir)

check('L1 lean 不是 null', lean !== null, lean === null ? 'null' : `${lean.text.length} chars`)
check('L2 lean 完整保留当前项目 alpha', !!lean && lean.text.includes('ALPHA_BODY'), lean?.text.split('\n').find((l) => l.includes('ALPHA_BODY')) ?? '')
check('L3 lean 不整段展开 beta', !!lean && !lean.text.includes('BETA_BODY'), lean?.text.split('\n').find((l) => l.includes('BETA_BODY')) ?? '')
check('L4 lean 在目录里保留 beta 的名字与最新标题', !!lean && /- beta[^\n]*1[^\n]*Beta 最近进展/.test(lean.text), lean?.text.split('\n').find((l) => l.includes('- beta')) ?? '')
check('L5 lean 目录里保留 gamma 的名字', !!lean && /- gamma[^\n]*1[^\n]*Gamma 最近进展/.test(lean.text), lean?.text.split('\n').find((l) => l.includes('- gamma')) ?? '')
check('L6 hidden 项目不整段、不进目录', !!lean && !lean.text.includes('SECRET_BODY') && !lean.text.includes('- secret'), lean?.text.split('\n').find((l) => l.includes('secret')) ?? '')
check('L7 primary 项目条目进 injectedIds', !!lean && lean.injectedIds.includes(alpha.id), `alpha=${alpha.id} ids=${lean?.injectedIds.join(',') ?? ''}`)

const fallbackSid = 'sess-fallback'
const fallback = Meow.buildReinjection(db, ws, fallbackSid, ['beta', 'gamma'], {
  reinjectMode: 'lean',
  hidden,
  injectMaxChars: 0,
}, dir)
check('L8 无 currentProject 时取最近查过的项目 gamma', !!fallback && fallback.text.includes('GAMMA_BODY') && !fallback.text.includes('BETA_BODY'), fallback?.text.split('\n').find((l) => l.includes('_BODY')) ?? '')

const defaultMode = Meow.buildReinjection(db, ws, 'sess-default', ['beta', 'gamma'], {
  hidden,
  injectMaxChars: 0,
}, dir)
check('L9 不传 mode 时默认就是 lean', !!defaultMode && defaultMode.text.includes('GAMMA_BODY') && !defaultMode.text.includes('BETA_BODY'), defaultMode?.text.split('\n').find((l) => l.includes('_BODY')) ?? '')

const full = Meow.buildReinjection(db, ws, 'sess-full', ['alpha', 'beta'], {
  reinjectMode: 'full',
  hidden,
  injectMaxChars: 0,
}, dir)
check('F1 full 回退：两个项目都整段展开', !!full && full.text.includes('ALPHA_BODY') && full.text.includes('BETA_BODY'), full?.text.split('\n').filter((l) => l.includes('_BODY')).join(' | ') ?? '')

const explicit = Meow.buildReinjection(db, ws, sid, ['beta', 'gamma'], {
  reinjectMode: 'lean',
  currentProject: 'gamma',
  hidden,
  injectMaxChars: 0,
}, dir)
check('L10 显式 currentProject 优先于会话记录', !!explicit && explicit.text.includes('GAMMA_BODY') && !explicit.text.includes('BETA_BODY'), explicit?.text.split('\n').find((l) => l.includes('_BODY')) ?? '')

// ── 本会话写入段的回放分层 ──────────────────────────────────────────────
// 20 条整段回放是压缩后第二大块；最近 5 条给全文，较旧的只留可检索指针，
// 全文仍可用 memory_read(id) 取回，injectedIds 仍记全，避免下一轮重复灌入。
const writtenSid = 'sess-written'
const writtenRows = []
for (let i = 0; i < 8; i += 1) {
  writtenRows.push(db.insert({
    level: 'fact',
    title: `W${i} 标题`,
    content: `WRITTEN_${i}_BODY：这条写入在 lean 下是否整段回放。`,
    importance: 2,
    keywords: ['written'],
    source_session: writtenSid,
  }))
}
Meow.markWritten(ws, writtenSid, writtenRows.map((r) => r.id), dir)
const writtenOpts = { reinjectMode: 'lean', hidden: new Set(), injectMaxChars: 0 }
const writtenLean = Meow.buildReinjection(db, ws, writtenSid, [], writtenOpts, dir)
const writtenFull = Meow.buildReinjection(db, ws, writtenSid, [], { ...writtenOpts, reinjectMode: 'full' }, dir)

check('W1 lean 保留最近 5 条写入的全文', !!writtenLean && [7, 6, 5, 4, 3].every((i) => writtenLean.text.includes(`WRITTEN_${i}_BODY`)), writtenLean?.text.split('\n').filter((l) => l.includes('WRITTEN_')).join(' | ') ?? '')
check('W2 lean 的较旧写入只留 id 与标题', !!writtenLean && !writtenLean.text.includes('WRITTEN_0_BODY') && writtenLean.text.includes(writtenRows[0].id) && writtenLean.text.includes('W0 标题'), writtenLean?.text.split('\n').find((l) => l.includes(writtenRows[0].id)) ?? '')
check('W3 full 仍回放全部 8 条正文', !!writtenFull && writtenRows.every((_, i) => writtenFull.text.includes(`WRITTEN_${i}_BODY`)), writtenFull?.text.split('\n').filter((l) => l.includes('WRITTEN_')).join(' | ') ?? '')
check('W4 lean 的 injectedIds 仍记全 8 条', !!writtenLean && writtenRows.every((r) => writtenLean.injectedIds.includes(r.id)), `ids=${writtenLean?.injectedIds.join(',') ?? ''}`)
check('W5 lean 文本短于 full', !!writtenLean && !!writtenFull && writtenLean.text.length < writtenFull.text.length, `${writtenLean?.text.length ?? 0} < ${writtenFull?.text.length ?? 0}`)

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} (${pass} pass, ${fail} fail)`)
if (fail > 0) process.exitCode = 1
