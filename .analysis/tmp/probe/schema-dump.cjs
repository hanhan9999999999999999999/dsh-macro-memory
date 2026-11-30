const { DatabaseSync } = require('node:sqlite')
const db = new DatabaseSync('D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\probe\\memory.db')
const master = db.prepare("select type,name,tbl_name,sql from sqlite_master order by type,name").all()
for (const m of master) {
  let n = '?'
  try { n = db.prepare(`select count(*) c from "${m.name}"`).get().c } catch {}
  console.log(`\n### ${m.type} ${m.name} rows=${n}`)
  console.log(m.sql)
}
console.log('\n--- pragmas')
for (const p of ['page_size','page_count','freelist_count','journal_mode','user_version','encoding','auto_vacuum']) {
  try { console.log(p, JSON.stringify(db.prepare(`pragma ${p}`).get())) } catch (e) { console.log(p, 'ERR', e.message) }
}
