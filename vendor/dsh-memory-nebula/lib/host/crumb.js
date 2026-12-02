/**
 * [macro-fusion 0.28.1] 星图侧的崩溃面包屑（和宿主侧 lib/core/breadcrumb.js 写同一个文件）。
 *
 * 为什么要在 vendor 里再写一份、而不是 import 插件的模块：
 * 引擎是**热载副本**——`host/live.js` 把 `lib/` 整棵拷到
 * `$DSH_HOME/memory-nebula/engine/<stamp>/` 再动态 import。副本里跨包 import
 * `../../../lib/core/breadcrumb.js` 会 404，整个引擎起不来。所以这里只依赖 node 内置模块，
 * 路径常量与行格式跟宿主侧保持一致，两边写同一个时间线。
 *
 * 为什么是「同步追加」：12-01/12-02 宿主是被 `0xC0000005` / `0x80000003` 直接带走的，
 * 缓冲里的日志一行都留不下。appendFileSync 每次落盘虽然慢一点，但死前最后一行就是现场。
 *
 * 有界：超过 cap 就轮转成 `.1`（只留一份），免得又一次把日志撑到几百兆。
 * 任何失败都吞掉：诊断设施不许成为新的崩溃源。
 */
import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

/** 与 lib/core/breadcrumb.js 的 BREADCRUMB_REL 必须逐字一致（两边写同一个文件）。 */
export const BREADCRUMB_REL = ['macro-memory', 'breadcrumbs.log']
export const BREADCRUMB_CAP = 2 * 1024 * 1024

export function breadcrumbFile(env = process.env, home = homedir()) {
  const base = typeof env.DSH_HOME === 'string' && env.DSH_HOME.trim() ? env.DSH_HOME.trim() : join(home, '.dsh')
  return join(base, BREADCRUMB_REL[0], BREADCRUMB_REL[1])
}

const mb = (bytes) => Math.round((bytes / (1024 * 1024)) * 10) / 10

/** 一行面包屑。fields 里的值会做最小转义（空格/换行 → _），保证一行一条。 */
export function crumb(op, phase, fields = {}) {
  try {
    const file = breadcrumbFile()
    mkdirSync(dirname(file), { recursive: true })
    try {
      if (statSync(file).size > BREADCRUMB_CAP) renameSync(file, file + '.1')
    } catch {
      /* 文件还不存在 / 轮转失败：都继续写 */
    }
    const mem = process.memoryUsage()
    const parts = [
      `[${new Date().toISOString()}]`,
      `pid=${process.pid}`,
      'src=nebula',
      `op=${String(op)}`,
      `phase=${String(phase)}`,
      `rss=${mb(mem.rss)}MB`,
      `heap=${mb(mem.heapUsed)}MB`,
      `up=${Math.round(process.uptime())}s`,
    ]
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined || v === null) continue
      parts.push(`${k}=${String(v).replace(/[\s=]+/g, '_').slice(0, 120)}`)
    }
    appendFileSync(file, parts.join(' ') + '\n')
  } catch {
    /* 面包屑永远不许抛 */
  }
}

/** 进/出成对：返回一个闭包，调用时写 exit（带耗时）。 */
export function crumbSpan(op, fields = {}) {
  const started = Date.now()
  crumb(op, 'enter', fields)
  return (extra = {}) => crumb(op, 'exit', { ...fields, ...extra, ms: Date.now() - started })
}
