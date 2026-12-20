/**
 * [0.51.12 · W6 / F15] 高频问句预计算页的探针。
 *
 * 钉的是 PLAN §F15 的验收：
 *   ① 同一问句 30 天内问满 3 次后，下一次直接返回缓存，且回执带 `cached`；
 *   ② 缓存里是命中 id 序列，不是整段正文；
 *   ③ 命中条目一改（updated_at 变）/ 一归档，同一问句立刻不再带 `cached`；
 *   ④ `dream` 封存一轮后，同一问句也不再带 `cached`；
 *   ⑤ `precomputed` 默认关，关着时一条都不缓存。
 *
 * 这里用真 MemoryDb + 桩 flow 跑真 `createSearch`：缓存必须从生产出口长出来，
 * 不能只测一个孤立函数。桩 flow 的本地检索固定返回两条，方便核对命中序列。
 */
import { mkdtempSync, readFileSync, rmSync, existsSync, readdirSync, writeFileSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let pass = 0
let fail = 0
const failures = []
function check(name, ok, detail = '') {
  if (ok) {
    pass += 1
    console.log(`PASS ${name}${detail === '' ? '' : `  ${detail}`}`)
  } else {
    fail += 1
    failures.push(name)
    console.log(`FAIL ${name}${detail === '' ? '' : `  ${detail}`}`)
  }
}

const sandboxHome = mkdtempSync(join(tmpdir(), 'dsh-precomputed-'))
process.env.DSH_HOME = sandboxHome
const workspace = join(sandboxHome, 'workspace')
const meowDir = '.dsh-meow'
const ID1 = 'pc000001aaaaaaaaaaaaaaaaaaaaaaaaaaa'
const ID2 = 'pc000002aaaaaaaaaaaaaaaaaaaaaaaaaaa'
const BODY1 = '缓存探针正文一：这条只用来验证命中序列，不写进缓存。'
const BODY2 = '缓存探针正文二：另一条命中。'

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { macroHome } = await import(pathToFileURL(join(root, 'lib', 'macro', 'store.js')).href)
const { createSearch } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'search.js')).href)
const cacheFile = join(macroHome(), 'precomputed.json')

const db = Meow.getDb(workspace, meowDir)
db.insert({ id: ID1, level: 'fact', content: BODY1, keywords: ['缓存', '预计算'], importance: 3, status: 'active' })
db.insert({ id: ID2, level: 'fact', content: BODY2, keywords: ['缓存', '预计算'], importance: 2, status: 'active' })

const exec = {
  agent: { session: { header: { cwd: workspace } } },
  visibility: { hidden: null },
}

let localCalls = 0
let abstractEcho = false
let graphAnswer = ''
let graphCalls = 0
const flow = {
  async flushLinks() {},
  async call(tool, args) {
    if (tool !== 'memory_search') throw new Error(`unexpected call: ${tool}`)
    localCalls += 1
    const tag = abstractEcho ? (args.abstract === false ? '【未摘要】' : '【已摘要】') : ''
    return {
      text: `命中两条${tag}：\n- ${ID1.slice(0, 8)} ${BODY1}\n- ${ID2.slice(0, 8)} ${BODY2}`,
      value: { hits: [{ id: ID1, level: 'fact' }, { id: ID2, level: 'fact' }] },
    }
  },
  async tryCall(tool) {
    if (tool === 'nebula_recall') {
      graphCalls += 1
      if (graphAnswer !== '') return { entry: true, text: graphAnswer }
      return { entry: null, text: '' }
    }
    if (tool === 'nebula_bridge') return { entry: null, text: '' }
    throw new Error(`unexpected tryCall: ${tool}`)
  },
}

function toolWith(precomputed, extra = {}, states = {}) {
  return createSearch({
    flow,
    config: { precomputed, ...extra },
    meowDir: () => meowDir,
    rerankState: states.rerankState ?? (() => null),
    denseState: states.denseState ?? (() => null),
  })
}

async function ask(tool, extra = {}) {
  return tool.execute({ query: '缓存问句', expand: false, ...extra }, exec)
}

// ── P0 默认关：问四次，一条都不缓存 ───────────────────────────────
{
  const tool = toolWith('off')
  localCalls = 0
  const texts = []
  for (let i = 0; i < 4; i += 1) texts.push(await ask(tool))
  check('P0a precomputed=off 时四次都走真检索', localCalls === 4, `calls=${localCalls}`)
  check('P0b precomputed=off 时回执从不带 cached', texts.every((t) => !t.includes('cached')))
  check('P0c precomputed=off 时没有缓存文件', !existsSync(cacheFile), cacheFile)
}

// ── P1 问满三次后，第四次直接返回缓存 ─────────────────────────────
{
  const tool = toolWith('on')
  localCalls = 0
  const first = await ask(tool)
  const second = await ask(tool)
  const third = await ask(tool)
  check('P1a 前三次都走真检索', localCalls === 3 && [first, second, third].every((t) => !t.includes('cached')), `calls=${localCalls}`)

  const fourth = await ask(tool)
  check('P1b 第四次命中缓存且带 cached', fourth.includes('cached'), fourth.slice(0, 120))
  check('P1c 第四次没有再打检索', localCalls === 3, `calls=${localCalls}`)
  check('P1d 缓存回执保留同一条命中序列', fourth.includes(ID1.slice(0, 8)) && fourth.includes(ID2.slice(0, 8)))

  const raw = existsSync(cacheFile) ? readFileSync(cacheFile, 'utf8') : ''
  check('P1e 缓存文件存在', raw.length > 0, cacheFile)
  check('P1f 缓存同时记命中 id 与回执正文', raw.includes(ID1) && raw.includes('缓存探针正文一'))
}

// ── P7 库里新写一条：旧缓存必须立刻作废（P54）────────────────────
{
  const tool = toolWith('on')
  const before = localCalls
  db.insert({ id: 'pc000003aaaaaaaaaaaaaaaaaaaaaaaaaaa', level: 'fact', content: '缓存探针新增：部署窗口改到凌晨四点。', keywords: ['缓存', '新增'], importance: 2, status: 'active' })
  const after = await ask(tool)
  check('P7a 新写一条之后不再返回旧缓存', !after.includes('cached'), after.slice(0, 120))
  check('P7b 失效后确实重查了一次', localCalls === before + 1, `calls=${localCalls}`)
  const raw = existsSync(cacheFile) ? readFileSync(cacheFile, 'utf8') : ''
  // 失效后同一问句又问了一次，会立刻按新库重新攒一份缓存：正文重新出现是对的，
  // 要验的是这一份记下了库的写水位（老口径的条目没有这两项，下次读到时判不出来）。
  const again = raw === '' ? {} : JSON.parse(raw).entries ?? {}
  const fresh = Object.values(again).find((one) => one?.q === '缓存问句') ?? null
  check('P7c 重建的缓存记下了条数与写水位', Number.isFinite(Number(fresh?.lib_count)) && Number.isFinite(Number(fresh?.lib_at)) && Number(fresh?.lib_count) > 0, JSON.stringify(fresh?.lib_count ?? null))
}

// ── P2 不同参数不能串用同一份缓存 ─────────────────────────────────
{
  const tool = toolWith('on')
  const before = localCalls
  const other = await ask(tool, { k: 3 })
  check('P2a 只改 k 就重新检索', localCalls === before + 1 && !other.includes('cached'), `calls=${localCalls}`)
}

// ── P3 命中条目一改，缓存立刻失效 ─────────────────────────────────
{
  const tool = toolWith('on')
  db.update('fact', ID1, { content: `${BODY1}（改过）` })
  const before = localCalls
  const changed = await ask(tool)
  check('P3a 命中条目更新后不再带 cached', !changed.includes('cached'), changed.slice(0, 120))
  check('P3b 失效后确实重查了一次', localCalls === before + 1, `calls=${localCalls}`)

  const again = await ask(tool)
  check('P3c 失效后重新攒出的缓存可以再次命中', again.includes('cached'), again.slice(0, 120))
}

// ── P4 命中条目归档，缓存也失效 ───────────────────────────────────
{
  const tool = toolWith('on')
  db.update('fact', ID2, { status: 'archived' })
  const before = localCalls
  const archived = await ask(tool)
  check('P4a 命中条目归档后不再带 cached', !archived.includes('cached'), archived.slice(0, 120))
  check('P4b 归档失效后确实重查了一次', localCalls === before + 1, `calls=${localCalls}`)
}

// ── P5 dream 封存一轮，缓存失效 ───────────────────────────────────
{
  const tool = toolWith('on')
  db.update('fact', ID2, { status: 'active' })
  // 归档那次没有存成缓存（有一条不在 active），恢复后第一次会重新攒，第二次才命中。
  const warm = await ask(tool)
  const warmAgain = await ask(tool)
  check('P5a dream 前缓存是活的', warmAgain.includes('cached'), warmAgain.slice(0, 120))

  await new Promise((resolve) => setTimeout(resolve, 5))
  db.logDream('probe dream', {}, '')
  const before = localCalls
  const dreamed = await ask(tool)
  check('P5b dream 封存后不再带 cached', !dreamed.includes('cached'), dreamed.slice(0, 120))
  check('P5c dream 失效后确实重查了一次', localCalls === before + 1, `calls=${localCalls}`)
}

// ── P6 空命中不写缓存 ─────────────────────────────────────────────
{
  const tool = toolWith('on')
  // 换一个查不到的词：桩 flow 仍然会回两条，所以这里只验证「命中 id 为空」的路径由实现侧跳过。
  // 用一个空的 hits 桩单独跑一次，避免把「有命中但不该缓存」与「空命中」混为一谈。
  const emptyFlow = {
    async flushLinks() {},
    async call() {
      return { text: '没有找到匹配的记忆。', value: { hits: [] } }
    },
    async tryCall() {
      return { entry: null, text: '' }
    },
  }
  const emptyTool = createSearch({ flow: emptyFlow, config: { precomputed: 'on' }, meowDir: () => meowDir })
  for (let i = 0; i < 4; i += 1) await emptyTool.execute({ query: '空命中问句', expand: false }, exec)
  const raw = existsSync(cacheFile) ? readFileSync(cacheFile, 'utf8') : ''
  let entries = {}
  try {
    entries = JSON.parse(raw).entries ?? {}
  } catch {}
  check('P6a 空命中不写缓存', !Object.values(entries).some((one) => one?.q === '空命中问句'), JSON.stringify(Object.keys(entries)))
}

// ── P7 命中超过缓存上限：整条不缓存，避免只校验前 N 个 id ─────────
{
  const many = Array.from({ length: 25 }, (_, i) => `pc7${String(i).padStart(2, '0')}${'b'.repeat(29)}`)
  for (const [i, id] of many.entries()) {
    db.insert({ id, level: 'fact', content: `宽命中正文 ${i}`, keywords: ['宽命中', '预计算'], importance: 1, status: 'active' })
  }
  let wideCalls = 0
  const wideFlow = {
    async flushLinks() {},
    async call() {
      wideCalls += 1
      return {
        text: `宽命中 ${many.length} 条`,
        value: { hits: many.map((id) => ({ id, level: 'fact' })) },
      }
    },
    async tryCall() {
      return { entry: null, text: '' }
    },
  }
  const wideTool = createSearch({ flow: wideFlow, config: { precomputed: 'on' }, meowDir: () => meowDir })
  const texts = []
  for (let i = 0; i < 4; i += 1) {
    texts.push(await wideTool.execute({ query: '宽命中问句', expand: false }, exec))
  }
  check(
    'P7 命中超过缓存上限时整条不缓存（第四次仍真检索）',
    wideCalls === 4 && !texts[3].includes('cached'),
    `calls=${wideCalls}`
  )
}

// ── P391 缓存必须随到期状态失效（2026-12-16） ─────────────────────
// 到期记在 memory_expiry 旁表，不碰七层行的 updated_at；时间自然跨过到期日也不会改库。
// 只校验行 updated_at 与库写水位，会把过期前/过期的旧排序和旧尾注一直返回到 30 天窗口结束。
{
  const E = await import(pathToFileURL(join(root, 'lib', 'macro', 'expiry.js')).href)
  const tool = toolWith('on')
  const qA = 'P391 过期状态变化问句'
  const qB = 'P391 时间跨过到期日问句'
  const DAY = 24 * 60 * 60 * 1000

  const beforeWarmA = localCalls
  for (let i = 0; i < 3; i += 1) await ask(tool, { query: qA })
  const warmA = await ask(tool, { query: qA })
  check('P391a 预热后第四次命中缓存', warmA.includes('cached') && localCalls === beforeWarmA + 3, `calls=+${localCalls - beforeWarmA}`)

  const updatedBefore = Number(db.findById(ID1)?.row?.updated_at ?? 0)
  const past = Date.now() - DAY
  E.saveExpiry({ workspace, dir: meowDir, id: ID1, at: past, hint: 'P391 过期', source: 'explicit' })
  const updatedAfter = Number(db.findById(ID1)?.row?.updated_at ?? 0)
  const beforeChange = localCalls
  const afterChange = await ask(tool, { query: qA })
  check('P391b 只改到期旁表也会让缓存失效', !afterChange.includes('cached'), afterChange.slice(0, 140))
  check('P391c 失效后确实重查了一次', localCalls === beforeChange + 1 && updatedBefore === updatedAfter, `calls=+${localCalls - beforeChange} updated=${updatedBefore}/${updatedAfter}`)

  const rawAfter = existsSync(cacheFile) ? readFileSync(cacheFile, 'utf8') : ''
  let freshA = null
  try {
    freshA = Object.values(JSON.parse(rawAfter)?.entries ?? {}).find((one) => one?.q === qA) ?? null
  } catch {}
  const hitA = Array.isArray(freshA?.hits) ? freshA.hits.find((one) => one?.id === ID1) ?? null : null
  check('P391d 重建缓存记下该命中的到期时间与当时状态', Number(hitA?.expiry_at ?? 0) === past && hitA?.expiry_expired === true, JSON.stringify(hitA))

  const future = Date.now() + 2 * DAY
  E.saveExpiry({ workspace, dir: meowDir, id: ID1, at: future, hint: 'P391 未来', source: 'explicit' })
  const beforeWarmB = localCalls
  for (let i = 0; i < 3; i += 1) await ask(tool, { query: qB })
  const warmB = await ask(tool, { query: qB })
  check('P391e 未过期状态下预热后命中缓存', warmB.includes('cached') && localCalls === beforeWarmB + 3, `calls=+${localCalls - beforeWarmB}`)

  const realNow = Date.now
  const beforeCross = localCalls
  let afterCross = ''
  try {
    Date.now = () => future + DAY
    afterCross = await ask(tool, { query: qB })
  } finally {
    Date.now = realNow
  }
  check('P391f 时间跨过到期日（旁表没动）缓存也失效', !afterCross.includes('cached'), afterCross.slice(0, 140))
  check('P391g 跨日失效后确实重查了一次', localCalls === beforeCross + 1, `calls=+${localCalls - beforeCross}`)
  E.clearExpiry({ workspace, dir: meowDir, id: ID1 })
}

// ── P393 预计算缓存键必须随检索配置分开（2026-12-16） ──────────────
// 同一问句在不同配置（multiQuery / expiry / topicPages / evidenceCount）下
// 回执正文本来不同；键里没有配置，就会把旧配置的正文与过期尾注当成新配置的答案。
{
  const P393 = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const E393 = await import(pathToFileURL(join(root, 'lib', 'macro', 'expiry.js')).href)
  const q393 = { query: 'P393 配置切换问句', expand: false }
  const cfg = (extra) => ({ precomputed: 'on', ...extra })
  const k393 = (extra) => P393.precomputedKey(q393, workspace, '', cfg(extra)).key
  check('P393a 键区分 multiQuery 配置', k393({ multiQuery: 'conservative' }) !== k393({ multiQuery: 'off' }))
  check('P393b 键区分 expiry 配置', k393({ expiry: true }) !== k393({ expiry: false }))
  check('P393c 键区分 topicPages 配置', k393({ topicPages: 'on' }) !== k393({ topicPages: 'off' }))
  check('P393d 键区分 evidenceCount 配置', k393({ evidenceCount: true }) !== k393({ evidenceCount: false }))
  check('P393e 同配置键稳定', k393({ expiry: true, multiQuery: 'conservative' }) === k393({ expiry: true, multiQuery: 'conservative' }))

  E393.saveExpiry({ workspace, dir: meowDir, id: ID1, at: Date.now() - 86400000, hint: 'P393 过期', source: 'explicit' })
  const tool393Off = toolWith('on', { expiry: false })
  const flowBefore = localCalls
  for (let i = 0; i < 3; i += 1) await ask(tool393Off, { query: 'P393 配置切换端到端' })
  const cachedOff = await ask(tool393Off, { query: 'P393 配置切换端到端' })
  check('P393f expiry=false 预热三次后命中缓存', cachedOff.includes('cached') && localCalls === flowBefore + 3, `calls=+${localCalls - flowBefore}`)

  const tool393On = toolWith('on', { expiry: true })
  const flowBeforeOn = localCalls
  const gotOn = await ask(tool393On, { query: 'P393 配置切换端到端' })
  check('P393g 切到 expiry=true 后不复用旧配置缓存', !gotOn.includes('cached'), gotOn.slice(0, 160))
  check('P393h 切到 expiry=true 后真查并带过期提醒', localCalls === flowBeforeOn + 1 && gotOn.includes('⏳ 过期提醒'), `calls=+${localCalls - flowBeforeOn} body=${gotOn.slice(0, 200)}`)
  E393.clearExpiry({ workspace, dir: meowDir, id: ID1 })
}

// ── P394 缓存正文不固化按次提示（2026-12-16）──────────────────────────
{
  const q394r = 'P394 重排恢复缓存问句'
  let rr394 = { enabled: true, runtime: 'ready', modelReady: true, engineError: 'P394 引擎侧报错' }
  const tool394r = toolWith('on', {}, { rerankState: () => rr394 })
  const before394r = localCalls
  for (let i = 0; i < 3; i += 1) await ask(tool394r, { query: q394r })
  const cached394r = await ask(tool394r, { query: q394r })
  check('P394a 重排故障时预热后第四次命中缓存并带降级提示', cached394r.includes('cached') && cached394r.includes('这次没有语义重排'), cached394r.slice(-200))
  rr394 = { enabled: true, runtime: 'ready', modelReady: true }
  const recovered394 = await ask(tool394r, { query: q394r })
  check('P394b 重排恢复后缓存命中不保留旧降级提示', recovered394.includes('cached') && !recovered394.includes('这次没有语义重排'), recovered394.slice(-220))
  check('P394c 提示变化不触发重新检索', localCalls === before394r + 3, `calls=+${localCalls - before394r}`)

  const q394r2 = 'P394 重排新故障缓存问句'
  let rr394b = { enabled: true, runtime: 'ready', modelReady: true }
  const tool394r2 = toolWith('on', {}, { rerankState: () => rr394b })
  for (let i = 0; i < 3; i += 1) await ask(tool394r2, { query: q394r2 })
  const cached394r2 = await ask(tool394r2, { query: q394r2 })
  rr394b = { enabled: true, runtime: 'ready', modelReady: true, engineError: 'P394 新报错' }
  const newlyDegraded394 = await ask(tool394r2, { query: q394r2 })
  check('P394d 预热后引擎报错，缓存命中补当前降级提示', cached394r2.includes('cached') && newlyDegraded394.includes('cached') && newlyDegraded394.includes('P394 新报错'), newlyDegraded394.slice(-240))

  const q394d = 'P394 稠密恢复缓存问句'
  let ds394 = { status: { err: 'P394 稠密没就绪' }, last: { query: q394d, arm: 'not-ready' } }
  const tool394d = toolWith('on', {}, { denseState: () => ds394 })
  for (let i = 0; i < 3; i += 1) await ask(tool394d, { query: q394d })
  const cached394d = await ask(tool394d, { query: q394d })
  ds394 = { status: { err: '' }, last: { query: q394d, arm: 'fuse' } }
  const recovered394d = await ask(tool394d, { query: q394d })
  check('P394e 稠密恢复后缓存命中不保留旧兜底提示', cached394d.includes('cached') && recovered394d.includes('cached') && !recovered394d.includes('这次没有语义兜底'), recovered394d.slice(-240))

  const q394d2 = 'P394 稠密新故障缓存问句'
  let ds394b = { status: { err: '' }, last: { query: q394d2, arm: 'fuse' } }
  const tool394d2 = toolWith('on', {}, { denseState: () => ds394b })
  for (let i = 0; i < 3; i += 1) await ask(tool394d2, { query: q394d2 })
  const cached394d2 = await ask(tool394d2, { query: q394d2 })
  ds394b = { status: { err: 'P394 稠密错误' }, last: { query: q394d2, arm: 'not-ready' } }
  const newlyDegraded394d = await ask(tool394d2, { query: q394d2 })
  check('P394f 预热后稠密没就绪，缓存命中补当前兜底提示', cached394d2.includes('cached') && newlyDegraded394d.includes('cached') && newlyDegraded394d.includes('P394 稠密错误'), newlyDegraded394d.slice(-240))

  const tool394c = toolWith('on')
  const args394c = { query: 'P394 上下文夹值缓存问句', expand: false, context: 5 }
  for (let i = 0; i < 3; i += 1) await ask(tool394c, args394c)
  const cached394c = await ask(tool394c, args394c)
  const dup394 = (cached394c.match(/最多铺 3 条——这次按 3 条算/g) ?? []).length
  check('P394g 缓存命中只带一份上下文夹值提示', cached394c.includes('cached') && dup394 === 1, `count=${dup394} body=${cached394c.slice(-260)}`)
}

// ── P395 预计算缓存键必须区分默认摘要配置（2026-12-16） ──────────────
{
  const P395 = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const q395 = { query: 'P395 摘要配置切换问句', expand: false }
  const k395 = (extra) => P395.precomputedKey(q395, workspace, '', { precomputed: 'on', ...extra }).key
  check('P395a 键区分 abstract 配置', k395({ abstract: true }) !== k395({ abstract: false }))
  check('P395b 同 abstract 配置键稳定', k395({ abstract: true }) === k395({ abstract: true }))

  const q = 'P395 摘要配置切换端到端'
  abstractEcho = true
  const tool395Off = toolWith('on', { abstract: false })
  const before395 = localCalls
  for (let i = 0; i < 3; i += 1) await ask(tool395Off, { query: q })
  const cached395Off = await ask(tool395Off, { query: q })
  check(
    'P395c abstract=false 预热三次后命中缓存',
    cached395Off.includes('cached') && cached395Off.includes('【未摘要】') && localCalls === before395 + 3,
    `calls=+${localCalls - before395} body=${cached395Off.slice(0, 140)}`,
  )

  const tool395On = toolWith('on', { abstract: true })
  const before395On = localCalls
  const got395On = await ask(tool395On, { query: q })
  check('P395d 切到 abstract=true 后不复用旧配置缓存', !got395On.includes('cached') && got395On.includes('【已摘要】'), got395On.slice(0, 160))
  check('P395e 切到 abstract=true 后真查一次', localCalls === before395On + 1, `calls=+${localCalls - before395On}`)
  abstractEcho = false
}

// ── P396 预计算只缓存显式本地检索，不固化星图扩散（2026-12-16） ──────────
{
  const P396 = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const q396 = { query: 'P396 星图扩散问句', expand: false }
  const k396 = (extra) => P396.precomputedKey({ ...q396, ...extra }, workspace, '', { precomputed: 'on' })
  check('P396a 没给 expand（默认会扩散）不进预计算键', P396.precomputedKey({ query: 'P396 星图扩散问句' }, workspace, '', { precomputed: 'on' }) === null)
  check('P396b expand=true 不进预计算键', k396({ expand: true }) === null)
  check('P396c expand=false 仍生成预计算键', typeof k396({})?.key === 'string' && k396({}).key.length === 64)

  const tool396 = toolWith('on')
  const q396e2e = 'P396 默认扩散端到端问句'
  graphAnswer = 'P396 星图答案 A：旧邻居'
  graphCalls = 0
  const before396 = localCalls
  for (let i = 0; i < 3; i += 1) await tool396.execute({ query: q396e2e }, exec)
  graphAnswer = 'P396 星图答案 B：新邻居'
  const fourth396 = await tool396.execute({ query: q396e2e }, exec)
  check(
    'P396d 默认扩散问句第四次仍实时查并拿到新星图答案',
    !fourth396.includes('cached') && fourth396.includes('P396 星图答案 B') && !fourth396.includes('P396 星图答案 A'),
    fourth396.slice(-220),
  )
  check(
    'P396e 默认扩散问句每次都重查本地与星图',
    localCalls === before396 + 4 && graphCalls === 4,
    `local=+${localCalls - before396} graph=${graphCalls}`,
  )

  const tool396local = toolWith('on')
  const q396local = 'P396 显式本地缓存问句'
  const before396local = localCalls
  const before396graph = graphCalls
  for (let i = 0; i < 3; i += 1) await ask(tool396local, { query: q396local })
  const cached396local = await ask(tool396local, { query: q396local })
  check(
    'P396f 显式 expand=false 仍按三次预热命中缓存',
    cached396local.includes('cached') && localCalls === before396local + 3 && graphCalls === before396graph,
    `cached=${cached396local.includes('cached')} local=+${localCalls - before396local} graph=+${graphCalls - before396graph}`,
  )
  graphAnswer = ''
}

// ── P402 预计算键覆盖检索配置与重排/稠密能力状态（2026-12-16） ─────────
{
  const P402 = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const { surfaceConfig } = await import(pathToFileURL(join(root, 'lib', 'index.js')).href)
  const q402 = { query: 'P402 配置与能力缓存问句', expand: false }
  const baseCfg = {
    precomputed: 'on',
    bandExpose: true,
    hitWords: true,
    negationBoost: true,
    contextExpand: true,
    contextWindow: 4,
    emptyGuard: false,
  }
  const key402 = (extra = {}, rt = null) => P402.precomputedKey(q402, workspace, '', { ...baseCfg, ...extra }, rt)?.key
  const baseKey = key402()
  check('P402a 同检索配置键稳定', typeof baseKey === 'string' && baseKey === key402())
  const viewVariants = [
    ['bandExpose', { bandExpose: false }],
    ['hitWords', { hitWords: false }],
    ['negationBoost', { negationBoost: false }],
    ['contextExpand', { contextExpand: false }],
    ['contextWindow', { contextWindow: 2 }],
    ['emptyGuard', { emptyGuard: true }],
  ]
  const viewDiffs = viewVariants.filter(([, extra]) => key402(extra) !== baseKey).map(([name]) => name)
  check('P402b 六个检索开关与上下文窗口都进键', viewDiffs.length === viewVariants.length, `diffs=${viewDiffs.join(',')}`)

  const scDef = surfaceConfig({}, {})
  check(
    'P402c surfaceConfig 默认补齐六个检索开关',
    scDef.bandExpose === true &&
      scDef.hitWords === true &&
      scDef.negationBoost === true &&
      scDef.contextExpand === true &&
      scDef.contextWindow === 4 &&
      scDef.emptyGuard === false,
    JSON.stringify(scDef),
  )
  const scSet = surfaceConfig({}, {
    bandExpose: false,
    hitWords: false,
    negationBoost: false,
    contextExpand: false,
    contextWindow: 2,
    emptyGuard: true,
  })
  check(
    'P402d surfaceConfig 透传六个检索开关',
    scSet.bandExpose === false &&
      scSet.hitWords === false &&
      scSet.negationBoost === false &&
      scSet.contextExpand === false &&
      scSet.contextWindow === 2 &&
      scSet.emptyGuard === true,
    JSON.stringify(scSet),
  )

  const q402v = 'P402 检索开关切换端到端'
  const tool402v1 = toolWith('on', { emptyGuard: true })
  for (let i = 0; i < 3; i += 1) await ask(tool402v1, { query: q402v })
  const cached402v = await ask(tool402v1, { query: q402v })
  const before402v = localCalls
  const tool402v2 = toolWith('on', { emptyGuard: false })
  const got402v = await ask(tool402v2, { query: q402v })
  check(
    'P402e 只改检索开关也不复用旧缓存',
    cached402v.includes('cached') && !got402v.includes('cached') && localCalls === before402v + 1,
    `cached=${cached402v.includes('cached')} gotCached=${got402v.includes('cached')} calls=+${localCalls - before402v}`,
  )

  const rr402 = {
    enabled: true,
    modelDir: '/models/r',
    modelReady: true,
    runtime: 'ready',
    weight: 0.8,
    cjkModelDir: '/models/c',
    cjkModelReady: true,
    cjkRuntime: 'ready',
    cjkWeight: 1.3,
    cjkPool: 40,
    pool: 40,
  }
  const ds402 = {
    status: { state: 'ready', model: 'm#f32', dim: 384, modelDirs: ['/models/d'] },
    last: { query: 'x', arm: 'fuse' },
  }
  const fp402 = (rr, ds) => P402.precomputedRuntime(() => rr, () => ds)
  const baseFp = fp402(rr402, ds402)
  const baseRtKey = key402({}, baseFp)
  const noteFp = fp402(
    { ...rr402, engineError: 'boom', lastSkip: 'cjk', lastQuery: 'x', attempted: 9, applied: 2 },
    { status: { ...ds402.status, err: 'err', cache: 99 }, last: { query: 'x', arm: 'not-ready' } },
  )
  check(
    'P402f 只变提示与按次计数时不更换运行时指纹',
    JSON.stringify(baseFp) === JSON.stringify(noteFp) && key402({}, noteFp) === baseRtKey,
    `base=${JSON.stringify(baseFp)} note=${JSON.stringify(noteFp)}`,
  )
  const rrChanges = [
    ['enabled', { ...rr402, enabled: false }],
    ['weight', { ...rr402, weight: 0.5 }],
    ['modelDir', { ...rr402, modelDir: '/models/r2' }],
    ['runtime', { ...rr402, runtime: 'error' }],
    ['cjkPool', { ...rr402, cjkPool: 20 }],
  ]
  const rrDiffs = rrChanges.filter(([, rr]) => JSON.stringify(fp402(rr, ds402)) !== JSON.stringify(baseFp)).map(([name]) => name)
  check('P402g 重排能力与参数变化更换运行时指纹', rrDiffs.length === rrChanges.length, `diffs=${rrDiffs.join(',')}`)
  const dsChanges = [
    ['state', { ...ds402.status, state: 'unloaded' }],
    ['model', { ...ds402.status, model: 'm2#f32' }],
    ['dim', { ...ds402.status, dim: 768 }],
    ['modelDirs', { ...ds402.status, modelDirs: ['/models/d2'] }],
  ]
  const dsDiffs = dsChanges.filter(([, st]) => JSON.stringify(fp402(rr402, { status: st, last: ds402.last })) !== JSON.stringify(baseFp)).map(([name]) => name)
  check('P402h 稠密能力与模型变化更换运行时指纹', dsDiffs.length === dsChanges.length, `diffs=${dsDiffs.join(',')}`)

  const q402r = 'P402 重排能力切换端到端'
  let rr402e = { ...rr402 }
  const tool402r = toolWith('on', {}, { rerankState: () => rr402e })
  for (let i = 0; i < 3; i += 1) await ask(tool402r, { query: q402r })
  const cached402r = await ask(tool402r, { query: q402r })
  const before402r = localCalls
  rr402e = { ...rr402, weight: 0.5 }
  const got402r = await ask(tool402r, { query: q402r })
  check(
    'P402i 重排权重变化后不复用旧缓存',
    cached402r.includes('cached') && !got402r.includes('cached') && localCalls === before402r + 1,
    `cached=${cached402r.includes('cached')} gotCached=${got402r.includes('cached')} calls=+${localCalls - before402r}`,
  )

  const q402d = 'P402 稠密能力切换端到端'
  let ds402e = { status: { ...ds402.status }, last: ds402.last }
  const tool402d = toolWith('on', {}, { denseState: () => ds402e })
  for (let i = 0; i < 3; i += 1) await ask(tool402d, { query: q402d })
  const cached402d = await ask(tool402d, { query: q402d })
  const before402d = localCalls
  ds402e = { status: { ...ds402.status, state: 'unloaded' }, last: ds402.last }
  const got402d = await ask(tool402d, { query: q402d })
  check(
    'P402j 稠密状态变化后不复用旧缓存',
    cached402d.includes('cached') && !got402d.includes('cached') && localCalls === before402d + 1,
    `cached=${cached402d.includes('cached')} gotCached=${got402d.includes('cached')} calls=+${localCalls - before402d}`,
  )
}

// ── F16 缓存不跨 agent 泄露 private（2026-12-13 P16） ─────────────────────
{
  const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const execOpen = { agent: { session: { header: { cwd: workspace } } }, visibility: { hidden: null } }
  const execBlind = {
    agent: { session: { header: { cwd: workspace } } },
    visibility: { hidden: new Set([ID1.slice(0, 8)]) },
  }
  const row1 = db.findById(ID1)?.row ?? {}
  // P54：合法记录还要带库的写水位；这里按当前库现拍一张，免得夹具本身被判失效。
  let libCount = 0
  let libAt = 0
  for (const table of ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']) {
    const got = db.p(`SELECT COUNT(*) AS c, MAX(updated_at) AS m FROM ${table}`).get()
    libCount += Number(got?.c ?? 0)
    libAt = Math.max(libAt, Number(got?.m ?? 0))
  }
  const rec = {
    lib_count: libCount,
    lib_at: libAt,
    at: Date.now(),
    workspace,
    // 前面几段跑过 dream：水位要取当前值，否则这里是 0，合法记录也会被判「整理跑过了」。
    dream_at: P.precomputedWatermark(execOpen, () => meowDir),
    hits: [{ id: ID1, updated_at: Number(row1.updated_at ?? 0) }],
    body: 'BODY1',
  }
  check(
    'F16 可见集不同 → 同一问句的缓存键不同（隐藏集进键，不共用一份回执）',
    P.precomputedKey({ query: '缓存 预计算', expand: false }, workspace, P.hiddenSignature(execOpen)).key !==
      P.precomputedKey({ query: '缓存 预计算', expand: false }, workspace, P.hiddenSignature(execBlind)).key,
    `open=${P.hiddenSignature(execOpen) || '空'} blind=${P.hiddenSignature(execBlind) || '空'}`
  )
  check(
    'F16 同可见集 → 键稳定（缓存还能复用）',
    P.precomputedKey({ query: '缓存 预计算', expand: false }, workspace, P.hiddenSignature(execOpen)).key ===
      P.precomputedKey({ query: '缓存 预计算', expand: false }, workspace, P.hiddenSignature(execOpen)).key
  )
  check(
    'F16 纵深：命中的 id 在隐藏集里（短 id 前缀也算）时整条缓存判失效',
    P.precomputedValid(rec, execOpen, () => meowDir) === true &&
      P.precomputedValid(rec, execBlind, () => meowDir) === false,
    `open=${P.precomputedValid(rec, execOpen, () => meowDir)} blind=${P.precomputedValid(rec, execBlind, () => meowDir)}`
  )
}

// ── P516：rename 失败不许原地覆盖缓存文件 ───────────────────────────────
{
  const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const fs = await import('node:fs')
  const realRename = fs.default.renameSync
  const realWrite = fs.default.writeFileSync
  writeFileSync(
    cacheFile,
    JSON.stringify({ version: P.FILE_VERSION ?? 3, stats: { sentinel: { q: 'keep', first: 1, last: 1, count: 2 } }, entries: {} }),
    'utf8',
  )
  let direct = 0
  fs.default.renameSync = (from, to) => {
    if (String(to) === cacheFile) {
      const e = new Error('P516 rename blocked')
      e.code = 'EIO'
      throw e
    }
    return realRename(from, to)
  }
  fs.default.writeFileSync = (p, ...rest) => {
    if (String(p) === cacheFile) {
      direct += 1
      realWrite(p, '{"version":3,"stats":{', 'utf8')
      const e = new Error('P516 ENOSPC')
      e.code = 'ENOSPC'
      throw e
    }
    return realWrite(p, ...rest)
  }
  syncBuiltinESMExports()
  try {
    P.precomputedBump({ key: 'p516key', query: 'p516' })
  } finally {
    fs.default.renameSync = realRename
    fs.default.writeFileSync = realWrite
    syncBuiltinESMExports()
  }
  let kept = {}
  try {
    kept = JSON.parse(readFileSync(cacheFile, 'utf8'))
  } catch {}
  const tmps = readdirSync(macroHome()).filter((n) => n.startsWith('precomputed.json.') && n.endsWith('.tmp'))
  check(
    'P516 rename 失败不原地覆盖缓存、旧文件保留、无临时件残留',
    direct === 0 && kept?.stats?.sentinel?.count === 2 && tmps.length === 0,
    `direct=${direct} sentinel=${kept?.stats?.sentinel?.count} tmps=${tmps.length}`,
  )
}

// ── P660：合法 JSON 里的坏容器形状不能让检索异常或让缓存永久失效 ───────────
{
  const shapes = [
    ['stats-null', null, {}],
    ['entries-null', {}, null],
    ['stats-array', [], {}],
    ['entries-array', {}, []],
  ]
  for (let i = 0; i < shapes.length; i += 1) {
    const [tag, stats, entries] = shapes[i]
    writeFileSync(cacheFile, JSON.stringify({ version: 3, stats, entries }), 'utf8')
    const tool = toolWith('on')
    localCalls = 0
    const errors = []
    const texts = []
    for (let n = 0; n < 4; n += 1) {
      try {
        texts.push(await tool.execute({ query: `P660 坏容器恢复问句 ${tag}`, expand: false }, exec))
      } catch (e) {
        errors.push(String(e?.message ?? e))
      }
    }
    check(
      `P660${'abcdefgh'[i * 2]} ${tag} 下真实检索正常返回、不抛异常`,
      errors.length === 0 && texts.length === 4 && texts.every((text) => typeof text === 'string'),
      `returned=${texts.length} errors=${errors.length} ${errors[0] ?? ''}`,
    )
    check(
      `P660${'abcdefgh'[i * 2 + 1]} ${tag} 下坏缓存被替换，第四次命中缓存`,
      localCalls === 3 && texts.length === 4 && !texts.slice(0, 3).some((text) => text.includes('cached')) && texts[3].includes('cached'),
      `calls=${localCalls} cached=${texts.map((text) => text.includes('cached')).join(',')}`,
    )
  }
}

// ── P686：统计/审计的问句摘要在完整码点边界收口，不把 emoji 截成半个代理对 ──
{
  const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'precomputed.js')).href)
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/
  const qBump = `${'甲'.repeat(199)}😀尾巴`
  const qWant = `${'甲'.repeat(199)}😀`
  const preBump = { key: 'p686bump', query: qBump }
  P.precomputedBump(preBump)
  const savedBump = JSON.parse(readFileSync(cacheFile, 'utf8'))?.stats?.p686bump?.q
  check('P686a 高频统计的问句摘要在 emoji 边界保留完整码点', savedBump === qWant && !lone.test(String(savedBump)) && !savedBump.includes('\uFFFD'), JSON.stringify(savedBump?.slice(-3)))

  const qEntry = `${'乙'.repeat(199)}😀尾巴`
  const preEntry = { key: 'p686entry', query: qEntry }
  const stored = P.precomputedStore(preEntry, exec, () => meowDir, 'P686 缓存正文', [ID1])
  const savedEntry = JSON.parse(readFileSync(cacheFile, 'utf8'))?.entries?.p686entry
  check('P686b 缓存条目的审计问句保留完整 emoji，回执正文原样', stored === true && savedEntry?.q === `${'乙'.repeat(199)}😀` && !lone.test(String(savedEntry?.q)) && savedEntry?.body === 'P686 缓存正文', JSON.stringify(savedEntry?.q?.slice(-3)))

  P.precomputedBump({ key: 'p686ascii', query: 'b'.repeat(201) })
  P.precomputedStore({ key: 'p686short', query: 'short😀' }, exec, () => meowDir, 'P686 短问句正文', [ID1])
  const ctl = JSON.parse(readFileSync(cacheFile, 'utf8'))
  check('P686c ASCII 仍限 200 码元，短问句不截不改', ctl?.stats?.p686ascii?.q === 'b'.repeat(200) && ctl?.entries?.p686short?.q === 'short😀', `ascii=${ctl?.stats?.p686ascii?.q?.length} short=${ctl?.entries?.p686short?.q}`)

  const qReal = `预${'丙'.repeat(198)}😀尾巴`
  const tool = toolWith('on')
  localCalls = 0
  const texts = []
  for (let i = 0; i < 4; i += 1) texts.push(await tool.execute({ query: qReal, expand: false }, exec))
  const real = JSON.parse(readFileSync(cacheFile, 'utf8'))
  const statReal = Object.values(real?.stats ?? {}).find((one) => one?.count === 3 && String(one?.q ?? '').startsWith('预丙丙'))
  const entryReal = Object.values(real?.entries ?? {}).find((one) => String(one?.q ?? '').startsWith('预丙丙') && String(one?.body ?? '').includes(BODY1))
  check('P686d 真实预热三轮后统计保留完整问句，第四次仍命中缓存', texts.length === 4 && localCalls === 3 && texts[3].includes('cached') && statReal?.q === `${'预' + '丙'.repeat(198)}😀` && !lone.test(String(statReal?.q)), `calls=${localCalls} statTail=${JSON.stringify(statReal?.q?.slice(-3))}`)
  check('P686e 真实缓存条目摘要同样无孤立代理', entryReal?.q === `${'预' + '丙'.repeat(198)}😀` && !lone.test(String(entryReal?.q)), `entryTail=${JSON.stringify(entryReal?.q?.slice(-3))}`)
}

try {
  db.close()
} catch {}
rmSync(sandboxHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) {
  console.log(`FAILED: ${failures.join(' | ')}`)
  process.exitCode = 1
}
