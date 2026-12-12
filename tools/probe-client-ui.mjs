/**
 * 探针：在 stub 出来的浏览器环境里跑一遍 lib/client.js，然后模拟宿主加载
 * （拿 factory → 执行 → apply），看**冷启动、单次执行**下 UI 到底会不会挂上。
 *
 * 为什么要有它：线上症状是「设置页的 meow 配置节、侧栏星图、折叠条全都不见」，
 * 而 verify.mjs 只验到「三个 id 注册了、组合层会 ctx.plugin 两个子插件」——
 * 再往下一层（slots 真的收到 register 调用）没有任何断言。这个脚本补的就是那层。
 *
 * 用法：node tools/probe-client-ui.mjs
 */
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

let failures = 0
function check(label, ok, extra) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${extra === undefined ? '' : '  ' + extra}`)
  if (!ok) failures++
}

// ── 浏览器 stub ─────────────────────────────────────────────────────────────
const noop = () => {}
const el = () => ({
  style: {}, dataset: {},
  classList: { add: noop, remove: noop, toggle: noop, contains: () => false },
  setAttribute: noop, getAttribute: () => null, removeAttribute: noop,
  appendChild: noop, removeChild: noop, insertBefore: noop,
  addEventListener: noop, removeEventListener: noop,
  querySelector: () => null, querySelectorAll: () => [],
  children: [], innerHTML: '', textContent: '',
})
const documentStub = { ...el(), head: el(), body: el(), documentElement: el(), createElement: el, createTextNode: el, createDocumentFragment: el }
const windowStub = {
  document: documentStub,
  location: { href: 'http://127.0.0.1/', origin: 'http://127.0.0.1', search: '', pathname: '/' },
  navigator: { language: 'zh-CN', languages: ['zh-CN'] },
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop }),
  addEventListener: noop, removeEventListener: noop, dispatchEvent: () => true,
  requestAnimationFrame: (fn) => setTimeout(fn, 0), cancelAnimationFrame: noop,
  setTimeout, clearTimeout, setInterval: () => 0, clearInterval: noop,
  MutationObserver: class { observe() {} disconnect() {} },
  ResizeObserver: class { observe() {} disconnect() {} },
  IntersectionObserver: class { observe() {} disconnect() {} },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  console,
}
windowStub.window = windowStub
windowStub.self = windowStub
windowStub.globalThis = windowStub

const registry = new Map()
windowStub.__ModuleLoader__ = {
  load(def) {
    if (registry.has(def.id)) throw new Error('duplicate factory registration for "' + def.id + '"')
    registry.set(def.id, def.factory)
  },
}

const ledgerFixture = {
  generatedAt: Date.UTC(2026, 11, 12, 2, 0),
  inject: {
    active: {
      workspace: '/tmp/ledger-ws',
      rounds: 2,
      chars: 200,
      body: '注入账明细：合计 200 字',
      stats: {
        rounds: 2,
        injected: 2,
        blocked: 0,
        hitRate: 100,
        chars: 200,
        avgChars: 100,
        byReason: [],
        neighbor: { rounds: 3, injectedRounds: 2, chars: 90, withheld: 1 },
        sessions: 1,
        bodyCut: 1,
      },
    },
  },
  cost: {
    body: '成本账明细：2 次 / 300 字符',
    totals: { calls: 2, chars: 300, failed: 1 },
    stats: {
      calls: 2,
      failed: 1,
      successRate: 50,
      chars: 300,
      avgChars: 150,
      avgMs: 21,
      byTool: [
        { name: 'memory_search', chars: 100, share: 33, failed: 0 },
        { name: 'memory_admin', chars: 200, share: 67, failed: 1 },
      ],
    },
  },
  token: { low: 125, high: 500, chars: 500, note: '不是账单' },
}
const react = {
  createElement: (type, props, ...children) => ({ type, props, children }),
  Fragment: Symbol('Fragment'),
  useState: (v) => {
    if (v !== null && typeof v === 'object' && v.status === 'loading' && v.data === null) {
      return [{ status: 'ready', data: ledgerFixture, error: null }, noop]
    }
    return [typeof v === 'function' ? v() : v, noop]
  },
  useEffect: noop, useLayoutEffect: noop, useInsertionEffect: noop,
  useMemo: (f) => f(), useCallback: (f) => f, useRef: (v) => ({ current: v }),
  useSyncExternalStore: (sub, get) => get(),
  useContext: () => ({}), createContext: (v) => ({ Provider: null, Consumer: null, _currentValue: v }),
  memo: (c) => c, forwardRef: (f) => f, cloneElement: (x) => x,
  Children: { map: () => [], toArray: () => [], forEach: noop },
}

const requireStub = (name) => {
  if (name === 'react') return react
  if (registry.has(name)) return registry.get(name)(requireStub)
  throw new Error('unexpected require: ' + name)
}

// ── 执行 client bundle（单次）──────────────────────────────────────────────
const code = readFileSync(join(root, 'lib', 'client.js'), 'utf8')
for (const key of ['MutationObserver', 'ResizeObserver', 'IntersectionObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
  globalThis[key] = windowStub[key]
}
const run = new Function('window', 'document', 'navigator', 'console', 'require', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', code)
run(windowStub, documentStub, windowStub.navigator, console, requireStub, setTimeout, clearTimeout, () => 0, noop)

check('bundle 被执行一次后注册 3 个 id', registry.size === 3, [...registry.keys()].join(', '))

// ── 宿主 stub：slots 服务 + cordis 风格的 ctx ──────────────────────────────
const slots = {
  injects: [],
  registers: [],
  register(meta, comp) {
    // label 可能是 thunk（跟随语言切换），这里当场求值一份用来断言「面板口径」
    let label
    try {
      label = typeof meta.label === 'function' ? meta.label() : meta.label
    } catch (err) {
      label = `ERR:${err && err.message}`
    }
    this.registers.push({ name: meta.name, key: meta.key, id: meta.id, label, comp: typeof comp, component: comp, inject: meta.inject })
    return () => {}
  },
  inject(name, cb) {
    this.injects.push(name)
    const out = cb()
    return typeof out === 'function' ? out : () => {}
  },
}

const services = {
  slots,
  sessions: {},
  'remote.settings': {},
  // 宿主真实存在的服务：dsh-client-ui-settings 提供的 configForms。
  // 返回一个只有 macro-memory 命名空间的对象，模拟「entry id 就是 macro-memory」。
  configForms: {
    get(ns) {
      if (ns === 'macro-memory' || ns === 'dsh-macro-memory') return { namespace: ns, values: {} }
      return undefined
    },
  },
}

function makeCtx(depth = 0) {
  const ctx = {
    slots,
    sessions: { list: () => [], get: () => undefined, subscribe: () => () => {} },
    remote: { settings: { get: () => undefined, set: () => {} } },
    // 真实 cordis：fiber 活着时取不存在的服务得到 undefined；fiber 已 inactive
    // （bundle 被 HMR 重跑、旧 fiber 被 dispose）时抛 cannot get required service。
    get(name) {
      return services[name]
    },
    plugin(mod, cfg) {
      if (!mod || typeof mod.apply !== 'function') return () => {}
      if (depth > 2) return () => {}
      try {
        mod.apply(makeCtx(depth + 1), cfg)
      } catch (err) {
        console.error('[probe] 子插件 apply 抛出：' + (mod.name || '?'), err && err.message)
      }
      return () => {}
    },
    inject(deps, cb) {
      try { cb(makeCtx(depth + 1)) } catch (err) { console.error('[probe] inject 回调抛出：', err && err.message) }
      return () => {}
    },
    effect(fn) { const out = fn(); return typeof out === 'function' ? out : () => {} },
    scope() { return ctx },
    on: noop, off: noop, emit: noop, once: noop,
  }
  return ctx
}

const self = registry.get('dsh-macro-memory')(requireStub)
try {
  self.apply(makeCtx())
} catch (err) {
  console.error('[probe] 组合层 apply 抛出：', err && err.message)
}

// ── 断言：宿主该收到的注册都收到了 ─────────────────────────────────────────
const names = slots.registers.map((r) => r.name)
console.log('\nslots.inject 收到：', slots.injects.join(', ') || '(无)')
console.log('slots.register 收到：', slots.registers.map((r) => r.name + (r.key ? '[' + r.key + ']' : r.id ? '#' + r.id : '')).join(', ') || '(无)')
console.log('')

check('meow: 设置页注册了 settings.section', names.includes('settings.section'))
check('nebula: 侧栏图标注册了 sidebar.panellist', names.includes('sidebar.panellist'))
check('nebula: 主面板注册了 main', names.includes('main'))
check('meow: 折叠条挂到了会话槽位', names.some((n) => n.startsWith('conversation.')))

const mainReg = slots.registers.find((r) => r.name === 'main')
check('nebula: main 的 key 是 memory-nebula', mainReg?.key === 'memory-nebula', mainReg?.key)
const navReg = slots.registers.find((r) => r.name === 'sidebar.panellist')
check('nebula: 侧栏 id 是 memory-nebula', navReg?.id === 'memory-nebula', navReg?.id)
const setReg = slots.registers.find((r) => r.name === 'settings.section')
check('meow: 设置节 id 是 meow-memory（UI 命名空间）', setReg?.id === 'meow-memory', setReg?.id)

// ── 面板口径：对外只留「宏记忆」一个名字 ──────────────────────────────────
check('口径: 设置页入口叫「宏记忆」', setReg?.label === '宏记忆', setReg?.label)
check('口径: 侧栏入口叫「宏记忆 · 星图」', navReg?.label === '宏记忆 · 星图', navReg?.label)
const strayLabels = slots.registers
  .map((r) => r.label)
  .filter((l) => typeof l === 'string' && /喵记忆|记忆星图|Memory Nebula|Meow Memory/.test(l))
check('口径: 没有任何入口还留着旧名字', strayLabels.length === 0, strayLabels.join(' | ') || undefined)
check('口径: 面板 id 未被改写（宿主/书签认 id）', mainReg?.key === 'memory-nebula' && navReg?.id === 'memory-nebula')

// ── 0.6.42：设置页真的把六个旋钮渲染出来了（不是只写进 FIELDS 就算） ────────
// 用 host 那一侧的注入结果当 props（真实宿主也是这么传的：inject() 给什么，组件收到什么），
// 把组件跑一遍，收集整棵树里的文本节点，再逐条断言中文字面量。
const scopeStub = {
  subscribe: () => () => {},
  getSnapshot: () => ({ status: 'ready', mode: 'local', writable: true, user: {}, defaults: {} }),
  set: async () => true,
  unset: async () => true,
  bind: () => scopeStub,
}
const collectText = (node, out = []) => {
  if (node === null || node === undefined) return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const one of node) collectText(one, out)
    return out
  }
  if (typeof node === 'object') {
    if (node.props !== undefined && node.props !== null) {
      for (const v of Object.values(node.props)) {
        if (typeof v === 'string' || typeof v === 'number') out.push(String(v))
      }
    }
    collectText(node.children, out)
  }
  return out
}
const findNodes = (node, pred, out = []) => {
  if (node === null || node === undefined) return out
  if (Array.isArray(node)) {
    for (const one of node) findNodes(one, pred, out)
    return out
  }
  if (typeof node !== 'object') return out
  if (pred(node)) out.push(node)
  findNodes(node.children, pred, out)
  return out
}
let panelTree = null
let panelText = ''
try {
  const props = { ...(typeof setReg?.inject === 'function' ? setReg.inject() : {}), scope: scopeStub }
  panelTree = setReg.component(props)
  panelText = collectText(panelTree).join(' | ')
} catch (err) {
  panelText = `ERR:${err && err.message}`
}
for (const label of ['单条正文基准上限', '命中相关度闸', '每轮带星图邻域', '每轮邻居条数', '邻域块字符上限', '邻居强度下限', '项目全景上限']) {
  check(`0.6.42 面板渲染出「${label}」`, panelText.includes(label), panelText.startsWith('ERR:') ? panelText.slice(0, 120) : undefined)
}
check('0.6.42 面板里有「星图邻域」分组标题', panelText.includes('星图邻域'))
check('0.6.63 面板里有「工具回执」分组与目录口径说明', panelText.includes('工具回执') && panelText.includes('还有几条没列'))
check(
  '0.6.48 面板说明写清「按名次分配」（最贴问的给两倍基准、其余六成）',
  panelText.includes('每轮按名次分配') && panelText.includes('两倍基准') && panelText.includes('六成'),
  panelText.slice(0, 200)
)
for (const label of ['注入轮次', '命中率', '注入字数', '工具调用', '成功率', '流水字符']) {
  check(`账本仪表盘渲染出「${label}」`, panelText.includes(label), panelText.startsWith('ERR:') ? panelText.slice(0, 120) : undefined)
}
check('账本仪表盘有注入/成本两张构成面板', panelText.includes('注入构成') && panelText.includes('成本构成'))
check('账本仪表盘把工具名与字符数摊开', panelText.includes('memory_search') && panelText.includes('200 字'))
check('账本仪表盘保留可折叠原始明细', panelText.includes('原始明细（注入账 · 成本账）'))
check('账本仪表盘给邻域与截断留了脚注', panelText.includes('邻域 2/3 轮') && panelText.includes('截断 1'))

// 0.6.76：窄容器下顶部图标导航要真的滚到分组，而不是对 overflow:visible 的
// .mm_main 赋 scrollTop；图标模式还必须保留可读名称。
const navButtons = panelTree === null ? [] : findNodes(panelTree, (node) => node?.props?.className === 'mm_nav_b')
check(
  '窄容器图标导航有可读名称',
  navButtons.length > 0 && navButtons.every((node) => typeof node.props['aria-label'] === 'string' && node.props['aria-label'] !== ''),
  navButtons.map((node) => node.props['aria-label'] ?? '(none)').join(' | ')
)
let navScroll = null
if (panelTree !== null) {
  const mainNode = findNodes(panelTree, (node) => node?.props?.className === 'mm_main')[0]
  const ref = mainNode?.props?.ref
  if (ref !== null && typeof ref === 'object') {
    ref.current = {
      scrollTop: 0,
      querySelector: () => ({
        offsetTop: 120,
        scrollIntoView: (opts) => { navScroll = opts }
      })
    }
  }
  const buttons = findNodes(panelTree, (node) => node?.props?.className === 'mm_nav_b' && typeof node?.props?.onClick === 'function')
  const target = buttons.find((node) => collectText(node).includes('星图邻域')) ?? buttons[1] ?? buttons[0]
  if (target !== undefined) target.props.onClick()
}
check('窄容器导航点击会滚到分组', navScroll?.block === 'start', JSON.stringify(navScroll))

console.log(failures === 0 ? '\nALL PASS' : `\n${failures} FAILURE(S)`)
process.exit(failures === 0 ? 0 : 1)
