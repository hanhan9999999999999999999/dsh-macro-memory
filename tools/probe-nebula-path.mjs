/**
 * 星图证据链 findPath 的跳数预算回归（P650）。
 *
 * 只跑真实纯函数与内存图：预算内的较贵路径不能被「更便宜但已用满跳数」的中间标签挤掉；
 * 默认预算仍按总代价选证据最强的路线，图本身没连上时仍返回 null。
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { root } from './_root.mjs'

const { findPath } = await import(pathToFileURL(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'path.js')).href)

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) passed += 1
  else failed += 1
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`)
}
const near = (a, b) => typeof a === 'number' && Math.abs(a - b) < 1e-9
const summary = (r) => JSON.stringify(r ? { found: r.found, ids: r.ids, hops: r.hops, score: r.score } : r)

check('P650a 模块导出真实的 findPath', typeof findPath === 'function')

// A-B 很弱，但只走 A-B-D 正好两跳；A-C-B 更省代价，却要三跳才能到 D。
const ab = { s: 0, t: 1, w: 0.1, type: 'weak' }
const ac = { s: 0, t: 2, w: 0.9, type: 'strong' }
const cb = { s: 2, t: 1, w: 0.9, type: 'strong' }
const bd = { s: 1, t: 3, w: 0.8, type: 'bridge' }
const graph = { nodes: ['A', 'B', 'C', 'D'].map((id) => ({ id })), edges: [ab, ac, cb, bd] }

const budget2 = findPath(graph, 0, 3, { maxHops: 2 })
check('P650b 两跳预算内存在 A→B→D，不能误报不可达', budget2?.found === true, summary(budget2))
check(
  'P650c 两跳解返回实际经过的节点与原始边',
  budget2?.found === true && JSON.stringify(budget2.ids) === '[0,1,3]' && budget2.edges?.length === 2 && budget2.edges[0] === ab && budget2.edges[1] === bd,
  summary(budget2),
)
check('P650d 两跳解如实报告 2 跳与证据强度 0.1×0.8', budget2?.found === true && budget2.hops === 2 && near(budget2.score, 0.08), summary(budget2))

const defaultHop = findPath(graph, 0, 3)
check(
  'P650e 默认六跳仍按总代价选取证据更强的三跳链 A→C→B→D',
  defaultHop?.found === true && JSON.stringify(defaultHop.ids) === '[0,2,1,3]' && defaultHop.hops === 3 && near(defaultHop.score, 0.9 * 0.9 * 0.8),
  summary(defaultHop),
)

const budget1 = findPath(graph, 0, 3, { maxHops: 1 })
check('P650f 一跳预算确实到不了 D，仍返回 found:false', budget1?.found === false && budget1.hops === 0 && budget1.score === 0, summary(budget1))
const direct = findPath(graph, 0, 1, { maxHops: 1 })
check('P650g 正对照：一跳预算下 A→B 直达仍可达', direct?.found === true && JSON.stringify(direct.ids) === '[0,1]' && direct.hops === 1 && near(direct.score, 0.1), summary(direct))
const stronger = findPath(graph, 0, 1, { maxHops: 2 })
check(
  'P650h 质量优先：预算放宽到两跳后 A→B 改走更强的 A→C→B',
  stronger?.found === true && JSON.stringify(stronger.ids) === '[0,2,1]' && stronger.hops === 2 && near(stronger.score, 0.81),
  summary(stronger),
)
const reverse = findPath(graph, 3, 0, { maxHops: 2 })
check('P650i 证据链无向：反向 D→B→A 同样可达', reverse?.found === true && JSON.stringify(reverse.ids) === '[3,1,0]' && reverse.hops === 2 && near(reverse.score, 0.08), summary(reverse))

const same = findPath(graph, 2, 2, { maxHops: 1 })
check('P650j 起终点相同仍返回零跳，分数为 1', same?.found === true && JSON.stringify(same.ids) === '[2]' && same.hops === 0 && same.score === 1, summary(same))
const disconnectedGraph = { nodes: [...graph.nodes, { id: 'E' }], edges: graph.edges }
const gone = findPath(disconnectedGraph, 0, 4, { maxHops: 2 })
const bad = findPath(disconnectedGraph, 0, 99, { maxHops: 2 })
check('P650k 孤立点或图中不存在的起点/终点仍按原契约返回 null', gone === null && bad === null, `${summary(gone)} / ${summary(bad)}`)

// 面板另有一份离线回退算法，边用字符串 id。直接取出浏览器真实函数，在同一张图上验收。
const appSource = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'web', 'app.js'), 'utf8').replace(/\r\n/g, '\n')
const localStart = appSource.indexOf('  function findPathLocal(from, to, maxHops) {')
const localEnd = appSource.indexOf('\n  /** 把「这两条记忆中间怎么连上的」摊开', localStart)
let findPathLocal = null
try {
  if (localStart < 0 || localEnd <= localStart) throw new Error('没有找到真实的本地证据链函数')
  const browserGraph = {
    nodes: ['A', 'B', 'C', 'D'].map((id) => ({ id, label: `节点${id}` })),
    edges: [
      { a: 'A', b: 'B', w: 0.1, t: 'weak', why: '证据AB' },
      { a: 'A', b: 'C', w: 0.9, t: 'strong', why: '证据AC' },
      { a: 'C', b: 'B', w: 0.9, t: 'strong', why: '证据CB' },
      { a: 'B', b: 'D', w: 0.8, t: 'bridge', why: '证据BD' },
    ],
  }
  const localSandbox = { state: { graph: browserGraph } }
  vm.runInNewContext(`${appSource.slice(localStart, localEnd)}\n;globalThis.__findPathLocal = findPathLocal`, localSandbox, { filename: 'app.js#findPathLocal' })
  findPathLocal = localSandbox.__findPathLocal
} catch (err) {
  console.log('本地证据链加载失败：' + String(err?.message ?? err))
}
check('P650l 面板离线回退的真实 findPathLocal 可独立执行', typeof findPathLocal === 'function')

const localBudget2 = typeof findPathLocal === 'function' ? findPathLocal('A', 'D', 2) : null
check('P650m 面板两跳预算内同样能返回 A→B→D，不误说没有连上', localBudget2?.found === true, summary(localBudget2))
check(
  'P650n 面板两跳解保留节点、边信息、本地标记与三位小数强度',
  localBudget2?.found === true && JSON.stringify(localBudget2.ids) === '["A","B","D"]' && localBudget2.hops === 2 && localBudget2.local === true && near(localBudget2.score, 0.08) && localBudget2.edges?.length === 2 && localBudget2.edges[0].t === 'weak' && localBudget2.edges[0].w === 0.1 && localBudget2.edges[0].why === '证据AB' && localBudget2.edges[1].t === 'bridge',
  summary(localBudget2),
)
const localDefault = typeof findPathLocal === 'function' ? findPathLocal('A', 'D', 6) : null
check(
  'P650o 面板默认六跳仍按总代价选择更强的三跳链 A→C→B→D',
  localDefault?.found === true && JSON.stringify(localDefault.ids) === '["A","C","B","D"]' && localDefault.hops === 3 && near(localDefault.score, 0.648),
  summary(localDefault),
)
const localBudget1 = typeof findPathLocal === 'function' ? findPathLocal('A', 'D', 1) : null
check('P650p 面板一跳预算到不了 D，仍返回 null', localBudget1 === null, summary(localBudget1))
const localDirect = typeof findPathLocal === 'function' ? findPathLocal('A', 'B', 1) : null
check('P650q 面板正对照：一跳预算下 A→B 直达仍可达', localDirect?.found === true && JSON.stringify(localDirect.ids) === '["A","B"]' && localDirect.hops === 1 && near(localDirect.score, 0.1), summary(localDirect))
const localStronger = typeof findPathLocal === 'function' ? findPathLocal('A', 'B', 2) : null
check(
  'P650r 面板质量优先：两跳预算下 A→B 改走更强的 A→C→B',
  localStronger?.found === true && JSON.stringify(localStronger.ids) === '["A","C","B"]' && localStronger.hops === 2 && near(localStronger.score, 0.81),
  summary(localStronger),
)

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}  probe-nebula-path：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
