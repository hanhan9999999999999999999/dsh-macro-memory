/**
 * 星图项目凹包（Task 12）。
 *
 * 目标：把同一 project + workspace 的节点包成一块柔和的多边形，而不是给每个
 * 项目画一个圆。圆会盖住别的项目，凹包会顺着节点形状收进去。
 *
 * 做法是网格占据 + 边界追踪，不是凸包：
 * 1. 节点中心/半径映射到 cell=16 的格子，节点覆盖的格子标 occupied；
 * 2. 按 pad/cell 向外膨胀，避免包住节点中心却不留呼吸位；
 * 3. 沿 occupied 与空格的边界走一圈，得到闭合环；
 * 4. 丢掉被更大环包住的洞，保留主环；
 * 5. RDP 抽稀 + Chaikin 磨圆，最后按弧长均匀采到最多 64 点。
 *
 * 纯函数、无 DOM、无依赖。缓存键含可见节点 id 与布局版本，镜头移动不重算。
 * 用法：index.html 在 render.js 之前加载，暴露 window.NebulaHull。
 */
;(function (win) {
  'use strict'

  const DEFAULT_CELL = 16
  const DEFAULT_PAD = 14
  const DEFAULT_SIMPLIFY = 4
  const DEFAULT_SMOOTH = 2
  const MAX_POINTS = 64
  const CACHE_LIMIT = 240

  const cache = new Map()
  let buildCount = 0
  let lastStats = { cached: false, builds: 0, groups: 0, ms: 0 }

  const num = (v, fallback) => {
    const n = Number(v)
    return Number.isFinite(n) ? n : fallback
  }

  const cleanNodes = (nodes) => {
    const out = []
    if (!Array.isArray(nodes)) return out
    for (const n of nodes) {
      if (!n) continue
      // 来源节点是「技能 / MCP / 插件」的锚点，不是记忆项目；空项目也不该
      // 被兜底成「未分组」再画一块区。两者都只留星点，不参与项目分区。
      if (n.kind === 'source' || n.level === 'source') continue
      const primary = n.projectPrimary == null
        ? (n.project == null ? '' : String(n.project))
        : String(n.projectPrimary)
      if (!primary) continue
      const x = Number(n.x)
      const y = Number(n.y)
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue
      out.push({
        id: String(n.id == null ? '' : n.id),
        x,
        y,
        r: Math.max(2, num(n.r, 8)),
        project: n.project == null ? '' : String(n.project),
        projectPrimary: primary,
        workspace: n.workspace == null ? (n.ws == null ? '' : String(n.ws)) : String(n.workspace),
      })
    }
    return out
  }

  const groupKeyOf = (n) => String(n.workspace || '') + '\u0000' + String(n.projectPrimary || n.project || '')

  function hashText(h, text) {
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i)
      h = Math.imul(h, 16777619) >>> 0
    }
    return h
  }

  /** 组内节点指纹：有 layoutVersion 就只认 id，没有则把坐标也算进去，免得换布局读旧包。 */
  function fingerprint(nodes, opts) {
    const version = opts.version
    let h = 2166136261
    for (const n of nodes) {
      h = hashText(h, n.id || '')
      h = hashText(h, '|')
      if (version == null || version === 0 || version === '0') {
        h = hashText(h, n.x.toFixed(1) + ',' + n.y.toFixed(1) + ',' + n.r.toFixed(1))
      }
    }
    h = hashText(h, '|' + (version == null ? '' : String(version)))
    return h >>> 0
  }

  function buildGroup(nodes, opts, project, key) {
    const cell = Math.max(4, num(opts.cell, DEFAULT_CELL))
    const pad = Math.max(0, num(opts.pad, DEFAULT_PAD))
    const simplify = Math.max(0, num(opts.simplify, DEFAULT_SIMPLIFY))
    const smooth = Math.max(0, Math.min(4, Math.round(num(opts.smooth, DEFAULT_SMOOTH))))

    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const n of nodes) {
      const rr = n.r + pad
      if (n.x - rr < minX) minX = n.x - rr
      if (n.y - rr < minY) minY = n.y - rr
      if (n.x + rr > maxX) maxX = n.x + rr
      if (n.y + rr > maxY) maxY = n.y + rr
    }

    // 留两格边距：边界追踪时最外圈永远有空格可依，不用处理网格外。
    const margin = cell * 2
    const ox = minX - margin
    const oy = minY - margin
    const gw = Math.max(3, Math.ceil((maxX - minX + margin * 2) / cell) + 1)
    const gh = Math.max(3, Math.ceil((maxY - minY + margin * 2) / cell) + 1)
    const occ = new Uint8Array(gw * gh)
    const at = (gx, gy) => (gx < 0 || gy < 0 || gx >= gw || gy >= gh ? 0 : occ[gy * gw + gx])

    for (const n of nodes) {
      const x0 = Math.floor((n.x - n.r - ox) / cell)
      const x1 = Math.floor((n.x + n.r - ox) / cell)
      const y0 = Math.floor((n.y - n.r - oy) / cell)
      const y1 = Math.floor((n.y + n.r - oy) / cell)
      for (let gy = Math.max(0, y0); gy <= Math.min(gh - 1, y1); gy++) {
        const row = gy * gw
        for (let gx = Math.max(0, x0); gx <= Math.min(gw - 1, x1); gx++) occ[row + gx] = 1
      }
    }

    // 膨胀 pad/cell 圈
    const dilate = Math.max(0, Math.round(pad / cell))
    if (dilate > 0) {
      const copy = occ.slice()
      for (let gy = 0; gy < gh; gy++) {
        for (let gx = 0; gx < gw; gx++) {
          if (copy[gy * gw + gx]) continue
          let hit = 0
          for (let dy = -dilate; dy <= dilate && !hit; dy++) {
            const yy = gy + dy
            if (yy < 0 || yy >= gh) continue
            for (let dx = -dilate; dx <= dilate; dx++) {
              const xx = gx + dx
              if (xx < 0 || xx >= gw) continue
              if (copy[yy * gw + xx]) {
                hit = 1
                break
              }
            }
          }
          if (hit) occ[gy * gw + gx] = 1
        }
      }
    }

    // 同一个项目可能因为节点离得远而占成几块。项目凹包要求一块，就用最细的走廊
    // 把最近的两块连起来；只连空隙，不把整组包成一个大凸包。
    connectComponents(occ, gw, gh, Math.max(1, Math.round(pad / cell)))

    // 边界边：每个 occupied 格对着空格的四条边，方向统一（沿边前进时 occupied 在右侧）。
    const edges = []
    const starts = new Map()
    const vkey = (x, y) => x + ',' + y
    const addEdge = (x1, y1, x2, y2) => {
      const index = edges.length
      edges.push({ x1, y1, x2, y2, used: false })
      const key = vkey(x1, y1)
      const list = starts.get(key)
      if (list) list.push(index)
      else starts.set(key, [index])
    }
    for (let gy = 0; gy < gh; gy++) {
      for (let gx = 0; gx < gw; gx++) {
        if (!occ[gy * gw + gx]) continue
        if (!at(gx, gy - 1)) addEdge(gx, gy, gx + 1, gy)
        if (!at(gx + 1, gy)) addEdge(gx + 1, gy, gx + 1, gy + 1)
        if (!at(gx, gy + 1)) addEdge(gx + 1, gy + 1, gx, gy + 1)
        if (!at(gx - 1, gy)) addEdge(gx, gy + 1, gx, gy)
      }
    }

    const loops = []
    for (let i = 0; i < edges.length; i++) {
      if (edges[i].used) continue
      const startX = edges[i].x1
      const startY = edges[i].y1
      const points = []
      let cur = i
      let guard = 0
      let closedLoop = false
      while (cur != null && guard++ <= edges.length) {
        const e = edges[cur]
        if (e.used) break
        e.used = true
        points.push([e.x1, e.y1])
        if (e.x2 === startX && e.y2 === startY) {
          closedLoop = true
          break
        }
        const next = starts.get(vkey(e.x2, e.y2))
        let pick = null
        if (next) {
          for (const idx of next) {
            if (!edges[idx].used) {
              pick = idx
              break
            }
          }
        }
        cur = pick
      }
      if (!closedLoop || points.length < 4) continue
      const ring = []
      for (const p of points) {
        const last = ring[ring.length - 1]
        if (!last || last[0] !== p[0] || last[1] !== p[1]) ring.push(p)
      }
      ring.push([ring[0][0], ring[0][1]])
      loops.push(ring)
    }

    // 网格坐标 → 世界坐标
    const toWorld = (ring) => ring.map((p) => [ox + p[0] * cell, oy + p[1] * cell])
    let world = loops.map(toWorld).map((ring) => {
      // 统一成正向，画布 nonzero 填充方向一致
      if (signedArea(ring) < 0) ring.reverse()
      return ring
    })

    // 洞：被更大的环整个包住的环丢掉，否则半透明填充会把洞也涂上色。
    world.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))
    const kept = []
    for (const ring of world) {
      const area = Math.abs(signedArea(ring))
      if (area < Math.max(4, cell * cell * 0.2)) continue
      let hole = false
      for (const outer of kept) {
        if (pointInRing(ring[0][0], ring[0][1], outer)) {
          hole = true
          break
        }
      }
      if (!hole) kept.push(ring)
    }

    // 退化兜底：单点或全重合时网格追踪可能拿不到环，用节点包围盒给一个方框。
    if (kept.length === 0) {
      const box = [
        [minX, minY],
        [maxX, minY],
        [maxX, maxY],
        [minX, maxY],
        [minX, minY],
      ]
      kept.push(box)
    }

    const paths = []
    for (const ring of kept) {
      let line = ring
      if (simplify > 0) line = simplifyRing(line, simplify)
      if (smooth > 0) line = smoothRing(line, smooth)
      line = resampleRing(line, MAX_POINTS)
      if (line.length < 4) continue
      let x0 = Infinity
      let y0 = Infinity
      let x1 = -Infinity
      let y1 = -Infinity
      for (const p of line) {
        if (p[0] < x0) x0 = p[0]
        if (p[1] < y0) y0 = p[1]
        if (p[0] > x1) x1 = p[0]
        if (p[1] > y1) y1 = p[1]
      }
      paths.push({
        project,
        workspace: String(nodes[0].workspace || ''),
        key,
        path: line,
        bbox: { x0, y0, x1, y1 },
        count: nodes.length,
        area: Math.abs(signedArea(line)),
      })
    }

    return paths
  }

  function connectComponents(occ, gw, gh, radius) {
    const labels = new Int32Array(gw * gh).fill(-1)
    const stack = new Int32Array(gw * gh)
    const comps = []
    for (let start = 0; start < occ.length; start++) {
      if (!occ[start] || labels[start] >= 0) continue
      const id = comps.length
      let top = 0
      let count = 0
      let sx = 0
      let sy = 0
      stack[top++] = start
      labels[start] = id
      while (top > 0) {
        const cur = stack[--top]
        const cx = cur % gw
        const cy = (cur - cx) / gw
        count++
        sx += cx
        sy += cy
        if (cx > 0 && occ[cur - 1] && labels[cur - 1] < 0) {
          labels[cur - 1] = id
          stack[top++] = cur - 1
        }
        if (cx + 1 < gw && occ[cur + 1] && labels[cur + 1] < 0) {
          labels[cur + 1] = id
          stack[top++] = cur + 1
        }
        if (cy > 0 && occ[cur - gw] && labels[cur - gw] < 0) {
          labels[cur - gw] = id
          stack[top++] = cur - gw
        }
        if (cy + 1 < gh && occ[cur + gw] && labels[cur + gw] < 0) {
          labels[cur + gw] = id
          stack[top++] = cur + gw
        }
      }
      comps.push({ count, cx: sx / count, cy: sy / count })
    }
    if (comps.length <= 1) return

    const paint = (ax, ay, bx, by) => {
      const steps = Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1)
      for (let i = 0; i <= steps; i++) {
        const t = i / steps
        const cx = Math.round(ax + (bx - ax) * t)
        const cy = Math.round(ay + (by - ay) * t)
        for (let dy = -radius; dy <= radius; dy++) {
          const yy = cy + dy
          if (yy < 0 || yy >= gh) continue
          for (let dx = -radius; dx <= radius; dx++) {
            if (dx * dx + dy * dy > radius * radius + radius) continue
            const xx = cx + dx
            if (xx >= 0 && xx < gw) occ[yy * gw + xx] = 1
          }
        }
      }
    }

    let live = comps.slice()
    while (live.length > 1) {
      let bestA = 0
      let bestB = 1
      let best = Infinity
      if (live.length > 256) {
        bestB = -1
        for (let i = 1; i < live.length; i++) {
          const d = (live[i].cx - live[0].cx) ** 2 + (live[i].cy - live[0].cy) ** 2
          if (d < best) {
            best = d
            bestB = i
          }
        }
      } else {
        for (let i = 0; i < live.length; i++) {
          for (let j = i + 1; j < live.length; j++) {
            const d = (live[i].cx - live[j].cx) ** 2 + (live[i].cy - live[j].cy) ** 2
            if (d < best) {
              best = d
              bestA = i
              bestB = j
            }
          }
        }
      }
      const a = live[bestA]
      const b = live[bestB]
      paint(a.cx, a.cy, b.cx, b.cy)
      const total = a.count + b.count
      a.cx = (a.cx * a.count + b.cx * b.count) / total
      a.cy = (a.cy * a.count + b.cy * b.count) / total
      a.count = total
      live.splice(bestB, 1)
    }
  }

  function signedArea(ring) {
    let sum = 0
    for (let i = 0; i < ring.length - 1; i++) {
      const a = ring[i]
      const b = ring[i + 1]
      sum += a[0] * b[1] - b[0] * a[1]
    }
    return sum / 2
  }

  function pointInRing(x, y, ring) {
    let inside = false
    for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
      const xi = ring[i][0]
      const yi = ring[i][1]
      const xj = ring[j][0]
      const yj = ring[j][1]
      const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-12) + xi
      if (hit) inside = !inside
    }
    return inside
  }

  function distToSegment(p, a, b) {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1])
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)
    t = Math.max(0, Math.min(1, t))
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy))
  }

  function rdp(points, epsilon) {
    if (points.length <= 2) return points
    let maxDist = -1
    let index = 0
    const a = points[0]
    const b = points[points.length - 1]
    for (let i = 1; i < points.length - 1; i++) {
      const d = distToSegment(points[i], a, b)
      if (d > maxDist) {
        maxDist = d
        index = i
      }
    }
    if (maxDist <= epsilon) return [a, b]
    const left = rdp(points.slice(0, index + 1), epsilon)
    const right = rdp(points.slice(index), epsilon)
    return left.slice(0, -1).concat(right)
  }

  /** 闭合环抽稀：先按弧长细筛，再从最远点劈成两段跑 RDP，避免闭合处被抹平。 */
  function simplifyRing(ring, epsilon) {
    let pts = ring.slice(0, -1)
    const minDist = Math.max(1, epsilon * 0.5)
    const thinned = []
    let last = null
    for (const p of pts) {
      if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= minDist) {
        thinned.push(p)
        last = p
      }
    }
    if (thinned.length >= 3) pts = thinned
    if (pts.length <= 4) return pts.concat([pts[0]])

    let far = 0
    let farDist = -1
    for (let i = 1; i < pts.length; i++) {
      const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2
      if (d > farDist) {
        farDist = d
        far = i
      }
    }
    const head = rdp(pts.slice(0, far + 1), epsilon)
    const tail = rdp(pts.slice(far).concat([pts[0]]), epsilon)
    const out = head.slice(0, -1).concat(tail)
    return out.length >= 4 ? out : pts.concat([pts[0]])
  }

  function smoothRing(ring, iterations) {
    let pts = ring.slice(0, -1)
    for (let it = 0; it < iterations; it++) {
      const next = []
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i]
        const b = pts[(i + 1) % pts.length]
        next.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25])
        next.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75])
      }
      pts = next
    }
    pts.push([pts[0][0], pts[0][1]])
    return pts
  }

  function resampleRing(ring, maxPoints) {
    let pts = ring.slice(0, -1)
    if (pts.length <= maxPoints) return pts.concat([pts[0]])
    const lengths = []
    let total = 0
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const b = pts[(i + 1) % pts.length]
      const d = Math.hypot(b[0] - a[0], b[1] - a[1])
      lengths.push(d)
      total += d
    }
    if (total <= 0) return pts.slice(0, 1).concat([pts[0]])
    const step = total / (maxPoints - 1)
    const out = [pts[0]]
    let seg = 0
    let segStart = 0
    for (let i = 1; i < maxPoints - 1; i++) {
      const target = i * step
      while (seg < lengths.length - 1 && segStart + lengths[seg] < target) {
        segStart += lengths[seg]
        seg++
      }
      const t = lengths[seg] > 0 ? (target - segStart) / lengths[seg] : 0
      const a = pts[seg]
      const b = pts[(seg + 1) % pts.length]
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])
    }
    out.push([pts[0][0], pts[0][1]])
    return out
  }

  function buildHulls(nodes, opts = {}) {
    const started = typeof performance !== 'undefined' && performance.now ? performance.now() : 0
    const clean = cleanNodes(nodes)
    if (clean.length === 0) {
      lastStats = { cached: true, builds: 0, groups: 0, ms: 0 }
      return []
    }

    const groups = new Map()
    for (const n of clean) {
      const key = groupKeyOf(n)
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { list: [], keys: new Set() }))
      group.list.push(n)
      group.keys.add(String(n.workspace || '') + '\u0000' + String(n.project || ''))
    }

    const out = []
    let built = 0
    for (const [key, group] of groups) {
      const list = group.list
      const project = list[0].projectPrimary || list[0].project || '未分组'
      const legacyKeys = [...group.keys].filter((k) => k !== key)
      const cacheKey =
        key +
        '|' +
        fingerprint(list, opts) +
        '|' +
        num(opts.cell, DEFAULT_CELL) +
        '|' +
        num(opts.pad, DEFAULT_PAD) +
        '|' +
        num(opts.simplify, DEFAULT_SIMPLIFY) +
        '|' +
        num(opts.smooth, DEFAULT_SMOOTH)
      let hit = cache.get(cacheKey)
      if (!hit) {
        hit = buildGroup(list, opts, project, key)
        cache.set(cacheKey, hit)
        buildCount++
        built++
        if (cache.size > CACHE_LIMIT) cache.clear()
      }
      for (const h of hit) out.push(Object.assign({}, h, { legacyKeys }))
    }

    const ended = typeof performance !== 'undefined' && performance.now ? performance.now() : 0
    lastStats = { cached: built === 0, builds: built, groups: groups.size, ms: ended - started }
    return out
  }

  function clearCache() {
    cache.clear()
  }

  win.NebulaHull = {
    buildHulls,
    clearCache,
    get lastStats() {
      return lastStats
    },
    get buildCount() {
      return buildCount
    },
  }
})(typeof window !== 'undefined' ? window : globalThis)
