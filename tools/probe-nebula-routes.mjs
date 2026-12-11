#!/usr/bin/env node
/**
 * probe-nebula-routes —— 星图面板「点下去会不会 404」的静态判据。
 *
 * 为什么需要：`lib/host/http.js` 的路由是一串字面 if（`method === 'GET' && route === '/graph'`），
 * 前端经 `lib/web/api.js` 的方法表调 `get('/graph')`。两边各写各的，改前端加一个 `API.get('/xxx')`
 * 而后端没这条路由，面板上就是一个点了没反应的按钮——静态扫描能当场抓到，不用起服务。
 *
 * 判据：
 *   R1 后端路由表认得出来（≥40 条）——正则失效时不许静默归零。
 *   R2 前端每个调用在后端都有落点，方法也要对（`del` → DELETE）。
 *   R3 前端调用点数量地板（≥15）——别让抽取正则空跑还报绿。
 *   R4 判别力自测：假路径与「路径对、方法错」各一条，必须都报出来。
 *
 * 纪律：只读源码，不起服务、不发请求；`STATIC.has(...)` 那条静态文件分支不算路由。
 */
import fs from 'node:fs'
import path from 'node:path'
import { root as ROOT } from './_root.mjs'

const NEB = path.join(ROOT, 'vendor', 'dsh-memory-nebula')
const read = (p) => fs.readFileSync(path.join(NEB, p), 'utf8')

/** 后端路由表：一行一条 if，抽出该行的路径与方法。 */
export function parseRoutes(src) {
  const rows = []
  const prefixes = []
  for (const line of src.split('\n')) {
    if (/STATIC\.has\(/.test(line)) continue
    for (const m of line.matchAll(/route\.startsWith\(\s*'([^']+)'\s*\)/g)) prefixes.push(m[1])
    const paths = [...line.matchAll(/route\s*===\s*'([^']+)'/g)].map((m) => m[1])
    if (!paths.length) continue
    const methods = [...line.matchAll(/'(GET|POST|PUT|DELETE)'/g)].map((m) => m[1])
    for (const p of paths) rows.push({ path: p, methods })
  }
  return { rows, prefixes }
}

/** 前端声明的调用：api.js 的方法表 + app.js 里的 `API.base + '/x'` 直调。 */
export function parseCalls(apiSrc, appSrc) {
  const out = []
  for (const m of apiSrc.matchAll(/(?::|\|\|)\s*(get|post|put|del)\(\s*'([^']+)'/g)) {
    out.push({ method: m[1] === 'del' ? 'DELETE' : m[1].toUpperCase(), path: m[2], src: 'api.js' })
  }
  // app.js 直调：`fetch(API.base + '/x', { method: 'POST' })`；没有第二参就是 GET。
  // 页面地址（`/blueprint.html?id=`）不是 API，跳过。
  for (const m of appSrc.matchAll(/fetch\(API\.base\s*\+\s*'([^']+)'\s*(?:,\s*\{([^}]*)\})?/g)) {
    const p = m[1]
    if (/\.html(\?|$)/.test(p)) continue
    const verb = /method:\s*'([A-Z]+)'/.exec(m[2] || '')
    out.push({ method: verb ? verb[1] : 'GET', path: p, src: 'app.js' })
  }
  return out
}

/** 后端接不下的调用。方法为空的行使宽松判定（那行本来就不分方法）。 */
export function missing(calls, routes) {
  const { rows, prefixes } = routes
  return calls.filter((c) => {
    if (prefixes.some((p) => c.path.startsWith(p))) return false
    return !rows.some((r) => r.path === c.path && (r.methods.length === 0 || r.methods.includes(c.method)))
  })
}

const routes = parseRoutes(read(path.join('lib', 'host', 'http.js')))
const calls = parseCalls(read(path.join('lib', 'web', 'api.js')), read(path.join('lib', 'web', 'app.js')))
const bad = missing(calls, routes)

const checks = []
checks.push([
  'R1 后端路由表认得出来（≥40 条，正则坏了不许静默归零）',
  routes.rows.length >= 40,
  `${routes.rows.length} 条`,
])
checks.push([
  'R2 前端每个调用在后端都有落点，方法也对（点了不会 404）',
  bad.length === 0,
  bad.length ? bad.map((b) => `${b.src} ${b.method} ${b.path}`).join('；') : `${calls.length} 处全部命中`,
])
checks.push(['R3 前端调用点数量地板（≥15，别让抽取正则空跑）', calls.length >= 15, `${calls.length} 处`])
const selfBad = missing(
  [
    { method: 'GET', path: '/__nope__', src: 'self' },
    { method: 'POST', path: '/graph', src: 'self' },
  ],
  routes
)
checks.push([
  'R4 判别力自测（假路径、假方法各一条必须都报出）',
  selfBad.length === 2,
  selfBad.map((b) => `${b.method} ${b.path}`).join(' / ') || '一条都没报',
])

let pass = 0
for (const [name, ok, detail] of checks) {
  if (ok) {
    pass += 1
    console.log(`PASS  ${name}  ${detail}`)
  } else {
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const total = checks.length
console.log(`\n${pass} PASS / ${total - pass} FAIL  probe-nebula-routes`)
if (pass < total) process.exit(1)
console.log(`ALL PASS  probe-nebula-routes：${pass}/${total}`)
