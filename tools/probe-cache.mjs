/**
 * probe-cache —— 读缓存（B3）的判据 R36
 *
 * 背景：检索前要 `levels.flatMap(lv => db.listSearchable(lv))`，七张表整读一遍，
 * 副本实测 12.66ms/问（SQL 63% + fromRow 37%）。而库在一轮对话里通常一个字都没变。
 *
 * 难点不在「缓存」两个字，在两把失效锁缺一不可：
 *   · PRAGMA data_version —— 只反映**别的连接**的修改，本连接自己写它不变（SQLite 明文规定）
 *   · __mutRev            —— 本连接的结构性写（insert / update / 重连）
 * 而 bumpHit / bumpRead 每问写十次，它们**不能**让缓存失效，否则等于没做。
 *
 * 用法：node tools/probe-cache.mjs
 */
import { existsSync, rmSync } from 'node:fs'
import { MemoryDb } from '../vendor/meow-memory/lib/index.js'

let pass = 0
const fails = []
function ok(id, fn) {
  try {
    fn()
    pass += 1
    console.log(`  ok   ${id}`)
  } catch (err) {
    fails.push(`${id}: ${err.message}`)
    console.log(`  FAIL ${id} — ${err.message}`)
  }
}
const eq = (a, b, w) => {
  if (a !== b) throw new Error(`${w}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)
}
const truthy = (v, w) => {
  if (!v) throw new Error(w)
}

const F = 'E:\\Temp\\probe-cache.db'
for (const ext of ['', '-wal', '-shm']) if (existsSync(F + ext)) rmSync(F + ext)

console.log('probe-cache — B3 读缓存\n')

const db = new MemoryDb(F)
const now = Date.now()
for (let i = 0; i < 200; i += 1) {
  db.insert({
    level: 'fact',
    title: `标题 ${i}`,
    content: `正文内容第 ${i} 条，用来撑出规模。`,
    keywords: ['标签' + i, '共享词'],
    importance: 2,
    created_at: now - i * 1000,
    updated_at: now - i * 1000,
  })
}
console.log(`  铺底：fact ${db.list('fact', { status: 'active' }).length} 条\n`)

// ── R36.1 第二次读走缓存 ──────────────────────────────────────
const timeIt = (fn, rounds = 15) => {
  fn()
  const t = []
  for (let i = 0; i < rounds; i += 1) {
    const t0 = performance.now()
    fn()
    t.push(performance.now() - t0)
  }
  t.sort((a, b) => a - b)
  return t[Math.floor(t.length / 2)]
}
ok('R36.1 第二次 list 明显快于首次（说明命中了缓存）', () => {
  db.list('fact', { status: 'active' })
  const hit = timeIt(() => db.list('fact', { status: 'active' }))
  // 把缓存清掉再量一次「冷读」作对照
  db.__listCache.clear()
  const cold = []
  for (let i = 0; i < 5; i += 1) {
    db.__listCache.clear()
    const t0 = performance.now()
    db.list('fact', { status: 'active' })
    cold.push(performance.now() - t0)
  }
  cold.sort((a, b) => a - b)
  const coldP50 = cold[2]
  if (!(hit < coldP50 * 0.5)) throw new Error(`缓存读 ${hit.toFixed(3)}ms 未明显快于冷读 ${coldP50.toFixed(3)}ms`)
})

// ── R36.2 返回的是副本，调用方改不动缓存 ──────────────────────
ok('R36.2 调用方 push 不会污染缓存', () => {
  const a = db.list('fact', { status: 'active' })
  const n = a.length
  a.push({ id: 'fake' })
  const b = db.list('fact', { status: 'active' })
  eq(b.length, n, '条数')
  truthy(!b.some((r) => r.id === 'fake'), '伪造条目漏进了缓存')
})

// ── R36.3 insert 必须失效 ────────────────────────────────────
ok('R36.3 insert 之后能查到新条目', () => {
  const before = db.list('fact', { status: 'active' }).length
  const row = db.insert({ level: 'fact', content: '刚写进去的一条', keywords: ['新'] })
  const after = db.list('fact', { status: 'active' })
  eq(after.length, before + 1, '条数')
  truthy(after.some((r) => r.id === row.id), '新条目没出现（缓存没失效）')
})

// ── R36.4 update 必须失效 ────────────────────────────────────
ok('R36.4 update 改了 status 之后列表跟着变', () => {
  const row = db.insert({ level: 'fact', content: '待作废的一条' })
  eq(db.list('fact', { status: 'active' }).filter((r) => r.id === row.id).length, 1, '写入后应在 active 里')
  db.update('fact', row.id, { status: 'archived' })
  eq(db.list('fact', { status: 'active' }).filter((r) => r.id === row.id).length, 0, '作废后不该还在 active 里')
})

// ── R36.5 bumpHit 不失效，但计数同步 ────────────────────────
ok('R36.5 bumpHit 就地同步计数而不作废缓存', () => {
  const rows = db.list('fact', { status: 'active' })
  const target = rows[0]
  const revBefore = db.__mutRev
  const hitBefore = target.hit_count
  db.bumpHit('fact', target.id)
  eq(db.__mutRev, revBefore, '__mutRev 不该变（变了说明缓存被整体作废）')
  const again = db.list('fact', { status: 'active' }).find((r) => r.id === target.id)
  eq(again.hit_count, hitBefore + 1, 'hit_count 没同步进缓存')
})

ok('R36.6 bumpRead 同样同步 read_count', () => {
  const target = db.list('fact', { status: 'active' })[1]
  const before = target.read_count
  db.bumpRead('fact', target.id)
  const again = db.list('fact', { status: 'active' }).find((r) => r.id === target.id)
  eq(again.read_count, before + 1, 'read_count 没同步')
})

// ── R36.7 别的连接写 → data_version 变 → 失效 ────────────────
ok('R36.7 另一个连接写入后，本连接能读到（data_version 锁）', () => {
  const other = new MemoryDb(F)
  const before = db.list('fact', { status: 'active' }).length
  other.insert({ level: 'fact', content: '别的连接写的一条' })
  other.db.close()
  const after = db.list('fact', { status: 'active' })
  eq(after.length, before + 1, '条数（本连接没跟着失效）')
})

// ── R36.8 缓存条数有上限 ────────────────────────────────────
ok('R36.8 缓存条目数不超过 32', () => {
  for (let i = 0; i < 60; i += 1) db.list('fact', { status: i % 2 === 0 ? 'active' : 'archived' })
  truthy(db.__listCache.size <= 32, `实际 ${db.__listCache.size}`)
})

// ── R36.9 缓存内容与直读逐字一致（不是「快但错」） ────────────
ok('R36.9 缓存结果与裸 SQL 逐条一致', () => {
  const viaCache = db.list('fact', { status: 'active' }).map((r) => `${r.id}|${r.title ?? ''}|${r.content}|${r.keywords.join(',')}`)
  const raw = db
    .p(`SELECT * FROM fact WHERE status = ? ORDER BY created_at DESC`)
    .all('active')
    .map((r) => {
      const kw = JSON.parse(r.keywords)
      return `${String(r.id)}|${String(r.title ?? '')}|${String(r.content)}|${kw.join(',')}`
    })
  eq(viaCache.length, raw.length, '条数')
  for (let i = 0; i < raw.length; i += 1) if (viaCache[i] !== raw[i]) throw new Error(`第 ${i} 条不一致：${viaCache[i]} ≠ ${raw[i]}`)
})

db.db.close()
for (const ext of ['', '-wal', '-shm']) if (existsSync(F + ext)) rmSync(F + ext)

console.log(`\n${pass} 通过 / ${fails.length} 失败`)
if (fails.length > 0) {
  for (const f of fails) console.log(`  · ${f}`)
  process.exitCode = 1
}
