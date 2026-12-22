/**
 * 验收：证据计数（PLAN-W5 §2 / F14）。
 *
 * 检的是「命中行尾那个 · 证据 N 是真的还是编的」：
 *   E1 孤立的记忆印 ` · 证据 0`——不是不印（「它还孤立着」本身是信息）
 *   E2 挂上一条连线后，两头都变成 1（度数不是单向的：边建一条，两边都看得到）
 *   E3 这个数就是星图自己说的那个数（同一个事实、两个入口，跟 memory_link(path) 对得上）
 *   E4 一次检索只问星图**一次**，不问每条一发（批量取数的判据）
 *   E5 关掉开关 evidenceCount:false：一行证据都不印，而且一次都不问星图
 *   E6 关掉前后除了 ` · 证据 N` 之外逐字节一致（开关只动「说不说」，不动排序、不动分数）
 *   E7 证据数不影响名次：同一批记忆，开关开/关的命中顺序完全一样
 *   E8 纯函数面：查不到 = 不印、查到 0 = 印 0（`degreeFor` 返回 null 与 0 必须分得开）
 *   E9 回执行形状：` · 证据 N` 落在「—— 关于：」之前（它是头行的一部分，不是新起一段）
 *
 * 为什么这些判据能红：把 fetchDegrees 写死返回空 Map → E1/E2/E3/E9 全红；
 * 逐条查（在 rows 上循环 tryCall）→ E4 红；开关写死 true → E5/E6 红；
 * degreeFor 把「查不到」当 0 → E8 红；拿度数去算分 → E7 红。
 *
 * 真引擎端到端：临时 DSH_HOME + 临时工作区 + 真 meow 库 + 真 nebula 引擎，
 * 只通过 macro 的 9 个工具操作。跑完删临时目录（Windows 上 sqlite 句柄可能没放开，忽略）。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-evidence-home-'))
process.env.DSH_HOME = home

// meow 依赖 @deepseek-ai/dsh-llm 的两个纯函数；探针里不需要真模型
const stubDir = mkdtempSync(join(tmpdir(), 'macro-evidence-stub-'))
const stubFile = join(stubDir, 'dsh-llm.mjs')
writeFileSync(
  stubFile,
  'export function createUserMessage(init){return {role:"user",...init}}\nexport function boundContextSummary(t){return String(t).slice(0,120)}\nexport default {createUserMessage, boundContextSummary}\n',
)
registerHooks({ resolve: (s, c, next) => (s === '@deepseek-ai/dsh-llm' ? { url: pathToFileURL(stubFile).href, shortCircuit: true } : next(s, c)) })

let failures = 0
let checks = 0
function check(name, ok, detail = '') {
  checks += 1
  if (!ok) failures += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

const noop = () => {}
const tools = new Map()
const listeners = new Map()
const services = {
  tools: { register: (d) => (tools.set(d.name, d), () => tools.delete(d.name)), get: (n) => tools.get(n), list: () => [...tools.keys()] },
  systemPrompt: { section: noop, context: noop, tools: noop, variable: noop },
}
const makeCtx = () => {
  const base = {
    get: (n) => services[n],
    effect(fn) {
      const d = typeof fn === 'function' ? fn() : undefined
      return typeof d === 'function' ? d : () => {}
    },
    on: (name, fn) => {
      // 设置热更新走的就是这个口（`loader/volatile-update`）：探针要真的触发一次，
      // 而不是假装改配置就生效——重建工具面那条路只有真事件才跑得到。
      listeners.set(name, fn)
      return noop
    },
    inject(deps, cb) {
      return typeof cb === 'function' ? cb(makeCtx()) : makeCtx()
    },
    plugin(mod, cfg) {
      const a = typeof mod === 'function' ? mod : mod?.apply
      if (typeof a === 'function') {
        try {
          return a(makeCtx(), cfg)
        } catch (e) {
          console.log('  (子插件抛错)', mod?.name, e.message)
        }
      }
    },
    tools: services.tools,
    systemPrompt: services.systemPrompt,
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    webServer: { registerRoutes: () => noop, route: () => noop },
    connection: { on: () => noop },
    settings: { get: () => undefined, set: noop, watch: () => noop },
    configEditor: { register: () => noop },
    reflect: { get: () => undefined },
    session: null,
  }
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : noop) })
}

const ws = join(home, 'ws')
mkdirSync(ws, { recursive: true })
mkdirSync(join(home, 'storages', 'meow-memory'), { recursive: true })

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
Meow.getDb(ws, '.dsh-meow')
const meowHome = join(home, 'storages', 'meow-memory')
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-evidence': ws }), 'utf8')
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-probe': { path: ws, title: 'probe-evidence' } } } }),
  'utf8',
)

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const ev = await import(pathToFileURL(join(root, 'lib', 'macro', 'evidence.js')).href)
const fusion = await import(pathToFileURL(join(root, 'lib', 'macro', 'fusion.js')).href)
// 这份配置对象是**活引用**：设置热更新就是「原地改它 + 发一个 loader/volatile-update」。
const CFG = { meow: { promptLang: 'zh', homeDir: meowHome }, nebula: {}, flushThrottleMs: 0 }
host.apply(makeCtx(), CFG)
await new Promise((r) => setTimeout(r, 2000))

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-evidence' } } } }
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
const run = async (name, args) => {
  const def = tools.get(name)
  if (!def) throw new Error(`工具缺失：${name}`)
  return def.execute(args, exec)
}

/** 等星图把库里的变化建进去（引擎 12s 一轮巡检，给到 40s）。 */
async function waitFor(pred, label, timeoutMs = 40000) {
  const t0 = Date.now()
  let last = ''
  while (Date.now() - t0 < timeoutMs) {
    last = text(await run('memory_admin', { action: 'stats' }))
    if (pred(last)) return last
    await new Promise((r) => setTimeout(r, 2000))
  }
  console.log(`  (等不到 ${label}：${String(last).split('\n')[0]})`)
  return last
}
const degreeLine = (t) => Number((String(t).match(/(\d+)\s*条连接/) || [])[1] ?? -1)

const KEY = '证据计数探针'
const lineOf = (t, id) => String(t).split('\n').find((l) => l.includes(id)) ?? ''
const evidenceOf = (t, id) => Number((lineOf(t, id).match(/· 证据 (\d+)/) || [])[1] ?? -1)
/** 命中行的短 id（`1. [fact 0mx0ftuc] …` 里最后那 8 位；同一个格式里前缀长度由 shorten 决定）。 */
const hitOrder = (t) => [...String(t).matchAll(/^\d+\.\s*\[[^\]]*?([0-9a-z]{8})\]/gm)].map((m) => m[1])
const stripEvidence = (t) => String(t).replace(/ · 证据 \d+/g, '')

const { DatabaseSync } = await import('node:sqlite')
const idsIn = () => {
  const db = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'))
  const rows = db.prepare('SELECT id, content FROM fact WHERE content LIKE ? ORDER BY created_at ASC').all(`%${KEY}%`)
  db.close()
  return rows
}

// ── E1 孤立的记忆：印 0，不印空 ────────────────────────────────
const wa = text(
  await run('memory_remember', {
    content: '证据计数探针：这条只写不连，先看它是不是孤立的。',
    project: '证据探针',
    keywords: ['证据', '计数', '孤立', '度数', '星图', '连接', '探针', '批量'],
    importance: 2,
    level: 'fact',
  }),
)
check('E0 第一条写下了', wa.includes('已写入'), wa.split('\n').slice(-1)[0].slice(0, 40))
await waitFor((t) => /(\d+)\s*条记忆/.test(t) && Number((t.match(/(\d+)\s*条记忆/) || [])[1]) >= 1, '1 条记忆')

let rows = idsIn()
const idA = String(rows[0]?.id ?? '')
check('E0b 拿到完整 id', idA.length >= 36, idA.slice(0, 12))

const s1 = text(await run('memory_search', { query: KEY, k: 5 }))
check('E1 孤立时印「证据 0」', evidenceOf(s1, idA.slice(0, 8)) === 0, lineOf(s1, idA.slice(0, 8)).slice(0, 90))
check('E1b 印的是数字本身，不是空话或占位符', / · 证据 0(?=\s|—)/.test(s1), (s1.match(/ · 证据 \d+(?=\s|—)/) || [''])[0])

// ── E4 一次检索只批量问一次星图 ───────────────────────────────
// 调用次数只能在纯函数面量：子插件的 ctx.tools.register 被 bridge 直接收走、不进宿主工具表，
// 从外面数不到（第一次尝试就栽在这）。这里给 fetchDegrees 一个记账用的假 flow。
{
  const calls = []
  const fakeFlow = {
    async tryCall(name, args) {
      calls.push({ name, args })
      return { entry: {}, text: `# 这批记忆的连接数（点名 ${args.ids.length} 条）\n- 0maaa111-bbbb · 连接 2\n- 0mccc222-dddd · 连接 0\n` }
    },
  }
  const map = await ev.fetchDegrees(fakeFlow, {}, ['0maaa111-bbbb', '0maaa111-bbbb', '0mccc222-dddd', '  '])
  check('E4 一次批量只问一次星图', calls.length === 1 && calls[0].name === 'nebula_stats', `问了 ${calls.length} 次`)
  check('E4b 问的是数组、重复的合成一条', Array.isArray(calls[0]?.args?.ids) && calls[0].args.ids.length === 2, JSON.stringify(calls[0]?.args?.ids ?? null))
  check('E4b2 回执解析成 Map<id,度>', map.get('0maaa111-bbbb') === 2 && map.get('0mccc222-dddd') === 0, JSON.stringify([...map]))
  const many = Array.from({ length: 60 }, (_, i) => `0mx${String(i).padStart(5, '0')}-aaaa`)
  await ev.fetchDegrees(fakeFlow, {}, many)
  check('E4b3 一次最多问 40 条（星图那边的上限）', calls[1]?.args?.ids?.length === 40, `问 ${calls[1]?.args?.ids?.length ?? 0} 条`)
  const broken = await ev.fetchDegrees({ async tryCall() { return { entry: undefined, text: '星图连接数未完成：x' } } }, {}, ['0maaa111-bbbb'])
  check('E4b4 星图没接上时返回空表（不是「0 条连接」）', broken.size === 0 && ev.degreeFor(broken, '0maaa111-bbbb') === null, '')
}

// ── E8 纯函数面：查不到 ≠ 0 ───────────────────────────────────
{
  const map = ev.degreesOf(
    '# 这批记忆的连接数（点名 2 条）\n- 0mabc123-def4 · 连接 3\n- 0mdef456-789a · 连接 0\n- 0mghi789-jklm · 图里没有这条\n',
  )
  check('E8 解析只认「连接 N」行', map.size === 2 && map.get('0mabc123-def4') === 3 && map.get('0mdef456-789a') === 0, JSON.stringify([...map]))
  check('E8b 查不到返回 null（不是 0）', ev.degreeFor(map, '0mnope') === null, '')
  check('E8c 查到 0 返回 0（不是 null）', ev.degreeFor(map, '0mdef456-789a') === 0, '')
  check('E8d 带工作区前缀也能对上', ev.degreeFor(map, 'ws-1:0mdef456-789a') === 0, '')
  check('E8e 空表一律 null（这次没算）', ev.degreeFor(new Map(), '0mdef456-789a') === null && ev.degreeFor(null, '0mdef456-789a') === null, '')
  const fused = fusion.fusedText
  const FULL = '0mdef456-789a'
  const row = { uid: FULL, localRank: 1, graphRank: 0, local: { id: FULL, level: 'fact', content: 'x', keywords: ['k'] } }
  check('E8f 没给 degrees 时一个字不加', !/· 证据/.test(fused({ rows: [row] })), '')
  check('E8g 给了 degrees 就印（0 也印）', / · 证据 0 /.test(fused({ rows: [row], degrees: map })), '')
  check('E9 证据落在「—— 关于：」之前', / · 证据 0 —— 关于：/.test(fused({ rows: [row], degrees: map })), fused({ rows: [row], degrees: map }))
  // 开关的接线面：默认值、schema 默认值、只认显式 false（脏值当开——静默关掉比多印一行更难查）
  check('E8h 默认开', ev.evidenceOn(undefined) === true && ev.evidenceOn({}) === true && ev.evidenceOn({ evidenceCount: true }) === true, '')
  check('E8i 只有显式 false 才关', ev.evidenceOn({ evidenceCount: false }) === false && ev.evidenceOn({ evidenceCount: 'off' }) === true, '')
  check('E8j 插件默认表里是开着的', host.MACRO_DEFAULTS.evidenceCount === true, String(host.MACRO_DEFAULTS.evidenceCount))
  check('E8k 配置解析出来的默认值是开的', host.resolveConfig({}).macro.evidenceCount === true, String(host.resolveConfig({}).macro.evidenceCount))
  check('E8l 配置里显式关掉也能解析出来', host.resolveConfig({ evidenceCount: false }).macro.evidenceCount === false, '')
}

// ── E2/E3 挂一条连线：两头都变 1，且与星图自己说的一致 ─────────
const wb = text(
  await run('memory_remember', {
    content: '证据计数探针：这条要跟第一条连起来，验证度数两头都看得见。',
    project: '证据探针',
    keywords: ['证据', '计数', '连线', '度数', '星图', '连接', '探针', '批量'],
    importance: 2,
    level: 'fact',
    links: [idA],
  }),
)
check('E2 第二条写下了并报了连线', wb.includes('已写入'), wb.split('\n').slice(-1)[0].slice(0, 40))
rows = idsIn()
const idB = String(rows.find((r) => r.id !== idA)?.id ?? '')
const statsLine = await waitFor((t) => degreeLine(t) >= 1, `1 条连接（A=${idA.slice(0, 8)} B=${idB.slice(0, 8)}）`)
check('E3 星图自己说有 1 条连接', degreeLine(statsLine) >= 1, String(statsLine).split('\n')[0])

const s2 = text(await run('memory_search', { query: KEY, k: 5 }))
check('E2b 连上之后 A 的证据变 1', evidenceOf(s2, idA.slice(0, 8)) === 1, lineOf(s2, idA.slice(0, 8)).slice(0, 90))
check('E2c 连上之后 B 的证据也是 1（边是双向的）', evidenceOf(s2, idB.slice(0, 8)) === 1, lineOf(s2, idB.slice(0, 8)).slice(0, 90))
const pathOut = text(await run('memory_link', { action: 'path', a: idA.slice(0, 8), b: idB.slice(0, 8) }))
check('E3b 证据数与 memory_link(path) 说的是同一件事', pathOut.includes('1 跳') || pathOut.includes('直接'), pathOut.split('\n')[0].slice(0, 70))

// ── E5/E6/E7 关掉开关：走生产的热更新路径（原地改配置 + 发 volatile 事件），不重开进程 ──
{
  // [cost-on-demand] 缺中文重排模型的安装提示同一目录只提醒一次；先预热掉这条
  // 与证据开关无关的尾注，E6 才真的只在比较「开关前后证据数差异」。
  await run('memory_search', { query: KEY, k: 5 })
  const onText = String(await run('memory_search', { query: KEY, k: 5 })).trim()
  CFG.evidenceCount = false
  listeners.get('loader/volatile-update')?.([{ path: ['evidenceCount'] }])
  // 150ms 防抖 + 重建工具面；给足 1s 再问
  await new Promise((r) => setTimeout(r, 1500))
  const offText = text(await run('memory_search', { query: KEY, k: 5 }))
  check('E5 关掉开关后一个字都不印', !/· 证据 \d+/.test(offText), offText.split('\n')[0].slice(0, 60))
  check('E5b 热更新真的重建了工具面（工具还在）', tools.has('memory_search'), '')
  check('E6 开关只动证据数，其余逐字节一致', stripEvidence(onText).trim() === offText.trim(), `\n开：${stripEvidence(onText).trim().slice(0, 80)}\n关：${offText.trim().slice(0, 80)}`)
  check('E7 证据数不影响名次', hitOrder(onText).join(' ') === hitOrder(offText).join(' '), `${hitOrder(onText).join(' ')} | ${hitOrder(offText).join(' ')}`)
  check('E7b 关掉之前那次确实印了（否则 E5 是假通过）', /· 证据 \d+/.test(onText), onText.split('\n').find((l) => l.includes('证据'))?.slice(0, 60) ?? '')
}

// ── 收尾 ────────────────────────────────────────────────────
console.log(`\n${failures === 0 ? 'ALL PASS' : 'FAILURES'}: ${checks - failures}/${checks}`)
try { Meow.closeAllDbs?.() } catch {}
try {
  rmSync(home, { recursive: true, force: true, maxRetries: 1, retryDelay: 10 })
  rmSync(stubDir, { recursive: true, force: true, maxRetries: 1, retryDelay: 10 })
} catch {}
process.exit(failures === 0 ? 0 : 1)
