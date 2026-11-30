import { DatabaseSync } from 'node:sqlite'
import { writeFileSync } from 'node:fs'

const DB = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db'
const db = new DatabaseSync(DB, { readOnly: true })
const out = {}
const tables = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules', 'windows', 'dream_log', 'dream_meta', 'dream_skip']
out.counts = {}
for (const t of tables) {
  try { out.counts[t] = db.prepare(`select count(*) c from ${t}`).get().c } catch (e) { out.counts[t] = 'ERR:' + e.message }
}
// status 分布
out.status = {}
for (const t of ['user', 'project', 'fact', 'lesson', 'topic', 'rules']) {
  out.status[t] = db.prepare(`select status s, count(*) c from ${t} group by status`).all()
}
// importance 分布
out.importance = {}
for (const t of ['project', 'fact', 'lesson', 'topic', 'rules']) {
  out.importance[t] = db.prepare(`select importance i, count(*) c from ${t} group by importance order by i`).all()
}
// project 分布
out.projects = db.prepare(`select project p, count(*) c from project group by project order by c desc limit 12`).all()
out.lessonProject = db.prepare(`select coalesce(project,'<null>') p, count(*) c from lesson group by p order by c desc limit 12`).all()
// 正文长度
out.len = {}
for (const t of ['user', 'fact', 'lesson', 'topic', 'project', 'rules']) {
  out.len[t] = db.prepare(`select min(length(content)) mn, round(avg(length(content))) av, max(length(content)) mx, sum(length(content)) tot from ${t}`).get()
}
// keywords 情况
out.kw = {}
for (const t of ['fact', 'lesson', 'topic', 'project', 'user', 'rules']) {
  out.kw[t] = db.prepare(`select sum(case when keywords is null or keywords='' or keywords='[]' then 1 else 0 end) empty, count(*) total from ${t}`).get()
}
// 时间跨度
out.span = db.prepare(`select min(created_at) mn, max(created_at) mx, min(updated_at) umin, max(updated_at) umax from lesson`).get()
// dream_log 全量（数量少）
out.dreamLog = db.prepare(`select run_at, summary, note, length(changes) clen from dream_log order by run_at`).all()
// windows 全量（字段少）
out.windows = db.prepare(`select session_id, substr(workspace, -40) ws, last_event_time, last_dream_time, dream_owner, dream_group_idx from windows`).all()
// dream_meta
out.dreamMeta = db.prepare(`select key, value, typeof(value) t from dream_meta`).all()
// 每表体积估算
out.size = db.prepare(`select name, sum(pgsize) bytes from dbstat group by name order by bytes desc`).all?.() ?? 'no dbstat'

writeFileSync('D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\deep\\stats.json', JSON.stringify(out, null, 1))
console.log('written')
