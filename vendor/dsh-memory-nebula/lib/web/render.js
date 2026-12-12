/* REV_20261107_A */
/* 宏记忆 · 星图 —— 渲染层
   一个 canvas 干完所有事：力导向布局、发光节点、曲线连边、脉冲扩散。
   没有依赖，没有构建步骤。 */
(function () {
  'use strict'
  /** 中文即源文：英文模式查 i18n.js 的表，查不到就原样返回中文。 */
  const T = (zh, vars) => (window.NebulaI18n ? window.NebulaI18n.t(zh, vars) : zh)
  const N = (window.Nebula = window.Nebula || {})

  /** 每层记忆的颜色（与 CSS 强调色一致）。 */
  const LEVEL_COLOR = {
    soul: '#ffd88a',
    user: '#7ff0c8',
    project: '#6cc8ff',
    lesson: '#ff9f7a',
    topic: '#c39bff',
    fact: '#9fb6cc',
    rules: '#ff8fb0',
    source: '#8ce0ff',
  }

  const TYPE_COLOR = {
    explicit: '#ffd88a',
    project: '#6cc8ff',
    entity: '#7ff0c8',
    keyword: '#c39bff',
    semantic: '#79e0b6',
    hebbian: '#ffa26b',
    tree: '#ff9ed8',
    mentions: '#8ce0ff',
  }

  function hexToRgb(hex) {
    const h = String(hex || '#ffffff').replace('#', '')
    const v = h.length === 3 ? h.split('').map((c) => c + c).join('') : h
    const n = parseInt(v, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  }
  function rgba(hex, a) {
    const [r, g, b] = hexToRgb(hex)
    return `rgba(${r},${g},${b},${a})`
  }

  // 项目凹包的底色：同一个项目永远同色，跨项目一眼能分开。
  // 调色板避开纯红/纯绿，深色底和浅色底都压得住。
  const HULL_COLORS = ['#6cc8ff', '#7ee0b8', '#ffb26b', '#c9a2ff', '#ff8fb1', '#8fd6c8', '#e0d36b', '#9fb7ff']
  // 自带哈希：这段在 createStage 外面，不能借用里面的 hashStr。
  function colorHash(s) {
    let h = 2166136261
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619)
    }
    return h >>> 0
  }
  function projectColor(project) {
    const key = String(project || '未分组')
    return HULL_COLORS[colorHash(key) % HULL_COLORS.length]
  }
  function projectFill(project, a) {
    return rgba(projectColor(project), a)
  }
  function projectStroke(project, a) {
    return rgba(projectColor(project), a)
  }

  // 光点贴图缓存：同一个层级色只渲染一次星点，之后靠 drawImage 缩放复用。
  // 900+ 节点每帧各建径向渐变太贵，这是缩放卡顿的主因。
  const SPRITE_CACHE = new Map()
  const SPRITE_SIZE = 128
  // 交互期用的整帧快照按半分辨率抓，贴回去时放大 —— 软件渲染下省一半像素填充
  const NODE_MIN_R = 2.4
  function nodeSprite(color) {
    const key = color || '#9fb6cc'
    const hit = SPRITE_CACHE.get(key)
    if (hit) return hit
    const cv = document.createElement('canvas')
    cv.width = SPRITE_SIZE
    cv.height = SPRITE_SIZE
    const g2 = cv.getContext('2d')
    const [r, g, b] = hexToRgb(key)
    const mid = SPRITE_SIZE / 2
    // 核心里掺一点白作为高光，但不打到纯白：一堆点叠在一起时才不会糊成一堵白墙。
    const lift = (v) => Math.round(v + (255 - v) * 0.14)
    const cr = lift(r)
    const cg = lift(g)
    const cb = lift(b)
    // 外晕收成一层又紧又淡的呼吸光。原来的 0.5 中心透明度会向四周铺开一大团，
    // 几十颗挨在一起就像发霉的光斑；现在只留贴边的微光，把「点」还给核心。
    const haloR = mid * 0.94
    const gr = g2.createRadialGradient(mid, mid, 0, mid, mid, haloR)
    gr.addColorStop(0, `rgba(${r},${g},${b},0.18)`)
    gr.addColorStop(0.34, `rgba(${r},${g},${b},0.06)`)
    gr.addColorStop(0.72, `rgba(${r},${g},${b},0.014)`)
    gr.addColorStop(1, `rgba(${r},${g},${b},0)`)
    g2.fillStyle = gr
    g2.beginPath()
    g2.arc(mid, mid, haloR, 0, 6.2832)
    g2.fill()
    // 实心核：中心近白，向外快速衰减。不要硬边圆环——缩放后那会像一枚硬币，
    // 密集时满屏「甜甜圈」比原来的模糊光斑更吵。
    const core = mid * 0.30
    const gc = g2.createRadialGradient(mid, mid, 0, mid, mid, core)
    gc.addColorStop(0, `rgba(${cr},${cg},${cb},1)`)
    gc.addColorStop(0.22, `rgba(${cr},${cg},${cb},0.96)`)
    gc.addColorStop(0.55, `rgba(${r},${g},${b},0.66)`)
    gc.addColorStop(0.82, `rgba(${r},${g},${b},0.22)`)
    gc.addColorStop(1, `rgba(${r},${g},${b},0)`)
    g2.fillStyle = gc
    g2.beginPath()
    g2.arc(mid, mid, core, 0, 6.2832)
    g2.fill()
    // 针尖白心 + 四向星芒：缩小时只剩一颗亮点，放大后才长成星，而不是一圈光斑。
    g2.fillStyle = 'rgba(255,255,255,0.62)'
    g2.beginPath()
    g2.arc(mid, mid, mid * 0.046, 0, 6.2832)
    g2.fill()
    g2.globalCompositeOperation = 'lighter'
    g2.strokeStyle = `rgba(${cr},${cg},${cb},0.38)`
    g2.lineWidth = mid * 0.012
    g2.beginPath()
    g2.moveTo(mid - core * 1.85, mid)
    g2.lineTo(mid + core * 1.85, mid)
    g2.moveTo(mid, mid - core * 1.85)
    g2.lineTo(mid, mid + core * 1.85)
    g2.stroke()
    g2.globalCompositeOperation = 'source-over'
    SPRITE_CACHE.set(key, cv)
    return cv
  }

  /** 32 位整数哈希，用来做确定性抖动。 */
  function h32(str) {
    let h = 2166136261 >>> 0
    const s = String(str)
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i)
      h = Math.imul(h, 16777619) >>> 0
    }
    return h >>> 0
  }

  N.stage = function createStage(canvas, opts) {
    const state = {
      graph: null,
      nodes: [],
      edges: [],
      byId: new Map(),
      clusters: [],
      cam: { x: 0, y: 0, k: 1 },
      target: null,
      // 用户还没自己平移/缩放时，窗口或侧栏变化后自动重新框住全图；
      // 一旦手动挪过镜头就尊重他的视角，不再抢方向盘。
      autoFit: true,
      hover: null,
      hoverHull: null,
      hoverProject: null,
      hulls: [],
      // 手动项目轮廓：key = workspace\0project，points 为 0..1 归一化点。
      // 只覆盖画布上的形状，不碰节点归属；编辑态单独放在 regionEdit。
      regions: new Map(),
      regionEdit: null,
      regionDrag: null,
      aggHullKeys: null,
      selected: null,
      highlight: null,
      // 默认不画全部边：只有 hover / selected 节点的直接连接可见；顶栏开关可打开全量。
      showAllEdges: false,
      pathSeq: null,
      pathIds: null,
      pathEdges: null,
      filter: null,
      mode: 'nebula',
      pulses: [],
      labels: true,
      dpr: 1,
      w: 0,
      h: 0,
      listeners: {},
      moving: false,
      alpha: 1,
      drag: null,
      pointer: { x: 0, y: 0 },
      stars: [],
      lastFrame: 0,
      fps: 0,
    }

    const ctx = canvas.getContext('2d')
    const emit = (name, arg) => {
      const fn = state.listeners[name]
      if (fn) fn(arg)
    }
    const api = { on: (n, f) => ((state.listeners[n] = f), api), get state() { return state } }
    // 显示层的项目口径：主项目负责分块与筛选，三者必须同键。
    // 旧图没有这个字段时退回原始 project，行为与改动前一致。
    // 显式区分 null（旧图，回退）和空串（来源/无项目，不归任何区）。
    const projectLabelOf = (n) =>
      n.projectPrimary == null ? String(n.project || '') : String(n.projectPrimary)
    const projectKeyOf = (n) =>
      String(n.ws || '') + '\u0000' + projectLabelOf(n)
    const manualRegionOf = (hull) => {
      const direct = state.regions.get(String(hull.key))
      if (direct) return direct
      for (const key of hull.legacyKeys || []) {
        const old = state.regions.get(String(key))
        if (old) return old
      }
      return null
    }

    // ---------------- 尺寸 ----------------
    function resize() {
      const rect = canvas.getBoundingClientRect()
      // 画布被 display:none（切到 3D）时 rect 是 0×0。这时如果照常写后备缓冲，
      // 会把它改成 1×1；等切回 2D 就只剩一张空画布。隐藏时直接跳过，可见时再量。
      if (rect.width < 2 || rect.height < 2) return false
      state.dpr = Math.min(2, window.devicePixelRatio || 1)
      state.w = rect.width
      state.h = rect.height
      canvas.width = Math.round(state.w * state.dpr)
      canvas.height = Math.round(state.h * state.dpr)
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0)
      buildStars()
      draw()
      return true
    }

    /** 背景星尘：屏幕坐标，跟着镜头做极慢视差。 */
    function buildStars() {
      const count = Math.round((state.w * state.h) / 9000)
      const out = []
      for (let i = 0; i < count; i++) {
        const r = Math.random()
        out.push({
          x: Math.random() * state.w,
          y: Math.random() * state.h,
          r: r < 0.86 ? 0.6 : r < 0.97 ? 1.1 : 1.7,
          a: 0.12 + Math.random() * 0.5,
          p: 0.15 + Math.random() * 0.85,
          tw: Math.random() * Math.PI * 2,
        })
      }
      state.stars = out
    }

    // ---------------- 布局 ----------------
    function initLayout() {
      const nodes = state.nodes
      const clusters = state.clusters
      if (!clusters.length) return
      // 每个簇按记忆条数估半径（面积 ∝ 条数）；最大的簇坐中心，其余围一圈，
      // 圈半径 = 中心簇半径 ×0.9 + 自己半径 + 间距，保证互不吞并。
      const counts = new Map()
      for (const n of nodes) counts.set(n.cluster, (counts.get(n.cluster) || 0) + 1)
      for (const c of clusters) c._n = counts.get(c.id) || 1
      const radiusOf = (c) => 50 + Math.sqrt(c._n) * 19
      for (const c of clusters) c._rad = radiusOf(c)
      const order = clusters.slice().sort((a, b) => b._n - a._n)
      const hub = order[0]
      const satellites = order.slice(1)
      hub._cx = 0
      hub._cy = 0
      satellites.forEach((c, i) => {
        const ang = (i / Math.max(1, satellites.length)) * Math.PI * 2 - Math.PI / 2
        // 圆心距 = 两团半径之和 + 间距，保证边缘不打架
        const r = hub._rad + c._rad + 200
        c._cx = Math.cos(ang) * r * 1.06
        c._cy = Math.sin(ang) * r
      })
      const cIndex = new Map(clusters.map((c, i) => [c.id, i]))
      for (const node of nodes) {
        const ci = cIndex.get(node.cluster) || 0
        const c = clusters[ci] || { _cx: 0, _cy: 0, _rad: 120 }
        const rnd = h32(node.id) >>> 0
        const a = ((rnd % 1000) / 1000) * Math.PI * 2
        // 注意：h32 是无符号 32 位，右移必须用 >>>，用 >> 会移出负数 → sqrt(负) = NaN
        // （曾因此让一半节点成为 NaN 坐标，抽取时整屏只剩一团）
        let rad = Math.sqrt(((rnd >>> 10) % 1000) / 1000) * (c._rad || 120)
        if (!isFinite(rad)) rad = (c._rad || 120) * 0.5
        node.x = c._cx + Math.cos(a) * rad
        node.y = c._cy + Math.sin(a) * rad
        if (!isFinite(node.x) || !isFinite(node.y)) {
          node.x = c._cx || 0
          node.y = c._cy || 0
        }
        node.vx = 0
        node.vy = 0
        node.r = nodeRadius(node)
        node.color = LEVEL_COLOR[node.level] || '#9fb6cc'
        node.rgb = hexToRgb(node.color)
      }
    }

    function nodeRadius(node) {
      const base = 1.35 + (node.heat || 0.4) * 3.4 + (node.importance || 1) * 0.5
      return Math.min(7.2, base)
    }

    /** 力导向：网格加速的斥力 + 弹簧 + 簇心引力。 */
    function simulate(ticks, decay) {
      const nodes = state.nodes
      if (!nodes.length) return
      // 3000+ 的图在 load 时就按簇排好、不跑生长动画；这里同样走粗布局：
      // 只留弹簧和簇心引力，跳过全量斥力/硬分离。否则 24 个项目簇叠在一起时，
      // 单帧要扫几十万对邻居，4600 节点会从 6ms 预算掉到 40ms+。
      const coarse = nodes.length > 3000
      const edges = state.edges
      const clusters = state.clusters
      const cMap = new Map()
      for (const c of clusters) cMap.set(c.id, c)
      const degree = new Map()
      const pairW = new Map()
      for (const e of edges) {
        degree.set(e.a, (degree.get(e.a) || 0) + 1)
        degree.set(e.b, (degree.get(e.b) || 0) + 1)
        // 记住每对节点之间最强的证据权重：关系越铁，两个点就该挨得越近
        const key = e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a
        const w = e.w || 0.3
        if (!pairW.has(key) || pairW.get(key) < w) pairW.set(key, w)
      }

      for (let t = 0; t < ticks; t++) {
        const alpha = state.alpha
        // 1) 斥力（网格）；粗布局跳过，见函数头的 3000+ 说明。
        if (!coarse) {
          const cell = 110
          const grid = new Map()
          for (const n of nodes) {
            const gx = Math.floor(n.x / cell)
            const gy = Math.floor(n.y / cell)
            const key = gx + ',' + gy
            let bucket = grid.get(key)
            if (!bucket) grid.set(key, (bucket = []))
            bucket.push(n)
          }
          for (const n of nodes) {
            const gx = Math.floor(n.x / cell)
            const gy = Math.floor(n.y / cell)
            for (let dx = -1; dx <= 1; dx++) {
              for (let dy = -1; dy <= 1; dy++) {
                const bucket = grid.get(gx + dx + ',' + (gy + dy))
                if (!bucket) continue
                for (const m of bucket) {
                  if (m === n) continue
                  let ddx = n.x - m.x
                  let ddy = n.y - m.y
                  let d2 = ddx * ddx + ddy * ddy
                  if (d2 > 40000 || d2 <= 0.0001) continue
                  const d = Math.sqrt(d2)
                  const rep = (900 * alpha) / d2
                  const f = Math.min(4.2, rep)
                  n.vx += (ddx / d) * f
                  n.vy += (ddy / d) * f
                }
              }
            }
          }
        }
        // 2) 弹簧（跨簇的拉得更软，避免把两个簇拽到一起）
        for (const e of edges) {
          const a = e._a
          const b = e._b
          if (!a || !b) continue
          const cross = a.cluster !== b.cluster
          let ddx = b.x - a.x
          let ddy = b.y - a.y
          const d = Math.sqrt(ddx * ddx + ddy * ddy) || 0.001
          // 静止长度也按权重来：证据越强，弹簧越短（关系越近）
          const ww = e.w || 0.4
          const target = (cross ? 46 : 26) + (cross ? 130 : 96) * Math.pow(1 - ww, 1.35)
          const k = ((cross ? 0.004 : 0.012) + 0.05 * ww) * alpha
          const f = (d - target) * k
          ddx /= d
          ddy /= d
          a.vx += ddx * f
          a.vy += ddy * f
          b.vx -= ddx * f
          b.vy -= ddy * f
        }
        // 3) 簇锚点引力 + 越界回拉 + 阻尼
        for (const n of nodes) {
          const c = cMap.get(n.cluster)
          if (c) {
            const ax = c._cx || 0
            const ay = c._cy || 0
            n.vx += (ax - n.x) * 0.034 * alpha
            n.vy += (ay - n.y) * 0.034 * alpha
            const dist = Math.hypot(n.x - ax, n.y - ay)
            const limit = (c._rad || 140) * 1.0
            if (isFinite(dist) && dist > limit) {
              // 硬边界：超出簇半径就把节点往回按（^1.6 的力，越界越多越强）
              const over = dist - limit
              const pull = Math.min(58, over * 0.16 + over * over * 0.0009) * alpha
              n.vx -= ((n.x - ax) / dist) * pull
              n.vy -= ((n.y - ay) / dist) * pull
            }
          }
          const damp = 0.86
          n.vx *= damp
          n.vy *= damp
          const max = 14
          if (!isFinite(n.vx)) n.vx = 0
          if (!isFinite(n.vy)) n.vy = 0
          if (n.vx > max) n.vx = max
          if (n.vx < -max) n.vx = -max
          if (n.vy > max) n.vy = max
          if (n.vy < -max) n.vy = -max
          if (n.pinned) continue
          n.x += n.vx + (Math.random() - 0.5) * 0.6
          n.y += n.vy + (Math.random() - 0.5) * 0.6
          if (!isFinite(n.x) || !isFinite(n.y)) {
            const bx = (c && c._cx) || 0
            const by = (c && c._cy) || 0
            const rr = (c && c._rad ? c._rad : 120) * 0.6
            n.x = bx + (Math.random() - 0.5) * rr
            n.y = by + (Math.random() - 0.5) * rr
            n.vx = 0
            n.vy = 0
          }
        }
        // 4) 硬分离：每对节点留一个最小间距，别挤成密密麻麻一坨；粗布局同样跳过。
        if (!coarse) {
          for (let pass = 0; pass < 2; pass++) {
            const cell2 = 42
            const grid2 = new Map()
            for (const n of nodes) {
              const gx = Math.floor(n.x / cell2)
              const gy = Math.floor(n.y / cell2)
              const key = gx + ',' + gy
              let bucket = grid2.get(key)
              if (!bucket) grid2.set(key, (bucket = []))
              bucket.push(n)
            }
            for (const n of nodes) {
              if (n.pinned) continue
              const gx = Math.floor(n.x / cell2)
              const gy = Math.floor(n.y / cell2)
              for (let dx = -1; dx <= 1; dx++) {
                for (let dy = -1; dy <= 1; dy++) {
                  const bucket = grid2.get(gx + dx + ',' + (gy + dy))
                  if (!bucket) continue
                  for (const m of bucket) {
                    if (m === n) continue
                    let ddx = n.x - m.x
                    let ddy = n.y - m.y
                    let d2 = ddx * ddx + ddy * ddy
                    // 间距由「关系有多紧」决定：铁关系挨着，没关系的才疏开
                    const pk = n.id < m.id ? n.id + '|' + m.id : m.id + '|' + n.id
                    const pw = pairW.get(pk)
                    const minSep = (pw == null ? 52 : 26 + 44 * (1 - pw)) + (n.r || 2) + (m.r || 2)
                    if (d2 >= minSep * minSep) continue
                    if (d2 <= 0.0001) {
                      ddx = Math.random() - 0.5
                      ddy = Math.random() - 0.5
                      d2 = ddx * ddx + ddy * ddy || 0.01
                    }
                    const d = Math.sqrt(d2)
                    const push = (minSep - d) * 0.5
                    const ux = ddx / d
                    const uy = ddy / d
                    n.x += ux * push
                    n.y += uy * push
                    if (!m.pinned) {
                      m.x -= ux * push
                      m.y -= uy * push
                    }
                  }
                }
              }
            }
          }
        }
        state.alpha = Math.max(0.02, state.alpha * decay)
      }
      // 坐标变了：告诉绘制层「上一帧的边路径缓存失效了」。
      // 静止时（绝大多数时间）这份缓存让每帧省掉几千条曲线的重建。
      state.geoVersion = (state.geoVersion || 0) + 1
    }

    /** 时间轴布局：横轴＝记忆时间，纵轴＝工作区。 */
    function layoutTime() {
      const nodes = state.nodes
      if (!nodes.length) return
      const times = nodes.map((n) => n.createdAt || 0).filter((x) => x > 0)
      const min = Math.min(...times)
      const maxs = Math.max(...times)
      const span = Math.max(1, maxs - min)
      const clusters = state.clusters
      const idx = new Map(clusters.map((c, i) => [c.id, i]))
      const rowH = Math.min(120, (state.h * 0.62) / Math.max(1, clusters.length))
      state.timeRange = { min, max: maxs }
      state.timeRows = clusters.map((c, i) => ({ id: c.id, title: c.title || c.label || '', y: -state.h * 0.3 + i * rowH, color: c.color }))
      for (const n of nodes) {
        const t = n.createdAt || min
        n.tx = state.w * 0.12 + ((t - min) / span) * state.w * 0.76 - state.w / 2
        n.ty = -state.h * 0.3 + (idx.get(n.cluster) || 0) * rowH
      }
    }

    // ---------------- 数据 ----------------
    /**
     * 区块加载（MC 那一套的骨架）：把世界切成格子，按「离视口中心远近」排队，
     * 每帧只点亮一点点，同时把力导向按帧推进——星云是长出来的，不是蹦出来的。
     */
    function startReveal() {
      // 系统里选了「减少动态效果」的人，不要看二十秒的生长动画：直接全亮。
      if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        for (const n of state.nodes) n.reveal = 1
        state.pump = null
        state.alpha = 1
        return
      }
      const CELL = 900
      const cells = new Map()
      for (const n of state.nodes) {
        const k = Math.floor(n.x / CELL) + ',' + Math.floor(n.y / CELL)
        let arr = cells.get(k)
        if (!arr) cells.set(k, (arr = []))
        arr.push(n)
      }
      const cx = state.cam.x
      const cy = state.cam.y
      const dist = (arr) => {
        let sx = 0, sy = 0
        for (const n of arr) { sx += n.x; sy += n.y }
        return Math.hypot(sx / arr.length - cx, sy / arr.length - cy)
      }
      const order = [...cells.values()].sort((A, B) => dist(A) - dist(B))
      const t0 = performance.now()
      let t = 0
      for (const arr of order) {
        // 同一格里重要度高的先长出来（主人打开页面通常在找重要的东西）
        arr.sort((a, b) => (b.importance || 0) - (a.importance || 0))
        for (let i = 0; i < arr.length; i++) {
          arr[i].reveal = 0
          arr[i].delay = t + Math.min(220, i * 8)
        }
        t += 62 // 每格错开一点，形成"扫过去"的波
      }
      // 万条图：420 轮力导向要十几秒，首屏等不起。格子初始位置已经分好簇，
      // 少量轮次足以把同一格的节点拉开；细节交给用户缩放/拖动后的按需推进。
      const ticksTarget = state.nodes.length > 3000 ? 48 : state.nodes.length > 1000 ? 180 : 420
      state.pump = { t0, done: false, total: state.nodes.length, ticks: 0, ticksTarget }
      state.alpha = 1
    }

    /** 加载进度（给界面显示"正在生长 42%"）。 */
    api.progress = function progress() {
      if (!state.pump) return { done: true, shown: state.nodes.length, total: state.nodes.length }
      let shown = 0
      for (const n of state.nodes) if ((n.reveal || 0) >= 0.98) shown++
      return { done: state.pump.done, shown, total: state.nodes.length }
    }

    function pumpReveal(now) {
      const p = state.pump
      if (!p) return false
      const t = now - p.t0
      let shown = 0
      for (const n of state.nodes) {
        if ((n.reveal || 0) >= 1) { shown++; continue }
        const el = t - (n.delay || 0)
        n.reveal = el <= 0 ? 0 : Math.min(1, el / 240)
      }
      // 边生根之后力导向还在找位置：每帧按 8ms 预算推进，直到走完目标轮次
      // （注意：不能"点全亮就停"，否则布局只跑了几十轮，星团会挤成一坨）
      const ticksTarget = p.ticksTarget || 420
      if (p.ticks < ticksTarget) {
        const budget = 8
        const s0 = performance.now()
        while (performance.now() - s0 < budget && p.ticks < ticksTarget) {
          simulate(1, 0.994)
          p.ticks++
        }
        if (shown < p.total) return true
      }
      p.done = true
      state.pump = null
      return false
    }

    api.load = function load(graph, keepView) {
      const loadT0 = performance.now()
      const first = !state.graph
      state.graph = graph
      state.edgeCache = null // 换了一批数据，上一帧的边路径一律作废
      state.boxesDirty = true
      state.nodes = graph.nodes.map((n) => ({ ...n }))
      state.byId = new Map(state.nodes.map((n) => [n.id, n]))
      state.edges = graph.edges
        .map((e) => ({ ...e, _a: state.byId.get(e.a), _b: state.byId.get(e.b) }))
        .filter((e) => e._a && e._b)
      state.clusters = (graph.clusters || []).map((c) => ({ ...c }))
      initLayout()
      if (!keepView || first) api.fit(true)
      if (graph.v >= 2) {
        if (state.nodes.length > 3000 || window.__NEBULA_SNAPSHOT__) {
          // 快照没有后端、也没有第二次机会：直接出图，不依赖 rAF 的生长动画。
          // 万条图更是如此：生长动画 + 每帧重绘会把首屏拖到十几秒。
          // 先同步走少量轮次把格子里的点拉开，一次画完；细节交给缩放后的重绘。
          state.alpha = 1
          // 初始位置已经按簇排好；万条图不再跑力导向，直接出图。
          for (const n of state.nodes) n.reveal = 1
          state.pump = null
        } else {
          // 精简图：先按格子排队做"区块加载"，布局靠后续每帧推进
          for (const n of state.nodes) n.reveal = 0
          startReveal()
        }
      } else {
        state.alpha = 1
        simulate(420, 0.988)
        for (const n of state.nodes) n.reveal = 1
      }
      draw()
      api.timings = { loadMs: Math.round(performance.now() - loadT0), nodes: state.nodes.length, edges: state.edges.length, pump: state.pump ? state.pump.ticksTarget : 0 }
    }

    /**
     * 追加一页（1.9.0）：只把新节点摆进各自簇里，**不动相机、不重排已有节点**。
     * 新节点直接 reveal=1（用户已经在看这张图了，再放生长动画反而像卡住）。
     * @returns {{added:number, edges:number, ms:number}}
     */
    api.append = function append(addNodes, addEdges) {
      const t0 = performance.now()
      if (!state.graph || !Array.isArray(addNodes)) return { added: 0, edges: 0, ms: 0 }
      const cMap = new Map(state.clusters.map((c) => [c.id, c]))
      let extra = 0
      let added = 0
      for (const raw of addNodes) {
        if (!raw || state.byId.has(raw.id)) continue
        const node = { ...raw }
        let c = cMap.get(node.cluster)
        if (!c) {
          // 第一页里没出现过的簇：在外圈按序号找个位子，免得全堆在原点
          const ang = extra * 2.399963 // 黄金角，散得均匀又不规则
          const r = 320 + extra * 140
          extra++
          c = { id: node.cluster, _cx: Math.cos(ang) * r, _cy: Math.sin(ang) * r, _rad: 150 }
          cMap.set(node.cluster, c)
        }
        const rnd = h32(node.id) >>> 0
        const ang = ((rnd % 1000) / 1000) * Math.PI * 2
        let rad = Math.sqrt(((rnd >>> 10) % 1000) / 1000) * (c._rad || 120)
        if (!isFinite(rad)) rad = (c._rad || 120) * 0.5
        node.x = (c._cx || 0) + Math.cos(ang) * rad
        node.y = (c._cy || 0) + Math.sin(ang) * rad
        if (!isFinite(node.x) || !isFinite(node.y)) {
          node.x = c._cx || 0
          node.y = c._cy || 0
        }
        node.vx = 0
        node.vy = 0
        node.r = nodeRadius(node)
        node.color = LEVEL_COLOR[node.level] || '#9fb6cc'
        node.rgb = hexToRgb(node.color)
        node.reveal = 1
        state.nodes.push(node)
        state.byId.set(node.id, node)
        added++
      }
      let edges = 0
      for (const e of addEdges || []) {
        const ea = state.byId.get(e.a)
        const eb = state.byId.get(e.b)
        if (!ea || !eb) continue
        state.edges.push({ ...e, _a: ea, _b: eb })
        edges++
      }
      if (added) {
        state.edgeCache = null // 边集合变了，上一帧缓存的两端位置作废
        state.boxesDirty = true
        state.geoVersion = (state.geoVersion || 0) + 1 // 空间网格跟着重建
        draw()
      }
      return { added, edges, ms: Math.round(performance.now() - t0) }
    }

    api.fit = function fit(instant) {
      state.autoFit = true
      const nodes = api.visibleNodes()
      if (!nodes.length) return
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const n of nodes) {
        if (n.x < minX) minX = n.x
        if (n.x > maxX) maxX = n.x
        if (n.y < minY) minY = n.y
        if (n.y > maxY) maxY = n.y
      }
      const pad = 62
      const P = state.pad || { left: 0, right: 0, top: 0, bottom: 0 }
      const availW = Math.max(220, state.w - P.left - P.right)
      const availH = Math.max(220, state.h - P.top - P.bottom)
      const bw = maxX - minX + pad * 2
      const bh = maxY - minY + pad * 2
      const k = Math.min(availW / bw, availH / bh, 1.35)
      // 让内容落在「可用区域」的中心，而不是画布中心（左侧有筛选面板时要往右挪）
      const cx = P.left + availW / 2 - state.w / 2
      const cy = P.top + availH / 2 - state.h / 2
      state.target = {
        k,
        x: (minX + maxX) / 2 - cx / k,
        y: (minY + maxY) / 2 - cy / k,
      }
      if (instant) {
        state.cam.k = k
        state.cam.x = state.target.x
        state.cam.y = state.target.y
        state.target = null
      }
    }

    /** 给界面留出面板位置。 */
    api.setPadding = function setPadding(p) {
      const prev = state.pad
      const next = { left: 0, right: 0, top: 0, bottom: 0, ...(p || {}) }
      state.pad = next
      const changed = !prev || ['left', 'right', 'top', 'bottom'].some((k) => prev[k] !== next[k])
      // 窄屏/侧栏开合会改变可用区域。用户没动过镜头时重新框一次全图，
      // 否则 1440 的取景会被原样带到 390，图跑到屏幕外只剩一片空白。
      if (changed && state.autoFit && state.nodes.length) {
        api.fit(true)
        api.redraw()
      }
    }

    /** 拉远时点的聚合光斑：返回那个工作区 id（不是个体节点，所以没点到就退化成 null）。 */
    api.lodAt = function lodAt(sx, sy) {
      const agg = state.lodAgg
      if (!agg || !agg.size) return null
      let best = null
      let bestD = Infinity
      for (const [ws, a] of agg) {
        const d = Math.hypot(sx - a.cx, sy - a.cy)
        const hitR = a.badgeR || a.rad
        if (d <= hitR && d < bestD) {
          bestD = d
          best = ws
        }
      }
      return best
    }

    /** LOD 当前状态（调试/自动化用）：哪些簇被聚合成光斑、缩放多少。 */
    api.lodInfo = function lodInfo() {
      const agg = state.lodAgg || new Map()
      return {
        k: Number(state.cam.k.toFixed(3)),
        clusters: [...agg.entries()].map(([ws, a]) => ({ ws, n: a.n, r: Math.round(a.badgeR || a.rad), x: Math.round(a.cx), y: Math.round(a.cy) })),
      }
    }

    /** 凹包当前状态（调试/自动化用）：哪些项目画成了多边形、点数与屏幕包围盒。 */
    api.hullInfo = function hullInfo() {
      const k = state.cam.k
      return {
        k: Number(k.toFixed(3)),
        count: state.hulls.length,
        hover: state.hoverHull || null,
        hoverProject: state.hoverProject || null,
        hulls: state.hulls.map((h) => {
          const xs = h.path.map((p) => (p[0] - state.cam.x) * k + state.w / 2)
          const ys = h.path.map((p) => (p[1] - state.cam.y) * k + state.h / 2)
          return {
            project: h.project,
            key: h.key,
            n: h.count,
            points: h.path.length,
            manual: !!h.manual,
            x: Math.round(Math.min(...xs)),
            y: Math.round(Math.min(...ys)),
            w: Math.round(Math.max(...xs) - Math.min(...xs)),
            h: Math.round(Math.max(...ys) - Math.min(...ys)),
          }
        }),
      }
    }

    /** 屏幕坐标命中哪个凹包（调试/自动化用）；没有命中返回 null。 */
    api.hullAt = function hullAt(sx, sy) {
      const h = pickHull(sx, sy)
      return h ? { project: h.project, key: h.key, n: h.count } : null
    }

    /** 载入手动轮廓：Map 或普通对象都收，key 是 workspace\0project。 */
    api.setRegions = function setRegions(regions) {
      const next = new Map()
      const src = regions instanceof Map ? regions : Object.entries(regions || {})
      for (const [key, value] of src) {
        if (!value || !Array.isArray(value.points) || value.points.length < 3) continue
        next.set(String(key), { points: value.points.map((p) => ({ x: Number(p.x), y: Number(p.y) })) })
      }
      state.regions = next
      api.redraw()
    }

    /** 进入轮廓编辑；返回编辑态（归一化点 + 参考包围盒），找不到凹包返回 null。 */
    api.beginRegionEdit = function beginRegionEdit(key) {
      const hull = state.hulls.find((h) => String(h.key) === String(key))
      if (!hull) return null
      const manual = state.regions.get(String(hull.key))
      const points = manual && Array.isArray(manual.points) && manual.points.length >= 3
        ? manual.points.map((p) => ({ x: p.x, y: p.y }))
        : normalizedFromHull(hull)
      if (points.length < 3) return null
      state.regionEdit = {
        key: String(hull.key),
        workspace: String(hull.workspace || ''),
        project: String(hull.project || ''),
        points,
        bbox: Object.assign({}, hull.autoBbox || hull.bbox),
      }
      state.regionDrag = null
      state.hoverHull = hull.key
      api.redraw()
      emit('regionediting', api.regionEditInfo())
      return api.regionEditInfo()
    }

    api.regionEditInfo = function regionEditInfo() {
      const e = state.regionEdit
      if (!e) return null
      return {
        key: e.key,
        workspace: e.workspace,
        project: e.project,
        points: e.points.map((p) => ({ x: p.x, y: p.y })),
      }
    }

    /** 退出编辑；不保存也不复位，只清本地编辑态。 */
    api.endRegionEdit = function endRegionEdit() {
      if (!state.regionEdit) return
      state.regionEdit = null
      state.regionDrag = null
      api.redraw()
      emit('regionediting', null)
    }

    /** 左栏项目行悬停时，让同一项目的所有凹包一起加亮（不只当前工作区那一块）。 */
    api.hoverProject = function hoverProject(project) {
      const next = project == null || project === '' ? null : String(project)
      if (state.hoverProject === next) return
      state.hoverProject = next
      api.redraw()
    }

    /** 与项目轨共用一套颜色，避免左栏圆点和画布轮廓各说各话。 */
    api.projectColor = projectColor

    /** 下钻一个项目：把镜头推到这一簇的范围（不筛掉别人，保留上下文）。 */    api.focusCluster = function focusCluster(ws) {
      const list = state.nodes.filter((n) => !n.hidden && n.cluster === ws)
      if (!list.length) return
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const n of list) {
        if (n.x < minX) minX = n.x
        if (n.x > maxX) maxX = n.x
        if (n.y < minY) minY = n.y
        if (n.y > maxY) maxY = n.y
      }
      const pad = 90
      const P = state.pad || { left: 0, right: 0, top: 0, bottom: 0 }
      const availW = Math.max(220, state.w - P.left - P.right)
      const availH = Math.max(220, state.h - P.top - P.bottom)
      const k = Math.min(availW / (maxX - minX + pad * 2), availH / (maxY - minY + pad * 2), 3.2)
      const cx = P.left + availW / 2 - state.w / 2
      const cy = P.top + availH / 2 - state.h / 2
      state.target = { k, x: (minX + maxX) / 2 - cx / k, y: (minY + maxY) / 2 - cy / k }
    }

    /** 世界坐标 → 屏幕坐标。 */
    function toScreen(x, y) {
      return [
        (x - state.cam.x) * state.cam.k + state.w / 2,
        (y - state.cam.y) * state.cam.k + state.h / 2,
      ]
    }
    function toWorld(sx, sy) {
      return [
        (sx - state.w / 2) / state.cam.k + state.cam.x,
        (sy - state.h / 2) / state.cam.k + state.cam.y,
      ]
    }
    api.toScreen = toScreen
    api.toWorld = toWorld

    // ---------------- 视口裁剪 ----------------
    // 5 万条记忆时图上有十几万条边。整帧重建路径会让每次拖动/缩放都卡一下，
    // 所以把节点与边都登记到世界坐标网格里：
    //   nodeGrid —— pick() 只查指针附近的格子，不再线性扫 5 万个点；
    //   edgeGrid —— draw() 只把「与视口相交的格子」里的边拿去建路径，放大后只剩几个百分点。
    // 网格版本跟着 geoVersion 与 hiddenVersion 走：位置或显隐一变就重建。
    const NODE_CELL = 96
    const EDGE_CELL = 384
    // 超过这个规模、又拉得这么远时，逐条画边没有意义：改画簇级网络
    const BIG_EDGE_LOD = 20000
    const EDGE_LOD_K = 1

    function gridSignature() {
      return (state.geoVersion || 0) + '|' + (state.hiddenVersion || 0) + '|' + state.nodes.length + '|' + state.edges.length
    }

    function ensureGrids() {
      const sig = gridSignature()
      if (state.grids && state.gridSig === sig) return
      const nodeGrid = new Map()
      for (let i = 0; i < state.nodes.length; i++) {
        const n = state.nodes[i]
        if (n.hidden) continue
        const key = Math.floor(n.x / NODE_CELL) + ',' + Math.floor(n.y / NODE_CELL)
        let arr = nodeGrid.get(key)
        if (!arr) nodeGrid.set(key, (arr = []))
        arr.push(i)
      }
      const edgeGrid = new Map()
      for (let i = 0; i < state.edges.length; i++) {
        const e = state.edges[i]
        const a = e._a
        const b = e._b
        if (!a || !b) continue
        const c0 = Math.floor(Math.min(a.x, b.x) / EDGE_CELL)
        const c1 = Math.floor(Math.max(a.x, b.x) / EDGE_CELL)
        const r0 = Math.floor(Math.min(a.y, b.y) / EDGE_CELL)
        const r1 = Math.floor(Math.max(a.y, b.y) / EDGE_CELL)
        for (let cy = r0; cy <= r1; cy++) {
          for (let cx = c0; cx <= c1; cx++) {
            const key = cx + ',' + cy
            let arr = edgeGrid.get(key)
            if (!arr) edgeGrid.set(key, (arr = []))
            arr.push(i)
          }
        }
      }
      // 大图远景：把边按「簇到簇」压成一张几十条的网络。
      // 5 万条时十几万条曲线在 1 像素尺度上没有信息量，只会把整帧时间烧在路径上。
      const links = new Map()
      if (state.nodes.length >= BIG_EDGE_LOD) {
        for (const e of state.edges) {
          const a = e._a
          const b = e._b
          if (!a || !b || a.cluster === b.cluster) continue
          const key = a.cluster < b.cluster ? a.cluster + '\u0000' + b.cluster : b.cluster + '\u0000' + a.cluster
          let link = links.get(key)
          if (!link) links.set(key, (link = { ca: a.cluster, cb: b.cluster, n: 0, w: 0, t: e.t }))
          link.n++
          link.w += e.w || 0.4
        }
      }
      state.grids = { nodeGrid, edgeGrid, links }
      state.gridSig = sig
      state.edgeMark = new Uint32Array(state.edges.length)
      state.edgeGen = 0
    }

    /** 视口对应的世界矩形（带一点余量，免得屏幕边缘的曲线被切掉半截）。 */
    function viewRect(marginPx) {
      const k = state.cam.k || 1
      const mx = (marginPx || 0) / k
      const hw = state.w / 2 / k + mx
      const hh = state.h / 2 / k + mx
      return { x0: state.cam.x - hw, y0: state.cam.y - hh, x1: state.cam.x + hw, y1: state.cam.y + hh }
    }

    /** 与视口相交的边下标（去重）。整图可见时就是全部边，量级与裁剪前相同。 */
    function visibleEdgeIndices(rect) {
      ensureGrids()
      const grid = state.grids.edgeGrid
      const mark = state.edgeMark
      const gen = (state.edgeGen = (state.edgeGen || 0) + 1)
      const out = []
      const c0 = Math.floor(rect.x0 / EDGE_CELL)
      const c1 = Math.floor(rect.x1 / EDGE_CELL)
      const r0 = Math.floor(rect.y0 / EDGE_CELL)
      const r1 = Math.floor(rect.y1 / EDGE_CELL)
      for (let cy = r0; cy <= r1; cy++) {
        for (let cx = c0; cx <= c1; cx++) {
          const arr = grid.get(cx + ',' + cy)
          if (!arr) continue
          for (let j = 0; j < arr.length; j++) {
            const idx = arr[j]
            if (mark[idx] === gen) continue
            mark[idx] = gen
            out.push(idx)
          }
        }
      }
      if (gen >= 4294967295) {
        state.edgeMark = new Uint32Array(state.edges.length)
        state.edgeGen = 0
      }
      return out
    }

    // ---------------- 绘制 ----------------
    function drawStars() {
      const t = performance.now() / 1000
      // 浅底上的浅蓝点等于没有，换成一层压得很淡的墨点，像纸上的纤维
      const lightStars = document.documentElement.dataset.theme === 'light'
      for (const s of state.stars) {
        const px = (s.x + state.cam.x * -0.012 * s.p) % state.w
        const py = (s.y + state.cam.y * -0.012 * s.p) % state.h
        const a = s.a * (0.72 + 0.28 * Math.sin(t * 0.7 + s.tw))
        ctx.fillStyle = lightStars
          ? `rgba(92, 106, 124, ${a * 0.55})`
          : `rgba(190,215,245,${a})`
        ctx.beginPath()
        ctx.arc(px < 0 ? px + state.w : px, py < 0 ? py + state.h : py, s.r, 0, 6.2832)
        ctx.fill()
      }
    }

    function visibleEdge(e) {
      const f = state.filter
      if (!f) return true
      if (f.types && !f.types.has(e.t)) return false
      if (f.minW && e.w < f.minW) return false
      if (f.ws && e._a && !f.ws.has(e._a.ws)) return false
      return true
    }

    /** 簇级网络：大图拉远时代替逐条边（几十条线，一帧画完）。 */
    function drawClusterLinks(links) {
      const center = (id) => {
        const b = state.boxes && state.boxes.get(id)
        return b ? [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2] : null
      }
      let maxN = 1
      for (const [, l] of links) if (l.n > maxN) maxN = l.n
      ctx.save()
      ctx.lineCap = 'round'
      for (const [, l] of links) {
        const a = center(l.ca)
        const b = center(l.cb)
        if (!a || !b) continue
        const [ax, ay] = toScreen(a[0], a[1])
        const [bx, by] = toScreen(b[0], b[1])
        const t = Math.sqrt(l.n / maxN)
        ctx.strokeStyle = rgba(TYPE_COLOR[l.t] || '#8fb8d8', 0.05 + 0.15 * t)
        ctx.lineWidth = Math.max(0.6, 0.8 + 2.6 * t)
        ctx.beginPath()
        ctx.moveTo(ax, ay)
        ctx.lineTo(bx, by)
        ctx.stroke()
      }
      ctx.restore()
    }

    /** 每帧耗时的观测值（自动化验收与「为什么拖动会卡」的排查都靠它）。 */
    function draw() {
      const t0 = performance.now()
      drawInner()
      state.lastDrawMs = Math.round((performance.now() - t0) * 10) / 10
    }

    function drawInner() {
      const k = state.cam.k
      ctx.clearRect(0, 0, state.w, state.h)
      // 画布自己铺底，把 body 的背景整个盖住 —— 白档必须在这里一起换，
      // 否则浅色界面里会嵌一块黑，比不做白档还难看。
      ctx.fillStyle = document.documentElement.dataset.theme === 'light' ? '#f4f1ea' : '#04060c'
      ctx.fillRect(0, 0, state.w, state.h)

      drawStars()

      // 世界坐标包围盒只算一次：平移/缩放下每帧只把 4 个角投到屏幕
      // （原来每帧遍历 1400+ 个节点算簇包围盒，拖动时白烧 CPU；顺带让"拖到哪都不断帧"）
      if (state.boxesDirty !== false || !state.boxes) {
        const boxes = new Map()
        for (const n of state.nodes) {
          if (n.hidden) continue
          let b = boxes.get(n.cluster)
          if (!b) {
            b = { minX: n.x, maxX: n.x, minY: n.y, maxY: n.y, n: 0 }
            boxes.set(n.cluster, b)
          }
          if (n.x < b.minX) b.minX = n.x
          if (n.x > b.maxX) b.maxX = n.x
          if (n.y < b.minY) b.minY = n.y
          if (n.y > b.maxY) b.maxY = n.y
          b.n++
        }
        state.boxes = boxes
        state.boxesDirty = false
        // 包围盒变了 → LOD 聚合范围可能变 → 边路径缓存跟着失效
        state.boxVersion = (state.boxVersion || 0) + 1
      }
      const clusterLabels = []
      const sel = state.selected
      // LOD：拉远时，屏幕半径过小的簇整团并成一个聚合光斑（旁边写条数），点它可下钻。
      // 判据是"这团在屏幕上有多大"，不是写死的缩放级别——所以和窗口大小、缩放都自洽。
      const agg = new Map()
      const LOD_MIN_R = 96
      state.lodAgg = agg
      // 每个簇里「还被筛选留下」的节点数。全被筛掉的簇不该再画光斑——
      // 否则画面说「这一屏没有记忆」，旁边还挂着 131 个光斑，人只会以为界面在骗他。
      const visByCluster = new Map()
      for (const n of state.nodes) if (!n.hidden) visByCluster.set(n.cluster, (visByCluster.get(n.cluster) || 0) + 1)
      if (state.mode === 'nebula') {
        // 项目凹包：同一 project + workspace 的可见节点包成一块柔和多边形。
        // 镜头移动不重算 —— buildHulls 的缓存键含 layoutVersion（geoVersion），
        // 只有节点位置/筛选变了才会失效。
        const hullLib = window.NebulaHull
        if (hullLib && typeof hullLib.buildHulls === 'function') {
          const visNodes = []
          for (const n of state.nodes) if (!n.hidden) visNodes.push(n)
          // 复制一层再改：buildHulls 返回的是缓存对象，手动轮廓不能写回缓存，
          // 否则复位之后下一次构建还会拿到被覆盖过的 path。
          const hulls = hullLib
            .buildHulls(visNodes, { cell: 16, pad: 14, version: state.geoVersion || 0 })
            .map((h) => Object.assign({}, h, { autoPath: h.path, autoBbox: h.bbox }))
          for (const hull of hulls) {
            const manual = manualRegionOf(hull)
            if (!manual || !Array.isArray(manual.points) || manual.points.length < 3) continue
            const b = hull.bbox
            hull.path = manual.points.map((p) => [
              b.x0 + Number(p.x) * (b.x1 - b.x0),
              b.y0 + Number(p.y) * (b.y1 - b.y0),
            ])
            hull.manual = true
          }
          state.hulls = hulls
          const aggKeys = new Set()
          const clusterOfKey = new Map()
          for (const n of visNodes) {
            const key = projectKeyOf(n)
            if (!clusterOfKey.has(key) && n.cluster != null) clusterOfKey.set(key, n.cluster)
          }
          const selNode = sel && state.byId ? state.byId.get(sel) : null
          const selKey = selNode ? projectKeyOf(selNode) : ''
          const selProject = selNode ? projectLabelOf(selNode) : ''
          for (const hull of hulls) {
            const path = hull.path
            if (!path || path.length < 3) continue
            const screen = new Array(path.length * 2)
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
            for (let i = 0; i < path.length; i++) {
              const sx = (path[i][0] - state.cam.x) * k + state.w / 2
              const sy = (path[i][1] - state.cam.y) * k + state.h / 2
              screen[i * 2] = sx
              screen[i * 2 + 1] = sy
              if (sx < minX) minX = sx
              if (sx > maxX) maxX = sx
              if (sy < minY) minY = sy
              if (sy > maxY) maxY = sy
            }
            const w = maxX - minX
            const h = maxY - minY
            const span = Math.max(w, h)
            if (span < 18) continue
            const col = projectColor(hull.project)
            if (span < LOD_MIN_R) {
              // 只有「一团」才值得做成计数章。单颗来源节点也套一个「1」的圆章，
              // 看起来像界面漏了个角标；让它退回菱形本体，画面更干净。
              if (hull.count > 1) {
                const clusterId = clusterOfKey.get(hull.key) || 'hull:' + hull.key
                const rad = Math.max(24, span * 0.58)
                const old = agg.get(clusterId)
                agg.set(clusterId, {
                  cx: (minX + maxX) / 2,
                  cy: (minY + maxY) / 2,
                  rad: old ? Math.max(old.rad, rad) : rad,
                  n: (old ? old.n : 0) + hull.count,
                  color: col,
                  title: String(hull.project || '未分组'),
                })
                aggKeys.add(hull.key)
              }
              continue
            }
            ctx.beginPath()
            ctx.moveTo(screen[0], screen[1])
            for (let i = 1; i < path.length; i++) ctx.lineTo(screen[i * 2], screen[i * 2 + 1])
            ctx.closePath()
            const hovered =
              state.hoverHull === hull.key ||
              (!!state.hoverProject && String(hull.project) === state.hoverProject)
            const isSel = selProject ? String(hull.project) === selProject : !!selKey && selKey === hull.key
            let fillAlpha = 0.065
            if (selNode) fillAlpha = isSel ? 0.15 : 0.03
            if (hovered) fillAlpha = Math.max(fillAlpha, 0.19)
            ctx.fillStyle = projectFill(hull.project, fillAlpha)
            ctx.fill()
            ctx.strokeStyle = projectStroke(hull.project, hovered ? 0.72 : isSel ? 0.5 : 0.26)
            ctx.lineWidth = hovered ? 1.8 : 1.1
            ctx.stroke()
            if (k > 0.10) {
              clusterLabels.push({
                fixed: true,
                x: minX + 8,
                y: minY + 16,
                text: String(hull.project || '未分组').toUpperCase() + ' · ' + hull.count,
                col,
              })
            }
          }
          state.aggHullKeys = aggKeys
        } else {
          state.hulls = []
          state.aggHullKeys = null
        }
      }

      const hl = state.highlight
      const hset = state.highlightSet

      // 连边：按「颜色 + 透明度档」归并成少量路径，一次 stroke 一批
      // （原来是每条边一个 beginPath/stroke，3000+ 边时光栅化开销全在这上面）
      //
      // 再加一层：静止时路径根本不用重建。镜头、坐标版本、聚类包围盒、筛选、高亮
      // 都没变，就直接复用上一帧那几批 Path2D —— 绝大多数时间画面是静的。
      const f = state.filter || {}
      const edgeKey = [
        state.cam.x,
        state.cam.y,
        state.cam.k,
        state.geoVersion || 0,
        state.boxVersion || 0,
        state.pump ? 'p' + state.pump.ticks : 'idle',
        hl || '',
        state.showAllEdges ? 'all' : 'hover',
        state.hover || '',
        hset ? hset.size + ':' + (hset.size ? Array.from(hset).slice(0, 3).join(',') : '') : '',
        sel || '',
        f.minW || 0,
        f.minImp || 0,
        f.ws ? 'w' + f.ws.size : 'wa',
        f.levels ? 'l' + f.levels.size : 'la',
        f.types ? 't' + f.types.size : 'ta',
        // 换一组同数量的工作区时 size 不变，但藏起来的节点变了——必须有版本号，
        // 否则边会沿用上一次筛选的路径，看着像筛选没生效。
        state.hiddenVersion || 0,
        state.w,
        state.h,
      ].join('|')

      let edgeBuckets
      // 远景大图：十几万条边在屏幕上只有一两像素长，逐条建路径纯属浪费。
      // 这种时候边要表达的信息只剩「哪几团之间连着」——直接画簇级网络。
      if (state.nodes.length >= BIG_EDGE_LOD) ensureGrids()
      const bigLod = state.nodes.length >= BIG_EDGE_LOD && k < EDGE_LOD_K && state.grids && state.grids.links.size > 0
      if (bigLod) {
        edgeBuckets = new Map()
        state.edgeCache = null
        // 远景只有簇级网络，没有「某个节点」可 hover；默认宁可不画，也不把整张网糊在脸上。
        const showClusterEdges = !!state.showAllEdges
        state.cull = {
          edges: state.edges.length,
          considered: 0,
          mode: showClusterEdges ? 'cluster' : 'hidden',
          links: state.grids.links.size,
        }
        if (showClusterEdges) drawClusterLinks(state.grids.links)
      } else if (state.edgeCache && state.edgeCache.key === edgeKey) {
        edgeBuckets = state.edgeCache.buckets
      } else {
        edgeBuckets = new Map()
        const edgePath = (bucket, ax, ay, bx, by) => {
          let p = edgeBuckets.get(bucket)
          if (!p) edgeBuckets.set(bucket, (p = new Path2D()))
          const mx = (ax + bx) / 2
          const my = (ay + by) / 2
          const dl = Math.hypot(bx - ax, by - ay) || 1
          const nx = -(by - ay) / dl
          const ny = (bx - ax) / dl
          const bend = Math.min(26, dl * 0.16)
          p.moveTo(ax, ay)
          p.quadraticCurveTo(mx + nx * bend, my + ny * bend, bx, by)
        }
        // 只处理视口里的边：放大之后这一步能把十几万条砍到几千条。
        // 拖动单个节点时退回全量：那条节点的边可能刚好被网格判在视口外，
        // 拖到一半线消失比慢一点更难受（而且拖动本身只有一条边在动）。
        const cand = state.drag && state.drag.type === 'node' ? null : visibleEdgeIndices(viewRect(220))
        const candN = cand ? cand.length : state.edges.length
        state.cull = { edges: state.edges.length, considered: candN, mode: 'edges', full: !cand }
        const focus = state.hover || state.selected
        const showAll = !!state.showAllEdges
        // 浅色画布上，同一条 rgba 边的对比度只有深底的四分之一左右——不放大，
        // 白档打开就是「有节点、没结构」。每帧读一次 dataset，别塞进几万次的循环里。
        const lightEdges = document.documentElement.dataset.theme === 'light'
        for (let ci = 0; ci < candN; ci++) {
          const e = cand ? state.edges[cand[ci]] : state.edges[ci]
          if (!visibleEdge(e)) continue
          // 常态只留「当前节点」这一跳的边；没有焦点就一条都不画。
          if (!showAll && (!focus || (e.a !== focus && e.b !== focus))) continue
          const a = e._a
          const b = e._b
          // 端点被筛掉了，这条线就没有归属：留着会变成画面中央的「孤儿细线」
          if (a.hidden || b.hidden) continue
          // 区块加载：两端都点亮到 85% 才画这条边，否则会先有线后有点
          const ra = a.reveal == null ? 1 : a.reveal
          const rb = b.reveal == null ? 1 : b.reveal
          const rMin = ra < rb ? ra : rb
          if (rMin < 0.85) continue
          // LOD：两端都被聚合成光斑时，这条边没有个体可连，跳过
          const aggHulls = state.aggHullKeys
          if (aggHulls && aggHulls.size) {
            const ak = projectKeyOf(a)
            const bk = projectKeyOf(b)
            if (aggHulls.has(ak) && aggHulls.has(bk)) continue
          }
          const [ax, ay] = toScreen(a.x, a.y)
          const [bx, by] = toScreen(b.x, b.y)
          if (ax < -200 || ay < -200 || bx < -200 || by < -200) continue
          if (ax > state.w + 200 || bx > state.w + 200) continue
          let alpha = 0.1 + 0.32 * (e.w || 0.4)
          // 直接连到焦点的边亮一档；全量模式下其余边保持原亮度，不靠「压暗」假装隐藏。
          if (focus && (e.a === focus || e.b === focus)) alpha = 0.12 + 0.5 * (e.w || 0.4)
          if (e.dim) alpha *= 0.4
          // 万条图的边是主要亮度来源：几万条半透明线叠在一起会变成一整片白。
          if (state.nodes.length > 3000) alpha *= 0.16
          alpha *= Math.min(1, (rMin - 0.85) / 0.15)
          if (lightEdges) alpha = Math.min(0.85, alpha * 4)
          const col = TYPE_COLOR[e.t] || '#8fb8d8'
          const q = Math.round(Math.min(lightEdges ? 0.9 : 0.72, alpha) * 50) / 50
          edgePath(col + '|' + q, ax, ay, bx, by)
        }
        state.edgeCache = { key: edgeKey, buckets: edgeBuckets }
      }
      ctx.lineWidth = Math.max(0.5, k)
      for (const [bucket, p] of edgeBuckets) {
        const cut = bucket.lastIndexOf('|')
        const col = bucket.slice(0, cut)
        const a = Number(bucket.slice(cut + 1))
        ctx.strokeStyle = rgba(col, a)
        ctx.stroke(p)
      }

      // LOD 聚合：不是 UI 角标，而是一颗「聚光星」——中心亮结 + 色晕 + 细星芒，
      // 条数写进下面的标签。大圆章在 1440 宽下会变成一排孤立的数字泡泡，比星图还抢眼。
      if (agg.size) {
        const light = document.documentElement.dataset.theme === 'light'
        for (const [, a] of agg) {
          const br = Math.max(6.5, Math.min(13, 5.2 + Math.sqrt(a.n) * 0.72))
          a.badgeR = Math.max(18, br * 2.2)
          // 色晕：只给一点点体积感，不画硬边。
          const hg = ctx.createRadialGradient(a.cx, a.cy, 0, a.cx, a.cy, br * 3.1)
          hg.addColorStop(0, rgba(a.color, light ? 0.12 : 0.18))
          hg.addColorStop(0.45, rgba(a.color, light ? 0.05 : 0.07))
          hg.addColorStop(1, rgba(a.color, 0))
          ctx.fillStyle = hg
          ctx.beginPath()
          ctx.arc(a.cx, a.cy, br * 3.1, 0, 6.2832)
          ctx.fill()
          // 亮结：中心近白，向外收成本色。
          const cg = ctx.createRadialGradient(a.cx, a.cy, 0, a.cx, a.cy, br)
          cg.addColorStop(0, light ? rgba(a.color, 0.98) : 'rgba(255,255,255,0.94)')
          cg.addColorStop(0.3, rgba(a.color, 0.9))
          cg.addColorStop(0.7, rgba(a.color, 0.42))
          cg.addColorStop(1, rgba(a.color, 0))
          ctx.fillStyle = cg
          ctx.beginPath()
          ctx.arc(a.cx, a.cy, br, 0, 6.2832)
          ctx.fill()
          // 四向细芒：让聚光星和普通点同族，而不是另一套控件。
          ctx.strokeStyle = rgba(a.color, light ? 0.18 : 0.26)
          ctx.lineWidth = 0.9
          ctx.beginPath()
          ctx.moveTo(a.cx - br * 2.0, a.cy)
          ctx.lineTo(a.cx + br * 2.0, a.cy)
          ctx.moveTo(a.cx, a.cy - br * 2.0)
          ctx.lineTo(a.cx, a.cy + br * 2.0)
          ctx.stroke()
          ctx.save()
          ctx.textAlign = 'center'
          ctx.textBaseline = 'middle'
          ctx.font = '500 10.5px system-ui, "Noto Sans SC", sans-serif'
          ctx.fillStyle = light
            ? 'rgba(58, 70, 86, 0.9)'
            : 'rgba(214, 232, 248, 0.82)'
          const label = String(a.title || '聚合').slice(0, 16) + ' · ' + a.n
          ctx.fillText(label, a.cx, a.cy + br + 13)
          ctx.restore()
        }
      }

      // 证据链：压在普通边上面重画一次，用暖金色，一眼能顺着走
      if (state.pathEdges && state.pathEdges.size) {
        ctx.save()
        ctx.lineCap = 'round'
        ctx.strokeStyle = 'rgba(255, 216, 138, 0.92)'
        ctx.lineWidth = Math.max(1.6, 2.6 * k)
        ctx.shadowColor = 'rgba(255, 200, 62, 0.55)'
        ctx.shadowBlur = 10 * Math.min(1.4, k)
        for (const e of state.edges) {
          const key = e.a < e.b ? e.a + '|' + e.b : e.b + '|' + e.a
          if (!state.pathEdges.has(key)) continue
          const a = e._a
          const b = e._b
          if (!a || !b) continue
          const [ax, ay] = toScreen(a.x, a.y)
          const [bx, by] = toScreen(b.x, b.y)
          const mx = (ax + bx) / 2
          const my = (ay + by) / 2
          const dl = Math.hypot(bx - ax, by - ay) || 1
          const nx = -(by - ay) / dl
          const ny = (bx - ax) / dl
          const bend = Math.min(26, dl * 0.16)
          ctx.beginPath()
          ctx.moveTo(ax, ay)
          ctx.quadraticCurveTo(mx + nx * bend, my + ny * bend, bx, by)
          ctx.stroke()
        }
        ctx.restore()
      }

      // 节点
      const labelQueue = []
      const aggHullKeys = state.aggHullKeys
      for (const n of state.nodes) {
        if (n.hidden) continue
        // LOD 聚合掉的是「某一块项目凹包」，不是整个 cluster。
        // 按 cluster 整团跳过会把同一 cluster 里没被聚合的几十颗点一起吞掉：
        // 画面上只剩一个「插件 1」的计数章，星团中央空空荡荡。
        const hullKey = projectKeyOf(n)
        if (aggHullKeys && aggHullKeys.has(hullKey)) continue
        const [px, py] = toScreen(n.x, n.y)
        if (px < -60 || py < -60 || px > state.w + 60 || py > state.h + 60) continue
        const isSel = sel === n.id
        const isHl = hl === n.id
        const nearHl = hset ? hset.has(n.id) : false
        const dim = hset && !nearHl
        // 区块加载：还没点亮的节点不画；正在点亮的按 reveal 淡入 + 从 0.55 倍大小长到 1 倍
        const rev = n.reveal == null ? 1 : n.reveal
        if (rev <= 0.02) continue
        const grow = 0.55 + 0.45 * rev
        const r = Math.max(NODE_MIN_R, (n.r || nodeRadius(n)) * Math.min(1.6, 0.55 + k * 0.75) * grow)
        const colKey = n.color || LEVEL_COLOR[n.level] || '#9fb6cc'
        // 万条图：一万个光点叠在一起会把整片烧成白色。按密度压低单点亮度，
        // 让「一团」看起来是颗粒，而不是一块发光的墙。
        const dense = state.nodes.length > 3000 ? 0.085 : 1
        // 四档不透明度：命中 1.0 / 一跳 0.45 / 其余 0.14；没有命中集时普通点仍是 0.82。
        // 原来这里是 0.62（压暗）/ 1 / 0.9（一跳）/ 0.82（常态）——「压暗」和「一跳」之间
        // 只差 0.28，四千个点时看不出焦点在哪。三级衰减要一眼能分出来，中间必须留大空档。
        const intensity = (dim ? 0.14 : isSel || isHl ? 1 : nearHl ? 0.45 : 0.86) * rev * (0.72 + 0.28 * Math.min(1, k)) * dense
        // 光晕别随 k 无限放大：拉远时一堆光晕叠起来会把整片烧成白的
        const glow = r * (1.7 + 1.5 * Math.min(1, k)) * (isSel || isHl ? 1.5 : nearHl ? 1.25 : 1) * (state.nodes.length > 3000 ? 0.62 : 1)
        // 光点贴图缓存：同一层级色的发光小球只画一次，之后全是 drawImage
        // （原来每帧给 900+ 个节点各建两个径向渐变，缩放时明显卡）
        const bigGraph = state.nodes.length > 3000
        const prevAlpha = ctx.globalAlpha
        if (bigGraph && n.level !== 'source' && !isSel && !isHl) {
          // 一万条时不要一万个发光贴图：它们叠起来是一堵白墙。
          // 画成小颗粒，颜色还在，密度也还在，但不会把整片烧掉。
          ctx.globalAlpha = dim ? 0.16 : 0.62
          ctx.fillStyle = colKey
          ctx.beginPath()
          ctx.arc(px, py, Math.max(0.9, r * 0.3), 0, Math.PI * 2)
          ctx.fill()
        } else {
          const sprite = nodeSprite(colKey)
          ctx.globalAlpha = intensity
          ctx.drawImage(sprite, px - glow, py - glow, glow * 2, glow * 2)
        }
        ctx.globalAlpha = prevAlpha
        // 来源节点（技能 / MCP / 插件）用空心小菱标记，和记忆光点区分开
        if (n.level === 'source') {
          const s2 = Math.max(3.2, r + 1.6)
          ctx.strokeStyle = rgba(colKey, dim ? 0.3 : 0.95)
          ctx.lineWidth = 1.2
          ctx.beginPath()
          ctx.moveTo(px, py - s2)
          ctx.lineTo(px + s2, py)
          ctx.lineTo(px, py + s2)
          ctx.lineTo(px - s2, py)
          ctx.closePath()
          ctx.stroke()
          ctx.lineWidth = Math.max(0.5, k)
        }
        // 高重要性的环
        if ((n.importance || 0) >= 4 && !dim && k > 0.55) {
          ctx.strokeStyle = rgba('#ffd88a', 0.55)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.arc(px, py, r + 3.2, 0, 6.2832)
          ctx.stroke()
          ctx.lineWidth = Math.max(0.5, k)
        }
        // 证据链上的节点：编号 + 金环，方便和右侧的步骤一一对上
        if (state.pathIds && state.pathIds.has(n.id)) {
          const step = state.pathSeq ? state.pathSeq.indexOf(n.id) + 1 : 0
          ctx.strokeStyle = 'rgba(255, 216, 138, 0.95)'
          ctx.lineWidth = 1.6
          ctx.beginPath()
          ctx.arc(px, py, r + 5.4, 0, 6.2832)
          ctx.stroke()
          if (step) {
            const fs = Math.round(10 + Math.min(4, k))
            ctx.font = `600 ${fs}px "JetBrains Mono", ui-monospace, monospace`
            ctx.textAlign = 'center'
            const tx = px
            const ty = py - r - 9
            const txt = String(step)
            const w2 = ctx.measureText(txt).width + 8
            ctx.fillStyle = 'rgba(255, 216, 138, 0.92)'
            ctx.beginPath()
            ctx.roundRect ? ctx.roundRect(tx - w2 / 2, ty - fs, w2, fs + 5, 3) : ctx.rect(tx - w2 / 2, ty - fs, w2, fs + 5)
            ctx.fill()
            ctx.fillStyle = '#1a1206'
            ctx.fillText(txt, tx, ty - 3)
            ctx.textAlign = 'left'
          }
          ctx.lineWidth = Math.max(0.5, k)
        }
        if (isSel) {
          ctx.strokeStyle = rgba('#ffffff', 0.85)
          ctx.lineWidth = 1.4
          ctx.beginPath()
          ctx.arc(px, py, r + 6.5 + 2 * Math.sin(performance.now() / 320), 0, 6.2832)
          ctx.stroke()
          ctx.lineWidth = Math.max(0.5, k)
        }
        const wantLabel =
          rev > 0.7 &&
          (isSel || isHl || nearHl || (k > 1.05 && (n.importance || 0) >= 3) || (k > 1.6 && (n.degree || 0) >= 8))
        if (wantLabel && state.labels) labelQueue.push({ n, px, py, r, dim, strong: isSel || isHl })
      }

      // 标签（后画，避免被节点盖住）。按「选中 > 悬停 > 重要度 > 度数」排序后限量，
      // 否则放大时几百个标签一起铺满画面，什么都看不清。
      ctx.textAlign = 'left'
      labelQueue.sort(
        (p, q) =>
          (q.strong ? 1 : 0) - (p.strong ? 1 : 0) ||
          (q.n.importance || 0) - (p.n.importance || 0) ||
          (q.n.degree || 0) - (p.n.degree || 0),
      )
      const labelTaken = []
      for (const item of labelQueue.slice(0, 64)) {
        const { n, px, py, r, dim } = item
        const text = String(n.label || n.title || '')
        if (!text) continue
        const fs = Math.min(13, 10.5 + k * 0.6)
        ctx.font = `${item.strong ? 600 : 400} ${fs}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
        const tw = ctx.measureText(text).width
        const maxW = 190
        const shown = tw > maxW ? text.slice(0, Math.max(4, Math.floor((maxW / tw) * text.length))) + '…' : text
        const w2 = ctx.measureText(shown).width
        const box = { x: px + r + 5, y: py - fs * 0.72, w: w2 + 8, h: fs * 1.42 }
        if (labelTaken.some((b) => Math.abs(b.x - box.x) < (b.w + box.w) / 2 + 4 && Math.abs(b.y - box.y) < (b.h + box.h) / 2 + 2)) continue
        labelTaken.push(box)
        ctx.fillStyle = `rgba(4,6,12,${dim ? 0.5 : 0.66})`
        ctx.fillRect(box.x, box.y, box.w, box.h)
        ctx.fillStyle = dim ? 'rgba(150,175,200,0.35)' : item.strong ? '#f2fbff' : 'rgba(200,220,240,0.82)'
        ctx.fillText(shown, px + r + 9, py + fs * 0.36)
      }

      // 簇名最后画：不压在星团里——从画面中心朝星团方向推到簇外，用细引导线牵回去
      const taken = []
      const midX = state.w / 2
      const midY = state.h / 2
      for (const label of clusterLabels) {
        const fs = Math.min(15, 10 + 3 * k)
        ctx.save()
        ctx.font = `500 ${fs}px Inter, "PingFang SC", "Microsoft YaHei", sans-serif`
        if (label.fixed) {
          // 凹包标签钉在 bbox 左上角，不再从中心往外推：项目多了以后推线会打架。
          ctx.textAlign = 'left'
          ctx.textBaseline = 'middle'
          const tw = ctx.measureText(label.text).width
          const lx = Math.min(Math.max(label.x, 12), state.w - tw - 26)
          const ly = Math.min(Math.max(label.y, 58), state.h - 26)
          const light = document.documentElement.dataset.theme === 'light'
          ctx.fillStyle = light ? 'rgba(244,241,234,0.78)' : 'rgba(4,6,12,0.62)'
          ctx.beginPath()
          ctx.roundRect(lx - 8, ly - 10, tw + 18, 20, 6)
          ctx.fill()
          if (ctx.letterSpacing !== undefined) ctx.letterSpacing = '1px'
          ctx.fillStyle = rgba(label.col, 0.9)
          ctx.fillText(label.text, lx + 1, ly + 1)
          ctx.restore()
          continue
        }
        ctx.textAlign = 'center'
        const w = ctx.measureText(label.text).width
        let dx = label.ax - midX
        let dy = label.ay - midY
        const len = Math.hypot(dx, dy) || 1
        dx /= len
        dy /= len
        const push = Math.min(len + label.rad * 0.55 + 26, Math.min(state.w, state.h) * 0.5)
        let lx = label.ax + dx * (label.rad * 0.9 + 30)
        let ly = label.ay + dy * (label.rad * 0.9 + 30)
        lx = Math.min(Math.max(lx, w / 2 + 16), state.w - w / 2 - 16)
        ly = Math.min(Math.max(ly, fs + 52), state.h - 32)
        // 撞了别直接丢：先上下让一让（最多三次），让不开才放弃。
        // 以前一撞就 continue，缩小时总有一两个簇名静默消失，看着像漏渲染。
        const hitAt = (tx, ty) => taken.some((t) => Math.abs(t.x - tx) < (t.w + w) / 2 + 12 && Math.abs(t.y - ty) < 26)
        const minY = fs + 52
        const maxY = state.h - 32
        let placed = false
        for (const dy2 of [0, -(fs + 16), fs + 16, -(fs * 2 + 26), fs * 2 + 26]) {
          const ty = Math.min(Math.max(ly + dy2, minY), maxY)
          if (!hitAt(lx, ty)) {
            ly = ty
            placed = true
            break
          }
        }
        if (!placed) {
          ctx.restore()
          continue
        }
        taken.push({ x: lx, y: ly, w })
        // 引导线：从簇边到标签
        ctx.strokeStyle = rgba(label.col, 0.16)
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(label.ax + dx * label.rad * 0.35, label.ay + dy * label.rad * 0.35)
        ctx.lineTo(lx, ly)
        ctx.stroke()
        ctx.fillStyle = 'rgba(4,6,12,0.55)'
        ctx.beginPath()
        const rx = lx - w / 2 - 9
        const ry = ly - fs * 1.05
        const rw = w + 18
        const rh = fs * 1.5
        const rr = rh / 2
        ctx.moveTo(rx + rr, ry)
        ctx.arcTo(rx + rw, ry, rx + rw, ry + rh, rr)
        ctx.arcTo(rx + rw, ry + rh, rx, ry + rh, rr)
        ctx.arcTo(rx, ry + rh, rx, ry, rr)
        ctx.arcTo(rx, ry, rx + rw, ry, rr)
        ctx.fill()
        if (ctx.letterSpacing !== undefined) ctx.letterSpacing = '1.5px'
        ctx.fillStyle = rgba(label.col, 0.86)
        ctx.fillText(label.text, lx, ly)
        ctx.restore()
      }

      // 时间模式：左侧行名 + 底部时间刻度
      if (state.mode === 'time' && state.timeRange && state.timeRows) {
        const { min, max } = state.timeRange
        const leftX = Math.max(300, toScreen(-0.38 * state.w, 0)[0])
        const rightX = toScreen(0.38 * state.w, 0)[0]
        const avail = Math.max(46, leftX - 14 - 272)
        ctx.save()
        ctx.font = '500 11px Inter, "PingFang SC", "Microsoft YaHei", sans-serif'
        ctx.textAlign = 'right'
        for (const row of state.timeRows) {
          const sy = toScreen(0, row.y)[1]
          if (sy < 40 || sy > state.h - 6) continue
          ctx.fillStyle = rgba(row.color || '#6cc8ff', 0.92)
          let label = String(row.title).toUpperCase()
          while (label.length > 3 && ctx.measureText(label).width > avail) label = label.slice(0, -1)
          if (label !== String(row.title).toUpperCase()) {
            while (label.length > 3 && ctx.measureText(label + '…').width > avail) label = label.slice(0, -1)
            label += '…'
          }
          ctx.fillText(label, leftX - 12, sy + 4)
          ctx.strokeStyle = rgba(row.color || '#6cc8ff', 0.12)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(leftX - 6, sy)
          ctx.lineTo(rightX, sy)
          ctx.stroke()
        }
        // 时间刻度：按跨度自适应（小时/天/月）
        const HOUR = 3600000
        const DAY = 86400000
        const span = Math.max(1, max - min)
        const steps = [HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY, 30 * DAY, 90 * DAY, 365 * DAY]
        const stepMs = steps.find((s) => span / s <= 8) || 365 * DAY
        const shortSpan = span <= 3 * DAY
        const fmt = (d) => {
          const p = (v) => String(v).padStart(2, '0')
          if (stepMs < DAY) return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`
          return `${d.getMonth() + 1}/${d.getDate()}`
        }
        const start = new Date(min)
        if (stepMs >= DAY) {
          start.setHours(0, 0, 0, 0)
          if (stepMs >= 30 * DAY) start.setDate(1)
        } else {
          start.setMinutes(0, 0, 0)
          start.setHours(Math.floor(start.getHours() / (stepMs / HOUR)) * (stepMs / HOUR))
        }
        const t = new Date(start.getTime() + stepMs)
        ctx.textAlign = 'center'
        ctx.font = '500 10.5px Inter, "PingFang SC", "Microsoft YaHei", sans-serif'
        ctx.fillStyle = 'rgba(170,200,230,0.82)'
        while (t.getTime() < max) {
          const worldX = state.w * 0.12 + ((t.getTime() - min) / Math.max(1, max - min)) * state.w * 0.76 - state.w / 2
          const x = toScreen(worldX, 0)[0]
          if (x > leftX && x < rightX + 40) {
            ctx.fillText(fmt(t), x, state.h - 34)
            ctx.strokeStyle = 'rgba(150,180,210,0.12)'
            ctx.beginPath()
            ctx.moveTo(x, 46)
            ctx.lineTo(x, state.h - 44)
            ctx.stroke()
          }
          t.setTime(t.getTime() + stepMs)
        }
        if (shortSpan) {
          ctx.textAlign = 'left'
          ctx.fillStyle = 'rgba(150,180,210,0.55)'
          ctx.fillText(T('最近 ') + Math.round(span / HOUR) + T(' 小时'), leftX, state.h - 16)
        }
        ctx.restore()
      }

      // 脉冲：沿边的激活传播
      const now = performance.now()
      state.pulses = state.pulses.filter((p) => now - p.t0 < p.life)
      for (const p of state.pulses) {
        const prog = (now - p.t0) / p.life
        const ease = 1 - Math.pow(1 - prog, 2.2)
        const a = p._a
        const b = p._b
        if (!a || !b) continue
        const [ax, ay] = toScreen(a.x, a.y)
        const [bx, by] = toScreen(b.x, b.y)
        const x = ax + (bx - ax) * ease
        const y = ay + (by - ay) * ease
        const rad = 6 + 4 * Math.sin(prog * Math.PI)
        const g = ctx.createRadialGradient(x, y, 0, x, y, rad * 2.4)
        g.addColorStop(0, `rgba(150,240,255,${0.85 * (1 - prog * 0.6)})`)
        g.addColorStop(1, 'rgba(150,240,255,0)')
        ctx.fillStyle = g
        ctx.beginPath()
        ctx.arc(x, y, rad * 2.4, 0, 6.2832)
        ctx.fill()
      }

      // 轮廓编辑手柄最后画：必须压在节点、边、标签之上。
      drawRegionEdit()

      // 正在被「点亮」的节点呼吸圈
      for (const id of state.pulseNodes || []) {
        const n = state.byId.get(id)
        if (!n) continue
        const [px, py] = toScreen(n.x, n.y)
        const tt = (now % 1600) / 1600
        ctx.strokeStyle = `rgba(150,240,255,${0.55 * (1 - tt)})`
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.arc(px, py, n.r + 6 + tt * 26, 0, 6.2832)
        ctx.stroke()
      }
      ctx.lineWidth = Math.max(0.5, k)
    }

    function frame(ts) {
      if (state.pump) {
        pumpReveal(ts || performance.now())
        draw()
      }
      if (state.moving) {
        simulate(1, 0.994)
        draw()
        state.moving = false
      }
      if (state.target) {
        const t = state.target
        const s = 0.14
        state.cam.k += (t.k - state.cam.k) * s
        state.cam.x += (t.x - state.cam.x) * s
        state.cam.y += (t.y - state.cam.y) * s
        if (Math.abs(t.k - state.cam.k) < 0.002 && Math.abs(t.x - state.cam.x) < 0.6 && Math.abs(t.y - state.cam.y) < 0.6) {
          state.cam.k = t.k
          state.cam.x = t.x
          state.cam.y = t.y
          state.target = null
        }
        draw()
      }
      if (state.pulses.length || (state.pulseNodes && state.pulseNodes.length)) draw()
      requestAnimationFrame(frame)
    }

    // ---------------- 交互 ----------------
    let rafId = 0
    api.redraw = () => {
      if (rafId) return
      rafId = requestAnimationFrame(() => {
        rafId = 0
        draw()
      })
    }
    // 调试用：同步画一帧并返回耗时
    api.drawNow = () => {
      const t0 = performance.now()
      draw()
      return performance.now() - t0
    }
    /** 性能验收：分开量布局、整帧、节点标签，避免「总耗时过了但不知道哪段慢」。 */
    api.bench = (opts) => {
      const rounds = Math.max(8, Math.min(120, (opts && opts.rounds) || 30))
      if (!state.nodes.length) return null
      const num = (v) => Math.round(v * 100) / 100
      const pct = (arr, p) => {
        const a = arr.slice().sort((x, y) => x - y)
        return a[Math.min(a.length - 1, Math.floor(a.length * p))]
      }
      const median = (arr) => pct(arr, 0.5)
      // 布局：按真实生长动画的衰减节奏逐帧量，不拿第一帧的最坏值冒充平均。
      state.alpha = 1
      const layout = []
      for (let i = 0; i < rounds; i++) {
        const t0 = performance.now()
        simulate(1, 0.985)
        layout.push(performance.now() - t0)
      }
      api.fit(true)
      // 预热，避免第一帧的 JIT/贴图缓存把均值抬高
      for (let i = 0; i < 3; i++) api.drawNow()
      const draw = []
      for (let i = 0; i < rounds; i++) draw.push(api.drawNow())
      // 标签成本 = 同一批节点「开标签」与「关标签」的整帧差；只差节点标签这一层。
      const hadLabels = state.labels
      state.labels = false
      for (let i = 0; i < 3; i++) api.drawNow()
      const noLabel = []
      for (let i = 0; i < rounds; i++) noLabel.push(api.drawNow())
      state.labels = hadLabels
      api.fit(true)
      api.redraw()
      return {
        nodes: state.nodes.length,
        edges: state.edges.length,
        rounds,
        layoutMs: num(median(layout)),
        layoutP95: num(pct(layout, 0.95)),
        drawMs: num(median(draw)),
        drawP95: num(pct(draw, 0.95)),
        nodeLabelMs: num(Math.max(0, median(draw) - median(noLabel))),
        totalP95: num(pct(draw, 0.95)),
      }
    }
    // 调试用：看一眼内部状态（NaN 排查 + 「边到底去哪了」三段闸门）
    api.debugState = () => {
      let passFilter = 0
      let passReveal = 0
      for (const e of state.edges) {
        if (!visibleEdge(e)) continue
        passFilter++
        const ra = e._a && e._a.reveal != null ? e._a.reveal : 1
        const rb = e._b && e._b.reveal != null ? e._b.reveal : 1
        if ((ra < rb ? ra : rb) >= 0.85) passReveal++
      }
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
      for (const n of state.nodes) {
        if (!isFinite(n.x) || !isFinite(n.y)) continue
        if (n.x < minX) minX = n.x; if (n.x > maxX) maxX = n.x
        if (n.y < minY) minY = n.y; if (n.y > maxY) maxY = n.y
      }
      return {
        cam: { ...state.cam },
        bounds: { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY },
        farNodes: state.nodes.filter((n) => Math.abs(n.x) > 3000 || Math.abs(n.y) > 3000).length,
        size: { w: state.w, h: state.h },
        clusters: state.clusters.length,
        sample: state.nodes.slice(0, 3).map((n) => ({ id: n.id, x: n.x, y: n.y, r: n.r, cluster: n.cluster })),
        bad: state.nodes.filter((n) => !isFinite(n.x) || !isFinite(n.y)).length,
        // 「连接消失」排查三件套
        edges: state.edges.length,
        showAllEdges: !!state.showAllEdges,
        edgeFocus: state.hover || state.selected || null,
        edgesPassFilter: passFilter,
        edgesPassReveal: passReveal,
        nodesRevealed: state.nodes.filter((n) => (n.reveal == null ? 1 : n.reveal) >= 0.85).length,
        pump: state.pump ? { done: state.pump.done, ticks: state.pump.ticks } : null,
        alpha: state.alpha,
        mode: state.mode,
        // 边路径缓存是否命中：perf 探针靠这两个数判断「每帧重建 6382 条曲线」有没有发生
        edgeCache: state.edgeCache ? state.edgeCache.buckets.size : 0,
        geoVersion: state.geoVersion || 0,
        filter: state.filter
          ? {
              ws: state.filter.ws ? state.filter.ws.size : null,
              levels: state.filter.levels ? state.filter.levels.size : null,
              types: state.filter.types ? state.filter.types.size : null,
              providers: state.filter.providers ? state.filter.providers.size : null,
              minW: state.filter.minW || 0,
              minImp: state.filter.minImp || 0,
            }
          : null,
      }
    }
    // 切回 2D 时补量一次：canvas 在 3D 模式下是隐藏的，window.resize 不会因切模式而触发
    api.resize = resize

    // 导出前把「还在长」的那一屏直接点亮：否则刚点完重建就导出，会拿到一张只长了一半的图
    api.finishReveal = () => {
      if (state.pump) {
        for (const n of state.nodes) n.reveal = 1
        state.pump = null
        state.alpha = 1
        draw()
        return true
      }
      return false
    }

    api.wake = (ticks) => {
      state.alpha = Math.max(state.alpha, 0.55)
      simulate(ticks || 40, 0.985)
      api.redraw()
    }

    api.visibleNodes = function visibleNodes() {
      const f = state.filter
      if (!f) return state.nodes
      return state.nodes.filter((n) => n.visible !== false)
    }

    api.setFilter = function setFilter(filter) {
      state.filter = filter
      const f = filter
      for (const n of state.nodes) {
        let vis = true
        if (f.ws && !f.ws.has(n.ws)) vis = false
        if (f.levels && !f.levels.has(n.level)) vis = false
        if (f.providers && !f.providers.has(n.provider || 'meow-memory')) vis = false
        // 项目筛选：与画布分区同一口径，只认主项目。复合串不会因为副标签
        // 命中而把区域外的星点一起拉进来。
        if (f.projects && !f.projects.has(projectLabelOf(n))) vis = false
        if (f.minImp && (n.importance || 0) < f.minImp) vis = false
        n.hidden = !vis
        n.visible = vis
      }
      state.hiddenVersion = (state.hiddenVersion || 0) + 1
      api.redraw()
    }

    api.setShowAllEdges = function setShowAllEdges(on) {
      state.showAllEdges = !!on
      state.edgeCache = null
      api.redraw()
    }

    api.highlight = function highlight(id) {
      state.highlight = id
      if (!id) {
        state.highlightSet = null
      } else {
        const set = new Set([id])
        for (const e of state.edges) {
          if (e.a === id) set.add(e.b)
          else if (e.b === id) set.add(e.a)
        }
        state.highlightSet = set
      }
      api.redraw()
    }

    api.select = function select(id) {
      state.selected = id
      api.redraw()
    }

    /** 高亮一条证据链（按顺序的节点 id）；传 null 清掉。 */
    api.setPath = function setPath(ids) {
      if (!ids || ids.length < 2) {
        state.pathSeq = null
        state.pathIds = null
        state.pathEdges = null
        api.redraw()
        return
      }
      state.pathSeq = ids.slice()
      state.pathIds = new Set(ids)
      const edges = new Set()
      for (let i = 0; i + 1 < ids.length; i += 1) {
        const a = ids[i]
        const b = ids[i + 1]
        edges.add(a < b ? a + '|' + b : b + '|' + a)
      }
      state.pathEdges = edges
      api.redraw()
    }

    /** 程序化打开某条记忆（调试与「从搜索直接定位」共用）。 */
    api.open = function open(id) {
      api.select(id)
      emit('select', id)
    }

    /** 某条记忆在屏幕上的坐标（调试、自动化测试用）。 */
    api.screenOf = function screenOf(id) {
      const n = state.byId.get(id)
      if (!n || n.hidden) return null
      const [x, y] = toScreen(n.x, n.y)
      return { x, y, r: (n.r || nodeRadius(n)) * state.cam.k }
    }

    api.focusNode = function focusNode(id, zoom) {
      const n = state.byId.get(id)
      if (!n) return
      const k = zoom || Math.max(1.5, state.cam.k)
      // 让节点落在「可用区域」的正中（左侧筛选栏、右侧详情栏都是空的），
      // 不然打开详情后焦点会被面板压住半边。
      const P = state.pad || { left: 0, right: 0, top: 0, bottom: 0 }
      const availW = Math.max(220, state.w - P.left - P.right)
      const availH = Math.max(220, state.h - P.top - P.bottom)
      const cx = P.left + availW / 2 - state.w / 2
      const cy = P.top + availH / 2 - state.h / 2
      state.target = { k, x: n.x - cx / k, y: n.y - cy / k }
    }

    /**
     * 键盘行走用：只把镜头平移到这颗星，缩放不动。
     * 方向键是「走过去看」，不是每次重新构图——每按一下都变焦会晕。
     */
    api.centerOn = function centerOn(id) {
      const n = state.byId.get(id)
      if (!n) return
      const P = state.pad || { left: 0, right: 0, top: 0, bottom: 0 }
      const availW = Math.max(220, state.w - P.left - P.right)
      const availH = Math.max(220, state.h - P.top - P.bottom)
      const cx = P.left + availW / 2 - state.w / 2
      const cy = P.top + availH / 2 - state.h / 2
      state.target = { k: state.cam.k, x: n.x - cx / state.cam.k, y: n.y - cy / state.cam.k }
    }

    /**
     * 键盘加号/减号用：以当前视口中心为轴缩一档。
     * 上下限和滚轮完全一致（0.18–5.5），否则键盘能把视图推进滚轮到不了的死角。
     */
    api.zoomBy = function zoomBy(factor) {
      const f = Number(factor)
      if (!f || !isFinite(f) || f <= 0) return state.cam.k
      const k = Math.min(5.5, Math.max(0.18, state.cam.k * f))
      if (k === state.cam.k) return k
      state.target = null
      state.cam.k = k
      api.redraw()
      return k
    }

    /** 从一组种子沿边打出脉冲。 */
    api.pulseFrom = function pulseFrom(ids, spread) {
      const now = performance.now()
      const set = new Set(ids || [])
      const out = []
      let budget = 220
      for (const e of state.edges) {
        if (budget <= 0) break
        if (!set.has(e.a) && !set.has(e.b)) continue
        if (e.w < (spread ? 0.25 : 0.4)) continue
        out.push({ ...e, t0: now + Math.random() * 260, life: 900 + Math.random() * 700 })
        budget--
      }
      state.pulses.push(...out)
      state.pulseNodes = ids || []
      setTimeout(() => {
        state.pulseNodes = []
        api.redraw()
      }, 2400)
      api.redraw()
    }

    // 供交互层与自动化验证调用：屏幕坐标 → 命中的节点（走空间网格）
    api.pick = pick

    api.debug = function debug() {      return {
        mode: state.mode,
        timeRange: state.timeRange,
        rows: (state.timeRows || []).length,
        w: state.w, h: state.h, k: state.k,
        // 相机快照：分页合并之后不该动它（动了就是「加载下一页把我视角甩走了」）
        cam: { k: state.cam.k, x: state.cam.x, y: state.cam.y },
        // 视口裁剪的现场数据：edges=总边数，considered=这一帧真正拿去建路径的边数
        cull: state.cull || null,
        grid: state.grids
          ? { sig: state.gridSig, nodeCells: state.grids.nodeGrid.size, edgeCells: state.grids.edgeGrid.size, ver: state.geoVersion || 0 }
          : null,
        drawMs: state.lastDrawMs == null ? null : state.lastDrawMs,
      }
    }

    api.setMode = function setMode(mode) {
      if (mode === state.mode) return
      state.mode = mode
      if (mode === 'time') {
        layoutTime()
        for (const n of state.nodes) {
          n.x = n.tx
          n.y = n.ty
          n.vx = 0
          n.vy = 0
        }
        api.fit()
        api.redraw()
      } else {
        state.alpha = 0.9
        simulate(120, 0.985)
        api.fit()
        api.redraw()
      }
    }

    // 指针
    function pos(ev) {
      const rect = canvas.getBoundingClientRect()
      return [ev.clientX - rect.left, ev.clientY - rect.top]
    }
    function pick(sx, sy) {
      const [wx, wy] = toWorld(sx, sy)
      const tol = Math.max(10, 14 / state.cam.k)
      // 网格查询：5 万条时命中通常只有个位数候选，不再线性扫全表
      ensureGrids()
      const grid = state.grids.nodeGrid
      const c0 = Math.floor((wx - tol) / NODE_CELL)
      const c1 = Math.floor((wx + tol) / NODE_CELL)
      const r0 = Math.floor((wy - tol) / NODE_CELL)
      const r1 = Math.floor((wy + tol) / NODE_CELL)
      let best = null
      let bestD = Infinity
      for (let cy = r0; cy <= r1; cy++) {
        for (let cx = c0; cx <= c1; cx++) {
          const arr = grid.get(cx + ',' + cy)
          if (!arr) continue
          for (let j = 0; j < arr.length; j++) {
            const n = state.nodes[arr[j]]
            if (n.hidden) continue
            const d = Math.hypot(n.x - wx, n.y - wy)
            if (d < tol && d < bestD) {
              bestD = d
              best = n
            }
          }
        }
      }
      return best
    }

    /** 自动凹包 → 归一化手柄：抽稀到最多 16 个点，够编辑又不至于满屏圆点。 */
    function normalizedFromHull(hull) {
      const b = hull.autoBbox || hull.bbox
      const w = Math.max(1e-6, b.x1 - b.x0)
      const h = Math.max(1e-6, b.y1 - b.y0)
      const src = (hull.autoPath || hull.path || []).slice(0, -1)
      const step = Math.max(1, Math.ceil(src.length / 16))
      const out = []
      for (let i = 0; i < src.length; i += step) {
        out.push({
          x: Math.min(1, Math.max(0, (src[i][0] - b.x0) / w)),
          y: Math.min(1, Math.max(0, (src[i][1] - b.y0) / h)),
        })
      }
      return out
    }

    function editWorldPoint(p, b) {
      return [b.x0 + p.x * (b.x1 - b.x0), b.y0 + p.y * (b.y1 - b.y0)]
    }

    function regionVertexAt(sx, sy) {
      const e = state.regionEdit
      if (!e) return -1
      for (let i = 0; i < e.points.length; i++) {
        const [wx, wy] = editWorldPoint(e.points[i], e.bbox)
        const [px, py] = toScreen(wx, wy)
        if (Math.hypot(px - sx, py - sy) <= 12) return i
      }
      return -1
    }

    /** 双击边：找回最近的一条边，并把点击位置插成新顶点。 */
    function regionEdgeAt(sx, sy) {
      const e = state.regionEdit
      if (!e) return -1
      let best = -1
      let bestD = 14
      for (let i = 0; i < e.points.length; i++) {
        const a = e.points[i]
        const b = e.points[(i + 1) % e.points.length]
        const [ax, ay] = toScreen(...editWorldPoint(a, e.bbox))
        const [bx, by] = toScreen(...editWorldPoint(b, e.bbox))
        const dx = bx - ax
        const dy = by - ay
        const len = dx * dx + dy * dy || 1
        const t = Math.min(1, Math.max(0, ((sx - ax) * dx + (sy - ay) * dy) / len))
        const d = Math.hypot(sx - (ax + dx * t), sy - (ay + dy * t))
        if (d < bestD) {
          bestD = d
          best = i
        }
      }
      return best
    }

    function editPointFromScreen(sx, sy) {
      const e = state.regionEdit
      const [wx, wy] = toWorld(sx, sy)
      return {
        x: Math.min(1, Math.max(0, (wx - e.bbox.x0) / Math.max(1e-6, e.bbox.x1 - e.bbox.x0))),
        y: Math.min(1, Math.max(0, (wy - e.bbox.y0) / Math.max(1e-6, e.bbox.y1 - e.bbox.y0))),
      }
    }

    /** 编辑手柄画在最上层：虚线轮廓 + 实心顶点，避免被节点/边盖住。 */
    function drawRegionEdit() {
      const e = state.regionEdit
      if (!e) return
      const screen = e.points.map((p) => toScreen(...editWorldPoint(p, e.bbox)))
      ctx.save()
      ctx.beginPath()
      ctx.moveTo(screen[0][0], screen[0][1])
      for (let i = 1; i < screen.length; i++) ctx.lineTo(screen[i][0], screen[i][1])
      ctx.closePath()
      ctx.fillStyle = 'rgba(118, 232, 255, 0.07)'
      ctx.fill()
      ctx.setLineDash([6, 5])
      ctx.strokeStyle = 'rgba(118, 232, 255, 0.95)'
      ctx.lineWidth = 1.6
      ctx.stroke()
      ctx.setLineDash([])
      for (const [x, y] of screen) {
        ctx.beginPath()
        ctx.arc(x, y, 6, 0, 6.2832)
        ctx.fillStyle = '#07131f'
        ctx.fill()
        ctx.lineWidth = 2
        ctx.strokeStyle = 'rgba(150, 240, 255, 1)'
        ctx.stroke()
      }
      ctx.restore()
    }

    /** 凹包 hover：屏幕坐标直接对多边形做射线判定，命中就描边加亮。 */
    function pickHull(sx, sy) {
      const hulls = state.hulls || []
      const k = state.cam.k
      for (let i = hulls.length - 1; i >= 0; i--) {
        const path = hulls[i].path
        if (!path || path.length < 3) continue
        let inside = false
        for (let a = 0, b = path.length - 1; a < path.length; b = a++) {
          const ax = (path[a][0] - state.cam.x) * k + state.w / 2
          const ay = (path[a][1] - state.cam.y) * k + state.h / 2
          const bx = (path[b][0] - state.cam.x) * k + state.w / 2
          const by = (path[b][1] - state.cam.y) * k + state.h / 2
          if (ay > sy !== by > sy && sx < ((bx - ax) * (sy - ay)) / (by - ay || 1e-12) + ax) inside = !inside
        }
        if (inside) return hulls[i]
      }
      return null
    }

    // 双击空白 = 回全视图（双击节点＝聚焦它，别抢）；编辑态双击边＝加顶点。
    canvas.addEventListener('dblclick', (ev) => {
      const [sx, sy] = pos(ev)
      if (state.regionEdit) {
        const edge = regionEdgeAt(sx, sy)
        if (edge >= 0 && state.regionEdit.points.length < 64) {
          state.regionEdit.points.splice(edge + 1, 0, editPointFromScreen(sx, sy))
          api.redraw()
          emit('regionedit', api.regionEditInfo())
        }
        return
      }
      if (pick(sx, sy)) return
      api.fit()
    })

    canvas.addEventListener('pointerdown', (ev) => {
      // 中键/右键只负责拖视角，永远不选中节点；左键才点选与拖节点。
      const [sx, sy] = pos(ev)
      const panOnly = ev.button !== 0
      if (panOnly) ev.preventDefault()
      canvas.setPointerCapture(ev.pointerId)
      if (state.regionEdit && ev.button === 0) {
        const vi = regionVertexAt(sx, sy)
        if (vi >= 0) {
          state.regionDrag = { index: vi, moved: false }
          return
        }
        // 编辑态里空白只负责平移；不选节点、不触发项目筛选。
        state.drag = { type: 'pan', sx, sy, camX: state.cam.x, camY: state.cam.y, button: ev.button }
        canvas.classList.add('dragging')
        return
      }
      const n = panOnly ? null : pick(sx, sy)
      if (n) {
        state.drag = { type: 'node', node: n, sx, sy, button: ev.button, moved: false }
        n.pinned = true
      } else {
        state.drag = { type: 'pan', sx, sy, camX: state.cam.x, camY: state.cam.y, button: ev.button }
        canvas.classList.add('dragging')
      }
    })

    canvas.addEventListener('auxclick', (ev) => { if (ev.button === 1) ev.preventDefault() })
    canvas.addEventListener('contextmenu', (ev) => {
      ev.preventDefault()
      if (!state.regionEdit) return
      const [sx, sy] = pos(ev)
      const vi = regionVertexAt(sx, sy)
      // 多边形至少 3 个顶点，删到 2 个就画不成面了。
      if (vi < 0 || state.regionEdit.points.length <= 3) return
      state.regionEdit.points.splice(vi, 1)
      api.redraw()
      emit('regionedit', api.regionEditInfo())
    })

    canvas.addEventListener('pointermove', (ev) => {
      const [sx, sy] = pos(ev)
      state.pointer.x = sx
      state.pointer.y = sy
      if (state.regionDrag && state.regionEdit) {
        const p = editPointFromScreen(sx, sy)
        state.regionEdit.points[state.regionDrag.index] = p
        state.regionDrag.moved = true
        api.redraw()
        emit('regionedit', api.regionEditInfo())
        return
      }
      if (state.drag) {
        if (state.drag.type === 'pan') {
          state.cam.x = state.drag.camX - (sx - state.drag.sx) / state.cam.k
          state.cam.y = state.drag.camY - (sy - state.drag.sy) / state.cam.k
          state.target = null
          if (!state.drag.moved && Math.hypot(sx - state.drag.sx, sy - state.drag.sy) > 4) {
            state.drag.moved = true
            state.autoFit = false
          }
        } else {
          const [wx, wy] = toWorld(sx, sy)
          const n = state.drag.node
          n.x = wx
          n.y = wy
          n.vx = 0
          n.vy = 0
          // 位置变了：边路径与空间网格都要重算，否则被拖的节点会「甩开」自己的线
          state.geoVersion = (state.geoVersion || 0) + 1
          if (!state.drag.moved && Math.hypot(sx - state.drag.sx, sy - state.drag.sy) > 4) state.drag.moved = true
          state.moving = true
        }
        api.redraw()
        return
      }
      const n = pick(sx, sy)
      const hull = n ? null : pickHull(sx, sy)
      canvas.classList.toggle('pointing', !!(n || hull))
      if ((n && n.id) !== state.hover) {
        state.hover = n ? n.id : null
        api.highlight(state.hover)
        emit('hover', n ? { id: n.id, x: sx, y: sy } : null)
      }
      const hullKey = hull ? hull.key : null
      if (hullKey !== state.hoverHull) {
        state.hoverHull = hullKey
        api.redraw()
        emit('hullhover', hull ? { key: hull.key, workspace: hull.workspace, project: hull.project, count: hull.count, manual: !!hull.manual, x: sx, y: sy } : null)
      }
    })

    function endDrag(ev) {
      if (state.drag) {
        if (state.drag.type === 'node') {
          state.drag.node.pinned = false
          state.moving = true
        }
        if (state.drag.type === 'pan') canvas.classList.remove('dragging')
        state.drag = null
      }
    }
    canvas.addEventListener('pointerup', (ev) => {
      const drag = state.drag
      const [sx, sy] = pos(ev)
      const moved = drag && (drag.moved || Math.hypot(sx - drag.sx, sy - drag.sy) > 4)
      const editing = !!state.regionEdit
      endDrag(ev)
      if (state.regionDrag) {
        state.regionDrag = null
        if (editing) emit('regionedit', api.regionEditInfo())
        return
      }
      // 编辑轮廓时，点画布只平移/拖手柄，不选节点、不筛项目。
      if (editing) return
      // 只有「左键 + 没拖动」才算一次点选
      if (!drag || drag.button !== 0 || moved) return
      // 拉远到「光斑」这一档时，人在光斑上点的意思几乎总是「进去看看」，
      // 而不是「选中光斑底下恰好压着的那一个点」——所以先判 LOD，再判单点。
      const wsAt = api.lodAt(sx, sy)
      if (wsAt) {
        api.focusCluster(wsAt)
        emit('lod', wsAt)
        return
      }
      const n = pick(sx, sy)
      if (n && ev.shiftKey && state.selected && state.selected !== n.id) {
        // Shift + 点：不是换选中，而是问「选中的那条和这条，中间怎么连上的」
        emit('path', { from: state.selected, to: n.id })
        return
      }
      if (n) {
        api.select(n.id)
        emit('select', n.id)
      } else {
        // 点空处：如果落在 LOD 聚合光斑上，等于「下钻进这个项目」
        const ws = api.lodAt(sx, sy)
        if (ws) {
          api.focusCluster(ws)
          emit('lod', ws)
          return
        }
        const hull = pickHull(sx, sy)
        if (hull) {
          api.select(null)
          emit('select', null)
          emit('hullselect', { project: hull.project, key: hull.key, count: hull.count })
          return
        }
        api.select(null)
        emit('select', null)
      }
    })
    canvas.addEventListener('pointerleave', () => {
      if (state.drag) return
      const hadHull = !!state.hoverHull
      state.hoverHull = null
      // hover 不清掉，焦点边会永远停在最后经过的那颗星上。
      state.hover = null
      api.highlight(null)
      if (hadHull) api.redraw()
    })

    canvas.addEventListener(
      'wheel',
      (ev) => {
        ev.preventDefault()
        const [sx, sy] = pos(ev)
        const [wx, wy] = toWorld(sx, sy)
        const factor = Math.exp(-ev.deltaY * 0.0016)
        const k = Math.min(5.5, Math.max(0.18, state.cam.k * factor))
        state.cam.k = k
        // 保持鼠标下的世界点不动
        state.cam.x = wx - (sx - state.w / 2) / k
        state.cam.y = wy - (sy - state.h / 2) / k
        state.target = null
        state.autoFit = false
        api.redraw()
      },
      { passive: false },
    )

    window.addEventListener('resize', resize)
    resize()
    requestAnimationFrame(frame)
    window.__nebulaStage = api
    return api
  }

  N.LEVEL_COLOR = LEVEL_COLOR
  N.TYPE_COLOR = TYPE_COLOR
  N.rgba = rgba
})()

/* 顶部导航的悬停提示 */
