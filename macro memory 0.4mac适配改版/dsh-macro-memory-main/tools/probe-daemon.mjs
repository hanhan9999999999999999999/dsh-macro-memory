#!/usr/bin/env node
/**
 * 验收：跨平台用户级后台常驻（PLAN-UNIVERSAL §6 / U11）。
 *
 * 全部使用 dryRun 与临时目录，不在真实系统里注册任何后台任务：
 *   D1 macOS launchd plist 生成与路径/PATH/XML 转义
 *   D2 Linux systemd --user unit 生成（含 XDG_CONFIG_HOME）
 *   D3 Windows 计划任务与隐藏启动脚本生成
 *   D4 installDaemon / uninstallDaemon --dry-run 零落盘副作用
 *   D5 CLI `serve --install-agent --dry-run --json` 与 `--uninstall-agent --dry-run --json`
 *   D6 CLI `uninstall --purge` 清块与 serve.json，绝不动记忆库
 *   D7 browserOpenSpec 三平台命令映射
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import { root } from './_root.mjs'

const mod = (p) => import(pathToFileURL(path.join(root, p)).href)
const BIN = path.join(root, 'bin', 'macro-memory.mjs')

let pass = 0
let fail = 0
function check(name, cond, detail = '') {
  if (cond) {
    pass += 1
    console.log(`PASS  ${name}${detail ? `  ${detail}` : ''}`)
  } else {
    fail += 1
    console.log(`FAIL  ${name}${detail ? `  ${detail}` : ''}`)
  }
}

const { daemonSpec, installDaemon, uninstallDaemon, MAC_LABEL, LINUX_SERVICE, WIN_TASK_NAME } = await mod('lib/core/daemon.js')
const { browserOpenSpec } = await mod('lib/macro/platform.js')

// ── D1 macOS launchd plist ──────────────────────────────────────────────────
{
  const spec = daemonSpec({
    platform: 'darwin',
    home: '/Users/alice',
    dataDir: '/Users/alice/Library/Application Support/macro-memory',
    execPath: '/opt/homebrew/bin/node',
    entryScript: '/opt/homebrew/lib/node_modules/macro-memory/bin/macro-memory.mjs',
    cwd: '/Users/alice/Proj & <Test>',
    port: 19001,
    uid: 501,
    envPath: '/usr/bin:/bin',
  })
  const ok =
    spec.kind === 'launchd' &&
    spec.servicePath === `/Users/alice/Library/LaunchAgents/${MAC_LABEL}.plist` &&
    spec.content.includes(`<string>${MAC_LABEL}</string>`) &&
    spec.content.includes('/opt/homebrew/bin') &&
    spec.content.includes('&amp;') &&
    spec.content.includes('&lt;Test&gt;') &&
    spec.content.includes('<key>RunAtLoad</key>') &&
    spec.content.includes('<key>SuccessfulExit</key>') &&
    spec.content.includes('--port')
  check('D1 macOS launchd plist：LaunchAgents 路径、Homebrew PATH、XML 转义、崩溃重启', ok, spec.servicePath)
}

// ── D2 Linux systemd --user unit ────────────────────────────────────────────
{
  const spec = daemonSpec({
    platform: 'linux',
    home: '/home/bob',
    env: { XDG_CONFIG_HOME: '/home/bob/.xdg-cfg' },
    dataDir: '/home/bob/.local/share/macro-memory',
    seaBin: '/usr/local/bin/macro-memory',
    cwd: '/home/bob/my repo%1',
  })
  const ok =
    spec.kind === 'systemd-user' &&
    spec.servicePath === `/home/bob/.xdg-cfg/systemd/user/${LINUX_SERVICE}` &&
    spec.content.includes('[Unit]') &&
    spec.content.includes('Type=simple') &&
    spec.content.includes('Restart=on-failure') &&
    spec.content.includes('WantedBy=default.target') &&
    spec.content.includes('ExecStart=/usr/local/bin/macro-memory serve') &&
    spec.content.includes('"/home/bob/my repo%%1"') &&
    spec.content.includes('WorkingDirectory="/home/bob/my repo%%1"')
  check('D2 Linux systemd --user：认 XDG_CONFIG_HOME、支持 SEA 路径、带空格与 % 转义', ok, spec.servicePath)
}

// ── D3 Windows schtasks + launcher ──────────────────────────────────────────
{
  const spec = daemonSpec({
    platform: 'win32',
    home: 'C:\\Users\\carol',
    dataDir: 'C:\\Users\\carol\\AppData\\Roaming\\macro-memory',
    execPath: 'C:\\Program Files\\nodejs\\node.exe',
    entryScript: 'C:\\app\\bin\\macro-memory.mjs',
  })
  const ok =
    spec.kind === 'schtasks' &&
    spec.label === WIN_TASK_NAME &&
    spec.servicePath.endsWith('serve-launcher.vbs') &&
    spec.content.includes('WScript.Shell') &&
    spec.installCmd[0][1].includes('/SC') &&
    spec.installCmd[0][1].includes('ONLOGON')
  check('D3 Windows schtasks：用户登录触发、隐藏窗口启动脚本', ok, spec.servicePath)
}

// ── D4 dryRun 零副作用 ──────────────────────────────────────────────────────
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'macro-daemon-'))
{
  const dataDir = path.join(tmp, 'data-dry')
  const home = path.join(tmp, 'home-dry')
  const inst = installDaemon({ dryRun: true, dataDir, home, env: { XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: dataDir } })
  const uninst = uninstallDaemon({ dryRun: true, dataDir, home, env: { XDG_CONFIG_HOME: path.join(home, '.config'), APPDATA: dataDir } })
  check(
    'D4 installDaemon / uninstallDaemon --dry-run 不落盘、不创建目录',
    inst.dryRun === true && uninst.dryRun === true && !fs.existsSync(inst.servicePath) && !fs.existsSync(dataDir),
    inst.kind,
  )
}

// ── D5 CLI serve --install-agent / --uninstall-agent --dry-run --json ───────
{
  const dataDir = path.join(tmp, 'data-cli')
  const r1 = spawnSync(process.execPath, [BIN, 'serve', '--install-agent', '--dry-run', '--json', '--data-dir', dataDir], {
    encoding: 'utf8',
    timeout: 20000,
  })
  const r2 = spawnSync(process.execPath, [BIN, 'serve', '--uninstall-agent', '--dry-run', '--json', '--data-dir', dataDir], {
    encoding: 'utf8',
    timeout: 20000,
  })
  let j1 = null
  let j2 = null
  try {
    j1 = JSON.parse(String(r1.stdout ?? ''))
    j2 = JSON.parse(String(r2.stdout ?? ''))
  } catch {
    j1 = null
  }
  check(
    'D5 CLI serve --install-agent / --uninstall-agent --dry-run --json 正常退出并输出规范 JSON',
    r1.status === 0 && r2.status === 0 && j1?.dryRun === true && j2?.dryRun === true && Boolean(j1?.spec?.servicePath),
    j1?.kind ?? `exit=${r1.status}/${r2.status}`,
  )
}

// ── D6 uninstall --purge 清理围栏与 serve.json，绝不动记忆库 ────────────────
{
  const ws = path.join(tmp, 'ws-purge')
  const dbDir = path.join(ws, '.dsh-meow')
  const dataDir = path.join(tmp, 'data-purge')
  fs.mkdirSync(dbDir, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })
  const dbFile = path.join(dbDir, 'memory.db')
  const serveFile = path.join(dataDir, 'serve.json')
  const agentsFile = path.join(ws, 'AGENTS.md')
  fs.writeFileSync(dbFile, 'keep-my-memory', 'utf8')
  fs.writeFileSync(serveFile, JSON.stringify({ token: '1234567890', url: 'http://127.0.0.1:9' }), 'utf8')
  fs.writeFileSync(agentsFile, '# Notes\n\n<!-- macro-memory:begin sep="2" v="1" -->\nL0\n<!-- macro-memory:end -->\n', 'utf8')

  const r = spawnSync(process.execPath, [BIN, 'uninstall', '--purge', '--dry-run', '--cwd', ws, '--data-dir', dataDir], {
    encoding: 'utf8',
    timeout: 20000,
  })
  // 再测真实 uninstall --purge（只针对临时 dataDir，先确保不存在系统任务即可安全清理）
  const rReal = spawnSync(
    process.execPath,
    [BIN, 'uninstall', '--purge', '--cwd', ws, '--data-dir', dataDir],
    {
      encoding: 'utf8',
      timeout: 20000,
      env: {
        ...process.env,
        MACRO_MEMORY_DAEMON_SKIP_OS: '1',
        HOME: path.join(tmp, 'fake-home'),
        XDG_CONFIG_HOME: path.join(tmp, 'fake-xdg'),
      },
    },
  )
  const agentsBack = fs.readFileSync(agentsFile, 'utf8')
  const dbIntact = fs.existsSync(dbFile) && fs.readFileSync(dbFile, 'utf8') === 'keep-my-memory'
  check(
    'D6 CLI uninstall --purge 摘块 + 清 serve.json，记忆库一个字节都不动',
    r.status === 0 && rReal.status === 0 && !agentsBack.includes('macro-memory:begin') && !fs.existsSync(serveFile) && dbIntact,
    `db保留=${dbIntact} / serve已清=${!fs.existsSync(serveFile)}`,
  )
}

// ── D7 browserOpenSpec 三平台 ───────────────────────────────────────────────
{
  const w = browserOpenSpec('http://127.0.0.1:1234/?t=abc', 'win32')
  const m = browserOpenSpec('http://127.0.0.1:1234/?t=abc', 'darwin')
  const l = browserOpenSpec('http://127.0.0.1:1234/?t=abc', 'linux')
  check(
    'D7 browserOpenSpec 三平台命令正确（cmd / open / xdg-open）',
    w.command === 'cmd' && m.command === 'open' && l.command === 'xdg-open' && m.args[0].includes('1234'),
    `${w.command} / ${m.command} / ${l.command}`,
  )
}

try {
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 3 })
} catch {
  /* 忽略临时目录清理误差 */
}

console.log(`\n${fail === 0 ? 'ALL PASS' : 'FAILED'}  probe-daemon：${pass}/${pass + fail}`)
process.exit(fail === 0 ? 0 : 1)
