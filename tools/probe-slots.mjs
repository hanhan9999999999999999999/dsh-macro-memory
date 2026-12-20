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
 * 真引擎端到端：临时 DSH_HOME + 临时工作区 + 真 meow 库，只通过 macro 的 9 个工具操作。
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

// ── S8e/S8f 前缀里的通配符不许当通配符（% 与 _ 是字面字符）─────────
slots.saveSlots({ workspace: ws, id: 'w%ld-1', level: 'fact', slots: { subject: '字面', event: '百分号那条' } })
slots.saveSlots({ workspace: ws, id: 'wXld-2', level: 'fact', slots: { subject: '旁人', event: '不该被读到' } })
const wild1 = slots.readSlots({ workspace: ws, id: 'w%ld-1' })
check(
  'S8e 带 % 的完整 id 只读自己（不许被当通配符扫到旁人）',
  wild1.missing === '' && wild1.slots?.subject === '字面',
  JSON.stringify(wild1),
)
const wild2 = slots.readSlots({ workspace: ws, id: 'w_ld-2' })
const wild3 = slots.readSlots({ workspace: ws, id: 'w_ld-9' })
check(
  'S8f 库里没有 w_ld-9 时说没找到，不许把 wXld-2 的槽位当成它的',
  wild2.missing === 'not-found' && wild3.missing === 'not-found',
  `wild2=${JSON.stringify(wild2)} wild3=${JSON.stringify(wild3)}`,
)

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

// ── P408 合并拒换时槽位必须描述库里旧正文，不许拿没入库的新文重算 ──────────
{
  const p408Old = '小王 昨天 把 A 项目的构建脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
  const p408Short = '小王 昨天 把 A 项目的构建脚本换成了 pnpm，因为锁文件总是冲突'
  const p408Kw = ['P408', '合并', '槽位', '旧正文', 'overwrite', 'memory_slots', 'memory_remember']
  const p408OldSlots = slots.slotsOf(p408Old)
  const p408ShortSlots = slots.slotsOf(p408Short)
  await run('memory_remember', { content: p408Old, project: '槽位探针-p408', keywords: p408Kw, importance: 2 })
  const p408Row = q('SELECT id FROM fact WHERE content = ?', p408Old)[0] ?? {}
  const p408Merge = text(
    await run('memory_remember', { content: p408Short, project: '槽位探针-p408', keywords: p408Kw, importance: 2 }),
  )
  const p408After = q('SELECT content FROM fact WHERE id = ?', p408Row.id)[0] ?? {}
  const p408Slots = slotRows().filter((r) => r.memory_id === p408Row.id)
  const p408Read = text(await run('memory_read', { id: p408Row.id, neighbors: 0 }))
  check(
    'P408a 短文案触发合并但没替掉旧正文（拿得到拒换现场）',
    String(p408After.content ?? '') === p408Old && p408Merge.includes('内容没换') &&
      p408OldSlots !== null && p408ShortSlots !== null && p408OldSlots.event !== p408ShortSlots.event,
    `stored=${String(p408After.content ?? '').slice(0, 50)} merge=${p408Merge.slice(0, 120)}`,
  )
  check(
    'P408b 合并拒换后槽位仍描述库里旧正文',
    p408Slots.length === 1 && p408Slots[0].event === p408OldSlots.event && lineOfSlots(p408Read).includes(p408OldSlots.event),
    `slots=${JSON.stringify(p408Slots[0] ?? null)} oldEvent=${p408OldSlots?.event} read=${lineOfSlots(p408Read)}`,
  )
  check(
    'P408c 合并拒换的回执不许印新文槽位',
    !lineOfSlots(p408Merge).includes(p408ShortSlots.event),
    `receipt=${lineOfSlots(p408Merge)} shortEvent=${p408ShortSlots?.event}`,
  )
  const p408OverText = text(
    await run('memory_remember', {
      content: p408Short,
      project: '槽位探针-p408',
      keywords: p408Kw,
      importance: 2,
      overwrite: true,
    }),
  )
  const p408After2 = q('SELECT content FROM fact WHERE id = ?', p408Row.id)[0] ?? {}
  const p408Slots2 = slotRows().filter((r) => r.memory_id === p408Row.id)
  check(
    'P408d 真替换时槽位跟着库里新正文（阳性对照）',
    String(p408After2.content ?? '') === p408Short && p408Slots2.length === 1 &&
      p408Slots2[0].event === p408ShortSlots.event && lineOfSlots(p408OverText).includes(p408ShortSlots.event),
    `stored=${String(p408After2.content ?? '').slice(0, 50)} slot=${JSON.stringify(p408Slots2[0] ?? null)}`,
  )
}

// ── P512 槽位旁表写失败必须如实回执 ──────────────────────────
{
  const p512A = '小周 昨天 把 B 项目的部署脚本从 sh 换成了 bash，因为容器里没有 sh'
  const p512B = '小周 今天 把 C 项目的缓存目录从 tmp 换成了 cache，因为清理脚本总误删'
  check('P512 夹具正文都能切出槽位', slots.slotsOf(p512A) !== null && slots.slotsOf(p512B) !== null)
  await run('memory_remember', {
    content: p512A,
    project: '槽位探针-p512',
    keywords: ['P512', '槽位', '失败', '回执', '删除', '更新', '触发器', '旁表'],
    importance: 2,
  })
  const id512 = String(q('SELECT id FROM fact WHERE content = ?', p512A)[0]?.id ?? '')
  const raw512 = new DatabaseSync(dbFile)
  raw512.exec(`CREATE TRIGGER p512_block_del BEFORE DELETE ON memory_slots WHEN OLD.memory_id = '${id512}' BEGIN SELECT RAISE(ABORT, 'P512 delete blocked'); END`)
  raw512.close()
  const r512a = text(await run('memory_update', { id: id512, content: '天是蓝的', allowShrink: true }))
  check(
    'P512a 删槽位失败不许回「已清掉」',
    r512a.includes('槽位') && /没清掉|没删掉/.test(r512a) && !r512a.includes('槽位已清掉') && slotRows().some((x) => x.memory_id === id512),
    r512a.slice(-160),
  )
  const raw512b = new DatabaseSync(dbFile)
  raw512b.exec('DROP TRIGGER IF EXISTS p512_block_del')
  raw512b.exec("CREATE TRIGGER p512_block_ins BEFORE INSERT ON memory_slots BEGIN SELECT RAISE(ABORT, 'P512 insert blocked'); END")
  raw512b.close()
  const r512b = text(await run('memory_update', { id: id512, content: p512B, allowShrink: true }))
  check(
    'P512b 重算槽位写失败必须说没更新',
    r512b.includes('槽位') && /没更新|没写进|没记上/.test(r512b) && !r512b.includes('槽位已清掉'),
    r512b.slice(-160),
  )
  const raw512c = new DatabaseSync(dbFile)
  raw512c.exec('DROP TRIGGER IF EXISTS p512_block_ins')
  raw512c.close()
}

// ── P562 槽位只解读首个摘要段，后附台账不改写原记忆的规则摘要 ──────────────
{
  const p562Base = '小周 昨天 把甲壳项目的打包脚本从 zip 改为 tar，因为旧包带不出文件时间戳'
  const p562Add = '补记：后面复测了新的归档，所以新包在传输后仍保留了时间戳'
  const p562Want = slots.slotsOf(p562Base)
  const p562AddOnly = slots.slotsOf(p562Add)
  const p562Whole = slots.slotsOf(`${p562Base}\n\n${p562Add}`)
  check('P562a 夹具的补记自有结论，但与首段合并解读时仍只认首段', p562Want?.conclusion === '旧包带不出文件时间戳' && p562AddOnly?.conclusion === '新包在传输后仍保留了时间戳' && p562Whole?.conclusion === '旧包带不出文件时间戳', JSON.stringify({ base: p562Want, addOnly: p562AddOnly, whole: p562Whole }))
  await run('memory_remember', { content: p562Base, project: '槽位探针-p562', keywords: ['P562', '首段摘要', '追加台账', '槽位', 'append', '规则提取', '主体', '结论'], importance: 2 })
  const p562Id = String(q('SELECT id FROM fact WHERE content = ?', p562Base)[0]?.id ?? '')
  const p562Receipt = text(await run('memory_update', { id: p562Id, append: p562Add }))
  const p562Row = q('SELECT subject, event, time, conclusion FROM memory_slots WHERE memory_id = ?', p562Id)[0] ?? null
  const p562Read = text(await run('memory_read', { id: p562Id, neighbors: 0 }))
  check('P562b append 后槽位仍来自最初摘要段，不拿补记的所以替换原结论', p562Want !== null && p562Row?.subject === p562Want.subject && p562Row?.event === p562Want.event && p562Row?.time === p562Want.time && p562Row?.conclusion === p562Want.conclusion && p562Receipt.includes(p562Want.conclusion) && p562Read.includes(p562Want.conclusion), JSON.stringify({ want: p562Want, stored: p562Row, receipt: lineOfSlots(p562Receipt) }))
}

// ── P677 长结论的 emoji 边界：派生值写进旁表后仍应是原来的字 ───────────────
{
  const p677Emoji = String.fromCodePoint(0x1f600)
  const p677Intro = '发布小组已经把规则写明，'
  const p677Body = `${p677Intro}所以${'甲'.repeat(119)}${p677Emoji}尾巴`
  const p677Conclusion = `${'甲'.repeat(119)}${p677Emoji}`
  const p677Parsed = slots.slotsOf(p677Body)
  check('P677a 长结论在 emoji 前按完整码点截断，不放半个代理', p677Parsed?.conclusion === p677Conclusion && !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(p677Conclusion), JSON.stringify(p677Parsed?.conclusion?.slice(-4)))
  const p677Why = slots.slotsOf(`${p677Intro}因为${'乙'.repeat(119)}${p677Emoji}尾巴`)
  check('P677b 原因领词的单结论同样保留完整 emoji', p677Why?.conclusion === `${'乙'.repeat(119)}${p677Emoji}`, JSON.stringify(p677Why?.conclusion?.slice(-4)))
  check('P677c 常规 ASCII 结论仍只留 120 字符，短结论原样', slots.slotsOf(`${p677Intro}所以${'x'.repeat(140)}`)?.conclusion === 'x'.repeat(120) && slots.slotsOf(`${p677Intro}所以旧包能装下`)?.conclusion === '旧包能装下')
  await run('memory_remember', { content: p677Body, project: '槽位探针-P677', keywords: ['P677', '结论', 'emoji', '代理对', '槽位', '旁表', '无损截断', 'SQLite'], importance: 2 })
  const p677Id = String(q('SELECT id FROM fact WHERE content = ?', p677Body)[0]?.id ?? '')
  const p677Row = q('SELECT subject, event, conclusion FROM memory_slots WHERE memory_id = ?', p677Id)[0] ?? null
  const p677Read = slots.readSlots({ workspace: ws, dir: '.dsh-meow', id: p677Id })
  const p677Out = text(await run('memory_read', { id: p677Id, neighbors: 0 }))
  check('P677d 真实写入回读：主正文保留完整 emoji，槽位结论与读侧都无替换字符', q('SELECT content FROM fact WHERE id = ?', p677Id)[0]?.content === p677Body && p677Row?.event === '已经把规则写明' && p677Row?.conclusion === p677Conclusion && p677Read.slots?.conclusion === p677Conclusion && !p677Row?.conclusion.includes('\uFFFD'), JSON.stringify(p677Row))
  check('P677e 写入回执与 memory_read 展示同一个完整结论', p677Out.includes(`结论 ${p677Conclusion}`) && !p677Out.includes('\uFFFD'), p677Out.split('\n').find((line) => line.includes('槽位：')) ?? p677Out.slice(-190))
}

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

// ── P717 缺表读取不建旁表：没有行与没有这张表都不改旧库 schema ───────────────
{
  const p717Has = () => q("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_slots'").length > 0
  const p717Drop = () => {
    const raw = new DatabaseSync(dbFile)
    try { raw.exec('DROP TABLE IF EXISTS memory_slots') } finally { raw.close() }
  }
  const p717RowId = String(factRows().find((row) => row.content.includes('换成了 pnpm'))?.id ?? '')
  p717Drop()
  const p717Missing = slots.readSlots({ workspace: ws, dir: '.dsh-meow', id: p717RowId })
  check('P717a 老库缺槽位表时读取报 not-found，读完仍没有 memory_slots', p717Missing.missing === 'not-found' && p717Missing.slots === null && !p717Has(), JSON.stringify({ missing: p717Missing.missing, table: p717Has() }))
  p717Drop()
  const p717Out = text(await run('memory_read', { id: p717RowId, neighbors: 0 }))
  check('P717b 真实 memory_read 仍读到正文，但不会给老库补建 memory_slots', p717Out.includes('换成了 pnpm') && !p717Out.includes('槽位：') && !p717Has(), JSON.stringify({ body: p717Out.includes('换成了 pnpm'), table: p717Has(), out: p717Out.slice(0, 320) }))
  const p717Want = { subject: '只写时建表', event: '读取不落盘', time: '现在', conclusion: '旧正文照常可读' }
  const p717Saved = slots.saveSlots({ workspace: ws, dir: '.dsh-meow', id: 'p717-write', level: 'fact', slots: p717Want })
  const p717AfterWrite = slots.readSlots({ workspace: ws, dir: '.dsh-meow', id: 'p717-write' })
  check('P717c 正对照：显式保存槽位仍会建表，随后读得回同一份内容', p717Saved === true && p717Has() && p717AfterWrite.missing === '' && Object.keys(p717Want).every((k) => p717AfterWrite.slots?.[k] === p717Want[k]), JSON.stringify({ saved: p717Saved, missing: p717AfterWrite.missing }))
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}  ${checks - failures}/${checks}`)
try {
  rmSync(home, { recursive: true, force: true })
  rmSync(stubDir, { recursive: true, force: true })
} catch {
  /* Windows 上 sqlite 句柄可能没放开，临时目录留给系统清 */
}
process.exit(failures === 0 ? 0 : 1)
