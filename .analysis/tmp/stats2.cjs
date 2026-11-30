const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db", { readOnly: true });
const out = [];
for (const t of ["soul","user","project","fact","lesson","topic","rules"]) {
  const r = db.prepare(`select count(*) n, sum(status='active') a, sum(status='archived') ar, sum(status='stale') s, sum(importance) imp, sum(hit_count) hc from ${t}`).get();
  out.push(`${t}: n=${r.n} active=${r.a??0} archived=${r.ar??0} stale=${r.s??0} impSum=${r.imp??0} hitSum=${r.hc??0}`);
}
const kw = db.prepare("select keywords from lesson").all().map(r=>{try{return JSON.parse(r.keywords).length}catch{return -1}});
out.push(`lesson keywords/len avg=${(kw.reduce((a,b)=>a+b,0)/kw.length).toFixed(1)} min=${Math.min(...kw)} max=${Math.max(...kw)}`);
out.push(`windows rows=${db.prepare("select count(*) n from windows").get().n}`);
out.push(`dream_meta=${JSON.stringify(db.prepare("select key,value from dream_meta").all())}`);
out.push(`id sample=${db.prepare("select id from fact limit 2").all().map(r=>r.id).join(",")}`);
console.log(out.join("\n"));
