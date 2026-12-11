/**
 * 平台事实 —— 插件在 Windows / macOS / Linux 上「路径从哪来、分隔符怎么拼」的唯一出口。
 *
 * 为什么单开一层（0.7.0 · mac 适配）：
 *   这个插件原先只在 Windows 上被真跑过。运行时其实没有一处 Windows-only API，
 *   但「没有」是查出来的、不是保证的：`store.js` 里 `join(homedir(), '.dsh')`、
 *   设置页文案里写着 `D:\data\meow-memory`、自检链里 spawn 的是 `robocopy` 和
 *   `powershell.exe`。前两类在 mac 上仍能跑（只是文案误导），第三类直接跑不起来。
 *   把「平台」收成一个可注入的小模块，好处有三：
 *     1. **可测**：在 Windows 上就能算出 darwin / linux 的路径，不必等一台 mac 到手；
 *     2. **可断言**：探针能挖掉「按平台选 path 实现」这一行，看判定是不是真的会红；
 *     3. **可解释**：用户问「我的库在哪」，`hostFacts()` 直接给出这台机器的答案。
 *
 * 三条约定（改这个文件之前先读）：
 *   1. **`$DSH_HOME` 只在这里读一次**。运行面其余文件一律经 `resolveMacroHome()` 取路径，
 *      「换个 home 只改一处」这条约定从 0.2.21 起没变，只是把「一处」从 store.js 挪到了这里。
 *   2. **平台参数必须能注入**。所有函数都接受 `platform`，默认 `process.platform`；
 *      传 `'darwin'` 时用的是 `path.posix`，所以在 Windows 上也能验证 mac 的推导。
 *   3. **不展开 `~`**。DSH 自己也不展开（`DSH_HOME` 原样当路径用），这里跟着宿主走：
 *      设了就用设的那个字符串，没设才落到 `<home>/.dsh`。擅自展开会让「用户写错了」
 *      变成「看起来能用、其实写到别处」。
 */
import path from 'node:path'
import { homedir } from 'node:os'

/** 三平台里我们承诺支持的两个半：Windows、macOS、Linux（Linux 只承诺「路径与 API 层面成立」）。 */
export const PLATFORMS = ['win32', 'darwin', 'linux']

/**
 * 这台机器是什么平台 —— 全仓唯一问 `process.platform` 的出口。
 *
 * 0.8.0 起 core 层也要按平台算数据目录，但它不该自己再问一次环境：
 * 所有模块统一走这里，自检才能用「只允许一处」这把尺子卡住它。
 */
export function currentPlatform() {
  return process.platform
}

/**
 * 按平台挑 path 实现。
 * Windows 用 `path.win32`（反斜杠、盘符），其余用 `path.posix`——这也是 Node 在那些平台上
 * `node:path` 的真实行为，所以「在 Windows 上算 mac 路径」得到的字符串与真 mac 上一致。
 */
export function pathFor(platform = process.platform) {
  return platform === 'win32' ? path.win32 : path.posix
}

export function isWindows(platform = process.platform) {
  return platform === 'win32'
}

/** macOS 专用分支的开关（launchd、`open`、APFS 归一都靠它）。 */
export function isMac(platform = process.platform) {
  return platform === 'darwin'
}

/** Linux 专用分支的开关（systemd --user、`xdg-open`）。 */
export function isLinux(platform = process.platform) {
  return platform === 'linux'
}

/** 本机 CPU 架构（SEA 产物挑哪个 bundle 时用）。 */
export function currentArch() {
  return process.arch
}

/**
 * Unix 域套接字 `sun_path` 的**字节**上限：macOS 104、Linux 108。
 * 超了 `listen()` 会直接 EINVAL/ENAMETOOLONG，所以建 socket 前必须先量。
 */
export function udsMaxPathBytes(platform = process.platform) {
  return platform === 'darwin' ? 104 : 108
}

/**
 * 路径归一：macOS 的 APFS / Finder 常给 NFD（`e` + 组合重音），
 * 与 NFC 的同一路径字面不同。算信任哈希、比工作区之前统一转 NFC。
 * 只做归一，不改大小写、不换分隔符——那两件事各有各的出口。
 */
export function normalizePathNFC(p) {
  return String(p ?? '').normalize('NFC')
}

/**
 * 「用系统默认程序打开这个 URL」的命令与参数，按平台各一份。
 * 调用方只管 `spawn(spec.command, spec.args)`，不在别处再写 `cmd /c start`。
 */
export function browserOpenSpec(url, platform = process.platform) {
  const target = String(url ?? '')
  // [local-patch 2026-12-11 P3-11] win32 的 `cmd /c start` 会把未加引号的 `&` / `|` / `^` 当成
  // 命令分隔符（`start "" http://x/?a=1&calc` 会顺手起一个 calc）。这里只放行 http/https、
  // 拒绝空白与双引号，并在 win32 上把整段 URL 包进引号；非法 URL 返回 null，调用方跳过打开。
  if (!/^https?:\/\/[^\s"]+$/i.test(target)) return null
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '""', `"${target}"`] }
  if (platform === 'darwin') return { command: 'open', args: [target] }
  return { command: 'xdg-open', args: [target] }
}

/**
 * macOS GUI 进程（Finder / Electron / launchd）拿到的 PATH 极短，
 * 常常没有 Homebrew 的目录，于是 `node`、`git` 一律 ENOENT。
 * 这里把 Homebrew 与系统常用目录排在前面，再接调用方给的 PATH，去重后拼回去。
 */
export function macGuiPath(envPath = '') {
  const defaults = [
    '/opt/homebrew/bin',
    '/opt/homebrew/sbin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ]
  const existing = String(envPath ?? '')
    .split(':')
    .map((s) => s.trim())
    .filter(Boolean)
  const seen = new Set()
  const out = []
  for (const dir of [...defaults, ...existing]) {
    if (seen.has(dir)) continue
    seen.add(dir)
    out.push(dir)
  }
  return out.join(':')
}

/** 人类可读的平台名，用在回执与自检输出里。 */
export function platformName(platform = process.platform) {
  if (platform === 'win32') return 'Windows'
  if (platform === 'darwin') return 'macOS'
  if (platform === 'linux') return 'Linux'
  return String(platform)
}

/**
 * 三平台家目录的**样例形状**：只在「推演非当前平台」时用（自检、探针、文档示例），
 * 绝不写进任何真实路径。探针允许整个 lib/ 只有这一行带盘符——这一行就是许可清单。
 */
export const SAMPLE_HOME = {
  win32: 'C:\\Users\\tester',
  darwin: '/Users/tester',
  linux: '/home/tester',
}

/**
 * 这台机器上「家目录」在哪；平台不是当前平台时给一个**形状正确**的样例值。
 * 样例值只用于推演与自检，绝不写进任何真实路径。
 */
export function homeFor(platform = process.platform) {
  if (platform === process.platform) return homedir()
  return SAMPLE_HOME[platform] ?? SAMPLE_HOME.linux
}

/**
 * DSH 的家目录：`$DSH_HOME` 优先，否则 `<home>/.dsh`。
 *
 * 与宿主同一套规则（`D:\DSH\DSH NEXT\resources\app.asar` 里
 * `config.dshHome ?? process.env["DSH_HOME"] ?? join(homedir(), ".dsh")`）——
 * 插件不能比宿主更聪明：宿主认 `DSH_HOME`，插件就认；宿主没设就退回家目录。
 * 空串按「没设」处理（`DSH_HOME=` 这种写法在 shell 里很常见，当路径用会写到当前目录）。
 */
export function defaultDshHome(platform = process.platform, env = process.env, home) {
  const P = pathFor(platform)
  const set = typeof env?.DSH_HOME === 'string' ? env.DSH_HOME.trim() : ''
  if (set.length > 0) return set
  return P.join(home ?? homeFor(platform), '.dsh')
}

/**
 * 插件的运行数据目录：`<DSH_HOME>/macro-memory`（成本账本、待补连线、邻域账、快照都在下面）。
 * 这是运行面唯一的路径入口；`store.js` 的 `macroHome()` 只是它的别名。
 */
export function resolveMacroHome({ platform = process.platform, env = process.env, home } = {}) {
  return pathFor(platform).join(defaultDshHome(platform, env, home), 'macro-memory')
}

/**
 * 全局记忆库目录：`<DSH_HOME>/storages/meow-memory`。
 *
 * 这是宿主与 core 共同的「一份真身」：DSH 侧 meow 的 `homeDir: 'dsh-storage'` 解析到的
 * 就是这个路径（`resolveHomeDir('dsh-storage')`），core 必须落到同一处，否则同一台机器上
 * 会出现两个全局库。没有 DSH 的机器上，这个路径就是你 `~/.dsh` 下的 storages，
 * core 的 `detectHomeDir()` 会先看它存不存在，再退到 `~/.dsh-meow`。
 */
export function resolveMemoryHome({ platform = process.platform, env = process.env, home } = {}) {
  return pathFor(platform).join(defaultDshHome(platform, env, home), 'storages', 'meow-memory')
}

/** 设置页里「自定义库位置」的示例文案：三平台都读得懂，不再写死盘符。 */
export const HOME_HINT = '~/.dsh/macro-memory'

/**
 * 这台机器的平台事实，给自检与面板念用。
 * 全是读出来的值，没有推测：`explicitHome` 说的就是「用户有没有自己设 DSH_HOME」。
 */
export function hostFacts() {
  const env = process.env
  const explicitHome = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim().length > 0
  return {
    platform: process.platform,
    platformName: platformName(),
    isWindows: isWindows(),
    isMac: isMac(),
    isLinux: isLinux(),
    arch: currentArch(),
    home: homedir(),
    dshHome: defaultDshHome(),
    macroHome: resolveMacroHome(),
    explicitHome,
    node: process.versions.node,
  }
}
