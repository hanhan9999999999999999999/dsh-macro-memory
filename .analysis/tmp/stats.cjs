const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db", { readOnly: true });
const L = ["soul","user","project","fact","lesson","topic","rules"];
console.log("level\trows\tactive\tarchived\tstale");
for (const t of L) {
  const r = db.prepare(`select count(*) n, sum(status='active') a, sum(status='archived') ar, sum(status='stale') s from ${t}`).get();
  console.log(`${t}\t${r.n}\t${r.a??0}\t${r.ar??0}\t${r.s??0}`);
}
console.log("\nid samples:", db.prepare("select id from fact limit 3").all().map(r=>r.id).join(" | "));
console.log("\nimportance dist (fact/lesson/project):");
for (const t of ["fact","lesson","project","topic"]) {
  console.log(t, db.prepare(`select importance, count(*) c from ${t} group by importance order by importance`).all().map(r=>`${r.importance}:${r.c}`).join(" "));
}
console.log("\nkeywords len dist (fact/lesson):");
for (const t of ["fact","lesson"]) {
  const rows = db.prepare(`select keywords from ${t}`).all();
  const dist = {};
  for (const r of rows) { let k=0; try { k = JSON.parse(r.keywords).length } catch {} dist[k]=(dist[k]||0)+1 }
  console.log(t, JSON.stringify(dist));
}
console.log("\nwindows:", JSON.stringify(db.prepare("select * from windows").all(), null, 0));
console.log("\ndream_meta:", JSON.stringify(db.prepare("select * from dream_meta").all()));
console.log("\ndream_log last2:", JSON.stringify(db.prepare("select id,run_at,note,substr(summary,1,80) s,substr(changes,1,80) c from dream_log order by id desc limit 2").all()));
