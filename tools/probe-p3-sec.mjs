#!/usr/bin/env node
/**
 * P3 组（2026-12-13 全量审查第三批）：外壳与边界。
 *
 * 这一支测的是「进程边界上的小事」：CSP 与 ?api= 收窄、断连结算、UNC 拒绝、
 * 快照 key 归一、口令命中文件轮转、注入截断不劈代理对、路径解析、服务卸载幂等。
 * 全部走纯函数或临时目录，不装引擎、不联网。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { root } from './_root.mjs'
import { dirKeyOf, legacyDirKeyOf, macroHome, neighborSeenPath, neighborSuspectPath, neighborFixesPath } from '../lib/macro/store.js'
import { snapshotDir, versionDir } from '../lib/macro/snapshot.js'
import { experienceInboxPath } from '../lib/macro/experience-inbox.js'
import { recordSecretHits } from '../lib/macro/secret.js'
import { normalizeWorkspacePath } from '../lib/core/trust.js'
import { defaultDataDir, resolveDataDir } from '../lib/core/paths.js'
import { daemonSpec, installDaemon } from '../lib/core/daemon.js'

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass++
    console.log(`PASS  ${name}${detail ? `  ${detail}` : ''}`)
  } else {
    fail++
    console.log(`FAIL  ${name}  ${detail}`)
  }
}

const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8')
const httpSrc = read('vendor/dsh-memory-nebula/lib/host/http.js')
const apiSrc = read('vendor/dsh-memory-nebula/lib/web/api.js')
const bpSrc = read('vendor/dsh-memory-nebula/lib/host/blueprint.js')

// ── P3-1 CSP 不再放行本机任意端口 ───────────────────────────────
check(
  'P3-1a CSP 的 script-src/connect-src 不再有 127.0.0.1:*',
  !httpSrc.includes('http://127.0.0.1:*'),
  '任意本机端口 = 任意 dev server 都能被当成后端',
)
check(
  'P3-1b CSP 只额外放行独立引擎 7890',
  /const STANDALONE_ENGINE_ORIGIN = 'http:\/\/127\.0\.0\.1:7890'/.test(httpSrc) &&
    (httpSrc.match(/\$\{STANDALONE_ENGINE_ORIGIN\}/g) || []).length >= 2,
)

// ── P3-15 ?api= 白名单与 CSP 同口径 ─────────────────────────────
check(
  'P3-15 api.js 的 ?api= 只接受独立引擎地址，其它值警告后忽略',
  apiSrc.includes("const STANDALONE_BASE = 'http://127.0.0.1:7890'") &&
    apiSrc.includes('忽略 ?api='),
)

// ── P3-17 2xx 非 JSON 给可读错误，而不是裸 SyntaxError ───────────
check(
  'P3-17 非 JSON 响应体的错误带路径与状态码',
  apiSrc.includes("'返回的不是 JSON（HTTP '") && apiSrc.includes('u.pathname'),
)

// ── P3-3 请求体读取在客户端断开时也要结算 ───────────────────────
{
  const abortCount = (httpSrc.match(/req\.on\('aborted'/g) || []).length
  const closeCount = (httpSrc.match(/req\.on\('close'/g) || []).length
  check('P3-3 readBody/readForm 都监听 aborted 与 close', abortCount >= 2 && closeCount >= 2, `aborted=${abortCount} close=${closeCount}`)
}

// ── P3-12 UNC / 设备路径在 existsSync 之前被拒 ──────────────────
check(
  'P3-12 工作区校验在 resolve 前后各拦一次 \\\\host 与 \\\\?\\',
  (bpSrc.match(/if \(\/\^\[\\\\\/\]\{2\}\/\.test\(/g) || []).length >= 2,
)

// ── P3-21 快照 key 对分隔符与盘符大小写不敏感 ───────────────────
{
  const a = dirKeyOf('E:\\proj\\sub')
  const b = dirKeyOf('e:/proj/sub')
  check('P3-21 E:\\proj\\sub 与 e:/proj/sub 是同一个快照目录', a === b, `${a} vs ${b}`)
  const base = dirKeyOf('E:/proj/sub', { path: true })
  const variants = ['E:\\proj\\sub\\', 'e:/proj/./sub', 'E:/proj/other/../sub', 'E://proj//sub/']
  check(
    'P3-21b 尾斜杠、点段和重复斜杠也归一成同一个快照目录',
    variants.every((v) => dirKeyOf(v, { path: true }) === base),
    variants.map((v) => `${v}→${dirKeyOf(v, { path: true })}`).join(' | '),
  )
  const snapSrc = read('lib/macro/snapshot.js')
  check(
    'P3-21c 快照与版本目录都走 path:true，且不同目录仍各有各的 key',
    (snapSrc.match(/dirKeyOf\(workspace, \{ path: true \}\)/g) || []).length >= 2 &&
      dirKeyOf('E:/proj/sub', { path: true }) !== dirKeyOf('E:/proj/sub2', { path: true }),
  )
}

// ── P3-22 已核对：不是缺陷 ──────────────────────────────────────
// 原判据说 `renameSync(file, file+'.1')` 在 Windows 上会因目标已存在而失败。
// 实测 Node 24 的 renameSync 走 MoveFileExW(MOVEFILE_REPLACE_EXISTING)，会覆盖，
// 轮转本来就成功；原来的写法没有 bug，改动已撤回。这里留一个行为回归：轮转后
// `.1` 就是上一代文件、新文件是新的一代。它测的是既有行为，不是新修的东西。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mm-p3-'))
  try {
    fs.writeFileSync(path.join(dir, 'memory.db'), '')
    const file = path.join(dir, 'secret-hits.jsonl')
    fs.writeFileSync(file, 'x'.repeat(300 * 1024), 'utf8')
    fs.writeFileSync(`${file}.1`, 'old', 'utf8')
    const res = recordSecretHits({ workspace: dir, dir: '.', id: 'm1', hits: [{ line: 3 }], kinds: ['api_key'] })
    const rotated = fs.existsSync(`${file}.1`) && fs.statSync(`${file}.1`).size >= 300 * 1024
    const fresh = fs.existsSync(file) && fs.readFileSync(file, 'utf8').includes('"m1"')
    check('P3-22 命中文件超限轮转后 .1 是上一代、新文件写进本次记录', Boolean(res) && rotated && fresh, `res=${Boolean(res)} rotated=${rotated} fresh=${fresh}`)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

// ── P3-25 注入截断按码点，不劈代理对 ────────────────────────────
{
  const ambientSrc = read('lib/macro/ambient.js')
  check('P3-25 clip 按码点切片（Array.from）', /const chars = Array\.from\(t\)/.test(ambientSrc))
}

// ── P3-28 信任键折叠 . 与 .. ────────────────────────────────────
{
  check(
    'P3-28 D:/a/../b/./c 与 D:/b/c 同一信任键',
    normalizeWorkspacePath('D:/a/../b/./c') === normalizeWorkspacePath('D:/b/c'),
    normalizeWorkspacePath('D:/a/../b/./c'),
  )
  check(
    'P3-28 相对路径的 .. 按 POSIX 折叠（a/../../b → ../b）',
    normalizeWorkspacePath('a/../../b') === '../b',
    normalizeWorkspacePath('a/../../b'),
  )
}

// ── P3-27 数据目录解析成绝对路径 ────────────────────────────────
{
  const rel = defaultDataDir({ platform: 'win32', env: { MACRO_MEMORY_HOME: 'relative-data' }, home: 'C:/Users/x' })
  // [local-patch 2026-12-13] 目标平台是 win32，判别也要用 win32 口径：Linux 的 posix
  // path.isAbsolute 不认 `\tmp\...`，会把正确解析判红。
  check('P3-27 相对 MACRO_MEMORY_HOME 解析成绝对路径', path.win32.isAbsolute(rel), rel)
  const explicit = resolveDataDir({ platform: 'win32', dir: 'rel/dir', env: {}, home: 'C:/Users/x' })
  check('P3-27 显式 dir 也解析成绝对路径', path.win32.isAbsolute(explicit), explicit)
}

// ── P3-32 服务安装结果与卸载幂等 ────────────────────────────────
{
  const binSrc = read('bin/macro-memory.mjs')
  check('P3-32 卸载没装过的服务也返回 0（可重复执行）', binSrc.includes('没有可卸载的'))
  const daemonSrc = read('lib/core/daemon.js')
  check('P3-32 installDaemon 的 ok 跟随 activated，不再恒为 true', /ok: activated, dryRun: false/.test(daemonSrc))
}

// ── P451 systemd Exec 行里的 $ 不能当变量展开 ───────────────────
{
  const spec = daemonSpec({
    platform: 'linux',
    home: '/home/t',
    dataDir: '/data/$cash%dir',
    cwd: '/work/$proj%x',
    execPath: '/opt/node',
    entryScript: '/app/$entry%file.js',
    env: {},
  })
  const lines = spec.content.split('\n')
  const exec = lines.find((l) => l.startsWith('ExecStart=')) || ''
  const wd = lines.find((l) => l.startsWith('WorkingDirectory=')) || ''
  check(
    'P451a ExecStart 把 $ 写成 $$、% 写成 %%',
    exec.includes('/app/$$entry%%file.js') &&
      exec.includes('/data/$$cash%%dir') &&
      exec.includes('/work/$$proj%%x') &&
      !/(?<!\$)\$(?!\$)/.test(exec),
    exec,
  )
  check(
    'P451b WorkingDirectory 只转义 %，路径里的 $ 保持原样',
    wd.includes('/work/$proj%%x') && !wd.includes('$$'),
    wd,
  )
  const plain = daemonSpec({
    platform: 'linux',
    home: '/home/t',
    dataDir: '/home/t/.dsh/meow',
    cwd: '/home/t/work',
    execPath: '/usr/bin/node',
    entryScript: '',
    env: {},
  })
  check(
    'P451c 普通 Linux 路径的 ExecStart 保留静默参数',
    plain.content.includes('ExecStart=/usr/bin/node serve --data-dir /home/t/.dsh/meow --quiet --cwd /home/t/work'),
    '',
  )
}

// ── P436 Windows 计划任务 /Run 失败不能算激活成功 ────────────────
{
  const daemonSrc = read('lib/core/daemon.js')
  if (process.platform === 'win32') {
    const dtmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-p436-'))
    try {
      const calls = []
      const fakeRun = (runOk) => (cmd, argv) => {
        calls.push(argv.join(' '))
        if (argv.includes('/Query')) return { status: 1, stdout: '', stderr: '' }
        if (argv.includes('/Run')) return runOk
          ? { status: 0, stdout: '', stderr: '' }
          : { status: 1, stdout: '', stderr: 'Access is denied.' }
        return { status: 0, stdout: '', stderr: '' }
      }
      const bad = installDaemon({ platform: 'win32', dataDir: dtmp, home: dtmp, run: fakeRun(false), env: process.env })
      check(
        'P436a Windows /Run 失败时 activated=false、ok=false 并给出警告',
        bad.ok === false && bad.activated === false && /Access is denied|Run/.test(String(bad.warning)) && fs.existsSync(bad.servicePath),
        `ok=${bad.ok} activated=${bad.activated} warning=${String(bad.warning ?? '').slice(0, 60)}`,
      )
      const good = installDaemon({ platform: 'win32', dataDir: dtmp, home: dtmp, run: fakeRun(true), env: process.env })
      check(
        'P436b Windows /Run 成功才 activated=true、ok=true 且真的调用了 /Run',
        good.ok === true && good.activated === true && calls.some((c) => c.includes('/Run')),
        `ok=${good.ok} activated=${good.activated}`,
      )
    } finally {
      fs.rmSync(dtmp, { recursive: true, force: true })
    }
  } else {
    check(
      'P436a 源级：Windows 分支使用 /Run 返回码并用它设置 activated',
      /const start = run\(spec\.installCmd\[1\]\[0\], spec\.installCmd\[1\]\[1\]\)[\s\S]{0,160}if \(start\.status === 0\)/.test(daemonSrc),
    )
    check('P436b 源级：激活失败会写入 warning', /warning = String\(start\.stderr/.test(daemonSrc))
  }
}

// ── P632 工作区目录键不能靠 32 位截断区分持久化数据 ─────────────────
{
  const a = 'e:/p/洂丆一一一一一一'
  const b = 'e:/p/计下一一一一一一'
  const ka = dirKeyOf(a, { path: true })
  const kb = dirKeyOf(b, { path: true })
  check('P632a 不同工作区即使压平后可读段相同也不共用目录键', ka !== kb, `${ka} vs ${kb}`)
  check('P632b 新目录键保留 64 位摘要后缀', /-[0-9a-f]{16}$/.test(ka) && /-[0-9a-f]{16}$/.test(kb), `${ka} | ${kb}`)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-p632-'))
  const oldHome = process.env.DSH_HOME
  try {
    process.env.DSH_HOME = tmp
    const oldWs = 'E:/fixture/legacy-workspace'
    const oldPathKey = legacyDirKeyOf(oldWs, { path: true })
    const oldFiles = [
      [path.join(tmp, 'macro-memory', 'snapshots', oldPathKey), () => snapshotDir(oldWs)],
      [path.join(tmp, 'macro-memory', 'versions', oldPathKey), () => versionDir(oldWs)],
      [path.join(tmp, 'macro-memory', 'neighbor-seen', `${legacyDirKeyOf('legacy-session', { keep: 'head' })}.json`), () => neighborSeenPath('legacy-session')],
      [path.join(tmp, 'macro-memory', 'neighbor-suspect', `${oldPathKey}.json`), () => neighborSuspectPath(oldWs)],
      [path.join(tmp, 'macro-memory', 'neighbor-fixes', `${oldPathKey}.json`), () => neighborFixesPath(oldWs)],
    ]
    for (const [oldFile] of oldFiles) {
      fs.mkdirSync(path.dirname(oldFile), { recursive: true })
      fs.writeFileSync(oldFile, 'legacy')
    }
    const oldChoices = oldFiles.map(([oldFile, choose]) => [oldFile, choose()])
    check('P632c 已有旧快照、版本目录和三类邻域账本仍沿原路径读写',
      oldChoices.every(([oldFile, chosen]) => fs.existsSync(oldFile) && path.resolve(chosen) === path.resolve(oldFile)),
      oldChoices.map(([, chosen]) => path.basename(chosen)).join(' | '))
    const newWs = 'E:/fixture/new-workspace'
    check('P632d 新工作区使用独立的新格式路径，不借用旧目录',
      snapshotDir(newWs) === path.join(tmp, 'macro-memory', 'snapshots', dirKeyOf(newWs, { path: true })) &&
      versionDir(newWs) === path.join(tmp, 'macro-memory', 'versions', dirKeyOf(newWs, { path: true })) &&
      neighborSeenPath('new-session') === path.join(tmp, 'macro-memory', 'neighbor-seen', `${dirKeyOf('new-session', { keep: 'head' })}.json`) &&
      neighborSuspectPath(newWs) === path.join(tmp, 'macro-memory', 'neighbor-suspect', `${dirKeyOf(newWs, { path: true })}.json`) &&
      neighborFixesPath(newWs) === path.join(tmp, 'macro-memory', 'neighbor-fixes', `${dirKeyOf(newWs, { path: true })}.json`))
    const inboxWs = path.join(tmp, 'inbox-workspace')
    const absInbox = path.resolve(inboxWs)
    const oldInbox = path.join(tmp, 'macro-memory', 'experience-inbox', `${legacyDirKeyOf(absInbox, { path: true, max: 72 })}.json`)
    fs.mkdirSync(path.dirname(oldInbox), { recursive: true })
    fs.writeFileSync(oldInbox, 'legacy')
    check('P632e 体验收件箱的旧路径也继续可读', path.resolve(experienceInboxPath(inboxWs)) === path.resolve(oldInbox) && macroHome() === path.join(tmp, 'macro-memory'))
  } finally {
    if (oldHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = oldHome
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}

console.log(`\n${pass} PASS / ${fail} FAIL`)
process.exit(fail === 0 ? 0 : 1)
