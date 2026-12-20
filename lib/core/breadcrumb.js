/**
 * [macro-fusion 0.28.1] 宿主侧崩溃面包屑。
 *
 * 病根（12-02 取证）：宿主进程以 `0x80000003` / `0xC0000005` 被直接带走，Crashpad 转储只能
 * 证明故障落在 `DSH NEXT.exe` 本体；而 desktop 的内存采样器**完全不覆盖宿主进程**（pid 13124
 * 在 166 个样本里一次没出现），所以连「死前宿主多大、在干什么」都没有历史。于是每次崩溃都只能
 * 靠猜：是星图全量重建在飞？是 onnx 推理在飞？还是进程已经闲着，纯粹被外部踩了？
 *
 * 这一份就是补这个洞：
 *   1. `span()/wrap()` 给重活记「进/出 + 耗时 + 当时 RSS」；
 *   2. `start()` 起一条 30s 心跳，把宿主 RSS/heap/uptime 落盘 —— 崩溃后看最后一条就知道
 *      进程在死前是「一路涨」还是「平着走」；
 *   3. `exit` 钩子记正常退出与 `process.exit()`（int3/AV 杀进程不会触发，所以才要心跳）。
 *
 * 三条纪律（与 vendor 侧 host/crumb.js 相同，两边写同一个文件、同一种行格式）：
 *   - 同步追加：进程被硬杀时缓冲区里的话是拿不到的；
 *   - 有界：超 cap 轮转成 `.1`，只留一份；
 *   - 永不抛：诊断设施不许成为新的崩溃源。
 */
import { mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { appendLine } from './jsonl.js'
import { resolveMacroHome } from '../macro/platform.js'

/** 与 vendor/dsh-memory-nebula/lib/host/crumb.js 的 BREADCRUMB_REL 必须逐字一致。 */
export const BREADCRUMB_REL = ['macro-memory', 'breadcrumbs.log']
export const BREADCRUMB_CAP = 2 * 1024 * 1024
export const HEARTBEAT_MS = 30_000

/**
 * `<DSH_HOME>/macro-memory/breadcrumbs.log`。
 *
 * 路径只经 platform.js 推（verify.mjs:734「只有 platform.js 读 DSH_HOME」——插件里第二处读
 * 环境变量就会被判红，之前 breadcrumb.js 自己读 DSH_HOME 正是踩了这条）。`resolveMacroHome()`
 * 已经把 `<DSH_HOME>/macro-memory` 算好了，这里只补文件名；仍可注入 macroHome 给探针用。
 */
export function breadcrumbFile(macroHome = resolveMacroHome()) {
  return join(macroHome, BREADCRUMB_REL[1])
}

const mb = (bytes) => Math.round((bytes / (1024 * 1024)) * 10) / 10

/**
 * 进程级单例状态：心跳与 exit 钩子只许各挂一份。
 *
 * 为什么需要：verify.mjs / doctor.mjs 会在**一个进程里**反复装配插件（假现场、版本一致性等），
 * 12-03 第一次跑就写出了三行完全相同的 `op=host phase=exit`（同 pid、同 up、同毫秒）。多条同样的
 * 收尾会把「死前最后一次心跳」挤得难读；而同 pid 多实例共享一份钩子本来就是正确语义。
 */
const PROC = { pid: 0, timer: null, exitHooked: false }

/**
 * 造一个面包屑实例。所有参数都可注入，探针才能在没有真宿主的情况下验格式与轮转。
 * @param {{file?:string, cap?:number, now?:()=>number, pid?:number, tag?:string, mem?:()=>NodeJS.MemoryUsage}} [opts]
 */
export function makeBreadcrumbs(opts = {}) {
  const file = opts.file || breadcrumbFile()
  const cap = Number.isFinite(opts.cap) ? opts.cap : BREADCRUMB_CAP
  const now = opts.now || (() => Date.now())
  const pid = opts.pid ?? process.pid
  const tag = opts.tag || 'host'
  const mem = opts.mem || (() => process.memoryUsage())
  let started = false
  let timer = null
  let writes = 0

  const stamp = () => new Date(now()).toISOString()

  function mark(op, phase, fields = {}) {
    try {
      mkdirSync(dirname(file), { recursive: true })
      try {
        if (statSync(file).size > cap) renameSync(file, file + '.1')
      } catch {
        /* 还不存在 / 轮转失败都继续写 */
      }
      const m = mem()
      const parts = [
        `[${stamp()}]`,
        `pid=${pid}`,
        `src=${tag}`,
        `op=${String(op)}`,
        `phase=${String(phase)}`,
        `rss=${mb(m.rss)}MB`,
        `heap=${mb(m.heapUsed)}MB`,
        `up=${Math.round(process.uptime())}s`,
      ]
      for (const [k, v] of Object.entries(fields)) {
        if (v === undefined || v === null) continue
        parts.push(`${k}=${String(v).replace(/[\s=]+/g, '_').slice(0, 120)}`)
      }
      if (!appendLine(file, parts.join(' ')).ok) return
      writes++
    } catch {
      /* 面包屑永远不许抛 */
    }
  }

  /** 进/出成对：返回 done(extra)，调用时写 exit（带 ms）。 */
  function span(op, fields = {}) {
    const t0 = now()
    mark(op, 'enter', fields)
    return (extra = {}) => mark(op, 'exit', { ...fields, ...extra, ms: now() - t0 })
  }

  /** 异步包一层：出错也留一行 throw，然后原样抛回去（不改语义）。 */
  function wrap(op, fn, fields = {}) {
    const done = span(op, fields)
    let out
    try {
      out = fn()
    } catch (err) {
      done({ ok: 0, err: String(err?.message || err).split('\n')[0].slice(0, 100) })
      throw err
    }
    if (out && typeof out.then === 'function') {
      return out.then(
        (v) => {
          done({ ok: 1 })
          return v
        },
        (err) => {
          done({ ok: 0, err: String(err?.message || err).split('\n')[0].slice(0, 100) })
          throw err
        },
      )
    }
    done({ ok: 1 })
    return out
  }

  function heartbeat(extra = {}) {
    mark('host', 'heartbeat', extra)
  }

  /** 起心跳 + exit 钩子。重复调用无副作用（同一进程里插件被装配多次也只挂一份）。 */
  function start(extra = {}) {
    if (started) return
    started = true
    mark('host', 'boot', { node: process.versions.node, ...extra })
    // 进程级去重：verify / doctor 会在一个进程里反复装配插件，第一版就因此写了三行一模一样的
    // exit（同一毫秒、同 pid、同 up）。心跳同理——三个 interval 就是三倍的行。
    if (PROC.pid !== process.pid) {
      PROC.pid = process.pid
      PROC.timer = null
    }
    try {
      if (!PROC.timer) {
        PROC.timer = setInterval(() => heartbeat(), HEARTBEAT_MS)
        if (typeof PROC.timer.unref === 'function') PROC.timer.unref()
      }
    } catch {
      /* ignore */
    }
    try {
      if (!PROC.exitHooked) {
        PROC.exitHooked = true
        process.on('exit', (code) => mark('host', 'exit', { code }))
      }
    } catch {
      /* ignore */
    }
  }

  function stop() {
    started = false
    if (PROC.pid === process.pid) {
      if (PROC.timer) clearInterval(PROC.timer)
      PROC.timer = null
    }
    if (timer) clearInterval(timer)
    timer = null
    mark('host', 'stop')
  }

  return {
    file,
    get writes() {
      return writes
    },
    mark,
    span,
    wrap,
    heartbeat,
    start,
    stop,
  }
}
