/**
 * [macro-fusion 0.6.68 / 0.6.69] 记忆库快照：把「库被写坏一次 = 记忆全灭」变成「退一份回去」。
 * 0.6.69 补的是另一半——**退之前先看清楚要退掉什么**（`compareWithLive` 只读做差，见文件下半段）。
 *
 * 病（2026-11-25 的真事，见 docs/INTERNAL.md 9.267）：16:38 一个开发脚本把 4,096 字节的空壳
 * fixture 库盖到了活库上，2,613 条记忆当场只剩一个空 schema。引擎自己有一个
 * `backupMemoryDb()`（dream 收尾时 `VACUUM INTO` 成 `memory.db.bak`），但它的配置默认
 * `backup: { enabled: false }`——事故前**一个字节的备份都没有**，最后靠翻 174MB 会话转写与
 * 半年前的分析快照，才把 2,202 条抠回来。
 *
 * 三条处方，各自只解决一件事：
 *  ① **不复用那一个 `.bak`**。单份备份在「连续几次写坏」面前等于没有：第二份坏库一来，
 *     唯一的好备份就被盖掉了。这里按时间戳一份一份留（默认 7 份），谁坏都还有别的。
 *  ② **取快照只走 `VACUUM INTO`**，不做文件复制。库正被写时直接复制出来是撕裂的；
 *     而撕裂的快照比没有快照更坏——它会让人以为「退得回去」。
 *  ③ **便宜到可以每轮问一次**：先 stat（`memory.db` 与 `-wal` 的 mtime、最新快照的 mtime），
 *     库没变就一个字节都不写、连库都不打开；真变了才 VACUUM，且默认一小时最多一次。
 *
 * 边界（改这个文件之前先读）：
 *  - 快照目录在 `$DSH_HOME/macro-memory/snapshots/<工作区尾部>`，**不放进 `.dsh-meow`**：
 *    那里是记忆引擎的地盘，我们的缓存不该跟库混在一起（也躲开同步器/宿主清理）。
 *  - 这里**只写快照，不做复原**。复原要停进程、要删 `-wal`/`-shm`，属于危险动作，
 *    必须由人看着做（`tools/restore-live-db.mjs`，Windows 另有 `.ps1` 版），面板只给现成命令。
 *  - 任何失败都回在返回值里，不抛——快照是保险，不是主流程。
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import * as Meow from '../../vendor/meow-memory/lib/index.js'
import { isWindows } from './platform.js'
import { adoptLegacyDir, dirKeyOf, legacyDirKeyOf, macroHome } from './store.js'
import { assertDirectoryChain } from './reclaim.js'
import { cutHead } from './clip.js'

export function liveStoragePath(workspace, dir, meow = Meow) {
  try {
    const dbPath = meow.memoryDbPath(workspace, dir)
    if (typeof dbPath !== 'string' || dbPath.trim() === '') return { error: '记忆库路径为空' }
    for (const target of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`, `${dbPath}-journal`]) {
      assertDirectoryChain(target, { workspace, label: '记忆库存储', code: 'MACRO_STORAGE_LINKED' })
    }
    return { dbPath }
  } catch (err) {
    return { error: String(err?.message ?? err) }
  }
}

/**
 * `node:sqlite` 的取法（0.7.0 · mac 适配）：**不用顶层静态 import**。
 *
 * 静态 import 一个不存在的内置模块，会让整个插件在**加载阶段**就抛——连 9 个工具都注册不上，
 * 用户看到的是一句 `Cannot find module 'node:sqlite'`，而不是「快照这一层不可用」。
 * 这个模块是 Node 22.5 才加的（22.x 带实验标记、24 起稳定），而 DSH 桌面端各平台不是同一个
 * 构建：mac 版的 Electron/Node 与 Windows 版不保证一致（本机 Windows 宿主自带
 * v24.21.0，`node:sqlite` 在）。所以这里改成动态 import + 失败即降级：
 * 记忆读写、检索、注入一行都不受影响，只有「库快照」这一层明确说清「这台机器取不到」。
 *
 * 注意范围：引擎（`vendor/meow-memory/lib/index.js:12`）自己仍静态 import `node:sqlite` ——
 * 插件本体要求宿主 Node ≥ 22.5 这条底线由它决定，本文件只负责「快照层」不在这个前提之外
 * 再制造一个新的崩溃点。`tools/probe-platform.mjs` 会同时钉住这两件事。
 */
let DatabaseSyncCtor = null
let sqliteLoadError = ''
try {
  const mod = await import('node:sqlite')
  const ctor = mod?.DatabaseSync ?? mod?.default?.DatabaseSync ?? null
  if (typeof ctor === 'function') DatabaseSyncCtor = ctor
  else sqliteLoadError = 'node:sqlite 里没有 DatabaseSync 导出'
} catch (err) {
  sqliteLoadError = String(err?.message ?? err)
}

/** 这台机器的 Node 有没有 `node:sqlite`（自检与面板都问这一句，不各自 try/catch）。 */
export function sqliteAvailable() {
  return typeof DatabaseSyncCtor === 'function'
}

/** 不可用的原因（可用时是空串）——回执要能说清「为什么这次没有快照」。 */
export function sqliteReason() {
  return sqliteAvailable() ? '' : sqliteLoadError || '这一版 Node 没有内置 node:sqlite'
}

/**
 * 默认留几份。
 *
 * [macro-fusion 0.27.0] 7 → 3：7 份的口径是「一天一次、退回到出事之前」，但实际每份是
 * 整个库的 VACUUM 副本（四个工作区实测 25 份 / 36.2 MB，单个最大 25.5 MB），而两次快照
 * 的最小间隔只有一小时——一天真出事，7 份也就覆盖一天多。留 3 份够回答同一个问题
 * （最新 / 上一份 / 再上一份），把占地压到 15 MB 以内；要更久的历史，用户自己 `apply` 前
 * 拷一份出去就行，比默默占着 36 MB 更诚实。
 */
export const SNAPSHOT_KEEP = 3
/** 两次快照的最小间隔：库每轮都在写，不设间隔等于每轮 VACUUM 一次。 */
export const SNAPSHOT_GAP_MS = 60 * 60 * 1000
/** 快照文件名里的时间戳格式，也是排序依据（字典序＝时间序）。 */
const NAME_RE = /^memory-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\.db$/

const pad = (n) => String(n).padStart(2, '0')

/** 快照文件名里的本地时间戳（和人对表，不用 UTC）。 */
export function stampOf(ms) {
  const d = new Date(ms)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

/** 时间戳 → 毫秒（解析不出来回 0，排序时自然沉底）。 */
function msOf(name) {
  const m = NAME_RE.exec(name)
  if (m === null) return 0
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime()
}

/**
 * 快照目录：一个工作区一个子目录，可读名取工作区路径尾部 96 字符并由完整规范化路径的摘要区分。
 * 已有旧摘要目录时首次复制到新键，之后只读写副本；旧目录原样保留（P633）。
 */
export function snapshotDir(workspace) {
  const next = join(macroHome(), 'snapshots', dirKeyOf(workspace, { path: true }))
  const legacy = join(macroHome(), 'snapshots', legacyDirKeyOf(workspace, { path: true }))
  return adoptLegacyDir(next, legacy)
}

/**
 * 文件像不像一份 SQLite 库（只看前 16 字节与最小体积）。
 *
 * [local-patch 2026-12-13 P123] 为什么不直接 `openReadOnly`：这个判断在**每一轮 pre-step**
 * 都跑一次（拿最新那份当「库有没有变」的基线），开库句柄 + 查 sqlite_master 太重；文件头
 * 被写坏、或者只剩几百字节的残片，读 16 字节就够认出来。
 */
function looksSqlite(file, bytes) {
  if (!(bytes >= 1024)) return false
  try {
    const fd = openSync(file, 'r')
    try {
      const head = Buffer.alloc(16)
      const got = readSync(fd, head, 0, 16, 0)
      return got === 16 && head.subarray(0, 16).toString('latin1') === 'SQLite format 3\u0000'
    } finally {
      closeSync(fd)
    }
  } catch {
    return false
  }
}

/**
 * 盘上的快照清单，最新在前。
 * 目录不存在 → 空数组；单个文件 stat 失败 → 跳过（一行坏文件不该让清单读不出来）。
 *
 * 每项带 `broken`：文件头不是 SQLite、或小到不可能是库。**不把它从清单里删掉**——面板要
 * 让用户看见「最新那份是坏的」，静默跳过等于把证据也删了。
 */
export function listSnapshots(workspace) {
  const dir = snapshotDir(workspace)
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    if (!NAME_RE.test(name)) continue
    const file = join(dir, name)
    try {
      const st = statSync(file)
      out.push({ name, file, bytes: st.size, at: st.mtimeMs, stamp: msOf(name), broken: !looksSqlite(file, st.size) })
    } catch {
      /* 一个读不到的文件不参与清单 */
    }
  }
  out.sort((a, b) => b.stamp - a.stamp)
  return out
}

/**
 * 只留最近 `keep` 份，多出来的删掉（先删最老的）。
 * 返回删掉的份数；任何一步失败都只落在返回值里。
 */
export function pruneSnapshots(workspace, keep = SNAPSHOT_KEEP) {
  const list = listSnapshots(workspace)
  // keep 不是有限正数时一份都不删：`NaN <= 0` 是 false，`list.slice(NaN)` 却等于 slice(0)，会把整个工作区的快照删光
  if (!Number.isFinite(keep) || keep <= 0) return 0
  // [local-patch 2026-12-13 P123] 坏文件不占名额、也不自动删：它已经打不开了，但「最新那份坏了」
  // 本身是要给用户看的证据；若把它算进 keep，一份坏快照就会挤掉一份真能退回去的好快照。
  const healthy = list.filter((item) => item.broken !== true)
  if (healthy.length <= keep) return 0
  let removed = 0
  for (const item of healthy.slice(keep)) {
    try {
      rmSync(item.file, { force: true })
      removed += 1
    } catch {
      /* 删不掉就留着，下次再删 */
    }
  }
  return removed
}

/** 库文件本身的时间戳（`memory.db` 与它的 `-wal` 取最大——有 WAL 时新内容在 WAL 里）。 */
export function dataMtimeOf(dbPath) {
  let ms = 0
  for (const p of [dbPath, `${dbPath}-wal`]) {
    try {
      ms = Math.max(ms, statSync(p).mtimeMs)
    } catch {
      /* 没有这个文件 */
    }
  }
  return ms
}

/**
 * 取一份快照（按需：库没变、或距上一份不到 `gapMs`，就什么都不做）。
 *
 * @returns {{status:string, file?:string, bytes?:number, removed?:number, skipped?:string, error?:string}}
 *   status: `taken` 真存了 / `fresh` 库没变或刚存过 / `no-ws` 拿不到工作区 /
 *   `no-db` 这个工作区还没有库 / `error` 存失败（`error` 里是原话）
 */
function reserveSnapshotFile(file) {
  try {
    const fd = openSync(file, 'wx')
    try { closeSync(fd) } catch {}
    return true
  } catch (err) {
    if (err?.code === 'EEXIST') return false
    throw err
  }
}

function snapshotTmpOf(file) {
  return `${file}.${process.pid}.${Math.random().toString(36).slice(2, 10)}.tmp`
}

export function takeSnapshot({
  workspace = '',
  dir = '.dsh-meow',
  keep = SNAPSHOT_KEEP,
  gapMs = SNAPSHOT_GAP_MS,
  now = Date.now(),
  force = false,
  meow = Meow,
} = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return { status: 'no-ws' }
  const storage = liveStoragePath(ws, dir, meow)
  if (storage.error !== undefined) return { status: 'error', error: storage.error }
  const dbPath = storage.dbPath
  if (!existsSync(dbPath)) return { status: 'no-db' }
  const list = listSnapshots(ws)
  const last = list[0]
  // [local-patch 2026-12-13 P123] 最新那份打不开时，它不能当「库没变」的基线：拿它比较只会得到
  // `fresh/unchanged`，于是这条工作区从此再也不存快照，而用户以为保险还在。坏的那份留着不动，
  // 照常再存一份新的，并在返回值里点名。
  const brokenNewest = last !== undefined && last.broken === true ? last.name : ''
  if (!force && last !== undefined && brokenNewest === '') {
    // 两条闸：①库自上一份之后没再写过 → 存了也是同一份；②刚存过 → 别每轮都存。
    if (last.at >= dataMtimeOf(dbPath)) return { status: 'fresh', file: last.file, skipped: 'unchanged' }
    if (now - last.at < gapMs) return { status: 'fresh', file: last.file, skipped: 'gap' }
  }
  const outDir = snapshotDir(ws)
  let file = join(outDir, `memory-${stampOf(now)}.db`)
  let reserved = false
  try {
    mkdirSync(outDir, { recursive: true })
    if (!force) {
      if (existsSync(file) || !reserveSnapshotFile(file)) {
        return { status: 'fresh', file, skipped: 'same-second' }
      }
      reserved = true
    } else {
      let got = false
      for (let step = 0; step < 60; step += 1) {
        const cand = join(outDir, `memory-${stampOf(now + step * 1000)}.db`)
        if (reserveSnapshotFile(cand)) {
          file = cand
          got = true
          break
        }
      }
      if (!got) return { status: 'fresh', file, skipped: 'same-second' }
      reserved = true
    }
  } catch (err) {
    if (reserved) {
      try { rmSync(file, { force: true }) } catch {}
    }
    return { status: 'error', error: String(err?.message ?? err) }
  }
  if (!reserved) return { status: 'fresh', file, skipped: 'same-second' }
  const tmp = snapshotTmpOf(file)
  let moved = false
  try {
    meow.getDb(ws, dir).vacuumInto(tmp)
    renameSync(tmp, file)
    moved = true
  } catch (err) {
    try { rmSync(tmp, { force: true }) } catch {}
    if (!moved) {
      try { rmSync(file, { force: true }) } catch {}
    }
    return { status: 'error', error: String(err?.message ?? err) }
  }
  const removed = pruneSnapshots(ws, keep)
  let bytes = 0
  try {
    bytes = statSync(file).size
  } catch {
    /* 刚写完就 stat 失败：字节数留 0，不影响「存下来了」这个结论 */
  }
  return { status: 'taken', file, bytes, removed, ...(brokenNewest === '' ? {} : { brokenNewest }) }
}

/**
 * [macro-memory 0.19.0 · PLAN-HISTORY H5] 版本档：快照按小时滚动、只留 7 份，于是「0.18.0 那会儿
 * 库是什么样」最多一小时零七份就没了。版本档换一个轴——**按插件版本各留一份**，不参与滚动清理：
 *
 *  - 触发：每轮 pre-step 问一次「这个工作区的版本档里，最新那份是不是当前版本」，
 *    是就一个字节都不写（只读一个几十字节的 `versions.json`），不是才 `VACUUM INTO` 一份。
 *  - 落点：`$DSH_HOME/macro-memory/versions/<工作区尾部>/memory-<时间戳>-v<版本>.db`，
 *    与快照同一个家目录、**不进 `.dsh-meow`**（那条边界是 S13 钉住的：快照层不往记忆引擎的地盘写）。
 *  - 上限 `VERSION_KEEP = 12`：这个轴是「版本」，不是「时间」，十二个版本足够回看，多出来的删最老。
 *  - 只存不还原：`.db` 是独立的完整库，要看就只读打开（`tools/` 里的复原脚本只认快照目录，
 *    版本档刻意不接进去——覆盖活库是人的决定，不是插件的）。
 */
export const VERSION_KEEP = 12
const VERSION_INDEX = 'versions.json'

export function versionDir(workspace) {
  const next = join(macroHome(), 'versions', dirKeyOf(workspace, { path: true }))
  const legacy = join(macroHome(), 'versions', legacyDirKeyOf(workspace, { path: true }))
  return adoptLegacyDir(next, legacy)
}

/** 版本档文件名：`memory-<时间戳>-v<版本>.db`，同一秒撞车时再补 `-2`、`-3`。 */
const VERSION_NAME_RE = /^memory-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-v([A-Za-z0-9_.-]+?)(?:-\d+)?\.db$/

/**
 * 盘上真实存在的版本档。
 *
 * [local-patch 2026-12-13 P124] 索引（`versions.json`）只是线索：它被删掉、写坏、或者写到一半断电，
 * 原先的 `listVersionArchives` 就直接回空数组——于是盘上的档「不存在」了：面板念 0 份、
 * `archiveVersion` 每次启动都以为还没存过当前版本、再存一份，而轮转也永远看不到这些文件，
 * 目录只增不减。盘才是事实，这里先扫目录。
 */
function versionEntriesOnDisk(workspace) {
  const dir = versionDir(workspace)
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out = []
  for (const name of names) {
    const m = VERSION_NAME_RE.exec(name)
    if (m === null) continue
    try {
      const st = statSync(join(dir, name))
      out.push({
        version: m[7],
        name,
        file: join(dir, name),
        bytes: st.size,
        at: new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime(),
      })
    } catch {
      /* 读不到就跳过：一个坏文件不该让整张清单消失 */
    }
  }
  return out
}

/**
 * 版本档清单（新→旧）。盘上的文件是主，索引只用来补「版本号被 safeV 改写过」这类信息。
 * 索引读不出来 → 照常按盘上的文件列，不抛、也不回空。
 */
export function listVersionArchives(workspace) {
  const onDisk = versionEntriesOnDisk(workspace)
  if (onDisk.length === 0) return []
  const byName = new Map(onDisk.map((x) => [x.name, x]))
  let parsed
  try {
    parsed = JSON.parse(readFileSync(join(versionDir(workspace), VERSION_INDEX), 'utf8'))
  } catch {
    return onDisk.sort((a, b) => b.at - a.at)
  }
  const entries = Array.isArray(parsed?.entries) ? parsed.entries : []
  for (const e of entries) {
    const name = String(e?.name ?? '')
    // name 来自索引 JSON（人可改、也可能被别的进程写坏）：不在盘上扫出来的名单里就整条不认
    // （带路径分隔符或 `..` 的名字自然也不会在名单里）。
    const hit = byName.get(name)
    if (hit === undefined) continue
    const v = String(e?.version ?? '').trim()
    if (v !== '') hit.version = v
    const at = Number(e?.at ?? 0)
    if (Number.isFinite(at) && at > 0) hit.at = at
  }
  return [...byName.values()].sort((a, b) => b.at - a.at)
}

function writeVersionIndex(workspace, entries) {
  const dir = versionDir(workspace)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, VERSION_INDEX)
  const tmp = `${file}.${process.pid}.tmp`
  const payload = JSON.stringify({ keep: VERSION_KEEP, entries }, null, 2)
  try {
    writeFileSync(tmp, payload, 'utf8')
    renameSync(tmp, file)
  } catch (err) {
    try {
      rmSync(tmp, { force: true })
    } catch {
      /* 清 tmp 失败不影响结论 */
    }
    throw err
  }
}

/** 插件的版本号（`package.json` 只读一次；SEA 里读不到就回空串，版本档这一层整体让位）。 */
let cachedVersion = ''
export function pluginVersion() {
  if (cachedVersion !== '') return cachedVersion
  try {
    const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
    cachedVersion = String(pkg?.version ?? '').trim()
  } catch {
    cachedVersion = ''
  }
  return cachedVersion
}

/**
 * 版本变了就存一份。返回 `archived` / `same-version` / `no-db` / `no-ws` / `no-version` / `error`，
 * 任何失败都只回在返回值里——版本档是保险，不许反咬主流程。
 */
export function archiveVersion({
  workspace = '',
  dir = '.dsh-meow',
  version = '',
  now = Date.now(),
  keep = VERSION_KEEP,
  meow = Meow,
} = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return { status: 'no-ws' }
  const v = String(version ?? '').trim() || pluginVersion()
  if (v === '') return { status: 'no-version' }
  const storage = liveStoragePath(ws, dir, meow)
  if (storage.error !== undefined) return { status: 'error', error: storage.error }
  const dbPath = storage.dbPath
  if (!existsSync(dbPath)) return { status: 'no-db' }
  const list = listVersionArchives(ws)
  if (list[0] !== undefined && list[0].version === v) return { status: 'same-version', file: list[0].file, version: v }
  const outDir = versionDir(ws)
  const safeV = v.replace(/[^A-Za-z0-9_.-]+/g, '_')
  let name = ''
  let file = ''
  let reserved = false
  try {
    mkdirSync(outDir, { recursive: true })
    for (let step = 0; step < 60; step += 1) {
      const cand = `memory-${stampOf(now)}-v${safeV}${step === 0 ? '' : `-${step + 1}`}.db`
      const candFile = join(outDir, cand)
      if (reserveSnapshotFile(candFile)) {
        name = cand
        file = candFile
        reserved = true
        break
      }
    }
  } catch (err) {
    if (reserved && file !== '') {
      try { rmSync(file, { force: true }) } catch {}
    }
    return { status: 'error', error: String(err?.message ?? err) }
  }
  if (!reserved) return { status: 'error', error: '同一秒的版本档位已经用满（60 份）' }
  const tmp = snapshotTmpOf(file)
  let bytes = 0
  let moved = false
  try {
    meow.getDb(ws, dir).vacuumInto(tmp)
    renameSync(tmp, file)
    moved = true
    bytes = statSync(file).size
  } catch (err) {
    try { rmSync(tmp, { force: true }) } catch {}
    if (!moved) {
      try { rmSync(file, { force: true }) } catch {}
    }
    return { status: 'error', error: String(err?.message ?? err) }
  }
  const entries = [{ version: v, name, bytes, at: now }, ...list.map((e) => ({ version: e.version, name: e.name, bytes: e.bytes, at: e.at }))]
  const cap = Math.max(1, Number(keep) || VERSION_KEEP)
  const removed = entries.slice(cap)
  let removedCount = 0
  const removeErrors = []
  for (const e of removed) {
    try {
      rmSync(join(outDir, e.name), { force: true })
      removedCount += 1
    } catch (err) {
      /* 删不掉就下次再删：索引先收口，但失败不能算进已清理数。 */
      removeErrors.push({ file: e.name, error: String(err?.code || err?.message || err || 'unknown') })
    }
  }
  try {
    writeVersionIndex(ws, entries.slice(0, cap))
  } catch (err) {
    return { status: 'error', error: String(err?.message ?? err), file, bytes }
  }
  return { status: 'archived', file, bytes, version: v, removed: removedCount, removeFailed: removeErrors.length, removeErrors }
}

/** 字节数说成人话（面板用；不进判定）。 */
export function humanBytes(n) {
  const v = Number(n)
  if (!Number.isFinite(v) || v <= 0) return '0 B'
  if (v < 1024) return `${v} B`
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`
  return `${(v / (1024 * 1024)).toFixed(2)} MB`
}

/**
 * 复原要人看着做：面板只给现成命令，不给「一键覆盖」。
 *
 * [0.7.0 · mac 适配] 命令按平台给：Windows 上是 `copy` / `del`，mac 与 Linux 上是
 * `cp` / `rm -f`。原先这里只写 `copy` / `del`，mac 用户照抄会得到
 * `copy: command not found`——「给了错命令」比「没给命令」更坏：他以为自己照着做了。
 * 脚本那一行也统一指向跨平台的 `tools/restore-live-db.mjs`（`.ps1` 只作 Windows 备选）。
 */
export function restoreHint(workspace, dir = '.dsh-meow', file = '') {
  let dbPath = ''
  try {
    dbPath = Meow.memoryDbPath(workspace, dir)
  } catch {
    dbPath = join(String(workspace ?? ''), dir, 'memory.db')
  }
  const src = file === '' ? '<快照文件>' : file
  const win = isWindows()
  const copyLine = win ? `copy "${src}" "${dbPath}"` : `cp "${src}" "${dbPath}"`
  const rmLine = win ? `del "${dbPath}-wal" "${dbPath}-shm"` : `rm -f "${dbPath}-wal" "${dbPath}-shm"`
  return [
    '复原（先退出 DSH，别让进程握着库）：',
    `  1) 备份现状：把 ${dbPath}（连同 -wal / -shm）复制到别处`,
    `  2) 拷回快照：${copyLine}`,
    `  3) 删掉旧日志：${rmLine}（留着会被回放，覆盖回来的库又变坏）`,
    '仓库里有一份做了同样三件事的脚本：node tools/restore-live-db.mjs --source "<快照文件>"（先加 --dry-run 看一眼）。',
  ].join('\n')
}

/**
 * [macro-fusion 0.6.69] 退之前先看清楚要退掉什么。
 *
 * 病：0.6.68 让「库坏了」有了退路，但**退哪一份、退掉多少、会不会把今天写的东西一起扔掉**，
 * 全要人去猜。9.268 的边界④就是这么写的：「真丢了只能退到上一份，退完之后的增量照样没了」——
 * 事故现场最需要的恰恰是这一句读数：快照 2,197 条、现库 2,202 条，退回去丢掉 5 条（哪 5 条）。
 *
 * 处方：**只读**地把两份库各数一遍，按 id 做差。三条边界：
 *  - 快照用独立的 `DatabaseSync(file, { readOnly: true })` 打开：不碰引擎的缓存连接、不上写锁，
 *    它是一份静止的库文件，没有任何理由让它参与 WAL 那一套；
 *  - 现库走引擎已经开着的那个连接（`meow.getDb`），不另开一个写句柄去抢锁；开之前先
 *    `existsSync` 判一下——引擎的 `getDb` 会顺手建库，面板不该有副作用；
 *  - 差集只报「多了/少了多少条、按层分布、前几条标题」，**不做内容级 diff**：
 *    面板是拿来做「退还是不退」这决定的，不是拿来看逐字改动。
 */
/** 库里的七张表（层）。顺序与引擎 `LEVELS` 一致：面板按这个顺序念，读起来跟体检/星图一个口味。 */
export const SNAPSHOT_LEVELS = ['soul', 'user', 'project', 'fact', 'lesson', 'topic', 'rules']

/** 只读打开一个库文件（快照用）。失败只回 `{status:'error'}`，不抛。 */
export function openReadOnly(file) {
  if (!existsSync(file)) return { status: 'no-file' }
  // 先认文件头：SQLite 库以 `SQLite format 3\0` 开头。少了这一步，坏文件（空壳、被别的
  // 东西写过的 4 KB）也能「打开成功」——每张表都查不出来、`readShape` 就回 0 条，
  // 面板于是念成「快照 0 条、之后新写 2,202 条」。**坏快照读成空库，比读不出来更坏。**
  try {
    const fd = openSync(file, 'r')
    try {
      const head = Buffer.alloc(16)
      const got = readSync(fd, head, 0, 16, 0)
      if (got < 16 || head.subarray(0, 16).toString('latin1') !== 'SQLite format 3\u0000') {
        return { status: 'error', error: '不是 SQLite 库（文件头不对）' }
      }
    } finally {
      closeSync(fd)
    }
  } catch (err) {
    return { status: 'error', error: String(err?.message ?? err) }
  }
  // [0.7.0 · mac 适配] 取不到 `node:sqlite` 时**不抛**：快照是保险，不是主流程。
  // 走到这里说明文件在、头也对，缺的是运行时能力——必须说清是哪一种，别让面板念成「库坏了」。
  if (!sqliteAvailable()) {
    return { status: 'error', error: `这台机器的 Node 取不到 node:sqlite（${sqliteReason()}），快照层这次不工作` }
  }
  try {
    const db = new DatabaseSyncCtor(file, { readOnly: true })
    // 头对了也可能半张表：真查一次 sqlite_master，查不动就是坏库。
    db.prepare('SELECT COUNT(*) AS n FROM sqlite_master').get()
    return { status: 'ok', db }
  } catch (err) {
    return { status: 'error', error: String(err?.message ?? err) }
  }
}

/**
 * 只读打开、干完一定关（0.59.6）。
 *
 * 为什么不是「记得在每个出口 close」：`openReadOnly` 的调用方会走早退、抛错、循环里 return
 * 这几条路，每条都要记得关一次。漏一次不会当场报错——**句柄留到进程死**，Windows 上文件
 * 从此改不了名、删不掉，WAL 也没法回收（审计每调一次就漏一个）。`finally` 让「关」只有一处。
 *
 * 语义与 `openReadOnly` 一致：打不开就把状态原样交回，`value` 为空；打开了就一定有 `value`。
 */
export function withReadOnly(file, fn) {
  const probe = openReadOnly(file)
  if (probe.status !== 'ok') return { status: probe.status, error: probe.error, value: undefined }
  try {
    return { status: 'ok', error: undefined, value: fn(probe.db) }
  } finally {
    try {
      probe.db.close()
    } catch {
      // 关不上也不能改掉这次读数：句柄由进程回收，错误咽下。
    }
  }
}

/**
 * 一个库的形状：每条 id 属于哪一层、有没有标题、总共几条、最近一次写入。
 * 表不在（老库、半张 schema、坏库）就跳过那张表——**坏一张不该让整份读数作废**。
 */
export function readShape(handle) {
  const byLevel = {}
  const ids = new Map()
  const titles = new Map()
  // [local-patch 2026-12-13 P141] 逐条记时间：按可见性收窄时 newest 也要重算，
  // 否则「最近一次写入」会把别人的 private 也算进去。
  const updated = new Map()
  // [local-patch 2026-12-13 P125] 哪几张表根本不在这一份里（老版本建的库、半张 schema）：
  // 不记下来，对比就会把「这一层压根没有」念成「快照之后新写了 N 条」——退回去当然也会没有，
  // 但那是「这一份老得没有这张表」，不是「用户后来写了又丢了」。
  const missing = []
  let total = 0
  let newest = 0
  for (const table of SNAPSHOT_LEVELS) {
    let rows = []
    try {
      rows = handle.prepare(`SELECT id, title, content, updated_at FROM ${table}`).all()
    } catch {
      missing.push(table)
      continue
    }
    byLevel[table] = rows.length
    for (const row of rows) {
      const id = String(row.id ?? '')
      if (id === '') continue
      ids.set(id, table)
      const title = typeof row.title === 'string' && row.title.trim() !== '' ? row.title.trim() : String(row.content ?? '').trim()
      titles.set(id, title)
      total += 1
      const at = Number(row.updated_at)
      updated.set(id, Number.isFinite(at) ? at : 0)
      if (Number.isFinite(at) && at > newest) newest = at
    }
  }
  return { total, byLevel, ids, titles, updated, newest, missing }
}

/** 两份形状做差：现库多出来的（快照之后写的）、快照有现库没有的（退回去会带回来的）。 */
export function shapeDiff(live, snap) {
  const added = []
  const removed = []
  for (const [id, level] of live.ids) if (!snap.ids.has(id)) added.push({ id, level, title: live.titles.get(id) ?? '' })
  for (const [id, level] of snap.ids) if (!live.ids.has(id)) removed.push({ id, level, title: snap.titles.get(id) ?? '' })
  const tally = (list) => {
    const out = {}
    for (const item of list) out[item.level] = (out[item.level] ?? 0) + 1
    return out
  }
  return { added, removed, addedByLevel: tally(added), removedByLevel: tally(removed) }
}

/**
 * 挑一份「真能打开」的快照：默认最新在前找第一份读得动的；给了 `file` 就用它。
 * 为什么要挑：坏掉的那一份常常正好是最新的（写到一半断电、盘满、被别的程序写过）——
 * 面板如果把复原命令指向它，等于让人往坑里跳。
 * @returns {{item?:object, list:object[], skipped:object[], explicit:boolean}}
 */
export function pickSnapshot(workspace, { file = '' } = {}) {
  const list = listSnapshots(workspace)
  if (file !== '') {
    const found = list.find((x) => x.file === file)
    return { item: found ?? { file, at: 0, stamp: 0, bytes: 0, name: basename(file) }, list, skipped: [], explicit: true }
  }
  const skipped = []
  for (const item of list) {
    const probe = openReadOnly(item.file)
    if (probe.status === 'ok') {
      try {
        probe.db.close()
      } catch {
        /* 关不掉不影响判断 */
      }
      return { item, list, skipped, explicit: false }
    }
    skipped.push({ name: item.name, file: item.file, error: probe.error ?? probe.status })
  }
  return { item: undefined, list, skipped, explicit: false }
}

/**
 * 拿最新一份「读得动」的快照（或指定那一份）与现库对比。
 *
 * @returns {{status:string, file?:string, live?:object, snapshot?:object, added?:object, removed?:object, skipped?:object[], error?:string}}
 *   `ok` / `no-ws` / `no-snapshot`（一份都没有）/ `no-usable-snapshot`（有文件但全读不动）/
 *   `no-db` / `snapshot-error`（指定那一份读不动）/ `snapshot-empty`（能读但一条都没有）/ `error`
 */
// [local-patch 2026-12-13 P55] 快照对比会印「新写/丢掉的例如：<标题>」，而快照是整库的副本、
// 现库也不是这个 agent 一个人的：隐藏账里那几条的标题一个字都不能进回执（与 P34/P43 同口径）。
function visibleIds(hidden) {
  if (hidden === null || hidden === undefined) return () => true
  const set = hidden instanceof Set ? hidden : Array.isArray(hidden) ? new Set(hidden.map((one) => String(one))) : null
  if (set === null || set.size === 0) return () => true
  const list = [...set]
  return (id) => {
    const text = String(id ?? '')
    if (text === '') return true
    return !list.some((one) => text === one || text.startsWith(one))
  }
}

export function compareWithLive({ workspace = '', dir = '.dsh-meow', file = '', sample = 3, meow = Meow, hidden = null } = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return { status: 'no-ws' }
  const storage = liveStoragePath(ws, dir, meow)
  if (storage.error !== undefined) return { status: 'error', error: storage.error }
  const dbPath = storage.dbPath
  const picked = pickSnapshot(ws, { file })
  if (picked.item === undefined) {
    return picked.list.length === 0
      ? { status: 'no-snapshot' }
      : { status: 'no-usable-snapshot', skipped: picked.skipped }
  }
  const target = picked.item
  const skipped = picked.skipped
  if (!existsSync(dbPath)) return { status: 'no-db', file: target.file, skipped }
  const snap = openReadOnly(target.file)
  if (snap.status !== 'ok') return { status: 'snapshot-error', file: target.file, error: snap.error ?? snap.status, skipped }
  try {
    const snapShape = readShape(snap.db)
    let liveHandle
    try {
      liveHandle = meow.getDb(ws, dir)
    } catch (err) {
      return { status: 'error', file: target.file, error: String(err?.message ?? err) }
    }
    const liveShape = readShape(liveHandle.db)
    // [local-patch 2026-12-13 P141] added/removed 早就按可见性滤过，但
    // live.total / snapshot.total 还是整库口径：B 的「一致：2 条」里混着 A 的 private，
    // 既多报了数，又和「一致」自相矛盾（他其实只看得见 1 条）。两个总数一起收窄。
    const keep = visibleIds(hidden)
    const scopedShape = (shape) => {
      if (hidden === null || hidden === undefined) return shape
      const ids = new Map()
      const byLevel = {}
      let newest = 0
      for (const [id, level] of shape.ids) {
        if (!keep(id)) continue
        ids.set(id, level)
        byLevel[level] = (byLevel[level] ?? 0) + 1
        const at = Number(shape.updated?.get(id) ?? 0)
        if (Number.isFinite(at) && at > newest) newest = at
      }
      return { ...shape, ids, byLevel, total: ids.size, newest }
    }
    const liveView = scopedShape(liveShape)
    const snapView = scopedShape(snapShape)
    // 9.267 的现场就是这种库：文件是好的 SQLite（4,096 字节，`sqlite_master` 查得动），
    // 但七张表一条都没有。**退它等于把现库清空**，所以不能报成「之后新写 2,202 条」，
    // 得单独说一句「这一份是空的」。
    // [P623] 空壳判定跟展示同一口径：整库的隐藏 private 不能让可见快照假成非空，
    // 也不能替别人触发「会清空」的状态；反过来，可见快照为空时仍要提醒不可逆损失。
    if (snapView.total === 0 && liveView.total > 0) {
      return {
        status: 'snapshot-empty',
        file: target.file,
        at: target.at ?? 0,
        skipped,
        scoped: hidden !== null && hidden !== undefined,
        live: { total: liveView.total, byLevel: liveView.byLevel, newest: liveView.newest },
        snapshot: { total: 0, byLevel: snapView.byLevel, newest: 0 },
      }
    }
    const diff = shapeDiff(liveShape, snapShape)
    // [local-patch 2026-12-13 P125] 快照里没有这张表时，现库这一层的条目不进「之后新写」：
    // 它们从来没在快照的世界里存在过，退回去也就没有——两件事分开说。
    const absent = new Set(snapShape.missing ?? [])
    const inAbsent = diff.added.filter((x) => absent.has(x.level))
    const realAdded = diff.added.filter((x) => !absent.has(x.level))
    const limit = Math.max(0, Math.floor(Number(sample) || 0))
    const added = realAdded.filter((x) => keep(x.id))
    const withoutTable = inAbsent.filter((x) => keep(x.id))
    const removed = diff.removed.filter((x) => keep(x.id))
    const countByLevel = (list) => {
      const out = {}
      for (const one of list) out[one.level] = (out[one.level] ?? 0) + 1
      return out
    }
    const brief = (list2, byLevel) => ({
      total: list2.length,
      byLevel,
      sample: list2.slice(0, limit).map((x) => ({ id: x.id, level: x.level, title: x.title })),
    })
    return {
      status: 'ok',
      file: target.file,
      at: target.at ?? 0,
      skipped,
      scoped: hidden !== null && hidden !== undefined,
      live: { total: liveView.total, byLevel: liveView.byLevel, newest: liveView.newest },
      snapshot: { total: snapView.total, byLevel: snapView.byLevel, newest: snapView.newest, missing: snapView.missing },
      added: brief(added, countByLevel(added)),
      removed: brief(removed, countByLevel(removed)),
      ...(withoutTable.length === 0 ? {} : { liveWithoutTable: brief(withoutTable, countByLevel(withoutTable)) }),
    }
  } catch (err) {
    return { status: 'error', file: target.file, error: String(err?.message ?? err) }
  } finally {
    try {
      snap.db.close()
    } catch {
      /* 关不掉不影响读数 */
    }
  }
}

/**
 * [W2 / 0.16.0] 按「用户抄下来的那一行」找快照——CLI 的 `snapshot restore` 用它认人。
 *
 * 病（P11 修订）：`--apply` 要求把 stamp 一字不差地抄回来，可 stamp 有四种写法在世上流传：
 * 快照文件名 `memory-20261128-101820.db`、文件全路径、`20261128-101820`、`2026-11-28 10:18`。
 * 用户从哪抄取决于他刚才看的是面板、是 `snapshot list` 还是资源管理器。**只认一种就是让人白抄一遍。**
 *
 * 四条规矩：
 *  ① 输入按「文件名 / 全路径 / stamp / 人对表时间」拆出纯数字串，去掉分隔符得到 14 位；
 *     14 位必须在**最长匹配**下相等（`20261128-101820` 与 `2026-11-28 10:18` 都是前 12 位，
 *     秒位缺省为 00——这是唯一一处容错，因为它不会把两份快照混成一份：同一秒只能有一份）。
 *  ② 命中多份（同一分钟内两份，秒不同）→ 认最新那份，并把「还可能是哪几份」一起返回，
 *     **不用沉默地挑一份**：挑错等于退错库。
 *  ③ 认不出 → `{status:'no-match'}`，**列出盘上有什么**，让人照抄。
 *  ④ 只有文件名里的时间戳算数：`at`（mtime）会被复制、被磁盘维护改掉，不能拿来做身份。
 *
 * @returns {{status:'ok',item:object,others:object[]} | {status:'no-snapshot',list:object[]} | {status:'no-match',list:object[],want:string}}
 */
export function pickByStamp(workspace, want = '') {
  const list = listSnapshots(workspace)
  const raw = String(want ?? '').trim()
  // 全路径 / 带目录的写法：只要最后一段
  const base = raw.split(/[\\/]/).pop() ?? ''
  const digits = base.replace(/\D+/g, '')
  if (list.length === 0) return { status: 'no-snapshot', list: [] }
  if (digits.length < 12) return { status: 'no-match', list, want: raw }
  const key = digits.slice(0, 14)
  // 前缀匹配而不是「补零到 14 位再全等」：人写 `2026-11-28 10:18` 只有 12 位，
  // 补零后对不上任何真实文件名（`…101800` 末尾是这一分钟的秒），秒位缺省就永远 no-match。
  const hits = list.filter((item) => item.name.replace(/\D+/g, '').startsWith(key))
  if (hits.length === 0) return { status: 'no-match', list, want: raw }
  return { status: 'ok', item: hits[0], others: hits.slice(1) }
}

/**
 * [W2 / 0.16.0] 还原方案：**只算、不写**。CLI 的 `--dry-run` 与 `--apply` 共用这一份，
 * 保证「打印出来的」和「真做的」是同一件事——两份实现一定会漂（0.2.35 的教训）。
 *
 * 边界：
 *  - 这里**不复制、不删 `-wal`/`-shm`、不停进程**。Windows 上那三件事必须由一个看着库的人做；
 *    本机已有的 `tools/restore-live-db.mjs` 才是执行者，本函数只把「要做什么」算清楚。
 *  - 源快照必须**自己读得动**（`openReadOnly` 走文件头 + 七表数）：坏快照读成空库比读不出来更坏。
 *  - 空 shell（合法 SQLite 但一条记忆都没有）单独报 `empty-source`：9.267 那次 4,096 字节空壳
 *    盖掉 2,613 条，就是这个形状。
 *
 * @returns {object} `status` ∈ ok / no-ws / no-snapshot / no-match / bad-source / empty-source / error
 */
export function restorePlan({ workspace = '', dir = '.dsh-meow', stamp = '', meow = Meow } = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') return { status: 'no-ws' }
  const storage = liveStoragePath(ws, dir, meow)
  if (storage.error !== undefined) return { status: 'error', error: storage.error }
  const picked = pickByStamp(ws, stamp)
  if (picked.status === 'no-snapshot') return { status: 'no-snapshot', list: [] }
  if (picked.status === 'no-match') return { status: 'no-match', list: picked.list, want: picked.want }
  const item = picked.item
  const dbPath = storage.dbPath
  // [local-patch 2026-12-13 P127] 方案里给的那行命令必须带 --workspace：restore-live-db 缺省用它
  // 自己的仓库根，照抄方案就会把快照盖到仓库根的库上，而不是用户正在看的这个工作区。
  const live = { path: dbPath, workspace: ws, exists: dbPath !== '' && existsSync(dbPath), bytes: 0, total: 0, byLevel: {} }
  if (live.exists) {
    try {
      live.bytes = statSync(dbPath).size
    } catch {
      /* 读不到大小就当 0，不影响方案 */
    }
  }
  const probe = openReadOnly(item.file)
  if (probe.status !== 'ok') {
    return { status: 'bad-source', item, live, others: picked.others, error: probe.error ?? probe.status }
  }
  let shape
  let integrity = ''
  try {
    shape = readShape(probe.db)
    try {
      const row = probe.db.prepare('PRAGMA integrity_check').get()
      integrity = String(Object.values(row ?? {})[0] ?? '')
    } catch {
      integrity = ''
    }
  } catch (err) {
    return { status: 'bad-source', item, live, others: picked.others, error: String(err?.message ?? err) }
  } finally {
    try {
      probe.db.close()
    } catch {
      /* 关不掉不影响方案 */
    }
  }
  // 现库条数：只读不比写。库不在就 0 条——「退一份回来」在空库上是有意义的动作。
  if (live.exists) {
    let handle
    try {
      handle = meow.getDb(ws, dir)
      const liveShape = readShape(handle.db)
      live.total = liveShape.total
      live.byLevel = liveShape.byLevel
    } catch {
      /* 现库打不开：方案照给，只是「会覆盖多少条」念不出来 */
    }
  }
  if (shape.total === 0) {
    return {
      status: 'empty-source',
      item,
      others: picked.others,
      live,
      snapshot: { total: 0, byLevel: shape.byLevel },
      integrity,
    }
  }
  return {
    status: 'ok',
    item,
    others: picked.others,
    live,
    snapshot: { total: shape.total, byLevel: shape.byLevel, newest: shape.newest, missing: shape.missing },
    // [local-patch 2026-12-13 P126] 快照缺的那几层，现库这边有多少条：复原会把它们整层带走，
    // 方案里得说清「丢的是这些」，而不是只让人自己拿两张 byLevel 去对。
    missingLive: (() => {
      const absent = new Set(shape.missing ?? [])
      const byLevel = {}
      let total = 0
      for (const [level, n] of Object.entries(live.byLevel ?? {})) {
        if (!absent.has(level)) continue
        const count = Number(n) || 0
        if (count <= 0) continue
        byLevel[level] = count
        total += count
      }
      return { total, byLevel }
    })(),
    integrity,
    // 删 `-wal` / `-shm` 的形状：只有真存在才算这一步，别让人去找不存在的东西
    sidecars: ['memory.db-wal', 'memory.db-shm'].filter((f) => dbPath !== '' && existsSync(`${dbPath.slice(0, -9)}${f}`)),
  }
}

/**
 * 还原方案里「这一份快照缺了几层」那一句（没有缺失时是空串）。
 * [local-patch 2026-12-13 P126] 与 P125 同一类病：`readShape` 静默跳过不存在的表，方案于是
 * 只报「快照里 2 条、现库 4 条」，不说明退回去会把现库那两层整层带走。
 */
export function restoreMissingNote(plan) {
  const missing = Array.isArray(plan?.snapshot?.missing) ? plan.snapshot.missing : []
  if (missing.length === 0) return ''
  const lost = Number(plan?.missingLive?.total ?? 0)
  const tally = levelTally(plan?.missingLive?.byLevel ?? {})
  return `  缺的层：  这一份快照里没有 ${missing.join(' / ')} 这几张表（老版本或半张 schema）——退回去这些层在库里就没了${lost > 0 ? `（现库这几层共 ${lost} 条${tally === '' ? '' : `：${tally}`}）` : '（现库这几层本来也是空的）'}`
}

/** 「按层分布」说成人话：`fact 3 · lesson 2`（顺序固定，只列有条的层）。 */
export function levelTally(byLevel = {}) {
  const parts = []
  for (const level of SNAPSHOT_LEVELS) {
    const n = Number(byLevel?.[level]) || 0
    if (n > 0) parts.push(`${level} ${n}`)
  }
  return parts.join(' · ')
}

/** 标题截短（面板一行）：去掉换行、超长咬断。 */
function shortTitle(text) {
  const one = String(text ?? '').replace(/\s+/g, ' ').trim()
  const head = cutHead(one, 24)
  return head === one ? one : `${head}…`
}

/**
 * 对比读数 → 面板那几行。`ok` 时一定给「快照多少条 → 现库多少条 + 新写几条」，
 * 有样本就再给一行标题；`removed > 0` 单独说一句「退回去会带回来」。
 */
export function compareLines(cmp, { stamp = '' } = {}) {
  const when = stamp === '' ? '最新快照' : `最新快照（${stamp}）`
  if (cmp === undefined || cmp === null) return [`  · 与${when}对比：这次没读到（不是「一模一样」）`]
  if (cmp.status === 'no-snapshot') return []
  if (cmp.status === 'snapshot-empty') {
    if (cmp.scoped) {
      return [
        `  · 与${when}比：按你能看到的算，这一份里一条记忆都没有（可能只含别人的 private，或空 schema / 坏库）——**退它等于把现库里你能看到的 ${cmp.live?.total ?? 0} 条全清掉**`,
      ]
    }
    return [
      `  · 与${when}比：这一份里一条记忆都没有（空 schema / 坏库）——**退它等于把现库 ${cmp.live?.total ?? 0} 条全清掉**`,
    ]
  }
  if (cmp.status !== 'ok') {
    const why =
      cmp.status === 'no-db'
        ? '这个工作区还没有库'
        : cmp.status === 'no-ws'
          ? '拿不到工作区'
          : cmp.status === 'no-usable-snapshot'
            ? `盘上有 ${cmp.skipped?.length ?? 0} 份快照，但一份都打不开——这时候没有退路，先别动库`
            : `读不出来：${cmp.error ?? cmp.status}`
    return [`  · 与${when}对比没做成：${why}`]
  }
  const before = cmp.snapshot.total
  const after = cmp.live.total
  const added = cmp.added?.total ?? 0
  const removed = cmp.removed?.total ?? 0
  const withoutTable = cmp.liveWithoutTable?.total ?? 0
  const lines = []
  // 收窄过的口径要说出来，否则「一致：1 条」和「库里明明有 2 条」对不上账。
  const scope = cmp.scoped ? '（条数与「新写」都按你能看到的算：别人的 private 不在其中）' : ''
  if (added === 0 && removed === 0 && withoutTable === 0) {
    lines.push(`  · 与${when}一致：${after} 条，之后没有新写、也没有丢条${scope}`)
  } else {
    const arrow = `快照 ${before} 条 → 现库 ${after} 条`
    lines.push(`  · 与${when}比：${arrow}${added > 0 ? `，之后新写 ${added} 条（${levelTally(cmp.added.byLevel)}）` : ''}${scope}`)
    if (added > 0 && Array.isArray(cmp.added.sample) && cmp.added.sample.length > 0) {
      lines.push(`    新写的例如：${cmp.added.sample.map((x) => shortTitle(x.title)).filter(Boolean).join(' / ')}`)
    }
    if (removed > 0) {
      lines.push(
        `    快照里有 ${removed} 条现库没有了（${levelTally(cmp.removed.byLevel)}）——退到这一份会把它们带回来`,
      )
    }
    // [local-patch 2026-12-13 P125] 这一份里根本没有那几张表：既不是「之后新写」，也不是「丢条」。
    if (withoutTable > 0) {
      lines.push(
        `    另有 ${withoutTable} 条在快照没有的层里（${levelTally(cmp.liveWithoutTable.byLevel)}）：这一份快照里根本没这几张表（老版本或半张 schema），不是后来新写的——退回去它们也不会在`,
      )
    }
  }
  return lines
}

/** 面板口径说明（`scope` 那一段）。 */
export function snapshotScope({ list = [], keep = SNAPSHOT_KEEP, dbBytes = 0 } = {}) {
  if (list.length === 0) {
    return dbBytes > 0 ? '还没有快照（库在，但没到存的条件，或刚装上）' : '还没有快照'
  }
  const total = list.reduce((n, x) => n + x.bytes, 0)
  return `${list.length} 份 · 共 ${humanBytes(total)} · 最多留 ${keep} 份`
}

/** 人对表用的时间：`2026-11-25 17:50`。 */
export function humanStamp(ms) {
  const v = Number(ms)
  if (!Number.isFinite(v) || v <= 0) return '—'
  const d = new Date(v)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 「多久以前」，只做量级（面板用；不进判定）。 */
function agoText(ms, now) {
  const d = Math.max(0, now - ms)
  if (d < 60 * 1000) return '刚刚'
  if (d < 60 * 60 * 1000) return `${Math.floor(d / 60000)} 分钟前`
  if (d < 24 * 60 * 60 * 1000) return `${Math.floor(d / 3600000)} 小时前`
  return `${Math.floor(d / 86400000)} 天前`
}

/**
 * 面板正文：库现状 + 快照清单 + 复原入口。数字全部念盘上的东西，面板不自己算「应该有几份」。
 * 只读：绝不在这里顺手存一份（存快照的唯一出口是 `takeSnapshot`，面板要存就显式调）。
 */
export function readSnapshotPanel({
  workspace = '',
  dir = '.dsh-meow',
  keep = SNAPSHOT_KEEP,
  limit = 7,
  now = Date.now(),
  compare = true,
  hidden = null,
} = {}) {
  const ws = String(workspace ?? '').trim()
  if (ws === '') {
    return { body: '拿不到工作区——快照是按工作区存的，这次一份都列不出来（不是「没有快照」）。', scope: '' }
  }
  const storage = liveStoragePath(ws, dir, Meow)
  if (storage.error !== undefined) {
    return { body: `记忆库快照这次没读：${storage.error}。没有打开现库，也没有取快照。`, scope: '' }
  }
  const dbPath = storage.dbPath
  let dbBytes = 0
  let dbAt = 0
  if (dbPath !== '') {
    try {
      const st = statSync(dbPath)
      dbBytes = st.size
      dbAt = st.mtimeMs
    } catch {
      /* 库不在或读不到：下面按「没有库」说 */
    }
  }
  const list = listSnapshots(ws)
  const lines = []
  lines.push(`库：${dbPath === '' ? '（路径取不到）' : dbPath}`)
  if (dbBytes > 0) {
    const verdict =
      list.length === 0
        ? '· 库里还没有任何快照'
        : list[0].at >= dbAt
          ? '· 快照不比库旧'
          : `· 库比最新快照还新（差 ${Math.max(1, Math.round((dbAt - list[0].at) / 60000))} 分钟）`
    lines.push(`  ${humanBytes(dbBytes)} · 最后写入 ${humanStamp(dbAt)} ${verdict}`)
  } else {
    lines.push('  这个工作区还没有记忆库——没有可快照的东西。')
  }
  // [macro-fusion 0.6.69] 「退之前先看清楚要退掉什么」：只读地与最新那份比一次。
  // 只在库和快照都在的时候比；任何失败都只落成一行说明，不影响上面那些读数。
  let cmp
  if (compare && list.length > 0 && dbBytes > 0) {
    try {
      cmp = compareWithLive({ workspace: ws, dir, hidden })
    } catch (err) {
      cmp = { status: 'error', error: String(err instanceof Error ? err.message : err) }
    }
    const usable = typeof cmp?.file === 'string' && cmp.file !== '' ? cmp.file : list[0].file
    const at = list.find((x) => x.file === usable)?.stamp ?? list[0].stamp
    for (const line of compareLines(cmp, { stamp: humanStamp(at) })) lines.push(line)
    if (Array.isArray(cmp?.skipped) && cmp.skipped.length > 0) {
      lines.push(
        `    另有 ${cmp.skipped.length} 份读不出来，已跳过（退的时候别选它们）：${cmp.skipped.map((x) => x.name).join(' / ')}`,
      )
    }
  }
  lines.push('')
  if (list.length === 0) {
    lines.push('快照：还没有。库第一次变动后（下一轮注入时）会自己存第一份；也可以现在手动存：memory_admin(action="snapshot", limit=…)。')
  } else {
    lines.push(`快照（${Math.min(limit, list.length)}/${list.length} 份，新→旧）：`)
    for (const item of list.slice(0, Math.max(0, limit))) {
      const bad = Array.isArray(cmp?.skipped) && cmp.skipped.some((x) => x.file === item.file)
      // [local-patch 2026-12-13 P123] 没有对比（compare=false）时 skip 清单不存在，但文件头坏了
      // 这事 listSnapshots 已经知道——别让一行坏快照看着像一份能退回去的保险。
      const mark = bad ? '（读不出来）' : item.broken === true ? '（打不开：文件头不是 SQLite）' : ''
      lines.push(
        `  ${humanStamp(item.stamp)} · ${humanBytes(item.bytes)} · ${agoText(item.stamp, now)} · ${item.name}${mark}`,
      )
    }
    if (list.length > limit) lines.push(`  …更早的 ${list.length - limit} 份没列（加快 limit）`)
    lines.push('')
    // 复原命令指向「最新一份读得动的」：坏掉的那份常常就是最新的，指错等于让人往坑里跳。
    const usable = typeof cmp?.file === 'string' && cmp.file !== '' ? cmp.file : ''
    if (usable === '' && cmp !== undefined && cmp.status === 'no-usable-snapshot') {
      lines.push('复原：盘上的快照一份都打不开，现在没有能退的东西——先别动库，找一份外部备份。')
    } else {
      lines.push(restoreHint(ws, dir, usable === '' ? list[0].file : usable))
    }
    lines.push('')
    lines.push(
      `什么时候会自动存下一份：库里再有写入、且距最新这份满 ${Math.round(SNAPSHOT_GAP_MS / 60000)} 分钟（最多留 ${keep} 份，多了删最老的）。`,
    )
  }
  // [0.19.0 · PLAN-HISTORY H6] 版本档单独一段：它不轮转、也不接复原脚本——
  // 「想找 0.18 那会儿的库」时，这里给的是路径与只读打开的办法，不是一条覆盖活库的命令。
  const versions = listVersionArchives(ws)
  if (versions.length > 0) {
    lines.push('')
    lines.push(`版本档（${versions.length} 份，按插件版本各留一份，不随快照清理）：`)
    for (const item of versions.slice(0, Math.max(0, limit))) {
      lines.push(`  v${item.version || '?'} · ${humanStamp(item.at)} · ${humanBytes(item.bytes)} · ${item.name}`)
    }
    if (versions.length > limit) lines.push(`  …更早的 ${versions.length - limit} 份没列（加快 limit）`)
    lines.push('  看旧库：只读打开那一份 .db（别覆盖活库）；真要先停进程、自己决定，版本档不给一键复原。')
  }
  let scope = snapshotScope({ list, keep, dbBytes })
  scope += ` · 间隔 ${Math.round(SNAPSHOT_GAP_MS / 60000)} 分钟`
  return { body: lines.join('\n'), scope }
}

/**
 * 每轮问一次「库变了没有」，变了才存。
 *
 * 为什么挂在 `agent/pre-step` 而不是写入路径：记忆库不是只有 memory_* 工具在写（dream、合并、
 * 邻域读时补连线都在写），在工具出口挂会漏掉一半；挂在每轮的入口，问的是同一件事
 * 「这一轮开始时库是什么样」，而那一下只是两次 stat——库没变就一个字节都不写。
 *
 * 为什么 `next()` 之后才动手：快照要读整库，别挡在这一轮的第一个 token 前面；
 * 但也不等 `await` 完再存（那会把快照拖到下一轮），`next()` 返回后同步做完即可。
 * 失败只记一行日志，绝不影响这一轮——保险不该变成单点。
 */
export function createSnapshotGuard({ ctx, meowDir, logger, keep = SNAPSHOT_KEEP, gapMs = SNAPSHOT_GAP_MS } = {}) {
  const quiet = (msg) => {
    try {
      logger?.(msg)
    } catch {
      /* 日志也不能反咬 */
    }
  }
  let busy = false
  const attempt = (payload) => {
    if (busy) return
    const ws = typeof payload?.agent?.session?.header?.cwd === 'string' ? payload.agent.session.header.cwd : ''
    if (ws === '') return
    busy = true
    try {
      const raw = typeof meowDir === 'function' ? meowDir() : meowDir
      const dir = typeof raw === 'string' && raw.length > 0 ? raw : '.dsh-meow'
      // [0.19.0 · PLAN-HISTORY H5] 先问版本档：版本没变时这一步只读一个索引文件；
      // 变了就存一份，再把滚动快照按老规矩走。
      try {
        const arc = archiveVersion({ workspace: ws, dir })
        if (arc.status === 'archived') {
          let note = `[macro-memory] 版本档已存：v${arc.version} · ${humanBytes(arc.bytes)}`
          if (arc.removed > 0) note += `，清掉 ${arc.removed} 份更老的`
          if (arc.removeFailed > 0) note += `；有 ${arc.removeFailed} 份旧版本档没删成（${arc.removeErrors.map((e) => e.error).join('、')}）——它们仍在磁盘上，下次版本轮转会重试`
          quiet(note)
        } else if (arc.status === 'error') {
          quiet(`[macro-memory] 版本档没存成（不影响这一轮）：${arc.error}`)
        }
      } catch (err) {
        quiet(`[macro-memory] 版本档出错（不影响这一轮）：${err instanceof Error ? err.message : String(err)}`)
      }
      const r = takeSnapshot({ workspace: ws, dir, keep, gapMs })
      if (r.status === 'taken') {
        quiet(`[macro-memory] 库快照已存：${r.file}（${humanBytes(r.bytes)}${r.removed > 0 ? `，清掉 ${r.removed} 份旧的` : ''}）`)
      } else if (r.status === 'error') {
        quiet(`[macro-memory] 库快照没做成（不影响这一轮）：${r.error}`)
      }
    } catch (err) {
      quiet(`[macro-memory] 库快照出错（不影响这一轮）：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      busy = false
    }
  }
  if (typeof ctx?.on !== 'function') return { attempt, dispose: () => {} }
  const dispose = ctx.on('agent/pre-step', async (payload, next) => {
    const decision = await next()
    attempt(payload)
    return decision
  })
  return { attempt, dispose: typeof dispose === 'function' ? dispose : () => {} }
}
