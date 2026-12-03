/**
 * [0.28.1] 生产家目录指针的唯一写口（探针专用）。
 *
 * 为什么要有这个文件：12-02 23:38，一次 SEA/探针运行把
 * `<DSH_HOME>/storages/meow-memory-home.json` 写成了
 * `E:\Temp\macro-run-TSzx19\macro-sea-Aci2gJ\home` —— 目标目录随后被删，
 * 于是「当前记忆库在哪」这个**全局真相**指向了不存在的路径。在线宿主因为配置里写死了
 * homeDir 才没受影响，但 CLI / 探针会按坏指针走出一个空库。
 *
 * 规则：写指针时 `DSH_HOME` 必须是一个临时/沙箱目录。生产目录（`…/dsh-home`、
 * `~/.dsh`）一律拒绝，除非显式设 `MACRO_ALLOW_PROD_POINTER=1`（迁移脚本用）。
 * 抛错是故意的：宁可让探针红，也不许再静默改掉主人的库指针。
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

export function looksProductionDshHome(dir, home = homedir()) {
  if (!dir) return true
  const abs = resolve(dir).replace(/[\\/]+$/, '').toLowerCase()
  if (abs === resolve(join(home, '.dsh')).toLowerCase()) return true
  // 盘符根下的 dsh-home（D:\dsh-home）与任何 …/dsh-home 都算生产。
  if (/[\\/]dsh-home$/.test(abs)) return true
  return false
}

export function assertSandboxDshHome(dshHome = process.env.DSH_HOME, { allow = process.env.MACRO_ALLOW_PROD_POINTER === '1' } = {}) {
  if (allow) return
  const tmp = resolve(tmpdir()).toLowerCase()
  const abs = dshHome ? resolve(dshHome).toLowerCase() : ''
  const underTmp = abs.startsWith(tmp + '\\') || abs.startsWith(tmp + '/')
  // 临时目录优先：探针自己的家目录经常就叫 dsh-home，不能按名字误杀。
  if (underTmp) return
  if (!abs || looksProductionDshHome(dshHome) || !underTmp) {
    throw new Error(
      `[probe-guard] 拒绝把 meow-memory-home.json 写进非临时 DSH_HOME：${JSON.stringify(dshHome)}。` +
        `探针必须先把 process.env.DSH_HOME 指到临时目录（见 tools/probe-core.mjs:58）；` +
        `确实要改生产指针请设 MACRO_ALLOW_PROD_POINTER=1。`,
    )
  }
}

/**
 * 把家目录指针写进 `<DSH_HOME>/storages/meow-memory-home.json`。
 * @param {string} home 目标记忆家目录
 * @param {{dshHome?:string, allow?:boolean, extra?:object}} [opts]
 */
export function writeHomePointer(home, opts = {}) {
  const dshHome = opts.dshHome ?? process.env.DSH_HOME
  assertSandboxDshHome(dshHome, { allow: opts.allow })
  const file = join(dshHome, 'storages', 'meow-memory-home.json')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, JSON.stringify({ homeDir: home, ...(opts.extra || {}) }))
  return file
}
