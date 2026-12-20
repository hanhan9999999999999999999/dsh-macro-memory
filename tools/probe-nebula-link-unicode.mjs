import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) { passed += 1; console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`) }
  else { failed += 1; console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`) }
}

const home = mkdtempSync(join(tmpdir(), 'probe-nebula-link-unicode-'))
process.env.DSH_HOME = home
let Meow = null
let ST = null
try {
  const ws = join(home, 'ws-emoji')
  mkdirSync(ws, { recursive: true })
  mkdirSync(join(home, 'storages'), { recursive: true })
  const registry = (title) => writeFileSync(join(home, 'storages', 'workspace.json'), JSON.stringify({ tables: { workspaces: { a: { path: ws, title } } } }))
  const url = (rel) => pathToFileURL(join(root, rel)).href
  Meow = await import(url('vendor/meow-memory/lib/index.js'))
  const P = await import(url('lib/macro/portability.js'))
  const S = await import(url('vendor/dsh-memory-nebula/lib/host/sources.js'))
  ST = await import(url('vendor/dsh-memory-nebula/lib/host/store.js'))
  const G = await import(url('vendor/dsh-memory-nebula/lib/host/graph.js'))
  const bad = (s) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s) || s.includes('\uFFFD')

  const plainTitle = '甲'.repeat(30)
  registry(plainTitle)
  const plainWant = '甲'.repeat(24)
  const plainKey = S.workspaceKey(ws, plainTitle)
  const plainPm = P.workspaceKeyOf(ws, { home })
  check('P690a 正对照：普通 BMP 标题仍按去空白后的 24 个 UTF-16 码元取键，星图与可搬运层一致', plainKey === plainWant && plainPm === plainWant, `nebula=${plainKey.length} chars, portable=${plainPm.length} chars`)

  const title = '甲'.repeat(22) + '😀' + '尾巴'
  const keyWant = '甲'.repeat(22) + '😀'
  registry(title)
  const key = S.workspaceKey(ws, title)
  const pmKey = P.workspaceKeyOf(ws, { home })
  check('P690b 表情正好落在第 24 码元内：工作区键保住完整代理对，星图与可搬运层一致', key === keyWant && pmKey === keyWant && !bad(key) && !bad(pmKey), `units=${key.length}, same=${key === pmKey}`)

  const dropTitle = '甲'.repeat(23) + '😀' + '尾巴'
  const dropWant = '甲'.repeat(23)
  registry(dropTitle)
  const dropKey = S.workspaceKey(ws, dropTitle)
  const dropPm = P.workspaceKeyOf(ws, { home })
  check('P690c 表情只放得下一半时整枚退让：键止于最后一个完整字，星图与可搬运层都不留孤立代理', dropKey === dropWant && dropPm === dropWant && !bad(dropKey) && !bad(dropPm), `nebula units=${dropKey.length}, portable units=${dropPm.length}`)

  registry(dropTitle)
  const runtimeKey = S.workspaceKey(ws, dropTitle)
  const store = Meow.getDb(ws, '.dsh-meow')
  const a = store.insert({ level: 'fact', content: '甲侧事实：完全独立的主题 Alpha', keywords: ['alpha'] }).id
  const b = store.insert({ level: 'lesson', content: '乙侧经验：完全独立的主题 Omega', keywords: ['omega'] }).id
  const A = `meow:${runtimeKey}:fact:${a}`
  const B = `meow:${runtimeKey}:lesson:${b}`
  ST.listLinks()
  const restored = P.restoreLinks([{ id: a, level: 'fact', links: [b] }, { id: b, level: 'lesson', links: [a] }], { workspace: ws, home, levelsById: new Map([[a, 'fact'], [b, 'lesson']]) })
  const restoredRows = ST.listLinks()
  check('P690d 导入恢复的连线使用与当前星图相同的完整节点 id，SQLite 两端均无替换字符', restored.written === 1 && restored.error === '' && restoredRows.some((r) => r.a === A && r.b === B) && !restoredRows.some((r) => bad(r.a) || bad(r.b)), JSON.stringify({ written: restored.written, rows: restoredRows.length, sameA: restoredRows.some((r) => r.a === A) }))

  const longNote = '乙'.repeat(1999) + '😀' + '尾巴'
  const cutWant = '乙'.repeat(1999)
  const added = ST.addLink(A, B, longNote)
  const linkRow = ST.listLinks().find((r) => r.a === A && r.b === B)
  check('P690e 长备注超限时不在代理对中切：回执与 SQLite 回读同一无损截断值，无孤立代理或替换字符', added.note === cutWant && linkRow?.note === cutWant && !bad(added.note) && !bad(linkRow?.note || ''), JSON.stringify({ returnedUnits: added.note.length, storedReplacement: linkRow?.note?.includes('\uFFFD') }))

  const fitting = '丙'.repeat(1998) + '😀' + '尾巴'
  const fittingWant = '丙'.repeat(1998) + '😀'
  const updated = ST.addLink(A, B, fitting)
  const fittingRow = ST.listLinks()[0]
  check('P690f 正对照：表情恰好落在备注长度上限内时保留整枚，不因防切半而误丢', updated.note === fittingWant && fittingRow?.note === fittingWant && !bad(updated.note), `units=${updated.note.length}`)

  const nodes = [
    { id: A, uid: a, provider: 'meow-memory', adapter: 'meow', storeId: ws, ws: runtimeKey, wsTitle: dropTitle, wsPath: ws, level: 'fact', title: 'Alpha', label: 'Alpha', content: '甲侧事实：完全独立的主题 Alpha', keywords: ['alpha'], status: 'active' },
    { id: B, uid: b, provider: 'meow-memory', adapter: 'meow', storeId: ws, ws: runtimeKey, wsTitle: dropTitle, wsPath: ws, level: 'lesson', title: 'Omega', label: 'Omega', content: '乙侧经验：完全独立的主题 Omega', keywords: ['omega'], status: 'active' },
  ]
  const manual = ST.listLinks().map((x) => ({ a: x.a, b: x.b, note: x.note }))
  const graph = G.buildGraph({ nodes, manual, ledgers: [], now: Date.now() })
  const explicit = (graph.edges || []).filter((e) => e.type === 'explicit')
  check('P690g 手工策展边经 SQLite 往返后，真实 buildGraph 仍把两端认作同两个节点并保留一条显式边', explicit.length === 1 && explicit[0].why?.[0] === `策展：${fittingWant}`, JSON.stringify({ explicit: explicit.length, why: explicit[0]?.why?.[0]?.slice(0, 12) }))

  const muted = ST.addMute(A, B, longNote)
  const muteRow = ST.listMutes().find((r) => r.a === A && r.b === B)
  check('P690h 屏蔽备注同样在持久化边界保住完整字：回执、回读都等于安全截断值', muted.note === cutWant && muteRow?.note === cutWant && !bad(muted.note) && !bad(muteRow?.note || ''), `returnedUnits=${muted.note.length}, storedUnits=${muteRow?.note?.length}`)

  const ascii = 'x'.repeat(2005)
  const plain = ST.addLink(A, B, ascii)
  check('P690i 正对照：纯 ASCII 长备注仍原样截到 2000 个字符', plain.note === ascii.slice(0, 2000) && ST.listLinks()[0]?.note === ascii.slice(0, 2000), `units=${plain.note.length}`)

  const AD = await import(url('vendor/dsh-memory-nebula/lib/host/adapters/index.js'))
  const U = await import(url('vendor/dsh-memory-nebula/lib/host/adapters/util.js'))
  const discovered = AD.discoverSources({ autoDetect: false, extraRoots: [], disabled: { ingest: true } })
  const found = discovered.stores.find((s) => s.path === ws)
  check('P691a 适配器共用的 slugKey 在放不下整枚表情时退到完整边界，ASCII 清洗与 24 码元限额保持', U.slugKey(dropTitle) === dropWant && !bad(U.slugKey(dropTitle)) && U.slugKey(' a:b/c*d?e"f<g>h|i j ') === 'abcdefghij', `units=${U.slugKey(dropTitle).length}`)
  check('P691b 真实 discoverSources 的工作区键与星图、可搬运层一致：完整字结尾，不留孤立代理', found?.key === dropWant && found.key === S.workspaceKey(ws, dropTitle) && found.key === P.workspaceKeyOf(ws, { home }) && !bad(found.key), JSON.stringify({ found: found?.key?.length, lone: bad(found?.key || '') }))
  const scanned = AD.scanAll(discovered.stores)
  const liveNodes = scanned.nodes.filter((n) => n.adapter === 'meow' && (n.uid === a || n.uid === b))
  check('P691c 真实自动扫描生成的节点 id 与 ws 使用同一安全短键，能与可搬运层恢复的节点身份对上', liveNodes.length === 2 && liveNodes.some((n) => n.id === A && n.ws === dropWant) && liveNodes.some((n) => n.id === B && n.ws === dropWant) && !liveNodes.some((n) => bad(n.id) || bad(n.ws)), JSON.stringify(liveNodes.map((n) => ({ wsUnits: n.ws.length, lone: bad(n.ws) }))))
  const marker = 'P691 真实自动发现节点的手工边'
  const returned = ST.addLink(liveNodes.find((n) => n.uid === a)?.id, liveNodes.find((n) => n.uid === b)?.id, marker)
  const liveRows = ST.listLinks()
  const liveGraph = G.buildGraph({ nodes: liveNodes, manual: liveRows.map((x) => ({ a: x.a, b: x.b, note: x.note })), ledgers: scanned.ledgers, now: Date.now() })
  const liveExplicit = (liveGraph.edges || []).filter((e) => e.type === 'explicit')
  check('P691d 真实发现节点经 SQLite 手工连边后仍被 buildGraph 认作同两个节点，保留一条显式边且无替换字符', liveNodes.length === 2 && liveRows.length === 1 && liveRows[0].a === A && liveRows[0].b === B && !liveRows.some((r) => bad(r.a) || bad(r.b)) && liveExplicit.length === 1 && liveExplicit[0].why?.[0] === `策展：${marker}`, JSON.stringify({ rows: liveRows.length, sameA: liveRows[0]?.a === A, storedReplacement: liveRows.some((r) => bad(r.a) || bad(r.b)), explicit: liveExplicit.length }))
  check('P691e 正对照：24 个 ASCII 原始字符的清洗结果不被裁短或换键', U.slugKey('ws-0123456789abcdefghijklmnopqrstuvwxyz') === 'ws-0123456789abcdefghijkl'.slice(0, 24) && returned?.note === marker, `key=${U.slugKey('ws-0123456789abcdefghijklmnopqrstuvwxyz')}`)

  const linkPrefix = JSON.stringify({ a: 'p692-a', b: 'p692-b', note: '' }).length - 2
  const eventNote = '甲'.repeat(999 - linkPrefix) + '😀' + '尾巴'
  const eventFull = JSON.stringify({ a: 'p692-a', b: 'p692-b', note: eventNote })
  const eventAdded = ST.addLink('p692-a', 'p692-b', eventNote)
  const eventAfterLink = ST.listEvents(1)[0]
  check('P692a 真实 addLink 的长备注完整保存，同次 link.add 事件落在表情中间时退到整枚之前，不留替换字符', eventFull.charCodeAt(999) === 0xd83d && eventFull.charCodeAt(1000) === 0xde00 && eventAdded.note === eventNote && eventAfterLink?.kind === 'link.add' && eventAfterLink.payload === eventFull.slice(0, 999) && !bad(eventAfterLink.payload), JSON.stringify({ noteOk: eventAdded.note === eventNote, units: eventAfterLink?.payload?.length, replacement: eventAfterLink?.payload?.includes('\uFFFD') }))

  const mutePrefix = JSON.stringify({ a: 'p692-a', b: 'p692-b', note: '' }).length - 2
  const muteEventNote = '乙'.repeat(999 - mutePrefix) + '😀' + '尾巴'
  const muteEventFull = JSON.stringify({ a: 'p692-a', b: 'p692-b', note: muteEventNote })
  const muteEventAdded = ST.addMute('p692-a', 'p692-b', muteEventNote)
  const eventAfterMute = ST.listEvents(1)[0]
  check('P692b 真实 addMute 的备注保留完整表情，mute.add 事件与 SQLite 回读一致且不含替换字符', muteEventFull.charCodeAt(999) === 0xd83d && muteEventAdded.note === muteEventNote && ST.listMutes().find((r) => r.a === 'p692-a' && r.b === 'p692-b')?.note === muteEventNote && eventAfterMute?.kind === 'mute.add' && eventAfterMute.payload === muteEventFull.slice(0, 999) && !bad(eventAfterMute.payload), JSON.stringify({ units: eventAfterMute?.payload?.length, replacement: eventAfterMute?.payload?.includes('\uFFFD') }))

  const fitPrefix = JSON.stringify({ workspace: 'w', note: '' }).length - 2
  const fitEventFull = JSON.stringify({ workspace: 'w', note: '丙'.repeat(998 - fitPrefix) + '😀尾巴' })
  ST.logEvent('region.save', { workspace: 'w', note: '丙'.repeat(998 - fitPrefix) + '😀尾巴' })
  const fitEventPayload = ST.listEvents(1)[0]?.payload || ''
  check('P692c 正对照：完整表情正好落在上限内时保留，正常载荷仍截到原 1000 个 UTF-16 单元', fitEventFull.charCodeAt(998) === 0xd83d && fitEventFull.charCodeAt(999) === 0xde00 && fitEventPayload === fitEventFull.slice(0, 1000) && fitEventPayload.includes('😀') && !bad(fitEventPayload), `units=${fitEventPayload.length}, emoji=${fitEventPayload.includes('😀')}`)

  const asciiPrefix = JSON.stringify({ workspace: 'w', note: '' }).length - 2
  const asciiEventFull = JSON.stringify({ workspace: 'w', note: 'x'.repeat(1100 - asciiPrefix) })
  ST.logEvent('region.remove', { workspace: 'w', note: 'x'.repeat(1100 - asciiPrefix) })
  const asciiEventPayload = ST.listEvents(1)[0]?.payload || ''
  check('P692d 正对照：纯 ASCII 长事件仍按原口径截到 1000 个字符', asciiEventFull.length > 1000 && asciiEventPayload === asciiEventFull.slice(0, 1000), `units=${asciiEventPayload.length}`)

  const cluster = '👩🏽‍💻'
  const clusterPrefix = JSON.stringify({ workspace: 'w', note: '' }).length - 2
  const clusterFull = JSON.stringify({ workspace: 'w', note: '丁'.repeat(996 - clusterPrefix) + cluster + '尾巴' })
  ST.logEvent('region.save', { workspace: 'w', note: '丁'.repeat(996 - clusterPrefix) + cluster + '尾巴' })
  const clusterPayload = ST.listEvents(1)[0]?.payload || ''
  check('P692e 多码元 ZWJ 肤色组合也被当作一个整体：原始切点落在簇内时整个组合退让，不落半截人物序列', clusterFull.includes(cluster) && clusterPayload === clusterFull.slice(0, 996) && !clusterPayload.includes('👩🏽') && !clusterPayload.endsWith(cluster), JSON.stringify({ units: clusterPayload.length, wholeCluster: clusterPayload.endsWith(cluster), partial: clusterPayload.includes('👩🏽') }))
} finally {
  try { ST?.closeStore() } catch {}
  try { Meow?.closeAllDbs() } catch {}
  try { rmSync(home, { recursive: true, force: true }) } catch (err) { console.log('cleanup-error ' + err.message) }
  if (existsSync(home)) { passed = 0; failed += 1; console.log('FAIL  temporary home cleanup leftover=' + home) }
}
console.log(`\n${passed} passed, ${failed} failed`)
if (failed > 0) process.exit(1)
