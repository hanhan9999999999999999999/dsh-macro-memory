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
// 平台事实只有 `lib/macro/platform.js` 能问（`probe-platform` P8 / `probe-mac` M1 两条判据守着：
// 「分散读＝以后一定会漏改一处」）。这里连默认参数都不自己读平台。
import { currentPlatform, isWindows } from '../macro/platform.js'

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

/** 用户级共享的模型库：**装一次，全机可用**。
 *
 *  为什么需要（`docs/PLAN-SCORE.md:570` 记的那条）：`memoryHome` 是引擎的 `projectDir`，默认
 *  `.dsh-meow`，**相对工作区**。于是 34MB 的模型落在 `<工作区>/.dsh-meow/models/…`——用户换一个
 *  项目就重下一遍，而重排是默认开的，等于每个新工作区开场都白等一次下载。
 *
 *  位置按平台惯例：Windows 用 `%LOCALAPPDATA%`，其余用 `~/.cache`；两者都是「重启也在、不在临时目录」。
 *  显式覆盖走 `DSH_MACRO_MODEL_HOME`（整台机器一个开关）。
 */
export function sharedModelRoot(env = process.env, platform = currentPlatform(), homedir = os.homedir()) {
  const custom = String(env.DSH_MACRO_MODEL_HOME ?? '').trim()
  if (custom.length > 0) return custom
  if (isWindows(platform)) {
    const local = String(env.LOCALAPPDATA ?? '').trim()
    if (local.length > 0) return path.join(local, 'dsh-macro-memory', 'models')
  }
  return path.join(homedir, '.cache', 'dsh-macro-memory', 'models')
}

/** 模型目录的**查找顺序**（不是下载顺序）：显式 > 库目录旁（老位置，已在用的别逼用户搬） > 共享缓存。
 *  显式配置时只有一条——用户说在哪就在哪，不去猜第二个地方。 */
export function modelCandidates(env = process.env, memoryHome, platform = currentPlatform(), homedir = os.homedir()) {
  if (env.DSH_RERANK_MODEL_DIR) return [env.DSH_RERANK_MODEL_DIR]
  const repo = 'ms-marco-minilm-l12-v2'
  const out = []
  if (typeof memoryHome === 'string' && memoryHome.length > 0) out.push(path.join(memoryHome, 'models', repo))
  out.push(path.join(sharedModelRoot(env, platform, homedir), repo))
  return out
}

/** 选一个「已经装好」的目录；一个都没装好就返回**首个下载点**（库目录旁优先，保持老行为：
 *  下载目标和以前逐位相同，老用户不会因为升级而多出一份 34MB；新用户若库目录是相对的，
 *  由 `createRerank` 传下来的 `memoryHome` 决定落点，而共享缓存始终是后备查找位）。 */
export function resolveModelDir(env = process.env, memoryHome, isReady = modelReady, platform = currentPlatform(), homedir = os.homedir()) {
  const list = modelCandidates(env, memoryHome, platform, homedir)
  for (const dir of list) {
    try { if (isReady(dir)) return dir } catch { /* 探测失败就当这个不存在 */ }
  }
  return list[0]
}

const hashOf = (text) => createHash('sha1').update(text).digest('hex').slice(0, 16)
// [0.24.7 · P0-2 实验] CE 配对文本里要不要带 title（`session_N date_time`）：
// 带上去能让「哪一天说的」参与语义打分，代价是给纯语义配对掺进一段日期噪声。
// 默认 content（与 0.21.0 逐位相同）；`title` 让 bench 量得出来，量完再决定去留。
export const textModeOf = (opts) => {
  const v = String(opts?.textMode ?? process.env.DSH_RERANK_TEXT ?? 'content').trim().toLowerCase()
  return v === 'title' ? 'title' : 'content'
}
/**
 * 配对文本：`content` 只给正文（默认，与 0.21.0 逐位相同）；`title` 在正文前加一行标题。
 * 标题为空时两种口径都只给正文——线上大量条目没有 title，不能让它们多出一个换行。
 */
export const pairText = (doc, mode = 'content') => {
  const body = typeof doc?.content === 'string' ? doc.content : String(doc?.content ?? '')
  if (mode !== 'title') return body
  const head = typeof doc?.title === 'string' ? doc.title.trim() : ''
  return head.length > 0 ? head + '\n' + body : body
}
const textOf = pairText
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

/**
 * [0.22.4 · A3] 这次该不该跑 CE —— 纯函数，返回 skip 码（空串 = 该跑）。
 *
 * 抽出来的理由只有一个：可测。原来的判定散在 provider() 里，四道门互相嵌套，
 * 而其中最常发生的一道（cjk）只有「运行时已就绪 + 有命中」时才走得到 —— 换句话说，
 * 没装 onnxruntime-node 的机器上根本测不出「中文被跳过」，而这恰恰是最需要被看见的一条。
 *
 * 顺序即优先级：先问能力（关了 → 没运行时），再问有没有活干（零命中），最后问策略（语言门）。
 */
export function skipReasonOf({ enabled = true, runtimeReady = true, hitCount = 1, query = '', allowCjk = false } = {}) {
  if (enabled === false) return 'disabled'
  if (runtimeReady !== true) return 'no-runtime'
  if (!(hitCount > 0)) return 'no-hits'
  if (allowCjk !== true && mostlyCjk(query)) return 'cjk'
  return ''
}

export function createRerank(opts = {}) {  const state = {
    enabled: opts.enabled !== false,
    weight: Number.isFinite(opts.weight) ? opts.weight : 0.8,
    modelDir:
      opts.modelDir && opts.modelDir.length > 0
        ? opts.modelDir
        : resolveModelDir(process.env, opts.memoryHome),
    autoDownload: opts.autoDownload !== false,
    runtime: null, // {ok:true,...} | {ok:false,reason}
    lastError: '',
    downloading: null,
    scored: 0,
    // [0.22.4 · A3] 调用账：attempted=引擎问过几次，applied=真出了分几次，cjkSkipped=语言门拦了几次。
    // 为什么要这三个数：status() 以前只报「运行时 ready」——那是**能力**，不是**这次跑没跑**。
    // 中文问句在 runtime ready 的情况下照样一次都不进 CE（:147 的语言门），旧回执却报「重排正常」，
    // 审计时我就是被这句误导的：模型加载了、日志也打了「运行时就绪」，读数却与关掉时一字不差。
    attempted: 0,
    applied: 0,
    cjkSkipped: 0,
    /** 最近一次调用 {query, skip}：skip 为空串表示真跑进了 CE。回执拿 query 原串比对，避免并发串话。 */
    lastCall: null,
    allowCjk: opts.allowCjk === true || process.env.DSH_RERANK_CJK === '1',
  }
  const say = (m) => opts.log?.(m)
  const warn = (m) => opts.warn?.(m)
  const cache = new Map()
  /** 配对文本口径：content（默认）/ title（带 `session_N date_time`，实验用）。 */
  const TEXT_MODE = textModeOf(opts)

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
    // [0.22.4 · A3] 每次调用都记账：下面每个 return null 都写清自己是哪一种「没跑」。
    // 判定本身抽成 skipReasonOf() 纯函数——顺序与它一一对应，探针可以不开模型就测全四个分支。
    state.attempted += 1
    const prompt = String(query ?? '')
    if (!state.enabled) {
      state.lastCall = { query: prompt, skip: 'disabled' }
      return null
    }
    const rt = await ensureRuntime()
    const list = Array.isArray(hits) ? hits : []
    const skip = skipReasonOf({
      runtimeReady: rt !== null,
      hitCount: list.length,
      query: prompt,
      allowCjk: state.allowCjk,
    })
    if (skip !== '') {
      if (skip === 'cjk') state.cjkSkipped += 1
      state.lastCall = { query: prompt, skip }
      return null
    }
    const byId = new Map()
    for (const d of Array.isArray(docs) ? docs : []) {
      if (d && d.id !== undefined) byId.set(d.id, d)
    }
    const scores = new Map()
    const pending = []
    for (const hit of list) {
      if (!hit || hit.id === undefined) continue
      const text = textOf(byId.get(hit.id) ?? hit, TEXT_MODE)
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
    if (scores.size === 0) {
      state.lastCall = { query: prompt, skip: 'no-scores' }
      return null
    }
    state.applied += 1
    state.lastCall = { query: prompt, skip: '' }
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
      // [0.22.4 · A3] 能力（runtime/modelReady）与实绩（applied/cjkSkipped）分开报：
      // 只报能力时，「模型就绪但一次没跑」看起来和「正常重排」一模一样。
      attempted: state.attempted,
      applied: state.applied,
      cjkSkipped: state.cjkSkipped,
      lastSkip: state.lastCall === null ? '' : state.lastCall.skip,
      /** 最近一次被问到的问句原串：回执拿它和本次 query 比对，确认这条 skip 说的是不是这一枪。 */
      lastQuery: state.lastCall === null ? '' : state.lastCall.query,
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
