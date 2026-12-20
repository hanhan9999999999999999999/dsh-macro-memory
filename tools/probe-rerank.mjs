// [rerank 0.21.0 · F56] 可选重排通道的探针。
//
// 守的是什么：`crossRerank` 只在调用方给了分数时改变排序，其余情况**逐位**等于老行为。
// 这一条比任何收益读数都重要——引擎默认不加载模型，绝大多数调用路径都拿不到分数，
// 一旦「没分数也动了顺序」，就是全线静默回归。
//
// 与 probe-dense 的差别：那边守的是「检索侧的稠密臂」（语言门、闸门、RRF 配额、arm 记号），
// 这边守的是「重排侧的分数注入 + 批内归一」，所以额外多一组归一化契约（全同分 / 权重 0 / NaN /
// 部分覆盖）。
// [0.36.5] 原先这里对照的是 `probe-semantic`（守向量注入），那支已删除：它守的
// `queryVector` / `vectorOf` / `semanticAlpha` 在 0.25 起就被 `fuseDenseHits` 的 RRF 取代，
// 只剩「引擎忽略未知字段」造成的假绿。
//
// 跑法：node tools/probe-rerank.mjs   （不需要模型、不联网）
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'
import { createRerank, defaultModelDir, inspectModelDir, modelCandidates, resolveModelDir, sharedModelRoot } from '../lib/rerank/provider.js'
import { CJK_FILES, CJK_REPO, downloadModel } from '../lib/rerank/download.js'
import { WordPieceTokenizer } from '../lib/rerank/tokenizer.js'

const require = createRequire(import.meta.url)
const ENGINE = at('vendor', 'meow-memory', 'lib', 'index.js')
const Meow = require(ENGINE)

let pass = 0
let fail = 0
const check = (name, ok, detail = '') => {
  if (ok) {
    pass += 1
    console.log(`PASS  ${name}${detail ? `  ${detail}` : ''}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${detail ? `  ${detail}` : ''}`)
  }
}

// 四段对话轮：词面上 A 最像（问句原词最多），B 次之，C 更远；
// 而 CE 分故意让 C 最高。这样「有没有用 CE」在榜首上直接可辨。
const docs = [
  { id: 'D1:1', title: '', content: 'Caroline: I adopted a kitten named Mochi last spring.', keywords: [], session: 'session_1' },
  { id: 'D1:2', title: '', content: 'Melanie: My sister took a pottery class on weekends.', keywords: [], session: 'session_1' },
  { id: 'D1:3', title: '', content: 'Caroline: The vet said the kitten needs a check-up.', keywords: [], session: 'session_1' },
  { id: 'D1:4', title: '', content: 'Melanie: We drove up to the lake for a picnic.', keywords: [], session: 'session_1' },
]
const query = 'Who adopted a kitten named Mochi?'
const baseOpts = { k: 4, bandKeep: false, expose: true, negation: true, context: false, hop2: false }
const ids = (hits) => hits.map((h) => h.id).join(',')
const scores = (hits) => hits.map((h) => Number(h.score.toFixed(6))).join(',')
const plain = Meow.search(query, docs, baseOpts)
const baseScore = new Map(plain.map((h) => [h.id, Number(h.score)]))

// CE 分：C 最高、A 最低（与词面相反），跨度够大，任何正权重都能翻。
const CE = new Map([
  ['D1:1', -9.0],
  ['D1:2', -6.0],
  ['D1:3', -1.0],
  ['D1:4', -7.5],
])

// R1：显式关闭 + 给了分数 —— 必须逐位等于默认（关就是关，不看有没有分数）
const off = Meow.search(query, docs, { ...baseOpts, rerank: false, rerankScores: CE })
check('R1 显式 rerank:false 与默认逐位相同', ids(off) === ids(plain) && scores(off) === scores(plain), ids(off))
// [issue #2 B8] 关掉重排时插件不许再注册「永远返回 null」的 provider：引擎的融合闸门只看
// provider 在不在，注册着就等于宣称 CE 在场，稠密并票会被永久让位。
{
  const src = readFileSync(at('lib', 'index.js'), 'utf8')
  check('R1b 关掉重排时插件把 provider 撤成 null', src.includes('Meow.setRerankProvider(macroCfg.rerank === false ? null :'))
  Meow.setRerankProvider(() => null)
  await Meow.searchHybrid(query, docs, { ...baseOpts })
  const registered = Meow.denseCallInfo().arm
  Meow.setRerankProvider(null)
  await Meow.searchHybrid(query, docs, { ...baseOpts })
  const cleared = Meow.denseCallInfo().arm
  check('R1c provider 一注册就让位（ce），撤掉才回到并票/词法', registered === 'ce' && cleared !== 'ce', registered + ' -> ' + cleared)
}

// R2：没给分数 —— 逐位等于默认（绝大多数调用路径属于这一档）
const noScores = Meow.search(query, docs, { ...baseOpts })
check('R2 无分数时逐位等于默认', ids(noScores) === ids(plain) && scores(noScores) === scores(plain))

// R3：全同分 —— min-max 分母为 0，必须零加成、零改序
const flat = new Map(plain.map((h) => [h.id, -5]))
const flatHits = Meow.search(query, docs, { ...baseOpts, rerankScores: flat })
check('R3 全同分时零加成（hi==lo）', ids(flatHits) === ids(plain) && scores(flatHits) === scores(plain))

// R4：权重 0 —— 有分数也不动
const wZero = Meow.search(query, docs, { ...baseOpts, rerankScores: CE, rerankWeight: 0 })
check('R4 权重 0 时逐位等于默认', ids(wZero) === ids(plain) && scores(wZero) === scores(plain))

// R5：有分数时按 CE 改序 —— 权重 1.0 保证翻，榜首 = CE 最高那条
const strong = Meow.search(query, docs, { ...baseOpts, rerankScores: CE, rerankWeight: 1 })
check('R5 注入分数后按 CE 改序（w=1，榜首 = CE 最高那条）', strong[0] && strong[0].id === 'D1:3', ids(strong))

// R6：只加不减
check(
  'R6 加权只加不减（每条分数 ≥ 原分）',
  strong.every((h) => Number(h.score) >= (baseScore.get(h.id) ?? -Infinity) - 1e-9),
  strong.map((h) => `${h.id}:${Number(h.score).toFixed(3)}`).join(' '),
)

// R7：默认权重公式精确 —— score' = score + 0.8·top·(v−lo)/(hi−lo)
const vals = [...CE.values()]
const lo = Math.min(...vals)
const hi = Math.max(...vals)
const top = Math.max(...plain.map((h) => Number(h.score)))
const dflt = Meow.search(query, docs, { ...baseOpts, rerankScores: CE })
const expect = new Map(
  plain.map((h) => [h.id, baseScore.get(h.id) + 0.8 * top * ((CE.get(h.id) - lo) / (hi - lo))]),
)
check(
  'R7 默认 w=0.8：每条分数 = 原分 + 0.8·top·minmax(logit)（公式精确）',
  dflt.every((h) => Math.abs(Number(h.score) - expect.get(h.id)) < 1e-6),
  dflt.map((h) => `${h.id}:${Number(h.score).toFixed(3)}/${expect.get(h.id).toFixed(3)}`).join(' '),
)

// R8：函数式 rerankScores 与 Map 等价（bench 用的是 Map，工具层也是 Map；函数式是给预计算留的口子）
const fnSame = Meow.search(query, docs, { ...baseOpts, rerankScores: () => CE })
check('R8 函数式 rerankScores 与 Map 逐位等价', ids(fnSame) === ids(dflt) && scores(fnSame) === scores(dflt))

// R9：部分覆盖（只给两条分）—— 没分的条目一分不动
const partial = Meow.search(query, docs, { ...baseOpts, rerankScores: new Map([...CE].filter(([id]) => id === 'D1:1' || id === 'D1:3')) })
const moved = partial.filter((h) => (h.id === 'D1:2' || h.id === 'D1:4') && Math.abs(Number(h.score) - baseScore.get(h.id)) > 1e-9)
check('R9 部分覆盖时未被打分的条目分数不变', moved.length === 0, `变了 ${moved.length} 条`)

// R10：NaN / 非有限分不许抛、不许污染分数（把 NaN 当成「没这条」）
const withNaN = new Map([...CE, ['D1:2', NaN]])
const nanHits = Meow.search(query, docs, { ...baseOpts, rerankScores: withNaN })
check(
  'R10 含 NaN 不抛且所有分数保持有限',
  nanHits.length === plain.length && nanHits.every((h) => Number.isFinite(Number(h.score))),
  nanHits.map((h) => `${h.id}:${Number(h.score).toFixed(3)}`).join(' '),
)

// R11：上下文路（另一条出口）同样：关闭时逐位相同，开启时 CE 最高进前二
const ctxBase = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1 })
const ctxOff = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1, rerank: false, rerankScores: CE })
check('R11 上下文路：rerank:false 时逐位相同', ids(ctxBase) === ids(ctxOff) && scores(ctxBase) === scores(ctxOff))
const ctxOn = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1, rerankScores: CE, rerankWeight: 1 })
check('R12 上下文路：有分数时 CE 最高那条进前二', ctxOn.slice(0, 2).some((h) => h.id === 'D1:3'), ids(ctxOn))

// R13：幂等 + 不落 explain（默认不暴露内部标记；只有 expose 时才写）
const again = Meow.search(query, docs, { ...baseOpts, rerankScores: CE, rerankWeight: 1 })
const hidden = Meow.search(query, docs, { ...baseOpts, expose: false, rerankScores: CE, rerankWeight: 1 })
check('R13 可复现（连跑两次逐位一致）', ids(again) === ids(strong) && scores(again) === scores(strong))

// R14：默认权重与 schema 上下限的数值契约（源码断言，避免「改了常量没改 schema」）
const src = readFileSync(ENGINE, 'utf8')
check('R14 引擎默认 w = 0.8', /const RERANK_WEIGHT = 0\.8;/.test(src))
const pluginSrc = readFileSync(at('lib', 'index.js'), 'utf8')
check(
  'R15 插件层 MACRO_DEFAULTS.rerankWeight = 0.8 且 schema 上下限 0~4',
  /rerankWeight: 0\.8,/.test(pluginSrc) && /rerankWeight: z\.number\(\)\.min\(0\)\.max\(4\)/.test(pluginSrc),
)
check('R16 引擎不加载模型（重排块内无 onnx / 文件读取）', (() => {
  const i = src.indexOf('function crossRerank')
  const block = i < 0 ? '' : src.slice(i, i + 2600)
  return block.length > 0 && !/onnxruntime|model_quantized|readFileSync/.test(block)
})())

// R17：模型缺失时插件层不报错、只是不加分（provider 缺模型 → status.modelReady=false）
const missingDir = at('tools', '_probe-rerank-missing')
const missing = createRerank({ modelDir: missingDir, requireFrom: import.meta.url, log: () => {}, warn: () => {} })
check(
  'R17 模型缺失：createRerank 不抛、modelReady=false、provider 返回 null',
  missing.status().modelReady === false && inspectModelDir(missingDir).ready === false,
  JSON.stringify(missing.status()),
)
check('R18 模型目录优先级：环境变量 > memoryHome > tmpdir', (() => {
  const a = defaultModelDir({ DSH_RERANK_MODEL_DIR: 'Z:/explicit' }, '/home/x')
  const b = defaultModelDir({}, '/home/x')
  const c = defaultModelDir({}, '')
  return a === 'Z:/explicit' && b.replace(/\\/g, '/') === '/home/x/models/ms-marco-minilm-l12-v2' && c.includes('dsh-rerank')
})())

// [0.22.7 · 模型共享] R26–R28：「装一次、全机可用」这条承诺的三段判据。
// 背景（`docs/PLAN-SCORE.md:570`）：`memoryHome` 默认是相对工作区的 `.dsh-meow`，模型落在
// `<工作区>/.dsh-meow/models/…`，用户换项目就重下 34MB。修法不是搬走老位置，而是**加一个共享查找位**——
// 老用户已经下好的不动，其它工作区也能看见同一份。
check('R26 候选顺序：显式 > 库目录旁（老位置）> 用户级共享缓存', (() => {
  const list = modelCandidates({}, '/home/x', 'linux', '/home/u')
  return (
    list.length === 2 &&
    list[0].replace(/\\/g, '/') === '/home/x/models/ms-marco-minilm-l12-v2' &&
    list[1].replace(/\\/g, '/') === '/home/u/.cache/dsh-macro-memory/models/ms-marco-minilm-l12-v2'
  )
})(), JSON.stringify(modelCandidates({}, '/home/x', 'linux', '/home/u')))
check('R27 显式配置只有一条：说在哪就在哪，不去猜第二个地方', (() => {
  const list = modelCandidates({ DSH_RERANK_MODEL_DIR: 'Z:/explicit' }, '/home/x', 'linux', '/home/u')
  return list.length === 1 && list[0] === 'Z:/explicit'
})(), JSON.stringify(modelCandidates({ DSH_RERANK_MODEL_DIR: 'Z:/explicit' }, '/home/x', 'linux', '/home/u')))
check('R28 resolveModelDir 选**已就绪**的那个；都没就绪时回首个下载点（保持老行为）', (() => {
  const ready = (p) => String(p).replace(/\\/g, '/').includes('/home/u/.cache')
  const picked = resolveModelDir({}, '/home/x', ready, 'linux', '/home/u')
  const none = resolveModelDir({}, '/home/x', () => false, 'linux', '/home/u')
  const win = sharedModelRoot({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' }, 'win32', '/home/u')
  const custom = sharedModelRoot({ DSH_MACRO_MODEL_HOME: 'D:/models' }, 'linux', '/home/u')
  return (
    String(picked).replace(/\\/g, '/') === '/home/u/.cache/dsh-macro-memory/models/ms-marco-minilm-l12-v2' &&
    String(none).replace(/\\/g, '/') === '/home/x/models/ms-marco-minilm-l12-v2' &&
    win.replace(/\\/g, '/') === 'C:/Users/u/AppData/Local/dsh-macro-memory/models' &&
    custom === 'D:/models'
  )
})(), JSON.stringify({ picked: resolveModelDir({}, '/home/x', (p) => String(p).includes('.cache'), 'linux', '/home/u') }))

// R19：tokenizer 的 pair 形状 —— [CLS] q [SEP] d [SEP]，且只从文档侧截断。
// 合成词表：下标必须与真词表对齐（100=[UNK] 101=[CLS] 102=[SEP]），否则断言的 id 没意义。
const V = Array.from({ length: 103 }, (_, i) => `slot${i}`)
V[0] = '[PAD]'
V[100] = '[UNK]'
V[101] = '[CLS]'
V[102] = '[SEP]'
V.push('who', 'adopted', 'mochi', 'caroline', 'a', 'kitten', 'named')
const tok = WordPieceTokenizer.fromVocabText(V.join('\n'), { maxLen: 24 })
const pair = tok.encodePair('who adopted mochi', 'caroline adopted a kitten named mochi '.repeat(40), 24)
check(
  'R19 encodePair 形状与文档侧截断',
  pair.inputIds.length === 24 &&
    pair.inputIds[0] === 101 &&
    pair.inputIds.includes(102) &&
    pair.inputIds[pair.inputIds.length - 1] === 102,
  `len=${pair.inputIds.length}`,
)
const shortPair = tok.encodePair('who adopted mochi', 'caroline adopted a kitten named mochi', 24)
check(
  'R20 短文档时两段都完整（不在问句侧截断）',
  shortPair.inputIds.filter((id) => id === 102).length === 2 &&
    shortPair.inputIds.length === (tok.encode('who adopted mochi').length + tok.encode('caroline adopted a kitten named mochi').length + 3),
  `len=${shortPair.inputIds.length}`,
)

// [0.22.2] 降级说明：配了重排却没跑时，回执必须说出来（PLAN-SCORE 7.4 第二个缺口）。
// 三种「不是用户自己关的」都要开口；用户自己设 rerank:false 时一个字不说。
const { rerankDegradeNote } = await import('../lib/macro/defs/search.js')
const missOrt = rerankDegradeNote(() => ({ enabled: true, runtime: 'error', modelReady: true }))
check(
  'R21 缺 onnxruntime-node 时明写原因与去处',
  missOrt.includes('没有语义重排') && missOrt.includes('onnxruntime-node'),
  missOrt.slice(0, 60),
)
const noModel = rerankDegradeNote(() => ({ enabled: true, runtime: 'ready', modelReady: false }))
check('R22 模型没下完时说的是下载而不是报错', noModel.includes('还没下完'), noModel.slice(0, 40))
check('R23 用户自己关掉重排时不提示（那是他选的）', rerankDegradeNote(() => ({ enabled: false, runtime: 'error', modelReady: false })) === '')
check('R24 一切就绪时不多嘴', rerankDegradeNote(() => ({ enabled: true, runtime: 'ready', modelReady: true })) === '')
check('R25 拿不到状态时按不吭声处理', rerankDegradeNote(() => null) === '' && rerankDegradeNote(() => { throw new Error('x') }) === '')

// [0.24.7 · P2-1/P0-2] 配对文本口径：默认只看正文（与 0.21.0 逐位相同），
// `title` 才把标题拼进去。锚在这里是因为「默认口径不许漂」比「实验口径对不对」更重要。
const { pairText, textModeOf } = await import('../lib/rerank/provider.js')
const titled = { title: 'session_1 2023-05-01', content: 'Caroline: I adopted a kitten.' }
check('R26 默认口径只给正文', pairText(titled) === titled.content, pairText(titled).slice(0, 30))
check('R27 title 口径把标题拼在正文前', pairText(titled, 'title') === 'session_1 2023-05-01\n' + titled.content)
check('R28 标题为空时两种口径逐字节相同', pairText({ title: '', content: 'x' }) === 'x' && pairText({ title: '', content: 'x' }, 'title') === 'x')
check('R29 标题只有空白也算空', pairText({ title: '   ', content: 'x' }, 'title') === 'x')
check('R30 未知口径一律退回 content', pairText(titled, 'TITLE2') === titled.content && pairText(titled, '') === titled.content)
check('R31 口径来源：显式 opts 优先于环境变量', textModeOf({ textMode: 'title' }) === 'title' && textModeOf({ textMode: 'content' }) === 'content')
const savedText = process.env.DSH_RERANK_TEXT
process.env.DSH_RERANK_TEXT = ' TITLE '
const envTitle = textModeOf({})
process.env.DSH_RERANK_TEXT = 'nonsense'
const envBogus = textModeOf({})
if (savedText === undefined) delete process.env.DSH_RERANK_TEXT; else process.env.DSH_RERANK_TEXT = savedText
check('R32 环境变量去空白并认大小写，未知值退回 content', envTitle === 'title' && envBogus === 'content')

// [0.24.9 · 中文 CE] 语言路由 + 多语种模型目录 + 回执字段。
// 守的是三件事：
//   1) 中文问句不再被一句「cjk」挡在门外 —— 中文模型在就用、不在才跳过；
//   2) 中文模型**不自动下载**（279MB 不该替用户决定），目录不在时英文模型也不替它跑；
//   3) 两种分词器按**文件**辨（tokenizer.json / vocab.txt），不按目录名。
const {
  pickRerankLang, defaultCjkModelDir, cjkModelCandidates, resolveCjkModelDir, capRerankHits, RERANK_DEPTH_FACTOR,
} = await import('../lib/rerank/provider.js')
const { tokenizerKindOf, modelFilesOf, modelFilePathOf, SP_MODEL_FILES, MODEL_FILES } = await import('../lib/rerank/runtime.js')

check('R33 非中文走英文模型；未就绪就 none', (() => {
  const q = 'who adopted the kitten'
  return pickRerankLang({ query: q, enReady: true, zhReady: true }) === 'en' &&
    pickRerankLang({ query: q, enReady: false, zhReady: true }) === 'none'
})())
check('R34 中文默认走中文模型；未就绪就 none（回执报 cjk）', (() => {
  const q = '谁领养了那只小猫'
  return pickRerankLang({ query: q, enReady: true, zhReady: true }) === 'zh' &&
    pickRerankLang({ query: q, enReady: true, zhReady: false }) === 'none'
})())
check('R35 allowCjk 保留老行为：中文也交给英文模型', (() => {
  const q = '谁领养了那只小猫'
  return pickRerankLang({ query: q, allowCjk: true, enReady: true, zhReady: true }) === 'en' &&
    pickRerankLang({ query: q, allowCjk: true, enReady: false, zhReady: true }) === 'none'
})(), JSON.stringify(pickRerankLang({ query: '谁领养了那只小猫', allowCjk: true, enReady: true, zhReady: true })))

const spDir = at('tools', '_probe-rerank-sp')
const wpDir = at('tools', '_probe-rerank-wp')
try {
  mkdirSync(spDir, { recursive: true })
  writeFileSync(path.join(spDir, 'tokenizer.json'), '{}')
  mkdirSync(wpDir, { recursive: true })
  writeFileSync(path.join(wpDir, 'vocab.txt'), '[PAD]\n')
  check('R36 分词器按文件辨：tokenizer.json → SentencePiece，vocab.txt → WordPiece', (() => {
    return tokenizerKindOf(spDir) === 'sentencepiece' && tokenizerKindOf(wpDir) === 'wordpiece' &&
      tokenizerKindOf(at('tools', '_probe-rerank-nope')) === 'wordpiece'
  })())
} finally {
  rmSync(spDir, { recursive: true, force: true })
  rmSync(wpDir, { recursive: true, force: true })
}
check('R37 两套模型文件的阈值分开：SP 认 279MB 那份，WordPiece 仍是 33MB 那份', (() => {
  return SP_MODEL_FILES['model_quantized.onnx'] === 250 * 1024 * 1024 &&
    SP_MODEL_FILES['tokenizer.json'] === 8 * 1024 * 1024 &&
    MODEL_FILES['model_quantized.onnx'] === 30 * 1024 * 1024 &&
    MODEL_FILES['vocab.txt'] === 200 * 1024
})(), JSON.stringify({ sp: SP_MODEL_FILES, en: MODEL_FILES }))

check('R38 中文模型目录优先级：显式 > 库目录旁 > 共享缓存', (() => {
  const explicit = defaultCjkModelDir({ DSH_RERANK_CJK_MODEL_DIR: 'Z:/cjk' }, '/home/x')
  const beside = defaultCjkModelDir({}, '/home/x')
  const shared = defaultCjkModelDir({}, '')
  const list = cjkModelCandidates({}, '/home/x', 'linux', '/home/u')
  return explicit === 'Z:/cjk' &&
    beside.replace(/\\/g, '/') === '/home/x/models/bge-reranker-base' &&
    shared.replace(/\\/g, '/').endsWith('/dsh-macro-memory/models/bge-reranker-base') &&
    list.length === 2 && list[1].replace(/\\/g, '/').includes('/.cache/dsh-macro-memory/models/bge-reranker-base') &&
    cjkModelCandidates({ DSH_RERANK_CJK_MODEL_DIR: 'Z:/cjk' }, '/home/x', 'linux', '/home/u').length === 1
})(), JSON.stringify({ beside: defaultCjkModelDir({}, '/home/x'), shared: defaultCjkModelDir({}, '') }))
check('R39 resolveCjkModelDir 选已就绪的那个；都没就绪回首个查找点', (() => {
  const ready = (p) => String(p).replace(/\\/g, '/').includes('/.cache')
  const picked = resolveCjkModelDir({}, '/home/x', ready, 'linux', '/home/u')
  const none = resolveCjkModelDir({}, '/home/x', () => false, 'linux', '/home/u')
  return picked.replace(/\\/g, '/').includes('/.cache') &&
    none.replace(/\\/g, '/') === '/home/x/models/bge-reranker-base'
})(), JSON.stringify({ picked: resolveCjkModelDir({}, '/home/x', (p) => String(p).includes('.cache'), 'linux', '/home/u') }))

// R40：回执要能说清「中文模型装在哪、装没装好、真跑过几次」——三个字段缺一不可。
// 用不存在的目录起一个 provider：中文问句必须**原样**返回 null、记一次 cjk 跳过，且不去碰英文模型。
const cjkMissing = createRerank({
  modelDir: at('tools', '_probe-rerank-missing'),
  cjkModelDir: at('tools', '_probe-rerank-missing-zh'),
  requireFrom: import.meta.url,
  log: () => {},
  warn: () => {},
})
const zhStatusBefore = cjkMissing.status()
const zhOut = await cjkMissing.provider({ query: '谁领养了那只小猫', docs, hits: docs.map((d) => ({ id: d.id })) })
check(
  'R40 中文模型缺失：不下载、不借用英文模型，provider 返回 null 且记一次 cjk 跳过',
  zhOut === null &&
    zhStatusBefore.cjkModelReady === false &&
    zhStatusBefore.cjkRuntime === 'idle' &&
    zhStatusBefore.cjkApplied === 0 &&
    cjkMissing.status().runtime === 'idle' &&
    cjkMissing.status().cjkSkipped === 1 &&
    cjkMissing.status().lastLang === 'none',
  JSON.stringify({ before: zhStatusBefore, after: cjkMissing.status() }),
)
check('R41 inspectModelDir 报分词器种类与所需文件', (() => {  const got = inspectModelDir(at('tools', '_probe-rerank-missing'))
  return got.kind === 'wordpiece' && Array.isArray(got.files) && got.files.includes('vocab.txt') && got.ready === false
})(), JSON.stringify(inspectModelDir(at('tools', '_probe-rerank-missing'))))

// R42：HF 仓库原包的模型躺在 `onnx/model_quantized.onnx`（多语种那份就是），自己下的老模型落平铺。
// 两种来源都该算「装好了」——同一个目录结构不该因为来源不同就判没装。
const nestedDir = at('tools', '_probe-rerank-nested')
try {
  mkdirSync(path.join(nestedDir, 'onnx'), { recursive: true })
  writeFileSync(path.join(nestedDir, 'onnx', 'model_quantized.onnx'), 'x')
  writeFileSync(path.join(nestedDir, 'vocab.txt'), 'x')
  const nestedPath = modelFilePathOf(nestedDir, 'model_quantized.onnx')
  const flatPath = modelFilePathOf(nestedDir, 'vocab.txt')
  check(
    'R42 模型文件两处都认：onnx/ 子目录优先于平铺，缺了才回平铺',
    nestedPath.replace(/\\/g, '/').endsWith('/onnx/model_quantized.onnx') &&
      flatPath.replace(/\\/g, '/').endsWith('/_probe-rerank-nested/vocab.txt') &&
      modelFilePathOf(at('tools', '_probe-rerank-missing'), 'model_quantized.onnx')
        .replace(/\\/g, '/').endsWith('/_probe-rerank-missing/model_quantized.onnx'),
    JSON.stringify({ nested: nestedPath, flat: flatPath }),
  )
} finally {
  rmSync(nestedDir, { recursive: true, force: true })
}

// R43–R46：0.25.0 的中文权重与打分池。管道里这两件事都只经 provider 出口，
// 判据也钉在纯函数与 status/configure 上，不碰模型文件。
const weightRr = createRerank({
  modelDir: at('tools', '_probe-rerank-missing'),
  cjkModelDir: at('tools', '_probe-rerank-missing-zh'),
  cjkWeight: 1.3,
  cjkPool: 24,
  requireFrom: import.meta.url,
  log: () => {},
  warn: () => {},
})
const weightStatus = weightRr.status()
check(
  'R43 中文权重与池进 status：null/0 之外的数值原样可见',
  weightStatus.cjkWeight === 1.3 && weightStatus.cjkPool === 24,
  JSON.stringify({ cjkWeight: weightStatus.cjkWeight, cjkPool: weightStatus.cjkPool }),
)
const followRr = createRerank({
  modelDir: at('tools', '_probe-rerank-missing'),
  cjkModelDir: at('tools', '_probe-rerank-missing-zh'),
  requireFrom: import.meta.url,
  log: () => {},
  warn: () => {},
})
check(
  'R44 没配就是跟随：cjkWeight=null、cjkPool=0（老配置逐位不变）',
  followRr.status().cjkWeight === null && followRr.status().cjkPool === 0,
  JSON.stringify({ cjkWeight: followRr.status().cjkWeight, cjkPool: followRr.status().cjkPool }),
)
followRr.configure({ cjkWeight: 1.3, cjkPool: 24 })
const configured = followRr.status()
followRr.configure({ cjkWeight: null, cjkPool: null })
const cleared = followRr.status()
check(
  'R45 configure 能热改、也能清回跟随',
  configured.cjkWeight === 1.3 && configured.cjkPool === 24 && cleared.cjkWeight === null && cleared.cjkPool === 0,
  JSON.stringify({ configured, cleared }),
)
const many = Array.from({ length: 100 }, (_, i) => ({ id: i }))
check(
  'R46 打分池按语言分开：zh 只认 cjkPool、en 只认 pool，0/越界不截',
  capRerankHits(many, 'zh', 0, 24).length === 24 &&
    capRerankHits(many, 'zh', 0, 24)[23].id === 23 &&
    capRerankHits(many, 'zh', 20, 0).length === 100 &&
    capRerankHits(many, 'en', 20, 24).length === 20 &&
    capRerankHits(many, 'en', 0, 24).length === 100 &&
    capRerankHits(many, 'en', 200, 24).length === 100,
  JSON.stringify({
    zh: capRerankHits(many, 'zh', 0, 24).length,
    zhZero: capRerankHits(many, 'zh', 20, 0).length,
    en: capRerankHits(many, 'en', 20, 24).length,
    enZero: capRerankHits(many, 'en', 0, 24).length,
  }),
)
// [2026-12-05 · 0.41.0] 并集补充条目（引擎尾部追加的那 20 条）必须能被打分：截断只在 cap 之上再加，
// 用户把 `rerankPool` 写死 20 时也一样——否则并集刚补进来就被裁掉，生产里等于没接。
check(
  'R54 并集条数不受用户配置池的裁剪：cap=20 + extra=20 → 前 40 条都打分，尾部就是并集那 20 条',
  capRerankHits(many, 'en', 20, 24, 0, false, 20).length === 40 &&
    capRerankHits(many, 'en', 20, 24, 0, false, 20)[39].id === 39 &&
    capRerankHits(many, 'en', 20, 24, 0, false, 0).length === 20 &&
    capRerankHits(many, 'en', 0, 24, 0, true, 20).length === 100,
  JSON.stringify({
    withExtra: capRerankHits(many, 'en', 20, 24, 0, false, 20).length,
    noExtra: capRerankHits(many, 'en', 20, 24, 0, false, 0).length,
    uncapped: capRerankHits(many, 'en', 0, 24, 0, true, 20).length,
  }),
)

// [0.26.4] 池不只「盖住 k」，还要按 4k 取深池：LoCoMo 英文 600 题上 k=20 时
// 池 40→80 的 hit@20 是 0.8900→0.9050，而 k=10 的 hit@10 三段一样（深度只在 k>10 时值钱）。
// 反方向钉住：k=10 仍然只打到配置的 40 条，默认路径逐位不变。
check(
  'R48 打分池盖住返回条数并按 4k 取深池：k=50 吃满 100，k=20 抬到 80，k=10 仍是 40，显式配置不加深',
  capRerankHits(many, 'en', 40, 0, 50).length === 100 &&
    capRerankHits(many, 'zh', 40, 24, 50).length === 100 &&
    capRerankHits(many, 'en', 40, 0, 20).length === 80 &&
    capRerankHits(many, 'en', 40, 0, 10).length === 40 &&
    capRerankHits(many, 'en', 0, 0, 50).length === 100 &&
    capRerankHits(many, 'en', 40, 0, 0).length === 40 &&
    capRerankHits(many, 'en', 40, 0, 200).length === 100 &&
    // 用户自己写了池就不再按 4k 加深：仍然只盖住 k（不许有没打分的尾巴），但不再多打。
    capRerankHits(many, 'en', 20, 0, 20, false).length === 20 &&
    capRerankHits(many, 'en', 20, 0, 50, false).length === 50 &&
    capRerankHits(many, 'zh', 0, 24, 20, false).length === 24 &&
    RERANK_DEPTH_FACTOR === 4,
  JSON.stringify({
    k50: capRerankHits(many, 'en', 40, 0, 50).length,
    k50zh: capRerankHits(many, 'zh', 40, 24, 50).length,
    k20: capRerankHits(many, 'en', 40, 0, 20).length,
    k10: capRerankHits(many, 'en', 40, 0, 10).length,
    explicit20: capRerankHits(many, 'en', 20, 0, 20, false).length,
    noCap: capRerankHits(many, 'en', 0, 0, 50).length,
    noK: capRerankHits(many, 'en', 40, 0, 0).length,
    k200: capRerankHits(many, 'en', 40, 0, 200).length,
  }),
)

// [2026-12-05 · 0.41.0] 并集深度是用户唯一能改的旋钮（`MEOW_RERANK_UNION`）：`off`/`0` 要能真关、
// 数字要能改、写坏了要退回默认而不是算术异常。产品默认 20 是 bench 读数的产物（40 只多 6 少 2 道）。
check(
  'R55 并集深度：默认 20、显式参数优先、`off`/`0` 真关、非法值退回默认、越界封顶 200',
  Meow.rerankUnionDepth({}) === 20 &&
    Meow.rerankUnionDepth({ rerankUnionDepth: 5 }) === 5 &&
    Meow.rerankUnionDepth({ rerankUnionDepth: 0 }) === 0 &&
    Meow.rerankUnionDepth({ rerankUnionDepth: 999 }) === 200 &&
    Meow.rerankUnionDepth({ rerankUnionDepth: -3 }) === 20,
  JSON.stringify({ d: Meow.rerankUnionDepth({}), five: Meow.rerankUnionDepth({ rerankUnionDepth: 5 }), zero: Meow.rerankUnionDepth({ rerankUnionDepth: 0 }) }),
)

// [2026-12-05 · 0.43.0] 中文模型的一键准备：默认**不下**（280MB 不该替用户决定），
// 显式打开才在第一次真遇到中文问句时后台拉，拉失败只记原因、不抛、不阻塞检索。
// 三条判据用假下载器（`cjkDownloader`），探针不联网、不落盘 280MB。
const zhHitsR = [{ id: 'a', score: 9 }, { id: 'b', score: 8 }]
const zhDocsR = [
  { id: 'a', title: '备份', content: '昨天把备份放到了 D 盘' },
  { id: 'b', title: '天气', content: '今天海面有风' },
]
const dlSpy = () => {
  const calls = []
  const fn = async (arg) => {
    calls.push(arg)
    return { ok: true, bytes: 1024 }
  }
  fn.calls = calls
  return fn
}
const dlDefault = dlSpy()
const rrDefault = createRerank({ modelDir: 'Z:/no-such-en', cjkModelDir: 'Z:/no-such-zh', cjkDownloader: dlDefault })
const vDefault = await rrDefault.provider({ query: '我们的备份放在哪里', docs: zhDocsR, hits: zhHitsR, k: 5 })
const sDefault = rrDefault.status()
check(
  'R56 中文模型默认不下载：没开开关时一次都不调下载器、中文照旧报 `cjk`',
  vDefault === null &&
    dlDefault.calls.length === 0 &&
    sDefault.cjkAutoDownload === false &&
    sDefault.cjkDownloaded === false &&
    sDefault.lastSkip === 'cjk' &&
    sDefault.lastLang === 'none',
  JSON.stringify({ calls: dlDefault.calls.length, skip: sDefault.lastSkip, auto: sDefault.cjkAutoDownload }),
)

const dlOn = dlSpy()
const rrOn = createRerank({ modelDir: 'Z:/no-such-en', cjkModelDir: 'Z:/no-such-zh', cjkAutoDownload: true, cjkDownloader: dlOn })
const vOn = await rrOn.provider({ query: '我们的备份放在哪里', docs: zhDocsR, hits: zhHitsR, k: 5 })
await new Promise((r) => setTimeout(r, 0))
const sOn = rrOn.status()
check(
  'R57 打开开关才下载：只调一次、清单与仓库是中文模型、下完记字节数、本次仍安静退回词法',
  vOn === null &&
    dlOn.calls.length === 1 &&
    dlOn.calls[0].repo === CJK_REPO &&
    JSON.stringify(dlOn.calls[0].files) === JSON.stringify(CJK_FILES) &&
    sOn.cjkAutoDownload === true &&
    sOn.cjkDownloaded === false &&
    sOn.cjkDownloadBytes === 1024 &&
    sOn.cjkDownloadReason === '',
  JSON.stringify({ calls: dlOn.calls.length, repo: dlOn.calls[0] && dlOn.calls[0].repo, bytes: sOn.cjkDownloadBytes }),
)

const dlBad = () => {
  const calls = []
  const fn = async (arg) => {
    calls.push(arg)
    throw new Error('HTTP 500 model_quantized.onnx')
  }
  fn.calls = calls
  return fn
}
const dlFail = dlBad()
const rrFail = createRerank({ modelDir: 'Z:/no-such-en', cjkModelDir: 'Z:/no-such-zh', cjkAutoDownload: true, cjkDownloader: dlFail })
const vFail = await rrFail.provider({ query: '我们的备份放在哪里', docs: zhDocsR, hits: zhHitsR, k: 5 })
await rrFail.provider({ query: '备份放哪了', docs: zhDocsR, hits: zhHitsR, k: 5 })
await new Promise((r) => setTimeout(r, 0))
const sFail = rrFail.status()
check(
  'R58 下载失败不抛不重试：原因进 `cjkDownloadReason`/`cjkLastError`，同进程不再拉第二次',
  vFail === null &&
    dlFail.calls.length === 1 &&
    sFail.cjkDownloadReason.includes('HTTP 500') &&
    sFail.cjkLastError.includes('HTTP 500') &&
    sFail.cjkDownloadBytes === 0 &&
    sFail.cjkDownloaded === false,
  JSON.stringify({ calls: dlFail.calls.length, reason: sFail.cjkDownloadReason, bytes: sFail.cjkDownloadBytes }),
)

followRr.configure({ pool: 20 })
const poolSet = followRr.status()
followRr.configure({ pool: null })
const poolCleared = followRr.status()
check(
  'R47 status.pool 默认 0（不截），configure 能热改成 20、也能清回 0',
  poolSet.pool === 20 && poolCleared.pool === 0,
  JSON.stringify({ poolSet: poolSet.pool, poolCleared: poolCleared.pool }),
)

// [0.26.5] 同一进程里稠密（@huggingface/transformers）和重排各带一份 ONNX Runtime：
// 嵌套的旧库先进场会让重排侧直接崩（API 31 vs 1.30）。插件的做法是启动时先 `preload()` 把
// 我们要用的那份点亮。这里钉住：这个口存在、模型缺失时安静返回 null（不许抛）。
const offRr = createRerank({ enabled: false, modelDir: 'Z:/no-such-model-dir' })
let preloadThrew = null
let preloadValue = null
try {
  preloadValue = await offRr.preload()
} catch (err) {
  preloadThrew = err && err.message ? err.message : String(err)
}
check(
  'R49 预加载口存在：模型缺失时静默返回 null、不抛（稠密与重排同进程可共存的前提）',
  typeof offRr.preload === 'function' &&
    typeof followRr.preload === 'function' &&
    preloadThrew === null &&
    preloadValue === null,
  JSON.stringify({ hasPreload: typeof offRr.preload, threw: preloadThrew, value: preloadValue }),
)

// P679（社区 PR #5）：模型没下完时预加载也要先加载本插件的 ORT 绑定，避免稠密的旧版本先占住原生库。
// 假包只钉调用顺序和降级边界；真实机器上的 1.30.0/1.31.1 共存由隔离安装环境另行复核。
{
  const fixtureRoot = mkdtempSync(path.join(tmpdir(), 'macro-rerank-preload-ort-'))
  const fakeOrt = (dir, tag) => {
    const pkg = path.join(dir, 'node_modules', 'onnxruntime-node')
    mkdirSync(pkg, { recursive: true })
    writeFileSync(path.join(pkg, 'package.json'), JSON.stringify({ name: 'onnxruntime-node', version: '0.0.0-probe', main: 'index.cjs' }))
    const loaded = path.join(fixtureRoot, `${tag}-loaded.txt`)
    const opened = path.join(fixtureRoot, `${tag}-opened.txt`)
    mkdirSync(dir, { recursive: true })
    writeFileSync(
      path.join(pkg, 'index.cjs'),
      'const fs = require("node:fs")\n' +
        `fs.writeFileSync(${JSON.stringify(loaded)}, 'loaded')\n` +
        `module.exports = { InferenceSession: { create: async () => { fs.writeFileSync(${JSON.stringify(opened)}, 'opened'); throw new Error('preload 不该打开模型') } } }\n`,
    )
    return { entry: path.join(dir, 'entry.mjs'), loaded, opened }
  }
  const readIfAny = (file) => {
    try { return readFileSync(file, 'utf8') } catch { return '' }
  }
  const runPreload = async (fixture, enabled) => {
    const rr = createRerank({
      enabled,
      modelDir: path.join(fixtureRoot, 'no-such-model'),
      autoDownload: false,
      requireFrom: fixture.entry,
      log: () => {},
      warn: () => {},
    })
    try {
      const value = await rr.preload()
      return { err: '', value, loaded: readIfAny(fixture.loaded), opened: readIfAny(fixture.opened) }
    } catch (err) {
      return { err: err?.message ?? String(err), value: 'unset', loaded: readIfAny(fixture.loaded), opened: readIfAny(fixture.opened) }
    }
  }
  try {
    const enabled = fakeOrt(path.join(fixtureRoot, 'enabled'), 'enabled')
    const on = await runPreload(enabled, true)
    check(
      'R49a 模型缺失时 preload 先加载本插件解析到的 ORT 绑定、不打开会话，并安静返回 null',
      on.err === '' && on.value === null && on.loaded === 'loaded' && on.opened === '',
      JSON.stringify(on),
    )

    const disabled = fakeOrt(path.join(fixtureRoot, 'disabled'), 'disabled')
    const off = await runPreload(disabled, false)
    check(
      'R49b 重排关闭时 preload 不加载 ORT：rerank:false 的安静不因提前点亮而改变',
      off.err === '' && off.value === null && off.loaded === '' && off.opened === '',
      JSON.stringify(off),
    )

    const missingDir = path.join(fixtureRoot, 'without-ort')
    mkdirSync(missingDir, { recursive: true })
    const missing = await runPreload({ entry: path.join(missingDir, 'entry.mjs'), loaded: path.join(fixtureRoot, 'absent-loaded.txt'), opened: path.join(fixtureRoot, 'absent-opened.txt') }, true)
    check(
      'R49c 缺 onnxruntime-node 时 preload 仍安静返回 null，不抛错（实际检索再解释降级原因）',
      missing.err === '' && missing.value === null && missing.opened === '',
      JSON.stringify(missing),
    )
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true })
  }
}

// [2026-12-05 · 0.41.0] 候选并集 `rerankExtraHits`：这个字段只改「谁进打分池」，不改任何打分口径。
// 三条判据：不传时逐位不变；传一条池外条目、CE 给高分 → 它能进榜；CE 给低分 → 榜首不动。
// 池是 40 条起步，所以语料要够长（60 条），否则被测条目本来就在第一遍榜内，测不到「补进来」。
const padDocs = Array.from({ length: 60 }, (_, i) => ({
  id: `pad${String(i).padStart(2, '0')}`,
  title: `pad${i}`,
  content: `alpha filler line ${i} with a few extra words`,
}))
const padPlain = Meow.search('alpha filler', padDocs, { k: 5, bandKeep: false })
const padIds = padPlain.map((h) => h.id).join(',')
const padMap = (last) => {
  const m = new Map(Meow.search('alpha filler', padDocs, { k: 60 }).map((h) => [h.id, 1]))
  m.set('pad59', last)
  return m
}
const padRr = (extra, last) => Meow.search('alpha filler', padDocs, {
  k: 5,
  rerank: true,
  rerankWeight: 0.8,
  rerankScores: padMap(last),
  ...(extra ? { rerankExtraHits: ['pad59'] } : {}),
})
const noExtra = padRr(false, 9).map((h) => h.id).join(',')
const highExtra = padRr(true, 9).map((h) => h.id).join(',')
const lowExtra = padRr(true, -9).map((h) => h.id).join(',')
check(
  'R50 rerankExtraHits 缺省时逐位不变：不传就没有池外条目被补进来',
  !noExtra.includes('pad59') && noExtra.startsWith(padIds.split(',').slice(0, 2).join(',')),
  JSON.stringify({ padIds, noExtra }),
)
check(
  'R51 池外条目 CE 给高分就能进榜（并集是「召回补口」，不是第二套打分口径）',
  highExtra.split(',')[0] === 'pad59' && highExtra.includes('pad00'),
  JSON.stringify({ highExtra }),
)
check(
  'R52 池外条目 CE 给低分就沉底：榜首与不传 extras 时一致',
  lowExtra.split(',')[0] === noExtra.split(',')[0] && !lowExtra.split(',')[0].includes('pad59'),
  JSON.stringify({ lowExtra, noExtra }),
)

// [2026-12-05 · 0.41.0] 并集默认开（depth 20），但只在**稠密就绪**时才有条目可补。
// 这台机器没有模型目录，所以两条路的输出必须逐位相同——这一条守的是「没装模型就安静退回」，
// 而不是「并集没接线」：接线由 R50–R52 用显式 extras 钉住。
const providerCalls = []
Meow.setRerankProvider(async ({ query, docs: ds, hits }) => {
  providerCalls.push(hits.length)
  const m = new Map()
  for (const h of hits) m.set(h.id, String(h.content ?? '').includes('filler') ? 3 : 0)
  return { scores: m, weight: 0.8 }
})
const withUnion = Meow.search('alpha filler', padDocs, { k: 5, rerank: true, rerankWeight: 0.8 })
const prevUnionEnv = process.env.MEOW_RERANK_UNION
process.env.MEOW_RERANK_UNION = '0'
const withoutUnion = Meow.search('alpha filler', padDocs, { k: 5, rerank: true, rerankWeight: 0.8 })
if (prevUnionEnv === undefined) delete process.env.MEOW_RERANK_UNION
else process.env.MEOW_RERANK_UNION = prevUnionEnv
Meow.setRerankProvider(null)

// [0.60.1 · AUDIT B] 引擎侧（meow）的重排失败必须在回执里说一句。
// 旧版只问插件自己的 provider 状态，看不见引擎抛的错，用户以为语义重排一直开着。
{
  const { rerankDegradeNote } = await import(pathToFileURL(at('lib', 'macro', 'defs', 'search.js')).href)
  const said = rerankDegradeNote(() => ({ enabled: true, engineError: 'opts is not defined' }))
  check('R59 引擎侧重排报错会写进降级说明', /引擎侧报错/.test(said) && /opts is not defined/.test(said), said.slice(0, 60))
  check('R59b 引擎没报错、模型就绪时不多嘴', rerankDegradeNote(() => ({ enabled: true, runtime: 'ready', modelReady: true })) === '', '')
  check('R59c 用户自己关掉重排时，引擎错误也不提示', rerankDegradeNote(() => ({ enabled: false, engineError: 'boom' })) === '', '')
  const p313Err = '引擎错误：' + '错'.repeat(200)
  const p313Long = rerankDegradeNote(() => ({ enabled: true, engineError: p313Err }))
  check('P313a 超长引擎报错截到 160 字并交代总长', p313Long.includes(p313Err.slice(0, 160)) && p313Long.includes(`…（共 ${p313Err.length} 字）`), p313Long.slice(0, 100))
  const p313Short = rerankDegradeNote(() => ({ enabled: true, engineError: '短错' }))
  check('P313b 短引擎报错原样引用、不加省略说明', p313Short.includes('引擎侧报错（短错）') && !p313Short.includes('字）'), p313Short.slice(0, 100))
}
check(
  'R53 裸 search 不碰 provider、也不碰并集：MEOW_RERANK_UNION 改不动它的输出（provider 只在工具路径上）',
  withUnion.map((h) => h.id).join(',') === withoutUnion.map((h) => h.id).join(',') && providerCalls.length === 0,
  JSON.stringify({ withUnion: withUnion.map((h) => h.id).join(','), withoutUnion: withoutUnion.map((h) => h.id).join(','), providerCalls }),
)

{
  const realFetch = globalThis.fetch
  const dir = mkdtempSync(path.join(tmpdir(), 'macro-rerank-race-'))
  const want = Buffer.alloc(4096, 0x61)
  let callNo = 0
  let releaseA = () => {}
  const holdA = new Promise((resolve) => { releaseA = resolve })
  globalThis.fetch = async () => {
    const mine = ++callNo
    return {
      ok: true,
      status: 200,
      body: (async function* () {
        if (mine === 1) {
          yield want.subarray(0, 1000)
          await holdA
          yield want.subarray(1000)
        } else {
          yield want
        }
      })(),
    }
  }
  try {
    const aP = downloadModel({ dir, files: { 'weight.bin': 'weight.bin' } })
    const bP = downloadModel({ dir, files: { 'weight.bin': 'weight.bin' } })
    const b = await bP
    releaseA()
    const a = await aP
    check('P494c 并发下载同一重排文件两个调用都成功', a.ok === true && b.ok === true, JSON.stringify({ a: a.reason ?? a.ok, b: b.reason ?? b.ok }))
    const got = statSync(path.join(dir, 'weight.bin')).size
    const left = readdirSync(dir).filter((f) => f.endsWith('.part'))
    check('P494d 并发下载后重排文件完整且无 .part 残留', got === want.length && left.length === 0, JSON.stringify({ got, want: want.length, left }))
  } catch (err) {
    check('P494c 并发下载同一重排文件两个调用都成功', false, String(err?.message ?? err))
    check('P494d 并发下载后重排文件完整且无 .part 残留', false, String(err?.message ?? err))
  } finally {
    globalThis.fetch = realFetch
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  probe-rerank：${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
