/**
 * dsh-macro-memory —— 记忆总成插件。
 *
 * 定位：一个插件顶替 meow-memory（跨会话记忆条目）+ dsh-memory-nebula（记忆星图），
 *       对外只暴露 8 个统一的 memory_* 工具与一段最小注入；
 *       两个原插件在这里是「引擎」，不是并列的插件 —— 它们的工具与注入都被融合层接管重组。
 *
 * 结构：
 *   lib/index.js           本文件，唯一的插件入口（含宿主设置页要的 Config）
 *   lib/macro/bridge.js    接管两个子插件的 ctx（工具/注入进不下宿主，其余透传）
 *   lib/macro/tools.js     8 个统一工具（复用子插件自己的写路径，不重写记忆逻辑）
 *   lib/macro/prompt.js    L0 常驻注入 + L2 按需完整手册
 *   lib/macro/cost.js      成本账本 $DSH_HOME/macro-memory/cost.jsonl
 *   lib/client.js          前端（由 build.mjs 从两个子插件的 web bundle 拼出）
 */
import z from '@deepseek-ai/schemastery'
import * as Meow from '../vendor/meow-memory/lib/index.js'
import * as Nebula from '../vendor/dsh-memory-nebula/lib/index.js'
import { brandText, withNameHints } from './macro/brand.js'
import { createBridge, errText, wrapPlugin } from './macro/bridge.js'
import { GUIDE_MAX_CHARS, GUIDE_NAME, GUIDE_ORDER, GUIDE_TEXT, clampGuide, guideBudget } from './macro/prompt.js'
import { AMBIENT_MAX_CHARS, AMBIENT_NAME, ambientAllowed, createAmbient } from './macro/ambient.js'
import { createAliasTools, createUnifiedTools } from './macro/tools.js'
// [rerank 0.21.0 · F56] 重排通道：引擎侧只认一个 provider，模型/运行时/缓存全在这一层。
import { createRerank } from './rerank/provider.js'
import { PROJECT_MAX_CHARS } from './macro/defs/project.js'
import { withCost } from './macro/cost.js'
import { installLedgerRoute } from './macro/ledgerroute.js'
// [0.28.1] 崩溃面包屑：宿主被 int3/AV 直接带走时，至少留下「死前在干什么、进程多大」。
// 12-02 取证的教训：desktop 的内存采样器完全不覆盖宿主进程，连 RSS 曲线都没有。
import { makeBreadcrumbs } from './core/breadcrumb.js'
// [0.30.0] 中文稠密模型按需下载：引擎只会「找目录」，缺了就一直退词法（中文白丢 7.5pp）。
import { denseModelReady, provisionDense } from './dense/provision.js'
import {
  NEIGHBOR_DEFAULT_CHARS,
  NEIGHBOR_DEFAULT_MAX,
  NEIGHBOR_MIN_SCORE,
  NEIGHBOR_SOLO_EDGE_SCORE,
  NEIGHBOR_SUSPECT_TURNS,
  NEIGHBOR_TURN_MAX_CHARS,
  createNeighborInjector,
} from './macro/neighbor.js'
import { createSnapshotGuard } from './macro/snapshot.js'
import { createExperienceInbox } from './macro/experience-inbox.js'
import { visibilityFor } from './macro/visibility.js'

export const name = 'macro-memory'
export const version = '0.79.1'
export const inject = ['tools']

/** [0.25.0] 中文权重：`''`/非法值 → null（跟随 `rerankWeight`），其余按数字解析。 */
export function parseCjkWeight(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  const s = String(v ?? '').trim()
  if (s === '') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** 融合层自己的默认值；配置里可写在顶层，也可写在 macro: 段下。 */
export const MACRO_DEFAULTS = {
  /** 是否额外注册子插件原名工具（nebula_* / memory_find_similar / memory_home），默认关闭。 */
  compatAliases: false,
  /** L0 常驻注入的字符上限。 */
  guideMaxChars: GUIDE_MAX_CHARS,
  /**
   * L0.5「现状快照」（0.53.0）：on = 每轮在**消息尾部**带一段库里现状（多少条、哪些层、
   * 你的规矩、项目），off = 一个字不出现。默认 on——它是「本会话第一句话就知道库里有啥」的
   * 唯一出口；420 字的上限保证它再怎么涨也只是一句话的钱。
   */
  ambient: true,
  /** 现状快照的字符上限；0 = 关掉（等价于 ambient: off）。 */
  ambientMaxChars: AMBIENT_MAX_CHARS,
  /**
   * `memory_project` 一次回执的字符上限（0.6.63）：超过它就给「目录 + 每条首句」的压缩视图
   * （每条都留 id / 层 / 首句，要全文用 memory_read）。0 = 不限（原样全量、逐字节等同 0.6.62）。
   * 为什么默认 3000 而不是 0：真库读数（cost.jsonl）这个工具平均一次 11,581 字，是全部工具里
   * 最大的一支——而调用方多数只是想知道「有没有这条、在哪一组」。小项目（回执本来就短）
   * 一个字节都不动，压缩只在「原样超过上限」时发生。
   */
  projectMaxChars: PROJECT_MAX_CHARS,
  /** 统一工具等子插件装配完成的最长时间（毫秒）。 */
  toolWaitMs: 30000,
  /** 读路径补连线的节流窗口（毫秒）；0 表示每次都补。 */
  flushThrottleMs: 30000,
  /** 每轮自动带一次星图邻域（0.2.145）：关掉就退回「模型自己不查就没有」。 */
  neighborInject: true,
  /** 一次最多带几条邻居。 */
  neighborMax: NEIGHBOR_DEFAULT_MAX,
  /** 邻域注入那一块最多多少字符。 */
  neighborChars: NEIGHBOR_DEFAULT_CHARS,
  /** 邻域强度下限（0.6.40）：低于它的邻居不注入（沾一个词的噪声比空着更糟）。 */
  neighborMinScore: NEIGHBOR_MIN_SCORE,
  /**
   * 错边观察账的窗口（0.6.54）：同一跳邻居连着这么多轮被标「未沾词」、模型又没动手断，
   * 就先不带它（图不动、账留着、尾注照给 mute 命令）；0 = 关掉这一层，退回「标了照带」。
   */
  neighborSuspectTurns: NEIGHBOR_SUSPECT_TURNS,
  /**
   * 边缘单条的强度线（0.6.62）：一块里只剩一条邻居、强度又低于它，就按「边缘线索」处理——
   * 带一轮、休一轮（0.6.43 的账本已经保证同一条不会重复带，所以省下的是「新来的弱邻居」）。
   * 0 = 关掉这条规矩，退回 0.6.61「每轮都带」。
   */
  neighborSoloEdge: NEIGHBOR_SOLO_EDGE_SCORE,
  /**
   * 一轮里长期记忆注入的**总**字数上限（0.6.55）：命中注入先花，邻域只花剩下的；
   * 余额不够开一块邻域就这一轮一条都不带。0 = 不限（默认，逐位等同 0.6.54）。
   * 与 injectMaxChars（只管命中那一段）不是一回事——这个是「每轮一共允许多少」。
   */
  injectTurnMaxChars: NEIGHBOR_TURN_MAX_CHARS,
  /**
   * 注入增益账（0.58.0）：on = `memory_admin(action="inject")` 末尾多一段「这几百字换回了什么」，
   * 用库里的 `read_count` 与日志里的注入时基线（`picks=` 第四段 rc0）做差。
   * off = 一个字不出现（默认）。**账本身照记**（引擎无条件写 rc0）：先记后开，
   * 否则打开的那一天永远缺基线——这也是它默认 off 却仍然值得先落地的原因。
   */
  injectLeverage: false,
  /** 增益账的统计窗口（最近多少轮注入）：1–2000，默认 200（一轮 8 条次，200 轮够看出趋势）。 */
  injectLeverageWindow: 200,
  /**
   * 查询分解（0.4.0 P1 / PLAN-0.4 §5 P1）：off = 一个字都不变；conservative = 原榜不动，
   * 只在并列/多问号句子上多查一遍，按空位补几条。写别的值（含大小写写错）一律当 off。
   *
   * [0.26.0] 出厂值 off → conservative。改的依据不是「它能用」，而是 probe-mq 的九条里
   * 那三条会说人话的读数：20 题双实体句命中率 0.900→1.000、MRR 0.757→0.771、救回 2 题，
   * 而 MQ6 的 gold 四档（44/44/14/9 题）逐题名次**一条没动**（append-only 保证），
   * 延迟 p50 +0.9ms、只在真的切开时才多查。开着它，用户问「A 和 B 有什么区别」才不会
   * 只拿到 A 那一半；关掉仍是一行配置（`multiQuery: "off"`）逐位回到旧行为。
   */
  multiQuery: 'conservative',
  /**
   * 长条目读时摘要（0.50.0 · F13）：on = `memory_search` 里超过 400 字的条目给 60–100 字摘要，
   * 并标 `abstracted`；全文仍走 `memory_read`。off = 逐位回到按 `content_max` 截断的旧回执。
   * 只在读出口生效，不落库、不改排序；短条目一个字节都不动。
   */
  abstract: true,
  /**
   * 写入端巩固（0.4.0 P2 / PLAN-0.4 §5 P2）：off = 一个字都不变；suggest = 三条件成立时
   * 在写入回执尾部贴一段「巩固材料」，**一个字不往库里写**；write = 才自动落那条摘要。
   * 默认 write：主人 2026-12-13 的判据是「合并任务模型默认应该是自动」——功能存在但默认不动手，
   * 用户会当成没实现。写别的值（只认这三个词加 auto 别名，大小写与前后空格不敏感）一律当 off。
   * [local-patch 2026-12-13 P162]
   */
  consolidate: 'write',
  /**
   * 写入端自动取代（0.4.0 P3 / PLAN-0.4 §5 P3）：off = 连检索那一枪都不打；suggest = 认出「库里那条
   * 是同一件事的旧说法」只在回执里给建议，**一个字不动库**；apply = 真把那几条标 stale。
   * 默认 apply（同上：默认要自动）。只认这三个词加 auto 别名，写别的值一律当 off：这个开关会改
   * 别人记忆的状态，配错必须退到最保守那一档。[local-patch 2026-12-13 P162]
   */
  autoSupersede: 'apply',
  /**
   * 写入端 salience 自检（0.9.3 · W7 / F19）：on = 正文 ≥200 字的条目写完，在回执**末尾**多一句
   * 「这是结论还是过程？」；off = 一个字不出现。默认 on——它是这句计划里唯一零成本的出口
   * （不花 key、不动库、不判断，只把「这条预测未来会不会用到」还给写的人）。
   * 为什么不做成「只记失败」那类硬规则：Anthropic 实测那样会把记忆增益打成负值（Opus 5 −0.234）。
   * 只认 on / off，写别的值一律当 off：文案开关配错必须安静，不能变成每次写入都多一段话。
   */
  salienceHint: 'on',
  /**
   * 主题页 wiki-lite（0.15.0 · W8 / F20）：on = 检索回执在命中条目前面多一段「这几条同属一页」
   * 的导航；off = 一个字不出现，回执与 0.9.3 逐字节相同。
   *
   * 为什么默认关：页是**算出来的**（每次从库里实时聚，不落盘、不建表），聚一次要读全库
   * 七个 level 的 keywords 与 project——库大了这活不便宜，而它的收益只在「同一个大主题下
   * 攒了很多条」时才明显。默认关 = 老库一个字节都不多读，想用的人自己开。
   * 只认 on / off，写别的值一律当 off：开关配错必须安静。
   */
  topicPages: 'off',
  /**
   * dream 收尾自动修死链（0.51.11 · W7 / F18）：on = 每次 memory_dream 正常返回后，
   * 若待补队列里还有条目，自动跑一次与 memory_link(action="fixDebt") 相同的二次 pass；
   * off = 一个字不做，dream 回执与 0.51.10 相同。
   *
   * 为什么默认关：修队列会改用户的连线，dream 本身已经写库；两件写操作叠在一起，
   * 出问题时必须能一眼退回「只整理、不修图」。队列为空时不会白跑，也不额外读星图。
   * 只认 on / off，写别的值一律当关。
   */
  relinkPass: 'off',
  /**
   * 项目名归一（0.61.0）：on = `memory_dream` 在整理后按别名表把可证明同一项目的写法并到
   * 一个 project 上；off = 只整理记忆，不动 project。
   *
   * 默认 on：变体不并，下一次写入、查询和画像还会各走各的；但改 project 是写操作，所以
   * dream 会先存库快照，失败就整段不动。只认 on / off，写别的值一律当 on（保持默认行为）。
   */
  projectRepair: 'on',
  /**
   * 高频问句预计算页（0.51.12 · W6 / F15）：on = 同一本地检索问句 30 天内问满 3 次后，
   * 下一次直接返回缓存并标 `cached`；命中条目更新/归档或 dream 封存一轮就失效。
   * off = 不读不写缓存文件，检索路径与 0.51.11 相同。
   *
   * 为什么默认关：它会把「命中序列」复制到第二个文件；默认关 = 不想要这份副本的人
   * 一个字节都不多写。只认 on / off，写别的值一律当关。
   */
  precomputed: 'off',
  /**
   * 证据计数（0.19.0 · W5 / F14）：on = 融合榜每条命中行尾多一个 ` · 证据 N`（这条记忆在星图里
   * 连着几条别的记忆，0 也照印——「这条还孤立着」本身是信息）；off = 一个字不出现。
   *
   * 默认 on 的理由：它只在**融合榜**（本地 + 星图两路都算出结果）里出现，那一路本来就已经
   * 连过星图；多出来的成本是一次批量 `nebula_stats(ids=[…])`（一次往返，不是每条一发），
   * 收益是读者能分清「这条被两路捞到、而且跟别的东西连着三条」与「孤零零一条」——
   * 前者多半是主干知识，后者多半是刚写下的碎片。
   *
   * 取不到就**不印**：星图没接上时印 0 等于说「它没有连接」，而实际是「这次没算」。
   */
  evidenceCount: true,
  // P565：默认由 AI 用记忆工具自行判断；关键词采集仅保留为显式 opt-in。
  experienceInbox: 'off',
  /**
   * 新鲜度过期（0.49.0 · W6 / F9）：on = 写入/更新时接受 `expires_hint`，读侧与检索尾部提醒
   * 「这条写着何时到期 / 已过期几天」，过期条在融合榜里往后压但**不删除**；off = 旁表不读不写，
   * 回执逐字退回 0.48。
   */
  expiry: true,
  /**
   * 重排通道（0.21.0 · F56）：on = 取回后用 cross-encoder 给候选逐对打分，默认开。
   *
   * 为什么默认开：LoCoMo 1,531 题实测 hit@1 0.4801 → 0.4990（+1.89pp，McNemar p=0.0029）、
   * hit@5 0.7368 → 0.7799；代价是**按需**的——模型 33MB 第一次用到才下，只给最多 100 条
   * 候选打分（不做全库编码），运行时（onnxruntime-node）没装就安静退回词法。
   * 想彻底关掉：`rerank: false`（关掉后与 0.20.0 逐位相同，probe-rerank R1 守着）。
   */
  rerank: true,
  /** 重排加成的强度：`score += w · maxScore · minmax(logit)`。默认 0.8；12 层模型下 0.5~1.2 是平台区（见 F57 记录）。 */
  rerankWeight: 0.8,
  /**
   * [0.24.9] 中文/多语种重排模型的目录（`bge-reranker-base`，约 279MB）。
   * 默认空串 = 按「库目录旁 / 用户级共享缓存」自己找；**不会自动下载**（比英文那个大一倍多）。
   * 目录备好才用：中文问句走它，没备好就照旧只走词法与稠密（回执报 `cjk`）。
   */
  rerankCjkModelDir: '',
  /**
   * [0.25.0] 中文问句的融合权重，字符串形式（`''` = 跟随 `rerankWeight`，默认 `'1.3'`）。
   * 中文 LoCoMo 1,531 题实测：w=0.6 → hit@1 0.4435；0.8 → 0.4644；1.0 → 0.4781；1.3 → 0.4827；3.0 → 0.4827。
   * 英文那套 0.8 在中文上偏软，取 1.3（平台区左端，MRR 也最高 0.5913）。
   * 用 string 不用 number：宿主设置页要「默认值 / 用户值」两栏分开落盘，且 `''` 要能表达「跟随」。
   */
  rerankCjkWeight: '1.3',
  /**
   * [0.25.2] 中文只给词法前 N 条打 CE 分（0 = 吃满引擎的 100 条）。
   * 中文模型一对约 11ms，40 条约 0.44s。产品口径（`--rank-all`：先排全库、CE 打前 N 条、最后才裁 20）
   * 1,531 题、w=1.3：池 20/24/30/40/60 → hit@20 0.8184 / 0.8334 / 0.8393 / 0.8491 / 0.8602、
   * MRR 0.5929 / 0.5952 / 0.5968 / 0.5998 / 0.6004。40→60 只 +1.11pp 却多 0.22s，40 与英文同值。
   * 0.25.0 记的「池深逐位相同」是空比（bench 先裁 k=20），见 docs/BENCH-ZH.md §10。
   */
  rerankCjkPool: 40,
  /**
   * [0.25.2] 非中文（英文）只给词法前 N 条打 CE 分（0 = 吃满引擎的 100 条）。
   * 0.25.1 记的「池 20 与 100 逐位相同」是口径错误：当时候选只有 20 条，池再深也无处可打。
   * 0.25.2 用 `--rank-all` 复量（1,531 题，w=0.8）：池 20 → hit@1 0.5284 / hit@20 0.8707 / MRR 0.6473；
   * 40 → 0.5304 / 0.8896 / 0.6509；60 → 0.5310 / 0.8988 / 0.6527。40 之后每条 +0.05s 换不到 0.5pp，取 40。
   * 延迟一对约 5.5ms，40 条约 0.22s。设 0 恢复 0.25.0 行为（吃满 100 条，约 1.1s）。
   */
  rerankPool: 40,
  /**
   * [0.37.0 · PLAN-SECURITY §4.2 / L1] 读取出口脱敏：`off` / `mark` / `mask`，默认 **off**。
   *
   * 在 `bridge.call()` 的唯一出口，把「确认形态」的密钥换成 `[redacted:kind:tail4]`，
   * 只作用于内容出口（`CONTENT_TOOLS` 那 9 个），不动写库、不动导出、不动 CLI。
   *
   * 为什么默认关：它会改**用户自己存的原文**在回执里的样子——打码之后认不出是哪条、
   * 也没法从回执还原。这是取舍，不是 bug；想收口的人自己开，别替所有人决定。
   * 挡不住什么（方案 §4.2 已写明）：写入前的裸密钥、`export`/`snapshot` 产物、
   * CLI 直读库文件、被截断的 key、base64 套娃、自然语言里的口令。
   * 只认这三个词，写别的值一律当 off：安全开关配错必须退到「不假装安全」那一档。
   */
  redactMode: 'off',
}

const MACRO_KEYS = [
  'compatAliases',
  'guideMaxChars',
  'ambient',
  'ambientMaxChars',
  'projectMaxChars',
  'toolWaitMs',
  'flushThrottleMs',
  'neighborInject',
  'neighborMax',
  'neighborChars',
  'neighborMinScore',
  'neighborSuspectTurns',
  'neighborSoloEdge',
  'injectTurnMaxChars',
  'injectLeverage',
  'injectLeverageWindow',
  'multiQuery',
  'abstract',
  'consolidate',
  'autoSupersede',
  'salienceHint',
  'topicPages',
  'relinkPass',
  'projectRepair',
  'precomputed',
  'evidenceCount',
  'experienceInbox',
  'expiry',
  'rerank',
  'rerankWeight',
  'rerankCjkModelDir',
  'rerankCjkWeight',
  'rerankCjkPool',
  'rerankPool',
  'redactMode',
]

/** 宿主设置页写入后的去抖窗口（毫秒）：连点几下只重建一次工具面。 */
const VOLATILE_DEBOUNCE_MS = 150

/** cosmokit 的 volatile 写入协议符号（跨 ESM/CJS 副本也认得）。 */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

/** 这个值是不是 cosmokit 的 volatile 引用。 */
export function isVolatileRef(value) {
  return typeof value === 'object' && value !== null && VOLATILE_WRITE in value
}

/**
 * 把配置读成普通对象：宿主传进来的可能是 volatile 引用（写入后原地更新），
 * 也可能是测试/旧路径给的普通对象。引用逐层解包，最多 8 层，防自引用打转。
 */
export function readConfigRoot(value) {
  let current = value
  for (let depth = 0; depth < 8; depth += 1) {
    if (!isVolatileRef(current) || typeof current.get !== 'function') break
    const next = current.get()
    if (next === current) break
    current = next
  }
  return current !== null && typeof current === 'object' ? current : {}
}

/** meow 自己声明的字段（带默认值与校验）——设置页要靠它们在「默认值 / 用户值」两栏之间显示。 */
const MEOW_FIELDS = Meow.Config !== undefined && Meow.Config.dict !== undefined ? Meow.Config.dict : {}
const MEOW_KEYS = Object.keys(MEOW_FIELDS)

/**
 * [macro-fusion 0.2.79] 宿主设置页只认「声明在 Config 里、且路径落在 volatile 节点下」的键：
 *   1) 不导出 Config → describe() 里没有这个条目 → 设置页永远是「当前连接不支持设置写入」；
 *   2) 导出了但没声明的键 → 每次写入都被宿主的 strip() 剃掉（profile 里的 meow / nebula 会整段消失）；
 *   3) 根 volatile + 子字段 volatile 不能共存（schemastery 会报 "volatile fields require a fixed
 *      object path without an enclosing volatile field"），所以跟 meow 一样：根 volatile、子字段普通。
 * 平铺到根而不是塞进 meow: 段，是因为设置页的写入只支持顶层字段名（path:[field]）。
 */
export const Config = z.object({
  ...MEOW_FIELDS,
  /** 星图引擎的配置段（保留旧写法）。 */
  nebula: z.any(),
  /** 融合层的旧嵌套写法兼容段。 */
  macro: z.any(),
  /** meow 的旧嵌套写法兼容段（只读兜底；新写法平铺在根上）。 */
  meow: z.any(),
  compatAliases: z.boolean().default(MACRO_DEFAULTS.compatAliases),
  guideMaxChars: z.number().default(MACRO_DEFAULTS.guideMaxChars),
  /** [0.53.0] 现状快照：字符串是为了让设置页能写坏值——写坏一律当关（ambientAllowed 兜底）。 */
  ambient: z.union([z.boolean(), z.string()]).default(MACRO_DEFAULTS.ambient),
  ambientMaxChars: z.number().min(0).default(MACRO_DEFAULTS.ambientMaxChars),
  projectMaxChars: z.number().min(0).default(MACRO_DEFAULTS.projectMaxChars),
  toolWaitMs: z.number().default(MACRO_DEFAULTS.toolWaitMs),
  flushThrottleMs: z.number().default(MACRO_DEFAULTS.flushThrottleMs),
  neighborInject: z.boolean().default(MACRO_DEFAULTS.neighborInject),
  neighborMax: z.number().default(MACRO_DEFAULTS.neighborMax),
  neighborChars: z.number().default(MACRO_DEFAULTS.neighborChars),
  neighborMinScore: z.number().min(0).max(1).default(MACRO_DEFAULTS.neighborMinScore),
  /** [0.6.54] 连标几轮就暂时不带（0 = 关）。上限 50：再大就等于「永远不带」，那不是这个键的意思。 */
  neighborSuspectTurns: z.number().min(0).max(50).default(MACRO_DEFAULTS.neighborSuspectTurns),
  /** [0.6.62] 边缘单条的强度线（0 = 关）；取 0–1，超过 1 等于「所有单条都算边缘」，那也不是这个键的意思。 */
  neighborSoloEdge: z.number().min(0).max(1).default(MACRO_DEFAULTS.neighborSoloEdge),
  injectTurnMaxChars: z.number().min(0).default(MACRO_DEFAULTS.injectTurnMaxChars),
  /** 注入增益账（0.58.0）：默认关；只决定说不说，账本身由引擎无条件记。 */
  injectLeverage: z.boolean().default(MACRO_DEFAULTS.injectLeverage),
  /** 窗口 1–2000：0 会让增益账没有分母，直接夹到 1；超过 2000 就是整本日志，失去「最近」的意思。 */
  injectLeverageWindow: z.number().min(1).max(2000).default(MACRO_DEFAULTS.injectLeverageWindow),
  /**
   * 用 string 不用 enum：宿主设置页要把「默认值 / 用户值」两栏分开落盘，
   * 枚举会给它一个固定候选列表，反而写不下自己那栏。合法值只有 off / conservative。
   */
  multiQuery: z.string().default(MACRO_DEFAULTS.multiQuery),
  /** 长条目读时摘要（0.50.0 · F13）：默认开；关掉后检索回执逐位回到按 content_max 截断。 */
  abstract: z.boolean().default(MACRO_DEFAULTS.abstract),
  /**
   * 同上：string 不用 enum。合法值只有 off / suggest / write，写别的当 off。
   */
  consolidate: z.string().default(MACRO_DEFAULTS.consolidate),
  /**
   * 同上：string 不用 enum。合法值只有 off / suggest / apply，写别的当 off。
   */
  autoSupersede: z.string().default(MACRO_DEFAULTS.autoSupersede),
  /**
   * 同上：string 不用 enum。合法值只有 on / off，写别的当 off（0.9.3 · F19）。
   */
  salienceHint: z.string().default(MACRO_DEFAULTS.salienceHint),
  /**
   * 同上：string 不用 enum。合法值只有 on / off，写别的当 off（0.15.0 · F20）。
   */
  topicPages: z.string().default(MACRO_DEFAULTS.topicPages),
  /** 同上：只认 on / off；dream 收尾自动修死链，默认关。 */
  relinkPass: z.string().default(MACRO_DEFAULTS.relinkPass),
  /** 同上：只认 on / off；dream 后项目名归一，默认开（0.61.0）。 */
  projectRepair: z.string().default(MACRO_DEFAULTS.projectRepair),
  /** 同上：只认 on / off；高频问句预计算页，默认关（0.51.12 · F15）。 */
  precomputed: z.string().default(MACRO_DEFAULTS.precomputed),
  /**
   * 证据计数（0.19.0 · W5 / F14）：默认开；关掉之后融合榜的命中行尾不再有 ` · 证据 N`，
   * 其余一个字不动（开关只动「说不说」，不动排序、不动分数）。
   */
  evidenceCount: z.boolean().default(MACRO_DEFAULTS.evidenceCount),
  experienceInbox: z.string().default(MACRO_DEFAULTS.experienceInbox),
  /** 新鲜度过期（0.49.0 · W6 / F9）：默认开；关掉后旁表不读不写，回执逐字退回旧版。 */
  expiry: z.boolean().default(MACRO_DEFAULTS.expiry),
  /** 重排通道开关（0.21.0 · F56）：关掉即与 0.20.0 逐位相同。 */
  rerank: z.boolean().default(MACRO_DEFAULTS.rerank),
  /** 重排加成强度；上限 4——再大就是「纯 CE 排序」，会把词法先验整个掀掉（离线实测 0.4 起掉点）。 */
  rerankWeight: z.number().min(0).max(4).default(MACRO_DEFAULTS.rerankWeight),
  /** [0.24.9] 中文重排模型目录；空串 = 自动找（库目录旁 → 共享缓存），从不自动下载。 */
  rerankCjkModelDir: z.string().default(MACRO_DEFAULTS.rerankCjkModelDir),
  /** [0.25.0] 中文权重用 string：`''` = 跟随 `rerankWeight`，其余按数字解析（非法值当跟随）。 */
  rerankCjkWeight: z.string().default(MACRO_DEFAULTS.rerankCjkWeight),
  /** [0.25.0] 中文打分池上限；0 = 吃满引擎的 100 条。 */
  rerankCjkPool: z.number().min(0).max(100).default(MACRO_DEFAULTS.rerankCjkPool),
  /** [0.25.2] 非中文（英文）打分池上限；0 = 吃满引擎的 100 条。 */
  rerankPool: z.number().min(0).max(100).default(MACRO_DEFAULTS.rerankPool),
  /**
   * [0.37.0] 读取出口脱敏档位。用 string 不用 enum，理由同 multiQuery：
   * 设置页要把「默认值 / 用户值」两栏分开落盘。合法值只有 off / mark / mask。
   */
  redactMode: z.string().default(MACRO_DEFAULTS.redactMode),
})
Object.assign(Config.meta, { default: {}, volatile: true })

/**
 * 把一份配置（volatile 引用或普通对象）解成三段：
 *   meow   子插件 meow 的配置：旧 meow: 段铺底，根上的同名字段覆盖（0.2.79 起是平铺的）
 *   nebula 星图配置段
 *   macro  融合层配置：macro: 段铺底，根上四个键覆盖，缺省用 MACRO_DEFAULTS
 */
export function resolveConfig(raw) {
  const src = readConfigRoot(raw)
  const nested = readConfigRoot(src.macro)
  const legacyMeow = readConfigRoot(src.meow)
  const macro = { ...MACRO_DEFAULTS }
  for (const key of MACRO_KEYS) {
    // 0.6.42 修：这里原先先写根键、再写 macro: 段，于是**旧嵌套写法反过来盖住根键**——
    // 面板（写根键）改的旋钮会被一份遗留的 `macro:` 段静默顶掉，用户以为没生效。
    // 语义与函数注释、与 meow 段一致：嵌套段铺底，根键覆盖。
    if (nested[key] !== undefined) macro[key] = nested[key]
    if (src[key] !== undefined) macro[key] = src[key]
  }
  const meow = { ...legacyMeow }
  for (const key of MEOW_KEYS) {
    if (src[key] !== undefined) meow[key] = src[key]
  }
  return {
    meow,
    nebula: readConfigRoot(src.nebula),
    macro,
  }
}

/** [local-patch 2026-12-13 P151] 工具面读的是 macro 段，而 injectMaxChars 声明在 meow 段：
 *  并成一份只读视图，memory_admin 的预算面板才看得见设置页里那个值。macro 段一个键都不改。 */
/** [local-patch 2026-12-16 P402] memory_search 的六个 view 开关也在 meow 段；
 *  按 vendor resolveConfig 同口径并入工具配置，预计算缓存键才看得见会影响检索结果的设置。 */
export function surfaceConfig(macro, meow) {
  return {
    ...(macro ?? {}),
    injectMaxChars: meow?.injectMaxChars,
    bandExpose: meow?.bandExpose !== false,
    hitWords: meow?.hitWords !== false,
    negationBoost: meow?.negationBoost !== false,
    contextExpand: meow?.contextExpand !== false,
    contextWindow: Number.isFinite(meow?.contextWindow) ? meow.contextWindow : 4,
    emptyGuard: meow?.emptyGuard === true,
  }
}

/** [macro-fusion 0.2.97] meow 的 projectDir 读口：面板的「整理留痕」按它找 dream 账本。
 *  装配时（apply）换成真正生效的值；没装配到就退回默认目录，绝不写死两份。 */
let meowDirReader = () => '.dsh-meow'

export function apply(ctx, config) {
  const logger = safeLogger(ctx)
  // [macro-fusion 0.2.79] 有 volatile 配置的插件，宿主会额外自动生成一张通用表单页；
  // 我们自带「宏记忆」设置页，两张页面并排出现会互相打脸，这里把自动那张关掉。
  configureSettingsPage(ctx, logger)
  warnLegacySections(config, logger)

  let macroCfg = resolveConfig(config).macro
  // 设置页账本卡片走同源只读路由；鉴权复用 meow 的 cookie/loopback 闸。
  // 配置与库目录都传闭包，热更新后下一次请求就能读到新值。
  installLedgerRoute(ctx, {
    dir: () => meowDirReader(),
    config: () => macroCfg,
    logger,
  })
  // [0.28.1] 模块级单例：ctx.plugin 可能被重挂多次，心跳与 exit 钩子只许起一份（start 幂等）。
  const crumbs = makeBreadcrumbs({ tag: 'host' })
  crumbs.start({ plugin: 'dsh-macro-memory' })
  let surface = null
  let stopped = false
  let timer
  let chain = Promise.resolve()
  let lastRoot = readConfigRoot(config)

  const bridge = createBridge({
    log: (msg) => logger?.debug?.(msg),
    warn: (msg) => logger?.warn?.(msg),
    // 子插件的返回文本里可能写着 nebula_recall / meow-memory 这些旧名字；
    // compatAliases 关着的时候它们根本没注册，原样吐给模型就是死指针，所以先换口。
    // 但「检索/读取」返回的是记忆原文：正文一个字不动，只在末尾补旧名对照（0.2.14）。
    // 这两处读的是 macroCfg 的最新值，所以改 compatAliases 不用重挂子插件（0.2.79）。
    brand: (text) => brandText(text, { aliases: macroCfg.compatAliases === true }),
    hints: (text) => withNameHints(text, { aliases: macroCfg.compatAliases === true }),
    // [0.37.0] 同理读最新值：设置页改了档位不必重挂子插件（bridge 只建一次）。
    redactMode: () => macroCfg.redactMode,
  })

  // ── 1. 两个子插件照旧装配，但拿到的是 facade ctx：
  //        它们注册的工具、想注入的 prompt 全被 bridge 收下，由下面重新组织。
  //        喂给引擎的只能是普通对象：宿主会用我们的 Config 解析 apply 的入参，解析结果是一份
  //        volatile 引用；meow 的 readConfigRoot 只认「带 get 的普通对象」，拿到宿主这种引用
  //        会当场装不起来（0.2.79 实测：它的 8 个工具一个都没注册，统一工具全线「这项能力
  //        还没就绪」）。所以引擎配置一律先解成普通对象；设置页改了引擎字段就整只重挂，
  //        由 syncSurface() 负责（0.2.79 修）。
  const initial = resolveConfig(config)
  let engineCfg = { meow: initial.meow, nebula: initial.nebula }
  const engines = new Map()

  // [macro-fusion 0.2.97] 整理留痕面板要读 meow 的账本，而账本按 meow 的 projectDir 放
  // （默认 .dsh-meow，可配）。这个路径只有引擎配置知道，所以在这里留一个读口：
  // 面板拿到的永远是「现在生效的那个目录」，而不是面板自己写死的 .dsh-meow。
  meowDirReader = () => {
    const d = engineCfg.meow?.projectDir
    return typeof d === 'string' && d.length > 0 ? d : '.dsh-meow'
  }

  const mountEngine = (vendor, mod, cfg) => {
    try {
      engines.set(vendor, ctx.plugin(wrapPlugin(mod, bridge, vendor), cfg))
    } catch (err) {
      logger?.warn?.(`[macro-memory] ${vendor} 引擎装配失败：${errText(err)}`)
    }
  }

  const unmountEngine = async (vendor) => {
    const fork = engines.get(vendor)
    engines.delete(vendor)
    if (fork === undefined || fork === null) return
    try {
      await fork.dispose?.()
    } catch (err) {
      logger?.debug?.(`[macro-memory] 拆卸 ${vendor} 引擎时出错：${errText(err)}`)
    }
  }

  // [rerank 0.21.0 · F56] 重排通道装配：模型缺就后台下 22MB，运行时缺就安静退回词法，
  // 引擎那边拿到的只是「一个可能返回 null 的 async 函数」——没有分数时它逐位不变。
  const rerank = createRerank({
    enabled: macroCfg.rerank !== false,
    weight: macroCfg.rerankWeight,
    modelDir: process.env.DSH_RERANK_MODEL_DIR,
    // [0.24.9] 中文/多语种 CE：显式配置优先，否则按库目录旁 → 共享缓存找（**不自动下载**）。
    cjkModelDir: macroCfg.rerankCjkModelDir || process.env.DSH_RERANK_CJK_MODEL_DIR,
    // [0.25.0] 中文融合权重与打分池：null/0 时按「跟随英文权重、不截池」走，老配置逐位不变。
    cjkWeight: parseCjkWeight(macroCfg.rerankCjkWeight),
    cjkPool: Number.isFinite(macroCfg.rerankCjkPool) && macroCfg.rerankCjkPool > 0 ? macroCfg.rerankCjkPool : 0,
    // [0.26.4] 池是出厂默认值时允许按 4k 自动加深（k=20 → 打 80 条）；用户显式写了自己的池就不再加深。
    cjkPoolAuto: Number(macroCfg.rerankCjkPool) === MACRO_DEFAULTS.rerankCjkPool,
    // [0.25.2] 英文打分池：0.25.1 的「20 与 100 相同」是候选只有 20 条导致的空比；产品口径下 40 明显更好。
    pool: Number.isFinite(macroCfg.rerankPool) && macroCfg.rerankPool > 0 ? macroCfg.rerankPool : 0,
    poolAuto: Number(macroCfg.rerankPool) === MACRO_DEFAULTS.rerankPool,
    // 库目录跟着引擎的 projectDir 走：模型和记忆库放一起，用户换库不会把 22MB 落在别处。
    memoryHome: meowDirReader(),
    requireFrom: import.meta.url,
    log: (msg) => logger?.debug?.(msg),
    warn: (msg) => logger?.warn?.(msg),
  })
  // [0.26.5] 先把 ONNX 原生库点亮：引擎的稠密通道（@huggingface/transformers）自带的嵌套 ORT
  // 若是先进场，重排侧会拿到旧 API 直接崩（`requested API version [31] … Current ORT Version is: 1.30.0`）。
  // 这里只是「先加载」，模型没下完/没装 ORT 都安静跳过，与首次检索时的行为一致。
  const warmRerank = () => {
    if (macroCfg.rerank === false) return
    crumbs
      .wrap('rerank.preload', () => Promise.resolve().then(() => rerank.preload()))
      .catch((err) => logger?.debug?.(`[macro-memory] 预加载重排运行时失败：${errText(err)}`))
  }
  warmRerank()
  if (typeof Meow.setRerankProvider === 'function') {
    // [local-patch 2026-12-13 P157 - issue #2 B8] 关掉重排时不许再注册一个「永远返回 null」的 provider：
    // 引擎的融合闸门只看「provider 在不在」（ceInPlay），注册着就等于宣称 CE 在场，稠密并票会被永久让位。
    // 用户明确 rerank: false 就是「不要 CE」，此时把 provider 撤掉，融合回到并票路径。
    Meow.setRerankProvider(macroCfg.rerank === false ? null : (args) => crumbs.wrap('rerank.ce', () => rerank.provider(args)))
    // [0.22.4 · A3] 「开」这一个字不够：模型在不在、运行时起没起，决定它到底跑不跑。
    // 旧版本只说开/关，中文查询被语言门跳过时用户完全看不出来（日志说开、读数说没发生）。
    const rs = rerank.status()
    logger?.debug?.(
      `[macro-memory] 重排通道：${rs.enabled ? '开' : '关'}（模型目录 ${rs.modelDir}；` +
        `模型${rs.modelReady ? '已就绪' : '未就绪'}、运行时 ${rs.runtime ?? '未知'}）`
    )
  }

  if (typeof Meow.setInjectionHiddenProvider === 'function') {
    // [0.48.0] 常驻注入/压缩重放由引擎自己查库拼文本，宿主不会给它挂 exec.visibility；
    // 这里按当前 agent 现算同一份 hidden，三条注入路径共用。库坏/agent 认不出时返回空集，
    // 注入照旧放行——可见性只做减法，不能把记忆变成全看不见。
    Meow.setInjectionHiddenProvider((agent) => visibilityFor({ agent }, meowDirReader)?.visibility?.hidden ?? null)
  }

  mountEngine('meow', Meow, engineCfg.meow)
  mountEngine('nebula', Nebula, engineCfg.nebula)

  // [0.30.0] 中文稠密模型：引擎的 `denseLoad` 只会去候选目录里找 `config.json`，找不到就
  // `state='off'` 且**不再重试**；而中文 LoCoMo 实测这一路是 hit@1 0.4850 → 0.5600 的来源。
  // 所以这里在后台把 24MB 补齐（与重排那个 34MB 同一档代价），补完再 `denseReset()` 让它重新试一次
  // ——第一次检索很可能比下载先到，不放行的话进程会永远停在 off 上。
  const warmDense = () => {
    if (process.env.MEOW_DENSE === '0') return
    // 探针/CI 的硬开关：check-all 会给子进程设上，避免每支自检都去拉一次 24MB。
    if (process.env.DSH_MACRO_DENSE_PROVISION === '0') return
    // 用户自己指了模型目录：那是他的地盘，不去添第二个模型。
    if (String(process.env.MEOW_VEC_MODEL_DIR ?? '').trim().length > 0) return
    let candidates = []
    try {
      candidates = Meow.denseStatus?.()?.modelDirs ?? []
    } catch {
      candidates = []
    }
    if (candidates.some((d) => denseModelReady(d))) return
    crumbs
      .wrap('dense.provision', () =>
        provisionDense({ candidates, log: (msg) => logger?.debug?.(msg) })
      )
      .then((st) => {
        if (st.ok && st.skipped !== true) {
          logger?.debug?.(`[macro-memory] 中文稠密模型就绪：${st.dir}（${Math.round(st.bytes / 1048576)}MB）`)
          Meow.denseReset?.()
        } else if (!st.ok) {
          logger?.debug?.(`[macro-memory] 中文稠密模型未下载：${st.reason}（检索照旧走词法与重排）`)
        }
      })
      .catch((err) => logger?.debug?.(`[macro-memory] 中文稠密模型下载异常：${errText(err)}`))
  }
  warmDense()

  // ── 2. 工具面 + 注入 = 一层可整体重建的「表面」：
  //        配置里融合层那四个键变了就换一层，子插件不动（重挂 meow 会打断它正在做的扫描）。
  const stopSurface = async () => {
    const current = surface
    surface = null
    if (current === null) return
    await current.stop()
  }

  const startSurface = () => {
    // [local-patch 2026-12-13 P151] injectMaxChars 是 meow 段的键（MEOW_FIELDS），而工具面只拿
    // macroCfg：于是设置页把 injectMaxChars 配成 9000 后，memory_admin 的预算面板仍说「没设」。
    // 这里把 meow 段的这个只读值并进工具配置，面板与执行才看同一份数。
    const meowNow = resolveConfig(config).meow
    const toolCfg = surfaceConfig(macroCfg, meowNow)
    surface = buildSurface(ctx, bridge, toolCfg, logger, {
      // [0.60.1 · AUDIT A] 这两个值必须建在 apply 里再传进去：buildSurface 是模块级函数，
      // 在它内部直接引用 `macroCfg` / `rerank` 会抛 ReferenceError，被 ambient 的
      // liveFlag/liveNum 吞掉后，设置页改 ambient / ambientMaxChars 永远不生效。
      getCfg: () => macroCfg,
      rerankState: () => ({
        ...rerank.status(),
        // 引擎侧（meow）的重排错误是另一路状态：插件自己的 provider.status() 看不到它。
        engineError: typeof Meow.rerankProviderError === 'function' ? Meow.rerankProviderError() : '',
      }),
    })
    return surface
  }

  const syncSurface = () => {
    const next = resolveConfig(config)
    const macroChanged = MACRO_KEYS.filter((key) => next.macro[key] !== macroCfg[key])
    const meowChanged = !sameValue(next.meow, engineCfg.meow)
    const nebulaChanged = !sameValue(next.nebula, engineCfg.nebula)
    if (macroChanged.length === 0 && !meowChanged && !nebulaChanged) return
    // 融合层的键立刻换新值：brand()/hints()/guide 都靠 macroCfg 现读，不用等异步重挂（0.2.79）
    macroCfg = next.macro
    // 重排开关/强度是「立刻生效」的：它们只影响下一次检索怎么打分，不需要重挂引擎。
    rerank.configure({
      enabled: next.macro.rerank !== false,
      weight: next.macro.rerankWeight,
      cjkWeight: parseCjkWeight(next.macro.rerankCjkWeight),
      cjkPool: Number.isFinite(next.macro.rerankCjkPool) ? next.macro.rerankCjkPool : 0,
      pool: Number.isFinite(next.macro.rerankPool) ? next.macro.rerankPool : 0,
    })
    warmRerank()
    const detail = macroChanged.map((key) => `${key}=${JSON.stringify(next.macro[key])}`).join('、')
    chain = chain
      .then(async () => {
        if (stopped) return
        if (meowChanged || nebulaChanged) {
          // 引擎自己那份配置是「装配时拍下的快照」，热写改不到它 —— 要它真按新配置跑，
          // 只能拆掉重挂。先收工具面：不然重挂那几百毫秒里统一工具会指向半死的引擎。
          const plan = []
          if (meowChanged) plan.push(['meow', Meow])
          if (nebulaChanged) plan.push(['nebula', Nebula])
          await stopSurface()
          for (const [vendor] of plan) await unmountEngine(vendor)
          engineCfg = { meow: next.meow, nebula: next.nebula }
          if (stopped) return
          for (const [vendor, mod] of plan) mountEngine(vendor, mod, engineCfg[vendor])
          startSurface()
          const which = plan.map(([vendor]) => vendor).join('+')
          logger?.info?.(
            `[macro-memory] 设置已热应用：记忆引擎（${which}）重新装配，扫描会重启`
              + `${detail ? `；同时生效：${detail}` : ''}（工具面与注入已重建）`,
          )
          return
        }
        await stopSurface()
        if (stopped) return
        startSurface()
        logger?.info?.(`[macro-memory] 设置已热应用：${detail}（工具面与注入已重建，引擎没动）`)
      })
      .catch((err) => logger?.warn?.(`[macro-memory] 设置热应用失败，仍在用旧工具面：${errText(err)}`))
    return chain
  }

  startSurface()

  // ── 3. 宿主设置页写入：volatile 引用被原地更新，这里只重建「表面」。
  const onVolatile = (paths) => {
    if (stopped) return
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      if (stopped) return
      const nextRoot = readConfigRoot(config)
      if (nextRoot.homeDir !== lastRoot.homeDir) {
        logger?.info?.(
          `[macro-memory] homeDir 从 ${JSON.stringify(lastRoot.homeDir)} 改成 ${JSON.stringify(nextRoot.homeDir)}：`
            + '记忆引擎会重新装配并切到新库目录（旧目录里的记忆不会自动搬过去）。',
        )
      }
      lastRoot = nextRoot
      logger?.debug?.(`[macro-memory] 设置页写入：${describePaths(paths)}`)
      syncSurface()
    }, VOLATILE_DEBOUNCE_MS)
  }

  if (typeof ctx.on === 'function') {
    try {
      ctx.on('loader/volatile-update', onVolatile)
    } catch (err) {
      logger?.debug?.(`[macro-memory] 订阅设置热更新失败：${errText(err)}`)
    }
  }

  ctx.effect(() => () => {
    stopped = true
    // [0.28.1] 心跳跟着插件生命周期走：卸载就停，重挂会重新 start。
    crumbs.stop()
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    void stopSurface()
    // 重排运行时（onnx session）要显式释放：它拿着一份原生线程池，不能靠 GC。
    void rerank.dispose()
    Meow.setRerankProvider?.(null)
  })

  logger?.debug?.(
    `[macro-memory] 融合层就绪：${surface?.tools ?? 0} 个统一工具${macroCfg.compatAliases ? ' + 兼容别名' : ''}`,
  )

  // [0.22.4 · E3] 默认关着的功能说一次。
  // 用户最常给的差评是「没效果」，而里面有一半其实是「那个能力默认是关的」——
  // 不知道它存在，就不会去开，最后归因成插件不行。这条只在启动时打一行 debug，
  // 不占注入预算，也不影响任何打分。
  {
    const off = []
    // 四个键都是字符串枚举（'off'/'suggest'/'apply'…），不是布尔：用 !== 「全开那档」判断，
    // 别写成 !macroCfg.x —— 非空字符串恒为 true，那样一个都印不出来。
    if (macroCfg.multiQuery !== 'conservative') off.push(`multiQuery=${macroCfg.multiQuery}`)
    if (macroCfg.topicPages !== 'on') off.push(`topicPages=${macroCfg.topicPages}`)
    if (macroCfg.consolidate === 'off' || macroCfg.consolidate === 'suggest') off.push(`consolidate=${macroCfg.consolidate}`)
    if (macroCfg.autoSupersede === 'off' || macroCfg.autoSupersede === 'suggest') off.push(`autoSupersede=${macroCfg.autoSupersede}`)
    if (off.length > 0) {
      logger?.debug?.(`[macro-memory] 默认未启用的能力：${off.join('、')}（要开见插件设置）`)
    }
  }
}

/** 工具面 + 注入：可整体重建，重建时先拆旧的再装新的。 */
function buildSurface(ctx, bridge, macro, logger, live = {}) {
  const cleanups = []
  const unified = createUnifiedTools({
    bridge,
    config: macro,
    meowDir: meowDirReader,
    // [0.22.2] 检索回执要说真话：配了重排却没跑（缺 ORT / 模型没下完）时明写一行，
    // 而不是让用户以为语义重排一直开着（PLAN-SCORE 7.4 第二个缺口）。
    rerankState: live.rerankState,
    // [0.22.6 · P0-1] 稠密那一半同理：模型装没装是一回事，这一条问句到底走没走稠密是另一回事。
    // status 只答前者，denseCallInfo 答后者（七条返回路径各留一个 arm）。
    denseState: () => ({
      status: typeof Meow.denseStatus === 'function' ? Meow.denseStatus() : null,
      last: typeof Meow.denseCallInfo === 'function' ? Meow.denseCallInfo() : null,
    }),
  })
  for (const def of unified) pushTool(ctx, cleanups, def, logger)
  if (macro.compatAliases === true) {
    for (const def of createAliasTools({ bridge, meowDir: meowDirReader, config: macro })) pushTool(ctx, cleanups, def, logger)
  }
  const disposeGuide = installGuide(ctx, macro, logger, {
    // 配置是活的：由 apply 传进来的闭包现读 macroCfg，设置页改完下一轮就生效（0.60.1）。
    getCfg: live.getCfg,
    meowDir: () => meowDirReader(),
    // 与 meow 的三条注入路径同一本账（index.js:582 那个 provider 的口径）：读不到就返回 null，按放行处理。
    hiddenOf: (context) => visibilityFor({ agent: context?.agent }, meowDirReader)?.visibility?.hidden ?? null,
  })
  if (typeof disposeGuide === 'function') cleanups.push(disposeGuide)
  // [macro-fusion 0.2.145] 每轮星图邻域：挂在 pre-step 的**尾部**，不进 system prompt 前缀。
  const neighbor = createNeighborInjector({
    ctx,
    bridge,
    config: macro,
    // [0.6.50] 邻域注入也要落账：它花的是同一份上下文里的字，面板上不能只看见命中那一半。
    // 目录与会话无关、只跟 meow 的 projectDir 走，所以直接把这个现读的口传下去。
    meowDir: meowDirReader,
    logger: (msg) => logger?.debug?.(msg),
    // [local-patch 2026-12-13 P15] 邻域注入是第五条路径，也要按同一份账过滤：
    // 拿不到 agent/账本时 visibilityFor 原样放行（可见性只做减法，不会误挡）。
    execOf: (agent) => ({ agent, visibility: visibilityFor({ agent }, meowDirReader)?.visibility }),
  })
  cleanups.push(() => neighbor.dispose())

  // [macro-fusion 0.6.68] 库快照：每轮问一次「库变了没有」，变了才 VACUUM 一份。
  // 与邻域注入是两个独立的 pre-step 监听器——邻域可以关掉（neighborInject=false），
  // 而保险不该跟着一起关。
  const snapshots = createSnapshotGuard({
    ctx,
    meowDir: meowDirReader,
    logger: (msg) => logger?.debug?.(msg),
  })
  cleanups.push(() => snapshots.dispose())
  const inboxDispose = createExperienceInbox({
    ctx,
    getCfg: typeof live.getCfg === 'function' ? live.getCfg : () => macro,
    logger,
  })
  if (typeof inboxDispose === 'function') cleanups.push(inboxDispose)

  let done = false
  return {
    tools: unified.length,
    stop: async () => {
      if (done) return
      done = true
      for (const fn of cleanups.reverse()) {
        try {
          await fn()
        } catch (err) {
          logger?.debug?.(`[macro-memory] 拆卸工具面时出错：${errText(err)}`)
        }
      }
    },
  }
}

function pushTool(ctx, cleanups, def, logger) {
  try {
    const dispose = ctx.tools.register(withCost(def.name, def))
    if (typeof dispose === 'function') cleanups.push(dispose)
  } catch (err) {
    logger?.warn?.(`[macro-memory] 工具 ${def.name} 注册失败：${errText(err)}`)
  }
}

/**
 * 关掉宿主为「有 volatile 配置的插件」自动生成的通用表单页（auto: false）。
 * 关不掉不算故障：多一张页面比没有页面好，所以只记 debug。
 */
function configureSettingsPage(ctx, logger) {
  const configure = (child) => {
    let settings
    try {
      settings = child.get?.('settings')
    } catch {
      settings = undefined
    }
    if (settings === undefined || settings === null || typeof settings.configure !== 'function') return
    try {
      child.effect(() => settings.configure({ auto: false }, ctx.fiber))
    } catch (err) {
      logger?.debug?.(`[macro-memory] 关闭自动设置页失败（不影响使用）：${errText(err)}`)
    }
  }
  try {
    if (typeof ctx.inject === 'function') ctx.inject(['settings'], configure)
    else configure(ctx)
  } catch (err) {
    logger?.debug?.(`[macro-memory] 取 settings 服务失败（不影响使用）：${errText(err)}`)
  }
}

/** 旧写法 config.meow / config.macro 还在的话，说清楚哪几个键被根字段盖住了。 */
function warnLegacySections(raw, logger) {
  const src = readConfigRoot(raw)
  const sections = [
    ['meow', 'meow'],
    ['macro', 'macro'],
  ]
  for (const [section, label] of sections) {
    const legacy = src[section]
    if (legacy === null || typeof legacy !== 'object' || Array.isArray(legacy)) continue
    const keys = Object.keys(legacy)
    if (keys.length === 0) continue
    const shadowed = keys.filter((key) => src[key] !== undefined && !sameValue(src[key], legacy[key]))
    logger?.warn?.(
      `[macro-memory] 配置里还有旧写法 config.${label}（${keys.join('、')}）：0.2.79 起配置平铺在根上`
        + `${shadowed.length > 0 ? `，其中 ${shadowed.join('、')} 已被根字段覆盖（根字段优先）` : '，根上没写的键仍按旧段生效'}。`
        + '把这段里的键搬到根上，这条提示就不再出现。',
    )
  }
}

function sameValue(a, b) {
  if (a === b) return true
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

function describePaths(paths) {
  if (!Array.isArray(paths)) return '(未知路径)'
  const list = paths.map((path) => (Array.isArray(path) && path.length > 0 ? path.join('.') : '(根)'))
  return list.length > 0 ? list.join('、') : '(根)'
}

/**
 * 装两段注入：
 *  - `macro-memory:guide`（section，order 130）：静态手册，进系统提示前缀（每轮都一样，缓存友好）。
 *  - `macro-memory:ambient`（context，order 940）：现状快照，由宿主追加到**消息尾部**（0.53.0），
 *    每轮可以变——这正是两者分家的原因：变的东西进前缀会让整段 prompt 每轮失效一次。
 * 宿主没有 context 能力（或更老的版本）时只装 section，并留一行 warn，不静默降级。
 */
function installGuide(ctx, macro, logger, ambientOpts = {}) {
  // [macro-fusion 0.2.63] 上限先过唯一出口：配置写错要回默认并吭声，不许悄悄变成 0（＝不注入）
  const budget = guideBudget(macro.guideMaxChars)
  if (budget.note) logger?.warn?.(`[macro-memory] ${budget.note}`)
  const text = clampGuide(GUIDE_TEXT, budget.value)
  const getCfg = typeof ambientOpts.getCfg === 'function' ? ambientOpts.getCfg : () => macro
  const ambient = createAmbient({
    // 读的是活配置：设置页关掉它，下一轮就不带，不必重挂插件。
    enabled: () => ambientAllowed(getCfg()?.ambient),
    maxChars: () => getCfg()?.ambientMaxChars,
    dirOf: typeof ambientOpts.meowDir === 'function' ? ambientOpts.meowDir : undefined,
    // [local-patch 2026-12-13 P14] 现状串是第四条注入路径：别的 agent 标了 private 的条目不进标题、不进条数。
    hiddenOf: typeof ambientOpts.hiddenOf === 'function' ? ambientOpts.hiddenOf : undefined,
    log: (msg) => logger?.debug?.(msg),
  })
  let timer
  let disposeSection
  let disposeAmbient
  let tries = 0

  const attempt = () => {
    if (disposeSection) return
    let svc
    try {
      svc = ctx.get?.('systemPrompt')
    } catch {
      svc = undefined
    }
    if (svc && typeof svc.section === 'function') {
      try {
        disposeSection = svc.section({ name: GUIDE_NAME, order: GUIDE_ORDER, text })
        logger?.debug?.(`[macro-memory] L0 注入已装上（${text.length} 字符）`)
      } catch (err) {
        logger?.warn?.(`[macro-memory] L0 注入安装失败：${errText(err)}`)
      }
      if (typeof svc.context === 'function') {
        try {
          disposeAmbient = svc.context(ambient.decl)
          logger?.debug?.(`[macro-memory] L0.5 现状快照已装上（${AMBIENT_NAME}，上限 ${AMBIENT_MAX_CHARS} 字符）`)
        } catch (err) {
          logger?.warn?.(`[macro-memory] 现状快照安装失败（不影响手册与工具）：${errText(err)}`)
        }
      } else {
        logger?.warn?.('[macro-memory] 宿主没有 systemPrompt.context：现状快照不注入，手册与工具照旧。')
      }
      return
    }
    tries += 1
    if (tries <= 200) timer = setTimeout(attempt, 250)
  }

  attempt()
  // 返回拆卸函数：工具面重建时由 buildSurface 统一收，不再各自挂 ctx.effect（0.2.79）
  return () => {
    if (timer !== undefined) {
      clearTimeout(timer)
      timer = undefined
    }
    try {
      disposeSection?.()
    } catch {
      /* ignore */
    }
    try {
      disposeAmbient?.()
    } catch {
      /* ignore */
    }
    disposeSection = undefined
    disposeAmbient = undefined
    ambient.clear()
  }
}

function safeLogger(ctx) {
  try {
    return ctx.logger
  } catch {
    return undefined
  }
}
