import { clipCounted } from '../clip.js'
import { hiddenHit, shapeOf, TEXT_OUT } from '../shared.js'
import { pathAnswerKind } from '../contract.js'
import { cardTitle } from '../panel.js'
import { appendNeighborLog, clearSuspectEdge, dropNeighborFix, hasSuspectEdge, readSuspectLedger, recordNeighborFix } from '../neighbor.js'
import { workspaceOfExec } from '../dreamledger.js'
import { shortenerFor } from '../supersede.js'
import {
  LINK_CALL_MS,
  PENDING_REASONS,
  belongsToWorkspace,
  describeMs,
  dropDeadPendingEx,
  dropPending,
  dropPendingEx,
  pendingQueueFailText,
  planFixDebts,
  readPending,
  retargetPendingEx,
  isLinkedText,
  isNotReady,
  isSelfPairText,
  isTimedOut,
  queuePendingEx,
  saysMissingNodes,
  withBudget,
} from '../links.js'

/**
 * [macro-fusion 0.2.59] 动作名和两端 id 都是「必填的枚举 / 必填的字段」，原来却是流水线自己往下走。
 *
 * `const action = String(args.action)` 只在**不认识**时抛错，`args.a` / `args.b` 干脆不校验：
 * `resolveIdDetail(undefined)` 回 `{ kind: 'missing', id: '' }`，而下面那句
 * `[ra === null ? args.a : null].filter(Boolean)` 会把 `undefined` 过滤掉——于是「缺参数」
 * 假装成「两端都查到了」，payload 变成 `{ a: null, b: null }`，星图回一句「连线未完成」，
 * 我们再把它读成「星图还没建到 / 暂时没落图」→ **排一条永远连不上的欠账**，还告诉用户
 * 「已排队，读记忆时自动补」。缺参数是最常见的调用错误，却拿到了最像环境问题的那句话。
 */
// [macro-memory 0.9.3 · W7 / F18] fixDebt：一次把待补队列里的死链扫完（改指 / 摘除 / 再等），
// 判据在 links.js 的 planFixDebts——那个函数是纯的，能被离线钉住；这里只管取数与落盘。
const LINK_ACTIONS = ['link', 'unlink', 'mute', 'unmute', 'path', 'fixDebt']

/**
 * [macro-fusion 0.2.60] 卡片上的中文名：动作键不是名字。
 * 0.2.25 在 memory_admin 里已经修过一次同样的毛病（`记忆运维：stats` 没人看得懂），
 * 这里漏了——`星图连线：path` 既不知道在做什么，还把只读的 path 标成了写操作。
 */
const LINK_ACTION_LABELS = {
  link: '连一条手工线',
  unlink: '断开手工线',
  mute: '屏蔽自动关联',
  unmute: '撤销屏蔽',
  path: '看证据链',
  fixDebt: '扫一遍死链',
}

// [local-patch 2026-12-14 P244] 星图还没巡到节点时，认得出失败的是哪个 action，别把所有动作都说成「静音没记下」。
const LINK_RETRY_NOTES = {
  link: '这次连线没有直接落图（稍后读记忆时会自动补）',
  unlink: '这次断开没有生效',
  mute: '这次静音没有记下',
  unmute: '这次撤销屏蔽没有记下',
  path: '这次路径还没算出来',
}

/** 动作名归一：trim + 小写，空值＝没给。不认识就一句都不动（和 0.2.58 的 mode 同一套规矩）。 */
function linkActionOf(args) {
  const raw = args.action
  // [local-patch 2026-12-14 P167] 数组 / 数字不是「没给」：这两句话之前都说成 missing，
  // 调用方会去补 action，而它明明已经写了——只是写成了别的形状。
  if (raw !== undefined && raw !== null && typeof raw !== 'string') {
    return { name: '', bad: true, missing: false, shape: true, raw }
  }
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { name: '', bad: true, missing: true, raw: raw === undefined ? '' : String(raw) }
  }
  // [local-patch 2026-12-13 P110] 表里有一项是驼峰 `fixDebt`，这里却先 toLowerCase：
  // `action:"fixDebt"` 归一成 "fixdebt"，永远不在表里 → 回执写着「只认 …/fixDebt」却把它拒了。
  // 认得大小写不敏感，就把命中的表项原样当规范名往下传（下游按驼峰比较）。
  const name = raw.trim().toLowerCase()
  const canonical = LINK_ACTIONS.find((one) => one.toLowerCase() === name)
  return { name: canonical ?? name, bad: canonical === undefined, missing: false, raw: String(raw) }
}

function badActionText(act) {
  const list = 'link / unlink / mute / unmute / path / fixDebt'
  if (act.shape) {
    return (
      `memory_link 这次一条都没动：action 要给成字符串，你给的是 ${shapeOf(act.raw)}——这跟「没给 action」不是一回事。\n` +
      `要做的动作得写明：${list}。\n` +
      '星图和记忆都没动——这不代表「连不上」，是参数形状没对上。'
    )
  }
  if (act.missing) {
    return (
      `memory_link 这次一条都没动：没给 action。\n` +
      `要做的动作得写明：${list}（连一条手工线用 link，断开用 unlink，屏蔽推断错的自动关联用 mute，撤销屏蔽用 unmute，解释证据链用 path，扫一遍死链用 fixDebt）。\n` +
      '星图和记忆都没动——这不代表「连不上」，只是这一步还没开始。'
    )
  }
  return (
    `memory_link 这次一条都没动：action 给的是「${act.raw}」，这里只认 ${list}（大小写不敏感，前后空格会去掉）。\n` +
    '这不代表「连不上」——是动作名没对上，星图和记忆都没动。\n' +
    '对应关系：连一条手工线用 link；断开手工线用 unlink；屏蔽推断错的自动关联用 mute；撤销屏蔽用 unmute；解释两条记忆之间的证据链用 path（配 maxHops）；扫一遍待补队列里的死链用 fixDebt（不需要 a / b）。'
  )
}

const LINK_END_FIELDS = [
  ['a', '起点记忆的 id'],
  ['b', '终点记忆的 id（path 的终点）'],
]

/** 缺哪端就说哪端。空串 / 纯空格也算没给——`String(undefined)` 曾经让这一支直接消失。 */
function missingEnds(args) {
  const out = []
  // [local-patch 2026-12-14 P232] mute 给 pairs:[] 时，以前掉进「缺 a / 缺 b」；同时给了 a/b 还会把空 pairs 丢一边照摘。空清单不是缺参数，也不等于「都摘掉了」。
  if (args?.action === 'mute' && Array.isArray(args?.pairs) && args.pairs.length === 0) {
    out.push({ key: 'pairs', hint: 'pairs 是空数组，里面一对都没有（就算同时给了 a/b 也没拿它们顶上）；要给一对用 a/b 并去掉 pairs，要批量给 [[a1,b1],[a2,b2]]' })
    return out
  }
  for (const [key, hint] of LINK_END_FIELDS) {
    const v = args[key]
    // [local-patch 2026-12-14 P167] 形状错单独占一格，不混进「缺 a」。
    if (v !== undefined && v !== null && typeof v !== 'string') out.push({ key, hint, shape: true, raw: v })
    else if (typeof v !== 'string' || v.trim() === '') out.push({ key, hint })
  }
  // [0.6.65] pairs 给了但不是数组：这不是「缺 a」，但也绝不能被一句「缺 a」盖过去——
  // 调用方会以为「补上 a/b 就好」，那几对其实是形状不对。所以在这里占一格，一并说清。
  if (args?.pairs !== undefined && args?.pairs !== null && !Array.isArray(args.pairs)) {
    out.push({ key: 'pairs', hint: '要给成 [[a1,b1],[a2,b2]] 这种「一对一组」的数组（这次给的不是数组），这几对没动' })
  }
  return out
}

function missingEndsText(act, ends) {
  const which = ends
    .map((e) => {
      if (e.key === 'pairs') return e.hint
      if (e.shape) return `${e.key} 要给成字符串，你给的是 ${shapeOf(e.raw)}（不是「缺 ${e.key}」）`
      return `缺 ${e.key}（${e.hint}）`
    })
    .join('；')
  return (
    `memory_link(${act.name}) 这次一条都没动：${which}。\n` +
    'id 从 memory_search / memory_read 的回执里抄，8 位短 id 也认。\n' +
    '两端 id 没齐之前不会去动星图，也不会先排一条连不上的欠账——补上再调一次就行。'
  )
}

// [local-patch 2026-12-14 P224] 回执与 payload 共用这一个判断：布尔 / 数组 / 空串都不算跳数。
// 以前 linkNotes 说「按默认 6 跳算」，payload 却仍 Number(true)=1 / Number(['3'])=3；空串还悄悄传了 0。
function pathHopsOf(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw)
    return Number.isFinite(n) ? n : null
  }
  return null
}

/** 参数给错了动作：一样要说「这次没用上」，不能当没看见（0.2.57 / 0.2.58 的同一套口径）。 */
function linkNotes(action, args) {
  const notes = []
  // [local-patch 2026-12-15 P254] fixDebt 扫整个待补队列，不看 a / b；多余参数别静默吞掉。
  if (action === 'fixDebt' && ((args.a !== undefined && args.a !== null) || (args.b !== undefined && args.b !== null))) {
    notes.push('fixDebt 不用 a / b：它扫的是整个待补队列，不是某一对；这两个参数没用上。')
  }
  // [local-patch 2026-12-15 P254] 之前把 fixDebt 排除在提醒外；fixDebt 并不读 maxHops。
  if (args.maxHops !== undefined && action !== 'path') {
    notes.push(`maxHops 只在 path 这个动作生效（这次是 ${action}），没用上。`)
  }
  // [local-patch 2026-12-14 P199] maxHops 给字符串时以前原样传给星图：要么被静默忽略，要么按默认跳数算，回执不提。
  // [local-patch 2026-12-15 P253] 对象 / 数组 / 布尔经 String() 会印成 [object Object]、「3」、true，像给了别的值。
  if (action === 'path' && args.maxHops !== undefined && args.maxHops !== null && pathHopsOf(args.maxHops) === null) {
    const shown = typeof args.maxHops === 'string'
      ? `「${args.maxHops}」`
      : typeof args.maxHops === 'number'
        ? String(args.maxHops)
        : shapeOf(args.maxHops)
    const sep = typeof args.maxHops === 'string' ? '' : ' '
    notes.push(`maxHops 给的是${sep}${shown}，不是数字——这次按默认 6 跳算，不是你给的那个值。`)
  }
  // [local-patch 2026-12-15 P254] 非字符串 note 在不消费它的动作上也要提一句，不能只有字符串才数。
  if (args.note !== undefined && args.note !== null && action !== 'link' && action !== 'mute' && !(typeof args.note === 'string' && args.note.trim() === '')) {
    notes.push(`note 只有 link / mute 会存下来（这次是 ${action}），这句理由没地方记。`)
  }
  if (args.pairs !== undefined && args.pairs !== null && action !== 'mute') {
    notes.push(`pairs 只在 mute 生效（这次是 ${action}），这几对一条都没动。`)
  }
  return notes
}

/**
 * [0.6.65] 一次摘掉一整批错边：`pairs=[[a1,b1],[a2,b2]]`。
 *
 * 起因是邻域注入的修错闭环只能一跳一跳修：注入块里标了 3 条「未沾词」，
 * 尾注只给第一跳的现成命令，剩下两跳模型得自己拼 id，实际就没人拼——
 * 错边于是留在图上，下一轮继续占上下文。批量口的目标不是「更省字的命令」，
 * 而是让「这一轮确实无关的那几条」一次修完，和「只摘真正错的」这条护栏不冲突。
 *
 * 形状不对的条目**不静默丢**：丢掉的会被读成「那把也摘了/没摘也算成功」。
 * 返回 { pairs, notes }：pairs 是能做的，notes 是要说出来的（越界、形状不对）。
 */
export const MUTE_PAIRS_MAX = 20

function mutePairsOf(action, args) {
  const none = { pairs: [], notes: [] }
  if (action !== 'mute' || args?.pairs === undefined || args?.pairs === null) return none
  // 不是数组：pairs 一条都做不了，但话要由 missingEnds 那边说（同一句话只说一次）。
  if (!Array.isArray(args.pairs)) return none
  const pairs = []
  const notes = []
  let bad = 0
  for (const one of args.pairs) {
    if (!Array.isArray(one) || one.length !== 2) {
      bad += 1
      continue
    }
    const a = typeof one[0] === 'string' ? one[0].trim() : ''
    const b = typeof one[1] === 'string' ? one[1].trim() : ''
    if (a === '' || b === '') {
      bad += 1
      continue
    }
    pairs.push([a, b])
  }
  if (bad > 0) notes.push(`有 ${bad} 对形状不对（每组要两个 id，空值也算没给），这几对没动。`)
  if (pairs.length > MUTE_PAIRS_MAX) {
    notes.push(`一次最多 ${MUTE_PAIRS_MAX} 对（给了 ${pairs.length} 对），这次只做前 ${MUTE_PAIRS_MAX} 对，剩下的再调一次。`)
    return { pairs: pairs.slice(0, MUTE_PAIRS_MAX), notes }
  }
  return { pairs, notes }
}

/** 逐对的成败判定：星图自己的话里能认出来的失败，比「回执非空就算成」可靠。 */
const MUTE_FAIL_HEADS = [
  '星图连线这次没做：',
  '这个工作区里没有这条记忆：',
  '星图这次没接上，',
  '星图还没建到这两条记忆',
  // [local-patch 2026-12-13 P114] 单对路径回的是「nebula_link 没做成：…」，原先认不出，会被当成成功。
  // [local-patch 2026-12-14 P239] 不只「找不到这两条记忆」：星图任何失败都走同一 prefix，全按失败算。
  'nebula_link 没做成：',
  '这是另一个 agent 的 private 记忆',
  '需要 a 和 b 两条记忆 id',
  'action 只能是',
]

// [local-patch 2026-12-20 P734] 星图成功与本地旁账清账是两件事，批量汇总不能替失败的一方担保。
const MUTE_CLEANUP_FAIL_NOTE = '（星图已经屏蔽成功，但这跳的错边观察账这次没销掉——旧记录仍在磁盘上，本次没有清掉。）'

function muteVerdict(text) {
  const t = String(text ?? '').trim()
  if (t === '') return { ok: false, why: '星图没回话（空回执）' }
  if (/内没回应/.test(t)) return { ok: false, why: '星图没在预算内回话（多半在建图），稍后重试' }
  if (MUTE_FAIL_HEADS.some((h) => t.startsWith(h))) return { ok: false, why: clipCounted(t.split('\n')[0], 70) }
  return { ok: true, why: '', cleanupFailed: t.includes(MUTE_CLEANUP_FAIL_NOTE) }
}

/**
 * [0.6.65] 批量主体：逐对走**同一条**单对路径（不是另写一套星图调用），
 * 这样歧义 / 没查成 / 不存在 / 超时这四种失败还是原来那几句原话——
 * 批量只是把结果收成一张清单，不新增一套「为什么没成」的说法。
 */
async function runMuteBatch(flow, pairs, args, exec) {
  const done = []
  const failed = []
  let cleanupFailed = 0
  for (const [a, b] of pairs) {
    const text = await runLink(flow, 'mute', { ...args, a, b, pairs: undefined }, exec)
    const v = muteVerdict(text)
    if (v.ok) {
      done.push(`${a} ↔ ${b}`)
      if (v.cleanupFailed) cleanupFailed += 1
    } else failed.push({ a, b, why: v.why })
  }
  const head =
    done.length === 0
      ? `这批 ${pairs.length} 跳一条都没摘掉。`
      : `摘掉 ${done.length} 跳${failed.length === 0 ? '' : `，${failed.length} 跳没成（一共给了 ${pairs.length} 对）`}：${done.slice(0, 8).join('、')}${done.length > 8 ? ` 等 ${done.length} 跳` : ''}。`
  const lines = [head]
  if (failed.length > 0) {
    lines.push('没成的这几跳（星图的原话，重试时只给它们就行）：')
    for (const f of failed.slice(0, 8)) lines.push(`- ${f.a} ↔ ${f.b}：${f.why}`)
    if (failed.length > 8) lines.push(`- …还有 ${failed.length - 8} 跳没列`)
  }
  if (done.length > 0) {
    lines.push(cleanupFailed === 0
      ? '断掉的这些不会再出现在邻域注入里，账上的观察记录也一起销了（重建也不会再连）。'
      : `断掉的这些不会再出现在邻域注入里（重建也不会再连）。其中 ${cleanupFailed} 跳的错边观察记录还在磁盘上，这次没销掉。`)
  }
  return lines.join('\n')
}

export function createLink({ flow, meowDir }) {
  // [0.6.54] 错边账要写在「邻域那一份」日志里，所以 link 也要知道 meow 目录。
  // 但 runLink 的签名是判据钉住的（verify A56：四参、薄壳一行调起）——不为自己方便改它，
  // 改成挂在 flow 上带进去：flow 本来就是这一支的注入面。
  if (meowDir !== undefined && flow && typeof flow === 'object') flow.meowDir = meowDir
  return {
    name: 'memory_link',
    description:
      '管理星图（宏记忆 · 星图）里的连线：link 固化一条手工连线、unlink 断开手工线、mute 屏蔽推断错的自动关联（重建也不会再连）、unmute 撤销屏蔽、path 解释两条记忆之间的最短证据链、fixDebt 扫一遍待补队列里的死链（改指或摘除）。a/b 支持 8 位短 id；mute 可以给 pairs 一次摘掉好几跳。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        action: { type: 'string', enum: ['link', 'unlink', 'mute', 'unmute', 'path', 'fixDebt'], description: '要做的动作。' },
        a: { type: 'string', description: '记忆 A 的 id（8 位短 id 也行）。' },
        b: { type: 'string', description: '记忆 B 的 id（path 的终点，8 位短 id 也行）。' },
        pairs: {
          type: 'array',
          description:
            'action=mute 一次摘掉好几跳：[[a1,b1],[a2,b2]]（最多 20 对，id 可以是 8 位短 id）。给了 pairs 就不用给 a/b。',
          items: { type: 'array', items: { type: 'string' } },
        },
        note: { type: 'string', description: '理由，方便以后回看为什么连/为什么屏蔽。' },
        maxHops: { type: 'integer', description: 'path 最多几跳，默认 6。' },
      },
      required: ['action'],
    },
    output: TEXT_OUT,
    async execute(args, exec) {
      const act0 = linkActionOf(args)
      // [macro-memory 0.9.3 · W7 / F18] 二次 pass 的入口：**不碰星图**，只把队列里指向
      // 不存在目标的连线改指或摘除。它不需要 a/b，所以放在缺参校验前面。
      if (act0.name === 'fixDebt') {
        // [local-patch 2026-12-15 P254] 早退以前把多余参数全吞了；fixDebt 不需要 a/b，但不等于可以不说。
        const said = await runFixDebt(flow, exec)
        const notes = linkNotes('fixDebt', args)
        return notes.length > 0 ? `${said}\n\n${notes.join('\n')}` : said
      }
      const act = linkActionOf(args)
      if (act.bad) return badActionText(act)
      const batch = mutePairsOf(act.name, args)
      const ends = batch.pairs.length > 0 ? [] : missingEnds(args)
      // [local-patch 2026-12-15 P256] pairs 有可用的对时 a / b 不参与，连坏形状都被静默吞掉。
      const unusedPairEnds = batch.pairs.length > 0
        ? ['a', 'b'].filter((key) => args[key] !== undefined && args[key] !== null)
        : []
      const unusedPairEndsNote =
        unusedPairEnds.length === 0
          ? ''
          : `pairs 已经给了（这次按 pairs 里的 ${batch.pairs.length} 对来），a / b 没用上——a / b 不会当成额外的一对，也不会顶替 pairs${unusedPairEnds
              .filter((key) => typeof args[key] !== 'string')
              .map((key) => `；${key} 给的是 ${shapeOf(args[key])}，不是字符串`)
              .join('')}。`
      // [local-patch 2026-12-13 P61] pairs 全都没形状（例如 [["only"]]）时 batch.pairs 为空，
      // 这里会走「缺 a / 缺 b」早退——batch.notes 里那句「有 N 对形状不对」就被吞了。
      // 调用方以为「补上 a/b 就行」，那几对其实没成型；该说的话必须一起带出去。
      if (ends.length > 0) {
        const head = missingEndsText(act, ends)
        return batch.notes.length > 0 ? `${head}\n\n${batch.notes.join('\n')}` : head
      }
      // [local-patch 2026-12-14 P199] note 是数字时以前被静默丢掉：连线照做、理由没存，回执照样说成功。
      if ((act.name === 'link' || act.name === 'mute') && args.note !== undefined && args.note !== null && typeof args.note !== 'string') {
        return `memory_link 这次一条都没动：note 要给成字符串（为什么连 / 为什么屏蔽），你给的是 ${shapeOf(args.note)}——这跟「没给 note」不是一回事。不想写理由就整条去掉 note。`
      }
      const text = await runLink(flow, act.name, args, exec)
      // [local-patch 2026-12-13 P114] 星图还没巡到刚写完的记忆时回「找不到这两条记忆」——读起来像 id 写错或已被删。
      // link 会把连线排队，mute 不会；至少要把「等一轮再试」说出来，别让人去改 id。
      if (/找不到这两条记忆/.test(text)) {
        const effect = LINK_RETRY_NOTES[act.name] ?? '这次没有生效'
        batch.notes.push(`这两条多半刚写进库、星图还没巡到（约 12s 一轮）：不是 id 写错，也不是被删了——${effect}，等一会儿再调一次 memory_link(action="${act.name}") 就行。`)
      }
      const notes = [...linkNotes(act.name, args), unusedPairEndsNote, ...batch.notes].filter((one) => one !== '')
      return notes.length > 0 ? `${text}\n\n${notes.join('\n')}` : text
    },
    presentCall(args) {
      // [macro-fusion 0.2.60] 卡片标题也是口径：动作键（link/path）不是名字，
      // 只读的 path 也不该被标成写操作。中文名与 kind 都从这里定，标题走 cardTitle()。
      const act = linkActionOf(args)
      if (act.bad) return { card: 'generic', title: cardTitle('星图连线', '动作名没对上'), kind: 'read' }
      const pairs = Array.isArray(args.pairs) ? args.pairs.filter((one) => Array.isArray(one) && one.length === 2) : []
      if (act.name === 'mute' && pairs.length > 0) {
        return { card: 'generic', title: cardTitle('星图连线', `一次摘 ${pairs.length} 跳`), kind: 'write' }
      }
      if (act.name === 'fixDebt') return { card: 'generic', title: cardTitle('星图连线', '扫一遍死链'), kind: 'write' }
      const ends = [args.a, args.b].filter((v) => typeof v === 'string' && v.trim() !== '').map((v) => v.trim())
      const detail = ends.length > 0 ? `${LINK_ACTION_LABELS[act.name]} ${ends.join(' ↔ ')}` : LINK_ACTION_LABELS[act.name]
      return { card: 'generic', title: cardTitle('星图连线', detail), kind: act.name === 'path' ? 'read' : 'write' }
    },
  }
}

/**
 * [0.6.54] 错边销账：mute 成功之后把这一跳从观察账里摘掉，留一行 `neighbor-fix`。
 * 单独一个函数只为一件事——runLink 的入口处必须还是那**一行** `return r2.text`（verify A34 钉着的结构），
 * 别让「顺手记一笔」把这句撑成一块。
 *
 * [0.6.66] 顺带记进「修过账」：销账之后这一跳就从观察账里消失了，不另记一份，
 * 面板就永远看不出「已经修过几跳」、也没法把「为什么摘」讲给下一个会话的人看。
 * 记的条件是 **mute 成功**（不管账里有没有到压住的门槛）：模型可能直接从尾注那条命令动手，
 * 那时账里也许才标了一轮。记不进去只影响回看，不影响断边本身。
 * unmute 反过来——那一跳又回到图里了，账上那条必须撤（留着就是在骗下一个会话）。
 */
function noteSuspectCleared(exec, action, ra, rb, meowDir, note) {
  let listed = false
  try {
    const ws = workspaceOfExec(exec)
    if (ws === '') return { failed: false }
    if (action === 'unmute') {
      dropNeighborFix(ws, ra, rb)
      return { failed: false }
    }
    listed = hasSuspectEdge(ws, ra, rb)
    const cleared = clearSuspectEdge(ws, ra, rb)
    const round = readSuspectLedger(ws).round
    const shortOf = shortenerFor(exec, meowDir)
    recordNeighborFix(ws, { a: ra, b: rb, note, round, cleared, shortOf })
    if (cleared <= 0) return { failed: listed }
    // 记在邻域那一份账里（同一个 dream-debug.log）：面板一条解析器就能把「断了几跳」算出来。
    appendNeighborLog(ws, typeof meowDir === 'function' ? meowDir() : '.dsh-meow', 'neighbor-fix', `a=${shortOf(ra)} b=${shortOf(rb)} via=mute cleared=${cleared}`)
    return { failed: false }
  } catch {
    // 销账失败不影响 mute 本身——图已经断了，这才是用户要的结果。
    return { failed: listed }
  }
}

/**
 * [macro-memory 0.9.3 · W7 / F18] 死链二次 pass 的主体。
 *
 * 数据从哪来：队列（pending-links.jsonl）给出 a→b；「b 还在不在」问 meow 自己的库
 * （`flow.resolveKnownId`，不碰星图）；「谁接手了 b」看 b 的正文里有没有
 * 「已被取代：<id8>」那一句（引擎写的那句，格式固定）。
 *
 * 为什么先问 meow 而不是问星图：星图是**可重建索引**，节点缺失有「还没建图」这层歧义
 * （MISSING_GRACE_MS 那段说过）；记忆库才是判定「这条还在不在」的那把尺子。真连不上的
 * 才摘，星图那边的问题原样留着。
 *
 * 三条不许：不许凭空建条目（D12）；不替用户猜「或许他想连的是这条」；一次只做一轮，
 * 改指后不再对改指结果递归（否则一条链能来回改指）。
 */
export async function runFixDebt(flow, exec) {
  // [local-patch 2026-12-13 P138] 队列是全局的：别人 private 的一对也会排在里面，而 `resolveKnownId`
  // 走的是**调用者视角**的记忆读取——隐藏条目会被读成「找不到」，于是别人的欠账会被这次 fixDebt
  // 当成死链摘掉（或改指）。看不见的条目一律不碰，只报数。
  // [local-patch 2026-12-16 P401] 待补队列全库共用，别的库的欠账不能拿当前库去查死链。
  const queue = readPending().filter((e) => belongsToWorkspace(e, workspaceOfExec(exec)))
  const hidden = exec?.visibility?.hidden ?? null
  const list = hidden === null ? queue : queue.filter((e) => !hiddenHit(hidden, e.a) && !hiddenHit(hidden, e.b))
  const skippedHidden = queue.length - list.length
  const hiddenTail = skippedHidden > 0 ? `\n另有 ${skippedHidden} 条不在你的可见范围（别人 private 的记忆），这次一条都没动。` : ''
  if (list.length === 0) {
    return skippedHidden > 0
      ? `待补连线：队列里有 ${queue.length} 条，但都不在你这个视角的可见范围里——一条都没动。${hiddenTail}`
      : '待补连线：0 条，没有死链要修。'
  }
  // [0.60.2 · P2] planFixDebts 是同步函数，而 linkflow 的两个查证口是 async 且必须带 exec。
  // 旧代码把 Promise 直接塞进去，supersededBy(...).filter 必抛 TypeError；同时漏传 exec
  // 还会让查询落到进程 cwd 而不是当前会话工作区。这里先逐条 await，落成同步查表。
  const knownState = new Map()
  const heirsState = new Map()
  const heirsMode = new Map()
  let canAsk = false
  try {
    // 引擎侧（可选）：给了就用，没给就整份判「查不了」，一条都不动——绝不靠猜摘队列。
    canAsk = typeof flow?.resolveKnownId === 'function' && typeof flow?.supersededBy === 'function'
  } catch {
    canAsk = false
  }
  const knownOf = async (id) => {
    if (knownState.has(id)) return
    try {
      const value = await flow.resolveKnownId(id, exec)
      knownState.set(id, value === 'yes' || value === 'no' ? value : 'unknown')
    } catch {
      knownState.set(id, 'unknown')
    }
  }
  const heirsOf = async (id) => {
    if (heirsState.has(id)) return
    try {
      let value
      if (typeof flow.supersededReport === 'function') {
        const report = await flow.supersededReport(id, exec)
        if (!report || typeof report !== 'object') throw new Error('empty inheritance report')
        heirsMode.set(id, report.mode === '继承' || report.mode === '并无若' ? report.mode : '未知')
        value = report.heirs
      } else {
        value = await flow.supersededBy(id, exec)
        if (!Array.isArray(value)) throw new Error('missing inheritance list')
        heirsMode.set(id, value.length > 0 ? '继承' : '并无若')
      }
      heirsState.set(id, Array.isArray(value) ? value.filter((x) => typeof x === 'string' && x !== '') : [])
    } catch {
      heirsState.set(id, [])
      heirsMode.set(id, '未知')
    }
  }
  if (canAsk) {
    for (const e of list) {
      if (typeof flow.supersededReport === 'function') {
        // P548：一次现查同时带回「旧条还在不在」与取代状态；active 仍只读一次。
        // stale 旧条还在库里（presence=yes），但正文里的接手句就是改指依据。
        let report = null
        try {
          report = await flow.supersededReport(e.b, exec)
        } catch {
          report = null
        }
        const presence = report?.presence === 'yes' ? 'yes' : report?.presence === 'no' ? 'no' : 'unknown'
        knownState.set(e.b, presence)
        if (presence === 'unknown' || report?.mode === '未知') {
          knownState.set(e.b, 'unknown')
          continue
        }
        const heirs = Array.isArray(report?.heirs) ? report.heirs.filter((x) => typeof x === 'string' && x !== '') : []
        heirsState.set(e.b, heirs)
        heirsMode.set(e.b, report?.mode === '继承' ? '继承' : '并无若')
        if (presence !== 'yes' || report?.mode !== '继承') continue
      } else {
        await knownOf(e.b)
        if (knownState.get(e.b) === 'unknown') continue
        await heirsOf(e.b)
        if (heirsMode.get(e.b) === '未知') {
          knownState.set(e.b, 'unknown')
          continue
        }
        if ((heirsState.get(e.b) ?? []).length === 0) continue
      }
      let uncertain = false
      let living = 0
      for (const heir of heirsState.get(e.b) ?? []) {
        // 不可见候选与不存在的候选都按查不到处理：既不全外连，也不借此泄露私有条是否存在。
        if (hiddenHit(hidden, heir)) continue
        await knownOf(heir)
        if (knownState.get(heir) === 'unknown') uncertain = true
        else if (knownState.get(heir) === 'yes') living += 1
      }
      if (uncertain) {
        knownState.set(e.b, 'unknown')
      } else if (living > 0) {
        // 至少有一个已核实的可见接手者；planFixDebts 仍坚持恰好一条才改指，多个或冲突不猜。
        knownState.set(e.b, 'no')
      }
    }
  } else {
    for (const e of list) knownState.set(e.b, 'unknown')
  }
  const exists = (id) => knownState.get(id) === 'yes'
  // 「这次没读成」与「读着了、没有」必须分开：前者摘队列就是误删。
  exists.unknown = (id) => knownState.get(id) === 'unknown'
  const verdict = planFixDebts(list, (id) => heirsState.get(id) ?? [], exists)
  // verdict.unsure 就是「这次没读成」那一堆：它不是死链，原样留在队列里，绝不摘。
  const unknown = verdict.unsure.length
  const alive = verdict.wait.length
  const shortOf = shortenerFor(exec, flow?.meowDir)
  const ret = retargetPendingEx(verdict.retarget, shortOf)
  const dr = dropDeadPendingEx(verdict.drop)
  const retargeted = ret.retargeted
  const dropped = dr.done.length
  const failedOps = ret.failed.length + dr.failed.length
  const lines = []
  if (verdict.total === 0) lines.push('待补连线：0 条，没有死链要修。')
  else {
    lines.push(`死链二次 pass：队列 ${verdict.total} 条 → 改指 ${retargeted} 条 · 摘除 ${dropped} 条 · 再等 ${alive} 条 · 没查成 ${unknown} 条`)
    for (const { from, to } of ret.done.slice(0, 8)) {
      lines.push(`- 改指 ${shortOf(from.a)} ↔ ${shortOf(from.b)} → ${shortOf(to)}（原目标已被取代）`)
    }
    if (ret.done.length > 8) lines.push(`- …还有 ${ret.done.length - 8} 条改指没列`)
    for (const e of dr.done.slice(0, 8)) lines.push(`- 摘除 ${shortOf(e.a)} ↔ ${shortOf(e.b)}（目标不存在，也没人接手）`)
    if (dr.done.length > 8) lines.push(`- …还有 ${dr.done.length - 8} 条摘除没列`)
    if (failedOps > 0) lines.push(`这次有 ${failedOps} 条改指/摘除没做成（待补队列被占用或写盘失败），旧欠账还在队列里，稍后重试。`)
  }
  if (alive > 0) lines.push(`再等的 ${alive} 条目标都在——那是星图还没建到，不是记忆的问题，队列留着。`)
  if (unknown > 0) lines.push(`另有 ${unknown} 条这次查不了（记忆库没接上），一条都没动。`)
  if (skippedHidden > 0) lines.push(hiddenTail.trim())
  return lines.join('\n')
}

/**
 * 动作名与两端 id 都已校验过。[macro-fusion 0.2.59] 主体从 execute 搬到模块级函数：
 * 对象方法里裸调模块级函数会解析到外层作用域（0.2.58 踩过），所以 flow 显式传进来。
 */
async function runLink(flow, action, args, exec) {
  const linkWorkspace = workspaceOfExec(exec)
  // [0.6.65] 批量摘边从这里分出去：一对时归一回单对路径（下游一字不改），多对时逐对收成一张清单。
  const batch = mutePairsOf(action, args)
  if (batch.pairs.length > 1) return runMuteBatch(flow, batch.pairs, args, exec)
  if (batch.pairs.length === 1) args = { ...args, a: batch.pairs[0][0], b: batch.pairs[0][1], pairs: undefined }
  // 短 id → 完整 id：meow 输出只给 8 位前缀，星图节点 id 是完整 id。
  // 0.2.54：归不出来有三种，各说各的——撞车（记忆在、前缀不够）/ 没查成（不知道有没有）/
  // 真没有。原来一律报「找不到（id 写错了，或它已经被合并/删除）」，撞车和超时都被说成「它没了」。
  const da = await flow.resolveIdDetail(args.a, exec, { fresh: true })
  const db = await flow.resolveIdDetail(args.b, exec, { fresh: true })
  const AMB = '星图连线这次没做：'
  if (da.kind === 'ambiguous' || db.kind === 'ambiguous') {
    const notes = [da, db]
      .filter((d) => d.kind === 'ambiguous')
      .map((d) => `「${d.id}」${d.note || 'id 给短了，落不到唯一一条'}`)
    return (
      `${AMB}${notes.join('；')}\n` +
      `连错一条比没连上更难发现，所以这次一条都没连：把 id 给够位数（至少 8 位，最好整条）再试一次。`
    )
  }
  if (da.kind === 'unavailable' || db.kind === 'unavailable') {
    const notes = [da, db].filter((d) => d.kind === 'unavailable').map((d) => `「${d.id}」${d.note || '没查到'}`)
    return (
      `${AMB}这次没查成：${notes.join('；')}\n` +
      `这不是「这条记忆不存在」——读记忆的工具这次没接上，等它就绪再试一次；连线一条都没动。`
    )
  }
  const ra = da.kind === 'ok' ? da.id : null
  const rb = db.kind === 'ok' ? db.id : null
  // [0.18.0 · W4-B] 归档 / 删除的记忆不参与星图：建图跳过它们，节点和边都不存在。
  // 先说清楚，别让下游把「已经不在这张图里」说成「id 写错了」或「还没建到」。
  const goneOne = [da, db].find((d) => d.kind === 'gone')
  if (goneOne) {
    const sid = shortenerFor(exec, flow.meowDir)(goneOne.id)
    const retiredRecovery =
      '它是已经退位的旧说法：保留作历史，不原地改回 active；要恢复它说的内容，' +
      '用 memory_remember 追加一条当前说法，并在 supersedes 里写上仍在用的继任者。'
    if (action === 'path') {
      return (
        `路径不存在：${sid} 这条记忆已${goneOne.status === 'deleted' ? '删除' : '归档'}，不在星图里，` +
        '所以也没有任何一条边经过它。' +
        (goneOne.retired
          ? `归档不等于删除——正文还在库里（memory_read 还能读到），不再参与星图和召回；${retiredRecovery}`
          : '归档不等于删除——正文还在库里（memory_read 还能读到），' +
            '只是不再参与星图和召回；要它回到图上，先 memory_update 把 status 改回 active。')
      )
    }
    return (
      `这条记忆已${goneOne.status === 'deleted' ? '删除' : '归档'}（${sid}），不参与星图，所以这次没动它。` +
      (goneOne.retired
        ? `归档不等于删除——正文还在库里；${retiredRecovery}`
        : '归档不等于删除——正文还在库里；确实要用它，先 memory_update 把 status 改回 active。')
    )
  }
  const missing = [ra === null ? args.a : null, rb === null ? args.b : null].filter(Boolean)
  if (missing.length > 0) {
    return `这个工作区里没有这条记忆：${missing.join('、')}——id 可能写错了一位，或者它已经被合并/删除（合并会把旧 id 指到新条目上，旧的那条就查不到了）。用 memory_search 反查一下 id 再连。`
  }
  // [local-patch 2026-12-13 P67] 两端是同一条时先拦下：星图要等节点进了图才判「自己配自己」，
  // 刚写完的记忆会被告成「找不到这两条记忆」，读起来像两条记忆都没了。
  if (action === 'link' && ra === rb) {
    return (
      `不能把一条记忆和它自己配成一对：${ra}——星图里也不会有这条边。\n` +
      '两条内容很像的记忆会被自动合并成同一条；先 memory_search 反查一下，确认要连的是另外一条。'
    )
  }
  const payload = { action, a: ra, b: rb }
  if (args.note !== undefined) payload.note = args.note
  if (args.maxHops !== undefined) {
    const hops = pathHopsOf(args.maxHops)
    if (hops !== null) payload.maxHops = hops
  }

  if (action === 'link') {
    await flow.flushLinks(exec)
    const callMs = flow.linkCallMs ?? LINK_CALL_MS
    const raw = await withBudget(flow.tryCall('nebula_link', payload, exec, '星图连线'), callMs)
    if (isTimedOut(raw)) {
      // 掐断不是失败（0.2.31）：星图多半正在建图，`addLink` 幂等，排队重试不会写脏数据。
      const queuedResult = queuePendingEx(ra, rb, typeof args.note === 'string' ? args.note : '', PENDING_REASONS.slow, linkWorkspace)
      if (queuedResult.ok) {
        return (
          `星图 ${describeMs(callMs)}内没回应（多半在建图），连线已排队，读记忆时会自动补；` +
          `也可以稍后重试 memory_link(action="link", a="${ra}", b="${rb}")。`
        )
      }
      return (
        `星图 ${describeMs(callMs)}内没回应（多半在建图），${pendingQueueFailText(queuedResult)}；` +
        `请稍后重试 memory_link(action="link", a="${ra}", b="${rb}")。`
      )
    }
    const r = raw
    // [local-patch 2026-12-13 P67] 星图的 nebula_link 把失败也当「成功」交回来：entry 有值，正文却是
    // 「nebula_link 没做成：找不到这两条记忆：…」。以前只要 entry 在就原样返回——刚写完一条记忆就去连线
    // （节点还没建进图）看到这句话，队列里也没留一条，这次连线就白丢了。现在按正文分辨成败。
    if (r.entry && isLinkedText(r.text)) {
      dropPending(ra, rb, linkWorkspace)
      return r.text
    }
    const why = String(r.text ?? '')
      .replace(/^星图连线未完成：/, '')
      .replace(/^nebula_link 没做成：/, '')
    // 自己连自己：星图明确拒绝，排队也没用，别制造一条永远连不上的欠账
    if (isSelfPairText(why)) return clipCounted(why, 200)
    // 其余都要排队（0.2.30 起含「找不到这两条记忆」）：那句话可能是「节点还没建进图」，
    // 不是「记忆不存在」——把它当永久失败，用户这次连线就白写了。
    const notBuilt = saysMissingNodes(why)
    const retry = `也可以稍后重试 memory_link(action="link", a="${ra}", b="${rb}")。`
    const queuedResult = queuePendingEx(ra, rb, typeof args.note === 'string' ? args.note : '', notBuilt ? PENDING_REASONS.notBuilt : PENDING_REASONS.failed, linkWorkspace)
    const head = isNotReady(why)
      ? '星图这次没接上'
      : notBuilt
        ? '星图还没建到这两条记忆（约 12s 一轮巡检）'
        : `连线暂时没落图（${clipCounted(why, 120)}）`
    if (!queuedResult.ok) {
      return `${head}，${pendingQueueFailText(queuedResult)}；${retry}`
    }
    // 环境问题（星图没装配/没起）不转述内部错误：成功路径上出现「这项能力还没就绪」会让模型以为工具面坏了
    if (isNotReady(why)) {
      return `星图这次没接上，连线已排队，读记忆时会自动补；${retry}`
    }
    if (notBuilt) {
      return `星图还没建到这两条记忆（约 12s 一轮巡检），连线已排队，读记忆时会自动补；${retry}`
    }
    return `连线暂时没落图（${clipCounted(why, 120)}），已排队，之后读记忆时自动补连；${retry}`
  }
  const verb = { unlink: '断开连线', mute: '屏蔽自动关联', unmute: '撤销屏蔽', path: '解释证据链' }[action] || action
  const callMs2 = flow.linkCallMs ?? LINK_CALL_MS
  const raw2 = await withBudget(
    flow.tryCall(
      action === 'path' ? 'nebula_path' : 'nebula_link',
      payload,
      exec,
      action === 'path' ? '星图路径' : '星图连线',
    ),
    callMs2,
  )
  if (isTimedOut(raw2)) {
    return (
      `星图 ${describeMs(callMs2)}内没回应（多半在建图），${verb}这次没做成——` +
      '等它建完再试一次就行，记忆本身没受影响。'
    )
  }
  const r2 = raw2
  let muteCleanupFailed = false
  if (r2.entry) {
    // path 是唯一一个「星图的原话本身就是答案」的动作，但它的四句话里有两句
    // 字面上像「没关系」、实际是「还没算」（0.2.37）。这一步只做翻译，不改星图的结论：
    // 真没关系照原样转述（那是诚实），没算出来就说清「这不是答案」。
    // [0.6.54] 错边闭环的最后一环：模型真把这一跳断掉了，错边账要当场销掉。
    // 不销的话这条边会在账里留到过期（NEIGHBOR_SUSPECT_DECAY 轮），面板也会一直报「待处理」——
    // 用户看到的就成了「AI 修了、账上没修」。
    if (action === 'mute' || action === 'unmute') {
      // [local-patch 2026-12-14 P239] 星图的失败也带 entry；只有真成功才销账 / 记修过 / 撤修过。
      // unmute 回「本来就没有被屏蔽」是空操作，不能拿它当「又回到图里了」去撤历史。
      const noSuchMute = action === 'unmute' && /^这一对本来就没有被屏蔽/.test(String(r2.text ?? '').trim())
      if (!noSuchMute && muteVerdict(r2.text).ok) {
        const cleanup = noteSuspectCleared(exec, action, ra, rb, flow.meowDir, typeof args.note === 'string' ? args.note : '')
        muteCleanupFailed = cleanup?.failed === true
      }
    }
    // [local-patch 2026-12-13 P119] link 落不了图时会排进待补队列；用户在图上断这条线时，
    // 队列里那一笔也得当场撤掉——否则读一次记忆它就自动连上了，unlink 等于没做。
    if (action === 'unlink') {
      const dropped = dropPendingEx(ra, rb, linkWorkspace)
      if (!dropped.ok) {
        return `${r2.text}\n（待补队列里那一笔这次没撤掉：${dropped.error || '队列写盘失败'}。下次读这条记忆时它可能按旧欠账把线又补回来；稍后再执行一次 unlink。）`
      }
      if (!dropped.dropped) return r2.text
      // 只在队列里、还没落图的那一笔：别先说「没有找到这条手工连线」再自相矛盾
      return /没有找到这条手工连线/.test(String(r2.text ?? ""))
        ? "这条线还没落到图上（一直在待补队列里），这一笔已经撤掉了：之后不会再自动连上。"
        : `${r2.text}\n（待补队列里那一笔也一并撤掉了：之后不会再自动连上。）`
    }
    if (action !== 'path') return muteCleanupFailed ? `${r2.text}\n${MUTE_CLEANUP_FAIL_NOTE}` : r2.text
    const kind = pathAnswerKind(r2.text)
    if (kind === 'missing') {
      return (
        '星图还没建到这两条记忆（约 12s 一轮巡检），所以现在看不出它们有没有关系——' +
        '这不是「没关系」的答案，等它建完再问一次就行；记忆本身没受影响。'
      )
    }
    if (kind === 'engineStale') {
      return '星图这次的引擎还没带上路径搜索——要等宿主重启后才有，记忆和连线都没受影响。'
    }
    if (kind === 'emptyGraph') {
      // 图还空着（0.2.45）：这句话本身就是结论——「这次没算」，不是「没关系」，
      // 星图的原文已经写清了，原样转述。
      return r2.text
    }
    return r2.text
  }
  // 这几个动作改的是星图自己，落不了盘也没法先记账；说清楚「记忆没受影响」比报内部错误有用
  return `星图这次没接上，${verb}没做成——这一步改的是星图自己，等它就绪再试一次就行，记忆本身没受影响。`
}
