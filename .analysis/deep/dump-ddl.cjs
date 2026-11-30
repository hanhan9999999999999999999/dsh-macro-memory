const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("D:/document/DSH Memory Macro-Regulation System/.analysis/tmp/probe/memory.db", { readOnly: true });
for (const r of db.prepare("select type,name,sql from sqlite_master order by type desc, name").all()) {
  console.log("### " + r.type + " " + r.name);
  console.log(r.sql ?? "(null)");
}
console.log("### journal_mode:", db.prepare("pragma journal_mode").get());
console.log("### synchronous:", db.prepare("pragma synchronous").get());
console.log("### foreign_keys:", db.prepare("pragma foreign_keys").get());
console.log("### user_version:", db.prepare("pragma user_version").get());
