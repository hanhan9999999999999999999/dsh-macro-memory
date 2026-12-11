import fs from 'node:fs'
import { TEXT_OUT, pick } from '../shared.js'
import { recallAnswerKind } from '../contract.js'
import { cardTitle } from '../panel.js'
import { topicPagesMode, topicRowsOf, buildTopicPages, topicNavOf } from '../topicpages.js'
// [0.51.9] project 过滤零命中时，除了说「这是硬过滤」，再给库里最接近的真实项目名。
import { projectAnchor, projectIndex, projectSearchMissText } from '../projects.js'
// [0.51.10] 「库里没有这个词」时，给字面最接近的真实词面；只读 keywords / project / 短标题。
import { vocabIndex, termMissText } from '../vocab.js'
// [macro-fusion 0.2.109] 回执成本与预算：口径全在 tokencost.js（估算不是计量，够大才报）。
import { BUDGET_MIN, COST_HINT_MIN, COST_SHOW_MIN, budgetOf, costSentence, estTokens, fmtTokens } from '../tokencost.js'
// [macro-fusion 0.2.118] 检索融合：两路名次合成一张榜，重复条目只出现一次。
import { RRF_K, fuseRanked, fusedText, graphNodesOf, uidOf } from '../fusion.js'
// [0.51.4] 带本地条件时，星图节点先回本地库核对 project/status/created_at，再决定留不留。
import { GRAPH_LEVELS, filterGraphNodes, graphFilterNote, graphFiltersOf } from '../graphfilter.js'
// [0.19.0 · W5 F14] 证据计数：一次批量取回连接数，渲染在 fusion.js（那里才是命中行成形的地方）。
import { evidenceOn, fetchDegrees } from '../evidence.js'
import { workspaceOfExec } from '../dreamledger.js'
// [0.49.0 · W6 F9] 到期提醒：检索不删除过期条，只把过期条压后并在尾部点名。
import { readExpiries, expiryStateOf, expiryDateOf } from '../expiry.js'
import { shortIdsOf, shortenId } from '../shortid.js'
// [0.52.0 · F21] 条件列表：按 project / level / status / days 浏览，不跑关键词排序。
import { runList, listModeNotes } from '../list.js'
// [0.51.12 · W6 F15] 高频问句预计算页：命中 id 与回执正文落盘，条目一改/dream 一跑就失效。
import { precomputedMode, precomputedKey, precomputedLookup, precomputedBump, precomputedStore, precomputedWatermark, PRECOMPUTED_HIT_THRESHOLD } from '../precomputed.js'
import * as Meow from '../../../vendor/meow-memory/lib/index.js'

// [macro-fusion 0.2.58] mode 不做白名单时，老代码 `String(args.mode ?? 'local')` 会把
// 所有不认识的值静默当成 local：写 `mode:"Graph"` 的人以为拿到的是沿关联扩散，其实拿到的是
// 关键词命中（读者会把它当成「图里就这么几条」）；写 `mode:"similar"` 漏一个字母，
// 反过来抛「本地检索需要 query」——教他改一个他明明写过的词。
const MODE_VALUES = ['local', 'graph', 'bridge', 'similar', 'list']

/** [macro-fusion 0.2.60] 卡片上的中文名：和 memory_admin 的动作表同一套规矩（键是给机器的，名字是给人的）。 */
const MODE_LABELS = { local: '本地检索', graph: '沿关联扩散', bridge: '补邻居', similar: '相似条目', list: '条件列表' }

/** [0.51.12 · W6 F15] 缓存命中时贴在正文后的那行；`cached` 是给调用方与探针认的记号。 */
const PRECOMPUTED_CACHED_NOTE =
  `（cached：这问句 30 天内已问满 ${PRECOMPUTED_HIT_THRESHOLD} 次，命中序列与上次相同；` +
  '任一命中条目更新、归档或 dream 封存后会重新检索。）'

/**
 * 只属于本地检索的那几个条件（0.2.66）。
 *
 * graph / bridge 走的是星图，星图侧只认 limit / hops / chars / min_weight：用户在 graph 模式
 * 里给了 `project` / `level` / `days` / `k`，星图那一路把它们全丢掉——一声不吭地丢掉，
 * 读者却以为结果已经按项目筛过。而星图没接上时，这一问偏偏退到本地检索，
 * 同样这几个参数**又真的生效了**。同一组参数在两条路径上一进一出，尾注得跟着路径说话。
 */
const LOCAL_ONLY_PARAMS = ['level', 'project', 'status', 'days', 'docScope', 'content_max', 'context', 'explain']

/** 归一 mode：空串/纯空格 = 没给（local），大小写不敏感；不合法时把原值留住。 */
function modeOf(args) {
  const raw = args.mode
  const text = typeof raw === 'string' ? raw.trim() : ''
  if (text.length === 0) return { name: 'local', bad: false, raw: '' }
  const name = text.toLowerCase()
  return { name, bad: !MODE_VALUES.includes(name), raw: String(raw) }
}

/** 模式名对不上时：一句都不查，并把「哪种意图对应哪个词」写出来。 */
function badModeText(mode) {
  return (
    `mode 没生效：你给的是「${mode.raw}」，这里只认 local / graph / bridge / similar / list` +
    '（大小写不敏感，前后空格会去掉）。这次一条都没查——这不是「记忆里没有」，是模式名没对上。\n' +
    '对应关系：沿关联扩散用 graph；强相关但没读过的邻居用 bridge；相似条目用 similar + id；按条件浏览用 list；普通关键词检索用 local（默认）。'
  )
}

/**
 * [0.51.12 · W6 F15] 缓存命中就返回整段正文，未命中返回 null。
 * 放在薄壳外面，execute 里只留一行调用：模式名判完到 runSearch 之间不该堆逻辑。
 */
function precomputedHit(pre, exec, meowDir, flags) {
  const cached = precomputedLookup(pre, exec, meowDir)
  if (cached === null) return null
  if (cached.budgetNote !== '') flags.budgetNote = cached.budgetNote
  return `${cached.body}\n\n${PRECOMPUTED_CACHED_NOTE}`
}

/** 正文落定后计数；满阈值才存回执，失效那一次会在这里重新攒。 */
function precomputedAfterSearch(pre, exec, meowDir, body, flags, watermark) {
  if (precomputedBump(pre) < PRECOMPUTED_HIT_THRESHOLD) return
  precomputedStore(pre, exec, meowDir, body, flags.hitIds, watermark, flags.budgetNote ?? '')
}

/**
 * 参数给在了别的模式上：改动不了结果，但必须说一句，否则读者以为它生效了。
 *
 * [macro-fusion 0.2.65] 尾注不许撒谎：老写法对所有非 graph/bridge 模式一律说
 * 「limit 只在 graph / bridge 生效……这次没用上 limit」。可是 local 模式在「零命中自动扩散」
 * 或 `expand: true` 时，扩散那次呼叫读的正是 args.limit / args.hops 原值——
 * 条件被用上了，回执却告诉他没用上。于是 limit=0 的人看到「扩散没补到东西」，
 * 再看到「limit 这次没用上」，两句一起读成「星图里真没有」。这里按 flags.spread 说实话。
 */
function modeNotes(mode, args, flags = {}) {
  const notes = []
  const spread = flags.spread === true
  const tried = flags.spreadTried === true && !spread
  if (flags.docScopeNoExpand === true) {
    notes.push('docScope 只读这一篇：这次没做星图扩散。要看跨篇关联，去掉 docScope 再查。')
  }
  if (mode !== 'local' && args.expand === true) {
    notes.push(`expand 只在 local 模式生效（这次是 ${mode}），没有额外的本地检索。`)
  }
  // [0.52.0 · F21] sort / offset 是列表分页参数；写在检索模式里不会改变排序，必须说一句。
  if (args.sort !== undefined || args.offset !== undefined) {
    notes.push('sort / offset 只在 mode=list 的列表分页里生效；这次是检索模式，它们没有改变结果。')
  }
  // [macro-fusion 0.2.66] 星图接上了 → 这一问走星图，本地那几个条件真的没用上；
  // 星图没接上 → 这一问退到本地检索，同一批条件**真的生效了**（同一句老文案在这里说反话）。
  // 连「没给 query 就没算」也要分开：那时谁都没参与，不是「星图里只有这么多」。
  const fell = flags.graphFellBack === true
  const absent = flags.graphAbsentNoLocal === true
  if ((mode === 'graph' || mode === 'bridge') && args.k !== undefined) {
    const def = mode === 'graph' ? 10 : 4
    notes.push(
      fell
        ? `k 这次真的用上了：星图没接上，这一问退到本地检索，按你给的 k 取的结果——它不是「星图里就这么几条」。`
        : absent
          ? 'k 这次没参与：星图没接上、又没给 query，这一问压根没算。'
          : `k 是本地检索的条数；${mode} 模式用 limit，这次按 ${def} 条算。`,
    )
  }
  if (mode === 'graph' || mode === 'bridge') {
    const localOnly = LOCAL_ONLY_PARAMS.filter((n) => args[n] !== undefined)
    if (localOnly.length > 0) {
      const list = localOnly.join(' / ')
      notes.push(
        fell
          ? `${list} 这些是本地检索的条件：星图没接上，这一问退到本地检索，它们真的用上了——但结果不是星图给的。`
          : absent
            ? `${list} 这些是本地检索的条件：星图没接上、又没给 query，这一问压根没算，它们谁都没参与。`
            : `${list} 只在本地检索生效；${mode} 走星图，这次没用上它们（星图侧认的是 limit / hops / chars / min_weight 那几个）。`,
      )
    }
  }
  if (mode === 'local' && args.limit !== undefined) {
    notes.push(
      spread
        ? `limit 平时是 graph / bridge 的条数；这次扩散真的用了它（limit=${flags.spreadLimit}）——本地检索自己的条数仍用 k。`
        : tried
          ? `limit 平时是 graph / bridge 的条数；这次本来要扩散（会用 limit=${flags.spreadLimit}），但星图没接上——它没参与这次结果。`
          : 'limit 是 graph / bridge 的条数；这次没有扩散，limit 没用上（本地检索的条数用 k）。',
    )
  }
  if (mode === 'local' && args.hops !== undefined) {
    notes.push(
      spread
        ? `hops 平时是 graph / bridge 的扩散跳数；这次扩散真的用了它（hops=${flags.spreadHops}）。`
        : tried
          ? `hops 平时是 graph / bridge 的扩散跳数；这次本来要扩散（会用 hops=${flags.spreadHops}），但星图没接上——它没参与这次结果。`
          : 'hops 是 graph / bridge 的扩散跳数；这次没有扩散，hops 没用上。',
    )
  }
  if (mode === 'similar' && args.limit !== undefined) {
    notes.push('limit 只在 graph / bridge 生效；相似检索的条数用 k，这次没用上 limit。')
  }
  // [macro-fusion 0.2.67] 相似模式原来只有 limit 一句话，别的参数全沉默：
  // 它只认 id / k / content_max（meow 的 memory_find_similar 就这三个），
  // 于是 `query`（最危险——用户以为在按句子找）、level/project/status/days/explain、hops、memory_ids
  // 都被丢掉且一声不吭。0.2.66 把「本地条件在星图那条路上」说明白了，这张第三张表还没人管。
  if (mode === 'similar') {
    if (args.query !== undefined && String(args.query).trim() !== '') {
      notes.push(
        'query 在相似模式没用上：这一问是拿 id 指向的那条记忆去比，不是按你说的句子找——' +
          '想按句子找请用 local（默认），相似检索只认 id / k / content_max。',
      )
    }
    // 注意 content_max：它在 LOCAL_ONLY_PARAMS 里，但相似检索**认**它（meow 的
    // memory_find_similar 收 id / k / content_max）。第一版把它算进「没用上」，
    // 尾注当场自相矛盾——同一句里既说相似检索只认 content_max，又说它没参与。
    // 探针 AX7 就是抓这个的（全参数下要求四句齐），第一跑 3/4。所以这里先把它摘掉。
    const similarIgnored = LOCAL_ONLY_PARAMS.filter((n) => n !== 'content_max' && args[n] !== undefined)
    if (similarIgnored.length > 0) {
      notes.push(
        `${similarIgnored.join(' / ')} 是本地检索的条件；相似检索只认 id / k / content_max，` +
          '这次没用上它们——这不是「没有相似」，是这几个条件压根没算。',
      )
    }
    if (args.hops !== undefined) {
      notes.push('hops 是 graph / bridge 的扩散跳数；相似检索不扩散，这次没用上。')
    }
    if (args.memory_ids !== undefined) {
      notes.push('memory_ids 是 graph / bridge 的起点；相似检索只看 id 指向的那一条，这次没用上。')
    }
  }
  // [macro-fusion 0.2.69] 0.2.67 把「相似模式认不认别人」说清了，反过来还有两个口子没人管：
  // ① `id` 只有 mode=similar 当基准，写在别的模式里一声不吭地被丢掉；
  // ② `memory_ids` 的活是「扩散的起点」——local 模式零命中（或 expand=true）时会真的拿它起跳，
  //    可一旦这次没扩散，它就完全没参与，回执里却是空的。上面 hops 那三支正是这个参数的同族。
  if (mode !== 'similar' && typeof args.id === 'string' && args.id.trim() !== '') {
    notes.push(
      `id 只在 mode=similar 里当基准（这一问是 ${mode}），这次没用上它——这不是「这条记忆被排除了」。` +
        '想拿它当基准找相似条目，用 mode=similar 再问一次。',
    )
  }
  if (mode === 'local' && args.memory_ids !== undefined) {
    notes.push(
      spread
        ? 'memory_ids 这次真的用上了：关联扩散就是从你给的这几个 id 起跳的。'
        : tried
          ? 'memory_ids 平时是扩散的起点；这次本来要扩散（会用你给的 id），但星图没接上——它没参与这次结果。'
          : 'memory_ids 只在扩散时当起点（graph / bridge，或 local 加 expand）；这次没有扩散，它没用上。',
    )
  }
  const bridgeOnly = ['chars', 'min_weight'].filter((n) => args[n] !== undefined)
  if (bridgeOnly.length > 0 && mode !== 'bridge') {
    notes.push(`${bridgeOnly.join(' / ')} 只在 bridge 模式生效，这次没用上。`)
  }
  return notes
}

/**
 * [macro-fusion 0.2.109] 预算不是劝告，是约束：给了 budget 就自己收缩，并如实交代缩了什么。
 *
 * 收缩顺序有讲究：先砍 content_max（每条的字），再砍 k（条数）。反过来会先丢掉
 * 「还有别的相关记忆」这个信息，而砍字最坏只是让人自己再读一次——成本更低的那一步先动。
 *
 * 每一步都**真的重查一遍上游**，不是把字符串截短：截出来的半句会破坏条目结构，
 * 读者拿到「看着完整、其实被腰斩」的回执，比超预算更糟。
 */
async function fitBudget(flow, exec, baseArgs, main, budget) {
  const first = estTokens(main.text)
  if (first <= budget) return { main, note: `按 ${budget} token 预算给：实际 ≈${fmtTokens(first)} token，没缩。` }
  // [macro-fusion 0.2.124] 窗口是最贵的那一块：每条命中带 2N 条邻居，N=1 就能让回执翻倍。
  // 装不下时先把它关掉（context 1→0），再走「先砍字再砍条数」——关窗口只是让读者自己
  // 再查一次，砍字/砍条数会让答案直接消失。
  const rawCtx = Number(baseArgs.context ?? 0)
  const ctx0 = Number.isFinite(rawCtx) && rawCtx > 0 ? Math.min(3, Math.floor(rawCtx)) : 0
  if (ctx0 > 0) {
    const noCtx = await flow.call('memory_search', { ...baseArgs, context: 0 }, exec)
    const noCtxEst = estTokens(noCtx.text)
    if (noCtxEst <= budget) {
      return {
        main: noCtx,
        note: `按 ${budget} token 预算收紧了 1 次：context ${ctx0}→0（邻居先不铺开），实际 ≈${fmtTokens(noCtxEst)} token。`,
      }
    }
  }
  const rawK = Number(baseArgs.k ?? 10)
  const rawCm = Number(baseArgs.content_max ?? 300)
  const k0 = Number.isFinite(rawK) && rawK > 0 ? Math.floor(rawK) : 10
  // content_max=0 在 meow 侧是「全文」，不是「零个字」：这里给它一个够大的起点再往下砍。
  const cmLabel0 = rawCm === 0 ? '全文' : String(Number.isFinite(rawCm) && rawCm > 0 ? Math.floor(rawCm) : 300)
  let k = k0
  let cm = rawCm === 0 ? 2400 : Number.isFinite(rawCm) && rawCm > 0 ? Math.floor(rawCm) : 300
  let best = main
  let bestEst = first
  let tried = 0
  const take = async (args2) => {
    tried += 1
    const r = await flow.call('memory_search', args2, exec)
    return { r, est: estTokens(r.text) }
  }
  for (let i = 0; i < 4; i += 1) {
    if (cm > 60) cm = Math.max(60, Math.floor(cm / 2))
    else if (k > 1) k = Math.max(1, Math.floor(k / 2))
    else break
    const { r, est } = await take({ ...baseArgs, k, content_max: cm })
    if (est < bestEst) {
      best = r
      bestEst = est
    }
    if (est <= budget) {
      return {
        main: r,
        note: `按 ${budget} token 预算收紧了 ${tried} 次：k ${k0}→${k}、content_max ${cmLabel0}→${cm}，实际 ≈${fmtTokens(est)} token。`,
      }
    }
  }
  // [macro-fusion 0.2.109] 四级收紧还没装下，就把「能缩到的最小一份」真的拿一次。
  // 这里曾经靠猜：说「最小一次 ≈X、再小就只剩标题」，而那次 X 是第四级的估计值——
  // 也就是说，报「最小」的时候其实没试过最小。要么量到，要么不说。
  const { r: smallest, est: smallestEst } = await take({ ...baseArgs, k: 1, content_max: 60 })
  if (smallestEst <= budget) {
    return {
      main: smallest,
      note: `按 ${budget} token 预算收到了最小的一份：k ${k0}→1、content_max ${cmLabel0}→60，实际 ≈${fmtTokens(smallestEst)} token（再砍就只剩标题）。`,
    }
  }
  return {
    main: smallestEst < bestEst ? smallest : best,
    note: `预算 ${budget} token 装不下：最小一份（k=1、content_max=60）实测 ≈${fmtTokens(smallestEst)} token——再小就只剩标题，问不出东西；要么把预算提上去，要么换个更窄的 query。`,
  }
}

/**
 * [macro-fusion 0.2.110] 每条路径有它自己的旋钮。
 *
 * 0.2.109 只在本地这一路上落了预算，尾注老实写着「星图 / 相似两路不缩」——一句诚实的
 * 缺功能。可四路回执都是要进上下文的，凭什么只有一路能被约束。
 *
 * 旋钮名字各不相同（星图认 limit / hops，补邻居认 chars / limit，相似认 content_max / k），
 * 但收缩的道理是同一条：**先动「只是少看一点」的那个，再动「少给几条线索」的那个**。
 * 所以本地先砍字再砍条数、星图先砍条数再砍跳数、补邻居先砍字符预算再砍条数、
 * 相似先砍字再砍条数。min 用上游 schema 的下限，不自己发明地板。
 */
const PATH_KNOBS = {
  graph: [
    { key: 'limit', min: 1, def: 10 },
    { key: 'hops', min: 0, def: 2 },
  ],
  bridge: [
    { key: 'chars', min: 200, def: 900 },
    { key: 'limit', min: 1, def: 4 },
  ],
  similar: [
    { key: 'content_max', min: 60, def: 300 },
    { key: 'k', min: 1, def: 10 },
  ],
}

/**
 * [macro-fusion 0.2.110] 星图 / 补充 / 相似三路的预算：同一套「真重查、不截断」的循环。
 *
 * 和本地那一路（fitBudget）刻意不合并：本地那支的手感是 0.2.109 定的、有断言钉着，
 * 两套旋钮抽象成一套反而会把「先砍字再砍条数」这句容易犯错的话埋进通用代码里。
 * 代价是十几行重复，换来的是两条路各自说得清自己砍了什么。
 */
async function fitPath(flow, exec, { tool, baseArgs, main, budget, knobs, what }) {
  if (!budget || budget.value === null) return { main, note: '' }
  // 预算是 {value, note} 一份东西，不是数字：这里先摊成 cap，免得把对象直接拼进文案、
  // 也免得拿预算对象直接去比（那等于永远比不成立，一路滑到「装不下」）。
  const cap = Number(budget.value)
  if (!Number.isFinite(cap)) return { main, note: '' }
  const first = estTokens(main.text)
  const dials = knobs.map((kn) => {
    const raw = Number(baseArgs[kn.key])
    const from = Number.isFinite(raw) && raw >= kn.min ? Math.floor(raw) : kn.def
    return { ...kn, from, value: from }
  })
  // 只报真动过的旋钮：`hops 2→2` 这种「报了但没变」只会让读者以为它被砍了。
  const show = () => dials.filter((d) => d.value !== d.from).map((d) => `${d.key} ${d.from}→${d.value}`).join('、') || '没动到任何旋钮'
  const argsOf = () => {
    const a = { ...baseArgs }
    for (const d of dials) a[d.key] = d.value
    return a
  }
  if (first <= cap) {
    return { main, note: `${what}这一路按 ${cap} token 预算给：实际 ≈${fmtTokens(first)} token，没缩。` }
  }
  let best = main
  let bestEst = first
  let tried = 0
  for (let guard = 0; guard < 6; guard += 1) {
    const d = dials.find((x) => x.value > x.min)
    if (!d) break
    d.value = Math.max(d.min, Math.floor(d.value / 2))
    tried += 1
    const r = await flow.call(tool, argsOf(), exec)
    const est = estTokens(r.text)
    if (est < bestEst) {
      best = { text: r.text, value: r.value }
      bestEst = est
    }
    if (est <= cap) {
      return {
        main: { text: r.text, value: r.value },
        note: `${what}这一路按 ${cap} token 预算收紧了 ${tried} 次：${show()}，实际 ≈${fmtTokens(est)} token。`,
      }
    }
  }
  // 「最小」也要真量到：把所有旋钮压到下限再问一次，量出来才敢说「装不下」。
  for (const d of dials) d.value = d.min
  const smallest = await flow.call(tool, argsOf(), exec)
  const smallestEst = estTokens(smallest.text)
  const floorText = dials.map((d) => `${d.key}=${d.min}`).join('、')
  if (smallestEst <= cap) {
    return {
      main: { text: smallest.text, value: smallest.value },
      note: `${what}这一路收到了最小的一份：${show()}，实际 ≈${fmtTokens(smallestEst)} token（再砍就只剩标题）。`,
    }
  }
  return {
    main: smallestEst < bestEst ? { text: smallest.text, value: smallest.value } : best,
    note: `预算 ${cap} token 装不下：${what}这一路最小一份（${floorText}）实测 ≈${fmtTokens(smallestEst)} token——再小就只剩标题，问不出东西；要么把预算提上去，要么换个更窄的问法。`,
  }
}

/**
 * [macro-memory 0.15.0 · W8 / F20] 主题页导航段：开关开、且这次真有命中时才动手。
 *
 * 三道自保，缺一条就会把「加法」变成「风险」：
 *   1. **开关默认关**：关掉返回空串，回执与 0.9.3 逐字节相同（老库一个字节都不多读）。
 *   2. **失败一律静默**：聚页要读全库，读挂了就说没页——绝不因为导航段把检索搞坏（这是加法）。
 *   3. **只报命中**：一条页都没命中就返回空串，连标题都不出现。
 *
 * 页是**实时算出来的**（每次按需从库里聚，不落盘、不建表）：所以它永远等于此刻库里的样子，
 * 不会出现「页上写的和库里存的不是一回事」。代价是每次多读全库一遍——这也是它默认关的原因。
 */
function topicNavFor(config, exec, meowDir, flags) {
  if (topicPagesMode(config) !== 'on') return ''
  const ids = Array.isArray(flags?.hitIds) ? flags.hitIds : []
  if (ids.length === 0) return ''
  try {
    const workspace = workspaceOfExec(exec)
    if (!workspace) return ''
    const dir = typeof meowDir === 'function' ? meowDir() : meowDir
    const rows = topicRowsOf(workspace, dir)
    if (!Array.isArray(rows) || rows.length === 0) return ''
    const { pages } = buildTopicPages(rows)
    if (pages.length === 0) return ''
    // 命中 id 可能是短前缀（回执里印的就是短 id），页里存的是全 id —— 两边都按前缀认。
    flags.topicPages = pages.length
    return topicNavOf(pages, ids)
  } catch {
    return ''
  }
}

/**
 * [macro-fusion 0.2.109] 星图那两路退回本地兜底时，预算同样要生效——
 * 兜底也是一次真检索，凭什么它就能超预算。tryCall 没拿到东西就原样放过。
 */
async function maybeFit(flow, exec, baseArgs, got, budget, flags) {
  if (!budget || budget.value === null) return got
  if (String(got.text ?? '').trim().length === 0) return got
  const fit = await fitBudget(flow, exec, baseArgs, { text: got.text, value: got.value }, budget.value)
  flags.budgetNote = fit.note
  return { ...got, text: fit.main.text, value: fit.main.value }
}

/**
 * [macro-fusion 0.2.109] 出口上的一段成本账：先说你给的条件怎么了（预算没被采纳 / 这次没东西可缩），
 * 再报这一回的量级。够小就不报——省 token 的工具自己先要省。
 *
 * [macro-fusion 0.2.110] 那句「预算只在本地生效」的尾注删了：四路都听预算了。
 * 留下的只剩真话——这一路没缩，是因为这条路上本来就没有可缩的东西。
 */
/**
 * [0.22.2] 「配了重排、但这次没跑」必须说出来。
 *
 * 现状（PLAN-SCORE 7.4 的第二个缺口）：onnxruntime-node 缺失、或模型还没下完时，provider()
 * 安静地返回 null，引擎退回纯词法——检索照常出结果，**回执里一个字都不提**，用户以为语义重排
 * 一直开着。实测影响不是小数点：中文 40 题上开重排与关重排的 hit@5 差 10 个点，英文 LoCoMo 差
 * 4.6 个点，两种口径混着用，读数就不可比。
 *
 * 只在三种情况下说话，且都不是用户主动选择的结果：runtime === 'error'（缺 onnxruntime-node）、
 * modelReady === false（模型没下完）、或运行时没就绪。rerank: false 时一个字不说——那是用户自己关的。
 * 返回空串表示不用提示，调用方据此决定要不要多拼一段。
 */
export function rerankDegradeNote(rerankState, query = '') {
  let st = null
  try {
    st = typeof rerankState === 'function' ? rerankState() : null
  } catch {
    return ''
  }
  if (!st || st.enabled !== true) return ''
  // [0.60.1 · AUDIT B/C] 引擎侧（meow）的重排失败是另一路状态：插件自己的 provider.status()
  // 只答「配没配、模型在不在」，看不见「这次调用抛了什么」。不在这里说，用户就会以为
  // 语义重排一直开着——实测中文 40 题上开与关的 hit@5 差 10 个点。
  if (typeof st.engineError === 'string' && st.engineError !== '') {
    return (
      '· 这次没有语义重排：引擎侧报错（' +
      st.engineError.slice(0, 160) +
      '），结果按纯词法排序（修好后自动恢复）。'
    )
  }
  // [0.22.4 · A3] 语言门先判：模型就绪 ≠ 这次真跑了。旧逻辑只要 runtime ready 就在下面那行返回
  // 空串——等于替插件圆谎：审计时正是这句让人以为「重排开着且生效」，实测中文读数却与关掉时一字不差。
  //
  // [0.24.9] 语义变了：中文不再被整段跳过，而是换中文 CE。于是 `cjk` 只剩一种含义——中文问句 +
  // 中文重排模型没装（ensureZhRuntime 找不到目录，只说不下载）。旧文案「英文模型在中文上负收益」
  // 成了历史（0.22.4 的英文模型中文门已连同 DSH_RERANK_CJK 一起拆掉），留着会指错方向：
  // 让人去设 DSH_RERANK_CJK=1，那救不了「没模型」。
  if (st.lastSkip === 'cjk' && st.lastQuery === String(query ?? '')) {
    const where = st.cjkModelDir ? '（找的是 ' + st.cjkModelDir + '）' : ''
    return '· 这次没有语义重排：问句以中文为主，但中文重排模型（bge-reranker-base，约 279MB）没装' + where + '。把它放到 memoryHome/models/bge-reranker-base，或设 DSH_RERANK_CJK_MODEL_DIR 指过去，下次中文问句就会走语义重排。结果按纯词法排序（要彻底关掉这条提示就设 rerank: false）。'
  }
  if (st.runtime === 'ready' && st.modelReady === true) return ''
  const why =
    st.runtime === 'error'
      ? '缺 onnxruntime-node（装上就有重排能力，不用改配置）'
      : st.modelReady === false
        ? '模型还没下完（ms-marco-MiniLM-L-12-v2 约 33MB，首次用到时后台下载）'
        : '运行时没就绪'
  return '· 这次没有语义重排：' + why + '。结果按纯词法排序（要彻底关掉这条提示就设 rerank: false）。'
}
/**
 * [0.22.6 · P0-1] 稠密的「这次没跑」也要说——与上面重排那条是同一课的另一半。
 *
 * 为什么非说不可：`vendor/meow-memory/lib/index.js` 的 searchHybrid 有七条返回路径，
 * 其中五条是「稠密没参与」，全都安静地退回词法结果。用户配好了模型、回执里也有像样的命中，
 * 就会以为语义检索一直在帮忙——而实测中文 hit@1 的 +3.92pp 全部来自「覆盖度 < 0.6 时才并票」
 * 那一档，覆盖度高的题一次都没用上。不说清楚，读数就没法和「关掉稠密」的那一跑对比。
 *
 * 只在两种情况下说话，且都不是用户主动选择的结果：
 *   arm === 'not-ready'  模型/依赖没就绪，或编码抛错（要修环境，最该说的就是这条）
 *   arm === 'gate-en'    问句非中文，语言门整段跳过（每个进程只说一次，免得英文用户每问一句看一遍）
 * 剩下的 off / off-env / fuse-off 是用户自己关的，一个字不说；confident / rescue / fuse 是正常干活。
 * 返回空串表示不用提示，调用方据此决定要不要多拼一段。
 */
let denseGateEnTold = false
export function denseDegradeNote(denseState, query = '') {
  let st = null
  try {
    st = typeof denseState === 'function' ? denseState() : null
  } catch {
    return ''
  }
  const last = st?.last
  // 上一次调用留下的 arm 不能拿来解释这一条问句：并发两路检索时会张冠李戴。
  if (!last || String(last.query ?? '') !== String(query ?? '')) return ''
  const arm = String(last.arm ?? '')
  if (arm === 'not-ready') {
    const err = String(st?.status?.err ?? '')
    const why = err !== '' && err !== 'undefined' ? `（${err}）` : ''
    return '· 这次没有语义兜底：稠密模型没就绪' + why + '，结果按纯词法排序（模型放到位就自动走，不用改配置）。'
  }
  if (arm === 'gate-en') {
    if (denseGateEnTold) return ''
    denseGateEnTold = true
    return '· 这次没有语义兜底：问句以英文为主，英文词法（词干化+同义归一）上稠密实测是净负（LoCoMo 1,531 题 hit@20 −1.30pp、MRR 微降），已按语言门跳过。'
  }
  return ''
}
function costTail(body, { budget, flags }) {
  const parts = []
  if (budget.note !== '') parts.push(budget.note)
  if (flags.budgetNote) parts.push(flags.budgetNote)
  if (budget.value !== null && !flags.budgetNote) {
    parts.push(`budget ${budget.value} 这次没派上用场：这条路上没有可缩的东西（比如零命中、空图，或本来就没展开）。`)
  }
  const est = estTokens(body)
  if (budget.value !== null || est >= COST_SHOW_MIN) {
    const hint =
      budget.value === null && est >= COST_HINT_MIN
        ? '；只想看骨架就加 budget=400（工具会自己砍条数、砍字数，并交代砍了什么）'
        : ''
    parts.push(`${costSentence(body)}${hint}`)
  }
  return parts.length > 0 ? `${body}\n\n${parts.join(' ')}` : body
}

/**
 * [0.15.0 · W8 / F20] 主题页导航接在**检索正文**上，而不是接在出口的薄壳上。
 *
 * 为什么放在这一层：runSearchCore 有十几个 return，每一个都只交一段正文；而出口那三行
 * （text → notes → body → costTail）是「尾注与成本账各拼一次」的结构，verify 有一条判据
 * 逐字钉着它。导航段属于正文（读者眼里的「先页后条」），所以在这里加，不动薄壳。
 *
 * 开关关、零命中、聚页失败——三种情况都原样返回，一个字节都不多。
 */
/** 检索尾部只点名「过期」这一件事：不删除、不否定，也不把过期条从结果里拿掉。 */
function withExpiryFooter(text, flags) {
  if (flags?.expiryOn === false) return text
  const list = Array.isArray(flags?.expiredHits) ? flags.expiredHits : []
  if (list.length === 0) return text
  const names = list
    .slice(0, 3)
    .map((h) => `${String(h.id ?? '').slice(0, 12)}（${String(h.date ?? '')}）`)
    .join('、')
  const more = list.length > 3 ? ` 等 ${list.length} 条` : ''
  return `${text}\n\n⏳ 过期提醒：${list.length} 条已过期（${names}${more}）。它们仍在结果里，只是排到后面；没有删除。`
}

async function runSearch(flow, args, exec, flags = {}, budget = { value: null, note: '' }, mqConfig = {}, shorten = null, topicCtx = null) {
  const text = await runSearchCore(flow, args, exec, flags, budget, mqConfig, shorten, topicCtx?.meowDir)
  const nav = topicNavFor(topicCtx?.config, exec, topicCtx?.meowDir, flags)
  const head = nav === '' ? text : `${nav}\n\n${text}`
  return withExpiryFooter(head, flags)
}

async function runSearchCore(flow, args, exec, flags = {}, budget = { value: null, note: '' }, mqConfig = {}, shorten = null, meowDir = null) {
  const mode = modeOf(args).name
  const query = typeof args.query === 'string' ? args.query : ''
  // [0.50.0 · F13] 长条目读时摘要：工具参数优先，没给就跟随设置（默认开）。
  // 这里只算一次，三条本地兜底路径都带同一个值——否则星图缺席兜底会悄悄退回旧回执。
  const abstractOn = typeof args.abstract === 'boolean' ? args.abstract : mqConfig?.abstract !== false

  await flow.flushLinks(exec)

  if (mode === 'graph' || mode === 'bridge') {
    const tool = mode === 'graph' ? 'nebula_recall' : 'nebula_bridge'
    const payload =
      mode === 'graph'
        ? pick(args, ['query', 'memory_ids', 'limit', 'hops', 'entity', 'dynamic_hops'])
        : pick(args, ['query', 'memory_ids', 'limit', 'chars', 'min_weight', 'hops'])
    const r = await flow.tryCall(tool, payload, exec, mode === 'graph' ? '星图检索' : '星图补充')
    if (r.entry) {
      // 0.2.39：空命中也背两个意思——「图里真没有」和「图还没建完」。
      // 后者这一问等于没算，绝不能原样转述成「没有匹配」，那等于替用户确认了一件没算的事。
      if (recallAnswerKind(r.text) === 'emptyGraph') {
        const what = mode === 'graph' ? '沿关联扩散' : '补充邻居'
        if (query.trim().length === 0) {
          // [macro-fusion 0.2.66] 星图在、但空图 + 没 query：连本地兜底都没做。
          // 尾注得说「这一问没算」，而不是替它报「星图里就这么几条」。
          flags.graphAbsentNoLocal = true
          return `星图现在还是空的（还没建完，约 12s 一轮巡检），${what}这一问等于没算——给个 query 我就能先用本地检索兜住；记忆本身没受影响。`
        }
        const fallbackArgs = { ...pick(args, ['query', 'docScope', 'level', 'project', 'status', 'days', 'as_of', 'k', 'content_max', 'context', 'explain', 'min_rel', 'dedupe', 'pack', 'band_keep', 'rrf', 'private_boost']), abstract: abstractOn }
        let local = await flow.tryCall('memory_search', fallbackArgs, exec, '本地检索')
        local = await maybeFit(flow, exec, fallbackArgs, local, budget, flags)
        flags.graphFellBack = true
        return `星图现在还是空的（还没建完，约 12s 一轮巡检），${what}这次没算——这不是「没有这条记忆」的答案。先给本地结果：\n\n${local.text}`
      }
      // [macro-fusion 0.2.110] 星图这一路的回执同样进上下文：给了预算就按它自己的旋钮收紧。
      const fitted = await fitPath(flow, exec, {
        tool,
        baseArgs: payload,
        main: { text: r.text, value: r.value },
        budget,
        knobs: PATH_KNOBS[mode],
        what: MODE_LABELS[mode],
      })
      if (fitted.note !== '') flags.budgetNote = fitted.note
      return fitted.main.text
    }
    // 星图缺席（没装配 / 被配置关掉 / 引擎还没起）：以 meow 为主，记忆照样要查得到。
    // 这里不能把「这项能力还没就绪」原样甩给模型——它刚被告知用 mode=graph，报错等于教它别信工具面。
    if (query.trim().length === 0) {
      flags.graphAbsentNoLocal = true
      return `星图这次没接上，而 ${mode === 'graph' ? '沿关联扩散' : '补充邻居'}只走星图；给个 query 我就能先用本地检索兜住。`
    }
    const localArgs = { ...pick(args, ['query', 'docScope', 'level', 'project', 'status', 'days', 'as_of', 'k', 'content_max', 'context', 'explain', 'min_rel', 'dedupe', 'pack', 'band_keep', 'rrf', 'private_boost']), abstract: abstractOn }
    let main = await flow.tryCall('memory_search', localArgs, exec, '本地检索')
    main = await maybeFit(flow, exec, localArgs, main, budget, flags)
    flags.graphFellBack = true
    const head =
      mode === 'graph'
        ? '星图这次没接上，先只给本地检索结果（沿关联扩散等星图就绪后再试）：'
        : '星图这次没接上，先只给本地检索结果（补充邻居等星图就绪后再试）：'
    return `${head}\n\n${main.text}`
  }
  if (mode === 'similar') {
    if (typeof args.id !== 'string' || args.id.length === 0) {
      throw new Error('memory_search：mode=similar 需要 id（基准记忆 id）。')
    }
    const r = await flow.tryCall('memory_find_similar', pick(args, ['id', 'k', 'content_max']), exec, '相似检索')
    const said = String(r.text ?? '')
    // 0.2.46：meow 老的 render 在「一条都没有」时返回空数组，这里就只剩 `{"hits": []}`——
    // 一句解释都没有，读者分不清「没有相似」和「没比」。子插件补丁在位时这句兜底不会被用到，
    // 它守的是「上游把补丁冲掉」这一种情况；说的是「没算成」，不替它下「没有相似」的结论。
    if (said.trim() === '' || /^\s*\{\s*"hits"\s*:\s*\[\s*\]\s*\}\s*$/.test(said)) {
      // [macro-fusion 0.2.90] 末句原来写「或等下一次会话」——那是 0.2.88 及以前的行为（候选按会话整批排除）。
      // 0.2.89 起本会话新写的条目也算候选，「等下一次会话」就成了过期的劝告，会把读者指向一个假原因。
      return (
        '相似检索这次没给出任何内容：可能是这条记忆拆不出可比的词、库里就只有这一条，' +
        '或者这一轮已经端给你看过的都排除了、剩下的 k 又太小——这不是「记忆里没有相似的东西」。' +
        '换一条基准、把 k 给大一点再问。'
      )
    }
    // [macro-fusion 0.2.110] 相似这一路也是进上下文的回执，预算同样要落。
    const fitted = await fitPath(flow, exec, {
      tool: 'memory_find_similar',
      baseArgs: pick(args, ['id', 'k', 'content_max']),
      main: { text: said, value: r.value },
      budget,
      knobs: PATH_KNOBS.similar,
      what: MODE_LABELS.similar,
    })
    if (fitted.note !== '') flags.budgetNote = fitted.note
    return fitted.main.text
  }

  const localArgs = { ...pick(args, ['query', 'docScope', 'level', 'project', 'status', 'days', 'as_of', 'k', 'content_max', 'context', 'explain', 'min_rel', 'dedupe', 'pack', 'band_keep', 'rrf', 'private_boost']), abstract: abstractOn }
  // 原 memory_search 的 query 是必填。统一工具因为要兼 mode=similar/graph 没法在 schema 里写死，
  // 就在这里把「本地检索必须给 query」守回来——否则会静默返回空结果，比报错更难查。
  // [0.51.3 · 长文文档] docScope 自己就是条件：整篇取回可以不写 query。
  const docScopeOn = typeof args.docScope === 'string' && args.docScope.trim().length > 0
  if (query.trim().length === 0 && !docScopeOn) {
    throw new Error('memory_search：本地检索需要 query；只想沿星图扩散请用 mode="graph"，想找相似条目请用 mode="similar" + id，想整篇读文档请用 docScope。')
  }
  let main = await flow.call('memory_search', localArgs, exec)
  // [0.51.9] 先记下项目名候选：预算重查 / 查询分解都可能换掉 main.text，候选只算一次。
  const projectMiss = projectMissTextOf(main, args, exec, meowDir)
  // [0.51.10] 只在引擎判「这个词一次都没出现过」时读词表；正常命中不付这份扫描。
  const termMiss = termMissTextOf(main, args, exec, meowDir)
  // [macro-fusion 0.2.51] 上游一个字都不给时，空字符串会被读成「一条都没有」。
  // 同 0.2.49 / 0.2.50：没有回执不等于没有结果，这里把「没说话」和「没东西」分开。
  if (String(main.text ?? '').trim().length === 0) {
    return (
      '检索这次没有任何回执（既没有条目，也没说为什么没有）——这不是「记忆里没有这条」：' +
      '换个关键词再查一次，或先用 memory_project 看一眼这个项目里到底有什么。'
    )
  }
  // [macro-fusion 0.2.109] 预算在这里落：先按你给的条件拿一遍，超了再逐级收紧——
  // 顺序上必须排在 expand 之前，否则星图扩散那一段会加在「已经超预算」的本地结果后面。
  if (budget.value !== null) {
    const fit = await fitBudget(flow, exec, localArgs, main, budget.value)
    main = fit.main
    flags.budgetNote = fit.note
  }
  // [macro-memory 0.4.0 P1] 查询分解：排在预算收紧之后、扩散之前——
  // 收紧那一步会拿 localArgs 重查一次（补充段会被重查冲掉），而扩散要用合并后的 value.hits。
  if (multiQueryMode(mqConfig) !== 'off' && query.trim().length > 0) {
    main = await augmentByDecompose({ flow, exec, main, localArgs, query, flags, budget, shorten })
  }
  // [0.51.9] 候选放在预算与分解之后：这两步会重查并覆盖正文，先拼会被冲掉。
  if (projectMiss !== '') main = { ...main, text: `${main.text}\n\n${projectMiss}` }
  if (termMiss !== '') main = { ...main, text: `${main.text}\n\n${termMiss}` }
  // [0.49.0 · W6 F9] 只对这次真正命中的条读旁表；过期集合同时给融合排序和出口尾注。
  const expiryEnabled = mqConfig?.expiry !== false
  flags.expiryOn = expiryEnabled
  const expiredHits = []
  if (expiryEnabled) {
    const hitList = Array.isArray(main.value?.hits) ? main.value.hits : []
    const expiryDir = typeof meowDir === 'function' ? meowDir() : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
    const expiryMap = readExpiries({
      workspace: workspaceOfExec(exec),
      dir: expiryDir,
      ids: hitList.map((h) => String(h?.id ?? '')).filter((one) => one !== ''),
    })
    const expiryNow = Date.now()
    for (const one of expiryMap.values()) {
      if (expiryStateOf(one.at, expiryNow)?.expired === true) expiredHits.push({ id: one.id, date: expiryDateOf(one.at) })
    }
  }
  flags.expiredIds = new Set(expiredHits.map((one) => one.id))
  flags.expiredHits = expiredHits
  const hits = Array.isArray(main.value?.hits) ? main.value.hits.length : 0
  // [macro-memory 0.15.0 · F20] 主题页导航要用「这次命中哪几条」，而下面十几个 return 都只
  // 交出一个字符串。flags 本来就是专门往外带事实的旁路（fused / spread 都走这条），
  // 命中 id 也照此办理：出口上一处取用，不必改每一条 return 的形状。
  // 只在还没有值时落：星图那一路（graph / bridge / similar）不走这段，能到这里的只有本地路。
  if (Array.isArray(main.value?.hits) && !Array.isArray(flags.hitIds)) {
    flags.hitIds = main.value.hits.map((h) => String(h?.id ?? '')).filter((one) => one !== '')
  }
  // [macro-fusion 0.2.133] 主人 2026-11-21 明令：默认关闭的有用能力要全开，不要急着省 token。
  // 以前要 expand=true 或本地零命中才扩散——可星图那一路提供的是「跨会话、跨项目才看得见」的线索，
  // 本地命中越多反而越用不上它，等于把最有用的一半藏起来。现在默认扩散，只有显式 expand:false 才关。
  // [0.44.0 · as_of] 星图没有时间维度：把今天的关联当成「当时也相关」是替读者编结论。
  // 所以回溯查询只走本地，并在回执末尾说清这一刀；显式 expand:true 也不改——要看今天的关系，
  // 去掉 as_of 再查一次就行。
  const asOfQuery = typeof args.as_of === 'string' && args.as_of.trim().length > 0
  // [0.51.4 · 过滤与扩散] project / level / status / days 只存在本地库；星图节点没有这些字段。
  // 旧实现一见到过滤就整条关掉扩散，项目内跨会话的关联也跟着丢了。现在照常扩散，
  // 再把节点拿回本地库按同一套条件核对（见 readGraphRows / filterGraphNodes）；
  // 核对不了的节点一律排除，绝不把「证明不了」当成「属于这个项目」。
  const filters = graphFiltersOf(args)
  // as_of 仍然是硬边界：星图没有时间维度，不能拿今天的边去回答「当时」。
  // expand:false 是用户明确关掉，不必再解释。
  const wantExpand = !asOfQuery && !docScopeOn && args.expand !== false
  if (!wantExpand) {
    if (docScopeOn && args.expand !== false) flags.docScopeNoExpand = true
    if (asOfQuery) {
      return `${main.text}\n\n（as_of 只回溯本地库：星图没有时间维度，这次没做关联扩散。要看今天的关系，去掉 as_of 再查一次。）`
    }
    return main.text
  }
  if (query.length === 0 && !Array.isArray(args.memory_ids)) return main.text

  // [macro-fusion 0.2.65] 这次扩散真的读了 limit / hops，把用上的值记下来——
  // 尾注据此说实话（老写法在这里用上了参数，尾注却声明「没用上」）。
  // 三种状态要分开：真的扩散了 / 本要扩散但星图没接上 / 根本没走到扩散。
  const spreadLimit = args.limit ?? 5
  const spreadHops = args.hops ?? 2
  flags.spreadLimit = spreadLimit
  flags.spreadHops = spreadHops
  flags.spreadTried = true
  const spread = await flow.tryCall(
    'nebula_recall',
    { query, memory_ids: args.memory_ids, limit: spreadLimit, hops: spreadHops },
    exec,
    '星图扩散',
  )
  if (spread.entry) flags.spread = true
  // 本地检索是主语，扩散只是加料。加不上就说一句「没加」，绝不把 tryCall 的失败文案
  // （`星图扩散未完成：macro-memory：这项能力还没就绪…`）拼进一个本来成功的结果里
  if (!spread.entry) {
    const tail = filters.active
      ? `；${filters.label} 已在本地结果上生效，不会混入别的项目`
      : ''
    return `${main.text}\n\n（星图这次没接上，关联扩散没做${tail}——先把本地结果给你。）`
  }
  // 空图时的「没有匹配」不是佐证，是没算：不说明的话，本地零命中 + 星图零命中
  // 读起来像「两边都确认没有这条记忆」，而其实星图那边一次都没算。
  if (recallAnswerKind(spread.text) === 'emptyGraph') {
    const tail = filters.active ? `；${filters.label} 已在本地结果上生效` : ''
    return `${main.text}\n\n（星图现在还是空的（还没建完），关联扩散这次没算${tail}——上面的本地结果就是全部，这不是「确认没有」，过几分钟再搜一次。）`
  }
  // [0.51.4] 星图给了节点，但这几个条件只存在本地库。先回本地库核对，再决定哪些节点能进融合。
  // 核对失败就退回旧行为（只给本地结果），绝不把没核对过的节点混进来。
  const rawNodes = graphNodesOf(spread.text)
  let graphNodes = rawNodes
  let graphNote = ''
  if (filters.active) {
    const loaded = readGraphRows(rawNodes, exec, meowDir)
    if (!loaded.ok) {
      return `${main.text}\n\n（${filters.label} 只在本地库有字段；星图节点没能在本地核对（${loaded.why}），这次没有做关联扩散。要看跨项目线索，去掉过滤再搜一次。）`
    }
    const filtered = filterGraphNodes(rawNodes, { filters, rows: loaded.rows })
    graphNodes = filtered.nodes
    graphNote = graphFilterNote(filters, filtered)
    flags.graphFilterKept = graphNodes.length
    flags.graphFilterTotal = filtered.total
    if (graphNodes.length === 0) {
      return `${main.text}\n\n（${graphNote}）`
    }
  }
  // [macro-fusion 0.2.118] 两路都算出来了 → 先试着合成一张榜。
  // 老做法是把两段文本上下拼在一起：同一堆记忆在两段里各出现一次（第二遍白花 token），
  // 而「两条路都命中」这件事本身是最强的相关性证据，却没有任何人替读者指出来。
  // 融合只按**名次**合（RRF），因为两路的分数不同源，拿分数线不同的两组数比大小是在编结论。
  const fusedHead = await fusedPart({
    localValue: main.value,
    graphText: spread.text,
    graphNodes,
    graphNote,
    // 带过滤时允许「本地零命中、星图有节点」也合成一张只有星图线索的榜：
    // 过滤后的节点已经逐条核对过，不能再退回两段式把未过滤的原文贴出来。
    allowGraphOnly: filters.active,
    spreadLimit,
    budget,
    flags,
    shorten,
    flow,
    exec,
    config: mqConfig,
    expiredIds: flags.expiredIds,
  })
  if (fusedHead !== null) return fusedHead
  if (filters.active) return `${main.text}\n\n（${graphNote}；星图这次没能并成榜，先只给本地结果。）`
  // [macro-fusion 0.2.110] 扩散这一段也在同一份回执里，预算到这儿还没花完——
  // 那就按**剩余**预算去要它：整份回执的总量才是读者的成本，分段各算一遍等于自欺。
  if (budget.value !== null) {
    const used = estTokens(main.text)
    const remain = budget.value - used
    if (remain < BUDGET_MIN) {
      const said = `budget ${budget.value} token 已经被本地结果用掉（≈${fmtTokens(used)} token），星图扩散这一段按剩余预算拿不出来：要扩散就用 expand=false 关掉它，或者把预算提上去。`
      flags.budgetNote = flags.budgetNote ? `${flags.budgetNote} ${said}` : said
      return main.text
    }
    const spreadFit = await fitPath(flow, exec, {
      tool: 'nebula_recall',
      baseArgs: { query, memory_ids: args.memory_ids, limit: spreadLimit, hops: spreadHops },
      main: { text: spread.text, value: spread.value },
      budget: { value: remain },
      knobs: PATH_KNOBS.graph,
      what: MODE_LABELS.graph,
    })
    if (spreadFit.note !== '') {
      const said = `（星图扩散按剩余 ${remain} token 预算算：${spreadFit.note}）`
      flags.budgetNote = flags.budgetNote ? `${flags.budgetNote} ${said}` : said
    }
    return `${main.text}\n\n— 星图关联扩散 —\n${spreadFit.main.text}`
  }
  return `${main.text}\n\n— 星图关联扩散 —\n${spread.text}`
}

/**
 * [macro-fusion 0.2.118] 两路合一张榜；合不了就返回 null，让调用方走原来的两段式。
 *
 * 什么时候「合不了」：本地一条没命中（那就没有榜，只有星图的关联线索，两段式更好读）、
 * 星图回执解析不出节点（形状变了 / 补丁被冲掉）、或者预算紧到连本地那部分都装不下——
 * 这三种都退回老路径，而不是硬凑一张半张的榜。
 *
 * 融合省下的是 token：同一堆记忆不再出现两遍，星图独有的只带「为什么相关」+ 摘要，
 * 不带全文（全文在本地命中里已经有了）。多出来的是那句「两路都命中 N 条」——
 * 两条互不相干的检索方式同时捞到同一条，是这条记忆与当前处境相关的**最硬**的证据。
 */
async function fusedPart({
  localValue,
  graphText,
  graphNodes = null,
  graphNote = '',
  allowGraphOnly = false,
  spreadLimit,
  budget,
  flags,
  shorten = null,
  flow = null,
  exec = null,
  config = null,
  expiredIds = null,
}) {
  const localHits = Array.isArray(localValue?.hits) ? localValue.hits : []
  // [0.51.4] 调用方可能已经按 project/level/status/days 筛过节点；这时不能再从原文重解析，
  // 否则被排除的节点会借两段式/原文回显重新出现。
  const nodes = Array.isArray(graphNodes) ? graphNodes : graphNodesOf(graphText)
  if (nodes.length === 0) return null
  if (localHits.length === 0 && !allowGraphOnly) return null
  const fused = fuseRanked({ localHits, graphNodes: nodes, expiredIds })
  if (fused.rows.length === 0) return null

  // [0.19.0 · W5 F14] 证据数（这条连了几条别的记忆）：只在本地命中那几行印，**一次批量**问回来。
  // 逐条 nebula_inspect 是 k 次往返，而这里只要一个整数；批量失败就整批不印（空表 ≠ 全是 0）。
  // 只在融合榜这条路上取：两段式回执本来就没有榜，多花一次调用换不来一个能挂的地方。
  const degreeIds = fused.rows.filter((r) => r.localRank > 0).map((r) => String(r.local?.id ?? r.uid ?? '')).filter((one) => one !== '')
  const degrees = flow && evidenceOn(config) ? await fetchDegrees(flow, exec, degreeIds) : null

  const asked = Number(spreadLimit)
  const graphCap = Number.isFinite(asked) ? Math.max(0, asked) : 5
  const noteHead = String(localValue?.note ?? '').trim()
  const rankNote =
    fused.both > 0
      ? `融合榜（本地 # / 星图 # 两路按名次合并，RRF k=${RRF_K}）：两路都命中 ${fused.both} 条、本地独有 ${fused.localOnly} 条、星图独有 ${fused.graphOnly} 条——重复的条目只出现一次，两路都命中的排在最前。`
      : localHits.length === 0
        ? `星图关联扩散（本地这次没有命中）：下面 ${fused.graphOnly} 条都靠关联进来，且已按同一套本地条件核对过。`
        : `融合榜（本地 # / 星图 # 两路按名次合并，RRF k=${RRF_K}）：这次两路没有重叠（本地 ${localHits.length} 条、星图 ${nodes.length} 条），按名次排在一起。`
  const head = [rankNote, graphNote, noteHead].filter((x) => x !== '').join('\n')
  const build = (shown) =>
    fusedText({
      note: head,
      rows: fused.rows,
      k: localHits.length,
      graphShown: shown,
      shorten: typeof shorten === 'function' ? shorten : undefined,
      degrees,
      dropped: Math.max(0, fused.graphOnly - shown),
    })

  let graphShown = Math.min(graphCap, fused.graphOnly)
  let text = build(graphShown)
  if (budget.value !== null && estTokens(text) > budget.value) {
    // 先砍星图的独有条目：它们只是「为什么相关」的线索，本地命中的全文是答案本身。
    let shown = graphShown
    while (shown > 0 && estTokens(build(shown)) > budget.value) shown -= 1
    if (estTokens(build(shown)) > budget.value) return null
    const said = `（融合榜按 ${budget.value} token 预算收紧：星图独有的条目从 ${graphShown} 条压到 ${shown} 条。）`
    flags.budgetNote = flags.budgetNote ? `${flags.budgetNote} ${said}` : said
    graphShown = shown
    text = build(shown)
  }
  flags.fused = true
  flags.fusedBoth = fused.both
  // [0.15.0 · F20] 融合榜是读者真正看到的那个榜，主题页命中要对齐到它，不是对齐到本地那一路。
  flags.hitIds = fused.rows.map((r) => String(r?.uid ?? '')).filter((one) => one !== '')
  return text
}

/**
 * [macro-memory 0.4.0 P1] 查询分解：一句话里塞了两件事时，本地检索按整句算一次 BM25，
 * 两边的词互相稀释，可能双双掉出榜——multi-hop 是四类题里最低的一类（0.5887，2026-11-20）。
 *
 * 这一层只做「补空位」，和「重排」一点关系都没有：
 *   · 原榜的条目、名次、正文一个字不动；
 *   · 并列焦点拆成子问句各查一次，只把原榜没给出的条目追加在末尾一段；
 *   · 每条都标明是哪一问捞到的，读者自己判断要不要读全文；
 *   · 一条都没补到就什么都不追加（连标题都不出现）——误切的代价只是多一次本地检索。
 *
 * 纯规则、不调模型：切错也是可复现、可复算的切错。
 */
const MQ_MAX_SUBS = 3
const MQ_MAX_ROWS_PER_SUB = 2
const MQ_ROW_CHARS = 110
const MQ_MAX_CONSENSUS = 3
/** 连接词：长的在前，否则「以及」会先被「与/和」切成半截。 */
const MQ_JOINERS = ['以及', '还有', '和', '跟', '与', '、']
/** 标点/空白一律不算信息量：`A 和 B` 能不能切，取决于两侧有没有真字符，而不是汉字数。 */
const MQ_PUNCT = /[\s，,。？?！!、；;：:“”"'‘’（）()《》〈〉【】\[\]…—－-]/g
/** 子问句开头的疑问词：剥掉之后剩下的才是真正的焦点（剥完不足两个字就整段丢弃）。 */
const MQ_ASK_PREFIX = /^(?:为什么|为何|怎么|怎样|如何|什么|啥|是不是|有没有|能不能|可不可以|哪些|哪个|多少|是否|请问|我想问|那么|那|然后|所以|另外|顺便)/
/** 子问句结尾的虚词与套话：`B 有什么区别` → `B`，`A 呢` → `A`。 */
const MQ_ASK_SUFFIX = /(?:有什么区别|有区别吗|之间的区别|之间|分别是什么|是什么|分别|呢|吗|吧|啊|呀|了|的)$/

/** [macro-memory 0.4.0 P1] 开关只认 off / conservative；写别的（含大小写错的）一律 off。 */
export function multiQueryMode(config) {
  const raw = config?.multiQuery
  const text = typeof raw === 'string' ? raw.trim().toLowerCase() : ''
  return text === 'conservative' ? 'conservative' : 'off'
}

/** 信息量 = 去掉标点空白后的字符数（汉字、字母、数字都算）。 */
function infoLen(text) {
  return String(text ?? '').replace(MQ_PUNCT, '').length
}

/** 只取第一个「两侧都够长」的连接词切一刀。顿号是硬并列，单字也认（`A、B`）。 */
function cutOnce(text, joiner) {
  const min = joiner === '、' ? 1 : 2
  let at = text.indexOf(joiner)
  while (at > 0) {
    const left = text.slice(0, at).trim()
    const right = text.slice(at + joiner.length).trim()
    if (infoLen(left) >= min && infoLen(right) >= min) return [left, right]
    at = text.indexOf(joiner, at + joiner.length)
  }
  return null
}

/** 贪心多刀：每个连接词过一遍，切够段数就停（`A、B 和 C` → 三段），最后截到上限。 */
function splitByJoiners(text) {
  let parts = [text]
  for (const joiner of MQ_JOINERS) {
    const next = []
    for (const part of parts) {
      const cut = cutOnce(part, joiner)
      if (cut !== null) next.push(...cut)
      else next.push(part)
    }
    parts = next
    if (parts.length >= MQ_MAX_SUBS) break
  }
  return parts.slice(0, MQ_MAX_SUBS)
}

function cleanPiece(piece) {
  let text = String(piece ?? '')
    .replace(/^[\s，,。？?！!、；;：:“”"'（）()]+|[\s，,。？?！!、；;：:“”"'（）()]+$/g, '')
    .trim()
  text = text.replace(MQ_ASK_PREFIX, '').trim()
  text = text.replace(MQ_ASK_SUFFIX, '').trim()
  // 比较句的尾巴：`反式脂肪哪个更伤心脏` → `反式脂肪`（实体是重点，比较的是问句的壳）。
  text = text.replace(/(?:哪个|哪一个|谁)(?:更|最)[\u4e00-\u9fff]{0,6}$/, '').trim()
  return infoLen(text) >= 2 ? text : null
}

/**
 * 拆出子问句。返回 [] 表示「这句话没有并列焦点」——不猜、不硬拆。
 *
 * 两种切法，按可靠程度排：
 *   1) 多个问号：`A？B？` 天然就是两问，不需要任何句法判断；
 *   2) 连接词：`以及 / 还有 / 和 / 跟 / 与 / 、`，两侧都要有 ≥2 个真字符，
 *      最多切到 3 段（再多就是在猜句子结构了）。
 */
export function decomposeQuery(query) {
  const text = String(query ?? '').trim()
  if (infoLen(text) < 4) return []
  const byAsk = text
    .split(/[？?]+/)
    .map((one) => cleanPiece(one))
    .filter((one) => one !== null)
  if (byAsk.length >= 2 && byAsk.length <= MQ_MAX_SUBS) {
    return byAsk.filter((one) => one !== text).slice(0, MQ_MAX_SUBS)
  }
  const subs = splitByJoiners(text)
    .map((one) => cleanPiece(one))
    .filter((one) => one !== null && one !== text)
  return subs.length >= 2 ? subs.slice(0, MQ_MAX_SUBS) : []
}

/**
 * [0.6.67] 这个工作区的「最短唯一前缀」读取口。拿不到工作区/库时返回 null——
 * 调用方据此退回 8 位（老行为），绝不让回执因为这一步报错。
 * 为什么要它：0.6.64 起命中注入、邻域、项目目录都印最短唯一前缀，只有检索回执
 * （融合榜与子问句补充段）还在印 8 位/36 字全 id；真库 1,121 条里 8 位前缀撞 13 组，
 * 撞车的短 id 拿去 read / update / mute 会因歧义被拒，读起来像「那条记忆不见了」。
 */
/**
 * [0.51.4] 把星图节点对应的本地行一次读回来。
 *
 * 只读 `level + id` 对应的 `project/status/created_at`，不读正文。表名先过白名单，
 * 节点 id 只走参数绑定；任何一步失败都返回 `ok:false`，让调用方退回「不扩散」的旧行为，
 * 而不是拿一份没核对过的星图结果继续融合。
 */
function readGraphRows(nodes, exec, meowDir) {
  const list = Array.isArray(nodes) ? nodes : []
  if (list.length === 0) return { ok: true, rows: new Map() }
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return { ok: false, why: '没有工作区' }
  const dir = typeof meowDir === 'function' ? meowDir() : typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow'
  let db
  try {
    const file = Meow.memoryDbPath(workspace, dir)
    if (!fs.existsSync(file)) return { ok: false, why: '本地库还没建' }
    db = Meow.getDb(workspace, dir)
  } catch {
    return { ok: false, why: '本地库打不开' }
  }

  const byLevel = new Map()
  for (const node of list) {
    const level = String(node?.level ?? '')
    if (!GRAPH_LEVELS.includes(level)) continue
    const id = uidOf(node?.id)
    if (id === '') continue
    let ids = byLevel.get(level)
    if (ids === undefined) {
      ids = []
      byLevel.set(level, ids)
    }
    if (!ids.includes(id)) ids.push(id)
  }

  const rows = new Map()
  for (const [level, ids] of byLevel) {
    if (ids.length === 0) continue
    try {
      const marks = ids.map(() => '?').join(',')
      const got = db.p(`SELECT id, project, status, created_at FROM ${level} WHERE id IN (${marks})`).all(...ids)
      for (const row of got) rows.set(`${level}\0${uidOf(row.id)}`, row)
    } catch {
      return { ok: false, why: `读 ${level} 层失败` }
    }
  }
  return { ok: true, rows }
}

function shortenerOf(exec, meowDir) {
  try {
    const workspace = workspaceOfExec(exec)
    if (workspace === '') return null
    const dir = typeof meowDir === 'function' ? meowDir() : '.dsh-meow'
    const index = shortIdsOf(Meow.getDb(workspace, dir))
    return (id) => shortenId(index, id)
  } catch {
    return null
  }
}

function id8(id) {
  const text = String(id ?? '')
  return text.length > 8 ? text.slice(0, 8) : text
}

function clipBody(text) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim()
  return one.length > MQ_ROW_CHARS ? `${one.slice(0, MQ_ROW_CHARS)}…` : one
}

/** 补充段的正文：先说「原榜没动」，再逐条标明哪一问捞到的，最后是两问共识。 */
function supplementText(rows, subs, consensus = [], shorten = null) {
  const show = typeof shorten === 'function' ? shorten : id8
  const head =
    `— 问句拆开再查一遍（原榜一个字没动）—\n` +
    `这句话有多个焦点，拆成「${subs.join('」「')}」各查了一次（子问句放宽了档位收口，才捞得到原榜压掉的条目）；下面这些原榜没给出：`
  const lines = rows.map((one) => {
    const hit = one.hit ?? {}
    const level = hit.level ?? 'memory'
    const body = String(hit.title ?? '').trim() !== '' ? hit.title : clipBody(hit.content)
    return `- 「${one.sub}」[${level}] ${show(hit.id)} · ${clipBody(body)}`
  })
  const tail = []
  if (consensus.length > 0) {
    tail.push(`- 多个子问句都命中、原榜里也有的：${consensus.map(show).join(', ')}（上面已列，这是它们真的相关的硬证据）`)
  }
  tail.push('（只截前一句；读全文用 memory_read(id)。）')
  return [head, ...lines, ...tail].join('\n')
}

/**
 * 拿原榜没给出的条目补在末尾。失败一律当「没补」（不把异常拼进一份本来成功的回执）。
 * 返回新的 main；没补到东西时返回原 main（引用不变，调用方据此判断）。
 */
async function augmentByDecompose({ flow, exec, main, localArgs, query, flags, budget, shorten = null }) {
  const subs = decomposeQuery(query)
  if (subs.length === 0) return main
  const baseHits = Array.isArray(main.value?.hits) ? main.value.hits : []
  const order = baseHits.map((hit) => String(hit?.id ?? '')).filter((one) => one !== '')
  const seen = new Set(order)
  const consensus = new Set()
  const rows = []
  for (const sub of subs) {
    let got = null
    try {
      got = await flow.call(
        'memory_search',
        // [macro-memory 0.4.0 P1] 子问句**放宽档位收口**：原榜的 min_rel / band_keep 会把
        // 「分数低一档但其实对」的条目整段收掉，而子问句只需要「这一问里它在不在前排」。
        // 放宽的代价由下面「每问最多两行 + score>0」两道闸门兜住。
        { ...localArgs, query: sub, k: MQ_MAX_ROWS_PER_SUB + 2, content_max: MQ_ROW_CHARS, min_rel: 0, band_keep: false },
        exec,
      )
    } catch {
      continue
    }
    const hits = Array.isArray(got?.value?.hits) ? got.value.hits : []
    let added = 0
    for (const hit of hits) {
      const id = String(hit?.id ?? '')
      if (id === '') continue
      const score = Number(hit?.score)
      if (Number.isFinite(score) && score <= 0) continue
      if (seen.has(id)) {
        // 子问句命中了原榜里已有的条目：不是新东西，但这是「它真的相关」的硬证据（和融合层 fused.both 同一套道理）。
        consensus.add(id)
        continue
      }
      seen.add(id)
      rows.push({ sub, hit })
      added += 1
      if (added >= MQ_MAX_ROWS_PER_SUB) break
    }
  }
  const agree = order.filter((id) => consensus.has(id)).slice(0, MQ_MAX_CONSENSUS)
  if (rows.length === 0 && agree.length === 0) return main

  let shown = rows
  let text = supplementText(shown, subs, agree, shorten)
  if (budget.value !== null) {
    const base = estTokens(main.text)
    while (shown.length > 1 && base + estTokens(text) > budget.value) {
      shown = shown.slice(0, shown.length - 1)
      text = supplementText(shown, subs, agree, shorten)
    }
    if (base + estTokens(text) > budget.value) {
      flags.multiQuerySkipped = true
      return main
    }
  }
  flags.multiQuery = subs.join(' | ')
  flags.multiQueryRows = shown.length
  flags.multiQueryAgree = agree.length
  return {
    ...main,
    text: `${main.text}\n\n${text}`,
    value:
      main.value !== null && typeof main.value === 'object'
        ? { ...main.value, hits: [...baseHits, ...shown.map((one) => one.hit)] }
        : main.value,
  }
}

/**
 * [0.51.9] 只在「project 过滤把库筛成 0 条」时读项目索引，给最接近的真实项目名。
 *
 * 判据用引擎的 `_verdict`，不靠中文文案匹配：文案以后改一个字，提示不能跟着静默消失。
 * 索引只读、不建库；工作区为空或项目名精确存在时都不提示。
 */
function projectMissTextOf(main, args, exec, meowDir) {
  const verdict = main?.value?._verdict
  if (verdict?.kind !== 'emptyLib' || !(Number(verdict.libraryCount) > 0)) return ''
  const project = String(args.project ?? '').trim()
  if (project === '' || project === '*') return ''
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return ''
  const dir = typeof meowDir === 'function'
    ? meowDir()
    : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  const hidden = exec?.visibility?.hidden ?? null
  return projectSearchMissText(project, projectIndex({ workspace, dir, hidden }), 5, {
    anchor: projectAnchor({ workspace, dir }),
  })
}

/**
 * [0.51.10] 只在引擎判「这个词一次都没出现过」时读词表，给字面最接近的 3 个词。
 *
 * 判据仍然用 `_verdict.kind`，不认中文文案：文案以后改字，候选不能静默消失。
 * 库空（emptyLib）不读词表——那一条该教人怎么写，不是换词；有候选但没排上来
 * （notRanked）也不读——词已经在库里，该放宽门槛，不是换一个近义词。
 */
function termMissTextOf(main, args, exec, meowDir) {
  const verdict = main?.value?._verdict
  if (verdict?.kind !== 'noSuchWord') return ''
  const query = String(args.query ?? '').trim()
  if (query === '') return ''
  // 回溯查询看的是「当时」的库；词表只有今天的样子，拿它荐词会替读者编历史。
  if (typeof args.as_of === 'string' && args.as_of.trim() !== '') return ''
  const workspace = workspaceOfExec(exec)
  if (workspace === '') return ''
  const dir = typeof meowDir === 'function'
    ? meowDir()
    : (typeof meowDir === 'string' && meowDir !== '' ? meowDir : '.dsh-meow')
  const hidden = exec?.visibility?.hidden ?? null
  const levels = typeof args.level === 'string' && args.level.trim() !== ''
    ? args.level.split(',').map((one) => one.trim()).filter((one) => one !== '')
    : null
  const project = typeof args.project === 'string' ? args.project : ''
  const status = typeof args.status === 'string' && args.status.trim() !== '' ? args.status.trim() : 'active'
  return termMissText(query, vocabIndex({ workspace, dir, hidden, levels, project, status }), 3)
}

/**
 * [0.52.0 · F21] 列表分支只看当前工作区与 meow 目录；把 `meowDir` 的两种传法（函数/字符串）
 * 收在一处，免得分支里再猜一次。
 */
function meowDirOf(meowDir) {
  try {
    const value = typeof meowDir === 'function' ? meowDir() : meowDir
    const text = String(value ?? '').trim()
    return text === '' ? '.dsh-meow' : text
  } catch {
    return '.dsh-meow'
  }
}

export function createSearch({ flow, config = {}, meowDir = () => '.dsh-meow', rerankState = () => null, denseState = () => null }) {
  return {
    name: 'memory_search',
    description:
      '查宏记忆。默认本地检索（关键词×重要度×时间衰减）；默认沿星图扩散，expand:false 关；mode=graph 只在星图里按关联扩散；mode=bridge 找强相关未读邻居；mode=similar 找与某条记忆相似的条目；mode=list 按 project/level/status/days 浏览并用 sort/offset/k 分页。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        query: { type: 'string', description: '检索词；similar/docScope 可省；list 模式不能给。' },
        // [0.51.3 · 长文文档] 整篇取回：同一篇的每条记忆写入时共用 docId，这里传 docId 或标题。
        docScope: { type: 'string', description: '传 docId 或标题，整篇取回；忽略裁剪参数。' },
        mode: { type: 'string', enum: ['local', 'graph', 'bridge', 'similar', 'list'], description: '检索模式，默认 local；list 是按条件浏览。' },
        id: { type: 'string', description: 'mode=similar 时的基准记忆 id。' },
        memory_ids: { type: 'array', items: { type: 'string' }, description: '已知记忆 id（graph/bridge 用；会沿关联扩散）。' },
        expand: { type: 'boolean', description: '是否追加星图扩散；默认扩散，expand:false 关。' },
        level: { type: 'string', description: '限定层级，逗号多选：fact,lesson,topic,rules,project,soul,user（检索默认 fact,lesson,topic,rules,user；list 默认全部七层）。' },
        project: { type: 'string', description: '按项目名过滤（逗号多选）。' },
        status: { type: 'string', description: '按状态过滤：active/archived/stale/all；list 模式默认 active。' },
        days: { type: 'integer', description: '只看最近 N 天创建的条目；list 模式按 updated_at 过滤。' },
        sort: { type: 'string', enum: ['recent', 'created', 'importance'], description: 'list 模式排序：recent=最近更新（默认）/ created=创建时间 / importance=重要度。其它模式忽略。' },
        offset: { type: 'integer', description: 'list 模式分页偏移（默认 0，范围 0–100000，越界会解释）；其它模式忽略。' },
        as_of: { type: 'string', description: '回溯某一刻：只返回当时生效的版本。写 YYYY-MM-DD 或 ISO 时间；不传＝现在。回溯时默认不做星图扩散。' },
        k: { type: 'integer', description: '返回条数上限（默认 10，1–50）；list 模式默认 20、最多 50。' },
        content_max: { type: 'integer', description: '每条内容截断长度（默认 300，0=全文）。' },
        abstract: { type: 'boolean', default: true, description: '长条目给摘要（标 abstracted）；false=旧截断。' },
        // [macro-fusion 0.2.124] 命中常常只是「一句话」，答案在前一句或后一句里：给每条命中
        // 带上同层前后各 N 条（meow 0.2.123 的 adjacentWindows）。默认 0——一个字节都不多花。
        // [macro-fusion 0.2.127] 说清「什么时候值得开」：LoCoMo 1,193 题同题对照 +8.0 个百分点，
        // 开 1 时回执 1.4k→3.5k 字符。多跳/时间题不给这几行的代价，比多花 300 token 大得多。
        context: { type: 'integer', description: '相邻上下文：每条命中带同层前后各 N 条（1–3，默认 0）；问时间/顺序或要串线索时开 1–2。' },
        budget: {
          type: 'integer',
          description:
            `回执 token 预算（最少 ${BUDGET_MIN}，最多 20000）。四条路都听：本地先砍每条的字、再砍条数；星图先砍条数、再砍跳数；补邻居先砍字符预算、再砍条数；相似先砍字、再砍条数。砍了什么写进尾注；不给只报成本。`,
        },
        min_rel: { type: 'number', description: '相关度下限（0–1，默认 0.30）：只展开不低于榜首此比例的条目；传 0 看全量。' },
        dedupe: { type: 'boolean', description: '同类折叠（默认开）：逐字级重复只列一条，折几条写入尾注；false=每条都列。' },
        pack: { type: 'boolean', description: '同段对话里名次相邻的几条并一块（最多 5 条），带 ids 与连续正文。默认关。' },
        band_keep: { type: 'boolean', description: '按置信档收口（默认开）：只给与榜首同量级的命中；false=连低分候选一起展开。' },
        rrf: { type: 'boolean', description: '三段召回（默认开）：private / workspace / global 分三段各自打分再按名次融合，避免条目因段大小被绝对值压过；false=退回单池。' },
  private_boost: { type: 'number', description: 'private 段融合权重（默认 1.3，0=不偏置）：只影响同等相关度下的私事。' },
        explain: { type: 'boolean', description: '附带分项得分，排查「为什么召回它」。' },
        limit: { type: 'integer', description: 'graph/bridge 模式返回条数（默认 10 / 4）。' },
        hops: { type: 'integer', description: 'graph/bridge 扩散跳数。' },
    entity: { type: 'boolean', description: 'graph 是否按实体带邻居（默认开）。' },
    dynamic_hops: { type: 'boolean', description: 'graph 第二跳是否按词面收（默认开）。' },
        chars: { type: 'integer', description: 'bridge 模式文本预算（字符）。' },
        min_weight: { type: 'number', description: 'bridge 模式最低关联权重。' },
      },
    },
    output: TEXT_OUT,
    // [macro-fusion 0.2.58] 模式名先过白名单（不合法就一句都不查），再把「参数给错模式」的
    // 尾注统一贴在出口上——原来十个 return 各说各的，没有一个会说「你这个参数根本没用上」。
    async execute(args, exec) {
    // [0.6.67] 一次调用建一次短 id 索引：回执里所有 id 都走同一个口径。
    const shorten = shortenerOf(exec, meowDir)
      const mode = modeOf(args)
      if (mode.bad) return badModeText(mode)
      const flags = {}
      const budget = budgetOf(args.budget)
      // [0.52.0 · F21] list 是「按条件浏览」，不是一种关键词排序：它不读缓存、不跑本地检索，
      // 也不把空结果伪装成「没有记忆」。query / docScope / as_of 与列表语义冲突，直接说清。
      if (mode.name === 'list') {
        const query = typeof args.query === 'string' ? args.query.trim() : ''
        if (query !== '') {
          throw new Error('memory_search mode="list" 是按条件浏览，不跑关键词排序；要按词查请去掉 mode，用默认 local。')
        }
        if (typeof args.docScope === 'string' && args.docScope.trim() !== '') {
          throw new Error('memory_search mode="list" 只列条目，不取整篇文档；要看 docScope 请用 local。')
        }
        if (typeof args.as_of === 'string' && args.as_of.trim() !== '') {
          throw new Error('memory_search mode="list" 只读当前状态，不做历史回溯；要按 as_of 看旧版本请用 local。')
        }
        let text = runList({
          workspace: workspaceOfExec(exec),
          dir: meowDirOf(meowDir),
          level: args.level,
          project: args.project,
          status: args.status,
          days: args.days,
          sort: args.sort,
          offset: args.offset,
          k: args.k,
          limit: args.limit,
          content_max: args.content_max,
        })
        const notes = listModeNotes(args)
        if (notes !== '') text = `${text}\n\n${notes}`
        if (budget.value !== null) flags.budgetNote = 'list 按 sort / offset / k 分页，不按 budget 裁剪；budget 这次只用于成本提示。'
        return costTail(text, { budget, flags })
      }
      const pre = precomputedMode(config) === 'on' ? precomputedKey(args, workspaceOfExec(exec)) : null
      const preWatermark = pre !== null ? precomputedWatermark(exec, meowDir) : 0
      const hit = pre === null ? null : precomputedHit(pre, exec, meowDir, flags)
      if (hit !== null) return costTail(hit, { budget, flags })
      const text = await runSearch(flow, args, exec, flags, budget, config, shorten, { config, meowDir })
      const notes = modeNotes(mode.name, args, flags)
      let body = notes.length > 0 ? `${text}\n\n${notes.join('\n')}` : text
      const deg = rerankDegradeNote(rerankState, args.query)
      if (deg !== '') body = `${body}\n\n${deg}`
      const ddeg = denseDegradeNote(denseState, args.query)
      if (ddeg !== '') body = `${body}\n\n${ddeg}`
      if (pre !== null) precomputedAfterSearch(pre, exec, meowDir, body, flags, preWatermark)
      return costTail(body, { budget, flags })
    },
    presentCall(args) {
      // [macro-fusion 0.2.60] 卡片标题不贴参数键：`检索记忆：graph` 是给机器看的。
      const mode = modeOf(args)
      const name = mode.bad ? '模式名没对上' : MODE_LABELS[mode.name]
      const q = typeof args.query === 'string' ? args.query.trim() : ''
      return { card: 'generic', title: cardTitle('检索记忆', q === '' ? name : `${name} · ${q}`), kind: 'read' }
    },
  }
}
