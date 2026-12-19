import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { redactText } from './redact.js'
import { adoptLegacyFile, dirKeyOf, legacyDirKeyOf, macroHome } from './store.js'

export const INBOX_MAX_PENDING = 16
export const INBOX_MAX_ENTRIES = 48
export const INBOX_EXCERPT_MAX = 240
export const EXPERIENCE_KINDS = ['correction', 'decision', 'verification']

const MAX_RAW = 12000
const MIN_CHARS = 6
const NEGATIVE_OUTCOME = /(?:还没有|还没|尚未|还未|并未|并没有|没能|未能|没有|没|未|无法|不能|不算|并非|未必)[^，,。；;！!？?\n]{0,10}(?:通过|成功|修好|修复|解决|完成|跑通|搞定)|失败了|报错了|出错(?:了|过)?|仍然?(?:失败|报错|出错)|还是(?:失败|报错|出错)|修不好|解决不了/
// P563：疑问、请求代查与拿不准都不是用户在给纠正；没有问号的“吗”同样不算陈述。
const QUESTION_LIKE = /[?？]|(?:吗|呢|么)(?=[，,。.!！~～;；\s]|$)|(?:是否|是不是|有没有|能不能|能否|该不该|要不要|怎么(?:样)?|如何|为什么|为何|哪里|哪儿)(?=.{0,20}(?:错|不对|问题|纠正|更正|修复|解决|通过|成功|验证|决定|采用|写|改|处理|办))/
const ASSESS_REQUEST = /(?:请|帮我|帮忙|麻烦|劳驾|想请你).{0,20}(?:看看|看一下|查查|查一下|检查|核对|排查|确认).{0,24}(?:哪里|哪儿|什么|是否|是不是|有没有|为啥|为什么|怎么)?(?:写错|记错|说错|搞错|出错|错|不对)/
const HEDGED_CORRECTION = /拿不准|拿不定|吃不准|不确定|不知道|说不好|判断不了/
const HEDGED_DECISION = /可能|也许|考虑|试试|看看|想想|不知道|随便|拿不准|不确定|决定不了|未定|没定|还没定|待定|再观察|再决定|再(?:说|议|看)|先试|试运行|暂行|暂用|暂定|临时|还没想好|没想好/

function normalizeRaw(input) {
  if (typeof input !== 'string') return ''
  return input.normalize('NFKC').replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\s+/g, ' ').trim()
}

/** 只认用户明确给出的长期决定、纠正或已验证结果；普通聊天、提问和含糊打算都不收。 */
export function classifyExperience(input) {
  const normalized = normalizeRaw(input)
  if (normalized.length < MIN_CHARS || normalized.length > MAX_RAW) return null
  if (/[?？]$/.test(normalized)) return null
  if (/^(?:不对|错了|继续|好的|可以|行|嗯)[。！!，,.\s]*$/.test(normalized)) return null
  if (/不对|错了|搞错|记错|说错|写错|纠正|更正/.test(normalized)) {
    return QUESTION_LIKE.test(normalized) || ASSESS_REQUEST.test(normalized) || HEDGED_CORRECTION.test(normalized) ? null : { kind: 'correction', text: normalized }
  }
  if (!QUESTION_LIKE.test(normalized) && !NEGATIVE_OUTCOME.test(normalized) && /已经?修好|修复完成|已经?修复|已经?解决|全部通过|验证通过|复测通过|实测通过|回归测试.{0,18}通过|测试.{0,12}通过|跑通了/.test(normalized)) return { kind: 'verification', text: normalized }
  if (!QUESTION_LIKE.test(normalized) && !HEDGED_DECISION.test(normalized) && /我决定|决定了|以后就|以后都|今后就|今后都|长期采用|以后采用|今后采用|改为主用/.test(normalized)) return { kind: 'decision', text: normalized }
  return null
}

function clip(text, max) {
  return Array.from(text).slice(0, max).join('')
}

function fingerprintOf(text) {
  const compact = text.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\p{P}\p{S}\s]/gu, '')
  return createHash('sha256').update(compact).digest('hex')
}

function sanitize(text) {
  const normalized = normalizeRaw(text)
  if (normalized.length < MIN_CHARS || normalized.length > MAX_RAW) return null
  const masked = redactText(normalized, { mode: 'mask' }).text.replace(/\s+/g, ' ').trim()
  if (masked.length === 0) return null
  const excerpt = clip(masked, INBOX_EXCERPT_MAX)
  return { text: excerpt, fingerprint: fingerprintOf(excerpt) }
}

export function experienceInboxPath(workspace) {
  const abs = resolve(String(workspace ?? ''))
  const next = join(macroHome(), 'experience-inbox', `${dirKeyOf(abs, { path: true, max: 72 })}.json`)
  const legacy = join(macroHome(), 'experience-inbox', `${legacyDirKeyOf(abs, { path: true, max: 72 })}.json`)
  return adoptLegacyFile(next, legacy)
}

function emptyState() { return { version: 1, entries: [] } }

function readState(workspace) {
  if (typeof workspace !== 'string' || workspace.trim() === '') return { ok: false, error: '缺少工作区路径', state: null }
  const file = experienceInboxPath(workspace)
  if (!existsSync(file)) return { ok: true, state: emptyState(), exists: false, file }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.entries) || parsed.entries.some((e) => !e || typeof e !== 'object' || typeof e.id !== 'string' || typeof e.status !== 'string')) return { ok: false, error: '收件箱文件结构不对，原文件未动', state: null, file }
    return { ok: true, state: { version: 1, entries: parsed.entries }, exists: true, file }
  } catch (err) {
    return { ok: false, error: `收件箱读不出来，原文件未动：${String(err?.message ?? err)}`, state: null, file }
  }
}

function writeState(file, state) {
  const dir = join(file, '..')
  mkdirSync(dir, { recursive: true })
  const temp = `${file}.${process.pid}.${randomUUID()}.tmp`
  try {
    writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    renameSync(temp, file)
  } catch (err) {
    try { unlinkSync(temp) } catch {}
    throw err
  }
}

export function readExperienceInbox(workspace) {
  const opened = readState(workspace)
  if (!opened.ok) return { ok: false, error: opened.error, path: opened.file, entries: [], pending: 0, accepted: 0, rejected: 0 }
  const entries = opened.state.entries.map((e) => ({ ...e }))
  return { ok: true, path: opened.file, entries, pending: entries.filter((e) => e.status === 'pending').length, accepted: entries.filter((e) => e.status === 'accepted').length, rejected: entries.filter((e) => e.status === 'rejected').length }
}

export function offerExperience({ workspace, text, kind = '', eventId = '', time = Date.now() } = {}) {
  const chosen = EXPERIENCE_KINDS.includes(kind) ? kind : classifyExperience(text)?.kind
  if (!chosen) return { ok: true, added: false, reason: 'not-durable' }
  const cleaned = sanitize(text)
  if (!cleaned) return { ok: true, added: false, reason: 'not-durable' }
  const opened = readState(workspace)
  if (!opened.ok) return { ok: false, added: false, reason: 'unreadable', error: opened.error }
  const state = opened.state
  const duplicate = state.entries.find((e) => e.fingerprint === cleaned.fingerprint || (typeof e.text === 'string' && fingerprintOf(normalizeRaw(e.text)) === cleaned.fingerprint))
  if (duplicate) return { ok: true, added: false, reason: 'duplicate', entry: { ...duplicate } }
  const pending = state.entries.filter((e) => e.status === 'pending').length
  if (pending >= INBOX_MAX_PENDING) return { ok: false, added: false, reason: 'pending-full' }
  if (state.entries.length >= INBOX_MAX_ENTRIES) {
    const oldestResolved = state.entries.findIndex((e) => e.status !== 'pending')
    if (oldestResolved < 0) return { ok: false, added: false, reason: 'ledger-full' }
    state.entries.splice(oldestResolved, 1)
  }
  const entry = {
    id: randomUUID(), kind: chosen, text: cleaned.text, fingerprint: cleaned.fingerprint, status: 'pending', origin: 'user',
    eventId: clip(String(eventId ?? '').replace(/[\u0000-\u001f\u007f]/g, ''), 128), receivedAt: Number.isFinite(time) ? time : Date.now(),
  }
  state.entries.push(entry)
  try { writeState(opened.file, state) } catch (err) { return { ok: false, added: false, reason: 'write-failed', error: String(err?.message ?? err) } }
  return { ok: true, added: true, entry: { ...entry } }
}

export function decideExperience({ workspace, id, status, memoryId = '', reason = '' } = {}) {
  if (status !== 'accepted' && status !== 'rejected') return { ok: false, error: '只能标记待审条目为 accepted 或 rejected' }
  if (typeof id !== 'string' || id.trim() === '') return { ok: false, error: '缺少候选 ID' }
  if (status === 'accepted' && (typeof memoryId !== 'string' || memoryId.trim() === '')) return { ok: false, error: '接受前必须先取得正式记忆 ID' }
  const opened = readState(workspace)
  if (!opened.ok) return { ok: false, error: opened.error }
  const entry = opened.state.entries.find((e) => e.id === id)
  if (!entry) return { ok: false, error: '收件箱里没有这个候选' }
  if (entry.status !== 'pending') return { ok: false, error: '这个候选已经结案', entry: { ...entry } }
  entry.status = status
  entry.decidedAt = Date.now()
  if (status === 'accepted') entry.memoryId = memoryId.trim()
  else entry.reason = clip(redactText(String(reason ?? ''), { mode: 'mask' }).text.replace(/\s+/g, ' ').trim(), 160)
  try { writeState(opened.file, opened.state) } catch (err) { return { ok: false, error: `候选状态没写下去：${String(err?.message ?? err)}` } }
  return { ok: true, entry: { ...entry } }
}

export function createExperienceInbox({ ctx, getCfg = () => ({}), logger = console } = {}) {
  if (!ctx || typeof ctx.on !== 'function') return () => {}
  const dispose = ctx.on('session/event', (session, event) => {
    try {
      const cfg = getCfg?.() ?? {}
      if (!(cfg.experienceInbox === true || cfg.experienceInbox === 'on')) return
      const header = session?.header
      if (!header || typeof header.cwd !== 'string' || header.cwd.trim() === '' || header.origin === 'subagent') return
      if (event?.type !== 'user/message') return
      const data = event.data
      if (!data || data.source?.kind !== 'user' || !Array.isArray(data.content)) return
      const text = data.content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n')
      const found = classifyExperience(text)
      if (!found) return
      const offered = offerExperience({ workspace: header.cwd, text, kind: found.kind, eventId: event.id, time: event.time })
      if (!offered.added && offered.reason !== 'duplicate') logger?.debug?.(`experience-inbox: ${offered.reason}`)
    } catch { /* 候选采集不能挡住宿主消息事件 */ }
  })
  return typeof dispose === 'function' ? dispose : () => {}
}
