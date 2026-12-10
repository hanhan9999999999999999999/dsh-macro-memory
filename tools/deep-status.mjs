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
import { readFileSync, statSync } from 'node:fs'

const MAX_STATUSES = 12
const DESC_LIMIT = 140

const args = process.argv.slice(2)
const file = args.find((a) => !a.startsWith('--')) ?? 'deep.json'
const dry = args.includes('--dry')

const clip = (s, n) => {
  const chars = Array.from(String(s ?? ''))
  return chars.length <= n ? chars.join('') : `${chars.slice(0, n - 1).join('')}…`
}

/** 把一段长文按字符切成 n 字一片（status 一条只有 140 字，诊断要分几条写）。 */
const chunk = (s, n) => {
  const chars = Array.from(String(s ?? ''))
  const out = []
  for (let i = 0; i < chars.length; i += n) out.push(chars.slice(i, i + n).join(''))
  return out.length > 0 ? out : ['']
}

/**
 * 连汇总 JSON 都没产出时，光写「没有产出 JSON」等于没说：上一轮就是这么瞎了八分钟。
 * 去读同一目录的 stderr 尾巴（job 里 `2> deep.log`），挑带错误字样的行，
 * 再附上 deep.json 的实际字节数——「0 B」和「写到一半被杀」是两种病。
 */
const diagnoseNoJson = (file, err) => {
  const parts = []
  try {
    const { size } = statSync(file)
    parts.push(`${file} ${size} B（${err.message}）`)
  } catch {
    parts.push(`${file} 不存在（${err.message}）`)
  }
  const dir = file.includes('/') || file.includes('\\') ? file.slice(0, Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'))) : '.'
  const logPath = `${dir === '' ? '.' : dir}/deep.log`
  try {
    const log = readFileSync(logPath, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '')
    const noisy = log.filter((l) => /\b(?:error|Error|ERROR|ENOENT|Cannot find|SyntaxError|TypeError|ERR_)/.test(l))
    const tail = (noisy.length > 0 ? noisy : log).slice(-3).join(' ⏎ ')
    parts.push(`stderr 末：${tail}`)
  } catch {
    parts.push('deep.log 也读不到')
  }
  return parts.join('；')
}

let report
try {
  const text = readFileSync(file, 'utf8')
  try {
    report = JSON.parse(text)
  } catch (e) {
    // 上一轮就是这么瞎的：JSON 后面跟着一行正文（check-all 红了会打「日志目录…」），
    // 整份解析失败 → 外面只看到「没有产出 JSON」。截到最后一个 `}` 再试一次，
    // 能救回来的绝不丢（救不回来才走诊断）。
    const cut = text.lastIndexOf('}')
    if (cut > 0) {
      try {
        report = JSON.parse(text.slice(0, cut + 1))
        console.log(`注意：${file} 的 JSON 后面跟着别的正文，已截到最后一个 } 解析（第 ${text.slice(cut + 1).trim().length} 字被丢掉）`)
      } catch {
        /* 截了也不成，落到下面的诊断 */
      }
    }
    if (!report) throw e
  }
} catch (e) {
  // 连 JSON 都没写出来（整支崩在更早的地方）：这条本身就是要人看见的信息
  const why = diagnoseNoJson(file, e)
  console.log(`读不到 ${file}（${e.message}）——把诊断写进 status：${why}`)
  report = { ok: false, total: 0, failed: ['（check-all 没有产出 JSON）'], steps: [], _why: why }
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
  // check-all 自己崩了：栈是唯一能定位的东西，一条 140 字装不下就分几条
  if (report.crash) {
    chunk(`check-all 崩了：${report.crash}`, DESC_LIMIT - 1)
      .slice(0, 4)
      .forEach((c, i) => entries.push({ context: `deep-crash-${i + 1}`, state: 'failure', description: clip(c, DESC_LIMIT) }))
  }
  // 连汇总都没产出时，把诊断分成几条写出去（一条只有 140 字，一条装不完）
  if (report._why) {
    const parts = Array.isArray(report._why) ? report._why : [report._why]
    const chunks = parts.flatMap((p) => chunk(p, DESC_LIMIT - 1)).slice(0, 4)
    chunks.forEach((c, i) => {
      entries.push({ context: `deep-why-${i + 1}`, state: 'failure', description: clip(c, DESC_LIMIT) })
    })
  }
  // [0.59.3] 只写一条 firstFail 不够：探针的 FAIL 往往「标签一行、明细另一行」，
  // 于是 status 里只剩「exit=1」，下一轮还得猜。把 failLines 全文分段写出去。
  const DETAIL_STEPS = 6
  const DETAIL_CHUNKS = 3
  red.slice(0, MAX_STATUSES).forEach((s, i) => {
    const head = `${s.file} exit=${s.code}${s.failCount > 1 ? ` ×${s.failCount}` : ''}`
    const why = s.firstFail ? ` · ${s.firstFail}` : ''
    entries.push({ context: `deep-fail-${i + 1}`, state: 'failure', description: clip(`${head}${why}`, DESC_LIMIT) })
    if (i >= DETAIL_STEPS) return
    const lines = Array.isArray(s.failLines) && s.failLines.length > 0 ? s.failLines : []
    const tail = Array.isArray(s.tail) && s.tail.length > 0 ? s.tail : []
    const body = [...lines, ...(lines.length === 0 ? tail : [])].join(' ⏎ ')
    if (body === '') return
    chunk(`${s.file.split('/').pop()}：${body}`, DESC_LIMIT - 1)
      .slice(0, DETAIL_CHUNKS)
      .forEach((c, k) => entries.push({ context: `deep-d${i + 1}-${k + 1}`, state: 'failure', description: clip(c, DESC_LIMIT) }))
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
