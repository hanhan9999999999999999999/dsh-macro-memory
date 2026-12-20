/** P670/P694：出处缓存随转写更新，摘录在 emoji 边界不损坏。仅在临时 DSH_HOME 里跑。 */
import { appendFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { zstdCompressSync } from 'node:zlib'
import { root } from './_root.mjs'

const home = mkdtempSync(join(tmpdir(), 'p670-nebula-origin-'))
const oldHome = process.env.DSH_HOME
process.env.DSH_HOME = home
let passed = 0
let failed = 0
const check = (name, ok, detail = '') => {
  passed += ok ? 1 : 0
  failed += ok ? 0 : 1
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`)
}
const oldTtl = process.env.NEBULA_TRANSCRIPT_INDEX_TTL
process.env.NEBULA_TRANSCRIPT_INDEX_TTL = '0'
let closeStore = null
const engines = []
try {
  const host = (p) => pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host', p)).href
  const T = await import(host('transcripts.js'))
  const { Nebula } = await import(host('nebula.js'))
  ;({ closeStore } = await import(host('store.js')))
  const sid = 'p670-origin-probe'
  const at = 1800000000000
  const quote = 'P670 请记下这句原话'
  const raw = { id: 'p670:m1', uid: 'm1', ws: '/ws/p670', wsTitle: 'P670 临时库', level: 'fact', title: '出处测试', label: '出处测试', content: '正文', sessionId: sid, createdAt: at, updatedAt: at, keywords: [], importance: 2, status: 'active' }
  const make = () => {
    const nb = new Nebula({ roots: [], hygieneWarm: false, prewarmDelayMs: 60000 })
    engines.push(nb)
    const gn = { ...raw, preview: raw.content, degree: 0 }
    nb.signature = 'p670'
    nb.nodes = [raw]
    nb.graph = { nodes: [gn], edges: [], stats: { byWorkspace: {} }, clusters: [] }
    nb.index = { byId: new Map([[raw.id, gn]]), byI: new Map([[gn.i, gn]]), byUid: new Map([['m1', gn]]), adj: new Map(), rawById: new Map([[raw.id, raw]]) }
    nb._originCache = new Map()
    nb._evCache = new Map()
    nb._originOfMemory = T.originOfMemory
    return nb
  }
  const nb = make()
  const before1 = nb.detail(raw.id)
  const before2 = nb.detail(raw.id)
  check('P670a 转写尚未出现时详情正常返回 origin=null', Boolean(before1) && before1.origin === null, JSON.stringify(before1?.origin))
  check('P670b 转写仍未出现时重复读取仍为 origin=null', Boolean(before2) && before2.origin === null, JSON.stringify(before2?.origin))

  const dir = join(home, 'sessions', 'probe', 'session-' + sid)
  mkdirSync(dir, { recursive: true })
  const line = JSON.stringify({ type: 'user/message', time: at - 6000, data: { source: { kind: 'user' }, content: [{ type: 'text', text: quote }] } }) + '\n'
  writeFileSync(join(dir, 'session.v4.jsonl.zstd'), zstdCompressSync(Buffer.from(line)))
  T.resetTranscriptIndex()
  const direct = T.originOfMemory({ sessionId: sid, createdAt: at })
  check('P670c 转写落盘并刷新索引后，真实解码能读出最近一句', direct?.text === quote && direct?.time === at - 6000 && direct?.gapMs === 6000, JSON.stringify(direct))

  const after = nb.detail(raw.id)
  check('P670d 同一详情引擎在转写落盘后应补回出处，不沿用空缓存', after?.origin?.text === quote && after.origin.time === at - 6000 && after.origin.gapMs === 6000, JSON.stringify(after?.origin))
  const again = nb.detail(raw.id)
  check('P670e 同一详情引擎连续读取得到稳定出处', again?.origin?.text === quote && again.origin.sessionId === sid, JSON.stringify(again?.origin))

  const fresh = make()
  const control1 = fresh.detail(raw.id)
  const control2 = fresh.detail(raw.id)
  check('P670f 正对照：转写已存在时新引擎首次读取能显示原句', control1?.origin?.text === quote && control1.origin.sessionId === sid, JSON.stringify(control1?.origin))
  check('P670g 正对照：已有出处仍可缓存并稳定复读', control2?.origin?.text === quote && control2.origin.gapMs === 6000, JSON.stringify(control2?.origin))

  const appendFrame = (file, event) => appendFileSync(file, zstdCompressSync(Buffer.from(JSON.stringify(event) + '\n')))
  const userEvent = (time, text) => ({ type: 'user/message', time, data: { source: { kind: 'user' }, content: [{ type: 'text', text }] } })
  const transcriptOf = (sid) => {
    const d = join(home, 'sessions', 'refresh', 'session-' + sid)
    mkdirSync(d, { recursive: true })
    return join(d, 'session.v4.jsonl.zstd')
  }
  const lone = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/

  const growSid = 'p694-grow'
  const growFile = transcriptOf(growSid)
  writeFileSync(growFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 3600000, '一小时前的旧原话')) + '\n')))
  const growBefore = T.originOfMemory({ sessionId: growSid, createdAt: at })
  appendFrame(growFile, userEvent(at - 6000, 'P694 当前这轮刚追加的原话'))
  const growAfter = T.originOfMemory({ sessionId: growSid, createdAt: at })
  check('P694a 旧消息暂不匹配时只返回空，转写追加近期原话后重新查到', growBefore === null && growAfter?.text === 'P694 当前这轮刚追加的原话' && growAfter.gapMs === 6000, JSON.stringify({ growBefore, growAfter }))

  const refreshSid = 'p694-refresh-detail'
  const refreshFile = transcriptOf(refreshSid)
  const refreshRaw = { ...raw, id: 'p694:refresh', uid: 'p694-refresh', sessionId: refreshSid, title: 'P694 出处刷新', label: 'P694 出处刷新' }
  writeFileSync(refreshFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 3600000, '一小时前的旧原话')) + '\n')))
  const refreshNb = new Nebula({ roots: [], hygieneWarm: false, prewarmDelayMs: 60000 })
  engines.push(refreshNb)
  const gnRefresh = { ...refreshRaw, preview: refreshRaw.content, degree: 0 }
  refreshNb.signature = 'p694-refresh'
  refreshNb.nodes = [refreshRaw]
  refreshNb.graph = { nodes: [gnRefresh], edges: [], stats: { byWorkspace: {} }, clusters: [] }
  refreshNb.index = { byId: new Map([[refreshRaw.id, gnRefresh]]), byI: new Map([[gnRefresh.i, gnRefresh]]), byUid: new Map([['p694-refresh', gnRefresh]]), adj: new Map(), rawById: new Map([[refreshRaw.id, refreshRaw]]) }
  refreshNb._originCache = new Map()
  refreshNb._evCache = new Map()
  refreshNb._originOfMemory = T.originOfMemory
  const refreshBefore = refreshNb.detail(refreshRaw.id)
  appendFrame(refreshFile, userEvent(at - 5000, 'P694 详情要看到刚写入的这句'))
  const refreshAfter = refreshNb.detail(refreshRaw.id)
  check('P694b 同一详情引擎在转写入住真实消息后补回出处，不沿用先前空值', refreshBefore?.origin === null && refreshAfter?.origin?.text === 'P694 详情要看到刚写入的这句' && refreshAfter.origin.gapMs === 5000, JSON.stringify({ before: refreshBefore?.origin, after: refreshAfter?.origin }))

  const missSid = 'p694-gap-recover'
  const missFile = transcriptOf(missSid)
  writeFileSync(missFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 10000, 'P694 十分钟前的原话')) + '\n')))
  const narrowMiss = T.originOfMemory({ sessionId: missSid, createdAt: at, maxGapMs: 1000 })
  const wideHit = T.originOfMemory({ sessionId: missSid, createdAt: at })
  check('P694c 先查很窄的时间窗得空，再放宽到默认窗口仍可得到原话', narrowMiss === null && wideHit?.text === 'P694 十分钟前的原话' && wideHit.gapMs === 10000, JSON.stringify({ narrowMiss, wideHit }))

  const hitSid = 'p694-gap-respect'
  const hitFile = transcriptOf(hitSid)
  writeFileSync(hitFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 10000, 'P694 不只十分钟的原话')) + '\n')))
  const wideFirst = T.originOfMemory({ sessionId: hitSid, createdAt: at })
  const narrowSecond = T.originOfMemory({ sessionId: hitSid, createdAt: at, maxGapMs: 1000 })
  check('P694d 先查宽窗口命中后，改查窄窗口仍遵守各自上限', wideFirst?.gapMs === 10000 && narrowSecond === null, JSON.stringify({ wideFirst, narrowSecond }))

  const closeSid = 'p694-closer-later'
  const closeFile = transcriptOf(closeSid)
  const closeRaw = { ...raw, id: 'p694:closer', uid: 'p694-closer', sessionId: closeSid, title: 'P694 更新原话', label: 'P694 更新原话' }
  writeFileSync(closeFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 60000, 'P694 一分钟前的原话')) + '\n')))
  const closeFirst = T.originOfMemory({ sessionId: closeSid, createdAt: at })
  appendFrame(closeFile, userEvent(at - 4000, 'P694 后补进来的更近原话'))
  const closeSecond = T.originOfMemory({ sessionId: closeSid, createdAt: at })
  const closeNb = new Nebula({ roots: [], hygieneWarm: false, prewarmDelayMs: 60000 })
  engines.push(closeNb)
  const gnClose = { ...closeRaw, preview: closeRaw.content, degree: 0 }
  closeNb.signature = 'p694-closer'
  closeNb.nodes = [closeRaw]
  closeNb.graph = { nodes: [gnClose], edges: [], stats: { byWorkspace: {} }, clusters: [] }
  closeNb.index = { byId: new Map([[closeRaw.id, gnClose]]), byI: new Map([[gnClose.i, gnClose]]), byUid: new Map([['p694-closer', gnClose]]), adj: new Map(), rawById: new Map([[closeRaw.id, closeRaw]]) }
  closeNb._originCache = new Map([[closeSid + ':' + at, closeFirst]])
  closeNb._evCache = new Map()
  closeNb._originOfMemory = T.originOfMemory
  const closeDetail = closeNb.detail(closeRaw.id)
  check('P694e 转写更新后更近的原话重新获选，直接查询与详情一致', closeFirst?.text === 'P694 一分钟前的原话' && closeSecond?.text === 'P694 后补进来的更近原话' && closeDetail?.origin?.text === closeSecond.text && closeDetail.origin.gapMs === 4000, JSON.stringify({ first: closeFirst?.text, second: closeSecond?.text, detail: closeDetail?.origin?.text }))

  const longSid = 'p694-long-origin'
  const longFile = transcriptOf(longSid)
  const longQuote = '甲'.repeat(599) + '😀尾巴'
  writeFileSync(longFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 3000, longQuote)) + '\n')))
  const longOrigin = T.originOfMemory({ sessionId: longSid, createdAt: at })
  check('P694f 600 字出处摘录遇 emoji 边界保留完整字素并退到上限内', longOrigin?.text === '甲'.repeat(599) + '…' && !lone.test(longOrigin.text) && !longOrigin.text.includes('\uFFFD') && longOrigin.text.length === 600, JSON.stringify({ length: longOrigin?.text.length, tail: longOrigin?.text.slice(-3), wellFormed: longOrigin?.text.isWellFormed() }))

  const fitSid = 'p694-fit-origin'
  const fitFile = transcriptOf(fitSid)
  const fitQuote = '乙'.repeat(598) + '😀'
  writeFileSync(fitFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 3000, fitQuote)) + '\n')))
  const fitOrigin = T.originOfMemory({ sessionId: fitSid, createdAt: at })
  check('P694g 正对照：恰好 600 码元的 emoji 摘录整句保留且不加省略号', fitOrigin?.text === fitQuote && !fitOrigin.text.endsWith('…'), JSON.stringify({ length: fitOrigin?.text.length, tail: fitOrigin?.text.slice(-2) }))

  const asciiSid = 'p694-ascii-origin'
  const asciiFile = transcriptOf(asciiSid)
  const asciiQuote = 'x'.repeat(605)
  writeFileSync(asciiFile, zstdCompressSync(Buffer.from(JSON.stringify(userEvent(at - 3000, asciiQuote)) + '\n')))
  const asciiOrigin = T.originOfMemory({ sessionId: asciiSid, createdAt: at })
  check('P694h 正对照：ASCII 超长摘录仍截到 600 字加省略号', asciiOrigin?.text === 'x'.repeat(600) + '…', JSON.stringify({ length: asciiOrigin?.text.length, tail: asciiOrigin?.text.slice(-2) }))

  for (const engine of engines) {
    clearTimeout(engine._prewarmTimer)
    await engine.cacheWriteDone()
  }
} finally {
  try { closeStore?.() } catch {}
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  if (oldTtl === undefined) delete process.env.NEBULA_TRANSCRIPT_INDEX_TTL
  else process.env.NEBULA_TRANSCRIPT_INDEX_TTL = oldTtl
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
