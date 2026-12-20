import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const oldHome = process.env.DSH_HOME
const oldWarm = process.env.NEBULA_HYGIENE_WARM
const p673Box = mkdtempSync(join(tmpdir(), 'nebula-share-p673-'))
const p673Home = join(p673Box, 'home')
const p673Parent = join(p673Box, 'workspaces')
process.env.DSH_HOME = p673Home
process.env.NEBULA_HYGIENE_WARM = '0'

const { buildShareHtml, sliceShareGraph } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/share.js')).href)
const { Nebula } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/nebula.js')).href)
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib/core/engine.js')).href)
const { closeStore } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/store.js')).href)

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

function fixture(anchorImportance) {
  const mk = (id, importance, hits, createdAt) => ({
    id, uid: id, title: id, label: id, ws: '/ws/focus', wsTitle: '关注切片探针', cluster: 'focus',
    level: 'fact', status: 'active', importance, hits, createdAt, updatedAt: createdAt,
    project: 'focus-project', keywords: [], sessionId: 'focus-session', content: `BODY:${id}`,
  })
  const nodes = [
    mk('anchor-low', anchorImportance, 0, 1),
    mk('peer-a', 4, 40, 10),
    mk('peer-b', 4, 30, 9),
    mk('peer-c', 3, 30, 8),
    mk('peer-d', 2, 20, 7),
    mk('peer-e', 2, 10, 6),
    mk('far-high', 4, 100, 11),
    mk('outsider-high', 4, 1000, 12),
  ]
  const edges = ['peer-a', 'peer-b', 'peer-c', 'peer-d', 'peer-e'].map((id, j) => ({
    s: 0, d: j + 1, w: 0.8, t: 'same_project', curated: false,
  }))
  edges.push({ s: 1, d: 6, w: 0.7, t: 'same_keyword', curated: false })
  const rawById = new Map(nodes.map((n) => [n.id, n]))
  const calls = []
  return {
    calls,
    signature: 'p669',
    index: { rawById },
    nodes,
    isGlobalProject: () => false,
    publicGraph(opts = {}) {
      calls.push(opts)
      if (!opts.all) throw new Error('快照必须请求整张公开图')
      return {
        nodes: nodes.map((n) => ({
          id: n.id, label: n.label, ws: n.wsTitle, cluster: n.cluster, level: n.level,
          status: n.status, project: n.project, importance: n.importance, hits: n.hits, createdAt: n.createdAt,
        })),
        edges, clusters: [], stats: {}, sources: [], inventory: null,
      }
    },
    overview: () => ({
      stats: {}, workspaces: [], sources: [], cards: null,
      truth: { total: nodes.length, groups: [], scoped: false }, externals: null, hygiene: null,
    }),
  }
}

const sortedIds = (out) => out.graph.nodes.map((n) => n.id).sort().join(',')
const focus = { kind: 'focus', value: 'anchor-low' }
const low = fixture(1)

const trimmed = sliceShareGraph(low, focus, { hops: 1, limit: 3 })
const trimmedIds = trimmed.graph.nodes.map((n) => n.id)
check(
  'P669a 关注切片裁剪后保留低重要度起点，其余名额仍取最高优先级的两个相邻节点',
  trimmedIds.length === 3 && trimmedIds.includes('anchor-low') &&
    ['peer-a', 'peer-b'].every((id) => trimmedIds.includes(id)) &&
    !['peer-c', 'peer-d', 'peer-e', 'far-high', 'outsider-high'].some((id) => trimmedIds.includes(id)),
  `ids=${trimmedIds.join(',')}`,
)
check(
  'P669b 保留的起点带正确正文、度数与切片内边，裁剪计数和策略如实',
  trimmed.graph.nodes.find((n) => n.id === 'anchor-low')?.content === 'BODY:anchor-low' &&
    trimmed.graph.nodes.find((n) => n.id === 'anchor-low')?.degree === 2 && trimmed.graph.edges.length === 2 &&
    trimmed.graph.edges.every((e) => trimmed.graph.nodes[e.s]?.id === 'anchor-low' || trimmed.graph.nodes[e.d]?.id === 'anchor-low') &&
    trimmed.scope.trimmed?.cap === 3 && trimmed.scope.trimmed.total === 6 && trimmed.scope.trimmed.shown === 3 &&
    trimmed.scope.trimmed.by === 'anchor+importance' && trimmed.scope.label.includes('anchor-low') && trimmed.scope.label.includes('已裁剪 3 / 6'),
  `degree=${trimmed.graph.nodes.find((n) => n.id === 'anchor-low')?.degree} edges=${trimmed.graph.edges.length} trimmed=${JSON.stringify(trimmed.scope.trimmed)}`,
)

const one = sliceShareGraph(low, focus, { hops: 1, limit: 1 })
check(
  'P669c 关注切片上限一条时只写起点，不拿高重要度邻居顶替，也不残留失去端点的边',
  sortedIds(one) === 'anchor-low' && one.graph.edges.length === 0 && one.graph.nodes[0].degree === 0 && one.scope.trimmed?.shown === 1,
  `ids=${sortedIds(one)} edges=${one.graph.edges.length}`,
)

const whole = sliceShareGraph(low, focus, { hops: 1 })
check(
  'P669d 未超限的关注切片仍只收跳数内节点，起点与五个直接邻居齐全，不含二跳或无关节点',
  sortedIds(whole) === 'anchor-low,peer-a,peer-b,peer-c,peer-d,peer-e' && whole.scope.trimmed === null && whole.graph.edges.length === 5 && low.calls.every((c) => c.all === true),
  `ids=${sortedIds(whole)} trimmed=${whole.scope.trimmed}`,
)

const high = fixture(5)
const already = sliceShareGraph(high, focus, { hops: 1, limit: 3 })
check(
  'P669e 高重要度起点原本就在前列时结果仍恰为起点与两个最高优先级邻居',
  sortedIds(already) === 'anchor-low,peer-a,peer-b' && already.scope.trimmed?.shown === 3,
  `ids=${sortedIds(already)} by=${already.scope.trimmed?.by}`,
)

const workspace = sliceShareGraph(low, { kind: 'ws', value: '关注切片探针' }, { limit: 3 })
const project = sliceShareGraph(low, { kind: 'project', value: 'focus-project' }, { limit: 3 })
check(
  'P669f 非关注的工作区切片仍纯按重要度与访问量裁剪，低重要度节点照旧落选',
  sortedIds(workspace) === 'far-high,outsider-high,peer-a' && workspace.scope.trimmed?.by === 'importance' && workspace.scope.trimmed?.total === 8,
  `ids=${sortedIds(workspace)} trimmed=${JSON.stringify(workspace.scope.trimmed)}`,
)
check(
  'P669g 非关注的项目切片也保持原排序与裁剪口径',
  sortedIds(project) === 'far-high,outsider-high,peer-a' && project.scope.trimmed?.by === 'importance' && project.scope.trimmed?.total === 8,
  `ids=${sortedIds(project)} trimmed=${JSON.stringify(project.scope.trimmed)}`,
)

const html = await buildShareHtml(low, { version: 'p669', build: 1 }, { scope: focus, hops: 1, limit: 3 })
const m = /<script type="application\/json" id="nebula-snapshot-data">([\s\S]*?)<\/script>/.exec(html.html)
const data = m ? JSON.parse(m[1]) : null
const idAt = data?.graph?.nodeColumns?.indexOf('id') ?? -1
const bodyAt = data?.graph?.nodeColumns?.indexOf('content') ?? -1
const rows = data?.graph?.nodes ?? []
const exported = rows.map((row) => ({ id: row[idAt], body: row[bodyAt] }))
check(
  'P669h 下载的离线快照真实载荷含低重要度起点及其正文和两条相邻连边，裁掉的二跳与无关节点不进文件',
  html.nodes === 3 && html.edges === 2 && idAt >= 0 && bodyAt >= 0 && exported.length === 3 &&
    exported.some((n) => n.id === 'anchor-low' && n.body === 'BODY:anchor-low') &&
    exported.some((n) => n.id === 'peer-a' && n.body === 'BODY:peer-a') &&
    exported.some((n) => n.id === 'peer-b' && n.body === 'BODY:peer-b') &&
    !['BODY:peer-c', 'BODY:peer-d', 'BODY:peer-e', 'BODY:far-high', 'BODY:outsider-high'].some((body) => html.html.includes(body)) &&
    data.scope.kind === 'focus' && data.scope.value === 'anchor-low' && data.scope.trimmed?.by === 'anchor+importance',
  `nodes=${html.nodes} edges=${html.edges} exported=${JSON.stringify(exported.map((n) => n.id))}`,
)
check(
  'P669i 裁剪提示向读者说明关注节点优先保留，条数与范围信息保留',
  html.html.includes('这是一份裁剪过的离线快照：已写入 3 / 6 条（按重要度与访问量取前 3 条，并优先保留关注节点）') &&
    html.html.includes('已裁剪 3 / 6 条'),
  `bytes=${html.bytes}`,
)

// [local-patch 2026-12-20 P673] 离线快照是主动拿出去的文件：只保留匿名图标识，
// 不把本机路径型签名和内部 lastError 带出去；本地 /graph 诊断仍照旧保留。
const p673Observers = []
let p673Engine = null
try {
  mkdirSync(p673Home, { recursive: true })
  mkdirSync(p673Parent, { recursive: true })
  const brokenWs = join(p673Parent, 'p673-private-workspace')
  mkdirSync(join(brokenWs, '.dsh-meow'), { recursive: true })
  writeFileSync(join(brokenWs, '.dsh-meow', 'memory.db'), 'P673 intentionally unreadable local fixture\n')
  const visibleWs = join(p673Parent, 'p673-visible-workspace')
  mkdirSync(visibleWs, { recursive: true })
  p673Engine = await createMacroEngine({ dataDir: join(p673Box, 'engine-data'), homeDir: p673Home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
  await p673Engine.trust(visibleWs)
  const as = { cwd: visibleWs, agentId: 'p673-author', sessionId: 'p673-session' }
  const memory = (content, importance) => p673Engine.call('memory_remember', { content, level: 'fact', project: 'p673-project', keywords: ['p673', 'visible', 'project', 'export', 'snapshot', 'nebula', 'memory', 'share'], importance }, as)
  await memory('P673_VISIBLE_BODY 用来验证从真实工作区导出一张仍然可用的星图快照。', 3)
  await memory('P673_VISIBLE_SECOND 用来验证限额裁剪后的离线快照仍然匿名且完整可用。', 4)
  const healthyParent = join(p673Box, 'healthy-workspaces')
  const healthyWs = join(healthyParent, 'p673-visible-clean')
  mkdirSync(healthyWs, { recursive: true })
  await p673Engine.trust(healthyWs)
  const healthyAs = { ...as, cwd: healthyWs, sessionId: 'p673-clean-session' }
  for (const content of ['P673_CLEAN_ONE 只保留健康来源时的第一条可见记忆。', 'P673_CLEAN_TWO 只保留健康来源时的第二条可见记忆。']) {
    await p673Engine.call('memory_remember', { content, level: 'fact', project: 'p673-clean', keywords: ['p673', 'visible', 'project', 'export', 'snapshot', 'nebula', 'memory', 'share'], importance: 3 }, healthyAs)
  }

  const all = new Nebula({ roots: [p673Parent], hygieneWarm: false, prewarmDelayMs: 60000 })
  p673Observers.push(all)
  await all.refresh({ force: true })
  await all.cacheWriteDone()
  const rawGraph = all.publicGraph({ all: true })
  check(
    'P673a 真实来源混合健康库与坏库：快照仍含可见记忆，本地 publicGraph 仍保留诊断供在线面板使用',
    all.storeErrors.length === 1 && rawGraph.lastError === all.lastError && rawGraph.lastError.includes('读不动 memory.db') &&
      rawGraph.nodes.length === 2 && all.signature.includes(p673Box),
    `nodes=${rawGraph.nodes.length} errors=${all.storeErrors.length} rawSigLeaks=${all.signature.includes(p673Box)}`,
  )

  const extract = async (nebula, opts = {}) => {
    const out = await buildShareHtml(nebula, { version: 'p673', build: 1 }, opts)
    const match = /<script type="application\/json" id="nebula-snapshot-data">([\s\S]*?)<\/script>/.exec(out.html)
    return { out, data: match ? JSON.parse(match[1]) : null }
  }
  const strings = (value, out = []) => {
    if (typeof value === 'string') out.push(value)
    else if (Array.isArray(value)) for (const item of value) strings(item, out)
    else if (value && typeof value === 'object') for (const item of Object.values(value)) strings(item, out)
    return out
  }
  const leaksLocalPath = (data, value = data, at = 'data', out = [], seen = new WeakSet()) => {
    if (typeof value === 'string') {
      if (value.includes(p673Box)) out.push(`${at}=${value.slice(0, 110)}`)
    } else if (value && typeof value === 'object') {
      if (seen.has(value)) return out
      seen.add(value)
      if (Array.isArray(value)) value.forEach((item, i) => leaksLocalPath(data, item, `${at}[${i}]`, out, seen))
      else for (const [key, item] of Object.entries(value)) leaksLocalPath(data, item, `${at}.${key}`, out, seen)
    }
    return out
  }
  const decodeNodes = (data) => {
    const cols = data?.graph?.nodeColumns || []
    return (data?.graph?.nodes || []).map((row) => Object.fromEntries(cols.map((key, i) => [key, row[i]])))
  }

  const full = await extract(all)
  const fullNodes = decodeNodes(full.data)
  check(
    'P673b 整库离线快照保留两条可见正文，数据区没有本机工作区路径，顶层图标识改为不含来源指纹的固定匿名值',
    fullNodes.length === 2 && fullNodes.some((n) => n.content === 'P673_VISIBLE_BODY 用来验证从真实工作区导出一张仍然可用的星图快照。') &&
      fullNodes.some((n) => n.content === 'P673_VISIBLE_SECOND 用来验证限额裁剪后的离线快照仍然匿名且完整可用。') &&
      full.data?.sig === 'snapshot' && leaksLocalPath(full.data).length === 0,
    `nodes=${fullNodes.length} sig=${full.data?.sig} pathLeaks=${leaksLocalPath(full.data).length} leakText=${JSON.stringify(leaksLocalPath(full.data).map((s) => s.slice(0, 140)))}`,
  )

  const focusId = fullNodes.find((n) => n.content?.startsWith('P673_VISIBLE_SECOND'))?.id
  const scoped = [
    ['工作区', { scope: { kind: 'ws', value: 'p673-visible-workspace' } }, (d, rows) => d.scope?.kind === 'ws' && rows.length === 2],
    ['项目', { scope: { kind: 'project', value: 'p673-project' } }, (d, rows) => d.scope?.kind === 'project' && rows.length === 2],
    ['关注起点', { scope: { kind: 'focus', value: focusId } }, (d, rows) => d.scope?.kind === 'focus' && rows.length === 1 && rows[0].id === focusId],
    ['限额裁剪', { limit: 1 }, (d, rows) => rows.length === 1 && d.scope?.trimmed?.shown === 1 && d.scope?.trimmed?.total === 2],
  ]
  const scopedResults = []
  for (const [label, opts, valid] of scoped) {
    const res = await extract(all, opts)
    const rows = decodeNodes(res.data)
    scopedResults.push({
      label,
      ok: Boolean(res.data) && valid(res.data, rows) && !Object.hasOwn(res.data.graph || {}, 'lastError') && !Object.hasOwn(res.data, 'lastError') && leaksLocalPath(res.data).length === 0,
      detail: `${res.data?.scope?.kind}/${rows.length} errorKey=${Object.hasOwn(res.data?.graph || {}, 'lastError')} leaks=${leaksLocalPath(res.data).length}`,
    })
  }
  check(
    'P673c 整库、工作区、项目、关注起点与限额裁剪五条导出路径都不带本机路径或内部 lastError，裁后仍有正确节点',
    scopedResults.length === 4 && scopedResults.every((x) => x.ok),
    scopedResults.map((x) => `${x.label}:${x.ok}(${x.detail})`).join(' / '),
  )

  const syncAll = sliceShareGraph(all, null, {})
  const syncFocus = sliceShareGraph(all, { kind: 'focus', value: focusId }, { hops: 1 })
  check(
    'P673d 同步切片壳（MCP/直接调用）同样不返回 graph.lastError，也不含本机路径，整库与关注切片各自保留应有的节点',
    !Object.hasOwn(syncAll.graph || {}, 'lastError') && !Object.hasOwn(syncFocus.graph || {}, 'lastError') &&
      syncAll.graph.nodes.length === 2 && syncFocus.graph.nodes.length === 1 && syncFocus.graph.nodes[0].id === focusId &&
      leaksLocalPath(syncAll).length === 0 && leaksLocalPath(syncFocus).length === 0,
    `keys=${Object.keys(syncAll.graph || {}).join(',')}`,
  )

  const errorsSeen = full.data?.overview?.readErrors || []
  check(
    'P673e 诊断说明保留且只含安全字段：读者仍看到哪个来源读不动与原因，但 overview 与 graph.sources 不带路径、数据库位置或内部错误字段',
    errorsSeen.length === 1 && errorsSeen[0].key === 'p673-private-workspace' && errorsSeen[0].title === 'p673-private-workspace' &&
      errorsSeen[0].error.includes('读不动 memory.db') && !Object.hasOwn(errorsSeen[0], 'path') && !Object.hasOwn(full.data.overview || {}, 'lastError') &&
      full.data?.graph?.sources?.some((s) => s.key === 'p673-private-workspace' && s.size === 44 && Object.keys(s).sort().join(',') === 'key,size,title') &&
      errorsSeen.every((e) => !strings(e).some((text) => text.includes(p673Box))),
    `errors=${JSON.stringify(errorsSeen)}`,
  )

  const healthy = new Nebula({ roots: [healthyParent], hygieneWarm: false, prewarmDelayMs: 60000 })
  p673Observers.push(healthy)
  await healthy.refresh({ force: true })
  await healthy.cacheWriteDone()
  const cleanExport = await extract(healthy)
  check(
    'P673f 正对照：所有来源健康、lastError 为空时，本地签名仍含本机路径，但导出的匿名 sig 不泄漏路径，两条正常记忆全部保留',
    healthy.lastError === '' && healthy.signature.includes(p673Box) && cleanExport.data?.sig === 'snapshot' && leaksLocalPath(cleanExport.data).length === 0 && decodeNodes(cleanExport.data).length === 2,
    `cleanError=${JSON.stringify(healthy.lastError)} sig=${cleanExport.data?.sig} leaks=${leaksLocalPath(cleanExport.data).length} leakText=${JSON.stringify(leaksLocalPath(cleanExport.data).map((s) => s.slice(0, 140)))}`,
  )

  const marker = 'P673Owner'
  const privatePath = 'C:\\Users\\P673Owner\\nebula-private\\sources.json'
  const inspectorGraph = healthy.publicGraph({ all: true })
  const inspectorOverview = healthy.overview({ hygiene: false })
  const warningSource = {
    publicGraph: () => ({ ...inspectorGraph, lastError: 'SQLITE_ERROR ' + privatePath }),
    overview: () => ({
      ...inspectorOverview,
      dbPath: privatePath,
      lastError: 'raw ' + privatePath,
      lastSignature: 'meow:' + privatePath,
      warnings: [
        { code: 'store-recovered', path: privatePath, movedTo: privatePath + '.bad', message: 'raw ' + privatePath },
        { code: 'config-unreadable', message: 'raw ' + privatePath },
        { code: 'source-truncated', store: '笔记', id: privatePath, maxFiles: 10, message: 'raw ' + privatePath },
        { code: 'large-library', nodes: 123, buildMs: 4500, message: 'raw ' + privatePath },
      ],
      externals: { home: privatePath, items: [{ id: 'hindsight', name: 'Hindsight', ok: true, note: '可读', home: privatePath }] },
      sources: [{ key: 'notes', title: '笔记', size: 2, path: privatePath, db: privatePath, error: privatePath }],
    }),
  }
  const warningsOut = JSON.parse(JSON.stringify(sliceShareGraph(warningSource, null, {})))
  const publicWarnings = warningsOut.overview?.warnings || []
  check(
    'P673g 恢复/配置/截断/大库告示仍保留并说明原因，但丢开本机诊断字段，重建文案与外部来源投影不夹带路径',
    Object.keys(warningsOut.graph).includes('lastError') === false &&
      ['dbPath', 'lastError', 'lastSignature'].every((key) => !Object.hasOwn(warningsOut.overview || {}, key)) &&
      publicWarnings.map((w) => w.code).join(',') === 'store-recovered,config-unreadable,source-truncated,large-library' &&
      publicWarnings.every((w) => typeof w.message === 'string' && w.message.length > 0) &&
      publicWarnings[2]?.store === '笔记' && publicWarnings[2]?.maxFiles === 10 && !Object.hasOwn(publicWarnings[2], 'id') &&
      publicWarnings[3]?.nodes === 123 && publicWarnings[3]?.buildMs === 4500 &&
      warningsOut.overview?.externals?.items?.length === 1 && warningsOut.overview.externals.items[0].name === 'Hindsight' &&
      !Object.hasOwn(warningsOut.overview.externals, 'home') && Object.keys(warningsOut.overview.externals.items[0]).sort().join(',') === 'id,name,note,ok' &&
      warningsOut.overview?.sources?.every((s) => Object.keys(s).sort().join(',') === 'key,size,title') &&
      !JSON.stringify(warningsOut).includes(marker) && !JSON.stringify(warningsOut).includes('SQLITE_ERROR'),
    `warnings=${JSON.stringify(publicWarnings)} externals=${JSON.stringify(warningsOut.overview?.externals)}`,
  )
} finally {
  for (const observer of p673Observers) {
    clearTimeout(observer._prewarmTimer)
    try { await observer.cacheWriteDone() } catch {}
  }
  try { closeStore() } catch {}
  if (oldHome === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = oldHome
  if (oldWarm === undefined) delete process.env.NEBULA_HYGIENE_WARM
  else process.env.NEBULA_HYGIENE_WARM = oldWarm
  try { rmSync(p673Box, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch {}
}

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
