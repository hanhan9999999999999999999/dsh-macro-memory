/**
 * 探针：PPR 多路径关联扩散（P443，未发版；借鉴 spatial-memory-engine 的个性化 PageRank）
 *
 * 钉住五件事：
 *  1. 默认不传 ppr 时逐字节不变（无 ppr 字段、ppr:false / 非布尔值也不激活）
 *  2. 开启后多路径节点反超单路径节点，并捞回旧口径被门槛漏掉的候选
 *  3. 新增名额有上限：ppr-only 只能占保留位，limit=1 时一个都不塞
 *  4. 同一套约束照旧生效：dynamicHops 软边拦截、crossWorkspace:false、节点上限 500
 *  5. 工具层默认打开、NEBULA_PPR=0 可回滚（schema 没加参数，不加字面量）
 */
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const NEB = join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host')
const { recall } = await import(pathToFileURL(join(NEB, 'recall.js')).href)

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name)
  } else {
    fail++
    bad.push(`${name}${detail ? '  —— ' + detail : ''}`)
  }
}

const mk = (id, title, content, ws = 'w1') => ({
  i: -1, id, uid: id, label: title, title, content, project: 'p', keywords: [], level: 'fact',
  ws, wsTitle: ws, importance: 3, status: 'active',
})
const fixIdx = (g) => {
  g.nodes.forEach((n, i) => { n.i = i })
  return g
}
const nodes = [
  mk('s1', 'alpha beta 中心一', 'alpha beta seed one'),
  mk('s2', 'alpha beta 中心二', 'alpha beta seed two'),
  mk('s3', 'alpha beta 中心三', 'alpha beta seed three'),
  mk('s4', 'alpha beta 中心四', 'alpha beta seed four'),
  mk('a', '强单路目标', 'gamma delta unrelated'),
  mk('b', '弱多路目标', 'epsilon unrelated'),
  mk('c', '弱两路候选', 'zeta unrelated'),
]
const edges = [
  { s: 0, t: 4, w: 0.9, type: 'semantic' },
  { s: 0, t: 5, w: 0.35, type: 'semantic' },
  { s: 1, t: 5, w: 0.35, type: 'semantic' },
  { s: 2, t: 5, w: 0.35, type: 'semantic' },
  { s: 3, t: 5, w: 0.35, type: 'semantic' },
  { s: 0, t: 6, w: 0.05, type: 'semantic' },
  { s: 1, t: 6, w: 0.05, type: 'semantic' },
  { s: 2, t: 6, w: 0.05, type: 'semantic' },
  { s: 3, t: 6, w: 0.05, type: 'semantic' },
]
const graph = fixIdx({ nodes, edges })
const idsOf = (r) => r.hits.map((h) => h.id)
const byId = (r, id) => r.hits.find((h) => h.id === id)

const off = recall(graph, 'alpha beta', { limit: 10, hops: 2 })
const offFalse = recall(graph, 'alpha beta', { limit: 10, hops: 2, ppr: false })
const on = recall(graph, 'alpha beta', { limit: 10, hops: 2, ppr: true })

ok('P1 默认无 ppr 字段（旧调用者回执原样）', off.ppr === undefined, JSON.stringify(off.ppr))
ok('P2 默认与 ppr:false 回执逐字节一致（含命中顺序与分数）',
  JSON.stringify(off.hits) === JSON.stringify(offFalse.hits) && offFalse.ppr === undefined)
const offString = recall(graph, 'alpha beta', { limit: 10, hops: 2, ppr: 'yes' })
const offNum = recall(graph, 'alpha beta', { limit: 10, hops: 2, ppr: 1 })
ok('P3 只有布尔 true 激活（字符串 / 数字无效）',
  offString.ppr === undefined && offNum.ppr === undefined && JSON.stringify(offString.hits) === JSON.stringify(off.hits))

ok('P4 开启 PPR 回执带参数账（damping/iterations/nodes/edges）',
  on.ppr && on.ppr.damping === 0.85 && on.ppr.iterations >= 1 && on.ppr.iterations <= 20 &&
  on.ppr.nodes === 7 && on.ppr.edges > 0, JSON.stringify(on.ppr))

const offRankB = idsOf(off).indexOf('b')
const offRankA = idsOf(off).indexOf('a')
const onRankB = idsOf(on).indexOf('b')
const onRankA = idsOf(on).indexOf('a')
ok('P5 关闭时单路 a 在 b 前面、b 已凭旧口径挤进榜内', offRankA >= 0 && offRankB > offRankA,
  `off a=${offRankA} b=${offRankB}`)
ok('P6 开启后多路 b 反超单路 a', onRankB >= 0 && onRankB < onRankA, `on a=${onRankA} b=${onRankB}`)
ok('P7 多路径加成真的抬高 b 的分数与 spread',
  byId(on, 'b').score > byId(off, 'b').score && byId(on, 'b').spread > byId(off, 'b').spread,
  `off b=${byId(off, 'b').score}/${byId(off, 'b').spread} on b=${byId(on, 'b').score}/${byId(on, 'b').spread}`)
ok('P8 旧口径漏掉的 c 被 PPR 捞回，b、c 的 why 都写明 PPR（即使 b 有旧单路）',
  byId(off, 'c') === undefined && byId(on, 'c') && byId(on, 'c').direct === 0 &&
  String(byId(on, 'c').why).includes('PPR') && String(byId(on, 'b').why).includes('PPR'),
  `off c=${Boolean(byId(off, 'c'))} on c=${JSON.stringify(byId(on, 'c'))} on b.why=${byId(on, 'b')?.why}`)
ok('P9 PPR 捞回的条目分数/扩散值按有效支撑显示', byId(on, 'c').score > 0 && byId(on, 'c').spread > 0,
  `c score=${byId(on, 'c')?.score} spread=${byId(on, 'c')?.spread}`)

const onL1 = recall(graph, 'alpha beta', { limit: 1, hops: 2, ppr: true })
ok('P10 limit=1 时不留保留位（PPR-only 一个都不塞）',
  onL1.hits.length === 1 && !idsOf(onL1).includes('c') && onL1.hits[0].id === off.hits[0].id,
  idsOf(onL1).join(','))
const onL5 = recall(graph, 'alpha beta', { limit: 5, hops: 2, ppr: true })
ok('P11 limit=5 时保留位恰好给一条 PPR-only', idsOf(onL5).includes('c') && onL5.hits.length === 5,
  idsOf(onL5).join(','))

// —— 同一套约束照旧生效 ——
const gDyn = fixIdx({
  nodes: [mk('s', 'alpha beta', 'alpha beta seed'), mk('m', 'unrelated mid', 'qqq www'), mk('t', 'unrelated tail', 'zzz xxx')],
  edges: [
    { s: 0, t: 1, w: 0.9, type: 'semantic' },
    { s: 1, t: 2, w: 0.9, type: 'semantic' },
  ],
})
const dynOn = recall(gDyn, 'alpha beta', { limit: 10, hops: 2, ppr: true })
const dynOff = recall(gDyn, 'alpha beta', { limit: 10, hops: 2, ppr: true, dynamicHops: false })
ok('P12 dynamicHops 默认拦第二跳软边：PPR 图也不伸到 tail',
  !idsOf(dynOn).includes('t') && dynOn.ppr.nodes < dynOff.ppr.nodes,
  `dyn ppr=${JSON.stringify(dynOn.ppr)} hits=${idsOf(dynOn).join(',')}`)
ok('P13 dynamicHops:false 时 tail 可达（阴性对照）',
  dynOff.ppr.nodes === 3 && idsOf(dynOff).includes('t'),
  `dynOff ppr=${JSON.stringify(dynOff.ppr)} hits=${idsOf(dynOff).join(',')}`)

const gCross = fixIdx({
  nodes: [mk('s', 'alpha beta', 'alpha beta seed', 'w1'), mk('x', 'other', 'unrelated', 'w2')],
  edges: [{ s: 0, t: 1, w: 0.9, type: 'semantic' }],
})
const crossOn = recall(gCross, 'alpha beta', { limit: 10, hops: 2, ppr: true })
const crossOff = recall(gCross, 'alpha beta', { limit: 10, hops: 2, ppr: true, crossWorkspace: false })
ok('P14 crossWorkspace:false 时 PPR 不跨工作区',
  idsOf(crossOn).includes('x') && crossOn.ppr.nodes === 2 &&
  !idsOf(crossOff).includes('x') && crossOff.ppr.nodes === 1,
  `on=${idsOf(crossOn).join(',')}/${crossOn.ppr.nodes} off=${idsOf(crossOff).join(',')}/${crossOff.ppr.nodes}`)

// —— 节点上限 500 ——
const huge = []
for (let i = 0; i < 550; i++) huge.push(mk('h' + i, 'h' + i, 'nothing'))
const gHuge = fixIdx({ nodes: huge, edges: [] })
const hugeOn = recall(gHuge, 'no-such-term', { limit: 3, seedIds: huge.map((x) => x.id), ppr: true })
ok('P15 活跃子图截在 500 节点（PPR_NODE_CAP）', hugeOn.ppr.nodes === 500 && hugeOn.hits.length === 3,
  `ppr.nodes=${hugeOn.ppr.nodes} hits=${hugeOn.hits.length}`)

// —— 工具层开关（源码级，不增 schema/字面量） ——
const idx = readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'index.js'), 'utf8')
ok('P16 工具层默认开 PPR、NEBULA_PPR=0 可回滚',
  /process\.env\.NEBULA_PPR/.test(idx) && /const pprOn\s*=/.test(idx) && /ppr:\s*pprOn/.test(idx))

// —— private 过滤：隐藏节点不能当多路径的桥 ——
const gHid = fixIdx({
  nodes: [
    mk('s1', 'alpha beta 一', 'alpha beta'),
    mk('s2', 'alpha beta 二', 'alpha beta'),
    mk('s3', 'alpha beta 三', 'alpha beta'),
    mk('s4', 'alpha beta 四', 'alpha beta'),
    mk('h', '别人的私事', 'secret bridge'),
    mk('b', '经私事才够到的可见条', 'visible target'),
  ],
  edges: [
    ...([0, 1, 2, 3].map((s) => ({ s, t: 4, w: 1, type: 'explicit' }))),
    { s: 4, t: 5, w: 1, type: 'explicit' },
  ],
})
const hideH = (id) => id === 'h'
const hidNo = recall(gHid, 'alpha beta', { limit: 10, hops: 2, ppr: true })
const hidOn = recall(gHid, 'alpha beta', { limit: 10, hops: 2, ppr: true, isHidden: hideH })
const hidOff = recall(gHid, 'alpha beta', { limit: 10, hops: 2, ppr: false, isHidden: hideH })
ok('P17 isHidden 时隐藏节点不进 PPR 子图，也不经它扩散给可见条',
  idsOf(hidNo).includes('b') && hidNo.ppr.nodes === 6 &&
  hidOn.ppr.nodes === 4 && hidOn.ppr.edges === 0 && !idsOf(hidOn).includes('b') && !idsOf(hidOn).includes('h'),
  `no=${idsOf(hidNo).join(',')}/${hidNo.ppr?.nodes} on=${idsOf(hidOn).join(',')}/nodes=${hidOn.ppr?.nodes}/edges=${hidOn.ppr?.edges}`)
ok('P18 关闭 PPR 时 isHidden 同样阻断旧扩散（阴性对照：不隐藏则可达）',
  idsOf(recall(gHid, 'alpha beta', { limit: 10, hops: 2 })).includes('b') &&
  !idsOf(hidOff).includes('b') && !idsOf(hidOff).includes('h'),
  `plain=${idsOf(recall(gHid, 'alpha beta', { limit: 10, hops: 2 })).join(',')} hiddenOff=${idsOf(hidOff).join(',')}`)
ok('P19 工具层把 exec.visibility.hidden 传进 recall（源码接线）',
  /isHidden:\s*hidden\s*\?/.test(idx) && /isHiddenId\(hidden, id\)/.test(idx))

// —— P664：结果名额已被本地强命中填满时，跨工作区的「另一半」仍须兑现保留 ——
const gLocalFull = fixIdx({
  nodes: [
    mk('a1', 'alpha beta 本地一', 'alpha beta seed one'),
    mk('a2', 'alpha beta 本地二', 'alpha beta seed two'),
    mk('a3', 'alpha beta 本地三', 'alpha beta seed three'),
    mk('a4', 'alpha beta 本地四', 'alpha beta seed four'),
    mk('b', '跨区乙', 'unrelated zzz', 'w2'),
    mk('c', '跨区丙', 'unrelated zzz', 'w2'),
  ],
  edges: [
    { s: 0, t: 4, w: 1, type: 'explicit' },
    { s: 0, t: 5, w: 1, type: 'explicit' },
  ],
})
const acrossOf = (r) => r.hits.filter((h) => h.ws === 'w2').map((h) => h.id)
const fullPlain3 = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: false })
ok('P664a 普通召回限额 3 已被本地强命中填满，仍保留两条跨区候选并只留最强本地首条',
  fullPlain3.hits.length === 3 && acrossOf(fullPlain3).length === 2 && idsOf(fullPlain3).includes('a1') &&
  idsOf(fullPlain3).includes('b') && idsOf(fullPlain3).includes('c') && !idsOf(fullPlain3).includes('a2'),
  `hits=${idsOf(fullPlain3).join(',')} across=${acrossOf(fullPlain3).join(',')}`)
const fullPpr3 = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: true })
ok('P664b 默认开启 PPR 时同样兑现两条跨区保留，不因满额跳过补位',
  fullPpr3.hits.length === 3 && acrossOf(fullPpr3).length === 2 && idsOf(fullPpr3).includes('a1') &&
  idsOf(fullPpr3).includes('b') && idsOf(fullPpr3).includes('c') && !idsOf(fullPpr3).includes('a2'),
  `hits=${idsOf(fullPpr3).join(',')} across=${acrossOf(fullPpr3).join(',')}`)
const fullPlain2 = recall(gLocalFull, 'alpha beta', { limit: 2, hops: 2, ppr: false })
const fullPpr2 = recall(gLocalFull, 'alpha beta', { limit: 2, hops: 2, ppr: true })
ok('P664c 限额 2 时普通与 PPR 都给两条跨区候选，正好用满名额',
  idsOf(fullPlain2).length === 2 && acrossOf(fullPlain2).length === 2 && acrossOf(fullPpr2).length === 2 &&
  ['b', 'c'].every((id) => idsOf(fullPlain2).includes(id) && idsOf(fullPpr2).includes(id)) &&
  [fullPlain2, fullPpr2].every((r) => r.hits.every((h) => h.across)),
  `plain=${idsOf(fullPlain2).join(',')} ppr=${idsOf(fullPpr2).join(',')}`)
const fullPlain1 = recall(gLocalFull, 'alpha beta', { limit: 1, hops: 2, ppr: false })
const fullPpr1 = recall(gLocalFull, 'alpha beta', { limit: 1, hops: 2, ppr: true })
ok('P664d 限额 1 放不下两条跨区候选，保持原首名且不超额',
  idsOf(fullPlain1).join(',') === 'a1' && idsOf(fullPpr1).join(',') === 'a1', `plain=${idsOf(fullPlain1)} ppr=${idsOf(fullPpr1)}`)
const gLocalOne = fixIdx({ nodes: gLocalFull.nodes.slice(0, 5), edges: [{ s: 0, t: 4, w: 1, type: 'explicit' }] })
const onePlain = recall(gLocalOne, 'alpha beta', { limit: 3, hops: 2, ppr: false })
const onePpr = recall(gLocalOne, 'alpha beta', { limit: 3, hops: 2, ppr: true })
ok('P664e 只有一个跨区候选可用时普通与 PPR 都保留它，余位仍给本地',
  idsOf(onePlain).length === 3 && idsOf(onePlain).includes('b') && acrossOf(onePlain).length === 1 &&
  idsOf(onePpr).length === 3 && idsOf(onePpr).includes('b') && acrossOf(onePpr).length === 1 &&
  onePpr.hits.every((h) => h.ws === 'w1' || h.id === 'b'),
  `plain=${idsOf(onePlain).join(',')} ppr=${idsOf(onePpr).join(',')}`)
const gLocalOnly = fixIdx({ nodes: gLocalFull.nodes.slice(0, 4), edges: [] })
const onlyPlain = recall(gLocalOnly, 'alpha beta', { limit: 3, hops: 2, ppr: false })
const onlyPpr = recall(gLocalOnly, 'alpha beta', { limit: 3, hops: 2, ppr: true })
ok('P664f 没有跨区候选时不凑数，普通与 PPR 的原排名不变',
  idsOf(onlyPlain).join(',') === 'a1,a2,a3' && idsOf(onlyPpr).join(',') === 'a1,a2,a3',
  `plain=${idsOf(onlyPlain).join(',')} ppr=${idsOf(onlyPpr).join(',')}`)
const nxPlain = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: false, crossWorkspace: false })
const nxPpr = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: true, crossWorkspace: false })
ok('P664g crossWorkspace:false 时普通与 PPR 都不带入跨区候选',
  idsOf(nxPlain).join(',') === 'a1,a2,a3' && idsOf(nxPpr).join(',') === 'a1,a2,a3' && nxPpr.hits.every((h) => !h.across),
  `plain=${idsOf(nxPlain).join(',')} ppr=${idsOf(nxPpr).join(',')}`)
const gArchivedCross = fixIdx({
  nodes: gLocalOne.nodes.map((n) => n.id === 'b' ? { ...n, status: 'archived' } : n),
  edges: gLocalOne.edges,
})
const archivedPlain = recall(gArchivedCross, 'alpha beta', { limit: 3, hops: 2, ppr: false })
const archivedPpr = recall(gArchivedCross, 'alpha beta', { limit: 3, hops: 2, ppr: true })
ok('P664h 归档的跨区节点不算可用候选，不挤掉仍在用的本地条目',
  idsOf(archivedPlain).join(',') === 'a1,a2,a3' && idsOf(archivedPpr).join(',') === 'a1,a2,a3',
  `plain=${idsOf(archivedPlain).join(',')} ppr=${idsOf(archivedPpr).join(',')}`)

const softEdges = [0, 1, 2, 3].flatMap((s) => [
  { s, t: 4, w: 0.05, type: 'semantic' },
  { s, t: 5, w: 0.03, type: 'semantic' },
])
const mkSeeds = () => [1, 2, 3, 4].map((n) => mk(`r${n}`, `alpha beta 种子${n}`, 'alpha beta seed'))
const reserveNodes = [...mkSeeds(), mk('pc', '跨区丙', 'unrelated zzz', 'w2'), mk('pd', '跨区丁', 'unrelated zzz', 'w2')]
const gOnlyReserve = fixIdx({ nodes: reserveNodes, edges: softEdges })
const reserveL3 = recall(gOnlyReserve, 'alpha beta', { limit: 3, hops: 2, ppr: true })
const reserveL5 = recall(gOnlyReserve, 'alpha beta', { limit: 5, hops: 2, ppr: true })
ok('P664i 跨区候选属于 PPR-only 时仍只占保留位：名额够放本地强命中就不为保底超额',
  idsOf(reserveL3).length === 3 && idsOf(reserveL3).filter((id) => id.startsWith('r')).length === 2 &&
  idsOf(reserveL5).join(',') === 'r1,r2,r3,r4,pc' && !idsOf(reserveL5).includes('pd'),
  `limit3=${idsOf(reserveL3).join(',')} limit5=${idsOf(reserveL5).join(',')}`)
const gMixedReserve = fixIdx({
  nodes: [...reserveNodes, mk('mb', '跨区乙', 'unrelated zzz', 'w2')],
  edges: [...softEdges, { s: 0, t: 6, w: 1, type: 'explicit' }],
})
const mixedReserve = recall(gMixedReserve, 'alpha beta', { limit: 5, hops: 2, ppr: true })
ok('P664j 主路径跨区候选与保留位跨区候选可同时兑现两条跨区；置换不增 PPR-only 数量',
  idsOf(mixedReserve).length === 5 && idsOf(mixedReserve).includes('mb') && idsOf(mixedReserve).includes('pc') &&
  !idsOf(mixedReserve).includes('pd') && mixedReserve.hits.filter((h) => h.ws === 'w1').length === 3 &&
  mixedReserve.hits.filter((h) => h.why.includes('PPR')).length === 2,
  `hits=${mixedReserve.hits.map((h) => `${h.id}:${h.score}:${h.spread}:${h.why}`).join(' | ')}`)
const hideCrossB = (id) => id === 'b'
const hiddenOnlyPlain = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: false, isHidden: hideCrossB })
const hiddenOnlyPpr = recall(gLocalFull, 'alpha beta', { limit: 3, hops: 2, ppr: true, isHidden: hideCrossB })
ok('P664k 隐藏的跨区候选不占保留位，不挤掉随后会被保留下来的可见条目',
  [hiddenOnlyPlain, hiddenOnlyPpr].every((r) => r.hits.length === 3 && !idsOf(r).includes('b') && idsOf(r).includes('c') &&
    r.hits.filter((h) => h.ws === 'w1').length === 2),
  `plain=${idsOf(hiddenOnlyPlain).join(',')} ppr=${idsOf(hiddenOnlyPpr).join(',')}`)
const hiddenDirectNodes = [
  mk('a1', 'alpha beta 本地一', 'alpha beta seed one'),
  mk('a2', 'alpha beta 本地二', 'alpha beta seed two'),
  mk('hb', 'beta 隐藏命中', 'beta hidden', 'w2'),
  mk('vc', '跨区丙', 'unrelated zzz', 'w2'),
  mk('vd', '跨区丁', 'unrelated zzz', 'w2'),
]
const gHiddenDirect = fixIdx({
  nodes: hiddenDirectNodes,
  edges: [
    { s: 0, t: 3, w: 0.7, type: 'explicit' },
    { s: 0, t: 4, w: 0.7, type: 'explicit' },
  ],
})
const hideDirect = (id) => id === 'hb'
const hiddenDirectPlain = recall(gHiddenDirect, 'alpha beta', { limit: 3, hops: 2, ppr: false, isHidden: hideDirect })
const hiddenDirectPpr = recall(gHiddenDirect, 'alpha beta', { limit: 3, hops: 2, ppr: true, isHidden: hideDirect })
ok('P664l 已排在结果里的隐藏强命中不算可见跨区配额，名额紧时由另外两条可见跨区候选替换',
  [hiddenDirectPlain, hiddenDirectPpr].every((r) =>
    r.hits.length === 3 && r.hits.every((h) => h.id !== 'hb') && idsOf(r).includes('a1') && acrossOf(r).length === 2),
  `plain=${hiddenDirectPlain.hits.map((h) => h.id).join(',')} ppr=${hiddenDirectPpr.hits.map((h) => h.id).join(',')}`)
const gHiddenDirectSlim = fixIdx({
  nodes: hiddenDirectNodes.filter((n) => n.id !== 'a2'),
  edges: [
    { s: 0, t: 2, w: 0.7, type: 'explicit' },
    { s: 0, t: 3, w: 0.7, type: 'explicit' },
  ],
})
const hiddenSlimPlain = recall(gHiddenDirectSlim, 'alpha beta', { limit: 2, hops: 2, ppr: false, isHidden: hideDirect })
const hiddenSlimPpr = recall(gHiddenDirectSlim, 'alpha beta', { limit: 2, hops: 2, ppr: true, isHidden: hideDirect })
ok('P664m 限额 2 时隐藏强命中已占普通名额，也可被换出，两条可见跨区候选都留下',
  [hiddenSlimPlain, hiddenSlimPpr].every((r) => r.hits.length === 2 && r.hits.every((h) => h.id !== 'hb' && h.ws === 'w2')),
  `plain=${idsOf(hiddenSlimPlain).join(',')} ppr=${idsOf(hiddenSlimPpr).join(',')}`)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail) { for (const b of bad) console.log('FAIL ' + b); process.exit(1) }
