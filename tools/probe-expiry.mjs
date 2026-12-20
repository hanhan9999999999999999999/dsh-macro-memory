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
import { spawnSync } from 'node:child_process'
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
const validDateTime = new Date(2026, 11, 5, 10, 30, 0, 0).getTime()
check('P315a 不存在的日期时间不许顺延', expiry.parseExpiryHint('2026-02-30 10:00', base) === null, String(expiry.parseExpiryHint('2026-02-30 10:00', base)))
check('P315b 越界小时不许顺延', expiry.parseExpiryHint('2026-12-05 25:00', base) === null, String(expiry.parseExpiryHint('2026-12-05 25:00', base)))
check('P315c 越界分钟不许顺延', expiry.parseExpiryHint('2026-12-05 10:60', base) === null, String(expiry.parseExpiryHint('2026-12-05 10:60', base)))
check('P315d 合法日期时间照旧精确解析', expiry.parseExpiryHint('2026-12-05 10:30', base) === validDateTime, String(expiry.parseExpiryHint('2026-12-05 10:30', base)))

check('B1 截止日期可推断', expiry.inferExpiry('截止 2026-12-31 前完成 F9 验收', base) === dayEnd(2026, 12, 31))
check('B2 今天下午要做的事', expiry.inferExpiry('今天下午要把计划写完', base) === dayEnd(2026, 12, 5))
check('B3 明天上午开会', expiry.inferExpiry('明天上午 10 点开会', base) === dayEnd(2026, 12, 6))
check('B4 历史发布日期不算到期', expiry.inferExpiry('0.48.0 在 2026-12-05 发布', base) === null)
check('B5 普通日期记录不算到期', expiry.inferExpiry('2026-12-31 的会议记录', base) === null)
check('B6 今天天气不算到期', expiry.inferExpiry('今天天气很好', base) === null)
check('B7 以前不算到期', expiry.inferExpiry('以前住在杭州', base) === null)

// [local-patch 2026-12-16 P392] 截止词必须和日期绑在同一截止句式里；
// 长日志里「到期旁表 / 到期提醒」这类技术词 + 历史发布日期，不算新的截止时间。
check('P392a 到期旁表等技术词不配历史日期，不误判到期', expiry.inferExpiry('P391（2026-12-16）预计算缓存不随到期旁表与时间失效：旧提醒仍在，没有删除。', base) === null, String(expiry.inferExpiry('P391（2026-12-16）预计算缓存不随到期旁表与时间失效：旧提醒仍在，没有删除。', base)))
const p392Long = 'dsh-macro-memory 0.70.0 已发（2026-12-15）。\n\n- P391（2026-12-16）预计算缓存不随到期旁表与时间失效：旧排序与过期尾注仍在。'
check('P392b 长日记同时含历史日期与到期旁表，仍不当成到期', expiry.inferExpiry(p392Long, base) === null, String(expiry.inferExpiry(p392Long, base)))
check('P392c 真正的「日期 + 到期」正例照常推断', expiry.inferExpiry('验收稿 2026-12-31 到期', base) === dayEnd(2026, 12, 31))
check('P392h 日期紧挨「到期旁表/到期提醒」技术词也不算到期', expiry.inferExpiry('2026-12-15 到期旁表上线', base) === null && expiry.inferExpiry('2026-12-15 到期提醒仍在', base) === null, `${String(expiry.inferExpiry('2026-12-15 到期旁表上线', base))} / ${String(expiry.inferExpiry('2026-12-15 到期提醒仍在', base))}`)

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
// [P456] SQLite 一条语句最多 32766 个变量；列表读到几万条时一次 IN 会失败，异常又被吞掉，整批过期标记消失。
const manyIds = Array.from({ length: 32770 }, (_, i) => `missing-exp-${i}`)
manyIds.push('exp-a')
const chunked = expiry.readExpiries({ workspace: ws, dir, ids: manyIds })
check('P456 超 32766 个 id 时 readExpiries 分批读取，过期记录仍读得出',
  chunked.size === 1 && chunked.get('exp-a')?.at === dayEnd(2026, 12, 31), `size=${chunked.size}`)
// ── D8 % 与 _ 是字面字符，不许当通配符（P22）────────────────
expiry.saveExpiry({ workspace: ws, dir, id: 'wild%1', at: dayEnd(2026, 12, 29), hint: '2026-12-29', source: 'explicit' })
expiry.saveExpiry({ workspace: ws, dir, id: 'wildX1', at: dayEnd(2026, 12, 28), hint: '2026-12-28', source: 'explicit' })
const wlit = expiry.readExpiry({ workspace: ws, dir, id: 'wild%1' })
const wfake = expiry.readExpiry({ workspace: ws, dir, id: 'wild_1' })
check('D8 带 % 的完整 id 读自己', wlit.expiry?.id === 'wild%1', JSON.stringify(wlit))
check('D8b 不存在的 wild_1 说没找到，不许读成 wildX1', wfake.missing === 'not-found' && wfake.expiry === null, JSON.stringify(wfake))

check('D6 清除到期', expiry.clearExpiry({ workspace: ws, dir, id: 'exp-b' }) === true && expiry.readExpiry({ workspace: ws, dir, id: 'exp-b' }).missing === 'not-found')
// D7：正文里日期被改掉之后，旁表那行必须跟着清，否则读侧还在念「已过期」
expiry.saveExpiry({ workspace: ws, dir, id: 'exp-c', at: dayEnd(2026, 11, 30), hint: '2026-11-30', source: 'explicit' })
const staleNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-c', content: '这条已经没有截止日期了', explicit: '', at: base })
check('D7a 正文没日期时清掉旧到期行', expiry.readExpiry({ workspace: ws, dir, id: 'exp-c' }).missing === 'not-found' && staleNote.includes('清掉'), staleNote)
const keepNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-none', content: '本来就没有到期行', explicit: '', at: base })
check('D7b 本来没有到期行时不多嘴', keepNote === '', JSON.stringify(keepNote))
const badHint = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-none', content: '随便写点什么', explicit: '不是日期', at: base })
check('D7c 显式提示认不出时照旧明说', badHint.includes('没认出日期'), badHint)

// [local-patch 2026-12-15 P298] 显式 expires_hint 认不出时旧到期行还在，
// 回执以前只说「没有记到期时间」，读起来像旧提醒也没了。
expiry.saveExpiry({ workspace: ws, dir, id: 'exp-old-keep', at: dayEnd(2026, 12, 31), hint: '2026-12-31', source: 'explicit' })
const p298aNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-old-keep', content: '没有日期的新正文', explicit: '不是日期', at: base })
const p298aGot = expiry.readExpiry({ workspace: ws, dir, id: 'exp-old-keep' })
check('P298a 坏 expires_hint 要说明旧到期提醒还在并标出日期',
  p298aNote.includes('没认出日期') && p298aNote.includes('旧到期提醒（2026-12-31）') &&
    p298aNote.includes('仍会生效') && p298aNote.includes('expires_hint:"none"'),
  p298aNote)
check('P298b 坏 expires_hint 不篡改旧到期行', p298aGot.expiry?.at === dayEnd(2026, 12, 31), JSON.stringify(p298aGot))
check('P298c 本来没有旧行时不许多嘴', !badHint.includes('旧到期提醒'), badHint)
const p298dNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: 'exp-old-keep', content: '没有日期的新正文', explicit: 'none', at: base })
check('P298d expires_hint:"none" 仍能清掉旧行（正对照）',
  p298dNote.includes('已清除') && expiry.readExpiry({ workspace: ws, dir, id: 'exp-old-keep' }).missing === 'not-found',
  p298dNote)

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

// [local-patch 2026-12-16 P392] 追加/按句改只从本次新写的文本推断：
// 旧日志里的历史日期不许因为追加了一段含「到期旁表」的文字就变成到期日；
// 新文本没有截止句时，旧到期（尤其显式 expires_hint）不许被顺手抹掉。
{
  const p392Kw = ['P392', 'expiry', '到期旁表', '追加日志', '历史日期', '截止']
  const p392Content = 'P392 历史主题：dsh-macro-memory 0.70.0 已发（2026-12-15）。'
  const p392w = await run('memory_remember', { content: p392Content, project: '过期探针-p392', keywords: p392Kw, importance: 2 })
  const p392row = db.p('SELECT id FROM fact WHERE content = ?').get(p392Content)
  check('P392d 历史主题写入时不带到期', Boolean(p392row?.id) && !String(p392w).includes('记下到期时间'), String(p392w).slice(0, 200))
  const p392append = await run('memory_update', { id: p392row?.id ?? '', append: '- P391（2026-12-16）预计算缓存不随到期旁表与时间失效：旧排序与过期尾注仍在。' })
  const p392exp = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p392row?.id ?? '' })
  check('P392e 追加含到期旁表的长日志不记成到期', !String(p392append).includes('记下到期时间') && p392exp.expiry === null, `${String(p392append).slice(0, 240)} | ${JSON.stringify(p392exp)}`)

  const p392ExContent = 'P392 显式到期条：原本没有截止句。'
  const p392Exw = await run('memory_remember', { content: p392ExContent, project: '过期探针-p392', keywords: p392Kw, importance: 2, expires_hint: '2026-12-31' })
  const p392Exrow = db.p('SELECT id FROM fact WHERE content = ?').get(p392ExContent)
  const p392ExBefore = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p392Exrow?.id ?? '' })
  const p392Exappend = await run('memory_update', { id: p392Exrow?.id ?? '', append: '- P392 追加日志（2026-12-16）：例行记录，没有新的截止安排。' })
  const p392ExAfter = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p392Exrow?.id ?? '' })
  check('P392f 追加无截止句日志不抹已有显式到期', String(p392Exw).includes('记下到期时间') && !/到期提醒|顺手清掉/.test(String(p392Exappend)) && p392ExBefore.expiry?.at === dayEnd(2026, 12, 31) && p392ExAfter.expiry?.at === dayEnd(2026, 12, 31), `${String(p392Exappend).slice(0, 200)} | ${JSON.stringify(p392ExAfter)}`)

  const p392Due = await run('memory_update', { id: p392row?.id ?? '', append: 'P392 截止 2026-12-31 前完成验收。' })
  const p392DueExp = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p392row?.id ?? '' })
  check('P392g 追加真正截止句仍记下到期', String(p392Due).includes('记下到期时间') && p392DueExp.expiry?.at === dayEnd(2026, 12, 31), `${String(p392Due).slice(0, 200)} | ${JSON.stringify(p392DueExp)}`)
}

// [local-patch 2026-12-16 P403] restore:N 要连「那一版当时的到期」一起退回：
// 旧版正文没有截止句、当时靠显式 expires_hint 记过到期；新版写进别的截止日再 restore，
// 旁表该回到旧版的到期，而不是按恢复后的正文重推或直接清掉。
{
  const p403Kw = ['P403', 'expiry', 'restore', '版本留底', '到期快照', '回退']
  const p403First = 'P403 版本留底到期快照：第一版正文没有截止句。'
  await run('memory_remember', { content: p403First, project: '过期探针-p403', keywords: p403Kw, importance: 2, expires_hint: '2026-12-31' })
  const p403Row = db.p('SELECT id FROM fact WHERE content = ?').get(p403First)
  const p403Before = expiry.readExpiry({ workspace: ws, dir, id: p403Row?.id ?? '' })
  await run('memory_update', { id: p403Row?.id ?? '', content: 'P403 版本留底到期快照：第二版正文写 2026-12-20 到期。' })
  const p403Mid = expiry.readExpiry({ workspace: ws, dir, id: p403Row?.id ?? '' })
  const p403Back = await run('memory_update', { id: p403Row?.id ?? '', restore: 1 })
  const p403BackRow = db.p('SELECT content FROM fact WHERE id = ?').get(p403Row?.id ?? '')
  const p403After = expiry.readExpiry({ workspace: ws, dir, id: p403Row?.id ?? '' })
  check('P403a restore 收回旧版正文', String(p403BackRow?.content ?? '') === p403First, `${String(p403Back).slice(0, 200)} | ${String(p403BackRow?.content ?? '').slice(0, 120)}`)
  check(
    'P403b restore 同时恢复旧版当时的到期提醒（不重推/不清掉）',
    p403Before.expiry?.at === dayEnd(2026, 12, 31) && p403Mid.expiry?.at === dayEnd(2026, 12, 20) &&
      p403After.expiry?.at === dayEnd(2026, 12, 31) && p403After.expiry?.source === 'explicit' && p403After.expiry?.hint === '2026-12-31',
    `before=${JSON.stringify(p403Before.expiry)} mid=${JSON.stringify(p403Mid.expiry)} after=${JSON.stringify(p403After.expiry)}`,
  )

  const p403NoDue = 'P403 无到期旧版：普通正文没有截止句。'
  await run('memory_remember', { content: p403NoDue, project: '过期探针-p403', keywords: p403Kw, importance: 2 })
  const p403NoRow = db.p('SELECT id FROM fact WHERE content = ?').get(p403NoDue)
  const p403NoStart = expiry.readExpiry({ workspace: ws, dir, id: p403NoRow?.id ?? '' })
  await run('memory_update', { id: p403NoRow?.id ?? '', content: 'P403 无到期旧版：新版正文写 2026-12-28 到期。' })
  const p403NoMid = expiry.readExpiry({ workspace: ws, dir, id: p403NoRow?.id ?? '' })
  await run('memory_update', { id: p403NoRow?.id ?? '', restore: 1 })
  const p403NoBackRow = db.p('SELECT content FROM fact WHERE id = ?').get(p403NoRow?.id ?? '')
  const p403NoAfter = expiry.readExpiry({ workspace: ws, dir, id: p403NoRow?.id ?? '' })
  check(
    'P403c 旧版本来没有到期，restore 清掉后来加上的提醒',
    p403NoStart.expiry === null && p403NoMid.expiry?.at === dayEnd(2026, 12, 28) &&
      String(p403NoBackRow?.content ?? '') === p403NoDue && p403NoAfter.expiry === null,
    `start=${JSON.stringify(p403NoStart.expiry)} mid=${JSON.stringify(p403NoMid.expiry)} after=${JSON.stringify(p403NoAfter.expiry)} | ${String(p403NoBackRow?.content ?? '').slice(0, 120)}`,
  )

  const p403Legacy = 'P403 旧留底无快照测试：第一版正文没有截止句。'
  await run('memory_remember', { content: p403Legacy, project: '过期探针-p403', keywords: p403Kw, importance: 2, expires_hint: '2026-12-31' })
  const p403LegacyRow = db.p('SELECT id FROM fact WHERE content = ?').get(p403Legacy)
  await run('memory_update', { id: p403LegacyRow?.id ?? '', content: 'P403 旧留底无快照测试：第二版正文写 2026-12-20 到期。' })
  db.p('DELETE FROM memory_revision_expiry WHERE memory_id = ?').run(p403LegacyRow?.id ?? '')
  const p403LegacyBack = await run('memory_update', { id: p403LegacyRow?.id ?? '', restore: 1 })
  const p403LegacyAfter = expiry.readExpiry({ workspace: ws, dir, id: p403LegacyRow?.id ?? '' })
  const p403LegacyRowAfter = db.p('SELECT content FROM fact WHERE id = ?').get(p403LegacyRow?.id ?? '')
  check(
    'P403d 旧留底没有到期快照时不误清现有提醒，并在回执说明',
    String(p403LegacyRowAfter?.content ?? '') === p403Legacy && p403LegacyAfter.expiry?.at === dayEnd(2026, 12, 20) &&
      String(p403LegacyBack).includes('没有到期快照') && String(p403LegacyBack).includes('保持不动'),
    `${String(p403LegacyBack).slice(-200)} | ${JSON.stringify(p403LegacyAfter.expiry)}`,
  )

  const p403Override = 'P403 同次显式提示优先：第一版正文没有截止句。'
  await run('memory_remember', { content: p403Override, project: '过期探针-p403', keywords: p403Kw, importance: 2, expires_hint: '2026-12-31' })
  const p403OverrideRow = db.p('SELECT id FROM fact WHERE content = ?').get(p403Override)
  await run('memory_update', { id: p403OverrideRow?.id ?? '', content: 'P403 同次显式提示优先：第二版正文写 2026-12-20 到期。' })
  const p403OverrideBack = await run('memory_update', { id: p403OverrideRow?.id ?? '', restore: 1, expires_hint: '2026-12-25' })
  const p403OverrideAfter = expiry.readExpiry({ workspace: ws, dir, id: p403OverrideRow?.id ?? '' })
  check(
    'P403e restore 同次带 expires_hint 时以显式到期为准',
    String(p403OverrideBack).includes('记下到期时间') && p403OverrideAfter.expiry?.at === dayEnd(2026, 12, 25) &&
      p403OverrideAfter.expiry?.source === 'explicit',
    `${String(p403OverrideBack).slice(-200)} | ${JSON.stringify(p403OverrideAfter.expiry)}`,
  )
}

// [local-patch 2026-12-19 P557] 到期快照写失败时，正文留底成功不等于到期也留底成功。
{
  const p557Kw = ['P557', 'expiry', 'snapshot', '留底', '回执']
  const p557First = 'P557 快照故障：第一版潮汐观测记录。'
  const p557Second = 'P557 快照故障：第二版潮汐观测记录。'
  const p557Third = 'P557 快照故障：第三版潮汐观测记录。'
  await run('memory_remember', { content: p557First, project: '过期探针-p557', keywords: p557Kw, importance: 2, expires_hint: '2026-12-28' })
  const p557Row = db.p('SELECT id FROM fact WHERE content = ?').get(p557First)
  const p557Id = p557Row?.id ?? ''
  await run('memory_update', { id: p557Id, content: p557Second, expires_hint: '2026-12-28' })
  db.db.exec(`CREATE TRIGGER p557_block_snapshot BEFORE INSERT ON memory_revision_expiry WHEN NEW.memory_id = '${p557Id}' BEGIN SELECT RAISE(ABORT, 'P557 snapshot blocked'); END`)
  const p557Broken = await run('memory_update', { id: p557Id, content: p557Third, expires_hint: '2027-01-15' })
  const p557MidRow = db.p('SELECT content FROM fact WHERE id = ?').get(p557Id)
  const p557MidExpiry = expiry.readExpiry({ workspace: ws, dir, id: p557Id })
  const p557Snaps = db.p('SELECT revision_id, expires_at FROM memory_revision_expiry WHERE memory_id = ? ORDER BY revision_id').all(p557Id)
  check(
    'P557a 正文留底成功但到期快照失败：更新照常落入库，回执必须明确警告旧到期无法随 restore 退回',
    p557MidRow?.content === p557Third && p557MidExpiry.expiry?.at === dayEnd(2027, 1, 15) &&
      String(p557Broken).includes('改之前那一版留底了') && String(p557Broken).includes('到期快照没留成') &&
      String(p557Broken).includes('restore 只退正文'),
    `${String(p557Broken).slice(0, 520)} | expiry=${JSON.stringify(p557MidExpiry.expiry)} | snaps=${JSON.stringify(p557Snaps)}`,
  )
  const p557Back = await run('memory_update', { id: p557Id, restore: 1 })
  const p557AfterRow = db.p('SELECT content FROM fact WHERE id = ?').get(p557Id)
  const p557AfterExpiry = expiry.readExpiry({ workspace: ws, dir, id: p557Id })
  db.db.exec('DROP TRIGGER IF EXISTS p557_block_snapshot')
  check(
    'P557b 缺到期快照的旧版仍能恢复正文，但如实说明到期提醒保持恢复前的值',
    p557AfterRow?.content === p557Second && p557AfterExpiry.expiry?.at === dayEnd(2027, 1, 15) &&
      String(p557Back).includes('没有到期快照') && String(p557Back).includes('保持不动'),
    `${String(p557Back).slice(-220)} | expiry=${JSON.stringify(p557AfterExpiry.expiry)}`,
  )
}

// [local-patch 2026-12-16 P406] memory_remember 的合并覆盖（overwrite:true）走 vendor 的
// saveRevisionRow，是 memory_revisions 的第三个写者，同样要留到期快照并供 restore 恢复。
{
  const p406Kw = ['P406', 'merge', 'overwrite', 'expiry', '到期快照', '留底']
  const p406Long = '部署之前一定先备份：把 DSH_HOME 整个目录复制到备份盘的「日期-任务名」子目录，确认字节数一致再动代码；备份没成功就不许上线，也不许只备份配置文件。'
  const p406Short = p406Long.replace('，也不许只备份配置文件。', '。')
  await run('memory_remember', { content: p406Long, project: '过期探针-p406', keywords: p406Kw, importance: 2, expires_hint: '2026-12-31' })
  const p406Row = db.p('SELECT id FROM fact WHERE content = ?').get(p406Long)
  const p406Before = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p406Row?.id ?? '' })
  const p406Merge = await run('memory_remember', { content: p406Short, project: '过期探针-p406', keywords: p406Kw, importance: 2, overwrite: true })
  const p406Rev = db.p('SELECT id, reason, content FROM memory_revisions WHERE memory_id = ? ORDER BY id DESC LIMIT 1').get(p406Row?.id ?? '')
  const p406Snap = p406Rev?.id ? db.p('SELECT expires_at, hint, source FROM memory_revision_expiry WHERE revision_id = ?').get(p406Rev.id) : null
  check(
    'P406a 合并覆盖留底要写到期快照（旧版 2026-12-31）',
    p406Before.expiry?.at === dayEnd(2026, 12, 31) && p406Rev?.content === p406Long && p406Snap?.expires_at === dayEnd(2026, 12, 31),
    `before=${JSON.stringify(p406Before.expiry)} rev=${JSON.stringify(p406Rev)} snap=${JSON.stringify(p406Snap)} merge=${String(p406Merge).slice(0, 120)}`,
  )
  const p406Back = await run('memory_update', { id: p406Row?.id ?? '', restore: 1 })
  const p406After = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p406Row?.id ?? '' })
  const p406Now = db.p('SELECT content FROM fact WHERE id = ?').get(p406Row?.id ?? '')
  check(
    'P406b 合并覆盖留下的旧版 restore:1 能恢复正文与到期',
    p406Now?.content === p406Long && p406After.expiry?.at === dayEnd(2026, 12, 31),
    `${String(p406Back).slice(-180)} | content=${String(p406Now?.content ?? '').slice(0, 60)} expiry=${JSON.stringify(p406After.expiry)}`,
  )
}

// [local-patch 2026-12-19 P558] 合并覆盖是另一条留底写者：正文快照成功、到期旁表失败时，
// 不能只说「旧正文留底了」而漏掉旧到期无法随 restore 退回。
{
  const p558Kw = ['P558', 'merge', 'expiry', 'snapshot', '到期快照', '留底', '回执']
  const p558Project = '过期探针-p558'
  const p558Long = '远航之前必须检查配置备份：把工作区里的航海日志与潮汐预算账复制到备份盘，逐项核对文件大小并写下恢复命令，确认无误后再运行安装脚本，最后复查观测站状态并保留回滚目录。'
  const p558Short = p558Long.replace('并保留回滚目录', '')
  await run('memory_remember', { content: p558Long, project: p558Project, keywords: p558Kw, importance: 2, expires_hint: '2026-12-28' })
  const p558Row = db.p('SELECT id FROM fact WHERE content = ?').get(p558Long)
  const p558Id = p558Row?.id ?? ''
  db.db.exec(`CREATE TRIGGER p558_block_snapshot BEFORE INSERT ON memory_revision_expiry WHEN NEW.memory_id = '${p558Id}' BEGIN SELECT RAISE(ABORT, 'P558 merge snapshot blocked'); END`)
  let p558Merge = ''
  let p558Failure = ''
  try {
    p558Merge = String(await run('memory_remember', { content: p558Short, project: p558Project, keywords: p558Kw, importance: 2, overwrite: true, expires_hint: '2027-01-15' }))
  } catch (err) {
    p558Failure = String(err?.message ?? err)
  } finally {
    try { db.db.exec('DROP TRIGGER IF EXISTS p558_block_snapshot') } catch {}
  }
  const p558Rev = db.p('SELECT id, reason, content FROM memory_revisions WHERE memory_id = ? ORDER BY id DESC LIMIT 1').get(p558Id)
  const p558Snap = p558Rev?.id ? db.p('SELECT expires_at, hint, source FROM memory_revision_expiry WHERE revision_id = ?').get(p558Rev.id) : null
  const p558Now = db.p('SELECT content FROM fact WHERE id = ?').get(p558Id)
  const p558Expiry = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p558Id })
  check(
    'P558a 合并覆盖正文与到期更新成功、但旧到期快照失败：回执必须如实警告，不能只说旧正文留底了',
    p558Failure === '' && p558Now?.content === p558Short && p558Expiry.expiry?.at === dayEnd(2027, 1, 15) && p558Rev?.reason === 'merge-overwrite' && p558Rev?.content === p558Long && p558Snap == null && p558Merge.includes('旧正文留底了') && p558Merge.includes('那一版的到期快照没留成') && p558Merge.includes('要退回旧到期，需另给 expires_hint'),
    `error=${p558Failure} rev=${JSON.stringify(p558Rev)} snap=${JSON.stringify(p558Snap)} expiry=${JSON.stringify(p558Expiry.expiry)} receipt=${String(p558Merge).slice(-420)}`,
  )
  const p558Back = await run('memory_update', { id: p558Id, restore: 1 })
  const p558After = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p558Id })
  const p558Restored = db.p('SELECT content FROM fact WHERE id = ?').get(p558Id)
  check(
    'P558b 缺旧到期快照的合并旧版仍能恢复正文，但到期保持恢复前的 2027-01-15，不冒充已退回旧提醒',
    p558Restored?.content === p558Long && p558After.expiry?.at === dayEnd(2027, 1, 15) && String(p558Back).includes('没有到期快照') && !String(p558Back).includes('已恢复这一版当时的到期提醒'),
    `${String(p558Back).slice(-320)} | content=${String(p558Restored?.content ?? '').slice(0, 70)} expiry=${JSON.stringify(p558After.expiry)}`,
  )
}

// [local-patch 2026-12-16 P408] memory_remember 合并拒换时，正文仍是旧版：
// 到期旁表必须保持旧值，不许拿没入库的新文推断日期；显式 expires_hint 仍照常生效。
{
  const p408Kw = ['P408', '合并', '拒换', '旧正文', '到期', 'expires_hint']
  const p408OldE =
    '部署之前一定先备份：把 DSH_HOME 整个目录复制到备份盘的日期任务名子目录，确认文件字节数完全一致以后再开始改代码，确认配置文件和数据库文件都复制完整，确认每一步操作都可以回退，确认回执里写清楚原目录与备份目录，确认没有遗漏任何隐藏文件，确认所有临时文件都清理干净，确认操作记录留在团队文档里，备份没有成功就不许上线，也不许只备份配置文件，更不许跳过校验直接发布到正式环境，这条规矩对测试环境和生产环境一样适用，任何人都不例外，每次发布前都要重新检查一遍。'
  const p408ShortE =
    p408OldE.replace('确认所有临时文件都清理干净，确认操作记录留在团队文档里，', '') + '明天要上线。'
  await run('memory_remember', {
    content: p408OldE,
    project: '过期探针-p408',
    keywords: p408Kw,
    importance: 2,
    expires_hint: '2026-12-31',
  })
  const p408RowE = db.p('SELECT id FROM fact WHERE content = ?').get(p408OldE)
  const p408BeforeE = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p408RowE?.id ?? '' })
  const p408MergeE = await run('memory_remember', {
    content: p408ShortE,
    project: '过期探针-p408',
    keywords: p408Kw,
    importance: 2,
  })
  const p408StoredE = db.p('SELECT content FROM fact WHERE id = ?').get(p408RowE?.id ?? '')
  const p408AfterE = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p408RowE?.id ?? '' })
  check(
    'P408e 合并拒换时旧正文与旧到期都保持不动（不许拿没入库的新文推断到期）',
    p408StoredE?.content === p408OldE && String(p408MergeE).includes('内容没换') &&
      p408BeforeE.expiry?.at === dayEnd(2026, 12, 31) && p408AfterE.expiry?.at === dayEnd(2026, 12, 31) &&
      p408AfterE.expiry?.source === 'explicit',
    `stored=${String(p408StoredE?.content ?? '').slice(0, 50)} before=${JSON.stringify(p408BeforeE.expiry)} after=${JSON.stringify(p408AfterE.expiry)} merge=${String(p408MergeE).slice(0, 100)}`,
  )
  await run('memory_remember', {
    content: p408ShortE,
    project: '过期探针-p408',
    keywords: p408Kw,
    importance: 2,
    expires_hint: '2026-12-25',
  })
  const p408ForcedE = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p408RowE?.id ?? '' })
  check(
    'P408f 合并拒换但同次显式给 expires_hint 时以显式到期为准',
    p408ForcedE.expiry?.at === dayEnd(2026, 12, 25) && p408ForcedE.expiry?.source === 'explicit',
    JSON.stringify(p408ForcedE.expiry),
  )
  await run('memory_remember', {
    content: p408ShortE,
    project: '过期探针-p408',
    keywords: p408Kw,
    importance: 2,
    overwrite: true,
  })
  const p408StoredE2 = db.p('SELECT content FROM fact WHERE id = ?').get(p408RowE?.id ?? '')
  const p408AfterE2 = expiry.readExpiry({ workspace: ws, dir: '.dsh-meow', id: p408RowE?.id ?? '' })
  const p408WantE = expiry.inferExpiry(p408ShortE)
  check(
    'P408g 真替换正文时到期跟着库里新正文推断（阳性对照）',
    p408StoredE2?.content === p408ShortE && p408WantE !== null && p408AfterE2.expiry?.at === p408WantE &&
      p408AfterE2.expiry?.source === 'inferred',
    `stored=${String(p408StoredE2?.content ?? '').slice(0, 50)} want=${JSON.stringify(p408WantE)} after=${JSON.stringify(p408AfterE2.expiry)}`,
  )
}

// [local-patch 2026-12-16 P424] 合并拒换时新正文没入库：supersedes 也不许动旧条，
// 更不许拿没入库的 args.content 写取代句；overwrite 真换成功时才照常取代。
{
  const p424Target = 'P424 待取代旧条：珊瑚灯塔的交接记录保存在三楼柜子。'
  const p424Target2 = 'P424 阳性对照旧条：潮汐钟的维护手册放在二楼抽屉。'
  await run('memory_remember', { content: p424Target, project: 'P424-取代', keywords: ['P424', '待取代', '珊瑚'], importance: 2 })
  await run('memory_remember', { content: p424Target2, project: 'P424-阳性', keywords: ['P424', '阳性对照', '潮汐'], importance: 2 })
  const p424T1 = db.p('SELECT id FROM fact WHERE content = ?').get(p424Target)?.id ?? ''
  const p424T2 = db.p('SELECT id FROM fact WHERE content = ?').get(p424Target2)?.id ?? ''
  const p424Long = 'P424 合并专用基线：发布之前一定先备份：把整个目录复制到备份盘的日期任务名子目录，确认字节数一致再动代码，确认配置文件都在，确认回滚步骤写清楚，确认临时文件都清理，确认日志留在团队文档，备份没有成功就不许上线，也不许只备份配置文件，也不许跳过校验直接发布，这条规矩对测试和生产一样适用。'
  const p424Short = p424Long.replace('，确认临时文件都清理，确认日志留在团队文档', '') + ' 明天要上线。'
  await run('memory_remember', { content: p424Long, project: 'P424-合并', keywords: ['P424', '合并拒换', '备份'], importance: 2 })
  const p424Base = db.p('SELECT id FROM fact WHERE content = ?').get(p424Long)?.id ?? ''
  const p424Write = String(await run('memory_remember', { content: p424Short, project: 'P424-合并', keywords: ['P424', '合并拒换', '上线'], importance: 2, supersedes: [p424T1] }))
  const p424BaseNow = db.p('SELECT content FROM fact WHERE id = ?').get(p424Base)
  const p424T1Now = db.p('SELECT status, content FROM fact WHERE id = ?').get(p424T1)
  check(
    'P424a 合并拒换：库里正文仍是旧版（红测前提）',
    p424T1 !== '' && p424BaseNow?.content === p424Long && p424Write.includes('内容没换'),
    `base=${String(p424BaseNow?.content ?? '').slice(0, 30)} write=${p424Write.slice(0, 140)}`,
  )
  check(
    'P424b 合并拒换时 supersedes 的旧条必须保持 active（新正文没入库，谈不上取代）',
    p424T1Now?.status === 'active',
    `status=${String(p424T1Now?.status)}`,
  )
  check(
    'P424c 合并拒换时旧条正文不许被追加「已被取代」',
    !String(p424T1Now?.content ?? '').includes('已被取代'),
    String(p424T1Now?.content ?? '').slice(-120),
  )
  check(
    'P424d 回执要说清取代没做，而不是声称已标 stale',
    p424Write.includes('取代') && (p424Write.includes('没做') || p424Write.includes('没有动')) && !p424Write.includes('已标 stale'),
    p424Write.slice(-260),
  )
  const p424Write2 = String(await run('memory_remember', { content: p424Short, project: 'P424-合并', keywords: ['P424', '合并拒换', '上线'], importance: 2, overwrite: true, supersedes: [p424T2] }))
  const p424BaseNow2 = db.p('SELECT content FROM fact WHERE id = ?').get(p424Base)
  const p424T2Now = db.p('SELECT status, content FROM fact WHERE id = ?').get(p424T2)
  check(
    'P424e 阳性对照：overwrite 真换正文后，旧条才标 stale 并指向这条新正文',
    p424BaseNow2?.content === p424Short && p424T2Now?.status === 'stale' && String(p424T2Now?.content ?? '').includes('已被取代'),
    `base=${String(p424BaseNow2?.content ?? '').slice(0, 40)} target=${String(p424T2Now?.status)} / ${String(p424T2Now?.content ?? '').slice(-120)}`,
  )
}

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

// ── G. 自动注入也要带过期提醒（P10） ─────────────────────────────────────────
{
  const edb = Meow.getDb(workspace, '.dsh-meow')
  const old = edb.insert({ level: 'fact', content: '部署截止 2026-12-01 之前完成上线，过期后这条不该被当成现状。', project: '全局' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: old.id, at: new Date(2026, 11, 1, 23, 59, 59).getTime(), source: 'explicit' })
  const inj = Meow.buildHitInjection(edb, workspace, 'sess-expiry-inject', '部署截止上线要怎么安排', { injectBodyMax: 240, injectFloor: 0, injectMarginRatio: 0 }, '.dsh-meow')
  const body = String(inj?.text ?? '')
  check(
    'G1 注入命中过期条目时，末尾补一行「已过截止日期」并点出 id 前 8 位',
    inj !== null && body.includes('已过截止日期') && body.includes(String(old.id).slice(0, 8)),
    body.slice(-160),
  )
  const fresh = edb.insert({ level: 'fact', content: '打包发布流程要先跑构建再上传产物。', project: '全局' })
  const inj2 = Meow.buildHitInjection(edb, workspace, 'sess-expiry-inject', '打包发布流程构建上传', { injectBodyMax: 240, injectFloor: 0, injectMarginRatio: 0 }, '.dsh-meow')
  const body2 = String(inj2?.text ?? '')
  check(
    'G2 没有过期条目时不加那句（不能每轮都喊一句空提醒）',
    inj2 !== null && !body2.includes('已过截止日期') && body2.includes(String(fresh.id).slice(0, 8)),
    body2.slice(-120),
  )
  const p379A = `0mp379aa-${'1'.repeat(32)}`
  const p379B = `0mp379aa-${'2'.repeat(32)}`
  const p379Past = new Date(2026, 10, 1, 23, 59, 59).getTime()
  edb.insert({ id: p379A, level: 'fact', content: 'P379 过期注入提示同前缀测试甲：电池更换记录。', project: '全局', keywords: ['p379expiry', '电池更换'], importance: 2, status: 'active' })
  edb.insert({ id: p379B, level: 'fact', content: 'P379 过期注入提示同前缀测试乙：电池更换记录。', project: '全局', keywords: ['p379expiry', '电池更换'], importance: 2, status: 'active' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: p379A, at: p379Past, source: 'explicit' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: p379B, at: p379Past, source: 'explicit' })
  const inj3 = Meow.buildHitInjection(edb, workspace, 'sess-expiry-inject-379', 'P379 过期注入提示 同前缀测试 电池更换记录', { injectBodyMax: 600, injectFloor: 0, injectMarginRatio: 0 }, '.dsh-meow')
  const body3 = String(inj3?.text ?? '')
  const expTail = body3.slice(Math.max(0, body3.lastIndexOf('⏳')))
  check(
    'G3 自动注入的过期提醒列出唯短前缀，不把同前缀条目写成同一个 8 位 id',
    expTail.includes('0mp379aa-1') && expTail.includes('0mp379aa-2'),
    expTail.slice(0, 200),
  )
}


// ── H. as_of 回溯：到期账按「当时」算（P83） ───────────────────────
{
  const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
  const engine = await createMacroEngine({ dataDir: join(home, 'p83-data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await engine.trust(workspace)
  const exec83 = { cwd: workspace, agentId: 'p83', sessionId: 'sess-p83' }
  const made = await engine.call('memory_remember', { content: 'P83 历史条目：发布窗口在凌晨两点', level: 'fact', project: 'p83', keywords: ['发布窗口'], importance: 2 }, exec83)
  const id83 = String(made?.id ?? String(made?.text ?? '').match(/id=([0-9a-z-]+)/i)?.[1] ?? '')
  const edb83 = Meow.getDb(workspace, '.dsh-meow')
  const born83 = new Date(2023, 4, 1, 12, 0, 0).getTime()
  edb83.p('UPDATE fact SET created_at = ?, updated_at = ? WHERE id = ?').run(born83, born83, id83)
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: id83, at: new Date(2024, 0, 1, 23, 59, 59, 999).getTime(), source: 'explicit' })
  const ask83 = async (asOf) => String((await engine.call('memory_search', { query: '发布窗口', k: 3, ...(asOf === '' ? {} : { as_of: asOf }) }, exec83))?.text ?? '')
  const past83 = await ask83('2023-06-01')
  const future83 = await ask83('2025-06-01')
  const now83 = await ask83('')
  check('H1 回溯到过期之前：那条当时还活着，不许说「已过期」', /发布窗口/.test(past83) && !/已过期/.test(past83), past83.split('\n').slice(-1)[0]?.slice(0, 140))
  check('H1b 回溯时那句提醒要说明是按回溯时刻算的', /按回溯时刻算/.test(past83) === false, past83.split('\n').slice(-1)[0]?.slice(0, 140))
  check('H2 回溯到过期之后：当时确实过期了，要标明（阳性对照）', /已过期/.test(future83), future83.split('\n').slice(-1)[0]?.slice(0, 140))
  check('H2b 回溯到过期之后，提醒里点明按回溯时刻算', /按回溯时刻算/.test(future83), future83.split('\n').slice(-1)[0]?.slice(0, 140))
  check('H3 不传 as_of 照旧按现在算：这条现在已过期，回执要说（阳性对照）', /已过期/.test(now83) && !/按回溯时刻算/.test(now83), now83.split('\n').slice(-1)[0]?.slice(0, 140))
  const read83 = async (asOf) => String((await engine.call('memory_read', { id: id83, ...(asOf === '' ? {} : { as_of: asOf }) }, exec83))?.text ?? '')
  const readPast83 = await read83('2023-06-01')
  const readNow83 = await read83('')
  check('H5 读旧版本时，到期提醒也按那一刻算：2023 年它还活着，不许说「已过期」', /发布窗口/.test(readPast83) && !/已过期/.test(readPast83), readPast83.split('\n').slice(-2).join(' | ').slice(0, 160))
  check('H6 不回溯照旧按现在算（阳性对照）', /已过期/.test(readNow83), readNow83.split('\n').slice(-2).join(' | ').slice(0, 160))
  check('H4 expiryClockOf 认日期取当天结束、认不出的返回 null', expiry.expiryClockOf('2023-06-01') === new Date(2023, 5, 1, 23, 59, 59, 999).getTime() && expiry.expiryClockOf('2023-02-30') === null && expiry.expiryClockOf('') === null)
  engine.close?.()
}

// ── P384. 检索结果的过期尾注也要用唯短前缀，别截 12 位 ─────────────────────
{
  const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
  const engine384 = await createMacroEngine({ dataDir: join(home, 'p384-data'), homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await engine384.trust(workspace)
  const exec384 = { cwd: workspace, agentId: 'p384', sessionId: 'sess-p384' }
  const edb384 = Meow.getDb(workspace, '.dsh-meow')
  const p384A = `0mp384aa-111${'1'.repeat(29)}`
  const p384B = `0mp384aa-111${'2'.repeat(29)}`
  const p384Past = new Date(2026, 10, 1, 23, 59, 59).getTime()
  edb384.insert({ id: p384A, level: 'fact', content: 'P384 检索过期尾注同前缀测试甲：潮汐测量记录。', project: 'p384', keywords: ['p384expiry', '潮汐测量'], importance: 2, status: 'active' })
  edb384.insert({ id: p384B, level: 'fact', content: 'P384 检索过期尾注同前缀测试乙：潮汐测量记录。', project: 'p384', keywords: ['p384expiry', '潮汐测量'], importance: 2, status: 'active' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: p384A, at: p384Past, source: 'explicit' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: p384B, at: p384Past, source: 'explicit' })
  const res384 = await engine384.call('memory_search', { query: 'p384expiry 潮汐测量记录', project: 'p384', k: 10, expand: false, dedupe: false }, exec384)
  const text384 = String(res384?.text ?? '')
  const tail384 = text384.slice(Math.max(0, text384.lastIndexOf('⏳')))
  check(
    'P384a 过期尾注列唯短前缀，不把同 12 位前缀的两条印成同一个 id',
    tail384.includes('0mp384aa-1111') && tail384.includes('0mp384aa-1112') && !tail384.includes('0mp384aa-111（'),
    tail384.slice(0, 240),
  )
  const p384C = `0mp384cc-${'3'.repeat(32)}`
  edb384.insert({ id: p384C, level: 'fact', content: 'P384 单条过期尾注测试：潮汐测量记录。', project: 'p384', keywords: ['p384expiry', '潮汐测量'], importance: 2, status: 'active' })
  expiry.saveExpiry({ workspace, dir: '.dsh-meow', id: p384C, at: p384Past, source: 'explicit' })
  const res384b = await engine384.call('memory_search', { query: 'p384expiry 潮汐测量记录 单条', project: 'p384', k: 10, expand: false, dedupe: false }, exec384)
  const text384b = String(res384b?.text ?? '')
  const tail384b = text384b.slice(Math.max(0, text384b.lastIndexOf('⏳')))
  check(
    'P384b 单条过期项用最短唯一前缀（8 位），不是固定截 12 位',
    tail384b.includes('0mp384cc（') && !tail384b.includes('0mp384cc-333'),
    tail384b.slice(0, 240),
  )
  engine384.close?.()
}

// ── P501：到期旁表写不进 / 清不掉时，回执要说真话 ───────────────────────────
{
  const ws501 = mkdtempSync(join(tmpdir(), 'macro-expiry-p501-'))
  const db501 = Meow.getDb(ws501, '.dsh-meow')
  db501.db.exec("DROP TABLE IF EXISTS memory_expiry; CREATE VIEW memory_expiry AS SELECT 'x' AS memory_id")
  const saved501 = expiry.expiryAfterWrite({
    workspace: ws501, dir: '.dsh-meow', id: 'p501a', content: 'P501 截止 2026-12-31', explicit: '2026-12-31',
  })
  check(
    'P501a 到期表写不进去时不报「记下到期时间」，要明说没记上',
    /没记上|没写进去/.test(saved501) && !/记下到期时间/.test(saved501),
    saved501,
  )
  const cleared501 = expiry.expiryAfterWrite({
    workspace: ws501, dir: '.dsh-meow', id: 'p501a', content: 'P501 没有截止', explicit: 'none',
  })
  check(
    'P501b 到期表清不掉时不报「已清除」，要明说没清掉',
    /没清掉|没写进去/.test(cleared501) && !/已清除/.test(cleared501),
    cleared501,
  )
  try { rmSync(ws501, { recursive: true, force: true }) } catch {}
}

{
  const tzChild = [
    `import * as expiry from ${JSON.stringify(pathToFileURL(at('lib', 'macro', 'expiry.js')).href)}`,
    'const end = (y, m, d) => new Date(y, m, d, 23, 59, 59, 999).getTime()',
    'const pad = (n, w = 2) => String(n).padStart(w, \'0\')',
    'const fmt = (t) => { const d = new Date(t); return d.getFullYear() + \'-\' + pad(d.getMonth() + 1) + \'-\' + pad(d.getDate()) + \' \' + pad(d.getHours()) + \':\' + pad(d.getMinutes()) + \':\' + pad(d.getSeconds()) + \'.\' + pad(d.getMilliseconds(), 3) }',
    'const fall = new Date(2026, 10, 1, 12, 0, 0).getTime()',
    'const spring = new Date(2026, 2, 8, 12, 0, 0).getTime()',
    'const rows = []',
    'const add = (when, group, hint, want, inferred = false) => {',
    '  const actual = inferred ? expiry.inferExpiry(hint, when === \'fall\' ? fall : spring) : expiry.parseExpiryHint(hint, when === \'fall\' ? fall : spring)',
    '  rows.push({ when, group, hint, want: fmt(want), actual: fmt(actual), ok: actual === want })',
    '}',
    'add(\'fall\', \'day\', \'明天\', end(2026, 10, 2))',
    'add(\'fall\', \'day\', \'tomorrow\', end(2026, 10, 2))',
    'add(\'fall\', \'day\', \'in 1 day\', end(2026, 10, 2))',
    'add(\'fall\', \'moreDays\', \'后天\', end(2026, 10, 3))',
    'add(\'fall\', \'moreDays\', \'大后天\', end(2026, 10, 4))',
    'add(\'fall\', \'moreDays\', \'2天后\', end(2026, 10, 3))',
    'add(\'fall\', \'moreDays\', \'in 2 days\', end(2026, 10, 3))',
    'add(\'fall\', \'weeks\', \'1周后\', end(2026, 10, 8))',
    'add(\'fall\', \'weeks\', \'7天后\', end(2026, 10, 8))',
    'add(\'fall\', \'weeks\', \'in 1 week\', end(2026, 10, 8))',
    'add(\'fall\', \'monday\', \'下周一\', end(2026, 10, 2))',
    'add(\'fall\', \'monday\', \'next monday\', end(2026, 10, 2))',
    'add(\'fall\', \'sunday\', \'下周日\', end(2026, 10, 8))',
    'add(\'fall\', \'sunday\', \'next sunday\', end(2026, 10, 8))',
    'add(\'fall\', \'infer\', \'明天要上线。\', end(2026, 10, 2), true)',
    'add(\'fall\', \'infer\', \'下周一要交报告。\', end(2026, 10, 2), true)',
    'add(\'spring\', \'control\', \'明天\', end(2026, 2, 9))',
    'add(\'spring\', \'control\', \'1周后\', end(2026, 2, 15))',
    'add(\'spring\', \'control\', \'下周一\', end(2026, 2, 9))',
    'add(\'spring\', \'control\', \'下周日\', end(2026, 2, 15))',
    'process.stdout.write(JSON.stringify(rows))',
  ].join('\n')
  const tzRun = spawnSync(process.execPath, ['--input-type=module', '-e', tzChild], {
    env: { ...process.env, TZ: 'America/New_York' }, encoding: 'utf8',
  })
  let tzRows = []
  let tzBroken = tzRun.status !== 0
  try { tzRows = JSON.parse(tzRun.stdout) } catch { tzBroken = true }
  const tzCheck = (label, when, group, count) => {
    const rows = tzRows.filter((row) => row.when === when && row.group === group)
    const ok = !tzBroken && rows.length === count && rows.every((row) => row.ok)
    const detail = tzBroken ? `child status ${tzRun.status}: ${tzRun.stderr || tzRun.stdout}` : rows.map((row) => `${row.hint} => ${row.actual}（应为 ${row.want}）`).join('；')
    check(label, ok, detail)
  }
  tzCheck('P651a 回拨日：美国纽约 2026-11-01 的明天/tomorrow 仍落到 11-02 日末', 'fall', 'day', 3)
  tzCheck('P651b 回拨日：后天/大后天/N 天后按日历推进，不提前一天', 'fall', 'moreDays', 4)
  tzCheck('P651c 回拨日：一周后的整天，不落到六号晚上', 'fall', 'weeks', 3)
  tzCheck('P651d 回拨日：下周一仍是下一周的周一，不被减成当天', 'fall', 'monday', 2)
  tzCheck('P651e 回拨日：下周日仍是下一周的周日，不退回周六', 'fall', 'sunday', 2)
  tzCheck('P651f 回拨日：正文里的明天要上线、下周一要交报告也得到正确日历日', 'fall', 'infer', 2)
  tzCheck('P651g 春跳正向对照：纽约 2026-03-08 的明天与下周日期保持正确', 'spring', 'control', 4)
}

// ── P652：清除到期是幂等操作，本来就没有提醒不算「没清掉」 ────────────────────
{
  const p652AbsentId = 'p652-clear-absent'
  const p652Absent = expiry.expiryAfterWrite({ workspace: ws, dir, id: p652AbsentId, content: 'P652 普通正文，从没有到期提醒。', explicit: 'none', at: base })
  const p652AbsentGot = expiry.readExpiry({ workspace: ws, dir, id: p652AbsentId })
  check(
    'P652a 本来没有到期提醒时传 none 是成功的空操作，不警告旧提醒仍生效',
    p652Absent === '' && p652AbsentGot.missing === 'not-found',
    `reply=${JSON.stringify(p652Absent)} | got=${JSON.stringify(p652AbsentGot)}`,
  )

  const p652TwiceId = 'p652-clear-twice'
  expiry.saveExpiry({ workspace: ws, dir, id: p652TwiceId, at: dayEnd(2026, 12, 31), hint: '2026-12-31', source: 'explicit' })
  const p652First = expiry.expiryAfterWrite({ workspace: ws, dir, id: p652TwiceId, content: 'P652 真的有一条旧提醒要清。', explicit: 'none', at: base })
  const p652FirstGot = expiry.readExpiry({ workspace: ws, dir, id: p652TwiceId })
  check(
    'P652b 真有旧提醒时仍清除并如实回执',
    p652First.includes('已清除') && p652FirstGot.missing === 'not-found',
    `${p652First} | ${JSON.stringify(p652FirstGot)}`,
  )
  const p652Second = expiry.expiryAfterWrite({ workspace: ws, dir, id: p652TwiceId, content: 'P652 同一条再清一次。', explicit: 'none', at: base })
  check(
    'P652c 已清掉的提醒再传 none 不报失败',
    p652Second === '',
    `reply=${JSON.stringify(p652Second)}`,
  )

  const p652Row = db.p('SELECT id, content, status, project, updated_at FROM fact WHERE id = ?').get(row3?.id ?? '')
  const p652Update = String(await run('memory_update', { id: row3?.id ?? '', expires_hint: 'none' }))
  const p652RowAfter = db.p('SELECT id, content, status, project, updated_at FROM fact WHERE id = ?').get(row3?.id ?? '')
  const p652UpdateGot = expiry.readExpiry({ workspace: ws, dir, id: row3?.id ?? '' })
  check(
    'P652d memory_update 对无提醒的记忆传 none：不警告，正文及其他字段保持原样',
    Boolean(p652Row?.id) && p652UpdateGot.missing === 'not-found' && !/⚠️|没清掉|仍会生效|没写进去|旧提醒仍然生效/.test(p652Update) &&
      JSON.stringify(p652Row) === JSON.stringify(p652RowAfter),
    `reply=${p652Update.slice(-420)} | got=${JSON.stringify(p652UpdateGot)} | before=${JSON.stringify(p652Row)} after=${JSON.stringify(p652RowAfter)}`,
  )

  const p652New = 'P652 新建记忆明确不带到期提醒。'
  const p652Remember = String(await run('memory_remember', {
    content: p652New, project: '过期探针-p652', keywords: ['P652', 'expiry', 'clear', 'none', '到期', '回执', '幂等', '提醒'], importance: 2, expires_hint: 'none',
  }))
  const p652NewRow = db.p('SELECT id FROM fact WHERE content = ?').get(p652New)
  const p652NewGot = expiry.readExpiry({ workspace: ws, dir, id: p652NewRow?.id ?? '' })
  check(
    'P652e memory_remember 新建时传 none 正常落库，不虚报清除失败',
    Boolean(p652NewRow?.id) && p652NewGot.missing === 'not-found' && !/⚠️|没清掉|仍会生效|没写进去|旧提醒仍然生效/.test(p652Remember),
    `reply=${p652Remember.slice(-420)} | got=${JSON.stringify(p652NewGot)}`,
  )
}

// ── P678：年底/年末必须走到年度分支，不能被月底的可选前缀提前吃掉 ──────────
{
  const p678Base = new Date(2026, 2, 15, 12, 0, 0).getTime()
  const p678YearEnd = dayEnd(2026, 12, 31)
  const p678NextYearEnd = dayEnd(2027, 12, 31)
  const p678SameYear = ['年底', '年末', '今年底', '本年底', '年底前', '今年年底']
  const p678SameGot = p678SameYear.map((hint) => expiry.parseExpiryHint(hint, p678Base))
  check(
    'P678a 三月写年底、年末、今年底、本年底等，都是当年 12 月 31 日',
    p678SameGot.every((at) => at === p678YearEnd),
    p678SameYear.map((hint, i) => `${hint}=${fmt(p678SameGot[i] ?? 0)}`).join(' / '),
  )
  const p678NextYear = ['下年底', '下个年底']
  const p678NextGot = p678NextYear.map((hint) => expiry.parseExpiryHint(hint, p678Base))
  check(
    'P678b 下年底、下个年底是下一年的 12 月 31 日',
    p678NextGot.every((at) => at === p678NextYearEnd),
    p678NextYear.map((hint, i) => `${hint}=${fmt(p678NextGot[i] ?? 0)}`).join(' / '),
  )
  const p678InferA = expiry.inferExpiry('今年底前完成验收', p678Base)
  const p678InferB = expiry.inferExpiry('年底要交付这个项目', p678Base)
  check(
    'P678c 正文里带真截止动作的今年底/年底，推断也落在当年年底',
    p678InferA === p678YearEnd && p678InferB === p678YearEnd,
    `完成验收=${fmt(p678InferA ?? 0)} / 交付=${fmt(p678InferB ?? 0)}`,
  )
  const p678MonthHints = ['月底', '月末', '本月底', '本月末', '这个月底', '这个月末']
  const p678MonthGot = p678MonthHints.map((hint) => expiry.parseExpiryHint(hint, p678Base))
  const p678NextMonthA = expiry.parseExpiryHint('下个月底', p678Base)
  const p678NextMonthB = expiry.parseExpiryHint('下月底', p678Base)
  check(
    'P678d 正对照：月底/月末及本月/下月说法仍各落对应月份最后一天',
    p678MonthGot.every((at) => at === dayEnd(2026, 3, 31)) &&
      p678NextMonthA === dayEnd(2026, 4, 30) && p678NextMonthB === dayEnd(2026, 4, 30),
    `${p678MonthHints.map((hint, i) => `${hint}=${fmt(p678MonthGot[i] ?? 0)}`).join(' / ')} / 下个月底=${fmt(p678NextMonthA ?? 0)} / 下月底=${fmt(p678NextMonthB ?? 0)}`,
  )
  const p678Plain = expiry.parseExpiryHint('到底要不要买', p678Base)
  const p678English = expiry.parseExpiryHint('end of year', p678Base)
  check(
    'P678e 普通的「到底」不算月底；英文 end of year 正对照仍是年底',
    p678Plain === null && p678English === p678YearEnd,
    `到底要不要买=${String(p678Plain)} / end of year=${fmt(p678English ?? 0)}`,
  )
  const p678Id = 'p678-year-end-sidecar'
  const p678Note = expiry.expiryAfterWrite({
    workspace: ws, dir, id: p678Id, content: 'P678 年底交付的正文', explicit: '年底', at: p678Base,
  })
  const p678Saved = expiry.readExpiry({ workspace: ws, dir, id: p678Id })
  check(
    'P678f 写入旁表与回执都记当年 12 月 31 日，不提前到三月底',
    p678Saved.expiry?.at === p678YearEnd && p678Note.includes('2026-12-31') && !p678Note.includes('2026-03-31'),
    `reply=${p678Note} | at=${fmt(p678Saved.expiry?.at ?? 0)}`,
  )
}

// ── P681：正文里的英文相对到期承诺，以及解析器已认的相对日期，都要能过推断闸门 ──
{
  const p681Base = new Date(2026, 11, 20, 12, 0, 0).getTime()
  const p681NextMonday = dayEnd(2026, 12, 21)
  const p681NextTuesday = dayEnd(2026, 12, 22)
  const p681NextWednesday = dayEnd(2026, 12, 23)
  const p681InThreeDays = p681NextWednesday
  const p681NextFriday = dayEnd(2026, 12, 25)
  const p681EnglishA = expiry.inferExpiry('Submit the report next Monday.', p681Base)
  const p681EnglishB = expiry.inferExpiry('We need to review the pull request next Tuesday.', p681Base)
  check(
    'P681a 英文正文里的提交、审查承诺带 next 星期，能推断到对应截止日',
    p681EnglishA === p681NextMonday && p681EnglishB === p681NextTuesday,
    `next Monday=${fmt(p681EnglishA ?? 0)} / next Tuesday=${fmt(p681EnglishB ?? 0)}`,
  )
  const p681EnglishC = expiry.inferExpiry('I need to submit the report in 3 days.', p681Base)
  const p681EnglishD = expiry.inferExpiry('Send the client the invoice tomorrow.', p681Base)
  const p681EnglishE = expiry.inferExpiry('The team is preparing the demo next Friday.', p681Base)
  const p681Today = expiry.inferExpiry('Finish the report today.', p681Base)
  const p681Tonight = expiry.inferExpiry('Deploy the release tonight.', p681Base)
  check(
    'P681b 英文 in N days 及句尾 tomorrow/today/tonight、next 星期的动作句都照常推断',
    p681EnglishC === p681InThreeDays && p681EnglishD === p681NextMonday && p681EnglishE === p681NextFriday &&
      p681Today === dayEnd(2026, 12, 20) && p681Tonight === dayEnd(2026, 12, 20),
    `in 3 days=${fmt(p681EnglishC ?? 0)} / tomorrow=${fmt(p681EnglishD ?? 0)} / next Friday=${fmt(p681EnglishE ?? 0)} / today=${fmt(p681Today ?? 0)} / tonight=${fmt(p681Tonight ?? 0)}`,
  )
  const p681Parsed = [
    expiry.parseExpiryHint('next Monday', p681Base),
    expiry.parseExpiryHint('in 3 days', p681Base),
    expiry.parseExpiryHint('下星期三', p681Base),
    expiry.parseExpiryHint('下礼拜五', p681Base),
  ]
  check(
    'P681c 正对照：单独的 next 星期、in N days、下星期三、下礼拜五解析器本来就会算',
    p681Parsed[0] === p681NextMonday && p681Parsed[1] === p681InThreeDays &&
      p681Parsed[2] === p681NextWednesday && p681Parsed[3] === p681NextFriday,
    p681Parsed.map((at) => fmt(at ?? 0)).join(' / '),
  )
  const p681ChineseA = expiry.inferExpiry('下星期三要交报告。', p681Base)
  const p681ChineseB = expiry.inferExpiry('下礼拜五完成验收。', p681Base)
  const p681ChineseC = expiry.inferExpiry('下周一要交报告。', p681Base)
  check(
    'P681d 中文带星期/礼拜的相对日期加动作同样过闸，原来下周一的说法不变',
    p681ChineseA === p681NextWednesday && p681ChineseB === p681NextFriday && p681ChineseC === p681NextMonday,
    `下星期三=${fmt(p681ChineseA ?? 0)} / 下礼拜五=${fmt(p681ChineseB ?? 0)} / 下周一=${fmt(p681ChineseC ?? 0)}`,
  )
  const p681Quiet = [
    'Today was a wonderful day.',
    'Tomorrow will be sunny.',
    'The report was delivered today.',
    'I submitted the report today.',
  ]
  const p681QuietGot = p681Quiet.map((text) => expiry.inferExpiry(text, p681Base))
  check(
    'P681e 否定对照：普通天气、已完成交付的历史陈述不记为到期',
    p681QuietGot.every((at) => at === null),
    p681QuietGot.map((at) => String(at)).join(' / '),
  )
  const p681Id = 'p681-english-inferred'
  const p681Note = expiry.expiryAfterWrite({
    workspace: ws, dir, id: p681Id, content: 'Submit the quarterly report next Monday.', explicit: '', at: p681Base,
  })
  const p681Saved = expiry.readExpiry({ workspace: ws, dir, id: p681Id })
  check(
    'P681f 写后旁表与回执都记下英文承诺的 12 月 21 日，来源仍是正文推断',
    p681Saved.expiry?.at === p681NextMonday && p681Saved.expiry?.source === 'inferred' &&
      p681Note.includes('2026-12-21') && p681Note.includes('从正文认出'),
    `reply=${p681Note} | expiry=${JSON.stringify(p681Saved.expiry)}`,
  )
  const p681Real = 'Submit the P681 quarterly report next Monday.'
  const p681Reply = String(await run('memory_remember', {
    content: p681Real, project: '过期探针-p681',
    keywords: ['P681', 'expiry', 'english', 'deadline', 'submit', 'next monday', '到期推断', '回执'],
    importance: 2,
  }))
  const p681Row = db.p('SELECT id FROM fact WHERE content = ?').get(p681Real)
  const p681Got = expiry.readExpiry({ workspace: ws, dir, id: p681Row?.id ?? '' })
  check(
    'P681g 真实 memory_remember 不传 expires_hint，也把英文相对承诺记入到期旁表',
    Boolean(p681Row?.id) && p681Got.expiry?.source === 'inferred' && p681Got.expiry?.at > Date.now() - 1000 &&
      new Date(p681Got.expiry.at).getDay() === 1 && p681Reply.includes('记下到期时间'),
    `reply=${p681Reply.slice(-320)} | expiry=${JSON.stringify(p681Got.expiry)}`,
  )

  // P682：英语事件名词和过去复盘不是未来承诺；放宽英文覆盖不能把已完成的事重新记成到期。
  const p682Events = [
    'The meeting today was useful.',
    'The release today went smoothly.',
    'The review today went well.',
    'The check today passed.',
    'The interview today was encouraging.',
    'The presentation today was clear.',
    'The final review today was positive.',
    'Release notes today are outdated.',
    'Review comments today are helpful.',
    'We had a planning meeting today.',
    'Please find the review today.',
    'Did you review the report today?',
    'Have we finished the review today?',
  ]
  const p682EventsGot = p682Events.map((text) => expiry.inferExpiry(text, p681Base))
  check(
    'P682a 英语开会、发布、评审等事件复盘和过去问句，不因出现 today 或动词同形名词而推断到期',
    p682EventsGot.every((at) => at === null),
    p682Events.map((text, i) => `${text} => ${fmt(p682EventsGot[i] ?? 0)}`).join(' | '),
  )
  const p682Commitments = [
    ['We will submit the proposal tomorrow.', p681NextMonday],
    ['We should send the invoice next Tuesday.', p681NextTuesday],
    ['The team is deploying the update tomorrow.', p681NextMonday],
    ['Please review the pull request next Wednesday.', p681NextWednesday],
    ['We plan to launch the new build next Friday.', p681NextFriday],
    ['We have to deliver the demo in 3 days.', p681InThreeDays],
    ['I want to finish the report tonight.', dayEnd(2026, 12, 20)],
  ]
  const p682CommitmentsGot = p682Commitments.map(([text]) => expiry.inferExpiry(text, p681Base))
  check(
    'P682b 明确的意愿、义务、情态动词、进行时与带宾语的 Please 请求仍能推断相对到期日',
    p682CommitmentsGot.every((at, i) => at === p682Commitments[i][1]),
    p682Commitments.map(([text], i) => `${text} => ${fmt(p682CommitmentsGot[i] ?? 0)}`).join(' | '),
  )
  const p682Id = 'p682-event-review-quiet'
  const p682Review = 'The final review of the release today went smoothly; the meeting was useful.'
  const p682Note = expiry.expiryAfterWrite({
    workspace: ws, dir, id: p682Id, content: p682Review, explicit: '', at: p681Base,
  })
  const p682Saved = expiry.readExpiry({ workspace: ws, dir, id: p682Id })
  check(
    'P682c 写后旁表不为纯事件复盘登记正文推断的到期时间',
    p682Saved.expiry === null && p682Note === '',
    `reply=${p682Note} | expiry=${JSON.stringify(p682Saved.expiry)}`,
  )
  const p682Reply = String(await run('memory_remember', {
    content: p682Review, project: '过期探针-p682',
    keywords: ['P682', 'expiry', 'english', 'event', 'review', 'meeting', '到期推断', '误判'],
    importance: 2,
  }))
  const p682Row = db.p('SELECT id FROM fact WHERE content = ?').get(p682Review)
  const p682Got = expiry.readExpiry({ workspace: ws, dir, id: p682Row?.id ?? '' })
  check(
    'P682d 真实 memory_remember 保存事件复盘时，不创建到期旁表也不回执记下到期时间',
    Boolean(p682Row?.id) && p682Got.expiry === null && !p682Reply.includes('记下到期时间'),
    `reply=${p682Reply.slice(-240)} | expiry=${JSON.stringify(p682Got.expiry)}`,
  )
}

// ── P683：中文完成陈述不是未来承诺；常见词里的「交 / 约 / 发」不是任务动作 ──
{
  const p683Base = new Date(2026, 11, 20, 12, 0, 0).getTime()
  const p683Today = dayEnd(2026, 12, 20)
  const p683Tomorrow = dayEnd(2026, 12, 21)
  const p683Past = [
    '今天完成了报告。',
    '今天做完了复盘。',
    '今天发现了一个边界问题。',
    '今天发现一个边界问题。',
    '今天已经把报告发出去了。',
    '今天刚交付了版本。',
    '今天交通很堵。',
    '今天大约三十度。',
  ]
  const p683PastGot = p683Past.map((text) => expiry.inferExpiry(text, p683Base))
  check(
    'P683a 中文完成陈述、发现与交通/约数不推断为到期',
    p683PastGot.every((at) => at === null),
    p683Past.map((text, i) => `${text} => ${String(p683PastGot[i])}`).join(' | '),
  )
  const p683Commitments = [
    ['今天要完成报告。', p683Today],
    ['明天必须提交方案。', p683Tomorrow],
    ['下周五完成验收。', dayEnd(2026, 12, 25)],
    ['今晚需要处理报警。', p683Today],
    ['今天下午要把计划写完。', p683Today],
    ['明天上午 10 点开会。', p683Tomorrow],
  ]
  const p683CommitmentsGot = p683Commitments.map(([text]) => expiry.inferExpiry(text, p683Base))
  check(
    'P683b 中文义务、情态和明确未来任务照常推断到期',
    p683CommitmentsGot.every((at, i) => at === p683Commitments[i][1]),
    p683Commitments.map(([text], i) => `${text} => ${fmt(p683CommitmentsGot[i] ?? 0)}`).join(' | '),
  )
  const p683Id = 'p683-completed-note'
  const p683PastText = '今天做完了 P683 的复盘，报告已经交付。'
  const p683Note = expiry.expiryAfterWrite({
    workspace: ws, dir, id: p683Id, content: p683PastText, explicit: '', at: p683Base,
  })
  const p683Saved = expiry.readExpiry({ workspace: ws, dir, id: p683Id })
  check(
    'P683c 写后旁表不为中文完成记录登记到期时间',
    p683Saved.expiry === null && p683Note === '',
    `reply=${p683Note} | expiry=${JSON.stringify(p683Saved.expiry)}`,
  )
  const p683Reply = String(await run('memory_remember', {
    content: p683PastText, project: '过期探针-p683',
    keywords: ['P683', 'expiry', '完成', '复盘', '到期推断', '误判'],
    importance: 2,
  }))
  const p683Row = db.p('SELECT id FROM fact WHERE content = ?').get(p683PastText)
  const p683Got = expiry.readExpiry({ workspace: ws, dir, id: p683Row?.id ?? '' })
  check(
    'P683d 真实 memory_remember 保存完成复盘时不记到期、不虚报到账',
    Boolean(p683Row?.id) && p683Got.expiry === null && !p683Reply.includes('记下到期时间'),
    `reply=${p683Reply.slice(-240)} | expiry=${JSON.stringify(p683Got.expiry)}`,
  )
  const p683FutureText = '今天要完成 P683 验收报告。'
  const p683FutureReply = String(await run('memory_remember', {
    content: p683FutureText, project: '过期探针-p683',
    keywords: ['P683', 'expiry', '验收', '待办', '到期推断', '正对照'],
    importance: 2,
  }))
  const p683FutureRow = db.p('SELECT id FROM fact WHERE content = ?').get(p683FutureText)
  const p683FutureGot = expiry.readExpiry({ workspace: ws, dir, id: p683FutureRow?.id ?? '' })
  check(
    'P683e 真实的「今天要完成」仍写入正文推断的到期提醒',
    Boolean(p683FutureRow?.id) && p683FutureGot.expiry?.source === 'inferred' &&
      p683FutureGot.expiry?.at >= Date.now() && p683FutureReply.includes('记下到期时间'),
    `reply=${p683FutureReply.slice(-240)} | expiry=${JSON.stringify(p683FutureGot.expiry)}`,
  )
}

// ── P688：定语里的完成状态（已经写好的报告）不是主任务的完成陈述 ──
{
  const p688Base = new Date(2026, 11, 20, 12, 0, 0).getTime()
  const p688Today = dayEnd(2026, 12, 20)
  const p688Tomorrow = dayEnd(2026, 12, 21)
  const p688Commitments = [
    ['今天要提交已经写好的报告。', p688Today],
    ['今天要完成已经准备好的方案。', p688Today],
    ['今晚要验收已经交付的模块。', p688Today],
    ['明天要检查已经上线的服务。', p688Tomorrow],
    ['明天必须提交刚刚准备好的材料。', p688Tomorrow],
    ['明天要发布已经完成的版本。', p688Tomorrow],
    ['后天要提交刚写好的说明。', dayEnd(2026, 12, 22)],
    ['今天要完成对已经写完的报告的复核。', p688Today],
    ['下周五要检查早已写好的脚本。', dayEnd(2026, 12, 25)],
  ]
  const p688Got = p688Commitments.map(([text]) => expiry.inferExpiry(text, p688Base))
  check(
    'P688a 待办里的已写/已准备/已交付等定语不遮住中心谓语，明确的相对到期日仍被推断',
    p688Got.every((at, i) => at === p688Commitments[i][1]),
    p688Commitments.map(([text], i) => `${text} => ${fmt(p688Got[i] ?? 0)}`).join(' | '),
  )
  const p688Completed = [
    '今天已经写完报告。',
    '今天的报告已经写完了。',
    '今天已经把写好的报告交上去了。',
    '今天刚交付了版本。',
    '今天做完了复盘。',
    '今天已经完成了报告。',
    '昨天已经写好的报告今天提交了。',
  ]
  const p688CompletedGot = p688Completed.map((text) => expiry.inferExpiry(text, p688Base))
  check(
    'P688b 正反对照：主句真的完成，或前有已完成定语但主句为「提交了」的历史记录，仍不记到期',
    p688CompletedGot.every((at) => at === null),
    p688Completed.map((text, i) => `${text} => ${String(p688CompletedGot[i])}`).join(' | '),
  )
  const p688Plain = [
    ['今天要提交报告。', p688Today],
    ['明天必须检查服务。', p688Tomorrow],
    ['下周五完成验收。', dayEnd(2026, 12, 25)],
  ]
  const p688PlainGot = p688Plain.map(([text]) => expiry.inferExpiry(text, p688Base))
  check(
    'P688c 正对照：不带完成定语的普通待办照常推断',
    p688PlainGot.every((at, i) => at === p688Plain[i][1]),
    p688Plain.map(([text], i) => `${text} => ${fmt(p688PlainGot[i] ?? 0)}`).join(' | '),
  )
  const p688Id = 'p688-attributive-future'
  const p688Text = '今天要提交已经写好的报告。'
  const p688Note = expiry.expiryAfterWrite({
    workspace: ws, dir, id: p688Id, content: p688Text, explicit: '', at: p688Base,
  })
  const p688Saved = expiry.readExpiry({ workspace: ws, dir, id: p688Id })
  check(
    'P688d 写后旁表和回执记下待办的当天到期日，来源为正文推断',
    p688Saved.expiry?.at === p688Today && p688Saved.expiry?.source === 'inferred' &&
      p688Note.includes('2026-12-20') && p688Note.includes('从正文认出'),
    `reply=${p688Note} | expiry=${JSON.stringify(p688Saved.expiry)}`,
  )
  const p688Real = '今天要提交已经写好的 P688 验收报告。'
  const p688Reply = String(await run('memory_remember', {
    content: p688Real, project: '过期探针-p688',
    keywords: ['P688', 'expiry', '已经写好', '定语', '到期推断', '待办', '回执'],
    importance: 2,
  }))
  const p688Row = db.p('SELECT id FROM fact WHERE content = ?').get(p688Real)
  const p688RealGot = expiry.readExpiry({ workspace: ws, dir, id: p688Row?.id ?? '' })
  check(
    'P688e 真实 memory_remember 对待办「要提交已经写好的报告」写入正文推断的到期提醒',
    Boolean(p688Row?.id) && p688RealGot.expiry?.source === 'inferred' &&
      p688RealGot.expiry?.at >= Date.now() && p688Reply.includes('记下到期时间'),
    `reply=${p688Reply.slice(-240)} | expiry=${JSON.stringify(p688RealGot.expiry)}`,
  )
}

// ── P717 单一到期读取也不得顺手建表；批量读取原本已有同一契约 ───────────────
{
  const p717Has = () => Boolean(db.p("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'memory_expiry'").get()?.ok)
  db.db.exec('DROP TABLE IF EXISTS memory_expiry')
  const p717Missing = expiry.readExpiry({ workspace: ws, dir, id: 'exp-a' })
  check('P717a 老库缺到期表时读取报 not-found，读完仍没有 memory_expiry', p717Missing.missing === 'not-found' && p717Missing.expiry === null && !p717Has(), JSON.stringify({ missing: p717Missing.missing, table: p717Has() }))
  db.db.exec('DROP TABLE IF EXISTS memory_expiry')
  const p717Out = String(await run('memory_read', { id: row1?.id ?? '', neighbors: 0 }))
  check('P717b 真实 memory_read 仍读到正文，但不会给老库补建 memory_expiry', p717Out.includes(contentInfer) && !p717Out.includes('⏳') && !p717Has(), JSON.stringify({ body: p717Out.includes(contentInfer), table: p717Has() }))
  const p717At = Date.now() + 86400000
  const p717Saved = expiry.saveExpiry({ workspace: ws, dir, id: 'p717-write', at: p717At, hint: '只写时建表' })
  const p717AfterWrite = expiry.readExpiry({ workspace: ws, dir, id: 'p717-write' })
  check('P717c 正对照：显式保存到期仍会建表，随后读得回同一个时间与说明', p717Saved === true && p717Has() && p717AfterWrite.missing === '' && p717AfterWrite.expiry?.at === p717At && p717AfterWrite.expiry?.hint === '只写时建表', JSON.stringify({ saved: p717Saved, missing: p717AfterWrite.missing }))
}

// ── P722 不能表示的相对日期不是旁表写失败 ────────────────────────────────
{
  const p722Base = new Date(2026, 11, 20, 12, 0, 0).getTime()
  const p722Overflow = [
    '999999999999 天后', '999999999999 周后', '999999999999 个月后',
    'in 999999999999 days', 'in 999999999999 weeks', 'in 999999999999 months',
  ]
  const p722Parsed = p722Overflow.map((hint) => expiry.parseExpiryHint(hint, p722Base))
  check('P722a 相对日期超出可表示范围时返回没认出，不返回 NaN 或 Infinity', p722Parsed.every((value) => value === null), p722Parsed.map(String).join(' | '))
  const p722Normal = [
    ['3 天后', dayEnd(2026, 12, 23)],
    ['2 周后', dayEnd(2027, 1, 3)],
    ['1 个月后', dayEnd(2027, 1, 31)],
    ['in 3 days', dayEnd(2026, 12, 23)],
    ['in 2 weeks', dayEnd(2027, 1, 3)],
    ['in 1 months', dayEnd(2027, 1, 31)],
  ]
  const p722NormalGot = p722Normal.map(([hint]) => expiry.parseExpiryHint(hint, p722Base))
  check('P722b 正对照：可表示的日中英相对日期仍按原日历口径解析', p722NormalGot.every((value, i) => value === p722Normal[i][1]), p722NormalGot.map(fmt).join(' | '))
  const p722Id = 'p722-overflow-explicit'
  const p722OldAt = dayEnd(2026, 12, 25)
  const p722Seeded = expiry.saveExpiry({ workspace: ws, dir, id: p722Id, at: p722OldAt, hint: '2026-12-25', source: 'explicit' })
  const p722Note = expiry.expiryAfterWrite({ workspace: ws, dir, id: p722Id, content: '普通正文。', explicit: '999999999999 天后', at: p722Base })
  const p722Got = expiry.readExpiry({ workspace: ws, dir, id: p722Id })
  check('P722c 健康旁表保留旧提醒，越界新日期明确说没认出而不冒充到期表写不进去', p722Seeded && p722Note.includes('没认出日期') && p722Note.includes('旧到期提醒（2026-12-25）仍在') && !p722Note.includes('到期表写不进去') && p722Got.expiry?.at === p722OldAt, `note=${p722Note} | expiry=${JSON.stringify(p722Got.expiry)}`)
  const p722NextAt = dayEnd(2026, 12, 23)
  const p722NextNote = expiry.expiryAfterWrite({ workspace: ws, dir, id: p722Id, content: '普通正文。', explicit: '3 天后', at: p722Base })
  const p722NextGot = expiry.readExpiry({ workspace: ws, dir, id: p722Id })
  check('P722d 正对照：同一条之后给正常相对日期仍能更新到期表并如实回执', p722NextNote.includes('记下到期时间：2026-12-23') && p722NextGot.expiry?.at === p722NextAt, `note=${p722NextNote} | expiry=${JSON.stringify(p722NextGot.expiry)}`)
  const p722Real = 'P722 到期越界仍要保存正文。'
  const p722Reply = String(await run('memory_remember', {
    content: p722Real, project: '过期探针-p722', keywords: ['P722', 'expiry', '越界', '到期', '旁表', '回执'], importance: 2,
    expires_hint: '999999999999 天后',
  }))
  const p722Row = db.p('SELECT id FROM fact WHERE content = ?').get(p722Real)
  const p722RealGot = p722Row?.id ? expiry.readExpiry({ workspace: ws, dir, id: p722Row.id }) : null
  check('P722e 正对照：真实 memory_remember 仍保存正文，越界提示不写进到期旁表', Boolean(p722Row?.id) && p722Reply.includes('记忆已写入') && p722RealGot?.expiry === null, `reply=${p722Reply.slice(-320)} | expiry=${JSON.stringify(p722RealGot?.expiry)}`)
}

// ── P724 到期天数按本地日历日差算，昨天到期不许整天念成 0 天 ────────────────
{
  const p724End = dayEnd(2026, 12, 19)
  const p724Midnight = new Date(2026, 11, 20, 0, 0, 0, 1).getTime()
  const p724State = expiry.expiryStateOf(p724End, p724Midnight)
  const p724Note = expiry.expiryNote(p724End, p724Midnight)
  check(
    'P724a 昨晚日终到期，次日零点刚过已过期一天，不算今天，也不把零点后到日终的一天读成 0 天',
    p724State?.expired === true && p724State?.today === false && p724State?.days === 1,
    JSON.stringify(p724State),
  )
  check(
    'P724b 到期说明明确写已过期 1 天并保留日期与未删除语义，不出现已过期 0 天',
    p724Note.includes('2026-12-19') && p724Note.includes('已过期 1 天') && p724Note.includes('未删除') && !p724Note.includes('已过期 0 天'),
    p724Note,
  )
  const p724Noon = new Date(2026, 11, 19, 12, 0, 0, 0).getTime()
  const p724Morning = new Date(2026, 11, 20, 9, 0, 0, 0).getTime()
  const p724Explicit = expiry.expiryStateOf(p724Noon, p724Morning)
  const p724TwoDays = expiry.expiryNote(dayEnd(2026, 12, 18), p724Midnight)
  const p724Tomorrow = expiry.expiryStateOf(dayEnd(2026, 12, 21), p724Midnight)
  check(
    'P724c 带时刻的昨天中午到今天上午也跨过一个日历日；前天日终到次日零点刚过是 2 天，明天结束仍是 1 天',
    p724Explicit?.days === 1 && p724Explicit?.expired === true && p724TwoDays.includes('已过期 2 天') && p724Tomorrow?.days === 1 && p724Tomorrow?.expired === false,
    `explicit=${JSON.stringify(p724Explicit)} | two=${p724TwoDays} | tomorrow=${JSON.stringify(p724Tomorrow)}`,
  )
  const p724Now = Date.now()
  const p724Clock = new Date(p724Now)
  const p724RealAt = dayEnd(p724Clock.getFullYear(), p724Clock.getMonth() + 1, p724Clock.getDate() - 1)
  const p724Saved = expiry.saveExpiry({ workspace: ws, dir, id: row1?.id ?? '', at: p724RealAt, hint: '昨日日终', source: 'explicit' })
  const p724Out = String(await run('memory_read', { id: row1?.id ?? '', neighbors: 0 }))
  check(
    'P724d 真实 memory_read 对昨天日终到期的正文显示已过期 1 天，正文照常保留且提醒未删除',
    p724Saved && p724Out.includes('已过期 1 天') && !p724Out.includes('已过期 0 天') && p724Out.includes('未删除') && p724Out.includes(contentInfer),
    `expiry=${JSON.stringify(expiry.readExpiry({ workspace: ws, dir, id: row1?.id ?? '' }).expiry)} | tail=${p724Out.slice(-260)}`,
  )
}

console.log('---')
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`)
console.log(`临时 DSH_HOME：${home}`)
if (failures === 0) {
  for (const d of disposers) { try { d() } catch {} }
  try { rmSync(home, { recursive: true, force: true }) } catch {}
  try { rmSync(stubDir, { recursive: true, force: true }) } catch {}
}
process.exit(failures === 0 ? 0 : 1)
