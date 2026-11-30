/**
 * 最小嵌入运行时：onnxruntime-node + 自写 WordPiece + 均值池化。
 *
 * 口径与 Python 侧（sentence-transformers / bge-small-en-v1.5）逐位对齐：
 * 正文取 `${speaker}: ${text}`（由调用方拼好）、查询加 bge 检索前缀
 * `Represent this sentence for searching relevant passages: `（也在调用方）、
 * `max_length=256`、`mean pooling(attention_mask)`、L2 归一。
 *
 * 依赖是**可选**的：`onnxruntime-node` 只是 optionalDependencies，缺了这里返回
 * `{ ok:false, reason }`，检索照旧走词法——「缺失降级」不许变成「装了才不崩」。
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

const QUERY_PREFIX = 'Represent this sentence for searching relevant passages: '

/** 模型文件名 → 期望的最小字节数（防半截文件当成可用模型）。 */
export const MODEL_FILES = {
  'model_quantized.onnx': 30 * 1024 * 1024,
  'vocab.txt': 200 * 1024,
}

function requireFrom(base) {
  // 生产环境 base 是插件包自己的目录；探针可以借一个装着 ORT 的目录来跑对齐。
  return createRequire(base)
}

export function modelReady(modelDir) {
  if (!modelDir || !fs.existsSync(modelDir)) return false
  for (const [name, minBytes] of Object.entries(MODEL_FILES)) {
    const file = path.join(modelDir, name)
    try {
      const st = fs.statSync(file)
      if (!st.isFile() || st.size < minBytes) return false
    } catch {
      return false
    }
  }
  return true
}

/**
 * @param {{modelDir: string, requireFrom?: string|URL, intraOpThreads?: number, batch?: number}} opts
 * @returns {Promise<{ok: true, dim: number, embed(texts: string[]): Promise<Float32Array[]>,
 *                    count: number, dispose(): Promise<void>} | {ok: false, reason: string}>}
 */
export async function openRuntime(opts = {}) {
  const modelDir = opts.modelDir
  if (!modelReady(modelDir)) return { ok: false, reason: 'model-missing' }

  let ort
  try {
    const req = requireFrom(opts.requireFrom ?? import.meta.url)
    ort = req('onnxruntime-node')
  } catch (err) {
    return { ok: false, reason: `onnxruntime-node-missing: ${err && err.message ? err.message : err}` }
  }
  // 有些版本把 API 挂在 default 上（CJS 互操作差异），两种都认。
  const ortApi = ort && ort.InferenceSession ? ort : ort && ort.default ? ort.default : null
  if (!ortApi || typeof ortApi.InferenceSession?.create !== 'function') {
    return { ok: false, reason: 'onnxruntime-node-broken' }
  }

  let session
  try {
    session = await ortApi.InferenceSession.create(path.join(modelDir, 'model_quantized.onnx'), {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: Number.isFinite(opts.intraOpThreads) ? opts.intraOpThreads : 2,
    })
  } catch (err) {
    return { ok: false, reason: `session: ${err && err.message ? err.message : err}` }
  }

  let tokenizer
  try {
    const vocabText = fs.readFileSync(path.join(modelDir, 'vocab.txt'), 'utf8')
    const { WordPieceTokenizer } = await import('./tokenizer.js')
    tokenizer = WordPieceTokenizer.fromVocabText(vocabText, { maxLen: 256 })
  } catch (err) {
    await session.release?.()
    return { ok: false, reason: `tokenizer: ${err && err.message ? err.message : err}` }
  }

  const Tensor = ortApi.Tensor
  const inputNames = new Set(session.inputNames ?? [])
  const wantsTokenTypes = inputNames.has('token_type_ids')
  const batchSize = Math.max(1, Number.isFinite(opts.batch) ? opts.batch : 16)
  let dim = 0
  let count = 0

  /** 一批（≤ batchSize 条）编码成一个 int64 张量，长度按批内最长补齐。 */
  function batchTensor(texts) {
    const encoded = texts.map((t) => tokenizer.encodeForModel(t))
    const width = encoded.reduce((m, e) => Math.max(m, e.inputIds.length), 1)
    const rows = encoded.length
    const ids = new BigInt64Array(rows * width)
    const mask = new BigInt64Array(rows * width)
    for (let r = 0; r < rows; r += 1) {
      const { inputIds, attentionMask } = encoded[r]
      for (let c = 0; c < width; c += 1) {
        const at = r * width + c
        ids[at] = BigInt(inputIds[c] ?? tokenizer.padId)
        mask[at] = BigInt(attentionMask[c] ?? 0)
      }
    }
    const feeds = {
      input_ids: new Tensor('int64', ids, [rows, width]),
      attention_mask: new Tensor('int64', mask, [rows, width]),
    }
    if (wantsTokenTypes) feeds.token_type_ids = new Tensor('int64', new BigInt64Array(rows * width), [rows, width])
    return { feeds, mask, rows, width }
  }

  function pool(hidden, mask, rows, width) {
    const out = []
    const d = hidden.length / (rows * width)
    for (let r = 0; r < rows; r += 1) {
      const acc = new Float64Array(d)
      let n = 0
      for (let c = 0; c < width; c += 1) {
        if (mask[r * width + c] === 0n) continue
        n += 1
        const base = (r * width + c) * d
        for (let k = 0; k < d; k += 1) acc[k] += hidden[base + k]
      }
      const vec = new Float32Array(d)
      let norm = 0
      for (let k = 0; k < d; k += 1) {
        const v = n > 0 ? acc[k] / n : 0
        vec[k] = v
        norm += v * v
      }
      norm = Math.sqrt(norm)
      if (norm > 0) for (let k = 0; k < d; k += 1) vec[k] /= norm
      out.push(vec)
    }
    return out
  }

  async function embed(texts) {
    const list = Array.isArray(texts) ? texts : [texts]
    const out = new Array(list.length)
    for (let start = 0; start < list.length; start += batchSize) {
      const chunk = list.slice(start, start + batchSize).map((t) => (typeof t === 'string' ? t : String(t ?? '')))
      const { feeds, mask, rows, width } = batchTensor(chunk)
      const result = await session.run(feeds)
      const first = result[session.outputNames?.[0]] ?? Object.values(result)[0]
      const hidden = first?.data
      if (!hidden || typeof hidden.length !== 'number') throw new Error('unexpected model output')
      const vectors = pool(hidden, mask, rows, width)
      for (let i = 0; i < vectors.length; i += 1) out[start + i] = vectors[i]
      if (dim === 0) dim = vectors[0]?.length ?? 0
      count += vectors.length
    }
    return out
  }

  return {
    ok: true,
    get dim() {
      return dim
    },
    embed,
    get count() {
      return count
    },
    async dispose() {
      await session.release?.()
    },
  }
}

export { QUERY_PREFIX }
