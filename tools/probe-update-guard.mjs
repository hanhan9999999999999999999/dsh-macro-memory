#!/usr/bin/env node
// lesson 重写闸的量尺（0.58.0 · PLAN-GAIN P1-2）。
//
// 为什么要有这一支：lesson 记的是「下次怎么做事」，里面最值钱的是判据、失效边界和踩过的坑；
// 整段替换（content）会把它们一起换掉，而 patch/append 不会。所以闸门只拦「整段替换 lesson」，
// 且必须能证明三件事：
//   1. 拦得住：lesson 200 字整段换成一句话 → 退回「这次没改」，正文一个字不动；
//   2. 放得行：同一句带 rewrite: true 就写进去；fact 与短 lesson 不受影响；patch 不算重写；
//   3. 不是空转：CLI 真的有 --rewrite，update.js 真的调了 rewriteGuard。
//
// 红线：全程在 tmpdir 里建库，不碰主人的 .dsh-meow。
import { root } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'

const rev = await import(pathToFileURL(join(root, 'lib', 'macro', 'revisions.js')).href)
const bin = join(root, 'bin', 'macro-memory.mjs')
const updateSrc = readFileSync(join(root, 'lib', 'macro', 'defs', 'update.js'), 'utf8')
const cliSrc = readFileSync(bin, 'utf8')

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + (detail ? '  ' + detail : ''))
    console.log('FAIL ' + name + (detail ? '  ' + detail : ''))
  }
}

// ── 1. 纯函数：闸门认得四种情况 ────────────────────────────────────────────────
const long = '这一条 lesson 讲的是怎么改注入闸：先看窗口，再看分数，最后看条数。'.repeat(6)
ok('G1 lesson 200 字整段替换 → 拦下，理由里给出 rewrite: true', (() => {
  const r = rev.rewriteGuard(long, '改成一句话', { level: 'lesson' })
  return r.ok === false && r.why.includes('rewrite: true') && r.why.includes(String(long.length))
})(), `原文 ${long.length} 字`)
ok('G2 带 rewrite: true → 放行', rev.rewriteGuard(long, '改成一句话', { level: 'lesson', rewrite: true }).ok === true)
ok('G3 fact 不受闸（重写是常态）', rev.rewriteGuard(long, '一句话', { level: 'fact' }).ok === true)
ok('G4 短 lesson（< 120 字）不受闸', rev.rewriteGuard('短 lesson 一句', '改短', { level: 'lesson' }).ok === true)
ok('G5 正文没变 → 放行（不是重写）', rev.rewriteGuard(long, long, { level: 'lesson' }).ok === true)
ok('G6 阈值就是 120：119 放、120 拦', (() => {
  const a = 'x'.repeat(119)
  const b = 'x'.repeat(120)
  return rev.rewriteGuard(a, 'y', { level: 'lesson' }).ok === true && rev.rewriteGuard(b, 'y', { level: 'lesson' }).ok === false
})(), `REWRITE_MIN=${String(rev.REWRITE_MIN)}`)

// ── 2. 真 CLI：拦得住、放得行、别的路不误伤 ─────────────────────────────────────
const made = []
function sandbox(tag = 'guard') {
  const home = mkdtempSync(join(tmpdir(), `macro-${tag}-home-`))
  const ws = mkdtempSync(join(tmpdir(), `macro-${tag}-ws-`))
  made.push(home, ws)
  return { home, ws }
}
function run(ctx, argv) {
  const env = { ...process.env, DSH_HOME: ctx.home }
  try {
    const text = execFileSync(process.execPath, [bin, ...argv, '--cwd', ctx.ws, '--no-nebula'], {
      encoding: 'utf8',
      env,
      timeout: 120000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    return { code: 0, text }
  } catch (e) {
    return { code: e.status ?? -1, text: `${e.stdout ?? ''}${e.stderr ?? ''}` }
  }
}
function seed(ctx, level, content) {
  const t = run(ctx, ['trust', ctx.ws])
  if (!t.text.includes('已信任')) throw new Error(`trust 失败：${t.text}`)
  const r = run(ctx, ['remember', content, '--project', '探针', '--level', level, '--keywords', '探针,闸门,重写,课,更新,退出码,记忆,验证', '--json'])
  const m = /id=([0-9a-z]+)/.exec(r.text)
  if (!m) throw new Error(`remember 没回 id：${r.text}`)
  return m[1]
}
const ctx = sandbox()

try {
  const lessonId = seed(ctx, 'lesson', long)
  const blocked = run(ctx, ['update', lessonId, '--content', '改成一句话'])
  ok('G7 CLI：整段替换 lesson → 退出码非 0、回执以「这次没改」开头', blocked.code !== 0 && blocked.text.includes('这次没改'), `exit=${String(blocked.code)}`)
  ok('G8 CLI：理由指向 patch/append 与 rewrite: true', blocked.text.includes('patch') && blocked.text.includes('rewrite: true'))
  const afterBlocked = run(ctx, ['read', lessonId, '--json'])
  ok('G9 CLI：被拦之后正文一个字没动', afterBlocked.text.includes(long.slice(0, 12)) && !afterBlocked.text.includes('改成一句话'))

  const forced = run(ctx, ['update', lessonId, '--content', '改成一句话', '--rewrite'])
  const afterForced = run(ctx, ['read', lessonId, '--json'])
  ok('G10 CLI：带 --rewrite 就写进去', forced.code === 0 && afterForced.text.includes('改成一句话'), `exit=${String(forced.code)}`)

  const factId = seed(ctx, 'fact', long)
  const factEdit = run(ctx, ['update', factId, '--content', 'fact 改成一句话'])
  const afterFact = run(ctx, ['read', factId, '--json'])
  ok('G11 CLI：fact 整段替换照旧（闸只管 lesson）', factEdit.code === 0 && afterFact.text.includes('fact 改成一句话'))

  const patchId = seed(ctx, 'lesson', `${long}\n\n独家尾注：这一行只出现一次。`)
  const patched = run(ctx, ['update', patchId, '--patch', '独家尾注：=>改写过的尾注：'])
  ok('G12 CLI：lesson 用 --patch 增量改 → 放行', patched.code === 0, patched.text.split('\n').find((x) => x.includes('改完')) ?? '')

  const shortId = seed(ctx, 'lesson', '短 lesson：只改一句。')
  const shortEdit = run(ctx, ['update', shortId, '--content', '短 lesson：改过了。'])
  ok('G13 CLI：短 lesson 照旧能整段替换', shortEdit.code === 0)
} finally {
  for (const p of made) {
    try {
      rmSync(p, { recursive: true, force: true })
    } catch {
      /* 临时目录清不掉不算失败 */
    }
  }
}

// ── 3. 接线：不是只在探针里成立 ────────────────────────────────────────────────
ok(
  'G14 源码接线：update.js 在留底前调 rewriteGuard、schema 有 rewrite、CLI 有 --rewrite',
  updateSrc.includes('rewriteGuard(before, content') &&
    /rewrite:\s*\{\s*type:\s*'boolean'/.test(updateSrc) &&
    /put\('rewrite',\s*cliBool\(args,\s*'rewrite'\)\)/.test(cliSrc),
  [
    updateSrc.includes('rewriteGuard(before, content') ? 'guard' : 'no-guard',
    /rewrite:\s*\{\s*type:\s*'boolean'/.test(updateSrc) ? 'schema' : 'no-schema',
    /put\('rewrite',\s*cliBool\(args,\s*'rewrite'\)\)/.test(cliSrc) ? 'cli' : 'no-cli',
  ].join(' / '),
)

console.log('')
if (fail === 0) console.log(`\u001b[32mALL PASS（${pass} 条）\u001b[0m`)
else {
  console.log(`\u001b[31m${fail} FAILED / ${pass} passed\u001b[0m`)
  process.exitCode = 1
}
