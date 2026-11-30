import { DatabaseSync } from "node:sqlite"
const db = new DatabaseSync("D:\\document\\DSH Memory Macro-Regulation System\\.analysis\\tmp\\live2d-memory.db", { readOnly: true })
const now = Date.now()
const rows = db.prepare("select session_id, dream_owner, dream_started_at, dream_progress_at, dream_group_idx, dream_T, last_dream_time, last_event_time from windows where dream_owner is not null").all()
for (const r of rows) {
  const ago = (x) => x == null ? "-" : Math.round((now - x) / 60000) + "min ago"
  console.log(r.session_id.slice(0,16), "owner", r.dream_owner, "started", ago(r.dream_started_at), "progress", ago(r.dream_progress_at), "idx", r.dream_group_idx, "T", r.dream_T ? new Date(r.dream_T).toISOString() : "-")
}
console.log("now", new Date(now).toISOString(), "rows_with_owner", rows.length)
