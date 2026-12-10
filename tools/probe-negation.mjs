/**
 * 验收：否定识别与否定降权（PLAN-W5 §2 / F4）。
 *
 * 检的是「相反的那一面会不会冒充正面证据」：
 *   N1 回执里多一行 `含否定：…`（读者得知道这条记的是「不」那一面）
 *   N2 顺序真的翻了：「我爱吃辣」排在「我不吃辣」之前（阻尼插在排序之前，不是只打标）
 *   N3 降权不等于丢：两条都还在回执里，被降的那条照样有「命中词：」
 *   N4 纯规则面：`我不吃辣` 打标、`我爱吃辣` 不打标、`不错` 不误伤
 *   N5 西文：`I do not like spicy food` 打标（否定词与命中词隔着一个动词，
 *      所以判据不是「紧邻」而是「本小句内 24 字窗口」）
 *   N6 窗口不跨小句：`spicy, but I do not like it` 不打标（否定在另一个小句里）
 *   N7 开关 `negationBoost:false` → 顺序退回、标记消失、命中词照旧（子进程里跑，
 *      因为开关是注册期配置，同一个进程重注册会把工具面弄脏）
 *   N8 默认值在引擎侧：`CONFIG_DEFAULTS.negationBoost === true`
 *   N9 系数集中一处（源码里只有一处 `NEGATION_DAMPEN = 0.6`）——改数字只需要改一行
 *
 * 为什么这些判据能红：把阻尼那一段删掉只留字段 → N2 红；把系数改回 0.85 → N2 红
 * （实测同一对相反句原始分差 1.55×，0.85 乘完仍高于对面）；把 `_negated` 只在
 * 回执里现算、不参与排序 → N2 红而 N1 绿，正好区分「标了」与「降了」。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'

const MODE_OFF = process.env.PROBE_NEG_MODE === 'off'
const home = mkdtempSync(join(tmpdir(), 'macro-negation-home-'))
process.env.DSH_HOME = home

// meow 依赖 @deepseek-ai/dsh-llm 的两个纯函数；探针里不需要真模型
const stubDir = mkdtempSync(join(tmpdir(), 'macro-negation-stub-'))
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
    on: () => noop,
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
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-negation': ws }), 'utf8')
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-negation': { path: ws, title: 'probe-negation' } } } }),
  'utf8',
)

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const CFG = { meow: { promptLang: 'zh', homeDir: meowHome, negationBoost: !MODE_OFF }, nebula: {}, flushThrottleMs: 0 }
host.apply(makeCtx(), CFG)
await new Promise((r) => setTimeout(r, 2000))

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-negation' } } } }
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
const run = async (name, args) => {
  const def = tools.get(name)
  if (!def) throw new Error(`工具缺失：${name}`)
  return def.execute(args, exec)
}

// 一对**同长同行文结构、只差一个「不」**的相反记忆：这正是计划里点名的能红例子。
const LOVE = '我爱吃辣，火锅必点麻辣锅底。'
const HATE = '我不吃辣，火锅只点清汤锅底。'
await run('memory_remember', { content: LOVE, project: '否定探针', keywords: ['吃辣', '火锅', '麻辣', '口味', '锅底', '偏好'], importance: 2 })
await run('memory_remember', { content: HATE, project: '否定探针', keywords: ['吃辣', '火锅', '清汤', '锅底', '忌口', '偏好'], importance: 2 })

const found = text(await run('memory_search', { query: '吃辣', k: 10 }))
const lines = found.split('\n')
const lineNo = (needle) => lines.findIndex((l) => l.includes(needle))
const loveAt = lineNo('我爱吃辣')
const hateAt = lineNo('我不吃辣')
const negAt = lines.findIndex((l) => l.includes('含否定：'))
const matchedCount = lines.filter((l) => l.includes('命中词：')).length

if (MODE_OFF) {
  // ── N7 关掉开关：顺序退回、标记消失、命中词照旧 ──────────────
  check('N7 关掉 negationBoost 后没有「含否定：」行', negAt < 0, negAt >= 0 ? lines[negAt].trim() : '(没有)')
  check('N7b 关掉后顺序退回（被否定的那条在前）', loveAt >= 0 && hateAt >= 0 && hateAt < loveAt, `爱吃@${loveAt} / 不吃@${hateAt}`)
  check('N7c 关掉不影响命中词（F5 各行其道）', matchedCount === 2, `${matchedCount} 行`)
  console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAIL`}  ${checks} 条（off 档）`)
  process.exit(failures === 0 ? 0 : 1)
}

// ── N1 标记 ────────────────────────────────────────────────
check('N1 回执多一行「含否定：」', negAt >= 0, negAt >= 0 ? lines[negAt].trim() : '(没有)')
// ── N2 顺序真的翻了 ────────────────────────────────────────
check('N2 顺序翻了：爱吃在前、不吃在后', loveAt >= 0 && hateAt >= 0 && loveAt < hateAt, `爱吃@${loveAt} / 不吃@${hateAt}`)
// ── N3 降权不等于丢 ────────────────────────────────────────
check('N3 两条都还在回执里（降权不是过滤）', loveAt >= 0 && hateAt >= 0, `爱吃@${loveAt} / 不吃@${hateAt}`)
check('N3b 被降的那条照样有「命中词：」', matchedCount === 2, `${matchedCount} 行`)

// ── N4 纯规则面 ────────────────────────────────────────────
const f = Meow.negatedOf
check('N4 「我不吃辣」对问句「吃辣」打标', f('吃辣', { content: HATE }) === true)
check('N4b 「我爱吃辣」不打标', f('吃辣', { content: LOVE }) === false)
check('N4c 「这个方案不错」不误伤', f('不错', { content: '这个方案不错。' }) === false)
check('N4d 一个命中词都没有就不打标', f('完全无关的问句', { content: HATE }) === false)
// ── N5 西文窗口 ────────────────────────────────────────────
check('N5 英文 `do not like spicy` 打标', f('spicy', { content: 'I do not like spicy food.' }) === true)
check("N5b 英文 `don't like spicy` 打标", f('spicy', { content: "I don't like spicy food." }) === true)
// ── N6 窗口不跨小句 ────────────────────────────────────────
check('N6 否定在另一个小句里就不打标', f('spicy', { content: 'spicy, but I do not like it.' }) === false)

// ── N8 默认值在引擎侧 ──────────────────────────────────────
check('N8 CONFIG_DEFAULTS.negationBoost 默认 true', Meow.CONFIG_DEFAULTS.negationBoost === true, String(Meow.CONFIG_DEFAULTS.negationBoost))

// ── N10 系数集中一处 ───────────────────────────────────────
const engineSrc = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')
const dampenHits = engineSrc.match(/NEGATION_DAMPEN = /g) ?? []

check('N10 系数只在一处定义', dampenHits.length === 1, `${dampenHits.length} 处`)
check('N10b 系数是量出来的 0.6', /const NEGATION_DAMPEN = 0\.6;/.test(engineSrc))

// ── N9 开关「拧得动」：`resolveConfig` 必须把这两个键写进返回值 ──────────
// 事故现场（F4 第一次跑关档时发现）：`applyLiveConfig` 只给 `LIVE_CONFIG_KEYS` 里的键挂 live
// getter，其余键读的就是 `resolveConfig` 手写的那个字面量。漏写一个键 → `view?.()?.<key>` 恒
// undefined → 读侧 `!== false` 恒真 → **开关看着在、拧不动**。F5 的 `hitWords` 就是这么漏的。
// N7 那一档是行为证据（关掉真的退回），这两条是结构证据（防同一个洞再漏一次）。
const resolvedSrc = engineSrc.slice(
  engineSrc.indexOf('function resolveConfig('),
  engineSrc.indexOf('function workspaceOfAgent(')
)
check(
  'N9 resolveConfig 里两个开关键都显式带出来',
  /hitWords:\s*typeof c\.hitWords === "boolean"/.test(resolvedSrc) &&
    /negationBoost:\s*typeof c\.negationBoost === "boolean"/.test(resolvedSrc),
  `hitWords=${/hitWords:\s*typeof c\.hitWords === "boolean"/.test(resolvedSrc)} / negationBoost=${/negationBoost:\s*typeof c\.negationBoost === "boolean"/.test(resolvedSrc)}`
)
check('N9b CONFIG_DEFAULTS.hitWords 也在（F5 的开关同样有默认值）', Meow.CONFIG_DEFAULTS.hitWords === true, String(Meow.CONFIG_DEFAULTS.hitWords))

// ── N7' 关掉开关那一档交给子进程（注册期配置，不能在同一个进程里重注册） ──
// [0.59.3 · 第六病] 子进程也要带解析钩子：这棵树上没有 node_modules，`lib/index.js` 的
// `import '@deepseek-ai/schemastery'` 只有 `tools/_resolve.mjs` 能落回 vendor。
const child = spawnSync(process.execPath, ['--import', pathToFileURL(join(root, 'tools', '_resolve.mjs')).href, import.meta.filename], {
  cwd: root,
  env: { ...process.env, PROBE_NEG_MODE: 'off' },
  encoding: 'utf8',
})
const childOut = `${child.stdout ?? ''}${child.stderr ?? ''}`
check('N7d 子进程里关掉开关后整支通过', child.status === 0, (childOut.split('\n').filter((l) => /^FAIL/.test(l)).join(' | ') || 'ok'))
if (child.status !== 0) console.log(childOut.trim().split('\n').slice(-12).join('\n'))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAIL`}  ${checks} 条`)
process.exit(failures === 0 ? 0 : 1)
