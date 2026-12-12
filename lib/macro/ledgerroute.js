import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { readCost } from './cost.js'
import { readInjectPanel } from './injectledger.js'

const ROUTE_PATH = '/meow-memory/ledger'
const MAX_WORKSPACES = 6
const DEFAULT_LIMIT = 6
const ROUTE_RETRY_MS = 1e3
const ROUTE_RETRY_MAX = 20

function sendJson(res, status, value) {
  const body = JSON.stringify(value)
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(body)
}

function limitOf(req) {
  let raw = ''
  try {
    raw = new URL(String(req?.url ?? ''), 'http://127.0.0.1').searchParams.get('limit') ?? ''
  } catch {
    raw = ''
  }
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_LIMIT
  return Math.min(20, Math.max(1, Math.floor(n)))
}

function errText(err) {
  return err instanceof Error ? err.message : String(err)
}

function activeWorkspaces(ctx, logger) {
  const out = []
  const seen = new Set()
  const push = (cwd) => {
    if (typeof cwd !== 'string' || cwd.length === 0 || seen.has(cwd)) return
    seen.add(cwd)
    out.push(cwd)
  }
  const sp = ctx.get?.('sessionPersistence')
  const list = typeof sp?.list === 'function' ? sp.list() : []
  return Promise.resolve(list)
    .then((sessions) => {
      for (const session of Array.isArray(sessions) ? sessions : []) {
        try {
          push(Meow.headerOf(session)?.cwd)
        } catch (err) {
          logger?.debug?.(`[macro-memory] ledger: 读会话工作区失败：${errText(err)}`)
        }
        if (out.length >= MAX_WORKSPACES) break
      }
      return out
    })
    .catch((err) => {
      logger?.warn?.(`[macro-memory] ledger: 列会话失败，退回当前目录：${errText(err)}`)
      return out
    })
}

function tokenRange(chars) {
  const n = Math.max(0, Math.trunc(Number(chars) || 0))
  return {
    chars: n,
    low: Math.ceil(n / 4),
    high: n,
    note: '按 CJK 1 字≈1 token、其余 4 字符≈1 token 的两端估算，是量级不是账单。',
  }
}

export function installLedgerRoute(ctx, { dir, config, logger } = {}) {
  if (typeof ctx?.get !== 'function' || typeof ctx?.effect !== 'function') return () => {}
  let timer
  let disposed = false
  let disposeRoute

  const readConfig = () => (typeof config === 'function' ? config() : config) ?? {}
  const readDir = () => {
    const value = typeof dir === 'function' ? dir() : dir
    return typeof value === 'string' && value.length > 0 ? value : '.dsh-meow'
  }

  const handle = async (req, res) => {
    try {
      const limit = limitOf(req)
      const workspaces = await activeWorkspaces(ctx, logger)
      if (workspaces.length === 0) workspaces.push(process.cwd())
      const items = workspaces.map((workspace) => {
        const panel = readInjectPanel({
          workspace,
          dir: readDir(),
          limit,
          config: readConfig(),
        })
        return {
          workspace,
          body: panel.body,
          scope: panel.scope,
          chars: Number(panel.chars) || 0,
          rounds: Number(panel.rounds) || 0,
          stats: panel.stats ?? null,
        }
      })
      const cost = readCost(200)
      const chars = items.reduce((sum, item) => sum + item.chars, 0) + (Number(cost.totals?.chars) || 0)
      sendJson(res, 200, {
        ok: true,
        generatedAt: Date.now(),
        inject: { active: items[0] ?? null, items },
        cost: {
          body: cost.body,
          scope: cost.scope,
          totals: cost.totals ?? null,
          stats: cost.stats ?? null,
        },
        token: tokenRange(chars),
      })
    } catch (err) {
      logger?.warn?.(`[macro-memory] ledger 路由失败：${errText(err)}`)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: errText(err) })
      else res.end()
    }
  }

  const attempt = (round) => {
    if (disposed) return
    const webServer = ctx.get('webServer')
    if (webServer === undefined || typeof webServer.register !== 'function') {
      if (round < ROUTE_RETRY_MAX) timer = setTimeout(() => attempt(round + 1), ROUTE_RETRY_MS)
      else logger?.warn?.('[macro-memory] ledger 路由：webServer 20s 内未就绪，设置页账本卡片会显示路由不可用')
      return
    }
    try {
      const gated = (handler) => Meow.authGateLazy(ctx, handler, {
        onDegraded: () => logger?.warn?.(
          '[macro-memory] ledger 路由降级为环回 fence（connection 服务不可用，仍挡跨站读写）',
        ),
      })
      disposeRoute = ctx.effect(() => webServer.register({
        kind: 'exact',
        path: ROUTE_PATH,
        handler: gated((req, res) => {
          void handle(req, res)
        }),
      }))
      logger?.debug?.('[macro-memory] ledger 路由已注册：/meow-memory/ledger')
    } catch (err) {
      logger?.warn?.(`[macro-memory] ledger 路由注册失败：${errText(err)}`)
    }
  }

  ctx.effect(() => () => {
    disposed = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    try {
      disposeRoute?.()
    } catch {
      /* ignore */
    }
    disposeRoute = undefined
  })

  attempt(0)
  return () => {
    disposed = true
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    try {
      disposeRoute?.()
    } catch {
      /* ignore */
    }
    disposeRoute = undefined
  }
}
