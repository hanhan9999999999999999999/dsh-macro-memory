/**
 * 文件围栏：唯一会碰用户文件的地方（PLAN-UNIVERSAL §8.3）。
 *
 * 规矩三条，写死在实现里：
 *  1. **块外零改动**：只做字符串拼接/替换，绝不对块外内容做 EOL 归一化、trim、排序。
 *  2. **幂等**：同一份 L0 写两次，文件字节不变（begin/end 之间原地替换，不叠加）。
 *  3. **可还原**：块里用 `sep="N"` 记住追加时我们额外插了几个换行，摘块时按它精确回收——
 *     用户原有文件（哪怕以两个空行结尾）能回到**逐字节**原样，而不是「差不多」。
 *
 * 为什么把 sep 记在块里而不是外部账本：卸载可能发生在另一个进程、另一个工作区、甚至另一台机器，
 * 只有文件自己带着「我是怎么被放进去的」才靠得住。
 */

export const FENCE_BEGIN = '<!-- macro-memory:begin'
export const FENCE_END = '<!-- macro-memory:end -->'
export const FENCE_VERSION = 1

// [0.62.11 · P1-3] 标记必须**独占行首**才算我们的块。原先两个正则都不带 `^`：
// 文档里、正文里出现一对示例标记，locate() 就把它当成本插件产物整段替换/删掉，
// 用户的正文被静默吃掉且无备份。
const BEGIN_AT_LINE = '<!--\\s*macro-memory:begin(?:\\s+sep="(\\d+)")?(?:\\s+v="(\\d+)")?\\s*-->'
const END_AT_LINE = '<!--\\s*macro-memory:end\\s*-->'
const BEGIN_RE = new RegExp(`^${BEGIN_AT_LINE}`, 'm')
const END_RE = new RegExp(`^${END_AT_LINE}`, 'm')
const BEGIN_ALL = new RegExp(`^${BEGIN_AT_LINE}`, 'gm')
const END_ALL = new RegExp(`^${END_AT_LINE}`, 'gm')

/** [local-patch 2026-12-13 P42] `sep` 是文件里的数字，不是我们能信的常量：本插件只会写 0/1/2，
 *  别的值（手写的示例块、坏文件）一旦大于块前的实际换行数，`hit.start - padLen` 会变负，
 *  `slice(0, 负数)` 直接从文件尾部切，把用户正文吃掉。摘块之前一律夹回 0–2。 */
function clampSep(n) {
  const v = Number(n)
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(2, Math.trunc(v)))
}

/** 文件里用的是 LF 还是 CRLF——按第一处换行判定，全空或单行视为 LF。 */
export function detectEol(text) {
  const i = text.indexOf('\n')
  return i > 0 && text[i - 1] === '\r' ? '\r\n' : '\n'
}

/**
 * 块正文。`l0` 是引擎给的常驻注入文本（1,280 字符那一份），不在这里改写语义，
 * 只加一行业主说明（谁维护、怎么更新、怎么摘）。
 */
export function renderBlock(l0, { sep = 0, eol = '\n', version = FENCE_VERSION } = {}) {
  const body = String(l0 ?? '').replace(/\r\n/g, '\n').replace(/\s+$/, '')
  // [0.62.11 · P1-3] 正文自己带上标记 = 写进去之后 locate() 分不清哪一对是真的：
  // 写两次文件字节会从 214 涨到 244（幂等破了），stripBlock 之后也回不到原文。
  // 与其静默改用户的字，不如拒绝写，让调用方把标记从注入文本里去掉。
  if (/<!--\s*macro-memory:(?:begin|end)/i.test(body)) {
    throw new Error('L0 正文里出现了 macro-memory 标记：写进文件会和围栏自己混在一起，先把这段去掉')
  }
  const lines = [
    `${FENCE_BEGIN} sep="${sep}" v="${version}" -->`,
    `<!-- 这一块由 macro-memory 维护，不要手改：更新用 \`macro-memory refresh\`，摘掉用 \`macro-memory uninstall\` -->`,
    '',
    body,
    FENCE_END,
  ]
  return lines.join(eol)
}

/** 找到块的区间；没有则 null。begin 有、end 没有也算「坏了」，交给调用方决定怎么报。 */
export function locateAll(text) {
  const src = String(text ?? '')
  const markers = []
  BEGIN_ALL.lastIndex = 0
  let b
  while ((b = BEGIN_ALL.exec(src)) !== null) {
    markers.push({ begin: true, start: b.index, end: b.index + b[0].length, sep: clampSep(b[1] ?? 0), version: Number(b[2] ?? 1) })
  }
  END_ALL.lastIndex = 0
  let e
  while ((e = END_ALL.exec(src)) !== null) {
    markers.push({ begin: false, start: e.index, end: e.index + e[0].length })
  }
  markers.sort((a, c) => a.start - c.start)
  const blocks = []
  let open = []
  for (const marker of markers) {
    if (marker.begin) {
      open.push(marker)
      continue
    }
    if (open.length === 0) continue
    // [local-patch 2026-12-20 P648] 只让最近的开头与这个结尾成对；更早的未闭合开头是用户示例，
    // 不能跨过真正的块把它和用户正文一起圈进来。清掉外层候选，保证返回的块区间互不重叠。
    const start = open[open.length - 1]
    open = []
    blocks.push({ start: start.start, end: marker.end, sep: start.sep, version: start.version, broken: false })
  }
  for (const start of open) {
    blocks.push({ start: start.start, end: null, sep: start.sep, broken: true, strayBegin: true })
  }
  blocks.sort((a, c) => a.start - c.start)
  // 孤零零的 begin 只有在整份文件别处都没有配对的块时才是「坏了」（用户删了 end）；
  // 只要有一对完整，剩下的 begin 就是用户正文里的示例，别去碰它。
  const hasPair = blocks.some((one) => !one.broken)
  return blocks.filter((one) => !one.strayBegin || !hasPair)
}

/** 第一个块（兼容老调用方）。 */
export function locate(text) {
  const blocks = locateAll(text)
  return blocks.length ? blocks[0] : null
}

/**
 * 写入/更新块。返回新文本与做了什么（`created` 文件原本不存在、`appended` 追加、`replaced` 原地替换）。
 * 注意：`created` 与 `appended` 的区别要由调用方按「原文本是否为空」自己判——这里只报事实。
 */
export function spliceBlock(text, l0, { eol } = {}) {
  const src = String(text ?? '')
  const useEol = eol ?? detectEol(src)
  const hit = locateAll(src).find((one) => !one.broken)
  if (hit) {
    // 原地替换：保留原来的 sep（当初怎么插的就还是怎么插的），块外一个字不动
    const block = renderBlock(l0, { sep: hit.sep, eol: useEol })
    let out = src.slice(0, hit.start) + block + src.slice(hit.end)
    // [0.62.11 · P1-3] 文件里有第二块（手工复制、老版本叠加）时，老实现只换第一块、
    // 另一块原地留着，uninstall 打印「已摘除」但文件里还剩一块。这里顺手把多余的摘干净，
    // 只留刚写好的那一块。
    let extras = locateAll(out).filter((one) => !one.broken)
    while (extras.length > 1) {
      out = removeBlockAt(out, extras[extras.length - 1])
      extras = locateAll(out).filter((one) => !one.broken)
    }
    return {
      text: out,
      action: 'replaced',
      sep: hit.sep,
    }
  }
  // 追加：sep = 为了和上文隔开我们额外插了几个 eol
  let sep = 0
  if (src.length > 0) {
    sep = src.endsWith(useEol + useEol) ? 0 : src.endsWith(useEol) ? 1 : 2
  }
  const block = renderBlock(l0, { sep, eol: useEol })
  const pad = sep === 0 ? '' : useEol.repeat(sep)
  return { text: src + pad + block + useEol, action: src.length === 0 ? 'created' : 'appended', sep }
}

/** 按 `sep` 精确回收当初插入的那几个换行，块后那个换行也是我们加的。 */
function removeBlockAt(src, hit) {
  const eol = detectEol(src)
  const padLen = clampSep(hit.sep) * eol.length
  // [local-patch 2026-12-11 P3-3] 只在块前换行数与当初一致时才回收 padLen：append 之后块前恒为
  // 2 个换行（用户末尾 2-sep 个 + 我们补的 sep 个）。用户手工删掉块前空行后只剩 2-sep 个，
  // 此时硬减 padLen 会把正文末尾的换行一起切走（实测 'USER TEXT\n' → 'USER TEXT'）。
  const head = src.slice(0, hit.start)
  let nlCount = 0
  while (
    head.length >= eol.length * (nlCount + 1) &&
    head.slice(head.length - eol.length * (nlCount + 1), head.length - eol.length * nlCount) === eol
  ) {
    nlCount++
  }
  const start = padLen > 0 && nlCount >= 2 ? Math.max(0, hit.start - padLen) : hit.start
  // 我们 append 时在块后补了一个 eol；只有当它确实紧跟块尾时才吃
  const eatsTail = src.slice(hit.end, hit.end + eol.length) === eol
  const end = eatsTail ? hit.end + eol.length : hit.end
  return src.slice(0, start) + src.slice(end)
}

/**
 * 摘块。按 `sep` 精确回收当初插入的那几个换行，块后那个换行也是我们加的。
 * 返回 `{ text, removed, broken }`——`broken` 表示 begin 在、end 不在（只报，不改）。
 * [0.62.11 · P1-3] 文件里有几块就摘几块：老实现只摘第一块，回执说「已摘除」但还剩一块。
 */
export function stripBlock(text) {
  const src = String(text ?? '')
  const blocks = locateAll(src)
  if (!blocks.length) return { text: src, removed: false, broken: false }
  if (blocks.some((one) => one.broken)) return { text: src, removed: false, broken: true }
  let out = src
  for (const one of [...blocks].reverse()) out = removeBlockAt(out, one)
  return { text: out, removed: true, broken: false, sep: blocks[0].sep, removedBlocks: blocks.length }
}

/** 摘完之后这个文件是不是「本来就不该存在」（只剩空白）：是则调用方应当删掉它。 */
export function looksEmpty(text) {
  return String(text ?? '').trim().length === 0
}
