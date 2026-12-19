import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { settleReflect, writeReflectPending, readReflectPending } = Meow
const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)

let pass = 0
let fail = 0
const ok = (cond, name, extra = '') => {
  if (cond) { pass += 1; console.log(`PASS  ${name}${extra ? `  ${extra}` : ''}`) }
  else { fail += 1; console.log(`FAIL  ${name}${extra ? `  ${extra}` : ''}`) }
}

const box = mkdtempSync(join(tmpdir(), 'p153-'))
const ws = join(box, 'ws')
const dir = '.dsh-meow'
mkdirSync(join(ws, dir), { recursive: true })
const ledgerFile = join(ws, dir, 'incident-ledger.jsonl')
const ledgerRows = () => {
  if (!existsSync(ledgerFile)) return []
  return readFileSync(ledgerFile, 'utf8').split('\n').filter((l) => l.trim() !== '').map((l) => JSON.parse(l))
}

// B10a 卡上要带 session / turn / plan
writeReflectPending(ws, dir, { kinds: ['tool-error', 'repeat'], worstTool: 'bash' }, 'sess-A', 3)
const card = readReflectPending(ws, dir)
ok(card?.session === 'sess-A' && card?.turn === 3, 'B10a 待验卡记住是哪个窗口、第几轮', JSON.stringify({ session: card?.session, turn: card?.turn }))
ok(Array.isArray(card?.plan) && card.plan.includes('tool-error'), 'B10a2 待验卡记住要验哪些项', JSON.stringify(card?.plan))

// B10b 别的窗口不替它结账
const foreign = settleReflect(ws, dir, { session: 'sess-B', turn: 9, writes: 5, writesOk: 5, writesFailed: 0 })
ok(foreign?.foreign === true, 'B10b 别的窗口的卡不替它结账', JSON.stringify(foreign))
ok(readReflectPending(ws, dir)?.session === 'sess-A', 'B10b2 卡还在，等它的主人来结')

// B10c 同一个窗口但写入全失败 → 不能算「跟进了」
const bad = settleReflect(ws, dir, { session: 'sess-A', turn: 4, writes: 2, writesOk: 0, writesFailed: 2 })
ok(bad?.ok === false && bad?.why === 'writes-failed', 'B10c 两次记忆调用都失败，判成写失败', JSON.stringify(bad))
const rows1 = ledgerRows()
const last1 = rows1[rows1.length - 1]
ok(last1?.kinds?.includes('no-followup') && last1?.why === 'writes-failed', 'B10c2 账本记的是「写失败」而不是含糊一句', JSON.stringify(last1))
ok(readReflectPending(ws, dir) === void 0, 'B10c3 结完账卡就撤掉')

// B10d 真写进去 → 成功，不再记账
const n0 = ledgerRows().length
writeReflectPending(ws, dir, { kinds: ['tool-error'], worstTool: 'bash' }, 'sess-A', 5)
const good = settleReflect(ws, dir, { session: 'sess-A', turn: 6, writes: 1, writesOk: 1, writesFailed: 0 })
ok(good?.ok === true, 'B10d 写成功了就判成功', JSON.stringify(good))
ok(ledgerRows().length === n0, 'B10d2 成功不记 no-followup')

// B10e 过期的卡说「过期」，不冒充「无需写」
writeReflectPending(ws, dir, { kinds: ['turn-error'], worstTool: 'x' }, 'sess-A', 7, Date.now() - 25 * 60 * 60 * 1000)
const old = settleReflect(ws, dir, { session: 'sess-A', turn: 8, writes: 0, writesOk: 0, writesFailed: 0 })
ok(old?.expired === true && old?.ok === void 0, 'B10e 超过 24 小时的卡判过期', JSON.stringify(old))
ok(ledgerRows().length === n0, 'B10e2 过期不记 no-followup（没结论就不栽赃）')

// B10f 老版本写的卡（没有 session）仍能被本窗口结账
writeFileSync(join(ws, dir, 'reflect-pending.json'), JSON.stringify({ t: Date.now(), kinds: ['old'], tool: 'bash' }))
const legacy = settleReflect(ws, dir, { session: 'sess-A', turn: 9, writes: 1, writesOk: 1, writesFailed: 0 })
ok(legacy?.ok === true, 'B10f 老卡没有 session 也能结账', JSON.stringify(legacy))

// B10g 一个字没写 ≠ 写失败
writeReflectPending(ws, dir, { kinds: ['turn-error'] }, 'sess-A', 10)
const none = settleReflect(ws, dir, { session: 'sess-A', turn: 11, writes: 0, writesOk: 0, writesFailed: 0 })
ok(none?.ok === false && none?.why === 'no-write', 'B10g 一次都没调用判成没写', JSON.stringify(none))

// [issue #2 B10] 反思轮自己回「无需记忆」= 有结论地不写，不是「没跟进」
const n2 = ledgerRows().length
writeReflectPending(ws, dir, { kinds: ['tool-error'] }, 'sess-A', 12)
const na = settleReflect(ws, dir, { session: 'sess-A', turn: 13, writes: 0, writesOk: 0, writesFailed: 0, noNeed: true })
ok(na?.ok === true && na?.na === true && na?.why === 'no-need', 'B10h 反思轮明确说「无需记忆」判有结论，不算没跟进', JSON.stringify(na))
ok(ledgerRows().length === n2, 'B10h2 无需记忆不记 no-followup')

// 部分成功：写进去一条、也失败一条——算跟进过，但要把失败那半说清
writeReflectPending(ws, dir, { kinds: ['tool-error'] }, 'sess-A', 14)
const part = settleReflect(ws, dir, { session: 'sess-A', turn: 15, writes: 2, writesOk: 1, writesFailed: 1 })
ok(part?.ok === true && part?.partial === true, 'B10i 一成一败算部分成功，不冒充全成功', JSON.stringify(part))
ok(ledgerRows().length === n2, 'B10i2 部分成功也不记 no-followup')

// 无需记忆只在「一条都没写成」时成立：真写进去了就不该拿它当挡箭牌
writeReflectPending(ws, dir, { kinds: ['tool-error'] }, 'sess-A', 16)
const naOver = settleReflect(ws, dir, { session: 'sess-A', turn: 17, writes: 1, writesOk: 1, writesFailed: 0, noNeed: true })
ok(naOver?.ok === true && naOver?.na === void 0 && naOver?.partial === false, 'B10j 真写了就不按「无需记忆」算', JSON.stringify(naOver))

// P616：成功的流程也要验收为可复用 lesson，不能写了一条 project/fact 就算完成。
{
  const ev = (type, data) => ({ type, data })
  const call = (id, name, args) => ev('assistant/message', { message: { content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] } })
  const result = (id, text, isError = false) => ev('tool/result', { message: { toolCallId: id, isError, content: [{ type: 'text', text }] } })
  const started = ev('turn/start', {})
  const lesson = Meow.scanTurn([
    started,
    call('w1', 'memory_remember', { content: '先读失败摘要，再复测并留档。', project: 'p616', level: 'lesson' }),
    result('w1', '✅ 记忆已写入（lesson，id=l616）。'),
    call('w2', 'memory_update', { id: 'l616', content: '先读失败摘要，再复测并留档；发布后再核对版本。' }),
    result('w2', '✅ 已更新（lesson 0l616）：content。'),
  ])
  ok(lesson.memoryWritesOk === 2 && lesson.memoryLessonWritesOk === 2, 'P616a 新建和更新 lesson 的成功回执都计入可复用教训', JSON.stringify({ ok: lesson.memoryWritesOk, lessons: lesson.memoryLessonWritesOk }))
  const factOnly = Meow.scanTurn([
    started,
    call('w3', 'memory_remember', { content: '已上传新版本。', project: 'p616', level: 'fact' }),
    result('w3', '✅ 记忆已写入（fact，id=f616）。'),
    call('w4', 'memory_update', { id: 'f616', keywords: ['发布'] }),
    result('w4', '✅ 已更新（fact 0f616）：keywords。'),
  ])
  ok(factOnly.memoryWritesOk === 2 && factOnly.memoryLessonWritesOk === 0, 'P616b 只写项目事实不算成功流程已沉淀', JSON.stringify({ ok: factOnly.memoryWritesOk, lessons: factOnly.memoryLessonWritesOk }))
  const failed = Meow.scanTurn([
    started,
    call('w5', 'memory_remember', { content: '可复用流程。', project: 'p616', level: 'lesson' }),
    result('w5', '数据库被锁', true),
  ])
  ok(failed.memoryWritesOk === 0 && failed.memoryLessonWritesOk === 0, 'P616c 失败的 lesson 写入不算验收通过', JSON.stringify({ ok: failed.memoryWritesOk, lessons: failed.memoryLessonWritesOk }))

  const shellOk = (id) => result(id, 'done\n[exit code: 0]')
  const editArgs = { file_path: 'a.js', content: 'x' }
  const flow = Meow.scanTurn([
    started,
    call('a1', 'edit', editArgs), result('a1', 'ok'),
    call('a2', 'pwsh', { command: 'node tools/probe.mjs' }), shellOk('a2'),
    call('a3', 'pwsh', { command: 'node verify.mjs' }), shellOk('a3'),
    call('a4', 'read', { file_path: 'a.js' }), result('a4', 'contents'),
  ])
  ok(flow.exitOk === 2 && flow.memoryNonMemoryOk === 4 && Meow.successRunbookNeeded(flow) === true, 'P616d 多步改动执行并用成功命令复核，触发成功流程沉淀', JSON.stringify({ exitOk: flow.exitOk, okTools: flow.memoryNonMemoryOk }))
  const readOnly = Meow.scanTurn([started, call('r1', 'read', { file_path: 'a.js' }), result('r1', 'contents')])
  ok(Meow.successRunbookNeeded(readOnly) === false, 'P616e 只有普通读取，不硬触发流程教训')
  const failedTail = Meow.scanTurn([started, call('a1', 'edit', editArgs), result('a1', 'ok'), call('a2', 'pwsh', { command: 'node verify.mjs' }), result('a2', 'failed\n[exit code: 1]')])
  ok(Meow.successRunbookNeeded(failedTail) === false, 'P616f 最后只有失败命令，不冒充已验证成功', JSON.stringify({ exitOk: failedTail.exitOk, okTools: failedTail.memoryNonMemoryOk }))

  const lines = Meow.successRunbookLines({ exitOk: 2, memoryNonMemoryOk: 3 }).join('\n')
  ok(/成功流程必记/.test(lines) && /lesson/.test(lines) && /适用条件/.test(lines) && /成功判据/.test(lines) && /2 次成功命令/.test(lines), 'P616g 成功流程提示带证据计数、适用条件、顺序和成功判据', lines.slice(0, 180))

  writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }, 'sess-A', 20)
  ok(readReflectPending(ws, dir)?.requireLesson === true, 'P616h 待验卡持久记住本轮必须产出教训')
  const n3 = ledgerRows().length
  const paperOnly = settleReflect(ws, dir, { session: 'sess-A', turn: 21, writes: 1, writesOk: 1, lessonWritesOk: 0 })
  const gap = ledgerRows()[ledgerRows().length - 1]
  ok(paperOnly?.ok === false && paperOnly?.why === 'lesson-missing' && paperOnly?.writesOk === 1, 'P616i 只写事实/项目流水账，不算成功流程已跟记', JSON.stringify(paperOnly))
  ok(ledgerRows().length === n3 + 1 && gap?.why === 'lesson-missing' && gap?.kinds.includes('no-followup'), 'P616j 账本明确记 lesson-missing，不是笼统没写', JSON.stringify(gap))

  writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }, 'sess-A', 22)
  const lessonOk = settleReflect(ws, dir, { session: 'sess-A', turn: 23, writes: 1, writesOk: 1, lessonWritesOk: 1 })
  ok(lessonOk?.ok === true && lessonOk?.lessonWritesOk === 1 && ledgerRows().length === n3 + 1, 'P616k 真写成 lesson 才验收通过，不再记欠账', JSON.stringify(lessonOk))

  writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }, 'sess-A', 24)
  const naGap = settleReflect(ws, dir, { session: 'sess-A', turn: 25, writes: 0, writesOk: 0, lessonWritesOk: 0, noNeed: true })
  ok(naGap?.ok === false && naGap?.why === 'lesson-missing', 'P616l 有成功流程证据时，「无需记忆」不能跳过必交的流程教训', JSON.stringify(naGap))

  const wordsOnly = Meow.scanTurn([
    started,
    call('w6', 'memory_remember', { content: '新教训正文。', project: 'p616', level: 'lesson' }),
    result('w6', '✅ 已合并到已有条目（lesson，id=l616）。'),
    call('w7', 'memory_update', { id: 'l616', importance: 4 }),
    result('w7', '✅ 已更新（lesson 0l616）：importance。'),
    call('w8', 'memory_update', { id: 'l616', status: 'stale' }),
    result('w8', '✅ 已更新（lesson 0l616）：status。'),
  ])
  ok(wordsOnly.memoryLessonWritesOk === 1, 'P616m 合并进已有 lesson 计正文沉淀；只改重要度/归档不算补了教训', JSON.stringify({ lessons: wordsOnly.memoryLessonWritesOk }))
  const metadataGap = (() => {
    writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }, 'sess-A', 26)
    return settleReflect(ws, dir, { session: 'sess-A', turn: 27, writes: 2, writesOk: 2, lessonWritesOk: wordsOnly.memoryLessonWritesOk - 1 })
  })()
  ok(metadataGap?.ok === false && metadataGap?.why === 'lesson-missing', 'P616n 只改 lesson 元数据不能冒充流程正文已跟进', JSON.stringify(metadataGap))

  // P624：只有“必记”的催促不够；从真实成功事件给出有序、有限、脱敏的证据卡，失败动作不能混进来。
  const originSteps = flow?.runbookSteps
  ok(
    Array.isArray(originSteps) && originSteps.length === 4 && originSteps.map((s) => s.tool).join(',') === 'edit,pwsh,pwsh,read',
    'P624a 成功流程证据按真实成功事件的顺序记录，不把记忆工具或失败调用算成步骤',
    JSON.stringify(originSteps),
  )
  ok(
    typeof originSteps?.[0]?.detail === 'string' && originSteps[0].detail.includes('file_path=a.js') && !originSteps[0].detail.includes('content='),
    'P624b 文件动作保留可定位目标的参数，不把整份改写正文塞回反思报文',
    JSON.stringify(originSteps?.[0]),
  )
  const genericOkFlow = Meow.scanTurn([
    started,
    call('g1', 'fixture_external_tool', { content: 'GENERIC-BODY-MUST-NOT-APPEAR', token: 'GENERIC-ARG-MUST-NOT-APPEAR' }), result('g1', 'ok'),
  ])
  const genericOkText = JSON.stringify(genericOkFlow.runbookSteps ?? [])
  ok(
    genericOkFlow.runbookSteps?.length === 1 && genericOkFlow.runbookSteps[0].detail.includes('未提供可显示定位参数') && !genericOkText.includes('GENERIC-'),
    'P624h 未知非命令工具没有定位白名单参数时只记工具名与成功，不把任意正文、令牌参数当摘要',
    genericOkText,
  )
  const fixtureGhToken = ['ghp', '0123456789abcdefghijklmnopqrstuvwxyz'].join('_')
  const evidenceFlow = Meow.scanTurn([
    started,
    call('e1', 'edit', { file_path: 'C:/fixture/demo.mjs', content: 'BODY-MUST-NOT-APPEAR' }), result('e1', 'ok'),
    call('e2', 'pwsh', { command: 'node tools/probe.mjs --secret FAILURE-ONLY-VALUE' }), result('e2', 'AssertionError: failed fixture\n[exit code: 1]'),
    call('e3', 'pwsh', { command: `$env:GITHUB_TOKEN = '${fixtureGhToken}'; node tools/probe.mjs` }), result('e3', '3 passed\nALL PASS — fixture\nAuthorization: Bearer fakeBearerSecret9876543210\n[exit code: 0]'),
    call('e4', 'read', { file_path: 'C:/fixture/result.log' }), result('e4', 'ALL PASS fixture'),
    call('e5', 'pwsh', { command: 'node verify.mjs' }), result('e5', 'ALL PASS verification\n[exit code: 0]'),
  ])
  const evidenceText = JSON.stringify(evidenceFlow.runbookSteps ?? [])
  ok(
    evidenceFlow.runbookSteps?.map((s) => s.tool).join(',') === 'edit,pwsh,read,pwsh' && !evidenceText.includes('FAILURE-ONLY-VALUE') && !evidenceText.includes('AssertionError'),
    'P624c 失败尝试不进入“已验证成功步骤”，成功前后的动作顺序仍清楚',
    evidenceText.slice(0, 420),
  )
  ok(
    evidenceText.includes('[redacted]') && !evidenceText.includes('ghp_0123456789abcdefghijklmnopqrstuvwxyz') && !evidenceText.includes('fakeBearerSecret9876543210') && !evidenceText.includes('BODY-MUST-NOT-APPEAR'),
    'P624d 证据卡先脱敏并裁掉大段正文：凭据、Bearer 值、整份改写内容不回灌',
    evidenceText.slice(0, 420),
  )
  const evidenceLines = Meow.successRunbookLines(evidenceFlow).join('\n')
  ok(
    /成功流程证据/.test(evidenceLines) && /\[pwsh\]/.test(evidenceLines) && /node tools\/probe\.mjs/.test(evidenceLines) && /node verify\.mjs/.test(evidenceLines) && /ALL PASS verification/.test(evidenceLines) && evidenceLines.indexOf('node tools/probe.mjs') < evidenceLines.indexOf('node verify.mjs'),
    'P624e 触发反思时附上命令、关键参数与真实成功回显，模型不必凭压缩后的叙述补造步骤',
    evidenceLines.slice(0, 520),
  )
  const evidenceMessage = Meow.buildReflectMessage(ws, '用户: 修复并验证', dir, null, null, evidenceFlow)
  const evidenceMessageText = evidenceMessage.content.map((b) => b.text ?? '').join('\n')
  ok(
    evidenceMessageText.includes('【成功流程证据】') && evidenceMessageText.includes('node verify.mjs') && evidenceMessageText.includes('ALL PASS verification') && !evidenceMessageText.includes('fakeBearerSecret9876543210'),
    'P624f 实际反思消息包含同一份脱敏证据卡，而不只是计数器',
    evidenceMessageText.slice(-650),
  )
  const manyEvents = [started]
  for (let i = 0; i < 24; i += 1) {
    manyEvents.push(call(`m${i}`, 'pwsh', { command: `node step-${i}.mjs` }), result(`m${i}`, `ok-${i}\n[exit code: 0]`))
  }
  const manyFlow = Meow.scanTurn(manyEvents)
  const manySteps = manyFlow.runbookSteps ?? []
  const manyText = JSON.stringify(manySteps)
  ok(
    manySteps.length === 16 && manySteps.some((s) => s.omitted > 0) && manyText.includes('step-0.mjs') && manyText.includes('step-23.mjs') && !manyText.includes('step-10.mjs'),
    'P624g 证据有硬上限：保留开头与最近验收，中间明示省略数量，不把整轮工具日志灌进上下文',
    JSON.stringify({ length: manySteps.length, omitted: manySteps.find((s) => s.omitted > 0)?.omitted }),
  )

  // P627：反思证据脱敏须覆盖通用环境变量、命令行开关、驼峰键和 URL 用户信息，常规命令保持可读。
  const fixtureApiToken = ['p627', 'api', 'token', 'fixture'].join('_')
  const fixtureAwsSecret = ['p627', 'aws', 'secret', 'fixture'].join('_')
  const fixtureCliToken = ['p627', 'cli', 'token', 'fixture'].join('_')
  const fixtureCliPassword = ['p627', 'cli', 'password', 'fixture'].join('_')
  const fixtureClientSecret = ['p627', 'client', 'secret', 'fixture'].join('_')
  const fixtureCamelToken = ['p627', 'camel', 'token', 'fixture'].join('_')
  const fixtureUrlPass = ['p627', 'url', 'password', 'fixture'].join('_')
  const commonCredFlow = Meow.scanTurn([
    started,
    call('c1', 'pwsh', { command: `export API_TOKEN='${fixtureApiToken}'; export AWS_SECRET_ACCESS_KEY=${fixtureAwsSecret}; tool login --token '${fixtureCliToken}' --password=${fixtureCliPassword} --client-secret "${fixtureClientSecret}" --accessToken "${fixtureCamelToken}"; node verify.mjs` }),
    result('c1', `refreshToken=${fixtureCamelToken}\nALL PASS verification\n[exit code: 0]`),
  ])
  const commonCredText = JSON.stringify(commonCredFlow.runbookSteps ?? [])
  ok(
    commonCredText.includes('[redacted]') && commonCredText.includes('node verify.mjs') && ![fixtureApiToken, fixtureAwsSecret, fixtureCliToken, fixtureCliPassword, fixtureClientSecret, fixtureCamelToken].some((v) => commonCredText.includes(v)),
    'P627a 成功证据脱敏覆盖通用环境变量、命令行开关、蛇形/驼峰凭据键及成功回显中的密钥值',
    commonCredText.slice(0, 900),
  )
  const urlCredFlow = Meow.scanTurn([
    started,
    call('c2', 'pwsh', { command: `curl 'https://fixture-user:${fixtureUrlPass}@example.invalid/api?access_token=${fixtureApiToken}&mode=smoke'` }),
    result('c2', 'HTTP 200 smoke ok\n[exit code: 0]'),
  ])
  const urlCredText = JSON.stringify(urlCredFlow.runbookSteps ?? [])
  ok(
    urlCredText.includes('[redacted]') && !urlCredText.includes(fixtureUrlPass) && !urlCredText.includes('fixture-user') && !urlCredText.includes(fixtureApiToken) && urlCredText.includes('example.invalid') && urlCredText.includes('mode=smoke'),
    'P627b URL 里的用户信息和查询令牌不进入反思证据，主机、普通查询参数与成功回显仍保留',
    urlCredText,
  )
  const benignFlow = Meow.scanTurn([
    started,
    call('c3', 'pwsh', { command: 'node tools/check-tokenizer.mjs --tokenizer parity && echo tokens-ready' }),
    result('c3', 'tokens-ready\n[exit code: 0]'),
  ])
  const benignText = JSON.stringify(benignFlow.runbookSteps ?? [])
  ok(
    benignText.includes('check-tokenizer.mjs --tokenizer parity') && benignText.includes('echo tokens-ready') && benignText.includes('tokens-ready') && !benignText.includes('[redacted]'),
    'P627c 普通 tokenizer/tokens 文案不被泛化成脱敏，正常步骤与成功回显保持可读',
    benignText,
  )

  // P625：同一工作区可同时跑多个会话，每张待验卡各有主人；新卡不许覆盖别人的欠账。
  const multiNow = Date.now()
  const multiIncidentA = { kinds: ['tool-error'], worstTool: 'memory_remember', requireLesson: true }
  const multiIncidentB = { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }
  writeReflectPending(ws, dir, multiIncidentA, 'sess-A', 40, multiNow)
  writeReflectPending(ws, dir, multiIncidentB, 'sess-B', 42, multiNow + 1)
  const cardA = readReflectPending(ws, dir, 'sess-A')
  const cardB = readReflectPending(ws, dir, 'sess-B')
  ok(
    cardA?.session === 'sess-A' && cardA?.tool === 'memory_remember' && cardA?.requireLesson === true && cardB?.session === 'sess-B' && cardB?.tool === 'pwsh' && cardB?.requireLesson === true,
    'P625a 同一工作区两个会话各自保留待验卡，后写的新卡不覆盖前一张',
    JSON.stringify({ a: cardA?.session, aTool: cardA?.tool, b: cardB?.session, bTool: cardB?.tool }),
  )
  const settledA = settleReflect(ws, dir, { session: 'sess-A', turn: 41, writes: 2, writesOk: 2, writesFailed: 0, lessonWritesOk: 1 }, multiNow + 2)
  ok(
    settledA?.ok === true && settledA?.foreign !== true && JSON.stringify(settledA?.kinds) === '["tool-error"]' && settledA?.lessonWritesOk === 1,
    'P625b 甲会话按自己的卡结账，不被乙会话的新事故误判成 foreign 或错记欠账',
    JSON.stringify(settledA),
  )
  ok(
    readReflectPending(ws, dir, 'sess-B')?.session === 'sess-B' && readReflectPending(ws, dir, 'sess-A') === undefined,
    'P625c 甲结清只移除自己的卡，乙的待验责任原样保留',
    JSON.stringify({ a: readReflectPending(ws, dir, 'sess-A')?.session, b: readReflectPending(ws, dir, 'sess-B')?.session }),
  )
  const settledB = settleReflect(ws, dir, { session: 'sess-B', turn: 43, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 1 }, multiNow + 3)
  ok(
    settledB?.ok === true && JSON.stringify(settledB?.kinds) === '["cmd-stuck"]' && readReflectPending(ws, dir, 'sess-B') === undefined,
    'P625d 乙会话随后也按自己的卡独立结清，两张卡生命周期互不污染',
    JSON.stringify(settledB),
  )
  writeReflectPending(ws, dir, multiIncidentA, 'sess-A', 44, multiNow + 4)
  const foreignB = settleReflect(ws, dir, { session: 'sess-B', turn: 45, writes: 5, writesOk: 5, writesFailed: 0, lessonWritesOk: 1 }, multiNow + 5)
  ok(
    foreignB?.foreign === true && foreignB?.ok === undefined && readReflectPending(ws, dir, 'sess-A')?.session === 'sess-A',
    'P625e 别的会话仍不能代结账；乙的写入不消耗甲的待验卡',
    JSON.stringify(foreignB),
  )
  writeReflectPending(ws, dir, multiIncidentA, 'sess-A', 46, multiNow + 6 - 25 * 60 * 60 * 1000)
  writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh' }, 'sess-B', 47, multiNow + 6)
  const expiredA = settleReflect(ws, dir, { session: 'sess-A', turn: 48, writes: 0 }, multiNow + 6)
  ok(
    expiredA?.expired === true && readReflectPending(ws, dir, 'sess-B')?.session === 'sess-B',
    'P625f 清理过期的甲卡时不误伤乙的新卡，过期只归过期卡的主人',
    JSON.stringify({ expired: expiredA?.expired, b: readReflectPending(ws, dir, 'sess-B')?.session }),
  )
  settleReflect(ws, dir, { session: 'sess-B', turn: 49, writes: 1, writesOk: 1, writesFailed: 0 }, multiNow + 7)
  writeFileSync(join(ws, dir, 'reflect-pending.json'), JSON.stringify({ t: multiNow + 8, kinds: ['turn-error'], tool: 'legacy', session: 'sess-legacy', requireLesson: true }))
  const legacy625 = settleReflect(ws, dir, { session: 'sess-legacy', turn: 50, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 1 }, multiNow + 9)
  let legacy625Remain = false
  try { readFileSync(join(ws, dir, 'reflect-pending.json')); legacy625Remain = true } catch {}
  ok(
    legacy625?.ok === true && JSON.stringify(legacy625?.kinds) === '["turn-error"]' && !legacy625Remain && readReflectPending(ws, dir) === undefined,
    'P625g 旧版遗留的未分会话卡仍可正常读取和结清，迁入多会话后不留旧文件回魂',
    JSON.stringify({ settled: legacy625?.ok, kinds: legacy625?.kinds, legacy625Remain }),
  )
  // P626：命名卡结清不能顺带移除另一张真正无主的旧格式卡；但本人确实抽到无主卡时仍要正常结清。
  const compatWs = join(box, 'p626-ws')
  mkdirSync(join(compatWs, dir), { recursive: true })
  const compatNow = Date.now()
  writeReflectPending(compatWs, dir, { kinds: ['tool-error'], worstTool: 'memory_remember', requireLesson: true }, '', 51, compatNow)
  writeReflectPending(compatWs, dir, multiIncidentB, 'sess-A', 52, compatNow + 1)
  const ownSettled = settleReflect(compatWs, dir, { session: 'sess-A', turn: 53, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 1 }, compatNow + 2)
  let unownedRemain = false
  try { const raw = JSON.parse(readFileSync(join(compatWs, dir, 'reflect-pending.json'), 'utf8')); unownedRemain = raw.session === '' && raw.kinds?.[0] === 'tool-error' } catch {}
  ok(ownSettled?.ok === true && JSON.stringify(ownSettled?.kinds) === '["cmd-stuck"]' && unownedRemain && readReflectPending(compatWs, dir, 'sess-A')?.session === '', 'P626a 甲结清自己的命名卡，只移除甲的责任，无主旧卡原样保留', JSON.stringify({ settled: ownSettled?.ok, kinds: ownSettled?.kinds, unownedRemain }))
  writeReflectPending(compatWs, dir, { kinds: ['turn-error'], worstTool: 'legacy', requireLesson: true }, '', 54, compatNow + 3)
  const adopted = settleReflect(compatWs, dir, { session: 'sess-A', turn: 55, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 1 }, compatNow + 4)
  let adoptedRemain = true
  try { readFileSync(join(compatWs, dir, 'reflect-pending.json')) } catch { adoptedRemain = false }
  ok(adopted?.ok === true && JSON.stringify(adopted?.kinds) === '["turn-error"]' && !adoptedRemain && readReflectPending(compatWs, dir, 'sess-A') === undefined, 'P626b 没有自己命名卡时仍可结清抽中的无主旧卡，不留下回魂文件', JSON.stringify({ settled: adopted?.ok, kinds: adopted?.kinds, adoptedRemain }))
  writeReflectPending(compatWs, dir, { kinds: ['retry-storm'], worstTool: 'pwsh' }, '', 56, compatNow + 5)
  writeReflectPending(compatWs, dir, multiIncidentA, 'sess-A', 57, compatNow + 5 - 25 * 60 * 60 * 1000)
  const expiredOwn = settleReflect(compatWs, dir, { session: 'sess-A', turn: 58, writes: 0 }, compatNow + 6)
  let expiredUnownedRemain = false
  try { expiredUnownedRemain = JSON.parse(readFileSync(join(compatWs, dir, 'reflect-pending.json'), 'utf8')).kinds?.[0] === 'retry-storm' } catch {}
  ok(expiredOwn?.expired === true && expiredUnownedRemain && readReflectPending(compatWs, dir, 'sess-A')?.session === '', 'P626c 清理甲自己的过期卡也不误删无主旧卡', JSON.stringify({ expired: expiredOwn?.expired, expiredUnownedRemain }))
  const anonymousWs = join(box, 'p626-anonymous-ws')
  mkdirSync(join(anonymousWs, dir), { recursive: true })
  writeReflectPending(anonymousWs, dir, multiIncidentB, 'sess-B', 60, compatNow + 7)
  const anonymousTry = settleReflect(anonymousWs, dir, { turn: 61, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 0 }, compatNow + 8)
  ok(anonymousTry?.foreign === true && anonymousTry?.ok === undefined && readReflectPending(anonymousWs, dir, 'sess-B')?.session === 'sess-B', 'P626d 没有会话身份的结账不能冒领最近一张有主命名卡', JSON.stringify({ result: anonymousTry, bRemains: readReflectPending(anonymousWs, dir, 'sess-B')?.session }))
  const mixedWs = join(box, 'p626-mixed-ws')
  mkdirSync(join(mixedWs, dir), { recursive: true })
  writeReflectPending(mixedWs, dir, { kinds: ['turn-error'], worstTool: 'legacy', requireLesson: true }, '', 62, compatNow + 9)
  writeReflectPending(mixedWs, dir, multiIncidentB, 'sess-B', 63, compatNow + 10)
  const mixedTry = settleReflect(mixedWs, dir, { turn: 64, writes: 1, writesOk: 1, writesFailed: 0, lessonWritesOk: 1 }, compatNow + 11)
  let ownerCardRemains = false
  try { ownerCardRemains = JSON.parse(readFileSync(join(mixedWs, dir, 'reflect-pending.json'), 'utf8')).kinds?.[0] === 'turn-error' } catch {}
  ok(mixedTry?.ok === true && JSON.stringify(mixedTry?.kinds) === '["turn-error"]' && readReflectPending(mixedWs, dir, 'sess-B')?.session === 'sess-B' && !ownerCardRemains, 'P626e 无会话旧卡与较新的有主卡并存时，各自按归属结清，不由时间戳决定冒领', JSON.stringify({ result: mixedTry, ownerCardRemains, bRemains: readReflectPending(mixedWs, dir, 'sess-B')?.session }))
}

// [P621] 验收看轮末真实存活的 lesson，不把刚写的教训随即归档、或给已归档条目补正文，算成可复用产出。
{
  const lessonHome = join(box, 'p621-home')
  const lessonWs = join(box, 'p621-ws')
  mkdirSync(lessonHome, { recursive: true })
  mkdirSync(lessonWs, { recursive: true })
  const eng = await createMacroEngine({ homeDir: lessonHome, projectDir: dir, meow: { autoMigrate: false, autoSupersede: 'off', consolidate: 'off' } })
  try {
    await eng.trust(lessonWs)
    const db = Meow.getDb(lessonWs, dir)
    const run = (name, args) => eng.call(name, args, { cwd: lessonWs, agentId: 'A', sessionId: 'p621' })
    const finalStatus = (id) => db.p('SELECT status FROM lesson WHERE id = ?').get(id)?.status
    const transcript = (steps) => {
      const list = [{ type: 'turn/start', data: {} }]
      for (const [id, name, args, receipt] of steps) {
        list.push({ type: 'assistant/message', data: { message: { content: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }] } } })
        list.push({ type: 'tool/result', data: { message: { toolCallId: id, isError: false, content: [{ type: 'text', text: String(receipt?.text ?? '') }] } } })
      }
      return list
    }
    const newLesson = async (project, stepId, content) => {
      const args = { content, level: 'lesson', project, keywords: ['教训','步骤','验收',project], importance: 3 }
      const receipt = await run('memory_remember', args)
      const id = /id=([^）]+)/.exec(String(receipt?.text ?? ''))?.[1]
      return { id, args, receipt, step: [stepId, 'memory_remember', args, receipt] }
    }
    const revise = async (id, content, status) => {
      const args = { id, content, ...(status ? { status } : {}) }
      return { args, receipt: await run('memory_update', args) }
    }
    const okA = await newLesson('p621-active', 'a1', 'P621 正向控制：先执行定向探针，再核对标准退出码；确认全部断言通过之后，才整理临时验证目录。')
    const a = Meow.scanTurn(transcript([okA.step]), db)
    ok(finalStatus(okA.id) === 'active' && a.memoryLessonWritesOk === 1, 'P621a 真实新建且仍 active 的 lesson 计入验收', JSON.stringify({ status: finalStatus(okA.id), lessons: a.memoryLessonWritesOk }))

    const stale = await newLesson('p621-stale', 'b1', '发布前应当逐项核对 Homebrew 的四个校验值。如果镜像摘要与 GitHub Release 资产对不上，先停下查明差异来源，不要覆盖现有标签或重发同版本。')
    const staleUpdate = await revise(stale.id, stale.args.content + ' 验收时逐项对照，不以旧清单为准。', 'stale')
    const b = Meow.scanTurn(transcript([stale.step, ['b2', 'memory_update', staleUpdate.args, staleUpdate.receipt]]), db)
    ok(finalStatus(stale.id) === 'stale' && /content \/ status/.test(staleUpdate.receipt.text) && b.memoryLessonWritesOk === 0, 'P621b 同轮改正文又标 stale，实际已下线不算写好', JSON.stringify({ status: finalStatus(stale.id), lessons: b.memoryLessonWritesOk }))

    const archived = await newLesson('p621-archive', 'c1', '处理 SQLite 锁冲突时，先确认连接是否仍然打开，再检查事务深度。回滚失败后应停止提交，防止半批数据被误当成完整成功结果。')
    const archivedUpdate = await revise(archived.id, archived.args.content + ' 恢复前重新确认事务层级。', 'archived')
    const c = Meow.scanTurn(transcript([archived.step, ['c2', 'memory_update', archivedUpdate.args, archivedUpdate.receipt]]), db)
    ok(finalStatus(archived.id) === 'archived' && /content \/ status/.test(archivedUpdate.receipt.text) && c.memoryLessonWritesOk === 0, 'P621c 同轮改正文又归档，不算留下可复用教训', JSON.stringify({ status: finalStatus(archived.id), lessons: c.memoryLessonWritesOk }))

    const beforeArchive = await newLesson('p621-old-archive', 'd1', '排查隐私泄露回归时，建立甲乙两个独立执行者；乙的公开条目不应因为甲写入私密摘要而改变正文，归属检查必须读实际数据库。')
    const retireArgs = { id: beforeArchive.id, status: 'archived' }
    const retireReceipt = await run('memory_update', retireArgs)
    const lateRevision = await revise(beforeArchive.id, beforeArchive.args.content + ' 对照端要读到真实变化。')
    const d = Meow.scanTurn(transcript([beforeArchive.step, ['d2', 'memory_update', retireArgs, retireReceipt], ['d3', 'memory_update', lateRevision.args, lateRevision.receipt]]), db)
    ok(finalStatus(beforeArchive.id) === 'archived' && /✅ 已更新（lesson/.test(lateRevision.receipt.text) && d.memoryLessonWritesOk === 0, 'P621d 给已归档 lesson 补正文但没恢复 active，仍不算活教训', JSON.stringify({ status: finalStatus(beforeArchive.id), lessons: d.memoryLessonWritesOk }))

    const keep = await newLesson('p621-keep', 'e1', '渲染长图若边缘裁切，先量画布实际高度和内边距，再看字体行高是否挤压卡片。修正后重新截取中英文两版并逐张目检。')
    const drop = await newLesson('p621-drop', 'e2', 'npm 发布出现 E409 时，先查看流水线日志和 registry 的 dist-tags。包若已经进入异步处理就等待它收敛，不要为了消除报错再次上传同一个版本。')
    const dropUpdate = await revise(drop.id, drop.args.content + ' 以线上元数据为最终准。', 'archived')
    const e = Meow.scanTurn(transcript([keep.step, drop.step, ['e3', 'memory_update', dropUpdate.args, dropUpdate.receipt]]), db)
    ok(finalStatus(keep.id) === 'active' && finalStatus(drop.id) === 'archived' && e.memoryLessonWritesOk === 1, 'P621e 同轮一活一归档，只计仍可用的那条', JSON.stringify({ keep: finalStatus(keep.id), drop: finalStatus(drop.id), lessons: e.memoryLessonWritesOk }))

    const trailing = await newLesson('p621-trailing', 'f1', 'PowerShell 日志重定向若混入 NativeCommandError，核实进程真实退出码再判定。工具失败与测试预期为红应分开记账，不能用管道吞掉失败。')
    const activeEdit = await revise(trailing.id, trailing.args.content + ' 修复后必须重跑同一探针。')
    const trailingRetire = { id: trailing.id, status: 'archived' }
    const trailingRetireReceipt = await run('memory_update', trailingRetire)
    const f = Meow.scanTurn(transcript([trailing.step, ['f2', 'memory_update', activeEdit.args, activeEdit.receipt], ['f3', 'memory_update', trailingRetire, trailingRetireReceipt]]), db)
    ok(finalStatus(trailing.id) === 'archived' && f.memoryLessonWritesOk === 0, 'P621f 先写 active 再在轮末归档，最终无活教训不通过', JSON.stringify({ status: finalStatus(trailing.id), lessons: f.memoryLessonWritesOk }))

    // [P622] PTC 的 tool/ptc-dispatch 是自带 isError/content 的结算事件，和 tool/result 同一口径，不能一出现就当成成功。
    const ptc = (name, text, isError = false) => ({ type: 'tool/ptc-dispatch', data: { rootCallId: 'run622', parentCallId: 'run622', subCallId: 'run622:ptc:1', name, arguments: {}, isError, content: [{ type: 'text', text: String(text) }] } })
    const ptcStarted = { type: 'turn/start', data: {} }
    const tcFail = Meow.scanTurn([ptcStarted, ptc('memory_remember', 'Error: database is locked', true)])
    ok(tcFail.memoryWrites === 1 && tcFail.memoryWriteFails === 1 && tcFail.memoryWritesOk === 0 && tcFail.memoryErrors === 1 && tcFail.toolErrors === 1, 'P622a PTC 内失败的记忆写入不算成功', JSON.stringify({ writes: tcFail.memoryWrites, failed: tcFail.memoryWriteFails, ok: tcFail.memoryWritesOk, memoryErrors: tcFail.memoryErrors, toolErrors: tcFail.toolErrors }))

    writeReflectPending(ws, dir, { kinds: ['memory-error'], worstTool: 'memory_remember', requireLesson: true }, 'sess-A', 30)
    const tcBadSettle = settleReflect(ws, dir, { session: 'sess-A', turn: 31, writes: tcFail.memoryWrites, writesOk: tcFail.memoryWritesOk, writesFailed: tcFail.memoryWriteFails, lessonWritesOk: tcFail.memoryLessonWritesOk })
    ok(tcBadSettle?.ok === false && tcBadSettle?.why === 'writes-failed' && tcBadSettle?.writesOk === 0 && tcBadSettle?.writesFailed === 1, 'P622b PTC 写入全失败时反思结账不冒充一成一败', JSON.stringify(tcBadSettle))

    const tcLesson = await newLesson('p622-live', 'tc1', 'PTC 内的记忆写入要先读取真实结算内容，再核对最终有效的教训；不能只凭派发事件出现就记成功。')
    const tcGood = Meow.scanTurn([ptcStarted, ptc('memory_remember', tcLesson.receipt.text)], db)
    ok(tcGood.memoryWrites === 1 && tcGood.memoryWritesOk === 1 && tcGood.memoryLessonWritesOk === 1 && tcGood.toolErrors === 0 && finalStatus(tcLesson.id) === 'active', 'P622c PTC 内新建并存活于库中的 lesson 才计有效沉淀', JSON.stringify({ writes: tcGood.memoryWrites, ok: tcGood.memoryWritesOk, lessons: tcGood.memoryLessonWritesOk, errors: tcGood.toolErrors, status: finalStatus(tcLesson.id) }))

    writeReflectPending(ws, dir, { kinds: ['cmd-stuck'], worstTool: 'pwsh', requireLesson: true }, 'sess-A', 32)
    const tcGoodSettle = settleReflect(ws, dir, { session: 'sess-A', turn: 33, writes: tcGood.memoryWrites, writesOk: tcGood.memoryWritesOk, writesFailed: tcGood.memoryWriteFails, lessonWritesOk: tcGood.memoryLessonWritesOk })
    ok(tcGoodSettle?.ok === true && tcGoodSettle?.lessonWritesOk === 1 && tcGoodSettle?.partial === false, 'P622d PTC 内真实写好 lesson 后反思才验收通过', JSON.stringify(tcGoodSettle))

    const tcMetaArgs = { id: tcLesson.id, importance: 4 }
    const tcMetaReceipt = await run('memory_update', tcMetaArgs)
    const tcMeta = Meow.scanTurn([ptcStarted, ptc('memory_update', tcMetaReceipt.text)], db)
    ok(tcMeta.memoryWritesOk === 1 && tcMeta.memoryLessonWritesOk === 0, 'P622e PTC 内只改 lesson 重要度不算补写教训正文', JSON.stringify({ ok: tcMeta.memoryWritesOk, lessons: tcMeta.memoryLessonWritesOk }))

    const tcRetired = await newLesson('p622-retired', 'tc2', '发布后核对两个 npm 包的 dist-tags，再整理市场索引和发行说明；遇到异步发布时先查日志和线上标签。')
    const tcRetireEdit = await revise(tcRetired.id, tcRetired.args.content + ' 重发前先确认服务端版本状态。', 'stale')
    const tcRetire = Meow.scanTurn([ptcStarted, ptc('memory_update', tcRetireEdit.receipt.text)], db)
    ok(finalStatus(tcRetired.id) === 'stale' && tcRetire.memoryWritesOk === 1 && tcRetire.memoryLessonWritesOk === 0, 'P622f PTC 回执称改了 lesson 正文但轮末已下线，不算有效教训', JSON.stringify({ status: finalStatus(tcRetired.id), lessons: tcRetire.memoryLessonWritesOk }))

    const tcShellOk = Meow.scanTurn([ptcStarted, ptc('pwsh', 'done\n[exit code: 0]')])
    ok(tcShellOk.exitOk === 1 && tcShellOk.exitFails === 0 && tcShellOk.memoryNonMemoryOk === 1 && tcShellOk.toolErrors === 0, 'P622g PTC 内成功的命令计成功动作', JSON.stringify({ exitOk: tcShellOk.exitOk, exitFails: tcShellOk.exitFails, actions: tcShellOk.memoryNonMemoryOk }))
    const tcShellBad = Meow.scanTurn([ptcStarted, ptc('pwsh', 'failed\n[exit code: 1]')])
    ok(tcShellBad.exitOk === 0 && tcShellBad.exitFails === 1 && tcShellBad.memoryNonMemoryOk === 0 && tcShellBad.toolErrors === 0, 'P622h PTC 内非零退出不算成功动作', JSON.stringify({ exitOk: tcShellBad.exitOk, exitFails: tcShellBad.exitFails, actions: tcShellBad.memoryNonMemoryOk }))
    const tcToolBad = Meow.scanTurn([ptcStarted, ptc('read', 'ENOENT', true)])
    ok(tcToolBad.exitOk === 0 && tcToolBad.memoryNonMemoryOk === 0 && tcToolBad.toolErrors === 1, 'P622i PTC 内失败的普通工具不冒充成功', JSON.stringify({ okTools: tcToolBad.memoryNonMemoryOk, errors: tcToolBad.toolErrors }))
    const tcFlow = Meow.scanTurn([ptcStarted, ptc('edit', 'updated'), ptc('pwsh', 'first\n[exit code: 0]'), ptc('pwsh', 'second\n[exit code: 0]')])
    ok(tcFlow.exitOk === 2 && tcFlow.memoryNonMemoryOk === 3 && Meow.successRunbookNeeded(tcFlow) === true, 'P622j PTC 内多步改动与两次成功复核触发成功流程沉淀', JSON.stringify({ exitOk: tcFlow.exitOk, actions: tcFlow.memoryNonMemoryOk, needed: Meow.successRunbookNeeded(tcFlow) }))
  } finally {
    await eng.close()
  }
}

try { rmSync(box, { recursive: true, force: true }) } catch {}
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
