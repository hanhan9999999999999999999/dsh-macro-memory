import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const { buildShareHtml, sliceShareGraph } = await import(pathToFileURL(join(root, 'vendor/dsh-memory-nebula/lib/host/share.js')).href)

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

console.log(`\n${failed === 0 ? 'ALL PASS' : 'FAILED'}：${passed}/${passed + failed}`)
process.exitCode = failed === 0 ? 0 : 1
