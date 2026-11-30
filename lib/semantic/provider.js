/**
 * 插件侧的语义通道：把「模型/运行时/缓存/开关」这些事全关在这一层，
 * 引擎只认一个函数 `provider({ query, hits })`。
 *
 * 产品口径（主人 m39615 / m39651）：
 *   - 默认开，但**模型不打包**：第一次真正检索时才在后台下 34MB 量化 onnx，下完即用；
 *     下载期间与下载失败时安静退回词法（引擎那边没有向量就逐位不变，probe-semantic S1 守着）。
 *   - `onnxruntime-node` 是 optionalDependencies：没装 → `semanticStatus().runtime='missing'`，
 *     检索照旧，日志里给一句「想开语义通道装它」。
 *   - 向量按「内容哈希」缓存：记忆改了内容自然失效，没改就永不重算。
 */
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { openRuntime, modelReady } from './runtime.js'
import { downloadModel } from './download.js'

const CACHE_MAX = 6000

/** 模型放哪：显式配置 > `DSH_SEMANTIC_MODEL_DIR` > 库目录旁的 `models/<repo>`。
 *  DSH_HOME 只有 platform.js 能读（verify「只有 platform.js 读 DSH_HOME」那条判据），所以这里
 *  不自己拼 home —— 调用方（lib/index.js）把库目录或显式目录传进来。 */
export function defaultModelDir(env = process.env, memoryHome) {
  if (env.DSH_SEMANTIC_MODEL_DIR) return env.DSH_SEMANTIC_MODEL_DIR
  if (typeof memoryHome === 'string' && memoryHome.length > 0) return path.join(memoryHome, 'models', 'bge-small-en-v1.5')
  return path.join(os.tmpdir(), 'dsh-semantic', 'bge-small-en-v1.5')
}

const hashOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)
const textOf = (doc) => (typeof doc?.content === 'string' ? doc.content : String(doc?.content ?? ''))
const docKey = (doc) => `${doc?.id ?? ''}\u0000${hashOf(textOf(doc))}`

/**
 * @param {{modelDir?: string, alpha?: number, enabled?: boolean, autoDownload?: boolean,
 *          requireFrom?: string|URL, log?: (msg: string) => void, warn?: (msg: string) => void}} opts
 */
export function createSemantic(opts = {}) {
  const state = {
    enabled: opts.enabled !== false,
    alpha: Number.isFinite(opts.alpha) ? opts.alpha : 1.0,
    modelDir:
      opts.modelDir && opts.modelDir.length > 0
        ? opts.modelDir
        : defaultModelDir(process.env, opts.memoryHome),
    autoDownload: opts.autoDownload !== false,
    runtime: null, // {ok:true,...} | {ok:false,reason}
    lastError: '',
    downloading: null,
    embedded: 0,
  }
  const say = (m) => opts.log?.(m)
  const warn = (m) => opts.warn?.(m)
  const cache = new Map()

  function cacheGet(key) {
    if (!cache.has(key)) return null
    const vec = cache.get(key)
    cache.delete(key)
    cache.set(key, vec)
    return vec
  }

  function cacheSet(key, vec) {
    cache.set(key, vec)
    state.embedded += 1
    while (cache.size > CACHE_MAX) {
      const first = cache.keys().next().value
      cache.delete(first)
    }
  }

  function startDownload() {
    if (state.downloading !== null || !state.autoDownload) return state.downloading
    say(`[semantic] 模型缺，后台下载到 ${state.modelDir}`)
    state.downloading = downloadModel({ dir: state.modelDir, log: say })
      .then((res) => {
        if (res.ok) say(`[semantic] 模型就绪（${(res.bytes / 1048576).toFixed(1)}MB）`)
        else {
          state.lastError = res.reason
          warn(`[semantic] 模型下载失败：${res.reason}（检索退回词法）`)
        }
        return res
      })
      .catch((err) => {
        state.lastError = String(err && err.message ? err.message : err)
        warn(`[semantic] 模型下载异常：${state.lastError}`)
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
    const rt = await openRuntime({ modelDir: state.modelDir, requireFrom: opts.requireFrom })
    state.runtime = rt
    if (!rt.ok) {
      state.lastError = rt.reason
      warn(`[semantic] 运行时不可用：${rt.reason}（检索退回词法）`)
      return null
    }
    say('[semantic] 运行时就绪')
    return rt
  }

  /** 引擎侧的 provider：没有模型/运行时/关开关时一律返回 null（引擎逐位不变）。 */
  async function provider({ query, hits }) {
    if (!state.enabled) return null
    const rt = await ensureRuntime()
    if (!rt) return null
    const list = Array.isArray(hits) ? hits : []
    if (list.length === 0) return null

    const prompt = String(query ?? '')
    const qKey = `q\u0000${hashOf(prompt)}`
    let queryVector = cacheGet(qKey)
    const pending = []
    if (queryVector === null) pending.push([qKey, prompt])
    const vectorOf = new Map()
    const seen = new Set()
    for (const hit of list) {
      const key = docKey(hit)
      if (seen.has(key)) continue
      seen.add(key)
      const vec = cacheGet(key)
      if (vec !== null) vectorOf.set(hit.id, vec)
      else pending.push([key, textOf(hit)])
    }
    if (pending.length > 0) {
      const vectors = await rt.embed(pending.map((p) => p[1]))
      for (let i = 0; i < pending.length; i += 1) {
        const [key, text] = pending[i]
        const vec = vectors[i]
        if (!vec) continue
        cacheSet(key, vec)
        if (key === qKey) queryVector = vec
      }
    }
    // 缓存容量挤压时可能有条目刚被淘汰：按 key 现取一次，取不到就让它退回词法分。
    for (const hit of list) {
      if (vectorOf.has(hit.id)) continue
      const vec = cacheGet(docKey(hit))
      if (vec !== null) vectorOf.set(hit.id, vec)
    }
    if (queryVector === null || vectorOf.size === 0) return null
    return {
      queryVector,
      semanticAlpha: state.alpha,
      vectorOf: (doc) => vectorOf.get(doc?.id) ?? cacheGet(docKey(doc)),
    }
  }

  function status() {
    return {
      enabled: state.enabled,
      modelDir: state.modelDir,
      modelReady: modelReady(state.modelDir),
      runtime: state.runtime === null ? 'idle' : state.runtime.ok ? 'ready' : 'error',
      dim: state.runtime && state.runtime.ok ? state.runtime.dim : 0,
      alpha: state.alpha,
      downloaded: state.downloading !== null,
      cached: cache.size,
      embedded: state.embedded,
      lastError: state.lastError,
    }
  }

  async function dispose() {
    if (state.runtime && state.runtime.ok) await state.runtime.dispose?.()
    state.runtime = null
    cache.clear()
  }

  /** 热更新开关：设置页改 `semantic` / `semanticAlpha` 走这条，不用重挂引擎。 */
  function configure(next = {}) {
    if (typeof next.enabled === 'boolean') state.enabled = next.enabled
    if (Number.isFinite(next.alpha)) state.alpha = next.alpha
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
