/**
 * 星图出口的 private 过滤 [0.46.0]
 *
 * 星图不走 meow 的 filterSearchable，也不走 memory_read 的直读守卫：它从图里
 * 取节点、自己拼文本。只要出口不过 hidden 账本，别人的 private 就会从
 * recall / bridge / inspect / path / stats / hygiene 这些侧门原样漏出去
 * （link 则是替别人改线）。
 *
 * 本模块只做纯过滤，不启动引擎、不读库，方便被判据直接钉住。
 * hidden 账本由宿主挂在 exec.visibility.hidden 上，元素是 8 位短 id；
 * 星图节点是完整的「短 id-32 位」，所以必须前缀匹配。
 */
import { renderLine } from './bridge.js'

/** 把宿主给的 hidden 账本收成一个可遍历集合；空/缺省返回 null。 */
export function hiddenOf(exec) {
  const raw = exec?.visibility?.hidden
  if (raw instanceof Set) return raw.size > 0 ? raw : null
  if (Array.isArray(raw)) return raw.length > 0 ? new Set(raw) : null
  return null
}

/** 完整 id 命中，或以 hidden 里的短 id 为前缀，都算隐藏。 */
export function isHiddenId(hidden, id) {
  if (!hidden) return false
  const text = String(id || '')
  if (!text) return false
  if (typeof hidden.has === 'function' && hidden.has(text)) return true
  for (const short of hidden) {
    const prefix = String(short || '')
    if (prefix && text.startsWith(prefix)) return true
  }
  return false
}

/** nebula_recall 的出口：命中、种子、同题副本一起过滤。 */
export function filterRecallResult(res, hidden) {
  if (!res || !hidden) return res
  const hits = []
  for (const hit of res.hits || []) {
    if (isHiddenId(hidden, hit?.id || hit?.uid)) continue
    if (!Array.isArray(hit?.also)) {
      hits.push(hit)
      continue
    }
    const also = hit.also.filter((id) => !isHiddenId(hidden, id))
    const removed = hit.also.length - also.length
    const alsoCount = Math.max(0, Number(hit.alsoCount || hit.also.length) - removed)
    hits.push({ ...hit, also, alsoCount })
  }
  const seeds = (res.seeds || []).filter((seed) => !isHiddenId(hidden, seed?.id || seed?.uid))
  // 实体行只有 label/type/members，没有成员 id，无法证明这组成员里没有 private；
  // 宁可这一轮不显示实体提示，也不拿「某项目有 3 条」当侧信道。
  return { ...res, hits, seeds, entities: [] }
}

/** nebula_bridge 的出口：条目和种子过滤后必须重排 text，不能留着旧正文。 */
export function filterBridgeResult(res, hidden) {
  if (!res || !hidden) return res
  const items = (res.items || []).filter((item) => !isHiddenId(hidden, item?.id || item?.uid))
  const seeds = (res.seeds || []).filter((seed) => !isHiddenId(hidden, seed?.id || seed?.uid))
  const text = items.map(renderLine).join('\n')
  return {
    ...res,
    items,
    seeds,
    text,
    stats: {
      ...(res.stats || {}),
      seedCount: seeds.length,
      picked: items.length,
      chars: text.length,
    },
  }
}

/** nebula_inspect 的出口：本条隐藏就整条不给；可见条目的私有邻居也剔掉。 */
export function filterDetail(detail, hidden) {
  if (!detail || !hidden) return detail
  if (isHiddenId(hidden, detail.id)) return null
  const neighbors = (detail.neighbors || []).filter((n) => !isHiddenId(hidden, n?.id))
  return { ...detail, neighbors, degree: neighbors.length }
}

/**
 * nebula_path 的出口：链上只要有一个节点是别人的 private，整条链都不给。
 *
 * 只删那一个节点会把「A ⇢ B ⇢ C」拼成一条假边——读者会以为 A 直接连着 C。
 * 路径是证据链，证据缺一环就不能冒充「这两条没有关系」，所以单独标 privateBlocked，
 * 让调用方说「经过私事，不给看」，而不是说「没有关系」。
 */
export function filterPathResult(res, hidden) {
  if (!res || !hidden || !res.found) return res
  const nodes = Array.isArray(res.nodes) ? res.nodes : []
  if (!nodes.some((n) => isHiddenId(hidden, n?.id))) return res
  return { ...res, found: false, privateBlocked: true, nodes: [], edges: [], hops: 0, score: 0 }
}

/** nebula_stats 的出口：枢纽榜逐条过滤；全图聚合计数保留，由调用方说明口径。 */
export function filterStatsOverview(o, hidden) {
  if (!o || !hidden) return o
  const hubs = (o.hubs || []).filter((h) => !isHiddenId(hidden, h?.id))
  return { ...o, hubs }
}

/** 体检条目只要有一端是 private 就整条不列（条目本身带标题与 id）。 */
function hygieneItemHidden(item, hidden) {
  if (!item || typeof item !== 'object') return false
  if (isHiddenId(hidden, item.id) || isHiddenId(hidden, item.other)) return true
  return isHiddenId(hidden, item.a?.id) || isHiddenId(hidden, item.b?.id)
}

/** nebula_hygiene 的出口：名单逐条过滤；全图 total/counts 原样留给调用方，有 hidden 时调用方只按可见名单报数。 */
export function filterHygieneResult(h, hidden) {
  if (!h || !hidden) return h
  const items = {}
  for (const [kind, arr] of Object.entries(h.items || {})) {
    items[kind] = (Array.isArray(arr) ? arr : []).filter((it) => !hygieneItemHidden(it, hidden))
  }
  return { ...h, items }
}
