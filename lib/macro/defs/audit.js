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
import { TEXT_OUT } from '../shared.js'
import { cardTitle, panelText } from '../panel.js'
import { workspaceOfExec } from '../dreamledger.js'
import { readPending } from '../links.js'
import {
  NEIGHBOR_SUSPECT_DECAY,
  NEIGHBOR_SUSPECT_TURNS,
  readSuspectLedger,
  readSuspectPanel,
} from '../neighbor.js'
import { listSnapshots } from '../snapshot.js'
import { injectBudgetDreamReport, INJECT_BUDGET_LIMITS } from '../injectbudget.js'
import { readRuntimeInjectBudget, resolveRuntimeInjectOpts } from '../../../vendor/meow-memory/lib/index.js'

const SCOPES = ['all', 'budget', 'links', 'graph', 'snapshot']
const DEFAULT_LIMIT = 12
const MAX_LIMIT = 50
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 }

function oneLine(text, max = 220) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim()
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`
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

function suspectPairs(workspace, limit) {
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
  return rows.slice(0, Math.max(1, Math.min(8, limit))).map((r) => [r.a, r.b])
}

function linkFindings({ workspace, limit }) {
  if (workspace === '') return []
  const out = []
  const pending = readPending()
  if (pending.length > 0) {
    out.push(
      finding({
        code: 'pending_links',
        domain: 'links',
        severity: 'medium',
        detail: `${pending.length} 条连线还在待补队列里；读记忆时会自动补，但队列本身可能有死链。`,
        evidence: pending
          .slice(0, 6)
          .map((e) => `${e.a} ↔ ${e.b}${e.reason ? `（${e.reason}）` : ''}`)
          .join('；'),
        suggestedTool: 'memory_link',
        suggestedArgs: { action: 'fixDebt' },
        requiresConfirmation: true,
        verifyBy: '执行后调 memory_audit scope="links"，确认 pending_links 消失或数量下降。',
      }),
    )
  }
  const panel = readSuspectPanel({ workspace, limit })
  if (panel.body.startsWith('现在压着 ')) {
    const pairs = suspectPairs(workspace, limit)
    out.push(
      finding({
        code: 'suspect_edges',
        domain: 'links',
        severity: 'medium',
        detail: '有些自动关联连续多轮被判「未沾词」，已经暂时不再注入；要不要断由人/模型确认。',
        evidence: panel.body,
        suggestedTool: 'memory_link',
        suggestedArgs: { action: 'mute', pairs },
        requiresConfirmation: true,
        verifyBy: '执行后调 memory_audit scope="links"，确认 suspect_edges 消失。',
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
  if (listSnapshots(workspace).length > 0) return []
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
      '只读审计：查注入预算、待补连线、错边账、星图体检与快照，输出带 suggestedTool/suggestedArgs 的 findings；不执行修正。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: SCOPES,
          description: '只查一段：all/budget/links/graph/snapshot（默认 all）。',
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
      const scope = SCOPES.includes(args.scope) ? args.scope : 'all'
      const rawLimit = Number(args.limit)
      const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(MAX_LIMIT, Math.floor(rawLimit))) : DEFAULT_LIMIT

      const findings = []
      if (scope === 'all' || scope === 'budget') findings.push(...budgetFindings({ workspace, dir, config }))
      if (scope === 'all' || scope === 'links') findings.push(...linkFindings({ workspace, limit }))
      if (scope === 'all' || scope === 'graph') findings.push(...(await graphFindings({ flow, exec, limit })))
      if (scope === 'all' || scope === 'snapshot') findings.push(...snapshotFindings({ workspace, dir }))

      // 先重后轻；同一等级按发现顺序，保证「最该先看的一眼可见」。
      findings.sort((a, b) => (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9))
      const shown = findings.slice(0, limit)
      const note =
        findings.length > shown.length
          ? `只读诊断 · 共 ${findings.length} 项，先列最重的 ${shown.length} 项；limit 可调`
          : `只读诊断 · 共 ${findings.length} 项 · 未执行任何修正`
      return panelText('审计', bodyOf(shown), note)
    },
    presentCall() {
      return { card: 'generic', title: cardTitle('审计', '只读诊断'), kind: 'read' }
    },
  }
}
