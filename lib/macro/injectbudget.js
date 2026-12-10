/**
 * 注入预算的运维面（0.57.1）。
 *
 * 存储真相在 meow：`vendor/meow-memory/lib/index.js` 的
 * `readRuntimeInjectBudget` / `writeRuntimeInjectBudget` / `clearRuntimeInjectBudget`。
 * 这层只做三件事：把文件读成面板、把 `memory_admin` 的参数写成文件、把 dream 回执
 * 拼上一段水位报告。**不在这里另存一份预算**——两份数迟早会各说各的。
 *
 * 为什么预算文件按工作区放：注入本来就是按工作区注入的；同一个 DSH 里两个项目
 * 对「记忆段该占多少」的容忍度不同，一个全局数会把它们绑死。
 */
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  INJECT_BUDGET_DEFAULTS,
  INJECT_BUDGET_LIMITS,
  clearRuntimeInjectBudget,
  readRuntimeInjectBudget,
  resolveRuntimeInjectOpts,
  writeRuntimeInjectBudget,
} from '../../vendor/meow-memory/lib/index.js'

const SEGMENTS = [
  ['initial', '首轮总上限'],
  ['replay', '重放总上限'],
  ['snapshot', '重放·快照段'],
  ['project', '重放·项目段'],
  ['written', '重放·本会话写入段'],
]

function pct(part, whole) {
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return '—'
  return `${Math.round((part / whole) * 100)}%`
}

function valueOf(current, key) {
  const v = current?.[key]
  return Number.isFinite(v) ? v : null
}

function effectiveBudget({ workspace, dir, config }) {
  const base = { injectMaxChars: config?.injectMaxChars }
  const initial = resolveRuntimeInjectOpts(workspace, dir, base, 'initial')
  const replay = resolveRuntimeInjectOpts(workspace, dir, base, 'replay')
  return {
    initial: initial.injectMaxChars,
    replay: replay.injectMaxChars,
    snapshot: replay.injectSnapshotMaxChars,
    project: replay.injectProjectMaxChars,
    written: replay.injectWrittenMaxChars,
  }
}

function budgetTable(current, effective = null) {
  const present = Array.isArray(current?.present) ? current.present : []
  return SEGMENTS.map(([key, label]) => {
    const v = valueOf(current, key)
    const [min, max] = INJECT_BUDGET_LIMITS[key]
    const shown =
      v === null
        ? '未覆盖'
        : present.includes(key)
          ? `${v} 字（覆盖）`
          : effective && Number.isFinite(effective[key])
            ? `${effective[key]} 字（继承）`
            : `${v} 字（默认）`
    return `- ${label}（${key}）：${shown}（允许 ${min}–${max}）`
  }).join('\n')
}

/**
 * 读当前预算，返回可直接放进 `memory_admin` 回执的正文。
 * `config` 只用来在「没有覆盖文件」时说清配置值；不参与写。
 */
export function readInjectionBudgetPanel({ workspace, dir, config = {} }) {
  const lines = []
  const current = readRuntimeInjectBudget(workspace, dir)
  const configured = Number.isFinite(config?.injectMaxChars) && config.injectMaxChars > 0 ? config.injectMaxChars : null
  const effective = workspace ? effectiveBudget({ workspace, dir, config }) : null

  if (typeof workspace !== 'string' || workspace.length === 0) {
    return {
      body: '这次拿不到工作区，预算文件的位置说不清——注入本身还在用配置值跑，但这里没法读/写。',
      note: '没有工作区就没有工作区级覆盖；换一个有 cwd 的会话再试。',
    }
  }

  if (current === null) {
    lines.push('这个工作区还没有运行时覆盖文件，注入按配置与编译默认走：')
    lines.push(budgetTable(INJECT_BUDGET_DEFAULTS, effective))
    lines.push(
      configured === null
        ? '- 配置里的 injectMaxChars 没设，首轮/重放各用编译默认。'
        : `- 配置里的 injectMaxChars=${configured}，会先盖住首轮/重放，再和子段上限取小。`,
    )
    lines.push('要开调口：memory_admin action="inject_budget" inject={"replay":4800,"reason":"..."}。')
  } else if (current.invalid === true) {
    lines.push('运行时覆盖文件存在，但这次读不出来（注入已按配置 fail-open，不会因此消失）：')
    lines.push(`- 文件：${current.path}`)
    lines.push(`- 原因：${current.error}`)
    lines.push('修法：memory_admin action="inject_budget" inject={"reset":true} 删掉它，或直接把 JSON 改对。')
  } else {
    lines.push(`运行时覆盖生效中（${current.source || 'runtime'}${current.updatedAt ? ` · ${current.updatedAt}` : ''}）：`)
    lines.push(budgetTable(current, effective))
    lines.push(`- 文件：${current.path}`)
    if (current.reason) lines.push(`- 理由：${current.reason}`)
    if (Array.isArray(current.adjustments) && current.adjustments.length > 0) {
      lines.push(`- 读入时夹过：${current.adjustments.join('；')}`)
    }
    lines.push(`- 实际生效：首轮 ${effective.initial} 字 / 重放 ${effective.replay} 字`)
  }

  return {
    body: lines.join('\n'),
    note: current === null ? '还没有覆盖文件；这次只读，没写。' : '覆盖文件按工作区生效，下一次构建立即读取，不用重挂 meow。',
  }
}

/**
 * 写预算。`inject.reset === true` 只删覆盖文件；否则把五个段中给了的字段合并进去。
 * 返回值里带 `adjustments`：被夹到范围外的数必须当场说，不能悄悄改成另一个值。
 */
export function setInjectionBudget({ workspace, dir, inject, config = {} }) {
  if (typeof workspace !== 'string' || workspace.length === 0) {
    throw new Error('inject_budget：拿不到工作区，预算文件无处可写')
  }
  if (!inject || typeof inject !== 'object' || Array.isArray(inject)) {
    throw new Error('inject_budget：inject 需要是一个对象，例如 {"replay":4800,"reason":"..."}。')
  }
  if (inject.reset === true) {
    const had = clearRuntimeInjectBudget(workspace, dir)
    return {
      body: had
        ? '已删除这个工作区的运行时覆盖文件；从下一次构建起，注入回到配置值。库和配置都没动。'
        : '这个工作区本来就没有运行时覆盖文件，这次没有可删的；注入一直按配置值走。',
      note: 'reset 只删 inject-budget.json，不碰记忆库与 profile。',
    }
  }

  const patch = {}
  for (const [key] of SEGMENTS) {
    if (inject[key] !== undefined) patch[key] = inject[key]
  }
  if (Object.keys(patch).length === 0) {
    throw new Error(
      'inject_budget：inject 里至少要给一个段（initial / replay / snapshot / project / written），或用 {"reset":true} 删除覆盖。',
    )
  }

  const saved = writeRuntimeInjectBudget(workspace, dir, patch, {
    reason: typeof inject.reason === 'string' ? inject.reason : '',
    source: 'memory_admin',
  })
  const lines = ['运行时注入预算已写入，下一次构建立即生效（不用重启宿主）：']
  lines.push(budgetTable(saved, effectiveBudget({ workspace, dir, config })))
  lines.push(`- 文件：${saved.path}`)
  if (saved.reason) lines.push(`- 理由：${saved.reason}`)
  if (Array.isArray(saved.adjustments) && saved.adjustments.length > 0) {
    lines.push(`- 这次夹过：${saved.adjustments.join('；')}`)
  }
  lines.push('回滚：memory_admin action="inject_budget" inject={"reset":true}。')
  return {
    body: lines.join('\n'),
    note: '只写工作区覆盖文件；配置和记忆库都没改。数值是上限，不是目标值。',
  }
}

function readLogTail(file, maxLines = 120) {
  if (!existsSync(file)) return []
  try {
    const text = readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/).filter(Boolean)
    return lines.slice(-maxLines)
  } catch {
    return []
  }
}

function parseSnapshot(line) {
  const m = line.match(
    /inject-snapshot kind=(\w+) chars=(\d+) cap=(\d+) source=([^\s]+) mode=([^\s]+)(?: ids=(\d+))?/,
  )
  if (!m) return null
  return {
    kind: m[1],
    chars: Number(m[2]),
    cap: Number(m[3]),
    source: m[4],
    mode: m[5],
    ids: m[6] === undefined ? null : Number(m[6]),
    at: (line.match(/^\[([^\]]+)\]/) ?? [])[1] ?? '',
  }
}

/**
 * dream 收尾用：不自动改预算，只把「最近几次注入有多满、该往哪调」摆出来。
 * 没有覆盖文件、也没有 inject-snapshot 行时返回空串，避免旧回执突然多一段。
 */
export function injectBudgetDreamReport({ workspace, dir }) {
  if (typeof workspace !== 'string' || workspace.length === 0) return ''
  const current = readRuntimeInjectBudget(workspace, dir)
  if (current === null || current.invalid === true) return ''
  const log = join(workspace, dir || '.dsh-meow', 'dream-debug.log')
  const snaps = readLogTail(log)
    .map(parseSnapshot)
    .filter(Boolean)
  if (snaps.length === 0) {
    return `— 注入水位 —\n覆盖文件在（${current.path}），但这个工作区还没有 inject-snapshot 记录；先跑一轮注入再看。`
  }
  const recent = snaps.slice(-5)
  const fill = (s) => (s.cap > 0 ? Math.round((s.chars / s.cap) * 100) : 0)
  const rows = recent.map((s) => {
    const label = s.kind === 'initial' ? '首轮' : s.kind === 'replay' ? '重放' : s.kind
    return `${label} ${s.chars}/${s.cap} 字（${fill(s)}%）${s.source === 'runtime' ? ' · 运行时' : ''}`
  })
  const replay = recent.filter((s) => s.kind === 'replay')
  const hot = replay.length >= 2 && replay.slice(-2).every((s) => fill(s) >= 95)
  const lines = [`— 注入水位 —`, `最近 ${recent.length} 次：${rows.join('；')}`]
  if (hot) {
    lines.push('连续两次重放 ≥95%，说明重放上限已经在做「封顶函数」，不是没东西可注入。')
    lines.push(
      '可调方向：把 replay 抬 200–400 字，或先压 project 段；改法 memory_admin action="inject_budget" inject={"replay":...}。这一条只给建议，不自动改。',
    )
  } else if (replay.length > 0 && replay.every((s) => fill(s) < 80)) {
    lines.push('最近重放都不到 80%，上限还有余量；先别抬，观察几轮再说。')
  } else {
    lines.push('水位未连续贴顶；先保持现值，等下一轮梦境再比。')
  }
  return lines.join('\n')
}

export { INJECT_BUDGET_DEFAULTS, INJECT_BUDGET_LIMITS }
