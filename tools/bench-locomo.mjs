#!/usr/bin/env node
/**
 * bench-locomo.mjs —— 英文独立量尺（不进 check-all：需要外部数据集，仓库里没有）。
 *
 * 为什么要有它：仓库里所有「检索变准了」的读数都来自自建 660 条中文语料（`E:\Temp\cmp\corpus.json`），
 * 那套语料是这个插件自己的开发史——在同一套语料上调参、再用它证明提升，天然有「尺子过拟合」的风险。
 * 这把尺子用的是外部英文数据（LoCoMo `locomo10.json`，Snap Research 公开集），零 LLM、零网络：
 * 每条对话轮当一条记忆，官方 `evidence`（`D1:3` 这种 dia_id）当金标，量 hit@k / recall@k / MRR。
 *
 * 口径（说清楚，别和 `docs/EVAL-CLAIMS.md` A2 的 0.7546 混着引用）：
 *   - 这里是**原始对话行当记忆**（每条一轮话），不是 A2 的「ingestion 抽出来的记忆条目」；
 *     语料不同，绝对值不可比，只用来做同一套语料上的 A/B（改前 / 改后同尺）。
 *   - 排序走 `Meow.search`（基础路径，`bandKeep: false`，`k` 由 `--k` 给），不吃 `searchAdaptive`，
 *     因为这里量的是词面/排序本身，不是自适应 idf 的规模闸门。
 *   - `category 5`（adversarial，答案不在对话里）按官方口径剔除。
 *
 * 用法：
 *   node tools/bench-locomo.mjs --data=E:\Temp\omni\OmniMemEval-main\data\locomo\locomo10.json
 *   node tools/bench-locomo.mjs --data=... --k=20 --json
 *   node tools/bench-locomo.mjs --data=... --limit=200 --verbose   # 抽样快跑 / 逐题看漏在哪
 *   node tools/bench-locomo.mjs --data=... --curve                 # 加跑九维加层（见下）
 *   node tools/bench-locomo.mjs --data=... --title=on                # 每条对话轮补标题（`session_N <日期>`），量「CE 看不看 title」用
 *   node tools/bench-locomo.mjs --data=... --dump-hard=<out.json>  # 导出恒失败题
 *   node tools/bench-locomo.mjs --data=... --ce-dump=<out.ndjson>  # 落每题候选词法分 + CE 分（离线比较归一化/融合；默认不写）
 *   node tools/bench-locomo.mjs --data=... --union=dense --union-k=20  # 稠密前列补进 CE 池（生产默认 20；需能加载稠密模型）
 *   node tools/bench-locomo.mjs --data=... --union=dense --union-strict=off  # 明确允许稠密没就绪时退回纯 CE（默认拒绝）
 *
 * 输出：一行总计 + 按 category / 按金标条数的分档；`--json` 给机器读的版本（贴进 REPORT 用）。
 *
 * ── v2 九维加层（2026-11-27）──────────────────────────────────────────────
 * 六个老读数默认逐位不变，新维度用 `--curve` 打开（或 `--json` 时全带）。九个维度：
 *   1. 空位浪费 wasteRate    —— `retrieved < k` 的位没填满。只算 `< k`（**不看 `> k` 溢出**）；
 *   2. 溢出 overflowRate     —— `retrieved > k` 交了比 k 多（v1 的 `hit@k` 只按名次截断，不受影响）；
 *   3. 首命中桶 firstRank    —— `#1` / `#2-5` / `#6-(k-1)` / `未中` 四桶，数之和恒等于 n；
 *   4. k 曲线曲线 kCurve     —— k ∈ {1,5,10,20,50} 的 hit；
 *   5. 时间切片 slice        —— 最早一条金标所在 session / 总会话数，三档 `early/mid/late`；
 *   6. 跨 session 题 crossSession —— 金标落在 ≥2 个 session 的题，hit 与 recall 分开报；
 *   7. 跳数分层 hops         —— 金标条数 1 / 2 / 3+，hit 与「全命中」分开报；
 *   8. gold2+ 全命中 allHit  —— 多条金标全部进前 k 的比例（与 hit 的差距就是「凑齐能力」）；
 *   9. cat5 空手率           —— `--dump-hard` 之外单独跑 cat5，报空手率与平均取回（默认不跑，`--cat5` 打开）。
 *
 * 口径铁律：
 *   - `k`（评测截止位）与 `depth`（向引擎要多少条）**是两个参数**，默认相等。
 *     `depth !== k` 时依赖取回条数的读数（`recall@k` / `平均取回` / `空位浪费` / `溢出`）
 *     **行首加 `(诊断口径)`**，因为「交了 50 条所以前 20 位凑得多」不等于引擎变好。
 *   - `wasteRate` 与 `overflowRate` 分开记，不合成一个可能为负的「浪费率」。
 *   - 默认不加层 = v1 逐位相同；只有显式 `--curve` / `--depth` / `--cat5` 才改口径。
 */
import { readFileSync, existsSync, writeFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'

const require = createRequire(import.meta.url)
const here = fileURLToPath(new URL('.', import.meta.url))
const ENGINE = String(process.env.MEOW_BENCH_ENGINE ?? '').trim() || here + '../vendor/meow-memory/lib/index.js'
// [0.26.5] 同一进程里既跑稠密（@huggingface/transformers）又跑重排（onnxruntime-node）时，
// 谁的原生库先进场谁说了算：transformers 自带的嵌套 ORT 若是先加载，重排侧会拿到旧 API 直接崩
// （`The requested API version [31] is not available … Current ORT Version is: 1.30.0`）。
// 这里允许显式先把安装树那份 ORT 点亮，再加载引擎。
const ORT_PRELOAD = String(process.env.MEOW_BENCH_ORT ?? '').trim()
if (ORT_PRELOAD) {
  try {
    await import(pathToFileURL(ORT_PRELOAD).href)
    console.log(`[ort] 预加载 ${ORT_PRELOAD}`)
  } catch (e) {
    console.log(`[ort] 预加载失败 ${e && e.message}`)
  }
}
const Meow = require(ENGINE)
// [R0 · §4.7] dense 口径标记：bench 走同步 `search`（纯词法），线上走 `searchHybrid`（dense 兜底）。
// 未就绪时读数必须自己能说清「这是纯词法」，否则读的人会以为量的是线上那条路。
let DENSE_STATE = 'unknown'
try {
  DENSE_STATE = String((await Meow.denseStatus())?.state ?? 'unknown')
} catch {
  DENSE_STATE = 'unknown'
}

const args = process.argv.slice(2)
const flag = (name, dflt) => {
  const hit = args.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return dflt
  const eq = hit.indexOf('=')
  return eq < 0 ? true : hit.slice(eq + 1)
}
const DATA = flag('data', '')
const K = Number(flag('k', 20))
const DEPTH = Number(flag('depth', K))
const LIMIT = Number(flag('limit', 0))
const JSON_OUT = flag('json', false) === true
const VERBOSE = flag('verbose', false) === true
const CURVE = flag('curve', false) === true
const CAT5 = flag('cat5', false) === true
const DUMP_HARD = flag('dump-hard', '')
// [rerank 0.21.0 · F56] 重排通道的评测接线：`--rerank=on` 打开真通道（真模型 + 真 provider），
// `--rerank-model=DIR` 给模型目录，`--rerank-require=DIR` 给装着 onnxruntime-node 的目录，
// `--rerank-weight=N` 覆盖引擎默认 0.25。
// 口径是**两遍法**：先用默认 opts 取一遍序，把前 `--rerank-pool` 条交给插件侧 provider 打分，
// 再带着 `rerankScores` 重跑一次 `Meow.search` —— 与工具层 `memory_search` 的
// 「取回 → 打分 → crossRerank → 重排」是同一段引擎代码，不是复刻。
// 不给 `--rerank` 时一个字段都不传 —— 读数必须与引入重排之前逐位相同（这是「默认关」的证据）。
const RERANK = flag('rerank', 'off') === 'on'
const RERANK_MODEL = String(flag('rerank-model', ''))
const RERANK_REQUIRE = String(flag('rerank-require', ''))
const RERANK_WEIGHT = Number(flag('rerank-weight', NaN))
const RERANK_POOL = Number(flag('rerank-pool', 100))
// [0.22.7 · P2-1] 批内归一的口径：`minmax`（默认） / `rank` / `rank-centered`。
// 量的是「同一批 CE 分数换个归一方式，排序能差多少」——引擎里三条都在，默认仍是 minmax。
const RERANK_NORM = String(flag('rerank-norm', 'minmax'))
// [2026-12-05 · 0.41.0] 打分池并集：`--union=dense` 时把稠密 top-N 里「词法池之外」的条目也递给 CE。
// 量的是纯召回缺口——CE 的排序能力不在这条实验里动。`--union-k` 是稠密那一路的深度。
// [0.51.5] 默认从 40 收回 20，与产品 `RERANK_UNION_DEFAULT=20` 对齐：0.41.0 实验时默认 40，
// 但产品从没把 40 当默认，bench 不显式给 `--union-k` 就会量到另一个口径。
const UNION = String(flag('union', 'off')).toLowerCase()
const UNION_K = Number(flag('union-k', 20))
const TITLE_ON = flag('title', 'off') === 'on'
// [0.22.8] 稠密并票的候选深度（引擎 DENSE_TOP_DOCS=30）。第二证据常常排在 30 名之后，
// 这一档就是量「并票只看前 30 条」到底漏掉多少。
const DENSE_TOP = Number(flag('dense-top', NaN))
// [2026-12-01 · 0.22.9 研究] 稠密并票的权重（引擎 `DENSE_WEIGHT_DEFAULT = 0.25`）。
// 0.25 是英文小语料上定的（照抄 0.911→0.933、换说法 0.500→0.571）；中文到底该给多少没人量过。
// 这是纯标定，不改结构：一个标量扫一遍，扫完必须在**两个语种**上都不劣化才准动默认值。
const DENSE_W = Number(flag('dense-w', NaN))
// [2026-12-01 · 0.22.9 研究] query 指令的 A/B 开关：`--dense-qprefix=off` 关掉（老口径）、
// 给任意字符串就替换指令、不给就用引擎默认（中文 bge 模型自动加指令）。
const DENSE_QPREFIX = String(flag('dense-qprefix', ''))
// [R0 · §4.2] `--rpool=N`：真正的「深取回、浅输出」。第一遍取 N 条、只把这 N 条交给 rerank，
// 第二遍用 `k=K` 输出——这样 `--rpool=100` 量的才是「重排 100 条候选、只留 20 条」，
// 而不是旧行为（第一遍就只有 K 条，rerank 永远只看得到 20 条）。
const RPOOL = Number(flag('rpool', NaN))
// [0.26.4] provider 侧打分池（不是 `--rerank-pool`：那是「喂进去几条」，
// 这两个才是「真正打几条的 CE 分」）。0 与缺省同义：吃满引擎给的上限。
const RERANK_CFG_POOL = Number(flag('rerank-cfg-pool', NaN))
const RERANK_CFG_CJK_POOL = Number(flag('rerank-cfg-cjk-pool', NaN))
let rerankProvider = null
if (RERANK) {
  const { createRerank } = await import(new URL('../lib/rerank/provider.js', import.meta.url).href)
  const rr = createRerank({
    modelDir: RERANK_MODEL || undefined,
    weight: Number.isFinite(RERANK_WEIGHT) ? RERANK_WEIGHT : undefined,
    // [0.26.4] 打分池必须能在 bench 里拧：`--rerank-pool` 只改喂进去的条数，
    // provider 自己的 `pool`（默认 40）才是真正的截断点。不传这两个参数，
    // 「池 40 vs 100」两臂是等价的（0.25.2 的读数就是这么来的）。
    pool: Number.isFinite(RERANK_CFG_POOL) ? RERANK_CFG_POOL : undefined,
    cjkPool: Number.isFinite(RERANK_CFG_CJK_POOL) ? RERANK_CFG_CJK_POOL : undefined,
    // 显式给池就是「钉住这个数」：不再按 4k 自动加深（0.26.4 的 autoDepth 语义）。
    poolAuto: Number.isFinite(RERANK_CFG_POOL) ? false : undefined,
    cjkPoolAuto: Number.isFinite(RERANK_CFG_CJK_POOL) ? false : undefined,
    requireFrom: RERANK_REQUIRE
      ? pathToFileURL(join(RERANK_REQUIRE, 'package.json')).href
      : import.meta.url,
    memoryHome: join(tmpdir(), 'dsh-bench-rerank'),
    log: (m) => console.log(m),
    warn: (m) => console.warn(m),
  })
  rerankProvider = rr.provider
  // [2026-12-05] 同一进程里重排（onnxruntime-node 1.31 / API 31）与稠密
  // （@huggingface/transformers 内嵌 onnxruntime-node 1.30 / API 30）各带一份 ORT，
  // 谁先进场谁定 API 版本：稠密先加载会让重排直接崩「API version [31] is not available」。
  // 产品路径在 lib/index.js:470 先跑 `rerank.preload()` 把这颗雷拆了，bench 这边补上同一句，
  // 否则 `--dense=on --rerank=on` 这两条臂根本跑不起来（0.40.0 复测时踩到）。
  if (typeof rr.preload === 'function') await rr.preload()
  console.log(`[rerank] ${RERANK_MODEL || rr.modelDir} weight=${rr.status().weight} pool=${RERANK_POOL} cfgPool=${Number.isFinite(RERANK_CFG_POOL) ? RERANK_CFG_POOL : '默认'}`)
}
// [macro-memory 0.17.0 · W3] 两个回滚面的量化开关。计划 §1.4 明令「两档各跑一次、差值同框记进
// docs/EVAL-CLAIMS.md，不许只报开着那一档」——所以这两个参数必须存在，且默认值就是出厂默认值。
//   --expose=on|off  → `bandExpose`（默认 on）
//   --guard=on|off   → `emptyGuard`（默认 off）
// 口径：两者都作用在下面那一行顺序路 `Meow.search(...)` 上（`search` 读 `opts.expose` 与
// `opts.emptyGuard`，与工具层 `memory_search` 是同一段代码）。`bandKeep: false` 固定不变，
// 所以「档位」这一档只影响 `_bandOut` 与回执字段，不影响排序——这正是两档必须逐位相同的理由。
const ONOFF = (name, dflt) => {
  const v = flag(name, dflt)
  if (v === 'on') return true
  if (v === 'off') return false
  console.error(`--${name} 只认 on / off，收到：${JSON.stringify(v)}`)
  process.exit(2)
}
// [0.36.3] 通用权重覆盖：`--tune=contextW:0.75`（可重复）。给「先验常数的折间稳定性」用——
// 逐常数取几档、每档跑一遍，看每一折的最优档是不是同一个；各折最优分散就说明那个常数在拟合噪声。
// 只认下面这张白名单：打错字当场 exit 2，免得跑完十几轮才发现量的是幻觉。
// 与上面那些 `--xxx=on|off` 的分工：那些是「能退回去」的证据（关掉与不装同解），这个只扫数值，
// 不带 `--tune` 时逐位等于旧行为。
const TUNE_ALLOW = ['contextW', 'statementW', 'proxRareW', 'proxAdjW', 'orderW', 'enumW', 'relW', 'causalW', 'verW', 'answerTypeW', 'hop2W', 'dateAnchorW', 'contextWindow']
const TUNES = {}
for (const raw of process.argv.filter((a) => a.startsWith('--tune=')).map((a) => a.slice('--tune='.length))) {
  const cut = raw.lastIndexOf(':')
  const name = cut > 0 ? raw.slice(0, cut) : ''
  const val = cut > 0 ? Number(raw.slice(cut + 1)) : NaN
  if (!TUNE_ALLOW.includes(name)) {
    console.error(`--tune 不认这个键：${JSON.stringify(name)}（可用：${TUNE_ALLOW.join(' / ')}）`)
    process.exit(2)
  }
  if (!Number.isFinite(val)) {
    console.error(`--tune 的值必须是数字：${JSON.stringify(raw)}`)
    process.exit(2)
  }
  TUNES[name] = val
}
if (Object.keys(TUNES).length) console.log(`[tune] ${Object.entries(TUNES).map(([k, v]) => `${k}=${v}`).join(' ')}`)
const EXPOSE = ONOFF('expose', 'on')
const GUARD = ONOFF('guard', 'off')
// [macro-fusion 0.19.0 · F48] 第二跳发起器的回滚面：`--hop2=on|off`（默认 on）。关掉时 `Meow.search`
// 收到 `hop2: false`，候选池也不放宽（逐位退回 F46 那一版）。这是「能退回去」的唯一证据。
const HOP2 = ONOFF('hop2', 'on')
// [macro-memory 0.19.0 · W5 F4] 否定识别的第三个回滚面：`--negation=on|off`（默认 on）。
// 口径与上面两个一样——作用在 `Meow.search(...)` 这一行上，判据与工具层共用
// `applyNegationDamp`（`search` 读 `opts.negation`）。计划 §2 F4 要求「改动前后各一档、差值同框」，
// 所以这个参数必须存在，且默认值就是出厂默认值。
const NEGATION = ONOFF('negation', 'on')
// [macro-fusion 0.19.0 · F25] 陈述句先验的回滚面：`--statement=on|off`（默认 on）。
// 关掉时 `Meow.search` 收到 `statementW: 1`，逐位退回 F23 那一版（顺序与读数都不变）。
const STATEMENT = ONOFF('statement', 'on')
// [macro-fusion 0.19.0 · F26] 罕见词/相邻词重排的回滚面：`--prox=on|off`（默认 on）。关掉时
// `Meow.search` 收到 `prox: false`，逐位退回 F25 那一版——这一档是「能退回去」的唯一证据。
const PROX = ONOFF('prox', 'on')
// [macro-fusion 0.19.0 · F28] 顺序意图先验的回滚面：`--order=on|off`（默认 on）。关掉时
// `Meow.search` 收到 `order: false`，逐位退回 F26 那一版。
const ORDER = ONOFF('order', 'on')
// [macro-fusion 0.19.0 · F30] 枚举意图先验的回滚面：`--enum=on|off`（默认 on）。闸认的是中文
// 枚举词（哪些/分别/各），LoCoMo 的问句是英文，两档本应逐位相同——这条开关就是用来量
// 「本应」到底成不成立。
const ENUM = ONOFF('enum', 'on')
// [macro-fusion 0.19.0 · F53] P1 留一审计的三个回滚面（默认 on）。F52 之前这三道先验只能靠
// 数值旋钮间接关（relW:0 / causalW:0 / versionRefW:0），量不清「关掉它」与「权重调小」的差别；
// 硬关到位后每道先验都能单独摘掉，逐道跑一次就能读出各自的边际贡献。
const REL_TIME = ONOFF('rel-time', 'on')
const CAUSAL = ONOFF('causal', 'on')
const VER_REF = ONOFF('version-ref', 'on')
// F26 三根旋钮（只给网格用，出厂值就在引擎常量里）：0 表示这一项不参与。
const PROX_RARE = Number(flag('prox-rare', NaN))
const PROX_ADJ = Number(flag('prox-adj', NaN))
const PROX_DF = Number(flag('prox-df', NaN))
// F26a 融合池保底深度（出厂 80）：`--pool=40` 逐位退回 F25 那一版（池深 40）。
const POOL = Number(flag('pool', NaN))
// [macro-memory 0.19.0 · W5 F5] 会话上下文两段式的回滚面：`--context=on|off`（默认 on）。
// 关掉时 `Meow.search` 走单段路，与 0.19.0 之前的读数逐位相同——这条是「能退回去」的唯一证据。
// `--context-window=N` 只给实验用（默认 4，跟出厂的 `contextWindow` 一致；F45 起由 2 调到 4）。
const CONTEXT = ONOFF('context', 'on')
const CONTEXT_WINDOW = Number(flag('context-window', 4))
// F49 配对检验的原料出口：`--rows=<out.json>` 把逐题命中 id 落盘（默认空 = 不写、行为不变）。
// 有了逐题行，`tools/bench-fold.mjs` 才能在**同一批题**上算配对的赢/输（McNemar），
// 而不是拿「两次总分之差」当证据——总分把 1,531 题压成一个数，噪声约 1.1pp 就埋在里头。
const ROWS_OUT = String(flag('rows', ''))
// [0.51.5 研究] CE 形状诊断出口：每行记下该题交给精排的全部候选（词法分 + CE logit）。
// 默认空 = 不写；只为离线比较不同归一化（minmax / winsor / 分位裁剪）服务，不参与排序。
const CE_DUMP = String(flag('ce-dump', ''))
// [macro-fusion 0.20.0 · F55] 绝对日期锚的评测面：`--date-anchor=off` 关掉（老口径），
// `--date-anchor-w=N` 覆盖权重。LoCoMo 的对话轮本身没有时间戳，这里按 `session_N_date_time`
// 给每轮挂上「那天中午」——同一会话同一天，正是这条先验要认的东西。
const DATE_ANCHOR = ONOFF('date-anchor', 'on')
const DATE_ANCHOR_W = Number(flag('date-anchor-w', NaN))
// [0.29.0 · R1] 连段抑制的实验面：`--spread=on` 打开（默认 off，逐位不变），
// `--spread-cap=N` / `--spread-decay=F` 覆盖引擎常量（默认同域 2 条、此后每条 ×0.6）。
const SPREAD = ONOFF('spread', 'off')
const SPREAD_CAP = Number(flag('spread-cap', NaN))
const SPREAD_DECAY = Number(flag('spread-decay', NaN))
// [0.29.0 · P1] 出口形态的实验面：`--ctx-text=turn` 让每条命中只给自己的正文（邻域只参与打分），
// 默认 `blob` 与既有读数逐位相同。它改的是重排模型看到的文本，命中 id 集合会变，必须成对跑。
const CTX_TEXT = String(flag('ctx-text', 'blob')).toLowerCase() === 'turn' ? 'turn' : 'blob'
const DIAG = DEPTH !== K

if (!DATA || !existsSync(DATA)) {
  console.error('需要数据集：node tools/bench-locomo.mjs --data=<locomo10.json>')
  console.error('  数据集从 OmniMemEval 仓库拿（data/locomo/locomo10.json），本仓不内置。')
  process.exit(2)
}
if (DIAG) {
  console.error(
    `(诊断口径) depth=${DEPTH} ≠ k=${K}：recall@k / 平均取回 / 空位浪费 / 溢出 这四个读数不可与 k=depth 的读数互比。`,
  )
}

const raw = readFileSync(DATA, 'utf8')
const dataSha = createHash('sha256').update(raw).digest('hex').slice(0, 12)
const data = JSON.parse(raw)

/** 一条对话轮 → 一条记忆。`title` 留空，`keywords` 留空：这里量的是正文的词面。
 *  [F55] 顺带把 `session_N_date_time`（形如 `1:56 pm on 8 May, 2023`）解析成本地时间戳挂在
 *  `updated_at` 上：绝对日期锚要的就是「这条属于哪一天」。解析不出来的会话不挂时间戳，
 *  那条先验对它们恒空转（与没有时间戳的老库同一行为）。 */
const MONTHS = { january: 0, february: 1, march: 2, april: 3, may: 4, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 }
const sessionStamp = (conv, key) => {
  const raw = String(conv[`${key}_date_time`] ?? '')
  const m = /(\d{1,2})\s+([A-Za-z]+),?\s*(\d{4})/.exec(raw)
  if (!m) return 0
  const mo = MONTHS[m[2].toLowerCase()]
  if (mo === undefined) return 0
  return new Date(Number(m[3]), mo, Number(m[1]), 12, 0, 0).getTime()
}
// [R2 · 2026-11-29] 窗口粒度开关：`--win=1` 是原行为（逐位一致），`--win=3` = 前后各一轮拼进同一条文档。
const WIN = Number(flag('win', 1))
// [R3 · 2026-11-29] 软上下文：内容不动（返回的仍是单轮），只把前后各 N 轮的**原文**挂进
// `keywords`——引擎把 keywords 拼进词频与 rerank 的 hay，于是「问题词在邻居轮里、答案在本轮」
// 这类中文多轮题能匹配上。这是 R2「块粒度」的替代形态：块给召回，轮给展示。
const SOFTCTX = Number(flag('softctx', 0))
// [R4 · 2026-11-29] 疑问词剥离：中文问句里的「几点/什么/多少/为什么」是**提问格式**，
// 不是记忆里会出现的内容（金标写的是「十二点半睡」，不会写「几点睡」）。剥掉它们，
// 让 query 落回真正承载语义的那几个词。参数是正则源串，空 = 不剥（默认，逐位不变）。
const STRIP_Q = String(flag('strip-q', ''))
const STRIP_RE = STRIP_Q ? new RegExp(STRIP_Q, 'gi') : null
// [0.29.0 · R2] RM3 伪相关反馈（实验面，默认 0 = 关、读数逐位不变）：先拿原问句取一遍，
// 从前 `--rm3-docs` 条的正文里挑 idf 最高的 `--rm3-terms` 个词拼回问句再检索。
// 目的是治「问句用词与记忆用词不同」这一类漏召回；拼词会稀释 cover，所以必须与不拼那一臂对比着看。
// [0.29.0 · R3] 窗口口径（默认关）：精确轮次之外，另记「金标落在返回片段的 ±contextWindow 轮内」。
// 产品里一条命中返的是前后各 contextWindow 轮，用户看到的是片段而不是单轮；只报精确轮次会低估实效。
// 开关默认关，读数与旧口径逐位不变；打开只多打印一行 `win@k`，不改任何排序。
const WIN_METRIC = String(flag('win-metric', '')) === 'on'
// [0.29.0 · K1] 片段打包的评测面：`--pack=on` 在取回之后把同一段相邻轮并成一块，
// 名次与 win@k 都按「用户实际看到的第 k 块」计。默认关，读数与旧口径逐位不变。
const PACK = String(flag('pack', '')) === 'on'
const PACK_ANCHOR = String(flag('pack', '')) === 'anchor'
const PACK_ON = PACK || PACK_ANCHOR
const winAgg = { 1: 0, 3: 0, 5: 0, 10: 0, 20: 0, n: 0 }
const turnOf = (id) => {
  const m = /^D(\d+):(\d+)$/.exec(String(id ?? ''))
  return m ? { sess: Number(m[1]), no: Number(m[2]) } : null
}
const RM3 = Math.max(0, Number(flag('rm3', 0)) || 0)
const RM3_TERMS = Math.max(1, Number(flag('rm3-terms', 8)) || 8)
const RM3_DOCS = Math.max(1, Number(flag('rm3-docs', 5)) || 5)
const RM3_STOP = new Set('the a an and or but if then than that this these those of in on at to for with from by as is are was were be been being it its he she they them his her their our your my me we you i not no do does did has have had will would can could should may might must about into over under more most other some such only own same so too very just also what when where who whom which why how'.split(' '))
const rm3Terms = (text) => {
  const out = []
  const t = String(text ?? '').toLowerCase()
  for (const m of t.matchAll(/[a-z][a-z0-9']+/g)) {
    const w = m[0].replace(/'s$/, '')
    if (w.length >= 3 && !RM3_STOP.has(w)) out.push(w)
  }
  // 中文：双字滑窗当词（与引擎的召回粒度对齐到「近似」即可，反馈只用来挑词）
  for (const m of t.matchAll(/[\u4e00-\u9fff]+/g)) {
    const s = m[0]
    for (let i = 0; i + 2 <= s.length; i += 1) out.push(s.slice(i, i + 2))
  }
  return out
}
const buildDf = (docs) => {
  const df = new Map()
  for (const d of docs) {
    for (const w of new Set(rm3Terms(d.content))) df.set(w, (df.get(w) ?? 0) + 1)
  }
  return df
}
const expandQuery = (q, hits, df, nDocs) => {
  const tf = new Map()
  for (const h of hits.slice(0, RM3_DOCS)) for (const w of rm3Terms(h.content)) tf.set(w, (tf.get(w) ?? 0) + 1)
  const qSet = new Set(rm3Terms(q))
  const scored = []
  for (const [w, c] of tf) {
    if (qSet.has(w)) continue
    const d = df.get(w) ?? 0
    if (d <= 0 || d > nDocs * 0.5) continue
    scored.push([w, c * Math.log(1 + nDocs / d)])
  }
  scored.sort((a, b) => b[1] - a[1])
  const picked = scored.slice(0, RM3_TERMS).map((x) => x[0])
  return picked.length > 0 ? `${q} ${picked.join(' ')}` : q
}
// [0.26.6] 开关不能只看「出现过」：`--dense=off` 以前也算真（`'' !== 'off'`），于是「显式关掉」
// 反而打开了稠密，读数看着像「关掉也一模一样」。这里按值判，on/空值才算开，off/0/false/no 算关。
const onOff = (name) => {
  const v = flag(name, '')
  if (v === true) return true
  const s = String(v).trim().toLowerCase()
  return s !== '' && s !== 'off' && s !== '0' && s !== 'false' && s !== 'no'
}
const DENSE_MODE = onOff('dense')
const DENSE_ALL = onOff('dense-all')
// [0.51.6 研究] `--union=dense` 是显式点名要并集；稠密没就绪时静默退回纯 CE，
// 读数会变成「并集无害/无效」的假实验（本轮就先踩了一次）。默认直接失败，
// 要故意量回退行为得写 `--union-strict=off`。
const UNION_STRICT = String(flag('union-strict', 'on')).trim().toLowerCase() !== 'off'
// [0.25.2] 第二遍回执不再截到 K：让 CE 看到整池（产品路是「排全库 → 打分 → 才裁到 k」）。
const WIDE_FINAL = String(flag('wide-final', '')) === 'on'
// [0.25.2] 产品口径：memory_search 的真实路是「先给全库排序 → CE 只打前 POOL 条 → 排序 → 才裁到 k」，
// 而 bench 默认两遍法先裁到 k=20 再打分，天然看不到「词法第 21–24 名被 CE 提上来」这条。
// --rank-all=on 把第一遍的 k 开到 docs.length、最后再裁到 K，读数才与用户真正看到的一致。
const RANK_ALL = String(flag('rank-all', '')) === 'on'
// [0.51.5] 并集实验最容易踩的坑：没有 `--rank-all=on` 时第一遍只返回 k 条，词法池被 k 截断，
// `--rpool=40` 也只是在这 k 条里切前 40，量出来的并集增益会偏小。产品是全库排序后取 40，这里直接说破。
if (UNION === 'dense' && !RANK_ALL) {
  console.error('[union] 没有 --rank-all=on：第一遍只取 k 条，词法池被 k 截断；要量产品口径请加 --rank-all=on --rpool=40')
}
const RESCUE_MAX = Number(flag('rescue-max', NaN))
const RESCUE_COS = Number(flag('rescue-cos', NaN))
const RESCUE_COVER = Number(flag('rescue-cover', NaN))
// [W3 · 2026-11-30] 结论已定：rescue 默认关、折尾默认不折（都改成要在参数里点名才生效）。
// 保留这两个旗标是为了还能复现旧读数：
//   --dense-rescue=on   显式走 rescueByDense（旧的「补 2 条 + 折尾」路径）
//   --rescue-tail=drop  显式折尾（配合上面那条才有意义）
//   --dense-fuse        显式全量 RRF（跳过覆盖度门控）
const RESCUE_TAIL = String(flag('rescue-tail', 'keep'))
const DENSE_FUSE = flag('dense-fuse', '') !== ''
const DENSE_RESCUE_ON = String(flag('dense-rescue', '')) === 'on'
// [W3] fuse 的覆盖度闸门：不传走引擎默认 0.6；传 0 等于「词法有把握时绝不并票」。
const FUSE_COVER = Number(flag('fuse-cover', NaN))
const COVER_CALIB = flag('cover-calib', '') !== ''
const calib = []
const qtext = (q) => {
  const s = String(q.question ?? '')
  if (!STRIP_RE) return s
  return s.replace(STRIP_RE, ' ').replace(/\s+/g, ' ').trim()
}
const turnsOf = (sample) => {
  const out = []
  const conv = sample.conversation ?? {}
  for (const key of Object.keys(conv)) {
    if (!/^session_\d+$/.test(key)) continue
    const ts = sessionStamp(conv, key)
    const arr = conv[key] ?? []
    for (let i = 0; i < arr.length; i += 1) {
      const t = arr[i]
      // [R2 · 2026-11-29] 单轮切片是多跳题接不上的直接原因：两条证据分属两个 dia_id，一次检索只命得中一条。
      // 先把同 session 的前后邻居拼进同一条文档，量「块粒度值多少」；`--win=1` 时逐字节与旧行为一致。
      const content =
        WIN > 1
          ? arr
              .slice(Math.max(0, i - (WIN - 1)), Math.min(arr.length, i + WIN))
              .map((x) => `${x.speaker}: ${x.text}`)
              .join(' ')
          : `${t.speaker}: ${t.text}`
      // [0.24.7 · P0-2] `--title=on`：给每条对话轮补上真机里的 title（`session_N <日期>`），
// 这样「CE 配对文本带不带 title」才量得出来。默认 off，语料与 0.21.0 逐字节相同。
const row = {
  id: t.dia_id,
  title: TITLE_ON ? `${key} ${ts > 0 ? new Date(ts).toISOString().slice(0, 10) : ''}`.trim() : '',
  content,
  keywords: [],
  session: key,
}
      if (SOFTCTX > 0) {
        const lo = Math.max(0, i - SOFTCTX)
        const hi = Math.min(arr.length, i + SOFTCTX + 1)
        const kw = []
        for (let j = lo; j < hi; j += 1) if (j !== i) kw.push(arr[j].text)
        row.keywords = kw
      }
      if (ts > 0) row.updated_at = ts
      out.push(row)
    }
  }
  return out
}
const rankOf = (hits, id) => {
  for (let i = 0; i < hits.length; i += 1) {
    const h = hits[i]
    if (h.id === id) return i
    // [0.29.0 · K1] 打包后一块覆盖多轮：金标落在块的 ids 里，就算这一块命中。
    if (Array.isArray(h.ids) && h.ids.includes(id)) return i
  }
  return -1
}
const pct = (n, d) => (d > 0 ? n / d : 0)
const f4 = (x) => x.toFixed(4)

// [R0 · 2026-11-29] hit@3：hit@1 与 hit@5 之间那 1pp 差距到底是多少题，只有 hit@3 能回答；
// 延迟单独收一份样本（只计引擎本体那一次，不算 rerank 的第二遍）。
const latMs = []
const ks = [1, 3, 5, 10, K].filter((k, i, a) => k > 0 && a.indexOf(k) === i).sort((a, b) => a - b)
const agg = {
  n: 0,
  docs: 0,
  hit: Object.fromEntries(ks.map((k) => [k, 0])),
  mrr: 0,
  recall: 0,
  recallOld: 0,
  retrieved: 0,
  empty: 0,
  // v2 加层
  waste: 0,
  overflow: 0,
  firstRank: { 1: 0, '2-5': 0, '6-k': 0, miss: 0 },
  kCurve: {},
  slice: { early: { n: 0, hit: 0, rec: 0 }, mid: { n: 0, hit: 0, rec: 0 }, late: { n: 0, hit: 0, rec: 0 } },
  cross: { n: 0, hit: 0, rec: 0 },
  single: { n: 0, hit: 0, rec: 0 },
  hops: { h1: { n: 0, hit: 0, all: 0 }, h2: { n: 0, hit: 0, all: 0 }, h3: { n: 0, hit: 0, all: 0 } },
  allHit: 0,
}
// [R0 · 2026-11-29] 分类号 → 官方名字。CHANGELOG 里裸写「cat3」指的是哪一批，必须靠这张表钉死：
// LoCoMo 官方 cat1=multi-hop / cat2=temporal / cat3=open-domain / cat4=single-hop / cat5=adversarial。
const CAT_NAME = { 1: 'multi-hop', 2: 'temporal', 3: 'open-domain', 4: 'single-hop', 5: 'adversarial' }
const catLabel = (c) => {
  const n = Number(String(c).replace(/^cat/, ''))
  return Number.isFinite(n) && CAT_NAME[n] ? `${c}·${CAT_NAME[n]}` : c
}
const skippedByCat = new Map()
const byCat = new Map()
const byGold = new Map()
const bySize = new Map()
const curveKs = [1, 5, 10, 20, 50].filter((k) => k > 0)
const CURVE_KS = [...new Set([...curveKs, K])].sort((a, b) => a - b)
for (const k of CURVE_KS) agg.kCurve[k] = 0

const hardCases = []
// F49：逐题行（默认空数组、不写文件）。`s` 是对话序号——配对检验按 `s % folds` 切折。
const rowsOut = []
if (CE_DUMP) {
  mkdirSync(dirname(CE_DUMP), { recursive: true })
  writeFileSync(CE_DUMP, '')
}
let sampleSeen = 0
for (const sample of data) {
  const si = sampleSeen
  const docs = turnsOf(sample)
// [2026-11-29 实测] rerank 的配对文本只有 content（`lib/rerank/provider.js:33` textOf），
// 所以 keywords 只影响召回、不影响精排——不需要额外开关去「让精排只看轮」。
// [2026-11-29] bench 把 docs 直接传进引擎，绕过了插件的写入路径，所以向量一条都没编过
// （denseRank 只对「已有向量」的条目算余弦，见引擎 :15006/:15011）。要量稠密，先显式预热一次。
if (DENSE_MODE) {
  const warm = await Meow.denseWarm(docs, {})
  const st = Meow.denseStatus()
  DENSE_STATE = st.state
  console.log(`[dense] warm state=${warm.state} embedded=${warm.embedded} cached=${warm.cached} model=${st.model} dim=${st.dim}`)
}
// [2026-12-05 · 0.41.0] 并集实验也要向量：`--union=dense` 只有词法模式时不走上面那段，向量一条都没编过，
// `denseRank` 会安静地返回 null（余弦算不出来），实验就变成一个假绿的「并集无害」。
if (!DENSE_MODE && UNION === 'dense') {
  const warm = await Meow.denseWarm(docs, {})
  const st = Meow.denseStatus()
  DENSE_STATE = st.state
  console.log(`[union] dense warm state=${warm.state} embedded=${warm.embedded} cached=${warm.cached} model=${st.model} dim=${st.dim}`)
}
if (UNION === 'dense' && UNION_STRICT && DENSE_STATE !== 'ready') {
  const dst = Meow.denseStatus()
  console.error('[union] 稠密未就绪：--union=dense 会静默退化为纯 CE，拒绝把这次运行当成并集读数。')
  console.error(`[union] 当前 state=${DENSE_STATE} err=${dst?.err ?? '未报告'}；修好模型/模块后重跑，或显式加 --union-strict=off 量回退。`)
  process.exit(3)
}
// 所以 keywords 只影响召回、不影响精排 —— 不需要额外开关去「让精排只看轮」。

  agg.docs += docs.length
  const rm3Df = RM3 > 0 ? buildDf(docs) : null
  const goldIds = new Set(docs.map((d) => d.id))
  const sidOf = new Map(docs.map((d) => [d.id, d.session]))
  const allSessionNos = Object.keys(sample.conversation ?? {})
    .filter((key) => /^session_\d+$/.test(key))
    .map((key) => Number(key.slice('session_'.length)))
  const maxSess = allSessionNos.length > 0 ? Math.max(...allSessionNos) : 0
  const rows = (sample.qa ?? []).filter((q) => (CAT5 ? Number(q.category) === 5 : Number(q.category) !== 5))
  for (const q of rows) {
    if (LIMIT > 0 && agg.n >= LIMIT) break
    let gold
    let goldAll
    if (CAT5) {
      // cat5 没有可解析证据：整题参与「空手率」统计，不参与 hit
      gold = []
      goldAll = []
    } else {
      goldAll = [...new Set((q.evidence ?? []).filter((e) => goldIds.has(e)))]
      if (goldAll.length === 0) {
        // 证据里的 dia_id 在 turnsOf 构造的 docs 里找不到 → 这道题没有可判定的金标，必须记账，
        // 否则读者只会看到「1,531 问」而不知道官方是 1,540（cat3 少 7、cat1/cat2 各少 1）。
        const sk = `cat${q.category ?? '?'}`
        skippedByCat.set(sk, (skippedByCat.get(sk) ?? 0) + 1)
        continue
      }
      gold = goldAll
    }
    const FIRST_K = Number.isFinite(RPOOL) ? Math.max(RPOOL, K) : Math.max(DEPTH, 1)
    const SEARCH_OPTS = { k: FIRST_K, bandKeep: false, expose: EXPOSE, emptyGuard: GUARD, negation: NEGATION, context: CONTEXT, contextWindow: CONTEXT_WINDOW, statement: STATEMENT ? undefined : false, prox: PROX ? undefined : false, order: ORDER ? undefined : false, enum: ENUM ? undefined : false,
      relTime: REL_TIME ? undefined : false, causal: CAUSAL ? undefined : false, versionRef: VER_REF ? undefined : false,
      // [macro-fusion 0.20.0 · F55] 绝对日期锚的回滚面与权重覆盖。
      dateAnchor: DATE_ANCHOR ? undefined : false,
      dateAnchorW: Number.isFinite(DATE_ANCHOR_W) ? DATE_ANCHOR_W : undefined,
  proxRareW: Number.isFinite(PROX_RARE) ? PROX_RARE : undefined,
  proxAdjW: Number.isFinite(PROX_ADJ) ? PROX_ADJ : undefined,
  proxDf: Number.isFinite(PROX_DF) ? PROX_DF : undefined,
  contextDeep: Number.isFinite(POOL) ? POOL : undefined,
  hop2: HOP2,
  // [0.29.0 · R1] 连段抑制：默认关，`--spread=on` 才把开关交给引擎。
  spread: SPREAD,
  ...(Number.isFinite(SPREAD_CAP) ? { spreadCap: SPREAD_CAP } : {}),
  ...(Number.isFinite(SPREAD_DECAY) ? { spreadDecay: SPREAD_DECAY } : {}),
  // [0.29.0 · P1] 出口形态：只有显式 `--ctx-text=turn` 才下发，旧命令行逐位不变（引擎默认 blob）。
  ...(CTX_TEXT === 'turn' ? { contextText: 'turn' } : {}),
  denseAll: DENSE_ALL,
  // [2026-11-29] 稠密兜底的三道门槛本来就是 opts 可覆盖的（引擎 :15266 / :15187 / :15188），
  // 这里只是把旋钮接出来——量「救命」改成「补位」值不值得。
  ...(Number.isFinite(RESCUE_MAX) ? { rescueMax: RESCUE_MAX } : {}),
  ...(Number.isFinite(RESCUE_COS) ? { rescueCos: RESCUE_COS } : {}),
  ...(Number.isFinite(RESCUE_COVER) ? { rescueCover: RESCUE_COVER } : {}),
  ...(DENSE_FUSE ? { denseFuse: true } : {}),
  ...(RESCUE_TAIL === 'drop' ? { rescueDropTail: true } : {}),
  ...(DENSE_RESCUE_ON ? { denseRescue: true } : {}),
  ...(Number.isFinite(FUSE_COVER) ? { denseFuseCover: FUSE_COVER } : {}),
  ...(Number.isFinite(DENSE_TOP) ? { denseTop: DENSE_TOP } : {}),
  ...(Number.isFinite(DENSE_W) ? { denseWeight: DENSE_W } : {}),
  ...(DENSE_QPREFIX !== '' ? { denseQueryPrefix: DENSE_QPREFIX } : {}),
  // [0.36.3] 放最后：`--tune` 是「显式点名要覆盖」的意思，同名键以它为准。
  ...TUNES,
}
    const __t0 = performance.now()
    const FIRST_OPTS = { ...(RANK_ALL ? { ...SEARCH_OPTS, k: docs.length } : SEARCH_OPTS), ...(RERANK ? { rerank: true } : {}) }
    // [0.29.0 · R2] RM3：反馈用第一遍的前 RM3_DOCS 条，拼词后重取（只改问句，不改引擎）。
    let queryText = qtext(q)
    if (RM3 > 0 && rm3Df) {
      const fb = DENSE_MODE ? await Meow.searchHybrid(queryText, docs, { ...FIRST_OPTS, k: RM3_DOCS }) : Meow.search(queryText, docs, { ...FIRST_OPTS, k: RM3_DOCS })
      queryText = expandQuery(queryText, fb, rm3Df, docs.length)
    }
    let hits = DENSE_MODE ? await Meow.searchHybrid(queryText, docs, FIRST_OPTS) : Meow.search(queryText, docs, FIRST_OPTS)
    latMs.push(performance.now() - __t0)
    // [rerank 0.21.0 · F56] 两遍法：第一遍取序 → 只把前 RERANK_POOL 条交给真 provider 打分 →
    // 带着分数重跑一次（引擎在尾部 crossRerank 里按批内 min-max 加 `w·top`）。
    if (RERANK && hits.length > 1) {
      const pool = hits.slice(0, Math.max(2, Number.isFinite(RPOOL) ? RPOOL : RERANK_POOL))
      // [2026-12-05 · 0.41.0] 并集候选：稠密那一路的 top-N 里，池子里还没有的条目。
      // 交给 provider 一起打分（provider 侧还会按 cfgPool 裁一次，实验时记得把
      // `--rerank-cfg-pool` 开到 `pool + union` 之上，否则并集刚加进来就被裁掉）。
      let unionIds = []
      if (UNION === 'dense') {
        try {
          const dr = await Meow.denseRank(queryText, docs, { denseTop: Math.max(UNION_K, pool.length) })
          if (dr && Array.isArray(dr.ranked)) {
            const have = new Set(pool.map((h) => String(h.id)))
            unionIds = dr.ranked.filter((x) => !have.has(String(x.id))).map((x) => String(x.id)).slice(0, Math.max(0, UNION_K))
          }
        } catch { unionIds = [] }
      }
      const scoring = unionIds.length > 0 ? pool.concat(unionIds.map((id) => ({ id }))) : pool
      // [0.51.6 研究] 与生产路径 `vendor/meow-memory/lib/index.js:11331` 同形：`k` 让 provider 按 4k 自动加深，
      // `extra` 保证尾部并集候选不会被池上限裁掉。注意：bench 不显式给 `--rerank-cfg-pool` 时
      // provider 的池是 0（不截断），所以传不传这两个参数读数一致；只有实验者把 `cfgPool`
      // 钉在 40 时，少了 `extra` 才会把并集裁掉——那时才是假实验。
      const got = await rerankProvider({ query: queryText, docs, hits: scoring, k: K, extra: unionIds.length })
      // [0.51.6 研究] 并集实验的假绿守卫：provider 返回后逐条核对“补进来的候选真的拿到 CE 分”。
      // 显式钉住 `--rerank-cfg-pool` 时，漏传 `extra` 会让并集候选带着底分进候选、没进 CE，
      // 读数却看着像“并集有效/无效”。任何一条缺失就报出来。
      if (unionIds.length > 0 && got && got.scores) {
        const missing = unionIds.filter((id) => !got.scores.has(String(id)))
        if (missing.length > 0) console.warn(`[union] ${missing.length}/${unionIds.length} 条并集候选没有 CE 分（provider 截断或 id 不回写）：${missing.slice(0, 3).join(',')}`)
      }
      if (got && got.scores && got.scores.size > 0) {
        if (CE_DUMP) {
          const inPool = new Set(pool.map((h) => String(h.id)))
          appendFileSync(CE_DUMP, `${JSON.stringify({
            s: si,
            q: String(q.question ?? ''),
            c: Number(q.category ?? 0),
            gold,
            pool: pool.length,
            union: unionIds.length,
            cand: scoring.map((h) => {
              const id = String(h.id)
              return {
                id,
                lex: inPool.has(id) ? Number(h.score) : null,
                ce: Number(got.scores.get(id)),
                extra: inPool.has(id) ? 0 : 1,
              }
            }).filter((x) => Number.isFinite(x.ce)),
          })}\n`)
        }
        const second = { ...SEARCH_OPTS, k: RANK_ALL ? docs.length : WIDE_FINAL ? FIRST_K : Number.isFinite(RPOOL) ? K : FIRST_K, rerank: true, rerankWeight: got.weight, rerankScores: got.scores, rerankNorm: RERANK_NORM, ...(unionIds.length > 0 ? { rerankExtraHits: unionIds } : {}) }
        hits = DENSE_MODE ? await Meow.searchHybrid(queryText, docs, second) : Meow.search(queryText, docs, second)
        if (RANK_ALL && hits.length > K) hits = hits.slice(0, K)
      }
    }
    // [0.29.0 · K1] 片段打包：只动回执形态（条数 / content / ids），不改任何分数与次序。
    if (PACK_ON) hits = Meow.packHits(hits, docs, { window: CONTEXT_WINDOW, ...(PACK_ANCHOR ? { mode: 'anchor' } : {}) })
    let best = -1
    // [0.36.1] recall 的真口径：进前 K 的金标条数 / 金标总条数。
    // 旧写法是 `best >= 0 ? 1 / gold.length`，只认「至少命中一条」——gold 三条命中两条也记 1/3，
    // 既不是 recall 也不是 hitAny（0/1），两个定义都不是的混合量。PLAN-SCORE.md:77 把旧口径
    // 写成「多跳题按任一条进池算」，而按那个定义该记 1，代码记的却是 1/|gold|，读数和文档一直对不上。
    // 旧口径保留在 recallOld 里，历史读数仍可复现对照，不作废。
    let hitsInK = 0
    for (const g of gold) {
      const r = rankOf(hits, g)
      if (r >= 0 && (best < 0 || r < best)) best = r
      if (r >= 0 && r < K) hitsInK += 1
    }
    const recVal = gold.length > 0 ? hitsInK / gold.length : 0
    const recOld = best >= 0 && gold.length > 0 ? 1 / gold.length : 0
    // [W3] 词法置信度标定：门控 fuse 用 `hits[0].cover` 当闸门，但「cover 高就代表词法答得对」
    // 这个前提一直没被量过。这里额外跑一遍纯词法（只取 cover，不算分），把「榜首 cover」和
    // 「纯词法自己的名次」成对存下来，最后分桶看每个阈值下的精确率——门控该设 0.6 还是 0.2
    // 由数据说，不由手感说。只有 --cover-calib 时才跑，默认零开销。
    if (COVER_CALIB) {
      const lex0 = Meow.search(qtext(q), docs, { ...SEARCH_OPTS, k: K })
      let lexBest = -1
      for (const g of gold) {
        const r = rankOf(lex0, g)
        if (r >= 0 && (lexBest < 0 || r < lexBest)) lexBest = r
      }
      calib.push({
        cover: lex0.length > 0 ? Number(lex0[0].cover ?? -1) : -1,
        lex1: lexBest === 0 ? 1 : 0,
        lexIn: lexBest >= 0 && lexBest < K ? 1 : 0,
        best,
        n: gold.length,
      })
    }
    if (WIN_METRIC) {
      winAgg.n += 1
      const g = gold.map(turnOf).filter(Boolean)
      // [0.29.0 · K1] 一块覆盖多轮：块内任一轮落在金标 ±窗口内，就算这块覆盖到了。
      const list = hits.map((h) => (Array.isArray(h.ids) ? h.ids : [h.id]).map(turnOf).filter(Boolean))
      for (const kk of [1, 3, 5, 10, 20]) {
        let covered = false
        for (const ls of list.slice(0, kk)) {
          for (const l of ls) {
            for (const t of g) {
              if (t.sess === l.sess && Math.abs(t.no - l.no) <= CONTEXT_WINDOW) { covered = true; break }
            }
            if (covered) break
          }
          if (covered) break
        }
        if (covered) winAgg[kk] += 1
      }
    }
    agg.n += 1
    agg.retrieved += hits.length
    if (hits.length === 0) agg.empty += 1

    // 九维：空位浪费 / 溢出（两个方向分开）
    if (hits.length < K) agg.waste += (K - hits.length) / K
    if (hits.length > K) agg.overflow += (hits.length - K) / K

    // 九维：首命中四桶
    if (best === 0) agg.firstRank[1] += 1
    else if (best > 0 && best < 5) agg.firstRank['2-5'] += 1
    else if (best >= 5 && best < K) agg.firstRank['6-k'] += 1
    else agg.firstRank.miss += 1

    // 九维：k 曲线（用同一批 hits 按名次截断，不再多跑一遍引擎）
    for (const ck of CURVE_KS) if (best >= 0 && best < ck) agg.kCurve[ck] += 1

    for (const k of ks) if (best >= 0 && best < k) agg.hit[k] += 1
    if (best >= 0) agg.mrr += 1 / (best + 1)
    agg.recall += recVal
    agg.recallOld += recOld

    // 九维：多条金标「全命中」
    if (gold.length > 0) {
      const allIn = gold.every((g) => {
        const r = rankOf(hits, g)
        return r >= 0 && r < K
      })
      if (allIn) agg.allHit += 1
    }

    // 九维：跳数分层（按金标条数）
    if (gold.length > 0) {
      const hk = gold.length === 1 ? 'h1' : gold.length === 2 ? 'h2' : 'h3'
      agg.hops[hk].n += 1
      if (best >= 0 && best < K) agg.hops[hk].hit += 1
      const allIn = gold.every((g) => {
        const r = rankOf(hits, g)
        return r >= 0 && r < K
      })
      if (allIn) agg.hops[hk].all += 1
    }

    // 九维：跨 session + 时间切片（金标最早出现在第几个 session）
    if (gold.length > 0) {
      const sessSet = new Set(gold.map((g) => sidOf.get(g)))
      if (sessSet.size > 1) {
        agg.cross.n += 1
        if (best >= 0 && best < K) agg.cross.hit += 1
        agg.cross.rec += recVal
      } else {
        agg.single.n += 1
        if (best >= 0 && best < K) agg.single.hit += 1
        agg.single.rec += recVal
      }
      const earliest = Math.min(...gold.map((g) => Number(String(sidOf.get(g)).slice('session_'.length))))
      const pos = maxSess > 0 ? (earliest - 1) / maxSess : 0
      const band = pos < 1 / 3 ? 'early' : pos < 2 / 3 ? 'mid' : 'late'
      agg.slice[band].n += 1
      if (best >= 0 && best < K) agg.slice[band].hit += 1
      agg.slice[band].rec += recVal
    }

    const cat = `cat${q.category ?? '?'}`
    const a = byCat.get(cat) ?? { n: 0, hitK: 0, hit1: 0 }
    a.n += 1
    if (best === 0) a.hit1 += 1
    if (best >= 0 && best < K) a.hitK += 1
    byCat.set(cat, a)
    const gk = gold.length > 1 ? 'gold2+' : 'gold1'
    const g = byGold.get(gk) ?? { n: 0, hitK: 0, recall: 0, recallOld: 0 }
    g.n += 1
    if (best >= 0 && best < K) g.hitK += 1
    g.recall += recVal
    g.recallOld += recOld
    byGold.set(gk, g)
    const sizeKey = docs.length > 400 ? 'docs>400' : docs.length > 200 ? 'docs201-400' : 'docs<=200'
    const s = bySize.get(sizeKey) ?? { n: 0, hitK: 0 }
    s.n += 1
    if (best >= 0 && best < K) s.hitK += 1
    bySize.set(sizeKey, s)
    if (VERBOSE && !CAT5 && best !== 0) console.log(`  ${best < 0 ? '未命中' : '#' + (best + 1)}  ${q.question}`)
    if (ROWS_OUT) {
      rowsOut.push({
        s: si,
        q: String(q.question ?? ''),
        c: Number(q.category ?? 0),
        rank: best,
        gold: gold ?? [],
        ids: hits.map((h) => h.id),
        ...(PACK_ON ? { packs: hits.map((h) => h.pack ?? null), members: hits.map((h) => h.ids ?? [h.id]) } : {}),
        scores: hits.map((h) => (Number.isFinite(h.score) ? Number(h.score.toFixed(6)) : null)),
      })
    }
    if (DUMP_HARD && !CAT5 && best < 0) {
      hardCases.push({
        sample: sample.sample_id,
        question: q.question,
        category: q.category,
        gold_dia_ids: gold,
        answer: q.answer,
      })
    }
  }
  sampleSeen += 1
  if (LIMIT > 0 && agg.n >= LIMIT) break
}

const N = agg.n
const withCurve = CURVE || JSON_OUT || CAT5
const result = {
  tool: 'bench-locomo',
  version: 2,
  dataset: { path: DATA, sha256_12: dataSha, samples: sampleSeen, docs: agg.docs },
  params: { k: K, depth: DEPTH, diagnosticGauge: DIAG, cat5: CAT5 },
  total: {
    n: N,
    hitAt: Object.fromEntries(ks.map((k) => [k, Number(f4(pct(agg.hit[k], N)))])),
    mrr: Number(f4(pct(agg.mrr, N))),
    [`recallAt${K}`]: Number(f4(pct(agg.recall, N))),
    // 旧口径：`best >= 0 ? 1/|gold|`，只认「至少命中一条」。留着是为了让 0.36.0 及以前
    // 文档里的 recall 读数还能逐位对照（0.7429 / gold2+ 0.3212），不是现行定义。
    [`recallOldAt${K}`]: Number(f4(pct(agg.recallOld, N))),
    avgRetrieved: Number(pct(agg.retrieved, N).toFixed(2)),
    emptyRate: Number(f4(pct(agg.empty, N))),
  },
  latency: (() => {
    const s = [...latMs].sort((a, b) => a - b)
    const qp = (p) => (s.length ? Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(2)) : null)
    return { n: s.length, p50: qp(0.5), p95: qp(0.95), max: s.length ? Number(s[s.length - 1].toFixed(2)) : null }
  })(),
  byCategory: Object.fromEntries(
    [...byCat].sort().map(([c, a]) => [
      c,
      { n: a.n, hitAt1: Number(f4(pct(a.hit1, a.n))), [`hitAt${K}`]: Number(f4(pct(a.hitK, a.n))) },
    ]),
  ),
  byGoldCount: Object.fromEntries(
    [...byGold].sort().map(([c, a]) => [
      c,
      { n: a.n, [`hitAt${K}`]: Number(f4(pct(a.hitK, a.n))), [`recallAt${K}`]: Number(f4(pct(a.recall, a.n))), [`recallOldAt${K}`]: Number(f4(pct(a.recallOld ?? 0, a.n))) },
    ]),
  ),
  byCorpusSize: Object.fromEntries(
    [...bySize].sort().map(([c, a]) => [c, { n: a.n, [`hitAt${K}`]: Number(f4(pct(a.hitK, a.n))) }]),
  ),
  nineDims: withCurve
    ? {
        wasteRate: Number(f4(pct(agg.waste, N))),
        overflowRate: Number(f4(pct(agg.overflow, N))),
        firstRank: {
          '1': agg.firstRank[1],
          '2-5': agg.firstRank['2-5'],
          '6-k': agg.firstRank['6-k'],
          miss: agg.firstRank.miss,
          sumCheck: agg.firstRank[1] + agg.firstRank['2-5'] + agg.firstRank['6-k'] + agg.firstRank.miss,
        },
        kCurve: Object.fromEntries(CURVE_KS.map((k) => [k, Number(f4(pct(agg.kCurve[k], N)))])),
        slice: Object.fromEntries(
          ['early', 'mid', 'late'].map((b) => [
            b,
            {
              n: agg.slice[b].n,
              hitAtK: Number(f4(pct(agg.slice[b].hit, agg.slice[b].n))),
              [`recallAt${K}`]: Number(f4(pct(agg.slice[b].rec, agg.slice[b].n))),
            },
          ]),
        ),
        crossSession: {
          n: agg.cross.n,
          hitAtK: Number(f4(pct(agg.cross.hit, agg.cross.n))),
          [`recallAt${K}`]: Number(f4(pct(agg.cross.rec, agg.cross.n))),
          singleN: agg.single.n,
          singleHitAtK: Number(f4(pct(agg.single.hit, agg.single.n))),
          [`singleRecallAt${K}`]: Number(f4(pct(agg.single.rec, agg.single.n))),
        },
        hops: Object.fromEntries(
          ['h1', 'h2', 'h3'].map((h) => [
            h,
            {
              n: agg.hops[h].n,
              hitAtK: Number(f4(pct(agg.hops[h].hit, agg.hops[h].n))),
              allHitAtK: Number(f4(pct(agg.hops[h].all, agg.hops[h].n))),
            },
          ]),
        ),
        allHitAtK: Number(f4(pct(agg.allHit, N))),
      }
    : undefined,
}

if (DUMP_HARD && hardCases.length > 0) {
  writeFileSync(
    String(DUMP_HARD),
    JSON.stringify(
      {
        tool: 'bench-locomo',
        exportedAt: new Date().toISOString(),
        datasetSha: dataSha,
        k: K,
        engine: readFileSync(here + '../package.json', 'utf8').match(/"version"\s*:\s*"([^"]+)"/)?.[1] ?? '?',
        note: '某一刻的恒失败快照，不是事实来源；引擎一改就可能腐坏，用同一条命令重新生成。',
        count: hardCases.length,
        cases: hardCases,
      },
      null,
      2,
    ),
  )
  console.error(`已导出 ${hardCases.length} 道恒失败题 → ${DUMP_HARD}`)
}

if (ROWS_OUT) {
  writeFileSync(
    String(ROWS_OUT),
    JSON.stringify(
      {
        tool: 'bench-locomo-rows',
        version: 1,
        datasetSha: dataSha,
        k: K,
        params: { hop2: HOP2, context: CONTEXT, contextWindow: CONTEXT_WINDOW, rm3: RM3, rm3Terms: RM3_TERMS, rm3Docs: RM3_DOCS },
        n: rowsOut.length,
        rows: rowsOut,
      },
    ),
  )
  console.error(`已写出 ${rowsOut.length} 条逐题行 → ${ROWS_OUT}`)
}

if (JSON_OUT) {
  console.log(JSON.stringify(result, null, 2))
} else {
  const t = result.total
  const pre = DIAG ? '(诊断口径) ' : ''
  console.log(
    `数据集 ${dataSha} · ${sampleSeen} 段对话 / ${agg.docs} 条对话轮 / ${N} 问（剔 cat5${CAT5 ? '；本次只跑 cat5' : ''}）· k=${K}${DIAG ? ` depth=${DEPTH} deep=${Math.max(DEPTH * 2, 80)}` : ''} · negation=${NEGATION ? 'on' : 'off'}${WIN > 1 ? ` · win=${WIN}` : ''} · dense=${DENSE_MODE ? (DENSE_STATE === 'ready' ? 'on' : 'on（模型未就绪，实际回退词法）') : 'off（纯词法）'} · context=${CONTEXT ? 'on' : 'off'}@${CONTEXT_WINDOW}`,
  )
  console.log(
    `  hit@1 ${f4(t.hitAt['1'])}  hit@3 ${f4(t.hitAt['3'] ?? 0)}  hit@5 ${f4(t.hitAt['5'] ?? 0)}  hit@10 ${f4(t.hitAt['10'] ?? 0)}  hit@${K} ${f4(t.hitAt[String(K)])}  MRR ${f4(t.mrr)}  ${pre}recall@${K} ${f4(t[`recallAt${K}`])}（旧口径 ${f4(t[`recallOldAt${K}`] ?? 0)}）  ${pre}平均取回 ${t.avgRetrieved}  空回 ${f4(t.emptyRate)}`,
  )
  if (WIN_METRIC && winAgg.n > 0) {
    console.log(`  win@1 ${f4(winAgg[1] / winAgg.n)}  win@3 ${f4(winAgg[3] / winAgg.n)}  win@5 ${f4(winAgg[5] / winAgg.n)}  win@10 ${f4(winAgg[10] / winAgg.n)}  win@20 ${f4(winAgg[20] / winAgg.n)}  窗口 ±${CONTEXT_WINDOW} 轮（${winAgg.n} 题，金标落在任一返回片段内即算覆盖）`)
  }
  {
    const L = result.latency
    console.log(`  检索耗时 p50 ${L.p50}ms  p95 ${L.p95}ms  max ${L.max}ms  n=${L.n}（只计引擎本体那一次，不含 rerank 第二遍）`)
  }
  if (skippedByCat.size > 0) {
    const parts = [...skippedByCat].sort().map(([c, n]) => `${catLabel(c)}=${n}`)
    const total = [...skippedByCat.values()].reduce((s, n) => s + n, 0)
    console.log(`  跳过 ${total} 题（evidence 里的 dia_id 不在 turnsOf 的 docs 里，无可判定金标）：${parts.join('  ')}`)
  }
  for (const [c, a] of Object.entries(result.byCategory))
    console.log(`  ${catLabel(c)} n=${a.n} hit@1 ${a.hitAt1} hit@${K} ${a[`hitAt${K}`]}`)
  for (const [c, a] of Object.entries(result.byGoldCount))
    console.log(`  ${c} n=${a.n} hit@${K} ${a[`hitAt${K}`]} ${pre}recall@${K} ${a[`recallAt${K}`]}（旧口径 ${a[`recallOldAt${K}`] ?? 0}）`)
  for (const [c, a] of Object.entries(result.byCorpusSize)) console.log(`  ${c} n=${a.n} hit@${K} ${a[`hitAt${K}`]}`)

  // [W3] cover 标定表：每一档「词法榜首覆盖度」下面，词法自己答对多少、融合之后答对多少。
  // 门控阈值的正确读法就在这里——如果高 cover 档的 lex1 并没有更高，那 cover 就不是好闸门。
  if (COVER_CALIB && calib.length > 0) {
    const edges = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001, Infinity]
    console.log(`  ── 词法置信度标定（n=${calib.length}）──`)
    console.log(`  cover区间            题数  纯词法hit@1  融合后hit@1  纯词法hit@${K}`)
    for (let i = 0; i < edges.length - 1; i += 1) {
      const lo = edges[i]
      const hi = edges[i + 1]
      const rows = calib.filter((x) => x.cover >= lo && x.cover < hi)
      if (rows.length === 0) continue
      const n = rows.length
      const lex1 = rows.reduce((s, x) => s + x.lex1, 0) / n
      const fus1 = rows.reduce((s, x) => s + (x.best === 0 ? 1 : 0), 0) / n
      const lexIn = rows.reduce((s, x) => s + x.lexIn, 0) / n
      const label = Number.isFinite(hi) ? `${lo.toFixed(1)}–${Math.min(hi, 1).toFixed(1)}` : `${lo.toFixed(1)}+`
      console.log(`  ${label.padEnd(20)} ${String(n).padStart(5)}  ${f4(lex1).padStart(10)}  ${f4(fus1).padStart(11)}  ${f4(lexIn).padStart(11)}`)
    }
    const empty = calib.filter((x) => x.cover < 0)
    if (empty.length > 0) console.log(`  cover=-1（空回）    ${String(empty.length).padStart(5)}  题`)
  }

  if (withCurve) {
    const d = result.nineDims
    console.log(`  ── 九维（v2）──`)
    console.log(`  ${pre}空位浪费 ${f4(d.wasteRate)}  ${pre}溢出 ${f4(d.overflowRate)}`)
    const fr = d.firstRank
    console.log(
      `  首命中 #1 ${fr['1']} / #2-5 ${fr['2-5']} / #6-${K - 1} ${fr['6-k']} / 未中 ${fr.miss}  (和=${fr.sumCheck} n=${N}${fr.sumCheck === N ? ' ✓' : ' ✗'})`,
    )
    console.log(
      `  k 曲线 ${CURVE_KS.map((k) => `@${k} ${d.kCurve[k]}`).join('  ')}`,
    )
    console.log(
      `  时间切片 early ${d.slice.early.hitAtK}(n=${d.slice.early.n})  mid ${d.slice.mid.hitAtK}(n=${d.slice.mid.n})  late ${d.slice.late.hitAtK}(n=${d.slice.late.n})`,
    )
    console.log(
      `  跨 session n=${d.crossSession.n} hit ${d.crossSession.hitAtK} ${pre}recall ${d.crossSession[`recallAt${K}`]}  |  单一 n=${d.crossSession.singleN} hit ${d.crossSession.singleHitAtK} ${pre}recall ${d.crossSession[`singleRecallAt${K}`]}`,
    )
    console.log(
      `  跳数 hops1 ${d.hops.h1.hitAtK}(n=${d.hops.h1.n})  hops2 ${d.hops.h2.hitAtK}(n=${d.hops.h2.n})  hops3+ ${d.hops.h3.hitAtK}(n=${d.hops.h3.n})  |  全命中 @${K} ${d.allHitAtK}`,
    )
    if (CAT5) console.log(`  cat5 空手率 ${f4(t.emptyRate)} ${pre}平均取回 ${t.avgRetrieved}（n=${N}）`)
  }
}
