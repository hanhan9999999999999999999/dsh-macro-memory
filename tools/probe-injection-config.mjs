import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'macro-probe-injection-config-'))
const home = join(tmp, 'home')
mkdirSync(home, { recursive: true })
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const V = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)
const { createMiniHost } = await import(pathToFileURL(join(root, 'lib/core/mini-host.js')).href)
const src = readFileSync(join(root, 'vendor/meow-memory/lib/index.js'), 'utf8')
let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS ${name}  ${detail}`)
  } else {
    fail += 1
    bad.push(`${name}  ${detail}`)
    console.log(`FAIL ${name}  ${detail}`)
  }
}

const dir = '.dsh-meow'
const query = '打包发布流程构建上传'
const wiring = src.slice(src.indexOf('const hit = buildHitInjection(db, ws, sid, text, {'), src.indexOf('}, resolved.projectDir);', src.indexOf('const hit = buildHitInjection(db, ws, sid, text, {')))
ok('P655a 自动命中传入用户设置的重新候选轮数', wiring.includes('injectReinjectTurns: resolved.injectReinjectTurns,'))
ok('P655b 自动命中传入用户设置的长度惩罚', wiring.includes('injectLengthPenalty: resolved.injectLengthPenalty,'))
ok('P655c 自动命中传入用户设置的三段式开关', wiring.includes('lessonSection: resolved.lessonSection,'))
ok('P655d 自动命中传入用户设置的三段式预算', wiring.includes('lessonSectionMax: resolved.lessonSectionMax'))

async function scenario(name, cfg) {
  const ws = join(tmp, name)
  mkdirSync(ws, { recursive: true })
  V.enableWorkspaceTrust(home)
  V.trustWorkspace(ws, 'p655-probe')
  const db = V.getDb(ws, dir)
  let handler = null
  const host = createMiniHost({ logger: { debug() {}, info() {}, warn() {}, error() {} } })
  const originalOn = host.ctx.on.bind(host.ctx)
  host.ctx.on = (event, fn) => {
    if (event === 'agent/pre-step') handler = fn
    return originalOn(event, fn)
  }
  await V.apply(host.ctx, { projectDir: dir, promptLang: 'zh', autoMigrate: false, injectRepeatSim: 0, injectFloor: 0.01, injectQuestionFloor: 1, hitTopK: 1, injectMarginRatio: 0, injectBodyMax: 500, ...cfg })
  const agent = { session: { header: { id: `p655-${name}`, cwd: ws }, events: [{ type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '早先的问候' }] } }] } }
  return {
    db,
    agent,
    host,
    ws,
    sid: agent.session.header.id,
    async hook(text) {
      const user = { source: { kind: 'user' }, content: [{ type: 'text', text }] }
      const decision = { kind: 'enter', messages: [user] }
      const out = await handler({ agent, messages: decision.messages, signal: { aborted: false } }, async () => decision)
      const extra = out.messages.filter((m) => m !== user)
      return { text: extra.map((m) => JSON.stringify(m.content)).join('\n'), count: extra.length }
    },
    log() {
      return readFileSync(join(ws, dir, 'dream-debug.log'), 'utf8')
    },
  }
}

const seedFour = (db) => Array.from({ length: 4 }, (_, i) => db.insert({ level: 'fact', project: '全局', content: `打包发布流程要先跑构建再上传产物，第${i + 1}条。` }).id)

{
  const s = await scenario('turns-two', { injectReinjectTurns: 2 })
  const ids = seedFour(s.db)
  const picked = []
  for (let round = 1; round <= 6; round += 1) {
    const r = await s.hook(query)
    picked.push(ids.find((id) => r.text.includes(id)) ?? null)
  }
  ok('P655e 设置隔 2 轮放回：前四轮各命中一条，未按旧默认 12 轮提前耗尽', picked.slice(0, 4).every((id, i) => id !== null && new Set(picked.slice(0, i + 1)).size === i + 1), JSON.stringify(picked))
  ok('P655f 第 5 轮把第 1 轮的条目放回，命中账写明 reinject=2、released=1', picked[4] !== null && picked[4] === picked[0] && /hit=yes .*released=1 reinject=2 /.test(s.log()), `round1=${picked[0]} round5=${picked[4]}`)
  await s.host.dispose()
}

{
  const s = await scenario('turns-zero', { injectReinjectTurns: 0 })
  const ids = seedFour(s.db)
  const picked = []
  for (let round = 1; round <= 6; round += 1) {
    const r = await s.hook(query)
    picked.push(ids.find((id) => r.text.includes(id)) ?? null)
  }
  ok('P655g 设置为 0 轮：四条各命中一次后仍永久排除，不因其它记录的轮次被放回', picked.slice(0, 4).every((id) => id !== null) && new Set(picked.slice(0, 4)).size === 4 && picked[4] === null && picked[5] === null && !/hit=yes .*released=[1-9]/.test(s.log()), JSON.stringify(picked))
  await s.host.dispose()
}

const lesson = '打包发布流程要先跑构建再上传产物。\n## 何时用\n打包发布流程\n## 步骤\n先跑构建再上传产物保留完整记录\n## 坑\n跳过检查会导致构建丢失产物'
{
  const s = await scenario('section-on', { injectReinjectTurns: 0, lessonSection: true, lessonSectionMax: 42 })
  s.db.insert({ level: 'lesson', project: '全局', content: lesson })
  const r = await s.hook(query)
  ok('P655h 开启三段式后，真实自动命中给出压缩后的何时用与步骤', r.text.includes('何时用：打包发布流程；步骤：①先跑构建再上传产物保留完整记录') && !r.text.includes('## 何时用'), r.text.slice(0, 260))
  ok('P655i 上限 42 生效：先按现有规则丢掉坑段，不把未压缩的原文塞回去', !r.text.includes('坑：') && !r.text.includes('跳过检查会导致构建丢失产物') && r.count === 1, r.text.slice(0, 260))
  await s.host.dispose()
}

{
  const s = await scenario('section-off', { injectReinjectTurns: 0, lessonSection: false, lessonSectionMax: 42 })
  s.db.insert({ level: 'lesson', project: '全局', content: lesson })
  const r = await s.hook(query)
  ok('P655j 关态对照：仍保留原文与小标题', r.text.includes('## 何时用') && r.text.includes('跳过检查会导致构建丢失产物') && !r.text.includes('何时用：打包发布流程'), r.text.slice(0, 220))
  await s.host.dispose()
}

{
  const s = await scenario('idle-two', { injectReinjectTurns: 2 })
  const ids = Array.from({ length: 2 }, (_, i) => s.db.insert({ level: 'fact', project: '全局', content: `打包发布流程要先跑构建再上传产物，第${i + 1}条。` }).id)
  const picked = []
  for (let round = 1; round <= 6; round += 1) {
    const r = await s.hook(query)
    picked.push(ids.find((id) => r.text.includes(id)) ?? null)
  }
  ok('P656a 两个候选、每轮只取一条：前两轮各命中一次，候选池暂时见底', picked.slice(0, 2).every((id) => id !== null) && picked[0] !== picked[1], JSON.stringify(picked))
  ok('P656b 见底后的第 3、4 轮没有新候选，照常不注入', picked[2] === null && picked[3] === null, JSON.stringify(picked.slice(2, 4)))
  ok('P656c 空轮也推进经过的轮次：第 5 轮放回第 1 条，不会永久锁死', picked[4] !== null && picked[4] === picked[0], JSON.stringify(picked))
  ok('P656d 第 6 轮放回第 2 条，盖章后重新开始各自的窗口', picked[5] !== null && picked[5] === picked[1], JSON.stringify(picked))
  await s.host.dispose()
}

{
  const s = await scenario('idle-other-topic', { injectReinjectTurns: 2 })
  const id = s.db.insert({ level: 'fact', project: '全局', content: '打包发布流程要先跑构建再上传产物。' }).id
  const picked = []
  for (const text of [query, '今晚吃酸菜鱼火候怎么样', '窗外下雨了', '明天适合晒被子', query]) {
    const r = await s.hook(text)
    picked.push(r.text.includes(id) ? id : null)
  }
  ok('P656e 后续几轮聊别的话题、自动命中为空，也都算经过的轮次；回到原话题时已过窗口就放回', picked[0] === id && picked.slice(1, 4).every((x) => x === null) && picked[4] === id, JSON.stringify(picked))
  await s.host.dispose()
}

try { V.closeAllDbs?.() } catch {}
try { rmSync(tmp, { recursive: true, force: true }) } catch {}
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  probe-injection-config：${pass}/${pass + fail}`)
if (fail > 0) process.exit(1)
