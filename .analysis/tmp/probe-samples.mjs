import { DatabaseSync } from 'node:sqlite'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const WS = 'D:\\document\\DSH Live2D'
const DB = 'D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-db\\memory.db'
const SID = 'session-2dc4c379-7399-4da2-9717-ac800942b8e2'
const db = new DatabaseSync(DB, { readOnly: true })

console.log('== windows ==')
console.log(JSON.stringify(db.prepare('SELECT * FROM windows').all(), null, 0))
console.log('== dream_meta keys ==')
console.log(JSON.stringify(db.prepare("SELECT key, typeof(value) AS t, length(CAST(value AS TEXT)) AS n FROM dream_meta").all()))
console.log('== dream_log last 6 ==')
for (const r of db.prepare('SELECT id, run_at, summary, changes FROM dream_log ORDER BY id DESC LIMIT 6').all()) {
  console.log(r.id, new Date(r.run_at).toISOString(), r.summary, r.changes)
}

// 复算 collectDreamRounds（等价实现：readSeen ∪ readWritten + source_session）
const sf = join(WS, '.dsh-meow', 'sessions', SID + '.json')
console.log('== sessions file exists ==', existsSync(sf), sf)
let seen = new Set()
let written = []
if (existsSync(sf)) {
  const j = JSON.parse(readFileSync(sf, 'utf8'))
  console.log('seen keys=', Object.keys(j).join(','))
  console.log('counts: injected=', (j.injected || []).length, 'searched=', (j.searched || []).length, 'accessed=', (j.accessed || []).length, 'written=', (j.written || []).length, 'projectsQueried=', (j.projectsQueried || []).length)
  seen = new Set([...(j.injected || []), ...(j.searched || []), ...(j.accessed || []), ...(j.written || [])])
}
const LEVELS = ['project', 'topic', 'fact', 'lesson', 'rules', 'soul', 'user']
const rows = {}
for (const lv of LEVELS) {
  rows[lv] = db.prepare('SELECT * FROM ' + lv).all().map((r) => ({ ...r, level: lv }))
}
const pick = (levels) => {
  const out = []
  for (const lv of levels) for (const r of rows[lv]) if (r.source_session === SID || seen.has(r.id)) out.push(r)
  return out
}
const atomic = pick(['project', 'fact', 'lesson', 'rules', 'soul', 'user'])
const topic = pick(['topic'])
const srcOf = (arr) => {
  const m = { own: 0, seen: 0 }
  for (const r of arr) (r.source_session === SID ? m.own++ : m.seen++)
  return m
}
console.log('== atomic total ==', atomic.length, JSON.stringify(srcOf(atomic)))
console.log('== topic total ==', topic.length, JSON.stringify(srcOf(topic)))
const grp = (arr) => {
  const m = new Map()
  for (const r of arr) {
    const k = r.project && !/^(全局|global|null)$/i.test(String(r.project).trim()) ? String(r.project).split(',')[0].trim() : ''
    m.set(k, (m.get(k) || 0) + 1)
  }
  return [...m.entries()].sort((a, b) => (a[0] === '' ? 1 : b[0] === '' ? -1 : a[0].localeCompare(b[0])))
}
console.log('== atomic groups ==', JSON.stringify(grp(atomic)))
console.log('== topic groups ==', JSON.stringify(grp(topic)))
const projs = new Set()
for (const r of [...atomic, ...topic]) {
  const p = String(r.project || '').trim()
  if (!p || /^(全局|global)$/i.test(p)) continue
  for (const x of p.split(',').map((s) => s.trim()).filter(Boolean)) projs.add(x)
}
console.log('== projects ==', JSON.stringify([...projs].sort()))
console.log('== rules filter ==')
const now = Date.now()
for (const r of rows.rules) {
  const inScope = r.source_session === SID || seen.has(r.id)
  console.log(r.id, 'inScope=', inScope, 'ageDays=', ((now - r.updated_at) / 864e5).toFixed(1), 'importance=', r.importance, 'project=', r.project, 'title=', String(r.title || '').slice(0, 30))
}
console.log('== level counts (all rows) ==', LEVELS.map((l) => l + '=' + rows[l].length).join(' '))
