/**
 * 成本账本轮转：只追加不轮转的账会越长越大（真机 9,280 行 / 1 MB），
 * 面板每次整文件读进来解析。这里验：
 *   R1 超过 2 MB 时切一代（cost.jsonl → cost.jsonl.1），新账从空文件重新开始
 *   R2 轮转后 readCost 把两代一起算（不是把旧账丢了）
 *   R3 没超线时不动账本（不白切）
 *   R4 面板正文交代轮转这件事（读者知道更早的账去哪儿了）
 *
 * 用法：node tools/probe-cost-rotate.mjs
 */
import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const tmp = mkdtempSync(join(tmpdir(), 'macro-cost-rotate-'))
process.env.DSH_HOME = join(tmp, 'dsh-home')
process.env.MACRO_MEMORY_HOME = join(tmp, 'macro-home')
mkdirSync(process.env.MACRO_MEMORY_HOME, { recursive: true })

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const cost = await import(pathToFileURL(join(root, 'lib/macro/cost.js')).href)
const file = cost.ledgerPath()
const archive = `${file}.1`
mkdirSync(join(file, '..'), { recursive: true })

// ── R3 先验「没超线不动」：一条小账，不应产生 .1 ─────────────────────────
cost.recordCall({ tool: 'small', ok: true, argsChars: 1, resultChars: 1, ms: 1 })
check('R3 没超线时不轮转（不白切一份账）', !existsSync(archive), existsSync(archive) ? '出现了 .1' : '无 .1')

// ── R1 造一份 2.2 MB 的旧账，再记一笔 → 应该切成 .1 ───────────────────────
const pad = 'x'.repeat(2_200_000)
const bigLine = JSON.stringify({ tool: 'big', ok: true, argsChars: 0, resultChars: pad.length, ms: 2, pad })
writeFileSync(file, `${bigLine}\n`, 'utf8')
const beforeSize = statSync(file).size
cost.recordCall({ tool: 'after-rotate', ok: true, argsChars: 3, resultChars: 4, ms: 5 })
check('R1 超过 2 MB 时把旧账切成 cost.jsonl.1', existsSync(archive) && statSync(archive).size === beforeSize, `旧账 ${beforeSize} B`)
const curLines = readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)
check('R1 新账从空文件重新开始（只有刚记的这一条）', curLines.length === 1 && JSON.parse(curLines[0]).tool === 'after-rotate', `${curLines.length} 行`)

// ── R2 面板把两代一起算 ─────────────────────────────────────────────────
const report = cost.readCost(10)
const tools = report.stats.byTool.map((b) => b.name)
check('R2 readCost 把轮转前的账也算进来（两代都在）', tools.includes('big') && tools.includes('after-rotate') && report.stats.calls === 2,
  `calls=${report.stats.calls} tools=${tools.join(',')}`)
check('R2 口径说明仍按两代的真行数算（不是只算当前文件）', /统计最近 2 次调用/.test(report.scope), report.scope)

// ── R4 面板正文交代轮转 ──────────────────────────────────────────────────
check('R4 面板正文说明更早的账在 cost.jsonl.1，且说清两代一起算', report.body.includes('cost.jsonl.1') && report.body.includes('两代一起算'),
  report.body.split('\n').filter((l) => l.includes('更早的账')).join(' / ').slice(0, 120))

// ── R5 读不出来 vs 没记过账：.1 不存在时也要说实话 ─────────────────────
// 收口 P29 时 fusion AL3 抓到过一次：两代「读不出来」用 && 合并，缺一份 .1 就把
// EISDIR 降级成「还没记过账」。这里把账本位置做成目录（读是 EISDIR），.1 故意不存在。
rmSync(archive, { force: true })
rmSync(file, { force: true })
mkdirSync(file)
{
  const broken = cost.readCost(10)
  check('R5 一代读不出来就算读不出来（不被另一代的「不存在」抹掉）',
    broken.body.includes('这次读不出来') && broken.body.includes('不是账本是空的') && !broken.body.includes('还没记过账'),
    broken.body.split('\n')[0].slice(0, 90))
}

// ── P657 成本账损坏行：JSON 语法合法但形状不对的值不能伪装成完整调用记录 ──
rmSync(file, { recursive: true, force: true })
rmSync(archive, { force: true })
{
  const goodA = { tool: 'good-a', ok: true, argsChars: 2, resultChars: 8, ms: 1 }
  const goodB = { tool: 'good-b', ok: false, argsChars: 3, resultChars: 9, ms: 2 }
  writeFileSync(file, [JSON.stringify(goodA), 'null', JSON.stringify(goodB), '[]', '"junk"', '7'].join('\n') + '\n', 'utf8')
  let mixed = null
  let mixedError = ''
  try { mixed = cost.readCost(10) } catch (e) { mixedError = e.message }
  check('P657a 混合损坏行不抛错，只计两条对象记录并区分失败',
    mixed !== null && mixed.totals.calls === 2 && mixed.totals.failed === 1 && mixed.totals.argsChars === 5 && mixed.totals.resultChars === 17 && mixed.totals.ms === 3 &&
      mixed.stats.byTool.map((b) => b.name).join(',') === 'good-a,good-b',
    mixed ? JSON.stringify(mixed.totals) : mixedError)
  check('P657b 坏形状计入坏行，不再冒充已统计记录',
    mixed !== null && mixed.scope.includes('统计最近 2 次调用') && mixed.scope.includes('另有 4 行解析不出来，一行都没算进去'),
    mixed ? mixed.scope : mixedError)
  writeFileSync(file, ['null', '[]', '"junk"', '7'].join('\n') + '\n', 'utf8')
  let bad = null
  let badError = ''
  try { bad = cost.readCost(10) } catch (e) { badError = e.message }
  check('P657c 全是坏形状时仍报账本损坏，统计为零而不是一条完整记录',
    bad !== null && bad.stats.calls === 0 && bad.body.includes('成本账本里有 4 行，但一行都解析不出来（4 行坏行）'),
    bad ? bad.body : badError)
  const currentGood = { tool: 'after-archive-bad', ok: true, argsChars: 1, resultChars: 4, ms: 2 }
  writeFileSync(archive, 'null\n', 'utf8')
  writeFileSync(file, JSON.stringify(currentGood) + '\n', 'utf8')
  let cross = null
  let crossError = ''
  try { cross = cost.readCost(10) } catch (e) { crossError = e.message }
  check('P657d 归档代的坏形状同样隔离，当前代正常记录不受影响',
    cross !== null && cross.stats.calls === 1 && cross.stats.byTool[0]?.name === 'after-archive-bad' && cross.scope.includes('另有 1 行解析不出来'),
    cross ? cross.scope : crossError)
}

// ── P714 旧账还在时，不能让旧合计掩盖新的写入/读取故障 ──────────────────
rmSync(file, { recursive: true, force: true })
rmSync(archive, { force: true })
const oldGood = { tool: 'old-good', ok: true, argsChars: 10, resultChars: 20, ms: 5 }
cost.recordCall(oldGood)
renameSync(file, archive)
mkdirSync(file)
cost.recordCall({ tool: 'new-missing', ok: false, argsChars: 7, resultChars: 11, ms: 3 })
const degraded = cost.readCost(10)
check('P714a 旧账可读但最近记账失败时，仍保留旧读数并明确警告漏记',
  degraded.stats.calls === 1 && degraded.stats.byTool.map((b) => b.name).join(',') === 'old-good' &&
    degraded.body.includes('最近 1 次记账都失败了') && degraded.body.includes('这几笔没有算进去'),
  degraded.body.split('\n').slice(0, 3).join(' / ').slice(0, 260))
check('P714b 同一代读不出来时，不能把另一代的旧账冒充整本账',
  degraded.body.includes('成本账的一部分这次读不出来') && degraded.body.includes('不代表整本账'),
  degraded.body.split('\n').slice(0, 3).join(' / ').slice(0, 260))
rmSync(file, { recursive: true, force: true })
cost.recordCall({ tool: 'new-good', ok: true, argsChars: 3, resultChars: 4, ms: 2 })
const recovered = cost.readCost(10)
const recoveredTools = recovered.stats.byTool.map((b) => b.name)
check('P714c 正对照：写回成功且两代可读后，旧账与新账一同统计，故障提示消失',
  recovered.stats.calls === 2 && recoveredTools.includes('old-good') && recoveredTools.includes('new-good') &&
    !recovered.body.includes('次记账都失败了') && !recovered.body.includes('这次读不出来'),
  `calls=${recovered.stats.calls} tools=${recoveredTools.join(',')}`)

// ── P720 轮转失败但追加成功时，正常合计不能把轮转故障藏起来 ──────────────
rmSync(file, { recursive: true, force: true })
rmSync(archive, { recursive: true, force: true })
const archived720 = { tool: 'archived-720', ok: true, argsChars: 1, resultChars: 2, ms: 3 }
const oversized720 = { tool: 'oversized-720', ok: true, argsChars: 1, resultChars: 2_200_000, ms: 4, pad: 'x'.repeat(2_200_000) }
writeFileSync(archive, `${JSON.stringify(archived720)}\n`, 'utf8')
writeFileSync(file, `${JSON.stringify(oversized720)}\n`, 'utf8')
const archiveBefore720 = readFileSync(archive, 'utf8')
const current720 = () => readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line).tool)
// [local-patch 2026-12-20 P790] 只读权限位拦不住 root；在轮转的 rename 边界注入 EACCES，恢复后再验正对照。
const realRename720 = fs.renameSync
try {
  fs.renameSync = (from, to) => {
    if (from === file && to === archive) {
      const err = new Error('P720 isolated rotation denied')
      err.code = 'EACCES'
      throw err
    }
    return realRename720(from, to)
  }
  syncBuiltinESMExports()
  cost.recordCall({ tool: 'kept-in-current-1', ok: true, argsChars: 2, resultChars: 3, ms: 1 })
  const failedRotate720 = cost.readCost(10)
  check('P720a 轮转失败但新账追加成功时，仍保留全部可读记录并明确提示轮转失败',
    readFileSync(archive, 'utf8') === archiveBefore720 && current720().join(',') === 'oversized-720,kept-in-current-1' &&
      failedRotate720.stats.calls === 3 && failedRotate720.body.includes('最近 1 次成本账轮转失败了') &&
      failedRotate720.body.includes('旧账没有切到 cost.jsonl.1') && failedRotate720.body.includes('仍追加在原文件里'),
    `calls=${failedRotate720.stats.calls} ` + failedRotate720.body.split('\n').filter((line) => line.startsWith('注意：')).join(' / ').slice(0, 260))
  cost.recordCall({ tool: 'kept-in-current-2', ok: true, argsChars: 2, resultChars: 3, ms: 1 })
  const twiceRotate720 = cost.readCost(10)
  check('P720b 连续轮转失败累加次数，不把新记录误报为写入失败',
    current720().join(',') === 'oversized-720,kept-in-current-1,kept-in-current-2' && twiceRotate720.stats.calls === 4 &&
      twiceRotate720.body.includes('最近 2 次成本账轮转失败了') && !twiceRotate720.body.includes('次记账都失败了'),
    `calls=${twiceRotate720.stats.calls} ` + twiceRotate720.body.split('\n').filter((line) => line.startsWith('注意：')).join(' / ').slice(0, 260))
} finally {
  fs.renameSync = realRename720
  syncBuiltinESMExports()
}
cost.recordCall({ tool: 'after-rotate-recovers', ok: true, argsChars: 2, resultChars: 3, ms: 1 })
const recovered720 = cost.readCost(10)
const recoveredTools720 = recovered720.stats.byTool.map((one) => one.name)
check('P720c 正对照：归档可写后再次记账成功轮转并清除告警，新当前代只有新记录',
  current720().join(',') === 'after-rotate-recovers' && readFileSync(archive, 'utf8').includes('oversized-720') &&
    recovered720.stats.calls === 4 && recoveredTools720.includes('after-rotate-recovers') &&
    !recovered720.body.includes('成本账轮转失败了') && !recovered720.body.includes('次记账都失败了'),
  `calls=${recovered720.stats.calls} tools=${recoveredTools720.join(',')}`)

console.log('---')
console.log(fail === 0 ? `ALL PASS（${pass} 条）` : `${pass} 通过 / ${fail} 失败`)
try { rmSync(tmp, { recursive: true, force: true, maxRetries: 5 }) } catch {}
process.exit(fail === 0 ? 0 : 1)
