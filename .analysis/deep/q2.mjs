import { DatabaseSync } from "node:sqlite"
const db = new DatabaseSync("D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db", { readOnly: true })
const row = db.prepare("select key, value from dream_meta where key like 'dreamplan:%'").get()
const plan = JSON.parse(row.value)
console.log("plan bytes", row.value.length, "rounds", plan.length)
for (const r of plan) {
  const gs = r.groups.map(g => `${g.name||"<none>"}:${g.rows.length}`)
  console.log(" round", r.kind, "groups", r.groups.length, "rows", r.groups.reduce((a,g)=>a+g.rows.length,0))
  console.log("   ", gs.join(" | "))
  const sample = r.groups[0]?.rows[0]
  if (sample) console.log("    sample keys:", Object.keys(sample).join(","), "| id", sample.id, "| level?", sample.level ?? "-", "| status", sample.status ?? "-")
  console.log("    round keys:", Object.keys(r).join(","))
}
