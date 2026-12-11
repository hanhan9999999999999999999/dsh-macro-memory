/**
 * probe-fixdebt-real-flow：用真实的 linkflow 跑死链二次 pass（0.60.2 · P2）
 *
 * 旧探针的假 flow 把 resolveKnownId/supersededBy 写成同步返回，正好把
 * `supersededBy(...).filter is not a function` 这个真 bug 遮住了。这里换成
 * `createLinkFlow` + 假 bridge：两个查证口都是真的 async，`exec` 也是真的往下传。
 *
 * 四条路径：
 *   A 目标在库     → 再等，队列一条不动
 *   B 目标真没有   → 摘除
 *   C 读库抛错     → 没查成，绝不摘
 *   D 读到了“没有”，但问接手者时抛错 → 也必须留成没查成，绝不摘
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from './_root.mjs'

const sandboxHome = mkdtempSync(join(tmpdir(), 'fixdebt-real-'))
process.env.DSH_HOME = sandboxHome

const R = (p) => 'file://' + join(root, p).replace(/\\/g, '/')
const L = await import(R('lib/macro/links.js'))
const { createLinkFlow } = await import(R('lib/macro/linkflow.js'))
const { runFixDebt } = await import(R('lib/macro/defs/link.js'))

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

const exec = { execMarker: 'real-flow' }
const LIVE = '0mlive001'
const DEAD = '0mdead001'
const BOOM = '0mboom001'
const HEIRERR = '0merr0001'

function bridgeOf({ throwOn } = {}) {
  const seen = []
  const bridge = {
    async call(name, args, ex) {
      return bridge.tryCall(name, args, ex)
    },
    async tryCall(name, args, ex) {
      seen.push({ name, id: args?.id, exec: ex })
      if (name !== 'memory_read') return { value: null, text: 'not wired' }
      if (throwOn && throwOn.has(args.id)) throw new Error(`bridge down for ${args.id}`)
      if (args.id === LIVE) return { value: { found: true, id: LIVE, status: 'active', content: '活着' } }
      return { value: { found: false, id: args.id, note: '找不到这条记忆' } }
    },
  }
  return { bridge, seen }
}

function seed(pairs) {
  for (const [a, b] of pairs) L.queuePending(a, b, '原注', L.PENDING_REASONS.failed)
}

function clearQueue() {
  for (const e of L.readPending()) L.dropPending(e.a, e.b)
}

// ── A 目标在库：再等 ─────────────────────────────────────────────────────────
clearQueue()
seed([['A1', LIVE]])
const a = bridgeOf()
const flowA = createLinkFlow({ bridge: a.bridge })
const rA = await runFixDebt(flowA, exec)
ok(
  'A1 目标在库 ⇒ 再等 1 条，队列原样留着',
  /再等 1 条/.test(rA) && L.readPending().some((e) => e.a === 'A1' && e.b === LIVE),
  rA,
)
ok(
  'A2 exec 真的传进 memory_read（不是 undefined）',
  a.seen.length > 0 && a.seen.every((s) => s.exec?.execMarker === 'real-flow'),
  JSON.stringify(a.seen.map((s) => s.exec)),
)
ok('A3 目标活着时不再白问一次「谁接手」', a.seen.length === 1, `${a.seen.length} 次读库`)

// ── B 目标真没有：摘除 ───────────────────────────────────────────────────────
clearQueue()
seed([['B1', DEAD]])
const b = bridgeOf()
const flowB = createLinkFlow({ bridge: b.bridge })
const rB = await runFixDebt(flowB, exec)
ok('B1 目标不存在且无人接手 ⇒ 摘除 1 条', /摘除 1 条/.test(rB) && L.readPending().length === 0, rB)
ok(
  'B2 摘除前确实读了库（不是凭空判死）',
  b.seen.some((s) => s.id === DEAD),
  JSON.stringify(b.seen.map((s) => s.id)),
)

// ── C 读库抛错：没查成，绝不摘 ──────────────────────────────────────────────
clearQueue()
seed([['C1', BOOM]])
const c = bridgeOf({ throwOn: new Set([BOOM]) })
const flowC = createLinkFlow({ bridge: c.bridge })
const rC = await runFixDebt(flowC, exec)
ok(
  'C1 读库抛错 ⇒ 记「没查成 1 条」，队列留着',
  /没查成 1 条/.test(rC) && L.readPending().some((e) => e.a === 'C1' && e.b === BOOM),
  rC,
)
ok('C2 没查成时不许报「摘除」', !/摘除 1 条/.test(rC), rC)

// ── D 读到了“没有”，问接手者时抛错：仍按没查成处理 ───────────────────────
clearQueue()
seed([['D1', HEIRERR]])
const d = bridgeOf()
const flowD = createLinkFlow({ bridge: d.bridge })
const flowDThrow = {
  ...flowD,
  async supersededBy() {
    throw new Error('heir lookup down')
  },
}
const rD = await runFixDebt(flowDThrow, exec)
ok(
  'D1 接手者查询抛错 ⇒ 不许当成「没人接手」摘掉',
  /没查成 1 条/.test(rD) && L.readPending().some((e) => e.a === 'D1' && e.b === HEIRERR),
  rD,
)
ok('D2 这一条也没被摘除', !/摘除 1 条/.test(rD), rD)

// ── E flow 没接上：整份判没查成，一条不动 ──────────────────────────────────
clearQueue()
seed([['E1', DEAD]])
const rE = await runFixDebt(null, exec)
ok(
  'E1 没有 flow 时整份「没查成」，队列原样',
  /没查成 1 条/.test(rE) && L.readPending().length === 1,
  rE,
)

console.log(`\n${pass} passed, ${fail} failed`)
if (fail > 0) process.exitCode = 1
