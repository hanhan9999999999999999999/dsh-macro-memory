/**
 * probe-db.mjs — meow-memory 存储模型实测探针（只读）。
 * 只读副本：.analysis/tmp/probe/memory.db（含 -wal / -shm，来自 D:\document\DSH Live2D\.dsh-meow\）。
 * 输出：各表行数/体积占比、索引清单、EXPLAIN QUERY PLAN、单条 search 各阶段耗时、重复度 top5。
 * Node ≥22.5（node:sqlite）。不写任何 DSH 目录。
 */
import { DatabaseSync } from 'node:sqlite'
import { statSync } from 'node:fs'

const DB = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\probe\\memory.db'
const LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']
const db = new DatabaseSync(DB)

const out = []
const say = (s = '') => { out.push(s); console.log(s) }
const ms = (t0) => Number((Number(process.hrtime.bigint() - t0) / 1e6).toFixed(2))

say('## 0. 文件与页')
const fsize = statSync(DB).size
const pageSize = db.prepare('PRAGMA page_size').get().page_size
const pageCount = db.prepare('PRAGMA page_count').get().page_count
const freelist = db.prepare('PRAGMA freelist_count').get().freelist_count
say(`file=${fsize}B page_size=${pageSize} page_count=${pageCount} (${pageCount * pageSize}B) freelist=${freelist} wal=${statSync(DB + '-wal').size}B`)

say('\n## 1. sqlite_master 索引/触发器清单')
const idx = db.prepare("select type,name,tbl_name,sql from sqlite_master where type in ('index','trigger','view')").all()
say(`手工 SQL 非空的索引数 = ${idx.filter((r) => r.sql !== null).length}；总数 = ${idx.length}`)
for (const r of idx) say(`  ${r.type} ${r.name} on ${r.tbl_name} sql=${r.sql === null ? 'null(autoindex)' : r.sql}`)

say('\n## 2. 各表行数与体积')
const rows = {}
let totalBytes = 0
for (const t of [...LEVELS, 'windows', 'dream_log', 'dream_meta', 'dream_skip']) {
  const n = db.prepare(`select count(*) c from "${t}"`).get().c
  rows[t] = n
  // 非记忆表按各自文本列估 payload（dream_log=summary+changes+note / dream_meta=key+value / dream_skip 无文本）
  const PAYLOAD_SQL = {
    memory: `select coalesce(sum(length(cast(content as blob))) + coalesce(sum(length(cast(keywords as blob))),0),0) b from "${t}"`,
    dream_log: `select coalesce(sum(length(cast(summary as blob)))+sum(length(cast(changes as blob)))+sum(length(cast(note as blob))),0) b from dream_log`,
    dream_meta: `select coalesce(sum(length(cast(key as blob)))+sum(length(cast(value as blob))),0) b from dream_meta`,
    dream_skip: `select 0 b`,
    windows: `select coalesce(sum(length(cast(session_id as blob)))+sum(length(cast(workspace as blob))),0) b from windows`,
  }
  const kind = LEVELS.includes(t) ? 'memory' : t
  const payload = db.prepare(PAYLOAD_SQL[kind]).get().b
  totalBytes += payload
  say(`  ${t.padEnd(11)} rows=${String(n).padStart(4)} payload=${String(payload).padStart(7)}B`)
}
say(`  payload 合计=${totalBytes}B（占文件 ${((totalBytes / fsize) * 100).toFixed(1)}%）`)

say('\n## 3. EXPLAIN QUERY PLAN（主要查询）')
const plans = {
  'list active 单层（db.ts:481）': `select * from fact where status = 'active' order by created_at desc`,
  '前缀 LIKE 定位（db.ts:410）': `select * from lesson where id like 'abc123%'`,
  'listSearchable todo-stale（db.ts:499）': `select * from project where status = 'stale' and subcategory = 'todo'`,
  'idsBySession（db.ts:788）': `select id from lesson where source_session = 'x'`,
  'listProjectNames（db.ts:521）': `select project from fact where project is not null and project != ''`,
  'bumpHit（db.ts:505）': `update fact set hit_count = hit_count + 1, last_accessed_at = 0 where id = 'x'`,
  'dream_meta KV（db.ts:644）': `select value from dream_meta where key = 'last_check'`,
  'windows 全表（db.ts:776）': `select * from windows order by last_event_time desc`,
}
for (const [k, sql] of Object.entries(plans)) {
  const p = db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all()
  say(`  ${k}: ${p.map((x) => x.detail).join(' | ')}`)
}

say('\n## 4. 单条 search 各阶段耗时（粗略，重复 200 次取中位）')
// 复刻 bm25.ts:56-82 的 tokenize（CJK bigram + \p{L}\p{N} 整词 + NFKC）
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\u3005\u30fc]/u
const WORD = /[\p{L}\p{N}]/u
const classify = (cp) => (CJK.test(cp) ? 'cjk' : WORD.test(cp) ? 'word' : 'skip')
function tokenize(text) {
  const cps = Array.from(String(text).normalize('NFKC'))
  const o = []
  let i = 0
  while (i < cps.length) {
    const cls = classify(cps[i])
    if (cls === 'skip') { i++; continue }
    let j = i + 1
    while (j < cps.length && classify(cps[j]) === cls) j++
    const run = cps.slice(i, j)
    if (cls === 'cjk') { if (run.length >= 2) for (let k = 0; k + 1 < run.length; k++) o.push(run[k] + run[k + 1]) }
    else o.push(run.join('').toLowerCase())
    i = j
  }
  return o
}
function median(a) { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }
const timed = (fn, n = 200) => { const a = []; for (let i = 0; i < n; i++) { const t0 = process.hrtime.bigint(); fn(); a.push(ms(t0)) } return median(a) }

const docSel = {}
for (const lv of LEVELS) docSel[lv] = db.prepare(`select * from ${lv} where status = 'active'`).all()
const fetchT = timed(() => { for (const lv of ['fact', 'lesson', 'topic', 'rules']) db.prepare(`select * from ${lv} where status = 'active' order by created_at desc`).all() })
const docs = ['fact', 'lesson', 'topic', 'rules'].flatMap((lv) => docSel[lv])
const tokT = timed(() => { for (const d of docs) tokenize(d.content) }, 20)
// BM25（k1=1.2 b=0.75）× 艾宾浩斯权重的近似实现，只用于量级
const q = '记忆 部署'
const scoreT = timed(() => {
  const qs = tokenize(q)
  const tf = docs.map((d) => { const m = new Map(); for (const t of tokenize(d.content)) m.set(t, (m.get(t) ?? 0) + 1); return m })
  const avg = tf.reduce((s, m) => s + [...m.values()].reduce((a, b) => a + b, 0), 0) / Math.max(1, tf.length)
  const df = new Map()
  for (const t of qs) { let c = 0; for (const m of tf) if (m.has(t)) c++; df.set(t, c) }
  const N = tf.length
  return tf.map((m, i) => {
    let s = 0
    const len = [...m.values()].reduce((a, b) => a + b, 0)
    for (const t of qs) { const f = m.get(t) ?? 0; if (f === 0) continue; const idf = Math.log(1 + (N - (df.get(t) ?? 0) + 0.5) / ((df.get(t) ?? 0) + 0.5)); s += idf * ((f * 2.2) / (f + 1.2 * (0.25 + 0.75 * len / avg))) }
    return [i, s]
  }).sort((a, b) => b[1] - a[1])
}, 20)
say(`  ① 4 层 select *（全表扫，${docs.length} 行）: ${fetchT} ms`)
say(`  ② 全量 tokenize（${docs.length} 条 content）: ${tokT} ms`)
say(`  ③ BM25 打分 + 排序（近似实现）: ${scoreT} ms`)
say(`  ④ 近似 total: ${(fetchT + tokT + scoreT).toFixed(2)} ms（200 条量级库）`)

say('\n## 5. 重复度最高 5 组（bigram Jaccard，同 level 内 active 对）')
const pairs = []
for (const lv of LEVELS) {
  const list = docSel[lv]
  const sets = list.map((r) => new Set(tokenize(r.content)))
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = sets[i], b = sets[j]
      if (a.size === 0 || b.size === 0) continue
      let inter = 0
      for (const t of a) if (b.has(t)) inter++
      const sim = inter / (a.size + b.size - inter)
      if (sim >= 0.5) pairs.push({ lv, sim, a: list[i], b: list[j] })
    }
  }
}
pairs.sort((x, y) => y.sim - x.sim)
say(`  ≥0.5 的对数=${pairs.length}；≥0.8（会被 remember 合并）的对数=${pairs.filter((p) => p.sim >= 0.8).length}`)
for (const p of pairs.slice(0, 5)) {
  say(`  ${p.lv} sim=${p.sim.toFixed(3)} ${p.a.id.slice(0, 8)}「${p.a.content.slice(0, 34)}」 ↔ ${p.b.id.slice(0, 8)}「${p.b.content.slice(0, 34)}」`)
}

say('\n## 6. 类型/约束漂移体检')
const checks = []
for (const lv of LEVELS) {
  const cols = db.prepare(`pragma table_info(${lv})`).all().map((c) => c.name)
  const q1 = (expr) => db.prepare(`select count(*) c from ${lv} where ${expr}`).get().c
  checks.push([`${lv}: id 长度≠36`, q1('length(id) <> 36')])
  checks.push([`${lv}: importance 非整数`, q1("typeof(importance) <> 'integer'")])
  checks.push([`${lv}: keywords 非合法 JSON`, q1("json_valid(keywords) = 0")])
  checks.push([`${lv}: status 越界`, q1("status not in ('active','archived','stale')")])
  checks.push([`${lv}: updated_at < created_at`, q1('updated_at < created_at')])
  checks.push([`${lv}: created_at 非整数`, q1("typeof(created_at) <> 'integer'")])
  if (cols.includes('project')) checks.push([`${lv}: project 空串（非 null）`, q1("project = ''")])
  if (cols.includes('subcategory')) checks.push([`${lv}: subcategory 越界`, q1("subcategory is not null and subcategory not in ('overview','structure','decisions','quotes','ops','todo')")])
  if (cols.includes('corrected')) checks.push([`${lv}: corrected 越界`, q1('corrected not in (0,1)')])
}
for (const c of checks) if (c[1] > 0) say(`  ⚠ ${c[0]} = ${c[1]}`)
say('  （未列出的检查项均为 0）')

say('\n## 6b. dream_meta 实际存储形态（DDL 声明 value INTEGER）')
for (const r of db.prepare('select key, value, typeof(value) t from dream_meta').all()) {
  say(`  key=${r.key} typeof=${r.t} len=${String(r.value).length} head="${String(r.value).slice(0, 60)}"`)
}

say('\n## 6c. status / subcategory 分布')
for (const lv of LEVELS) {
  const d = db.prepare(`select status, count(*) c from ${lv} group by status`).all()
  say(`  ${lv.padEnd(8)} ${d.map((x) => `${x.status}=${x.c}`).join(' ')}`)
}
const sub = db.prepare(`select coalesce(subcategory,'(null)') s, count(*) c from project group by s`).all()
say(`  project.subcategory: ${sub.map((x) => `${x.s}=${x.c}`).join(' ')}`)

say('\n## 6d. 未标记/全局 project 值分布')
for (const lv of ['project', 'fact', 'lesson', 'topic', 'rules']) {
  const d = db.prepare(`select coalesce(project,'(null)') p, count(*) c from ${lv} group by p order by c desc limit 6`).all()
  say(`  ${lv.padEnd(8)} ${d.map((x) => `${x.p}=${x.c}`).join(' | ')}`)
}

say('\n## 6e. 8 位前缀碰撞（短 id 歧义风险）')
const allIds = LEVELS.flatMap((lv) => db.prepare(`select id from ${lv}`).all().map((r) => r.id))
const pre = new Map()
for (const id of allIds) pre.set(id.slice(0, 8), (pre.get(id.slice(0, 8)) ?? 0) + 1)
const coll = [...pre.entries()].filter(([, c]) => c > 1)
say(`  条目=${allIds.length} 唯一 8 位前缀=${pre.size} 碰撞前缀=${coll.length}${coll.length ? ' → ' + coll.slice(0, 5).map(([p, c]) => `${p}×${c}`).join(', ') : ''}`)

say('\n## 6f. 索引缺失下的写入代价（200 次 bumpHit 计时）')
const one = db.prepare('select id from fact limit 1').get()
const t0 = process.hrtime.bigint()
for (let i = 0; i < 200; i++) db.prepare(`update fact set hit_count = hit_count + 1, last_accessed_at = ? where id = ?`).run(Date.now(), one?.id ?? 'x')
say(`  200 次 bumpHit: ${ms(t0)} ms（行存在时靠主键定位，不扫全表）`)
