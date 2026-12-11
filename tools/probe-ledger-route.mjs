import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const home = mkdtempSync(join(tmpdir(), 'ledger-home-'))
const workspace = mkdtempSync(join(tmpdir(), 'ledger-ws-'))
process.env.DSH_HOME = home
mkdirSync(join(home, 'macro-memory'), { recursive: true })
mkdirSync(join(workspace, '.dsh-meow'), { recursive: true })
writeFileSync(
  join(workspace, '.dsh-meow', 'dream-debug.log'),
  [
    '[2026-12-12T02:00:00.000Z] hit-chain sid=t1 textLen=120 hit=yes floor=0.3 gated=2 bodyCut=1 repeated=1 released=0 spent=120/∞ picks=abcdef12:80:body',
    '[2026-12-12T02:01:00.000Z] hit-chain sid=t1 textLen=80 hit=yes floor=0.3 gated=0 bodyCut=0 repeated=0 released=0 spent=200/∞ picks=abcdef12:60:body',
    '',
  ].join('\n'),
  'utf8',
)
writeFileSync(
  join(home, 'macro-memory', 'cost.jsonl'),
  [
    JSON.stringify({ ts: '2026-12-12T02:00:00.000Z', tool: 'memory_search', ok: true, argsChars: 10, resultChars: 90, ms: 12 }),
    JSON.stringify({ ts: '2026-12-12T02:01:00.000Z', tool: 'memory_admin', ok: false, argsChars: 20, resultChars: 180, ms: 30 }),
    '',
  ].join('\n'),
  'utf8',
)

const { installLedgerRoute } = await import('../lib/macro/ledgerroute.js')

const registered = []
const cleanups = []
const warnings = []
const ctx = {
  get(name) {
    if (name === 'webServer') {
      return {
        register(route) {
          registered.push(route)
          return { dispose() {} }
        },
      }
    }
    if (name === 'sessionPersistence') {
      return { list: () => [{ header: { id: 's1', cwd: workspace } }] }
    }
    return undefined
  },
  effect(fn) {
    const dispose = fn()
    cleanups.push(dispose)
    return () => {}
  },
  logger: {
    debug() {},
    info() {},
    warn(message) {
      warnings.push(String(message))
    },
    error(message) {
      warnings.push(String(message))
    },
  },
}

const dispose = installLedgerRoute(ctx, { dir: () => '.dsh-meow' })
assert.equal(registered.length, 1, '应注册一条 /meow-memory/ledger 路由')
assert.equal(registered[0].path, '/meow-memory/ledger')

function invoke(route, url) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ledger handler 未在 2s 内响应')), 2000)
    const res = {
      statusCode: 200,
      headers: {},
      setHeader(name, value) {
        this.headers[name.toLowerCase()] = value
      },
      end(body) {
        clearTimeout(timer)
        resolve({ status: this.statusCode, headers: this.headers, body: String(body ?? '') })
      },
    }
    route.handler({ url, headers: { host: '127.0.0.1:53139' } }, res)
  })
}

try {
  const result = await invoke(registered[0], '/meow-memory/ledger?limit=6')
  assert.equal(result.status, 200, `路由应返回 200，实际 ${result.status}：${result.body}`)
  const data = JSON.parse(result.body)
  assert.equal(data.ok, true)
  assert.ok(Number.isFinite(data.generatedAt))
  assert.equal(data.inject.active.workspace, workspace)
  assert.equal(data.inject.active.rounds, 2, `注入轮数应为 2，实际 ${data.inject.active.rounds}`)
  assert.equal(data.inject.active.chars, 200, `注入字数应为 200，实际 ${data.inject.active.chars}`)
  assert.match(data.inject.active.body, /字数：合计 200/)
  assert.equal(data.cost.totals.calls, 2)
  assert.equal(data.cost.totals.chars, 300)
  assert.equal(data.cost.totals.failed, 1)
  assert.equal(data.token.chars, 500)
  assert.equal(data.token.low, 125)
  assert.equal(data.token.high, 500)
  assert.match(data.token.note, /不是账单/)
  assert.equal(warnings.length, 0, `不应有降级/失败告警：${warnings.join('; ')}`)
  console.log('ledger route probe: PASS')
  console.log(`  inject: ${data.inject.active.rounds} 轮 / ${data.inject.active.chars} 字`)
  console.log(`  cost: ${data.cost.totals.calls} 次 / ${data.cost.totals.chars} 字符 / ${data.cost.totals.failed} 失败`)
  console.log(`  token: ${data.token.low}–${data.token.high}（${data.token.chars} 字符）`)
} finally {
  dispose()
  for (const cleanup of cleanups) {
    try {
      cleanup?.()
    } catch {
      /* ignore */
    }
  }
  rmSync(home, { recursive: true, force: true })
  rmSync(workspace, { recursive: true, force: true })
}
