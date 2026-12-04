#!/usr/bin/env node
// [0.34.0] 同题折叠的闸：同一句话在库里存成多份时，检索结果里只许占一个名额。
//
// 为什么要有这条：真库 4,654 节点 / 60 条取样实测——48% 的查询至少有一条名额被同题副本占着，
// 平均每查 1.40 条，最极端的一条 12 条里 9 条是同一句话的不同版本。名额是有限资源。
// 六条判据各自会悄悄坏，所以分开钉：
//   R1 折叠生效：同标题的多条只留一条，其余进 also（id 一个不丢）
//   R2 计数对得上：folded == 被折掉的条数
//   R3 阴性对照：foldSameTitle:false 与折叠前逐位相同（无 also、folded=0、条数不少）
//   R4 跨层也折：同一句话既存成 fact 又存成 topic，仍只占一个名额
//   R5 短标题不折：「收到」「好的」不构成同题证据，宁可留重复也不许把不相干的折一起
//   R6 首条不动：折叠不改保留条目的分数与名次
import { root as ROOT } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

let pass = 0
let fail = 0
const ok = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const { recall } = await import(pathToFileURL(join(ROOT, 'vendor', 'dsh-memory-nebula', 'lib', 'host', 'recall.js')).href)
const { formatHits } = await import(pathToFileURL(join(ROOT, 'vendor', 'dsh-memory-nebula', 'lib', 'index.js')).href)

const Q = '折叠验证共用词'
const SAME = '折叠验证共用词：同一句话的第一版'
const doc = (id, title, extra = {}) => ({
  id,
  title,
  content: `${title}。正文里也带折叠验证共用词，讲的是同一件事的不同版本。`,
  level: 'fact',
  wsTitle: '测试区',
  preview: title,
  importance: 2,
  project: '测试项目',
  status: 'active',
  keywords: ['测试'],
  ...extra,
})

const NODES = [
  doc('a1', SAME),
  doc('a2', SAME),
  doc('a3', SAME),
  doc('b1', '折叠验证共用词：另一件不同的事'),
  doc('b2', '折叠验证共用词：第三件事'),
]
const graph = { nodes: NODES, edges: [] }

const on = recall(graph, Q, { limit: 12 })
const off = recall(graph, Q, { limit: 12, foldSameTitle: false })
const idsOf = (hits) => hits.map((h) => h.id)
const sameCount = (hits) => hits.filter((h) => String(h.title) === SAME).length
const keepA = on.hits.find((h) => String(h.title) === SAME)

// ── R1 折叠生效 ──
ok('R1 折叠生效：同标题三条只留一条，其余两个 id 进 also（一个不丢）',
  sameCount(on.hits) === 1 &&
    Array.isArray(keepA?.also) &&
    keepA.also.length === 2 &&
    ['a2', 'a3'].every((id) => keepA.also.includes(id)),
  `同题 ${sameCount(on.hits)} 条 / also=${JSON.stringify(keepA?.also ?? null)}`)

// ── R2 计数 ──
ok('R2 计数对得上：folded 恰好等于被折掉的条数（多的那两条）',
  on.folded === 2 && off.folded === 0,
  `折叠 folded=${on.folded} 基线 folded=${off.folded}`)

// ── R3 阴性对照 ──
{
  const noAlso = off.hits.every((h) => h.also === undefined)
  ok('R3 阴性对照：foldSameTitle:false 回到折叠前——三条都在、无 also、条数不少',
    sameCount(off.hits) === 3 && noAlso && off.hits.length >= on.hits.length,
    `基线同题 ${sameCount(off.hits)} 条 / ${off.hits.length} 总条 · 折叠后 ${on.hits.length} 条`)
}

// ── R4 跨层也折 ──
{
  const g2 = {
    nodes: [doc('c1', SAME), doc('c2', SAME, { level: 'topic' }), doc('c3', SAME, { level: 'lesson', wsTitle: '另一个区' })],
    edges: [],
  }
  const r = recall(g2, Q, { limit: 12 })
  const hit = r.hits.find((h) => String(h.title) === SAME)
  ok('R4 跨层也折：同一句话存成 fact/topic/lesson、跨工作区，仍只占一个名额',
    sameCount(r.hits) === 1 && (hit?.alsoCount ?? 0) === 2,
    `同题 ${sameCount(r.hits)} 条 / alsoCount=${hit?.alsoCount ?? 0}`)
}

// ── R5 短标题不折 ──
{
  const g3 = { nodes: [doc('s1', '收到'), doc('s2', '收到'), doc('s3', '好的嗯')], edges: [] }
  const r = recall(g3, '收到 好的嗯', { limit: 12 })
  const shortKeep = r.hits.filter((h) => ['收到', '好的嗯'].includes(String(h.title)))
  ok('R5 短标题不折：不到 8 个字的标题不算同题证据，两条「收到」都留着',
    shortKeep.length >= 2 && shortKeep.every((h) => h.also === undefined),
    `短标题保留 ${shortKeep.length} 条 / folded=${r.folded}`)
}

// ── R6 首条不动 ──
{
  const wasScore = off.hits.find((h) => h.id === keepA?.id)?.score
  const posOn = idsOf(on.hits).indexOf(keepA?.id)
  const posOff = idsOf(off.hits).indexOf(keepA?.id)
  ok('R6 首条不动：折叠不改保留条目的分数，也不把它挤出原来的名次',
    keepA !== undefined && wasScore === keepA.score && posOn === posOff,
    `分数 ${Number(wasScore ?? 0).toFixed(4)} → ${Number(keepA?.score ?? 0).toFixed(4)}；名次 ${posOff + 1} → ${posOn + 1}`)
}

// ── R7 文本渲染 ──
{
  const hit = { level: 'fact', ws: '测试区', score: '1.000', label: SAME, id: 'a1', also: ['a2', 'a3'], alsoCount: 2 }
  const withFold = formatHits({ query: Q, scanned: 5, hits: [hit], folded: 2 })
  const plain = formatHits({ query: Q, scanned: 5, hits: [{ ...hit, also: undefined, alsoCount: undefined }], folded: 0 })
  const headOK = withFold.includes('同题的另外 2 条已折进首条')
  const lineOK = withFold.includes('同题还有 2 条：a2、a3')
  const quietOK = !plain.includes('同题的另外') && !plain.includes('同题还有')
  ok('R7 文本渲染：抬头说折了几条、每条底下列出被折的 id；没有折叠时这两句一个字都不出现',
    headOK && lineOK && quietOK,
    `抬头${headOK ? '有' : '缺'} · 明细${lineOK ? '有' : '缺'} · 无折叠时${quietOK ? '安静' : '仍在印'}`)

  // R8：also 有 8 条上限，折得更多时必须说清「只列了前几条」，否则读者以为少掉的丢了。
  const capped = formatHits({
    query: Q, scanned: 5, folded: 11,
    hits: [{ ...hit, also: ['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8'], alsoCount: 11 }],
  })
  ok('R8 超上限说清楚：折了 11 条只列得出 8 个 id 时，正文写「同题还有 11 条（这里只列前 8 条 id，其余…）」',
    capped.includes('同题还有 11 条') && capped.includes('只列前 8 条'),
    capped.includes('同题还有 11 条') && capped.includes('只列前 8 条') ? '说得清' : '数字对不上或没说清')
}

console.log(fail === 0 ? `\nALL PASS  probe-recall-fold：${pass}/${pass}` : `\nFAIL ${fail} / PASS ${pass}`)
process.exit(fail === 0 ? 0 : 1)
