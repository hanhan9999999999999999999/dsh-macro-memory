/**
 * [W2 / 0.16.0] 「四种假现场」的判定 —— 纯函数，不碰盘。
 *
 * 为什么单开一层：这四类故障的共同点是**逐条看都正常**，只有并排看才露馅——
 *  · 空库：引擎起来了、工具能调、search 永远空；人以为是「还没有记忆」。
 *  · 版本漂移：ingest 把记忆写进新版 schema，search 读到旧版认不出列，安静地返回空。
 *  · 配置未生效：设置页存了，运行时读的是启动时那份快照，改什么都像没改。
 *  · MCP 连错库：`mcp serve` 落回 `process.cwd()`，于是「我的记忆丢了」。
 * 四类里**只有第二类会毁数据**（写进去读不出来），所以它是唯一判 FAIL 的；其余判 WARN。
 *
 * 这里的函数一律「给事实、出判决」，不做 IO——doctor 负责采事实，探针负责喂假事实。
 */

/** 空库里出现过的 WAL 大小（字节）。有历史 WAL 说明这库被真写过，不是刚建的。 */
export const EMPTY_DB_WAL_BYTES = 0

/**
 * ① 空库检测。
 * @param {{ exists:boolean, total:number, walBytes?:number, dirExists?:boolean }} live
 * @returns {{ level:'PASS'|'WARN'|'FAIL', why:string }}
 */
export function judgeEmptyDb(live = {}) {
  const { exists = false, total = 0, walBytes = 0, dirExists = false } = live
  if (!exists) return { level: 'PASS', why: '还没有库（第一次写入时会建）' }
  if (total > 0) return { level: 'PASS', why: `${total} 条` }
  // 库在、一条都没有：分两种。有插件数据目录 + 有历史 WAL → 曾经有过东西，现在空了，这是硬故障。
  if (dirExists && walBytes > EMPTY_DB_WAL_BYTES) {
    return {
      level: 'FAIL',
      why: `库在但 0 条，且留着 ${walBytes} 字节历史 WAL——这个库被写过，现在读不出东西（别继续往里写，先 snapshot restore）`,
    }
  }
  return { level: 'WARN', why: '库在但 0 条（全新库？先 remember 一条验一下）' }
}

/**
 * ② schema 版本漂移：写入口认的版本 ≠ 检索口认的版本。
 *
 * 现在这两个值由同一个引擎给的，所以正常情况恒等；一旦不等，说明**两份引擎/两份库**
 * 混在一起了（典型：vendor 与 profile 不同步，一边升了 migrate、一边没升）。
 * 这种时候 search 不会报错，只会安静地按旧列名读，结果是空——比崩掉更难查。
 *
 * @param {{ write?:number|string|null, read?:number|string|null }} v
 */
export function judgeVersionDrift(v = {}) {
  const norm = (x) => (x === undefined || x === null || x === '' ? null : String(x))
  const w = norm(v.write)
  const r = norm(v.read)
  if (w === null || r === null) return { level: 'PASS', why: '引擎没报版本（单进程直连，不分读写口）' }
  if (w === r) return { level: 'PASS', why: `读写同版 ${w}` }
  return {
    level: 'FAIL',
    why: `入口认 schema ${w}、检索引擎认 ${r}——检索会安静返回空，先跑 macro-memory migrate 并让两棵树同版`,
  }
}

/**
 * ③ 配置未生效：磁盘上的配置比运行时那份新。
 *
 * 判据只有一条：**运行时的配置快照比磁盘文件旧**。同秒不算（写盘与读盘常常同秒完成）。
 * 不拿「值不一样」判断——值一样不代表读的是新的，旧快照里恰好同值也很常见。
 *
 * @param {{ diskMtimeMs?:number|null, loadedMtimeMs?:number|null, loadedFrom?:string }} c
 */
export function judgeConfigStale(c = {}) {
  const { diskMtimeMs = null, loadedMtimeMs = null, loadedFrom = '' } = c
  if (diskMtimeMs === null) return { level: 'PASS', why: '没有磁盘配置（用的全是默认值）' }
  if (loadedMtimeMs === null) return { level: 'PASS', why: '运行时配置不是从磁盘读的' }
  const stale = Math.floor(loadedMtimeMs / 1000) < Math.floor(diskMtimeMs / 1000)
  if (!stale) return { level: 'PASS', why: '运行时读的是最新那份' }
  return {
    level: 'WARN',
    why: `磁盘配置比运行时载入的那份新（${loadedFrom || '未知来源'}）——改了没生效，重启 DSH 后再看`,
  }
}

/**
 * ④ MCP 工作区可疑：`mcp serve` 没拿到 `params.cwd` 时落回 `process.cwd()`，
 * 而 MCP 宿主常常在「随便一个目录」里起子进程——于是连到另一个库，用户以为记忆丢了。
 *
 * **只给提示，不改行为**：改行为会让「故意在空目录里跑」的人被硬拦，得不偿失。
 *
 * @param {{ workspace:string, isGit?:boolean, hasDsh?:boolean, hasDocs?:boolean }} w
 */
export function judgeMcpWorkspace(w = {}) {
  const { workspace = '', isGit = false, hasDsh = false, hasDocs = false } = w
  if (workspace === '') return { level: 'PASS', why: '没解析到工作区' }
  if (isGit || hasDsh || hasDocs) return { level: 'PASS', why: workspace }
  return {
    level: 'WARN',
    why: `MCP 工作区可能不对：${workspace}（这里既不是 git 仓库，也不含 .dsh/ 或 docs/）——多半是宿主没传 cwd，落回了 process.cwd()`,
  }
}
