import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)
const { settleReflect, writeReflectPending, readReflectPending } = Meow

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
}

try { rmSync(box, { recursive: true, force: true }) } catch {}
console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILURES'} — ${pass} passed, ${fail} failed`)
process.exit(fail === 0 ? 0 : 1)
