// 只读探针：对 .analysis\tmp\live2d-db\memory.db（DSH Live2D 库的副本）按
// collectDreamRounds / groupByProject 的口径复现分组，输出真实样本。
import { DatabaseSync } from 'node:sqlite'

const DB = process.argv[2] ?? 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-db\\memory.db'
const SID = process.argv[3]
const RRD = Number(process.argv[4] ?? 2)

const db = new DatabaseSync(DB, { readOnly: true })
const LEVELS = ['project', 'fact', 'lesson', 'rules', 'soul', 'user', 'topic']
const LEVEL_ORDER = { project: 0, topic: 1, fact: 2, lesson: 3, rules: 4, soul: 5, user: 6 }

const cols = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name))
const has = (t, c) => cols(t).has(c)

function list(level) {
  const c = cols(level)
  const sel = ['id', 'level' in {} ? 'id' : 'id']
  const fields = ['id', 'content', 'updated_at', 'created_at', 'source_session']
  for (const f of ['title', 'importance', 'keywords', 'status', 'project', 'subcategory']) if (c.has(f)) fields.push(f)
  const rows = db.prepare(`SELECT ${fields.join(',')} FROM ${level}`).all()
  return rows.map((r) => ({ ...r, level, project: r.project ?? null, keywords: r.keywords ?? '[]' }))
}

// 与 db.ts projectList 等价（全局标记剔除）
const GLOBAL = new Set(['全局', 'global', 'Global', 'GLOBAL'])
function projectList(p) {
  if (typeof p !== 'string' || p.trim().length === 0) return []
  return p.split(',').map((s) => s.trim()).filter((s) => s.length > 0 && !GLOBAL.has(s))
}

function groupByProject(rows) {
  const byProject = new Map()
  for (const r of rows) {
    const l = projectList(r.project)
    const key = l.length > 0 ? l[0] : ''
    if (!byProject.has(key)) byProject.set(key, [])
    byProject.get(key).push(r)
  }
  for (const l of byProject.values()) l.sort((a, b) => (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]) || (a.created_at - b.created_at))
  return [...byProject.entries()]
    .sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
    .map(([name, rows]) => ({ name, rows }))
}

// windows 快照
const wins = db.prepare('SELECT * FROM windows ORDER BY last_event_time DESC LIMIT 8').all()
console.log('=== windows (top8 by last_event_time) ===')
for (const w of wins) {
  console.log(
    `sid=${w.session_id}  ws=${w.workspace}\n  last_event_time=${w.last_event_time} last_dream_time=${w.last_dream_time} owner=${w.dream_owner} started=${w.dream_started_at} progress=${w.dream_progress_at} idx=${w.dream_group_idx} T=${w.dream_T}`,
  )
}
console.log('\n=== dream_meta ===')
for (const r of db.prepare('SELECT key, typeof(value) AS t, substr(CAST(value AS TEXT),1,120) AS v FROM dream_meta').all()) {
  console.log(`${r.key}  [${r.t}]  ${r.v}`)
}
console.log('\n=== dream_log (last 5) ===')
for (const r of db.prepare('SELECT run_at, summary, changes FROM dream_log ORDER BY id DESC LIMIT 5').all()) {
  console.log(new Date(r.run_at).toISOString(), '|', r.summary, '|', r.changes)
}

const sid = SID ?? wins[0]?.session_id
console.log(`\n=== collectDreamRounds 复现 sid=${sid} rulesReviewDays=${RRD} ===`)
const atomic = []
const topic = []
const now = Date.now()
for (const level of ['project', 'fact', 'lesson', 'rules', 'soul', 'user']) {
  for (const r of list(level)) {
    if (!(r.source_session === sid)) continue
    if (level === 'rules' && RRD > 0 && now - r.updated_at > RRD * 86400000) continue
    atomic.push(r)
  }
}
for (const r of list('topic')) if (r.source_session === sid) topic.push(r)

const rounds = []
if (atomic.length > 0) rounds.push({ kind: 'atomic', groups: groupByProject(atomic) })
rounds.push({ kind: 'topic', groups: groupByProject(topic) })
const projects = new Set()
for (const r of [...atomic, ...topic]) for (const p of projectList(r.project)) projects.add(p)
if (projects.size > 0) rounds.push({ kind: 'project-summary', groups: [], projects: [...projects].sort() })

for (const [i, round] of rounds.entries()) {
  console.log(`-- round ${i + 1}/${rounds.length} kind=${round.kind}`)
  if (round.projects) console.log('   projects=', round.projects.join(' | '))
  for (const g of round.groups) {
    console.log(`   group "${g.name}" n=${g.rows.length}`)
    for (const r of g.rows.slice(0, 6)) console.log(`     - ${r.level} ${r.id} upd=${r.updated_at} src=${r.source_session === sid ? 'SELF' : 'other'} ${String(r.content).replace(/\s+/g, ' ').slice(0, 46)}`)
  }
}
console.log('\n=== 全库 source_session 分布 top5（原子层+topic） ===')
const dist = db.prepare(`SELECT source_session AS s, COUNT(*) AS n FROM fact GROUP BY 1 ORDER BY n DESC LIMIT 5`).all()
console.log(dist)
