import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const originalHome = process.env.DSH_HOME
const home = mkdtempSync(join(tmpdir(), 'probe-nebula-ledger-'))
const freshHome = mkdtempSync(join(tmpdir(), 'probe-nebula-ledger-fresh-'))
process.env.DSH_HOME = home
let passed = 0
let failed = 0
function check(label, ok, detail) {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`)
  }
}
const keysOf = (obj) => Object.keys(obj)
const has = (obj, key) => Object.hasOwn(obj, key)

try {
  const L = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/ledger.js')).href)
  const ids = Array.from({ length: 2500 }, (_, i) => 'p654-' + String(i).padStart(4, '0'))
  const first = ids[0]
  const boundary = 'p654-0500'
  const nextOut = 'p654-0501'
  const newest = ids[2499]
  const fileOf = (sid) => join(home, 'memory-nebula', 'injected', sid + '.json')

  check('P654a 2500 个 uid 的标记回执仍是 2500', L.markSeen('wide', ids, 'external:probe').marked === 2500)
  let wide = L.readLedger('wide')
  check('P654b 单批超限后 injected 只留最近 2000 条，边界 0500..2499', wide.injected.length === 2000 && wide.injected[0] === boundary && wide.injected.at(-1) === newest, `${wide.injected.length}/${wide.injected[0]}/${wide.injected.at(-1)}`)
  check('P654c seen 同样只留 2000 条且只含保留窗口', keysOf(wide.seen).length === 2000 && !has(wide.seen, first) && has(wide.seen, boundary) && has(wide.seen, newest), `${keysOf(wide.seen).length}`)
  check('P654d external 同样只留 2000 条且只含保留窗口', keysOf(wide.external).length === 2000 && !has(wide.external, first) && has(wide.external, boundary) && has(wide.external, newest), `${keysOf(wide.external).length}`)
  const diskWide = JSON.parse(readFileSync(fileOf('wide'), 'utf8'))
  check('P654e 落盘文件的 seen/external 不是只在读时裁掉', keysOf(diskWide.seen).length === 2000 && keysOf(diskWide.external).length === 2000 && diskWide.injected.length === 2000, `${keysOf(diskWide.seen).length}/${keysOf(diskWide.external).length}/${diskWide.injected.length}`)
  let seenWide = L.seenSet('wide')
  check('P654f 超出保留窗口的旧 uid 不再被 seenSet 当成已见', !seenWide.has(first) && !seenWide.has('p654-0499') && seenWide.has(boundary) && seenWide.has(newest), `${seenWide.size}`)

  check('P654g 重新标记被淘汰的 uid 返回 1 条并把它移回最近位置', L.markSeen('wide', [first], 'nebula:tool').marked === 1)
  wide = L.readLedger('wide')
  check('P654h 回写后仍 2000 条，新近的 first 在尾部，边界 0500 被淘汰', wide.injected.length === 2000 && wide.injected.at(-1) === first && wide.injected.includes(first) && !wide.injected.includes(boundary), `${wide.injected.length}/${wide.injected.at(-1)}`)
  check('P654i seen 与注入列表同一保留窗口，0500 已淘汰', keysOf(wide.seen).length === 2000 && has(wide.seen, first) && !has(wide.seen, boundary))
  check('P654j external 不越过全局保留窗口，旧 first 与被挤出的边界 0500 都不再命中', keysOf(wide.external).length <= 2000 && !has(wide.external, first) && !has(wide.external, boundary) && has(wide.external, newest), `${keysOf(wide.external).length}`)
  seenWide = L.seenSet('wide')
  check('P654k seenSet 也按最近 2000 条翻窗', seenWide.has(first) && !seenWide.has(boundary) && seenWide.has(newest) && seenWide.size === 2000, `${seenWide.size}`)

  L.markSeen('wide', ['p654-0001'], 'external:probe')
  wide = L.readLedger('wide')
  check('P654l 外部来源重新标记旧 uid 后各图都不越过上限，新的外部标记确实保留', wide.injected.length === 2000 && keysOf(wide.seen).length === 2000 && keysOf(wide.external).length <= 2000 && has(wide.external, 'p654-0001'), `${wide.injected.length}/${keysOf(wide.seen).length}/${keysOf(wide.external).length}`)
  check('P654m 最新标记在尾部，上一轮保留的次旧 0501 被淘汰', wide.injected.at(-1) === 'p654-0001' && !wide.injected.includes(nextOut) && !has(wide.seen, nextOut) && !has(wide.external, nextOut))
  check('P654n 内部重标保留 first 与最新 uid 的 seen，external 保留最新且不混入内部触达', has(wide.seen, first) && has(wide.seen, newest) && has(wide.external, newest) && has(wide.external, 'p654-0001') && !has(wide.external, first) && !has(wide.external, nextOut))

  const exact = Array.from({ length: 2000 }, (_, i) => 'p654-exact-' + String(i).padStart(4, '0'))
  check('P654o 恰好 2000 条仍是合法的 2000 条', L.markSeen('exact', exact, 'external:probe').marked === 2000)
  const exactRead = L.readLedger('exact')
  check('P654p 边界不误裁：injected/seen/external 各 2000 且首尾都在', exactRead.injected.length === 2000 && exactRead.injected[0] === exact[0] && exactRead.injected.at(-1) === exact.at(-1) && keysOf(exactRead.seen).length === 2000 && keysOf(exactRead.external).length === 2000 && has(exactRead.seen, exact[0]) && has(exactRead.external, exact.at(-1)))

  const small = L.readLedger('small')
  check('P654q 未写过的会话仍是空账本', small.injected.length === 0 && keysOf(small.seen).length === 0 && keysOf(small.external).length === 0)
  L.markSeen('small', ['alpha', 'beta'])
  let smallAfter = L.readLedger('small')
  check('P654r 普通小账本照常记录且不混入 external', smallAfter.injected.length === 2 && smallAfter.injected[0] === 'alpha' && smallAfter.injected[1] === 'beta' && keysOf(smallAfter.seen).length === 2 && keysOf(smallAfter.external).length === 0)
  L.markSeen('small', ['beta', 'gamma'], 'external:team')
  smallAfter = L.readLedger('small')
  check('P654s 重标已有 uid 不产生重复，新 external 正常记录', JSON.stringify(smallAfter.injected) === JSON.stringify(['alpha', 'beta', 'gamma']) && keysOf(smallAfter.seen).length === 3 && JSON.stringify(keysOf(smallAfter.external)) === JSON.stringify(['beta', 'gamma']))
  const smallSeen = L.seenSet('small')
  check('P654t 小账本的 seenSet 仍含全部已见', ['alpha', 'beta', 'gamma'].every((uid) => smallSeen.has(uid)) && smallSeen.size === 3)

  process.env.DSH_HOME = freshHome
  const cold = L.markCooldown(['cold-uid'])
  let stats = L.ledgerStats()
  check('P654u 冷却写入仍返回标记数并持久化', cold.marked === 1 && L.readCooldown().get('cold-uid') > 0)
  check('P654v 只有冷却表时账本统计为零个会话，冷却仍是一条', stats.sessions === 0 && stats.cooldown === 1 && stats.dir === join(freshHome, 'memory-nebula', 'injected'), JSON.stringify(stats))
  L.markSeen('alpha', ['uid-a'])
  L.markSeen('beta', ['uid-b'])
  stats = L.ledgerStats()
  check('P654w 两个会话加冷却表，只统计两个会话', stats.sessions === 2 && stats.cooldown === 1, JSON.stringify(stats))
  check('P654x 会话统计不把冷却表写进会话文件名', L.readLedger('alpha').injected[0] === 'uid-a' && L.readLedger('beta').injected[0] === 'uid-b' && !has(L.readLedger('_global').seen, 'cold-uid'))
} finally {
  if (originalHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = originalHome
  rmSync(home, { recursive: true, force: true })
  rmSync(freshHome, { recursive: true, force: true })
}
console.log(`probe-nebula-ledger: ${passed} passed / ${failed} failed`)
process.exitCode = failed ? 1 : 0
