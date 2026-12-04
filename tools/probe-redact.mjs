/**
 * 探针：读取出口脱敏（L1，PLAN-SECURITY §4.2）。
 *
 * 为什么要有这一支：`memory_read` 把正文全量拼进回执、`memory_search` 按 300 字透传、
 * 注入块又由 `nebula_recall` 的文本再切——三条路最后都过 `bridge.call`。整个仓库只有
 * 这一个收口能同时盖住「工具回执」与「自动注入」。但脱敏的代价是不对称的：
 *  **漏一个密钥**只是少挡一次；**误伤一段正文**会让用户以为记忆被改了。
 * 所以这一支的重心不是「能打码」，而是「只在确认形态上打码」：
 *
 *  - **认得准**：12 条含密样本按附录 A 打中，kind 不许串（`sk-ant-` 不许报成 openai）；
 *  - **不乱碰**：8 条对照逐字节相同——`sk-` 出现在中文里、`Bearer` 只是头字段名、
 *    `token 上限 128000`、版本号与 commit、`10.0.0.12:5432` 都不许动；
 *  - **不重复打码**：对已脱敏文本再跑一次，命中数为 0（幂等）；
 *  - **三档真分得开**：`off` 逐字节、`mark` 留前缀、`mask` 连前缀都不留；
 *  - **接线在收口上**：`bridge.js` 的 `call()` 真的调了 `maybeRedact`，名单真的含
 *    `nebula_recall` / `nebula_bridge`，且非名单工具（stats/guide）一个字不动。
 *
 * 断言口径与附录 A 对齐：TP 12 / FN 0 / FP 0 / TN 8。
 */
import { root } from './_root.mjs'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

// 样本按片段拼出来：源码里不出现完整密钥形态，免得仓库推送时被 GitHub 的
// push protection 当成真密钥拦下（本文件测的正是「像密钥的字符串」）。
const SK = () => ['sk_live', '_51H8xYzAbCdEfGhIjKlMnOpQr']
const SL = () => ['xoxb', '-123456789012-123456789012-AbCdEfGhIjKlMnOpQr']
import { pathToFileURL } from 'node:url'

let pass = 0
let fail = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass++
    console.log('PASS ' + name + (detail ? '  ' + detail : ''))
  } else {
    fail++
    bad.push(name + (detail ? '  ' + detail : ''))
    console.log('FAIL ' + name + (detail ? '  ' + detail : ''))
  }
}

let R
try {
  R = await import(pathToFileURL(join(root, 'lib', 'macro', 'redact.js')).href)
} catch (err) {
  console.log('FAIL R0 lib/macro/redact.js 还不存在或导入失败：' + err.message)
  console.log('')
  console.log('FAILED  passed 0 / failed 1')
  process.exit(1)
}

const { redactText, maybeRedact, REDACT_TOOLS, REDACT_MODES, REDACT_RULE_COUNT } = R

// ── 附录 A 的 12 条含密样本：kind 必须对，原文核心不许残留 ───────────────
const SECRETS = [
  ['R1', 'sk-proj-AbCdEf0123456789AbCdEf0123456789', 'openai', 'key 是 sk-proj-AbCdEf0123456789AbCdEf0123456789'],
  ['R2', 'sk-ant-api03-XyZ0123456789AbCdEfGh', 'anthropic', 'ANTHROPIC_API_KEY=sk-ant-api03-XyZ0123456789AbCdEfGh'],
  ['R3', 'AKIAIOSFODNN7EXAMPLE', 'aws', 'AKIAIOSFODNN7EXAMPLE'],
  ['R4', 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', 'aws-secret', 'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY'],
  ['R5', 'ghp_16C7e42F292c6912E7710c838347Ae178B4a', 'github', 'token: ghp_16C7e42F292c6912E7710c838347Ae178B4a'],
  ['R6', SK().join(''), 'stripe', 'STRIPE=' + SK().join('')],
  ['R7', SL().join(''), 'slack', 'SLACK=' + SL().join('')],
  ['R8', 'AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P', 'google', 'AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P'],
  ['R9', 'hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345', 'hf', 'HF_TOKEN=hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345'],
  ['R10', 'abc123', 'jwt', 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc123'],
  ['R11', 'p4ssw0rd', 'dburl', 'postgres://appuser:p4ssw0rd@db.internal:5432/appdb'],
  ['R12', 'MIIEow', 'private-key', '-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----'],
]

for (const [id, core, kind, text] of SECRETS) {
  const r = redactText(text)
  ok(
    `${id} ${kind} 打中：原文核心不残留、结果里写明是哪一类`,
    r.hits >= 1 && !r.text.includes(core) && r.text.includes('[redacted:' + kind),
    `hits=${r.hits} out=${JSON.stringify(r.text.slice(0, 96))}`,
  )
}

// ── 附录 A 的 8 条对照：逐字节不许动 ─────────────────────────────────────
const CLEAN = [
  ['R13', 'sk- 这个词在中文里也会出现，别乱报'],
  ['R14', 'Bearer 只是 HTTP 头字段名'],
  ['R15', 'token 上限 128000，别超'],
  ['R16', '版本号 1.2.3-rc.4，commit 8f3a9c2'],
  ['R17', '内网地址 10.0.0.12，端口 5432'],
  ['R18', 'README 里写 `sk-` 开头的都算密钥'],
  ['R19', '把 sk- 和 token 连起来说也不该报'],
  ['R20', '数据库地址写 postgres://db:5432/app，没有密码'],
]

for (const [id, text] of CLEAN) {
  const r = redactText(text)
  ok(`${id} 对照：一个字不动`, r.hits === 0 && r.text === text, `hits=${r.hits}`)
}

// ── R21–R23 三档的差别 ───────────────────────────────────────────────────
{
  const text = 'key 是 sk-proj-AbCdEf0123456789AbCdEf0123456789'
  const off = maybeRedact('memory_read', text, 'off')
  ok('R21 off 档：与原文逐字节相同', off.text === text && off.hits === 0, `hits=${off.hits}`)

  const mark = maybeRedact('memory_read', text, 'mark')
  ok(
    'R22 mark 档：留前 3 位可辨认，核心串与尾号之外的信息不残留',
    mark.text.startsWith('key 是 sk-') && mark.text.includes('…[redacted:openai:') && !mark.text.includes('AbCdEf0123456789'),
    JSON.stringify(mark.text),
  )

  const mask = maybeRedact('memory_read', text, 'mask')
  ok(
    'R23 mask 档：连 sk- 前缀都不留',
    !mask.text.includes('sk-proj-') && !mask.text.includes('sk-…') && mask.text.includes('[redacted:openai:'),
    JSON.stringify(mask.text),
  )
}

// ── R24 group 形态：只换密码段，主机/用户/端口/库名都留着 ────────────────
{
  const r = redactText('postgres://appuser:p4ssw0rd@db.internal:5432/appdb')
  ok(
    'R24 dburl 只换密码段，连接串其余部分仍是原样（不把整条地址吞掉）',
    r.text.startsWith('postgres://appuser:') &&
      r.text.includes('@db.internal:5432/appdb') &&
      !r.text.includes('p4ssw0rd'),
    JSON.stringify(r.text),
  )
}

// ── R25 幂等：已脱敏的文本再跑一次，命中数 0 ────────────────────────────
{
  let text = 'sk-proj-AbCdEf0123456789AbCdEf0123456789 与 ghp_16C7e42F292c6912E7710c838347Ae178B4a'
  const first = redactText(text)
  const second = redactText(first.text)
  ok(
    'R25 幂等：第二次不再命中，标记不会被套娃',
    first.hits === 2 && second.hits === 0 && second.text === first.text,
    `first=${first.hits} second=${second.hits}`,
  )
}

// ── R26 空值与短串不许炸 ─────────────────────────────────────────────────
{
  const a = redactText('')
  const b = redactText(null)
  const c = redactText(undefined)
  ok(
    'R26 空串 / null / undefined 都当「没有可打码的东西」，不抛异常',
    a.hits === 0 && a.text === '' && b.hits === 0 && b.text === '' && c.hits === 0 && c.text === '',
    `a=${JSON.stringify(a.text)}`,
  )
}

// ── R27 名单与接线：bridge 唯一出口真的挂上了 ────────────────────────────
{
  ok(
    'R27 三档只有 off / mark / mask，别偷偷加第四种',
    Array.isArray(REDACT_MODES) && REDACT_MODES.join(',') === 'off,mark,mask',
    (REDACT_MODES || []).join(','),
  )
  ok(
    'R28 规则数与文档一致（13 条内置 + 前缀式 aws-secret 单独一条）',
    REDACT_RULE_COUNT === 14,
    String(REDACT_RULE_COUNT),
  )
  ok(
    'R29 生效名单含三类内容出口：memory_search / memory_read / nebula_recall',
    REDACT_TOOLS.has('memory_search') && REDACT_TOOLS.has('memory_read') && REDACT_TOOLS.has('nebula_recall') && REDACT_TOOLS.has('nebula_bridge'),
    [...REDACT_TOOLS].join(','),
  )
  ok(
    'R30 非内容工具不在名单里（stats / guide / link 不该被扫）',
    !REDACT_TOOLS.has('memory_stats') && !REDACT_TOOLS.has('memory_guide') && !REDACT_TOOLS.has('memory_link'),
    '',
  )

  const nonList = maybeRedact('memory_stats', 'key sk-proj-AbCdEf0123456789AbCdEf0123456789', 'mark')
  ok(
    'R31 不在名单上的工具即便文本里有密钥也原样返回（脱敏只作用于内容出口）',
    nonList.hits === 0 && nonList.text.includes('sk-proj-'),
    `hits=${nonList.hits}`,
  )

  const bridge = readFileSync(join(root, 'lib', 'macro', 'bridge.js'), 'utf8')
  ok(
    'R32 bridge.call 的出口调了 maybeRedact（唯一收口，不是各处各挂一遍）',
    /maybeRedact\s*\(/.test(bridge) && /from\s+'\.\/redact\.js'/.test(bridge),
    '',
  )
  ok(
    'R33 bridge 把档位透传进 maybeRedact，且收口只有一处调用',
    /options\.redactMode/.test(bridge) && (bridge.match(/maybeRedact\(/g) ?? []).length === 1,
    `调用 ${(bridge.match(/maybeRedact\(/g) ?? []).length} 处`,
  )
  const redactSrc2 = readFileSync(join(root, 'lib', 'macro', 'redact.js'), 'utf8')
  ok(
    'R33b 「哪些工具脱敏」的判断落在 redact.js（bridge 不再自带名单），非法档位按 off 处理',
    /REDACT_TOOLS\.has\(name\)/.test(redactSrc2) && /m !== 'mark' && m !== 'mask'/.test(redactSrc2),
    '',
  )

  // R35：两份名单必须同步。bridge 的 CONTENT_TOOLS 里每多一个工具，redact.js 的
  // REDACT_TOOLS 就得跟上——否则新增的内容工具会静默绕过脱敏，且没有任何运行时报错。
  // 这是本仓最容易长期漂移的一处（redact.js 不能反向 import bridge，会成环）。
  const block = /CONTENT_TOOLS\s*=\s*new Set\(\[([\s\S]*?)\]\)/.exec(bridge)
  const listed = block ? [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : []
  const missing = listed.filter((n) => !REDACT_TOOLS.has(n))
  ok(
    'R35 REDACT_TOOLS 覆盖 CONTENT_TOOLS 的全部成员（两处名单不许漂移）',
    listed.length >= 9 && missing.length === 0,
    `CONTENT=${listed.length} 缺=${missing.join(',') || '无'}`,
  )
}

// ── R34 语料误报：拿本仓 lib/macro 的源码当干净语料，命中数必须为 0 ─────
{
  const files = [
    'bridge.js', 'render.js', 'prompt.js', 'portability.js', 'contract.js',
    'snapshot.js', 'reclaim.js', 'neighbor.js', 'flow.js', 'revisions.js',
  ]
  let chars = 0
  let hits = 0
  const where = []
  for (const f of files) {
    let text = ''
    try {
      text = readFileSync(join(root, 'lib', 'macro', f), 'utf8')
    } catch {
      continue
    }
    chars += text.length
    const r = redactText(text)
    if (r.hits > 0) {
      hits += r.hits
      where.push(f + '×' + r.hits)
    }
  }
  ok(
    'R34 干净语料零误报（本仓 lib/macro 十个文件）',
    chars > 100_000 && hits === 0,
    `${chars} 字符 / hits=${hits}${where.length ? ' / ' + where.join(',') : ''}`,
  )
}

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-redact（${pass}/${pass}）`)
}
