import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-db\\memory.db', { readOnly: true })
const r = db.prepare("SELECT key, length(CAST(value AS TEXT)) AS n FROM dream_meta WHERE key LIKE 'dreamplan:%'").all()
console.log('dreamplan rows:', JSON.stringify(r))
const v = db.prepare("SELECT CAST(value AS TEXT) AS v FROM dream_meta WHERE key LIKE 'dreamplan:%'").get()
if (v) {
  const plan = JSON.parse(v.v)
  console.log('rounds=', plan.length, 'kinds=', plan.map((x) => x.kind).join(','))
  console.log('r1 groups=', plan[0].groups.map((g) => g.name + ':' + g.rows.length).join(' | '))
  console.log('r2 groups=', plan[1].groups.map((g) => g.name + ':' + g.rows.length).join(' | '))
  console.log('r3 projects=', (plan[2] && plan[2].projects || []).join(' | '))
  console.log('row keys=', Object.keys(plan[0].groups[0].rows[0]).join(','))
  console.log('row0=', JSON.stringify(plan[0].groups[0].rows[0]).slice(0, 400))
  const bytes = Buffer.byteLength(v.v, 'utf8')
  console.log('plan bytes=', bytes)
}
