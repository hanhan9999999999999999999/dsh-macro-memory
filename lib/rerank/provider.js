/**
 * 插件侧的重排通道：把「模型/运行时/缓存/开关」这些事全关在这一层，
 * 引擎只认一个函数 `provider({ query, docs, hits })` → `{ scores, weight }`。
 *
 * 产品口径（主人 m39615 / m42262）：
 *   - 默认开，但**模型不打包**：第一次真正检索时才在后台下 22MB 量化 onnx，下完即用；
 *     下载期间与下载失败时安静退回词法（引擎那边没有分数就逐位不变，probe-rerank R1 守着）。
 *   - `onnxruntime-node` 是 optionalDependencies：没装 → `status().runtime='error'`，
 *     检索照旧，日志里给一句「想开重排装它」。
 *   - 分数按「问句哈希 + 文档内容哈希」缓存：记忆改了内容自然失效，没改就永不重算。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { openRuntime, modelReady } from './runtime.js'
import { downloadModel } from './download.js'

const CACHE_MAX = 20000

/** 模型放哪：显式配置 > `DSH_RERANK_MODEL_DIR` > 库目录旁的 `models/<repo>`。
 *  DSH_HOME 只有 platform.js 能读（verify「只有 platform.js 读 DSH_HOME」那条判据），所以这里
 *  不自己拼 home —— 调用方（lib/index.js）把库目录或显式目录传进来。 */
export function defaultModelDir(env = process.env, memoryHome) {
  if (env.DSH_RERANK_MODEL_DIR) return env.DSH_RERANK_MODEL_DIR
  if (typeof memoryHome === 'string' && memoryHome.length > 0) {
    return path.join(memoryHome, 'models', 'ms-marco-minilm-l12-v2')
  }
  return path.join(os.tmpdir(), 'dsh-rerank', 'ms-marco-minilm-l12-v2')
}

const hashOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const textOf = (doc) => (typeof doc?.content === 'string' ? doc.content : String(doc?.content ?? ''))
const pairKey = (query, text) => `${hashOf(query)}\u0000${hashOf(text)}`

/**
 * @param {{modelDir?: string, weight?: number, enabled?: boolean, autoDownload?: boolean,
 *          requireFrom?: string|URL, maxLen?: number, log?: (msg: string) => void,
 *          warn?: (msg: string) => void}} opts
 */
// [2026-11-29] 重排模型是英文的（ms-marco-MiniLM-L-12-v2）。中文问句上实测 hit@1 -2.5pp、
// hit@5 -10pp、MRR -4.5pp（zh 40 题同数据对照：0.4000/0.8000/0.5849 -> 0.3750/0.7000/0.5377），
// 英文训练的重排器给中文配对打的分不可靠。判据与检索侧的稠密语言门一致：CJK 码点占比 >=30% 算中文，
// 直接交回 null，引擎就按纯词法走。想强行对中文重排设 DSH_RERANK_CJK=1。
const RERANK_CJK_RATIO = 0.3
function mostlyCjk(s) {
  const str = String(s ?? '')
  let cjk = 0
  let total = 0
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i)
    if (c <= 32) continue
    total++
    if ((c >= 0x3400 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff)) cjk++
  }
  return total > 0 && cjk / total >= RERANK_CJK_RATIO
}

export function createRerank(opts = {}) {  const state = {
    enabled: opts.enabled !== false,
    weight: Number.isFinite(opts.weight) ? opts.weight : 0.8,
    modelDir:
      opts.modelDir && opts.modelDir.length > 0
        ? opts.modelDir
        : defaultModelDir(process.env, opts.memoryHome),
    autoDownload: opts.autoDownload !== false,
    runtime: null, // {ok:true,...} | {ok:false,reason}
    lastError: '',
    downloading: null,
    scored: 0,
    allowCjk: opts.allowCjk === true || process.env.DSH_RERANK_CJK === '1',
  }
  const say = (m) => opts.log?.(m)
  const warn = (m) => opts.warn?.(m)
  const cache = new Map()

  function cacheGet(key) {
    if (!cache.has(key)) return null
    const val = cache.get(key)
    cache.delete(key)
    cache.set(key, val)
    return val
  }

  function cacheSet(key, val) {
    cache.set(key, val)
    state.scored += 1
    while (cache.size > CACHE_MAX) {
      const first = cache.keys().next().value
      cache.delete(first)
    }
  }

  function startDownload() {
    if (state.downloading !== null || !state.autoDownload) return state.downloading
    say(`[rerank] 模型缺，后台下载到 ${state.modelDir}`)
    state.downloading = downloadModel({ dir: state.modelDir, log: say })
      .then((res) => {
        if (res.ok) say(`[rerank] 模型就绪（${(res.bytes / 1048576).toFixed(1)}MB）`)
        else {
          state.lastError = res.reason
          warn(`[rerank] 模型下载失败：${res.reason}（检索退回词法）`)
        }
        return res
      })
      .catch((err) => {
        state.lastError = String(err && err.message ? err.message : err)
        warn(`[rerank] 模型下载异常：${state.lastError}`)
        return { ok: false, reason: state.lastError }
      })
      .finally(() => {
        state.downloading = null
      })
    return state.downloading
  }

  async function ensureRuntime() {
    if (state.runtime !== null) return state.runtime.ok ? state.runtime : null
    if (!modelReady(state.modelDir)) {
      startDownload()
      return null
    }
    const rt = await openRuntime({
      modelDir: state.modelDir,
      requireFrom: opts.requireFrom,
      maxLen: opts.maxLen,
    })
    state.runtime = rt
    if (!rt.ok) {
      state.lastError = rt.reason
      warn(`[rerank] 运行时不可用：${rt.reason}（检索退回词法）`)
      return null
    }
    say('[rerank] 运行时就绪')
    return rt
  }

  /** 引擎侧的 provider：没有模型/运行时/关开关时一律返回 null（引擎逐位不变）。 */
  async function provider({ query, docs, hits }) {
    if (!state.enabled) return null
    const rt = await ensureRuntime()
    if (!rt) return null
    const list = Array.isArray(hits) ? hits : []
    if (list.length < 1) return null

    const prompt = String(query ?? '')
    if (!state.allowCjk && mostlyCjk(prompt)) return null
    const byId = new Map()
    for (const d of Array.isArray(docs) ? docs : []) {
      if (d && d.id !== undefined) byId.set(d.id, d)
    }
    const scores = new Map()
    const pending = []
    for (const hit of list) {
      if (!hit || hit.id === undefined) continue
      const text = textOf(byId.get(hit.id) ?? hit)
      const key = pairKey(prompt, text)
      const got = cacheGet(key)
      if (got !== null) scores.set(hit.id, got)
      else pending.push([hit.id, text, key])
    }
    if (pending.length > 0) {
      const vals = await rt.score(pending.map((p) => [prompt, p[1]]))
      for (let i = 0; i < pending.length; i += 1) {
        const [id, , key] = pending[i]
        const v = vals[i]
        if (typeof v !== 'number' || !Number.isFinite(v)) continue
        cacheSet(key, v)
        scores.set(id, v)
      }
    }
    if (scores.size === 0) return null
    return { scores, weight: state.weight }
  }

  function status() {
    return {
      enabled: state.enabled,
      modelDir: state.modelDir,
      modelReady: modelReady(state.modelDir),
      runtime: state.runtime === null ? 'idle' : state.runtime.ok ? 'ready' : 'error',
      weight: state.weight,
      downloaded: state.downloading !== null,
      cached: cache.size,
      scored: state.scored,
      lastError: state.lastError,
    }
  }

  async function dispose() {
    if (state.runtime && state.runtime.ok) await state.runtime.dispose?.()
    state.runtime = null
    cache.clear()
  }

  /** 热更新开关：设置页改 `rerank` / `rerankWeight` 走这条，不用重挂引擎。 */
  function configure(next = {}) {
    if (typeof next.enabled === 'boolean') state.enabled = next.enabled
    if (Number.isFinite(next.weight)) state.weight = next.weight
  }

  return {
    provider,
    status,
    configure,
    dispose,
    get modelDir() {
      return state.modelDir
    },
  }
}

/** 供 doctor / 探针用：模型目录里有没有可用的两个文件。 */
export function inspectModelDir(dir) {
  return {
    dir,
    exists: fs.existsSync(dir),
    ready: modelReady(dir),
  }
}
