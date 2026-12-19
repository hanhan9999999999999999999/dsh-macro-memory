/**
 * [macro-fusion 0.2.11] 导出 Markdown 的抬头跟着显示名改成「宏记忆 · 星图导出」。
 *
 * 星图的状态机：发现来源 → 只读抽取 → 建图 → 缓存 → 广播变更。
 *
 * 这里对「别的插件的文件」只做三件事：stat、readFile、SQLite 只读打开。
 * 没有写操作，没有迁移，没有 mark。
 */
import { EventEmitter } from 'node:events'
import { existsSync, readdirSync, statSync, readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { readInventory, nebulaHome, dshHome } from './sources.js'
// [macro-fusion 0.28.1] 崩溃面包屑：宿主被 int3/AV 直接带走时，这里留下「死前在重建哪一轮、建了多久、进程多大」。
import { crumb, crumbSpan } from './crumb.js'
import { cacheDir, cacheEnabled, implFingerprint, loadGraphCache, loadNewestGraphCache, saveGraphCache, sourceSetKey } from './graphcache.js'
import { discoverSources, scanAllAsync, probeAll, adapterCatalog } from './adapters/index.js'
import { appendIngest, describeSkips } from './adapters/ingest.js'
import { buildGraphAsync, findNode, auditHygiene, auditHygieneAsync, contentKeyOf, heatOf, defaultIsGlobalProject, splitProjects } from './graph.js'
import { readSessionLedgers as meowSessionLedgers } from './adapters/meow.js'
import { recall, recallAsync, resolveIds, ensureTokenCacheAsync } from './recall.js'
import { bridge as bridgeFn } from './bridge.js'
import { readLedger, markSeen, readCooldown, markCooldown, ledgerStats } from './ledger.js'
import {
  addLink,
  listLinks,
  logEvent,
  removeLink,
  cacheGet,
  cacheSet,
  getMeta,
  setMeta,
  addMute,
  listMutes,
  removeMute,
  storeRecovery,
} from './store.js'
import { clip, hueOf, tokenize } from './text.js'
import { publishedTree } from './blueprint.js'
import { pageOrder, selectPage } from './page.js'
import { DEMO_MEMORIES, DEMO_LEDGERS, DEMO_MANUAL, DEMO_INVENTORY, DEMO_SOURCES, DEMO_SIGNATURE } from './demo.js'

/** HSL → #rrggbb（固定的 72%/62% 亮度，保证深空里够亮又不刺眼）。 */
function hslHex(hue, sat = 72, light = 62) {
  const h = ((hue % 360) + 360) % 360
  const s = sat / 100
  const l = light / 100
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const to = (v) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return '#' + to(r) + to(g) + to(b)
}

/** 扫描默认根：常见的工作区父目录（用来抓注册表漏掉的项目）。 */
function defaultRoots() {
  const roots = []
  const seen = new Set()
  const candidates = [join(homedir(), 'Documents'), join(homedir(), 'document'), process.cwd()]
  for (const c of candidates) {
    try {
      if (!c || seen.has(c)) continue
      seen.add(c)
      if (existsSync(c)) roots.push(c)
    } catch {
      /* ignore */
    }
  }
  return roots
}

/** 找不到节点时抛的错误：带 404，接口层才不会把它当服务器故障。 */
function missingNodes(a, b) {
  const err = new Error('找不到这两条记忆：' + a + ' / ' + b)
  err.status = 404
  return err
}

/**
 * 一条记忆和自己配对（连自己、屏蔽自己）。
 * 以前这种请求会被照「成功」处理：库里多一行策展记录，图上什么都不会发生——
 * 调用方看到 ok:true，界面上却找不到那条线（1.11.64）。
 */
function selfPair(id) {
  const err = new Error('不能把一条记忆和它自己配成一对：' + id)
  err.status = 400
  return err
}

/** 建图的阶段顺序（与 buildGraphSteps 的 yield 一一对应，含前置的 scan）。 */
export const BUILD_STAGES = ['scan', 'nodes', 'df', 'sig', 'postings', 'cand', 'score', 'prune', 'sources', 'cluster', 'output']

/**
 * 多大的库算「该有人提醒你一声」。
 * 20 万条实测（1.11.34）：建图 24.5 秒、堆 1.2GB、整图 JSON 106MB。
 * 这不是硬上限——超过了照样能跑，只是该让人知道自己在等什么、机器在吃什么。
 */
export const LARGE_LIBRARY_NODES = 150000

/** 阶段的中文名：进度条上要说人话，不把内部键名丢给用户看。 */
const STAGE_LABELS = {
  scan: '读来源',
  nodes: '整理节点',
  df: '统计词频',
  sig: '挑签名',
  postings: '建倒排',
  cand: '找候选对',
  score: '给关联打分',
  prune: '剪掉弱连接',
  sources: '接上来源',
  cluster: '聚类',
  output: '收尾',
}

/**
 * [macro-fusion 0.2.71] 枢纽条数的上限：schema 写「上限 40」，实现却把列表钉死在 12 条。
 *
 * `nebula_stats` 的 `hubs` 参数一路传到概览这里，却被一个写死的数字截住 —— 给它 20、40，
 * 出来的永远是最多 12 条，回执一个字不提。要「统一面板口径」，先得让参数与实现说同一句话：
 * 上限只留一个出处（`HUB_CAP`），`overview()` 按调用方要的条数取。
 */
/**
 * [macro-fusion 0.2.75] 枢纽榜的上限：一个数字，三个地方在说它。
 *
 * 0.2.71 只把「取多少条」收到 `hubSlots` 一处，可「上限是 40」还写在另外两处：
 * `nebula_stats` 的 `numParam('hubs', …, { max: 40 })`（夹参数用）和正文里那句
 * 「（本次 12 条，上限 40）」（说给读者听）。三处字面量，改一处忘两处就会互相撒谎——
 * 参数放开到 80、正文仍写「上限 40」，读者会以为自己没要够。上限本身收到这里。
 */
export const HUB_CAP = 40

export function hubSlots(value, def = 12) {
  const n = Math.trunc(Number(value))
  if (!Number.isFinite(n) || n <= 0) return def
  return Math.min(HUB_CAP, n)
}

/**
 * [macro-fusion 0.28.2] 连续几轮「建完没变化」之后才开始退避。
 * 1 太激进（头一轮空转就被限速），2 是实测的甜点：活跃期 95% 的重建都是空转。
 */
const WATCH_IDLE_BACKOFF = 2

/**
 * [local-patch 2026-12-13 P13] nebula.log 的单份上限：超过就把旧的挪成 .1。
 * 追加写本身没有上限，活跃会话的定时重建会一直加行，日志只增不减。
 */
const LOG_MAX_BYTES = 1024 * 1024

/**
 * [macro-fusion 0.28.1] 轮询节流决策（纯逻辑，探针直接钉它）。
 *
 * 旧写法：签名一变就 `refresh({force:true})`。活跃会话下签名几乎每拍都变，于是变成
 * 「每 12 秒全量重建一次」（12-02 实测：4599 条记忆 / 28340 条关联 / 850–1718ms，单日上千次）。
 *
 * 新语义（三档）：
 *   idle  —— 没变化也没欠账：什么都不做；
 *   defer —— 有变化但还不到建的时候：继续攒（`pendingSince` 记第一次变化的时间）；
 *   build —— 该建了，两种来由：①签名安静一拍（手停了，把攒的改动追上）；②攒到 maxGap（一直不停笔也不饿死）。
 *
 * 状态就两个：`pendingSince`（第一次未建变化的时间）与 `quietTicks`（连续未变的拍数）。
 * 只在 changed 时重置 quietTicks；idle 的拍子不再像旧逻辑那样把 pending 清掉。
 *
 * @param {{now:number, changed:boolean, state:{pendingSince:number, quietTicks:number}, base:number, maxGap:number, idle?:number}} args
 * @returns {'idle'|'defer'|'build'}
 *
 * `idle` = 已经连续「建完节点/边数一条没变」的次数（0.28.2）。签名会因会话账本、WAL 抬
 * 头这类「写了很多、图没变」的动作反复抖动 —— 12-03 实测活跃期 80 轮重建里 76 轮前后
 * 节点与边数完全一致（95%），单轮 1.1 秒、峰值 RSS 1.2GB。所以连续空转两轮之后就不再
 * 见签名就建，而是攒到 maxGap 上限（默认 30 秒）；一旦某轮真长出新东西，计数归零，下一
 * 拍立刻恢复快速节奏。默认 idle=0 时行为与旧版逐字一致。
 */
export function watchDecision({ now, changed, state, base, maxGap, idle = 0 }) {
  if (!changed) {
    state.quietTicks += 1
    // 手停了：上几拍攒下的改动现在建出来（否则「写完就不动」的用户永远看不到新图）。
    if (state.pendingSince && state.quietTicks >= 1) return 'build'
    return 'idle'
  }
  state.quietTicks = 0
  if (!state.pendingSince) state.pendingSince = now
  // 连续空转 + 变化还没攒到上限 → 先别烧这 1.1 秒，等下一拍或到点。
  if (idle >= WATCH_IDLE_BACKOFF && now - state.pendingSince < maxGap) return 'defer'
  if (now - state.pendingSince >= maxGap) return 'build'
  // 还有变化、但没攒够 maxGap：继续攒（base 是「安静一拍」的拍长，由调用方的 tick 节奏决定）。
  return 'defer'
}

/**
 * [macro-fusion 0.32.0] 签名变了之后先判「这次抖动会不会改图」（纯逻辑，探针直接钉它）。
 *
 * 分立理由（12-04 面包屑）：2662 条 `nebula.refresh`、joined 0、每次 1–6 秒、RSS 长到 1.7GB，
 * 而每次建出来的图节点/边数一模一样（4640 / 28621）。会话账本目录每轮对话都被重写，
 * mtime 一直在动，可 `ids` 常常一条没加 —— 签名抖一下就整图重算，纯属白烧。
 *
 * @param {{changed:boolean, coreChanged:boolean, dataChanged?:boolean, ledgerSig:string, seenLedgerSig:string}} args
 * @returns {'skip'|'build'} skip = 这次的签名变化不影响任何节点或共激活边，只需记账
 */
export function signatureVerdict({ changed, coreChanged, dataChanged, ledgerSig, seenLedgerSig }) {
  // 没变化、结构变了、库里的数据变了、或者还没记账（见不到上一轮的指纹）—— 一律重建：
  // 宁可多算一次，不可漏更新。dataChanged 必须在这里拦一道：0.32.2 把库挪出 core 之后，
  // 「库长了、账本一条 id 没变」会被判成 skip，新记忆就永远画不进图（E14 抓到的就是这一步）。
  if (!changed || coreChanged || dataChanged) return 'build'
  if (!ledgerSig || !seenLedgerSig) return 'build'
  return ledgerSig === seenLedgerSig ? 'skip' : 'build'
}

/**
 * [macro-fusion 0.32.1] 只有会话账本在长（内存没动）时，把重建攒一拍再用（纯逻辑，探针直接钉它）。
 *
 * 为什么还要攒：0.32.0 把「mtime 抖、ids 没变」挡住了，但**一段对话每加一条记忆，账本 ids 就真变**
 * ——那是真变化，得重建。问题是它一次对话里会变几十次，每次都整图重算：12-04 实测修复后 41 分钟里
 * 仍有 26 次 `why=changed`（平均 1.1 秒），RSS 从 81MB 长到 1.7GB 的主要来源就是这个节奏。
 * 共激活边晚 60 秒出现对召回几乎没有影响（新记忆的正文检索走的是库，不是这张图），所以压一拍。
 *
 * `gap = 0` 时逐字退回 0.32.0 的行为（变了就建），留作对照与回滚。
 *
 * @param {{changed:boolean, coreChanged:boolean, now:number, pendingSince:number, gap:number}} args
 * @returns {'none'|'defer'|'build'}
 *   none  = 签名没变，交给后面的常规分支；defer = 记下这次变化，下一拍再看；build = 现在建。
 */
export function ledgerCoalesceVerdict({ changed, coreChanged, now, pendingSince, gap }) {
  if (!changed) return 'none'
  if (coreChanged) return 'build' // 来源集合/人工边/清单变了，图的结构真的会变，不许等
  const ms = Number(gap)
  if (!Number.isFinite(ms) || ms <= 0) return 'build' // 旋钮关掉 = 0.32.0
  if (!pendingSince) return 'defer'
  return now - pendingSince >= ms ? 'build' : 'defer'
}

/**
 * [macro-fusion 0.32.3] 这一轮 core 到底是哪一段变了（纯逻辑，探针直接钉它）。
 *
 * 为什么需要它：core 指的是「真会改图结构的输入」，里面塞了三样来源完全不同的东西——
 * 来源集合（工作区/库的增删）、人工边（用户在星图里连的那几条）、清单（插件/技能/MCP）。
 * 0.32.2 把它们拼成一个字符串，于是面包屑里只能写 `why=core`：到底是新开了工作区、
 * 用户连了一条边，还是清单抖了一下，全靠人去翻代码猜。12-04 的 81 条 why=core 就是这么
 * 耗掉半天的——分开记，答案就在日志里。
 *
 * @param {{stores?:string, links?:string, inv?:string}} now 这一拍算出来的三段
 * @param {{stores?:string, links?:string, inv?:string}} seen 上一轮 refresh 处理过的三段
 * @returns {'none'|'stores'|'links'|'inv'|string} 单段变化给段名，多段用 + 连起来
 */
export function coreSegmentDiff(now, seen) {
  const changed = []
  for (const key of ['stores', 'links', 'inv']) {
    if (String(now?.[key] ?? '') !== String(seen?.[key] ?? '')) changed.push(key)
  }
  if (changed.length === 0) return 'none'
  return changed.join('+')
}

export class Nebula extends EventEmitter {
  constructor(options = {}) {
    super()
    const customGlobal = options.isGlobalProject
    this.isGlobalProject = (value) => {
      if (typeof customGlobal !== 'function') return defaultIsGlobalProject(value)
      try {
        return Boolean(customGlobal(value))
      } catch {
        return defaultIsGlobalProject(value)
      }
    }
    // 两个调用方各用一套名字：宿主用 logger，独立引擎 CLI 用 log；roots 同理。
    // 以前只认 logger/extraRoots，`node lib/standalone.mjs --root D:/x` 的根目录被静默忽略。
    this.logger = options.logger || (typeof options.log === 'function' ? { info: options.log } : null)
    const asList = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? v.split(',').map((s) => s.trim()).filter(Boolean) : [])
    const extra = Array.isArray(options.extraRoots) || typeof options.extraRoots === 'string' ? asList(options.extraRoots) : asList(options.roots)
    this.roots = extra.length > 0 ? extra : defaultRoots()
    /**
     * 演示模式：不读任何真实库，用 lib/host/demo.js 的内置数据建同一张图。
     * 走的是完全相同的 buildGraph / detail / recall / path 代码路径，
     * 这样「示例里能用的功能」和「真实库里的功能」不会分叉。
     */
    this.demo = Boolean(options.demo)
    this.stores = []
    this.nodes = []
    this.ledgers = []
    this.inventory = { plugins: [], skills: [], mcp: [] }
    // [local-patch 2026-12-14 P250] 初始占位图也带齐统计字段，和空图 buildGraph 的形状一致。
    this.graph = {
      nodes: [],
      edges: [],
      clusters: [],
      stats: { nodes: 0, edges: 0, workspaces: 0, sessions: 0, byType: {}, byWorkspace: {}, byLevel: {}, orphans: 0, avgDegree: 0, entities: 0 },
      builtAt: 0,
    }
    this.signature = ''
    // [macro-fusion 0.32.0] 签名分两半：core 是「库/WAL/人工边/清单」这些真会改图的输入，
    // 会话账本目录另算（它每拍都在抖，见 tick 里的说明）。coreSeen 记上一轮处理过的 core。
    this.coreSignature = ''
    this.coreSeen = ''
    this.dataSignature = ''
    this.dataSeen = ''
    // [macro-fusion 0.32.3] core 签名按段留一份：出了问题要能一眼看出是来源集合、人工边
    // 还是清单（插件/技能/MCP）变了。0.32.2 只知道「core 变了」，12-04 面包屑里 81 条
    // why=core 只能靠人反推；而 idle 退避把「每拍都变」拖成 48 秒一次，更像周期抖动。
    this.coreSegments = { stores: '', links: '', inv: '' }
    this.coreSeenSegments = { stores: '', links: '', inv: '' }
    this.lastFreshCheck = 0
    /** 上一轮建图时用到的会话账本内容指纹；空串表示「还不知道」，下一拍照旧重建。 */
    this.ledgerSig = ''
    this.building = false
    /**
     * 建图走到哪了：{ stage, label, step, total, nodes, ms, at }，没在建就是 null。
     * 界面靠它把「转圈」换成「读来源 / 整理节点 / 第 3 步 · 共 11 步」。
     */
    this.buildProgress = null
    /** 后台重建的那次请求（refreshInBackground）：并发时复用同一个 promise，不另起一轮 */
    this._bgPromise = null
    /** 正在等这一轮建图的调用方：冷启动时并发请求不该拿到一张空图。 */
    this._waiters = []
    /**
     * 建完图之后隔多久在后台预热检索缓存（毫秒）。
     * 单测会调小到几十毫秒；生产里留一拍，别让「刚刷新完」的那几个请求跟预抢 CPU。
     */
    // 建好的图存哪儿：跟 sidecar 库同一个 home，主人要清就一起清。
    this.cacheDir = cacheDir(nebulaHome())
    this.lastCache = null
    /** 现在这张图是从过期缓存恢复的（签名对不上），后台正在按新签名重建 */
    this.staleGraph = false
    this._bgRefreshPending = false
    this._bgForce = false
    // 体检也是「算一次就能复用」的东西，而且五万条上要 2.3 秒——
    // 与其等用户点开看板时才在请求里算，不如后台先算好。NEBULA_HYGIENE_WARM=0 可关。
    // 门槛可以用选项或环境变量调：探针要能在一个小库上演出「库里很大」这场戏，
    // 真实用户也可能有自己的判断（比如机器内存小，十万条就该提醒）。
    this.largeLibraryNodes = Number.isFinite(options.largeLibraryNodes)
      ? options.largeLibraryNodes
      : Number.isFinite(Number(process.env.NEBULA_LARGE_LIBRARY))
        ? Number(process.env.NEBULA_LARGE_LIBRARY)
        : LARGE_LIBRARY_NODES
    this.scale = null
    this.hygieneWarm = options.hygieneWarm !== false && process.env.NEBULA_HYGIENE_WARM !== '0'
    this.lastHygieneWarm = null
    /** 连续「建完节点/边数没变」的轮数，轮询据此退避（0.28.2）。 */
    this.idleBuilds = 0
    this.prewarmDelayMs = Number.isFinite(options.prewarmDelayMs)
      ? options.prewarmDelayMs
      : Number.isFinite(Number(process.env.NEBULA_PREWARM_DELAY))
        ? Number(process.env.NEBULA_PREWARM_DELAY)
        : 1200
    this._prewarmTimer = null
    this.lastPrewarm = null
    this.lastError = ''
    this.storeErrors = []
    this.storeWarnings = []
    this.configError = ''
    this.lastBuildMs = 0
    this.cacheAgeMs = 0
    this.timer = null
  }

  /** 写一条日志到 $DSH_HOME/memory-nebula/nebula.log（不污染宿主日志）。 */
  log(line) {
    const text = `[${new Date().toISOString()}] ${line}\n`
    try {
      const dir = nebulaHome()
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      const file = join(dir, 'nebula.log')
      // [local-patch 2026-12-13 P13] 追加写没有上限：refresh 定时器每次重建都记一行，
      // 日志只增不减。超过 1 MiB 就把旧的挪成 .1，只留一代（与 crumb 同一口径）。
      try {
        if (statSync(file).size > LOG_MAX_BYTES) renameSync(file, `${file}.1`)
      } catch {
        /* 文件还没建或挪不动：照常追加 */
      }
      writeFileSync(file, text, { flag: 'a' })
    } catch {
      /* ignore */
    }
    try {
      this.logger?.info?.(`[memory-nebula] ${line}`)
    } catch {
      /* ignore */
    }
  }

  /**
   * 变化指纹：来源库的 size+mtime、会话账本目录的条目数、人工边数量。
   * 只要这些没变，就不重建图（重建一次约几百毫秒）。
   */
  computeSignature() {
    if (this.demo) {
      this.stores = DEMO_SOURCES
      return DEMO_SIGNATURE
    }
    const found = discoverSources({ extraRoots: this.roots })
    const { stores } = found
    // sources.json 读不出来时，配置里声明的来源会整批消失。这里把它留下来，
    // 由 #warnings() 报给界面——「你的配置坏了」不能只发生在日志里。
    this.configError = found.config && found.config.error ? String(found.config.error) : ''
    this.stores = stores
    const parts = []
    // [macro-fusion 0.32.2] 签名分三层：
    //   · parts     —— 完整签名（库 size/mtime、WAL、会话目录 mtime、人工边、清单），用来判「有没有变」；
    //   · coreParts —— 只留来源集合与人工边/清单（结构），变了才说明图的结构真变了，必须立刻建；
    //   · 会话目录与库的 size/mtime 都只进 parts，不进 coreParts：它们每轮对话都会动，
    //     可图里往往只是多一条节点，攒一拍再画就够（见 tick 的 data-coalesce）。
    // 0.32.1 只把会话目录拆了出去，库那一项 `{id}:{size}:{mtime}` 还在 core 里 —— 结果本会话
    // 每写一条记忆 core 就变一次，tick 判成 why=core 立刻重算，攒拍永远轮不到（12-04 面包屑
    // pid=13948 每 12 秒一条 build why=core、nodes 每次 +1、buildMs 969–1124）。
    const coreParts = []
    // dataParts：库与 WAL 的 size/mtime。它回答的是「库里的数据动过吗」——动过就说明有新记忆/
    // 新状态，图必须更新（但按 data-coalesce 短窗口攒一拍）。会话目录不进这里：它每轮对话都抖，
    // 挡它的是 ledgerSig（ids 真变才算）。缺了它，signatureVerdict 会把「库长了、账本没变」判成
    // skip，新记忆永远画不进图（探针 E14 抓到的就是这一步）。
    const dataParts = []
    for (const store of stores) {
      coreParts.push(`${store.id}:${store.adapter || ''}`)
      const storeSig = `${store.id}:${store.size}:${Math.round(store.mtimeMs || 0)}`
      parts.push(storeSig)
      dataParts.push(storeSig)
      // 库是 WAL 模式时（meow-memory 就是），新写入先进 <db>-wal，主库文件的
      // size/mtime 一动不动。只看主库会得出「没有变化」，于是新记忆永远进不了图，
      // 要等对方进程关库触发 checkpoint 才看得到。所以 WAL 也要算进签名。
      if (store.dbPath) {
        try {
          const wal = statSync(store.dbPath + '-wal')
          // 空的 -wal 不算变化：我们自己每读一次库都会顺手建出一个 0 字节的
          // -wal（WAL 模式是持久设置在库里），把它算进去就变成「读完必变」，
          // 每一次刷新都会以为库变了，永远重建不完。
          if (wal.size > 0) {
            const walSig = `w${Math.round(wal.size)}:${Math.round(wal.mtimeMs)}`
            parts.push(walSig)
            dataParts.push(walSig)
          }
        } catch {
          /* 没有 -wal：数据已经在主库那份里了，上面那行就够 */
        }
      }
      if (!store.sessionsDir) continue
      try {
        const names = readdirSync(store.sessionsDir)
        let latest = 0
        for (const name of names) {
          if (!name.endsWith('.json')) continue
          try {
            latest = Math.max(latest, Math.round(statSync(join(store.sessionsDir, name)).mtimeMs))
          } catch {
            /* ignore */
          }
        }
        parts.push(`s${names.length}:${latest}`)
      } catch {
        parts.push('s0:0')
      }
    }
    let linkSig = ''
    try {
      const links = listLinks()
      // 用「条数 + 排序后的 id 对」而不是 updatedAt：重新策展同一对只会刷新时间戳，
      // 图本身一点没变，可签名一变就会让下一次 /graph?refresh=1 白重建一次（1.11.26 修）。
      let h = 0
      for (const l of links) {
        const pair = l.a < l.b ? l.a + '>' + l.b : l.b + '>' + l.a
        for (let i = 0; i < pair.length; i++) h = (h * 31 + pair.charCodeAt(i)) | 0
      }
      linkSig = `l${links.length}:${h}`
    } catch {
      linkSig = 'l0:0'
    }
    const invSig = `${this.inventory?.skills?.length || 0}:${this.inventory?.plugins?.length || 0}:${this.inventory?.mcp?.length || 0}`
    const tail = '|' + linkSig + '|' + invSig
    const coreStores = coreParts.join('|')
    this.coreSignature = coreStores + tail
    this.coreSegments = { stores: coreStores, links: linkSig, inv: invSig }
    this.dataSignature = dataParts.join('|')
    return parts.join('|') + tail
  }

  /**
   * [macro-fusion 0.32.0] 会话账本的内容指纹。
   *
   * 会话目录的 mtime 每轮对话都在变，可 `ids` 常常一条没加：签名一变就整图重建，
   * 于是 4640 条记忆的图每隔 12–30 秒被重算一次，每次 1–6 秒、掉几百 MB 垃圾对象
   * （12-04 面包屑里 2662 条 nebula.refresh、joined 0、RSS 长到 1.7GB）。
   * 这里按「建图真正吃进去的东西」算指纹：sessionId + kind + ids。指纹没变就说明
   * 这次的签名抖动不会改变任何一个节点或一条共激活边，直接记账、不重建。
   *
   * 只对 meow 工作区（会话账本来源）成立：别的 adapter 若也带 sessionsDir，
   * 我们没法用同一套规则复现它的账本，返回空串表示「证不出来」，照旧重建。
   */
  #ledgerRows(ledgers) {
    if (Array.isArray(ledgers)) return ledgers
    const rows = []
    for (const store of this.stores || []) {
      if (!store.sessionsDir) continue
      if (store.adapter !== 'meow') return null
      for (const row of meowSessionLedgers(store.sessionsDir)) rows.push({ ...row, ws: store.key })
    }
    return rows
  }

  #ledgerSignature(ledgers) {
    const rows = this.#ledgerRows(ledgers)
    if (!rows) return ''
    // 顺序无关：先归一成一行一条再排序，readdir 的返回顺序不该影响指纹。
    const lines = rows
      .map((r) => `${r.ws || ''}\u0000${r.sessionId || ''}\u0000${r.kind || ''}\u0000${(r.ids || []).join(',')}`)
      .sort()
    let h = 0
    for (const line of lines) {
      for (let i = 0; i < line.length; i++) h = (h * 31 + line.charCodeAt(i)) | 0
      h = (h * 31 + 10) | 0
    }
    return `g${lines.length}:${h}`
  }

  /**
   * 建图后一次性建好的查找索引。
   *
   * 之前 `detail()` 里每次 `graph.nodes.find(...)`，一次点击在 1300 条记忆上是
   * O(deg·n) 的线性扫；邻居多的节点能扫出几十万次比较。这里全部换成 Map 直取，
   * 另外把邻接表建好，详情面板不用再遍历整张边表。
   */
  #buildIndex() {
    const g = this.graph
    const byId = new Map()
    const byI = new Map()
    const byUid = new Map()
    const adj = new Map()
    for (const n of g.nodes) {
      byId.set(n.id, n)
      byI.set(n.i, n)
      const uid = String(n.id).split(':').pop()
      if (!byUid.has(uid)) byUid.set(uid, n)
    }
    for (const e of g.edges) {
      let a = adj.get(e.s)
      if (!a) adj.set(e.s, (a = []))
      a.push({ n: e.t, w: e.w, t: e.type, why: e.why, curated: e.curated })
      let b = adj.get(e.t)
      if (!b) adj.set(e.t, (b = []))
      b.push({ n: e.s, w: e.w, t: e.type, why: e.why, curated: e.curated })
    }
    for (const list of adj.values()) list.sort((x, y) => y.w - x.w)
    const rawById = new Map()
    for (const n of this.nodes || []) if (!rawById.has(n.id)) rawById.set(n.id, n)
    this.index = { byId, byI, byUid, adj, rawById }
    // 详情面板的两处「贵操作」加内存缓存：会话转写解码（zstd）与 sidecar 证据读库。
    // 不缓存的话，连点 50 条记忆要 1.5 秒；缓存后只在首次访问时付一次代价。
    this._originCache = new Map()
    this._evCache = new Map()
  }

  /**
   * 动态加载「可选」引擎模块（会话转写、路径搜索）。
   * 热载目录里可能还没有这些新文件，缺了就让对应功能优雅缺席。
   */
  async #loadOptionalModules() {
    if (!this._originOfMemory) {
      try {
        const m = await import('./transcripts.js')
        this._originOfMemory = m.originOfMemory
        this._transcriptStats = m.transcriptStats
        this._usageOf = m.usageOf
      } catch {
        this._originOfMemory = null
      }
    }
    if (!this._findPath) {
      try {
        const m = await import('./path.js')
        this._findPath = m.findPath
      } catch {
        this._findPath = null
      }
    }
  }

  /**
   * 重建星图。返回是否真的重建了。
   * @param {{force?:boolean}} [opts]
   */
  /**
   * [0.33.0] 库动了、图纸可能没动：扫一遍，逐条比内容指纹。
   * 全同 → 只把 hits/heat 搬到旧节点上，返回 true（调用方直接收工，图一个字不动）。
   * 有一条不同 → 把这次扫描结果留给后面的全量重建（省一次重扫），返回 false。
   * @param {string} signature 本轮刚算出来的签名
   * @returns {Promise<boolean>}
   */
  async #rescanOnly(signature) {
    const t0 = Date.now()
    let scanned
    try {
      scanned = await scanAllAsync(this.stores)
    } catch {
      // 扫描本身炸了（库被锁、文件被删）：交给全量重建那条路去暴露错误，
      // 这里不能把错误吞掉，也不能假装「没变」。
      return false
    }
    const nodes = scanned.nodes || []
    const ledgers = scanned.ledgers || []
    const prev = this._prepared || []
    // 上一轮的节点里还混着建图时按清单合成的来源节点（`src:<kind>:<name>`，扫描器读不到它们），
    // 所以不能拿总条数跟扫描结果比——只比「真记忆」那部分。
    const isInventoryNode = (p) => p.kind === 'source' || String(p.id).startsWith('src:')
    const realPrev = prev.filter((p) => !isInventoryNode(p))
    if (realPrev.length !== nodes.length) {
      this._scanResult = scanned
      return false
    }
    const byId = new Map(prev.map((p) => [p.id, p]))
    for (const n of nodes) {
      const old = byId.get(n.id)
      if (!old || old.contentKey !== contentKeyOf(n)) {
        this._scanResult = scanned
        return false
      }
    }
    // 内容一条没变：换掉扫描结果、刷新热度，图保持原样。
    const now = Date.now()
    const outById = new Map(this.graph.nodes.map((g) => [g.id, g]))
    for (const n of nodes) {
      const p = byId.get(n.id)
      const hit = Number(n.hits) || 0
      if (p.hits !== hit) p.hits = hit
      if (p.accessedAt !== n.accessedAt) p.accessedAt = n.accessedAt
      const out = outById.get(n.id)
      if (out) {
        out.hits = p.hits
        out.accessedAt = p.accessedAt
        out.heat = heatOf(p, now)
      }
    }
    this.nodes = nodes
    this.ledgers = ledgers
    this.signature = signature
    this.dataSeen = this.dataSignature
    // 图的内容已经跟库对齐了：从缓存宽松读出来的「可能过期」标记要摘掉，
    // 否则下一拍还会因为这个标记再走一次全量重建。
    this.staleGraph = false
    this.cacheAgeMs = 0
    this.lastRefresh = { rebuilt: false, why: 'touch-only', ms: Date.now() - t0, at: t0 }
    this.idleBuilds = (this.idleBuilds || 0) + 1
    return true
  }

  async refresh(opts = {}) {
    if (this.building) {
      // 等这一轮建完再返回：以前并发请求直接拿到 false + 一张空图，首屏偶尔一片黑。
      await new Promise((resolve) => this._waiters.push(resolve))
      // 1.11.24：把「这次没重建，是因为别人正在建」也如实记下来。
      // 只说「没重建」会被界面读成「什么都没变」，那是两件事。
      this.lastRefresh = { rebuilt: false, why: 'joined', ms: 0, at: Date.now() }
      crumb('nebula.refresh', 'joined')
      return false
    }
    this.building = true
    // [macro-fusion 0.28.1] 面包屑：这一轮重建的开始/结束都落盘（同步追加）。
    // 宿主被 int3/AV 带走时，日志里最后一行就是「当时正在建图」还是「已经闲下来了」。
    const crumbDone = crumbSpan('nebula.refresh', { force: opts.force ? 1 : 0 })
    let crumbOk = true
    const started = Date.now()
    try {
      // 引擎文件是逐个复制的（热载），新模块可能还没到位 —— 用动态 import 兜住，
      // 缺了就退化成「没有出处 / 没有路径」，而不是整个引擎加载失败。
      await this.#loadOptionalModules()
      const rt0 = Date.now()
      const rtick = (label) => {
        if (process.env.NEBULA_REFRESH_PROFILE) console.error('[refresh] ' + label + ' +' + (Date.now() - rt0) + 'ms')
      }
      rtick('modules')
      // [macro-fusion 0.32.3] 清单（插件/技能/MCP）必须在算签名**之前**读。
      // 以前它拖到建图那一步才读（this.inventory = readInventory()），于是 coreSeen 记下的
      // 是「新库 + 旧清单」的指纹：清单变了的那一轮，下一拍必然又判一次 core，白白多一次
      // 整图重建（首装插件、加一个技能、每次热载之后都会来这么一次）。
      this.inventory = this.demo ? DEMO_INVENTORY : readInventory()
      const signature = this.computeSignature()
      // [0.33.0] 只重扫、不重画：data 段动了（库或 WAL 的 size/mtime 变了），但结构段没动、
      // 上一轮的节点也还在。这时先扫一遍库、逐条比内容指纹：要是一条都没变，说明只是访问
      // 计数或时间戳在抖（宿主那边的 WAL 每几十秒就会动一次），图根本不用重画，
      // 把新的 hits/heat 搬过去就行。代价从一次约 990ms 的全图重建降到一次扫描。
      if (
        !this.demo &&
        this._prepared?.length &&
        this.graph.nodes.length > 0 &&
        this.coreSignature === this.coreSeen &&
        this.dataSignature !== this.dataSeen
      ) {
        const touched = await this.#rescanOnly(signature)
        if (touched) return false
      }
      // [macro-fusion 0.32.0] 进了 refresh 就算这一轮的签名被处理过了：tick 只拿 coreSeen
      // 判断「库有没有真的变」，不用等建图结束。
      this.coreSeen = this.coreSignature
      this.coreSeenSegments = { ...this.coreSegments }
      this.dataSeen = this.dataSignature
      // 来源集合指纹：宽松读盘（下面 loadNewestGraphCache）靠它分辨「这份图是不是这一批库长出来的」。
      const srcKey = sourceSetKey((this.stores || []).map((st) => st.id))
      rtick('signature')
      // 1.11.28：上次建好的图还躺在盘上、签名一个字节都没变，就别再扫一遍——
      // 五万条库上这一下省掉五秒多，重启之后第一眼就是上次那张图。
      if (!opts.force && this.graph.nodes.length === 0 && cacheEnabled() && !this.demo) {
        let hit = await loadGraphCache(this.cacheDir, signature)
        let stale = false
        let implStale = false
        if (!hit) {
          // 1.11.30：签名对不上不等于这份缓存没用——它就是「上一次的星图」。
          // 以前这里整份作废，于是库里有几条新记忆，重启又要白等五秒多重建。
          hit = await loadNewestGraphCache(this.cacheDir, srcKey)
          stale = Boolean(hit)
          // 1.11.31：这一份可能是**旧算法**建的。来源签名只看库，插件升级它看不出来，
          // 所以严格读盘那边已经不认了；这里当「上一版」先给你看，紧接着按新算法重建。
          if (stale && hit.impl && hit.impl !== 'unknown' && hit.impl !== implFingerprint()) implStale = true
        }
        if (hit && hit.graph.nodes.length > 0) {
          this.nodes = hit.nodes
          this.ledgers = hit.ledgers
          this.graph = hit.graph
          // 旧缓存（1.11.62 之前）里没有 clusters：补一个空数组，
          // 让导出报告这类地方不至于在 .map 上撞 undefined。
          if (!Array.isArray(this.graph.clusters)) this.graph.clusters = []
          // 缓存里不带 sources / inventory：一个来自注册表、一个来自人写的清单，都很便宜，
          // 而且它们要是变了，签名本来就会变（签名里含来源文件的 mtime 与清单内容）。
          // 清单在 refresh 开头已经读过（0.32.3），这里不再重复读那二十来个文件。
          this.graph.inventory = this.inventory
          // 「哪个库读不动」这句诊断要跟着缓存一起回来：只按当前来源反过来拼的话，
          // error 全是空，重启之后坏来源就既不进图、也不告示（1.11.33 修）。
          const cachedSources = Array.isArray(hit.graph.sources) ? hit.graph.sources : []
          const errById = new Map()
          for (const s of cachedSources) if (s && s.error) errById.set(s.id, s.error)
          this.graph.sources = this.stores.map((st) => ({
            key: st.key,
            id: st.id,
            adapter: st.adapter,
            provider: st.provider,
            title: st.title,
            path: st.path,
            size: st.size,
            db: st.dbPath,
            error: errById.get(st.id) || '',
          }))
          this.storeErrors = this.graph.sources.filter((s) => s.error).map((s) => ({ key: s.key, id: s.id, error: s.error }))
          // 1.11.59：盘上那份图是「上一次建图那一刻」的样子。屏蔽（mute）只在内存里摘边，
          // 又刻意不进签名（改一条边不该让整张图重算），于是重启读到的正是「屏蔽前」那一份：
          // 屏蔽记录还在库里，边却回来了，muteCount 也变回旧数字。
          // 这里按当前屏蔽记录再摘一次 —— 代价是几个哈希，比「好像没生效」便宜得多。
          let droppedByMute = 0
          try {
            const muted = this.demo ? [] : listMutes()
            if (muted.length) {
              const idxOf = new Map(this.graph.nodes.map((n, i) => [n.id, i]))
              const drop = new Set()
              for (const m of muted) {
                const x = idxOf.get(m.a)
                const y = idxOf.get(m.b)
                if (x === undefined || y === undefined) continue
                drop.add(x < y ? x + ':' + y : y + ':' + x)
              }
              if (drop.size) {
                const beforeMute = this.graph.edges.length
                this.graph.edges = this.graph.edges.filter((e) => !drop.has(e.s < e.t ? e.s + ':' + e.t : e.t + ':' + e.s))
                droppedByMute = beforeMute - this.graph.edges.length
                this.#syncEdgeStats()
              }
            }
            this.graph.muteCount = muted.length
          } catch (err) {
            // 屏蔽表读不出来不该挡住「读盘恢复」：图的其它部分照常可用，
            // 这件事由 store 的自愈告示负责说，不在这一步重复。
            this.graph.muteCount = Number(this.graph.muteCount) || 0
            this.log('按屏蔽记录摘边失败：' + String((err && err.message) || err))
          }
          this.#buildIndex()
          // 过期的缓存里记的是**旧签名**：写成当前签名的话，下一次 refresh 会认为
          // 「什么都没变」，这张旧图就永远换不掉了。
          this.signature = hit.sig || signature
          // 读盘恢复的这份图是按 hit.ledgers 建的：指纹也照着它记，下一拍才不会白重建一次。
          this.ledgerSig = this.#ledgerSignature(this.ledgers)
          this.staleGraph = stale
          // 恢复不是重建：这一轮的建图耗时是 0，cacheAgeMs 才是「这份图多大年纪」。
    // 以前这里把年纪当成本写进 buildMs，20 万条上会看到「buildMs 43780」，像是刚建了 43 秒。
    this.lastBuildMs = 0
    this.cacheAgeMs = hit.builtAt ? Date.now() - hit.builtAt : 0
          this.lastCache = { hit: true, ms: hit.ms, builtAt: hit.builtAt, stale, implStale }
          this.lastRefresh = { rebuilt: false, why: stale ? 'stale-cache' : 'cached', ms: Date.now() - started, at: started }
          rtick('cache')
          this.#schedulePrewarm(this.graph)
          if (stale) this._bgRefreshPending = true
          // 旧算法这一份要走 force：签名没变，不 force 的话后台那一轮会被
          // 「什么都没变」直接跳过，旧图就永远换不掉了。
          if (implStale) this._bgForce = true
          this.log(
            implStale
              ? `读盘恢复（旧算法）：${this.graph.nodes.length} 条记忆 / ${hit.ms}ms —— 上一份是别的版本算的，后台按现在的算法重建`
              : stale
                ? `读盘恢复（过期）：${this.graph.nodes.length} 条记忆 / ${hit.ms}ms —— 先把上一份给你，后台按新签名重建`
                : `读盘恢复：${this.graph.nodes.length} 条记忆 / ${this.graph.edges.length} 条关联 / ${hit.ms}ms（磁盘缓存，未重建）`,
          )
          // 摘掉的边要说一声：用户看到的图比上次少了几条，不该只有 muteCount 变了一下。
          if (droppedByMute > 0) this.log(`按屏蔽记录摘掉 ${droppedByMute} 条关联（这条屏蔽是清空图之后记下的）`)
          return false
        }
        this.lastCache = { hit: false, ms: 0 }
      }
      if (!opts.force && signature === this.signature && this.graph.nodes.length > 0) {
        // 跳过也要有记录：界面上要能说清「没变」和「刚建过」是两件事。
        this.lastRefresh = { rebuilt: false, why: 'unchanged', ms: Date.now() - started, at: started }
        return false
      }

      // 适配器层统一扫描：meow / 笔记 / 任意 SQLite / 外部推送，每种都可能多个库。
      // 单个库读坏只记一条错误，不影响其它来源。
      // 演示模式换一套内置节点，后面的建图、索引、详情、检索全部复用。
      // 进度：从这一刻起界面就能问「走到哪了」，冷启动那几秒不再只剩一个转圈。
      const progressT0 = Date.now()
      let scannedCount = 0
      const setStage = (stage) => {
        const i = BUILD_STAGES.indexOf(stage)
        this.buildProgress = {
          stage,
          label: STAGE_LABELS[stage] || stage,
          step: i < 0 ? 0 : i,
          total: BUILD_STAGES.length,
          nodes: scannedCount,
          ms: Date.now() - progressT0,
          at: Date.now(),
        }
      }
      setStage('scan')
      const scanned = this.demo
      ? { nodes: DEMO_MEMORIES, ledgers: DEMO_LEDGERS, errors: [], warnings: [] }
      : // [0.33.0] 快通道刚扫过一遍又发现内容真变了，这份结果直接接着用，不再重扫。
        this._scanResult || (await scanAllAsync(this.stores))
      this._scanResult = null
      rtick('scan')
      const nodes = scanned.nodes
      const ledgers = scanned.ledgers || []
      scannedCount = nodes.length
      // 坏来源要留到界面上，不能在「建图成功」时被清掉：
      // 一个读不动的库会让这个工作区显示 0 条，用户只会以为「我的记忆没了」。
      this.storeErrors = (scanned.errors || []).map((err) => ({
        store: err.store || err.adapter || '来源',
        id: err.id || '',
        error: String(err.error || err),
      }))
      for (const err of this.storeErrors) {
        this.lastError = `${err.store} 读取失败：${err.error}`
        this.log(this.lastError)
      }
      if (this.storeErrors.length > 1) {
        this.lastError = `${this.storeErrors.length} 个来源读取失败：` + this.storeErrors.map((e) => e.store).join(' / ')
      }

      // 清单在 refresh 开头已经读过（0.32.3）：再读一遍既慢，又会和 coreSeen 里记的那一份错位。
      this.nodes = nodes
      this.ledgers = ledgers

      const manual = this.demo ? DEMO_MANUAL : listLinks().map((x) => ({ a: x.a, b: x.b, note: x.note }))
      const mutes = this.demo ? [] : listMutes().map((x) => ({ a: x.a, b: x.b }))
      // 蓝图父子边：蓝图把记忆 id 写进 memory_tree，这里翻成节点 id 交给建图。
      // 只在演示之外读；读不出来（老库没有这张表）就当没有树。
      const tree = []
      const treePairs = new Set()
      if (!this.demo) {
        const byWs = new Map()
        for (const s of this.stores) byWs.set(s.key, new Map())
        for (const n of nodes) {
          const bucket = byWs.get(n.ws)
          if (bucket && n.uid) bucket.set(n.uid, n.id)
        }
        for (const s of this.stores) {
          let edges = []
          try {
            edges = publishedTree(s.path).edges
          } catch {
            edges = []
          }
          const bucket = byWs.get(s.key)
          for (const e of edges) {
            if (!e.parent) continue
            const a = bucket?.get(e.parent)
            const b = bucket?.get(e.child)
            if (a && b) {
              // 多父之后同一条记忆可能从两张图得到同一条边（父、子都相同）；
              // 图里只画一次，别让叠边把度数算重。
              const pair = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`
              if (treePairs.has(pair)) continue
              treePairs.add(pair)
              tree.push({ a, b, note: '蓝图' })
            }
          }
        }
      }
      // 建图走异步版：2 万条库上要 3.7 秒，分片之后宿主界面不会跟着停住。
      rtick('prep')
      const graph = await buildGraphAsync({
        nodes,
        ledgers,
        manual,
        mutes,
        tree,
        inventory: this.inventory,
        isGlobalProject: this.isGlobalProject,
        // [0.32.4] 上一轮的「已分词节点」交给这一轮复用；没动过的记忆不再重新分词。
        // 它不进任何结构判断，只是省一次纯 CPU 的解析。
        prev: this._prepared || null,
        onStep: (stage) => setStage(stage),
      })
      rtick('buildGraph')
      graph.muteCount = mutes.length
      graph.inventory = this.inventory
      this.storeWarnings = Array.isArray(scanned.warnings) ? scanned.warnings : []
      graph.sources = this.stores.map((s) => ({
        key: s.key,
        id: s.id,
        adapter: s.adapter,
        provider: s.provider,
        title: s.title,
        path: s.path,
        size: s.size,
        db: s.dbPath,
        // 这个来源自己读坏时的原文错误；其它来源正常就不带这个字段的空串
        error: this.storeErrors.find((e) => e.store === s.key || e.store === s.id || e.id === s.id)?.error || '',
        // 只读了前 N 个文件（maxFiles 上限）时为 true：界面要说明，别让人以为全在图里
        truncated: Boolean(s.truncated),
      }))
      // [macro-fusion 0.28.2] 空转计数：本轮与上一轮的规模一模一样，就说明这次重建
      // 「什么都没长出来」，下一拍再抖签名就该退避（见 watchDecision 的 idle）。
      const prevGraph = this.graph
      const grew =
        !prevGraph || prevGraph.nodes.length !== graph.nodes.length || prevGraph.edges.length !== graph.edges.length
      this.idleBuilds = grew ? 0 : (this.idleBuilds || 0) + 1
      this.graph = graph
      this.#buildIndex()
      rtick('index')
      this.signature = signature
      // [0.32.4] 留住这一轮的分词结果，下一轮只重算变过的那几条。
      this._prepared = graph.prepared || null
      // 记账：这一轮真正吃进去的账本内容，下一拍拿它跟新读到的比。
      this.ledgerSig = this.#ledgerSignature(ledgers)
      this.staleGraph = false
      this.lastBuildMs = Date.now() - started
      this.cacheAgeMs = 0
      this.scale = this.#scaleOf(graph)
      this.lastRefresh = { rebuilt: true, why: 'rebuilt', ms: this.lastBuildMs, at: started }
      this.#schedulePrewarm(graph)
      if (this.storeErrors.length === 0) this.lastError = ''
      if (!this.demo)
        try {
          cacheSet('graph', {
            builtAt: graph.builtAt,
            stats: graph.stats,
            builtMs: this.lastBuildMs,
          })
          setMeta('lastBuiltAt', String(graph.builtAt))
        } catch {
          /* ignore */
        }
      // 写盘：下次重启就不用再算一遍。写失败只是没省到时间，不能影响这次建图。
      // 不等它写完：5 万条库压缩要 1.6 秒（164MB → 4.3MB），等在这里等于让用户白等。
      if (!this.demo && cacheEnabled()) {
        this._cachePromise = saveGraphCache(this.cacheDir, signature, { nodes, ledgers, graph, srcs: srcKey })
          .then((saved) => {
            this.lastCache = { hit: false, writeMs: saved.ms, bytes: saved.bytes, raw: saved.raw, enc: saved.enc || 'json' }
            rtick('cacheWrite')
            return saved
          })
          .catch((err) => {
            this.lastCache = { hit: false, error: String((err && err.message) || err) }
            return null
          })
      }
      this.log(
        `重建完成：${graph.nodes.length} 条记忆 / ${graph.edges.length} 条关联 / ${graph.stats.workspaces} 个工作区 / ${this.lastBuildMs}ms${this.demo ? '（示例）' : ''}`,
      )
      if (!this.demo) logEvent('graph.rebuild', { nodes: graph.nodes.length, edges: graph.edges.length, ms: this.lastBuildMs })
      // 写入时挂证据：新长出来的记忆，第一次建图就把「它凭什么连上别人」算好存进 sidecar，
      // 以后开详情直接读缓存（也不必再现场算一遍）。
      if (!this.demo)
        try {
        const seenAt = Number(getMeta('evidenceAt', '0')) || 0
        const adj = new Map()
        for (const e of graph.edges) {
          const w = e.w || 0
          for (const [self, other] of [
            [e.s, e.t],
            [e.t, e.s],
          ]) {
            let arr = adj.get(self)
            if (!arr) adj.set(self, (arr = []))
            arr.push({ n: other, w, t: e.type, why: e.why })
          }
        }
        let added = 0
        const byIdx = new Map(graph.nodes.map((x) => [x.i, x]))
        for (const n of graph.nodes) {
          if (n.level === 'source') continue
          if ((n.createdAt || 0) <= seenAt) continue
          const list = (adj.get(n.i) || []).sort((a, b) => b.w - a.w).slice(0, 3)
          cacheSet('ev:' + n.id, {
            at: Date.now(),
            edges: list.map((e) => ({
              id: byIdx.get(e.n)?.id || '',
              label: clip(byIdx.get(e.n)?.label || '', 48),
              type: e.t,
              w: Math.round(e.w * 100) / 100,
              why: e.why,
            })),
          })
          added++
          if (added > 400) break
        }
        if (added) setMeta('evidenceAt', String(graph.builtAt))
      } catch {
        /* 缓存失败不影响建图 */
      }
      this.emit('updated', { builtAt: graph.builtAt, stats: graph.stats })
      return true
    } catch (err) {
      crumbOk = false
      this.lastError = err?.stack || String(err)
      this.log('重建失败：' + this.lastError)
      return false
    } finally {
      crumbDone({
        ok: crumbOk ? 1 : 0,
        nodes: this.graph?.nodes?.length ?? 0,
        edges: this.graph?.edges?.length ?? 0,
        buildMs: this.lastBuildMs ?? 0,
        err: crumbOk ? undefined : String(this.lastError).split('\n')[0].slice(0, 100),
      })
      this.building = false
      this.buildProgress = null
      for (const wake of this._waiters.splice(0)) wake()
      // 这一轮给出去的是过期缓存：等 building 落下来再排一轮后台重建。
      // 不能在 return 之前直接调 refresh：同一 tick 里会把 building 又立起来，
      // 拿到那张旧图的请求就被当成「正在重建」等在这里了。
      if (this._bgRefreshPending) {
        this._bgRefreshPending = false
        const forceBg = this._bgForce
        this._bgForce = false
        const timer = setTimeout(() => this.refreshInBackground(forceBg ? { force: true } : {}), 0)
        if (typeof timer.unref === 'function') timer.unref()
      }
    }
  }

  /**
   * 后台重建：立刻返回，建完自己换图。
   * 1.11.30：打开页面不该先等五秒——先把手上这张图给出去，新的一到再换上去。
   * 已经有一轮在跑就不另起（并发重建只会互相覆盖），直接复用那一次。
   * @param {{force?:boolean}} [opts]
   */
  /**
   * [macro-fusion 0.32.2] 读之前先自检：图是不是已经跟磁盘对不上了。
   *
   * tick 的攒拍是为了「写很多条别画很多次」；可读的人要的是「我现在就要看到刚写的那条」。
   * 两个诉求不冲突：写入路径完全不碰这个方法，只有 recall / stats / inspect / path / hygiene
   * 这些**读工具**在入口处调一次。图空就建；图在但签名过期也建（跳过 800ms 内的重复自检）。
   *
   * 为什么必须补这一步：0.32.2 让库变化走 15 秒窗口后，写完立刻读会拿到上一张图——
   * 关联显示「已排队」、新记忆搜不到，用户以为没存进去（probe-graph G3/G11/HB1 就是这么红的）。
   *
   * @returns {Promise<boolean>} 这次有没有真的重建
   */
  async ensureFresh(opts = {}) {
    if (this.demo) return false
    // force：跳过 800ms 冷却。用户显式连线（nebula_link）时用——那一刻「图里有没有这两条」
    // 决定了这次连边是成功还是排队，不能因为「半秒前刚查过、当时还没它」就放弃。
    const force = opts.force === true
    if (!this.graph || this.graph.nodes.length === 0) {
      await this.refresh()
      return true
    }
    if (this.building) {
      try {
        await (this._bgPromise || Promise.resolve())
      } catch {
        /* 建失败由 refresh 自己记日志，这里只等它收尾 */
      }
      return false
    }
    const now = Date.now()
    if (!force && now - (this.lastFreshCheck || 0) < 800) return false
    this.lastFreshCheck = now
    const sigNow = this.computeSignature()
    if (sigNow === this.signature) return false
    await this.refresh({ force: true })
    return true
  }

  refreshInBackground(opts = {}) {
    if (this.building) return this._bgPromise || null
    const p = this.refresh(opts).finally(() => {
      if (this._bgPromise === p) this._bgPromise = null
    })
    this._bgPromise = p
    return p
  }

  /** 轻量轮询：只 stat，不重建；有变化才重建。 */
  startWatching(intervalMs = 15000) {
    if (this.timer) return
    if (this.demo) return // 示例数据是常量，没有「文件变化」可看
    const base = Math.max(4000, intervalMs)
    // [macro-fusion 0.28.1] 重建节流：**默认关**，用 NEBULA_WATCH_DEBOUNCE=1 打开。
    //
    // 为什么默认关：旧行为「签名一变就全量重建」恰好就是产品里写着的「约 12s 一轮巡检」——
    // linkflow.js / links.js / contract.js / portability.js 的排队文案、探针的超时、DESIGN 的
    // 判据都按这个节奏校准。12-02 实测一轮 4599 条 / 28340 条关联 / 850–1718ms，一天上千次，
    // 确实肉疼；但在面包屑量出「重建与宿主退出是否相关」之前就改默认节奏，等于拿 UX 换一个
    // 还没证实的收益。所以这里只把机制做好、留好旋钮：
    //   ① 安静一拍（≥base）才建：连续写入时先攒着，等手停下来再建一次；
    //   ② 最多拖 maxGap（默认 30s）：一直不停笔也不许饿死，到点就建。
    // 打开后活跃期重建频率降到 1/2~1/5，读数滞后上限 maxGap；关着时语义与 0.28.0 逐字一致。
    const debounce = process.env.NEBULA_WATCH_DEBOUNCE === '1'
    const maxGap = Math.max(base, Number(process.env.NEBULA_WATCH_MAX_GAP) || 30_000)
    // [macro-fusion 0.32.1] 只有会话账本在长时的攒拍窗口；0 = 变了就建（0.32.0 的老行为）。
    const ledgerGap = Math.max(0, Number(process.env.NEBULA_LEDGER_COALESCE_MS ?? 60_000) || 0)
    // [macro-fusion 0.32.2] 库在长要用更短的窗口：账本只是共激活边的注脚，晚一分钟没人看得出来；
    // 库里的新记忆却是用户刚刚存下的那一条——他要的是「刚写完就能搜到」，不能跟着等一分钟。
    const dataGap = Math.max(0, Number(process.env.NEBULA_DATA_COALESCE_MS ?? 15_000) || 0)
    const state = { pendingSince: 0, quietTicks: 0, dataPendingSince: 0 }
    const tick = async () => {
      try {
        if (this.building) return
        const sig = this.computeSignature()
        const changed = sig !== this.signature
        const idle = this.idleBuilds || 0
        const coreChanged = this.coreSignature !== this.coreSeen
        const dataChanged = this.dataSignature !== this.dataSeen
        // [macro-fusion 0.32.2] 账本指纹只在签名真变了之后才算（热读一次 116ms，空白拍不烧）。
        const ledgerSigNow = changed ? this.#ledgerSignature() : ''
        const ledgerChanged = ledgerSigNow !== this.ledgerSig
        // [macro-fusion 0.32.0] 变了之后先分清「谁变了」：
        //   core（来源集合 / 人工边 / 清单）变了 → 图真会变，照旧立刻建；
        //   只有会话账本目录的 mtime 抖了 → 再看账本内容指纹，一条 id 都没变就直接记账。
        // 12-04 面包屑里 2662 条 nebula.refresh、每次 1–6 秒、RSS 涨到 1.7GB，病根就在这里：
        // 会话目录每轮对话都被重写，可 ids 往往原样，签名一抖就整图重算。
        if (
          signatureVerdict({
            changed,
            coreChanged,
            dataChanged,
            ledgerSig: ledgerSigNow,
            seenLedgerSig: this.ledgerSig,
          }) === 'skip'
        ) {
          this.signature = sig
          crumb('nebula.tick', 'skip', { why: 'sessions-mtime-only', idle })
          state.pendingSince = 0
          state.dataPendingSince = 0
          return
        }
        // [macro-fusion 0.32.1] 只有账本在长（一条对话里加了好几轮记忆）时，攒一拍再建：
        // 图里只有共激活边跟着变，晚 60 秒没有功能影响，但能把「每轮对话一次 1.1 秒全量重算」压掉。
        // [macro-fusion 0.32.2] 「库在长」是同一类事，但窗口要短得多：15 秒。新记忆就是用户
        // 刚存下的那一条，他要「写完立刻搜得到」；60 秒会让人以为插件没生效。
        // core（来源集合/人工边/清单）一变仍然立刻建——加新工作区、策展人工边不用等窗口。
        const dataOnly = changed && !coreChanged
        const now = Date.now()
        if (dataOnly && !state.dataPendingSince) state.dataPendingSince = now
        if (dataOnly) {
          const gap = ledgerChanged ? ledgerGap : dataGap
          const coalesce = ledgerCoalesceVerdict({
            changed,
            coreChanged,
            now,
            pendingSince: state.dataPendingSince,
            gap,
          })
          if (coalesce === 'defer') {
            crumb('nebula.tick', 'defer', { why: 'data-coalesce', ledger: ledgerChanged, gap, waitedMs: now - state.dataPendingSince })
            return
          }
          state.dataPendingSince = 0
        }
        if (!debounce) {
          if (!changed) {
            state.pendingSince = 0
            return
          }
          // [macro-fusion 0.28.2] 自适应退避：连着几轮「建完一条没变」就别再每 12 秒烧一次。
          // 攒到 maxGap 上限才建；一旦某轮真长出新东西 idle 归零，下一拍立刻恢复原节奏。
          if (idle >= WATCH_IDLE_BACKOFF) {
            if (!state.pendingSince) state.pendingSince = Date.now()
            const waitedMs = Date.now() - state.pendingSince
            if (waitedMs < maxGap) {
              crumb('nebula.tick', 'defer', { idle, waitedMs })
              return
            }
          }
          crumb('nebula.tick', 'build', {
            why: coreChanged ? 'core' : ledgerChanged ? 'ledger' : 'data',
            // [macro-fusion 0.32.3] 结构重建必须说清是哪一段变了（stores / links / inv）。
            ...(coreChanged ? { seg: coreSegmentDiff(this.coreSegments, this.coreSeenSegments) } : {}),
            idle,
            waitedMs: state.pendingSince ? Date.now() - state.pendingSince : 0,
          })
          await this.refresh({ force: true })
          state.pendingSince = 0
          return
        }
        const verdict = watchDecision({ now: Date.now(), changed, state, base, maxGap, idle })
        if (verdict === 'idle') return
        if (verdict === 'defer') {
          crumb('nebula.tick', 'defer', { pendingMs: Date.now() - state.pendingSince })
          return
        }
        // [macro-fusion 0.28.1] 为什么这一轮会重建：签名变了（库/WAL/会话目录有写入）或攒到上限。
        crumb('nebula.tick', 'build', { why: coreChanged ? 'core' : ledgerChanged ? 'ledger' : changed ? 'data' : 'settled', ...(coreChanged ? { seg: coreSegmentDiff(this.coreSegments, this.coreSeenSegments) } : {}), waitedMs: state.pendingSince ? Date.now() - state.pendingSince : 0 })
        await this.refresh({ force: true })
        state.pendingSince = 0
        state.quietTicks = 0
      } catch (err) {
        this.log('轮询异常：' + (err?.message || err))
      }
    }
    this.timer = setInterval(tick, base)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }

  stopWatching() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  /**
   * 给前端的精简图。**只发「画得出来」的字段**：
   * 正文/关键词/实体/每条边的 why 都不发（那些走 /node 按需取），
   * 这样 1300 条记忆的包从 2.6MB 降到 0.5MB 量级，首帧早得多。
   */
  /**
   * 分页顺序按签名缓存：同一张图重复请求不再重排。
   * @param {{nodes: unknown[]}} g
   */
  pageOrderFor(g) {
    const sig = this.signature || g.builtAt || 0
    if (this._pageCache && this._pageCache.sig === sig) return this._pageCache.order
    const order = pageOrder(g)
    const rankByI = new Map()
    for (let k = 0; k < order.length; k++) rankByI.set(g.nodes[order[k]].i, k)
    this._pageCache = { sig, order, rankByI }
    return order
  }

  /**
   * 给前端的精简图。**只发「画得出来」的字段**：
   * 正文/关键词/实体/每条边的 why 都不发（那些走 /node 按需取），
   * 这样 1300 条记忆的包从 2.6MB 降到 0.5MB 量级，首帧早得多。
   *
   * 1.9.0 起支持分页：传 {limit, offset} 只发一页；不传时超过一万条自动截第一页
 * （FIRST_PAGE_MAX，见 lib/host/page.js：两万条一页仍有 8.7MB，砍到一万约 4.4MB）。
   * 页内边用本地下标（s/d），跨页边用真 id（a/b），前端合并时不会错位。
   */
  publicGraph(opts = {}) {
    const g = this.graph
    const total = g.nodes.length
    const order = this.pageOrderFor(g)
    // all：不分页，整张图一次给出。只有 /share 用——它要么整份导出，要么按上限裁，
    // 绝不能悄悄只拿到第一页（1.11.5 修的就是这件事：5 万条的库导出的快照里只有 1 万条）。
    const { indices, page } = opts.all
      ? { indices: Array.from(order), page: { total, offset: 0, limit: total, next: null, order: 'importance' } }
      : selectPage(g, { limit: opts.limit, offset: opts.offset, order })
    const full = page.offset === 0 && page.limit >= total

    // 簇＝工作区：星云里每个工作区一团光，跨工作区的连线就是桥。
    const wsMap = new Map()
    for (const n of g.nodes) {
      let c = wsMap.get(n.ws)
      if (!c) {
        c = { id: n.ws, title: n.wsTitle, label: n.wsTitle, size: 0, hue: hueOf(n.ws), color: hslHex(hueOf(n.ws)), workspaces: [n.ws] }
        wsMap.set(n.ws, c)
      }
      c.size++
    }
    const clusters = [...wsMap.values()].sort((x, y) => y.size - x.size)

    const shape = (n) => ({
      id: n.id,
      ws: n.wsTitle,
      cluster: n.ws,
      level: n.level,
      label: clip(n.title || n.label, 46),
      importance: n.importance,
      status: n.status,
      project: n.project,
      // null 表示旧缓存没有这个字段，前端据此回退原始 project；空串表示来源/无项目。
      projectPrimary: n.projectPrimary == null ? null : n.projectPrimary,
      hits: n.hits,
      heat: n.heat,
      degree: n.degree,
      createdAt: n.createdAt,
      provider: n.provider || 'meow-memory',
      adapter: n.adapter || null,
      seed: n.seed,
    })

    const edges = []
    let nodes
    if (full) {
      nodes = g.nodes.map(shape)
      // 边用「下标」而不是 id：id 长 60+ 字符，5000 条边光 id 就是 600KB
      const idxOf = new Map(g.nodes.map((n, i) => [n.i, i]))
      for (const e of g.edges) {
        const s = idxOf.get(e.s)
        const t = idxOf.get(e.t)
        if (s == null || t == null) continue
        edges.push({ s, d: t, w: Math.round(e.w * 1000) / 1000, t: e.type, curated: !!e.curated })
      }
    } else {
      const localOf = new Map()
      nodes = indices.map((orig, pos) => {
        localOf.set(orig, pos)
        return shape(g.nodes[orig])
      })
      const rankByI = this._pageCache.rankByI
      const start = page.offset
      const end = page.offset + page.limit
      for (const e of g.edges) {
        const rs = rankByI.get(e.s)
        const rt = rankByI.get(e.t)
        if (rs == null || rt == null) continue
        // 另一端还在后面的页里：先不发，等那页到了再用 a/b 补上
        if (rs >= end || rt >= end) continue
        const A = rs >= start
        const B = rt >= start
        if (!A && !B) continue
        const w = Math.round(e.w * 1000) / 1000
        if (A && B) {
          edges.push({ s: localOf.get(e.s), d: localOf.get(e.t), w, t: e.type, curated: !!e.curated })
        } else {
          edges.push({
            a: g.nodes[e.s].id,
            b: g.nodes[e.t].id,
            w,
            t: e.type,
            curated: !!e.curated,
          })
        }
      }
    }

    return {
      v: 2,
      nodes,
      edges,
      clusters,
      page,
      stats: g.stats,
      sources: g.sources || [],
      inventory: g.inventory || { plugins: [], skills: [], mcp: [] },
      builtAt: g.builtAt,
      buildMs: this.lastBuildMs,
      cacheAgeMs: this.cacheAgeMs || 0,
      lastError: this.lastError,
    }
  }

  /**
   * 单条记忆的完整详情：正文 + 邻居 + 每一条关联的证据。
   * @param {string} id
   */
  detail(id) {
    const idx = this.index || {}
    const node =
      idx.byId?.get(id) || idx.byUid?.get(String(id)) || findNode(this.graph.nodes, id)
    if (!node) return null
    const raw = idx.rawById?.get(node.id) || this.nodes.find((x) => x.id === node.id) || null
    const edges = []
    if (idx.adj?.has(node.i)) {
      for (const link of idx.adj.get(node.i)) {
        const other = idx.byI?.get(link.n)
        if (!other) continue
        edges.push({
          id: other.id,
          label: other.label,
          ws: other.wsTitle,
          level: other.level,
          importance: other.importance,
          type: link.t,
          weight: link.w,
          why: link.why,
        })
      }
    } else {
      for (const edge of this.graph.edges) {
        if (edge.s !== node.i && edge.t !== node.i) continue
        const otherIdx = edge.s === node.i ? edge.t : edge.s
        const other = idx.byI?.get(otherIdx) || this.graph.nodes.find((x) => x.i === otherIdx)
        if (!other) continue
        edges.push({
          id: other.id,
          label: other.label,
          ws: other.wsTitle,
          level: other.level,
          importance: other.importance,
          type: edge.type,
          weight: edge.w,
          why: edge.why,
        })
      }
    }
    edges.sort((a, b) => b.weight - a.weight)
    const wsSize =
      this.graph.stats?.byWorkspace?.[node.wsTitle] ??
      this.graph.nodes.reduce((acc, x) => acc + (x.ws === node.ws ? 1 : 0), 0)
    // 来源节点（技能 / MCP / 插件）：反过来看「谁提到过它」，按项目分组统计
    let mentionedBy = null
    if (node.level === 'source') {
      const tally = new Map()
      for (const e of edges) {
        if (e.type !== 'mentions' || e.level === 'source') continue
        tally.set(e.ws, (tally.get(e.ws) || 0) + 1)
      }
      mentionedBy = {
        total: edges.filter((e) => e.type === 'mentions' && e.level !== 'source').length,
        byWorkspace: [...tally.entries()].map(([ws, n]) => ({ ws, n })).sort((a, b) => b.n - a.n),
        top: edges
          .filter((e) => e.type === 'mentions' && e.level !== 'source')
          .sort((a, b) => (b.importance || 0) - (a.importance || 0) || b.weight - a.weight)
          .slice(0, 12)
          .map((e) => ({ id: e.id, label: e.label, ws: e.ws, level: e.level, importance: e.importance })),
      }
      // 实际调用次数（从会话转写的 tool/call 里数出来，和「被提到」是两条独立证据）
      if (this._usageOf) {
        const kindKey = node.sourceKind === 'MCP' ? 'mcp' : node.sourceKind === '技能' ? 'skill' : 'plugin'
        try {
          mentionedBy.usage = this._usageOf(kindKey, node.title || node.label)
        } catch {}
      }
    }
    // 归属：这条记忆是在「主人在会话里说的哪句话」之后写下的。
    // 读的是 DSH 的会话转写（多帧 zstd），只在真正打开详情时懒加载。
    let origin = null
    try {
      if (this._originOfMemory) {
        const sid = raw?.sessionId || ''
        const at = raw?.createdAt || node.createdAt || 0
        const key = sid + ':' + at
        if (this._originCache?.has(key)) {
          origin = this._originCache.get(key)
        } else {
          origin = this._originOfMemory({ sessionId: sid, createdAt: at })
          // [local-patch 2026-12-20 P670] 转写可能稍后才落盘；空结果不缓存，留给下次详情读取重查。
          if (origin) this._originCache?.set(key, origin)
        }
      }
    } catch {}
    // 同一次会话里还写下了哪些记忆：一条上下文脉络，比单条记忆更好定位
    let peers = null
    const sid = raw?.sessionId || ''
    if (sid && node.level !== 'source') {
      const anchor = raw?.createdAt || node.createdAt || 0
      const same = this.graph.nodes.filter((x) => x.level !== 'source' && x.sessionId === sid && x.id !== node.id)
      const rawById = idx.rawById || new Map(this.nodes.map((x) => [x.id, x]))
      peers = {
        total: same.length,
        items: same
          // 按「时间上离它最近」排：前后几分钟写下的，才是同一条思路里的东西
          .sort(
            (a, b) =>
              Math.abs((rawById.get(a.id)?.createdAt || 0) - anchor) - Math.abs((rawById.get(b.id)?.createdAt || 0) - anchor),
          )
          .slice(0, 12)
          .map((x) => ({
            id: x.id,
            label: x.label,
            level: x.level,
            importance: x.importance,
            ws: x.wsTitle,
            createdAt: rawById.get(x.id)?.createdAt || 0,
          })),
      }
    }
    return {
      ...node,
      content: raw?.content || node.preview,
      goal: raw?.goal || '',
      subcategory: raw?.subcategory || '',
      corrected: raw?.corrected || false,
      sessionId: raw?.sessionId || '',
      keywords: raw?.keywords || node.keywords,
      mentions: this.mentionsOf(raw?.content || node.preview || ''),
      mentionedBy,
      peers,
      origin,
      // 重要度建议：只提示，不改别人的库
      suggest: (() => {
        try {
          const m = this._sugg && this._sugg.sig === this.signature ? this._sugg.value : null
          const mm = m || this.suggestImportance()
          this._sugg = { sig: this.signature, value: mm }
          return mm.get(node.id) || null
        } catch {
          return null
        }
      })(),
      // 写入时就算过的那几条证据（sidecar 缓存），只在第一次建图时算
      evidence: (() => {
        try {
          if (this._evCache?.has(node.id)) return this._evCache.get(node.id)
          const c = cacheGet('ev:' + node.id)
          const val = c && c.edges ? c : null
          this._evCache?.set(node.id, val)
          return val
        } catch {
          return null
        }
      })(),
      degree: edges.length,
      cluster: { id: node.ws, label: node.wsTitle, size: wsSize },
      neighbors: edges,
    }
  }

  /**
   * 这条记忆提到了哪些技能 / MCP / 记忆插件。
   * 只认「名字原样出现」——不做模糊匹配，避免把无关记忆挂到技能上。
   */
  mentionsOf(text) {
    const out = []
    const body = String(text || '')
    if (!body) return out
    const lower = body.toLowerCase()
    for (const skill of this.inventory.skills || []) {
      const name = String(skill.name || '')
      if (name.length >= 4 && lower.includes(name.toLowerCase())) {
        out.push({ kind: 'skill', name, description: String(skill.description || '').slice(0, 90) })
      }
    }
    for (const m of this.inventory.mcp || []) {
      const name = String(m.name || '')
      if (name.length >= 4 && lower.includes(name.toLowerCase())) {
        out.push({ kind: 'mcp', name, description: '' })
      }
    }
    for (const p of this.inventory.plugins || []) {
      const name = String(p.name || '')
      const short = name.replace(/^@[^/]+\//, '')
      if (short.length >= 6 && lower.includes(short.toLowerCase())) {
        out.push({ kind: 'plugin', name: short, description: '' })
      }
    }
    // 去重（同名只留一条，技能 > MCP > 插件）+ 上限
    const order = { skill: 0, mcp: 1, plugin: 2 }
    const seen = new Set()
    return out
      .sort((a, b) => (order[a.kind] ?? 9) - (order[b.kind] ?? 9))
      .filter((x) => {
        const k = x.name.toLowerCase()
        if (seen.has(k)) return false
        seen.add(k)
        return true
      })
      .slice(0, 8)
  }

  /**
   * 扩散检索。
   * @param {string} query
   * @param {object} [opts]
   */
  recall(query, opts = {}) {
    return recall(this.graph, query, opts)
  }

  /**
   * 异步检索：词频表分片灌满再查，5 万条的库第一次查也不会把宿主按住。
   * @param {string} query
   * @param {object} [opts]
   */
  async recallAsync(query, opts = {}) {
    return recallAsync(this.graph, query, opts)
  }

  /**
   * 注入桥：从「别的记忆插件刚喂过的东西」出发，挑出该补充的邻居。
   *
   * 这是星图和其他记忆插件协同的正式接口。任何插件/agent 都能调：
   *   nebula_bridge({ ids: [...刚注入的记忆], sessionId })
   * 返回的 items 是「没被讲过、但和这件事强相关」的记忆，可直接拼进上下文。
   *
   * @param {object} opts
   * @param {string[]} [opts.ids] 种子记忆（完整 id 或裸 uid）
   * @param {string} [opts.query] 没有 ids 时用查询词找种子
   * @param {string} [opts.sessionId]
   * @param {Set<string>|string[]} [opts.seen]
   * @param {object} [opts.budget]
   * @param {boolean} [opts.mark] 是否记账（默认 true，有 sessionId 时）
   */
  bridge(opts = {}) {
    const seen = opts.seen instanceof Set ? new Set(opts.seen) : new Set(opts.seen || [])
    if (opts.sessionId) {
      const mine = readLedger(opts.sessionId)
      for (const uid of Object.keys(mine.seen)) seen.add(uid)
      for (const uid of Object.keys(mine.external)) seen.add(uid)
    }
    const res = bridgeFn(this.graph, {
      ids: opts.ids,
      query: opts.query,
      seen,
      cooldown: opts.cooldown || readCooldown(),
      budget: opts.budget,
      ws: opts.ws,
      adj: this.index?.adj,
      allowStale: opts.allowStale,
      isHidden: typeof opts.isHidden === 'function' ? opts.isHidden : undefined,
    })
    if (opts.mark !== false && opts.sessionId && res.items.length > 0) {
      const uids = res.items.map((x) => x.uid)
      try {
        markSeen(opts.sessionId, uids, opts.by || 'nebula:inject')
        markCooldown(uids)
      } catch {
        /* 记账失败不影响返回 */
      }
    }
    return res
  }

  /**
   * 接收外部推送的记忆（给没有本地落盘的记忆服务用）。
   * 写的是星图自己的目录，重建后立刻进图。
   * @param {string} provider
   * @param {object[]} items
   */
  async ingest(provider, items) {
    const res = appendIngest(provider, items)
    if (res.written > 0) {
      this.signature = ''
      await this.refresh({ force: true })
    }
    // 1.11.68：写入端要把「丢了几条、为什么丢、批内重复几条」说清楚；全丢时给一句可读的错。
    const why = describeSkips(res.reasons || {})
    const note = []
    if (res.skipped > 0) note.push(`跳过 ${res.skipped} 条：${why || '都缺 title 与 content'}`)
    if (res.duplicates > 0) note.push(`${res.duplicates} 条 uid 重复，按后写的覆盖`)
    if (res.compacted) {
      const mb = `${(res.limitBytes / 1024 / 1024).toFixed(1).replace(/\.0$/, '')} MiB`
      note.push(res.evicted > 0
        ? `推送文件超过 ${mb} 上限：已按 uid 合并，并淘汰 ${res.evicted} 条最旧记录`
        : `推送文件已按 uid 合并压缩（上限 ${mb}）`)
    }
    const extra = res.written === 0
      ? { error: why ? `这些条目里没有可写入的内容：${why}` : '这些条目里没有可写入的内容（都缺 title 与 content）' }
      : (note.length > 0 ? { note: note.join('；') } : {})
    return { ...res, ...extra, graph: this.graph?.stats || null }
  }

  /**
   * 来源体检：现在接了谁、读到了什么、配置在哪、怎么加新的。
   *
   * 注意：这里必须走 scanAllAsync —— 适配器层在 1.11.40 之后只剩「异步扫」这一条路，
   * 同步的 scanAll 早就不存在了；调用它会让整个 live 一栏变成一条假警报。
   * 给人看，也给 AI 看（AI 照着填 sources.json 就能接入新插件）。
   */
  async sourcesReport() {
    // 面板不能依赖「上一次建图」：刚装好、还没建过图时，this.stores 还是空的，
    // 这时也要答得出「你接了谁」。算一次指纹（只 stat + readdir，很便宜）就够。
    if (!this.demo && (!this.stores || this.stores.length === 0)) {
      try { this.computeSignature() } catch { /* 指纹算不出来不该挡住体检 */ }
    }
    const probe = probeAll()
    let scanned = { nodes: [], ledgers: [], errors: [] }
    try {
      // 示例库没有「适配器」可扫：直接拿内置数据，别让来源面板挂一条假警报。
      scanned = this.demo
        ? { nodes: DEMO_MEMORIES, ledgers: DEMO_LEDGERS, errors: [] }
        : await scanAllAsync(this.stores || [])
    } catch (err) {
      scanned.errors = [{ store: 'all', error: String(err?.message || err) }]
    }
    const byProvider = {}
    const byAdapter = {}
    for (const n of scanned.nodes) {
      byProvider[n.provider || '?'] = (byProvider[n.provider || '?'] || 0) + 1
      byAdapter[n.adapter || '?'] = (byAdapter[n.adapter || '?'] || 0) + 1
    }
    return {
      config: probe.config,
      adapters: adapterCatalog(),
      probes: probe.probes,
      live: {
        stores: (this.stores || []).map((s) => ({
          id: s.id,
          adapter: s.adapter,
          provider: s.provider,
          title: s.title,
          path: s.path,
          size: s.size,
          hasSessions: Boolean(s.sessionsDir),
        })),
        nodes: scanned.nodes.length,
        byProvider,
        byAdapter,
        errors: scanned.errors.slice(0, 8),
      },
      graph: this.graph?.stats || null,
      ledger: (() => {
        try {
          return ledgerStats()
        } catch {
          return null
        }
      })(),
      hint:
        '要接一个新记忆插件：读 docs/adapters.md，在 sources.json 里加一条（简单情况零代码），' +
        '远端服务用 nebula_ingest 推。改完调 nebula_sources 体检。',
    }
  }

  /**
   * 注入账本快照：谁被注入过、什么时候、冷却表还有多少。
   * @param {string} [sessionId]
   */
  ledger(sessionId = '') {
    const stats = ledgerStats()
    if (!sessionId) return { stats }
    const book = readLedger(sessionId)
    return {
      stats,
      sessionId,
      seen: Object.keys(book.seen || {}).length,
      injected: (book.injected || []).length,
      recent: (book.injected || []).slice(-24),
      updatedAt: book.updatedAt || null,
    }
  }

  /**
   * 导出图谱：给人看 Markdown，给别的 AI 看 JSON。
   * 不导出正文（正文在节点详情里，避免一次吐几十万字）。
   * @param {{format?:'md'|'json', scope?:'all'|'ws', ws?:string, limit?:number}} [opts]
   */
  exportReport(opts = {}) {
    const mdCell = (v) => String(v ?? '').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
    const mdInline = (v) => String(v ?? '').replace(/\r?\n/g, ' ')
    const format = String(opts.format || 'md').toLowerCase()
    const limit = Math.max(10, Math.min(2000, Number(opts.limit) || 200))
    const g = this.graph
    if (!g) return { error: '星图还没建好' }

    // 范围导出：`all`，或 ws:<工作区> / project:<项目> / focus:<节点 id>。
    // 只影响这次导出，不改图、不写库。旧调用不传 scope 时行为与 all 完全一致。
    //
    // 1.8.0：拼错不再静默按 all 导出。之前 `scope=zzz:nope` 会得到整库报告，
    // 用户以为导的是某个工作区，实际把全部记忆写了出去——隐私上和契约上都不该这样。
    const rawScope = String(opts.scope || 'all').trim()
    const cut = rawScope.indexOf(':')
    const scopeKind = cut > 0 ? rawScope.slice(0, cut).toLowerCase() : 'all'
    const scopeValue = cut > 0 ? rawScope.slice(cut + 1) : ''
    if (!['md', 'json'].includes(format)) {
      return { error: `format 只支持 md 或 json，收到的是「${format}」` }
    }
    if (rawScope.toLowerCase() !== 'all') {
      if (cut <= 0) {
        return { error: `范围要写成 all、ws:<工作区>、project:<项目> 或 focus:<节点 id>，收到的是「${rawScope}」` }
      }
      if (!['ws', 'project', 'focus'].includes(scopeKind)) {
        return { error: `未知的范围类型「${scopeKind}」：只能是 ws / project / focus` }
      }
      if (!scopeValue.trim()) {
        return { error: `范围「${rawScope}」缺少取值，例如 ws:memory-universe` }
      }
    }
    let allowed = null
    if (scopeKind === 'ws' || scopeKind === 'project') {
      const want = scopeValue.trim().toLowerCase()
      allowed = new Set()
      for (const n of g.nodes) {
        const hit = scopeKind === 'ws'
          ? (String(n.ws || '').toLowerCase() === want || String(n.wsTitle || '').toLowerCase() === want || String(n.cluster || '').toLowerCase() === want)
          : splitProjects(n.project, this.isGlobalProject).some((name) => name.toLowerCase() === want)
        if (hit) allowed.add(n.i)
      }
      if (!allowed.size) return { error: `这个范围里没有记忆：${rawScope}` }
    } else if (scopeKind === 'focus') {
      const start = g.nodes.find((n) => n.id === scopeValue || n.uid === scopeValue || n.label === scopeValue)
      if (!start) return { error: `找不到这条记忆：${scopeValue}` }
      const hops = Math.max(1, Math.min(5, Number(opts.hops) || 2))
      const adj = new Map()
      for (const e of g.edges) {
        if (!adj.has(e.s)) adj.set(e.s, [])
        if (!adj.has(e.t)) adj.set(e.t, [])
        adj.get(e.s).push(e.t)
        adj.get(e.t).push(e.s)
      }
      allowed = new Set([start.i])
      let frontier = [start.i]
      for (let h = 0; h < hops; h++) {
        const next = []
        for (const i of frontier) {
          for (const j of adj.get(i) || []) {
            if (allowed.has(j)) continue
            allowed.add(j)
            next.push(j)
          }
        }
        frontier = next
        if (!frontier.length) break
      }
    }

    const idx = allowed ? g.nodes.filter((n) => allowed.has(n.i)) : g.nodes
    const byIndex = new Map(idx.map((n) => [n.i, n]))
    const scopedEdges = allowed ? g.edges.filter((e) => allowed.has(e.s) && allowed.has(e.t)) : g.edges
    const top = [...idx].sort((a, b) => (b.degree || 0) - (a.degree || 0)).slice(0, limit)
    const strong = [...scopedEdges].sort((a, b) => b.w - a.w).slice(0, Math.min(limit, 120))

    // 切片后按切片内的边重算度数，避免沿用全图的 degree 把「孤岛」写错。
    const degree = new Map()
    for (const e of scopedEdges) {
      degree.set(e.s, (degree.get(e.s) || 0) + 1)
      degree.set(e.t, (degree.get(e.t) || 0) + 1)
    }
    const orphans = idx.filter((n) => (allowed ? (degree.get(n.i) || 0) : n.degree) === 0)
    const rawById = new Map((this.nodes || []).map((n) => [n.id, n]))
    const keptIds = new Set(idx.map((n) => n.id))
    const keptUids = new Set(idx.map((n) => n.uid).filter(Boolean))
    const scopedSessions = allowed
      ? new Set((this.ledgers || []).filter((l) => (l.ids || []).some((id) => keptIds.has(id) || keptUids.has(id))).map((l) => l.sessionId)).size
      : g.stats.sessions
    const stats = allowed ? {
      ...g.stats,
      nodes: idx.length,
      edges: scopedEdges.length,
      workspaces: new Set(idx.map((n) => n.wsTitle)).size,
      sessions: scopedSessions,
      orphans: orphans.length,
      avgDegree: idx.length ? Math.round((2 * scopedEdges.length / idx.length) * 10) / 10 : 0,
    } : g.stats
    // 图可能是从盘上恢复的：老缓存不带 clusters，这里统一兜一层，
    // 免得导出报告在 .map 上崩掉（1.11.62 修）。
    const allClusters = Array.isArray(g.clusters) ? g.clusters : []
    const clusters = allowed
      ? allClusters.map((c) => {
          const members = (c.members || []).filter((i) => allowed.has(i))
          const workspaces = [...new Set(members.map((i) => g.nodes[i]?.ws).filter(Boolean))]
          return { ...c, members, size: members.length, workspaces }
        }).filter((c) => c.size > 0)
      : allClusters
    const scopeInfo = allowed ? { kind: scopeKind, value: scopeValue, nodes: idx.length, edges: scopedEdges.length } : { kind: 'all' }

    if (format === 'json') {
      return {
        generatedAt: Date.now(),
        scope: scopeInfo,
        stats,
        clusters: clusters.map((c) => ({ id: c.id, title: c.title || c.label, size: c.size, color: c.color })),
        nodes: top.map((n) => ({
          id: n.id,
          label: n.label,
          ws: n.wsTitle,
          level: n.level,
          provider: n.provider,
          importance: n.importance,
          degree: n.degree,
        })),
        edges: strong.map((e) => [byIndex.get(e.s)?.id, byIndex.get(e.t)?.id, Math.round(e.w * 1000) / 1000, e.type]),
        orphans: orphans.slice(0, 200).map((n) => ({ id: n.id, label: n.label, ws: n.wsTitle })),
      }
    }

    const stamp = new Date().toLocaleString('zh-CN', { hour12: false })
    const L = []
    L.push(`# 宏记忆 · 星图导出${allowed ? ' · ' + mdInline(rawScope) : ''} · ${stamp}`)
    L.push('')
    L.push(`节点 ${stats.nodes} · 连接 ${stats.edges} · 工作区 ${stats.workspaces} · 会话 ${stats.sessions} · 平均连接 ${stats.avgDegree}`)
    L.push('')
    L.push('## 工作区')
    L.push('')
    L.push('| 工作区 | 记忆 |')
    L.push('| --- | ---: |')
    for (const [ws, n] of Object.entries(stats.byWorkspace || {}).sort((a, b) => b[1] - a[1])) {
      L.push(`| ${mdCell(ws)} | ${n} |`)
    }
    L.push('')
    L.push('## 层级')
    L.push('')
    L.push('| 层级 | 记忆 |')
    L.push('| --- | ---: |')
    for (const [lv, n] of Object.entries(stats.byLevel || {}).sort((a, b) => b[1] - a[1])) {
      L.push(`| ${mdCell(lv)} | ${n} |`)
    }
    L.push('')
    L.push(`## 枢纽（连接最多的 ${top.length} 条）`)
    L.push('')
    top.forEach((n, i) => {
      L.push(`${i + 1}. 【${mdInline(n.level)}·${mdInline(n.wsTitle)}】${mdInline(clip(n.title || n.label, 80))} —— 连接 ${n.degree}`)
    })
    L.push('')
    L.push('## 最强关联')
    L.push('')
    for (const e of strong) {
      const a = byIndex.get(e.s)
      const b = byIndex.get(e.t)
      if (!a || !b) continue
      const why = (e.why || []).map((x) => x.label || x.k).filter(Boolean).slice(0, 2).join('；')
      L.push(`- ${mdInline(clip(a.title || a.label, 40))} ⇄ ${mdInline(clip(b.title || b.label, 40))} · w=${e.w.toFixed(2)} · ${mdInline(e.type)}${why ? ' · ' + mdInline(why) : ''}`)
    }
    L.push('')
    L.push(`## 孤岛（${orphans.length} 条）`)
    L.push('')
    for (const n of orphans.slice(0, 60)) L.push(`- 【${mdInline(n.level)}·${mdInline(n.wsTitle)}】${mdInline(clip(n.title || n.label, 70))}`)
    if (orphans.length > 60) L.push(`- …还有 ${orphans.length - 60} 条`)
    return { format: 'md', text: L.join('\n'), stats }
  }

  /**
   * 两个节点之间的最短证据链：回答「A 和 B 到底怎么连上的」。
   * 只走星图里已经算出来的边，不猜、不补；找不到就是找不到。
   * @param {string} a
   * @param {string} b
   * @param {{maxHops?:number}} [opts]
   */
  async path(a, b, opts = {}) {
    if (!this._findPath) await this.#loadOptionalModules()
    if (!this._findPath) return { found: false, error: '这个引擎版本还没带上路径搜索（等宿主重启后生效）' }
    const n = resolveIds(this.graph.nodes, [a, b])
    if (n.length < 2) return { found: false, error: '找不到这两个节点：' + a + ' / ' + b }
    const i = this.graph.nodes.indexOf(n[0])
    const j = this.graph.nodes.indexOf(n[1])
    if (i < 0 || j < 0) return { found: false, error: '节点不在当前星图里' }
    const res = this._findPath(this.graph, i, j, opts)
    if (!res || !res.found) {
      const e0 = this.graph.edges[0]
      return { found: false, debug: { i, j, nodes: this.graph.nodes.length, edges: this.graph.edges.length } }
    }
    const nodes = this.graph.nodes
    const field = (x) => ({
      id: x.id,
      label: x.label,
      level: x.level,
      ws: x.wsTitle,
      importance: x.importance,
      kind: x.kind,
    })
    return {
      found: res.found,
      hops: res.hops,
      score: Math.round(res.score * 1000) / 1000,
      nodes: res.ids.map((k) => field(nodes[k])),
      edges: res.edges.map((e) => ({
        a: nodes[e.s].id,
        b: nodes[e.t].id,
        w: e.w,
        t: e.type,
        why: Array.isArray(e.why) ? e.why.join(' · ') : e.why,
      })),
    }
  }

  /**
   * 人工连线。
   * @param {string} a
   * @param {string} b
   * @param {string} [note]
   */
  /**
   * 策展改动就地落到现在这张图上，不重建。
   *
   * 依据（dev/probe-curate-diff.mjs，冻结 now、同一份节点）：
   *   - 策展一条：全量重建**只多一条边**（w=1 / type=explicit / why 一条），是精确的；
   *   - 否掉一条：全量重建会消失 2 条、补上 3 条 —— 因为剪枝上限腾出空位，下一名候选顶上来了。
   *     这里只删那一条、**不补位**：用户要的是「这条别再连着」，不是「换一条给它」。
   *     下次 /refresh 重建时自然会补位，那时两者一致。
   *
   * 体检/卡片/真相这几个缓存的键都是来源签名，策展改不动来源签名，所以必须手动作废。
   */
  #nodeIndex(id) {
    const g = this.graph
    if (!g || !Array.isArray(g.nodes)) return -1
    const hit = g.nodes.find((n) => n.id === id)
    return hit ? hit.i : -1
  }

  /**
   * 建完图就把检索要用的词频表先在后台算好。
   *
   * 5 万条的记忆，第一次搜索要 1.3 秒，几乎全花在分词与数词频上——这件事跟用户什么时候
   * 想起要搜索没有关系，属于「反正都要算，不如趁没人等」。隔一拍再开工：刚建完图的那几个
   * 请求（首屏 /graph）不该跟它抢 CPU；期间要是又发起重建，graph 对象已经换了，这次预热
   * 自然作废（缓存以 graph 为键，WeakMap 不用手动清）。
   */
  // 写盘是「这次响应之外」的事：测试与探针要等它落定，就叫这个方法。
  cacheWriteDone() {
    return this._cachePromise || Promise.resolve(this.lastCache)
  }

  #schedulePrewarm(graph) {
    if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) return
    if (this._prewarmTimer) clearTimeout(this._prewarmTimer)
    this.lastPrewarm = { scheduled: true, done: false, ms: 0 }
    this._prewarmTimer = setTimeout(() => {
      this._prewarmTimer = null
      if (this.graph !== graph || this.building) {
        this.lastPrewarm = { scheduled: false, done: false, ms: 0, why: 'skipped' }
        return
      }
      const t0 = Date.now()
      ensureTokenCacheAsync(graph)
        .then(async () => {
          if (this.graph === graph) this.lastPrewarm = { scheduled: false, done: true, ms: Date.now() - t0 }
          // 接着把体检算好：这一步五万条要 2.3 秒，若等用户点开看板再算，
          // 那 2.3 秒正好落在他的等待里。失败不影响正确性——真要看得时候会自己再算。
          if (!this.hygieneWarm || this.graph !== graph) return
          if (this._hygiene && this._hygiene.sig === this.signature) return
          const h0 = Date.now()
          try {
            await this.hygieneAsync()
            if (this.graph === graph) this.lastHygieneWarm = { done: true, ms: Date.now() - h0 }
          } catch {
            if (this.graph === graph) this.lastHygieneWarm = { done: false, ms: Date.now() - h0, why: 'failed' }
          }
        })
        .catch(() => {
          // 预热失败不影响检索：真要查的时候 recallAsync 会自己再算一遍
          if (this.graph === graph) this.lastPrewarm = { scheduled: false, done: false, ms: Date.now() - t0, why: 'failed' }
        })
    }, this.prewarmDelayMs)
    if (typeof this._prewarmTimer.unref === 'function') this._prewarmTimer.unref()
  }

  /** 库的规模与它该带的提醒。看得懂的人不会被吓到，看不懂的人至少知道为什么慢。 */
  #scaleOf(graph) {
    const nodes = (graph.nodes || []).length
    const edges = (graph.edges || []).length
    return {
      nodes,
      edges,
      level: nodes >= this.largeLibraryNodes ? 'large' : 'ok',
      buildMs: this.lastBuildMs || 0,
      at: Date.now(),
    }
  }

  /** 给界面与探针看的告示清单（现在只有一条，但格式留好了）。 */
  #warnings() {
    const out = []
    const rec = storeRecovery()
    if (rec) {
      out.push({
        code: 'store-recovered',
        path: rec.path,
        movedTo: rec.movedTo,
        message: rec.movedTo
          ? '星图自己的小库（' + rec.path + '）上次打不开（' + rec.error + '），已经把坏文件挪到 ' + rec.movedTo + '，改用新建的空库：人工策展的连边与屏蔽记录需要重新做一遍。'
          : '星图自己的小库（' + rec.path + '）打不开（' + rec.error + '），而且挪不动旧文件，这次只能用内存里的空库：策展的连边与屏蔽记录都不会保存。',
      })
    }
    if (this.configError) {
      out.push({
        code: 'config-unreadable',
        message: 'sources.json 读不出来（' + this.configError + '）：配置里声明的来源这次没有接入，只剩内置来源与自动发现。',
      })
    }
    for (const w of this.storeWarnings || []) {
      if (w.code !== "truncated") continue
      out.push({
        code: "source-truncated",
        store: w.store,
        id: w.id,
        maxFiles: w.maxFiles,
        message: w.message,
      })
    }
    const sc = this.scale
    if (sc && sc.level === "large") {
      out.push({
        code: 'large-library',
        nodes: sc.nodes,
        buildMs: sc.buildMs,
        message: '这个库有 ' + sc.nodes + ' 条记忆，建图会很慢（最近一次 ' + Math.round(sc.buildMs / 1000) + ' 秒），建议按工作区拆库。',
      })
    }
    return out
  }

  /**
   * 边集合变了之后，把 stats 里的数字重算一遍（读盘摘边、策展连线、屏蔽都走这里）。
   *
   * 为什么需要它：`byType` 是嵌套对象，`restamp()` 里 `{ ...g.stats }` 只是浅拷贝，
   * 于是「按类型」那份计数一直停在建图那一刻 —— 屏蔽一条边之后，图例里各类型加起来
   * 比总边数多一条（1.11.65 修）。数字不能出现两个来源，所以统一在这里算。
   */
  #syncEdgeStats() {
    const g = this.graph
    if (!g || !Array.isArray(g.edges)) return
    const byType = {}
    for (const e of g.edges) {
      const key = e.type || 'other'
      byType[key] = (byType[key] || 0) + 1
    }
    if (g.stats) {
      if (this.graph.stats) this.graph.stats.edges = this.graph.edges.length
      g.stats.byType = byType
      g.stats.avgDegree = Math.round((g.edges.length * 2 * 100) / Math.max(1, g.nodes ? g.nodes.length : 1)) / 100
    }
  }

  #applyCurated(kind, aId, bId, note, opts = {}) {
    const g = this.graph
    if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) return
    const ia = this.#nodeIndex(aId)
    const ib = this.#nodeIndex(bId)
    if (ia < 0 || ib < 0 || ia === ib) return
    const s = Math.min(ia, ib)
    const t = Math.max(ia, ib)
    const at = g.edges.findIndex((e) => e.s === s && e.t === t)
    const restamp = () => {
      const na = g.nodes[s]
      const nb = g.nodes[t]
      this.#syncEdgeStats()
      this.#buildIndex()
      void na
      void nb
      this._hygiene = null
      this._cards = null
      this._truth = null
      this._pageCache = null
      // 来源签名里带了「人工连线」这一项（l<条数>:<最新 updatedAt>）。策展改的就是它，
      // 所以要顺手把签名重算一遍：否则下一次 /graph?refresh=1 会认为「来源变了」，
      // 把刚做好的就地改动再用一次全量重建覆盖掉——那就白改了。
      try {
        this.signature = this.computeSignature()
      } catch {
        /* 算不出来就保持原样，下一次 refresh 会自己重算 */
      }
    }
    const bump = (delta) => {
      for (const i of [s, t]) {
        const n = g.nodes[i]
        if (n) n.degree = Math.max(0, (n.degree || 0) + delta)
      }
    }
    if (kind === 'add') {
      // 这条边已经在图里（多半是系统自己按关键词/语义连上的）：不能就这么算了。
      // 以前这里只重算签名就返回 —— 主人点了「确认这两条是一件事」，界面上一点变化都没有；
      // 更糟的是接下来取消连线会把这条系统边一起摘掉（1.11.60）。
      // 现在的做法：把这条边就地升级成人工策展，原有证据留在 why 里，被顶掉的那份记进
      // _curatedAuto，取消连线时原样放回去。
      if (at >= 0) {
        const prev = g.edges[at]
        this._curatedAuto = this._curatedAuto || new Map()
        this._curatedAuto.set(s + '|' + t, prev)
        const keepWhy = Array.isArray(prev.why) ? prev.why : prev.why ? [String(prev.why)] : []
        g.edges[at] = {
          s,
          t,
          w: 1,
          type: 'explicit',
          why: [note ? '策展：' + note : '人工策展关联', ...keepWhy],
        }
        restamp()
        return
      }
      g.edges.push({
        s,
        t,
        w: 1,
        type: 'explicit',
        why: [note ? '策展：' + note : '人工策展关联'],
      })
      bump(1)
      restamp()
      return
    }
    if (at < 0) {
      // 图上本来就没有这条边：顺手把「系统原本那份」的记忆清掉，免得它日后复活
      if (opts.keepAuto) {
        this._curatedAuto = this._curatedAuto || new Map()
        this._curatedAuto.delete(s + '|' + t)
      }
      return
    }
    // 取消连线（不是屏蔽）：如果这条边原本是系统连的，只是被人工升级过，就把原来那份放回去。
    // 主人取消的是自己那根线，系统找到的关系不该跟着消失（1.11.60）。
    if (opts.keepAuto) {
      this._curatedAuto = this._curatedAuto || new Map()
      const key = s + '|' + t
      const auto = this._curatedAuto.get(key)
      this._curatedAuto.delete(key)
      if (auto) {
        g.edges[at] = auto
        restamp()
        return
      }
    }
    // 记住被删掉的这条：撤销屏蔽时能原样放回去，不用重算
    this._curatedGone = this._curatedGone || new Map()
    this._curatedGone.set(s + '|' + t, g.edges[at])
    g.edges.splice(at, 1)
    bump(-1)
    restamp()
  }

  /** 撤销屏蔽时把当初删掉的那条放回去（放不回去说明本来就没有这条边，交给重建）。 */
  #restoreCurated(aId, bId) {
    const g = this.graph
    if (!g || !Array.isArray(g.nodes) || !Array.isArray(g.edges)) return false
    const ia = this.#nodeIndex(aId)
    const ib = this.#nodeIndex(bId)
    if (ia < 0 || ib < 0) return false
    const s = Math.min(ia, ib)
    const t = Math.max(ia, ib)
    this._curatedGone = this._curatedGone || new Map()
    const edge = this._curatedGone.get(s + '|' + t)
    if (!edge) return false
    if (g.edges.some((e) => e.s === s && e.t === t)) return false
    g.edges.push(edge)
    this._curatedGone.delete(s + '|' + t)
    for (const i of [s, t]) {
      const n = g.nodes[i]
      if (n) n.degree = (n.degree || 0) + 1
    }
    const d = g.edges.length
    void d
    this.#syncEdgeStats()
    this._hygiene = null
    this._cards = null
    this._truth = null
    this._pageCache = null
    try {
      this.signature = this.computeSignature()
    } catch {
      /* 算不出来就保持原样 */
    }
    return true
  }

  link(a, b, note = '') {
    const n = resolveIds(this.graph.nodes, [a, b])
    if (n.length < 2) throw missingNodes(a, b)
    if (n[0].id === n[1].id) throw selfPair(n[0].id)
    addLink(n[0].id, n[1].id, note)
    this.#applyCurated('add', n[0].id, n[1].id, note)
    return { a: n[0].id, b: n[1].id, note }
  }

  /**
   * 解除人工连线。
   * @param {string} a
   * @param {string} b
   */
  unlink(a, b) {
    const n = resolveIds(this.graph.nodes, [a, b])
    if (n.length < 2) return false
    const ok = removeLink(n[0].id, n[1].id)
    if (ok) {
      // 屏蔽优先：被屏蔽的一对本来就不该挂在图上，这里不把系统原本那份放回去
      const muted = this.demo
        ? false
        : listMutes().some(
            (m) => (m.a === n[0].id && m.b === n[1].id) || (m.a === n[1].id && m.b === n[0].id),
          )
      this.#applyCurated('drop', n[0].id, n[1].id, '', muted ? {} : { keepAuto: true })
    }
    return ok
  }

  /**
   * 屏蔽一对节点之间的自动关联：重建星图时这条边不会再出现。
   * 这是「关联算错了」的正规出口 —— 不是一删了之，而是把这条推断记进黑名单。
   * @param {string} a
   * @param {string} b
   * @param {string} [note]
   */
  mute(a, b, note = '') {
    const n = resolveIds(this.graph.nodes, [a, b])
    if (n.length < 2) throw missingNodes(a, b)
    if (n[0].id === n[1].id) throw selfPair(n[0].id)
    addMute(n[0].id, n[1].id, note)
    this.#applyCurated('drop', n[0].id, n[1].id)
    // 计数要跟着变：muteCount 是图载荷里的诊断数字（界面另有一份来自 /mutes 的列表），
    // 以前它只在建图与读盘时写一次，屏蔽完还是旧数字，两边对不上（1.11.59）。
    this.graph.muteCount = this.mutes().length
    return { a: n[0].id, b: n[1].id, note }
  }

  /**
   * 取消屏蔽。
   * @param {string} a
   * @param {string} b
   */
  unmute(a, b) {
    const n = resolveIds(this.graph.nodes, [a, b])
    if (n.length < 2) return false
    const ok = removeMute(n[0].id, n[1].id)
    if (!ok) return false
    // 撤销屏蔽要「把这条关联还给我」：当初删掉的那条能原样放回就放回（毫秒级），
    // 放不回去（当时本来就没有这条边，或者屏蔽是在重建时生效的）才需要重算。
    if (!this.#restoreCurated(n[0].id, n[1].id)) this._needsRebuild = true
    this.graph.muteCount = this.mutes().length
    return true
  }

  /** 取走「这轮改动放不回去、必须重算」的标记（HTTP 层用完即清）。 */
  takeRebuildFlag() {
    const v = this._needsRebuild === true
    this._needsRebuild = false
    return v
  }

  /** 当前被屏蔽的关联对（UI 里要能看见、能撤销）。 */
  mutes() {
    return listMutes()
  }

  /** 记忆体检：把「越写越肥、两份打架、没人读、关系是凑的」查成一张清单。 */
  hygiene() {
    if (this._hygiene && this._hygiene.sig === this.signature) return this._hygiene.value
    let value
    try {
      // 体检要看正文，用原始节点（图节点只带 200 字预览）
      // 边是下标形状，必须把「下标 → id」一起交给体检，否则孤立/弱关系两格会被算成假数据
      // 建图时每条记忆已经分过一次词（graph.nodes[i].tokens）；体检再分一遍
      // 在 1 万条库上要多花一秒多。这里把 token 直接传过去复用。
      const tokensById = new Map(this.graph.nodes.map((n) => [n.id, n.tokens]))
      value = auditHygiene({
        nodes: this.nodes,
        edges: this.graph.edges,
        nodeIds: this.graph.nodes.map((n) => n.id),
        tokensById,
        isGlobalProject: this.isGlobalProject,
      })
    } catch (err) {
      value = { total: 0, counts: {}, items: {}, error: String(err && err.message) }
    }
    this._hygiene = { sig: this.signature, value }
    return value
  }

  /**
   * 记忆体检（异步版）：2 万条的库上要 2.9 秒（分词签名 1.1s + 重复检测 1.5s）。
   * 同步算等于把 HTTP 事件循环按住——在 DSH 里就是宿主自己的主界面卡住。
   * 这里分片算，每片之间让出事件循环；同一份图的并发调用共用一次计算。
   */
  async hygieneAsync() {
    if (this._hygiene && this._hygiene.sig === this.signature) return this._hygiene.value
    const sig = this.signature
    if (this._hygienePending && this._hygienePending.sig === sig) return this._hygienePending.promise
    const tokensById = new Map(this.graph.nodes.map((n) => [n.id, n.tokens]))
    const promise = auditHygieneAsync({
      nodes: this.nodes,
      edges: this.graph.edges,
      nodeIds: this.graph.nodes.map((n) => n.id),
      tokensById,
      isGlobalProject: this.isGlobalProject,
    })
      .then((value) => {
        if (this.signature === sig) this._hygiene = { sig, value }
        return value
      })
      .catch((err) => ({ total: 0, counts: {}, shown: {}, items: {}, error: String((err && err.message) || err) }))
      .finally(() => {
        if (this._hygienePending && this._hygienePending.promise === promise) this._hygienePending = null
      })
    this._hygienePending = { sig, promise }
    return promise
  }

  /** 概览的异步版：先分片把体检算好（算完进缓存），再组装同步部分。 */
  async overviewAsync(opts = {}) {
    await this.hygieneAsync()
    return this.overview(opts)
  }

  /**
   * 等那一笔缓存真的落盘。
   *
   * 建完图后缓存是「立刻开始写、但不挡返回」——服务跑着时没问题，可一次性命令
   * （--export / --share / --diagnose）建完就 process.exit，写盘那一半被掐掉，
   * 于是下一次启动又得把整张图重算一遍（20 万条要三十多秒）。退出前等它一下。
   * @param {number} [timeoutMs] 最多等多久，超时就先走（不让命令行卡住）
   */
  async flushCache(timeoutMs = 20000) {
    const pending = this._cachePromise
    if (!pending || typeof pending.then !== 'function') return this.lastCache || null
    let timer = null
    const guard = new Promise((resolve) => {
      timer = setTimeout(() => resolve(null), timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
    })
    try {
      return await Promise.race([pending.catch(() => null), guard])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /**
   * 项目卡片：每个工作区一张「交接卡」——现状 / 最近变更 / 下一步与卡点 / 代表记忆。
   *
   * 只做聚合，不判断谁对谁错：数字全部来自只读抽取，卡片是给「换会话接活」的人看的。
   */
  cards() {
    if (this._cards && this._cards.sig === this.signature) return this._cards.value
    const memories = this.nodes.filter((n) => n.level !== 'source')
    const degOf = new Map(this.graph.nodes.map((n) => [n.id, n.degree]))
    const hy = this.hygiene()
    const healthByWs = new Map()
    for (const [kind, list] of Object.entries((hy && hy.items) || {})) {
      for (const it of list || []) {
        const ws = it.ws
        if (!ws) continue
        const cur = healthByWs.get(ws) || {}
        cur[kind] = (cur[kind] || 0) + 1
        healthByWs.set(ws, cur)
      }
    }
    const byWs = new Map()
    for (const n of memories) {
      const ws = n.ws || 'unknown'
      let arr = byWs.get(ws)
      if (!arr) byWs.set(ws, (arr = []))
      arr.push(n)
    }
    const cards = []
    for (const [ws, list] of byWs) {
      const levels = {}
      for (const n of list) levels[n.level] = (levels[n.level] || 0) + 1
      const sessions = new Set(list.map((n) => n.sessionId).filter(Boolean)).size
      const projects = [...new Set(list.flatMap((n) => splitProjects(n.project, this.isGlobalProject)))]
        .filter((p) => !this.isGlobalProject(p))
        .slice(0, 4)
      const recent = list
        .slice()
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
        .slice(0, 3)
        .map((n) => ({
          id: n.id,
          label: clip(n.title || n.label, 42),
          level: n.level,
          status: n.status,
          at: n.updatedAt || n.createdAt || 0,
        }))
      // 下一步与卡点：project/todo 子类里还 active 的那几条
      const todos = list
        .filter((n) => n.level === 'project' && n.subcategory === 'todo' && n.status === 'active')
        .sort((a, b) => (b.importance || 0) - (a.importance || 0) || (b.updatedAt || 0) - (a.updatedAt || 0))
        .slice(0, 3)
        .map((n) => ({ id: n.id, label: clip(n.title || n.label, 72), importance: n.importance, goal: n.goal || '' }))
      const hubs = list
        .slice()
        .sort((a, b) => b.importance * 3 + (degOf.get(b.id) || 0) - (a.importance * 3 + (degOf.get(a.id) || 0)))
        .slice(0, 3)
        .map((n) => ({
          id: n.id,
          label: clip(n.title || n.label, 42),
          level: n.level,
          importance: n.importance,
          degree: degOf.get(n.id) || 0,
        }))
      const updatedAt = list.reduce((m, n) => Math.max(m, n.updatedAt || n.createdAt || 0), 0)
      cards.push({
        ws,
        title: list[0].wsTitle || ws,
        total: list.length,
        levels,
        sessions,
        projects,
        recent,
        todos,
        hubs,
        health: healthByWs.get(ws) || {},
        updatedAt,
      })
    }
    cards.sort((a, b) => b.total - a.total)
    const value = { generatedAt: Date.now(), cards }
    this._cards = { sig: this.signature, value }
    return value
  }

  /**
   * 单个项目的「可读画像」：只从 active 记忆现算，不写库、不调模型。
   *
   * 六段与宏记忆的 memory_project 画像同义：定位 / 最近 / 已实现 / 版本线 /
   * 待办 / 体检。星图这边只负责「按项目把已有节点排成一张能读的卡片」，
   * 每条都带 id，前端点一下就能回到那颗星。
   */
  projectProfile(name) {
    const project = String(name || '').trim()
    if (!project) return { project: '', total: 0, sections: [] }
    const list = this.nodes.filter(
      (n) => n.level !== 'source' && n.status === 'active' &&
        splitProjects(n.project, this.isGlobalProject).includes(project),
    )
    const at = (n) => Number(n.updatedAt || n.createdAt || 0)
    const byRecent = list.slice().sort((a, b) => at(b) - at(a))
    const row = (n) => ({
      id: n.id,
      label: clip(n.title || n.label || n.content || n.id, 64),
      level: n.level,
      subcategory: n.subcategory || '',
      at: at(n),
    })

    const overview = byRecent.find((n) => n.level === 'project' && n.subcategory === 'overview')
    // 没有 overview 时，最多退到最新一条 project 层记录；不要拿随便一条 fact/todo
    // 冒充“这个项目是做什么的”——那会把一张待办卡写成项目定位。
    const anchor = overview || byRecent.find((n) => n.level === 'project') || null
    const position = anchor
      ? {
          ...row(anchor),
          text: clip(String(anchor.content || anchor.title || '').replace(/\s+/g, ' ').trim(), 240),
        }
      : null

    const recent = byRecent.slice(0, 4).map(row)
    const done = byRecent
      .filter((n) => n.level === 'project' && (n.subcategory === 'structure' || n.subcategory === 'decisions'))
      .slice(0, 3)
      .map(row)
    const todos = byRecent
      .filter((n) => n.level === 'project' && n.subcategory === 'todo')
      .sort((a, b) => (b.importance || 0) - (a.importance || 0) || at(b) - at(a))
      .slice(0, 4)
      .map((n) => ({ ...row(n), importance: n.importance || 1, goal: n.goal || '' }))

    // 版本只认「标题/正文开头」或紧跟在发布词后面的三段号；「§4.0.3」章节号和
    // 「包版本仍 0.49.5」这类状态句不算一次发布。
    const versions = []
    const seen = new Set()
    for (const n of byRecent) {
      if (!['overview', 'decisions', 'ops'].includes(n.subcategory)) continue
      const text = `${n.title || ''}\n${n.content || ''}`
      const m = /(?:^|\n|发布|发版|版本|里程碑|升级|修复|release|bump)\s*[：:·-]?\s*(\d{1,3}\.\d{1,3}\.\d{1,3})\b/i.exec(text)
      if (!m || seen.has(m[1])) continue
      seen.add(m[1])
      versions.push({ version: m[1], id: n.id, label: row(n).label, at: at(n) })
      if (versions.length >= 4) break
    }

    // 决策 / 准则 / 原话 / 结构：都按「哪一段最常被人翻」排，各自独立成段，
    // 不再混进一个「已实现」里——混着放等于把五种问题答成一句话。
    const decisions = byRecent
      .filter((n) => n.level === 'project' && n.subcategory === 'decisions')
      .slice(0, 4)
      .map(row)
    const rules = byRecent
      .filter((n) => n.level === 'rules')
      .slice(0, 4)
      .map(row)
    const quotes = byRecent
      .filter((n) => n.level === 'project' && n.subcategory === 'quotes')
      .slice(0, 3)
      .map((n) => ({
        ...row(n),
        text: clip(String(n.content || n.title || '').replace(/\s+/g, ' ').trim(), 160),
      }))
    const structure = byRecent
      .filter((n) => n.level === 'project' && n.subcategory === 'structure')
      .slice(0, 3)
      .map(row)

    // 代表记忆＝连得最多、又不太廉价的几条。度数从当前图取，切片后不重算：
    // 这里是「这个项目里哪几条是枢纽」，不是孤岛统计，用全图度数才是对的。
    const degOf = new Map(((this.graph && this.graph.nodes) || []).map((n) => [n.id, n.degree || 0]))
    const hubs = list
      .slice()
      .sort(
        (a, b) =>
          (degOf.get(b.id) || 0) * (1 + (b.importance || 1) * 0.25) -
          (degOf.get(a.id) || 0) * (1 + (a.importance || 1) * 0.25),
      )
      .slice(0, 4)
      .map((n) => ({
        ...row(n),
        importance: n.importance || 1,
        degree: degOf.get(n.id) || 0,
      }))

    // 你与这个项目：user / rules / soul 层里正文提到项目名的条目。
    // 刻意用「提到名字」而不是语义判断——画像里宁可少列，也不替人认亲。
    const needle = project.toLowerCase()
    const persona = this.nodes
      .filter((n) => n.status === 'active' && ['user', 'rules', 'soul'].includes(n.level))
      .filter((n) => `${n.title || ''}\n${n.content || ''}\n${n.goal || ''}`.toLowerCase().includes(needle))
      .sort((a, b) => at(b) - at(a))
      .slice(0, 4)
      .map((n) => ({
        ...row(n),
        text: clip(String(n.content || n.title || '').replace(/\s+/g, ' ').trim(), 160),
      }))

    // 12 周写入节律：空柱是「没记」，不是「没做」——这句话要跟着图一起显示。
    const WEEK = 7 * 864e5
    const now = Date.now()
    const buckets = new Array(12).fill(0)
    for (const n of list) {
      const t = at(n)
      if (!t) continue
      const back = Math.floor((now - t) / WEEK)
      if (back >= 0 && back < 12) buckets[11 - back] += 1
    }
    const activity = buckets.map((count, i) => {
      const start = new Date(now - (11 - i) * WEEK)
      const mm = String(start.getMonth() + 1).padStart(2, '0')
      const dd = String(start.getDate()).padStart(2, '0')
      return { week: `${mm}-${dd}`, count }
    })

    const levels = {}
    for (const n of list) levels[n.level] = (levels[n.level] || 0) + 1
    return {
      project,
      total: list.length,
      updatedAt: list.reduce((m, n) => Math.max(m, at(n)), 0),
      position,
      recent,
      done,
      versions,
      todos,
      decisions,
      rules,
      quotes,
      structure,
      hubs,
      persona,
      activity,
      health: { total: list.length, levels, groups: Object.keys(levels).length },
    }
  }

  /**
   * 单一真源清单：把「声明过自己是权威」的记忆挑出来。
   *
   * 只看正文里明确写了「以…为准 / 单一真源 / 唯一权威 / 以此为准 / 权威版本」的，
   * 不做语义猜测——宁可少列，也不给一堆要你判断的假冲突。
   */
  truthSources() {
    if (this._truth && this._truth.sig === this.signature) return this._truth.value
    const RE = /(以.{0,12}为准|单一真源|唯一权威|以此为准|权威版本|以这条为准|source of truth)/i
    const byProject = new Map()
    for (const n of this.nodes) {
      if (n.level === 'source') continue
      if (!RE.test(n.content || '')) continue
      const primary = typeof n.projectPrimary === 'string' && !this.isGlobalProject(n.projectPrimary) ? n.projectPrimary.trim() : ''
      const project = primary || splitProjects(n.project, this.isGlobalProject).find((name) => !this.isGlobalProject(name)) || ''
      const key = project || n.wsTitle || n.ws
      let arr = byProject.get(key)
      if (!arr) byProject.set(key, (arr = []))
      arr.push({ id: n.id, label: clip(n.title || n.label, 56), ws: n.wsTitle, level: n.level, importance: n.importance })
    }
    const groups = [...byProject.entries()]
      .map(([project, items]) => ({ project, items }))
      .sort((a, b) => b.items.length - a.items.length)
    const value = { total: groups.reduce((s, g) => s + g.items.length, 0), groups }
    this._truth = { sig: this.signature, value }
    return value
  }

  /**
   * 重要度建议：只给「建议」，不改别人的库。
   *
   * 依据三条可解释信号：被读过（hits）、连了几条（degree）、写了多久没人碰（age）。
   */
  suggestImportance() {
    const now = Date.now()
    const out = new Map()
    for (const n of this.graph.nodes) {
      if (n.level === 'source') continue
      const cur = n.importance || 1
      const reasons = []
      let d = 0
      if (n.hits > 0) {
        d += 1
        reasons.push('被读过 ' + n.hits + ' 次')
      }
      if (n.degree >= 14) {
        d += 1
        reasons.push('连了 ' + n.degree + ' 条')
      } else if (n.degree <= 1) {
        d -= 1
        reasons.push('只连了 ' + n.degree + ' 条')
      }
      const days = (now - (n.createdAt || now)) / 86400000
      if (n.hits === 0 && days > 45) {
        d -= 1
        reasons.push('写了 ' + Math.round(days) + ' 天没人读')
      }
      const next = Math.max(1, Math.min(4, cur + Math.sign(d) * Math.min(2, Math.abs(d))))
      if (next !== cur) out.set(n.id, { from: cur, to: next, why: reasons.join('，') })
    }
    return out
  }

  /** 外部记忆源探测：能读就读，读不到就说读不到（不假装有数据）。 */
  externals() {
    const home = dshHome()
    const user = process.env.USERPROFILE || ''
    const items = []
    const cfg = join(user, '.hindsight', 'coding-agent.json')
    items.push({
      id: 'hindsight',
      name: 'Hindsight',
      ok: existsSync(cfg),
      note: existsSync(cfg) ? '检测到本地配置，知识页可作为来源节点' : '没有本地 token / 知识页，暂时读不到',
    })
    const ovDir = join(user, '.openviking')
    let pending = 0
    try {
      pending = existsSync(join(ovDir, 'pending')) ? readdirSync(join(ovDir, 'pending')).length : 0
    } catch {}
    items.push({
      id: 'openviking',
      name: 'OpenViking',
      ok: false,
      note: pending ? '只有待上传队列（' + pending + ' 条），没有可查记忆库' : '没有可查记忆库',
    })
    items.push({
      id: 'meow',
      name: 'meow-memory',
      ok: (this.stores || []).length > 0,
      note: (this.stores || []).length + ' 个工作区记忆库，只读',
    })
    return { items, home }
  }

  /** 星图概览（给 AI 用的极简摘要）。 */
  overview(opts = {}) {
    // opts.hygiene === false：不算体检（调用方自己算，或已经有切片专用的那份）。
    // 2 万条的体检要 3 秒，任何「只要个底稿」的地方都不该顺手把它算出来。
    // 1.11.46：opts.hygiene === 'cached' —— 有缓存就用，没有就先给别的并标 pending。
    // 20 万条的体检要 12.9 秒，让「打开面板」等它，等于一开就假死。
    const cachedOnly = opts.hygiene === 'cached'
    const cachedHygiene = cachedOnly && this._hygiene && this._hygiene.sig === this.signature ? this._hygiene.value : null
    const s = this.graph.stats
    const top = this.graph.nodes
      .slice()
      .sort((a, b) => b.degree * (1 + b.importance * 0.25) - a.degree * (1 + a.importance * 0.25))
      .slice(0, hubSlots(opts.hubs))
      .map((n) => ({ id: n.id, label: n.label, ws: n.wsTitle, level: n.level, degree: n.degree, importance: n.importance }))
    return {
      stats: s,
      workspaces: Object.entries(s.byWorkspace || {}).map(([name, count]) => ({ name, count })),
      levels: s.byLevel || {},
      edgeTypes: s.byType || {},
      clusters: (this.graph.clusters || []).slice(0, 8).map((c) => ({ label: c.label, size: c.size, workspaces: c.workspaces })),
      hubs: top,
      sources: this.graph.sources || [],
      // 规模与提醒：库大到影响体验时，机器可读的一句话说清「慢是正常的、为什么」
      scale: this.scale || null,
      warnings: this.#warnings(),
      // 读不动的库要有一个机器可读的清单：界面那条常驻横幅、导出的快照横幅
      // 都从这里来。以前只有每个 source 上的 error 字段，于是「图上少了一个库」
      // 只有翻到「记忆来源」面板里才看得见。
      readErrors: (this.graph.sources || [])
        .filter((s) => s.error)
        .map((s) => ({
          key: s.key,
          title: s.title || s.key,
          path: s.path || s.db || '',
          error: s.error,
        })),
      inventory: {
        plugins: (this.inventory.plugins || []).length,
        skills: (this.inventory.skills || []).length,
        mcp: (this.inventory.mcp || []).length,
        // 谁在记记忆：名字里带这些词的插件，多半就是记忆/上下文类
        // （排除 @deepseek-ai/* 框架包——"deepseek" 里也含 "seek"，会误伤）
        memoryPlugins: (this.inventory.plugins || [])
          .filter((p) => !/^@deepseek-ai\//i.test(p.name))
          .filter((p) => /memory|memewiki|hindsight|openviking|seekmemory|context|recall|billion|mind/i.test(p.name))
          .map((p) => p.name),
        mcpNames: (this.inventory.mcp || []).map((m) => m.name).slice(0, 8),
      },
      builtAt: this.graph.builtAt,
      buildMs: this.lastBuildMs,
      cacheAgeMs: this.cacheAgeMs || 0,
      lastError: this.lastError,
      lastSignature: this.signature.slice(0, 120),
      dbPath: this.demo ? '' : join(nebulaHome(), 'nebula.db'),
      lastBuiltAt: this.demo ? '' : getMeta('lastBuiltAt', ''),
      hygiene: cachedOnly ? cachedHygiene : opts.hygiene === false ? null : this.hygiene(),
      // cards 里的 health 也是从体检推出来的：opts.hygiene === false 时不能顺手再算一遍，
      // 否则「不算体检」就成了一句空话（5 万条的库上这里要 7 秒）。
      cards: cachedOnly ? (cachedHygiene ? this.cards() : null) : opts.hygiene === false ? null : this.cards(),
      // 体检还没算出来：先把其余部分给出去，界面自己去 /hygiene 取这一份。
      // 说清楚「在算」而不是「没有问题」——空清单会被读成「库很干净」。
      hygienePending: cachedOnly && !cachedHygiene,
      truth: this.truthSources(),
      externals: this.externals(),
    }
  }
}

/** 读一个文件的前 N 字节（给调试用）。 */
export function head(file, n = 400) {
  try {
    return readFileSync(file, 'utf8').slice(0, n)
  } catch {
    return ''
  }
}
