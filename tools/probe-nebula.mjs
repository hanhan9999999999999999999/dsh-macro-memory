/**
 * 验收（0.2.158）：星图面板层——引力可调、局部图 N 跳、标签随距离淡出。
 *
 * 三件事分开验，因为坏的方式不一样：
 * 1) **纯函数**（space3d.js 里 neighborhoodIds / forceParams / labelAlpha）——在 vm 沙箱里
 *    真跑一遍，给边界值。这三个函数是「面板画成什么样」的唯一依据，写错了画面就是错的，
 *    但没有任何抛错会提醒你。
 * 2) **接线**（app.js / space3d.js 源码形状）——滑杆接上了吗、拖动时是不是每一像素都重排、
 *    存的值下次打开还生效吗。这些是「功能在但没人能用」的典型，只能靠断言源码。
 * 3) **单一来源**——面板的默认值来自渲染器导出的 FORCE_BASE，不和 create() 里那份 FORCE
 *    各写一遍。两份数字早晚分叉，分叉之后滑杆回到默认位置反而把布局弄坏。
 *
 * 面板是 iframe 里的静态文件，一个字节都不进请求前缀——所以这支探针也不启动 DSH、不碰真库。
 * 用法：node tools/probe-nebula.mjs
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'
import { brotliCompressSync, constants as zlibConstants } from 'node:zlib'
import { serialize } from 'node:v8'

import { DEMO_MEMORIES } from '../vendor/dsh-memory-nebula/lib/host/demo.js'
import { cacheName, implFingerprint, loadGraphCache, sourceSetKey } from '../vendor/dsh-memory-nebula/lib/host/graphcache.js'
import { INGEST_MAX_BYTES, appendIngest, ingestDir, scan } from '../vendor/dsh-memory-nebula/lib/host/adapters/ingest.js'
import { root } from './_root.mjs'

const WEB = join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'web')
const results = []
const check = (label, ok, extra = '') => {
  results.push({ label, ok, extra })
  console.log((ok ? 'PASS ' : 'FAIL ') + label + (extra ? '  ' + extra : ''))
}

// Web 侧文件是 CRLF 落盘的：正则里写换行之前先归一，否则带换行的接线断言会假红
const norm = (s) => s.replace(/\r\n/g, '\n')
const spaceSrc = norm(readFileSync(join(WEB, 'space3d.js'), 'utf8'))
const appSrc = norm(readFileSync(join(WEB, 'app.js'), 'utf8'))
const cssSrc = norm(readFileSync(join(WEB, 'style.css'), 'utf8'))
const htmlSrc = norm(readFileSync(join(WEB, 'index.html'), 'utf8'))
const renderSrc = norm(readFileSync(join(WEB, 'render.js'), 'utf8'))
const bpSrc = norm(readFileSync(join(WEB, 'blueprint.js'), 'utf8'))
const bpHtml = norm(readFileSync(join(WEB, 'blueprint.html'), 'utf8'))
const bpCss = norm(readFileSync(join(WEB, 'blueprint.css'), 'utf8'))
const bpStoreSrc = norm(readFileSync(join(WEB, 'blueprint-store.js'), 'utf8'))
const bpInspSrc = norm(readFileSync(join(WEB, 'blueprint-inspector.js'), 'utf8'))
const bpCanvasSrc = norm(readFileSync(join(WEB, 'blueprint-canvas.js'), 'utf8'))
const bpAllSrc = [bpSrc, bpStoreSrc, bpInspSrc, bpCanvasSrc].join('\n')
const hostBpSrc = norm(readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'blueprint.js'), 'utf8'))
const nebulaSrc = norm(readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'nebula.js'), 'utf8'))
const shareSrc = norm(readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'share.js'), 'utf8'))
const tokensCss = norm(readFileSync(join(WEB, 'tokens.css'), 'utf8'))

// ── 0. 白主题对比度：token 改深一点，别让「次要文字」白底糊成一片 ──────────
{
  const hex = (h) => { const n = h.replace('#', ''); return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255) }
  const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const lum = (h) => { const [r, g, b] = hex(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05) }
  const light = tokensCss.slice(tokensCss.indexOf("html[data-theme='light']"))
  const token = (name) => (light.match(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`)) || [])[1]
  const canvas = token('canvas')
  const pairs = [
    ['fg1', token('fg1'), canvas],
    ['fg2', token('fg2'), canvas],
    ['fg3', token('fg3'), canvas],
    ['fg3', token('fg3'), '#ffffff'],
    ['fg4', token('fg4'), '#ffffff'],
  ]
  const bad = pairs.filter(([, fg, bg]) => fg && bg && ratio(fg, bg) < 4.5).map(([n, fg, bg]) => `${n}@${bg}=${ratio(fg, bg).toFixed(2)}`)
  check('白主题 token 对比度 ≥ 4.5（fg1/fg2/fg3 对画布，fg3/fg4 对白面板）', bad.length === 0, bad.join(' '))
}

// ── 1. 在沙箱里把 space3d.js 跑起来，拿出它导出的纯函数 ────────────────────
// 只给 window：这个文件顶层只往 window.NebulaSpace 挂东西，碰 document 的部分都在 create() 里。
const noop = () => {}
const store = new Map()
const sandbox = {
  window: {},
  localStorage: {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  },
  document: { createElement: () => ({ style: {}, getContext: () => null, addEventListener: noop }) },
  requestAnimationFrame: () => 0,
  cancelAnimationFrame: noop,
  performance: { now: () => 0 },
  console,
}
sandbox.globalThis = sandbox
sandbox.self = sandbox.window

let NS = null
try {
  vm.runInNewContext(spaceSrc, sandbox, { filename: 'space3d.js' })
  NS = sandbox.window.NebulaSpace
} catch (err) {
  check('space3d.js 能在纯 window 沙箱里跑起来', false, String(err && err.message))
}
check('space3d.js 能在纯 window 沙箱里跑起来', !!NS)
check(
  '导出了三个纯函数与 FORCE_BASE',
  !!NS && typeof NS.neighborhoodIds === 'function' && typeof NS.forceParams === 'function' && typeof NS.labelAlpha === 'function' && !!NS.FORCE_BASE,
)

if (NS) {
  // ── 局部图：N 跳邻域 ────────────────────────────────────────────────────
  // A─B─C─D 一条链 + X─Y 一对孤岛 + Z 完全孤立
  const edges = [
    { a: 'A', b: 'B' },
    { a: 'B', b: 'C' },
    { a: 'C', b: 'D' },
    { a: 'X', b: 'Y' },
  ]
  const nb1 = NS.neighborhoodIds(edges, 'A', 1)
  check('1 跳：只到直接邻居', !!nb1 && [...nb1].sort().join(',') === 'A,B', nb1 ? [...nb1].sort().join(',') : 'null')
  const nb2 = NS.neighborhoodIds(edges, 'A', 2)
  check('2 跳：链上再走一格', !!nb2 && [...nb2].sort().join(',') === 'A,B,C', nb2 ? [...nb2].sort().join(',') : 'null')
  const nb3 = NS.neighborhoodIds(edges, 'A', 3)
  check('3 跳：整条链', !!nb3 && nb3.size === 4, nb3 ? String(nb3.size) : 'null')
  check('走不到的那对孤岛不会被拉进来', !!nb3 && !nb3.has('X') && !nb3.has('Y'))
  const nbIso = NS.neighborhoodIds(edges, 'Z', 4)
  check('完全孤立的点只留它自己（不是空图）', !!nbIso && nbIso.size === 1 && nbIso.has('Z'))
  check('depth = 0 返回 null（意思是回全图，不是空集合）', NS.neighborhoodIds(edges, 'A', 0) === null)
  check('没给 id 返回 null', NS.neighborhoodIds(edges, '', 3) === null)
  // vm 沙箱里造出来的 Set 和宿主的 Set 不是同一个构造器：只认「有没有 size」，不认 instanceof
check('边表是空的也不炸（只剩起点自己）', (() => { const nb = NS.neighborhoodIds([], 'A', 2); return !!nb && typeof nb.has === 'function' && nb.size === 1 && nb.has('A') })())
  check('坏边（缺端点 / null）被跳过', NS.neighborhoodIds([null, { a: 'A' }, { a: 'A', b: 'B' }], 'A', 1).size === 2)

  // ── 引力：界面值 → 力常数 ───────────────────────────────────────────────
  const dft = NS.forceParams({})
  check(
    '空参数回默认值',
    dft.repulse === NS.FORCE_BASE.repulse && dft.springRest === NS.FORCE_BASE.springRest && dft.clusterPull === NS.FORCE_BASE.clusterPull && dft.damping === NS.FORCE_BASE.damping,
  )
  check('越界往下夹（斥力 999999 → 20000）', NS.forceParams({ repulse: 999999 }).repulse === 20000)
  check('越界往上夹（弹簧 1 → 30）', NS.forceParams({ springRest: 1 }).springRest === 30)
  check('向心夹到 0.08', NS.forceParams({ clusterPull: 5 }).clusterPull === 0.08)
  check('阻尼夹到 0.96', NS.forceParams({ damping: 5 }).damping === 0.96)
  check('非数字回默认（不是 NaN）', NS.forceParams({ repulse: 'abc' }).repulse === NS.FORCE_BASE.repulse)
  check('null / undefined 值回默认', NS.forceParams({ damping: null }).damping === NS.FORCE_BASE.damping)

  // ── 标签透明度：一段曲线，不是开关 ─────────────────────────────────────
  check('近处全亮（500 < 1100）', NS.labelAlpha(500, 1100, 1900) === 1)
  check('窗口正中 0.5', Math.abs(NS.labelAlpha(1500, 1100, 1900) - 0.5) < 1e-9)
  check('远处全灭（2500 > 1900）', NS.labelAlpha(2500, 1100, 1900) === 0)
  check('边界上仍是 1 / 0', NS.labelAlpha(1100, 1100, 1900) === 1 && NS.labelAlpha(1900, 1100, 1900) === 0)
  check('窗口给反了不返回负数（退化成按近端一刀切）', NS.labelAlpha(1500, 1900, 1100) === 1 && NS.labelAlpha(2000, 1900, 1100) === 0)
  check('距离是 NaN 时返回 0（不写进去一堆 NaN alpha）', NS.labelAlpha(NaN, 1100, 1900) === 0)

  // ── 单一来源：create() 里那份 FORCE 与导出的 FORCE_BASE 必须同数 ────────
  const forceLit = spaceSrc.match(/const FORCE = \{[\s\S]*?\n    \}/)
  const lit = forceLit ? forceLit[0] : ''
  const grab = (k) => {
    const m = lit.match(new RegExp(`${k}:\\s*([\\d.]+)`))
    return m ? Number(m[1]) : NaN
  }
  check(
    'FORCE_BASE 与 create() 里的 FORCE 同数（面板默认值不另写一份）',
    grab('repulse') === NS.FORCE_BASE.repulse && grab('springRest') === NS.FORCE_BASE.springRest && grab('clusterPull') === NS.FORCE_BASE.clusterPull && grab('damping') === NS.FORCE_BASE.damping,
    `lit=${grab('repulse')}/${grab('springRest')}/${grab('clusterPull')}/${grab('damping')}`,
  )

  // ── P343：三维项目筛选与二维同键（projectPrimary 优先，旧图回退原始 project）──
  const pm = typeof NS.projectMatchesFilter === 'function' ? NS.projectMatchesFilter : null
  const pmMulti = pm ? pm({ project: 'Alpha,Gamma', projectPrimary: 'Alpha' }, new Set(['Alpha'])) : null
  const pmRawOnly = pm ? pm({ project: 'Alpha,Gamma', projectPrimary: 'Alpha' }, new Set(['Alpha,Gamma'])) : null
  const pmLegacy = pm ? pm({ project: 'Alpha', projectPrimary: null }, new Set(['Alpha'])) : null
  check(
    'P343a 3D 项目筛选按 projectPrimary（与 2D 同键）',
    !!pm && pmMulti === true && pmRawOnly === false && pmLegacy === true,
    `multi=${pmMulti} rawOnly=${pmRawOnly} legacy=${pmLegacy}`,
  )
  check(
    'P343b space3d 的 visible() 走 projectMatchesFilter',
    /if \(!projectMatchesFilter\(n, f\.projects\)\) return false/.test(spaceSrc),
  )
}

// ── 2. space3d.js 的接线 ───────────────────────────────────────────────────
check('局部图在 visible() 里收口（不各自为政）', /if \(state\.local && !state\.local\.has\(n\.id\)\) return false/.test(spaceSrc))
check('setLocal 走 neighborhoodIds，并记下 localId', /setLocal\(id, depth\) \{[\s\S]{0,400}neighborhoodIds\(state\.edges, id, depth\)[\s\S]{0,200}state\.localId = /.test(spaceSrc))
check('localInfo 给出「裁到几条」', /localInfo\(\) \{[\s\S]{0,200}count: state\.local\.size/.test(spaceSrc))
check('setForce 改的是真 FORCE 对象（不是另存一份）', /setForce\(ui\) \{[\s\S]{0,400}FORCE\.repulse = p\.repulse[\s\S]{0,200}FORCE\.springRest = p\.springRest/.test(spaceSrc))
check('setForce 之后丢掉布局缓存并重新收敛', /setForce\(ui\) \{[\s\S]{0,700}localStorage\.removeItem\(cacheKey\(\)\)[\s\S]{0,400}layout\(\)/.test(spaceSrc))
check('标签层接进了 drawLabels', /drawClusterLabels\(\)\n\s+drawFocusLabel\(\)\n\s+drawNodeLabels\(\)/.test(spaceSrc))
check('标签数量有上限（不是每颗星都写名字）', /rank >= 14/.test(spaceSrc))
check('悬停/选中的那颗不受上限限制', /if \(focus\) \{[\s\S]{0,200}cands\.indexOf\(f\) < 0/.test(spaceSrc))
check('标签文字截断（长标题不糊一行）', /function clipLabel\(text\) \{[\s\S]{0,200}slice\(0, 17\)/.test(spaceSrc))

// ── 3. app.js 的面板接线 ───────────────────────────────────────────────────
// 面板的兜底数字（渲染器还没加载时滑杆先显示的那几个数）必须与 FORCE_BASE 同数。
// 允许这份镜像存在，是因为 buildFilters 可能早于 space3d.js 加载；不允许它悄悄漂。
if (NS) {
  const fb = appSrc.match(/const base = \(NS && NS\.FORCE_BASE\) \|\| \{([^}]*)\}/)
  const nums = {}
  if (fb) for (const m of fb[1].matchAll(/(\w+):\s*([\d.]+)/g)) nums[m[1]] = Number(m[2])
  check(
    '面板兜底值与 FORCE_BASE 同数（漂了就是两套默认值）',
    fb && ['repulse', 'springRest', 'clusterPull', 'damping'].every((k) => nums[k] === NS.FORCE_BASE[k]),
    fb ? JSON.stringify(nums) : 'pattern-miss',
  )
}

check('四个引力滑杆的规格表在（key 全对）', ['repulse', 'springRest', 'clusterPull', 'damping'].every((k) => new RegExp(`key: '${k}'`).test(appSrc)))
check('引力存本机（localStorage）', /const FORCE_KEY = 'nebula\.force'/.test(appSrc) && /localStorage\.setItem\(FORCE_KEY/.test(appSrc))
check('拖动时只改数字，不重排（oninput 里没有 applyForceToStage）', (() => {
  const m = appSrc.match(/inp\.oninput = \(\) => \{[\s\S]*?\n      \}/)
  return !!m && !/applyForceToStage|setForce/.test(m[0])
})())
check('松手（onchange）才落盘 + 重排', /inp\.onchange = \(\) => \{[\s\S]{0,400}saveForceUI\(forceUI\)\n\s+applyForceToStage\(\)/.test(appSrc))
check('默认值从渲染器取（调 forceDefaults 里读 FORCE_BASE）', /const base = \(NS && NS\.FORCE_BASE\)/.test(appSrc))
check('存坏了不拦人（JSON.parse 包在 try 里）', /try \{\n\s+saved = JSON\.parse\(localStorage\.getItem\(FORCE_KEY\)/.test(appSrc))
check('建好渲染器就套用存下来的引力', /if \(state\.space3d\) applyForceToStage\(\)/.test(appSrc))
check('局部图滑杆 0–4 跳（0 = 全图）', /rangeL\.min = '0'[\s\S]{0,200}rangeL\.max = '4'/.test(appSrc))
check('局部图只对三维渲染器接线（r === state.space3d）', /if \(r === state\.space3d\) applyLocal\(id\)/.test(appSrc))
check('没选中就拖局部图会说一句（不静默）', /先点一颗星，局部图才知道从谁出发/.test(appSrc))
check('applyLocal 用 null 表示全图（不是空集合）', /state\.space3d\.setLocal\(null, 0\)/.test(appSrc))
// 1.11.35：引力与局部图合成一节（它们回答同一个问题「图里留多强的连接」），
// 判据跟着改成「这一整段能折叠、且默认收起」——原来钉的是 sectF/sectL 两个变量名，
// 那是形状不是行为；照旧钉名字只会逼着代码留两个空壳变量。
check('三维视图整段能折叠，且默认收起', /attachFold\(sect3d, 'f:3d', true\)/.test(appSrc))
check('三维滑杆不参与「重置筛选」（不然数字归零、画面没变）', /if \(r\.dataset && r\.dataset\.d3\) continue/.test(appSrc))
check('滑杆前的名字有样式（不然四个数字看不出是什么）', /\.slider \.k \{/.test(cssSrc))

// ── 3b. 星图详情 → 蓝图（反向长树）────────────────────────────────────────
// 写入口只该在真库上出现：快照与示例星系都没有后端可写，按钮露出来就是骗人。
check('只在可写的星图上给「挂进蓝图」入口（快照 / 示例不露）', /if \(!API\.snapshot && !API\.demo\) \{[\s\S]{0,400}挂进蓝图/.test(appSrc))
check('先读蓝图列表，再按 id 收编（memoryId 必须是当前这条）', /API\.base \+ '\/blueprints'/.test(appSrc) && /\/blueprint\/adopt[\s\S]{0,300}memoryId: n\.id/.test(appSrc))
check('收编完给一条去蓝图页的路（不是死路）', /API\.base \+ '\/blueprint\.html/.test(appSrc))

// 复制蓝图：按钮在信息栏，点下去走 /blueprint/duplicate 并把地址换成副本。
check('复制这张蓝图：按钮 + 调 /blueprint/duplicate + 地址换成副本', /id="btnDup"/.test(bpHtml) && /\/blueprint\/duplicate/.test(bpStoreSrc) && /searchParams\.set\('id',[\s\S]{0,200}history\.replaceState/.test(bpSrc))

// 导出/导入：按钮 + 走 /blueprint/export|import + 导入后换成新地址
check('导出 JSON：GET /blueprint/export 存成文件', /id="btnExport"/.test(bpHtml) && /\/blueprint\/export\?id=/.test(bpStoreSrc) && /URL\.createObjectURL/.test(bpSrc))
check('导入 JSON：读文件 → POST /blueprint/import → 打开新图', /id="importFile"/.test(bpHtml) && /\/blueprint\/import/.test(bpStoreSrc) && /JSON\.parse\(raw\)/.test(bpSrc))

// 发布预览：按钮 + GET /blueprint/preview + 把拦路原因写出来
check('发布预览：按钮 + GET /blueprint/preview + 显示会新建/更新的条数', /id="btnPreview"/.test(bpHtml) && /\/blueprint\/preview\?id=/.test(bpStoreSrc) && /data\.blockers/.test(bpSrc))

// 列表里删草稿：✕ 按钮 + 确认 + POST /blueprint?action=delete
check('列表里删草稿：菜单删除项 + action=delete + 删完打开下一张', /data-item-act="delete"/.test(bpHtml) && /action=delete/.test(bpStoreSrc) && /removeBlueprint/.test(bpSrc))

// 多父发布后同一条记忆会挂好几处：节点上给「N 处」，检查器里能一处一处跳。
check('多位置可视化：节点徽标 + 检查器里按位置跳转', /placesOf/.test(bpInspSrc) && /placesHtml/.test(bpInspSrc) && /data-goto=/.test(bpInspSrc) && /gotoPlace/.test(bpSrc) && /同一记忆挂了/.test(bpInspSrc))

// 同一条记忆的几张卡之间要有粉色虚线串起来，画布左下角给出图例，不能只靠徽标猜。
check('多位置视觉：同记忆虚线 + 画布图例', /same-wire/.test(bpCanvasSrc) && /sameHint/.test(bpHtml) && /stroke-dasharray/.test(bpCss) && /var\(--accent-2\)/.test(bpCss))
check('双父编辑：已发布节点选新父再挂一处，服务端拦住成环', /function addPlaceFieldHtml/.test(bpInspSrc) && /id="btnAddPlace"/.test(bpInspSrc) && /\/blueprint\/adopt/.test(bpStoreSrc) && /同一记忆不能挂在自己的下面/.test(hostBpSrc))
check('发布回滚：历史里带回滚按钮 + 服务端恢复 before 快照', /data-rollback/.test(bpSrc) && /function rollbackPublish/.test(bpSrc) && /\/blueprint\/rollback/.test(bpStoreSrc) && /canRollback/.test(hostBpSrc) && /restoredRows/.test(hostBpSrc))

// 「去蓝图页」不是回到第一张：链接带 id，页面按 id 直达。
check('蓝图深链：链接带 id，页面按 ?id= 打开那一张', /blueprint\.html\?id=/.test(appSrc) && /new URLSearchParams\(location\.search\)\.get\('id'\)/.test(bpSrc) && /resolveBlueprintId\(state\.list, want\)/.test(bpSrc))

// ── 4. 示例数据 / 引导层级 / 窄屏顶栏 ─────────────────────────────────────
// 这三类坏了不会抛错，只会让第一次打开的人看到「待办永远为空」「引导盖住按钮」
// 或「右侧按钮消失」，所以放进验收里。
const REAL_LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules', 'source']
const badDemoLevels = DEMO_MEMORIES.filter((n) => !REAL_LEVELS.includes(n.level))
check('示例数据只用真实库的层级', badDemoLevels.length === 0, badDemoLevels.map((n) => `${n.id}:${n.level}`).join(','))
const demoProject = DEMO_MEMORIES.filter((n) => n.level === 'project')
check(
  '示例 todo / quotes / decision 都归一成 project 子类',
  demoProject.some((n) => n.subcategory === 'todo') &&
    demoProject.some((n) => n.subcategory === 'decisions') &&
    !DEMO_MEMORIES.some((n) => ['todo', 'quotes', 'decision'].includes(n.level)),
)

const zOf = (selector) => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const m = new RegExp(`(?:^|\\n)[^{}]*${escaped}(?![\\w-])[^{}]*\\{[^}]*?z-index:\\s*(\\d+)`, 'm').exec(cssSrc)
  return m ? Number(m[1]) : null
}
const zOnboard = zOf('#onboard')
const zSearch = zOf('#searchwrap')
const zPanels = ['#cards', '#project-profile', '#boards', '#cmdk', '#linebar'].map((s) => zOf(s))
check(
  '新手引导低于搜索命中与所有面板（不再压住它们）',
  zOnboard != null && zSearch != null && zPanels.every((z) => z != null) && zOnboard < zSearch && zPanels.every((z) => zOnboard < z),
  `onboard=${zOnboard} search=${zSearch} panels=${zPanels.join('/')}`,
)
check(
  '打开面板 / 输入搜索时会主动收掉引导',
  ['openCards', 'openProject', 'openBoards', 'openCmdk', 'openLine'].every((name) =>
    new RegExp(`(?:async\\s+)?function ${name}\\([^)]*\\)[\\s\\S]{0,700}?retireOnboard\\(\\)`).test(appSrc),
  ) && /qInput\.addEventListener\('input'[\s\S]{0,420}retireOnboard\(\)/.test(appSrc),
)
check('项目画像的子类标签走翻译表，不直接漏 decisions / structure', /SUB_LABEL\[it\.subcategory\]/.test(appSrc))
check(
  '英文窄屏顶栏先收统计，按钮不被裁出视口',
  /@media \(max-width: 1100px\) \{[\s\S]{0,140}html\.lang-en #stats \{ display: none; \}/.test(cssSrc) &&
    /@media \(max-width: 900px\) \{[\s\S]{0,100}#topbar \{ gap: 8px; \}/.test(cssSrc),
)

// ── 4.5 项目轨与详情底栏（1.11.80） ───────────────────────────────────────
// 项目轨不是一个装饰块：它必须真的接上筛选、hover 能点亮凹包、点凹包能回到同一个入口。
check(
  '项目轨与详情底栏有稳定的 DOM 落点',
  /id="projectRail"/.test(htmlSrc) && /id="d-acts"/.test(htmlSrc) && /count\.id = 'projectCount'/.test(appSrc),
)
check(
  '左栏项目轨由 renderProjectRail 生成，且不再往 #filters 塞第二份项目列表',
  /function renderProjectRail\(graph\)/.test(appSrc) &&
    /renderProjectRail\(g\)/.test(appSrc) &&
    !/lx-proj/.test(appSrc) &&
    !/insertBefore\(projBox/.test(appSrc),
)
check(
  '项目行点击走唯一入口 setProjectFilter，hover 走 setProjectHover',
  /row\.onclick = \(\) => setProjectFilter\(p\)/.test(appSrc) &&
    /row\.onmouseenter = \(\) => setProjectHover\(p\)/.test(appSrc) &&
    /function setProjectFilter\(project\)/.test(appSrc) &&
    /f\.projects/.test(appSrc),
)
check(
  '过滤提示把项目筛选算作 active，重置会同时退掉项目轨高亮',
  /const active = !!\(f\.ws \|\| f\.levels \|\| f\.types \|\| f\.providers \|\| f\.projects/.test(appSrc) &&
    /paintProjectRailActive\(\)/.test(appSrc),
)
check(
  '画布凹包与项目轨双向接线：hoverProject + hullselect',
  /api\.hoverProject = function hoverProject\(project\)/.test(renderSrc) &&
    /state\.hoverProject/.test(renderSrc) &&
    /emit\('hullselect'/.test(renderSrc) &&
    /r\.on\('hullselect'/.test(appSrc),
)
check(
  '选中节点时只加亮所属项目，其他凹包降到 0.03',
  /const selProject = selNode \? projectLabelOf\(selNode\) : ''/.test(renderSrc) &&
    /fillAlpha = isSel \? 0\.15 : 0\.03/.test(renderSrc),
)
check(
  '详情操作条固定：复制 / 定位 / 条件式蓝图 / 关闭',
  /renderDetailActions\(d, n\)/.test(appSrc) &&
    /const bpId = n\.blueprintId \|\| d\.blueprintId/.test(appSrc) &&
    /bar\.appendChild\(copyId\)/.test(appSrc) &&
    /bar\.appendChild\(close\)/.test(appSrc) &&
    /\.d-acts \{[\s\S]{0,220}flex: none;/.test(cssSrc),
)
check(
  '详情里的证据 / 邻居可键盘打开，且有可见焦点环',
  /const keyboardRow = \(row, run, label\) => \{[\s\S]{0,420}ev\.target !== row[\s\S]{0,220}ev\.key !== 'Enter'[\s\S]{0,90}ev\.key !== ' '/.test(appSrc) &&
    /keyboardRow\(row, open, T\('查看证据：'\)/.test(appSrc) &&
    /keyboardRow\(openArea, open, T\('查看相邻记忆：'\)/.test(appSrc) &&
    /\.nbr-open:focus-visible,[\s\S]{0,120}\.d-origin-meta\[role='button'\]:focus-visible/.test(cssSrc),
)
check(
  '详情里的常用 / 同会话记忆也能键盘打开',
  /keyboardRow\(row, open, T\('查看常用记忆：'\)/.test(appSrc) &&
    /keyboardRow\(row, open, T\('查看同会话记忆：'\)/.test(appSrc) &&
    /\.nbr\[role='button'\]:focus-visible/.test(cssSrc),
)
check(
  '搜索与命令面板都是 combobox + listbox/option，上下键与 aria-activedescendant 同步',
  /<input id="q"[^>]*role="combobox"[^>]*aria-controls="hit-list"[^>]*aria-expanded="false"/.test(htmlSrc) &&
    /<div id="hits" role="region"/.test(htmlSrc) &&
    /list\.id = 'hit-list'/.test(appSrc) &&
    !/<div id="hits" tabindex=/.test(htmlSrc) &&
    /<input id="cmdk-input"[^>]*role="combobox"[^>]*aria-controls="cmdk-list"[^>]*aria-expanded="false"/.test(htmlSrc) &&
    /<div id="cmdk-list"[^>]*role="listbox"/.test(htmlSrc) &&
    /function setHitsOpen\(open\)/.test(appSrc) &&
    /list\.setAttribute\('role', 'listbox'\)/.test(appSrc) &&
    /row\.setAttribute\('role', 'option'\)/.test(appSrc) &&
    /row\.setAttribute\('aria-selected', 'false'\)/.test(appSrc) &&
    /setAttribute\('aria-activedescendant', active\.id\)/.test(appSrc) &&
    /r\.id = 'cmdk-opt-' \+ i/.test(appSrc) &&
    /input\.setAttribute\('aria-activedescendant', on\.id\)/.test(appSrc) &&
    /let cmdkReturnFocus = null/.test(appSrc) &&
    /const active = document\.activeElement[\s\S]{0,180}cmdkReturnFocus = active/.test(appSrc) &&
    /const back = cmdkReturnFocus[\s\S]{0,260}back\.focus/.test(appSrc) &&
    /seq !== cmdkSeq/.test(appSrc) &&
    /if \(seq !== state\.searchSeq \|\| q !== state\.query\) return/.test(appSrc) &&
    /ev\.key === 'Home'/.test(appSrc) &&
    /ev\.key === 'End'/.test(appSrc) &&
    /if \(!q\) \{\s+state\.hits = \[\]\s+state\.hitIndex = 0/.test(appSrc) &&
    /r\.classList\.toggle\('active', on\)/.test(appSrc) &&
    !/classList\.toggle\('on', k === state\.hitIndex\)/.test(appSrc),
)
check(
  '来源 / 体检 / 项目卡 / 画像 / 主线 / 看板行都能键盘打开，屏蔽恢复是真按钮',
  /mRow\.setAttribute\('aria-expanded', 'false'\)/.test(appSrc) &&
    /keyboardRow\(mRow, toggleMutes/.test(appSrc) &&
    /head\.setAttribute\('aria-expanded', 'false'\)/.test(appSrc) &&
    /keyboardRow\(head, toggleHygiene/.test(appSrc) &&
    /keyboardRow\(row, \(\) => showDetail\(jump\)/.test(appSrc) &&
    /keyboardRow\(title, openCard/.test(appSrc) &&
    /keyboardRow\(d, openRow/.test(appSrc) &&
    /keyboardRow\(text, goPosition/.test(appSrc) &&
    /keyboardRow\(src, goPosition/.test(appSrc) &&
    /keyboardRow\(row, openPeer/.test(appSrc) &&
    /let lineSeq = 0/.test(appSrc) &&
    /const seq = \+\+lineSeq[\s\S]{0,600}if \(seq !== lineSeq\) return/.test(appSrc) &&
    /function closeLine\(\) \{[\s\S]{0,100}lineSeq \+= 1/.test(appSrc) &&
    /row\.classList\.add\('is-click'\)/.test(appSrc) &&
    /keyboardRow\(row, onClick, T\('打开看板项：'\)/.test(appSrc) &&
    /const act = el\('button', 'bd-act', T\('恢复'\)\)/.test(appSrc) &&
    /act\.setAttribute\('aria-label', T\('恢复关联：'\) \+ pair\)/.test(appSrc) &&
    /#boards-body \.bd-row\.is-click:focus-visible/.test(cssSrc) &&
    /\.src-click:focus-visible,[\s\S]{0,420}\.pp-more:focus-visible,[\s\S]{0,120}#lb-body \.tl:focus-visible/.test(cssSrc),
)
check(
  '邻居可点区与「屏蔽」按钮同级，不嵌套交互控件',
  /const openArea = el\('div', 'nbr-open'\)/.test(appSrc) &&
    /row\.appendChild\(openArea\)/.test(appSrc) &&
    /openArea\.onclick = open/.test(appSrc) &&
    /if \(!API\.snapshot && !API\.demo\) row\.appendChild\(kill\)/.test(appSrc) &&
    !/keyboardRow\(row, open, T\('查看相邻记忆：'\)/.test(appSrc),
)
check(
  '单条记忆深链：复制带 focus、启动定位、关闭摘参数',
  /u\.searchParams\.set\('focus', n\.id\)/.test(appSrc) &&
    /u\.searchParams\.delete\('token'\)/.test(appSrc) &&
    /setFocusParam\(id\)/.test(appSrc) &&
    /setFocusParam\(null\)/.test(appSrc) &&
    !/function setFocusParam\(id\) \{[\s\S]{0,360}searchParams\.delete\('token'\)/.test(appSrc) &&
    /const focusId = \(params\.get\('focus'\) \|\| ''\)\.trim\(\)/.test(appSrc) &&
    /showDetail\(focusId, \{ focus: true, zoom: 2\.2 \}\)/.test(appSrc) &&
    /if \(!state\.detail\) showOnboard\(\)/.test(appSrc) &&
    /u\.searchParams\.delete\('focus'\)/.test(appSrc),
)
check(
  '详情请求有竞态保护：过期响应不覆盖新详情',
  /detailSeq: 0/.test(appSrc) &&
    /const seq = \+\+state\.detailSeq/.test(appSrc) &&
    /if \(seq !== state\.detailSeq\) return/.test(appSrc) &&
    /state\.detailSeq \+= 1/.test(appSrc),
)
check(
  '路径与项目画像也有竞态保护：旧响应不覆盖新面板',
  /let pathSeq = 0/.test(appSrc) &&
    /function closePath\(\) \{[\s\S]{0,120}pathSeq \+= 1/.test(appSrc) &&
    /async function showPath\(from, to\) \{[\s\S]{0,260}const seq = \+\+pathSeq/.test(appSrc) &&
    /res = await API\.path\(from, to\)[\s\S]{0,260}if \(seq !== pathSeq\) return/.test(appSrc) &&
    /let projectSeq = 0/.test(appSrc) &&
    /function closeProject\(\) \{[\s\S]{0,120}projectSeq \+= 1/.test(appSrc) &&
    /async function openProject\(name\) \{[\s\S]{0,360}const seq = \+\+projectSeq/.test(appSrc) &&
    /d = await API\.project\(project\)[\s\S]{0,260}if \(seq !== projectSeq\) return/.test(appSrc),
)
check(
  '项目卡片也有竞态保护：关掉或重开后旧响应不落盘',
  /let cardsSeq = 0/.test(appSrc) &&
    /function closeCards\(\) \{[\s\S]{0,120}cardsSeq \+= 1/.test(appSrc) &&
    /async function openCards\(\) \{[\s\S]{0,620}const seq = \+\+cardsSeq/.test(appSrc) &&
    /ov = await API\.overview\(\)[\s\S]{0,260}if \(seq !== cardsSeq\) return/.test(appSrc),
)
check(
  '看板请求有竞态保护：关掉或换页后旧数据不覆盖新面板',
  /let boardsSeq = 0/.test(appSrc) &&
    /function closeBoards\(\) \{[\s\S]{0,120}boardsSeq \+= 1/.test(appSrc) &&
    /async function renderBoards\(\) \{[\s\S]{0,280}const seq = \+\+boardsSeq/.test(appSrc) &&
    /ov = await API\.overview\(\)[\s\S]{0,280}if \(seq !== boardsSeq\) return/.test(appSrc) &&
    /async function renderBoardMute\(body, seq\)[\s\S]{0,300}if \(seq !== boardsSeq\) return/.test(appSrc),
)
check(
  '来源概览的并发刷新只让最后一次落盘',
  /let sourcesSeq = 0/.test(appSrc) &&
    /async function renderSources\(\) \{[\s\S]{0,180}const seq = \+\+sourcesSeq/.test(appSrc) &&
    /ov = await API\.overview\(\)[\s\S]{0,220}if \(seq !== sourcesSeq\) return/.test(appSrc) &&
    /const r = await API\.mutes\(\)[\s\S]{0,220}if \(seq !== sourcesSeq\) return/.test(appSrc),
)
check(
  '项目画像的「只看这个项目」同步左栏项目轨高亮',
  /const only = el\('button', 'pp-act', T\('只看这个项目'\)\)[\s\S]{0,520}state\.filter\.projects = new Set\(\[d\.project \|\| project\]\)[\s\S]{0,180}paintProjectRailActive\(\)/.test(appSrc),
)
check(
  '项目卡片/看板/画像打开时焦点进面板，关闭后还给触发者',
  /const modalReturnFocus = new WeakMap\(\)/.test(appSrc) &&
    /function enterModal\(box, preferred, trigger\)[\s\S]{0,900}modalReturnFocus\.set\(box, \{ preferred: back, fallback \}\)/.test(appSrc) &&
    /function leaveModal\(box\)[\s\S]{0,900}canRestoreFocus\(kept\.preferred\)[\s\S]{0,260}canRestoreFocus\(kept\.fallback\)/.test(appSrc) &&
    /function closeCards\(\) \{[\s\S]{0,180}leaveModal\(box\)/.test(appSrc) &&
    /function closeBoards\(\) \{[\s\S]{0,180}leaveModal\(box\)/.test(appSrc) &&
    /function closeProject\(\) \{[\s\S]{0,240}leaveModal\(box\)/.test(appSrc) &&
    /enterModal\(box, \$\('#cards-close'\), trigger\)/.test(appSrc) &&
    /enterModal\(box, \$\('#boards-close'\), trigger\)/.test(appSrc) &&
    /enterModal\(box, \$\('#pp-close'\), trigger\)/.test(appSrc) &&
    /id="cards" hidden role="dialog" aria-modal="true"/.test(htmlSrc) &&
    /id="boards" hidden role="dialog" aria-modal="true"/.test(htmlSrc),
)
check(
  '面板直切先抓住真实触发者，首选不可见才退回旧面板入口',
  /function canRestoreFocus\(node\)[\s\S]{0,700}getClientRects\(\)\.length[\s\S]{0,220}visibility !== 'hidden'/.test(appSrc) &&
    /async function openCards\(\) \{[\s\S]{0,320}const trigger = document\.activeElement[\s\S]{0,340}closeProject\(\)[\s\S]{0,220}enterModal\(box, \$\('#cards-close'\), trigger\)/.test(appSrc) &&
    /async function openProject\(name\) \{[\s\S]{0,520}const trigger = document\.activeElement[\s\S]{0,420}closeCards\(\)[\s\S]{0,480}enterModal\(box, \$\('#pp-close'\), trigger\)/.test(appSrc) &&
    /async function openBoards\(tab\) \{[\s\S]{0,320}const trigger = document\.activeElement[\s\S]{0,340}closeProject\(\)[\s\S]{0,220}enterModal\(box, \$\('#boards-close'\), trigger\)/.test(appSrc),
)
check(
  '详情抽屉关闭时焦点回到打开它的元素',
  /let detailReturnFocus = null/.test(appSrc) &&
    /async function showDetail\(id, opts\) \{[\s\S]{0,420}detailReturnFocus = canRestoreFocus\(active\)/.test(appSrc) &&
    /function closeDetail\(\) \{[\s\S]{0,620}if \(back\) focusRestore\(back\)/.test(appSrc),
)
check(
  '详情抽屉关闭时移出 Tab 顺序与可访问性树',
  /<aside id="detail"[^>]*\binert\b[^>]*aria-hidden="true"/.test(htmlSrc) &&
    /async function showDetail\(id, opts\) \{[\s\S]{0,900}detailBox\.inert = false[\s\S]{0,160}removeAttribute\('aria-hidden'\)/.test(appSrc) &&
    /function closeDetail\(\) \{[\s\S]{0,420}box\.inert = true[\s\S]{0,160}setAttribute\('aria-hidden', 'true'\)/.test(appSrc),
)
check(
  '项目卡片与看板互斥：打开一个会收起另一个',
  /async function openCards\(\) \{[\s\S]{0,520}closeBoards\(\)/.test(appSrc) &&
    /async function openBoards\(tab\) \{[\s\S]{0,420}closeCards\(\)/.test(appSrc),
)
check(
  '不在当前页的深链：定位按钮说明原因，不假装能跳',
  /const onPage = !state\.nodeById \|\| state\.nodeById\.has\(n\.id\)/.test(appSrc) &&
    /focus\.setAttribute\('aria-disabled', onPage \? 'false' : 'true'\)/.test(appSrc) &&
    /这条记忆不在当前这一页/.test(appSrc) &&
    !/focus\.disabled = !onPage/.test(appSrc),
)
check(
  '深链指向已删除的记忆会收起详情并清掉 focus',
  /这条记忆已经不在了[\s\S]{0,160}closeDetail\(\)/.test(appSrc),
)
check(
  '详情抽屉压在画布悬停提示之上，不被 tip 盖住',
  /#detail \{[\s\S]{0,220}z-index: 41;/.test(cssSrc) && /#tip \{[\s\S]{0,140}z-index: 40;/.test(cssSrc),
)
check(
  '详情打开时图例真正让位（动画不会把它留在上层）',
  /body\.has-detail #legend \{ opacity: 0; pointer-events: none; animation: none; \}/.test(cssSrc),
)
check(
  '窄屏详情改成底部 sheet，不再从右侧挤出屏幕',
  /@media \(max-width: 640px\) \{[\s\S]{0,260}#detail \{[\s\S]{0,180}transform: translateY\(calc\(100% \+ 24px\)\)/.test(cssSrc),
)
check('render 的项目分组函数仍由凹包库提供', /window\.NebulaHull/.test(renderSrc) && /buildHulls\(visNodes/.test(renderSrc))
check(
  '画布按主项目分组、按主项目筛选，并兼容旧手动轮廓 key',
  /projectPrimary/.test(renderSrc) &&
    /f\.projects\.has\(projectLabelOf\(n\)\)/.test(renderSrc) &&
    /legacyKeys/.test(renderSrc) &&
    /state\.regions\.get\(String\(hull\.key\)\)/.test(renderSrc),
)
check(
  '左栏项目轨按主项目计数，不把复合串当独立项目',
  /n\.projectPrimary/.test(appSrc) && /counts\.set\(p/.test(appSrc) && /latest\.set\(p/.test(appSrc),
)
check(
  '项目轨把来源节点排除在项目之外',
  /kind === 'source'/.test(appSrc) && /level === 'source'/.test(appSrc) && /continue/.test(appSrc),
)
check(
  'LOD 聚合、边跳过与节点跳过都读同一个主项目键',
  /const ak = projectKeyOf\(a\)/.test(renderSrc) &&
    /const bk = projectKeyOf\(b\)/.test(renderSrc) &&
    /const hullKey = projectKeyOf\(n\)/.test(renderSrc),
)
check(
  'HTTP 分页节点保留主项目字段；旧缓存的缺失值留 null，前端才能回退原始 project',
  /projectPrimary:\s*n\.projectPrimary == null \? null : n\.projectPrimary/.test(nebulaSrc) &&
    /project:\s*n\.project/.test(nebulaSrc),
)

// ── 4.5 连接可见性：默认只看焦点一跳，顶栏可切全量 ───────────────────────
// 这是「画面默认长什么样」的判据：边是每帧主循环里画的，没接上不会报错，只会满屏线。
check(
  '顶栏分成主视图 / 画布控制 / 工具三段，并有窄屏 ⋯ 入口',
  /class="tb-zone tb-views"/.test(htmlSrc) &&
    /class="tb-zone tb-canvas"/.test(htmlSrc) &&
    /class="tb-zone tb-tools" id="tb-tools"/.test(htmlSrc) &&
    /id="btn-more"[^>]*aria-controls="tb-tools"/.test(htmlSrc),
)
check(
  '「全部连接」是 switch，初始 aria-checked=false',
  /id="btn-edges"[^>]*role="switch"[^>]*aria-checked="false"/.test(htmlSrc) &&
    /id="btn-edges"[^>]*aria-label="全部连接"/.test(htmlSrc),
)
check(
  '窄屏工具组收进 ⋯，展开时复用同一组 DOM',
  /\.tb-more \{ display: none;/.test(cssSrc) &&
    /@media \(max-width: 900px\) \{[\s\S]{0,260}\.tb-more \{ display: inline-flex; \}/.test(cssSrc) &&
    /#topbar \.tb-tools\.open \{ display: flex; \}/.test(cssSrc) &&
    /toolTray\.classList\.toggle\('open', open\)/.test(appSrc) &&
    /moreBtn\.setAttribute\('aria-expanded', open \? 'true' : 'false'\)/.test(appSrc) &&
    /requestAnimationFrame\(\(\) => toolTray\.querySelector\('button, a\[href\]'\)\?\.focus\(\)\)/.test(appSrc),
)
check(
  'app 把连接开关写成 aria-checked，不再写 aria-pressed',
  /btn\.setAttribute\('aria-checked', state\.showAllEdges \? 'true' : 'false'\)/.test(appSrc) &&
    !/btn\.setAttribute\('aria-pressed', state\.showAllEdges/.test(appSrc),
)
check('2D 默认关闭全量连接', /showAllEdges:\s*false/.test(renderSrc))
check(
  '2D 边循环只保留焦点一跳（无焦点则全不画）',
  /if \(!showAll && \(!focus \|\| \(e\.a !== focus && e\.b !== focus\)\)\) continue/.test(renderSrc),
)
check('2D 远景簇级边默认不画', /if \(showClusterEdges\) drawClusterLinks\(state\.grids\.links\)/.test(renderSrc))
check('2D 暴露 setShowAllEdges', /api\.setShowAllEdges = function setShowAllEdges/.test(renderSrc))
check('3D 默认关闭全量连接', /showAllEdges:\s*false/.test(spaceSrc))
check(
  '3D 边循环只保留焦点一跳（无焦点则全不画）',
  /if \(!showAll && \(!focus \|\| \(e\.a !== focus && e\.b !== focus\)\)\) continue/.test(spaceSrc),
)
check('3D 离开画布会清 hover', /canvas\.addEventListener\('pointerleave'/.test(spaceSrc) && /state\.hover = null/.test(spaceSrc))
check('3D 暴露 setShowAllEdges', /setShowAllEdges\(on\) \{/.test(spaceSrc))
check(
  'app 切换时同时写 2D 与 3D',
  /\[state\.stage2d, state\.space3d\]/.test(appSrc) && /setShowAllEdges\(state\.showAllEdges\)/.test(appSrc),
)
check(
  'app 把开关持久化到 localStorage',
  /EDGE_ALL_KEY = 'nebula\.edges\.all'/.test(appSrc) && /localStorage\.setItem\(EDGE_ALL_KEY/.test(appSrc),
)
check(
  '离线快照构建器读到了 tokens.css 与 theme.js',
  /'tokens\.css'/.test(shareSrc) && /'theme\.js'/.test(shareSrc) && /inlineScript\(theme\)/.test(shareSrc),
)

// 快照是单文件：漏内联一个样式底座，导出的页面就会黑字透明底。
// 这里真拼一份最小快照，断言 tokens 变量与 theme.js 都在文件里、没有留下取不到的外部引用。
{
  const now = Date.now()
  const one = {
    id: 'probe:snapshot', label: '快照探针', title: '快照探针', ws: 'probe', wsTitle: '快照探针',
    level: 'fact', project: 'probe', status: 'active', importance: 2, hits: 1,
    createdAt: now, updatedAt: now, cluster: 0, content: '只用来验证单文件快照。', keywords: ['快照'], degree: 0,
  }
  const { buildShareHtml } = await import('../vendor/dsh-memory-nebula/lib/host/share.js')
  const built = await buildShareHtml(
    {
      signature: 'probe',
      nodes: [one],
      publicGraph: () => ({ nodes: [one], edges: [], clusters: [], stats: { nodes: 1, edges: 0 }, sources: [] }),
      overview: () => ({
        stats: { nodes: 1, edges: 0 },
        workspaces: [],
        sources: [],
        cards: null,
        truth: { total: 1, groups: [], scoped: false },
        externals: null,
        hygiene: null,
      }),
    },
    { version: '0.0.0-probe', build: now },
    {},
  )
  check(
    '单文件快照内联主题变量与 theme.js（黑字透明底的回归）',
    built.html.includes('--overlay:') &&
      built.html.includes('NebulaTheme') &&
      built.html.includes('<title>宏记忆 · 星图 · 离线快照</title>') &&
      !built.html.includes('href="tokens.css"') &&
      !built.html.includes('src="theme.js"'),
    `${built.bytes} B`,
  )
}

// ── 4.6 项目归属：拆分成员 + 工作区主导项目 ───────────────────────────────
// 星图的凹包、左栏项目轨、筛选都读同一套字段。这里用最小图钉死口径：
// 复合串不能自成一区；`全局` 不能压过具体项目；主导项目按本工作区出现次数选。
{
  const { buildGraph } = await import('../vendor/dsh-memory-nebula/lib/host/graph.js')
  const mk = (id, project) => ({
    id, uid: id, ws: '/ws/project-probe', wsTitle: '项目口径探针', level: 'fact',
    title: id, label: id, content: '独立正文 ' + id, project,
    importance: 2, createdAt: 1, updatedAt: 1, keywords: [],
  })
  const graph = buildGraph({
    now: 1,
    nodes: [
      mk('p1', 'Remote Connect DSH'),
      mk('p2', 'Remote Connect DSH'),
      mk('p3', 'Remote Connect DSH'),
      mk('p4', 'dsh'),
      mk('p5', 'Remote Connect DSH,全局'),
      mk('p6', 'dsh,Remote Connect DSH'),
      mk('p7', '全局'),
    ],
  })
  const byId = new Map(graph.nodes.map((n) => [n.id, n]))
  const p5 = byId.get('p5')
  const p6 = byId.get('p6')
  check(
    '复合项目按工作区主导项目选主项目',
    p5 && p5.projectPrimary === 'Remote Connect DSH' && p6 && p6.projectPrimary === 'Remote Connect DSH',
    `p5=${p5 && p5.projectPrimary} p6=${p6 && p6.projectPrimary}`,
  )
  check(
    '全局不会压过具体项目，单独归属仍保留全局',
    byId.get('p7') && byId.get('p7').projectPrimary === '全局',
    byId.get('p7') && byId.get('p7').projectPrimary,
  )

  const sourced = buildGraph({
    now: 1,
    nodes: [
      mk('s1', 'Alpha'),
      Object.assign(mk('s2', 'Alpha'), { content: '这条正文提到了 memory-nebula。' }),
    ],
    inventory: { plugins: [{ name: 'memory-nebula', description: '探针来源' }] },
  })
  const src = sourced.nodes.find((n) => n.kind === 'source')
  check(
    '来源节点不参与项目归属',
    src && src.projectPrimary === '',
    src ? JSON.stringify({ project: src.project, primary: src.projectPrimary }) : '没有来源节点',
  )
}

// ── 4.7 全局项目识别：自定义 promptLang 标签与 global 都要生效（P325）──────
{
  const graphMod = await import('../vendor/dsh-memory-nebula/lib/host/graph.js')
  const { buildGraph } = graphMod
  const customGlobal = (v) => typeof v === 'string' && v.trim().toLowerCase() === '全齐'
  const node = (id, project, ws = '/ws/p325', wsTitle = 'P325 探针区', keywords = []) => ({
    id, uid: id, ws, wsTitle, level: 'fact', title: id, label: id,
    content: `P325 独立正文 ${id}`, project, importance: 2, createdAt: 1, updatedAt: 1, keywords,
  })

  const primary = buildGraph({
    now: 1,
    isGlobalProject: customGlobal,
    nodes: [
      node('g1', '全齐,alpha'),
      node('g2', '全齐'),
      node('g3', '全齐'),
      node('g4', '全齐'),
    ],
  })
  const primaryById = new Map(primary.nodes.map((n) => [n.id, n]))
  check(
    'P325a 自定义全局标签不压具体项目，单项目全局仍保留',
    primaryById.get('g1')?.projectPrimary === 'alpha' && primaryById.get('g4')?.projectPrimary === '全齐',
    `g1=${primaryById.get('g1')?.projectPrimary} g4=${primaryById.get('g4')?.projectPrimary}`,
  )

  const globalBridge = buildGraph({
    now: 1,
    isGlobalProject: customGlobal,
    nodes: [
      node('cg1', '全齐', '/ws/p325a', 'A 区', ['p325global']),
      node('cg2', '全齐', '/ws/p325b', 'B 区', ['p325global']),
    ],
  })
  const hasProjectWhy = (g) => g.edges.some((e) => (e.why || []).some((w) => w.includes('跨工作区同项目')))
  const controlBridge = buildGraph({
    now: 1,
    nodes: [
      node('cb1', 'beta', '/ws/p325a', 'A 区', ['p325control']),
      node('cb2', 'beta', '/ws/p325b', 'B 区', ['p325control']),
    ],
  })
  check(
    'P325b 自定义全局跨工作区不当项目桥，普通项目仍当桥',
    !hasProjectWhy(globalBridge) && hasProjectWhy(controlBridge),
    `global=${globalBridge.edges.length} control=${controlBridge.edges.length}`,
  )

  const defaultGlobal = buildGraph({
    now: 1,
    nodes: [
      node('dg1', 'global', '/ws/p325a', 'A 区', ['p325global2']),
      node('dg2', 'global', '/ws/p325b', 'B 区', ['p325global2']),
      node('lg1', 'global,Gamma'),
      node('lg2', 'global'),
      node('lg3', 'global'),
    ],
  })
  const defaultById = new Map(defaultGlobal.nodes.map((n) => [n.id, n]))
  check(
    'P325c 默认 global 全局别名同样不连项目桥、不压具体项目',
    !hasProjectWhy(defaultGlobal) && defaultById.get('lg1')?.projectPrimary === 'Gamma',
    `bridge=${hasProjectWhy(defaultGlobal)} lg1=${defaultById.get('lg1')?.projectPrimary}`,
  )

  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const nb = new Nebula({ isGlobalProject: customGlobal })
  const sig = 'p325-probe'
  nb.signature = sig
  nb.nodes = [
    { ...node('n1', '全齐', '/ws/p325', '甲区'), content: 'P325 口供：以这条为准。', status: 'active', subcategory: null },
    { ...node('n2', '全齐', '/ws/p325', '甲区'), content: 'P325 另一条。', status: 'active', subcategory: null },
  ]
  nb.graph = { nodes: nb.nodes.map((n) => ({ id: n.id, degree: 0 })), edges: [] }
  nb._hygiene = { sig, value: { total: 0, counts: {}, items: {} } }
  nb._cards = null
  nb._truth = null
  const card = nb.cards().cards[0]
  const truth = nb.truthSources()
  check(
    'P325d 卡片项目不含自定义全局标签，单一真源归到工作区名',
    card && card.projects.length === 0 && truth.groups.some((g) => g.project === '甲区') && !truth.groups.some((g) => g.project === '全齐'),
    `projects=${JSON.stringify(card?.projects)} truth=${JSON.stringify(truth.groups.map((g) => g.project))}`,
  )

  const nebulaIndexSrc = norm(readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'index.js'), 'utf8'))
  const nebulaLiveSrc = norm(readFileSync(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'live.js'), 'utf8'))
  const wired =
    /import\s*\{[^}]*isGlobalProject[^}]*\}\s*from\s*['"]\.\.\/\.\.\/meow-memory\/lib\/index\.js['"]/.test(nebulaIndexSrc) &&
    /new LiveEngine\(\{[^}]*isGlobalProject/s.test(nebulaIndexSrc) &&
    /constructor\(\{[^}]*isGlobalProject/s.test(nebulaLiveSrc) &&
    /new mod\.Nebula\(\{\s*isGlobalProject/s.test(nebulaLiveSrc)
  check('P325e isGlobalProject 从非热入口注入并传进热载 Nebula', wired, '')
}

// ── 4.8 项目画像按项目成员过滤（P331）──────────────────────────────────────
{
  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const mkProfileNode = (id, project, extra = {}) => ({
    id, uid: id, ws: '/ws/p331', wsTitle: 'P331 项目画像', level: 'fact', status: 'active',
    title: id, label: id, content: `P331 正文 ${id}`, project, importance: 2,
    createdAt: 1, updatedAt: 1, keywords: [], ...extra,
  })
  const nb = new Nebula()
  nb.signature = 'p331-profile'
  nb.nodes = [
    mkProfileNode('pp1', 'Alpha,Gamma'),
    mkProfileNode('pp2', 'Alpha'),
    mkProfileNode('pp3', 'Gamma'),
    mkProfileNode('pp4', 'Beta'),
    mkProfileNode('pp5', 'Alpha,global'),
  ]
  nb.graph = { nodes: nb.nodes.map((n) => ({ id: n.id, degree: 0 })), edges: [] }
  const alpha = nb.projectProfile('Alpha')
  const gamma = nb.projectProfile('Gamma')
  const beta = nb.projectProfile('Beta')
  check(
    'P331a 项目画像包含共享该项目的多项目条目（含全局别名）',
    alpha.total === 3 && ['pp1', 'pp2', 'pp5'].every((id) => alpha.recent.some((x) => x.id === id)),
    `alpha.total=${alpha.total} recent=${alpha.recent.map((x) => x.id).join(',')}`,
  )
  check(
    'P331b 另一个共享项目也按成员收齐',
    gamma.total === 2 && ['pp1', 'pp3'].every((id) => gamma.recent.some((x) => x.id === id)),
    `gamma.total=${gamma.total} recent=${gamma.recent.map((x) => x.id).join(',')}`,
  )
  check(
    'P331c 阴性对照：无关项目不混入多项目条目',
    beta.total === 1 && beta.recent.length === 1 && beta.recent[0].id === 'pp4',
    `beta.total=${beta.total} recent=${beta.recent.map((x) => x.id).join(',')}`,
  )
  const customGlobal = (v) => typeof v === 'string' && v.trim() === '全齐'
  const nbc = new Nebula({ isGlobalProject: customGlobal })
  nbc.signature = 'p331-custom-global'
  nbc.nodes = [mkProfileNode('pc1', 'Alpha,全齐'), mkProfileNode('pc2', 'Alpha')]
  nbc.graph = { nodes: nbc.nodes.map((n) => ({ id: n.id, degree: 0 })), edges: [] }
  const alphaCustom = nbc.projectProfile('Alpha')
  check(
    'P331d 自定义全局标签不挡住同条目的真实项目',
    alphaCustom.total === 2 && ['pc1', 'pc2'].every((id) => alphaCustom.recent.some((x) => x.id === id)),
    `total=${alphaCustom.total} recent=${alphaCustom.recent.map((x) => x.id).join(',')}`,
  )
}

// ── 4.9 范围导出按项目成员过滤（P332）──────────────────────────────────────
{
  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const mkExportNode = (id, project) => ({
    id, uid: id, ws: '/ws/p332', wsTitle: 'P332 范围导出', level: 'fact', status: 'active',
    title: id, label: id, content: `P332 正文 ${id}`, project, importance: 2, provider: 'probe',
    createdAt: 1, updatedAt: 1, keywords: [],
  })
  const nb = new Nebula()
  nb.signature = 'p332-export'
  nb.nodes = [
    mkExportNode('pe1', 'Alpha,Gamma'),
    mkExportNode('pe2', 'Alpha'),
    mkExportNode('pe3', 'Gamma'),
    mkExportNode('pe4', 'Beta'),
    mkExportNode('pe5', 'Alpha,global'),
  ]
  nb.ledgers = []
  nb.graph = {
    nodes: nb.nodes.map((n, i) => ({
      i, id: n.id, uid: n.uid, ws: n.ws, wsTitle: n.wsTitle, title: n.title, label: n.label,
      project: n.project, level: n.level, provider: n.provider, importance: n.importance,
      degree: 1, cluster: '',
    })),
    edges: [],
    clusters: [],
    stats: { nodes: 5, edges: 0, workspaces: 1, sessions: 0, orphans: 5, avgDegree: 0, byWorkspace: {}, byLevel: {} },
  }
  const alpha = nb.exportReport({ format: 'json', scope: 'project:alpha' })
  check(
    'P332a 项目范围导出包含共享该项目的多项目条目（含全局别名）',
    alpha.scope?.nodes === 3 && ['pe1', 'pe2', 'pe5'].every((id) => alpha.nodes.some((n) => n.id === id)),
    `nodes=${alpha.scope?.nodes} ids=${(alpha.nodes || []).map((n) => n.id).join(',')}`,
  )
  const gamma = nb.exportReport({ format: 'json', scope: 'project:gamma' })
  check(
    'P332b 另一个共享项目也按成员导出',
    gamma.scope?.nodes === 2 && ['pe1', 'pe3'].every((id) => gamma.nodes.some((n) => n.id === id)),
    `nodes=${gamma.scope?.nodes} ids=${(gamma.nodes || []).map((n) => n.id).join(',')}`,
  )
  const beta = nb.exportReport({ format: 'json', scope: 'project:beta' })
  check(
    'P332c 阴性对照：无关项目不混入多项目条目',
    beta.scope?.nodes === 1 && beta.nodes.length === 1 && beta.nodes[0].id === 'pe4',
    `nodes=${beta.scope?.nodes} ids=${(beta.nodes || []).map((n) => n.id).join(',')}`,
  )
  const none = nb.exportReport({ format: 'json', scope: 'project:NoSuch' })
  check(
    'P332d 不存在的项目范围仍报没有记忆',
    typeof none.error === 'string' && none.error.includes('这个范围里没有记忆'),
    `error=${none.error}`,
  )
  nb.graph.stats.byWorkspace = { 'ws|a\nb': 1 }
  nb.graph.stats.byLevel = { 'fact': 5 }
  nb.graph.nodes[0].title = '标题|x\ny'
  nb.graph.nodes[0].label = '标题|x\ny'
  const md = nb.exportReport({ format: 'md' })
  check(
    'P332e Markdown 导出转义表格管道符与换行，列表标题不拆行',
    md.text.includes('| ws\\|a b | 1 |') && !md.text.split('\n').some((l) => l === 'b | 1 |' || l.startsWith('| ws|a')) &&
    md.text.includes('标题|x y') && !md.text.includes('标题|x\ny'),
    `hasCell=${md.text.includes('| ws\\|a b | 1 |')}`,
  )
}

// ── 4.10 跨工作区同项目桥按项目成员判断（P333）─────────────────────────────
{
  const { buildGraph } = await import('../vendor/dsh-memory-nebula/lib/host/graph.js')
  const node = (id, project, ws, wsTitle, keywords) => ({
    id, uid: id, ws, wsTitle, level: 'fact', title: id, label: id,
    content: `P333 独立正文 ${id}`, project, importance: 2, createdAt: 1, updatedAt: 1, keywords,
  })
  const projectWhys = (g) => g.edges.flatMap((e) => e.why || []).filter((w) => w.includes('跨工作区同项目'))
  const pair = (a, b, extra = {}) => buildGraph({
    now: 1, ...extra,
    nodes: [
      node('x1', a.project, '/ws/p333a', 'A 区', ['p333shared']),
      node('x2', b.project, '/ws/p333b', 'B 区', ['p333shared']),
    ],
  })
  const mixed = pair({ project: 'Alpha,Gamma' }, { project: 'Alpha' })
  check(
    'P333a 多项目字段共享任一真实项目即连项目桥，理由写共享项目名',
    projectWhys(mixed).includes('跨工作区同项目：Alpha'),
    `why=${JSON.stringify(projectWhys(mixed))}`,
  )
  const mixedGlobal = pair({ project: 'Alpha,global' }, { project: 'Alpha' })
  check(
    'P333b 夹带全局标记的多项目条目仍按真实项目连桥',
    projectWhys(mixedGlobal).includes('跨工作区同项目：Alpha'),
    `why=${JSON.stringify(projectWhys(mixedGlobal))}`,
  )
  const globalOnly = pair({ project: 'Alpha,global' }, { project: 'Beta,global' })
  check(
    'P333c 阴性对照：只共享全局标记不连项目桥',
    projectWhys(globalOnly).length === 0,
    `why=${JSON.stringify(projectWhys(globalOnly))}`,
  )
  const customGlobal = (v) => typeof v === 'string' && v.trim() === '全齐'
  const custom = buildGraph({
    now: 1, isGlobalProject: customGlobal,
    nodes: [
      node('c1', 'Alpha,全齐', '/ws/p333a', 'A 区', ['p333shared']),
      node('c2', 'Alpha', '/ws/p333b', 'B 区', ['p333shared']),
      node('c3', '全齐', '/ws/p333c', 'C 区', ['p333shared']),
      node('c4', '全齐', '/ws/p333d', 'D 区', ['p333shared']),
    ],
  })
  const customWhys = projectWhys(custom)
  check(
    'P333d 自定义全局标记下真实项目仍连桥，纯全局不连桥',
    customWhys.includes('跨工作区同项目：Alpha') && !customWhys.some((w) => w.includes('全齐')),
    `why=${JSON.stringify(customWhys)}`,
  )
}

// ── 4.11 离线快照切片按项目成员过滤，hide 不漏多项目 / 全局别名（P336）─────
{
  const { sliceShareGraph } = await import('../vendor/dsh-memory-nebula/lib/host/share.js')
  const customGlobal = (v) => {
    if (typeof v !== 'string') return false
    const low = v.trim().toLowerCase()
    return low === 'global' || v.trim() === '全局' || v.trim() === '全齐'
  }
  const mkSliceNode = (id, project) => ({
    id, label: id, title: id, ws: '/ws/p336', wsTitle: 'P336 快照', level: 'fact', project,
    status: 'active', importance: 2, hits: 0, createdAt: 1, updatedAt: 1, cluster: 'p336',
    content: `P336 正文 ${id}`, keywords: [], sessionId: '',
  })
  const sliceNodes = [
    mkSliceNode('s1', 'Alpha'),
    mkSliceNode('s2', 'Alpha,Gamma'),
    mkSliceNode('s3', 'global'),
    mkSliceNode('s4', 'Alpha,全齐'),
    mkSliceNode('s5', 'Beta'),
    mkSliceNode('s6', '全齐'),
  ]
  const fakeNebula = {
    signature: 'p336',
    nodes: sliceNodes,
    isGlobalProject: customGlobal,
    publicGraph: () => ({ nodes: sliceNodes, edges: [], clusters: [], stats: { nodes: sliceNodes.length, edges: 0 }, sources: [] }),
    overview: () => ({
      stats: { nodes: sliceNodes.length, edges: 0 }, workspaces: [], sources: [], cards: null,
      truth: { total: sliceNodes.length, groups: [], scoped: false }, externals: null, hygiene: null,
    }),
  }
  const idsOf = (payload) => (payload.graph.nodes || []).map((n) => n.id).sort().join(',')
  const alpha = sliceShareGraph(fakeNebula, { kind: 'project', value: 'Alpha' })
  check(
    'P336a 项目范围切片包含多项目与夹带全局标记的条目',
    idsOf(alpha) === 's1,s2,s4',
    `ids=${idsOf(alpha)}`,
  )
  const custom = sliceShareGraph(fakeNebula, { kind: 'project', value: '全齐' })
  check(
    'P336b 项目范围切片认自定义全局标记并包含 global 别名',
    idsOf(custom) === 's3,s4,s6',
    `ids=${idsOf(custom)}`,
  )
  const hidAlpha = sliceShareGraph(fakeNebula, null, { hide: ['project:Alpha'] })
  check(
    'P336c hide=project:Alpha 隐藏所有携带 Alpha 的条目（多项目也算）',
    idsOf(hidAlpha) === 's3,s5,s6',
    `ids=${idsOf(hidAlpha)} hidden=${hidAlpha.scope?.hidden}`,
  )
  const hidGlobal = sliceShareGraph(fakeNebula, null, { hide: ['project:全齐'] })
  check(
    'P336d hide=project:全齐 隐藏所有全局别名条目',
    idsOf(hidGlobal) === 's1,s2,s5',
    `ids=${idsOf(hidGlobal)} hidden=${hidGlobal.scope?.hidden}`,
  )
  const beta = sliceShareGraph(fakeNebula, { kind: 'project', value: 'Beta' })
  check(
    'P336e 阴性对照：无关项目范围只留 Beta 条目',
    idsOf(beta) === 's5',
    `ids=${idsOf(beta)}`,
  )
}

// ── 4.12 项目卡片的项目列表按成员拆分、剔除全局标记（P340）────────────────
{
  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const customGlobal = (v) => {
    const s = typeof v === 'string' ? v.trim() : ''
    return s === '全局' || s.toLowerCase() === 'global' || s.toLowerCase() === '全齐'
  }
  const mkCardNode = (id, project) => ({
    id, uid: id, ws: '/ws/p340', wsTitle: 'P340 卡片区', level: 'fact', status: 'active',
    title: id, label: id, content: `P340 正文 ${id}`, project, importance: 2,
    createdAt: 1, updatedAt: 1, keywords: [], subcategory: null,
  })
  const nb = new Nebula({ isGlobalProject: customGlobal })
  nb.signature = 'p340-cards'
  nb.nodes = [
    mkCardNode('c1', 'Alpha,Gamma'),
    mkCardNode('c2', 'Alpha'),
    mkCardNode('c3', 'Alpha,全齐'),
    mkCardNode('c4', 'Beta,global'),
    mkCardNode('c5', '全齐'),
    mkCardNode('c6', 'Gamma'),
  ]
  nb.graph = { nodes: nb.nodes.map((n) => ({ id: n.id, degree: 0 })), edges: [] }
  nb._hygiene = { sig: nb.signature, value: { total: 0, counts: {}, items: {} } }
  nb._cards = null
  const card = nb.cards().cards[0]
  check(
    'P340a 卡片项目列表按逗号成员展开、去重并剔除全局标记',
    JSON.stringify(card?.projects) === JSON.stringify(['Alpha', 'Gamma', 'Beta']),
    `projects=${JSON.stringify(card?.projects)}`,
  )
}

// ── 4.13 单一真源按主项目分组，不拿整串当项目名（P342）────────────────────
{
  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const customGlobal = (v) => {
    const s = typeof v === 'string' ? v.trim() : ''
    return s === '全局' || s.toLowerCase() === 'global' || s.toLowerCase() === '全齐'
  }
  const mkTruthNode = (id, project, content) => ({
    id, uid: id, ws: '/ws/p342', wsTitle: '甲区', level: 'fact', status: 'active',
    title: id, label: id, content, project, importance: 2,
    createdAt: 1, updatedAt: 1, keywords: [], subcategory: null,
  })
  const nb = new Nebula({ isGlobalProject: customGlobal })
  nb.signature = 'p342-truth'
  nb.nodes = [
    mkTruthNode('t1', 'Alpha,Gamma', 'P342 口供：以这条为准。'),
    mkTruthNode('t2', 'Alpha,全齐', '另一份口径，以这条为准。'),
    mkTruthNode('t3', 'Beta', 'Beta 的单一真源说明。'),
    mkTruthNode('t4', '全齐', '全局权威版本说明。'),
  ]
  nb._truth = null
  const truth = nb.truthSources()
  const alpha = truth.groups.find((g) => g.project === 'Alpha')
  check(
    'P342a 单一真源按主项目分组，复合项目和全局标记不成组名',
    truth.total === 4 &&
      JSON.stringify(truth.groups.map((g) => g.project)) === JSON.stringify(['Alpha', 'Beta', '甲区']) &&
      alpha?.items.length === 2 &&
      !truth.groups.some((g) => g.project.includes(',') || g.project === '全齐'),
    `groups=${JSON.stringify(truth.groups.map((g) => g.project))} alpha=${alpha?.items.length}`,
  )
}

// ── 5. 阴性对照：判据不是纸做的 ────────────────────────────────────────────
// 在内存里把源码改一处，断言那一条判据真的会红；磁盘上的文件一个字节都不动。
const forceJudge = (s) => {
  const fb = s.match(/const base = \(NS && NS\.FORCE_BASE\) \|\| \{([^}]*)\}/)
  const nums = {}
  if (fb) for (const m of fb[1].matchAll(/(\w+):\s*([\d.]+)/g)) nums[m[1]] = Number(m[2])
  return !!fb && ['repulse', 'springRest', 'clusterPull', 'damping'].every((k) => nums[k] === NS.FORCE_BASE[k])
}
{
  const negs = [
    {
      name: '局部图收口',
      src: spaceSrc,
      mutate: (s) => s.replace('if (state.local && !state.local.has(n.id)) return false', ''),
      judge: (s) => /if \(state\.local && !state\.local\.has\(n\.id\)\) return false/.test(s),
    },
    {
      name: '松手才重排',
      src: appSrc,
      // 往「第一根滑杆的 oninput」里塞一次重排：判据必须因此变红
      mutate: (s) => {
        const m = s.match(/inp\.oninput = \(\) => \{[\s\S]*?\n      \}/)
        if (!m) return s
        return s.replace(m[0], m[0].replace(/\n      \}$/, '\n        applyForceToStage()\n      }'))
      },
      judge: (s) => {
        const m = s.match(/inp\.oninput = \(\) => \{[\s\S]*?\n      \}/)
        return !!m && !/applyForceToStage|setForce/.test(m[0])
      },
    },
    {
      name: '兜底数字漂一位',
      src: appSrc,
      mutate: (s) =>
        s.replace(
          /(const base = \(NS && NS\.FORCE_BASE\) \|\| \{[^}]*repulse:\s*)(\d+)/,
          (m, head, digits) => head + (Number(digits) + 1),
        ),
      judge: forceJudge,
    },
  ]
  for (const one of negs) {
    const broken = one.mutate(one.src)
    check(
      `阴性对照：${one.name} 判据真的会红`,
      broken !== one.src && one.judge(broken) === false,
      broken === one.src ? 'mutate-miss' : '',
    )
  }
}

// ── 5.5 nebula.log 有上限：追加写不许长成无限大（P13）───────────────────────
{
  const judge = (src) =>
    /const LOG_MAX_BYTES = 1024 \* 1024/.test(src) &&
    src.includes('statSync(file).size > LOG_MAX_BYTES') &&
    src.includes('renameSync(file, `${file}.1`)')
  check('nebula.log 超过 1 MiB 就挪成 .1（只留一代）', judge(nebulaSrc), '')
  const rotLine = 'if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`)'
  const broken = nebulaSrc.replace(rotLine, '')
  check('阴性对照：抽掉轮转这一行会红', broken !== nebulaSrc && !judge(broken), broken === nebulaSrc ? 'mutate-miss' : '')
}

// ── 5.6 星云视觉：深色共享星云底，浅色仍铺纸底 ─────────────────────────────
{
  const judgeBackdrop = (css, js) =>
    /html\[data-theme='dark'\] body\s*\{[^}]*background-image:[^}]*radial-gradient/.test(css) &&
    /function nebulaSprite\(\)/.test(js) &&
    /function drawNebulaBackdrop\(k\)/.test(js) &&
    /\} else \{\s*drawNebulaBackdrop\(k\)\s*\}/.test(js) &&
    !/#04060c/.test(js)
  check(
    '深色星云底由 CSS 承载，2D 绘制旋臂底图且不再铺死黑',
    judgeBackdrop(cssSrc, renderSrc),
    '',
  )
  const brokenBackdrop = renderSrc.replace('        drawNebulaBackdrop(k)', '')
  check('阴性对照：抽掉星云底绘制调用会红', brokenBackdrop !== renderSrc && !judgeBackdrop(cssSrc, brokenBackdrop), brokenBackdrop === renderSrc ? 'mutate-miss' : '')
  check(
    '浅色仍铺纸底 #f4f1ea（不被深色星云串色）',
    /if \(light\) \{\s*ctx\.fillStyle = '#f4f1ea'/.test(renderSrc) && /--canvas:\s*#f4f1ea/.test(tokensCss),
  )
  check(
    '3D 透明画布共用 body 星云底（不另铺黑）',
    /gl\.clearColor\(0, 0, 0, 0\)/.test(spaceSrc) && /#sky3d, #sky3dlbl \{ position: absolute/.test(cssSrc),
  )
}

// ── 5.7 大图模式（>3000 节点）焦点不能被 dense 压暗（P437）──────────────────
{
  const judgeDenseFocus = (js) =>
    /const focused = isSel \|\| isHl/.test(js) &&
    /const denseScale = focused \? 1 : dense/.test(js) &&
    /Math\.min\(1, k\)\) \* denseScale/.test(js) &&
    /state\.nodes\.length > 3000 && !focused \? 0\.62 : 1/.test(js)
  check('大图模式悬停/选中节点亮度豁免 dense，焦点不会反而变暗', judgeDenseFocus(renderSrc))
  const brokenDense = renderSrc.replace('const denseScale = focused ? 1 : dense', 'const denseScale = dense')
  check(
    '阴性对照：焦点亮度重新乘回 dense 判据会红',
    brokenDense !== renderSrc && !judgeDenseFocus(brokenDense),
    brokenDense === renderSrc ? 'mutate-miss' : '',
  )
}

// ── 5.8 外部推送 JSONL 有界压缩（P2-9）────────────────────────────────────
{
  const prevHome = process.env.DSH_HOME
  const home = mkdtempSync(join(tmpdir(), 'nebula-ingest-cap-'))
  process.env.DSH_HOME = home
  try {
    const limit = 1000
    const body = (tag) => `${tag} ` + '甲'.repeat(80)
    const first = appendIngest('p2nine', [{ uid: 'same', title: '标题', content: body('第1版') }], { maxBytes: limit })
    const file = join(ingestDir(), 'p2nine.jsonl')
    check('P2-9 未超限仍走普通追加，并回执上限与当前字节数',
      first.compacted === false && first.written === 1 && first.evicted === 0 &&
      first.limitBytes === limit && existsSync(file) && statSync(file).size === first.bytes &&
      INGEST_MAX_BYTES === 8 * 1024 * 1024)
    let last = null
    for (let i = 2; i <= 5; i += 1) {
      last = appendIngest('p2nine', [{ uid: 'same', title: '标题', content: body(`第${i}版`) }], { maxBytes: limit })
    }
    const merged = readFileSync(file, 'utf8').split('\n').filter(Boolean)
    const mergedScan = scan({ path: file, key: 'p2nine', title: 'p2nine', id: 'ingest:p2nine', provider: 'p2nine' })
    check('P2-9 超限时按 uid 合并重复记录，只留最新版且不误报淘汰',
      last.compacted === true && last.evicted === 0 && last.written === 1 &&
      merged.length === 1 && mergedScan.nodes.length === 1 && mergedScan.nodes[0].content === body('第5版') &&
      statSync(file).size <= limit)
    const pushed = appendIngest('p2nine', [
      { uid: 'u1', title: '标题', content: body('第一条') },
      { uid: 'u2', title: '标题', content: body('第二条') },
    ], { maxBytes: limit })
    const capped = scan({ path: file, key: 'p2nine', title: 'p2nine', id: 'ingest:p2nine', provider: 'p2nine' })
    const uids = capped.nodes.map((n) => n.uid)
    check('P2-9 唯一记录仍超限时按最旧先淘汰，回执条数与实际一致且文件不超上限',
      pushed.compacted === true && pushed.evicted >= 1 && pushed.bytes <= limit &&
      statSync(file).size === pushed.bytes && uids.includes('u2') && !uids.includes('same') && uids.length <= 2)
    check('P2-9 推送回执会说明压缩与淘汰数量，不把丢旧账说成没发生',
      /res\.compacted/.test(nebulaSrc) && /淘汰 \$\{res\.evicted\} 条最旧记录/.test(nebulaSrc))
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    try {
      rmSync(home, { recursive: true, force: true })
    } catch {
      /* 临时目录清理失败不影响判据 */
    }
  }
}

// ── P484：graphcache 并发保存不能共用固定 .tmp ──────────────────────────────
{
  const dir = mkdtempSync(join(tmpdir(), 'nebula-p484-'))
  const sig = `p484-${Date.now()}`
  const sigFile = join(dir, 'a-signal')
  const ackFile = join(dir, 'b-ack')
  const modUrl = pathToFileURL(join(root, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'graphcache.js')).href
  const runChild = (script, cfg) => new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, JSON.stringify(cfg)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let err = ''
    let done = false
    const finish = (r) => {
      if (done) return
      done = true
      resolve(r)
    }
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      finish({ code: -2, out, err: err + '\n[timeout]' })
    }, 12000)
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { err += d })
    child.on('error', (e) => {
      clearTimeout(timer)
      finish({ code: -1, out, err: err + String(e) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      finish({ code, out, err })
    })
  })
  const waitFile = async (file, ms = 8000) => {
    const t0 = Date.now()
    while (!existsSync(file) && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 10))
    return existsSync(file)
  }
  const aScript = `
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
const cfg = JSON.parse(process.argv[1]);
const orig = fs.renameSync;
fs.renameSync = function (from, to) {
  if (String(from).endsWith('.tmp')) {
    fs.writeFileSync(cfg.sigFile, 'a');
    const t0 = Date.now();
    const buf = new Int32Array(new SharedArrayBuffer(4));
    while (!fs.existsSync(cfg.ackFile) && Date.now() - t0 < 8000) Atomics.wait(buf, 0, 0, 10);
  }
  return orig.call(fs, from, to);
};
syncBuiltinESMExports();
const { saveGraphCache } = await import(cfg.modUrl);
try {
  await saveGraphCache(cfg.dir, cfg.sig, { nodes: [{ id: cfg.label, content: cfg.label }], ledgers: {}, graph: { nodes: [], edges: [], stats: {}, clusters: [], sources: [], builtAt: 1 }, impl: '', srcs: cfg.label });
  console.log(JSON.stringify({ ok: true }));
} catch (err) {
  console.log(JSON.stringify({ ok: false, code: err && err.code || '', msg: String(err && err.message || err) }));
  process.exitCode = 1;
}
`
  const bScript = `
import fs from 'node:fs';
const cfg = JSON.parse(process.argv[1]);
const { saveGraphCache } = await import(cfg.modUrl);
try {
  await saveGraphCache(cfg.dir, cfg.sig, { nodes: [{ id: cfg.label, content: cfg.label }], ledgers: {}, graph: { nodes: [], edges: [], stats: {}, clusters: [], sources: [], builtAt: 2 }, impl: '', srcs: cfg.label });
  fs.writeFileSync(cfg.ackFile, 'b');
  console.log(JSON.stringify({ ok: true }));
} catch (err) {
  fs.writeFileSync(cfg.ackFile, 'b-failed');
  console.log(JSON.stringify({ ok: false, code: err && err.code || '', msg: String(err && err.message || err) }));
  process.exitCode = 1;
}
`
  try {
    const cfgBase = { modUrl, dir, sig, sigFile, ackFile, label: '' }
    const pa = runChild(aScript, { ...cfgBase, label: 'from-a' })
    const signaled = await waitFile(sigFile)
    const pb = runChild(bScript, { ...cfgBase, label: 'from-b' })
    const [ra, rb] = await Promise.all([pa, pb])
    let aRes = null
    let bRes = null
    try { aRes = JSON.parse(ra.out.trim().split('\n').pop()) } catch {}
    try { bRes = JSON.parse(rb.out.trim().split('\n').pop()) } catch {}
    const leftovers = existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.tmp')) : []
    let loaded = null
    try { loaded = await loadGraphCache(dir, sig) } catch {}
    check('P484 并发 saveGraphCache 不共用固定 .tmp，两个写者都成功且不误删对方临时文件',
      signaled && ra.code === 0 && rb.code === 0 && aRes?.ok === true && bRes?.ok === true && leftovers.length === 0,
      JSON.stringify({ signaled, aCode: ra.code, bCode: rb.code, aRes, bRes, leftovers, aErr: ra.err.slice(0, 120), bErr: rb.err.slice(0, 120) }))
    check('P484 并发写后缓存仍能正常读出',
      Boolean(loaded) && loaded.sig === sig && Array.isArray(loaded.nodes) && loaded.nodes.length === 1,
      JSON.stringify({ loadedSig: loaded?.sig ?? null, nodes: loaded?.nodes?.length ?? null }))
  } finally {
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) } catch {}
  }
}

// ── P672：图缓存读盘后要能安全恢复，坏容器退回重建 ──────────────────────────
{
  const { Nebula } = await import('../vendor/dsh-memory-nebula/lib/host/nebula.js')
  const { closeStore } = await import('../vendor/dsh-memory-nebula/lib/host/store.js')
  const dir = mkdtempSync(join(tmpdir(), 'nebula-p672-'))
  const oldHome = process.env.DSH_HOME
  process.env.DSH_HOME = dir
  const sig = 'p672-fixture'
  const goodGraph = { nodes: [{ id: 'meow:ws:fact:a', i: 0 }], edges: [], stats: { nodes: 1, edges: 0 }, clusters: [], builtAt: 1 }
  const goodRaw = [{ id: 'meow:ws:fact:a', title: '缓存探针', content: '正常读盘', ws: 'ws' }]
  const runShape = async (name, body) => {
    const payload = { v: 4, enc: 'v8', sig, impl: implFingerprint(), srcs: sourceSetKey([]), builtAt: 1, ...body }
    const packed = brotliCompressSync(serialize(payload), { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 } })
    writeFileSync(join(dir, cacheName(sig) + '.br'), packed)
    const loaded = await loadGraphCache(dir, sig)
    const logs = []
    const nb = new Nebula({ roots: [join(dir, 'empty-ws')], logger: { info: (...a) => logs.push(a.join(' ')) } })
    nb.cacheDir = dir
    nb.computeSignature = () => sig
    try {
      await nb.refresh()
      const failedBuild = logs.some((line) => line.includes('重建失败'))
      return {
        loaded: Boolean(loaded), failedBuild, arrays: Array.isArray(nb.nodes) && Array.isArray(nb.ledgers),
        raw: nb.index?.rawById?.size ?? null, ledgers: Array.isArray(nb.ledgers) ? nb.ledgers.length : null,
        stale: Boolean(nb.graph?.nodes?.some((n) => n?.id === 'meow:ws:fact:a')), log: logs.join(' | ').slice(0, 220),
      }
    } finally {
      if (nb._prewarmTimer) clearTimeout(nb._prewarmTimer)
      nb.stopWatching?.()
      await nb.cacheWriteDone?.()
    }
  }
  try {
    const valid = await runShape('valid', { nodes: goodRaw, ledgers: [], graph: goodGraph })
    check('P672a 对照：完整缓存正常读盘并恢复原始记忆和索引', valid.loaded && !valid.failedBuild && valid.arrays && valid.raw === 1 && valid.ledgers === 0, JSON.stringify(valid))
    const oldEmpty = await runShape('legacy-ledgers-object', { nodes: goodRaw, ledgers: {}, graph: goodGraph })
    check('P672b 旧缓存的空账本对象归一为空数组，读盘后仍可恢复', oldEmpty.loaded && !oldEmpty.failedBuild && oldEmpty.arrays && oldEmpty.raw === 1 && oldEmpty.ledgers === 0, JSON.stringify(oldEmpty))
    for (const [name, label, body] of [
      ['raw-object', 'P672c 原始记忆容器不是数组时丢弃缓存并重建', { nodes: {}, ledgers: [], graph: goodGraph }],
      ['raw-null-row', 'P672d 原始记忆含空行时丢弃缓存并重建', { nodes: [null], ledgers: [], graph: goodGraph }],
      ['graph-null-node', 'P672e 图上节点含空项时丢弃缓存并重建', { nodes: goodRaw, ledgers: [], graph: { ...goodGraph, nodes: [null] } }],
      ['graph-null-edge', 'P672f 图上边含空项时丢弃缓存并重建', { nodes: goodRaw, ledgers: [], graph: { ...goodGraph, edges: [null] } }],
      ['ledger-null-row', 'P672g 账本含空行时丢弃缓存并重建', { nodes: goodRaw, ledgers: [null], graph: goodGraph }],
    ]) {
      const got = await runShape(name, body)
      check(label, !got.loaded && !got.failedBuild && got.arrays && got.raw === 0 && got.ledgers === 0 && !got.stale, JSON.stringify(got))
    }
  } finally {
    closeStore()
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    try { rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) } catch {}
  }
}

// ── P674：孤岛自举的每条无向边只落一次 ───────────────────────────────────
{
  const { buildGraph } = await import('../vendor/dsh-memory-nebula/lib/host/graph.js')
  const p674Node = (id, provider, words) => ({
    id, uid: id, ws: '/ws/p674', wsTitle: 'P674 自举探针', level: 'fact', title: id, label: id,
    content: 'p674anchor ' + words, project: '', importance: 2, status: 'active', provider,
    createdAt: 1, updatedAt: 1, keywords: [],
  })
  const p674Words = (prefix, count = 18) => Array.from({ length: count }, (_, i) => prefix + String.fromCharCode(97 + i) + 'x').join(' ')
  const p674Boot = (e) => e.type === 'semantic' && e.w === 0.32 && (e.why || []).some((w) => w.includes('新来源自举'))
  const p674Pairs = (edges) => [...new Set(edges.map((e) => [Math.min(e.s, e.t), Math.max(e.s, e.t)].join(':')))]

  const pair = buildGraph({
    now: 1,
    nodes: [p674Node('p674-a', 'notes-a', p674Words('p674alpha')), p674Node('p674-b', 'notes-b', p674Words('p674bravo'))],
  })
  const pairDeg = pair.nodes.map((n) => n.degree)
  check(
    'P674a 两个新来源只共享稀有词：互相自举后只留一条无向边，度数与汇总不翻倍',
    pair.edges.length === 1 && p674Pairs(pair.edges).length === 1 && p674Boot(pair.edges[0]) &&
      pair.stats.edges === 1 && pair.stats.byType.semantic === 1 && pair.stats.avgDegree === 1 &&
      pair.stats.orphans === 0 && pairDeg.length === 2 && pairDeg.every((d) => d === 1),
    JSON.stringify({ edges: pair.edges, stats: pair.stats, degrees: pairDeg }),
  )

  const trio = buildGraph({
    now: 1,
    nodes: [
      p674Node('p674-a', 'notes-a', p674Words('p674alpha')),
      p674Node('p674-b', 'notes-b', p674Words('p674bravo')),
      p674Node('p674-c', 'notes-c', p674Words('p674charl')),
    ],
  })
  const trioDeg = trio.nodes.map((n) => n.degree)
  check(
    'P674b 三个新来源互相自举：定向选中六次只生成三条不同的无向边',
    trio.edges.length === 3 && p674Pairs(trio.edges).length === 3 && trio.edges.every(p674Boot) &&
      trio.stats.edges === 3 && trio.stats.byType.semantic === 3 && trio.stats.avgDegree === 2 && trioDeg.every((d) => d === 2),
    JSON.stringify({ edges: trio.edges, stats: trio.stats, degrees: trioDeg }),
  )

  const oneWay = buildGraph({
    now: 1,
    nodes: [p674Node('p674-a', 'notes-a', p674Words('p674alpha')), p674Node('p674-built', 'meow-memory', p674Words('p674bravo'))],
  })
  check(
    'P674c 只有一端是零度新来源：向已连接的内置来源仍保留唯一一条自举边',
    oneWay.edges.length === 1 && p674Boot(oneWay.edges[0]) && oneWay.stats.edges === 1 &&
      oneWay.nodes[0].degree === 1 && oneWay.nodes[1].degree === 1,
    JSON.stringify({ edges: oneWay.edges, stats: oneWay.stats }),
  )

  const many = []
  const addGroup = (size, token) => {
    for (let i = 0; i < size; i++) many.push({ ...p674Node(token + '-' + i, 'notes-cap', token), content: token })
  }
  for (let i = 0; i < 76; i++) addGroup(2, 'p674pair' + String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + i % 26))
  addGroup(3, 'p674tripalpha')
  addGroup(3, 'p674tripbravo')
  const capped = buildGraph({ now: 1, nodes: many })
  const cappedBoot = capped.edges.filter(p674Boot)
  check(
    'P674d 多组孤岛累计到自举上限：一次轮次里也不超过 80 条',
    cappedBoot.length === 80 && p674Pairs(cappedBoot).length === 80 && capped.stats.edges === 80,
    JSON.stringify({ nodes: many.length, bootEdges: cappedBoot.length, unique: p674Pairs(cappedBoot).length, stats: capped.stats }),
  )
}

// ── 汇总 ───────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok)
console.log('---')
console.log(`结果：${results.length - failed.length}/${results.length} PASS`)
if (failed.length) {
  console.log('失败项：')
  for (const f of failed) console.log('  - ' + f.label + (f.extra ? '  ' + f.extra : ''))
}
process.exit(failed.length ? 1 : 0)
