// [semantic 0.20.0 · F54] 可选语义通道的探针。
//
// 守的是什么：`semanticRerank` 只在调用方注入了向量时改变排序，其余情况**逐位**等于老行为。
// 这一条比任何收益读数都重要——引擎默认不加载模型，绝大多数调用路径都拿不到向量，
// 一旦「没向量也动了顺序」，就是全线静默回归。
//
// 跑法：node tools/probe-semantic.mjs
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { at } from './_root.mjs'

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

// 三段对话轮：词面上 A 最像（question 里原词最多），B 次之，C 最不像；
// 而向量故意让 C 最像。这样「有没有用向量」在榜首上直接可辨。
const docs = [
  { id: 'D1:1', title: '', content: 'Caroline: I adopted a kitten named Mochi last spring.', keywords: [], session: 'session_1' },
  { id: 'D1:2', title: '', content: 'Melanie: My sister took a pottery class on weekends.', keywords: [], session: 'session_1' },
  { id: 'D1:3', title: '', content: 'Caroline: The vet said the kitten needs a check-up.', keywords: [], session: 'session_1' },
  { id: 'D1:4', title: '', content: 'Melanie: We drove up to the lake for a picnic.', keywords: [], session: 'session_1' },
]
const query = 'Who adopted a kitten named Mochi?'
// 注意：余弦**只看方向、不看长度**，所以向量必须给不同方向，不能只给不同模长。
// 二维就够：`q = (1,0)`，`vec(x)` 与 q 的余弦正好是 x。
const QV = new Float32Array([1, 0])
const vec = (x) => new Float32Array([x, Math.sqrt(Math.max(0, 1 - x * x))])
const docVec = new Map([
  ['D1:1', vec(0.10)], // 词面榜首，语义最低
  ['D1:2', vec(0.20)],
  ['D1:3', vec(0.99)], // 语义榜首
  ['D1:4', vec(0.30)],
])
const baseOpts = { k: 4, bandKeep: false, expose: true, negation: true, context: false, hop2: false }
const ids = (hits) => hits.map((h) => h.id).join(',')
const scores = (hits) => hits.map((h) => Number(h.score.toFixed(6))).join(',')

const plain = Meow.search(query, docs, baseOpts)
const plainOff = Meow.search(query, docs, { ...baseOpts, semantic: false, queryVector: QV, vectorOf: (d) => docVec.get(d.id) })
check('S1 显式 semantic:false 与默认逐位相同', ids(plain) === ids(plainOff) && scores(plain) === scores(plainOff), ids(plain))

// 维度不符：形状不对就当没有 —— 不许把半截向量乘出个假分
const badDim = Meow.search(query, docs, { ...baseOpts, queryVector: new Float32Array([1, 0, 0]), vectorOf: (d) => docVec.get(d.id) })
check('S2 维度不符时逐位等于无向量', ids(badDim) === ids(plain) && scores(badDim) === scores(plain))

// α=0：调用方关掉额度，也不能动分
const zero = Meow.search(query, docs, { ...baseOpts, queryVector: QV, vectorOf: (d) => docVec.get(d.id), semanticAlpha: 0 })
check('S3 α=0 时逐位等于无向量', ids(zero) === ids(plain) && scores(zero) === scores(plain))

// 有向量：榜首应换成 D1:3，且分数只增不减。
// 这里显式给 α=1.4：夹具是「词面差 30 倍」的极端构造（10.69 vs 0.35），只有 1.4 能翻；
// 默认 α=1.0 的数值契约由 S14 单独守——那是公式，不是排序，不依赖夹具的差距大小。
const sem = Meow.search(query, docs, { ...baseOpts, queryVector: QV, vectorOf: (d) => docVec.get(d.id), semanticAlpha: 1.4 })
check('S4 注入向量后按余弦改序（α=1.4，榜首 = 语义最高那条）', sem[0] && sem[0].id === 'D1:3', ids(sem))
const baseScores = new Map(plain.map((h) => [h.id, Number(h.score)]))
check('S5 加权只加不减（每条分数 ≥ 原分）', sem.every((h) => Number(h.score) >= (baseScores.get(h.id) ?? -Infinity) - 1e-9))

// vectorOf 优先于 doc.vector：两条路给不同的向量，应该听 vectorOf
const docsWithVec = docs.map((d) => ({ ...d, vector: vec(1) })) // 全部「最像」——若读 doc.vector 就会抹平
const hookWins = Meow.search(query, docsWithVec, { ...baseOpts, queryVector: QV, vectorOf: (d) => docVec.get(d.id), semanticAlpha: 1.4 })
check('S6 vectorOf 优先于 doc.vector', ids(hookWins) === ids(sem), ids(hookWins))

// 只有部分条目拿得到向量：没向量的分不能被改
const partial = Meow.search(query, docs, { ...baseOpts, queryVector: QV, vectorOf: (d) => (d.id === 'D1:3' ? docVec.get(d.id) : undefined) })
const changed = partial.filter((h) => h.id !== 'D1:3' && Math.abs(Number(h.score) - (baseScores.get(h.id) ?? 0)) > 1e-9)
check('S7 部分覆盖时未命中的条目分数不变', changed.length === 0, `变了 ${changed.length} 条`)

// 上下文路：开 context 时走的是另一条出口，同样要生效且同样不许在无向量时动顺序
const ctxBase = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1 })
const ctxOff = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1, semantic: false, queryVector: QV, vectorOf: (d) => docVec.get(d.id) })
check('S8 上下文路：semantic:false 时逐位相同', ids(ctxBase) === ids(ctxOff) && scores(ctxBase) === scores(ctxOff))
const ctxSem = Meow.search(query, docs, { ...baseOpts, context: true, contextWindow: 1, queryVector: QV, vectorOf: (d) => docVec.get(d.id) })
check('S9 上下文路：有向量时语义最高那条进前二', ctxSem.slice(0, 2).some((h) => h.id === 'D1:3'), ids(ctxSem))

// 幂等：同一份输入连跑两次，顺序与分数逐位一致（不许有隐藏状态）
const again = Meow.search(query, docs, { ...baseOpts, queryVector: QV, vectorOf: (d) => docVec.get(d.id), semanticAlpha: 1.4 })
check('S10 可复现（连跑两次逐位一致）', ids(again) === ids(sem) && scores(again) === scores(sem))

// 防御：向量里有 NaN 不许抛，也不许把 NaN 塞进分数
const bad = Meow.search(query, docs, { ...baseOpts, queryVector: new Float32Array([NaN, 0, 0, 0]), vectorOf: (d) => docVec.get(d.id) })
check('S11 向量含 NaN 不抛且分数保持有限', bad.length === plain.length && bad.every((h) => Number.isFinite(Number(h.score))))

// 默认 α 的数值契约（S14）：不用排序断言，直接按公式核 —— 夹具的差距多大都不影响这条。
// α 定死 1.0（主人 m40196：再调就是在评测集上调参）。
const defaultSem = Meow.search(query, docs, { ...baseOpts, queryVector: QV, vectorOf: (d) => docVec.get(d.id) })
const topScore = Math.max(...plain.map((h) => Number(h.score)))
const cosOf = (d) => {
  const v = docVec.get(d.id)
  return QV[0] * v[0] + QV[1] * v[1]
}
const expectScore = new Map(plain.map((h) => [h.id, Number(plain.find((p) => p.id === h.id).score) + 1.0 * topScore * cosOf(h)]))
check(
  'S14 默认 α=1.0：每条分数 = 原分 + 1.0·top·cos（公式精确）',
  defaultSem.every((h) => Math.abs(Number(h.score) - expectScore.get(h.id)) < 1e-6),
  defaultSem.map((h) => `${h.id}:${Number(h.score).toFixed(3)}/${expectScore.get(h.id).toFixed(3)}`).join(' '),
)


const src = readFileSync(ENGINE, 'utf8')
check('S12 默认 α = 1.0', /const SEMANTIC_ALPHA = 1\.0;/.test(src))
check('S13 引擎不加载模型（无 onnx / fs 读取）', !/onnxruntime|model_quantized/i.test(src.slice(src.indexOf('function semanticRerank'), src.indexOf('function semanticRerank') + 2600)))

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  probe-semantic：${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
