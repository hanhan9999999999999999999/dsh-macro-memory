// [P598] 用户插话打断后台整理/反思时，保存未完成的任务，在后续用户轮收尾重排，正常完成不重发。
import { mkdtempSync, mkdirSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'p598-resume-'))
process.env.DSH_HOME = join(scratch, 'home')
mkdirSync(process.env.DSH_HOME, { recursive: true })
const M = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ` · ${detail}` : ''}`) }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` · ${detail}` : ''}`) }
}
const dir = '.dsh-meow'
const wsOf = (tag) => { const ws = mkdtempSync(join(scratch, `ws-${tag}-`)); mkdirSync(join(ws, dir), { recursive: true }); return ws }
const textOf = (m) => typeof m === 'string' ? m : (Array.isArray(m?.content) ? m.content.map((b) => typeof b === 'string' ? b : b?.text ?? '').join('\n') : '')
const agentOf = (ws, sid, sent, failSend = false) => ({
  session: { header: { id: sid, cwd: ws } },
  followup(m) { if (failSend) throw new Error('probe: queue unavailable'); sent.push({ via: 'followup', m }) },
  steer(m) { if (failSend) throw new Error('probe: steer unavailable'); sent.push({ via: 'steer', m }) },
})
const userEvent = { type: 'user/message', data: { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答主人的临时问题' }] } }
const pluginEvent = { type: 'user/message', data: { source: { kind: 'plugin:meow-memory' }, content: [{ type: 'text', text: '[meow-memory-reflect] 后台任务' }] } }
const ctx = { logger: { info() {}, warn() {}, error() {}, debug() {} } }
const cleanup = []
try {
  // D1–D8：梦境保存组号；被插话时保持租约，下一用户轮续做的是同一组，随后仍逐组完成。
  const ws = wsOf('dream'); cleanup.push(ws)
  const sid = 'p598-dream'
  const db = M.getDb(ws, dir)
  db.insert({ level: 'fact', content: 'P598 梦境分组夹具：用于验证用户插话后的续做。', project: '全局', source_session: sid })
  const sent = []
  const agent = agentOf(ws, sid, sent)
  const trace = {}
  const started = M.startWindowDream(ctx, agent, ws, dir, () => {}, 30, trace)
  ok('D1 真启动一轮梦境并保存任务', started === true && sent.length === 1 && textOf(sent[0].m).includes('[meow-memory-dream]'), `sent=${sent.length}`)
  let job = M.readBackgroundJob(db, 'dreamresume', sid)
  ok('D2 初始任务持久化为 queued/group0', job?.status === 'queued' && job?.group === 0 && job?.id, JSON.stringify(job))
  const rounds = [{ kind: 'project-summary', projects: ['甲'] }, { kind: 'project-summary', projects: ['乙'] }, { kind: 'project-summary', projects: ['丙'] }]
  db.setDreamMeta(`dreamplan:${sid}`, JSON.stringify(rounds))
  M.noteBackgroundTurnStart(agent, dir, textOf(sent[0].m))
  ok('D3 后台消息开跑标记 running', M.readBackgroundJob(db, 'dreamresume', sid)?.status === 'running')
  M.noteBackgroundUserEvent(agent, dir, userEvent)
  job = M.readBackgroundJob(db, 'dreamresume', sid)
  ok('D4 真用户插话改为 waiting，保留原组', job?.status === 'waiting' && job?.interruptedByUser === true && job?.group === 0, JSON.stringify(job))
  ok('D5 被打断不等于整理完成', db.getWindow(sid)?.last_dream_time === null && db.getDreamLease(sid)?.group_idx === 0)
  const resumed1 = M.resumePausedDream(agent, dir)
  job = M.readBackgroundJob(db, 'dreamresume', sid)
  const r1 = textOf(sent[1]?.m)
  ok('D6 下一轮续排原组，带原分组标识和续做说明', resumed1 && sent[1]?.via === 'followup' && r1.includes('[meow-dream-group 1/3') && r1.includes('【续做】'), sent[1]?.via)
  ok('D7 续排后是 queued、组号不跳、租约不重领', job?.status === 'queued' && job?.group === 0 && job?.started === false && job?.attempts === 1 && db.getDreamLease(sid)?.group_idx === 0, JSON.stringify(job))
  M.noteBackgroundTurnStart(agent, dir, r1)
  M.advanceDream(agent, dir, () => {})
  job = M.readBackgroundJob(db, 'dreamresume', sid)
  ok('D8 完成原组后正常推进并排下一组', job?.group === 1 && job?.status === 'queued' && textOf(sent[2]?.m).includes('[meow-dream-group 2/3'), `sent=${sent.length}`)
  M.noteBackgroundTurnStart(agent, dir, textOf(sent[2].m))
  M.noteBackgroundUserEvent(agent, dir, userEvent)
  ok('D9 后续组再次被插话也保存当前组', M.readBackgroundJob(db, 'dreamresume', sid)?.status === 'waiting' && M.readBackgroundJob(db, 'dreamresume', sid)?.group === 1)
  ok('D10 第二次续做仍是第 2/3 组，不回到开头', M.resumePausedDream(agent, dir) && textOf(sent[3]?.m).includes('[meow-dream-group 2/3') && M.readBackgroundJob(db, 'dreamresume', sid)?.attempts === 2)
  M.noteBackgroundTurnStart(agent, dir, textOf(sent[3].m))
  M.advanceDream(agent, dir, () => {})
  M.noteBackgroundTurnStart(agent, dir, textOf(sent[4].m))
  M.advanceDream(agent, dir, () => {})
  ok('D11 最后一组正常完成才封存并清任务', db.getDreamLease(sid) === null && db.getWindow(sid)?.last_dream_time > 0 && M.readBackgroundJob(db, 'dreamresume', sid) === undefined, `sent=${sent.length}`)
  ok('D12 正常完成后不再续跑/重发', M.resumePausedDream(agent, dir) === false && sent.length === 5)

  // D13–D14：显式取消（无用户消息）也只转 waiting，不把已做过的组封存成 aborted；后续用户轮可续做同一组。
  const wsAbort = wsOf('abort'); cleanup.push(wsAbort)
  const sidAbort = 'p598-abort'
  const dbAbort = M.getDb(wsAbort, dir)
  dbAbort.insert({ level: 'fact', content: 'P598 取消续做夹具：后台任务被中断时不能假装已经整理完成。', project: '全局', source_session: sidAbort })
  const sentAbort = []
  const agentAbort = agentOf(wsAbort, sidAbort, sentAbort)
  M.startWindowDream(ctx, agentAbort, wsAbort, dir, () => {}, 30, {})
  M.noteBackgroundTurnStart(agentAbort, dir, textOf(sentAbort[0].m))
  M.pauseBackgroundTurn(agentAbort, dir)
  M.noteBackgroundUserEvent(agentAbort, dir, pluginEvent)
  ok('D13 后台取消后保留 waiting 和租约，未封存成已完成', dbAbort.getWindow(sidAbort)?.last_dream_time === null && dbAbort.getDreamLease(sidAbort) !== null && M.readBackgroundJob(dbAbort, 'dreamresume', sidAbort)?.status === 'waiting')
  ok('D14 后续用户轮可重新排原组', M.resumePausedDream(agentAbort, dir) && sentAbort.length === 2 && textOf(sentAbort[1].m).includes('[meow-dream-group 1/1') && textOf(sentAbort[1].m).includes('【续做】'))

  // R1–R10：反思保存原始报文；失败可重试，成功排队不重复；后续写入真正完成才清任务。
  const wsR = wsOf('reflect'); cleanup.push(wsR)
  const sidR = 'p598-reflect'
  const dbR = M.getDb(wsR, dir)
  const raw = M.createUserMessage ? M.createUserMessage({ content: [{ type: 'text', text: '[meow-memory-reflect] 原始任务\n\n【最近一轮摘录】\n请整理 P598 的教训。' }], source: { kind: 'plugin:meow-memory' } }) : { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] 原始任务\n\n【最近一轮摘录】\n请整理 P598 的教训。' }], source: { kind: 'plugin:meow-memory' } }
  const rjob = M.queueReflectBackground(dbR, sidR, raw)
  ok('R1 发反思前先持久化原始报文', rjob?.kind === 'reflect' && rjob?.status === 'queued' && rjob?.message?.includes('P598 的教训') && M.readBackgroundJob(dbR, 'reflectresume', sidR)?.id === rjob.id)
  const sentR = []
  const agentR = agentOf(wsR, sidR, sentR)
  M.noteBackgroundTurnStart(agentR, dir, textOf(raw))
  M.noteBackgroundUserEvent(agentR, dir, userEvent)
  ok('R2 反思执行中被真用户插话，保存 waiting', M.readBackgroundJob(dbR, 'reflectresume', sidR)?.status === 'waiting' && M.readBackgroundJob(dbR, 'reflectresume', sidR)?.interruptedByUser === true)
  const badSent = []
  ok('R3 暂时排不进队列时保留 waiting，不丢任务', M.resumePausedReflect(agentOf(wsR, sidR, badSent, true), dir) === false && badSent.length === 0 && M.readBackgroundJob(dbR, 'reflectresume', sidR)?.status === 'waiting' && M.readBackgroundJob(dbR, 'reflectresume', sidR)?.attempts === 1)
  ok('R4 队列恢复后重排原报文并附续做说明', M.resumePausedReflect(agentR, dir) && sentR.length === 1 && sentR[0].via === 'followup' && textOf(sentR[0].m).includes('P598 的教训') && textOf(sentR[0].m).includes('【续做】') && textOf(sentR[0].m).includes('[meow-memory-reflect]'))
  job = M.readBackgroundJob(dbR, 'reflectresume', sidR)
  ok('R5 已排队后不重复发送', job?.status === 'queued' && job?.attempts === 2 && M.resumePausedReflect(agentR, dir) === false && sentR.length === 1)
  M.noteBackgroundUserEvent(agentR, dir, pluginEvent)
  ok('R6 插件自己的消息不冒充用户插话', M.readBackgroundJob(dbR, 'reflectresume', sidR)?.status === 'queued')
  M.noteBackgroundTurnStart(agentR, dir, textOf(sentR[0].m))
  ok('R7 重排报文真正开跑后标记 running', M.readBackgroundJob(dbR, 'reflectresume', sidR)?.status === 'running')
  ok('R8 仅在后台任务完成路径清理后不再重发', M.clearBackgroundJob(dbR, 'reflectresume', sidR, job.id) && M.readBackgroundJob(dbR, 'reflectresume', sidR) === undefined && M.resumePausedReflect(agentR, dir) === false && sentR.length === 1)
  const wrongId = M.queueReflectBackground(dbR, sidR, raw)
  ok('R9 旧任务的迟到清理不会删掉新任务', M.clearBackgroundJob(dbR, 'reflectresume', sidR, 'older-job') === false && M.readBackgroundJob(dbR, 'reflectresume', sidR)?.id === wrongId.id)
  M.clearBackgroundJob(dbR, 'reflectresume', sidR, wrongId.id)
  const wsOther = wsOf('other'); cleanup.push(wsOther)
  const dbOther = M.getDb(wsOther, dir)
  const otherJob = M.queueReflectBackground(dbOther, sidR, raw)
  ok('R10 不同工作区的同名会话各自保存，不串消息', otherJob?.id && M.readBackgroundJob(dbOther, 'reflectresume', sidR)?.message.includes('P598') && M.readBackgroundJob(dbR, 'reflectresume', sidR) === undefined)

  // H1–H8：挂载实际插件事件处理，取消后的新用户轮自动续排；验证的不是单独调用 helper。
  const noop = () => {}
  const hookHandlers = new Map()
  const hookTools = new Map()
  const hookBase = {
    webServer: { register: noop, registerRoutes: noop, route: noop },
    connection: { on: noop }, settings: { get: () => undefined, set: noop, watch: noop, installSection: noop },
    configEditor: { register: noop }, reflect: { get: () => undefined }, session: null,
    commands: { register: noop, list: () => [] }, sessionPersistence: { list: async () => [] },
    tools: { register(def) { hookTools.set(def.name, def); return () => hookTools.delete(def.name) }, get: (name) => hookTools.get(name), list: () => [...hookTools.keys()] },
    systemPrompt: { section: () => noop, context: () => noop, tools: noop },
    logger: { warn: noop, info: noop, error: noop, debug: noop },
    effect(fn) { try { fn() } catch {} return noop },
    on(name, fn) { if (!hookHandlers.has(name)) hookHandlers.set(name, []); hookHandlers.get(name).push(fn); return noop },
  }
  const hookCtx = new Proxy(hookBase, { get(target, key) { return key in target ? target[key] : noop } })
  await (M.default ?? M).apply(hookCtx, { homeDir: process.env.DSH_HOME, promptLang: 'zh' })
  const onHook = (name, p) => Promise.all((hookHandlers.get(name) ?? []).map((fn) => fn(p)))
  const hookAgent = (ws, sid) => {
    const events = []
    const sent = []
    const agent = { session: { id: sid, header: { id: sid, cwd: ws }, events }, followup(m) { sent.push({ via: 'followup', m }) }, steer(m) { sent.push({ via: 'steer', m }) } }
    const emit = async (type, data) => { const event = { type, data, time: Date.now() }; events.push(event); await Promise.all((hookHandlers.get('session/event') ?? []).map((fn) => fn(agent.session, event))) }
    return { agent, events, sent, emit }
  }

  const wsH = wsOf('hook-dream'); cleanup.push(wsH)
  const sidH = 'p598-hook-dream'
  const dbH = M.getDb(wsH, dir)
  dbH.insert({ level: 'fact', content: 'P598 真实钩子夹具：三组整理在第二组被用户打断后要继续。', project: '全局', source_session: sidH })
  const dh = hookAgent(wsH, sidH)
  M.startWindowDream(ctx, dh.agent, wsH, dir, noop, 30, {})
  dbH.setDreamMeta(`dreamplan:${sidH}`, JSON.stringify([{ kind: 'project-summary', projects: ['甲'] }, { kind: 'project-summary', projects: ['乙'] }, { kind: 'project-summary', projects: ['丙'] }]))
  await dh.emit('turn/start', { turn: 1 })
  await dh.emit('user/message', { source: dh.sent[0].m.source, content: dh.sent[0].m.content })
  ok('H1 真事件识别后台消息已开跑', M.readBackgroundJob(dbH, 'dreamresume', sidH)?.status === 'running')
  await onHook('agent/turn-stopping', { agent: dh.agent, turn: 1 })
  ok('H2 真 turn-stopping 正常推进到下一组', dh.sent.length === 2 && dh.sent[1].via === 'steer' && textOf(dh.sent[1].m).includes('[meow-dream-group 2/3') && M.readBackgroundJob(dbH, 'dreamresume', sidH)?.status === 'queued' && M.readBackgroundJob(dbH, 'dreamresume', sidH)?.group === 1)
  await dh.emit('turn/start', { turn: 2 })
  await dh.emit('user/message', { source: dh.sent[1].m.source, content: dh.sent[1].m.content })
  await dh.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答临时问题' }] })
  await dh.emit('turn/end', { reason: { kind: 'aborted' } })
  const hAbort = M.readBackgroundJob(dbH, 'dreamresume', sidH)
  ok('H3 真用户插话及取消保留 waiting、当前组和租约', hAbort?.status === 'waiting' && hAbort?.interruptedByUser === true && hAbort?.group === 1 && !!dbH.getDreamLease(sidH) && dbH.getWindow(sidH)?.last_dream_time === null, JSON.stringify(hAbort))
  await dh.emit('turn/start', { turn: 3 })
  await dh.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '处理我的问题' }] })
  await onHook('agent/turn-stopping', { agent: dh.agent, turn: 3 })
  const hResume = M.readBackgroundJob(dbH, 'dreamresume', sidH)
  ok('H4 正常用户轮收尾自动续排同组', dh.sent.length === 3 && dh.sent[2].via === 'followup' && textOf(dh.sent[2].m).includes('[meow-dream-group 2/3') && textOf(dh.sent[2].m).includes('【续做】'), dh.sent[2]?.via)
  ok('H5 续排写回持久状态而非再次封存', hResume?.status === 'queued' && hResume?.group === 1 && hResume?.attempts === 1 && dbH.getWindow(sidH)?.last_dream_time === null)
  await dh.emit('user/message', { source: dh.sent[2].m.source, content: dh.sent[2].m.content })
  await onHook('agent/turn-stopping', { agent: dh.agent, turn: 3 })
  await dh.emit('user/message', { source: dh.sent[3].m.source, content: dh.sent[3].m.content })
  await onHook('agent/turn-stopping', { agent: dh.agent, turn: 3 })
  ok('H6 真钩子续做后最终封存并清任务', dh.sent.length === 4 && dbH.getDreamLease(sidH) === null && dbH.getWindow(sidH)?.last_dream_time > 0 && M.readBackgroundJob(dbH, 'dreamresume', sidH) === undefined)

  const wsHR = wsOf('hook-reflect'); cleanup.push(wsHR)
  const sidHR = 'p598-hook-reflect'
  const dbHR = M.getDb(wsHR, dir)
  const rawHR = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] 请整理原定教训。\n\n【最近一轮摘录】\nP598 钩子夹具。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbHR, sidHR, rawHR)
  const rh = hookAgent(wsHR, sidHR)
  await rh.emit('turn/start', { turn: 10 })
  await rh.emit('user/message', { source: rawHR.source, content: rawHR.content })
  ok('H7 真事件识别反思开跑', M.readBackgroundJob(dbHR, 'reflectresume', sidHR)?.status === 'running')
  await rh.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '回答完再继续' }] })
  await rh.emit('turn/end', { reason: { kind: 'aborted' } })
  ok('H8 反思被插话取消后保留 waiting', M.readBackgroundJob(dbHR, 'reflectresume', sidHR)?.status === 'waiting' && rh.sent.length === 0)
  await rh.emit('turn/start', { turn: 11 })
  await rh.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答我' }] })
  await onHook('agent/turn-stopping', { agent: rh.agent, turn: 11 })
  ok('H9 正常用户轮收尾自动续排原反思报文', rh.sent.length === 1 && rh.sent[0].via === 'followup' && textOf(rh.sent[0].m).includes('P598 钩子夹具') && textOf(rh.sent[0].m).includes('【续做】') && M.readBackgroundJob(dbHR, 'reflectresume', sidHR)?.status === 'queued', `sent=${rh.sent.length}`)
  await rh.emit('user/message', { source: rh.sent[0].m.source, content: rh.sent[0].m.content })
  ok('H10 续排反思真正开跑时转为 running', M.readBackgroundJob(dbHR, 'reflectresume', sidHR)?.status === 'running')
  await onHook('agent/turn-stopping', { agent: rh.agent, turn: 11 })
  ok('H11 反思正常结束清任务且不多发', rh.sent.length === 1 && M.readBackgroundJob(dbHR, 'reflectresume', sidHR) === undefined)
  await onHook('agent/turn-stopping', { agent: rh.agent, turn: 11 })
  ok('H12 清完后的下一拍不复活任务', rh.sent.length === 1 && M.readBackgroundJob(dbHR, 'reflectresume', sidHR) === undefined)
  const wsClean = wsOf('hook-clean'); cleanup.push(wsClean)
  const cleanAgent = { session: { id: 'p598-clean', header: { id: 'p598-clean', cwd: wsClean }, events: [] } }
  M.noteBackgroundUserEvent(cleanAgent, dir, userEvent)
  const dbAfterUser = existsSync(join(wsClean, dir, 'memory.db'))
  M.pauseBackgroundTurn(cleanAgent, dir)
  ok('H13 无记忆库时直接暂停助手不建库（完整会话跟踪的事件旁路不在本条范围）', !dbAfterUser && !existsSync(join(wsClean, dir, 'memory.db')), `afterUser=${dbAfterUser} afterAbort=${existsSync(join(wsClean, dir, 'memory.db'))}`)

  // P599：dream 与 reflect 同时被用户插话暂停后，普通轮先续 dream；dream 正常收尾还要接着续原反思，不能留下饥饿任务。
  const wsBoth = wsOf('hook-both'); cleanup.push(wsBoth)
  const sidBoth = 'p599-hook-both'
  const dbBoth = M.getDb(wsBoth, dir)
  dbBoth.insert({ level: 'fact', content: 'P599 并发恢复夹具：整理完成后还要续被用户打断的反思。', project: '全局', source_session: sidBoth })
  const both = hookAgent(wsBoth, sidBoth)
  M.startWindowDream(ctx, both.agent, wsBoth, dir, noop, 30, {})
  dbBoth.setDreamMeta(`dreamplan:${sidBoth}`, JSON.stringify([{ kind: 'project-summary', projects: ['并发恢复甲'] }, { kind: 'project-summary', projects: ['并发恢复乙'] }]))
  const rawBoth = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] 并发暂停后的原定反思。\n\n【最近一轮摘录】\n检查恢复次序。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbBoth, sidBoth, rawBoth)
  M.noteBackgroundTurnStart(both.agent, dir, textOf(rawBoth))
  await both.emit('turn/start', { turn: 1 })
  await both.emit('user/message', { source: both.sent[0].m.source, content: both.sent[0].m.content })
  await both.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '临时问题打断两个后台任务' }] })
  await both.emit('turn/end', { reason: { kind: 'aborted' } })
  ok('H14 同一用户插话把并发 dream 和 reflect 都保留为 waiting', M.readBackgroundJob(dbBoth, 'dreamresume', sidBoth)?.status === 'waiting' && M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth)?.status === 'waiting' && !!dbBoth.getDreamLease(sidBoth))
  await both.emit('turn/start', { turn: 2 })
  await both.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答这个问题' }] })
  await onHook('agent/turn-stopping', { agent: both.agent, turn: 2 })
  ok('H15 正常用户轮先续 dream，reflect 继续保留', both.sent.length === 2 && both.sent[1].via === 'followup' && textOf(both.sent[1].m).includes('[meow-memory-dream]') && textOf(both.sent[1].m).includes('【续做】') && M.readBackgroundJob(dbBoth, 'dreamresume', sidBoth)?.status === 'queued' && M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth)?.status === 'waiting', `sent=${both.sent.length}`)
  await both.emit('turn/start', { turn: 3 })
  await both.emit('user/message', { source: both.sent[1].m.source, content: both.sent[1].m.content })
  await onHook('agent/turn-stopping', { agent: both.agent, turn: 3 })
  const midReflect = M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth)
  ok('H16 dream 中间组结束只排下一组，不抢先续反思', both.sent.length === 3 && textOf(both.sent[2].m).includes('[meow-dream-group 2/2') && M.readBackgroundJob(dbBoth, 'dreamresume', sidBoth)?.group === 1 && dbBoth.getDreamLease(sidBoth) !== null && midReflect?.status === 'waiting' && midReflect?.attempts === 0, `sent=${both.sent.length} reflect=${midReflect?.status}/${midReflect?.attempts}`)
  await both.emit('turn/start', { turn: 4 })
  await both.emit('user/message', { source: both.sent[2].m.source, content: both.sent[2].m.content })
  await onHook('agent/turn-stopping', { agent: both.agent, turn: 4 })
  const bothReflect = M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth)
  ok('H17 dream 最后一组正常完成后同一收尾链续排原反思', dbBoth.getDreamLease(sidBoth) === null && M.readBackgroundJob(dbBoth, 'dreamresume', sidBoth) === undefined && both.sent.length === 4 && both.sent[3].via === 'followup' && textOf(both.sent[3].m).includes('[meow-memory-reflect]') && textOf(both.sent[3].m).includes('原定反思') && textOf(both.sent[3].m).includes('【续做】') && bothReflect?.status === 'queued' && bothReflect?.attempts === 1, `sent=${both.sent.length} reflect=${bothReflect?.status}/${bothReflect?.attempts}`)
  await onHook('agent/turn-stopping', { agent: both.agent, turn: 4 })
  ok('H18 已续排后重复收尾回调不重复投递反思', both.sent.length === 4 && M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth)?.attempts === 1, `sent=${both.sent.length}`)
  await both.emit('turn/start', { turn: 5 })
  await both.emit('user/message', { source: both.sent[3].m.source, content: both.sent[3].m.content })
  await onHook('agent/turn-stopping', { agent: both.agent, turn: 5 })
  ok('H19 接力续排的反思正常开跑并完成清理', both.sent.length === 4 && M.readBackgroundJob(dbBoth, 'reflectresume', sidBoth) === undefined, `sent=${both.sent.length}`)

  // P600：用户主动插话留下的 waiting 不是僵尸租约。暂停超过普通租约/心跳上限或经历重启后，巡检不能封存清任务，用户回来后应续原组。
  const wsExpired = wsOf('paused-expired'); cleanup.push(wsExpired)
  const sidExpired = 'p600-paused-expired'
  const dbExpired = M.getDb(wsExpired, dir)
  dbExpired.insert({ level: 'fact', content: 'P600 长暂停夹具：用户离开很久回来后仍要继续原组。', project: '全局', source_session: sidExpired })
  const expired = hookAgent(wsExpired, sidExpired)
  M.startWindowDream(ctx, expired.agent, wsExpired, dir, noop, 30, {})
  dbExpired.setDreamMeta(`dreamplan:${sidExpired}`, JSON.stringify([{ kind: 'project-summary', projects: ['暂停前'] }, { kind: 'project-summary', projects: ['暂停后'] }]))
  M.noteBackgroundTurnStart(expired.agent, dir, textOf(expired.sent[0].m))
  M.noteBackgroundUserEvent(expired.agent, dir, userEvent)
  const staleAt = Date.now() - 31 * 60 * 1000
  dbExpired.db.prepare('UPDATE windows SET dream_progress_at = ? WHERE session_id = ?').run(staleAt, sidExpired)
  dbExpired.touchWindow(sidExpired, wsExpired, Date.now())
  M.dreamSweepOnce({ get: () => undefined }, { enabled: true, idleMinutes: 0 }, dir, new Map([[sidExpired, wsExpired]]), noop)
  ok('P600a 长时间暂停的 waiting 任务不被超时巡检误回收', M.readBackgroundJob(dbExpired, 'dreamresume', sidExpired)?.status === 'waiting' && !!dbExpired.getDreamLease(sidExpired) && dbExpired.getWindow(sidExpired)?.last_dream_time === null, JSON.stringify(M.readBackgroundJob(dbExpired, 'dreamresume', sidExpired)))
  ok('P600b 用户回来续排的是原组并恢复有效租约', M.resumePausedDream(expired.agent, dir) === true && expired.sent.length === 2 && textOf(expired.sent[1].m).includes('[meow-dream-group 1/2') && textOf(expired.sent[1].m).includes('【续做】') && M.readBackgroundJob(dbExpired, 'dreamresume', sidExpired)?.status === 'queued' && dbExpired.getDreamLease(sidExpired)?.group_idx === 0 && Date.now() - dbExpired.getDreamLease(sidExpired)?.progress_at <= 30 * 60 * 1000, `sent=${expired.sent.length}`)

  // 阴性对照：没有用户暂停标记的真实失联 running 租约仍由原巡检回收，不能借 P600 无限保活。
  const wsZombie = wsOf('stale-running'); cleanup.push(wsZombie)
  const sidZombie = 'p600-stale-running'
  const dbZombie = M.getDb(wsZombie, dir)
  dbZombie.insert({ level: 'fact', content: 'P600 失联租约对照：没有暂停标记就不能保活。', project: '全局', source_session: sidZombie })
  const zombie = hookAgent(wsZombie, sidZombie)
  M.startWindowDream(ctx, zombie.agent, wsZombie, dir, noop, 30, {})
  M.noteBackgroundTurnStart(zombie.agent, dir, textOf(zombie.sent[0].m))
  dbZombie.db.prepare('UPDATE windows SET dream_progress_at = ? WHERE session_id = ?').run(staleAt, sidZombie)
  dbZombie.touchWindow(sidZombie, wsZombie, Date.now())
  M.dreamSweepOnce({ get: () => undefined }, { enabled: true, idleMinutes: 0 }, dir, new Map([[sidZombie, wsZombie]]), noop)
  ok('P600c 真正失联的 running 租约仍按原规则释放', dbZombie.getDreamLease(sidZombie) === null && M.readBackgroundJob(dbZombie, 'dreamresume', sidZombie) === undefined, JSON.stringify(M.readBackgroundJob(dbZombie, 'dreamresume', sidZombie)))

  // P601：取消竞态下，turn-stopping 可能带着已经中止的 signal 才轮到这个回调。不能把已取消的梦境组算完成，也不能把反思清掉。
  const wsAbortD = wsOf('aborted-stopping-dream'); cleanup.push(wsAbortD)
  const sidAbortD = 'p601-aborted-stopping-dream'
  const dbAbortD = M.getDb(wsAbortD, dir)
  dbAbortD.insert({ level: 'fact', content: 'P601 取消耗时夹具：尚未完成的梦境组不能因迟到的收尾回调而跳组。', project: '全局', source_session: sidAbortD })
  const ad = hookAgent(wsAbortD, sidAbortD)
  M.startWindowDream(ctx, ad.agent, wsAbortD, dir, noop, 30, {})
  dbAbortD.setDreamMeta(`dreamplan:${sidAbortD}`, JSON.stringify([{ kind: 'project-summary', projects: ['取消前'] }, { kind: 'project-summary', projects: ['取消后'] }]))
  await ad.emit('turn/start', { turn: 1 })
  await ad.emit('user/message', { source: ad.sent[0].m.source, content: ad.sent[0].m.content })
  const abortD = new AbortController()
  abortD.abort('P601 probe: user canceled while an earlier stopping hook was pending')
  await onHook('agent/turn-stopping', { agent: ad.agent, turn: 1, signal: abortD.signal })
  const heldD = M.readBackgroundJob(dbAbortD, 'dreamresume', sidAbortD)
  ok('P601a 已中止的收尾不推进梦境组，改为保存 waiting', ad.sent.length === 1 && heldD?.status === 'waiting' && heldD?.group === 0 && dbAbortD.getDreamLease(sidAbortD)?.group_idx === 0 && dbAbortD.getWindow(sidAbortD)?.last_dream_time === null, `sent=${ad.sent.length} job=${heldD?.status}/${heldD?.group}`)
  await ad.emit('turn/end', { turn: 1, reason: { kind: 'aborted', reason: 'user-interject' } })
  await ad.emit('turn/start', { turn: 2 })
  await ad.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '取消已经结束，先回答这个问题' }] })
  await onHook('agent/turn-stopping', { agent: ad.agent, turn: 2, signal: new AbortController().signal })
  const resumedD = M.readBackgroundJob(dbAbortD, 'dreamresume', sidAbortD)
  ok('P601b 取消结束后正常用户轮仍续做刚才被打断的原组', ad.sent.length === 2 && ad.sent[1].via === 'followup' && textOf(ad.sent[1].m).includes('[meow-dream-group 1/2') && textOf(ad.sent[1].m).includes('【续做】') && resumedD?.status === 'queued' && resumedD?.group === 0 && resumedD?.attempts === 1, `sent=${ad.sent.length} job=${resumedD?.status}/${resumedD?.group}`)

  const wsAbortR = wsOf('aborted-stopping-reflect'); cleanup.push(wsAbortR)
  const sidAbortR = 'p601-aborted-stopping-reflect'
  const dbAbortR = M.getDb(wsAbortR, dir)
  const rawAbortR = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] P601 被取消的反思原任务。\n\n【最近一轮摘录】\n取消之后还要接着整理。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbAbortR, sidAbortR, rawAbortR)
  const ar = hookAgent(wsAbortR, sidAbortR)
  await ar.emit('turn/start', { turn: 10 })
  await ar.emit('user/message', { source: rawAbortR.source, content: rawAbortR.content })
  const abortR = new AbortController()
  abortR.abort('P601 probe: user canceled while an earlier stopping hook was pending')
  await onHook('agent/turn-stopping', { agent: ar.agent, turn: 10, signal: abortR.signal })
  const heldR = M.readBackgroundJob(dbAbortR, 'reflectresume', sidAbortR)
  ok('P601c 已中止的收尾保留原反思 waiting，不误清任务', heldR?.status === 'waiting' && heldR?.message.includes('被取消的反思原任务') && ar.sent.length === 0, `job=${heldR?.status} sent=${ar.sent.length}`)
  await ar.emit('turn/end', { turn: 10, reason: { kind: 'aborted', reason: 'user-interject' } })
  await ar.emit('turn/start', { turn: 11 })
  await ar.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先处理我的问题' }] })
  await onHook('agent/turn-stopping', { agent: ar.agent, turn: 11, signal: new AbortController().signal })
  const resumedR = M.readBackgroundJob(dbAbortR, 'reflectresume', sidAbortR)
  ok('P601d 后续正常用户轮续排刚才被取消的原反思', ar.sent.length === 1 && ar.sent[0].via === 'followup' && textOf(ar.sent[0].m).includes('取消之后还要接着整理') && textOf(ar.sent[0].m).includes('【续做】') && resumedR?.status === 'queued' && resumedR?.attempts === 1, `sent=${ar.sent.length} job=${resumedR?.status}`)
  await ar.emit('turn/start', { turn: 12 })
  await ar.emit('user/message', { source: ar.sent[0].m.source, content: ar.sent[0].m.content })
  await onHook('agent/turn-stopping', { agent: ar.agent, turn: 12, signal: new AbortController().signal })
  ok('P601e 只有未中止的正常收尾才清理已完成的续做反思', ar.sent.length === 1 && M.readBackgroundJob(dbAbortR, 'reflectresume', sidAbortR) === undefined)
  // P602：反思轮没有正常走到 turn-stopping 时，模型/传输错误也必须留下可续排的任务，不能永久显示 running。
  const wsRError = wsOf('reflect-runtime-error'); cleanup.push(wsRError)
  const sidRError = 'p602-reflect-runtime-error'
  const dbRError = M.getDb(wsRError, dir)
  const rawRError = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] P602 传输中断的反思原任务。\n\n【最近一轮摘录】\n恢复连接后补完这次教训。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbRError, sidRError, rawRError)
  const re = hookAgent(wsRError, sidRError)
  await re.emit('turn/start', { turn: 1 })
  await re.emit('user/message', { source: rawRError.source, content: rawRError.content })
  await re.emit('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'TRANSPORT', message: 'stream disconnected' } } })
  const reFailed = M.readBackgroundJob(dbRError, 'reflectresume', sidRError)
  ok('P602a 传输错误后反思转为可续排，不留在 running 或丢报文', reFailed?.status === 'waiting' && reFailed?.message.includes('P602 传输中断的反思原任务') && reFailed?.attempts >= 1 && reFailed?.interruptedByUser === false, JSON.stringify(reFailed))
  await re.emit('turn/start', { turn: 2 })
  await re.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答这个问题，再补反思' }] })
  await onHook('agent/turn-stopping', { agent: re.agent, turn: 2, signal: new AbortController().signal })
  const reResumed = M.readBackgroundJob(dbRError, 'reflectresume', sidRError)
  ok('P602b 下个正常用户轮自动续排原反思并注明续做', re.sent.length === 1 && re.sent[0].via === 'followup' && textOf(re.sent[0].m).includes('P602 传输中断的反思原任务') && textOf(re.sent[0].m).includes('【续做】') && reResumed?.status === 'queued' && reResumed?.id === reFailed?.id, `sent=${re.sent.length} job=${reResumed?.status}`)
  await re.emit('turn/start', { turn: 3 })
  await re.emit('user/message', { source: re.sent[0].m.source, content: re.sent[0].m.content })
  await onHook('agent/turn-stopping', { agent: re.agent, turn: 3, signal: new AbortController().signal })
  ok('P602c 续做正常完成才清掉重试计数', re.sent.length === 1 && M.readBackgroundJob(dbRError, 'reflectresume', sidRError) === undefined)

  const wsRModel = wsOf('reflect-model-error'); cleanup.push(wsRModel)
  const sidRModel = 'p602-reflect-model-error'
  const dbRModel = M.getDb(wsRModel, dir)
  const rawRModel = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] P602 模型调用失败的反思原任务。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbRModel, sidRModel, rawRModel)
  const rm = hookAgent(wsRModel, sidRModel)
  await rm.emit('turn/start', { turn: 1 })
  await rm.emit('user/message', { source: rawRModel.source, content: rawRModel.content })
  await rm.emit('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'UPSTREAM', message: 'temporary upstream failure' } } })
  const rmFailed = M.readBackgroundJob(dbRModel, 'reflectresume', sidRModel)
  ok('P602d 非传输类运行错误同样保留 waiting，不永久占着 running', rmFailed?.status === 'waiting' && rmFailed?.attempts >= 1 && rmFailed?.interruptedByUser === false, JSON.stringify(rmFailed))
  await rm.emit('turn/start', { turn: 2 })
  await rm.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '继续我的新问题' }] })
  await onHook('agent/turn-stopping', { agent: rm.agent, turn: 2, signal: new AbortController().signal })
  ok('P602e 上游恢复后的用户轮能重新排队原任务', rm.sent.length === 1 && rm.sent[0].via === 'followup' && textOf(rm.sent[0].m).includes('P602 模型调用失败的反思原任务') && textOf(rm.sent[0].m).includes('【续做】') && M.readBackgroundJob(dbRModel, 'reflectresume', sidRModel)?.status === 'queued', `sent=${rm.sent.length}`)

  const wsRDone = wsOf('reflect-finished'); cleanup.push(wsRDone)
  const sidRDone = 'p602-reflect-finished'
  const dbRDone = M.getDb(wsRDone, dir)
  const rawRDone = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] P602 已正常完成对照任务。' }], source: { kind: 'plugin:meow-memory' } }
  M.queueReflectBackground(dbRDone, sidRDone, rawRDone)
  const rd = hookAgent(wsRDone, sidRDone)
  await rd.emit('turn/start', { turn: 1 })
  await rd.emit('user/message', { source: rawRDone.source, content: rawRDone.content })
  await onHook('agent/turn-stopping', { agent: rd.agent, turn: 1, signal: new AbortController().signal })
  await rd.emit('turn/end', { turn: 1, reason: { kind: 'error', error: { code: 'TRANSPORT', message: 'late transport notification' } } })
  ok('P602f 已完成并清理的反思不会被迟到错误事件复活', rd.sent.length === 0 && M.readBackgroundJob(dbRDone, 'reflectresume', sidRDone) === undefined)
  // P603：宿主 followup 已接收消息后，委派模型的入队后钩子出错不能倒过来冒充“消息未发送”，否则会释放仍在运行的梦境租约。
  const wsEnqueue = wsOf('enqueue-hook-error'); cleanup.push(wsEnqueue)
  const sidEnqueue = 'p603-enqueue-hook-error'
  const dbEnqueue = M.getDb(wsEnqueue, dir)
  dbEnqueue.insert({ level: 'fact', content: 'P603 入队后钩子夹具：消息已交给宿主，后置模型切换报错不能释放本轮梦境租约。', project: '全局', source_session: sidEnqueue })
  const enqueued = hookAgent(wsEnqueue, sidEnqueue)
  let hookCalls = 0
  M.setMemoryTurnEnqueuedHookForTest(() => { hookCalls++; throw new Error('probe: delegate model unavailable') })
  try {
    const startedAfterHookError = M.startWindowDream(ctx, enqueued.agent, wsEnqueue, dir, noop, 30, {})
    const queuedJob = M.readBackgroundJob(dbEnqueue, 'dreamresume', sidEnqueue)
    ok('P603a followup 已接收后的委派钩子抛错，不把后台消息误报为未发送', startedAfterHookError === true && enqueued.sent.length === 1 && hookCalls === 1, `started=${startedAfterHookError} sent=${enqueued.sent.length} hooks=${hookCalls}`)
    ok('P603b 已入队的梦境保留租约、计划和 queued 任务，不留下无租约的幽灵轮次', dbEnqueue.getDreamLease(sidEnqueue) !== null && String(dbEnqueue.getDreamMeta('dreamplan:' + sidEnqueue) ?? '').length > 2 && queuedJob?.status === 'queued' && dbEnqueue.getWindow(sidEnqueue)?.last_dream_time === null, JSON.stringify({ lease: !!dbEnqueue.getDreamLease(sidEnqueue), job: queuedJob?.status }))
    const before = dbEnqueue.getDreamLease(sidEnqueue)
    const calledOnFailure = []
    M.setMemoryTurnEnqueuedHookForTest(() => { calledOnFailure.push(true) })
    const refusedAgent = { session: { header: { id: sidEnqueue, cwd: wsEnqueue } }, followup() { throw new Error('probe: host queue refused') } }
    const refusedDelivered = M.sendMemoryTurn(refusedAgent, { role: 'user', content: [{ type: 'text', text: '[meow-memory-dream] rejected' }] }, wsEnqueue, dir, 'P603 refusal control')
    ok('P603c followup 自身拒绝时仍返回未发送，且不调用入队后钩子、不动已有租约', refusedDelivered === false && calledOnFailure.length === 0 && dbEnqueue.getDreamLease(sidEnqueue) !== null && before?.group_idx === dbEnqueue.getDreamLease(sidEnqueue)?.group_idx, `delivered=${refusedDelivered} hooks=${calledOnFailure.length}`)
  } finally {
    M.setMemoryTurnEnqueuedHookForTest(void 0)
  }
  // P620：真实轮末钩子不能绕过 reflectAllowed；硬事故与成功流程也不能被普通反思的步数门槛挡掉。
  const handlers620 = new Map()
  const tools620 = new Map()
  const ctx620 = new Proxy({
    ...hookBase,
    tools: { register(def) { tools620.set(def.name, def); return () => tools620.delete(def.name) }, get: (name) => tools620.get(name), list: () => [...tools620.keys()] },
    on(name, fn) { if (!handlers620.has(name)) handlers620.set(name, []); handlers620.get(name).push(fn); return noop },
  }, { get(target, key) { return key in target ? target[key] : noop } })
  await (M.default ?? M).apply(ctx620, { homeDir: process.env.DSH_HOME, promptLang: 'zh', reflect: false })
  const hook620 = (name, p) => Promise.all((handlers620.get(name) ?? []).map((fn) => fn(p)))
  const agent620 = (tag) => {
    const ws = wsOf(`p620-${tag}`); cleanup.push(ws)
    const sid = `p620-${tag}`
    const events = []
    const sent = []
    const agent = { session: { id: sid, header: { id: sid, cwd: ws }, events }, followup(m) { sent.push({ via: 'followup', m }) }, steer(m) { sent.push({ via: 'steer', m }) } }
    const emit = async (type, data) => { const event = { type, data, time: Date.now() }; events.push(event); await Promise.all((handlers620.get('session/event') ?? []).map((fn) => fn(agent.session, event))) }
    return { agent, events, sent, emit, ws, sid }
  }
  const begin620 = async (b, turn, text) => {
    await b.emit('turn/start', { turn })
    await b.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
  }
  const call620 = async (b, name, id, body, isError = false) => {
    await b.emit('assistant/message', { message: { content: [{ type: 'tool-call', id, name, arguments: '{}' } ] } })
    await b.emit('tool/result', { message: { toolCallId: id, isError, content: [{ type: 'text', text: body }] } })
  }

  const gNormal = agent620('normal-off')
  await begin620(gNormal, 1, '整理一份普通文件')
  for (let i = 0; i < 8; i++) await call620(gNormal, 'read', `nr${i}`, '文件内容')
  await hook620('agent/turn-stopping', { agent: gNormal.agent, turn: 1 })
  ok('P620a reflect=false 的普通成功轮保持安静', gNormal.sent.length === 0 && M.readReflectPending(gNormal.ws, dir) === undefined, `sent=${gNormal.sent.length}`)

  const gMemoryFail = agent620('memory-error-off')
  await begin620(gMemoryFail, 1, '查一下之前的记录')
  await call620(gMemoryFail, 'memory_search', 'mf1', 'Error: database busy', true)
  await hook620('agent/turn-stopping', { agent: gMemoryFail.agent, turn: 1 })
  const gmfPending = M.readReflectPending(gMemoryFail.ws, dir)
  ok('P620b reflect=false 时记忆工具事故仍当场反思，并要求补 lesson', gMemoryFail.sent.length === 1 && textOf(gMemoryFail.sent[0].m).includes('[meow-memory-reflect]') && gmfPending?.requireLesson === true, `sent=${gMemoryFail.sent.length} pending=${JSON.stringify(gmfPending)}`)

  const gCue = agent620('cue-off')
  await begin620(gCue, 1, '你怎么又擅自改这段？')
  await call620(gCue, 'read', 'cue1', '文件内容')
  await hook620('agent/turn-stopping', { agent: gCue.agent, turn: 1 })
  ok('P620c reflect=false 时用户纠正当场反思，并要求补 lesson', gCue.sent.length === 1 && textOf(gCue.sent[0].m).includes('[meow-memory-reflect]') && M.readReflectPending(gCue.ws, dir)?.requireLesson === true, `sent=${gCue.sent.length}`)

  const wsRun = wsOf('p620-runbook'); cleanup.push(wsRun)
  const gRun = hookAgent(wsRun, 'p620-runbook')
  await begin620(gRun, 1, '修好构建并跑两项检查')
  await call620(gRun, 'pwsh', 'r1', 'build ok\n[exit code: 0]')
  await call620(gRun, 'pwsh', 'r2', 'checks ok\n[exit code: 0]')
  await call620(gRun, 'read', 'r3', '确认结果文件')
  await onHook('agent/turn-stopping', { agent: gRun.agent, turn: 1 })
  const runPending = M.readReflectPending(wsRun, dir)
  ok('P620d 两项成功命令加一项核验的成功流程，不被默认七步门槛挡掉', gRun.sent.length === 1 && textOf(gRun.sent[0].m).includes('【成功流程必记】') && runPending?.requireLesson === true, `sent=${gRun.sent.length} pending=${JSON.stringify(runPending)}`)

  const wsShort = wsOf('p620-short'); cleanup.push(wsShort)
  const gShort = hookAgent(wsShort, 'p620-short')
  await begin620(gShort, 1, '做一项普通操作')
  await call620(gShort, 'pwsh', 's1', 'ok\n[exit code: 0]')
  await call620(gShort, 'read', 's2', '查看输出')
  await onHook('agent/turn-stopping', { agent: gShort.agent, turn: 1 })
  ok('P620e 不够成功流程门槛、也没到反思轮数的短轮不抢跑', gShort.sent.length === 0 && M.readReflectPending(wsShort, dir) === undefined, `sent=${gShort.sent.length}`)

  const wsCadence = wsOf('p620-cadence'); cleanup.push(wsCadence)
  const gCadence = hookAgent(wsCadence, 'p620-cadence')
  await begin620(gCadence, 1, '连续查看多份资料')
  for (let i = 0; i < 7; i++) await call620(gCadence, 'read', `cd${i}`, '资料内容')
  await onHook('agent/turn-stopping', { agent: gCadence.agent, turn: 1 })
  ok('P620f 没有可复用成功流程的连续七步仍按普通节拍反思，不强塞 runbook', gCadence.sent.length === 1 && textOf(gCadence.sent[0].m).includes('[meow-memory-reflect]') && !textOf(gCadence.sent[0].m).includes('本轮有 2 次成功命令') && M.readReflectPending(wsCadence, dir) === undefined, `sent=${gCadence.sent.length}`)

  // P621：真实的轮末钩子要拿落库后的最终状态验收，不能把回执里曾出现 content 的已归档行当成已沉淀。
  const gRetired = agent620('retired-lessons')
  await begin620(gRetired, 1, '先处理这次记忆工具事故，再继续回答')
  await call620(gRetired, 'memory_search', 'p621err', 'Error: database busy', true)
  await hook620('agent/turn-stopping', { agent: gRetired.agent, turn: 1 })
  const retiredPrompt = gRetired.sent[0]?.m
  const retiredPending = M.readReflectPending(gRetired.ws, dir)
  const engRetired = await createMacroEngine({ homeDir: join(scratch, 'p621-home'), projectDir: dir, meow: { autoMigrate: false, autoSupersede: 'off', consolidate: 'off' } })
  try {
    await engRetired.trust(gRetired.ws)
    const retiredCall = (name, args) => engRetired.call(name, args, { cwd: gRetired.ws, agentId: 'A', sessionId: gRetired.sid })
    const retiredWrite = await retiredCall('memory_remember', {
      content: '临时安装排障：先读出故障机器的目录与路径，确认包确实落到了目标位置，再决定是否重新运行安装脚本。',
      level: 'lesson', project: 'p621-hook-retired', keywords: ['安装', '排障', '目录', '验收'], importance: 3,
    })
    const retiredId = /id=([^）]+)/.exec(String(retiredWrite?.text ?? ''))?.[1]
    const retiredUpdate = await retiredCall('memory_update', {
      id: retiredId, status: 'stale',
      content: '临时安装排障：先读出故障机器的目录与路径，确认包确实落到了目标位置，再决定是否重新运行安装脚本。这条做法已过时，改用新流程。',
    })
    await gRetired.emit('turn/start', { turn: 2 })
    await gRetired.emit('user/message', { source: retiredPrompt?.source, content: retiredPrompt?.content })
    await call620(gRetired, 'memory_remember', 'p621r1', retiredWrite?.text)
    await call620(gRetired, 'memory_update', 'p621r2', retiredUpdate?.text)
    await hook620('agent/turn-stopping', { agent: gRetired.agent, turn: 2 })
    const retiredStatus = M.getDb(gRetired.ws, dir).p('SELECT status FROM lesson WHERE id = ?').get(retiredId)?.status
    const retiredLedger = M.readIncidentLedger(gRetired.ws, dir).rows
    ok('P621g 真轮末钩子发现教训同轮已标 stale，不把成功回执算成已沉淀', retiredPending?.requireLesson === true && retiredStatus === 'stale' && /content \/ status/.test(String(retiredUpdate?.text ?? '')) && retiredLedger.some((r) => r.why === 'lesson-missing') && retiredLedger.some((r) => Array.isArray(r.kinds) && r.kinds.includes('memory-error')) && M.readReflectPending(gRetired.ws, dir) === undefined, JSON.stringify({ status: retiredStatus, why: retiredLedger.map((r) => r.why).filter(Boolean), pending: !!M.readReflectPending(gRetired.ws, dir) }))
  } finally {
    await engRetired.close()
  }
} finally {
  for (const ws of cleanup) { try { M.getDb(ws, dir).close?.() } catch {} }
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) } catch {}
}
console.log('---')
console.log(`probe-memory-resume: ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
