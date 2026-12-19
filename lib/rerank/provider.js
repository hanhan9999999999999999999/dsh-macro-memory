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
import { openRuntime, loadRuntimeBinding, modelReady, tokenizerKindOf, modelFilesOf } from './runtime.js'
import { downloadModel, CJK_REPO, CJK_FILES } from './download.js'
// 平台事实只有 `lib/macro/platform.js` 能问（`probe-platform` P8 / `probe-mac` M1 两条判据守着：
// 「分散读＝以后一定会漏改一处」）。这里连默认参数都不自己读平台。
import { currentPlatform, isWindows } from '../macro/platform.js'

const CACHE_MAX = 20000
/** 视作「打开」的开关值（只有这些字面量算真；`0`/空/`off` 一律不算）。 */
const AUTODL_ON = new Set(['1', 'on', 'true', 'yes'])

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

/** 中文/多语种 CE 的默认位置（`bge-reranker-base`）：显式配置 > 库目录旁 > 用户级共享缓存。
 *  与英文模型**分开**找：英文模型 34MB、默认自动下；这份 279MB、只在用户显式放好时才用，
 *  所以这里只回答「放哪儿找」，不回答「下不下」。 */
export function defaultCjkModelDir(env = process.env, memoryHome) {
  if (env.DSH_RERANK_CJK_MODEL_DIR) return env.DSH_RERANK_CJK_MODEL_DIR
  if (typeof memoryHome === 'string' && memoryHome.length > 0) {
    return path.join(memoryHome, 'models', 'bge-reranker-base')
  }
  return path.join(sharedModelRoot(env), 'bge-reranker-base')
}

/** 中文模型的候选顺序：显式配置只有一条；否则库目录旁（老位置）→ 共享缓存。 */
export function cjkModelCandidates(env = process.env, memoryHome, platform = currentPlatform(), homedir = os.homedir()) {
  if (env.DSH_RERANK_CJK_MODEL_DIR) return [env.DSH_RERANK_CJK_MODEL_DIR]
  const repo = 'bge-reranker-base'
  const out = []
  if (typeof memoryHome === 'string' && memoryHome.length > 0) out.push(path.join(memoryHome, 'models', repo))
  out.push(path.join(sharedModelRoot(env, platform, homedir), repo))
  return out
}

/** 选一个「已经装好」的中文模型目录；都没装好就返回首个查找点（只用于报路径，不触发下载）。 */
export function resolveCjkModelDir(env = process.env, memoryHome, isReady = modelReady, platform = currentPlatform(), homedir = os.homedir()) {
  const list = cjkModelCandidates(env, memoryHome, platform, homedir)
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

/**
 * [0.24.9] 这次该用哪个重排器 —— 纯函数，返回 'en' | 'zh' | 'none'。
 *
 * 为什么要分语言：英文训练的 ms-marco 给中文配对打分不可靠（0.21.0 起中文一律被语言门挡住，
 * 一次都没进过 CE）；而多语种的 bge-reranker-base 在 zh-sem 上把 hit@1 从 0.5625 拉到 0.8750。
 * 三种去向写死在这里，provider 与探针共用同一份判断：
 *   - 非中文 → 英文模型（就绪才用），没就绪就是 none（引擎逐位不变）
 *   - 中文 + allowCjk（`DSH_RERANK_CJK=1` 强行用英文模型）→ 英文模型（老行为，保留）
 *   - 中文 → 中文模型（就绪才用），没就绪就是 none（回执照旧报 `cjk`）
 */
export function pickRerankLang({ query = '', allowCjk = false, enReady = false, zhReady = false } = {}) {
  if (!mostlyCjk(query)) return enReady === true ? 'en' : 'none'
  if (allowCjk === true) return enReady === true ? 'en' : 'none'
  return zhReady === true ? 'zh' : 'none'
}

export function createRerank(opts = {}) {
  const state = {
    enabled: opts.enabled !== false,
    weight: Number.isFinite(opts.weight) ? opts.weight : 0.8,
    // [0.25.0] 中文问句单独一条融合权重：null = 跟随 weight（不改变既有行为）。
    // 引擎只认 provider 返回的 `weight`（vendor/meow-memory/lib/index.js 的 crossRerank 调用），
    // 所以「中文用另一个 w」不需要改引擎，也不需要用户多配一个开关。
    cjkWeight: Number.isFinite(opts.cjkWeight) ? opts.cjkWeight : null,
    // [0.25.0] 中文打分池上限：0 = 不截（跟英文一样吃满引擎给的 100 条）。中文模型一对约 11ms，
    // 100 条就是 1.1s；截到 N 条只给词法前 N 名加分，未打分的保持词法分——与 bench 的 `--rerank-pool=N` 同义。
    cjkPool: Number.isFinite(opts.cjkPool) && opts.cjkPool > 0 ? Math.floor(opts.cjkPool) : 0,
    // [0.25.2] 英文（及未单独配置的语言）打分池上限：0 = 不截（引擎给的 100 条全打）。
    // 依据：英文 LoCoMo 1,531 题、w=0.8，产品口径（`--rank-all=on`，池里真有 40 条候选）：
    // 20 → hit@1/10/20 0.5284/0.8491/0.8707、MRR 0.6473；40 → 0.5304/0.8563/0.8896、0.6509；
    // 60 → 0.5310/0.8609/0.8988、0.6527。40 是拐点（一对约 5.5ms，共约 0.22s），默认由插件传 40。
    // 0.25.1 那条「池 20 与 100 逐位相同」作废：当时 bench 两遍法先裁到 k，池里只有 20 条。
    pool: Number.isFinite(opts.pool) && opts.pool > 0 ? Math.floor(opts.pool) : 0,
    // [0.26.4] 池是不是「出厂默认值」：默认值允许按 4k 自动加深（k=20 打 80 条，hit@20 +1.5pp）；
    // 用户自己写了 `rerankPool` / `rerankCjkPool` 就是明确要那个成本，深池不再偷偷加上去。
    poolAuto: opts.poolAuto !== false,
    cjkPoolAuto: opts.cjkPoolAuto !== false,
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
    /** 最近一次调用 {query, skip, lang}：skip 为空串表示真跑进了 CE。回执拿 query 原串比对，避免并发串话。 */
    lastCall: null,
    allowCjk: opts.allowCjk === true || process.env.DSH_RERANK_CJK === '1',
    // [0.24.9] 中文/多语种 CE：与英文模型**各自一份运行时**，中文问句走它。
    // 不自动下载（279MB），用户把目录备好就用、没备好就照旧跳过并报 `cjk`。
    cjkModelDir:
      opts.cjkModelDir && opts.cjkModelDir.length > 0
        ? opts.cjkModelDir
        : resolveCjkModelDir(process.env, opts.memoryHome),
    cjkRuntime: null, // {ok:true,...} | {ok:false,reason}
    cjkTried: false,
    cjkApplied: 0,
    // [0.43.0] 中文模型的一键准备。默认仍是「不替用户下 280MB」——只有显式打开
    // （`DSH_RERANK_CJK_AUTODOWNLOAD=1` 或 `cjkAutoDownload:true`）才在第一次真遇到中文问句时后台拉。
    // 为什么值得多这一条：中文 CE 是这套系统里唯一能把中文读数抬一个档的东西（zh 40 题
    // hit@1 0.4000→0.4500、MRR 0.5852→0.6161，见 docs/EVAL-CLAIMS.md），
    // 但把它留给「自己去 HF 翻目录、认文件名」等于绝大多数人根本用不上。
    cjkAutoDownload:
      opts.cjkAutoDownload === true ||
      (opts.cjkAutoDownload === undefined && AUTODL_ON.has(String(process.env.DSH_RERANK_CJK_AUTODOWNLOAD || '').toLowerCase())),
    cjkDownloading: null, // Promise | null
    cjkDownloadBytes: 0,
    cjkDownloadReason: '',
    /** 中文模型最近一次真的开跑时的模型名（回执要能说清「这次用的是哪个重排器」）。 */
    cjkLastError: '',
  }
  const say = (m) => opts.log?.(m)
  const warn = (m) => opts.warn?.(m)
  /** 中文模型的下载器：生产就是 `downloadModel`；探针可以塞假的，免得 R57 真的去拉 280MB。 */
  const downloadCjk = typeof opts.cjkDownloader === 'function' ? opts.cjkDownloader : downloadModel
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

  /** [0.43.0] 中文模型的后台下载：三条纪律与英文那份一致——不阻塞检索、失败只记原因、
   *  先写 `.part` 再原子改名（后者在 `downloadModel` 里）。下载成功后把 `cjkTried` 复位，
   *  下一次中文问句才会重新去开运行时；否则「装好了但本进程判定已试过」会一直报 `cjk`。 */
  function startCjkDownload() {
    if (state.cjkDownloading !== null || !state.cjkAutoDownload) return state.cjkDownloading
    say(`[rerank] 中文模型缺，后台下载到 ${state.cjkModelDir}（约 280MB，可关：DSH_RERANK_CJK_AUTODOWNLOAD=0）`)
    state.cjkDownloading = Promise.resolve()
      .then(() =>
        downloadCjk({
          dir: state.cjkModelDir,
          repo: CJK_REPO,
          files: CJK_FILES,
          log: say,
        }),
      )
      .then((res) => {
        if (res && res.ok) {
          state.cjkDownloadBytes = Number(res.bytes) || 0
          state.cjkTried = false
          say(`[rerank] 中文模型就绪（${(state.cjkDownloadBytes / 1048576).toFixed(1)}MB）`)
        } else {
          state.cjkDownloadReason = String(res && res.reason ? res.reason : 'unknown')
          state.cjkLastError = state.cjkDownloadReason
          warn(`[rerank] 中文模型下载失败：${state.cjkDownloadReason}（中文照旧只走词法与稠密）`)
        }
        return res
      })
      .catch((err) => {
        state.cjkDownloadReason = String(err && err.message ? err.message : err)
        state.cjkLastError = state.cjkDownloadReason
        warn(`[rerank] 中文模型下载异常：${state.cjkDownloadReason}`)
        return { ok: false, reason: state.cjkDownloadReason }
      })
      .finally(() => {
        state.cjkDownloading = null
      })
    return state.cjkDownloading
  }

  /** 中文/多语种模型：默认**不下**（280MB，不该替用户决定）；模型在就开运行时，不在就只记一句原因。 */
  async function ensureZhRuntime() {
    if (state.cjkRuntime !== null) return state.cjkRuntime.ok ? state.cjkRuntime : null
    if (!modelReady(state.cjkModelDir)) {
      if (!state.cjkTried) {
        state.cjkTried = true
        say(`[rerank] 中文模型未安装（${state.cjkModelDir}），中文问句照旧只走词法与稠密`)
      }
      return null
    }
    const rt = await openRuntime({
      modelDir: state.cjkModelDir,
      requireFrom: opts.requireFrom,
      maxLen: opts.maxLen,
      tokenizerModule: opts.tokenizerModule,
    })
    state.cjkRuntime = rt
    if (!rt.ok) {
      state.cjkLastError = rt.reason
      warn(`[rerank] 中文重排运行时不可用：${rt.reason}（中文照旧只走词法与稠密）`)
      return null
    }
    say('[rerank] 中文重排运行时就绪')
    return rt
  }

  /** 引擎侧的 provider：没有模型/运行时/关开关时一律返回 null（引擎逐位不变）。 */
  async function provider({ query, docs, hits, k, extra }) {
    // [0.22.4 · A3] 每次调用都记账：下面每个 return null 都写清自己是哪一种「没跑」。
    // [0.24.9] 语言路由加在能力判定之前：中文先看中文模型在不在，在就交给它，不在才落到 `cjk` 跳过。
    state.attempted += 1
    const prompt = String(query ?? '')
    if (!state.enabled) {
      state.lastCall = { query: prompt, skip: 'disabled', lang: 'none' }
      return null
    }
    const list = Array.isArray(hits) ? hits : []
    const lang = pickRerankLang({
      query: prompt,
      allowCjk: state.allowCjk,
      enReady: modelReady(state.modelDir),
      zhReady: modelReady(state.cjkModelDir),
    })
    let rt = null
    if (lang === 'en') rt = await ensureRuntime()
    else if (lang === 'zh') rt = await ensureZhRuntime()
    // [0.43.0] 中文模型的一键准备就挂在这里：语言路由给出 `none` 的**唯一**中文原因是
    // 「中文模型没装」（`ensureZhRuntime` 根本到不了），所以下载只可能在这一支被点着。
    // 默认不点（`cjkAutoDownload` 默认 false）；点过一次就置 `cjkTried`，失败不重试。
    if (lang === 'none' && state.cjkAutoDownload && !state.allowCjk && !state.cjkTried && mostlyCjk(prompt)) {
      state.cjkTried = true
      startCjkDownload()
    }
    // 语言路由已判明「没有可用的模型」时，别看运行时状态：中文问句真正的拦路者是「中文模型没装」，
    // 报成 `no-runtime` 会把人引去查 onnxruntime，而它根本没被问过（英文模型也没加载）。
    const skip =
      lang === 'none'
        ? mostlyCjk(prompt) && !state.allowCjk
          ? 'cjk'
          : 'no-runtime'
        : skipReasonOf({
            runtimeReady: rt !== null,
            hitCount: list.length,
            query: prompt,
            allowCjk: state.allowCjk || lang === 'zh',
          })
    if (skip !== '') {
      if (skip === 'cjk') state.cjkSkipped += 1
      state.lastCall = { query: prompt, skip, lang }
      return null
    }
    const byId = new Map()
    for (const d of Array.isArray(docs) ? docs : []) {
      if (d && d.id !== undefined) byId.set(d.id, d)
    }
    const scores = new Map()
    const pending = []
    const pool = capRerankHits(list, lang, state.pool, state.cjkPool, k, lang === 'zh' ? state.cjkPoolAuto : state.poolAuto, extra)
    for (const hit of pool) {
      if (!hit || hit.id === undefined) continue
      const text = textOf(byId.get(hit.id) ?? hit, TEXT_MODE)
      // 缓存键带语言：同一个 pair 在英文模型与中文模型下分不同，混用会把一边的分当另一边用。
      const key = `${lang}\u0001${pairKey(prompt, text)}`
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
      state.lastCall = { query: prompt, skip: 'no-scores', lang }
      return null
    }
    state.applied += 1
    if (lang === 'zh') state.cjkApplied += 1
    state.lastCall = { query: prompt, skip: '', lang }
    return { scores, weight: lang === 'zh' && state.cjkWeight !== null ? state.cjkWeight : state.weight }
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
      /** 最近一次用的哪个重排器：'en' / 'zh' / 'none'（语言路由的现场证据）。 */
      lastLang: state.lastCall === null ? '' : state.lastCall.lang,
      lastError: state.lastError,
      // [0.24.9] 中文 CE 的三件事：装在哪、装没装好、真跑过几次。
      cjkModelDir: state.cjkModelDir,
      cjkModelReady: modelReady(state.cjkModelDir),
      cjkRuntime: state.cjkRuntime === null ? 'idle' : state.cjkRuntime.ok ? 'ready' : 'error',
      cjkApplied: state.cjkApplied,
      cjkLastError: state.cjkLastError,
      /** [0.43.0] 中文模型的一键准备：开关、是否正在下、上次下到多少/为什么失败。 */
      cjkAutoDownload: state.cjkAutoDownload,
      cjkDownloaded: state.cjkDownloading !== null,
      cjkDownloadBytes: state.cjkDownloadBytes,
      cjkDownloadReason: state.cjkDownloadReason,
      /** 中文问句的融合权重；null 表示跟随 weight。 */
      cjkWeight: state.cjkWeight,
      /** 中文打分池上限；0 表示吃满引擎给的 100 条。 */
      cjkPool: state.cjkPool,
      /** [0.25.1] 其余语言（英文）的打分池上限；0 表示吃满 100 条。 */
      pool: state.pool,
    }
  }

  async function dispose() {
    if (state.runtime && state.runtime.ok) await state.runtime.dispose?.()
    state.runtime = null
    if (state.cjkRuntime && state.cjkRuntime.ok) await state.cjkRuntime.dispose?.()
    state.cjkRuntime = null
    cache.clear()
  }

  /** 热更新开关：设置页改 `rerank` / `rerankWeight` 走这条，不用重挂引擎。 */
  function configure(next = {}) {
    if (typeof next.enabled === 'boolean') state.enabled = next.enabled
    if (Number.isFinite(next.weight)) state.weight = next.weight
    if (next.cjkWeight === null) state.cjkWeight = null
    else if (Number.isFinite(next.cjkWeight)) state.cjkWeight = next.cjkWeight
    if (next.cjkPool === null) state.cjkPool = 0
    else if (Number.isFinite(next.cjkPool)) state.cjkPool = next.cjkPool > 0 ? Math.floor(next.cjkPool) : 0
    if (next.pool === null) state.pool = 0
    else if (Number.isFinite(next.pool)) state.pool = next.pool > 0 ? Math.floor(next.pool) : 0
  }

  return {
    provider,
    status,
    configure,
    dispose,
    // [0.26.5] 让调用方能在「引擎的稠密通道」之前先把 ONNX 原生库点亮：
    // 同一进程里稠密（@huggingface/transformers）和重排（onnxruntime-node）各带一份 ORT，
    // 谁先进场谁定 API 版本——嵌套的旧库先加载会让重排侧直接崩（API 31 vs 1.30）。
    // [0.76.1] 点亮绑定不能受 `modelReady` 拦着：模型还在下载时也要先加载本插件的 ORT，
    // 否则稠密旧库会先占住 API 版本；模型没就绪仍由 ensureRuntime 走下载/返回 null。
    preload: () => {
      loadRuntimeBinding({ requireFrom: opts.requireFrom })
      return ensureRuntime()
    },
    get modelDir() {
      return state.modelDir
    },
  }
}

/**
 * 打分池上限：中文看 `cjkPool`（0 = 吃满 100），其余语言看 `pool`（0 = 吃满 100）。
 * 引擎 `RERANK_POOL = 100` 是硬常量，这里截断是唯一不改引擎又能控制延迟的地方；
 * 未打分的 hit 保持词法分，与 `bench-locomo --rerank-pool=N` 的口径一致。
 * [0.25.2] 英文上限 40：产品口径下池 20/40/60 的 hit@20 是 0.8707/0.8896/0.8988，40 是拐点。
 * [0.26.3] 池至少要盖住「这次真要返回的条数」：`k=50` 时若只打 40 条，后 10 条带着没打分的
 * 词法分上榜，同一个问句 `k=40` 与 `k=50` 的榜内次序会不一样——用户看到的是「拿了一半的分」。
 * 只抬不降：`minCover` 只把池往上撑（引擎硬顶 100 不动），配置写小了仍然只是「少算，不少算返回的」。
 * [0.26.4] 深池有实效，但要按返回条数给：LoCoMo 英文 600 题（`--rank-all=on --rpool=100`，
 * k=20，1,531 题的子集）池 40/60/80/100 的 hit@20 是 0.8900/0.9000/0.9050/0.9050，
 * hit@10 是 0.8467/0.8483/0.8467/0.8467——深度只在 k>10 时值钱。所以池取
 * `max(配置, 4k)`：k=10 还是 40（默认路径逐位不变），k=20 抬到 80，k≥25 吃满 100。
 */
/** 打分池相对返回条数的放大倍数：CE 只在 4k 条里挑，而不是只给「正好要返回的那几条」打分。 */
export const RERANK_DEPTH_FACTOR = 4
export function capRerankHits(hits, lang, pool, cjkPool, minCover = 0, autoDepth = true, extra = 0) {
  const list = Array.isArray(hits) ? hits : []
  const cap = lang === 'zh' ? cjkPool : pool
  if (!Number.isFinite(cap) || cap <= 0) return list
  const cover = Number.isFinite(minCover) && minCover > 0 ? Math.floor(minCover) : 0
  // 覆盖：用户要多少条就必须打多少条分（不许有没打分的尾巴）。深度：只在池是出厂默认值时按 4k 加深。
  const need = cover > 0 ? Math.min(cover * (autoDepth ? RERANK_DEPTH_FACTOR : 1), 100) : 0
  // [2026-12-05 · 0.41.0] 并集补充条目（引擎 `MEOW_RERANK_UNION`，默认 20）排在列表尾部，
  // 若只按 cap 截断就一条都打不到分——并集在生产里等于没接。它们不算「用户配置的池」，
  // 所以在 cap/need 之上单独加，用户把 `rerankPool` 写死 40 也照样能把 20 条并集打上分。
  const more = Number.isFinite(extra) && extra > 0 ? Math.floor(extra) : 0
  return list.slice(0, Math.max(Math.floor(cap), need) + more)
}
/** 供 doctor / 探针用：模型目录里有没有可用的文件，是哪种分词器。 */export function inspectModelDir(dir) {
  const kind = tokenizerKindOf(dir)
  return {
    dir,
    exists: fs.existsSync(dir),
    ready: modelReady(dir),
    kind,
    files: Object.keys(modelFilesOf(dir)),
  }
}
