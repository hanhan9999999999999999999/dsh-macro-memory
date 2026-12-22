/**
 * core/engine —— 不依赖 DSH 的记忆引擎装配层。
 *
 * 它做的事，和 `lib/index.js` 的 `apply()` 是同两件：
 *   1. 把两个引擎（meow / nebula）挂进一个「宿主」里，用 bridge 收下它们的工具与注入；
 *   2. 用 `lib/macro/tools.js` 的 8 个统一工具重新组织，对外只暴露 memory_*。
 *
 * 区别只有一处：宿主不是 cordis，而是 `mini-host.js`。所以这个文件不 import
 * `@deepseek-ai/*`、不读宿主环境变量，任何 agent（MCP / CLI / 自己的 loop）都能直接用它。
 *
 * 库的位置沿用 meow 自己的语义（这是「一份真身」的关键）：
 *   workspace 库 = <workspace>/<projectDir>/memory.db   （默认 .dsh-meow，与 DSH 侧同一个文件）
 *   全局库      = <homeDir>/memory.db                   （默认 ~/.dsh-meow）
 * 也就是说：DSH 里存的记忆，Codex 接进来就该看得见——不需要同步、不需要导入。
 * dataDir（平台数据目录）只放配置、注入块、日志这些派生物，不放记忆正文。
 */

import path from 'node:path'
import fs from 'node:fs'
import { createMiniHost } from './mini-host.js'
import { detectHomeDir, resolveDataDir } from './paths.js'
import { normalizePathNFC } from '../macro/platform.js'
import { ensureTrust, isTrusted, listTrusted, trustWorkspace } from './trust.js'
import { readSchemaVersion, probeSchemaFile, schemaRefusalText, stampSchema, SCHEMA_VERSION } from './migrate.js'
import { buildVisibility, createOwnerStore, tagOwners } from './owner.js'
import { foreignPrivateIds } from './foreign-private.js'
import { discover, pendingCount, serveFilePath, sharedCall } from './client.js'
import { createBridge, errText, wrapPlugin } from '../macro/bridge.js'
import { dbBrokenHelp, isDbBrokenError } from './dbbroken.js'
import { renderToolText } from '../macro/render.js'
import { createUnifiedTools } from '../macro/tools.js'
import { GUIDE_MAX_CHARS, GUIDE_TEXT, buildFullGuide, clampGuide, guideBudget } from '../macro/prompt.js'
import { AMBIENT_TAIL_MARK, ambientCharsOf, ambientEnabledOf, buildResident } from '../macro/ambient.js'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import * as Nebula from '../../vendor/dsh-memory-nebula/lib/index.js'

/** 统一工具的默认等待上限（毫秒）：引擎装配是同步的，这个值只在极端情况下兜底。 */
export const DEFAULT_TOOL_WAIT_MS = 30000

/** core 的版本号，由 package.json 之外单独维护一份，方便 CLI 自报家门。 */
export const CORE_NAME = 'macro-memory'

/**
 * 造一个会话执行上下文。
 *
 * 工具的写路径要回答两个问题：「这条记忆属于哪个工作区」「谁写的」。
 * DSH 的答案是 `exec.agent.session.header.cwd` —— core 里照同一条取法，
 * 这样同一份代码在两边对同一个目录算出的 key 一致（库才真的是同一份）。
 */
export function makeExec({ cwd, sessionId, agentId, homeDir, visibility } = {}) {
  // [local-patch 2026-12-15 P277] vendor 用 header.id 认会话（seen 账、source_session、fresh 标记）；
  // 原来只挂在 session.id，引擎/共享服务传进来的 sessionId 到 vendor 全变成 null、落进 unknown。
  const sid = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : null
  const header = {
    cwd: typeof cwd === 'string' ? cwd : process.cwd(),
    ...(sid ? { id: sid } : {}),
  }
  const session = { id: sid ?? `core-${process.pid}`, header }
  return {
    agent: { session, id: agentId ?? 'core' },
    session,
    homeDir,
    // 可见性（0.9.0）：引擎在执行前把「这个 agent 看不见哪些 id」算好挂在这里，
    // meow 侧只问一句 `hidden.has(id)`。不挂就是「不限制」——老库、单 agent 场景照旧。
    ...(visibility ? { visibility } : {}),
  }
}

/**
 * 信任门拒绝时给的话。
 * 要求：说清「是哪个目录 / 为什么」，并给一条能直接粘进终端的命令——
 * 只说「被拒绝」等于把排查成本丢回给人。
 */
function refusalText(guard, homeDir) {
  const lines = [`这个工作区还没被信任，记忆读写已暂停：${guard.dir}`]
  if (guard.reason === 'external' && Array.isArray(guard.leftovers)) {
    const shown = guard.leftovers.slice(0, 3).join('、')
    const more = guard.leftovers.length > 3 ? ` 等 ${guard.leftovers.length} 项` : ''
    lines.push(`目录里有不是本插件产生的文件（${shown}${more}），像是在别处建好的库被带进来了。`)
    lines.push('不猜、不写，是为了避免把别人的「记忆」当成你的——这条是有意的。')
  } else if (guard.reason === 'external-db') {
    const shown = Array.isArray(guard.leftovers) ? guard.leftovers.slice(0, 3).join('、') : 'memory.db'
    lines.push(`目录里已经有一个记忆库（${shown}），但它不是本机这次新建的。`)
    lines.push('已有的库可能是别人提交进仓库带过来的；不猜、不写，免得把别人的「记忆」当成你的。')
  } else if (guard.reason === 'policy-never') {
    lines.push('当前是 trust=never：任何工作区都不自动信任，只认显式信任。')
  } else if (typeof guard.reason === 'string' && guard.reason.startsWith('unreadable:')) {
    lines.push(`目录读不出来（${guard.reason.slice('unreadable:'.length)}），先修权限再谈信任。`)
  }
  lines.push('确认这是你自己的项目后，跑一次即可恢复（写进信任表，立刻生效，不需要重启）：')
  lines.push(`  npx -y macro-memory trust "${guard.workspace}"`)
  lines.push(`信任表在 ${path.join(homeDir, 'trusted-workspaces')}，与 DSH 的 /meow-trust 同一份——两边互相认。`)
  return lines.join('\n')
}

/** 同一进程里还活着的引擎数（见 createMacroEngine 里 closeAllDbs 的说明）。 */
let liveEngines = 0

/**
 * 装配引擎。
 *
 * @param {object} [opts]
 * @param {string} [opts.dataDir]    平台数据目录（配置/日志），缺省按平台算
 * @param {string} [opts.projectDir] workspace 内的库目录名，默认 .dsh-meow（与 DSH 共用）
 * @param {string} [opts.homeDir]    全局库目录，缺省 = detectHomeDir()（装了 DSH 就用它的 storages，否则 ~/.dsh-meow）
 * @param {object} [opts.meow]       覆盖 meow 引擎配置
 * @param {object} [opts.nebula]     覆盖星图引擎配置
 * @param {object} [opts.macro]      覆盖融合层配置（guideMaxChars 等）
 * @param {string} [opts.agentId]    默认 agent 身份（写进 owner / private 归属）；调用点给了就以调用点为准
 * @param {boolean} [opts.verbose]   打调试日志到 stderr
 * @param {boolean} [opts.withNebula] 是否挂星图引擎，默认 true
 * @param {number} [opts.waitMs]     等引擎工具挂上的上限（毫秒），默认 5000；0 = 不等
 * @param {'auto'|'always'|'never'} [opts.trust] 信任策略，默认 auto（只信空库/本机新建）
 */
export async function createMacroEngine(opts = {}) {
  const dataDir = resolveDataDir({ dir: opts.dataDir })
  // [local-patch 2026-12-13 P38] config.json 里的 agent.id 原来只写进文件：CLI 每次调用都
  // 硬写 agentId:'cli'，配置里的 codex 从没生效过（owner 记成 cli，private 也归 cli）。
  // 这里存引擎级默认身份；调用点显式给 agentId 时仍以调用点为准（MCP 每次带 client 名）。
  const defaultAgentId = typeof opts.agentId === 'string' ? opts.agentId.trim() : ''
  const log = opts.verbose === true ? (...a) => console.error('[macro-memory]', ...a) : () => {}
  const warn = (...a) => console.error('[macro-memory]', ...a)

  const macroCfg = { guideMaxChars: GUIDE_MAX_CHARS, ...(opts.macro ?? {}) }
  const host = createMiniHost({ verbose: opts.verbose === true, logger: opts.logger })
  const bridge = createBridge({ log, warn, redactMode: () => macroCfg.redactMode })

  const meowCfg = {
    projectDir: opts.projectDir ?? '.dsh-meow',
    homeDir: opts.homeDir ?? detectHomeDir(),
    ...(opts.meow ?? {}),
  }
  const nebulaCfg = { ...(opts.nebula ?? {}) }
  // [local-patch 2026-12-13 P39] 全局目录只接受绝对路径或三个预置名：相对路径会被 meow 的
  // resolveHomeDir 静默退回默认目录（它记了 homeDirRejectReason，但全文件没人读），
  // 用户以为切了其实没切。这里在装配前就说清楚，不让它在别处变成「记忆不见了」。
  const HOME_PRESETS = ['default', 'dsh-storage', 'plugin-root']
  const requestedHomeDir = typeof meowCfg.homeDir === 'string' ? meowCfg.homeDir.trim() : ''
  if (requestedHomeDir !== '' && !path.isAbsolute(requestedHomeDir) && !HOME_PRESETS.includes(requestedHomeDir)) {
    throw new Error(
      `macro-memory：homeDir 必须是绝对路径（现在是 ${JSON.stringify(requestedHomeDir)}）。`
      + `相对路径会被引擎静默忽略、仍旧用默认全局目录；可用预置名 ${HOME_PRESETS.join(' / ')}，或写完整路径。`,
    )
  }
  const meowDirReader = () => (typeof meowCfg.projectDir === 'string' && meowCfg.projectDir.length > 0
    ? meowCfg.projectDir
    : '.dsh-meow')

  host.ctx.plugin(wrapPlugin(Meow, bridge, 'meow'), meowCfg)
  const withNebula = opts.withNebula !== false
  if (withNebula) {
    host.ctx.plugin(wrapPlugin(Nebula, bridge, 'nebula'), nebulaCfg)
  }
  // [local-patch 2026-12-13 P12] meow / nebula 的 closeAllDbs() 是**进程级**的：它关掉
  // dbCache 里所有工作区的库。一个进程里可能有多个引擎（DSH 每个会话一个），会话结束
  // 关自己的引擎时不该把别人的库一起关掉——那会让另一个会话的写做到一半掉在
  // 「连接没了」上。这里只做引用计数：最后一个引擎关闭时才真正收库。
  liveEngines += 1

  const defs = createUnifiedTools({ bridge, config: macroCfg, meowDir: meowDirReader })
  const byName = new Map(defs.map((d) => [d.name, d]))

  // 信任门的落点：meow 自己算出来的全局目录（装了 DSH 就是 DSH 的 storages，没装就是
  // ~/.dsh-meow）。core 不另建一套，这样两边共用同一张信任表。
  const homeNow = () => Meow.activeHomeDir() ?? ''
  const trustPolicy = opts.trust ?? 'auto'
  // 共享层开关（PLAN 第 5 节）：`auto` = 探到 serve 就走服务、探不到就直连；
  // `off` = 永远直连（serve 自己、以及要「结果可复现」的探针都用这档）。
  const serveMode = opts.serve === 'off' ? 'off' : 'auto'
  // 关掉之后不再服务：MCP / CLI 里进程会退，但库文件句柄与定时器要跟着停，
  // 否则「关完了还在读写」这种半死状态最难查——所以这里显式立一个标志。
  let closed = false

  /**
   * 库版本门（PLAN P0-5 / U8）。只在库文件**已经存在**时读——库还没建就交给 meow
   * 自己建，不因为「检查版本」顺手创建一个空库（那会让 doctor 产生副作用）。
   * 用只读连接探测；读不出来也不能 fail-open：读不出结构就无法判断是否兼容。
   */
  function schemaGate(cwd, dir) {
    const file = path.join(cwd, dir, 'memory.db')
    if (!fs.existsSync(file)) return { checked: false, ok: true, readOnly: false, reason: null, dbVersion: null, adapterVersion: SCHEMA_VERSION }
    const probed = probeSchemaFile(file)
    if (probed.reason === 'unreadable') log('版本门读不出来，已暂停读写：', file)
    return { checked: true, ...probed }
  }

  /** 旁路读口的信任门：只查信任表，不因为看一眼快照或统计就补写 marker。 */
  function readTrustRefusal(ws, dir) {
    if (trustPolicy === 'always' || isTrusted(ws, homeNow())) return null
    const guard = {
      trusted: false,
      created: false,
      reason: trustPolicy === 'never' ? 'policy-never' : 'external-db',
      dir: path.join(ws, dir),
      workspace: ws,
      leftovers: ['memory.db'],
    }
    return { refused: true, reason: 'untrusted', why: refusalText(guard, homeNow()) }
  }

  /**
   * 归属账（PLAN P1-2 的第一半）：谁写的、能给谁看。
   *
   * 只在库文件已经存在时打开——和版本门同一个理由：检查不该顺手建库。
   * 打不开就返回 null，整个归属环节当没发生：它永远不该挡住「记一条记忆」这件事。
   */
  const ownerStores = new Map()
  function ownerStoreFor(cwd, dir) {
    const file = path.join(cwd, dir, 'memory.db')
    if (!fs.existsSync(file)) return null
    if (ownerStores.has(file)) return ownerStores.get(file)
    try {
      const store = createOwnerStore(Meow.getDb(cwd, dir))
      ownerStores.set(file, store)
      return store
    } catch (err) {
      log('归属账打不开，跳过：', errText(err))
      return null
    }
  }

  // 写工具要记账，读工具要标注；其余（dream / admin / link）不碰归属。
  const WRITE_TOOLS = new Set(['memory_remember', 'memory_update'])
  const READ_TOOLS = new Set(['memory_search', 'memory_read', 'memory_graph', 'memory_project'])

  /**
   * 从返回值里认出这条记忆的 id：结构化字段优先，认不出再从回执文本里捞 `id=xxxx`。
   *
   * 两条判据都得**放连字符进来**：meow 的 id 是 `<base36 时间戳>-<26 位 uuid>`（`newId()`，
   * vendor/meow-memory/lib/index.js:421），而回执只印 `id.slice(0, 8)`——那 8 位是**时间前缀**，
   * 精度 36 ms。原来这里写 `[0-9a-z]{6,}`，含 `-` 的完整 id 一律判非法，于是每次都退化成从回执
   * 文本里捞那 8 位；两条记忆在同一 36 ms 窗口里写入就会捞到**同一个**短 id，后写的那次把前一条的
   * 归属行覆盖掉（`record()` 走 UPDATE 分支）。Windows 上每条写入跨毫秒，撞不上；Linux CI 上三条
   * 连写落在同一窗口，probe-share 的 S5 就把 soul/rules 都读成了最后一次写的 `global`。
   * 结构化的 `value.id` 一直都是完整的，只是被这条正则挡住了。
   */
  function newIdOf(value, text) {
    const cands = [value?.id, value?.memory?.id, value?.result?.id, value?.value?.id]
    for (const c of cands) {
      if (typeof c === 'string' && /^[0-9a-z][0-9a-z-]{5,}$/.test(c)) return c
    }
    // 兜底只在结构化字段缺失时才走：文本里只有 8 位前缀，撞了就没法分辨，能不用就不用。
    const m = /id\s*=\s*([0-9a-z][0-9a-z-]{5,})/.exec(String(text ?? ''))
    return m ? m[1] : null
  }

  /** 记一条归属。失败不抛：归属是增强，写坏记忆才是事故。 */
  function recordOwnership(name, args, value, text, store, self) {
    try {
      if (name === 'memory_remember') {
        const id = newIdOf(value, text)
        if (!id) return
        store.record(id, {
          owner: self,
          level: args.level,
          // 没传就别替调用方做决定：新条目由 store 按 level 取默认，已有条目保留边界。
          scope: args.scope,
        })
        return
      }
      if (name === 'memory_update') {
        // [local-patch 2026-12-13 P143] 被上游拒掉的更新（别人的 private、id 不存在、一个字段都没生效）
        // 不许改 last_editor：以前无条件 touch，拒绝两次之后账上就写着「B 改过这条」。
        if (!/已更新/.test(String(text ?? ''))) return
        const id = typeof args.id === 'string' ? args.id : newIdOf(value, text)
        if (id) store.touch(id, { editor: self })
      }
    } catch (err) {
      log('归属记账失败（不影响写入）：', errText(err))
    }
  }

  // 引擎的 apply 是异步的：meow 要迁移库、等设置服务，工具会在几百毫秒后才挂上。
  // 这里等它一次（默认 5s，成功即返回），否则「装配好了」的引擎前几秒是半空壳，
  // MCP 客户端 tools/list 会少一半工具，而且没有任何报错。
  const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : 5000
  if (opts.wait !== false) {
    await bridge.awaitTool('memory_remember', waitMs)
    if (withNebula) await bridge.awaitTool('nebula_recall', Math.min(waitMs, 1500))
    else {
      // [cost-on-demand] 显式不挂星图时，立即记下这些能力不在场，别让首次本地检索的
      // 证据/补连再逐项等到超时。仍走同一个桥：以后真注册了同名工具会照常生效。
      for (const name of ['nebula_recall', 'nebula_bridge', 'nebula_stats', 'nebula_inspect', 'nebula_link', 'nebula_path']) {
        await bridge.awaitTool(name, 0)
      }
    }
  }

  // 引擎工具是同步注册的（apply 里没有异步等待），这里只做一次兜底确认：
  // 少一个子引擎工具时，统一工具会自己回「尚未就绪」，不在这里提前抛。
  const ready = {
    meow: bridge.has('memory_remember') && bridge.has('memory_search'),
    nebula: bridge.has('nebula_recall'),
  }

  // [local-patch 2026-12-13 P39] 报「实际在用」而不是「请求的」：绝对路径也可能被引擎拒
  // （盘符根、用户主目录、Windows 系统目录），这时 homeDir 会悄悄退回默认目录。
  const activeHomeDir = (() => {
    try { return String(Meow.activeHomeDir() ?? '') } catch { return '' }
  })()
  const homeDirIgnored = requestedHomeDir !== ''
    && activeHomeDir !== ''
    && !HOME_PRESETS.includes(requestedHomeDir)
    && path.resolve(requestedHomeDir) !== path.resolve(activeHomeDir)
  if (homeDirIgnored) {
    warn(`[macro-memory] 请求的全局目录 ${requestedHomeDir} 没有被采用（可能是盘符根、用户主目录或 Windows 系统目录），`
      + `现在用的是 ${activeHomeDir}`)
  }

  return {
    name: CORE_NAME,
    dataDir,
    /** 调用点没给 agentId 时写进 owner 的默认身份（空串 = 走底层 core 默认）。 */
    agentId: defaultAgentId,
    projectDir: meowCfg.projectDir,
    /** 引擎实际在用的全局目录（请求被拒时是退回后的那一个，不是 opts.homeDir）。 */
    homeDir: activeHomeDir || meowCfg.homeDir,
    /** 请求的 homeDir 被引擎拒了、已退回默认目录（调用方可据此提示或报错）。 */
    homeDirIgnored,
    /** 8 个统一工具的声明（给 MCP / function calling 用，不含执行体）。 */
    tools: defs.map((d) => ({ name: d.name, description: d.description, parameters: d.parameters })),
    ready,
    /** 直接拿到某个统一工具的原始定义（测试与 CLI 用）。 */
    def(name) {
      return byName.get(name)
    },
    /**
     * 调一个统一工具。
     *
     * 开工前先过信任门：工作区里躺着一个不是本机创建的记忆库时（clone 了别人的仓库），
     * 一律不读不写，回一段能照着敲的说明——比抛一个「写入被拒绝」更有用。
     *
     * @returns {Promise<{text: string, value: any, refused?: boolean, failed?: boolean}>}
     */
    async call(name, args = {}, execOptions = {}) {
      if (closed) throw new Error('macro-memory：引擎已关闭，不再提供服务')
      if (defaultAgentId !== '' && (execOptions.agentId === undefined || String(execOptions.agentId).trim() === '')) {
        execOptions = { ...execOptions, agentId: defaultAgentId }
      }
      const def = byName.get(name)
      if (!def) throw new Error(`macro-memory：没有这个工具 ${name}（有：${[...byName.keys()].join('、')}）`)
      const cwd = normalizePathNFC(path.resolve(execOptions.cwd ?? process.cwd()))
      const guard = ensureTrust({
        workspace: cwd,
        homeDir: homeNow(),
        projectDir: meowDirReader(),
        policy: trustPolicy,
      })
      if (!guard.trusted) {
        return { text: refusalText(guard, homeNow()), value: null, refused: true }
      }
      // [local-patch 2026-12-18 P547] 版本探测和工具执行前先拒绝工作区里的存储链接，避免借联接读写外部库。
      try {
        Meow.assertSafeMemoryDbPath(cwd, meowDirReader())
      } catch (err) {
        if (err?.code !== 'MEOW_STORAGE_LINKED') throw err
        return {
          text: `这次没读写记忆：${err.message}。没有打开这个路径上的记忆库；请把 ${meowDirReader()} 恢复成工作区内的普通目录。`,
          value: null,
          refused: true,
        }
      }
      // 信任门过了才谈版本：库比适配层新时一律只读，不猜新字段的规矩。
      const schema = schemaGate(cwd, meowDirReader())
      if (schema.readOnly) {
        return { text: schemaRefusalText(schema, path.join(cwd, meowDirReader(), 'memory.db')), value: null, refused: true, schema }
      }
      // 共享层（PLAN 第 5、6 节 / P1-1 / U7 / U9）：本机有 serve 在跑时，读写都交给它。
      // 没有 `serve.json` 就是「没装服务」，这一支直接返回，一次 fs 读、零连接——
      // 不装服务的人不该为这套东西付任何代价。
      if (execOptions.noServe !== true && serveMode !== 'off') {
        const share = await sharedCall({
          dataDir,
          tool: name,
          args,
          cwd,
          agentId: execOptions.agentId,
          sessionId: execOptions.sessionId,
        })
        if (share.mode !== 'standalone') {
          // [local-patch 2026-12-13 P41] 补交成功不能只在 JSON 的 flushed 里：上一笔的回执
          // 还停在「这次没写进库」，用户看不到队列已经清空。回执里明说一句补了几条。
          let text = share.text
          if (share.mode === 'shared' && Number(share.flushed) > 0) {
            const note = `（另外：这次先把队列里 ${share.flushed} 条早先没写进库的写补上了。）`
            const base = typeof text === 'string' ? text.replace(/\s+$/, '') : ''
            text = base.length > 0 ? `${base}\n\n${note}` : note
          }
          return { text, value: share.value, refused: share.refused === true, failed: share.failed === true, share }
        }
      }
      // 可见性要在执行**之前**算：别人的 private 条目连候选池都不该进，
      // 过滤放在渲染之后等于先把答案给了再划掉——k 条被占位、时间轴也会漏。
      //
      // 注意这里是**两次**取 store，不是一次：`ownerStoreFor` 在库文件还不存在时返回 null
      // （检查不该顺手建库），而「第一次写入」这个场景正是库还不存在——用前置那一次记账，
      // 第一条记忆的归属就会永久丢失（probe-share 的 S0/S1 就这么抓到过）。
      const selfId = typeof execOptions.agentId === 'string' && execOptions.agentId !== '' ? execOptions.agentId : 'core'
      const before = ownerStoreFor(cwd, meowDirReader())
      // [local-patch 2026-12-14 P169] 库还不存在时也要算一次可见性：`before` 是 null 不等于
      // 「没有要藏的东西」——星图索引所有工作区，别处的 private 条目此时照样会被扩散出来。
      // buildVisibility 本来就容得下空 store（own 收成空集），所以这里不再用 before 当开关。
      const visibility = buildVisibility(before, selfId, foreignPrivateIds({ home: homeNow(), cwd, meowDir: meowDirReader() }))
      const exec = makeExec({ ...execOptions, cwd, visibility })
      let value
      try {
        value = await def.execute(args, exec)
      } catch (err) {
        // [local-patch 2026-12-13 P101] 库文件被写坏（不是 SQLite / 页损坏）时，原来把
        // node:sqlite 的原文「file is not a database」直接抛给调用方：没有路径、没有下一步，
        // 看起来像工具坏了，也看不出「库里什么都没读到」。这里统一说清并给恢复路径。
        if (!isDbBrokenError(err)) throw err
        let dbPath = ''
        try {
          dbPath = typeof Meow.memoryDbPath === 'function' ? Meow.memoryDbPath(cwd, meowDirReader()) : ''
        } catch {
          dbPath = ''
        }
        const text = '这次没做成：' + dbBrokenHelp(dbPath, err?.message ?? err)
        return { text, value: null, refused: true }
      }
      let text = renderToolText(def, args, value)
      // 归属（PLAN P1-2 / U6）：写侧记账、读侧标注。整段失败只记日志，回执照旧。
      const store = ownerStoreFor(cwd, meowDirReader())
      if (store) {
        const self = exec.agent?.id ?? 'core'
        try {
          if (WRITE_TOOLS.has(name)) recordOwnership(name, args, value, text, store, self)
          if (READ_TOOLS.has(name)) text = tagOwners(text, store, self)
        } catch (err) {
          log('归属环节出错（不影响本次调用）：', errText(err))
        }
      }
      return { text, value }
    },
    /** 这个工作区信不信任（只读，不写 marker）。 */
    trustState(cwd = process.cwd()) {
      const ws = normalizePathNFC(path.resolve(cwd))
      return {
        workspace: ws,
        dir: path.join(ws, meowDirReader()),
        trusted: isTrusted(ws, homeNow()),
        homeDir: homeNow(),
        policy: trustPolicy,
      }
    },
    /** 显式信任一个工作区（CLI 的 `macro-memory trust` 走这里）。 */
    trust(cwd = process.cwd(), source = 'macro-memory:cli') {
      const ws = normalizePathNFC(path.resolve(cwd))
      const ok = trustWorkspace(ws, { homeDir: homeNow(), source })
      return { workspace: ws, trusted: ok, homeDir: homeNow() }
    },
    /** 已信任的工作区清单。 */
    trustedList() {
      return listTrusted(homeNow())
    },
    /** L0 常驻注入文本（字符上限按配置裁）。 */
    injection({ maxChars } = {}) {
      const budget = guideBudget(maxChars ?? macroCfg.guideMaxChars)
      return clampGuide(GUIDE_TEXT, budget.value)
    },
    /**
     * L0.5 常驻状态：**和真的注入到消息尾部的那段同源、同尺**（同一份 buildResident）。
     *
     * 存在的理由：注入层只对模型说话，用户看不见自己「被记着什么」。CLI 的 `ambient`
     * 与将来的面板都走这里——一份实现，两个出口，读数不会各说各话。
     *
     * 三条与注入层一致的规矩：
     *  ① 只读：库不在就说「还没有」，**绝不建空库**；
     *  ② 关掉 / 上限 0 / 库不在，都返回 `text: ''` 并给一句 `why`，不抛错；
     *  ③ 上限与开关读活配置（`macroCfg`），所以设置页改完立刻反映。
     */
    ambient({ cwd = process.cwd(), maxChars, now, agentId } = {}) {
      const ws = normalizePathNFC(path.resolve(cwd))
      const dir = meowDirReader()
      let file = ''
      try {
        file = typeof Meow.memoryDbPath === 'function' ? Meow.memoryDbPath(ws, dir) : ''
      } catch {
        file = ''
      }
      const enabled = ambientEnabledOf(macroCfg.ambient)
      const limit = Number.isFinite(maxChars) ? Math.max(0, Math.floor(maxChars)) : ambientCharsOf(macroCfg.ambientMaxChars)
      const exists = file !== '' && fs.existsSync(file)
      const base = { workspace: ws, dir: path.join(ws, dir), file, exists, enabled, limit, text: '', why: '', built: null, tailMark: AMBIENT_TAIL_MARK }
      try {
        Meow.assertSafeMemoryDbPath(ws, dir)
      } catch (err) {
        if (err?.code !== 'MEOW_STORAGE_LINKED') throw err
        return { ...base, refused: true, why: `${err.message}。这次不注入任何记忆，也没有打开现库。` }
      }
      if (!enabled) return { ...base, why: '配置里关掉了（ambient=false）' }
      if (limit <= 0) return { ...base, why: '上限是 0（等于关掉）' }
      if (!exists) return { ...base, why: '这个工作区还没有记忆库（不为你建空库）' }
      const refusedTrust = readTrustRefusal(ws, dir)
      if (refusedTrust) return { ...base, refused: true, why: refusedTrust.why }
      const schema = schemaGate(ws, dir)
      if (schema.readOnly) {
        const why = schema.reason === 'unreadable'
          ? '记忆库打不开（版本门读不出结构）：这次不注入任何记忆，也不代表没有可注入的条目。先检查文件权限或损坏情况，再用备份恢复。'
          : `记忆库版本门已停读：${schemaRefusalText(schema)} 这次不注入任何记忆。`
        return { ...base, refused: true, schema, why }
      }
      // [local-patch 2026-12-13 P104] 库被写坏时 getDb 直接抛「file is not a database」：
      // ambient 是注入层的取数口，一抛就等于这一轮注入整体失败（调用方只当「没内容」还好，
      // 直接崩就是会话开不了场）。这里退化成「这次不注入 + 说清原因」，绝不假装「没有待办」。
      // [local-patch 2026-12-13 P134] 注入取数原来只有「操作者视角」：同一台机器上别的 agent 的 private
      // 条目照样算进「共 N 条」与项目分布，而真正注入给某个 agent 的那段是过了 hidden 的——两个口子
      // 各说一套。给 agentId 就按归属算一份 hidden（与工具面 buildVisibility 同一本账）。
      const self = typeof agentId === 'string' ? agentId.trim() : ''
      let hidden = null
      if (self !== '') {
        try {
          const store = ownerStoreFor(ws, dir)
          hidden = store ? buildVisibility(store, self)?.hidden ?? null : null
        } catch {
          hidden = null
        }
      }
      let built
      try {
        built = buildResident(Meow.getDb(ws, dir), { maxChars: limit, workspace: ws, dir, ...(hidden ? { hidden } : {}), ...(Number.isFinite(now) ? { now } : {}) })
      } catch (err) {
        const msg = String(err?.message ?? err)
        if (err?.code === 'MEOW_STORAGE_LINKED') {
          return { ...base, refused: true, why: `${msg}。这次不注入任何记忆，也没有打开现库。` }
        }
        if (!isDbBrokenError(err)) throw err
        return { ...base, why: `记忆库打不开（报错「${msg}」）：这次不注入任何记忆，也不代表没有可注入的条目。先用备份恢复（tools/restore-live-db.mjs），再重开这一轮。` }
      }
      return {
        ...base,
        view: self === '' ? { agentId: '', filtered: false } : { agentId: self, filtered: hidden !== null },
        text: built.text,
        built,
        truncated: built.text.endsWith(AMBIENT_TAIL_MARK),
      }
    },
    /** 库版本门状态（doctor / CLI migrate 用，只读不写）。 */
    schemaState(cwd = process.cwd()) {
      const ws = normalizePathNFC(path.resolve(cwd))
      return { workspace: ws, dir: path.join(ws, meowDirReader()), ...schemaGate(ws, meowDirReader()) }
    },
    /**
     * 归属分布账（UI 概览 / 共享矩阵 / agent 页用，只读不写）。
     *
     * 只读的意思很具体：库不存在就返回空账，**不建库、不建表**——打开 UI 看一眼不该在
     * 任何工作区里留下 `.dsh-meow/`。要看「各层真实条数」请跑 `macro-memory stats`，
     * 那是 meow 自己的账；这里只报「我们记过归属的那部分」，两者差多少正好说明还有多少
     * 老条目没有归属（0.9 之前写的一律没有）。
     */
    census(cwd = process.cwd()) {
      const ws = normalizePathNFC(path.resolve(cwd))
      const dir = meowDirReader()
      const base = {
        workspace: ws,
        dir: path.join(ws, dir),
        dataDir,
        total: 0,
        scopes: { private: 0, workspace: 0, global: 0 },
        layers: {},
        matrix: {},
        owners: 0,
        agents: [],
      }
      const refusedTrust = readTrustRefusal(ws, dir)
      if (refusedTrust) return { ...base, refused: true, reason: refusedTrust.reason, why: refusedTrust.why }
      const schema = schemaGate(ws, dir)
      if (schema.readOnly) return { ...base, refused: true, reason: schema.reason, schema, why: schemaRefusalText(schema) }
      const store = ownerStoreFor(ws, dir)
      const c = store && typeof store.census === 'function' ? store.census() : null
      const agents = store && typeof store.agents === 'function' ? store.agents() : []
      return {
        ...base,
        ...(c ?? {}),
        agents: agents.map((a) => ({ owner: String(a.owner ?? ''), n: Number(a.n ?? 0), first: a.first ?? null, last: a.last ?? null })),
      }
    },
    /**
     * 共享层状态（doctor / `macro-memory stats` 用，只读不写）。
     *
     * 三档的说法与回执一致：`standalone` 没装服务、`shared` 服务在跑、`readonly`
     * `serve.json` 还在但连不上（待补交队列这时候才有意义）。
     */
    async shareState() {
      const found = await discover(dataDir)
      const mode = found.mode === 'stale' ? 'readonly' : found.mode
      return {
        mode,
        dataDir,
        serveFile: serveFilePath(dataDir),
        pending: pendingCount(dataDir),
        info: found.info
          ? { pid: found.info.pid, url: found.info.url, startedAt: found.info.startedAt, version: found.info.version }
          : null,
        stats: found.stats ?? null,
        reason: found.reason ?? null,
      }
    },
    /**
     * 显式迁移（只在用户敲 `macro-memory migrate` 时跑）。
     *
     * 只做一件事：把 `PRAGMA user_version` 抬到适配层认识的版本。v0 → v1 的表结构
     * 与 meow 建出来的完全一样（meow 从不写 user_version），所以这一步是**记账**，
     * 不是改结构；将来加列/加表的 DDL 都挂在这个函数里，一处升级。
     *
     * 真写之前先 `vacuumInto` 出一份一致副本（不是 `copyFile`——WAL 里可能还有页）；
     * 库比适配层新时**不降级**：那条路只能靠升级适配层，猜着打戳等于替别人做决定。
     */
    migrateSchema(cwd = process.cwd(), { to = SCHEMA_VERSION, dryRun = false } = {}) {
      const ws = normalizePathNFC(path.resolve(cwd))
      const dir = meowDirReader()
      const file = path.join(ws, dir, 'memory.db')
      if (!fs.existsSync(file)) return { ok: false, reason: 'no-db', from: null, to, backup: null }
      const probed = probeSchemaFile(file)
      const from = probed.dbVersion
      if (from === null || probed.reason === 'unreadable') return { ok: false, reason: 'unreadable', from: null, to, backup: null }
      if (from === to) return { ok: true, reason: 'already', from, to, backup: null }
      if (from > to) return { ok: false, reason: 'db-newer', from, to, backup: null }
      if (dryRun) return { ok: true, reason: 'would-stamp', from, to, backup: null }
      const refusedTrust = readTrustRefusal(ws, dir)
      if (refusedTrust) return { ok: false, reason: refusedTrust.reason, from, to, backup: null, why: refusedTrust.why }
      const db = Meow.getDb(ws, dir)
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      const backup = `${file}.bak-${stamp}`
      try {
        db.vacuumInto(backup)
      } catch (err) {
        warn('一致副本没做出来，退回整文件复制：', errText(err))
        fs.copyFileSync(file, backup)
      }
      const written = stampSchema(db, to)
      return { ok: true, reason: 'stamped', from, to: written, backup }
    },
    /** L2 完整手册（按需给）。 */
    fullGuide() {
      return buildFullGuide(bridge)
    },
    /** 引擎里实际注册到的子插件工具名（排障用）。 */
    captured() {
      return bridge.names()
    },
    stats() {
      return { ...host.stats(), ready, captured: bridge.names().length }
    },
    async close() {
      if (closed) return
      closed = true
      liveEngines = Math.max(0, liveEngines - 1)
      try {
        await host.dispose()
      } catch (err) {
        warn('拆卸宿主失败：', errText(err))
      }
      if (liveEngines > 0) {
        // 还有别的引擎在这个进程里用库：库句柄留着，别替它关。
        return
      }
      try {
        await Meow.closeAllDbs?.()
      } catch (err) {
        warn('关库失败：', errText(err))
      }
      try {
        await Nebula.closeAllDbs?.()
      } catch {
        /* 星图没导出这个函数是正常的 */
      }
    },
  }
}

export { writeConfigFile } from './config.js'
export { createMiniHost } from './mini-host.js'
export { defaultDataDir, resolveDataDir, dbDirOf, CONFIG_FILE } from './paths.js'
