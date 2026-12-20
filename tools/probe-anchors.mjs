/**
 * 验收：原文锚点与正文指纹（anchors.js，0.73.0）。
 *
 * 判据：
 *   A1 带 source_quote + source_ref 写入：回执多一行「📌 原文锚点已记：位置 … · 原文「…」」
 *   A2 旁表 memory_anchors 里有这一行：quote/ref 与入参一致，hash = sha256(正文) 前 12 位
 *   A3 memory_read 印同一行锚点，并印「🔒 正文指纹 …（与宏层写入时一致）」
 *   A4 没带锚点的写入：没有 📌 行，但仍有 🔒 指纹（每条新写入都记指纹）
 *   A5 存量不迁移：删掉旁表那一行，读出来两行都不再有（旧条天然没有）
 *   A6 篡改检测：直接改库里正文而不动旁表 → 读到「⚠ 正文指纹对不上」并给出两个哈希
 *   A7 合法更新：memory_update 改正文后指纹刷新为「一致」，原话锚点保持不动
 *   A8 短 id 前缀 / 撞车 / 不存在 / 空 id；% 与 _ 按字面比较
 *   A9 supersedes 标旧条 stale（直接走 vendor 写正文）后指纹同样刷新，读旧条不报「对不上」
 *   A10 形状错拦在写入前：source_quote 给数字直接抛错，一条都不写
 *   A11 content=null 时只印锚点、不比指纹（as_of 回溯读旧版不误报）
 *
 * 真引擎端到端：临时 DSH_HOME + 临时工作区 + 真 meow 库，只通过 macro 的 9 个工具操作。
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-anchors-home-'))
process.env.DSH_HOME = home

const stubDir = mkdtempSync(join(tmpdir(), 'macro-anchors-stub-'))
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
writeFileSync(join(meowHome, 'window-index.json'), JSON.stringify({ 'sess-anchors': ws }), 'utf8')
writeFileSync(
  join(home, 'storages', 'workspace.json'),
  JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'ws-probe': { path: ws, title: 'probe-anchors' } } } }),
  'utf8',
)

const host = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
const anchors = await import(pathToFileURL(join(root, 'lib', 'macro', 'anchors.js')).href)
const CFG = { meow: { promptLang: 'zh', homeDir: meowHome }, nebula: {}, flushThrottleMs: 0 }
host.apply(makeCtx(), CFG)
await new Promise((r) => setTimeout(r, 2000))

const exec = { agent: { session: { header: { cwd: ws, id: 'sess-anchors' } } } }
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
const qrun = (sql, ...params) => {
  const db = new DatabaseSync(dbFile)
  db.prepare(sql).run(...params)
  db.close()
}
const anchorRows = () => q('SELECT * FROM memory_anchors')

const A = '小王 昨天 把 A 项目的构建脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
const QUOTE = '把 A 项目的构建脚本从 npm 换成了 pnpm'
const REF = 'sess-anchors msg-7'
const KW = ['锚点', '原文', '指纹', '哈希', 'memory_anchors', '引用', '回执', '探针']

// ── A1 写入：回执带原文锚点一行 ──────────────────────────────
const w1 = text(
  await run('memory_remember', {
    content: A,
    project: '锚点探针',
    keywords: KW,
    importance: 2,
    source_quote: QUOTE,
    source_ref: REF,
  }),
)
const expectSaved = `📌 原文锚点已记：位置 ${REF} · 原文「${QUOTE}」`
check('A1 回执多一行「📌 原文锚点已记」', w1.includes(expectSaved), w1.split('\n').find((l) => l.includes('原文锚点')) ?? '')

// ── A2 旁表落库：quote/ref/hash ──────────────────────────────
const idA = String(q('SELECT id FROM fact WHERE content = ?', A)[0]?.id ?? '')
const rowA = anchorRows().find((r) => r.memory_id === idA) ?? null
const hashA = anchors.contentHashOf(A)
check('A2 memory_anchors 落了这一条', rowA !== null && rowA.quote === QUOTE && rowA.ref === REF, JSON.stringify(rowA))
check('A2b hash = sha256(正文) 前 12 位', rowA?.hash === hashA && hashA.length === 12, `row=${rowA?.hash} want=${hashA}`)

// ── A3 memory_read 印锚点 + 指纹一致 ──────────────────────────
const r1 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('A3 memory_read 印同一行锚点', r1.includes(`📌 原文锚点：位置 ${REF} · 原文「${QUOTE}」`), r1.split('\n').find((l) => l.includes('原文锚点')) ?? '')
check('A3b memory_read 印指纹且说一致', r1.includes(`🔒 正文指纹 ${hashA}（与宏层写入时一致）`), r1.split('\n').find((l) => l.includes('正文指纹')) ?? '')

// ── A4 没带锚点：没 📌，仍有 🔒 ──────────────────────────────
const B = '天是蓝的'
const w2 = text(
  await run('memory_remember', {
    content: B,
    project: '锚点探针',
    keywords: ['短句', '不硬切', '锚点', '指纹', '探针', '哈希', '回执', '原文'],
    importance: 1,
  }),
)
const idB = String(q('SELECT id FROM fact WHERE content = ?', B)[0]?.id ?? '')
const rB = text(await run('memory_read', { id: idB, neighbors: 0 }))
check('A4 没带锚点就没有 📌 行', !w2.includes('原文锚点已记') && !rB.includes('📌'))
check('A4b 没带锚点仍记指纹', rB.includes(`🔒 正文指纹 ${anchors.contentHashOf(B)}（与宏层写入时一致）`), rB.split('\n').find((l) => l.includes('正文指纹')) ?? '')

// ── A5 存量不迁移 ────────────────────────────────────────────
qrun('DELETE FROM memory_anchors WHERE memory_id = ?', idA)
const r5 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('A5 删掉旁表行后读不出锚点与指纹（存量不迁移）', !r5.includes('📌') && !r5.includes('🔒'), r5.slice(0, 80))
check('A5b 正文还在', r5.includes('锁文件总是冲突'))

// ── A6 篡改检测：改正文不动旁表 → 对不上 ────────────────────
anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: idA, content: A, quote: QUOTE, ref: REF })
const tampered = A + '，这一句是后来被塞进去的'
qrun('UPDATE fact SET content = ? WHERE id = ?', tampered, idA)
const r6 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check(
  'A6 直接改库后读到「⚠ 正文指纹对不上」并给出两个哈希',
  r6.includes(`⚠ 正文指纹对不上：宏层记录的是 ${hashA}，现在是 ${anchors.contentHashOf(tampered)}`),
  r6.split('\n').find((l) => l.includes('正文指纹')) ?? '',
)

// ── A7 合法更新：指纹刷新，锚点保留 ─────────────────────────
const A2 = '小王 今天 把 A 项目的构建脚本从 npm 换成了 pnpm，因为锁文件总是冲突'
text(await run('memory_update', { id: idA, content: A2, allowShrink: true }))
const rowA2 = anchorRows().find((r) => r.memory_id === idA) ?? null
const r7 = text(await run('memory_read', { id: idA, neighbors: 0 }))
check('A7 更新后指纹刷新为新正文', rowA2?.hash === anchors.contentHashOf(A2), `row=${rowA2?.hash} want=${anchors.contentHashOf(A2)}`)
check('A7b 读出「一致」且不报对不上', r7.includes(`🔒 正文指纹 ${anchors.contentHashOf(A2)}（与宏层写入时一致）`) && !r7.includes('⚠'), r7.split('\n').find((l) => l.includes('正文指纹')) ?? '')
check('A7c 原话锚点仍在', rowA2?.quote === QUOTE && rowA2?.ref === REF && r7.includes(`📌 原文锚点：位置 ${REF} · 原文「${QUOTE}」`))

// ── A8 短 id / 撞车 / 不存在 / 空 / 通配符按字面 ────────────
anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'mem-zz-1', content: 'x' })
anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'mem-zz-2', content: 'y' })
check('A8 短 id 前缀读得回', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'mem-zz-1' }).row?.hash === anchors.contentHashOf('x'))
check('A8b 前缀撞车不猜', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'mem-zz' }).missing === 'ambiguous')
check('A8c 不存在给 not-found', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'nope-0000' }).missing === 'not-found')
check('A8d 空 id 是 bad-arg', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: '' }).missing === 'bad-arg')
anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'w%ld-1', quote: '字面', content: 'z' })
anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'wXld-2', quote: '旁人', content: 'w' })
check('A8e 带 % 的 id 只读自己（% 不是通配符）', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'w%ld-1' }).row?.quote === '字面')
check('A8f 下划线也按字面（不许把 wXld-2 当成 w_ld-2）', anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'w_ld-2' }).missing === 'not-found')

// ── A9 supersedes 合法改写旧条后不误报 ──────────────────────
const OLD = '老口径：部署脚本放在 A 目录里手跑，每次要等十分钟'
const NEW = '新口径：构建迁到 pnpm workspace，锁文件冲突已经处理掉了'
text(await run('memory_remember', { content: OLD, project: '锚点探针-取代', keywords: ['老口径', '部署', '构建', '锁文件', '取代', '探针', '锚点', '指纹'], importance: 2 }))
const idOld = String(q('SELECT id FROM fact WHERE content = ?', OLD)[0]?.id ?? '')
const wNew = text(
  await run('memory_remember', {
    content: NEW,
    project: '锚点探针-取代',
    keywords: ['新口径', '部署', '构建', '锁文件', '取代', '探针', '锚点', '指纹'],
    importance: 2,
    supersedes: [idOld],
  }),
)
const oldNow = q('SELECT content FROM fact WHERE id = ?', idOld)[0]?.content ?? ''
const rowOld = anchorRows().find((r) => r.memory_id === idOld) ?? null
const rOld = text(await run('memory_read', { id: idOld, neighbors: 0 }))
check('A9 旧条正文真的被追加了取代句（阳性对照）', String(oldNow).includes('（已被取代：'), `old=${String(oldNow).slice(0, 60)} new=${wNew.slice(0, 40)}`)
check(
  'A9b 取代后旧条指纹已刷新、读旧条不报对不上',
  rowOld?.hash === anchors.contentHashOf(oldNow) && !rOld.includes('⚠') && rOld.includes(`🔒 正文指纹 ${anchors.contentHashOf(oldNow)}（与宏层写入时一致）`),
  `hash=${rowOld?.hash} want=${anchors.contentHashOf(oldNow)}`,
)

// ── A10 形状错拦在写入前 ────────────────────────────────────
let shapeErr = ''
try {
  await run('memory_remember', {
    content: '这条不该写进去',
    project: '锚点探针',
    keywords: ['形状', '错误', '锚点', '指纹', '探针', '哈希', '回执', '原文'],
    importance: 1,
    source_quote: 123,
  })
} catch (e) {
  shapeErr = e instanceof Error ? e.message : String(e)
}
check('A10 source_quote 给数字：写入前抛错且提 source_quote', shapeErr.includes('source_quote') && shapeErr.includes('一条都没写'), shapeErr.slice(0, 80))
check('A10b 那条记忆没落库', q('SELECT id FROM fact WHERE content = ?', '这条不该写进去').length === 0)

// ── A11 不传 content 时不比指纹（as_of 回溯读旧版不误报） ────
const noteNoContent = anchors.anchorNote({ workspace: ws, dir: '.dsh-meow', id: idA, content: null })
check('A11 content=null：只印锚点、不印指纹', noteNoContent.includes('📌 原文锚点：') && !noteNoContent.includes('🔒') && !noteNoContent.includes('⚠'), noteNoContent)

// ── P677 原文摘录与位置在 emoji 边界完整收尾 ─────────────────
{
  const p677Emoji = String.fromCodePoint(0x1f600)
  const p677Body = 'P677 原文锚点 Unicode 边界夹具：正文保持完整，摘录不应写进半个字符。'
  const p677Quote = `${'甲'.repeat(199)}${p677Emoji}摘录尾`
  const p677Ref = `${'乙'.repeat(199)}${p677Emoji}位置尾`
  const p677WantQuote = `${'甲'.repeat(199)}${p677Emoji}…`
  const p677WantRef = `${'乙'.repeat(199)}${p677Emoji}…`
  const p677Out = text(await run('memory_remember', { content: p677Body, project: '锚点探针-P677', keywords: ['P677', '原文锚点', 'emoji', '代理对', '摘录', '位置', '无损截断', 'SQLite'], importance: 2, source_quote: p677Quote, source_ref: p677Ref }))
  const p677Id = String(q('SELECT id FROM fact WHERE content = ?', p677Body)[0]?.id ?? '')
  const p677Row = anchorRows().find((row) => row.memory_id === p677Id) ?? null
  const p677Read = anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: p677Id })
  check('P677a 真实写入回读：摘录满 200 个码点后加省略号，不丢完整 emoji', p677Row?.quote === p677WantQuote && p677Read.row?.quote === p677WantQuote && !p677Row?.quote.includes('\uFFFD') && !p677Read.row?.quote.includes('\uFFFD'), JSON.stringify({ stored: p677Row?.quote?.slice(-5), want: p677WantQuote.slice(-5) }))
  check('P677b 真实写入回读：位置串同样按完整码点截断', p677Row?.ref === p677WantRef && p677Read.row?.ref === p677WantRef && !p677Row?.ref.includes('\uFFFD') && !p677Read.row?.ref.includes('\uFFFD'), JSON.stringify({ stored: p677Row?.ref?.slice(-5), want: p677WantRef.slice(-5) }))
  check('P677c 写入回执用同一份无损锚点，正文指纹仍按原文完整计算', p677Out.includes(`原文锚点已记：位置 ${p677WantRef} · 原文「${p677WantQuote}」`) && p677Row?.hash === anchors.contentHashOf(p677Body) && !p677Out.includes('原文「\uFFFD'), p677Out.split('\n').find((line) => line.includes('📌')) ?? p677Out.slice(0, 150))
  const p677Ascii = 'a'.repeat(200)
  const p677Saved = anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'p677-ascii', content: p677Body, quote: p677Ascii, ref: p677Ascii })
  const p677AsciiRow = anchorRows().find((row) => row.memory_id === 'p677-ascii')
  check('P677d ASCII 满 200 字符照旧原样保留，不额外加省略号', p677Saved && p677AsciiRow?.quote === p677Ascii && p677AsciiRow?.ref === p677Ascii)
}

// ── P716 读老库不建旁表：没有 memory_anchors 就如实说没有，读取不写 schema ──
{
  const p716Table = () => q("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'memory_anchors'").length > 0
  qrun('DROP TABLE IF EXISTS memory_anchors')
  const p716Missing = anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: idA })
  const p716ExistsAfterReadAnchor = p716Table()
  check('P716a 老库没有锚点旁表：readAnchor 报 no-table，读完仍没有这张表', p716Missing.missing === 'no-table' && p716Missing.row === null && !p716ExistsAfterReadAnchor, JSON.stringify({ missing: p716Missing.missing, table: p716ExistsAfterReadAnchor }))
  qrun('DROP TABLE IF EXISTS memory_anchors')
  const p716ReadOut = text(await run('memory_read', { id: idA, neighbors: 0 }))
  const p716ExistsAfterRead = p716Table()
  check('P716b 真实 memory_read 仍读到正文，但不会替老库建 memory_anchors 表', p716ReadOut.includes(A2) && !p716ReadOut.includes('正文指纹') && !p716ExistsAfterRead, JSON.stringify({ body: p716ReadOut.includes(A2), table: p716ExistsAfterRead }))
  const p716Saved = anchors.saveAnchor({ workspace: ws, dir: '.dsh-meow', id: 'p716-write', content: A2, quote: '写入才建表', ref: 'P716' })
  const p716AfterWrite = anchors.readAnchor({ workspace: ws, dir: '.dsh-meow', id: 'p716-write' })
  check('P716c 正对照：显式写入仍会建旁表，随后读取能拿回锚点与指纹', p716Saved === true && p716Table() && p716AfterWrite.missing === '' && p716AfterWrite.row?.quote === '写入才建表' && p716AfterWrite.row?.hash === anchors.contentHashOf(A2), JSON.stringify({ p716Saved, missing: p716AfterWrite.missing }))
}

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}  ${checks - failures}/${checks}`)
try {
  rmSync(home, { recursive: true, force: true })
  rmSync(stubDir, { recursive: true, force: true })
} catch {
  /* Windows 上 sqlite 句柄可能没放开，临时目录留给系统清 */
}
process.exit(failures === 0 ? 0 : 1)
