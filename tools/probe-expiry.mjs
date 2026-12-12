/**
 * 新鲜度过期探针（F9）。
 *
 * 只认「明确截止语义」：截止/到期/deadline/due/… 或「今天/明天/3 天后 + 要做的事」。
 * 历史陈述里的日期（「0.48.0 在 2026-12-05 发布」）不许当成到期日。
 *
 * 用法：node tools/probe-expiry.mjs
 */
import { at } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-expiry-home-'))
process.env.DSH_HOME = home

const stubDir = mkdtempSync(join(tmpdir(), 'macro-expiry-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(
  stubFile,
  `export function createUserMessage(init) { return { role: 'user', ...init } }
export function boundContextSummary(text) { return String(text).slice(0, 120) }
export default { createUserMessage, boundContextSummary }
`,
  'utf8',
)
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@deepseek-ai/dsh-llm') return { url: pathToFileURL(stubFile).href, shortCircuit: true }
    return nextResolve(specifier, context)
  },
})

let failures = 0
function check(label, ok, extra) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : '  ' + extra}`)
  if (!ok) failures++
}

const noop = () => {}
const disposers = []
const tools = new Map()
const prompts = []
const registeredCommands = []
const registeredRoutes = []
const services = {
  commands: { register(def) { registeredCommands.push(def); return noop }, list: () => registeredCommands },
  webServer: { register(route) { registeredRoutes.push(route); return noop }, registerRoutes: () => noop, route: () => noop },
  sessionPersistence: { list: async () => [] },
  tools: {
    register(def) { tools.set(def.name, def); return () => tools.delete(def.name) },
    get: (name) => tools.get(name),
    list: () => [...tools.keys()],
  },
  systemPrompt: {
    section(decl) { prompts.push({ kind: 'section', decl }); return noop },
    context(decl) { prompts.push({ kind: 'context', decl }); return noop },
    tools: noop,
    variable: noop,
  },
}

function makeCtx(parent = null) {
  const base = {
    get: (name) => services[name],
    effect(fn) {
      const d = typeof fn === 'function' ? fn() : undefined
      if (typeof d === 'function') disposers.push(d)
      return () => {}
    },
    on() { return noop },
    inject(deps, cb) { return typeof cb === 'function' ? cb(makeCtx(base)) : base },
    plugin(mod, cfg) {
      const apply = typeof mod === 'function' ? mod : mod?.apply
      if (typeof apply === 'function') {
        try { return apply(makeCtx(base), cfg) } catch (err) { console.log(`  (子插件 apply 抛错：${err.message})`) }
      }
      return undefined
    },
    tools: services.tools,
    systemPrompt: services.systemPrompt,
    logger: { debug: noop, info: noop, warn: (m) => console.log('  [warn]', m), error: noop },
    webServer: { registerRoutes: () => noop, route: () => noop },
    connection: { on: () => noop },
    settings: { get: () => undefined, set: noop, watch: () => noop },
    configEditor: { register: () => noop },
    reflect: { get: () => undefined },
    session: null,
  }
  return new Proxy(base, {
    get(t, k) {
      if (k in t) return t[k]
      return noop
    },
  })
}

const host = await import(pathToFileURL(at('lib', 'index.js')).href)
const fake = makeCtx()
const workspace = join(home, 'ws')
const storeDir = join(home, 'store')
mkdirSync(workspace, { recursive: true })
mkdirSync(storeDir, { recursive: true })
const ret = host.apply(fake, { meow: { homeDir: storeDir, promptLang: 'zh' }, nebula: {} })
if (ret && typeof ret.then === 'function') await ret
await new Promise((r) => setTimeout(r, 1200))

const Meow = await import(pathToFileURL(at('vendor', 'meow-memory', 'lib', 'index.js')).href)
try { Meow.getDb(workspace, '.dsh-meow') } catch (err) { check('探针：建库失败', false, err.message) }

const expiry = await import(pathToFileURL(at('lib', 'macro', 'expiry.js')).href)
const fusion = await import(pathToFileURL(at('lib', 'macro', 'fusion.js')).href)

const base = new Date(2026, 11, 5, 10, 0, 0).getTime()
const dayEnd = (y, m, d) => new Date(y, m - 1, d, 23, 59, 59, 999).getTime()
const fmt = (ts) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ── A. 纯解析 ───────────────────────────────────────────────────────────────
check('A1 模块导出 parseExpiryHint', typeof expiry.parseExpiryHint === 'function')
check('A2 模块导出 inferExpiry', typeof expiry.inferExpiry === 'function')
check('A3 模块导出 expiryOf', typeof expiry.expiryOf === 'function')
check('A4 模块导出 expiryStateOf', typeof expiry.expiryStateOf === 'function')
check('A5 模块导出 expiryNote', typeof expiry.expiryNote === 'function')

check('A6 绝对日期解析到当天 23:59:59.999', expiry.parseExpiryHint('2026-12-31') === dayEnd(2026, 12, 31), String(expiry.parseExpiryHint('2026-12-31')))
check('A7 中文年月日', expiry.parseExpiryHint('2026年12月31日') === dayEnd(2026, 12, 31))
check('A8 明天 = base+1 天', expiry.parseExpiryHint('明天', base) === dayEnd(2026, 12, 6))
check('A9 今晚 = 当天结束', expiry.parseExpiryHint('今晚', base) === dayEnd(2026, 12, 5))
check('A10 3 天后', expiry.parseExpiryHint('3天后', base) === dayEnd(2026, 12, 8))
check('A11 下周一', fmt(expiry.parseExpiryHint('下周一', base)) === '2026-12-07', fmt(expiry.parseExpiryHint('下周一', base)))
check('A12 下周五', fmt(expiry.parseExpiryHint('下周五', base)) === '2026-12-11', fmt(expiry.parseExpiryHint('下周五', base)))
check('A13 月底 = 当月最后一天', fmt(expiry.parseExpiryHint('月底', base)) === '2026-12-31')
check('A14 年底 = 当年最后一天', fmt(expiry.parseExpiryHint('年底', base)) === '2026-12-31')
check('A15 英文 by 日期', expiry.parseExpiryHint('by 2026-12-31') === dayEnd(2026, 12, 31))
check('A16 不是日期返回 null', expiry.parseExpiryHint('不是日期', base) === null)
check('A17 expiryOn 默认开', expiry.expiryOn({}) === true)
check('A18 expiryOn 可关', expiry.expiryOn({ expiry: false }) === false)

check('B1 截止日期可推断', expiry.inferExpiry('截止 2026-12-31 前完成 F9 验收', base) === dayEnd(2026, 12, 31))
check('B2 今天下午要做的事', expiry.inferExpiry('今天下午要把计划写完', base) === dayEnd(2026, 12, 5))
check('B3 明天上午开会', expiry.inferExpiry('明天上午 10 点开会', base) === dayEnd(2026, 12, 6))
check('B4 历史发布日期不算到期', expiry.inferExpiry('0.48.0 在 2026-12-05 发布', base) === null)
check('B5 普通日期记录不算到期', expiry.inferExpiry('2026-12-31 的会议记录', base) === null)
check('B6 今天天气不算到期', expiry.inferExpiry('今天天气很好', base) === null)
check('B7 以前不算到期', expiry.inferExpiry('以前住在杭州', base) === null)

const past = base - 5 * 86400000
check('C1 过期状态', expiry.expiryStateOf(past, base).expired === true)
check('C2 过期天数', expiry.expiryStateOf(past, base).days === 5, String(expiry.expiryStateOf(past, base).days))
check('C3 未来状态', expiry.expiryStateOf(dayEnd(2026, 12, 31), base).expired === false)
const expiredNote = expiry.expiryNote(past, base)
check('C4 过期提示含“已过期”和日期', expiredNote.includes('已过期') && expiredNote.includes('2026-11-30'), expiredNote)
check('C5 过期提示明说未删除', expiredNote.includes('未删除'), expiredNote)
check('C6 未来提示含“到期”', expiry.expiryNote(dayEnd(2026, 12, 31), base).includes('到期'))

// ── D. 旁表 ─────────────────────────────────────────────────────────────────
const ws = workspace
const dir = '.dsh-meow'
check('D1 保存到期时间', expiry.saveExpiry({ workspace: ws, dir, id: 'exp-a', at: dayEnd(2026, 12, 31), hint: '2026-12-31', source: 'explicit' }) === true)
const one = expiry.readExpiry({ workspace: ws, dir, id: 'exp-a' })
check('D2 读出同一条', one.expiry?.at === dayEnd(2026, 12, 31), JSON.stringify(one))
check('D3 读不到给 missing', expiry.readExpiry({ workspace: ws, dir, id: 'exp-none' }).missing === 'not-found')
expiry.saveExpiry({ workspace: ws, dir, id: 'exp-b', at: dayEnd(2026, 12, 30), hint: '2026-12-30', source: 'explicit' })
check('D4 短 id 命中多条不猜', expiry.readExpiry({ workspace: ws, dir, id: 'exp-' }).missing === 'ambiguous')
const map = expiry.readExpiries({ workspace: ws, dir, ids: ['exp-a', 'exp-b', 'exp-none'] })
check('D5 批量读出', map.size === 2 && map.has('exp-a') && map.has('exp-b'), String(map.size))
check('D6 清除到期', expiry.clearExpiry({ workspace: ws, dir, id: 'exp-b' }) === true && expiry.readExpiry({ workspace: ws, dir, id: 'exp-b' }).missing === 'not-found')
// D7：正文里日期被改掉之后，旁表那行必须跟着清，否则读侧还在念「已过期」
expiry.saveExpiry({ workspace: ws, dir, id: 'exp-c', at: dayEnd(2026, 11, 30), hint: '2026-11-30', source: 'explicit' })
const staleNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-c', content: '这条已经没有截止日期了', explicit: '', at: base })
check('D7a 正文没日期时清掉旧到期行', expiry.readExpiry({ workspace: ws, dir, id: 'exp-c' }).missing === 'not-found' && staleNote.includes('清掉'), staleNote)
const keepNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-none', content: '本来就没有到期行', explicit: '', at: base })
check('D7b 本来没有到期行时不多嘴', keepNote === '', JSON.stringify(keepNote))
const badHint = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-none', content: '随便写点什么', explicit: '不是日期', at: base })
check('D7c 显式提示认不出时照旧明说', badHint.includes('没认出日期'), badHint)

// ── E. 端到端写入/读侧 ────────────────────────────────────────────────────────
const exec = { agent: { session: { header: { cwd: workspace, id: 'sess-expiry' } } } }
const run = (name, args) => tools.get(name).execute(args, exec)
const kw = ['F9', 'expiry', '过期', '截止', '验收', '探针', '日期', '提醒']
const contentInfer = 'F9EXPIRY 截止 2026-12-31 前交付验收稿'
const w1 = await run('memory_remember', { content: contentInfer, project: '过期探针', keywords: kw, importance: 2 })
check('E1 写入有回执', typeof w1 === 'string' && w1.length > 0, String(w1).slice(0, 80))
const db = Meow.getDb(workspace, '.dsh-meow')
const row1 = db.p('SELECT id, created_at FROM fact WHERE content = ?').get(contentInfer)
check('E2 能从 fact 找到新条', Boolean(row1?.id), JSON.stringify(row1))
const r1 = await run('memory_read', { id: row1?.id ?? '', neighbors: 0 })
check('E3 读侧提示到期', String(r1).includes('到期') && String(r1).includes('2026-12-31'), String(r1).slice(-300))

const contentPast = 'F9EXPIRY 这条已经过期，别再当成现状'
const w2 = await run('memory_remember', { content: contentPast, project: '过期探针', keywords: kw, importance: 2, expires_hint: '2026-11-30' })
const row2 = db.p('SELECT id FROM fact WHERE content = ?').get(contentPast)
check('E4 显式过期写入成功', Boolean(row2?.id), String(w2).slice(0, 80))
const r2 = await run('memory_read', { id: row2?.id ?? '', neighbors: 0 })
check('E5 读侧提示已过期', String(r2).includes('已过期') && String(r2).includes('2026-11-30'), String(r2).slice(-300))

const contentHistory = 'F9EXPIRY 0.48.0 在 2026-12-05 发布'
const w3 = await run('memory_remember', { content: contentHistory, project: '过期探针', keywords: kw, importance: 2 })
const row3 = db.p('SELECT id FROM fact WHERE content = ?').get(contentHistory)
check('E6 历史日期写入成功', Boolean(row3?.id), String(w3).slice(0, 80))
const r3 = await run('memory_read', { id: row3?.id ?? '', neighbors: 0 })
check('E7 历史日期不被当成到期', !String(r3).includes('到期'), String(r3).slice(-200))

const s1 = await run('memory_search', { query: 'F9EXPIRY', project: '过期探针', k: 10, expand: false })
check('E8 过期条仍在检索结果里', String(s1).includes('已过期') || String(s1).includes('到期'), String(s1).slice(-400))
check('E9 检索没有删掉过期条', String(s1).includes(contentPast.slice(0, 8)) || String(s1).includes(row2?.id ?? 'x'), String(s1).slice(-400))

const sBadProject = await run('memory_search', { query: 'F9EXPIRY', project: '没有这个项目', k: 10, expand: false })
check('E9b project 零命中说明这是硬过滤', String(sBadProject).includes('project 是硬过滤') && String(sBadProject).includes('去掉过滤'), String(sBadProject).slice(-300))
check('E9c project 零命中给出项目名可能写错的方向', String(sBadProject).includes('项目名写错') || String(sBadProject).includes('别的项目'), String(sBadProject).slice(-300))

const sGoodProject = await run('memory_search', { query: 'F9EXPIRY', project: '过期探针', k: 10, expand: false })
check('E9d 正常命中不出现 project 零命中提示', !String(sGoodProject).includes('project 是硬过滤'), String(sGoodProject).slice(-300))
check('E9e 错误项目名不再冒充「工作区还没有记忆」', !String(sBadProject).includes('工作区还没有记忆'), String(sBadProject).slice(-300))

// [0.51.9] 光说「项目名可能写错」还不够：库里已有真实名字时要把候选说出来。
const sTypoProject = await run('memory_search', { query: 'F9EXPIRY', project: '过期探', k: 10, expand: false })
check(
  'E9f project 零命中时列出最接近的真实项目名',
  String(sTypoProject).includes('最接近的项目名是') &&
    String(sTypoProject).includes('「过期探针」') &&
    String(sTypoProject).includes('3 条'),
  String(sTypoProject).slice(-400),
)
check(
  'E9g 项目名精确存在时不误报「写错」',
  !String(sGoodProject).includes('最接近的项目名是'),
  String(sGoodProject).slice(-300),
)
check(
  'E9h 没有近似项目时不硬编候选',
  !String(sBadProject).includes('最接近的项目名是'),
  String(sBadProject).slice(-300),
)

const u1 = await run('memory_update', { id: row1?.id ?? '', expires_hint: '2026-12-15' })
const r4 = await run('memory_read', { id: row1?.id ?? '', neighbors: 0 })
const tail4 = String(r4).slice(Math.max(0, String(r4).lastIndexOf('⏳')))
check('E10 更新到期提示', String(u1).includes('到期') && tail4.includes('2026-12-15'), String(r4).slice(-220))

const u2 = await run('memory_update', { id: row1?.id ?? '', project: '过期探针-改' })
const r5 = await run('memory_read', { id: row1?.id ?? '', neighbors: 0 })
check('E11 只改项目不抹到期', String(u2).includes('已更新') || String(u2).includes('更新'), String(r5).slice(-220))
check('E11b 到期仍在', String(r5).includes('2026-12-15'), String(r5).slice(-220))

const u3 = await run('memory_update', { id: row1?.id ?? '', expires_hint: 'none' })
const r6 = await run('memory_read', { id: row1?.id ?? '', neighbors: 0 })
check('E12 清除到期', String(u3).includes('清除') && !String(r6).includes('到期'), String(r6).slice(-220))

// ── F. 融合排序：过期压后但不消失 ────────────────────────────────────────────
const hits = [
  { id: 'aaaaaaaa-1111', content: '旧', score: 9, updated_at: base },
  { id: 'bbbbbbbb-2222', content: '新', score: 8, updated_at: base },
]
const plain = fusion.fuseRanked({ localHits: hits, graphNodes: [] })
check('F1 不过期时顺序照旧', plain.rows[0]?.uid === 'aaaaaaaa-1111', plain.rows.map((r) => r.uid).join(','))
const demoted = fusion.fuseRanked({ localHits: hits, graphNodes: [], expiredIds: new Set(['aaaaaaaa-1111']) })
check('F2 过期条被压后', demoted.rows[0]?.uid === 'bbbbbbbb-2222', demoted.rows.map((r) => r.uid).join(','))
check('F3 过期条仍在榜上', demoted.rows.length === 2 && demoted.rows[1]?.expired === true)

console.log('---')
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`)
console.log(`临时 DSH_HOME：${home}`)
if (failures === 0) {
  for (const d of disposers) { try { d() } catch {} }
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(stubDir, { recursive: true, force: true }) } catch {}
}
process.exit(failures === 0 ? 0 : 1)
