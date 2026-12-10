#!/usr/bin/env node
/**
 * 把 CI 全量那一趟的结局，写成**匿名可读**的 commit status。
 *
 * 病：公开仓库的 Actions 日志同样要凭据（`/actions/jobs/<id>/logs` 匿名 403），
 * 所以「deep 红了」这件事在仓库外面只有红色叉叉，看不见是哪一支、红在哪一句。
 * 结果是每修一轮都要有人在登录态里翻日志——这正是我们不允许的循环
 * （工程机上看不到 Linux 的失败，Linux 的日志又要凭据）。
 *
 * 处方：让 job 自己把失败清单写进 commit status。status 是匿名可读的
 * （`GET /repos/{repo}/commits/{sha}/statuses`），140 字一条，够放
 * 「哪一支 + exit 码 + 第一条 FAIL 原文」。红的时候最多写 TWELVE 条，
 * 绿的时候写一条 `deep-ok`（绿也要有记录，否则「没写 status」和「全绿」分不清）。
 *
 * 用法：
 *   node tools/deep-status.mjs deep.json            # 在 CI 里用（要 GH_TOKEN/GITHUB_SHA/GITHUB_REPOSITORY）
 *   node tools/deep-status.mjs deep.json --dry      # 只打印要写什么，不发请求
 *
 * 为什么读 JSON 不读日志：`tools/check-all.mjs --json` 已经把每一支的
 * `ok / code / firstFail / failCount / skip` 结构化好了，日志是给人看的，
 * 解析它要靠缩进和箭头，改一次格式就崩一次。
 */
import { readFileSync } from 'node:fs'

const MAX_STATUSES = 12
const DESC_LIMIT = 140

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--')) ?? 'deep.json'
const dry = args.includes('--dry')

const clip = (s, n) => {
  const chars = Array.from(String(s ?? ''))
  return chars.length <= n ? chars.join('') : `${chars.slice(0, n - 1).join('')}…`
}

let report
try {
  report = JSON.parse(readFileSync(file, 'utf8'))
} catch (e) {
  // 连 JSON 都没写出来（整支崩在更早的地方）：这条本身就是要人看见的信息
  console.log(`读不到 ${file}（${e.message}）——把「连汇总都没产出」写进 status`)
  report = { ok: false, total: 0, failed: ['（check-all 没有产出 JSON）'], steps: [] }
}

const steps = Array.isArray(report.steps) ? report.steps : []
const red = steps.filter((s) => !s.ok && !s.skip)
const skipped = steps.filter((s) => s.skip)
const entries = []

if (report.ok) {
  entries.push({
    context: 'deep-ok',
    state: 'success',
    description: clip(`${report.total - skipped.length}/${report.total - skipped.length} 支通过 · 跳过 ${skipped.length} · ${report.seconds ?? '?'}s`, DESC_LIMIT),
  })
} else {
  if (red.length === 0) {
    entries.push({ context: 'deep-fail-1', state: 'failure', description: clip(`全量判据红了但没有 ✗ 行：${report.failed?.join(',') ?? '不知道'}`, DESC_LIMIT) })
  }
  red.slice(0, MAX_STATUSES).forEach((s, i) => {
    const head = `${s.file} exit=${s.code}${s.failCount > 1 ? ` ×${s.failCount}` : ''}`
    const why = s.firstFail ? ` · ${s.firstFail}` : ''
    entries.push({ context: `deep-fail-${i + 1}`, state: 'failure', description: clip(`${head}${why}`, DESC_LIMIT) })
  })
  const rest = red.length - Math.min(red.length, MAX_STATUSES)
  if (rest > 0) console.log(`还有 ${rest} 支红的没写进 status（一条 140 字，先放前 ${MAX_STATUSES} 支）`)
}

for (const e of entries) console.log(`[status] ${e.state} ${e.context}: ${e.description}`)

const repo = process.env.GITHUB_REPOSITORY
const sha = process.env.GITHUB_SHA
const token = process.env.GH_TOKEN
if (dry || !repo || !sha || !token) {
  console.log(`未发请求（${dry ? '--dry' : '缺 GITHUB_REPOSITORY / GITHUB_SHA / GH_TOKEN'}）`)
  process.exit(0)
}

let bad = 0
for (const e of entries) {
  const res = await fetch(`https://api.github.com/repos/${repo}/statuses/${sha}`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'dsh-macro-memory-deep-status',
      'content-type': 'application/json',
    },
    body: JSON.stringify(e),
  })
  if (!res.ok) {
    bad += 1
    console.log(`写不进去：${e.context} → ${res.status} ${clip(await res.text(), 120)}`)
  }
}
if (bad > 0) console.log(`有 ${bad} 条 status 没写进去（凭据或权限不足），本趟结局按 check-all 的退出码算`)
// 写 status 是「尽力而为」：它失败不该把这一趟的结局改写成另一种红
process.exit(0)
