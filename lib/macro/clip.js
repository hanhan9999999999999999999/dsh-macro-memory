/**
 * 按「码点」而不是「UTF-16 码元」截断。
 *
 * 记忆标题、正文、项目名都是用户自己的字。`String.prototype.slice` 切的是码元，
 * 切点落在 astral 字符（emoji、部分生僻字）中间就会留下孤立代理，终端显示成方块。
 * P26（渲染）、P65（注入）、P68（列表）都是同一类问题的实例，这里收成一处实现，
 * 其余调用点只认这三个函数，不再各自写 slice。
 */
export const ELLIPSIS = '…'

function capOf(max) {
  const n = Number(max)
  if (!Number.isFinite(n) || n <= 0) return 0
  return Math.floor(n)
}

/** 取头部至多 max 个码点，不加省略号（调用方自己决定要不要加）。 */
export function cutHead(raw, max) {
  const s = String(raw ?? '')
  const cap = capOf(max)
  if (cap === 0) return ''
  const chars = Array.from(s)
  return chars.length <= cap ? s : chars.slice(0, cap).join('')
}

/** 取尾部至多 max 个码点。 */
export function cutTail(raw, max) {
  const s = String(raw ?? '')
  const cap = capOf(max)
  if (cap === 0) return ''
  const chars = Array.from(s)
  return chars.length <= cap ? s : chars.slice(chars.length - cap).join('')
}

/** 头部截断 + 省略号：max 是含省略号在内的总长度，短于等于上限时原样返回。 */
export function clipText(raw, max) {
  const s = String(raw ?? '')
  const cap = capOf(max)
  if (cap === 0) return ''
  const chars = Array.from(s)
  if (chars.length <= cap) return s
  if (cap === 1) return ELLIPSIS
  return `${chars.slice(0, cap - 1).join('')}${ELLIPSIS}`
}

/** 码点长度（报告「共 N 字」时用，别拿 .length 数 emoji）。 */
export function charCount(raw) {
  return Array.from(String(raw ?? '')).length
}

/** 头部截断后附上原文码点总数；短于等于上限时原样返回。 */
export function clipCounted(raw, max) {
  const s = String(raw ?? '')
  const n = charCount(s)
  return n > max ? `${cutHead(s, max)}…（共 ${n} 字）` : s
}
