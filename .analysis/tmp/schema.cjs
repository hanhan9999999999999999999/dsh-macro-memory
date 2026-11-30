const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db");
const master = db.prepare("select type,name,sql from sqlite_master where type in ('table','index','trigger') order by type,name").all();
for (const m of master) {
  if (m.type === 'table') {
    let n = '?';
    try { n = db.prepare(`select count(*) c from "${m.name}"`).get().c; } catch {}
    console.log(`\n--- TABLE ${m.name} rows=${n}`);
    console.log(m.sql);
  } else {
    console.log(`\n--- ${m.type.toUpperCase()} ${m.name}`);
    console.log((m.sql||'').replace(/\s+/g,' ').slice(0,300));
  }
}
