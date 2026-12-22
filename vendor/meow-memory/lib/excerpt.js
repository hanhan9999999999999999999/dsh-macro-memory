/**
 * Cost-aware first-layer snippets.  This module never rewrites prose: every
 * returned fragment is an exact slice of the source.  Offsets are UTF-16 code
 * unit offsets, so `source.slice(start, end) === fragment` in JavaScript.
 */
const SENTENCE_END = /[\n。！？；.!?;]/
const SPACE = /\s/

function cleanTerms(terms) {
  const out = []
  const seen = new Set()
  for (const raw of Array.isArray(terms) ? terms : [terms]) {
    const term = String(raw ?? '').trim().toLowerCase()
    if (term.length < 1 || seen.has(term)) continue
    seen.add(term)
    out.push(term)
  }
  return out
}

function isLow(code) { return code >= 0xdc00 && code <= 0xdfff }
function isHigh(code) { return code >= 0xd800 && code <= 0xdbff }

/** Move a boundary one unit so a surrogate pair is never split. */
function safeBoundary(source, at, side) {
  let i = Math.max(0, Math.min(source.length, at))
  // Shrink inward, never outward: the caller's character cap is a hard cap.
  if (side === 'start' && i > 0 && i < source.length && isLow(source.charCodeAt(i)) && isHigh(source.charCodeAt(i - 1))) i += 1
  if (side === 'end' && i > 0 && isHigh(source.charCodeAt(i - 1)) && (i === source.length || isLow(source.charCodeAt(i)))) i -= 1
  return i
}

function trimRange(source, start, end) {
  let a = safeBoundary(source, start, 'start')
  let b = safeBoundary(source, end, 'end')
  while (a < b && SPACE.test(source[a])) a += 1
  while (b > a && SPACE.test(source[b - 1])) b -= 1
  if (a < b && isLow(source.charCodeAt(a))) a += 1
  if (b > a && isHigh(source.charCodeAt(b - 1))) b -= 1
  return { start: a, end: b }
}

function windowAround(source, pos, termLen, budget) {
  const len = source.length
  const width = Math.max(1, Math.min(len, Math.floor(budget)))
  if (len <= width) return trimRange(source, 0, len)
  const wantedTerm = Math.min(width, Math.max(0, termLen))
  const lead = Math.max(0, Math.floor((width - wantedTerm) * 0.35))
  let start = Math.max(0, Math.min(len - width, pos - lead))
  let end = start + width

  // Prefer a real sentence boundary in the small margin before the match.
  const startLimit = Math.min(pos, start + Math.min(18, Math.floor(width * 0.22)))
  for (let i = startLimit; i > start; i -= 1) {
    if (SENTENCE_END.test(source[i - 1]) || source[i - 1] === '，' || source[i - 1] === ',' || source[i - 1] === '：' || source[i - 1] === ':') {
      start = i
      break
    }
  }
  end = Math.min(len, start + width)
  // Prefer a sentence end over cutting a word in the middle.
  const from = Math.min(end, Math.max(pos + wantedTerm, end - Math.min(18, Math.floor(width * 0.22))))
  for (let i = end; i > from; i -= 1) {
    if (SENTENCE_END.test(source[i - 1])) {
      end = i
      break
    }
  }
  // If the chosen boundary would drop the hit, keep the wider window.
  if (start > pos || end <= pos) {
    start = Math.max(0, Math.min(len - width, pos))
    end = Math.min(len, start + width)
  }
  // A query term longer than the budget still contributes its original head,
  // but the returned slice never grows past the caller's cap.
  const needEnd = Math.min(len, pos + Math.max(1, wantedTerm))
  if (end < needEnd) {
    end = needEnd
    start = Math.max(0, end - width)
  }
  return trimRange(source, start, end)
}

function mergeRanges(ranges, maxChars) {
  const sorted = ranges.filter((r) => r.end > r.start).sort((a, b) => a.start - b.start)
  const merged = []
  for (const r of sorted) {
    const last = merged[merged.length - 1]
    if (last && r.start <= last.end + 4 && Math.max(last.end, r.end) - last.start <= maxChars) {
      last.end = Math.max(last.end, r.end)
    } else if (!last || r.start !== last.start || r.end !== last.end) {
      merged.push({ ...r })
    }
  }
  return merged
}

/**
 * @param {string} content full stored text
 * @param {string[]} [terms] query terms (Chinese bigrams / English words)
 * @param {{maxChars?: number, maxSnippets?: number}} [opts]
 * @returns {{full: boolean, text: string, kind: 'full'|'excerpt'|'head', sourceChars: number, excerpts: Array<{start:number,end:number,text:string}>}}
 */
export function excerptOriginal(content, terms = [], opts = {}) {
  const source = String(content ?? '')
  const maxChars = Math.max(24, Math.floor(Number(opts.maxChars) || 100))
  const full = () => ({
    full: true,
    text: source,
    kind: 'full',
    sourceChars: source.length,
    excerpts: source.length > 0 ? [{ start: 0, end: source.length, text: source }] : [],
  })
  if (source.length <= maxChars) return full()

  const wanted = cleanTerms(terms)
  const lower = source.toLowerCase()
  // Unicode lowercasing can change length (e.g. İ -> i̇). Only reuse its
  // offsets when lengths still match; otherwise search the original text with
  // Unicode-aware regexes so a returned slice always points at the real hit.
  const alignedLower = lower.length === source.length
  const hits = []
  for (const term of wanted) {
    let count = 0
    if (alignedLower) {
      let from = 0
      while (count < 16) {
        const at = lower.indexOf(term, from)
        if (at < 0) break
        hits.push({ pos: at, len: term.length, term })
        from = at + Math.max(1, term.length)
        count += 1
      }
    } else {
      let re
      try {
        re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
      } catch {
        re = new RegExp(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
      }
      let m
      while (count < 16 && (m = re.exec(source)) !== null) {
        if (m[0].length === 0) { re.lastIndex += 1; continue }
        hits.push({ pos: m.index, len: m[0].length, term })
        count += 1
      }
    }
  }

  if (hits.length === 0) {
    // No lexical hit is a real gap, not permission to invent a summary.
    const end = windowAround(source, 0, 0, maxChars).end
    const range = trimRange(source, 0, end)
    const text = source.slice(range.start, range.end)
    return { full: false, text, kind: 'head', sourceChars: source.length, excerpts: [{ ...range, text }] }
  }

  // Pick the densest occurrence for each query term, then budget one window
  // per selected term. Sentences in between stay in original order.
  const maxSnippets = Math.max(1, Math.min(4, Math.floor(Number(opts.maxSnippets) || 3)))
  const bestForTerm = new Map()
  for (const h of hits) {
    const lo = Math.max(0, h.pos - 48)
    const hi = Math.min(source.length, h.pos + h.len + 48)
    let density = 0
    for (const other of hits) if (other.pos >= lo && other.pos < hi) density += 1
    const prev = bestForTerm.get(h.term)
    if (!prev || density > prev.density) bestForTerm.set(h.term, { ...h, density })
  }
  const chosen = [...bestForTerm.values()].sort((a, b) => b.density - a.density || a.pos - b.pos).slice(0, maxSnippets)
  const separators = Math.max(0, chosen.length - 1) * 3
  const per = Math.max(16, Math.floor((maxChars - separators) / chosen.length))
  let ranges = mergeRanges(chosen.map((h) => windowAround(source, h.pos, h.len, per)), maxChars)
  if (ranges.length === 0) return full()
  // Some merges can reclaim separators; keep the hard cap without creating a
  // half-character or a rewritten fragment.
  let sep = Math.max(0, ranges.length - 1) * 3
  const total = ranges.reduce((n, r) => n + r.end - r.start, 0) + sep
  if (total > maxChars) {
    const main = chosen[0]
    ranges = [windowAround(source, main.pos, main.len, maxChars)]
  }
  const excerpts = ranges.map((r) => ({ ...r, text: source.slice(r.start, r.end) }))
  const text = excerpts.map((r) => r.text).join('\n…\n')
  if (text.length <= maxChars) return { full: false, text, kind: 'excerpt', sourceChars: source.length, excerpts }
  // Extremely short budgets: return the primary exact fragment only.
  const first = windowAround(source, chosen[0].pos, chosen[0].len, maxChars)
  const fragment = source.slice(first.start, first.end)
  return { full: false, text: fragment, kind: 'excerpt', sourceChars: source.length, excerpts: [{ ...first, text: fragment }] }
}
