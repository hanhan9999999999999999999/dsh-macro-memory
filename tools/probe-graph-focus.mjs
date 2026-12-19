import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'
import { writeHomePointer } from './_home-pointer.mjs'

const mod = (p) => import(pathToFileURL(join(root, p)).href)
let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) { pass += 1; console.log(`PASS  ${name}  ${detail}`) } else { fail += 1; console.log(`FAIL  ${name}  ${detail}`) }
}

const tmp = mkdtempSync(join(tmpdir(), 'macro-graph-'))
const home = join(tmp, 'dsh-home')
const dataDir = join(tmp, 'data')
const ws = join(tmp, 'ws')
for (const d of [home, dataDir, ws]) mkdirSync(d, { recursive: true })
process.env.DSH_HOME = home
mkdirSync(join(home, 'storages'), { recursive: true })
writeHomePointer(home)
writeFileSync(join(home, 'storages', 'workspace.json'), JSON.stringify({ unit: { name: 'workspace', version: 2 }, tables: { workspaces: { 'probe-graph': { path: ws, title: 'probe-graph' } } } }), 'utf8')
const { createMacroEngine } = await mod('lib/core/engine.js')
const { graphDeepLink, GRAPH_NEIGHBORS_DEFAULT, GRAPH_NEIGHBORS_MAX } = await mod('lib/macro/defs/graph.js')
const { GUIDE_TEXT } = await mod('lib/macro/prompt.js')
const eng = await createMacroEngine({ dataDir, homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
try {
  eng.trust(ws)
  const exec = { cwd: ws, agentId: 'probe-graph', sessionId: 'probe-graph-1' }

  check('G1 工具面正好 10 个且含 memory_graph', eng.tools.length === 10 && eng.tools.some((t) => t.name === 'memory_graph'), eng.tools.map((t) => t.name).join(','))
  const graphDef = eng.tools.find((t) => t.name === 'memory_graph')
  check('G2 memory_graph 声明只读且只有 id/neighbors 两个参数',
    /只读/.test(graphDef?.description ?? '') && JSON.stringify(Object.keys(graphDef?.parameters?.properties ?? {}).sort()) === JSON.stringify(['id', 'neighbors']),
    graphDef?.description ?? '')
  check('G3 深链编码正确且指向现有星图面板的 focus 参数',
    graphDeepLink(' abc/123 ') === '/api/memory-nebula/app?focus=abc%2F123' && readFileSync(join(root, 'vendor/dsh-memory-nebula/lib/web/app.js'), 'utf8').includes("params.get('focus')"),
    graphDeepLink(' abc/123 '))
  check('G4 手册写明 memory_graph 且总长仍在余量内', GUIDE_TEXT.includes('memory_graph') && GUIDE_TEXT.length <= 1280, `len=${GUIDE_TEXT.length}`)

  const wA = await eng.call('memory_remember', { content: '星图聚焦探针 A：蓝鲸在数字海洋里换气，尾巴带起一串气泡。', project: '探针', keywords: ['星图聚焦', '蓝鲸', '气泡'], importance: 2, level: 'fact' }, exec)
  const idA = /id=([0-9a-z][0-9a-z-]{5,})/.exec(wA.text)?.[1] ?? ''
  const wB = await eng.call('memory_remember', { content: '星图聚焦探针 B：和 A 相邻的珊瑚礁记忆。', project: '探针', keywords: ['星图聚焦', '珊瑚礁'], importance: 2, level: 'fact' }, exec)
  const idB = /id=([0-9a-z][0-9a-z-]{5,})/.exec(wB.text)?.[1] ?? ''
  const linked = await eng.call('memory_link', { a: idA, b: idB, action: 'link', note: '探针相邻' }, exec)
  check('G5 种子两条记忆并建一条真实连线', idA.length > 0 && idB.length > 0 && /已连|连上|建立|连线成功|固化连线/.test(linked.text ?? ''), `${idA.slice(0, 8)}→${idB.slice(0, 8)} ${String(linked.text).slice(0, 70)}`)

  const g = await eng.call('memory_graph', { id: idA, neighbors: 3 }, exec)
  const text = String(g.text ?? '')
  check('G6 聚焦卡片保留原文、标明焦点并给可点击深链',
    text.includes('🕸️ 星图聚焦') && text.includes('蓝鲸在数字海洋里换气') && text.includes(`[打开星图并定位这条记忆](${graphDeepLink(idA)})`) && text.includes(idA),
    text.slice(0, 120))
  check('G7 指定邻居时列出真实相连的 B（来自星图 inspect）', text.includes('连接到的记忆') && text.includes(idB.slice(0, 8)), text.includes(idB.slice(0, 8)) ? 'has-B' : text.slice(-240))

  const g0 = await eng.call('memory_graph', { id: idA, neighbors: 0 }, exec)
  const t0 = String(g0.text ?? '')
  check('G8 neighbors=0 只给卡片与深链，不列邻居', t0.includes('蓝鲸在数字海洋里换气') && t0.includes(`[打开星图并定位这条记忆](${graphDeepLink(idA)})`) && !t0.includes('连接到的记忆') && t0.includes('neighbors=0'), t0.slice(-100))

  const gd = await eng.call('memory_graph', { id: idA }, exec)
  check('G9 默认 neighbors=6 且默认结果也列出 B', String(gd.text ?? '').includes(idB.slice(0, 8)) && GRAPH_NEIGHBORS_DEFAULT === 6 && GRAPH_NEIGHBORS_MAX === 40, `default=${GRAPH_NEIGHBORS_DEFAULT}`)

  const gnone = await eng.call('memory_graph', { id: 'not-a-real-memory-id' }, exec)
  const tn = String(gnone.text ?? '')
  check('G10 不存在的 id 如实报查不到、不附深链', /没找到|查不到|未找到|不存在|没有找到/.test(tn) && !tn.includes('/api/memory-nebula/app?focus='), tn.slice(0, 140))

  let missingMsg = ''
  try {
    const gmissing = await eng.call('memory_graph', {}, exec)
    missingMsg = String(gmissing.text ?? '')
  } catch (err) {
    missingMsg = String(err?.message ?? err)
  }
  check('G11 缺 id 在装配层被挡住（不生成空卡片深链）', /缺少必填参数.*id/.test(missingMsg) && !missingMsg.includes('/api/memory-nebula/app?focus='), missingMsg.slice(0, 100))

  const { createGraph } = await mod('lib/macro/defs/graph.js')
  const stubFlow = {
    call: async () => ({ text: '星图缺省探针正文', value: { id: '0mxrncvu0-abcdefabcdefabcdefabcdefab', content: '星图缺省探针正文' } }),
    flushLinks: async () => {},
    tryCall: async () => ({ entry: undefined, def: undefined, value: undefined, text: '星图邻居这次没完成：nebula_inspect 没装配。' }),
  }
  const noStar = await createGraph({ flow: stubFlow, config: {}, meowDir: () => '.dsh-meow' }).execute({ id: '0mxrncvu0-abcdefabcdefabcdefabcdefab', neighbors: 3 }, { cwd: ws, visibility: { hidden: null } })
  const tNo = String(noStar ?? '')
  check('G12 星图未就绪时如实说缺、仍保留卡片与深链且不伪造邻居段', tNo.includes('星图缺省探针正文') && tNo.includes('/api/memory-nebula/app?focus=') && /星图.*(没|未).*(完成|答上来|查成|查到)|没有邻居段/.test(tNo) && !tNo.includes('连接到的记忆'), tNo.slice(-140))

  const clientSrc = readFileSync(join(root, 'lib/core/client.js'), 'utf8')
  check('G13 memory_graph 在客户端只读集合中（服务断线时不会排进待补写队列）', /READONLY_TOOLS\s*=\s*new Set\(\[[^\]]*'memory_graph'/.test(clientSrc), 'READONLY_TOOLS')

  check('P630a 工具说明和常驻手册讲清关系视角与时机（问关系先用它，单纯全文用 memory_read）',
    /关系地图/.test(graphDef?.description ?? '') && /memory_read/.test(graphDef?.description ?? '') && /关系地图/.test(GUIDE_TEXT) && /(为何|为什么).*先.*memory_graph|memory_graph.*先.*(问|用)/.test(GUIDE_TEXT) && GUIDE_TEXT.length <= 1280,
    `len=${GUIDE_TEXT.length} desc=${graphDef?.description ?? ''}`)
  check('P630b 关系地图把边类型译成人话、保留权重证据，并声明权重不是真伪判断',
    text.includes('关系地图') && text.includes('人工连线') && !text.includes('[explicit 1.00]') && /证据：/.test(text) && /权重.*不是.*真伪|关联强度.*不是.*真伪/.test(text),
    text.slice(-320))
  check('P630c 最相关的可读邻居自动带上有界摘要，不必再逐条开 memory_read',
    /摘要：/.test(text) && text.includes('和 A 相邻的珊瑚礁记忆'),
    text.slice(-420))

  const wC = await eng.call('memory_remember', { content: 'P630 邻居丙：潮汐表最后更新在冬至，用来核对珊瑚观测日期。', project: '探针', keywords: ['星图聚焦', '潮汐表'], importance: 2, level: 'fact' }, exec)
  const wD = await eng.call('memory_remember', { content: 'P630 邻居丁：浮标电量偏低，阴天时充电效率会下降。', project: '探针', keywords: ['星图聚焦', '浮标电量'], importance: 2, level: 'fact' }, exec)
  const wE = await eng.call('memory_remember', { content: 'P630 邻居戊：夜航日志需要同时记录风速与能见度。', project: '探针', keywords: ['星图聚焦', '夜航日志'], importance: 2, level: 'fact' }, exec)
  const idOf = (w) => /id=([0-9a-z][0-9a-z-]{5,})/.exec(w.text)?.[1] ?? ''
  const idsRest = [idOf(wC), idOf(wD), idOf(wE)]
  const linkReceipts630 = []
  for (const id of idsRest) linkReceipts630.push(String((await eng.call('memory_link', { a: idA, b: id, action: 'link', note: 'P630 多条邻居' }, exec)).text ?? ''))
  const db630 = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'), { readOnly: true })
  const counters630 = () => Object.fromEntries(['fact'].map((t) => [t, db630.prepare(`SELECT id, hit_count, read_count, last_accessed_at FROM ${t} WHERE id IN (?,?,?,?,?) ORDER BY id`).all(idA, idB, ...idsRest)]))
  const before630 = counters630()
  const wide = await eng.call('memory_graph', { id: idA, neighbors: 6 }, exec)
  const wideText = String(wide.text ?? '')
  const after630 = counters630()
  db630.close()
  const previewCount630 = (wideText.match(/摘要：/g) || []).length
  check('P630d 多条邻居全部列关系，但自动摘要有上限：最多三条，不把整片邻居正文灌进上下文',
    idsRest.length === 3 && idsRest.every((id) => id && wideText.includes(id)) && previewCount630 === 3 && linkReceipts630.every((t) => t.includes('已固化连线')),
    `ids=${idsRest.length} previews=${previewCount630} seen=${JSON.stringify(idsRest.map((id) => wideText.includes(id)))}`)
  check('P630e 带邻居摘要的关系地图仍是只读：中心及邻居的命中、阅读和最近访问计数都不变',
    JSON.stringify(before630) === JSON.stringify(after630),
    `${JSON.stringify(before630)} -> ${JSON.stringify(after630)}`)

  const visibleId = '0mvisibl-abcdefabcdefabcdefabcdefab'
  const secretId = '0msecret-abcdefabcdefabcdefabcdefab'
  const extraId = '0mnowhy00-abcdefabcdefabcdefabcdefab'
  const previewAsked = []
  const mapFlow = {
    call: async (name, args) => {
      if (name !== 'memory_read') return { text: '非读取调用', value: {} }
      previewAsked.push(args.id)
      if (args.id === visibleId) return { text: '可见邻居摘要全文', value: { id: visibleId, found: true, content: '可见邻居摘要：潮汐表已核对，下一次观测在清晨。' } }
      if (args.id === extraId) return { text: '无文字证据邻居全文', value: { id: extraId, found: true, content: '无文字证据邻居摘要：需要人工确认是否真的相关。' } }
      return { text: '中心卡片正文', value: { id: '0mcenter0-abcdefabcdefabcdefabcdefab', found: true, content: '中心卡片正文' } }
    },
    flushLinks: async () => {},
    tryCall: async () => ({
      entry: { name: 'nebula_inspect' }, def: {}, value: undefined,
      text: [
        '## 连接到的记忆（3/3）',
        '- [semantic 0.66] 可见邻居  ·  probe-graph  ·  fact',
        `  id: ${visibleId}`, '  证据：共享关键词：潮汐表',
        '- [semantic 0.62] 私密邻居  ·  probe-graph  ·  fact',
        `  id: ${secretId}`, '  证据：共享关键词：只给甲',
        '- [hebbian 0.40] 无证据邻居  ·  probe-graph  ·  fact',
        `  id: ${extraId}`,
      ].join('\n'),
    }),
  }
  const mapOut = String(await createGraph({ flow: mapFlow, config: {}, meowDir: () => '.dsh-meow' }).execute(
    { id: '0mcenter0-abcdefabcdefabcdefabcdefab', neighbors: 6 }, { cwd: ws, visibility: { hidden: new Set([secretId]) } }) ?? '')
  const triedSecret = previewAsked.includes(secretId)
  check('P630f 关系地图再次守私密：隐藏邻居不展示、不取摘要；无文字证据时如实说明而不编造',
    !triedSecret && !mapOut.includes(secretId) && !mapOut.includes('只给甲') && mapOut.includes('可见邻居摘要') && mapOut.includes('无文字证据邻居摘要') && /未提供文字证据/.test(mapOut) && previewAsked.includes(visibleId) && previewAsked.includes(extraId),
    `asked=${JSON.stringify(previewAsked)} tail=${mapOut.slice(-280)}`)

  const iso = await eng.call('memory_remember', { content: 'P630 孤岛：单独记录的一次月相，没有直接相连的其它条目。', project: '探针-孤岛', keywords: ['月相观察'], importance: 2, level: 'fact' }, exec)
  const idIso = /id=([0-9a-z][0-9a-z-]{5,})/.exec(iso.text)?.[1] ?? ''
  const isoOut = String((await eng.call('memory_graph', { id: idIso, neighbors: 6 }, exec)).text ?? '')
  check('P630g 没有直接邻居时说清边界并给出下一步（不把孤立误报为星图没查到）',
    idIso.length > 0 && /没有直接相连|没有直接邻居|暂无直接/.test(isoOut) && /memory_search/.test(isoOut) && !/这次没查成|图里没有 id|没有邻居段/.test(isoOut),
    isoOut.slice(-220))

  let p549Flushes = 0
  const p549Flow = {
    call: async () => ({ text: 'P549 只读正文', value: { id: '0mp549aa-abcdefabcdefabcdefabcdefab', content: 'P549 只读正文', status: 'active' } }),
    flushLinks: async () => { p549Flushes += 1 },
    tryCall: async () => ({ entry: undefined, def: undefined, value: undefined, text: '星图邻居这次没完成：探针未接星图。' }),
  }
  const p549Card = await createGraph({ flow: p549Flow, config: {}, meowDir: () => '.dsh-meow' }).execute(
    { id: '0mp549aa-abcdefabcdefabcdefabcdefab', neighbors: 0 }, { cwd: ws, visibility: { hidden: null } })
  check('P549a 只读聚焦不触发待补连线或摘账', p549Flushes === 0 && String(p549Card).includes('P549 只读正文'), `flushes=${p549Flushes}`)

  const w549 = await eng.call('memory_remember', { content: 'P549 只读计数正对照：海面月光不改变库里的使用次数。', project: '探针', keywords: ['只读计数', '海面月光'], importance: 2, level: 'fact' }, exec)
  const id549 = /id=([0-9a-z][0-9a-z-]{5,})/.exec(w549.text)?.[1] ?? ''
  const db549 = new DatabaseSync(join(ws, '.dsh-meow', 'memory.db'), { readOnly: true })
  const readCount549 = () => db549.prepare('SELECT hit_count, read_count, last_accessed_at FROM fact WHERE id = ?').get(id549)
  const before549 = readCount549()
  const card549 = await eng.call('memory_graph', { id: id549, neighbors: 0 }, exec)
  const after549 = readCount549()
  check('P549b 聚焦卡片不改访问次数或最后访问时间，正文正常返回',
    id549.length > 0 && String(card549.text ?? '').includes('海面月光') && JSON.stringify(before549) === JSON.stringify(after549),
    `${JSON.stringify(before549)} -> ${JSON.stringify(after549)}`)
  const plainRead549 = await eng.call('memory_read', { id: id549, neighbors: 0 }, exec)
  const afterPlain549 = readCount549()
  db549.close()
  check('P549c 普通 memory_read 仍按原口径记一次阅读与最近访问',
    String(plainRead549.text ?? '').includes('海面月光') && afterPlain549.read_count === after549.read_count + 1 && Number(afterPlain549.last_accessed_at) > Number(after549.last_accessed_at),
    `${JSON.stringify(after549)} -> ${JSON.stringify(afterPlain549)}`)

  console.log(`\n${pass} passed, ${fail} failed`)
  if (fail) process.exitCode = 1
} finally {
  await eng.close?.()
  try { rmSync(tmp, { recursive: true, force: true }) } catch {}
}
