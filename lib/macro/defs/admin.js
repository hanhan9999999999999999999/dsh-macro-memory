import { TEXT_OUT, boolArg, pick, shapeArgError, shapeOf } from '../shared.js'
import { charCount, cutHead } from '../clip.js'
import { NOT_READY_MARK } from '../contract.js'
import { brandText } from '../brand.js'
import { GUIDE_TEXT, buildFullGuide, NAV_TEXT, clampGuide, guideBudget } from '../prompt.js'
import { readCost } from '../cost.js'
import { readDreamPanel, workspaceOfExec } from '../dreamledger.js'
import { readInjectPanel } from '../injectledger.js'
// [0.58.0] 增益账：追加在注入账本末尾，回答「这几百字换回了什么」。
import { readLeveragePanel } from '../leverage.js'
import { readSpendPanel } from '../spend.js'
import { readSuspectPanel } from '../neighbor.js'
import { SNAPSHOT_KEEP, humanBytes, liveStoragePath, readSnapshotPanel, takeSnapshot } from '../snapshot.js'
// [macro-fusion 0.27.0] 会话账的占地与回收：纯读的 plan 与只移动的 apply 都在 reclaim.js。
// 接在 snapshot 面板上而不是新开 action——PANEL_SUMMARY 已经顶到 200 字的可读性上限。
import { applySessionPrune, planSessionPrune, reclaimText, sessionsArchiveRoot, sessionsRoot } from '../reclaim.js'
import { describeMs, pendingReport } from '../links.js'
import { hiddenPendingCount } from '../links.js'
import { cardTitle, limitOf, panelText } from '../panel.js'
import { buildWhy } from '../why.js'
import { INJECT_BUDGET_LIMITS, readInjectionBudgetPanel, setInjectionBudget } from '../injectbudget.js'
import { applyProjectRepair, projectRepairPlan, projectRepairText } from '../project-registry.js'
import * as Meow from '../../../vendor/meow-memory/lib/index.js'
import { isDbBrokenError } from '../../core/dbbroken.js'

const INJECT_BUDGET_LABELS = {
  initial: '首轮总上限（字）',
  replay: '重放总上限（字）',
  snapshot: '重放里的快照段上限（字）',
  project: '重放里的项目段上限（字）',
  written: '重放里的本会话写入段上限（字）',
}
const INJECT_BUDGET_PROPERTIES = Object.fromEntries(
  Object.entries(INJECT_BUDGET_LIMITS).map(([key, [min, max]]) => [
    key,
    { type: 'integer', description: `${INJECT_BUDGET_LABELS[key] ?? key}（${min}–${max}）` },
  ]),
)

// 动作表：一行一个面板（0.2.22）。
// 这张表同时是三样东西的唯一出处：参数的 action 枚举、execute 里的分发、以及
// 「这个动作到底要不要外部服务」。以前它是一条 if/else 链 + 一份手写枚举，
// 两处各改各的，最容易出的坏法是「枚举里列了、一调就掉进未知 action」——
// 模型照着 schema 选，选到就报错，而自检全绿（枚举没人核对）。
//
// 每行只能有一种实现：
//   kind: 'call'  —— meow 自己的工具，必须成功；失败=这个面板没有意义
//   kind: 'graph' —— 星图侧的工具，缺席时降级说明，不许把内部错误甩给模型
//   kind: 'local' —— 本地计算（成本账本 / 待补队列 / 手册），不碰外部服务
// params 只列这个动作真正读的参数，其余参数一概不往子工具里传。
// [macro-fusion 0.2.68] 但「不往下传」不等于「可以不说话」：schema 八个参数对每个
// action 都合法，用户给 cost 配个 kind 时，那个 kind 就这样消失了。所以下面另有一张
// PARAM_OWNERS 反查表 + strayNote()，把「这个面板不读的那几个」在抬头里点出来。
//
// 0.2.25 起每行还带三样「口径」：label（面板的中文名，抬头与卡片标题都用它）、
// hint（工具描述里那一句）、defaultLimit（条数上限的默认值）。名字只写这一遍。
export const ACTIONS = {
  home: { kind: 'call', label: '记忆库位置', hint: '位置', call: 'memory_home', params: ['target'], guard: guardHome },
  stats: { kind: 'graph', label: '星图概况', hint: '星图', graph: 'nebula_stats', params: ['hubs'], what: '星图概况', miss: '星图概况这会儿看不了' },
  // [macro-fusion 0.4.0] hint 是工具描述里的一句话摘要，九个类目在这里只留可认的缩写：
  // 全称在 HYGIENE_META 与面板详情里，说明超 200 字会被卡片折成碎片（probe-words 的可读性尺）。
  // 这一行是全表最长的 hint，删不得：括号里那九个词是**契约**——probe-words 拿它跟 schema 的
  // kind 枚举逐个对，少一个就变成「面板有这一类、schema 选不到」。工具描述只有 200 字
  // （probe-words 的「单行、≤200」），所以省字只能从别的面板身上省（见 PANEL_SUMMARY 上面那段）。
  hygiene: { kind: 'graph', label: '记忆体检', hint: '体检（重复/同题/陈旧/凑数/超重/未读/孤立/自证/召回/失衡/泛词/死路）', graph: 'nebula_hygiene', params: ['kind', 'limit'], what: '记忆体检', miss: '记忆体检这会儿做不了', guard: guardHygiene },
  sources: {
    kind: 'graph',
    label: '记忆来源',
    hint: '源',
    graph: 'nebula_sources',
    params: ['verbose'],
    what: '记忆来源',
    miss: '记忆来源这会儿看不了',
    guard: guardSources,
  },
  // [0.44.0] 「为什么是这条」：来源 + 版本沿革 + 取代链 + 同题冲突，一页摊开。
  // 不做成第 9 个工具：工具面 8 个被探针/MCP/SEA 多处钉住，加一个 action 的代价小得多。
  why: { kind: 'local', label: '为什么是这条', hint: '原因', params: ['id', 'compare', 'limit'], defaultLimit: 3 },
  ingest: { kind: 'graph', label: '外部记忆推入', hint: '入库', graph: 'nebula_ingest', params: ['provider', 'items'], what: '外部记忆推入', miss: '这批外部记忆一条都没推进去', guard: guardIngest },
  cost: { kind: 'local', label: '成本账本', hint: '成本', params: ['limit'], defaultLimit: 200 },
  // [macro-fusion 0.6.46] 注入账本：三道闸（floor / 会话预算 / 同话题抑制）一直在往
  // dream-debug.log 写账，却没有读口。用户问「这几小时到底注入了多少字、被挡的是哪一类」
  // 只能自己去翻几千行日志——这一行把账摆上面板，数字全部照日志行念，面板不自己算。
  inject: { kind: 'local', label: '注入账本', hint: '注入账', params: ['limit'], defaultLimit: 12 },
  // [macro-fusion 0.57.1] 运行时注入预算：配置只能在重挂 meow 时生效，而水位是随会话变的。
  // 这个面板读/写工作区的 inject-budget.json；inject 参数是唯一写口，reset 只删文件。
  // 和上面的 `inject` 分开：那个是「已经注入了多少」的账本，这个是「下一次最多注入多少」的旋钮。
  inject_budget: { kind: 'local', label: '注入预算', hint: '预算', params: ['inject'] },
  // [macro-fusion 0.6.70] 注入额度账：`inject` 回答「一共花了多少」，但说不出「是哪几条在花」。
  // 用户最典型的动作是「每轮都注入十几条、token 心疼，想动一条」，而账上只有一个总数。
  // 这一行按条目结账（注入次数 × 本条字数），每条后面给一句能直接执行的出路。
  budget: { kind: 'local', label: '注入额度账', hint: '额度', params: ['limit'], defaultLimit: 5 },
  // [macro-fusion 0.6.65] 错边账：连标「未沾词」的自动关联会被压住不再注入，账一直在写，
  // 读口却只有 debug 日志。这一行把「现在压着哪几跳」摆出来，并附一条现成的批量 mute 命令——
  // 否则模型想修只能等那一跳再次被标，而它可能已经压着好几轮了。
  suspect: { kind: 'local', label: '错边账', hint: '错边', params: ['limit'], defaultLimit: 12 },
  // [macro-fusion 0.6.68] 库快照：9.267 那次事故（活库被空壳 fixture 盖掉，2,613 条只剩空
  // schema）之后补的保险。库按时间戳留几份、坏了能退一份回去；这一行把「现在有几份、多旧、
  // 怎么退」摆上桌面——出事那一刻最怕的不是没备份，是不知道备份在哪、能不能用。
  snapshot: { kind: 'local', label: '库快照', hint: '快照', params: ['limit', 'apply'], defaultLimit: 7 },
  // [macro-fusion 0.2.97] dream 的账本原来只有写口（dream_log），没有读口：整理完看到几条、
  // 点出几对、缺几个词，全躺在 sqlite 里。这一行把它摆上面板——数字念的是账本，不是现算。
  dream: {
    kind: 'local',
    label: '整理留痕',
    hint: '整理',
    params: ['limit', 'page', 'id', 'project'],
    defaultLimit: 5,
  },
  // [0.61.0] 项目名归一：默认只出计划，apply=true 才改库；aliases 是语义近名的
  // 唯一人工入口（大小写/分隔符/`dsh-`/`plugin` 这类可证明的变体不需要它）。
  projects: {
    kind: 'local',
    label: '项目名归一',
    hint: '项目',
    params: ['apply', 'aliases', 'limit'],
    defaultLimit: 20,
  },
  links: { kind: 'local', label: '待补连线', hint: '待补', params: ['limit'], defaultLimit: 20 },
  // wrap: false —— 全表唯一豁免：手册是长文，没有「条数/时间窗」这种口径可报，
  // 而且要让它第一行就是门牌（「宏记忆有三个面」），多加一行抬头反而把它埋了。
  guide: { kind: 'local', label: '完整手册', hint: '手册', params: [], wrap: false },
}

/** 工具描述：面板清单由表生成，少写一遍就少一处能漂的地方。 */
export const PANEL_SUMMARY =
  Object.entries(ACTIONS).map(([action, spec]) => `${action} ${spec.hint}`).join('；') + '。'

/**
 * [macro-fusion 0.2.68] 参数归属反查表：一个参数名 → 哪些 action 真的读它。
 *
 * 这张表和 ACTIONS 是同一份数据算出来的，不是又抄一遍。它存在的理由只有一句：
 * 面板收到不认识的参数时，能顺手告诉用户「这个参数是谁的」，而不是只丢一句「没用上」。
 */
export const PARAM_OWNERS = (() => {
  const map = new Map()
  for (const [action, spec] of Object.entries(ACTIONS)) {
    for (const name of spec.params ?? []) {
      if (!map.has(name)) map.set(name, [])
      map.get(name).push(action)
    }
  }
  return map
})()

/**
 * [macro-fusion 0.2.68] 「这个面板不读的那几个参数」要说出来。
 *
 * 八个参数（target / limit / kind / hubs / verbose / provider / items）在 schema 上对
 * 每个 action 都合法，执行时却只取 spec.params 里列的那几个——以前剩下的就这么没了：
 * 用户给 `action='cost'` 配 `kind='dup'`，看到一份完整账本，会读成「按 dup 筛过的账本」；
 * 给 `action='stats'` 配 `limit=5`，看到十个枢纽，会读成「这五个就是全部」。
 * 面板本身没算错，错的是它一个字都没提这事。
 *
 * 所以这里返回一句抬头尾注：点名每个没被读的参数、它归谁管，并明确「这次一点没参与」。
 * 只报用户真的给了的（undefined 不算），一个都不给时返回空串——正常调用一个字都不多。
 */
export function strayNote(action, spec, args) {
  const own = spec?.params ?? []
  const stray = Object.keys(Object.fromEntries(PARAM_OWNERS)).filter(
    (name) => !own.includes(name) && args?.[name] !== undefined,
  )
  if (stray.length === 0) return ''
  const parts = stray.map((name) => `${name} 是 ${(PARAM_OWNERS.get(name) ?? []).join(' / ')} 的`)
  const it = stray.length > 1 ? '它们' : '它'
  return `${parts.join('；')}——${action} 不读${it}，这次一点没参与（别读成「结果已经按${it}收窄过」）。`
}
/**
 * [macro-fusion 0.2.70] 卡片细节：把这一轮**真给了**的参数写成 `k=v`。
 *
 * 卡片标题的细节位从 0.2.60 起就有（`cardTitle(label, detail)`），七个工具都在用：
 * `检索记忆：本地检索 · 部署`、`读取记忆：0m1abc`。只有运维面板一直空着——
 * `action='hygiene'` 和 `action='hygiene', kind='dup', limit=5` 的卡片一字不差，
 * 两轮并排放在会话里，用户分不清哪张是只看重复、哪张是全量体检。
 *
 * 三条约定：
 *   1. 只列用户真给了的（`undefined` / `null` / 空串不算），没给就返回空串，不留悬空冒号。
 *   2. 顺序按 PARAM_OWNERS 的键序（那张表由 ACTIONS 算出来，不是又抄一份）。
 *   3. 数组说条数（`items=3 条`），不许把 `[object Object]` 贴上卡片。
 * 描述的是**输入**而不是执行：stray 参数也照列，面板抬头那句会说明它没参与。
 */
export function cardDetail(args) {
  const parts = []
  for (const name of PARAM_OWNERS.keys()) {
    const v = args?.[name]
    if (v === undefined || v === null || v === '') continue
    if (Array.isArray(v)) {
      parts.push(`${name}=${v.length} 条`)
      continue
    }
    if (typeof v === 'object') {
      parts.push(`${name}=${JSON.stringify(v)}`)
      continue
    }
    parts.push(`${name}=${String(v)}`)
  }
  return parts.join(' ')
}


// nebula_ingest 原本 provider/items 都是必填；合并进 action 枚举后 schema 收不住，
// 只能在运行时守（守不住的话星图那边只会回一句听不懂的报错）
function guardSources(args) {
  // [local-patch 2026-12-14 P205] 星图侧只判 `verbose !== false`，字符串 "false" 会被当成开。
  // 在融合层先把词表里的写法折成布尔，并说明「按 false 处理了」——别让 "no" 悄悄变成 verbose。
  if (args.verbose === undefined || args.verbose === null) return ''
  const raw = args.verbose
  const val = boolArg('memory_admin', 'verbose', raw, false)
  args.verbose = val
  if (typeof raw === 'string') return `verbose 给的是「${raw}」，按 ${val ? 'true' : 'false'} 处理了。`
  return ''
}

function guardIngest(args) {
  // [local-patch 2026-12-14 P206] provider / items 给了但形状不对，以前一律说成「没给」。
  if (args.provider !== undefined && args.provider !== null && typeof args.provider !== 'string') {
    throw shapeArgError('memory_admin', 'provider', args.provider, '没有推任何条目')
  }
  if (typeof args.provider !== 'string' || args.provider.trim().length === 0) {
    throw new Error('memory_admin：action="ingest" 需要 provider（来源名，例如 hindsight / openviking）。')
  }
  if (args.items !== undefined && args.items !== null && !Array.isArray(args.items)) {
    throw new Error(
      `memory_admin：items 要给成数组（每条是 {title, content…} 这样的对象），你给的是 ${shapeOf(args.items)}——这跟「没给」不是一回事，这次没有推任何条目。`,
    )
  }
  if (Array.isArray(args.items) && args.items.length === 0) {
    throw new Error('memory_admin：action="ingest" 的 items 是空数组，里面一条记忆都没有——这跟「没给」不是一回事，这次没有推任何条目。')
  }
  if (!Array.isArray(args.items) || args.items.length === 0) {
    throw new Error('memory_admin：action="ingest" 需要 items（记忆条目数组，每条至少给 title 或 content）。')
  }
  const bad = args.items.findIndex((one) => !one || typeof one !== 'object' || Array.isArray(one))
  if (bad >= 0) {
    throw new Error(
      `memory_admin：items 里第 ${bad + 1} 项不是对象（要给 {title, content, level…} 这样的条目，你给的是 ${shapeOf(args.items[bad])}）——这次一条都没推进去，这不是「没给 items」。`,
    )
  }
  // [local-patch 2026-12-14 P230] 条目内部字段以前被 String()/Number() 静默强转：
  // title:123 写成 "123"、importance:"high" 变 0。入口先按 schema 说清形状。
  const stringFields = ['uid', 'title', 'content', 'level', 'project', 'status', 'ws', 'workspace', 'wsPath', 'sessionId', 'subcategory', 'goal']
  for (let i = 0; i < args.items.length; i += 1) {
    const one = args.items[i]
    for (const field of stringFields) {
      const value = one[field]
      if (value === undefined || value === null) continue
      if (typeof value !== 'string') {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 ${field} 要给成字符串，你给的是 ${shapeOf(value)}——这批一条都没推进去，不是「没给 ${field}」。`,
        )
      }
    }
    if (one.keywords !== undefined && one.keywords !== null) {
      if (!Array.isArray(one.keywords)) {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 keywords 要给成字符串数组，你给的是 ${shapeOf(one.keywords)}——这批一条都没推进去。`,
        )
      }
      const badKw = one.keywords.findIndex((k) => typeof k !== 'string')
      if (badKw >= 0) {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 keywords 第 ${badKw + 1} 个不是字符串（你给的是 ${shapeOf(one.keywords[badKw])}）——这批一条都没推进去。`,
        )
      }
    }
    if (one.importance !== undefined && one.importance !== null) {
      // [local-patch 2026-12-14 P245] 只验有限数字会放过 99 / -3：入口说 0–4、读取端再夹，
      // 落盘值和图里值不一致。这里一次拒绝，别让坏值进 JSONL。
      if (typeof one.importance !== 'number' || !Number.isFinite(one.importance)) {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 importance 要给成数字（0–4），你给的是 ${typeof one.importance === 'number' ? String(one.importance) : shapeOf(one.importance)}——这批一条都没推进去。`,
        )
      }
      if (one.importance < 0 || one.importance > 4) {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 importance 要在 0–4 之间，你给的是 ${one.importance}——这批一条都没推进去。`,
        )
      }
    }
    for (const field of ['createdAt', 'updatedAt', 'accessedAt']) {
      const value = one[field]
      if (value === undefined || value === null) continue
      const asTime = (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.trim() !== '' && (Number.isFinite(Number(value)) || Number.isFinite(Date.parse(value))))
      if (!asTime) {
        throw new Error(
          `memory_admin：items 第 ${i + 1} 项的 ${field} 要给成时间（数字时间戳或能解析的日期字符串），你给的是 ${typeof value === 'string' ? `「${value}」` : shapeOf(value)}——这批一条都没推进去。`,
        )
      }
    }
  }
}

function guardHome(args) {
  if (args.target === undefined || args.target === null) return ''
  if (typeof args.target !== 'string') {
    throw shapeArgError('memory_admin', 'target', args.target, '没有切换记忆库位置')
  }
  return ''
}

/**
 * [macro-fusion 0.2.64] 体检的类别是枚举，给错不许「照跑一遍全部再挑一类空结果」。
 *
 * 星图那边收到不认识的 kind 不会报错：它按 key 去取条目，取不到就是空数组，
 * 于是回执里那一行会变成「（0）」——而抬头还写着「共 N 项」。用户要查「孤立」，
 * 看到的是「共 12 项 + 一行 0」，会读成「孤立这一类是 0 条」，真实是「这一类根本没查」。
 * 所以在入口按白名单校验并归一（大小写、前后空格），不认识的一次都不往下发。
 */
const HYGIENE_KINDS = ['dup', 'contain', 'stale', 'thin', 'oversize', 'unread', 'orphan', 'selfecho', 'unused', 'inflate', 'plainkw', 'deadend']

/**
 * [macro-fusion 0.2.91] 体检里的「相似 N」和工具里的「逐字重复度」不是同一个量。
 *
 * 实测（同一条前言 + 两个不同核心，两条各 40 余字）：
 *   星图体检 → `疑似重复（1）…（相似 1）`；
 *   memory_search 的 similar → `相似度 0.624（逐字 0.42）`，写侧也没判重复。
 * 两个数差 0.58，方向还是「面板说完全重复、工具说只有四成」，照着面板去归档就等于删掉一件
 * 独立的事。原因不在谁算错了：星图为了能扫全库，用的是**稀有词签名**（每条约留最稀有的
 * 24 个词，且只算在两条以上出现过的词），门槛 0.86；库里条数少时这个签名会退化成
 * 「两边共有的词」，于是 Jaccard 顶到 1。工具侧的 repeat 是全文词集，跟写侧合并门槛同源。
 *
 * 所以这里不重算（融合层拿不到正文），只把两把尺子摆到抬头里：说清这个 N 是什么、
 * 什么时候会顶格、要判「同一句存了两层」该看哪个数。
 * 只在真列出了对子时说——没对子（0 条 / 星图缺席）时这句话就是噪音。
 */
export function hygieneRulerNote(body, args) {
  const asked = typeof args?.kind === 'string' ? args.kind.trim().toLowerCase() : ''
  if (asked !== '' && asked !== 'dup') return ''
  const text = String(body ?? '')
  if (!text.includes('（相似 ')) return ''
  return (
    '这里的「相似 N」是星图的稀有词签名估算（每条约留最稀有的 24 个词，只算在两条以上出现过的词），' +
    '跟 memory_search 报的「逐字重复度」不是同一把尺子——库里条数少的时候签名常顶到 1，' +
    '而全文逐字可能只有四成。判「同一句存了两层」看 memory_search 的 repeat（≥0.80 写侧就判重复）；' +
    '判「两条在说同一件事」看这里。'
  )
}

/**
 * [macro-fusion 0.2.100] dream 面板的两个数字参数：page（第几页）、id（展开第几近）。
 *
 * 都不许静默退回默认——这是和 0.2.68 那条「不往下传不等于可以不说话」同一个理由：
 * 用户写了 page=3 却看到第一页，会读成「账本只有这一页」；写了 id="abc" 却看到整本账，
 * 会读成「展开失败但账本长这样」。所以脏值直接打回，并说清这次什么都没按你说的做。
 * id 收 "#3" 和 "3" 两种写法：面板上印的就是 #k，人照着抄最省事。
 */
function pageOf(raw) {
  if (raw === undefined || raw === null || raw === '') return 1
  // [local-patch 2026-12-14 P217] Number(true)=1、Number(["2"])=2 会被当成合法页码，静默给你一页别处的账。
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new Error(
      `memory_admin：action="dream" 的 page 要给成数字（从 1 起的整数），你给的是 ${shapeOf(raw)}——这跟「没给」不是一回事。\n` +
        '这次没有列账——别把「没列」读成「账本里只有这几条」。',
    )
  }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 1) {
    throw new Error(
      `memory_admin：action="dream" 的 page 只认从 1 起的整数（每页 limit 条），给的是「${String(raw)}」。\n` +
        '要第一页就不传 page。这次没有列账——别把「没列」读成「账本里只有这几条」。',
    )
  }
  // [local-patch 2026-12-15 P263] 小数与超上限以前被 Math.trunc / Math.min 悄悄改掉，回执还按改过的页码念。
  if (!Number.isInteger(n)) {
    throw new Error(
      `memory_admin：action="dream" 的 page 只认整数（从 1 起），给的是「${String(raw)}」——小数不会自动取整成另一页。\n` +
        '这次没有列账——别把「没列」读成「账本里只有这几条」。',
    )
  }
  if (n > 100000) {
    throw new Error(
      `memory_admin：action="dream" 的 page 最多 100000 页，给的是「${String(raw)}」——不会悄悄压到上限再翻页。\n` +
        '这次没有列账——别把「没列」读成「账本里只有这几条」。',
    )
  }
  return n
}

function idOf(raw) {
  if (raw === undefined || raw === null || raw === '') return 0
  // [local-patch 2026-12-14 P217] 数组/布尔/对象经 String() 会变成「2」「true」——「2」会被当成第 2 近展开。
  if (typeof raw !== 'number' && typeof raw !== 'string') {
    throw new Error(
      `memory_admin：action="dream" 的 id 要给成「3」/「#3」这种编号或「r128」这种账本引用（字符串或数字），你给的是 ${shapeOf(raw)}——这跟「没给」不是一回事。\n` +
        '这次没有展开任何一条——别把「没展开」读成「这条账不存在」。',
    )
  }
  const text = String(raw).trim()
  // [macro-fusion 0.2.104] 两种写法都认：r<N> 是账本引用（不挪），#k / k 是第几近（会挪）。
  // 引用原样往下传（面板按 r 前缀分流），数字归一成整数——打回时把两种写法都写进错误里。
  const byRef = /^[rR](\d{1,9})$/.exec(text)
  if (byRef !== null) {
    const n = Number(byRef[1])
    if (Number.isFinite(n) && n > 0) return `r${n}`
    throw new Error(
      `memory_admin：action="dream" 的 id 引用要从 r1 起（r0 不存在），给的是「${String(raw)}」。\n` +
        '这次没有展开任何一条——别把「没展开」读成「这条账不存在」。',
    )
  }
  const n = Number(text.replace(/^#/, ''))
  if (!Number.isFinite(n) || n < 1) {
    throw new Error(
      `memory_admin：action="dream" 的 id 只认两种写法：「3」/「#3」这种「第几近」编号（1 = 最新，和列表里的 #k 一致），` +
        `或「r128」这种账本引用（每行末尾那个号，新账来了也不挪），给的是「${String(raw)}」。\n` +
        '这次没有展开任何一条——别把「没展开」读成「这条账不存在」。',
    )
  }
  // [local-patch 2026-12-15 P263] 小数与超上限以前被 Math.trunc / Math.min 悄悄改掉，回执还按改过的编号念。
  if (!Number.isInteger(n)) {
    throw new Error(
      `memory_admin：action="dream" 的 id 只认整数「第几近」编号（1 = 最新，和列表里的 #k 一致），` +
        `给的是「${String(raw)}」——小数不会自动取整成另一条。\n` +
        '这次没有展开任何一条——别把「没展开」读成「这条账不存在」。',
    )
  }
  if (n > 1000000) {
    throw new Error(
      `memory_admin：action="dream" 的 id 最多 1000000（第几近编号），给的是「${String(raw)}」——不会悄悄压到上限再展开。\n` +
        '这次没有展开任何一条——别把「没展开」读成「这条账不存在」。',
    )
  }
  return n
}

/**
 * [macro-fusion 0.2.101] 项目名：按 changes.plan.projects 里的原样筛，不去大小写、不做模糊匹配。
 * 名字给成长句/带换行，多半是把整段话当项目名塞进来了——当面打回，别把它当「没匹配到」。
 */
function projectOf(raw) {
  if (raw === undefined || raw === null) return ''
  // [local-patch 2026-12-14 P220] String(5)="5"、String(["甲","乙"])="甲,乙"：项目段名是
  // 字符串，布尔/数组/对象不是「这个项目没有账」。
  if (typeof raw !== 'string') throw shapeArgError('memory_admin', 'project', raw, '这次没有筛任何账')
  const text = String(raw).trim()
  if (text === '') return ''
  if (/[\r\n]/.test(text) || charCount(text) > 80) {
    throw new Error(
      `memory_admin：action="dream" 的 project 只认一个项目段的名字（原样写在 changes.plan.projects 里，80 字以内），给的是「${cutHead(text, 40)}…」。\n` +
        '这次没有筛任何账——别把「没筛」读成「这个项目没有账」。',
    )
  }
  return text
}

function guardHygiene(args) {
  if (args.kind === undefined || args.kind === null) return
  // [local-patch 2026-12-14 P181] 数组以前被 String() 拍平成「a,b」，报的是「给的是 a,b」——
  // 读起来像用户给的名字，实际是形状不对。
  if (typeof args.kind !== 'string') throw shapeArgError('memory_admin', 'kind', args.kind, '这次体检没有跑')
  const raw = String(args.kind)
  const name = raw.trim().toLowerCase()
  // 空串＝没给：星图那边只判真假，空串会走「全部概览」，与缺省同义。
  // [local-patch 2026-12-15 P299] 空白串也要归一成空串：只判 trim 后为空就 return，原样的
  // '   ' 仍是真值，星图会把它当成一个不存在的类别，只印一行「   （0）」冒充体检结果。
  if (name === '') {
    args.kind = ''
    return
  }
  if (!HYGIENE_KINDS.includes(name)) {
    throw new Error(
      `memory_admin：action="hygiene" 的 kind 只认 ${HYGIENE_KINDS.join(' / ')}（大小写不敏感，前后空格会去掉），给的是「${raw}」。\n` +
        `不传 kind 就返回全部 ${HYGIENE_KINDS.length} 类概览。\n` +
        '这次体检没有跑——别把「没跑」读成「这一类没有问题」。',
    )
  }
  args.kind = name
}

export function createAdmin({ flow, bridge, config = {}, meowDir = () => '.dsh-meow' }) {
  // 本地面板：不依赖外部服务，也就不该有降级分支。
  // 返回 { body, note }：抬头由 panel.js 统一加，这里只负责正文和口径说明（0.2.25）。
  const local = {
    why(args, exec) {
      // [local-patch 2026-12-14 P178] 数字 id 以前被 String() 成「123」再说查不到——那是形状不对，不是没这条
      if (args.id !== undefined && args.id !== null && typeof args.id !== 'string') {
        throw shapeArgError('memory_admin', 'id', args.id, '没有解释任何一条')
      }
      if (args.compare !== undefined && args.compare !== null && typeof args.compare !== 'string') {
        throw shapeArgError('memory_admin', 'compare', args.compare, '没有解释任何一条')
      }
      const lim = limitOf(ACTIONS.why, args)
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      return {
        body: buildWhy({
          workspace: workspaceOfExec(exec),
          dir,
          id: args.id,
          compare: args.compare,
          limit: lim.value,
          hidden: exec?.visibility?.hidden ?? null,
        }),
        note: lim.note,
      }
    },
    cost(args) {
      const lim = limitOf(ACTIONS.cost, args)
      // [macro-fusion 0.2.76] 抬头以前无条件写「最近 N 次调用」，正文却只算了账本里剩下的那几条。
      // 现在口径由 cost.js 的 costScope() 一处产出：真算了几条、你要几条、更早几条没进、几行读不出来。
      const c = readCost(lim.value)
      return { body: c.body, note: [c.scope, lim.note].filter(Boolean).join(' · ') }
    },
    // [macro-fusion 0.6.46] 注入账本：正文与口径都在 injectledger.js。
    // 这里只负责把「哪个工作区、哪本目录」和当前生效的闸门参数交进去——
    // 面板要能回答「该调哪个旋钮」，所以闸门读数必须来自 config，不能由面板自己写死。
    inject(args, exec) {
      const lim = limitOf(ACTIONS.inject, args)
      const dir = typeof meowDir === 'function' ? meowDir() : meowDir
      const dirName = typeof dir === 'string' && dir.length > 0 ? dir : '.dsh-meow'
      const workspace = workspaceOfExec(exec)
      const panel = readInjectPanel({
        workspace,
        dir: dirName,
        limit: lim.value,
        config,
        hidden: exec?.visibility?.hidden ?? null,
      })
      // [0.58.0] 增益账（默认关）：追加在末尾，不替换——上面回答「花了多少」，下面回答
      // 「换回了什么」，两个问题不许互相顶替；关着时正文与 0.57.2 逐字相同。
      const gain =
        config.injectLeverage === true
          ? readLeveragePanel({ workspace, dir: dirName, config, hidden: exec?.visibility?.hidden ?? null })
          : null
      return {
        body: gain === null ? panel.body : `${panel.body}\n\n${gain.body}`,
        note: [panel.scope, gain === null ? '' : gain.scope, lim.note].filter(Boolean).join(' · '),
      }
    },
    // [macro-fusion 0.6.70] 注入额度账：`inject` 说的是「这段一共花了多少」，这里是「花在哪几条上」。
    // 两个面板读的是两份数据：inject 读 dream-debug.log（有实测、没条目 id），budget 读库里的
    // hit_count / read_count / 正文字数（有 id、是估算上界），所以从不合并成一份——混着报等于
    // 用估算冒充流水。纯读：打不开库就照实说，不改库也不建表。
    // [macro-fusion 0.57.1] 运行时预算：不给 inject 就是只读，给了就写覆盖文件。
    // 写路径只指向 inject-budget.json；这里连库都不打开，预算旋钮不该有写库的副作用。
    inject_budget(args, exec) {
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      const workspace = workspaceOfExec(exec)
      if (args.inject === undefined) {
        return readInjectionBudgetPanel({ workspace, dir, config })
      }
      return setInjectionBudget({ workspace, dir, inject: args.inject, config })
    },
    budget(args, exec) {
      const lim = limitOf(ACTIONS.budget, args)
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      const panel = readSpendPanel({
        workspace: workspaceOfExec(exec),
        dir,
        limit: lim.value,
        config,
        // [local-patch 2026-12-14 P196] 别处 private 的条目不许上这本账（标题、id、次数都算泄漏）
        hidden: exec?.visibility?.hidden ?? null,
      })
      return { body: panel.body, note: [panel.scope, lim.note].filter(Boolean).join(' · ') }
    },
    // [macro-fusion 0.6.65] 错边账：筛选口径（连标几轮压住、几轮没再标放回）由 neighbor.js
    // 一处给出，面板不自己再算一遍——两边各算一次，迟早出现「面板说压着、注入已经放回」。
    suspect(args, exec) {
      const lim = limitOf(ACTIONS.suspect, args)
      const panel = readSuspectPanel({
        workspace: workspaceOfExec(exec),
        limit: lim.value,
        turns: config.neighborSuspectTurns,
        // [local-patch 2026-12-13 P142] 错边账是工作区级文件，别人的 private 跳也要按视角收窄。
        hidden: exec?.visibility?.hidden ?? null,
      })
      return { body: panel.body, note: [panel.scope, lim.note].filter(Boolean).join(' · ') }
    },
    // [macro-fusion 0.6.68] 库快照：正文与口径都在 snapshot.js。这里只交两样东西——
    // 「哪个工作区、哪本目录」和「列几条」。顺手存一份（非强制）：库自上一份后没变就
    // 不再多存，面板会把「这次为什么没多存一份」说出来，而不是悄悄什么都不发生。
    snapshot(args, exec) {
      const lim = limitOf(ACTIONS.snapshot, args)
      // [local-patch 2026-12-16 P420] 形状校验先于一切写入：含糊的 apply 被拒时，不许已经存下快照、删掉旧份
      const applyArg = boolArg('memory_admin', 'apply', args.apply, false)
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      const ws = workspaceOfExec(exec)
      const took = takeSnapshot({ workspace: ws, dir, keep: SNAPSHOT_KEEP })
      const panel = readSnapshotPanel({ workspace: ws, dir, keep: SNAPSHOT_KEEP, limit: lim.value, hidden: exec?.visibility?.hidden ?? null })
      const takeNote =
        took.status === 'taken'
          ? `这次存了一份（${humanBytes(took.bytes)}${took.removed > 0 ? `，清掉 ${took.removed} 份旧的` : ''}）`
          : took.status === 'fresh'
            ? `这次没多存：${took.skipped === 'gap' ? '距上一份还没满一小时' : '库自上一份之后没再变过'}`
            : took.status === 'no-db'
              ? '这次没存：这个工作区还没有库'
              : took.status === 'no-ws'
                ? '这次没存：拿不到工作区'
                : `这次没存成：${took.error ?? ''}`
      // [macro-fusion 0.27.0] 会话账占地：面板先算一遍（纯读），只有显式 apply=true 才真挪。
      // 挪的目标是 `<ws>/<dir>/sessions-archive/<时间戳>/`，与原文件同级，整目录搬回去就是还原；
      // meow 读不到某个会话账时按空账处理，所以这一步最多少一次「带过哪条」的记忆，不会让功能出错。
      const plan = planSessionPrune({ root: sessionsRoot(ws, dir), workspace: ws })
      let reclaim = ''
      let reclaimNote = ''
      if (plan.status === 'linked') {
        reclaimNote = '会话账这次一个都没挪：路径经过符号链接或目录联接，已拒绝'
      } else if (plan.status === 'error') {
        reclaimNote = '会话账这次一个都没挪：这次没读到目录'
      } else if (applyArg && plan.move.length === 0) {
        reclaimNote = '会话账这次一个都没挪：没有超出保留规则的'
      } else if (applyArg) {
        const archiveRoot = sessionsArchiveRoot(ws, dir)
        const applied = applySessionPrune({
          root: plan.root,
          archiveRoot,
          names: plan.move.map((r) => r.name),
          workspace: ws,
        })
        reclaim = reclaimText(plan, { applied })
        reclaimNote = `会话账这次挪走 ${applied.moved} 个（${humanBytes(applied.bytes)}）`
      }
      if (reclaim === '') reclaim = reclaimText(plan)
      return {
        body: [panel.body, reclaim].join('\n\n'),
        note: [takeNote, panel.scope, reclaimNote, lim.note].filter(Boolean).join(' · '),
      }
    },
    // [macro-fusion 0.2.97] 整理留痕：正文与口径都在 dreamledger.js，这里只负责把「这次是谁在问」
    // （工作区）和「读到哪本账」（meow 现在生效的 projectDir）交进去。
    dream(args, exec) {
      const lim = limitOf(ACTIONS.dream, args)
      const dir = typeof meowDir === 'function' ? meowDir() : meowDir
      // [macro-fusion 0.2.100] 翻页与单条展开：两个数字参数各有各的「不许悄悄退回默认」。
      // page / id 给脏了就说清这次没按你说的做——静默退回第 1 页最容易让人以为「账本就这几条」。
      const page = pageOf(args.page)
      const id = idOf(args.id)
      const project = projectOf(args.project)
      // [macro-fusion 0.2.105] 按日期筛账：解析只写一份，就在面板里（本机时区、按整天、两端都含）。
      // 这里原样交过去，免得「admin 认一种写法、面板认另一种」——两套解析迟早各说各的。
      // [local-patch 2026-12-14 P181] since/until 非字符串以前被 String() 成「a,b」再报日期写坏了。
      if (args.since !== undefined && args.since !== null && typeof args.since !== 'string') {
        throw shapeArgError('memory_admin', 'since', args.since, '没有翻整理账')
      }
      if (args.until !== undefined && args.until !== null && typeof args.until !== 'string') {
        throw shapeArgError('memory_admin', 'until', args.until, '没有翻整理账')
      }
      const since = String(args.since ?? '').trim()
      const until = String(args.until ?? '').trim()
      const panel = readDreamPanel({
        workspace: workspaceOfExec(exec),
        dir: typeof dir === 'string' && dir.length > 0 ? dir : '.dsh-meow',
        limit: lim.value,
        page,
        id,
        project,
        since,
        until,
        hidden: exec?.visibility?.hidden ?? null,
      })
      return { body: panel.body, note: [panel.scope, lim.note].filter(Boolean).join(' · ') }
    },
    // [0.61.0] 项目名归一：和 snapshot 一样先看后写。默认只出计划；apply=true 才
    // 先存库快照、再改 project 字段。别名表失败时一条行都不改（applyProjectRepair 先写表）。
    projects(args, exec) {
      const lim = limitOf(ACTIONS.projects, args)
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      const workspace = workspaceOfExec(exec)
      if (workspace === '') {
        return { body: '项目名归一这次没跑：拿不到当前工作区。', note: lim.note }
      }
      const plan = projectRepairPlan({
        workspace,
        dir,
        // [local-patch 2026-12-13 P148] 以前非数组的 aliases 在这里被摊成 []：字符串、单个对象
        // 整份输入被丢掉，回执照旧念「没有可证明的变体」。原样交给计划层，那里会逐条说明哪里不对。
        aliases: args.aliases === undefined || args.aliases === null ? [] : args.aliases,
        hidden: exec?.visibility?.hidden ?? null,
        self: exec?.visibility?.self ?? '',
      })
      const hasWork = plan.rows.length > 0 || plan.aliasesDirty || plan.invalid === true || plan.dbError !== ''
      if (!boolArg('memory_admin', 'apply', args.apply, false) || !hasWork) {
        return { body: projectRepairText(plan, { applied: false, limit: lim.value }), note: [lim.note, '未写库'].filter(Boolean).join(' · ') }
      }
      if (plan.rows.length > 0) {
        // `fresh` 有两种来路：库自上一份后没再写（unchanged，那份就是现状）与「刚存过、但库又写了」
        // （gap）——后者当改前备份，回滚最多丢一小时；批量改 project 必须补一份真的「现在」。
        let snap = takeSnapshot({ workspace, dir, keep: SNAPSHOT_KEEP })
        if (snap.status === 'fresh' && snap.skipped === 'gap') snap = takeSnapshot({ workspace, dir, keep: SNAPSHOT_KEEP, force: true })
        if (snap.status !== 'taken' && !(snap.status === 'fresh' && snap.skipped === 'unchanged')) {
          const why = snap.status === 'no-db' ? '这个工作区还没有库' : snap.error ?? '快照没存成'
          return {
            body: `${projectRepairText(plan, { applied: false, limit: lim.value })}\n\n这次没改：先存库快照失败（${why}）。`,
            note: [lim.note, '未写库：快照失败'].filter(Boolean).join(' · '),
          }
        }
      }
      const result = applyProjectRepair(plan)
      const wroteAliases = result.registryWritten === true && plan.aliasesDirty === true
      if (result.error) {
        return {
          body: `${projectRepairText(plan, { applied: false, limit: lim.value, aliasWritten: wroteAliases })}\n\n这次没改完：${result.error}`,
          note: [lim.note, result.applied > 0 ? `已改 ${result.applied} 条记忆` : '', wroteAliases ? '别名表已写' : '', '有一步没成'].filter(Boolean).join(' · '),
        }
      }
      return {
        body: projectRepairText(plan, {
          applied: true,
          appliedCount: result.applied,
          limit: lim.value,
          aliasWritten: wroteAliases,
        }),
        note: [lim.note, result.applied > 0 ? `已改 ${result.applied} 条记忆` : '', wroteAliases ? '别名表已写' : ''].filter(Boolean).join(' · '),
      }
    },
    async links(args, exec) {
      const lim = limitOf(ACTIONS.links, args)
      // 面板不写数（0.2.33）：预算与条数都在 linkflow 的配置里，面板和后台走同一条出口。
      // 以前这里传 { budgetMs: 1500, limit: 20 }，改了默认值面板不知道，两处各说各的。
      const workspace = workspaceOfExec(exec)
      const hidden = exec?.visibility?.hidden ?? null
      const round = await flow.flushNow(exec)
      const panel = pendingReport(lim.value, hidden, workspace)
      const notes = []
      const hiddenLeft = hiddenPendingCount(hidden, workspace)
      if (hiddenLeft > 0) notes.push(`另有 ${hiddenLeft} 条不在你的可见范围（别人 private 的记忆），这一轮一条都没碰`)
      if (round.linked > 0) notes.push(`这一轮补上 ${round.linked} 条`)
      if (round.dropped > 0) notes.push(`清掉 ${round.dropped} 条永远连不上的（记忆已合并/删除）`)
      // 0.2.54：撞车与没查成一律不摘队列，面板要说清它们还在，别让人以为「那一轮把它们清掉了」
      if (round.ambiguous > 0) {
        notes.push(`另有 ${round.ambiguous} 条短 id 不止一条记忆，没连也没摘——把 id 补到 8 位以上再说`)
      }
      if (round.unavailable > 0) {
        notes.push(`另有 ${round.unavailable} 条这次没查成（读记忆的工具没接上），原样留着下次再试`)
      }
      if (round.stopped === 'unavailable') notes.push('星图这次没接上，队列原样留着')
      // 预算是真的（0.2.28）：掐断了就说清还剩几条，别让面板看起来像「补完了一轮」
      if (round.stopped === 'budget') notes.push(`这一轮预算用完，还剩 ${round.left} 条下次读记忆时接着补`)
      // 0.2.36：note 里带上这一轮真正用了多少预算、几条上限（来自 config，不是面板自己写的数）。
      // 以前只说「最多列 N 条」，用户看到「还剩 12 条」时分不清是被 1.5 秒掐的还是被 20 条掐的。
      const cap = `这一轮补连最多 ${describeMs(round.budgetMs)}、${round.limit} 条`
      // 0.2.61：limit 被换成默认值时要说出来（0 照办 0、负数与非数字回默认、半条抹掉半条）
      const note = [`最多列 ${lim.value} 条`, cap, lim.note].filter(Boolean).join(' · ')
      return { body: notes.length > 0 ? `${panel}\n（${notes.join('；')}）` : panel, note }
    },
    guide() {
      // 门牌在前、vendor 原文在后：手册里全是子插件自己的话，读者光看正文不知道命令和面板也还在
      // （0.2.16）。所以先讲三个面，再把两段原文原样接上。
      // 0.2.63：末尾补一行「L0 现在多少字 / 上限是多少」。上限被配置写坏时那句话也一起带出来——
      // 否则 `guideMaxChars: 0`（或写成 `"4k"`）会让整段注入消失，而在这里看一切正常。
      const budget = guideBudget(config.guideMaxChars)
      const fit = clampGuide(GUIDE_TEXT, budget.value).length
      const tail = `L0 注入：现在 ${fit}/${budget.value} 字${budget.note ? `。${budget.note}` : '。'}`
      return {
        body: brandText(`${NAV_TEXT}\n\n---\n\n${buildFullGuide(bridge)}\n\n---\n\n${tail}`, { aliases: config.compatAliases === true }),
      }
    },
  }

  return {
    name: 'memory_admin',
    description: PANEL_SUMMARY,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        // 枚举和执行表是同一份数据：加一行 ACTIONS 就多一个能选的 action，
        // 不存在「schema 里有、分发里没有」的缝。
        action: { type: 'string', enum: Object.keys(ACTIONS), description: '要看的运维面板。' },
        target: { type: 'string', description: 'action=home：目标位置（预设名 default/dsh-storage/plugin-root 或绝对路径）。' },
        limit: { type: 'integer', description: 'action=hygiene/cost/dream/links/inject/budget/suspect/why/projects 的条数（why 同题冲突最多 120 条）；默认值见手册。' },
        kind: { type: 'string', enum: HYGIENE_KINDS, description: 'action=hygiene 只看某一类。' },
        page: { type: 'integer', description: 'action=dream 翻到第几页（从 1 起，每页 limit 条；越过最后一页会退到最后一页并说出来）。' },
        id: { type: 'string', description: 'action=dream 展开一条账：两种写法 "3"/"#3" 是第几近、"r128" 是账本引用；action=why 则是要解释的那条记忆 id（完整 id，或至少 8 位能唯一命中的前缀）。' },
        compare: { type: 'string', description: 'action=why：额外点名一条记忆来对比（id 或前缀）。即使词面重叠不到判冲突的线，也会把两条并排摆出来。' },
        project: { type: 'string', description: 'action=dream 只列某个项目段的账（按 changes.plan.projects 里的名字原样匹配；不列出项目分布，编号改为「筛出来那几条里的第几近」）。' },
        since: { type: 'string', description: 'action=dream 只看这一天或之后的账，写 "2026-11-18"（本机时区算整天，含当天 00:00 起）。和 until 一起用就是一段日期；写坏了会打回并告诉你怎么写。' },
        until: { type: 'string', description: 'action=dream 只看这一天或之前的账，写 "2026-11-20"（含当天 23:59:59）。' },
        hubs: { type: 'integer', description: 'action=stats 列几个枢纽记忆，默认 10，上限 40。' },
        verbose: { type: 'boolean', description: 'action=sources 是否列出适配器字段说明。' },
        apply: { type: 'boolean', description: 'action=snapshot：真的把超出保留规则的会话账挪进 sessions-archive/；action=projects：真的改 project 字段。默认 false，只列计划不动库。' },
        aliases: {
          type: 'array',
          description: 'action=projects：人工别名（from→to）。',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              from: { type: 'string' },
              to: { type: 'string' },
            },
            required: ['from', 'to'],
          },
        },
        provider: { type: 'string', description: 'action=ingest 的来源名。' },
        inject: {
          type: 'object',
          description:
            'action=inject_budget：给任意段就是写覆盖（下一次构建立即生效），不给就是只读；reset:true 只删覆盖文件，不碰库与配置。',
          additionalProperties: false,
          properties: {
            ...INJECT_BUDGET_PROPERTIES,
            reason: { type: 'string', description: '为什么调这个数（写进覆盖文件，方便以后回看）。' },
            reset: { type: 'boolean', description: '删掉这个工作区的覆盖文件，回到配置值。' },
          },
        },
        items: {
          type: 'array',
          description: 'action=ingest 的记忆条目数组。',
          items: {
            type: 'object',
            additionalProperties: true,
            properties: {
              uid: { type: 'string' },
              title: { type: 'string' },
              content: { type: 'string' },
              level: { type: 'string' },
              keywords: { type: 'array', items: { type: 'string' } },
              project: { type: 'string' },
              importance: { type: 'number' },
              status: { type: 'string' },
              ws: { type: 'string' },
              createdAt: { type: 'number' },
            },
          },
        },
      },
      required: ['action'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      // [local-patch 2026-12-14 P180] 对象/数组以前被 String() 成「[object Object]」再报未知 action——
      // 看起来像「你给的名字我不认识」，实际是形状不对；和 P167/P178 一个口径。
      if (args.action !== undefined && args.action !== null && typeof args.action !== 'string') {
        throw shapeArgError('memory_admin', 'action', args.action, '什么都没做')
      }
      const action = String(args.action ?? '').trim()
      const spec = ACTIONS[action]
      // [local-patch 2026-12-13 P88] 未知 action 原先只甩一句「未知 action=nope」：不列有哪些，
      // 也没说「这次什么都没做」。别的工具（search 的 mode、audit 的 scope）都点名合法值，这里补上。
      if (!spec) {
        const known = Object.keys(ACTIONS)
        throw new Error(
          `memory_admin：未知 action=${action === '' ? '（没给）' : action}；这里只认 ${known.join(' / ')}。\n这次什么都没做——别把「没动」读成「动过了」。`,
        )
      }
      // 星图侧的面板：缺席时说清「这次看不了」而不是把内部错误甩给模型（以 meow 为主，但 meow 的
      // 本地功能不依赖星图；只有这些面板本身是星图的）
      // [macro-fusion 0.2.72] 两种「没结果」必须分开说：
      //  - 装配没完成（星图没装 / 这项被配置关掉）→ 等一等有用，但一直这样就要去看配置；
      //  - 星图那边出错（引擎崩、文件读不出来）→ 等和重试都没用，原因必须原样带出来。
      // 以前两种情形共用一句话，还许诺「等一等就好」，顺手把 ENOENT 这类原因吃掉，
      // 于是「库文件读不出来」被读成「等会儿就好」。
      // [local-patch 2026-12-13 P102] 星图面板只读 sidecar，工作区 memory.db 打不开时
      // 它照旧回「0 条记忆 / 0 条连接」，还加一句「记忆本身没受影响」——那是错的：
      // 库读不出来时星图数字全是空的，读者会把「库坏了」读成「库是空的」。
      let dbStorageRefusal = ''
      const dbBrokenNote = (() => {
        if (spec.kind !== 'graph') return ''
        try {
          const raw = typeof meowDir === 'function' ? meowDir() : meowDir
          const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
          const workspace = workspaceOfExec(exec)
          const storage = liveStoragePath(workspace, dir, Meow)
          if (storage.error !== undefined) {
            dbStorageRefusal = storage.error
            return `这个工作区的记忆库这次没打开：${storage.error}。下面的星图读数没有以现库为依据。\n\n`
          }
          const probe = withReadOnly(storage.dbPath, () => null)
          if (probe.status === 'error') {
            const msg = String(probe.error ?? '')
            if (isDbBrokenError(msg) || msg.includes('文件头不对')) {
              return `这个工作区的记忆库打不开（报错「${msg}」）：下面的星图数字全是空的，但不代表库里没有记忆。先用备份恢复（tools/restore-live-db.mjs 会先备份现库再覆盖），再回来看这个面板。\n\n`
            }
          }
          return ''
        } catch (err) {
          if (!isDbBrokenError(err)) return ''
          const msg = String(err?.message ?? err)
          return `这个工作区的记忆库打不开（报错「${msg}」）：下面的星图数字全是空的，但不代表库里没有记忆。先用备份恢复（tools/restore-live-db.mjs 会先备份现库再覆盖），再回来看这个面板。\n\n`
        }
      })()

      const graphPanel = async (name, payload, what, miss) => {
        const r = await flow.tryCall(name, payload, exec, what)
        if (r.entry) return r.text
        const said = String(r.text ?? '')
        if (said.includes(NOT_READY_MARK)) {
          return `星图这次没接上：${what}要的那个能力还没装配好（星图插件没装，或这一项被配置关掉了）——${miss}，但这不是「星图里没有数据」。装好之后再问一次；一直是这句就别再等了，去看星图插件的配置。`
        }
        const pre = `${what}未完成：`
        const reason = said.startsWith(pre) ? said.slice(pre.length) : said
        return `星图这次答不上来（${what}）：${reason}——${miss}，但这不是「星图里没有数据」，也不是你问错了。重试之前先看这条错误：它是星图那边出的。`
      }
      // 三种 kind 走同一个抬头（0.2.25）：面板名只从表里取，正文原样。
      // wrap:false 的那一行（手册）不加抬头，理由写在那行注释里。
      // [macro-fusion 0.2.68] 手册例外只免「抬头」，不免「说话」：它拿到不认识的参数时
      // 一样要在末尾补一句，否则 `action='guide', limit=5` 就成了全表唯一的静默角落。
      const wrap = (spec, { body, note }) => {
        if (spec.wrap === false) {
          const text = String(body ?? '')
          const extra = String(note ?? '').trim()
          return extra.length > 0 ? `${text}\n\n${extra}` : text
        }
        return panelText(spec.label, body, note)
      }
      // [macro-fusion 0.2.68] 这个面板不读的那几个参数：一声不吭地丢掉，用户会把结果读窄。
      const stray = strayNote(action, spec, args)
      if (spec.kind === 'call') {
        const guardNote = spec.guard?.(args) ?? ''
        const r = await flow.call(spec.call, pick(args, spec.params), exec)
        return wrap(spec, { body: r.text, note: [guardNote, stray].filter(Boolean).join(' · ') })
      }
      if (spec.kind === 'graph') {
        // 参数校验也挂在表上（guard 字段），分发这边不认识任何具体 action 的名字
        const guardNote = spec.guard?.(args) ?? ''
        const text = dbStorageRefusal !== ''
          ? `${spec.label}这次没读：记忆库存储路径未通过链接检查。`
          : await graphPanel(spec.graph, pick(args, spec.params), spec.what, spec.miss)
        // [macro-fusion 0.2.91] 体检的「相似」是近似签名，不是工具里的逐字重复度；两把尺子要摆到抬头里
        const ruler = action === 'hygiene' ? hygieneRulerNote(text, args) : ''
        return wrap(spec, { body: dbBrokenNote + text, note: [ruler, guardNote, stray].filter(Boolean).join(' · ') })
      }
      const impl = local[action]
      if (typeof impl !== 'function') throw new Error(`memory_admin：action=${action} 在表里但没有实现`)
      const out = await impl(args, exec)
      return wrap(spec, { body: out.body, note: [out.note, stray].filter(Boolean).join(' · ') })
    },
    presentCall(args) {
      // 卡片标题用表里的中文名：模型读到的 action 是 home/cost 这类键，用户看到的是面板名，
      // 两套写法各走各的时候，卡片会变成「记忆运维：stats」这种谁也不认识的东西（0.2.25）
      // [macro-fusion 0.2.60] 标题统一走 cardTitle()：空细节不留悬空冒号。
      // [macro-fusion 0.2.70] 前缀只放面板中文名——0.2.60 写的就是「prefix 是中文名」，
      // 这里却塞了品牌在里头（卡片上多了两个字），全表唯一一处；品牌本该只在抬头那一行，
      // 那几个字白占了 40 字的细节预算。细节位改成这一轮真给了的参数（cardDetail）。
      const shown = typeof args?.action === 'string' ? args.action.trim() : ''
      const spec = ACTIONS[shown]
      if (!spec) return { card: 'generic', title: cardTitle('未知动作', shown), kind: 'read' }
      return { card: 'generic', title: cardTitle(spec.label, cardDetail(args)), kind: 'read' }
    },
  }
}
