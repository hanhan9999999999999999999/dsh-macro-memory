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
import fs, { readFileSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { syncBuiltinESMExports } from 'node:module'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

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

const { redactText, maybeRedact, scanSecrets, REDACT_TOOLS, REDACT_MODES, REDACT_RULE_COUNT } = R
const SEC = await import(pathToFileURL(join(root, 'lib', 'macro', 'secret.js')).href)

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

// ── R1b 通用 sk- 键（DeepSeek / 经典 OpenAI）：入库与出口都要认 ──────────
{
  const key = 'sk-abcdefghijklmnopqrstuvwxyz012345'
  const text = 'DEEPSEEK_API_KEY=' + key
  const r = redactText(text)
  ok(
    'R1b 通用 sk- 键打中：kind=openai-key 且原串不残留',
    r.hits >= 1 && !r.text.includes(key) && r.text.includes('[redacted:openai-key'),
    `hits=${r.hits} out=${JSON.stringify(r.text.slice(0, 96))}`,
  )
  const scan = scanSecrets(text)
  ok('R1b2 入库检测也认通用 sk- 键', scan.kinds.includes('openai-key'), JSON.stringify(scan.kinds))
  const proj = scanSecrets('sk-proj-AbCdEf0123456789AbCdEf0123456789')
  ok(
    'R1b3 sk-proj 不被重复报成两类',
    proj.kinds.length === 1 && proj.kinds[0] === 'openai',
    JSON.stringify(proj.kinds),
  )
  ok(
    'R1b4 新 kind 有人话标签，回执不会印内部名',
    SEC.secretKindLabel('openai-key') === '通用 sk- 密钥',
    SEC.secretKindLabel('openai-key'),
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
    'R28 规则数与文档一致（14 条内置 + 通用 sk- 单独一条）',
    REDACT_RULE_COUNT === 15,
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

// ── R36–R39 入库检测（L0）：认得出、不泄密、不改正文、两侧都接上 ──────────
{
  const S = await import(pathToFileURL(join(root, 'lib', 'macro', 'secret.js')).href)
  const { secretNote, importSecretNote, recordSecretHits } = S
  const Meow = await import(pathToFileURL(join(root, 'vendor', 'meow-memory', 'lib', 'index.js')).href)

  // R36a：12 条含密样本必须逐类认出，行号不许是 0；命中结果里不许出现原文。
  let found = 0
  const wrong = []
  for (const [id, core, kind, text] of SECRETS) {
    const r = scanSecrets(text)
    const hit = r.hits.find((h) => h.kind === kind)
    if (hit && hit.line >= 1 && !JSON.stringify(r.hits).includes(core)) found++
    else wrong.push(`${id}:${r.kinds.join('|') || '空'}`)
  }
  ok(
    'R36a 12 条含密样本逐类认出（kind 对、行号 ≥1、结果不带原文）',
    found === SECRETS.length,
    `${found}/${SECRETS.length}${wrong.length ? ' 错=' + wrong.join(',') : ''}`,
  )

  // R36b：8 条「像但不算」的对照必须零命中——宁可漏，不可误伤。
  const CLEAN = [
    '占位符：sk-（后面跟 20 位以上的才是密钥）',
    'sha256 6b39f16b40ad4879e9753704326fa5e7f58965f51e518fe38a2faab40dd84a51',
    '电话 13800138000，办公室分机 8021',
    'AKIA1234',
    'Authorization: Bearer short',
    'postgres://appuser@db.internal:5432/appdb（没有口令）',
    'password=abc（这不是连接串）',
    '密钥管理：不要把 sk- 前缀的字符串贴进共享会话',
  ]
  const dirty = CLEAN.filter((t) => scanSecrets(t).hits.length > 0)
  ok('R36b 8 条对照零误报（裸前缀 / 裸哈希 / 电话 / 无口令连接串）', dirty.length === 0, `误报=${dirty.length}`)

  // R37a：回执只说行号与类型，绝不复述命中的原文；R37b：关掉开关就一句话都不说。
  const withSecret = `第一条正常\nkey: ${SECRETS[0][1]}\n第三条也正常`
  const note = secretNote({ content: withSecret })
  ok(
    'R37a 回执带行号与类型，且不含任何密钥原文',
    note.includes('第 2 行') && note.includes('OpenAI') && !note.includes(SECRETS[0][1]),
    `note=${JSON.stringify(note.slice(0, 60))}`,
  )
  const prevOff = process.env.MACRO_SECRET_SCAN
  process.env.MACRO_SECRET_SCAN = 'off'
  const silenced = secretNote({ content: withSecret })
  if (prevOff === undefined) delete process.env.MACRO_SECRET_SCAN
  else process.env.MACRO_SECRET_SCAN = prevOff
  ok('R37b MACRO_SECRET_SCAN=off 时不说话', silenced === '', `len=${silenced.length}`)

  // R38：sidecar 只记 {ts,id,kinds,lines}，不记正文；没有 memory.db 时不新建任何文件。
  const tmp = mkdtempSync(join(tmpdir(), 'probe-secret-'))
  try {
    recordSecretHits({ workspace: tmp, dir: '.dsh-meow', id: 'x1', hits: [{ kind: 'openai', line: 2 }], kinds: ['openai'] })
    ok('R38a 没有 memory.db 时不写 sidecar', !existsSync(join(tmp, '.dsh-meow', 'secret-hits.jsonl')))

    mkdirSync(join(tmp, '.dsh-meow'), { recursive: true })
    writeFileSync(join(tmp, '.dsh-meow', 'memory.db'), '')
    const n2 = secretNote({ content: withSecret, id: 'mem-9', workspace: tmp, dir: '.dsh-meow' })
    const file = join(tmp, '.dsh-meow', 'secret-hits.jsonl')
    const raw = existsSync(file) ? readFileSync(file, 'utf8') : ''
    const row = raw.trim().split('\n').filter(Boolean).pop()
    const parsed = row ? JSON.parse(row) : {}
    ok(
      'R38b sidecar 记 id/kinds/lines 且不含正文',
      n2.length > 0 && parsed.id === 'mem-9' && parsed.kinds?.includes('openai') && parsed.lines?.includes(2) && !raw.includes(SECRETS[0][1]),
      `row=${row ? row.slice(0, 80) : '空'}`,
    )
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }

  // R39：两条写路都接上了——只挂一处等于没挂。
  const rememberSrc = readFileSync(join(root, 'lib', 'macro', 'defs', 'remember.js'), 'utf8')
  const updateSrc = readFileSync(join(root, 'lib', 'macro', 'defs', 'update.js'), 'utf8')
  const wired = (src) => src.includes("from '../secret.js'") && src.includes('secretNote(')
  ok('R39 remember 与 update 两条写路都接了入库检测', wired(rememberSrc) && wired(updateSrc),
    `remember=${wired(rememberSrc)} update=${wired(updateSrc)}`)

  // R40：端到端——memory_remember 的回执里真的出现了这句话，而落库的正文一个字没变。
  const { createRemember } = await import(pathToFileURL(join(root, 'lib', 'macro', 'defs', 'remember.js')).href)
  const seen = []
  const fakeFlow = {
    async call(name, payload) {
      seen.push({ name, payload })
      return { text: '✅ 已写入', value: { id: '0endtoend01' } }
    },
    async tryCall() {
      return { text: '', value: null }
    },
    async applyLinks() {
      return ''
    },
  }
  const tmpCwd = mkdtempSync(join(tmpdir(), 'probe-secret-e2e-'))
  try {
    const body = `第一条正常\napi_key: ${SECRETS[0][1]}\n第三条也正常`
    const tool = createRemember({ flow: fakeFlow, config: { autoSupersede: 'off', consolidate: 'off' } })
    const out = await tool.execute(
      { content: body, project: '入库检测', keywords: ['a', 'b'], importance: 1, level: 'fact' },
      { agent: { session: { header: { cwd: tmpCwd } } } },
    )
    const sent = seen.find((one) => one.name === 'memory_remember')?.payload
    ok(
      'R40 端到端：回执有入库检测那句，而发出去的正文与原文逐字节相同',
      out.includes('入库检测') && out.includes('第 2 行') && sent?.content === body && !out.includes(SECRETS[0][1]),
      `正文一致=${sent?.content === body} 回执长度=${out.length}`,
    )
  } finally {
    try {
      Meow.closeAllDbs?.()
    } catch {
      /* 假 flow 也会经 currentRow 打开临时库；不先关，Windows 上删目录会 EPERM */
    }
    rmSync(tmpCwd, { recursive: true, force: true })
  }

  // R41–R43：批量导入是第五条写路。`macro-memory import` 不经过 remember / update，
  // 所以 L0 必须在 importJsonl 的出口自己说一句；vendor 里那两条写路（versionSplitUpdate /
  // insertMany）分别只在 updateTool 与 legacy 迁移里被调用，前者已被 update.js 覆盖，
  // 后者搬的是本机既有旧文件、没有新增外泄面——这里把「只有这两处」钉成判据。
  const P = await import(pathToFileURL(join(root, 'lib', 'macro', 'portability.js')).href)
  const dirtyBody = `第一条正常\nOPENAI_API_KEY=${SECRETS[0][1]}`
  const wsImp = mkdtempSync(join(tmpdir(), 'probe-secret-import-'))
  try {
    const text = [
      JSON.stringify({ level: 'fact', content: dirtyBody, keywords: ['导入'], importance: 1 }),
      JSON.stringify({ level: 'fact', content: '第二条也正常', keywords: ['导入'], importance: 1 }),
    ].join('\n') + '\n'
    const stamp = P.importStamp({ text, dbPath: P.portableDbPath({ workspace: wsImp }) })
    const rep = P.importJsonl({ workspace: wsImp, text, dryRun: false, apply: stamp })
    const rows = Meow.getDb(wsImp, '.dsh-meow').list('fact')
    const kept = rows.some((r) => r.content === dirtyBody)
    const sidecar = join(wsImp, '.dsh-meow', 'secret-hits.jsonl')
    const raw = existsSync(sidecar) ? readFileSync(sidecar, 'utf8') : ''
    ok(
      'R41 批量导入：回执一行汇总、sidecar 记到条目、库里正文逐字未改',
      rep.status === 'imported' &&
        rep.inserted === 2 &&
        rep.secretNote.includes('有 1 条像') &&
        rep.secretNote.includes('OpenAI') &&
        !rep.secretNote.includes(SECRETS[0][1]) &&
        kept &&
        raw.includes('openai') &&
        !raw.includes(SECRETS[0][1]),
      `status=${rep.status} inserted=${rep.inserted} 正文一致=${kept} note=${JSON.stringify(rep.secretNote.slice(0, 36))}`,
    )
  } finally {
    try {
      Meow.closeAllDbs?.()
    } catch {
      /* 关不掉也照样删目录，删不掉会在下面报警 */
    }
    rmSync(wsImp, { recursive: true, force: true })
  }

  const wsClean = mkdtempSync(join(tmpdir(), 'probe-secret-import-clean-'))
  try {
    const text = JSON.stringify({ level: 'fact', content: '只有普通正文', keywords: ['a'], importance: 1 }) + '\n'
    const stamp = P.importStamp({ text, dbPath: P.portableDbPath({ workspace: wsClean }) })
    const rep = P.importJsonl({ workspace: wsClean, text, dryRun: false, apply: stamp })
    ok(
      'R42 干净导入不说话，也不建 sidecar（不印「没有密钥」这种废话）',
      rep.status === 'imported' && rep.secretNote === '' && !existsSync(join(wsClean, '.dsh-meow', 'secret-hits.jsonl')),
      `note=${JSON.stringify(rep.secretNote)}`,
    )
  } finally {
    try {
      Meow.closeAllDbs?.()
    } catch {
      /* 同上 */
    }
    rmSync(wsClean, { recursive: true, force: true })
  }

  const portSrc = readFileSync(join(root, 'lib', 'macro', 'portability.js'), 'utf8')
  const vendorSrc = readFileSync(join(root, 'vendor', 'meow-memory', 'lib', 'index.js'), 'utf8')
  const countOf = (src, name) => (src.match(new RegExp('\\b' + name + '\\(', 'g')) ?? []).length
  ok(
    'R43 五条写路都在册：导入接了；vendor 两条写路各只有「一处定义 + 一处调用」',
    portSrc.includes("from './secret.js'") &&
      portSrc.includes('importSecretNote(') &&
      countOf(vendorSrc, 'versionSplitUpdate') === 2 &&
      countOf(vendorSrc, 'insertMany') === 2,
    `split=${countOf(vendorSrc, 'versionSplitUpdate')} many=${countOf(vendorSrc, 'insertMany')}`,
  )

  // P282：行号与密钥类型都有上限，超出的必须交代还有多少条。
  const p282Lines = [
    'sk-proj-AbCdEf0123456789AbCdEf0123456789',
    'ANTHROPIC_API_KEY=sk-ant-api03-XyZ0123456789AbCdEfGh',
    'AKIAIOSFODNN7EXAMPLE',
    'token: ghp_16C7e42F292c6912E7710c838347Ae178B4a',
    `STRIPE=${SK().join('')}`,
    'AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P',
    'HF_TOKEN=hf_AbCdEfGhIjKlMnOpQrStUvWxYz012345',
  ]
  const p282a = secretNote({ content: p282Lines.join('\n') })
  ok(
    'P282a 单条入库：7 行 / 7 类超过显示上限时，行号与类型都报余量',
    p282a.includes('第 1、2、3、4、5、6 行…还有 1 行没列（共 7 行）') &&
      p282a.includes('…还有 3 类没列（共 7 类）') &&
      !p282Lines.some((one) => p282a.includes(one)),
    `note=${JSON.stringify(p282a.slice(0, 120))}`,
  )
  const p282bContent = Array.from({ length: 7 }, (_, i) => `sk-proj-AbCdEf0123456789AbCdEf012345678${i}`).join('\n')
  const p282b = secretNote({ content: p282bContent })
  ok(
    'P282b 单条入库：只有行数超限时，只报行余量、不误报类型余量',
    p282b.includes('…还有 1 行没列（共 7 行）') && !p282b.includes('类没列'),
    `note=${JSON.stringify(p282b.slice(0, 120))}`,
  )
  const p282cContent = [
    'sk-proj-AbCdEf0123456789AbCdEf0123456789 ANTHROPIC_API_KEY=sk-ant-api03-XyZ0123456789AbCdEfGh',
    'AKIAIOSFODNN7EXAMPLE token: ghp_16C7e42F292c6912E7710c838347Ae178B4a',
    `STRIPE=${SK().join('')} AIzaSyD-1a2B3c4D5e6F7g8H9i0J1k2L3m4N5o6P`,
  ].join('\n')
  const p282c = secretNote({ content: p282cContent })
  ok(
    'P282c 单条入库：只有类型超限时，只报类型余量、不误报行余量',
    p282c.includes('…还有 2 类没列（共 6 类）') && !p282c.includes('行没列'),
    `note=${JSON.stringify(p282c.slice(0, 140))}`,
  )
  const p282dItems = [
    { id: 'm1', content: p282Lines.join('\n') },
    { id: 'm2', content: 'sk-proj-AbCdEf0123456789AbCdEf0123456780' },
    { id: 'm3', content: 'sk-proj-AbCdEf0123456789AbCdEf0123456781' },
    { id: 'm4', content: 'sk-proj-AbCdEf0123456789AbCdEf0123456782' },
    { id: 'm5', content: 'sk-proj-AbCdEf0123456789AbCdEf0123456783' },
  ]
  const p282d = importSecretNote({ items: p282dItems })
  ok(
    'P282d 批量导入：5 条 / 7 类超限时，条目与类型都报余量',
    p282d.includes('（m1、m2、m3…还有 2 条没列（共 5 条））') &&
      p282d.includes('…还有 3 类没列（共 7 类）') &&
      !p282d.includes('sk-proj-'),
    `note=${JSON.stringify(p282d.slice(0, 140))}`,
  )
  const p282e = importSecretNote({
    items: [
      { id: 'n1', content: 'sk-proj-AbCdEf0123456789AbCdEf0123456789' },
      { id: 'n2', content: 'ANTHROPIC_API_KEY=sk-ant-api03-XyZ0123456789AbCdEfGh' },
    ],
  })
  ok(
    'P282e 批量导入正对照：未超限时不出现「没列」，两条 id 与两类都列出',
    p282e.includes('（n1、n2）') &&
      p282e.includes('OpenAI 密钥 / Anthropic 密钥') &&
      !p282e.includes('没列'),
    `note=${JSON.stringify(p282e.slice(0, 120))}`,
  )

  // [local-patch 2026-12-16 P428] 合并拒换时库里仍是旧正文，入库检测必须扫库中那一版；
  // 不许拿没入库的新正文报密钥、写 secret-hits.jsonl；overwrite 真替换时照常检测。
  {
    const p428Home = mkdtempSync(join(tmpdir(), 'probe-secret-p428-home-'))
    const p428Ws = mkdtempSync(join(tmpdir(), 'probe-secret-p428-ws-'))
    const p428PrevHome = process.env.DSH_HOME
    process.env.DSH_HOME = p428Home
    const { createMacroEngine } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
    const eng428 = await createMacroEngine({ homeDir: p428Home, projectDir: '.dsh-meow', meow: { autoMigrate: false } })
    await eng428.trust(p428Ws)
    const exec428 = { cwd: p428Ws, agentId: 'p428', sessionId: 'p428' }
    const text428 = (r) => String(r?.text ?? r ?? '')
    const p428Old =
      'Before every deployment we must verify that the complete backup directory has been copied to the backup drive with a clear date and task name, confirm that every file size matches exactly, check the database snapshot opens normally, review the rollback instructions with another engineer, remove temporary files after testing, ensure the monitoring dashboard is available, make sure alert messages reach the on-call phone, and record every step in the team document. Nobody may publish without a successful backup or skip validation during a busy release window, because production and testing must follow the same careful process every single time.'
    const p428New = p428Old.replace(
      'review the rollback instructions with another engineer, remove temporary files after testing, ',
      `api_key: ${SECRETS[0][1]}, `,
    )
    try {
      const p428Base = await eng428.call(
        'memory_remember',
        { content: p428Old, project: 'P428-秘密', keywords: ['P428', '合并', '密钥'], importance: 2, level: 'fact' },
        exec428,
      )
      const p428Id = (/id=([0-9a-z-]+)/i.exec(text428(p428Base)) ?? [])[1] ?? ''
      const p428Merge = text428(
        await eng428.call(
          'memory_remember',
          { content: p428New, project: 'P428-秘密', keywords: ['P428', '合并', '密钥'], importance: 2, level: 'fact' },
          exec428,
        ),
      )
      const p428Db = Meow.getDb(p428Ws, '.dsh-meow').db
      const p428Keep = p428Db.prepare('SELECT content FROM fact WHERE id = ?').get(p428Id)?.content ?? ''
      const p428Sidecar = join(p428Ws, '.dsh-meow', 'secret-hits.jsonl')
      ok(
        'P428a 合并拒换：库中正文仍是旧版（红测前提）',
        p428Id !== '' && p428Keep === p428Old && p428Merge.includes('内容没换'),
        `id=${p428Id.length} merge=${p428Merge.slice(0, 60)}`,
      )
      ok(
        'P428b 合并拒换时，回执不许扫描未入库的新正文报「入库检测」',
        p428Merge.includes('内容没换') &&
          !p428Merge.includes('⚠ 入库检测') &&
          !p428Merge.includes('OpenAI'),
        `merge=${JSON.stringify(p428Merge.slice(0, 140))}`,
      )
      ok(
        'P428c 合并拒换时，不许给未入库的新正文写 secret-hits sidecar',
        !existsSync(p428Sidecar),
        `exists=${existsSync(p428Sidecar)}`,
      )

      const p428Overwrite = text428(
        await eng428.call(
          'memory_remember',
          {
            content: p428New,
            project: 'P428-秘密',
            keywords: ['P428', '合并', '密钥'],
            importance: 2,
            level: 'fact',
            overwrite: true,
          },
          exec428,
        ),
      )
      const p428Now = p428Db.prepare('SELECT content FROM fact WHERE id = ?').get(p428Id)?.content ?? ''
      const p428Raw = existsSync(p428Sidecar) ? readFileSync(p428Sidecar, 'utf8') : ''
      ok(
        'P428d 阳性对照：overwrite 真替换正文时照常报入库检测并写 sidecar',
        p428Now === p428New &&
          p428Overwrite.includes('入库检测') &&
          p428Overwrite.includes('第 1 行') &&
          !p428Overwrite.includes(SECRETS[0][1]) &&
          p428Raw.includes('openai') &&
          !p428Raw.includes(SECRETS[0][1]),
        `stored=${p428Now === p428New} note=${p428Overwrite.includes('入库检测')} sidecar=${p428Raw.length}`,
      )
    } finally {
      try {
        await eng428.close?.()
      } catch {
        /* 关闭失败也继续清理临时目录 */
      }
      if (p428PrevHome === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = p428PrevHome
      try {
        Meow.closeAllDbs?.()
      } catch {
        /* 临时目录清理前强关一次，关不掉不妨碍删目录 */
      }
      try {
        rmSync(p428Ws, { recursive: true, force: true })
        rmSync(p428Home, { recursive: true, force: true })
      } catch {
        /* Windows 上星图句柄未释时删临时目录会 EPERM，留给系统清理，不影响断言 */
      }
    }
  }
}

// ── P504：密钥审计日志轮转保留两代，上一代 .1 不能被直接覆盖 ─────────────────
{
  const ws504 = mkdtempSync(join(tmpdir(), 'probe-secret-rot-'))
  try {
    mkdirSync(join(ws504, '.dsh-meow'), { recursive: true })
    writeFileSync(join(ws504, '.dsh-meow', 'memory.db'), '')
    const file504 = join(ws504, '.dsh-meow', 'secret-hits.jsonl')
    writeFileSync(file504, 'x'.repeat(256 * 1024 + 16))
    writeFileSync(file504 + '.1', '{"gen":1}\n')
    const S504 = await import(pathToFileURL(join(root, 'lib', 'macro', 'secret.js')).href)
    const r504 = S504.recordSecretHits({
      workspace: ws504, dir: '.dsh-meow', id: 'p504',
      hits: [{ kind: 'openai', line: 1 }], kinds: ['openai'],
    })
    const second504 = existsSync(file504 + '.2') ? readFileSync(file504 + '.2', 'utf8') : ''
    const first504 = existsSync(file504 + '.1') ? readFileSync(file504 + '.1', 'utf8') : ''
    const cur504 = existsSync(file504) ? readFileSync(file504, 'utf8') : ''
    ok(
      'P504 审计日志轮转保留两代（旧 .1 移到 .2，当前移到 .1，新记录写回当前）',
      Boolean(r504) && second504 === '{"gen":1}\n' && first504.startsWith('xxxx') && cur504.includes('"id":"p504"'),
      JSON.stringify({ r: Boolean(r504), second: second504.slice(0, 20), firstLen: first504.length, cur: cur504.slice(-80) }),
    )
  } finally {
    rmSync(ws504, { recursive: true, force: true })
  }
}

// ── P520：容器类规则只能替换捕获组本身，不能替换整段里更早出现的同名子串 ──────────
{
  const same = redactText('postgres://postgres:postgres@db.internal:5432/appdb')
  ok(
    'P520a 密码与协议同名：只打码密码格，协议与用户名保持原样',
    same.hits === 1 &&
      same.text.startsWith('postgres://postgres:[redacted:dburl') &&
      same.text.endsWith('@db.internal:5432/appdb') &&
      !same.text.includes(':postgres@'),
    JSON.stringify(same.text),
  )
  const inside = redactText('mysql://appuser:app@db.internal/appdb')
  ok(
    'P520b 密码是用户名的一部分：只打码冒号后的密码格，尾巴保留',
    inside.hits === 1 &&
      inside.text.startsWith('mysql://appuser:[redacted:dburl') &&
      inside.text.endsWith('@db.internal/appdb') &&
      !inside.text.includes('user:app@'),
    JSON.stringify(inside.text),
  )
  const twice = redactText('postgres://postgres:postgres@a/db 和 mysql://x:app@b/db')
  ok(
    'P520c 一条回执里混有两族连接串：各打一次，两处密码都不残留',
    twice.hits === 2 &&
      twice.text.includes('postgres://postgres:[redacted:dburl') &&
      twice.text.includes('mysql://x:[redacted:dburl') &&
      !twice.text.includes(':postgres@') &&
      !twice.text.includes(':app@'),
    JSON.stringify(twice.text),
  )
}

// ── P523：独立引擎（CLI / MCP / HTTP）也必须使用配置里的脱敏档位 ──────────────
{
  const home523 = mkdtempSync(join(tmpdir(), 'probe-redact-p523-home-'))
  const ws523 = mkdtempSync(join(tmpdir(), 'probe-redact-p523-ws-'))
  const data523 = mkdtempSync(join(tmpdir(), 'probe-redact-p523-data-'))
  const prevHome523 = process.env.DSH_HOME
  process.env.DSH_HOME = home523
  const { createMacroEngine: makeEngine523 } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const eng523 = await makeEngine523({
    dataDir: data523, homeDir: home523, projectDir: '.dsh-meow', serve: 'off', withNebula: false,
    macro: { redactMode: 'mask' }, meow: { autoMigrate: false },
  })
  try {
    await eng523.trust(ws523)
    const exec523 = { cwd: ws523, agentId: 'p523', sessionId: 'p523' }
    const key523 = SK().join('')
    const made523 = await eng523.call(
      'memory_remember',
      { content: `P523 脱敏测试密钥是 ${key523}`, project: 'P523-脱敏', keywords: ['P523', '脱敏', '密钥'], importance: 2, level: 'fact' },
      exec523,
    )
    const id523 = (/id=([0-9a-z-]+)/i.exec(String(made523?.text ?? '')) ?? [])[1] ?? ''
    const read523 = await eng523.call('memory_read', { id: id523, neighbors: 0 }, exec523)
    const text523 = String(read523?.text ?? '')
    const value523 = typeof read523?.value === 'string' ? read523.value : JSON.stringify(read523?.value ?? '')
    ok(
      'P523a 独立引擎配置 mask：memory_read 回执里的密钥必须打码，不能原样返回',
      id523 !== '' && text523.includes('[redacted:stripe') && !text523.includes(key523),
      `id=${id523.length > 0} redacted=${text523.includes('[redacted:stripe')} leaked=${text523.includes(key523)}`,
    )
    ok(
      'P523b 独立引擎配置 mask：返回的 value 同样不能带原文密钥',
      !value523.includes(key523) && value523.includes('[redacted:stripe'),
      `leaked=${value523.includes(key523)}`,
    )
  } finally {
    await eng523.close?.()
  }
  if (prevHome523 === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = prevHome523
}

// ── P527：宏层在桥接出口之后拼回的锚点与槽位同样必须脱敏 ────────────────────
{
  const home527 = mkdtempSync(join(tmpdir(), 'probe-redact-p527-home-'))
  const ws527 = mkdtempSync(join(tmpdir(), 'probe-redact-p527-ws-'))
  const data527 = mkdtempSync(join(tmpdir(), 'probe-redact-p527-data-'))
  const prevHome527 = process.env.DSH_HOME
  process.env.DSH_HOME = home527
  const { createMacroEngine: makeEngine527 } = await import(pathToFileURL(join(root, 'lib', 'core', 'engine.js')).href)
  const eng527 = await makeEngine527({
    dataDir: data527, homeDir: home527, projectDir: '.dsh-meow', serve: 'off', withNebula: false,
    macro: { redactMode: 'mask' }, meow: { autoMigrate: false },
  })
  try {
    await eng527.trust(ws527)
    const exec527 = { cwd: ws527, agentId: 'p527', sessionId: 'p527' }
    const key527 = SK().join('')
    const made527 = await eng527.call(
      'memory_remember',
      {
        content: 'P527 排查员记下了原文锚点的存放位置。',
        project: 'P527-脱敏', keywords: ['P527', '锚点', '脱敏'], importance: 2, level: 'fact',
        source_quote: `核对一下这句密钥 ${key527}`, source_ref: 'P527 会话摘录',
      },
      exec527,
    )
    const madeText527 = String(made527?.text ?? '')
    const id527 = (/id=([0-9a-z-]+)/i.exec(madeText527) ?? [])[1] ?? ''
    ok(
      'P527a 写入回执的原文锚点也要脱敏',
      id527 !== '' && madeText527.includes('原文锚点已记') && madeText527.includes('[redacted:stripe') && !madeText527.includes(key527),
      `id=${id527.length > 0} redacted=${madeText527.includes('[redacted:stripe')} leaked=${madeText527.includes(key527)}`,
    )
    const read527 = await eng527.call('memory_read', { id: id527, neighbors: 0 }, exec527)
    const readText527 = String(read527?.text ?? '')
    const readValue527 = typeof read527?.value === 'string' ? read527.value : JSON.stringify(read527?.value ?? '')
    ok(
      'P527b 读取回执的原文锚点也要脱敏',
      readText527.includes('原文锚点') && readText527.includes('[redacted:stripe') && !readText527.includes(key527),
      `anchor=${readText527.includes('原文锚点')} redacted=${readText527.includes('[redacted:stripe')} leaked=${readText527.includes(key527)}`,
    )
    ok(
      'P527c 读取 value 也不残留锚点密钥',
      !readValue527.includes(key527) && readValue527.includes('[redacted:stripe'),
      `leaked=${readValue527.includes(key527)}`,
    )
    const graph527 = await eng527.call('memory_graph', { id: id527, neighbors: 0 }, exec527)
    const graphText527 = String(graph527?.text ?? '')
    const graphValue527 = typeof graph527?.value === 'string' ? graph527.value : JSON.stringify(graph527?.value ?? '')
    ok(
      'P527d 星图聚焦卡片也不得复述未脱敏的锚点',
      graphText527.includes('原文锚点') && graphText527.includes('[redacted:stripe') && !graphText527.includes(key527) && !graphValue527.includes(key527),
      `anchor=${graphText527.includes('原文锚点')} redacted=${graphText527.includes('[redacted:stripe')} leaked=${graphText527.includes(key527)}`,
    )
    const madeSlot527 = await eng527.call(
      'memory_remember',
      {
        content: `P527排查员把口令${key527}记在便签上，所以交接时请带走密钥${key527}`,
        project: 'P527-槽位', keywords: ['P527', '槽位', '脱敏'], importance: 2, level: 'fact',
      },
      exec527,
    )
    const slotText527 = String(madeSlot527?.text ?? '')
    const idSlot527 = (/id=([0-9a-z-]+)/i.exec(slotText527) ?? [])[1] ?? ''
    ok(
      'P527e 写入回执的结构槽位也要脱敏',
      idSlot527 !== '' && slotText527.includes('槽位：') && slotText527.includes('[redacted:stripe') && !slotText527.includes(key527),
      `id=${idSlot527.length > 0} slot=${slotText527.includes('槽位：')} redacted=${slotText527.includes('[redacted:stripe')} leaked=${slotText527.includes(key527)}`,
    )
    const slotRead527 = await eng527.call('memory_read', { id: idSlot527, neighbors: 0 }, exec527)
    const slotReadText527 = String(slotRead527?.text ?? '')
    ok(
      'P527f 读取回执的结构槽位也要脱敏',
      slotReadText527.includes('槽位：') && slotReadText527.includes('[redacted:stripe') && !slotReadText527.includes(key527),
      `slot=${slotReadText527.includes('槽位：')} redacted=${slotReadText527.includes('[redacted:stripe')} leaked=${slotReadText527.includes(key527)}`,
    )
  } finally {
    await eng527.close?.()
  }
  if (prevHome527 === undefined) delete process.env.DSH_HOME
  else process.env.DSH_HOME = prevHome527
}

{
  const { createAliasTools } = await import(pathToFileURL(join(root, 'lib', 'macro', 'tools.js')).href)
  const { createBridge } = await import(pathToFileURL(join(root, 'lib', 'macro', 'bridge.js')).href)
  const key541 = SK().join('')
  const raw541 = `星图概况\n- [fact] 密钥巡检 ${key541} · ws`
  let mode541 = 'mask'
  const bridge541 = createBridge({ redactMode: () => mode541 })
  bridge541.captureTool('p541-stub', { name: 'nebula_stats', execute: async () => raw541 })
  const direct541 = await bridge541.call('nebula_stats', {}, undefined)
  ok(
    'P541 对照：星图概况不属于正文名单，桥接原样交出标签',
    direct541.text === raw541 && direct541.text.includes(key541),
    `raw=${direct541.text.includes(key541)}`,
  )
  const alias541 = createAliasTools({
    bridge: bridge541,
    meowDir: () => '.dsh-meow',
    config: { redactMode: () => mode541 },
  }).find((t) => t.name === 'nebula_stats')
  const exec541 = { cwd: tmpdir(), agentId: 'p541', visibility: { hidden: new Set() } }
  const masked541 = await alias541.execute({}, exec541)
  ok(
    'P541a mask 下旧别名汇总回执也脱敏，不能借标题带出密钥',
    typeof masked541 === 'string' && masked541.includes('[redacted:stripe') && !masked541.includes(key541),
    `redacted=${String(masked541).includes('[redacted:stripe')} leaked=${String(masked541).includes(key541)}`,
  )
  mode541 = 'off'
  const plain541 = await alias541.execute({}, exec541)
  ok(
    'P541b 脱敏关闭时旧别名保持原文，随设置实时切换',
    plain541 === raw541,
    `same=${plain541 === raw541}`,
  )
}

// ── P701 无签名/短签名 JWT：与有签名形态同等识别，不能原样漏出 ─────────────
{
  const unsigned701 = ['eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0', 'eyJzdWIiOiJhbGljZSIsImFkbWluIjp0cnVlfQ', ''].join('.')
  const short701 = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'abc'].join('.')
  const signed701 = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxIn0', 'abc123'].join('.')
  const wrap701 = (token) => `导出的会话字段 token=${token} 到此结束。`
  const scanU = scanSecrets(wrap701(unsigned701))
  ok('P701a 无签名 JWT 入库检测仍报 jwt，且只报命中形态', scanU.kinds.length === 1 && scanU.kinds[0] === 'jwt' && scanU.hits[0]?.line === 1, JSON.stringify(scanU))
  const outU = redactText(wrap701(unsigned701))
  ok('P701b 无签名 JWT 出口脱敏不残留头部与载荷，前后的普通文字原样保留', outU.hits === 1 && !outU.text.includes(unsigned701.split('.').slice(0, 2).join('.')) && outU.text.includes('[redacted:jwt') && outU.text.startsWith('导出的会话字段 token=') && outU.text.endsWith(' 到此结束。'), JSON.stringify(outU))
  const scanS = scanSecrets(wrap701(short701))
  const outS = redactText(wrap701(short701))
  ok('P701c 三位短签名也识别并打码', scanS.kinds.length === 1 && scanS.kinds[0] === 'jwt' && outS.hits === 1 && !outS.text.includes(short701), JSON.stringify({ scanS, outS }))
  const outSigned = redactText(wrap701(signed701))
  const noteU = SEC.secretNote({ content: wrap701(unsigned701) })
  ok('P701d 有签名正对照完整打码；入库提醒点出 JWT 且不复述 token', outSigned.hits === 1 && !outSigned.text.includes(signed701) && outSigned.text.includes('[redacted:jwt:c123]') && noteU.includes('像 JWT') && !noteU.includes(unsigned701.split('.').slice(0, 2).join('.')), JSON.stringify({ outSigned, noteU }))
}

// ── P732：轮转最后一步失败后，重试不得吞掉上一代审计日志 ─────────────────────
{
  const ws732 = mkdtempSync(join(tmpdir(), 'probe-secret-recover-'))
  let origRename732 = null
  try {
    mkdirSync(join(ws732, '.dsh-meow'), { recursive: true })
    writeFileSync(join(ws732, '.dsh-meow', 'memory.db'), '')
    const file732 = join(ws732, '.dsh-meow', 'secret-hits.jsonl')
    const oldCurrent732 = 'C'.repeat(256 * 1024 + 16)
    writeFileSync(file732, oldCurrent732)
    writeFileSync(file732 + '.1', 'GEN1\n')
    writeFileSync(file732 + '.2', 'GEN0\n')
    origRename732 = fs.renameSync
    let blocked732 = 0
    fs.renameSync = function (from, to) {
      if (String(from) === file732 && String(to) === file732 + '.1') {
        blocked732 += 1
        const err = new Error('P732 injected rename failure')
        err.code = 'EPERM'
        throw err
      }
      return origRename732.call(this, from, to)
    }
    syncBuiltinESMExports()
    let first732 = null
    try {
      first732 = SEC.recordSecretHits({ workspace: ws732, dir: '.dsh-meow', id: 'p732-first', hits: [{ line: 1 }], kinds: ['openai'] })
    } finally {
      fs.renameSync = origRename732
      origRename732 = null
      syncBuiltinESMExports()
    }
    const read732 = (suffix) => existsSync(file732 + suffix) ? readFileSync(file732 + suffix, 'utf8') : null
    ok('P732a 最后一次重命名失败时回执如实返回 null，当前账与两代旧账都原位保住', first732 === null && blocked732 === 1 && read732('') === oldCurrent732 && read732('.1') === 'GEN1\n' && read732('.2') === 'GEN0\n', JSON.stringify({ first: first732, blocked: blocked732, current: read732('')?.length, firstGen: read732('.1'), secondGen: read732('.2') }))
    const retry732 = SEC.recordSecretHits({ workspace: ws732, dir: '.dsh-meow', id: 'p732-retry', hits: [{ line: 1 }], kinds: ['openai'] })
    const current732 = read732('') ?? ''
    ok('P732b 故障解除后重试成功：上一代归档到 .2，旧当前归档到 .1，新命中写回当前账', Boolean(retry732) && read732('.1') === oldCurrent732 && read732('.2') === 'GEN1\n' && current732.includes('"id":"p732-retry"') && !current732.includes('p732-first') && !existsSync(file732 + '.2.rotating'), JSON.stringify({ retry: Boolean(retry732), firstLen: read732('.1')?.length, secondGen: read732('.2'), appended: current732.includes('p732-retry'), parked: existsSync(file732 + '.2.rotating') }))
  } finally {
    if (origRename732) { fs.renameSync = origRename732; syncBuiltinESMExports() }
    try { rmSync(ws732, { recursive: true, force: true }) } catch {}
  }
}

console.log('')
if (fail > 0) {
  console.log(`FAILED  passed ${pass} / failed ${fail}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-redact（${pass}/${pass}）`)
}
