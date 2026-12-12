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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'

import { DEMO_MEMORIES } from '../vendor/dsh-memory-nebula/lib/host/demo.js'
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

// ── 汇总 ───────────────────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok)
console.log('---')
console.log(`结果：${results.length - failed.length}/${results.length} PASS`)
if (failed.length) {
  console.log('失败项：')
  for (const f of failed) console.log('  - ' + f.label + (f.extra ? '  ' + f.extra : ''))
}
process.exit(failed.length ? 1 : 0)
