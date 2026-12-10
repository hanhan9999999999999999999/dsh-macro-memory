/**
 * 验收：写入端四槽位（PLAN-W5 §2 / F1）。
 *
 * 检的是「槽位是真空出来的，还是编的/硬切的」：
 *   S1 一条四要素齐全的正文写进去，回执里多一行 `槽位：…`，四格各有值且互不相同
 *   S2 那一行就在库里（`memory_slots` 有这一条，字段与回执逐字一致）
 *   S3 `memory_read` 印的是**同一行**（写入与读取共用一个出口，不许两套格式）
 *   S4 切不出来的短句（「天是蓝的」）回执里一个字都不加，库里也没有那一行
 *   S5 存量不迁移：把那一行删掉，memory_read 立刻读不出槽位——**旧条天然没有这一行**
 *   S6 槽位存在宏层自己的表里：`memory_slots` 有那一列，vendor 的 `fact` 表里没有
 *   S7 同一条再写一次是**替换**（主键），不是堆两行互相矛盾的槽位
 *   S8 短 id 前缀读得回；前缀撞车（>1 条）时不猜（ambiguous）；不存在的 id 给空串
 *   S9 `neighbors=0` 也带槽位行（槽位是这条的属性，不靠邻居段搭车）
 *   S10 切分纯函数面：三例各按契约落槽，`A，A` 那种逐字重复的落 null（不许把同一句塞两格）
 *
 * 为什么这些判据能红：把 `saveSlots` 调用删掉 → S1/S2/S3/S9 全红；把「切不出就不写」改成硬切
 * → S4 红；给存量补一次迁移 → S5 红；把槽位塞进 vendor 表加列 → S6 红；
 * 用 INSERT OR REPLACE 之外的非主键写法 → S7 红；`readSlots` 撞车时取第一条 → S8 红。
 *
 * 真引擎端到端：临时 DSH_HOME + 临时工作区 + 真 meow 库，只通过 macro 的 8 个工具操作。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-slots-home-'))
process.env.DSH_HOME = home

// meow 依赖 @deepseek-ai/dsh-llm 的两个纯函数；探针里不需要真模型
const stubDir = mkdtempSync(join(tmpdir(), 'macro-slots-stub-'))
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
    on: (name, fn) => (listeners.set(name, fn), noop),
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
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-slots': ws }), 'utf8')
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-probe': { path: ws, title: 'probe-slots' } } } }),
  'utf8',
)

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const slots = await import(pathToFileURL(join(root, 'lib', 'macro', 'slots.js')).href)
const CFG = { meow: { promptLang: 'zh', homeDir: meowHome }, nebula: {}, flushThrottleMs: 0 }
host.apply(makeCtx(), CFG)
await new Promise((r) => setTimeout(r, 2000))

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-slots' } } } }
const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v))
const run = async (name, args) => {
  const def = tools.get(name)
  if (!def) throw new Error(`工具缺失：${name}`)
  return def.execute(args, exec)
}

const { DatabaseSync } = await import('node:sqlite')
const dbFile = join(ws, '.dsh-meow', 'memory.db')
const q = (sql, ...params) => {
  const db = new DatabaseSync(dbFile)
  const rows = db.prepare(sql).all(...params)
  db.close()
  return rows
}
const slotRows = () => q('SELECT * FROM memory_slots')
const SLOT_RE = /槽位：/
const lineOfSlots = (t) => String(t).split('\n').find((l) => SLOT_RE.test(l)) ?? ''

// 正文**不加任何前缀标签**：加了会被切分器当成主体的一部分（「槽位探针：小王」），
// 那是探针自己造的污染，不是切分器的错。找那一行靠 LIKE 正文特征。
const A = '小王 昨天 把 A 项目的构建脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
const factRows = () => q("SELECT id, content FROM fact WHERE content LIKE '%换成了 pnpm%' ORDER BY created_at ASC")

// ── S1 四要素齐全：回执多一行，四格不缺不重 ──────────────────────
const w1 = text(
  await run('memory_remember', {
    content: A,
    project: '槽位探针',
    keywords: ['槽位', '主体', '事件', '时间', '结论', '切分', '探针', '四格'],
    importance: 2,
  }),
)
const line1 = lineOfSlots(w1)
check('S1 回执多一行「槽位：」', line1 !== '', line1)
const cellsOf = (line) => {
  const out = {}
  for (const part of String(line).replace(/^槽位：/, '').split(' ｜ ')) {
    const m = part.match(/^(主体|事件|时间|结论) (.*)$/)
    if (m) out[m[1]] = m[2]
  }
  return out
}
const c1 = cellsOf(line1)
check(
  'S1b 四格各有值且互不相同',
  Object.keys(c1).length === 4 && new Set(Object.values(c1)).size === 4,
  JSON.stringify(c1),
)
check('S1c 主体/时间/结论按契约切出', c1['主体'] === '小王' && c1['时间'] === '昨天' && c1['结论'] === '锁文件总是冲突')

// ── S2 那一行真在库里，且与回执逐字一致 ────────────────────────
const rows1 = slotRows()
const idA = String(factRows()[0]?.id ?? '')
check('S2 memory_slots 落了这一条', rows1.length === 1 && rows1[0].memory_id === idA, `id=${idA.slice(0, 8)} rows=${rows1.length}`)
check('S2b 库里四个字段与回执一致', rows1[0]?.subject === c1['主体'] && rows1[0]?.event === c1['事件'] && rows1[0]?.time === c1['时间'] && rows1[0]?.conclusion === c1['结论'])

// ── S3 memory_read 印同一行 ──────────────────────────────────
const r1 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('S3 memory_read 印同一行槽位', lineOfSlots(r1) === line1, lineOfSlots(r1))

// ── S4 切不出来的短句：一个字都不加 ───────────────────────────
const w2 = text(
  await run('memory_remember', {
    content: '天是蓝的',
    project: '槽位探针',
    keywords: ['短句', '不硬切', '槽位', '探针', '四格', '切分', '启发式', '门槛'],
    importance: 1,
  }),
)
check('S4 短句回执没有槽位行', lineOfSlots(w2) === '', JSON.stringify(w2.slice(0, 40)))
check('S4b 短句在库里也没有那一行', slotRows().length === 1)

// ── S5 存量不迁移：删掉那一行就读不出 ────────────────────────
{
  const db = new DatabaseSync(dbFile)
  db.prepare('DELETE FROM memory_slots WHERE memory_id = ?').run(idA)
  db.close()
}
const r2 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('S5 删掉那一行后读不出槽位（存量不迁移）', lineOfSlots(r2) === '')
check('S5b 正文还在（槽位是解读，不是记忆本身）', r2.includes('锁文件总是冲突'))

// ── S6 存在宏层自己的表里，没给 vendor 加列 ────────────────────
const slotCols = q('PRAGMA table_info(memory_slots)').map((r) => r.name)
const factCols = q('PRAGMA table_info(fact)').map((r) => r.name)
check(
  'S6 表里有 memory_id/subject/event/time/conclusion',
  ['memory_id', 'level', 'subject', 'event', 'time', 'conclusion', 'saved_at'].every((c) => slotCols.includes(c)),
  slotCols.join(','),
)
check('S6b vendor 的 fact 表没有 slots 列', !factCols.includes('slots') && !factCols.includes('slots_json'))

// ── S7 同一条重写是替换 ──────────────────────────────────────
const idB = String(q('SELECT id FROM fact ORDER BY created_at ASC').map((r) => r.id).find((one) => one !== idA) ?? '')
check('S7 先写两次同一条', slots.saveSlots({ workspace: ws, id: idB, level: 'fact', slots: { subject: '天', event: '是蓝的' } }) === true)
slots.saveSlots({ workspace: ws, id: idB, level: 'fact', slots: { subject: '天', event: '是灰的' } })
const rowsB = slotRows().filter((r) => r.memory_id === idB)
check('S7b 只留一行且是新的', rowsB.length === 1 && rowsB[0].event === '是灰的', `rows=${rowsB.length} event=${rowsB[0]?.event}`)

// ── S8 短 id 前缀 / 撞车 / 不存在 ────────────────────────────
slots.saveSlots({ workspace: ws, id: 'mem-zz-1', level: 'fact', slots: { subject: '甲', event: '先说的' } })
slots.saveSlots({ workspace: ws, id: 'mem-zz-2', level: 'fact', slots: { subject: '乙', event: '后说的' } })
const p1 = slots.readSlots({ workspace: ws, id: 'mem-zz-1' })
const p2 = slots.readSlots({ workspace: ws, id: 'mem-zz' })
const p3 = slots.readSlots({ workspace: ws, id: 'nope-0000' })
const p4 = slots.readSlots({ workspace: ws, id: '' })
check('S8 短 id 前缀读得回', p1.missing === '' && p1.slots?.subject === '甲', JSON.stringify(p1))
check('S8b 前缀撞车不猜', p2.missing === 'ambiguous' && p2.slots === null, JSON.stringify(p2))
check('S8c 不存在给空串而不是报错', p3.missing === 'not-found' && p3.slots === null)
check('S8d 空 id 是 bad-arg', p4.missing === 'bad-arg')

// ── S9 neighbors=0 也带槽位行 ───────────────────────────────
slots.saveSlots({ workspace: ws, id: idA, level: 'fact', slots: slots.slotsOf(A) })
const r3 = text(await run('memory_read', { id: idA, neighbors: 0 }))
const r4 = text(await run('memory_read', { id: idA, budget: 400 }))
check('S9 neighbors=0 也印槽位', lineOfSlots(r3) !== '')
check('S9b 给了 budget 也留在正文里（砍邻居不砍它）', lineOfSlots(r4) !== '')

// ── S11–S12 改正文：槽位跟着改，切不出来就删（0.59.2 · P1）───────────────
const NEW1 = '2026 年 12 月 10 日 晚上，我们把快照目录加了 hash 后缀，所以两个中文工作区不再撞名'
text(await run('memory_update', { id: idA, content: NEW1 }))
const rowsNew = slotRows().filter((r) => r.memory_id === idA)
check(
  'S11 改正文后槽位按新正文重算',
  rowsNew.length === 1 && rowsNew[0].conclusion === '两个中文工作区不再撞名',
  JSON.stringify(rowsNew[0] ?? null),
)
const r11 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('S11b memory_read 印的是新槽位（不是旧的那组）', lineOfSlots(r11).includes('两个中文工作区不再撞名'), lineOfSlots(r11))
text(await run('memory_update', { id: idA, content: '天是蓝的', allowShrink: true }))
check('S12 改到切不出来 → 槽位行被删掉（不许留旧解读）', slotRows().filter((r) => r.memory_id === idA).length === 0, JSON.stringify(slotRows().filter((r) => r.memory_id === idA)))
const r12 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('S12b 读出来也不再带槽位', lineOfSlots(r12) === '', lineOfSlots(r12))

// ── S10 切分纯函数面 ────────────────────────────────────────
const sA = slots.slotsOf(A)
const sB = slots.slotsOf('天是蓝的')
const sC = slots.slotsOf('2026 年 11 月 28 日 下午，我们把 DSH 迁到了 D 盘，所以 C 盘只剩旧残留')
const sD = slots.slotsOf('npm 换成 pnpm，因为 npm 换成 pnpm')
check('S10 四要素例切出四格', sA !== null && Object.keys(sA).length === 4, JSON.stringify(sA))
check('S10b 短句落 null（整条进 body）', sB === null)
check('S10c 绝对日期 + 所以 那例按契约切', sC?.time === '2026 年 11 月 28 日 下午' && sC?.conclusion === 'C 盘只剩旧残留', JSON.stringify(sC))
check('S10d 两格逐字相同则整条不切', sD === null, JSON.stringify(sD))
check('S10e 行长格式与 SLOT_KEYS 顺序一致', /^槽位：主体 .+ ｜ 事件 .+ ｜ 时间 .+ ｜ 结论 .+$/.test(line1))

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}  ${checks - failures}/${checks}`)
try {
  rmSync(home, { recursive: true, force: true })
  rmSync(stubDir, { recursive: true, force: true })
} catch {
  /* Windows 上 sqlite 句柄可能没放开，临时目录留给系统清 */
}
process.exit(failures === 0 ? 0 : 1)
