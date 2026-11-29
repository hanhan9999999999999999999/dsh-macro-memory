/**
 * 最小 cross-encoder 运行时：onnxruntime-node + 自写 WordPiece + 单标量打分。
 *
 * 模型：`Xenova/ms-marco-MiniLM-L-12-v2` 的 int8 量化 onnx（33MB）。
 * 输入 `[CLS] query [SEP] doc [SEP]`，输出一个 logit（越大越相关）；这里不做 sigmoid——
 * 引擎侧只按**批内 min-max** 归一后加 `w·top`，绝对水平跨批不可比，sigmooid 会把不同问句的
 * 难度压成同一档（F56 离线实测：prob 融合在 0.1~2.0 权重下读数几乎不动，minmax 才拉得开）。
 *
 * 依赖是**可选**的：`onnxruntime-node` 只是 optionalDependencies，缺了这里返回
 * `{ ok:false, reason }`，检索照旧走词法——「缺失降级」不许变成「装了才不崩」。
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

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
 * @param {{modelDir: string, requireFrom?: string|URL, intraOpThreads?: number, batch?: number,
 *          maxLen?: number}} opts
 * @returns {Promise<{ok: true, score(pairs: [string, string][]): Promise<number[]>,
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
    tokenizer = WordPieceTokenizer.fromVocabText(vocabText, { maxLen: Number.isFinite(opts.maxLen) ? opts.maxLen : 192 })
  } catch (err) {
    await session.release?.()
    return { ok: false, reason: `tokenizer: ${err && err.message ? err.message : err}` }
  }

  const Tensor = ortApi.Tensor
  const inputNames = new Set(session.inputNames ?? [])
  const wantsTokenTypes = inputNames.has('token_type_ids')
  const batchSize = Math.max(1, Number.isFinite(opts.batch) ? opts.batch : 16)
  let count = 0

  /** 一批（≤ batchSize 对）编码成一个 int64 张量，长度按批内最长补齐。 */
  function batchTensor(pairs) {
    const encoded = pairs.map(([q, d]) => tokenizer.encodePair(q, d))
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
    return { feeds, rows }
  }

  async function score(pairs) {
    const list = Array.isArray(pairs) ? pairs : []
    const out = new Array(list.length)
    for (let start = 0; start < list.length; start += batchSize) {
      const chunk = list.slice(start, start + batchSize).map((p) => [
        typeof p?.[0] === 'string' ? p[0] : String(p?.[0] ?? ''),
        typeof p?.[1] === 'string' ? p[1] : String(p?.[1] ?? ''),
      ])
      const { feeds, rows } = batchTensor(chunk)
      const result = await session.run(feeds)
      const first = result[session.outputNames?.[0]] ?? Object.values(result)[0]
      const data = first?.data
      if (!data || typeof data.length !== 'number') throw new Error('unexpected model output')
      for (let i = 0; i < rows; i += 1) out[start + i] = Number(data[i])
      count += rows
    }
    return out
  }

  return {
    ok: true,
    score,
    get count() {
      return count
    },
    async dispose() {
      await session.release?.()
    },
  }
}
