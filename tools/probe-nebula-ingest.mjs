import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { appendIngest, detect, ingestDir, scan } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/adapters/ingest.js')).href)

let passed = 0
let failed = 0
function check(label, ok, detail = '') {
  if (ok) {
    passed += 1
    console.log(`PASS  ${label}${detail ? ` (${detail})` : ''}`)
  } else {
    failed += 1
    console.log(`FAIL  ${label}${detail ? ` (${detail})` : ''}`)
  }
}

const oldHome = process.env.DSH_HOME
const home = mkdtempSync(join(tmpdir(), 'nebula-ingest-probe-'))
process.env.DSH_HOME = home
const body = (tag) => `${tag}:` + 'x'.repeat(220)
const item = (uid, tag, title = uid) => ({ uid, title, content: body(tag) })
const readStore = (provider) => {
  const file = join(ingestDir(), `${provider}.jsonl`)
  const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
  const result = scan({ path: file, key: provider, title: provider, id: `ingest:${provider}`, provider })
  return { file, lines, result, nodes: result.nodes }
}

let observer = null
try {
  const small = appendIngest('p666-small', [item('A', 'old'), item('B', 'old'), item('A', 'new')], { maxBytes: 1024 * 1024 })
  const smallDisk = readStore('p666-small')
  check('P666a 未超限时同批重复 uid 合并，保留最后内容并如实报告重复', small.written === 2 && small.duplicates === 1 && small.compacted === false && smallDisk.lines.length === 2 && smallDisk.nodes.length === 2 && smallDisk.nodes.find((n) => n.uid === 'A')?.content === body('new'), `written=${small.written} duplicates=${small.duplicates} lines=${smallDisk.lines.length}`)

  const singleLimit = 520
  const only = appendIngest('p666-only', [item('A', 'first'), item('B', 'middle'), item('A', 'last')], { maxBytes: singleLimit })
  const onlyDisk = readStore('p666-only')
  check('P666b 同批 A、B、A 超限只容一条：按最后出现顺序淘汰 A 的旧位，B 才是较旧记录', only.compacted === true && only.evicted === 1 && only.written === 1 && only.bytes <= singleLimit && onlyDisk.nodes.length === 1 && onlyDisk.nodes[0].uid === 'A' && onlyDisk.nodes[0].content === body('last'), `kept=${onlyDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} evicted=${only.evicted} written=${only.written}`)

  const many = appendIngest('p666-many', [item('A', 'a1'), item('B', 'b1'), item('A', 'a2'), item('C', 'c1'), item('B', 'b2'), item('B', 'b3')], { maxBytes: singleLimit })
  const manyDisk = readStore('p666-many')
  check('P666c 多次重复交错时，最后出现的 B 是最新记录并存活', many.compacted === true && many.written === 1 && manyDisk.nodes.length === 1 && manyDisk.nodes[0].uid === 'B' && manyDisk.nodes[0].content === body('b3'), `kept=${manyDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} written=${many.written}`)

  const refresh = appendIngest('p666-refresh', [item('A', 'previous')], { maxBytes: 1024 * 1024 })
  const refreshed = appendIngest('p666-refresh', [item('B', 'incoming'), item('A', 'refreshed')], { maxBytes: singleLimit })
  const refreshDisk = readStore('p666-refresh')
  check('P666d 正对照：后一批刷新旧 uid 仍排在最前，可挤掉另一条新批次旧记录', refresh.compacted === false && refreshed.compacted === true && refreshed.written === 1 && refreshDisk.nodes.length === 1 && refreshDisk.nodes[0].uid === 'A' && refreshDisk.nodes[0].content === body('refreshed'), `kept=${refreshDisk.nodes.map((n) => `${n.uid}:${n.content.slice(0, 6)}`).join(',')} written=${refreshed.written}`)

  const separate = appendIngest('p666-separate', [item('X', 'x'), item('Y', 'y'), item('Z', 'z')], { maxBytes: 1024 * 1024 })
  const separateDisk = readStore('p666-separate')
  check('P666e 正对照：不同 uid 无重复时仍各自保存且不丢数据', separate.written === 3 && separate.duplicates === 0 && separateDisk.lines.length === 3 && separateDisk.nodes.map((n) => n.uid).join(',') === 'X,Y,Z', `written=${separate.written} lines=${separateDisk.lines.length}`)

  const replay = appendIngest('p666-replay', [item('A', 'v1'), item('B', 'v2')], { maxBytes: 1024 * 1024 })
  const replayDisk = readStore('p666-replay')
  check('P666f 正对照：不同 uid 未超限仍走普通追加，原顺序和各自正文不变', replay.written === 2 && replay.duplicates === 0 && replay.compacted === false && replayDisk.lines.length === 2 && replayDisk.nodes.length === 2 && replayDisk.nodes[0].content === body('v1') && replayDisk.nodes[1].content === body('v2'), `written=${replay.written} lines=${replayDisk.lines.length}`)

  const readAt = (file) => {
    const store = detect({}).find((s) => resolve(s.path) === resolve(file))
    const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)
    return { store, lines, nodes: store ? scan(store).nodes : [] }
  }
  const libA = appendIngest('鲸鱼记忆', [item('same', '甲库')], { maxBytes: 1024 * 1024 })
  const libB = appendIngest('研究员', [item('same', '乙库')], { maxBytes: 1024 * 1024 })
  const atA = readAt(libA.file)
  const atB = readAt(libB.file)
  check('P667a 中文来源名各落独立文件，同一 uid 的两库记录重建后都存活', libA.file !== libB.file && atA.store && atB.store && atA.store.key !== atB.store.key && atA.nodes.length === 1 && atB.nodes.length === 1 && atA.nodes[0].uid === 'same' && atA.nodes[0].content === body('甲库') && atB.nodes[0].content === body('乙库'), `A=${basename(libA.file)}:${atA.nodes[0]?.content.slice(0, 6)} B=${basename(libB.file)}:${atB.nodes[0]?.content.slice(0, 6)}`)

  const dotted = appendIngest('my.memory', [item('shared', 'dot')], { maxBytes: 1024 * 1024 })
  const plain = appendIngest('mymemory', [item('shared', 'plain')], { maxBytes: 1024 * 1024 })
  const atDot = readAt(dotted.file)
  const atPlain = readAt(plain.file)
  check('P667b 含点来源不与去标点后的普通来源共文件，同 uid 内容分别保留', dotted.file !== plain.file && basename(plain.file) === 'mymemory.jsonl' && basename(dotted.file) !== basename(plain.file) && atDot.nodes.length === 1 && atPlain.nodes.length === 1 && atDot.nodes[0].content === body('dot') && atPlain.nodes[0].content === body('plain'), `dot=${basename(dotted.file)} plain=${basename(plain.file)}`)

  const upperLegacy = appendIngest('P667-Legacy', [item('L', 'upper')], { maxBytes: 1024 * 1024 })
  const lowerLegacy = appendIngest('p667-legacy', [item('M', 'lower')], { maxBytes: 1024 * 1024 })
  const atLegacy = readAt(lowerLegacy.file)
  check('P667c 兼容正对照：简单英文名仍忽略大小写落旧式小写文件', upperLegacy.file === lowerLegacy.file && basename(lowerLegacy.file) === 'p667-legacy.jsonl' && atLegacy.lines.length === 2 && atLegacy.nodes.map((n) => n.uid).sort().join(',') === 'L,M', basename(lowerLegacy.file))

  const legacyExt = appendIngest('external', [item('sameMixed', '旧英文来源')], { maxBytes: 1024 * 1024 })
  const unicodeExt = appendIngest('天气助手', [item('sameMixed', '新中文来源')], { maxBytes: 1024 * 1024 })
  const atOldExt = readAt(legacyExt.file)
  const atNewExt = readAt(unicodeExt.file)
  check('P667d 旧 external 文件保持可读，中文来源另落一库且不再覆盖其中的同 uid', legacyExt.file !== unicodeExt.file && basename(legacyExt.file) === 'external.jsonl' && atOldExt.nodes.length === 1 && atOldExt.nodes[0].content === body('旧英文来源') && atNewExt.nodes.length === 1 && atNewExt.nodes[0].content === body('新中文来源'), `legacy=${basename(legacyExt.file)} unicode=${basename(unicodeExt.file)}`)

  const unsafe = appendIngest('../../escape', [item('path', '带路径来源')], { maxBytes: 1024 * 1024 })
  const canonical = appendIngest('escape', [item('path', '普通来源')], { maxBytes: 1024 * 1024 })
  const atUnsafe = readAt(unsafe.file)
  const atCanonical = readAt(canonical.file)
  check('P667e 带路径字符的来源留在推送目录的独立文件内，不与清理后的普通来源混写', unsafe.file !== canonical.file && resolve(dirname(unsafe.file)) === resolve(ingestDir()) && basename(canonical.file) === 'escape.jsonl' && atUnsafe.nodes.length === 1 && atCanonical.nodes.length === 1 && atUnsafe.nodes[0].content === body('带路径来源') && atCanonical.nodes[0].content === body('普通来源'), `unsafe=${basename(unsafe.file)} canonical=${basename(canonical.file)}`)

  const longA = appendIngest('鲸'.repeat(200) + '甲', [item('long', '长甲')], { maxBytes: 1024 * 1024 })
  const longB = appendIngest('鲸'.repeat(200) + '乙', [item('long', '长乙')], { maxBytes: 1024 * 1024 })
  const atLongA = readAt(longA.file)
  const atLongB = readAt(longB.file)
  check('P667f 超长中文来源不撑爆文件名也不互相覆盖，仍可探测重建', longA.file !== longB.file && Buffer.byteLength(basename(longA.file), 'utf8') <= 120 && atLongA.nodes.length === 1 && atLongB.nodes.length === 1 && atLongA.nodes[0].content === body('长甲') && atLongB.nodes[0].content === body('长乙'), `nameBytes=${Buffer.byteLength(basename(longA.file), 'utf8')}/${Buffer.byteLength(basename(longB.file), 'utf8')}`)

  const reservedCon = appendIngest('CON', [item('device', '控制台名')], { maxBytes: 1024 * 1024 })
  const reservedCom = appendIngest('COM1', [item('device', '串口名')], { maxBytes: 1024 * 1024 })
  const atCon = readAt(reservedCon.file)
  const atCom = readAt(reservedCom.file)
  check('P667g 旧 DOS 设备保留名也走带摘要的普通文件，真落盘并可分别重建', reservedCon.file !== reservedCom.file && basename(reservedCon.file).startsWith('~') && basename(reservedCom.file).startsWith('~') && atCon.nodes.length === 1 && atCom.nodes.length === 1 && atCon.nodes[0].content === body('控制台名') && atCom.nodes[0].content === body('串口名'), `con=${basename(reservedCon.file).slice(0, 24)} com=${basename(reservedCom.file).slice(0, 24)}`)

  const longName = 'shared-provider-identifier-'
  const baseName = longName.slice(0, 24)
  const sourceA = appendIngest(longName + 'alpha', [item('same-uid', 'alpha', 'Alpha plan')], { maxBytes: 1024 * 1024 })
  const sourceB = appendIngest(longName + 'beta', [item('same-uid', 'beta', 'Beta plan')], { maxBytes: 1024 * 1024 })
  const sourceBase = appendIngest(baseName, [item('same-uid', 'canonical', 'Canonical plan')], { maxBytes: 1024 * 1024 })
  const firstKeys = new Map(detect({}).map((s) => [basename(s.path), s.key]))
  const alphaAt = readAt(sourceA.file)
  const betaAt = readAt(sourceB.file)
  const baseAt = readAt(sourceBase.file)
  check('P668a 同前缀超长英文来源仍用独立文件，重建后的短键与节点 ID 不再相撞', basename(sourceA.file) === longName + 'alpha.jsonl' && basename(sourceB.file) === longName + 'beta.jsonl' && alphaAt.store?.key.length > 24 && betaAt.store?.key.length > 24 && alphaAt.store.key !== betaAt.store.key && alphaAt.nodes.length === 1 && betaAt.nodes.length === 1 && alphaAt.nodes[0].id !== betaAt.nodes[0].id && alphaAt.nodes[0].content === body('alpha') && betaAt.nodes[0].content === body('beta'), `keys=${alphaAt.store?.key}/${betaAt.store?.key}`)

  check('P668b 旧 24 字符短名保持原键，不与两个超长来源的隔离键相撞', baseAt.store?.key === baseName && baseAt.nodes.length === 1 && baseAt.nodes[0].id !== alphaAt.nodes[0].id && baseAt.nodes[0].id !== betaAt.nodes[0].id && baseAt.nodes[0].provider === baseName, `key=${baseAt.store?.key}`)
  check('P668c 已有短名 legacy 键保持兼容，新增一个同前缀来源不改变另一来源的键', atLegacy.store?.key === 'p667-legacy' && firstKeys.get(basename(sourceA.file)) === alphaAt.store.key && firstKeys.get(basename(sourceB.file)) === betaAt.store.key, `legacy=${atLegacy.store?.key}`)

  const { Nebula } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/nebula.js')).href)
  observer = new Nebula({ roots: [], hygieneWarm: false, prewarmDelayMs: 60000 })
  await observer.refresh({ force: true })
  const graphA = observer.graph.nodes.filter((n) => n.title === 'Alpha plan')
  const graphB = observer.graph.nodes.filter((n) => n.title === 'Beta plan')
  const detailA = graphA.length === 1 ? observer.detail(graphA[0].id) : null
  const detailB = graphB.length === 1 ? observer.detail(graphB[0].id) : null
  check('P668d 真实星图为同 uid 的两条记录保留不同节点，详情标题、正文、来源各自一致', graphA.length === 1 && graphB.length === 1 && graphA[0].id !== graphB[0].id && detailA?.title === 'Alpha plan' && detailA?.content === body('alpha') && detailA?.provider === longName + 'alpha' && detailB?.title === 'Beta plan' && detailB?.content === body('beta') && detailB?.provider === longName + 'beta', `ids=${graphA.map((n) => n.id)}/${graphB.map((n) => n.id)} detail=${detailA?.title}/${detailA?.content}/${detailB?.title}/${detailB?.content}`)
} finally {
  if (observer) {
    clearTimeout(observer._prewarmTimer)
    try { await observer.cacheWriteDone() } catch {}
    const { closeStore } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/store.js')).href)
    closeStore()
  }
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
