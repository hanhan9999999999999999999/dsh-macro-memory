import { DatabaseSync } from 'node:sqlite'
const DB = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db'

function open() { return new DatabaseSync(DB, { readOnly: true }) }

// 1) 打开耗时
let t = []
for (let i = 0; i < 20; i++) {
  const a = process.hrtime.bigint()
  const d = open(); d.prepare('select 1').get(); d.close()
  t.push(Number(process.hrtime.bigint() - a) / 1e6)
}
t.sort((a, b) => a - b)
console.log('open+ping ms: min', t[0].toFixed(2), 'p50', t[10].toFixed(2), 'max', t[19].toFixed(2))

const db = open()
// 2) listSearchable 等价：active 全量 + project 层 stale&todo
const rows = []
for (const lvl of ['project', 'fact', 'lesson', 'topic', 'rules', 'user', 'soul']) {
  const sql = lvl === 'project'
    ? "select * from project where status='active' or (status='stale' and subcategory='todo')"
    : `select * from ${lvl} where status='active'`
  for (const r of db.prepare(sql).all()) rows.push(r)
}
console.log('searchable rows', rows.length)

// 3) 全量读入耗时
let load = []
for (let i = 0; i < 15; i++) {
  const a = process.hrtime.bigint()
  let n = 0
  for (const lvl of ['project', 'fact', 'lesson', 'topic', 'rules', 'user', 'soul']) {
    n += db.prepare(`select * from ${lvl}`).all().length
  }
  load.push(Number(process.hrtime.bigint() - a) / 1e6)
}
load.sort((a, b) => a - b)
console.log('full-table read ms: min', load[0].toFixed(2), 'p50', load[7].toFixed(2), 'max', load[14].toFixed(2))

// 4) 打分：等价 keywordHitScore 的 token 匹配（Lucene 风格，无权重，仅测 CPU）
function tokens(s) {
  const out = []
  const re = /[\u4e00-\u9fff]+|[a-zA-Z][a-zA-Z0-9_]*/g
  let m
  while ((m = re.exec(String(s).toLowerCase())) !== null) {
    const w = m[0]
    if (/^[\u4e00-\u9fff]/.test(w)) { if (w.length <= 2) out.push(w); else for (let i = 0; i < w.length - 1; i++) out.push(w.slice(i, i + 2)) }
    else out.push(w)
  }
  return out
}
const qs = ['dream 租约 超时', '客户端 折叠 锚点', 'SSE 重连 轮询', 'SQLite 索引 性能', 'memory_remember 去重']
for (const q of qs) {
  const qt = new Set(tokens(q))
  const a = process.hrtime.bigint()
  let best = 0
  for (let rep = 0; rep < 20; rep++) {
    for (const r of rows) {
      const kws = (() => { try { return JSON.parse(r.keywords || '[]') } catch { return [] } })()
      let hit = 0
      for (const k of kws) { const kk = String(k).toLowerCase(); for (const t of qt) if (kk.includes(t)) { hit++; break } }
      if (hit > best) best = hit
    }
  }
  const ms = Number(process.hrtime.bigint() - a) / 1e6 / 20
  console.log(`score "${q}": ${ms.toFixed(3)} ms/次 (rows ${rows.length}, bestHit ${best})`)
}
db.close()
