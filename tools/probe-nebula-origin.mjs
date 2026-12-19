/** P670：转写稍后落盘时，详情层不应把「暂无出处」永久缓存。仅在临时 DSH_HOME 里跑。 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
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
  for (const engine of engines) {
    clearTimeout(engine._prewarmTimer)
    await engine.cacheWriteDone()
  }
} finally {
  try { closeStore?.() } catch {}
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
