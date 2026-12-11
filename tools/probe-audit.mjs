/**
 * 探针：第九工具 memory_audit（只读诊断器）。
 *
 * 守五条底线：
 *  ① 只读：不调用 memory_admin / memory_link / memory_dream，不写预算、队列、错边账、快照；
 *  ② 结构化：正文里有可解析的 findings JSON，每条都带下一步工具与参数；
 *  ③ 不误报：预算没贴顶、队列空、错边账空、体检 0 项时，不硬造问题；
 *  ④ 分域：scope 能只查一段，limit 能收口；
 *  ⑤ 星图缺席时明确说「这次没算」，不把失败写成「干净」。
 *
 * 全部在临时目录里做，不碰真实库。用法：node tools/probe-audit.mjs
 */
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-audit-'))
const ws = join(tmp, 'ws')
const home = join(tmp, 'home')
for (const d of [ws, home, join(ws, '.dsh-meow')]) mkdirSync(d, { recursive: true })
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })
writeHomePointer(home)

const { createUnifiedTools } = await mod('lib/macro/tools.js')
const Store = await mod('lib/macro/store.js')
const Snapshot = await mod('lib/macro/snapshot.js')
const exec = { agent: { session: { header: { cwd: ws } } } }
const config = { injectMaxChars: 4800, injectMode: 'compiler', toolWaitMs: 20 }

/** 星图侧的极简桥：只挂 nebula_hygiene，并记录所有调用。 */
function starBridge(hygieneText = '记忆体检：共 0 项（只诊断，不动任何记忆）') {
  const calls = []
  const entries = new Map()
  const add = (name, fn) =>
    entries.set(name, {
      name,
      vendor: 'stub',
      def: { name, execute: fn },
      options: {},
    })
  add('nebula_hygiene', async (args) => {
    calls.push({ name: 'nebula_hygiene', args })
    return hygieneText
  })
  const bridge = {
    has: (n) => entries.has(n),
    get: (n) => entries.get(n),
    names: () => [...entries.keys()],
    awaitTool: async (n) => entries.get(n),
    async call(name, args) {
      const e = entries.get(name)
      if (!e) throw new Error('macro-memory：这项能力还没就绪')
      const value = await e.def.execute(args)
      return { entry: e, def: e.def, value, text: typeof value === 'string' ? value : value.text }
    },
    async tryCall(name, args) {
      try {
        return await bridge.call(name, args)
      } catch (err) {
        return { entry: undefined, def: undefined, value: undefined, text: `未完成：${String(err?.message ?? err)}` }
      }
    },
    promptDeclarations: () => [],
  }
  return { bridge, calls }
}

const toolsOf = (bridge) =>
  createUnifiedTools({ bridge, config }).reduce((acc, def) => {
    acc.set(def.name, def)
    return acc
  }, new Map())

function jsonOf(text) {
  const m = /```json\n([\s\S]*?)\n```/.exec(String(text))
  if (!m) return null
  try {
    return JSON.parse(m[1])
  } catch {
    return null
  }
}

function codesOf(text) {
  const parsed = jsonOf(text)
  return Array.isArray(parsed?.findings) ? parsed.findings.map((f) => f.code) : []
}

function cleanState({ hygiene = '记忆体检：共 0 项（只诊断，不动任何记忆）' } = {}) {
  const { bridge, calls } = starBridge(hygiene)
  const tools = toolsOf(bridge)
  return { tools, calls, audit: tools.get('memory_audit') }
}

// ── 一、工具面与 schema ───────────────────────────────────────────────────────
{
  const { audit } = cleanState()
  check('A1 第九工具已注册为 memory_audit', Boolean(audit), audit?.name ?? 'missing')
  check('A2 描述单行且不超过 200 字', typeof audit?.description === 'string' && !audit.description.includes('\n') && audit.description.length <= 200, `${audit?.description?.length ?? 0} 字`)
  check('A3 描述写明只读与结构化建议', /只读|零写入/.test(audit?.description ?? '') && /suggestedTool|建议/.test(audit?.description ?? ''), audit?.description ?? '')
  check('A4 scope 七档枚举', JSON.stringify(audit?.parameters?.properties?.scope?.enum) === JSON.stringify(['all', 'budget', 'links', 'graph', 'snapshot', 'secret', 'project']), JSON.stringify(audit?.parameters?.properties?.scope?.enum))
  check('A5 scope 不是必填', !(audit?.parameters?.required ?? []).includes('scope'), JSON.stringify(audit?.parameters?.required ?? []))
  check('A6 有 limit 整型参数', audit?.parameters?.properties?.limit?.type === 'integer', audit?.parameters?.properties?.limit?.type ?? '')
}

// ── 二、干净状态：不许硬造问题，也不许偷偷写 ───────────────────────────────────
{
  const { audit, calls } = cleanState()
  const out = String(await audit.execute({ scope: 'all' }, exec))
  const findings = jsonOf(out)?.findings
  check('B1 干净状态 findings 是空数组', Array.isArray(findings) && findings.length === 0, JSON.stringify(codesOf(out)))
  check('B2 干净状态仍然说明「没发现问题」', /没发现|没有需要处理/.test(out), out.split('\n')[0])
  check('B3 只读星图调用一次', calls.length === 1 && calls[0].name === 'nebula_hygiene', JSON.stringify(calls))
  check('B4 没有调用任何写工具', !calls.some((c) => /memory_(remember|update|link|dream|admin)/.test(c.name)), JSON.stringify(calls.map((c) => c.name)))
}

// ── 三、预算：坏 JSON 与连续贴顶 ───────────────────────────────────────────────
{
  const budgetPath = join(ws, '.dsh-meow', 'inject-budget.json')
  writeFileSync(budgetPath, '{坏掉的 JSON', 'utf8')
  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'budget' }, exec))
  const f = jsonOf(out)?.findings ?? []
  const hit = f.find((x) => x.code === 'inject_budget_invalid')
  check('C1 坏预算 JSON 被点名', Boolean(hit), JSON.stringify(f.map((x) => x.code)))
  check('C2 坏预算建议 reset，且是 memory_admin', hit?.suggestedTool === 'memory_admin' && hit?.suggestedArgs?.action === 'inject_budget' && hit?.suggestedArgs?.inject?.reset === true, JSON.stringify(hit?.suggestedArgs))
  check('C3 坏预算需要确认', hit?.requiresConfirmation === true, String(hit?.requiresConfirmation))
  check('C4 坏预算不写文件', readFileSync(budgetPath, 'utf8') === '{坏掉的 JSON', readFileSync(budgetPath, 'utf8'))
}
{
  const budgetPath = join(ws, '.dsh-meow', 'inject-budget.json')
  writeFileSync(budgetPath, JSON.stringify({ replay: 2000, snapshot: 1200, project: 900, written: 400 }), 'utf8')
  const log = join(ws, '.dsh-meow', 'dream-debug.log')
  appendFileSync(log, [
    '[2026-12-10T12:00:00.000Z] inject-snapshot kind=replay chars=1990 cap=2000 source=runtime mode=compiler ids=9',
    '[2026-12-10T12:01:00.000Z] inject-snapshot kind=replay chars=1955 cap=2000 source=runtime mode=compiler ids=8',
  ].join('\n') + '\n', 'utf8')
  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'budget' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'inject_budget_saturated')
  check('D1 连续两次重放 ≥95% 被点名', Boolean(hit), JSON.stringify(codesOf(out)))
  check('D2 建议抬 replay 且只给建议', hit?.suggestedTool === 'memory_admin' && Number(hit?.suggestedArgs?.inject?.replay) > 2000, JSON.stringify(hit?.suggestedArgs))
  check('D3 贴顶建议必须确认', hit?.requiresConfirmation === true, String(hit?.requiresConfirmation))
}

// ── 四、待补连线：报数量、给 fixDebt，不改队列 ────────────────────────────────
{
  const p = Store.pendingPath()
  mkdirSync(join(p, '..'), { recursive: true })
  const entries = [
    { a: 'aaaaaaaa-1111', b: 'bbbbbbbb-2222', note: '重复', ts: Date.now() - 1000, reason: '节点待入图' },
    { a: 'cccccccc-3333', b: 'dddddddd-4444', note: '', ts: Date.now() - 2000, reason: '星图太慢待重试' },
  ]
  const raw = entries.map((e) => JSON.stringify(e)).join('\n') + '\n'
  writeFileSync(p, raw, 'utf8')
  const before = readFileSync(p, 'utf8')
  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'links' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'pending_links')
  check('E1 队列两条被点名', hit?.evidence?.includes('2') || hit?.detail?.includes('2'), JSON.stringify(hit))
  check('E2 建议 memory_link fixDebt', hit?.suggestedTool === 'memory_link' && hit?.suggestedArgs?.action === 'fixDebt', JSON.stringify(hit?.suggestedArgs))
  check('E3 队列文件一个字节没动', readFileSync(p, 'utf8') === before, `${before.length} 字节`)
  check('E4 建议执行后要复审计', String(hit?.verifyBy ?? '').includes('memory_audit'), hit?.verifyBy ?? '')
}

// ── 五、错边账：压着的跳给出 mute，不替你断 ───────────────────────────────────
{
  const file = Store.neighborSuspectPath(ws)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, JSON.stringify({ v: 1, round: 5, edges: { 'aaaaaaaa|bbbbbbbb': { n: 3, first: 2, last: 5 } } }), 'utf8')
  const before = readFileSync(file, 'utf8')
  const { audit, calls } = cleanState()
  const out = String(await audit.execute({ scope: 'links' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'suspect_edges')
  check('F1 连标三轮的错边被点名', Boolean(hit), JSON.stringify(codesOf(out)))
  check('F2 建议 mute 并带成对 id', hit?.suggestedTool === 'memory_link' && hit?.suggestedArgs?.action === 'mute' && Array.isArray(hit?.suggestedArgs?.pairs) && hit.suggestedArgs.pairs.length === 1, JSON.stringify(hit?.suggestedArgs))
  check('F3 错边账文件一个字节没动', readFileSync(file, 'utf8') === before, `${before.length} 字节`)
  check('F4 审计没有顺手调星图连线', !calls.some((c) => c.name === 'nebula_link'), JSON.stringify(calls.map((c) => c.name)))
}

// ── 六、星图体检：非零才报，空图不报「干净」 ──────────────────────────────────
{
  const { audit } = cleanState({ hygiene: '记忆体检：共 3 项（只诊断，不动任何记忆）\n\n疑似重复（2）\n- [fact] A ↔ B\n\n孤立（1）\n- [fact] C' })
  const out = String(await audit.execute({ scope: 'graph' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'graph_hygiene')
  check('G1 体检 3 项被点名', Boolean(hit) && /3/.test(JSON.stringify(hit)), JSON.stringify(hit))
  check('G2 建议 memory_admin hygiene', hit?.suggestedTool === 'memory_admin' && hit?.suggestedArgs?.action === 'hygiene', JSON.stringify(hit?.suggestedArgs))
  check('G3 报的是只诊断、不改记忆', /只诊断|不改/.test(JSON.stringify(hit)), JSON.stringify(hit))
}
{
  const EMPTY = '记忆体检：星图里还没有节点（图是空的），这次体检等于没算——「0 项」不是「很干净」。等星图建起来（约 12s 一轮巡检）再查一次；记忆本身没受影响。'
  const { audit } = cleanState({ hygiene: EMPTY })
  const out = String(await audit.execute({ scope: 'graph' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'graph_unavailable')
  check('H1 空图被归成「没算」而不是「干净」', Boolean(hit) && /没算/.test(JSON.stringify(hit)), JSON.stringify(jsonOf(out)?.findings ?? []))
  check('H2 空图建议稍后重试而不是动手修', hit?.requiresConfirmation === false && hit?.suggestedArgs?.action === 'hygiene', JSON.stringify(hit?.suggestedArgs))
}

// ── 七、快照：没有快照是风险，不是错误 ────────────────────────────────────────
{
  writeFileSync(join(ws, '.dsh-meow', 'memory.db'), 'fake-db', 'utf8')
  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'snapshot' }, exec))
  const hit = (jsonOf(out)?.findings ?? []).find((x) => x.code === 'snapshot_missing')
  check('I1 无快照时点名风险', Boolean(hit), JSON.stringify(codesOf(out)))
  check('I2 建议 memory_admin snapshot', hit?.suggestedTool === 'memory_admin' && hit?.suggestedArgs?.action === 'snapshot' && hit?.suggestedArgs?.apply === false, JSON.stringify(hit?.suggestedArgs))
  check('I3 轻等级、不需要确认', hit?.severity === 'low' && hit?.requiresConfirmation === false, `${hit?.severity}/${hit?.requiresConfirmation}`)

  const dir = Snapshot.snapshotDir(ws)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'memory-20261210-120000.db'), 'fake', 'utf8')
  const out2 = String(await audit.execute({ scope: 'snapshot' }, exec))
  const still = (jsonOf(out2)?.findings ?? []).some((x) => x.code === 'snapshot_missing')
  check('I4 有快照后不再报缺失', !still, JSON.stringify(codesOf(out2)))
}

// ── 八、scope 与 limit ───────────────────────────────────────────────────────
{
  const { audit, calls } = cleanState({ hygiene: '记忆体检：共 2 项' })
  const out = String(await audit.execute({ scope: 'snapshot' }, exec))
  check('J1 scope=snapshot 不查星图', calls.length === 0, JSON.stringify(calls))
  check('J2 scope=snapshot 不报预算类', !codesOf(out).includes('inject_budget_invalid'), JSON.stringify(codesOf(out)))
  const limited = String(await audit.execute({ scope: 'all', limit: 1 }, exec))
  const f = jsonOf(limited)?.findings
  check('J3 limit=1 最多一条', Array.isArray(f) && f.length <= 1, `${f?.length ?? 'null'} 条`)
}
{
  const { audit } = cleanState({ hygiene: '记忆体检：共 2 项' })
  const noWs = await audit.execute({ scope: 'budget' }, {})
  check('K1 没工作区时不抛错，明确说读不了', /工作区|读不了/.test(String(noWs)), String(noWs).split('\n')[0])
}

// ── 九、密钥域（0.59.4）：已入库的要报，但不许复述正文 ───────────────────────
// 直接建一张最小库来播种：这里考的是「只读扫描看见什么」，不是写入路径；
// 不经过 memory_remember，就不会牵进连线/星图那半条链。
{
  const ws2 = join(tmp, 'ws-secret')
  mkdirSync(join(ws2, '.dsh-meow'), { recursive: true })
  const exec2 = { agent: { session: { header: { cwd: ws2 } } } }
  const KEY = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(ws2, '.dsh-meow', 'memory.db'))
  db.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT)')
  db.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factsecret0001', 'active', `导出脚本里粘进来的 key：${KEY}`)
  db.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factclean00002', 'active', '这条是干净的：没有任何密钥，只是一句普通笔记。')
  db.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factstale0003', 'stale', `旧的 key：${KEY}`)

  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'secret' }, exec2))
  const f = jsonOf(out)?.findings ?? []
  const hits = f.filter((x) => x.code === 'secret_in_memory')
  const hit = hits[0]
  check('L1 库里已有的密钥被点名（active 与 stale 都算）', hits.length === 2, JSON.stringify(f.map((x) => x.code)))
  check('L2 审计不回显密钥原文', !out.includes(KEY) && !out.includes('ABCDEFGHIJ'), out.split('\n')[0])
  check('L3 建议 memory_read 且带完整 id', hit?.suggestedTool === 'memory_read' && typeof hit?.suggestedArgs?.id === 'string' && hit.suggestedArgs.id.length > 8, JSON.stringify(hit?.suggestedArgs))
  check('L4 等级 high，且明说只提示不改正文', hit?.severity === 'high' && /只提示|不动正文/.test(String(hit?.verifyBy)), `${hit?.severity} / ${hit?.verifyBy ?? ''}`)
  check('L5 干净的那条不报', !JSON.stringify(f).includes('factclean00002'), JSON.stringify(f.map((x) => x.evidence)))

  db.exec('DROP TABLE fact')
  db.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT)')
  db.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factclean00004', 'active', '干净')
  db.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factarchived5', 'archived', `已归档：${KEY}`)
  db.close()
  const out2 = String(await audit.execute({ scope: 'secret' }, exec2))
  check('L6 归档条目不报（审计只查还在用的）', (jsonOf(out2)?.findings ?? []).length === 0, JSON.stringify(codesOf(out2)))
  const all3 = String(await audit.execute({ scope: 'all' }, exec2))
  check('L7 scope=all 也带密钥域（不再有旧的脏库）', !(jsonOf(all3)?.findings ?? []).some((x) => x.code === 'secret_in_memory'), JSON.stringify(codesOf(all3)))
}

// ── 十、草稿里的密钥（0.59.5）：第二个落点也要盖住 ───────────────────────────
// 蓝图草稿不在记忆库里（`$DSH_HOME/memory-nebula/nebula.db`），但发布那一刻会写进去；
// 0.59.4 只扫了 memory.db，这一节钉住「侧车也扫、只扫本工作区、已删不扫、不回显」。
// wsD 提到块外：第十一节要拿同一个工作区再扫两轮，验证句柄真的关了。
const wsD = join(tmp, 'ws-draft')
{
  
  mkdirSync(join(wsD, '.dsh-meow'), { recursive: true })
  const execD = { agent: { session: { header: { cwd: wsD } } } }
  const KEY2 = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const nebDir = join(process.env.DSH_HOME, 'memory-nebula')
  mkdirSync(nebDir, { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const nb = new DatabaseSync(join(nebDir, 'nebula.db'))
  nb.exec(`CREATE TABLE blueprints (id TEXT PRIMARY KEY, title TEXT, project TEXT, workspace TEXT, status TEXT, deleted_at INTEGER, created_at INTEGER, updated_at INTEGER);
    CREATE TABLE blueprint_nodes (id TEXT PRIMARY KEY, blueprint_id TEXT, parent_id TEXT, ord INTEGER, title TEXT, content TEXT, level TEXT, importance INTEGER, keywords TEXT, project TEXT, subcategory TEXT, goal TEXT, memory_id TEXT, adopt INTEGER, created_at INTEGER, updated_at INTEGER);`)
  const insBp = nb.prepare(
    'INSERT INTO blueprints (id,title,project,workspace,status,deleted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
  )
  const insNode = nb.prepare(
    'INSERT INTO blueprint_nodes (id,blueprint_id,title,content,memory_id) VALUES (?,?,?,?,?)',
  )
  insBp.run('bp-live', '草稿甲', '', wsD, 'draft', 0, 1, 1)
  insNode.run('node-live-1', 'bp-live', '部署笔记', `里面粘了 token：${KEY2}`, '')
  insBp.run('bp-gone', '已删草稿', '', wsD, 'draft', 17, 1, 1)
  insNode.run('node-gone-1', 'bp-gone', '删掉的', KEY2, '')
  insBp.run('bp-other', '别人的草稿', '', join(tmp, 'ws-other'), 'draft', 0, 1, 1)
  insNode.run('node-other-1', 'bp-other', '别的', KEY2, '')
  insBp.run('bp-title', '标题藏 key', '', wsD, 'draft', 0, 1, 1)
  insNode.run('node-title-1', 'bp-title', `key ${KEY2}`, '正文干净', '')
  insBp.run('bp-adopt', '已采纳', '', wsD, 'draft', 0, 1, 1)
  insNode.run('node-adopt-1', 'bp-adopt', '采纳后的', `token ${KEY2}`, 'factfromdraft01')
  nb.close()

  const { audit } = cleanState()
  const out = String(await audit.execute({ scope: 'secret' }, execD))
  const f = jsonOf(out)?.findings ?? []
  const drafts = f.filter((x) => x.code === 'secret_in_draft')
  const ev = drafts.map((x) => x.evidence)
  check('M1 草稿里的密钥被点名：正文两条 + 标题一条', drafts.length === 3, JSON.stringify(ev))
  check('M2 审计不回显草稿里的密钥', !out.includes(KEY2) && !out.includes('ABCDEFGHIJ'), out.split('\n')[0])
  check(
    'M3 已删草稿与别的工作区不报',
    !ev.some((x) => x.includes('node-gone-1') || x.includes('node-other-1')),
    JSON.stringify(ev),
  )
  check(
    'M4 草稿建议不改正文：未采纳的不给工具、已采纳的指向 memory_read',
    drafts.find((x) => x.evidence.includes('node-live-1'))?.suggestedTool === '' &&
      drafts.find((x) => x.evidence.includes('node-adopt-1'))?.suggestedTool === 'memory_read' &&
      drafts.find((x) => x.evidence.includes('node-adopt-1'))?.suggestedArgs?.id === 'factfromdraft01',
    JSON.stringify(drafts.map((x) => `${x.evidence} → ${x.suggestedTool ?? '无'}`)),
  )
  check(
    'M5 等级 medium，且说明「发布后才进记忆库」',
    drafts.every((x) => x.severity === 'medium') && /发布/.test(String(drafts[0]?.detail)),
    `${drafts[0]?.severity} / ${drafts[0]?.detail}`,
  )
}

// ── 十一、扫完要关句柄（0.59.6）：句柄留到进程死，Windows 上文件就改不了名 ──────
// 两个 secret 域都是 openReadOnly 直接开库；漏一次 close 不会当场报错，只会让这个库在
// 插件整个生命周期里被钉住（改不了名、删不掉、WAL 回收不了）。这一节钉三件事：
// ① 代码里只许走 withReadOnly（它自带 finally）；② 那条 finally 真的 close；
// ③ 跑完两次后文件能改名——Windows 是唯一能证明这件事的平台，其它平台这条恒过（条数才不随机器变）。
{
  const src = readFileSync(join(root, 'lib/macro/defs/audit.js'), 'utf8')
  check(
    'N1 审计不再裸开只读库：一律走 withReadOnly',
    !/openReadOnly\s*\(/.test(src) && /withReadOnly\s*\(/.test(src),
    (src.match(/openReadOnly\s*\(/g) || []).length + ' 处裸调用',
  )
  const snap = readFileSync(join(root, 'lib/macro/snapshot.js'), 'utf8')
  const body = snap.slice(snap.indexOf('export function withReadOnly'))
  check(
    'N2 withReadOnly 用 finally 关库（不是"记得在每个出口关"）',
    /try\s*\{[\s\S]*?\}\s*finally\s*\{[\s\S]*?\.close\(\)/.test(body.slice(0, body.indexOf('\n}\n') + 3)),
    'finally 缺失时这里读不到 close()',
  )

  const nebFile = join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db')
  // N3 要一个**真的存在** memory.db 的工作区：草稿那一节（wsD）没有建库。
  const wsH = join(tmp, 'ws-handle')
  mkdirSync(join(wsH, '.dsh-meow'), { recursive: true })
  const wsFile = join(wsH, '.dsh-meow', 'memory.db')
  const hdb = new (await import('node:sqlite')).DatabaseSync(wsFile)
  hdb.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT)')
  hdb.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('facthandle001', 'active', '普通正文')
  hdb.close()

  const execH = { agent: { session: { header: { cwd: wsH } } } }
  const run = async () => String(await cleanState().audit.execute({ scope: 'secret' }, execH))
  await run()
  await run()

  const renameBack = (file) => {
    renameSync(file, `${file}.moved`)
    renameSync(`${file}.moved`, file)
  }
  let nebOk = true
  let memOk = true
  let why = ''
  try {
    renameBack(nebFile)
  } catch (err) {
    nebOk = false
    why += `侧车：${String(err?.message ?? err)}`
  }
  try {
    renameBack(wsFile)
  } catch (err) {
    memOk = false
    why += ` 记忆库：${String(err?.message ?? err)}`
  }
  // 非 win32 上「打开着的文件也能改名」，这条判据在那边恒过——但照样跑、照样记一条，
  // 断言数才不随机器变（0.59.2 的教训）。
  const platformNote = process.platform === 'win32' ? 'win32 实测' : '非 win32 恒过（POSIX 允许改名）'
  check('N3 扫两轮后侧车库能改名（句柄已释放）', nebOk, nebOk ? platformNote : why)
  check('N4 扫两轮后记忆库能改名（句柄已释放）', memOk, memOk ? platformNote : why)
}

// ── 十二、上限要出声（0.59.7）：库比上限大时，「0 条」不能冒充「全库干净」 ─────
// 两个 secret 域都是 `LIMIT 2000`。超限时后面的条目根本没看，回执却跟「扫干净了」
// 长得一样。这一节钉四件事：① 超限补 secret_scan_truncated 并写清没看几条；
// ② 截断不吞命中（前 2000 条里的密钥照样报）；③ 没超限时不许出现这条；
// ④ 草稿侧也出声，且说清那是草稿。
{
  const wsCap = join(tmp, 'ws-cap')
  mkdirSync(join(wsCap, '.dsh-meow'), { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const CAP_KEY = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const cap = new DatabaseSync(join(wsCap, '.dsh-meow', 'memory.db'))
  cap.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT)')
  const insCap = cap.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)')
  cap.exec('BEGIN')
  insCap.run('factcaptured0', 'active', `第一行就有 key：${CAP_KEY}`)
  for (let i = 0; i < 2005; i += 1) insCap.run(`factcap${String(i).padStart(6, '0')}`, 'active', '干净的正文')
  cap.exec('COMMIT')
  cap.close()

  const neb = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  neb
    .prepare(
      'INSERT INTO blueprints (id,title,project,workspace,status,deleted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
    )
    .run('bp-cap', '超限草稿', '', wsCap, 'draft', 0, 1, 1)
  const insNodeCap = neb.prepare(
    'INSERT INTO blueprint_nodes (id,blueprint_id,title,content,memory_id) VALUES (?,?,?,?,?)',
  )
  neb.exec('BEGIN')
  for (let i = 0; i < 2003; i += 1) insNodeCap.run(`nodecap${String(i).padStart(6, '0')}`, 'bp-cap', '', '干净草稿', '')
  neb.exec('COMMIT')
  neb.close()

  const execCap = { agent: { session: { header: { cwd: wsCap } } } }
  const { audit } = cleanState()
  const outCap = String(await audit.execute({ scope: 'secret' }, execCap))
  const fc = jsonOf(outCap)?.findings ?? []
  const memCap = fc.find((x) => x.code === 'secret_scan_truncated' && /记忆库/.test(String(x.detail)))
  const draftCap = fc.find((x) => x.code === 'secret_scan_truncated' && /草稿/.test(String(x.detail)))
  check(
    'O1 记忆库超上限时补一条「没看完」，并写清没看几条',
    Boolean(memCap) && /未看 6 条/.test(String(memCap?.evidence)),
    JSON.stringify(fc.map((x) => `${x.code}·${x.evidence}`)),
  )
  check(
    'O2 截断不吞命中：上限内的密钥照样报',
    fc.some((x) => x.code === 'secret_in_memory' && x.evidence.startsWith('factcaptured0 ')),
    JSON.stringify(fc.map((x) => x.code)),
  )
  check(
    'O3 草稿侧也出声，且说清是蓝图草稿（未看 3 条）',
    Boolean(draftCap) && /未看 3 条/.test(String(draftCap?.evidence)) && draftCap?.severity === 'low',
    `${draftCap?.detail ?? '缺'}`,
  )

  const wsSmall = join(tmp, 'ws-small')
  mkdirSync(join(wsSmall, '.dsh-meow'), { recursive: true })
  const small = new DatabaseSync(join(wsSmall, '.dsh-meow', 'memory.db'))
  small.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT)')
  small.prepare('INSERT INTO fact (id, status, content) VALUES (?, ?, ?)').run('factsmall0001', 'active', '干净')
  small.close()
  const outSmall = String(
    await audit.execute({ scope: 'secret' }, { agent: { session: { header: { cwd: wsSmall } } } }),
  )
  check(
    'O4 没超上限时不许出现截断提示',
    !(jsonOf(outSmall)?.findings ?? []).some((x) => x.code === 'secret_scan_truncated'),
    JSON.stringify((jsonOf(outSmall)?.findings ?? []).map((x) => x.code)),
  )
}

// ── 十三、上限之内先看最新的（0.59.8）：切一段要切得有道理 ───────────────────
// 只来得及看 2000 条时，按 rowid 随便切一段没有意义；按 updated_at 倒序至少保证
// 「刚写进来的都看过，没看的都是更早的」。这三条钉住顺序真的生效——旧两条带密钥、
// 且**先插入**（rowid 在前），如果 ORDER BY 失效退回原顺序，它们必然被扫到、判据转红。
{
  const wsOrder = join(tmp, 'ws-order')
  mkdirSync(join(wsOrder, '.dsh-meow'), { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const KEY_OLD = 'AKIAIOSFODNN7EXAMPLE'
  const KEY_NEW = 'ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const ord = new DatabaseSync(join(wsOrder, '.dsh-meow', 'memory.db'))
  ord.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT, updated_at INTEGER)')
  const insOrd = ord.prepare('INSERT INTO fact (id, status, content, updated_at) VALUES (?, ?, ?, ?)')
  ord.exec('BEGIN')
  insOrd.run('factold0001', 'active', `最旧的一条：${KEY_OLD}`, 1)
  insOrd.run('factold0002', 'active', `次旧的一条：${KEY_OLD}`, 2)
  for (let i = 0; i < 2000; i += 1) insOrd.run(`factnew${String(i).padStart(4, '0')}`, 'active', '干净的正文', 100 + i)
  insOrd.run('factnewest99', 'active', `最新的一条：${KEY_NEW}`, 9999)
  ord.exec('COMMIT')
  ord.close()

  const neb2 = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  neb2
    .prepare(
      'INSERT INTO blueprints (id,title,project,workspace,status,deleted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
    )
    .run('bp-order', '顺序草稿', '', wsOrder, 'draft', 0, 1, 1)
  const insNodeOrd = neb2.prepare(
    'INSERT INTO blueprint_nodes (id,blueprint_id,title,content,memory_id,updated_at) VALUES (?,?,?,?,?,?)',
  )
  neb2.exec('BEGIN')
  insNodeOrd.run('nodeold0001', 'bp-order', '', `旧草稿：${KEY_OLD}`, '', 1)
  insNodeOrd.run('nodeold0002', 'bp-order', '', `旧草稿：${KEY_OLD}`, '', 2)
  for (let i = 0; i < 2000; i += 1) insNodeOrd.run(`nodenew${String(i).padStart(4, '0')}`, 'bp-order', '', '干净草稿', '', 100 + i)
  neb2.exec('COMMIT')
  neb2.close()

  const { audit } = cleanState()
  const outOrder = String(
    await audit.execute({ scope: 'secret' }, { agent: { session: { header: { cwd: wsOrder } } } }),
  )
  const fo = jsonOf(outOrder)?.findings ?? []
  const ids = fo.map((x) => `${x.code}·${x.evidence}`)
  check(
    'P1 上限之内先看最新的：最旧两条（带密钥）不在回执里',
    !fo.some((x) => /factold000[12]/.test(String(x.evidence))),
    JSON.stringify(ids),
  )
  check(
    'P2 最新那条的密钥照样报（不是整层跳过）',
    fo.some((x) => x.code === 'secret_in_memory' && /factnewest99/.test(String(x.evidence))),
    JSON.stringify(ids),
  )
  check(
    'P3 草稿侧也按更新切：最旧两条不报、未看 2 条',
    !fo.some((x) => /nodeold000[12]/.test(String(x.evidence))) &&
      fo.some((x) => x.code === 'secret_scan_truncated' && /草稿/.test(String(x.detail)) && /未看 2 条/.test(String(x.evidence))),
    JSON.stringify(ids),
  )
}

// ── 十四、没轮到的那一半落在哪些项目（0.59.9）：截断要说得出「该先看哪儿」 ──
// 只说「还有 6 条没看」还是要人去翻；把没看的那部分按项目数一遍，才知道先查哪儿。
// 这两条钉住分布是按「同一条 ORDER BY 的补集」算的，不是拿全库分组糊弄。
{
  const wsHot = join(tmp, 'ws-hot')
  mkdirSync(join(wsHot, '.dsh-meow'), { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const hotdb = new DatabaseSync(join(wsHot, '.dsh-meow', 'memory.db'))
  hotdb.exec(
    'CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT, updated_at INTEGER, project TEXT)',
  )
  const insHot = hotdb.prepare(
    'INSERT INTO fact (id, status, content, updated_at, project) VALUES (?, ?, ?, ?, ?)',
  )
  hotdb.exec('BEGIN')
  for (let i = 0; i < 2000; i += 1) {
    insHot.run(`factseen${String(i).padStart(4, '0')}`, 'active', '干净', 100 + i, 'seen-proj')
  }
  insHot.run('factunseen1', 'active', '干净', 1, 'projA')
  insHot.run('factunseen2', 'active', '干净', 2, 'projA')
  insHot.run('factunseen3', 'active', '干净', 3, 'projA')
  insHot.run('factunseen4', 'active', '干净', 4, 'projA')
  insHot.run('factunseen5', 'active', '干净', 5, '')
  insHot.run('factunseen6', 'active', '干净', 6, '')
  hotdb.exec('COMMIT')
  hotdb.close()

  const neb3 = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  const insBp = neb3.prepare(
    'INSERT INTO blueprints (id,title,project,workspace,status,deleted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
  )
  insBp.run('bp-hota', '热点草稿A', 'projA', wsHot, 'draft', 0, 1, 1)
  insBp.run('bp-hotb', '热点草稿B', 'projB', wsHot, 'draft', 0, 1, 1)
  const insNodeHot = neb3.prepare(
    'INSERT INTO blueprint_nodes (id,blueprint_id,title,content,memory_id,updated_at) VALUES (?,?,?,?,?,?)',
  )
  neb3.exec('BEGIN')
  for (let i = 0; i < 2000; i += 1) {
    insNodeHot.run(`nodehotseen${String(i).padStart(4, '0')}`, 'bp-hotb', '', '干净草稿', '', 100 + i)
  }
  for (let i = 1; i <= 4; i += 1) insNodeHot.run(`nodehotunseen${i}`, 'bp-hota', '', '干净草稿', '', i)
  neb3.exec('COMMIT')
  neb3.close()

  const { audit } = cleanState()
  const outHot = String(
    await audit.execute({ scope: 'secret' }, { agent: { session: { header: { cwd: wsHot } } } }),
  )
  const fh = jsonOf(outHot)?.findings ?? []
  const memHot = fh.find((x) => x.code === 'secret_scan_truncated' && /记忆库/.test(String(x.detail)))
  const draftHot = fh.find((x) => x.code === 'secret_scan_truncated' && /草稿/.test(String(x.detail)))
  check(
    'Q1 记忆库截断说清没看的那几条分属哪些项目',
    /未看 6 条/.test(String(memHot?.evidence)) &&
      /projA 4/.test(String(memHot?.evidence)) &&
      /未归属 2/.test(String(memHot?.evidence)),
    String(memHot?.evidence),
  )
  check(
    'Q2 草稿截断同样按项目数（项目名取自蓝图，不是节点）',
    /未看 4 条/.test(String(draftHot?.evidence)) && /projA 4/.test(String(draftHot?.evidence)),
    String(draftHot?.evidence),
  )
}

// ── 十五、命中太多也要有账（0.59.10）：被 limit 挤掉的命中不许从总数里消失 ──
// 0.59.7 只给「扫描上限」出声；命中条数自己撞到 limit 时，多出来的那几条此前直接丢掉、
// 连「共 N 项」都不算，读起来像「只有这么多」。这里钉住：丢掉几条要明写几条。
{
  const mkKey = (i) => `sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ01234${String(i).padStart(4, '0')}`
  const wsCap2 = join(tmp, 'ws-hitcap')
  mkdirSync(join(wsCap2, '.dsh-meow'), { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const capdb = new DatabaseSync(join(wsCap2, '.dsh-meow', 'memory.db'))
  capdb.exec('CREATE TABLE fact (id TEXT PRIMARY KEY, status TEXT, content TEXT, updated_at INTEGER, project TEXT)')
  const insCap = capdb.prepare('INSERT INTO fact (id, status, content, updated_at, project) VALUES (?, ?, ?, ?, ?)')
  capdb.exec('BEGIN')
  for (let i = 1; i <= 30; i += 1) {
    insCap.run(`factcap${String(i).padStart(4, '0')}`, 'active', `导出脚本里粘进来的 key：${mkKey(i)}`, i, 'projCap')
  }
  capdb.exec('COMMIT')
  capdb.close()

  const { audit } = cleanState()
  const outCap = String(await audit.execute({ scope: 'secret', limit: 5 }, { agent: { session: { header: { cwd: wsCap2 } } } }))
  const fcap = jsonOf(outCap)?.findings ?? []
  const capped = fcap.find((x) => x.code === 'secret_hits_capped')
  const hitsCap = fcap.filter((x) => x.code === 'secret_in_memory')
  check(
    'R1 命中超过 limit 时明写「未列几条」，且已列条数真的让了位',
    /命中 30 条/.test(String(capped?.evidence)) &&
      /已列 4 条/.test(String(capped?.evidence)) &&
      /未列 26 条/.test(String(capped?.evidence)) &&
      hitsCap.length === 4,
    `${String(capped?.evidence)}｜实际列出 ${hitsCap.length} 条`,
  )
  const outBig = String(await audit.execute({ scope: 'secret', limit: 50 }, { agent: { session: { header: { cwd: wsCap2 } } } }))
  const fbig = jsonOf(outBig)?.findings ?? []
  check(
    'R2 limit 够大时这条消失，30 条全部列出',
    !fbig.some((x) => x.code === 'secret_hits_capped') && fbig.filter((x) => x.code === 'secret_in_memory').length === 30,
    JSON.stringify(fbig.map((x) => x.code)),
  )

  // 草稿侧同一条规则：项目名取自蓝图，节点本身不带项目。
  const wsCapDraft = join(tmp, 'ws-hitcap-draft')
  mkdirSync(join(wsCapDraft, '.dsh-meow'), { recursive: true })
  const neb4 = new DatabaseSync(join(process.env.DSH_HOME, 'memory-nebula', 'nebula.db'))
  neb4
    .prepare('INSERT INTO blueprints (id,title,project,workspace,status,deleted_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run('bp-hitcap', '命中草稿', 'projDraft', wsCapDraft, 'draft', 0, 1, 1)
  const insNodeCap = neb4.prepare('INSERT INTO blueprint_nodes (id,blueprint_id,title,content,memory_id,updated_at) VALUES (?,?,?,?,?,?)')
  neb4.exec('BEGIN')
  for (let i = 1; i <= 30; i += 1) {
    insNodeCap.run(`nodecap${String(i).padStart(4, '0')}`, 'bp-hitcap', '', `草稿里贴进来的 key：${mkKey(i)}`, '', i)
  }
  neb4.exec('COMMIT')
  neb4.close()
  const outCapD = String(await audit.execute({ scope: 'secret', limit: 5 }, { agent: { session: { header: { cwd: wsCapDraft } } } }))
  const fcapD = jsonOf(outCapD)?.findings ?? []
  const cappedD = fcapD.find((x) => x.code === 'secret_hits_capped')
  check(
    'R3 草稿侧同样明写未列条数（不按蓝图折叠、不静默丢）',
    /命中 30 条/.test(String(cappedD?.evidence)) && /未列 26 条/.test(String(cappedD?.evidence)),
    String(cappedD?.evidence),
  )
}

console.log(`\n${pass} pass / ${fail} fail`)
if (fail > 0) process.exitCode = 1
