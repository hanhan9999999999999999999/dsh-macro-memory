export function createUserMessage(opts) { return { __stub: 'user-message', ...opts } }
export function boundContextSummary(text, max = 120) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length <= max ? s : s.slice(0, max - 1) + '…'
}
