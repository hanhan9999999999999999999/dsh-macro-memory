/**
 * probe-wait —— 「等不到的能力别每次都等满」的判据（W1–W5）。
 *
 * 背景（2026-12-04 实测）：融合层 `bridge.awaitTool()` 是「轮询等子插件把工具挂上来」，
 * 默认上限 30,000ms。meow 的工具几乎立刻就有，星图的工具却要等它自己的图建好，于是
 * 没装星图（`withNebula:false`，以及一切非 DSH 宿主）的环境里，`memory_search` 的
 * 「星图扩散」那一路**每次**都白等到 30s 才放弃——一次检索 4ms → 30s，用户看到的现象
 * 是「这插件很慢」，不是「星图没装」。
 *
 * 修法不是把上限调小（那会把「星图晚几百毫秒挂上」误判成没有），而是记住「这一次没人挂」：
 * 等满一次就记下来，下次立刻返回；有人注册同名工具时这条记忆当场作废。
 *
 * 判据：
 *   W1 默认等待上限仍是 30,000ms（没有顺手改小）
 *   W2 等满一次 → 记为没有；第二次调用**不再等**（< 50ms 返回 undefined）
 *   W3 有人注册同名工具 → 记忆作废，立刻拿得到
 *   W4 端到端：没有星图的引擎跑 `memory_search`（默认 expand）必须 < 5s 返回，且回执说「星图这次没接上」
 *   W5 端到端：连跑两次，第二次 < 1s（没有每次都重新等）
 *
 * 用法：node tools/probe-wait.mjs
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DEFAULT_TOOL_WAIT_MS, createBridge } from '../lib/macro/bridge.js'

let pass = 0
const fails = []

function ok(id, fn) {
  try {
    fn()
    pass += 1
    console.log(`PASS   ${id}`)
  } catch (err) {
    fails.push(`${id}: ${err.message}`)
    console.log(`FAIL   ${id} — ${err.message}`)
  }
}

function eq(actual, expected, what) {
  if (actual !== expected) throw new Error(`${what}: 期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(actual)}`)
}

function must(cond, what) {
  if (!cond) throw new Error(what)
}

console.log('probe-wait — 等不到的能力不该每次都等满\n')

const now = () => Date.now()

// ── W1 · 默认上限没被顺手改小 ───────────────────────────────────────────
ok('W1 默认等待上限仍是 30s', () => {
  eq(DEFAULT_TOOL_WAIT_MS, 30000, 'DEFAULT_TOOL_WAIT_MS')
})

// ── W2 · 等满记住，第二次不再等 ─────────────────────────────────────────
const bridge = createBridge({})
const w2 = await (async () => {
  const t1 = now()
  const first = await bridge.awaitTool('nebula_recall', 200)
  const spentFirst = now() - t1
  const t2 = now()
  const second = await bridge.awaitTool('nebula_recall', 200)
  const spentSecond = now() - t2
  return { first, second, spentFirst, spentSecond }
})()
ok('W2 第一次等满、第二次立刻返回', () => {
  eq(w2.first, undefined, '第一次应拿不到')
  eq(w2.second, undefined, '第二次应拿不到')
  must(w2.spentFirst >= 150, `第一次应真的等过（实测 ${w2.spentFirst}ms）`)
  must(w2.spentSecond < 50, `第二次不该再等（实测 ${w2.spentSecond}ms）`)
})

// ── W3 · 有人注册就作废记忆 ─────────────────────────────────────────────
await (async () => {
  bridge.captureTool('nebula', { name: 'nebula_recall', execute: () => 'x' })
})()
ok('W3 注册同名工具后立刻拿得到', () => {
  const got = bridge.get('nebula_recall')
  must(got && got.vendor === 'nebula', 'bridge 里应有刚注册的 nebula_recall')
})

// ── W6 · 第四槽给字符串 = 说法，不是毫秒 ─────────────────────────────────
// 实测语义：defs 里 24 处都写成 `flow.tryCall(tool, payload, exec, '星图检索')`。
// 老 bridge 把 '星图检索' 当毫秒：Number.isFinite 判否 → 等满默认 30s，label 也丢了。
const w6 = await (async () => {
  bridge.captureTool('nebula', {
    name: 'nebula_bridge',
    execute: () => {
      throw new Error('boom')
    },
  })
  const t = now()
  const r = await bridge.tryCall('nebula_bridge', {}, undefined, '星图补充')
  return { r, spent: now() - t }
})()
ok('W6 第四槽的字符串当说法用，不拖成长等待', () => {
  must(w6.spent < 1000, `不该等（实测 ${w6.spent}ms，老写法会等满 30s）`)
  must(/星图补充未完成/.test(w6.r.text), `报错该用调用方给的说法：${JSON.stringify(w6.r.text)}`)
  must(!/nebula_bridge未完成/.test(w6.r.text), '不该退回工具内部名')
})

// ── W7 · 第四槽给数字仍是毫秒 ───────────────────────────────────────────
const w7 = await (async () => {
  const t = now()
  const r = await bridge.tryCall('nebula_stats', { ids: [] }, undefined, 150)
  return { r, spent: now() - t }
})()
ok('W7 第四槽的数字仍按毫秒等', () => {
  must(w7.spent >= 120, `应等过 150ms（实测 ${w7.spent}ms）`)
  must(/nebula_stats未完成/.test(w7.r.text), `没给说法时退回工具名：${JSON.stringify(w7.r.text)}`)
})

// ── W4 / W5 · 端到端：没有星图的引擎，检索不许等 30 秒 ───────────────────
const home = mkdtempSync(join(tmpdir(), 'macro-wait-home-'))
const store = join(home, 'storages')
// 先造一个非空的全局目录：引擎看到「目标已有内容」就直接启用，不会把用户真实库复制进来
mkdirSync(store, { recursive: true })
writeFileSync(join(store, '.keep'), 'probe-wait\n')
const ws = mkdtempSync(join(tmpdir(), 'macro-wait-ws-'))

let eng = null
try {
  const { createMacroEngine } = await import('../lib/core/engine.js')
  eng = await createMacroEngine({ homeDir: store, dataDir: join(home, 'data'), withNebula: false })
  must(eng.ready.meow === true, '引擎应装配起 meow')
  eq(eng.ready.nebula, false, '这次刻意不装星图')

  await eng.call(
    'memory_remember',
    { content: '发布前先跑全量自检，再做备份，最后打 tag。', level: 'rules', keywords: ['发布', '备份'], project: '发布流程', importance: 3 },
    { cwd: ws, agentId: 'probe' },
  )

  const t4 = now()
  const r4 = await eng.call('memory_search', { query: '发布前要做什么', k: 3 }, { cwd: ws, agentId: 'probe' })
  const spent4 = now() - t4

  const t5 = now()
  const r5 = await eng.call('memory_search', { query: '发布前要做什么', k: 3 }, { cwd: ws, agentId: 'probe' })
  const spent5 = now() - t5

  ok('W4 没有星图时检索 < 5s 返回，且说清楚没扩散', () => {
    must(spent4 < 5000, `第一次检索用了 ${spent4}ms（修之前是 30,072ms）`)
    must(/星图这次没接上/.test(r4.text), `回执应说明星图没接上：${JSON.stringify(r4.text.slice(0, 80))}`)
    must(/全量自检/.test(r4.text), '本地结果应在回执里')
  })

  ok('W5 第二次检索不再重复等', () => {
    must(spent5 < 1000, `第二次检索用了 ${spent5}ms`)
    must(/全量自检/.test(r5.text), '第二次也该有本地结果')
  })
} finally {
  if (eng) await eng.close()
  rmSync(home, { recursive: true, force: true })
  rmSync(ws, { recursive: true, force: true })
}

console.log(`\n${fails.length === 0 ? 'ALL PASS' : `${fails.length} FAILED`}  probe-wait：${pass}/${pass + fails.length}`)
if (fails.length > 0) {
  for (const f of fails) console.log(`  · ${f}`)
  process.exit(1)
}
