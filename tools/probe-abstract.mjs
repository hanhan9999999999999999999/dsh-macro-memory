/**
 * 探针：长条目读时摘要（F13）
 *
 * 守四件事：
 *   A1 长条目（>400 字）在 memory_search 回执里给 ≤100 字摘要，并标 abstracted；
 *   A2 摘要不冒充全文：memory_read 仍能拿到尾部标记；
 *   A3 abstract:false 逐位回到旧行为（按 content_max 截断，不标 abstracted）；
 *   A4 短条目与 content_max:0 不被摘要改写。
 *
 * 为什么不在写入端加 meta：存储层没有通用 meta 列，存量迁移会把「只加一个读侧行为」
 * 变成 schema 迁移；复用已有的 indexOneLine 更小、可回退。
 *
 * 用法：node tools/probe-abstract.mjs
 */
import { root } from './_root.mjs'
import { registerHooks } from 'node:module'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const home = mkdtempSync(join(tmpdir(), 'macro-abs-home-'))
process.env.DSH_HOME = home

const stubDir = mkdtempSync(join(tmpdir(), 'macro-abs-stub-'))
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

const V = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const T = new Map()
V.registerMemoryTools((t) => T.set(t.name, t), '.dsh-meow')
check('A0 工具注册齐（remember / search / read）', ['memory_remember', 'memory_search', 'memory_read'].every((n) => T.has(n)), `${T.size} 个`)

const workspace = join(home, 'ws')
mkdirSync(workspace, { recursive: true })
const execOf = (id) => ({ agent: { session: { header: { cwd: workspace, id } } } })
const call = (name, args, exec) => T.get(name).execute(args, exec)

const fillerA = '海沟里的备份盘要按潮汐表轮换，每次轮换都要记录盘位和盐度。'.repeat(8)
const fillerB = '如果校验失败，先别覆盖上一份快照，保留现场再定位。'.repeat(8)
const LONG = [
  '结论：深海备份必须每天校验一次，否则回滚会失败。',
  fillerA,
  '中段：校验命令是 `node verify.mjs --deep`，版本 0.50.0。',
  fillerB,
  '尾部标记 TAIL-MARKER-9f3c 只应出现在全文里。',
].join('')
const SHORT = '短条目：面板配色用深蓝，不要纯黑。'

const W = execOf('sess-abs-write')
const eLong = await call(
  'memory_remember',
  {
    content: LONG,
    level: 'topic',
    keywords: ['深海备份', '校验', '回滚', 'verify', 'TAIL-MARKER', '盐度', '潮汐', '快照'],
    importance: 3,
    project: '全局',
    goal: '验证长条目摘要',
  },
  W,
)
const eShort = await call(
  'memory_remember',
  { content: SHORT, level: 'fact', keywords: ['面板', '配色', '深蓝', '短条目'], importance: 2, project: '全局' },
  W,
)
check('A0 语料就位（一长一短）', Boolean(eLong?.id && eShort?.id), `长 ${eLong?.id?.slice(0, 8)} / 短 ${eShort?.id?.slice(0, 8)}`)

const Q = '深海备份 校验 回滚'
const S = execOf('sess-abs-read')

// ── A1：长条目默认给摘要 ────────────────────────────────────────────────────
const s1 = await call('memory_search', { query: Q, k: 5, content_max: 300 }, S)
const h1 = (s1.hits ?? []).find((h) => h.id === eLong?.id) ?? s1.hits?.[0]
check('A1 长条目在检索回执里被标为摘要', h1?.abstracted === true, `abstracted=${String(h1?.abstracted)} len=${String(h1?.content ?? '').length}`)
check(
  'A1 摘要长度 ≤100 字，且不再冒充全文',
  typeof h1?.content === 'string' && h1.content.length > 0 && h1.content.length <= 100 && !h1.content.includes('TAIL-MARKER-9f3c'),
  `len=${String(h1?.content ?? '').length} truncated=${String(h1?.truncated)}`,
)
check('A1 摘要不标 truncated', h1?.truncated !== true, `truncated=${String(h1?.truncated)}`)

// ── A2：memory_read 仍是全文 ────────────────────────────────────────────────
const r1 = await call('memory_read', { id: eLong.id, neighbors: 0 }, S)
const full = String(r1?.value?.content ?? r1?.content ?? r1?.text ?? '')
check('A2 memory_read 仍给全文（尾部标记在）', full.includes('TAIL-MARKER-9f3c'), `len=${full.length}`)

// ── A3：abstract:false 回退旧截断 ───────────────────────────────────────────
const s2 = await call('memory_search', { query: Q, k: 5, content_max: 300, abstract: false }, S)
const h2 = (s2.hits ?? []).find((h) => h.id === eLong?.id) ?? s2.hits?.[0]
check('A3 abstract:false 不标摘要', h2?.abstracted !== true, `abstracted=${String(h2?.abstracted)}`)
check(
  'A3 abstract:false 回到旧截断（300 字、truncated=true）',
  typeof h2?.content === 'string' && h2.content.length > 100 && h2.content.length <= 300 && h2.truncated === true,
  `len=${String(h2?.content ?? '').length} truncated=${String(h2?.truncated)}`,
)

// ── A4：短条目与全文请求不被改写 ───────────────────────────────────────────
const s3 = await call('memory_search', { query: '短条目 配色 深蓝', k: 5, content_max: 300 }, S)
const h3 = (s3.hits ?? []).find((h) => h.id === eShort?.id) ?? s3.hits?.[0]
check('A4 短条目不加摘要、正文逐字不变', h3?.content === SHORT && h3?.abstracted !== true, `len=${String(h3?.content ?? '').length}`)

const s4 = await call('memory_search', { query: Q, k: 5, content_max: 0 }, S)
const h4 = (s4.hits ?? []).find((h) => h.id === eLong?.id) ?? s4.hits?.[0]
check('A4 content_max:0 仍给全文', typeof h4?.content === 'string' && h4.content.includes('TAIL-MARKER-9f3c') && h4?.abstracted !== true, `len=${String(h4?.content ?? '').length}`)

console.log(failures === 0 ? '\nALL PASS' : `\nFAIL ${failures} 条`)
process.exit(failures === 0 ? 0 : 1)
