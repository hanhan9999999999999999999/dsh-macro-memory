#!/usr/bin/env node
// 排序索引（0.36.0 · R48–R51）量尺：`list()` 这类「按状态取、按时间排」的查询，到底还扫不扫全表。
//
// 为什么要有这一支：引擎从 0.3x 到 0.35.x 只在 `memory_revisions` 上建过一把索引，七张 level 表
// 全是裸表。于是 `SELECT * FROM fact WHERE status=? AND project=? ORDER BY created_at DESC` 只能
// `SCAN fact` + `USE TEMP B-TREE FOR ORDER BY`——2,635 条时感觉不到（p95 0.5ms），10,000 条时
// 就是 PLAN-AUDIT 记的 p50 4.42ms / p95 14.71ms。处方是每张表两把复合索引：
//   idx_<level>_status_created  (status, created_at DESC)          —— 只有 status 的取法
//   idx_<level>_status_project  (status, project, created_at DESC)  —— 带 project 的取法（soul/user 没有 project 列）
// 外加 dream_log(run_at DESC)、memory_revisions(memory_id, id DESC)。
//
// 判据的全部意义在于「计划真的换了轴」，不是「某台机器上快了多少」：
//   ① 索引在位（七表 × 1 + 五表 × 1 + dream_log + revisions）；
//   ② `EXPLAIN QUERY PLAN` 里出现 `USING INDEX idx_…`，且**没有** `TEMP B-TREE`；
//   ③ 老库开一次就迁完：把索引全删掉再 open，索引回来、数据一条不少、计划重新走索引；
//   ④ 正确性：有索引与无索引的同数据同查询，返回的 id 序列逐字相同；
//   ⑤ 代价有上界：10,000 条建索引后的库体积增幅 < 60%（实测 +44%）；写放大只作粗护栏（< 3×，
//      见 D10 的说明——它也是计时判据，跨机器的绝对值不可比，上界只防「索引建歪了」）。
// 延迟只作读数（p95 一次是 0.02ms 一次是 0.03ms 都算过），不作判据——计时判据假红的账 0.35.1 刚算过。
// [0.36.4] D10 曾经是 2,000 条 + 1.5× 的比值判据，在 mac runner 上被打穿一次（31.5ms → 64.3ms，2.04×；
// 同代码在 Windows 上是 1.2–1.35×）。改成 10,000 条 + 三次取中位数 + 3× 粗上界：它现在只回答
// 「索引有没有把写入拖成灾难」，不再回答「这台机器上快了多少」。
import { root } from './_root.mjs'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

void root
const GREEN = (s) => `\u001b[32m${s}\u001b[0m`
const RED = (s) => `\u001b[31m${s}\u001b[0m`
let pass = 0
let fail = 0
function check(label, ok, extra) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  } else {
    fail += 1
    console.log(`FAIL  ${label}${extra === undefined ? '' : `  ${extra}`}`)
  }
}

const { MemoryDb } = await import(pathToFileURL(join(root, 'vendor/meow-memory/lib/index.js')).href)
const LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']
const PROJECT_AWARE = ['project', 'fact', 'lesson', 'topic', 'rules']
const N = 10_000
const BASE = Date.UTC(2026, 0, 1)

const tmp = mkdtempSync(join(tmpdir(), 'probe-db-index-'))
const rowsOf = (n, tag = '') => Array.from({ length: n }, (_, i) => ({
  level: 'fact',
  id: `f${tag}${i}`,
  content: `第 ${i} 条：把 src/net/kv_store.ts 里的超时从 3000ms 调到 8000ms，健康检查不再误杀。`,
  status: 'active',
  project: `proj${i % 20}`,
  created_at: BASE + i * 60_000,
  updated_at: BASE + i * 60_000,
}))
const fill = (db, rows) => db.tx(() => { for (const r of rows) db.insert(r) })
const idxNames = (db) => db.db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%'").all().map((r) => r.name)
const planOf = (db, sql, ...args) => db.db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args).map((r) => r.detail).join(' | ')
const dropAllIdx = (db) => { for (const n of idxNames(db)) db.db.exec(`DROP INDEX IF EXISTS ${n}`) }

// ── D1 索引在位
{
  const db = new MemoryDb(join(tmp, 'shape.db'))
  const names = new Set(idxNames(db))
  const missCreated = LEVELS.filter((l) => !names.has(`idx_${l}_status_created`))
  const missProject = PROJECT_AWARE.filter((l) => !names.has(`idx_${l}_status_project`))
  check('D1 七张 level 表都有 (status, created_at DESC) 排序索引', missCreated.length === 0, missCreated.length ? `缺 ${missCreated.join(',')}` : `${LEVELS.length} 把`)
  check('D2 五张带 project 的表另有 (status, project, created_at DESC)；soul/user 不该有（没有那一列）',
    missProject.length === 0 && !names.has('idx_soul_status_project') && !names.has('idx_user_status_project'),
    missProject.length ? `缺 ${missProject.join(',')}` : `${PROJECT_AWARE.length} 把`)
  check('D3 dream_log(run_at DESC) 与 memory_revisions(memory_id, id DESC) 在位，旧的单列 memory_id 索引已退场',
    names.has('idx_dream_log_run_at') && names.has('memory_revisions_memory_id_id') && !names.has('memory_revisions_memory_id'),
    `dream_log ${names.has('idx_dream_log_run_at') ? '有' : '缺'} / revisions 复合 ${names.has('memory_revisions_memory_id_id') ? '有' : '缺'} / 单列 ${names.has('memory_revisions_memory_id') ? '还在' : '已删'}`)
  db.close()
}

// ── D4–D6 计划换轴：真查询、真数据
{
  const db = new MemoryDb(join(tmp, 'plan.db'))
  fill(db, rowsOf(N))
  const p1 = planOf(db, 'SELECT * FROM fact WHERE status=? ORDER BY created_at DESC', 'active')
  const p2 = planOf(db, 'SELECT * FROM fact WHERE status=? AND project=? ORDER BY created_at DESC', 'active', 'proj3')
  const p3 = planOf(db, 'SELECT run_at, summary FROM dream_log ORDER BY run_at DESC LIMIT 5')
  check('D4 只有 status 的取法走 idx_fact_status_created，且不再进临时 B 树排序',
    p1.includes('idx_fact_status_created') && !p1.includes('TEMP B-TREE'), p1)
  check('D5 带 project 的取法走 idx_fact_status_project，且不再进临时 B 树排序',
    p2.includes('idx_fact_status_project') && !p2.includes('TEMP B-TREE'), p2)
  check('D6 dream_log 取最近几条走 idx_dream_log_run_at，不再全表扫 + 排序',
    p3.includes('idx_dream_log_run_at') && !p3.includes('TEMP B-TREE'), p3)

  // ── D7 延迟只作读数
  const timeOf = (sql, args) => {
    const st = db.db.prepare(sql)
    const xs = []
    for (let i = 0; i < 300; i++) {
      const t = performance.now()
      st.all(...args)
      xs.push(performance.now() - t)
    }
    xs.sort((a, b) => a - b)
    return { p50: +xs[150].toFixed(3), p95: +xs[285].toFixed(3) }
  }
  const created = timeOf('SELECT * FROM fact WHERE status=? ORDER BY created_at DESC LIMIT 10', ['active'])
  const byProject = timeOf('SELECT * FROM fact WHERE status=? AND project=? ORDER BY created_at DESC LIMIT 10', ['active', 'proj3'])
  check(`D7 ${N.toLocaleString('en-US')} 条下两种排序取法的 p95 都在 8ms 以内（绝对上界很宽，只防退化）`,
    created.p95 < 8 && byProject.p95 < 8,
    `status p50 ${created.p50}ms / p95 ${created.p95}ms · status+project p50 ${byProject.p50}ms / p95 ${byProject.p95}ms`)
  db.close()
}

// ── D8 老库升级：索引全删 → 重开 → 索引回来、数据不丢、计划重新走索引
{
  const file = join(tmp, 'legacy.db')
  const a = new MemoryDb(file)
  fill(a, rowsOf(500, 'L'))
  dropAllIdx(a)
  const before = a.db.prepare('SELECT COUNT(1) c FROM fact').get().c
  const planBefore = planOf(a, 'SELECT * FROM fact WHERE status=? ORDER BY created_at DESC', 'active')
  a.close()
  const b = new MemoryDb(file)
  const names = new Set(idxNames(b))
  const planAfter = planOf(b, 'SELECT * FROM fact WHERE status=? ORDER BY created_at DESC', 'active')
  const after = b.db.prepare('SELECT COUNT(1) c FROM fact').get().c
  check('D8 老库（索引被删）开一次就补齐：数据不丢、索引全回来、计划重新走索引',
    before === 500 && after === 500 && planBefore.includes('TEMP B-TREE') && !planAfter.includes('TEMP B-TREE')
    && names.has('idx_fact_status_created') && names.has('idx_fact_status_project') && names.has('idx_dream_log_run_at'),
    `${before} → ${after} 行 · 迁移前 ${planBefore.split(' | ')[0]} · 迁移后 ${planAfter.split(' | ')[0]}`)
  b.close()
}

// ── D9 正确性：有索引与无索引必须返回同一串 id
{
  const rows = rowsOf(2000, 'C')
  const withIdx = new MemoryDb(join(tmp, 'with.db'))
  fill(withIdx, rows)
  const without = new MemoryDb(join(tmp, 'without.db'))
  fill(without, rows)
  dropAllIdx(without)
  const idStr = (db) => db.list('fact', { status: 'active' }).map((r) => r.id).join(',')
  const a = idStr(withIdx)
  const b = idStr(without)
  const c = idStr(without)
  check('D9 list() 有索引与无索引返回同一串 id（逐字相同，跑两次也一样）', a === b && b === c && a.length > 0,
    `${a.split(',').length} 行 · ${a === b ? '逐字相同' : '不一致！'}`)
  withIdx.close()
  without.close()
}

// ── D10/D11 代价有上界：写放大与体积
{
  const rows = rowsOf(N, 'W')
  // 每次换一个文件名，close 之后再量体积（WAL 落完才算数）。
  // 三次取中位数——单次计时在 CI runner 上能抖出 2×，中位数才代表这台机器的常态。
  const costOf = (dropIdx) => {
    const xs = []
    let size = 0
    for (let i = 0; i < 3; i += 1) {
      const p = join(tmp, `w-${dropIdx ? 'no' : 'yes'}-${i}.db`)
      const db = new MemoryDb(p)
      if (dropIdx) dropAllIdx(db)
      const t = performance.now()
      fill(db, rows)
      xs.push(performance.now() - t)
      db.close()
      size = statSync(p).size
    }
    xs.sort((a, b) => a - b)
    return { ms: xs[1], size }
  }
  const withIdx = costOf(false)
  const without = costOf(true)
  const amp = withIdx.ms / without.ms
  const grow = withIdx.size / without.size - 1
  check('D10 10,000 条批量写的写放大 < 3×（粗护栏：这台机器 1.2–2.0× 都算正常，3× 才说明索引建歪了）', amp < 3,
    `${without.ms.toFixed(0)}ms → ${withIdx.ms.toFixed(0)}ms（${amp.toFixed(2)}×）`)
  check('D11 建完索引后库体积增幅 < 60%（PLAN 原估 15% 太乐观：两把复合索引的键约占行体积四成，实测 10,000 条 +44%）', grow < 0.6,
    `${(without.size / 1024).toFixed(0)}KB → ${(withIdx.size / 1024).toFixed(0)}KB（+${(grow * 100).toFixed(1)}%）`)
}

rmSync(tmp, { recursive: true, force: true })
console.log(fail === 0 ? GREEN(`\nALL PASS  ${pass}/${pass + fail}`) : RED(`\nFAILED  ${fail}/${pass + fail}`))
process.exit(fail === 0 ? 0 : 1)
