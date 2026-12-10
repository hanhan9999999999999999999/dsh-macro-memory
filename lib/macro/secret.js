/**
 * 入库检测（PLAN-SECURITY §4.1 / L0）：写的时候说一句，别让密钥悄悄进库。
 *
 * 三条纪律，别越：
 *  1. **只提示，不改正文**。记忆的价值就在「原话」，自动打码等于把用户以后要 recall 的东西
 *     永久毁掉；命中只进回执与 sidecar，`content` 一个字不动。
 *  2. **回执与 sidecar 都不带原文**。只记 `{ts, id, kinds, lines}`，不记命中的那一段——
 *     否则「防泄露」的日志自己成了第二份泄露源。
 *  3. **不建库、不建目录**：`meowDir` 下没有 memory.db 时就不写 sidecar（与 revisions.js 同源）。
 */
import { appendFileSync, existsSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { scanSecrets } from './redact.js'

/** 每类的中文叫法；回执里给人看的是这个，不是内部 kind。 */
const KIND_LABELS = {
  openai: 'OpenAI 密钥',
  anthropic: 'Anthropic 密钥',
  aws: 'AWS access key',
  'aws-secret': 'AWS secret',
  github: 'GitHub token',
  stripe: 'Stripe 密钥',
  slack: 'Slack token',
  google: 'Google API key',
  hf: 'HuggingFace token',
  jwt: 'JWT',
  dburl: '数据库连接串口令',
  bearer: 'Bearer token',
  azure: 'Azure 存储密钥',
  'private-key': '私钥块',
}

/** sidecar 单文件上限；超了就轮转一份 `.1`，不让它无限长。 */
const SIDECAR_MAX_BYTES = 256 * 1024

function labelOf(kind) {
  return KIND_LABELS[kind] ?? kind
}

/**
 * 给别的模块用的同一套中文叫法（目前是 `memory_audit` 的密钥域）。
 * 名字只该在 `KIND_LABELS` 里有一份：审计若自己再抄一张表，迟早有一边漏改。
 */
export function secretKindLabel(kind) {
  return labelOf(kind)
}

/**
 * 关掉检测的逃生口：一份写了大量示例密钥的笔记，每写一次都被提醒同样一句会烦。
 * 只认环境变量，不进配置——它不是「设置项」，是「这一台机器这次别管」。
 */
function disabled() {
  return String(process.env.MACRO_SECRET_SCAN ?? '').trim().toLowerCase() === 'off'
}

/**
 * 把命中写进 `<dir>/secret-hits.jsonl`。只记 kind 与行号，不记内容。
 * @returns {{ file: string } | null} 没库或写失败都返回 null（提示不该因为记账失败而消失）
 */
export function recordSecretHits({ workspace, dir, id, hits, kinds, now = new Date() }) {
  if (typeof workspace !== 'string' || workspace === '' || typeof dir !== 'string' || dir === '') return null
  if (!existsSync(join(workspace, dir, 'memory.db'))) return null
  const file = join(workspace, dir, 'secret-hits.jsonl')
  try {
    if (existsSync(file) && statSync(file).size > SIDECAR_MAX_BYTES) renameSync(file, `${file}.1`)
    const row = {
      ts: now.toISOString(),
      id: typeof id === 'string' ? id : '',
      kinds: Array.isArray(kinds) ? kinds : [],
      lines: Array.isArray(hits) ? hits.map((h) => h.line) : [],
    }
    appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8')
    return { file }
  } catch {
    return null
  }
}

/**
 * 写成功之后的一句话。没有命中就返回空串（调用方按空串跳过，不要印一句「没有密钥」）。
 *
 * @param {{ content?: unknown, id?: string, workspace?: string, dir?: string, now?: Date }} opts
 * @returns {string}
 */
export function secretNote({ content, id = '', workspace = '', dir = '', now = new Date() } = {}) {
  if (disabled()) return ''
  const { hits, kinds } = scanSecrets(content)
  if (hits.length === 0) return ''
  recordSecretHits({ workspace, dir, id, hits, kinds, now })
  const lines = [...new Set(hits.map((h) => h.line))].slice(0, 6)
  const what = kinds.slice(0, 4).map(labelOf).join(' / ')
  return (
    `⚠ 入库检测：第 ${lines.join('、')} 行像 ${what}。正文按原样存了（一个字没改），` +
    '回执与日志也都不复述它；这份记忆别直接贴进共享会话。要打码后再存，说一声「把那条打码」，我改正文。'
  )
}

/**
 * 批量导入（`macro-memory import`）之后的一句话。
 *
 * 为什么单独一支：一批五十条不该印五十句，也不能只在第一条上提示——
 * 导入是「外部文件整批进库」的路径，一次能带进几十条，逐条说话反而把要紧的那句淹掉。
 * 所以逐条写 sidecar（每条记自己的 id / kind / 行号），回执只给一行汇总。
 *
 * @param {{ workspace?: string, dir?: string, items?: Array<{ id?: string, content?: unknown }>, now?: Date }} opts
 * @returns {string}
 */
export function importSecretNote({ workspace = '', dir = '', items = [], now = new Date() } = {}) {
  if (disabled()) return ''
  const list = Array.isArray(items) ? items : []
  const hitIds = []
  const kinds = new Set()
  for (const it of list) {
    const { hits, kinds: ks } = scanSecrets(it?.content)
    if (hits.length === 0) continue
    const id = typeof it?.id === 'string' && it.id !== '' ? it.id : '(新条目)'
    recordSecretHits({ workspace, dir, id, hits, kinds: ks, now })
    for (const k of ks) kinds.add(k)
    hitIds.push(id)
  }
  if (hitIds.length === 0) return ''
  const what = [...kinds].slice(0, 4).map(labelOf).join(' / ')
  const shown = hitIds.slice(0, 3).join('、')
  const more = hitIds.length > 3 ? ` 等 ${hitIds.length} 条` : ''
  return (
    `⚠ 入库检测：这批 ${list.length} 条里有 ${hitIds.length} 条像 ${what}（${shown}${more}）。` +
    '正文按原样存了（一个字没改），回执与日志也都不复述它；要打码后再存，说一声「把那条打码」。'
  )
}
