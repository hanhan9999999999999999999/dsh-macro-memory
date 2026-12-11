/**
 * probe-relink-pass：dream 收尾自动修死链（0.51.11 · W7 / F18）
 *
 * 这一段的价值不在「多跑一次 fixDebt」，而在**写操作叠写操作时的退路**：
 *   1. 默认关：不改一个字节的队列，也不问星图；
 *   2. 开启但队列为空：不白跑，回执与 0.51.10 相同；
 *   3. 开启且有欠账：改指 / 摘除与手动 fixDebt 同一条判据，回执明确标出；
 *   4. 修图失败：dream 主回执必须完整保留，只追加一行失败说明，队列原样。
 *
 * 为什么用假 flow 而不是真星图：这里要钉的是接线与失败边界，不是 planFixDebts 本身
 * （那是 probe-debt-fix 的职责）。假 flow 还能证明默认关时连 resolveKnownId 都没调用。
 */
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from './_root.mjs'

const R = (p) => join(root, p)
const read = (p) => readFileSync(R(p), 'utf8')

let pass = 0
let fail = 0
function ok(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${detail ? `  ${detail}` : ''}`)
  }
}

// 队列与修图都落在 $DSH_HOME/macro-memory；先指到临时目录，绝不碰真库。
const sandboxHome = mkdtempSync(join(tmpdir(), 'relinkprobe-'))
process.env.DSH_HOME = sandboxHome

const L = await import('file://' + R('lib/macro/links.js').replace(/\\/g, '/'))
const { createDream } = await import('file://' + R('lib/macro/defs/dream.js').replace(/\\/g, '/'))
const indexSrc = read('lib/index.js')
const dreamSrc = read('lib/macro/defs/dream.js')

function flowOf({ known = {}, heirs = {}, throwOnResolve = false, text = 'dream-ok' } = {}) {
  const calls = []
  const execs = []
  return {
    calls,
    execs,
    async call(name) {
      calls.push(name)
      return { text }
    },
    async resolveKnownId(id, exec) {
      execs.push(exec)
      if (throwOnResolve) throw new Error('graph offline')
      return known[id] ?? 'no'
    },
    async supersededBy(id, exec) {
      execs.push(exec)
      return heirs[id] ?? []
    },
  }
}

async function run(flow, config) {
  const def = createDream({ flow, config })
  return def.execute({}, { execMarker: 'probe' })
}

function reset() {
  for (const e of L.readPending()) L.dropPending(e.a, e.b)
}

// ── F1 配置面：默认关、键在清单里、schema 接受 --------------------------------
ok(
  'F1a 默认值是 off（不是 on，也不是 undefined）',
  /relinkPass:\s*'off'/.test(indexSrc),
)
ok(
  'F1b MACRO_KEYS 收录 relinkPass（否则宿主重建工具面时会把它丢掉）',
  /'relinkPass'/.test(indexSrc),
)
ok(
  'F1c Config 用 z.string().default(MACRO_DEFAULTS.relinkPass)（与其它三档开关同形）',
  /relinkPass:\s*z\.string\(\)\.default\(MACRO_DEFAULTS\.relinkPass\)/.test(indexSrc),
)
ok(
  'F1d dream.js 有独立的 on 判定（大小写/空格不敏感，别的值一律关）',
  /relinkPass[\s\S]{0,200}=== 'on'/.test(dreamSrc),
)

// ── F2 默认关：队列有死链也不碰 ------------------------------------------------
reset()
L.queuePending('A1', 'GONE1', '用户原话', L.PENDING_REASONS.failed)
const f2 = flowOf({ known: { A1: 'yes', GONE1: 'no' }, heirs: { GONE1: ['HEIR1'] } })
const r2 = await run(f2, {})
ok('F2a 默认关：只回 dream 原文', r2 === 'dream-ok', JSON.stringify(r2))
ok('F2b 默认关：连星图都没问', f2.calls.length === 1 && f2.calls[0] === 'memory_dream', JSON.stringify(f2.calls))
ok('F2c 默认关：死链原样留在队列', L.readPending().some((e) => e.a === 'A1' && e.b === 'GONE1'))

// ── F3 开启但空队列：不白跑 ----------------------------------------------------
reset()
const f3 = flowOf({})
const r3 = await run(f3, { relinkPass: 'on' })
ok('F3a 开启 + 空队列：回执仍只有 dream 原文', r3 === 'dream-ok', JSON.stringify(r3))
ok('F3b 开启 + 空队列：不调用修图判据', f3.calls.length === 1)

// ── F4 开启 + 唯一接手者：改指并留在队列 --------------------------------------
reset()
L.queuePending('A2', 'GONE2', '原注', L.PENDING_REASONS.failed)
const f4 = flowOf({ known: { A2: 'yes', GONE2: 'no', HEIR2: 'yes' }, heirs: { GONE2: ['HEIR2'] } })
const r4 = await run(f4, { relinkPass: 'on' })
const q4 = L.readPending()
ok(
  'F4a 回执追加死链二次 pass，并报出改指 1 条',
  r4.includes('dream-ok') && r4.includes('死链二次 pass') && r4.includes('改指 1 条'),
  JSON.stringify(r4),
)
ok(
  'F4b 队列里的目标改成接手者，旧目标消失',
  q4.some((e) => e.a === 'A2' && e.b === 'HEIR2') && !q4.some((e) => e.b === 'GONE2'),
  JSON.stringify(q4.map((e) => [e.a, e.b])),
)
ok('F4c 用户原话还在 note 里', (q4.find((e) => e.a === 'A2')?.note ?? '').includes('原注'))
ok(
  'F4d exec 一路传进判据（不能按进程 cwd 查库）',
  f4.execs.length > 0 && f4.execs.every((e) => e?.execMarker === 'probe'),
  JSON.stringify(f4.execs),
)

// ── F5 开启 + 无接手者：摘除 --------------------------------------------------
reset()
L.queuePending('A3', 'GONE3', '原注', L.PENDING_REASONS.failed)
const f5 = flowOf({ known: { A3: 'yes', GONE3: 'no' }, heirs: {} })
const r5 = await run(f5, { relinkPass: 'on' })
ok(
  'F5a 回执报出摘除 1 条',
  r5.includes('死链二次 pass') && r5.includes('摘除 1 条'),
  JSON.stringify(r5),
)
ok('F5b 队列被清空', L.readPending().length === 0, JSON.stringify(L.readPending()))

// ── F6 单条查询抛错：记「没查成」，不拖垮整轮、不误摘 ────────────────────────
reset()
L.queuePending('A4', 'GONE4', '原注', L.PENDING_REASONS.failed)
const f6 = flowOf({ throwOnResolve: true })
const r6 = await run(f6, { relinkPass: 'on' })
ok(
  'F6a dream 原文完整保留，回执把这一条记成「没查成」',
  r6.startsWith('dream-ok') && r6.includes('死链二次 pass') && r6.includes('没查成 1 条'),
  JSON.stringify(r6),
)
ok('F6b 查询失败时队列原样保留', L.readPending().some((e) => e.a === 'A4' && e.b === 'GONE4'))

// ── F7 dream 本身没回执：先按既有约定报错，不拿修图掩盖 ----------------------
reset()
L.queuePending('A5', 'GONE5', '原注', L.PENDING_REASONS.failed)
const f7 = flowOf({ text: '' })
const r7 = await run(f7, { relinkPass: 'on' })
ok(
  'F7a 空回执仍走原来的“没有任何回执”，不追加死链段',
  r7.includes('没有任何回执') && !r7.includes('死链二次 pass'),
  JSON.stringify(r7),
)
ok('F7b 空回执时也不碰队列', L.readPending().some((e) => e.a === 'A5'))

// ── F8 大小写/空格：只认 on 这一档 --------------------------------------------
reset()
L.queuePending('A6', 'GONE6', '原注', L.PENDING_REASONS.failed)
const f8 = flowOf({ known: { A6: 'yes', GONE6: 'no', HEIR6: 'yes' }, heirs: { GONE6: ['HEIR6'] } })
const r8 = await run(f8, { relinkPass: ' ON ' })
ok('F8a “ ON ” 也认（前后空格不敏感）', r8.includes('死链二次 pass'), JSON.stringify(r8))
reset()
L.queuePending('A7', 'GONE7', '原注', L.PENDING_REASONS.failed)
const f9 = flowOf({ known: { A7: 'yes', GONE7: 'no' }, heirs: { GONE7: ['HEIR7'] } })
const r9 = await run(f9, { relinkPass: 'yes' })
ok('F8b “yes” 不认（只认 on，避免配置写坏时误开写操作）', r9 === 'dream-ok', JSON.stringify(r9))
reset()

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
