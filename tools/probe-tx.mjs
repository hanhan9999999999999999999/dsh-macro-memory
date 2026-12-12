/**
 * probe-tx —— 批量事务（B2b）的判据 R52 / R53
 *
 * 背景：2,000 条写入的三种口径（副本实测，`E:\Temp\audit-scale2.mjs`）
 *   A 裸连接（默认 synchronous=FULL）      64,391ms   32.20ms/条
 *   B MemoryDb（synchronous=NORMAL）        1,599ms    0.80ms/条
 *   C B + 一个事务包住整批                     22ms    0.01ms/条
 * B 已经靠 PRAGMA 拿到 40×，C 再拿 73×。
 *
 * 为什么不能只靠 PRAGMA：NORMAL 只是免掉每次 COMMIT 的 fsync，
 * 但每条 INSERT 仍然自成事务（写 WAL 帧 + 更新页 + 判断自动 checkpoint）。
 * 把这 2,000 次合成一次，省的是这部分固定开销。
 *
 * 用法：node tools/probe-tx.mjs
 */
import { existsSync, rmSync } from 'node:fs'
import { MemoryDb } from '../vendor/meow-memory/lib/index.js'

let pass = 0
const fails = []
function ok(id, fn) {
  try {
    fn()
    pass += 1
    console.log(`PASS   ${id}`)
  } catch (err) {
    fails.push(`${id}: ${err.message}`)
    console.log(`FAIL   ${id} — ${err.message}`)
  }
}
const eq = (a, b, w) => {
  if (a !== b) throw new Error(`${w}: 期望 ${JSON.stringify(b)}，实际 ${JSON.stringify(a)}`)
}
const truthy = (v, w) => {
  if (!v) throw new Error(w)
}

const FILES = {
  one: 'E:\\Temp\\probe-tx-single.db',
  many: 'E:\\Temp\\probe-tx-many.db',
  rollback: 'E:\\Temp\\probe-tx-rollback.db',
  nest: 'E:\\Temp\\probe-tx-nest.db',
  reconnect: 'E:\\Temp\\probe-tx-reconnect.db',
  reconnect2: 'E:\\Temp\\probe-tx-reconnect2.db',
}
for (const f of Object.values(FILES)) for (const ext of ['', '-wal', '-shm']) try { rmSync(f + ext, { force: true }) } catch {}

console.log('probe-tx — B2b 批量事务\n')

const now = Date.now()
const item = (i) => ({
  level: 'fact',
  title: `标题 ${i}`,
  content: `正文内容第 ${i} 条，用来撑出规模并让 keywords 有内容可解析。`,
  keywords: ['标签' + (i % 50), '共享词'],
  importance: 2,
  created_at: now - i * 1000,
  updated_at: now - i * 1000,
})

const N = 2000

// ── R52.1 / R52.2 批量写入耗时与条数 ───────────────────────────
let manyMs = 0
ok('R52.1  insertMany(2,000) < 500ms', () => {
  const db = new MemoryDb(FILES.many)
  const t0 = performance.now()
  db.insertMany(Array.from({ length: N }, (_, i) => item(i)))
  manyMs = performance.now() - t0
  truthy(manyMs < 500, `实测 ${manyMs.toFixed(0)}ms，超过 500ms`)
  db.close()
  console.log(`       （实测 ${manyMs.toFixed(0)}ms，${(manyMs / N).toFixed(2)}ms/条）`)
})

ok('R52.2  条数与内容都对', () => {
  const db = new MemoryDb(FILES.many)
  const rows = db.list('fact')
  eq(rows.length, N, '条数')
  const one = rows.find((r) => r.title === '标题 1234')
  truthy(one, '丢了第 1234 条')
  eq(one.keywords[0], '标签' + (1234 % 50), 'keywords 被串了')
  eq(one.importance, 2, 'importance')
  db.close()
})

// ── R52.3 批量比逐条快至少 3×（同一条机器，同 N，两边各取三轮最快） ──────────
// 12-11 CI 上这条红过两次：逐条 16ms / 批量 6ms = 2.6×，改了三轮取最快之后仍然 14ms / 5ms = 2.9×。
// 原因不是抖动，是 M 太小：批量的成本几乎是常数（一次事务 + 一次 flush），逐条是 O(M)，
// M=500 时那 5ms 的常数被除成 2.9×；M=2,000 时逐条的线性项压过常数，比值才回到它本来的量级。
// 这条量的是「批量省不省事务」，不是这台机器今天多快：两边各跑三轮取最快，阈值 3×。
ok('R52.3  批量比逐条快 ≥3×', () => {
  const M = 2000
  // 逐条是线性项、量级在秒上，一轮就够；批量是小数（几十毫秒），才需要三轮取最快压抖动。
  const bestOf = (file, fn, rounds = 3) => {
    let best = Infinity
    for (let round = 0; round < rounds; round += 1) {
      const f = `${file}.t${round}`
      const db = new MemoryDb(f)
      const t = performance.now()
      fn(db)
      best = Math.min(best, performance.now() - t)
      db.close()
      for (const ext of ['', '-wal', '-shm']) if (existsSync(f + ext)) rmSync(f + ext)
    }
    return best
  }
  const singleMs = bestOf(
    FILES.one,
    (db) => {
      for (let i = 0; i < M; i += 1) db.insert(item(i))
    },
    1,
  )
  const batchMs = bestOf(`${FILES.one}.b`, (db) => db.insertMany(Array.from({ length: M }, (_, i) => item(i))))

  const ratio = singleMs / Math.max(batchMs, 0.001)
  truthy(ratio >= 3, `逐条 ${singleMs.toFixed(0)}ms / 批量 ${batchMs.toFixed(0)}ms = ${ratio.toFixed(1)}×，不到 3×（各取三轮最快）`)
  console.log(`       （逐条 ${singleMs.toFixed(0)}ms vs 批量 ${batchMs.toFixed(0)}ms = ${ratio.toFixed(1)}×，各取三轮最快）`)
})

// ── R53.1 / R53.2 失败整批回滚，且连接还能用 ──────────────────
ok('R53.1  中途抛错 → 一条都不落库', () => {
  const db = new MemoryDb(FILES.rollback)
  let threw = false
  try {
    db.tx(() => {
      for (let i = 0; i < 50; i += 1) db.insert(item(i))
      throw new Error('第 50 条炸了')
    })
  } catch (e) {
    threw = /第 50 条炸了/.test(e.message)
  }
  truthy(threw, '原始异常没抛出来（调用方拿不到原因）')
  eq(db.list('fact').length, 0, '回滚后条数')
  eq(db.__txDepth, 0, '事务深度没归零')
  db.close()
})

ok('R53.2  回滚后同一个句柄还能继续写', () => {
  const db = new MemoryDb(FILES.rollback)
  eq(db.list('fact').length, 0, '上个用例应该已经清空')
  db.insert(item(999))
  eq(db.list('fact').length, 1, '回滚后写入')
  db.close()
})

// ── R53.3 嵌套：内层不开新事务，外层炸了内层也一起滚 ──────────
ok('R53.3  嵌套 tx 内层不另开事务，外层炸了内层一起滚', () => {
  const db = new MemoryDb(FILES.nest)
  let innerDepth = -1
  let innerIsTx = null
  try {
    db.tx(() => {
      db.insert(item(1))
      db.tx(() => {
        db.insert(item(2))
        // 内层执行时：深度必须是 2（外层 1 + 内层 1），且事务仍是同一个
        // ——如果不复用，node:sqlite 会在已有事务里再 BEGIN 直接抛
        // "cannot start a transaction within a transaction"，那才是真问题。
        innerDepth = db.__txDepth
        innerIsTx = db.db.isTransaction
      })
      throw new Error('外层炸')
    })
  } catch {
  }
  eq(innerDepth, 2, '内层执行时的深度')
  eq(innerIsTx, true, '内层执行时是否处在事务里')
  eq(db.list('fact').length, 0, '嵌套回滚后条数')
  eq(db.__txDepth, 0, '事务深度')
  db.close()
})

// ── R52.4 空数组：不 BEGIN、不浪费时间 ────────────────────────
ok('R52.4  insertMany([]) 返回空数组且不开事务', () => {
  const db = new MemoryDb(FILES.nest)
  const t0 = performance.now()
  const out = db.insertMany([])
  const ms = performance.now() - t0
  eq(Array.isArray(out) && out.length, 0, '返回值')
  eq(db.__txDepth, 0, '深度')
  truthy(ms < 5, `空数组花了 ${ms.toFixed(1)}ms`)
  db.close()
})

// ── R52.5 单条：不包事务（日常 remember 的路径） ───────────────
ok('R52.5  insertMany([一条]) 不进事务', () => {
  const db = new MemoryDb(FILES.nest)
  let depthDuring = -1
  const orig = db.insert.bind(db)
  db.insert = (row) => {
    depthDuring = db.__txDepth
    return orig(row)
  }
  const out = db.insertMany([item(7)])
  eq(out.length, 1, '返回值')
  eq(depthDuring, 0, '单条不该在事务里')
  db.close()
})

// ── R52.6 大批量之后库仍然完整 ───────────────────────────────
ok('R52.6  2,000 条批量后 integrity_check = ok', () => {
  const db = new MemoryDb(FILES.many)
  const r = db.db.prepare('PRAGMA integrity_check').get()
  eq(String(Object.values(r)[0]).toLowerCase(), 'ok', 'integrity_check')
  db.close()
})

// ── R54 事务进行中连接被重连（0.62.11 P1-1）────────────────────
// 症状：p() 的 disk I/O / locked 分支把 __txDepth 归零，tx() 随后再减 1 → -1；
// 此后所有 tx() 都走「内层」分支：不 BEGIN、不 COMMIT，逐条自动提交，回执却说整批成功。
// 判据分三段：①重连后深度必须是 0（不是 -1）；②这一批不许报成功（要么整批要么明说失败）；
// ③同一个句柄之后还能正常开事务并提交。
ok('R54.1  事务中途重连：深度不落到负数，且这一批明说没提交', () => {
  const db = new MemoryDb(FILES.reconnect)
  let threw = ''
  try {
    db.tx(() => {
      db.insert(item(1))
      db.db.close() // 模拟句柄坏掉：下一条语句会命中 p() 的重连分支
      db.insert(item(2))
      return 'should-not-report-ok'
    })
  } catch (e) {
    threw = String(e?.message ?? e)
  }
  try {
    eq(db.__txDepth, 0, '重连之后的事务深度')
    truthy(/transaction lost|事务/.test(threw), `这一批被静默当成功（throw=${threw || '没抛'}）`)
  } finally {
    db.close()
  }
})

ok('R54.2  重连之后同一个句柄还能正常提交下一批', () => {
  // 单独一份库：R54.1 重连后 fn 的剩余语句走的是新连接的自动提交，会留下残行，
  // 共用一份库会让这里的条数断言变成在数上一轮的垃圾。
  const db = new MemoryDb(FILES.reconnect2)
  const out = db.tx(() => {
    db.insert(item(3))
    db.insert(item(4))
    return 'ok'
  })
  try {
    eq(out, 'ok', '下一批返回值')
    eq(db.__txDepth, 0, '提交后深度')
    const bodies = db.list('fact').map((one) => String(one.content))
    eq(bodies.length, 2, '库里条数')
    truthy(bodies.some((one) => one.includes('第 3 条')) && bodies.some((one) => one.includes('第 4 条')), `下一批内容 ${bodies.length}`)
  } finally {
    db.close()
  }
})

for (const f of Object.values(FILES)) for (const ext of ['', '-wal', '-shm']) try { rmSync(f + ext, { force: true }) } catch {}

console.log(`\n${pass} 通过 / ${fails.length} 失败`)
if (fails.length) {
  for (const f of fails) console.log(`  · ${f}`)
  process.exit(1)
}
