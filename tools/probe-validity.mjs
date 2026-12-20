#!/usr/bin/env node
// 时间有效版本 + 来源与冲突解释的量尺（0.44.0）。
//
// 为什么要有这一支：`memory_search` 以前只能回答「现在库里有什么」，回答不了「当时库里是什么」。
// 这条线最容易骗人的地方是「回执里写了 as_of，正文却还是现在的」——所以这里不验文案，直接拿
// 两个时间点的正文对拍：旧时刻必须端出旧正文，默认检索必须仍是新正文，且默认路径逐位不变。
//
// 另外三条钉住的是旁表的边界：
//   写正文才留版本    hit_count / last_accessed_at 这类读计数不许制造新版本；
//   老库要补账        已有条目第一次打开时按 created_at 补一条开放版本，不能查不到；
//   冲突要能解释      同项目高重叠的两条都活着时，why 必须点名对方并说清「两条都还在用」。
//
// 不做的事：不连主人的真库（临时目录 + 独立 meow dir），不看 wall clock（时间点全是字面量）。
import { root } from './_root.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const tmpHome = mkdtempSync(join(tmpdir(), 'macro-validity-home-'))
process.env.DSH_HOME = tmpHome
const ws = mkdtempSync(join(tmpdir(), 'macro-validity-ws-'))
process.on('exit', () => {
  try { rmSync(tmpHome, { recursive: true, force: true }) } catch {}
  try { rmSync(ws, { recursive: true, force: true }) } catch {}
})

const meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const adminMod = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'admin.js')).href)
const { buildWhy } = await import(pathToFileURL(join(root, 'lib', 'macro', 'why.js')).href)

let pass = 0
let fail = 0
function check(label, ok, extra) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}
const safe = (fn, miss = '（报错）') => {
  try { return fn() } catch (e) { return `${miss}${e?.message ?? e}` }
}
const clip = (s, n = 160) => String(s ?? '').replace(/\s+/g, ' ').slice(0, n)

const DIR = '.dsh-meow-validity'
const exec = { agent: { session: { header: { cwd: ws, id: 'probe-validity' } } } }
const db = meow.getDb(ws, DIR)

const T0 = Date.parse('2026-01-01T00:00:00.000Z')
const T1 = Date.parse('2026-01-01T01:00:00.000Z')
const ID = 'valid001-1111-2222-3333-444444444444'

const first = db.insert({
  id: ID,
  level: 'fact',
  title: '部署端口',
  content: '部署端口是 8080，生产环境走网关',
  project: '部署',
  keywords: ['部署', '端口', '网关'],
  created_at: T0,
  updated_at: T0,
  status: 'active',
})
check('A1 第一次写入落一条开放有效期', safe(() => {
  const h = meow.validityHistory?.(db, ID) ?? []
  return h.length === 1 && Number(h[0].valid_from) === T0 && h[0].valid_until == null && String(h[0].content).includes('8080')
}), clip(safe(() => JSON.stringify(meow.validityHistory?.(db, ID) ?? []))))

// 读计数不是新版本：search 会 bumpHit，若也留版本，一天下来版本表会比记忆本身还大。
safe(() => db.bumpHit?.('fact', ID))
safe(() => db.p('UPDATE fact SET hit_count = hit_count + 1, last_accessed_at = ? WHERE id = ?').run(Date.now(), ID))
const afterHit = safe(() => meow.validityHistory?.(db, ID)?.length)
check('A2 hit_count / last_accessed_at 不制造新版本', afterHit === 1, `versions=${afterHit}`)

const second = db.update('fact', ID, {
  content: '部署端口改成 9090，测试环境走直连',
  title: '部署端口（新）',
  updated_at: Date.now(),
})
check('A3 正文改动闭合旧版本、开出新版本', safe(() => {
  const h = meow.validityHistory?.(db, ID) ?? []
  const old = h.find((v) => String(v.content).includes('8080'))
  const now = h.find((v) => String(v.content).includes('9090'))
  return h.length === 2 && old && old.valid_until != null && now && now.valid_until == null
}), clip(safe(() => JSON.stringify(meow.validityHistory?.(db, ID) ?? []))))

check('A4 validityAt(T1) 取回旧正文', safe(() => {
  const v = meow.validityAt?.(db, ID, T1)
  return v && String(v.content).includes('8080') && String(v.content).indexOf('9090') < 0
}), clip(safe(() => JSON.stringify(meow.validityAt?.(db, ID, T1)))))

const tool = meow.searchTool(DIR)
const base = { query: '部署端口', k: 5, content_max: 0, band_keep: false, dedupe: false, expand: false }
const nowHit = await tool.execute(base, exec)
const oldHit = await tool.execute({ ...base, as_of: new Date(T1).toISOString() }, exec)
const nowValue = nowHit?.value ?? nowHit
const oldValue = oldHit?.value ?? oldHit
const nowContent = String(nowValue?.hits?.[0]?.content ?? '')
const oldContent = String(oldValue?.hits?.[0]?.content ?? '')
if (!nowContent) console.log('DEBUG nowHit', clip(JSON.stringify(nowHit), 700))
check('B1 默认检索仍是现在的正文', nowContent.includes('9090') && !nowContent.includes('8080'), clip(nowContent))
check('B2 as_of 检索端出当时的正文', oldContent.includes('8080') && !oldContent.includes('9090'), clip(oldContent))
check('B3 as_of 回执说清这是回溯而不是当下', /as_of|回溯/.test(String(oldValue?.note ?? '')), clip(oldValue?.note))
check('B4 search schema 暴露 as_of', Boolean(tool.parameters?.properties?.as_of), Object.keys(tool.parameters?.properties ?? {}).join(','))

// 老库降级：把版本全删掉，模拟 0.43.1 及以前的库；不迁移、不复制正文，按 created_at 合成首版。
const ID2 = 'valid002-1111-2222-3333-444444444444'
db.insert({
  id: ID2,
  level: 'lesson',
  title: '旧库条目',
  content: '老库里的条目也要能按时间查',
  project: '部署',
  keywords: ['老库', '时间'],
  created_at: T0 + 5000,
  updated_at: T0 + 5000,
  status: 'active',
})
safe(() => db.p(`DELETE FROM memory_validity WHERE memory_id = ?`).run(ID2))
check('C1 老库降级：没有版本账也能按 created_at 回答当时版本', safe(() => {
  const h = meow.validityHistory?.(db, ID2) ?? []
  return h.length === 1 && h[0].virtual === true && Number(h[0].valid_from) === T0 + 5000 && h[0].valid_until == null && String(h[0].content).includes('老库')
}), clip(safe(() => JSON.stringify(meow.validityHistory?.(db, ID2) ?? []))))

// 冲突解释：同项目、同层、高重叠，两条都活着。
const IDA = 'valid00a-1111-2222-3333-444444444444'
const IDB = 'valid00b-1111-2222-3333-444444444444'
db.insert({
  id: IDA, level: 'fact', title: '网关端口 A', content: '生产网关端口是 8080，改之前要发通告',
  project: '发布', keywords: ['网关', '端口', '生产'], created_at: T0 + 10000, updated_at: T0 + 10000, status: 'active',
})
db.insert({
  id: IDB, level: 'fact', title: '网关端口 B', content: '生产网关端口是 9090，改之前不用发通告',
  project: '发布', keywords: ['网关', '端口', '生产'], created_at: T0 + 20000, updated_at: T0 + 20000, status: 'active',
})

const adminTool = (() => {
  try {
    return adminMod.createAdmin({ flow: null, bridge: null, meowDir: () => DIR })
  } catch (e) {
    return null
  }
})()
const whySchema = adminTool?.parameters
check('D1 memory_admin 暴露 why 动作与 compare 参数',
  Boolean(whySchema?.properties?.action?.enum?.includes('why')) && Boolean(whySchema?.properties?.compare),
  clip(safe(() => JSON.stringify(whySchema?.properties?.action?.enum ?? []))))

const why = adminTool
  ? await adminTool.execute({ action: 'why', id: IDA, compare: IDB }, exec)
  : ''
const whyText = String(why)
check('D2 why 说清来源：创建时间 / 会话 / 命中', whyText.includes('来源') && whyText.includes('2026-01-01') && whyText.includes('命中'), clip(whyText, 220))
const whyVersion = adminTool ? await adminTool.execute({ action: 'why', id: ID }, exec) : ''
const whyVersionText = String(whyVersion)
check('D3 why 说清版本链：改过几次、旧版本还能读', /版本/.test(whyVersionText) && /共\s*2\s*版/.test(whyVersionText) && whyVersionText.includes('8080'), clip(whyVersionText, 260))
check('D4 why 点名冲突对象并说两条都还在用', whyText.includes(IDB.slice(0, 8)) && /都还在用|冲突/.test(whyText), clip(whyText, 260))

const whySolo = adminTool ? await adminTool.execute({ action: 'why', id: ID2 }, exec) : ''
check('D5 没有同题冲突时明确说没有', /没有发现同题冲突/.test(String(whySolo)), clip(whySolo, 200))

// [P634] 同题解释的扫描窗口只应花在当前执行者看得见的候选上；别人的 private 不占位置。
const P634_TARGET = 'valid634-1111-2222-3333-444444444444'
const P634_VISIBLE = 'valid635-1111-2222-3333-444444444444'
const p634Base = {
  level: 'fact', project: 'P634 why 可见配额', keywords: ['P634', '同题'], status: 'active',
}
db.insert({
  ...p634Base, id: P634_TARGET, title: 'P634可见目标',
  content: 'Alpha 网关端口是 8080，生产环境走审计通道。',
  created_at: T0 + 100000, updated_at: T0 + 100000,
})
db.insert({
  ...p634Base, id: P634_VISIBLE, title: 'P634可见冲突标题',
  content: 'Alpha 网关端口是 9090，生产环境走审计通道。',
  created_at: T0 + 100001, updated_at: T0 + 100001,
})
const p634Opts = { workspace: ws, dir: DIR, id: P634_TARGET, limit: 3 }
const p634Before = buildWhy(p634Opts)
check('P634a 正对照：没有占位行时点名可见的同题冲突', p634Before.includes('P634可见冲突标题') && !p634Before.includes('没有发现同题冲突'), clip(p634Before, 300))
const p634Hidden = new Set()
for (let i = 0; i < 120; i += 1) {
  const id = `valid63h-${String(i).padStart(4, '0')}-2222-3333-444444444444`
  p634Hidden.add(id)
  db.insert({
    ...p634Base, id, title: `P634私有占位标题 ${i}`, content: '与网关端口无关的私有占位正文。',
    created_at: T0 + 200000 + i, updated_at: T0 + 200000 + i,
  })
}
const p634Scoped = buildWhy({ ...p634Opts, hidden: p634Hidden })
check('P634b 别人的 private 不占扫描窗口：仍点名可见冲突而非误报没有', p634Scoped.includes('P634可见冲突标题') && !p634Scoped.includes('没有发现同题冲突'), clip(p634Scoped.slice(p634Scoped.indexOf('### 同题冲突')), 420))
check('P634c 隐藏条目与正文不进解释', !p634Scoped.includes('P634私有占位标题') && !p634Scoped.includes('无关的私有占位正文'), clip(p634Scoped.slice(p634Scoped.indexOf('### 同题冲突')), 420))

// [P711] 同题扫描的可见配额已经不被 private 占用；其他可见项目也不能挤掉同项目的旧冲突。
const P711_TARGET = 'valid711-1111-2222-3333-444444444444'
const P711_CONFLICT = 'valid712-1111-2222-3333-444444444444'
const p711Base = { level: 'fact', project: 'P711 同题窗口', keywords: ['P711', '冲突'], status: 'active' }
db.insert({
  ...p711Base, id: P711_TARGET, title: 'P711目标',
  content: 'Alpha 网关端口是 8080，发布前必须核对生产审计通道。',
  created_at: T0 + 500000, updated_at: T0 + 500000,
})
db.insert({
  ...p711Base, id: P711_CONFLICT, title: 'P711本项目旧冲突',
  content: 'Alpha 网关端口是 9090，发布前必须核对生产审计通道。',
  created_at: T0 + 499000, updated_at: T0 + 499000,
})
const p711Opts = { workspace: ws, dir: DIR, id: P711_TARGET, limit: 3 }
const p711Control = buildWhy(p711Opts)
check('P711a 正对照：没有其他项目占位时点名本项目旧冲突', p711Control.includes('P711本项目旧冲突') && !p711Control.includes('没有发现同题冲突'), clip(p711Control.slice(p711Control.indexOf('### 同题冲突')), 360))
for (let i = 0; i < 119; i += 1) {
  db.insert({
    level: 'fact', id: `valid71u-${String(i).padStart(4, '0')}-3333-4444-5555-666666666666`,
    title: `P711无关项目 ${i}`, content: '完全不相关的烘焙配方与天气闲聊。',
    project: `P711无关项目${i}`, keywords: ['无关'], status: 'active',
    created_at: T0 + 600000 + i, updated_at: T0 + 600000 + i,
  })
}
const p711Under = buildWhy(p711Opts)
check('P711b 边界正对照：119 条其他项目记录之后，第 120 个名额仍可找到同项目冲突', p711Under.includes('P711本项目旧冲突') && !p711Under.includes('没有发现同题冲突'), clip(p711Under.slice(p711Under.indexOf('### 同题冲突')), 360))
db.insert({
  level: 'fact', id: 'valid71u-0119-3333-4444-5555-666666666666',
  title: 'P711无关项目 119', content: '完全不相关的烘焙配方与天气闲聊。',
  project: 'P711无关项目119', keywords: ['无关'], status: 'active',
  created_at: T0 + 600119, updated_at: T0 + 600119,
})
const p711Full = buildWhy(p711Opts)
check('P711c 120 条其他项目的新记录不占同项目扫描名额', p711Full.includes('P711本项目旧冲突') && !p711Full.includes('没有发现同题冲突') && !p711Full.includes('P711无关项目'), clip(p711Full.slice(p711Full.indexOf('### 同题冲突')), 420))

meow.closeAllDbs?.()
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
