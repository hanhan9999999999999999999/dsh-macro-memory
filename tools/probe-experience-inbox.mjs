import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { at } from './_root.mjs'

const home = mkdtempSync(join(tmpdir(), 'p560-home-'))
const scratch = mkdtempSync(join(tmpdir(), 'p560-scratch-'))
process.env.DSH_HOME = home
const { createMacroEngine } = await import(pathToFileURL(at('lib', 'core', 'engine.js')).href)
const eng = await createMacroEngine({ homeDir: home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
const ws = (name) => { const dir = mkdtempSync(join(scratch, `${name}-`)); return dir }
let pass = 0
let fail = 0
function ok(name, cond, detail = '') {
  if (cond) { pass++; console.log(`PASS ${name}`) }
  else { fail++; console.log(`FAIL ${name}  <-- ${detail}`) }
}
let inbox
try { inbox = await import(pathToFileURL(at('lib', 'macro', 'experience-inbox.js')).href) } catch (err) { inbox = { importError: String(err?.message ?? err) } }
const ready = !inbox.importError
const maxPending = ready ? inbox.INBOX_MAX_PENDING : 16
const maxChars = ready ? inbox.INBOX_EXCERPT_MAX : 240
const maxEntries = ready ? inbox.INBOX_MAX_ENTRIES : 48
const inboxPath = ready ? inbox.experienceInboxPath : () => ''
const handlers = {}
const ctx = { on(name, fn) { handlers[name] = fn; return () => { delete handlers[name] } } }
const logger = { debug() {}, info() {}, warn() {} }
function collector(enabled = true) {
  return inbox.createExperienceInbox({ ctx, getCfg: () => ({ experienceInbox: enabled ? 'on' : 'off' }), logger })
}
const emit = (workspace, text, id = `evt-${Date.now()}-${Math.random()}`, opts = {}) => {
  handlers['session/event']?.({
    id: opts.session ?? 'session-p560-private-identifier', header: { cwd: workspace, origin: opts.origin ?? 'main' },
  }, {
    id, time: opts.time ?? 1797600000000, type: opts.type ?? 'user/message',
    data: opts.data ?? { id: `msg-${id}`, role: 'user', source: { kind: opts.source ?? 'user' }, content: opts.content ?? [{ type: 'text', text }] },
  })
}
const entries = (workspace) => JSON.parse(readFileSync(inboxPath(workspace), 'utf8')).entries
const files = (dir) => existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : []

ok('P560a 收件箱模块存在，默认采用有界候选而不接进工具面', ready && maxPending > 0 && maxPending <= 32 && maxEntries > maxPending && maxChars <= 300, `${inbox.importError ?? ''} pending=${maxPending} entries=${maxEntries} excerpt=${maxChars}`)
if (ready) {
  ok('P560b 明确长期决定被分类为决策', inbox.classifyExperience('我决定以后采用本地 SQLite，不依赖云端保存项目记录。')?.kind === 'decision')
  const corrected = inbox.classifyExperience('不对，你刚才把表名记错了；应该是 memory_evidence。')
  ok('P560c 直接纠正被分类为纠正，保留原文供人工读', corrected?.kind === 'correction' && corrected.text.includes('memory_evidence'), JSON.stringify(corrected))
  ok('P560d 已验证修复被分类为验证；普通陈述不带成功声称', inbox.classifyExperience('已经修好了，回归测试全部通过。')?.kind === 'verification' && inbox.classifyExperience('我看了这段代码。') === null)
  ok('P560e 噪声不进候选：寒暄、提问、否定结果、临时模糊打算', ['今天天气不错。', '继续。', '这个报错怎么处理？', '测试没有通过。', '以后可能试试别的。'].every((s) => inbox.classifyExperience(s) === null))

  const wsOff = ws('off')
  collector(false); emit(wsOff, '不对，你刚才把表名记错了；应该是 memory_evidence。')
  ok('P560f 显式关闭时事件处理器不建目录或文件', !existsSync(inboxPath(wsOff)) && !existsSync(join(wsOff, '.dsh-meow')), files(wsOff).join(','))
  collector(true)

  const wsSource = ws('source')
  const correction = '不对，你刚才把表名记错了；应该是 memory_evidence，不是 evidence。'
  emit(wsSource, correction, 'evt-assistant', { source: 'assistant' })
  emit(wsSource, correction, 'evt-plugin', { source: 'plugin' })
  emit(wsSource, correction, 'evt-subagent', { origin: 'subagent' })
  emit(wsSource, correction, 'evt-tool', { type: 'tool/result' })
  emit(wsSource, correction, 'evt-nontext', { content: [{ type: 'image', data: 'not-text' }] })
  handlers['session/event']?.(null, null)
  ok('P560g 只读真人主会话消息：助手、插件、子代理、工具结果、非文本及坏事件均不收', !existsSync(inboxPath(wsSource)), String(existsSync(inboxPath(wsSource))))

  const wsReal = ws('real')
  await eng.trust(wsReal)
  const secret = 'sk-proj-ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
  const textWithSecret = `不对，你刚才把接口密钥记错了；应该换成 ${secret}，然后更正本地配置。`
  emit(wsReal, textWithSecret, 'evt-real', { session: 'session-p560-secret', time: 1797600123456 })
  const rawReal = readFileSync(inboxPath(wsReal), 'utf8')
  const stateReal = JSON.parse(rawReal)
  const first = stateReal.entries?.[0]
  ok('P560h 真人纠正落入待审收件箱，标记为candidate且不自动写工作区记忆库', stateReal.entries?.length === 1 && first.status === 'pending' && first.kind === 'correction' && first.origin === 'user' && !existsSync(join(wsReal, '.dsh-meow')) && files(wsReal).length === 0, JSON.stringify({ entries: stateReal.entries?.length, status: first?.status, kind: first?.kind, wsFiles: files(wsReal) }))
  ok('P560i 落盘前脱敏且摘录有硬上限，不存完整日志或会话内部标识', !rawReal.includes(secret) && first.text.includes('[redacted:') && first.text.length <= maxChars && first.eventId === 'evt-real' && !rawReal.includes('session-p560-secret') && !rawReal.includes('session-p560-private-identifier'), JSON.stringify({ len: first?.text?.length, text: first?.text?.slice(0, 100), keys: Object.keys(first ?? {}) }))

  emit(wsReal, `   ${textWithSecret.replace('。', '！')}  `, 'evt-real-dup')
  ok('P560j 同一规范化的候选按内容去重，重复事件不增待审条目', entries(wsReal).length === 1, JSON.stringify(entries(wsReal)))

  emit(wsReal, '已经修好了，回归测试全部通过。', 'evt-verify')
  emit(wsReal, '我决定以后采用本地 SQLite，不依赖云端保存项目记录。', 'evt-decision')
  const three = entries(wsReal)
  ok('P560k 不同类候选并存，保留收到顺序与来源引用', three.length === 3 && three.map((e) => e.kind).join(',') === 'correction,verification,decision' && three.every((e) => e.status === 'pending' && e.eventId?.startsWith('evt-')), JSON.stringify(three.map((e) => ({ kind: e.kind, status: e.status, ref: e.eventId }))))

  const beforeBad = readFileSync(inboxPath(wsReal), 'utf8')
  const wrong = inbox.decideExperience({ workspace: wsReal, id: 'missing-id', status: 'accepted', memoryId: 'fake' })
  ok('P560l 对不存在条目的决定不改状态；非法状态和空接受ID也拒绝', wrong.ok === false && inbox.decideExperience({ workspace: wsReal, id: first.id, status: 'auto', memoryId: 'x' }).ok === false && inbox.decideExperience({ workspace: wsReal, id: first.id, status: 'accepted', memoryId: '' }).ok === false && readFileSync(inboxPath(wsReal), 'utf8') === beforeBad, JSON.stringify(wrong))

  const capWs = ws('cap')
  for (let i = 0; i < maxPending; i++) inbox.offerExperience({ workspace: capWs, text: `我决定长期采用第${i}号潮汐记录方案。`, kind: 'decision' })
  ok('P560m 待审达到硬上限，条目数受控', entries(capWs).length === maxPending && entries(capWs).every((e) => e.status === 'pending'), String(entries(capWs).length))
  const overflow = inbox.offerExperience({ workspace: capWs, text: '我决定长期采用溢出后的蓝鲸灯火方案。', kind: 'decision' })
  ok('P560n 待审满时不再接收新候选，返回明确回执且不驱逐仍待审的旧候选', overflow.added === false && overflow.reason === 'pending-full' && entries(capWs).length === maxPending && !entries(capWs).some((e) => e.text.includes('蓝鲸灯火')), JSON.stringify(overflow))
  for (const e of entries(capWs)) inbox.decideExperience({ workspace: capWs, id: e.id, status: 'rejected' })
  const afterReject = inbox.offerExperience({ workspace: capWs, text: '我决定长期采用溢出后的蓝鲸灯火方案。', kind: 'decision' })
  ok('P560o 拒绝只标记不入库；腾出待审额度后可以接收新候选', afterReject.added === true && entries(capWs).length === maxPending + 1 && entries(capWs).filter((e) => e.status === 'pending').length === 1 && entries(capWs).filter((e) => e.status === 'rejected').length === maxPending, JSON.stringify({ added: afterReject.added, total: entries(capWs).length }))
  let guard = 0
  while (entries(capWs).length < maxEntries && guard++ < maxEntries * 2) {
    const r = inbox.offerExperience({ workspace: capWs, text: `我决定长期采用第${maxPending + guard}号新的小潮方案。`, kind: 'decision' })
    const added = entries(capWs).find((e) => e.id === r.entry?.id)
    if (added) inbox.decideExperience({ workspace: capWs, id: added.id, status: 'rejected' })
  }
  const full = entries(capWs)
  const oldId = full[0].id
  const rotated = inbox.offerExperience({ workspace: capWs, text: '我决定长期采用满额之后的最新方案。', kind: 'decision' })
  const afterRotate = entries(capWs)
  ok('P560p 总台账也有界，满额只淘汰已决旧条目，保留新条目与最近的审计记录', full.length === maxEntries && rotated.added === true && afterRotate.length === maxEntries && !afterRotate.some((e) => e.id === oldId) && afterRotate.some((e) => e.text.includes('最新方案')) && afterRotate.some((e) => e.status === 'rejected'), JSON.stringify({ before: full.length, after: afterRotate.length, added: rotated.added }))

  const wsBad = ws('corrupt')
  mkdirSync(join(wsBad), { recursive: true })
  const badPath = inboxPath(wsBad)
  mkdirSync(join(badPath, '..'), { recursive: true })
  writeFileSync(badPath, '{broken inbox')
  const badRead = inbox.readExperienceInbox(wsBad)
  const badOffer = inbox.offerExperience({ workspace: wsBad, text: '我决定保留这一份损坏的原文件供人工恢复。', kind: 'decision' })
  ok('P560q 损坏的台账可报错但不被静默清空或覆盖，候选也不写入坏文件', badRead.ok === false && badOffer.added === false && readFileSync(badPath, 'utf8') === '{broken inbox', JSON.stringify({ read: badRead.ok, offer: badOffer }))

  const cliEmpty = mkdtempSync(join(tmpdir(), 'p560-cli-empty-'))
  const wsEmpty = ws('cli-empty')
  const cli = (args, envHome = home) => spawnSync(process.execPath, [at('bin', 'macro-memory.mjs'), ...args], { cwd: wsEmpty, env: { ...process.env, DSH_HOME: envHome }, encoding: 'utf8', timeout: 120000 })
  const emptyList = cli(['inbox', 'list', '--cwd', wsEmpty, '--json'], cliEmpty)
  let emptyJson = null
  try { emptyJson = JSON.parse(emptyList.stdout) } catch {}
  ok('P560r CLI 查空收件箱是只读的：原生零待审 JSON，不建台账或工作区库', emptyList.status === 0 && emptyJson?.pending === 0 && emptyJson?.entries?.length === 0 && files(cliEmpty).length === 0 && files(wsEmpty).length === 0, `status=${emptyList.status} stdout=${emptyList.stdout.slice(0, 180)} stderr=${emptyList.stderr.slice(0, 180)} files=${files(cliEmpty)}`)

  const listed = cli(['inbox', 'list', '--cwd', wsReal, '--json'])
  let listedJson = null
  try { listedJson = JSON.parse(listed.stdout) } catch {}
  ok('P560s CLI 列出待审候选（不显示完整密钥），并标出待审数量', listed.status === 0 && listedJson?.pending === 3 && listedJson?.entries?.length === 3 && !listed.stdout.includes(secret), `status=${listed.status} stdout=${listed.stdout.slice(0, 260)} stderr=${listed.stderr.slice(0, 220)}`)

  const acceptedBody = '纠正记录：在宏记忆库里，证据旁表的名称是 memory_evidence，不是 evidence。'
  const accepted = cli(['inbox', 'accept', first.id, '--cwd', wsReal, '--content', acceptedBody, '--project', 'p560-inbox', '--keywords', '收件箱,证据表名', '--importance', '3'])
  const acceptedState = entries(wsReal).find((e) => e.id === first.id)
  let stored = null
  let dbError = ''
  try {
    const db = new DatabaseSync(join(wsReal, '.dsh-meow', 'memory.db'), { readOnly: true })
    try { stored = db.prepare('SELECT l.id AS id, l.content AS content, l.project AS project, l.corrected AS corrected, e.grade AS grade, e.ref AS ref FROM lesson l JOIN memory_evidence e ON e.memory_id = l.id WHERE l.id = ?').get(acceptedState?.memoryId ?? '') } finally { db.close() }
  } catch (err) { dbError = String(err?.message ?? err) }
  ok('P560t CLI 人工接受先写入正式 lesson（candidate、带审核依据），再把原候选标为accepted并记 ID', accepted.status === 0 && acceptedState?.status === 'accepted' && /^[a-z0-9][a-z0-9-]{7,}$/i.test(acceptedState?.memoryId ?? '') && stored?.content === acceptedBody && stored?.project === 'p560-inbox' && stored?.corrected === 1 && stored?.grade === 'candidate' && String(stored?.ref ?? '').includes(first.id), JSON.stringify({ status: accepted.status, out: accepted.stdout, err: accepted.stderr, state: acceptedState, stored, dberr: dbError }))
  const again = cli(['inbox', 'accept', first.id, '--cwd', wsReal, '--content', acceptedBody])
  let countAfterAgain = -1
  try { const db = new DatabaseSync(join(wsReal, '.dsh-meow', 'memory.db'), { readOnly: true }); try { countAfterAgain = db.prepare('SELECT COUNT(*) AS n FROM lesson WHERE project = ?').get('p560-inbox').n } finally { db.close() } } catch {}
  ok('P560u 已接受的条目重放不重复写库、不改变其记忆 ID', again.status !== 0 && entries(wsReal).find((e) => e.id === first.id)?.memoryId === acceptedState.memoryId && countAfterAgain === 1, `status=${again.status} out=${again.stdout.slice(0, 200)} err=${again.stderr.slice(0, 200)} count=${countAfterAgain}`)

  const secondPending = entries(wsReal).find((e) => e.kind === 'verification')
  const rejected = cli(['inbox', 'reject', secondPending.id, '--cwd', wsReal])
  const rejectedState = entries(wsReal).find((e) => e.id === secondPending.id)
  let lessonCount = -1
  try { const db = new DatabaseSync(join(wsReal, '.dsh-meow', 'memory.db'), { readOnly: true }); try { lessonCount = db.prepare('SELECT COUNT(*) AS n FROM lesson').get().n } finally { db.close() } } catch {}
  ok('P560v CLI 拒绝只结案不入主库；已接受与仍待审的其他候选不受影响', rejected.status === 0 && rejectedState?.status === 'rejected' && lessonCount === 1 && entries(wsReal).filter((e) => e.status === 'pending').length === 1 && entries(wsReal).filter((e) => e.status === 'accepted').length === 1, `status=${rejected.status} out=${rejected.stdout.slice(0, 240)} err=${rejected.stderr.slice(0, 160)} lessons=${lessonCount} states=${entries(wsReal).map((e) => e.status)}`)

  const pendingThird = entries(wsReal).find((e) => e.status === 'pending')
  const badAccept = cli(['inbox', 'accept', pendingThird.id, '--cwd', wsReal])
  ok('P560w CLI 接受缺正文时明确失败，候选保持待审且不写库', badAccept.status !== 0 && entries(wsReal).find((e) => e.id === pendingThird.id)?.status === 'pending' && /正文|content|--content/.test(`${badAccept.stdout}${badAccept.stderr}`), `status=${badAccept.status} out=${badAccept.stdout.slice(0, 220)} err=${badAccept.stderr.slice(0, 220)}`)

  const rejectedWithReason = cli(['inbox', 'reject', pendingThird.id, '--cwd', wsReal, '--reason', `误收的候选，审核备注里的令牌 ${secret} 也不该原样留下`])
  const reasonState = entries(wsReal).find((e) => e.id === pendingThird.id)
  ok('P560x 拒绝理由同样脱敏，不把审核备注里的密钥原样写进台账', rejectedWithReason.status === 0 && reasonState?.status === 'rejected' && !JSON.stringify(reasonState).includes(secret) && String(reasonState?.reason ?? '').includes('[redacted:'), JSON.stringify({ status: rejectedWithReason.status, outcome: reasonState?.status, reason: reasonState?.reason }))

  const { resolveConfig } = await import(pathToFileURL(at('lib', 'index.js')).href)
  ok('P565a 自动采集默认关闭；显式开启仍可且根键优先', resolveConfig({}).macro.experienceInbox === 'off' && resolveConfig({ experienceInbox: 'on' }).macro.experienceInbox === 'on' && resolveConfig({ macro: { experienceInbox: 'on' }, experienceInbox: 'off' }).macro.experienceInbox === 'off')
  const wsImplicit = ws('implicit-off')
  inbox.createExperienceInbox({ ctx, getCfg: () => ({}), logger })
  emit(wsImplicit, '不对，你刚才把表名记错了；应该是 memory_evidence。')
  emit(wsImplicit, '今天聊得很开心，晚饭想吃鱼。')
  ok('P565b 默认配置或未配置时，普通聊天与高价值句子都不进旁路台账，交给 AI 用记忆工具判断', !existsSync(inboxPath(wsImplicit)) && !existsSync(join(wsImplicit, '.dsh-meow')) && files(wsImplicit).length === 0, files(wsImplicit).join(','))

  const negated = ['还没有测试通过，回归还得继续查。', '回归测试没通过，这个问题还没修好。', '还没有全部通过，先别把它当已验证。', '验证没有成功，错误仍然存在。']
  const misreadNegated = negated.filter((s) => inbox.classifyExperience(s) !== null)
  const wsNegated = ws('negated')
  for (const [i, s] of negated.entries()) emit(wsNegated, s, `evt-negated-${i}`)
  ok('P563a 尚未通过、没通过、没修好等否定结果不收为已验证，也不落候选台账', misreadNegated.length === 0 && !existsSync(inboxPath(wsNegated)), JSON.stringify({ misreadNegated, inbox: existsSync(inboxPath(wsNegated)) }))

  const unsureCorrections = ['回归测试通过了吗，现在能收尾吗', '请帮我看看哪里写错了，先别入库。', '我也拿不准这个说法对不对。']
  const misreadCorrections = unsureCorrections.filter((s) => inbox.classifyExperience(s) !== null)
  const wsUnsure = ws('unsure')
  for (const [i, s] of unsureCorrections.entries()) emit(wsUnsure, s, `evt-unsure-${i}`)
  ok('P563b 没有问号的疑问、只请协助排查、拿不准对不对都不冒充明确纠正或已验证', misreadCorrections.length === 0 && !existsSync(inboxPath(wsUnsure)), JSON.stringify({ misreadCorrections, inbox: existsSync(inboxPath(wsUnsure)) }))

  const tentative = ['我决定不了用哪个方案。', '以后都用什么格式还没定。', '以后都先用临时方案，再观察一段时间。']
  const misreadDecisions = tentative.filter((s) => inbox.classifyExperience(s) !== null)
  const wsTentative = ws('tentative')
  for (const [i, s] of tentative.entries()) emit(wsTentative, s, `evt-tentative-${i}`)
  ok('P563c 无法决定、尚未确定或暂用试行方案不算已拍板的长期决定', misreadDecisions.length === 0 && !existsSync(inboxPath(wsTentative)), JSON.stringify({ misreadDecisions, inbox: existsSync(inboxPath(wsTentative)) }))

  const positiveKept = [['不对，表名你记错了；应该是 memory_evidence。', 'correction'], ['不对，你记错了：之前说没通过是旧日志；现已复测通过，已经修好了。', 'correction'], ['已经修好了，独立复测全部通过。', 'verification'], ['回归测试全部通过，不过文档还没更新。', 'verification'], ['我决定了，以后都用本地 SQLite 保存项目记录。', 'decision']]
  const missedPositive = positiveKept.filter(([s, kind]) => inbox.classifyExperience(s)?.kind !== kind)
  ok('P563d 正对照：明确纠正、真实通过的结果与已拍板决定仍收；修复句中否定旧日志不掩盖纠正', missedPositive.length === 0, JSON.stringify({ missedPositive }))
  const longPrefix = '我决定以后采用这套发布流程。' + '稳定的流程步骤'.repeat(60)
  const wsClip = ws('clip')
  const firstClip = inbox.offerExperience({ workspace: wsClip, text: `${longPrefix}最后确认用蓝色封面。`, kind: 'decision' })
  const secondClip = inbox.offerExperience({ workspace: wsClip, text: `${longPrefix}最后确认用绿色封面。`, kind: 'decision' })
  const clipEntries = entries(wsClip)
  const clipRaw = readFileSync(inboxPath(wsClip), 'utf8')
  ok('P662a 截断后摘录相同的两条候选按同一指纹去重，差异尾部不入台账也不占第二个额度', firstClip.added === true && secondClip.added === false && secondClip.reason === 'duplicate' && secondClip.entry?.id === firstClip.entry?.id && clipEntries.length === 1 && clipEntries[0].text.length <= maxChars && !clipRaw.includes('蓝色封面') && !clipRaw.includes('绿色封面'), JSON.stringify({ first: firstClip.added, second: { added: secondClip.added, reason: secondClip.reason }, count: clipEntries.length, len: clipEntries[0]?.text?.length }))
  const wsInside = ws('inside-clip')
  const insideA = inbox.offerExperience({ workspace: wsInside, text: '我决定以后统一用这套发布流程。' + '甲'.repeat(218) + '甲方案。', kind: 'decision' })
  const insideB = inbox.offerExperience({ workspace: wsInside, text: '我决定以后统一用这套发布流程。' + '甲'.repeat(218) + '乙方案。', kind: 'decision' })
  const insideEntries = entries(wsInside)
  ok('P662b 正对照：截断窗口内仍有差异的两段决定保持不同指纹，均能入队', insideA.added === true && insideB.added === true && insideEntries.length === 2 && insideEntries[0].text !== insideEntries[1].text, JSON.stringify({ a: insideA.added, b: insideB.added, count: insideEntries.length }))
  const wsLegacy = ws('legacy-fingerprint')
  const legacyFull = `${longPrefix}从前确认用金色封面。`
  const legacyText = Array.from(legacyFull).slice(0, maxChars).join('')
  const legacyFingerprint = createHash('sha256').update(legacyFull.normalize('NFKC').toLocaleLowerCase('en-US').replace(/[\p{P}\p{S}\s]/gu, '')).digest('hex')
  const legacyPath = inboxPath(wsLegacy)
  mkdirSync(join(legacyPath, '..'), { recursive: true })
  writeFileSync(legacyPath, JSON.stringify({ version: 1, entries: [{ id: 'legacy-clip-entry', kind: 'decision', text: legacyText, fingerprint: legacyFingerprint, status: 'pending', origin: 'user', eventId: 'old-event', receivedAt: 1 }] }))
  const matchingLegacy = inbox.offerExperience({ workspace: wsLegacy, text: `${longPrefix}以后确认用银色封面。`, kind: 'decision' })
  ok('P662c 旧版按全文算的存量指纹仍能认出相同摘录，不因升级重复入队', matchingLegacy.added === false && matchingLegacy.reason === 'duplicate' && matchingLegacy.entry?.id === 'legacy-clip-entry' && entries(wsLegacy).length === 1, JSON.stringify({ added: matchingLegacy.added, reason: matchingLegacy.reason, count: entries(wsLegacy).length }))
}
for (const dir of [home, scratch]) { try { rmSync(dir, { recursive: true, force: true }) } catch {} }
console.log(`\n${pass} passed, ${fail} failed`)
process.exit(fail > 0 ? 1 : 0)
