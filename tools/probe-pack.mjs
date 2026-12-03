/**
 * 探针：片段打包（0.29.0 · K1）
 *
 * 0.29.0 的第一件事：**同一次检索里，同一段对话的相邻轮不该各占一个名次**。
 * 现象来自英文 LoCoMo 前 200 题（k=20）：返回 19.32 条只覆盖 6.72 段对话；
 * win@1 的 61 个漏题里 50 个的金标就在窗口内，其中 27 个排第 2——占位者与被挤掉的是同一段。
 *
 * 引擎里的 `packHits(hits, docs, {window, limit})` 只做展示层的并块：
 *   同 session、且与已有块的轮距 ≤ 2×contextWindow → 并进该块；
 *   块的 `id` 仍是块内最高分那条，`ids` 给出块内全部轮，`content` 按对话顺序拼；
 *   块的分数 = 块内最高分，**任何一条的原分数都不改**。
 *
 * 这一支要证明七件事：
 *   K1 默认关：`search` 不传 `pack` 与 `pack:false` 逐位相同；`pack:true` 只减少条数
 *   K2 并块阈值：轮距 ≤ 2W 并、> 2W 不并（同一条链上可传递合并）
 *   K3 不跨段：不同 session 哪怕位置相同也不并
 *   K4 块的代表：`id` = 最高分那条、分数 = 最高分、名次 = 块内最好那条的名次
 *   K5 块的内容：`ids` 按对话顺序、`content` 按同一顺序拼接，块外正文不混进来
 *   K6 单条不改造型：没并上的命中不带 `ids` / `pack`（旧回执逐位可用）
 *   K7 没有 session 字段的库完全不动：`packHits` 原样返回
 */
import { root } from './_root.mjs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const V = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)

let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}`) }
  else { fail += 1; console.log(`FAIL  ${name}  ${detail}`) }
}

// ── 夹具：两段对话，A 段 12 轮、B 段 3 轮；hits 由测试自己给，不依赖打分 ────────────
const mk = (id, sess, n, content) => ({ id, session: sess, content, title: '', keywords: [] })
const docsA = Array.from({ length: 12 }, (_, i) => mk(`A${i}`, 'sess-A', i, `A 段第 ${i} 轮`))
const docsB = [mk('B0', 'sess-B', 0, 'B 段第 0 轮'), mk('B1', 'sess-B', 1, 'B 段第 1 轮'), mk('B2', 'sess-B', 2, 'B 段第 2 轮')]
const docs = [...docsA, ...docsB]
const hit = (id, score) => ({ id, score, content: `${id} 的正文`, title: id, keywords: [] })

// ── K1 默认关：真检索上比对 ────────────────────────────────────────────────
const corpus = []
for (let s = 0; s < 3; s += 1) {
  for (let i = 0; i < 8; i += 1) {
    corpus.push({ id: `S${s}:${i}`, session: `S${s}`, title: `备份目录 ${s}-${i}`, content: `第 ${i} 轮讲备份目录与日志目录的区别，第 ${i} 次重复。`, keywords: ['备份', '目录'] })
  }
}
const q = '备份目录放在哪里'
const base = V.search(q, corpus, { k: 10 })
const off = V.search(q, corpus, { k: 10, pack: false })
const on = V.search(q, corpus, { k: 10, pack: true })
console.log(`MEASURE 默认关：不传 pack ${base.length} 条 / pack:false ${off.length} 条 / pack:true ${on.length} 条`)
ok('K1 不传 `pack` 与 `pack:false` 逐位相同（默认关）',
  JSON.stringify(base.map((h) => [h.id, h.score])) === JSON.stringify(off.map((h) => [h.id, h.score])))
ok('K1 `pack:true` 只减少条数、不增加条数，且首条 id 不变',
  on.length <= base.length && on[0]?.id === base[0]?.id, `${base.length}→${on.length}·首条 ${base[0]?.id}→${on[0]?.id}`)
ok('K1 打包后每条都是「未并」的老造型或「并过」的块造型，没有半块',
  on.every((h) => (h.ids === undefined && h.pack === undefined) || (Array.isArray(h.ids) && h.pack && h.pack.n === h.ids.length)))

// ── K2 并块阈值：W=4 → limit=8 ─────────────────────────────────────────────
const near = V.packHits([hit('A0', 3), hit('A3', 2)], docs, { window: 4 })
ok('K2 轮距 3 ≤ 2W 并成一块（同段相邻轮不该各占名次）', near.length === 1 && near[0].pack?.n === 2, JSON.stringify(near.map((h) => h.id)))
const far = V.packHits([hit('A0', 3), hit('A9', 2)], docs, { window: 4 })
ok('K2 轮距 9 > 2W 不并：线索离得远就是两条', far.length === 2 && far[0].pack === undefined && far[1].pack === undefined, JSON.stringify(far.map((h) => h.id)))
const chain = V.packHits([hit('A0', 3), hit('A6', 2), hit('A12' in {} ? 'A12' : 'A11', 1)], docs, { window: 4 })
ok('K2 链式传递：0→6→11 三跳逐段都 ≤ 2W，合成一块（块内按对话顺序）',
  chain.length === 1 && chain[0].pack?.n === 3, JSON.stringify(chain.map((h) => [h.id, h.pack?.n])))
const limitOverride = V.packHits([hit('A0', 3), hit('A3', 2)], docs, { window: 4, limit: 2 })
ok('K2 `limit` 可覆盖：limit=2 时轮距 3 不并（探针要能验阈值本身）', limitOverride.length === 2, `${limitOverride.length} 条`)

// ── K3 不跨段 ─────────────────────────────────────────────────────────────
const cross = V.packHits([hit('A0', 3), hit('B0', 2)], docs, { window: 4 })
ok('K3 不同 session 位置相同也不并（段是边界，位置只在段内有意义）', cross.length === 2, JSON.stringify(cross.map((h) => h.id)))

// ── K4 块的代表 ───────────────────────────────────────────────────────────
const rep = V.packHits([hit('A1', 1.0), hit('A4', 5.0), hit('A7', 2.0)], docs, { window: 4 })
ok('K4 块的 `id` 是块内最高分那条（5.0 的 A4），分数是最高分，不是求和也不是平均',
  rep.length === 1 && rep[0].id === 'A4' && rep[0].score === 5.0, `${rep[0]?.id}@${rep[0]?.score}`)
const rep2 = V.packHits([hit('B2', 4.0), hit('B0', 4.0)], docs, { window: 4 })
ok('K4 同分时取先出现的那条（块按名次建，先到先得），不许在并块里重排', rep2.length === 1 && rep2[0].id === 'B2', rep2[0]?.id)
const order = V.packHits([hit('A0', 1), hit('A5', 2), hit('B1', 9)], docs, { window: 4 })
ok('K4 块的名次 = 块内最好那条的名次：A 块在前、B 块在后，哪怕 B 分更高',
  order.length === 2 && order[0].id === 'A5' && order[1].id === 'B1', JSON.stringify(order.map((h) => h.id)))

// ── K5 块的内容 ───────────────────────────────────────────────────────────
const block = rep[0]
ok('K5 `ids` 按对话顺序排列（A1 → A4 → A7），与名次顺序无关',
  JSON.stringify(block.ids) === JSON.stringify(['A1', 'A4', 'A7']), JSON.stringify(block.ids))
ok('K5 `content` 按同一顺序拼接，轮次正文不丢不乱',
  block.content === 'A 段第 1 轮\nA 段第 4 轮\nA 段第 7 轮', JSON.stringify(block.content))
ok('K5 块只覆盖自己的轮：`pack.lo/hi` 是段内位置，`pack.session` 是段名',
  block.pack.lo === 1 && block.pack.hi === 7 && block.pack.session === 'sess-A', JSON.stringify(block.pack))

// ── K6 单条不改造型 ───────────────────────────────────────────────────────
const single = V.packHits([hit('A2', 3)], docs, { window: 4 })
ok('K6 没并上的命中原样返回（同一对象、不带 ids/pack）', single.length === 1 && single[0] === undefined ? false : single[0].ids === undefined && single[0].pack === undefined)

// ── K7 没有 session 字段的库完全不动 ───────────────────────────────────────
const plain = [{ id: 'x', content: '没有 session 的条目' }, { id: 'y', content: '也没有' }]
const untouched = V.packHits([{ id: 'x', score: 1 }, { id: 'y', score: 0.5 }], plain, { window: 4 })
ok('K7 库没有 session 字段时 `packHits` 原样返回（不猜、不按 id 凑段）',
  untouched.length === 2 && untouched.every((h) => h.ids === undefined), JSON.stringify(untouched.map((h) => h.id)))

// ── K8 分数不可变：并块只读不写 ───────────────────────────────────────────
const h1 = hit('A0', 3); const h2 = hit('A2', 1)
V.packHits([h1, h2], docs, { window: 4 })
ok('K8 并块不改原命中的分数与字段（输入对象零副作用）', h1.score === 3 && h2.score === 1 && h1.ids === undefined)

// ── K9 块内条数上限 ───────────────────────────────────────────────────────
// 不封顶时 200 题那趟最大并到 15 轮（中位 3）：一条块塞一整段对话等于把 k 变成「k 段落」。
const three = [hit('A0', 9), hit('A2', 8), hit('A4', 7)]
const capped = V.packHits(three, docs, { window: 4, maxN: 2 })
ok('K9 `maxN=2` 时第三条另起一块：上限到了就换块，不是丢掉', capped.length === 2 && capped[0].pack?.n === 2 && capped[1].id === 'A4', JSON.stringify(capped.map((h) => [h.id, h.pack?.n])))
const uncapped = V.packHits(three, docs, { window: 4, maxN: 5 })
ok('K9 出厂上限 5 时同样三条并一块（一问答三连是常态，别把它拆开）', uncapped.length === 1 && uncapped[0].pack?.n === 3)
const four = [hit('A0', 9), hit('A1', 8), hit('A2', 7), hit('A3', 6), hit('A4', 5), hit('A5', 4)]
const twoBlocks = V.packHits(four, docs, { window: 4 })
ok('K9 上限 5 时六条分成 5+1 两块（第二条只有自己，回老造型），两块互不交叉',
  twoBlocks.length === 2 && twoBlocks[0].pack?.n === 5 && twoBlocks[1].id === 'A5' && twoBlocks[1].pack === undefined
  && JSON.stringify(twoBlocks[0].ids) === JSON.stringify(['A0', 'A1', 'A2', 'A3', 'A4']), JSON.stringify(twoBlocks.map((h) => [h.id, h.pack?.n])))

// ── K10 锚点门：同一个 session 里混了两个话题 ─────────────────────────────
// 真库的 session 是「一次工作会话」，相邻条目未必是一件事。K1 只看轮距，会把两个话题拼成一块；
// K1c 的 anchor 模式再要一道「与本块锚点相关」的闸（IDF 加权余弦，阈值 0.10）。
const mixedDocs = [
  { id: 'M1', session: 'M', content: '部署脚本：先 rsync 到 staging，再切 symlink，回滚把链接指回上一版', created_at: 1 },
  { id: 'M2', session: 'M', content: '配色方案：主色深海蓝配米白，强调色只用珊瑚橙一点', created_at: 2 },
  { id: 'M3', session: 'M', content: '部署流程：冻结写入、跑迁移、切 symlink，失败就停在原地等人', created_at: 3 },
  { id: 'M4', session: 'M', content: '字体选择：正文用思源宋体，标题用思源黑体，字号差两个档', created_at: 4 },
  { id: 'M5', session: 'M', content: '深色模式：背景降到 #141821，文字对比度不低于 4.5:1', created_at: 5 },
]
const mixedHits = ['M1', 'M2', 'M3', 'M4', 'M5'].map((id, i) => ({ id, score: 5 - i }))
const bySession = V.packHits(mixedHits, mixedDocs, { window: 4 })
const byAnchor = V.packHits(mixedHits, mixedDocs, { window: 4, mode: 'anchor' })
const crossTopic = (out) => out.filter((h) => (h.ids ?? []).length > 1 && new Set((h.ids ?? []).map((id) => (id === 'M1' || id === 'M3') ? 'deploy' : 'visual')).size > 1).length
ok('K10 对照：只按轮距并块时，同一段会话里的两个话题被拼成一块（这是锚点门要拦的）',
  crossTopic(bySession) > 0, JSON.stringify(bySession.map((h) => h.ids ?? [h.id])))
ok('K10b 锚点门开着时，跨话题的一律不并（合成夹具：部署 / 视觉各走各的）',
  crossTopic(byAnchor) === 0, JSON.stringify(byAnchor.map((h) => h.ids ?? [h.id])))
ok('K10c 锚点门不是「一律不并」：同话题相邻两条照样并成一块',
  byAnchor.some((h) => JSON.stringify(h.ids) === JSON.stringify(['M1', 'M3'])), JSON.stringify(byAnchor.map((h) => h.ids ?? [h.id])))
ok('K10d 锚点门不改名次与分数：代表仍是块内最高分，块外顺序不动',
  JSON.stringify(byAnchor.map((h) => h.id)) === JSON.stringify(['M1', 'M2', 'M4', 'M5'])
  && byAnchor[0].score === 5 && byAnchor.every((h, i) => i === 0 || Number(h.score) <= Number(byAnchor[i - 1].score)),
  JSON.stringify(byAnchor.map((h) => [h.id, h.score])))

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'} · probe-pack ${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
