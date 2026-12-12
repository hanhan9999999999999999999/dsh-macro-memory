/**
 * 验收（Task 12）：星图项目凹包 star-hull.js。
 *
 * 这支探针只碰纯函数：在 vm 沙箱里给它一个 window，跑 buildHulls，量几何结果。
 * 不启 DSH、不碰真库、不读网络；渲染接线由 probe-nebula.mjs 管。
 *
 * 用法：node tools/probe-hull.mjs
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

import { root } from './_root.mjs'

const WEB = join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'web')
const results = []
const check = (label, ok, extra = '') => {
  results.push({ label, ok, extra })
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra ? '  ' + extra : ''))
}

let clock = 0
const sandbox = {
  window: {},
  performance: { now: () => (clock += 1) },
  console,
}
sandbox.globalThis = sandbox

let H = null
try {
  const src = readFileSync(join(WEB, 'star-hull.js'), 'utf8').replace(/\r\n/g, '\n')
  vm.runInNewContext(src, sandbox, { filename: 'star-hull.js' })
  H = sandbox.window.NebulaHull
} catch (err) {
  check('star-hull.js 能在纯 window 沙箱里跑起来', false, String(err && err.message))
}
check('star-hull.js 能在纯 window 沙箱里跑起来', !!H)
check(
  '导出 buildHulls 与 clearCache',
  !!H && typeof H.buildHulls === 'function' && typeof H.clearCache === 'function',
)

if (!H) {
  console.log('\nprobe-hull: 3/3 项失败，后面的几何断言无从谈起')
  process.exit(1)
}

const closed = (path) => {
  if (!Array.isArray(path) || path.length < 4) return false
  const a = path[0]
  const b = path[path.length - 1]
  return Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6
}

const area = (path) => {
  let sum = 0
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i]
    const b = path[i + 1]
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return Math.abs(sum) / 2
}

const group = (project, points) =>
  points.map((p, i) => ({
    id: `${project}-${i}`,
    x: p[0],
    y: p[1],
    r: p[2] ?? 8,
    project,
    workspace: '/ws/demo',
  }))

const hullsOf = (nodes, opts) => H.buildHulls(nodes, opts)

// 1) 三点成环
const tri = hullsOf(group('alpha', [[0, 0], [80, 0], [20, 70]]))
check('三点围出一条闭合路径', tri.length === 1 && closed(tri[0].path))
check('三点路径面积为正', tri.length === 1 && area(tri[0].path) > 100)
check(
  '路径带 project/key/bbox/count',
  tri.length === 1 &&
    tri[0].project === 'alpha' &&
    typeof tri[0].key === 'string' &&
    tri[0].count === 3 &&
    tri[0].bbox.x0 <= 0 && tri[0].bbox.x1 >= 80 && tri[0].bbox.y0 <= 0 && tri[0].bbox.y1 >= 70,
)

// 2) 两组分离
const two = hullsOf([
  ...group('alpha', [[0, 0], [10, 0], [0, 10]]),
  ...group('beta', [[500, 500], [510, 500], [500, 510]]),
])
check('两个项目各出一条路径', two.length === 2 && two.every((h) => closed(h.path)))
check('两个项目的 key 不同', new Set(two.map((h) => h.key)).size === 2)

// 2b) 复合 project 串 / 顺序变体：主项目相同就必须并成一块，旧 key 留作手动轮廓别名
const merged = hullsOf([
  { id: 'm1', x: 0, y: 0, r: 8, project: 'Remote Connect DSH', projectPrimary: 'Remote Connect DSH', workspace: '/ws/demo' },
  { id: 'm2', x: 80, y: 0, r: 8, project: 'Remote Connect DSH,全局', projectPrimary: 'Remote Connect DSH', workspace: '/ws/demo' },
  { id: 'm3', x: 20, y: 70, r: 8, project: 'dsh,Remote Connect DSH', projectPrimary: 'Remote Connect DSH', workspace: '/ws/demo' },
])
check(
  '复合 project 按主项目合并成一条凹包',
  merged.length === 1 && merged[0].project === 'Remote Connect DSH' && merged[0].count === 3,
  `hulls=${merged.length} project=${merged.map((h) => h.project).join('|')} count=${merged.map((h) => h.count).join('|')}`,
)
check(
  '合并后保留旧 project key 作为手动轮廓别名',
  merged.length === 1 &&
    Array.isArray(merged[0].legacyKeys) &&
    merged[0].legacyKeys.includes('/ws/demo\u0000Remote Connect DSH,全局') &&
    merged[0].legacyKeys.includes('/ws/demo\u0000dsh,Remote Connect DSH'),
  JSON.stringify(merged[0] && merged[0].legacyKeys),
)

// 2c) 来源节点不是项目；空项目不该长出一块「未分组」
const classified = hullsOf([
  ...group('alpha', [[0, 0], [80, 0], [20, 70]]),
  { id: 'src-1', x: 300, y: 300, r: 8, project: '技能', projectPrimary: '技能', kind: 'source', level: 'source', workspace: '/ws/demo' },
  { id: 'no-project', x: 500, y: 500, r: 8, project: '', projectPrimary: '', workspace: '/ws/demo' },
])
check(
  '来源节点与空项目不形成项目凹包',
  classified.length === 1 && classified[0].project === 'alpha' && classified[0].count === 3,
  `hulls=${classified.length} project=${classified.map((h) => h.project).join('|')} count=${classified.map((h) => h.count).join('|')}`,
)

// 3) 退化：空、单点、重合
let degenerate = null
try {
  degenerate = {
    empty: hullsOf([]),
    one: hullsOf(group('one', [[3, 4]])),
    same: hullsOf(group('same', [[9, 9], [9, 9], [9, 9]])),
  }
} catch (err) {
  degenerate = { error: String(err && err.message) }
}
check('空数组返回空', Array.isArray(degenerate.empty) && degenerate.empty.length === 0)
check(
  '单点与全重合不抛且给出有限路径',
  !degenerate.error &&
    degenerate.one.length === 1 &&
    degenerate.one.every((h) => h.path.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))) &&
    degenerate.same.every((h) => h.path.every((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]))),
)

// 4) 200 个随机点：闭合、点数上限、bbox 覆盖
let seed = 20261208
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 4294967296
}
const cloud = []
for (let i = 0; i < 200; i++) {
  const a = rand() * Math.PI * 2
  const rr = Math.sqrt(rand()) * 110
  cloud.push([Math.cos(a) * rr, Math.sin(a) * rr, 4 + rand() * 4])
}
const big = hullsOf(group('cloud', cloud))
check(
  '200 随机点全部闭合且每环不超过 64 点',
  big.length >= 1 && big.every((h) => closed(h.path) && h.path.length <= 64),
  `path=${big.length}`,
)
const xs = cloud.map((p) => p[0])
const ys = cloud.map((p) => p[1])
check(
  '凹包 bbox 覆盖所有原始点',
  big.length === 1 &&
    big[0].bbox.x0 <= Math.min(...xs) &&
    big[0].bbox.x1 >= Math.max(...xs) &&
    big[0].bbox.y0 <= Math.min(...ys) &&
    big[0].bbox.y1 >= Math.max(...ys),
)

// 5) pad 增大，面积不减
H.clearCache()
const tight = hullsOf(group('pad', cloud), { pad: 2 })
H.clearCache()
const loose = hullsOf(group('pad', cloud), { pad: 36 })
const sumArea = (list) => list.reduce((n, h) => n + area(h.path), 0)
check('pad 增大后凹包面积单调增大', sumArea(loose) > sumArea(tight), `${sumArea(tight).toFixed(1)} -> ${sumArea(loose).toFixed(1)}`)

// 6) 同输入第二次缓存命中
H.clearCache()
const buildsBefore = H.buildCount
const first = hullsOf(group('cache', cloud))
const buildsAfterFirst = H.buildCount
const second = hullsOf(group('cache', cloud))
const buildsAfterSecond = H.buildCount
const secondStats = { ...H.lastStats }
check(
  '同输入第二次命中缓存',
  first.length === second.length &&
    buildsAfterFirst > buildsBefore &&
    buildsAfterSecond === buildsAfterFirst &&
    secondStats.cached === true,
  JSON.stringify(secondStats),
)

// 7) 镜头无关：移动整组只换 bbox，路径点数不变（同布局 key 不应串图）
const shifted = hullsOf(group('cache', cloud.map((p) => [p[0] + 1000, p[1] - 500, p[2]])))
check(
  '平移后重新计算，路径点数不变',
  shifted.length === first.length && shifted[0].path.length === first[0].path.length && shifted[0].bbox.x0 > first[0].bbox.x0,
)

// 8) 接线：脚本顺序、静态白名单、渲染器真的调了凹包
const indexSrc = readFileSync(join(WEB, 'index.html'), 'utf8').replace(/\r\n/g, '\n')
const renderSrc = readFileSync(join(WEB, 'render.js'), 'utf8').replace(/\r\n/g, '\n')
const httpSrc = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'http.js'), 'utf8').replace(/\r\n/g, '\n')
check(
  'index.html 在 render.js 之前加载 star-hull.js',
  indexSrc.indexOf('star-hull.js') > 0 && indexSrc.indexOf('star-hull.js') < indexSrc.indexOf('render.js'),
)
check('静态白名单放行 star-hull.js', /'star-hull\.js'/.test(httpSrc))
check(
  'render.js 调 buildHulls 并保存凹包状态',
  /window\.NebulaHull/.test(renderSrc) && /\.buildHulls\(visNodes/.test(renderSrc) && /state\.hulls = hulls/.test(renderSrc),
)
check(
  'render.js 有 LOD 聚合、凹包 hover 与固定标签',
  /aggHullKeys/.test(renderSrc) && /function pickHull/.test(renderSrc) && /label\.fixed/.test(renderSrc),
)

const failed = results.filter((r) => !r.ok)
console.log(`\nprobe-hull: ${results.length - failed.length}/${results.length} 项通过`)
if (failed.length) {
  for (const f of failed) console.log('  FAIL ' + f.label + (f.extra ? '  ' + f.extra : ''))
  process.exit(1)
}
