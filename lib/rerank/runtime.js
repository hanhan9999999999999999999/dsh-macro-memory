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
import { pathToFileURL } from 'node:url'

/** 模型文件名 → 期望的最小字节数（防半截文件当成可用模型）。 */
export const MODEL_FILES = {
  'model_quantized.onnx': 30 * 1024 * 1024,
  'vocab.txt': 200 * 1024,
}

/** 多语种 CE（`bge-reranker-base` 的 XLM-R 量化导出）：分词器是 SentencePiece，
 *  目录里给的是 `tokenizer.json`（17MB）而不是 `vocab.txt`，权重也大一个量级。
 *  为什么值得多背一份：中文问句在 0.24.8 之前一次都进不了 CE（语言门），而 zh-sem 上
 *  单是这一个模型就把 hit@1 从 0.5625 拉到 0.8750（详见 docs/EVAL-CLAIMS.md）。 */
export const SP_MODEL_FILES = {
  'model_quantized.onnx': 250 * 1024 * 1024,
  'tokenizer.json': 8 * 1024 * 1024,
}

/** 目录用哪种分词器：有 tokenizer.json 就是 SentencePiece（XLM-R 系），否则按 WordPiece。
 *  用**文件存在**判而不是目录名判——用户可以把模型放任何地方、叫任何名字。 */
export const tokenizerKindOf = (modelDir) => {
  try {
    return fs.existsSync(path.join(modelDir, 'tokenizer.json')) ? 'sentencepiece' : 'wordpiece'
  } catch {
    return 'wordpiece'
  }
}

/** 这个文件的真实位置：优先目录根，其次 HF 仓库原样的 `onnx/` 子目录。
 *  为什么要两处都认：我们自己下的老模型落平铺（下载器写的是文件名），而从 HF 仓库整包拷来的
 *  多语种模型保留 `onnx/model_quantized.onnx`——同一个目录结构不该因为来源不同就判「没装好」。 */
export const modelFilePathOf = (modelDir, name) => {
  const flat = path.join(modelDir, name)
  try {
    if (fs.existsSync(flat)) return flat
  } catch { /* 落到下面的候选 */ }
  const nested = path.join(modelDir, 'onnx', name)
  try {
    if (fs.existsSync(nested)) return nested
  } catch { /* 回平铺路径，交给调用方报那一条 */ }
  return flat
}

/** 这套目录该验哪几个文件。 */
export const modelFilesOf = (modelDir) =>
  tokenizerKindOf(modelDir) === 'sentencepiece' ? SP_MODEL_FILES : MODEL_FILES

export function modelReady(modelDir) {
  if (!modelDir || !fs.existsSync(modelDir)) return false
  for (const [name, minBytes] of Object.entries(modelFilesOf(modelDir))) {
    const file = modelFilePathOf(modelDir, name)
    try {
      const st = fs.statSync(file)
      if (!st.isFile() || st.size < minBytes) return false
    } catch {
      return false
    }
  }
  return true
}

function requireFrom(base) {
  // 生产环境 base 是插件包自己的目录；探针可以借一个装着 ORT 的目录来跑对齐。
  return createRequire(base)
}

/**
 * 只加载并校验本插件解析到的 `onnxruntime-node` 绑定，不打开模型。
 *
 * preload 在模型缺失/下载中时也必须走这里：一旦跳过，稠密通道
 * （`@huggingface/transformers`）会先加载它自己的旧 ORT 并占住进程级 API 版本，
 * 等模型下完再开 CE 就撞 `requested API version [31]`（旧库是 1.30.0）。
 * 缺失或损坏只回原因、不抛，调用方继续安静退回词法。
 */
export function loadRuntimeBinding(opts = {}) {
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
  return { ok: true, ort: ortApi }
}

/**
 * 只有在**目录用的是 SentencePiece 分词器**时才需要 `@huggingface/transformers`：
 * 它是可选依赖，找不到就返回 null，调用方退回 `{ok:false, reason:'tokenizer-module-missing'}`，
 * 检索照旧走词法。查找顺序与稠密侧同源：显式 opts > 两个环境变量 > 从 ORT 基座 resolve。
 */
async function loadTransformers(opts) {
  const seen = new Set()
  const tryPath = async (raw) => {
    const p = String(raw ?? '').trim()
    if (p.length === 0 || seen.has(p)) return null
    seen.add(p)
    try {
      const href = p.startsWith('file:') ? p : pathToFileURL(p).href
      return await import(href)
    } catch {
      return null
    }
  }
  for (const cand of [opts.tokenizerModule, process.env.DSH_RERANK_TOKENIZER_MODULE, process.env.MEOW_VEC_MODULE]) {
    const got = await tryPath(cand)
    if (got !== null) return got
  }
  try {
    const req = requireFrom(opts.requireFrom ?? import.meta.url)
    const resolved = req.resolve('@huggingface/transformers')
    return await import(pathToFileURL(resolved).href)
  } catch {
    return null
  }
}

/**
 * @param {{modelDir: string, requireFrom?: string|URL, intraOpThreads?: number, batch?: number,
 *          maxLen?: number, tokenizerModule?: string}} opts
 * @returns {Promise<{ok: true, score(pairs: [string, string][]): Promise<number[]>,
 *                    count: number, dispose(): Promise<void>} | {ok: false, reason: string}>}
 */
export async function openRuntime(opts = {}) {
  const modelDir = opts.modelDir
  if (!modelReady(modelDir)) return { ok: false, reason: 'model-missing' }

  const loaded = loadRuntimeBinding(opts)
  if (!loaded.ok) return loaded
  const ortApi = loaded.ort

  let session
  try {
    session = await ortApi.InferenceSession.create(modelFilePathOf(modelDir, 'model_quantized.onnx'), {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      intraOpNumThreads: Number.isFinite(opts.intraOpThreads) ? opts.intraOpThreads : 2,
    })
  } catch (err) {
    return { ok: false, reason: `session: ${err && err.message ? err.message : err}` }
  }

  const kind = tokenizerKindOf(modelDir)
  /** 把一批 pair 编码成 {ids, mask, rows, width}：两种分词器共用这一张形状，后面的张量代码只有一份。 */
  let encodeBatch
  try {
    const defaultLen = kind === 'sentencepiece' ? 256 : 192
    const maxLen = Number.isFinite(opts.maxLen) ? opts.maxLen : defaultLen
    if (kind === 'sentencepiece') {
      const mod = await loadTransformers(opts)
      if (mod === null) {
        await session.release?.()
        return { ok: false, reason: 'tokenizer-module-missing' }
      }
      const tok = await mod.AutoTokenizer.from_pretrained(modelDir, { local_files_only: true })
      encodeBatch = async (pairs) => {
        const enc = await tok(pairs.map((p) => p[0]), {
          text_pair: pairs.map((p) => p[1]),
          padding: true,
          truncation: true,
          max_length: maxLen,
        })
        const ids = enc.input_ids
        const [rows, width] = ids.dims
        return {
          ids: BigInt64Array.from(ids.data),
          mask: BigInt64Array.from(enc.attention_mask.data),
          rows,
          width,
        }
      }
    } else {
      const vocabText = fs.readFileSync(path.join(modelDir, 'vocab.txt'), 'utf8')
      const { WordPieceTokenizer } = await import('./tokenizer.js')
      const tokenizer = WordPieceTokenizer.fromVocabText(vocabText, { maxLen })
      encodeBatch = async (pairs) => {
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
        return { ids, mask, rows, width }
      }
    }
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
  async function batchTensor(pairs) {
    const { ids, mask, rows, width } = await encodeBatch(pairs)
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
      const { feeds, rows } = await batchTensor(chunk)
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
