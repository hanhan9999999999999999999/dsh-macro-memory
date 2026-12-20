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
import { assertDirectoryChain } from './reclaim.js'
import { boolArg, shapeOf } from './shared.js'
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

function budgetTable(current, effective = null, hasFile = true) {
  const present = Array.isArray(current?.present) ? current.present : []
  return SEGMENTS.map(([key, label]) => {
    const v = valueOf(current, key)
    const [min, max] = INJECT_BUDGET_LIMITS[key]
    const shown =
      v === null
        ? '未覆盖'
        : present.includes(key)
          ? `${v} 字（覆盖${effective && Number.isFinite(effective[key]) && effective[key] < v ? `；实际生效 ${effective[key]} 字` : ''}）`
          : effective && Number.isFinite(effective[key])
            ? // [local-patch 2026-12-13 P17] 没有覆盖文件时没有可继承的东西，这时写成「继承」是在编层级；
              // 数字来自配置或编译默认，标「生效」才对得上上一行的说明。
              `${effective[key]} 字（${hasFile ? '继承' : '生效'}）`
            : `${v} 字（默认）`
    return `- ${label}（${key}）：${shown}（允许 ${min}–${max}）`
  }).join('\n')
}

export function runtimeInjectBudgetLinkError(workspace, dir) {
  if (typeof workspace !== 'string' || workspace.trim() === '') return ''
  const file = join(workspace, typeof dir === 'string' && dir.trim() !== '' ? dir : '.dsh-meow', 'inject-budget.json')
  try {
    assertDirectoryChain(file, { workspace, label: '注入预算文件', code: 'MACRO_INJECT_BUDGET_LINKED' })
    return ''
  } catch (err) {
    return String(err?.message ?? err)
  }
}

/**
 * 读当前预算，返回可直接放进 `memory_admin` 回执的正文。
 * `config` 只用来在「没有覆盖文件」时说清配置值；不参与写。
 */
export function readInjectionBudgetPanel({ workspace, dir, config = {} }) {
  const lines = []
  if (typeof workspace !== 'string' || workspace.length === 0) {
    return {
      body: '这次拿不到工作区，预算文件的位置说不清——注入本身还在用配置值跑，但这里没法读/写。',
      note: '没有工作区就没有工作区级覆盖；换一个有 cwd 的会话再试。',
    }
  }
  const linkedError = runtimeInjectBudgetLinkError(workspace, dir)
  if (linkedError !== '') {
    return { body: `注入预算这次没读：${linkedError}。没有打开预算文件，也没有改预算。`, note: '路径未过链接检查；预算文件保持原样。' }
  }
  const current = readRuntimeInjectBudget(workspace, dir)
  const rawCap = config?.injectMaxChars
  const configured = Number.isFinite(rawCap) && rawCap > 0 ? rawCap : null
  const effective = effectiveBudget({ workspace, dir, config })

  if (current === null) {
    lines.push('这个工作区还没有运行时覆盖文件，注入按配置与编译默认走：')
    lines.push(budgetTable(INJECT_BUDGET_DEFAULTS, effective, false))
    lines.push(
      configured === null
        ? Number.isFinite(rawCap) && rawCap === 0
          ? // [local-patch 2026-12-13 P151] 0 在这条路上不是「没设」也不是「一个都不注入」：
            // 没有覆盖文件时引擎把 0 当「不按字数截」，下面表里那行「0 字（生效）」就是「不限」。
            '- 配置里的 injectMaxChars=0：这一段没有覆盖文件，0 在引擎里等于「不按字数截」——下面表里那行 0 字是「不限」，不是「一个都不注入」。'
          : '- 配置里没有 injectMaxChars 这个键（引擎按 0 处理 = 不按字数截），首轮/重放这一轮都不限字数。'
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
  // [local-patch 2026-12-14 P218] reason 非字符串以前被折成空串、reset:"yes" 被当成没给；
  // 两处都不吭声，后者还会让调用方以为预算已删。
  if (inject.reason !== undefined && inject.reason !== null && typeof inject.reason !== 'string') {
    throw new Error(
      `inject_budget：inject.reason 要给成字符串，你给的是 ${shapeOf(inject.reason)}——这跟「没写理由」不是一回事，这次预算一个字段都没改。`,
    )
  }
  const resetFlag = boolArg('memory_admin', 'inject.reset', inject.reset, false)
  const linkedError = runtimeInjectBudgetLinkError(workspace, dir)
  if (linkedError !== '') {
    return { body: `这次没改注入预算：${linkedError}。没有读取、写入或删除任何预算文件。`, note: '路径未过链接检查；预算保持原样。' }
  }
  if (resetFlag) {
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

  // [local-patch 2026-12-16 P419] 没给 reason 时传 undefined，让 vendor 的
  // `meta.reason ?? base.reason` 沿用旧理由；只有显式空串才清掉。
  const saved = writeRuntimeInjectBudget(workspace, dir, patch, {
    reason: typeof inject.reason === 'string' ? inject.reason : undefined,
    source: 'memory_admin',
  })
  const lines = ['运行时注入预算已写入，下一次构建立即生效（不用重启宿主）：']
  const effective = effectiveBudget({ workspace, dir, config })
  lines.push(budgetTable(saved, effective))
  const narrowed = SEGMENTS.filter(([key]) => Number.isFinite(saved[key]) && Number.isFinite(effective[key]) && effective[key] < saved[key])
  if (narrowed.length > 0) {
    lines.push(`- 受配置与上层上限约束，实际生效更小：${narrowed.map(([key, label]) => `${label} ${saved[key]} → ${effective[key]} 字`).join('；')}。`)
  }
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
  if (!existsSync(file)) return { lines: [], error: '' }
  try {
    const text = readFileSync(file, 'utf8')
    const lines = text.split(/\r?\n/).filter(Boolean)
    return { lines: lines.slice(-maxLines), error: '' }
  } catch (err) {
    // [local-patch 2026-12-20 P707] 读失败与没有快照是两回事；把错误交给回执，不在这里吞成空日志。
    return { lines: [], error: String(err?.code || err?.message || err) }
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
  const tail = readLogTail(log)
  if (tail.error !== '') {
    return `— 注入水位 —\n注入日志读不出来（${log}：${tail.error}）；这次报不了水位，不把读失败当成没有 inject-snapshot 记录。`
  }
  const snaps = tail.lines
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
