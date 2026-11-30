// probe-bm25.mjs — meow-memory 检索层「等价复现」探针（只读）
//
// 目的：源码 .analysis/meow-memory-src/bm25.ts 是 TS（import './prompt-loader.js'），
// 不能直接 node 运行；本脚本把 tokenize / stemEn / recencyWeight / search /
// keywordHitScore 逐行等价搬成 ESM，对真实库副本跑分，用于文档实测表。
//
// 用法：
//   node probe-bm25.mjs tokenize        # 分词对照表
//   node probe-bm25.mjs stem            # 词干对照表
//   node probe-bm25.mjs recency         # 衰减表
//   node probe-bm25.mjs query "dream 租约"   # 单查询全表
//   node probe-bm25.mjs all             # 三个真实查询一起跑
//
// 数据库：只读打开 .analysis/tmp/bm25-probe/memory.db（原库副本，绝不碰原库）。

import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const HERE = dirname(fileURLToPath(import.meta.url))
const DB = join(HERE, '..', 'tmp', 'bm25-probe', 'memory.db')

// ───────────────────────── 分词（bm25.ts:34-206 等价） ─────────────────────────
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u
const WORD = /[\p{L}\p{N}]/u

function classify(cp) {
  if (CJK.test(cp)) return 'cjk'
  if (WORD.test(cp)) return 'word'
  return 'skip'
}

// getPromptLang() 在真实插件里由配置决定；本探针默认 zh（非 en ⇒ 不做停用词/词干）。
let LANG = 'zh'
export function setLang(l) { LANG = l }

export function tokenize(text) {
  const cps = Array.from(text.normalize('NFKC'))
  const out = []
  let i = 0
  while (i < cps.length) {
    const cls = classify(cps[i])
    if (cls === 'skip') { i++; continue }
    let j = i + 1
    while (j < cps.length && classify(cps[j]) === cls) j++
    const run = cps.slice(i, j)
    if (cls === 'cjk') {
      if (run.length >= 2) for (let k = 0; k + 1 < run.length; k++) out.push(run[k] + run[k + 1])
    } else {
      out.push(run.join('').toLowerCase())
    }
    i = j
  }
  return LANG === 'en' ? normalizeEn(out) : out
}

const EN_STOPWORDS = new Set(['a','about','above','after','again','against','all','am','an','and','any','are','as','at','be','because','been','before','being','below','between','both','but','by','can','cannot','could','d','did','do','does','doing','don','down','during','each','few','for','from','further','had','has','have','having','he','her','here','hers','herself','him','himself','his','how','i','if','in','into','is','it','its','itself','just','ll','m','me','more','most','my','myself','no','nor','not','now','of','off','on','once','only','or','other','ought','our','ours','ourselves','out','over','own','re','s','same','she','should','so','some','such','t','than','that','the','their','theirs','them','themselves','then','there','these','they','this','those','through','to','too','under','until','up','ve','very','was','we','were','what','when','where','which','while','who','whom','why','will','with','would','you','your','yours','yourself','yourselves'])

function normalizeEn(tokens) {
  const out = []
  for (const t of tokens) {
    if (EN_STOPWORDS.has(t)) continue
    out.push(/^[a-z]+$/.test(t) ? stemEn(t) : t)
  }
  return out
}

const PORTER_STEP2 = { ational:'ate', tional:'tion', enci:'ence', anci:'ance', izer:'ize', bli:'ble', alli:'al', entli:'ent', eli:'e', ousli:'ous', ization:'ize', ation:'ate', ator:'ate', alism:'al', iveness:'ive', fulness:'ful', ousness:'ous', aliti:'al', iviti:'ive', biliti:'ble', logi:'log' }
const PORTER_STEP3 = { icate:'ic', ative:'', alize:'al', iciti:'ic', ical:'ic', ful:'', ness:'' }

const CONS = '[^aeiou]'
const VOW = '[aeiouy]'
const CONS_SEQ = `${CONS}[^aeiouy]*`
const VOW_SEQ = `${VOW}[aeiou]*`
const MGR0 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}`)
const MEQ1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}(${VOW_SEQ})?$`)
const MGR1 = new RegExp(`^(${CONS_SEQ})?${VOW_SEQ}${CONS_SEQ}${VOW_SEQ}${CONS_SEQ}`)
const HAS_VOWEL = new RegExp(`^(${CONS_SEQ})?${VOW}`)

export function stemEn(word) {
  let w = word
  if (w.length <= 2) return w
  if (/(ss|i)es$/.test(w)) w = w.replace(/(ss|i)es$/, '$1')
  else if (/([^s])s$/.test(w)) w = w.replace(/([^s])s$/, '$1')
  if (/eed$/.test(w)) {
    const stem = w.slice(0, -3)
    if (MGR0.test(stem)) w = w.slice(0, -1)
  } else if (/(ed|ing)$/.test(w)) {
    const stem = w.replace(/(ed|ing)$/, '')
    if (HAS_VOWEL.test(stem)) {
      w = stem
      if (/(at|bl|iz)$/.test(w)) w += 'e'
      else if (/([^aeiouylsz])\1$/.test(w)) w = w.slice(0, -1)
      else if (new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(w)) w += 'e'
    }
  }
  if (/y$/.test(w)) {
    const stem = w.slice(0, -1)
    if (HAS_VOWEL.test(stem)) w = `${stem}i`
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP2)) {
    if (w.endsWith(suffix)) { const stem = w.slice(0, -suffix.length); if (MGR0.test(stem)) w = stem + repl; break }
  }
  for (const [suffix, repl] of Object.entries(PORTER_STEP3)) {
    if (w.endsWith(suffix)) { const stem = w.slice(0, -suffix.length); if (MGR0.test(stem)) w = stem + repl; break }
  }
  const step4 = /(al|ance|ence|er|ic|able|ible|ant|ement|ment|ent|ou|ism|ate|iti|ous|ive|ize)$/
  if (step4.test(w)) {
    const stem = w.replace(step4, '')
    if (MGR1.test(stem)) w = stem
  } else if (/(s|t)(ion)$/.test(w)) {
    const stem = w.replace(/(s|t)(ion)$/, '$1')
    if (MGR1.test(stem)) w = stem
  }
  if (/e$/.test(w)) {
    const stem = w.slice(0, -1)
    if (MGR1.test(stem) || (MEQ1.test(stem) && !new RegExp(`^${CONS_SEQ}${VOW}[^aeiouwxy]$`).test(stem))) w = stem
  }
  if (/ll$/.test(w) && MGR1.test(w)) w = w.slice(0, -1)
  return w
}

// ───────────────────────── 打分（bm25.ts:208-394 等价） ─────────────────────────
const docText = (d) => [d.title ?? '', d.content, ...d.keywords].join(' ')

export function recencyWeight(ageMs) {
  const days = ageMs / 86400000
  if (days < 1) return 1.0
  if (days < 2) return 0.9
  if (days < 4) return 0.8
  if (days < 7) return 0.65
  if (days < 15) return 0.5
  if (days < 30) return 0.35
  if (days < 60) return 0.25
  if (days < 180) return 0.15
  return 0.08
}

const r3 = (x) => Math.round(x * 1000) / 1000

export function search(query, docs, opts = {}) {
  const k = opts.k ?? 5
  const now = opts.now === undefined ? Date.now() : opts.now
  const q = tokenize(query)
  if (q.length === 0 || docs.length === 0) return []
  const n = docs.length
  const docToks = docs.map((d) => tokenize(docText(d)))
  const avgdl = docToks.reduce((s, t) => s + t.length, 0) / n || 1
  const df = new Map(); const tf = []
  for (const toks of docToks) {
    const m = new Map(); const seen = new Set()
    for (const t of toks) { m.set(t, (m.get(t) ?? 0) + 1); if (!seen.has(t)) { seen.add(t); df.set(t, (df.get(t) ?? 0) + 1) } }
    tf.push(m)
  }
  const k1 = 1.5, b = 0.75
  const raw = docs.map((_, di) => {
    let s = 0
    const len = docToks[di].length
    for (const term of q) {
      const f = tf[di].get(term)
      if (!f) continue
      const idf = Math.log(1 + (n - (df.get(term) ?? 0) + 0.5) / ((df.get(term) ?? 0) + 0.5))
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * len) / avgdl)))
    }
    return s
  })
  const maxRaw = Math.max(...raw)
  const hits = []
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue
    let w = 1
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(now - (docs[di].last_accessed_at ?? docs[di].updated_at))
    }
    hits.push({ id: docs[di].id, level: docs[di].level, title: docs[di].title, content: docs[di].content,
      importance: docs[di].importance, updated_at: docs[di].updated_at, score: raw[di] * w,
      explain: { bm25: r3(raw[di]), importance: docs[di].importance, recencyWeight: r3(w), score: r3(raw[di] * w) } })
  }
  hits.sort((a, b) => b.score - a.score)
  return hits.slice(0, k)
}

export function keywordHitScore(query, docs, opts = {}) {
  const k = opts.k ?? 2
  const now = opts.now === undefined ? Date.now() : opts.now
  const keep = (ts) => ts.filter((t) => t.length >= 2)
  const q = keep(tokenize(query))
  if (q.length === 0 || docs.length === 0) return []
  const qTf = new Map()
  for (const t of q) qTf.set(t, (qTf.get(t) ?? 0) + 1)
  const n = docs.length
  const docToks = docs.map((d) => keep(tokenize([d.content, d.title ?? ''].join(' '))))
  const df = new Map(); const tf = []
  for (const toks of docToks) {
    const m = new Map(); const seen = new Set()
    for (const t of toks) { m.set(t, (m.get(t) ?? 0) + 1); if (!seen.has(t)) { seen.add(t); df.set(t, (df.get(t) ?? 0) + 1) } }
    tf.push(m)
  }
  const idf = (t) => Math.log(1 + (n - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5))
  const raw = docs.map((_, di) => { let s = 0; for (const [t, f] of qTf) if (tf[di].has(t)) s += idf(t) * f; return s })
  const maxRaw = Math.max(...raw)
  const out = []
  for (let di = 0; di < docs.length; di++) {
    if (raw[di] <= 0) continue
    const len = docToks[di].length
    let overlap = 0
    for (const t of qTf.keys()) if (tf[di].has(t)) overlap++
    const coverage = len > 0 ? overlap / len : 0
    let w = 1
    if (now !== null && docs[di].importance < 3 && !(raw[di] >= 0.85 * maxRaw)) {
      w = recencyWeight(now - (docs[di].last_accessed_at ?? docs[di].updated_at))
    }
    const impW = 1 + (docs[di].importance - 1) * 0.25
    const titleHit = tokenize(docs[di].title ?? '').some((t) => qTf.has(t))
    out.push({ id: docs[di].id, level: docs[di].level, title: docs[di].title, content: docs[di].content,
      importance: docs[di].importance, updated_at: docs[di].updated_at,
      score: raw[di] * coverage * w * impW * (titleHit ? 1.2 : 1),
      parts: { bm25: r3(raw[di]), coverage: r3(coverage), overlap, len, w: r3(w), impW: r3(impW), titleHit,
        exempt: docs[di].importance >= 3 || raw[di] >= 0.85 * maxRaw } })
  }
  out.sort((a, b) => b.score - a.score)
  return out.slice(0, k)
}

// ───────────────────────── 数据加载（db.ts listSearchable 等价） ─────────────────────────
function loadRows() {
  const db = new DatabaseSync(DB, { readOnly: true })
  const out = {}
  for (const t of ['project', 'fact', 'lesson', 'topic', 'rules']) {
    const rows = db.prepare(`SELECT * FROM ${t} WHERE status = 'active' ORDER BY created_at DESC`).all()
      .map((r) => toRow(t, r))
    if (t === 'project') {
      const todoDone = db.prepare(`SELECT * FROM project WHERE status = 'stale' AND subcategory = 'todo'`).all()
        .map((r) => toRow('project', r))
      out[t] = [...rows, ...todoDone]
    } else out[t] = rows
  }
  db.close()
  return out
}

function toRow(level, r) {
  let kw = []
  try { kw = JSON.parse(r.keywords ?? '[]') } catch { kw = [] }
  if (!Array.isArray(kw)) kw = []
  return {
    id: r.id, level, title: r.title ?? null, content: r.content, keywords: kw,
    importance: r.importance ?? 1, status: r.status, project: r.project ?? null,
    subcategory: r.subcategory ?? null, updated_at: r.updated_at, created_at: r.created_at,
    last_accessed_at: r.last_accessed_at ?? null, source_session: r.source_session ?? null,
  }
}

const GLOBAL = '全局'
const isGlobalProject = (f) => f === null ? false : (f.trim() === GLOBAL || f.trim().toLowerCase() === 'global')
const isGlobalScope = (f) => f === null ? true : (f.trim() === '' || isGlobalProject(f.trim()))
const projectList = (f) => (!f || isGlobalProject(f)) ? [] : f.split(',').map((s) => s.trim()).filter(Boolean)
const projectCovers = (f, name) => (f === null || isGlobalProject(f)) ? true : projectList(f).includes(name)

// ───────────────────────── 输出 ─────────────────────────
const pad = (s, n) => { s = String(s); let w = 0; for (const ch of s) w += /[\u4e00-\u9fff\uff00-\uffef]/.test(ch) ? 2 : 1; return s + ' '.repeat(Math.max(0, n - w)) }
const cut = (s, n) => { const a = Array.from(String(s)); return a.length > n ? a.slice(0, n).join('') + '…' : a.join('') }

if (process.argv[2] === 'tokenize') {
  const cases = [
    ['dream 租约机制', 'zh'], ['客户端折叠 animation', 'zh'], ['SSE 重连 reconnect', 'zh'],
    ['ＢＭ２５ 全角', 'zh'], ['caching caches cached', 'en'], ['user\'s memory', 'en'],
    ['10.11 版本', 'zh'], ['人々のタワー', 'zh'], ['hello_world-2', 'zh'],
    ['记忆插件v0.32.8', 'zh'], ['🚀 emoji 火箭', 'zh'], ['e-mail: a@b.com', 'zh'],
    ['ＤＲＥＡＭ ＬＥＡＳＥ', 'zh'], ['한국어 테스트', 'zh'],
  ]
  for (const [t, lang] of cases) {
    setLang(lang); console.log(`${pad(lang, 4)} ${pad(JSON.stringify(t), 34)} => ${JSON.stringify(tokenize(t))}`)
  }
  process.exit(0)
}
if (process.argv[2] === 'stem') {
  for (const w of ['caches', 'caching', 'cached', 'connection', 'connections', 'relational', 'rational', 'generously', 'ponies', 'caresses', 'hopping', 'hoped', 'filing', 'happy', 'sky', 'agreed', 'disable', 'controlled', '2024', 'sha256', 'v0'])
    console.log(`${pad(w, 14)} => ${stemEn(w)}`)
  process.exit(0)
}
if (process.argv[2] === 'recency') {
  for (const d of [0, 0.5, 1, 1.5, 2, 3, 3.9, 4, 6.9, 7, 14.9, 15, 29.9, 30, 59.9, 60, 179.9, 180, 400])
    console.log(`${pad(d + ' 天', 10)} => ${recencyWeight(d * 86400000)}`)
  process.exit(0)
}

function runQuery(query) {
  const rows = loadRows()
  const now = Date.now()
  const univ = [...rows.fact, ...rows.lesson, ...rows.rules, ...rows.topic]
  console.log(`\n${'='.repeat(96)}\nQUERY: ${JSON.stringify(query)}   (universe fact/lesson/rules/topic active = ${univ.length} 条, now=${new Date(now).toISOString()})`)

  // A) keywordHitScore —— 完全照 inject.ts hitQuery 的管线（全局 scope，currentProject=null）
  const hitRows = univ.filter((r) => isGlobalScope(r.project))
  const hdocs = hitRows.map((d) => ({ ...d, content: d.keywords.length > 0 ? d.keywords.join(' ') : d.content.slice(0, 100) }))
  const qtxt = query.slice(0, 500)
  const hs = keywordHitScore(qtxt, hdocs, { k: 50, now })
  console.log(`\n[A] keywordHitScore（匹配面=keywords 串；候选 ${hitRows.length} 条；命中 ${hs.length} 条）`)
  console.log(`${pad('#', 4)}${pad('id', 14)}${pad('lv', 8)}${pad('im', 4)}${pad('bm25', 9)}${pad('cov', 8)}${pad('ov/len', 9)}${pad('w', 7)}${pad('impW', 7)}${pad('T', 3)}${pad('ex', 3)}${pad('SCORE', 10)}  title`)
  hs.slice(0, 15).forEach((h, i) => {
    const p = h.parts
    console.log(`${pad(i + 1, 4)}${pad(h.id.slice(0, 12), 14)}${pad(h.level, 8)}${pad(h.importance, 4)}${pad(p.bm25, 9)}${pad(p.coverage, 8)}${pad(p.overlap + '/' + p.len, 9)}${pad(p.w, 7)}${pad(p.impW, 7)}${pad(p.titleHit ? 'Y' : '-', 3)}${pad(p.exempt ? 'Y' : '-', 3)}${pad(r3(h.score), 10)}  ${cut(h.title ?? '', 26)}`)
  })
  const htop = hs.slice(0, 2).map((h) => h.id.slice(0, 12))
  console.log(`  → hitTopK=2 实际注入：${htop.join(', ') || '（无）'}`)

  // B) search —— 完全照 tools.ts 的管线（全库 active，不过滤 project）
  const docs = univ
  const bs = search(query, docs, { k: docs.length, now })
  console.log(`\n[B] BM25 search（匹配面=title+content+keywords 全文；候选 ${docs.length} 条；命中 ${bs.length} 条）`)
  console.log(`${pad('#', 4)}${pad('id', 14)}${pad('lv', 8)}${pad('im', 4)}${pad('bm25', 9)}${pad('w', 7)}${pad('SCORE', 10)}  title`)
  bs.slice(0, 12).forEach((h, i) => {
    console.log(`${pad(i + 1, 4)}${pad(h.id.slice(0, 12), 14)}${pad(h.level, 8)}${pad(h.importance, 4)}${pad(h.explain.bm25, 9)}${pad(h.explain.recencyWeight, 7)}${pad(h.explain.score, 10)}  ${cut(h.title ?? '', 26)}`)
  })
  const bs2 = search(query, docs, { k: 10, now: null })
  console.log(`  关闭衰减(now=null) 的前 5：${bs2.slice(0, 5).map((h) => h.id.slice(0, 12) + '=' + r3(h.explain.bm25)).join(', ')}`)
  // 交集：两套谁进谁不进
  const bIds = new Set(bs.slice(0, 10).map((h) => h.id))
  console.log(`  A∩B(前10)：${hs.slice(0, 10).filter((h) => bIds.has(h.id)).length} 条`)
}

if (process.argv[2] === 'query') runQuery(process.argv[3] ?? 'dream 租约')
if (process.argv[2] === 'all') { for (const q of ['dream 租约', '客户端折叠', 'SSE 重连']) runQuery(q) }
if (!existsSync(DB)) console.error('缺少库副本：' + DB)
