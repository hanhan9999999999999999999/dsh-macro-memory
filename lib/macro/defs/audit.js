/**
 * 第九工具：`memory_audit` —— 只读诊断器（0.57.2）。
 *
 * 为什么不是「万能修复工具」：审计和执行的风险不同。读预算、队列、错边账只碰只读文件；
 * 改预算会改下一次注入，mute 会改星图，dream 会写记忆库。把修复塞进同一个工具，模型就会
 * 在「只是想看看」时顺手改掉东西。这里只做一件事：把问题、证据、下一步该用哪个工具/参数
 * 摆出来；真正执行仍由 memory_admin / memory_link / memory_dream 负责，执行完再审计一次。
 *
 * 三条硬约束：
 *  1. **零写入**：不调用 memory_admin、memory_link、memory_dream，不调用 takeSnapshot，
 *     不碰 pending/suspect/budget 文件。所有读取都走现有的只读函数。
 *  2. **不另写一套判据**：预算水位复用 injectBudgetDreamReport 的结论，错边账复用
 *     readSuspectPanel/readSuspectLedger 的口径，待补队列复用 readPending，体检文字认
 *     provider 自己那句话；审计只做归类和给建议。
 *  3. **失败不是干净**：星图没接上、空图、体检读不出来，都要成为 finding（低等级），
 *     不许用「0 项」冒充「没问题」。
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { hiddenHit, shapeOf, TEXT_OUT } from '../shared.js'
import { cardTitle, panelText } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { belongsToWorkspace, readPending } from '../links.js'
import { MUTE_PAIRS_MAX } from './link.js'
import {
  NEIGHBOR_SUSPECT_DECAY,
  NEIGHBOR_SUSPECT_TURNS,
  readSuspectLedger,
  readSuspectPanel,
} from '../neighbor.js'
import { dataMtimeOf, listSnapshots, SNAPSHOT_LEVELS, withReadOnly } from '../snapshot.js'
import { scanSecrets } from '../redact.js'
import { secretKindLabel } from '../secret.js'
import { nebulaDbPath } from '../portability.js'
import { injectBudgetDreamReport, INJECT_BUDGET_LIMITS } from '../injectbudget.js'
import { projectRepairPlan } from '../project-registry.js'
import * as Meow from '../../../vendor/meow-memory/lib/index.js'
import { readRuntimeInjectBudget, resolveRuntimeInjectOpts } from '../../../vendor/meow-memory/lib/index.js'
import { clipText } from '../clip.js'
import { collectPatternStats, isPatternCandidate, patternKeywordOf } from '../patterns.js'

const SCOPES = ['all', 'budget', 'links', 'graph', 'snapshot', 'secret', 'project', 'patterns']

// [local-patch 2026-12-13 P129] 快照落后多久算「退回去会丢东西」：一周。比这更近的落后
// 是日常（自动快照按间隔存，库刚写过时总差一点），报出来只会让人把审计当噪音。
const SNAPSHOT_STALE_MS = 7 * 24 * 60 * 60 * 1000
function agoOf(ms) {
  const d = Math.max(0, Date.now() - Number(ms ?? 0))
  if (d < 60 * 60 * 1000) return `${Math.floor(d / 60000)} 分钟前`
  if (d < 24 * 60 * 60 * 1000) return `${Math.floor(d / 3600000)} 小时前`
  return `${Math.floor(d / 86400000)} 天前`
}
const DEFAULT_LIMIT = 12
const MAX_LIMIT = 50
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 }
/** 每条记忆最多报几处命中：一条里塞了整页环境变量时，别把回执撑爆。 */
const SECRET_HITS_MAX = 3
/** 每层最多扫多少行：老库上万条时，审计不该变成一次全表正则。 */
const SECRET_ROWS_PER_LEVEL = 2000

function oneLine(text, max = 220) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return clipText(s, max)
}

function finding({ code, domain, severity, evidence, suggestedTool, suggestedArgs, requiresConfirmation = false, verifyBy, detail }) {
  return {
    code,
    domain,
    severity,
    detail: detail ?? '',
    evidence: oneLine(evidence, 300),
    suggestedTool,
    suggestedArgs,
    requiresConfirmation,
    verifyBy,
  }
}

function workspaceOf(exec) {
  return workspaceOfExec(exec)
}

/**
 * 预算域。只有两种 finding：
 *  - 文件存在但 JSON 坏了（reset 是唯一安全的修法）；
 *  - 连续两次 replay ≥95%（injectBudgetDreamReport 已经算过，这里只把它变成可执行建议）。
 * 没有覆盖文件不是问题：默认值本来就在跑。
 */
function budgetFindings({ workspace, dir, config }) {
  if (workspace === '') {
    return [
      finding({
        code: 'workspace_unknown',
        domain: 'workspace',
        severity: 'low',
        detail: '这次没有工作区路径，预算/队列/错边账都只能跳过。',
        evidence: 'exec.agent.session.header.cwd 为空',
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'guide' },
        requiresConfirmation: false,
        verifyBy: '换一个有 cwd 的会话再调 memory_audit。',
      }),
    ]
  }
  const current = readRuntimeInjectBudget(workspace, dir)
  if (current === null) return []
  if (current.invalid === true) {
    return [
      finding({
        code: 'inject_budget_invalid',
        domain: 'budget',
        severity: 'medium',
        detail: '注入预算文件存在，但 JSON 读不出来；注入已按配置 fail-open，不会因此消失。',
        evidence: `${current.path}：${current.error}`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'inject_budget', inject: { reset: true } },
        requiresConfirmation: true,
        verifyBy: '执行后调 memory_audit scope="budget"，确认 inject_budget_invalid 消失。',
      }),
    ]
  }
  const water = injectBudgetDreamReport({ workspace, dir })
  if (!water.includes('连续两次重放 ≥95%')) return []
  const replay = resolveRuntimeInjectOpts(workspace, dir, { injectMaxChars: config?.injectMaxChars }, 'replay').injectMaxChars
  const [min, max] = INJECT_BUDGET_LIMITS.replay
  const next = Math.min(max, Math.max(min, Math.round(replay) + 300))
  return [
    finding({
      code: 'inject_budget_saturated',
      domain: 'budget',
      severity: 'medium',
      detail: '连续两次重放都贴到上限，重放段已经在做封顶函数；不是没东西可注入。',
      evidence: water,
      suggestedTool: 'memory_admin',
      suggestedArgs: {
        action: 'inject_budget',
        inject: { replay: next, reason: '审计：连续两次重放 ≥95%，抬 300 字观察一轮' },
      },
      requiresConfirmation: true,
      verifyBy: '执行后调 memory_audit scope="budget"，确认连续两次不再 ≥95%。',
    }),
  ]
}

// [local-patch 2026-12-13 P137] 错边账里的 id 是 8 位短 id，别人 private 的条目也会混进来：
// 面板原文直接印 id，等于告诉调用者「库里有这两条」。按 hidden 前缀认，过滤后还要说清少了几对。
function suspectPairs(workspace, limit, hidden = null) {
  const ledger = readSuspectLedger(workspace)
  const rows = []
  for (const [key, edge] of Object.entries(ledger.edges)) {
    const [a, b] = key.split('|')
    if (!a || !b) continue
    if (edge.n >= NEIGHBOR_SUSPECT_TURNS && ledger.round - edge.last <= NEIGHBOR_SUSPECT_DECAY) {
      rows.push({ a, b, n: edge.n, last: edge.last })
    }
  }
  rows.sort((x, y) => y.n - x.n || y.last - x.last || x.a.localeCompare(y.a))
  const kept = []
  let withheld = 0
  for (const r of rows) {
    if (hidden !== null && (hiddenHit(hidden, r.a) || hiddenHit(hidden, r.b))) {
      withheld += 1
      continue
    }
    kept.push(r)
  }
  const take = Math.max(1, Math.min(MUTE_PAIRS_MAX, limit))
  return { pairs: kept.slice(0, take).map((r) => [r.a, r.b]), withheld, total: kept.length }
}

// [local-patch 2026-12-13 P137] 待补队列在 $DSH_HOME/macro-memory/pending-links.jsonl，是**全局**的：
// 别的工作区、别的 agent 排进去的一对也会留在这儿。以前谁调 memory_audit(scope:"links")
// 都能拿到那两条 8 位 id——既漏了别人 private 的存在，也把「这个工作区补不了的欠账」算成自己的。
// 现在分三类：这个工作区看得见的（列 id）、别人 private 的（只报数）、不属于这个工作区的（只报数）。
function linkFindings({ workspace, dir, limit, hidden = null }) {
  if (workspace === '') return []
  const out = []
  const allPending = readPending()
  const pending = allPending.filter((e) => belongsToWorkspace(e, workspace))
  let known = () => true
  // [local-patch 2026-12-18 P551] 队列非空也只读现库：getDb 会建目录/库、开 WAL，还会迁移旧库。
  if (pending.length > 0) {
    const ids = [...new Set(pending.flatMap((e) => [e.a, e.b]))]
    const read = withReadOnly(join(workspace, dir || '.dsh-meow', 'memory.db'), (db) => {
      const found = new Set()
      for (const id of ids) {
        const prefix = id.length < 36
        for (const level of SNAPSHOT_LEVELS) {
          try {
            const hit = prefix
              ? db.prepare(`SELECT 1 AS hit FROM ${level} WHERE substr(id, 1, ?) = ? LIMIT 1`).get(id.length, id)
              : db.prepare(`SELECT 1 AS hit FROM ${level} WHERE id = ? LIMIT 1`).get(id)
            if (hit) { found.add(id); break }
          } catch {
            // 老库可能缺某层；继续找其余层，读不成时 found 里没有它。
          }
        }
      }
      return found
    })
    known = (id) => read.status === 'ok' && read.value.has(id)
  }
  const mine = []
  let withheldHidden = 0
  let withheldForeign = allPending.length - pending.length
  for (const e of pending) {
    if (hidden !== null && (hiddenHit(hidden, e.a) || hiddenHit(hidden, e.b))) { withheldHidden += 1; continue }
    if (!known(e.a) || !known(e.b)) { withheldForeign += 1; continue }
    mine.push(e)
  }
  const hiddenPart = withheldHidden > 0 ? `${withheldHidden} 条涉及别人的 private 记忆——不在你的可见范围，这次不列 id，也别去补它们。` : ''
  const foreignPart = withheldForeign > 0 ? `${withheldForeign} 条不属于这个工作区（别的库留下的欠账）——这里补不了，也不列 id。` : ''
  const withheldNote = (mine.length > 0
    ? [hiddenPart, foreignPart].filter((one) => one !== '').map((one) => `另有 ${one}`)
    : [hiddenPart, foreignPart].filter((one) => one !== '')
  ).join('')
  if (mine.length > 0) {
    // [local-patch 2026-12-15 P283] evidence 截断也必须说还剩几条
    const shownLinks = mine
      .slice(0, 6)
      .map((e) => `${e.a} ↔ ${e.b}${e.reason ? `（${e.reason}）` : ''}`)
      .join('；')
    const moreLinks = mine.length > 6 ? `；…还有 ${mine.length - 6} 条没列（共 ${mine.length} 条）` : ''
    out.push(
      finding({
        code: 'pending_links',
        domain: 'links',
        severity: 'medium',
        detail: `${mine.length} 条连线还在待补队列里；读记忆时会自动补，但队列本身可能有死链。${withheldNote}`,
        evidence: shownLinks + moreLinks,
        suggestedTool: 'memory_link',
        suggestedArgs: { action: 'fixDebt' },
        requiresConfirmation: true,
        verifyBy: '执行后调 memory_audit scope="links"，确认 pending_links 消失或数量下降。',
      }),
    )
  } else if (allPending.length > 0) {
    out.push(
      finding({
        code: 'pending_links_out_of_view',
        domain: 'links',
        severity: 'low',
        detail: `待补队列里还有 ${allPending.length} 条连线，这个工作区一条都补不了：${withheldNote}`,
        evidence: '（不在这个工作区可见范围内的待补连线，按可见性略去）',
        suggestedTool: 'memory_audit',
        suggestedArgs: { scope: 'links' },
        requiresConfirmation: false,
        verifyBy: '换成那条记忆的主人、或在它所属的工作区再看队列。',
      }),
    )
  }
  const panel = readSuspectPanel({ workspace, limit })
  if (panel.body.startsWith('现在压着 ')) {
    const { pairs, withheld, total } = suspectPairs(workspace, limit, hidden)
    const remain = Math.max(0, total - pairs.length)
    const hiddenNote = withheld > 0 ? `另有 ${withheld} 对涉及别人的 private 记忆，不在你的可见范围。` : ''
    const remainNote = remain > 0
      ? `这次建议只带前 ${pairs.length} 对（limit=${limit}，单次最多 ${MUTE_PAIRS_MAX} 对），还有 ${remain} 对留在账上；摘完再调 memory_audit scope="links" 接着处理。`
      : ''
    const suspectEvidence = hidden === null || withheld === 0
      ? panel.body
      : pairs.length > 0
        ? `还压着 ${total} 对可见的（这次列出前 ${pairs.length} 对）：${pairs.map(([a, b]) => `${a} ↔ ${b}`).join('；')}${remain > 0 ? `；还有 ${remain} 对没带进这条建议` : ''}（另有 ${withheld} 对涉及别人的 private 记忆，已略去）`
        : `还压着 ${withheld} 对，全部涉及别人的 private 记忆——不列 id。`
    const subject = withheld > 0 ? '确认可见的 suspect_edges ' : '确认 suspect_edges '
    const verifyParts = []
    if (pairs.length > 0 && remain > 0) verifyParts.push(`执行后调 memory_audit scope="links"，${subject}只剩 ${remain} 对（或已消失）`)
    else if (pairs.length > 0) verifyParts.push(`执行后调 memory_audit scope="links"，${subject}${withheld > 0 ? '不再列出' : '消失'}`)
    else verifyParts.push('等这些对进入你的可见范围后再调 memory_audit scope="links"')
    if (remain > 0) verifyParts.push('把 limit 调大或分几次摘完剩余对，再确认消失。')
    if (withheld > 0) verifyParts.push(`另有 ${withheld} 对涉及别人的 private 记忆，不会随这条建议消失。`)
    out.push(
      finding({
        code: 'suspect_edges',
        domain: 'links',
        severity: 'medium',
        detail: `有些自动关联连续多轮被判「未沾词」，已经暂时不再注入；要不要断由人/模型确认。${hiddenNote}${remainNote}`,
        evidence: suspectEvidence,
        suggestedTool: pairs.length > 0 ? 'memory_link' : 'memory_audit',
        suggestedArgs: pairs.length > 0 ? { action: 'mute', pairs } : { scope: 'links' },
        requiresConfirmation: pairs.length > 0,
        verifyBy: verifyParts.join(' '),
      }),
    )
  }
  return out
}

function graphFindings({ flow, exec, limit }) {
  return flow.tryCall('nebula_hygiene', { limit }, exec, '记忆体检').then((r) => {
    const text = String(r.text ?? '')
    if (!r.entry) {
      return [
        finding({
          code: 'graph_unavailable',
          domain: 'graph',
          severity: 'low',
          detail: '这次没拿到星图体检：星图没装配、被关掉，或者引擎还没起来。',
          evidence: text,
          suggestedTool: 'memory_admin',
          suggestedArgs: { action: 'hygiene' },
          requiresConfirmation: false,
          verifyBy: '等星图装配好后再调 memory_audit scope="graph"。',
        }),
      ]
    }
    if (text.includes('等于没算') || text.includes('图是空的')) {
      return [
        finding({
          code: 'graph_unavailable',
          domain: 'graph',
          severity: 'low',
          detail: '星图里还没有节点，这次体检等于没算——「0 项」不是「很干净」。',
          evidence: text,
          suggestedTool: 'memory_admin',
          suggestedArgs: { action: 'hygiene' },
          requiresConfirmation: false,
          verifyBy: '等一轮建图（约 12s）后再调 memory_audit scope="graph"。',
        }),
      ]
    }
    const total = /共\s*(\d+)\s*项/.exec(text)
    const visible = /可见\s*(\d+)\s*项/.exec(text)
    const count = Number(total?.[1] ?? visible?.[1] ?? 0)
    if (count > 0) {
      return [
        finding({
          code: 'graph_hygiene',
          domain: 'graph',
          severity: 'medium',
          detail: `星图体检报出 ${count} 项；它只诊断，不改任何记忆。`,
          evidence: text,
          suggestedTool: 'memory_admin',
          suggestedArgs: { action: 'hygiene', limit },
          requiresConfirmation: false,
          verifyBy: '按 hygiene 面板逐类处理；处理完再调 memory_audit scope="graph" 复核。',
        }),
      ]
    }
    if (/没接上|未完成|读不出来|不是「没有/.test(text)) {
      return [
        finding({
          code: 'graph_unavailable',
          domain: 'graph',
          severity: 'low',
          detail: '星图体检这次没有给出可用的计数。',
          evidence: text,
          suggestedTool: 'memory_admin',
          suggestedArgs: { action: 'hygiene' },
          requiresConfirmation: false,
          verifyBy: '重试 memory_audit scope="graph"；一直如此就查星图插件配置。',
        }),
      ]
    }
    return []
  })
}

function snapshotFindings({ workspace, dir }) {
  if (workspace === '') return []
  const db = join(workspace, dir || '.dsh-meow', 'memory.db')
  if (!existsSync(db)) return []
  const list = listSnapshots(workspace)
  if (list.length === 0) {
    return [
      finding({
        code: 'snapshot_missing',
        domain: 'snapshot',
        severity: 'low',
        detail: '库已经存在，但还没有任何快照；写坏一次就没有退回去的副本。',
        evidence: `${db} 存在，快照目录为空`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'snapshot', apply: false },
        requiresConfirmation: false,
        verifyBy: '执行 snapshot 面板确认最新一份时间；下一次审计不再报 snapshot_missing。',
      }),
    ]
  }
  // [local-patch 2026-12-13 P129] 「有一份快照」不等于「有一份能用的快照」：文件头被写坏、或只剩几百
  // 字节的残片，listSnapshots 会照列（那是证据），但这里以前只看 list.length > 0 就闭嘴——全坏时
  // 审计说没事，真出事时 restore 一份都退不动。也不看快照有多旧：库改了一个月、快照停在月初时，
  // 退回去会把这一个月的写入全带走，而面板只在 list 那行印个日期，审计一个字不说。
  const out = []
  const healthy = list.filter((item) => item.broken !== true)
  const badNewest = list[0].broken === true ? list[0] : null
  if (healthy.length === 0) {
    out.push(
      finding({
        code: 'snapshot_unreadable',
        domain: 'snapshot',
        severity: 'medium',
        detail: `有 ${list.length} 份快照，但没有一份读得动——真要退的时候一份都换不回来。`,
        evidence: `快照目录里最新的 ${list[0].name}（${list[0].bytes} B）文件头不是 SQLite；${list.length} 份全部如此`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'snapshot', apply: false },
        requiresConfirmation: false,
        verifyBy: '打一份新快照后，snapshot list 里它不带「读不出来」；下一次审计不再报 snapshot_unreadable。',
      }),
    )
  } else if (badNewest !== null) {
    out.push(
      finding({
        code: 'snapshot_newest_unreadable',
        domain: 'snapshot',
        severity: 'low',
        detail: `最新那一份快照读不出来；还能用的是 ${healthy[0].name}（${agoOf(healthy[0].at)}）。`,
        evidence: `${badNewest.name}（${badNewest.bytes} B）文件头不是 SQLite；另有 ${healthy.length} 份读得动`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'snapshot', apply: false },
        requiresConfirmation: false,
        verifyBy: '打一份新快照，让最新那份重新变成可用的；下一次审计不再报 snapshot_newest_unreadable。',
      }),
    )
  }
  let dirtyAt = 0
  try {
    dirtyAt = dataMtimeOf(db)
  } catch {
    dirtyAt = 0
  }
  if (healthy.length > 0 && dirtyAt > 0 && dirtyAt - healthy[0].at > SNAPSHOT_STALE_MS) {
    const days = Math.floor((dirtyAt - healthy[0].at) / 86400000)
    out.push(
      finding({
        code: 'snapshot_stale',
        domain: 'snapshot',
        severity: 'low',
        detail: `最新一份能用的快照比库落后 ${days} 天——现在退回去，这 ${days} 天的写入会一起没。`,
        evidence: `${healthy[0].name} 存于 ${agoOf(healthy[0].at)}；库最后一次写入是 ${agoOf(dirtyAt)}`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'snapshot', apply: false },
        requiresConfirmation: false,
        verifyBy: '打一份新快照后，最新那份的时间跟上库；下一次审计不再报 snapshot_stale。',
      }),
    )
  }
  return out
}

/**
 * 密钥域（0.59.4）：只读扫**已经写进库里的**正文。
 *
 * 为什么要有这一段：`secret.js` 只在写入那一刻提示（L0），照旧把正文原样存下来；
 * 于是「0.37 之前写进去的密钥」「从别处导进来时没提示的密钥」「蓝图发布写进去的密钥」
 * 在库里一直躺着，而没有任何一处只读面板会告诉你它们还在。
 *
 * 三条纪律（与 L0/L1 同一套）：
 *  ① **不回显原文**：`evidence` 只有 id、层级、行号与类别；命中的那一段一个字都不进回执。
 *  ② **不改**：只给 `memory_read` 让人自己看一眼，要不要打码由人决定。
 *  ③ 库在但读不出来时，要报 `secret_scan_unavailable`——「0 条」不许冒充「很干净」。
 *
 * `all` 里没有库就静默跳过：新工作区还没建库是正常状态，不是问题。
 *
 * ④（0.59.7）**上限要出声**：每层只取 `SECRET_ROWS_PER_LEVEL` 条，库更大时后面的条目没被看过。
 *   这时补一条 `secret_scan_truncated`（low），把「还有多少条没看」写进 evidence——不然
 *   「0 条」会被读成「全库干净」，和 ③ 是同一种假绿。
 */
// [local-patch 2026-12-13 P34] 审计也是「读」：别人的 private 条目不扫、不点名。
// [local-patch 2026-12-16 P389] 统一用 shared.js 的 hiddenHit：生产隐藏账是完整 id，
// 错边账是唯一短前缀，两个方向都要认，不然 private 对会从 suspect_edges 漏出去。
function secretFindings({ workspace, dir, limit, hidden = null }) {
  if (workspace === '') return []
  const file = join(workspace, dir || '.dsh-meow', 'memory.db')
  if (!existsSync(file)) return []
  const read = withReadOnly(file, (db) => {
    const rows = []
    let unseen = 0
    const hot = new Map()
    for (const level of SNAPSHOT_LEVELS) {
      try {
        const cond = `COALESCE(status, '') <> 'archived'`
        // [local-patch 2026-12-19 P617] 隐藏行不能占扫描额度，也不能进入未扫数量或项目分布。
        // 只取轻量元数据做可见性过滤，正文仅回表读取拿到额度的可见行；否则别人的 private
        // 既会让「未看」虚增，还可能把未扫热点里的私密项目名带进别人的审计回执。
        const hiddenCount = typeof hidden?.size === 'number' ? hidden.size : Array.isArray(hidden) ? hidden.length : 0
        if (hiddenCount > 0) {
          let meta = []
          let projectKnown = false
          let ordered = false
          try {
            meta = db
              .prepare(
                `SELECT id, COALESCE(updated_at, 0) AS ts, COALESCE(NULLIF(project, ''), '未归属') AS p FROM ${level}
                  WHERE ${cond} ORDER BY ts DESC, id DESC`,
              )
              .all()
            projectKnown = true
            ordered = true
          } catch {
            try {
              meta = db
                .prepare(`SELECT id, COALESCE(NULLIF(project, ''), '未归属') AS p FROM ${level} WHERE ${cond}`)
                .all()
              projectKnown = true
            } catch {
              meta = db.prepare(`SELECT id FROM ${level} WHERE ${cond}`).all()
            }
          }
          const wanted = []
          for (const m of meta) {
            if (hiddenHit(hidden, m.id)) continue
            if (wanted.length < SECRET_ROWS_PER_LEVEL) {
              wanted.push(m)
            } else {
              unseen += 1
              if (ordered && projectKnown) hot.set(String(m.p), (hot.get(String(m.p)) ?? 0) + 1)
            }
          }
          if (wanted.length > 0) {
            const bodyOf = db.prepare(`SELECT content FROM ${level} WHERE id = ?`)
            for (const m of wanted) {
              const body = bodyOf.get(m.id)
              if (body) rows.push({ level, id: String(m.id ?? ''), content: body.content })
            }
          }
          continue
        }
        const total = Number(db.prepare(`SELECT count(*) AS n FROM ${level} WHERE ${cond}`).get()?.n ?? 0)
        // 上限之内优先看「最近更新」的：同样只来得及看 2000 条，先看刚写进来的比
        // 按 rowid 随便切一段更有意义——旧条目早被后来者覆盖或已处理过。老库若连
        // updated_at 都没有，退回不排序（宁可顺序任意，也别整层不扫）。
        let got
        let ordered = false
        try {
          got = db
            .prepare(
              `SELECT id, content, COALESCE(updated_at, 0) AS ts FROM ${level} WHERE ${cond}
                ORDER BY ts DESC, id DESC LIMIT ${SECRET_ROWS_PER_LEVEL}`,
            )
            .all()
          ordered = true
        } catch {
          got = db
            .prepare(`SELECT id, content FROM ${level} WHERE ${cond} LIMIT ${SECRET_ROWS_PER_LEVEL}`)
            .all()
        }
        for (const r of got) {
          if (hiddenHit(hidden, r.id)) continue
          rows.push({ level, id: String(r.id ?? ''), content: r.content })
        }
        if (total > got.length) {
          unseen += total - got.length
          // 重灾区（尽力而为）：按刚才那条 ORDER BY 的分界，把「没轮到」的那一半按项目
          // 数一遍——只数行，不读正文。没有 project 列的更老库就跳过，分布未知不硬编。
          if (ordered && got.length > 0) {
            const edge = got[got.length - 1]
            try {
              const dist = db
                .prepare(
                  `SELECT COALESCE(NULLIF(project, ''), '未归属') AS p, count(*) AS n FROM ${level}
                    WHERE ${cond} AND (COALESCE(updated_at, 0) < ? OR (COALESCE(updated_at, 0) = ? AND id < ?))
                    GROUP BY p ORDER BY n DESC`,
                )
                .all(edge.ts, edge.ts, edge.id)
              for (const d of dist) hot.set(String(d.p), (hot.get(String(d.p)) ?? 0) + Number(d.n))
            } catch {
              // 没有 project 列（或更老的 schema）：分布未知，就不写这一句。
            }
          }
        }
      } catch {
        // 老库可能缺某张表（版本比这张表早）。缺表不是问题，跳过即可。
      }
    }
    return { rows, unseen, hot: topProjects(hot) }
  })
  if (read.status !== 'ok') {
    return [
      finding({
        code: 'secret_scan_unavailable',
        domain: 'secret',
        severity: 'low',
        detail: '库在，但这次打不开，密钥扫描等于没做——「0 条」不是「很干净」。',
        evidence: `${file}：${read.error ?? read.status}`,
        suggestedTool: 'memory_audit',
        suggestedArgs: { scope: 'snapshot' },
        requiresConfirmation: false,
        verifyBy: '先确认别的只读面板能读到这个库（需要 node:sqlite）；再调 memory_audit scope="secret"。',
      }),
    ]
  }
  const { rows, unseen, hot = [] } = read.value ?? { rows: [], unseen: 0, hot: [] }
  const out = []
  for (const row of rows) {
    if (row.id === '') continue
    const { hits, kinds } = scanSecrets(row.content, { max: SECRET_HITS_MAX })
    if (hits.length === 0) continue
    const lines = [...new Set(hits.map((h) => h.line))].join('、')
    const what = kinds.map(secretKindLabel).join(' / ')
    out.push(
      finding({
        code: 'secret_in_memory',
        domain: 'secret',
        severity: 'high',
        detail: `${row.level} 层这条正文第 ${lines} 行像 ${what}；正文按原样存着，这条记忆别直接贴进共享会话。`,
        evidence: `${row.id} · ${row.level} · 命中 ${hits.length} 处（审计不回显原文）`,
        suggestedTool: 'memory_read',
        suggestedArgs: { id: row.id, neighbors: 0 },
        requiresConfirmation: false,
        verifyBy: '读出来确认是真密钥后，用 memory_update 把那一段换成占位符；审计只提示，不动正文。',
      }),
    )
  }
  // 命中可以多到把上限占满，但「没看完」和「没列全」这两条必须留下：
  // 它们解释的正是「0 条」和「共 N 项」的边界。
  return capScopeFindings(out, { unseen, where: '记忆库每层', hot, limit })
}

/**
 * 扫描上限碰到的那一条（0.59.7）。
 *
 * `LIMIT ${SECRET_ROWS_PER_LEVEL}` 是保护，但它安静：库比上限大时，后面的条目根本没被看过，
 * 而回执只显示「命中的那几条」，看上去和「全扫干净了」一模一样——这正是
 * `secret_scan_unavailable` 要防的那种假绿。所以超限时补一条 low，把「还有多少条没看」
 * 写进 evidence，让「0 条」只代表看过的那部分。
 */
/** 把「项目 → 没轮到的行数」收成前三个，别让证据行太长；另记项目总数，截断时要说。 */
// [local-patch 2026-12-15 P287] SQL 侧不再 LIMIT 3，否则项目总数在进函数前就丢了。
function topProjects(counter) {
  const shown = [...counter.entries()]
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .slice(0, 3)
  shown.total = counter.size
  return shown
}

function secretTruncatedFinding({ unseen, where, hot = [] }) {
  const total = Number.isInteger(hot.total) ? hot.total : hot.length
  const more = total > hot.length ? `；共 ${total} 个项目，只列了前 ${hot.length} 个，另有 ${total - hot.length} 个没列` : ''
  const spread = hot.length > 0 ? `（${hot.map(([p, n]) => `${p} ${n}`).join('、')}${more}）` : ''
  return finding({
    code: 'secret_scan_truncated',
    domain: 'secret',
    severity: 'low',
    detail: `${where}按最近更新优先、最多看 ${SECRET_ROWS_PER_LEVEL} 条，这次还有 ${unseen} 条（更早的）没轮到；「0 条」只说明看过的那部分干净。`,
    evidence: `上限 ${SECRET_ROWS_PER_LEVEL}；未看 ${unseen} 条${spread}`,
    suggestedTool: 'memory_audit',
    suggestedArgs: { scope: 'secret' },
    requiresConfirmation: false,
    verifyBy: '先用 memory_search 或 memory_project 缩小到某个项目再查；或把归档条目清出去，让总数落回上限内。',
  })
}

/**
 * 把「这一段自己的条数上限」收拾干净（0.59.10）。
 *
 * 0.59.7 起，扫描上限会补一条 `secret_scan_truncated`；但命中条数本身也受 `limit` 约束，
 * 超出的那几条此前是直接 `slice` 掉的——回执写「共 N 项」，N 却不含被丢掉的命中，
 * 于是「一次只看到 11 条」读起来像「只有 11 条」。这里让每个被丢掉的命中都有账：
 * 腾一格，补一条 `secret_hits_capped`，写清「命中多少、列了多少、漏了多少」。
 */
function capScopeFindings(out, { unseen, where, hot = [], limit }) {
  const reserved = unseen > 0 ? 1 : 0
  const kept = out.slice(0, Math.max(1, limit - reserved))
  let dropped = out.length - kept.length
  // 上限被命中占满时，最后一条让位给「漏了几条」——宁可少列一条命中，也不许数字说谎。
  if (dropped > 0 && kept.length + reserved >= limit && kept.length > 0) {
    kept.pop()
    dropped = out.length - kept.length
  }
  const shown = kept.length
  // [local-patch 2026-12-15 P265] limit=1 时「截断」和「命中未列」这两条 low 汇总
  // 都会被主流程的 slice(0, 1) 留下前者、挤掉后者，high 的密钥命中反而消失；把事实
  // 并进保留的那条命中里，宁可少列一条命中，也不让最重的一条看不见、数字又丢。
  if (unseen > 0 && limit === 1) {
    if (out.length === 0) return [secretTruncatedFinding({ unseen, where, hot })]
    const first = { ...out[0] }
    const unlisted = out.length - 1
    const facts = `未扫 ${unseen} 条${unlisted > 0 ? `、未列命中 ${unlisted} 条` : ''}`
    first.detail = `${first.detail} 另外这次 limit=1：${facts}。`
    first.evidence = `${first.evidence}；${facts}`
    first.verifyBy = `${first.verifyBy} ${
      unlisted > 0 ? '这次只列了这一条命中，limit 调到 3 以上可同时看到未列统计与更多命中。' : '这次只来得及看一部分，limit 调到 2 以上可同时看到扫描上限提示。'
    }`
    return [first]
  }
  // [local-patch 2026-12-15 P266] limit=2 时，未扫留一格后只剩一条命中，再为
  // 「未列命中」让位 pop 掉，最后只剩两条 low 汇总、high 全被吞。保留第一条高等级
  // 命中，把未扫与未列命中合并到同一条 low 说明里，额度刚好两条。
  if (unseen > 0 && limit === 2 && out.length > 1) {
    const first = { ...out[0] }
    const tail = secretTruncatedFinding({ unseen, where, hot })
    const unlisted = out.length - 1
    tail.detail = `${tail.detail} 另外这次 limit=2：命中 ${out.length} 条，只列了前 1 条，另有 ${unlisted} 条命中没列。`
    tail.evidence = `${tail.evidence}；命中 ${out.length} 条；已列 1 条；未列 ${unlisted} 条`
    tail.suggestedArgs = { scope: 'secret', limit: 50 }
    tail.verifyBy = `${tail.verifyBy} 另有 ${unlisted} 条命中未列，limit 调到 50 可查看更多。`
    return [first, tail]
  }
  // [local-patch 2026-12-15 P274] 没有「未扫」占位时，limit=1 仍为「未列命中」汇总让位，
  // 把唯一那条 high 命中 pop 成「已列 0 条」；保留第一条命中，把未列数量并进同一条。
  if (unseen === 0 && limit === 1 && out.length > 1) {
    const first = { ...out[0] }
    const unlisted = out.length - 1
    first.detail = `${first.detail} 另外这次 limit=1：命中 ${out.length} 条，只列了前 1 条，另有 ${unlisted} 条命中没列。`
    first.evidence = `${first.evidence}；命中 ${out.length} 条；已列 1 条；未列 ${unlisted} 条`
    first.verifyBy = `${first.verifyBy} 另有 ${unlisted} 条命中未列，limit 调到 50 可查看更多。`
    return [first]
  }
  if (unseen > 0) kept.push(secretTruncatedFinding({ unseen, where, hot }))
  if (dropped > 0) kept.push(secretCappedFinding({ dropped, shown, total: out.length, where }))
  return kept
}

/** 「命中太多、这次没列全」那一条（0.59.10）。 */
function secretCappedFinding({ dropped, shown, total, where }) {
  return finding({
    code: 'secret_hits_capped',
    domain: 'secret',
    severity: 'low',
    detail: `${where}命中 ${total} 条，这次只列了前 ${shown} 条，另有 ${dropped} 条没列出；把 limit 调大（最多 50）再查一次。`,
    evidence: `命中 ${total} 条；已列 ${shown} 条；未列 ${dropped} 条`,
    suggestedTool: 'memory_audit',
    suggestedArgs: { scope: 'secret', limit: 50 },
    requiresConfirmation: false,
    verifyBy: '用更大的 limit 再调 memory_audit scope="secret"，确认 secret_hits_capped 消失或未列数下降。',
  })
}

/**
 * 侧车草稿里的密钥（0.59.5，round 6）。
 *
 * 为什么还要看第二个库：`secretFindings` 扫的是工作区 `memory.db`，可蓝图草稿存在
 * `$DSH_HOME/memory-nebula/nebula.db`（`nebulaDbPath()`），同样是**持久化正文**、
 * 同样是模型写进去的、同样会在发布那一刻落进记忆库——0.59.4 只盖住了前一个落点。
 *
 * 三条边界与上面一致，外加两条：
 *  ④ **只认本工作区的草稿**：`blueprints.workspace` 存的就是工作区路径，别人的草稿不归这次审计管。
 *  ⑤ **行号按「标题第 1 行 + 正文接在后面」算**：草稿没有单一正文字段，标题也可能藏密钥。
 *  已删草稿（`deleted_at <> 0`）不报——它们不会再发布。
 */
function draftSecretFindings({ workspace, limit }) {
  if (workspace === '') return []
  const file = nebulaDbPath({})
  if (!existsSync(file)) return []
  const read = withReadOnly(file, (db) => {
    try {
      const total = Number(
        db
          .prepare(
            `SELECT count(*) AS n FROM blueprint_nodes n JOIN blueprints b ON b.id = n.blueprint_id
              WHERE COALESCE(b.deleted_at, 0) = 0 AND b.workspace = ?`,
          )
          .get(workspace)?.n ?? 0,
      )
      const where = `COALESCE(b.deleted_at, 0) = 0 AND b.workspace = ?`
      let rows
      let ordered = false
      try {
        rows = db
          .prepare(
            `SELECT n.id AS node_id, n.blueprint_id AS bp_id, n.title AS title, n.content AS content,
                    n.memory_id AS memory_id, COALESCE(n.updated_at, 0) AS ts
               FROM blueprint_nodes n JOIN blueprints b ON b.id = n.blueprint_id
              WHERE ${where}
              ORDER BY ts DESC, n.id DESC
              LIMIT ${SECRET_ROWS_PER_LEVEL}`,
          )
          .all(workspace)
        ordered = true
      } catch {
        // 更老的侧车没有 updated_at：退回不排序，别让整层扫描静默消失。
        rows = db
          .prepare(
            `SELECT n.id AS node_id, n.blueprint_id AS bp_id, n.title AS title, n.content AS content,
                    n.memory_id AS memory_id
               FROM blueprint_nodes n JOIN blueprints b ON b.id = n.blueprint_id
              WHERE ${where}
              LIMIT ${SECRET_ROWS_PER_LEVEL}`,
          )
          .all(workspace)
      }
      const unseen = Math.max(0, total - rows.length)
      const hot = new Map()
      if (unseen > 0 && ordered && rows.length > 0) {
        // 与记忆库侧同一个问题：没轮到的那一半落在哪些项目上。草稿的项目名在
        // blueprints.project 上（节点自己不带），按同一条 ORDER BY 的边界取补集。
        const edge = rows[rows.length - 1]
        try {
          const dist = db
            .prepare(
              `SELECT COALESCE(NULLIF(b.project, ''), '未归属') AS p, count(*) AS n
                 FROM blueprint_nodes n JOIN blueprints b ON b.id = n.blueprint_id
                WHERE ${where} AND (COALESCE(n.updated_at, 0) < ? OR (COALESCE(n.updated_at, 0) = ? AND n.id < ?))
                GROUP BY p ORDER BY n DESC`,
            )
            .all(workspace, edge.ts, edge.ts, edge.node_id)
          for (const d of dist) hot.set(String(d.p), (hot.get(String(d.p)) ?? 0) + Number(d.n))
        } catch {
          // 没有 project 列（或更老的 schema）：分布未知，就不写这一句。
        }
      }
      return { rows, unseen, hot: topProjects(hot) }
    } catch {
      // 老侧车没有蓝图表（或 schema 更早）：跳过，不冒充「查过了」。
      return { rows: [], unseen: 0 }
    }
  })
  if (read.status !== 'ok') {
    return [
      finding({
        code: 'secret_scan_unavailable',
        domain: 'secret',
        severity: 'low',
        detail: '侧车库在，但这次打不开，蓝图草稿里的密钥等于没查——「0 条」不是「很干净」。',
        evidence: `${file}：${read.error ?? read.status}`,
        suggestedTool: 'memory_audit',
        suggestedArgs: { scope: 'secret' },
        requiresConfirmation: false,
        verifyBy: '先确认别的只读面板能读到这个库（需要 node:sqlite）；再调 memory_audit scope="secret"。',
      }),
    ]
  }
  const { rows, unseen, hot = [] } = read.value ?? { rows: [], unseen: 0, hot: [] }
  const out = []
  for (const row of rows) {
    const id = String(row.node_id ?? '')
    if (id === '') continue
    const text = `${String(row.title ?? '')}\n${String(row.content ?? '')}`
    const { hits, kinds } = scanSecrets(text, { max: SECRET_HITS_MAX })
    if (hits.length === 0) continue
    const lines = [...new Set(hits.map((h) => h.line))].join('、')
    const what = kinds.map(secretKindLabel).join(' / ')
    const memId = String(row.memory_id ?? '')
    out.push(
      finding({
        code: 'secret_in_draft',
        domain: 'secret',
        severity: 'medium',
        detail: `蓝图 ${String(row.bp_id ?? '')} 的草稿节点第 ${lines} 行像 ${what}；现在只是草稿，发布后就会写进记忆库。`,
        evidence: `${id} · draft · 命中 ${hits.length} 处（审计不回显原文）`,
        // 草稿不在记忆库里，memory_* 工具读不到它：只有已采纳（memory_id）的节点才给工具建议。
        suggestedTool: memId === '' ? '' : 'memory_read',
        suggestedArgs: memId === '' ? undefined : { id: memId, neighbors: 0 },
        requiresConfirmation: false,
        verifyBy:
          memId === ''
            ? '到星图面板的蓝图编辑页改掉那一段（草稿不在记忆库里，memory_* 工具看不到它），再发布。'
            : '读出来确认是真密钥后，先在蓝图里改掉再发布；草稿本身只能从面板编辑页改。',
      }),
    )
  }
  return capScopeFindings(out, { unseen, where: '蓝图草稿每个工作区', hot, limit })
}

/**
 * 项目名域：只给出「哪些变体可安全归并、哪些只是语义近名」。
 * 这里不写库、不建别名表；修复由 memory_admin(action="projects") 执行。
 */
function projectFindings({ workspace, dir, hidden, self = '', requireWorkspace = false }) {
  // scope=project 时没有工作区别装成「0 项」：那是没查成，不是干净。scope=all
  // 已经由 budgetFindings 报过 workspace_unknown，这里不重复第二条。
  if (workspace === '') {
    if (!requireWorkspace) return []
    return [
      finding({
        code: 'workspace_unknown',
        domain: 'project',
        severity: 'low',
        detail: '这次没有工作区路径，项目名变体读不了；这不等于没有重名。',
        evidence: 'exec.agent.session.header.cwd 为空',
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'guide' },
        requiresConfirmation: false,
        verifyBy: '换一个有 cwd 的会话再调 memory_audit({scope:"project"})。',
      }),
    ]
  }
  const plan = projectRepairPlan({ workspace, dir, hidden, self })
  const out = []
  if (plan.dbError) {
    out.push(
      finding({
        code: 'project_scan_failed',
        domain: 'project',
        severity: 'low',
        detail: `记忆库读不了，项目名变体这次没扫成：${plan.dbError}；这不等于没有重名。`,
        evidence: plan.dbPath || workspace,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'guide' },
        verifyBy: '修好库路径/权限后重跑 memory_audit({scope:"project"})。',
      }),
    )
    if (!plan.invalid) return out
  }
  if (plan.invalid) {
    out.push(
      finding({
        code: 'project_registry_invalid',
        domain: 'project',
        severity: 'low',
        detail: `项目别名表读不出来：${plan.registryError}；修好前 apply 会拒绝写库`,
        evidence: plan.registryPath,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'projects' },
        verifyBy: 'memory_audit({scope:"project"})',
      }),
    )
    // 坏表时的 canonical 只是「没有别名」的猜测，不把它包装成可执行修复。
    return out
  }
  // [local-patch 2026-12-15 P267] 汇总前先截断会把抬头总数报小，留给外面统一截。
  for (const one of plan.changes) {
    out.push(
      finding({
        code: 'project_variant_duplicates',
        domain: 'project',
        severity: 'medium',
        detail: `${one.from.map((name) => `「${name}」`).join('、')} 可归到「${one.to}」，${one.rows} 条`,
        evidence: `键 ${one.key}；只改 project，不改正文与 updated_at`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'projects', apply: true },
        requiresConfirmation: true,
        verifyBy: 'memory_audit({scope:"project"})',
      }),
    )
  }
  for (const one of (Array.isArray(plan.pathNames) ? plan.pathNames : [])) {
    out.push(
      finding({
        code: 'project_path_like_name',
        domain: 'project',
        severity: 'medium',
        detail: `「${one.from}」像路径，不是项目名；可归到「${one.to}」，${one.count} 条`,
        evidence: '路径形项目名；只改 project，不改正文与 updated_at',
        suggestedTool: 'memory_admin',
        suggestedArgs: {
          action: 'projects',
          aliases: [{ from: one.from, to: one.to }],
          apply: false,
        },
        requiresConfirmation: true,
        verifyBy: '确认后把同一别名带上 apply:true 重跑；或先看 memory_admin({action:"projects"}) 的干跑。',
      }),
    )
  }
  for (const one of plan.near) {
    out.push(
      finding({
        code: 'project_near_duplicates',
        domain: 'project',
        severity: 'low',
        detail: `「${one.from}」（${one.aCount} 条）和「${one.to}」（${one.bCount} 条）像同一个项目，但不敢自动并`,
        evidence: `语义近名候选，score=${one.score}；确认后用 aliases 落别名`,
        suggestedTool: 'memory_admin',
        suggestedArgs: { action: 'projects', aliases: [{ from: one.from, to: one.to }], apply: false },
        verifyBy: 'memory_audit({scope:"project"})',
      }),
    )
  }
  return out
}

/**
 * 模式域（P431）：列出带 pattern:key 标签、条数与会话数已够晋升候选的 lesson。
 * 只读 lesson 的 keywords/source_session，不数隐藏行，不改层级；晋升由人决定。
 */
function patternFindings({ workspace, dir, hidden = null }) {
  if (workspace === '') return []
  const stats = collectPatternStats({ workspace, dir, hidden })
  if (stats.status === 'no-db' || stats.status === 'no-table' || stats.status === 'no-workspace') return []
  if (stats.status !== 'ok') {
    return [
      finding({
        code: 'pattern_scan_unavailable',
        domain: 'patterns',
        severity: 'low',
        detail: '记忆库在，但这次读不了 lesson 的 pattern 标签，模式候选等于没查——「0 项」不是「没有候选」。',
        evidence: `${join(workspace, dir || '.dsh-meow', 'memory.db')}：${stats.error || stats.status}`,
        suggestedTool: 'memory_audit',
        suggestedArgs: { scope: 'patterns' },
        requiresConfirmation: false,
        verifyBy: '先确认库路径/权限正常，再调 memory_audit({scope:"patterns"})。',
      }),
    ]
  }
  const out = []
  for (const one of stats.patterns.filter(isPatternCandidate)) {
    const shown = one.ids.slice(0, 5).join('、')
    const more = one.ids.length > 5 ? ` 等 ${one.ids.length} 条` : ''
    out.push(
      finding({
        code: 'lesson_pattern_candidate',
        domain: 'patterns',
        severity: 'low',
        detail: `模式 ${patternKeywordOf(one.key)} 已在 ${one.total} 条 lesson 中出现（跨 ${one.tasks} 个会话），够晋升 rules 候选（≥3 条且跨 ≥2 个会话）；只提名，没改层级。`,
        evidence: `${one.ids.slice(0, 5).join(',')}${more} · pattern ${one.key}`.slice(0, 300),
        suggestedTool: 'memory_read',
        suggestedArgs: { id: one.ids[0], neighbors: 2 },
        requiresConfirmation: false,
        verifyBy: `先 memory_read 读 ${shown}${more} 核对是不是同一模式，再决定是否另写一条 rules；本审计不会自动消项（除非 lesson 被归档或去掉 pattern 标签）。`,
      }),
    )
  }
  return out
}

function bodyOf(findings) {
  const lines = []
  if (findings.length === 0) {
    lines.push('这次没发现需要处理的问题。')
  } else {
    lines.push(`发现 ${findings.length} 项（只读诊断，未执行任何修正）：`)
    for (const f of findings) {
      lines.push(`- [${f.severity}] ${f.code} · ${f.detail}`)
      if (f.suggestedTool) {
        const args = f.suggestedArgs === undefined ? '' : ` ${JSON.stringify(f.suggestedArgs)}`
        lines.push(`  → ${f.suggestedTool}${args}${f.requiresConfirmation ? '（需确认）' : ''}`)
      }
    }
  }
  const payload = {
    readonly: true,
    findings,
  }
  lines.push('')
  lines.push('```json')
  lines.push(JSON.stringify(payload, null, 2))
  lines.push('```')
  return lines.join('\n')
}

export function createAudit({ flow, config, meowDir = () => '.dsh-meow' }) {
  return {
    name: 'memory_audit',
    description:
      '只读审计：查注入预算、待补连线、错边账、星图体检、快照、项目名与密钥、lesson 模式候选，输出 suggestedTool/suggestedArgs findings；不执行修正。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: SCOPES,
          description: '只查：all/budget/links/graph/snapshot/secret/project/patterns（secret 含库与草稿；project 查项目名；patterns 查模式；默认 all）。',
        },
        limit: {
          type: 'integer',
          description: '最多报几条（默认 12，范围 1–50）；同时也是体检/列表的条数。',
        },
      },
    },
    output: TEXT_OUT,
    async execute(args = {}, exec) {
      const rawDir = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof rawDir === 'string' && rawDir.length > 0 ? rawDir : '.dsh-meow'
      const workspace = workspaceOf(exec)
      // [local-patch 2026-12-13 P58] scope 给错名字时以前静默按 all 跑：用户写「secrets」以为只扫密钥，
      // 实际把 budget / links / graph / snapshot / project 全过了一遍，回执也不说范围没对上。
      // [local-patch 2026-12-14 P167] 形状不对时不能按「没给」跑 all：用户给数组本意多半是
      // 「只查这几段」，静默全量扫一遍，回执里还全是别的域的结论。
      if (args.scope !== undefined && args.scope !== null && typeof args.scope !== 'string') {
        return (
          `memory_audit：scope 要给成字符串，你给的是 ${shapeOf(args.scope)}——这跟「没给 scope」不是一回事（不给才是 all）。\n` +
          '这次一条都没查——别把「没查」读成「查过没发现问题」。'
        )
      }
      const askedScope = typeof args.scope === 'string' ? args.scope.trim() : ''
      if (askedScope !== '' && !SCOPES.includes(askedScope)) {
        return (
          `memory_audit：scope 给的是「${askedScope}」，这里只认 ${SCOPES.join(' / ')}（大小写敏感，前后空格会去掉）。\n` +
          '这次一条都没查——别把「没查」读成「查过没发现问题」。不传 scope 就是 all。'
        )
      }
      const scope = askedScope === '' ? 'all' : askedScope
      // [local-patch 2026-12-14 P215] Number(true)=1、Number(['5'])=5 都会真生效，limitNote 却按
      // 「不是数字 → 默认 12 项」写，回执与实际条数互相矛盾；现在只认数字与非空数字字符串，其余退回默认并说形状。
      const rawLimit = (() => {
        const given = args.limit
        if (typeof given === 'number') return given
        if (typeof given === 'string' && given.trim() !== '') return Number(given)
        return NaN
      })()
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit))) : DEFAULT_LIMIT
      // [local-patch 2026-12-13 P87] limit 夹值原先一声不吭：'abc' 落回默认、-5 变 1、999 变 50，
      // 回执照旧只说「共 N 项」，读的人没法分辨「就这么多」和「被夹了」。
      const limitNote = (() => {
        const given = args.limit
        if (given === void 0 || given === null) return ''
        if (!Number.isFinite(rawLimit)) {
          if (typeof given === 'number' || typeof given === 'string') {
            return `（limit 给的是「${String(given)}」，不是数字，这次按默认 ${DEFAULT_LIMIT} 项）`
          }
          return `（limit 要给成数字（整数），你给的是 ${shapeOf(given)}——这次按默认 ${DEFAULT_LIMIT} 项，不是你给的那个值）`
        }
        if (rawLimit < 1) return `（limit 至少 1 项，按 1 项算）`
        if (rawLimit > MAX_LIMIT) return `（limit 最多 ${MAX_LIMIT} 项，按 ${MAX_LIMIT} 项算）`
        if (!Number.isInteger(rawLimit)) return `（limit 带小数，按 ${Math.floor(rawLimit)} 项算）`
        return ''
      })()

      const findings = []
      if (scope === 'all' || scope === 'budget') findings.push(...budgetFindings({ workspace, dir, config }))
      if (scope === 'all' || scope === 'links') findings.push(...linkFindings({ workspace, limit, hidden: exec?.visibility?.hidden ?? null }))
      if (scope === 'all' || scope === 'graph') findings.push(...(await graphFindings({ flow, exec, limit })))
      if (scope === 'all' || scope === 'snapshot') findings.push(...snapshotFindings({ workspace, dir }))
      if (scope === 'all' || scope === 'secret') findings.push(...secretFindings({ workspace, dir, limit, hidden: exec?.visibility?.hidden ?? null }))
      if (scope === 'all' || scope === 'secret') findings.push(...draftSecretFindings({ workspace, limit }))
      if (scope === 'all' || scope === 'project') {
        findings.push(
          ...projectFindings({
            workspace,
            dir,
            hidden: exec?.visibility?.hidden ?? null,
            self: exec?.visibility?.self ?? '',
            requireWorkspace: scope === 'project',
          }),
        )
      }
      if (scope === 'all' || scope === 'patterns') {
        findings.push(...patternFindings({ workspace, dir, hidden: exec?.visibility?.hidden ?? null }))
      }

      // 先重后轻；同一等级按发现顺序，保证「最该先看的一眼可见」。
      findings.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
      const shown = findings.slice(0, limit)
      const note =
        findings.length > shown.length
          ? `只读诊断 · 共 ${findings.length} 项，先列最重的 ${shown.length} 项；limit 可调`
          : `只读诊断 · 共 ${findings.length} 项 · 未执行任何修正`
      return panelText('审计', bodyOf(shown), note + limitNote)
    },
    presentCall() {
      return { card: 'generic', title: cardTitle('审计', '只读诊断'), kind: 'read' }
    },
  }
}
