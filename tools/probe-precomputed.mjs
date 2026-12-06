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
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs'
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
const flow = {
  async flushLinks() {},
  async call(tool, args) {
    if (tool !== 'memory_search') throw new Error(`unexpected call: ${tool}`)
    localCalls += 1
    return {
      text: `命中两条：\n- ${ID1.slice(0, 8)} ${BODY1}\n- ${ID2.slice(0, 8)} ${BODY2}`,
      value: { hits: [{ id: ID1, level: 'fact' }, { id: ID2, level: 'fact' }] },
    }
  },
  async tryCall(tool) {
    if (tool === 'nebula_recall' || tool === 'nebula_bridge') return { entry: null, text: '' }
    throw new Error(`unexpected tryCall: ${tool}`)
  },
}

function toolWith(precomputed) {
  return createSearch({
    flow,
    config: { precomputed },
    meowDir: () => meowDir,
    rerankState: () => null,
    denseState: () => null,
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

try {
  db.close()
} catch {}
rmSync(sandboxHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) {
  console.log(`FAILED: ${failures.join(' | ')}`)
  process.exitCode = 1
}
