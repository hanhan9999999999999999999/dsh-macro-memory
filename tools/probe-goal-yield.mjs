// [local-patch 2026-12-26 issue #6] 自动反思/自动 dream 必须在宿主的继续目标或待处理用户输入面前让路；用户手动触发不受影响。
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const scratch = mkdtempSync(join(tmpdir(), 'p622-goal-yield-'))
process.env.DSH_HOME = join(scratch, 'home')
mkdirSync(process.env.DSH_HOME, { recursive: true })
const M = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const dir = '.dsh-meow'
const noop = () => {}
let pass = 0
let fail = 0
const ok = (name, cond, detail = '') => {
  if (cond) { pass++; console.log(`PASS  ${name}${detail ? ` · ${detail}` : ''}`) }
  else { fail++; console.log(`FAIL  ${name}${detail ? ` · ${detail}` : ''}`) }
}
const textOf = (m) => typeof m === 'string' ? m : (Array.isArray(m?.content) ? m.content.map((b) => typeof b === 'string' ? b : b?.text ?? '').join('\n') : '')
const cleanup = []
let goalState
let goalsLookupThrows = false
const services = { goals: { get(agent) { if (goalsLookupThrows) throw new Error('probe: goals unavailable'); if (typeof goalState === 'function') return goalState(agent); return goalState } } }
const handlers = new Map()
const tools = new Map()
const base = {
  webServer: { register: noop, registerRoutes: noop, route: noop },
  connection: { on: noop }, settings: { get: () => undefined, set: noop, watch: noop, installSection: noop },
  configEditor: { register: noop }, reflect: { get: () => undefined }, session: null,
  commands: { register: noop, list: () => [] }, sessionPersistence: { list: async () => [] },
  tools: { register(def) { tools.set(def.name, def); return () => tools.delete(def.name) }, get: (name) => tools.get(name), list: () => [...tools.keys()] },
  systemPrompt: { section: () => noop, context: () => noop, tools: noop },
  logger: { warn: noop, info: noop, error: noop, debug: noop },
  effect(fn) { try { fn() } catch {} return noop },
  on(name, fn) { if (!handlers.has(name)) handlers.set(name, []); handlers.get(name).push(fn); return noop },
  get(name) { return name in services ? services[name] : base[name] },
}
const ctx = new Proxy(base, { get(target, key) { return key in target ? target[key] : noop } })
try {
  await (M.default ?? M).apply(ctx, { homeDir: process.env.DSH_HOME, promptLang: 'zh' })
  const onHook = (name, p) => Promise.all((handlers.get(name) ?? []).map((fn) => fn(p)))
  const wsOf = (tag) => { const ws = mkdtempSync(join(scratch, `ws-${tag}-`)); mkdirSync(join(ws, dir), { recursive: true }); cleanup.push(ws); return ws }
  const agentOf = (ws, sid, opts = {}) => {
    const events = []
    const sent = []
    const agent = {
      ...(opts.noInbox ? {} : { inbox: opts.inbox ?? { nextTurn: [], nextStep: [] } }),
      ...(opts.noStatus ? {} : { status: opts.status ?? 'idle' }),
      session: { id: sid, header: { id: sid, cwd: ws }, events },
      followup(m) { sent.push({ via: 'followup', m }) },
      steer(m) { sent.push({ via: 'steer', m }) },
    }
    const emit = async (type, data) => { const event = { type, data, time: Date.now() }; events.push(event); await Promise.all((handlers.get('session/event') ?? []).map((fn) => fn(agent.session, event))) }
    return { agent, events, sent, emit, ws, sid }
  }
  const seed = (ws, sid, text) => {
    const db = M.getDb(ws, dir)
    db.touchWindow(sid, ws, Date.now() - 31 * 6e4)
    db.insert({ level: 'fact', content: text, project: '全局', source_session: sid })
    return db
  }
  const cfg = { idleMinutes: 30, rulesReviewDays: 30 }
  const sweep = (b) => { services.agents = { get: (id) => id === b.sid ? b.agent : undefined }; M.dreamSweepOnce(ctx, cfg, dir, new Map([[b.sid, b.ws]]), noop, () => false) }

  // G1：宿主显示正在跑时，巡检不能额外插入。旧宿主没有 status 的兼容性另见 G9。
  const wsRunning = wsOf('running'); const sidRunning = 'p622-running'; const dbRunning = seed(wsRunning, sidRunning, '自动整理不得插入正在执行的工作轮。')
  goalState = undefined
  const running = agentOf(wsRunning, sidRunning, { status: 'running' })
  sweep(running)
  ok('G1 自动整理让开 running 的 live agent', running.sent.length === 0 && dbRunning.getDreamLease(sidRunning) === null && M.readBackgroundJob(dbRunning, 'dreamresume', sidRunning) === undefined, `sent=${running.sent.length}`)
  running.agent.status = 'idle'; sweep(running)
  ok('G1b 仅当宿主空闲才启动，启动后仍有持久租约', running.sent.length === 1 && textOf(running.sent[0].m).includes('[meow-memory-dream]') && dbRunning.getDreamLease(sidRunning) !== null, `sent=${running.sent.length}`)

  // G2：armed 的 active goal 是宿主明确持有继续权；完成/解除武装后自动恢复。
  const wsGoal = wsOf('goal'); const sidGoal = 'p622-goal'; const dbGoal = seed(wsGoal, sidGoal, '目标自动续轮时，自动整理稍后再做。')
  goalState = { phase: 'active', activation: 'armed', roundsStarted: 1 }
  const atGoal = agentOf(wsGoal, sidGoal)
  sweep(atGoal)
  ok('G2 active+armed 目标运行时不启动自动 dream，不抢它的下一轮', atGoal.sent.length === 0 && dbGoal.getDreamLease(sidGoal) === null && M.readBackgroundJob(dbGoal, 'dreamresume', sidGoal) === undefined, `sent=${atGoal.sent.length}`)
  goalState = { phase: 'active', activation: 'disarmed', roundsStarted: 1 }
  sweep(atGoal)
  ok('G2b 只因人工暂停而 disarmed 的 active 目标不再占用继续权，自动整理恢复', atGoal.sent.length === 1 && dbGoal.getDreamLease(sidGoal) !== null, `sent=${atGoal.sent.length}`)

  // G3：还有排队的用户输入时，不把维护 followup 插到它前面；清空后才启动。
  const wsInbox = wsOf('inbox'); const sidInbox = 'p622-inbox'; const dbInbox = seed(wsInbox, sidInbox, '用户消息还在等，自动整理不抢先。')
  goalState = undefined
  const pending = agentOf(wsInbox, sidInbox, { inbox: { nextTurn: [{ role: 'user', content: '等你回答' }], nextStep: [] } })
  sweep(pending)
  ok('G3 inbox.nextTurn 有尚未处理的用户输入时让路', pending.sent.length === 0 && dbInbox.getDreamLease(sidInbox) === null)
  pending.agent.inbox.nextTurn.length = 0; pending.agent.inbox.nextStep.push({ role: 'user' })
  sweep(pending)
  ok('G3b inbox.nextStep 有待处理唤醒时也让路', pending.sent.length === 0 && dbInbox.getDreamLease(sidInbox) === null)
  pending.agent.inbox.nextStep.length = 0; sweep(pending)
  ok('G3c 队列清空后照常启动自动 dream', pending.sent.length === 1 && dbInbox.getDreamLease(sidInbox) !== null)

  // G4：resumeAndDream 在 await 恢复会话后重新看门，不能拿 await 前的旧状态发消息。
  const wsResume = wsOf('resume'); const sidResume = 'p622-resume'; const dbResume = seed(wsResume, sidResume, '异步恢复回来的旧窗口，也要等目标结束。')
  goalState = { phase: 'active', activation: 'armed' }
  const resumed = agentOf(wsResume, sidResume)
  const sc = services.sessionController
  services.sessionController = { resolveAgent: async (id) => ({ agent: resumed.agent }) }
  await M.resumeAndDream(ctx, sidResume, wsResume, dir, noop, cfg)
  ok('G4 resumeAndDream 恢复会话后重验目标持有权，不投递首组', resumed.sent.length === 0 && dbResume.getDreamLease(sidResume) === null && M.readBackgroundJob(dbResume, 'dreamresume', sidResume) === undefined, `sent=${resumed.sent.length}`)
  goalState = { phase: 'complete', activation: 'disarmed' }
  await M.resumeAndDream(ctx, sidResume, wsResume, dir, noop, cfg)
  ok('G4b 目标结束后同一窗口可自动恢复', resumed.sent.length === 1 && dbResume.getDreamLease(sidResume) !== null, `sent=${resumed.sent.length}`)
  if (sc === undefined) delete services.sessionController; else services.sessionController = sc

  // G5：真实轮末路径。事故仍被看见并落账，只把自动反思留在 waiting；目标完成后的下一正常轮再续做。
  const wsReflect = wsOf('reflect'); const sidReflect = 'p622-reflect'; const dbReflect = M.getDb(wsReflect, dir)
  const reflect = agentOf(wsReflect, sidReflect)
  goalState = { phase: 'active', activation: 'armed' }
  const begin = async (b, turn, text) => {
    await b.emit('turn/start', { turn })
    await b.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] })
  }
  await begin(reflect, 1, '查一下之前的记录')
  await reflect.emit('assistant/message', { message: { content: [{ type: 'tool-call', id: 'err1', name: 'memory_search', arguments: '{}' }] } })
  await reflect.emit('tool/result', { message: { toolCallId: 'err1', isError: true, content: [{ type: 'text', text: 'Error: database busy' }] } })
  await onHook('agent/turn-stopping', { agent: reflect.agent, turn: 1 })
  const heldReflect = M.readBackgroundJob(dbReflect, 'reflectresume', sidReflect)
  ok('G5 目标轮末不发送自动反思，但保留待续报文与事故待办', reflect.sent.length === 0 && heldReflect?.status === 'waiting' && heldReflect?.message.includes('[meow-memory-reflect]') && M.readReflectPending(wsReflect, dir) !== undefined, `sent=${reflect.sent.length} job=${heldReflect?.status}`)
  goalState = { phase: 'complete', activation: 'disarmed' }
  await begin(reflect, 2, '目标已经结束，现在处理普通问题')
  await onHook('agent/turn-stopping', { agent: reflect.agent, turn: 2 })
  const sentReflect = reflect.sent[0]
  ok('G5b 目标结束后普通轮末自动续排原反思，不丢待办', reflect.sent.length === 1 && sentReflect?.via === 'followup' && textOf(sentReflect.m).includes('【续做】') && textOf(sentReflect.m).includes('[meow-memory-reflect]') && M.readBackgroundJob(dbReflect, 'reflectresume', sidReflect)?.status === 'queued', `sent=${reflect.sent.length}`)

  // G6：手动启动不受自动让路规则约束；它跑到轮末，若目标已激活，先暂停当前组而不是继续 steer。
  const wsDream = wsOf('dream'); const sidDream = 'p622-dream'; const dbDream = seed(wsDream, sidDream, '手动整理由主人点名，自动让路不该拦它。')
  goalState = { phase: 'active', activation: 'armed' }
  const dream = agentOf(wsDream, sidDream)
  const manualStarted = M.startWindowDream(ctx, dream.agent, wsDream, dir, noop, 30, {})
  ok('G6 人工手动触发的 dream 在 armed goal 下照常启动', manualStarted === true && dream.sent.length === 1 && textOf(dream.sent[0].m).includes('[meow-memory-dream]'), `started=${manualStarted} sent=${dream.sent.length}`)
  dbDream.setDreamMeta(`dreamplan:${sidDream}`, JSON.stringify([{ kind: 'project-summary', projects: ['甲'] }, { kind: 'project-summary', projects: ['乙'] }]))
  await dream.emit('turn/start', { turn: 1 })
  await dream.emit('user/message', { source: dream.sent[0].m.source, content: dream.sent[0].m.content })
  await onHook('agent/turn-stopping', { agent: dream.agent, turn: 1 })
  const heldDream = M.readBackgroundJob(dbDream, 'dreamresume', sidDream)
  ok('G7 目标仍持有继续权时，dream 轮末只暂停本组，不 steer 下一组', dream.sent.length === 1 && heldDream?.status === 'waiting' && heldDream?.group === 0 && dbDream.getDreamLease(sidDream)?.group_idx === 0 && dbDream.getWindow(sidDream).last_dream_time === null, `sent=${dream.sent.length} job=${JSON.stringify(heldDream)}`)
  await begin(dream, 2, '目标还开着，先回答普通插话')
  await onHook('agent/turn-stopping', { agent: dream.agent, turn: 2 })
  ok('G7b 目标未结束时，普通轮末也不续排 waiting 的自动 dream', dream.sent.length === 1 && M.readBackgroundJob(dbDream, 'dreamresume', sidDream)?.status === 'waiting')
  goalState = { phase: 'complete', activation: 'disarmed' }
  await begin(dream, 3, '目标完成了，处理普通收尾')
  await onHook('agent/turn-stopping', { agent: dream.agent, turn: 3 })
  ok('G7c 目标结束后普通轮末续做原组，带续做说明且组号不跳', dream.sent.length === 2 && dream.sent[1].via === 'followup' && textOf(dream.sent[1].m).includes('【续做】') && textOf(dream.sent[1].m).includes('[meow-dream-group 1/2') && M.readBackgroundJob(dbDream, 'dreamresume', sidDream)?.status === 'queued', `sent=${dream.sent.length}`)

  // G8：升级前已存在的 waiting 反思不靠新标记才能恢复；查询 goals 也不能永久堵住记忆维护。
  const wsOld = wsOf('old-wait'); const sidOld = 'p622-old-wait'; const dbOld = M.getDb(wsOld, dir)
  const oldMsg = { role: 'user', content: [{ type: 'text', text: '[meow-memory-reflect] 升级前保存的原任务。' }], source: { kind: 'plugin:meow-memory' } }
  const oldJob = M.queueReflectBackground(dbOld, sidOld, oldMsg)
  goalState = { phase: 'complete', activation: 'disarmed' }
  goalsLookupThrows = true
  const old = agentOf(wsOld, sidOld)
  await begin(old, 1, '继续做普通工作')
  await onHook('agent/turn-stopping', { agent: old.agent, turn: 1 })
  ok('G8 旧 waiting 任务照常恢复；goals 查询异常不把记忆维护永久卡死', old.sent.length === 1 && M.readBackgroundJob(dbOld, 'reflectresume', sidOld)?.id === oldJob?.id && textOf(old.sent[0].m).includes('升级前保存的原任务') && textOf(old.sent[0].m).includes('【续做】'), `sent=${old.sent.length}`)
  goalsLookupThrows = false

  // G9：旧宿主/旧夹具没有 status 或 inbox 字段，仍能自动整理，不能靠新 API 把兼容路径锁死。
  const wsCompat = wsOf('compat'); const sidCompat = 'p622-compat'; const dbCompat = seed(wsCompat, sidCompat, '旧宿主没有状态字段也照常整理。')
  goalState = undefined
  const compat = agentOf(wsCompat, sidCompat, { noInbox: true, noStatus: true })
  sweep(compat)
  ok('G9 旧宿主缺少 status/inbox 时沿用兼容行为，仍可自动启动', compat.sent.length === 1 && dbCompat.getDreamLease(sidCompat) !== null, `sent=${compat.sent.length}`)

  // G10：整理轮里被用户插话，若本轮正常收尾且目标还握着继续权，也不能走旧的“立即续做”支路。
  const wsHeld = wsOf('dream-held'); const sidHeld = 'p622-dream-held'; const dbHeld = seed(wsHeld, sidHeld, '被打断的后台整理，目标还在自动续轮时不立即续做。')
  goalState = { phase: 'active', activation: 'armed' }
  const interruptedDream = agentOf(wsHeld, sidHeld)
  const heldStarted = M.startWindowDream(ctx, interruptedDream.agent, wsHeld, dir, noop, 30, {})
  dbHeld.setDreamMeta(`dreamplan:${sidHeld}`, JSON.stringify([{ kind: 'project-summary', projects: ['甲'] }, { kind: 'project-summary', projects: ['乙'] }]))
  await interruptedDream.emit('turn/start', { turn: 1 })
  await interruptedDream.emit('user/message', { source: interruptedDream.sent[0].m.source, content: interruptedDream.sent[0].m.content })
  await interruptedDream.emit('user/message', { source: { kind: 'user' }, content: [{ type: 'text', text: '先回答这个新问题' }] })
  await onHook('agent/turn-stopping', { agent: interruptedDream.agent, turn: 1 })
  const heldJob = M.readBackgroundJob(dbHeld, 'dreamresume', sidHeld)
  ok('G10 被打断的整理在 armed 目标下不立即续做', heldStarted && interruptedDream.sent.length === 1 && heldJob?.status === 'waiting' && heldJob?.interruptedByUser === true && heldJob?.group === 0, `sent=${interruptedDream.sent.length} job=${JSON.stringify(heldJob)}`)
  goalState = { phase: 'complete', activation: 'disarmed' }
  await begin(interruptedDream, 2, '目标结束后的普通轮')
  await onHook('agent/turn-stopping', { agent: interruptedDream.agent, turn: 2 })
  const resumedHeld = interruptedDream.sent[1]
  ok('G10b 目标结束后普通轮继续原整理组', interruptedDream.sent.length === 2 && resumedHeld?.via === 'followup' && textOf(resumedHeld.m).includes('【续做】') && textOf(resumedHeld.m).includes('[meow-dream-group 1/2'), `sent=${interruptedDream.sent.length}`)
} finally {
  for (const ws of cleanup) { try { M.getDb(ws, dir).close?.() } catch {} }
  try { rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 }) } catch {}
}
console.log('---')
console.log(`probe-goal-yield: ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
