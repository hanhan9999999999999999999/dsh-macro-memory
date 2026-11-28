// [macro-memory 0.19.0 · W5 F14] 证据计数：这条记忆在星图里连着几条别的记忆。
//
// 为什么要有这个数：融合榜已经说了「两路都命中」，但那是**两条检索方式**的共识；
// 「这条记忆本身跟多少别的东西连着」是另一个维度——三条边的主干知识点，与一条边都没有的
// 刚写下的碎片，被同一句问句捞上来时该被区别对待，而以前回执里这两者长得一模一样。
//
// 为什么是「连接数」而不是「被引用次数」：星图的边是可双向走的（nebula_link 建一条，两边都看得到），
// 无向图上「谁指向我」没有定义。所以这里报的是度数，与 `nebula_inspect` 里那行「连接 N」
// 同源、同数——两个入口报同一个事实，读的人不用猜该信哪个。
//
// 为什么一次批量取：命中一屏 k 条，逐条 `nebula_inspect` 就是 k 次往返，而这里只要一个整数。
// `nebula_stats(ids=[…])` 一次问完（回执形状固定成 `- <id> · 连接 N`，宏层按行解析，
// 与 fusion.js 的 graphNodesOf 同一套做法：上游 out 是 string，为拿结构化数据去改它的出参
// 会连带改它的 render 与既有断言，代价不对等）。

/** 开关：默认开；只有显式 `false` 才关（脏值当开——静默关掉比多印一行更难查）。 */
export function evidenceOn(config) {
  return config?.evidenceCount !== false
}

/** `- <id> · 连接 N`；图里没有的那一行是 `- <id> · 图里没有这条`，故意不匹配。 */
const DEGREE_LINE = /^-\s+(\S+)\s+·\s+连接\s+(\d+)\s*$/

/** 解析 `nebula_stats(ids=[…])` 的回执 → Map<id, 连接数>。解析不到就是空表（调用方据此不印）。 */
export function degreesOf(text) {
  const map = new Map()
  for (const line of String(text ?? '').split('\n')) {
    const m = DEGREE_LINE.exec(line.trim())
    if (m) map.set(m[1], Number(m[2]))
  }
  return map
}

/** 星图 id 可能带工作区前缀（`ws:0mwowj2h2-…`），meow 的裸 id 是最后一段。 */
function bareOf(id) {
  const s = String(id ?? '')
  const at = s.lastIndexOf(':')
  return at >= 0 ? s.slice(at + 1) : s
}

/**
 * 查一条记忆的连接数；查不到返回 null。
 *
 * 三件事都要认：①同形；②星图带前缀、本地不带（bare 形式）；③前缀指认（星图允许前 12 位）。
 * 「查不到」与「0 条连接」必须分开——前者是这次没算，后者是真的孤立，
 * 把没算的印成 0 就是在编数字（F14 的判据里专门有一条钉这个）。
 */
export function degreeFor(degrees, id) {
  if (!(degrees instanceof Map) || degrees.size === 0) return null
  const raw = String(id ?? '')
  if (raw === '') return null
  const bare = bareOf(raw)
  if (degrees.has(raw)) return degrees.get(raw)
  if (degrees.has(bare)) return degrees.get(bare)
  for (const [key, n] of degrees) {
    const k = bareOf(key)
    if (k === bare) return n
    // 前缀指认只在长度够时成立（星图注释里写的是「前 12 位」；4 位以下太容易撞车）。
    if (k.length >= 8 && bare.length >= 8 && (k.startsWith(bare) || bare.startsWith(k))) return n
  }
  return null
}

/**
 * 一次批量取回这些 id 的连接数。取不到（星图没装配 / 空图 / 补丁被冲掉）就返回空 Map，
 * 调用方据此一个字都不印——空表与「全是 0」在渲染上是两回事。
 *
 * 第 4 参是**等工具就绪**的毫秒数、第 5 参才是给人看的说法（bridge.tryCall 的签名）；
 * 给 8s 而不是默认 30s：这是排序之后、回执出手前的最后一步，等太久不如这次不印。
 */
export async function fetchDegrees(flow, exec, ids = []) {
  const list = [...new Set(ids.map((x) => String(x ?? '').trim()).filter((x) => x !== ''))].slice(0, 40)
  if (list.length === 0) return new Map()
  // 证据数是**装饰**：桥自己会 tryCall 兜住子插件的错，但桥外的 flow（探针替身、将来的别家桥）
  // 未必兜——这里再包一层。装饰挂掉绝不能把一整次检索带走（probe-fusion 的替身就让这句裸抛过）。
  let r
  try {
    r = await flow.tryCall('nebula_stats', { ids: list }, exec, 8000, '星图连接数')
  } catch {
    return new Map()
  }
  if (!r?.entry) return new Map()
  return degreesOf(r.text)
}
