/**
 * 探针：注入编译器（0.57.0）
 *
 * 目标不是“把 injectMaxChars 调小”，而是把注入从「整段搬正文」改成
 * 「宪法摘要 + 项目目录 + 工作集摘要」，正文留在库里用 memory_read(id) 取。
 * 这一支守四条底线：
 *  ① compiler 首轮 ≤ 6000、重放 ≤ 4200；显式 injectMaxChars 仍能继续压低；
 *  ② 长正文尾巴不能出现，但条目 id / 标题 / 项目名必须保留；
 *  ③ 本会话最近两条写入给摘要，较旧的只留指针，injectedIds 仍记全；
 *  ④ legacy 逐位保留旧行为，非法 mode 也回 legacy，不因新开关把旧路径弄坏。
 *
 * 全部在临时目录里做，不碰真实库。用法：node tools/probe-inject-compiler.mjs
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

const tmp = mkdtempSync(join(tmpdir(), 'macro-inject-compiler-'))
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
try { Meow.validateConfigUserLayer({ injectMode: 'bogus' }) } catch { rejected = true }
check('C1 用户层写入未知 injectMode 会被拒绝', rejected)
let accepted = true
try { Meow.validateConfigUserLayer({ injectMode: 'compiler' }) } catch { accepted = false }
check('C2 用户层写入 compiler 会被接受', accepted)

const longTail = 'TAIL_SHOULD_NOT_APPEAR'
const soul = db.insert({
  level: 'soul',
  title: 'Soul 长文',
  content: `SOUL_HEAD ${'S'.repeat(900)} ${longTail}`,
  importance: 3,
  keywords: ['soul'],
})
const user = db.insert({
  level: 'user',
  title: 'User 长文',
  content: `USER_HEAD ${'U'.repeat(900)} ${longTail}`,
  importance: 3,
  keywords: ['user'],
})
const rule = db.insert({
  level: 'rules',
  project: '全局',
  title: '全局长规则',
  content: `RULE_HEAD ${'R'.repeat(900)} ${longTail}`,
  importance: 3,
  keywords: ['rule'],
})

const alphaOverview = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'alpha',
  title: 'Alpha 总览',
  content: `ALPHA_OVERVIEW_HEAD ${'A'.repeat(800)} ${longTail}`,
  importance: 3,
  keywords: ['alpha'],
})
const alphaDecision = db.insert({
  level: 'project',
  subcategory: 'decisions',
  project: 'alpha',
  title: 'Alpha 决策',
  content: 'ALPHA_DECISION_BODY：当前项目要保留的决策摘要。',
  importance: 3,
  keywords: ['alpha'],
})
const alphaTodo = db.insert({
  level: 'project',
  subcategory: 'todo',
  project: 'alpha',
  title: 'Alpha 待办',
  content: 'ALPHA_TODO_BODY：当前项目未完成事项。',
  importance: 2,
  keywords: ['alpha'],
})
const beta = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'beta',
  title: 'Beta 最近进展',
  content: `BETA_BODY ${'B'.repeat(700)} ${longTail}`,
  importance: 2,
  keywords: ['beta'],
})
const gamma = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'gamma',
  title: 'Gamma 最近进展',
  content: `GAMMA_BODY ${'G'.repeat(700)} ${longTail}`,
  importance: 2,
  keywords: ['gamma'],
})
const secret = db.insert({
  level: 'project',
  subcategory: 'overview',
  project: 'secret',
  title: 'Secret 不该露',
  content: 'SECRET_BODY：hidden 项目不能出现在任何段。',
  importance: 2,
  keywords: ['secret'],
})
const hidden = new Set([secret.id])

const sid = 'sess-compiler-initial'
const initial = Meow.buildInjection(db, ws, sid, '测试注入编译器', {
  injectMode: 'compiler',
  injectMaxChars: 0,
  hidden,
}, dir)
check('I1 compiler 首轮不是 null 且 ≤6000', initial !== null && initial.text.length <= 6000, initial === null ? 'null' : `${initial.text.length} chars`)
check('I2 compiler 首轮保留 id 与头部', !!initial && [soul.id, user.id, rule.id].every((id) => initial.text.includes(id)) && initial.text.includes('SOUL_HEAD') && initial.text.includes('USER_HEAD') && initial.text.includes('RULE_HEAD'), initial?.text.split('\n').filter((l) => l.includes('_HEAD')).join(' | ') ?? '')
check('I3 compiler 首轮不出现长正文尾巴', !!initial && !initial.text.includes(longTail), initial?.text.split('\n').find((l) => l.includes(longTail)) ?? '')
check('I4 compiler 首轮保留项目名 alpha', !!initial && initial.text.includes('alpha'), initial?.text.split('\n').find((l) => l.includes('alpha')) ?? '')
check('I5 compiler 首轮 injectedIds 含三条常驻条目', !!initial && [soul.id, user.id, rule.id].every((id) => initial.injectedIds.includes(id)), `ids=${initial?.injectedIds.join(',') ?? ''}`)

const legacyInitial = Meow.buildInjection(db, ws, 'sess-legacy-initial', '测试 legacy', {
  injectMode: 'legacy',
  injectMaxChars: 0,
  hidden,
}, dir)
check('I6 legacy 首轮仍带长正文尾巴', !!legacyInitial && legacyInitial.text.includes(longTail), legacyInitial?.text.split('\n').find((l) => l.includes(longTail)) ?? '')

const boundedInitial = Meow.buildInjection(db, ws, 'sess-compiler-bounded', '测试预算', {
  injectMode: 'compiler',
  injectMaxChars: 1200,
  hidden,
}, dir)
check('I7 显式 injectMaxChars 继续压低 compiler 首轮', !!boundedInitial && boundedInitial.text.length <= 1200, boundedInitial === null ? 'null' : `${boundedInitial.text.length} chars`)

const bogusInitial = Meow.buildInjection(db, ws, 'sess-bogus-initial', '测试非法 mode', {
  injectMode: 'bogus',
  injectMaxChars: 0,
  hidden,
}, dir)
check('I8 非法 injectMode 回 legacy', !!bogusInitial && bogusInitial.text.includes(longTail), bogusInitial?.text.split('\n').find((l) => l.includes(longTail)) ?? '')

const writtenSid = 'sess-compiler-written'
const writtenRows = []
for (let i = 0; i < 8; i += 1) {
  writtenRows.push(db.insert({
    level: 'fact',
    title: `W${i} 标题`,
    content: `WRITTEN_${i}_BODY：这条写入在 compiler 下是否整段回放。`,
    importance: 2,
    keywords: ['written'],
    source_session: writtenSid,
  }))
}
Meow.markWritten(ws, writtenSid, writtenRows.map((r) => r.id), dir)
Meow.setCurrentProject(ws, writtenSid, 'alpha', dir)

const replay = Meow.buildReinjection(db, ws, writtenSid, ['beta', 'gamma'], {
  injectMode: 'compiler',
  currentProject: 'alpha',
  hidden,
  injectMaxChars: 0,
}, dir)
check('R1 compiler 重放不是 null 且 ≤4200', replay !== null && replay.text.length <= 4200, replay === null ? 'null' : `${replay.text.length} chars`)
check('R2 当前项目保留标题与摘要，不出现长尾巴', !!replay && replay.text.includes('Alpha 总览') && replay.text.includes('ALPHA_OVERVIEW_HEAD') && !replay.text.includes(longTail), replay?.text.split('\n').filter((l) => l.includes('Alpha') || l.includes('ALPHA_')).join(' | ') ?? '')
check('R3 其余项目只进目录，不整段展开', !!replay && /- beta[^\n]*1[^\n]*Beta 最近进展/.test(replay.text) && !replay.text.includes('BETA_BODY') && /- gamma[^\n]*1[^\n]*Gamma 最近进展/.test(replay.text) && !replay.text.includes('GAMMA_BODY'), replay?.text.split('\n').filter((l) => l.includes('- beta') || l.includes('- gamma')).join(' | ') ?? '')
check('R4 hidden 项目不出现', !!replay && !replay.text.includes('SECRET_BODY') && !replay.text.includes('- secret'), replay?.text.split('\n').find((l) => l.includes('secret')) ?? '')
check('R5 项目条目 id 进 injectedIds', !!replay && [alphaOverview.id, alphaDecision.id, alphaTodo.id].every((id) => replay.injectedIds.includes(id)), `ids=${replay?.injectedIds.join(',') ?? ''}`)
check('R6 最近两条写入给摘要，较旧只留指针', !!replay && replay.text.includes('WRITTEN_7_BODY') && replay.text.includes('WRITTEN_6_BODY') && !replay.text.includes('WRITTEN_0_BODY') && replay.text.includes(writtenRows[0].id) && replay.text.includes('W0 标题'), replay?.text.split('\n').filter((l) => l.includes('WRITTEN_') || l.includes('W0 标题')).join(' | ') ?? '')
check('R7 写入段 injectedIds 仍记全 8 条', !!replay && writtenRows.every((r) => replay.injectedIds.includes(r.id)), `ids=${replay?.injectedIds.join(',') ?? ''}`)

const replayLegacy = Meow.buildReinjection(db, ws, writtenSid, ['beta', 'gamma'], {
  injectMode: 'legacy',
  reinjectMode: 'lean',
  currentProject: 'alpha',
  hidden,
  injectMaxChars: 0,
}, dir)
check('R8 legacy 重放仍完整展开当前项目', !!replayLegacy && replayLegacy.text.includes(longTail) && replayLegacy.text.includes('ALPHA_OVERVIEW_HEAD'), replayLegacy?.text.split('\n').find((l) => l.includes(longTail)) ?? '')

const replayBounded = Meow.buildReinjection(db, ws, writtenSid, ['beta', 'gamma'], {
  injectMode: 'compiler',
  currentProject: 'alpha',
  hidden,
  injectMaxChars: 1800,
}, dir)
check('R9 显式 injectMaxChars 继续压低 compiler 重放', !!replayBounded && replayBounded.text.length <= 1800, replayBounded === null ? 'null' : `${replayBounded.text.length} chars`)

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} (${pass} pass, ${fail} fail)`)
if (fail > 0) process.exitCode = 1
