/**
 * [0.51.4] 星图节点按本地条件过滤：带 project / level / status / days 时，
 * 不再把整条关联扩散关掉，而是把节点拿回本地库核对，再走 RRF 融合。
 *
 * 判据：
 *   G1 project 过滤：同项目 + 全局 + 多值项目留下；别的项目、stale、超天数、查不到行的节点全排除
 *   G2 本地零命中：过滤后的星图节点仍能单独成榜，且标题说清「本地这次没有命中」
 *   G3 status 过滤：stale 只留 stale，active 一条都不许混进来
 *   G4 days 过滤：只留窗口内写入的节点
 *   G5 level 过滤：lesson 节点不许被 fact 节点混进来
 *   G6 本地库不可核对：退回旧行为（只给本地结果），绝不贴未过滤的星图原文
 *   G7 查不到行的节点单独计数，不能当成「属于本项目」
 *   G8 status=all 是「不筛」，不是「筛一个叫 all 的状态」
 *   G9 纯函数语义：全局/无归属对所有项目可见，多值项目命中任一即可
 *
 * 全部在临时目录里做，不碰真实库。
 * 用法：node tools/probe-graphfilter.mjs
 */
import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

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

const tmp = mkdtempSync(join(tmpdir(), 'macro-graphfilter-'))
const ws = join(tmp, 'ws')
const emptyWs = join(tmp, 'empty-ws')
for (const d of [ws, emptyWs]) mkdirSync(d, { recursive: true })
// 会真跑工具：DSH_HOME 必须指到临时目录，别把全局库指针写进主人的 DSH。
process.env.DSH_HOME = join(tmp, 'dsh-home')
mkdirSync(join(process.env.DSH_HOME, 'storages'), { recursive: true })

const Meow = await mod('vendor/meow-memory/lib/index.js')
const { createUnifiedTools } = await mod('lib/macro/tools.js')
const { projectCoversAny, graphFilterNote } = await mod('lib/macro/graphfilter.js')

const now = Date.now()
const db = Meow.getDb(ws, '.dsh-meow')
const put = (id, level, project, status, content, created_at = now) =>
  db.insert({ id, level, project, status, content, keywords: [], importance: 2, created_at })

put('a1', 'fact', 'alpha', 'active', '甲项目条目')
put('b1', 'fact', 'beta', 'active', '乙项目条目')
put('g1', 'fact', null, 'active', '全局条目')
put('s1', 'fact', 'alpha', 'stale', '过期条目')
put('d1', 'fact', 'alpha', 'active', '四十天前条目', now - 40 * 864e5)
put('x1', 'fact', 'alpha,beta', 'active', '多值项目条目')
put('l1', 'lesson', 'alpha', 'active', '课程条目')

const hit = (id, content) => ({ id, level: 'fact', content, title: '', keywords: [], matched: [] })

function graphText(nodes) {
  return nodes
    .map(
      (n, i) =>
        `${i + 1}. [${n.level}] ${n.project ?? '全局'} 强度 0.9 ${n.title}\n` +
        `  id: ${n.id}\n` +
        `  摘要：${n.preview}`,
    )
    .join('\n')
}

function mkTools({ graph, hits, workspace = ws }) {
  const bridge = {
    has: (n) => n === 'memory_search' || n === 'nebula_recall',
    get: () => undefined,
    names: () => ['memory_search', 'nebula_recall'],
    awaitTool: async (n) => ({ name: n }),
    call: async (name) => ({
      entry: { name },
      value: { hits },
      text: hits.length === 0 ? '没有命中。' : hits.map((h, i) => `${i + 1}. ${h.content}`).join('\n'),
    }),
    tryCall: async (name) => {
      if (name !== 'nebula_recall') return { entry: undefined, def: undefined, value: undefined, text: '' }
      return { entry: { name }, value: {}, text: graphText(graph) }
    },
    promptDeclarations: () => [],
  }
  const tools = createUnifiedTools({
    bridge,
    config: { toolWaitMs: 10, linkWaitMs: 10, flushThrottleMs: 0 },
    meowDir: () => '.dsh-meow',
  })
  const search = tools.find((t) => t.name === 'memory_search')
  return {
    search,
    exec: {
      agentId: 'probe-graphfilter',
      agent: { session: { header: { cwd: workspace } } },
    },
  }
}

async function run(opts, args) {
  const { search, exec } = mkTools(opts)
  return String(await search.execute(args, exec))
}

// G1：project 过滤把别的项目/stale/超天数/查不到行全排掉，只留同项目 + 全局 + 多值项目
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 'b1', level: 'fact', project: 'beta', title: '乙', preview: '乙项目条目' },
    { id: 'g1', level: 'fact', project: null, title: '全局', preview: '全局条目' },
    { id: 's1', level: 'fact', project: 'alpha', title: '过期', preview: '过期条目' },
    { id: 'd1', level: 'fact', project: 'alpha', title: '四十天', preview: '四十天前条目' },
    { id: 'x1', level: 'fact', project: 'alpha,beta', title: '多值', preview: '多值项目条目' },
    { id: 'm1', level: 'fact', project: 'alpha', title: '查不到', preview: '本地库没有这一行' },
  ]
  const text = await run(
    { graph, hits: [hit('a1', '甲项目条目')] },
    { query: '项目过滤', project: 'alpha', status: 'active', days: 30 },
  )
  check(
    'G1 project/status/days 过滤：同项目 + 全局 + 多值项目留下，别的项目/stale/超天数/查不到行全排除',
    text.includes('甲项目条目') &&
      text.includes('全局条目') &&
      text.includes('多值项目条目') &&
      !text.includes('乙项目条目') &&
      !text.includes('过期条目') &&
      !text.includes('四十天前条目') &&
      !text.includes('本地库没有这一行') &&
      text.includes('保留 3 / 7') &&
      text.includes('本地库查不到 1 条'),
    text.split('\n').slice(0, 3).join(' | '),
  )
}

// G2：本地零命中时，过滤后的星图节点仍能单独成榜
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 'g1', level: 'fact', project: null, title: '全局', preview: '全局条目' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', project: 'alpha' })
  check(
    'G2 本地零命中：过滤后的星图节点单独成榜，并说清「本地这次没有命中」',
    text.includes('本地这次没有命中') &&
      text.includes('甲项目条目') &&
      text.includes('全局条目') &&
      text.includes('保留 2 / 2'),
    text.split('\n').slice(0, 2).join(' | '),
  )
}

// G3：status=stale 只留 stale
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 's1', level: 'fact', project: 'alpha', title: '过期', preview: '过期条目' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', status: 'stale' })
  check(
    'G3 status=stale 只留 stale，active 不混进来',
    text.includes('过期条目') && !text.includes('甲项目条目') && text.includes('保留 1 / 2'),
    text.split('\n').slice(0, 2).join(' | '),
  )
}

// G4：days 只留窗口内
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 'd1', level: 'fact', project: 'alpha', title: '四十天', preview: '四十天前条目' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', days: 7 })
  check(
    'G4 days=7 只留窗口内，四十天前的节点排除',
    text.includes('甲项目条目') && !text.includes('四十天前条目') && text.includes('保留 1 / 2'),
    text.split('\n').slice(0, 2).join(' | '),
  )
}

// G5：level=lesson 只留 lesson
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 'l1', level: 'lesson', project: 'alpha', title: '课程', preview: '课程条目' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', level: 'lesson' })
  check(
    'G5 level=lesson 只留 lesson 节点',
    text.includes('课程条目') && !text.includes('甲项目条目') && text.includes('保留 1 / 2'),
    text.split('\n').slice(0, 2).join(' | '),
  )
}

// G6：本地库核对不到这一行时只给本地结果，绝不贴未过滤的星图原文
{
  const graph = [{ id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '星图里的甲' }]
  const text = await run(
    { graph, hits: [hit('a1', '本地甲')], workspace: emptyWs },
    { query: '项目过滤', project: 'alpha' },
  )
  check(
    'G6 本地库核对不到这一行：只给本地结果，未过滤星图原文不出现，且说清「一条都没留下」',
    text.includes('本地甲') &&
      !text.includes('星图里的甲') &&
      text.includes('一条都没留下') &&
      text.includes('本地库查不到 1 条'),
    text,
  )
}

// G7：查不到行的节点单独计数，且不能放行
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 'm1', level: 'fact', project: 'alpha', title: '查不到', preview: '本地库没有这一行' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', project: 'alpha' })
  check(
    'G7 查不到行的节点排除并单独计数，不能当成属于本项目',
    text.includes('甲项目条目') &&
      !text.includes('本地库没有这一行') &&
      text.includes('本地库查不到 1 条') &&
      text.includes('保留 1 / 2'),
    text.split('\n').slice(0, 2).join(' | '),
  )
}

// G8：status=all 是「不筛」
{
  const graph = [
    { id: 'a1', level: 'fact', project: 'alpha', title: '甲', preview: '甲项目条目' },
    { id: 's1', level: 'fact', project: 'alpha', title: '过期', preview: '过期条目' },
  ]
  const text = await run({ graph, hits: [] }, { query: '项目过滤', status: 'all' })
  check(
    'G8 status=all 不筛状态，active 与 stale 都留下（也不该出现过滤说明）',
    text.includes('甲项目条目') && text.includes('过期条目') && !text.includes('已按 status'),
    text.split('\n').slice(0, 3).join(' | '),
  )
}

// G9：纯函数语义
{
  const ok =
    projectCoversAny(null, ['alpha']) &&
    projectCoversAny('全局', ['alpha']) &&
    projectCoversAny('beta,alpha', ['alpha']) &&
    !projectCoversAny('beta', ['alpha'])
  const zero = graphFilterNote(
    { active: true, label: 'project=alpha' },
    { nodes: [], total: 2, dropped: { missing: 1, project: 1, level: 0, status: 0, days: 0 } },
  )
  check(
    'G9 纯函数：全局/无归属对项目可见、多值项目命中任一即可、零保留不说成「星图里没有」',
    ok && zero.includes('不是「星图里没有相关记忆」') && zero.includes('本地库查不到 1 条'),
    `covers=${ok}`,
  )
}

console.log(`\n${pass} PASS / ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
