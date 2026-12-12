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
import { listSnapshots, SNAPSHOT_LEVELS, withReadOnly } from '../snapshot.js'
import { scanSecrets } from '../redact.js'
import { secretKindLabel } from '../secret.js'
import { nebulaDbPath } from '../portability.js'
import { injectBudgetDreamReport, INJECT_BUDGET_LIMITS } from '../injectbudget.js'
import { projectRepairPlan } from '../project-registry.js'
import { readRuntimeInjectBudget, resolveRuntimeInjectOpts } from '../../../vendor/meow-memory/lib/index.js'

const SCOPES = ['all', 'budget', 'links', 'graph', 'snapshot', 'secret', 'project']
const DEFAULT_LIMIT = 12
const MAX_LIMIT = 50
const SEVERITY_RANK = { high: 0, medium: 1, low: 2 }
/** 每条记忆最多报几处命中：一条里塞了整页环境变量时，别把回执撑爆。 */
const SECRET_HITS_MAX = 3
/** 每层最多扫多少行：老库上万条时，审计不该变成一次全表正则。 */
const SECRET_ROWS_PER_LEVEL = 2000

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
function secretFindings({ workspace, dir, limit }) {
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
        for (const r of got) rows.push({ level, id: String(r.id ?? ''), content: r.content })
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
                    GROUP BY p ORDER BY n DESC LIMIT 3`,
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
/** 把「项目 → 没轮到的行数」收成前三个，别让证据行太长。 */
function topProjects(counter) {
  return [...counter.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, 3)
}

function secretTruncatedFinding({ unseen, where, hot = [] }) {
  const spread = hot.length > 0 ? `（${hot.map(([p, n]) => `${p} ${n}`).join('、')}）` : ''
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
                GROUP BY p ORDER BY n DESC LIMIT 3`,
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
function projectFindings({ workspace, dir, hidden, limit, requireWorkspace = false }) {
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
  const plan = projectRepairPlan({ workspace, dir, hidden })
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
  for (const one of plan.changes.slice(0, limit)) {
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
  for (const one of (Array.isArray(plan.pathNames) ? plan.pathNames : []).slice(0, limit)) {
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
  for (const one of plan.near.slice(0, limit)) {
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
      '只读审计：查注入预算、待补连线、错边账、星图体检、快照、项目名变体、已入库的密钥与蓝图草稿里的密钥，输出带 suggestedTool/suggestedArgs 的 findings；不执行修正。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        scope: {
          type: 'string',
          enum: SCOPES,
          description: '只查一段：all/budget/links/graph/snapshot/secret/project（secret 含记忆库与蓝图草稿；project 只查项目名变体；默认 all）。',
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
      if (scope === 'all' || scope === 'secret') findings.push(...secretFindings({ workspace, dir, limit }))
      if (scope === 'all' || scope === 'secret') findings.push(...draftSecretFindings({ workspace, limit }))
      if (scope === 'all' || scope === 'project') {
        findings.push(
          ...projectFindings({
            workspace,
            dir,
            hidden: exec?.visibility?.hidden ?? null,
            limit,
            requireWorkspace: scope === 'project',
          }),
        )
      }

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
