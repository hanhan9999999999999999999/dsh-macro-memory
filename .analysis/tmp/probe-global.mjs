import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync('D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-db\\memory.db', { readOnly: true })
const LEVELS = ['project', 'topic', 'fact', 'lesson', 'rules', 'soul', 'user']
for (const lv of LEVELS) {
  const rs = db.prepare(`SELECT id, project FROM ${lv} WHERE project LIKE '%全局%'`).all()
  const multi = rs.filter((r) => String(r.project).includes(','))
  if (rs.length) console.log(lv, 'total 全局 rows=', rs.length, ' multi=', multi.length, JSON.stringify(multi.map((r) => r.project).slice(0, 8)))
}
console.log('--- 多值 project 总体分布 ---')
for (const lv of LEVELS) {
  const rs = db.prepare(`SELECT project FROM ${lv} WHERE project LIKE '%,%'`).all()
  if (rs.length) console.log(lv, JSON.stringify(rs.map((r) => r.project).slice(0, 10)))
}
