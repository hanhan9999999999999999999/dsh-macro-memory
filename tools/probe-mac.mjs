#!/usr/bin/env node
/**
 * probe-mac.mjs —— mac 适配账（0.20.0 新增，PLAN-MAC）
 *
 * 这份探针回答的不是「mac 上跑得起来吗」（开发机只有 Windows，答不了），
 * 而是「该有的平台分支在不在、推演出来的东西对不对、判据自己会不会红」。
 *
 * 记账口径（与 docs/PLAN-MAC.md 一一对应）：
 *   M1 平台辅助函数：判定、UDS 字节上限、NFD→NFC、打开浏览器、GUI PATH
 *   M2 UDS 加固与客户端回退（建 socket 前量字节、0600、回退码表）
 *   M3 NFD→NFC 进信任哈希与工作区键
 *   M4 后台常驻 daemonSpec（launchd / systemd / schtasks）与「默认不装」
 *   M5 产物链（mac 签名三步）—— 只验计划，不验 mac 真机
 *
 * 全程只读：不装服务、不启进程、不写盘（daemon 的 dry-run 在临时目录里跑）。
 * 跑法：node tools/probe-mac.mjs
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { root } from './_root.mjs'

let pass = 0
const bad = []
function ok(name, cond, detail) {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}${detail === undefined ? '' : `：${detail}`}`)
  } else {
    bad.push(name)
    console.log(`FAIL  ${name}${detail === undefined ? '' : `：${detail}`}`)
  }
}

const read = (rel) => {
  const p = join(root, rel)
  return existsSync(p) ? readFileSync(p, 'utf8') : ''
}
const exists = (rel) => existsSync(join(root, rel))
function walk(dir) {
  const out = []
  for (const e of readdirSync(join(root, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`
    if (e.isDirectory()) out.push(...walk(rel))
    else if (e.isFile() && e.name.endsWith('.js')) out.push(rel)
  }
  return out
}

// ── M1 平台辅助函数 ─────────────────────────────────────────────────────────
const P = await import(new URL('../lib/macro/platform.js', import.meta.url).href)

ok(
  'M1 三平台判定：isMac / isLinux / isWindows 互斥且穷尽',
  P.isMac('darwin') === true && P.isMac('win32') === false && P.isMac('linux') === false &&
    P.isLinux('linux') === true && P.isLinux('darwin') === false && P.isLinux('win32') === false &&
    P.isWindows('win32') === true && P.isWindows('darwin') === false &&
    P.isMac(process.platform) === (process.platform === 'darwin'),
  `本机 ${process.platform}：mac=${P.isMac()} linux=${P.isLinux()} win=${P.isWindows()}`,
)

ok(
  'M1 currentArch 报的是真实架构，不写死',
  P.currentArch() === process.arch && /^(x64|arm64|ia32|arm)$/.test(P.currentArch()),
  P.currentArch(),
)

ok(
  'M1 UDS 字节上限：macOS 104 / Linux 108，默认取当前平台',
  P.udsMaxPathBytes('darwin') === 104 &&
    P.udsMaxPathBytes('linux') === 108 &&
    P.udsMaxPathBytes('win32') === 108 &&
    P.udsMaxPathBytes() === (process.platform === 'darwin' ? 104 : 108),
  `${P.udsMaxPathBytes('darwin')} / ${P.udsMaxPathBytes('linux')}`,
)

const NFD = '/tmp/cafe\u0301/x' // e + ◌́
const NFC = '/tmp/café/x' // é 合成字符
ok(
  'M1 NFD→NFC：同一个路径两种写法归一到同一串（不是把所有字符都重排）',
  P.normalizePathNFC(NFD) === NFC &&
    P.normalizePathNFC(NFC) === NFC &&
    P.normalizePathNFC('') === '' &&
    P.normalizePathNFC(undefined) === '' &&
    P.normalizePathNFC('/tmp/中文/路径') === '/tmp/中文/路径',
  `${JSON.stringify(P.normalizePathNFC(NFD))}`,
)

const openWin = P.browserOpenSpec('http://127.0.0.1:1/?t=a&b=c', 'win32')
const openMac = P.browserOpenSpec('http://127.0.0.1:1/?t=a&b=c', 'darwin')
const openLin = P.browserOpenSpec('http://127.0.0.1:1/?t=a&b=c', 'linux')
ok(
  'M1 打开浏览器：win32 走 cmd /c start 且 URL 整体加引号、darwin 走 open、linux 走 xdg-open',
  openWin.command === 'cmd' && openWin.args.join(' ') === '/c start "" "http://127.0.0.1:1/?t=a&b=c"' &&
    openMac.command === 'open' && openMac.args.length === 1 && openMac.args[0].endsWith('/?t=a&b=c') &&
    openLin.command === 'xdg-open' && openLin.args.length === 1,
  `${openWin.command} / ${openMac.command} / ${openLin.command}`,
)
ok(
  'M1 打开浏览器：非 http(s) 与含引号的 URL 一律拒绝',
  P.browserOpenSpec('file:///etc/passwd', 'win32') === null &&
    P.browserOpenSpec('javascript:alert(1)', 'win32') === null &&
    P.browserOpenSpec('http://x/?a="b"', 'win32') === null &&
    P.browserOpenSpec('https://ok.example/?a=1') !== null,
  'file/javascript/quote → null',
)

const gui = P.macGuiPath('/custom/bin:/opt/homebrew/bin')
const guiEmpty = P.macGuiPath('')
ok(
  'M1 GUI PATH：Homebrew 与系统目录排在前、去重、调用方路径接在后面',
  gui.startsWith('/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin') &&
    gui.endsWith(':/custom/bin') &&
    gui.split(':').filter((d) => d === '/opt/homebrew/bin').length === 1 &&
    guiEmpty.split(':').length === 7,
  `${gui.split(':').length} 段`,
)

const facts = P.hostFacts()
ok(
  'M1 hostFacts 补上 isMac / isLinux / arch，且 isWindows 仍与平台一致',
  facts.isMac === (process.platform === 'darwin') &&
    facts.isLinux === (process.platform === 'linux') &&
    facts.isWindows === (process.platform === 'win32') &&
    facts.arch === process.arch,
  `mac=${facts.isMac} linux=${facts.isLinux} win=${facts.isWindows} arch=${facts.arch}`,
)

const LIB = walk('lib')
const platHits = LIB.filter((f) => f !== 'lib/macro/platform.js' && /process\.platform|process\.arch/.test(read(f)))
ok(
  'M1 平台事实只在 platform.js 里读：别的 lib 文件不许再问一次 process.platform/arch',
  platHits.length === 0,
  platHits.length === 0 ? `${LIB.length} 份 lib 文件` : platHits.join('、'),
)

// 阴性对照：判据对着故意写坏的样本必须判红
const badGui = '/opt/homebrew/bin:/usr/bin:/opt/homebrew/bin' // 有重复
const badJudge = (s) => {
  const parts = s.split(':')
  return new Set(parts).size === parts.length && parts[0] === '/opt/homebrew/bin'
}
ok(
  'M1 阴性对照：macGuiPath 判据对「有重复」的坏样本判红、对真实输出判绿',
  badJudge(badGui) === false && badJudge(P.macGuiPath('')) === true,
  `坏样本→${badJudge(badGui)}，真实输出→${badJudge(P.macGuiPath(''))}`,
)

// ── M2 UDS 加固与客户端回退 ────────────────────────────────────────────────
const serveSrc = read('lib/core/serve.js')
const clientSrc = read('lib/core/client.js')

ok(
  'M2 建 socket 前量字节：超 sun_path 上限就只留 TCP，并把原因写进 serve.json',
  /Buffer\.byteLength\(candidateSock, 'utf8'\) >= udsMaxPathBytes\(\)/.test(serveSrc) &&
    /socketSkipped = 'too-long'/.test(serveSrc) &&
    /\.\.\.\(socketSkipped \? \{ socketSkipped \} : \{\}\)/.test(serveSrc),
  'serve.js',
)

ok(
  'M2 UDS 文件权限 0600，关闭时连空闲连接一起清',
  /fs\.chmodSync\(candidateSock, 0o600\)/.test(serveSrc) &&
    /closeIdleConnections\?\.\(\)/.test(serveSrc) &&
    /closeAllConnections\?\.\(\)/.test(serveSrc),
  'serve.js',
)

const fallbackCodes = clientSrc.match(/UDS_FALLBACK_CODES = new Set\(\[([^\]]+)\]\)/)
const fallbackList = fallbackCodes ? fallbackCodes[1].split(',').map((s) => s.trim().replace(/^'|'$/g, '')).filter(Boolean) : []
ok(
  'M2 客户端先 UDS 再回退 TCP：回退码表覆盖 7 个「路不通」码，业务错不吞',
  fallbackList.length === 7 &&
    ['ENOENT', 'ECONNREFUSED', 'EACCES', 'ENOTSOCK', 'EPERM', 'EINVAL', 'ENAMETOOLONG'].every((c) => fallbackList.includes(c)) &&
    /return requestOnce\(\{ \.\.\.base, socketPath: info\.socketPath \}, payload\)/u.test(clientSrc) &&
    /if \(!hasTcp \|\| !UDS_FALLBACK_CODES\.has\(err\?\.code\)\) throw err/u.test(clientSrc) &&
    /return requestOnce\(tcpOptions\(\), payload\)[\s\S]{0,500}?status === 401 && hasTcp/u.test(clientSrc),
  fallbackList.join('/'),
)

// 功能断言：原子写发现文件（临时文件改名，不留 .tmp；publish=false 一个字节都不写）
const tmpDir = mkdtempSync(join(tmpdir(), 'probe-mac-'))
try {
  const C = await import(new URL('../lib/core/client.js', import.meta.url).href)
  const file = C.writeServeInfo(tmpDir, { token: 'tok-12345678', url: 'http://127.0.0.1:1/', socketPath: '/tmp/s.sock' })
  const back = C.readServeInfo(tmpDir)
  const leftovers = readdirSync(tmpDir).filter((n) => n.endsWith('.tmp'))
  const notPublished = C.writeServeInfo(tmpDir, { token: 'tok-abcdefgh', url: 'http://127.0.0.1:2/' }, { publish: false })
  const stillFirst = C.readServeInfo(tmpDir)
  ok(
    'M2 发现文件原子写：写完能读回、不留 .tmp、publish=false 不落盘',
    Boolean(file) && back?.token === 'tok-12345678' && leftovers.length === 0 &&
      notPublished === null && stillFirst?.token === 'tok-12345678',
    `剩 .tmp ${leftovers.length} 个`,
  )
  rmSync(tmpDir, { recursive: true, force: true })
} catch (err) {
  rmSync(tmpDir, { recursive: true, force: true })
  ok('M2 发现文件原子写：写完能读回、不留 .tmp、publish=false 不落盘', false, String(err?.message ?? err))
}

// 阴性对照：把「有没有量字节」这条判据对着故意写坏的样本跑一遍，必须判红
const guardJudge = (src) => /Buffer\.byteLength\(candidateSock, 'utf8'\) >= udsMaxPathBytes\(\)/.test(src)
ok(
  'M2 阴性对照：量字节判据对「直接 listen 不量长度」的坏样本判红',
  guardJudge("uds.listen(path.join(dataDir, 'serve.sock'))") === false && guardJudge(serveSrc) === true,
  '坏样本→false，真实 serve.js→true',
)

// ── M3 NFD→NFC 进信任哈希与工作区键 ──────────────────────────────────────
const T = await import(new URL('../lib/core/trust.js', import.meta.url).href)
const nfdWs = '/Users/tester/文档/cafe\u0301'
const nfcWs = '/Users/tester/文档/café'
ok(
  'M3 同一个工作区两种写法（NFD / NFC）算出同一个信任标记路径',
  T.markerPathOf(nfdWs, '/Users/tester/.dsh') === T.markerPathOf(nfcWs, '/Users/tester/.dsh') &&
    T.normalizeWorkspacePath(nfdWs) === T.normalizeWorkspacePath(nfcWs),
  T.markerPathOf(nfdWs, '/Users/tester/.dsh').split(/[\\/]/).pop(),
)

ok(
  'M3 归一没有顺手改别的：Windows 反斜杠与大小写规则原样保留',
  T.normalizeWorkspacePath('C:\\Users\\Tester\\WS\\') === 'c:/users/tester/ws' &&
    T.normalizeWorkspacePath('/a/b//') === '/a/b',
  T.normalizeWorkspacePath('C:\\Users\\Tester\\WS\\'),
)

const engineSrc = read('lib/core/engine.js')
const wsSites = engineSrc.split('\n').filter((l) => l.includes('path.resolve(cwd)'))
ok(
  'M3 引擎里所有工作区键都先归一再算（6 处，漏一处就分家）',
  wsSites.length === 6 && wsSites.every((l) => l.includes('normalizePathNFC(path.resolve(cwd))')) &&
    /const cwd = normalizePathNFC\(path\.resolve\(execOptions\.cwd/.test(engineSrc),
  `${wsSites.length} 处`,
)

// 阴性对照：判据要对着「两种写法算出来的键」本身，不能再借 markerPathOf（它内部已经归一）
const nfcJudge = (fn) => fn(nfdWs) === fn(nfcWs)
const oldImpl = (s) => String(s).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
ok(
  'M3 阴性对照：判据对「只小写不归一」的旧实现判红',
  nfcJudge((s) => s) === false && nfcJudge(oldImpl) === false && nfcJudge(T.normalizeWorkspacePath) === true,
  `恒等→${nfcJudge((s) => s)} 旧实现→${nfcJudge(oldImpl)} 现实现→${nfcJudge(T.normalizeWorkspacePath)}`,
)

// ── M4 后台常驻：服务文件推演 + dry-run 零副作用 + 卸载不碰库 ───────────────
const D = await import(new URL('../lib/core/daemon.js', import.meta.url).href)
const specMac = D.daemonSpec({ platform: 'darwin', dataDir: '/Users/t/.dsh/meow', home: '/Users/t', uid: 501, cwd: '/Users/t/work', port: 7777, env: { PATH: '/usr/bin' } })
const specLin = D.daemonSpec({ platform: 'linux', dataDir: '/home/t/.dsh/meow', home: '/home/t', cwd: '/home/t/work', env: { PATH: '/usr/bin' } })
const specWin = D.daemonSpec({ platform: 'win32', dataDir: 'C:\\t\\.dsh\\meow', home: 'C:\\Users\\t', cwd: 'C:\\t\\work', env: { PATH: 'C:\\Windows' } })

ok(
  'M4 launchd plist：RunAtLoad、退出即重启、日志进数据目录、PATH 补 Homebrew',
  specMac.kind === 'launchd' &&
    specMac.servicePath === '/Users/t/Library/LaunchAgents/io.macro-memory.serve.plist' &&
    /<key>RunAtLoad<\/key>\s*<true\/>/.test(specMac.content) &&
    /<key>SuccessfulExit<\/key>\s*<false\/>/.test(specMac.content) &&
    specMac.content.includes('<string>/Users/t/.dsh/meow/serve.log</string>') &&
    specMac.content.includes('<string>/opt/homebrew/bin:/opt/homebrew/sbin') &&
    specMac.installCmd[1][0] === 'launchctl' && specMac.installCmd[1][1].includes('gui/501'),
  specMac.servicePath,
)

ok(
  'M4 systemd --user：ExecStart 逐参转义、失败重启、日志 append 到数据目录',
  specLin.kind === 'systemd-user' &&
    specLin.servicePath === '/home/t/.config/systemd/user/macro-memory-serve.service' &&
    /^ExecStart=.* serve --data-dir \/home\/t\/\.dsh\/meow --cwd \/home\/t\/work$/m.test(specLin.content) &&
    /Restart=on-failure/.test(specLin.content) &&
    /StandardOutput=append:\/home\/t\/\.dsh\/meow\/serve\.log/.test(specLin.content) &&
    /WantedBy=default\.target/.test(specLin.content),
  specLin.servicePath,
)

ok(
  'M4 计划任务：写 VBS 启动器、隐藏窗口、ONLOGON 注册',
  specWin.kind === 'schtasks' &&
    specWin.servicePath.replace(/\\/g, '/').endsWith('/.dsh/meow/serve-launcher.vbs') &&
    /WScript\.Shell/.test(specWin.content) &&
    /, 0, False/.test(specWin.content) &&
    specWin.installCmd[0][1].includes('/SC') && specWin.installCmd[0][1].includes('ONLOGON') &&
    specWin.programArgs[0].length > 0 && specWin.programArgs.includes('serve'),
  specWin.servicePath,
)

// 任务名按 dataDir 区分：两个数据目录不能互相覆盖，卸载也不能顺走对方的自启。
const winOther = D.daemonSpec({ platform: 'win32', dataDir: 'C:\\t\\.dsh\\other', home: 'C:\\Users\\t' })
ok(
  'M4 计划任务名带 dataDir 短哈希：两个数据目录不同名，命令与标签一致',
  /^MacroMemoryServe-[0-9a-f]{8}$/.test(specWin.label) &&
    specWin.label !== winOther.label &&
    D.winTaskName('C:\\t\\.dsh\\meow') === D.winTaskName('c:\\t\\.dsh\\MEOW') &&
    specWin.installCmd[0][1].includes(specWin.label) &&
    specWin.uninstallCmd[0][1].includes(specWin.label) &&
    specWin.legacyLabel === 'MacroMemoryServe',
  [specWin.label, winOther.label],
)

ok(
  'M4 端口只在显式给了才进命令行（0 不写 --port，避免每次换端口）',
  specMac.programArgs.includes('--port') &&
    specMac.programArgs.includes('7777') &&
    D.daemonSpec({ platform: 'darwin', dataDir: '/x', home: '/t', port: 0 }).programArgs.includes('--port') === false,
  specMac.programArgs.slice(-2).join(' '),
)

const dtmp = mkdtempSync(join(tmpdir(), 'probe-mac-daemon-'))
try {
  const sentinel = join(dtmp, 'memory.db')
  writeFileSync(sentinel, 'sentinel: 记忆库不许被卸载服务吃掉\n')
  const pre = D.installDaemon({ platform: 'darwin', dataDir: dtmp, home: dtmp, uid: 501, dryRun: true, env: { PATH: '/usr/bin' } })
  const afterDry = existsSync(pre.spec.servicePath)
  const real = D.installDaemon({ platform: 'darwin', dataDir: dtmp, home: dtmp, uid: 501, skipOs: true, env: { PATH: '/usr/bin' } })
  const wrote = existsSync(real.spec.servicePath) && readFileSync(real.spec.servicePath, 'utf8').includes('io.macro-memory.serve')
  const skipped = real.activated === false && /跳过/.test(String(real.warning))
  const del = D.uninstallDaemon({ platform: 'darwin', dataDir: dtmp, home: dtmp, uid: 501, skipOs: true, env: { PATH: '/usr/bin' } })
  ok(
    'M4 dry-run 一个字节不写；真装（skipOs）写服务文件但不激活；卸载删服务文件、记忆库原样',
    pre.dryRun === true && afterDry === false && wrote && skipped &&
      del.removed === true && existsSync(del.spec.servicePath) === false && existsSync(sentinel),
    `dryRun落盘=${afterDry} 真装=${wrote} 卸载删=${del.removed}`,
  )
} catch (err) {
  ok('M4 dry-run 一个字节不写；真装（skipOs）写服务文件但不激活；卸载删服务文件、记忆库原样', false, String(err?.message ?? err))
} finally {
  rmSync(dtmp, { recursive: true, force: true })
}

// 阴性对照：judge 必须能对「没写 RunAtLoad」的坏 plist 判红
const plistJudge = (s) => /<key>RunAtLoad<\/key>\s*<true\/>/.test(s) && /<key>SuccessfulExit<\/key>\s*<false\/>/.test(s)
ok(
  'M4 阴性对照：plist 判据对缺 KeepAlive 的坏样本判红',
  plistJudge('<plist><dict><key>Label</key><string>x</string></dict></plist>') === false && plistJudge(specMac.content) === true,
  '坏样本→false，真实 plist→true',
)

// ── M5 产物链：mac 签名三步 + SEA 垫片 ───────────────────────────────────
const seaSrc = read('tools/build-sea.mjs')
const entrySrc = read('tools/sea-entry.cjs')
const iUnsign = seaSrc.indexOf('--remove-signature')
const iInject = seaSrc.indexOf('NODE_SEA_BLOB')
const iResign = seaSrc.indexOf("['--force', '--sign', '-', binFile]")
ok(
  'M5 mac 产物三步齐全且顺序对：先摘签名 → 注入（带 NODE_SEA 段名）→ 补临时签名',
  iUnsign > 0 && iInject > iUnsign && iResign > iInject &&
    /--macho-segment-name/.test(seaSrc) && /'NODE_SEA'/.test(seaSrc) &&
    /codesign --force --sign -/.test(seaSrc),
  `摘=${iUnsign} 注入=${iInject} 补签=${iResign}`,
)

ok(
  'M5 SEA 引导器：临时目录按 uid 分家、先解后 rename、用 CJS 垫片转发 ESM、自报 SEA 路径',
  /process\.getuid\(\)/.test(entrySrc) &&
    /'macro-memory-sea-' \+ stamp \+ uid/.test(entrySrc) &&
    /renameSync\(stage, base\)/.test(entrySrc) &&
    /_sea_boot\.cjs/.test(entrySrc) &&
    /createRequire\(entry\)\(bootShim\)/.test(entrySrc) &&
    /MACRO_MEMORY_SEA_BIN = process\.execPath/.test(entrySrc),
  'sea-entry.cjs',
)

// 阴性对照：判据必须能对「不摘签名直接注入」的坏样本判红
const orderJudge = (src) => {
  const a = src.indexOf('--remove-signature')
  const b = src.indexOf('NODE_SEA_BLOB')
  return a > 0 && b > a
}
ok(
  'M5 阴性对照：三步顺序判据对「跳过摘签名」的坏样本判红',
  orderJudge("npx postject bin NODE_SEA_BLOB blob --sentinel-fuse x") === false && orderJudge(seaSrc) === true,
  '坏样本→false，真实 build-sea→true',
)

// ── 这台机器的实况（不判红，只报） ────────────────────────────────────────
console.log('')
console.log(`INFO  源树：${root}（分隔符 ${JSON.stringify(sep)}）`)
console.log(`INFO  平台：${facts.platformName} ${facts.arch}，node ${facts.node}`)
console.log(`INFO  宏目录：${facts.macroHome}`)

console.log('')
if (bad.length) {
  console.log(`FAILED  passed ${pass} / failed ${bad.length}`)
  for (const b of bad) console.log('  ✗ ' + b)
  process.exitCode = 1
} else {
  console.log(`ALL PASS  probe-mac：${pass}/${pass}`)
}
