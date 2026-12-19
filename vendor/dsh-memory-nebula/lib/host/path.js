// 两点之间「最短证据链」——回答“这两条记忆到底怎么连上的”
// 代价用 -log(w)：权重越高的边越便宜，等于优先走证据最硬的那条路。
// 同时限制跳数，避免 800 节点图上绕一大圈出来一个“六度分隔”式的假解释。
// 每个「节点 × 已走跳数」分别保留最小代价：同一节点最便宜的路线若已用满预算，
// 不能把更贵但更短、还能继续走到终点的路线一起挡掉。

const MAX_HOPS = 6
const MIN_W = 0.05

function adjacency(graph) {
  const adj = new Map()
  for (const e of graph.edges) {
    const s = e.s ?? e._s
    const t = e.t ?? e._t
    if (s == null || t == null) continue
    const w = Math.max(MIN_W, e.w || 0)
    if (!adj.has(s)) adj.set(s, [])
    if (!adj.has(t)) adj.set(t, [])
    adj.get(s).push({ to: t, w, e })
    adj.get(t).push({ to: s, w, e })
  }
  return adj
}

/**
 * @returns {null | {found:boolean, ids:number[], edges:object[], hops:number, score:number}}
 */
export function findPath(graph, fromIdx, toIdx, opts = {}) {
  const maxHops = opts.maxHops || MAX_HOPS
  if (fromIdx === toIdx) return { found: true, ids: [fromIdx], edges: [], hops: 0, score: 1 }
  const adj = adjacency(graph)
  if (!adj.has(fromIdx) || !adj.has(toIdx)) return null

  const n = graph.nodes.length
  // 正权边走成环只会更贵；预算再大也用不到超过 n-1 跳的简单路线。
  const layers = Math.min(Math.max(0, Math.ceil(maxHops)), Math.max(0, n - 1))
  const parents = new Array(layers + 1).fill(null)
  let prev = new Float64Array(n).fill(Infinity)
  prev[fromIdx] = 0
  let bestCost = Infinity
  let bestHops = -1

  // 按已走跳数分层松弛：每层只从上一层出发，保存到达每个节点恰好 h 跳的最便宜路线。
  for (let h = 1; h <= layers; h += 1) {
    const next = new Float64Array(n).fill(Infinity)
    const fromNode = new Int32Array(n).fill(-1)
    const viaEdge = new Array(n).fill(null)
    for (let u = 0; u < n; u += 1) {
      if (!Number.isFinite(prev[u])) continue
      for (const link of adj.get(u) || []) {
        const nd = prev[u] - Math.log(link.w)
        if (nd < next[link.to] - 1e-9) {
          next[link.to] = nd
          fromNode[link.to] = u
          viaEdge[link.to] = link.e
        }
      }
    }
    parents[h] = { fromNode, viaEdge }
    prev = next
    // 总代价优先；相差在数值噪声内时保留先遇到的更少跳数路线。
    if (next[toIdx] < bestCost - 1e-9) {
      bestCost = next[toIdx]
      bestHops = h
    }
  }

  if (bestHops < 0) return { found: false, ids: [], edges: [], hops: 0, score: 0 }
  const ids = [toIdx]
  const edges = []
  let cur = toIdx
  for (let h = bestHops; h >= 1; h -= 1) {
    edges.push(parents[h].viaEdge[cur])
    cur = parents[h].fromNode[cur]
    ids.push(cur)
  }
  ids.reverse()
  edges.reverse()
  const score = edges.reduce((acc, e) => acc * Math.max(MIN_W, e.w || 0), 1)
  return { found: true, ids, edges, hops: edges.length, score }
}
