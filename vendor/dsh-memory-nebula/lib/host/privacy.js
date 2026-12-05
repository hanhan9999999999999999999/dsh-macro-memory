/**
 * 星图出口的 private 过滤 [0.46.0]
 *
 * 星图不走 meow 的 filterSearchable，也不走 memory_read 的直读守卫：它从图里
 * 取节点、自己拼文本。只要出口不过 hidden 账本，别人的 private 就会从
 * nebula_recall / nebula_bridge / nebula_inspect 这三条侧门原样漏出去。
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
